import {
  AuthField,
  ContentCapability,
  PlatformMeta,
} from './catalog.types';

const t = (maxLength?: number): ContentCapability => ({ kind: 'text', maxLength });
const img = (maxItems?: number): ContentCapability => ({ kind: 'image', maxItems });
const vid = (): ContentCapability => ({ kind: 'video' });
const art = (formats: string[] = ['markdown']): ContentCapability => ({ kind: 'article', formats });
const link = (): ContentCapability => ({ kind: 'link' });
const OAUTH = { method: 'oauth' as const, fields: [] as AuthField[] };

const base = (
  m: Omit<PlatformMeta, 'postizNative' | 'access' | 'auth'> &
    Partial<Pick<PlatformMeta, 'access' | 'auth'>>
): PlatformMeta => ({ access: 'open', auth: OAUTH, postizNative: true, ...m });

// Metadata for providers already implemented in Postiz. Keyed by provider identifier.
export const NATIVE_CATALOG: PlatformMeta[] = [
  base({ identifier: 'x', group: 'social', regions: ['global'], protocolFamily: 'native', access: 'paid', contentTypes: [t(280), img(4), vid(), { kind: 'gif' }, { kind: 'poll' }], linkType: 'nofollow' }),
  base({ identifier: 'linkedin', group: 'social', regions: ['global'], protocolFamily: 'native', contentTypes: [t(3000), img(9), vid(), art(['plain'])], linkType: 'nofollow' }),
  base({ identifier: 'linkedin-page', group: 'social', regions: ['global'], protocolFamily: 'native', access: 'approval', contentTypes: [t(3000), img(9), vid()], linkType: 'nofollow' }),
  base({ identifier: 'facebook', group: 'social', regions: ['global'], protocolFamily: 'native', access: 'approval', contentTypes: [t(63206), img(10), vid(), link()] }),
  base({ identifier: 'instagram', group: 'social', regions: ['global'], protocolFamily: 'native', access: 'approval', contentTypes: [t(2200), img(10), vid(), { kind: 'short_video' }] }),
  base({ identifier: 'instagram-standalone', group: 'social', regions: ['global'], protocolFamily: 'native', access: 'approval', contentTypes: [t(2200), img(10), vid(), { kind: 'short_video' }] }),
  base({ identifier: 'threads', group: 'social', regions: ['global'], protocolFamily: 'native', access: 'approval', contentTypes: [t(500), img(20), vid()] }),
  base({ identifier: 'tiktok', group: 'video', regions: ['global'], protocolFamily: 'native', access: 'approval', contentTypes: [{ kind: 'short_video' }, img(35)] }),
  base({ identifier: 'tiktok-business', group: 'video', regions: ['global'], protocolFamily: 'native', access: 'approval', contentTypes: [{ kind: 'short_video' }, img(35)] }),
  base({ identifier: 'youtube', group: 'video', regions: ['global'], protocolFamily: 'native', contentTypes: [vid(), { kind: 'short_video' }] }),
  base({ identifier: 'pinterest', group: 'image_art', regions: ['global'], protocolFamily: 'native', access: 'approval', contentTypes: [img(5), vid(), link()] }),
  base({ identifier: 'reddit', group: 'forum_qa', regions: ['global'], protocolFamily: 'native', access: 'closed', contentTypes: [t(40000), link(), img(1)] }),
  base({ identifier: 'tumblr', group: 'blogging', regions: ['global'], protocolFamily: 'native', contentTypes: [t(), img(), vid(), link(), art(['html'])] }),
  base({ identifier: 'discord', group: 'chat', regions: ['global'], protocolFamily: 'native', contentTypes: [t(2000), img(10), vid()] }),
  base({ identifier: 'slack', group: 'chat', regions: ['global'], protocolFamily: 'native', contentTypes: [t(40000), img(10)] }),
  base({ identifier: 'telegram', group: 'chat', regions: ['global'], protocolFamily: 'native', contentTypes: [t(4096), img(10), vid(), { kind: 'audio' }, { kind: 'poll' }] }),
  base({ identifier: 'vk', group: 'social', regions: ['RU'], protocolFamily: 'native', contentTypes: [t(), img(), vid()] }),
  base({ identifier: 'mastodon', group: 'fediverse', regions: ['global'], protocolFamily: 'mastodon_api', contentTypes: [t(500), img(4), vid(), { kind: 'poll' }], linkType: 'nofollow' }),
  base({ identifier: 'bluesky', group: 'social', regions: ['global'], protocolFamily: 'atproto', contentTypes: [t(300), img(4), vid(), link()], auth: { method: 'login', fields: [{ key: 'identifier', label: 'Handle', type: 'text', required: true }, { key: 'password', label: 'App password', type: 'password', required: true }] } }),
  base({ identifier: 'lemmy', group: 'fediverse', regions: ['global'], protocolFamily: 'activitypub_other', contentTypes: [t(), link(), img(1)] }),
  base({ identifier: 'nostr', group: 'web3', regions: ['global'], protocolFamily: 'nostr', contentTypes: [t(), img(), art(['markdown'])], auth: { method: 'token', fields: [{ key: 'password', label: 'Private key (nsec)', type: 'password', required: true }] } }),
  base({ identifier: 'wrapcast', group: 'web3', regions: ['global'], protocolFamily: 'native', contentTypes: [t(320), img(2)] }),
  base({ identifier: 'twitch', group: 'video', regions: ['global'], protocolFamily: 'native', contentTypes: [t(500)] }),
  base({ identifier: 'kick', group: 'video', regions: ['global'], protocolFamily: 'native', contentTypes: [t(500)] }),
  base({ identifier: 'dribbble', group: 'image_art', regions: ['global'], protocolFamily: 'native', access: 'approval', contentTypes: [img(1)] }),
  base({ identifier: 'gmb', group: 'local_business', regions: ['global'], protocolFamily: 'native', access: 'approval', contentTypes: [t(1500), img(1), { kind: 'event' }] }),
  base({ identifier: 'medium', group: 'blogging', regions: ['global'], protocolFamily: 'native', access: 'closed', contentTypes: [art(['markdown', 'html'])], auth: { method: 'api_key', fields: [{ key: 'apiKey', label: 'Integration token', type: 'password', required: true }] } }),
  base({ identifier: 'devto', group: 'dev_blogging', regions: ['global'], protocolFamily: 'native', contentTypes: [art(['markdown'])], linkType: 'nofollow', auth: { method: 'api_key', fields: [{ key: 'apiKey', label: 'API key', type: 'password', required: true }] } }),
  base({ identifier: 'hashnode', group: 'dev_blogging', regions: ['global'], protocolFamily: 'native', contentTypes: [art(['markdown'])], auth: { method: 'api_key', fields: [{ key: 'apiKey', label: 'Personal access token', type: 'password', required: true }] } }),
  base({ identifier: 'wordpress', group: 'blogging', regions: ['global'], protocolFamily: 'native', contentTypes: [art(['html']), img()], auth: { method: 'login', fields: [{ key: 'domain', label: 'Site URL', type: 'url', required: true }, { key: 'username', label: 'Username', type: 'text', required: true }, { key: 'password', label: 'Application password', type: 'password', required: true }] } }),
  base({ identifier: 'listmonk', group: 'newsletter', regions: ['global'], protocolFamily: 'native', contentTypes: [art(['html'])], auth: { method: 'api_key', fields: [{ key: 'url', label: 'Listmonk URL', type: 'url', required: true }, { key: 'username', label: 'API user', type: 'text', required: true }, { key: 'key', label: 'API token', type: 'password', required: true }] } }),
  base({ identifier: 'skool', group: 'community', regions: ['global'], protocolFamily: 'native', contentTypes: [t(), img()] }),
  base({ identifier: 'whop', group: 'community', regions: ['global'], protocolFamily: 'native', contentTypes: [t(), img()] }),
  base({ identifier: 'mewe', group: 'social', regions: ['global'], protocolFamily: 'native', contentTypes: [t(), img()] }),
  base({ identifier: 'moltbook', group: 'social', regions: ['global'], protocolFamily: 'native', contentTypes: [t()] }),
];
