// Code mode: instead of one model round trip per tool call, the model writes a short script that calls the server's
// tools inside a sandbox and returns only what it needs. The catalog stays out of the model's context until searched.
export interface CodeModeOptions {
  // also: the normal tools stay listed beside the code-mode ones. only: tools/list shows whoami and the code-mode
  // tools alone, so a client's context holds three small tools however large the catalog is. Either way every tool
  // stays callable by name.
  expose: 'also' | 'only';
  // Scope needed to search the catalog and start a script; every tool the script calls still checks its own scope
  requiredScope: string;
  limits?: Partial<CodeModeLimits>;
}

export interface CodeModeLimits {
  // Wall clock for the whole script, tool calls included
  timeoutMs: number;
  // Time the script itself may execute; QuickJS shares the server's event loop, so this is the longest a script can
  // block it
  cpuMs: number;
  // Scripts running at once in this process; worst-case sandbox memory is this times memoryBytes
  maxConcurrentRuns: number;
  // How long a run waits for a free slot before it is refused as busy
  queueTimeoutMs: number;
  memoryBytes: number;
  stackBytes: number;
  maxToolCalls: number;
  // Tool calls in flight at once, so a Promise.all over hundreds of ids cannot drain the database pool
  maxConcurrentCalls: number;
  // The script's JSON-serialised return value; larger results fail and ask for a narrower projection
  maxResultBytes: number;
  maxLogBytes: number;
}

export const DEFAULT_CODE_MODE_LIMITS: CodeModeLimits = {
  timeoutMs: 60_000,
  cpuMs: 1_000,
  maxConcurrentRuns: 4,
  queueTimeoutMs: 10_000,
  memoryBytes: 64 * 1024 * 1024,
  stackBytes: 1024 * 1024,
  maxToolCalls: 200,
  maxConcurrentCalls: 4,
  maxResultBytes: 100_000,
  maxLogBytes: 20_000,
};

export const RUN_CODE_TOOL = 'run_code';
export const SEARCH_TOOLS_TOOL = 'search_tools';
export const GET_TOOL_TYPES_TOOL = 'get_tool_types';
export const CODE_MODE_TOOL_NAMES: ReadonlySet<string> = new Set([
  RUN_CODE_TOOL,
  SEARCH_TOOLS_TOOL,
  GET_TOOL_TYPES_TOOL,
]);

export function resolveCodeModeLimits(limits: Partial<CodeModeLimits> | undefined): CodeModeLimits {
  return { ...DEFAULT_CODE_MODE_LIMITS, ...limits };
}
