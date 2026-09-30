import { prisma, Prisma } from '@fit/db';
import { checkinAdjust, muscleAdjust, combinedFactor, loadModelFor, roundToPlate } from '@fit/domain';
import type { LiveReadiness } from './readiness-cache.js';

/**
 * Веса тренировки — по самочувствию сегодня и восстановлению мышц (domain/day-adjust.ts).
 * Вызывается один раз, как только у тренировки появились подходы из программы или
 * шаблона. Исходные веса запоминаем: тренер одним тапом вернёт «как в плане».
 */

/** Готовность мышц считает server.ts (liveReadinessMany) — он и подставляет её сюда. */
let readinessOf: ((tenantId: string, clientId: string) => Promise<LiveReadiness>) | null = null;
export function setReadinessProvider(fn: (tenantId: string, clientId: string) => Promise<LiveReadiness>): void {
  readinessOf = fn;
}

export interface LoadAdjust {
  /** на сколько процентов в среднем снижены веса */
  pct: number;
  reasons: string[];
  /** true — сейчас стоят сниженные веса; false — тренер вернул план */
  applied: boolean;
  original: Record<string, number>;
  adjusted: Record<string, number>;
}

function todayDate(): Date {
  const d = new Date(); d.setHours(0, 0, 0, 0);
  return d;
}

/** Что показать в тренировке: без карт весов по подходам. */
export function loadAdjustDto(raw: unknown): { pct: number; reasons: string[]; applied: boolean } | null {
  if (!raw || typeof raw !== 'object') return null;
  const a = raw as Partial<LoadAdjust>;
  if (typeof a.pct !== 'number' || !Array.isArray(a.reasons)) return null;
  return { pct: a.pct, reasons: a.reasons.filter((r): r is string => typeof r === 'string'), applied: a.applied !== false };
}

async function writeWeights(updates: Array<{ id: string; kg: number }>): Promise<void> {
  if (!updates.length) return;
  // одним запросом: база далеко, по запросу на подход вышло бы секунды
  await prisma.$executeRaw`
    UPDATE "WorkoutSet" AS s SET "plannedWeightKg" = v.kg
    FROM (VALUES ${Prisma.join(updates.map((u) => Prisma.sql`(${u.id}, ${u.kg}::numeric)`))}) AS v(id, kg)
    WHERE s.id = v.id AND s.completed = false`;
}

export async function adjustWorkoutForDay(tenantId: string, workoutId: string, clientId: string): Promise<LoadAdjust | null> {
  const [checkin, live, exercises] = await Promise.all([
    prisma.dailyCheckIn.findUnique({ where: { tenantId_clientId_date: { tenantId, clientId, date: todayDate() } } }),
    readinessOf ? readinessOf(tenantId, clientId).catch(() => null) : Promise.resolve(null),
    prisma.workoutExercise.findMany({
      where: { workoutId, tenantId },
      include: {
        exercise: {
          select: {
            id: true, nameEn: true, equipment: true,
            muscles: { where: { involvement: 'primary' }, select: { muscleGroup: { select: { slug: true, nameRu: true } } } },
          },
        },
        sets: { where: { completed: false }, select: { id: true, plannedWeightKg: true } },
      },
    }),
  ]);
  const day = checkinAdjust(checkin);
  const tired = new Map<string, string>();
  const updates: Array<{ id: string; kg: number }> = [];
  const original: Record<string, number> = {};
  const adjusted: Record<string, number> = {};
  let dropSum = 0;
  for (const we of exercises) {
    const prim = we.exercise.muscles.map((m) => m.muscleGroup);
    const scores = prim.map((m) => live?.scores[m.slug]).filter((x): x is number => typeof x === 'number');
    const mf = muscleAdjust(scores.length ? Math.min(...scores) : null);
    if (mf < 1) for (const m of prim) if ((live?.scores[m.slug] ?? 100) < 60) tired.set(m.slug, m.nameRu.toLowerCase());
    const f = combinedFactor(day.factor, mf);
    if (f >= 1) continue;
    const step = loadModelFor(we.exercise)?.step ?? 2.5;
    for (const s of we.sets) {
      const kg = s.plannedWeightKg != null ? Number(s.plannedWeightKg) : 0;
      if (!(kg > 0)) continue;
      const next = roundToPlate(kg * f, step);
      if (next > 0 && next < kg) {
        updates.push({ id: s.id, kg: next });
        original[s.id] = kg;
        adjusted[s.id] = next;
        dropSum += 1 - next / kg;
      }
    }
  }
  if (!updates.length) return null;
  const reasons = [...day.reasons, ...(tired.size ? [`не восстановились: ${[...tired.values()].slice(0, 3).join(', ')}`] : [])];
  const adj: LoadAdjust = { pct: Math.max(1, Math.round((dropSum / updates.length) * 100)), reasons, applied: true, original, adjusted };
  await writeWeights(updates);
  await prisma.workout.update({ where: { id: workoutId }, data: { loadAdjust: adj as unknown as Prisma.InputJsonValue } });
  return adj;
}

/** Тренер вернул «как в плане» (applied=false) или снова облегчил (true) — только несделанные подходы. */
export async function toggleLoadAdjust(workoutId: string, apply: boolean): Promise<boolean> {
  const w = await prisma.workout.findUnique({ where: { id: workoutId }, select: { loadAdjust: true } });
  const a = w?.loadAdjust as Partial<LoadAdjust> | null | undefined;
  if (!a?.original || !a.adjusted) return false;
  const map = apply ? a.adjusted : a.original;
  await writeWeights(Object.entries(map).map(([id, kg]) => ({ id, kg })));
  await prisma.workout.update({ where: { id: workoutId }, data: { loadAdjust: { ...a, applied: apply } as unknown as Prisma.InputJsonValue } });
  return true;
}
