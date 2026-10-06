import type { WorkoutSet } from '@fit/shared';
import { scaleSets, stepForEquipment } from '@fit/domain';

/**
 * Подходы при замене упражнения: рабочие — пересчитанным весом, разминка и «лесенка» — в той
 * же доле от рабочего (раньше один вес ставился во все подходы, а у упражнения без веса
 * оставался старый — «отжимания 80 кг»). Отметки сделанного сбрасываются.
 */
export function swappedSets(old: WorkoutSet[], newTop: number | null, equipment: string[]): WorkoutSet[] {
  const top = old.reduce<number | null>((m, s) => (s.weight > 0 && (m == null || s.weight > m) ? s.weight : m), null);
  const weights = scaleSets(old.map((s) => (s.weight > 0 ? s.weight : null)), top, newTop, newTop == null ? null : stepForEquipment(equipment));
  return old.map((s, i) => ({ ...s, done: false, weight: weights[i] ?? 0 }));
}

/** Самый тяжёлый подход упражнения — от него считается вес замены (разминка не занижает). */
export function topSet(sets: WorkoutSet[]): { weight: number; reps: number } | null {
  return sets.reduce<{ weight: number; reps: number } | null>((b, s) => (!b || s.weight > b.weight ? { weight: s.weight, reps: s.reps } : b), null);
}
