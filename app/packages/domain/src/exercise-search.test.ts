import { describe, it, expect } from 'vitest';
import { searchExercises, searchByName, editDistance, type SearchableExercise } from './exercise-search.js';

const C: SearchableExercise[] = [
  { id: 'bench', nameRu: 'Жим лёжа', nameEn: 'Bench Press', equipment: ['barbell', 'bench'], primaryMuscles: ['chest'] },
  { id: 'dbbench', nameRu: 'Жим гантелей лёжа', nameEn: 'Dumbbell Bench Press', equipment: ['dumbbells', 'bench'], primaryMuscles: ['chest'] },
  { id: 'squat', nameRu: 'Приседания со штангой', nameEn: 'Barbell Squat', equipment: ['barbell'], primaryMuscles: ['quads', 'glutes'] },
  { id: 'legpress', nameRu: 'Жим ногами', nameEn: 'Leg Press', equipment: ['machine'], primaryMuscles: ['quads'] },
  { id: 'curl', nameRu: 'Сгибание рук с гантелями', nameEn: 'Dumbbell Curl', equipment: ['dumbbells'], primaryMuscles: ['biceps'] },
  { id: 'hammer', nameRu: 'Молотковые сгибания', nameEn: 'Hammer Curl', equipment: ['dumbbells'], primaryMuscles: ['biceps'] },
  { id: 'peck', nameRu: 'Сведение рук в тренажёре', nameEn: 'Pec Deck', equipment: ['machine'], primaryMuscles: ['chest'] },
  { id: 'pullup', nameRu: 'Подтягивания', nameEn: 'Pull Up', equipment: ['pull_up_bar'], primaryMuscles: ['lats'] },
  { id: 'row', nameRu: 'Тяга верхнего блока', nameEn: 'Lat Pulldown', equipment: ['cable'], primaryMuscles: ['lats'], aliases: ['верхний блок'] },
  { id: 'thrust', nameRu: 'Ягодичный мост', nameEn: 'Hip Thrust', equipment: ['barbell'], primaryMuscles: ['glutes'] },
  { id: 'crunch', nameRu: 'Скручивания', nameEn: 'Crunch', equipment: ['bodyweight'], primaryMuscles: ['abs'] },
  { id: 'dead', nameRu: 'Становая тяга', nameEn: 'Deadlift', equipment: ['barbell'], primaryMuscles: ['hamstrings', 'lower_back'] },
  // ловушки с настоящего каталога
  { id: 'alt', nameRu: 'Попеременная тяга гантелей', equipment: ['dumbbells'], primaryMuscles: ['lats'] },
  { id: 'yoga', nameRu: 'Поза бабочки (йога)', equipment: ['bodyweight'], primaryMuscles: ['adductors'] },
  { id: 'bent', nameRu: 'Жим гири в наклоне (бент-пресс)', equipment: ['kettlebell'], primaryMuscles: ['shoulders'] },
];
const ids = (q: string) => searchExercises(C, q).map((e) => e.id);

describe('поиск упражнений', () => {
  it('точное название — первым', () => {
    expect(ids('жим лёжа')[0]).toBe('bench');
    expect(ids('Жим лежа')[0]).toBe('bench');
    expect(ids('жим ногами')[0]).toBe('legpress');
  });
  it('прощает опечатки', () => {
    expect(ids('пресед')[0]).toBe('squat');
    expect(ids('приседания сошатнгой')[0]).toBe('squat');
    expect(ids('подтягиваня')[0]).toBe('pullup');
    expect(ids('становя')[0]).toBe('dead');
    expect(ids('жим лежя')[0]).toBe('bench');
    expect(ids('скурчивания')[0]).toBe('crunch');
  });
  it('неправильная раскладка и транслит', () => {
    expect(ids('ghbctl')[0]).toBe('squat');
    expect(ids('prised')[0]).toBe('squat');
    expect(ids('иутср')[0]).toBe('bench');
    expect(ids('zhim lezha')[0]).toBe('bench');
  });
  it('падежи и частичный ввод', () => {
    expect(ids('с гантелями')).toEqual(expect.arrayContaining(['curl', 'hammer', 'dbbench']));
    expect(ids('присед')[0]).toBe('squat');
    expect(ids('подтяг')[0]).toBe('pullup');
  });
  it('народные названия', () => {
    expect(ids('бабочка')[0]).toBe('peck');
    expect(ids('турник')[0]).toBe('pullup');
    expect(ids('попа')).toContain('thrust');
    expect(ids('крылья')).toContain('row');
    expect(ids('верхний блок')[0]).toBe('row');
    expect(ids('мертвая')[0]).toBe('dead');
  });
  it('ловушки настоящего каталога', () => {
    expect(ids('попа')).not.toContain('alt');
    expect(ids('бабочка')[0]).toBe('peck');
    expect(ids('поза бабочки')[0]).toBe('yoga');
    expect(ids('пресс')[0]).toBe('crunch');
    expect(ids('поперем')[0]).toBe('alt');
  });
  it('мышца и снаряд вместо названия', () => {
    expect(ids('бицепс гантели').slice(0, 2).sort()).toEqual(['curl', 'hammer']);
    expect(ids('на грудь в тренажёре')[0]).toBe('peck');
    expect(ids('пресс')).toContain('crunch');
    expect(ids('бицепс')).not.toContain('row');
    expect(ids('бицепс')).not.toContain('dead');
    expect(ids('бицепс бедра')).toContain('dead');
  });
  it('чепуха ничего не находит, пустой запрос — весь список', () => {
    expect(ids('зюзюка')).toEqual([]);
    expect(ids('').length).toBe(C.length);
    expect(ids('   ').length).toBe(C.length);
  });
  it('короткие слова не дают случайных совпадений', () => {
    expect(ids('жим')).not.toContain('curl');
    expect(ids('ног')).toContain('legpress');
  });
  it('простые списки по названию', () => {
    const names = ['Жим лёжа', 'Присед', 'Тяга'];
    expect(searchByName(names, 'пресед', (x) => x)).toEqual(['Присед']);
  });
  it('расстояние считает перестановку за одну ошибку', () => {
    expect(editDistance('скурч', 'скруч')).toBe(1);
    expect(editDistance('жим', 'жим')).toBe(0);
  });
});
