import { describe, it, expect } from 'vitest';
import { buildAchievements, achievementFamily } from './achievements.js';

const base = { n: 0, tonnage: 0, streak: 0, grew: false, early: false };

describe('достижения ступенями', () => {
  it('новичку открыто ничего, ближайшие ступени — с прогрессом', () => {
    const list = buildAchievements(base);
    expect(list.length).toBeGreaterThanOrEqual(25);
    expect(list.filter((a) => a.unlocked)).toEqual([]);
    expect(list.find((a) => a.key === 'first')?.progress).toEqual({ current: 0, target: 1 });
  });
  it('ступени открываются по порядку, у открытой прогресса нет', () => {
    const list = buildAchievements({ ...base, n: 12, tonnage: 12_000, streak: 3, sets: 150, grewCount: 2, maxWeek: 4, late: true });
    const on = new Set(list.filter((a) => a.unlocked).map((a) => a.key));
    for (const k of ['first', 'w5', 'w10', 't1', 't10', 'streak2', 's100', 'pr', 'week4', 'late']) expect(on.has(k)).toBe(true);
    for (const k of ['w25', 't50', 'streak4', 's500', 'pr5', 'weekend', 'comeback']) expect(on.has(k)).toBe(false);
    expect(list.find((a) => a.key === 'w10')?.progress).toBeNull();
    expect(list.find((a) => a.key === 'w25')?.progress).toEqual({ current: 12, target: 25 });
  });
  it('старые факты без новых полей — как раньше: рост силы считается одним упражнением', () => {
    const list = buildAchievements({ ...base, grew: true });
    expect(list.find((a) => a.key === 'pr')?.unlocked).toBe(true);
    expect(list.find((a) => a.key === 'pr5')?.progress).toEqual({ current: 1, target: 5 });
  });
  it('семейство по ключу', () => {
    expect(['first', 'w50', 't1', 'streak8', 'pr', 'pr15', 's1000', 'early', 'week4'].map(achievementFamily))
      .toEqual(['workouts', 'workouts', 'tonnage', 'streak', 'records', 'records', 'sets', 'special', 'special']);
  });
});
