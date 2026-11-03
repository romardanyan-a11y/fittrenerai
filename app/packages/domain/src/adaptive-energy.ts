/**
 * Реальный расход по записям человека: сколько он съел и куда при этом пошёл вес.
 * Формула из таблиц расход угадывает, а разница «еда против тренда веса» его измеряет.
 *
 * Расход = среднее съеденное − изменение веса в день × 7700 ккал на килограмм.
 * Съел в среднем 2500, вес падает на 0,5 кг в неделю → 2500 + 0,5 × 1100 = 3050.
 *
 * Только считает: норма меняется, лишь когда человек сам нажал кнопку.
 */
import { dayNumber, weeklyRateKg, weightTrendLine } from './bodyweight.js';

export type EnergyGoal = 'lose' | 'gain' | 'keep';

export interface AdaptiveEnergyInput {
  days: ReadonlyArray<{ date: string; kcal: number | null }>;
  weights: ReadonlyArray<{ date: string; kg: number }>;
  goal: EnergyGoal;
  /** местная дата «YYYY-MM-DD» */
  today: string;
}

export interface AdaptiveEnergy {
  ready: boolean;
  /** сколько ещё записать: дней еды, взвешиваний и дней, на которые надо растянуть взвешивания */
  missing: { foodDays: number; weighIns: number; spanDays: number };
  tdeeKcal: number | null;
  suggestedKcal: number | null;
  weeklyChangeKg: number | null;
  confidence: 'low' | 'medium' | 'high';
  /** что важно сказать про этот расчёт; обычно пусто */
  note: string | null;
}

const WINDOW_DAYS = 28;
const MIN_FOOD_KCAL = 800;
/** Больше за день не съесть: это опечатка, она одна сдвинула бы среднее на сотни ккал. */
const MAX_FOOD_KCAL = 8000;
const MIN_FOOD_DAYS = 14;
const MIN_WEIGH_INS = 5;
const MIN_SPAN_DAYS = 10;
/** Еда и вес должны хоть неделю идти вместе, иначе сравнивать нечего. */
const MIN_SHARED_FOOD_DAYS = 7;
const HIGH_FOOD_DAYS = 21;
const HIGH_WEIGH_INS = 8;
const KCAL_PER_KG = 7700;
/** Быстрее жир не уходит и не набирается: остальное — вода. */
const MAX_REAL_RATE_KG = 1.5;
const MIN_PLAUSIBLE_TDEE = 1000;
const MAX_PLAUSIBLE_TDEE = 6000;
const MIN_SUGGESTED_KCAL = 1400;
const GOAL_FACTOR: Record<EnergyGoal, number> = { lose: 0.85, gain: 1.08, keep: 1 };

const NOTE_WATER = 'Вес меняется очень быстро — часть этого обычно вода, поэтому расход примерный.';
const NOTE_MISMATCH = 'Записи еды и вес не сходятся: похоже, записано не всё. Записывай всё съеденное ещё неделю — посчитаем заново.';

const round50 = (x: number) => Math.round(x / 50) * 50;

function notReady(missing: AdaptiveEnergy['missing'], note: string | null = null): AdaptiveEnergy {
  return { ready: false, missing, tdeeKcal: null, suggestedKcal: null, weeklyChangeKg: null, confidence: 'low', note };
}

export function adaptiveEnergy(input: AdaptiveEnergyInput): AdaptiveEnergy {
  const today = dayNumber(input.today);
  if (today == null) return notReady({ foodDays: MIN_FOOD_DAYS, weighIns: MIN_WEIGH_INS, spanDays: MIN_SPAN_DAYS });
  const from = today - WINDOW_DAYS;

  // Сегодня ещё едят: неполный день занизил бы среднее, а вес утром уже настоящий.
  const food = new Map<number, number>();
  for (const d of input.days) {
    const day = dayNumber(d?.date);
    if (day == null || day < from || day >= today) continue;
    const kcal = d.kcal;
    if (kcal != null && Number.isFinite(kcal) && kcal >= MIN_FOOD_KCAL && kcal <= MAX_FOOD_KCAL) food.set(day, kcal);
    else food.delete(day);
  }

  // Линия — по всей истории: так тренд в начале окна уже точнее.
  const line = weightTrendLine(input.weights.filter((w) => {
    const day = dayNumber(w?.date);
    return day != null && day <= today;
  }));
  const inWindow = line.filter((p) => dayNumber(p.date)! >= from);
  const firstDay = inWindow.length ? dayNumber(inWindow[0]!.date)! : null;
  const lastDay = inWindow.length ? dayNumber(inWindow[inWindow.length - 1]!.date)! : null;
  const span = firstDay != null && lastDay != null ? lastDay - firstDay : 0;

  const shortOfSpan = Math.max(0, MIN_SPAN_DAYS - span);
  const missing = {
    foodDays: Math.max(0, MIN_FOOD_DAYS - food.size),
    // пять взвешиваний за неделю ничего не скажут: нужно ещё одно, но позже
    weighIns: Math.max(0, MIN_WEIGH_INS - inWindow.length) || (shortOfSpan > 0 ? 1 : 0),
    spanDays: shortOfSpan,
  };

  // Среднее — за те же дни, что и вес: питание могло смениться, и старая еда к этому весу не относится.
  const shared = firstDay != null && lastDay != null
    ? [...food.entries()].filter(([day]) => day >= firstDay && day <= lastDay).map(([, kcal]) => kcal)
    : [];
  if (missing.foodDays === 0 && missing.weighIns === 0 && shared.length < MIN_SHARED_FOOD_DAYS) {
    missing.foodDays = MIN_SHARED_FOOD_DAYS - shared.length;
  }
  if (missing.foodDays > 0 || missing.weighIns > 0 || missing.spanDays > 0) return notReady(missing);

  const rate = weeklyRateKg(line, { days: span, minWeighIns: MIN_WEIGH_INS });
  if (rate == null) return notReady(missing);
  const avgKcal = shared.reduce((a, b) => a + b, 0) / shared.length;
  const realRate = Math.max(-MAX_REAL_RATE_KG, Math.min(MAX_REAL_RATE_KG, rate));
  const tdee = avgKcal - (realRate * KCAL_PER_KG) / 7;
  if (tdee < MIN_PLAUSIBLE_TDEE || tdee > MAX_PLAUSIBLE_TDEE) return notReady(missing, NOTE_MISMATCH);

  const tdeeKcal = round50(tdee);
  const tooFast = realRate !== rate;
  return {
    ready: true,
    missing,
    tdeeKcal,
    suggestedKcal: Math.max(MIN_SUGGESTED_KCAL, round50(tdeeKcal * (GOAL_FACTOR[input.goal] ?? 1))),
    weeklyChangeKg: rate,
    confidence: !tooFast && food.size >= HIGH_FOOD_DAYS && inWindow.length >= HIGH_WEIGH_INS ? 'high' : 'medium',
    note: tooFast ? NOTE_WATER : null,
  };
}
