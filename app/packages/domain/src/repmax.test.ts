import { describe, it, expect } from 'vitest';
import { estimate1rm, weightForReps, repsAtWeight, repMaxTable, equivalentWeight, exerciseTrend, roundDownTo } from './repmax.js';

describe('повторный максимум', () => {
  it('160 × 2 — около 170 на раз (пример владельца)', () => {
    expect(Math.round(estimate1rm(160, 2))).toBe(171);
  });
  it('один повтор — сам вес; пустой подход — ноль', () => {
    expect(estimate1rm(100, 1)).toBe(100);
    expect(estimate1rm(0, 10)).toBe(0);
    expect(estimate1rm(50, 0)).toBe(0);
  });
  it('запас повторов прибавляется: 8 с запасом 2 = 10 до отказа', () => {
    expect(estimate1rm(60, 8, 2)).toBeCloseTo(estimate1rm(60, 10), 6);
  });
  it('вес и повторы — обратно друг другу', () => {
    const one = estimate1rm(80, 8);
    expect(weightForReps(one, 8)).toBeCloseTo(80, 6);
    expect(repsAtWeight(one, 80)).toBeCloseTo(8, 6);
    expect(weightForReps(one, 1)).toBeCloseTo(one, 6);
  });
  it('эквиваленты: 34 × 4 ≈ 27,5 × 12', () => {
    expect(equivalentWeight(34, 4, 12)).toBeCloseTo(27.5, 1);
  });
  it('таблица: вес падает с числом повторов, округление вниз до шага', () => {
    const t = repMaxTable(100, 5, { step: 2.5 });
    expect(t[0]).toEqual({ reps: 1, weightKg: 115 });
    expect(t.find((r) => r.reps === 5)?.weightKg).toBe(100);
    for (let i = 1; i < t.length; i++) expect(t[i]!.weightKg).toBeLessThanOrEqual(t[i - 1]!.weightKg);
    expect(roundDownTo(33.9, 1)).toBe(33);
  });
  it('динамика: старт, лучшее, сейчас и за месяц', () => {
    const day = 86_400_000;
    const now = 100 * day;
    const tr = exerciseTrend([
      { at: now - 60 * day, value: 100 },
      { at: now - 30 * day, value: 104 },
      { at: now - 2 * day, value: 110 },
    ], now)!;
    expect(tr).toMatchObject({ first: 100, best: 110, last: 110, changePct: 10 });
    expect(tr.monthPct).toBeCloseTo(5.8, 1);
    expect(exerciseTrend([], now)).toBeNull();
    expect(exerciseTrend([{ at: now, value: 50 }], now)).toMatchObject({ changePct: null, monthPct: null });
  });
});

import { nextSetWeight } from './repmax.js';

describe('вес следующего подхода по запасу', () => {
  const base = { weight: 60, reps: 8, nextReps: 8, targetRir: 2, current: 60 };
  it('запас как по плану — вес тот же', () => {
    expect(nextSetWeight({ ...base, rir: 2 })).toEqual({ weightKg: 60, delta: 0 });
  });
  it('запас больше плана — тяжелее, меньше — легче', () => {
    expect(nextSetWeight({ ...base, rir: 4 })).toEqual({ weightKg: 62.5, delta: 2.5 });
    expect(nextSetWeight({ ...base, rir: 0 })).toEqual({ weightKg: 57.5, delta: -2.5 });
  });
  it('недобрал повторы до отказа — легче, но не больше 10 % за раз', () => {
    expect(nextSetWeight({ ...base, reps: 6, rir: 0 })).toEqual({ weightKg: 55, delta: -5 });
    expect(nextSetWeight({ ...base, reps: 3, rir: 0 })!.weightKg).toBe(55);
  });
  it('гантели — шаг 1 кг; без веса — нечего пересчитывать', () => {
    expect(nextSetWeight({ weight: 12, reps: 10, rir: 4, nextReps: 10, targetRir: 2, current: 12 })).toEqual({ weightKg: 13, delta: 1 });
    expect(nextSetWeight({ ...base, weight: 0, rir: 2 })).toBeNull();
  });
});
