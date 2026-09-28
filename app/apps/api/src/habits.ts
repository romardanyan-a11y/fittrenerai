import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { prisma } from '@fit/db';
import { DEFAULT_HABITS_CONFIG, HABITS, type HabitsConfig } from '@fit/shared/data';
import { ok, fail, ctx } from './http.js';
import { localDate } from './time.js';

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
    const client = await prisma.client.findFirst({ where: { id, tenantId: c.tenantId }, select: { habitsConfig: true } });
    if (!client) return fail('CLIENT_NOT_FOUND', 'not found');
    const today = localDate(new Date());
    const from = localDate(new Date(Date.now() - 27 * 86_400_000));
    const rows = await prisma.clientHabitDay.findMany({
      where: { tenantId: c.tenantId, clientId: id, date: { gte: from } },
      select: { date: true, done: true },
    });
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
    return ok({ date, done });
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
