import { describe, expect, it } from 'vitest';
import { planAdherence, sleepInsight, type PlanSet } from './sleep-insight.js';

const set = (planned: [number, number] | null, actual: [number, number], completed = true): PlanSet => ({
  plannedWeightKg: planned?.[0] ?? null, plannedReps: planned?.[1] ?? null,
  actualWeightKg: actual[0], actualReps: actual[1], completed,
});

describe('planAdherence', () => {
  it('сделано не хуже плана — и по повторам, и по весу; сверх плана не считается', () => {
    expect(planAdherence([
      set([60, 8], [60, 8]), // план
      set([60, 8], [62.5, 8]), // тяжелее — тоже план
      set([60, 8], [60, 6]), // недобрал повторы
      set([60, 8], [55, 8]), // снизил вес
      set([60, 8], [60, 8], false), // не отмечен
      set(null, [60, 10]), // подход сверх плана
    ])).toEqual({ planned: 5, met: 2 });
  });

  it('без веса в плане (подтягивания, планка) смотрим только повторы', () => {
    expect(planAdherence([set([0, 10], [0, 10]), set([0, 10], [0, 9])])).toEqual({ planned: 2, met: 1 });
  });
});

describe('sleepInsight', () => {
  const day = (date: string, met: number, planned = 10) => ({ date, planned, met });

  it('сравнивает, когда в каждой группе хотя бы по две тренировки', () => {
    const sleep = new Map([['09-01', true], ['09-03', true], ['09-05', false], ['09-07', false]]);
    const r = sleepInsight([day('09-01', 9), day('09-03', 10), day('09-05', 7), day('09-07', 8), day('09-09', 1)], sleep);
    expect(r.good).toEqual({ workouts: 2, pct: 95 });
    expect(r.poor).toEqual({ workouts: 2, pct: 75 });
    expect(r.diff).toBe(20);
    expect(r.need).toBe(0);
  });

  it('данных мало — говорим, сколько ещё нужно; короткие тренировки не считаются', () => {
    const sleep = new Map([['09-01', true], ['09-02', false], ['09-03', false]]);
    const r = sleepInsight([day('09-01', 9), day('09-02', 5, 4), day('09-03', 6)], sleep);
    expect(r.good).toEqual({ workouts: 1, pct: 90 });
    expect(r.poor).toEqual({ workouts: 1, pct: 60 });
    expect(r.diff).toBeNull();
    expect(r.need).toBe(2);
  });
});
