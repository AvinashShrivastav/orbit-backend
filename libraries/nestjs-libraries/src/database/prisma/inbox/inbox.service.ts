import { Injectable } from '@nestjs/common';
import { BskyAgent } from '@atproto/api';
import { PrismaRepository } from '@gitroom/nestjs-libraries/database/prisma/prisma.service';
import { AuthService } from '@gitroom/helpers/auth/auth.service';
import { WhatsappService } from '@gitroom/nestjs-libraries/database/prisma/whatsapp/whatsapp.service';

// Platforms whose own APIs let us read replies and reactions for free.
export const INBOX_PLATFORMS = ['bluesky', 'mastodon', 'mastodon-custom', 'mastodon-token', 'youtube'];

const strip = (h: string) => (h || '').replace(/<br\s*\/?>/gi, '\n').replace(/<\/p>\s*<p>/gi, '\n\n').replace(/<[^>]*>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").trim();
type Item = { kind: string; externalId: string; author?: string; handle?: string; avatar?: string; text?: string; link?: string; postRef?: string; threadRef?: string; meta?: any; happenedAt: Date };

@Injectable()
export class InboxService {
  constructor(
    private _items: PrismaRepository<'inboxItems'>,
    private _metrics: PrismaRepository<'postMetrics'>,
    private _integrations: PrismaRepository<'integration'>,
    private _posts: PrismaRepository<'post'>,
    private _whatsapp: WhatsappService
  ) {}

  // ---- reading what we stored ----
  list(org: string, q: { kind?: string; unread?: string; limit?: number }) {
    return this._items.model.inboxItems.findMany({
      where: { organizationId: org, ...(q.kind && q.kind !== 'all' ? (q.kind === 'messages' ? { kind: { in: ['dm', 'comment', 'mention'] } } : { kind: q.kind }) : {}), ...(q.unread === 'true' ? { readAt: null } : {}) },
      orderBy: { happenedAt: 'desc' },
      take: Math.min(q.limit || 100, 300),
    });
  }
  markRead(org: string, id: string, read = true) {
    return this._items.model.inboxItems.updateMany({ where: { id, organizationId: org }, data: { readAt: read ? new Date() : null } });
  }
  metrics(org: string) {
    return this._metrics.model.postMetrics.findMany({ where: { organizationId: org } });
  }
  async counts(org: string) {
    const unread = await this._items.model.inboxItems.count({ where: { organizationId: org, readAt: null, kind: { in: ['dm', 'comment', 'mention'] } } });
    return { unread };
  }

  // ---- talking to the platforms ----
  private creds(i: any) {
    let custom: any = {};
    try { if (i.customInstanceDetails) custom = JSON.parse(AuthService.fixedDecryption(i.customInstanceDetails)); } catch {}
    return custom;
  }
  private mastoBase(i: any) {
    const custom = this.creds(i);
    if (i.providerIdentifier === 'mastodon-token') { const [url, ...t] = String(i.token).split('|'); return { base: url.replace(/\/$/, ''), token: t.join('|') }; }
    if (i.providerIdentifier === 'mastodon-custom') return { base: String(custom.instanceUrl || process.env.MASTODON_URL || 'https://mastodon.social').replace(/\/$/, ''), token: i.token };
    return { base: String(process.env.MASTODON_URL || 'https://mastodon.social').replace(/\/$/, ''), token: i.token };
  }
  private async bsky(i: any) {
    const c = this.creds(i);
    const agent = new BskyAgent({ service: c.service || 'https://bsky.social' });
    await agent.login({ identifier: String(c.identifier || '').trim().replace(/^@/, ''), password: c.password });
    return agent;
  }
  private chat(agent: BskyAgent, method: string, init: RequestInit = {}, qs = '') {
    const jwt = (agent as any).session?.accessJwt;
    const service = (agent as any).serviceUrl?.origin || 'https://bsky.social';
    return fetch(`${service}/xrpc/chat.bsky.convo.${method}${qs}`, { ...init, headers: { authorization: `Bearer ${jwt}`, 'atproto-proxy': 'did:web:api.bsky.chat#bsky_chat', 'content-type': 'application/json', ...(init.headers || {}) } });
  }

  private async pull(i: any): Promise<{ items: Item[]; note?: string }> {
    const out: Item[] = [];
    let note: string | undefined;
    if (i.providerIdentifier === 'bluesky') {
      const agent = await this.bsky(i);
      const n = await agent.listNotifications({ limit: 50 });
      for (const x of n.data.notifications as any[]) {
        const a = x.author || {};
        const base = { author: a.displayName || a.handle, handle: a.handle, avatar: a.avatar, happenedAt: new Date(x.indexedAt) };
        if (['reply', 'mention', 'quote'].includes(x.reason)) {
          const rec = x.record || {};
          out.push({ ...base, kind: x.reason === 'mention' ? 'mention' : 'comment', externalId: x.uri, text: rec.text, link: `https://bsky.app/profile/${a.handle}/post/${String(x.uri).split('/').pop()}`, postRef: x.reason === 'reply' ? rec.reply?.parent?.uri : x.reasonSubject, meta: { uri: x.uri, cid: x.cid, rootUri: rec.reply?.root?.uri || x.uri, rootCid: rec.reply?.root?.cid || x.cid } });
        } else if (['like', 'repost', 'follow'].includes(x.reason)) {
          out.push({ ...base, kind: x.reason, externalId: x.uri, postRef: x.reasonSubject, link: x.reasonSubject ? undefined : `https://bsky.app/profile/${a.handle}` });
        }
      }
      try {
        const r = await this.chat(agent, 'listConvos', {}, '?limit=20');
        if (r.status === 200) {
          const convos: any[] = (await r.json()).convos || [];
          for (const c of convos) {
            const m = await this.chat(agent, 'getMessages', {}, `?convoId=${c.id}&limit=20`);
            if (m.status !== 200) continue;
            for (const msg of (await m.json()).messages || []) {
              if (!msg.sender?.did || msg.sender.did === agent.session?.did) continue;
              const who = (c.members || []).find((p: any) => p.did === msg.sender.did) || {};
              out.push({ kind: 'dm', externalId: msg.id, author: who.displayName || who.handle, handle: who.handle, avatar: who.avatar, text: msg.text, threadRef: c.id, happenedAt: new Date(msg.sentAt) });
            }
          }
        } else note = 'Direct messages need "Allow access to direct messages" turned on for the Bluesky app password.';
      } catch (e: any) { note = 'Direct messages could not be read: ' + (e?.message || e); }
    } else if (i.providerIdentifier.startsWith('mastodon')) {
      const { base, token } = this.mastoBase(i);
      const r = await fetch(`${base}/api/v1/notifications?limit=40`, { headers: { authorization: `Bearer ${token}` } });
      if (!r.ok) throw new Error(`Mastodon said ${r.status}`);
      for (const x of (await r.json()) as any[]) {
        const a = x.account || {};
        const s = x.status || {};
        const base2 = { author: a.display_name || a.acct, handle: a.acct, avatar: a.avatar, happenedAt: new Date(x.created_at), externalId: String(x.id) };
        if (x.type === 'mention') out.push({ ...base2, kind: s.visibility === 'direct' ? 'dm' : 'comment', text: strip(s.content), link: s.url, postRef: s.in_reply_to_id || undefined, meta: { statusId: s.id, visibility: s.visibility, acct: a.acct } });
        else if (x.type === 'favourite') out.push({ ...base2, kind: 'like', postRef: s.id, link: s.url });
        else if (x.type === 'reblog') out.push({ ...base2, kind: 'repost', postRef: s.id, link: s.url });
        else if (x.type === 'follow') out.push({ ...base2, kind: 'follow', link: a.url });
      }
    } else if (i.providerIdentifier === 'youtube') {
      const r = await fetch(`https://www.googleapis.com/youtube/v3/commentThreads?part=snippet&allThreadsRelatedToChannelId=${encodeURIComponent(i.internalId)}&maxResults=50&order=time`, { headers: { authorization: `Bearer ${i.token}` } });
      if (!r.ok) throw new Error(`YouTube said ${r.status}. Reconnect the channel if this keeps happening.`);
      for (const t of ((await r.json()).items || []) as any[]) {
        const c = t.snippet?.topLevelComment?.snippet || {};
        if (c.authorChannelId?.value === i.internalId) continue;
        out.push({ kind: 'comment', externalId: t.id, author: c.authorDisplayName, avatar: c.authorProfileImageUrl, handle: c.authorChannelUrl, text: strip(c.textDisplay), link: `https://www.youtube.com/watch?v=${t.snippet.videoId}&lc=${t.snippet.topLevelComment.id}`, postRef: t.snippet.videoId, meta: { parentId: t.snippet.topLevelComment.id }, happenedAt: new Date(c.publishedAt) });
      }
    }
    return { items: out, note };
  }

  private async pullMetrics(org: string, i: any, posts: any[]) {
    const stats = new Map<string, any>();
    if (i.providerIdentifier === 'bluesky') {
      for (let k = 0; k < posts.length; k += 25) {
        const uris = posts.slice(k, k + 25).map((p) => p.releaseId).filter((u: string) => u?.startsWith('at://'));
        if (!uris.length) continue;
        const r = await fetch(`https://public.api.bsky.app/xrpc/app.bsky.feed.getPosts?${uris.map((u: string) => 'uris=' + encodeURIComponent(u)).join('&')}`);
        for (const p of ((await r.json()).posts || []) as any[]) stats.set(p.uri, { likes: p.likeCount, replies: p.replyCount, reposts: p.repostCount, quotes: p.quoteCount });
      }
    } else if (i.providerIdentifier.startsWith('mastodon')) {
      const { base, token } = this.mastoBase(i);
      for (const p of posts) {
        if (!p.releaseId) continue;
        const r = await fetch(`${base}/api/v1/statuses/${p.releaseId}`, { headers: { authorization: `Bearer ${token}` } });
        if (r.ok) { const s = await r.json(); stats.set(p.releaseId, { likes: s.favourites_count, replies: s.replies_count, reposts: s.reblogs_count }); }
      }
    } else if (i.providerIdentifier === 'youtube') {
      const ids = posts.map((p) => p.releaseId).filter(Boolean).slice(0, 50);
      if (ids.length) {
        const r = await fetch(`https://www.googleapis.com/youtube/v3/videos?part=statistics&id=${ids.join(',')}`, { headers: { authorization: `Bearer ${i.token}` } });
        for (const v of ((await r.json()).items || []) as any[]) stats.set(v.id, { likes: +v.statistics.likeCount || 0, replies: +v.statistics.commentCount || 0, views: +v.statistics.viewCount || 0 });
      }
    }
    for (const p of posts) {
      const s = stats.get(p.releaseId);
      if (!s) continue;
      const data = { likes: s.likes || 0, replies: s.replies || 0, reposts: s.reposts || 0, quotes: s.quotes || 0, views: s.views || 0, fetchedAt: new Date() };
      await this._metrics.model.postMetrics.upsert({ where: { postId: p.id }, create: { organizationId: org, postId: p.id, integrationId: i.id, ...data }, update: data });
    }
  }

  // ---- sync ----
  async sync(org: string) {
    const accounts = await this._integrations.model.integration.findMany({ where: { organizationId: org, deletedAt: null, disabled: false, providerIdentifier: { in: INBOX_PLATFORMS } } });
    const report: any[] = [];
    for (const i of accounts) {
      const row: any = { account: i.name, platform: i.providerIdentifier, added: 0 };
      try {
        const { items, note } = await this.pull(i);
        if (note) row.note = note;
        for (const it of items) {
          const exists = await this._items.model.inboxItems.findUnique({ where: { integrationId_externalId: { integrationId: i.id, externalId: it.externalId } } });
          if (exists) continue;
          await this._items.model.inboxItems.create({ data: { organizationId: org, integrationId: i.id, platform: i.providerIdentifier, kind: it.kind, externalId: it.externalId, author: it.author, handle: it.handle, avatar: it.avatar, text: it.text, link: it.link, postRef: it.postRef, threadRef: it.threadRef, meta: it.meta ? JSON.stringify(it.meta) : null, happenedAt: it.happenedAt } });
          row.added++;
        }
        const posts = await this._posts.model.post.findMany({ where: { organizationId: org, integrationId: i.id, state: 'PUBLISHED', deletedAt: null, releaseId: { not: null }, publishDate: { gte: new Date(Date.now() - 30 * 864e5) } }, select: { id: true, releaseId: true } });
        if (posts.length) await this.pullMetrics(org, i, posts);
      } catch (e: any) { row.error = String(e?.message || e).slice(0, 200); }
      report.push(row);
    }
    return report;
  }
  async orgsToSync() {
    const rows = await this._integrations.model.integration.findMany({ where: { deletedAt: null, disabled: false, providerIdentifier: { in: INBOX_PLATFORMS } }, select: { organizationId: true }, distinct: ['organizationId'] });
    return rows.map((r) => r.organizationId);
  }

  // ---- replying (the caller has already been authorised) ----
  async reply(org: string, id: string, text: string) {
    const it = await this._items.model.inboxItems.findFirst({ where: { id, organizationId: org } });
    if (!it) throw new Error('Message not found');
    if (!['dm', 'comment', 'mention'].includes(it.kind)) throw new Error('Only messages and comments can be answered');
    if (!text.trim()) throw new Error('Write a reply first');
    const i = await this._integrations.model.integration.findFirst({ where: { id: it.integrationId, organizationId: org, deletedAt: null } });
    if (!i) throw new Error('That account is no longer connected');
    const meta = it.meta ? JSON.parse(it.meta) : {};
    if (i.providerIdentifier === 'whatsapp') {
      await this._whatsapp.reply(org, i.id, String(it.threadRef || it.handle), text);
    } else if (i.providerIdentifier === 'bluesky') {
      const agent = await this.bsky(i);
      if (it.kind === 'dm') {
        const r = await this.chat(agent, 'sendMessage', { method: 'POST', body: JSON.stringify({ convoId: it.threadRef, message: { text } }) });
        if (!r.ok) throw new Error('Bluesky refused the message: ' + (await r.text()).slice(0, 150));
      } else {
        await agent.post({ text, reply: { root: { uri: meta.rootUri, cid: meta.rootCid }, parent: { uri: meta.uri, cid: meta.cid } } } as any);
      }
    } else if (i.providerIdentifier.startsWith('mastodon')) {
      const { base, token } = this.mastoBase(i);
      const r = await fetch(`${base}/api/v1/statuses`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ status: `@${meta.acct || it.handle} ${text}`, in_reply_to_id: meta.statusId, visibility: meta.visibility === 'direct' ? 'direct' : 'public' }) });
      if (!r.ok) throw new Error('Mastodon refused the reply: ' + (await r.text()).slice(0, 150));
    } else if (i.providerIdentifier === 'youtube') {
      const r = await fetch('https://www.googleapis.com/youtube/v3/comments?part=snippet', { method: 'POST', headers: { authorization: `Bearer ${i.token}`, 'content-type': 'application/json' }, body: JSON.stringify({ snippet: { parentId: meta.parentId, textOriginal: text } }) });
      if (!r.ok) throw new Error('YouTube refused the reply: ' + (await r.text()).slice(0, 150));
    } else throw new Error('Replies are not supported for this platform yet');
    await this._items.model.inboxItems.update({ where: { id }, data: { repliedAt: new Date(), readAt: it.readAt || new Date() } });
    return { ok: true };
  }
}
