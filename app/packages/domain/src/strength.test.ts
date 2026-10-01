import { describe, it, expect } from 'vitest';
import {
  parseStrengthFromText, completeBaselines, mergeBaselines, baselinesFromText, loadModelFor,
  percentOf1RM, workingWeight, periodize, expandProgram, buildMicrocycle, splitFor, TEMPLATE_EXERCISE_IDS, splitsFor, splitFrequency, deloadEvery, e1rmFromSet, strengthLevel, usableForBaseline,
  type LoadModel, type MicroDay,
} from './strength.js';

const kgOf = (text: string) => Object.fromEntries(parseStrengthFromText(text).map((p) => [p.lift, p.kg]));

describe('силовые из текста пожеланий', () => {
  it('«клиент жмёт 200 кг» — это жим лёжа 200', () => {
    expect(kgOf('клиент жмет 200кг')).toEqual({ bench: 200 });
    expect(kgOf('Клиент жмёт 200 кг, хочет сушиться')).toEqual({ bench: 200 });
  });

  it('несколько движений в одной фразе, повторы пересчитываются в 1ПМ', () => {
    const r = kgOf('Жим лёжа 120 на 5, присед 150, становая 180х3');
    expect(r.bench).toBe(140);
    expect(r.squat).toBe(150);
    expect(r.deadlift).toBe(198);
  });

  it('жим стоя и армейский — отдельное движение, а не жим лёжа', () => {
    expect(kgOf('армейский жим 60 кг на 8 раз')).toEqual({ ohp: 76 });
    expect(kgOf('жим стоя 50 на 10')).toEqual({ ohp: 66.5 });
  });

  it('жим ногами, гантелей и на наклонной не подменяют жим лёжа', () => {
    expect(kgOf('жим ногами 200')).toEqual({});
    expect(kgOf('жим гантелей 30')).toEqual({});
    expect(kgOf('жим на наклонной 90')).toEqual({});
  });

  it('«3 по 10 с 80» — 80 кг на 10 повторов, а не 1ПМ 80', () => {
    expect(kgOf('в жиме 3 по 10 с 80')).toEqual({ bench: 106.5 });
  });

  it('«на раз», фунты, английские названия', () => {
    expect(kgOf('тянет 250 на раз')).toEqual({ deadlift: 250 });
    expect(kgOf('жмет 225 lbs')).toEqual({ bench: 102 });
    expect(kgOf('bench 100kg x 5')).toEqual({ bench: 116.5 });
  });

  it('вес тела и случайные цифры не принимаются за силовые', () => {
    expect(kgOf('весит 95 кг, колено болит, 3 раза в неделю')).toEqual({});
    expect(kgOf('присед 5000')).toEqual({});
  });

  it('«жмёт ногами/в тренажёре» — не жим лёжа', () => {
    expect(kgOf('жмёт ногами 200')).toEqual({});
    expect(kgOf('жмет в тренажере 150')).toEqual({});
    expect(kgOf('жмёт гантели 40')).toEqual({});
  });

  it('повторы, подходы и даты не принимаются за килограммы', () => {
    expect(kgOf('жмёт 20 раз')).toEqual({});
    expect(kgOf('присед 50 раз, потом 3 подхода')).toEqual({});
    expect(kgOf('жим 20.09 сделал 100')).toEqual({ bench: 100 });
    expect(kgOf('жим 20.09.2026 — 120 кг')).toEqual({ bench: 120 });
    expect(kgOf('жим 102,5 на 3')).toEqual({ bench: 113 });
  });

  it('слово должно начинаться с названия: «подтянул» — не становая', () => {
    expect(kgOf('подтянул 25 раз')).toEqual({});
    expect(kgOf('подтягивается 25 раз, тянет 180')).toEqual({ deadlift: 180 });
  });

  it('движение упомянуто дважды — берётся большее', () => {
    expect(kgOf('раньше жал 150, сейчас жмет 180')).toEqual({ bench: 180 });
  });

  it('1ПМ по подходу: на раз — сам вес, иначе Эпли', () => {
    expect(e1rmFromSet(100, 1)).toBe(100);
    expect(e1rmFromSet(100, 5)).toBeCloseTo(116.67, 1);
  });
});

describe('недостающие движения', () => {
  it('из одного известного жима выводятся остальные четыре', () => {
    const b = completeBaselines({ bench: { kg: 200, source: 'note' } }, { sex: 'male' });
    expect(b.bench).toEqual({ kg: 200, source: 'note' });
    expect(b.squat.source).toBe('derived');
    expect(b.squat.kg).toBe(260);
    expect(b.deadlift.kg).toBe(310);
    expect(b.ohp.kg).toBeGreaterThan(110);
  });

  it('без цифр — оценка по анкете: новичок-девушка слабее опытного мужчины', () => {
    const girl = completeBaselines({}, { sex: 'female', bodyWeightKg: 55, level: 'beginner' });
    const man = completeBaselines({}, { sex: 'male', bodyWeightKg: 90, level: 'advanced' });
    expect(girl.bench.source).toBe('estimate');
    expect(girl.bench.kg).toBeLessThan(30);
    expect(man.bench.kg).toBeGreaterThan(100);
  });

  it('старший источник перекрывает младший, опечатки отбрасываются', () => {
    const merged = mergeBaselines(
      { bench: { kg: 100, source: 'history' }, squat: { kg: 140, source: 'history' } },
      baselinesFromText('жмет 120'),
      { squat: { kg: 9999, source: 'coach' } },
    );
    expect(merged.bench).toEqual({ kg: 120, source: 'note' });
    expect(merged.squat).toEqual({ kg: 140, source: 'history' });
  });
});

/* Ядро каталога: название и оборудование как в @fit/shared, рядом — старый табличный вес. */
const CORE: [string, string, string[], number][] = [
  ['ex_bench_press', 'Bench Press', ['barbell', 'bench'], 60],
  ['ex_db_bench', 'Dumbbell Bench Press', ['dumbbells', 'bench'], 24],
  ['ex_incline_press', 'Incline Bench Press', ['barbell', 'bench'], 50],
  ['ex_cable_fly', 'Cable Crossover', ['cable'], 15],
  ['ex_db_fly', 'Dumbbell Fly', ['dumbbells', 'bench'], 14],
  ['ex_machine_press', 'Machine Chest Press', ['machine'], 50],
  ['ex_lat_pulldown', 'Lat Pulldown', ['cable', 'machine'], 55],
  ['ex_barbell_row', 'Barbell Row', ['barbell'], 60],
  ['ex_db_row', 'One-Arm Dumbbell Row', ['dumbbells', 'bench'], 28],
  ['ex_seated_row', 'Seated Cable Row', ['cable', 'machine'], 55],
  ['ex_tbar', 'T-Bar Row', ['barbell'], 45],
  ['ex_deadlift', 'Deadlift', ['barbell'], 100],
  ['ex_squat', 'Back Squat', ['barbell'], 90],
  ['ex_leg_press', 'Leg Press', ['machine'], 140],
  ['ex_lunge', 'Lunge', ['dumbbells', 'bodyweight'], 20],
  ['ex_bulgarian', 'Bulgarian Split Squat', ['dumbbells'], 18],
  ['ex_rdl', 'Romanian Deadlift', ['barbell'], 70],
  ['ex_leg_curl', 'Leg Curl', ['machine'], 40],
  ['ex_leg_ext', 'Leg Extension', ['machine'], 45],
  ['ex_hip_thrust', 'Hip Thrust', ['barbell', 'bench'], 80],
  ['ex_calf_raise', 'Calf Raise', ['machine'], 60],
  ['ex_db_shoulder_press', 'Seated Dumbbell Press', ['dumbbells', 'bench'], 20],
  ['ex_ohp', 'Overhead Press', ['barbell'], 40],
  ['ex_lat_raise', 'Lateral Raise', ['dumbbells'], 10],
  ['ex_rear_fly', 'Rear Delt Fly', ['dumbbells'], 9],
  ['ex_upright_row', 'Upright Row', ['barbell'], 30],
  ['ex_face_pull', 'Face Pull', ['cable'], 25],
  ['ex_barbell_curl', 'Barbell Curl', ['barbell'], 30],
  ['ex_db_curl', 'Dumbbell Curl', ['dumbbells'], 14],
  ['ex_hammer_curl', 'Hammer Curl', ['dumbbells'], 14],
  ['ex_tricep_pushdown', 'Tricep Pushdown', ['cable'], 25],
  ['ex_french_press', 'French Press', ['barbell'], 25],
  ['ex_pallof', 'Pallof Press', ['cable'], 15],
];
const BODYWEIGHT: [string, string, string[]][] = [
  ['ex_pushup', 'Push Up', ['bodyweight']],
  ['ex_pullup', 'Pull Up', ['pull_up_bar', 'bodyweight']],
  ['ex_dips', 'Dips', ['bodyweight', 'pull_up_bar']],
  ['ex_plank', 'Plank', ['bodyweight']],
  ['ex_hanging_leg_raise', 'Hanging Leg Raise', ['pull_up_bar']],
];

describe('привязка упражнений к базовым движениям', () => {
  it('у каждого упражнения ядра с весом есть модель, у упражнений со своим весом — нет', () => {
    for (const [id, nameEn, equipment] of CORE) expect(loadModelFor({ nameEn, equipment }), id).not.toBeNull();
    for (const [id, nameEn, equipment] of BODYWEIGHT) expect(loadModelFor({ nameEn, equipment }), id).toBeNull();
  });

  it('для «среднего» клиента веса близки к старой таблице (±45 %)', () => {
    // старая таблица откалибрована под ~80 кг, средний уровень, 4×10
    const b = completeBaselines({}, { sex: 'male', bodyWeightKg: 80, level: 'intermediate' });
    for (const [id, nameEn, equipment, base] of CORE) {
      const w = workingWeight(loadModelFor({ nameEn, equipment })!, b, 10, 8)!;
      expect(w / base, `${id}: ${w} против ${base}`).toBeGreaterThan(0.55);
      expect(w / base, `${id}: ${w} против ${base}`).toBeLessThan(1.45);
    }
  });

  it('названия внешней базы: гантели — на руку, штанга — от своего движения', () => {
    expect(loadModelFor({ nameEn: 'dumbbell incline bench press', equipment: ['dumbbells'] })).toMatchObject({ lift: 'bench', perHand: true, step: 2 });
    expect(loadModelFor({ nameEn: 'barbell front squat', equipment: ['barbell'] })).toMatchObject({ lift: 'squat', ratio: 0.8 });
    expect(loadModelFor({ nameEn: 'lever seated leg curl', equipment: ['machine'] })).toMatchObject({ lift: 'deadlift' });
    expect(loadModelFor({ nameEn: 'kettlebell swing', equipment: ['kettlebell'] })).toBeNull();
    expect(loadModelFor({ nameEn: 'band pull apart', equipment: ['resistance_band'] })).toBeNull();
    expect(loadModelFor({ nameEn: 'smith incline bench press', equipment: ['smith_machine'] })).toMatchObject({ lift: 'bench', ratio: 0.78 });
  });
});

describe('какие упражнения годятся для оценки 1ПМ по истории', () => {
  const ok = (nameEn: string, equipment: string[]) => usableForBaseline({ nameEn, equipment }, loadModelFor({ nameEn, equipment }));
  it('штанга и близкие варианты — да', () => {
    expect(ok('Bench Press', ['barbell', 'bench'])).toBe(true);
    expect(ok('Back Squat', ['barbell'])).toBe(true);
    expect(ok('barbell front squat', ['barbell'])).toBe(true);
    expect(ok('smith bench press', ['smith_machine'])).toBe(true);
  });
  it('носки, мост, тренажёры, гантели — нет', () => {
    expect(ok('lever standing calf raise', ['machine'])).toBe(false);
    expect(ok('barbell hip thrust', ['barbell'])).toBe(false);
    expect(ok('Machine Chest Press', ['machine'])).toBe(false);
    expect(ok('Lat Pulldown', ['cable', 'machine'])).toBe(false);
    expect(ok('Dumbbell Bench Press', ['dumbbells'])).toBe(false);
  });
});

describe('рабочий вес от 1ПМ', () => {
  it('доля от 1ПМ по повторам и RPE', () => {
    expect(percentOf1RM(1, 10)).toBe(1);
    expect(percentOf1RM(5, 8)).toBeCloseTo(0.81, 2);
    expect(percentOf1RM(10, 8)).toBeCloseTo(0.714, 2);
  });

  it('жмёт 200 — в жиме на 5 при RPE 8 ставим 162,5 кг, а не табличные 60', () => {
    const b = completeBaselines(baselinesFromText('клиент жмет 200кг'), { sex: 'male', bodyWeightKg: 110 });
    const bench = loadModelFor({ nameEn: 'Bench Press', equipment: ['barbell'] })!;
    expect(workingWeight(bench, b, 5, 8)).toBe(162.5);
    const dbBench = loadModelFor({ nameEn: 'Dumbbell Bench Press', equipment: ['dumbbells'] })!;
    expect(workingWeight(dbBench, b, 10, 8)).toBe(58); // на каждую руку, шаг гантелей 2 кг
  });
});

describe('периодизация на любой срок', () => {
  it('опытному — блоки по 4 недели: вход → набор → интенсив → разгрузка', () => {
    const w = periodize(8, 'advanced');
    expect(w.map((x) => x.phase)).toEqual(['intro', 'build', 'peak', 'deload', 'intro', 'build', 'peak', 'deload']);
    expect(w[4]!.growth).toBeGreaterThan(w[0]!.growth);
    expect(w[3]!.rpe).toBe(6);
    expect(w[2]!.label).toBe('Неделя 3 — интенсив');
  });

  it('чем меньше опыт, тем реже разгрузка: средний — раз в 5 недель, новичок — в 6', () => {
    expect(periodize(10, 'intermediate').map((x) => x.phase)).toEqual(
      ['intro', 'build', 'build', 'peak', 'deload', 'intro', 'build', 'build', 'peak', 'deload'],
    );
    expect(periodize(6, 'beginner').map((x) => x.phase)).toEqual(['intro', 'build', 'build', 'build', 'peak', 'deload']);
    expect(deloadEvery('beginner')).toBe(6);
  });

  it('запас повторов тает от входа к интенсиву', () => {
    const rpe = periodize(5, 'intermediate').map((x) => x.rpe);
    expect(rpe).toEqual([7, 7.5, 8, 8.5, 6]);
    const beg = periodize(5, 'beginner').map((x) => x.rpe);
    for (let i = 1; i < beg.length; i++) expect(beg[i]!).toBeGreaterThanOrEqual(beg[i - 1]!);
  });

  it('короткая программа без разгрузки, одна неделя — рабочая', () => {
    expect(periodize(3).map((x) => x.phase)).toEqual(['intro', 'build', 'build']);
    expect(periodize(1)[0]).toMatchObject({ phase: 'build', label: 'Неделя 1 — набор' });
  });

  it('срок ограничен 1…16 неделями', () => {
    expect(periodize(0)).toHaveLength(1);
    expect(periodize(40)).toHaveLength(16);
    expect(periodize(12)).toHaveLength(12);
  });
});

describe('развёртка недельного шаблона в программу', () => {
  const micro: MicroDay[] = [{
    title: 'Жим', focus: ['грудь'],
    exercises: [
      { exerciseId: 'bench', role: 'main', sets: 5, reps: 5 },
      { exerciseId: 'fly', role: 'accessory', sets: 3, reps: 12, altExerciseId: 'fly2' },
      { exerciseId: 'pushup', role: 'accessory', sets: 3, reps: 12 },
    ],
  }];
  const bench: LoadModel = { lift: 'bench', ratio: 1, perHand: false, step: 2.5 };
  const fly: LoadModel = { lift: 'bench', ratio: 0.16, perHand: true, step: 2 };
  const models = new Map<string, LoadModel | null>([['bench', bench], ['fly', fly], ['fly2', fly], ['pushup', null]]);
  const baselines = completeBaselines({ bench: { kg: 200, source: 'coach' } });

  it('12 недель — 12 недель, веса растут к интенсиву и падают в разгрузку', () => {
    // средний уровень: блок 5 недель, разгрузка — 5-я
    const plan = expandProgram({ micro, weeks: 12, baselines, models });
    expect(plan).toHaveLength(12);
    const w = plan.map((wk) => wk.days[0]!.exercises[0]!);
    expect(w[0]!.weightKg!).toBeLessThan(w[1]!.weightKg!);
    expect(w[1]!.weightKg!).toBeLessThan(w[2]!.weightKg!);
    expect(w[2]!.weightKg!).toBeLessThan(w[3]!.weightKg!);
    // разгрузка — легче недель перед ней и не тяжелее старта: с недельным ростом силы
    // её вес может сравняться с первой неделей, но не с пиком блока
    expect(w[4]!.weightKg!).toBeLessThan(w[3]!.weightKg!);
    expect(w[4]!.weightKg!).toBeLessThanOrEqual(w[0]!.weightKg!);
    expect(w[4]!.sets).toBe(3); // разгрузка: 5 × 0,6
    expect(w[0]!.weightKg).toBeGreaterThan(150); // «жмёт 200» дошло до программы
  });

  it('база идёт волной: в первом блоке тяжёлый день 4–6, во втором — объёмный 6–10; подсобка меняется на запасную', () => {
    const plan = expandProgram({ micro, weeks: 8, baselines, models });
    expect(plan[0]!.days[0]!.exercises[0]).toMatchObject({ repsMin: 4, repsMax: 6, reps: 5, scheme: 'strength', restSeconds: 180 });
    // второй блок начинается с 6-й недели (блок среднего уровня — 5 недель)
    expect(plan[5]!.days[0]!.exercises[0]).toMatchObject({ repsMin: 6, repsMax: 10, reps: 8 });
    expect(plan[5]!.days[0]!.exercises[1]!.exerciseId).toBe('fly2');
    expect(plan[0]!.days[0]!.exercises[1]!.exerciseId).toBe('fly');
  });

  it('упражнение со своим весом растёт повторами, а не килограммами', () => {
    const plan = expandProgram({ micro, weeks: 5, baselines, models });
    const reps = plan.map((wk) => wk.days[0]!.exercises[2]!);
    expect(reps.map((r) => r.reps)).toEqual([13, 14, 14, 15, 11]);
    expect(reps.every((r) => r.weightKg === null)).toBe(true);
  });
});

describe('недельный шаблон без модели', () => {
  const gym = () => true;
  it('раскладка по частоте', () => {
    // каждая мышца — дважды в неделю: при 3 днях всё тело, а не «жим / тяга / ноги»
    expect(splitFor(3, 'beginner')).toEqual(['fullA', 'fullB', 'fullC']);
    expect(splitFor(3, 'advanced')).toEqual(['fullA', 'fullB', 'fullC']);
    expect(splitFor(5)).toEqual(['upperA', 'lowerA', 'push', 'pull', 'legs']);
    expect(splitFor(4)).toEqual(['upperA', 'lowerA', 'upperB', 'lowerB']);
    expect(splitFor(9)).toHaveLength(6);
  });

  it('схема на выбор: только там, где она возможна при таком числе дней', () => {
    expect(splitsFor(3)).toEqual(['auto', 'fullbody', 'ppl']);
    expect(splitsFor(4)).toEqual(['auto', 'fullbody', 'upperlower', 'bodypart']);
    expect(splitFor(3, 'intermediate', 'ppl')).toEqual(['push', 'pull', 'legs']);
    expect(splitFor(5, 'intermediate', 'bodypart')).toEqual(['chestTri', 'backBi', 'legs', 'shoulders', 'arms']);
    // невозможная комбинация — тихо «Авто»
    expect(splitFor(3, 'intermediate', 'bodypart')).toEqual(['fullA', 'fullB', 'fullC']);
    expect(splitFrequency('bodypart', 5)).toBe(1);
    expect(splitFrequency('auto', 4)).toBe(2);
  });

  it('по группам мышц — дни собираются из доступных упражнений', () => {
    const micro = buildMicrocycle({ daysPerWeek: 5, minutes: 60, split: 'bodypart', available: () => true });
    expect(micro.map((d) => d.title)).toEqual(['Грудь · трицепс', 'Спина · бицепс', 'Ноги: квадрицепс · ягодицы · бицепс бедра', 'Плечи', 'Руки']);
    for (const d of micro) expect(d.exercises.length).toBeGreaterThanOrEqual(3);
  });

  it('число упражнений по времени, без повторов в дне', () => {
    const days = buildMicrocycle({ daysPerWeek: 3, minutes: 60, available: gym });
    expect(days).toHaveLength(3);
    for (const d of days) {
      expect(d.exercises.length).toBe(5);
      expect(new Set(d.exercises.map((e) => e.exerciseId)).size).toBe(d.exercises.length);
      for (const e of d.exercises) if (e.altExerciseId) expect(d.exercises.some((x) => x.exerciseId === e.altExerciseId)).toBe(false);
    }
  });

  it('дома без штанги — гантели и своё тело', () => {
    const home = new Set(['ex_db_bench', 'ex_pushup', 'ex_db_shoulder_press', 'ex_lat_raise', 'ex_db_row', 'ex_db_curl', 'ex_lunge', 'ex_bulgarian', 'ex_plank', 'ex_crunch']);
    const days = buildMicrocycle({ daysPerWeek: 2, minutes: 45, level: 'beginner', available: (id) => home.has(id) });
    const ids = days.flatMap((d) => d.exercises.map((e) => e.exerciseId));
    expect(ids.every((id) => home.has(id))).toBe(true);
    expect(ids).toContain('ex_db_bench');
  });
});

describe('уровень силы относительно веса тела', () => {
  it('жим 200 при весе 110 — продвинутый, до элиты 20 кг', () => {
    const l = strengthLevel('bench', 200, 110, 'male')!;
    expect(l.label).toBe('продвинутый');
    expect(l.toNextKg).toBe(20);
  });
  it('девушке те же 40 кг в жиме при весе 55 — средний уровень', () => {
    expect(strengthLevel('bench', 40, 55, 'female')!.label).toBe('средний');
    expect(strengthLevel('bench', 40, 80, 'male')!.label).toBe('начальный');
  });
  it('элита — без «до следующего», без веса тела — без уровня', () => {
    expect(strengthLevel('deadlift', 300, 90, 'male')).toMatchObject({ label: 'элита', toNextKg: null, progress: 1 });
    expect(strengthLevel('squat', 100, null)).toBeNull();
  });
});

describe('раскладка под акцент тренера', () => {
  it('ягодицы и ноги: дни вокруг низа, верх — один день', () => {
    expect(splitFor(4, 'beginner', 'auto', 'lower')).toEqual(['gluteHam', 'upperMaint', 'quadGlute', 'gluteUpper']);
    expect(splitFor(3, 'beginner', 'auto', 'lower')).toEqual(['gluteHam', 'upperMaint', 'quadGlute']);
    expect(splitFor(4, 'intermediate', 'auto', 'upper')).toEqual(['push', 'pull', 'lowerMaint', 'upperA']);
    // выбранная тренером схема важнее акцента
    expect(splitFor(4, 'beginner', 'upperlower', 'lower')).toEqual(['upperA', 'lowerA', 'upperB', 'lowerB']);
    expect(splitFor(4)).toEqual(['upperA', 'lowerA', 'upperB', 'lowerB']);
  });

  it('без ИИ: ягодичная программа — без жима лёжа и подтягиваний, с ягодичным мостом', () => {
    const micro = buildMicrocycle({ daysPerWeek: 4, minutes: 60, level: 'beginner', bias: 'lower', available: () => true });
    const ids = micro.flatMap((d) => d.exercises.map((e) => e.exerciseId));
    expect(ids).toContain('ex_hip_thrust');
    expect(ids).toContain('xdb_0597'); // отведение бедра в тренажёре
    expect(ids).not.toContain('ex_bench_press');
    expect(ids).not.toContain('ex_pullup');
    expect(micro.map((d) => d.title)).toEqual(['Ягодицы и задняя поверхность бедра', 'Верх тела', 'Квадрицепс и ягодицы', 'Ягодицы и верх тела']);
    // нет упражнения из расширенной базы — слот берёт следующее
    const core = buildMicrocycle({ daysPerWeek: 4, minutes: 60, level: 'beginner', bias: 'lower', available: (id) => !id.startsWith('xdb_') });
    expect(core.flatMap((d) => d.exercises.map((e) => e.exerciseId)).some((id) => id.startsWith('xdb_'))).toBe(false);
    expect(core.every((d) => d.exercises.length >= 4)).toBe(true);
  });

  it('шаблонные упражнения известны серверу', () => {
    expect(TEMPLATE_EXERCISE_IDS.has('xdb_0597')).toBe(true);
    expect(TEMPLATE_EXERCISE_IDS.has('ex_hip_thrust')).toBe(true);
  });
});
