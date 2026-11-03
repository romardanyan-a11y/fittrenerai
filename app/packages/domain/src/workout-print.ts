/**
 * Отпечаток тренировки: столбик на каждый сделанный подход, высота — вес × повторы.
 * У каждой тренировки своя форма, ею можно поделиться и её легко узнать.
 *
 * Самый большой подход задаёт высоту 1. Если он один и намного больше всех — опечатка:
 * тогда единицей становится второй, иначе остальные столбики сплющились бы в линию.
 */
import { estimate1rm } from './repmax.js';

export interface WorkoutPrintExercise {
  /** в этом упражнении рекорд — отмечаем самый сильный подход */
  record?: boolean;
  sets: ReadonlyArray<{ weight: number; reps: number; done?: boolean; record?: boolean }>;
}

export interface WorkoutPrintBar {
  /** от 0 до 1 */
  h: number;
  /** номер упражнения во входном списке */
  exercise: number;
  record: boolean;
}

export interface WorkoutPrint {
  bars: WorkoutPrintBar[];
}

/** Столбик не исчезает: подход сделан, и он должен быть виден. */
const MIN_BAR = 0.08;
const TYPO_JUMP = 3;
const MIN_SETS_TO_JUDGE = 5;

export function workoutPrint(exercises: ReadonlyArray<WorkoutPrintExercise>): WorkoutPrint {
  const raw: Array<{ exercise: number; weight: number; reps: number; record: boolean }> = [];
  exercises.forEach((ex, exercise) => {
    const first = raw.length;
    for (const s of ex?.sets ?? []) {
      if (s?.done === false) continue;
      const weight = Number.isFinite(s?.weight) && s.weight >= 0 ? s.weight : -1;
      if (weight < 0 || !Number.isFinite(s.reps) || s.reps <= 0) continue;
      raw.push({ exercise, weight, reps: s.reps, record: !!s.record });
    }
    if (ex?.record && raw.length > first) {
      const own = raw.slice(first);
      const strength = (x: { weight: number; reps: number }) => estimate1rm(x.weight, x.reps);
      own.reduce((a, b) => (strength(b) > strength(a) ? b : a)).record = true;
    }
  });
  if (!raw.length) return { bars: [] };

  // только своё тело — форма по повторам, вперемешку — такой подход низким столбиком
  const anyWeight = raw.some((s) => s.weight > 0);
  const values = raw.map((s) => (anyWeight ? s.weight * s.reps : s.reps));
  const desc = [...values].sort((a, b) => b - a);
  const scale = desc.length >= MIN_SETS_TO_JUDGE && desc[1]! > 0 && desc[0]! > desc[1]! * TYPO_JUMP ? desc[1]! : desc[0]!;

  return {
    bars: raw.map((s, i) => ({
      h: Math.round(Math.max(MIN_BAR, Math.min(1, values[i]! / scale)) * 1000) / 1000,
      exercise: s.exercise,
      record: s.record,
    })),
  };
}
