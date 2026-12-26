import { card, CardView } from '@gitroom/nestjs-libraries/chat/ui/cards.widget';
import { AgentToolInterface } from '@gitroom/nestjs-libraries/chat/agent.tool.interface';
import { checkAuth } from '@gitroom/nestjs-libraries/chat/auth.context';
import { createTool } from '@mastra/core/tools';
import { Injectable } from '@nestjs/common';
import z from 'zod';
import { PublishService } from '@gitroom/nestjs-libraries/database/prisma/publish/publish.service';

const org = (ctx: any) => JSON.parse((ctx.requestContext as any).get('organization')).id as string;
const ann = (title: string, ro: boolean, destructive = false) => ({ annotations: { title, readOnlyHint: ro, destructiveHint: destructive, idempotentHint: ro, openWorldHint: false } });
const out = z.object({ output: z.any() });

// one helper keeps the tools short: a name, a description, an input shape and a handler
const make = (id: string, title: string, description: string, ro: boolean, destructive: boolean, input: z.ZodObject<any>, run: (i: any, o: string) => Promise<any>, view?: CardView) =>
  createTool({
    id,
    description,
    mcp: { ...ann(title, ro, destructive), ...(view ? { _meta: card(view) } : {}) },
    inputSchema: input,
    outputSchema: out,
    execute: async (i: any, ctx: any) => { checkAuth(i, ctx); return { output: await run(i, org(ctx)) }; },
  });

const slotShape = z.object({ weekday: z.number().int().min(0).max(6).describe('0 Sunday to 6 Saturday'), time: z.string().describe('HH:mm, 24 hour, in the time zone given') });

@Injectable()
export class QueueSlotsTool implements AgentToolInterface {
  name = 'queueSlots';
  constructor(private _p: PublishService) {}
  run() {
    return make('queueSlots', 'Posting slots of an account',
      'Read or replace the weekly posting slots of one connected account (the queue times). Without slots, only read. With slots, the account\'s whole slot list is replaced (send an empty array to clear). Leave integrationId empty to read every account\'s slots. tz is an IANA zone like Asia/Kolkata (default UTC).',
      false, true, z.object({ integrationId: z.string().optional(), tz: z.string().optional(), slots: z.array(slotShape).optional() }),
      (i, o) => (i.slots && i.integrationId ? this._p.setSlots(o, i.integrationId, i.tz, i.slots) : this._p.slots(o, i.integrationId)));
  }
}

@Injectable()
export class QueueListTool implements AgentToolInterface {
  name = 'queueList';
  constructor(private _p: PublishService) {}
  run() {
    return make('queueList', 'Read the queue',
      'List the upcoming scheduled posts of every account in the order they will go out, with each account\'s weekly slots. Optionally pass nextSlotsFor (account ids) to also get the next free slot of those accounts.',
      true, false, z.object({ nextSlotsFor: z.array(z.string()).optional() }),
      async (i, o) => ({ accounts: await this._p.queue(o), ...(i.nextSlotsFor?.length ? { nextSlots: await this._p.nextSlots(o, i.nextSlotsFor) } : {}) }), 'queue');
  }
}

@Injectable()
export class QueueAddTool implements AgentToolInterface {
  name = 'queueAdd';
  constructor(private _p: PublishService) {}
  run() {
    return make('queueAdd', 'Add a post to the queue',
      'Schedule a post on the next free posting slot of each account given (see queueSlots). parts[0] is the post, any further part is a thread part or the first comment, only where the platform supports comments (check integrationSchema). Content is HTML, each line wrapped in <p>. Tags that do not exist are created. Set type draft to save a draft at the slot time instead. Fails if an account has no slots.',
      false, false, z.object({ integrationIds: z.array(z.string()).min(1), parts: z.array(z.object({ content: z.string(), image: z.array(z.object({ id: z.string().optional(), path: z.string() })).optional() })).min(1), tags: z.array(z.string()).optional(), type: z.enum(['schedule', 'draft']).optional() }),
      (i, o) => this._p.addToQueue(o, i), 'draft');
  }
}

@Injectable()
export class QueueReorderTool implements AgentToolInterface {
  name = 'queueReorder';
  constructor(private _p: PublishService) {}
  run() {
    return make('queueReorder', 'Reorder or shuffle the queue',
      'Change the order of one account\'s scheduled posts. The posts keep the same set of times, they swap places. Pass order (post ids in the new order, all must be that account\'s scheduled posts), or shuffle true to randomise every upcoming scheduled post of the account.',
      false, false, z.object({ integrationId: z.string(), order: z.array(z.string()).optional(), shuffle: z.boolean().optional() }),
      (i, o) => (i.shuffle ? this._p.shuffle(o, i.integrationId) : this._p.reorder(o, i.integrationId, i.order || [])));
  }
}

@Injectable()
export class TagsTool implements AgentToolInterface {
  name = 'tags';
  constructor(private _p: PublishService) {}
  run() {
    return make('tags', 'Post tags',
      'Manage post tags (campaign labels). action list returns every tag; save creates a tag (name, optional color like #2F5BEA) or edits one when id is given; delete removes a tag; setOnPost replaces the tags of one post (postId, names). To tag a new post, pass tags to queueAdd.',
      false, true, z.object({ action: z.enum(['list', 'save', 'delete', 'setOnPost']), id: z.string().optional(), name: z.string().optional(), color: z.string().optional(), postId: z.string().optional(), names: z.array(z.string()).optional() }),
      (i, o) => i.action === 'save' ? this._p.saveTag(o, { id: i.id, name: i.name || '', color: i.color })
        : i.action === 'delete' ? this._p.deleteTag(o, i.id || '')
        : i.action === 'setOnPost' ? this._p.setPostTags(o, i.postId || '', i.names || [])
        : this._p.listTags(o));
  }
}

@Injectable()
export class ChannelGroupsTool implements AgentToolInterface {
  name = 'channelGroups';
  constructor(private _p: PublishService) {}
  run() {
    return make('channelGroups', 'Channel groups',
      'Named sets of accounts for one-click selection. action list returns the groups; save creates a group (name, integrationIds) or edits one when id is given; delete removes a group (accounts are untouched). Use a group\'s integrationIds as the accounts of a post.',
      false, true, z.object({ action: z.enum(['list', 'save', 'delete']), id: z.string().optional(), name: z.string().optional(), integrationIds: z.array(z.string()).optional() }),
      (i, o) => i.action === 'save' ? this._p.saveChannelGroup(o, { id: i.id, name: i.name || '', integrationIds: i.integrationIds || [] })
        : i.action === 'delete' ? this._p.deleteChannelGroup(o, i.id || '') : this._p.listChannelGroups(o));
  }
}

@Injectable()
export class HashtagGroupsTool implements AgentToolInterface {
  name = 'hashtagGroups';
  constructor(private _p: PublishService) {}
  run() {
    return make('hashtagGroups', 'Hashtag groups',
      'Saved sets of hashtags. action list returns the groups; save creates one (name, tags as a space or comma separated list) or edits it when id is given; delete removes one. Append a group\'s tags to the end of a post when drafting.',
      false, true, z.object({ action: z.enum(['list', 'save', 'delete']), id: z.string().optional(), name: z.string().optional(), tags: z.string().optional() }),
      (i, o) => i.action === 'save' ? this._p.saveHashtagGroup(o, { id: i.id, name: i.name || '', tags: i.tags || '' })
        : i.action === 'delete' ? this._p.deleteHashtagGroup(o, i.id || '') : this._p.listHashtagGroups(o));
  }
}

@Injectable()
export class PostDuplicateTool implements AgentToolInterface {
  name = 'postDuplicate';
  constructor(private _p: PublishService) {}
  run() {
    return make('postDuplicate', 'Duplicate a post',
      'Copy an existing post (all its thread parts, media, settings and tags) into a new draft on the same account. The draft keeps the original date, or one hour from now if that has passed. Needs a post id from postsListTool.',
      false, false, z.object({ postId: z.string() }),
      (i, o) => this._p.duplicate(o, i.postId));
  }
}
