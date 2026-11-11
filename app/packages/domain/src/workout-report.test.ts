import { describe, expect, it } from 'vitest';
import { isDeloadWeek, reportPlannedSets, reportSetsLine, workoutReportExtras } from './workout-report.js';

const set = (weight: number, reps: number, extra: Partial<{ rpe: number | null; done: boolean; warmup: boolean; plannedReps: number | null }> = {}) => ({
  weight, reps, rpe: null, done: true, ...extra,
});

describe('workoutReportExtras', () => {
  it('разминка не даёт столбика в отпечатке', () => {
    const { print } = workoutReportExtras([
      { name: 'Жим', sets: [set(20, 8, { warmup: true }), set(40, 5, { warmup: true }), set(60, 8), set(60, 8)] },
    ]);
    expect(print.bars).toHaveLength(2);
    expect(print.bars.every((b) => b.h === 1)).toBe(true);
  });

  it('рекорд приходит флагом упражнения: самый сильный подход', () => {
    const { print } = workoutReportExtras([
      { name: 'Жим', record: true, sets: [set(60, 8), set(62.5, 8), set(60, 6)] },
      { name: 'Тяга', sets: [set(50, 10)] },
    ]);
    expect(print.bars.map((b) => b.record)).toEqual([false, true, false, false]);
    expect(print.bars.map((b) => b.exercise)).toEqual([0, 0, 0, 1]);
  });

  it('на следующий раз: все подходы с верхом повторов и запасом — прибавка шагом снаряда', () => {
    const { nextLoads } = workoutReportExtras([
      { name: 'Жим', equipment: ['barbell'], targetReps: 8, targetRepsMin: 6, targetRpe: 8, sets: [set(60, 8, { rpe: 8 }), set(60, 8, { rpe: 8 })] },
    ]);
    expect(nextLoads).toEqual([expect.objectContaining({ exercise: 'Жим', weight: 62.5, reps: 6, kind: 'up' })]);
  });

  it('разминка не считается рабочим подходом и в «на следующий раз»', () => {
    const { nextLoads } = workoutReportExtras([
      { name: 'Жим', equipment: ['barbell'], targetReps: 8, targetRpe: 8, sets: [set(40, 5, { warmup: true, rpe: 10 }), set(60, 8, { rpe: 8 })] },
    ]);
    expect(nextLoads[0]).toEqual(expect.objectContaining({ weight: 62.5, kind: 'up' }));
  });

  it('плана нет: цель — лучший результат по повторам из сделанного или план подхода', () => {
    const noPlan = workoutReportExtras([{ name: 'Тяга', equipment: ['barbell'], sets: [set(50, 10), set(50, 8)] }]);
    expect(noPlan.nextLoads[0]).toEqual(expect.objectContaining({ weight: 50, reps: 10, kind: 'same' }));
    const planned = workoutReportExtras([{ name: 'Тяга', equipment: ['barbell'], sets: [set(50, 6, { plannedReps: 10 }), set(50, 6, { plannedReps: 10 })] }]);
    expect(planned.nextLoads[0]).toEqual(expect.objectContaining({ weight: 47.5, kind: 'down' }));
  });

  it('упражнение на время и без веса в «на следующий раз» не попадают, старые данные без полей не падают', () => {
    const { print, nextLoads } = workoutReportExtras([
      { name: 'Планка', timed: true, sets: [set(10, 60)] },
      { name: 'Подтягивания', sets: [set(0, 8)] },
      { name: 'Пустое', sets: [] },
    ]);
    expect(nextLoads).toEqual([]);
    expect(print.bars).toHaveLength(2);
  });
});

describe('workoutReportExtras: как в проде', () => {
  it('план подхода 10, диапазон дня 8–12, сделано по 8 — тот же вес и добрать до 12', () => {
    const sets = [set(60, 8, { rpe: 8, plannedReps: 10 }), set(60, 8, { rpe: 8, plannedReps: 10 }), set(60, 8, { rpe: 8, plannedReps: 10 })];
    const { nextLoads } = workoutReportExtras([{ name: 'Жим', equipment: ['barbell'], targetReps: 12, targetRepsMin: 8, targetRpe: 7, sets }]);
    expect(nextLoads[0]).toEqual(expect.objectContaining({ weight: 60, reps: 12, kind: 'same' }));
    expect(nextLoads[0]!.why).toMatch(/до 12/);
  });

  it('разгрузочная неделя: отпечаток есть, совета на следующий раз нет', () => {
    const exercises = [{ name: 'Жим', equipment: ['barbell'], targetReps: 8, targetRpe: 7, sets: [set(50, 8, { rpe: 8 }), set(50, 8, { rpe: 8 })] }];
    const plain = workoutReportExtras(exercises);
    expect(plain.nextLoads).toHaveLength(1);
    const deload = workoutReportExtras(exercises, { deload: true });
    expect(deload.nextLoads).toEqual([]);
    expect(deload.print.bars).toHaveLength(2);
  });
});

describe('isDeloadWeek', () => {
  it('неделя с пометкой разгрузки — да, обычная и не из программы — нет', () => {
    const weeks = [{ week: 1, phase: 'build' }, { week: 2, phase: 'deload' }];
    expect(isDeloadWeek(weeks, 2)).toBe(true);
    expect(isDeloadWeek(weeks, 1)).toBe(false);
    expect(isDeloadWeek(weeks, null)).toBe(false);
    expect(isDeloadWeek([], 1)).toBe(false);
  });

  it('старая программа без пометок: четвёртая из четырёх — лёгкая, как и на экране', () => {
    const old = [{ week: 1 }, { week: 2 }, { week: 3 }, { week: 4 }];
    expect(isDeloadWeek(old, 4)).toBe(true);
    expect(isDeloadWeek(old, 3)).toBe(false);
    expect(isDeloadWeek([{ week: 1 }, { week: 2 }, { week: 3 }, { week: 4 }, { week: 5 }], 4)).toBe(false);
  });
});

describe('workoutReportExtras: «Мало времени»', () => {
  it('у сжатого упражнения прибавки нет, у соседнего остаётся', () => {
    const { nextLoads } = workoutReportExtras([
      { name: 'Жим', equipment: ['barbell'], targetReps: 8, targetRpe: 8, cutSets: 2, sets: [set(60, 8), set(60, 8)] },
      { name: 'Тяга', equipment: ['barbell'], targetReps: 8, targetRpe: 8, sets: [set(50, 8), set(50, 8)] },
    ]);
    expect(nextLoads.find((l) => l.exercise === 'Жим')).toEqual(expect.objectContaining({ kind: 'same', weight: 60 }));
    expect(nextLoads.find((l) => l.exercise === 'Тяга')).toEqual(expect.objectContaining({ kind: 'up' }));
  });

  it('на разгрузке советов нет, как и раньше', () => {
    const { nextLoads } = workoutReportExtras([
      { name: 'Жим', targetReps: 8, cutSets: 2, sets: [set(60, 8)] },
    ], { deload: true });
    expect(nextLoads).toEqual([]);
  });
});

describe('reportSetsLine', () => {
  it('всё сделано по сжатому плану — говорим, из скольких было', () => {
    const line = reportSetsLine({ doneSets: 12, totalSets: 12, timeBox: { minutes: 30, plannedSets: 16 } });
    expect(line).toBe('12 из 16 подходов — тренировка сжата под 30 мин');
    expect(line).not.toMatch(/все по плану/);
  });

  it('сжатый план сделан не весь — оба числа', () => {
    expect(reportSetsLine({ doneSets: 10, totalSets: 12, timeBox: { minutes: 30, plannedSets: 16 } }))
      .toBe('10 из 12 подходов по сокращённому плану, полный — 16');
    expect(reportSetsLine({ doneSets: 3, totalSets: 12, timeBox: { minutes: 30, plannedSets: 16 } }))
      .toMatch(/^3 из 12 подходов по сокращённому плану, полный — 16\. Остальное — в следующий раз$/);
  });

  it('без сжатия — прежние строки', () => {
    expect(reportSetsLine({ doneSets: 12, totalSets: 12 })).toBe('12 подходов — все по плану');
    expect(reportSetsLine({ doneSets: 21, totalSets: 21, timeBox: null })).toBe('21 подход — все по плану');
    expect(reportSetsLine({ doneSets: 10, totalSets: 12 })).toBe('10 из 12 подходов');
    expect(reportSetsLine({ doneSets: 1, totalSets: 11 })).toBe('1 из 11 подходов — остальное в следующий раз');
  });

  it('кривое сжатие (полный план не больше сделанного, мусор) — как без него', () => {
    expect(reportSetsLine({ doneSets: 12, totalSets: 12, timeBox: { minutes: 30, plannedSets: 12 } })).toBe('12 подходов — все по плану');
    expect(reportSetsLine({ doneSets: 12, totalSets: 12, timeBox: { minutes: Number.NaN, plannedSets: 16 } })).toBe('12 подходов — все по плану');
    expect(reportPlannedSets({ doneSets: 5, totalSets: 12, timeBox: { minutes: 30, plannedSets: -1 } })).toBe(12);
    expect(reportPlannedSets({ doneSets: 5, totalSets: 12, timeBox: { minutes: 30, plannedSets: 16 } })).toBe(16);
  });

  it('без восклицаний', () => {
    for (const r of [
      { doneSets: 12, totalSets: 12, timeBox: { minutes: 30, plannedSets: 16 } },
      { doneSets: 2, totalSets: 12, timeBox: { minutes: 30, plannedSets: 16 } },
      { doneSets: 12, totalSets: 12 },
    ]) expect(reportSetsLine(r)).not.toMatch(/!/);
  });
});
