import type { WorkoutExercise } from '@fit/shared';

const kg = (n: number) => String(n).replace('.', ',');

/**
 * Подсказка у тренажёра, когда тренировка не в основном зале: «новый тренажёр — подбери
 * вес · в основном зале 60 × 8» или «тренажёр этого зала · в основном 60 × 8».
 */
export function gymHint(ex: Pick<WorkoutExercise, 'gym'>): string | null {
  const g = ex.gym;
  if (!g) return null;
  const home = g.home ? ` · в основном зале ${kg(g.home.weight)} × ${g.home.reps}` : '';
  return g.newHere ? `Новый тренажёр — подбери вес${home}` : `Вес этого зала${home}`;
}
