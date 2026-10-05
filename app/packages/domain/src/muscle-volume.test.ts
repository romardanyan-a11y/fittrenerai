import { describe, it, expect } from 'vitest';
import { refineMuscles, muscleShares, programVolumeRows, volumeTarget } from './muscle-volume.js';

describe('объём по мышцам', () => {
  it('жим лёжа: грудь — целый подход, трицепс и передняя дельта — по половине', () => {
    expect(muscleShares({ primary: ['chest'], secondary: ['triceps', 'front_delts'] })).toEqual({ chest: 1, triceps: 0.5, front_delts: 0.5 });
  });
  it('широчайшие — это спина; мышцы вне подсчёта (предплечья, трапеции) не попадают', () => {
    expect(muscleShares({ primary: ['lats'], secondary: ['biceps', 'forearms', 'traps'] })).toEqual({ back: 1, biceps: 0.5 });
  });
  it('«плечи» из большой базы — в нужную головку дельты по движению', () => {
    const sh = (name: string, p: string[], s: string[] = [], movementType?: string) => muscleShares(refineMuscles({ primary: p, secondary: s }, { name, movementType }));
    expect(sh('dumbbell lateral raise Махи гантелями в стороны', ['shoulders'])).toEqual({ side_delts: 1 });
    expect(sh('cable rear delt fly Разведение на блоке в наклоне', ['shoulders'])).toEqual({ rear_delts: 1 });
    expect(sh('cable face pull Тяга к лицу', ['shoulders'], ['traps'])).toEqual({ rear_delts: 1 });
    expect(sh('dumbbell front raise Подъём гантелей перед собой', ['shoulders'])).toEqual({ front_delts: 1 });
    // жим над головой: передняя основная, средняя помогает
    expect(sh('barbell seated overhead press Жим штанги сидя', ['shoulders'], ['triceps'])).toEqual({ front_delts: 1, side_delts: 0.5, triceps: 0.5 });
    // в жимах на грудь плечи помогают — передняя дельта половиной
    expect(sh('barbell decline bench press Жим лёжа головой вниз', ['chest'], ['shoulders', 'triceps'], 'push')).toEqual({ chest: 1, front_delts: 0.5, triceps: 0.5 });
    // в тягах — задняя
    expect(sh('cable seated row Тяга блока сидя', ['back'], ['shoulders', 'biceps'], 'pull')).toEqual({ back: 1, rear_delts: 0.5, biceps: 0.5 });
  });
  it('уже уточнённые мышцы не трогаем', () => {
    const m = { primary: ['side_delts'], secondary: [] };
    expect(refineMuscles(m, { name: 'press' })).toBe(m);
  });
  it('строки по неделе: сумма подходов × доля, кор не считается, передняя дельта без нижней нормы', () => {
    const shares: Record<string, Record<string, number>> = {
      bench: { chest: 1, triceps: 0.5, front_delts: 0.5 },
      ohp: { front_delts: 1, side_delts: 0.5, triceps: 0.5 },
      plank: { chest: 1 },
    };
    const rows = programVolumeRows(
      [{ exercises: [{ exerciseId: 'bench', sets: 4 }, { exerciseId: 'plank', role: 'core', sets: 3 }] }, { exercises: [{ exerciseId: 'ohp', sets: 3 }, { exerciseId: 'bench', sets: 3 }] }],
      (id) => shares[id],
      { level: 'intermediate' },
    );
    const by = Object.fromEntries(rows.map((r) => [r.muscle, r]));
    expect(by.chest!.sets).toBe(7);
    expect(by.triceps!.sets).toBe(5); // 3,5 из жимов лёжа + 1,5 из жима стоя
    expect(by.front_delts!.sets).toBe(6.5); // 3,5 + 3
    expect(by.front_delts!.min).toBe(0);
    expect(volumeTarget('front_delts', 'intermediate', new Set(['front_delts']))[0]).toBeGreaterThan(0);
  });
  it('норма программы (с акцентом) важнее нормы по уровню', () => {
    const rows = programVolumeRows([{ exercises: [{ exerciseId: 'x', sets: 3 }] }], () => ({ glutes: 1 }), {
      level: 'beginner', emphasis: new Set(['glutes']), targets: new Map([['glutes', [12, 18] as [number, number]]]),
    });
    expect(rows.find((r) => r.muscle === 'glutes')).toMatchObject({ sets: 3, min: 12, max: 18, focus: true });
  });
});

import { sortForCatalog } from './catalog.js';
describe('порядок в каталоге', () => {
  it('популярные — первыми и в своём порядке, редкие — после', () => {
    const ex = (slug: string, nameRu: string, mediaId: string | null = 'm') => ({ slug, nameRu, mediaId });
    const pop = new Map([['bench_press', 0], ['squat', 1]]);
    const list = [ex('chain_bench', 'Жим лёжа с цепями'), ex('squat', 'Присед'), ex('bench_press', 'Жим лёжа'), ex('aaa', 'Арнольд')];
    const sorted = sortForCatalog(list, () => false, (s) => pop.get(s)).map((e) => e.slug);
    expect(sorted).toEqual(['bench_press', 'squat', 'aaa', 'chain_bench']);
  });
});

import { volumeBreakdown, dayForMuscle } from './muscle-volume.js';
describe('откуда объём мышцы', () => {
  const shares: Record<string, Record<string, number>> = {
    bench: { chest: 1, triceps: 0.5, front_delts: 0.5 },
    dips: { triceps: 1, chest: 0.5 },
    pushdown: { triceps: 1 },
    squat: { quads: 1, glutes: 1 },
  };
  const week = [
    { exercises: [{ exerciseId: 'bench', sets: 4 }, { exerciseId: 'dips', sets: 3 }] },
    { exercises: [{ exerciseId: 'squat', sets: 4 }] },
    { exercises: [{ exerciseId: 'pushdown', sets: 2 }, { exerciseId: 'bench', sets: 3 }] },
  ];
  it('по строкам: подходы × доля, больше — выше', () => {
    expect(volumeBreakdown(week, (id) => shares[id], 'triceps').map((p) => [p.exerciseId, p.day, p.value])).toEqual([
      ['dips', 0, 3], ['bench', 0, 2], ['pushdown', 2, 2], ['bench', 2, 1.5],
    ]);
  });
  it('добрать — в день, где мышца уже работает больше всего; нигде — в самый короткий', () => {
    expect(dayForMuscle(week, (id) => shares[id], 'triceps')).toBe(0);
    // средней дельты нет нигде: не в день ног (1), а в самый короткий день верха (2)
    expect(dayForMuscle(week, (id) => shares[id], 'side_delts')).toBe(2);
    // икр нет нигде: в день ног
    expect(dayForMuscle(week, (id) => shares[id], 'calves')).toBe(1);
  });
});
