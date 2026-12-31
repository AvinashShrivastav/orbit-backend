import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaRepository } from '@gitroom/nestjs-libraries/database/prisma/prisma.service';
import { InboxService } from '@gitroom/nestjs-libraries/database/prisma/inbox/inbox.service';
import { LIVE_NETWORKS } from '@gitroom/nestjs-libraries/database/prisma/live-posts/live.posts.networks';

const html = (t: string) => t.split('\n').map((l) => `<p>${l.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</p>`).join('');

@Injectable()
export class LivePostsService {
  constructor(private _inbox: InboxService, private _posts: PrismaRepository<'post'>) {}

  private async open(org: string, account: string) {
    const i: any = await this._inbox.account(org, account);
    if (!i) throw new Error('This account is not connected.');
    const network = LIVE_NETWORKS[i.providerIdentifier];
    if (!network) throw new Error('Orbit cannot list the posts of this network.');
    return { i, network };
  }

  async list(org: string, account: string, after?: string) {
    const { i, network } = await this.open(org, account);
    return network.list(i, after ? String(after).slice(0, 1000) : undefined);
  }

  async edit(org: string, account: string, id: string, typed: unknown) {
    const text = String(typed ?? '').replace(/\r\n/g, '\n').trim();
    if (!text) throw new Error('Write the text of the post first.');
    if (text.length > 63206) throw new Error('Facebook takes at most 63,206 characters.');
    const { i, network } = await this.open(org, account);
    if (!network.edit) throw new Error('This network does not let an app edit a post.');
    await network.edit(i, id, text);
    await this._posts.model.post.updateMany({ where: this.same(org, account, id), data: { content: html(text) } });
    return { ok: true };
  }

  async remove(org: string, account: string, id: string) {
    const { i, network } = await this.open(org, account);
    if (!network.remove) throw new Error('Delete this post on the network itself.');
    await network.remove(i, id);
    // if it was made in Orbit, it and its comments leave Orbit's lists too: their links lead nowhere now
    const where: Prisma.PostWhereInput = { organizationId: org, integrationId: account, deletedAt: null };
    let ids = (await this._posts.model.post.findMany({ where: this.same(org, account, id), select: { id: true } })).map((p) => p.id);
    while (ids.length) {
      await this._posts.model.post.updateMany({ where: { ...where, id: { in: ids } }, data: { deletedAt: new Date() } });
      ids = (await this._posts.model.post.findMany({ where: { ...where, parentPostId: { in: ids } }, select: { id: true } })).map((p) => p.id);
    }
    return { ok: true };
  }

  // the same post in Orbit, when it was made here
  private same(org: string, account: string, id: string): Prisma.PostWhereInput {
    return { organizationId: org, integrationId: account, deletedAt: null, releaseId: id };
  }
}
