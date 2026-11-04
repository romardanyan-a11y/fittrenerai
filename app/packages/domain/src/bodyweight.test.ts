import { describe, expect, it } from 'vitest';
import { bodyWeightTrend, weeklyRateKg, weightDirection, weightTrendLine } from './bodyweight.js';

describe('bodyWeightTrend', () => {
  it('среднее за 7 дней и разница с прошлой неделей', () => {
    const t = bodyWeightTrend([
      { date: '2026-09-15', kg: 80 }, { date: '2026-09-18', kg: 80.4 }, // прошлая неделя: 16…22 → только 18-е
      { date: '2026-09-23', kg: 80.6 }, { date: '2026-09-25', kg: 81 }, { date: '2026-09-29', kg: 81.2 },
    ], '2026-09-29');
    expect(t.avg7).toBe(80.9); // (80,6 + 81 + 81,2) / 3
    expect(t.prevAvg7).toBe(80.4);
    expect(t.delta).toBe(0.5);
    expect(t.days7).toBe(3);
    expect(t.last).toEqual({ date: '2026-09-29', kg: 81.2 });
    expect(t.points).toEqual([80, 80.4, 80.6, 81, 81.2]); // 21 день — с 09.09
  });

  it('за день — последнее взвешивание, будущие даты не считаются', () => {
    const t = bodyWeightTrend([
      { date: '2026-09-29', kg: 82 }, { date: '2026-09-29', kg: 81.5 }, { date: '2026-09-30', kg: 90 },
    ], '2026-09-29');
    expect(t.avg7).toBe(81.5);
    expect(t.prevAvg7).toBeNull();
    expect(t.delta).toBeNull();
  });

  it('без взвешиваний — пусто', () => {
    const t = bodyWeightTrend([], '2026-09-29');
    expect(t).toEqual({ avg7: null, prevAvg7: null, delta: null, days7: 0, points: [], last: null });
  });
});

describe('weightDirection', () => {
  it('по цели из анкеты', () => {
    expect(weightDirection('Набор массы')).toBe(1);
    expect(weightDirection('Похудение')).toBe(-1);
    expect(weightDirection('Форма и тонус')).toBe(0);
    expect(weightDirection(null)).toBe(0);
  });
});

describe('weightTrendLine', () => {
  it('пусто и один замер: линия повторяет вес', () => {
    expect(weightTrendLine([])).toEqual([]);
    expect(weightTrendLine([{ date: '2026-10-01', kg: 80 }])).toEqual([{ date: '2026-10-01', kg: 80, trend: 80 }]);
  });

  it('сглаживание учитывает пропуск: α = 1 − exp(−Δдней/10)', () => {
    // 80 → 81 через 10 дней: α = 1 − e⁻¹ = 0,63212 → 80,632
    expect(weightTrendLine([{ date: '2026-10-01', kg: 80 }, { date: '2026-10-11', kg: 81 }])[1]!.trend).toBeCloseTo(80.632, 3);
    // через 8 дней α = 0,55067 → 81,101; ещё через 10 дней 81,101 + 0,63212 × 0,899 = 81,669
    const line = weightTrendLine([{ date: '2026-10-01', kg: 80 }, { date: '2026-10-09', kg: 82 }, { date: '2026-10-19', kg: 82 }]);
    expect(line[1]!.trend).toBeCloseTo(81.101, 3);
    expect(line[2]!.trend).toBeCloseTo(81.669, 3);
    // после двух месяцев без весов старое почти забыто: 70 + 10 × e⁻⁶ = 70,025
    expect(weightTrendLine([{ date: '2026-08-01', kg: 80 }, { date: '2026-09-30', kg: 70 }])[1]!.trend).toBeCloseTo(70.025, 3);
  });

  it('начало линии — среднее первых трёх замеров за неделю: первый замер может быть с водой', () => {
    // старт (80 + 81 + 82) / 3 = 81; α за день 0,09516: 81 + 0 = 81; затем 81 + 0,09516 × 1 = 81,095
    const line = weightTrendLine([
      { date: '2026-10-01', kg: 80 }, { date: '2026-10-02', kg: 81 }, { date: '2026-10-03', kg: 82 }, { date: '2026-10-20', kg: 81 },
    ]);
    expect(line[0]!.trend).toBe(81);
    expect(line[1]!.trend).toBe(81);
    expect(line[2]!.trend).toBeCloseTo(81.095, 3);
    // два замера за день-другой: (80 + 82) / 2 = 81
    expect(weightTrendLine([{ date: '2026-10-01', kg: 80 }, { date: '2026-10-02', kg: 82 }])[0]!.trend).toBe(81);
  });

  it('сортирует, за день берёт последнее записанное, мусор выбрасывает', () => {
    const line = weightTrendLine([
      { date: '2026-10-03', kg: 80 },
      { date: '2026-10-01', kg: 81 },
      { date: '2026-10-01', kg: 80 },
      { date: '2026-02-31', kg: 80 },
      { date: 'вчера', kg: 80 },
      { date: '2026-10-05', kg: Number.NaN },
      { date: '2026-10-06', kg: -80 },
      { date: '2026-10-07', kg: 0 },
      { date: '2026-10-08', kg: 800 },
    ]);
    expect(line.map((p) => [p.date, p.kg])).toEqual([['2026-10-01', 80], ['2026-10-03', 80]]);
  });

  it('опечатка на 5 кг за один день не сдвигает линию, а сам замер остаётся виден', () => {
    const days = Array.from({ length: 20 }, (_, i) => ({ date: `2026-10-${String(i + 1).padStart(2, '0')}`, kg: i === 10 ? 85 : 80 }));
    const line = weightTrendLine(days);
    expect(line[10]!.kg).toBe(85);
    expect(line.every((p) => p.trend === 80)).toBe(true);
  });

  it('опечатка в самом первом замере не тянет линию за собой', () => {
    const days = Array.from({ length: 10 }, (_, i) => ({ date: `2026-10-${String(i + 1).padStart(2, '0')}`, kg: i === 0 ? 85 : 80 }));
    const line = weightTrendLine(days);
    expect(line[0]!.trend).toBe(80);
    expect(line[9]!.trend).toBe(80);
  });

  it('настоящее изменение веса — не выброс: линия к нему приходит', () => {
    const days = Array.from({ length: 40 }, (_, i) => ({ date: new Date(Date.UTC(2026, 8, 1 + i)).toISOString().slice(0, 10), kg: i < 20 ? 80 : 85 }));
    // 85 − 5 × e^(−19/10) ≈ 84,25
    expect(weightTrendLine(days)[39]!.trend).toBeGreaterThan(84);
  });
});

describe('weeklyRateKg', () => {
  const at = (offset: number) => new Date(Date.UTC(2026, 9, 30 + offset)).toISOString().slice(0, 10);
  const falling = (offsets: number[]) => weightTrendLine(offsets.map((o) => ({ date: at(o), kg: 80 - o / 14 })));
  const range = (from: number, step = 1) => Array.from({ length: Math.floor(-from / step) + 1 }, (_, i) => from + i * step);

  it('минус 1 кг за 14 дней — минус 0,5 кг в неделю, даже без предыстории', () => {
    expect(weeklyRateKg(falling(range(-14)))).toBe(-0.5);
  });

  it('пропуски в датах и длинная предыстория не меняют скорость', () => {
    expect(weeklyRateKg(falling(range(-14, 3)))).toBe(-0.5);
    expect(weeklyRateKg(falling(range(-90)))).toBe(-0.5);
  });

  it('колебания воды ±0,5 кг через день почти не сдвигают скорость', () => {
    const noisy = weightTrendLine(range(-14).map((o) => ({ date: at(o), kg: 80 - o / 14 + (o % 2 ? 0.5 : -0.5) })));
    const rate = weeklyRateKg(noisy)!;
    expect(rate).toBeLessThan(-0.25);
    expect(rate).toBeGreaterThan(-0.75);
  });

  it('вес не меняется — ноль', () => {
    expect(weeklyRateKg(weightTrendLine(range(-14).map((o) => ({ date: at(o), kg: 80 }))))).toBe(0);
  });

  it('меньше 4 взвешиваний за 14 дней или слишком короткий отрезок — скорости нет', () => {
    expect(weeklyRateKg([])).toBeNull();
    expect(weeklyRateKg(falling([0]))).toBeNull();
    expect(weeklyRateKg(falling([-14, -7, 0]))).toBeNull();
    expect(weeklyRateKg(falling([-40, -30, -20, -10, 0]))).toBeNull();
    expect(weeklyRateKg(falling([-14, -7, -3, 0]))).toBe(-0.5);
    expect(weeklyRateKg(falling([-3, -2, -1, 0]))).toBeNull();
  });

  it('опечатка в последний день не рушит скорость', () => {
    const line = weightTrendLine(range(-14).map((o) => ({ date: at(o), kg: o === 0 ? 85 : 80 })));
    expect(weeklyRateKg(line)).toBe(0);
  });

  it('с today: давно не взвешивался — скорость не показываем', () => {
    const line = falling(range(-14));
    expect(weeklyRateKg(line, { today: at(0) })).toBe(-0.5);
    expect(weeklyRateKg(line, { today: at(30) })).toBeNull();
  });
});
