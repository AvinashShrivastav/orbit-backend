import {
  AuthTokenDetails,
  PostDetails,
  PostResponse,
  SocialProvider,
} from '@gitroom/nestjs-libraries/integrations/social/social.integrations.interface';
import { SocialAbstract } from '@gitroom/nestjs-libraries/integrations/social.abstract';
import dayjs from 'dayjs';
import { makeSecureId } from '@gitroom/nestjs-libraries/services/make.secure.id';
import { MataroaSettingsDto } from '@gitroom/nestjs-libraries/dtos/posts/providers-settings/mataroa.settings.dto';

const API = 'https://mataroa.blog/api';

export class MataroaProvider extends SocialAbstract implements SocialProvider {
  identifier = 'mataroa';
  name = 'Mataroa';
  isBetweenSteps = false;
  scopes = [] as string[];
  editor = 'markdown' as const;
  dto = MataroaSettingsDto;
  maxLength() {
    return 100000;
  }

  async generateAuthUrl() {
    const state = makeSecureId(6);
    return { url: state, codeVerifier: makeSecureId(10), state };
  }

  async refreshToken(): Promise<AuthTokenDetails> {
    return { refreshToken: '', expiresIn: 0, accessToken: '', id: '', name: '', picture: '', username: '' };
  }

  async customFields() {
    return [
      { key: 'apiKey', label: 'API key', validation: `/^.{10,}$/`, type: 'password' as const },
      { key: 'blogName', label: 'Blog name (label only, optional)', validation: `/^.{0,64}$/`, type: 'text' as const },
    ];
  }

  async authenticate(params: { code: string; codeVerifier: string; refresh?: string }) {
    const body = JSON.parse(Buffer.from(params.code, 'base64').toString());
    const key = (body.apiKey || '').trim();
    try {
      const res = await fetch(`${API}/posts/`, { headers: { Authorization: `Bearer ${key}` } });
      if (res.status === 401 || res.status === 403) return 'Mataroa rejected the API key';
      if (!res.ok) return 'Could not read your Mataroa blog';
      const data = await res.json();
      if (data?.ok === false) return 'Mataroa rejected the API key';
      // Mataroa has no profile endpoint: derive the blog host from an existing post URL if any
      let host = '';
      try {
        host = new URL(data?.post_list?.[0]?.url).host;
      } catch {}
      const label = (body.blogName || '').trim() || host || 'Mataroa blog';
      return {
        refreshToken: '',
        expiresIn: dayjs().add(100, 'years').unix() - dayjs().unix(),
        accessToken: key,
        id: `mataroa-${key.slice(0, 12)}`,
        name: label,
        picture: '',
        username: host || label,
      };
    } catch {
      return 'Could not reach Mataroa';
    }
  }

  async post(id: string, accessToken: string, postDetails: PostDetails[]): Promise<PostResponse[]> {
    const first = postDetails?.[0];
    const s = (first?.settings || {}) as MataroaSettingsDto;
    const images = (first.media || [])
      .filter((m) => m.type === 'image' || m.type === 'gif')
      .map((m) => `\n\n![${m.alt || ''}](${m.path})`)
      .join('');

    const payload: Record<string, string> = { title: s.title, body: first.message + images };
    // omitting published_at leaves the post as a draft
    if ((s.status || 'published') === 'published') payload.published_at = dayjs().format('YYYY-MM-DD');

    const res = await this.fetch(`${API}/posts/`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok || data?.ok === false) throw new Error(`Mataroa: ${data?.error || res.status}`);
    return [{ id: first.id, status: 'completed', postId: data.slug, releaseURL: data.url }];
  }
}
