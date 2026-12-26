import { AuthTokenDetails, PostDetails, PostResponse, SocialProvider } from '@gitroom/nestjs-libraries/integrations/social/social.integrations.interface';
import { SocialAbstract, ValidityMedia } from '@gitroom/nestjs-libraries/integrations/social.abstract';
import { makeSecureId } from '@gitroom/nestjs-libraries/services/make.secure.id';
import { DailymotionSettingsDto } from '@gitroom/nestjs-libraries/dtos/posts/providers-settings/latewave.settings.dto';
import { env, form, json, kindOf, redirectUri, safe, streamUpload } from '@gitroom/nestjs-libraries/integrations/social/helpers/oauth.common';

// Dailymotion: OAuth2. Needs DAILYMOTION_CLIENT_ID / _SECRET (dailymotion.com/partner). Upload flow:
// get an upload URL, stream the file to it, then create the video from the returned file URL.
const API = 'https://api.dailymotion.com';

export class DailymotionProvider extends SocialAbstract implements SocialProvider {
  identifier = 'dailymotion';
  name = 'Dailymotion';
  isBetweenSteps = false;
  scopes = ['userinfo', 'manage_videos'];
  editor = 'normal' as const;
  dto = DailymotionSettingsDto;
  override maxConcurrentJob = 2;
  maxLength() { return 3000; }

  override async checkValidity(posts: Array<ValidityMedia[]>): Promise<string | true> {
    const items = posts?.[0] || [];
    if (items.length !== 1 || kindOf(items[0].path) !== 'video') return 'Dailymotion needs exactly one video file';
    return true;
  }

  async generateAuthUrl() {
    const state = makeSecureId(6);
    const q = form({ response_type: 'code', client_id: env('DAILYMOTION_CLIENT_ID'), redirect_uri: redirectUri('dailymotion'), scope: this.scopes.join(' '), state });
    return { url: `https://www.dailymotion.com/oauth/authorize?${q}`, codeVerifier: makeSecureId(10), state };
  }

  private async tokens(body: Record<string, string>): Promise<AuthTokenDetails | string> {
    const t = await json(await safe(`${API}/oauth/token`, {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form({ client_id: env('DAILYMOTION_CLIENT_ID'), client_secret: env('DAILYMOTION_CLIENT_SECRET'), ...body }),
    }));
    if (!t.access_token) return `Dailymotion: ${t.error_description || t.error || 'token request failed'}`;
    const me = await json(await safe(`${API}/user/me?fields=id,username,screenname,avatar_120_url`, { headers: { Authorization: `Bearer ${t.access_token}` } }));
    if (!me.id) return 'Dailymotion: could not read the account';
    return { id: String(me.id), name: me.screenname || me.username, accessToken: t.access_token, refreshToken: t.refresh_token, expiresIn: t.expires_in, picture: me.avatar_120_url || '', username: me.username };
  }

  async authenticate(params: { code: string; codeVerifier: string; refresh?: string }) {
    return this.tokens({ grant_type: 'authorization_code', code: params.code, redirect_uri: redirectUri('dailymotion') });
  }

  async refreshToken(refreshToken: string): Promise<AuthTokenDetails> {
    const r = await this.tokens({ grant_type: 'refresh_token', refresh_token: refreshToken });
    if (typeof r === 'string') throw new Error(r);
    return r;
  }

  async post(id: string, accessToken: string, postDetails: PostDetails[]): Promise<PostResponse[]> {
    const first = postDetails[0];
    const s = (first.settings || {}) as DailymotionSettingsDto;
    const H = { Authorization: `Bearer ${accessToken}` };
    const slot = await json(await safe(`${API}/file/upload`, { headers: H }));
    if (!slot.upload_url) throw new Error('Dailymotion: could not get an upload URL');
    const up = await json(await streamUpload(slot.upload_url, first.media![0].path, 'file', {}));
    if (!up.url) throw new Error(`Dailymotion: file upload failed ${up.error?.message || ''}`.trim());
    const tags = (s.tags || []).map((t) => t.label || t.value).filter(Boolean).join(',');
    const res = await this.fetch(`${API}/me/videos`, {
      method: 'POST', headers: H,
      body: form({ url: up.url, title: s.title.slice(0, 255), channel: s.channel || 'lifestyle', description: (first.message || '').slice(0, 3000), tags: tags || undefined, published: true, is_created_for_kids: !!s.madeForKids }),
    });
    const j: any = await res.json();
    if (!j.id) throw new Error(`Dailymotion: ${j?.error?.message || 'could not create the video'}`);
    return [{ id: first.id, status: 'completed', postId: String(j.id), releaseURL: `https://www.dailymotion.com/video/${j.id}` }];
  }
}
