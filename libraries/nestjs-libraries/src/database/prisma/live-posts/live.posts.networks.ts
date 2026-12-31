// What is on a connected account right now, read from the network itself: also the posts that were not made in Orbit.
// Nothing here stores anything. Editing and deleting are only on Facebook for now; every other network is read only here.
// Left out: networks that do not let an app read a member's own posts with the permissions Orbit has (Telegram, Slack, Discord,
// Webex, Twitch, Kick, Whop, LinkedIn profiles) and X, which charges for every post it returns.
import { GRAPH, THREADS, call, github, json, meta, plain, wpSite } from '@gitroom/nestjs-libraries/database/prisma/inbox/inbox.networks';

import { getSsrfSafeFetch } from '@gitroom/nestjs-libraries/dtos/webhooks/ssrf.safe.dispatcher';

export type LiveMedia = { type: 'picture' | 'video'; src: string; poster?: string };
export type LivePost = { id: string; /** articles, videos and pins have one */ title?: string; text: string; /** what Facebook writes itself, such as "updated their cover photo" */ story?: string; media: LiveMedia[]; link?: string; at: string; counts: Record<string, number>; canEdit: boolean; canDelete: boolean };
export type LivePage = { posts: LivePost[]; next?: string; followers?: number };
type Account = { token: string; internalId: string; profile?: string | null; providerIdentifier?: string; base?: string };
type Network = {
  list(i: Account, after?: string): Promise<LivePage>;
  edit?(i: Account, id: string, text: string): Promise<void>;
  remove?(i: Account, id: string): Promise<void>;
};

const PAGE = 12;
const more = (after?: string) => (after ? `&after=${encodeURIComponent(after)}` : '');
const next = (j: any) => (j.paging?.next ? j.paging?.cursors?.after : undefined);
const counts = (o: Record<string, any>) => Object.fromEntries(Object.entries(o).filter(([, v]) => typeof v === 'number')) as Record<string, number>;
const values = (j: any) => Object.fromEntries((j?.data || []).map((x: any) => [x.name, x.total_value?.value ?? x.values?.[0]?.value]));
// the number of followers is a nicety: without it the posts still show
const quiet = <T>(p: Promise<T>) => p.catch(() => undefined);

// A Page's posts have the id of the Page in front, so nothing else can be reached with this account's key
const onPage = (i: Account, id: string) => {
  if (!/^\d+_\d+$/.test(id) || !id.startsWith(`${i.internalId}_`)) throw new Error('This post is not on this Page.');
  return id;
};

const facebook: Network = {
  async list(i, after) {
    const part = 'media_type,media{image,source}';
    const [j, page] = await Promise.all([
      meta('Facebook', i.token, `${GRAPH}/${i.internalId}/feed?limit=${PAGE}${more(after)}&fields=id,message,story,created_time,permalink_url,full_picture,from,application{id},shares,reactions.summary(total_count).limit(0),comments.summary(total_count).limit(0),attachments{${part},subattachments{${part}}}`),
      after ? undefined : quiet(meta('Facebook', i.token, `${GRAPH}/${i.internalId}?fields=followers_count`)),
    ]);
    // the feed of a Page also has what visitors wrote on it
    const own = (j.data || []).filter((p: any) => !p.from?.id || p.from.id === i.internalId);
    return {
      next: next(j), followers: page?.followers_count,
      posts: own.map((p: any) => {
        const media: LiveMedia[] = (p.attachments?.data || []).flatMap((a: any) => (a.subattachments?.data?.length ? a.subattachments.data : [a])).flatMap((a: any) => {
          const image = a.media?.image?.src;
          if (/video/.test(a.media_type || '') && a.media?.source) return [{ type: 'video' as const, src: a.media.source, poster: image }];
          return image ? [{ type: 'picture' as const, src: image }] : [];
        });
        return {
          id: p.id, text: p.message || '', story: p.story || undefined, link: p.permalink_url, at: p.created_time,
          media: media.length ? media : p.full_picture ? [{ type: 'picture' as const, src: p.full_picture }] : [],
          counts: counts({ likes: p.reactions?.summary?.total_count, comments: p.comments?.summary?.total_count, shares: p.shares?.count ?? 0 }),
          // Facebook lets an app change only the posts that were made with it
          canEdit: !!p.application?.id && String(p.application.id) === process.env.FACEBOOK_APP_ID, canDelete: true,
        };
      }),
    };
  },
  async edit(i, id, text) { await meta('Facebook', i.token, `${GRAPH}/${onPage(i, id)}`, json({ message: text })); },
  async remove(i, id) { await meta('Facebook', i.token, `${GRAPH}/${onPage(i, id)}`, { method: 'DELETE' }); },
};

// Instagram and Threads describe a picture, a video and an album the same way.
// Either address can be missing, for example on a video with licensed music.
const media = (p: any): LiveMedia[] => (p.children?.data?.length ? p.children.data : [p]).flatMap((m: any) => {
  if (m.media_type === 'VIDEO') return m.media_url ? [{ type: 'video' as const, src: m.media_url, poster: m.thumbnail_url }] : m.thumbnail_url ? [{ type: 'picture' as const, src: m.thumbnail_url }] : [];
  return m.media_type !== 'AUDIO' && m.media_url ? [{ type: 'picture' as const, src: m.media_url }] : [];
});
const PARTS = 'media_type,media_url,thumbnail_url';

// Accounts that belong to a Facebook Page keep the Page's key first and the person's key after "___"
const instagram = (host: string): Network => ({
  async list(i, after) {
    const key = i.token.split('___')[0];
    const [j, me] = await Promise.all([
      meta('Instagram', key, `${host}/${i.internalId}/media?limit=${PAGE}${more(after)}&fields=id,caption,permalink,timestamp,like_count,comments_count,${PARTS},children{${PARTS}}`),
      after ? undefined : quiet(meta('Instagram', key, `${host}/${i.internalId}?fields=followers_count`)),
    ]);
    const seen = await Promise.all((j.data || []).map((p: any) => quiet(meta('Instagram', key, `${host}/${p.id}/insights?metric=views,reach,saved,shares`))));
    return {
      next: next(j), followers: me?.followers_count,
      posts: (j.data || []).map((p: any, n: number) => {
        const v = values(seen[n]);
        return { id: p.id, text: p.caption || '', media: media(p), link: p.permalink, at: p.timestamp, canEdit: false, canDelete: false, counts: counts({ views: v.views, reach: v.reach, likes: p.like_count, comments: p.comments_count, shares: v.shares, saves: v.saved }) };
      }),
    };
  },
});

const threads: Network = {
  async list(i, after) {
    const [j, me] = await Promise.all([
      meta('Threads', i.token, `${THREADS}/me/threads?limit=${PAGE}${more(after)}&fields=id,text,permalink,timestamp,${PARTS},children{${PARTS}}`),
      after ? undefined : quiet(meta('Threads', i.token, `${THREADS}/me/threads_insights?metric=followers_count`)),
    ]);
    // a repost is someone else's post
    const own = (j.data || []).filter((p: any) => p.media_type !== 'REPOST_FACADE');
    const seen = await Promise.all(own.map((p: any) => quiet(meta('Threads', i.token, `${THREADS}/${p.id}/insights?metric=views,likes,replies,reposts,quotes`))));
    return {
      next: next(j), followers: values(me).followers_count,
      posts: own.map((p: any, n: number) => {
        const v = values(seen[n]);
        return { id: p.id, text: p.text || '', media: media(p), link: p.permalink, at: p.timestamp, canEdit: false, canDelete: false, counts: counts({ views: v.views, likes: v.likes, replies: v.replies, reposts: v.reposts, quotes: v.quotes }) };
      }),
    };
  },
};

// ---- the other networks: each gives a page of posts and says where the next one starts ----
const bearer = (i: Account): RequestInit => ({ headers: { Authorization: `Bearer ${i.token}` } });
const read = { canEdit: false, canDelete: false };
const picture = (src?: string | null): LiveMedia[] => (src ? [{ type: 'picture', src }] : []);
const num = (v: any) => (v === undefined || v === null || v === '' || Number.isNaN(Number(v)) ? undefined : Number(v));
const cut = (t: any, n = 1200) => { const s = plain(t); return s.length > n ? `${s.slice(0, n).trimEnd()}…` : s; };
const firstPicture = (html: any): string | undefined => String(html || '').match(/<img[^>]+src="(https:[^"]+)"/i)?.[1]?.replace(/&amp;/g, '&');
// for servers whose address comes from the member: never one inside our own network
const outside = (name: string, url: string, init?: RequestInit) => call(name, url, init, getSsrfSafeFetch() as typeof fetch);
const pageNo = (after?: string) => Math.max(0, Math.min(1000, Number(after) || 0));

const youtube: Network = {
  async list(i, after) {
    const api = 'https://www.googleapis.com/youtube/v3';
    // every channel keeps its uploads in a playlist with the channel's own id, UC written as UU
    const [page, me] = await Promise.all([
      call('YouTube', `${api}/playlistItems?part=contentDetails&maxResults=${PAGE}&playlistId=${encodeURIComponent(i.internalId.replace(/^UC/, 'UU'))}${after ? `&pageToken=${encodeURIComponent(after)}` : ''}`, bearer(i)).catch((e) => { if (/cannot be found|not found/i.test(e.message)) return {}; throw e; }), // a channel without a video has no such playlist
      after ? undefined : quiet(call('YouTube', `${api}/channels?part=statistics&id=${encodeURIComponent(i.internalId)}`, bearer(i))),
    ]);
    const ids = (page.items || []).map((x: any) => x.contentDetails?.videoId).filter(Boolean);
    const v = ids.length ? (await call('YouTube', `${api}/videos?part=snippet,statistics&id=${ids.join(',')}`, bearer(i))).items || [] : [];
    const still = (t: any) => (t?.maxres || t?.standard || t?.high || t?.medium)?.url;
    return {
      next: page.nextPageToken, followers: num(me?.items?.[0]?.statistics?.subscriberCount),
      posts: v.map((x: any) => ({ id: x.id, title: x.snippet.title, text: x.snippet.description || '', media: picture(still(x.snippet.thumbnails)), link: `https://www.youtube.com/watch?v=${x.id}`, at: x.snippet.publishedAt, counts: counts({ views: num(x.statistics?.viewCount), likes: num(x.statistics?.likeCount), comments: num(x.statistics?.commentCount) }), ...read })),
    };
  },
};

const bluesky: Network = {
  async list(i, after) {
    const api = 'https://public.api.bsky.app/xrpc', who = encodeURIComponent(i.internalId);
    const [j, me] = await Promise.all([
      call('Bluesky', `${api}/app.bsky.feed.getAuthorFeed?actor=${who}&limit=${PAGE}&filter=posts_no_replies${after ? `&cursor=${encodeURIComponent(after)}` : ''}`),
      after ? undefined : quiet(call('Bluesky', `${api}/app.bsky.actor.getProfile?actor=${who}`)),
    ]);
    return {
      next: j.cursor, followers: me?.followersCount,
      // a repost is someone else's post
      posts: (j.feed || []).filter((f: any) => !f.reason && f.post?.author?.did === i.internalId).map(({ post: p }: any) => {
        const e = p.embed?.media || p.embed;
        return { id: p.uri, text: p.record?.text || '', media: e?.images?.length ? e.images.map((m: any) => ({ type: 'picture' as const, src: m.fullsize })) : picture(e?.thumbnail || e?.external?.thumb), link: `https://bsky.app/profile/${p.author.handle}/post/${p.uri.split('/').pop()}`, at: p.record?.createdAt || p.indexedAt, counts: counts({ likes: p.likeCount, replies: p.replyCount, reposts: p.repostCount, quotes: p.quoteCount }), ...read };
      }),
    };
  },
};

const mastodon: Network = {
  async list(i, after) {
    const api = `${i.base}/api/v1/accounts`;
    const me = await outside('Mastodon', `${api}/verify_credentials`, bearer(i));
    const j = await outside('Mastodon', `${api}/${encodeURIComponent(me.id)}/statuses?limit=${PAGE}&exclude_replies=true&exclude_reblogs=true${after ? `&max_id=${encodeURIComponent(after)}` : ''}`, bearer(i));
    return {
      next: j.length === PAGE ? j[j.length - 1].id : undefined, followers: me.followers_count,
      posts: j.map((p: any) => ({ id: p.id, text: plain(p.content), media: (p.media_attachments || []).flatMap((m: any): LiveMedia[] => (/video|gifv/.test(m.type) ? [{ type: 'video', src: m.url, poster: m.preview_url || undefined }] : m.type === 'image' ? picture(m.url) : [])), link: p.url, at: p.created_at, counts: counts({ likes: p.favourites_count, replies: p.replies_count, reposts: p.reblogs_count }), ...read })),
    };
  },
};

const pinterest: Network = {
  async list(i, after) {
    const [j, me] = await Promise.all([
      call('Pinterest', `https://api.pinterest.com/v5/pins?page_size=${PAGE}${after ? `&bookmark=${encodeURIComponent(after)}` : ''}`, bearer(i)),
      after ? undefined : quiet(call('Pinterest', 'https://api.pinterest.com/v5/user_account', bearer(i))),
    ]);
    const best = (m: any) => m?.images?.['1200x']?.url || m?.images?.['600x']?.url || m?.images?.originals?.url || m?.cover_image_url;
    return { next: j.bookmark || undefined, followers: me?.follower_count, posts: (j.items || []).map((p: any) => ({ id: p.id, title: p.title || undefined, text: p.description || '', media: picture(best(p.media)), link: `https://www.pinterest.com/pin/${p.id}/`, at: p.created_at, counts: {}, ...read })) };
  },
};

const tumblr: Network = {
  async list(i, after) {
    const from = pageNo(after) * PAGE;
    const j = (await call('Tumblr', `https://api.tumblr.com/v2/blog/${encodeURIComponent(i.internalId)}/posts?limit=${PAGE}&offset=${from}&api_key=${encodeURIComponent(process.env.TUMBLR_CLIENT_ID || '')}`)).response || {};
    return {
      next: from + PAGE < (j.total_posts || 0) ? String(pageNo(after) + 1) : undefined,
      posts: (j.posts || []).map((p: any) => ({ id: p.id_string, title: p.title || undefined, text: cut(p.body || p.caption || p.text || p.summary), media: p.photos?.length ? p.photos.map((x: any) => ({ type: 'picture' as const, src: x.original_size.url })) : picture(firstPicture(p.body || p.caption) || p.thumbnail_url), link: p.post_url, at: new Date(p.timestamp * 1000).toISOString(), counts: counts({ notes: p.note_count }), ...read })),
    };
  },
};

const devto: Network = {
  async list(i, after) {
    const n = pageNo(after) + 1;
    const j = await call('DEV', `https://dev.to/api/articles/me/published?per_page=${PAGE}&page=${n}`, { headers: { 'api-key': i.token, 'User-Agent': 'orbit' } });
    return { next: j.length === PAGE ? String(n) : undefined, posts: j.map((a: any) => ({ id: String(a.id), title: a.title, text: a.description || '', media: picture(a.cover_image), link: a.url, at: a.published_at, counts: counts({ views: a.page_views_count, likes: a.public_reactions_count, comments: a.comments_count }), ...read })) };
  },
};

const blogger: Network = {
  async list(i, after) {
    const j = await call('Blogger', `https://www.googleapis.com/blogger/v3/blogs/${encodeURIComponent(i.internalId)}/posts?maxResults=${PAGE}&fetchBodies=true&fetchImages=true&status=live${after ? `&pageToken=${encodeURIComponent(after)}` : ''}`, bearer(i));
    return { next: j.nextPageToken, posts: (j.items || []).map((p: any) => ({ id: p.id, title: p.title || undefined, text: cut(p.content), media: picture(p.images?.[0]?.url || firstPicture(p.content)), link: p.url, at: p.published, counts: counts({ comments: num(p.replies?.totalItems) }), ...read })) };
  },
};

const wordpressCom: Network = {
  async list(i, after) {
    const n = pageNo(after) + 1;
    const j = await call('WordPress.com', `${wpSite(i)}/posts/?number=${PAGE}&page=${n}&status=publish`, bearer(i));
    return { next: n * PAGE < (j.found || 0) ? String(n) : undefined, posts: (j.posts || []).map((p: any) => ({ id: String(p.ID), title: plain(p.title) || undefined, text: cut(p.excerpt || p.content), media: picture(p.featured_image || firstPicture(p.content)), link: p.URL, at: p.date, counts: counts({ likes: p.like_count, comments: p.discussion?.comment_count }), ...read })) };
  },
};

// a WordPress site of the member's own: the key holds its address, name and application password
const wordpress: Network = {
  async list(i, after) {
    const key = JSON.parse(Buffer.from(i.token, 'base64').toString()) as { domain: string; username: string; password: string };
    const n = pageNo(after) + 1, head = { headers: { Authorization: `Basic ${Buffer.from(`${key.username}:${key.password}`).toString('base64')}` } };
    const j = await outside('WordPress', `${key.domain.replace(/\/+$/, '')}/wp-json/wp/v2/posts?per_page=${PAGE}&page=${n}&_embed=wp:featuredmedia`, head).catch((e) => { if (n > 1 && /page number/i.test(e.message)) return []; throw e; });
    if (!Array.isArray(j)) throw new Error('This WordPress site did not give a list of its posts.');
    return { next: j.length === PAGE ? String(n) : undefined, posts: j.map((p: any) => ({ id: String(p.id), title: plain(p.title?.rendered) || undefined, text: cut(p.excerpt?.rendered || p.content?.rendered), media: picture(p._embedded?.['wp:featuredmedia']?.[0]?.source_url || firstPicture(p.content?.rendered)), link: p.link, at: `${p.date_gmt}Z`, counts: {}, ...read })) };
  },
};

const mixcloud: Network = {
  async list(i, after) {
    const api = 'https://api.mixcloud.com', me = encodeURIComponent(i.profile || i.internalId), n = pageNo(after);
    const [j, who] = await Promise.all([call('Mixcloud', `${api}/${me}/cloudcasts/?limit=${PAGE}&offset=${n * PAGE}`), after ? undefined : quiet(call('Mixcloud', `${api}/${me}/`))]);
    return { next: j.paging?.next ? String(n + 1) : undefined, followers: who?.follower_count, posts: (j.data || []).map((p: any) => ({ id: p.key, title: p.name, text: '', media: picture(p.pictures?.extra_large || p.pictures?.large), link: p.url, at: p.created_time, counts: counts({ plays: p.play_count, likes: p.favorite_count, comments: p.comment_count, reposts: p.repost_count }), ...read })) };
  },
};

const telegraph: Network = {
  async list(i, after) {
    const from = pageNo(after) * PAGE;
    const j = await call('Telegraph', 'https://api.telegra.ph/getPageList', json({ access_token: i.token, offset: from, limit: PAGE }));
    if (!j.ok) throw new Error('Telegraph did not give the list of pages.');
    // Telegraph gives no date, but the address of a page ends in its month and day
    const day = (path: string) => { const m = path.match(/-(\d\d)-(\d\d)(?:-\d+)?$/), now = new Date(); if (!m) return now.toISOString(); const d = new Date(Date.UTC(now.getUTCFullYear(), Number(m[1]) - 1, Number(m[2]), 12)); if (d.getTime() > now.getTime() + 864e5) d.setUTCFullYear(d.getUTCFullYear() - 1); return new Date(Math.min(d.getTime(), now.getTime())).toISOString(); };
    return { next: from + PAGE < j.result.total_count ? String(pageNo(after) + 1) : undefined, posts: j.result.pages.map((p: any) => ({ id: p.path, title: p.title, text: p.description || '', media: picture(p.image_url && /^https:/.test(p.image_url) ? p.image_url : undefined), link: p.url, at: day(p.path), counts: counts({ views: p.views }), ...read })) };
  },
};

// WhiteWind and Leaflet keep their articles in the member's own Bluesky storage, which anyone may read
const atproto = (name: string, collection: string, link: (did: string, key: string) => string, words: (v: any) => { text: string; at?: string }): Network => ({
  async list(i, after) {
    const did = i.internalId.replace(/^\w+-(?=did:)/, '');
    const doc = await outside(name, did.startsWith('did:web:') ? `https://${encodeURIComponent(did.slice(8))}/.well-known/did.json` : `https://plc.directory/${encodeURIComponent(did)}`);
    const home = (doc.service || []).find((s: any) => s.type === 'AtprotoPersonalDataServer')?.serviceEndpoint;
    if (!/^https:\/\/[a-z0-9.-]+$/i.test(home || '')) throw new Error(`${name}: the storage of this account could not be found.`);
    const j = await outside(name, `${home}/xrpc/com.atproto.repo.listRecords?repo=${encodeURIComponent(did)}&collection=${collection}&limit=${PAGE}${after ? `&cursor=${encodeURIComponent(after)}` : ''}`);
    return { next: (j.records || []).length === PAGE ? j.cursor : undefined, posts: (j.records || []).filter((r: any) => !r.value.visibility || r.value.visibility === 'public').map((r: any) => { const w = words(r.value), key = r.uri.split('/').pop(); return { id: r.uri, title: r.value.title || undefined, text: w.text, media: [] as LiveMedia[], link: link(did, key), at: w.at || new Date().toISOString(), counts: {}, ...read }; }) };
  },
});
const whitewind = atproto('WhiteWind', 'com.whtwnd.blog.entry', (d, k) => `https://whtwnd.com/${d}/${k}`, (v) => {
  // the article is markdown, and many start with their own title again
  const text = String(v.content || '').replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/^#{1,6}\s+/gm, '').replace(/[*_`]{1,3}(?=\S)|(?<=\S)[*_`]{1,3}/g, '').trim();
  return { text: (v.title && text.startsWith(v.title) ? text.slice(v.title.length) : text).trim().slice(0, 1200), at: v.createdAt };
});
const leaflet = atproto('Leaflet', 'pub.leaflet.document', (d, k) => `https://leaflet.pub/p/${d}/${k}`, (v) => ({ text: (v.description || (v.pages || []).flatMap((p: any) => p.blocks || []).map((b: any) => b.block?.plaintext).filter(Boolean).join('\n\n')).slice(0, 1200), at: v.publishedAt }));

const githubDiscussions: Network = {
  async list(i, after) {
    const d = await github(i, `query($owner:String!,$name:String!,$after:String){repository(owner:$owner,name:$name){discussions(first:${PAGE},after:$after,orderBy:{field:CREATED_AT,direction:DESC}){pageInfo{hasNextPage endCursor} nodes{id url title bodyText createdAt upvoteCount author{login} comments{totalCount}}}}}`, { after: after || null });
    const j = d?.repository?.discussions;
    // the discussions other people opened are in the inbox
    return { next: j?.pageInfo?.hasNextPage ? j.pageInfo.endCursor : undefined, posts: (j?.nodes || []).filter((p: any) => !i.profile || p.author?.login === i.profile).map((p: any) => ({ id: p.id, title: p.title, text: (p.bodyText || '').slice(0, 1200), media: [] as LiveMedia[], link: p.url, at: p.createdAt, counts: counts({ votes: p.upvoteCount, comments: p.comments?.totalCount }), ...read })) };
  },
};

const deviantart: Network = {
  async list(i, after) {
    const n = pageNo(after);
    const j = await call('DeviantArt', `https://www.deviantart.com/api/v1/oauth2/gallery/all?limit=${PAGE}&offset=${n * PAGE}&mature_content=true`, bearer(i));
    return { next: j.has_more ? String(n + 1) : undefined, posts: (j.results || []).map((p: any) => ({ id: p.deviationid, title: p.title, text: '', media: picture(p.content?.src || p.preview?.src), link: p.url, at: new Date(Number(p.published_time) * 1000).toISOString(), counts: counts({ likes: p.stats?.favourites, comments: p.stats?.comments }), ...read })) };
  },
};

const dribbble: Network = {
  async list(i, after) {
    const n = pageNo(after) + 1;
    const j = await call('Dribbble', `https://api.dribbble.com/v2/user/shots?per_page=${PAGE}&page=${n}`, bearer(i));
    return { next: j.length === PAGE ? String(n) : undefined, posts: j.map((p: any) => ({ id: String(p.id), title: p.title, text: cut(p.description), media: picture(p.images?.hidpi || p.images?.normal), link: p.html_url, at: p.published_at, counts: {}, ...read })) };
  },
};

const vimeo: Network = {
  async list(i, after) {
    const n = pageNo(after) + 1;
    const j = await call('Vimeo', `https://api.vimeo.com/me/videos?per_page=${PAGE}&page=${n}&fields=uri,name,description,link,created_time,pictures.sizes,stats.plays,metadata.connections.likes.total,metadata.connections.comments.total`, bearer(i));
    return { next: j.paging?.next ? String(n) : undefined, posts: (j.data || []).map((p: any) => ({ id: p.uri, title: p.name, text: p.description || '', media: picture(p.pictures?.sizes?.slice(-1)[0]?.link), link: p.link, at: p.created_time, counts: counts({ plays: p.stats?.plays, likes: p.metadata?.connections?.likes?.total, comments: p.metadata?.connections?.comments?.total }), ...read })) };
  },
};

const paragraph: Network = {
  async list(i, after) {
    const api = 'https://public.api.paragraph.com/api/v1';
    const [me, j] = await Promise.all([call('Paragraph', `${api}/me`, bearer(i)), call('Paragraph', `${api}/posts?limit=${PAGE}${after ? `&cursor=${encodeURIComponent(after)}` : ''}`, bearer(i))]);
    const home = me.customDomain ? `https://${me.customDomain}` : `https://paragraph.com/@${me.slug}`;
    return { next: j.pagination?.hasMore ? j.pagination.cursor : undefined, posts: (j.items || []).filter((p: any) => p.status === 'published' || (!p.status && p.publishedAt)).map((p: any) => ({ id: p.id, title: p.title, text: p.subtitle || '', media: picture(p.imageUrl), link: `${home}/${p.slug}`, at: new Date(Number(p.publishedAt) || p.publishedAt).toISOString(), counts: {}, ...read })) };
  },
};

const business: Network = {
  async list(i, after) {
    if (!/^accounts\/[^/]+\/locations\/[^/]+$/.test(i.internalId)) throw new Error('No business is chosen for this account yet. Disconnect it, sign in again and choose the business.');
    const j = await call('Google', `https://mybusiness.googleapis.com/v4/${i.internalId}/localPosts?pageSize=${PAGE}${after ? `&pageToken=${encodeURIComponent(after)}` : ''}`, bearer(i));
    return { next: j.nextPageToken, posts: (j.localPosts || []).filter((p: any) => p.state !== 'REJECTED').map((p: any) => ({ id: p.name, title: p.event?.title || undefined, text: p.summary || '', media: (p.media || []).flatMap((m: any) => picture(m.googleUrl)), link: p.searchUrl, at: p.createTime, counts: {}, ...read })) };
  },
};

export const LIVE_NETWORKS: Record<string, Network> = {
  facebook, instagram: instagram(GRAPH), 'instagram-standalone': instagram('https://graph.instagram.com/v25.0'), threads,
  youtube, bluesky, mastodon, 'mastodon-custom': mastodon, 'mastodon-token': mastodon, pinterest, tumblr, devto, blogger, 'wordpress-com': wordpressCom, wordpress,
  mixcloud, telegraph, whitewind, leaflet, 'github-discussions': githubDiscussions, deviantart, dribbble, vimeo, paragraph, gmb: business,
};
