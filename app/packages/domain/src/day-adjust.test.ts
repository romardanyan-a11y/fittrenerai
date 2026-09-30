import { describe, it, expect } from 'vitest';
import { checkinAdjust, muscleAdjust, combinedFactor } from './day-adjust.js';

describe('самочувствие дня → рабочие веса', () => {
  it('всё в порядке или отметки нет — как в плане', () => {
    expect(checkinAdjust(null)).toEqual({ factor: 1, reasons: [] });
    expect(checkinAdjust({ sleepQuality: 4, soreness: 3, energy: 5 })).toEqual({ factor: 1, reasons: [] });
  });
  it('один сигнал «так себе» — −5 %, с причиной словами', () => {
    expect(checkinAdjust({ sleepQuality: 2, soreness: 4, energy: 4 })).toEqual({ factor: 0.95, reasons: ['плохо спал'] });
  });
  it('совсем плохо или два сигнала — −10 %', () => {
    expect(checkinAdjust({ sleepQuality: 1, soreness: 4, energy: 4 }).factor).toBe(0.9);
    expect(checkinAdjust({ sleepQuality: 2, soreness: 2, energy: 4 })).toEqual({ factor: 0.9, reasons: ['плохо спал', 'болят мышцы'] });
  });
  it('мышцы: не восстановилась — легче; итог не ниже −15 %, прибавки не бывает', () => {
    expect(muscleAdjust(null)).toBe(1);
    expect(muscleAdjust(80)).toBe(1);
    expect(muscleAdjust(55)).toBe(0.96);
    expect(muscleAdjust(30)).toBe(0.92);
    expect(combinedFactor(0.9, 0.92)).toBe(0.85);
    expect(combinedFactor(0.95, 0.96)).toBe(0.912);
    expect(combinedFactor(1, 1)).toBe(1);
  });
});
