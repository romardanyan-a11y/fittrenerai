import type { FastifyInstance } from 'fastify';
import { prisma } from '@fit/db';
import { APP_NAME, SELF_TENANT } from '@fit/shared';
import { ok, fail, ctx } from './http.js';
import { issueToken, revokeUserTenantSessions } from './auth.js';
import { tgCall } from './telegram-bot.js';

/**
 * Смена тренера: открепиться (и заниматься самому) или перейти к другому по его
 * ссылке или коду. Раньше уйти от тренера было нельзя вовсе, а второе приглашение
 * добавляло второго тренера — и вход открывал случайного из них.
 *
 * История тренировок остаётся у прежнего тренера (это его рабочие записи), карточка у
 * него уходит в архив, доступ закрывается. С человеком переезжает анкета — рост, вес,
 * цель, уровень, оборудование: новому тренеру и режиму «сам» не нужно спрашивать заново.
 */

const PROFILE_FIELDS = [
  'sex', 'birthDate', 'heightCm', 'currentWeightKg', 'experienceLevel', 'primaryGoal',
  'environment', 'activityLevel', 'questionnaire', 'habitsConfig', 'timeZone',
] as const;

/** Перенести анкету в карточку: заполняем пустое, своё у новой карточки не трогаем. */
export async function carryProfile(toClientId: string, userId: string, exceptTenantId: string) {
  const [to, from] = await Promise.all([
    prisma.client.findUnique({ where: { id: toClientId } }),
    prisma.client.findFirst({ where: { userId, NOT: { tenantId: exceptTenantId } }, orderBy: { updatedAt: 'desc' } }),
  ]);
  if (!to || !from) return;
  const data: Record<string, unknown> = {};
  for (const k of PROFILE_FIELDS) {
    const cur = (to as Record<string, unknown>)[k];
    const val = (from as Record<string, unknown>)[k];
    if ((cur == null || cur === '') && val != null) data[k] = val;
  }
  if (Object.keys(data).length) await prisma.client.update({ where: { id: to.id }, data });
}

/**
 * Уйти от тренера: доступ закрыт, карточка в архиве, тренеру — сообщение.
 * Клиентские сессии в этом тенанте гасим сразу — иначе открытое приложение ещё
 * сутки ходило бы к прежнему тренеру.
 */
export async function leaveCoachTenant(userId: string, tenantId: string, reason: 'left' | 'switched') {
  const m = await prisma.tenantMembership.findFirst({ where: { userId, tenantId, role: 'client', status: 'active' } });
  if (!m) return false;
  await prisma.tenantMembership.update({ where: { id: m.id }, data: { status: 'left' } });
  const card = await prisma.client.findFirst({ where: { tenantId, userId } });
  if (card) await prisma.client.update({ where: { id: card.id }, data: { status: 'archived' } });
  await revokeUserTenantSessions(userId, tenantId);
  // тренеру — чтобы узнал сразу, а не по пропавшей из списка карточке
  const coaches = await prisma.tenantMembership.findMany({
    where: { tenantId, role: { in: ['owner', 'coach'] }, status: 'active' },
    include: { user: { select: { telegramUserId: true } } },
  });
  const name = card?.fullName ?? 'Клиент';
  const g = (m: string, f: string, any: string) => (card?.sex === 'male' ? m : card?.sex === 'female' ? f : any);
  for (const co of coaches) {
    if (!co.user.telegramUserId) continue;
    await tgCall('sendMessage', {
      chat_id: co.user.telegramUserId,
      text: reason === 'switched'
        ? `${name} ${g('перешёл', 'перешла', 'перешёл(а)')} к другому тренеру. История тренировок осталась у вас — карточка в архиве.`
        : `${name} ${g('отключился', 'отключилась', 'отключился(ась)')} от вас и теперь ${g('занимается сам', 'занимается сама', 'занимается самостоятельно')}. История тренировок осталась у вас — карточка в архиве.`,
    }).catch(() => undefined);
  }
  return true;
}

/**
 * Тренер убирает клиента у себя (владелец 08.10.2026: «нужно дать возможность удалить клиента
 * — отвязать от себя»). Карточка — в архив (история тренировок остаётся у тренера, место в
 * тарифе освобождается), будущие записи снимаются; если клиент в Setly — его доступ к тренеру
 * закрыт, а бот говорит ему, что можно заниматься самому.
 *
 * Членство — 'removed', а не 'left': по старой ссылке удалённый сам не возвращается (аудит
 * 03.11.2026). Перейдёт по ней — тренеру придёт вопрос, вернуть ли (telegram-bot.ts). Кто ушёл
 * сам ('left'), может вернуться по ссылке, как и раньше.
 */
export async function removeClientByCoach(tenantId: string, clientId: string, coachName: string): Promise<boolean> {
  const card = await prisma.client.findFirst({ where: { id: clientId, tenantId, status: 'active' } });
  if (!card) return false;
  await prisma.client.update({ where: { id: card.id }, data: { status: 'archived' } });
  await prisma.workout.deleteMany({ where: { tenantId, clientId, status: 'planned', scheduledAt: { gte: new Date() } } });
  if (!card.userId) return true;
  const m = await prisma.tenantMembership.findFirst({ where: { userId: card.userId, tenantId, role: 'client', status: 'active' } });
  if (m) await prisma.tenantMembership.update({ where: { id: m.id }, data: { status: 'removed' } });
  await revokeUserTenantSessions(card.userId, tenantId);
  const user = await prisma.user.findUnique({ where: { id: card.userId }, select: { telegramUserId: true } });
  if (user?.telegramUserId) {
    await tgCall('sendMessage', {
      chat_id: user.telegramUserId,
      text: `Работа с тренером ${coachName} в ${APP_NAME} завершена. Анкета и привычки сохранятся: откройте ${APP_NAME} и выберите «Занимаюсь сам» — ИИ составит программу, и можно продолжать.`,
    }).catch(() => undefined);
  }
  return true;
}

/**
 * Пришёл к новому тренеру по ссылке или коду: от прежних тренеров открепляем (вход не
 * должен открывать случайного из двух), анкету переносим в новую карточку.
 */
export async function afterAttach(userId: string, tenantId: string, clientId: string) {
  const others = await prisma.tenantMembership.findMany({
    where: { userId, role: 'client', status: 'active', NOT: { tenantId } }, select: { tenantId: true },
  });
  for (const o of others) await leaveCoachTenant(userId, o.tenantId, 'switched');
  await carryProfile(clientId, userId, tenantId);
}

/**
 * Нужно ли спросить человека перед привязкой к этому тренеру: он сейчас у другого тренера (уйдёт от
 * него) или у него есть анкета в другом кабинете (она будет передана). Один клик по чужой ссылке
 * раньше молча делал и то и другое. Новому человеку спрашивать незачем: терять и передавать нечего.
 */
export async function coachSwitchRisk(userId: string, tenantId: string): Promise<{ needed: boolean; leaving: string | null }> {
  const [current, otherCard] = await Promise.all([
    prisma.tenantMembership.findFirst({
      where: { userId, role: 'client', status: 'active', NOT: { tenantId } },
      select: { tenant: { select: { name: true } } },
    }),
    prisma.client.findFirst({ where: { userId, NOT: { tenantId } }, select: { id: true } }),
  ]);
  return { needed: Boolean(current || otherCard), leaving: current?.tenant.name ?? null };
}

/**
 * Клиенты тенанта без самого тренера: карточка «тренер как свой клиент» (для проверки
 * клиентских экранов на настоящих данных) не занимает место в лимите тарифа.
 */
export async function countRealClients(tenantId: string): Promise<number> {
  const staff = await prisma.tenantMembership.findMany({
    where: { tenantId, role: { in: ['owner', 'coach'] }, status: 'active' }, select: { userId: true },
  });
  return prisma.client.count({
    where: { tenantId, status: 'active', OR: [{ userId: null }, { userId: { notIn: staff.map((m) => m.userId) } }] },
  });
}

export function registerCoachLink(app: FastifyInstance) {
  /**
   * «Глазами клиента» — на себе, а не на демо-Анне (просьба владельца): у тренера
   * заводится своя клиентская карточка в своём же кабинете. Всё настоящее: программа,
   * тренировки, питание, сообщения бота приходят ему самому в Telegram — можно
   * проверить связку «тренер ↔ клиент» целиком. Повторный вызов отдаёт ту же карточку.
   */
  app.post('/me/self-client', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    if (c.role !== 'owner' && c.role !== 'coach') return fail('FORBIDDEN', 'только для тренера');
    const existing = await prisma.client.findFirst({ where: { tenantId: c.tenantId, userId: c.userId } });
    if (existing) {
      if (existing.status !== 'active') await prisma.client.update({ where: { id: existing.id }, data: { status: 'active' } });
      return ok({ id: existing.id, created: false });
    }
    const [user, coach] = await Promise.all([
      prisma.user.findUnique({ where: { id: c.userId } }),
      prisma.coachProfile.findFirst({ where: { tenantId: c.tenantId } }),
    ]);
    if (!coach) return fail('COACH_NOT_FOUND', 'coach profile missing');
    const client = await prisma.client.create({
      data: {
        tenantId: c.tenantId, coachId: coach.id, userId: c.userId, status: 'active',
        fullName: user?.displayName ?? 'Я', avatarFileId: user?.avatarFileId ?? null,
      },
    });
    return ok({ id: client.id, created: true });
  });


  // тренер убирает клиента у себя: карточка в архив, доступ клиента закрыт (removeClientByCoach)
  app.post('/clients/:id/remove', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    if (c.role !== 'owner' && c.role !== 'coach') return fail('FORBIDDEN', 'только для тренера');
    const { id } = req.params as { id: string };
    const me = await prisma.user.findUnique({ where: { id: c.userId }, select: { displayName: true } });
    if (!(await removeClientByCoach(c.tenantId, id, me?.displayName ?? 'Тренер'))) return fail('CLIENT_NOT_FOUND', 'клиент не найден');
    return ok({ removed: true });
  });

  // открепиться от тренера → «занимаюсь сам» (своё пространство найдётся или появится)
  app.post('/me/leave-coach', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    if (c.role !== 'client') return fail('FORBIDDEN', 'тренера нет — открепляться не от кого');
    const user = await prisma.user.findUnique({ where: { id: c.userId } });
    if (!user) return fail('AUTH_REQUIRED', 'login');
    if (!(await leaveCoachTenant(user.id, c.tenantId, 'left'))) return fail('NOT_ATTACHED', 'вы уже не у этого тренера');

    const membership = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('become-self'), hashtext(${user.id}))`;
      const existing = await tx.tenantMembership.findFirst({
        where: { userId: user.id, tenant: { type: SELF_TENANT } }, include: { tenant: true },
      });
      if (existing) {
        if (existing.status !== 'active') await tx.tenantMembership.update({ where: { id: existing.id }, data: { status: 'active' } });
        return existing;
      }
      const displayName = user.displayName ?? 'Спортсмен';
      const tenant = await tx.tenant.create({ data: { name: `${displayName} · Сам`, type: SELF_TENANT } });
      const m = await tx.tenantMembership.create({
        data: { tenantId: tenant.id, userId: user.id, role: 'owner', status: 'active' }, include: { tenant: true },
      });
      const coach = await tx.coachProfile.create({
        data: { tenantId: tenant.id, userId: user.id, morningPlan: false, renewalOffers: false },
      });
      await tx.client.create({
        data: { tenantId: tenant.id, coachId: coach.id, userId: user.id, fullName: displayName, status: 'active' },
      });
      return m;
    });
    const self = await prisma.client.findFirst({ where: { tenantId: membership.tenantId, userId: user.id } });
    if (self) await carryProfile(self.id, user.id, membership.tenantId);

    const token = await issueToken({ userId: user.id, tenantId: membership.tenantId, role: membership.role });
    return ok({
      user: { id: user.id, displayName: user.displayName ?? 'Спортсмен', telegramUserId: user.telegramUserId, avatarFileId: user.avatarFileId, telegramPhotoUrl: user.telegramPhotoUrl },
      tenant: { id: membership.tenant.id, name: membership.tenant.name, type: membership.tenant.type },
      role: membership.role, sessionToken: token,
    });
  });
}
