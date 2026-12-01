// Model Context Protocol plumbing for a NestJS + Fastify server: one stateless Streamable HTTP endpoint whose tools
// are discovered from @McpTools() providers and run through a shared scope, validation and error-mapping pipeline.

export {
  CODE_MODE_TOOL_NAMES,
  type CodeModeLimits,
  type CodeModeOptions,
  DEFAULT_CODE_MODE_LIMITS,
  GET_TOOL_TYPES_TOOL,
  RUN_CODE_TOOL,
  SEARCH_TOOLS_TOOL,
} from './code-mode/code-mode.options';
export { CodeModeTools } from './code-mode/code-mode.tools';
export { CodeSandbox, type SandboxRunResult } from './code-mode/code-sandbox';
export { jsonSchemaToTypeScript } from './code-mode/json-schema-to-ts';
export { applyListQuery } from './list-query';
export { McpModule } from './mcp.module';
export { MCP_SERVER_OPTIONS, type McpModuleOptions, type McpServerOptions } from './mcp.options';
export { MCP_PRINCIPAL_FACTORY, McpPrincipal, type McpPrincipalFactory, principalFromOAuth } from './mcp-principal';
export { McpRequestHandler } from './mcp-request.handler';
export { McpSchemaRegistry } from './mcp-schema-registry';
export { McpServerFactory } from './mcp-server.factory';
export { McpTransportFactory } from './mcp-transport.factory';
export {
  MCP_PROMPT_PROVIDER_KEY,
  MCP_RESOURCE_PROVIDER_KEY,
  type McpPromptProvider,
  McpPrompts,
  type McpResourceProvider,
  McpResources,
  type PromptArgument,
  type PromptDefinition,
  type ResourceDefinition,
} from './prompt-definition';
export { PromptRegistry } from './prompt-registry';
export {
  confirmSchema,
  dryRunSchema,
  type EntityRef,
  entityRefSchema,
  idSchema,
  type ListQuery,
  listQueryShape,
} from './schemas/common.schema';
export {
  type DtoToolDefinition,
  defineDtoTool,
  defineTool,
  MCP_TOOL_PROVIDER_KEY,
  type McpToolAnnotations,
  type McpToolProvider,
  McpTools,
  type ToolDefinition,
} from './tool-definition';
export { ToolRegistry } from './tool-registry';
export { problemFromError, type ToolFieldError, type ToolProblem, toolError, toolOk } from './tool-result';
export { McpBuiltinTools } from './tools/builtin.tools';
export { McpValidationError, validateDto } from './validate-dto';
