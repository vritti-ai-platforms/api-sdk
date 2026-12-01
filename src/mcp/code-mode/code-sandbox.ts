import releaseSyncVariant from '@jitl/quickjs-singlefile-cjs-release-sync';
import {
  newQuickJSWASMModuleFromVariant,
  type QuickJSContext,
  type QuickJSHandle,
  type QuickJSRuntime,
  type QuickJSSyncVariant,
  type QuickJSWASMModule,
} from 'quickjs-emscripten-core';
import type { CodeModeLimits } from './code-mode.options';

// What the host answers a tool call with; the guest unwraps it into a value or a thrown ToolError
export type SandboxCallOutcome =
  | { ok: true; value: unknown }
  | { ok: false; problem: { status: number; label?: string; detail: string; errors: unknown[] } };

export type SandboxToolCaller = (name: string, args: unknown) => Promise<SandboxCallOutcome>;

export interface SandboxError {
  name: string;
  message: string;
  stack?: string;
  tool?: string;
  status?: number;
  label?: string;
  errors?: unknown[];
}

export interface SandboxRunResult {
  ok: boolean;
  result?: unknown;
  error?: SandboxError;
  logs: string[];
  toolCalls: number;
  ms: number;
  // Time the script itself spent executing, tool calls excluded
  cpuMs: number;
  // Tool calls the script started but did not await; they keep running, and keep their effects, after the run ends
  pendingToolCalls?: number;
}

// Defines tools, callTool and console from the three host functions, then hides them. Evaluated before the script so
// the script's own line numbers start at 1 in stack traces.
const PRELUDE = `
const __call = globalThis.__hostCall;
const __log = globalThis.__hostLog;
delete globalThis.__hostCall;
delete globalThis.__hostLog;
const __format = (value) => {
  if (typeof value === 'string') return value;
  try { return JSON.stringify(value); } catch { return String(value); }
};
globalThis.callTool = async (name, args) => {
  const outcome = JSON.parse(await __call(String(name), JSON.stringify(args === undefined ? {} : args)));
  if (outcome.ok) return outcome.value;
  const error = new Error(outcome.problem.detail);
  error.name = 'ToolError';
  error.tool = String(name);
  error.status = outcome.problem.status;
  error.label = outcome.problem.label;
  error.errors = outcome.problem.errors;
  throw error;
};
globalThis.tools = new Proxy({}, {
  get: (_target, name) => (typeof name === 'string' ? (args) => globalThis.callTool(name, args) : undefined),
});
globalThis.console = Object.freeze({
  log: (...values) => __log('log', values.map(__format).join(' ')),
  info: (...values) => __log('info', values.map(__format).join(' ')),
  warn: (...values) => __log('warn', values.map(__format).join(' ')),
  error: (...values) => __log('error', values.map(__format).join(' ')),
});
`;

// The single-file CommonJS build: it embeds the WebAssembly and loads it with require, where the default build uses a
// dynamic import() that jest and other vm-based runners refuse. Imported from ESM it is the whole module.exports, from
// the CommonJS bundle the variant itself.
const QUICKJS_VARIANT: QuickJSSyncVariant =
  'importModuleLoader' in releaseSyncVariant
    ? releaseSyncVariant
    : (releaseSyncVariant as { default: QuickJSSyncVariant }).default;

const ASYNC_FUNCTION = /^async\s*(?:function\b|\([^)]*\)\s*=>|[A-Za-z_$][\w$]*\s*=>)/;

// An async arrow or async function expression is invoked with no arguments; anything else is the body of an async
// function, so `return` hands back the result
function wrapScript(code: string): string {
  const trimmed = code.trim();
  const invocation = ASYNC_FUNCTION.test(trimmed) ? `(${trimmed})()` : `(async () => {\n${code}\n})()`;
  return `${invocation}.then((value) => JSON.stringify(value === undefined ? null : value))`;
}

// Runs model-written JavaScript in QuickJS compiled to WebAssembly: no filesystem, network, timers, process or
// require — the only way out is callTool, which the host routes through the tool registry.
//
// QuickJS runs on the server's event loop, so two budgets apply. cpuMs caps the time the script itself executes —
// a busy loop or a heavy sort is stopped after it, so the event loop is never blocked for longer — while timeoutMs
// caps the whole run, tool calls included; the host races the run against that deadline because a script waiting on
// a tool call is not executing and cannot be interrupted. maxConcurrentRuns caps scripts per process, so worst-case
// sandbox memory is that many times memoryBytes; a run that cannot start within queueTimeoutMs is refused.
//
// Each run gets its own WebAssembly module (about 2 ms once the binary is compiled), so runs share no memory. A run
// that ends with work still pending inside QuickJS is abandoned rather than freed — freeing a runtime with live
// objects aborts the module — and the garbage collector reclaims it once the last in-flight tool call has returned.
export class CodeSandbox {
  private readonly runs: RunGate;

  constructor(private readonly limits: CodeModeLimits) {
    this.runs = new RunGate(limits.maxConcurrentRuns);
  }

  // Loads and compiles the embedded WebAssembly once, so the first script does not pay for it
  async warmUp(): Promise<void> {
    await newQuickJSWASMModuleFromVariant(QUICKJS_VARIANT);
  }

  async run(code: string, callTool: SandboxToolCaller): Promise<SandboxRunResult> {
    const started = Date.now();
    const slot = await this.runs.acquire(this.limits.queueTimeoutMs);
    if (!slot) {
      return {
        ok: false,
        error: {
          name: 'ServerBusy',
          message: `${this.limits.maxConcurrentRuns} scripts are already running on this server. Retry in a few seconds.`,
        },
        logs: [],
        toolCalls: 0,
        ms: Date.now() - started,
        cpuMs: 0,
      };
    }
    try {
      return await this.execute(code, callTool, started);
    } finally {
      this.runs.release();
    }
  }

  private async execute(code: string, callTool: SandboxToolCaller, started: number): Promise<SandboxRunResult> {
    const limits = this.limits;
    const deadline = Date.now() + limits.timeoutMs;
    const clock = new GuestClock(limits.cpuMs, deadline);
    const logs = new LogBuffer(limits.maxLogBytes);
    const calls = new CallGate(limits.maxToolCalls, limits.maxConcurrentCalls);

    const module: QuickJSWASMModule = await newQuickJSWASMModuleFromVariant(QUICKJS_VARIANT);
    const runtime = module.newRuntime();
    runtime.setMemoryLimit(limits.memoryBytes);
    runtime.setMaxStackSize(limits.stackBytes);
    runtime.setInterruptHandler(clock.shouldInterrupt);
    const vm = runtime.newContext();
    let disposed = false;
    let clean = false;
    let timer: NodeJS.Timeout | undefined;

    const finish = (outcome: Pick<SandboxRunResult, 'ok' | 'result' | 'error'>): SandboxRunResult => ({
      ...outcome,
      logs: logs.lines(),
      toolCalls: calls.started,
      ms: Date.now() - started,
      cpuMs: clock.used,
      ...(calls.inFlight > 0 ? { pendingToolCalls: calls.inFlight } : {}),
    });
    const failure = (handle: QuickJSHandle): SandboxRunResult =>
      finish({ ok: false, error: this.dumpError(vm, handle, clock, limits) });

    try {
      this.installHost(vm, logs, calls, callTool, clock, () => disposed);
      const prelude = clock.enter(() => vm.evalCode(PRELUDE, 'prelude.js'));
      if (prelude.error) return failure(prelude.error);
      prelude.value.dispose();

      await yieldToEventLoop();
      if (Date.now() >= deadline)
        return finish({ ok: false, error: { name: 'TimeoutError', message: 'The run expired before it started.' } });
      const evaluated = clock.enter(() => vm.evalCode(wrapScript(code), 'script.js'));
      if (evaluated.error) return failure(evaluated.error);

      const settled = clock.enter(() => vm.resolvePromise(evaluated.value));
      evaluated.value.dispose();
      clock.enter(() => runtime.executePendingJobs());

      const timeout = new Promise<'timeout'>((resolve) => {
        timer = setTimeout(() => resolve('timeout'), Math.max(0, deadline - Date.now()));
      });
      const outcome = await Promise.race([settled, timeout]);
      if (outcome === 'timeout') {
        return finish({
          ok: false,
          error: {
            name: 'TimeoutError',
            message: `The script did not finish within ${limits.timeoutMs} ms. Tool calls that already ran keep their effects.`,
          },
        });
      }
      if (outcome.error) return failure(outcome.error);

      const json = vm.getString(outcome.value);
      outcome.value.dispose();
      clean = calls.idle;
      if (json.length > limits.maxResultBytes) {
        return finish({
          ok: false,
          error: {
            name: 'ResultTooLarge',
            message: `The result is ${json.length} bytes, over the ${limits.maxResultBytes}-byte limit. Return only the fields and rows needed (map, filter, count), or log a summary.`,
          },
        });
      }
      return finish({ ok: true, result: JSON.parse(json) });
    } finally {
      if (timer) clearTimeout(timer);
      disposed = true;
      if (clean) this.free(vm, runtime);
    }
  }

  // Frees a run that settled with nothing left in flight; a script that left a promise unawaited can still hold
  // objects, and then the module is dropped as it is
  private free(vm: QuickJSContext, runtime: QuickJSRuntime): void {
    try {
      vm.dispose();
      runtime.dispose();
    } catch {
      // The module is per run, so an abort here harms nothing else
    }
  }

  private installHost(
    vm: QuickJSContext,
    logs: LogBuffer,
    calls: CallGate,
    callTool: SandboxToolCaller,
    clock: GuestClock,
    isDisposed: () => boolean,
  ): void {
    const hostCall = vm.newFunction('__hostCall', (nameHandle, argsHandle) => {
      const name = vm.getString(nameHandle);
      const rawArgs = vm.getString(argsHandle);
      const deferred = vm.newPromise();
      calls
        .run(async () => callTool(name, JSON.parse(rawArgs)))
        .catch((error: unknown): SandboxCallOutcome => {
          const limited = error instanceof CallLimitError;
          return {
            ok: false,
            problem: {
              status: limited ? 429 : 500,
              label: limited ? 'Tool Call Limit' : 'Tool Call Failed',
              detail: error instanceof Error ? error.message : String(error),
              errors: [],
            },
          };
        })
        .then(async (outcome) => {
          await yieldToEventLoop();
          if (isDisposed()) return;
          const handle = vm.newString(JSON.stringify(outcome));
          deferred.resolve(handle);
          handle.dispose();
          clock.enter(() => vm.runtime.executePendingJobs());
        });
      return deferred.handle;
    });
    vm.setProp(vm.global, '__hostCall', hostCall);
    hostCall.dispose();

    const hostLog = vm.newFunction('__hostLog', (levelHandle, textHandle) => {
      const level = vm.getString(levelHandle);
      logs.push(level === 'log' ? vm.getString(textHandle) : `[${level}] ${vm.getString(textHandle)}`);
    });
    vm.setProp(vm.global, '__hostLog', hostLog);
    hostLog.dispose();
  }

  private dumpError(
    vm: QuickJSContext,
    handle: QuickJSHandle,
    clock: GuestClock,
    limits: CodeModeLimits,
  ): SandboxError {
    // Reading a thrown value can run the script's own code (a message getter, toJSON), so it gets a short grace window
    // of its own rather than escaping the CPU budget; if that runs out the error is reported without its details
    const dumped: unknown = clock.grace(DUMP_GRACE_MS, () => {
      try {
        return vm.dump(handle);
      } catch {
        return undefined;
      }
    });
    handle.dispose();
    if (typeof dumped !== 'object' || dumped === null) return { name: 'Error', message: String(dumped) };
    const value = dumped as Record<string, unknown>;
    const error: SandboxError = {
      name: typeof value.name === 'string' ? value.name : 'Error',
      message: typeof value.message === 'string' ? value.message : JSON.stringify(value),
    };
    if (typeof value.stack === 'string' && value.stack) error.stack = value.stack.trim();
    if (typeof value.tool === 'string') error.tool = value.tool;
    if (typeof value.status === 'number') error.status = value.status;
    if (typeof value.label === 'string') error.label = value.label;
    if (Array.isArray(value.errors)) error.errors = value.errors;
    if (error.name === 'InternalError' && error.message === 'interrupted') {
      if (clock.interruptedFor === 'cpu') {
        error.name = 'CpuLimitError';
        error.message = `The script computed for more than ${limits.cpuMs} ms and was stopped. Move filtering into tool arguments, or process less data per run.`;
      } else {
        error.name = 'TimeoutError';
        error.message = `The script ran past its ${limits.timeoutMs} ms limit and was stopped.`;
      }
    }
    return error;
  }
}

// Script execution takes turns across every run in the process: one run's stretch per event-loop iteration, with
// I/O and timers served in between. Plain setImmediate is not enough — immediates queued in the same phase run back to
// back, so several runs' stretches would add up to one long block.
const turns: Array<() => void> = [];
let turnScheduled = false;

function yieldToEventLoop(): Promise<void> {
  return new Promise((resolve) => {
    turns.push(resolve);
    if (!turnScheduled) {
      turnScheduled = true;
      setImmediate(nextTurn);
    }
  });
}

// Lets one waiting run continue; its stretch executes in this iteration's microtasks, and the next run waits for an
// immediate queued now, which Node runs on the following iteration
function nextTurn(): void {
  const resume = turns.shift();
  if (!resume) {
    turnScheduled = false;
    return;
  }
  resume();
  setImmediate(nextTurn);
}

const DUMP_GRACE_MS = 50;

// Measures the time spent executing guest code — every entry from the host is wrapped in enter() — and tells the
// interrupt handler QuickJS polls while executing when the CPU budget or the wall-clock deadline has passed. Interrupts
// are uncatchable inside QuickJS, so a script cannot swallow one.
class GuestClock {
  used = 0;
  interruptedFor?: 'cpu' | 'deadline';
  private since?: number;
  private graceUntil?: number;

  constructor(
    private readonly cpuMs: number,
    private readonly deadline: number,
  ) {}

  enter<T>(fn: () => T): T {
    if (this.since !== undefined) return fn();
    this.since = Date.now();
    try {
      return fn();
    } finally {
      this.used += Date.now() - this.since;
      this.since = undefined;
    }
  }

  // Runs host-side work that may execute guest code (reading a thrown value) with its own short time limit, outside
  // the script's budget, so it still works after an interrupt and still cannot block for long
  grace<T>(ms: number, fn: () => T): T {
    this.graceUntil = Date.now() + ms;
    try {
      return this.enter(fn);
    } finally {
      this.graceUntil = undefined;
    }
  }

  readonly shouldInterrupt = (): boolean => {
    const now = Date.now();
    if (this.graceUntil !== undefined) return now >= this.graceUntil;
    if (now >= this.deadline) {
      this.interruptedFor ??= 'deadline';
      return true;
    }
    if (this.since !== undefined && this.used + (now - this.since) > this.cpuMs) {
      this.interruptedFor ??= 'cpu';
      return true;
    }
    return false;
  };
}

// Caps the scripts running at once in this process; a run waits for a slot up to the queue timeout
class RunGate {
  private active = 0;
  private readonly waiting: Array<(acquired: boolean) => void> = [];

  constructor(private readonly max: number) {}

  acquire(timeoutMs: number): Promise<boolean> {
    if (this.active < this.max) {
      this.active += 1;
      return Promise.resolve(true);
    }
    return new Promise<boolean>((resolve) => {
      const grant = (acquired: boolean) => {
        clearTimeout(timer);
        resolve(acquired);
      };
      const timer = setTimeout(() => {
        const index = this.waiting.indexOf(grant);
        if (index !== -1) this.waiting.splice(index, 1);
        resolve(false);
      }, timeoutMs);
      this.waiting.push(grant);
    });
  }

  // Hands the slot straight to the next waiter, or frees it
  release(): void {
    const next = this.waiting.shift();
    if (next) next(true);
    else this.active -= 1;
  }
}

class CallLimitError extends Error {}

// Caps the number of tool calls per run and how many run at once
class CallGate {
  started = 0;
  private settled = 0;
  private active = 0;
  private readonly waiting: Array<() => void> = [];

  constructor(
    private readonly maxCalls: number,
    private readonly maxConcurrent: number,
  ) {}

  async run<T>(task: () => Promise<T>): Promise<T> {
    if (this.started >= this.maxCalls) {
      throw new CallLimitError(
        `The script made more than ${this.maxCalls} tool calls. Batch the work or split it across runs.`,
      );
    }
    this.started += 1;
    if (this.active >= this.maxConcurrent) await new Promise<void>((resolve) => this.waiting.push(resolve));
    this.active += 1;
    try {
      return await task();
    } finally {
      this.active -= 1;
      this.settled += 1;
      this.waiting.shift()?.();
    }
  }

  get idle(): boolean {
    return this.settled === this.started;
  }

  get inFlight(): number {
    return this.started - this.settled;
  }
}

// Console output up to a byte budget, then one line saying how much was dropped
class LogBuffer {
  private readonly kept: string[] = [];
  private bytes = 0;
  private dropped = 0;

  constructor(private readonly maxBytes: number) {}

  push(line: string): void {
    if (this.bytes + line.length > this.maxBytes) {
      this.dropped += 1;
      return;
    }
    this.bytes += line.length;
    this.kept.push(line);
  }

  lines(): string[] {
    return this.dropped > 0 ? [...this.kept, `… ${this.dropped} more log lines dropped`] : this.kept;
  }
}
