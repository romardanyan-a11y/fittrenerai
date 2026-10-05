import type { MuscleSlug } from '../enums.js';

/**
 * Ориентиры недельного объёма — MEV/MAV/MRV (Renaissance Periodization,
 * обобщённые цифры для тренированного не-новичка, не персональный расчёт):
 * MEV — минимум, чтобы расти вообще; MAV — рабочий диапазон; MRV —
 * максимум, выше которого объём уже мешает восстановлению, а не помогает.
 * Считаются «эффективные подходы» — с учётом честной доли контрибуции
 * упражнения на мышцу (packages/shared/src/data/muscle-splits.ts), а не
 * счёт «упражнение = подход всем мышцам, что в нём участвуют».
 */
export interface VolumeLandmark {
  mev: number;
  mavLow: number;
  mavHigh: number;
  mrv: number;
}

export const VOLUME_LANDMARKS: Partial<Record<MuscleSlug, VolumeLandmark>> = {
  chest: { mev: 8, mavLow: 12, mavHigh: 20, mrv: 22 },
  back: { mev: 10, mavLow: 14, mavHigh: 22, mrv: 25 },
  lats: { mev: 10, mavLow: 14, mavHigh: 22, mrv: 25 },
  traps: { mev: 0, mavLow: 12, mavHigh: 16, mrv: 20 },
  side_delts: { mev: 8, mavLow: 16, mavHigh: 22, mrv: 26 },
  front_delts: { mev: 0, mavLow: 6, mavHigh: 8, mrv: 12 },
  rear_delts: { mev: 0, mavLow: 12, mavHigh: 20, mrv: 25 },
  biceps: { mev: 8, mavLow: 14, mavHigh: 20, mrv: 26 },
  triceps: { mev: 6, mavLow: 10, mavHigh: 14, mrv: 18 },
  forearms: { mev: 0, mavLow: 8, mavHigh: 14, mrv: 20 },
  quads: { mev: 8, mavLow: 12, mavHigh: 18, mrv: 20 },
  hamstrings: { mev: 6, mavLow: 10, mavHigh: 16, mrv: 20 },
  glutes: { mev: 0, mavLow: 4, mavHigh: 12, mrv: 16 },
  calves: { mev: 8, mavLow: 12, mavHigh: 16, mrv: 20 },
  abs: { mev: 0, mavLow: 16, mavHigh: 20, mrv: 25 },
  obliques: { mev: 0, mavLow: 10, mavHigh: 16, mrv: 20 },
  lower_back: { mev: 0, mavLow: 6, mavHigh: 10, mrv: 14 },
  adductors: { mev: 0, mavLow: 6, mavHigh: 10, mrv: 14 },
  abductors: { mev: 0, mavLow: 6, mavHigh: 10, mrv: 14 },
};

export function volumeLabel(sets: number, slug: string): string {
  const lm = VOLUME_LANDMARKS[slug as MuscleSlug];
  if (!lm) return `${Math.round(sets)} подх.`;
  // дробное — с запятой (3,5 подх.), как все числа по-русски
  const rounded = String(Math.round(sets * 10) / 10).replace('.', ',');
  if (sets < lm.mev) return `${rounded} подх. · ниже минимума (${lm.mev})`;
  if (sets > lm.mrv) return `${rounded} подх. · выше максимума (${lm.mrv})`;
  return `${rounded} подх. · норма ${lm.mavLow}–${lm.mavHigh}`;
}
