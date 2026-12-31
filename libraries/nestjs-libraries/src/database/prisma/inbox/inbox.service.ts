import { randomUUID } from 'crypto';
import { forwardRef, Inject, Injectable } from '@nestjs/common';
import { BskyAgent } from '@atproto/api';
import { PrismaRepository } from '@gitroom/nestjs-libraries/database/prisma/prisma.service';
import { AuthService } from '@gitroom/helpers/auth/auth.service';
import { RefreshIntegrationService } from '@gitroom/nestjs-libraries/integrations/refresh.integration.service';
import { IntegrationService } from '@gitroom/nestjs-libraries/database/prisma/integrations/integration.service';
import { xClient } from '@gitroom/nestjs-libraries/integrations/social/x.provider';
import { INBOX_NETWORKS, InboxItem as Item, Liked, TooLate, pullNetwork } from '@gitroom/nestjs-libraries/database/prisma/inbox/inbox.networks';
import { WhatsappService } from '@gitroom/nestjs-libraries/database/prisma/whatsapp/whatsapp.service';

// Platforms whose own APIs let us read replies and reactions. All free except X, which charges for everything it returns.
export const INBOX_PLATFORMS = ['bluesky', 'mastodon', 'mastodon-custom', 'mastodon-token', 'youtube', 'x', ...Object.keys(INBOX_NETWORKS)];
// The most X mentions to read for one account in 24 hours, so a post that takes off cannot run up the bill. 0 turns X off.
const xDailyLimit = () => { const n = Number(process.env.X_INBOX_DAILY_LIMIT ?? 300); return Number.isFinite(n) && n >= 0 ? n : 300; };
// X errors carry the useful part in data.detail
const xError = (e: any) => (e?.code === 401 ? 'X no longer accepts this sign-in. Reconnect the account.' : e?.code === 402 ? 'The X app has run out of credit.' : e?.code === 429 ? 'X asked us to slow down. It will be read again later.' : `X said: ${String(e?.data?.detail || e?.message || e).slice(0, 150)}`);

const strip = (h: string) => (h || '').replace(/<br\s*\/?>/gi, '\n').replace(/<\/p>\s*<p>/gi, '\n\n').replace(/<[^>]*>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").trim();

// what people wrote, and what the account answered
const ASKED = ['dm', 'comment', 'mention'], TALK = [...ASKED, 'sent'];
type TalkPost = { title?: string; text?: string; media?: { path: string; poster?: string }[]; counts?: Record<string, number>; link?: string; at?: Date | string };
const readMeta = (m?: string | null): any => { try { return (m && JSON.parse(m)) || {}; } catch { return {}; } };
// The conversation an item belongs to: the other person for a message, the first comment for a comment
const keyOf = (x: { kind: string; externalId: string; handle?: string | null; threadRef?: string | null; meta?: string | null }) => x.threadRef || (x.kind === 'dm' ? x.handle : readMeta(x.meta).top) || x.externalId;
// The post a comment belongs to. Everything under one post is shown together, the way the network shows it
const postKey = (x: { kind: string; postRef?: string | null; meta?: string | null }) => (x.kind === 'dm' ? '' : readMeta(x.meta).rootUri || x.postRef || '');
const LIKES = ['facebook', 'bluesky'];
// somebody wrote this and nobody answered it or put it aside
const waits = (r: { kind: string; repliedAt: Date | null; meta: string | null }) => { const m = readMeta(r.meta); return ASKED.includes(r.kind) && !r.repliedAt && !m.done && !m.readonly; };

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
      where: { organizationId: org, ...(q.kind && q.kind !== 'all' ? (q.kind === 'messages' ? { kind: { in: ['dm', 'comment', 'mention'] } } : { kind: q.kind }) : { kind: { notIn: ['sent', 'status'] } }), ...(q.unread === 'true' ? { readAt: null } : {}) },
      orderBy: { happenedAt: 'desc' },
      take: Math.min(q.limit || 100, 300),
    });
  }
  // reading one message of a conversation reads all of it
  async markRead(org: string, id: string, read = true) {
    if (!read) return this._items.model.inboxItems.updateMany({ where: { id, organizationId: org }, data: { readAt: null } });
    const it = await this._items.model.inboxItems.findFirst({ where: { id, organizationId: org } });
    if (!it) return { count: 0 };
    return this._items.model.inboxItems.updateMany({ where: { organizationId: org, readAt: null, ...(ASKED.includes(it.kind) ? this.sameTalk(it) : { id }) }, data: { readAt: new Date() } });
  }
  // nothing to answer here: it stops waiting, and it is not counted as an answer. One comment, or all that wait in the conversation
  async done(org: string, id: string, on = true, all = false) {
    const it = await this._items.model.inboxItems.findFirst({ where: { id, organizationId: org, kind: { in: ASKED } } });
    if (!it) throw new Error('Message not found');
    const rows = all ? await this._items.model.inboxItems.findMany({ where: { organizationId: org, ...this.sameTalk(it), kind: { in: ASKED }, repliedAt: null } }) : [it];
    for (const r of rows) {
      const { done, ...meta } = readMeta(r.meta);
      if (!!done === on) continue;
      await this._items.model.inboxItems.update({ where: { id: r.id }, data: { meta: JSON.stringify(on ? { ...meta, done: true } : meta), readAt: r.readAt || new Date() } });
    }
    return { ids: rows.map((r) => r.id) };
  }
  private sameTalk(it: { id: string; integrationId: string; kind: string; externalId: string; handle: string | null; threadRef: string | null; postRef: string | null; meta: string | null }) {
    const key = keyOf(it), post = postKey(it);
    if (post) return { integrationId: it.integrationId, kind: { in: TALK }, OR: [{ postRef: post }, { meta: { contains: `"rootUri":${JSON.stringify(post)}` } }] };
    return { integrationId: it.integrationId, kind: { in: TALK }, OR: [{ id: it.id }, { threadRef: key }, { externalId: key }, ...(it.kind === 'dm' ? [{ handle: key, threadRef: null as string | null }] : [{ meta: { contains: `"top":${JSON.stringify(key)}` } }])] };
  }
  // what a removed channel brought in stays stored, but nobody can answer it, so it is not shown as waiting
  private async connected(org: string) {
    return { in: (await this._integrations.model.integration.findMany({ where: { organizationId: org, deletedAt: null }, select: { id: true } })).map((x) => x.id) };
  }
  // one row for each person who sent a message, and for each post with comments, the newest first
  async conversations(org: string) {
    const rows = await this._items.model.inboxItems.findMany({ where: { organizationId: org, kind: { in: TALK }, integrationId: await this.connected(org) }, orderBy: { happenedAt: 'desc' }, take: 1000 });
    const map = new Map<string, any>();
    for (const r of rows) {
      const post = r.kind === 'sent' && !r.postRef ? '' : postKey(r), k = `${r.integrationId}|${post ? `post ${post}` : keyOf(r)}`;
      let c = map.get(k);
      if (!c) map.set(k, (c = { last: { text: r.text, mine: r.kind === 'sent', at: r.happenedAt }, unread: 0, open: 0, people: [], key: k, ref: post }));
      if (r.kind === 'sent') continue;
      if (!r.readAt) c.unread++;
      if (waits(r)) { c.open++; c.ask ||= { author: r.author || r.handle, text: r.text }; }
      const person = r.handle || r.author; if (person && !c.people.includes(person)) c.people.push(person);
      // answers go to the newest thing the other side wrote
      if (!c.id) Object.assign(c, { id: r.id, platform: r.platform, integrationId: r.integrationId, kind: r.kind, author: r.author, handle: r.handle, avatar: r.avatar, text: r.text, link: r.link, heard: r.happenedAt, readonly: !!readMeta(r.meta).readonly });
    }
    // a thread in which only the account itself wrote is not a conversation
    const found = [...map.values()].filter((c) => c.id).slice(0, 150), refs = [...new Set(found.map((c) => c.ref).filter(Boolean))] as string[];
    const posts = new Map((refs.length ? await this._posts.model.post.findMany({ where: { organizationId: org, releaseId: { in: refs }, deletedAt: null }, select: { releaseId: true, content: true, image: true } }) : []).map((p) => [p.releaseId, p]));
    return found.map(({ people, open, ref, ...c }) => ({ ...c, answered: !open, open, more: Math.max(0, people.length - 1), post: ref ? this.glance(ref, c.platform, posts.get(ref)) : undefined }));
  }
  // the post in the list: its first words and its picture, from what Orbit keeps, without asking the network
  private glance(ref: string, platform: string, p?: { content: string | null; image: string | null }) {
    const first = (() => { try { const l = JSON.parse(p?.image || '[]'); return Array.isArray(l) ? l[0] : undefined; } catch { return undefined; } })();
    const still = first?.thumbnail || (/\.(mp4|mov|webm|m4v)(\?|$)/i.test(first?.path || '') ? undefined : first?.path);
    return { text: strip(p?.content || '').slice(0, 140) || undefined, picture: typeof still === 'string' ? still : platform === 'youtube' && /^[\w-]{6,20}$/.test(ref) ? `https://i.ytimg.com/vi/${ref}/mqdefault.jpg` : undefined };
  }
  async thread(org: string, id: string) {
    const it = await this._items.model.inboxItems.findFirst({ where: { id, organizationId: org, kind: { in: TALK } } });
    if (!it) throw new Error('Message not found');
    const rows = (await this._items.model.inboxItems.findMany({ where: { organizationId: org, ...this.sameTalk(it) }, orderBy: { happenedAt: 'desc' }, take: 300 })).reverse();
    const ref = postKey(it) || rows.find((r) => r.postRef)?.postRef, talk = it.kind !== 'dm' && !!ref;
    const live = talk ? await this.liked(org, it.integrationId, it.platform, ref!, rows.map((r) => r.externalId)) : undefined;
    return {
      can: { like: talk && LIKES.includes(it.platform), comment: talk && !readMeta(it.meta).readonly && (!!INBOX_NETWORKS[it.platform]?.comment || ['bluesky', 'youtube'].includes(it.platform) || it.platform.startsWith('mastodon')) },
      liked: live?.post,
      post: it.kind === 'dm' || !ref ? null : await this.postOf(org, it.integrationId, ref, rows.find((r) => r.link)?.link || undefined),
      messages: rows.map((r) => { const m = readMeta(r.meta); return { id: r.id, root: keyOf({ ...r, kind: 'comment' }), ...live?.items.get(r.externalId), mine: r.kind === 'sent', waiting: waits(r), to: m.to ? rows.find((x) => x.externalId === m.to)?.id : undefined, author: r.author, handle: r.handle, avatar: r.avatar, text: r.text, at: r.happenedAt, link: r.link, by: r.kind === 'sent' ? m.by : undefined, media: m.mediaId ? { type: String(m.type || ''), mediaId: String(m.mediaId) } : undefined }; }),
    };
  }
  // What is liked right now. A nicety: without an answer within a few seconds the comments show without it
  private async liked(org: string, account: string, platform: string, ref: string, ids: string[]): Promise<{ post?: Liked; items: Map<string, Liked> } | undefined> {
    const ask = async () => {
      if (platform === 'bluesky') {
        const i = await this.account(org, account), items = new Map<string, Liked>();
        const uris = [ref, ...ids].filter((x, n, l) => x.startsWith('at://') && l.indexOf(x) === n).slice(0, 25);
        if (!i || !uris.length) return { items };
        for (const p of (await (await this.bsky(i)).getPosts({ uris })).data.posts) items.set(p.uri, { liked: !!p.viewer?.like, likes: p.likeCount });
        return { post: items.get(ref), items };
      }
      if (!INBOX_NETWORKS[platform]?.state) return undefined;
      const i = await this.account(org, account);
      return i ? INBOX_NETWORKS[platform].state!(i, ref) : undefined;
    };
    return Promise.race([ask().catch(() => undefined), new Promise<undefined>((r) => setTimeout(() => r(undefined), 6000))]);
  }
  // Likes or unlikes a comment, or the post it is under, in the account's name.
  async like(org: string, id: string, on: boolean, post = false) {
    const it = await this._items.model.inboxItems.findFirst({ where: { id, organizationId: org, kind: { in: ['comment', 'mention', 'sent'] } } });
    if (!it || !LIKES.includes(it.platform)) throw new Error('This network does not let other apps like a comment. Open it there.');
    const target = post ? postKey(it) : it.externalId;
    const i = await this.account(org, it.integrationId);
    if (!i || !target || target.startsWith('sent:')) throw new Error('This cannot be liked from Orbit.');
    if (it.platform === 'bluesky') {
      const agent = await this.bsky(i), p = (await agent.getPosts({ uris: [target] })).data.posts[0];
      if (!p) throw new Error('This is no longer on Bluesky.');
      if (on && !p.viewer?.like) await agent.like(p.uri, p.cid);
      if (!on && p.viewer?.like) await agent.deleteLike(p.viewer.like);
    } else {
      try { await INBOX_NETWORKS[it.platform].like!(i, target, on); }
      catch (e: any) { throw e?.constructor?.name === 'NotAllowed' ? new Error('Facebook did not allow this like. Connect the Page again in Destinations and allow everything.') : e; }
    }
    return { ok: true };
  }
  // A new comment under the post itself, next to what people wrote there.
  async comment(org: string, id: string, typed: string) {
    const text = typed.trim(); if (!text) throw new Error('Write a comment first');
    const it = await this._items.model.inboxItems.findFirst({ where: { id, organizationId: org, kind: { in: ['comment', 'mention', 'sent'] } } });
    const ref = it && postKey(it), i = it && (await this.account(org, it.integrationId)), p = it?.platform || '';
    if (!it || !ref || !i) throw new Error('This post cannot be commented on from Orbit.');
    let sent: string | undefined, meta: any = { by: 'orbit' };
    if (INBOX_NETWORKS[p]?.comment) sent = await INBOX_NETWORKS[p].comment!(i, ref, text);
    else if (p === 'bluesky') {
      const agent = await this.bsky(i), post = (await agent.getPosts({ uris: [ref] })).data.posts[0];
      if (!post) throw new Error('This post is no longer on Bluesky.');
      const at = { uri: post.uri, cid: post.cid }, made = await agent.post({ text, reply: { root: at, parent: at } } as any);
      sent = made.uri; meta = { ...meta, uri: made.uri, cid: made.cid, rootUri: post.uri, rootCid: post.cid };
    } else if (p === 'youtube') {
      const r = await fetch('https://www.googleapis.com/youtube/v3/commentThreads?part=snippet', { method: 'POST', headers: { authorization: `Bearer ${i.token}`, 'content-type': 'application/json' }, body: JSON.stringify({ snippet: { videoId: ref, topLevelComment: { snippet: { textOriginal: text } } } }) });
      if (!r.ok) throw new Error('YouTube refused the comment: ' + (await r.text()).slice(0, 150));
      sent = (await r.json())?.id; meta = { ...meta, parentId: sent };
    } else if (p.startsWith('mastodon')) {
      const r = await fetch(`${(i as any).base}/api/v1/statuses`, { method: 'POST', headers: { authorization: `Bearer ${i.token}`, 'content-type': 'application/json' }, body: JSON.stringify({ status: text, in_reply_to_id: ref, visibility: 'public' }) });
      if (!r.ok) throw new Error('Mastodon refused the comment: ' + (await r.text()).slice(0, 150));
      sent = (await r.json())?.id;
    } else throw new Error('This network does not let other apps comment.');
    const eid = sent ? String(sent) : `sent:${randomUUID()}`;
    await this.answered({ organizationId: org, integrationId: it.integrationId, platform: p, kind: 'sent', externalId: eid, author: i.name, handle: i.profile, text, postRef: ref, threadRef: eid, meta: JSON.stringify(meta), happenedAt: new Date() });
    return { ok: true };
  }
  // the post people wrote under: from Orbit when it was made here, else from the network
  private async postOf(org: string, account: string, ref: string, link?: string): Promise<TalkPost | null> {
    const own = await this._posts.model.post.findFirst({ where: { organizationId: org, integrationId: account, releaseId: ref, deletedAt: null }, select: { id: true, content: true, image: true, settings: true, releaseURL: true, publishDate: true, integration: { select: { providerIdentifier: true } } } });
    if (own) {
      const list = (() => { try { const l = JSON.parse(own.image || '[]'); return Array.isArray(l) ? l : []; } catch { return []; } })();
      const media = list.filter((x: any) => typeof x?.path === 'string').slice(0, 10).map((x: any) => ({ path: x.path as string, poster: typeof x.thumbnail === 'string' ? (x.thumbnail as string) : undefined }));
      const title = (() => { try { const t = JSON.parse(own.settings || '{}')?.title; return typeof t === 'string' ? t : undefined; } catch { return undefined; } })();
      const m = await this._metrics.model.postMetrics.findUnique({ where: { postId: own.id } }), talk = ['facebook', 'instagram', 'instagram-standalone', 'youtube'].includes(own.integration?.providerIdentifier || '');
      const counts = m ? Object.fromEntries(Object.entries(talk ? { likes: m.likes, comments: m.replies, shares: m.reposts, views: m.views } : { likes: m.likes, replies: m.replies, reposts: m.reposts, views: m.views }).filter(([, n]) => n > 0)) : {};
      return { title, text: strip(own.content), media, counts, link: own.releaseURL || undefined, at: own.publishDate };
    }
    try {
      const i = await this.account(org, account);
      if (i?.providerIdentifier === 'youtube' && /^[\w-]{6,20}$/.test(ref)) return { media: [{ path: `https://i.ytimg.com/vi/${ref}/mqdefault.jpg` }], link: `https://www.youtube.com/watch?v=${ref}` };
      const p = i && (await INBOX_NETWORKS[i.providerIdentifier]?.post?.(i, ref));
      return p ? { text: String(p.text || ''), media: p.picture ? [{ path: p.picture }] : [], link: p.link, at: p.at } : link ? { link } : null;
    } catch { return link ? { link } : null; }
  }
  metrics(org: string) {
    return this._metrics.model.postMetrics.findMany({ where: { organizationId: org } });
  }
  async counts(org: string) {
    const unread = await this._items.model.inboxItems.count({ where: { organizationId: org, readAt: null, kind: { in: ASKED }, integrationId: await this.connected(org) } });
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
  // an app password made without the tick for private messages says so in its session
  private appPassword(agent: BskyAgent) {
    try { return JSON.parse(Buffer.from(String((agent as any).session?.accessJwt).split('.')[1], 'base64').toString()).scope === 'com.atproto.appPass' ? 'plain' : 'full'; } catch { return 'full'; }
  }
  private chat(agent: BskyAgent, method: string, init: RequestInit = {}, qs = '') {
    const jwt = (agent as any).session?.accessJwt;
    // private messages are answered only by the server the account lives on, which is not the one it signs in at
    const service = agent.pdsUrl?.origin || agent.serviceUrl?.origin || 'https://bsky.social';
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
              if (!msg.sender?.did) continue;
              const who = (c.members || []).find((p: any) => p.did === msg.sender.did) || {};
              out.push({ kind: 'dm', mine: msg.sender.did === agent.session?.did, externalId: msg.id, author: who.displayName || who.handle, handle: who.handle, avatar: who.avatar, text: msg.text, threadRef: c.id, happenedAt: new Date(msg.sentAt) });
            }
          }
        } else note = this.appPassword(agent) !== 'plain' ? `Comments work, private messages could not be read just now (Bluesky said ${r.status}).` : 'Comments work. To read private messages too, make a new app password in Bluesky with "Allow access to your direct messages" ticked, then connect Bluesky again.';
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
      const r = await fetch(`https://www.googleapis.com/youtube/v3/commentThreads?part=snippet,replies&allThreadsRelatedToChannelId=${encodeURIComponent(i.internalId)}&maxResults=50&order=time`, { headers: { authorization: `Bearer ${i.token}` } });
      if (!r.ok) throw new Error(`YouTube said ${r.status}. Reconnect the channel if this keeps happening.`);
      for (const t of ((await r.json()).items || []) as any[]) {
        const top = t.snippet.topLevelComment.id;
        for (const x of (t.replies?.comments || []) as any[]) {
          const a = x.snippet || {}, at = new Date(a.publishedAt);
          // the first read after this was added must not bring in years of old answers
          if (at.getTime() < Date.now() - 30 * 864e5) continue;
          out.push({ kind: 'comment', mine: a.authorChannelId?.value === i.internalId, externalId: x.id, author: a.authorDisplayName, avatar: a.authorProfileImageUrl, handle: a.authorChannelUrl, text: strip(a.textDisplay), link: `https://www.youtube.com/watch?v=${t.snippet.videoId}&lc=${x.id}`, postRef: t.snippet.videoId, threadRef: t.id, meta: { parentId: top }, happenedAt: at });
        }
        const c = t.snippet?.topLevelComment?.snippet || {};
        if (c.authorChannelId?.value === i.internalId) continue;
        out.push({ kind: 'comment', threadRef: t.id, externalId: t.id, author: c.authorDisplayName, avatar: c.authorProfileImageUrl, handle: c.authorChannelUrl, text: strip(c.textDisplay), link: `https://www.youtube.com/watch?v=${t.snippet.videoId}&lc=${t.snippet.topLevelComment.id}`, postRef: t.snippet.videoId, meta: { parentId: t.snippet.topLevelComment.id }, happenedAt: new Date(c.publishedAt) });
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
        // a channel that was removed and connected again brings the same comments: what was read, answered or put aside before stays so
        const unknown = items.filter((x) => !x.mine && !known.has(x.externalId)).map((x) => x.externalId), before = new Map<string, { readAt: Date | null; repliedAt: Date | null; meta: string | null }>();
        if (unknown.length) for (const o of await this._items.model.inboxItems.findMany({ where: { organizationId: org, platform: i.providerIdentifier, externalId: { in: unknown }, integrationId: { not: i.id } }, orderBy: { createdAt: 'asc' }, select: { externalId: true, readAt: true, repliedAt: true, meta: true } })) {
          const was = before.get(o.externalId);
          before.set(o.externalId, { readAt: o.readAt || was?.readAt || null, repliedAt: o.repliedAt || was?.repliedAt || null, meta: readMeta(o.meta).done ? o.meta : was?.meta || null });
        }
        // the account's own answers last: they mark what they answer, which has to be stored by then
        for (const it of [...items.filter((x) => !x.mine), ...items.filter((x) => x.mine)]) {
          if (known.has(it.externalId)) continue;
          known.add(it.externalId);
          // somebody who writes back to an answer of ours is still in the same conversation
          if (!it.threadRef && it.postRef && ASKED.includes(it.kind)) {
            const ours = await this._items.model.inboxItems.findFirst({ where: { integrationId: i.id, kind: 'sent', externalId: it.postRef } });
            if (ours) { it.threadRef = keyOf(ours); it.postRef = ours.postRef || it.postRef; }
          }
          const data = { organizationId: org, integrationId: i.id, platform: i.providerIdentifier, kind: it.mine ? 'sent' : it.kind, externalId: it.externalId, author: it.author, handle: it.handle, avatar: it.avatar, text: it.text, link: it.link, postRef: it.postRef, threadRef: it.threadRef, meta: it.meta ? JSON.stringify(it.meta) : null, happenedAt: it.happenedAt };
          if (it.mine) await this.answered(data);
          else {
            const was = before.get(it.externalId);
            await this._items.model.inboxItems.create({ data: was ? { ...data, readAt: was.readAt, repliedAt: was.repliedAt, meta: was.meta ? JSON.stringify({ ...it.meta, done: true }) : data.meta } : data });
            if (!was) row.added++;
          }
        }
        const posts = await this._posts.model.post.findMany({ where: { organizationId: org, integrationId: i.id, state: 'PUBLISHED', deletedAt: null, releaseId: { not: null }, publishDate: { gte: new Date(Date.now() - 30 * 864e5) } }, select: { id: true, releaseId: true } });
        if (posts.length) await this.pullMetrics(org, i, posts);
      } catch (e: any) { row.error = String(e?.message || e).slice(0, 200); }
      report.push(row);
    }
    return report;
  }
  // Keeps an answer of the account, whether it was sent from Orbit or in the network's own app, and marks what it answers.
  // Orbit knows which comment its own answer is for (target); then the others in that thread go on waiting.
  private async answered(data: any, target?: { id: string; kind: string; handle: string | null; author: string | null }) {
    // an answer from Orbit can be read back from the network before it is stored here
    await this._items.model.inboxItems.create({ data: { ...data, readAt: data.happenedAt } }).catch((e: any) => { if (e?.code !== 'P2002') throw e; });
    const key = keyOf({ ...data, kind: data.threadRef ? 'sent' : data.kind });
    const person = !target || target.kind === 'dm' ? {} : target.handle ? { handle: target.handle } : target.author ? { author: target.author } : { id: target.id };
    await this._items.model.inboxItems.updateMany({
      where: { integrationId: data.integrationId, kind: { in: ASKED }, repliedAt: null, happenedAt: { lte: data.happenedAt }, OR: [{ threadRef: key, ...person }, { externalId: key, ...person }, ...(target ? [{ id: target.id }] : [])] },
      data: { repliedAt: data.happenedAt, readAt: data.happenedAt },
    });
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
    const meta = readMeta(it.meta);
    let sent: string | undefined;
    if (meta.readonly) throw new Error('This network has no way to answer from Orbit. Open the comment and answer it there.');
    if (INBOX_NETWORKS[i.providerIdentifier]?.reply) {
      try { sent = await INBOX_NETWORKS[i.providerIdentifier].reply!(i, it, meta, text.trim()); }
      catch (e: any) {
        if (!(e instanceof TooLate)) throw e;
        const net = i.providerIdentifier === 'facebook' ? 'Messenger' : 'Instagram';
        const fresh = Date.now() - it.happenedAt.getTime() < 864e5;
        if (fresh) console.log('Inbox: a new message was refused as too old', i.providerIdentifier, e.message);
        throw new Error(fresh ? `${net} did not accept this answer, although the message is new. Ask them to write once more and answer that one, or answer in the ${net} app.` : `${net} lets a business answer only within 24 hours of the person's last message. Answer this one in the ${net} app.`);
      }
    } else if (i.providerIdentifier === 'whatsapp') {
      await this._whatsapp.reply(org, i.id, String(it.threadRef || it.handle), text);
    } else if (i.providerIdentifier === 'bluesky') {
      const agent = await this.bsky(i);
      if (it.kind === 'dm') {
        const r = await this.chat(agent, 'sendMessage', { method: 'POST', body: JSON.stringify({ convoId: it.threadRef, message: { text } }) });
        if (!r.ok) throw new Error('Bluesky refused the message: ' + (await r.text()).slice(0, 150));
        sent = (await r.json().catch(() => ({})))?.id;
      } else {
        sent = (await agent.post({ text, reply: { root: { uri: meta.rootUri, cid: meta.rootCid }, parent: { uri: meta.uri, cid: meta.cid } } } as any))?.uri;
      }
    } else if (i.providerIdentifier.startsWith('mastodon')) {
      const { base, token } = this.mastoBase(i);
      const r = await fetch(`${base}/api/v1/statuses`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ status: `@${meta.acct || it.handle} ${text}`, in_reply_to_id: meta.statusId, visibility: meta.visibility === 'direct' ? 'direct' : 'public' }) });
      if (!r.ok) throw new Error('Mastodon refused the reply: ' + (await r.text()).slice(0, 150));
      sent = (await r.json().catch(() => ({})))?.id;
    } else if (i.providerIdentifier === 'youtube') {
      const r = await fetch('https://www.googleapis.com/youtube/v3/comments?part=snippet', { method: 'POST', headers: { authorization: `Bearer ${i.token}`, 'content-type': 'application/json' }, body: JSON.stringify({ snippet: { parentId: meta.parentId, textOriginal: text } }) });
      if (!r.ok) throw new Error('YouTube refused the reply: ' + (await r.text()).slice(0, 150));
      sent = (await r.json().catch(() => ({})))?.id;
    } else if (i.providerIdentifier === 'x') {
      try {
        if (it.kind === 'dm') sent = (await xClient(i.token).v2.post<any>(`dm_conversations/${encodeURIComponent(String(it.threadRef))}/messages`, { text }))?.data?.dm_event_id;
        else sent = (await xClient(i.token).v2.reply(text, it.externalId))?.data?.id;
      } catch (e: any) { throw new Error(xError(e)); }
    } else throw new Error('Replies are not supported for this platform yet');
    const at = new Date();
    // WhatsApp keeps its own answers
    if (i.providerIdentifier !== 'whatsapp') await this.answered({ organizationId: org, integrationId: i.id, platform: i.providerIdentifier, kind: 'sent', externalId: sent ? String(sent) : `sent:${randomUUID()}`, author: i.name, handle: i.profile, text: text.trim(), link: it.kind === 'dm' ? it.link : undefined, postRef: it.postRef, threadRef: keyOf(it), meta: JSON.stringify({ by: 'orbit', ...(it.kind === 'dm' ? {} : { to: it.externalId }), ...(meta.rootUri ? { rootUri: meta.rootUri } : {}) }), happenedAt: at }, it);
    await this._items.model.inboxItems.update({ where: { id }, data: { repliedAt: at, readAt: it.readAt || at } });
    return { ok: true };
  }
}
