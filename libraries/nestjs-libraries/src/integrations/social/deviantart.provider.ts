import { createHash, randomBytes } from 'crypto';
import { AuthTokenDetails, PostDetails, PostResponse, SocialProvider } from '@gitroom/nestjs-libraries/integrations/social/social.integrations.interface';
import { SocialAbstract, ValidityMedia } from '@gitroom/nestjs-libraries/integrations/social.abstract';
import { makeSecureId } from '@gitroom/nestjs-libraries/services/make.secure.id';
import { DeviantartSettingsDto } from '@gitroom/nestjs-libraries/dtos/posts/providers-settings/latewave.settings.dto';
import { env, form, json, kindOf, redirectUri, safe, streamUpload } from '@gitroom/nestjs-libraries/integrations/social/helpers/oauth.common';

// DeviantArt: OAuth2. Needs DEVIANTART_CLIENT_ID / _SECRET (deviantart.com/developers). Access tokens
// last 1 hour and refresh tokens are single-use. Text-only posts become status updates; an image
// is submitted to Sta.sh and published as a deviation.
const API = 'https://www.deviantart.com/api/v1/oauth2';

export class DeviantartProvider extends SocialAbstract implements SocialProvider {
  identifier = 'deviantart';
  name = 'DeviantArt';
  isBetweenSteps = false;
  scopes = ['user', 'stash', 'publish', 'browse'];
  editor = 'normal' as const;
  dto = DeviantartSettingsDto;
  override maxConcurrentJob = 2;
  maxLength() { return 5000; }

  override async checkValidity(posts: Array<ValidityMedia[]>): Promise<string | true> {
    const items = posts?.[0] || [];
    if (items.length > 1) return 'DeviantArt takes one image per post';
    if (items[0] && kindOf(items[0].path) !== 'image') return 'DeviantArt posts accept an image or text only';
    return true;
  }

  async generateAuthUrl() {
    const state = makeSecureId(6);
    // DeviantArt now rejects authorize requests without a PKCE challenge.
    const codeVerifier = randomBytes(48).toString('base64url');
    const codeChallenge = createHash('sha256').update(codeVerifier).digest('base64url');
    const q = form({ response_type: 'code', client_id: env('DEVIANTART_CLIENT_ID'), redirect_uri: redirectUri('deviantart'), scope: this.scopes.join(' '), state, code_challenge: codeChallenge, code_challenge_method: 'S256' });
    return { url: `https://www.deviantart.com/oauth2/authorize?${q}`, codeVerifier, state };
  }

  private async tokens(body: Record<string, string>): Promise<AuthTokenDetails | string> {
    const res = await safe('https://www.deviantart.com/oauth2/token', {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form({ client_id: env('DEVIANTART_CLIENT_ID'), client_secret: env('DEVIANTART_CLIENT_SECRET'), ...body }),
    });
    const t = await json(res);
    if (!t.access_token) return `DeviantArt: ${t.error_description || t.error || 'token request failed'}`;
    const me = await json(await safe(`${API}/user/whoami`, { headers: { Authorization: `Bearer ${t.access_token}` } }));
    if (!me.userid) return 'DeviantArt: could not read the account';
    return { id: me.userid, name: me.username, accessToken: t.access_token, refreshToken: t.refresh_token, expiresIn: t.expires_in, picture: me.usericon || '', username: me.username };
  }

  async authenticate(params: { code: string; codeVerifier: string; refresh?: string }) {
    return this.tokens({ grant_type: 'authorization_code', code: params.code, redirect_uri: redirectUri('deviantart'), code_verifier: params.codeVerifier });
  }

  async refreshToken(refreshToken: string): Promise<AuthTokenDetails> {
    const r = await this.tokens({ grant_type: 'refresh_token', refresh_token: refreshToken });
    if (typeof r === 'string') throw new Error(r);
    return r;
  }

  async post(id: string, accessToken: string, postDetails: PostDetails[]): Promise<PostResponse[]> {
    const first = postDetails[0];
    const s = (first.settings || {}) as DeviantartSettingsDto;
    const H = { Authorization: `Bearer ${accessToken}` };
    const me = await json(await safe(`${API}/user/whoami`, { headers: H }));
    const image = (first.media || [])[0];

    if (!image) {
      const res = await this.fetch(`${API}/user/statuses/post`, { method: 'POST', headers: H, body: form({ body: first.message }) });
      const j: any = await res.json();
      if (!j.statusid) throw new Error(`DeviantArt: ${j?.error_description || 'could not post the status'}`);
      return [{ id: first.id, status: 'completed', postId: String(j.statusid), releaseURL: `https://www.deviantart.com/${me.username}/posts/${j.statusid}` }];
    }

    const tags = (s.tags || []).map((t) => (t.label || t.value).replace(/\s+/g, '')).filter(Boolean);
    const fields: Record<string, string> = { title: s.title || first.message.slice(0, 50) || 'Untitled', artist_comments: first.message || '' };
    tags.forEach((t, i) => (fields[`tags[${i}]`] = t));
    const up = await streamUpload(`${API}/stash/submit`, image.path, 'test', fields, H);
    const stash: any = await json(up);
    if (!stash.itemid) throw new Error(`DeviantArt: ${stash.error_description || 'stash upload failed'}`);
    const pub = await this.fetch(`${API}/stash/publish`, {
      method: 'POST', headers: H,
      body: form({ itemid: stash.itemid, is_mature: !!s.mature, agree_submission: true, agree_tos: true }),
    });
    const p: any = await pub.json();
    if (p.status !== 'success') throw new Error(`DeviantArt: ${p?.error_description || 'publish failed'}`);
    return [{ id: first.id, status: 'completed', postId: String(p.deviationid), releaseURL: p.url }];
  }
}
