import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { prisma } from '@fit/db';
import {
  nutritionTargets, type NutritionTargets, goalFromText, mealSlotAt, sumFood, frequentFoods, foodWeekSummary, foodAttention, FOOD_FLAG_ORDER, MEAL_SLOTS, MEAL_SLOT_TIME,
  type ActivityLevel, type MealSlot, type FoodItem, type FoodWeekSummary, type NutritionPace, type FoodAttention,
} from '@fit/domain';
import { FoodItemSchema, SELF_TENANT, APP_NAME, NutritionTargetsInputSchema, type NutritionTargetsInput } from '@fit/shared';
import { waterGoalGlasses } from '@fit/shared/data';
import { ok, fail, ctx, ownClientId } from './http.js';
import { TZ, addDays, localDate, localDayRange, localHour, localInstant, localTime } from './time.js';
import { validTimeZone } from './program-schedule.js';
import { recognizeFoodAI, readLabelAI, aiLive, type AiCallMeta } from './ai.js';
import { countWithLimit, entitlement, refundUsage } from './entitlements.js';
import {
  tgCall, tgDownload, onBotPhoto, onBotCallback, closeButtons, appUrl, openAppKeyboard,
  type BotPhotoMessage, type BotCallbackQuery, TG_API, TG_FILE_TIMEOUT_MS } from './telegram-bot.js';

/**
 * Дневник питания: записи по дням и приёмам пищи, счётчик калорий по фото и тексту
 * (в приложении и прямо в чате бота), фото тарелок, комментарии тренера, вечернее
 * напоминание.
 *
 * Пути под /clients/:id — клиент видит и пишет только своё (заслон в server.ts), тренер —
 * любого своего клиента. «Сегодня» считается по часовому поясу телефона (tz в запросе):
 * раньше день брался по часам сервера, а он живёт по UTC — в Москве дневник
 * обнулялся в три часа ночи, и ужин в 23:30 уходил на следующий день.
 */

const DATE = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const MEAL = z.enum(MEAL_SLOTS as [MealSlot, ...MealSlot[]]);
const TZ_FIELD = z.string().max(64).optional();
const MEAL_RU: Record<MealSlot, string> = { breakfast: 'Завтрак', lunch: 'Обед', snack: 'Перекус', dinner: 'Ужин' };
const MEAL_RU_OF: Record<MealSlot, string> = { breakfast: 'завтраку', lunch: 'обеду', snack: 'перекусу', dinner: 'ужину' };

/**
 * Распознаваний еды в месяц — на человека, а не на тренера: клиенты тренера не делят
 * один запас на всех. Четыре в день с запасом; одно фото стоит меньше рубля.
 */
/** Лимит распознаваний еды на человека в месяц — по тарифу тренера (или Setly Pro); переменная окружения — общий потолок поверх. */
async function foodLimit(tenantId: string): Promise<number> {
  const byPlan = await entitlement(tenantId, 'food_ai_monthly_limit', 120);
  const cap = process.env.FOOD_AI_MONTHLY_LIMIT ? Number(process.env.FOOD_AI_MONTHLY_LIMIT) : null;
  return cap != null && Number.isFinite(cap) && (byPlan < 0 || cap < byPlan) ? cap : byPlan;
}
const FOOD_PHOTO_MAX = 6 * 1024 * 1024;
const FOOD_RATE = { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } };
// чат-хранилище медиа (как у фото прогресса); без него фото из приложения не храним —
// слать их человеку в его же чат с ботом было бы странно
const MEDIA_CHAT_ID = process.env.MEDIA_CHAT_ID?.trim() || null;
/** Вечернее «в дневнике пусто» — в этот час по часам человека (cron ходит раз в час). */
const REMIND_HOUR = Number(process.env.FOOD_REMIND_HOUR ?? 20);

const parse = <S extends z.ZodTypeAny>(schema: S, body: unknown): z.infer<S> | null => {
  const r = schema.safeParse(body);
  return r.success ? r.data : null;
};
const BAD = () => fail('BAD_REQUEST', 'Некорректные данные запроса');
const aiMetric = (clientId: string) => `food_ai:${clientId}`;

type TargetsClient = { currentWeightKg: unknown; heightCm: unknown; sex: string | null; birthDate: Date | null; primaryGoal: string | null; activityLevel?: string | null; questionnaire?: unknown };

/**
 * Нормы на день. Если тренер задал их сам (в плане питания) — его цифры: иначе в плане
 * «1800 ккал», а в дневнике клиента «2100», и непонятно, чему верить. Иначе — расчёт
 * по анкете на лету (не хранится, поэтому не разъедется с весом и целью).
 */
export function clientTargets(client: TargetsClient): NutritionTargets & { source: 'coach' | 'auto' } {
  const auto = autoClientTargets(client);
  const ov = targetsOverride(client.questionnaire);
  return ov ? { ...auto, ...ov, source: 'coach' } : { ...auto, source: 'auto' };
}

/** Нормы от тренера из questionnaire.nutritionTargets — null, если не задавал. */
export function targetsOverride(q: unknown): NutritionTargetsInput | null {
  const r = NutritionTargetsInputSchema.safeParse(anketaField(q, 'nutritionTargets'));
  return r.success ? r.data : null;
}

// Расчёт по анкете (та же формула, что и AI-план питания)
export function autoClientTargets(client: TargetsClient): NutritionTargets {
  const age = client.birthDate
    ? Math.floor((Date.now() - client.birthDate.getTime()) / (365.25 * 24 * 3600 * 1000))
    : null;
  return nutritionTargets({
    weightKg: client.currentWeightKg ? Number(client.currentWeightKg) : 75,
    heightCm: client.heightCm ? Number(client.heightCm) : null,
    sex: (client.sex as 'male' | 'female' | null) ?? null,
    age, goal: goalFromText(client.primaryGoal),
    activity: (client.activityLevel as ActivityLevel | null | undefined) ?? null,
    // темп из анкеты: спокойно / умеренно / быстрее
    pace: anketaField(client.questionnaire, 'pace') as NutritionPace | null,
  });
}

/** Поле ответа анкеты из questionnaire (JSON) — без падения на старых данных. */
export function anketaField(q: unknown, key: string): unknown {
  return q && typeof q === 'object' ? (q as Record<string, unknown>)[key] ?? null : null;
}

const isMeal = (v: string | null | undefined): v is MealSlot => !!v && (MEAL_SLOTS as string[]).includes(v);

/**
 * Момент записи. Сегодня — сейчас. Задним числом («вчера забыл записать обед») —
 * середина приёма в тот день, чтобы запись встала на свой день и своё место.
 */
function loggedAtFor(date: string | undefined, meal: MealSlot | undefined, tz: string): Date {
  const now = new Date();
  if (!date || date >= localDate(now, tz)) return now;
  return localInstant(date, MEAL_SLOT_TIME[meal ?? 'lunch'], tz);
}

/** Сколько съедено за местный день и норма — для ответа бота и напоминаний. */
async function dayKcal(client: Parameters<typeof clientTargets>[0] & { id: string; tenantId: string }, tz: string, now = new Date()) {
  const day = localDayRange(localDate(now, tz), tz);
  const agg = await prisma.nutritionEntry.aggregate({
    where: { tenantId: client.tenantId, clientId: client.id, loggedAt: { gte: day.gte, lt: day.lt } },
    _sum: { kcal: true },
  });
  return { consumed: agg._sum.kcal ?? 0, target: clientTargets(client).kcal };
}

/** Фото из приложения — копией в чат-хранилище (без звука): так его увидит тренер. */
async function storeMealPhoto(data: Buffer, mime: string, caption: string): Promise<string | null> {
  if (!MEDIA_CHAT_ID || !process.env.TELEGRAM_BOT_TOKEN) return null;
  try {
    const form = new FormData();
    form.append('chat_id', MEDIA_CHAT_ID);
    form.append('caption', caption);
    form.append('disable_notification', 'true');
    form.append('photo', new Blob([new Uint8Array(data)], { type: mime }), 'meal.jpg');
    const res = await fetch(`${TG_API}/bot${process.env.TELEGRAM_BOT_TOKEN}/sendPhoto`, { method: 'POST', body: form, signal: AbortSignal.timeout(TG_FILE_TIMEOUT_MS) });
    const j = (await res.json()) as { ok?: boolean; result?: { photo?: Array<{ file_id: string }> } };
    const sizes = j.result?.photo;
    return j.ok && sizes?.length ? sizes[sizes.length - 1]!.file_id : null;
  } catch {
    return null;
  }
}

/**
 * Распознать еду: лимит списываем до вызова модели (иначе десять параллельных запросов
 * проскочат), а при сбое или «не еда» возвращаем — платить лимитом за ошибку нечестно.
 */
async function recognizeCounted(
  tenantId: string, userId: string | null, clientId: string,
  input: { image?: { data: Buffer; mime: string }; text?: string },
): Promise<{ ok: true; res: { items: FoodItem[]; note: string | null; notFood: boolean }; left: number | null } | { ok: false; code: string; message: string }> {
  const metric = aiMetric(clientId);
  const usage = await countWithLimit(tenantId, metric, await foodLimit(tenantId));
  if (!usage.allowed) {
    return { ok: false, code: 'LIMIT_REACHED', message: `Распознавания на этот месяц закончились (${usage.limit}). Пока можно записывать вручную.` };
  }
  const meta: AiCallMeta = {};
  const started = Date.now();
  const res = await recognizeFoodAI(input, meta);
  await prisma.aiRequest.create({
    data: {
      tenantId, userId, clientId, type: input.image ? 'food_photo' : 'food_text',
      status: res ? (res.items.length ? 'ok' : 'empty') : 'error',
      model: meta.model ?? `none(${meta.fallback ?? 'error'})`, latencyMs: Date.now() - started,
      tokenUsage: meta.usage ?? undefined,
    },
  }).catch(() => undefined);
  if (!res || res.items.length === 0) await refundUsage(tenantId, metric);
  if (!res) {
    return { ok: false, code: aiLive ? 'AI_FAILED' : 'AI_UNAVAILABLE', message: 'Не получилось распознать — попробуй ещё раз или запиши вручную' };
  }
  const used = res.items.length ? usage.used : usage.used - 1;
  return { ok: true, res, left: usage.limit >= 0 ? Math.max(0, usage.limit - used) : null };
}

/* ------------------------------ еда через чат бота ------------------------------ */

/**
 * Чья это еда: карточка клиента по Telegram-аккаунту. Кто и занимается сам, и
 * подключён к тренеру — пишем к тренеру: там дневник, который тот смотрит.
 */
async function clientForTelegram(tgId: string) {
  const user = await prisma.user.findUnique({ where: { telegramUserId: tgId }, select: { id: true } });
  if (!user) return null;
  const cards = await prisma.client.findMany({
    where: { userId: user.id, status: 'active' },
    include: { tenant: { select: { type: true } } },
    orderBy: { createdAt: 'desc' },
  });
  const card = cards.find((c) => c.tenant.type !== SELF_TENANT) ?? cards[0];
  return card ? { user, client: card } : null;
}

function mealKeyboard(photoId: string, current: MealSlot) {
  return {
    inline_keyboard: [
      MEAL_SLOTS.map((m) => ({ text: m === current ? `• ${MEAL_RU[m]}` : MEAL_RU[m], callback_data: `food:meal:${photoId}:${m}` })),
      [
        { text: '✏️ Поправить', web_app: { url: appUrl('/me/nutrition') } },
        { text: '🗑 Удалить', callback_data: `food:del:${photoId}` },
      ],
    ],
  };
}

function botFoodText(meal: MealSlot, items: Array<Pick<FoodItem, 'name' | 'grams' | 'kcal' | 'protein' | 'fat' | 'carbs'>>, day: { consumed: number; target: number }, note: string | null): string {
  const total = sumFood(items);
  const left = day.target - day.consumed;
  return [
    `🍽 ${MEAL_RU[meal]} · ${total.kcal} ккал`,
    ...items.map((i) => `• ${i.name} — ${i.grams} г, ${i.kcal} ккал`),
    `Б ${total.protein} · Ж ${total.fat} · У ${total.carbs} г`,
    '',
    `За сегодня: ${day.consumed} из ${day.target} ккал — ${left >= 0 ? `осталось ${left}` : `сверх нормы ${-left}`}`,
    ...(note ? ['', `⚠️ ${note}`] : []),
    '',
    'Вес порции на глаз — если другой, поправь в приложении.',
  ].join('\n');
}

// не больше пяти фото в минуту с одного аккаунта: альбом из 10 фото — это 10 вызовов модели
const botBurst = new Map<string, number[]>();
function botAllowed(tgId: string): boolean {
  const now = Date.now();
  const recent = (botBurst.get(tgId) ?? []).filter((t) => now - t < 60_000);
  if (recent.length >= 5) return false;
  recent.push(now);
  botBurst.set(tgId, recent);
  return true;
}

export async function handleBotFoodPhoto(m: BotPhotoMessage): Promise<void> {
  const chatId = m.chat.id;
  const say = (text: string, extra: Record<string, unknown> = {}) =>
    tgCall('sendMessage', { chat_id: chatId, text, reply_to_message_id: m.message_id, ...extra }).catch(() => null);
  const who = await clientForTelegram(String(m.from.id));
  if (!who) {
    await say(`Фото еды я записываю в дневник питания тех, кто тренируется в ${APP_NAME}. Открой приложение и пройди короткую анкету — потом присылай тарелки сюда.`, {
      reply_markup: openAppKeyboard(`▶ Открыть ${APP_NAME}`, '/'),
    });
    return;
  }
  if (!botAllowed(String(m.from.id))) {
    await say('Слишком много фото подряд — пришли по одному, я посчитаю каждое.');
    return;
  }
  const { client, user } = who;
  await tgCall('sendChatAction', { chat_id: chatId, action: 'typing' }).catch(() => null);
  // самый крупный размер до 1280 px — модели хватает, а качать меньше
  const sizes = [...m.photo].sort((a, b) => a.width - b.width);
  const pick = [...sizes].reverse().find((p) => Math.max(p.width, p.height) <= 1280) ?? sizes[sizes.length - 1]!;
  const data = await tgDownload(pick.file_id);
  if (!data) {
    await say('Не получилось скачать фото — пришли ещё раз.');
    return;
  }
  const r = await recognizeCounted(client.tenantId, user.id, client.id, { image: { data, mime: 'image/jpeg' }, text: m.caption });
  if (!r.ok) {
    await say(r.code === 'LIMIT_REACHED' ? `${r.message}` : 'Не получилось распознать. Попробуй ещё раз или запиши в приложении.', {
      reply_markup: openAppKeyboard('Открыть дневник', '/me/nutrition'),
    });
    return;
  }
  if (!r.res.items.length) {
    await say('Не вижу на фото еды. Сфотографируй тарелку сверху, чтобы она была целиком.');
    return;
  }
  const tz = validTimeZone(client.timeZone ?? TZ);
  const meal = mealSlotAt(localHour(new Date(), tz));
  // храним самый крупный размер — его и покажем тренеру
  const photo = await prisma.mealPhoto.create({
    data: { tenantId: client.tenantId, clientId: client.id, telegramFileId: sizes[sizes.length - 1]!.file_id },
  });
  const loggedAt = new Date();
  await prisma.nutritionEntry.createMany({
    data: r.res.items.map((i) => ({
      tenantId: client.tenantId, clientId: client.id, name: i.name, kcal: i.kcal,
      protein: i.protein, fat: i.fat, carbs: i.carbs, grams: i.grams,
      meal, source: 'photo', photoId: photo.id, loggedAt,
    })),
  });
  const day = await dayKcal(client, tz);
  await say(botFoodText(meal, r.res.items, day, r.res.note), { reply_markup: mealKeyboard(photo.id, meal) });
}

/** Кнопки под ответом бота: сменить приём, удалить запись, выключить напоминание. */
async function onFoodButton(q: BotCallbackQuery, payload: string): Promise<string> {
  const [action, photoId, slot] = payload.split(':');
  const user = await prisma.user.findUnique({ where: { telegramUserId: String(q.from.id) }, select: { id: true } });
  if (!user) return 'Кнопка устарела';

  if (action === 'off') {
    await prisma.client.updateMany({ where: { userId: user.id }, data: { foodReminders: false } });
    await closeButtons(q, 'Больше не напоминаю. Включить снова — в приложении, во вкладке «Питание».');
    return 'Напоминания выключены';
  }

  const photo = photoId ? await prisma.mealPhoto.findUnique({ where: { id: photoId } }) : null;
  const client = photo ? await prisma.client.findFirst({ where: { id: photo.clientId, userId: user.id } }) : null;
  if (!photo || !client) return 'Кнопка устарела';

  if (action === 'del') {
    await prisma.nutritionEntry.deleteMany({ where: { photoId: photo.id, clientId: client.id } });
    await prisma.mealPhoto.delete({ where: { id: photo.id } }).catch(() => undefined);
    await closeButtons(q, '🗑 Удалено из дневника');
    return 'Удалено';
  }

  if (action === 'meal' && isMeal(slot)) {
    await prisma.nutritionEntry.updateMany({ where: { photoId: photo.id, clientId: client.id }, data: { meal: slot } });
    const items = await prisma.nutritionEntry.findMany({ where: { photoId: photo.id, clientId: client.id }, orderBy: { createdAt: 'asc' } });
    if (!items.length) return 'Запись уже удалена';
    const tz = validTimeZone(client.timeZone ?? TZ);
    const day = await dayKcal(client, tz);
    if (q.message) {
      await tgCall('editMessageText', {
        chat_id: q.message.chat.id, message_id: q.message.message_id,
        text: botFoodText(slot, items.map((i) => ({ ...i, grams: i.grams ?? 0 })), day, null),
        reply_markup: mealKeyboard(photo.id, slot),
      }).catch(() => undefined);
    }
    return `Записал в «${MEAL_RU[slot]}»`;
  }
  return 'Кнопка устарела';
}

/* ------------------------------ вечернее напоминание ------------------------------ */

/**
 * «В дневнике питания пусто» — вечером, тем, кто ведёт дневник (записи в 3+ из
 * последних 7 дней), если за сегодня ничего нет. Кто еду не записывает, не дёргаем:
 * им это сообщение — просто спам. Один раз в день, выключается кнопкой.
 */
export async function runFoodReminders(now = new Date()) {
  const since = new Date(now.getTime() - 7 * 86_400_000);
  const rows = await prisma.nutritionEntry.findMany({
    where: { loggedAt: { gte: since } },
    select: { clientId: true, loggedAt: true },
  });
  const days = new Map<string, Set<string>>();
  for (const r of rows) {
    const set = days.get(r.clientId) ?? new Set<string>();
    set.add(localDate(r.loggedAt));
    days.set(r.clientId, set);
  }
  const trackers = [...days.entries()].filter(([, d]) => d.size >= 3).map(([id]) => id);
  if (!trackers.length) return { sent: 0 };

  const clients = await prisma.client.findMany({
    where: { id: { in: trackers }, status: 'active', foodReminders: true, user: { telegramUserId: { not: null } } },
    include: { user: { select: { telegramUserId: true } } },
  });
  let sent = 0;
  for (const cl of clients) {
    const tz = validTimeZone(cl.timeZone ?? TZ);
    if (localHour(now, tz) !== REMIND_HOUR) continue;
    const today = localDayRange(localDate(now, tz), tz);
    if (cl.foodReminderAt && cl.foodReminderAt >= today.gte) continue;
    const logged = await prisma.nutritionEntry.count({ where: { clientId: cl.id, loggedAt: { gte: today.gte, lt: today.lt } } });
    if (logged > 0) continue;
    // занимаем до отправки: параллельный проход этого клиента не возьмёт
    const claimed = await prisma.client.updateMany({
      where: { id: cl.id, OR: [{ foodReminderAt: null }, { foodReminderAt: { lt: today.gte } }] },
      data: { foodReminderAt: now },
    });
    if (!claimed.count) continue;
    const res = (await tgCall('sendMessage', {
      chat_id: cl.user!.telegramUserId,
      text: '🍽 Сегодня в дневнике питания пусто.\nПришли фото ужина прямо сюда — посчитаю калории и запишу.',
      reply_markup: {
        inline_keyboard: [[
          { text: 'Открыть дневник', web_app: { url: appUrl('/me/nutrition') } },
          { text: 'Не напоминать', callback_data: 'food:off' },
        ]],
      },
    }).catch(() => null)) as { ok?: boolean } | null;
    if (res?.ok) sent += 1;
  }
  return { sent };
}

/**
 * Питание одним текстом — для ИИ-тренера: норма, что съедено сегодня по приёмам,
 * неделя по дням и вода. Без этого на «что съесть на ужин, чтобы добрать белок?»
 * модель отвечала бы общими словами, а не от его дневника.
 */
export async function nutritionContext(client: Parameters<typeof clientTargets>[0] & { id: string; tenantId: string; timeZone: string | null }): Promise<string[]> {
  const tz = validTimeZone(client.timeZone ?? TZ);
  const today = localDate(new Date(), tz);
  const since = localDayRange(addDays(today, -6), tz).gte;
  const [entries, waterDay] = await Promise.all([
    prisma.nutritionEntry.findMany({
      where: { tenantId: client.tenantId, clientId: client.id, loggedAt: { gte: since } },
      orderBy: { loggedAt: 'asc' },
    }),
    prisma.clientHabitDay.findUnique({ where: { clientId_date: { clientId: client.id, date: today } }, select: { water: true } }),
  ]);
  const t = clientTargets(client);
  const lines = ['', `Питание: норма ${t.kcal} ккал в день, белки ${t.protein} г, жиры ${t.fat} г, углеводы ${t.carbs} г.`];
  const diet = anketaField((client as { questionnaire?: unknown }).questionnaire, 'diet');
  if (Array.isArray(diet) && diet.length) lines.push(`Особенности питания: ${diet.join(', ').toLowerCase()} — советуй только подходящие продукты.`);
  if (!entries.length) {
    lines.push('Дневник питания за неделю не вёлся.');
    return lines;
  }
  const byDay = new Map<string, typeof entries>();
  for (const e of entries) {
    const d = localDate(e.loggedAt, tz);
    byDay.set(d, [...(byDay.get(d) ?? []), e]);
  }
  const todays = byDay.get(today) ?? [];
  if (todays.length) {
    const s = sumFood(todays);
    const meals = MEAL_SLOTS.map((m) => {
      const list = todays.filter((e) => (isMeal(e.meal) ? e.meal : mealSlotAt(localHour(e.loggedAt, tz))) === m);
      return list.length ? `${MEAL_RU[m]} — ${list.map((e) => `${e.name}${e.grams ? ` ${e.grams} г` : ''} (${e.kcal} ккал)`).join(', ')}` : null;
    }).filter(Boolean);
    lines.push(`Сегодня (${today}) съедено ${s.kcal} ккал, белки ${s.protein} г, жиры ${s.fat} г, углеводы ${s.carbs} г. ${meals.join('; ')}.`);
  } else {
    lines.push(`Сегодня (${today}) в дневнике питания пока ничего.`);
  }
  const week = [...byDay.entries()].filter(([d]) => d !== today)
    .map(([d, list]) => { const s = sumFood(list); return `${d} ${s.kcal} ккал (белок ${s.protein} г)`; });
  if (week.length) lines.push(`Прошлые дни недели: ${week.join('; ')}. Дней без записей: ${6 - week.length}.`);
  const goal = waterGoalGlasses(client.currentWeightKg ? Number(client.currentWeightKg) : null);
  if (waterDay?.water) lines.push(`Вода сегодня: ${waterDay.water} из ${goal} стаканов по 250 мл.`);
  return lines;
}

/**
 * Питание за неделю для воскресного итога: средние по дням с записями, дни в норме,
 * вода и один совет. Дни — по часам приложения, как и сам итог недели.
 */
export async function foodWeekFor(
  client: Parameters<typeof clientTargets>[0] & { id: string; tenantId: string },
  days: string[],
): Promise<(FoodWeekSummary & { targetKcal: number; targetProtein: number; waterDays: number | null }) | null> {
  const from = localDayRange(days[0]!).gte;
  const to = localDayRange(days[days.length - 1]!).lt;
  const [entries, habitDays] = await Promise.all([
    prisma.nutritionEntry.findMany({ where: { tenantId: client.tenantId, clientId: client.id, loggedAt: { gte: from, lt: to } }, select: { kcal: true, protein: true, loggedAt: true } }),
    prisma.clientHabitDay.findMany({ where: { clientId: client.id, date: { in: days } }, select: { water: true } }),
  ]);
  const t = clientTargets(client);
  const byDay = new Map(days.map((d) => [d, { date: d, kcal: 0, protein: 0 }]));
  for (const e of entries) {
    const d = byDay.get(localDate(e.loggedAt));
    if (d) { d.kcal += e.kcal; d.protein += e.protein; }
  }
  const sum = foodWeekSummary([...byDay.values()], { kcal: t.kcal, protein: t.protein }, t.goal);
  if (!sum) return null;
  const goal = waterGoalGlasses(client.currentWeightKg ? Number(client.currentWeightKg) : null);
  const tracked = habitDays.filter((h) => h.water > 0);
  return { ...sum, targetKcal: t.kcal, targetProtein: t.protein, waterDays: tracked.length ? tracked.filter((h) => h.water >= goal).length : null };
}

/** Клиенты, которые записывали еду хотя бы в два дня из этих — им итог недели по питанию. */
export async function foodLoggersIn(days: string[]): Promise<string[]> {
  const rows = await prisma.nutritionEntry.findMany({
    where: { loggedAt: { gte: localDayRange(days[0]!).gte, lt: localDayRange(days[days.length - 1]!).lt } },
    select: { clientId: true, loggedAt: true },
  });
  const seen = new Map<string, Set<string>>();
  for (const r of rows) seen.set(r.clientId, (seen.get(r.clientId) ?? new Set()).add(localDate(r.loggedAt)));
  return [...seen.entries()].filter(([, d]) => d.size >= 2).map(([id]) => id);
}

/**
 * Питание клиентов тренера за неделю: кто пропал из дневника, у кого мало белка,
 * перебор или недобор калорий. Только те, кто дневник ведёт (записи за 14 дней).
 */
export async function clientsFoodAttention(tenantId: string, coachId: string | null, now = new Date()) {
  const today = localDate(now);
  const since = localDayRange(addDays(today, -13)).gte;
  // клиенты и записи — разом (записи всего пространства за две недели, лишнее отсеет цикл ниже)
  const [clients, entries] = await Promise.all([
    prisma.client.findMany({ where: { tenantId, status: 'active', ...(coachId ? { coachId } : {}) } }),
    prisma.nutritionEntry.findMany({
      where: { tenantId, loggedAt: { gte: since } },
      select: { clientId: true, kcal: true, protein: true, loggedAt: true },
    }),
  ]);
  if (!clients.length) return [];
  const days7 = Array.from({ length: 7 }, (_, i) => addDays(today, i - 6));
  const out: Array<FoodAttention & { clientId: string; clientName: string }> = [];
  for (const cl of clients) {
    const mine = entries.filter((e) => e.clientId === cl.id);
    if (!mine.length) continue;
    const byDay = new Map(days7.map((d) => [d, { date: d, kcal: 0, protein: 0 }]));
    let last = '';
    for (const e of mine) {
      const d = localDate(e.loggedAt);
      if (d > last) last = d;
      const row = byDay.get(d);
      if (row) { row.kcal += e.kcal; row.protein += e.protein; }
    }
    const daysSinceLast = Math.round((Date.parse(today) - Date.parse(last)) / 86_400_000);
    const t = clientTargets(cl);
    const a = foodAttention({ days: [...byDay.values()], daysSinceLast, target: { kcal: t.kcal, protein: t.protein }, goal: t.goal });
    if (a) out.push({ ...a, clientId: cl.id, clientName: cl.fullName });
  }
  return out.sort((x, y) => FOOD_FLAG_ORDER[x.flag] - FOOD_FLAG_ORDER[y.flag] || x.clientName.localeCompare(y.clientName, 'ru'));
}

export function registerNutrition(app: FastifyInstance) {
  onBotPhoto(handleBotFoodPhoto);
  onBotCallback('food', onFoodButton);

  // питание клиентов — для «Сегодня» тренера
  app.get('/analytics/nutrition', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    if (c.role !== 'owner' && c.role !== 'coach') return fail('FORBIDDEN', 'только для тренера');
    return ok(await clientsFoodAttention(c.tenantId, null));
  });

  // день дневника + семь дней для полоски недели; без date — сегодня
  app.get('/clients/:id/nutrition', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    const { id } = req.params as { id: string };
    const q = req.query as { date?: string; tz?: string };
    const tz = validTimeZone(q.tz);
    const today = localDate(new Date(), tz);
    const date = q.date && DATE.safeParse(q.date).success && q.date <= today ? q.date : today;
    const day = localDayRange(date, tz);
    const weekStart = localDayRange(addDays(date, -6), tz).gte;

    // карточка и записи дня — разом: база далеко, по очереди это лишний обмен (~150 мс)
    const [client, all, comments, habitDay] = await Promise.all([
      prisma.client.findFirst({ where: { id, tenantId: c.tenantId } }),
      prisma.nutritionEntry.findMany({
        where: { tenantId: c.tenantId, clientId: id, loggedAt: { gte: weekStart, lt: day.lt } },
        orderBy: { loggedAt: 'asc' },
      }),
      prisma.mealComment.findMany({ where: { tenantId: c.tenantId, clientId: id, date }, orderBy: { updatedAt: 'asc' } }),
      prisma.clientHabitDay.findUnique({ where: { clientId_date: { clientId: id, date } }, select: { water: true } }),
    ]);
    if (!client) return fail('CLIENT_NOT_FOUND', 'not found');
    const own = client.userId === c.userId;
    // пояс телефона запоминаем — по нему бот пишет еду из чата и шлёт напоминание
    // (меняется раз на человека, так что лишний обмен здесь — редкость)
    if (own && q.tz && tz === q.tz && client.timeZone !== tz) {
      await prisma.client.update({ where: { id }, data: { timeZone: tz } }).catch(() => undefined);
    }
    const entries = all.filter((e) => e.loggedAt >= day.gte);
    const photoIds = [...new Set(entries.map((e) => e.photoId).filter((p): p is string => !!p))];
    const photos = photoIds.length
      ? await prisma.mealPhoto.findMany({ where: { id: { in: photoIds }, clientId: id }, orderBy: { createdAt: 'asc' } })
      : [];
    const targets = clientTargets(client);
    const sum = (f: (e: (typeof entries)[number]) => number) => entries.reduce((t, e) => t + f(e), 0);
    const byDate = new Map<string, number>();
    for (const e of all) {
      const d = localDate(e.loggedAt, tz);
      byDate.set(d, (byDate.get(d) ?? 0) + e.kcal);
    }
    const auto = autoClientTargets(client);
    return ok({
      date,
      targetKcal: targets.kcal,
      targetsSource: targets.source,
      autoTargets: { kcal: auto.kcal, protein: auto.protein, fat: auto.fat, carbs: auto.carbs },
      consumedKcal: sum((e) => e.kcal),
      protein: { current: sum((e) => e.protein), target: targets.protein },
      fat: { current: sum((e) => e.fat), target: targets.fat },
      carbs: { current: sum((e) => e.carbs), target: targets.carbs },
      meals: entries.map((e) => ({
        id: e.id, name: e.name, kcal: e.kcal, time: localTime(e.loggedAt, tz),
        protein: e.protein, fat: e.fat, carbs: e.carbs,
        meal: isMeal(e.meal) ? e.meal : mealSlotAt(localHour(e.loggedAt, tz)),
        grams: e.grams, source: e.source as 'manual' | 'photo' | 'text' | null, photoId: e.photoId,
      })),
      week: Array.from({ length: 7 }, (_, i) => {
        const d = addDays(date, i - 6);
        return { date: d, kcal: byDate.get(d) ?? 0 };
      }),
      photos: photos.map((p) => ({ id: p.id, fileId: p.telegramFileId })),
      comments: comments.filter((m) => isMeal(m.meal)).map((m) => ({ meal: m.meal as MealSlot, text: m.text, at: m.updatedAt.toISOString() })),
      water: { glasses: habitDay?.water ?? 0, goal: waterGoalGlasses(client.currentWeightKg ? Number(client.currentWeightKg) : null) },
      // выключатель вечернего напоминания — только самому человеку
      ...(own ? { reminders: client.foodReminders } : {}),
    });
  });

  // одна запись вручную: название и калории, остальное по желанию
  app.post('/clients/:id/nutrition/entries', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    const { id } = req.params as { id: string };
    const body = parse(z.object({
      name: z.string().min(1).max(120),
      kcal: z.number().int().min(0).max(5000),
      protein: z.number().int().min(0).max(500).optional(),
      fat: z.number().int().min(0).max(500).optional(),
      carbs: z.number().int().min(0).max(1000).optional(),
      meal: MEAL.optional(),
      date: DATE.optional(),
      tz: TZ_FIELD,
    }), req.body);
    if (!body) return BAD();
    const client = await prisma.client.findFirst({ where: { id, tenantId: c.tenantId }, select: { id: true } });
    if (!client) return fail('CLIENT_NOT_FOUND', 'not found');
    const tz = validTimeZone(body.tz);
    const loggedAt = loggedAtFor(body.date, body.meal, tz);
    const entry = await prisma.nutritionEntry.create({
      data: {
        tenantId: c.tenantId, clientId: id, name: body.name.trim(), kcal: body.kcal,
        protein: body.protein ?? 0, fat: body.fat ?? 0, carbs: body.carbs ?? 0,
        meal: body.meal ?? mealSlotAt(localHour(loggedAt, tz)), source: 'manual', loggedAt,
      },
    });
    return ok({ id: entry.id, name: entry.name, kcal: entry.kcal, time: localTime(entry.loggedAt, tz) });
  });

  // распознанное по фото или тексту — после того как человек поправил граммы
  app.post('/clients/:id/nutrition/items', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    const { id } = req.params as { id: string };
    const body = parse(z.object({
      items: z.array(FoodItemSchema).min(1).max(10),
      meal: MEAL,
      source: z.enum(['photo', 'text', 'label', 'repeat', 'recipe']),
      photoId: z.string().max(64).optional(),
      date: DATE.optional(),
      tz: TZ_FIELD,
    }), req.body);
    if (!body) return BAD();
    const client = await prisma.client.findFirst({ where: { id, tenantId: c.tenantId }, select: { id: true } });
    if (!client) return fail('CLIENT_NOT_FOUND', 'not found');
    // фото — только своё: чужой id не привяжется
    const photo = body.photoId ? await prisma.mealPhoto.findFirst({ where: { id: body.photoId, clientId: id, tenantId: c.tenantId }, select: { id: true } }) : null;
    const loggedAt = loggedAtFor(body.date, body.meal, validTimeZone(body.tz));
    const r = await prisma.nutritionEntry.createMany({
      data: body.items.map((i) => ({
        tenantId: c.tenantId, clientId: id, name: i.name.trim(), kcal: i.kcal,
        protein: i.protein, fat: i.fat, carbs: i.carbs, grams: i.grams || null,
        meal: body.meal, source: body.source, photoId: photo?.id ?? null, loggedAt,
      })),
    });
    return ok({ count: r.count });
  });

  app.post('/clients/:id/nutrition/recognize/photo', FOOD_RATE, async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    const { id } = req.params as { id: string };
    const file = await req.file().catch(() => undefined);
    if (!file) return fail('NO_FILE', 'фото не передано');
    const mime = (file.mimetype || '').toLowerCase();
    if (!/^image\/(jpeg|png|webp)$/.test(mime)) return fail('BAD_FILE', 'нужна картинка JPEG, PNG или WebP');
    let data: Buffer;
    try {
      data = await file.toBuffer();
    } catch {
      return fail('FILE_TOO_LARGE', 'фото больше 6 МБ');
    }
    if (data.length > FOOD_PHOTO_MAX) return fail('FILE_TOO_LARGE', 'фото больше 6 МБ');
    const client = await prisma.client.findFirst({ where: { id, tenantId: c.tenantId }, select: { id: true, fullName: true } });
    if (!client) return fail('CLIENT_NOT_FOUND', 'not found');
    // копия в хранилище — параллельно с моделью, чтобы не ждать дважды
    const [r, fileId] = await Promise.all([
      recognizeCounted(c.tenantId, c.userId, id, { image: { data, mime } }),
      storeMealPhoto(data, mime, `Еда · ${client.fullName}`),
    ]);
    if (!r.ok) return fail(r.code, r.message);
    const photo = fileId && r.res.items.length
      ? await prisma.mealPhoto.create({ data: { tenantId: c.tenantId, clientId: id, telegramFileId: fileId } })
      : null;
    return ok({ ...r.res, left: r.left, photoId: photo?.id ?? null });
  });

  // этикетка упаковки: КБЖУ на 100 г с таблицы и масса нетто — граммы выбирает человек
  app.post('/clients/:id/nutrition/recognize/label', FOOD_RATE, async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    const { id } = req.params as { id: string };
    const file = await req.file().catch(() => undefined);
    if (!file) return fail('NO_FILE', 'фото не передано');
    const mime = (file.mimetype || '').toLowerCase();
    if (!/^image\/(jpeg|png|webp)$/.test(mime)) return fail('BAD_FILE', 'нужна картинка JPEG, PNG или WebP');
    let data: Buffer;
    try {
      data = await file.toBuffer();
    } catch {
      return fail('FILE_TOO_LARGE', 'фото больше 6 МБ');
    }
    if (data.length > FOOD_PHOTO_MAX) return fail('FILE_TOO_LARGE', 'фото больше 6 МБ');
    const client = await prisma.client.findFirst({ where: { id, tenantId: c.tenantId }, select: { id: true } });
    if (!client) return fail('CLIENT_NOT_FOUND', 'not found');
    const metric = aiMetric(id);
    const usage = await countWithLimit(c.tenantId, metric, await foodLimit(c.tenantId));
    if (!usage.allowed) return fail('LIMIT_REACHED', `Распознавания на этот месяц закончились (${usage.limit}). Пока можно записывать вручную.`);
    const meta: AiCallMeta = {};
    const started = Date.now();
    const res = await readLabelAI({ data, mime }, meta);
    await prisma.aiRequest.create({
      data: {
        tenantId: c.tenantId, userId: c.userId, clientId: id, type: 'food_label',
        status: res ? (res.item ? 'ok' : 'empty') : 'error',
        model: meta.model ?? `none(${meta.fallback ?? 'error'})`, latencyMs: Date.now() - started, tokenUsage: meta.usage ?? undefined,
      },
    }).catch(() => undefined);
    if (!res?.item) await refundUsage(c.tenantId, metric);
    if (!res) return fail(aiLive ? 'AI_FAILED' : 'AI_UNAVAILABLE', 'Не получилось прочитать этикетку — попробуй ещё раз или запиши вручную');
    const used = res.item ? usage.used : usage.used - 1;
    return ok({
      items: res.item ? [res.item] : [], note: null, notFood: !res.item,
      left: usage.limit >= 0 ? Math.max(0, usage.limit - used) : null, photoId: null,
      label: { packageGrams: res.packageGrams },
    });
  });

  /**
   * Запись в один тап: частая еда за 30 дней (одинаковые названия, от двух раз) и вчерашние
   * приёмы, которых сегодня ещё нет, — «повторить вчерашний завтрак». Без ИИ и без лимита.
   */
  app.get('/clients/:id/nutrition/quick', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    const { id } = req.params as { id: string };
    const q = req.query as { tz?: string };
    const client = await prisma.client.findFirst({ where: { id, tenantId: c.tenantId }, select: { id: true } });
    if (!client) return fail('CLIENT_NOT_FOUND', 'not found');
    const tz = validTimeZone(q.tz);
    const today = localDate(new Date(), tz);
    const yest = localDayRange(addDays(today, -1), tz);
    const entries = await prisma.nutritionEntry.findMany({
      where: { tenantId: c.tenantId, clientId: id, loggedAt: { gte: new Date(Date.now() - 30 * 86_400_000) } },
      orderBy: { loggedAt: 'asc' },
      take: 2000,
    });
    const slotOf = (e: (typeof entries)[number]) => (isMeal(e.meal) ? e.meal : mealSlotAt(localHour(e.loggedAt, tz)));
    const asItem = (e: (typeof entries)[number]): FoodItem => ({
      name: e.name, grams: e.grams ?? 0, kcal: e.kcal, protein: e.protein, fat: e.fat, carbs: e.carbs,
    });
    const frequent = frequentFoods(entries.map((e) => ({ ...asItem(e), at: e.loggedAt.getTime(), meal: slotOf(e) })), 12)
      .map((f) => ({ ...f, meal: isMeal(f.meal) ? f.meal : null }));
    const todaysSlots = new Set(entries.filter((e) => localDate(e.loggedAt, tz) === today).map(slotOf));
    const yesterday = MEAL_SLOTS.map((meal) => {
      const list = entries.filter((e) => e.loggedAt >= yest.gte && e.loggedAt < yest.lt && slotOf(e) === meal);
      return { meal, kcal: list.reduce((t, e) => t + e.kcal, 0), items: list.map(asItem) };
    }).filter((g) => g.items.length && !todaysSlots.has(g.meal));
    return ok({ frequent, yesterday });
  });

  app.post('/clients/:id/nutrition/recognize/text', FOOD_RATE, async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    const { id } = req.params as { id: string };
    const body = parse(z.object({ text: z.string().trim().min(2).max(500) }), req.body);
    if (!body) return BAD();
    const client = await prisma.client.findFirst({ where: { id, tenantId: c.tenantId }, select: { id: true } });
    if (!client) return fail('CLIENT_NOT_FOUND', 'not found');
    const r = await recognizeCounted(c.tenantId, c.userId, id, { text: body.text });
    if (!r.ok) return fail(r.code, r.message);
    return ok({ ...r.res, left: r.left, photoId: null });
  });

  /**
   * Комментарий тренера к приёму пищи за день. Пустой текст — убрать. Клиенту — в Telegram:
   * без этого комментарий лежал бы в дневнике, пока клиент сам туда не заглянет.
   */
  app.put('/clients/:id/nutrition/comment', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    if (c.role === 'client') return fail('FORBIDDEN', 'комментирует тренер');
    const { id } = req.params as { id: string };
    const body = parse(z.object({ date: DATE, meal: MEAL, text: z.string().max(600) }), req.body);
    if (!body) return BAD();
    const client = await prisma.client.findFirst({ where: { id, tenantId: c.tenantId }, include: { user: { select: { telegramUserId: true } } } });
    if (!client) return fail('CLIENT_NOT_FOUND', 'not found');
    // занимающийся сам — и «тренер», и клиент: комментировать самому себе незачем
    if (client.userId === c.userId) return fail('FORBIDDEN', 'комментирует тренер');
    const text = body.text.trim();
    const key = { clientId_date_meal: { clientId: id, date: body.date, meal: body.meal } };
    if (!text) {
      await prisma.mealComment.deleteMany({ where: { clientId: id, date: body.date, meal: body.meal } });
      return ok({ removed: true });
    }
    const prev = await prisma.mealComment.findUnique({ where: key, select: { text: true } });
    await prisma.mealComment.upsert({
      where: key,
      update: { text, authorUserId: c.userId },
      create: { tenantId: c.tenantId, clientId: id, date: body.date, meal: body.meal, text, authorUserId: c.userId },
    });
    const tg = client.user?.telegramUserId;
    if (tg && prev?.text !== text) {
      const tz = validTimeZone(client.timeZone ?? TZ);
      const when = body.date === localDate(new Date(), tz)
        ? ''
        : ` (${new Date(`${body.date}T12:00:00Z`).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', timeZone: 'UTC' })})`;
      await tgCall('sendMessage', {
        chat_id: tg,
        text: `💬 Тренер — к ${MEAL_RU_OF[body.meal]}${when}:\n«${text}»`,
        reply_markup: openAppKeyboard('Открыть дневник', '/me/nutrition'),
      }).catch(() => undefined);
    }
    return ok({ meal: body.meal, text });
  });

  // вечернее напоминание о еде: включить/выключить может только сам человек
  app.put('/clients/:id/nutrition/reminders', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    const { id } = req.params as { id: string };
    const body = parse(z.object({ on: z.boolean() }), req.body);
    if (!body) return BAD();
    const r = await prisma.client.updateMany({ where: { id, tenantId: c.tenantId, userId: c.userId }, data: { foodReminders: body.on } });
    if (!r.count) return fail('FORBIDDEN', 'только свои напоминания');
    return ok({ on: body.on });
  });

  // Маршрут не под /clients — общий заслон «клиент видит только своё» (preHandler в
  // server.ts) его не касается. Без этой проверки клиент удалил бы еду соседа по залу,
  // зная id записи. Клиенту — только записи своей карточки, тренеру — любые в тенанте.
  app.delete('/nutrition-entries/:entryId', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    const { entryId } = req.params as { entryId: string };
    let clientId: string | undefined;
    if (c.role === 'client') {
      const own = await ownClientId(c);
      if (!own) return fail('FORBIDDEN', 'нет доступа');
      clientId = own;
    }
    const entry = await prisma.nutritionEntry.findFirst({ where: { id: entryId, tenantId: c.tenantId, ...(clientId ? { clientId } : {}) }, select: { id: true, photoId: true } });
    if (!entry) return ok({ ok: true });
    await prisma.nutritionEntry.delete({ where: { id: entry.id } });
    // последняя запись с тарелки ушла — и фото больше не показываем
    if (entry.photoId && !(await prisma.nutritionEntry.count({ where: { photoId: entry.photoId } }))) {
      await prisma.mealPhoto.deleteMany({ where: { id: entry.photoId } });
    }
    return ok({ ok: true });
  });
}
