import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { prisma } from '@fit/db';
import { isGymDependent } from '@fit/domain';
import { ok, fail, ctx, canAccessClient } from './http.js';

/**
 * Залы клиента (владелец 06.10.2026: «пришёл в новый зал — тут совсем другие веса на
 * тренажёрах; пришлось писать их, и это полностью искажает статистику прогресса»).
 *
 * Пока залов нет, всё как раньше: у тренировок gymId = null. Первый «Новый зал» заводит и
 * «Основной зал» — в него переезжают все прежние тренировки. Дальше:
 * - новая тренировка встаёт в текущий зал клиента;
 * - тренажёры, блоки, Смит (isGymDependent) сравниваются только внутри зала: «в прошлый раз»,
 *   рекорды, вес на старт; прогресс и силовые — по основному залу;
 * - штанга, гантели, гири и своё тело — общие для всех залов.
 */

const BAD = () => fail('BAD_REQUEST', 'Некорректные данные запроса');
const parse = <S extends z.ZodTypeAny>(schema: S, body: unknown): z.infer<S> | null => {
  const r = schema.safeParse(body ?? {});
  return r.success ? r.data : null;
};

/** Зал тренировки для сравнения: без зала (старые записи, перенос) — основной. */
export const gymOf = (workoutGymId: string | null | undefined, homeGymId: string | null | undefined) => workoutGymId ?? homeGymId ?? null;

/** Условие «та же площадка» для запросов: основной зал включает и записи без зала. */
export function gymWhere(gymId: string | null, homeGymId: string | null) {
  return gymId && gymId === homeGymId ? { OR: [{ gymId }, { gymId: null }] } : { gymId };
}

/** Можно ли брать подход в статистику прогресса: тренажёры — только из основного зала. */
export function countsForProgress(ex: { nameEn?: string | null; equipment?: readonly string[] | null }, workoutGymId: string | null | undefined, homeGymId: string | null | undefined): boolean {
  return !isGymDependent(ex) || gymOf(workoutGymId, homeGymId) === (homeGymId ?? null);
}

async function gymsState(tenantId: string, clientId: string) {
  const client = await prisma.client.findFirst({ where: { id: clientId, tenantId }, select: { homeGymId: true, currentGymId: true } });
  if (!client) return null;
  const gyms = await prisma.clientGym.findMany({ where: { tenantId, clientId }, orderBy: { createdAt: 'asc' } });
  const counts = gyms.length
    ? await prisma.workout.groupBy({ by: ['gymId'], where: { tenantId, clientId, status: 'completed' }, _count: { _all: true } })
    : [];
  const countOf = (id: string) => counts.filter((c) => gymOf(c.gymId, client.homeGymId) === id).reduce((n, c) => n + c._count._all, 0);
  return {
    gyms: gyms.map((g) => ({ id: g.id, name: g.name, home: g.id === client.homeGymId, current: g.id === (client.currentGymId ?? client.homeGymId), workouts: countOf(g.id) })),
    homeGymId: client.homeGymId,
    currentGymId: client.currentGymId ?? client.homeGymId,
  };
}

/**
 * Веса тренажёров в зале: что было здесь в прошлый раз и что — в основном зале.
 * Только для тренировки не в основном зале и только для тренажёров/блоков.
 */
export async function gymHints(
  tenantId: string, clientId: string, gymId: string | null, homeGymId: string | null,
  exercises: Array<{ exerciseId: string; nameEn?: string | null; equipment?: readonly string[] | null }>,
  before: Date,
): Promise<Map<string, { newHere: boolean; here: { weight: number; reps: number } | null; home: { weight: number; reps: number } | null }>> {
  const out = new Map<string, { newHere: boolean; here: { weight: number; reps: number } | null; home: { weight: number; reps: number } | null }>();
  if (!gymId || !homeGymId || gymId === homeGymId) return out;
  for (const e of exercises) {
    if (!isGymDependent(e) || out.has(e.exerciseId)) continue;
    const [here, home] = await Promise.all([
      lastTop(tenantId, clientId, e.exerciseId, before, gymWhere(gymId, homeGymId)),
      lastTop(tenantId, clientId, e.exerciseId, before, gymWhere(homeGymId, homeGymId)),
    ]);
    out.set(e.exerciseId, { newHere: !here, here, home });
  }
  return out;
}

/** Самый тяжёлый сделанный подход последней тренировки упражнения в этом зале. */
async function lastTop(tenantId: string, clientId: string, exerciseId: string, before: Date, where: object) {
  const w = await prisma.workout.findFirst({
    where: { tenantId, clientId, status: 'completed', completedAt: { lt: before }, ...where, exercises: { some: { exerciseId, sets: { some: { completed: true } } } } },
    orderBy: { completedAt: 'desc' },
    select: { exercises: { where: { exerciseId }, select: { sets: { where: { completed: true }, select: { actualWeightKg: true, actualReps: true } } } } },
  });
  let top: { weight: number; reps: number } | null = null;
  for (const s of w?.exercises.flatMap((e) => e.sets) ?? []) {
    const weight = Number(s.actualWeightKg ?? 0);
    if (weight > 0 && (!top || weight > top.weight)) top = { weight, reps: s.actualReps ?? 0 };
  }
  return top;
}

export function registerGyms(app: FastifyInstance) {
  app.get('/clients/:id/gyms', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    const { id } = req.params as { id: string };
    if (!(await canAccessClient(c, id))) return fail('FORBIDDEN', 'нет доступа к другому клиенту');
    const st = await gymsState(c.tenantId, id);
    return st ? ok(st) : fail('CLIENT_NOT_FOUND', 'not found');
  });

  // новый зал; первый — заводит и «Основной зал», куда переезжают все прежние тренировки
  app.post('/clients/:id/gyms', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    const { id } = req.params as { id: string };
    const body = parse(z.object({ name: z.string().trim().min(1).max(40), current: z.boolean().default(true) }), req.body);
    if (!body) return BAD();
    if (!(await canAccessClient(c, id))) return fail('FORBIDDEN', 'нет доступа к другому клиенту');
    const client = await prisma.client.findFirst({ where: { id, tenantId: c.tenantId }, select: { homeGymId: true } });
    if (!client) return fail('CLIENT_NOT_FOUND', 'not found');
    if ((await prisma.clientGym.count({ where: { tenantId: c.tenantId, clientId: id } })) >= 10) return fail('TOO_MANY', 'Не больше 10 залов');
    await prisma.$transaction(async (tx) => {
      let home = client.homeGymId;
      if (!home) {
        const h = await tx.clientGym.create({ data: { tenantId: c.tenantId, clientId: id, name: 'Основной зал' } });
        home = h.id;
        await tx.workout.updateMany({ where: { tenantId: c.tenantId, clientId: id, gymId: null }, data: { gymId: home } });
        await tx.client.update({ where: { id }, data: { homeGymId: home, currentGymId: home } });
      }
      const g = await tx.clientGym.create({ data: { tenantId: c.tenantId, clientId: id, name: body.name } });
      if (body.current) await tx.client.update({ where: { id }, data: { currentGymId: g.id } });
    });
    return ok(await gymsState(c.tenantId, id));
  });

  // переименовать или сделать основным (переехал насовсем — прогресс теперь по нему)
  app.patch('/clients/:id/gyms/:gymId', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    const { id, gymId } = req.params as { id: string; gymId: string };
    const body = parse(z.object({ name: z.string().trim().min(1).max(40).optional(), home: z.literal(true).optional() }), req.body);
    if (!body) return BAD();
    if (!(await canAccessClient(c, id))) return fail('FORBIDDEN', 'нет доступа к другому клиенту');
    const g = await prisma.clientGym.findFirst({ where: { id: gymId, tenantId: c.tenantId, clientId: id } });
    if (!g) return fail('GYM_NOT_FOUND', 'not found');
    if (body.name) await prisma.clientGym.update({ where: { id: gymId }, data: { name: body.name } });
    if (body.home) await prisma.client.update({ where: { id }, data: { homeGymId: gymId } });
    return ok(await gymsState(c.tenantId, id));
  });

  // где тренируюсь сейчас — туда встают новые тренировки
  app.put('/clients/:id/gyms/current', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    const { id } = req.params as { id: string };
    const body = parse(z.object({ gymId: z.string().max(64) }), req.body);
    if (!body) return BAD();
    if (!(await canAccessClient(c, id))) return fail('FORBIDDEN', 'нет доступа к другому клиенту');
    const g = await prisma.clientGym.findFirst({ where: { id: body.gymId, tenantId: c.tenantId, clientId: id } });
    if (!g) return fail('GYM_NOT_FOUND', 'not found');
    await prisma.client.update({ where: { id }, data: { currentGymId: g.id } });
    return ok(await gymsState(c.tenantId, id));
  });

  // удалить зал: его тренировки переезжают в основной; основной удалить нельзя
  app.delete('/clients/:id/gyms/:gymId', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    const { id, gymId } = req.params as { id: string; gymId: string };
    if (!(await canAccessClient(c, id))) return fail('FORBIDDEN', 'нет доступа к другому клиенту');
    const client = await prisma.client.findFirst({ where: { id, tenantId: c.tenantId }, select: { homeGymId: true, currentGymId: true } });
    const g = await prisma.clientGym.findFirst({ where: { id: gymId, tenantId: c.tenantId, clientId: id } });
    if (!client || !g) return fail('GYM_NOT_FOUND', 'not found');
    if (g.id === client.homeGymId) return fail('HOME_GYM', 'Основной зал удалить нельзя — сначала сделайте основным другой');
    await prisma.$transaction([
      prisma.workout.updateMany({ where: { tenantId: c.tenantId, clientId: id, gymId }, data: { gymId: client.homeGymId } }),
      ...(client.currentGymId === gymId ? [prisma.client.update({ where: { id }, data: { currentGymId: client.homeGymId } })] : []),
      prisma.clientGym.delete({ where: { id: gymId } }),
    ]);
    return ok(await gymsState(c.tenantId, id));
  });

  /**
   * Зал тренировки: сменить посреди тренировки («я сегодня в другом») или поправить у
   * прошлой. Идущая — ещё и текущий зал клиента. Отвечает подсказками по тренажёрам:
   * что было в этом зале и в основном — приложение ставит их в несделанные подходы.
   */
  app.patch('/workouts/:id/gym', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    const { id } = req.params as { id: string };
    const body = parse(z.object({ gymId: z.string().max(64) }), req.body);
    if (!body) return BAD();
    const w = await prisma.workout.findFirst({
      where: { id, tenantId: c.tenantId },
      select: { id: true, clientId: true, status: true, startedAt: true, exercises: { select: { id: true, exerciseId: true, exercise: { select: { nameEn: true, equipment: true } } } } },
    });
    if (!w) return fail('WORKOUT_NOT_FOUND', 'not found');
    if (!(await canAccessClient(c, w.clientId))) return fail('FORBIDDEN', 'нельзя менять чужую тренировку');
    const g = await prisma.clientGym.findFirst({ where: { id: body.gymId, tenantId: c.tenantId, clientId: w.clientId } });
    if (!g) return fail('GYM_NOT_FOUND', 'not found');
    await prisma.workout.update({ where: { id }, data: { gymId: g.id } });
    if (w.status === 'in_progress' || w.status === 'planned') await prisma.client.update({ where: { id: w.clientId }, data: { currentGymId: g.id } });
    const client = await prisma.client.findFirst({ where: { id: w.clientId }, select: { homeGymId: true } });
    const hints = await gymHints(c.tenantId, w.clientId, g.id, client?.homeGymId ?? null,
      w.exercises.map((e) => ({ exerciseId: e.exerciseId, nameEn: e.exercise.nameEn, equipment: e.exercise.equipment })), w.startedAt ?? new Date());
    return ok({
      gymId: g.id,
      gymName: g.name,
      home: g.id === client?.homeGymId,
      exercises: w.exercises.map((e) => {
        const h = hints.get(e.exerciseId);
        return { id: e.id, exerciseId: e.exerciseId, gym: h ? { newHere: h.newHere, home: h.home } : null, prev: h?.here ?? null, dependent: isGymDependent(e.exercise) };
      }),
    });
  });
}
