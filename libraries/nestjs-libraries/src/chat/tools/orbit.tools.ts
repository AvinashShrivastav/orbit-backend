import { card } from '@gitroom/nestjs-libraries/chat/ui/cards.widget';
import { AgentToolInterface } from '@gitroom/nestjs-libraries/chat/agent.tool.interface';
import { checkAuth } from '@gitroom/nestjs-libraries/chat/auth.context';
import { createTool } from '@mastra/core/tools';
import { Injectable } from '@nestjs/common';
import z from 'zod';
import { OrbitService } from '@gitroom/nestjs-libraries/database/prisma/orbit/orbit.service';

const org = (ctx: any) => JSON.parse((ctx.requestContext as any).get('organization')).id as string;
const ann = (title: string, ro: boolean, destructive = false) => ({ annotations: { title, readOnlyHint: ro, destructiveHint: destructive, idempotentHint: ro, openWorldHint: false } });

@Injectable()
export class IdeasListTool implements AgentToolInterface {
  name = 'ideasList';
  constructor(private _o: OrbitService) {}
  run() {
    return createTool({
      id: 'ideasList',
      description: 'List the ideas on the Ideas board (columns: idea, drafting, ready, posted) with tags. Use it to find something to write about.',
      mcp: { ...ann('List ideas', true), _meta: card('ideas') },
      inputSchema: z.object({ status: z.enum(['idea', 'drafting', 'ready', 'posted']).optional() }),
      outputSchema: z.object({ output: z.any() }),
      execute: async (i, ctx) => { checkAuth(i, ctx); const all = await this._o.ideas(org(ctx)); return { output: i.status ? all.filter((x) => x.status === i.status) : all }; },
    });
  }
}

@Injectable()
export class IdeaSaveTool implements AgentToolInterface {
  name = 'ideaSave';
  constructor(private _o: OrbitService) {}
  run() {
    return createTool({
      id: 'ideaSave',
      description: 'Add an idea to the board, or change one (pass id). status moves it between columns: idea, drafting, ready, posted. Set deleted true to remove it.',
      mcp: ann('Save idea', false),
      inputSchema: z.object({ id: z.string().optional(), title: z.string().max(300).optional(), body: z.string().max(8000).optional(), status: z.enum(['idea', 'drafting', 'ready', 'posted']).optional(), tags: z.array(z.string()).optional(), deleted: z.boolean().optional() }),
      outputSchema: z.object({ output: z.any() }),
      execute: async (i, ctx) => { checkAuth(i, ctx); if (i.deleted && i.id) return { output: await this._o.removeIdea(org(ctx), i.id) }; return { output: await this._o.saveIdea(org(ctx), i) }; },
    });
  }
}

@Injectable()
export class TemplatesListTool implements AgentToolInterface {
  name = 'templatesList';
  constructor(private _o: OrbitService) {}
  run() {
    return createTool({
      id: 'templatesList',
      description: 'List saved post templates (name and text). Start a draft from one by copying its content.',
      mcp: ann('List templates', true),
      inputSchema: z.object({}),
      outputSchema: z.object({ output: z.any() }),
      execute: async (i, ctx) => { checkAuth(i, ctx); return { output: await this._o.templates(org(ctx)) }; },
    });
  }
}

@Injectable()
export class TemplateSaveTool implements AgentToolInterface {
  name = 'templateSave';
  constructor(private _o: OrbitService) {}
  run() {
    return createTool({
      id: 'templateSave',
      description: 'Save a post template, or change one (pass id). Set deleted true with an id to remove it.',
      mcp: ann('Save template', false),
      inputSchema: z.object({ id: z.string().optional(), name: z.string().max(120).optional(), content: z.string().max(20000).optional(), deleted: z.boolean().optional() }),
      outputSchema: z.object({ output: z.any() }),
      execute: async (i, ctx) => { checkAuth(i, ctx); if (i.deleted && i.id) return { output: await this._o.removeTemplate(org(ctx), i.id) }; return { output: await this._o.saveTemplate(org(ctx), i) }; },
    });
  }
}

@Injectable()
export class SavedRepliesListTool implements AgentToolInterface {
  name = 'savedRepliesList';
  constructor(private _o: OrbitService) {}
  run() {
    return createTool({
      id: 'savedRepliesList',
      description: 'List saved replies (canned answers) the team uses in the inbox. Check them before drafting a reply with inboxReply.',
      mcp: ann('List saved replies', true),
      inputSchema: z.object({}),
      outputSchema: z.object({ output: z.any() }),
      execute: async (i, ctx) => { checkAuth(i, ctx); return { output: await this._o.savedReplies(org(ctx)) }; },
    });
  }
}

@Injectable()
export class SavedReplySaveTool implements AgentToolInterface {
  name = 'savedReplySave';
  constructor(private _o: OrbitService) {}
  run() {
    return createTool({
      id: 'savedReplySave',
      description: 'Create or change a saved reply (pass id to change). Set deleted true with an id to remove it.',
      mcp: ann('Save saved reply', false),
      inputSchema: z.object({ id: z.string().optional(), title: z.string().max(120).optional(), text: z.string().max(2000).optional(), deleted: z.boolean().optional() }),
      outputSchema: z.object({ output: z.any() }),
      execute: async (i, ctx) => { checkAuth(i, ctx); if (i.deleted && i.id) return { output: await this._o.removeReply(org(ctx), i.id) }; return { output: await this._o.saveReply(org(ctx), i) }; },
    });
  }
}

@Injectable()
export class PostNotesTool implements AgentToolInterface {
  name = 'postNotes';
  constructor(private _o: OrbitService) {}
  run() {
    return createTool({
      id: 'postNotes',
      description: 'Read the internal team notes on a post or approval request (pass id). Pass add with text to leave a note; write @name to mention a teammate (stored as text). Notes are never published.',
      mcp: ann('Post notes', false),
      inputSchema: z.object({ id: z.string(), add: z.string().max(4000).optional() }),
      outputSchema: z.object({ output: z.any() }),
      execute: async (i, ctx) => {
        checkAuth(i, ctx);
        if (i.add) await this._o.addNote(org(ctx), i.id, i.add, { name: 'Agent' });
        return { output: await this._o.notes(org(ctx), i.id) };
      },
    });
  }
}
