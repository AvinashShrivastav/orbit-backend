import {
  AuthTokenDetails,
  PostDetails,
  PostResponse,
  SocialProvider,
} from '@gitroom/nestjs-libraries/integrations/social/social.integrations.interface';
import { SocialAbstract } from '@gitroom/nestjs-libraries/integrations/social.abstract';
import dayjs from 'dayjs';
import { makeSecureId } from '@gitroom/nestjs-libraries/services/make.secure.id';
import { QiitaSettingsDto } from '@gitroom/nestjs-libraries/dtos/posts/providers-settings/qiita.settings.dto';

const API = 'https://qiita.com/api/v2';
const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

// Qiita: Japanese developer community. Personal access token with write_qiita scope.
export class QiitaProvider extends SocialAbstract implements SocialProvider {
  identifier = 'qiita';
  name = 'Qiita';
  isBetweenSteps = false;
  scopes = ['write_qiita'] as string[];
  editor = 'markdown' as const;
  dto = QiitaSettingsDto;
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
      { key: 'token', label: 'Access token (needs write_qiita scope)', validation: `/^[a-zA-Z0-9]{20,}$/`, type: 'password' as const },
    ];
  }

  async authenticate(params: { code: string; codeVerifier: string; refresh?: string }) {
    const body = JSON.parse(Buffer.from(params.code, 'base64').toString());
    const token = (body.token || '').trim();
    try {
      const res = await fetch(`${API}/authenticated_user`, { headers: auth(token) });
      if (res.status === 401 || res.status === 403) return 'Qiita rejected the access token';
      if (!res.ok) return 'Could not read your Qiita account';
      const u = await res.json();
      return {
        refreshToken: '',
        expiresIn: dayjs().add(100, 'years').unix() - dayjs().unix(),
        accessToken: token,
        id: `qiita-${u.permanent_id || u.id}`,
        name: u.name || u.id,
        picture: u.profile_image_url || '',
        username: u.id,
      };
    } catch {
      return 'Could not reach Qiita';
    }
  }

  async post(id: string, accessToken: string, postDetails: PostDetails[]): Promise<PostResponse[]> {
    const first = postDetails?.[0];
    const s = (first?.settings || {}) as QiitaSettingsDto;
    const images = (first.media || [])
      .filter((m) => m.type === 'image' || m.type === 'gif')
      .map((m) => `\n\n![${m.alt || ''}](${m.path})`)
      .join('');

    const res = await this.fetch(`${API}/items`, {
      method: 'POST',
      headers: { ...auth(accessToken), 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: s.title,
        body: first.message + images,
        tags: (s.tags || []).map((t) => ({ name: t.label || t.value, versions: [] })),
        private: !!s.private,
        tweet: false,
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(`Qiita: ${data?.message || res.status}`);
    return [{ id: first.id, status: 'completed', postId: data.id, releaseURL: data.url }];
  }
}
