import { AuthTokenDetails, PostDetails, PostResponse, SocialProvider } from '@gitroom/nestjs-libraries/integrations/social/social.integrations.interface';
import { SocialAbstract } from '@gitroom/nestjs-libraries/integrations/social.abstract';
import { makeSecureId } from '@gitroom/nestjs-libraries/services/make.secure.id';
import { MetaweblogSettingsDto } from '@gitroom/nestjs-libraries/dtos/posts/providers-settings/metaweblog.settings.dto';
import { env, farFuture, form, json, redirectUri, safe } from '@gitroom/nestjs-libraries/integrations/social/helpers/oauth.common';
import { markdownToHtml } from '@gitroom/nestjs-libraries/integrations/social/helpers/markdown.to.html';

// WordPress.com (not self-hosted WordPress): OAuth2. Needs WORDPRESSCOM_CLIENT_ID / _SECRET from
// developer.wordpress.com/apps. The user picks the site on WordPress.com's consent screen, so the
// token is bound to that one site and has no refresh token.
const API = 'https://public-api.wordpress.com';

export class WordpressComProvider extends SocialAbstract implements SocialProvider {
  identifier = 'wordpress-com';
  name = 'WordPress.com';
  isBetweenSteps = false;
  scopes = [] as string[];
  editor = 'markdown' as const;
  dto = MetaweblogSettingsDto;
  override maxConcurrentJob = 3;
  maxLength() { return 200000; }

  async generateAuthUrl() {
    const state = makeSecureId(6);
    const q = form({ client_id: env('WORDPRESSCOM_CLIENT_ID'), redirect_uri: redirectUri('wordpress-com'), response_type: 'code', state });
    return { url: `${API}/oauth2/authorize?${q}`, codeVerifier: makeSecureId(10), state };
  }

  async refreshToken(): Promise<AuthTokenDetails> {
    return { refreshToken: '', expiresIn: 0, accessToken: '', id: '', name: '', picture: '', username: '' };
  }

  async authenticate(params: { code: string; codeVerifier: string; refresh?: string }) {
    const res = await safe(`${API}/oauth2/token`, {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form({ grant_type: 'authorization_code', code: params.code, client_id: env('WORDPRESSCOM_CLIENT_ID'), client_secret: env('WORDPRESSCOM_CLIENT_SECRET'), redirect_uri: redirectUri('wordpress-com') }),
    });
    const t = await json(res);
    if (!t.access_token) return `WordPress.com: ${t.error_description || t.error || 'token exchange failed'}`;
    if (!Number(t.blog_id)) return 'WordPress.com did not return a site. Pick a site on the consent screen';
    const site = await json(await safe(`${API}/rest/v1.1/sites/${t.blog_id}?fields=name,URL,icon`, { headers: { Authorization: `Bearer ${t.access_token}` } }));
    const url = String(site?.URL || t.blog_url || '');
    return {
      id: `wpcom-${t.blog_id}`, name: site?.name || url, accessToken: t.access_token, refreshToken: '', expiresIn: farFuture(),
      picture: site?.icon?.img || '', username: url.replace(/^https?:\/\//, '').replace(/\/$/, ''),
    };
  }

  async post(id: string, accessToken: string, postDetails: PostDetails[]): Promise<PostResponse[]> {
    const first = postDetails[0];
    const s = (first.settings || {}) as MetaweblogSettingsDto;
    const site = id.replace(/^wpcom-/, '');
    const md = first.message + (first.media || []).filter((m) => m.type === 'image' || m.type === 'gif').map((m) => `\n\n![${m.alt || ''}](${m.path})`).join('');
    const tags = (s.tags || []).map((t) => t.label || t.value).filter(Boolean);
    const res = await this.fetch(`${API}/rest/v1.1/sites/${encodeURIComponent(site)}/posts/new`, {
      method: 'POST', headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: s.title, content: markdownToHtml(md), status: s.draft ? 'draft' : 'publish', ...(tags.length ? { tags: tags.join(',') } : {}), ...(s.categories ? { categories: s.categories } : {}) }),
    });
    const j: any = await res.json();
    if (!j.ID) throw new Error(`WordPress.com: ${j?.message || 'could not publish'}`);
    return [{ id: first.id, status: 'completed', postId: String(j.ID), releaseURL: j.URL || '' }];
  }
}
