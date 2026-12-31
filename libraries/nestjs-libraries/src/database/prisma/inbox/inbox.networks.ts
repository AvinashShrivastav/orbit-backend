// How the inbox reads and answers each network that has a plain web API. Bluesky, Mastodon, YouTube, X and WhatsApp are in
// inbox.service.ts. Nothing here stores anything: `pull` returns what people wrote (and, marked `mine`, what the account answered),
// `reply` sends one answer and gives back its id.
export const GRAPH = 'https://graph.facebook.com/v25.0';
export const THREADS = 'https://graph.threads.net/v1.0';
// the first time, and after a pause, nothing older than this is brought in
const DAYS = 30;

export type InboxItem = { kind: string; externalId: string; author?: string; handle?: string; avatar?: string; text?: string; link?: string; postRef?: string; /** the conversation: the other person for a message, the first comment for a comment */ threadRef?: string; meta?: any; happenedAt: Date; /** written by the account itself */ mine?: boolean };
/** what the account has liked, and how many people did */
export type Liked = { liked?: boolean; likes?: number };
export type InboxPost = { text?: string; picture?: string; link?: string; at?: Date | string };
type Account = { token: string; internalId: string; profile?: string | null; providerIdentifier: string };
type Stored = { kind: string; externalId: string; handle?: string | null; threadRef?: string | null; postRef?: string | null };
type Pulled = { items: InboxItem[]; note?: string };
export type InboxNetwork = {
  pull(i: Account): Promise<Pulled>;
  // left out where the network has no way to answer through its API: those items say so
  reply?(i: Account, item: Stored, meta: any, text: string): Promise<string | undefined>;
  // the post a comment is on, for posts that were not made in Orbit
  post?(i: Account, ref: string): Promise<InboxPost | undefined>;
  // a new comment under the post itself
  comment?(i: Account, ref: string, text: string): Promise<string | undefined>;
  // liking a post or a comment in the account's name: only networks that let an app do it have this
  like?(i: Account, id: string, on: boolean): Promise<void>;
  state?(i: Account, ref: string): Promise<{ post?: Liked; items: Map<string, Liked> }>;
  metrics?(i: Account, ids: string[]): Promise<Map<string, any>>;
};

export const plain = (h: any) => String(h || '').replace(/<br\s*\/?>/gi, '\n').replace(/<\/p>\s*<p>/gi, '\n\n').replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#0?39;|&#8217;/g, "'").replace(/&amp;/g, '&').trim();
const recent = (d: Date) => d.getTime() > Date.now() - DAYS * 864e5;
export const json = (body: any): RequestInit => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

export async function call(name: string, url: string, init: RequestInit = {}, go: typeof fetch = fetch): Promise<any> {
  let r: Response;
  try { r = await go(url, { ...init, signal: AbortSignal.timeout(20000) }); } catch { throw new Error(`${name} did not answer`); }
  const j: any = await r.json().catch(() => ({}));
  if (r.ok && !j?.error) return j;
  if (r.status === 401) throw new Error(`${name} no longer accepts this sign-in. Reconnect the account.`);
  if (r.status === 429) throw new Error(`${name} asked us to slow down. It will be read again later.`);
  throw new Error(`${name} said: ${String(j?.message || j?.error_description || j?.error?.message || j?.error || r.status).slice(0, 150)}`);
}

// ---- Meta ----
export class NotAllowed extends Error {}
// Meta says the time for answering a private message is over
export class TooLate extends Error {}
export async function meta(name: string, token: string, url: string, init: RequestInit = {}): Promise<any> {
  let r: Response;
  try {
    r = await fetch(url, { ...init, headers: { ...(init.headers || {}), Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(30000) });
  } catch { throw new Error(`${name} did not answer`); }
  const j: any = await r.json().catch(() => ({}));
  const e = j?.error;
  if (!e && r.ok) return j;
  if (e?.code === 190) throw new Error(`${name} no longer accepts this sign-in. Reconnect the account.`);
  if (e?.error_subcode === 2018278 || e?.error_subcode === 2534022) throw new TooLate(String(e.message || ''));
  if ([4, 17, 32, 341, 613].includes(e?.code) || (e?.code >= 80000 && e?.code < 80010) || r.status === 429) throw new Error(`${name} asked us to slow down. It will be read again later.`);
  if (e?.code === 10 || e?.code === 3 || (e?.code >= 200 && e?.code < 300)) throw new NotAllowed(String(e.message || ''));
  throw new Error(`${name} said: ${String(e?.error_user_msg || e?.message || r.status).slice(0, 180)}`);
}

// Meta tells an app about private messages only when the Page is subscribed to them. Reading works without it, answering may not:
// a message Meta never handed to the app can be refused as too old. Asked once for each account while the server runs.
const listening = new Set<string>();
async function listen(name: string, i: Account, token: string) {
  const id = `${i.providerIdentifier}:${i.internalId}`;
  if (listening.has(id)) return;
  const j = await meta(name, token, `${GRAPH}/me/subscribed_apps`);
  const app = (j.data || []).find((x: any) => String(x.id) === process.env.FACEBOOK_APP_ID);
  const now: string[] = app?.subscribed_fields || [];
  // what the comment automations asked for stays
  if (!now.includes('messages')) await meta(name, token, `${GRAPH}/me/subscribed_apps?subscribed_fields=${[...now, 'messages'].join(',')}`, { method: 'POST' });
  listening.add(id);
}

// Comments and private messages are separate permissions: one that is missing must not hide the other.
async function both(name: string, comments: () => Promise<InboxItem[]>, messages: () => Promise<InboxItem[]>, what: string): Promise<Pulled> {
  const [a, b] = await Promise.allSettled([comments(), messages()]);
  if (a.status === 'rejected' && b.status === 'rejected') throw a.reason instanceof NotAllowed ? new Error(`${name} has not allowed Orbit to read this account. Reconnect it and allow everything.`) : a.reason;
  const items = [...(a.status === 'fulfilled' ? a.value : []), ...(b.status === 'fulfilled' ? b.value : [])];
  const why = (label: string, x: PromiseSettledResult<any>) => (x.status !== 'rejected' ? undefined : x.reason instanceof NotAllowed ? `${label} are not allowed yet. Reconnect the account and allow them.` : `${label} could not be read. ${x.reason?.message || ''}`.trim());
  return { items, note: why('Comments', a) || why(what, b) };
}

const seen = (m: any) => (m.message ? m.message : m.sticker ? '[sticker]' : m.attachments?.data?.length ? '[attachment]' : m.story ? '[story]' : m.shares?.data?.length ? '[shared post]' : '[message]');

// Who reacted to the Page's newest posts. Facebook leaves out people it may not name, and gives no time: the time it was first seen is used.
async function reactions(i: Account): Promise<InboxItem[]> {
  const j = await meta('Facebook', i.token, `${GRAPH}/${i.internalId}/posts?limit=15&fields=id,permalink_url,reactions.limit(50){id,name,type}`);
  return (j.data || []).flatMap((p: any) => (p.reactions?.data || []).filter((r: any) => r.id && r.name && r.id !== i.internalId).map((r: any) => ({
    kind: 'like', externalId: `${p.id}:like:${r.id}`, author: r.name, postRef: p.id, link: p.permalink_url, happenedAt: new Date(),
  })));
}

const facebook: InboxNetwork = {
  pull: (i) => both('Facebook',
    async () => {
      const likes = await reactions(i).catch(() => [] as InboxItem[]);
      const j = await meta('Facebook', i.token, `${GRAPH}/${i.internalId}/feed?limit=25&fields=id,permalink_url,comments.filter(stream).order(reverse_chronological).limit(50){id,message,created_time,permalink_url,from,parent,attachment}`);
      // the Page's own comments and answers are part of what stands under the post
      return likes.concat((j.data || []).flatMap((p: any) => (p.comments?.data || []).map((c: any) => ({
        kind: 'comment', mine: c.from?.id === i.internalId, threadRef: c.parent?.id || c.id, externalId: c.id, author: c.from?.name || 'Someone on Facebook', text: c.message || (c.attachment ? '[picture]' : ''), link: c.permalink_url || p.permalink_url, postRef: p.id, happenedAt: new Date(c.created_time),
      }))));
    },
    async () => {
      await listen('Facebook', i, i.token).catch(() => undefined);
      const j = await meta('Facebook', i.token, `${GRAPH}/${i.internalId}/conversations?platform=messenger&limit=20&fields=id,link,participants,messages.limit(10){id,created_time,message,from,attachments,sticker}`);
      const other = (c: any) => (c.participants?.data || []).find((x: any) => x.id !== i.internalId)?.id;
      return (j.data || []).flatMap((c: any) => (c.messages?.data || []).filter((m: any) => m.from?.id && (m.from.id !== i.internalId || other(c))).map((m: any) => ({
        kind: 'dm', mine: m.from.id === i.internalId, externalId: m.id, author: m.from.name || 'Someone on Messenger', text: seen(m), link: c.link ? `https://www.facebook.com${c.link}` : undefined, threadRef: m.from.id === i.internalId ? other(c) : m.from.id, happenedAt: new Date(m.created_time),
      })));
    }, 'Messenger messages'),
  async reply(i, item, _meta, text) {
    if (item.kind === 'dm') return (await meta('Facebook', i.token, `${GRAPH}/me/messages`, json({ recipient: { id: item.threadRef }, messaging_type: 'RESPONSE', message: { text } }))).message_id;
    return (await meta('Facebook', i.token, `${GRAPH}/${item.externalId}/comments`, json({ message: text }))).id;
  },
  async comment(i, ref, text) {
    if (!/^\d+_\d+$/.test(ref)) throw new Error('This post cannot be commented on from Orbit.');
    return (await meta('Facebook', i.token, `${GRAPH}/${ref}/comments`, json({ message: text }))).id;
  },
  async like(i, id, on) {
    if (!/^\d+(_\d+)*$/.test(id)) throw new Error('This cannot be liked from Orbit.');
    await meta('Facebook', i.token, `${GRAPH}/${id}/likes`, { method: on ? 'POST' : 'DELETE' });
  },
  async state(i, ref) {
    const items = new Map<string, Liked>();
    if (!/^\d+_\d+$/.test(ref)) return { items };
    const j = await meta('Facebook', i.token, `${GRAPH}/${ref}?fields=likes.summary(true).limit(0),comments.filter(stream).order(reverse_chronological).limit(100){id,user_likes,like_count}`);
    for (const c of j.comments?.data || []) items.set(c.id, { liked: !!c.user_likes, likes: c.like_count });
    return { post: { liked: !!j.likes?.summary?.has_liked, likes: j.likes?.summary?.total_count }, items };
  },
  async post(i, ref) {
    if (!/^\d+_\d+$/.test(ref)) return undefined;
    const p = await meta('Facebook', i.token, `${GRAPH}/${ref}?fields=message,full_picture,permalink_url,created_time`);
    return { text: p.message, picture: p.full_picture, link: p.permalink_url, at: p.created_time };
  },
  async metrics(i, ids) {
    const out = new Map<string, any>();
    for (const id of ids.filter((x) => /^\d+_\d+$/.test(x))) {
      const p = await meta('Facebook', i.token, `${GRAPH}/${id}?fields=shares,reactions.summary(total_count).limit(0),comments.summary(total_count).limit(0)`).catch(() => null);
      if (p) out.set(id, { likes: p.reactions?.summary?.total_count, replies: p.comments?.summary?.total_count, reposts: p.shares?.count });
    }
    return out;
  },
};

// Instagram accounts that belong to a Facebook Page keep the Page's key first and the person's key after "___"
const insta = (host: string): InboxNetwork => {
  const key = (i: Account) => i.token.split('___')[0];
  const mine = (i: Account, x: any) => x?.id === i.internalId || (!!i.profile && x?.username === i.profile);
  return {
    pull: (i) => both('Instagram',
      async () => {
        const fields = 'id,text,timestamp,username,from';
        const j = await meta('Instagram', key(i), `${host}/${i.internalId}/media?limit=25&fields=id,permalink,comments.limit(50){${fields},replies.limit(50){${fields}}}`);
        const one = (p: any, c: any, top: string) => ({ kind: 'comment', externalId: c.id, author: c.username || c.from?.username || 'Someone on Instagram', handle: c.username || c.from?.username, text: c.text, link: p.permalink, postRef: p.id, threadRef: top, mine: mine(i, c.from) || mine(i, c), meta: { top }, happenedAt: new Date(c.timestamp) });
        return (j.data || []).flatMap((p: any) => (p.comments?.data || []).flatMap((c: any) => [c, ...(c.replies?.data || [])].map((x: any) => one(p, x, c.id))));
      },
      async () => {
        if (host === GRAPH) await listen('Instagram', i, key(i)).catch(() => undefined);
        const j = await meta('Instagram', key(i), `${host}/me/conversations?platform=instagram&limit=20&fields=id,participants,messages.limit(10){id,created_time,message,from,attachments,story,shares}`);
        const other = (c: any) => (c.participants?.data || []).find((x: any) => !mine(i, x))?.id;
        return (j.data || []).flatMap((c: any) => (c.messages?.data || []).filter((m: any) => m.from?.id && (!mine(i, m.from) || other(c))).map((m: any) => ({
          kind: 'dm', mine: mine(i, m.from), externalId: m.id, author: m.from.username || m.from.name || 'Someone on Instagram', handle: m.from.username, text: seen(m), threadRef: mine(i, m.from) ? other(c) : m.from.id, happenedAt: new Date(m.created_time),
        })));
      }, 'Direct messages'),
    async reply(i, item, m, text) {
      if (item.kind === 'dm') return (await meta('Instagram', key(i), `${host}/me/messages`, json({ recipient: { id: item.threadRef }, messaging_type: 'RESPONSE', message: { text } }))).message_id;
      // Instagram keeps one level of replies: an answer to a reply goes under the first comment and names the person
      const to = m.top && m.top !== item.externalId && item.handle && !text.includes('@' + item.handle) ? `@${item.handle} ${text}` : text;
      return (await meta('Instagram', key(i), `${host}/${m.top || item.externalId}/replies`, json({ message: to }))).id;
    },
    async comment(i, ref, text) {
      if (!/^\d+$/.test(ref)) throw new Error('This post cannot be commented on from Orbit.');
      return (await meta('Instagram', key(i), `${host}/${ref}/comments`, json({ message: text }))).id;
    },
    async state(i, ref) {
      const items = new Map<string, Liked>();
      if (!/^\d+$/.test(ref)) return { items };
      const j = await meta('Instagram', key(i), `${host}/${ref}?fields=like_count,comments.limit(50){id,like_count,replies.limit(50){id,like_count}}`);
      for (const c of j.comments?.data || []) for (const x of [c, ...(c.replies?.data || [])]) items.set(x.id, { likes: x.like_count });
      return { post: { likes: j.like_count }, items };
    },
    async post(i, ref) {
      if (!/^\d+$/.test(ref)) return undefined;
      const p = await meta('Instagram', key(i), `${host}/${ref}?fields=caption,media_type,media_url,thumbnail_url,permalink,timestamp`);
      return { text: p.caption, picture: p.thumbnail_url || (p.media_type === 'VIDEO' ? undefined : p.media_url), link: p.permalink, at: p.timestamp };
    },
    async metrics(i, ids) {
      const out = new Map<string, any>();
      for (const id of ids.filter((x) => /^\d+$/.test(x))) {
        const p = await meta('Instagram', key(i), `${host}/${id}?fields=like_count,comments_count`).catch(() => null);
        if (p) out.set(id, { likes: p.like_count, replies: p.comments_count });
      }
      return out;
    },
  };
};

// Threads makes an answer in two steps, and the first can take a moment
async function say(i: Account, to: string, text: string): Promise<string | undefined> {
  if (text.length > 500) throw new Error('Threads takes at most 500 characters');
  const { id } = await meta('Threads', i.token, `${THREADS}/me/threads`, json({ media_type: 'TEXT', text, reply_to_id: to }));
  for (let n = 0; n < 8; n++) {
    const s = await meta('Threads', i.token, `${THREADS}/${id}?fields=status,error_message`);
    if (s.status === 'FINISHED') break;
    if (s.status === 'ERROR' || s.status === 'EXPIRED') throw new Error(`Threads said: ${s.error_message || 'the reply was refused'}`);
    await new Promise((r) => setTimeout(r, 1500));
  }
  return (await meta('Threads', i.token, `${THREADS}/me/threads_publish`, json({ creation_id: id }))).id;
}

const threads: InboxNetwork = {
  async pull(i) {
    const posts = (await meta('Threads', i.token, `${THREADS}/me/threads?limit=25&fields=id,permalink,has_replies,timestamp`)).data || [];
    const items: InboxItem[] = [];
    try {
      // the newest ten posts that have replies
      for (const p of posts.filter((x: any) => x.has_replies).slice(0, 10)) {
        const j = await meta('Threads', i.token, `${THREADS}/${p.id}/conversation?limit=50&reverse=true&fields=id,text,username,permalink,timestamp,media_type,is_reply_owned_by_me,replied_to`);
        const up = new Map<string, string>((j.data || []).map((r: any) => [r.id, r.replied_to?.id]));
        // from an answer up to the first reply under the post
        const first = (id: string) => { for (let n = 0, to = up.get(id); n < 50 && to && to !== p.id && up.has(to); n++) { id = to; to = up.get(id); } return id; };
        for (const r of j.data || []) {
          const mine = !!r.is_reply_owned_by_me || (!!i.profile && r.username === i.profile);
          items.push({ kind: 'comment', mine, threadRef: first(r.id), externalId: r.id, author: r.username || 'Someone on Threads', handle: r.username, text: r.text || '[picture]', link: r.permalink || p.permalink, postRef: p.id, happenedAt: new Date(r.timestamp) });
        }
      }
    } catch (e) { if (e instanceof NotAllowed) return { items, note: 'Threads replies are not allowed yet. Reconnect the account and allow them.' }; throw e; }
    return { items };
  },
  reply: (i, item, _meta, text) => say(i, item.externalId, text),
  comment: (i, ref, text) => say(i, ref, text),
  async post(i, ref) {
    if (!/^\d+$/.test(ref)) return undefined;
    const p = await meta('Threads', i.token, `${THREADS}/${ref}?fields=text,media_type,media_url,thumbnail_url,permalink,timestamp`);
    return { text: p.text, picture: p.thumbnail_url || (p.media_type === 'VIDEO' ? undefined : p.media_url), link: p.permalink, at: p.timestamp };
  },
  async metrics(i, ids) {
    const out = new Map<string, any>();
    for (const id of ids.filter((x) => /^\d+$/.test(x))) {
      const j = await meta('Threads', i.token, `${THREADS}/${id}/insights?metric=views,likes,replies,reposts,quotes`).catch(() => null);
      const v = (n: string) => j?.data?.find((x: any) => x.name === n)?.values?.[0]?.value;
      if (j) out.set(id, { likes: v('likes'), replies: v('replies'), reposts: v('reposts'), quotes: v('quotes'), views: v('views') });
    }
    return out;
  },
};

// ---- blogs and communities ----
export const wpSite = (i: Pick<Account, 'internalId'>) => {
  const site = i.internalId.replace(/^wpcom-/, '');
  if (!Number(site)) throw new Error('This WordPress.com sign-in has no site. Disconnect it, sign in again and choose a site.');
  return `https://public-api.wordpress.com/rest/v1.1/sites/${encodeURIComponent(site)}`;
};
const wordpressCom: InboxNetwork = {
  async pull(i) {
    const j = await call('WordPress.com', `${wpSite(i)}/comments/?number=50&type=comment&status=approved,unapproved`, { headers: { Authorization: `Bearer ${i.token}` } });
    // the owner's own comments need no answer
    return { items: (j.comments || []).filter((c: any) => c.author?.site_ID !== Number(i.internalId.replace(/^wpcom-/, ''))).map((c: any) => ({
      kind: 'comment', externalId: String(c.ID), author: plain(c.author?.name) || 'A visitor', avatar: c.author?.avatar_URL, text: plain(c.content), link: c.URL, postRef: c.post?.ID ? String(c.post.ID) : undefined, happenedAt: new Date(c.date),
    })) };
  },
  async reply(i, item, _meta, text) {
    const c = await call('WordPress.com', `${wpSite(i)}/comments/${encodeURIComponent(item.externalId)}/replies/new`, { ...json({ content: text }), headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${i.token}` } });
    return c.ID ? String(c.ID) : undefined;
  },
};

export const github = async (i: Pick<Account, 'token'>, query: string, variables: any) => {
  const cut = i.token.indexOf('|');
  const [owner, name] = i.token.slice(0, cut).split('/');
  const j = await call('GitHub', 'https://api.github.com/graphql', { method: 'POST', headers: { Authorization: `Bearer ${i.token.slice(cut + 1)}`, 'Content-Type': 'application/json', 'User-Agent': 'orbit-inbox' }, body: JSON.stringify({ query, variables: { owner, name, ...variables } }) });
  if (j.errors?.length) throw new Error(`GitHub said: ${String(j.errors[0].message).slice(0, 150)}`);
  return j.data;
};
const githubDiscussions: InboxNetwork = {
  async pull(i) {
    const who = 'id url bodyText createdAt author{login avatarUrl}';
    const d = await github(i, `query($owner:String!,$name:String!){repository(owner:$owner,name:$name){discussions(first:20,orderBy:{field:UPDATED_AT,direction:DESC}){nodes{${who} title comments(last:30){nodes{${who} replies(last:20){nodes{${who}}}}}}}}}`, {});
    const items: InboxItem[] = [];
    const add = (x: any, discussion: string, top: string | undefined, text: string) => {
      if (!x.author || x.author.login === i.profile) return;
      items.push({ kind: 'comment', externalId: x.id, author: x.author.login, handle: x.author.login, avatar: x.author.avatarUrl, text, link: x.url, postRef: discussion, meta: { discussion, top }, happenedAt: new Date(x.createdAt) });
    };
    for (const p of d?.repository?.discussions?.nodes || []) {
      add(p, p.id, undefined, `${p.title}\n\n${p.bodyText || ''}`.trim());
      for (const c of p.comments?.nodes || []) { add(c, p.id, c.id, c.bodyText); for (const r of c.replies?.nodes || []) add(r, p.id, c.id, r.bodyText); }
    }
    return { items };
  },
  async reply(i, _item, m, text) {
    const d = await github(i, 'mutation($discussion:ID!,$body:String!,$top:ID){addDiscussionComment(input:{discussionId:$discussion,body:$body,replyToId:$top}){comment{id}}}', { discussion: m.discussion, body: text, top: m.top || null });
    return d?.addDiscussionComment?.comment?.id;
  },
};

const devto: InboxNetwork = {
  async pull(i) {
    const headers = { 'api-key': i.token, 'User-Agent': 'orbit-inbox' };
    const mine = await call('DEV', 'https://dev.to/api/articles/me/published?per_page=30', { headers });
    const items: InboxItem[] = [];
    for (const a of (mine || []).filter((x: any) => x.comments_count > 0).slice(0, 10)) {
      const walk = (list: any[]) => { for (const c of list || []) {
        if (c.user?.username && c.user.username !== i.profile) items.push({ kind: 'comment', externalId: String(c.id_code), author: c.user.name || c.user.username, handle: c.user.username, avatar: c.user.profile_image_90, text: plain(c.body_html), link: `https://dev.to/${c.user.username}/comment/${c.id_code}`, postRef: String(a.id), meta: { readonly: true }, happenedAt: new Date(c.created_at) });
        walk(c.children);
      } };
      walk(await call('DEV', `https://dev.to/api/comments?a_id=${a.id}`, { headers }));
    }
    return { items };
  },
};

const blogger: InboxNetwork = {
  async pull(i) {
    const head = { headers: { Authorization: `Bearer ${i.token}` } }, api = `https://www.googleapis.com/blogger/v3/blogs/${encodeURIComponent(i.internalId)}`;
    const [c, p] = await Promise.all([call('Blogger', `${api}/comments?maxResults=50&fetchBodies=true`, head), call('Blogger', `${api}/posts?maxResults=50&fetchBodies=false&fields=items(id,url,author(id))`, head)]);
    const posts = new Map<string, any>((p.items || []).map((x: any) => [x.id, x]));
    return { items: (c.items || []).filter((x: any) => !x.author?.id || x.author.id !== posts.get(x.post?.id)?.author?.id).map((x: any) => ({
      kind: 'comment', externalId: x.id, author: x.author?.displayName || 'A reader', text: plain(x.content), link: posts.get(x.post?.id)?.url, postRef: x.post?.id, meta: { readonly: true }, happenedAt: new Date(x.published),
    })) };
  },
};

const mixcloud: InboxNetwork = {
  async pull(i) {
    const api = 'https://api.mixcloud.com', me = i.profile || i.internalId;
    const shows = (await call('Mixcloud', `${api}/${encodeURIComponent(me)}/cloudcasts/?limit=20`)).data || [];
    const items: InboxItem[] = [];
    for (const s of shows.filter((x: any) => x.comment_count > 0).slice(0, 10)) {
      for (const c of (await call('Mixcloud', `${api}${s.key}comments/?limit=50`)).data || []) {
        if (c.user?.username === me) continue;
        items.push({ kind: 'comment', externalId: c.key || `${s.key}${c.submit_date}`, author: c.user?.name || c.user?.username, handle: c.user?.username, avatar: c.user?.pictures?.medium, text: plain(c.comment), link: s.url, postRef: s.key, meta: { readonly: true }, happenedAt: new Date(c.submit_date) });
      }
    }
    return { items };
  },
};

export const INBOX_NETWORKS: Record<string, InboxNetwork> = {
  facebook, instagram: insta(GRAPH), 'instagram-standalone': insta('https://graph.instagram.com/v25.0'), threads,
  'wordpress-com': wordpressCom, 'github-discussions': githubDiscussions, devto, blogger, mixcloud,
};

export const pullNetwork = async (i: Account): Promise<Pulled> => {
  const r = await INBOX_NETWORKS[i.providerIdentifier].pull(i);
  return { ...r, items: r.items.filter((x) => x.externalId && !Number.isNaN(x.happenedAt.getTime()) && recent(x.happenedAt)) };
};
