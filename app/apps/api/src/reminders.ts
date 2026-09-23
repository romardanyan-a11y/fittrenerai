import type { FastifyInstance } from 'fastify';
import { prisma } from '@fit/db';
import { tgCall, onBotCallback, closeButtons, openAppKeyboard, type BotCallbackQuery } from './telegram-bot.js';
import { ok } from './http.js';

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

/**
 * Часовой пояс для человеческой подписи времени. Тренер вводит время в своём
 * часовом поясе, в базе лежит абсолютный момент; чтобы написать клиенту «в 19:00»,
 * нужен пояс. Отдельного поля у тенанта нет, поэтому берём один на всё приложение.
 */
const TZ = process.env.APP_TIMEZONE?.trim() || 'Europe/Moscow';

/** Дата «YYYY-MM-DD» в часовом поясе приложения — «сегодня/завтра» считаем по ней. */
export function localDate(d: Date, timeZone = TZ): string {
  return d.toLocaleDateString('en-CA', { timeZone });
}
/** Час (0–23) в часовом поясе приложения. */
export function localHour(d: Date, timeZone = TZ): number {
  return Number(new Intl.DateTimeFormat('en-GB', { timeZone, hour: 'numeric', hourCycle: 'h23' }).format(d));
}
/** «10:00» в часовом поясе приложения. */
export function localTime(d: Date, timeZone = TZ): string {
  return d.toLocaleTimeString('ru-RU', { timeZone, hour: '2-digit', minute: '2-digit' });
}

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
    include: { client: { include: { user: true } } },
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
      'Если планы поменялись — напишите тренеру.',
    ].join('\n');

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
  const candidates = await prisma.workout.findMany({
    where: {
      status: 'planned',
      dayBeforeSentAt: null,
      scheduledAt: { gte: now, lte: new Date(now.getTime() + 48 * 60 * 60 * 1000) },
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
        inline_keyboard: [[
          { text: '✅ Приду', callback_data: `rc:${w.id}` },
          { text: '🔁 Перенести', callback_data: `rr:${w.id}` },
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

/** Ответ клиента на напоминание накануне: rc — «Приду», rr — «Перенести». */
async function onReminderAnswer(q: BotCallbackQuery, workoutId: string, response: 'confirmed' | 'reschedule') {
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

  await prisma.workout.update({
    where: { id: w.id },
    data: { clientResponse: response, clientRespondedAt: new Date() },
  });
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

/**
 * Утром тренер получает список сегодняшних тренировок с отметками, кто подтвердил.
 * Один раз в день (CoachProfile.morningPlanSentOn), только если тренировки есть,
 * и только тем, кто не выключил это во вкладке «Я».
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
    const around = await prisma.workout.findMany({
      where: {
        tenantId: coach.tenantId,
        coachId: coach.id,
        status: 'planned',
        scheduledAt: { gte: new Date(now.getTime() - 24 * 60 * 60 * 1000), lte: new Date(now.getTime() + 24 * 60 * 60 * 1000) },
      },
      orderBy: { scheduledAt: 'asc' },
      include: { client: { select: { fullName: true } } },
    });
    const todays = around.filter((w) => w.scheduledAt && localDate(w.scheduledAt) === today);
    if (todays.length === 0) {
      // тренировок нет — писать нечего, но отметку ставим, чтобы не проверять каждый час
      await prisma.coachProfile.update({ where: { id: coach.id }, data: { morningPlanSentOn: today } });
      continue;
    }
    const lines = todays.map((w) => {
      const mark = w.clientResponse === 'confirmed' ? ' ✅' : w.clientResponse === 'reschedule' ? ' 🔁 просит перенести' : '';
      const title = w.title && w.title !== 'Тренировка' ? ` · ${w.title}` : '';
      return `${localTime(w.scheduledAt!)} — ${w.client.fullName}${title}${mark}`;
    });
    const count = todays.length;
    const word = count % 10 === 1 && count % 100 !== 11 ? 'тренировка'
      : [2, 3, 4].includes(count % 10) && ![12, 13, 14].includes(count % 100) ? 'тренировки' : 'тренировок';
    const text = [`☀️ Доброе утро! Сегодня ${count} ${word}:`, '', ...lines, '', 'Хорошего дня 💪'].join('\n');
    const res = (await tgCall('sendMessage', {
      chat_id: tgId,
      text,
      reply_markup: openAppKeyboard('📅 Открыть расписание', '/schedule'),
    }).catch(() => null)) as { ok?: boolean } | null;
    if (res?.ok) {
      await prisma.coachProfile.update({ where: { id: coach.id }, data: { morningPlanSentOn: today } });
      sent += 1;
    }
  }
  return { sent };
}

/** Всё, что бот рассылает по времени, — одним проходом. Сбой одной части не валит другие. */
export async function runScheduledNotifications(now = new Date()) {
  const safe = async <T>(fn: () => Promise<T>) => {
    try { return await fn(); } catch (e) { return { error: e instanceof Error ? e.message : String(e) }; }
  };
  return {
    beforeStart: await safe(() => runReminders(now)),
    dayBefore: await safe(() => runDayBeforeReminders(now)),
    morningPlan: await safe(() => runMorningPlans(now)),
  };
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

  app.post('/reminders/run', async (req, reply) => {
    // Секрет не задан → функции нет. Отвечаем 404, а не 401: наружу не видно,
    // что такая ручка вообще существует.
    if (!KEY) return reply.code(404).send({ error: 'not found' });
    const given = req.headers['x-reminders-key'];
    if (typeof given !== 'string' || given !== KEY) return reply.code(404).send({ error: 'not found' });

    const result = await runScheduledNotifications();
    app.log.info({ reminders: result }, 'reminders run');
    return { ok: true, ...result.beforeStart, dayBefore: result.dayBefore, morningPlan: result.morningPlan };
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
    const result = await runScheduledNotifications(new Date(now));
    app.log.info({ tick: result }, 'cron tick');
    return ok(result);
  });
}
