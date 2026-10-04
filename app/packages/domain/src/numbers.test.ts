import { describe, it, expect } from 'vitest';
import { buildProgram } from './program-engine.js';
import { monthRecap, type MomentumWorkout } from './momentum.js';
import { LEVEL_TIERS } from './gamification.js';
import { STRENGTH_LEVELS } from './strength.js';

/* «Числа сходятся» (разбор Impeccable 04.10: «числа спорят»). */
describe('числа не спорят друг с другом', () => {
  it('разгрузка в программе по шаблону — правда разгрузка: подходов на 40 % меньше, веса легче', () => {
    const tpl = { key: 't', title: 'Т', days: [{ title: 'День', focus: ['грудь'], exercises: [{ id: 'ex_bench_press', scheme: 'hyper' as const }, { id: 'ex_squat', scheme: 'strength' as const }] }] };
    const plan = buildProgram(tpl, { level: 'intermediate', sex: 'male' }, { ex_bench_press: 60, ex_squat: 90 });
    const sets = plan.weeks.map((w) => w.days[0]!.exercises.reduce((n, e) => n + e.sets, 0));
    expect(sets).toEqual([9, 9, 9, 5]); // 4 + 5 подходов; в разгрузку 2 + 3
    const bench = plan.weeks.map((w) => w.days[0]!.exercises[0]!.weightKg!);
    expect(bench[3]).toBeLessThan(bench[2]!);
  });

  it('итоги месяца не празднуют рост в полтора раза и больше — это несопоставимые цифры', () => {
    const w = (date: string, weight: number, reps = 8): MomentumWorkout => ({
      date, exercises: [{ exerciseId: 'db', name: 'Жим гантелей', sets: [{ weight, reps, done: true }] }],
    });
    const r = monthRecap([w('2026-09-10', 42.5), w('2026-08-10', 21.5, 10), w('2026-09-12', 60, 8), w('2026-08-12', 55, 8)].map((x, i) => (
      i >= 2 ? { ...x, exercises: [{ ...x.exercises[0]!, exerciseId: 'bench', name: 'Жим лёжа' }] } : x
    )), '2026-10-03')!;
    expect(r.gains.map((g) => g.name)).toEqual(['Жим лёжа']);
  });

  it('слова опыта из анкеты («новичок», «опытный», «продвинутый») не стоят ни в уровнях наград, ни в уровнях силы', () => {
    const titles = LEVEL_TIERS.map((t) => t.title.toLowerCase());
    for (const word of ['новичок', 'опытный', 'продвинутый']) {
      expect(titles).not.toContain(word);
      expect(STRENGTH_LEVELS as readonly string[]).not.toContain(word);
    }
  });
});
