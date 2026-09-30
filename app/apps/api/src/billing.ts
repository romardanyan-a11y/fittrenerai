import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { prisma } from '@fit/db';
import { ok, fail, ctx } from './http.js';
import { planForTenant } from './entitlements.js';
import { APP_NAME } from '@fit/shared';
import { countRealClients } from './coach-link.js';

/**
 * Provider-agnostic billing (ADR-002, 03_BILLING_STRATEGY).
 * Domain logic never hardcodes a provider; adapters implement BillingProvider.
 * YooKassa is primary (RU/CIS); ManualProvider is the fallback/admin path.
 */

export interface CheckoutInput {
  tenantId: string;
  planCode: string;
  amountRub: number;
  returnUrl: string;
  description: string;
}
export interface CheckoutResult {
  checkoutUrl: string;
  providerPaymentId: string;
}
export interface BillingEvent {
  type: 'payment.succeeded' | 'payment.canceled' | 'unknown';
  providerPaymentId: string;
  tenantId?: string;
  planCode?: string;
  amountMinor?: number;
}

export interface BillingProvider {
  readonly name: string;
  createCheckout(input: CheckoutInput): Promise<CheckoutResult>;
  parseWebhook(body: unknown): BillingEvent;
  /**
   * Re-verify a webhook event against the provider's API. The webhook body is
   * attacker-controllable; the provider API is the source of truth.
   * Returns the authoritative event, or null if the payment is unknown / not in that state.
   */
  verifyEvent(event: BillingEvent): Promise<BillingEvent | null>;
}

/* ------------------------------ YooKassa ------------------------------ */
class YooKassaProvider implements BillingProvider {
  readonly name = 'yookassa';
  constructor(private shopId: string, private secretKey: string) {}

  async createCheckout(input: CheckoutInput): Promise<CheckoutResult> {
    const auth = Buffer.from(`${this.shopId}:${this.secretKey}`).toString('base64');
    const res = await fetch('https://api.yookassa.ru/v3/payments', {
      method: 'POST',
      headers: {
        Authorization: `Basic ${auth}`,
        'Idempotence-Key': crypto.randomUUID(),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        amount: { value: input.amountRub.toFixed(2), currency: 'RUB' },
        capture: true,
        confirmation: { type: 'redirect', return_url: input.returnUrl },
        description: input.description,
        save_payment_method: true, // enables recurring via saved method
        metadata: { tenantId: input.tenantId, planCode: input.planCode },
      }),
    });
    if (!res.ok) throw new Error(`YOOKASSA_${res.status}`);
    const data = (await res.json()) as { id: string; confirmation?: { confirmation_url?: string } };
    return { checkoutUrl: data.confirmation?.confirmation_url ?? '', providerPaymentId: data.id };
  }

  parseWebhook(body: unknown): BillingEvent {
    const b = body as { event?: string; object?: { id?: string; amount?: { value?: string }; metadata?: Record<string, string> } };
    const obj = b.object ?? {};
    const type = b.event === 'payment.succeeded' ? 'payment.succeeded'
      : b.event === 'payment.canceled' ? 'payment.canceled' : 'unknown';
    return {
      type,
      providerPaymentId: obj.id ?? '',
      tenantId: obj.metadata?.tenantId,
      planCode: obj.metadata?.planCode,
      amountMinor: obj.amount?.value ? Math.round(Number(obj.amount.value) * 100) : undefined,
    };
  }

  /** GET the payment from YooKassa and rebuild the event from THEIR data, not the webhook body. */
  async verifyEvent(event: BillingEvent): Promise<BillingEvent | null> {
    if (!event.providerPaymentId) return null;
    const auth = Buffer.from(`${this.shopId}:${this.secretKey}`).toString('base64');
    const res = await fetch(`https://api.yookassa.ru/v3/payments/${encodeURIComponent(event.providerPaymentId)}`, {
      headers: { Authorization: `Basic ${auth}` },
    });
    if (!res.ok) return null; // unknown payment id → fake webhook
    const p = (await res.json()) as {
      id: string; status?: string; amount?: { value?: string }; metadata?: Record<string, string>;
    };
    const type = p.status === 'succeeded' ? 'payment.succeeded'
      : p.status === 'canceled' ? 'payment.canceled' : 'unknown';
    return {
      type,
      providerPaymentId: p.id,
      tenantId: p.metadata?.tenantId,
      planCode: p.metadata?.planCode,
      amountMinor: p.amount?.value ? Math.round(Number(p.amount.value) * 100) : undefined,
    };
  }
}

/* ------------------------------ Manual / stub ------------------------------ */
class ManualProvider implements BillingProvider {
  readonly name = 'manual';
  async createCheckout(input: CheckoutInput): Promise<CheckoutResult> {
    // No credentials configured → return an in-app stub confirmation page.
    const id = `manual_${crypto.randomBytes(8).toString('hex')}`;
    const url = `${input.returnUrl}?stub_payment=${id}&plan=${input.planCode}`;
    return { checkoutUrl: url, providerPaymentId: id };
  }
  parseWebhook(body: unknown): BillingEvent {
    const b = body as { providerPaymentId?: string; tenantId?: string; planCode?: string };
    return { type: 'payment.succeeded', providerPaymentId: b.providerPaymentId ?? `manual_${Date.now()}`, tenantId: b.tenantId, planCode: b.planCode };
  }
  // Dev-only provider: nothing external to verify against.
  async verifyEvent(event: BillingEvent): Promise<BillingEvent | null> {
    return event;
  }
}

export function makeProvider(): BillingProvider {
  const shopId = process.env.YOOKASSA_SHOP_ID;
  const secret = process.env.YOOKASSA_SECRET_KEY;
  return shopId && secret ? new YooKassaProvider(shopId, secret) : new ManualProvider();
}

const provider = makeProvider();
export const billingLive = provider.name === 'yookassa';

/* ------------------------------ activation ------------------------------ */
async function activateSubscription(tenantId: string, planCode: string) {
  const now = new Date();
  const end = new Date(now);
  end.setMonth(end.getMonth() + 1);
  const existing = await prisma.subscription.findFirst({ where: { tenantId, status: 'active' } });
  if (existing) {
    await prisma.subscription.update({
      where: { id: existing.id },
      data: { planCode, status: 'active', currentPeriodStart: now, currentPeriodEnd: end, provider: provider.name },
    });
  } else {
    await prisma.subscription.create({
      data: { tenantId, planCode, status: 'active', provider: provider.name, currentPeriodStart: now, currentPeriodEnd: end },
    });
  }
}

/* ------------------------------ routes ------------------------------ */
export function registerBilling(app: FastifyInstance) {
  app.get('/billing/plans', async () => {
    const plans = await prisma.plan.findMany({ include: { entitlements: true }, orderBy: { priceMonthlyRub: 'asc' } });
    return ok(
      plans.map((p) => ({
        code: p.code,
        name: p.name,
        priceMonthlyRub: p.priceMonthlyRub,
        maxClients: Number(p.entitlements.find((e) => e.key === 'max_clients')?.value ?? 0),
        features: [],
      })),
    );
  });

  // Тариф — подписка тренера на его тенант. Клиент живёт в том же тенанте, поэтому
  // без этих проверок видел бы тариф и число клиентов тренера, а то и отменял бы его подписку.
  app.get('/billing/subscription', async (req) => {
    const c = await ctx(req);
    if (!c) return fail('AUTH_REQUIRED', 'login');
    if (c.role === 'client') return fail('FORBIDDEN', 'только для тренера');
    const { code, plan, sub } = await planForTenant(c.tenantId); // expiry-aware (lazy downgrade)
    const count = await countRealClients(c.tenantId);
    return ok({
      planCode: code,
      status: sub?.status ?? 'active',
      currentClients: count,
      maxClients: Number(plan?.entitlements.find((e) => e.key === 'max_clients')?.value ?? 2),
      currentPeriodEnd: sub?.currentPeriodEnd?.toISOString().slice(0, 10) ?? '—',
    });
  });

  app.post('/billing/create-checkout', async (req) => {
    const c = await ctx(req);
    if (!c) return fail('AUTH_REQUIRED', 'login');
    if (c.role === 'client') return fail('FORBIDDEN', 'только для тренера');
    const { planCode } = (req.body ?? {}) as { planCode?: string };
    const plan = await prisma.plan.findUnique({ where: { code: planCode ?? '' } });
    if (!plan) return fail('PLAN_NOT_FOUND', 'unknown plan');

    const returnUrl = (process.env.APP_URL ?? 'http://localhost:5173') + '/clients';
    try {
      const result = await provider.createCheckout({
        tenantId: c.tenantId,
        planCode: plan.code,
        amountRub: plan.priceMonthlyRub,
        returnUrl,
        description: `${APP_NAME} — тариф ${plan.name}`,
      });
      // record a pending payment (idempotency anchor for webhook)
      await prisma.payment.create({
        data: {
          tenantId: c.tenantId, provider: provider.name, providerPaymentId: result.providerPaymentId,
          amountMinor: plan.priceMonthlyRub * 100, currency: 'RUB', status: 'pending',
          description: `Тариф ${plan.name}`,
        },
      });
      return ok({ checkoutUrl: result.checkoutUrl, paymentId: result.providerPaymentId, provider: provider.name });
    } catch (e) {
      app.log.error(e);
      return fail('CHECKOUT_FAILED', 'Не удалось создать платёж');
    }
  });

  app.post('/billing/cancel', async (req) => {
    const c = await ctx(req);
    if (!c) return fail('AUTH_REQUIRED', 'login');
    if (c.role === 'client') return fail('FORBIDDEN', 'только для тренера');
    await prisma.subscription.updateMany({
      where: { tenantId: c.tenantId, status: 'active' },
      data: { cancelAtPeriodEnd: true },
    });
    return ok({ ok: true });
  });

  // YooKassa webhook — verified against the provider API + idempotent (03_BILLING_STRATEGY)
  app.post('/billing/webhooks/yookassa', async (req) => {
    // A webhook endpoint backed by the dev stub provider must never work in production.
    if (!billingLive && process.env.NODE_ENV === 'production') return fail('NOT_CONFIGURED', 'billing provider not configured');

    const claimed = provider.parseWebhook(req.body);
    if (!claimed.providerPaymentId) return ok({ received: true });

    // Source of truth is YooKassa's API, not the (attacker-controllable) webhook body.
    const event = await provider.verifyEvent(claimed);
    if (!event) {
      app.log.warn({ claimed }, 'billing webhook failed verification — ignored');
      return ok({ received: true });
    }
    app.log.info({ event }, 'billing webhook verified');

    if (event.type === 'payment.succeeded') {
      // idempotency guard: transition pending→succeeded exactly once, even under concurrent webhooks
      const updated = await prisma.payment.updateMany({
        where: { providerPaymentId: event.providerPaymentId, status: { not: 'succeeded' } },
        data: { status: 'succeeded', paidAt: new Date() },
      });
      if (updated.count === 0) return ok({ received: true, duplicate: true });

      const payment = await prisma.payment.findFirst({ where: { providerPaymentId: event.providerPaymentId } });
      const tenantId = event.tenantId ?? payment?.tenantId;
      const planCode = event.planCode;
      if (tenantId && planCode) {
        await activateSubscription(tenantId, planCode);
        app.log.info({ tenantId, planCode, paymentId: event.providerPaymentId }, 'subscription activated');
      } else {
        app.log.error({ event }, 'payment succeeded but tenant/plan unknown — manual review needed');
      }
    } else if (event.type === 'payment.canceled') {
      await prisma.payment.updateMany({
        where: { providerPaymentId: event.providerPaymentId, status: 'pending' },
        data: { status: 'failed' },
      });
    }
    return ok({ received: true });
  });

  // Manual confirm — dev/stub flow ONLY (provider without credentials). Disabled when YooKassa is live.
  app.post('/billing/confirm-stub', async (req) => {
    if (billingLive || process.env.NODE_ENV === 'production') return fail('NOT_AVAILABLE', 'stub confirmation is dev-only');
    const c = await ctx(req);
    if (!c) return fail('AUTH_REQUIRED', 'login');
    if (c.role === 'client') return fail('FORBIDDEN', 'только для тренера');
    const { paymentId, planCode } = (req.body ?? {}) as { paymentId?: string; planCode?: string };
    const plan = planCode ? await prisma.plan.findUnique({ where: { code: planCode } }) : null;
    if (!plan) return fail('PLAN_NOT_FOUND', 'unknown plan');
    // only confirm a pending payment that belongs to THIS tenant
    const payment = await prisma.payment.findFirst({ where: { providerPaymentId: paymentId ?? '', tenantId: c.tenantId } });
    if (!payment) return fail('PAYMENT_NOT_FOUND', 'unknown payment');
    if (payment.status === 'succeeded') return ok({ ok: true, duplicate: true });
    await prisma.payment.update({ where: { id: payment.id }, data: { status: 'succeeded', paidAt: new Date() } });
    await activateSubscription(c.tenantId, plan.code);
    return ok({ ok: true });
  });
}
