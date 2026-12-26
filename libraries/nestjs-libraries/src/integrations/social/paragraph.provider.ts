import {
  AuthTokenDetails,
  PostDetails,
  PostResponse,
  SocialProvider,
} from '@gitroom/nestjs-libraries/integrations/social/social.integrations.interface';
import { SocialAbstract } from '@gitroom/nestjs-libraries/integrations/social.abstract';
import dayjs from 'dayjs';
import { makeSecureId } from '@gitroom/nestjs-libraries/services/make.secure.id';
import { ParagraphSettingsDto } from '@gitroom/nestjs-libraries/dtos/posts/providers-settings/paragraph.settings.dto';

const API = 'https://public.api.paragraph.com/api';
const auth = (key: string) => ({ Authorization: `Bearer ${key}` });

export class ParagraphProvider extends SocialAbstract implements SocialProvider {
  identifier = 'paragraph';
  name = 'Paragraph';
  isBetweenSteps = false;
  scopes = [] as string[];
  editor = 'markdown' as const;
  dto = ParagraphSettingsDto;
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
      { key: 'apiKey', label: 'API key (publication settings)', validation: `/^.{10,}$/`, type: 'password' as const },
    ];
  }

  async authenticate(params: { code: string; codeVerifier: string; refresh?: string }) {
    const body = JSON.parse(Buffer.from(params.code, 'base64').toString());
    const key = (body.apiKey || '').trim();
    try {
      const res = await fetch(`${API}/v1/me`, { headers: auth(key) });
      if (res.status === 401 || res.status === 403) return 'Paragraph rejected the API key';
      if (!res.ok) return 'Could not read your Paragraph publication';
      const me = await res.json();
      return {
        refreshToken: '',
        expiresIn: dayjs().add(100, 'years').unix() - dayjs().unix(),
        accessToken: key,
        id: `paragraph-${me.id}`,
        name: me.name || me.slug,
        picture: me.logoUrl || '',
        username: me.slug || me.name,
      };
    } catch {
      return 'Could not reach Paragraph';
    }
  }

  async post(id: string, accessToken: string, postDetails: PostDetails[]): Promise<PostResponse[]> {
    const first = postDetails?.[0];
    const s = (first?.settings || {}) as ParagraphSettingsDto;
    const cover = (first.media || []).find((m) => m.type === 'image' || m.type === 'gif');

    const res = await this.fetch(`${API}/v1/posts`, {
      method: 'POST',
      headers: { ...auth(accessToken), 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: s.title,
        markdown: first.message,
        status: s.status || 'published',
        sendNewsletter: !!s.sendNewsletter,
        ...(s.subtitle ? { subtitle: s.subtitle } : {}),
        ...(s.categories ? { categories: s.categories } : {}),
        ...(cover ? { imageUrl: cover.path, ...(cover.alt ? { imageAlt: cover.alt } : {}) } : {}),
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(`Paragraph: ${data?.msg || data?.message || res.status}`);

    // the create response has no URL: build it from the publication and post slugs
    let releaseURL = '';
    try {
      const [meRes, postRes] = await Promise.all([
        fetch(`${API}/v1/me`, { headers: auth(accessToken) }),
        fetch(`${API}/v1/posts/${data.id}`, { headers: auth(accessToken) }),
      ]);
      const me = await meRes.json();
      const p = await postRes.json();
      if (p?.slug) {
        releaseURL = me?.customDomain
          ? `https://${me.customDomain}/${p.slug}`
          : `https://paragraph.com/@${me.slug}/${p.slug}`;
      }
    } catch {}
    return [{ id: first.id, status: 'completed', postId: data.id, releaseURL }];
  }
}
