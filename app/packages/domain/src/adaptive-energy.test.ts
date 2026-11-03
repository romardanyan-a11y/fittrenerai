import { describe, expect, it } from 'vitest';
import { adaptiveEnergy } from './adaptive-energy.js';

const TODAY = '2026-10-30';
const at = (offset: number) => new Date(Date.UTC(2026, 9, 30 + offset)).toISOString().slice(0, 10);
/** Еда за дни от from до to включительно (смещения от сегодня, отрицательные). */
const food = (from: number, to: number, kcal = 2500) =>
  Array.from({ length: to - from + 1 }, (_, i) => ({ date: at(from + i), kcal }) as { date: string; kcal: number | null });
const flat = (offsets: number[], kg = 80) => offsets.map((o) => ({ date: at(o), kg }));
/** Вес падает на 1 кг за 14 дней. */
const falling = (offsets: number[]) => offsets.map((o) => ({ date: at(o), kg: 80 - o / 14 }));
const everyDay = (from: number) => Array.from({ length: -from + 1 }, (_, i) => from + i);

describe('adaptiveEnergy: расход', () => {
  it('съел в среднем 2500, вес упал на 1 кг за 14 дней → 2500 + 7700/14 = 3050', () => {
    const r = adaptiveEnergy({ days: food(-14, -1), weights: falling(everyDay(-14)), goal: 'lose', today: TODAY });
    expect(r.ready).toBe(true);
    expect(r.tdeeKcal).toBe(3050);
    expect(r.weeklyChangeKg).toBe(-0.5);
    expect(r.missing).toEqual({ foodDays: 0, weighIns: 0, spanDays: 0 });
    expect(r.note).toBeNull();
  });

  it('вес растёт — расход ниже съеденного: 2500 − 0,5 × 1100 = 1950', () => {
    const weights = everyDay(-14).map((o) => ({ date: at(o), kg: 80 + o / 14 }));
    expect(adaptiveEnergy({ days: food(-14, -1), weights, goal: 'keep', today: TODAY }).tdeeKcal).toBe(1950);
  });

  it('предложение по цели: −15 %, +8 %, держать как есть, до 50 ккал', () => {
    const base = { days: food(-14, -1), weights: falling(everyDay(-14)), today: TODAY };
    expect(adaptiveEnergy({ ...base, goal: 'lose' }).suggestedKcal).toBe(2600); // 3050 × 0,85 = 2592,5
    expect(adaptiveEnergy({ ...base, goal: 'gain' }).suggestedKcal).toBe(3300); // 3050 × 1,08 = 3294
    expect(adaptiveEnergy({ ...base, goal: 'keep' }).suggestedKcal).toBe(3050);
  });

  it('предложение не ниже 1400 ккал', () => {
    const r = adaptiveEnergy({ days: food(-14, -1, 1500), weights: flat(everyDay(-14)), goal: 'lose', today: TODAY });
    expect(r.tdeeKcal).toBe(1500);
    expect(r.suggestedKcal).toBe(1400); // 1500 × 0,85 = 1275
  });
});

describe('adaptiveEnergy: пороги', () => {
  const ok = [-10, -8, -5, -2, 0];

  it('14 дней еды и 5 взвешиваний на 10 днях — готово, доверие среднее', () => {
    const r = adaptiveEnergy({ days: food(-14, -1), weights: flat(ok), goal: 'keep', today: TODAY });
    expect(r.ready).toBe(true);
    expect(r.confidence).toBe('medium');
    expect(r.tdeeKcal).toBe(2500);
  });

  it('13 дней еды — не хватает одного', () => {
    const r = adaptiveEnergy({ days: food(-13, -1), weights: flat(ok), goal: 'keep', today: TODAY });
    expect(r.ready).toBe(false);
    expect(r.missing).toEqual({ foodDays: 1, weighIns: 0, spanDays: 0 });
    expect(r.tdeeKcal).toBeNull();
    expect(r.suggestedKcal).toBeNull();
    expect(r.weeklyChangeKg).toBeNull();
    expect(r.confidence).toBe('low');
  });

  it('день меньше 800 ккал не считается, 800 — считается', () => {
    const low = [...food(-14, -2), { date: at(-1), kcal: 799 }];
    expect(adaptiveEnergy({ days: low, weights: flat(ok), goal: 'keep', today: TODAY }).missing.foodDays).toBe(1);
    const edge = [...food(-14, -2), { date: at(-1), kcal: 800 }];
    expect(adaptiveEnergy({ days: edge, weights: flat(ok), goal: 'keep', today: TODAY }).ready).toBe(true);
  });

  it('4 взвешивания — не хватает одного', () => {
    const r = adaptiveEnergy({ days: food(-14, -1), weights: flat([-10, -6, -2, 0]), goal: 'keep', today: TODAY });
    expect(r.ready).toBe(false);
    expect(r.missing).toEqual({ foodDays: 0, weighIns: 1, spanDays: 0 });
  });

  it('5 взвешиваний на 9 днях — нужно ещё одно и ещё день', () => {
    const r = adaptiveEnergy({ days: food(-14, -1), weights: flat([-9, -7, -5, -2, 0]), goal: 'keep', today: TODAY });
    expect(r.ready).toBe(false);
    expect(r.missing).toEqual({ foodDays: 0, weighIns: 1, spanDays: 1 });
  });

  it('доверие высокое только при 21 дне еды и 8 взвешиваниях', () => {
    const eight = [-21, -18, -15, -12, -9, -6, -3, 0];
    const high = adaptiveEnergy({ days: food(-21, -1), weights: falling(eight), goal: 'lose', today: TODAY });
    expect(high.confidence).toBe('high');
    expect(high.tdeeKcal).toBe(3050);
    expect(adaptiveEnergy({ days: food(-20, -1), weights: falling(eight), goal: 'lose', today: TODAY }).confidence).toBe('medium');
    expect(adaptiveEnergy({ days: food(-21, -1), weights: falling(eight.slice(1)), goal: 'lose', today: TODAY }).confidence).toBe('medium');
  });

  it('окно 28 дней: старая еда не считается, сегодняшняя — тоже, день ещё не закончен', () => {
    const old = [{ date: at(-29), kcal: 2500 }, ...food(-13, -1)];
    expect(adaptiveEnergy({ days: old, weights: flat(ok), goal: 'keep', today: TODAY }).missing.foodDays).toBe(1);
    expect(adaptiveEnergy({ days: food(-13, 0), weights: flat(ok), goal: 'keep', today: TODAY }).missing.foodDays).toBe(1);
  });

  it('длинная предыстория веса не мешает: скорость за окно', () => {
    const r = adaptiveEnergy({ days: food(-28, -1), weights: falling(everyDay(-60)), goal: 'lose', today: TODAY });
    expect(r.tdeeKcal).toBe(3050);
    expect(r.confidence).toBe('high');
  });

  it('еду считаем за те же дни, что и вес: питание сменилось — старое в среднее не идёт', () => {
    const days = [...food(-28, -11, 3000), ...food(-10, -1, 2000)];
    const r = adaptiveEnergy({ days, weights: flat([-10, -8, -6, -4, -2, 0]), goal: 'keep', today: TODAY });
    expect(r.tdeeKcal).toBe(2000);
  });

  it('еда и вес не пересекаются — просим ещё дни еды, а не выдумываем число', () => {
    const r = adaptiveEnergy({ days: food(-28, -15), weights: flat(ok), goal: 'keep', today: TODAY });
    expect(r.ready).toBe(false);
    expect(r.missing.foodDays).toBe(7);
  });
});

describe('adaptiveEnergy: устойчивость', () => {
  it('пустые данные и один замер — говорит, сколько записать', () => {
    const empty = adaptiveEnergy({ days: [], weights: [], goal: 'lose', today: TODAY });
    expect(empty.ready).toBe(false);
    expect(empty.missing).toEqual({ foodDays: 14, weighIns: 5, spanDays: 10 });
    const one = adaptiveEnergy({ days: food(-14, -1), weights: flat([0]), goal: 'lose', today: TODAY });
    expect(one.missing).toEqual({ foodDays: 0, weighIns: 4, spanDays: 10 });
  });

  it('неверная дата сегодня — не падает и не считает', () => {
    const r = adaptiveEnergy({ days: food(-14, -1), weights: flat([-10, -8, -5, -2, 0]), goal: 'lose', today: 'когда-то' });
    expect(r.ready).toBe(false);
    expect(r.tdeeKcal).toBeNull();
  });

  it('NaN, отрицательные, null, неверные даты и будущее не влияют', () => {
    const clean = { days: food(-14, -1), weights: falling(everyDay(-14)), goal: 'lose' as const, today: TODAY };
    const dirty = {
      ...clean,
      days: [
        ...clean.days,
        { date: at(-20), kcal: Number.NaN }, { date: at(-21), kcal: -2000 }, { date: at(-22), kcal: null },
        { date: '2026-02-31', kcal: 2500 }, { date: 'мусор', kcal: 2500 }, { date: at(3), kcal: 2500 },
      ],
      weights: [
        ...clean.weights,
        { date: at(-20), kg: Number.NaN }, { date: at(-21), kg: -80 }, { date: at(-22), kg: 0 },
        { date: 'мусор', kg: 80 }, { date: at(5), kg: 90 },
      ],
    };
    expect(adaptiveEnergy(dirty)).toEqual(adaptiveEnergy(clean));
  });

  it('дубли дат считаются одним днём', () => {
    const twice = [...food(-7, -1), ...food(-7, -1)];
    expect(adaptiveEnergy({ days: twice, weights: flat([-10, -8, -5, -2, 0]), goal: 'keep', today: TODAY }).missing.foodDays).toBe(7);
    const dupes = flat([-10, -10, -10, -5, -5, 0]);
    expect(adaptiveEnergy({ days: food(-14, -1), weights: dupes, goal: 'keep', today: TODAY }).missing.weighIns).toBe(2);
  });

  it('опечатка в весе на 5 кг и в еде не обрушает расчёт', () => {
    const weights = falling(everyDay(-14));
    const mid = weights.map((w, i) => (i === 7 ? { ...w, kg: w.kg + 5 } : w));
    const last = weights.map((w, i) => (i === 14 ? { ...w, kg: w.kg + 5 } : w));
    for (const w of [mid, last]) {
      const r = adaptiveEnergy({ days: food(-14, -1), weights: w, goal: 'keep', today: TODAY });
      expect(Math.abs(r.tdeeKcal! - 3050)).toBeLessThanOrEqual(50);
    }
    const typo = [...food(-14, -1), { date: at(-15), kcal: 25000 }];
    expect(adaptiveEnergy({ days: typo, weights, goal: 'keep', today: TODAY }).tdeeKcal).toBe(3050);
  });

  it('вес уходит быстрее 1,5 кг в неделю — считаем по пределу и не обещаем точности', () => {
    const eight = [-21, -18, -15, -12, -9, -6, -3, 0];
    const fast = eight.map((o) => ({ date: at(o), kg: 80 - (o * 3) / 7 })); // −3 кг в неделю
    const r = adaptiveEnergy({ days: food(-21, -1), weights: fast, goal: 'keep', today: TODAY });
    expect(r.weeklyChangeKg).toBe(-3);
    expect(r.tdeeKcal).toBe(4150); // 2500 + 1,5 × 1100
    expect(r.confidence).toBe('medium');
    expect(r.note).toMatch(/примерн/);
  });

  it('цифры не сходятся (съедено мало, а вес растёт) — числа не даём, говорим почему', () => {
    const weights = everyDay(-14).map((o) => ({ date: at(o), kg: 80 + o / 7 })); // +1 кг в неделю
    const r = adaptiveEnergy({ days: food(-14, -1, 1200), weights, goal: 'lose', today: TODAY });
    expect(r.ready).toBe(false);
    expect(r.tdeeKcal).toBeNull();
    expect(r.suggestedKcal).toBeNull();
    expect(r.confidence).toBe('low');
    expect(r.missing).toEqual({ foodDays: 0, weighIns: 0, spanDays: 0 });
    expect(r.note).toMatch(/записан/);
    expect(r.note).not.toMatch(/!/);
  });
});
