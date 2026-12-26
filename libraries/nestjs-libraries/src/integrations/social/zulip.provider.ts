import { AuthTokenDetails, PostDetails, PostResponse, SocialProvider } from '@gitroom/nestjs-libraries/integrations/social/social.integrations.interface';
import { SocialAbstract } from '@gitroom/nestjs-libraries/integrations/social.abstract';
import { makeSecureId } from '@gitroom/nestjs-libraries/services/make.secure.id';
import { cleanHttps, farFuture, fetchFile, multipart, safeFetch } from '@gitroom/nestjs-libraries/integrations/social/helpers/chat.common';

// Zulip: bot email + API key (Settings > Bots). Posts to one stream/channel + topic.
interface Packed { site: string; email: string; key: string; stream: string; topic: string }
const basic = (e: string, k: string) => `Basic ${Buffer.from(`${e}:${k}`).toString('base64')}`;

export class ZulipProvider extends SocialAbstract implements SocialProvider {
  identifier = 'zulip';
  name = 'Zulip';
  override maxConcurrentJob = 3;
  isBetweenSteps = false;
  scopes = [] as string[];
  editor = 'markdown' as const;
  maxLength() { return 10000; }

  async customFields() {
    return [
      { key: 'site', label: 'Zulip URL (https://yourorg.zulipchat.com)', validation: `/^https:\\/\\/.{3,}$/`, type: 'text' as const },
      { key: 'email', label: 'Bot email', validation: `/^.+@.+$/`, type: 'text' as const },
      { key: 'key', label: 'Bot API key', validation: `/^.{10,}$/`, type: 'password' as const },
      { key: 'stream', label: 'Channel (stream) name', validation: `/^.{1,60}$/`, type: 'text' as const },
      { key: 'topic', label: 'Topic', validation: `/^.{1,60}$/`, type: 'text' as const },
    ];
  }
  async generateAuthUrl() { const state = makeSecureId(6); return { url: state, codeVerifier: makeSecureId(10), state }; }
  async refreshToken(): Promise<AuthTokenDetails> { return { refreshToken: '', expiresIn: 0, accessToken: '', id: '', name: '', picture: '', username: '' }; }

  async authenticate(params: { code: string; codeVerifier: string }) {
    const b = JSON.parse(Buffer.from(params.code, 'base64').toString());
    const site = cleanHttps(b.site);
    if (!site) return 'The Zulip URL must start with https://';
    const email = String(b.email || '').trim(), key = String(b.key || '').trim();
    const stream = String(b.stream || '').trim(), topic = String(b.topic || 'Orbit').trim();
    try {
      const me = await safeFetch(`${site}/api/v1/users/me`, { headers: { Authorization: basic(email, key) } });
      if (me.status === 401) return 'Zulip rejected the bot email or API key';
      if (!me.ok) return `This does not look like a Zulip server (HTTP ${me.status})`;
      const u: any = await me.json();
      const st = await safeFetch(`${site}/api/v1/get_stream_id?stream=${encodeURIComponent(stream)}`, { headers: { Authorization: basic(email, key) } });
      if (!st.ok) return `Channel "${stream}" was not found, or the bot cannot see it`;
      const packed: Packed = { site, email, key, stream, topic };
      return {
        refreshToken: '', expiresIn: farFuture(), accessToken: JSON.stringify(packed),
        id: `zulip-${new URL(site).host}-${stream}-${topic}`, name: `#${stream} > ${topic}`,
        picture: u.avatar_url || '', username: u.full_name || email,
      };
    } catch { return 'Could not reach the Zulip server. It must be publicly reachable over https'; }
  }

  private async send(t: Packed, d: PostDetails) {
    let content = d.message || '';
    for (const m of d.media || []) {
      const f = await fetchFile(m.path, 25 * 1024 * 1024);
      const up = await safeFetch(`${t.site}/api/v1/user_uploads`, { method: 'POST', headers: { Authorization: basic(t.email, t.key) }, body: multipart('file', f) });
      if (!up.ok) throw new Error(`Zulip upload failed: HTTP ${up.status}`);
      const j: any = await up.json();
      content += `\n\n[${m.alt || f.name}](${j.url || j.uri})`;
    }
    if (!content.trim()) throw new Error('Zulip: a message needs text or media');
    const res = await this.fetch(`${t.site}/api/v1/messages`, {
      method: 'POST',
      headers: { Authorization: basic(t.email, t.key), 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ type: 'stream', to: t.stream, topic: t.topic, content }).toString(),
      // @ts-ignore - undici-only option; blocks SSRF to internal IPs
      dispatcher: (await import('@gitroom/nestjs-libraries/dtos/webhooks/ssrf.safe.dispatcher')).getSsrfSafeDispatcher(),
    });
    const j: any = await res.json();
    if (j.result !== 'success') throw new Error(`Zulip: ${j.msg || 'could not send'}`);
    return { id: String(j.id), url: `${t.site}/#narrow/id/${j.id}` };
  }

  async post(id: string, accessToken: string, details: PostDetails[]): Promise<PostResponse[]> {
    const m = await this.send(JSON.parse(accessToken), details[0]);
    return [{ id: details[0].id, status: 'completed', postId: m.id, releaseURL: m.url }];
  }
  async comment(id: string, postId: string, last: string | undefined, accessToken: string, details: PostDetails[]): Promise<PostResponse[]> {
    const m = await this.send(JSON.parse(accessToken), details[0]); // same topic = same conversation
    return [{ id: details[0].id, status: 'completed', postId: m.id, releaseURL: m.url }];
  }
}
