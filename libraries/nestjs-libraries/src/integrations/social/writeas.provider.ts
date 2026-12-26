import {
  AuthTokenDetails,
  PostDetails,
  PostResponse,
  SocialProvider,
} from '@gitroom/nestjs-libraries/integrations/social/social.integrations.interface';
import { SocialAbstract } from '@gitroom/nestjs-libraries/integrations/social.abstract';
import dayjs from 'dayjs';
import { makeSecureId } from '@gitroom/nestjs-libraries/services/make.secure.id';
import { WriteasSettingsDto } from '@gitroom/nestjs-libraries/dtos/posts/providers-settings/writeas.settings.dto';
import { getSsrfSafeDispatcher } from '@gitroom/nestjs-libraries/dtos/webhooks/ssrf.safe.dispatcher';

// Write.as and any WriteFreely instance share one API. The password is used once to
// log in; only the access token is stored, packed as "<instance>|<blog alias>|<token>".
const DEFAULT_INSTANCE = 'https://write.as';
const cleanUrl = (u: string) => (u || DEFAULT_INSTANCE).trim().replace(/\/+$/, '');
const pack = (i: string, a: string, t: string) => [i, a, t].join('|');
const unpack = (s: string) => {
  const [instance, alias, ...rest] = s.split('|');
  return { instance, alias, token: rest.join('|') };
};

const call = (instance: string, path: string, init: RequestInit & { token?: string } = {}) => {
  const { token, ...rest } = init;
  return fetch(`${instance}/api${path}`, {
    ...rest,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Token ${token}` } : {}),
    },
    // @ts-ignore - undici-only option; blocks SSRF to internal IPs
    dispatcher: getSsrfSafeDispatcher(),
  });
};

export class WriteasProvider extends SocialAbstract implements SocialProvider {
  identifier = 'writeas';
  name = 'Write.as / WriteFreely';
  isBetweenSteps = false;
  scopes = [] as string[];
  editor = 'markdown' as const;
  dto = WriteasSettingsDto;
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
      { key: 'instance', label: 'Instance URL (blank = https://write.as)', validation: `/^(|https:\\/\\/.{3,})$/`, type: 'text' as const },
      { key: 'username', label: 'Username', validation: `/^.{1,100}$/`, type: 'text' as const },
      { key: 'password', label: 'Password (used once to log in, not stored)', validation: `/^.{1,200}$/`, type: 'password' as const },
      { key: 'blog', label: 'Blog alias (blank = first blog)', validation: `/^.{0,100}$/`, type: 'text' as const },
    ];
  }

  async authenticate(params: { code: string; codeVerifier: string; refresh?: string }) {
    const body = JSON.parse(Buffer.from(params.code, 'base64').toString());
    const instance = cleanUrl(body.instance);
    if (!/^https:\/\//.test(instance)) return 'The instance URL must start with https://';
    try {
      const login = await call(instance, '/auth/login', {
        method: 'POST',
        body: JSON.stringify({ alias: body.username, pass: body.password }),
      });
      const l = await login.json().catch(() => ({}));
      if (!login.ok || !l?.data?.access_token) return l?.error_msg || 'Login failed. Check username and password';
      const token: string = l.data.access_token;
      const username: string = l.data.user?.username || body.username;

      const colRes = await call(instance, '/me/collections', { token });
      const cols = (colRes.ok ? (await colRes.json())?.data : []) || [];
      const wanted = (body.blog || '').trim();
      const col = wanted ? cols.find((c: any) => c.alias === wanted) : cols[0];
      if (wanted && !col) return `No blog with alias "${wanted}" on this account`;
      if (!col) return 'This account has no blog yet. Create one first, then connect';

      const host = new URL(instance).host;
      return {
        refreshToken: '',
        expiresIn: dayjs().add(100, 'years').unix() - dayjs().unix(),
        accessToken: pack(instance, col.alias, token),
        id: `writeas-${host}-${col.alias}`,
        name: col.title || col.alias,
        picture: '',
        username,
      };
    } catch {
      return 'Could not reach the instance. It must be publicly reachable over https';
    }
  }

  async post(id: string, accessToken: string, postDetails: PostDetails[]): Promise<PostResponse[]> {
    const { instance, alias, token } = unpack(accessToken);
    const first = postDetails?.[0];
    const s = (first?.settings || {}) as WriteasSettingsDto;
    const images = (first.media || [])
      .filter((m) => m.type === 'image' || m.type === 'gif')
      .map((m) => `\n\n![${m.alt || ''}](${m.path})`)
      .join('');

    const res = await call(instance, `/collections/${encodeURIComponent(s.collection || alias)}/posts`, {
      method: 'POST',
      token,
      body: JSON.stringify({ body: first.message + images, ...(s.title ? { title: s.title } : {}) }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(`Write.as: ${data?.error_msg || res.status}`);
    const p = data.data;
    const base = p.collection?.url || `${instance}/${s.collection || alias}/`;
    const releaseURL = p.slug ? `${base.replace(/\/?$/, '/')}${p.slug}` : `${instance}/${p.id}`;
    return [{ id: first.id, status: 'completed', postId: p.id, releaseURL }];
  }
}
