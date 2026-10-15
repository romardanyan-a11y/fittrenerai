import { describe, it, expect } from 'vitest';
import { balanceWeeklyVolume, heavyDayMap, repRange, rpeFor, weeklyMuscleSets, emphasisMuscles, muscleTarget, programBias, niceRange, describeDays, restSecondsFor, pickIsolationFor, type MuscleInfo } from './prescription.js';
import { expandProgram, completeBaselines, buildMicrocycle, exercisesForMinutes, type MicroDay, type LoadModel } from './strength.js';

const M: Record<string, MuscleInfo> = {
  squat: { primary: ['quads', 'glutes'], secondary: ['hamstrings'] },
  bench: { primary: ['chest'], secondary: ['triceps', 'front_delts'] },
  row: { primary: ['lats'], secondary: ['biceps', 'rear_delts'] },
  rdl: { primary: ['hamstrings', 'glutes'], secondary: ['lower_back'] },
  raise: { primary: ['side_delts'], secondary: [] },
  curl: { primary: ['biceps'], secondary: [] },
  press: { primary: ['triceps'], secondary: [] },
  fly: { primary: ['chest'], secondary: [] },
  plank: { primary: ['abs'], secondary: [] },
};
const musclesOf = (id: string) => M[id] ?? null;

describe('дозировка без «массы / силы»', () => {
  it('повторы задаёт роль и опыт', () => {
    expect(repRange('heavy', 'intermediate')).toEqual([4, 6]);
    expect(repRange('heavy', 'beginner')).toEqual([6, 8]); // новичку тяжёлое — умеренно
    expect(repRange('light', 'intermediate')).toEqual([10, 15]);
  });
  it('изоляция ближе к отказу, тяжёлая база — с запасом, разгрузка — RPE 6', () => {
    expect(rpeFor('accessory', 'light', 8.5, false)).toBe(9);
    expect(rpeFor('main', 'heavy', 9, false, 'intermediate')).toBe(8.5);
    expect(rpeFor('main', 'volume', 8, true)).toBe(6);
    expect(rpeFor('core', 'core', 8, false)).toBeNull();
  });
  it('волна: одно движение дважды в неделю — тяжело, потом объёмно; во втором блоке наоборот', () => {
    const days = [
      { exercises: [{ exerciseId: 'squat', role: 'main' }, { exerciseId: 'bench', role: 'main' }] },
      { exercises: [{ exerciseId: 'squat', role: 'main' }, { exerciseId: 'row', role: 'main' }] },
    ];
    const b0 = heavyDayMap(days, 0);
    expect([b0.get('0:0'), b0.get('1:0')]).toEqual([true, false]);
    expect(b0.get('0:1')).toBe(false); // во дне не две тяжёлых базы подряд
    const b1 = heavyDayMap(days, 1);
    expect([b1.get('0:0'), b1.get('1:0')]).toEqual([false, true]);
  });
  it('акценты мастера → мышцы', () => {
    expect(emphasisMuscles(['Ягодицы'])).toEqual(['glutes']);
    expect(emphasisMuscles(['Руки'])).toEqual(['biceps', 'triceps']);
  });
});

describe('недельный объём по мышцам', () => {
  const day = (ex: Array<[string, 'main' | 'secondary' | 'accessory' | 'core', number]>) => ({
    title: 'd', focus: [], exercises: ex.map(([exerciseId, role, sets]) => ({ exerciseId, role, sets, reps: 8 })),
  });
  const week: MicroDay[] = [
    day([['squat', 'main', 3], ['bench', 'main', 3], ['row', 'secondary', 3], ['raise', 'accessory', 2], ['curl', 'accessory', 2], ['plank', 'core', 2]]),
    day([['rdl', 'main', 3], ['bench', 'main', 3], ['row', 'secondary', 3], ['fly', 'accessory', 2], ['press', 'accessory', 2], ['plank', 'core', 2]]),
  ];

  it('основная мышца — целый подход, вспомогательная — половина, кор не считается', () => {
    const v = weeklyMuscleSets(week, musclesOf);
    expect(v.get('chest')).toBe(3 + 3 + 2);
    expect(v.get('back')).toBe(6); // широчайшие считаются спиной
    expect(v.get('triceps')).toBe(1.5 + 1.5 + 2);
    expect(v.has('abs')).toBe(false);
  });

  it('добирает недобор до нормы за счёт изоляции, не ломая раскладку', () => {
    const before = weeklyMuscleSets(week, musclesOf);
    const { days } = balanceWeeklyVolume(week, { level: 'intermediate', minutes: 75, musclesOf });
    const after = weeklyMuscleSets(days, musclesOf);
    expect(before.get('chest')).toBeLessThan(10);
    expect(after.get('chest')).toBeGreaterThanOrEqual(10);
    expect(after.get('side_delts')!).toBeGreaterThan(before.get('side_delts')!);
    expect(days.flatMap((d) => d.exercises.map((e) => e.exerciseId))).toEqual(week.flatMap((d) => d.exercises.map((e) => e.exerciseId)));
    expect(days.every((d) => d.exercises.every((e) => e.sets <= 5))).toBe(true);
    expect(week[0]!.exercises[3]!.sets).toBe(2); // исходник не мутирован
  });

  it('с акцентом на грудь груди достаётся больше', () => {
    const plain = weeklyMuscleSets(balanceWeeklyVolume(week, { minutes: 90, musclesOf }).days, musclesOf).get('chest')!;
    const focus = weeklyMuscleSets(balanceWeeklyVolume(week, { minutes: 90, musclesOf, emphasis: ['chest'] }).days, musclesOf).get('chest')!;
    expect(focus).toBeGreaterThan(plain);
  });

  it('честно говорит, чего не хватает', () => {
    const noLegs: MicroDay[] = [day([['bench', 'main', 3], ['row', 'main', 3]]), day([['bench', 'main', 3], ['row', 'main', 3]])];
    const { notes } = balanceWeeklyVolume(noLegs, { minutes: 60, musclesOf });
    expect(notes.join(' ')).toMatch(/квадрицепс/);
  });
});

describe('развёртка: разминка и диапазоны', () => {
  const bench: LoadModel = { lift: 'bench', ratio: 1, perHand: false, step: 2.5 };
  const models = new Map<string, LoadModel | null>([['bench', bench], ['fly', { ...bench, ratio: 0.16, perHand: true, step: 2 }]]);
  const baselines = completeBaselines({ bench: { kg: 100, source: 'coach' } });
  it('перед первой базой дня — разминка, у изоляции — 10–15 и отдых 75 с', () => {
    const micro: MicroDay[] = [{ title: 'Жим', focus: [], exercises: [
      { exerciseId: 'bench', role: 'main', sets: 3, reps: 5 },
      { exerciseId: 'fly', role: 'accessory', sets: 3, reps: 12 },
    ] }];
    const [w1] = expandProgram({ micro, weeks: 4, baselines, models });
    const [main, fly] = w1!.days[0]!.exercises;
    expect(main!.note).toMatch(/Разминка/);
    expect(fly).toMatchObject({ repsMin: 10, repsMax: 15, restSeconds: 75 });
    expect(fly!.note).toBeUndefined();
  });
});

describe('безопасность базы', () => {
  const baselines = completeBaselines({ bench: { kg: 100, source: 'coach' } });
  const deadlift: LoadModel = { lift: 'deadlift', ratio: 1, perHand: false, step: 2.5 };
  const rdl: LoadModel = { lift: 'deadlift', ratio: 0.75, perHand: false, step: 2.5 };
  const models = new Map<string, LoadModel | null>([['dl', deadlift], ['rdl', rdl]]);
  const micro: MicroDay[] = [
    { title: 'А', focus: [], exercises: [{ exerciseId: 'rdl', role: 'main', sets: 3, reps: 5 }] },
    { title: 'Б', focus: [], exercises: [{ exerciseId: 'dl', role: 'main', sets: 3, reps: 5 }] },
  ];
  it('румынская в тяжёлый день — 6–8, а не 4–6; становая в объёмный — не больше 8', () => {
    const [w1] = expandProgram({ micro, weeks: 4, baselines, models });
    expect(w1!.days[0]!.exercises[0]).toMatchObject({ repsMin: 6, repsMax: 8 }); // день 0 — тяжёлый
    expect(w1!.days[1]!.exercises[0]!.repsMax).toBeLessThanOrEqual(8); // день 1 — объёмный
  });
  it('подсказка модели не теряет напоминание о разминке', () => {
    const [w1] = expandProgram({ micro: [{ title: 'А', focus: [], exercises: [{ exerciseId: 'dl', role: 'main', sets: 3, reps: 5, note: 'Спина прямая' }] }], weeks: 4, baselines, models });
    expect(w1!.days[0]!.exercises[0]!.note).toBe('Сначала 2–3 разминочных подхода. Спина прямая');
  });
});

describe('акцент тренера: фокус и поддержка', () => {
  const day = (ex: Array<[string, 'main' | 'secondary' | 'accessory' | 'core', number]>) => ({
    title: 'd', focus: [], exercises: ex.map(([exerciseId, role, sets]) => ({ exerciseId, role, sets, reps: 8 })),
  });
  const MG: Record<string, MuscleInfo> = {
    ...M,
    thrust: { primary: ['glutes'], secondary: ['hamstrings'] },
    abduct: { primary: ['abductors'], secondary: [] },
    curlLeg: { primary: ['hamstrings'], secondary: [] },
  };
  const mo = (id: string) => MG[id] ?? null;
  const week: MicroDay[] = [
    day([['thrust', 'main', 3], ['rdl', 'secondary', 3], ['abduct', 'accessory', 2], ['curlLeg', 'accessory', 2], ['raise', 'accessory', 2]]),
    day([['bench', 'secondary', 3], ['row', 'secondary', 3], ['raise', 'accessory', 2], ['curl', 'accessory', 2]]),
    day([['squat', 'main', 3], ['thrust', 'secondary', 3], ['abduct', 'accessory', 2], ['plank', 'core', 2]]),
  ];

  it('ягодицам — объём фокуса, махам и рукам — без добора', () => {
    const { days } = balanceWeeklyVolume(week, { level: 'beginner', minutes: 75, musclesOf: mo, emphasis: ['glutes'] });
    const v = weeklyMuscleSets(days, mo);
    expect(v.get('glutes')!).toBeGreaterThanOrEqual(10); // FOCUS_SETS.beginner.major[0]
    const raises = days.flatMap((d) => d.exercises).filter((e) => e.exerciseId === 'raise').map((e) => e.sets);
    expect(raises).toEqual([2, 2]); // раньше махи добирались до нормы «крупной» мышцы
    expect(days.every((d) => d.exercises.every((e) => e.sets <= 4))).toBe(true);
  });

  it('отведение бедра — это работа ягодиц', () => {
    expect(weeklyMuscleSets([day([['abduct', 'accessory', 3]])], mo).get('glutes')).toBe(3);
  });

  it('нормы: фокус выше обычной, вне фокуса — поддержка, мелким — без минимума', () => {
    const focus = new Set(['glutes']);
    expect(muscleTarget('glutes', 'intermediate', focus)).toEqual([14, 20]);
    expect(muscleTarget('chest', 'intermediate', focus)).toEqual([4, 10]);
    expect(muscleTarget('side_delts', 'intermediate', focus)[0]).toBe(0);
    expect(muscleTarget('chest', 'intermediate', new Set())).toEqual([10, 16]);
  });

  it('уклон программы по акценту', () => {
    expect(programBias(emphasisMuscles(['Ноги', 'Ягодицы']))).toBe('lower');
    expect(programBias(emphasisMuscles(['Грудь', 'Спина']))).toBe('upper');
    expect(programBias(emphasisMuscles(['Ягодицы', 'Плечи']))).toBe('balanced');
    expect(programBias([])).toBe('balanced');
  });
});

describe('стандартные диапазоны повторов', () => {
  it('после сдвига блока — ближайший «тренерский» диапазон', () => {
    expect(niceRange(12, 17, 'up')).toEqual([12, 15]);
    expect(niceRange(12, 22, 'up')).toEqual([15, 20]);
    expect(niceRange(5, 9, 'down')).toEqual([5, 8]);
    expect(niceRange(6, 10)).toEqual([6, 10]);
    expect(niceRange(8, 12)).toEqual([8, 12]);
  });
});

describe('название дня — по тому, что в нём', () => {
  const MG: Record<string, MuscleInfo> = {
    ...M,
    thrust: { primary: ['glutes'], secondary: ['hamstrings'] },
    curlLeg: { primary: ['hamstrings'], secondary: [] },
    pulldown: { primary: ['lats'], secondary: ['biceps'] },
    abduct: { primary: ['abductors'], secondary: [] },
  };
  const mo = (id: string) => MG[id] ?? null;
  const ex = (exerciseId: string, sets = 3, role = 'secondary') => ({ exerciseId, sets, role });
  it('ягодичный день, верх, всё тело; одинаковые — с буквой', () => {
    const d = describeDays([
      { exercises: [ex('thrust', 4), ex('rdl'), ex('curlLeg', 2), ex('abduct', 2, 'accessory')] },
      { exercises: [ex('pulldown'), ex('bench'), ex('row')] },
      { exercises: [ex('thrust'), ex('bench'), ex('pulldown')] },
      { exercises: [ex('pulldown', 4), ex('bench'), ex('row')] },
    ], mo);
    expect(d[0]!.title).toBe('Ягодицы и задняя поверхность бедра');
    expect(d[0]!.focus[0]).toBe('ягодицы');
    expect(d[1]!.title).toBe('Верх: спина и грудь (А)');
    expect(d[3]!.title).toBe('Верх: спина и грудь (Б)');
    expect(d[2]!.title).toMatch(/^Всё тело: акцент на /);
  });
});

describe('проверка генератора 15.10.2026 (docs/PROGRAM_SCIENCE.md)', () => {
  it('отдых: штанга — по зоне, гантели — до 2 минут, короткая тренировка — короче', () => {
    expect(restSecondsFor('heavy', { barbell: true })).toBe(180);
    expect(restSecondsFor('heavy', { barbell: false })).toBe(120);
    expect(restSecondsFor('volume', { barbell: false })).toBe(120);
    expect(restSecondsFor('light', { barbell: false })).toBe(75);
    expect(restSecondsFor('heavy', { barbell: true, minutes: 45 })).toBe(150);
    expect(restSecondsFor('light', { barbell: true, minutes: 30 })).toBe(60);
  });

  it('в 45 минут — четыре упражнения, в 60 — пять', () => {
    expect(exercisesForMinutes(45)).toBe(4);
    expect(exercisesForMinutes(60)).toBe(5);
    expect(exercisesForMinutes(30)).toBe(3);
  });

  it('мышце не хватает подходов — добавляется изоляция, а не пояснение', () => {
    const info: Record<string, MuscleInfo> = {
      bp: { primary: ['chest'], secondary: ['triceps'] },
      row: { primary: ['lats'], secondary: ['biceps'] },
      fly: { primary: ['chest'], secondary: [] },
    };
    const days = [0, 1].map(() => ({ title: 'Верх', exercises: [
      { exerciseId: 'bp', role: 'main', sets: 4, reps: 6 },
      { exerciseId: 'row', role: 'main', sets: 4, reps: 8 },
    ] }));
    const cands = [{ id: 'fly', primaryMuscles: ['chest'], secondaryMuscles: [], movementType: 'isolation' }];
    const { days: out } = balanceWeeklyVolume(days, {
      level: 'intermediate', minutes: 75, musclesOf: (id) => info[id] ?? null,
      addFor: (m, inDay) => pickIsolationFor(cands, m, inDay), maxExercises: 6,
    });
    const chest = weeklyMuscleSets(out, (id) => info[id] ?? null).get('chest') ?? 0;
    expect(out.some((d) => d.exercises.some((e) => e.exerciseId === 'fly'))).toBe(true);
    expect(chest).toBeGreaterThanOrEqual(10);
  });

  it('«Низ Б: становая» без становой называется просто «Низ Б»', () => {
    const days = buildMicrocycle({ daysPerWeek: 4, minutes: 60, available: (id) => id !== 'ex_deadlift' && id !== 'ex_squat' });
    expect(days.map((d) => d.title)).toContain('Низ Б');
    expect(days.map((d) => d.title)).toContain('Низ А');
    const all = buildMicrocycle({ daysPerWeek: 4, minutes: 60, available: () => true });
    expect(all.map((d) => d.title)).toContain('Низ Б: становая');
  });
});

