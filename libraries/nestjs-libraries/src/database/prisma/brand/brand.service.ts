import { Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { PrismaRepository } from '@gitroom/nestjs-libraries/database/prisma/prisma.service';

const live = (organizationId: string) => ({ organizationId, deletedAt: null as Date | null });
const clean = (v: any, max: number) => (typeof v === 'string' ? v.slice(0, max) : undefined);

// until a team sets its own rules
const ASK_FIRST = ['emailSend', 'profilePictureChange'];

@Injectable()
export class BrandService {
  constructor(
    private _docs: PrismaRepository<'brandDocuments'>,
    private _rules: PrismaRepository<'brandRules'>,
    private _todos: PrismaRepository<'brandTodos'>,
    private _policy: PrismaRepository<'agentPolicies'>,
    private _approvals: PrismaRepository<'approvalRequests'>
  ) {}

  // ---- documents ----
  docs(org: string) {
    return this._docs.model.brandDocuments.findMany({ where: live(org), orderBy: { createdAt: 'desc' }, select: { id: true, title: true, kind: true, usedCount: true, createdAt: true, content: true } });
  }
  saveDoc(org: string, b: { id?: string; title?: string; kind?: string; content?: string }) {
    const data = { title: clean(b.title, 200), kind: clean(b.kind, 40), content: clean(b.content, 200000) };
    if (b.id) return this._docs.model.brandDocuments.updateMany({ where: { id: b.id, ...live(org) }, data: Object.fromEntries(Object.entries(data).filter(([, v]) => v !== undefined)) });
    return this._docs.model.brandDocuments.create({ data: { organizationId: org, title: data.title || 'Untitled', kind: data.kind || 'note', content: data.content || '' } });
  }
  removeDoc(org: string, id: string) {
    return this._docs.model.brandDocuments.updateMany({ where: { id, ...live(org) }, data: { deletedAt: new Date() } });
  }
  // keyword search over documents, rules and persona voices; counts a document as used
  async search(org: string, query: string, limit = 5) {
    const words = query.toLowerCase().split(/\s+/).filter((w) => w.length > 1);
    const docs = await this._docs.model.brandDocuments.findMany({ where: live(org) });
    const scored = docs
      .map((d) => {
        const text = `${d.title} ${d.content}`.toLowerCase();
        return { d, score: words.reduce((s, w) => s + (d.title.toLowerCase().includes(w) ? 3 : 0) + (text.split(w).length - 1), 0) };
      })
      .filter((x) => x.score > 0 || !words.length)
      .sort((a, b) => b.score - a.score)
      .slice(0, limit);
    if (scored.length) await this._docs.model.brandDocuments.updateMany({ where: { id: { in: scored.map((x) => x.d.id) } }, data: { usedCount: { increment: 1 } } });
    return scored.map(({ d }) => {
      const i = Math.max(0, d.content.toLowerCase().indexOf(words[0] || ''));
      return { id: d.id, title: d.title, kind: d.kind, excerpt: d.content.slice(Math.max(0, i - 200), i + 800) };
    });
  }

  // ---- rules ----
  // with a platform: the rules for everyone plus that platform's own rules
  rules(org: string, platform?: string) {
    return this._rules.model.brandRules.findMany({ where: { ...live(org), ...(platform ? { OR: [{ platform: null }, { platform }] } : {}) }, orderBy: { createdAt: 'asc' } });
  }
  saveRule(org: string, b: { id?: string; kind?: string; text?: string; platform?: string | null }) {
    const platform = b.platform === undefined ? undefined : (clean(b.platform, 60) || null);
    const kind = ['do', 'dont', 'tone'].includes(b.kind || '') ? b.kind : undefined;
    const text = clean(b.text, 1000);
    if (b.id) return this._rules.model.brandRules.updateMany({ where: { id: b.id, ...live(org) }, data: { ...(kind ? { kind } : {}), ...(text ? { text } : {}), ...(platform !== undefined ? { platform } : {}) } });
    return this._rules.model.brandRules.create({ data: { organizationId: org, kind: kind || 'do', text: text || '', platform: platform || null } });
  }
  removeRule(org: string, id: string) {
    return this._rules.model.brandRules.updateMany({ where: { id, ...live(org) }, data: { deletedAt: new Date() } });
  }

  // ---- to-dos ----
  todos(org: string) {
    return this._todos.model.brandTodos.findMany({ where: live(org), orderBy: [{ status: 'desc' }, { createdAt: 'desc' }] });
  }
  saveTodo(org: string, b: { id?: string; title?: string; detail?: string; status?: string }) {
    const status = ['open', 'done'].includes(b.status || '') ? b.status : undefined;
    const data = { title: clean(b.title, 300), detail: clean(b.detail, 4000), status };
    if (b.id) return this._todos.model.brandTodos.updateMany({ where: { id: b.id, ...live(org) }, data: Object.fromEntries(Object.entries(data).filter(([, v]) => v !== undefined)) });
    return this._todos.model.brandTodos.create({ data: { organizationId: org, title: data.title || 'Untitled', detail: data.detail, status: 'open' } });
  }
  removeTodo(org: string, id: string) {
    return this._todos.model.brandTodos.updateMany({ where: { id, ...live(org) }, data: { deletedAt: new Date() } });
  }

  // ---- agent policy and approvals ----
  async policy(org: string) {
    const p = await this._policy.model.agentPolicies.findUnique({ where: { organizationId: org } });
    return { blockedTools: p?.blockedTools || [], approvalTools: p ? p.approvalTools : ASK_FIRST, dailyActionLimit: p?.dailyActionLimit ?? null };
  }
  async savePolicy(org: string, b: { blockedTools?: string[]; approvalTools?: string[]; dailyActionLimit?: number | null }) {
    const list = (v?: string[]) => (Array.isArray(v) ? Array.from(new Set(v.filter((x) => typeof x === 'string').map((x) => x.slice(0, 80)))).slice(0, 200) : []);
    const limit = b.dailyActionLimit == null || Number.isNaN(Number(b.dailyActionLimit)) ? null : Math.max(0, Math.floor(Number(b.dailyActionLimit)));
    const data = { blockedTools: list(b.blockedTools), approvalTools: list(b.approvalTools), dailyActionLimit: limit };
    await this._policy.model.agentPolicies.upsert({ where: { organizationId: org }, create: { organizationId: org, ...data }, update: data });
    return this.policy(org);
  }
  approvals(org: string, status?: string) {
    return this._approvals.model.approvalRequests.findMany({ where: { organizationId: org, ...(status ? { status } : {}) }, orderBy: { createdAt: 'desc' }, take: 100 });
  }
  async decide(org: string, id: string, approve: boolean) {
    const r = await this._approvals.model.approvalRequests.updateMany({ where: { id, organizationId: org, status: 'pending' }, data: { status: approve ? 'approved' : 'rejected', decidedAt: new Date() } });
    return r.count > 0;
  }

  // Called before an agent tool runs. Returns null to allow, or why it is stopped.
  async gate(org: string, tool: string, input: any, agent: string, todayCount: () => Promise<number>) {
    const p = await this.policy(org);
    if (p.blockedTools.includes(tool)) return { status: 'blocked', reason: `${tool} is blocked for agents in this workspace.` };
    if (p.dailyActionLimit != null && (await todayCount()) >= p.dailyActionLimit) return { status: 'blocked', reason: `The daily limit of ${p.dailyActionLimit} agent actions is reached.` };
    if (p.approvalTools.includes(tool)) {
      const inputHash = createHash('sha256').update(JSON.stringify(input ?? {})).digest('hex');
      const ok = await this._approvals.model.approvalRequests.findFirst({ where: { organizationId: org, tool, inputHash, status: 'approved' } });
      if (ok) { await this._approvals.model.approvalRequests.update({ where: { id: ok.id }, data: { status: 'used' } }); return null; }
      const open = await this._approvals.model.approvalRequests.findFirst({ where: { organizationId: org, tool, inputHash, status: 'pending' } });
      if (!open) await this._approvals.model.approvalRequests.create({ data: { organizationId: org, tool, inputHash, input: input ?? {}, agent, summary: String(input?.posts?.[0]?.value?.[0]?.content || input?.content || '').replace(/<[^>]*>/g, ' ').slice(0, 300) || undefined } });
      return { status: 'held', reason: 'A person must approve this first. It is waiting on the Approvals page. Ask again after it is approved.' };
    }
    return null;
  }
}
