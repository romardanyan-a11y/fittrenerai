import { roundToPlate } from './units.js';

/** Цифры упражнения в дне программы — то, что тренер правит карандашом. */
export interface DayExerciseNums {
  exerciseId: string;
  sets: number;
  reps: number;
  weightKg: number | null;
  restSeconds: number;
  repsMin?: number;
  repsMax?: number;
}

/**
 * Правку цифр одной недели — в следующую неделю того же дня, не ломая рост программы:
 * прибавка подходов и повторов та же (3 → 4 подхода: в разгрузке 2 → 3), вес — в той же
 * пропорции (+10 % на 2-й неделе — +10 % и дальше), отдых — тот же. Раньше правка жила
 * только в одной неделе, и «4 подхода вместо 3» приходилось ставить в каждой.
 */
export function carryDayEdit<E extends DayExerciseNums>(later: E, before: DayExerciseNums, after: DayExerciseNums): E {
  const out: E = { ...later };
  if (after.sets !== before.sets) out.sets = Math.max(1, later.sets + (after.sets - before.sets));
  if (after.reps !== before.reps) {
    out.reps = Math.max(1, later.reps + (after.reps - before.reps));
    // диапазон «8–10» после правки уже не тот — остаётся одно число
    out.repsMin = undefined;
    out.repsMax = undefined;
  }
  if ((after.weightKg ?? 0) !== (before.weightKg ?? 0)) {
    if (!after.weightKg) out.weightKg = null;
    else if (before.weightKg && later.weightKg) {
      const w = later.weightKg * (after.weightKg / before.weightKg);
      // гантели и блоки — шагом 1 кг, штанга и тренажёры — 2,5
      out.weightKg = roundToPlate(w, w < 20 ? 1 : 2.5) || after.weightKg;
    } else out.weightKg = after.weightKg;
  }
  if (after.restSeconds !== before.restSeconds) out.restSeconds = after.restSeconds;
  return out;
}

/** Поменялись ли цифры упражнения (подходы, повторы, вес, отдых). */
export function numsChanged(a: DayExerciseNums, b: DayExerciseNums): boolean {
  return a.sets !== b.sets || a.reps !== b.reps || (a.weightKg ?? 0) !== (b.weightKg ?? 0) || a.restSeconds !== b.restSeconds;
}
