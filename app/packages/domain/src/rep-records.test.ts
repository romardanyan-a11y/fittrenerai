import { describe, expect, it } from 'vitest';
import { repRecords } from './rep-records.js';

const at = (d: number) => new Date(Date.UTC(2026, 8, 1 + d)).toISOString().slice(0, 10);
const of = (r: ReturnType<typeof repRecords>, reps: number) => r.byReps.find((x) => x.reps === reps)!;

describe('repRecords', () => {
  it('рекорд на N повторов — самый тяжёлый подход с не меньше чем N повторами', () => {
    const r = repRecords([{ at: at(1), weight: 100, reps: 3 }, { at: at(2), weight: 90, reps: 5 }, { at: at(3), weight: 80, reps: 8 }, { at: at(4), weight: 70, reps: 12 }]);
    expect(r.byReps.map((x) => x.reps)).toEqual([1, 3, 5, 8, 10]);
    expect(of(r, 1)).toEqual({ reps: 1, weight: 100, at: at(1), estimated: false });
    expect(of(r, 3)).toEqual({ reps: 3, weight: 100, at: at(1), estimated: false });
    expect(of(r, 5)).toEqual({ reps: 5, weight: 90, at: at(2), estimated: false });
    expect(of(r, 8)).toEqual({ reps: 8, weight: 80, at: at(3), estimated: false });
    expect(of(r, 10)).toEqual({ reps: 10, weight: 70, at: at(4), estimated: false });
  });

  it('нет такого подхода — оценка из максимума, рекордом не считается', () => {
    // 100 × 3 → на раз 100 × 1,1 = 110; на 5: 110 / 1,1667 = 94,3 → 94; на 8: 110 / 1,2667 = 86,8 → 86,5; на 10: 110 / 1,3333 = 82,5
    const r = repRecords([{ at: at(1), weight: 100, reps: 3 }]);
    expect(of(r, 1)).toEqual({ reps: 1, weight: 100, at: at(1), estimated: false });
    expect(of(r, 5)).toEqual({ reps: 5, weight: 94, at: null, estimated: true });
    expect(of(r, 8)).toEqual({ reps: 8, weight: 86.5, at: null, estimated: true });
    expect(of(r, 10)).toEqual({ reps: 10, weight: 82.5, at: null, estimated: true });
  });

  it('оценка не бывает тяжелее настоящего рекорда на меньшие повторы', () => {
    // на 10 по расчёту 82,5, но на 8 реально сделано 80
    const r = repRecords([{ at: at(1), weight: 100, reps: 3 }, { at: at(3), weight: 80, reps: 8 }]);
    expect(of(r, 10)).toEqual({ reps: 10, weight: 80, at: null, estimated: true });
  });

  it('при равном весе дата — когда взято впервые', () => {
    const r = repRecords([{ at: at(5), weight: 100, reps: 5 }, { at: at(1), weight: 100, reps: 5 }]);
    expect(of(r, 5).at).toBe(at(1));
  });

  it('лучший подход — по расчётному максимуму', () => {
    // 100 × 3 = 110; 90 × 8 = 114
    const r = repRecords([{ at: at(1), weight: 100, reps: 3 }, { at: at(2), weight: 90, reps: 8 }]);
    expect(r.best).toEqual({ weight: 90, reps: 8, e1rm: 114, at: at(2) });
  });

  it('больше 20 повторов — рекорд на 10 есть, а расчёт из него не строим', () => {
    const r = repRecords([{ at: at(1), weight: 40, reps: 25 }]);
    expect(of(r, 10)).toEqual({ reps: 10, weight: 40, at: at(1), estimated: false });
    expect(r.best).toBeNull();
  });

  it('пусто — без рекордов', () => {
    const r = repRecords([]);
    expect(r.best).toBeNull();
    expect(r.byReps).toHaveLength(5);
    expect(r.byReps.every((x) => x.weight === null && x.at === null && !x.estimated)).toBe(true);
  });

  it('NaN, отрицательные, неверная дата и невозможный вес не считаются', () => {
    const r = repRecords([
      { at: at(1), weight: 60, reps: 5 },
      { at: at(2), weight: Number.NaN, reps: 5 },
      { at: at(3), weight: 90, reps: Number.NaN },
      { at: at(4), weight: -100, reps: 5 },
      { at: at(5), weight: 100, reps: 0 },
      { at: 'мусор', weight: 100, reps: 5 },
      { at: at(6), weight: 900, reps: 5 },
    ]);
    expect(of(r, 5)).toEqual({ reps: 5, weight: 60, at: at(1), estimated: false });
    expect(r.best!.weight).toBe(60);
  });

  it('опечатка на один подход не становится рекордом', () => {
    const r = repRecords([
      { at: at(1), weight: 60, reps: 8 }, { at: at(2), weight: 60, reps: 8 }, { at: at(3), weight: 62.5, reps: 8 },
      { at: at(4), weight: 160, reps: 8 },
    ]);
    expect(of(r, 8).weight).toBe(62.5);
    expect(r.best!.weight).toBe(62.5);
  });

  it('настоящий большой рост опечаткой не считается', () => {
    const r = repRecords([
      { at: at(1), weight: 60, reps: 8 }, { at: at(2), weight: 70, reps: 8 }, { at: at(3), weight: 80, reps: 8 }, { at: at(4), weight: 90, reps: 8 },
    ]);
    expect(of(r, 8).weight).toBe(90);
  });
});
