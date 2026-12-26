import { AuthTokenDetails, PostDetails, PostResponse, SocialProvider } from '@gitroom/nestjs-libraries/integrations/social/social.integrations.interface';
import { SocialAbstract } from '@gitroom/nestjs-libraries/integrations/social.abstract';
import { makeSecureId } from '@gitroom/nestjs-libraries/services/make.secure.id';
import { getSsrfSafeDispatcher } from '@gitroom/nestjs-libraries/dtos/webhooks/ssrf.safe.dispatcher';
import { cleanHttps, farFuture, fetchFile, multipart, safeFetch } from '@gitroom/nestjs-libraries/integrations/social/helpers/chat.common';

// Mattermost: personal access token or bot token + team name + channel name.
interface Packed { site: string; token: string; team: string; channelId: string }

export class MattermostProvider extends SocialAbstract implements SocialProvider {
  identifier = 'mattermost';
  name = 'Mattermost';
  override maxConcurrentJob = 3;
  isBetweenSteps = false;
  scopes = [] as string[];
  editor = 'markdown' as const;
  maxLength() { return 16383; }

  async customFields() {
    return [
      { key: 'site', label: 'Mattermost URL', validation: `/^https:\\/\\/.{3,}$/`, type: 'text' as const },
      { key: 'token', label: 'Bot or personal access token', validation: `/^.{10,}$/`, type: 'password' as const },
      { key: 'team', label: 'Team name (from the URL)', validation: `/^[\\w-]{1,60}$/`, type: 'text' as const },
      { key: 'channel', label: 'Channel name (from the URL)', validation: `/^[\\w-]{1,60}$/`, type: 'text' as const },
    ];
  }
  async generateAuthUrl() { const state = makeSecureId(6); return { url: state, codeVerifier: makeSecureId(10), state }; }
  async refreshToken(): Promise<AuthTokenDetails> { return { refreshToken: '', expiresIn: 0, accessToken: '', id: '', name: '', picture: '', username: '' }; }

  async authenticate(params: { code: string; codeVerifier: string }) {
    const b = JSON.parse(Buffer.from(params.code, 'base64').toString());
    const site = cleanHttps(b.site);
    if (!site) return 'The Mattermost URL must start with https://';
    const token = String(b.token || '').trim(), team = String(b.team || '').trim(), channel = String(b.channel || '').trim();
    const H = { Authorization: `Bearer ${token}` };
    try {
      const me = await safeFetch(`${site}/api/v4/users/me`, { headers: H });
      if (me.status === 401) return 'Mattermost rejected the access token';
      if (!me.ok) return `This does not look like a Mattermost server (HTTP ${me.status})`;
      const u: any = await me.json();
      const ch = await safeFetch(`${site}/api/v4/teams/name/${encodeURIComponent(team)}/channels/name/${encodeURIComponent(channel)}`, { headers: H });
      if (!ch.ok) return `Channel "${channel}" in team "${team}" was not found, or the token cannot see it`;
      const c: any = await ch.json();
      const packed: Packed = { site, token, team, channelId: c.id };
      return {
        refreshToken: '', expiresIn: farFuture(), accessToken: JSON.stringify(packed),
        id: `mattermost-${new URL(site).host}-${c.id}`, name: c.display_name || channel, picture: '', username: u.username,
      };
    } catch { return 'Could not reach the Mattermost server. It must be publicly reachable over https'; }
  }

  private async send(t: Packed, d: PostDetails, rootId?: string) {
    const file_ids: string[] = [];
    for (const m of (d.media || []).slice(0, 10)) {
      const f = await fetchFile(m.path, 50 * 1024 * 1024);
      const up = await safeFetch(`${t.site}/api/v4/files?channel_id=${t.channelId}&filename=${encodeURIComponent(f.name)}`, {
        method: 'POST', headers: { Authorization: `Bearer ${t.token}` }, body: multipart('files', f),
      });
      if (!up.ok) throw new Error(`Mattermost upload failed: HTTP ${up.status}`);
      file_ids.push(((await up.json()) as any).file_infos[0].id);
    }
    if (!d.message?.trim() && !file_ids.length) throw new Error('Mattermost: a message needs text or media');
    const res = await this.fetch(`${t.site}/api/v4/posts`, {
      method: 'POST', headers: { Authorization: `Bearer ${t.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ channel_id: t.channelId, message: d.message || '', ...(file_ids.length ? { file_ids } : {}), ...(rootId ? { root_id: rootId } : {}) }),
      // @ts-ignore - undici-only option; blocks SSRF to internal IPs
      dispatcher: getSsrfSafeDispatcher(),
    });
    const j: any = await res.json();
    if (!j.id) throw new Error(`Mattermost: ${j.message || 'could not send'}`);
    return { id: String(j.id), url: `${t.site}/${t.team}/pl/${j.id}` };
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
