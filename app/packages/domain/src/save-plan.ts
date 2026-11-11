/**
 * План вернувшихся строк при сохранении тренировки (PATCH /workouts/:id).
 *
 * Сохранение пишет только факт: план ставят программа, шаблон и генератор, а новый подход сверх
 * плана плана не имеет. Но «Мало времени» снимает подходы и упражнения, фоновая отправка удаляет
 * их на сервере, а «Вернуть как было» возвращает их на телефоне с прежними серверными id. Такая
 * строка создаётся заново, и без плана из тела у неё пропадали повторы и вес по плану: калибровка
 * программы, «Как в плане» и «На следующий раз» её больше не видели.
 *
 * Отличаем по id: сервер выдаёт UUID, телефон своим строкам даёт `set_…` и `we_…`.
 */

const SERVER_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Строка уже была на сервере: id выдала база, а не телефон. */
export function isServerRowId(id: unknown): id is string {
  return typeof id === 'string' && SERVER_ID.test(id);
}

const finite = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const weightOrNull = (x: unknown) => (finite(x) && x >= 0 ? x : null);
const countOrNull = (x: unknown) => (finite(x) && x >= 1 ? Math.round(x) : null);

export interface RestoredSetPlan {
  plannedWeightKg: number | null;
  plannedReps: number | null;
}

/** План вернувшегося подхода; у нового подхода с телефона плана нет — null, даже если поля пришли. */
export function restoredSetPlan(st: { id?: string | null; plannedWeight?: number | null; plannedReps?: number | null }): RestoredSetPlan | null {
  if (!isServerRowId(st?.id)) return null;
  return { plannedWeightKg: weightOrNull(st.plannedWeight), plannedReps: countOrNull(st.plannedReps) };
}

export interface RestoredExercisePlan {
  plannedRpe: number | null;
  plannedRepsMin: number | null;
  plannedRepsMax: number | null;
  tempo: string | null;
}

/** План вернувшегося упражнения: запас, диапазон повторов и темп. Новое с телефона — без плана. */
export function restoredExercisePlan(ex: {
  id?: string | null; targetRpe?: number | null; tempo?: string | null; repsMin?: number | null; repsMax?: number | null;
}): RestoredExercisePlan | null {
  if (!isServerRowId(ex?.id)) return null;
  const rpe = finite(ex.targetRpe) && ex.targetRpe >= 1 && ex.targetRpe <= 10 ? ex.targetRpe : null;
  const max = countOrNull(ex.repsMax);
  let min = countOrNull(ex.repsMin);
  // низ выше верха — не диапазон: оставляем только верх
  if (min != null && max != null && min > max) min = null;
  const tempo = typeof ex.tempo === 'string' && ex.tempo.trim() ? ex.tempo.trim().slice(0, 16) : null;
  return { plannedRpe: rpe, plannedRepsMin: min, plannedRepsMax: max, tempo };
}
