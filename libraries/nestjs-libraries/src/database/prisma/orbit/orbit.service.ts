import { Injectable } from '@nestjs/common';
import { createHmac, randomBytes } from 'node:crypto';
import { PrismaRepository } from '@gitroom/nestjs-libraries/database/prisma/prisma.service';
import { getSsrfSafeDispatcher } from '@gitroom/nestjs-libraries/dtos/webhooks/ssrf.safe.dispatcher';
import { IntegrationService } from '@gitroom/nestjs-libraries/database/prisma/integrations/integration.service';
import { InboxService } from '@gitroom/nestjs-libraries/database/prisma/inbox/inbox.service';
import { Followers, TELLS_FOLLOWERS, followersOf } from '@gitroom/nestjs-libraries/database/prisma/orbit/followers.networks';

const live = (organizationId: string) => ({ organizationId, deletedAt: null as Date | null });
const clean = (v: any, max: number) => (typeof v === 'string' ? v.slice(0, max) : undefined);
const pick = (o: Record<string, any>) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));
export const IDEA_STATUSES = ['idea', 'drafting', 'ready', 'posted'];
export const HOOK_EVENTS = ['post.published', 'post.failed', 'approval.needed', 'inbox.new'];
const day = (d = new Date()) => d.toISOString().slice(0, 10);

@Injectable()
export class OrbitService {
  constructor(
    private _ideas: PrismaRepository<'ideaItems'>,
    private _templates: PrismaRepository<'postTemplates'>,
    private _saved: PrismaRepository<'savedReplies'>,
    private _notes: PrismaRepository<'postNotes'>,
    private _snaps: PrismaRepository<'accountSnapshots'>,
    private _hooks: PrismaRepository<'webhooks'>,
    private _deliveries: PrismaRepository<'webhookDeliveries'>,
    private _items: PrismaRepository<'inboxItems'>,
    private _metrics: PrismaRepository<'postMetrics'>,
    private _integrations: PrismaRepository<'integration'>,
    private _posts: PrismaRepository<'post'>,
    private _approvals: PrismaRepository<'approvalRequests'>,
    private _integrationService: IntegrationService,
    private _inbox: InboxService
  ) {}

  // ---- ideas ----
  ideas(org: string) {
    return this._ideas.model.ideaItems.findMany({ where: live(org), orderBy: [{ position: 'asc' }, { createdAt: 'desc' }] });
  }
  private tags(v: any) {
    return Array.isArray(v) ? Array.from(new Set(v.map((t) => String(t).trim().slice(0, 30)).filter(Boolean))).slice(0, 12) : undefined;
  }
  async saveIdea(org: string, b: { id?: string; title?: string; body?: string; status?: string; tags?: string[]; position?: number }) {
    const status = IDEA_STATUSES.includes(b.status || '') ? b.status : undefined;
    const position = typeof b.position === 'number' && Number.isFinite(b.position) ? Math.floor(b.position) : undefined;
    const data = pick({ title: clean(b.title, 300), body: clean(b.body, 8000), status, tags: this.tags(b.tags), position });
    if (b.id) {
      await this._ideas.model.ideaItems.updateMany({ where: { id: b.id, ...live(org) }, data });
      return this._ideas.model.ideaItems.findFirst({ where: { id: b.id, ...live(org) } });
    }
    const last = await this._ideas.model.ideaItems.findFirst({ where: { ...live(org), status: status || 'idea' }, orderBy: { position: 'desc' } });
    return this._ideas.model.ideaItems.create({ data: { organizationId: org, title: (data.title as string) || 'Untitled idea', body: data.body as string | undefined, status: status || 'idea', tags: (data.tags as string[]) || [], position: position ?? (last ? last.position + 1 : 0) } });
  }
  removeIdea(org: string, id: string) {
    return this._ideas.model.ideaItems.updateMany({ where: { id, ...live(org) }, data: { deletedAt: new Date() } });
  }

  // ---- templates ----
  templates(org: string) {
    return this._templates.model.postTemplates.findMany({ where: live(org), orderBy: { createdAt: 'desc' } });
  }
  async saveTemplate(org: string, b: { id?: string; name?: string; content?: string }) {
    const data = pick({ name: clean(b.name, 120), content: clean(b.content, 20000) });
    if (b.id) {
      await this._templates.model.postTemplates.updateMany({ where: { id: b.id, ...live(org) }, data });
      return this._templates.model.postTemplates.findFirst({ where: { id: b.id, ...live(org) } });
    }
    return this._templates.model.postTemplates.create({ data: { organizationId: org, name: (data.name as string) || 'Untitled template', content: (data.content as string) || '' } });
  }
  removeTemplate(org: string, id: string) {
    return this._templates.model.postTemplates.updateMany({ where: { id, ...live(org) }, data: { deletedAt: new Date() } });
  }

  // ---- saved replies ----
  savedReplies(org: string) {
    return this._saved.model.savedReplies.findMany({ where: live(org), orderBy: { createdAt: 'desc' } });
  }
  async saveReply(org: string, b: { id?: string; title?: string; text?: string }) {
    const data = pick({ title: clean(b.title, 120), text: clean(b.text, 2000) });
    if (b.id) {
      await this._saved.model.savedReplies.updateMany({ where: { id: b.id, ...live(org) }, data });
      return this._saved.model.savedReplies.findFirst({ where: { id: b.id, ...live(org) } });
    }
    return this._saved.model.savedReplies.create({ data: { organizationId: org, title: (data.title as string) || 'Saved reply', text: (data.text as string) || '' } });
  }
  removeReply(org: string, id: string) {
    return this._saved.model.savedReplies.updateMany({ where: { id, ...live(org) }, data: { deletedAt: new Date() } });
  }

  // ---- comment insights ----
  async commentInsights(org: string) {
    const found = await this._items.model.inboxItems.findMany({ where: { organizationId: org, kind: { in: ['dm', 'comment', 'mention'] } }, orderBy: { happenedAt: 'desc' }, take: 1000, select: { happenedAt: true, repliedAt: true, readAt: true, meta: true } });
    // comments that Orbit has no way to answer, or that need none, would count as unanswered for ever
    const rows = found.filter((r) => r.repliedAt || !/"(readonly|done)":true/.test(r.meta || ''));
    const unanswered = rows.filter((r) => !r.repliedAt).length;
    const answered = rows.filter((r) => r.repliedAt);
    const gaps = answered.map((r) => (r.repliedAt!.getTime() - r.happenedAt.getTime()) / 60000).filter((m) => m >= 0);
    const avg = gaps.length ? Math.round(gaps.reduce((a, b) => a + b, 0) / gaps.length) : null;
    // answered streak = newest messages in a row that were answered (the comment score)
    let streak = 0;
    for (const r of rows) { if (r.repliedAt) streak++; else break; }
    return { total: rows.length, unanswered, answered: answered.length, avgResponseMinutes: avg, answeredStreak: streak, responseRate: rows.length ? Math.round((answered.length / rows.length) * 100) : null };
  }

  // ---- notes on a post ----
  notes(org: string, postId: string) {
    return this._notes.model.postNotes.findMany({ where: { organizationId: org, postId }, orderBy: { createdAt: 'asc' } });
  }
  async addNote(org: string, postId: string, text: string, author?: { id?: string; name?: string }) {
    const body = String(text || '').trim().slice(0, 4000);
    if (!body) throw new Error('Write a note first');
    const mentions = Array.from(new Set((body.match(/@[\w.\-]{2,40}/g) || []).map((m) => m.slice(1))));
    return this._notes.model.postNotes.create({ data: { organizationId: org, postId: String(postId).slice(0, 80), authorId: author?.id, authorName: author?.name, text: body, mentions } });
  }
  removeNote(org: string, id: string) {
    return this._notes.model.postNotes.deleteMany({ where: { id, organizationId: org } });
  }
  async noteCounts(org: string, ids: string[]) {
    const g = await this._notes.model.postNotes.groupBy({ by: ['postId'], where: { organizationId: org, postId: { in: ids.slice(0, 200) } }, _count: { _all: true } });
    return Object.fromEntries(g.map((x) => [x.postId, x._count._all]));
  }

  // ---- followers ----
  // Asked from the networks at most every ten minutes for each account, or every half minute when a person asks for it.
  private _follow = new Map<string, { at: number; got: Followers | null; failed?: boolean }>();
  private async readFollowers(org: string, a: { id: string; providerIdentifier: string }, now = false) {
    if (!TELLS_FOLLOWERS.includes(a.providerIdentifier)) return { at: 0, got: null as Followers | null };
    const had = this._follow.get(a.id);
    if (had && Date.now() - had.at < (now ? 3e4 : 6e5)) return had;
    let r: { at: number; got: Followers | null; failed?: boolean };
    try { const i = await this._inbox.account(org, a.id); r = { at: Date.now(), got: i ? await followersOf(i) : null }; } catch { r = { at: Date.now(), got: had?.got || null, failed: true }; }
    this._follow.set(a.id, r);
    return r;
  }
  async followers(org: string, now = false) {
    const accounts = await this._integrations.model.integration.findMany({ where: { organizationId: org, deletedAt: null, disabled: false }, select: { id: true, name: true, providerIdentifier: true }, orderBy: { createdAt: 'asc' } });
    const read = new Map<string, { got: Followers | null; failed?: boolean }>(), left = [...accounts];
    await Promise.all(Array.from({ length: 6 }, async () => { for (let a = left.shift(); a; a = left.shift()) read.set(a.id, await this.readFollowers(org, a, now)); }));
    const today = day();
    // today's snapshot keeps the newest number; the row itself is made by the daily round
    for (const a of accounts) { const g = read.get(a.id)?.got; if (g && g.word !== 'member') await this._snaps.model.accountSnapshots.updateMany({ where: { integrationId: a.id, day: today, NOT: { followers: g.count } }, data: { followers: g.count } }); }
    const past = await this._snaps.model.accountSnapshots.findMany({ where: { organizationId: org, followers: { not: null }, day: { gte: day(new Date(Date.now() - 31 * 864e5)), lt: today } }, orderBy: { day: 'desc' }, select: { integrationId: true, day: true, followers: true } });
    return accounts.map((a) => {
      const r = read.get(a.id), mine = past.filter((x) => x.integrationId === a.id), last = mine[0], old = mine[mine.length - 1];
      return { id: a.id, name: a.name, platform: a.providerIdentifier, tells: TELLS_FOLLOWERS.includes(a.providerIdentifier), failed: !!r?.failed && !r?.got, count: r?.got?.count ?? null, word: r?.got?.word || 'follower', last: last ? { day: last.day, count: last.followers } : null, month: old ? { day: old.day, count: old.followers } : null };
    });
  }

  // ---- daily snapshots ----
  async snapshotOrg(org: string) {
    const accounts = await this._integrations.model.integration.findMany({ where: { organizationId: org, deletedAt: null, disabled: false } });
    const organization: any = { id: org };
    const today = day();
    let saved = 0;
    for (const a of accounts) {
      let followers: number | null = null;
      const metrics: Record<string, number> = {};
      const told = (await this.readFollowers(org, a)).got;
      if (told && told.word !== 'member') followers = told.count;
      try {
        const m: any[] = await this._integrationService.checkAnalytics(organization, a.id, '7');
        for (const x of Array.isArray(m) ? m : []) {
          const last = [...(x.data || [])].reverse().find((p: any) => p?.total !== undefined);
          if (!last) continue;
          const v = Number(last.total);
          if (!Number.isFinite(v)) continue;
          metrics[String(x.label)] = v;
          if (/follower/i.test(x.label) && followers === null) followers = Math.round(v);
        }
      } catch {}
      const pm = await this._metrics.model.postMetrics.aggregate({ where: { organizationId: org, integrationId: a.id }, _sum: { likes: true, replies: true, reposts: true, views: true }, _count: { _all: true } });
      const data = { followers, likes: pm._sum.likes || 0, replies: pm._sum.replies || 0, reposts: pm._sum.reposts || 0, views: pm._sum.views || 0, posts: pm._count._all, metrics: metrics as any };
      await this._snaps.model.accountSnapshots.upsert({ where: { integrationId_day: { integrationId: a.id, day: today } }, create: { organizationId: org, integrationId: a.id, day: today, ...data }, update: data });
      saved++;
    }
    return { day: today, accounts: saved };
  }
  async orgsWithAccounts() {
    const rows = await this._integrations.model.integration.findMany({ where: { deletedAt: null, disabled: false }, select: { organizationId: true }, distinct: ['organizationId'] });
    return rows.map((r) => r.organizationId);
  }
  // snapshot once per org per UTC day; cheap to call from a timer
  async snapshotAllIfDue() {
    for (const org of await this.orgsWithAccounts()) {
      const done = await this._snaps.model.accountSnapshots.count({ where: { organizationId: org, day: day() } });
      const n = await this._integrations.model.integration.count({ where: { organizationId: org, deletedAt: null, disabled: false } });
      if (done < n) await this.snapshotOrg(org);
    }
  }
  history(org: string, q: { days?: number; integrationId?: string }) {
    const days = Math.min(Math.max(Number(q.days) || 30, 1), 730);
    const from = day(new Date(Date.now() - days * 864e5));
    return this._snaps.model.accountSnapshots.findMany({ where: { organizationId: org, day: { gte: from }, ...(q.integrationId ? { integrationId: q.integrationId } : {}) }, orderBy: { day: 'asc' } });
  }

  // ---- outgoing webhooks ----
  hooks(org: string) {
    return this._hooks.model.webhooks.findMany({ where: { organizationId: org, deletedAt: null, events: { not: null } }, orderBy: { createdAt: 'desc' }, select: { id: true, name: true, url: true, events: true, active: true, lastStatus: true, lastAt: true, secret: true } });
  }
  private checkUrl(url: string) {
    let u: URL;
    try { u = new URL(url); } catch { throw new Error('That is not a web address'); }
    if (!/^https?:$/.test(u.protocol)) throw new Error('Use an http or https address');
    return u.toString();
  }
  async saveHook(org: string, b: { id?: string; name?: string; url?: string; events?: string[]; active?: boolean }) {
    const events = Array.isArray(b.events) ? b.events.filter((e) => HOOK_EVENTS.includes(e)) : undefined;
    const url = b.url ? this.checkUrl(b.url) : undefined;
    if (b.id) {
      await this._hooks.model.webhooks.updateMany({ where: { id: b.id, ...live(org), events: { not: null } }, data: pick({ name: clean(b.name, 80), url, events: events?.join(','), active: typeof b.active === 'boolean' ? b.active : undefined }) });
      return (await this.hooks(org)).find((h) => h.id === b.id);
    }
    if (!url) throw new Error('Add the address to send to');
    if (!events?.length) throw new Error('Pick at least one event');
    return this._hooks.model.webhooks.create({ data: { organizationId: org, name: clean(b.name, 80) || 'Webhook', url, events: events.join(','), secret: 'whsec_' + randomBytes(24).toString('hex'), active: true } });
  }
  removeHook(org: string, id: string) {
    return this._hooks.model.webhooks.updateMany({ where: { id, ...live(org), events: { not: null } }, data: { deletedAt: new Date() } });
  }
  private async post(h: { id: string; url: string; secret: string | null }, event: string, refId: string, data: any) {
    const body = JSON.stringify({ event, id: refId, createdAt: new Date().toISOString(), data });
    const ts = Math.floor(Date.now() / 1000);
    const sig = createHmac('sha256', h.secret || '').update(`${ts}.${body}`).digest('hex');
    let status: number | undefined, error: string | undefined;
    try {
      const r = await fetch(h.url, { method: 'POST', body, headers: { 'content-type': 'application/json', 'user-agent': 'Orbit-Webhooks/1', 'x-orbit-event': event, 'x-orbit-timestamp': String(ts), 'x-orbit-signature': `sha256=${sig}` }, signal: AbortSignal.timeout(10000), ...(process.env.ORBIT_WEBHOOK_ALLOW_PRIVATE === 'true' ? {} : { dispatcher: getSsrfSafeDispatcher() }) } as any);
      status = r.status;
      if (!r.ok) error = `Receiver said ${r.status}`;
    } catch (e: any) { error = String(e?.cause?.message || e?.message || e).slice(0, 200); if (/Blocked IP/i.test(error)) error = 'Private or local addresses are blocked. Use a public address, or set ORBIT_WEBHOOK_ALLOW_PRIVATE=true in .env for a self-hosted receiver.'; }
    await this._hooks.model.webhooks.update({ where: { id: h.id }, data: { lastStatus: status ?? 0, lastAt: new Date() } }).catch(() => {});
    return { status, error };
  }
  async testHook(org: string, id: string) {
    const h = await this._hooks.model.webhooks.findFirst({ where: { id, ...live(org), events: { not: null } } });
    if (!h) throw new Error('Webhook not found');
    return this.post(h, 'test', 'test-' + Date.now(), { message: 'Orbit test event' });
  }
  private async deliver(org: string, event: string, refId: string, data: any, at: Date) {
    const hooks = await this._hooks.model.webhooks.findMany({ where: { organizationId: org, deletedAt: null, active: true, events: { contains: event } } });
    for (const h of hooks) {
      if (!(h.events || '').split(',').includes(event) || at < h.createdAt) continue;
      try {
        await this._deliveries.model.webhookDeliveries.create({ data: { webhookId: h.id, event, refId } });
      } catch { continue; } // already delivered
      const r = await this.post(h, event, refId, data);
      await this._deliveries.model.webhookDeliveries.updateMany({ where: { webhookId: h.id, event, refId }, data: { status: r.status, error: r.error } });
    }
  }
  // Scans for new things since a webhook was created and fires each once. Run from a timer.
  async fireDueEvents() {
    const hooks = await this._hooks.model.webhooks.findMany({ where: { deletedAt: null, active: true, events: { not: null } } });
    for (const org of Array.from(new Set(hooks.map((h) => h.organizationId)))) {
      const mine = hooks.filter((h) => h.organizationId === org);
      const want = (e: string) => mine.some((h) => (h.events || '').split(',').includes(e));
      const since = new Date(Math.max(Math.min(...mine.map((h) => h.createdAt.getTime())), Date.now() - 24 * 3600e3));
      if (want('post.published') || want('post.failed')) {
        const posts = await this._posts.model.post.findMany({ where: { organizationId: org, deletedAt: null, updatedAt: { gte: since }, state: { in: ['PUBLISHED', 'ERROR'] } }, take: 100, select: { id: true, state: true, content: true, publishDate: true, releaseURL: true, error: true, updatedAt: true, integration: { select: { name: true, providerIdentifier: true } } } });
        for (const p of posts) {
          const ev = p.state === 'PUBLISHED' ? 'post.published' : 'post.failed';
          if (!want(ev)) continue;
          await this.deliver(org, ev, p.id, { postId: p.id, account: p.integration?.name, platform: p.integration?.providerIdentifier, content: (p.content || '').replace(/<[^>]*>/g, ' ').slice(0, 1000), url: p.releaseURL, error: p.state === 'ERROR' ? p.error : undefined, publishDate: p.publishDate }, p.updatedAt);
        }
      }
      if (want('approval.needed')) {
        for (const a of await this._approvals.model.approvalRequests.findMany({ where: { organizationId: org, status: 'pending', createdAt: { gte: since } }, take: 100 })) await this.deliver(org, 'approval.needed', a.id, { approvalId: a.id, tool: a.tool, agent: a.agent, summary: a.summary }, a.createdAt);
      }
      if (want('inbox.new')) {
        for (const i of await this._items.model.inboxItems.findMany({ where: { organizationId: org, createdAt: { gte: since }, kind: { in: ['dm', 'comment', 'mention'] } }, take: 100 })) await this.deliver(org, 'inbox.new', i.id, { itemId: i.id, platform: i.platform, kind: i.kind, from: i.author || i.handle, text: i.text, link: i.link }, i.createdAt);
      }
    }
  }
}
