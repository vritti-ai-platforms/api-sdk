import type { Tool } from '@modelcontextprotocol/sdk/types.js';
import { jsonSchemaToTypeScript, pascalCase } from './json-schema-to-ts';

export interface ToolSummary {
  name: string;
  title?: string;
  summary: string;
  readOnly: boolean;
  destructive: boolean;
  signature?: string;
}

const WORD = /[a-z0-9]+/g;

function words(text: string | undefined): string[] {
  return (text ?? '').toLowerCase().match(WORD) ?? [];
}

// A tool description's first sentence — enough to choose a tool without reading its whole contract
export function firstSentence(description: string | undefined): string {
  const text = (description ?? '').replace(/\s+/g, ' ').trim();
  const end = text.search(/[.!?](\s|$)/);
  return end === -1 ? text : text.slice(0, end + 1);
}

export function argsTypeName(tool: Tool): string {
  return `${pascalCase(tool.name)}Args`;
}

export function summarize(tool: Tool, withSignature: boolean): ToolSummary {
  const summary: ToolSummary = {
    name: tool.name,
    title: tool.title,
    summary: firstSentence(tool.description),
    readOnly: tool.annotations?.readOnlyHint === true,
    destructive: tool.annotations?.destructiveHint === true,
  };
  if (withSignature) summary.signature = `tools.${tool.name}(args: ${argsTypeName(tool)}): Promise<unknown>`;
  return summary;
}

// Ranks tools against a free-text query: every query word must appear somewhere in the tool's name, title or
// description, and hits in the name weigh most. Tool names are snake_case verb_noun, so "plan unlock" finds
// get_plan_unlocks and set_plan_unlocks.
export function searchTools(catalog: Tool[], query: string | undefined): Tool[] {
  const terms = [...new Set(words(query))];
  if (terms.length === 0) return [...catalog].sort((a, b) => a.name.localeCompare(b.name));

  const scored: Array<{ tool: Tool; score: number }> = [];
  for (const tool of catalog) {
    const name = words(tool.name);
    const title = words(tool.title);
    const description = words(tool.description);
    let score = 0;
    let matchedAll = true;
    for (const term of terms) {
      const inName = name.some((word) => word.startsWith(term));
      const inTitle = title.some((word) => word.startsWith(term));
      const inDescription = description.some((word) => word.startsWith(term));
      if (!inName && !inTitle && !inDescription) {
        matchedAll = false;
        break;
      }
      score += (inName ? 5 : 0) + (inTitle ? 2 : 0) + (inDescription ? 1 : 0);
    }
    if (matchedAll) scored.push({ tool, score: score - name.length * 0.1 });
  }
  return scored.sort((a, b) => b.score - a.score || a.tool.name.localeCompare(b.tool.name)).map(({ tool }) => tool);
}

// The TypeScript a script is written against for one tool: its argument type, doc comment and call signature
export function toolDeclaration(tool: Tool): string {
  const typeName = argsTypeName(tool);
  const hints = [
    tool.annotations?.readOnlyHint ? 'read-only' : 'writes',
    tool.annotations?.destructiveHint ? 'destructive' : undefined,
  ].filter(Boolean);
  const description = (tool.description ?? '').replace(/\*\//g, '*\\/').trim();
  return [
    `/** ${tool.title ? `${tool.title} — ` : ''}${description} (${hints.join(', ')}) */`,
    `type ${typeName} = ${jsonSchemaToTypeScript(tool.inputSchema)};`,
    `// tools.${tool.name}(args: ${typeName}): Promise<unknown>`,
  ].join('\n');
}
