import { describe, it, expect } from 'vitest';
import { parseScheme, parseImportText, parseImportTable, parseImport, parseDate, nameSimilarity, normalizeExerciseName, looksLikeTable } from './import.js';

const today = new Date('2026-10-01T12:00:00');

describe('схема подходов из заметок', () => {
  it('«3х10 60 кг», «4x8-12», «4 по 10»', () => {
    expect(parseScheme('Присед 3х10 60 кг')).toMatchObject({ sets: 3, repsMin: 10, repsMax: 10, weightKg: 60, rest: 'Присед' });
    expect(parseScheme('Жим лёжа 4x8-12')).toMatchObject({ sets: 4, repsMin: 8, repsMax: 12, weightKg: null, rest: 'Жим лёжа' });
    expect(parseScheme('Тяга верхнего блока 4 по 10')).toMatchObject({ sets: 4, repsMin: 10, rest: 'Тяга верхнего блока' });
    expect(parseScheme('Подтягивания 3 подхода по 8 раз')).toMatchObject({ sets: 3, repsMin: 8, rest: 'Подтягивания' });
  });
  it('вес × повторы × подходы, вес через @, вес × повторы одного подхода', () => {
    expect(parseScheme('Становая 100х5х3')).toMatchObject({ weightKg: 100, repsMin: 5, sets: 3, rest: 'Становая' });
    expect(parseScheme('Жим гантелей сидя 3x12 @14')).toMatchObject({ sets: 3, repsMin: 12, weightKg: 14 });
    expect(parseScheme('Ягодичный мост 60х12')).toMatchObject({ weightKg: 60, repsMin: 12, sets: 1 });
    expect(parseScheme('Махи гантелями 3*15 8кг')).toMatchObject({ sets: 3, repsMin: 15, weightKg: 8, rest: 'Махи гантелями' });
    // вес без «кг» — как пишут в дневниках
    expect(parseScheme('Жим лёжа 3х8 40')).toMatchObject({ sets: 3, repsMin: 8, weightKg: 40, rest: 'Жим лёжа' });
    expect(parseScheme('Тяга 3х12 по 35')).toMatchObject({ sets: 3, repsMin: 12, weightKg: 35 });
    expect(parseScheme('Подтягивания 3х8 +10')).toMatchObject({ weightKg: 10 });
    expect(parseScheme('Жим под 45 градусов 3х10')).toMatchObject({ sets: 3, repsMin: 10, weightKg: null });
  });
  it('подходы по отдельности, повторы через дефис, время', () => {
    const p = parseScheme('Жим 60×10, 70×8, 80×6');
    expect(p).toMatchObject({ sets: 3, repsMin: 6, repsMax: 10, weightKg: 80, rest: 'Жим' });
    expect(p.perSet).toEqual([{ weightKg: 60, reps: 10, seconds: null }, { weightKg: 70, reps: 8, seconds: null }, { weightKg: 80, reps: 6, seconds: null }]);
    expect(parseScheme('Выпады 12-12-10')).toMatchObject({ sets: 3, repsMin: 10, repsMax: 12, rest: 'Выпады' });
    expect(parseScheme('Планка 3х45 сек')).toMatchObject({ sets: 3, seconds: 45, repsMin: null, rest: 'Планка' });
  });
});

describe('даты дневника', () => {
  it('числом, словом, по-английски; без года — последний прошедший', () => {
    expect(parseDate('01.09.2026', today)).toBe('2026-09-01');
    expect(parseDate('2026-09-03 18:00:00', today)).toBe('2026-09-03');
    expect(parseDate('5 сентября', today)).toBe('2026-09-05');
    expect(parseDate('1 Sep 2026, 18:00', today)).toBe('2026-09-01');
    expect(parseDate('15.12', today)).toBe('2025-12-15'); // в будущем — значит прошлый год
  });
});

describe('текст из заметок', () => {
  it('программа по дням', () => {
    const r = parseImportText(`Программа Ани
День 1 — ноги
Присед 4х8 50 кг
Румынская тяга 3х10 40кг
День 2: верх
Жим гантелей 3x10 12 кг
Тяга верхнего блока 3х12`, today);
    expect(r.kind).toBe('program');
    expect(r.title).toBe('Программа Ани');
    expect(r.days.map((d) => d.title)).toEqual(['День 1 — ноги', 'День 2: верх']);
    expect(r.days[0]!.exercises.map((e) => [e.name, e.sets, e.repsMin, e.weightKg])).toEqual([['Присед', 4, 8, 50], ['Румынская тяга', 3, 10, 40]]);
    expect(r.days[1]!.exercises[1]).toMatchObject({ name: 'Тяга верхнего блока', sets: 3, repsMin: 12, weightKg: null });
  });
  it('дневник с датами — история', () => {
    const r = parseImportText(`01.09.2026
Присед 60×10, 70×8, 80×6
Жим лёжа 3х8 50
03.09.2026 Спина
Тяга штанги 4х8 50кг`, today);
    expect(r.kind).toBe('history');
    expect(r.workouts.map((w) => [w.date, w.title, w.exercises.length])).toEqual([['2026-09-01', 'Тренировка', 2], ['2026-09-03', 'Спина', 1]]);
    expect(r.workouts[0]!.exercises[0]!.sets.map((s) => [s.weightKg, s.reps])).toEqual([[60, 10], [70, 8], [80, 6]]);
    expect(r.workouts[0]!.exercises[1]!.sets).toHaveLength(3);
  });
});

describe('таблицы', () => {
  it('таблица тренера из Excel (вставка с табами)', () => {
    const text = 'День\tУпражнение\tПодходы\tПовторы\tВес\nДень 1\tПрисед\t4\t8\t50\nДень 1\tЖим лёжа\t3\t8-10\t40\nДень 2\tСтановая тяга\t3\t5\t70';
    expect(looksLikeTable(text)).toBe(true);
    const r = parseImport(text, today);
    expect(r.kind).toBe('program');
    expect(r.days.map((d) => [d.title, d.exercises.length])).toEqual([['День 1', 2], ['День 2', 1]]);
    expect(r.days[0]!.exercises[1]).toMatchObject({ name: 'Жим лёжа', sets: 3, repsMin: 8, repsMax: 10, weightKg: 40 });
  });
  it('выгрузка Strong (подход строкой, «;») — история', () => {
    const text = `Date;Workout Name;Duration;Exercise Name;Set Order;Weight;Reps;Distance;Seconds;Notes;Workout Notes;RPE
2026-09-01 18:00:00;Ноги;1h;Squat (Barbell);1;60;10;0;0;;;
2026-09-01 18:00:00;Ноги;1h;Squat (Barbell);2;70;8;0;0;;;
2026-09-03 18:00:00;Верх;1h;Bench Press (Barbell);1;50;8;0;0;;;`;
    const r = parseImportTable(text, today);
    expect(r.kind).toBe('history');
    expect(r.workouts.map((w) => [w.date, w.title])).toEqual([['2026-09-01', 'Ноги'], ['2026-09-03', 'Верх']]);
    expect(r.workouts[0]!.exercises[0]!.sets.map((s) => [s.weightKg, s.reps])).toEqual([[60, 10], [70, 8]]);
  });
  it('выгрузка Hevy (кавычки, «,») — история', () => {
    const text = `"title","start_time","end_time","description","exercise_title","superset_id","exercise_notes","set_index","set_type","weight_kg","reps","distance_km","duration_seconds","rpe"
"Push","1 Sep 2026, 18:00","1 Sep 2026, 19:00","","Bench Press (Barbell)","","","0","normal","60","8","","",""
"Push","1 Sep 2026, 18:00","1 Sep 2026, 19:00","","Bench Press (Barbell)","","","1","normal","62.5","6","","",""`;
    const r = parseImport(text, today);
    expect(r.kind).toBe('history');
    expect(r.workouts[0]).toMatchObject({ date: '2026-09-01', title: 'Push' });
    expect(r.workouts[0]!.exercises[0]!.sets.map((s) => s.weightKg)).toEqual([60, 62.5]);
  });
});

describe('похожесть названий', () => {
  it('порядок слов, ё и окончания не мешают', () => {
    expect(normalizeExerciseName('Жим лёжа (штанга)')).toBe('жим лежа штанга');
    expect(nameSimilarity('жим гантелей лёжа', 'жим лежа с гантелями')).toBe(1);
    expect(nameSimilarity('присед', 'приседания со штангой')).toBeGreaterThan(0.6);
    expect(nameSimilarity('становая тяга', 'жим лёжа')).toBe(0);
  });
});

import { buildImportedProgram, type ImportProgramDay } from './import.js';

describe('своя программа → недели', () => {
  const day = (title: string, week: number | null, w: number): ImportProgramDay => ({
    title, focus: ['ноги'], week,
    exercises: [
      { exerciseId: 'ex_squat', name: 'Присед', mediaId: null, role: 'main', sets: 4, repsMin: 6, repsMax: 8, weightKg: w, seconds: null, restSeconds: null, note: null },
      { exerciseId: 'ex_lat_raise', name: 'Махи', mediaId: null, role: 'accessory', sets: 3, repsMin: 12, repsMax: 15, weightKg: 6, seconds: null, restSeconds: 60, note: null },
      { exerciseId: 'ex_plank', name: 'Планка', mediaId: null, role: 'core', sets: 3, repsMin: null, repsMax: null, weightKg: null, seconds: 45, restSeconds: null, note: null },
    ],
  });
  it('как в источнике: веса и подходы ваши, без фаз; недели источника по кругу', () => {
    const one = buildImportedProgram([day('Ноги', null, 80)], { weeks: 4, mode: 'as_is' });
    expect(one).toHaveLength(4);
    expect(one.every((w) => w.phase === 'build')).toBe(true);
    expect(one[3]!.days[0]!.exercises[0]).toMatchObject({ weightKg: 80, sets: 4, reps: 8, repsMin: 6, repsMax: 8, targetRpe: null, restSeconds: 150 });
    expect(one[0]!.days[0]!.exercises[2]).toMatchObject({ scheme: 'core', reps: 45, weightKg: null });
    const two = buildImportedProgram([day('Ноги', 1, 80), day('Ноги', 2, 85)], { weeks: 4, mode: 'as_is' });
    expect(two.map((w) => w.days[0]!.exercises[0]!.weightKg)).toEqual([80, 85, 80, 85]);
  });
  it('с прогрессией: вход легче, интенсив тяжелее, разгрузка — меньше подходов', () => {
    const plan = buildImportedProgram([day('Ноги', null, 80)], { weeks: 5, mode: 'progressive', level: 'intermediate' });
    const sq = plan.map((w) => w.days[0]!.exercises[0]!);
    expect(plan.map((w) => w.phase)).toEqual(['intro', 'build', 'build', 'peak', 'deload']);
    expect(sq[0]!.weightKg!).toBeLessThan(80);
    expect(sq[3]!.weightKg!).toBeGreaterThan(80);
    expect(sq[4]).toMatchObject({ sets: 2 });
    expect(sq[4]!.weightKg!).toBeLessThan(sq[3]!.weightKg!);
    expect(plan.every((w) => w.days[0]!.exercises.every((e) => e.weightKg == null || e.weightKg % (e.weightKg < 12 ? 1 : 2.5) === 0))).toBe(true);
    expect(plan[0]!.days[0]!.exercises[2]).toMatchObject({ targetRpe: null, weightKg: null });
  });
  it('с прогрессией: гантели 12 и 22 кг шагают по 1 кг, а не превращаются в 12,5', () => {
    for (const kg of [12, 22]) {
      const plan = buildImportedProgram([day('Ноги', null, kg)], { weeks: 8, mode: 'progressive' });
      const w = plan.map((x) => x.days[0]!.exercises[0]!.weightKg!);
      expect(w.every((x) => Number.isInteger(x))).toBe(true);
      expect(Math.max(...w) - kg).toBeLessThanOrEqual(2);
    }
  });
});

import { indexCatalog, matchCatalog, slangList } from './import.js';

describe('сопоставление с каталогом', () => {
  const rows = indexCatalog([
    { id: 'ex_squat', nameRu: 'Присед', mediaId: 'm', names: ['Присед', 'Back Squat'], aliases: ['приседания'], equipment: ['barbell'], rank: 3 },
    { id: 'x_squat_box', nameRu: 'Присед со штангой на скамью', mediaId: 'm', names: ['Присед со штангой на скамью'], equipment: ['barbell'], rank: 1 },
    { id: 'ex_leg_curl', nameRu: 'Сгибание ног', mediaId: 'm', names: ['Сгибание ног', 'Leg Curl'], equipment: ['machine'], rank: 3 },
    { id: 'x_curl_db', nameRu: 'Сгибание ног лёжа с гантелью', mediaId: 'm', names: ['Сгибание ног лёжа с гантелью'], equipment: ['dumbbells'], rank: 1 },
    { id: 'ex_cable_fly', nameRu: 'Сведение рук в кроссовере', mediaId: 'm', names: ['Сведение рук в кроссовере'], aliases: ['кроссовер', 'сведение'], equipment: ['cable'], rank: 3 },
    { id: 'x_adduction', nameRu: 'Сведение ног сидя в тренажёре', mediaId: 'm', names: ['Сведение ног сидя в тренажёре'], equipment: ['machine'], rank: 1 },
    { id: 'ex_bench_press', nameRu: 'Жим лёжа', mediaId: 'm', names: ['Жим лёжа'], aliases: ['жим лежа'], equipment: ['barbell', 'bench'], rank: 3 },
    { id: 'ex_db_bench', nameRu: 'Жим гантелей лёжа', mediaId: 'm', names: ['Жим гантелей лёжа'], equipment: ['dumbbells', 'bench'], rank: 3 },
    { id: 'x_incline_db', nameRu: 'Жим гантелей на наклонной скамье', mediaId: 'm', names: ['Жим гантелей на наклонной скамье'], equipment: ['dumbbells', 'bench'], rank: 1 },
  ]);
  const slang = slangList({ 'жим лежа': 'ex_bench_press', 'сведение': 'ex_cable_fly', 'хип траст': 'нет_в_каталоге' });
  const m = (raw: string) => matchCatalog(raw, rows, slang);

  it('инвентарь упражнения подразумевается: «присед со штангой» — это присед, а не «…на скамью»', () => {
    expect(m('Присед со штангой')).toMatchObject({ exerciseId: 'ex_squat' });
    expect(m('Приседания').confidence).toBe(1);
  });
  it('лишний инвентарь — другое упражнение: «сгибание ног лёжа» — тренажёр, не «…с гантелью»', () => {
    expect(m('Сгибание ног лёжа')).toMatchObject({ exerciseId: 'ex_leg_curl' });
  });
  it('одно слово сленга внутри названия не решает: «сведение ног» — не кроссовер на грудь', () => {
    const r = m('Сведение ног');
    expect(r.exerciseId).toBe('x_adduction');
    expect(r.confidence).toBeLessThan(0.8);
  });
  it('«на наклонной» — не «лёжа»; сленг из нескольких слов внутри названия работает', () => {
    expect(m('Жим гантелей лежа на наклонной')).toMatchObject({ exerciseId: 'x_incline_db' });
    expect(m('Жим лёжа узким хватом')).toMatchObject({ exerciseId: 'ex_bench_press', confidence: 0.75 });
  });
  it('сленг на упражнение, которого нет в каталоге, пропускаем; совсем незнакомое — выбор за человеком', () => {
    expect(m('Хип траст').exerciseId).toBeNull();
    expect(m('Какая-то штука на тренажёре Х')).toMatchObject({ exerciseId: null, confidence: 0 });
  });
  it('основы слов: падежи и «наклон» против «наклонной»', () => {
    expect(nameSimilarity('ягодичный мостик', 'ягодичный мост')).toBe(1);
    expect(nameSimilarity('узким хватом', 'узкий хват')).toBe(1);
    expect(nameSimilarity('тяга в наклоне', 'тяга на наклонной')).toBeLessThan(0.6);
  });
});

import { historyToProgram } from './import.js';

describe('дневник → программа', () => {
  const today = new Date('2026-10-01T12:00:00Z');
  it('последний круг тренировок — дни программы; разминка не считается, как было — в пометке', () => {
    const diary = parseImportText(`01.09.2026 Ноги
Присед 40×10, 60×8, 80×6, 80×6
Румынская тяга 3х10 50
03.09.2026 Верх
Жим лёжа 3х8 40
05.09.2026 Ноги
Присед 40×10, 60×8, 82.5×6, 82.5×5
Румынская тяга 3х10 52.5
08.09.2026 Верх
Жим лёжа 3х8 42.5
Тяга верхнего блока 3х12 40`, today);
    expect(diary.kind).toBe('history');
    const p = historyToProgram(diary);
    expect(p.kind).toBe('program');
    expect(p.workouts).toEqual([]);
    expect(p.days.map((d) => d.title)).toEqual(['Ноги', 'Верх']);
    const sq = p.days[0]!.exercises[0]!;
    expect(sq).toMatchObject({ name: 'Присед', sets: 2, repsMin: 5, repsMax: 6, weightKg: 82.5 });
    expect(sq.note).toContain('40×10');
    expect(p.days[0]!.exercises[1]).toMatchObject({ name: 'Румынская тяга', sets: 3, repsMin: 10, repsMax: 10, weightKg: 52.5, note: null });
    expect(p.days[1]!.exercises.map((e) => [e.name, e.sets, e.repsMin, e.weightKg])).toEqual([['Жим лёжа', 3, 8, 42.5], ['Тяга верхнего блока', 3, 12, 40]]);
  });
  it('без названий — круг по набору упражнений; не больше 6 дней', () => {
    const w = (date: string, names: string[]) => ({ date, title: 'Тренировка', exercises: names.map((name) => ({ name, sets: [{ weightKg: 20, reps: 10, seconds: null }] })) });
    const a = ['Присед', 'Жим лёжа'];
    const b = ['Становая тяга', 'Подтягивания'];
    const p = historyToProgram({ kind: 'history', title: null, days: [], warnings: [], workouts: [w('2026-09-01', a), w('2026-09-03', b), w('2026-09-05', a), w('2026-09-07', b)] });
    expect(p.days.map((d) => [d.title, d.exercises[0]!.name])).toEqual([['День 1', 'Присед'], ['День 2', 'Становая тяга']]);
    const many = historyToProgram({ kind: 'history', title: null, days: [], warnings: [], workouts: Array.from({ length: 9 }, (_, i) => w(`2026-09-0${i + 1}`, [`Упражнение ${i}`])) });
    expect(many.days).toHaveLength(6);
  });
});

describe('фунты в выгрузках', () => {
  it('Hevy с weight_lbs и Strong с колонкой единиц — в кг', () => {
    const hevy = parseImportTable(`title,start_time,exercise_title,set_index,weight_lbs,reps
Legs,"1 Sep 2026, 18:00",Squat (Barbell),0,135,8`, new Date('2026-10-01T12:00:00Z'));
    expect(hevy.workouts[0]!.exercises[0]!.sets[0]).toMatchObject({ weightKg: 61, reps: 8 });
    const strong = parseImportTable(`Date;Workout Name;Exercise Name;Set Order;Weight;Weight Unit;Reps
2026-09-01 18:00:00;Legs;Squat (Barbell);1;100;lbs;5
2026-09-01 18:00:00;Legs;Bench Press (Barbell);1;60;kg;8`, new Date('2026-10-01T12:00:00Z'));
    expect(strong.workouts[0]!.exercises.map((e) => e.sets[0]!.weightKg)).toEqual([45.5, 60]);
  });
});
