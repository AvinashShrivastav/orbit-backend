import { BadRequestException, Injectable } from '@nestjs/common';
import Parser from 'rss-parser';
import dns from 'node:dns/promises';
import net from 'node:net';
import { PrismaRepository } from '@gitroom/nestjs-libraries/database/prisma/prisma.service';
import { ssrfSafeDispatcher } from '@gitroom/nestjs-libraries/dtos/webhooks/ssrf.safe.dispatcher';
import { isBlockedIp } from '@gitroom/nestjs-libraries/dtos/webhooks/webhook.url.validator';

const parser = new Parser({
  customFields: {
    item: [
      ['media:content', 'mediaContent', { keepArray: true }],
      ['media:thumbnail', 'mediaThumbnail'],
    ] as any,
  },
});
const clean = (v: any, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const text = (html: string) => (html || '').replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/\s+/g, ' ').trim();
const attr = (tag: string, name: string) => {
  const m = new RegExp(`\\s${name}\\s*=\\s*("([^"]*)"|'([^']*)')`, 'i').exec(tag);
  return m ? (m[2] ?? m[3] ?? '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>') : '';
};
const imageOf = (it: any) => {
  const media = [...(Array.isArray(it.mediaContent) ? it.mediaContent : [it.mediaContent]), it.mediaThumbnail].filter(Boolean);
  for (const m of media) { const u = m?.$?.url; if (u && (!m.$.medium || m.$.medium === 'image')) return u; }
  if (it.enclosure?.url && (/^image\//.test(it.enclosure.type || '') || /\.(jpe?g|png|gif|webp)(\?|$)/i.test(it.enclosure.url))) return it.enclosure.url;
  const img = /<img[^>]+src=["']([^"']+)["']/i.exec(it['content:encoded'] || it.content || '');
  return img ? img[1] : '';
};
const httpUrl = (v: string) => { try { const u = new URL(v); return /^https?:$/.test(u.protocol) ? u.toString() : ''; } catch { return ''; } };

@Injectable()
export class FeedsService {
  constructor(
    private _feeds: PrismaRepository<'feedSources'>,
    private _items: PrismaRepository<'feedItems'>,
    private _collections: PrismaRepository<'feedCollections'>
  ) {}

  // only public http(s) addresses; every connection (redirects included) also goes through the SSRF guard
  private async checkUrl(raw: string) {
    let u: URL;
    try { u = new URL(String(raw || '').trim()); } catch { throw new BadRequestException('That is not a web address'); }
    if (!/^https?:$/.test(u.protocol)) throw new BadRequestException('Use an http or https address');
    const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) throw new BadRequestException('Private and local addresses are not allowed');
    if (net.isIP(host)) { if (isBlockedIp(host)) throw new BadRequestException('Private and local addresses are not allowed'); }
    else {
      let addrs: { address: string }[] = [];
      try { addrs = await dns.lookup(host, { all: true }); } catch { throw new BadRequestException('That address could not be found'); }
      if (!addrs.length || addrs.some((a) => isBlockedIp(a.address))) throw new BadRequestException('Private and local addresses are not allowed');
    }
    u.hash = '';
    return u.toString();
  }

  private async load(url: string) {
    let res: Response;
    try {
      res = await fetch(url, { headers: { 'User-Agent': 'Orbit-Feeds/1 (rss-parser)', Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.5' }, signal: AbortSignal.timeout(20000), redirect: 'follow', dispatcher: ssrfSafeDispatcher } as any);
    } catch { throw new BadRequestException('The feed could not be reached'); }
    if (!res.ok) throw new BadRequestException(`The feed answered with status ${res.status}`);
    const len = Number(res.headers.get('content-length') || 0);
    if (len > 5e6) throw new BadRequestException('The feed is too large');
    const charset = /charset\s*=\s*"?([^\s;"]+)/i.exec(res.headers.get('content-type') || '')?.[1];
    let dec: TextDecoder;
    try { dec = new TextDecoder(charset || 'utf-8'); } catch { dec = new TextDecoder('utf-8'); }
    const body = dec.decode(await res.arrayBuffer());
    if (body.length > 5e6) throw new BadRequestException('The feed is too large');
    try { return await parser.parseString(body); } catch { throw new BadRequestException('That address is not an RSS or Atom feed'); }
  }

  private async store(org: string, feedId: string, feed: any) {
    const rows = (feed.items || []).slice(0, 100).map((it: any) => {
      const link = httpUrl(it.link || it.guid || '');
      const date = new Date(it.isoDate || it.pubDate || '');
      return link && {
        organizationId: org,
        feedId,
        title: clean(text(it.title || ''), 500) || '(untitled)',
        link: link.slice(0, 2000),
        summary: clean(it.contentSnippet || text(it.summary || it.content || ''), 600) || null,
        image: httpUrl(imageOf(it)).slice(0, 2000) || null,
        publishedAt: isNaN(+date) ? null : date,
      };
    }).filter(Boolean);
    if (rows.length) await this._items.model.feedItems.createMany({ data: rows, skipDuplicates: true });
    return rows.length;
  }

  private collectionName(v: any) { return clean(v, 60) || null; }

  async add(org: string, b: { url?: string; collection?: string }) {
    const url = await this.checkUrl(b.url || '');
    const feed = await this.load(url);
    const collection = this.collectionName(b.collection);
    if (collection) await this.ensureCollection(org, collection);
    const title = clean(text(feed.title || ''), 200) || new URL(url).hostname;
    const siteUrl = httpUrl(feed.link || '') || null;
    const saved = await this._feeds.model.feedSources.upsert({
      where: { organizationId_url: { organizationId: org, url } },
      create: { organizationId: org, url, title, siteUrl, collection, lastFetchedAt: new Date() },
      update: { title, siteUrl, collection, deletedAt: null, lastError: null, lastFetchedAt: new Date() },
    });
    const items = await this.store(org, saved.id, feed);
    return { id: saved.id, url, title, collection, items };
  }

  // reads the <outline xmlUrl> entries of an OPML file; an outline without xmlUrl is a folder
  async importOpml(org: string, b: { opml?: string; collection?: string }) {
    const src = String(b.opml || '');
    if (!src.trim() || src.length > 2e6) throw new BadRequestException('Paste or upload an OPML file');
    const found: { url: string; folder: string | null }[] = [];
    const stack: (string | null)[] = [];
    for (const m of src.matchAll(/<\/outline\s*>|<outline\b[^>]*?(\/?)>/gi)) {
      if (m[0].startsWith('</')) { stack.pop(); continue; }
      const tag = m[0]; const xml = attr(tag, 'xmlUrl');
      const folder = [...stack].reverse().find(Boolean) || null;
      if (xml) found.push({ url: xml, folder });
      if (!m[1]) stack.push(xml ? null : clean(attr(tag, 'title') || attr(tag, 'text'), 60) || null);
    }
    if (!found.length) throw new BadRequestException('No feeds were found in that OPML file');
    const list = found.slice(0, 200);
    const added: string[] = []; const failed: { url: string; error: string }[] = [];
    for (let i = 0; i < list.length; i += 5) {
      await Promise.all(list.slice(i, i + 5).map(async (f) => {
        try { const r = await this.add(org, { url: f.url, collection: b.collection || f.folder || undefined }); added.push(r.title); }
        catch (e: any) { failed.push({ url: f.url, error: e?.message || 'failed' }); }
      }));
    }
    return { added: added.length, failed, skipped: Math.max(0, found.length - list.length) };
  }

  private async ensureCollection(org: string, name: string) {
    await this._collections.model.feedCollections.upsert({ where: { organizationId_name: { organizationId: org, name } }, create: { organizationId: org, name }, update: {} });
  }

  async addCollection(org: string, b: { name?: string }) {
    const name = this.collectionName(b.name);
    if (!name) throw new BadRequestException('Give the collection a name');
    await this.ensureCollection(org, name);
    return this.collections(org);
  }

  async collections(org: string) {
    const [named, feeds] = await Promise.all([
      this._collections.model.feedCollections.findMany({ where: { organizationId: org }, orderBy: { createdAt: 'asc' }, select: { name: true } }),
      this._feeds.model.feedSources.findMany({ where: { organizationId: org, deletedAt: null }, select: { collection: true } }),
    ]);
    const names = Array.from(new Set([...named.map((c) => c.name), ...feeds.map((f) => f.collection).filter(Boolean) as string[]]));
    return names.map((name) => ({ name, feeds: feeds.filter((f) => f.collection === name).length }));
  }

  feeds(org: string) {
    return this._feeds.model.feedSources.findMany({ where: { organizationId: org, deletedAt: null }, orderBy: { createdAt: 'asc' }, select: { id: true, url: true, title: true, siteUrl: true, collection: true, lastFetchedAt: true, lastError: true } });
  }

  async items(org: string, q: { collection?: string; feedId?: string; limit?: number }) {
    const feeds = await this._feeds.model.feedSources.findMany({ where: { organizationId: org, deletedAt: null, ...(q.collection ? { collection: q.collection } : {}), ...(q.feedId ? { id: q.feedId } : {}) }, select: { id: true, title: true, siteUrl: true, collection: true } });
    if (!feeds.length) return [];
    const by = new Map(feeds.map((f) => [f.id, f]));
    const rows = await this._items.model.feedItems.findMany({
      where: { organizationId: org, feedId: { in: feeds.map((f) => f.id) } },
      orderBy: [{ publishedAt: { sort: 'desc', nulls: 'last' } }, { createdAt: 'desc' }],
      take: Math.min(Math.max(Number(q.limit) || 60, 1), 200),
      select: { id: true, feedId: true, title: true, link: true, summary: true, image: true, publishedAt: true, createdAt: true },
    });
    return rows.map((r) => ({ ...r, source: by.get(r.feedId)?.title || '', collection: by.get(r.feedId)?.collection || null }));
  }

  async setFeed(org: string, id: string, b: { collection?: string | null; title?: string }) {
    const collection = b.collection === null || b.collection === '' ? null : this.collectionName(b.collection) || undefined;
    if (collection) await this.ensureCollection(org, collection);
    const title = clean(b.title, 200) || undefined;
    const r = await this._feeds.model.feedSources.updateMany({ where: { id, organizationId: org, deletedAt: null }, data: { ...(collection !== undefined ? { collection } : {}), ...(title ? { title } : {}) } });
    if (!r.count) throw new BadRequestException('Feed not found');
    return { ok: true };
  }

  async remove(org: string, id: string) {
    const r = await this._feeds.model.feedSources.updateMany({ where: { id, organizationId: org, deletedAt: null }, data: { deletedAt: new Date() } });
    if (!r.count) throw new BadRequestException('Feed not found');
    await this._items.model.feedItems.deleteMany({ where: { feedId: id, organizationId: org } });
    return { ok: true };
  }

  async removeCollection(org: string, name: string) {
    await this._collections.model.feedCollections.deleteMany({ where: { organizationId: org, name } });
    await this._feeds.model.feedSources.updateMany({ where: { organizationId: org, collection: name }, data: { collection: null } });
    return this.collections(org);
  }

  private async refreshOne(f: { id: string; organizationId: string; url: string }) {
    try {
      const feed = await this.load(f.url);
      const n = await this.store(f.organizationId, f.id, feed);
      await this._feeds.model.feedSources.update({ where: { id: f.id }, data: { lastFetchedAt: new Date(), lastError: null } });
      return n;
    } catch (e: any) {
      await this._feeds.model.feedSources.update({ where: { id: f.id }, data: { lastFetchedAt: new Date(), lastError: clean(e?.message || 'failed', 300) } });
      return 0;
    }
  }

  async refresh(org: string, feedId?: string) {
    const feeds = await this._feeds.model.feedSources.findMany({ where: { organizationId: org, deletedAt: null, ...(feedId ? { id: feedId } : {}) }, select: { id: true, organizationId: true, url: true } });
    let items = 0;
    for (let i = 0; i < feeds.length; i += 5) items += (await Promise.all(feeds.slice(i, i + 5).map((f) => this.refreshOne(f)))).reduce((a, b) => a + b, 0);
    return { feeds: feeds.length, items };
  }

  // the timer: every feed not fetched in the last 25 minutes
  async refreshDue() {
    const feeds = await this._feeds.model.feedSources.findMany({ where: { deletedAt: null, OR: [{ lastFetchedAt: null }, { lastFetchedAt: { lt: new Date(Date.now() - 25 * 60 * 1000) } }] }, select: { id: true, organizationId: true, url: true }, take: 500 });
    for (let i = 0; i < feeds.length; i += 5) await Promise.all(feeds.slice(i, i + 5).map((f) => this.refreshOne(f)));
    return feeds.length;
  }
}
