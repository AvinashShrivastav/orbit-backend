import {
  AuthTokenDetails,
  PostDetails,
  PostResponse,
  SocialProvider,
} from '@gitroom/nestjs-libraries/integrations/social/social.integrations.interface';
import { makeSecureId } from '@gitroom/nestjs-libraries/services/make.secure.id';
import dayjs from 'dayjs';
import { PrivateKey } from '@hiveio/dhive';
import { SocialAbstract } from '@gitroom/nestjs-libraries/integrations/social.abstract';
import { AuthService } from '@gitroom/helpers/auth/auth.service';
import { HiveFamilySettingsDto } from '@gitroom/nestjs-libraries/dtos/posts/providers-settings/hive.family.settings.dto';
import {
  buildComment,
  CHAINS,
  checkPostingKey,
  clientFor,
  HiveChain,
} from '@gitroom/nestjs-libraries/integrations/social/helpers/hive.family';

// Hive, Steem and Blurt share one protocol: a signed `comment` operation broadcast with the
// account's posting key. One subclass per chain keeps the channels and catalog entries separate.
abstract class HiveFamilyProvider extends SocialAbstract implements SocialProvider {
  abstract chain: HiveChain;
  abstract identifier: string;
  abstract name: string;
  isBetweenSteps = false;
  scopes = [] as string[];
  editor = 'markdown' as const;
  dto = HiveFamilySettingsDto;
  toolTip =
    'Use your POSTING key (never owner or active). It can post and vote but cannot move funds. The account needs resource credits, and one top-level post per 5 minutes is the chain limit.';

  maxLength() {
    return 100000;
  }

  async customFields() {
    return [
      { key: 'account', label: 'Account name (without @)', validation: `/^[a-z0-9.-]{3,16}$/`, type: 'text' as const },
      { key: 'postingKey', label: 'Posting private key (starts with 5)', validation: `/^5[1-9A-HJ-NP-Za-km-z]{50}$/`, type: 'password' as const },
    ];
  }

  async refreshToken(): Promise<AuthTokenDetails> {
    return { refreshToken: '', expiresIn: 0, accessToken: '', id: '', name: '', picture: '', username: '' };
  }

  async generateAuthUrl() {
    const state = makeSecureId(6);
    return { url: state, codeVerifier: makeSecureId(10), state };
  }

  async authenticate(params: { code: string; codeVerifier: string; refresh?: string }) {
    const body = JSON.parse(Buffer.from(params.code, 'base64').toString());
    const account = String(body.account || '').trim().toLowerCase().replace(/^@/, '');
    try {
      const check = await checkPostingKey(this.chain, account, body.postingKey || '');
      if (check.ok === false) return check.reason;
      let profile: any = {};
      try {
        profile = JSON.parse((check as any).account.posting_json_metadata || (check as any).account.json_metadata || '{}').profile || {};
      } catch {}
      return {
        refreshToken: '',
        expiresIn: dayjs().add(100, 'years').unix() - dayjs().unix(),
        accessToken: AuthService.signJWT({ account, postingKey: body.postingKey.trim() }),
        id: `${this.chain}-${account}`,
        name: profile.name || account,
        picture: profile.profile_image || '',
        username: account,
      };
    } catch (e: any) {
      return `Could not verify the key: ${String(e?.message || e).slice(0, 120)}`;
    }
  }

  async post(id: string, accessToken: string, postDetails: PostDetails[]): Promise<PostResponse[]> {
    const { account, postingKey } = AuthService.verifyJWT(accessToken) as any;
    const first = postDetails?.[0];
    const s = (first?.settings || {}) as HiveFamilySettingsDto;
    const images = (first.media || []).filter((m) => m.type === 'image' || m.type === 'gif');

    const { op, permlink, category } = buildComment({
      author: account,
      title: s.title,
      body: first.message + images.map((m) => `\n\n![${m.alt || ''}](${m.path})`).join(''),
      tags: (s.tags || []).map((t) => t.label || t.value),
      community: this.chain === 'hive' ? s.community : undefined,
      images: images.map((m) => m.path),
    });

    const { client } = await clientFor(this.chain);
    try {
      await client.broadcast.comment(op, PrivateKey.fromString(postingKey));
    } catch (e: any) {
      const msg = String(e?.message || e);
      if (/STEEM_MIN_ROOT_COMMENT_INTERVAL|HIVE_MIN_ROOT_COMMENT_INTERVAL|BLURT_MIN_ROOT_COMMENT_INTERVAL|5 minutes/i.test(msg)) {
        throw new Error(`${CHAINS[this.chain].name}: only one top-level post every 5 minutes per account. Retry later`);
      }
      if (/rc|resource credit/i.test(msg) && /insufficient|not enough|mana/i.test(msg)) {
        throw new Error(`${CHAINS[this.chain].name}: this account has too few resource credits to post right now`);
      }
      throw new Error(`${CHAINS[this.chain].name}: ${msg.slice(0, 200)}`);
    }
    return [
      {
        id: first.id,
        status: 'completed',
        postId: permlink,
        releaseURL: CHAINS[this.chain].postUrl(account, permlink, category),
      },
    ];
  }
}

export class HiveProvider extends HiveFamilyProvider {
  chain = 'hive' as const;
  identifier = 'hive';
  name = 'Hive';
}

export class SteemProvider extends HiveFamilyProvider {
  chain = 'steem' as const;
  identifier = 'steem';
  name = 'Steemit';
}

export class BlurtProvider extends HiveFamilyProvider {
  chain = 'blurt' as const;
  identifier = 'blurt';
  name = 'Blurt';
}
