import { BadRequestException, Injectable } from '@nestjs/common';
import dayjs from 'dayjs';
import utc from 'dayjs/plugin/utc';
import timezone from 'dayjs/plugin/timezone';
import { PrismaRepository } from '@gitroom/nestjs-libraries/database/prisma/prisma.service';
import { PostsService } from '@gitroom/nestjs-libraries/database/prisma/posts/posts.service';
import { IntegrationManager } from '@gitroom/nestjs-libraries/integrations/integration.manager';
import { PostsRepository } from '@gitroom/nestjs-libraries/database/prisma/posts/posts.repository';

dayjs.extend(utc);
dayjs.extend(timezone);

const okTz = (tz?: string) => {
  try { if (tz) { new Intl.DateTimeFormat('en', { timeZone: tz }); return tz; } } catch {}
  return 'UTC';
};
const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const toMinute = (t: string) => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(t || '').trim());
  if (!m || +m[1] > 23 || +m[2] > 59) throw new BadRequestException(`"${t}" is not a time like 09:30`);
  return +m[1] * 60 + +m[2];
};
const cleanTags = (s: string) => (s || '').split(/[\s,]+/).filter(Boolean).map((t) => (t.startsWith('#') ? t : `#${t}`)).filter((t) => t.length > 1).join(' ');

@Injectable()
export class PublishService {
  constructor(
    private _slots: PrismaRepository<'queueSlots'>,
    private _channelGroups: PrismaRepository<'channelGroups'>,
    private _hashtagGroups: PrismaRepository<'hashtagGroups'>,
    private _integrations: PrismaRepository<'integration'>,
    private _posts: PrismaRepository<'post'>,
    private _tagsPosts: PrismaRepository<'tagsPosts'>,
    private _postsService: PostsService,
    private _postsRepository: PostsRepository,
    private _manager: IntegrationManager
  ) {}

  // ---------- accounts ----------
  private async ownedIntegrationIds(org: string, ids: string[]) {
    if (!ids.length) return [];
    const rows = await this._integrations.model.integration.findMany({ where: { id: { in: ids }, organizationId: org, deletedAt: null }, select: { id: true } });
    return rows.map((r) => r.id);
  }

  // ---------- slots ----------
  async slots(org: string, integrationId?: string) {
    const rows = await this._slots.model.queueSlots.findMany({ where: { organizationId: org, ...(integrationId ? { integrationId } : {}) }, orderBy: [{ weekday: 'asc' }, { minute: 'asc' }] });
    const out: Record<string, { integrationId: string; tz: string; slots: { weekday: number; time: string }[] }> = {};
    for (const r of rows) {
      out[r.integrationId] ??= { integrationId: r.integrationId, tz: r.tz, slots: [] };
      out[r.integrationId].slots.push({ weekday: r.weekday, time: hhmm(r.minute) });
    }
    if (integrationId && !out[integrationId]) out[integrationId] = { integrationId, tz: 'UTC', slots: [] };
    return Object.values(out);
  }

  async setSlots(org: string, integrationId: string, tz: string | undefined, slots: { weekday: number; time: string }[]) {
    if (!(await this.ownedIntegrationIds(org, [integrationId])).length) throw new BadRequestException('Account not found');
    const zone = okTz(tz);
    const seen = new Set<string>();
    const data = (slots || []).map((s) => {
      const weekday = Number(s.weekday);
      if (!Number.isInteger(weekday) || weekday < 0 || weekday > 6) throw new BadRequestException('weekday must be 0 (Sunday) to 6 (Saturday)');
      return { organizationId: org, integrationId, weekday, minute: toMinute(s.time), tz: zone };
    }).filter((s) => { const k = `${s.weekday}:${s.minute}`; if (seen.has(k)) return false; seen.add(k); return true; });
    if (data.length > 200) throw new BadRequestException('At most 200 slots per account');
    await this._slots.model.queueSlots.deleteMany({ where: { organizationId: org, integrationId } });
    if (data.length) await this._slots.model.queueSlots.createMany({ data });
    return (await this.slots(org, integrationId))[0];
  }

  // the next free slot of each account: a slot with no scheduled post of that account at that minute
  async nextSlots(org: string, integrationIds: string[], after?: string) {
    const ids = await this.ownedIntegrationIds(org, integrationIds);
    const start = dayjs.utc(after || undefined).add(after ? 0 : 2, 'minute');
    const out: { integrationId: string; date: string | null; reason?: string }[] = [];
    for (const id of integrationIds) {
      if (!ids.includes(id)) { out.push({ integrationId: id, date: null, reason: 'Account not found' }); continue; }
      const slots = await this._slots.model.queueSlots.findMany({ where: { organizationId: org, integrationId: id } });
      if (!slots.length) { out.push({ integrationId: id, date: null, reason: 'No posting slots set for this account' }); continue; }
      const tz = okTz(slots[0].tz);
      const taken = new Set((await this._posts.model.post.findMany({
        where: { organizationId: org, integrationId: id, deletedAt: null, parentPostId: null, state: { in: ['QUEUE', 'DRAFT'] }, publishDate: { gte: start.toDate() } },
        select: { publishDate: true },
      })).map((p) => dayjs.utc(p.publishDate).startOf('minute').valueOf()));
      let found: string | null = null;
      const first = start.tz(tz).startOf('day');
      for (let d = 0; d < 400 && !found; d++) {
        const day = first.add(d, 'day');
        const mins = slots.filter((s) => s.weekday === day.day()).map((s) => s.minute).sort((a, b) => a - b);
        for (const m of mins) {
          const t = dayjs.tz(`${day.format('YYYY-MM-DD')} ${hhmm(m)}`, tz).utc();
          if (t.isBefore(start) || taken.has(t.startOf('minute').valueOf())) continue;
          found = t.toISOString(); break;
        }
      }
      out.push(found ? { integrationId: id, date: found } : { integrationId: id, date: null, reason: 'No free slot in the next 400 days' });
    }
    return out;
  }

  // ---------- queue ----------
  async queue(org: string) {
    const [integrations, slots, posts] = await Promise.all([
      this._integrations.model.integration.findMany({ where: { organizationId: org, deletedAt: null, disabled: false }, select: { id: true, name: true, customName: true, picture: true, providerIdentifier: true } }),
      this.slots(org),
      this._posts.model.post.findMany({
        where: { organizationId: org, deletedAt: null, parentPostId: null, state: 'QUEUE', publishDate: { gte: new Date() }, integration: { deletedAt: null } },
        orderBy: { publishDate: 'asc' },
        select: { id: true, content: true, publishDate: true, group: true, integrationId: true, tags: { where: { tag: { deletedAt: null } }, select: { tag: { select: { id: true, name: true, color: true } } } } },
      }),
    ]);
    return integrations.map((i) => ({
      id: i.id, name: i.customName || i.name, picture: i.picture, platform: i.providerIdentifier,
      tz: slots.find((s) => s.integrationId === i.id)?.tz || 'UTC',
      slots: slots.find((s) => s.integrationId === i.id)?.slots || [],
      posts: posts.filter((p) => p.integrationId === i.id).map((p) => ({ id: p.id, content: p.content, date: p.publishDate, group: p.group, tags: p.tags.map((t) => t.tag) })),
    }));
  }

  // give the scheduled posts of one account new places: the same set of times, in the order given
  async reorder(org: string, integrationId: string, order: string[]) {
    const ids = [...new Set(order || [])];
    const rows = await this._posts.model.post.findMany({ where: { id: { in: ids }, organizationId: org, integrationId, deletedAt: null, parentPostId: null, state: 'QUEUE' }, select: { id: true, publishDate: true, group: true } });
    if (rows.length !== ids.length) throw new BadRequestException('Only scheduled posts of this account can be reordered');
    const times = rows.map((r) => r.publishDate).sort((a, b) => +a - +b);
    for (let i = 0; i < ids.length; i++) {
      if (+rows.find((r) => r.id === ids[i])!.publishDate === +times[i]) continue;
      await this._postsService.changeDate(org, ids[i], times[i].toISOString(), 'update');
      // replies of the post keep its time
      await this._posts.model.post.updateMany({ where: { organizationId: org, group: rows.find((r) => r.id === ids[i])!.group, parentPostId: { not: null }, deletedAt: null }, data: { publishDate: times[i] } });
    }
    return { ok: true, count: ids.length };
  }

  async shuffle(org: string, integrationId: string) {
    const rows = await this._posts.model.post.findMany({ where: { organizationId: org, integrationId, deletedAt: null, parentPostId: null, state: 'QUEUE', publishDate: { gte: new Date() } }, orderBy: { publishDate: 'asc' }, select: { id: true } });
    const ids = rows.map((r) => r.id);
    for (let i = ids.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [ids[i], ids[j]] = [ids[j], ids[i]]; }
    await this.reorder(org, integrationId, ids);
    return { ok: true, order: ids };
  }

  // ---------- duplicate ----------
  async duplicate(org: string, id: string) {
    const thread = await this._postsService.getPostsRecursively(id, true, org, true);
    if (!thread.length) throw new BadRequestException('Post not found');
    const first: any = thread[0];
    const date = dayjs.utc(first.publishDate).isBefore(dayjs()) ? dayjs.utc().add(1, 'hour') : dayjs.utc(first.publishDate);
    const parse = (s: any) => { try { return JSON.parse(s || '[]'); } catch { return []; } };
    const body: any = {
      integration: { id: first.integrationId },
      value: thread.map((p: any) => ({ content: p.content, delay: p.delay || 0, image: parse(p.image) })),
      settings: (() => { try { return JSON.parse(first.settings || '{}'); } catch { return {}; } })(),
    };
    const tags = (first.tags || []).map((t: any) => ({ value: t.tag.name, label: t.tag.name }));
    const made = await this._postsRepository.createOrUpdatePost('draft', org, date.toISOString(), body, tags, 'WEB');
    return { id: made.posts[0].id, group: made.posts[0].group, date: date.toISOString() };
  }

  // ---------- calendar thumbnails: the first image of each post ----------
  async postMedia(org: string, ids: string[]) {
    const list = (Array.isArray(ids) ? ids : []).filter((x) => typeof x === 'string').slice(0, 500);
    if (!list.length) return {};
    const rows = await this._posts.model.post.findMany({ where: { id: { in: list }, organizationId: org, deletedAt: null }, select: { id: true, image: true } });
    const out: Record<string, string> = {};
    for (const r of rows) {
      try { const m = JSON.parse(r.image || '[]'); const f = Array.isArray(m) ? m.find((x: any) => x?.path) : null; if (f) out[r.id] = f.thumbnail || f.path; } catch {}
    }
    return out;
  }

  // ---------- channel groups ----------
  async listChannelGroups(org: string) {
    return this._channelGroups.model.channelGroups.findMany({ where: { organizationId: org, deletedAt: null }, orderBy: { createdAt: 'asc' } });
  }
  async saveChannelGroup(org: string, b: { id?: string; name: string; integrationIds: string[] }) {
    const name = String(b.name || '').trim();
    if (!name) throw new BadRequestException('Give the group a name');
    const integrationIds = await this.ownedIntegrationIds(org, b.integrationIds || []);
    if (b.id) {
      const r = await this._channelGroups.model.channelGroups.updateMany({ where: { id: b.id, organizationId: org, deletedAt: null }, data: { name, integrationIds } });
      if (!r.count) throw new BadRequestException('Group not found');
      return this._channelGroups.model.channelGroups.findUnique({ where: { id: b.id } });
    }
    return this._channelGroups.model.channelGroups.create({ data: { organizationId: org, name, integrationIds } });
  }
  async deleteChannelGroup(org: string, id: string) {
    const r = await this._channelGroups.model.channelGroups.updateMany({ where: { id, organizationId: org, deletedAt: null }, data: { deletedAt: new Date() } });
    return { deleted: r.count > 0 };
  }

  // ---------- hashtag groups ----------
  async listHashtagGroups(org: string) {
    return this._hashtagGroups.model.hashtagGroups.findMany({ where: { organizationId: org, deletedAt: null }, orderBy: { createdAt: 'asc' } });
  }
  async saveHashtagGroup(org: string, b: { id?: string; name: string; tags: string }) {
    const name = String(b.name || '').trim();
    const tags = cleanTags(b.tags);
    if (!name) throw new BadRequestException('Give the group a name');
    if (!tags) throw new BadRequestException('Add at least one hashtag');
    if (b.id) {
      const r = await this._hashtagGroups.model.hashtagGroups.updateMany({ where: { id: b.id, organizationId: org, deletedAt: null }, data: { name, tags } });
      if (!r.count) throw new BadRequestException('Group not found');
      return this._hashtagGroups.model.hashtagGroups.findUnique({ where: { id: b.id } });
    }
    return this._hashtagGroups.model.hashtagGroups.create({ data: { organizationId: org, name, tags } });
  }
  async deleteHashtagGroup(org: string, id: string) {
    const r = await this._hashtagGroups.model.hashtagGroups.updateMany({ where: { id, organizationId: org, deletedAt: null }, data: { deletedAt: new Date() } });
    return { deleted: r.count > 0 };
  }

  // ---------- tags ----------
  listTags(org: string) { return this._postsService.getTags(org); }
  saveTag(org: string, b: { id?: string; name: string; color?: string }) {
    const body: any = { name: String(b.name || '').trim(), color: b.color || '#2F5BEA' };
    if (!body.name) throw new BadRequestException('Give the tag a name');
    return b.id ? this._postsService.editTag(b.id, org, body) : this._postsService.createTag(org, body);
  }
  deleteTag(org: string, id: string) { return this._postsService.deleteTag(id, org); }

  // tag names that do not exist yet are created; returns the shape POST /posts takes
  async ensureTags(org: string, names: string[]) {
    const want = [...new Set((names || []).map((n) => String(n).trim()).filter(Boolean))];
    if (!want.length) return [];
    const have = await this._postsService.getTags(org);
    for (const n of want) if (!have.find((t: any) => t.name === n)) await this._postsService.createTag(org, { name: n, color: '#2F5BEA' } as any);
    return want.map((n) => ({ value: n, label: n }));
  }

  // replace the tags of one post
  async setPostTags(org: string, postId: string, names: string[]) {
    const post = await this._posts.model.post.findFirst({ where: { id: postId, organizationId: org, deletedAt: null }, select: { id: true } });
    if (!post) throw new BadRequestException('Post not found');
    const wanted = await this.ensureTags(org, names);
    const tags = (await this._postsService.getTags(org)).filter((t: any) => wanted.find((w) => w.label === t.name));
    await this._tagsPosts.model.tagsPosts.deleteMany({ where: { postId } });
    if (tags.length) await this._tagsPosts.model.tagsPosts.createMany({ data: tags.map((t: any) => ({ postId, tagId: t.id })) });
    return { postId, tags: tags.map((t: any) => t.name) };
  }

  // schedule one post on the next free slot of each account
  async addToQueue(org: string, b: { integrationIds: string[]; parts: { content: string; image?: any[] }[]; tags?: string[]; type?: 'schedule' | 'draft'; settings?: Record<string, any> }) {
    const slots = await this.nextSlots(org, b.integrationIds || []);
    const bad = slots.find((s) => !s.date);
    if (bad) throw new BadRequestException(bad.reason || 'No free slot');
    const tags = await this.ensureTags(org, b.tags || []);
    const group = () => Math.random().toString(36).slice(2, 12);
    const when = slots.map((s) => s.date as string).sort()[0];
    const canComment = (id: string) => { try { return typeof (this._manager.getSocialIntegration(id) as any).comment === 'function'; } catch { return false; } };
    const posts: any[] = [];
    for (const s of slots) {
      const integration = await this._integrations.model.integration.findFirst({ where: { id: s.integrationId, organizationId: org, deletedAt: null } });
      posts.push({ integration: { id: s.integrationId }, group: group(), date: s.date, settings: { ...(b.settings?.[s.integrationId] || {}), __type: integration!.providerIdentifier }, value: b.parts.filter((_, i) => i === 0 || canComment(integration!.providerIdentifier)).map((p) => ({ content: p.content, delay: 0, image: p.image || [] })) });
    }
    // Compose sends each channel's settings: check them like a post with a chosen time, so a missing one is told
    // now and not when the slot comes. Agents queue without settings, as before.
    if (b.settings && b.type !== 'draft') {
      const wrong = (await this._postsService.validatePosts(org, posts)).find((v: any) => !v.valid || v.errors !== true || v.tooLong);
      if (wrong) throw new BadRequestException(`${wrong.name}: ${!wrong.valid ? wrong.settingsError || 'Please fix the settings' : wrong.errors !== true ? wrong.errors : 'The post is too long'}`);
    }
    const body: any = await this._postsService.mapTypeToPost({ type: b.type || 'schedule', shortLink: false, date: when, tags, posts } as any, org);
    await this._postsService.createPost(org, body, 'WEB');
    return slots;
  }
}
