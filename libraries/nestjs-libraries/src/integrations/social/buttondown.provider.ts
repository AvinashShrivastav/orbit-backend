import {
  AuthTokenDetails,
  PostDetails,
  PostResponse,
  SocialProvider,
} from '@gitroom/nestjs-libraries/integrations/social/social.integrations.interface';
import { SocialAbstract } from '@gitroom/nestjs-libraries/integrations/social.abstract';
import dayjs from 'dayjs';
import { makeSecureId } from '@gitroom/nestjs-libraries/services/make.secure.id';
import { ButtondownSettingsDto } from '@gitroom/nestjs-libraries/dtos/posts/providers-settings/buttondown.settings.dto';

const API = 'https://api.buttondown.com/v1';

export class ButtondownProvider extends SocialAbstract implements SocialProvider {
  identifier = 'buttondown';
  name = 'Buttondown';
  isBetweenSteps = false;
  scopes = [] as string[];
  editor = 'markdown' as const;
  dto = ButtondownSettingsDto;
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
      { key: 'apiKey', label: 'API key', validation: `/^.{10,}$/`, type: 'password' as const },
    ];
  }

  async authenticate(params: { code: string; codeVerifier: string; refresh?: string }) {
    const body = JSON.parse(Buffer.from(params.code, 'base64').toString());
    const key = (body.apiKey || '').trim();
    try {
      const res = await fetch(`${API}/newsletters`, {
        headers: { Authorization: `Token ${key}` },
      });
      if (res.status === 401 || res.status === 403) return 'Buttondown rejected the API key';
      if (!res.ok) return 'Could not read your Buttondown account';
      const data = await res.json();
      const n = data?.results?.[0];
      if (!n) return 'No newsletter found on this Buttondown account';
      return {
        refreshToken: '',
        expiresIn: dayjs().add(100, 'years').unix() - dayjs().unix(),
        accessToken: key,
        id: `buttondown-${n.id || n.username}`,
        name: n.name || n.username,
        picture: '',
        username: n.username || n.name,
      };
    } catch {
      return 'Could not reach Buttondown';
    }
  }

  async post(id: string, accessToken: string, postDetails: PostDetails[]): Promise<PostResponse[]> {
    const first = postDetails?.[0];
    const s = (first?.settings || {}) as ButtondownSettingsDto;

    // inline any attached images so they appear in the email body
    const images = (first.media || [])
      .filter((m) => m.type === 'image' || m.type === 'gif')
      .map((m) => `\n\n![${m.alt || ''}](${m.path})`)
      .join('');

    const res = await this.fetch(`${API}/emails`, {
      method: 'POST',
      headers: { Authorization: `Token ${accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        subject: s.subject,
        // Buttondown auto-detects Markdown vs HTML; the comment pins Markdown (documented) so inline
        // HTML can't flip the mode, and a body starting with '---' is not read as front matter
        body: `<!-- buttondown-editor-mode: plaintext -->\n${first.message + images}`,
        status: s.status || 'draft',
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(`Buttondown: ${data?.detail || JSON.stringify(data).slice(0, 200)}`);
    return [{ id: first.id, status: 'completed', postId: data.id, releaseURL: data.absolute_url || '' }];
  }
}
