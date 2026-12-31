// How the inbox reads and answers each network that has a plain web API. Bluesky, Mastodon, YouTube, X and WhatsApp are in
// inbox.service.ts. Nothing here stores anything: `pull` returns what people wrote, `reply` sends one answer.
export const GRAPH = 'https://graph.facebook.com/v25.0';
export const THREADS = 'https://graph.threads.net/v1.0';
// the first time, and after a pause, nothing older than this is brought in
const DAYS = 30;

export type InboxItem = { kind: string; externalId: string; author?: string; handle?: string; avatar?: string; text?: string; link?: string; postRef?: string; threadRef?: string; meta?: any; happenedAt: Date };
type Account = { token: string; internalId: string; profile?: string | null; providerIdentifier: string };
type Stored = { kind: string; externalId: string; handle?: string | null; threadRef?: string | null; postRef?: string | null };
type Pulled = { items: InboxItem[]; note?: string };
export type InboxNetwork = {
  pull(i: Account): Promise<Pulled>;
  // left out where the network has no way to answer through its API: those items say so
  reply?(i: Account, item: Stored, meta: any, text: string): Promise<void>;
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
export async function meta(name: string, token: string, url: string, init: RequestInit = {}): Promise<any> {
  let r: Response;
  try {
    r = await fetch(url, { ...init, headers: { ...(init.headers || {}), Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(30000) });
  } catch { throw new Error(`${name} did not answer`); }
  const j: any = await r.json().catch(() => ({}));
  const e = j?.error;
  if (!e && r.ok) return j;
  if (e?.code === 190) throw new Error(`${name} no longer accepts this sign-in. Reconnect the account.`);
  if (e?.error_subcode === 2018278 || e?.error_subcode === 2534022) throw new Error(`${name} lets a business answer only within 24 hours of the person's last message. Answer this one in the ${name} app.`);
  if ([4, 17, 32, 341, 613].includes(e?.code) || (e?.code >= 80000 && e?.code < 80010) || r.status === 429) throw new Error(`${name} asked us to slow down. It will be read again later.`);
  if (e?.code === 10 || e?.code === 3 || (e?.code >= 200 && e?.code < 300)) throw new NotAllowed(String(e.message || ''));
  throw new Error(`${name} said: ${String(e?.error_user_msg || e?.message || r.status).slice(0, 180)}`);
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

const facebook: InboxNetwork = {
  pull: (i) => both('Facebook',
    async () => {
      const j = await meta('Facebook', i.token, `${GRAPH}/${i.internalId}/feed?limit=25&fields=id,permalink_url,comments.filter(stream).order(reverse_chronological).limit(50){id,message,created_time,permalink_url,from,parent,attachment}`);
      return (j.data || []).flatMap((p: any) => (p.comments?.data || []).filter((c: any) => c.from?.id !== i.internalId).map((c: any) => ({
        kind: 'comment', externalId: c.id, author: c.from?.name || 'Someone on Facebook', text: c.message || (c.attachment ? '[picture]' : ''), link: c.permalink_url || p.permalink_url, postRef: p.id, happenedAt: new Date(c.created_time),
      })));
    },
    async () => {
      const j = await meta('Facebook', i.token, `${GRAPH}/${i.internalId}/conversations?platform=messenger&limit=20&fields=id,link,messages.limit(10){id,created_time,message,from,attachments,sticker}`);
      return (j.data || []).flatMap((c: any) => (c.messages?.data || []).filter((m: any) => m.from?.id && m.from.id !== i.internalId).map((m: any) => ({
        kind: 'dm', externalId: m.id, author: m.from.name || 'Someone on Messenger', text: seen(m), link: c.link ? `https://www.facebook.com${c.link}` : undefined, threadRef: m.from.id, happenedAt: new Date(m.created_time),
      })));
    }, 'Messenger messages'),
  async reply(i, item, _meta, text) {
    if (item.kind === 'dm') await meta('Facebook', i.token, `${GRAPH}/me/messages`, json({ recipient: { id: item.threadRef }, messaging_type: 'RESPONSE', message: { text } }));
    else await meta('Facebook', i.token, `${GRAPH}/${item.externalId}/comments`, json({ message: text }));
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
        const one = (p: any, c: any, top: string) => ({ kind: 'comment', externalId: c.id, author: c.username || c.from?.username || 'Someone on Instagram', handle: c.username || c.from?.username, text: c.text, link: p.permalink, postRef: p.id, meta: { top }, happenedAt: new Date(c.timestamp) });
        return (j.data || []).flatMap((p: any) => (p.comments?.data || []).flatMap((c: any) => [c, ...(c.replies?.data || [])].filter((x: any) => !mine(i, x.from) && !mine(i, x)).map((x: any) => one(p, x, c.id))));
      },
      async () => {
        const j = await meta('Instagram', key(i), `${host}/me/conversations?platform=instagram&limit=20&fields=id,messages.limit(10){id,created_time,message,from,attachments,story,shares}`);
        return (j.data || []).flatMap((c: any) => (c.messages?.data || []).filter((m: any) => m.from?.id && !mine(i, m.from)).map((m: any) => ({
          kind: 'dm', externalId: m.id, author: m.from.username || m.from.name || 'Someone on Instagram', handle: m.from.username, text: seen(m), threadRef: m.from.id, happenedAt: new Date(m.created_time),
        })));
      }, 'Direct messages'),
    async reply(i, item, m, text) {
      if (item.kind === 'dm') return void (await meta('Instagram', key(i), `${host}/me/messages`, json({ recipient: { id: item.threadRef }, messaging_type: 'RESPONSE', message: { text } })));
      // Instagram keeps one level of replies: an answer to a reply goes under the first comment and names the person
      const to = m.top && m.top !== item.externalId && item.handle && !text.includes('@' + item.handle) ? `@${item.handle} ${text}` : text;
      await meta('Instagram', key(i), `${host}/${m.top || item.externalId}/replies`, json({ message: to }));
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

const threads: InboxNetwork = {
  async pull(i) {
    const posts = (await meta('Threads', i.token, `${THREADS}/me/threads?limit=25&fields=id,permalink,has_replies,timestamp`)).data || [];
    const items: InboxItem[] = [];
    try {
      // the newest ten posts that have replies
      for (const p of posts.filter((x: any) => x.has_replies).slice(0, 10)) {
        const j = await meta('Threads', i.token, `${THREADS}/${p.id}/conversation?limit=50&reverse=true&fields=id,text,username,permalink,timestamp,media_type,is_reply_owned_by_me`);
        for (const r of j.data || []) {
          if (r.is_reply_owned_by_me || (i.profile && r.username === i.profile)) continue;
          items.push({ kind: 'comment', externalId: r.id, author: r.username || 'Someone on Threads', handle: r.username, text: r.text || '[picture]', link: r.permalink || p.permalink, postRef: p.id, happenedAt: new Date(r.timestamp) });
        }
      }
    } catch (e) { if (e instanceof NotAllowed) return { items, note: 'Threads replies are not allowed yet. Reconnect the account and allow them.' }; throw e; }
    return { items };
  },
  async reply(i, item, _meta, text) {
    if (text.length > 500) throw new Error('Threads takes at most 500 characters');
    const { id } = await meta('Threads', i.token, `${THREADS}/me/threads`, json({ media_type: 'TEXT', text, reply_to_id: item.externalId }));
    for (let n = 0; n < 8; n++) {
      const s = await meta('Threads', i.token, `${THREADS}/${id}?fields=status,error_message`);
      if (s.status === 'FINISHED') break;
      if (s.status === 'ERROR' || s.status === 'EXPIRED') throw new Error(`Threads said: ${s.error_message || 'the reply was refused'}`);
      await new Promise((r) => setTimeout(r, 1500));
    }
    await meta('Threads', i.token, `${THREADS}/me/threads_publish`, json({ creation_id: id }));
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
    await call('WordPress.com', `${wpSite(i)}/comments/${encodeURIComponent(item.externalId)}/replies/new`, { ...json({ content: text }), headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${i.token}` } });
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
    await github(i, 'mutation($discussion:ID!,$body:String!,$top:ID){addDiscussionComment(input:{discussionId:$discussion,body:$body,replyToId:$top}){comment{id}}}', { discussion: m.discussion, body: text, top: m.top || null });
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
