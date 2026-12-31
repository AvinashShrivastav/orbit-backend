import { forwardRef, Inject, Injectable } from '@nestjs/common';
import { BskyAgent } from '@atproto/api';
import { PrismaRepository } from '@gitroom/nestjs-libraries/database/prisma/prisma.service';
import { AuthService } from '@gitroom/helpers/auth/auth.service';
import { RefreshIntegrationService } from '@gitroom/nestjs-libraries/integrations/refresh.integration.service';
import { IntegrationService } from '@gitroom/nestjs-libraries/database/prisma/integrations/integration.service';
import { xClient } from '@gitroom/nestjs-libraries/integrations/social/x.provider';
import { INBOX_NETWORKS, InboxItem as Item, pullNetwork } from '@gitroom/nestjs-libraries/database/prisma/inbox/inbox.networks';
import { WhatsappService } from '@gitroom/nestjs-libraries/database/prisma/whatsapp/whatsapp.service';

// Platforms whose own APIs let us read replies and reactions. All free except X, which charges for everything it returns.
export const INBOX_PLATFORMS = ['bluesky', 'mastodon', 'mastodon-custom', 'mastodon-token', 'youtube', 'x', ...Object.keys(INBOX_NETWORKS)];
// The most X mentions to read for one account in 24 hours, so a post that takes off cannot run up the bill. 0 turns X off.
const xDailyLimit = () => { const n = Number(process.env.X_INBOX_DAILY_LIMIT ?? 300); return Number.isFinite(n) && n >= 0 ? n : 300; };
// X errors carry the useful part in data.detail
const xError = (e: any) => (e?.code === 401 ? 'X no longer accepts this sign-in. Reconnect the account.' : e?.code === 402 ? 'The X app has run out of credit.' : e?.code === 429 ? 'X asked us to slow down. It will be read again later.' : `X said: ${String(e?.data?.detail || e?.message || e).slice(0, 150)}`);

const strip = (h: string) => (h || '').replace(/<br\s*\/?>/gi, '\n').replace(/<\/p>\s*<p>/gi, '\n\n').replace(/<[^>]*>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").trim();

@Injectable()
export class InboxService {
  constructor(
    private _items: PrismaRepository<'inboxItems'>,
    private _metrics: PrismaRepository<'postMetrics'>,
    private _integrations: PrismaRepository<'integration'>,
    private _posts: PrismaRepository<'post'>,
    private _whatsapp: WhatsappService,
    @Inject(forwardRef(() => IntegrationService))
    private _integrationService: IntegrationService,
    @Inject(forwardRef(() => RefreshIntegrationService))
    private _refresh: RefreshIntegrationService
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
  // The account with a sign-in that works now. YouTube's lasts an hour and X's two, and nothing else renews them between posts.
  private async ready(stored: any) {
    const i = await this._integrationService.decryptTokens(stored);
    if (i.refreshNeeded) throw new Error('Reconnect this account. Its sign-in has ended.');
    if (!i.refreshToken || !i.tokenExpiration || new Date(i.tokenExpiration).getTime() > Date.now() + 60000) return i;
    const fresh = await this._refresh.refresh(i, 'The inbox could not renew the sign-in');
    if (!fresh || !fresh.accessToken) throw new Error('Reconnect this account. Its sign-in could not be renewed.');
    return { ...i, token: fresh.accessToken, refreshToken: fresh.refreshToken || i.refreshToken };
  }
  // one account of this workspace, for what is read straight from the network
  async account(org: string, id: string) {
    const stored = await this._integrations.model.integration.findFirst({ where: { id, organizationId: org, deletedAt: null, inBetweenSteps: false } });
    if (!stored) return null;
    const i = await this.ready(stored);
    // Mastodon and its relatives also need the address of their server
    return /^mastodon/.test(i.providerIdentifier) ? { ...i, ...this.mastoBase(i) } : i;
  }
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

  // Private messages on X: only with X_DMS=on, because X charges for each one it returns and the app needs its message permission.
  // There is no "newer than" for them, so the newest few are asked for: at once when a person presses Check for new, else once an hour.
  private _xDms = new Map<string, number>();
  private async pullXDms(i: any, now: boolean): Promise<Item[]> {
    if (process.env.X_DMS !== 'on' || (!now && Date.now() - (this._xDms.get(i.id) || 0) < 36e5)) return [];
    this._xDms.set(i.id, Date.now());
    const r = await xClient(i.token).v2.get<any>('dm_events', { max_results: 20, event_types: 'MessageCreate', 'dm_event.fields': 'id,text,created_at,dm_conversation_id,sender_id', expansions: 'sender_id', 'user.fields': 'name,username,profile_image_url' });
    const people = new Map<string, any>((r.includes?.users || []).map((u: any) => [u.id, u]));
    return (r.data || []).filter((m: any) => m.sender_id !== i.internalId).map((m: any) => {
      const u = people.get(m.sender_id) || {};
      return { kind: 'dm', externalId: m.id, author: u.name || u.username || 'Someone on X', handle: u.username, avatar: u.profile_image_url, text: strip(m.text), link: 'https://x.com/messages', threadRef: m.dm_conversation_id, happenedAt: new Date(m.created_at) };
    });
  }

  // Replies to the account's posts and mentions of it.
  // Only what is newer than the last one we stored is asked for: X charges for what it returns, so a quiet account costs nothing.
  // The account's own posts are not stored, so the newest one seen is also remembered here: otherwise it would be bought again every time.
  private _xSeen = new Map<string, string>();
  private async pullX(i: any): Promise<{ items: Item[]; note?: string }> {
    const limit = xDailyLimit();
    const mine = { integrationId: i.id, platform: 'x' };
    const left = limit - (await this._items.model.inboxItems.count({ where: { ...mine, createdAt: { gte: new Date(Date.now() - 864e5) } } }));
    if (left <= 0) return { items: [], note: limit ? `Today's limit of ${limit} X mentions is reached. Reading starts again within a day.` : undefined };
    const last = await this._items.model.inboxItems.findFirst({ where: mine, orderBy: { happenedAt: 'desc' }, select: { externalId: true } });
    const seen = this._xSeen.get(i.id);
    const since = [last?.externalId, seen].filter(Boolean).sort((a, b) => (BigInt(a!) > BigInt(b!) ? -1 : 1))[0];
    const out: Item[] = [];
    let newest: string | undefined;
    let page: string | undefined;
    try {
      const client = xClient(i.token);
      // the first time, only the latest few; after that at most three pages
      const max = Math.min(left, since ? 300 : 20);
      do {
        const r = await client.v2.get<any>(`users/${encodeURIComponent(i.internalId)}/mentions`, {
          max_results: Math.max(5, Math.min(100, max - out.length)),
          ...(since ? { since_id: since } : {}),
          ...(page ? { pagination_token: page } : {}),
          'tweet.fields': 'created_at,author_id,in_reply_to_user_id,referenced_tweets',
          expansions: 'author_id',
          'user.fields': 'name,username,profile_image_url',
        });
        const people = new Map<string, any>((r.includes?.users || []).map((u: any) => [u.id, u]));
        for (const t of r.data || []) {
          if (t.author_id === i.internalId) continue;
          const u = people.get(t.author_id) || {};
          const parent = (t.referenced_tweets || []).find((x: any) => x.type === 'replied_to')?.id;
          out.push({ kind: t.in_reply_to_user_id === i.internalId ? 'comment' : 'mention', externalId: t.id, author: u.name || u.username, handle: u.username, avatar: u.profile_image_url, text: strip(t.text), link: `https://x.com/${u.username || 'i'}/status/${t.id}`, postRef: parent, happenedAt: new Date(t.created_at) });
        }
        newest = newest || r.meta?.newest_id;
        page = r.meta?.next_token;
      } while (page && out.length < max);
    } catch (e: any) {
      // keep nothing from a half-read batch: storing the newest ones would make us skip the older ones for good
      throw new Error(xError(e));
    }
    if (newest) this._xSeen.set(i.id, newest);
    // oldest first: if storing stops half way, the next read carries on from there
    return { items: out.reverse() };
  }

  private async pull(i: any, now: boolean): Promise<{ items: Item[]; note?: string }> {
    if (INBOX_NETWORKS[i.providerIdentifier]) return pullNetwork(i);
    if (i.providerIdentifier === 'x') {
      const mentions = await this.pullX(i);
      const dms = await this.pullXDms(i, now).catch((e: any) => (e?.code === 403 ? 'X has not allowed private messages. Reconnect the account and allow them.' : `Private messages could not be read. ${xError(e)}`));
      return typeof dms === 'string' ? { ...mentions, note: mentions.note || dms } : { ...mentions, items: [...mentions.items, ...dms] };
    }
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
    } else if (INBOX_NETWORKS[i.providerIdentifier]?.metrics) {
      for (const [id, v] of await INBOX_NETWORKS[i.providerIdentifier].metrics!(i, posts.map((p) => p.releaseId).filter(Boolean).slice(0, 25))) stats.set(id, v);
    }
    for (const p of posts) {
      const s = stats.get(p.releaseId);
      if (!s) continue;
      const data = { likes: s.likes || 0, replies: s.replies || 0, reposts: s.reposts || 0, quotes: s.quotes || 0, views: s.views || 0, fetchedAt: new Date() };
      await this._metrics.model.postMetrics.upsert({ where: { postId: p.id }, create: { organizationId: org, postId: p.id, integrationId: i.id, ...data }, update: data });
    }
  }

  // ---- sync ----
  // `now`: a person is waiting, so nothing that is normally read less often is skipped
  async sync(org: string, now = false) {
    const accounts = await this._integrations.model.integration.findMany({ where: { organizationId: org, deletedAt: null, disabled: false, providerIdentifier: { in: INBOX_PLATFORMS } } });
    const report: any[] = [];
    for (const stored of accounts) {
      const row: any = { account: stored.name, platform: stored.providerIdentifier, added: 0 };
      try {
        const i = await this.ready(stored);
        const { items, note } = await this.pull(i, now);
        if (note) row.note = note;
        const known = new Set((await this._items.model.inboxItems.findMany({ where: { integrationId: i.id, externalId: { in: items.map((x) => x.externalId) } }, select: { externalId: true } })).map((x) => x.externalId));
        for (const it of items) {
          if (known.has(it.externalId)) continue;
          known.add(it.externalId);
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
    const stored = await this._integrations.model.integration.findFirst({ where: { id: it.integrationId, organizationId: org, deletedAt: null } });
    if (!stored) throw new Error('That account is no longer connected');
    const i = await this.ready(stored);
    const meta = it.meta ? JSON.parse(it.meta) : {};
    if (meta.readonly) throw new Error('This network has no way to answer from Orbit. Open the comment and answer it there.');
    if (INBOX_NETWORKS[i.providerIdentifier]?.reply) {
      await INBOX_NETWORKS[i.providerIdentifier].reply!(i, it, meta, text.trim());
    } else if (i.providerIdentifier === 'whatsapp') {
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
    } else if (i.providerIdentifier === 'x') {
      try {
        if (it.kind === 'dm') await xClient(i.token).v2.post(`dm_conversations/${encodeURIComponent(String(it.threadRef))}/messages`, { text });
        else await xClient(i.token).v2.reply(text, it.externalId);
      } catch (e: any) { throw new Error(xError(e)); }
    } else throw new Error('Replies are not supported for this platform yet');
    await this._items.model.inboxItems.update({ where: { id }, data: { repliedAt: new Date(), readAt: it.readAt || new Date() } });
    return { ok: true };
  }
}
