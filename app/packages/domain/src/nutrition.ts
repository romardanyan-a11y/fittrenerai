/**
 * Оценка целевых калорий и макросов (Mifflin-St Jeor BMR × активность × цель).
 * Оценочно, НЕ медицинская рекомендация — финальное решение за тренером.
 */
export type NutritionGoal = 'loss' | 'gain' | 'maintain';
/** Активность вне зала — из анкеты: сидячая работа / немного хожу / на ногах / физический труд. */
export type ActivityLevel = 'sedentary' | 'light' | 'active' | 'heavy';

/**
 * Коэффициент к BMR с учётом тренировок 3–4 раза в неделю. Без ответа — 1,5, как было:
 * раньше активность не спрашивали, и у офисного сотрудника и курьера калории выходили одни.
 */
export const ACTIVITY_FACTOR: Record<ActivityLevel, number> = { sedentary: 1.4, light: 1.5, active: 1.65, heavy: 1.8 };

export interface NutritionInput {
  weightKg: number;
  heightCm?: number | null;
  sex?: 'male' | 'female' | null;
  age?: number | null;
  goal?: NutritionGoal;
  activity?: ActivityLevel | null;
  /** темп из анкеты: спокойно / умеренно / быстрее; без ответа — умеренно (как было) */
  pace?: NutritionPace | null;
}
export type NutritionPace = 'calm' | 'moderate' | 'fast';
/** Множитель калорий к расходу: похудение −10/−20/−25 %, набор +6/+12/+16 %. */
export const PACE_FACTOR: Record<'loss' | 'gain', Record<NutritionPace, number>> = {
  loss: { calm: 0.9, moderate: 0.8, fast: 0.75 },
  gain: { calm: 1.06, moderate: 1.12, fast: 1.16 },
};
export interface NutritionTargets {
  kcal: number;
  protein: number;
  fat: number;
  carbs: number;
  goal: NutritionGoal;
}

export function nutritionTargets(input: NutritionInput): NutritionTargets {
  const kg = input.weightKg > 0 ? input.weightKg : 75;
  const cm = input.heightCm && input.heightCm > 0 ? input.heightCm : 175;
  const age = input.age && input.age > 0 ? input.age : 30;
  const s = input.sex === 'female' ? -161 : 5;
  const bmr = 10 * kg + 6.25 * cm - 5 * age + s;
  const tdee = bmr * (input.activity ? ACTIVITY_FACTOR[input.activity] : 1.5);
  const goal = input.goal ?? 'maintain';
  const factor = goal === 'maintain' ? 1 : PACE_FACTOR[goal][input.pace ?? 'moderate'];
  // при быстром похудении — не ниже безопасного минимума (ниже без врача не советуют)
  const floor = goal === 'loss' ? (input.sex === 'female' ? 1200 : 1500) : 0;
  const kcal = Math.max(floor, Math.round((tdee * factor) / 10) * 10);
  const protein = Math.round(kg * 1.8); // г
  const fat = Math.round(kg * 0.9); // г
  const carbs = Math.max(0, Math.round((kcal - protein * 4 - fat * 9) / 4)); // остаток
  return { kcal, protein, fat, carbs, goal };
}

/** Свободная цель клиента («похудение», «набор массы»…) → нормализованная цель. */
export function goalFromText(text: string | null | undefined): NutritionGoal {
  const t = (text ?? '').toLowerCase();
  if (/похуд|жир|рельеф|суш|сброс/.test(t)) return 'loss';
  if (/масс|набор|мышц|бицепс/.test(t)) return 'gain';
  return 'maintain';
}
