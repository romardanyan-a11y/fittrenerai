import crypto from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { prisma } from '@fit/db';
import { TG_API, TG_TIMEOUT_MS, tgCall, botUsername } from './telegram-bot.js';
import { adminIds } from './analytics.js';
import { benchTier, parseBench } from './baza-level.js';
import { BENCH_MINI_APP_HTML, PLAN_MINI_APP_HTML, parseLevelData, parseSiteStart, parseWidgetData } from './baza-widget.js';
import { validateInitData } from './init-data.js';
import { blue, green, h, list, paras, progress, quote, textFields, Html, type Text } from './baza-text.js';
import { ownsBook, sendBookFile, sendBookPreviews } from './baza-book.js';
import { GOAL_BUTTONS, STOP_REASONS, STOP_ROW, askGoal, consumePendingFemale, onPlanCallback, openPayFromApp, onPlanOwner, onPlanText, onWidgetQuery, planFromSite, planStats, planTributeStatus, runPlanJobs, sendLevelWidget, showLevelResult, startPlan, submitPlanAnswers } from './baza-shop.js';

/**
 * Воронка «БАЗА» (09.11.2026, владелец: «надо всю воронку продумать, как у топовых фитнес-блогеров»).
 * Отдельный бот Ромы @roma_baza_bot (BAZA_BOT_TOKEN), с Setly-пользователями не связан.
 *
 *   ролик → «БАЗА» в комменты (Instagram) или ссылка в профиле (TikTok, YouTube)
 *   → бот: PDF сразу и один вопрос кнопками: мышцы, жим или жир
 *   → личный план: первая неделя бесплатно, дальше оплата и письма (baza-shop.ts)
 *   → кто план не собирал: 4 письма за 8 дней: польза → история → книга «РОСТ» → ведение. Под каждым отписка
 *   → анкета на ведение (3 вопроса) → Роме в Telegram, он договаривается о созвоне.
 *
 * Тексты — голосом Ромы (claude/tg-voice.md: без длинных тире, коротко), истории — только из его банка.
 * Письма уходят из часового будильника (/cron/tick) около 12:00 по Москве; с пятницы 15:00 до
 * воскресенья ничего не шлём (суббота — день отдыха Ромы).
 *
 * Настройки: .env, иначе команды Ромы в чате с ботом (/set_book, /set_price, /set_bonus), иначе умолчания:
 *   BAZA_BOOK_URL         ссылка на оплату книги (Tribute). Пусто — кнопка «Хочу книгу» собирает желающих.
 *   BAZA_COACHING_PRICE   цена ведения в ₽ для анкеты. Пусто — «цену расскажу на созвоне».
 *   BAZA_OFFER_BONUS      бонус к книге на 72 часа (например, «лично разберу технику по видео»). Пусто — без срока.
 * PDF Рома присылает боту сам (документом из своего аккаунта) — бот запоминает file_id. Файл с «РОСТ» в имени или
 * подписи — книга: с этого момента она идёт внутри платного плана и отдельно не продаётся (baza-book.ts).
 */

/**
 * Токен: BAZA_BOT_TOKEN в .env или — если на сервер не зайти (09.11.2026: Рома в дороге, только телефон) —
 * командой владельца основному боту Setly «/baza_token <токен>»: проверяем getMe, кладём в BazaSetting.
 */
let TOKEN = (process.env.BAZA_BOT_TOKEN ?? '').trim();
export const bazaConfigured = () => Boolean(TOKEN);
const TOKEN_RE = /^\d{6,}:[A-Za-z0-9_-]{30,}$/;
async function loadToken() {
  if (TOKEN) return;
  const s = await prisma.bazaSetting.findUnique({ where: { key: 'bot_token' } }).catch(() => null);
  if (s?.value && TOKEN_RE.test(s.value)) TOKEN = s.value;
}
const SECRET = crypto.createHmac('sha256', process.env.INVITE_SECRET ?? 'dev-invite-secret').update('tg-baza').digest('hex').slice(0, 48);
const PRODUCTION = process.env.NODE_ENV === 'production';

const CHANNEL_URL = 'https://t.me/MardanyanRo';
const PDF_POST_URL = 'https://t.me/MardanyanRo/971';
const ROMA_URL = 'https://t.me/romardanyan';
/**
 * Книга, цена ведения, бонус: .env → настройка в базе (команды Ромы /set_book, /set_price, /set_bonus в чате с ботом)
 * → умолчание. Решения владельца 10.11.2026: ведение 20 000 ₽ в месяц, бонус 72 часа делаем.
 */
const DEFAULT_PRICE = '20 000';
const DEFAULT_BONUS = 'лично разберу технику жима по твоему видео';
let BOOK_URL = (process.env.BAZA_BOOK_URL ?? '').trim();
/** file_id книги «РОСТ». Есть файл — книга внутри плана, ссылка на отдельную оплату больше не показывается. */
let BOOK_FILE = '';
let COACH_PRICE = (process.env.BAZA_COACHING_PRICE ?? '').trim() || DEFAULT_PRICE;
let OFFER_BONUS = (process.env.BAZA_OFFER_BONUS ?? '').trim() || DEFAULT_BONUS;
const SETTINGS_TTL_MS = 60_000;
let settingsExpiresAt = 0;
let settingsLoad: Promise<void> | undefined;

function invalidateSettings() {
  settingsExpiresAt = 0;
  settingsLoad = undefined;
}

async function loadSettings() {
  if (Date.now() < settingsExpiresAt) return;
  if (settingsLoad) return settingsLoad;
  const refresh = prisma.bazaSetting.findMany({ where: { key: { in: ['book_url', 'book_file_id', 'coach_price', 'offer_bonus'] } } })
    .then((rows) => {
      if (settingsLoad !== refresh) return;
      const get = (k: string) => rows.find((r) => r.key === k)?.value?.trim();
      if (!process.env.BAZA_BOOK_URL?.trim()) BOOK_URL = get('book_url') ?? '';
      BOOK_FILE = get('book_file_id') ?? '';
      if (!process.env.BAZA_COACHING_PRICE) COACH_PRICE = get('coach_price') || DEFAULT_PRICE;
      if (!process.env.BAZA_OFFER_BONUS) {
        const b = get('offer_bonus');
        OFFER_BONUS = b === '-' ? '' : (b || DEFAULT_BONUS);
      }
      settingsExpiresAt = Date.now() + SETTINGS_TTL_MS;
    })
    .catch(() => undefined)
    .finally(() => { if (settingsLoad === refresh) settingsLoad = undefined; });
  settingsLoad = refresh;
  return refresh;
}

type Markup = { inline_keyboard: Array<Array<Record<string, unknown>>> };

export const BAZA_WIDGET_TIMEOUT_MS = 4_000;

async function call(method: string, body: Record<string, unknown>, timeoutMs = TG_TIMEOUT_MS): Promise<{ ok?: boolean; description?: string; error_code?: number; result?: unknown }> {
  if (!TOKEN) return { ok: false, description: 'no token' };
  const startedAt = performance.now();
  try {
    const res = await fetch(`${TG_API}/bot${TOKEN}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    return await res.json() as Promise<{ ok?: boolean; description?: string; error_code?: number }>;
  } finally {
    const elapsedMs = Math.round(performance.now() - startedAt);
    if (elapsedMs >= 2_000) console.warn('slow baza Telegram call', { method, elapsedMs });
  }
}

/** effect — анимация на весь экран при получении (EFFECT). */
async function say(chatId: string | number, text: Text, markup?: Markup, effect?: string) {
  const send = (t: Text, extra: Record<string, unknown> = {}) => call('sendMessage', { chat_id: chatId, ...textFields('text', t), disable_web_page_preview: true, ...(markup ? { reply_markup: markup } : {}), ...extra });
  let r = await send(text, effect ? { message_effect_id: effect } : {});
  // Telegram не принял эффект или разметку: человек всё равно должен получить сообщение
  if (r.error_code === 400 && effect) r = await send(text);
  if (r.error_code === 400 && typeof text !== 'string') {
    console.warn('baza formatted message rejected', { description: r.description });
    r = await send(text.plain);
  }
  return r;
}
/** 🎉: оплата прошла. */
export const EFFECT_PARTY = '5046509860389126442';

const CARDS = join(dirname(fileURLToPath(import.meta.url)), '..', 'assets', 'rost', 'bot');
export type BotCard = 'goal' | 'menu' | 'level' | 'story' | 'coach';
/** file_id картинок этого запуска: второй раз файл не загружаем. */
const cardIds = new Map<BotCard, string>();
/** Картинка с подписью и кнопками. Не ушла — тот же текст обычным сообщением. */
async function sayCard(chatId: string | number, card: BotCard, text: Text, markup?: Markup) {
  const known = cardIds.get(card);
  const fields = { chat_id: String(chatId), ...textFields('caption', text) };
  const r = await (known
    ? call('sendPhoto', { ...fields, photo: known, ...(markup ? { reply_markup: markup } : {}) })
    : uploadCard(card, fields, markup)
  ).catch((error: unknown) => ({ ok: false, description: String(error), error_code: 0, result: undefined }));
  if (r.ok) {
    const id = (r.result as { photo?: Array<{ file_id?: string }> } | undefined)?.photo?.at(-1)?.file_id;
    if (id) cardIds.set(card, id);
    return r;
  }
  if (r.error_code === 403) return r;
  console.warn('baza card failed', { card, description: r.description });
  cardIds.delete(card);
  return say(chatId, text, markup);
}
async function uploadCard(card: BotCard, fields: Record<string, string>, markup?: Markup) {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.set(k, v);
  if (markup) form.set('reply_markup', JSON.stringify(markup));
  form.set('photo', new Blob([new Uint8Array(readFileSync(join(CARDS, `${card}.jpg`)))], { type: 'image/jpeg' }), `${card}.jpg`);
  const res = await fetch(`${TG_API}/bot${TOKEN}/sendPhoto`, { method: 'POST', body: form, signal: AbortSignal.timeout(Math.max(TG_TIMEOUT_MS, 30_000)) });
  return await res.json() as Awaited<ReturnType<typeof call>>;
}

export function bazaApiBase(): string {
  const hook = (process.env.TELEGRAM_WEBHOOK_URL ?? '').trim();
  if (hook) return hook.replace(/\/telegram\/webhook\/?$/, '');
  return 'https://setlyfit.ru/api';
}
const BENCH_APP = '/telegram/baza/bench';
const PLAN_APP = '/telegram/baza/plan';
export const benchAppButton = (text: string): Markup => ({
  inline_keyboard: [[{ text, web_app: { url: `${bazaApiBase()}${BENCH_APP}` } }]],
});

/** Для baza-shop.ts («Система жима»): тот же бот, те же сообщения Роме. */
export const bazaCall = call;
export const bazaSay = say;
export const bazaSayCard = sayCard;
export const bazaTellRoma = (text: string) => tellRoma(text);
export const bazaToken = () => TOKEN;
export const bazaOwner = (id: number | string) => isOwner(id);

/** Сообщение Роме — через основной бот Setly в чат тревог (он у Ромы уже открыт). */
async function tellRoma(text: string) {
  const message = `🔥 БАЗА-бот\n${text}`;
  const chat = process.env.ALERT_TELEGRAM_CHAT_ID;
  if (chat) {
    const sent = await tgCall('sendMessage', { chat_id: chat, text: message, disable_web_page_preview: true }).catch(() => null);
    if (sent?.ok) return;
  }
  const owner = adminIds()[0];
  if (owner) await say(owner, message).catch(() => undefined);
}

const who = (l: { firstName: string | null; username: string | null; tgId: string }) =>
  `${l.firstName ?? 'без имени'}${l.username ? ` @${l.username}` : ''} (id ${l.tgId})`;

/* ------------------------------- время ------------------------------- */

const MSK_MS = 3 * 3600_000;
/** Момент: такой-то день от `from` в 12:00 по Москве; суббота → воскресенье. */
export function slotAfter(from: Date, days: number): Date {
  const msk = new Date(from.getTime() + MSK_MS);
  const d = new Date(Date.UTC(msk.getUTCFullYear(), msk.getUTCMonth(), msk.getUTCDate() + days, 12, 0, 0) - MSK_MS);
  const dow = new Date(d.getTime() + MSK_MS).getUTCDay();
  return dow === 6 ? new Date(d.getTime() + 86400_000) : d;
}
/** С пятницы 15:00 до конца субботы по Москве — не пишем. */
export function restTime(now: Date): boolean {
  const msk = new Date(now.getTime() + MSK_MS);
  const dow = msk.getUTCDay();
  return dow === 6 || (dow === 5 && msk.getUTCHours() >= 15);
}

/* ------------------------------- тексты ------------------------------- */

const setlyButton = () => ({ text: 'Открыть Setly', url: `https://t.me/${botUsername()}?start=src_baza` });

const PLAN_BUTTON = blue({ text: '📋 Собрать мой план', callback_data: 'b:plan' });

function bookButton(): Record<string, string> {
  return BOOK_URL ? green({ text: '💳 Купить книгу в Tribute', url: BOOK_URL }) : { text: 'Хочу книгу', callback_data: 'b:book' };
}

/** Письмо про книгу: 4-й день цепочки и ответ на «книга» / «РОСТ» / /book / ?start=rost (11.11.2026). */
function bookOffer(): [Html, Markup] {
  if (BOOK_FILE) {
    return [paras(
      h`<b>Всё, что я знаю про зал, собрал в «РОСТ»</b> 📘\nот первых 60 кг до 205 без химии`,
      quote(list(['тест, который сам откроет твою страницу', '8 программ, открываются в Setly одной кнопкой', 'техника 18 упражнений и еда без лишнего', 'мой путь к 205: что работало и где я сам ошибался'], '✅')),
      h`отдельно книгу не продаю. <b>она идёт вместе с планом</b> под твои цифры, доплачивать не надо\n\n🎁 первую неделю плана покажу бесплатно`,
    ), { inline_keyboard: [[PLAN_BUTTON]] }];
  }
  return [paras(
    h`<b>Всё, что я знаю про зал, собрал в книгу «РОСТ»</b> 📘\nот первой тренировки до 205 без химии`,
    quote(list(['тест, который покажет твой уровень и с какой главы начать', '8 готовых программ на 12 недель, открываются в Setly одной кнопкой', 'мой путь к 205: что работало и где я сам ошибался'], '✅')),
    BOOK_URL
      ? h`<b>1 390 ₽.</b> Кнопка откроет оплату в Tribute. После оплаты книга придёт в Telegram.`
      : 'Оплата сейчас недоступна. Нажми «Хочу книгу», если хочешь оставить заявку.',
    h`если потом захочешь личное ведение, цену книги засчитаю в первый месяц${BOOK_URL && OFFER_BONUS ? `\nкто возьмёт в ближайшие 72 часа: ${OFFER_BONUS} 🤝` : ''}`,
  ), { inline_keyboard: [[bookButton()]] }];
}

/** «книга», «книгу», «РОСТ», /book — человек просит книгу сам. */
export function asksForBook(text: string): boolean {
  const t = text.toLowerCase().replace(/[«»"'!.,?\s]/g, '');
  return /^\/book(@\w+)?$/.test(t) || ['книга', 'книгу', 'рост', 'хочукнигу', 'книгарост'].includes(t);
}

/** «уровень», «где я», «сравни», /level — показать расчёт жима ещё раз. */
export function asksForLevel(text: string): boolean {
  const t = text.toLowerCase().replace(/[«»"'!.,?\s]/g, '');
  return /^\/level(@\w+)?$/.test(t) || ['уровень', 'мойуровень', 'гдея', 'сравни', 'сравнисебя', 'узнатьуровень', 'калькулятор'].includes(t);
}

/** «ведение», /coach — анкета на личное ведение (упомянуто на последней странице PDF). */
export function asksForCoach(text: string): boolean {
  const t = text.toLowerCase().replace(/[«»"'!.,?\s]/g, '');
  return /^\/coach(@\w+)?$/.test(t) || ['ведение', 'личноеведение', 'хочувведение', 'наставничество', 'личныйтренер'].includes(t);
}

const BENCH_EXAMPLE = 'вес 80 жим 100 на 5';
const WELCOME = paras(h`<b>Привет, это Рома</b> 🤝`, h`Держи <b>БАЗУ</b>, внутри:`, quote(h`📌 10 правил, которые я бы хотел знать в 15 лет\n🗓 программа на 12 недель`));
const isBenchSource = (source: string) => /^lvl_(ig|tt|yt|tg)$/.test(source);

/** Письма тем, кто взял «БАЗУ», но план не собирал: день от старта и текст. null — пропустить. */
interface Step { day: number; card?: BotCard; build: (l: LeadRow) => [Text, Markup?] | null }
type LeadRow = Awaited<ReturnType<typeof prisma.bazaLead.findFirstOrThrow>>;
const withStop = (...rows: Markup['inline_keyboard']): Markup => ({ inline_keyboard: [...rows, STOP_ROW] });

export const STEPS: Step[] = [
  // 1 — польза и тот же вопрос про цель
  { day: 1, build: () => [paras(
    h`<b>Правило 2 из БАЗЫ ломают почти все</b>\nделают каждый подход до отказа`,
    quote(h`оставляй <b>1-2 повтора в запасе</b>. мышцы растут почти так же, а на следующую тренировку приходишь живым 💪`),
    h`<b>а что тебе сейчас важнее?</b>\nсоберу план под тебя, первую неделю отдам бесплатно`,
  ), withStop(...GOAL_BUTTONS.inline_keyboard)] },
  // 2 — история
  { day: 3, card: 'story', build: () => [paras(
    h`<b>В 10 классе я жал 140. И потом больше года ни килограмма</b> 😅`,
    'тренировался как попало, каждый раз до максимума',
    h`а потом взял нормальную программу, где вес и повторы меняются по плану. <b>+10 кг за две недели</b>`,
    quote(h`по факту мне не хватало не силы, а <b>системы</b>. сейчас жму 205`),
  ), withStop([PLAN_BUTTON], [{ text: 'Мой канал', url: CHANNEL_URL }])] },
  // 3 — книга (кто уже сам попросил её, письмо не получает)
  { day: 5, build: (l) => {
    if (l.boughtAt || l.wantsBookAt) return null;
    const [text, markup] = bookOffer();
    return [text, withStop(...markup.inline_keyboard)];
  } },
  // 4 — ведение
  { day: 8, build: (l) => l.coachStage ? null
    : [paras(
      h`<b>Последнее от меня в боте</b> 🙏\nесли хочешь, чтобы я вёл тебя лично:`,
      quote(list(['программа под тебя', 'разбор техники по видео', 'правки каждую неделю по твоим цифрам'], '✅')),
      h`Дениса я так довёл <b>с 70 до 100 в жиме за 2 месяца</b>`,
      'жми кнопку, задам 3 вопроса и созвонимся на 20 минут. веду сам, поэтому мест мало',
    ), withStop([blue({ text: '🤝 Хочу в ведение', callback_data: 'b:coach' })])] },
];

/* ------------------------------- PDF ------------------------------- */

async function setting(key: string): Promise<string | null> {
  const s = await prisma.bazaSetting.findUnique({ where: { key } }).catch(() => null);
  return s?.value ?? null;
}

/** file_id книги «РОСТ»; пусто — книга ещё продаётся отдельно. */
export const bazaBookFile = async () => { await loadSettings(); return BOOK_FILE; };

/** Цена личного ведения в месяц, как в анкете. */
export const bazaCoachPrice = async () => { await loadSettings(); return COACH_PRICE; };

/** «БАЗА»: общий бесплатный файл, его же получает тот, кто пришёл за уровнем жима. */
export const bazaSendFree = (chatId: string | number) => sendPdf(chatId);

async function sendPdf(chatId: string | number) {
  const fileId = await setting('pdf_file_id');
  if (fileId) {
    const r = await call('sendDocument', { chat_id: chatId, document: fileId, ...textFields('caption', WELCOME) }).catch(() => null);
    if (r?.ok) return;
  }
  await say(chatId, WELCOME, { inline_keyboard: [[{ text: 'Открыть PDF', url: PDF_POST_URL }]] });
}



/* ------------------------------- обработка ------------------------------- */

interface TgUser { id: number; first_name?: string; username?: string }
interface Update {
  message?: { message_id?: number; chat?: { id: number }; from?: TgUser; text?: string; caption?: string; document?: { file_id: string; file_name?: string }; video_note?: { file_id: string } };
  callback_query?: { id: string; from: TgUser; data?: string; message?: { message_id: number; chat: { id: number }; reply_markup?: { inline_keyboard: Array<Array<{ url?: string }>> } } };
  my_chat_member?: { from: TgUser; new_chat_member?: { status?: string } };
  /** HTML-виджет «Система жима» прислал ответы (Bot API 10.4) */
  widget_query?: { id: string; from: TgUser; data?: string; chat?: { id: number }; message_id?: number };
}

const isOwner = (id: number | string | undefined) => id != null && adminIds().includes(String(id));

function sourceFrom(text: string): string {
  const p = text.split(/\s+/)[1] ?? '';
  const v = p.replace(/^src_/, '').replace(/^rost_?/, '').toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 20);
  return v || (/^rost/.test(p) ? 'rost' : 'direct');
}
/** ?start=rost или ?start=rost_ig — человек пришёл за книгой. */
const startWantsBook = (text: string) => /^rost/i.test(text.split(/\s+/)[1] ?? '');
/** ?start=plan — сразу анкета «Системы жима» (ссылка из поста или последней страницы «Сильного жима»). */
const startWantsPlan = (text: string) => /^plan/i.test(text.split(/\s+/)[1] ?? '');
/** ?start=lvl_ig — сразу расчёт уровня жима, без повторной БАЗЫ. */
const startWantsLevel = (text: string) => /^lvl/i.test(text.split(/\s+/)[1] ?? '');
/** ?start=app_pay — кнопка «Открыть весь план» в приложении: сразу к оплате последнего собранного плана. */
const startFromApp = (text: string) => /^app_pay$/i.test(text.split(/\s+/)[1] ?? '');
/** ?start=coach — сразу анкета на личное ведение. */
const startWantsCoach = (text: string) => /^coach/i.test(text.split(/\s+/)[1] ?? '');
/** «система», «программа», /plan — человек сам просит программу под себя. */
export function asksForPlan(text: string): boolean {
  const t = text.toLowerCase().replace(/[«»"'!.,?\s]/g, '');
  return /^\/plan(@\w+)?$/.test(t) || ['система', 'системажима', 'программа', 'хочупрограмму'].includes(t);
}

/** Показать книгу тому, кто попросил сам; отметить и сказать Роме один раз. */
async function sendBook(chatId: number, lead: { id: string; wantsBookAt: Date | null } & Parameters<typeof who>[0]) {
  await loadSettings();
  if (BOOK_FILE && await ownsBook(lead.tgId)) {
    await sendBookFile(chatId, 'держи «РОСТ» 📘').catch(async (e: unknown) => {
      void tellRoma(`⚠️ книга «РОСТ» не ушла (id ${lead.tgId}): ${String(e).slice(0, 200)}`);
      await say(chatId, 'файл сейчас не отправился. Рома уже знает, пришлёт сам');
    });
    return;
  }
  if (BOOK_FILE) await sendBookPreviews(chatId);
  await say(chatId, ...bookOffer());
  if (!lead.wantsBookAt) {
    await prisma.bazaLead.update({ where: { id: lead.id }, data: { wantsBookAt: new Date() } });
    const n = await prisma.bazaLead.count({ where: { wantsBookAt: { not: null } } });
    void tellRoma(`📘 открыл книгу: ${who(lead)} · всего ${n}`);
  }
}

async function startCoaching(chatId: number, lead: { id: string }) {
  await prisma.bazaLead.update({ where: { id: lead.id }, data: { coachStage: 'q1' } });
  await sayCard(chatId, 'coach', paras(progress(1, 3), h`<b>Какая у тебя цель на ближайшие 3 месяца?</b>\nнапиши своими словами`));
}

async function ensureLead(from: TgUser, source = 'direct') {
  return prisma.bazaLead.upsert({
    where: { tgId: String(from.id) },
    create: {
      tgId: String(from.id), firstName: from.first_name ?? null, username: from.username ?? null,
      source, step: 1, nextAt: slotAfter(new Date(), STEPS[0]?.day ?? 1),
    },
    update: { blockedAt: null },
  });
}

async function showMenu(chatId: number) {
  await loadSettings();
  const book = BOOK_FILE ? 'всё, что я знаю про зал, идёт вместе с планом' : '8 готовых программ и объяснение, как прогрессировать';
  await sayCard(chatId, 'menu', paras(
    h`<b>С чего начнём?</b>`,
    h`📋 <b>План под тебя</b>\nмышцы, жим или жир. первая неделя бесплатно`,
    h`📖 <b>Книга «РОСТ»</b>\n${book}`,
    h`🤝 <b>Личное ведение</b>\nя сам слежу за твоим прогрессом и правлю план`,
  ), { inline_keyboard: [
    [PLAN_BUTTON],
    [{ text: '🏋️ Узнать мой уровень в жиме', callback_data: 'b:calculator' }],
    [{ text: '📘 Скачать «БАЗУ»', callback_data: 'b:pdf' }],
    [{ text: '📖 Книга «РОСТ»', callback_data: 'b:openbook' }],
    [{ text: '🤝 Личное ведение', callback_data: 'b:coach' }],
  ] });
}

/** afterLevel: человек начал с «вес и жим» и уже получил результат и предложение. */
async function onStart(chatId: number, from: TgUser, text: string, afterLevel = false) {
  const wantsPlan = startWantsPlan(text);
  const startedAt = performance.now();
  const existing = await prisma.bazaLead.findUnique({ where: { tgId: String(from.id) } });
  const elapsedMs = Math.round(performance.now() - startedAt);
  if (wantsPlan && elapsedMs >= 2_000) console.warn('slow baza plan lead lookup', { elapsedMs });
  const site = parseSiteStart(text.split(/\s+/)[1] ?? '');
  const source = site?.source ?? sourceFrom(text);
  const wantsBench = startWantsLevel(text) || isBenchSource(source);
  const wantsBook = startWantsBook(text);
  const wantsCoach = startWantsCoach(text);
  if (existing) {
    // Повторный вход открывает выбранный раздел или меню, цепочка продолжается.
    if (existing.blockedAt) await prisma.bazaLead.update({ where: { id: existing.id }, data: { blockedAt: null } });
    if (startFromApp(text) && await openPayFromApp(chatId, existing.tgId)) return;
    if (site) await planFromSite(chatId, from, site);
    else if (wantsPlan) await startPlan(chatId, from, existing.benchInput);
    else if (wantsCoach) await startCoaching(chatId, existing);
    else if (wantsBook) await sendBook(chatId, existing);
    else if (wantsBench) await sendLevelWidget(chatId);
    else await showMenu(chatId);
    return;
  }
  const now = new Date();
  const lead = await prisma.bazaLead.create({ data: {
    tgId: String(from.id), firstName: from.first_name ?? null, username: from.username ?? null,
    source, step: 1, nextAt: slotAfter(now, STEPS[0]?.day ?? 1),
  } });
  void prisma.bazaLead.count()
    .then((total) => tellRoma(`новый: ${who(lead)} · источник ${lead.source} · всего ${total}`))
    .catch(() => tellRoma(`новый: ${who(lead)} · источник ${lead.source}`));

  if (site) { await planFromSite(chatId, from, site); return; }
  if (wantsBench) { await sendLevelWidget(chatId); return; }
  if (wantsCoach) { await startCoaching(chatId, lead); return; }
  if (wantsPlan) {
    await startPlan(chatId, from, lead.benchInput);
    return;
  }
  await sendPdf(chatId);
  if (wantsBook) { await sendBook(chatId, lead); return; }
  // 23.12.2026: после «БАЗЫ» один вопрос, что человеку нужно, вместо расчёта жима для всех подряд
  if (!afterLevel) await askGoal(chatId, 'в БАЗЕ программа одна на всех');
}

async function onCallback(q: NonNullable<Update['callback_query']>) {
  const data = q.data ?? '';
  if (data.startsWith('p:')) { await onPlanCallback(q); return; }
  const chatId = q.message?.chat.id ?? q.from.id;
  const lead = await prisma.bazaLead.findUnique({ where: { tgId: String(q.from.id) } });
  const answer = (text?: string) => call('answerCallbackQuery', { callback_query_id: q.id, ...(text ? { text } : {}) }).catch(() => undefined);
  const dropButtons = () => q.message && call('editMessageReplyMarkup', { chat_id: chatId, message_id: q.message.message_id, reply_markup: { inline_keyboard: [] } }).catch(() => undefined);
  if (!lead) { await answer('Нажми /start'); return; }

  const [, kind, value] = data.split(':');
  if (kind === 'menu') { void answer(); await showMenu(chatId); return; }
  if (kind === 'pdf') { void answer(); await sendPdf(chatId); return; }
  if (kind === 'calculator') { void answer(); await sendLevelWidget(chatId); return; }
  if (kind === 'plan') { void answer(); await startPlan(chatId, q.from, lead.benchInput); return; }
  if (kind === 'openbook') { void answer(); await sendBook(chatId, lead); return; }
  // кнопки старой анкеты в давних чатах: стаж и цель
  if (kind === 'lvl') {
    void answer(); void dropButtons();
    await prisma.bazaLead.update({ where: { id: lead.id }, data: { level: value } });
    await askGoal(chatId);
    return;
  }
  if (kind === 'goal') {
    void answer(); void dropButtons();
    await startPlan(chatId, q.from, lead.benchInput, value === 'bench' || value === 'fat' ? value : 'mass');
    return;
  }
  if (kind === 'stop') {
    void answer(); void dropButtons();
    await prisma.bazaLead.update({ where: { id: lead.id }, data: { stoppedAt: new Date() } });
    await say(chatId, STOPPED);
    return;
  }
  if (kind === 'did') {
    void answer(); void dropButtons();
    await say(chatId, value === 'yes'
      ? h`<b>Красава</b> 💪 запиши веса сегодня же, пока помнишь\n\n${quote(h`на следующей неделе попробуй добавить <b>повтор или 2,5 кг</b>`)}\nя записываю в Setly, это моё бесплатное приложение`
      : h`<b>Ничего, она никуда не денется</b> 👊\nпервая тренировка самая лёгкая, просто дойди до зала`, value === 'yes' ? { inline_keyboard: [[setlyButton()]] } : undefined);
    return;
  }
  const reason = kind === 'why' ? STOP_REASONS[value ?? ''] : undefined;
  if (reason) {
    void answer(); void dropButtons();
    await prisma.bazaLead.update({ where: { id: lead.id }, data: { stopReason: value } });
    void tellRoma(`🤔 что остановило: «${reason.button}» · ${who(lead)}`);
    await say(chatId, reason.reply, reason.next ? { inline_keyboard: [[{ text: reason.next, callback_data: 'p:start:any' }]] } : undefined);
    return;
  }
  if (kind === 'book') {
    void answer(); void dropButtons();
    await loadSettings();
    if (BOOK_FILE || BOOK_URL) { await sendBook(chatId, lead); return; }
    if (!lead.wantsBookAt) {
      await prisma.bazaLead.update({ where: { id: lead.id }, data: { wantsBookAt: new Date() } });
      const n = await prisma.bazaLead.count({ where: { wantsBookAt: { not: null } } });
      void tellRoma(`хочет книгу: ${who(lead)} · всего желающих ${n}`);
    }
    await say(chatId, 'Записал твою заявку 🤝 Здесь можно проверить, появилась ли оплата: /book');
    return;
  }
  if (kind === 'coach') {
    void answer();
    void dropButtons();
    await startCoaching(chatId, lead);
    return;
  }
  if (kind === 'price') {
    void answer(); void dropButtons();
    if (value === 'yes') {
      await prisma.bazaLead.update({ where: { id: lead.id }, data: { coachStage: 'done', coachAt: new Date() } });
      await say(chatId, h`<b>Супер</b> 🔥\nнапишу тебе сам в течение дня, договоримся о времени созвона`);
      await tellRoma(`хочет в ВЕДЕНИЕ, готов созвониться: ${who(lead)}\nцель: ${lead.coachGoal ?? '—'}\nне сработало: ${lead.coachTried ?? '—'}${lead.username ? `\nнаписать: https://t.me/${lead.username}` : '\nника нет — напиши ему через бота: /msg ' + lead.tgId + ' текст'}`);
    } else {
      await prisma.bazaLead.update({ where: { id: lead.id }, data: { coachStage: 'declined' } });
      await loadSettings();
      if (BOOK_FILE) await say(chatId, h`<b>Понимаю, всё ок</b> 🤝\nтогда начни с плана под твои цифры. внутри и книга «РОСТ» со всеми программами\n\n${quote('первую неделю покажу бесплатно, а цену плана засчитаю, если потом придёшь в ведение')}`, { inline_keyboard: [[PLAN_BUTTON]] });
      else await say(chatId, 'понимаю, все ок 🤝\nтогда начни с книги, там все программы, а ее цену я засчитаю, если потом придешь в ведение', { inline_keyboard: [[bookButton()]] });
      await tellRoma(`анкета на ведение: «пока дорого» · ${who(lead)}\nцель: ${lead.coachGoal ?? '—'}`);
    }
    return;
  }
  await answer('Кнопка устарела');
}

const STOPPED = h`<b>Понял, про программы больше не пишу</b> 🤝\nБАЗА остаётся у тебя, остальное всегда в /menu`;
/** «стоп», «отписаться», /stop — то же, что кнопка под письмом. */
const asksToStop = (text: string) => /^(?:\/stop(?:@\w+)?|стоп|отпишись|отписаться|отписка)[.!]?$/i.test(text.trim());

/** «вес и жим» текстом: карточка уровня и предложение. */
async function replyLevel(chatId: number, text: string, whoText: string): Promise<boolean> {
  const input = parseBench(text);
  if (!input) return false;
  if (!input.female) {
    const chosenFemale = consumePendingFemale(String(chatId));
    if (chosenFemale != null) input.female = chosenFemale;
  }
  await showLevelResult(chatId, input);
  void tellRoma(`📊 ${whoText} прислал${input.female ? 'а' : ''} вес и жим: «${text.slice(0, 200)}», бот ответил уровнем`);
  return true;
}

async function onText(chatId: number, from: TgUser, text: string) {
  // идёт анкета «Системы жима» и ждём «вес и жим» — это ответ анкете, а не вопрос про уровень
  if (await onPlanText(chatId, String(from.id), text)) return;
  const lead = await prisma.bazaLead.findUnique({ where: { tgId: String(from.id) } });
  if (!lead) {
    // первым сообщением прислал «вес и жим» — сначала ответ, потом БАЗА и вопросы
    const got = await replyLevel(chatId, text, `${from.first_name ?? 'новый'}${from.username ? ` @${from.username}` : ''} (id ${from.id})`);
    await onStart(chatId, from, '/start', got);
    const b = got ? parseBench(text) : null;
    if (b) await prisma.bazaLead.updateMany({ where: { tgId: String(from.id) }, data: {
      benchInput: `${b.bw}:${b.weight}:${Math.min(10, b.reps)}${b.female ? ':f' : ''}`, benchTier: benchTier(b), goal: 'bench', levelFileAt: new Date(),
    } });
    return;
  }
  if (lead.coachStage === 'q1') {
    await prisma.bazaLead.update({ where: { id: lead.id }, data: { coachGoal: text.slice(0, 1000), coachStage: 'q2' } });
    await say(chatId, paras(progress(2, 3), h`<b>Что уже пробовал за последний год и почему не сработало?</b>`));
    return;
  }
  if (lead.coachStage === 'q2') {
    await prisma.bazaLead.update({ where: { id: lead.id }, data: { coachTried: text.slice(0, 1000), coachStage: 'q3' } });
    await loadSettings();
    const price = COACH_PRICE
      ? h`ведение стоит <b>${COACH_PRICE} ₽ в месяц</b>\n<b>Готов обсудить?</b>`
      : h`ведение платное, цену и формат расскажу на созвоне\n<b>Готов созвониться?</b>`;
    await say(chatId, paras(progress(3, 3), price), { inline_keyboard: [[green({ text: '🤝 Да, давай созвонимся', callback_data: 'b:price:yes' })], [{ text: 'пока дорого', callback_data: 'b:price:no' }]] });
    return;
  }
  // «вес и жим» из роликов серии «Сколько — это сильно?» — отвечаем сами, Роме для сведения
  if (await replyLevel(chatId, text, who(lead))) return;
  // одно число: непонятно, вес это или жим. переспрашиваем, а не теряем человека
  const alone = /^\D{0,12}(\d{2,3})\s*(?:кг|kg)?\D{0,3}$/i.exec(text);
  if (alone && Number(alone[1]) >= 30 && Number(alone[1]) <= 350) {
    await say(chatId, h`<b>${alone[1]} это вес или жим?</b>\nнапиши оба числа, сначала свой вес, потом жим. например: <code>80 100</code>`);
    return;
  }
  // всё остальное — Роме лично
  void tellRoma(`💬 ${who(lead)} пишет:\n${text.slice(0, 1500)}${lead.username ? '' : `\nответить: /msg ${lead.tgId} текст (в чате с БАЗА-ботом)`}`);
  await say(chatId, h`<b>Передал Роме</b>, он ответит сам 🤝`);
}

/** Команды Ромы в чате с этим ботом. */
async function onOwner(chatId: number, msg: NonNullable<Update['message']>): Promise<boolean> {
  if (msg.text && await onPlanOwner(chatId, msg.text, msg.message_id)) return true;
  if (msg.video_note) {
    const key = 'plan_video_note';
    const value = msg.video_note.file_id;
    await prisma.bazaSetting.upsert({ where: { key }, create: { key, value }, update: { value } });
    await say(chatId, 'Кружок сохранён ✅ Будет идти перед оплатой плана. Убрать: /clear_plan_video');
    return true;
  }
  if (/^\/clear_plan_video(?:@\w+)?$/.test(msg.text?.trim() ?? '')) {
    await prisma.bazaSetting.deleteMany({ where: { key: 'plan_video_note' } });
    await say(chatId, 'Кружок убран.');
    return true;
  }
  const reviews = /^\/set_plan_reviews(?:@\w+)?(?:\s+([\s\S]*))?$/.exec(msg.text?.trim() ?? '');
  if (reviews) {
    const key = 'plan_reviews';
    const rows = (reviews[1] ?? '').split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    if (rows.length === 1 && rows[0] === '-') {
      await prisma.bazaSetting.deleteMany({ where: { key } });
      await say(chatId, 'Кейсы убраны.');
    } else if (rows.length >= 1 && rows.length <= 3 && rows.every((line) => line.length <= 160)) {
      const value = rows.join('\n');
      await prisma.bazaSetting.upsert({ where: { key }, create: { key, value }, update: { value } });
      await say(chatId, `Сохранил кейсы: ${rows.length}. Они появятся перед оплатой и в напоминании на второй день.`);
    } else {
      await say(chatId, 'После /set_plan_reviews добавь до 3 реальных кейсов, каждый на новой строке и до 160 символов. Убрать: /set_plan_reviews -');
    }
    return true;
  }
  if (msg.document) {
    const name = `${msg.document.file_name ?? ''} ${msg.caption ?? ''}`.toLowerCase();
    if (name.includes('рост') && !name.includes('база')) {
      await prisma.bazaSetting.upsert({ where: { key: 'book_file_id' }, create: { key: 'book_file_id', value: msg.document.file_id }, update: { value: msg.document.file_id } });
      invalidateSettings();
      await say(chatId, `запомнил: книга «РОСТ» это файл ${msg.document.file_name ?? 'PDF'}. теперь она приходит вместе с каждым платным планом, отдельно бот её не продаёт. проверить: /check_files\nвернуть продажу отдельно: /clear_book`);
      return true;
    }
    await prisma.bazaSetting.upsert({ where: { key: 'pdf_file_id' }, create: { key: 'pdf_file_id', value: msg.document.file_id }, update: { value: msg.document.file_id } });
    await say(chatId, `запомнил: теперь «БАЗА» это файл ${msg.document.file_name ?? 'PDF'}. проверить: /check_files`);
    return true;
  }
  const text = msg.text ?? '';
  if (/^\/check_files(?:@\w+)?$/.test(text)) {
    const report: string[] = [];
    for (const [key, name] of [['pdf_file_id', '«БАЗА»'], ['book_file_id', '«РОСТ»']] as const) {
      const id = await setting(key);
      const result = id ? await call('sendDocument', { chat_id: chatId, document: id, caption: `Проверка · ${name}` }).catch(() => null) : null;
      report.push(!id ? `${name} не загружена: пришли PDF документом` : result?.ok ? `${name}: Telegram принял файл ✅` : `${name}: не удалось отправить, загрузи файл заново`);
    }
    await say(chatId, report.join('\n'));
    return true;
  }
  if (/^\/clear_book(?:@\w+)?$/.test(text)) {
    await prisma.bazaSetting.deleteMany({ where: { key: 'book_file_id' } });
    invalidateSettings();
    await say(chatId, 'убрал файл книги. бот снова предлагает её отдельно от плана');
    return true;
  }
  if (/^\/stats(?:@\w+)?$/.test(text)) {
    await loadSettings();
    const day = 86_400_000;
    const now = Date.now();
    const since = (days: number) => new Date(now - days * day);
    const lead = prisma.bazaLead;
    const [total, today, week, month, quiz, bench, book, coach, coachDone, blocked, stopped, bySource, recentSources, plan, freeFile, byTier] = await Promise.all([
      lead.count(),
      lead.count({ where: { createdAt: { gte: since(1) } } }),
      lead.count({ where: { createdAt: { gte: since(7) } } }),
      lead.count({ where: { createdAt: { gte: since(30) } } }),
      lead.count({ where: { goal: { not: null } } }),
      lead.count({ where: { benchTier: { not: null } } }),
      lead.count({ where: { wantsBookAt: { not: null } } }),
      lead.count({ where: { coachStage: { not: null } } }),
      lead.count({ where: { coachStage: 'done' } }),
      lead.count({ where: { blockedAt: { not: null } } }),
      lead.count({ where: { stoppedAt: { not: null } } }),
      lead.groupBy({ by: ['source'], _count: { _all: true } }),
      lead.groupBy({ by: ['source'], where: { createdAt: { gte: since(7) } }, _count: { _all: true } }),
      planStats(),
      setting('pdf_file_id'),
      lead.groupBy({ by: ['benchTier'], where: { benchTier: { not: null } }, _count: { _all: true } }),
    ]);
    const tiers = new Map(byTier.map((row) => [row.benchTier, row._count._all]));
    const ratio = (n: number, base = total) => base ? (100 * n / base).toLocaleString('ru-RU', { maximumFractionDigits: 1 }) + '%' : '—';
    const recent = new Map(recentSources.map((row) => [row.source, row._count._all]));
    const sources = bySource.sort((a, b) => b._count._all - a._count._all || a.source.localeCompare(b.source));
    const sourceNames: ReadonlyMap<string, string> = new Map([
      ['direct', 'Без метки'], ['ig', 'Instagram'], ['tt', 'TikTok'], ['yt', 'YouTube'], ['tg', 'Telegram'],
      ['lvl_ig', 'Instagram (уровень жима)'], ['lvl_tt', 'TikTok (уровень жима)'], ['lvl_yt', 'YouTube (уровень жима)'], ['lvl_tg', 'Telegram (уровень жима)'], ['mini_app', 'Mini App'],
    ]);
    const sourceLines = sources.slice(0, 12).map((row) =>
      '• ' + (sourceNames.get(row.source) ?? row.source) + ' — ' + (recent.get(row.source) ?? 0) + ' / ' + row._count._all,
    );
    if (sources.length > 12) {
      const other = sources.slice(12);
      sourceLines.push('• Остальные — ' + other.reduce((n, row) => n + (recent.get(row.source) ?? 0), 0) + ' / ' + other.reduce((n, row) => n + row._count._all, 0));
    }
    await say(chatId, [
      '📊 БАЗА',
      '',
      plan,
      '',
      '📖 Книга «РОСТ»',
      ...(BOOK_FILE
        ? ['Приходит вместе с платным планом, отдельно не продаётся.', 'Спрашивали про неё: ' + book]
        : [
          BOOK_URL
            ? 'Ссылка Tribute задана. Наличие рабочего счёта проверяется на стороне Tribute.'
            : '⚠️ Ссылки Tribute нет. Купить через бота нельзя. Укажи ссылку командой /set_book.',
          'Открыли предложение по запросу или нажали «Хочу книгу»: ' + book,
          'Оплаты и выдачу книги смотри в Tribute.',
        ]),
      '',
      '📎 «БАЗА»: ' + (freeFile ? 'файл загружен, проверить: /check_files' : 'файла нет, бот даёт ссылку на пост'),
      'Последний расчёт жима: новичков ' + (tiers.get('low') ?? 0) + ', средний уровень ' + (tiers.get('mid') ?? 0) + ', сильный ' + (tiers.get('high') ?? 0) + '.',
      '',
      '🤝 Личное ведение',
      'Начали анкету: ' + coach,
      'Нажали «Да, давай созвонимся»: ' + coachDone + ' (' + ratio(coachDone, coach) + ' от начавших)',
      'Контакты есть в уведомлении о согласии. Этап переписки бот не отслеживает.',
      '',
      '👥 Аудитория',
      'Всего пользователей: ' + total,
      'Новые · 24 ч: ' + today + ' · 7 дней: ' + week + ' · 30 дней: ' + month,
      '',
      'За всё время · доля от всех пользователей',
      'Выбрали цель: ' + quiz + ' (' + ratio(quiz) + ')',
      'Получили расчёт уровня жима: ' + bench + ' (' + ratio(bench) + ')',
      'Сейчас бот заблокирован: ' + blocked + ' (' + ratio(blocked) + ')',
      'Нажали «не писать про программы»: ' + stopped + ' (' + ratio(stopped) + ')',
      '',
      'Откуда пришли при первом входе · за 7 дней / за всё время',
      ...(sourceLines.length ? sourceLines : ['—']),
    ].join('\n'));
    return true;
  }
  const m = /^\/msg\s+(\d+)\s+([\s\S]+)/.exec(text);
  if (m?.[1] && m[2]) {
    const r = await say(m[1], m[2]);
    await say(chatId, r.ok ? 'отправил ✅' : `не ушло: ${r.description ?? 'ошибка'}`);
    return true;
  }
  const set = text.match(/^\/set_(book|price|bonus)(?:@\w+)?\s*([\s\S]*)$/);
  if (set) {
    const [, what, raw = ''] = set;
    const value = raw.trim();
    const key = what === 'book' ? 'book_url' : what === 'price' ? 'coach_price' : 'offer_bonus';
    if (what === 'book' && value && !/^https:\/\/\S+$/.test(value)) { await say(chatId, 'нужна ссылка, которая начинается с https://'); return true; }
    if (what === 'price' && value && !/^[\d\s]+$/.test(value)) { await say(chatId, 'цену пиши числом, например: /set_price 20 000'); return true; }
    if (!value) {
      await prisma.bazaSetting.deleteMany({ where: { key } });
    } else {
      await prisma.bazaSetting.upsert({ where: { key }, create: { key, value }, update: { value } });
    }
    invalidateSettings();
    await loadSettings();
    await say(chatId, `сейчас:\nкнига: ${BOOK_URL || 'нет ссылки, кнопка «Хочу книгу» собирает желающих'}\nведение: ${COACH_PRICE} ₽ в месяц\nбонус 72 часа: ${OFFER_BONUS || 'выключен'}`);
    return true;
  }
  if (/^\/help/.test(text)) {
    const tribute = await planTributeStatus();
    await say(chatId, `команды:\n/stats — оплаты, файлы, заявки и аудитория\n/check_files — проверить отправку «БАЗЫ» и «РОСТ»\n/msg id текст — написать человеку от бота\n/set_book ссылка — оплата книги (Tribute)\n/set_price 20 000 — цена ведения\n/set_bonus текст — бонус к книге на 72 часа (/set_bonus - выключить)\nпришли PDF документом — он станет файлом БАЗЫ\nпришли PDF, в имени которого есть «РОСТ» — он станет книгой внутри платных планов (/clear_book - выключить)\n\nЛичный план:\n/kassa shopId ключ — подключить ЮKassa (сообщение удалю)\n/give id — выдать программу без оплаты (перевод, подарок)\n/set_plan_price 690 990 1490 — цены по уровням\n/set_plan_tribute ссылка1 ссылка2 ссылка3 — ссылки Tribute по уровням (/set_plan_tribute - выключить)\n/tribute_key ключ — бот сам отправит программу после оплаты в Tribute (сообщение удалю)\n/plan_notify — отправить ссылки тем, кто их ждёт\n/plan_notify all — также тем, кто заполнил анкету и ещё не получил ссылку\nПришли видеокружок — покажу перед оплатой. Убрать: /clear_plan_video\n/set_plan_reviews — добавь до 3 кейсов отдельными строками. Убрать: /set_plan_reviews -\n/plan — пройти анкету самому, в конце будет кнопка собрать без оплаты\n${tribute}`);
    return true;
  }
  return false;
}

async function handle(update: Update) {
  if (update.my_chat_member) {
    const st = update.my_chat_member.new_chat_member?.status;
    const tgId = String(update.my_chat_member.from.id);
    if (st === 'kicked') await prisma.bazaLead.updateMany({ where: { tgId }, data: { blockedAt: new Date() } });
    if (st === 'member') await prisma.bazaLead.updateMany({ where: { tgId }, data: { blockedAt: null } });
    return;
  }
  if (update.callback_query) { await onCallback(update.callback_query); return; }
  if (update.widget_query) { await onWidgetQuery(update.widget_query); return; }
  const msg = update.message;
  const chatId = msg?.chat?.id;
  const from = msg?.from;
  if (!msg || !chatId || !from || chatId < 0) return;
  const text = (msg.text ?? '').trim();
  if (text.startsWith('/start')) { await onStart(chatId, from, text); return; }
  if (/^\/menu(?:@\w+)?$/i.test(text)) {
    await prisma.bazaLead.upsert({
      where: { tgId: String(from.id) },
      create: {
        tgId: String(from.id), firstName: from.first_name ?? null, username: from.username ?? null,
        nextAt: slotAfter(new Date(), STEPS[0]?.day ?? 1),
      },
      update: { blockedAt: null },
    });
    await showMenu(chatId);
    return;
  }
  if (isOwner(from.id) && await onOwner(chatId, msg)) return;
  if (asksToStop(text)) {
    await ensureLead(from);
    await prisma.bazaLead.updateMany({ where: { tgId: String(from.id) }, data: { stoppedAt: new Date() } });
    await say(chatId, STOPPED);
    return;
  }
  if (text.toLowerCase().replace(/[«»"!.\s]/g, '') === 'база') {
    const lead = await prisma.bazaLead.findUnique({ where: { tgId: String(from.id) } });
    if (lead) await sendPdf(chatId);
    else await onStart(chatId, from, '/start');
    return;
  }
  if (asksForLevel(text)) {
    await ensureLead(from);
    await sendLevelWidget(chatId);
    return;
  }
  if (asksForCoach(text)) {
    const lead = await ensureLead(from, 'coach');
    await startCoaching(chatId, lead);
    return;
  }
  if (asksForPlan(text)) {
    // тот же путь, что у ссылки ?start=plan
    await onStart(chatId, from, '/start plan');
    return;
  }
  if (asksForBook(text)) {
    const lead = await prisma.bazaLead.findUnique({ where: { tgId: String(from.id) } });
    if (lead) await sendBook(chatId, lead);
    else await onStart(chatId, from, '/start rost');
    return;
  }
  if (text) await onText(chatId, from, text);
}

/* ------------------------------- цепочка ------------------------------- */

/** Из /cron/tick (раз в час): отправить письма, чьё время пришло. */
export async function runBazaChain(now = new Date()): Promise<{ sent: number; skipped: number }> {
  if (!TOKEN) return { sent: 0, skipped: 0 };
  // оплаты и выдачу файлов проверяем всегда; предложения внутри сами молчат в субботу
  await runPlanJobs(now).catch((e: unknown) => tellRoma(`⚠️ личный план, часовая проверка: ${String(e).slice(0, 200)}`));
  if (restTime(now)) return { sent: 0, skipped: 0 };
  await loadSettings();
  const dayMs = 86_400_000;
  const startOfDay = new Date(Math.floor((now.getTime() + MSK_MS) / dayMs) * dayMs - MSK_MS);
  const due = await prisma.bazaLead.findMany({
    where: {
      nextAt: { lte: now }, step: { lte: STEPS.length }, blockedAt: null, stoppedAt: null,
      // увидел свой результат: дальше пишет runNudges, вторую цепочку не начинаем
      levelFileAt: null,
      OR: [{ planOfferAt: null }, { planOfferAt: { lt: startOfDay } }],
    },
    orderBy: { nextAt: 'asc' },
    take: 200,
  });
  let sent = 0, skipped = 0;
  for (const lead of due) {
    const benchOnly = isBenchSource(lead.source);
    const step = STEPS[lead.step - 1];
    if (!step) continue;
    let built: ReturnType<Step['build']>;
    let nextDay: number | null;
    if (benchOnly) {
      if (lead.step === 1) {
        built = !lead.benchInput
          ? [h`<b>Ещё хочешь узнать свой уровень в жиме?</b>\nнапиши вес и жим, например: <code>${BENCH_EXAMPLE}</code>\n\n${quote('в ответ пришлю карточку результата и бесплатную программу 👊')}`, withStop([blue({ text: '🏋️ Рассчитать мой жим', callback_data: 'b:calculator' })])]
          : null;
        nextDay = 9;
      } else if (lead.step === 2) {
        built = lead.coachStage ? null : STEPS[STEPS.length - 1]!.build(lead);
        nextDay = null;
      } else {
        built = null;
        nextDay = null;
      }
    } else {
      built = step.build(lead);
      nextDay = STEPS[lead.step]?.day ?? null;
    }
    let blocked = false;
    if (built) {
      const [text, markup] = built;
      const card = benchOnly ? undefined : step.card;
      const r = await (card ? sayCard(lead.tgId, card, text, markup) : say(lead.tgId, text, markup)).catch((e: unknown) => ({ ok: false, description: String(e), error_code: 0 }));
      if (r.ok) sent++;
      else if (r.error_code === 403) blocked = true;
      else continue; // сеть или Telegram — попробуем в следующий час
    } else skipped++;
    await prisma.bazaLead.update({ where: { id: lead.id }, data: {
      step: lead.step + 1,
      // не чаще одного письма в день: после субботы цепочка просто сдвигается
      nextAt: nextDay != null ? new Date(Math.max(slotAfter(lead.createdAt, nextDay).getTime(), slotAfter(now, 1).getTime())) : null,
      ...(blocked ? { blockedAt: now } : {}),
    } });
  }
  return { sent, skipped };
}

/* ------------------------------- вебхук ------------------------------- */

export function registerBaza(app: FastifyInstance) {
  app.get(BENCH_APP, async (_req, reply) => {
    return reply.header('Cache-Control', 'no-store').type('text/html; charset=utf-8').send(BENCH_MINI_APP_HTML);
  });
  app.post<{ Body: { initData?: unknown; bench?: unknown } }>(BENCH_APP, {
    bodyLimit: 8_192,
    config: { rateLimit: { max: 15, timeWindow: '1 minute' } },
  }, async (req, reply) => {
    const { initData, bench } = req.body ?? {};
    const user = TOKEN && typeof initData === 'string' ? validateInitData(initData, TOKEN) : null;
    if (!user || !/^\d{1,16}$/.test(user.id) || !Number.isSafeInteger(Number(user.id))) {
      return reply.code(401).send({ error: 'Открой калькулятор кнопкой в чате с ботом.' });
    }
    const input = typeof bench === 'string' ? parseLevelData(bench) : null;
    if (!input) return reply.code(400).send({ error: 'Проверь вес и число повторов.' });
    const lead = await ensureLead({ id: Number(user.id), first_name: user.firstName, username: user.username }, 'mini_app');
    const result = await showLevelResult(Number(user.id), input);
    void tellRoma(`📊 ${who(lead)} рассчитал${input.female ? 'а' : ''} уровень в Mini App: вес ${input.bw}, жим ${input.weight}×${input.reps}${input.female ? ' (девушка)' : ''}`);
    return { result };
  });
  app.get(PLAN_APP, async (_req, reply) => {
    return reply.header('Cache-Control', 'no-store').type('text/html; charset=utf-8').send(PLAN_MINI_APP_HTML);
  });
  app.post<{ Body: { initData?: unknown; plan?: unknown } }>(PLAN_APP, {
    bodyLimit: 8_192,
    config: { rateLimit: { max: 15, timeWindow: '1 minute' } },
  }, async (req, reply) => {
    const { initData, plan: planRaw } = req.body ?? {};
    const user = TOKEN && typeof initData === 'string' ? validateInitData(initData, TOKEN) : null;
    if (!user || !/^\d{1,16}$/.test(user.id) || !Number.isSafeInteger(Number(user.id))) {
      return reply.code(401).send({ error: 'Открой анкету кнопкой в чате с ботом.' });
    }
    const answers = typeof planRaw === 'string' ? parseWidgetData(planRaw) : null;
    if (!answers) return reply.code(400).send({ error: 'Проверь вес, повторы и выбранные ответы.' });
    await ensureLead({ id: Number(user.id), first_name: user.firstName, username: user.username }, 'mini_app');
    return submitPlanAnswers(Number(user.id), { id: Number(user.id), first_name: user.firstName }, answers);
  });
  app.post('/telegram/baza', async (req: FastifyRequest, reply: FastifyReply) => {
    if (!TOKEN) return reply.code(404).send({ error: 'not found' });
    const got = req.headers['x-telegram-bot-api-secret-token'];
    if (PRODUCTION && got !== SECRET) return reply.code(403).send({ error: 'forbidden' });
    // отвечаем Telegram сразу, а сообщение обрабатываем после: иначе на медленном ответе он шлёт то же обновление
    // повторно и человек получает БАЗУ дважды
    const update = (req.body ?? {}) as Update;
    setImmediate(() => {
      const startedAt = performance.now();
      void handle(update)
        .catch((e: unknown) => app.log.error({ e }, 'baza bot update failed'))
        .finally(() => {
          const elapsedMs = Math.round(performance.now() - startedAt);
          if (elapsedMs < 5_000) return;
          const type = update.callback_query ? 'callback' : update.widget_query ? 'widget' : update.message ? 'message' : 'other';
          app.log.warn({ type, elapsedMs }, 'slow baza bot update');
        });
    });
    return { ok: true };
  });
}

/** На старте сервера: вебхук рядом с основным (…/telegram/webhook → …/telegram/baza). */
export async function setupBazaWebhook(log: (m: string) => void) {
  await loadToken();
  if (!TOKEN) return;
  const base = process.env.TELEGRAM_WEBHOOK_URL;
  if (!base) { log('БАЗА-бот: нет TELEGRAM_WEBHOOK_URL — вебхук не трогаю'); return; }
  const url = base.replace(/\/telegram\/webhook\/?$/, '') + '/telegram/baza';
  const r = await call('setWebhook', { url, secret_token: SECRET, allowed_updates: ['message', 'callback_query', 'my_chat_member', 'widget_query'] })
    .catch((e: unknown) => ({ ok: false, description: String(e) }));
  log(r.ok ? `БАЗА-бот: вебхук → ${url}` : `БАЗА-бот: setWebhook не удался (${r.description})`);
  await call('setMyCommands', { commands: [{ command: 'start', description: 'Забрать БАЗУ / меню' }, { command: 'level', description: 'Узнать мой уровень в жиме' }, { command: 'plan', description: 'Собрать план под меня' }, { command: 'book', description: 'Книга «РОСТ»' }, { command: 'coach', description: 'Личное ведение' }, { command: 'menu', description: 'Все разделы бота' }] }).catch(() => undefined);
}

/** «/baza_token <токен>» владельца основному боту Setly. null — не владелец (бот молчит). */
export async function setBazaToken(tgId: string, token: string, log: (m: string) => void): Promise<string | null> {
  if (!adminIds().includes(tgId)) return null;
  if (!TOKEN_RE.test(token)) return 'Это не похоже на токен бота. Он выглядит так: 123456789:AAE…';
  const prev = TOKEN;
  TOKEN = token;
  const me = await call('getMe', {}).catch((e: unknown) => ({ ok: false, description: String(e) })) as { ok?: boolean; description?: string; result?: { username?: string } };
  if (!me.ok) {
    TOKEN = prev;
    return `Telegram не принял токен: ${me.description ?? 'нет ответа'}. Если пишет not found — воркер Cloudflare ещё не пускает этого бота (TG_BOT_IDS в worker.js).`;
  }
  await prisma.bazaSetting.upsert({ where: { key: 'bot_token' }, create: { key: 'bot_token', value: token }, update: { value: token } });
  const lines: string[] = [];
  await setupBazaWebhook((m) => { lines.push(m); log(m); });
  return `Готово: @${me.result?.username ?? 'бот'} подключён.\n${lines.join('\n')}\nСообщение с токеном я удалил из чата.`;
}
