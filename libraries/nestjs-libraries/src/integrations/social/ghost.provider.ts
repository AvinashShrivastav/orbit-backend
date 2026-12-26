import {
  AuthTokenDetails,
  PostDetails,
  PostResponse,
  SocialProvider,
} from '@gitroom/nestjs-libraries/integrations/social/social.integrations.interface';
import { SocialAbstract } from '@gitroom/nestjs-libraries/integrations/social.abstract';
import dayjs from 'dayjs';
import jwt from 'jsonwebtoken';
import { makeSecureId } from '@gitroom/nestjs-libraries/services/make.secure.id';
import { GhostSettingsDto } from '@gitroom/nestjs-libraries/dtos/posts/providers-settings/ghost.settings.dto';
import { markdownToHtml } from '@gitroom/nestjs-libraries/integrations/social/helpers/markdown.to.html';
import { getSsrfSafeDispatcher } from '@gitroom/nestjs-libraries/dtos/webhooks/ssrf.safe.dispatcher';

// Ghost Admin API: key is "<id>:<hex secret>"; each request carries a short-lived HS256 JWT.
const adminToken = (key: string) => {
  const [id, secret] = key.split(':');
  return jwt.sign({}, Buffer.from(secret, 'hex'), {
    keyid: id,
    algorithm: 'HS256',
    expiresIn: '5m',
    audience: '/admin/',
  });
};

const cleanUrl = (u: string) => u.trim().replace(/\/+$/, '');

// accessToken stored as "<siteUrl>|<adminKey>" so post() knows both
const pack = (url: string, key: string) => `${url}|${key}`;
const unpack = (t: string) => {
  const i = t.indexOf('|');
  return { url: t.slice(0, i), key: t.slice(i + 1) };
};

const call = (url: string, key: string, path: string, init: RequestInit = {}) =>
  fetch(`${url}/ghost/api/admin${path}`, {
    ...init,
    headers: {
      Authorization: `Ghost ${adminToken(key)}`,
      'Accept-Version': 'v5.0',
      'Content-Type': 'application/json',
      ...(init.headers || {}),
    },
    // @ts-ignore - undici-only option; blocks SSRF to internal IPs
    dispatcher: getSsrfSafeDispatcher(),
  });

export class GhostProvider extends SocialAbstract implements SocialProvider {
  identifier = 'ghost';
  name = 'Ghost';
  isBetweenSteps = false;
  scopes = [] as string[];
  editor = 'markdown' as const;
  dto = GhostSettingsDto;
  maxLength() {
    return 200000;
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
      { key: 'url', label: 'Admin API URL (https://yourblog.com, or the *.ghost.io address shown on the integration page)', validation: `/^https:\\/\\/.{3,}$/`, type: 'text' as const },
      { key: 'adminKey', label: 'Admin API key (id:secret)', validation: `/^[a-f0-9]{24}:[a-f0-9]{64}$/`, type: 'password' as const },
    ];
  }

  async authenticate(params: { code: string; codeVerifier: string; refresh?: string }) {
    const body = JSON.parse(Buffer.from(params.code, 'base64').toString());
    const url = cleanUrl(body.url || '');
    const key = (body.adminKey || '').trim();
    if (!/^https:\/\//.test(url) || !/^[a-f0-9]{24}:[a-f0-9]{64}$/.test(key)) {
      return 'Enter the https site URL and the Admin API key in id:secret form';
    }
    try {
      const siteRes = await call(url, key, '/site/');
      if (!siteRes.ok) return 'Could not read the Ghost site. Check the URL';
      const { site } = await siteRes.json();
      // /site/ is public and never checks the key, so prove the key with an authenticated call
      const auth = await call(url, key, '/posts/?limit=1&fields=id');
      if (auth.status === 401 || auth.status === 403) return 'Ghost rejected the Admin API key';
      if (!auth.ok) return `Ghost returned HTTP ${auth.status} for this key`;
      const me = await call(url, key, '/users/me/');
      const name = me.ok ? (await me.json())?.users?.[0]?.name : undefined;
      const host = new URL(url).host;
      return {
        refreshToken: '',
        expiresIn: dayjs().add(100, 'years').unix() - dayjs().unix(),
        accessToken: pack(url, key),
        id: `ghost-${host}`,
        name: site?.title || host,
        picture: site?.logo || site?.icon || '',
        username: name || host,
      };
    } catch {
      return 'Could not reach your Ghost site. It must be publicly reachable over https';
    }
  }

  async post(id: string, accessToken: string, postDetails: PostDetails[]): Promise<PostResponse[]> {
    const { url, key } = unpack(accessToken);
    const first = postDetails?.[0];
    const s = (first?.settings || {}) as GhostSettingsDto;

    const firstImage = (first.media || []).find((m) => m.type === 'image' || m.type === 'gif');
    // Ghost's current Admin API takes Lexical natively; `?source=html` is the documented way to
    // send HTML and have Ghost convert it. (The old mobiledoc format is no longer documented.)
    const html = markdownToHtml(first.message);

    const res = await call(url, key, '/posts/?source=html', {
      method: 'POST',
      body: JSON.stringify({
        posts: [
          {
            title: s.title,
            html,
            status: s.status || 'published',
            ...(s.excerpt ? { custom_excerpt: s.excerpt } : {}),
            ...(s.canonical ? { canonical_url: s.canonical } : {}),
            ...(firstImage ? { feature_image: firstImage.path } : {}),
            ...(s.tags?.length ? { tags: s.tags.map((t) => ({ name: t.label || t.value })) } : {}),
          },
        ],
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(`Ghost: ${data?.errors?.[0]?.message || res.status}`);
    const p = data.posts[0];
    return [{ id: first.id, status: 'completed', postId: p.id, releaseURL: p.url }];
  }
}
