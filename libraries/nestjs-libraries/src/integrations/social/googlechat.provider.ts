import { AuthTokenDetails, PostDetails, PostResponse, SocialProvider } from '@gitroom/nestjs-libraries/integrations/social/social.integrations.interface';
import { SocialAbstract } from '@gitroom/nestjs-libraries/integrations/social.abstract';
import { makeSecureId } from '@gitroom/nestjs-libraries/services/make.secure.id';
import { getSsrfSafeDispatcher } from '@gitroom/nestjs-libraries/dtos/webhooks/ssrf.safe.dispatcher';
import { farFuture, markdownToGoogleChat } from '@gitroom/nestjs-libraries/integrations/social/helpers/chat.common';

// Google Chat via an incoming webhook (Space > Apps & integrations > Webhooks). No approval or
// OAuth needed. Connect only checks the URL's shape: testing it would post a message to the space.
interface Packed { url: string }
const WEBHOOK = /^https:\/\/chat\.googleapis\.com\/v1\/spaces\/([\w-]+)\/messages\?(?=.*\bkey=[\w-]+)(?=.*\btoken=[\w%-]+)/;

export class GoogleChatProvider extends SocialAbstract implements SocialProvider {
  identifier = 'googlechat';
  name = 'Google Chat';
  override maxConcurrentJob = 3;
  isBetweenSteps = false;
  scopes = [] as string[];
  editor = 'normal' as const;
  toolTip = 'Space name > Apps & integrations > Webhooks > Add webhook, then copy its URL.';
  maxLength() { return 4000; }

  async customFields() {
    return [
      { key: 'webhook', label: 'Webhook URL', validation: `/^https:\\/\\/chat\\.googleapis\\.com\\/v1\\/spaces\\/.+$/`, type: 'password' as const },
      { key: 'label', label: 'Name for this space', validation: `/^.{1,60}$/`, type: 'text' as const },
    ];
  }
  async generateAuthUrl() { const state = makeSecureId(6); return { url: state, codeVerifier: makeSecureId(10), state }; }
  async refreshToken(): Promise<AuthTokenDetails> { return { refreshToken: '', expiresIn: 0, accessToken: '', id: '', name: '', picture: '', username: '' }; }

  async authenticate(params: { code: string; codeVerifier: string }) {
    const b = JSON.parse(Buffer.from(params.code, 'base64').toString());
    const url = String(b.webhook || '').trim();
    const m = WEBHOOK.exec(url);
    if (!m) return 'That is not a Google Chat webhook URL (chat.googleapis.com/v1/spaces/…?key=…&token=…)';
    const packed: Packed = { url };
    return {
      refreshToken: '', expiresIn: farFuture(), accessToken: JSON.stringify(packed),
      id: `googlechat-${m[1]}`, name: String(b.label || 'Google Chat space').trim(), picture: '', username: m[1],
    };
  }

  private async send(t: Packed, d: PostDetails, thread?: string) {
    const images = (d.media || []).filter((x) => x.type === 'image' || x.type === 'gif');
    const others = (d.media || []).filter((x) => !(x.type === 'image' || x.type === 'gif'));
    const text = markdownToGoogleChat(d.message || '') + others.map((m) => `\n<${m.path}|${m.alt || 'attachment'}>`).join('');
    if (!text.trim() && !images.length) throw new Error('Google Chat: a message needs text or media');
    const u = new URL(t.url);
    if (thread) { u.searchParams.set('messageReplyOption', 'REPLY_MESSAGE_FALLBACK_TO_NEW_THREAD'); }
    const body: Record<string, any> = {
      ...(text.trim() ? { text } : {}),
      ...(images.length ? { cardsV2: [{ cardId: makeSecureId(6), card: { sections: [{ widgets: images.slice(0, 10).map((m) => ({ image: { imageUrl: m.path, altText: m.alt || 'image' } })) }] } }] } : {}),
      ...(thread ? { thread: { threadKey: thread } } : {}),
    };
    const res = await this.fetch(u.toString(), {
      method: 'POST', headers: { 'Content-Type': 'application/json; charset=UTF-8' }, body: JSON.stringify(body),
      // @ts-ignore - undici-only option; blocks SSRF to internal IPs
      dispatcher: getSsrfSafeDispatcher(),
    });
    const j: any = await res.json();
    if (!j.name) throw new Error(`Google Chat: ${j?.error?.message || 'could not send'}`);
    const space = /spaces\/([^/]+)/.exec(j.name)?.[1];
    return { id: String(j.name), threadKey: String(j.thread?.name || ''), url: `https://chat.google.com/room/${space}` };
  }

  async post(id: string, accessToken: string, details: PostDetails[]): Promise<PostResponse[]> {
    // the first message's own id doubles as the thread key so later comments can join it
    const key = `postiz-${details[0].id}`;
    const m = await this.send(JSON.parse(accessToken), details[0], key);
    return [{ id: details[0].id, status: 'completed', postId: key, releaseURL: m.url }];
  }
  async comment(id: string, postId: string, last: string | undefined, accessToken: string, details: PostDetails[]): Promise<PostResponse[]> {
    const m = await this.send(JSON.parse(accessToken), details[0], postId);
    return [{ id: details[0].id, status: 'completed', postId, releaseURL: m.url }];
  }
}
