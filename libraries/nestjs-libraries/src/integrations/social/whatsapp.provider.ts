import {
  AuthTokenDetails,
  PostDetails,
  PostResponse,
  SocialProvider,
} from '@gitroom/nestjs-libraries/integrations/social/social.integrations.interface';
import { RefreshToken, SocialAbstract } from '@gitroom/nestjs-libraries/integrations/social.abstract';
import dayjs from 'dayjs';
import { makeSecureId } from '@gitroom/nestjs-libraries/services/make.secure.id';
import { WhatsappSettingsDto } from '@gitroom/nestjs-libraries/dtos/posts/providers-settings/whatsapp.settings.dto';
import {
  graph,
  mediaMessage,
  parseVariables,
  send,
  splitRecipients,
  templateMessage,
  textMessage,
  WhatsappApiError,
} from '@gitroom/nestjs-libraries/integrations/social/helpers/whatsapp.api';

const MAX_RECIPIENTS = 1000;

export class WhatsappProvider extends SocialAbstract implements SocialProvider {
  identifier = 'whatsapp';
  name = 'WhatsApp Business';
  isBetweenSteps = false;
  scopes = [] as string[];
  editor = 'normal' as const;
  dto = WhatsappSettingsDto;
  // one send at a time per account keeps well under Meta's message rate limits
  maxConcurrentJob = 3;

  maxLength() {
    return 4096;
  }

  async generateAuthUrl() {
    const state = makeSecureId(6);
    return { url: state, codeVerifier: makeSecureId(10), state };
  }

  async refreshToken(): Promise<AuthTokenDetails> {
    // a system user token has no refresh step, a new one is pasted in by hand
    return { refreshToken: '', expiresIn: 0, accessToken: '', id: '', name: '', picture: '', username: '' };
  }

  async customFields() {
    return [
      { key: 'accessToken', label: 'Access token (permanent, from a system user)', validation: `/^.{20,}$/`, type: 'password' as const },
      { key: 'businessAccountId', label: 'WhatsApp Business Account ID', validation: `/^\\d{6,25}$/`, type: 'text' as const },
      { key: 'phoneNumberId', label: 'Phone number ID', validation: `/^\\d{6,25}$/`, type: 'text' as const },
      { key: 'appSecret', label: 'App secret (checks that incoming messages are from Meta)', validation: `/^[a-fA-F0-9]{32}$/`, type: 'password' as const },
      { key: 'verifyToken', label: 'Webhook verify token (any text you choose)', defaultValue: makeSecureId(24), validation: `/^[A-Za-z0-9_-]{8,100}$/`, type: 'text' as const },
    ];
  }

  async authenticate(params: { code: string; codeVerifier: string; refresh?: string }) {
    let body: any;
    try {
      body = JSON.parse(Buffer.from(params.code, 'base64').toString());
    } catch {
      return 'The form could not be read, try again';
    }
    const token = String(body.accessToken || '').trim();
    const waba = String(body.businessAccountId || '').trim();
    const phone = String(body.phoneNumberId || '').trim();
    try {
      // the token must reach this business account and the number must belong to it
      const numbers = await graph<{ data?: { id: string; display_phone_number?: string; verified_name?: string }[] }>(
        token,
        'GET',
        `/${waba}/phone_numbers?fields=id,display_phone_number,verified_name&limit=100`
      );
      const found = numbers.data?.find((n) => n.id === phone);
      if (!found) return 'That phone number ID is not part of this WhatsApp Business Account. Check both IDs in WhatsApp Manager.';
      let picture = '';
      try {
        const profile = await graph<{ data?: { profile_picture_url?: string }[] }>(token, 'GET', `/${phone}/whatsapp_business_profile?fields=profile_picture_url`);
        picture = profile.data?.[0]?.profile_picture_url || '';
      } catch {}
      return {
        refreshToken: '',
        expiresIn: dayjs().add(100, 'years').unix() - dayjs().unix(),
        accessToken: token,
        id: phone,
        name: found.verified_name || found.display_phone_number || 'WhatsApp',
        picture,
        username: found.display_phone_number || phone,
      };
    } catch (e: any) {
      return e instanceof WhatsappApiError ? `WhatsApp said: ${e.message}` : 'Could not reach WhatsApp';
    }
  }

  async post(id: string, accessToken: string, postDetails: PostDetails[]): Promise<PostResponse[]> {
    const first = postDetails?.[0];
    const s = (first?.settings || {}) as WhatsappSettingsDto;
    const { valid, invalid } = splitRecipients(s.recipients);
    if (!valid.length) throw new Error('No valid phone numbers to send to. Use the international form, for example +14155550123.');
    if (valid.length > MAX_RECIPIENTS) throw new Error(`At most ${MAX_RECIPIENTS} recipients per post`);
    if (s.mode === 'template' && !s.templateName) throw new Error('Choose the template to send');
    const text = String(first.message || '').replace(/<br\s*\/?>/gi, '\n').replace(/<\/p>\s*<p>/gi, '\n\n').replace(/<[^>]*>/g, '').trim();
    if (s.mode !== 'template' && !text && !first.media?.length) throw new Error('Write the message first');

    const creds = { accessToken, phoneNumberId: id };
    const ids: string[] = [];
    const failed: string[] = [];
    let lastError: any;
    const media = first.media?.[0] as any;
    const variables = parseVariables(s.variables);

    for (const to of valid) {
      try {
        if (s.mode === 'template') {
          ids.push(await send(creds, templateMessage(to, s.templateName!, s.language || 'en_US', variables, media)));
        } else {
          if (media) ids.push(await send(creds, mediaMessage(to, media, text)));
          else ids.push(await send(creds, textMessage(to, text)));
        }
      } catch (e: any) {
        if (e instanceof WhatsappApiError && e.tokenProblem) {
          throw new RefreshToken(this.identifier, JSON.stringify({ error: e.message }), '', e.message);
        }
        lastError = e;
        failed.push(to);
      }
    }

    // nothing went out: fail so the post shows the reason. A partly sent post is
    // completed, retrying would send again to the people who already got it
    if (!ids.length) throw new Error(`WhatsApp did not accept any message. ${lastError?.message || ''}`.trim());
    if (failed.length || invalid.length) {
      console.warn('whatsapp partial send', { sent: ids.length, failed: failed.length, invalid: invalid.length, lastError: lastError?.message });
    }
    return [{ id: first.id, status: 'completed', postId: ids[0], releaseURL: '' }];
  }
}
