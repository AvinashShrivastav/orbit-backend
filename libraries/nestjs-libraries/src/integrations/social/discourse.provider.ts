import {
  AuthTokenDetails,
  PostDetails,
  PostResponse,
  SocialProvider,
} from '@gitroom/nestjs-libraries/integrations/social/social.integrations.interface';
import { SocialAbstract } from '@gitroom/nestjs-libraries/integrations/social.abstract';
import dayjs from 'dayjs';
import { makeSecureId } from '@gitroom/nestjs-libraries/services/make.secure.id';
import { DiscourseSettingsDto } from '@gitroom/nestjs-libraries/dtos/posts/providers-settings/discourse.settings.dto';
import { Tool } from '@gitroom/nestjs-libraries/integrations/tool.decorator';
import { getSsrfSafeDispatcher } from '@gitroom/nestjs-libraries/dtos/webhooks/ssrf.safe.dispatcher';

// Works with any Discourse forum. accessToken is packed as "<forum url>|<username>|<api key>".
const cleanUrl = (u: string) => (u || '').trim().replace(/\/+$/, '');
const pack = (url: string, user: string, key: string) => [url, user, key].join('|');
const unpack = (s: string) => {
  const [url, username, ...rest] = s.split('|');
  return { url, username, key: rest.join('|') };
};

const call = (url: string, username: string, key: string, path: string, init: RequestInit = {}) =>
  fetch(`${url}${path}`, {
    ...init,
    headers: {
      'Api-Key': key,
      'Api-Username': username,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    // @ts-ignore - undici-only option; blocks SSRF to internal IPs
    dispatcher: getSsrfSafeDispatcher(),
  });

export class DiscourseProvider extends SocialAbstract implements SocialProvider {
  identifier = 'discourse';
  name = 'Discourse';
  isBetweenSteps = false;
  scopes = [] as string[];
  editor = 'markdown' as const;
  dto = DiscourseSettingsDto;
  maxLength() {
    return 32000; // Discourse default max_post_length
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
      { key: 'url', label: 'Forum URL (https://forum.example.com)', validation: `/^https:\\/\\/.{3,}$/`, type: 'text' as const },
      { key: 'username', label: 'Username the key posts as', validation: `/^.{1,60}$/`, type: 'text' as const },
      { key: 'apiKey', label: 'API key', validation: `/^.{10,}$/`, type: 'password' as const },
    ];
  }

  async authenticate(params: { code: string; codeVerifier: string; refresh?: string }) {
    const body = JSON.parse(Buffer.from(params.code, 'base64').toString());
    const url = cleanUrl(body.url);
    const username = (body.username || '').trim();
    const key = (body.apiKey || '').trim();
    if (!/^https:\/\//.test(url)) return 'The forum URL must start with https://';
    try {
      const res = await call(url, username, key, `/u/${encodeURIComponent(username)}.json`);
      if (res.status === 401 || res.status === 403) return 'The forum rejected the API key or username';
      if (res.status === 404) return 'That username does not exist on this forum';
      if (!res.ok) return 'Could not read the forum. Check the URL';
      const { user } = await res.json();
      const host = new URL(url).host;
      return {
        refreshToken: '',
        expiresIn: dayjs().add(100, 'years').unix() - dayjs().unix(),
        accessToken: pack(url, username, key),
        id: `discourse-${host}-${user?.id || username}`,
        name: `${host} (@${user?.username || username})`,
        picture: user?.avatar_template ? `${url}${user.avatar_template.replace('{size}', '120')}` : '',
        username: user?.username || username,
      };
    } catch {
      return 'Could not reach the forum. It must be publicly reachable over https';
    }
  }

  @Tool({ description: 'List of forum categories (id and name)', dataSchema: [] })
  async categories(accessToken: string) {
    const { url, username, key } = unpack(accessToken);
    const res = await call(url, username, key, '/categories.json');
    if (!res.ok) return [];
    const data = await res.json();
    return (data?.category_list?.categories || []).map((c: any) => ({ id: String(c.id), name: c.name }));
  }

  async post(id: string, accessToken: string, postDetails: PostDetails[]): Promise<PostResponse[]> {
    const { url, username, key } = unpack(accessToken);
    const first = postDetails?.[0];
    const s = (first?.settings || {}) as DiscourseSettingsDto;
    const images = (first.media || [])
      .filter((m) => m.type === 'image' || m.type === 'gif')
      .map((m) => `\n\n![${m.alt || ''}](${m.path})`)
      .join('');

    const res = await call(url, username, key, '/posts.json', {
      method: 'POST',
      body: JSON.stringify({
        title: s.title,
        raw: first.message + images,
        ...(s.category ? { category: Number(s.category) } : {}),
        ...(s.tags?.length ? { tags: s.tags.map((t) => t.label || t.value) } : {}),
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(`Discourse: ${data?.errors?.join(', ') || data?.error || res.status}`);
    // a post held for moderation comes back as { action: 'enqueued' } with no topic yet
    if (data?.action === 'enqueued') {
      return [{ id: first.id, status: 'completed', postId: 'pending-review', releaseURL: '' }];
    }
    return [
      {
        id: first.id,
        status: 'completed',
        postId: String(data.id),
        releaseURL: `${url}/t/${data.topic_slug}/${data.topic_id}`,
      },
    ];
  }
}
