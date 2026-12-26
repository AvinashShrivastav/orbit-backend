import { AuthTokenDetails, PostDetails, PostResponse, SocialProvider } from '@gitroom/nestjs-libraries/integrations/social/social.integrations.interface';
import { SocialAbstract, ValidityMedia } from '@gitroom/nestjs-libraries/integrations/social.abstract';
import { makeSecureId } from '@gitroom/nestjs-libraries/services/make.secure.id';
import { MediaPostSettingsDto } from '@gitroom/nestjs-libraries/dtos/posts/providers-settings/latewave.settings.dto';
import { env, farFuture, form, json, kindOf, redirectUri, safe } from '@gitroom/nestjs-libraries/integrations/social/helpers/oauth.common';

// Vimeo: OAuth2. Needs VIMEO_CLIENT_ID / _SECRET (developer.vimeo.com/apps). Tokens do not expire.
// Uses Vimeo's "pull" upload: Vimeo downloads the video from its public storage URL itself.
const API = 'https://api.vimeo.com';
const ACCEPT = 'application/vnd.vimeo.*+json;version=3.4';

export class VimeoProvider extends SocialAbstract implements SocialProvider {
  identifier = 'vimeo';
  name = 'Vimeo';
  isBetweenSteps = false;
  scopes = ['public', 'private', 'create', 'edit', 'upload'];
  editor = 'normal' as const;
  dto = MediaPostSettingsDto;
  override maxConcurrentJob = 2;
  maxLength() { return 5000; }

  override async checkValidity(posts: Array<ValidityMedia[]>): Promise<string | true> {
    const items = posts?.[0] || [];
    if (items.length !== 1 || kindOf(items[0].path) !== 'video') return 'Vimeo needs exactly one video file';
    return true;
  }

  async generateAuthUrl() {
    const state = makeSecureId(6);
    const q = form({ response_type: 'code', client_id: env('VIMEO_CLIENT_ID'), redirect_uri: redirectUri('vimeo'), scope: this.scopes.join(' '), state });
    return { url: `${API}/oauth/authorize?${q}`, codeVerifier: makeSecureId(10), state };
  }

  async refreshToken(): Promise<AuthTokenDetails> {
    return { refreshToken: '', expiresIn: 0, accessToken: '', id: '', name: '', picture: '', username: '' };
  }

  async authenticate(params: { code: string; codeVerifier: string; refresh?: string }) {
    const basic = Buffer.from(`${env('VIMEO_CLIENT_ID')}:${env('VIMEO_CLIENT_SECRET')}`).toString('base64');
    const t = await json(await safe(`${API}/oauth/access_token`, {
      method: 'POST', headers: { Authorization: `Basic ${basic}`, Accept: ACCEPT, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form({ grant_type: 'authorization_code', code: params.code, redirect_uri: redirectUri('vimeo') }),
    }));
    if (!t.access_token) return `Vimeo: ${t.error_description || t.error || 'token exchange failed'}`;
    const u = t.user || {};
    return { id: String(u.uri || '').split('/').pop() || 'vimeo', name: u.name || 'Vimeo', accessToken: t.access_token, refreshToken: '', expiresIn: farFuture(), picture: u.pictures?.base_link || '', username: u.link ? String(u.link).replace(/^https?:\/\/vimeo\.com\//, '') : u.name };
  }

  async post(id: string, accessToken: string, postDetails: PostDetails[]): Promise<PostResponse[]> {
    const first = postDetails[0];
    const s = (first.settings || {}) as MediaPostSettingsDto;
    const video = (first.media || [])[0];
    const head = await safe(video.path, { method: 'HEAD' });
    const size = Number(head.headers.get('content-length') || 0);
    if (!size) throw new Error('Vimeo: could not read the video size from its storage URL');
    const res = await this.fetch(`${API}/me/videos`, {
      method: 'POST', headers: { Authorization: `Bearer ${accessToken}`, Accept: ACCEPT, 'Content-Type': 'application/json' },
      body: JSON.stringify({ upload: { approach: 'pull', size, link: video.path }, name: s.title.slice(0, 128), description: (first.message || '').slice(0, 5000), privacy: { view: 'anybody' } }),
    });
    const j: any = await res.json();
    if (!j.uri) throw new Error(`Vimeo: ${j?.error || 'could not start the upload'}`);
    return [{ id: first.id, status: 'completed', postId: String(j.uri), releaseURL: j.link || `https://vimeo.com${j.uri.replace('/videos', '')}` }];
  }
}
