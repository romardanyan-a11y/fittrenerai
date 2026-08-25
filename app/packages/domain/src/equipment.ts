/**
 * Расчёт блинов и разминочных подходов.
 * Чистые функции: тренер не считает в уме, что вешать на штангу, и не выдумывает
 * лесенку разминки — приложение делает это точнее и быстрее.
 */

/** Стандартные блины зала (кг), от тяжёлых к лёгким. */
export const DEFAULT_PLATES = [25, 20, 15, 10, 5, 2.5, 1.25] as const;

/** Типовые грифы. */
export const BAR_WEIGHTS = [20, 15, 10, 7.5, 0] as const;

export interface PlateSetup {
  /** блины НА ОДНУ сторону, от тяжёлых к лёгким */
  perSide: number[];
  /** фактический вес штанги с этими блинами */
  total: number;
  /** насколько промахнулись мимо цели (0 — точно) */
  diff: number;
  /** цель недостижима имеющимися блинами */
  approximate: boolean;
}

/**
 * Подобрать блины под целевой вес. Жадный алгоритм от тяжёлых к лёгким —
 * то же, что делает человек у стойки, только без арифметики и ошибок.
 */
export function platesFor(
  target: number,
  barWeight = 20,
  plates: readonly number[] = DEFAULT_PLATES,
): PlateSetup {
  const perSideTarget = (target - barWeight) / 2;
  if (!Number.isFinite(perSideTarget) || perSideTarget <= 0) {
    return { perSide: [], total: barWeight, diff: Math.round((barWeight - target) * 100) / 100, approximate: target !== barWeight };
  }
  const sorted = [...plates].sort((a, b) => b - a);
  const perSide: number[] = [];
  let left = perSideTarget;
  for (const p of sorted) {
    // блины парные: пока влезает — вешаем
    while (left + 1e-9 >= p) {
      perSide.push(p);
      left -= p;
    }
  }
  const total = Math.round((barWeight + perSide.reduce((a, b) => a + b, 0) * 2) * 100) / 100;
  const diff = Math.round((total - target) * 100) / 100;
  return { perSide, total, diff, approximate: Math.abs(diff) > 1e-9 };
}

/** Ближайший достижимый вес снизу и сверху — чтобы предложить «поставь 87.5 вместо 88». */
export function nearestAchievable(
  target: number,
  barWeight = 20,
  plates: readonly number[] = DEFAULT_PLATES,
): { down: number; up: number } {
  const step = Math.min(...plates) * 2; // минимальный шаг штанги = самый лёгкий блин на обе стороны
  const base = barWeight;
  if (target <= base) return { down: base, up: base };
  const steps = (target - base) / step;
  return {
    down: Math.round((base + Math.floor(steps) * step) * 100) / 100,
    up: Math.round((base + Math.ceil(steps) * step) * 100) / 100,
  };
}

export interface WarmupSet {
  /** вес подхода */
  weightKg: number;
  reps: number;
  /** доля от рабочего веса */
  percent: number;
}

/**
 * Лесенка разминки к рабочему весу. Классическая схема силовой подготовки:
 * пустой гриф → 40% → 60% → 80%, повторы падают по мере роста веса.
 * Лёгкие рабочие веса разминки почти не требуют — схема сама укорачивается.
 */
export function warmupLadder(
  workingWeight: number,
  barWeight = 20,
  plates: readonly number[] = DEFAULT_PLATES,
): WarmupSet[] {
  if (!Number.isFinite(workingWeight) || workingWeight <= barWeight) return [];
  const scheme: Array<{ percent: number; reps: number }> = [
    { percent: 0, reps: 8 }, // пустой гриф
    { percent: 0.4, reps: 5 },
    { percent: 0.6, reps: 3 },
    { percent: 0.8, reps: 2 },
  ];
  const out: WarmupSet[] = [];
  for (const s of scheme) {
    const raw = s.percent === 0 ? barWeight : workingWeight * s.percent;
    if (raw < barWeight) continue;
    // округляем к достижимому весу, иначе разминка «на 43.7 кг» бессмысленна
    const weightKg = nearestAchievable(raw, barWeight, plates).down;
    if (out.some((w) => w.weightKg === weightKg)) continue; // не дублируем ступени
    if (weightKg >= workingWeight) continue; // разминка не может быть тяжелее рабочего
    out.push({ weightKg, reps: s.reps, percent: s.percent });
  }
  return out;
}
