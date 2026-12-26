import { BadRequestException, Injectable } from '@nestjs/common';
import nodemailer from 'nodemailer';
import dns from 'node:dns/promises';
import { PrismaRepository } from '@gitroom/nestjs-libraries/database/prisma/prisma.service';
import { AuthService } from '@gitroom/helpers/auth/auth.service';
import { isBlockedIp } from '@gitroom/nestjs-libraries/dtos/webhooks/webhook.url.validator';
import { BrandService } from '@gitroom/nestjs-libraries/database/prisma/brand/brand.service';

type Smtp = { host: string; port: number; user: string; pass: string };
type SendInput = { kind?: string; from?: string; subject?: string; body?: string; tags?: string[]; to?: string[]; sendAt?: string };
const PORTS = [25, 465, 587, 2525];
const EMAIL = /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;]{2,}$/;
const str = (v: any, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const oneLine = (v: any, max: number) => str(v, max).replace(/[\r\n]+/g, ' ');
const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const tagsOf = (v: any) => (Array.isArray(v) ? [...new Set(v.map((t) => str(t, 40).toLowerCase()).filter(Boolean))].slice(0, 20) : []);

@Injectable()
export class EmailOutreachService {
  private _busy = false;
  constructor(
    private _sender: PrismaRepository<'emailSender'>,
    private _contacts: PrismaRepository<'emailContacts'>,
    private _messages: PrismaRepository<'emailMessages'>,
    private _deliveries: PrismaRepository<'emailDeliveries'>,
    private _brand: BrandService
  ) {}

  // ---- the mailbox ----
  async overview(org: string) {
    const [s, contacts, unsubscribed, today] = await Promise.all([
      this._sender.model.emailSender.findUnique({ where: { organizationId: org } }),
      this._contacts.model.emailContacts.count({ where: { organizationId: org, unsubscribedAt: null } }),
      this._contacts.model.emailContacts.count({ where: { organizationId: org, unsubscribedAt: { not: null } } }),
      this.sentToday(org),
    ]);
    if (!s) return { sender: null, contacts, unsubscribed, sentToday: today };
    const { host, port, user } = this.open(s.secret);
    const { secret, ...safe } = s;
    return { sender: { ...safe, host, port, user }, contacts, unsubscribed, sentToday: today };
  }

  async saveSender(org: string, b: any) {
    const old = await this._sender.model.emailSender.findUnique({ where: { organizationId: org } });
    const smtp: Smtp = {
      host: str(b.host, 200).toLowerCase(),
      port: Number(b.port) || 587,
      user: str(b.user, 200),
      pass: typeof b.pass === 'string' && b.pass ? b.pass.slice(0, 500) : '',
    };
    if (!smtp.pass && old) {
      const was = this.open(old.secret);
      // a saved password only goes back to the server it was given for
      if (was.host !== smtp.host || was.user !== smtp.user) throw new BadRequestException('Type the password again for the new server');
      smtp.pass = was.pass;
    }
    const fromEmail = str(b.fromEmail, 200).toLowerCase();
    const replyTo = str(b.replyTo, 200).toLowerCase() || null;
    if (!smtp.host || !smtp.user || !smtp.pass) throw new BadRequestException('Server, login and password are needed');
    if (!EMAIL.test(fromEmail) || (replyTo && !EMAIL.test(replyTo))) throw new BadRequestException('Check the email addresses');
    const otherFrom = [...new Set((Array.isArray(b.otherFrom) ? b.otherFrom : []).map((e: any) => str(e, 200).toLowerCase()).filter(Boolean))].filter((e) => e !== fromEmail).slice(0, 20) as string[];
    const wrong = otherFrom.find((e) => !EMAIL.test(e));
    if (wrong) throw new BadRequestException(`${wrong} is not an email address`);
    // only a file of ours: a foreign address could track or swap what readers see
    const files = `${process.env.FRONTEND_URL}/uploads/`;
    const logo = str(b.logo, 500);
    if (logo && !(logo.startsWith(files) || (process.env.CLOUDFLARE_BUCKET_URL && logo.startsWith(process.env.CLOUDFLARE_BUCKET_URL)))) throw new BadRequestException('Upload the logo in Orbit first');
    await this.check(smtp);
    const data = {
      fromEmail,
      otherFrom,
      fromName: oneLine(b.fromName, 100).replace(/[<>"]/g, '') || fromEmail,
      replyTo,
      logo: logo || null,
      address: str(b.address, 300) || null,
      dailyLimit: Math.min(50000, Math.max(1, Math.floor(Number(b.dailyLimit) || 200))),
      secret: AuthService.fixedEncryption(JSON.stringify(smtp)),
      verifiedAt: new Date(),
      lastError: null as string | null,
    };
    await this._sender.model.emailSender.upsert({ where: { organizationId: org }, create: { organizationId: org, ...data }, update: data });
    if (!old) {
      // agents may write emails, a person lets them go out until told otherwise
      const policy = await this._brand.policy(org);
      if (!policy.approvalTools.includes('emailSend') && !policy.blockedTools.includes('emailSend')) {
        await this._brand.savePolicy(org, { ...policy, approvalTools: [...policy.approvalTools, 'emailSend'] });
      }
    }
    return this.overview(org);
  }

  async removeSender(org: string) {
    await this._messages.model.emailMessages.updateMany({ where: { organizationId: org, status: { in: ['queued', 'paused'] } }, data: { status: 'cancelled' } });
    await this._sender.model.emailSender.deleteMany({ where: { organizationId: org } });
    return { removed: true };
  }

  private open(secret: string): Smtp {
    return JSON.parse(AuthService.fixedDecryption(secret));
  }

  // connects to the address that was checked, so the name cannot point inside our network
  private async transport(smtp: Smtp) {
    if (!PORTS.includes(smtp.port)) throw new BadRequestException(`Use port ${PORTS.join(', ')}`);
    const found = await dns.lookup(smtp.host, { all: true }).catch(() => []);
    const address = found.find((r) => r.family === 4) || found[0];
    if (!address || found.some((r) => isBlockedIp(r.address))) throw new BadRequestException('That mail server cannot be reached');
    return nodemailer.createTransport({
      host: address.address,
      port: smtp.port,
      secure: smtp.port === 465,
      requireTLS: smtp.port !== 465,
      tls: { servername: smtp.host },
      auth: { user: smtp.user, pass: smtp.pass },
      connectionTimeout: 15000,
      greetingTimeout: 15000,
      socketTimeout: 30000,
    });
  }

  private async check(smtp: Smtp) {
    const mail = await this.transport(smtp);
    try {
      await mail.verify();
    } catch (e: any) {
      throw new BadRequestException(e?.code === 'EAUTH' ? 'The mail server refused this login or password' : `The mail server did not accept the connection (${e?.code || 'unknown'})`);
    } finally {
      mail.close();
    }
  }

  // ---- people ----
  async contacts(org: string, b: { search?: string; tag?: string; page?: number }) {
    const search = str(b.search, 100), tag = str(b.tag, 40).toLowerCase();
    const where: any = { organizationId: org, ...(tag ? { tags: { has: tag } } : {}), ...(search ? { OR: [{ email: { contains: search, mode: 'insensitive' } }, { name: { contains: search, mode: 'insensitive' } }] } : {}) };
    const page = Math.max(1, Math.floor(Number(b.page) || 1));
    const [items, total] = await Promise.all([
      this._contacts.model.emailContacts.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (page - 1) * 50, take: 50 }),
      this._contacts.model.emailContacts.count({ where }),
    ]);
    return { items, total, page };
  }

  async addContacts(org: string, b: { people?: { email?: string; name?: string }[]; tags?: string[]; source?: string }) {
    const source = oneLine(b.source, 200);
    if (!source) throw new BadRequestException('Say where these people agreed to get email from you');
    const people = new Map<string, string | null>();
    for (const p of (Array.isArray(b.people) ? b.people : []).slice(0, 5000)) {
      const email = str(p?.email, 200).toLowerCase();
      if (EMAIL.test(email)) people.set(email, oneLine(p?.name, 100) || null);
    }
    if (!people.size) throw new BadRequestException('No valid email addresses found');
    const tags = tagsOf(b.tags);
    // somebody who unsubscribed stays unsubscribed
    const { count } = await this._contacts.model.emailContacts.createMany({ data: [...people].map(([email, name]) => ({ organizationId: org, email, name, tags, source })), skipDuplicates: true });
    if (tags.length && count < people.size) {
      for (const c of await this._contacts.model.emailContacts.findMany({ where: { organizationId: org, email: { in: [...people.keys()] } }, select: { id: true, tags: true } })) {
        const next = [...new Set([...c.tags, ...tags])];
        if (next.length !== c.tags.length) await this._contacts.model.emailContacts.update({ where: { id: c.id }, data: { tags: next } });
      }
    }
    return { added: count, known: people.size - count };
  }

  async removeContact(org: string, id: string) {
    await this._contacts.model.emailContacts.deleteMany({ where: { id, organizationId: org, unsubscribedAt: null } });
    return { removed: true };
  }

  // ---- messages ----
  async messages(org: string) {
    const list = await this._messages.model.emailMessages.findMany({ where: { organizationId: org }, orderBy: { createdAt: 'desc' }, take: 50 });
    const counts = await this._deliveries.model.emailDeliveries.groupBy({ by: ['messageId', 'status'], where: { messageId: { in: list.map((m) => m.id) } }, _count: { _all: true } });
    return list.map((m) => ({ ...m, counts: Object.fromEntries(counts.filter((c) => c.messageId === m.id).map((c) => [c.status, c._count._all])) }));
  }

  async send(org: string, b: SendInput, via: string) {
    const sender = await this._sender.model.emailSender.findUnique({ where: { organizationId: org } });
    if (!sender) throw new BadRequestException('Connect an email account first (More, Email)');
    const subject = oneLine(b.subject, 200), body = str(b.body, 100000);
    if (!subject || !body) throw new BadRequestException('A subject and a text are needed');
    const kind = b.kind === 'direct' ? 'direct' : 'newsletter';
    const from = str(b.from, 200).toLowerCase();
    if (from && from !== sender.fromEmail && !sender.otherFrom.includes(from)) throw new BadRequestException(`Emails can come from: ${[sender.fromEmail, ...sender.otherFrom].join(', ')}`);
    const sendAt = b.sendAt ? new Date(b.sendAt) : new Date();
    if (Number.isNaN(+sendAt)) throw new BadRequestException('The time is not valid');
    let emails: string[];
    if (kind === 'direct') {
      emails = [...new Set((b.to || []).map((e) => str(e, 200).toLowerCase()).filter((e) => EMAIL.test(e)))];
      if (!emails.length || emails.length > 20) throw new BadRequestException('Give 1 to 20 valid addresses');
    } else {
      if (!sender.address) throw new BadRequestException('Add your postal address to the email account first. Newsletters must show it.');
      const tags = tagsOf(b.tags);
      emails = (await this._contacts.model.emailContacts.findMany({ where: { organizationId: org, unsubscribedAt: null, ...(tags.length ? { tags: { hasSome: tags } } : {}) }, select: { email: true } })).map((c) => c.email);
      if (!emails.length) throw new BadRequestException('No contacts match');
    }
    const m = await this._messages.model.emailMessages.create({ data: { organizationId: org, kind, fromEmail: from || null, subject, body, sendAt, via, status: 'preparing' } });
    await this._deliveries.model.emailDeliveries.createMany({ data: emails.map((email) => ({ organizationId: org, messageId: m.id, email })) });
    await this._messages.model.emailMessages.update({ where: { id: m.id }, data: { status: 'queued' } });
    return { id: m.id, people: emails.length, sendAt: sendAt.toISOString(), dailyLimit: sender.dailyLimit };
  }

  // ---- emails from the people who run this Orbit: a welcome, a waitlist confirmation ----
  // TEAM_EMAIL_ORG: the organisation whose email account sends them. TEAM_EMAIL_TEMPLATES: a web folder
  // with <name>.html and <name>.txt; the subject is the page title. Off unless both are set.
  private _templates = new Map<string, { at: number; html: string; text: string; subject: string }>();
  private async template(name: string) {
    const known = this._templates.get(name);
    if (known && known.at > Date.now() - 10 * 60000) return known;
    try {
      const [html, text] = await Promise.all(
        ['html', 'txt'].map(async (type) => {
          const r = await fetch(`${process.env.TEAM_EMAIL_TEMPLATES!.replace(/\/$/, '')}/${name}.${type}`, { signal: AbortSignal.timeout(10000) });
          const body = r.ok ? await r.text() : '';
          // a website that answers every address with its home page would otherwise be mailed out
          if (!body.includes('{{unsubscribe}}')) throw new Error(`The email template ${name}.${type} is missing`);
          return body;
        })
      );
      const subject = (html.match(/<title>([^<]+)<\/title>/)?.[1] || '').trim();
      if (!subject) throw new Error(`The email template ${name}.html has no title`);
      const fresh = { at: Date.now(), html, text, subject };
      this._templates.set(name, fresh);
      return fresh;
    } catch (e) {
      if (known) return known;
      throw e;
    }
  }

  // once per person and kind; never holds up or breaks what the person was doing
  async team(name: 'welcome' | 'waitlist', to: string, values: Record<string, string> = {}) {
    const org = process.env.TEAM_EMAIL_ORG, email = str(to, 200).toLowerCase();
    if (!org || !process.env.TEAM_EMAIL_TEMPLATES || !EMAIL.test(email)) return false;
    try {
      const { subject } = await this.template(name);
      if (!(await this._sender.model.emailSender.findUnique({ where: { organizationId: org }, select: { organizationId: true } }))) return false;
      const sent = await this._messages.model.emailMessages.findMany({ where: { organizationId: org, kind: 'team', via: name }, select: { id: true } });
      if (sent.length && (await this._deliveries.model.emailDeliveries.count({ where: { messageId: { in: sent.map((m) => m.id) }, email } }))) return false;
      const m = await this._messages.model.emailMessages.create({ data: { organizationId: org, kind: 'team', subject, body: JSON.stringify(values), sendAt: new Date(), via: name, status: 'preparing' } });
      await this._deliveries.model.emailDeliveries.create({ data: { organizationId: org, messageId: m.id, email } });
      await this._messages.model.emailMessages.update({ where: { id: m.id }, data: { status: 'queued' } });
      return true;
    } catch (e: any) {
      console.log(`The ${name} email was not sent:`, e?.message);
      return false;
    }
  }

  private async teamMail(m: { via: string | null; body: string }, leave: string, address: string | null) {
    const t = await this.template(m.via!);
    const values: Record<string, string> = { ...JSON.parse(m.body), unsubscribe: leave, address: address || '' };
    const fill = (s: string, safe: (v: string) => string) => s.replace(/\{\{(\w+)\}\}/g, (_, k) => safe(String(values[k] ?? '')));
    return { text: fill(t.text, (v) => v), html: fill(t.html, escape) };
  }

  async setStatus(org: string, id: string, action: string) {
    const [from, to] = action === 'cancel' ? [['queued', 'paused'], 'cancelled'] : [['paused'], 'queued'];
    const { count } = await this._messages.model.emailMessages.updateMany({ where: { id, organizationId: org, status: { in: from } }, data: { status: to, error: null } });
    if (!count) throw new BadRequestException('This email cannot be changed any more');
    return { status: to };
  }

  private sentToday(org: string) {
    return this._deliveries.model.emailDeliveries.count({ where: { organizationId: org, status: 'sent', at: { gte: new Date(Date.now() - 864e5) } } });
  }

  // ---- leaving the list ----
  private leaveUrl(org: string, email: string) {
    const base = (process.env.PUBLIC_API_URL || `${process.env.FRONTEND_URL}/api`).replace(/\/$/, '');
    return `${base}/email-unsubscribe/${AuthService.signJWT({ leave: email, list: org })}`;
  }
  readLeave(token: string): { org: string; email: string } | null {
    try {
      const t = AuthService.verifyJWT(token) as any;
      return typeof t?.leave === 'string' && typeof t?.list === 'string' ? { org: t.list, email: t.leave } : null;
    } catch {
      return null;
    }
  }
  async leave({ org, email }: { org: string; email: string }) {
    await this._contacts.model.emailContacts.upsert({
      where: { organizationId_email: { organizationId: org, email } },
      create: { organizationId: org, email, tags: [], source: 'unsubscribe link', unsubscribedAt: new Date() },
      update: { unsubscribedAt: new Date() },
    });
  }

  // ---- sending, a few at a time ----
  async work() {
    if (this._busy) return;
    this._busy = true;
    try {
      // cut off by a restart: unknown whether it left, and a second copy is worse than none
      await this._deliveries.model.emailDeliveries.updateMany({ where: { status: 'sending', at: { lt: new Date(Date.now() - 10 * 60000) } }, data: { status: 'failed', error: 'Interrupted, not sent again' } });
      const due = await this._messages.model.emailMessages.findMany({ where: { status: 'queued', sendAt: { lte: new Date() } }, orderBy: { sendAt: 'asc' }, take: 5 });
      for (const m of due) await this.sendSome(m).catch((e) => console.log('Email could not be sent', e?.message));
    } finally {
      this._busy = false;
    }
  }

  private async sendSome(m: { id: string; organizationId: string; subject: string; body: string; kind: string; fromEmail: string | null; via: string | null }) {
    const org = m.organizationId;
    const s = await this._sender.model.emailSender.findUnique({ where: { organizationId: org } });
    if (!s) return;
    const room = s.dailyLimit - (await this.sentToday(org));
    if (room <= 0) return;
    const batch = await this._deliveries.model.emailDeliveries.findMany({ where: { messageId: m.id, status: 'queued' }, take: Math.min(25, room) });
    if (!batch.length) {
      await this._messages.model.emailMessages.updateMany({ where: { id: m.id, status: 'queued' }, data: { status: 'sent' } });
      return;
    }
    const gone = new Set((await this._contacts.model.emailContacts.findMany({ where: { organizationId: org, email: { in: batch.map((d) => d.email) }, unsubscribedAt: { not: null } }, select: { email: true } })).map((c) => c.email));
    const mail = await this.transport(this.open(s.secret));
    const set = (id: string, data: any) => this._deliveries.model.emailDeliveries.update({ where: { id }, data });
    try {
      for (const d of batch) {
        // only one worker gets each person
        const { count } = await this._deliveries.model.emailDeliveries.updateMany({ where: { id: d.id, status: 'queued' }, data: { status: 'sending', at: new Date() } });
        if (!count) continue;
        if (gone.has(d.email)) {
          await set(d.id, { status: 'skipped', error: 'Unsubscribed' });
          continue;
        }
        const leave = this.leaveUrl(org, d.email);
        const news = m.kind === 'newsletter';
        const text = m.body.split(/\n{2,}/);
        try {
          const team = m.kind === 'team' ? await this.teamMail(m, leave, s.address) : null;
          await mail.sendMail({
            // an address taken off the account since then is not used any more
            from: { name: (team && process.env.TEAM_EMAIL_NAME) || s.fromName, address: m.fromEmail && s.otherFrom.includes(m.fromEmail) ? m.fromEmail : s.fromEmail },
            to: d.email,
            ...(s.replyTo ? { replyTo: s.replyTo } : {}),
            subject: m.subject,
            text: team ? team.text : news ? `${m.body}\n\n--\n${s.fromName}\n${s.address}\nUnsubscribe: ${leave}` : m.body,
            html: team ? team.html : `<div style="max-width:600px;margin:0 auto;padding:16px;font:16px/1.6 -apple-system,Segoe UI,Arial,sans-serif;color:#101828">${news && s.logo ? `<p style="margin:0 0 24px"><img src="${escape(s.logo)}" alt="${escape(s.fromName)}" width="64" style="display:block;width:64px;height:auto;border:0;border-radius:12px"></p>` : ''}${text.map((p) => `<p style="margin:0 0 16px">${escape(p).replace(/\n/g, '<br>').replace(/https?:\/\/[^\s<]+[^\s<.,;:!?)]/g, (u) => `<a href="${u}">${u}</a>`)}</p>`).join('')}${news ? `<p style="margin:32px 0 0;padding-top:16px;border-top:1px solid #eaecf0;font-size:13px;color:#667085">${escape(s.fromName)}<br>${escape(s.address || '')}<br><a href="${leave}" style="color:#667085">Unsubscribe</a></p>` : ''}</div>`,
            ...(news || team ? { headers: { 'List-Unsubscribe': `<${leave}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' } } : {}),
          });
          await set(d.id, { status: 'sent', at: new Date() });
        } catch (e: any) {
          // the account is the problem, not this person: wait for someone to fix it
          if (['EAUTH', 'ECONNECTION', 'ETIMEDOUT', 'ESOCKET', 'EDNS'].includes(e?.code)) {
            await set(d.id, { status: 'queued', at: null });
            const error = e.code === 'EAUTH' ? 'The mail server refused the login' : 'The mail server could not be reached';
            await this._messages.model.emailMessages.updateMany({ where: { id: m.id, status: 'queued' }, data: { status: 'paused', error } });
            await this._sender.model.emailSender.updateMany({ where: { organizationId: org }, data: { lastError: error } });
            return;
          }
          await set(d.id, { status: 'failed', error: String(e?.response || e?.message || e).slice(0, 200) });
        }
      }
    } finally {
      mail.close();
    }
  }
}
