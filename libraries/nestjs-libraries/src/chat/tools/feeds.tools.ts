import { AgentToolInterface } from '@gitroom/nestjs-libraries/chat/agent.tool.interface';
import { checkAuth } from '@gitroom/nestjs-libraries/chat/auth.context';
import { createTool } from '@mastra/core/tools';
import { Injectable } from '@nestjs/common';
import z from 'zod';
import { FeedsService } from '@gitroom/nestjs-libraries/database/prisma/feeds/feeds.service';

const org = (ctx: any) => JSON.parse((ctx.requestContext as any).get('organization')).id as string;
const ann = (title: string, ro: boolean, destructive = false) => ({ annotations: { title, readOnlyHint: ro, destructiveHint: destructive, idempotentHint: ro, openWorldHint: !ro } });

@Injectable()
export class FeedsListTool implements AgentToolInterface {
  name = 'feedsList';
  constructor(private _feeds: FeedsService) {}
  run() {
    return createTool({
      id: 'feedsList',
      description: 'Read the RSS and Atom feeds followed in Ideas: the feeds, their collections, and the newest entries (title, link, summary, image, source, date), newest first. Filter by collection name or feedId. Pass refresh true to fetch new entries first. Use an entry as source material for a post or an idea (ideaSave).',
      mcp: { annotations: ann('Read feeds', true).annotations },
      inputSchema: z.object({ collection: z.string().optional(), feedId: z.string().optional(), refresh: z.boolean().optional(), limit: z.number().int().min(1).max(100).optional() }),
      outputSchema: z.object({ output: z.any() }),
      execute: async (i, ctx) => {
        checkAuth(i, ctx); const o = org(ctx);
        if (i.refresh) await this._feeds.refresh(o, i.feedId);
        const [feeds, collections, items] = await Promise.all([this._feeds.feeds(o), this._feeds.collections(o), this._feeds.items(o, { collection: i.collection, feedId: i.feedId, limit: i.limit || 30 })]);
        return { output: { feeds: feeds.map((f) => ({ id: f.id, title: f.title, url: f.url, collection: f.collection, lastFetchedAt: f.lastFetchedAt, error: f.lastError })), collections, items: items.map((x) => ({ title: x.title, link: x.link, summary: x.summary, image: x.image, source: x.source, collection: x.collection, publishedAt: x.publishedAt })) } };
      },
    });
  }
}

@Injectable()
export class FeedAddTool implements AgentToolInterface {
  name = 'feedAdd';
  constructor(private _feeds: FeedsService) {}
  run() {
    return createTool({
      id: 'feedAdd',
      description: 'Follow a new RSS or Atom feed in Ideas by its public web address, optionally inside a collection (created if missing). The address must answer with a valid feed; private and local addresses are refused. Returns the feed title and how many entries were read.',
      mcp: { annotations: ann('Add a feed', false).annotations },
      inputSchema: z.object({ url: z.string().min(4).max(2000), collection: z.string().max(60).optional() }),
      outputSchema: z.object({ output: z.any() }),
      execute: async (i, ctx) => { checkAuth(i, ctx); return { output: await this._feeds.add(org(ctx), { url: i.url, collection: i.collection }) }; },
    });
  }
}
