import { AuthTokenDetails, PostDetails, PostResponse, SocialProvider } from '@gitroom/nestjs-libraries/integrations/social/social.integrations.interface';
import { SocialAbstract, ValidityMedia } from '@gitroom/nestjs-libraries/integrations/social.abstract';
import { makeSecureId } from '@gitroom/nestjs-libraries/services/make.secure.id';
import { MediaPostSettingsDto } from '@gitroom/nestjs-libraries/dtos/posts/providers-settings/latewave.settings.dto';
import { env, form, json, kindOf, safe } from '@gitroom/nestjs-libraries/integrations/social/helpers/oauth.common';

// Imgur: OAuth2. Needs IMGUR_CLIENT_ID / IMGUR_CLIENT_SECRET (api.imgur.com/oauth2/addclient).
// Uploads images/GIFs/videos to the connected account; several files become one album.
const API = 'https://api.imgur.com';

export class ImgurProvider extends SocialAbstract implements SocialProvider {
  identifier = 'imgur';
  name = 'Imgur';
  isBetweenSteps = false;
  scopes = [] as string[];
  editor = 'normal' as const;
  dto = MediaPostSettingsDto;
  override maxConcurrentJob = 2;
  maxLength() { return 2200; }

  override async checkValidity(posts: Array<ValidityMedia[]>): Promise<string | true> {
    const items = posts?.[0] || [];
    if (!items.length) return 'Imgur needs at least one image, GIF or video';
    if (items.length > 20) return 'Imgur takes at most 20 files per post';
    if (items.some((i) => kindOf(i.path) === 'audio' || kindOf(i.path) === 'other')) return 'Imgur only accepts images, GIFs and videos';
    return true;
  }

  async generateAuthUrl() {
    const state = makeSecureId(6);
    return { url: `${API}/oauth2/authorize?${form({ client_id: env('IMGUR_CLIENT_ID'), response_type: 'code', state })}`, codeVerifier: makeSecureId(10), state };
  }

  private async tokens(body: Record<string, string>): Promise<AuthTokenDetails | string> {
    const res = await safe(`${API}/oauth2/token`, {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form({ client_id: env('IMGUR_CLIENT_ID'), client_secret: env('IMGUR_CLIENT_SECRET'), ...body }),
    });
    const t = await json(res);
    if (!t.access_token) return `Imgur: ${t.data?.error || t.error || 'token request failed'}`;
    return { id: String(t.account_id), name: t.account_username, accessToken: t.access_token, refreshToken: t.refresh_token, expiresIn: t.expires_in, picture: '', username: t.account_username };
  }

  async authenticate(params: { code: string; codeVerifier: string; refresh?: string }) {
    return this.tokens({ grant_type: 'authorization_code', code: params.code });
  }

  async refreshToken(refreshToken: string): Promise<AuthTokenDetails> {
    const r = await this.tokens({ grant_type: 'refresh_token', refresh_token: refreshToken });
    if (typeof r === 'string') throw new Error(r);
    return r;
  }

  async post(id: string, accessToken: string, postDetails: PostDetails[]): Promise<PostResponse[]> {
    const first = postDetails[0];
    const s = (first.settings || {}) as MediaPostSettingsDto;
    const H = { Authorization: `Bearer ${accessToken}` };
    const desc = (first.message || '').slice(0, 2200);
    const ids: string[] = [];
    let link = '';
    for (const m of (first.media || []).slice(0, 20)) {
      const isVideo = kindOf(m.path) === 'video' || m.type === 'video';
      const res = await this.fetch(`${API}/3/image`, {
        method: 'POST', headers: H,
        body: form({ [isVideo ? 'video' : 'image']: m.path, type: 'url', title: (s.title || '').slice(0, 128), description: m.alt || (first.media!.length === 1 ? desc : undefined) }),
      });
      const j: any = await res.json();
      if (!j?.data?.id) throw new Error(`Imgur: ${j?.data?.error || 'upload failed'}`);
      ids.push(j.data.id);
      link = link || j.data.link;
    }
    if (ids.length === 1) return [{ id: first.id, status: 'completed', postId: ids[0], releaseURL: link }];
    const album = new URLSearchParams();
    ids.forEach((i) => album.append('ids[]', i));
    album.append('title', (s.title || '').slice(0, 128));
    if (desc) album.append('description', desc);
    const ar = await this.fetch(`${API}/3/album`, { method: 'POST', headers: H, body: album });
    const a: any = await ar.json();
    if (!a?.data?.id) throw new Error(`Imgur: ${a?.data?.error || 'could not create the album'}`);
    return [{ id: first.id, status: 'completed', postId: String(a.data.id), releaseURL: `https://imgur.com/a/${a.data.id}` }];
  }
}
