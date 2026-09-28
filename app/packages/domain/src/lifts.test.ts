import { describe, expect, it } from 'vitest';
import { liftTrends } from './lifts.js';
import type { MomentumWorkout } from './momentum.js';

const bench = (date: string, weight: number, reps: number, done = true): MomentumWorkout => ({
  date,
  exercises: [{ exerciseId: 'bench', name: 'Жим лёжа', sets: [{ weight, reps, done }] }],
});

describe('liftTrends', () => {
  it('старт — первый день, сейчас — последний, точки по порядку дат', () => {
    // порядок на входе не важен: тренировки приходят из базы как попало
    const [t] = liftTrends([bench('2026-09-10', 65, 5), bench('2026-08-01', 60, 5), bench('2026-08-20', 62.5, 5)]);
    expect(t!.start).toBe(70); // 60 × (1 + 5/30)
    expect(t!.now).toBe(76);
    expect(t!.points).toEqual([70, 72.9, 75.8]);
    expect(t!.since).toBe('2026-08-01');
    expect(t!.sessions).toBe(3);
    expect(t!.changePct).toBe(8.3);
  });

  it('спад после разгрузки виден, лучший день остаётся в best', () => {
    const [t] = liftTrends([bench('2026-08-01', 60, 5), bench('2026-08-10', 70, 5), bench('2026-08-20', 55, 5)]);
    expect(t!.changePct).toBeLessThan(0);
    expect(t!.best).toBe(82);
  });

  it('за день берётся лучший подход; неотмеченные, пустые и многоповторные не считаются', () => {
    const w: MomentumWorkout = {
      date: '2026-08-02',
      exercises: [{
        exerciseId: 'bench', name: 'Жим лёжа',
        sets: [
          { weight: 60, reps: 8, done: true },
          { weight: 100, reps: 5, done: false },
          { weight: 0, reps: 10, done: true },
          { weight: 40, reps: 30, done: true },
        ],
      }],
    };
    const [t] = liftTrends([bench('2026-08-01', 60, 5), w]);
    expect(t!.now).toBe(76); // 60 × (1 + 8/30), а не 100 кг неотмеченного подхода
  });

  it('одного дня мало, упражнения без веса пропускаются, частые — первыми', () => {
    const list: MomentumWorkout[] = [
      bench('2026-08-01', 60, 5), bench('2026-08-08', 62.5, 5), bench('2026-08-15', 65, 5),
      { date: '2026-08-01', exercises: [{ exerciseId: 'squat', name: 'Присед', sets: [{ weight: 100, reps: 5, done: true }] }] },
      { date: '2026-08-08', exercises: [{ exerciseId: 'squat', name: 'Присед', sets: [{ weight: 105, reps: 5, done: true }] }] },
      { date: '2026-08-08', exercises: [{ exerciseId: 'ohp', name: 'Жим стоя', sets: [{ weight: 40, reps: 5, done: true }] }] },
      { date: '2026-08-01', exercises: [{ exerciseId: 'pullup', name: 'Подтягивания', sets: [{ weight: 0, reps: 10, done: true }] }] },
      { date: '2026-08-08', exercises: [{ exerciseId: 'pullup', name: 'Подтягивания', sets: [{ weight: 0, reps: 11, done: true }] }] },
    ];
    expect(liftTrends(list).map((t) => t.exerciseId)).toEqual(['bench', 'squat']);
    expect(liftTrends(list, 1)).toHaveLength(1);
  });
});
