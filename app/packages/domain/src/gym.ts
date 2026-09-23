/**
 * Режим зала: куда перейти после отметки подхода.
 *
 * Структурный тип, а не WorkoutExercise из @fit/shared: домену нужны только
 * порядок, связка суперсета и отметки подходов.
 */
export interface GymExercise {
  id: string;
  orderIndex: number;
  supersetGroup?: string | null;
  sets: Array<{ done: boolean }>;
}

const hasUndone = (ex: GymExercise) => ex.sets.some((s) => !s.done);

/**
 * Следующее упражнение после отметки подхода в `fromId`.
 *
 * Суперсет: следующее упражнение связки, где остались подходы, затем — снова
 * первое в связке (следующий круг). Обычное упражнение: оно же, пока в нём
 * есть подходы, потом следующее по порядку, а если впереди всё сделано —
 * первое пропущенное с начала. Всё сделано — null.
 */
export function nextGymFocus(exercises: GymExercise[], fromId: string): string | null {
  const exs = [...exercises].sort((a, b) => a.orderIndex - b.orderIndex);
  const i = exs.findIndex((e) => e.id === fromId);
  const cur = exs[i];
  if (!cur) return exs.find(hasUndone)?.id ?? null;
  const grp = cur.supersetGroup ?? null;
  if (grp) {
    const members = exs.filter((e) => e.supersetGroup === grp);
    const pos = members.findIndex((e) => e.id === cur.id);
    const after = members.slice(pos + 1).find(hasUndone) ?? members.find(hasUndone);
    if (after) return after.id;
  } else if (hasUndone(cur)) {
    return cur.id;
  }
  return exs.slice(i + 1).find(hasUndone)?.id ?? exs.find(hasUndone)?.id ?? null;
}
