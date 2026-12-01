import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import type { Tool } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { jsonSchemaToTypeScript } from './json-schema-to-ts';
import { firstSentence, searchTools, toolDeclaration } from './tool-catalog';

function tool(name: string, description: string, inputSchema: Tool['inputSchema'] = { type: 'object' }): Tool {
  return { name, description, inputSchema, annotations: { readOnlyHint: name.startsWith('get') } };
}

const catalog = [
  tool('get_plan_unlocks', 'What a plan sells. Large matrix view available.'),
  tool('set_plan_unlocks', 'Replaces the whole unlock matrix of a plan.'),
  tool('list_role_templates', 'Lists the role templates of a business.'),
  tool('delete_feature', 'Deletes a feature and its permissions.'),
];

describe('searchTools', () => {
  it('matches every query word, name hits first, then description hits', () => {
    assert.deepEqual(
      searchTools(catalog, 'plan unlock').map((t) => t.name),
      ['set_plan_unlocks', 'get_plan_unlocks'],
    );
    assert.deepEqual(
      searchTools(catalog, 'role').map((t) => t.name),
      ['list_role_templates'],
    );
  });

  it('matches word prefixes in descriptions', () => {
    assert.deepEqual(
      searchTools(catalog, 'permission').map((t) => t.name),
      ['delete_feature'],
    );
  });

  it('lists everything by name without a query', () => {
    assert.equal(searchTools(catalog, '').length, 4);
    assert.equal(searchTools(catalog, undefined)[0]?.name, 'delete_feature');
  });
});

describe('firstSentence', () => {
  it('cuts at the first sentence end', () => {
    assert.equal(firstSentence('What a plan sells. view matrix is large.'), 'What a plan sells.');
    assert.equal(firstSentence('No full stop'), 'No full stop');
  });
});

describe('jsonSchemaToTypeScript', () => {
  it('renders a zod schema with required, optional, enums, arrays and docs', () => {
    const schema = z.toJSONSchema(
      z.object({
        planId: z.uuid().describe('Plan UUID'),
        view: z.enum(['unlocked', 'matrix']).default('unlocked'),
        codes: z.array(z.string()).optional(),
        confirm: z.boolean().optional(),
      }),
      { io: 'input' },
    );
    const ts = jsonSchemaToTypeScript(schema);
    assert.match(ts, /\/\*\* Plan UUID; format: uuid \*\/\n {2}planId: string;/);
    assert.match(ts, /view\?: "unlocked" \| "matrix";/);
    assert.match(ts, /codes\?: string\[\];/);
    assert.match(ts, /confirm\?: boolean;/);
  });

  it('inlines $defs references and nullable unions', () => {
    const ts = jsonSchemaToTypeScript({
      type: 'object',
      required: ['unlocks'],
      properties: {
        unlocks: { type: 'array', items: { $ref: '#/$defs/Unlock' } },
        note: { type: ['string', 'null'] },
      },
      $defs: {
        Unlock: {
          type: 'object',
          required: ['featureId'],
          properties: { featureId: { type: 'string' }, platform: { enum: ['WEB', 'MOBILE'] } },
        },
      },
    });
    assert.match(ts, /unlocks: \{\n {4}featureId: string;\n {4}platform\?: "WEB" \| "MOBILE";\n {2}\}\[\];/);
    assert.match(ts, /note\?: string \| null;/);
  });

  it('stops on a recursive reference', () => {
    const ts = jsonSchemaToTypeScript({ $ref: '#/$defs/Node', $defs: { Node: { $ref: '#/$defs/Node' } } });
    assert.equal(ts, 'unknown');
  });
});

describe('toolDeclaration', () => {
  it('names the args type after the tool and shows the call', () => {
    const declaration = toolDeclaration(
      tool('get_plan_unlocks', 'What a plan sells.', {
        type: 'object',
        required: ['planId'],
        properties: { planId: { type: 'string' } },
      }),
    );
    assert.match(declaration, /type GetPlanUnlocksArgs = \{\n {2}planId: string;\n\};/);
    assert.match(declaration, /tools\.get_plan_unlocks\(args: GetPlanUnlocksArgs\): Promise<unknown>/);
    assert.match(declaration, /\(read-only\)/);
  });
});
