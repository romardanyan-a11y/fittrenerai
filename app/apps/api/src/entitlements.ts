import { prisma } from '@fit/db';
import { SELF_TENANT } from '@fit/shared';

/**
 * Plan entitlements + monthly usage counters (ADR-007, 03_BILLING_STRATEGY).
 * Enforce hard limits on the API; overages are blocked (no metering).
 */

/**
 * The single source of truth for "what subscription is in force".
 * Lazily expires subscriptions whose period has ended (no cron needed):
 * cancelAtPeriodEnd → 'canceled', otherwise → 'past_due'; entitlements drop to 'start'.
 */
export async function activeSubscription(tenantId: string) {
  const sub = await prisma.subscription.findFirst({ where: { tenantId, status: 'active' } });
  if (!sub) return null;
  if (sub.currentPeriodEnd && sub.currentPeriodEnd.getTime() < Date.now()) {
    await prisma.subscription.update({
      where: { id: sub.id },
      data: { status: sub.cancelAtPeriodEnd ? 'canceled' : 'past_due' },
    });
    return null;
  }
  return sub;
}

export async function planForTenant(tenantId: string) {
  const sub = await activeSubscription(tenantId);
  const code = sub?.planCode ?? 'start';
  const plan = await prisma.plan.findUnique({ where: { code }, include: { entitlements: true } });
  return { code, plan, sub };
}

/**
 * Бесплатные лимиты для «занимаюсь сам». Тариф «Старт» рассчитан на тренера (ИИ-генерация
 * там 0), а человеку без тренера программу иначе составить некому — без ИИ режим пустой.
 * Задано в коде, а не строкой в таблице тарифов, чтобы не трогать прод-БД; оплаченная
 * подписка (если появится) по-прежнему главнее.
 */
const SELF_LIMITS: Record<string, number> = {
  ai_workout_generation_monthly_limit: 10,
  ai_text_parse_monthly_limit: 60,
  // ИИ-тренер в чате — пара вопросов в день; решение владельца (сентябрь 2026)
  ai_coach_chat_monthly_limit: 100,
  max_clients: 1,
};

export async function entitlement(tenantId: string, key: string, fallback: number): Promise<number> {
  const { plan, sub } = await planForTenant(tenantId);
  if (!sub && key in SELF_LIMITS) {
    const tenant = await prisma.tenant.findUnique({ where: { id: tenantId }, select: { type: true } });
    if (tenant?.type === SELF_TENANT) return SELF_LIMITS[key]!;
  }
  const raw = plan?.entitlements.find((e) => e.key === key)?.value;
  const n = typeof raw === 'number' ? raw : Number(raw);
  return Number.isFinite(n) ? n : fallback;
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
  if (limit >= 0 && used + count > limit) return { allowed: false, used, limit };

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
