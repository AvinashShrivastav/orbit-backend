import { AuthTokenDetails, PostDetails, PostResponse, SocialProvider } from '@gitroom/nestjs-libraries/integrations/social/social.integrations.interface';
import { SocialAbstract } from '@gitroom/nestjs-libraries/integrations/social.abstract';
import { makeSecureId } from '@gitroom/nestjs-libraries/services/make.secure.id';
import { getSsrfSafeDispatcher } from '@gitroom/nestjs-libraries/dtos/webhooks/ssrf.safe.dispatcher';
import { farFuture, safeFetch } from '@gitroom/nestjs-libraries/integrations/social/helpers/chat.common';

// Webex: bot access token (developer.webex.com > My Webex Apps > Create a Bot) + a space the bot is in.
// Bot tokens do not expire. Webex takes only one attached file per message.
interface Packed { token: string; roomId: string }
const API = 'https://webexapis.com/v1';

export class WebexProvider extends SocialAbstract implements SocialProvider {
  identifier = 'webex';
  name = 'Webex';
  override maxConcurrentJob = 3;
  isBetweenSteps = false;
  scopes = [] as string[];
  editor = 'markdown' as const;
  maxLength() { return 7000; }

  async customFields() {
    return [
      { key: 'token', label: 'Bot access token', validation: `/^.{20,}$/`, type: 'password' as const },
      { key: 'roomId', label: 'Space (room) id', validation: `/^.{20,}$/`, type: 'text' as const },
    ];
  }
  async generateAuthUrl() { const state = makeSecureId(6); return { url: state, codeVerifier: makeSecureId(10), state }; }
  async refreshToken(): Promise<AuthTokenDetails> { return { refreshToken: '', expiresIn: 0, accessToken: '', id: '', name: '', picture: '', username: '' }; }

  async authenticate(params: { code: string; codeVerifier: string }) {
    const b = JSON.parse(Buffer.from(params.code, 'base64').toString());
    const token = String(b.token || '').trim(), roomId = String(b.roomId || '').trim();
    const H = { Authorization: `Bearer ${token}` };
    try {
      const me = await safeFetch(`${API}/people/me`, { headers: H });
      if (me.status === 401) return 'Webex rejected the access token';
      if (!me.ok) return `Webex returned HTTP ${me.status}`;
      const u: any = await me.json();
      const room = await safeFetch(`${API}/rooms/${encodeURIComponent(roomId)}`, { headers: H });
      if (!room.ok) return 'Space not found. Add the bot to the space first, then copy its id';
      const r: any = await room.json();
      const packed: Packed = { token, roomId };
      return {
        refreshToken: '', expiresIn: farFuture(), accessToken: JSON.stringify(packed),
        id: `webex-${roomId}`, name: r.title || 'Webex space', picture: u.avatar || '', username: u.displayName || u.emails?.[0] || 'bot',
      };
    } catch { return 'Could not reach Webex'; }
  }

  private async send(t: Packed, d: PostDetails, parentId?: string) {
    const media = d.media || [];
    const first = media[0];
    const res = await this.fetch(`${API}/messages`, {
      method: 'POST', headers: { Authorization: `Bearer ${t.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        roomId: t.roomId,
        markdown: (d.message || (first ? first.alt || ' ' : '')) + media.slice(1).map((m) => `\n\n[${m.alt || 'attachment'}](${m.path})`).join(''),
        ...(first ? { files: [first.path] } : {}),
        ...(parentId ? { parentId } : {}),
      }),
      // @ts-ignore - undici-only option; blocks SSRF to internal IPs
      dispatcher: getSsrfSafeDispatcher(),
    });
    const j: any = await res.json();
    if (!j.id) throw new Error(`Webex: ${j.message || 'could not send'}`);
    const space = Buffer.from(String(j.roomId), 'base64').toString().split('/').pop();
    return { id: String(j.id), url: `https://web.webex.com/spaces/${space}` };
  }

  async post(id: string, accessToken: string, details: PostDetails[]): Promise<PostResponse[]> {
    const m = await this.send(JSON.parse(accessToken), details[0]);
    return [{ id: details[0].id, status: 'completed', postId: m.id, releaseURL: m.url }];
  }
  async comment(id: string, postId: string, last: string | undefined, accessToken: string, details: PostDetails[]): Promise<PostResponse[]> {
    const m = await this.send(JSON.parse(accessToken), details[0], postId);
    return [{ id: details[0].id, status: 'completed', postId: m.id, releaseURL: m.url }];
  }
}
