import { AgentToolInterface } from '@gitroom/nestjs-libraries/chat/agent.tool.interface';
import { createTool } from '@mastra/core/tools';
import { Injectable } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import z from 'zod';
import { zodToJsonSchema } from 'zod-to-json-schema';
import { checkAuth } from '@gitroom/nestjs-libraries/chat/auth.context';
import { LoadToolsService } from '@gitroom/nestjs-libraries/chat/load.tools.service';

// "Code Mode" style access: two small tools in front of every other tool, so an
// agent can use the whole toolset without loading each definition up front.
const SELF = ['toolSearch', 'toolExecute'];
const MAX_CALLS = 20;

@Injectable()
class ToolCatalog {
  private _cache?: Record<string, any>;
  constructor(protected _moduleRef: ModuleRef) {}

  // the same wrapped tools the agent would call directly, so the action log,
  // and later scopes and limits, apply to every call made through execute
  protected async tools() {
    if (!this._cache) {
      const all = await this._moduleRef
        .get(LoadToolsService, { strict: false })
        .loadTools(false);
      this._cache = Object.fromEntries(Object.entries(all).filter(([name]) => !SELF.includes(name)));
    }
    return this._cache;
  }

  protected describe(name: string, tool: any, withSchema: boolean) {
    const first = String(tool.description || '').trim().split('\n').filter(Boolean)[0] || '';
    return {
      tool: name,
      summary: first.slice(0, 240),
      readOnly: !!tool.mcp?.annotations?.readOnlyHint,
      destructive: !!tool.mcp?.annotations?.destructiveHint,
      ...(withSchema
        ? {
            description: String(tool.description || '').trim().slice(0, 4000),
            input: tool.inputSchema ? zodToJsonSchema(tool.inputSchema as any, { $refStrategy: 'none' }) : {},
          }
        : {}),
    };
  }
}

@Injectable()
export class ToolSearchTool extends ToolCatalog implements AgentToolInterface {
  name = 'toolSearch';
  optionalOnSelfHosted = true;

  run() {
    return createTool({
      id: 'toolSearch',
      description: `Find the operations available in this workspace by keyword, instead of loading every tool definition.
Pass a short query ("schedule post", "persona", "analytics", "agent actions"). Each match returns its name, a one line summary, whether it only reads or can delete, and the match limit.
Pass "names" to get the full description and input schema of specific tools, then call them with toolExecute.
With no query and no names it lists every tool name with its summary.`,
      mcp: { annotations: { title: 'Search Tools', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } },
      inputSchema: z.object({
        query: z.string().optional(),
        names: z.array(z.string()).max(10).optional().describe('Exact tool names to describe in full'),
        limit: z.number().int().min(1).max(50).optional(),
      }),
      outputSchema: z.object({ output: z.any() }),
      execute: async (inputData, context) => {
        checkAuth(inputData, context);
        const tools = await this.tools();
        if (inputData.names?.length) {
          return {
            output: inputData.names.map((n: string) =>
              tools[n] ? this.describe(n, tools[n], true) : { tool: n, errors: 'No such tool' }
            ),
          };
        }
        const words = (inputData.query || '').toLowerCase().split(/\s+/).filter(Boolean);
        const scored = Object.entries(tools)
          .map(([name, tool]) => {
            const text = `${name} ${tool.description || ''}`.toLowerCase();
            const score = words.length
              ? words.reduce((s: number, w: string) => s + (name.toLowerCase().includes(w) ? 3 : 0) + (text.includes(w) ? 1 : 0), 0)
              : 1;
            return { name, tool, score };
          })
          .filter((m) => m.score > 0)
          .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name))
          .slice(0, inputData.limit ?? 15);
        return { output: scored.map((m) => this.describe(m.name, m.tool, false)) };
      },
    });
  }
}

@Injectable()
export class ToolExecuteTool extends ToolCatalog implements AgentToolInterface {
  name = 'toolExecute';
  optionalOnSelfHosted = true;

  run() {
    return createTool({
      id: 'toolExecute',
      description: `Run one or more operations found with toolSearch, in order, in a single call.
"calls" is a list of { tool, arguments }, at most ${MAX_CALLS}. Each runs exactly as if you had called that tool directly (same permissions, same action log). The result lists each call's output or error, in order.
A later call can reuse an earlier result: write "$1.output.id" (the first call's output, field id) as a whole string value in "arguments" and it is replaced before the call runs. "$1" is the first call, "$2" the second.
By default it stops at the first failure; pass continueOnError true to run the rest anyway.`,
      mcp: { annotations: { title: 'Run Tools', readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false } },
      inputSchema: z.object({
        calls: z.array(z.object({ tool: z.string(), arguments: z.record(z.any()).optional() })).min(1).max(MAX_CALLS),
        continueOnError: z.boolean().optional(),
      }),
      outputSchema: z.object({ output: z.any() }),
      execute: async (inputData, context) => {
        checkAuth(inputData, context);
        const tools = await this.tools();
        const results: any[] = [];

        const resolve = (value: any): any => {
          if (typeof value === 'string') {
            const m = /^\$(\d+)((?:\.[A-Za-z0-9_]+|\[\d+\])*)$/.exec(value);
            if (!m) return value;
            let cur: any = results[Number(m[1]) - 1];
            for (const part of m[2].match(/\.[A-Za-z0-9_]+|\[\d+\]/g) || []) {
              cur = cur?.[part.startsWith('[') ? Number(part.slice(1, -1)) : part.slice(1)];
            }
            return cur;
          }
          if (Array.isArray(value)) return value.map(resolve);
          if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, resolve(v)]));
          return value;
        };

        for (const [i, call] of inputData.calls.entries()) {
          const tool = tools[call.tool];
          if (!tool || typeof tool.execute !== 'function') {
            results.push({ tool: call.tool, ok: false, errors: 'No such tool. Use toolSearch to find one.' });
            if (!inputData.continueOnError) break;
            continue;
          }
          try {
            const args = resolve(call.arguments || {});
            const parsed = tool.inputSchema ? tool.inputSchema.safeParse(args) : { success: true, data: args };
            if (!parsed.success) {
              results.push({ tool: call.tool, ok: false, errors: parsed.error.issues.map((x: any) => `${x.path.join('.')}: ${x.message}`).join('; ') });
              if (!inputData.continueOnError) break;
              continue;
            }
            const out = await tool.execute(parsed.data, context);
            const body = out?.output ?? out;
            const failed = !!body?.errors;
            results.push({ tool: call.tool, ok: !failed, output: out?.output ?? out });
            if (failed && !inputData.continueOnError) break;
          } catch (err) {
            results.push({ tool: call.tool, ok: false, errors: String((err as Error)?.message || err) });
            if (!inputData.continueOnError) break;
          }
          void i;
        }
        return { output: { ran: results.length, of: inputData.calls.length, results } };
      },
    });
  }
}
