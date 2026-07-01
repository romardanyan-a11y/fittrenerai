/**
 * Per-exercise "since last time" delta badge.
 * Source of truth: README §Key Algorithms ("Дельта к прошлому разу").
 */
import { e1rm } from './e1rm.js';

export interface PrevPerf {
  weight: number;
  reps: number;
}

export interface DoneSet {
  weight: number;
  reps: number;
  done?: boolean;
}

export interface DeltaResult {
  /** rounded integer percent vs previous best e1RM */
  pct: number;
  /** 'up' (>0, volt-green), 'down' (<0, coral), 'flat' (==0) */
  direction: 'up' | 'down' | 'flat';
  /** formatted badge text, e.g. "+7%", "−4%", "=" */
  label: string;
}

/**
 * Delta is computed only when there is at least one done set (README §Interactions).
 * Compares best e1RM of done sets now vs e1RM of the previous session.
 * Returns null when there's no previous performance or no done set yet.
 */
export function computeDelta(prev: PrevPerf | null | undefined, sets: DoneSet[]): DeltaResult | null {
  if (!prev || prev.weight <= 0 || prev.reps <= 0) return null;
  const done = sets.filter((s) => s.done && s.weight > 0 && s.reps > 0);
  if (done.length === 0) return null;

  const prevE = e1rm(prev.weight, prev.reps);
  const bestNow = Math.max(...done.map((s) => e1rm(s.weight, s.reps)));
  const pct = Math.round(((bestNow - prevE) / prevE) * 100);

  if (pct > 0) return { pct, direction: 'up', label: `+${pct}%` };
  if (pct < 0) return { pct, direction: 'down', label: `−${Math.abs(pct)}%` };
  return { pct: 0, direction: 'flat', label: '=' };
}
