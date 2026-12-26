import { finalizeEvent, nip19 } from 'nostr-tools';
import slugify from 'slugify';
import { makeSecureId } from '@gitroom/nestjs-libraries/services/make.secure.id';

export interface LongformInput {
  title: string;
  summary?: string;
  image?: string;
  slug?: string;
  tags?: { value: string; label: string }[];
}

// accepts a 64-char hex key or an nsec1... bech32 key
export const parseSecretKey = (input: string): Uint8Array => {
  const v = (input || '').trim();
  if (v.startsWith('nsec1')) {
    const d = nip19.decode(v);
    if (d.type !== 'nsec') throw new Error('Not an nsec key');
    return d.data as Uint8Array;
  }
  if (!/^[0-9a-fA-F]{64}$/.test(v)) throw new Error('Key must be 64 hex characters or an nsec');
  return Uint8Array.from(v.match(/.{2}/g)!.map((b) => parseInt(b, 16)));
};

export const buildLongformEvent = (
  sk: Uint8Array,
  s: LongformInput,
  markdown: string,
  cover?: string,
  now = Math.floor(Date.now() / 1000)
) => {
  const d =
    s.slug ||
    `${slugify(s.title, { lower: true, strict: true }).slice(0, 80) || 'article'}-${makeSecureId(4).toLowerCase()}`;
  const tags: string[][] = [
    ['d', d],
    ['title', s.title],
    ['published_at', String(now)],
  ];
  if (s.summary) tags.push(['summary', s.summary]);
  const image = s.image || cover;
  if (image) tags.push(['image', image]);
  for (const t of s.tags || []) tags.push(['t', (t.label || t.value).toLowerCase()]);
  const event = finalizeEvent({ kind: 30023, created_at: now, tags, content: markdown }, sk);
  return { event, d };
};

