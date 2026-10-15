import { prisma } from '@fit/db';
import { SELF_TENANT, type ProgramWeek } from '@fit/shared';
import { tgCall, openAppKeyboard } from './telegram-bot.js';
import { localDate, localHour } from './time.js';
import { activePause, pausesOf } from './pauses.js';

/**
 * «Вернись»: бот зовёт на тренировку того, кто занимается сам и пропал.
 *
 * Тренированных клиентов зовёт тренер, а у занимающегося сам никого нет — и
 * перерыв в 4–5 дней чаще всего и становится концом тренировок: не решение
 * бросить, а просто выпала привычка. Одно доброе напоминание с конкретной
 * следующей тренировкой возвращает лучше, чем ничего.
 *
 * Бережно: вечером, не раньше 4 дней без тренировки, не больше двух раз за один
 * перерыв (на 4-й и 10–14-й день), ничего — если тренировка уже стоит в расписании
 * (про неё и так придёт напоминание). Выключается в «Я → Настройки».
 */

const FIRST_AFTER_DAYS = 4;
const SECOND_FROM_DAYS = 10;
const GIVE_UP_AFTER_DAYS = 14;
const HOUR_FROM = 18;
const HOUR_TO = 20;
const DAY = 86_400_000;

const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / DAY);

/** Следующий день программы после последнего сделанного — та же логика, что nextProgramDay во фронте. */
function nextDayTitle(plan: ProgramWeek[], last: { programWeek: number | null; programDay: number | null } | null): string | null {
  if (!plan.length) return null;
  if (!last?.programWeek || !last.programDay) return plan[0]?.days[0]?.title ?? null;
  const idx = plan.findIndex((w) => w.week === last.programWeek);
  const perWeek = plan[idx]?.days.length ?? plan[0]!.days.length;
  if (idx >= 0 && last.programDay < perWeek) return plan[idx]!.days[last.programDay]?.title ?? null;
  return plan[(idx + 1) % plan.length]?.days[0]?.title ?? null;
}

/**
 * Первая тренировка (15.10.2026). «Вернись» зовёт только тех, кто уже тренировался, а
 * больше всего людей фитнес-приложения теряют до первой тренировки: анкета пройдена,
 * программа составлена — и тишина. Здесь два доброго слова: через сутки после прихода и
 * на третий день, если первой тренировки так и нет. Отметка — в comebackNudgedAt: первое
 * ставит её, второе — если с первого прошло двое суток. Дальше не пишем.
 */
const FIRST_NUDGE_AFTER_H = 20;
const SECOND_NUDGE_AFTER_DAYS = 3;
const NEWCOMER_WINDOW_DAYS = 7;

export async function runFirstWorkoutNudges(now = new Date()) {
  const hour = localHour(now);
  if (hour < HOUR_FROM || hour >= HOUR_TO) return { skipped: 'hour' as const, sent: 0 };
  const candidates = await prisma.client.findMany({
    where: {
      status: 'active',
      tenant: { type: SELF_TENANT },
      coach: { comebackNudges: true },
      user: { telegramUserId: { not: null } },
      createdAt: { gte: new Date(now.getTime() - NEWCOMER_WINDOW_DAYS * DAY), lte: new Date(now.getTime() - FIRST_NUDGE_AFTER_H * 3_600_000) },
      workouts: { none: { status: { in: ['completed', 'in_progress'] } } },
    },
    include: { user: true },
    take: 500,
  });
  let sent = 0;
  for (const cl of candidates) {
    const tgId = cl.user?.telegramUserId;
    if (!tgId) continue;
    const nudged = cl.comebackNudgedAt;
    const ageDays = (now.getTime() - cl.createdAt.getTime()) / DAY;
    const first = !nudged;
    const second = !!nudged && ageDays >= SECOND_NUDGE_AFTER_DAYS && now.getTime() - nudged.getTime() >= 2 * DAY
      // второе уже было, если первое отправлено больше чем за двое суток до него — не повторяем
      && nudged.getTime() - cl.createdAt.getTime() < 2 * DAY;
    if (!first && !second) continue;
    // тренировка уже в расписании рядом — про неё напомнит обычное напоминание
    const planned = await prisma.workout.count({
      where: { clientId: cl.id, status: 'planned', scheduledAt: { gte: now, lt: new Date(now.getTime() + 2 * DAY) } },
    });
    if (planned > 0) continue;
    const claimed = await prisma.client.updateMany({ where: { id: cl.id, comebackNudgedAt: nudged ?? null }, data: { comebackNudgedAt: now } });
    if (claimed.count === 0) continue;

    const program = await prisma.clientProgram.findFirst({ where: { clientId: cl.id }, select: { plan: true, meta: true } });
    const plan = (program?.plan ?? []) as ProgramWeek[];
    const day1 = plan[0]?.days[0];
    const minutes = (program?.meta as { minutesPerSession?: number } | null)?.minutesPerSession ?? null;
    const name = cl.fullName.split(' ')[0];
    const what = day1 ? `«${day1.title}» · ${day1.exercises.length} упражнений${minutes ? ` · ~${minutes} мин` : ''}` : null;
    const text = first
      ? [
          `${name ? `${name}, т` : 'Т'}воя программа готова.`,
          what ? `Первая тренировка — ${what}. Веса уже подобраны, отдых считает таймер.` : 'Составь программу за минуту — и первая тренировка будет готова.',
          'Начнём?',
        ].join('\n')
      : [
          'Первая тренировка всё ещё ждёт 🙂',
          'Самое трудное — начать. Можно сделать половину: даже 20 минут уже считаются.',
          what ? `Ждёт: ${what}.` : '',
        ].filter(Boolean).join('\n');
    const res = (await tgCall('sendMessage', {
      chat_id: tgId, text, reply_markup: openAppKeyboard(program ? '▶️ Начать' : 'Составить программу', '/me'),
    }).catch(() => null)) as { ok?: boolean } | null;
    if (res?.ok) sent += 1;
  }
  return { sent };
}

export async function runComebackNudges(now = new Date()) {
  const hour = localHour(now);
  if (hour < HOUR_FROM || hour >= HOUR_TO) return { skipped: 'hour' as const, sent: 0 };
  const today = localDate(now);
  const recentLimit = new Date(now.getTime() - (GIVE_UP_AFTER_DAYS + 1) * DAY);

  const candidates = await prisma.client.findMany({
    where: {
      status: 'active',
      tenant: { type: SELF_TENANT },
      coach: { comebackNudges: true },
      user: { telegramUserId: { not: null } },
      // был хоть раз и пропал недавно: давно бросивших не дёргаем
      workouts: { some: { status: 'completed', completedAt: { gte: recentLimit } } },
    },
    include: { user: true },
    take: 500,
  });

  let sent = 0;
  for (const cl of candidates) {
    const tgId = cl.user?.telegramUserId;
    if (!tgId) continue;
    // на паузе (болеет, отпуск) — «вернись» не зовём
    if (activePause(pausesOf(cl.pauses), today)) continue;
    const last = await prisma.workout.findFirst({
      where: { clientId: cl.id, status: 'completed' },
      orderBy: { completedAt: 'desc' },
      select: { completedAt: true, programWeek: true, programDay: true },
    });
    if (!last?.completedAt) continue;
    const idle = daysBetween(localDate(last.completedAt), today);
    if (idle < FIRST_AFTER_DAYS || idle > GIVE_UP_AFTER_DAYS) continue;

    const nudged = cl.comebackNudgedAt;
    const first = !nudged || nudged < last.completedAt;
    const second = !first && idle >= SECOND_FROM_DAYS && now.getTime() - nudged!.getTime() >= 6 * DAY;
    if (!first && !second) continue;

    // тренировка уже в расписании на ближайшие два дня — про неё напомнит обычное напоминание
    const planned = await prisma.workout.count({
      where: { clientId: cl.id, status: 'planned', scheduledAt: { gte: now, lt: new Date(now.getTime() + 2 * DAY) } },
    });
    if (planned > 0) continue;

    // занимаем до отправки: параллельный проход (cron Cloudflare + GitHub) этого клиента не возьмёт
    const claimed = await prisma.client.updateMany({
      where: { id: cl.id, comebackNudgedAt: nudged ?? null },
      data: { comebackNudgedAt: now },
    });
    if (claimed.count === 0) continue;

    const program = await prisma.clientProgram.findFirst({ where: { clientId: cl.id }, select: { plan: true } });
    const nextTitle = nextDayTitle((program?.plan ?? []) as ProgramWeek[], last);
    const name = cl.fullName.split(' ')[0];
    const text = first
      ? [
          `💪 ${name ? `${name}, у` : 'У'}же ${idle} ${idle < 5 ? 'дня' : 'дней'} без тренировки — самое время вернуться.`,
          nextTitle ? `Следующая по программе: «${nextTitle}».` : 'Можно начать с короткой — 30 минут тоже считаются.',
        ].join('\n')
      : [
          `${name ? `${name}, д` : 'Д'}авно не виделись 🙂`,
          'Даже короткая тренировка на 20–30 минут сохраняет форму и возвращает привычку.',
          nextTitle ? `Ждёт: «${nextTitle}».` : '',
        ].filter(Boolean).join('\n');
    const res = (await tgCall('sendMessage', {
      chat_id: tgId, text, reply_markup: openAppKeyboard('▶️ Начать', '/me'),
    }).catch(() => null)) as { ok?: boolean } | null;
    if (res?.ok) sent += 1;
    // не дошло (бот заблокирован) — отметку не снимаем: иначе будем стучаться каждый час
  }
  return { sent };
}

/**
 * «Новый старт» (15.10.2026): «вернись» пишет до 14-го дня перерыва, дальше молчит. Но в
 * понедельник и 1-го числа людям легче начать заново — «эффект нового старта» (Dai, Milkman,
 * Riis 2014: в начале недели и месяца люди чаще берутся за цели и ходят в зал). Тем, кто
 * занимается сам и не тренировался 15–60 дней, — одно доброе сообщение вечером такого дня,
 * не чаще раза в 10 дней.
 */
const FRESH_FROM_DAYS = 15;
const FRESH_TO_DAYS = 60;

export async function runFreshStartNudges(now = new Date()) {
  const hour = localHour(now);
  if (hour < HOUR_FROM || hour >= HOUR_TO) return { skipped: 'hour' as const, sent: 0 };
  const today = localDate(now);
  const d = new Date(`${today}T12:00:00Z`);
  const month = d.getUTCDate() === 1;
  const monday = d.getUTCDay() === 1;
  if (!month && !monday) return { skipped: 'day' as const, sent: 0 };
  const candidates = await prisma.client.findMany({
    where: {
      status: 'active',
      tenant: { type: SELF_TENANT },
      coach: { comebackNudges: true },
      user: { telegramUserId: { not: null } },
      workouts: { some: { status: 'completed', completedAt: { gte: new Date(now.getTime() - FRESH_TO_DAYS * DAY), lte: new Date(now.getTime() - FRESH_FROM_DAYS * DAY) } } },
    },
    include: { user: true },
    take: 500,
  });
  let sent = 0;
  for (const cl of candidates) {
    const tgId = cl.user?.telegramUserId;
    if (!tgId) continue;
    if (activePause(pausesOf(cl.pauses), today)) continue;
    const last = await prisma.workout.findFirst({ where: { clientId: cl.id, status: 'completed' }, orderBy: { completedAt: 'desc' }, select: { completedAt: true, programWeek: true, programDay: true } });
    if (!last?.completedAt) continue;
    const idle = daysBetween(localDate(last.completedAt), today);
    if (idle < FRESH_FROM_DAYS || idle > FRESH_TO_DAYS) continue;
    const nudged = cl.comebackNudgedAt;
    if (nudged && now.getTime() - nudged.getTime() < 10 * DAY) continue;
    const claimed = await prisma.client.updateMany({ where: { id: cl.id, comebackNudgedAt: nudged ?? null }, data: { comebackNudgedAt: now } });
    if (claimed.count === 0) continue;
    const program = await prisma.clientProgram.findFirst({ where: { clientId: cl.id }, select: { plan: true } });
    const nextTitle = nextDayTitle((program?.plan ?? []) as ProgramWeek[], last);
    const name = cl.fullName.split(' ')[0];
    const text = [
      month ? `${name ? `${name}, н` : 'Н'}овый месяц — чистый лист.` : `${name ? `${name}, н` : 'Н'}овая неделя — хороший момент вернуться.`,
      'Начни с короткой: 20–30 минут тоже считаются, а веса подстроятся под перерыв.',
      nextTitle ? `Ждёт: «${nextTitle}».` : '',
    ].filter(Boolean).join('\n');
    const res = (await tgCall('sendMessage', { chat_id: tgId, text, reply_markup: openAppKeyboard('▶️ Начать', '/me') }).catch(() => null)) as { ok?: boolean } | null;
    if (res?.ok) sent += 1;
  }
  return { sent };
}
