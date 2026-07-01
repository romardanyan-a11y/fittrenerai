/**
 * Live calories-burned estimate for the session bar.
 * Source of truth: README §Key Algorithms ("Сожжённые калории").
 * IMPORTANT: bodyKg must come from the client profile/measurements — never hardcoded.
 */

const MET = 5; // moderate resistance training

export function caloriesBurned(params: {
  bodyKg: number;
  elapsedSec: number;
  doneSets: number;
}): number {
  const { bodyKg, elapsedSec, doneSets } = params;
  const kg = bodyKg > 0 ? bodyKg : 80; // last-resort fallback only; callers pass real weight
  const base = ((MET * 3.5 * kg) / 200) * (elapsedSec / 60);
  return Math.round(base + doneSets * 6);
}
