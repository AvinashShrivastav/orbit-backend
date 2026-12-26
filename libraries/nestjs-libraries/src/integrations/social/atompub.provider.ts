import {
  AuthTokenDetails,
  PostDetails,
  PostResponse,
  SocialProvider,
} from '@gitroom/nestjs-libraries/integrations/social/social.integrations.interface';
import { SocialAbstract } from '@gitroom/nestjs-libraries/integrations/social.abstract';
import { makeSecureId } from '@gitroom/nestjs-libraries/services/make.secure.id';
import { getSsrfSafeDispatcher } from '@gitroom/nestjs-libraries/dtos/webhooks/ssrf.safe.dispatcher';
import dayjs from 'dayjs';
import { AtompubSettingsDto } from '@gitroom/nestjs-libraries/dtos/posts/providers-settings/atompub.settings.dto';
import { basicAuth, buildAtomEntry, entryLinks } from '@gitroom/nestjs-libraries/integrations/social/helpers/atompub';
import { markdownToHtml } from '@gitroom/nestjs-libraries/integrations/social/helpers/markdown.to.html';

// AtomPub (Hatena Blog, Livedoor Blog). Basic auth with the service's AtomPub key/password.
interface Packed {
  collection: string;
  username: string;
  key: string;
  blog: string;
}

const call = (url: string, init: RequestInit) =>
  fetch(url, {
    ...init,
    // @ts-ignore - undici-only option; blocks SSRF to internal IPs
    dispatcher: getSsrfSafeDispatcher(),
  });

abstract class AtompubProvider extends SocialAbstract implements SocialProvider {
  abstract identifier: string;
  abstract name: string;
  abstract markdown: boolean;
  abstract hatena: boolean;
  abstract collectionFor(body: Record<string, any>): string | undefined;
  abstract fields(): { key: string; label: string; validation: string; type: 'text' | 'password' }[];
  override maxConcurrentJob = 1;
  isBetweenSteps = false;
  scopes = [] as string[];
  editor = 'markdown' as const;
  dto = AtompubSettingsDto;

  maxLength() {
    return 200000;
  }

  async customFields() {
    return this.fields();
  }

  async generateAuthUrl() {
    const state = makeSecureId(6);
    return { url: state, codeVerifier: makeSecureId(10), state };
  }

  async refreshToken(): Promise<AuthTokenDetails> {
    return { refreshToken: '', expiresIn: 0, accessToken: '', id: '', name: '', picture: '', username: '' };
  }

  async authenticate(params: { code: string; codeVerifier: string; refresh?: string }) {
    const body = JSON.parse(Buffer.from(params.code, 'base64').toString());
    const username = String(body.username || '').trim();
    const key = String(body.key || '').trim();
    const collection = this.collectionFor(body);
    if (!collection) return 'Check the blog id fields';
    try {
      const res = await call(collection, { headers: { Authorization: basicAuth(username, key) } });
      if (res.status === 401 || res.status === 403) return `${this.name} rejected the login. Use the AtomPub key from the blog settings, not your account password`;
      if (res.status === 404) return 'Blog not found. Check the blog id';
      if (!res.ok) return `${this.name} returned HTTP ${res.status}`;
      const packed: Packed = { collection, username, key, blog: String(body.blogId || '') };
      return {
        refreshToken: '',
        expiresIn: dayjs().add(100, 'years').unix() - dayjs().unix(),
        accessToken: JSON.stringify(packed),
        id: `${this.identifier}-${username}-${packed.blog}`,
        name: packed.blog || username,
        picture: '',
        username,
      };
    } catch {
      return `Could not reach ${this.name}`;
    }
  }

  async post(id: string, accessToken: string, postDetails: PostDetails[]): Promise<PostResponse[]> {
    const t = JSON.parse(accessToken) as Packed;
    const first = postDetails[0];
    const s = (first.settings || {}) as AtompubSettingsDto;
    const images = (first.media || []).filter((m) => m.type === 'image' || m.type === 'gif');
    const md = first.message + images.map((m) => `\n\n![${m.alt || ''}](${m.path})`).join('');
    const xml = buildAtomEntry({
      title: s.title,
      content: this.markdown ? md : markdownToHtml(md),
      contentType: this.markdown ? 'text/x-markdown' : 'text/html',
      author: t.username,
      categories: (s.tags || []).map((x) => x.label || x.value).filter(Boolean),
      draft: s.draft,
      hatena: this.hatena,
    });
    const res = await call(t.collection, {
      method: 'POST',
      headers: { Authorization: basicAuth(t.username, t.key), 'Content-Type': 'application/atom+xml; charset=utf-8' },
      body: xml,
    });
    const text = await res.text();
    if (res.status !== 201) throw new Error(`${this.name}: HTTP ${res.status} ${text.replace(/<[^>]+>/g, ' ').trim().slice(0, 150)}`);
    const links = entryLinks(text);
    const location = res.headers.get('location') || links.edit || '';
    const postId = location.split('/').pop() || '';
    return [{ id: first.id, status: 'completed', postId, releaseURL: links.alternate || location }];
  }
}

export class HatenaProvider extends AtompubProvider {
  identifier = 'hatena';
  name = 'Hatena Blog';
  markdown = true;
  hatena = true;
  collectionFor(b: Record<string, any>) {
    const id = String(b.username || '').trim();
    const blog = String(b.blogId || '').trim();
    return /^[\w-]{1,32}$/.test(id) && /^[\w.-]{3,100}$/.test(blog) ? `https://blog.hatena.ne.jp/${id}/${blog}/atom/entry` : undefined;
  }
  fields() {
    return [
      { key: 'username', label: 'Hatena ID', validation: `/^[\\w-]{1,32}$/`, type: 'text' as const },
      { key: 'blogId', label: 'Blog id (e.g. yourname.hatenablog.com)', validation: `/^[\\w.-]{3,100}$/`, type: 'text' as const },
      { key: 'key', label: 'AtomPub API key (Blog settings > Advanced)', validation: `/^.{6,}$/`, type: 'password' as const },
    ];
  }
}

export class LivedoorProvider extends AtompubProvider {
  identifier = 'livedoor';
  name = 'Livedoor Blog';
  markdown = false;
  hatena = false;
  collectionFor(b: Record<string, any>) {
    const blog = String(b.blogId || '').trim();
    return /^[\w-]{1,60}$/.test(blog) ? `https://livedoor.blogcms.jp/atom/blog/${blog}/article` : undefined;
  }
  fields() {
    return [
      { key: 'username', label: 'livedoor ID', validation: `/^[\\w-]{1,60}$/`, type: 'text' as const },
      { key: 'blogId', label: 'Blog id (the part in yourname.blog.jp)', validation: `/^[\\w-]{1,60}$/`, type: 'text' as const },
      { key: 'key', label: 'AtomPub password (Blog settings > API)', validation: `/^.{4,}$/`, type: 'password' as const },
    ];
  }
}
