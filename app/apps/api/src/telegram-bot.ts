import crypto from 'node:crypto';
import { AsyncLocalStorage } from 'node:async_hooks';
import { makeShortCode, readVersionedCode, readLegacyCode, makeClientInviteCode, readClientInviteCode } from './deeplink-code.js';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { prisma } from '@fit/db';
import { ok, fail, ctx } from './http.js';
import { afterAttach, coachSwitchRisk, countRealClients } from './coach-link.js';
import { billingLive, entitlement } from './entitlements.js';
import { findOrCreateTelegramUser, validateInitData, type TelegramUser } from './auth.js';
import { webhookAllowed } from './security.js';
import { APP_NAME } from '@fit/shared';

/**
 * Telegram bot channel (ADR-001): login/notifications/deeplinks only — no business logic.
 * Deep links are HMAC-signed and validated server-side (never trust startapp param, ADR-005).
 */

// A well-known fallback secret in production would let anyone forge invites — refuse to boot.
const SECRET = process.env.INVITE_SECRET ?? 'dev-invite-secret';
const hmacHex = (label: string) => crypto.createHmac('sha256', SECRET).update(label).digest('hex').slice(0, 48);
const PRODUCTION = process.env.NODE_ENV === 'production';

/**
 * Два бота на время переезда на новый адрес (просьба владельца 01.10.2026: «ссылка на
 * бота со старым названием, а нужно новое»; @адрес бота в Telegram не меняется — только
 * новым ботом):
 *  - прежний (TELEGRAM_BOT_TOKEN) остаётся: в его чатах люди, через него хранятся фото и
 *    видео (file_id может скачать только бот, который их получил), по нему старые ссылки;
 *  - основной (TELEGRAM_NEW_BOT_TOKEN, если задан): ссылки-приглашения, меню, «поделиться»
 *    и уведомления тем, кто уже начал с ним чат (User.mainBotChatAt); остальным пишет
 *    прежний — первым бот написать не может, сообщение просто не дошло бы.
 * Без TELEGRAM_NEW_BOT_TOKEN всё как раньше — один бот.
 */
interface Bot { key: 'old' | 'new'; token: string; username: string | null; path: string; secret: string }
/**
 * Адрес Bot API. На своём сервере в России api.telegram.org недоступен (проверено 16.10.2026 с
 * Таймвеба) — запросы идут через наш воркер Cloudflare: TELEGRAM_API_BASE=https://<воркер>/tgapi
 * (worker.js пропускает только наших ботов). В проверках — поддельный Telegram (check-two-bots.ts).
 */
export const TG_API = (process.env.TELEGRAM_API_BASE ?? 'https://api.telegram.org').replace(/\/$/, '');
/**
 * Сколько ждать Telegram (26.10.2026). Запросы идут через Cloudflare, и из России этот путь
 * иногда подвисает: без таймаута запрос висел до пяти минут, а вместе с ним — ответ человеку,
 * если его ждали (вход по приглашению, «прислать в чат»). Сообщение — 15 с, файл — 60 с.
 */
export const TG_TIMEOUT_MS = 15_000;
export const TG_FILE_TIMEOUT_MS = 60_000;
/** Запасная дорога для файлов: воркер Cloudflare (worker.js, /tgapi) пропускает запросы до 100 МБ. */
const TG_FILE_RESERVE = 'https://fittrenerai1.romardanyan.workers.dev/tgapi';
export interface TgReply { ok?: boolean; description?: string; error_code?: number; result?: unknown }
/**
 * Файл формой (24.12.2026). Между сервером и Telegram стоит посредник, и большой запрос он отбивает страницей
 * <html> вместо ответа Telegram: PDF плана 2,6 МБ не дошёл. Ответ не от Telegram — тот же запрос запасной дорогой.
 */
export async function tgSendForm(token: string, method: string, form: FormData, timeoutMs = TG_FILE_TIMEOUT_MS): Promise<TgReply> {
  let refused = '';
  // если основная дорога и есть воркер, это просто вторая попытка
  for (const base of [TG_API, TG_FILE_RESERVE]) {
    const res = await fetch(`${base}/bot${token}/${method}`, { method: 'POST', body: form, signal: AbortSignal.timeout(timeoutMs) });
    const text = await res.text();
    try { return JSON.parse(text) as TgReply; } catch { /* отвечал не Telegram */ }
    const why = /<title>([^<]+)/i.exec(text)?.[1] ?? text.slice(0, 80);
    refused += `${refused && '; '}${new URL(base).host}: ${res.status} ${why}`;
    console.warn('telegram file refused on the way', { method, host: new URL(base).host, status: res.status, why });
  }
  return { ok: false, description: `файл не дошёл до Telegram (${refused})` };
}
const OLD_TOKEN = process.env.TELEGRAM_BOT_TOKEN ?? '';
const NEW_TOKEN = process.env.TELEGRAM_NEW_BOT_TOKEN ?? '';
const OLD_BOT: Bot | null = OLD_TOKEN
  ? { key: 'old', token: OLD_TOKEN, username: process.env.TELEGRAM_BOT_USERNAME ?? null, path: '/telegram/webhook', secret: hmacHex('tg-webhook') }
  : null;
const NEW_BOT: Bot | null = NEW_TOKEN && NEW_TOKEN !== OLD_TOKEN
  ? { key: 'new', token: NEW_TOKEN, username: process.env.TELEGRAM_NEW_BOT_USERNAME ?? null, path: '/telegram/webhook/new', secret: hmacHex('tg-webhook-new') }
  : null;
const MAIN_BOT = NEW_BOT ?? OLD_BOT;
/** Какой бот получил обновление — ответы и кнопки внутри обработки уходят от него же. */
const botScope = new AsyncLocalStorage<Bot>();

/** @адрес основного бота (без @) — для ссылок-приглашений, «поделиться», подсказок. */
export function botUsername(): string {
  return MAIN_BOT?.username ?? process.env.TELEGRAM_BOT_USERNAME ?? 'FitTrenerAI_Bot';
}
/** Идёт переезд на новый адрес: куда и откуда. */
export function botMove(): { to: string; from: string } | null {
  if (!NEW_BOT || !OLD_BOT) return null;
  return { to: botUsername(), from: OLD_BOT.username ?? process.env.TELEGRAM_BOT_USERNAME ?? 'FitTrenerAI_Bot' };
}
/** Подпись initData мини-аппа: основным ботом или прежним (люди открывают из обоих чатов). */
export function verifyInitData(initData: string): { user: TelegramUser; viaMain: boolean; viaBaza?: boolean } | null {
  if (NEW_BOT) {
    const u = validateInitData(initData, NEW_BOT.token);
    if (u) return { user: u, viaMain: true };
  }
  if (OLD_BOT) {
    const u = validateInitData(initData, OLD_BOT.token);
    if (u) return { user: u, viaMain: !NEW_BOT };
  }
  // кнопка «Начать тренировку» в @roma_baza_bot: приложение открывается прямо в том чате (baza-plan-app.ts)
  const baza = bazaTokenOf();
  if (baza) {
    const u = validateInitData(initData, baza);
    if (u) return { user: u, viaMain: false, viaBaza: true };
  }
  return null;
}
/** Токен бота «БАЗА» знает baza-bot.ts, а он сам зависит от этого файла: сообщает его при старте. */
let bazaTokenOf: () => string = () => '';
export function acceptBazaLogin(token: () => string): void { bazaTokenOf = token; }
export const telegramConfigured = Boolean(MAIN_BOT);
/** Человек начал чат с основным ботом — дальше уведомления ему пишет основной. */
export async function markMainBotChat(tgId: string | number | undefined | null): Promise<void> {
  if (!NEW_BOT || tgId == null) return;
  await prisma.user.updateMany({ where: { telegramUserId: String(tgId), mainBotChatAt: null }, data: { mainBotChatAt: new Date() } })
    .catch(() => undefined);
}
// URL мини-аппа (тот же домен, что у кнопки меню) — для web_app-кнопки «Открыть».
// web_app-кнопка запускает приложение напрямую и НЕ зависит от Main Mini App (?startapp=).
export const APP_URL = process.env.APP_URL ?? 'https://fittrenerai1.romardanyan.workers.dev';

/** Запасной вход: зеркало на Cloudflare, когда сеть человека не пускает к серверу в Москве. */
const MIRROR_URL = process.env.MIRROR_URL ?? 'https://setly-mirror.romardanyan.workers.dev';

/** Адрес экрана приложения — для web_app-кнопок в сообщениях бота. */
export function appUrl(path = '/'): string {
  return `${APP_URL.replace(/\/$/, '')}${path}`;
}
/** Кнопка «открыть приложение» на нужном экране — для уведомлений бота. */
export function openAppKeyboard(text: string, path = '/', base?: string) {
  const url = base ? `${base.replace(/\/$/, '')}${path}` : appUrl(path);
  return { inline_keyboard: [[{ text, web_app: { url } }]] };
}

/**
 * Свой вход тем, кого сеть не пускает в Москву (11.11.2026, владелец: «не открывается ни без впна, ни с ним»).
 * Кнопки бота ведут на setlyfit.ru напрямую: из России без VPN так надёжнее всего (Cloudflare там режут).
 * Но если сеть человека (VPN, страна) не пускает к серверу в Москве, страница не начинает грузиться,
 * и приложению нечем помочь — оно просто не приехало. Такого человека сервер узнаёт по тому, что тот
 * пришёл через зеркало или не дозвался до основного (rememberFork), и дальше его кнопки — меню и
 * под сообщениями — ведут через развилку (worker.js, smartEntry): отвечает основной — туда, нет — в зеркало.
 * Только на рабочем (APP_URL = setlyfit.ru) или если FORK_URL задан явно.
 */
export const FORK_URL = (process.env.FORK_URL ?? (APP_URL.replace(/\/$/, '') === 'https://setlyfit.ru' ? 'https://fittrenerai1.romardanyan.workers.dev' : '')).replace(/\/$/, '');
const FORK_FLAG = 'srv.entry';
const forkCache = new Map<string, { fork: boolean; at: number }>();

export async function prefersFork(chatId: string): Promise<boolean> {
  if (!FORK_URL) return false;
  const hit = forkCache.get(chatId);
  if (hit && Date.now() - hit.at < 10 * 60_000) return hit.fork;
  const u = await prisma.user.findUnique({ where: { telegramUserId: chatId }, select: { uiFlags: true } }).catch(() => null);
  const fork = ((u?.uiFlags ?? {}) as Record<string, unknown>)[FORK_FLAG] === 'fork';
  if (forkCache.size > 5000) forkCache.clear();
  forkCache.set(chatId, { fork, at: Date.now() });
  return fork;
}

/** web_app-кнопки на основной адрес → тот же экран через развилку. Остальные кнопки не трогаем. */
export function viaFork(markup: unknown): unknown {
  const base = APP_URL.replace(/\/$/, '');
  if (!FORK_URL || !base) return markup;
  const walk = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(walk);
    if (!v || typeof v !== 'object') return v;
    const o = v as Record<string, unknown>;
    const wa = o.web_app as { url?: unknown } | undefined;
    if (wa && typeof wa.url === 'string') {
      const u = wa.url;
      const ours = u === base || u.startsWith(base + '/') || u.startsWith(base + '?');
      return ours ? { ...o, web_app: { ...wa, url: FORK_URL + u.slice(base.length) } } : o;
    }
    return Object.fromEntries(Object.entries(o).map(([k, x]) => [k, walk(x)]));
  };
  return walk(markup);
}

/**
 * Человек открыл приложение через зеркало или не дозвался до основного — запоминаем (User.uiFlags) и
 * ставим ему личную кнопку меню на развилку. Один раз: дальше ничего не меняется и сообщений нет.
 */
export async function rememberFork(userId: string): Promise<void> {
  if (!FORK_URL) return;
  const u = await prisma.user.findUnique({ where: { id: userId }, select: { telegramUserId: true, uiFlags: true } });
  if (!u?.telegramUserId) return;
  const flags = (u.uiFlags ?? {}) as Record<string, unknown>;
  if (flags[FORK_FLAG] === 'fork') return;
  await prisma.user.update({ where: { id: userId }, data: { uiFlags: { ...flags, [FORK_FLAG]: 'fork' } as Record<string, string> } });
  forkCache.set(u.telegramUserId, { fork: true, at: Date.now() });
  const chatId = Number(u.telegramUserId);
  if (!Number.isSafeInteger(chatId) || chatId <= 0) return;
  await tgCall('setChatMenuButton', { chat_id: chatId, menu_button: { type: 'web_app', text: 'Открыть', web_app: { url: FORK_URL } } }).catch(() => undefined);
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

/* ---- Ссылки на бота с кодом (/start <префикс>_…), которые обрабатывает модуль ----
 *
 * Вход на сайт: t.me/<бот>?start=login_<id> — модуль входа сам отвечает человеку. Бот не
 * знает про вход, модуль не лезет в разбор вебхука (как с кнопками выше).
 */
export interface BotStart { chatId: number; from: { id: number; first_name?: string; last_name?: string }; param: string }
type BotStartHandler = (s: BotStart) => Promise<void>;
const startHandlers = new Map<string, BotStartHandler>();
export function onBotStart(prefix: string, handler: BotStartHandler) {
  startHandlers.set(prefix, handler);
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

/**
 * Текст боту (не команда): переписка с тренером принимает ответы прямо в Telegram (chat.ts).
 * Обработчик возвращает true, если сообщение его; иначе бот, как и раньше, молчит.
 */
export interface BotTextMessage {
  message_id: number;
  chat: { id: number };
  from: { id: number; first_name?: string };
  text: string;
  /** на какое сообщение бота человек ответил (свайп влево в Telegram) */
  replyTo: number | null;
}
type BotTextHandler = (m: BotTextMessage) => Promise<boolean>;
let textHandler: BotTextHandler | null = null;
export function onBotText(handler: BotTextHandler) {
  textHandler = handler;
}

/** Скачать файл из Telegram по file_id (до 20 МБ — ограничение getFile). Файл может скачать
 * только бот, который его получил, — поэтому тот, чьё обновление сейчас обрабатываем. */
export async function tgDownload(fileId: string): Promise<Buffer | null> {
  const bot = botScope.getStore() ?? OLD_BOT ?? MAIN_BOT;
  if (!bot) return null;
  const gf = (await callBot(bot, 'getFile', { file_id: fileId }).catch(() => null)) as { result?: { file_path?: string } } | null;
  const path = gf?.result?.file_path;
  if (!path) return null;
  const res = await fetch(`${TG_API}/file/bot${bot.token}/${path}`, { signal: AbortSignal.timeout(TG_FILE_TIMEOUT_MS) }).catch(() => null);
  if (!res?.ok) return null;
  return Buffer.from(await res.arrayBuffer());
}

/** Скачать файл, не зная, каким ботом он сохранён: file_id у каждого бота свой. */
export async function tgDownloadAny(fileId: string): Promise<Buffer | null> {
  for (const bot of [OLD_BOT, NEW_BOT]) {
    if (!bot) continue;
    const data = await botScope.run(bot, () => tgDownload(fileId));
    if (data) return data;
  }
  return null;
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
/** Код приглашения клиента — короткий, чтобы Telegram донёс его до бота (см. deeplink-code.ts). */
export function makeInviteCode(coachId: string, version = 0): string {
  return makeShortCode('inv', coachId, version);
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

/** claimedBy — кто уже подключился по личной ссылке карточки; cardActive — карточка в счёте мест. */
export type Invite = { tenantId: string; coachId: string; clientId?: string; claimed?: boolean; claimedBy?: string | null; cardActive?: boolean };

export async function resolveInviteCode(code: string): Promise<Invite | null> {
  // приглашение конкретной карточки: к её тренеру, и привязать именно её
  const cid = readClientInviteCode(code);
  if (cid) {
    const card = await prisma.client.findUnique({ where: { id: cid }, select: { tenantId: true, coachId: true, userId: true, status: true } });
    // тренер удалил карточку без Telegram: старая ссылка не должна поднимать её из архива
    if (card?.status === 'archived' && !card.userId) return null;
    return card ? { tenantId: card.tenantId, coachId: card.coachId, clientId: cid, claimed: Boolean(card.userId), claimedBy: card.userId, cardActive: card.status === 'active' } : null;
  }
  const spoken = spokenCode(code);
  if (spoken) {
    const row = await prisma.coachInviteCode.findUnique({ where: { code: spoken } });
    return row ? { tenantId: row.tenantId, coachId: row.coachId } : null;
  }
  // подпись сверяем с версией приглашения у тренера: «Сменить ссылку» гасит все прежние
  const short = readVersionedCode('inv', code);
  if (short) {
    const coach = await prisma.coachProfile.findUnique({ where: { id: short.id }, select: { tenantId: true, inviteVersion: true } });
    return coach && short.signedFor(coach.inviteVersion) ? { tenantId: coach.tenantId, coachId: short.id } : null;
  }
  const legacy = readLegacyCode('inv', code);
  if (!legacy) return null;
  // ссылки старого формата работают, пока тренер не сменил ссылку
  const owner = await prisma.coachProfile.findFirst({ where: { tenantId: legacy[0] }, select: { inviteVersion: true } });
  return owner?.inviteVersion ? null : { tenantId: legacy[0], coachId: legacy[1] };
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

/** Что вышло из перехода по приглашению (bot /start, вход со start_param, ввод кода). */
export type AttachOutcome =
  | { status: 'attached'; tenantId: string; clientId: string }
  | { status: 'confirm'; code: string; coachName: string; leaving: string | null }
  | { status: 'removed' }
  /** Личная ссылка карточки, по которой уже подключился другой человек. */
  | { status: 'taken' }
  | { status: 'failed' };

export const INVITE_TAKEN_TEXT = 'Эта ссылка личная: по ней уже подключился другой человек. Попроси тренера прислать твою ссылку.';

/** Вход со start_param повторяется: один ответ на 10 минут. */
const takenTold = new Map<string, number>();

/** Сказать в чате бота, что личная ссылка занята. */
export async function tellInviteTaken(tgId: string) {
  const now = Date.now();
  if (now - (takenTold.get(tgId) ?? 0) < 10 * 60_000) return;
  if (takenTold.size > 5000) takenTold.clear();
  takenTold.set(tgId, now);
  await tgCall('sendMessage', { chat_id: tgId, text: INVITE_TAKEN_TEXT });
}

/** Код для кнопки: callback_data Telegram — до 64 байт, ссылка старого формата длиннее. */
const CALLBACK_CODE_MAX = 56;

async function coachNameOf(invite: Invite): Promise<string> {
  const coach = await prisma.coachProfile.findFirst({
    where: { id: invite.coachId, tenantId: invite.tenantId }, select: { user: { select: { displayName: true } }, tenant: { select: { name: true } } },
  }).catch(() => null);
  return coach?.user?.displayName || coach?.tenant?.name || 'новому тренеру';
}

/**
 * Переход по приглашению. Чужая ссылка не должна сама уводить человека от тренера и копировать его
 * анкету (сведения о здоровье, 152-ФЗ): если есть что терять, сначала спрашиваем (status 'confirm').
 * consented — человек уже согласился: нажал «Перейти» или сам ввёл код в «Сменить тренера».
 * Удалённого тренером не привязываем: спрашиваем тренера, вернуть ли (status 'removed').
 * waitForBot — дождаться отправки в Telegram: это про сам чат с ботом, вход её не ждёт.
 */
export async function requestAttach(code: string, tgId: string, displayName: string, opts: { consented?: boolean; waitForBot?: boolean } = {}): Promise<AttachOutcome> {
  const invite = await resolveInviteCode(code);
  if (!invite) return { status: 'failed' };
  const user = await prisma.user.findUnique({ where: { telegramUserId: tgId }, select: { id: true } });
  // занятая личная ссылка: посторонний не становится клиентом и места не занимает, владелец входит как обычно
  const takenByOther = Boolean(invite.claimedBy) && invite.claimedBy !== user?.id;
  if (!user && takenByOther) return { status: 'taken' };
  if (user) {
    const here = await prisma.tenantMembership.findUnique({
      where: { tenantId_userId: { tenantId: invite.tenantId, userId: user.id } }, select: { status: true, role: true },
    });
    if (here?.status === 'removed') {
      // при входе ответ Telegram не ждём: таймаут отправки 15 с, а первая попытка входа — 8 с
      const asking = askCoachToReturn(invite, user.id, tgId, displayName).catch(() => undefined);
      if (opts.waitForBot) await asking;
      return { status: 'removed' };
    }
    const alreadyHere = here?.status === 'active' && here.role === 'client';
    if (takenByOther && !alreadyHere) return { status: 'taken' };
    if (!opts.consented && !alreadyHere) {
      const risk = await coachSwitchRisk(user.id, invite.tenantId);
      if (risk.needed) {
        const coachName = await coachNameOf(invite);
        // ссылка старого формата не влезает в кнопку; раз она ещё действует, версия у тренера — 0
        const short = code.length > CALLBACK_CODE_MAX ? makeInviteCode(invite.coachId) : code;
        return { status: 'confirm', code: short, coachName, leaving: risk.leaving };
      }
    }
  }
  const attached = await attachClientByInvite(code, tgId, displayName);
  return attached ? { status: 'attached', ...attached } : { status: 'failed' };
}

/** Вход со start_param повторяется (перезапуск, повтор при плохой сети): один вопрос на 10 минут. */
const switchAsked = new Map<string, number>();

/** Спросить в чате бота: «Перейти к тренеру?». До ответа ничего не меняется. */
export async function promptCoachSwitch(chatId: string | number, tgId: string, o: Extract<AttachOutcome, { status: 'confirm' }>, once = false) {
  const key = `${tgId}:${o.code}`;
  const now = Date.now();
  if (once && now - (switchAsked.get(key) ?? 0) < 10 * 60_000) return;
  if (switchAsked.size > 5000) switchAsked.clear();
  switchAsked.set(key, now);
  await tgCall('sendMessage', {
    chat_id: chatId,
    text: [
      `Перейти к тренеру ${o.coachName}? Анкета будет передана: рост, вес, цель, ограничения.`,
      o.leaving ? `\nОт нынешнего тренера (${o.leaving}) ты открепишься. История тренировок останется у него.` : null,
      '\nЕсли ссылку прислал незнакомый человек, нажми «Остаться».',
    ].filter((x) => x !== null).join('\n'),
    reply_markup: {
      inline_keyboard: [
        [{ text: 'Перейти', callback_data: `cs:${o.code}:y` }],
        [{ text: 'Остаться', callback_data: `cs:${o.code}:n` }],
      ],
    },
  });
}

/**
 * Человек уже у тренера из этого приглашения? null — понять нельзя: код больше ни к кому не ведёт.
 * Сменённая тренером ссылка всё ещё называет его кабинет, поэтому её читаем отдельно.
 */
async function switchDone(code: string, tgId: string): Promise<boolean | null> {
  const invite = await resolveInviteCode(code);
  const coachId = invite ? null : readVersionedCode('inv', code)?.id;
  const tenantId = invite?.tenantId ?? (coachId ? (await prisma.coachProfile.findUnique({ where: { id: coachId }, select: { tenantId: true } }))?.tenantId : null);
  if (!tenantId) return null;
  const user = await prisma.user.findUnique({ where: { telegramUserId: tgId }, select: { id: true } });
  if (!user) return false;
  const here = await prisma.tenantMembership.findUnique({ where: { tenantId_userId: { tenantId, userId: user.id } }, select: { status: true, role: true } });
  return here?.status === 'active' && here.role === 'client';
}

/** Удалённый может жать ссылку сколько угодно: ему и тренеру — по одному сообщению в сутки. */
const returnAsked = new Map<string, number>();

/** Удалённый тренером снова открыл его ссылку: вернуть решает тренер, а не ссылка. */
async function askCoachToReturn(invite: Invite, userId: string, tgId: string, displayName: string) {
  const key = `${invite.tenantId}:${userId}`;
  const now = Date.now();
  if (now - (returnAsked.get(key) ?? 0) < 24 * 3600_000) return;
  if (returnAsked.size > 5000) returnAsked.clear();
  returnAsked.set(key, now);
  await tgCall('sendMessage', {
    chat_id: tgId,
    text: 'Тренер завершил с тобой работу, поэтому по этой ссылке подключиться нельзя. Мы спросили его: если он согласен, бот пришлёт новую ссылку.',
  }).catch(() => undefined);
  const [card, owner] = await Promise.all([
    prisma.client.findFirst({ where: { tenantId: invite.tenantId, userId }, select: { id: true, fullName: true } }),
    prisma.tenantMembership.findFirst({ where: { tenantId: invite.tenantId, role: 'owner', status: 'active' }, include: { user: { select: { telegramUserId: true } } } }),
  ]);
  if (!card || !owner?.user.telegramUserId) return;
  await tgCall('sendMessage', {
    chat_id: owner.user.telegramUserId,
    text: `${card.fullName || displayName} хочет вернуться к вам. Вы удалили этого клиента, поэтому без вашего ответа он не подключится.`,
    reply_markup: {
      inline_keyboard: [
        [{ text: 'Вернуть', callback_data: `cr:${card.id}:y` }],
        [{ text: 'Не надо', callback_data: `cr:${card.id}:n` }],
      ],
    },
  });
}

/** Тариф тренера заполнен — новому клиенту места нет (только при подключённой оплате). */
async function inviteFull(tenantId: string): Promise<boolean> {
  if (!billingLive) return false;
  const [max, count] = await Promise.all([entitlement(tenantId, 'max_clients', 3), countRealClients(tenantId)]);
  return max >= 0 && count >= max;
}

/** Код приглашения ведёт к тренеру, у которого закончились места на тарифе. */
export async function inviteCodeFull(code: string): Promise<boolean> {
  const invite = await resolveInviteCode(code);
  // карточка уже есть у тренера и уже в счёте мест — её привязка места не занимает. Занятая тоже:
  // её владелец уже в счёте, а постороннему requestAttach ответит, что ссылка личная
  if (invite?.clientId && (!invite.claimed || invite.cardActive)) return false;
  return invite ? inviteFull(invite.tenantId) : false;
}

/** Тренеру: «клиент хотел подключиться — места на тарифе закончились». */
async function notifyCoachFull(tenantId: string, clientName: string) {
  const owner = await prisma.tenantMembership.findFirst({ where: { tenantId, role: 'owner', status: 'active' }, include: { user: true } });
  const to = owner?.user.telegramUserId;
  if (!to) return;
  const max = await entitlement(tenantId, 'max_clients', 3);
  await tgCall('sendMessage', {
    chat_id: to,
    text: `${clientName} хочет подключиться по вашей ссылке, но на тарифе места на ${max} ${max === 1 ? 'клиента' : 'клиентов'} заняты.\n\nПерейдите на тариф побольше — и пришлите ссылку ещё раз.`,
    reply_markup: openAppKeyboard('Тарифы', '/profile?billing=1'),
  });
}

async function attachOnce(
  invite: Invite,
  tgId: string,
  displayName: string,
): Promise<{ tenantId: string; clientId: string } | null> {
  const tenant = await prisma.tenant.findUnique({ where: { id: invite.tenantId } });
  if (!tenant) return null;
  const coach = await prisma.coachProfile.findFirst({ where: { id: invite.coachId, tenantId: invite.tenantId } })
    ?? await prisma.coachProfile.findFirst({ where: { tenantId: invite.tenantId } });
  if (!coach) return null;

  const { user } = await findOrCreateTelegramUser(tgId, { displayName });

  // удалённого тренером ссылка не возвращает ни при каком входе (requestAttach спрашивает тренера)
  const prior = await prisma.tenantMembership.findUnique({ where: { tenantId_userId: { tenantId: invite.tenantId, userId: user.id } }, select: { status: true } });
  if (prior?.status === 'removed') return null;

  // Client-карточка (одна на userId в тенанте); из архива — обратно в список тренера
  let client = await prisma.client.findFirst({ where: { tenantId: invite.tenantId, userId: user.id } });
  // приглашение карточки, которую тренер завёл вручную: привязываем её (с анкетой, травмами и
  // программой), а не заводим вторую — раньше по общей ссылке у тренера появлялся дубль
  if (!client && invite.clientId) {
    const claimed = await prisma.client.updateMany({
      where: { id: invite.clientId, tenantId: invite.tenantId, userId: null },
      data: { userId: user.id, status: 'active' },
    });
    // карточку успел занять другой: второй карточки и членства у тренера не заводим
    if (claimed.count === 0) return null;
    client = await prisma.client.findUnique({ where: { id: invite.clientId } });
  }

  // membership клиента в тенанте тренера (идемпотентно); вернулся к прежнему тренеру — снова активен
  await prisma.tenantMembership.upsert({
    where: { tenantId_userId: { tenantId: invite.tenantId, userId: user.id } },
    update: { status: 'active' },
    create: { tenantId: invite.tenantId, userId: user.id, role: 'client', status: 'active' },
  });
  // мест на тарифе тренера нет (только когда онлайн-оплата подключена — иначе тренеру
  // некуда заплатить): новый клиент не встаёт, тренеру — сообщение, что его ждут
  if ((!client || client.status !== 'active') && (await inviteFull(invite.tenantId))) {
    void notifyCoachFull(invite.tenantId, displayName).catch(() => undefined);
    await prisma.tenantMembership.updateMany({ where: { tenantId: invite.tenantId, userId: user.id, role: 'client' }, data: { status: 'inactive' } });
    return null;
  }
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

// Какие вебхуки мы сами зарегистрировали (см. setupTelegramWebhook). Важно только при разработке:
// в production секрет обязателен всегда (webhookAllowed), он детерминированный (HMAC от
// INVITE_SECRET) и известен до регистрации.
const registered = new Set<Bot['key']>();

/**
 * Регистрирует вебхук бота в Telegram на старте сервера — БЕЗ этого `/start inv_…`
 * (ссылка-приглашение) никогда не доходит до сервера и клиент не привязывается.
 * URL берём из TELEGRAM_WEBHOOK_URL или RENDER_EXTERNAL_URL (Render выставляет сам).
 * Если URL неизвестен — ничего не трогаем (чтобы не сломать вручную настроенный вебхук).
 */
export async function setupTelegramWebhook(log: (msg: string) => void): Promise<void> {
  if (!MAIN_BOT) { log('Telegram: TELEGRAM_BOT_TOKEN не задан — вебхук не регистрируется'); return; }
  // настоящий @адрес — у самого Telegram: для ссылок и подсказок, переменная может устареть
  for (const bot of [OLD_BOT, NEW_BOT]) {
    if (!bot) continue;
    const me = (await callBot(bot, 'getMe', {}).catch(() => null)) as { result?: { username?: string } } | null;
    if (me?.result?.username) bot.username = me.result.username;
  }
  const explicit = process.env.TELEGRAM_WEBHOOK_URL;
  const render = process.env.RENDER_EXTERNAL_URL;
  const base = explicit ?? (render ? `${render.replace(/\/$/, '')}/telegram/webhook` : null);
  if (!base) { log('Telegram: нет TELEGRAM_WEBHOOK_URL/RENDER_EXTERNAL_URL — вебхук не трогаю (настройте вручную)'); return; }
  for (const bot of [OLD_BOT, NEW_BOT]) {
    if (!bot) continue;
    const url = bot.key === 'new' ? `${base.replace(/\/$/, '')}/new` : base;
    const res = (await callBot(bot, 'setWebhook', {
      url,
      secret_token: bot.secret,
      // callback_query — нажатия кнопок под сообщениями бота (напоминания, счета)
      allowed_updates: ['message', 'callback_query'],
    }).catch((e: unknown) => ({ ok: false, description: String(e) }))) as { ok?: boolean; description?: string };
    if (res.ok) {
      registered.add(bot.key);
      log(`Telegram: вебхук @${bot.username ?? bot.key} зарегистрирован → ${url}`);
      // кнопка-меню «Открыть» в чате бота — вход в приложение всегда под рукой
      await callBot(bot, 'setChatMenuButton', { menu_button: { type: 'web_app', text: 'Открыть', web_app: { url: APP_URL } } }).catch(() => undefined);
      await callBot(bot, 'setMyCommands', { commands: [
        { command: 'start', description: 'Начать' },
        { command: 'open', description: 'Не открывается приложение' },
      ] }).catch(() => undefined);
    } else {
      log(`Telegram: setWebhook @${bot.username ?? bot.key} не удался (${res.description ?? 'unknown'}) — проверьте URL/токен`);
    }
  }
}

async function callBot(bot: Bot, method: string, body: Record<string, unknown>) {
  // кому основной адрес не открывается — кнопки «открыть» в его чате через развилку (rememberFork)
  if (FORK_URL && body.reply_markup && typeof body.reply_markup === 'object' && Number(body.chat_id) > 0 && (await prefersFork(String(body.chat_id)))) {
    body = { ...body, reply_markup: viaFork(body.reply_markup) };
  }
  const res = await fetch(`${TG_API}/bot${bot.token}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(TG_TIMEOUT_MS),
  });
  return res.json();
}

/**
 * Кто пишет вне обработки обновления (уведомления, напоминания): группам — журнал ошибок,
 * хранилище медиа — прежний бот, он в них состоит; человеку — основной, если тот уже
 * начал с ним чат, иначе прежний.
 */
async function botFor(chatId: unknown): Promise<Bot | null> {
  if (!NEW_BOT || !OLD_BOT) return MAIN_BOT;
  const id = Number(chatId);
  if (!Number.isFinite(id) || id <= 0) return OLD_BOT;
  const u = await prisma.user.findUnique({ where: { telegramUserId: String(chatId) }, select: { mainBotChatAt: true } }).catch(() => null);
  return u?.mainBotChatAt ? NEW_BOT : OLD_BOT;
}

export async function tgCall(method: string, body: Record<string, unknown>) {
  const bot = botScope.getStore() ?? (await botFor(body.chat_id));
  if (!bot?.token) return { ok: false, skipped: true };
  return callBot(bot, method, body);
}

/**
 * Файл человеку от бота (журнал таблицей): sendDocument принимает файл только формой
 * multipart, а не JSON — поэтому отдельно от tgCall.
 */
export async function tgSendDocument(chatId: string, file: { name: string; bytes: Uint8Array; type: string }, caption?: string) {
  const bot = botScope.getStore() ?? (await botFor(chatId));
  if (!bot?.token) return { ok: false, skipped: true };
  const form = new FormData();
  form.append('chat_id', chatId);
  if (caption) form.append('caption', caption);
  form.append('document', new Blob([new Uint8Array(file.bytes)], { type: file.type }), file.name);
  const reply: TgReply & { skipped?: boolean } = await tgSendForm(bot.token, 'sendDocument', form);
  return reply;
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
    return ok(await inviteDto(c.tenantId, coach.id, coach.inviteVersion));
  });

  // «Сменить ссылку»: ссылка утекла или ушла не туда — старая и короткий код больше не работают.
  // Кто уже подключён, остаётся: меняется только вход для новых
  app.post('/telegram/invite/rotate', async (req) => {
    const c = await ctx(req);
    if (!c) return fail('AUTH_REQUIRED', 'login');
    if (c.role === 'client') return fail('FORBIDDEN', 'только для тренера');
    const coach = await prisma.coachProfile.findFirst({ where: { tenantId: c.tenantId } });
    if (!coach) return fail('NO_COACH_PROFILE', 'нет профиля тренера');
    const [fresh] = await prisma.$transaction([
      prisma.coachProfile.update({ where: { id: coach.id }, data: { inviteVersion: { increment: 1 } } }),
      prisma.coachInviteCode.deleteMany({ where: { coachId: coach.id } }),
    ]);
    return ok(await inviteDto(c.tenantId, coach.id, fresh.inviteVersion));
  });

  async function inviteDto(tenantId: string, coachId: string, version: number) {
    const code = makeInviteCode(coachId, version);
    return {
      code,
      // продиктовать вслух: клиент вводит его в «Я» → «Появился тренер?» / «Сменить тренера»
      spokenCode: await spokenInviteCode(tenantId, coachId),
      deeplink: `https://t.me/${botUsername()}?start=${code}`,
      // главный мини-апп (без /app): открывается по startapp, короткое имя не нужно.
      // /app требует named-mini-app «app» через /newapp — которого может не быть → ошибка у клиента.
      miniAppLink: `https://t.me/${botUsername()}?startapp=${code}`,
    };
  }

  // «Перейти» / «Остаться» на вопрос о смене тренера: только здесь человек реально уходит к новому
  onBotCallback('cs', async (q, payload) => {
    const at = payload.lastIndexOf(':');
    const code = payload.slice(0, at);
    if (at <= 0 || payload.slice(at + 1) !== 'y') {
      // «Перейти» могли уже нажать в приложении: тогда «всё как было» было бы неправдой
      const moved = at > 0 ? await switchDone(code, String(q.from.id)) : false;
      if (moved === true) {
        await closeButtons(q, 'Переход к этому тренеру уже сделан в приложении, поэтому кнопка ничего не меняет. Вернуться можно по ссылке прежнего тренера.');
        return 'Переход уже сделан';
      }
      await closeButtons(q, moved === false ? 'Хорошо, всё остаётся как было.' : 'Хорошо, по этой ссылке ничего не меняем.');
      return 'Без перехода';
    }
    const name = q.from.first_name?.trim() || 'Клиент';
    if (await inviteCodeFull(code)) {
      await closeButtons(q, 'У тренера сейчас нет свободных мест. Всё остаётся как было.');
      return 'Нет мест';
    }
    const res = await requestAttach(code, String(q.from.id), name, { consented: true, waitForBot: true });
    if (res.status !== 'attached') {
      await closeButtons(q, res.status === 'removed' ? 'По этой ссылке подключиться нельзя.' : res.status === 'taken' ? INVITE_TAKEN_TEXT : 'Ссылка уже не действует. Попроси тренера прислать новую.');
      return 'Не получилось';
    }
    await closeButtons(q, 'Готово: новый тренер подключён.');
    await tgCall('sendMessage', {
      chat_id: q.from.id,
      text: 'Открой приложение: новый тренер уже тебя видит.',
      reply_markup: { inline_keyboard: [[{ text: `▶ Открыть ${APP_NAME}`, web_app: { url: APP_URL } }]] },
    }).catch(() => undefined);
    return 'Готово';
  });

  // тренер отвечает, вернуть ли удалённого клиента: кнопка верит только самому тренеру этого кабинета
  onBotCallback('cr', async (q, payload) => {
    const [clientId, answer] = payload.split(':');
    const card = clientId ? await prisma.client.findUnique({ where: { id: clientId }, select: { tenantId: true, userId: true, coachId: true, fullName: true } }) : null;
    const me = await prisma.user.findUnique({ where: { telegramUserId: String(q.from.id) }, select: { id: true } });
    const mine = card && me
      ? await prisma.tenantMembership.findFirst({ where: { tenantId: card.tenantId, userId: me.id, role: { in: ['owner', 'coach'] }, status: 'active' } })
      : null;
    if (!card?.userId || !mine) return 'Кнопка устарела';
    if (answer !== 'y') {
      await closeButtons(q, 'Хорошо, клиент не подключится.');
      return 'Не возвращаем';
    }
    await prisma.tenantMembership.updateMany({ where: { tenantId: card.tenantId, userId: card.userId, status: 'removed' }, data: { status: 'left' } });
    const coach = await prisma.coachProfile.findFirst({ where: { tenantId: card.tenantId } });
    const client = await prisma.user.findUnique({ where: { id: card.userId }, select: { telegramUserId: true } });
    if (coach && client?.telegramUserId) {
      const code = makeInviteCode(coach.id, coach.inviteVersion);
      await tgCall('sendMessage', {
        chat_id: client.telegramUserId,
        text: 'Тренер согласен: можно вернуться. Нажми кнопку, чтобы подключиться.',
        reply_markup: { inline_keyboard: [[{ text: 'Подключиться', url: `https://t.me/${botUsername()}?start=${code}` }]] },
      }).catch(() => undefined);
    }
    await closeButtons(q, `Готово: ${card.fullName} может вернуться, бот прислал ссылку.`);
    return 'Готово';
  });

  // Приглашение конкретной карточки (клиент заведён вручную, ещё не в Setly): по этой ссылке
  // человек привязывается к своей карточке со всем, что тренер уже внёс
  app.get('/clients/:id/invite', async (req) => {
    const c = await ctx(req);
    if (!c) return fail('AUTH_REQUIRED', 'login');
    if (c.role === 'client') return fail('FORBIDDEN', 'только для тренера');
    const { id } = req.params as { id: string };
    const card = await prisma.client.findFirst({ where: { id, tenantId: c.tenantId }, select: { id: true, userId: true } });
    if (!card) return fail('CLIENT_NOT_FOUND', 'not found');
    if (card.userId) return ok({ connected: true });
    const code = makeClientInviteCode(card.id);
    return ok({ connected: false, code, deeplink: `https://t.me/${botUsername()}?start=${code}` });
  });

  // Bot webhook — handle /start with invite, and successful payments. У каждого бота свой
  // адрес и секрет; ответы внутри обработки уходят от того бота, которому написали.
  const webhook = (bot: Bot | null) => async (req: FastifyRequest, reply: FastifyReply) => {
    // Telegram шлёт секрет в этом заголовке. В production нужен всегда, а не только после своей
    // регистрации: секрет известен заранее, а setWebhook через воркер может и не удаться.
    // Без него «/start inv_… от чужого имени» уводил бы человека к чужому тренеру без клика.
    if (!webhookAllowed({
      production: PRODUCTION,
      registered: bot ? registered.has(bot.key) : false,
      expected: bot?.secret ?? hmacHex('tg-webhook'),
      got: req.headers['x-telegram-bot-api-secret-token'],
    })) {
      return reply.code(403).send(fail('FORBIDDEN', 'bad webhook secret'));
    }
    return bot ? botScope.run(bot, () => handleUpdate(bot, req)) : handleUpdate(null, req);
  };
  app.post('/telegram/webhook', webhook(OLD_BOT ?? MAIN_BOT));
  if (NEW_BOT) app.post(NEW_BOT.path, webhook(NEW_BOT));
  // публично: @адрес основного бота — подсказка «откройте в Telegram», ссылки «поделиться»
  app.get('/telegram/bot', async () => ok({ username: botUsername(), move: botMove() }));
  // свой: переезжает ли бот и начат ли уже чат с новым — для плашки «Подключите бота»
  app.get('/me/bot', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    const user = await prisma.user.findUnique({ where: { id: c.userId }, select: { mainBotChatAt: true, telegramUserId: true } });
    const move = botMove();
    return ok({ username: botUsername(), move, connected: !move || !user?.telegramUserId || Boolean(user.mainBotChatAt) });
  });

  async function handleUpdate(bot: Bot | null, req: FastifyRequest) {
    const update = (req.body ?? {}) as {
      message?: {
        message_id?: number; chat?: { id: number }; from?: { id: number; first_name?: string; last_name?: string }; text?: string; successful_payment?: unknown;
        photo?: BotPhotoMessage['photo']; caption?: string;
        reply_to_message?: { message_id?: number };
      };
      callback_query?: BotCallbackQuery;
    };
    const cq = update.callback_query;
    // написал или нажал кнопку основному боту — чат с ним есть, дальше уведомления от него
    if (bot?.key === 'new') await markMainBotChat(update.message?.from?.id ?? cq?.from?.id);
    if (cq?.id) {
      if (process.env.NODE_ENV === 'production' && req.headers['x-telegram-bot-api-secret-token'] !== (bot?.secret ?? hmacHex('tg-webhook'))) {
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
    // /id — вернуть chat_id текущего чата (для настройки чата тревог ALERT_TELEGRAM_CHAT_ID).
    // Фото и видео в Telegram-чат больше не складываем — они на нашем сервере (storage.ts)
    if (msg?.text && /^\/id(@|\s|$)/.test(msg.text)) {
      await tgCall('sendMessage', {
        chat_id: msg.chat?.id,
        text: `chat_id этого чата: ${msg.chat?.id}`,
      });
      return ok({ handled: 'id' });
    }
    // /open — вход запасным путём: с некоторыми VPN сервер в Москве не отвечает, и страница даже не
    // начинает грузиться, поэтому само приложение тут помочь не может (владелец 03.11.2026)
    if (msg?.text && /^\/open(@|\s|$)/.test(msg.text) && msg.chat?.id) {
      await tgCall('sendMessage', {
        chat_id: msg.chat.id,
        text: 'Приложение не открывается? Обычно дело в VPN. Открой этой кнопкой: это запасной вход, тренировки и данные те же.',
        reply_markup: openAppKeyboard('Открыть запасным путём', '/', MIRROR_URL),
      });
      return ok({ handled: 'open' });
    }
    // /baza_token <токен> — владелец подключает бота воронки «БАЗА» без входа на сервер (baza-bot.ts)
    const bazaTok = msg?.text ? /^\/baza_token(?:@\S+)?\s+(\S+)/.exec(msg.text) : null;
    if (bazaTok?.[1] && msg?.from?.id) {
      const { setBazaToken } = await import('./baza-bot.js');
      const text = await setBazaToken(String(msg.from.id), bazaTok[1], (m) => app.log.info(m));
      if (text) {
        if (msg.chat?.id && msg.message_id) await tgCall('deleteMessage', { chat_id: msg.chat.id, message_id: msg.message_id }).catch(() => undefined);
        await tgCall('sendMessage', { chat_id: msg.from.id, text });
        return ok({ handled: 'baza_token' });
      }
    }
    // /stats — сводка владельцу (кто пришёл, где застряли); остальным бот молчит про это
    if (msg?.text && /^\/stats(@|\s|$)/.test(msg.text) && msg.from?.id) {
      const { statsCommand } = await import('./analytics.js');
      const text = await statsCommand(String(msg.from.id));
      if (text) {
        // отвечаем в личный чат владельца, а не в чат из запроса: поддельный вебхук ничего не узнает
        await tgCall('sendMessage', { chat_id: msg.from.id, text, reply_markup: openAppKeyboard('Открыть статистику', '/admin') });
        return ok({ handled: 'stats' });
      }
    }
    if (msg?.text?.startsWith('/start')) {
      const param = msg.text.split(' ')[1] ?? '';
      const from = msg.from;
      // переезд: прежний бот к каждому ответу добавляет «мы теперь @новый» и кнопку туда
      // (с тем же кодом — приглашение сработает и там, а чат с новым ботом начнётся)
      const mv = bot?.key === 'old' ? botMove() : null;
      const moveNote = (text: string) => (mv ? `${text}\n\nТеперь мы — @${mv.to}. Нажмите «Перейти» и «Запустить» — напоминания и уведомления будут приходить оттуда.` : text);
      const moveRows = (rows: unknown[][]) => (mv ? [...rows, [{ text: `➡️ Перейти в @${mv.to}`, url: `https://t.me/${mv.to}?start=${param || 'moved'}` }]] : rows);
      // код модуля (вход на сайт: login_…) — отвечает сам модуль
      const startHandler = param.includes('_') ? startHandlers.get(param.slice(0, param.indexOf('_'))) : undefined;
      if (startHandler && from?.id && msg.chat?.id) {
        try {
          await startHandler({ chatId: msg.chat.id, from, param: param.slice(param.indexOf('_') + 1) });
        } catch (e) {
          app.log.error({ e, param }, 'bot start handler failed');
        }
        return ok({ handled: param.slice(0, param.indexOf('_')) });
      }
      if (param && from?.id) {
        // привязываем клиента СРАЗУ — тренер видит его ещё до открытия Mini App
        const full = await inviteCodeFull(param);
        const outcome = full ? null : await requestAttach(param, String(from.id), from.first_name ?? 'Клиент', { waitForBot: true });
        // у человека уже есть тренер или анкета — сначала спросить; пока не ответит, ничего не меняем
        if (outcome?.status === 'confirm') {
          await promptCoachSwitch(msg.chat?.id ?? from.id, String(from.id), outcome);
          return ok({ handled: 'invite-confirm' });
        }
        // удалённый тренером: сообщение ему и вопрос тренеру уже ушли (askCoachToReturn)
        if (outcome?.status === 'removed') return ok({ handled: 'invite-removed' });
        if (outcome?.status === 'taken') {
          await tgCall('sendMessage', { chat_id: msg.chat?.id, text: INVITE_TAKEN_TEXT });
          return ok({ handled: 'invite-taken' });
        }
        const attached = outcome?.status === 'attached' ? outcome : null;
        if (full) {
          // и тренеру скажем (attachOnce не звали — шлём сами)
          const invite = await resolveInviteCode(param);
          if (invite) await notifyCoachFull(invite.tenantId, from.first_name ?? 'Клиент').catch(() => undefined);
          await tgCall('sendMessage', {
            chat_id: msg.chat?.id,
            text: 'У тренера сейчас нет свободных мест в приложении. Мы сообщили ему — когда он освободит место, пришлёт ссылку ещё раз.',
          });
          return ok({ handled: 'invite-full' });
        }
        if (!attached && param.startsWith('inv_')) {
          // Раньше сюда проваливались в общее «Откройте приложение из меню бота» — то же
          // самое, что видит человек вообще без приглашения. Из меню приложение
          // открывается БЕЗ кода, поэтому клиента спрашивали «вы тренер или клиент»,
          // хотя он пришёл по ссылке тренера. Отличить одно от другого было нельзя —
          // ни клиенту, ни тренеру, ни по логам.
          await tgCall('sendMessage', {
            chat_id: msg.chat?.id,
            text: 'Ссылка-приглашение не сработала: она устарела или повреждена.\n\nПопроси тренера прислать новую — по ней ты привяжешься автоматически, ничего выбирать не придётся.',
          });
          return ok({ handled: 'invite-failed' });
        }
        if (attached) {
          const tenant = await prisma.tenant.findUnique({ where: { id: attached.tenantId } });
          await tgCall('sendMessage', {
            chat_id: msg.chat?.id,
            text: moveNote(`Тебя пригласил тренер (${tenant?.name ?? APP_NAME}). Всё готово, открой приложение`),
            reply_markup: {
              // web_app-кнопка открывает приложение напрямую (клиент уже привязан выше),
              // не завися от Main Mini App / ?startapp=. Код передаём ещё и в URL (?redeem=…):
              // если по какой-то причине привязка не прошла, приложение привяжет клиента само,
              // без ручного ввода ссылки — экран выбора роли для приглашённого не появится.
              inline_keyboard: moveRows([[{ text: `▶ Открыть ${APP_NAME}`, web_app: { url: `${APP_URL}?redeem=${encodeURIComponent(param)}` } }]]),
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
            // ссылка — на основного бота: при переезде человек сразу попадает к новому
            inline_keyboard: [[{ text: `▶ Открыть ${APP_NAME}`, url: `https://t.me/${botUsername()}?startapp=${param}` }]],
          },
        });
        return ok({ handled: 'referral' });
      }
      // «Позови друга» (referral.ts): та же дорога — код доводим до Mini App, там он и запомнится
      if (param.startsWith('fr_') && from?.id) {
        await tgCall('sendMessage', {
          chat_id: msg.chat?.id,
          text: `Тебя позвал друг в ${APP_NAME} 💪 Программа под тебя, веса и прогресс считаются сами. Проведёшь первую тренировку — вам обоим месяц Setly Pro.`,
          reply_markup: {
            inline_keyboard: [[{ text: `▶ Открыть ${APP_NAME}`, url: `https://t.me/${botUsername()}?startapp=${param}` }]],
          },
        });
        return ok({ handled: 'friend' });
      }
      // /start без кода. Такое бывает чаще, чем кажется: Telegram передаёт код только
      // при первом запуске бота ПО ССЫЛКЕ. Если человек уже запускал бота раньше и
      // просто нажал «Начать» ещё раз — код не придёт, и мы про приглашение не узнаем.
      //
      // Раньше здесь была одна фраза на все случаи: «Откройте приложение из меню бота».
      // Для уже привязанного клиента это лишний шаг, а для непривязанного — тупик:
      // из меню приложение открывается без кода и спрашивает роль.
      // Поэтому отвечаем по-разному и всегда даём кнопку, открывающую приложение.
      const openBtn = { inline_keyboard: moveRows([[{ text: `▶ Открыть ${APP_NAME}`, web_app: { url: APP_URL } }]]) };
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
          text: moveNote('С возвращением! Ваш тренер уже подключён — открывайте приложение.'),
          reply_markup: openBtn,
        });
      } else if (roles.length) {
        await tgCall('sendMessage', {
          chat_id: msg.chat?.id,
          text: moveNote('С возвращением! Открывайте кабинет.'),
          reply_markup: openBtn,
        });
      } else {
        await tgCall('sendMessage', {
          chat_id: msg.chat?.id,
          text: moveNote(
            `Добро пожаловать в ${APP_NAME} 💪\n\n` +
            'Если вас пригласил тренер — откройте ЕГО ссылку ещё раз, прямо из переписки. ' +
            'По ней вы привяжетесь автоматически, ничего выбирать не придётся.\n\n' +
            'Если вы сами тренер — открывайте приложение и заводите клиентов.',
          ),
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
    // текст — ответ в переписку с тренером (chat.ts). Пишет от имени человека, поэтому только
    // с настоящим секретом вебхука: поддельный вызов не должен писать за другого
    if (msg?.text && !msg.text.startsWith('/') && msg.chat?.id && msg.from?.id && textHandler) {
      if (process.env.NODE_ENV === 'production' && req.headers['x-telegram-bot-api-secret-token'] !== (bot?.secret ?? hmacHex('tg-webhook'))) {
        return fail('FORBIDDEN', 'bad webhook secret');
      }
      try {
        const handled = await textHandler({
          message_id: msg.message_id ?? 0, chat: msg.chat, from: msg.from, text: msg.text,
          replyTo: msg.reply_to_message?.message_id ?? null,
        });
        if (handled) return ok({ handled: 'text' });
      } catch (e) {
        app.log.error({ e }, 'bot text failed');
      }
    }
    if (msg?.successful_payment) {
      app.log.info({ payment: msg.successful_payment }, 'telegram successful_payment');
      return ok({ handled: 'payment' });
    }
    return ok({ handled: 'ignored' });
  }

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
