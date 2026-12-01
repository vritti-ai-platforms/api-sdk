type JsonSchema = Record<string, unknown>;

const IDENTIFIER = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
const MAX_DEPTH = 12;

function isRecord(value: unknown): value is JsonSchema {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function propertyKey(key: string): string {
  return IDENTIFIER.test(key) ? key : JSON.stringify(key);
}

// One-line comment text: newlines flattened and a closing marker escaped, so a description can never end the comment
function commentText(value: string): string {
  return value.replace(/\s+/g, ' ').replace(/\*\//g, '*\\/').trim();
}

// The notes a property's doc comment carries besides its description: format, default and bounds
function propertyNotes(schema: JsonSchema): string[] {
  const notes: string[] = [];
  if (typeof schema.description === 'string') notes.push(commentText(schema.description));
  if (typeof schema.format === 'string') notes.push(`format: ${schema.format}`);
  if (schema.default !== undefined) notes.push(`default: ${JSON.stringify(schema.default)}`);
  if (typeof schema.minimum === 'number') notes.push(`min: ${schema.minimum}`);
  if (typeof schema.maximum === 'number') notes.push(`max: ${schema.maximum}`);
  if (typeof schema.minItems === 'number') notes.push(`minItems: ${schema.minItems}`);
  if (typeof schema.maxItems === 'number') notes.push(`maxItems: ${schema.maxItems}`);
  return notes;
}

// Renders a JSON Schema as a TypeScript type expression the model can read. $refs into the root's $defs are inlined
// (a recursive one becomes unknown), so each tool's declaration stands alone.
export function jsonSchemaToTypeScript(schema: unknown, root: unknown = schema, indent = '', depth = 0): string {
  if (!isRecord(schema) || depth > MAX_DEPTH) return 'unknown';

  if (typeof schema.$ref === 'string') {
    const match = /^#\/(?:\$defs|definitions)\/(.+)$/.exec(schema.$ref);
    const defs = isRecord(root) ? (root.$defs ?? root.definitions) : undefined;
    const defName = match?.[1];
    const target = defName !== undefined && isRecord(defs) ? defs[defName] : undefined;
    return target ? jsonSchemaToTypeScript(target, root, indent, depth + 1) : 'unknown';
  }
  if (schema.const !== undefined) return JSON.stringify(schema.const);
  if (Array.isArray(schema.enum)) return schema.enum.map((value) => JSON.stringify(value)).join(' | ') || 'never';

  for (const key of ['anyOf', 'oneOf'] as const) {
    const options = schema[key];
    if (Array.isArray(options)) {
      return unionOf(options.map((option) => jsonSchemaToTypeScript(option, root, indent, depth + 1)));
    }
  }
  if (Array.isArray(schema.allOf)) {
    return schema.allOf.map((part) => jsonSchemaToTypeScript(part, root, indent, depth + 1)).join(' & ') || 'unknown';
  }

  if (Array.isArray(schema.type)) {
    return unionOf(schema.type.map((type) => jsonSchemaToTypeScript({ ...schema, type }, root, indent, depth + 1)));
  }

  switch (schema.type) {
    case 'string':
      return 'string';
    case 'number':
    case 'integer':
      return 'number';
    case 'boolean':
      return 'boolean';
    case 'null':
      return 'null';
    case 'array': {
      const item = jsonSchemaToTypeScript(schema.items, root, indent, depth + 1);
      return item.startsWith('{') || !/[|&]/.test(item) ? `${item}[]` : `Array<${item}>`;
    }
    case 'object':
      return objectType(schema, root, indent, depth);
    default:
      return isRecord(schema.properties) ? objectType(schema, root, indent, depth) : 'unknown';
  }
}

function unionOf(parts: string[]): string {
  const unique = [...new Set(parts)];
  return unique.length > 0 ? unique.join(' | ') : 'unknown';
}

function objectType(schema: JsonSchema, root: unknown, indent: string, depth: number): string {
  const properties = isRecord(schema.properties) ? schema.properties : {};
  const required = new Set(Array.isArray(schema.required) ? schema.required.filter((k) => typeof k === 'string') : []);
  const inner = `${indent}  `;
  const lines: string[] = [];

  for (const [key, value] of Object.entries(properties)) {
    const notes = isRecord(value) ? propertyNotes(value) : [];
    if (notes.length > 0) lines.push(`${inner}/** ${notes.join('; ')} */`);
    const optional = required.has(key) ? '' : '?';
    lines.push(`${inner}${propertyKey(key)}${optional}: ${jsonSchemaToTypeScript(value, root, inner, depth + 1)};`);
  }

  const extra = schema.additionalProperties;
  if (isRecord(extra)) {
    lines.push(`${inner}[key: string]: ${jsonSchemaToTypeScript(extra, root, inner, depth + 1)};`);
  } else if (extra === true && lines.length === 0) {
    return 'Record<string, unknown>';
  }

  return lines.length > 0 ? `{\n${lines.join('\n')}\n${indent}}` : '{}';
}

export function pascalCase(name: string): string {
  return name
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join('');
}
