import { runBazaChain } from './baza-bot.js';
import { runUnfinishedWorkouts, registerUnfinishedWorkouts } from './unfinished-workouts.js';
import type { FastifyInstance } from 'fastify';
import { prisma } from '@fit/db';
import { birthdayInfo, pluralRu, yearsRu } from '@fit/domain';
import type { ProgramWeek } from '@fit/shared';
import { tgCall, onBotCallback, closeButtons, openAppKeyboard, appUrl, type BotCallbackQuery } from './telegram-bot.js';
import { ok } from './http.js';
import { runRenewalOffers } from './invoices.js';
import { runWeeklyRecaps } from './recaps.js';
import { runComebackNudges, runFirstWorkoutNudges, runFreshStartNudges } from './comeback.js';
import { runStreakReminders } from './streak.js';
import { runAdminDigest, runCoachOnboardingNudges } from './analytics.js';
import { NOT_SELF_PROGRAM, holdUntilFirstWorkout, resolveMissed, type MissedAction } from './program-schedule.js';
import { onWorkoutCompleted } from './features.js';
import { safeEqual } from './security.js';

/**
 * Уведомления бота по времени: напоминание клиенту за пару часов до тренировки,
 * вечером накануне («Приду / Перенести») и утренний план тренеру.
 *
 * Почему не таймер внутри процесса: на free-тарифе Render инстанс засыпает через
 * 15 минут без запросов, и любой setInterval умирает вместе с ним. Поэтому будим
 * снаружи: раз в час Cloudflare (cron воркера) дёргает POST /cron/tick. Старый путь
 * — GitHub Actions на POST /reminders/run с общим секретом REMINDERS_KEY — оставлен:
 * если секрет задан, он работает параллельно, дублей не будет (всё помечается).
 */

const KEY = process.env.REMINDERS_KEY?.trim() || null;

/** За сколько минут до старта напоминаем. Cron ходит раз в час, поэтому окно широкое. */
const LEAD_MINUTES = Number(process.env.REMINDERS_LEAD_MINUTES ?? 120);

import { runFoodReminders, clientsFoodAttention } from './nutrition.js';
import { runSubscriptionRenewals } from './billing.js';
import { TZ, localDate, localHour, localDayRange, localTime, localWeekday, addDays } from './time.js';
// обратная совместимость: эти помощники раньше жили здесь
export { localDate, localHour, localDayRange, localTime };


/** «сегодня в 19:00» / «завтра в 08:30» / «21 авг в 19:00» — как сказал бы человек. */
export function humanWhen(when: Date, now: Date, timeZone = TZ): string {
  const day = (d: Date) => d.toLocaleDateString('ru-RU', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
  const time = when.toLocaleTimeString('ru-RU', { timeZone, hour: '2-digit', minute: '2-digit' });
  const tomorrow = new Date(now.getTime() + 24 * 60 * 60 * 1000);
  if (day(when) === day(now)) return `сегодня в ${time}`;
  if (day(when) === day(tomorrow)) return `завтра в ${time}`;
  return `${when.toLocaleDateString('ru-RU', { timeZone, day: 'numeric', month: 'short' })} в ${time}`;
}

/**
 * Рассылает напоминания по сессиям, которые начнутся в ближайшие LEAD_MINUTES.
 * Уже прошедшие не трогаем: если cron не отработал несколько часов, напоминание
 * «о тренировке, которая была» — хуже, чем его отсутствие.
 */
export async function runReminders(now = new Date()) {
  const until = new Date(now.getTime() + LEAD_MINUTES * 60 * 1000);
  const due = await prisma.workout.findMany({
    where: {
      status: 'planned',
      reminderSentAt: null,
      scheduledAt: { gte: now, lte: until },
    },
    orderBy: { scheduledAt: 'asc' },
    take: 200,
    include: { client: { include: { user: true, coach: { select: { userId: true } } } } },
  });

  let sent = 0;
  let noTelegram = 0;
  for (const w of due) {
    const tgId = w.client?.user?.telegramUserId;
    if (!tgId) {
      // Отметку не ставим: клиент может подключить Telegram до начала тренировки,
      // и тогда следующий проход его подхватит. Из окна он выпадет сам.
      noTelegram += 1;
      continue;
    }
    const first = (w.client?.fullName ?? '').split(' ')[0];
    const title = w.title?.trim() || 'Тренировка';
    const text = [
      first ? `${first}, напоминаю: тренировка ${humanWhen(w.scheduledAt!, now)}.` : `Напоминаю: тренировка ${humanWhen(w.scheduledAt!, now)}.`,
      `«${title}»`,
      // занимается сам — «напишите тренеру» некому
      w.client?.coach.userId !== w.client?.userId ? 'Если планы поменялись — напишите тренеру.' : '',
    ].filter(Boolean).join('\n');

    const res = (await tgCall('sendMessage', { chat_id: tgId, text }).catch(() => null)) as { ok?: boolean; skipped?: boolean } | null;
    // skipped — бот не настроен (нет токена); ok: false — Telegram отверг (например,
    // клиент заблокировал бота). В обоих случаях помечать отправленным нечестно.
    if (res && res.ok) {
      await prisma.workout.update({ where: { id: w.id }, data: { reminderSentAt: new Date() } });
      sent += 1;
    }
  }
  return { total: due.length, sent, noTelegram };
}

/* ------------------------- Напоминание накануне ------------------------- */

/**
 * Окно вечера накануне (часы в APP_TIMEZONE): раньше — рано спрашивать про завтра,
 * позже — поздно беспокоить. Cron ходит раз в час, так что сообщение уходит один
 * раз где-то в этом окне.
 */
const DAY_BEFORE_FROM = Number(process.env.DAY_BEFORE_FROM_HOUR ?? 17);
const DAY_BEFORE_TO = Number(process.env.DAY_BEFORE_TO_HOUR ?? 22);

/**
 * Вечером накануне клиенту уходит «Завтра тренировка в 10:00 — придёте?» с двумя
 * кнопками. Ответ сразу получает тренер — ему не надо обзванивать клиентов,
 * а в расписании видно, кто подтвердил и кто просит перенести.
 */
export async function runDayBeforeReminders(now = new Date()) {
  const hour = localHour(now);
  if (hour < DAY_BEFORE_FROM || hour >= DAY_BEFORE_TO) return { skipped: 'hour' as const, sent: 0 };
  const tomorrow = localDate(new Date(now.getTime() + 24 * 60 * 60 * 1000));
  // ровно завтрашний день и только те, кому есть куда писать: иначе сегодняшние
  // записи и клиенты без Telegram съедали бы лимит выборки раньше нужных
  const candidates = await prisma.workout.findMany({
    where: {
      status: 'planned',
      dayBeforeSentAt: null,
      scheduledAt: localDayRange(tomorrow),
      client: { user: { telegramUserId: { not: null } } },
      // «Придёте?» — про встречу с тренером; сам по программе клиент никуда не приходит
      ...NOT_SELF_PROGRAM,
    },
    orderBy: { scheduledAt: 'asc' },
    take: 300,
    include: { client: { include: { user: true } } },
  });

  let sent = 0;
  for (const w of candidates) {
    if (!w.scheduledAt || localDate(w.scheduledAt) !== tomorrow) continue;
    const tgId = w.client?.user?.telegramUserId;
    if (!tgId) continue;
    const first = (w.client?.fullName ?? '').split(' ')[0];
    const title = w.title?.trim() || 'Тренировка';
    const text = [
      `${first ? `${first}, з` : 'З'}автра тренировка в ${localTime(w.scheduledAt)} — «${title}».`,
      'Придёте?',
    ].join('\n');
    const res = (await tgCall('sendMessage', {
      chat_id: tgId,
      text,
      reply_markup: {
        // время записи зашито в кнопку: если тренер её перенесёт, ответ на старое
        // сообщение не приклеится к новому времени (см. onReminderAnswer)
        inline_keyboard: [[
          { text: '✅ Приду', callback_data: `rc:${w.id}:${slotKey(w.scheduledAt)}` },
          { text: '🔁 Перенести', callback_data: `rr:${w.id}:${slotKey(w.scheduledAt)}` },
        ]],
      },
    }).catch(() => null)) as { ok?: boolean } | null;
    if (res?.ok) {
      await prisma.workout.update({ where: { id: w.id }, data: { dayBeforeSentAt: new Date() } });
      sent += 1;
    }
  }
  return { sent };
}

/** Телеграм тренера, который ведёт тренировку (для уведомлений об ответах клиента). */
async function coachTelegramId(coachProfileId: string): Promise<string | null> {
  const coach = await prisma.coachProfile.findUnique({ where: { id: coachProfileId }, include: { user: true } });
  return coach?.user?.telegramUserId ?? null;
}

/** Метка времени записи для кнопки: минуты от эпохи в base36 — коротко (≤64 байт data). */
const slotKey = (d: Date) => Math.floor(d.getTime() / 60000).toString(36);

/** Ответ клиента на напоминание накануне: rc — «Приду», rr — «Перенести». */
async function onReminderAnswer(q: BotCallbackQuery, payload: string, response: 'confirmed' | 'reschedule') {
  const [workoutId = '', slot] = payload.split(':');
  const w = await prisma.workout.findUnique({
    where: { id: workoutId },
    include: { client: { include: { user: true } } },
  });
  if (!w || w.status !== 'planned' || !w.scheduledAt) {
    await closeButtons(q, 'Эта тренировка уже неактуальна.');
    return 'Тренировка уже неактуальна';
  }
  // кнопку может нажать только сам клиент: сообщение могли переслать
  if (w.client.user?.telegramUserId !== String(q.from.id)) return 'Эта кнопка не для вас';
  // тренер успел перенести запись — это сообщение про старое время
  if (slot && slot !== slotKey(w.scheduledAt)) {
    await closeButtons(q, 'Время тренировки изменилось — напомним о новом.');
    return 'Время изменилось';
  }

  // Первый ответ — окончательный (кнопки после него исчезают). Условная запись,
  // а не «прочитал → записал»: двойной тап или повтор вебхука Telegram иначе
  // прислали бы тренеру два уведомления.
  const claimed = await prisma.workout.updateMany({
    where: { id: w.id, status: 'planned', scheduledAt: w.scheduledAt, clientResponse: null },
    data: { clientResponse: response, clientRespondedAt: new Date() },
  });
  if (claimed.count === 0) {
    await closeButtons(q, 'Ответ уже принят.');
    return 'Ответ уже принят';
  }
  const confirmed = response === 'confirmed';
  await closeButtons(q, confirmed ? '✅ Отлично, ждём вас!' : '🔁 Передали тренеру — он свяжется и предложит другое время.');

  const coachTg = await coachTelegramId(w.coachId);
  if (coachTg) {
    const when = humanWhen(w.scheduledAt, new Date());
    await tgCall('sendMessage', {
      chat_id: coachTg,
      text: confirmed
        ? `✅ ${w.client.fullName} придёт: ${when}.`
        : `🔁 ${w.client.fullName} просит перенести тренировку (${when}). Предложите другое время.`,
      reply_markup: openAppKeyboard('📅 Открыть расписание', '/schedule'),
    }).catch(() => undefined);
  }
  return confirmed ? 'Отлично, ждём!' : 'Передали тренеру';
}

/* ------------------------- Утренний план тренеру ------------------------- */

const MORNING_FROM = Number(process.env.MORNING_PLAN_FROM_HOUR ?? 7);
const MORNING_TO = Number(process.env.MORNING_PLAN_TO_HOUR ?? 12);

/** Рубежи «давно не был»: говорим утром, когда пропуск дорос до одного из них, а не каждый день. */
export const INACTIVE_MILESTONES = [14, 21, 30, 60];
const DAY_MS = 86_400_000;

export interface MorningDigest {
  /** «10:00 — Анна Соколова · Верх тела ✅» */
  trainings: string[];
  birthdays: { name: string; turns: number }[];
  /** пакеты, у которых за сутки осталось ≤1 занятия */
  packages: { name: string; left: number }[];
  /** клиенты, у которых сегодня рубеж без тренировок */
  inactive: { name: string; days: number; never: boolean }[];
  /** питание: пропал из дневника (в первый такой день) и недельные перекосы (по понедельникам) */
  food?: { name: string; text: string }[];
}

/**
 * Текст утренней сводки — то же, что на вкладке «Сегодня», коротко. null — сказать
 * нечего: тогда не пишем вовсе, пустое «доброе утро» каждый день учит не читать бота.
 */
export function buildMorningDigest(d: MorningDigest): string | null {
  if (!d.trainings.length && !d.birthdays.length && !d.packages.length && !d.inactive.length && !d.food?.length) return null;
  const lines: string[] = [];
  const n = d.trainings.length;
  lines.push(n ? `☀️ Доброе утро! Сегодня ${pluralRu(n, 'тренировка', 'тренировки', 'тренировок')}:` : '☀️ Доброе утро! Тренировок сегодня нет.');
  if (n) lines.push('', ...d.trainings);
  if (d.birthdays.length) lines.push('', ...d.birthdays.map((b) => `🎂 ${b.name} — сегодня день рождения, ${yearsRu(b.turns)}`));
  if (d.packages.length) {
    lines.push('', ...d.packages.map((p) => (p.left <= 0
      ? `🎟 ${p.name} — пакет закончился, пора продлить`
      : `🎟 ${p.name} — осталось ${pluralRu(p.left, 'занятие', 'занятия', 'занятий')}`)));
  }
  if (d.inactive.length) {
    lines.push('', ...d.inactive.map((x) => (x.never
      ? `⏳ ${x.name} — ${pluralRu(x.days, 'день', 'дня', 'дней')} в приложении и ни одной тренировки`
      : `⏳ ${x.name} — ${pluralRu(x.days, 'день', 'дня', 'дней')} без тренировок, стоит написать`)));
  }
  if (d.food?.length) lines.push('', ...d.food.slice(0, 4).map((f) => `🍽 ${f.name} — ${f.text}`));
  lines.push('', 'Хорошего дня 💪');
  return lines.join('\n');
}

/**
 * Утренняя сводка тренеру — вкладка «Сегодня» в Telegram: тренировки дня с отметками,
 * кто подтвердил, дни рождения, пакеты, у которых вчера осталось ≤1 занятия, и кто
 * пропал (на рубежах 14/21/30/60 дней — не каждый день, иначе это спам). Один раз в
 * день (CoachProfile.morningPlanSentOn), только тем, кто не выключил это во вкладке «Я».
 */
export async function runMorningPlans(now = new Date()) {
  const hour = localHour(now);
  if (hour < MORNING_FROM || hour >= MORNING_TO) return { skipped: 'hour' as const, sent: 0 };
  const today = localDate(now);
  const coaches = await prisma.coachProfile.findMany({
    where: { morningPlan: true, OR: [{ morningPlanSentOn: null }, { morningPlanSentOn: { not: today } }] },
    include: { user: true },
    take: 500,
  });

  let sent = 0;
  for (const coach of coaches) {
    const tgId = coach.user?.telegramUserId;
    if (!tgId) continue;
    const [around, clients, packages] = await Promise.all([
      prisma.workout.findMany({
        where: {
          tenantId: coach.tenantId,
          coachId: coach.id,
          status: 'planned',
          scheduledAt: localDayRange(today),
          ...NOT_SELF_PROGRAM,
        },
        orderBy: { scheduledAt: 'asc' },
        include: { client: { select: { fullName: true } } },
      }),
      // только свои клиенты: в студии у каждого тренера — свои поздравления и свои пропажи
      prisma.client.findMany({
        where: { tenantId: coach.tenantId, coachId: coach.id, status: 'active' },
        select: {
          fullName: true, birthDate: true, createdAt: true,
          workouts: { where: { status: 'completed' }, orderBy: { completedAt: 'desc' }, take: 1, select: { completedAt: true } },
        },
      }),
      // пакет изменился за сутки (списали занятие или закончился) — это новость; просто «мало
      // осталось» каждое утро — нет
      prisma.clientPackage.findMany({
        where: {
          tenantId: coach.tenantId, status: { in: ['active', 'exhausted'] },
          // абонементы на срок — без счёта занятий: о них напоминает продление по дате
          endsAt: null,
          updatedAt: { gte: new Date(now.getTime() - DAY_MS) },
          client: { coachId: coach.id, status: 'active' },
        },
        select: { totalSessions: true, usedSessions: true, client: { select: { fullName: true } } },
      }),
    ]);
    const todays = around.filter((w) => w.scheduledAt && localDate(w.scheduledAt) === today);
    const digest: MorningDigest = {
      trainings: todays.map((w) => {
        const mark = w.clientResponse === 'confirmed' ? ' ✅' : w.clientResponse === 'reschedule' ? ' 🔁 просит перенести' : '';
        const title = w.title && w.title !== 'Тренировка' ? ` · ${w.title}` : '';
        return `${localTime(w.scheduledAt!)} — ${w.client.fullName}${title}${mark}`;
      }),
      // дни рождения клиентов — поздравить вовремя стоит ничего, а помнят это годами
      birthdays: clients.flatMap((cl) => {
        const info = cl.birthDate ? birthdayInfo(cl.birthDate.toISOString().slice(0, 10), today) : null;
        return info?.daysUntil === 0 ? [{ name: cl.fullName, turns: info.turns }] : [];
      }),
      packages: packages
        .map((p) => ({ name: p.client.fullName, left: p.totalSessions - p.usedSessions }))
        .filter((p) => p.left <= 1),
      inactive: clients.flatMap((cl) => {
        const last = cl.workouts[0]?.completedAt ?? null;
        const days = Math.round((Date.parse(today) - Date.parse(localDate(last ?? cl.createdAt))) / DAY_MS);
        return INACTIVE_MILESTONES.includes(days) ? [{ name: cl.fullName, days, never: !last }] : [];
      }),
    };
    // питание — без ежедневного повтора: «пропал» в первый день (3 дня без записей),
    // перекосы за неделю — по понедельникам
    const monday = localWeekday(now) === 1;
    digest.food = (await clientsFoodAttention(coach.tenantId, coach.id, now).catch(() => []))
      .flatMap((a) => (a.flag === 'silent' && a.daysSinceLast === 3 ? [{ name: a.clientName, text: 'три дня не записывает еду' }]
        : monday && a.flag === 'lowProtein' ? [{ name: a.clientName, text: `белок за неделю — ${a.proteinPct}% нормы` }]
        : monday && a.flag === 'over' ? [{ name: a.clientName, text: `калории за неделю — ${a.kcalPct}% нормы` }]
        : monday && a.flag === 'under' ? [{ name: a.clientName, text: `ест мало: ${a.kcalPct}% нормы калорий` }]
        : []));
    const text = buildMorningDigest(digest);
    if (!text) {
      // сказать нечего — не пишем, но отметку ставим, чтобы не проверять каждый час
      await prisma.coachProfile.update({ where: { id: coach.id }, data: { morningPlanSentOn: today } });
      continue;
    }
    const res = (await tgCall('sendMessage', {
      chat_id: tgId,
      text,
      reply_markup: openAppKeyboard('☀️ Открыть «Сегодня»', '/today'),
    }).catch(() => null)) as { ok?: boolean } | null;
    if (res?.ok) {
      await prisma.coachProfile.update({ where: { id: coach.id }, data: { morningPlanSentOn: today } });
      sent += 1;
    }
  }
  return { sent };
}

/* ------------------- Утреннее «сегодня по программе» (самостоятельные) ------------------- */

const PROGRAM_DAY_FROM = Number(process.env.PROGRAM_DAY_FROM_HOUR ?? 7);
const PROGRAM_DAY_TO = Number(process.env.PROGRAM_DAY_TO_HOUR ?? 10);

/**
 * Клиенту, который занимается сам (mode=online, день программы назначен, а не
 * встреча с тренером — обратное NOT_SELF_PROGRAM), утром — день программы текстом
 * и кнопка «Начать». Использует ТО ЖЕ поле reminderSentAt, что и runReminders «за
 * 2 часа»: после успешной отправки утреннего сообщения отмечаем именно его, чтобы
 * дневное напоминание про эту же тренировку не пришло следом ещё раз.
 */
export async function runProgramTodayMessages(now = new Date()) {
  const hour = localHour(now);
  if (hour < PROGRAM_DAY_FROM || hour >= PROGRAM_DAY_TO) return { skipped: 'hour' as const, sent: 0 };
  const today = localDate(now);
  const due = await prisma.workout.findMany({
    where: {
      status: 'planned',
      mode: 'online',
      programWeek: { not: null },
      reminderSentAt: null,
      scheduledAt: localDayRange(today),
      client: { user: { telegramUserId: { not: null } } },
    },
    orderBy: { scheduledAt: 'asc' },
    take: 300,
    include: { client: { include: { user: true } } },
  });

  let sent = 0;
  for (const w of due) {
    // тот же двойной чек, что в runDayBeforeReminders: диапазон в запросе + точная
    // дата здесь, на случай пограничных значений вокруг полуночи в часовом поясе
    if (!w.scheduledAt || localDate(w.scheduledAt) !== today) continue;
    const tgId = w.client?.user?.telegramUserId;
    if (!tgId) continue;
    const prog = await prisma.clientProgram.findFirst({ where: { tenantId: w.tenantId, clientId: w.clientId } });
    const weeks = (prog?.plan ?? []) as ProgramWeek[];
    const day = w.programWeek && w.programDay ? weeks.find((x) => x.week === w.programWeek)?.days[w.programDay - 1] : null;
    const first = (w.client?.fullName ?? '').split(' ')[0];
    const title = w.title?.trim() || 'Тренировка';
    const exLines = (day?.exercises ?? []).map((e) => `${e.name} — ${e.sets}×${e.reps}${e.weightKg ? ` · ${e.weightKg} кг` : ''}`);
    const text = [
      `☀️ ${first ? `${first}, с` : 'С'}егодня в ${localTime(w.scheduledAt)} — тренировка по программе:`,
      `«${title}»`,
      ...(exLines.length ? ['', ...exLines] : []),
    ].join('\n');
    const res = (await tgCall('sendMessage', {
      chat_id: tgId,
      text,
      // не получается сегодня — перенести одним касанием, следующие сдвинутся (08.10.2026)
      reply_markup: {
        inline_keyboard: [
          [{ text: '▶️ Начать', web_app: { url: appUrl('/me') } }],
          [{ text: '📅 Перенести на завтра', callback_data: `mt:${w.id}` }],
        ],
      },
    }).catch(() => null)) as { ok?: boolean } | null;
    if (res?.ok) {
      // то же поле, что у «за 2 часа» — runReminders увидит reminderSentAt и не продублирует
      await prisma.workout.update({ where: { id: w.id }, data: { reminderSentAt: new Date() } });
      sent += 1;
    }
  }
  return { sent };
}

/**
 * Пропущенная вчера самостоятельная тренировка программы (владелец 08.10.2026): утром бот
 * спрашивает «как было?» — «Сделал», «Пропустить», «На сегодня» (следующие сдвигаются) или
 * другую дату в приложении. Человеку не нужно даже открывать приложение. Пока программа не
 * начата, вчерашняя — не пропуск: расписание встаёт с сегодня (holdUntilFirstWorkout), и
 * утреннее сообщение уже позовёт на первую тренировку. Окно — как у утреннего сообщения.
 */
export async function runMissedMessages(now = new Date()) {
  const hour = localHour(now);
  if (hour < PROGRAM_DAY_FROM || hour >= PROGRAM_DAY_TO) return { skipped: 'hour' as const, sent: 0 };
  const yesterday = addDays(localDate(now), -1);
  const rows = await prisma.workout.findMany({
    where: {
      status: 'planned', mode: 'online', programWeek: { not: null }, missedNoticeAt: null,
      scheduledAt: localDayRange(yesterday),
      client: { user: { telegramUserId: { not: null } } },
    },
    orderBy: { scheduledAt: 'asc' },
    take: 300,
    include: { client: { include: { user: true } } },
  });
  let sent = 0;
  let held = 0;
  const seen = new Set<string>();
  for (const w of rows) {
    if (!w.scheduledAt || localDate(w.scheduledAt) !== yesterday || seen.has(w.clientId)) continue;
    seen.add(w.clientId);
    if (await holdUntilFirstWorkout(w.tenantId, w.clientId, now)) { held += 1; continue; }
    const tgId = w.client?.user?.telegramUserId;
    if (!tgId) continue;
    // помечаем до отправки и условно: второй проход это сообщение уже не пошлёт
    const claimed = await prisma.workout.updateMany({ where: { id: w.id, missedNoticeAt: null }, data: { missedNoticeAt: now } });
    if (!claimed.count) continue;
    const first = (w.client?.fullName ?? '').split(' ')[0];
    const title = (w.title?.trim() || 'Тренировка').split(' · ')[0];
    await tgCall('sendMessage', {
      chat_id: tgId,
      text: `${first ? `${first}, в` : 'В'}чера тренировка «${title}» не отмечена. Как было?`,
      reply_markup: {
        inline_keyboard: [
          [{ text: '✅ Сделал', callback_data: `ms:${w.id}:d` }, { text: '⏭ Пропустить', callback_data: `ms:${w.id}:s` }],
          [{ text: `📅 Перенести на сегодня в ${localTime(w.scheduledAt)}`, callback_data: `ms:${w.id}:t` }],
          [{ text: '🗓 Другая дата', web_app: { url: appUrl('/me') } }],
        ],
      },
    }).then(() => { sent += 1; }).catch(() => undefined);
  }
  return { sent, held };
}

/**
 * Кнопки про пропущенную или сегодняшнюю тренировку: ms — «Сделал» (d), «Пропустить» (s),
 * «На сегодня» (t); mt — утреннее «Перенести на завтра». Нажать может только сам человек.
 */
export async function onMissedAnswer(q: BotCallbackQuery, payload: string, kind: 'ms' | 'mt') {
  const [workoutId = '', a = ''] = payload.split(':');
  const w = await prisma.workout.findUnique({ where: { id: workoutId }, include: { client: { include: { user: true } } } });
  if (!w || !w.scheduledAt) {
    await closeButtons(q, 'Эта тренировка уже неактуальна.');
    return 'Неактуально';
  }
  if (w.client.user?.telegramUserId !== String(q.from.id)) return 'Эта кнопка не для вас';
  if (w.status !== 'planned') {
    await closeButtons(q, 'Эта тренировка уже отмечена.');
    return 'Уже отмечена';
  }
  const today = localDate(new Date());
  const action: MissedAction = kind === 'mt' ? { action: 'move', date: addDays(today, 1) }
    : a === 'd' ? { action: 'done' } : a === 's' ? { action: 'skip' } : { action: 'move', date: today };
  const r = await resolveMissed(w.tenantId, w.id, action);
  if ('error' in r) {
    await closeButtons(q, 'Не получилось — откройте приложение.');
    return 'Не получилось';
  }
  if (action.action === 'done') await onWorkoutCompleted(w.tenantId, w.id).catch(() => null);
  const more = 'shifted' in r && r.shifted && r.shifted > 1 ? ', следующие тоже сдвинуты' : '';
  const time = localTime(w.scheduledAt);
  const text = action.action === 'done' ? '✅ Отмечено: сделана — засчитана в неделю и серию.'
    : action.action === 'skip' ? '⏭ Пропущена — дальше по плану.'
    : action.date === today ? `📅 Перенесена на сегодня в ${time}${more}.` : `📅 Перенесена на завтра в ${time}${more}.`;
  await closeButtons(q, text);
  return action.action === 'done' ? 'Отмечено' : action.action === 'skip' ? 'Пропущена' : 'Перенесена';
}

/**
 * Всё, что бот рассылает по времени, — одним проходом. Сбой одной части не валит
 * другие; текст ошибки уходит в лог, а наружу (ручка публичная) — только признак.
 */
async function runAllNotifications(now: Date, log?: (e: unknown) => void) {
  const safe = async <T>(fn: () => Promise<T>): Promise<T | { error: true }> => {
    try { return await fn(); } catch (e) { log?.(e); return { error: true }; }
  };
  return {
    // ДО beforeStart: если самостоятельная тренировка одновременно попадает и в
    // утреннее окно, и в окно «за 2 часа» (LEAD_MINUTES), это сообщение должно
    // пометить reminderSentAt первым — иначе runReminders успеет прислать общее
    // «напоминаю» раньше, и наше утреннее с программой дня уже не уйдёт.
    // раньше утреннего: не начатая программа здесь встаёт с сегодня, и утреннее сообщение
    // позовёт на её первую тренировку
    missed: await safe(() => runMissedMessages(now)),
    programToday: await safe(() => runProgramTodayMessages(now)),
    beforeStart: await safe(() => runReminders(now)),
    dayBefore: await safe(() => runDayBeforeReminders(now)),
    morningPlan: await safe(() => runMorningPlans(now)),
    // продление — днём, не будим клиента ночью и не пишем в 7 утра
    renewals: await safe(async (): Promise<{ offered: number; coachNotified: number } | { skipped: 'hour' }> => {
      const h = localHour(now);
      return h >= RENEWAL_FROM && h < RENEWAL_TO ? runRenewalOffers(now) : { skipped: 'hour' };
    }),
    weeklyRecap: await safe(() => runWeeklyRecaps(now)),
    comeback: await safe(() => runComebackNudges(now)),
    // тренировка начата и не завершена — спросить, а через сутки сохранить самим
    unfinished: await safe(() => runUnfinishedWorkouts(now)),
    // не начавшим — «первая тренировка ждёт» (до первой тренировки теряется больше всего людей)
    firstWorkout: await safe(() => runFirstWorkoutNudges(now)),
    // понедельник и 1-е число — «новый старт» тем, кто пропал на 15–60 дней
    freshStart: await safe(() => runFreshStartNudges(now)),
    // «серия сгорит» — вечером, если сегодня ничего не отмечено (как в Duolingo)
    streak: await safe(() => runStreakReminders(now)),
    // новые тренеры, застрявшие на шаге (роль, первый клиент, клиент не вошёл), — один раз на шаг
    coachOnboarding: await safe(() => runCoachOnboardingNudges(now)),
    // владельцу — сводка за вчера в 9 утра
    adminDigest: await safe(() => runAdminDigest(now)),
    food: await safe(() => runFoodReminders(now)),
    // автопродление тарифов — только когда подключена ЮKassa
    billing: await safe(() => runSubscriptionRenewals(now)),
  };
}

const RENEWAL_FROM = 10;
const RENEWAL_TO = 20;

/**
 * Один проход за раз. Проход — «прочитал → отправил → пометил», поэтому два
 * одновременных (cron Cloudflare в :07 и опоздавший GitHub Actions в :05)
 * отправили бы одно и то же дважды. Второй вызов ждёт первый и получает его итог.
 */
let inFlight: ReturnType<typeof runAllNotifications> | null = null;
export function runScheduledNotifications(now = new Date(), log?: (e: unknown) => void) {
  if (!inFlight) inFlight = runAllNotifications(now, log).finally(() => { inFlight = null; });
  return inFlight;
}

/**
 * Выключатель уведомлений бота по времени: NOTIFICATIONS_ENABLED=0 в окружении
 * сервера. По умолчанию включены — владелец попросил, чтобы они работали сразу.
 */
const ENABLED = !['0', 'false', 'off'].includes((process.env.NOTIFICATIONS_ENABLED ?? '').trim().toLowerCase());

/** Не чаще раза в 10 минут, сколько бы раз ни дёрнули ручку — лишние вызовы не трогают базу. */
const TICK_MIN_GAP_MS = 10 * 60 * 1000;
let lastTickAt = 0;

export function registerReminders(app: FastifyInstance) {
  onBotCallback('rc', (q, id) => onReminderAnswer(q, id, 'confirmed'));
  onBotCallback('rr', (q, id) => onReminderAnswer(q, id, 'reschedule'));
  onBotCallback('ms', (q, payload) => onMissedAnswer(q, payload, 'ms'));
  onBotCallback('mt', (q, payload) => onMissedAnswer(q, payload, 'mt'));
  registerUnfinishedWorkouts();

  app.post('/reminders/run', async (req, reply) => {
    // Секрет не задан → функции нет. Отвечаем 404, а не 401: наружу не видно,
    // что такая ручка вообще существует.
    if (!KEY) return reply.code(404).send({ error: 'not found' });
    const given = req.headers['x-reminders-key'];
    if (typeof given !== 'string' || !safeEqual(given, KEY)) return reply.code(404).send({ error: 'not found' });

    const result = await runScheduledNotifications(new Date(), (e) => app.log.error({ e }, 'notifications failed'));
    app.log.info({ reminders: result }, 'reminders run');
    return { ok: true, ...result.beforeStart, dayBefore: result.dayBefore, morningPlan: result.morningPlan, programToday: result.programToday };
  });

  /**
   * Будильник для уведомлений бота — его раз в час дёргает Cloudflare (cron в
   * wrangler.jsonc → scheduled() в worker.js). Без секрета: всё, что делает проход,
   * идемпотентно (каждое сообщение помечается отправленным) и привязано ко времени,
   * так что лишний вызов не рассылает ничего нового. А чтобы им нельзя было
   * нагружать базу, чаще раза в 10 минут проход просто не запускается.
   *
   * Почему не REMINDERS_KEY: общий секрет пришлось бы руками класть в два места
   * (Render и Cloudflare), и полгода функция стояла выключенной именно из-за этого.
   */
  app.post('/cron/tick', async (_req, reply) => {
    if (!ENABLED) return reply.code(404).send({ error: 'not found' });
    const now = Date.now();
    if (now - lastTickAt < TICK_MIN_GAP_MS) return ok({ skipped: 'too-soon' });
    lastTickAt = now;
    const result = await runScheduledNotifications(new Date(now), (e) => app.log.error({ e }, 'notifications failed'));
    // воронка «БАЗА» (baza-bot.ts): письма цепочки, чьё время пришло
    const baza = await runBazaChain(new Date(now)).catch((e: unknown) => { app.log.error({ e }, 'baza chain failed'); return null; });
    app.log.info({ tick: result, baza }, 'cron tick');
    return ok({ ...result, baza });
  });
}
