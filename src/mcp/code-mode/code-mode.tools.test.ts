import 'reflect-metadata';
import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { Logger } from '@nestjs/common';
import type { DiscoveryService, Reflector } from '@nestjs/core';
import { z } from 'zod';
import { ConflictException } from '../../exceptions';
import type { McpServerOptions } from '../mcp.options';
import { McpPrincipal } from '../mcp-principal';
import type { McpSchemaRegistry } from '../mcp-schema-registry';
import { defineTool, type McpToolProvider, type ToolDefinition } from '../tool-definition';
import { ToolRegistry } from '../tool-registry';
import { CodeModeTools } from './code-mode.tools';

Logger.overrideLogger(false);

const plans = new Map([
  ['p-1', ['view', 'add']],
  ['p-2', ['view']],
]);

class PlanTools implements McpToolProvider {
  tools(): ToolDefinition[] {
    return [
      defineTool({
        name: 'get_plan',
        title: 'Get plan',
        description: 'Returns a plan with its unlocked permission codes.',
        inputSchema: z.object({ planId: z.string() }),
        annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
        requiredScope: 'admin:read',
        handler: async (_principal, { planId }) => ({ planId, codes: plans.get(planId) ?? [] }),
      }),
      defineTool({
        name: 'delete_plan',
        title: 'Delete plan',
        description: 'Deletes a plan.',
        inputSchema: z.object({ planId: z.string() }),
        annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false },
        requiredScope: 'admin:write',
        handler: async () => {
          throw new ConflictException({ label: 'Plan In Use', detail: 'Organisations are on this plan.' });
        },
      }),
    ];
  }
}

function setup(expose: 'also' | 'only' = 'also') {
  const options: McpServerOptions = {
    name: 'test',
    version: '1.0.0',
    codeMode: { expose, requiredScope: 'admin:read', limits: { timeoutMs: 2_000 } },
  };
  const providers: McpToolProvider[] = [new PlanTools()];
  const discovery = {
    getProviders: () => providers.map((instance) => ({ metatype: instance.constructor, instance })),
  } as unknown as DiscoveryService;
  const reflector = { get: () => true } as unknown as Reflector;
  const registry = new ToolRegistry(discovery, reflector, {} as McpSchemaRegistry, options);
  providers.push(new CodeModeTools(registry, options));
  registry.onApplicationBootstrap();
  return registry;
}

function payload(result: CallToolResult): Record<string, unknown> {
  assert.equal(result.isError, undefined);
  return result.structuredContent as Record<string, unknown>;
}

const reader = new McpPrincipal('u-1', ['admin:read']);
const writer = new McpPrincipal('u-1', ['admin:read', 'admin:write']);

describe('CodeModeTools', () => {
  it('lists just the code-mode tools in only mode and everything in also mode', () => {
    assert.deepEqual(
      setup('only')
        .listTools()
        .map((tool) => tool.name),
      ['search_tools', 'get_tool_types', 'run_code'],
    );
    assert.equal(setup('also').listTools().length, 5);
  });

  it('searches only the tools the caller’s scopes allow, never its own', async () => {
    const registry = setup();
    const names = (result: Record<string, unknown>) =>
      (result.tools as Array<{ name: string }>).map((tool) => tool.name);
    const forReader = payload(await registry.execute('search_tools', { query: 'plan' }, reader));
    assert.deepEqual(names(forReader), ['get_plan']);
    assert.equal(forReader.total, 1);
    const forWriter = payload(await registry.execute('search_tools', { query: 'plan' }, writer));
    assert.deepEqual(names(forWriter), ['delete_plan', 'get_plan']);
  });

  it('returns TypeScript for named tools and lists unknown or out-of-scope names', async () => {
    const result = payload(
      await setup().execute('get_tool_types', { names: ['get_plan', 'delete_plan', 'nope'] }, reader),
    );
    assert.match(String(result.declarations), /type GetPlanArgs = \{\n {2}planId: string;\n\};/);
    assert.doesNotMatch(String(result.declarations), /DeletePlanArgs/);
    assert.match(String(result.declarations), /declare const tools/);
    assert.deepEqual(result.unknown, ['delete_plan', 'nope']);
  });

  it('runs a script whose calls go through the registry with the caller’s scopes', async () => {
    const registry = setup();
    const result = payload(
      await registry.execute(
        'run_code',
        {
          code: `
            const rows = await Promise.all(['p-1', 'p-2'].map((planId) => tools.get_plan({ planId })));
            let denied;
            try { await tools.delete_plan({ planId: 'p-1' }); } catch (e) { denied = [e.status, e.label]; }
            let nested;
            try { await tools.run_code({ code: 'return 1' }); } catch (e) { nested = e.label; }
            return { withAdd: rows.filter((r) => r.codes.includes('add')).map((r) => r.planId), denied, nested };
          `,
        },
        reader,
      ),
    );
    assert.equal(result.ok, true);
    assert.deepEqual(result.result, { withAdd: ['p-1'], denied: [403, 'Insufficient Scope'], nested: 'Not Callable' });
    assert.equal(result.toolCalls, 4);
    assert.match(String(result.runId), /^[0-9a-f]{8}$/);
  });

  it('carries a tool’s problem into the script', async () => {
    const result = payload(
      await setup().execute('run_code', { code: "await tools.delete_plan({ planId: 'p-1' });" }, writer),
    );
    assert.equal(result.ok, false);
    assert.deepEqual(
      { ...(result.error as Record<string, unknown>), stack: undefined },
      {
        name: 'ToolError',
        message: 'Organisations are on this plan.',
        tool: 'delete_plan',
        status: 409,
        label: 'Plan In Use',
        errors: [],
        stack: undefined,
      },
    );
  });

  it('needs the code-mode scope to start a script', async () => {
    const result = await setup().execute('run_code', { code: 'return 1' }, new McpPrincipal('u-1', []));
    assert.equal(result.isError, true);
    assert.equal((result.structuredContent as { status: number }).status, 403);
  });
});
