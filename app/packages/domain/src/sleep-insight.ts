/**
 * «Сон и выполнение плана» из «Ромы»: как человек выполняет план после хорошего сна
 * и после недосыпа — на его собственных тренировках, а не по статьям.
 *
 * Выполнение — доля подходов по плану, сделанных не хуже плана (повторы не меньше,
 * вес не меньше). Сравниваем, только когда в каждой группе хотя бы две тренировки:
 * по одной случайность решает больше, чем сон.
 */

export interface PlanSet {
  plannedReps: number | null;
  plannedWeightKg: number | null;
  actualReps: number | null;
  actualWeightKg: number | null;
  completed: boolean;
}

export interface PlanDay {
  /** местная дата тренировки «YYYY-MM-DD» */
  date: string;
  planned: number;
  met: number;
}

export interface SleepInsight {
  good: { workouts: number; pct: number } | null;
  poor: { workouts: number; pct: number } | null;
  /** на сколько процентных пунктов лучше после хорошего сна; нет сравнения — null */
  diff: number | null;
  /** сколько ещё тренировок с отметкой сна нужно для сравнения */
  need: number;
}

/** Меньше шести подходов по плану — слишком мало, чтобы судить о выполнении. */
export const MIN_PLANNED_SETS = 6;
const MIN_PER_GROUP = 2;

/** Сколько подходов было по плану и сколько сделано не хуже плана. */
export function planAdherence(sets: PlanSet[]): { planned: number; met: number } {
  let planned = 0;
  let met = 0;
  for (const s of sets) {
    if (s.plannedReps == null || s.plannedReps <= 0) continue;
    planned += 1;
    const repsOk = (s.actualReps ?? 0) >= s.plannedReps;
    const weightOk = !s.plannedWeightKg || (s.actualWeightKg ?? 0) >= s.plannedWeightKg - 0.01;
    if (s.completed && repsOk && weightOk) met += 1;
  }
  return { planned, met };
}

/** sleep: дата → выспался ли (нет даты — сон в тот день не отмечен, тренировку не считаем). */
export function sleepInsight(days: PlanDay[], sleep: Map<string, boolean>): SleepInsight {
  const good: number[] = [];
  const poor: number[] = [];
  for (const d of days) {
    if (d.planned < MIN_PLANNED_SETS || !sleep.has(d.date)) continue;
    (sleep.get(d.date) ? good : poor).push(d.met / d.planned);
  }
  const pct = (xs: number[]) => Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 100);
  const need = Math.max(0, MIN_PER_GROUP - good.length) + Math.max(0, MIN_PER_GROUP - poor.length);
  const g = good.length ? { workouts: good.length, pct: pct(good) } : null;
  const p = poor.length ? { workouts: poor.length, pct: pct(poor) } : null;
  return { good: g, poor: p, diff: need === 0 && g && p ? g.pct - p.pct : null, need };
}
