import type { FastifyInstance } from 'fastify';
import { prisma } from '@fit/db';
import { ok, fail, ctx } from './http.js';
import { addDays, localDate, localDayRange, localWeekday } from './time.js';
import { NOT_SELF_PROGRAM, validTimeZone } from './program-schedule.js';

/**
 * Цифры для «Сегодня» тренера — в том же виде, что кольца и полоса недели у клиента:
 * тренировки сегодня (проведено из всех), клиенты в работе (тренировались за 7 дней),
 * ведут дневник питания; по дням недели — сколько записей и сколько проведено.
 */
export function registerCoachDay(app: FastifyInstance) {
  app.get('/analytics/coach-day', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    if (c.role !== 'owner' && c.role !== 'coach') return fail('FORBIDDEN', 'только для тренера');
    const q = req.query as { tz?: string };
    const tz = validTimeZone(q.tz);
    const now = new Date();
    const today = localDate(now, tz);
    // понедельник этой недели
    const monday = addDays(today, -((localWeekday(now, tz) + 6) % 7));
    const days = Array.from({ length: 7 }, (_, i) => addDays(monday, i));
    const from = localDayRange(days[0]!, tz).gte;
    const to = localDayRange(days[6]!, tz).lt;
    const weekAgo = new Date(now.getTime() - 7 * 86_400_000);

    const [planned, done, clients, trained, eaters] = await Promise.all([
      prisma.workout.findMany({
        where: { tenantId: c.tenantId, status: { in: ['planned', 'in_progress'] }, scheduledAt: { gte: from, lt: to }, ...NOT_SELF_PROGRAM },
        select: { scheduledAt: true },
      }),
      prisma.workout.findMany({
        // как и записи: самостоятельные тренировки клиентов по программе — не встречи тренера
        where: { tenantId: c.tenantId, status: 'completed', completedAt: { gte: from, lt: to }, ...NOT_SELF_PROGRAM },
        select: { completedAt: true },
      }),
      prisma.client.count({ where: { tenantId: c.tenantId, status: 'active' } }),
      prisma.workout.findMany({
        where: { tenantId: c.tenantId, status: 'completed', completedAt: { gte: weekAgo }, client: { status: 'active' } },
        select: { clientId: true }, distinct: ['clientId'],
      }),
      prisma.nutritionEntry.findMany({
        where: { tenantId: c.tenantId, loggedAt: { gte: weekAgo } },
        select: { clientId: true }, distinct: ['clientId'],
      }),
    ]);
    const count = (dates: Array<Date | null>, d: string) => dates.filter((x) => x && localDate(x, tz) === d).length;
    const week = days.map((d) => ({
      date: d,
      planned: count(planned.map((w) => w.scheduledAt), d),
      done: count(done.map((w) => w.completedAt), d),
    }));
    const t = week.find((d) => d.date === today)!;
    return ok({
      today,
      todayDone: t.done,
      todayTotal: t.done + t.planned,
      week,
      clients,
      activeClients: trained.length,
      foodTrackers: eaters.length,
    });
  });
}
