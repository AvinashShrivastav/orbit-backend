import { card } from '@gitroom/nestjs-libraries/chat/ui/cards.widget';
import { AgentToolInterface } from '@gitroom/nestjs-libraries/chat/agent.tool.interface';
import { checkAuth } from '@gitroom/nestjs-libraries/chat/auth.context';
import { createTool } from '@mastra/core/tools';
import { Injectable } from '@nestjs/common';
import z from 'zod';
import { InboxService } from '@gitroom/nestjs-libraries/database/prisma/inbox/inbox.service';

const org = (ctx: any) => JSON.parse((ctx.requestContext as any).get('organization')).id as string;
const ann = (title: string, ro: boolean, destructive = false) => ({ annotations: { title, readOnlyHint: ro, destructiveHint: destructive, idempotentHint: ro, openWorldHint: !ro } });

@Injectable()
export class InboxListTool implements AgentToolInterface {
  name = 'inboxList';
  constructor(private _inbox: InboxService) {}
  run() {
    return createTool({
      id: 'inboxList',
      description: 'Read the shared inbox: comments, mentions, direct messages, likes, reposts and follows on the connected accounts, newest first. Pass sync true to pull fresh items first. kind is messages (default: dm, comment, mention), all, dm, comment, mention, like, repost or follow. Also returns per-post like/reply/repost counts when metrics is true.',
      mcp: { annotations: ann('Read inbox', true).annotations, _meta: card('inbox') },
      inputSchema: z.object({ kind: z.string().optional(), unreadOnly: z.boolean().optional(), sync: z.boolean().optional(), metrics: z.boolean().optional(), limit: z.number().int().min(1).max(100).optional() }),
      outputSchema: z.object({ output: z.any() }),
      execute: async (i, ctx) => {
        checkAuth(i, ctx); const o = org(ctx);
        if (i.sync) await this._inbox.sync(o);
        const items = (await this._inbox.list(o, { kind: i.kind || 'messages', unread: i.unreadOnly ? 'true' : undefined, limit: i.limit || 30 })).map((x) => ({ id: x.id, platform: x.platform, kind: x.kind, from: x.author || x.handle, text: x.text, link: x.link, at: x.happenedAt, read: !!x.readAt, replied: !!x.repliedAt, ...(/"readonly":true/.test(x.meta || '') ? { canReply: false } : {}) }));
        return { output: { items, ...(i.metrics ? { metrics: await this._inbox.metrics(o) } : {}) } };
      },
    });
  }
}

@Injectable()
export class InboxReplyTool implements AgentToolInterface {
  name = 'inboxReply';
  constructor(private _inbox: InboxService) {}
  run() {
    return createTool({
      id: 'inboxReply',
      description: 'Send a reply to one inbox item (a comment, mention or direct message) from the connected account. This is public or private outreach in the account owner\'s name, so follow the brand and platform rules first (brandRules with the platform). Needs the id from inboxList. Items with canReply false can only be answered on the network itself.',
      mcp: { annotations: ann('Reply in inbox', false, true).annotations, _meta: card('draft') },
      inputSchema: z.object({ id: z.string(), text: z.string().min(1).max(1000) }),
      outputSchema: z.object({ output: z.any() }),
      execute: async (i, ctx) => { checkAuth(i, ctx); return { output: await this._inbox.reply(org(ctx), i.id, i.text) }; },
    });
  }
}
