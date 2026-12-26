import { AgentToolInterface } from '@gitroom/nestjs-libraries/chat/agent.tool.interface';
import { checkAuth } from '@gitroom/nestjs-libraries/chat/auth.context';
import { createTool } from '@mastra/core/tools';
import { Injectable } from '@nestjs/common';
import z from 'zod';
import { ExternalMcpService } from '@gitroom/nestjs-libraries/database/prisma/external-mcp/external-mcp.service';

const org = (ctx: any) => JSON.parse((ctx.requestContext as any).get('organization')).id as string;
const ann = (title: string, ro: boolean, destructive = false) => ({ annotations: { title, readOnlyHint: ro, destructiveHint: destructive, idempotentHint: ro, openWorldHint: !ro } });

// The workspace's connected MCP servers (Higgsfield, the website's blog tools...) appear here,
// so one connection to Orbit gives an agent all of them
@Injectable()
export class ExternalToolsListTool implements AgentToolInterface {
  name = 'externalToolsList';
  optionalOnSelfHosted = true;
  constructor(private _mcp: ExternalMcpService) {}
  run() {
    return createTool({
      id: 'externalToolsList',
      description: 'List the other MCP servers this workspace connected (for example Higgsfield for image and video generation, or the tools of the company website for blog posts and media) and their tools. With no "server" it lists each server and its tool names. With a "server" (its short name) it returns every tool of that server with its description and input schema, which you need before calling it with externalToolCall. Generated media can then be attached to a post with integrationSchedulePostTool.',
      mcp: { annotations: ann('List connected tools', true).annotations },
      inputSchema: z.object({ server: z.string().optional().describe('Short name of one server, to see its tools in full') }),
      outputSchema: z.object({ output: z.any() }),
      execute: async (i, ctx) => {
        checkAuth(i, ctx);
        const servers = await this._mcp.toolsFor(org(ctx), i.server);
        if (i.server) return { output: servers.map((s) => ({ server: s.server, name: s.name, status: s.status, tools: s.tools.map((t) => ({ tool: t.name, description: String(t.description || '').slice(0, 1500), input: t.inputSchema })) })) };
        return { output: servers.map((s) => ({ server: s.server, name: s.name, status: s.status, tools: s.tools.map((t) => ({ tool: t.name, summary: String(t.description || '').split('\n')[0].slice(0, 160) })) })) };
      },
    });
  }
}

@Injectable()
export class ExternalToolCallTool implements AgentToolInterface {
  name = 'externalToolCall';
  optionalOnSelfHosted = true;
  constructor(private _mcp: ExternalMcpService) {}
  run() {
    return createTool({
      id: 'externalToolCall',
      description: 'Call one tool of a connected MCP server (see externalToolsList for the servers, tools and their arguments). "arguments" must match that tool\'s input schema. The result is the text the tool returned, and isError tells whether it failed. These tools act on other services in the workspace\'s name (they can publish to the website or spend generation credits), so confirm with the user before anything that publishes, changes or deletes. Image and video tools usually return a job id first: call their status tool until the file is ready, then use its URL as media in a scheduled post.',
      mcp: { annotations: ann('Call connected tool', false, true).annotations },
      inputSchema: z.object({ server: z.string(), tool: z.string(), arguments: z.record(z.any()).optional() }),
      outputSchema: z.object({ output: z.any() }),
      execute: async (i, ctx) => {
        checkAuth(i, ctx);
        const r = await this._mcp.call(org(ctx), i.server, i.tool, i.arguments || {});
        return { output: r };
      },
    });
  }
}
