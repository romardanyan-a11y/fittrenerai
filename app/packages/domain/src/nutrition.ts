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
  /** расход за день до поправки на цель */
  tdee: number;
  /** ожидаемое изменение веса, кг в неделю: минус — худеем (≈ 7700 ккал на кг) */
  kgPerWeek: number;
}

/**
 * Вес для расчёта белка. Белок нужен мышцам, а не жиру: при лишнем весе считаем на
 * «скорректированный» — нормальный вес (ИМТ 25 при этом росте) плюс треть лишнего
 * (так считают в клинических рекомендациях ESPEN). Раньше 1,8 г на весь вес давали
 * мужчине 120 кг 216 г белка в день. При ИМТ до 25 — фактический вес.
 */
export function proteinWeightKg(kg: number, heightCm: number): number {
  const ideal = 25 * (heightCm / 100) ** 2;
  return kg <= ideal ? kg : ideal + (kg - ideal) / 3;
}

/**
 * Белок, г на кг (proteinWeightKg): набор и поддержание — 1,8 (Morton 2018: прирост мышц
 * перестаёт расти около 1,6, верхняя граница доверия — 2,2); похудение — 2,0 (Hector,
 * Phillips 2018: в дефиците 1,6–2,4 — чтобы сохранить мышцы).
 */
export const PROTEIN_G_PER_KG: Record<NutritionGoal, number> = { gain: 1.8, maintain: 1.8, loss: 2.0 };
/** Жиры — 27 % калорий (норма 20–35 %), но не меньше 0,6 г на кг. Было 0,9 г на кг —
 *  у полных людей выходило 40–44 % калорий из жира, а углеводов оставалось 70 г. */
const FAT_SHARE = 0.27;
const FAT_MIN_G_PER_KG = 0.6;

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
  const refKg = proteinWeightKg(kg, cm);
  const protein = Math.round(refKg * PROTEIN_G_PER_KG[goal]); // г
  const fat = Math.round(Math.max((kcal * FAT_SHARE) / 9, refKg * FAT_MIN_G_PER_KG)); // г
  const carbs = Math.max(0, Math.round((kcal - protein * 4 - fat * 9) / 4)); // остаток
  // правило 7700 ккал на кг жира: в первые недели вес уходит быстрее (вода), потом медленнее
  const kgPerWeek = goal === 'maintain' ? 0 : Math.round(((kcal - tdee) * 7) / 7700 * 100) / 100;
  return { kcal, protein, fat, carbs, goal, tdee: Math.round(tdee), kgPerWeek };
}

/** Свободная цель клиента («похудение», «набор массы»…) → нормализованная цель. */
export function goalFromText(text: string | null | undefined): NutritionGoal {
  const t = (text ?? '').toLowerCase();
  if (/похуд|жир|рельеф|суш|сброс/.test(t)) return 'loss';
  if (/масс|набор|мышц|бицепс/.test(t)) return 'gain';
  return 'maintain';
}
