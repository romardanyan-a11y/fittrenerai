import type { FastifyInstance } from 'fastify';
import { prisma } from '@fit/db';
import { ok, fail, ctx } from './http.js';
import { tgCall, botUsername, openAppKeyboard } from './telegram-bot.js';
import { track } from './analytics.js';
import { makeShortCode, readShortCode, readLegacyCode } from './deeplink-code.js';
import { SELF_TENANT, APP_NAME } from '@fit/shared';

/**
 * Реферальная петля: «Приведи тренера → месяц Pro + бейдж» (LAUNCH_PLAN, MVP+1).
 * Ссылка HMAC-подписана и проверяется на сервере (никогда не доверяем startapp, ADR-005).
 * Отличие от клиентского инвайта: приглашённый становится ВЛАДЕЛЬЦЕМ своего тенанта,
 * а реферер получает +1 месяц Pro. Награда — ровно один раз на приглашённого (unique).
 */

// Тот же секрет, что и у клиентских инвайтов — префикс `ref_` разводит домены кодов.
// выше — больше клиентов; подарок не понижает тариф (Pro 50 не сменится на Pro 25)
const PLAN_RANK: Record<string, number> = { start: 0, self_free: 0, self_pro: 1, pro10: 1, pro25: 2, pro: 3, pro50: 3, studio: 4 };
/** Подарок за приглашение — месяц Pro 25 (как пробный период). */
const REWARD_PLAN = 'pro25';

/** Реферальный код — короткий, чтобы Telegram донёс его до бота (см. deeplink-code.ts). */
export function makeReferralCode(userId: string): string {
  return makeShortCode('ref', userId);
}

/** Кто пригласил и его тренерский тенант — по новому короткому или старому длинному коду. */
export async function verifyReferralCode(code: string): Promise<{ tenantId: string; referrerUserId: string } | null> {
  const userId = readShortCode('ref', code);
  if (userId) {
    const m = await prisma.tenantMembership.findFirst({
      where: { userId, role: { in: ['owner', 'coach'] }, tenant: { type: { not: SELF_TENANT } } },
      orderBy: { createdAt: 'asc' },
      select: { tenantId: true },
    });
    return m ? { tenantId: m.tenantId, referrerUserId: userId } : null;
  }
  const legacy = readLegacyCode('ref', code);
  return legacy ? { tenantId: legacy[0], referrerUserId: legacy[1] } : null;
}

/**
 * Начислить награду рефереру: +N месяцев плана `planCode` (по умолчанию Pro).
 * Никогда не понижает тариф: если есть активная подписка с будущим окончанием —
 * продлеваем от текущей даты окончания и сохраняем более высокий тариф. Иначе —
 * даём свежий месяц плана награды.
 */
async function grantRewardMonths(tenantId: string, planCode = REWARD_PLAN, months = 1): Promise<void> {
  const now = new Date();
  // пробный период тоже продлеваем: месяц в подарок — поверх 14 дней, а не вместо
  const sub = await prisma.subscription.findFirst({ where: { tenantId, status: { in: ['active', 'trialing'] } }, orderBy: { currentPeriodEnd: 'desc' } });
  if (sub?.currentPeriodEnd && sub.currentPeriodEnd.getTime() > now.getTime()) {
    const end = new Date(sub.currentPeriodEnd);
    end.setMonth(end.getMonth() + months);
    const keepPlan = (PLAN_RANK[sub.planCode] ?? 0) >= (PLAN_RANK[planCode] ?? 0) ? sub.planCode : planCode;
    await prisma.subscription.update({
      where: { id: sub.id },
      data: { currentPeriodEnd: end, planCode: keepPlan, ...(sub.status === 'trialing' ? { status: 'active', provider: 'referral' } : {}) },
    });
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
  const ref = await verifyReferralCode(code);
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
        rewardPlanCode: REWARD_PLAN,
        rewardMonths: 1,
        rewardGrantedAt: new Date(),
      },
    });
  } catch {
    return false; // уже приглашён этим/другим тренером — награда не дублируется
  }

  // месяц Pro — обоим: и пригласившему, и новому тренеру (так и обещано в «Пригласить тренера»)
  await grantRewardMonths(ref.tenantId, REWARD_PLAN, 1);
  await grantRewardMonths(invitedTenantId, REWARD_PLAN, 1);

  // уведомляем реферера (best-effort, не влияет на успех)
  const referrer = await prisma.user.findUnique({ where: { id: ref.referrerUserId } });
  if (referrer?.telegramUserId) {
    await tgCall('sendMessage', {
      chat_id: referrer.telegramUserId,
      text: `🎉 По вашей ссылке зарегистрировался новый тренер — вам начислен месяц Pro! Спасибо, что развиваете ${APP_NAME} 💪`,
    }).catch(() => undefined);
  }
  return true;
}

/* ----------------------- «Позови друга» у занимающегося сам ----------------------- */

/**
 * «Позови друга» (23.10.2026): занимающийся сам делится ссылкой fr_…; друг, который сам начал
 * заниматься и провёл первую тренировку с отмеченными подходами, — месяц Setly Pro обоим.
 * Награда — за тренировку, а не за вход: так её не накрутить вторыми аккаунтами. Как у тренеров:
 * одна привязка на приглашённого (unique invitedUserId), награда ровно один раз.
 */
const FRIEND_REWARD_PLAN = 'self_pro';
const FRIEND_REWARD_MONTHS = 1;

export function makeFriendCode(userId: string): string {
  return makeShortCode('fr', userId);
}

const selfTenantOf = (userId: string) => prisma.tenantMembership.findFirst({
  where: { userId, role: 'owner', status: 'active', tenant: { type: SELF_TENANT } },
  select: { tenantId: true },
});

/**
 * Новый человек пришёл по ссылке друга: запоминаем, кто позвал (награда — после первой
 * тренировки). Позвавший должен заниматься сам — у клиента тренера Setly Pro не бывает,
 * его ссылка только подписывает источник «от друга».
 */
export async function noteFriendInvite(code: string, invitedUserId: string): Promise<boolean> {
  const referrerUserId = readShortCode('fr', code);
  if (!referrerUserId || referrerUserId === invitedUserId) return false;
  const [referrer, already] = await Promise.all([
    selfTenantOf(referrerUserId),
    prisma.referral.findUnique({ where: { invitedUserId }, select: { id: true } }),
  ]);
  if (!referrer || already) return false;
  try {
    await prisma.referral.create({
      data: {
        referrerTenantId: referrer.tenantId, referrerUserId, invitedUserId,
        status: 'pending', rewardPlanCode: FRIEND_REWARD_PLAN, rewardMonths: FRIEND_REWARD_MONTHS,
      },
    });
  } catch {
    return false; // уже кем-то приглашён — вторую привязку не заводим
  }
  track('friend_joined', { userId: invitedUserId, props: { by: referrerUserId } });
  return true;
}

/**
 * Первая тренировка того, кого позвал друг: месяц Setly Pro обоим и сообщение каждому.
 * Зовётся после каждой завершённой тренировки — без ожидающей привязки ничего не делает.
 */
export async function rewardFriendOnWorkout(invitedUserId: string): Promise<boolean> {
  const ref = await prisma.referral.findFirst({ where: { invitedUserId, status: 'pending', rewardPlanCode: FRIEND_REWARD_PLAN } });
  if (!ref) return false;
  const invited = await selfTenantOf(invitedUserId);
  if (!invited) return false; // пришёл по ссылке друга, но стал клиентом тренера — Pro ему не нужен
  // условно: две тренировки подряд не дадут две награды
  const claimed = await prisma.referral.updateMany({
    where: { id: ref.id, status: 'pending' },
    data: { status: 'rewarded', invitedTenantId: invited.tenantId, rewardGrantedAt: new Date() },
  });
  if (claimed.count === 0) return false;
  await grantRewardMonths(ref.referrerTenantId, FRIEND_REWARD_PLAN, FRIEND_REWARD_MONTHS);
  await grantRewardMonths(invited.tenantId, FRIEND_REWARD_PLAN, FRIEND_REWARD_MONTHS);
  track('friend_rewarded', { userId: ref.referrerUserId, props: { friend: invitedUserId } });

  const [referrer, friend] = await Promise.all([
    prisma.user.findUnique({ where: { id: ref.referrerUserId }, select: { telegramUserId: true, displayName: true } }),
    prisma.user.findUnique({ where: { id: invitedUserId }, select: { telegramUserId: true, displayName: true } }),
  ]);
  if (referrer?.telegramUserId) {
    await tgCall('sendMessage', {
      chat_id: referrer.telegramUserId,
      text: `${friend?.displayName ?? 'Друг'} провёл первую тренировку в ${APP_NAME} по твоей ссылке — тебе месяц Setly Pro. Вдвоём бросают реже 💪`,
      reply_markup: openAppKeyboard('Setly Pro', '/me/profile?billing=1'),
    }).catch(() => undefined);
  }
  if (friend?.telegramUserId) {
    await tgCall('sendMessage', {
      chat_id: friend.telegramUserId,
      text: `Первая тренировка есть! Тебя позвал ${referrer?.displayName ?? 'друг'} — вам обоим месяц Setly Pro: разбор недели, ИИ-тренер и еда по фото.`,
      reply_markup: openAppKeyboard('Setly Pro', '/me/profile?billing=1'),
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
    // «Пригласи тренера» — программа для тренеров, а счётчики считаются по тенанту:
    // клиенту отдались бы приглашения и заработанные месяцы его тренера
    if (c.role === 'client') return fail('FORBIDDEN', 'только для тренера');
    const code = makeReferralCode(c.userId);
    const [count, agg] = await Promise.all([
      prisma.referral.count({ where: { referrerTenantId: c.tenantId } }),
      prisma.referral.aggregate({ where: { referrerTenantId: c.tenantId }, _sum: { rewardMonths: true } }),
    ]);
    return ok({
      code,
      deeplink: `https://t.me/${botUsername()}?start=${code}`,
      miniAppLink: `https://t.me/${botUsername()}?startapp=${code}`,
      referredCount: count,
      monthsEarned: agg._sum.rewardMonths ?? 0,
      badge: badgeFor(count),
    });
  });

  // ссылка «Позови друга» — тем, кто занимается сам (и клиентам тренера: у них она лишь
  // подписывает источник «от друга»); сколько друзей уже пришло и сколько месяцев заработано
  app.get('/me/friend-link', async (req) => {
    const c = await ctx(req);
    if (!c) return fail('AUTH_REQUIRED', 'login');
    const code = makeFriendCode(c.userId);
    const [joined, rewarded] = await Promise.all([
      prisma.referral.count({ where: { referrerUserId: c.userId, rewardPlanCode: FRIEND_REWARD_PLAN } }),
      prisma.referral.count({ where: { referrerUserId: c.userId, rewardPlanCode: FRIEND_REWARD_PLAN, status: 'rewarded' } }),
    ]);
    return ok({ code, url: `https://t.me/${botUsername()}?startapp=${code}`, joined, rewarded });
  });
}
