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
import { MetaweblogSettingsDto } from '@gitroom/nestjs-libraries/dtos/posts/providers-settings/metaweblog.settings.dto';
import { Http, XmlRpcDate, xmlrpc } from '@gitroom/nestjs-libraries/integrations/social/helpers/xmlrpc';
import { markdownToHtml } from '@gitroom/nestjs-libraries/integrations/social/helpers/markdown.to.html';

// MetaWeblog / Blogger XML-RPC. Credentials travel inside every call, so the login is stored
// packed (as JSON) in the access token. Use a revocable token where the service offers one.
const http: Http = (url, init) =>
  fetch(url, {
    ...init,
    // @ts-ignore - undici-only option; blocks SSRF to internal IPs
    dispatcher: getSsrfSafeDispatcher(),
  });

interface Packed {
  endpoint: string;
  blogid: string;
  username: string;
  password: string;
  blogUrl: string;
  markdown: boolean;
}

const txt = (s: any) => (s === undefined || s === null ? '' : String(s));

export abstract class MetaweblogProvider extends SocialAbstract implements SocialProvider {
  abstract identifier: string;
  abstract name: string;
  abstract flavor: string;
  // true: the service renders Markdown itself (Cnblogs); false: it needs an HTML body
  markdown = false;
  override maxConcurrentJob = 1; // these services rate-limit hard (Cnblogs: ~1 post / 30s)
  isBetweenSteps = false;
  scopes = [] as string[];
  editor = 'markdown' as const;
  dto = MetaweblogSettingsDto;

  maxLength() {
    return 200000;
  }

  abstract endpointFor(body: Record<string, any>): string | undefined;
  abstract fields(): { key: string; label: string; validation: string; type: 'text' | 'password' }[];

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
    const endpoint = this.endpointFor(body);
    const username = txt(body.username).trim();
    const password = txt(body.password).trim();
    if (!endpoint || !/^https:\/\//.test(endpoint)) return 'The endpoint must be an https:// URL';
    try {
      const blogs = await xmlrpc(http, endpoint, 'blogger.getUsersBlogs', ['postiz', username, password]);
      if (!Array.isArray(blogs) || !blogs.length) return `No blog found for this ${this.flavor} account`;
      const wanted = txt(body.blogId).trim();
      const blog = wanted ? blogs.find((b: any) => txt(b.blogid) === wanted) : blogs[0];
      if (!blog) return `No blog with id "${wanted}". Available: ${blogs.map((b: any) => txt(b.blogid)).join(', ')}`.slice(0, 160);
      const packed: Packed = {
        endpoint,
        blogid: txt(blog.blogid),
        username,
        password,
        blogUrl: txt(blog.url),
        markdown: this.markdown,
      };
      return {
        refreshToken: '',
        expiresIn: dayjs().add(100, 'years').unix() - dayjs().unix(),
        accessToken: JSON.stringify(packed),
        id: `${this.identifier}-${new URL(endpoint).host}-${packed.blogid}`,
        name: txt(blog.blogName) || packed.blogid,
        picture: '',
        username,
      };
    } catch (e: any) {
      const m = String(e?.message || e);
      if (/fault|login|auth|password|denied|incorrect|invalid/i.test(m)) return `The server rejected the login (${m.slice(0, 90)})`;
      return `Could not talk to the ${this.flavor} endpoint: ${m.slice(0, 90)}`;
    }
  }

  async post(id: string, accessToken: string, postDetails: PostDetails[]): Promise<PostResponse[]> {
    const t = JSON.parse(accessToken) as Packed;
    const first = postDetails?.[0];
    const s = (first?.settings || {}) as MetaweblogSettingsDto;
    const images = (first.media || []).filter((m) => m.type === 'image' || m.type === 'gif');

    const mdBody = first.message + images.map((m) => `\n\n![${m.alt || ''}](${m.path})`).join('');
    const description = t.markdown ? mdBody : markdownToHtml(mdBody);
    const categories = [
      ...(t.markdown ? ['[Markdown]'] : []), // Cnblogs renders the body as Markdown when this category is set
      ...txt(s.categories).split(',').map((c) => c.trim()).filter(Boolean),
    ];
    const tags = (s.tags || []).map((x) => x.label || x.value).filter(Boolean);

    const postId = await xmlrpc(http, t.endpoint, 'metaWeblog.newPost', [
      t.blogid,
      t.username,
      t.password,
      {
        title: s.title,
        description,
        ...(categories.length ? { categories } : {}),
        ...(tags.length ? { mt_keywords: tags.join(',') } : {}),
        dateCreated: new XmlRpcDate(new Date()),
      },
      !s.draft,
    ]);
    const pid = txt(postId);
    if (!pid) throw new Error(`${this.flavor}: the server did not return a post id`);

    // best effort: ask the server for the public link, else fall back to the blog's home page
    let link = t.blogUrl;
    try {
      const p = await xmlrpc(http, t.endpoint, 'metaWeblog.getPost', [pid, t.username, t.password]);
      link = txt(p?.permaLink || p?.link) || link;
    } catch {
      /* keep fallback */
    }
    return [{ id: first.id, status: 'completed', postId: pid, releaseURL: link }];
  }
}

const userPass = (userLabel: string, passLabel: string) => [
  { key: 'username', label: userLabel, validation: `/^.{1,100}$/`, type: 'text' as const },
  { key: 'password', label: passLabel, validation: `/^.{1,200}$/`, type: 'password' as const },
];

export class CnblogsProvider extends MetaweblogProvider {
  identifier = 'cnblogs';
  name = 'Cnblogs (博客园)';
  flavor = 'Cnblogs';
  override markdown = true;
  endpointFor(b: Record<string, any>) {
    const app = txt(b.blogApp).trim().replace(/[^\w-]/g, '');
    return app ? `https://rpc.cnblogs.com/metaweblog/${app}` : undefined;
  }
  fields() {
    return [
      { key: 'blogApp', label: 'Blog name (the part after cnblogs.com/)', validation: `/^[\\w-]{1,60}$/`, type: 'text' as const },
      ...userPass('Username', 'MetaWeblog access token (blog settings > MetaWeblog)'),
    ];
  }
}

export class Fc2Provider extends MetaweblogProvider {
  identifier = 'fc2';
  name = 'FC2 Blog';
  flavor = 'FC2';
  endpointFor() {
    return 'https://blog.fc2.com/xmlrpc.php';
  }
  fields() {
    return [...userPass('FC2 blog ID / login', 'Password (the one set for the blog API)'), { key: 'blogId', label: 'Blog id (blank = first blog)', validation: `/^.{0,60}$/`, type: 'text' as const }];
  }
}

export class SeesaaProvider extends MetaweblogProvider {
  identifier = 'seesaa';
  name = 'Seesaa Blog';
  flavor = 'Seesaa';
  endpointFor() {
    return 'https://blog.seesaa.jp/rpc';
  }
  fields() {
    return [...userPass('Seesaa ID (email)', 'Password'), { key: 'blogId', label: 'Blog id (blank = first blog)', validation: `/^.{0,60}$/`, type: 'text' as const }];
  }
}

// Any other MetaWeblog server (WordPress xmlrpc.php, Edublogs, OSChina, …)
export class MetaweblogGenericProvider extends MetaweblogProvider {
  identifier = 'metaweblog';
  name = 'MetaWeblog (any blog)';
  flavor = 'MetaWeblog';
  endpointFor(b: Record<string, any>) {
    return txt(b.endpoint).trim();
  }
  fields() {
    return [
      { key: 'endpoint', label: 'XML-RPC endpoint (https://…/xmlrpc.php)', validation: `/^https:\\/\\/.{3,}$/`, type: 'text' as const },
      ...userPass('Username', 'Password'),
      { key: 'blogId', label: 'Blog id (blank = first blog)', validation: `/^.{0,60}$/`, type: 'text' as const },
    ];
  }
}
