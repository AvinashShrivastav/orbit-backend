import { AuthTokenDetails, PostDetails, PostResponse, SocialProvider } from '@gitroom/nestjs-libraries/integrations/social/social.integrations.interface';
import { SocialAbstract } from '@gitroom/nestjs-libraries/integrations/social.abstract';
import { makeSecureId } from '@gitroom/nestjs-libraries/services/make.secure.id';
import { getSsrfSafeDispatcher } from '@gitroom/nestjs-libraries/dtos/webhooks/ssrf.safe.dispatcher';
import { cleanHttps, farFuture, fetchFile, multipart, safeFetch } from '@gitroom/nestjs-libraries/integrations/social/helpers/chat.common';

// Revolt (now Stoat): bot token (Settings > My Bots) + a channel id the bot can post in.
interface Packed { api: string; autumn: string; token: string; channelId: string; web: string }

export class RevoltProvider extends SocialAbstract implements SocialProvider {
  identifier = 'revolt';
  name = 'Revolt / Stoat';
  override maxConcurrentJob = 3;
  isBetweenSteps = false;
  scopes = [] as string[];
  editor = 'markdown' as const;
  maxLength() { return 2000; }

  async customFields() {
    return [
      { key: 'api', label: 'API URL (blank = https://api.revolt.chat)', validation: `/^(|https:\\/\\/.{3,})$/`, type: 'text' as const },
      { key: 'token', label: 'Bot token', validation: `/^.{10,}$/`, type: 'password' as const },
      { key: 'channel', label: 'Channel id', validation: `/^[0-9A-Za-z]{26}$/`, type: 'text' as const },
    ];
  }
  async generateAuthUrl() { const state = makeSecureId(6); return { url: state, codeVerifier: makeSecureId(10), state }; }
  async refreshToken(): Promise<AuthTokenDetails> { return { refreshToken: '', expiresIn: 0, accessToken: '', id: '', name: '', picture: '', username: '' }; }

  async authenticate(params: { code: string; codeVerifier: string }) {
    const b = JSON.parse(Buffer.from(params.code, 'base64').toString());
    const api = cleanHttps(b.api, 'https://api.revolt.chat');
    if (!api) return 'The API URL must start with https://';
    const token = String(b.token || '').trim(), channelId = String(b.channel || '').trim();
    const H = { 'x-bot-token': token };
    try {
      const root = await safeFetch(api);
      if (!root.ok) return `This does not look like a Revolt server (HTTP ${root.status})`;
      const cfg: any = await root.json();
      const me = await safeFetch(`${api}/users/@me`, { headers: H });
      if (me.status === 401) return 'The server rejected the bot token';
      if (!me.ok) return `Could not read the bot (HTTP ${me.status})`;
      const u: any = await me.json();
      const ch = await safeFetch(`${api}/channels/${channelId}`, { headers: H });
      if (!ch.ok) return 'Channel not found, or the bot is not in that server';
      const c: any = await ch.json();
      const packed: Packed = { api, autumn: cfg?.features?.autumn?.url || '', token, channelId, web: cfg?.app || 'https://stoat.chat' };
      return {
        refreshToken: '', expiresIn: farFuture(), accessToken: JSON.stringify(packed),
        id: `revolt-${channelId}`, name: c.name || channelId, picture: '', username: u.username,
      };
    } catch { return 'Could not reach the server. It must be publicly reachable over https'; }
  }

  private async send(t: Packed, d: PostDetails, replyTo?: string) {
    const attachments: string[] = [];
    if ((d.media || []).length && !t.autumn) throw new Error('Revolt: this server has no file upload service');
    for (const m of (d.media || []).slice(0, 5)) {
      const f = await fetchFile(m.path, 20 * 1024 * 1024);
      const up = await safeFetch(`${t.autumn}/attachments`, { method: 'POST', headers: { 'x-bot-token': t.token }, body: multipart('file', f) });
      if (!up.ok) throw new Error(`Revolt upload failed: HTTP ${up.status}`);
      attachments.push(((await up.json()) as any).id);
    }
    if (!d.message?.trim() && !attachments.length) throw new Error('Revolt: a message needs text or media');
    const res = await this.fetch(`${t.api}/channels/${t.channelId}/messages`, {
      method: 'POST', headers: { 'x-bot-token': t.token, 'Content-Type': 'application/json', 'Idempotency-Key': makeSecureId(20) },
      body: JSON.stringify({ content: d.message || undefined, ...(attachments.length ? { attachments } : {}), ...(replyTo ? { replies: [{ id: replyTo, mention: false }] } : {}) }),
      // @ts-ignore - undici-only option; blocks SSRF to internal IPs
      dispatcher: getSsrfSafeDispatcher(),
    });
    const j: any = await res.json();
    if (!j._id) throw new Error(`Revolt: ${j.type || 'could not send'}`);
    return { id: String(j._id), url: `${t.web}/channel/${t.channelId}/${j._id}` };
  }

  async post(id: string, accessToken: string, details: PostDetails[]): Promise<PostResponse[]> {
    const m = await this.send(JSON.parse(accessToken), details[0]);
    return [{ id: details[0].id, status: 'completed', postId: m.id, releaseURL: m.url }];
  }
  async comment(id: string, postId: string, last: string | undefined, accessToken: string, details: PostDetails[]): Promise<PostResponse[]> {
    const m = await this.send(JSON.parse(accessToken), details[0], last || postId);
    return [{ id: details[0].id, status: 'completed', postId: m.id, releaseURL: m.url }];
  }
}
