import { prisma, Prisma } from '@fit/db';
import { liveRunning } from '@fit/domain';

/**
 * Одна идущая тренировка на клиента (а не на тренера: тренер ведёт нескольких сразу). Раньше старт
 * на втором устройстве — сайт на компьютере, вторая вкладка, тренер при тренировке, которую клиент
 * ведёт сам, — создавал вторую идущую: черновик лежит только на первом телефоне. Правила — в
 * domain/unfinished-workout.ts (liveRunning, startDecision).
 */
type Db = Prisma.TransactionClient | typeof prisma;

/** Один старт тренировки клиента за раз: иначе два запроса одновременно оба не увидели бы идущую. */
export const lockWorkoutRun = (tx: Prisma.TransactionClient, clientId: string) =>
  tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`workout-run:${clientId}`}))`;

/** Идущая тренировка клиента, в которой есть жизнь (простой меньше 3 часов); exceptId — кроме этой. */
export async function liveWorkoutOf(db: Db, tenantId: string, clientId: string, now = new Date(), exceptId?: string) {
  const rows = await db.workout.findMany({
    where: { tenantId, clientId, status: 'in_progress', ...(exceptId ? { id: { not: exceptId } } : {}) },
    orderBy: { startedAt: 'desc' },
    select: { id: true, startedAt: true, lastActiveAt: true },
    take: 5,
  });
  return rows.find((w) => w.startedAt && liveRunning({
    startedAtMs: w.startedAt.getTime(), lastActiveAtMs: w.lastActiveAt?.getTime() ?? null, nowMs: now.getTime(),
  })) ?? null;
}
