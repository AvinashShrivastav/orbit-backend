import { AuthTokenDetails, PostDetails, PostResponse, SocialProvider } from '@gitroom/nestjs-libraries/integrations/social/social.integrations.interface';
import { SocialAbstract } from '@gitroom/nestjs-libraries/integrations/social.abstract';
import { env, farFuture, form, json, redirectUri, safe } from '@gitroom/nestjs-libraries/integrations/social/helpers/oauth.common';
import { oauth1Header } from '@gitroom/nestjs-libraries/integrations/social/helpers/oauth1';

// Plurk: OAuth 1.0a. Needs PLURK_CLIENT_ID (consumer key) / PLURK_CLIENT_SECRET (plurk.com/PlurkApp).
// codeVerifier carries "requestToken:requestSecret" (same trick as X) and the access token is stored as "token|secret".
const BASE = 'https://www.plurk.com';

const creds = (token?: string, tokenSecret?: string) => ({ consumerKey: env('PLURK_CLIENT_ID'), consumerSecret: env('PLURK_CLIENT_SECRET'), token, tokenSecret });
const parse = (s: string) => Object.fromEntries(new URLSearchParams(s)) as Record<string, string>;

async function signed(url: string, c: ReturnType<typeof creds>, body: Record<string, string> = {}, extra: Record<string, string> = {}) {
  return safe(url, {
    method: 'POST',
    headers: { Authorization: oauth1Header('POST', url, c, body, extra), 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form(body),
  });
}

export class PlurkProvider extends SocialAbstract implements SocialProvider {
  identifier = 'plurk';
  name = 'Plurk';
  isBetweenSteps = false;
  scopes = [] as string[];
  editor = 'normal' as const;
  override maxConcurrentJob = 2;
  maxLength() { return 360; }

  async generateAuthUrl() {
    const res = await signed(`${BASE}/OAuth/request_token`, creds(), {}, { oauth_callback: redirectUri('plurk') });
    const t = parse(await res.text());
    if (!t.oauth_token) throw new Error(`Plurk rejected the app keys (HTTP ${res.status}). Check PLURK_CLIENT_ID and PLURK_CLIENT_SECRET`);
    return { url: `${BASE}/OAuth/authorize?oauth_token=${encodeURIComponent(t.oauth_token)}`, codeVerifier: `${t.oauth_token}:${t.oauth_token_secret}`, state: t.oauth_token };
  }

  async refreshToken(): Promise<AuthTokenDetails> {
    return { refreshToken: '', expiresIn: 0, accessToken: '', id: '', name: '', picture: '', username: '' };
  }

  async authenticate(params: { code: string; codeVerifier: string; refresh?: string }) {
    // codeVerifier is "requestToken:requestSecret"; code is the oauth_verifier from the callback
    const [requestToken, requestSecret] = (params.codeVerifier || '').split(':');
    if (!requestToken || !requestSecret) return 'Plurk: the connect session expired. Start again';
    const res = await signed(`${BASE}/OAuth/access_token`, creds(requestToken, requestSecret), {}, { oauth_verifier: params.code });
    const t = parse(await res.text());
    if (!t.oauth_token) return `Plurk did not accept the authorization (HTTP ${res.status}). Start the connection again`;
    const me = await json(await signed(`${BASE}/APP/Users/currUser`, creds(t.oauth_token, t.oauth_token_secret)));
    const u = me?.user_info || me;
    if (!u?.id) return 'Plurk: could not read the account';
    return {
      id: String(u.id), name: u.display_name || u.nick_name, accessToken: `${t.oauth_token}|${t.oauth_token_secret}`, refreshToken: '', expiresIn: farFuture(),
      picture: u.has_profile_image ? `https://avatars.plurk.com/${u.id}-medium${u.avatar || ''}.gif` : '', username: u.nick_name,
    };
  }

  private async add(accessToken: string, path: string, body: Record<string, string>) {
    const [token, secret] = accessToken.split('|');
    const res = await signed(`${BASE}/APP/${path}`, creds(token, secret), body);
    const j: any = await json(res);
    if (j?.error_text) throw new Error(`Plurk: ${j.error_text}`);
    return j;
  }

  private content(d: PostDetails) {
    return [d.message, ...(d.media || []).map((m) => m.path)].filter(Boolean).join(' ').slice(0, 360); // Plurk shows image links inline
  }

  async post(id: string, accessToken: string, postDetails: PostDetails[]): Promise<PostResponse[]> {
    const first = postDetails[0];
    const j = await this.add(accessToken, 'Timeline/plurkAdd', { content: this.content(first), qualifier: ':' });
    if (!j.plurk_id) throw new Error('Plurk: the plurk was not created');
    return [{ id: first.id, status: 'completed', postId: String(j.plurk_id), releaseURL: `https://www.plurk.com/p/${Number(j.plurk_id).toString(36)}` }];
  }

  async comment(id: string, postId: string, lastCommentId: string | undefined, accessToken: string, postDetails: PostDetails[]): Promise<PostResponse[]> {
    const first = postDetails[0];
    const j = await this.add(accessToken, 'Responses/responseAdd', { plurk_id: postId, content: this.content(first), qualifier: ':' });
    return [{ id: first.id, status: 'completed', postId: String(j.object?.id || postId), releaseURL: `https://www.plurk.com/p/${Number(postId).toString(36)}` }];
  }
}
