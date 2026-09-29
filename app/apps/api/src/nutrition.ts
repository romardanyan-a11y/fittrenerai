import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { prisma } from '@fit/db';
import {
  nutritionTargets, goalFromText, mealSlotAt, MEAL_SLOTS, MEAL_SLOT_TIME,
  type ActivityLevel, type MealSlot,
} from '@fit/domain';
import { FoodItemSchema } from '@fit/shared';
import { ok, fail, ctx } from './http.js';
import { addDays, localDate, localDayRange, localHour, localInstant, localTime } from './time.js';
import { validTimeZone } from './program-schedule.js';
import { recognizeFoodAI, aiLive, type AiCallMeta } from './ai.js';
import { countWithLimit, refundUsage } from './entitlements.js';

/**
 * Дневник питания: записи по дням и приёмам пищи, счётчик калорий по фото и тексту.
 *
 * Пути под /clients/:id — клиент видит и пишет только своё (заслон в server.ts), тренер —
 * любого своего клиента. «Сегодня» считается по часовому поясу телефона (tz в запросе):
 * раньше день брался по часам сервера, а он живёт по UTC — в Москве дневник
 * обнулялся в три часа ночи, и ужин в 23:30 уходил на следующий день.
 */

const DATE = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const MEAL = z.enum(MEAL_SLOTS as [MealSlot, ...MealSlot[]]);
const TZ_FIELD = z.string().max(64).optional();

/**
 * Распознаваний еды в месяц — на человека, а не на тренера: клиенты тренера не делят
 * один запас на всех. Четыре в день с запасом; одно фото стоит меньше рубля.
 */
const FOOD_AI_LIMIT = Number(process.env.FOOD_AI_MONTHLY_LIMIT ?? 120);
const FOOD_PHOTO_MAX = 6 * 1024 * 1024;
const FOOD_RATE = { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } };

const parse = <S extends z.ZodTypeAny>(schema: S, body: unknown): z.infer<S> | null => {
  const r = schema.safeParse(body);
  return r.success ? r.data : null;
};
const BAD = () => fail('BAD_REQUEST', 'Некорректные данные запроса');

// Цели ккал/БЖУ считаются на лету из профиля клиента (та же формула, что и AI-план
// питания) — не хранятся отдельно, поэтому не разъедутся с весом и целью.
function clientTargets(client: { currentWeightKg: unknown; heightCm: unknown; sex: string | null; birthDate: Date | null; primaryGoal: string | null; activityLevel?: string | null }) {
  const age = client.birthDate
    ? Math.floor((Date.now() - client.birthDate.getTime()) / (365.25 * 24 * 3600 * 1000))
    : null;
  return nutritionTargets({
    weightKg: client.currentWeightKg ? Number(client.currentWeightKg) : 75,
    heightCm: client.heightCm ? Number(client.heightCm) : null,
    sex: (client.sex as 'male' | 'female' | null) ?? null,
    age, goal: goalFromText(client.primaryGoal),
    activity: (client.activityLevel as ActivityLevel | null | undefined) ?? null,
  });
}

const isMeal = (v: string | null): v is MealSlot => !!v && (MEAL_SLOTS as string[]).includes(v);

/**
 * Момент записи. Сегодня — сейчас. Задним числом («вчера забыл записать обед») —
 * середина приёма в тот день, чтобы запись встала на свой день и своё место.
 */
function loggedAtFor(date: string | undefined, meal: MealSlot | undefined, tz: string): Date {
  const now = new Date();
  if (!date || date >= localDate(now, tz)) return now;
  return localInstant(date, MEAL_SLOT_TIME[meal ?? 'lunch'], tz);
}

export function registerNutrition(app: FastifyInstance) {
  // день дневника + семь дней для полоски недели; без date — сегодня
  app.get('/clients/:id/nutrition', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    const { id } = req.params as { id: string };
    const q = req.query as { date?: string; tz?: string };
    const client = await prisma.client.findFirst({ where: { id, tenantId: c.tenantId } });
    if (!client) return fail('CLIENT_NOT_FOUND', 'not found');
    const tz = validTimeZone(q.tz);
    const today = localDate(new Date(), tz);
    const date = q.date && DATE.safeParse(q.date).success && q.date <= today ? q.date : today;
    const day = localDayRange(date, tz);
    const weekStart = localDayRange(addDays(date, -6), tz).gte;

    const all = await prisma.nutritionEntry.findMany({
      where: { tenantId: c.tenantId, clientId: id, loggedAt: { gte: weekStart, lt: day.lt } },
      orderBy: { loggedAt: 'asc' },
    });
    const entries = all.filter((e) => e.loggedAt >= day.gte);
    const targets = clientTargets(client);
    const sum = (f: (e: (typeof entries)[number]) => number) => entries.reduce((t, e) => t + f(e), 0);
    const byDate = new Map<string, number>();
    for (const e of all) {
      const d = localDate(e.loggedAt, tz);
      byDate.set(d, (byDate.get(d) ?? 0) + e.kcal);
    }
    return ok({
      date,
      targetKcal: targets.kcal,
      consumedKcal: sum((e) => e.kcal),
      protein: { current: sum((e) => e.protein), target: targets.protein },
      fat: { current: sum((e) => e.fat), target: targets.fat },
      carbs: { current: sum((e) => e.carbs), target: targets.carbs },
      meals: entries.map((e) => ({
        id: e.id, name: e.name, kcal: e.kcal, time: localTime(e.loggedAt, tz),
        protein: e.protein, fat: e.fat, carbs: e.carbs,
        meal: isMeal(e.meal) ? e.meal : mealSlotAt(localHour(e.loggedAt, tz)),
        grams: e.grams, source: e.source as 'manual' | 'photo' | 'text' | null,
      })),
      week: Array.from({ length: 7 }, (_, i) => {
        const d = addDays(date, i - 6);
        return { date: d, kcal: byDate.get(d) ?? 0 };
      }),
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
      source: z.enum(['photo', 'text']),
      date: DATE.optional(),
      tz: TZ_FIELD,
    }), req.body);
    if (!body) return BAD();
    const client = await prisma.client.findFirst({ where: { id, tenantId: c.tenantId }, select: { id: true } });
    if (!client) return fail('CLIENT_NOT_FOUND', 'not found');
    const loggedAt = loggedAtFor(body.date, body.meal, validTimeZone(body.tz));
    const r = await prisma.nutritionEntry.createMany({
      data: body.items.map((i) => ({
        tenantId: c.tenantId, clientId: id, name: i.name.trim(), kcal: i.kcal,
        protein: i.protein, fat: i.fat, carbs: i.carbs, grams: i.grams,
        meal: body.meal, source: body.source, loggedAt,
      })),
    });
    return ok({ count: r.count });
  });

  /**
   * Распознать еду. Ничего не записывает: ответ — черновик, который человек правит.
   * Лимит списываем до вызова модели (иначе десять параллельных запросов проскочат),
   * а при сбое или «на фото не еда» возвращаем — платить лимитом за ошибку нечестно.
   */
  async function recognize(
    c: { tenantId: string; userId: string },
    clientId: string,
    input: { image?: { data: Buffer; mime: string }; text?: string },
  ) {
    const client = await prisma.client.findFirst({ where: { id: clientId, tenantId: c.tenantId }, select: { id: true } });
    if (!client) return fail('CLIENT_NOT_FOUND', 'not found');
    const metric = `food_ai:${clientId}`;
    const usage = await countWithLimit(c.tenantId, metric, FOOD_AI_LIMIT);
    if (!usage.allowed) {
      return fail('LIMIT_REACHED', `Распознавания на этот месяц закончились (${usage.limit}). Пока можно записывать вручную.`);
    }
    const meta: AiCallMeta = {};
    const started = Date.now();
    const res = await recognizeFoodAI(input, meta);
    await prisma.aiRequest.create({
      data: {
        tenantId: c.tenantId, userId: c.userId, clientId, type: input.image ? 'food_photo' : 'food_text',
        status: res ? (res.items.length ? 'ok' : 'empty') : 'error',
        model: meta.model ?? `none(${meta.fallback ?? 'error'})`, latencyMs: Date.now() - started,
        tokenUsage: meta.usage ?? undefined,
      },
    }).catch(() => undefined);
    if (!res || res.items.length === 0) await refundUsage(c.tenantId, metric);
    if (!res) {
      return fail(aiLive ? 'AI_FAILED' : 'AI_UNAVAILABLE', 'Не получилось распознать — попробуй ещё раз или запиши вручную');
    }
    const used = res.items.length ? usage.used : usage.used - 1;
    return ok({ ...res, left: usage.limit >= 0 ? Math.max(0, usage.limit - used) : null });
  }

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
    return recognize(c, id, { image: { data, mime } });
  });

  app.post('/clients/:id/nutrition/recognize/text', FOOD_RATE, async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    const { id } = req.params as { id: string };
    const body = parse(z.object({ text: z.string().trim().min(2).max(500) }), req.body);
    if (!body) return BAD();
    return recognize(c, id, { text: body.text });
  });

  // Маршрут не под /clients — общий заслон «клиент видит только своё» (preHandler в
  // server.ts) его не касается. Без этой проверки клиент удалил бы еду соседа по залу,
  // зная id записи. Клиенту — только записи своей карточки, тренеру — любые в тенанте.
  app.delete('/nutrition-entries/:entryId', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    const { entryId } = req.params as { entryId: string };
    let clientId: string | undefined;
    if (c.role === 'client') {
      const own = await prisma.client.findFirst({ where: { tenantId: c.tenantId, userId: c.userId }, select: { id: true } });
      if (!own) return fail('FORBIDDEN', 'нет доступа');
      clientId = own.id;
    }
    await prisma.nutritionEntry.deleteMany({ where: { id: entryId, tenantId: c.tenantId, ...(clientId ? { clientId } : {}) } });
    return ok({ ok: true });
  });
}
