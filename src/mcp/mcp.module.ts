import { type DynamicModule, Module } from '@nestjs/common';
import { DiscoveryModule } from '@nestjs/core';
import { CodeModeTools } from './code-mode/code-mode.tools';
import { MCP_SERVER_OPTIONS, type McpModuleOptions, type McpServerOptions } from './mcp.options';
import { MCP_PRINCIPAL_FACTORY, principalFromOAuth } from './mcp-principal';
import { McpRequestHandler } from './mcp-request.handler';
import { McpSchemaRegistry } from './mcp-schema-registry';
import { McpServerFactory } from './mcp-server.factory';
import { McpTransportFactory } from './mcp-transport.factory';
import { PromptRegistry } from './prompt-registry';
import { ToolRegistry } from './tool-registry';
import { McpBuiltinTools } from './tools/builtin.tools';

// The MCP plumbing a server shares: transport, protocol server, request handler, schema registry and tool registry.
// The server keeps what is its own — the controller carrying the route and its @Require(), and the @McpTools()
// providers each feature module registers beside its controllers.
@Module({})
export class McpModule {
  static forRoot(options: McpModuleOptions): DynamicModule {
    const serverOptions: McpServerOptions = {
      name: options.name,
      version: options.version,
      instructions: options.instructions,
      codeMode: options.codeMode,
    };
    return {
      module: McpModule,
      imports: [DiscoveryModule],
      providers: [
        { provide: MCP_SERVER_OPTIONS, useValue: serverOptions },
        { provide: MCP_PRINCIPAL_FACTORY, useValue: options.principal ?? principalFromOAuth },
        McpTransportFactory,
        McpServerFactory,
        McpRequestHandler,
        McpSchemaRegistry,
        ToolRegistry,
        PromptRegistry,
        // whoami — every server gets it
        McpBuiltinTools,
        // search_tools, get_tool_types and run_code — only when the server opts in
        ...(options.codeMode ? [CodeModeTools] : []),
      ],
      exports: [McpRequestHandler, McpSchemaRegistry, ToolRegistry, PromptRegistry],
    };
  }
}
