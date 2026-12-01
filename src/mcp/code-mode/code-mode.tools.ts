import { randomUUID } from 'node:crypto';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { Inject, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { z } from 'zod';
import { MCP_SERVER_OPTIONS, type McpServerOptions } from '../mcp.options';
import type { McpPrincipal } from '../mcp-principal';
import { defineTool, type McpToolProvider, McpTools, type ToolDefinition } from '../tool-definition';
import { ToolRegistry } from '../tool-registry';
import {
  CODE_MODE_TOOL_NAMES,
  type CodeModeLimits,
  GET_TOOL_TYPES_TOOL,
  RUN_CODE_TOOL,
  resolveCodeModeLimits,
  SEARCH_TOOLS_TOOL,
} from './code-mode.options';
import { CodeSandbox, type SandboxCallOutcome, type SandboxRunResult } from './code-sandbox';
import { searchTools, summarize, toolDeclaration } from './tool-catalog';

const SANDBOX_API = [
  '// Globals a run_code script has — nothing else (no fetch, require, process, timers or filesystem):',
  '// tools.<name>(args) and callTool(name, args) call a tool and resolve to its result; a failed call throws',
  '// ToolError { name: "ToolError", message, tool, status, label, errors }. console.log/info/warn/error are captured.',
  'declare const tools: Record<string, (args?: object) => Promise<unknown>>;',
  'declare function callTool(name: string, args?: object): Promise<unknown>;',
].join('\n');

const searchToolsSchema = z.object({
  query: z
    .string()
    .max(200)
    .optional()
    .describe(
      'Words to match against tool names, titles and descriptions, e.g. "plan unlocks". Omit to list every tool.',
    ),
  limit: z.number().int().min(1).max(100).default(20).describe('Most tools to return'),
  detail: z
    .enum(['brief', 'signature'])
    .default('brief')
    .describe('brief: name, title, first sentence and hints. signature: also the tools.<name>(args) call line'),
});

const getToolTypesSchema = z.object({
  names: z.array(z.string().min(1)).min(1).max(25).describe('Tool names from search_tools'),
});

const runCodeSchema = z.object({
  code: z
    .string()
    .min(1)
    .max(50_000)
    .describe(
      'JavaScript: the body of an async function (use await and return), or an async arrow function. Call tools as await tools.<name>({...}); return only what you need.',
    ),
});

// Code mode as three tools any server built on this module can switch on: search the catalog, read the TypeScript
// of the tools a script will call, and run the script. A script's tool calls go through ToolRegistry.execute with
// the caller's own principal, so scope checks, validation, confirm rules and the audit line are the same as a
// direct call; the run's own line ties them together by run id.
@Injectable()
@McpTools()
export class CodeModeTools implements McpToolProvider, OnApplicationBootstrap {
  private readonly logger = new Logger(CodeModeTools.name);
  private readonly sandbox: CodeSandbox;
  private readonly limits: CodeModeLimits;
  private readonly requiredScope: string;

  constructor(
    private readonly registry: ToolRegistry,
    @Inject(MCP_SERVER_OPTIONS) options: McpServerOptions,
  ) {
    if (!options.codeMode) throw new Error('CodeModeTools is registered without codeMode options.');
    this.limits = resolveCodeModeLimits(options.codeMode.limits);
    this.sandbox = new CodeSandbox(this.limits);
    this.requiredScope = options.codeMode.requiredScope;
  }

  // In the background: a failure here only means the first script loads the sandbox itself
  onApplicationBootstrap(): void {
    this.sandbox
      .warmUp()
      .catch((error: unknown) => this.logger.warn(`Code-mode sandbox warm-up failed: ${String(error)}`));
  }

  tools(): ToolDefinition[] {
    return [this.searchTools(), this.getToolTypes(), this.runCode()];
  }

  private searchTools(): ToolDefinition {
    return defineTool({
      name: SEARCH_TOOLS_TOOL,
      title: 'Search tools',
      description:
        'Finds the tools a run_code script can call with your scopes, by words in their names, titles and descriptions. Returns each match’s name, first sentence and read-only/destructive hints; follow with get_tool_types for the argument types of the ones you will call.',
      inputSchema: searchToolsSchema,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
      requiredScope: this.requiredScope,
      handler: async (principal, { query, limit, detail }) => {
        const catalog = this.callableTools(principal);
        const matches = searchTools(catalog, query);
        return {
          total: catalog.length,
          matched: matches.length,
          tools: matches.slice(0, limit).map((tool) => summarize(tool, detail === 'signature')),
        };
      },
    });
  }

  private getToolTypes(): ToolDefinition {
    return defineTool({
      name: GET_TOOL_TYPES_TOOL,
      title: 'Get tool types',
      description:
        'Returns TypeScript declarations for the named tools — each one’s argument type with field docs and its tools.<name>(args) call — plus the globals a run_code script has. Read these before writing the script.',
      inputSchema: getToolTypesSchema,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
      requiredScope: this.requiredScope,
      handler: async (principal, { names }) => {
        const byName = new Map(this.callableTools(principal).map((tool) => [tool.name, tool]));
        const declarations = names.flatMap((name) => {
          const tool = byName.get(name);
          return tool ? [toolDeclaration(tool)] : [];
        });
        return {
          declarations: [SANDBOX_API, ...declarations].join('\n\n'),
          // Names that do not exist, or that your scopes cannot call
          unknown: names.filter((name) => !byName.has(name)),
        };
      },
    });
  }

  private runCode(): ToolDefinition {
    const { timeoutMs, cpuMs, maxToolCalls, maxResultBytes } = this.limits;
    return defineTool({
      name: RUN_CODE_TOOL,
      title: 'Run code',
      description: [
        'Runs JavaScript in a sandbox that can call this server’s tools, and returns only what the script returns — so a task needing many calls (read a matrix, filter it, write it back; loop over ids) is one round trip and large results never reach your context.',
        'Find tools with search_tools and read their types with get_tool_types first.',
        'Call tools as `await tools.<name>({...})` (or callTool(name, args)); calls can run in parallel with Promise.all. A failed call throws a ToolError with status, label, detail and field errors — catch it to carry on.',
        'Writes keep their rules: pass dryRun: true to rehearse, confirm: true where a tool demands it. Calls that ran before a failure keep their effects, and so do calls you start without awaiting (counted in pendingToolCalls) — await every write.',
        `Limits: ${timeoutMs / 1000} s in all, ${cpuMs / 1000} s of the script's own computing (tool calls excluded), ${maxToolCalls} tool calls, ${Math.round(maxResultBytes / 1000)} KB of returned JSON. No fetch, require, timers or filesystem. console.log output comes back in logs.`,
      ].join(' '),
      inputSchema: runCodeSchema,
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false },
      requiredScope: this.requiredScope,
      handler: (principal, { code }) => this.run(principal, code),
    });
  }

  private async run(principal: McpPrincipal, code: string): Promise<SandboxRunResult & { runId: string }> {
    const runId = randomUUID().slice(0, 8);
    const via = `${RUN_CODE_TOOL}:${runId}`;
    const result = await this.sandbox.run(code, async (name, args) => {
      if (CODE_MODE_TOOL_NAMES.has(name)) {
        return {
          ok: false,
          problem: {
            status: 400,
            label: 'Not Callable',
            detail: `${name} cannot be called from a script.`,
            errors: [],
          },
        };
      }
      return toSandboxOutcome(await this.registry.execute(name, args, principal, via));
    });
    this.logger.log(
      `mcp run_code run=${runId} user=${principal.userId} ok=${result.ok} calls=${result.toolCalls} ms=${result.ms} cpu=${result.cpuMs}${result.error ? ` error=${result.error.name}` : ''}`,
    );
    return { runId, ...result };
  }

  // The tools the caller's scopes allow, but code mode's own — a script cannot start another script
  private callableTools(principal: McpPrincipal) {
    return this.registry.toolsFor(principal).filter((tool) => !CODE_MODE_TOOL_NAMES.has(tool.name));
  }
}

// A tool result as the script sees it: the payload the tool returned, or the problem it failed with
export function toSandboxOutcome(result: CallToolResult): SandboxCallOutcome {
  const [block] = result.content;
  const text = block?.type === 'text' ? block.text : undefined;
  if (result.isError) {
    const problem = (result.structuredContent ?? {}) as Record<string, unknown>;
    return {
      ok: false,
      problem: {
        status: typeof problem.status === 'number' ? problem.status : 500,
        label: typeof problem.label === 'string' ? problem.label : undefined,
        detail: typeof problem.detail === 'string' ? problem.detail : (text ?? 'The tool call failed.'),
        errors: Array.isArray(problem.errors) ? problem.errors : [],
      },
    };
  }
  return { ok: true, value: text === undefined ? null : JSON.parse(text) };
}
