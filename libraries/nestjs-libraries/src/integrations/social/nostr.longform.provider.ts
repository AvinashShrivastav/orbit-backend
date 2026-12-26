import {
  AuthTokenDetails,
  PostDetails,
  PostResponse,
  SocialProvider,
} from '@gitroom/nestjs-libraries/integrations/social/social.integrations.interface';
import { makeSecureId } from '@gitroom/nestjs-libraries/services/make.secure.id';
import dayjs from 'dayjs';
import { SocialAbstract } from '@gitroom/nestjs-libraries/integrations/social.abstract';
import { getPublicKey, Relay, nip19, SimplePool } from 'nostr-tools';
import {
  buildLongformEvent,
  parseSecretKey,
} from '@gitroom/nestjs-libraries/integrations/social/helpers/nostr.longform';
import WebSocket from 'ws';
import { AuthService } from '@gitroom/helpers/auth/auth.service';
import { NostrLongformSettingsDto } from '@gitroom/nestjs-libraries/dtos/posts/providers-settings/nostr.longform.settings.dto';

// @ts-ignore
global.WebSocket = WebSocket;

// Long-form articles (NIP-23, kind 30023). One signed event published to relays shows up in
// every reader app that reads from them: Habla, YakiHonne, Highlighter, Flycat, Pareto, Primal.
export const DEFAULT_RELAYS = [
  'wss://relay.damus.io',
  'wss://nos.lol',
  'wss://relay.primal.net',
  'wss://relay.snort.social',
];

const pool = new SimplePool();

export class NostrLongformProvider extends SocialAbstract implements SocialProvider {
  override maxConcurrentJob = 5;
  identifier = 'nostr-longform';
  name = 'Nostr (long-form articles)';
  isBetweenSteps = false;
  scopes = [] as string[];
  editor = 'markdown' as const;
  dto = NostrLongformSettingsDto;
  toolTip =
    'Publishes NIP-23 articles. One publish appears in Habla, YakiHonne, Highlighter, Flycat, Pareto and Primal. Use your hex key or nsec.';

  maxLength() {
    return 200000;
  }

  async customFields() {
    return [
      { key: 'password', label: 'Nostr private key (hex or nsec)', validation: `/^.{3,}$/`, type: 'password' as const },
      { key: 'relays', label: 'Extra relays, comma separated (optional)', validation: `/^.{0,500}$/`, type: 'text' as const },
    ];
  }

  async refreshToken(): Promise<AuthTokenDetails> {
    return { refreshToken: '', expiresIn: 0, accessToken: '', id: '', name: '', picture: '', username: '' };
  }

  async generateAuthUrl() {
    const state = makeSecureId(17);
    return { url: state, codeVerifier: makeSecureId(10), state };
  }

  private relayList(extra?: string) {
    const more = (extra || '')
      .split(',')
      .map((r) => r.trim())
      .filter((r) => /^wss:\/\/[^\s]+$/.test(r));
    return Array.from(new Set([...DEFAULT_RELAYS, ...more]));
  }

  private async profile(pubkey: string, relays: string[]) {
    try {
      const evt = await pool.get(relays, { kinds: [0], authors: [pubkey], limit: 1 });
      return evt ? JSON.parse(evt.content || '{}') : {};
    } catch {
      return {};
    }
  }

  async authenticate(params: { code: string; codeVerifier: string; refresh?: string }) {
    try {
      const body = JSON.parse(Buffer.from(params.code, 'base64').toString());
      const sk = parseSecretKey(body.password);
      const pubkey = getPublicKey(sk);
      const relays = this.relayList(body.relays);
      const user = await this.profile(pubkey, relays);
      return {
        // prefixed so the same key can also be connected to the plain Nostr (notes) provider
        id: `nostr-lf-${pubkey}`,
        name: user.display_name || user.displayName || user.name || nip19.npubEncode(pubkey).slice(0, 14),
        accessToken: AuthService.signJWT({ password: body.password, relays: body.relays || '' }),
        refreshToken: '',
        expiresIn: dayjs().add(200, 'year').unix() - dayjs().unix(),
        picture: user.picture || '',
        username: user.name || nip19.npubEncode(pubkey),
      };
    } catch {
      return 'Invalid private key. Use 64 hex characters or an nsec';
    }
  }

  private async sendToRelays(relays: string[], event: any) {
    const results = await Promise.all(
      relays.map(async (url) => {
        try {
          const relay = await Promise.race([
            Relay.connect(url),
            new Promise<never>((_, rej) => setTimeout(() => rej(new Error('connect timeout')), 6000)),
          ]);
          await Promise.race([
            relay.publish(event),
            new Promise<never>((_, rej) => setTimeout(() => rej(new Error('publish timeout')), 8000)),
          ]);
          relay.close();
          return { url, ok: true };
        } catch (e: any) {
          return { url, ok: false, error: String(e?.message || e) };
        }
      })
    );
    return results;
  }

  async post(id: string, accessToken: string, postDetails: PostDetails[]): Promise<PostResponse[]> {
    const { password, relays: extra } = AuthService.verifyJWT(accessToken) as any;
    const first = postDetails?.[0];
    const s = (first?.settings || {}) as NostrLongformSettingsDto;
    const sk = parseSecretKey(password);
    const pubkey = getPublicKey(sk);

    const cover = (first.media || []).find((m) => m.type === 'image' || m.type === 'gif')?.path;
    const { event, d } = buildLongformEvent(sk, s, first.message, cover);

    const results = await this.sendToRelays(this.relayList(extra), event);
    const accepted = results.filter((r) => r.ok).length;
    if (!accepted) {
      throw new Error(`Nostr: no relay accepted the article (${results.map((r) => `${r.url}: ${r.error}`).join('; ')})`);
    }

    const naddr = nip19.naddrEncode({ kind: 30023, pubkey, identifier: d, relays: this.relayList(extra).slice(0, 3) });
    return [
      {
        id: first.id,
        postId: event.id,
        releaseURL: `https://habla.news/a/${naddr}`,
        status: 'completed',
      },
    ];
  }
}
