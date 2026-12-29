import { HttpException, Injectable } from '@nestjs/common';
import { PrismaRepository } from '@gitroom/nestjs-libraries/database/prisma/prisma.service';
import { AuthService } from '@gitroom/helpers/auth/auth.service';
import { EncryptionService } from '@gitroom/nestjs-libraries/services/encryption.service';
import {
  graph,
  mediaMessage,
  normalizeNumber,
  parseVariables,
  safeEqual,
  send,
  signatureValid,
  splitRecipients,
  templateMessage,
  textMessage,
  WhatsappApiError,
  WhatsappCreds,
} from '@gitroom/nestjs-libraries/integrations/social/helpers/whatsapp.api';

const bad = (message: string, status = 400) => new HttpException(message, status);

export interface SendInput {
  mode: 'template' | 'text';
  to: string;
  templateName?: string;
  language?: string;
  variables?: string;
  text?: string;
  mediaUrl?: string;
  mediaType?: 'image' | 'video' | 'document';
}

// a person typing in the chat has 24 hours for free text, outside it only templates go out
const describe = (m: any): { text: string; type: string } => {
  const t = m.type as string;
  if (t === 'text') return { text: m.text?.body || '', type: t };
  if (t === 'button') return { text: m.button?.text || '', type: t };
  if (t === 'interactive') return { text: m.interactive?.button_reply?.title || m.interactive?.list_reply?.title || '', type: t };
  if (t === 'reaction') return { text: `Reacted ${m.reaction?.emoji || ''}`.trim(), type: t };
  if (t === 'location') return { text: `Location: ${m.location?.latitude}, ${m.location?.longitude}`, type: t };
  if (['image', 'video', 'audio', 'document', 'sticker'].includes(t)) {
    const caption = m[t]?.caption || m[t]?.filename || '';
    return { text: `[${t}]${caption ? ' ' + caption : ''}`, type: t };
  }
  return { text: `[${t || 'message'}]`, type: t || 'unknown' };
};

@Injectable()
export class WhatsappService {
  constructor(
    private _integrations: PrismaRepository<'integration'>,
    private _items: PrismaRepository<'inboxItems'>,
    private _encryption: EncryptionService
  ) {}

  // ---- the stored connection ----
  private details(i: { customInstanceDetails: string | null }) {
    try {
      return i.customInstanceDetails ? JSON.parse(AuthService.fixedDecryption(i.customInstanceDetails)) : {};
    } catch {
      return {};
    }
  }
  private async creds(i: any): Promise<WhatsappCreds> {
    const d = this.details(i);
    // the token is stored encrypted
    return { accessToken: await this._encryption.decrypt(i.token), businessAccountId: String(d.businessAccountId || ''), phoneNumberId: i.internalId, appSecret: d.appSecret, verifyToken: d.verifyToken };
  }
  private async account(org: string, id: string) {
    const i = await this._integrations.model.integration.findFirst({ where: { id, organizationId: org, providerIdentifier: 'whatsapp', deletedAt: null } });
    if (!i) throw bad('WhatsApp account not found', 404);
    return { i, c: await this.creds(i) };
  }
  private wrap<T>(run: () => Promise<T>) {
    return run().catch((e) => {
      if (e instanceof WhatsappApiError) throw bad(e.message, e.tokenProblem ? 401 : 400);
      throw e;
    });
  }

  // never returns a token or the app secret: the screen needs the webhook details only
  async accounts(org: string) {
    const rows = await this._integrations.model.integration.findMany({ where: { organizationId: org, providerIdentifier: 'whatsapp', deletedAt: null }, select: { id: true, name: true, internalId: true, profile: true, disabled: true, refreshNeeded: true, customInstanceDetails: true, picture: true } });
    const base = String(process.env.PUBLIC_API_URL || process.env.NEXT_PUBLIC_BACKEND_URL || '').replace(/\/$/, '');
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      number: r.profile || r.internalId,
      picture: r.picture,
      disabled: r.disabled,
      needsReconnect: r.refreshNeeded,
      webhook: { url: `${base}/whatsapp-webhook`, verifyToken: this.details(r).verifyToken || '' },
    }));
  }

  // ---- templates ----
  templates(org: string, id: string) {
    return this.wrap(async () => {
      const { c } = await this.account(org, id);
      const r = await graph<{ data: any[] }>(c.accessToken, 'GET', `/${c.businessAccountId}/message_templates?fields=name,status,category,language,components,rejected_reason&limit=100`);
      return r.data.map((t) => ({
        name: t.name,
        status: t.status,
        category: t.category,
        language: t.language,
        rejectedReason: t.rejected_reason && t.rejected_reason !== 'NONE' ? t.rejected_reason : undefined,
        body: t.components?.find((x: any) => x.type === 'BODY')?.text || '',
        header: t.components?.find((x: any) => x.type === 'HEADER')?.format || undefined,
        variables: (String(t.components?.find((x: any) => x.type === 'BODY')?.text || '').match(/\{\{\d+\}\}/g) || []).length,
      }));
    });
  }

  createTemplate(org: string, id: string, b: { name: string; category: string; language: string; body: string; header?: string; footer?: string; examples?: string[]; buttons?: { text: string; url?: string }[] }) {
    const name = String(b.name || '').trim();
    // Meta only takes lowercase letters, digits and underscores
    if (!/^[a-z0-9_]{1,512}$/.test(name)) throw bad('Template names use lowercase letters, numbers and underscores only');
    if (!['MARKETING', 'UTILITY', 'AUTHENTICATION'].includes(b.category)) throw bad('Choose MARKETING, UTILITY or AUTHENTICATION');
    const body = String(b.body || '').trim();
    if (!body) throw bad('Write the template body');
    const slots = body.match(/\{\{\d+\}\}/g) || [];
    const examples = (b.examples || []).map(String);
    if (slots.length && examples.length < slots.length) throw bad(`The body has ${slots.length} variables, give an example value for each (Meta reviews them)`);
    const components: any[] = [];
    if (b.header?.trim()) components.push({ type: 'HEADER', format: 'TEXT', text: b.header.trim() });
    components.push({ type: 'BODY', text: body, ...(slots.length ? { example: { body_text: [examples.slice(0, slots.length)] } } : {}) });
    if (b.footer?.trim()) components.push({ type: 'FOOTER', text: b.footer.trim() });
    const buttons = (b.buttons || []).filter((x) => x.text?.trim()).slice(0, 3).map((x) => (x.url ? { type: 'URL', text: x.text.trim(), url: x.url.trim() } : { type: 'QUICK_REPLY', text: x.text.trim() }));
    if (buttons.length) components.push({ type: 'BUTTONS', buttons });
    return this.wrap(async () => {
      const { c } = await this.account(org, id);
      const r = await graph<{ id: string; status: string; category: string }>(c.accessToken, 'POST', `/${c.businessAccountId}/message_templates`, { name, category: b.category, language: b.language || 'en_US', components });
      return { id: r.id, status: r.status, category: r.category };
    });
  }

  deleteTemplate(org: string, id: string, name: string) {
    return this.wrap(async () => {
      const { c } = await this.account(org, id);
      await graph(c.accessToken, 'DELETE', `/${c.businessAccountId}/message_templates?name=${encodeURIComponent(name)}`);
      return { deleted: name };
    });
  }

  // ---- sending now (scheduled sends go through the post workflow instead) ----
  sendNow(org: string, id: string, b: SendInput) {
    const { valid, invalid } = splitRecipients(b.to);
    if (!valid.length) throw bad('Add at least one phone number in international form, like +14155550123');
    if (valid.length > 100) throw bad('Send to at most 100 numbers at a time here. Schedule a post for larger lists.');
    if (b.mode === 'template' && !b.templateName) throw bad('Choose a template');
    if (b.mode === 'text' && !String(b.text || '').trim() && !b.mediaUrl) throw bad('Write a message');
    return this.wrap(async () => {
      const { i, c } = await this.account(org, id);
      const sent: { to: string; id: string }[] = [];
      const failed: { to: string; error: string }[] = [];
      for (const to of valid) {
        try {
          const media = b.mediaUrl ? { type: b.mediaType || 'image', path: b.mediaUrl } : undefined;
          const payload = b.mode === 'template' ? templateMessage(to, b.templateName!, b.language || 'en_US', parseVariables(b.variables), media as any) : media ? mediaMessage(to, media as any, b.text) : textMessage(to, String(b.text));
          const wamid = await send(c, payload);
          sent.push({ to, id: wamid });
          await this.remember(org, i.id, to, wamid, 'sent', b.mode === 'template' ? `[template ${b.templateName}]${b.variables ? ' ' + b.variables : ''}` : String(b.text || '[media]'));
        } catch (e: any) {
          if (e instanceof WhatsappApiError && e.tokenProblem) throw e;
          failed.push({ to, error: e?.message || 'failed' });
        }
      }
      return { sent: sent.length, failed, skipped: invalid };
    });
  }

  // ---- the conversation ----
  private async remember(org: string, integrationId: string, to: string, wamid: string, kind: 'sent' | 'dm', text: string, extra: { author?: string; at?: Date; meta?: any } = {}) {
    if (!wamid) return;
    await this._items.model.inboxItems
      .create({ data: { organizationId: org, integrationId, platform: 'whatsapp', kind, externalId: wamid, author: extra.author, handle: to, text, threadRef: to, meta: extra.meta ? JSON.stringify(extra.meta) : null, happenedAt: extra.at || new Date(), readAt: kind === 'sent' ? new Date() : null } })
      .catch(() => undefined);
  }

  async reply(org: string, integrationId: string, to: string, text: string) {
    return this.wrap(async () => {
      const { c } = await this.account(org, integrationId);
      const wamid = await send(c, textMessage(to, text));
      await this.remember(org, integrationId, to, wamid, 'sent', text);
      return { id: wamid };
    });
  }

  async conversations(org: string, id: string) {
    await this.account(org, id);
    const rows = await this._items.model.inboxItems.findMany({ where: { organizationId: org, integrationId: id, platform: 'whatsapp', kind: { in: ['dm', 'sent'] } }, orderBy: { happenedAt: 'desc' }, take: 1500 });
    const map = new Map<string, any>();
    for (const r of rows) {
      const key = r.threadRef || r.handle || '';
      const cur = map.get(key) || { number: key, name: undefined as string | undefined, last: r.text, at: r.happenedAt, lastFrom: r.kind === 'sent' ? 'us' : 'them', unread: 0, lastIncomingAt: undefined as Date | undefined };
      if (r.kind === 'dm') {
        if (!cur.name && r.author) cur.name = r.author;
        if (!r.readAt) cur.unread++;
        if (!cur.lastIncomingAt) cur.lastIncomingAt = r.happenedAt;
      }
      map.set(key, cur);
    }
    const day = 24 * 3600 * 1000;
    return [...map.values()].map((c) => ({ ...c, canReplyFreely: !!c.lastIncomingAt && Date.now() - new Date(c.lastIncomingAt).getTime() < day }));
  }

  async thread(org: string, id: string, number: string) {
    await this.account(org, id);
    const n = normalizeNumber(number);
    if (!n) throw bad('Not a phone number');
    const rows = await this._items.model.inboxItems.findMany({ where: { organizationId: org, integrationId: id, platform: 'whatsapp', threadRef: n, kind: { in: ['dm', 'sent', 'status'] } }, orderBy: { happenedAt: 'asc' }, take: 300 });
    await this._items.model.inboxItems.updateMany({ where: { organizationId: org, integrationId: id, platform: 'whatsapp', threadRef: n, kind: 'dm', readAt: null }, data: { readAt: new Date() } });
    return rows.map((r) => ({ id: r.id, from: r.kind === 'dm' ? 'them' : r.kind === 'sent' ? 'us' : 'status', text: r.text, at: r.happenedAt, author: r.author, media: this.mediaOf(r.meta) }));
  }

  private mediaOf(meta: string | null) {
    try {
      const m = meta ? JSON.parse(meta) : {};
      return m.mediaId ? { type: String(m.type || ''), mediaId: String(m.mediaId), mime: String(m.mime || '') } : undefined;
    } catch {
      return undefined;
    }
  }

  // A picture someone sent: Meta keeps it behind the account's token, so it is fetched here and handed on. Only ids that arrived in this account's chats are served.
  async media(org: string, id: string, mediaId: string) {
    const { c } = await this.account(org, id);
    const known = await this._items.model.inboxItems.findFirst({ where: { organizationId: org, integrationId: id, platform: 'whatsapp', meta: { contains: `"mediaId":"${mediaId.replace(/[^0-9A-Za-z_-]/g, '')}"` } }, select: { id: true } });
    if (!known) throw bad('Media not found', 404);
    const info = await this.wrap(() => graph<{ url?: string; mime_type?: string; file_size?: number }>(c.accessToken, 'GET', `/${mediaId.replace(/[^0-9A-Za-z_-]/g, '')}`));
    if (!info.url || !/^https:\/\//.test(info.url)) throw bad('Meta gave no file for this message', 404);
    if ((info.file_size || 0) > 25 * 1024 * 1024) throw bad('File is too large to show', 413);
    const r = await fetch(info.url, { headers: { Authorization: `Bearer ${c.accessToken}` }, signal: AbortSignal.timeout(30000) });
    if (!r.ok) throw bad('Meta no longer has this file', 404);
    return { data: Buffer.from(await r.arrayBuffer()), mime: info.mime_type || r.headers.get('content-type') || 'application/octet-stream' };
  }

  // ---- what Meta calls ----
  // Meta checks the address once when the webhook is saved
  async handshake(mode: string, token: string, challenge: string) {
    if (mode !== 'subscribe' || !token) return undefined;
    const rows = await this._integrations.model.integration.findMany({ where: { providerIdentifier: 'whatsapp', deletedAt: null }, select: { customInstanceDetails: true } });
    return rows.some((r) => safeEqual(String(this.details(r).verifyToken || ''), token)) ? challenge : undefined;
  }

  // Never throws: Meta repeats a webhook that is answered with an error
  async ingest(raw: Buffer, signature: string | undefined) {
    try {
      const payload = JSON.parse(raw.toString('utf8'));
      const changes = (payload.entry || []).flatMap((e: any) => e.changes || []);
      const phoneIds = [...new Set<string>(changes.map((c: any) => c.value?.metadata?.phone_number_id).filter(Boolean))];
      if (!phoneIds.length) return { stored: 0 };
      // the payload is only trusted for the accounts whose app secret signed it
      const accounts = await this._integrations.model.integration.findMany({ where: { providerIdentifier: 'whatsapp', deletedAt: null, internalId: { in: phoneIds } } });
      let stored = 0;
      for (const i of accounts) {
        const c = await this.creds(i);
        if (!c.appSecret || !signatureValid(raw, signature, c.appSecret)) continue;
        for (const ch of changes) {
          const v = ch.value || {};
          if (v.metadata?.phone_number_id !== i.internalId) continue;
          const names = new Map<string, string>((v.contacts || []).map((x: any) => [x.wa_id, x.profile?.name]));
          for (const m of v.messages || []) {
            const d = describe(m);
            const exists = await this._items.model.inboxItems.findUnique({ where: { integrationId_externalId: { integrationId: i.id, externalId: m.id } } });
            if (exists) continue;
            await this._items.model.inboxItems.create({ data: { organizationId: i.organizationId, integrationId: i.id, platform: 'whatsapp', kind: 'dm', externalId: m.id, author: names.get(m.from) || m.from, handle: m.from, text: d.text, threadRef: m.from, meta: JSON.stringify({ type: d.type, mediaId: m[m.type]?.id, mime: m[m.type]?.mime_type }), happenedAt: new Date(Number(m.timestamp) * 1000) } });
            stored++;
          }
          // a message that could not be delivered says why (for example outside the 24 hour window)
          for (const st of v.statuses || []) {
            if (st.status !== 'failed') continue;
            const reason = st.errors?.[0]?.title || st.errors?.[0]?.message || 'not delivered';
            await this._items.model.inboxItems
              .create({ data: { organizationId: i.organizationId, integrationId: i.id, platform: 'whatsapp', kind: 'status', externalId: `${st.id}:failed`, handle: st.recipient_id, text: `Not delivered: ${reason}`, threadRef: st.recipient_id, happenedAt: new Date(Number(st.timestamp) * 1000) } })
              .then(() => stored++)
              .catch(() => undefined);
          }
        }
      }
      return { stored };
    } catch (e: any) {
      console.error('whatsapp webhook failed', e?.message);
      return { stored: 0 };
    }
  }
}
