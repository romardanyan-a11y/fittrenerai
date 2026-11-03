import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { prisma } from '@fit/db';
import { SELF_TENANT } from '@fit/shared';
import { ok, fail, ctx } from './http.js';
import { tgCall } from './telegram-bot.js';
import { forgetUserSessions } from './auth.js';
import { eraseMedia } from './media.js';

/**
 * «Удалить мои данные» (152-ФЗ, ст. 14 и 21; политика, раздел 7): человек сам удаляет аккаунт
 * и всё, что о нём хранится, — это же и отзыв согласия на сведения о здоровье. Сразу и целиком,
 * одной транзакцией: карточки клиента во всех кабинетах (и у бывших тренеров), свой кабинет у
 * занимающегося сам, тренировки, замеры, фото, питание, самочувствие, переписка, входы.
 * Файлы стираются сразу (адрес файла открывается без входа), история действий и входы на сайт —
 * вместе со всем (аудит 03.11.2026). Остаются только сведения о платежах — их хранить требует закон;
 * и резервные копии базы и файлов, пока не истекут 14 дней (deploy/timeweb/backup.sh).
 *
 * Тренер так себя не удаляет: в его кабинете — данные его клиентов, это решается через бота.
 */
export async function deletePersonalData(userId: string): Promise<{ clients: number; tenants: number; coachesNotified: string[] }> {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { id: true, displayName: true, telegramUserId: true, avatarFileId: true } });
  if (!user) return { clients: 0, tenants: 0, coachesNotified: [] };

  const memberships = await prisma.tenantMembership.findMany({ where: { userId }, include: { tenant: { select: { id: true, type: true } } } });
  // свой кабинет занимающегося сам — целиком; тренерских кабинетов здесь быть не может (проверено в ручке)
  const selfTenantIds = memberships.filter((m) => m.role === 'owner' && m.tenant.type === SELF_TENANT).map((m) => m.tenantId);
  const ownClients = await prisma.client.findMany({ where: { userId }, select: { id: true, tenantId: true, coachId: true, fullName: true } });
  const selfClients = selfTenantIds.length
    ? await prisma.client.findMany({ where: { tenantId: { in: selfTenantIds } }, select: { id: true } })
    : [];
  const clientIds = [...new Set([...ownClients.map((c) => c.id), ...selfClients.map((c) => c.id)])];

  // кому из тренеров сказать: клиент пропадёт из списка — без объяснения это выглядело бы сбоем
  const coachTargets = await prisma.coachProfile.findMany({
    where: { id: { in: ownClients.filter((c) => !selfTenantIds.includes(c.tenantId) && c.coachId).map((c) => c.coachId!) } },
    include: { user: { select: { telegramUserId: true } } },
  });

  const byClient = { clientId: { in: clientIds } };
  // какие файлы стереть — узнать можно только до транзакции: ссылки на них уйдут вместе со строками
  const fileRow = { telegramFileId: true } as const;
  const [photos, meals, setVideos, tenantVideos, clientAvatars] = await Promise.all([
    prisma.progressPhoto.findMany({ where: byClient, select: fileRow }),
    prisma.mealPhoto.findMany({ where: byClient, select: fileRow }),
    prisma.workoutSetMedia.findMany({ where: byClient, select: fileRow }),
    selfTenantIds.length ? prisma.exerciseVideo.findMany({ where: { tenantId: { in: selfTenantIds } }, select: fileRow }) : [],
    prisma.client.findMany({ where: { id: { in: clientIds } }, select: { avatarFileId: true } }),
  ]);
  const files = [
    ...[...photos, ...meals, ...setVideos, ...tenantVideos].map((r) => r.telegramFileId),
    ...clientAvatars.map((r) => r.avatarFileId),
    user.avatarFileId,
  ];

  await prisma.$transaction([
    // таблицы без внешнего ключа на клиента — иначе остались бы «сиротами»
    prisma.progressPhoto.deleteMany({ where: byClient }),
    prisma.clientProgram.deleteMany({ where: byClient }),
    prisma.workoutSetMedia.deleteMany({ where: byClient }),
    prisma.nutritionEntry.deleteMany({ where: byClient }),
    prisma.mealPhoto.deleteMany({ where: byClient }),
    prisma.mealComment.deleteMany({ where: byClient }),
    prisma.savedNutritionPlan.deleteMany({ where: byClient }),
    prisma.dailyCheckIn.deleteMany({ where: byClient }),
    prisma.parsedWorkoutInput.deleteMany({ where: byClient }),
    prisma.aiRequest.deleteMany({ where: { OR: [byClient, { userId }] } }),
    // карточки клиента — с ними уходят тренировки, замеры, отчёты, пакеты, привычки, переписка, залы
    prisma.client.deleteMany({ where: { id: { in: clientIds } } }),
    // свой кабинет: что привязано к нему без внешнего ключа — руками, остальное уйдёт с ним
    ...(selfTenantIds.length ? (() => {
      const byTenant = { tenantId: { in: selfTenantIds } };
      return [
        prisma.exerciseVideo.deleteMany({ where: byTenant }),
        prisma.workoutTemplate.deleteMany({ where: byTenant }),
        prisma.programTemplate.deleteMany({ where: byTenant }),
        prisma.usageCounter.deleteMany({ where: byTenant }),
        prisma.broadcastTemplate.deleteMany({ where: byTenant }),
        prisma.coachInviteCode.deleteMany({ where: byTenant }),
        prisma.coachRecipe.deleteMany({ where: byTenant }),
        prisma.session.deleteMany({ where: byTenant }),
        prisma.exerciseFavorite.deleteMany({ where: byTenant }),
      ];
    })() : []),
    // свой кабинет — с подпиской, расписанием и всем остальным
    prisma.tenant.deleteMany({ where: { id: { in: selfTenantIds } } }),
    prisma.session.deleteMany({ where: { userId } }),
    prisma.exerciseFavorite.deleteMany({ where: { userId } }),
    prisma.clientError.deleteMany({ where: { userId } }),
    // внешних ключей здесь нет: сами не уйдут
    prisma.productEvent.deleteMany({ where: { OR: [{ userId }, { tenantId: { in: selfTenantIds } }] } }),
    ...(user.telegramUserId ? [prisma.webLogin.deleteMany({ where: { telegramUserId: user.telegramUserId } })] : []),
    prisma.referral.deleteMany({ where: { OR: [{ invitedUserId: userId }, { referrerUserId: userId }] } }),
    // членства, профили и всё, что ссылается на человека каскадом, — вместе с ним
    prisma.user.delete({ where: { id: userId } }),
  ]);
  forgetUserSessions(userId);
  // вне транзакции: диск в неё не входит, а не удалось сейчас — подберёт суточная уборка
  await eraseMedia(files).catch(() => undefined);

  const notified: string[] = [];
  for (const coach of coachTargets) {
    const to = coach.user?.telegramUserId;
    const name = ownClients.find((c) => c.coachId === coach.id)?.fullName ?? user.displayName ?? 'Клиент';
    if (!to) continue;
    await tgCall('sendMessage', {
      chat_id: to,
      text: `${name} больше нет в Setly: аккаунт и данные удалены по просьбе клиента. Из списка клиентов карточка пропала.`,
    }).then(() => notified.push(coach.id)).catch(() => undefined);
  }
  return { clients: clientIds.length, tenants: selfTenantIds.length, coachesNotified: notified };
}

/** Куда приходят обращения к владельцу Setly — тот же чат, что и оповещения об ошибках. */
const OWNER_CHAT = process.env.ALERT_TELEGRAM_CHAT_ID || '';

export function registerAccount(app: FastifyInstance) {
  /**
   * Тренер просит удалить свой аккаунт: в его кабинете — данные клиентов, поэтому не кнопкой, а
   * запросом владельцу (ответ — в течение 10 рабочих дней, как в политике). Владельцу — в Telegram,
   * тренеру — подтверждение от бота.
   */
  app.post('/me/delete-request', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    const [user, tenant, clients] = await Promise.all([
      prisma.user.findUnique({ where: { id: c.userId }, select: { displayName: true, telegramUserId: true, telegramUsername: true } }),
      prisma.tenant.findUnique({ where: { id: c.tenantId }, select: { name: true } }),
      prisma.client.count({ where: { tenantId: c.tenantId } }),
    ]);
    const who = `${user?.displayName ?? 'Без имени'}${user?.telegramUsername ? ` (@${user.telegramUsername})` : ''}`;
    app.log.warn({ userId: c.userId, tenantId: c.tenantId, clients }, 'account deletion requested');
    if (OWNER_CHAT) {
      await tgCall('sendMessage', {
        chat_id: OWNER_CHAT,
        text: `Запрос на удаление аккаунта тренера\n${who}, кабинет «${tenant?.name ?? '—'}», клиентов: ${clients}\nuser ${c.userId} · tenant ${c.tenantId}\n\nОтветить в течение 10 рабочих дней (152-ФЗ).`,
      }).catch(() => undefined);
    }
    if (user?.telegramUserId) {
      await tgCall('sendMessage', {
        chat_id: user.telegramUserId,
        text: 'Запрос на удаление аккаунта принят. Ответим в течение 10 рабочих дней — перед удалением предупредите клиентов: их история в вашем кабинете удалится вместе с ним.',
      }).catch(() => undefined);
    }
    return ok({ requested: true });
  });

  app.post('/me/delete', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    const body = z.object({ confirm: z.string() }).safeParse(req.body ?? {});
    if (!body.success || body.data.confirm.trim().toLowerCase() !== 'удалить') return fail('BAD_REQUEST', 'Напишите «удалить», чтобы подтвердить');
    // тренер со своим кабинетом — нельзя одной кнопкой: там данные его клиентов
    const coachTenant = await prisma.tenantMembership.findFirst({
      where: { userId: c.userId, role: 'owner', tenant: { type: { not: SELF_TENANT } } },
    });
    if (coachTenant) return fail('COACH_ACCOUNT', 'Аккаунт тренера удаляется через бота: в кабинете — данные ваших клиентов');
    const res = await deletePersonalData(c.userId);
    app.log.info({ userId: c.userId, ...res }, 'personal data deleted on request');
    return ok({ deleted: true });
  });
}
