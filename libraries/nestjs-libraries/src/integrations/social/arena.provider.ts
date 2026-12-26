import {
  AuthTokenDetails,
  PostDetails,
  PostResponse,
  SocialProvider,
} from '@gitroom/nestjs-libraries/integrations/social/social.integrations.interface';
import { SocialAbstract } from '@gitroom/nestjs-libraries/integrations/social.abstract';
import dayjs from 'dayjs';
import { makeSecureId } from '@gitroom/nestjs-libraries/services/make.secure.id';
import { ArenaSettingsDto } from '@gitroom/nestjs-libraries/dtos/posts/providers-settings/arena.settings.dto';

const API = 'https://api.are.na/v3';
// accessToken packed as "<channel id>|<token>"
const pack = (channelId: string | number, token: string) => `${channelId}|${token}`;
const unpack = (s: string) => {
  const i = s.indexOf('|');
  return { channelId: s.slice(0, i), token: s.slice(i + 1) };
};
const headers = (t: string) => ({ Authorization: `Bearer ${t}`, 'Content-Type': 'application/json' });

// Are.na: visual bookmarking. A post becomes a block (text, link or image) in one channel.
export class ArenaProvider extends SocialAbstract implements SocialProvider {
  identifier = 'arena';
  name = 'Are.na';
  isBetweenSteps = false;
  scopes = [] as string[];
  editor = 'markdown' as const;
  dto = ArenaSettingsDto;
  maxLength() {
    return 10000;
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
      { key: 'token', label: 'Personal access token (are.na/settings)', validation: `/^.{10,}$/`, type: 'password' as const },
      { key: 'channel', label: 'Channel slug or id to post into', validation: `/^[\\w-]{1,100}$/`, type: 'text' as const },
    ];
  }

  async authenticate(params: { code: string; codeVerifier: string; refresh?: string }) {
    const body = JSON.parse(Buffer.from(params.code, 'base64').toString());
    const token = (body.token || '').trim();
    const channel = (body.channel || '').trim();
    try {
      const meRes = await fetch(`${API}/me`, { headers: headers(token) });
      if (meRes.status === 401 || meRes.status === 403) return 'Are.na rejected the access token';
      if (!meRes.ok) return 'Could not read your Are.na account';
      const me = await meRes.json();

      const chRes = await fetch(`${API}/channels/${encodeURIComponent(channel)}`, { headers: headers(token) });
      if (chRes.status === 404) return 'Channel not found. Use its slug (from the URL) or numeric id';
      if (!chRes.ok) return 'Could not read that channel';
      const ch = await chRes.json();
      if (ch?.can && ch.can.add_to === false) return 'This token cannot add blocks to that channel';

      return {
        refreshToken: '',
        expiresIn: dayjs().add(100, 'years').unix() - dayjs().unix(),
        accessToken: pack(ch.id, token),
        id: `arena-${ch.id}`,
        name: ch.title || ch.slug,
        picture: me.avatar || '',
        username: me.slug || me.username || me.name,
      };
    } catch {
      return 'Could not reach Are.na';
    }
  }

  private async block(token: string, channelId: string, payload: Record<string, any>) {
    const res = await this.fetch(`${API}/blocks`, {
      method: 'POST',
      headers: headers(token),
      body: JSON.stringify({ ...payload, channels: [{ id: Number(channelId) || channelId }] }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(`Are.na: ${data?.error || data?.message || res.status}`);
    return data;
  }

  async post(id: string, accessToken: string, postDetails: PostDetails[]): Promise<PostResponse[]> {
    const { channelId, token } = unpack(accessToken);
    const first = postDetails?.[0];
    const s = (first?.settings || {}) as ArenaSettingsDto;
    const images = (first.media || []).filter((m) => m.type === 'image' || m.type === 'gif');
    const text = first.message || '';

    const created: any[] = [];
    if (images.length) {
      // one image block per image; the post text describes the first
      for (let i = 0; i < images.length; i++) {
        created.push(
          await this.block(token, channelId, {
            value: images[i].path,
            ...(i === 0 && s.title ? { title: s.title } : {}),
            ...(i === 0 && text ? { description: text } : {}),
            ...(images[i].alt ? { alt_text: images[i].alt } : {}),
          })
        );
      }
    } else if (s.url) {
      created.push(
        await this.block(token, channelId, {
          value: s.url,
          ...(s.title ? { title: s.title } : {}),
          ...(text ? { description: text } : {}),
        })
      );
    } else {
      created.push(
        await this.block(token, channelId, { value: text, ...(s.title ? { title: s.title } : {}) })
      );
    }

    const b = created[0];
    return [{ id: first.id, status: 'completed', postId: String(b.id), releaseURL: `https://www.are.na/block/${b.id}` }];
  }
}
