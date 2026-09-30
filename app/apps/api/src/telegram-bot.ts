import crypto from 'node:crypto';
import { makeShortCode, readShortCode, readLegacyCode } from './deeplink-code.js';
import type { FastifyInstance } from 'fastify';
import { prisma } from '@fit/db';
import { ok, fail, ctx } from './http.js';
import { afterAttach } from './coach-link.js';
import { findOrCreateTelegramUser } from './auth.js';
import { APP_NAME } from '@fit/shared';

/**
 * Telegram bot channel (ADR-001): login/notifications/deeplinks only — no business logic.
 * Deep links are HMAC-signed and validated server-side (never trust startapp param, ADR-005).
 */

const BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN ?? '';
const BOT_USERNAME = process.env.TELEGRAM_BOT_USERNAME ?? 'FitTrenerAIbot';
// URL мини-аппа (тот же домен, что у кнопки меню) — для web_app-кнопки «Открыть».
// web_app-кнопка запускает приложение напрямую и НЕ зависит от Main Mini App (?startapp=).
export const APP_URL = process.env.APP_URL ?? 'https://fittrenerai1.romardanyan.workers.dev';

/** Адрес экрана приложения — для web_app-кнопок в сообщениях бота. */
export function appUrl(path = '/'): string {
  return `${APP_URL.replace(/\/$/, '')}${path}`;
}
/** Кнопка «открыть приложение» на нужном экране — для уведомлений бота. */
export function openAppKeyboard(text: string, path = '/') {
  return { inline_keyboard: [[{ text, web_app: { url: appUrl(path) } }]] };
}

/* ---- Кнопки под сообщениями бота («Приду», «Я оплатил», «Подтвердить оплату») ----
 *
 * Нажатие приходит в вебхук как callback_query с data вида «префикс:id». Модули
 * (напоминания, счета) регистрируют обработчик своего префикса — так бот не
 * знает про их логику, а они не лезут в разбор вебхука. Обработчик возвращает
 * короткий текст, который Telegram покажет всплывашкой над кнопкой.
 */
export interface BotCallbackQuery {
  id: string;
  from: { id: number; first_name?: string };
  data?: string;
  message?: { message_id: number; chat: { id: number }; text?: string };
}
type BotCallbackHandler = (q: BotCallbackQuery, payload: string) => Promise<string | void>;
const callbackHandlers = new Map<string, BotCallbackHandler>();
export function onBotCallback(prefix: string, handler: BotCallbackHandler) {
  callbackHandlers.set(prefix, handler);
}

/* ---- Фото в чат бота (еда в дневник питания) ----
 *
 * Как и с кнопками, бот не знает, что делать с фото: модуль питания регистрирует
 * обработчик. Вебхук отвечает Telegram сразу, а обработчик доделывает в фоне —
 * распознавание занимает секунды, и Telegram не должен ждать и слать повторно.
 */
export interface BotPhotoMessage {
  message_id: number;
  chat: { id: number };
  from: { id: number; first_name?: string };
  photo: Array<{ file_id: string; file_unique_id: string; width: number; height: number; file_size?: number }>;
  caption?: string;
}
type BotPhotoHandler = (m: BotPhotoMessage) => Promise<void>;
let photoHandler: BotPhotoHandler | null = null;
export function onBotPhoto(handler: BotPhotoHandler) {
  photoHandler = handler;
}

/** Скачать файл из Telegram по file_id (до 20 МБ — ограничение getFile). */
export async function tgDownload(fileId: string): Promise<Buffer | null> {
  if (!BOT_TOKEN) return null;
  const gf = (await tgCall('getFile', { file_id: fileId }).catch(() => null)) as { result?: { file_path?: string } } | null;
  const path = gf?.result?.file_path;
  if (!path) return null;
  const res = await fetch(`https://api.telegram.org/file/bot${BOT_TOKEN}/${path}`).catch(() => null);
  if (!res?.ok) return null;
  return Buffer.from(await res.arrayBuffer());
}

/** Дописать строку к сообщению с кнопками и убрать сами кнопки — ответ принят. */
export async function closeButtons(q: BotCallbackQuery, suffix: string) {
  if (!q.message) return;
  await tgCall('editMessageText', {
    chat_id: q.message.chat.id,
    message_id: q.message.message_id,
    text: `${q.message.text ?? ''}\n\n${suffix}`.trim(),
  }).catch(() => undefined);
}
// A well-known fallback secret in production would let anyone forge invites — refuse to boot.
const SECRET = process.env.INVITE_SECRET ?? 'dev-invite-secret';

/** Код приглашения клиента — короткий, чтобы Telegram донёс его до бота (см. deeplink-code.ts). */
export function makeInviteCode(coachId: string): string {
  return makeShortCode('inv', coachId);
}

/** Тренер и тенант по коду приглашения — новому короткому или старому длинному. */
// без 0/O, 1/I/L — чтобы не путались на слух и на экране
const SPOKEN_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const SPOKEN_RE = /^[A-HJKMNP-Z2-9]{6}$/;

/** Нормализовать то, что человек ввёл как короткий код: пробелы, дефисы, регистр. */
export function spokenCode(input: string): string | null {
  const c = input.replace(/[\s-]+/g, '').toUpperCase();
  return SPOKEN_RE.test(c) ? c : null;
}

/** Короткий код тренера — один на тренера, создаётся при первом открытии приглашения. */
export async function spokenInviteCode(tenantId: string, coachId: string): Promise<string> {
  const existing = await prisma.coachInviteCode.findUnique({ where: { coachId } });
  if (existing) return existing.code;
  for (let i = 0; i < 8; i += 1) {
    const code = Array.from(crypto.randomBytes(6), (b) => SPOKEN_ALPHABET[b % SPOKEN_ALPHABET.length]).join('');
    try {
      await prisma.coachInviteCode.create({ data: { code, tenantId, coachId } });
      return code;
    } catch {
      const again = await prisma.coachInviteCode.findUnique({ where: { coachId } });
      if (again) return again.code; // параллельный запрос успел создать
    }
  }
  throw new Error('INVITE_CODE_EXHAUSTED');
}

export async function resolveInviteCode(code: string): Promise<{ tenantId: string; coachId: string } | null> {
  const spoken = spokenCode(code);
  if (spoken) {
    const row = await prisma.coachInviteCode.findUnique({ where: { code: spoken } });
    return row ? { tenantId: row.tenantId, coachId: row.coachId } : null;
  }
  const coachId = readShortCode('inv', code);
  if (coachId) {
    const coach = await prisma.coachProfile.findUnique({ where: { id: coachId }, select: { tenantId: true } });
    return coach ? { tenantId: coach.tenantId, coachId } : null;
  }
  const legacy = readLegacyCode('inv', code);
  return legacy ? { tenantId: legacy[0], coachId: legacy[1] } : null;
}

/**
 * Привязка приглашённого клиента к тенанту тренера (единая логика для
 * webhook /start и /auth/telegram со start_param). Идемпотентна.
 * Возвращает клиента или null, если инвайт битый.
 */
export async function attachClientByInvite(
  code: string,
  tgId: string,
  displayName: string,
): Promise<{ tenantId: string; clientId: string } | null> {
  const invite = await resolveInviteCode(code);
  if (!invite) return null;
  // Один человек к одному тренеру — по одной привязке за раз. Два входа разом (мини-апп
  // открыли дважды, вход совпал с /start у бота) раньше оба не находили карточку и
  // заводили по своей: у тренера в списке клиент появлялся дважды.
  const key = `${invite.tenantId}:${tgId}`;
  const running = attaching.get(key);
  if (running) return running;
  const job = attachOnce(invite, tgId, displayName).finally(() => attaching.delete(key));
  attaching.set(key, job);
  return job;
}

const attaching = new Map<string, Promise<{ tenantId: string; clientId: string } | null>>();

async function attachOnce(
  invite: { tenantId: string; coachId: string },
  tgId: string,
  displayName: string,
): Promise<{ tenantId: string; clientId: string } | null> {
  const tenant = await prisma.tenant.findUnique({ where: { id: invite.tenantId } });
  if (!tenant) return null;
  const coach = await prisma.coachProfile.findFirst({ where: { id: invite.coachId, tenantId: invite.tenantId } })
    ?? await prisma.coachProfile.findFirst({ where: { tenantId: invite.tenantId } });
  if (!coach) return null;

  const { user } = await findOrCreateTelegramUser(tgId, { displayName });

  // membership клиента в тенанте тренера (идемпотентно); вернулся к прежнему тренеру — снова активен
  await prisma.tenantMembership.upsert({
    where: { tenantId_userId: { tenantId: invite.tenantId, userId: user.id } },
    update: { status: 'active' },
    create: { tenantId: invite.tenantId, userId: user.id, role: 'client', status: 'active' },
  });

  // Client-карточка (одна на userId в тенанте); из архива — обратно в список тренера
  let client = await prisma.client.findFirst({ where: { tenantId: invite.tenantId, userId: user.id } });
  if (!client) {
    client = await prisma.client.create({
      data: {
        tenantId: invite.tenantId, coachId: coach.id, userId: user.id,
        fullName: displayName || 'Клиент из Telegram',
      },
    });
  } else if (client.status !== 'active') {
    client = await prisma.client.update({ where: { id: client.id }, data: { status: 'active' } });
  }
  // от прежних тренеров — открепить, анкету — перенести (см. coach-link.ts)
  await afterAttach(user.id, invite.tenantId, client.id);
  return { tenantId: invite.tenantId, clientId: client.id };
}

// Секрет вебхука активен только после успешной саморегистрации (см. setupTelegramWebhook).
// До неё (или при ручном вебхуке без секрета) проверку не навязываем, чтобы не сломать вход.
let expectedWebhookSecret: string | null = null;
// Секрет детерминированный (HMAC от INVITE_SECRET), поэтому его можно знать и до
// регистрации. Для нажатий кнопок он обязателен ВСЕГДА (в проде): callback_query
// вообще приходят только после нашей же регистрации с этим секретом, а кнопка
// «Подтвердить оплату» верит from.id — подделанный вызов активировал бы пакет.
const WEBHOOK_SECRET = crypto.createHmac('sha256', SECRET).update('tg-webhook').digest('hex').slice(0, 48);

/**
 * Регистрирует вебхук бота в Telegram на старте сервера — БЕЗ этого `/start inv_…`
 * (ссылка-приглашение) никогда не доходит до сервера и клиент не привязывается.
 * URL берём из TELEGRAM_WEBHOOK_URL или RENDER_EXTERNAL_URL (Render выставляет сам).
 * Если URL неизвестен — ничего не трогаем (чтобы не сломать вручную настроенный вебхук).
 */
export async function setupTelegramWebhook(log: (msg: string) => void): Promise<void> {
  if (!BOT_TOKEN) { log('Telegram: TELEGRAM_BOT_TOKEN не задан — вебхук не регистрируется'); return; }
  const explicit = process.env.TELEGRAM_WEBHOOK_URL;
  const render = process.env.RENDER_EXTERNAL_URL;
  const base = explicit ?? (render ? `${render.replace(/\/$/, '')}/telegram/webhook` : null);
  if (!base) { log('Telegram: нет TELEGRAM_WEBHOOK_URL/RENDER_EXTERNAL_URL — вебхук не трогаю (настройте вручную)'); return; }
  const secret = WEBHOOK_SECRET;
  const res = (await tgCall('setWebhook', {
    url: base,
    secret_token: secret,
    // callback_query — нажатия кнопок под сообщениями бота (напоминания, счета)
    allowed_updates: ['message', 'callback_query'],
  })) as { ok?: boolean; description?: string };
  if (res.ok) {
    expectedWebhookSecret = secret;
    log(`Telegram: вебхук зарегистрирован → ${base}`);
    // кнопка-меню «Открыть» в чате бота — вход в приложение всегда под рукой
    await tgCall('setChatMenuButton', { menu_button: { type: 'web_app', text: 'Открыть', web_app: { url: APP_URL } } });
  } else {
    log(`Telegram: setWebhook не удался (${res.description ?? 'unknown'}) — проверьте URL/токен`);
  }
}

export async function tgCall(method: string, body: Record<string, unknown>) {
  if (!BOT_TOKEN) return { ok: false, skipped: true };
  const res = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return res.json();
}

export function registerTelegram(app: FastifyInstance) {
  // Create an invite deeplink for the current coach's tenant (backs InvitePanel)
  app.get('/telegram/invite', async (req) => {
    const c = await ctx(req);
    if (!c) return fail('AUTH_REQUIRED', 'login');
    // кого звать к тренеру, решает сам тренер: по этой ссылке человек сразу становится его клиентом
    if (c.role === 'client') return fail('FORBIDDEN', 'только для тренера');
    const coach = await prisma.coachProfile.findFirst({ where: { tenantId: c.tenantId } });
    if (!coach) return fail('NO_COACH_PROFILE', 'нет профиля тренера');
    const code = makeInviteCode(coach.id);
    return ok({
      code,
      // продиктовать вслух: клиент вводит его в «Я» → «Появился тренер?» / «Сменить тренера»
      spokenCode: await spokenInviteCode(c.tenantId, coach.id),
      deeplink: `https://t.me/${BOT_USERNAME}?start=${code}`,
      // главный мини-апп (без /app): открывается по startapp, короткое имя не нужно.
      // /app требует named-mini-app «app» через /newapp — которого может не быть → ошибка у клиента.
      miniAppLink: `https://t.me/${BOT_USERNAME}?startapp=${code}`,
    });
  });

  // Bot webhook — handle /start with invite, and successful payments
  app.post('/telegram/webhook', async (req) => {
    // если мы сами зарегистрировали вебхук с секретом — принимаем только запросы с ним
    // (Telegram шлёт его в этом заголовке); защита от поддельных вызовов вебхука
    if (expectedWebhookSecret) {
      const got = req.headers['x-telegram-bot-api-secret-token'];
      if (got !== expectedWebhookSecret) return fail('FORBIDDEN', 'bad webhook secret');
    }
    const update = (req.body ?? {}) as {
      message?: {
        message_id?: number; chat?: { id: number }; from?: { id: number; first_name?: string }; text?: string; successful_payment?: unknown;
        photo?: BotPhotoMessage['photo']; caption?: string;
      };
      callback_query?: BotCallbackQuery;
    };
    const cq = update.callback_query;
    if (cq?.id) {
      if (process.env.NODE_ENV === 'production' && req.headers['x-telegram-bot-api-secret-token'] !== WEBHOOK_SECRET) {
        return fail('FORBIDDEN', 'bad webhook secret');
      }
      const data = cq.data ?? '';
      const sep = data.indexOf(':');
      const handler = sep > 0 ? callbackHandlers.get(data.slice(0, sep)) : undefined;
      let answer: string | void = 'Кнопка устарела';
      try {
        if (handler) answer = await handler(cq, data.slice(sep + 1));
      } catch (e) {
        app.log.error({ e, data }, 'bot callback failed');
        answer = 'Не получилось — попробуйте ещё раз';
      }
      // без ответа кнопка у человека так и крутит «загрузку»
      await tgCall('answerCallbackQuery', { callback_query_id: cq.id, ...(answer ? { text: answer } : {}) }).catch(() => undefined);
      return ok({ handled: 'callback' });
    }
    const msg = update.message;
    // /id — вернуть chat_id текущего чата (для настройки MEDIA_CHAT_ID: добавьте бота
    // в приватную группу, напишите /id — бот пришлёт ID, впишите его в переменную на сервере)
    if (msg?.text && /^\/id(@|\s|$)/.test(msg.text)) {
      await tgCall('sendMessage', {
        chat_id: msg.chat?.id,
        text: `chat_id этого чата: ${msg.chat?.id}\n\nВпишите это значение в переменную MEDIA_CHAT_ID на сервере — и все видео/фото будут сохраняться сюда.`,
      });
      return ok({ handled: 'id' });
    }
    if (msg?.text?.startsWith('/start')) {
      const param = msg.text.split(' ')[1] ?? '';
      const from = msg.from;
      if (param && from?.id) {
        // привязываем клиента СРАЗУ — тренер видит его ещё до открытия Mini App
        const attached = await attachClientByInvite(param, String(from.id), from.first_name ?? 'Клиент');
        if (!attached && param.startsWith('inv_')) {
          // Раньше сюда проваливались в общее «Откройте приложение из меню бота» — то же
          // самое, что видит человек вообще без приглашения. Из меню приложение
          // открывается БЕЗ кода, поэтому клиента спрашивали «вы тренер или клиент»,
          // хотя он пришёл по ссылке тренера. Отличить одно от другого было нельзя —
          // ни клиенту, ни тренеру, ни по логам.
          await tgCall('sendMessage', {
            chat_id: msg.chat?.id,
            text: 'Ссылка-приглашение не сработала: она устарела или повреждена.\n\nПопросите тренера прислать новую — по ней вы привяжетесь автоматически, ничего выбирать не придётся.',
          });
          return ok({ handled: 'invite-failed' });
        }
        if (attached) {
          const tenant = await prisma.tenant.findUnique({ where: { id: attached.tenantId } });
          await tgCall('sendMessage', {
            chat_id: msg.chat?.id,
            text: `Вас пригласил тренер (${tenant?.name ?? APP_NAME}) — вы добавлены! Откройте приложение 💪`,
            reply_markup: {
              // web_app-кнопка открывает приложение напрямую (клиент уже привязан выше),
              // не завися от Main Mini App / ?startapp=. Код передаём ещё и в URL (?redeem=…):
              // если по какой-то причине привязка не прошла, приложение привяжет клиента само,
              // без ручного ввода ссылки — экран выбора роли для приглашённого не появится.
              inline_keyboard: [[{ text: `▶ Открыть ${APP_NAME}`, web_app: { url: `${APP_URL}?redeem=${encodeURIComponent(param)}` } }]],
            },
          });
          return ok({ handled: 'invite' });
        }
      }
      // реферальная ссылка тренера: доводим код до Mini App (start_param), где начислится награда
      if (param.startsWith('ref_') && from?.id) {
        await tgCall('sendMessage', {
          chat_id: msg.chat?.id,
          text: `Вас пригласили в ${APP_NAME} 💪 Откройте приложение и заведите своих клиентов — это бесплатно.`,
          reply_markup: {
            inline_keyboard: [[{ text: `▶ Открыть ${APP_NAME}`, url: `https://t.me/${BOT_USERNAME}?startapp=${param}` }]],
          },
        });
        return ok({ handled: 'referral' });
      }
      // /start без кода. Такое бывает чаще, чем кажется: Telegram передаёт код только
      // при первом запуске бота ПО ССЫЛКЕ. Если человек уже запускал бота раньше и
      // просто нажал «Начать» ещё раз — код не придёт, и мы про приглашение не узнаем.
      //
      // Раньше здесь была одна фраза на все случаи: «Откройте приложение из меню бота».
      // Для уже привязанного клиента это лишний шаг, а для непривязанного — тупик:
      // из меню приложение открывается без кода и спрашивает роль.
      // Поэтому отвечаем по-разному и всегда даём кнопку, открывающую приложение.
      const openBtn = { inline_keyboard: [[{ text: `▶ Открыть ${APP_NAME}`, web_app: { url: APP_URL } }]] };
      const known = from?.id
        ? await prisma.user.findUnique({
            where: { telegramUserId: String(from.id) },
            include: { memberships: { where: { status: 'active' } } },
          })
        : null;
      const roles = known?.memberships.map((m) => m.role) ?? [];

      if (roles.includes('client')) {
        await tgCall('sendMessage', {
          chat_id: msg.chat?.id,
          text: 'С возвращением! Ваш тренер уже подключён — открывайте приложение.',
          reply_markup: openBtn,
        });
      } else if (roles.length) {
        await tgCall('sendMessage', {
          chat_id: msg.chat?.id,
          text: 'С возвращением! Открывайте кабинет.',
          reply_markup: openBtn,
        });
      } else {
        await tgCall('sendMessage', {
          chat_id: msg.chat?.id,
          text:
            `Добро пожаловать в ${APP_NAME} 💪\n\n` +
            'Если вас пригласил тренер — откройте ЕГО ссылку ещё раз, прямо из переписки. ' +
            'По ней вы привяжетесь автоматически, ничего выбирать не придётся.\n\n' +
            'Если вы сами тренер — открывайте приложение и заводите клиентов.',
          reply_markup: openBtn,
        });
      }
      return ok({ handled: 'start' });
    }
    // фото — в дневник питания (обработчик регистрирует модуль питания); в фоне, см. onBotPhoto
    if (msg?.photo?.length && msg.chat?.id && msg.from?.id && photoHandler) {
      const m: BotPhotoMessage = {
        message_id: msg.message_id ?? 0, chat: msg.chat, from: msg.from, photo: msg.photo, caption: msg.caption,
      };
      void photoHandler(m).catch((e) => app.log.error({ e }, 'bot photo failed'));
      return ok({ handled: 'photo' });
    }
    if (msg?.successful_payment) {
      app.log.info({ payment: msg.successful_payment }, 'telegram successful_payment');
      return ok({ handled: 'payment' });
    }
    return ok({ handled: 'ignored' });
  });

  // Send a notification to a user (internal/job-triggered, e.g. "тренировка готова")
  app.post('/telegram/send-notification', async (req) => {
    const c = await ctx(req);
    if (!c) return fail('AUTH_REQUIRED', 'login');
    // «член тенанта» — это и все клиенты тренера: клиент слал бы от имени бота что угодно
    // соседям по залу и самому тренеру. Интерфейс эту ручку не вызывает — только тренерам.
    if (c.role === 'client') return fail('FORBIDDEN', 'только для тренера');
    const { telegramUserId, text } = (req.body ?? {}) as { telegramUserId?: string; text?: string };
    if (!telegramUserId || !text || text.length > 2000) return fail('BAD_REQUEST', 'telegramUserId and text (≤2000) required');
    // only allow messaging members of THIS tenant (otherwise: authenticated spam relay)
    const target = await prisma.user.findUnique({ where: { telegramUserId } });
    const member = target
      ? await prisma.tenantMembership.findFirst({ where: { userId: target.id, tenantId: c.tenantId } })
      : null;
    if (!member) return fail('FORBIDDEN', 'recipient is not a member of your tenant');
    const result = await tgCall('sendMessage', { chat_id: telegramUserId, text });
    return ok({ sent: !('skipped' in (result as object)), result });
  });
}
