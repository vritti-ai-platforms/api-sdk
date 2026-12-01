import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import {
  CallToolRequestSchema,
  GetPromptRequestSchema,
  ListPromptsRequestSchema,
  ListResourcesRequestSchema,
  ListToolsRequestSchema,
  ReadResourceRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import { Inject, Injectable } from '@nestjs/common';
import { MCP_SERVER_OPTIONS, type McpServerOptions } from './mcp.options';
import type { McpPrincipal } from './mcp-principal';
import { PromptRegistry } from './prompt-registry';
import { ToolRegistry } from './tool-registry';

// Builds the protocol server for one request, binding the tool, prompt and resource handlers to the caller's principal.
// Deliberately the low-level Server the SDK reserves for advanced use, not McpServer: registerTool only accepts a zod
// schema, and a DTO-backed tool's schema comes from the Swagger document so it cannot drift from its REST endpoint.
// The registries also validate DTO halves with class-validator and check scope in one place, which McpServer replaces.
@Injectable()
export class McpServerFactory {
  constructor(
    @Inject(MCP_SERVER_OPTIONS) private readonly options: McpServerOptions,
    private readonly toolRegistry: ToolRegistry,
    private readonly promptRegistry: PromptRegistry,
  ) {}

  create(principal: McpPrincipal): Server {
    // A capability is only advertised when something is registered under it, so a server with no prompts does not
    // invite a client to ask for a list it cannot answer
    const server = new Server(
      { name: this.options.name, version: this.options.version },
      {
        capabilities: {
          tools: {},
          ...(this.promptRegistry.hasPrompts() ? { prompts: {} } : {}),
          ...(this.promptRegistry.hasResources() ? { resources: {} } : {}),
        },
        instructions: this.instructions(),
      },
    );
    server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: this.toolRegistry.listTools() }));
    server.setRequestHandler(CallToolRequestSchema, async (request) =>
      this.toolRegistry.execute(request.params.name, request.params.arguments, principal),
    );
    server.setRequestHandler(ListPromptsRequestSchema, async () => ({
      prompts: this.promptRegistry.listPrompts(principal),
    }));
    server.setRequestHandler(GetPromptRequestSchema, async (request) =>
      this.promptRegistry.getPrompt(request.params.name, request.params.arguments, principal),
    );
    server.setRequestHandler(ListResourcesRequestSchema, async () => ({
      resources: this.promptRegistry.listResources(principal),
    }));
    server.setRequestHandler(ReadResourceRequestSchema, async (request) =>
      this.promptRegistry.readResource(request.params.uri, principal),
    );
    return server;
  }

  // The server's own instructions, plus how to use code mode when it is on. With the catalog exposed only through code
  // mode, the tools the server's own instructions name are reached from run_code, so say that first.
  private instructions(): string | undefined {
    const codeMode = this.options.codeMode;
    if (!codeMode) return this.options.instructions;
    const guidance =
      codeMode.expose === 'only'
        ? 'Code mode: the tools named here are not listed directly — find them with search_tools, read their TypeScript with get_tool_types, and call them from a run_code script as tools.<name>(args). Do a whole task in one script and return only the answer.'
        : 'Code mode: for any task needing more than a couple of tool calls, or large reads you only need part of, find tools with search_tools, read their TypeScript with get_tool_types, then do the whole task in one run_code script that returns only the answer.';
    return [this.options.instructions, guidance].filter(Boolean).join(' ');
  }
}
