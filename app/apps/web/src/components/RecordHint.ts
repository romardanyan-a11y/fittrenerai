import { useQuery } from '@tanstack/react-query';
import { estimate1rm } from '@fit/domain';
import { isTimedExercise } from '@fit/shared';
import type { WorkoutExercise } from '@fit/shared';
import { api } from '../api/index.js';

/**
 * «До рекорда» перед подходом (15.10.2026, «чем ближе цель, тем сильнее хочется дожать»):
 * сколько повторов с весом этого подхода дадут новый максимум на раз. Рекорд — тот же расчёт,
 * что у живого «Новый рекорд!» после подхода (set-feedback: больше лучшего на 0,5 %).
 * Показываем, только когда рекорд реален: не дальше двух повторов сверх плана.
 * null — истории нет (первый раз рекордом не зовём), вес нулевой или упражнение на время.
 */
export function useRecordHint(clientId: string, ex: WorkoutExercise | undefined, set: { weight: number; reps: number; done?: boolean } | undefined): string | null {
  const { data } = useQuery({ queryKey: ['exercise-progress', clientId], queryFn: () => api.getExerciseProgress(clientId), enabled: !!clientId, staleTime: 5 * 60_000 });
  if (!ex || !set || set.done || !(set.weight > 0) || !(set.reps > 0) || isTimedExercise(ex.name)) return null;
  const prior = data?.exercises.find((x) => x.exerciseId === ex.exerciseId && x.kind === 'weight')?.best;
  if (prior == null || prior <= 0) return null;
  const today = Math.max(0, ...ex.sets.filter((s) => s.done && s.weight > 0 && s.reps > 0).map((s) => estimate1rm(s.weight, s.reps)));
  const best = Math.max(prior, today);
  let need: number | null = null;
  for (let r = 1; r <= 30; r++) if (estimate1rm(set.weight, r) > best * 1.005) { need = r; break; }
  if (need == null || need > set.reps + 2) return null;
  const kg = String(set.weight).replace('.', ',');
  return need <= set.reps ? `${kg} × ${set.reps} по плану — уже рекорд` : `рекорд — ${kg} × ${need}`;
}
