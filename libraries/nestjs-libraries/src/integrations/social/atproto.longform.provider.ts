import {
  AuthTokenDetails,
  PostDetails,
  PostResponse,
  SocialProvider,
} from '@gitroom/nestjs-libraries/integrations/social/social.integrations.interface';
import { SocialAbstract } from '@gitroom/nestjs-libraries/integrations/social.abstract';
import { makeSecureId } from '@gitroom/nestjs-libraries/services/make.secure.id';
import { BskyAgent } from '@atproto/api';
import dayjs from 'dayjs';
import { getSsrfSafeFetch } from '@gitroom/nestjs-libraries/dtos/webhooks/ssrf.safe.dispatcher';
import { AtprotoLongformSettingsDto } from '@gitroom/nestjs-libraries/dtos/posts/providers-settings/atproto.longform.settings.dto';
import { markdownToLeafletBlocks } from '@gitroom/nestjs-libraries/integrations/social/helpers/markdown.to.leaflet';
import { isSafePublicHttpsUrl } from '@gitroom/nestjs-libraries/dtos/webhooks/webhook.url.validator';

// Long-form records on the AT Protocol: written to the user's own repository (PDS), so the
// login is the same app password as Bluesky. WhiteWind and Leaflet read these records.
interface Packed {
  service: string;
  identifier: string;
  password: string;
}


// AT Protocol TID record key: 53-bit microsecond timestamp + 10-bit clock id, base32-sortable
const S32 = '234567abcdefghijklmnopqrstuvwxyz';
let lastTid = BigInt(0);
export function nextTid(nowMicros = BigInt(Date.now()) * BigInt(1000), clockId = BigInt(Math.floor(Math.random() * 1024))) {
  let ts = nowMicros > lastTid ? nowMicros : lastTid + BigInt(1);
  lastTid = ts;
  let v = (ts << BigInt(10)) | clockId;
  let out = '';
  for (let i = 0; i < 13; i++) {
    out = S32[Number(v & BigInt(31))] + out;
    v >>= BigInt(5);
  }
  return out;
}

abstract class AtprotoLongformProvider extends SocialAbstract implements SocialProvider {
  abstract identifier: string;
  abstract name: string;
  abstract collection: string;
  abstract buildRecord(d: PostDetails, s: AtprotoLongformSettingsDto, did: string, handle: string): Record<string, any>;
  abstract urlFor(did: string, handle: string, rkey: string): string;
  override maxConcurrentJob = 3;
  isBetweenSteps = false;
  scopes = [] as string[];
  editor = 'markdown' as const;
  dto = AtprotoLongformSettingsDto;
  toolTip = 'Use a Bluesky app password (Settings > Privacy and security > App passwords), not your main password.';

  maxLength() {
    return 100000;
  }

  async customFields() {
    return [
      { key: 'service', label: 'Service', defaultValue: 'https://bsky.social', validation: `/^https:\\/\\/.{3,}$/`, type: 'text' as const },
      { key: 'identifier', label: 'Handle or email', validation: `/^.+$/`, type: 'text' as const },
      { key: 'password', label: 'App password', validation: `/^.{3,}$/`, type: 'password' as const },
    ];
  }

  async generateAuthUrl() {
    const state = makeSecureId(6);
    return { url: state, codeVerifier: makeSecureId(10), state };
  }

  async refreshToken(): Promise<AuthTokenDetails> {
    return { refreshToken: '', expiresIn: 0, accessToken: '', id: '', name: '', picture: '', username: '' };
  }

  private agent(service: string) {
    return new BskyAgent({ service, fetch: getSsrfSafeFetch() });
  }

  async authenticate(params: { code: string; codeVerifier: string; refresh?: string }) {
    const body = JSON.parse(Buffer.from(params.code, 'base64').toString());
    const service = String(body.service || 'https://bsky.social').trim().replace(/\/+$/, '');
    const identifier = String(body.identifier || '').trim().replace(/^@/, '');
    if (process.env.DISABLE_SSRF_PROTECTION !== 'true' && !(await isSafePublicHttpsUrl(service))) {
      return 'Invalid service URL: must be a public HTTPS address';
    }
    try {
      const agent = this.agent(service);
      const { data } = await agent.login({ identifier, password: body.password });
      const packed: Packed = { service, identifier, password: body.password };
      return {
        refreshToken: '',
        expiresIn: dayjs().add(100, 'years').unix() - dayjs().unix(),
        accessToken: JSON.stringify(packed),
        id: `${this.identifier}-${data.did}`,
        name: data.handle,
        picture: '',
        username: data.handle,
      };
    } catch (e: any) {
      if (e?.error === 'RateLimitExceeded') return 'The server is temporarily refusing logins, try again later';
      if (e?.error === 'XRPCNotSupported') return 'Could not reach an AT Protocol server at that URL';
      return 'Invalid credentials';
    }
  }

  async post(id: string, accessToken: string, postDetails: PostDetails[]): Promise<PostResponse[]> {
    const t = JSON.parse(accessToken) as Packed;
    const first = postDetails[0];
    const s = (first.settings || {}) as AtprotoLongformSettingsDto;
    const agent = this.agent(t.service);
    await agent.login({ identifier: t.identifier, password: t.password });
    const did = agent.session!.did;
    const handle = agent.session!.handle;
    const rkey = nextTid();

    const res = await agent.com.atproto.repo.putRecord({
      repo: did,
      collection: this.collection,
      rkey,
      record: this.buildRecord(first, s, did, handle),
      validate: false,
    });
    return [{ id: first.id, status: 'completed', postId: res.data.uri, releaseURL: this.urlFor(did, handle, rkey) }];
  }

  imagesMd(d: PostDetails) {
    return (d.media || [])
      .filter((m) => m.type === 'image' || m.type === 'gif')
      .map((m) => `\n\n![${m.alt || ''}](${m.path})`)
      .join('');
  }
}

export class WhitewindProvider extends AtprotoLongformProvider {
  identifier = 'whitewind';
  name = 'WhiteWind';
  collection = 'com.whtwnd.blog.entry';
  buildRecord(d: PostDetails, s: AtprotoLongformSettingsDto) {
    return {
      $type: this.collection,
      content: (d.message + this.imagesMd(d)).slice(0, 100000),
      title: s.title.slice(0, 1000),
      ...(s.description ? { subtitle: s.description.slice(0, 1000) } : {}),
      createdAt: new Date().toISOString(),
      visibility: s.visibility || 'public',
    };
  }
  urlFor(did: string, _handle: string, rkey: string) {
    return `https://whtwnd.com/${did}/${rkey}`;
  }
}

export class LeafletProvider extends AtprotoLongformProvider {
  identifier = 'leaflet';
  name = 'Leaflet';
  collection = 'pub.leaflet.document';
  buildRecord(d: PostDetails, s: AtprotoLongformSettingsDto, did: string) {
    const tags = (s.tags || []).map((x) => (x.label || x.value).slice(0, 50)).filter(Boolean);
    return {
      $type: this.collection,
      title: s.title.slice(0, 500),
      ...(s.description ? { description: s.description.slice(0, 3000) } : {}),
      author: did,
      publishedAt: new Date().toISOString(),
      ...(tags.length ? { tags } : {}),
      pages: [
        {
          $type: 'pub.leaflet.pages.linearDocument',
          id: makeSecureId(8),
          blocks: markdownToLeafletBlocks(d.message + this.imagesMd(d)),
        },
      ],
    };
  }
  urlFor(did: string, _handle: string, rkey: string) {
    return `https://leaflet.pub/p/${did}/${rkey}`;
  }
}
