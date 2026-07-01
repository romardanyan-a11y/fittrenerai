/**
 * 1RM (one-rep max) estimators.
 * Source of truth: README §Key Algorithms (Epley) + 06_AI_SYSTEM_SPEC (Brzycki, predicted reps).
 * Deterministic — ADR-004 (calculations first, LLM second).
 */

/** Epley estimate of 1RM. Primary formula used across the app. */
export function e1rmEpley(weight: number, reps: number): number {
  if (weight <= 0 || reps <= 0) return 0;
  return weight * (1 + reps / 30);
}

/** Brzycki estimate of 1RM. Secondary; diverges from Epley at high reps. */
export function e1rmBrzycki(weight: number, reps: number): number {
  if (weight <= 0 || reps <= 0) return 0;
  if (reps >= 37) return 0; // formula breaks down (denominator -> 0/negative)
  return (weight * 36) / (37 - reps);
}

/** Default project estimator (Epley, per README). */
export const e1rm = e1rmEpley;

/** Predicted reps at a target weight given an estimated 1RM (inverse Epley-ish, per spec). */
export function predictedReps(estimated1rm: number, targetWeight: number): number {
  if (targetWeight <= 0 || estimated1rm <= 0) return 0;
  return 30 * (estimated1rm / targetWeight - 1);
}
