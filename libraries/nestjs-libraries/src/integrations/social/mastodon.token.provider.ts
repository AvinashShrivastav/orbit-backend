import {
  AnalyticsData,
  AuthTokenDetails,
  PendingCheckResponse,
  PostDetails,
  PostResponse,
} from '@gitroom/nestjs-libraries/integrations/social/social.integrations.interface';
import { MastodonProvider } from '@gitroom/nestjs-libraries/integrations/social/mastodon.provider';
import { makeSecureId } from '@gitroom/nestjs-libraries/services/make.secure.id';
import { getSsrfSafeDispatcher } from '@gitroom/nestjs-libraries/dtos/webhooks/ssrf.safe.dispatcher';
import { Integration } from '@prisma/client';
import dayjs from 'dayjs';

// Token-based access to ANY server that speaks the Mastodon client API: Mastodon itself,
// Hometown, Akkoma, Pleroma, GoToSocial, Pixelfed. No OAuth app, no redirect: the user creates
// an access token in the server's settings and pastes it with the server URL. All posting
// logic (media upload, async media, polls, replies, idempotency) is inherited from MastodonProvider.
// accessToken is stored packed as "<instance url>|<token>".
const pack = (url: string, token: string) => `${url}|${token}`;
const unpack = (s: string) => {
  const i = s.indexOf('|');
  return { url: s.slice(0, i), token: s.slice(i + 1) };
};
const cleanUrl = (u: string) => (u || '').trim().replace(/\/+$/, '');

export abstract class MastodonTokenProvider extends MastodonProvider {
  abstract override identifier: string;
  abstract override name: string;
  abstract flavor: string;
  abstract charLimit: number;
  override scopes = [] as string[];
  override editor = 'normal' as const;
  override maxConcurrentJob = 5;

  override maxLength() {
    return this.charLimit;
  }

  async customFields() {
    return [
      { key: 'instance', label: `${this.flavor} server URL (https://…)`, validation: `/^https:\\/\\/.{3,}$/`, type: 'text' as const },
      { key: 'token', label: 'Access token', validation: `/^.{10,}$/`, type: 'password' as const },
    ];
  }

  override async generateAuthUrl() {
    const state = makeSecureId(6);
    return { url: state, codeVerifier: makeSecureId(10), state };
  }

  override async refreshToken(): Promise<AuthTokenDetails> {
    return { refreshToken: '', expiresIn: 0, accessToken: '', id: '', name: '', picture: '', username: '' };
  }

  override async authenticate(params: { code: string; codeVerifier: string; refresh?: string }): Promise<any> {
    const body = JSON.parse(Buffer.from(params.code, 'base64').toString());
    const url = cleanUrl(body.instance);
    const token = (body.token || '').trim();
    if (!/^https:\/\//.test(url)) return 'The server URL must start with https://';
    try {
      const res = await fetch(`${url}/api/v1/accounts/verify_credentials`, {
        headers: { Authorization: `Bearer ${token}` },
        // @ts-ignore - undici-only option; blocks SSRF to internal IPs
        dispatcher: getSsrfSafeDispatcher(),
      });
      if (res.status === 401 || res.status === 403) return 'The server rejected the access token';
      if (!res.ok) return `This does not look like a ${this.flavor} server (HTTP ${res.status})`;
      const me = await res.json();
      if (!me?.id) return `This server did not return an account. Is it a ${this.flavor} server?`;
      const host = new URL(url).host;
      return {
        refreshToken: '',
        expiresIn: dayjs().add(100, 'years').unix() - dayjs().unix(),
        accessToken: pack(url, token),
        id: `${this.identifier}-${host}-${me.id}`,
        name: me.display_name || me.username,
        picture: me.avatar || '',
        username: `${me.acct || me.username}@${host}`,
      };
    } catch {
      return 'Could not reach the server. It must be publicly reachable over https';
    }
  }

  override async post(id: string, accessToken: string, postDetails: PostDetails[]): Promise<PostResponse[]> {
    const { url, token } = unpack(accessToken);
    return this.dynamicPost(id, token, url, postDetails);
  }

  override async postPending(id: string, accessToken: string, postDetails: PostDetails[]): Promise<PostResponse[]> {
    const { url, token } = unpack(accessToken);
    return this.dynamicPostPending(id, token, url, postDetails);
  }

  // The instance url already travels inside pendingData; only the bearer token needs unpacking.
  override async checkPostStatus(accessToken: string, pendingData: any, integration: Integration): Promise<PendingCheckResponse> {
    return super.checkPostStatus(unpack(accessToken).token, pendingData, integration);
  }

  override async finalizePost(accessToken: string, pendingData: any, integration: Integration): Promise<PendingCheckResponse> {
    return super.finalizePost(unpack(accessToken).token, pendingData, integration);
  }

  override async comment(
    id: string,
    postId: string,
    lastCommentId: string | undefined,
    accessToken: string,
    postDetails: PostDetails[]
  ): Promise<PostResponse[]> {
    const { url, token } = unpack(accessToken);
    return this.dynamicComment(id, postId, lastCommentId, token, url, postDetails);
  }

  override async postAnalytics(
    integrationId: string,
    accessToken: string,
    postId: string
  ): Promise<AnalyticsData[]> {
    return this.dynamicPostAnalytics(unpack(accessToken).url, postId);
  }
}

export class MastodonTokenInstanceProvider extends MastodonTokenProvider {
  identifier = 'mastodon-token';
  name = 'Mastodon (any server)';
  flavor = 'Mastodon';
  charLimit = 500;
}

export class HometownProvider extends MastodonTokenProvider {
  identifier = 'hometown';
  name = 'Hometown';
  flavor = 'Hometown';
  charLimit = 500;
}

export class AkkomaProvider extends MastodonTokenProvider {
  identifier = 'akkoma';
  name = 'Akkoma';
  flavor = 'Akkoma';
  charLimit = 5000; // server default; the instance may set its own
}

export class PleromaProvider extends MastodonTokenProvider {
  identifier = 'pleroma';
  name = 'Pleroma';
  flavor = 'Pleroma';
  charLimit = 5000;
}

export class GoToSocialProvider extends MastodonTokenProvider {
  identifier = 'gotosocial';
  name = 'GoToSocial';
  flavor = 'GoToSocial';
  charLimit = 5000;
}

export class PixelfedProvider extends MastodonTokenProvider {
  identifier = 'pixelfed';
  name = 'Pixelfed';
  flavor = 'Pixelfed';
  charLimit = 500; // captions; every Pixelfed post needs at least one photo or video
}

// Iceshrimp.NET exposes the Mastodon client API (not Misskey's)
export class IceshrimpProvider extends MastodonTokenProvider {
  identifier = 'iceshrimp';
  name = 'Iceshrimp';
  flavor = 'Iceshrimp';
  charLimit = 5000;
}
