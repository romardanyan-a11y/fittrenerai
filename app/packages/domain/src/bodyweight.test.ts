import { describe, expect, it } from 'vitest';
import { bodyWeightTrend, weightDirection } from './bodyweight.js';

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
