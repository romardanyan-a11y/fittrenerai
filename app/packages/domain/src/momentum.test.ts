import { describe, it, expect } from 'vitest';
import { computeMomentum, activePause, type MomentumWorkout } from './momentum.js';

const w = (date: string, weight = 0, reps = 0, id = 'bench'): MomentumWorkout => ({
  date,
  exercises: weight ? [{ exerciseId: id, name: 'Жим лёжа', sets: [{ weight, reps, done: true }] }] : [],
});

describe('импульс: неделя, серия, прогресс', () => {
  // 2026-09-30 — среда
  it('неделя с понедельника: сколько сделано из цели и по каким дням', () => {
    const m = computeMomentum([w('2026-09-28'), w('2026-09-30'), w('2026-09-27')], '2026-09-30', 3);
    expect(m.week.start).toBe('2026-09-28');
    expect(m.week.days).toEqual([1, 0, 1, 0, 0, 0, 0]);
    expect(m.week.done).toBe(2);
    expect(m.week.goal).toBe(3);
  });

  it('серия неделями; пустая текущая неделя не рвёт серию, но о ней предупреждаем', () => {
    const m = computeMomentum([w('2026-09-24'), w('2026-09-16'), w('2026-09-08')], '2026-09-30', 3);
    expect(m.streakWeeks).toBe(3);
    expect(m.streakAtRisk).toBe(true);
    const gap = computeMomentum([w('2026-09-24'), w('2026-09-08')], '2026-09-30', 3);
    expect(gap.streakWeeks).toBe(1);
  });

  it('прогресс — лучший подход за месяц против прошлого месяца, шум отсекаем', () => {
    const m = computeMomentum([
      w('2026-08-20', 60, 8), w('2026-09-25', 65, 8),
      w('2026-08-20', 100, 5, 'squat'), w('2026-09-25', 102.5, 4, 'squat'), // по силе на месте
    ], '2026-09-30', 3);
    expect(m.progress).toHaveLength(1);
    expect(m.progress[0]).toMatchObject({ exerciseId: 'bench', before: { weight: 60, reps: 8 }, after: { weight: 65, reps: 8 } });
    expect(m.progress[0]!.gainKg).toBeGreaterThanOrEqual(5);
  });

  it('без тренировок — ничего не ломается', () => {
    const m = computeMomentum([], '2026-09-30', 3);
    expect(m).toMatchObject({ streakWeeks: 0, streakAtRisk: false, daysSinceLast: null, progress: [] });
  });

  it('календарь постоянства: дни с тренировками за полгода, по порядку, без будущего', () => {
    const m = computeMomentum([w('2026-09-28'), w('2026-09-28'), w('2026-03-02'), w('2026-03-29'), w('2026-10-05')], '2026-09-30', 3);
    // 26 недель от понедельника 28.09 назад — с 06.04; март — за окном, 05.10 — ещё не наступило
    expect(m.history).toEqual([{ date: '2026-09-28', count: 2 }]);
    const m2 = computeMomentum([w('2026-04-06'), w('2026-04-05'), w('2026-09-30')], '2026-09-30', 3);
    expect(m2.history.map((d) => d.date)).toEqual(['2026-04-06', '2026-09-30']);
  });

  it('итоги прошлого месяца — только в первую неделю нового', () => {
    const list = [w('2026-09-03', 60, 8), w('2026-09-20', 65, 8), w('2026-08-10', 60, 6), w('2026-10-01', 70, 5)];
    const m = computeMomentum(list, '2026-10-01', 3);
    expect(m.month).toMatchObject({ month: '2026-09', workouts: 2, prevWorkouts: 1, tonnageKg: 60 * 8 + 65 * 8, prevTonnageKg: 360 });
    // жим: август 60×6 ≈ 72, сентябрь 65×8 ≈ 82,3 — прирост ~10 кг
    expect(m.month?.gains[0]?.name).toBe('Жим лёжа');
    expect(m.month!.gains[0]!.gainKg).toBeGreaterThanOrEqual(9);
    expect(computeMomentum(list, '2026-10-08', 3).month).toBeNull();
    // в прошлом месяце тренировок не было — итогов нет
    expect(computeMomentum([w('2026-08-10', 60, 6)], '2026-10-02', 3).month).toBeNull();
  });

  it('итоги месяца: даты тренировок для сетки — уникальные, по порядку, только того месяца', () => {
    // две тренировки в один день — один день в сетке; октябрь и август в сетку сентября не идут
    const list = [w('2026-09-20', 65, 8), w('2026-09-03', 60, 8), w('2026-09-20', 50, 8), w('2026-08-31', 60, 6), w('2026-10-01', 70, 5)];
    const m = computeMomentum(list, '2026-10-02', 3);
    expect(m.month?.days).toEqual(['2026-09-03', '2026-09-20']);
    expect(m.month?.workouts).toBe(3);
  });

  it('пауза (болел, отпуск) не рвёт серию и не считается риском', () => {
    // тренировки в неделях 07.09, 14.09; 21.09 и 28.09 — пусто (болел); сегодня 30.09
    const list = [w('2026-09-08'), w('2026-09-15')];
    expect(computeMomentum(list, '2026-09-30', 3).streakWeeks).toBe(0);
    const sick = [{ from: '2026-09-21', until: '2026-10-02', reason: 'sick' as const }];
    const m = computeMomentum(list, '2026-09-30', 3, undefined, sick);
    expect(m.streakWeeks).toBe(2);
    expect(m.streakAtRisk).toBe(false);
    expect(activePause(sick, '2026-09-30')?.reason).toBe('sick');
    expect(activePause(sick, '2026-10-03')).toBeNull();
  });
});
