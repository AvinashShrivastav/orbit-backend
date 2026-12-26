import {
  AuthTokenDetails,
  PostDetails,
  PostResponse,
  SocialProvider,
} from '@gitroom/nestjs-libraries/integrations/social/social.integrations.interface';
import { SocialAbstract } from '@gitroom/nestjs-libraries/integrations/social.abstract';
import { makeSecureId } from '@gitroom/nestjs-libraries/services/make.secure.id';
import { getSsrfSafeDispatcher } from '@gitroom/nestjs-libraries/dtos/webhooks/ssrf.safe.dispatcher';
import dayjs from 'dayjs';
import FormDataUpload from 'form-data';
import { PassThrough, Readable } from 'stream';

// Misskey API (Misskey, Sharkey). The user creates an access token in Settings > API with the
// "Compose or delete notes" and "Write to drive" permissions and pastes it with the server URL.
// accessToken is stored packed as "<instance url>|<token>".
const pack = (url: string, token: string) => `${url}|${token}`;
const unpack = (s: string) => {
  const i = s.indexOf('|');
  return { url: s.slice(0, i), token: s.slice(i + 1) };
};
const cleanUrl = (u: string) => (u || '').trim().replace(/\/+$/, '');
const dispatcher = () => getSsrfSafeDispatcher();

const api = (url: string, token: string, path: string, body: Record<string, any> = {}) =>
  fetch(`${url}/api/${path}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    // @ts-ignore - undici-only option; blocks SSRF to internal IPs
    dispatcher: dispatcher(),
  });

abstract class MisskeyFamilyProvider extends SocialAbstract implements SocialProvider {
  abstract identifier: string;
  abstract name: string;
  abstract flavor: string;
  abstract charLimit: number;
  override maxConcurrentJob = 5;
  isBetweenSteps = false;
  scopes = [] as string[];
  editor = 'normal' as const;
  toolTip =
    'Create the token in Settings > API. Tick "Compose or delete notes" and "Write to your drive".';

  maxLength() {
    return this.charLimit;
  }

  async customFields() {
    return [
      { key: 'instance', label: `${this.flavor} server URL (https://…)`, validation: `/^https:\\/\\/.{3,}$/`, type: 'text' as const },
      { key: 'token', label: 'Access token', validation: `/^.{10,}$/`, type: 'password' as const },
    ];
  }

  async generateAuthUrl() {
    const state = makeSecureId(6);
    return { url: state, codeVerifier: makeSecureId(10), state };
  }

  async refreshToken(): Promise<AuthTokenDetails> {
    return { refreshToken: '', expiresIn: 0, accessToken: '', id: '', name: '', picture: '', username: '' };
  }

  async authenticate(params: { code: string; codeVerifier: string; refresh?: string }) {
    const body = JSON.parse(Buffer.from(params.code, 'base64').toString());
    const url = cleanUrl(body.instance);
    const token = (body.token || '').trim();
    if (!/^https:\/\//.test(url)) return 'The server URL must start with https://';
    try {
      const res = await api(url, token, 'i');
      if (res.status === 401 || res.status === 403) return 'The server rejected the access token';
      if (!res.ok) return `This does not look like a ${this.flavor} server (HTTP ${res.status})`;
      const me: any = await res.json();
      if (!me?.id) return `This server did not return an account. Is it a ${this.flavor} server?`;
      const host = new URL(url).host;
      return {
        refreshToken: '',
        expiresIn: dayjs().add(100, 'years').unix() - dayjs().unix(),
        accessToken: pack(url, token),
        id: `${this.identifier}-${host}-${me.id}`,
        name: me.name || me.username,
        picture: me.avatarUrl || '',
        username: `${me.username}@${host}`,
      };
    } catch {
      return 'Could not reach the server. It must be publicly reachable over https';
    }
  }

  // Streams the file from storage into the server's drive without buffering it in memory
  private async uploadFile(url: string, token: string, fileUrl: string, alt?: string): Promise<string> {
    const media = await this.runStreamedUpload<{ id: string }>(async () => {
      const fileResponse = await fetch(fileUrl, {
        headers: { 'accept-encoding': 'identity' },
        // @ts-ignore - undici-only option; blocks SSRF to internal IPs
        dispatcher: dispatcher(),
      });
      if (!fileResponse.ok || !fileResponse.body) {
        throw new Error(`Failed to fetch media: ${fileResponse.statusText}`);
      }
      const length = Number(fileResponse.headers.get('content-length') || 0);
      const name = fileUrl.split('/').pop()?.split('?')[0] || 'file';
      const form = new FormDataUpload();
      form.append('file', Readable.fromWeb(fileResponse.body as any), {
        filename: name,
        ...(length ? { knownLength: length } : {}),
      });
      form.append('name', name);
      if (alt) form.append('comment', alt.slice(0, 512));

      const res = await fetch(`${url}/api/drive/files/create`, {
        method: 'POST',
        headers: {
          ...form.getHeaders(),
          ...(length ? { 'Content-Length': String(form.getLengthSync()) } : {}),
          Authorization: `Bearer ${token}`,
        },
        body: form.pipe(new PassThrough()),
        duplex: 'half',
        // @ts-ignore - undici-only option; blocks SSRF to internal IPs
        dispatcher: dispatcher(),
      } as any);
      if (!res.ok) {
        throw { response: { status: res.status, data: await res.text().catch(() => '{}') } };
      }
      return (await res.json()) as { id: string };
    }, this.identifier);
    return media.id;
  }

  private async createNote(url: string, token: string, d: PostDetails, replyId?: string) {
    const fileIds = (
      await Promise.all((d.media || []).slice(0, 16).map((m) => this.uploadFile(url, token, m.path, m.alt)))
    ).filter(Boolean);

    const payload: Record<string, any> = {
      text: d.message || null,
      visibility: 'public',
      ...(fileIds.length ? { fileIds } : {}),
      ...(replyId ? { replyId } : {}),
      ...(d.poll?.options?.length >= 2
        ? { poll: { choices: d.poll.options, expiredAfter: Math.max(1, d.poll.duration || 24) * 3600 * 1000 } }
        : {}),
    };
    if (!payload.text && !fileIds.length && !payload.poll) throw new Error(`${this.flavor}: a note needs text, media or a poll`);

    const res = await this.fetch(`${url}/api/notes/create`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      // @ts-ignore - undici-only option; blocks SSRF to internal IPs
      dispatcher: dispatcher(),
    });
    const data: any = await res.json();
    const id = data?.createdNote?.id;
    if (!id) throw new Error(`${this.flavor}: ${data?.error?.message || 'could not create the note'}`);
    return { id: String(id), url: `${url}/notes/${id}` };
  }

  async post(id: string, accessToken: string, postDetails: PostDetails[]): Promise<PostResponse[]> {
    const { url, token } = unpack(accessToken);
    const first = postDetails[0];
    const note = await this.createNote(url, token, first);
    return [{ id: first.id, status: 'completed', postId: note.id, releaseURL: note.url }];
  }

  async comment(
    id: string,
    postId: string,
    lastCommentId: string | undefined,
    accessToken: string,
    postDetails: PostDetails[]
  ): Promise<PostResponse[]> {
    const { url, token } = unpack(accessToken);
    const first = postDetails[0];
    const note = await this.createNote(url, token, first, lastCommentId || postId);
    return [{ id: first.id, status: 'completed', postId: note.id, releaseURL: note.url }];
  }
}

export class MisskeyProvider extends MisskeyFamilyProvider {
  identifier = 'misskey';
  name = 'Misskey';
  flavor = 'Misskey';
  charLimit = 3000;
}

export class SharkeyProvider extends MisskeyFamilyProvider {
  identifier = 'sharkey';
  name = 'Sharkey';
  flavor = 'Sharkey';
  charLimit = 5000; // server default; the instance may set its own
}
