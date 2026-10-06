import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { prisma } from '@fit/db';
import { DEFAULT_HABITS_CONFIG, HABITS, activeHabits, waterGoalGlasses, type HabitsConfig } from '@fit/shared/data';
import { planAdherence, sleepInsight } from '@fit/domain';
import { ok, fail, ctx } from './http.js';
import { localDate } from './time.js';
import { invalidateReadiness } from './readiness-cache.js';

/**
 * «Режим дня»: отметки привычек по дням и выбор привычек.
 *
 * Пути под /clients/:id — клиент видит и отмечает только свои (заслон в server.ts),
 * тренер может посмотреть режим своего клиента. Хранится одна строка на день.
 */

const DATE = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const ConfigSchema = z.object({
  off: z.array(z.string().max(40)).max(20),
  on: z.array(z.string().max(40)).max(20),
  custom: z.array(z.object({
    id: z.string().regex(/^custom_[a-z0-9]{4,20}$/),
    title: z.string().min(1).max(40),
    emoji: z.string().min(1).max(8),
  })).max(8),
});

function readConfig(raw: unknown): HabitsConfig {
  const parsed = ConfigSchema.safeParse(raw);
  return parsed.success ? parsed.data : DEFAULT_HABITS_CONFIG;
}

function knownIds(cfg: HabitsConfig): Set<string> {
  return new Set([...HABITS.map((h) => h.id), ...cfg.custom.map((c) => c.id)]);
}

export function registerHabits(app: FastifyInstance) {
  // последние 28 дней отметок + настройка; «сегодня» — по часам приложения
  app.get('/clients/:id/habits', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    const { id } = req.params as { id: string };
    const today = localDate(new Date());
    const from = localDate(new Date(Date.now() - 27 * 86_400_000));
    // настройка и отметки — разом: база далеко, по очереди это два обмена
    const [client, rows] = await Promise.all([
      prisma.client.findFirst({ where: { id, tenantId: c.tenantId }, select: { habitsConfig: true } }),
      prisma.clientHabitDay.findMany({
        where: { tenantId: c.tenantId, clientId: id, date: { gte: from } },
        select: { date: true, done: true },
      }),
    ]);
    if (!client) return fail('CLIENT_NOT_FOUND', 'not found');
    return ok({
      today,
      config: readConfig(client.habitsConfig),
      days: Object.fromEntries(rows.map((r) => [r.date, r.done])),
    });
  });

  // отметить / снять привычку за день (по умолчанию — за сегодня)
  app.post('/clients/:id/habits/toggle', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    const { id } = req.params as { id: string };
    const body = z.object({ habitId: z.string().max(40), on: z.boolean(), date: DATE.optional() }).safeParse(req.body ?? {});
    if (!body.success) return fail('BAD_REQUEST', 'Некорректные данные запроса');
    const client = await prisma.client.findFirst({ where: { id, tenantId: c.tenantId }, select: { habitsConfig: true } });
    if (!client) return fail('CLIENT_NOT_FOUND', 'not found');
    if (!knownIds(readConfig(client.habitsConfig)).has(body.data.habitId)) return fail('HABIT_NOT_FOUND', 'нет такой привычки');
    const today = localDate(new Date());
    const date = body.data.date ?? today;
    // отмечать можно сегодня и вчера (забыл вечером) — не переписывать историю задним числом
    if (date > today || date < localDate(new Date(Date.now() - 86_400_000))) return fail('BAD_DATE', 'можно отметить только сегодня или вчера');
    const row = await prisma.clientHabitDay.findUnique({ where: { clientId_date: { clientId: id, date } } });
    const set = new Set(row?.done ?? []);
    if (body.data.on) set.add(body.data.habitId); else set.delete(body.data.habitId);
    const done = [...set];
    await prisma.clientHabitDay.upsert({
      where: { clientId_date: { clientId: id, date } },
      update: { done },
      create: { tenantId: c.tenantId, clientId: id, date, done },
    });
    // сон, белок, вода ускоряют восстановление — карта тела пересчитывается сразу
    invalidateReadiness(c.tenantId, id);
    return ok({ date, done });
  });

  /**
   * Вода за день стаканами по 250 мл. Дошёл до нормы — привычка «Вода» отмечается сама,
   * убрал стакан ниже нормы — отметка снимается: два места про одно не должны спорить.
   * Дата — с телефона (день дневника питания), но не дальше вчера/сегодня.
   */
  app.put('/clients/:id/water', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    const { id } = req.params as { id: string };
    const body = z.object({ glasses: z.number().int().min(0).max(30), date: DATE.optional() }).safeParse(req.body ?? {});
    if (!body.success) return fail('BAD_REQUEST', 'Некорректные данные запроса');
    const client = await prisma.client.findFirst({ where: { id, tenantId: c.tenantId }, select: { currentWeightKg: true } });
    if (!client) return fail('CLIENT_NOT_FOUND', 'not found');
    const now = Date.now();
    const date = body.data.date ?? localDate(new Date());
    // телефон может жить в другом поясе — пускаем ±1 день от серверного «сегодня»
    if (date > localDate(new Date(now + 86_400_000)) || date < localDate(new Date(now - 2 * 86_400_000))) {
      return fail('BAD_DATE', 'воду отмечают за сегодня или вчера');
    }
    const goal = waterGoalGlasses(client.currentWeightKg ? Number(client.currentWeightKg) : null);
    const row = await prisma.clientHabitDay.findUnique({ where: { clientId_date: { clientId: id, date } } });
    const done = new Set(row?.done ?? []);
    if (body.data.glasses >= goal) done.add('water'); else done.delete('water');
    await prisma.clientHabitDay.upsert({
      where: { clientId_date: { clientId: id, date } },
      update: { water: body.data.glasses, done: [...done] },
      create: { tenantId: c.tenantId, clientId: id, date, water: body.data.glasses, done: [...done] },
    });
    invalidateReadiness(c.tenantId, id);
    return ok({ date, glasses: body.data.glasses, goal, done: [...done] });
  });

  // «Сон и выполнение плана»: как выполняется план после хорошего сна и после недосыпа.
  // Сон дня — из привычки «Сон», если она включена и день отмечался; иначе из чек-ина
  // «Как ты сегодня?» (4–5 — выспался, 1–2 — нет, 3 — не считаем).
  app.get('/clients/:id/sleep-insight', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    const { id } = req.params as { id: string };
    const since = new Date(Date.now() - 120 * 86_400_000);
    const [client, workouts, habitDays, checkins] = await Promise.all([
      prisma.client.findFirst({ where: { id, tenantId: c.tenantId }, select: { habitsConfig: true } }),
      prisma.workout.findMany({
        where: { tenantId: c.tenantId, clientId: id, status: 'completed', completedAt: { gte: since } },
        select: {
          completedAt: true,
          exercises: { select: { sets: { select: { plannedReps: true, plannedWeightKg: true, actualReps: true, actualWeightKg: true, completed: true } } } },
        },
      }),
      prisma.clientHabitDay.findMany({ where: { tenantId: c.tenantId, clientId: id, date: { gte: localDate(since) } }, select: { date: true, done: true } }),
      prisma.dailyCheckIn.findMany({ where: { tenantId: c.tenantId, clientId: id, date: { gte: since } }, select: { date: true, sleepQuality: true } }),
    ]);
    if (!client) return fail('CLIENT_NOT_FOUND', 'not found');
    const sleep = new Map<string, boolean>();
    for (const ch of checkins) {
      if (ch.sleepQuality >= 4) sleep.set(localDate(ch.date), true);
      else if (ch.sleepQuality <= 2) sleep.set(localDate(ch.date), false);
    }
    // привычка точнее оценки по смайлику — перекрывает чек-ин того же дня
    if (activeHabits(readConfig(client.habitsConfig)).some((h) => h.id === 'sleep')) {
      for (const d of habitDays) if (d.done.length) sleep.set(d.date, d.done.includes('sleep'));
    }
    const days = workouts.map((w) => ({
      date: localDate(w.completedAt!),
      ...planAdherence(w.exercises.flatMap((e) => e.sets.map((s) => ({
        plannedReps: s.plannedReps, plannedWeightKg: s.plannedWeightKg == null ? null : Number(s.plannedWeightKg),
        actualReps: s.actualReps, actualWeightKg: s.actualWeightKg == null ? null : Number(s.actualWeightKg),
        completed: s.completed,
      })))),
    }));
    return ok({ ...sleepInsight(days, sleep), tracking: sleep.size > 0 });
  });

  // какие привычки включены и свои
  app.put('/clients/:id/habits/config', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    const { id } = req.params as { id: string };
    const body = ConfigSchema.safeParse(req.body ?? {});
    if (!body.success) return fail('BAD_REQUEST', 'Некорректные данные запроса');
    const updated = await prisma.client.updateMany({ where: { id, tenantId: c.tenantId }, data: { habitsConfig: body.data } });
    if (!updated.count) return fail('CLIENT_NOT_FOUND', 'not found');
    return ok(body.data);
  });
}
