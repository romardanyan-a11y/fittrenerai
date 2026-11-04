import { describe, expect, it } from 'vitest';
import { workoutPrint } from './workout-print.js';

const s = (weight: number, reps: number, extra: { done?: boolean; record?: boolean } = {}) => ({ weight, reps, ...extra });

describe('workoutPrint', () => {
  it('высоты — доля от самого большого подхода по весу × повторы', () => {
    const r = workoutPrint([{ sets: [s(100, 5), s(50, 10)] }, { sets: [s(50, 5)] }]);
    expect(r.bars).toEqual([
      { h: 1, exercise: 0, record: false },
      { h: 1, exercise: 0, record: false },
      { h: 0.5, exercise: 1, record: false },
    ]);
  });

  it('несделанные подходы не рисуем', () => {
    const r = workoutPrint([{ sets: [s(100, 5), s(100, 5, { done: false }), s(50, 5, { done: true })] }]);
    expect(r.bars.map((b) => b.h)).toEqual([1, 0.5]);
  });

  it('рекорд: отмеченный подход', () => {
    const r = workoutPrint([{ sets: [s(100, 5), s(100, 6, { record: true })] }]);
    expect(r.bars.map((b) => b.record)).toEqual([false, true]);
  });

  it('рекорд у упражнения падает на лучший подход по силе, а не по объёму', () => {
    // 100 × 3 = 110 на раз, 60 × 10 = 80 на раз; объём больше у второго
    const r = workoutPrint([{ record: true, sets: [s(60, 10), s(100, 3)] }, { sets: [s(40, 10)] }]);
    expect(r.bars.map((b) => b.record)).toEqual([false, true, false]);
  });

  it('упражнения без веса: всё без веса — по повторам, вперемешку — низкий столбик', () => {
    expect(workoutPrint([{ sets: [s(0, 10), s(0, 5)] }]).bars.map((b) => b.h)).toEqual([1, 0.5]);
    const mixed = workoutPrint([{ sets: [s(100, 5)] }, { sets: [s(0, 10)] }]).bars;
    expect(mixed[0]!.h).toBe(1);
    expect(mixed[1]!.h).toBeGreaterThan(0);
    expect(mixed[1]!.h).toBeLessThan(0.2);
  });

  it('маленький подход виден, а не исчезает', () => {
    expect(workoutPrint([{ sets: [s(200, 10), s(1, 1)] }]).bars[1]!.h).toBeGreaterThanOrEqual(0.08);
  });

  it('опечатка на один подход не сплющивает остальные', () => {
    const sets = [s(100, 5), s(100, 5), s(100, 5), s(100, 5), s(1000, 10)];
    const bars = workoutPrint([{ sets }]).bars;
    expect(bars[0]!.h).toBe(1);
    expect(bars[4]!.h).toBe(1);
  });

  it('один подход с весом среди подходов без веса — числа остаются числами', () => {
    const bars = workoutPrint([{ sets: [s(100, 5), s(0, 10), s(0, 10), s(0, 10), s(0, 10)] }]).bars;
    expect(bars.map((b) => b.h)).toEqual([1, 0.08, 0.08, 0.08, 0.08]);
  });

  it('пусто и мусор', () => {
    expect(workoutPrint([])).toEqual({ bars: [] });
    expect(workoutPrint([{ sets: [] }])).toEqual({ bars: [] });
    expect(workoutPrint([{ sets: [s(Number.NaN, 5), s(100, Number.NaN), s(-5, 5), s(100, 0)] }])).toEqual({ bars: [] });
  });

  it('номер упражнения — по исходному порядку, высоты в пределах 0..1', () => {
    const bars = workoutPrint([{ sets: [] }, { sets: [s(10, 10)] }, { sets: [s(200, 5), s(5, 5)] }]).bars;
    expect(bars.map((b) => b.exercise)).toEqual([1, 2, 2]);
    expect(bars.every((b) => b.h >= 0 && b.h <= 1)).toBe(true);
  });
});
