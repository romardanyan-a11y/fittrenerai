/**
 * Повторный максимум: «160 × 2 — это примерно 170 на раз», «34 × 4 — то же, что 27,5 × 12».
 * Подход в любом упражнении переводится в расчётный максимум на один повтор (1ПМ), а из
 * него — в вес на любое число повторов. На этом держится прогресс по КАЖДОМУ упражнению:
 * «80 × 8» сегодня и «85 × 6» через месяц сравнимы между собой.
 *
 * Формула Эпли: 1ПМ = вес × (1 + повторы / 30). До 10–12 повторов она точна в пределах
 * нескольких процентов; дальше завышает — поэтому таблицу эквивалентов ограничиваем 15.
 * Запас (RIR — сколько повторов ещё мог бы) прибавляется к повторам: «8 с запасом 2» по
 * силе как «10 до отказа».
 */

/** 1ПМ по подходу; один повтор — сам вес. */
export function estimate1rm(weightKg: number, reps: number, rir = 0): number {
  const r = reps + Math.max(0, rir);
  if (weightKg <= 0 || r <= 0) return 0;
  if (r === 1) return weightKg;
  return weightKg * (1 + r / 30);
}

/** Вес на N повторов до отказа при таком 1ПМ. */
export function weightForReps(oneRm: number, reps: number): number {
  if (oneRm <= 0 || reps <= 0) return 0;
  if (reps === 1) return oneRm;
  return oneRm / (1 + reps / 30);
}

/** Сколько повторов до отказа получится с этим весом при таком 1ПМ (дробное — для сравнения). */
export function repsAtWeight(oneRm: number, weightKg: number): number {
  if (oneRm <= 0 || weightKg <= 0) return 0;
  if (weightKg >= oneRm) return weightKg === oneRm ? 1 : 0;
  return 30 * (oneRm / weightKg - 1);
}

/** Округление до шага снаряда: штанга — 2,5 кг, гантели — 1 кг (вниз: честнее недобрать). */
export function roundDownTo(x: number, step: number): number {
  if (step <= 0) return x;
  return Math.floor(x / step + 1e-9) * step;
}

export const REPMAX_REPS = [1, 2, 3, 4, 5, 6, 8, 10, 12, 15] as const;

/**
 * Таблица эквивалентов для подхода: на сколько килограммов тот же уровень силы при
 * другом числе повторов. step — шаг снаряда (0 — без округления).
 */
export function repMaxTable(weightKg: number, reps: number, opts: { rir?: number; step?: number } = {}): Array<{ reps: number; weightKg: number }> {
  const one = estimate1rm(weightKg, reps, opts.rir ?? 0);
  if (one <= 0) return [];
  return REPMAX_REPS.map((r) => {
    const w = weightForReps(one, r);
    return { reps: r, weightKg: opts.step ? roundDownTo(w, opts.step) : Math.round(w * 10) / 10 };
  });
}

/** Тот же уровень силы при другом числе повторов: 34 × 4 → × 12 = 27,5 (без округления — до 0,1 кг). */
export function equivalentWeight(weightKg: number, reps: number, targetReps: number, rir = 0): number {
  return Math.round(weightForReps(estimate1rm(weightKg, reps, rir), targetReps) * 10) / 10;
}

/**
 * Динамика упражнения по сессиям (значение сессии — лучший 1ПМ, или повторы у упражнений
 * без веса, или секунды у упражнений на время): старт, лучшее, сейчас и изменение за ~4
 * недели (к ближайшей сессии не позже чем 28 дней назад; если истории меньше — к первой).
 */
export function exerciseTrend(points: Array<{ at: number; value: number }>, now = Date.now()): {
  first: number; best: number; last: number; changePct: number | null; monthPct: number | null;
} | null {
  const pts = points.filter((p) => p.value > 0).sort((a, b) => a.at - b.at);
  if (!pts.length) return null;
  const first = pts[0]!.value;
  const last = pts[pts.length - 1]!.value;
  const best = Math.max(...pts.map((p) => p.value));
  const pct = (a: number, b: number) => (a > 0 ? Math.round(((b - a) / a) * 1000) / 10 : null);
  const monthAgo = now - 28 * 86_400_000;
  const base = [...pts].reverse().find((p) => p.at <= monthAgo);
  return {
    first, best, last,
    changePct: pts.length > 1 ? pct(first, last) : null,
    monthPct: base && base !== pts[pts.length - 1] ? pct(base.value, last) : null,
  };
}

/**
 * Вес следующего подхода по названному запасу (как пересчёт в Alpha Progression): из
 * сделанного подхода и «сколько ещё мог бы» — расчётный максимум, из него — вес, с которым
 * следующий подход выйдет на плановые повторы с плановым запасом. «60 × 8, запас 4» при
 * плане «запас 2» → 62,5; тот же подход до отказа → 57,5.
 *
 * Шаг — как у снаряда (12 кг и тяжелее, кратные 2,5, — блины; иначе по 1 кг); за раз не
 * больше ±10 %: «запас 4» после подхода на пределе — скорее ошибка оценки, чем сила.
 * null — пересчитывать нечего (без веса, на время, нет следующего подхода).
 */
export function nextSetWeight(i: {
  /** сделанный подход */
  weight: number; reps: number;
  /** сколько повторов ещё мог бы (RIR) */
  rir: number;
  /** план следующего подхода: повторы и запас (из программы; нет — 2) */
  nextReps: number; targetRir: number;
  /** вес следующего подхода сейчас */
  current: number;
}): { weightKg: number; delta: number } | null {
  if (!(i.weight > 0) || !(i.reps > 0) || !(i.nextReps > 0) || !(i.current > 0)) return null;
  const one = estimate1rm(i.weight, i.reps, Math.max(0, i.rir));
  const raw = weightForReps(one, i.nextReps + Math.max(0, i.targetRir));
  const step = i.current < 12 || i.current % 2.5 !== 0 ? 1 : 2.5;
  const clamped = Math.min(i.current * 1.1, Math.max(i.current * 0.9, raw));
  const rounded = Math.max(step, Math.round(clamped / step) * step);
  const weightKg = Math.abs(rounded - i.current) < step / 2 ? i.current : +rounded.toFixed(2);
  return { weightKg, delta: +(weightKg - i.current).toFixed(2) };
}
