import {
  AuthTokenDetails,
  PostDetails,
  PostResponse,
  SocialProvider,
} from '@gitroom/nestjs-libraries/integrations/social/social.integrations.interface';
import { SocialAbstract } from '@gitroom/nestjs-libraries/integrations/social.abstract';
import dayjs from 'dayjs';
import { makeSecureId } from '@gitroom/nestjs-libraries/services/make.secure.id';
import { TelegraphSettingsDto } from '@gitroom/nestjs-libraries/dtos/posts/providers-settings/telegraph.settings.dto';
import { markdownToTelegraph } from '@gitroom/nestjs-libraries/integrations/social/helpers/markdown.to.telegraph';

const API = 'https://api.telegra.ph';

// Telegraph: anonymous publishing. No signup: the API mints an account + token.
export class TelegraphProvider extends SocialAbstract implements SocialProvider {
  identifier = 'telegraph';
  name = 'Telegraph';
  isBetweenSteps = false;
  scopes = [] as string[];
  editor = 'markdown' as const;
  dto = TelegraphSettingsDto;
  maxLength() {
    return 64000; // Telegraph caps page content at ~64 KB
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
      { key: 'authorName', label: 'Author name', validation: `/^.{0,128}$/`, type: 'text' as const },
      { key: 'accessToken', label: 'Existing access token (optional)', validation: `/^.{0,200}$/`, type: 'password' as const },
    ];
  }

  async authenticate(params: { code: string; codeVerifier: string; refresh?: string }) {
    const body = JSON.parse(Buffer.from(params.code, 'base64').toString());
    const authorName = (body.authorName || '').trim() || 'Anonymous';
    try {
      const res = await (
        body.accessToken
          ? fetch(`${API}/getAccountInfo?access_token=${encodeURIComponent(body.accessToken)}&fields=${encodeURIComponent('["short_name","author_name"]')}`)
          : fetch(`${API}/createAccount`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ short_name: authorName.slice(0, 32), author_name: authorName }),
            })
      ).then((r) => r.json());
      if (!res.ok) return 'Telegraph rejected the credentials';
      const token = body.accessToken || res.result.access_token;
      const name = res.result.author_name || res.result.short_name || authorName;
      return {
        refreshToken: '',
        expiresIn: dayjs().add(100, 'years').unix() - dayjs().unix(),
        accessToken: token,
        id: `tgph-${token.slice(0, 12)}`,
        name,
        picture: '',
        username: name,
      };
    } catch {
      return 'Could not reach Telegraph';
    }
  }

  async post(id: string, accessToken: string, postDetails: PostDetails[]): Promise<PostResponse[]> {
    const first = postDetails?.[0];
    const settings = (first?.settings || {}) as TelegraphSettingsDto;
    const content = markdownToTelegraph(first.message);
    // attach uploaded images not already referenced inline
    for (const m of first.media || []) {
      if (m.type === 'image' || m.type === 'gif')
        content.push({ tag: 'figure', children: [{ tag: 'img', attrs: { src: m.path } }] });
    }
    const res = await (
      await this.fetch(`${API}/createPage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          access_token: accessToken,
          title: settings.title,
          ...(settings.author ? { author_name: settings.author } : {}),
          content,
        }),
      })
    ).json();
    if (!res.ok) throw new Error(`Telegraph: ${res.error}`);
    return [{ id: first.id, status: 'completed', postId: res.result.path, releaseURL: res.result.url }];
  }
}
