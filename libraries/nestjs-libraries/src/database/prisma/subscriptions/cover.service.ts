import { Injectable } from '@nestjs/common';
import dayjs from 'dayjs';
import { PrismaRepository } from '@gitroom/nestjs-libraries/database/prisma/prisma.service';
import { SubscriptionService } from '@gitroom/nestjs-libraries/database/prisma/subscriptions/subscription.service';
import { pricing } from '@gitroom/nestjs-libraries/database/prisma/subscriptions/pricing';
import { billingOn, COVERED_BY, FREE_START } from '@gitroom/nestjs-libraries/services/payment/billing';
import { DODO_PROVIDER } from '@gitroom/nestjs-libraries/services/payment/payment.providers';

type Tier = 'STANDARD' | 'PRO' | 'ULTIMATE';
const FREE_MONTHS = 3;

// Workspaces that may use Orbit without paying for themselves:
//  - BILLING_FREE_ORGS: ours, everything included, for good
//  - the first workspace of a new owner: three months of one plan (BILLING_FREE_TIER, Growth unless set)
//  - further workspaces of an owner whose plan includes more brands
@Injectable()
export class CoverService {
  constructor(
    private _subs: PrismaRepository<'subscription'>,
    private _orgs: PrismaRepository<'organization'>,
    private _members: PrismaRepository<'userOrganization'>,
    private _subscriptions: SubscriptionService
  ) {}

  // Gives a workspace without a plan the one it has a right to. Returns whether it has a plan now.
  async cover(orgId: string): Promise<boolean> {
    if (!billingOn()) return true;
    if (await this._subs.model.subscription.findUnique({ where: { organizationId: orgId } })) return true;
    if ((process.env.BILLING_FREE_ORGS || '').split(',').map((x) => x.trim()).includes(orgId)) {
      await this._subs.model.subscription.create({ data: { organizationId: orgId, provider: DODO_PROVIDER, identifier: FREE_START, subscriptionTier: 'ULTIMATE', totalChannels: 1000000, period: 'YEARLY', isLifetime: true } });
      return true;
    }

    const owners = await this._members.model.userOrganization.findMany({ where: { organizationId: orgId, role: 'SUPERADMIN', disabled: false }, select: { userId: true } });
    if (!owners.length) return false;
    const others = await this._orgs.model.organization.findMany({
      where: { id: { not: orgId }, users: { some: { userId: { in: owners.map((o) => o.userId) }, role: 'SUPERADMIN', disabled: false } } },
      select: { id: true, allowTrial: true, subscription: true },
    });

    const payer = others.find((o) => o.subscription && !o.subscription.identifier?.startsWith(COVERED_BY));
    if (payer) {
      const used = 1 + (await this._subs.model.subscription.count({ where: { identifier: COVERED_BY + payer.id } }));
      if (used >= (pricing[payer.subscription!.subscriptionTier].brands || 1)) return false;
      return this.grant(orgId, COVERED_BY + payer.id, payer.subscription!.subscriptionTier as Tier, payer.subscription!.cancelAt);
    }

    // allowTrial turns false with the first plan and stays false, so the free start is given once
    const org = await this._orgs.model.organization.findUnique({ where: { id: orgId }, select: { allowTrial: true } });
    if (!org?.allowTrial || others.some((o) => !o.allowTrial)) return false;
    const tier = (['STANDARD', 'PRO', 'ULTIMATE'].includes(process.env.BILLING_FREE_TIER || '') ? process.env.BILLING_FREE_TIER : 'PRO') as Tier;
    return this.grant(orgId, FREE_START, tier, dayjs().add(FREE_MONTHS, 'month').toDate());
  }

  private async grant(orgId: string, identifier: string, tier: Tier, ends: Date | null) {
    await this._subscriptions.createOrUpdateSubscriptionByOrg(false, orgId, DODO_PROVIDER, identifier, pricing[tier].channel!, tier, 'MONTHLY', ends ? dayjs(ends).unix() : null);
    return true;
  }

  // After the paying workspace changed, ended or renewed: the workspaces it covers follow
  async follow(payerId: string) {
    const [payer, covered] = await Promise.all([
      this._subs.model.subscription.findUnique({ where: { organizationId: payerId } }),
      this._subs.model.subscription.findMany({ where: { identifier: COVERED_BY + payerId }, orderBy: { createdAt: 'asc' } }),
    ]);
    const room = payer ? (pricing[payer.subscriptionTier].brands || 1) - 1 : 0;
    for (const [i, c] of covered.entries()) {
      if (i < room) await this.grant(c.organizationId, c.identifier!, payer!.subscriptionTier as Tier, payer!.cancelAt);
      else await this._subscriptions.deleteSubscriptionByOrgId(c.organizationId, DODO_PROVIDER);
    }
  }

  // Now and then: free starts that are over end, and workspaces without a plan get the one they have a right to
  async tick() {
    if (!billingOn()) return;
    const over = await this._subs.model.subscription.findMany({ where: { provider: DODO_PROVIDER, identifier: FREE_START, isLifetime: false, cancelAt: { lt: new Date() } }, select: { organizationId: true } });
    for (const { organizationId } of over) {
      await this._subscriptions.deleteSubscriptionByOrgId(organizationId, DODO_PROVIDER);
      await this.follow(organizationId);
    }
    const bare = await this._orgs.model.organization.findMany({ where: { subscription: null }, select: { id: true }, orderBy: { createdAt: 'asc' }, take: 500 });
    for (const { id } of bare) await this.cover(id).catch((e) => console.error('Could not give a plan to a workspace', id, e?.message));
  }
}
