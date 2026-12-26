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
import { createHash } from 'crypto';
import { LivejournalSettingsDto } from '@gitroom/nestjs-libraries/dtos/posts/providers-settings/livejournal.settings.dto';
import { Http, xmlrpc } from '@gitroom/nestjs-libraries/integrations/social/helpers/xmlrpc';
import { markdownToHtml } from '@gitroom/nestjs-libraries/integrations/social/helpers/markdown.to.html';

// LiveJournal XML-RPC (LiveJournal, Dreamwidth). Uses challenge/response auth so the plain
// password is never sent: auth_response = md5(challenge + md5(password)).
const http: Http = (url, init) =>
  fetch(url, {
    ...init,
    // @ts-ignore - undici-only option; blocks SSRF to internal IPs
    dispatcher: getSsrfSafeDispatcher(),
  });

const md5 = (s: string) => createHash('md5').update(s).digest('hex');

interface Packed {
  endpoint: string;
  username: string;
  password: string;
  site: string;
}

export async function ljAuth(h: Http, endpoint: string, username: string, password: string) {
  const c = await xmlrpc(h, endpoint, 'LJ.XMLRPC.getchallenge', []);
  const challenge = String(c?.challenge || '');
  if (!challenge) throw new Error('server returned no challenge');
  return {
    username,
    auth_method: 'challenge',
    auth_challenge: challenge,
    auth_response: md5(challenge + md5(password)),
  };
}

abstract class LivejournalFamilyProvider extends SocialAbstract implements SocialProvider {
  abstract identifier: string;
  abstract name: string;
  abstract endpoint: string;
  abstract site: string;
  override maxConcurrentJob = 1;
  isBetweenSteps = false;
  scopes = [] as string[];
  editor = 'markdown' as const;
  dto = LivejournalSettingsDto;

  maxLength() {
    return 100000;
  }

  async customFields() {
    return [
      { key: 'username', label: 'Username', validation: `/^[\\w-]{1,25}$/`, type: 'text' as const },
      { key: 'password', label: 'Password', validation: `/^.{1,200}$/`, type: 'password' as const },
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
    const username = String(body.username || '').trim().toLowerCase();
    const password = String(body.password || '');
    try {
      const auth = await ljAuth(http, this.endpoint, username, password);
      const me = await xmlrpc(http, this.endpoint, 'LJ.XMLRPC.login', [auth]);
      const packed: Packed = { endpoint: this.endpoint, username, password, site: this.site };
      return {
        refreshToken: '',
        expiresIn: dayjs().add(100, 'years').unix() - dayjs().unix(),
        accessToken: JSON.stringify(packed),
        id: `${this.identifier}-${username}`,
        name: String(me?.fullname || username),
        picture: '',
        username,
      };
    } catch (e: any) {
      const m = String(e?.message || e);
      if (/fault|password|auth|invalid|incorrect|user/i.test(m)) return `The server rejected the login (${m.slice(0, 90)})`;
      return `Could not talk to ${this.name}: ${m.slice(0, 90)}`;
    }
  }

  async post(id: string, accessToken: string, postDetails: PostDetails[]): Promise<PostResponse[]> {
    const t = JSON.parse(accessToken) as Packed;
    const first = postDetails[0];
    const s = (first.settings || {}) as LivejournalSettingsDto;
    const images = (first.media || []).filter((m) => m.type === 'image' || m.type === 'gif');
    const md = first.message + images.map((m) => `\n\n![${m.alt || ''}](${m.path})`).join('');
    const d = new Date();
    const tags = (s.tags || []).map((x) => x.label || x.value).filter(Boolean);

    const auth = await ljAuth(http, t.endpoint, t.username, t.password);
    const res = await xmlrpc(http, t.endpoint, 'LJ.XMLRPC.postevent', [
      {
        ...auth,
        event: markdownToHtml(md),
        subject: s.title || '',
        lineendings: 'unix',
        year: d.getUTCFullYear(),
        mon: d.getUTCMonth() + 1,
        day: d.getUTCDate(),
        hour: d.getUTCHours(),
        min: d.getUTCMinutes(),
        security: s.security === 'private' ? 'private' : s.security === 'friends' ? 'usemask' : 'public',
        ...(s.security === 'friends' ? { allowmask: 1 } : {}),
        ...(s.community ? { usejournal: s.community } : {}),
        props: { opt_preformatted: true, ...(tags.length ? { taglist: tags.join(', ') } : {}) },
      },
    ]);
    if (!res?.itemid) throw new Error(`${this.name}: the server did not accept the post`);
    return [{ id: first.id, status: 'completed', postId: String(res.itemid), releaseURL: String(res.url || t.site) }];
  }
}

export class LivejournalProvider extends LivejournalFamilyProvider {
  identifier = 'livejournal';
  name = 'LiveJournal';
  endpoint = 'https://www.livejournal.com/interface/xmlrpc';
  site = 'https://www.livejournal.com';
}

export class DreamwidthProvider extends LivejournalFamilyProvider {
  identifier = 'dreamwidth';
  name = 'Dreamwidth';
  endpoint = 'https://www.dreamwidth.org/interface/xmlrpc';
  site = 'https://www.dreamwidth.org';
}
