/**
 * Deterministic recovery / readiness engine.
 * Source of truth: 06_AI_SYSTEM_SPEC ("Recovery/Readiness Engine").
 * Recomputed on workout completion (server-side) and stored in ReadinessScore.
 */
import { clamp } from './units.js';
import type { ReadinessStatus } from './readiness.js';

/** RPE -> stress multiplier (06_AI_SYSTEM_SPEC). */
export function rpeFactor(rpe: number | null): number {
  if (rpe == null) return 1.0;
  if (rpe <= 6) return 0.7;
  if (rpe === 7) return 1.0;
  if (rpe === 8) return 1.2;
  if (rpe === 9) return 1.5;
  return 1.8; // 10+
}

export const SET_TYPE_FACTOR: Record<string, number> = {
  working: 1.0,
  warmup: 0.4,
  amrap: 1.3,
  backoff: 0.8,
  rest_pause: 1.2,
};

export interface FatigueSetInput {
  /** muscle slug -> contribution 0..1 for this exercise */
  contributions: Record<string, number>;
  rpe: number | null;
  setType?: string;
  daysSince: number; // days between this set and "now"
}

/** Exponential decay constant (per day). ~ half-life of ~2.3 days. */
const DECAY_K = 0.3;
/** Scales accumulated fatigue into the 0..100 readiness deduction. */
const FATIGUE_SCALE = 10;

/**
 * Compute readiness per muscle from a flat list of recent sets.
 * readiness = clamp(100 - remaining_fatigue * SCALE, 0, 100)
 */
export function computeReadiness(sets: FatigueSetInput[]): Record<string, number> {
  const fatigue: Record<string, number> = {};
  for (const s of sets) {
    const rf = rpeFactor(s.rpe);
    const stf = SET_TYPE_FACTOR[s.setType ?? 'working'] ?? 1.0;
    const decay = Math.exp(-DECAY_K * Math.max(0, s.daysSince));
    for (const [muscle, contribution] of Object.entries(s.contributions)) {
      const stress = contribution * rf * stf * decay;
      fatigue[muscle] = (fatigue[muscle] ?? 0) + stress;
    }
  }
  const readiness: Record<string, number> = {};
  for (const [muscle, f] of Object.entries(fatigue)) {
    readiness[muscle] = Math.round(clamp(100 - f * FATIGUE_SCALE, 0, 100));
  }
  return readiness;
}

/** Status bands per 06_AI_SYSTEM_SPEC (0-39 fatigued, 40-74 partial, 75-100 ready). */
export function fatigueStatusBand(score: number): ReadinessStatus {
  if (score < 40) return 'fatigued';
  if (score < 75) return 'partial';
  return 'ready';
}
