// How many people follow a connected account, asked from the network itself. A network that is not here has no followers, or does not tell apps.
import { GRAPH, THREADS, call, meta } from '@gitroom/nestjs-libraries/database/prisma/inbox/inbox.networks';

export type Followers = { count: number; word: 'follower' | 'subscriber' | 'watcher' | 'member' };
type Account = { token: string; internalId: string; profile?: string | null; providerIdentifier: string; base?: string };
const bearer = (t: string, more: Record<string, string> = {}) => ({ headers: { Authorization: `Bearer ${t}`, ...more } });
const first = (i: Account) => i.token.split('___')[0];
const enc = encodeURIComponent;

const mastodon = async (i: Account) => (await call('Mastodon', `${i.base}/api/v1/accounts/verify_credentials`, bearer(i.token))).followers_count;
const READ: Record<string, [Followers['word'], (i: Account) => Promise<any>]> = {
  facebook: ['follower', async (i) => (await meta('Facebook', i.token, `${GRAPH}/${i.internalId}?fields=followers_count`)).followers_count],
  instagram: ['follower', async (i) => (await meta('Instagram', first(i), `${GRAPH}/${i.internalId}?fields=followers_count`)).followers_count],
  'instagram-standalone': ['follower', async (i) => (await meta('Instagram', first(i), `https://graph.instagram.com/v25.0/me?fields=followers_count`)).followers_count],
  threads: ['follower', async (i) => (await meta('Threads', i.token, `${THREADS}/me/threads_insights?metric=followers_count`)).data?.[0]?.total_value?.value],
  youtube: ['subscriber', async (i) => { const s = (await call('YouTube', 'https://www.googleapis.com/youtube/v3/channels?part=statistics&mine=true', bearer(i.token))).items?.[0]?.statistics; return s?.hiddenSubscriberCount ? undefined : Number(s?.subscriberCount); }],
  bluesky: ['follower', async (i) => (await call('Bluesky', `https://public.api.bsky.app/xrpc/app.bsky.actor.getProfile?actor=${enc(i.internalId)}`)).followersCount],
  mastodon: ['follower', mastodon], 'mastodon-custom': ['follower', mastodon], 'mastodon-token': ['follower', mastodon],
  pinterest: ['follower', async (i) => (await call('Pinterest', 'https://api.pinterest.com/v5/user_account', bearer(i.token))).follower_count],
  tumblr: ['follower', async (i) => (await call('Tumblr', `https://api.tumblr.com/v2/blog/${enc(i.internalId)}/followers?limit=1`, bearer(i.token))).response?.total_users],
  twitch: ['follower', async (i) => (await call('Twitch', `https://api.twitch.tv/helix/channels/followers?broadcaster_id=${enc(i.internalId)}&first=1`, bearer(i.token, { 'Client-Id': process.env.TWITCH_CLIENT_ID || '' }))).total],
  dribbble: ['follower', async (i) => (await call('Dribbble', 'https://api.dribbble.com/v2/user', bearer(i.token))).followers_count],
  deviantart: ['watcher', async (i) => (await call('DeviantArt', 'https://www.deviantart.com/api/v1/oauth2/user/whoami?expand=user.stats', bearer(i.token))).stats?.watchers],
  mixcloud: ['follower', async (i) => (await call('Mixcloud', `https://api.mixcloud.com/${enc(i.profile || i.internalId)}/`)).follower_count],
  // DEV gives the followers themselves, up to a thousand at a time
  devto: ['follower', async (i) => { let n = 0; for (let page = 1; page <= 20; page++) { const l = await call('DEV', `https://dev.to/api/followers/users?per_page=1000&page=${page}`, { headers: { 'api-key': i.token, 'User-Agent': 'orbit' } }); n += l.length; if (l.length < 1000) break; } return n; }],
  vimeo: ['follower', async (i) => (await call('Vimeo', 'https://api.vimeo.com/me?fields=metadata.connections.followers.total', bearer(i.token))).metadata?.connections?.followers?.total],
  telegram: ['subscriber', async (i) => (await call('Telegram', `https://api.telegram.org/bot${process.env.TELEGRAM_TOKEN}/getChatMemberCount?chat_id=${enc(/^-?\d+$/.test(i.internalId) ? i.internalId : `@${i.internalId}`)}`)).result],
  discord: ['member', async (i) => (await call('Discord', `https://discord.com/api/v10/guilds/${enc(i.internalId)}?with_counts=true`, { headers: { Authorization: `Bot ${process.env.DISCORD_BOT_TOKEN_ID}` } })).approximate_member_count],
};
export const TELLS_FOLLOWERS = Object.keys(READ);

export async function followersOf(i: Account): Promise<Followers | null> {
  const r = READ[i.providerIdentifier];
  if (!r) return null;
  const n = await r[1](i);
  return typeof n === 'number' && Number.isFinite(n) && n >= 0 ? { count: Math.round(n), word: r[0] } : null;
}
