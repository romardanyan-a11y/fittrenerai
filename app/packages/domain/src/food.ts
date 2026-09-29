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

export interface FoodWeekDay { date: string; kcal: number; protein: number }
export interface FoodWeekSummary {
  loggedDays: number;
  avgKcal: number;
  avgProtein: number;
  /** дней в пределах ±10% от нормы калорий */
  inRangeDays: number;
  tip: string;
}

/**
 * Итог недели по питанию для воскресного сообщения: средние по дням, когда еду
 * записывали (пустой день — это «не записал», а не «не ел»), и один совет — самый
 * важный, а не список из пяти. Порядок: мало записей → белок → калории под цель.
 */
export function foodWeekSummary(
  days: FoodWeekDay[],
  target: { kcal: number; protein: number },
  goal: 'loss' | 'gain' | 'maintain',
): FoodWeekSummary | null {
  const logged = days.filter((d) => d.kcal > 0);
  if (logged.length < 2) return null;
  const avgKcal = Math.round(logged.reduce((t, d) => t + d.kcal, 0) / logged.length);
  const avgProtein = Math.round(logged.reduce((t, d) => t + d.protein, 0) / logged.length);
  const inRangeDays = logged.filter((d) => Math.abs(d.kcal - target.kcal) <= target.kcal * 0.1).length;
  let tip: string;
  if (logged.length < 4) {
    tip = 'Записывай еду хотя бы 5 дней в неделю — тогда итог и советы точнее.';
  } else if (avgProtein < target.protein * 0.8) {
    const gap = Math.round((target.protein - avgProtein) / 5) * 5;
    tip = gap <= 30
      ? `Белка не хватает ~${gap} г в день — это порция творога 200 г.`
      : `Белка не хватает ~${gap} г в день — это куриная грудка 150 г или творог 200 г и пара яиц.`;
  } else if (goal === 'loss' && avgKcal > target.kcal * 1.1) {
    tip = `В среднем ${avgKcal} ккал при норме ${target.kcal} — для снижения веса держись ближе к норме.`;
  } else if (goal === 'gain' && avgKcal < target.kcal * 0.9) {
    tip = `Для набора не хватает ~${Math.round((target.kcal - avgKcal) / 50) * 50} ккал в день — добавь перекус.`;
  } else if (avgKcal > target.kcal * 1.15) {
    tip = `В среднем на ${Math.round((avgKcal / target.kcal - 1) * 100)}% выше нормы — посмотри, в какие дни перебор.`;
  } else if (avgKcal < target.kcal * 0.8) {
    tip = 'Ешь заметно меньше нормы — на тренировках может не хватать сил. Добавь приём пищи.';
  } else {
    tip = 'Ровная неделя по питанию — так держать.';
  }
  return { loggedDays: logged.length, avgKcal, avgProtein, inRangeDays, tip };
}

/**
 * Частая еда — для записи в один тап: одинаковые названия за последние недели,
 * по количеству раз (не меньше двух), последняя порция как образец.
 */
export function frequentFoods<T extends FoodItem & { at: number; meal?: string | null }>(entries: T[], limit = 10): Array<FoodItem & { times: number; meal: string | null }> {
  const byName = new Map<string, { last: T; times: number; meals: Map<string, number> }>();
  for (const e of entries) {
    const key = e.name.trim().toLowerCase();
    if (!key) continue;
    const cur = byName.get(key);
    const meals = cur?.meals ?? new Map<string, number>();
    if (e.meal) meals.set(e.meal, (meals.get(e.meal) ?? 0) + 1);
    if (!cur) byName.set(key, { last: e, times: 1, meals });
    else byName.set(key, { last: e.at > cur.last.at ? e : cur.last, times: cur.times + 1, meals });
  }
  return [...byName.values()]
    .filter((v) => v.times >= 2)
    .sort((a, b) => b.times - a.times || b.last.at - a.last.at)
    .slice(0, limit)
    .map((v) => ({
      name: v.last.name.trim().replace(/^./, (c) => c.toUpperCase()), grams: v.last.grams, kcal: v.last.kcal, protein: v.last.protein, fat: v.last.fat, carbs: v.last.carbs,
      times: v.times,
      meal: [...v.meals.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null,
    }));
}

export type FoodFlag = 'silent' | 'lowProtein' | 'over' | 'under' | 'ok';
export interface FoodAttention {
  flag: FoodFlag;
  /** дней с записями из последних 7 */
  loggedDays: number;
  /** средние калории и белок по дням с записями — в % от нормы */
  kcalPct: number;
  proteinPct: number;
  daysSinceLast: number;
}

/**
 * На кого тренеру посмотреть в питании: пропал из дневника (3+ дня), мало белка, перебор
 * или недобор калорий под цель. Кто еду не записывает вовсе (daysSinceLast = null), —
 * не в списке: упрекать тех, кто дневник и не вёл, незачем.
 */
export function foodAttention(input: {
  days: FoodWeekDay[];
  daysSinceLast: number | null;
  target: { kcal: number; protein: number };
  goal: 'loss' | 'gain' | 'maintain';
}): FoodAttention | null {
  if (input.daysSinceLast == null) return null;
  const logged = input.days.filter((d) => d.kcal > 0);
  const avg = (f: (d: FoodWeekDay) => number) => (logged.length ? logged.reduce((t, d) => t + f(d), 0) / logged.length : 0);
  const kcalPct = input.target.kcal > 0 ? Math.round((avg((d) => d.kcal) / input.target.kcal) * 100) : 0;
  const proteinPct = input.target.protein > 0 ? Math.round((avg((d) => d.protein) / input.target.protein) * 100) : 0;
  const base = { loggedDays: logged.length, kcalPct, proteinPct, daysSinceLast: input.daysSinceLast };
  if (input.daysSinceLast >= 3 || !logged.length) return { flag: 'silent', ...base };
  // по одному-двум дням выводы о калориях не делаем — это случайность, а не картина
  if (logged.length < 3) return { flag: 'ok', ...base };
  if (proteinPct < 80) return { flag: 'lowProtein', ...base };
  if (kcalPct > (input.goal === 'loss' ? 110 : 120)) return { flag: 'over', ...base };
  if (kcalPct < (input.goal === 'gain' ? 90 : 75)) return { flag: 'under', ...base };
  return { flag: 'ok', ...base };
}

/** Порядок в списке тренера: сперва то, что требует действия. */
export const FOOD_FLAG_ORDER: Record<FoodFlag, number> = { silent: 0, lowProtein: 1, over: 2, under: 3, ok: 4 };
