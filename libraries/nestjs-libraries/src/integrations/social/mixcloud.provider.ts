import { AuthTokenDetails, PostDetails, PostResponse, SocialProvider } from '@gitroom/nestjs-libraries/integrations/social/social.integrations.interface';
import { SocialAbstract, ValidityMedia } from '@gitroom/nestjs-libraries/integrations/social.abstract';
import { makeSecureId } from '@gitroom/nestjs-libraries/services/make.secure.id';
import { MediaPostSettingsDto } from '@gitroom/nestjs-libraries/dtos/posts/providers-settings/latewave.settings.dto';
import { env, farFuture, form, json, kindOf, redirectUri, safe, streamUpload } from '@gitroom/nestjs-libraries/integrations/social/helpers/oauth.common';

// Mixcloud: OAuth2. Needs MIXCLOUD_CLIENT_ID / _SECRET (mixcloud.com/developers). Uploads one audio
// file (mp3 or m4a) as a show. The access token does not expire.
export class MixcloudProvider extends SocialAbstract implements SocialProvider {
  identifier = 'mixcloud';
  name = 'Mixcloud';
  isBetweenSteps = false;
  scopes = [] as string[];
  editor = 'normal' as const;
  dto = MediaPostSettingsDto;
  override maxConcurrentJob = 1;
  maxLength() { return 1000; }

  override async checkValidity(posts: Array<ValidityMedia[]>): Promise<string | true> {
    const items = posts?.[0] || [];
    if (items.length !== 1 || kindOf(items[0].path) !== 'audio') return 'Mixcloud needs exactly one audio file (mp3 or m4a)';
    return true;
  }

  async generateAuthUrl() {
    const state = makeSecureId(6);
    const q = form({ client_id: env('MIXCLOUD_CLIENT_ID'), redirect_uri: redirectUri('mixcloud'), state });
    return { url: `https://www.mixcloud.com/oauth/authorize?${q}`, codeVerifier: makeSecureId(10), state };
  }

  async refreshToken(): Promise<AuthTokenDetails> {
    return { refreshToken: '', expiresIn: 0, accessToken: '', id: '', name: '', picture: '', username: '' };
  }

  async authenticate(params: { code: string; codeVerifier: string; refresh?: string }) {
    const q = form({ client_id: env('MIXCLOUD_CLIENT_ID'), redirect_uri: redirectUri('mixcloud'), client_secret: env('MIXCLOUD_CLIENT_SECRET'), code: params.code });
    const t = await json(await safe(`https://www.mixcloud.com/oauth/access_token?${q}`));
    if (!t.access_token) return `Mixcloud: ${t.error || 'token exchange failed'}`;
    const me = await json(await safe(`https://api.mixcloud.com/me/?access_token=${encodeURIComponent(t.access_token)}`));
    if (!me.username) return 'Mixcloud: could not read the account';
    return { id: me.username, name: me.name || me.username, accessToken: t.access_token, refreshToken: '', expiresIn: farFuture(), picture: me.pictures?.medium || '', username: me.username };
  }

  async post(id: string, accessToken: string, postDetails: PostDetails[]): Promise<PostResponse[]> {
    const first = postDetails[0];
    const s = (first.settings || {}) as MediaPostSettingsDto;
    const audio = (first.media || []).find((m) => kindOf(m.path) === 'audio') || first.media![0];
    const fields: Record<string, string> = { name: s.title.slice(0, 100), description: (first.message || '').slice(0, 1000) };
    (s.tags || []).slice(0, 5).forEach((t, i) => (fields[`tags-${i}-tag`] = (t.label || t.value).slice(0, 20)));
    const res = await streamUpload(`https://api.mixcloud.com/upload/?access_token=${encodeURIComponent(accessToken)}`, audio.path, 'mp3', fields);
    const j: any = await json(res);
    if (!j?.result?.success) throw new Error(`Mixcloud: ${j?.error?.message || j?.result?.message || 'upload failed'}`);
    const key = String(j.result.key || '');
    return [{ id: first.id, status: 'completed', postId: key, releaseURL: key ? `https://www.mixcloud.com${key}` : `https://www.mixcloud.com/${id}/` }];
  }
}
