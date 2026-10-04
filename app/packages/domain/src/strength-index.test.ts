import { describe, it, expect } from 'vitest';
import { liftScore, strengthIndex, strengthIndexTrend } from './strength-index.js';

const h = (kg: number) => ({ kg, source: 'history' as const });

describe('индекс силы', () => {
  it('балл движения — по нормативам с весом тела и полом: средний уровень = 50…75', () => {
    expect(liftScore('bench', 45, 62, 'female')).toBe(55);
    expect(liftScore('bench', 45, 62, 'male')).toBe(24); // тот же вес мужчине — начальный
    expect(liftScore('squat', 500, 80, 'male')).toBe(100);
    expect(liftScore('bench', 45, null, 'female')).toBeNull();
  });
  it('индекс, группы мышц и перекос «тяга отстаёт от жима»', () => {
    const r = strengthIndex({ bench: h(45), squat: h(70), deadlift: h(80), ohp: h(25), row: h(30) }, 62, 'female');
    expect([r.index, r.level, r.basedOn]).toEqual([47, 'базовый', 5]);
    expect(r.groups.map((g) => [g.label, g.score])).toEqual([['Грудь', 55], ['Спина', 42], ['Ноги', 51], ['Плечи', 42]]);
    expect(r.insights).toHaveLength(1);
    expect(r.insights[0]).toMatch(/^Тяга отстаёт от жима/);
  });
  it('оценки по анкете и «от других движений» не считаются; меньше двух цифр — индекса нет', () => {
    const r = strengthIndex({ bench: h(45), squat: { kg: 200, source: 'estimate' }, row: { kg: 90, source: 'derived' } }, 62, 'female');
    expect([r.index, r.basedOn, r.groups.find((g) => g.key === 'legs')?.score]).toEqual([null, 1, null]);
  });
  it('рост — только по общим движениям: новые слабые не тянут вниз', () => {
    const before = strengthIndex({ bench: h(40), squat: h(60) }, 62, 'female');
    const now = strengthIndex({ bench: h(45), squat: h(70), ohp: h(20), row: h(25) }, 62, 'female');
    expect((now.index ?? 0) < (before.index ?? 0)).toBe(true); // среднее по всем — ниже
    expect(strengthIndexTrend(now, before)! > 0).toBe(true); // а по общим — рост
    expect(strengthIndexTrend(now, strengthIndex({ deadlift: h(80) }, 62, 'female'))).toBeNull();
  });
});
