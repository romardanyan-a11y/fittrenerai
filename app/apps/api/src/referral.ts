import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { prisma } from '@fit/db';
import { ok, fail, ctx } from './http.js';
import { tgCall } from './telegram-bot.js';

/**
 * Реферальная петля: «Приведи тренера → месяц Pro + бейдж» (LAUNCH_PLAN, MVP+1).
 * Ссылка HMAC-подписана и проверяется на сервере (никогда не доверяем startapp, ADR-005).
 * Отличие от клиентского инвайта: приглашённый становится ВЛАДЕЛЬЦЕМ своего тенанта,
 * а реферер получает +1 месяц Pro. Награда — ровно один раз на приглашённого (unique).
 */

const BOT_USERNAME = process.env.TELEGRAM_BOT_USERNAME ?? 'FitTrenerAIbot';
// Тот же секрет, что и у клиентских инвайтов — префикс `ref_` разводит домены кодов.
if (process.env.NODE_ENV === 'production' && !process.env.INVITE_SECRET) {
  throw new Error('INVITE_SECRET must be set in production');
}
const SECRET = process.env.INVITE_SECRET ?? 'dev-invite-secret';

const b64url = (b: Buffer) => b.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const PLAN_RANK: Record<string, number> = { start: 0, pro: 1, studio: 2 };

export function makeReferralCode(tenantId: string, userId: string): string {
  const payload = `${tenantId}:${userId}`;
  const sig = crypto.createHmac('sha256', SECRET).update(payload).digest();
  return `ref_${b64url(Buffer.from(payload))}.${b64url(sig).slice(0, 16)}`;
}

export function verifyReferralCode(code: string): { tenantId: string; referrerUserId: string } | null {
  if (!code.startsWith('ref_')) return null;
  const body = code.slice(4);
  const [dataB64, sig] = body.split('.');
  if (!dataB64 || !sig) return null;
  let payload: string;
  try {
    payload = Buffer.from(dataB64.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
  } catch {
    return null;
  }
  const expected = b64url(crypto.createHmac('sha256', SECRET).update(payload).digest()).slice(0, 16);
  if (expected !== sig) return null;
  const [tenantId, referrerUserId] = payload.split(':');
  if (!tenantId || !referrerUserId) return null;
  return { tenantId, referrerUserId };
}

/**
 * Начислить награду рефереру: +N месяцев плана `planCode` (по умолчанию Pro).
 * Никогда не понижает тариф: если есть активная подписка с будущим окончанием —
 * продлеваем от текущей даты окончания и сохраняем более высокий тариф. Иначе —
 * даём свежий месяц плана награды.
 */
async function grantRewardMonths(tenantId: string, planCode = 'pro', months = 1): Promise<void> {
  const now = new Date();
  const sub = await prisma.subscription.findFirst({ where: { tenantId, status: 'active' } });
  if (sub?.currentPeriodEnd && sub.currentPeriodEnd.getTime() > now.getTime()) {
    const end = new Date(sub.currentPeriodEnd);
    end.setMonth(end.getMonth() + months);
    const keepPlan = (PLAN_RANK[sub.planCode] ?? 0) >= (PLAN_RANK[planCode] ?? 0) ? sub.planCode : planCode;
    await prisma.subscription.update({ where: { id: sub.id }, data: { currentPeriodEnd: end, planCode: keepPlan } });
    return;
  }
  const end = new Date(now);
  end.setMonth(end.getMonth() + months);
  if (sub) {
    await prisma.subscription.update({
      where: { id: sub.id },
      data: { planCode, status: 'active', currentPeriodStart: now, currentPeriodEnd: end },
    });
  } else {
    await prisma.subscription.create({
      data: { tenantId, planCode, status: 'active', provider: 'referral', currentPeriodStart: now, currentPeriodEnd: end },
    });
  }
}

/**
 * Привязать нового тренера к рефереру и начислить награду. Идемпотентна и защищена
 * от гонок: `invitedUserId` уникален, награда начисляется РОВНО при создании строки.
 * Ничего не делает при само-реферале, неизвестном/битом коде или повторном приглашении.
 */
export async function attachCoachByReferral(
  code: string,
  invitedUserId: string,
  invitedTenantId: string,
): Promise<boolean> {
  const ref = verifyReferralCode(code);
  if (!ref) return false;
  if (ref.referrerUserId === invitedUserId) return false; // само-реферал
  if (ref.tenantId === invitedTenantId) return false;
  const referrerTenant = await prisma.tenant.findUnique({ where: { id: ref.tenantId } });
  if (!referrerTenant) return false;

  // exactly-once: конкурентные вызовы упрутся в unique(invitedUserId) → создатель один
  try {
    await prisma.referral.create({
      data: {
        referrerTenantId: ref.tenantId,
        referrerUserId: ref.referrerUserId,
        invitedUserId,
        invitedTenantId,
        status: 'rewarded',
        rewardPlanCode: 'pro',
        rewardMonths: 1,
        rewardGrantedAt: new Date(),
      },
    });
  } catch {
    return false; // уже приглашён этим/другим тренером — награда не дублируется
  }

  await grantRewardMonths(ref.tenantId, 'pro', 1);

  // уведомляем реферера (best-effort, не влияет на успех)
  const referrer = await prisma.user.findUnique({ where: { id: ref.referrerUserId } });
  if (referrer?.telegramUserId) {
    await tgCall('sendMessage', {
      chat_id: referrer.telegramUserId,
      text: '🎉 По вашей ссылке зарегистрировался новый тренер — вам начислен месяц Pro! Спасибо, что развиваете FitTrenerAI 💪',
    }).catch(() => undefined);
  }
  return true;
}

/** Бейдж-уровни за приглашённых тренеров (для геймификации). */
function badgeFor(count: number): string | null {
  if (count >= 10) return 'Легенда';
  if (count >= 5) return 'Амбассадор';
  if (count >= 1) return 'Наставник';
  return null;
}

export function registerReferral(app: FastifyInstance) {
  app.get('/referral', async (req) => {
    const c = await ctx(req);
    if (!c) return fail('AUTH_REQUIRED', 'login');
    const code = makeReferralCode(c.tenantId, c.userId);
    const [count, agg] = await Promise.all([
      prisma.referral.count({ where: { referrerTenantId: c.tenantId } }),
      prisma.referral.aggregate({ where: { referrerTenantId: c.tenantId }, _sum: { rewardMonths: true } }),
    ]);
    return ok({
      code,
      deeplink: `https://t.me/${BOT_USERNAME}?start=${code}`,
      miniAppLink: `https://t.me/${BOT_USERNAME}?startapp=${code}`,
      referredCount: count,
      monthsEarned: agg._sum.rewardMonths ?? 0,
      badge: badgeFor(count),
    });
  });
}
