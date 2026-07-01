/**
 * Deterministic AI helpers (the "engine" that the LLM composes around, ADR-004).
 * Source of truth: README §Key Algorithms (AI block) + 06_AI_SYSTEM_SPEC.
 * Used as the fallback workout generator when no LLM key is configured,
 * and as the safety/validation layer for LLM output.
 */
import { roundToPlate, clamp } from './units.js';

export type WorkoutStyle = 'strength' | 'hypertrophy' | 'endurance';
export type Intensity = 'light' | 'medium' | 'heavy';

export const STYLE_MULT: Record<WorkoutStyle, number> = {
  strength: 1.12, // 5x5
  hypertrophy: 1.0, // 4x10
  endurance: 0.78, // 3x15
};

export const STYLE_SCHEME: Record<WorkoutStyle, { sets: number; reps: number }> = {
  strength: { sets: 5, reps: 5 },
  hypertrophy: { sets: 4, reps: 10 },
  endurance: { sets: 3, reps: 15 },
};

export const INTENSITY_MULT: Record<Intensity, number> = {
  light: 0.85,
  medium: 1.0,
  heavy: 1.12,
};

/** Working weight = base × style × intensity, rounded to 2.5 kg. */
export function suggestWeight(
  baseWeight: number,
  style: WorkoutStyle,
  intensity: Intensity,
): number {
  return roundToPlate(baseWeight * STYLE_MULT[style] * INTENSITY_MULT[intensity]);
}

/** Number of exercises ≈ clamp(round(minutes/13), 3..9). */
export function exerciseCount(minutes: number): number {
  return clamp(Math.round(minutes / 13), 3, 9);
}

/** A muscle is "fatigued" for generation purposes below 45 => fewer sets + note. */
export function isFatiguedForGen(readiness: number | null | undefined): boolean {
  return typeof readiness === 'number' && readiness < 45;
}

/** Sets for an exercise, reduced by one (min 2) if its primary muscle is fatigued. */
export function setsForExercise(style: WorkoutStyle, primaryReadiness: number | null | undefined): number {
  const base = STYLE_SCHEME[style].sets;
  return isFatiguedForGen(primaryReadiness) ? Math.max(2, base - 1) : base;
}

/* ----------------------------- Load recommendation ----------------------------- */
/** Deterministic load recommendation rules (06_AI_SYSTEM_SPEC, MVP decision rules). */
export interface LoadInputs {
  lastWeightKg: number | null;
  lastReps: number | null;
  lastRpe: number | null;
  targetReps: [number, number];
  daysSinceLast: number | null;
  readiness: number | null;
  level: 'beginner' | 'intermediate' | 'advanced';
}

export interface LoadRecommendation {
  recommendedWeightKg: number | null;
  repRange: [number, number];
  targetRpe: number;
  confidence: number;
  reason: string;
}

export function recommendLoad(i: LoadInputs): LoadRecommendation {
  const reason: string[] = [];
  if (i.lastWeightKg == null || i.lastReps == null) {
    return {
      recommendedWeightKg: null,
      repRange: i.targetReps,
      targetRpe: 7,
      confidence: 0.3,
      reason: 'Нет истории — начните консервативно, подтвердите вес вручную.',
    };
  }

  const jumpPct = i.level === 'beginner' ? 0.02 : 0.04;
  let weight = i.lastWeightKg;

  if (i.lastRpe != null && i.lastRpe >= 9) {
    reason.push('Прошлый подход был тяжёлым (RPE ≥ 9) — держим вес.');
  } else if (i.lastReps >= i.targetReps[1] && (i.lastRpe == null || i.lastRpe <= 8)) {
    weight = i.lastWeightKg * (1 + jumpPct);
    reason.push(`Верх диапазона при RPE ≤ 8 — прибавка ~${Math.round(jumpPct * 100)}%.`);
  } else {
    reason.push('Удерживаем вес, добираем повторы.');
  }

  if (i.daysSinceLast != null && i.daysSinceLast > 21) {
    weight = weight * 0.9;
    reason.push('Перерыв > 21 дня — снижаем ~10%.');
  }
  if (i.readiness != null && i.readiness < 40) {
    weight = weight * 0.9;
    reason.push('Мышца утомлена (<40) — снижаем объём/интенсивность.');
  }

  return {
    recommendedWeightKg: roundToPlate(weight),
    repRange: i.targetReps,
    targetRpe: 8,
    confidence: 0.75,
    reason: reason.join(' '),
  };
}
