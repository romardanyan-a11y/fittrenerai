import type { FastifyInstance } from 'fastify';
import { prisma } from '@fit/db';
import { ok, fail, ctx } from './http.js';

/**
 * «Первые шаги» тренера на «Сегодня» (разбор пути нового тренера 07.10.2026): у клиента
 * чек-лист есть, у тренера не было — после первого клиента он оставался с пустым экраном и
 * без подсказки, что дальше. Пять шагов до первой проведённой тренировки; что сделано — из базы.
 */
export function registerFirstSteps(app: FastifyInstance) {
  app.get('/coach/first-steps', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    if (c.role === 'client') return fail('FORBIDDEN', 'только для тренера');
    const t = { tenantId: c.tenantId };
    const [clients, connected, firstClient, firstUnconnected, programs, scheduled, workouts] = await Promise.all([
      prisma.client.count({ where: { ...t, status: 'active' } }),
      prisma.client.count({ where: { ...t, status: 'active', userId: { not: null } } }),
      prisma.client.findFirst({ where: { ...t, status: 'active' }, orderBy: { createdAt: 'asc' }, select: { id: true } }),
      prisma.client.findFirst({ where: { ...t, status: 'active', userId: null }, orderBy: { createdAt: 'asc' }, select: { id: true } }),
      prisma.clientProgram.count({ where: t }),
      prisma.workout.count({ where: { ...t, scheduledAt: { not: null } } }),
      prisma.workout.count({ where: { ...t, status: 'completed' } }),
    ]);
    return ok({
      clients, connected, programs, scheduled, workouts,
      firstClientId: firstClient?.id ?? null,
      firstUnconnectedId: firstUnconnected?.id ?? null,
    });
  });
}
