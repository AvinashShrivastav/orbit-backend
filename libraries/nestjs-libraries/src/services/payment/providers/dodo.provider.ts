import { HttpException } from '@nestjs/common';
import { createHmac, timingSafeEqual } from 'crypto';
import dayjs from 'dayjs';
import { PaymentInvoice, PaymentPlatform, PaymentProvider, PaymentProviderAbstract } from '@gitroom/nestjs-libraries/services/payment/payment.provider.interface';
import { DODO_PROVIDER } from '@gitroom/nestjs-libraries/services/payment/payment.providers';
import { COVERED_BY, dodoLive, dodoReady, isPaidWithDodo } from '@gitroom/nestjs-libraries/services/payment/billing';
import { SubscriptionService } from '@gitroom/nestjs-libraries/database/prisma/subscriptions/subscription.service';
import { CoverService } from '@gitroom/nestjs-libraries/database/prisma/subscriptions/cover.service';
import { OrganizationService } from '@gitroom/nestjs-libraries/database/prisma/organizations/organization.service';
import { UsersService } from '@gitroom/nestjs-libraries/database/prisma/users/users.service';
import { BillingSubscribeDto } from '@gitroom/nestjs-libraries/dtos/billing/billing.subscribe.dto';
import { pricing } from '@gitroom/nestjs-libraries/database/prisma/subscriptions/pricing';
import { makeId } from '@gitroom/nestjs-libraries/services/make.is';

type Tier = 'STANDARD' | 'PRO' | 'ULTIMATE';
type Period = 'MONTHLY' | 'YEARLY';
interface DodoSubscription {
  subscription_id: string; status: string; product_id: string; currency: string; next_billing_date: string | null; cancel_at_next_billing_date: boolean;
  customer: { customer_id: string }; metadata: Record<string, string>; created_at: string;
}
const RANK: Record<string, number> = { STANDARD: 1, PRO: 2, ULTIMATE: 3 };
// past_due: a renewal failed, Dodo is retrying and the customer still has access
const GOOD = ['active', 'past_due'];
const unix = (d: string | null) => (d ? dayjs(d).unix() : null);

// Dodo Payments sells the plans and is the seller on the invoice (tax included). It is the source of truth: a webhook
// only says which subscription to look at again, so late, repeated or mixed-up webhooks can't leave a wrong plan.
// Settings: DODO_PAYMENTS_MODE test|live, DODO_PAYMENTS_API_KEY, DODO_PAYMENTS_WEBHOOK_KEY,
// DODO_PRODUCTS "STANDARD_MONTHLY=pdt_..,STANDARD_MONTHLY_INR=pdt_..,..": each plan is sold as a dollar and as a rupee product, because
// Dodo renews a subscription in its product's own currency; a rupee price on a dollar product would move with the exchange rate. (deploy/scripts/set-dodo-keys.sh fills them in)
@PaymentProvider({ provider: DODO_PROVIDER })
export class DodoProvider extends PaymentProviderAbstract {
  platform: PaymentPlatform = 'web';

  constructor(
    private _subscriptions: SubscriptionService,
    private _organizations: OrganizationService,
    private _users: UsersService,
    private _cover: CoverService
  ) {
    super();
  }

  // ---- talking to Dodo ----
  private async call<T = any>(path: string, method = 'GET', body?: unknown): Promise<T> {
    if (!process.env.DODO_PAYMENTS_API_KEY) throw new HttpException('Payments are not set up yet', 400);
    const res = await fetch(`https://${dodoLive() ? 'live' : 'test'}.dodopayments.com${path}`, {
      method,
      headers: { Authorization: `Bearer ${process.env.DODO_PAYMENTS_API_KEY}`, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(25000),
    });
    const text = await res.text();
    const json = text ? (() => { try { return JSON.parse(text); } catch { return {}; } })() : {};
    if (!res.ok) {
      console.error('Dodo Payments refused', method, path.split('?')[0], res.status, json?.code, String(json?.message || '').slice(0, 200));
      if (json?.code === 'PENDING_PLAN_CHANGE_EXISTS') throw new HttpException('Your last plan change is still being paid. With UPI this can take up to 2 days. You can change again after that.', 400);
      throw new HttpException(res.status >= 500 || res.status === 401 || res.status === 403 ? 'The payment service did not answer. Try again in a minute.' : json?.message || 'The payment service refused this', 400);
    }
    return json;
  }
  private products() {
    return Object.fromEntries((process.env.DODO_PRODUCTS || '').split(',').map((x) => x.split('=').map((y) => y.trim())).filter((x) => x[0] && x[1])) as Record<string, string>;
  }
  private productFor(tier: string, period: string, rupees: boolean) {
    const id = this.products()[`${tier}_${period}${rupees ? '_INR' : ''}`];
    if (!id) throw new HttpException('This plan is not on sale yet', 400);
    return id;
  }
  // which plan a subscription is for: by its product, or by what we wrote on it when the product was replaced since
  private planOf(sub: DodoSubscription): { tier: Tier; period: Period } | null {
    const key = Object.entries(this.products()).find(([, id]) => id === sub.product_id)?.[0] || `${sub.metadata?.tier}_${sub.metadata?.period}`;
    const [tier, period] = key.split('_');
    return RANK[tier] && ['MONTHLY', 'YEARLY'].includes(period) ? { tier: tier as Tier, period: period as Period } : null;
  }
  private inRupees(sub: DodoSubscription) {
    return (Object.entries(this.products()).find(([, id]) => id === sub.product_id)?.[0] || '').endsWith('_INR') || sub.currency === 'INR';
  }
  // money that is on its way: UPI and Indian cards confirm a later charge only after about 48 hours
  private async waiting(id: string) {
    return ((await this.call<{ items: any[] }>(`/payments?subscription_id=${encodeURIComponent(id)}&status=processing&page_size=1`)).items || []).length > 0;
  }
  private get(id: string) {
    return this.call<DodoSubscription>(`/subscriptions/${encodeURIComponent(id)}`);
  }
  private row(organizationId: string) {
    return this._subscriptions.getSubscriptionByOrganizationId(organizationId);
  }
  private async paid(organizationId: string) {
    const row = await this.row(organizationId);
    if (!isPaidWithDodo(row)) throw new HttpException('This workspace has no paid plan', 400);
    return row!;
  }

  // ---- webhooks (Standard Webhooks: signed with the time, so an old one can't be sent again) ----
  validateWebhook(rawBody: Buffer, headers: Record<string, string | string[] | undefined>) {
    const secret = process.env.DODO_PAYMENTS_WEBHOOK_KEY;
    const [id, at, given] = ['webhook-id', 'webhook-timestamp', 'webhook-signature'].map((h) => String(headers[h] || ''));
    const bad = () => new HttpException('Invalid webhook signature', 401);
    if (!secret || !rawBody || !id || !given || !(Math.abs(Date.now() / 1000 - Number(at)) < 300)) throw bad();
    const mine = createHmac('sha256', Buffer.from(secret.replace(/^whsec_/, ''), 'base64')).update(`${id}.${at}.`).update(rawBody).digest();
    const ok = given.split(' ').some((s) => { const [v, sig] = s.split(','); const b = Buffer.from(sig || '', 'base64'); return v === 'v1' && b.length === mine.length && timingSafeEqual(b, mine); });
    if (!ok) throw bad();
    return JSON.parse(rawBody.toString('utf8'));
  }

  async processWebhook(event: any) {
    const id = event?.data?.subscription_id;
    if (!String(event?.type || '').startsWith('subscription.') || !id) return { ok: true };
    await this.apply(await this.get(id));
    return { ok: true };
  }

  // Makes our plan match one subscription in Dodo
  private async apply(sub: DodoSubscription): Promise<boolean> {
    const organizationId = sub.metadata?.organization_id;
    if (!organizationId || !(await this._organizations.getOrgById(organizationId))) return false; // not ours, or the account is gone
    const row = await this.row(organizationId);
    if (row?.isLifetime) return false;

    if (!GOOD.includes(sub.status)) {
      // only the subscription the plan came from can end it
      if (row?.identifier === sub.subscription_id && sub.status !== 'pending') {
        await this._subscriptions.deleteSubscriptionByOrgId(organizationId, DODO_PROVIDER);
        await this._cover.follow(organizationId);
      }
      return false;
    }

    const plan = this.planOf(sub);
    if (!plan) throw new HttpException(`Unknown Dodo product ${sub.product_id}`, 500);
    if (isPaidWithDodo(row) && row!.identifier !== sub.subscription_id) {
      // paid twice, in two tabs for example: the newer one stays and the older one stops charging
      const other = await this.get(row!.identifier!).catch(() => null);
      if (other && GOOD.includes(other.status)) {
        if (dayjs(other.created_at).isAfter(sub.created_at)) { await this.stop(sub.subscription_id); return true; }
        await this.stop(other.subscription_id);
      }
    }
    await this._subscriptions.updateCustomerId(organizationId, sub.customer.customer_id);
    await this._subscriptions.createOrUpdateSubscriptionByOrg(false, organizationId, DODO_PROVIDER, sub.subscription_id, pricing[plan.tier].channel!, plan.tier, plan.period, sub.cancel_at_next_billing_date ? unix(sub.next_billing_date) : null);
    const saved = await this.row(organizationId);
    // an error makes Dodo send the webhook again later
    if (saved?.identifier !== sub.subscription_id) throw new HttpException('The plan could not be saved', 500);
    await this._cover.follow(organizationId);
    return true;
  }
  private stop(id: string) {
    return this.call(`/subscriptions/${encodeURIComponent(id)}`, 'PATCH', { status: 'cancelled' });
  }

  // ---- buying and changing ----
  override async subscribe(_: string, organizationId: string, userId: string, body: BillingSubscribeDto) {
    const row = await this.row(organizationId);
    if (row?.isLifetime) throw new HttpException('This workspace has everything already', 400);
    if (row?.identifier?.startsWith(COVERED_BY)) throw new HttpException('This workspace is included in the plan of another one of yours. Change the plan there.', 400);
    if (isPaidWithDodo(row)) return this.change(row!.identifier!, body);

    if (!dodoReady()) throw new HttpException('Payments are not set up yet', 400);
    const [org, user] = await Promise.all([this._organizations.getOrgById(organizationId), this._users.getUserById(userId)]);
    const rupees = body.currency === 'INR';
    const session = await this.call<{ checkout_url: string }>('/checkouts', 'POST', {
      product_cart: [{ product_id: this.productFor(body.billing, body.period, rupees), quantity: 1 }],
      ...(rupees ? { billing_currency: 'INR', billing_address: { country: 'IN' } } : {}),
      customer: org?.paymentId?.startsWith('cus_') ? { customer_id: org.paymentId } : { email: user!.email, name: user!.name || org?.name || user!.email },
      metadata: { organization_id: organizationId, tier: body.billing, period: body.period },
      return_url: `${process.env.FRONTEND_URL}/billing`,
    });
    return { url: session.checkout_url };
  }

  // moving up is charged now, less what is left of the old plan; moving down waits until the period that is paid for ends
  private changeBody(sub: DodoSubscription, body: BillingSubscribeDto) {
    const from = this.planOf(sub);
    const up = !from || RANK[body.billing] > RANK[from.tier] || (body.billing === from.tier && body.period === 'YEARLY' && from.period === 'MONTHLY');
    if (from && from.tier === body.billing && from.period === body.period) throw new HttpException('You are on this plan already', 400);
    return {
      up,
      request: {
        product_id: this.productFor(body.billing, body.period, this.inRupees(sub)), quantity: 1,
        proration_billing_mode: up ? 'prorated_immediately' : 'do_not_bill',
        effective_at: up ? 'immediately' : 'next_billing_date',
        ...(up ? { on_payment_failure: 'prevent_change' } : {}),
      },
    };
  }
  private async change(id: string, body: BillingSubscribeDto) {
    const sub = await this.get(id);
    const { up, request } = this.changeBody(sub, body);
    await this.call(`/subscriptions/${encodeURIComponent(id)}/change-plan`, 'POST', { ...request, metadata: { ...sub.metadata, tier: body.billing, period: body.period }, ...(up ? {} : { cancel_scheduled_change_plan: true }) });
    if (!up) return { changed: 'later', on: sub.next_billing_date };
    const after = await this.get(id);
    await this.apply(after);
    // the plan only moves once the money is there; until then the old one goes on
    return { changed: after.product_id === request.product_id ? 'now' : 'paying', on: null };
  }
  override async prorate(organizationId: string, body: BillingSubscribeDto) {
    const sub = await this.get((await this.paid(organizationId)).identifier!);
    const { up, request } = this.changeBody(sub, body);
    if (!up) return { price: 0, currency: null, later: sub.next_billing_date };
    const p = await this.call(`/subscriptions/${encodeURIComponent(sub.subscription_id)}/change-plan/preview`, 'POST', request);
    const s = p?.immediate_charge?.summary || {};
    return { price: Number(s.total_amount || 0) / 100, currency: s.currency || null, later: null };
  }

  override async setToCancel(organizationId: string, cancel?: boolean) {
    const sub = await this.get((await this.paid(organizationId)).identifier!);
    const want = cancel ?? !sub.cancel_at_next_billing_date;
    const at = want ? unix(sub.next_billing_date) : null;
    const answer = { id: makeId(10), cancel_at: at ? new Date(at * 1000) : undefined };
    if (want === sub.cancel_at_next_billing_date) return { ...answer, unchanged: true };
    await this.call(`/subscriptions/${encodeURIComponent(sub.subscription_id)}`, 'PATCH', { cancel_at_next_billing_date: want });
    await this._subscriptions.updateCancelAt(organizationId, at);
    return answer;
  }

  // the account is being deleted: nothing may charge it again
  override async cancelAllSubscriptions(organizationId: string) {
    if (!process.env.DODO_PAYMENTS_API_KEY) return;
    const ids = new Set<string>();
    const [row, org] = await Promise.all([this.row(organizationId), this._organizations.getOrgById(organizationId)]);
    if (isPaidWithDodo(row)) ids.add(row!.identifier!);
    if (org?.paymentId?.startsWith('cus_')) for (const s of await this.of(org.paymentId)) if (s.metadata?.organization_id === organizationId && [...GOOD, 'on_hold', 'paused'].includes(s.status)) ids.add(s.subscription_id);
    for (const id of ids) await this.stop(id);
  }
  override async cancelSubscription(organizationId: string) {
    const id = (await this.paid(organizationId)).identifier!;
    await this.stop(id);
    await this.apply(await this.get(id));
    return { cancelled: true };
  }

  // ---- reading ----
  private async of(customerId: string) {
    return (await this.call<{ items: DodoSubscription[] }>(`/subscriptions?customer_id=${encodeURIComponent(customerId)}&page_size=100`)).items || [];
  }
  // someone is back from the checkout, or a webhook got lost: look again
  override async syncSubscription(organizationId: string) {
    const [row, org] = await Promise.all([this.row(organizationId), this._organizations.getOrgById(organizationId)]);
    if (isPaidWithDodo(row)) return { active: await this.apply(await this.get(row!.identifier!)) };
    if (org?.paymentId?.startsWith('cus_')) for (const s of await this.of(org.paymentId)) if (s.metadata?.organization_id === organizationId && GOOD.includes(s.status)) return { active: await this.apply(s) };
    return { active: false };
  }
  override async checkSubscription(organizationId: string, subscriptionId: string) {
    if (await this._subscriptions.checkSubscription(organizationId, subscriptionId)) return 2;
    // back from the checkout before the webhook came: look at that very subscription
    if (!/^sub_\w+$/.test(subscriptionId)) return 0;
    const sub = await this.get(subscriptionId);
    return sub.metadata?.organization_id === organizationId && (await this.apply(sub)) ? 2 : 0;
  }
  override async portalLink(organizationId: string) {
    const org = await this._organizations.getOrgById(organizationId);
    if (!org?.paymentId?.startsWith('cus_')) throw new HttpException('There are no payments for this workspace yet', 400);
    const { link } = await this.call<{ link: string }>(`/customers/${encodeURIComponent(org.paymentId)}/customer-portal/session?return_url=${encodeURIComponent(`${process.env.FRONTEND_URL}/billing`)}`, 'POST');
    return { url: link };
  }
  override async getRenewalDate(organizationId: string) {
    const row = await this.row(organizationId);
    if (!isPaidWithDodo(row)) return { renewsAt: null, trialing: false, unpaid: false, paying: false };
    const sub = await this.get(row!.identifier!);
    return { renewsAt: unix(sub.next_billing_date), trialing: false, unpaid: sub.status === 'past_due', paying: await this.waiting(sub.subscription_id).catch(() => false) };
  }
  override async getInvoices(organizationId: string): Promise<PaymentInvoice[]> {
    const org = await this._organizations.getOrgById(organizationId);
    if (!org?.paymentId?.startsWith('cus_')) return [];
    const { items } = await this.call<{ items: any[] }>(`/payments?customer_id=${encodeURIComponent(org.paymentId)}&page_size=50`);
    return (items || []).map((p) => ({
      id: p.payment_id, number: null, tier: null, period: null, description: null, amount: p.total_amount, currency: p.currency, created: unix(p.created_at)!, periodEnd: unix(p.created_at)!,
      status: p.status === 'succeeded' ? 'paid' : ['failed', 'cancelled'].includes(p.status) ? 'failed' : 'pending', downloadUrl: null, viewUrl: null,
    }));
  }
}
