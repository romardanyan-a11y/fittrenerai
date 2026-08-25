import type { FastifyInstance } from 'fastify';
import { prisma } from '@fit/db';
import { tgCall } from './telegram-bot.js';

/**
 * Напоминания клиентам о запланированной тренировке.
 *
 * Почему не таймер внутри процесса: на free-тарифе Render инстанс засыпает через
 * 15 минут без запросов, и любой setInterval умирает вместе с ним. Поэтому будим
 * снаружи — GitHub Actions по расписанию дёргает этот эндпоинт (см.
 * .github/workflows/reminders.yml). Побочный плюс: инстанс не остывает.
 *
 * Эндпоинт защищён общим секретом REMINDERS_KEY. Пока он не задан, ручка вообще
 * не отвечает — то есть по умолчанию функция выключена и открыть её случайно нельзя.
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

    const res = (await tgCall('sendMessage', { chat_id: tgId, text })) as { ok?: boolean; skipped?: boolean };
    // skipped — бот не настроен (нет токена); ok: false — Telegram отверг (например,
    // клиент заблокировал бота). В обоих случаях помечать отправленным нечестно.
    if (res && res.ok) {
      await prisma.workout.update({ where: { id: w.id }, data: { reminderSentAt: new Date() } });
      sent += 1;
    }
  }
  return { total: due.length, sent, noTelegram };
}

export function registerReminders(app: FastifyInstance) {
  app.post('/reminders/run', async (req, reply) => {
    // Секрет не задан → функции нет. Отвечаем 404, а не 401: наружу не видно,
    // что такая ручка вообще существует.
    if (!KEY) return reply.code(404).send({ error: 'not found' });
    const given = req.headers['x-reminders-key'];
    if (typeof given !== 'string' || given !== KEY) return reply.code(404).send({ error: 'not found' });

    const result = await runReminders();
    app.log.info({ reminders: result }, 'reminders run');
    return { ok: true, ...result };
  });
}
