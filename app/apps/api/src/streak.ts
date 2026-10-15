import { prisma } from '@fit/db';
import { dailyStreak, daysWord, type DailyStreak } from '@fit/domain';
import { tgCall, onBotCallback, closeButtons, appUrl, type BotCallbackQuery } from './telegram-bot.js';
import { localDate, localHour } from './time.js';
import { pausesOf } from './pauses.js';
import { validTimeZone } from './program-schedule.js';
import { TZ } from './time.js';

/**
 * Серия активных дней (как в Duolingo, владелец 15.10.2026) на сервере: расчёт для
 * «Наград» и главной и вечернее «серия сгорит». Активный день — тренировка, отмеченная
 * привычка или самочувствие (domain/daily-streak.ts).
 */
const DAY = 86_400_000;

export async function clientDailyStreak(tenantId: string, clientId: string, pausesRaw: unknown, now = new Date(), tz = TZ): Promise<DailyStreak> {
  const since = new Date(now.getTime() - 400 * DAY);
  const [workouts, habitDays, checkins] = await Promise.all([
    prisma.workout.findMany({ where: { tenantId, clientId, status: 'completed', completedAt: { gte: since } }, select: { completedAt: true } }),
    prisma.clientHabitDay.findMany({ where: { tenantId, clientId, date: { gte: since.toISOString().slice(0, 10) } }, select: { date: true, done: true } }),
    prisma.dailyCheckIn.findMany({ where: { tenantId, clientId, date: { gte: since } }, select: { date: true } }),
  ]);
  return dailyStreak({
    active: [
      ...workouts.map((w) => localDate(w.completedAt!, tz)),
      ...habitDays.filter((h) => h.done.length > 0).map((h) => h.date),
      ...checkins.map((x) => x.date.toISOString().slice(0, 10)),
    ],
    today: localDate(now, tz),
    pauses: pausesOf(pausesRaw),
  });
}

/** Вечером, если серия от 3 дней, а сегодня ничего не отмечено. Один раз в день. */
const REMIND_HOUR = 20;
const MIN_STREAK = 3;

export async function runStreakReminders(now = new Date()) {
  // кандидаты — кто был активен вчера или позавчера: у остальных серии уже нет
  const since = new Date(now.getTime() - 2 * DAY);
  const recent = new Set<string>([
    ...(await prisma.workout.findMany({ where: { status: 'completed', completedAt: { gte: since } }, select: { clientId: true }, distinct: ['clientId'] })).map((x) => x.clientId),
    ...(await prisma.clientHabitDay.findMany({ where: { date: { gte: since.toISOString().slice(0, 10) }, NOT: { done: { isEmpty: true } } }, select: { clientId: true }, distinct: ['clientId'] })).map((x) => x.clientId),
    ...(await prisma.dailyCheckIn.findMany({ where: { date: { gte: since } }, select: { clientId: true }, distinct: ['clientId'] })).map((x) => x.clientId),
  ]);
  if (!recent.size) return { sent: 0 };
  const clients = await prisma.client.findMany({
    where: { id: { in: [...recent] }, status: 'active', streakReminders: true, user: { telegramUserId: { not: null } } },
    select: { id: true, tenantId: true, timeZone: true, pauses: true, streakReminderOn: true, user: { select: { telegramUserId: true } } },
  });
  let sent = 0;
  for (const cl of clients) {
    const tz = validTimeZone(cl.timeZone ?? TZ);
    if (localHour(now, tz) !== REMIND_HOUR) continue;
    const today = localDate(now, tz);
    if (cl.streakReminderOn === today) continue;
    const s = await clientDailyStreak(cl.tenantId, cl.id, cl.pauses, now, tz);
    if (s.todayDone || s.current < MIN_STREAK) continue;
    if ((await prisma.client.updateMany({ where: { id: cl.id, OR: [{ streakReminderOn: null }, { streakReminderOn: { not: today } }] }, data: { streakReminderOn: today } })).count === 0) continue;
    const text = [
      `🔥 Серия ${s.current} ${daysWord(s.current)} — сегодня ещё не отмечено.`,
      `Одно дело — и будет ${s.current + 1}: отметь самочувствие или привычку, это 10 секунд.`,
      s.freezes > 0 ? 'Пропустишь — сработает заморозка, но лучше её поберечь.' : 'Заморозок нет: без отметки серия сгорит в полночь.',
    ].join('\n');
    const res = (await tgCall('sendMessage', {
      chat_id: cl.user!.telegramUserId,
      text,
      reply_markup: {
        inline_keyboard: [
          [{ text: 'Отметить самочувствие', web_app: { url: appUrl('/me?checkin=1') } }],
          [{ text: 'Не напоминать о серии', callback_data: 'streak:off' }],
        ],
      },
    }).catch(() => null)) as { ok?: boolean } | null;
    if (res?.ok) sent += 1;
  }
  return { sent };
}

async function onStreakButton(q: BotCallbackQuery, payload: string): Promise<string> {
  if (payload !== 'off') return 'Кнопка устарела';
  const user = await prisma.user.findUnique({ where: { telegramUserId: String(q.from.id) }, select: { id: true } });
  if (!user) return 'Кнопка устарела';
  await prisma.client.updateMany({ where: { userId: user.id }, data: { streakReminders: false } });
  await closeButtons(q, 'Больше не напоминаю о серии. Сама серия остаётся — смотри огонёк на главной.');
  return 'Напоминания о серии выключены';
}

export function registerStreak() {
  onBotCallback('streak', onStreakButton);
}
