import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { type CodeModeLimits, DEFAULT_CODE_MODE_LIMITS } from './code-mode.options';
import { CodeSandbox, type SandboxCallOutcome, type SandboxToolCaller } from './code-sandbox';

function limits(overrides: Partial<CodeModeLimits> = {}): CodeModeLimits {
  return { ...DEFAULT_CODE_MODE_LIMITS, timeoutMs: 2_000, ...overrides };
}

// Each call gets a sandbox with its own limits; run(code, caller, limits) keeps the tests short
const sandbox = {
  run: (code: string, caller: SandboxToolCaller, runLimits: CodeModeLimits) =>
    new CodeSandbox(runLimits).run(code, caller),
};

// Echoes every call back after a tick, so the script really awaits the host
const echo: SandboxToolCaller = async (name, args) => {
  await new Promise((resolve) => setTimeout(resolve, 1));
  return { ok: true, value: { name, args } };
};

describe('CodeSandbox', () => {
  it('runs a function body and returns its value', async () => {
    const result = await sandbox.run('const x = 2; return { doubled: x * 2 };', echo, limits());
    assert.equal(result.ok, true);
    assert.deepEqual(result.result, { doubled: 4 });
    assert.equal(result.toolCalls, 0);
  });

  it('runs an async arrow function', async () => {
    const result = await sandbox.run('async () => { return [1, 2, 3].map((n) => n * 10); }', echo, limits());
    assert.deepEqual(result.result, [10, 20, 30]);
  });

  it('invokes an async arrow with parameters and an async function expression', async () => {
    const arrow = await sandbox.run('async (x = 2) => { return x * 3; }', echo, limits());
    assert.equal(arrow.result, 6);
    const fn = await sandbox.run('async function main() { return "fn"; }', echo, limits());
    assert.equal(fn.result, 'fn');
  });

  it('keeps reading a hostile thrown value inside a short limit', async () => {
    for (const code of ['throw { get message() { while (true) {} } };', 'throw { toJSON() { while (true) {} } };']) {
      const started = Date.now();
      const result = await sandbox.run(code, echo, limits({ cpuMs: 100, timeoutMs: 10_000 }));
      assert.equal(result.ok, false);
      assert.ok(Date.now() - started < 1_000, code);
    }
  });

  it('reports tool calls left running', async () => {
    const slow: SandboxToolCaller = async () => {
      await new Promise((resolve) => setTimeout(resolve, 100));
      return { ok: true, value: 1 };
    };
    const result = await sandbox.run('tools.slow({}); tools.slow({}); return "early";', slow, limits());
    assert.equal(result.result, 'early');
    assert.equal(result.pendingToolCalls, 2);
  });

  it('calls tools through the tools proxy and callTool, in parallel too', async () => {
    const result = await sandbox.run(
      `
      const one = await tools.get_plan({ id: 'p-1' });
      const many = await Promise.all(['a', 'b', 'c'].map((id) => callTool('get_role', { id })));
      return { one, ids: many.map((r) => r.args.id) };
      `,
      echo,
      limits(),
    );
    assert.equal(result.ok, true);
    assert.deepEqual(result.result, { one: { name: 'get_plan', args: { id: 'p-1' } }, ids: ['a', 'b', 'c'] });
    assert.equal(result.toolCalls, 4);
  });

  it('throws a ToolError the script can catch, and reports an uncaught one', async () => {
    const failing: SandboxToolCaller = async (): Promise<SandboxCallOutcome> => ({
      ok: false,
      problem: { status: 409, label: 'Feature In Use', detail: 'Remove the grants first.', errors: [] },
    });
    const caught = await sandbox.run(
      'try { await tools.delete_feature({}); } catch (e) { return [e.name, e.status, e.label, e.tool]; }',
      failing,
      limits(),
    );
    assert.deepEqual(caught.result, ['ToolError', 409, 'Feature In Use', 'delete_feature']);

    const uncaught = await sandbox.run('await tools.delete_feature({});', failing, limits());
    assert.equal(uncaught.ok, false);
    assert.equal(uncaught.error?.name, 'ToolError');
    assert.equal(uncaught.error?.message, 'Remove the grants first.');
    assert.equal(uncaught.error?.status, 409);
    assert.equal(uncaught.error?.tool, 'delete_feature');
  });

  it('captures console output', async () => {
    const result = await sandbox.run(
      'console.log("rows", 3, { a: 1 }); console.warn("careful"); return 1;',
      echo,
      limits(),
    );
    assert.deepEqual(result.logs, ['rows 3 {"a":1}', '[warn] careful']);
  });

  it('exposes no host capabilities', async () => {
    const result = await sandbox.run(
      'return [typeof fetch, typeof require, typeof process, typeof setTimeout, typeof __hostCall, typeof __hostLog];',
      echo,
      limits(),
    );
    assert.deepEqual(result.result, ['undefined', 'undefined', 'undefined', 'undefined', 'undefined', 'undefined']);
  });

  it('stops a busy loop at the CPU budget, long before the deadline', async () => {
    const started = Date.now();
    const result = await sandbox.run('while (true) {}', echo, limits({ cpuMs: 100, timeoutMs: 10_000 }));
    assert.equal(result.ok, false);
    assert.equal(result.error?.name, 'CpuLimitError');
    assert.ok(Date.now() - started < 1_000);
  });

  it('cannot catch the CPU interrupt', async () => {
    const result = await sandbox.run(
      'try { while (true) {} } catch (e) { return "swallowed"; }',
      echo,
      limits({ cpuMs: 100 }),
    );
    assert.equal(result.error?.name, 'CpuLimitError');
  });

  it('does not count time waiting on tool calls against the CPU budget', async () => {
    const slow: SandboxToolCaller = async () => {
      await new Promise((resolve) => setTimeout(resolve, 60));
      return { ok: true, value: 1 };
    };
    const result = await sandbox.run(
      'let n = 0; for (let i = 0; i < 4; i++) n += await tools.slow({}); return n;',
      slow,
      limits({ cpuMs: 50 }),
    );
    assert.equal(result.ok, true);
    assert.equal(result.result, 4);
    assert.ok(result.ms >= 240);
    assert.ok(result.cpuMs < 50);
  });

  it('stops a busy loop at the deadline when that comes first', async () => {
    const result = await sandbox.run('while (true) {}', echo, limits({ timeoutMs: 200, cpuMs: 10_000 }));
    assert.equal(result.ok, false);
    assert.equal(result.error?.name, 'TimeoutError');
  });

  it('stops a script stuck waiting on a tool call', async () => {
    const hanging: SandboxToolCaller = () => new Promise(() => undefined);
    const result = await sandbox.run('await tools.slow({}); return 1;', hanging, limits({ timeoutMs: 200 }));
    assert.equal(result.ok, false);
    assert.equal(result.error?.name, 'TimeoutError');
  });

  it('fails cleanly when the heap limit is reached', async () => {
    const result = await sandbox.run(
      'const a = []; while (true) a.push("x".repeat(1000000));',
      echo,
      limits({ memoryBytes: 16 * 1024 * 1024, timeoutMs: 10_000 }),
    );
    assert.equal(result.ok, false);
    assert.match(result.error?.message ?? '', /out of memory/);
  });

  it('caps the number of tool calls', async () => {
    const result = await sandbox.run(
      'for (let i = 0; i < 5; i++) await tools.ping({ i }); return "done";',
      echo,
      limits({ maxToolCalls: 3 }),
    );
    assert.equal(result.ok, false);
    assert.equal(result.error?.status, 429);
    assert.equal(result.toolCalls, 3);
  });

  it('limits calls in flight at once', async () => {
    let active = 0;
    let peak = 0;
    const tracked: SandboxToolCaller = async () => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise((resolve) => setTimeout(resolve, 5));
      active -= 1;
      return { ok: true, value: null };
    };
    const result = await sandbox.run(
      'await Promise.all(Array.from({ length: 12 }, (_, i) => tools.ping({ i }))); return "ok";',
      tracked,
      limits({ maxConcurrentCalls: 3 }),
    );
    assert.equal(result.result, 'ok');
    assert.equal(peak, 3);
  });

  it('refuses a result over the size limit', async () => {
    const result = await sandbox.run('return "x".repeat(5000);', echo, limits({ maxResultBytes: 1000 }));
    assert.equal(result.ok, false);
    assert.equal(result.error?.name, 'ResultTooLarge');
  });

  it('reports a syntax error', async () => {
    const result = await sandbox.run('return {', echo, limits());
    assert.equal(result.ok, false);
    assert.equal(result.error?.name, 'SyntaxError');
  });

  it('keeps working after runs abandoned mid-call or with unawaited calls', async () => {
    const hanging: SandboxToolCaller = () =>
      new Promise((resolve) => setTimeout(() => resolve({ ok: true, value: 1 }), 300));
    const abandoned = await sandbox.run('await tools.slow({});', hanging, limits({ timeoutMs: 50 }));
    assert.equal(abandoned.error?.name, 'TimeoutError');
    const unawaited = await sandbox.run('tools.slow({}); return "left one running";', hanging, limits());
    assert.equal(unawaited.result, 'left one running');
    await new Promise((resolve) => setTimeout(resolve, 350));
    const next = await sandbox.run('return 1 + 1;', echo, limits());
    assert.equal(next.result, 2);
  });

  it('queues runs past the concurrency cap and refuses them after the queue timeout', async () => {
    const shared = new CodeSandbox(limits({ maxConcurrentRuns: 1, queueTimeoutMs: 100 }));
    const slow: SandboxToolCaller = async () => {
      await new Promise((resolve) => setTimeout(resolve, 250));
      return { ok: true, value: 'done' };
    };
    const [first, refused] = await Promise.all([
      shared.run('return await tools.slow({});', slow),
      shared.run('return 1;', slow),
    ]);
    assert.equal(first.result, 'done');
    assert.equal(refused.ok, false);
    assert.equal(refused.error?.name, 'ServerBusy');

    const queued = new CodeSandbox(limits({ maxConcurrentRuns: 1, queueTimeoutMs: 1_000 }));
    const [a, b] = await Promise.all([queued.run('return await tools.slow({});', slow), queued.run('return 2;', slow)]);
    assert.equal(a.result, 'done');
    assert.equal(b.result, 2);
    assert.ok(b.ms >= 200);
  });

  it('keeps runs isolated from each other', async () => {
    await sandbox.run('globalThis.leak = 42; return 1;', echo, limits());
    const result = await sandbox.run('return typeof leak;', echo, limits());
    assert.equal(result.result, 'undefined');
  });
});
