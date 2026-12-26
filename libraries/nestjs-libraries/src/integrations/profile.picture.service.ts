import { HttpException, Injectable } from '@nestjs/common';
import sharp from 'sharp';
import { BskyAgent } from '@atproto/api';
import { AuthService } from '@gitroom/helpers/auth/auth.service';
import { PrismaRepository } from '@gitroom/nestjs-libraries/database/prisma/prisma.service';
import { IntegrationService } from '@gitroom/nestjs-libraries/database/prisma/integrations/integration.service';
import { UploadFactory } from '@gitroom/nestjs-libraries/upload/upload.factory';
import { getSsrfSafeDispatcher } from '@gitroom/nestjs-libraries/dtos/webhooks/ssrf.safe.dispatcher';

const FEDIVERSE = ['mastodon-token', 'hometown', 'akkoma', 'pleroma', 'gotosocial', 'pixelfed', 'iceshrimp'];
const MISSKEY = ['misskey', 'sharkey'];
// the platforms whose API lets an app change the picture
export const CAN_CHANGE_PICTURE = ['bluesky', 'mastodon', 'telegram', ...FEDIVERSE, ...MISSKEY];

type Channel = { id: string; internalId: string; providerIdentifier: string; token: string; profile: string | null; customInstanceDetails: string | null };
const safe = (url: string, init: RequestInit = {}) => fetch(url, { signal: AbortSignal.timeout(30000), ...init, dispatcher: getSsrfSafeDispatcher() } as any);
const file = (image: Buffer) => new Blob([new Uint8Array(image)], { type: 'image/jpeg' });
const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

@Injectable()
export class ProfilePictureService {
  private _storage = UploadFactory.createStorage();
  constructor(
    private _integrations: IntegrationService,
    private _integration: PrismaRepository<'integration'>,
    private _media: PrismaRepository<'media'>
  ) {}

  private async channel(org: string, id: string) {
    const c = await this._integrations.getIntegrationById(org, id);
    if (!c || c.deletedAt) throw new HttpException('Account not found', 404);
    if (c.refreshNeeded) throw new HttpException('This account needs a new login first', 400);
    return c as Channel;
  }

  // fediverse and Misskey accounts keep their server's address next to the token
  private server(c: Channel) {
    if (c.providerIdentifier === 'mastodon') return { url: (process.env.MASTODON_URL || 'https://mastodon.social').replace(/\/$/, ''), token: c.token };
    // stored as "<server address>|<token>"
    const cut = c.token.indexOf('|');
    return { url: c.token.slice(0, cut), token: c.token.slice(cut + 1) };
  }

  private async save(org: string, id: string, picture: string) {
    await this._integration.model.integration.update({ where: { id, organizationId: org }, data: { picture } });
    return { picture };
  }

  // reads the picture again from the platform
  async refresh(org: string, id: string) {
    const c = await this.channel(org, id);
    const url = await this.current(c).catch(() => undefined);
    if (url === undefined) throw new HttpException('This platform only gives the picture when you connect. Sign in again to update it.', 400);
    if (!url) throw new HttpException('This account has no picture on the platform', 404);
    return this.save(org, id, await this._storage.uploadSimple(url));
  }

  private async current(c: Channel): Promise<string | undefined> {
    const kind = c.providerIdentifier;
    if (['bluesky', 'whitewind', 'leaflet'].includes(kind)) {
      const actor = (c.internalId.match(/did:[a-z]+:[A-Za-z0-9._:-]+/) || [])[0] || c.profile;
      const r = await safe(`https://public.api.bsky.app/xrpc/app.bsky.actor.getProfile?actor=${encodeURIComponent(actor || '')}`);
      return r.ok ? ((await r.json()) as any).avatar || '' : undefined;
    }
    if (kind === 'discord') {
      const r = await fetch(`https://discord.com/api/v10/guilds/${encodeURIComponent(c.internalId)}`, { headers: { Authorization: `Bot ${process.env.DISCORD_BOT_TOKEN_ID}` } });
      if (!r.ok) return undefined;
      const { icon } = (await r.json()) as any;
      return icon ? `https://cdn.discordapp.com/icons/${c.internalId}/${icon}.png?size=512` : '';
    }
    if (kind === 'telegram') {
      const api = `https://api.telegram.org/bot${process.env.TELEGRAM_TOKEN}`;
      const chat = ((await (await fetch(`${api}/getChat?chat_id=${encodeURIComponent(c.token)}`)).json()) as any).result;
      if (!chat) return undefined;
      if (!chat.photo) return '';
      const path = ((await (await fetch(`${api}/getFile?file_id=${chat.photo.big_file_id}`)).json()) as any).result?.file_path;
      return path ? `https://api.telegram.org/file/bot${process.env.TELEGRAM_TOKEN}/${path}` : undefined;
    }
    if (kind === 'mastodon' || FEDIVERSE.includes(kind)) {
      const { url, token } = this.server(c);
      const r = await safe(`${url}/api/v1/accounts/verify_credentials`, { headers: bearer(token) });
      return r.ok ? ((await r.json()) as any).avatar || '' : undefined;
    }
    if (MISSKEY.includes(kind)) {
      const { url, token } = this.server(c);
      const r = await safe(`${url}/api/i`, { method: 'POST', headers: { ...bearer(token), 'Content-Type': 'application/json' }, body: '{}' });
      return r.ok ? ((await r.json()) as any).avatarUrl || '' : undefined;
    }
    return undefined;
  }

  // puts an image from the media library on the account itself, for everyone to see
  async change(org: string, id: string, mediaId: string) {
    const c = await this.channel(org, id);
    if (!CAN_CHANGE_PICTURE.includes(c.providerIdentifier)) throw new HttpException('This platform does not let apps change the profile picture. Change it on the platform itself.', 400);
    const media = await this._media.model.media.findFirst({ where: { id: mediaId, organizationId: org, deletedAt: null } });
    if (!media) throw new HttpException('Image not found in the media library', 404);
    const source = await safe(media.path);
    let image: Buffer;
    try {
      image = await sharp(Buffer.from(await source.arrayBuffer()), { limitInputPixels: 60_000_000 }).rotate().resize(640, 640, { fit: 'cover' }).flatten({ background: '#ffffff' }).jpeg({ quality: 88 }).toBuffer();
    } catch {
      throw new HttpException('This file is not an image that can be used', 400);
    }
    await this.put(c, image);
    return this.save(org, id, media.path);
  }

  private async put(c: Channel, image: Buffer) {
    const kind = c.providerIdentifier;
    const refuse = (status: number) => new HttpException(status === 401 || status === 403 ? 'The platform did not allow it. Connect this account again so Orbit gets the permission to edit the profile.' : `The platform refused the picture (${status})`, 400);
    if (kind === 'bluesky') {
      const login = JSON.parse(AuthService.fixedDecryption(c.customInstanceDetails!));
      const agent = new BskyAgent({ service: login.service });
      await agent.login({ identifier: String(login.identifier).trim().replace(/^@/, ''), password: login.password });
      const { data } = await agent.uploadBlob(new Uint8Array(image), { encoding: 'image/jpeg' });
      // keeps the name, description and banner
      await agent.upsertProfile((old) => ({ ...(old || {}), avatar: data.blob }) as any);
      return;
    }
    if (kind === 'telegram') {
      const form = new FormData();
      form.append('chat_id', c.token);
      form.append('photo', file(image), 'photo.jpg');
      const r = await fetch(`https://api.telegram.org/bot${process.env.TELEGRAM_TOKEN}/setChatPhoto`, { method: 'POST', body: form });
      if (!r.ok) throw new HttpException('Telegram refused. Make the Orbit bot an admin that may change the channel info.', 400);
      return;
    }
    const { url, token } = this.server(c);
    if (MISSKEY.includes(kind)) {
      const form = new FormData();
      form.append('file', file(image), 'avatar.jpg');
      const up = await safe(`${url}/api/drive/files/create`, { method: 'POST', headers: bearer(token), body: form });
      if (!up.ok) throw refuse(up.status);
      const r = await safe(`${url}/api/i/update`, { method: 'POST', headers: { ...bearer(token), 'Content-Type': 'application/json' }, body: JSON.stringify({ avatarId: ((await up.json()) as any).id }) });
      if (!r.ok) throw refuse(r.status);
      return;
    }
    const form = new FormData();
    form.append('avatar', file(image), 'avatar.jpg');
    const r = await safe(`${url}/api/v1/accounts/update_credentials`, { method: 'PATCH', headers: bearer(token), body: form });
    if (!r.ok) throw refuse(r.status);
  }
}
