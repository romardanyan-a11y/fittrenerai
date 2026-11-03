import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { prisma } from '@fit/db';
import { APP_NAME } from '@fit/shared';
import { ok, fail } from './http.js';
import { tgCall, onBotCallback, onBotStart, closeButtons, botUsername } from './telegram-bot.js';
import { loginCodeChoices } from './security.js';

/**
 * Вход на сайт Setly (приложение на экране телефона, не внутри Telegram) — через бота,
 * без паролей. Владелец 05.10.2026: «PWA, но с заходом через телегу».
 *
 *   1. сайт: POST /auth/web/start → id (в ссылке на бота), секрет (знает только этот
 *      браузер) и код из 4 цифр; открывает t.me/<бот>?start=login_<id>;
 *   2. бот: «Вход на сайт Setly. Какой код на экране?» [4821] [7350] [1296] [Это не я];
 *   3. верный код → запись одобрена этим Telegram-аккаунтом; неверный → вход отменён;
 *   4. сайт опрашивает POST /auth/web/poll c id и секретом → один раз получает сессию —
 *      ту же, что дал бы вход из Telegram (тот же человек, те же клиенты и программы).
 *
 * id виден в чате с ботом, поэтому сессию по одному id не отдаём: нужен секрет браузера.
 * Код выбирают, а не просто видят (аудит 03.11.2026): иначе злоумышленник начинал вход у себя,
 * присылал ссылку человеку, тот жал «Войти», и сессию получал браузер злоумышленника.
 * Запись живёт 10 минут; сессия выдаётся один раз (status → used).
 */

const TTL_MS = 10 * 60_000;
const sha = (s: string) => crypto.createHash('sha256').update(s).digest('hex');

/** «iPhone · Safari» — по User-Agent, чтобы в сообщении бота было видно, откуда входят. */
export function deviceOf(ua: string | undefined): string | null {
  if (!ua) return null;
  const os = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android'
    : /Mac OS X|Macintosh/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : null;
  const browser = /YaBrowser/.test(ua) ? 'Яндекс Браузер' : /Edg\//.test(ua) ? 'Edge' : /OPR\/|Opera/.test(ua) ? 'Opera'
    : /Firefox|FxiOS/.test(ua) ? 'Firefox' : /CriOS|Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : null;
  return [os, browser].filter(Boolean).join(' · ') || null;
}

export type TelegramSession = (opts: { tgId: string; displayName: string }) => Promise<unknown>;

export function registerWebLogin(app: FastifyInstance, telegramSession: TelegramSession) {
  // начать вход: не чаще 10 раз в минуту с адреса — записи дешёвые, но не бесплатные
  app.post('/auth/web/start', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req) => {
    const id = crypto.randomBytes(12).toString('base64url');
    const secret = crypto.randomBytes(24).toString('base64url');
    const code = String(crypto.randomInt(1000, 10000));
    const expiresAt = new Date(Date.now() + TTL_MS);
    await prisma.webLogin.create({
      data: { id, secretHash: sha(secret), code, device: deviceOf(req.headers['user-agent']), expiresAt },
    });
    // заодно чистим протухшие — таблица не растёт
    void prisma.webLogin.deleteMany({ where: { expiresAt: { lt: new Date(Date.now() - TTL_MS) } } }).catch(() => undefined);
    const bot = botUsername();
    return ok({ id, secret, code, bot, url: `https://t.me/${bot}?start=login_${id}`, expiresAt: expiresAt.toISOString() });
  });

  // опрос раз в 2 секунды, пока человек в Telegram: ~30 в минуту
  app.post('/auth/web/poll', { config: { rateLimit: { max: 90, timeWindow: '1 minute' } } }, async (req) => {
    const body = z.object({ id: z.string().min(8).max(64), secret: z.string().min(16).max(128) }).safeParse(req.body);
    if (!body.success) return fail('BAD_REQUEST', 'id + secret');
    const row = await prisma.webLogin.findUnique({ where: { id: body.data.id } });
    // чужой секрет — как будто записи нет: не подсказываем, что id угадан
    if (!row || row.secretHash !== sha(body.data.secret)) return fail('NOT_FOUND', 'нет такого входа');
    if (row.status === 'denied') return ok({ status: 'denied' as const });
    if (row.status === 'used') return ok({ status: 'used' as const });
    if (row.expiresAt.getTime() < Date.now() && row.status !== 'approved') return ok({ status: 'expired' as const });
    if (row.status !== 'approved' || !row.telegramUserId) return ok({ status: 'pending' as const });
    // сессию — ровно один раз, даже если два опроса пришли одновременно
    const took = await prisma.webLogin.updateMany({ where: { id: row.id, status: 'approved' }, data: { status: 'used' } });
    if (took.count !== 1) return ok({ status: 'used' as const });
    const session = await telegramSession({ tgId: row.telegramUserId, displayName: row.displayName || 'Тренер' });
    return ok({ status: 'ok' as const, session });
  });

  // бот: t.me/<бот>?start=login_<id> → сообщение с кодом и кнопками
  onBotStart('login', async ({ chatId, param }) => {
    const row = await prisma.webLogin.findUnique({ where: { id: param } });
    if (!row || row.status !== 'pending' || row.expiresAt.getTime() < Date.now()) {
      await tgCall('sendMessage', {
        chat_id: chatId,
        text: `Ссылка для входа на сайт ${APP_NAME} устарела. Нажмите «Войти через Telegram» на сайте ещё раз.`,
      }).catch(() => undefined);
      return;
    }
    await tgCall('sendMessage', {
      chat_id: chatId,
      text: [
        `Вход на сайт ${APP_NAME}`,
        '',
        row.device ? `Устройство: ${row.device}` : null,
        'Какой код показан на экране сайта? Нажмите его. Неверный код отменит вход.',
        '',
        'Если вы сейчас не входите или ссылку прислал кто-то другой — нажмите «Это не я», и никто не войдёт.',
      ].filter((x) => x !== null).join('\n'),
      reply_markup: {
        inline_keyboard: [
          loginCodeChoices(row.code).map((c) => ({ text: c, callback_data: `wl:${row.id}:${c}` })),
          [{ text: 'Это не я', callback_data: `wl:${row.id}:no` }],
        ],
      },
    }).catch(() => undefined);
  });

  onBotCallback('wl', async (q, payload) => {
    const [id, answer] = payload.split(':');
    if (!id || !answer) return 'Кнопка устарела';
    const where = { id, status: 'pending', expiresAt: { gt: new Date() } };
    const row = await prisma.webLogin.findFirst({ where, select: { code: true } });
    // «Это не я» или неверный код: вход закрыт насовсем, вторую попытку угадать не даём
    if (!row || answer !== row.code) {
      const r = await prisma.webLogin.updateMany({ where, data: { status: 'denied' } });
      const said = answer === 'no' ? 'Вход отменён: на сайт никто не вошёл.' : 'Код не совпал, вход отменён: на сайт никто не вошёл. Если входили вы, начните на сайте заново.';
      await closeButtons(q, r.count ? said : 'Ссылка уже не действует.');
      return r.count ? 'Вход отменён' : 'Ссылка уже не действует';
    }
    const name = q.from.first_name?.trim() || 'Тренер';
    const r = await prisma.webLogin.updateMany({ where, data: { status: 'approved', telegramUserId: String(q.from.id), displayName: name } });
    if (!r.count) {
      await closeButtons(q, 'Ссылка уже не действует — начните вход на сайте заново.');
      return 'Ссылка устарела';
    }
    await closeButtons(q, 'Готово — вернитесь на сайт, вход уже выполнен.');
    return 'Вход подтверждён';
  });
}
