import type { FastifyInstance } from 'fastify';
import { prisma } from '@fit/db';
import { AvailabilitySchema, type Availability, type BookingDay, type BookingSlots, type MyBooking } from '@fit/shared';
import { ok, fail, ctx, ownClientId, type Ctx } from './http.js';
import { tgCall, onBotCallback, closeButtons, openAppKeyboard, appUrl, type BotCallbackQuery } from './telegram-bot.js';
import { addDays, dateWeekday, localDate, localInstant } from './time.js';
import { humanWhen } from './reminders.js';
import { NOT_SELF_PROGRAM } from './program-schedule.js';

/**
 * Самозапись клиента на свободное время тренера.
 *
 * Раньше запись шла перепиской: «а в четверг можно?» — «в четверг занято, в
 * пятницу в 19?» — три сообщения ради одной строки в расписании. Теперь тренер
 * один раз задаёт рабочие часы («Я» → «Самозапись»), а клиент видит свободные
 * окна на две недели и записывается тапом. Тренеру — сообщение с кнопкой
 * «Отменить», дальше обычная запись: напоминания, «Приду / Перенести».
 *
 * Свободное окно = рабочие часы минус записи тренера (любых клиентов) и не
 * раньше, чем за minNoticeHours. Два клиента на одно окно не попадут: запись
 * идёт под advisory-блокировкой на тренера с повторной проверкой.
 */

const HORIZON_DAYS = 14;
/** Сколько будущих самозаписей держать одному клиенту — чтобы никто не занял всю неделю. */
const MAX_OWN_BOOKINGS = 3;
/** Позже — отменить можно только через тренера: окно уже никто не займёт. */
const CANCEL_CUTOFF_H = 2;

export const DEFAULT_AVAILABILITY: Availability = {
  enabled: false,
  days: {
    '0': null,
    '1': { from: '09:00', to: '21:00' }, '2': { from: '09:00', to: '21:00' }, '3': { from: '09:00', to: '21:00' },
    '4': { from: '09:00', to: '21:00' }, '5': { from: '09:00', to: '21:00' },
    '6': null,
  },
  slotMinutes: 60,
  minNoticeHours: 12,
};

const p2 = (n: number) => String(n).padStart(2, '0');
const toMin = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

export function parseAvailability(raw: unknown): Availability {
  const r = AvailabilitySchema.safeParse(raw);
  return r.success ? r.data : DEFAULT_AVAILABILITY;
}

/** Свободные окна по дням: рабочие часы минус занятое, с учётом «не раньше чем за N часов». */
export function freeSlots(av: Availability, busy: Date[], now: Date, horizonDays = HORIZON_DAYS): BookingDay[] {
  const out: BookingDay[] = [];
  const earliest = now.getTime() + av.minNoticeHours * 3_600_000;
  const len = av.slotMinutes * 60_000;
  const today = localDate(now);
  for (let i = 0; i < horizonDays; i++) {
    const date = addDays(today, i);
    const win = av.days[String(dateWeekday(date)) as keyof Availability['days']];
    if (!win) continue;
    const slots: string[] = [];
    for (let m = toMin(win.from); m + av.slotMinutes <= toMin(win.to); m += av.slotMinutes) {
      const time = `${p2(Math.floor(m / 60))}:${p2(m % 60)}`;
      const at = localInstant(date, time).getTime();
      if (at < earliest) continue;
      if (busy.some((b) => at < b.getTime() + len && b.getTime() < at + len)) continue;
      slots.push(time);
    }
    if (slots.length) out.push({ date, slots });
  }
  return out;
}

/** Занятое время тренера: его записи (любых клиентов), кроме самостоятельных тренировок по программе. */
async function coachBusy(db: Pick<typeof prisma, 'workout'>, tenantId: string, coachId: string, now: Date, slotMinutes: number) {
  const rows = await db.workout.findMany({
    where: {
      tenantId, coachId, status: { in: ['planned', 'in_progress'] },
      scheduledAt: { gte: new Date(now.getTime() - slotMinutes * 60_000), lte: new Date(now.getTime() + (HORIZON_DAYS + 1) * 86_400_000) },
      ...NOT_SELF_PROGRAM,
    },
    select: { scheduledAt: true },
  });
  return rows.map((r) => r.scheduledAt!).filter(Boolean);
}

/** Клиентская карточка текущего пользователя и его тренер. */
async function myClient(c: Ctx) {
  const client = await prisma.client.findFirst({ where: { tenantId: c.tenantId, userId: c.userId }, include: { coach: { include: { user: true } } } });
  return client;
}

async function myBookings(tenantId: string, clientId: string, now: Date): Promise<MyBooking[]> {
  const rows = await prisma.workout.findMany({
    where: { tenantId, clientId, status: 'planned', scheduledAt: { gte: now }, ...NOT_SELF_PROGRAM },
    orderBy: { scheduledAt: 'asc' },
    take: 10,
  });
  return rows.map((w) => ({ id: w.id, scheduledAt: w.scheduledAt!.toISOString(), title: w.title ?? 'Тренировка', selfBooked: w.source === 'booking' }));
}

/** Тренер нажал «Отменить запись» под сообщением о новой записи. */
async function onCoachCancel(q: BotCallbackQuery, workoutId: string) {
  const w = await prisma.workout.findUnique({ where: { id: workoutId }, include: { client: { include: { user: true } } } });
  if (!w) { await closeButtons(q, 'Запись уже удалена.'); return 'Уже удалена'; }
  const user = await prisma.user.findUnique({ where: { telegramUserId: String(q.from.id) } });
  const member = user
    ? await prisma.tenantMembership.findFirst({ where: { tenantId: w.tenantId, userId: user.id, role: { in: ['owner', 'coach'] } } })
    : null;
  if (!member) return 'Эта кнопка не для вас';
  // удаляем только ещё не начатую: начатую тренировку кнопкой из старого сообщения не трогаем
  const del = await prisma.workout.deleteMany({ where: { id: w.id, status: 'planned' } });
  if (del.count === 0) { await closeButtons(q, 'Запись уже неактуальна.'); return 'Неактуально'; }
  await closeButtons(q, '❌ Запись отменена — клиенту сообщили.');
  const tg = w.client.user?.telegramUserId;
  if (tg && w.scheduledAt) {
    await tgCall('sendMessage', {
      chat_id: tg,
      text: `Тренер отменил запись (${humanWhen(w.scheduledAt, new Date())}). Выберите другое время — свободные окна в приложении.`,
      reply_markup: openAppKeyboard('📅 Записаться', '/'),
    }).catch(() => undefined);
  }
  return 'Запись отменена';
}

export function registerBooking(app: FastifyInstance) {
  onBotCallback('bk', onCoachCancel);
  const isCoach = (c: Ctx) => c.role === 'owner' || c.role === 'coach';

  async function ownCoachProfile(c: Ctx) {
    return (await prisma.coachProfile.findFirst({ where: { tenantId: c.tenantId, userId: c.userId } }))
      ?? prisma.coachProfile.findFirst({ where: { tenantId: c.tenantId }, orderBy: { createdAt: 'asc' } });
  }

  /* ---- тренер: рабочие часы ---- */
  app.get('/me/availability', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    if (!isCoach(c)) return fail('FORBIDDEN', 'только для тренера');
    const coach = await ownCoachProfile(c);
    return ok(parseAvailability(coach?.availability));
  });

  app.put('/me/availability', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    if (!isCoach(c)) return fail('FORBIDDEN', 'только для тренера');
    const r = AvailabilitySchema.safeParse(req.body ?? {});
    if (!r.success) return fail('BAD_REQUEST', 'Некорректные данные запроса');
    for (const w of Object.values(r.data.days)) {
      if (w && toMin(w.from) + r.data.slotMinutes > toMin(w.to)) return fail('BAD_HOURS', 'Конец рабочего дня раньше, чем помещается одна тренировка');
    }
    const coach = await ownCoachProfile(c);
    if (!coach) return fail('COACH_NOT_FOUND', 'coach profile missing');
    await prisma.coachProfile.update({ where: { id: coach.id }, data: { availability: r.data as object } });
    return ok(r.data);
  });

  /* ---- клиент: свободные окна и свои записи ---- */
  app.get('/me/booking-slots', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    const now = new Date();
    const empty = { enabled: false, coachName: null, slotMinutes: 60, days: [], mine: [] } satisfies BookingSlots;
    // своя карточка — из кэша, поэтому свои записи ищем сразу, вместе с тренером
    // (база далеко, каждый обмен ~150 мс; раньше это были три обмена по очереди)
    const ownId = await ownClientId(c);
    if (!ownId) return ok(empty);
    const [client, mine] = await Promise.all([myClient(c), myBookings(c.tenantId, ownId, now)]);
    if (!client) return ok(empty);
    const av = parseAvailability(client.coach.availability);
    const coachName = client.coach.user?.displayName ?? null;
    if (!av.enabled) return ok({ enabled: false, coachName, slotMinutes: av.slotMinutes, days: [], mine } satisfies BookingSlots);
    const busy = await coachBusy(prisma, c.tenantId, client.coachId, now, av.slotMinutes);
    return ok({ enabled: true, coachName, slotMinutes: av.slotMinutes, days: freeSlots(av, busy, now), mine } satisfies BookingSlots);
  });

  app.post('/me/bookings', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    const body = req.body as { date?: unknown; time?: unknown } | undefined;
    const date = typeof body?.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.date) ? body.date : null;
    const time = typeof body?.time === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(body.time) ? body.time : null;
    if (!date || !time) return fail('BAD_REQUEST', 'Некорректные данные запроса');
    const client = await myClient(c);
    if (!client) return fail('CLIENT_NOT_FOUND', 'нет клиентской карточки');
    const av = parseAvailability(client.coach.availability);
    if (!av.enabled) return fail('BOOKING_OFF', 'Тренер не открыл самозапись');
    const now = new Date();
    const own = await prisma.workout.count({ where: { tenantId: c.tenantId, clientId: client.id, status: 'planned', source: 'booking', scheduledAt: { gte: now } } });
    if (own >= MAX_OWN_BOOKINGS) return fail('TOO_MANY', `Можно держать до ${MAX_OWN_BOOKINGS} записей вперёд`);

    const at = localInstant(date, time);
    const created = await prisma.$transaction(async (tx) => {
      // два клиента жмут на одно окно одновременно — второй ждёт здесь и видит его занятым
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`booking:${client.coachId}`}))`;
      const busy = await coachBusy(tx, c.tenantId, client.coachId, now, av.slotMinutes);
      const free = freeSlots(av, busy, now).find((d) => d.date === date)?.slots.includes(time);
      if (!free) return null;
      return tx.workout.create({
        data: {
          tenantId: c.tenantId, clientId: client.id, coachId: client.coachId,
          title: 'Тренировка', status: 'planned', mode: 'inperson', scheduledAt: at, source: 'booking',
        },
      });
    });
    if (!created) return fail('SLOT_TAKEN', 'Это время уже заняли — выберите другое');

    const coachTg = client.coach.user?.telegramUserId;
    if (coachTg) {
      await tgCall('sendMessage', {
        chat_id: coachTg,
        text: `📅 Новая запись: ${client.fullName} — ${humanWhen(at, now)}.`,
        reply_markup: {
          inline_keyboard: [
            [{ text: '❌ Отменить запись', callback_data: `bk:${created.id}` }],
            [{ text: '📅 Открыть расписание', web_app: { url: appUrl('/schedule') } }],
          ],
        },
      }).catch(() => undefined);
    }
    return ok({ id: created.id, scheduledAt: at.toISOString(), title: created.title ?? 'Тренировка', selfBooked: true } satisfies MyBooking);
  });

  app.delete('/me/bookings/:id', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    const { id } = req.params as { id: string };
    const client = await myClient(c);
    if (!client) return fail('CLIENT_NOT_FOUND', 'нет клиентской карточки');
    const w = await prisma.workout.findFirst({ where: { id, tenantId: c.tenantId, clientId: client.id, status: 'planned', source: 'booking' } });
    if (!w?.scheduledAt) return fail('BOOKING_NOT_FOUND', 'запись не найдена');
    const now = new Date();
    if (w.scheduledAt.getTime() - now.getTime() < CANCEL_CUTOFF_H * 3_600_000) {
      return fail('TOO_LATE', `Меньше ${CANCEL_CUTOFF_H} часов до тренировки — напишите тренеру`);
    }
    const del = await prisma.workout.deleteMany({ where: { id: w.id, status: 'planned' } });
    if (del.count && client.coach.user?.telegramUserId) {
      await tgCall('sendMessage', {
        chat_id: client.coach.user.telegramUserId,
        text: `❌ Отмена записи: ${client.fullName} — ${humanWhen(w.scheduledAt, now)}. Окно снова свободно.`,
        reply_markup: openAppKeyboard('📅 Открыть расписание', '/schedule'),
      }).catch(() => undefined);
    }
    return ok({ ok: true });
  });
}
