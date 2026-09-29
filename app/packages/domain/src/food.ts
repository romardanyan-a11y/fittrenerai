/**
 * Дневник питания: приёмы пищи и продукты, распознанные ИИ по фото или тексту.
 * Чистая логика без базы — её проверяют тесты и повторяют сервер и мок.
 */

export type MealSlot = 'breakfast' | 'lunch' | 'snack' | 'dinner';
export const MEAL_SLOTS: MealSlot[] = ['breakfast', 'lunch', 'snack', 'dinner'];

/**
 * Приём пищи по местному часу — то, что человек выберет в девяти случаях из десяти.
 * Старые записи дневника приёма не знают: для них тоже берём время.
 */
export function mealSlotAt(hour: number): MealSlot {
  if (hour >= 4 && hour < 11) return 'breakfast';
  if (hour >= 11 && hour < 16) return 'lunch';
  if (hour >= 16 && hour < 18) return 'snack';
  return 'dinner';
}

/** Время записи задним числом («вчера, обед») — середина приёма, а не полночь. */
export const MEAL_SLOT_TIME: Record<MealSlot, string> = {
  breakfast: '08:30', lunch: '13:30', snack: '16:30', dinner: '19:30',
};

export interface FoodItem {
  name: string;
  grams: number;
  kcal: number;
  protein: number;
  fat: number;
  carbs: number;
}

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/** Калории по БЖУ: 4 ккал в грамме белка и углеводов, 9 — в грамме жира. */
export function kcalFromMacros(p: number, f: number, c: number): number {
  return 4 * p + 9 * f + 4 * c;
}

/**
 * Приводит ответ модели к виду, который можно записать: округляет, режет выбросы,
 * выкидывает пустое. Если калории спорят с БЖУ больше чем на треть — верим БЖУ:
 * модель чаще ошибается в итоговой сумме, чем в граммах белка/жира/углеводов.
 */
export function normalizeFoodItems(raw: unknown[], max = 10): FoodItem[] {
  const out: FoodItem[] = [];
  for (const r of raw) {
    if (!r || typeof r !== 'object') continue;
    const o = r as Record<string, unknown>;
    const name = typeof o.name === 'string' ? o.name.replace(/\s+/g, ' ').trim().slice(0, 80) : '';
    const grams = Math.round(clamp(num(o.grams), 0, 3000));
    if (!name || grams <= 0) continue;
    const protein = Math.round(clamp(num(o.protein), 0, 500));
    const fat = Math.round(clamp(num(o.fat), 0, 500));
    const carbs = Math.round(clamp(num(o.carbs), 0, 1000));
    let kcal = Math.round(clamp(num(o.kcal), 0, 5000));
    const byMacros = kcalFromMacros(protein, fat, carbs);
    if (byMacros > 0 && Math.abs(kcal - byMacros) > Math.max(kcal, byMacros) / 3) kcal = Math.round(Math.min(5000, byMacros));
    out.push({ name: name[0]!.toUpperCase() + name.slice(1), grams, kcal, protein, fat, carbs });
    if (out.length >= max) break;
  }
  return out;
}

/**
 * Та же еда, другая порция: всё пропорционально граммам. ИИ часто ошибается именно
 * в весе — человек двигает ползунок, а калории и БЖУ пересчитываются сами.
 */
export function scaleFoodItem(item: FoodItem, grams: number): FoodItem {
  const g = Math.max(1, Math.round(grams));
  const k = item.grams > 0 ? g / item.grams : 1;
  return {
    ...item,
    grams: g,
    kcal: Math.round(item.kcal * k),
    protein: Math.round(item.protein * k),
    fat: Math.round(item.fat * k),
    carbs: Math.round(item.carbs * k),
  };
}

export function sumFood(items: Array<Pick<FoodItem, 'kcal' | 'protein' | 'fat' | 'carbs'>>) {
  return items.reduce(
    (t, i) => ({ kcal: t.kcal + i.kcal, protein: t.protein + i.protein, fat: t.fat + i.fat, carbs: t.carbs + i.carbs }),
    { kcal: 0, protein: 0, fat: 0, carbs: 0 },
  );
}
