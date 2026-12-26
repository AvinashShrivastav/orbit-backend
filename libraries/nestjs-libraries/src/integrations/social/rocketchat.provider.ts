import { AuthTokenDetails, PostDetails, PostResponse, SocialProvider } from '@gitroom/nestjs-libraries/integrations/social/social.integrations.interface';
import { SocialAbstract } from '@gitroom/nestjs-libraries/integrations/social.abstract';
import { makeSecureId } from '@gitroom/nestjs-libraries/services/make.secure.id';
import { getSsrfSafeDispatcher } from '@gitroom/nestjs-libraries/dtos/webhooks/ssrf.safe.dispatcher';
import { cleanHttps, farFuture, safeFetch } from '@gitroom/nestjs-libraries/integrations/social/helpers/chat.common';

// Rocket.Chat: personal access token (Profile > Personal Access Tokens) = user id + token.
interface Packed { site: string; uid: string; token: string; channel: string }
const h = (t: { uid: string; token: string }) => ({ 'X-User-Id': t.uid, 'X-Auth-Token': t.token, 'Content-Type': 'application/json' });

export class RocketchatProvider extends SocialAbstract implements SocialProvider {
  identifier = 'rocketchat';
  name = 'Rocket.Chat';
  override maxConcurrentJob = 3;
  isBetweenSteps = false;
  scopes = [] as string[];
  editor = 'markdown' as const;
  maxLength() { return 5000; }

  async customFields() {
    return [
      { key: 'site', label: 'Rocket.Chat URL', validation: `/^https:\\/\\/.{3,}$/`, type: 'text' as const },
      { key: 'uid', label: 'User id (shown when creating the token)', validation: `/^.{5,}$/`, type: 'text' as const },
      { key: 'token', label: 'Personal access token', validation: `/^.{10,}$/`, type: 'password' as const },
      { key: 'channel', label: 'Channel (#general) or group', validation: `/^[#@]?[\\w.-]{1,60}$/`, type: 'text' as const },
    ];
  }
  async generateAuthUrl() { const state = makeSecureId(6); return { url: state, codeVerifier: makeSecureId(10), state }; }
  async refreshToken(): Promise<AuthTokenDetails> { return { refreshToken: '', expiresIn: 0, accessToken: '', id: '', name: '', picture: '', username: '' }; }

  async authenticate(params: { code: string; codeVerifier: string }) {
    const b = JSON.parse(Buffer.from(params.code, 'base64').toString());
    const site = cleanHttps(b.site);
    if (!site) return 'The Rocket.Chat URL must start with https://';
    const uid = String(b.uid || '').trim(), token = String(b.token || '').trim();
    let channel = String(b.channel || '').trim();
    if (!/^[#@]/.test(channel)) channel = `#${channel}`;
    try {
      const me = await safeFetch(`${site}/api/v1/me`, { headers: h({ uid, token }) });
      if (me.status === 401) return 'Rocket.Chat rejected the user id or token';
      if (!me.ok) return `This does not look like a Rocket.Chat server (HTTP ${me.status})`;
      const u: any = await me.json();
      const info = await safeFetch(`${site}/api/v1/channels.info?roomName=${encodeURIComponent(channel.slice(1))}`, { headers: h({ uid, token }) });
      const ig = info.ok ? null : await safeFetch(`${site}/api/v1/groups.info?roomName=${encodeURIComponent(channel.slice(1))}`, { headers: h({ uid, token }) });
      if (!info.ok && !ig?.ok && !channel.startsWith('@')) return `Channel ${channel} was not found, or the user cannot see it`;
      const packed: Packed = { site, uid, token, channel };
      return {
        refreshToken: '', expiresIn: farFuture(), accessToken: JSON.stringify(packed),
        id: `rocketchat-${new URL(site).host}-${channel}`, name: channel, picture: '', username: u.username || uid,
      };
    } catch { return 'Could not reach the Rocket.Chat server. It must be publicly reachable over https'; }
  }

  private async send(t: Packed, d: PostDetails, tmid?: string) {
    const attachments = (d.media || []).map((m) => ({
      title: m.alt || undefined,
      ...(m.type === 'video' ? { video_url: m.path } : m.type === 'audio' ? { audio_url: m.path } : { image_url: m.path }),
    }));
    if (!d.message?.trim() && !attachments.length) throw new Error('Rocket.Chat: a message needs text or media');
    const res = await this.fetch(`${t.site}/api/v1/chat.postMessage`, {
      method: 'POST', headers: h(t),
      body: JSON.stringify({ channel: t.channel, text: d.message, ...(attachments.length ? { attachments } : {}), ...(tmid ? { tmid } : {}) }),
      // @ts-ignore - undici-only option; blocks SSRF to internal IPs
      dispatcher: getSsrfSafeDispatcher(),
    });
    const j: any = await res.json();
    if (!j.success) throw new Error(`Rocket.Chat: ${j.error || 'could not send'}`);
    return { id: String(j.message._id), url: `${t.site}/${t.channel.startsWith('#') ? 'channel' : 'direct'}/${t.channel.slice(1)}?msg=${j.message._id}` };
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
