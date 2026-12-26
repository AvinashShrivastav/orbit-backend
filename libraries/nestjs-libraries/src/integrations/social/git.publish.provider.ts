import {
  AuthTokenDetails,
  PostDetails,
  PostResponse,
  SocialProvider,
} from '@gitroom/nestjs-libraries/integrations/social/social.integrations.interface';
import { SocialAbstract } from '@gitroom/nestjs-libraries/integrations/social.abstract';
import { makeSecureId } from '@gitroom/nestjs-libraries/services/make.secure.id';
import dayjs from 'dayjs';
import { GitPublishSettingsDto } from '@gitroom/nestjs-libraries/dtos/posts/providers-settings/git.publish.settings.dto';
import { getSsrfSafeDispatcher } from '@gitroom/nestjs-libraries/dtos/webhooks/ssrf.safe.dispatcher';
import {
  checkRepo,
  GitKind,
  GitTarget,
  Http,
  putFile,
} from '@gitroom/nestjs-libraries/integrations/social/helpers/git.hosts';
import {
  articleFilename,
  buildMarkdown,
  FrontMatterStyle,
  joinPath,
} from '@gitroom/nestjs-libraries/integrations/social/helpers/git.publish';

// Publishes by committing a markdown file to a repository. A static site (GitHub Pages,
// GitLab Pages, Codeberg Pages) or Zenn then builds it. One subclass per target.
const http: Http = (url, init) =>
  fetch(url, {
    ...init,
    // @ts-ignore - undici-only option; blocks SSRF to internal IPs
    dispatcher: getSsrfSafeDispatcher(),
  });

interface Packed extends GitTarget {
  dir: string;
  webUrl: string;
}

abstract class GitPublishProvider extends SocialAbstract implements SocialProvider {
  abstract identifier: string;
  abstract name: string;
  abstract kind: GitKind;
  abstract defaultBase: string;
  abstract style: FrontMatterStyle;
  abstract defaultDir: string;
  abstract hostLabel: string;
  allowCustomHost = true;
  isBetweenSteps = false;
  scopes = [] as string[];
  editor = 'markdown' as const;
  dto = GitPublishSettingsDto;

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
      { key: 'repo', label: 'Repository (owner/name)', validation: `/^[\\w.-]+(\\/[\\w.-]+)+$/`, type: 'text' as const },
      { key: 'token', label: `${this.hostLabel} access token (write access to the repo)`, validation: `/^.{10,}$/`, type: 'password' as const },
      { key: 'branch', label: 'Branch (blank = default branch)', validation: `/^[\\w./-]{0,100}$/`, type: 'text' as const },
      { key: 'directory', label: `Folder for posts (blank = ${this.defaultDir})`, validation: `/^[\\w./-]{0,120}$/`, type: 'text' as const },
      ...(this.allowCustomHost
        ? [{ key: 'instance', label: `Server URL (blank = ${this.defaultBase})`, validation: `/^(|https:\\/\\/.{3,})$/`, type: 'text' as const }]
        : []),
    ];
  }

  async authenticate(params: { code: string; codeVerifier: string; refresh?: string }) {
    const body = JSON.parse(Buffer.from(params.code, 'base64').toString());
    const repo = String(body.repo || '').trim().replace(/^\/+|\/+$/g, '');
    const token = String(body.token || '').trim();
    const base = (this.allowCustomHost && String(body.instance || '').trim().replace(/\/+$/, '')) || this.defaultBase;
    if (!/^https:\/\//.test(base)) return 'The server URL must start with https://';
    if (!/^[\w.-]+(\/[\w.-]+)+$/.test(repo)) return 'Enter the repository as owner/name';
    try {
      const probe: GitTarget = { kind: this.kind, base, repo, branch: '', token };
      const check = await checkRepo(http, probe);
      if (check.ok === false) return check.reason;
      const ok = check as Extract<typeof check, { ok: true }>;
      const packed: Packed = {
        ...probe,
        branch: String(body.branch || '').trim() || ok.defaultBranch,
        dir: String(body.directory || '').trim() || this.defaultDir,
        webUrl: ok.webUrl,
      };
      return {
        refreshToken: '',
        expiresIn: dayjs().add(100, 'years').unix() - dayjs().unix(),
        accessToken: JSON.stringify(packed),
        id: `${this.identifier}-${new URL(base).host}-${repo}`,
        name: repo,
        picture: '',
        username: ok.owner,
      };
    } catch {
      return 'Could not reach the server. It must be publicly reachable over https';
    }
  }

  async post(id: string, accessToken: string, postDetails: PostDetails[]): Promise<PostResponse[]> {
    const t = JSON.parse(accessToken) as Packed;
    const first = postDetails?.[0];
    const s = (first?.settings || {}) as GitPublishSettingsDto;
    const images = (first.media || []).filter((m) => m.type === 'image' || m.type === 'gif');

    const article = {
      title: s.title,
      description: s.description,
      tags: (s.tags || []).map((x) => x.label || x.value),
      slug: s.slug,
      draft: s.draft,
      emoji: s.emoji,
      zennType: s.zennType,
      image: images[0]?.path,
      body: first.message + images.map((m) => `\n\n![${m.alt || ''}](${m.path})`).join(''),
    };
    const path = joinPath(t.dir, articleFilename(article, this.style));
    const result = await putFile(
      http,
      t,
      path,
      buildMarkdown(article, this.style),
      `${s.slug ? 'Publish' : 'Add'} post: ${s.title}`.slice(0, 100),
      t.webUrl
    );
    return [{ id: first.id, status: 'completed', postId: result.path, releaseURL: result.url }];
  }
}

export class GithubPagesProvider extends GitPublishProvider {
  identifier = 'github-pages';
  name = 'GitHub Pages (blog repo)';
  kind = 'github' as const;
  defaultBase = 'https://github.com';
  style = 'jekyll' as const;
  defaultDir = '_posts';
  hostLabel = 'GitHub';
  override allowCustomHost = false;
}

export class GitlabPagesProvider extends GitPublishProvider {
  identifier = 'gitlab-pages';
  name = 'GitLab Pages (blog repo)';
  kind = 'gitlab' as const;
  defaultBase = 'https://gitlab.com';
  style = 'plain' as const;
  defaultDir = 'content/posts';
  hostLabel = 'GitLab';
}

export class CodebergPagesProvider extends GitPublishProvider {
  identifier = 'codeberg-pages';
  name = 'Codeberg Pages (blog repo)';
  kind = 'forgejo' as const;
  defaultBase = 'https://codeberg.org';
  style = 'plain' as const;
  defaultDir = 'content/posts';
  hostLabel = 'Codeberg';
}

export class ZennProvider extends GitPublishProvider {
  identifier = 'zenn';
  name = 'Zenn (GitHub repo)';
  kind = 'github' as const;
  defaultBase = 'https://github.com';
  style = 'zenn' as const;
  defaultDir = 'articles';
  hostLabel = 'GitHub';
  override allowCustomHost = false;
}
