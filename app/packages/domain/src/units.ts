import { clamp } from './readiness.js';

/** Round a weight to the nearest 2.5 kg plate increment. */
export function roundToPlate(weight: number, step = 2.5): number {
  if (weight <= 0) return 0;
  return Math.round(weight / step) * step;
}

/** Stepper: weight ±2.5 kg, never below 0 (README §Interactions). */
export function stepWeight(weight: number, dir: 1 | -1, step = 2.5): number {
  return Math.max(0, +(weight + dir * step).toFixed(2));
}

/**
 * Шаг кнопок «−/+» у веса в тренировке (разбор 03.11.2026, №8): у гантелей и гирь вес пишется
 * на одну штуку, и блины там не при чём — шаг 1 кг; лёгкие веса (до 10 кг) тоже по килограмму,
 * иначе «9 → 11,5». Остальное — 2,5 кг: по 1,25 кг блину на сторону.
 */
export function loadStep(weight: number, perHand = false): 1 | 2.5 {
  return perHand || weight < 10 ? 1 : 2.5;
}

/** Шаг веса подписью для экранного диктора: «1 кг», «2,5 кг». */
export function loadStepLabel(step: number): string {
  return `${String(step).replace('.', ',')} кг`;
}

/** Stepper: reps ±1, never below 0. */
export function stepReps(reps: number, dir: 1 | -1): number {
  return Math.max(0, reps + dir);
}

/** RPE cycles through [null,6,7,8,9,10] on tap (README §Interactions). */
export const RPE_CYCLE: Array<number | null> = [null, 6, 7, 8, 9, 10];

export function cycleRpe(current: number | null): number | null {
  const idx = RPE_CYCLE.findIndex((v) => v === current);
  const next = RPE_CYCLE[(idx + 1) % RPE_CYCLE.length];
  return next ?? null;
}

/** Цвет тяжести: 9+ — «устал», 8 («норм», как и задумано) — спокойной тушью, легче — «готов».
 *  «Норм» раньше был жёлтым предупреждением, хотя это попадание в план (разбор 12.10.2026). */
export function rpeColor(rpe: number | null): string {
  if (rpe == null) return 'var(--text-mute)';
  if (rpe >= 9) return 'var(--fatigued)';
  if (rpe >= 8) return 'var(--text-dim)';
  return 'var(--ready)';
}

/** Format seconds as M:SS (session stopwatch / rest timer). */
export function formatClock(totalSec: number): string {
  const s = Math.max(0, Math.floor(totalSec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${r.toString().padStart(2, '0')}`;
}

export { clamp };

/**
 * Тяжесть подхода одним словом — для узкой ячейки в списке тренировки (владелец 09.10.2026:
 * «где отметка тяжести?» — цифры 6…10 ничего не говорили): ≤7 «легко», 8 «норм»,
 * 9 «тяжело», 10 «отказ»; не отмечено — «—».
 */
export function rpeWord(rpe: number | null | undefined): string {
  if (rpe == null) return '—';
  if (rpe >= 10) return 'отказ';
  if (rpe >= 9) return 'тяжело';
  if (rpe >= 8) return 'норм';
  return 'легко';
}
