import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { prisma } from '@fit/db';
import { ok, fail, ctx } from './http.js';
import { planForTenant, billingLive as billingConfigured } from './entitlements.js';
import { APP_NAME } from '@fit/shared';
import { PLANS, PLAN_LIMITS, FOUNDING_SLOTS, FOUNDING_DISCOUNT_PCT, planByCode, planPrice } from '@fit/shared/data';
import { countRealClients } from './coach-link.js';
import { tgCall, openAppKeyboard } from './telegram-bot.js';
import { localHour } from './time.js';
import { track } from './analytics.js';

/**
 * Provider-agnostic billing (ADR-002, 03_BILLING_STRATEGY).
 * Domain logic never hardcodes a provider; adapters implement BillingProvider.
 * YooKassa is primary (RU/CIS); ManualProvider is the fallback/admin path.
 */

export interface CheckoutInput {
  tenantId: string;
  planCode: string;
  /** month | year */
  period: string;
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
  /** month | year */
  period?: string;
  amountMinor?: number;
  /** сохранённый способ оплаты — для автопродления */
  paymentMethodId?: string;
  /** «Bank card *4444» — показать в «Тарифах» рядом с «Отвязать карту» */
  paymentMethodTitle?: string;
}

/** Автопродление: списание сохранённым способом оплаты, без участия человека. */
export interface ChargeInput {
  tenantId: string;
  planCode: string;
  period: string;
  amountRub: number;
  paymentMethodId: string;
  description: string;
  /** один ключ — одна попытка: повтор запроса не спишет второй раз */
  idempotenceKey: string;
}

export interface BillingProvider {
  readonly name: string;
  createCheckout(input: CheckoutInput): Promise<CheckoutResult>;
  /** нет у провайдера без сохранённых карт (ручной) — тогда автопродления нет */
  chargeSaved?(input: ChargeInput): Promise<{ providerPaymentId: string; status: string }>;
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
    const create = (save: boolean) => fetch('https://api.yookassa.ru/v3/payments', {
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
        ...(save ? { save_payment_method: true } : {}), // способ оплаты — для автопродления
        metadata: { tenantId: input.tenantId, planCode: input.planCode, period: input.period },
      }),
    });
    let res = await create(true);
    // автоплатежи в магазине не включены (у самозанятых их включает менеджер ЮKassa) — ЮKassa
    // отказывает в сохранении способа оплаты; оплата всё равно должна пройти, просто без
    // автопродления: о конце срока напомнит бот
    if (!res.ok && (res.status === 400 || res.status === 403)) res = await create(false);
    if (!res.ok) throw new Error(`YOOKASSA_${res.status}`);
    const data = (await res.json()) as { id: string; confirmation?: { confirmation_url?: string } };
    return { checkoutUrl: data.confirmation?.confirmation_url ?? '', providerPaymentId: data.id };
  }

  /** Автоплатёж: тот же POST /payments, но с payment_method_id и без страницы оплаты. */
  async chargeSaved(input: ChargeInput): Promise<{ providerPaymentId: string; status: string }> {
    const auth = Buffer.from(`${this.shopId}:${this.secretKey}`).toString('base64');
    const res = await fetch('https://api.yookassa.ru/v3/payments', {
      method: 'POST',
      headers: { Authorization: `Basic ${auth}`, 'Idempotence-Key': input.idempotenceKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        amount: { value: input.amountRub.toFixed(2), currency: 'RUB' },
        capture: true,
        payment_method_id: input.paymentMethodId,
        description: input.description,
        metadata: { tenantId: input.tenantId, planCode: input.planCode, period: input.period, renewal: '1' },
      }),
    });
    if (!res.ok) throw new Error(`YOOKASSA_${res.status}`);
    const data = (await res.json()) as { id: string; status?: string };
    return { providerPaymentId: data.id, status: data.status ?? 'pending' };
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
      payment_method?: { id?: string; saved?: boolean; title?: string; card?: { last4?: string } };
    };
    const type = p.status === 'succeeded' ? 'payment.succeeded'
      : p.status === 'canceled' ? 'payment.canceled' : 'unknown';
    return {
      type,
      providerPaymentId: p.id,
      tenantId: p.metadata?.tenantId,
      planCode: p.metadata?.planCode,
      period: p.metadata?.period,
      amountMinor: p.amount?.value ? Math.round(Number(p.amount.value) * 100) : undefined,
      paymentMethodId: p.payment_method?.saved ? p.payment_method.id : undefined,
      paymentMethodTitle: p.payment_method?.saved
        ? (p.payment_method.card?.last4 ? `Карта •• ${p.payment_method.card.last4}` : p.payment_method.title ?? 'Сохранённый способ оплаты')
        : undefined,
    };
  }
}

/* ------------------------------ Manual / stub ------------------------------ */
class ManualProvider implements BillingProvider {
  readonly name = 'manual';
  async createCheckout(input: CheckoutInput): Promise<CheckoutResult> {
    // No credentials configured → return an in-app stub confirmation page.
    const id = `manual_${crypto.randomBytes(8).toString('hex')}`;
    const url = `${input.returnUrl}?stub_payment=${id}&plan=${input.planCode}&period=${input.period}`;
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
export const billingLive = billingConfigured && provider.name === 'yookassa';

/**
 * Первым 50 платящим тренерам — −50 % навсегда (решение владельца 07.10.2026). Без отдельного
 * поля в базе: место — по порядку первой успешной оплаты среди тренерских кабинетов.
 */
async function foundingInfo(tenantId: string, audience: 'coach' | 'self'): Promise<{ discountPct: number; left: number }> {
  if (audience !== 'coach') return { discountPct: 0, left: 0 };
  const firsts = await prisma.payment.groupBy({
    by: ['tenantId'], where: { status: 'succeeded', provider: 'yookassa' }, _min: { paidAt: true },
  });
  // залы самостоятельных не в счёт: только тренерские кабинеты
  const coachTenants = new Set((await prisma.tenant.findMany({
    where: { id: { in: firsts.map((f) => f.tenantId) }, type: { not: 'self' } }, select: { id: true },
  })).map((t) => t.id));
  const order = firsts.filter((f) => coachTenants.has(f.tenantId))
    .sort((a, b) => (a._min.paidAt?.getTime() ?? 0) - (b._min.paidAt?.getTime() ?? 0))
    .map((f) => f.tenantId);
  const left = Math.max(0, FOUNDING_SLOTS - order.length);
  const rank = order.indexOf(tenantId);
  const discountPct = rank >= 0 ? (rank < FOUNDING_SLOTS ? FOUNDING_DISCOUNT_PCT : 0) : left > 0 ? FOUNDING_DISCOUNT_PCT : 0;
  return { discountPct, left };
}

/* ------------------------------ activation ------------------------------ */
/**
 * Оплата прошла: тариф на месяц или год. Тот же тариф продлевается от конца текущего
 * периода (оплатил заранее — дни не сгорают); пробный период заменяется оплаченным.
 */
export async function activateSubscription(tenantId: string, planCode: string, period = 'month', paymentMethodId?: string, paymentMethodTitle?: string) {
  const now = new Date();
  await prisma.subscription.updateMany({ where: { tenantId, status: 'trialing' }, data: { status: 'canceled' } });
  const existing = await prisma.subscription.findFirst({ where: { tenantId, status: 'active' } });
  const left = existing?.currentPeriodEnd && existing.currentPeriodEnd > now ? existing.currentPeriodEnd.getTime() - now.getTime() : 0;
  const from = existing && existing.planCode === planCode && left > 0 ? existing.currentPeriodEnd! : now;
  const end = new Date(from);
  end.setMonth(end.getMonth() + (period === 'year' ? 12 : 1));
  // сменил тариф до конца оплаченного — остаток не сгорает: переводим его в дни нового по цене
  // (год Pro 10 и через месяц переход на Pro 25 — оставшиеся 11 месяцев ≈ 5,5 месяца Pro 25)
  if (existing && existing.planCode !== planCode && left > 0) {
    const was = planByCode(existing.planCode)?.priceMonthlyRub ?? 0;
    const next = planByCode(planCode)?.priceMonthlyRub ?? 0;
    if (was > 0 && next > 0) end.setTime(end.getTime() + Math.round((left * was) / next));
  }
  const data = {
    planCode, status: 'active', currentPeriodStart: now, currentPeriodEnd: end, provider: provider.name, cancelAtPeriodEnd: false,
    renewNoticeAt: null, renewTries: 0, renewTriedAt: null,
    // способ оплаты для автопродления и период — в providerCustomerId / providerSubscriptionId
    ...(paymentMethodId ? { providerCustomerId: paymentMethodId, paymentMethodTitle: paymentMethodTitle ?? null } : {}),
    providerSubscriptionId: period,
  };
  if (existing) await prisma.subscription.update({ where: { id: existing.id }, data });
  else await prisma.subscription.create({ data: { tenantId, ...data } });
}

/* ------------------------------ оплата прошла ------------------------------ */
const rubFmt = (n: number) => `${n.toLocaleString('ru-RU')} ₽`;
const dayMonth = (d: Date) => d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', timeZone: 'Europe/Moscow' });

async function ownerChat(tenantId: string): Promise<{ to: string; self: boolean } | null> {
  const [owner, tenant] = await Promise.all([
    prisma.tenantMembership.findFirst({ where: { tenantId, role: 'owner', status: 'active' }, include: { user: true } }),
    prisma.tenant.findUnique({ where: { id: tenantId }, select: { type: true } }),
  ]);
  const to = owner?.user.telegramUserId;
  return to ? { to, self: tenant?.type === 'self' } : null;
}

/** Сообщение владельцу кабинета в Telegram; молча, если Telegram не привязан или недоступен. */
async function tellOwner(tenantId: string, text: (self: boolean) => string, button = 'Открыть Setly') {
  const chat = await ownerChat(tenantId);
  if (!chat) return;
  await tgCall('sendMessage', {
    chat_id: chat.to,
    text: text(chat.self),
    reply_markup: openAppKeyboard(button, chat.self ? '/me/profile?billing=1' : '/profile?billing=1'),
  }).catch(() => undefined);
}

/**
 * Платёж подтверждён API ЮKassa — включаем тариф ровно один раз (уведомление, возврат с
 * сайта оплаты и автопродление приходят сюда же и могут прийти одновременно).
 */
async function applySucceeded(event: BillingEvent, log: { info: (o: object, m: string) => void; error: (o: object, m: string) => void }): Promise<'activated' | 'duplicate' | 'unknown'> {
  const updated = await prisma.payment.updateMany({
    where: { providerPaymentId: event.providerPaymentId, status: { not: 'succeeded' } },
    data: { status: 'succeeded', paidAt: new Date() },
  });
  if (updated.count === 0) return 'duplicate';
  const payment = await prisma.payment.findFirst({ where: { providerPaymentId: event.providerPaymentId } });
  const tenantId = event.tenantId ?? payment?.tenantId;
  const plan = planByCode(event.planCode);
  if (!tenantId || !plan) {
    log.error({ event }, 'payment succeeded but tenant/plan unknown — manual review needed');
    return 'unknown';
  }
  await activateSubscription(tenantId, plan.code, event.period ?? 'month', event.paymentMethodId, event.paymentMethodTitle);
  track('payment', { tenantId, props: { plan: plan.code, period: event.period ?? 'month', amount: payment ? Math.round(payment.amountMinor / 100) : null } });
  log.info({ tenantId, planCode: plan.code, paymentId: event.providerPaymentId }, 'subscription activated');
  const sub = await prisma.subscription.findFirst({ where: { tenantId, status: 'active' } });
  const until = sub?.currentPeriodEnd ? ` до ${dayMonth(sub.currentPeriodEnd)}` : '';
  const paid = payment ? ` — ${rubFmt(Math.round(payment.amountMinor / 100))}` : '';
  await tellOwner(tenantId, () => (payment?.description?.startsWith('Автопродление')
    ? `Продлил ${plan.name}${until}${paid}. Отключить автопродление можно в «Тарифах».`
    : `Оплата прошла${paid}: ${plan.name}${until}. Спасибо!\n\n${event.paymentMethodId
      ? 'Продлится сам тем же способом оплаты — отключить можно в «Тарифах».'
      : 'За 3 дня до конца напомню продлить.'}`));
  return 'activated';
}

/* ------------------------------ автопродление ------------------------------ */
/** Лог прохода из cron — одной строкой, как у fastify. */
const cronLog = {
  info: (o: object, m: string) => console.info(`${m} ${JSON.stringify(o)}`),
  error: (o: object, m: string) => console.error(`${m} ${JSON.stringify(o)}`),
};
const DAY_MS = 86_400_000;
/** Списываем днём по Москве: смс банка и сообщение бота не приходят ночью. */
const RENEW_FROM = 10;
const RENEW_TO = 20;
/** Не больше двух попыток: за двое суток и за сутки до конца периода. */
const RENEW_MAX_TRIES = 2;
const RENEW_GAP_MS = 20 * 60 * 60 * 1000;

/**
 * Раз в час из /cron/tick. За 3–4 дня до продления годового — напоминание с суммой; за двое
 * суток до конца периода — списание сохранённым способом оплаты, не получилось — ещё раз
 * через сутки и сообщение «оплатите в Тарифах». Отключил автопродление — не трогаем.
 */
export async function runSubscriptionRenewals(now = new Date()): Promise<Record<string, number | string>> {
  if (!billingLive || !provider.chargeSaved) return { skipped: 'not-live' };
  const h = localHour(now);
  if (h < RENEW_FROM || h >= RENEW_TO) return { skipped: 'hour' };
  const subs = await prisma.subscription.findMany({
    where: {
      status: 'active', provider: 'yookassa', cancelAtPeriodEnd: false, providerCustomerId: { not: null },
      currentPeriodEnd: { gt: now, lte: new Date(now.getTime() + 4 * DAY_MS) },
    },
    take: 200,
  });
  let noticed = 0, renewed = 0, pending = 0, failed = 0;
  for (const sub of subs) {
    const plan = planByCode(sub.planCode);
    if (!plan || !plan.public || plan.priceMonthlyRub <= 0) continue;
    const period = sub.providerSubscriptionId === 'year' ? 'year' : 'month';
    const end = sub.currentPeriodEnd!;
    const { discountPct } = await foundingInfo(sub.tenantId, plan.audience === 'self' ? 'self' : 'coach');
    const amountRub = planPrice(plan, period, discountPct);

    // годовой — сумма заметная: предупреждаем заранее, списываем не раньше чем через сутки
    if (period === 'year' && !sub.renewNoticeAt) {
      await prisma.subscription.update({ where: { id: sub.id }, data: { renewNoticeAt: now } });
      await tellOwner(sub.tenantId, () => `${dayMonth(end)} ${plan.name} продлится на год — ${rubFmt(amountRub)} спишется тем же способом оплаты.\n\nЕсли не нужно — отключите автопродление в «Тарифах», тариф доработает до конца года.`, 'Тарифы');
      noticed += 1;
      continue;
    }
    if (period === 'year' && now.getTime() - sub.renewNoticeAt!.getTime() < RENEW_GAP_MS) continue;
    if (end.getTime() - now.getTime() > 2 * DAY_MS) continue;
    if (sub.renewTries >= RENEW_MAX_TRIES) continue;
    if (sub.renewTriedAt && now.getTime() - sub.renewTriedAt.getTime() < RENEW_GAP_MS) continue;

    // сначала отмечаем попытку (с проверкой, что её никто не опередил) — потом списываем
    const claimed = await prisma.subscription.updateMany({
      where: { id: sub.id, renewTries: sub.renewTries },
      data: { renewTries: sub.renewTries + 1, renewTriedAt: now },
    });
    if (claimed.count === 0) continue;
    const tries = sub.renewTries + 1;
    const description = `Автопродление · ${plan.name} · ${period === 'year' ? 'год' : 'месяц'}`;
    let result: { providerPaymentId: string; status: string } | null = null;
    try {
      result = await provider.chargeSaved({
        tenantId: sub.tenantId, planCode: plan.code, period, amountRub, paymentMethodId: sub.providerCustomerId!,
        description: `${APP_NAME} — ${plan.name}, ${period === 'year' ? 'год' : 'месяц'} (автопродление)`,
        idempotenceKey: `renew-${sub.id}-${end.toISOString().slice(0, 10)}-${tries}`,
      });
    } catch {
      result = null;
    }
    if (result) {
      await prisma.payment.create({
        data: {
          tenantId: sub.tenantId, subscriptionId: sub.id, provider: provider.name, providerPaymentId: result.providerPaymentId,
          amountMinor: amountRub * 100, currency: 'RUB', status: result.status === 'canceled' ? 'failed' : 'pending', description,
        },
      });
    }
    if (result?.status === 'succeeded') {
      await applySucceeded({ type: 'payment.succeeded', providerPaymentId: result.providerPaymentId, tenantId: sub.tenantId, planCode: plan.code, period, paymentMethodId: sub.providerCustomerId! }, cronLog);
      renewed += 1;
    } else if (result && result.status !== 'canceled') {
      pending += 1; // ждёт банк — закончит уведомление ЮKassa
    } else {
      failed += 1;
      await tellOwner(sub.tenantId, () => (tries < RENEW_MAX_TRIES
        ? `Не получилось продлить ${plan.name}: банк не провёл платёж ${rubFmt(amountRub)}. Попробую ещё раз завтра.\n\nМожно оплатить сейчас другой картой или СБП в «Тарифах».`
        : `${plan.name} не продлился: платёж ${rubFmt(amountRub)} не прошёл. Тариф действует до ${dayMonth(end)} — оплатите в «Тарифах», чтобы ничего не потерять.`), 'Тарифы');
    }
  }
  const reminded = await runEndingReminders(now);
  return { checked: subs.length, noticed, renewed, pending, failed, reminded };
}

/**
 * Тариф сам не продлится — пробный, подарок за приглашение, оплата без сохранённой карты или
 * выключенное автопродление: за 3 дня бот напоминает, когда закончится и что дальше. Один раз.
 */
async function runEndingReminders(now: Date): Promise<number> {
  const subs = await prisma.subscription.findMany({
    where: {
      status: { in: ['active', 'trialing'] }, renewNoticeAt: null,
      currentPeriodEnd: { gt: now, lte: new Date(now.getTime() + 3 * DAY_MS) },
    },
    take: 300,
  });
  let sent = 0;
  for (const sub of subs) {
    const auto = sub.status === 'active' && sub.provider === 'yookassa' && sub.providerCustomerId && !sub.cancelAtPeriodEnd;
    if (auto) continue; // продлится сам — этим занимается runSubscriptionRenewals
    const plan = planByCode(sub.planCode);
    if (!plan) continue;
    const claimed = await prisma.subscription.updateMany({ where: { id: sub.id, renewNoticeAt: null }, data: { renewNoticeAt: now } });
    if (claimed.count === 0) continue;
    const end = dayMonth(sub.currentPeriodEnd!);
    await tellOwner(sub.tenantId, (self) => {
      const after = self ? 'дальше — бесплатно, ИИ понемногу' : 'дальше — бесплатный тариф до 3 клиентов';
      if (sub.status === 'trialing') return self
        ? `Пробный Setly Pro заканчивается ${end} — ${after}: разбор недели раз в месяц, ${PLAN_LIMITS.self_free!.ai_coach_chat_monthly_limit} вопросов ИИ-тренеру.\n\nЕсли пригодилось — продлить можно в «Я» → «Setly Pro».`
        : `Пробный Pro заканчивается ${end} — ${after}.\n\nЕсли понравилось — продлить можно в «Тарифах».`;
      if (sub.cancelAtPeriodEnd) return `Автопродление выключено: ${plan.name} закончится ${end} — ${after}.\n\nПродлить можно в «Тарифах».`;
      return `${plan.name} заканчивается ${end} — ${after}.\n\nПродлить можно в «Тарифах».`;
    }, 'Тарифы');
    sent += 1;
  }
  return sent;
}

/* ------------------------------ routes ------------------------------ */
export function registerBilling(app: FastifyInstance) {
  // тарифы — из кода (shared/data/plans.ts): тренеру — тренерские, занимающемуся сам — Setly Pro
  app.get('/billing/plans', async (req) => {
    const c = await ctx(req);
    const audience = c ? (await planForTenant(c.tenantId)).audience : 'coach';
    return ok(PLANS.filter((p) => p.public && p.audience === audience));
  });

  // Тариф — подписка тренера на его тенант. Клиент живёт в том же тенанте, поэтому
  // без этих проверок видел бы тариф и число клиентов тренера, а то и отменял бы его подписку.
  app.get('/billing/subscription', async (req) => {
    const c = await ctx(req);
    if (!c) return fail('AUTH_REQUIRED', 'login');
    if (c.role === 'client') return fail('FORBIDDEN', 'только для тренера');
    const { code, sub, audience, grace, limits } = await planForTenant(c.tenantId); // expiry-aware (lazy downgrade)
    const [count, founding, waitlisted] = await Promise.all([
      countRealClients(c.tenantId),
      foundingInfo(c.tenantId, audience),
      billingLive ? 0 : prisma.productEvent.count({ where: { userId: c.userId, name: 'pro_waitlist' } }),
    ]);
    return ok({
      planCode: code,
      status: sub?.status ?? (grace ? 'grace' : 'free'),
      currentClients: count,
      maxClients: limits.max_clients,
      currentPeriodEnd: sub?.currentPeriodEnd?.toISOString().slice(0, 10) ?? '—',
      audience,
      billingLive,
      trialEndsAt: sub?.status === 'trialing' ? sub.currentPeriodEnd?.toISOString().slice(0, 10) ?? null : null,
      discountPct: founding.discountPct,
      foundingLeft: founding.left,
      cancelAtPeriodEnd: sub?.cancelAtPeriodEnd ?? false,
      // сохранённая карта для автопродления — показываем и даём отвязать (требование ЮKassa)
      savedMethod: sub?.status === 'active' && sub.providerCustomerId ? (sub.paymentMethodTitle ?? 'Сохранённая карта') : null,
      waitlisted: waitlisted > 0,
    });
  });

  /**
   * Лист ожидания, пока онлайн-оплата не подключена (22.10.2026): вместо мёртвой «Оплата — скоро»
   * человек говорит «хочу» — так видно спрос до регистрации самозанятости и подключения ЮKassa.
   * Один раз на человека; владельцу — сообщение в чат тревог, человеку бот напишет, когда
   * оплата откроется (scripts/notify-pro-waitlist.ts).
   */
  app.post('/billing/waitlist', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req) => {
    const c = await ctx(req);
    if (!c) return fail('AUTH_REQUIRED', 'login');
    if (c.role === 'client') return fail('FORBIDDEN', 'только для тренера');
    const { planCode, period: rawPeriod } = (req.body ?? {}) as { planCode?: string; period?: string };
    const period = rawPeriod === 'year' ? 'year' : 'month';
    const plan = planByCode(planCode);
    const { audience } = await planForTenant(c.tenantId);
    if (!plan || !plan.public || plan.priceMonthlyRub <= 0 || plan.audience !== audience) return fail('PLAN_NOT_FOUND', 'unknown plan');
    const already = await prisma.productEvent.count({ where: { userId: c.userId, name: 'pro_waitlist' } });
    if (already) return ok({ joined: true, position: null });
    await prisma.productEvent.create({ data: { name: 'pro_waitlist', userId: c.userId, tenantId: c.tenantId, props: { plan: plan.code, period, amount: planPrice(plan, period, 0) } } });
    const position = await prisma.productEvent.count({ where: { name: 'pro_waitlist' } });
    const owner = process.env.ALERT_TELEGRAM_CHAT_ID;
    if (owner) {
      const [user, workouts] = await Promise.all([
        prisma.user.findUnique({ where: { id: c.userId }, select: { displayName: true, telegramUsername: true, source: true } }),
        prisma.workout.count({ where: { tenantId: c.tenantId, status: 'completed' } }),
      ]);
      const who = `${user?.displayName ?? 'Без имени'}${user?.telegramUsername ? ` (@${user.telegramUsername})` : ''}`;
      void tgCall('sendMessage', {
        chat_id: owner,
        text: `Хочет ${plan.name} (${period === 'year' ? 'год' : 'месяц'}, ${planPrice(plan, period, 0).toLocaleString('ru-RU')} ₽)\n${who} · тренировок: ${workouts}${user?.source ? ` · пришёл: ${user.source}` : ''}\nВ листе ожидания: ${position}`,
      }).catch(() => undefined);
    }
    return ok({ joined: true, position });
  });

  app.post('/billing/create-checkout', async (req) => {
    const c = await ctx(req);
    if (!c) return fail('AUTH_REQUIRED', 'login');
    if (c.role === 'client') return fail('FORBIDDEN', 'только для тренера');
    const { planCode, period: rawPeriod } = (req.body ?? {}) as { planCode?: string; period?: string };
    const period = rawPeriod === 'year' ? 'year' : 'month';
    const plan = planByCode(planCode);
    const { audience } = await planForTenant(c.tenantId);
    if (!plan || !plan.public || plan.priceMonthlyRub <= 0 || plan.audience !== audience) return fail('PLAN_NOT_FOUND', 'unknown plan');
    // меньше тарифа, чем клиентов уже сейчас, — нельзя: иначе часть клиентов выпала бы
    const clients = await countRealClients(c.tenantId);
    if (audience === 'coach' && clients > (PLAN_LIMITS[plan.code]?.max_clients ?? 0)) return fail('TOO_MANY_CLIENTS', `У вас ${clients} клиентов — тариф до ${plan.maxClients} не подойдёт`);
    const { discountPct } = await foundingInfo(c.tenantId, audience);
    const amountRub = planPrice(plan, period, discountPct);

    track('checkout_start', { userId: c.userId, tenantId: c.tenantId, props: { plan: plan.code, period, amount: amountRub } });
    const returnUrl = (process.env.APP_URL ?? 'http://localhost:5173') + (audience === 'self' ? '/me/profile?billing=1&paid=1' : '/profile?billing=1&paid=1');
    try {
      const result = await provider.createCheckout({
        tenantId: c.tenantId,
        planCode: plan.code,
        period,
        amountRub,
        returnUrl,
        description: `${APP_NAME} — ${plan.name}, ${period === 'year' ? 'год' : 'месяц'}${discountPct ? ` (−${discountPct} %)` : ''}`,
      });
      // record a pending payment (idempotency anchor for webhook)
      await prisma.payment.create({
        data: {
          tenantId: c.tenantId, provider: provider.name, providerPaymentId: result.providerPaymentId,
          amountMinor: amountRub * 100, currency: 'RUB', status: 'pending',
          description: `${plan.name} · ${period === 'year' ? 'год' : 'месяц'}`,
        },
      });
      return ok({ checkoutUrl: result.checkoutUrl, paymentId: result.providerPaymentId, provider: provider.name, amountRub });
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

  /**
   * Отвязать карту (требование ЮKassa к автоплатежам: человек сам отвязывает способ оплаты,
   * без поддержки). Забываем сохранённый способ — списывать больше нечем; тариф доработает
   * до конца оплаченного, дальше продлить можно новой оплатой.
   */
  app.post('/billing/payment-method/unlink', async (req) => {
    const c = await ctx(req);
    if (!c) return fail('AUTH_REQUIRED', 'login');
    if (c.role === 'client') return fail('FORBIDDEN', 'только для тренера');
    await prisma.subscription.updateMany({
      where: { tenantId: c.tenantId, providerCustomerId: { not: null } },
      data: { providerCustomerId: null, paymentMethodTitle: null, cancelAtPeriodEnd: true },
    });
    track('card_unlinked', { userId: c.userId, tenantId: c.tenantId });
    return ok({ ok: true });
  });

  // передумал отключать — автопродление обратно (тариф ещё действует)
  app.post('/billing/resume', async (req) => {
    const c = await ctx(req);
    if (!c) return fail('AUTH_REQUIRED', 'login');
    if (c.role === 'client') return fail('FORBIDDEN', 'только для тренера');
    await prisma.subscription.updateMany({
      where: { tenantId: c.tenantId, status: 'active', cancelAtPeriodEnd: true },
      data: { cancelAtPeriodEnd: false, renewTries: 0, renewTriedAt: null },
    });
    return ok({ ok: true });
  });

  /**
   * Вернулись со страницы ЮKassa — сверяем свежие платежи с API ЮKassa сами, не дожидаясь
   * уведомления (оно может опоздать): оплатил — тариф включается сразу.
   */
  app.post('/billing/sync', async (req) => {
    const c = await ctx(req);
    if (!c) return fail('AUTH_REQUIRED', 'login');
    if (c.role === 'client') return fail('FORBIDDEN', 'только для тренера');
    if (!billingLive) return ok({ status: 'none' as const });
    const pend = await prisma.payment.findMany({
      where: { tenantId: c.tenantId, provider: provider.name, status: 'pending', createdAt: { gt: new Date(Date.now() - 2 * 60 * 60 * 1000) } },
      orderBy: { createdAt: 'desc' }, take: 3,
    });
    let status: 'succeeded' | 'pending' | 'canceled' | 'none' = 'none';
    let planCode: string | undefined;
    for (const p of pend) {
      const event = await provider.verifyEvent({ type: 'unknown', providerPaymentId: p.providerPaymentId ?? '' }).catch(() => null);
      if (!event || event.tenantId !== c.tenantId) continue; // чужой платёж сюда не подставить
      if (event.type === 'payment.succeeded') {
        await applySucceeded(event, app.log);
        status = 'succeeded'; planCode = event.planCode;
        break;
      }
      if (event.type === 'payment.canceled') {
        await prisma.payment.updateMany({ where: { id: p.id, status: 'pending' }, data: { status: 'failed' } });
        if (status === 'none') status = 'canceled';
      } else status = 'pending';
    }
    return ok({ status, planCode });
  });

  // YooKassa webhook — verified against the provider API + idempotent (03_BILLING_STRATEGY)
  app.post('/billing/webhooks/yookassa', async (req) => {
    // «Система жима» бота @roma_baza_bot — тот же магазин ЮKassa, свои заказы (baza-shop.ts).
    // До проверки billingLive: у Setly оплата может быть ещё не включена, а у бота уже работать.
    const obj = (req.body as { object?: { id?: string; metadata?: Record<string, string> } } | undefined)?.object;
    if (obj?.metadata?.kind === 'baza_plan') {
      const { onBazaPaymentWebhook } = await import('./baza-shop.js');
      await onBazaPaymentWebhook(obj.id ?? ''); // статус перепроверяется в API ЮKassa
      return ok({ received: true });
    }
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
      if ((await applySucceeded(event, app.log)) === 'duplicate') return ok({ received: true, duplicate: true });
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
    const { paymentId, planCode, period } = (req.body ?? {}) as { paymentId?: string; planCode?: string; period?: string };
    const plan = planByCode(planCode);
    if (!plan) return fail('PLAN_NOT_FOUND', 'unknown plan');
    // only confirm a pending payment that belongs to THIS tenant
    const payment = await prisma.payment.findFirst({ where: { providerPaymentId: paymentId ?? '', tenantId: c.tenantId } });
    if (!payment) return fail('PAYMENT_NOT_FOUND', 'unknown payment');
    if (payment.status === 'succeeded') return ok({ ok: true, duplicate: true });
    await prisma.payment.update({ where: { id: payment.id }, data: { status: 'succeeded', paidAt: new Date() } });
    await activateSubscription(c.tenantId, plan.code, period === 'year' ? 'year' : 'month');
    return ok({ ok: true });
  });
}
