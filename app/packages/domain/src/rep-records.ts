/**
 * Рекорды на 1, 3, 5, 8 и 10 повторов для страницы упражнения.
 *
 * Рекорд на N — самый тяжёлый подход, где сделано не меньше N повторов: 100 × 5 — это рекорд
 * и на 3. Нет такого подхода — оценка из максимума на раз с подписью «расчёт»; рекордом она не
 * считается и потому не бывает тяжелее настоящего рекорда на меньшие повторы.
 */
import { dayNumber } from './bodyweight.js';
import { estimate1rm, roundDownTo, weightForReps } from './repmax.js';
import { E1RM_MAX } from './strength.js';

export interface RepRecord {
  reps: 1 | 3 | 5 | 8 | 10;
  weight: number | null;
  at: string | null;
  estimated: boolean;
}

export interface BestLiftSet {
  weight: number;
  reps: number;
  /** расчётный максимум на раз, кг */
  e1rm: number;
  at: string;
}

export interface RepRecords {
  byReps: RepRecord[];
  best: BestLiftSet | null;
}

const REP_TARGETS = [1, 3, 5, 8, 10] as const;
/** Больше 20 повторов формула уже не про силу (как в lifts.ts). */
const MAX_REPS_FOR_ESTIMATE = 20;
/** Лучший подход сильнее второго больше чем в 1,3 раза — опечатка (тот же порог, что в подсказке после подхода). */
const PLAUSIBLE_JUMP = 1.3;
const MIN_OTHERS_TO_JUDGE = 3;
const ESTIMATE_STEP = 0.5;

interface CleanSet { at: string; day: number; weight: number; reps: number; e1rm: number }

export function repRecords(sets: ReadonlyArray<{ at: string; weight: number; reps: number }>): RepRecords {
  let clean: CleanSet[] = [];
  for (const s of sets) {
    const day = dayNumber(s?.at);
    if (day == null || !Number.isFinite(s.weight) || !Number.isFinite(s.reps) || s.weight <= 0 || s.weight > E1RM_MAX) continue;
    const reps = Math.floor(s.reps);
    if (reps < 1) continue;
    const e1rm = estimate1rm(s.weight, reps);
    if (reps <= MAX_REPS_FOR_ESTIMATE && e1rm > E1RM_MAX) continue;
    clean.push({ at: s.at, day, weight: s.weight, reps, e1rm: reps <= MAX_REPS_FOR_ESTIMATE ? e1rm : 0 });
  }

  // одиночная опечатка: подход намного сильнее всех остальных, и таких остальных достаточно
  const byStrength = [...clean].sort((a, b) => b.e1rm - a.e1rm);
  const typos = new Set<CleanSet>();
  while (byStrength.length > MIN_OTHERS_TO_JUDGE && byStrength[1]!.e1rm > 0 && byStrength[0]!.e1rm > byStrength[1]!.e1rm * PLAUSIBLE_JUMP) {
    typos.add(byStrength.shift()!);
  }
  clean = clean.filter((s) => !typos.has(s));

  const best = byStrength[0] && byStrength[0].e1rm > 0 ? byStrength[0] : null;
  let lighterLimit = Number.POSITIVE_INFINITY;
  const byReps: RepRecord[] = REP_TARGETS.map((target) => {
    let top: CleanSet | null = null;
    for (const s of clean) {
      if (s.reps < target) continue;
      if (!top || s.weight > top.weight || (s.weight === top.weight && s.day < top.day)) top = s;
    }
    if (top) {
      lighterLimit = top.weight;
      return { reps: target, weight: top.weight, at: top.at, estimated: false };
    }
    if (!best) return { reps: target, weight: null, at: null, estimated: false };
    const estimate = Math.min(roundDownTo(weightForReps(best.e1rm, target), ESTIMATE_STEP), lighterLimit);
    return { reps: target, weight: estimate, at: null, estimated: true };
  });

  return {
    byReps,
    best: best ? { weight: best.weight, reps: best.reps, e1rm: Math.round(best.e1rm * 10) / 10, at: best.at } : null,
  };
}
