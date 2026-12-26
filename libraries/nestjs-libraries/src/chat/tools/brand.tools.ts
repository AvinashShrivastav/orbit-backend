import { card } from '@gitroom/nestjs-libraries/chat/ui/cards.widget';
import { AgentToolInterface } from '@gitroom/nestjs-libraries/chat/agent.tool.interface';
import { checkAuth } from '@gitroom/nestjs-libraries/chat/auth.context';
import { createTool } from '@mastra/core/tools';
import { Injectable } from '@nestjs/common';
import z from 'zod';
import { BrandService } from '@gitroom/nestjs-libraries/database/prisma/brand/brand.service';

const org = (ctx: any) => JSON.parse((ctx.requestContext as any).get('organization')).id as string;
const ann = (title: string, ro: boolean, destructive = false) => ({ annotations: { title, readOnlyHint: ro, destructiveHint: destructive, idempotentHint: ro, openWorldHint: false } });

@Injectable()
export class BrandSearchTool implements AgentToolInterface {
  name = 'brandSearch';
  constructor(private _brand: BrandService) {}
  run() {
    return createTool({
      id: 'brandSearch',
      description: 'Search the brand documents (guidelines, product notes, past posts) by keyword. Read this before drafting. Returns titles and excerpts.',
      mcp: { annotations: ann('Search brand documents', true).annotations },
      inputSchema: z.object({ query: z.string(), limit: z.number().int().min(1).max(10).optional() }),
      outputSchema: z.object({ output: z.any() }),
      execute: async (i, ctx) => { checkAuth(i, ctx); return { output: await this._brand.search(org(ctx), i.query, i.limit ?? 5) }; },
    });
  }
}

@Injectable()
export class BrandRulesTool implements AgentToolInterface {
  name = 'brandRules';
  constructor(private _brand: BrandService) {}
  run() {
    return createTool({
      id: 'brandRules',
      description: 'List the rules (do, dont, tone) every draft must follow. Pass platform (a provider identifier such as bluesky) to get the rules for everyone plus that platform\'s own rules; always do this before drafting for a platform. To change rules pass action "add", "update" or "remove"; set platform on a rule to scope it to one platform.',
      mcp: { annotations: ann('Brand voice rules', false, true).annotations },
      inputSchema: z.object({ action: z.enum(['list', 'add', 'update', 'remove']).optional(), id: z.string().optional(), kind: z.enum(['do', 'dont', 'tone']).optional(), text: z.string().optional(), platform: z.string().optional() }),
      outputSchema: z.object({ output: z.any() }),
      execute: async (i, ctx) => {
        checkAuth(i, ctx); const o = org(ctx);
        if (i.action === 'add' || i.action === 'update') await this._brand.saveRule(o, { id: i.id, kind: i.kind, text: i.text, platform: i.platform });
        if (i.action === 'remove' && i.id) await this._brand.removeRule(o, i.id);
        return { output: await this._brand.rules(o, i.platform) };
      },
    });
  }
}

@Injectable()
export class BrandTodosTool implements AgentToolInterface {
  name = 'brandTodos';
  constructor(private _brand: BrandService) {}
  run() {
    return createTool({
      id: 'brandTodos',
      description: 'List, add, update or remove brand to-dos (things the team still has to provide or decide). Use action "add" with title, "update" with id and status open or done, "remove" with id.',
      mcp: { annotations: ann('Brand to-dos', false, true).annotations },
      inputSchema: z.object({ action: z.enum(['list', 'add', 'update', 'remove']).optional(), id: z.string().optional(), title: z.string().optional(), detail: z.string().optional(), status: z.enum(['open', 'done']).optional() }),
      outputSchema: z.object({ output: z.any() }),
      execute: async (i, ctx) => {
        checkAuth(i, ctx); const o = org(ctx);
        if (i.action === 'add' || i.action === 'update') await this._brand.saveTodo(o, i);
        if (i.action === 'remove' && i.id) await this._brand.removeTodo(o, i.id);
        return { output: await this._brand.todos(o) };
      },
    });
  }
}

@Injectable()
export class BrandDocumentSaveTool implements AgentToolInterface {
  name = 'brandDocumentSave';
  constructor(private _brand: BrandService) {}
  run() {
    return createTool({
      id: 'brandDocumentSave',
      description: 'Create or update a brand document (id to update). Fields: title, kind (guidelines, product, note), content as plain text.',
      mcp: { annotations: ann('Save brand document', false).annotations, _meta: card('brief') },
      inputSchema: z.object({ id: z.string().optional(), title: z.string().optional(), kind: z.string().optional(), content: z.string().optional() }),
      outputSchema: z.object({ output: z.any() }),
      execute: async (i, ctx) => { checkAuth(i, ctx); await this._brand.saveDoc(org(ctx), i); return { output: (await this._brand.docs(org(ctx))).map(({ content: _c, ...d }: any) => d) }; },
    });
  }
}

@Injectable()
export class ApprovalsListTool implements AgentToolInterface {
  name = 'approvalsList';
  constructor(private _brand: BrandService) {}
  run() {
    return createTool({
      id: 'approvalsList',
      description: 'List what agents asked to do that still waits for a person: the operation, its details, who asked and when. Read only. Nobody can approve through an agent: the person does it on the Approvals page in Orbit.',
      mcp: { annotations: ann('Waiting for approval', true).annotations, _meta: card('approvals') },
      inputSchema: z.object({}),
      outputSchema: z.object({ output: z.any() }),
      execute: async (i, ctx) => { checkAuth(i, ctx); return { output: { items: (await this._brand.approvals(org(ctx), 'pending')).slice(0, 30).map((r) => ({ id: r.id, operation: r.tool, agent: r.agent, createdAt: r.createdAt, input: r.input })) } }; },
    });
  }
}
