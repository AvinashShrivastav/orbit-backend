import { AuthTokenDetails, PostDetails, PostResponse, SocialProvider } from '@gitroom/nestjs-libraries/integrations/social/social.integrations.interface';
import { SocialAbstract } from '@gitroom/nestjs-libraries/integrations/social.abstract';
import { makeSecureId } from '@gitroom/nestjs-libraries/services/make.secure.id';
import { MetaweblogSettingsDto } from '@gitroom/nestjs-libraries/dtos/posts/providers-settings/metaweblog.settings.dto';
import { env, form, json, redirectUri, safe } from '@gitroom/nestjs-libraries/integrations/social/helpers/oauth.common';
import { markdownToHtml } from '@gitroom/nestjs-libraries/integrations/social/helpers/markdown.to.html';

// Blogger via Google OAuth. Needs BLOGGER_CLIENT_ID / BLOGGER_CLIENT_SECRET (Google Cloud Console,
// OAuth client type "Web", Blogger API v3 enabled). Connects the account's first blog.
const TOKEN = 'https://oauth2.googleapis.com/token';
const API = 'https://www.googleapis.com/blogger/v3';

export class BloggerProvider extends SocialAbstract implements SocialProvider {
  identifier = 'blogger';
  name = 'Blogger';
  isBetweenSteps = false;
  scopes = ['https://www.googleapis.com/auth/blogger'];
  editor = 'markdown' as const;
  dto = MetaweblogSettingsDto;
  override maxConcurrentJob = 3;
  maxLength() { return 200000; }

  async generateAuthUrl() {
    const state = makeSecureId(6);
    const q = form({ client_id: env('BLOGGER_CLIENT_ID'), redirect_uri: redirectUri('blogger'), response_type: 'code', scope: this.scopes.join(' '), access_type: 'offline', prompt: 'consent', state });
    return { url: `https://accounts.google.com/o/oauth2/v2/auth?${q}`, codeVerifier: makeSecureId(10), state };
  }

  private async details(accessToken: string, refreshToken: string, expiresIn: number): Promise<AuthTokenDetails | string> {
    const res = await safe(`${API}/users/self/blogs`, { headers: { Authorization: `Bearer ${accessToken}` } });
    const j = await json(res);
    const blog = j?.items?.[0];
    if (!blog) return 'No Blogger blog was found on this Google account';
    return { id: String(blog.id), name: blog.name, accessToken, refreshToken, expiresIn, picture: '', username: String(blog.url || '').replace(/^https?:\/\//, '').replace(/\/$/, '') };
  }

  async authenticate(params: { code: string; codeVerifier: string; refresh?: string }) {
    const res = await safe(TOKEN, {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form({ grant_type: 'authorization_code', code: params.code, client_id: env('BLOGGER_CLIENT_ID'), client_secret: env('BLOGGER_CLIENT_SECRET'), redirect_uri: redirectUri('blogger') }),
    });
    const t = await json(res);
    if (!t.access_token) return `Google: ${t.error_description || t.error || 'token exchange failed'}`;
    if (!t.refresh_token) return 'Google did not return a refresh token. Remove this app at myaccount.google.com/permissions, then connect again';
    return this.details(t.access_token, t.refresh_token, t.expires_in);
  }

  async refreshToken(refreshToken: string): Promise<AuthTokenDetails> {
    const res = await safe(TOKEN, {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form({ grant_type: 'refresh_token', refresh_token: refreshToken, client_id: env('BLOGGER_CLIENT_ID'), client_secret: env('BLOGGER_CLIENT_SECRET') }),
    });
    const t = await json(res);
    if (!t.access_token) throw new Error(`Google: ${t.error_description || t.error || 'refresh failed'}`);
    const d = await this.details(t.access_token, refreshToken, t.expires_in);
    if (typeof d === 'string') throw new Error(d);
    return d;
  }

  async post(id: string, accessToken: string, postDetails: PostDetails[]): Promise<PostResponse[]> {
    const first = postDetails[0];
    const s = (first.settings || {}) as MetaweblogSettingsDto;
    const md = first.message + (first.media || []).filter((m) => m.type === 'image' || m.type === 'gif').map((m) => `\n\n![${m.alt || ''}](${m.path})`).join('');
    const labels = (s.tags || []).map((t) => t.label || t.value).filter(Boolean);
    const res = await this.fetch(`${API}/blogs/${encodeURIComponent(id)}/posts?isDraft=${s.draft ? 'true' : 'false'}`, {
      method: 'POST', headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'blogger#post', title: s.title, content: markdownToHtml(md), ...(labels.length ? { labels } : {}) }),
    });
    const j: any = await res.json();
    if (!j.id) throw new Error(`Blogger: ${j?.error?.message || 'could not publish'}`);
    return [{ id: first.id, status: 'completed', postId: String(j.id), releaseURL: j.url || '' }];
  }
}
