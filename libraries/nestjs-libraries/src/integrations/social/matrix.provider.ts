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
import { markdownToHtml } from '@gitroom/nestjs-libraries/integrations/social/helpers/markdown.to.html';

// Matrix client-server API. One channel = one room. The user pastes their homeserver URL,
// an access token (Element: Settings > Help & About > Access token, or a bot account's token)
// and a room id or alias. The account must be able to post in the room.
interface Packed {
  hs: string;
  token: string;
  roomId: string;
}

const call = (url: string, init: RequestInit = {}) =>
  fetch(url, {
    ...init,
    // @ts-ignore - undici-only option; blocks SSRF to internal IPs
    dispatcher: getSsrfSafeDispatcher(),
  });

const enc = encodeURIComponent;
const MAX_UPLOAD = 50 * 1024 * 1024;

export class MatrixProvider extends SocialAbstract implements SocialProvider {
  identifier = 'matrix';
  name = 'Matrix';
  override maxConcurrentJob = 3;
  isBetweenSteps = false;
  scopes = [] as string[];
  editor = 'markdown' as const;
  toolTip = 'Element: Settings > Help & About > Access token. A separate bot account is safer than your own token.';

  maxLength() {
    return 60000; // events are capped at 65 KB in total
  }

  async customFields() {
    return [
      { key: 'homeserver', label: 'Homeserver URL', defaultValue: 'https://matrix.org', validation: `/^https:\\/\\/.{3,}$/`, type: 'text' as const },
      { key: 'token', label: 'Access token', validation: `/^.{10,}$/`, type: 'password' as const },
      { key: 'room', label: 'Room id or alias (!abc:server or #room:server)', validation: `/^[!#][^:\\s]+:.+$/`, type: 'text' as const },
    ];
  }

  async generateAuthUrl() {
    const state = makeSecureId(6);
    return { url: state, codeVerifier: makeSecureId(10), state };
  }

  async refreshToken(): Promise<AuthTokenDetails> {
    return { refreshToken: '', expiresIn: 0, accessToken: '', id: '', name: '', picture: '', username: '' };
  }

  private headers(token: string, extra: Record<string, string> = {}) {
    return { Authorization: `Bearer ${token}`, ...extra };
  }

  async authenticate(params: { code: string; codeVerifier: string; refresh?: string }) {
    const body = JSON.parse(Buffer.from(params.code, 'base64').toString());
    const hs = String(body.homeserver || 'https://matrix.org').trim().replace(/\/+$/, '');
    const token = String(body.token || '').trim();
    const room = String(body.room || '').trim();
    if (!/^https:\/\//.test(hs)) return 'The homeserver URL must start with https://';
    if (!/^[!#][^:\s]+:.+$/.test(room)) return 'Enter the room as !id:server or #alias:server';
    try {
      const who = await call(`${hs}/_matrix/client/v3/account/whoami`, { headers: this.headers(token) });
      if (who.status === 401 || who.status === 403) return 'The homeserver rejected the access token';
      if (!who.ok) return `This does not look like a Matrix homeserver (HTTP ${who.status})`;
      const { user_id } = (await who.json()) as { user_id: string };

      let roomId = room;
      if (room.startsWith('#')) {
        const r = await call(`${hs}/_matrix/client/v3/directory/room/${enc(room)}`, { headers: this.headers(token) });
        if (!r.ok) return `Room alias ${room} was not found`;
        roomId = ((await r.json()) as any).room_id;
      }

      // joins if needed; a no-op when already a member
      const join = await call(`${hs}/_matrix/client/v3/join/${enc(room)}`, {
        method: 'POST',
        headers: this.headers(token, { 'Content-Type': 'application/json' }),
        body: '{}',
      });
      if (!join.ok) {
        const e: any = await join.json().catch(() => ({}));
        return `Could not join the room: ${e?.error || `HTTP ${join.status}`}`.slice(0, 160);
      }

      let roomName = room;
      const n = await call(`${hs}/_matrix/client/v3/rooms/${enc(roomId)}/state/m.room.name`, { headers: this.headers(token) });
      if (n.ok) roomName = ((await n.json()) as any).name || room;

      const packed: Packed = { hs, token, roomId };
      return {
        refreshToken: '',
        expiresIn: dayjs().add(100, 'years').unix() - dayjs().unix(),
        accessToken: JSON.stringify(packed),
        id: `matrix-${roomId}`,
        name: roomName,
        picture: '',
        username: user_id,
      };
    } catch {
      return 'Could not reach the homeserver. It must be publicly reachable over https';
    }
  }

  private async upload(t: Packed, fileUrl: string) {
    const f = await call(fileUrl);
    if (!f.ok) throw new Error(`Failed to fetch media: ${f.statusText}`);
    const size = Number(f.headers.get('content-length') || 0);
    if (size > MAX_UPLOAD) throw new Error('Matrix: file is larger than 50 MB');
    const buf = Buffer.from(await f.arrayBuffer());
    const mime = f.headers.get('content-type') || 'application/octet-stream';
    const name = fileUrl.split('/').pop()?.split('?')[0] || 'file';
    const res = await call(`${t.hs}/_matrix/media/v3/upload?filename=${enc(name)}`, {
      method: 'POST',
      headers: this.headers(t.token, { 'Content-Type': mime }),
      body: buf,
    });
    if (!res.ok) throw new Error(`Matrix upload failed: HTTP ${res.status}`);
    const { content_uri } = (await res.json()) as { content_uri: string };
    return { uri: content_uri, mime, size: buf.length, name };
  }

  private async send(t: Packed, content: Record<string, any>) {
    const res = await this.fetch(
      `${t.hs}/_matrix/client/v3/rooms/${enc(t.roomId)}/send/m.room.message/${makeSecureId(16)}`,
      {
        method: 'PUT',
        headers: this.headers(t.token, { 'Content-Type': 'application/json' }),
        body: JSON.stringify(content),
        // @ts-ignore - undici-only option; blocks SSRF to internal IPs
        dispatcher: getSsrfSafeDispatcher(),
      }
    );
    const data: any = await res.json();
    if (!data?.event_id) throw new Error(`Matrix: ${data?.error || 'could not send the message'}`);
    return String(data.event_id);
  }

  // Sends media first, then the text. Every event joins the thread when threadRoot is set.
  private async postOne(t: Packed, d: PostDetails, threadRoot?: string) {
    const rel = (first: string | undefined) =>
      threadRoot || first ? { 'm.relates_to': { rel_type: 'm.thread', event_id: threadRoot || first } } : {};
    let firstId: string | undefined;

    if (d.message?.trim()) {
      firstId = await this.send(t, {
        msgtype: 'm.text',
        body: d.message,
        format: 'org.matrix.custom.html',
        formatted_body: markdownToHtml(d.message),
        ...rel(undefined),
      });
    }
    for (const m of d.media || []) {
      const up = await this.upload(t, m.path);
      const msgtype = m.type === 'video' ? 'm.video' : m.type === 'audio' ? 'm.audio' : m.type === 'image' || m.type === 'gif' ? 'm.image' : 'm.file';
      const id = await this.send(t, {
        msgtype,
        body: m.alt || up.name,
        url: up.uri,
        info: { mimetype: up.mime, size: up.size },
        ...rel(firstId),
      });
      firstId = firstId || id;
    }
    if (!firstId) throw new Error('Matrix: a message needs text or media');
    return firstId;
  }

  async post(id: string, accessToken: string, postDetails: PostDetails[]): Promise<PostResponse[]> {
    const t = JSON.parse(accessToken) as Packed;
    const first = postDetails[0];
    const eventId = await this.postOne(t, first);
    return [{ id: first.id, status: 'completed', postId: eventId, releaseURL: `https://matrix.to/#/${t.roomId}/${eventId}` }];
  }

  async comment(
    id: string,
    postId: string,
    lastCommentId: string | undefined,
    accessToken: string,
    postDetails: PostDetails[]
  ): Promise<PostResponse[]> {
    const t = JSON.parse(accessToken) as Packed;
    const first = postDetails[0];
    const eventId = await this.postOne(t, first, postId);
    return [{ id: first.id, status: 'completed', postId: eventId, releaseURL: `https://matrix.to/#/${t.roomId}/${eventId}` }];
  }
}
