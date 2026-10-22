import { prisma } from '@fit/db';
import { SELF_TENANT } from '@fit/shared';
import { PLAN_LIMITS, TRIAL_DAYS, TRIAL_PLAN, SELF_TRIAL_PLAN, planByCode } from '@fit/shared/data';

/**
 * Plan entitlements + monthly usage counters (ADR-007, 03_BILLING_STRATEGY).
 * Enforce hard limits on the API; overages are blocked (no metering).
 */

/** Онлайн-оплата подключена (ЮKassa): только тогда лимиты, которые подталкивают платить, включаются. */
export const billingLive = Boolean(process.env.YOOKASSA_SHOP_ID && process.env.YOOKASSA_SECRET_KEY);

/**
 * The single source of truth for "what subscription is in force".
 * Lazily expires subscriptions whose period has ended (no cron needed):
 * cancelAtPeriodEnd → 'canceled', otherwise → 'past_due'; entitlements drop to the free plan.
 * trialing — 14 дней Pro новому тренеру.
 */
export async function activeSubscription(tenantId: string) {
  const sub = await prisma.subscription.findFirst({ where: { tenantId, status: { in: ['active', 'trialing'] } }, orderBy: { currentPeriodEnd: 'desc' } });
  if (!sub) return null;
  if (sub.currentPeriodEnd && sub.currentPeriodEnd.getTime() < Date.now()) {
    await prisma.subscription.update({
      where: { id: sub.id },
      data: { status: sub.status === 'trialing' ? 'canceled' : sub.cancelAtPeriodEnd ? 'canceled' : 'past_due' },
    });
    return null;
  }
  return sub;
}

/**
 * Тариф в силе (решение владельца 07.10.2026, тарифы — shared/data/plans.ts):
 * - оплаченный или пробный — его код;
 * - иначе бесплатный: у тренера «start» (до 3 клиентов), у занимающегося сам «self_free»;
 * - пока онлайн-оплата не подключена (grace) — всё открыто, как платный: ограничивать
 *   людей, которым некуда заплатить, — нельзя.
 */
export async function planForTenant(tenantId: string) {
  const [current, tenant] = await Promise.all([
    activeSubscription(tenantId),
    prisma.tenant.findUnique({ where: { id: tenantId }, select: { type: true } }),
  ]);
  const self = tenant?.type === SELF_TENANT;
  let sub = current;
  // оплату подключили — тот, у кого подписки ещё не было (в том числе пришедший до запуска
  // оплаты), сначала получает свои 14 дней Pro: тренер — Pro 25, занимающийся сам — Setly Pro
  if (!sub && billingLive && (await startTrialIfNew(tenantId))) sub = await activeSubscription(tenantId);
  const audience: 'coach' | 'self' = self ? 'self' : 'coach';
  const grace = !sub && !billingLive;
  const code = sub?.planCode ?? (self ? 'self_free' : 'start');
  const limitsCode = sub ? sub.planCode : grace ? (self ? 'self_pro' : 'pro50') : code;
  const limits = PLAN_LIMITS[limitsCode] ?? PLAN_LIMITS[self ? 'self_free' : 'start']!;
  return { code, sub, audience, grace, limits, plan: planByCode(code) ?? null };
}

export async function entitlement(tenantId: string, key: string, fallback: number): Promise<number> {
  const { limits } = await planForTenant(tenantId);
  const v = (limits as Record<string, number>)[key];
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

/**
 * Новому — 14 дней Pro (как у конкурентов): тренеру Pro 25, занимающемуся сам — Setly Pro.
 * Один раз на кабинет и только когда оплата подключена: пока всё открыто, пробные дни сгорали
 * бы впустую. Вернёт true, если завёл.
 */
export async function startTrialIfNew(tenantId: string): Promise<boolean> {
  if (!billingLive) return false;
  const [had, tenant] = await Promise.all([
    prisma.subscription.count({ where: { tenantId } }),
    prisma.tenant.findUnique({ where: { id: tenantId }, select: { type: true } }),
  ]);
  if (had || !tenant) return false;
  const now = new Date();
  await prisma.subscription.create({
    data: {
      tenantId, planCode: tenant.type === SELF_TENANT ? SELF_TRIAL_PLAN : TRIAL_PLAN, status: 'trialing', provider: 'trial',
      currentPeriodStart: now, currentPeriodEnd: new Date(now.getTime() + TRIAL_DAYS * 86_400_000),
    },
  });
  return true;
}

function monthWindow(now = new Date()) {
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
  return { start, end };
}

/**
 * Atomically check a monthly metric against its entitlement and, if under limit,
 * increment the counter. Returns whether the action is allowed.
 * limitKey defaults: -1 / null entitlement value → unlimited.
 * `count` — increment by more than 1 in one call (e.g. a month-program generation
 * counts as 4 workout generations, WORKPLAN Ф2.2 п.5) — atomic in one upsert,
 * instead of racing 4 separate check+increment calls against the same counter.
 */
export async function checkAndCountUsage(
  tenantId: string,
  metric: string,
  limitKey: string,
  now = new Date(),
  count = 1,
): Promise<{ allowed: boolean; used: number; limit: number }> {
  return countWithLimit(tenantId, metric, await entitlement(tenantId, limitKey, -1), now, count);
}

/**
 * То же, но лимит — число, а не строка тарифа. Для лимитов «на человека», а не на
 * тренера: распознавание еды ведёт каждый клиент сам, и 50 клиентов тренера не должны
 * делить на всех один месячный запас (метрика с id клиента внутри).
 */
export async function countWithLimit(
  tenantId: string,
  metric: string,
  limit: number,
  now = new Date(),
  count = 1,
): Promise<{ allowed: boolean; used: number; limit: number }> {
  const { start, end } = monthWindow(now);

  const existing = await prisma.usageCounter.findUnique({
    where: { tenantId_periodStart_metric: { tenantId, periodStart: start, metric } },
  });
  const used = existing?.value ?? 0;

  // limit < 0 => unlimited
  if (limit >= 0 && used + count > limit) {
    // упёрся в лимит — главный сигнал «готов платить»: в статистику владельца. Прямо в таблицу,
    // а не через analytics.track: тот тянет бота, а бот — сюда (круг импортов)
    void prisma.productEvent.create({ data: { name: 'limit_hit', tenantId, props: { metric: metric.split(':')[0]!, limit, used } } }).catch(() => undefined);
    return { allowed: false, used, limit };
  }

  await prisma.usageCounter.upsert({
    where: { tenantId_periodStart_metric: { tenantId, periodStart: start, metric } },
    update: { value: { increment: count } },
    create: { tenantId, periodStart: start, periodEnd: end, metric, value: count },
  });
  return { allowed: true, used: used + count, limit };
}

/** Вернуть списанное, если запрос к модели не удался: человек не должен платить лимитом за ошибку. */
export async function refundUsage(tenantId: string, metric: string, now = new Date(), count = 1) {
  const { start } = monthWindow(now);
  await prisma.usageCounter.updateMany({
    where: { tenantId, periodStart: start, metric, value: { gte: count } },
    data: { value: { decrement: count } },
  });
}

/** Сколько уже потрачено в этом месяце и какой лимит — для подписи «осталось N». */
export async function usageThisMonth(tenantId: string, metric: string, limitKey: string, now = new Date()) {
  const { start } = monthWindow(now);
  const [row, limit] = await Promise.all([
    prisma.usageCounter.findUnique({ where: { tenantId_periodStart_metric: { tenantId, periodStart: start, metric } } }),
    entitlement(tenantId, limitKey, -1),
  ]);
  return { used: row?.value ?? 0, limit };
}
