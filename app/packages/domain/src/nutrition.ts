/**
 * Оценка целевых калорий и макросов (Mifflin-St Jeor BMR × активность × цель).
 * Оценочно, НЕ медицинская рекомендация — финальное решение за тренером.
 */
export type NutritionGoal = 'loss' | 'gain' | 'maintain';

export interface NutritionInput {
  weightKg: number;
  heightCm?: number | null;
  sex?: 'male' | 'female' | null;
  age?: number | null;
  goal?: NutritionGoal;
}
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
  const tdee = bmr * 1.5; // умеренная активность (человек тренируется)
  const goal = input.goal ?? 'maintain';
  const factor = goal === 'loss' ? 0.8 : goal === 'gain' ? 1.12 : 1;
  const kcal = Math.round((tdee * factor) / 10) * 10;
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
