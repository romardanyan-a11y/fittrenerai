import { describe, expect, it } from 'vitest';
import { estimateMinutes, fitWorkout, workoutPace } from './time-box.js';

// Модель: подход = 15 с + 3 с на повтор; отдых между подходами; 60 с на переход к упражнению.
// main 4×8, отдых 180: 4×39 + 3×180 + 60 = 756 с. acc 3×12, отдых 90: 3×51 + 2×90 + 60 = 393 с.
// Весь день: 2×756 + 3×393 = 2691 с = 44,85 мин.
const main = (id: string) => ({ id, role: 'main', sets: 4, reps: 8, restSeconds: 180 });
const acc = (id: string) => ({ id, role: 'accessory', sets: 3, reps: 12, restSeconds: 90 });
const day = [main('m1'), main('m2'), acc('a1'), acc('a2'), acc('a3')];

describe('estimateMinutes', () => {
  it('считает по модели, если темпа нет', () => {
    expect(estimateMinutes(day)).toBe(45);
    expect(estimateMinutes([])).toBe(0);
  });

  it('с темпом человека: подходы × секунды на подход', () => {
    expect(estimateMinutes(day, { secPerSet: 180 })).toBe(51); // 17 × 180 = 3060 с
  });

  it('мусор не ломает расчёт', () => {
    expect(estimateMinutes([{ id: 'x', sets: Number.NaN, reps: 8, restSeconds: 90 }])).toBe(0);
    expect(estimateMinutes(day, { secPerSet: Number.NaN })).toBe(45);
    expect(estimateMinutes(day, { secPerSet: -5 })).toBe(45);
  });
});

describe('fitWorkout', () => {
  it('влезает — ничего не трогает', () => {
    const r = fitWorkout(day, 60);
    expect(r.keep).toEqual(day.map((e) => ({ id: e.id, sets: e.sets, restSeconds: e.restSeconds })));
    expect(r.estimatedMin).toBe(45);
    expect(r.dropped).toEqual([]);
    expect(r.fits).toBe(true);
  });

  it('сначала снимает подходы вспомогательных до 2, с конца, и останавливается, как только влезло', () => {
    // 2691 − 141 (подход acc: 51 + 90) = 2550 = 42,5 мин; 2409 = 40,15 мин → при 41 мин снято два подхода
    const r = fitWorkout(day, 41);
    expect(r.keep.map((e) => e.sets)).toEqual([4, 4, 3, 2, 2]);
    expect(r.keep.map((e) => e.restSeconds)).toEqual([180, 180, 90, 90, 90]);
    expect(r.estimatedMin).toBe(41);
    expect(r.fits).toBe(true);
  });

  it('потом убирает последнее вспомогательное', () => {
    // все acc по 2: 2268 с; без a3 (2×51 + 90 + 60 = 252): 2016 с = 33,6 мин
    const r = fitWorkout(day, 34);
    expect(r.dropped).toEqual(['a3']);
    expect(r.keep.map((e) => e.id)).toEqual(['m1', 'm2', 'a1', 'a2']);
    expect(r.keep.map((e) => e.sets)).toEqual([4, 4, 2, 2]);
    expect(r.estimatedMin).toBe(34);
  });

  it('потом сокращает отдых шагами: вспомогательным до 60 с, основным до 120 с', () => {
    // 2016 → a1, a2 до 60: 1956; основным по 15 с дважды: −45×4 = 1776 с = 29,6 мин
    const r = fitWorkout(day, 30);
    expect(r.keep).toEqual([
      { id: 'm1', sets: 4, restSeconds: 150 },
      { id: 'm2', sets: 4, restSeconds: 150 },
      { id: 'a1', sets: 2, restSeconds: 60 },
      { id: 'a2', sets: 2, restSeconds: 60 },
    ]);
    expect(r.estimatedMin).toBe(30);
    expect(r.fits).toBe(true);
  });

  it('затем подходы основных — не ниже 3', () => {
    // при полном сокращении отдыха 1596 с; подход main: 39 + 120 = 159 → 1437 = 23,95 мин при одном снятом подходе
    const r = fitWorkout(day, 24);
    expect(r.keep).toEqual([
      { id: 'm1', sets: 4, restSeconds: 120 },
      { id: 'm2', sets: 3, restSeconds: 120 },
      { id: 'a1', sets: 2, restSeconds: 60 },
      { id: 'a2', sets: 2, restSeconds: 60 },
    ]);
    expect(r.estimatedMin).toBe(24);
  });

  it('в конце убирает остальные вспомогательные, но основные не трогает', () => {
    // 1278 с при основных по 3; без a2 (2×51 + 60 + 60 = 222): 1056 с = 17,6 мин
    const r = fitWorkout(day, 20);
    expect(r.dropped).toEqual(['a3', 'a2']);
    expect(r.keep).toEqual([
      { id: 'm1', sets: 3, restSeconds: 120 },
      { id: 'm2', sets: 3, restSeconds: 120 },
      { id: 'a1', sets: 2, restSeconds: 60 },
    ]);
    expect(r.estimatedMin).toBe(18);
    expect(r.fits).toBe(true);
  });

  it('честно говорит, что не влезает: основные остаются по 3 подхода', () => {
    // только основные: 2 × (3×39 + 2×120 + 60) = 834 с = 13,9 мин
    const r = fitWorkout(day, 10);
    expect(r.fits).toBe(false);
    expect(r.estimatedMin).toBe(14);
    expect(r.keep).toEqual([{ id: 'm1', sets: 3, restSeconds: 120 }, { id: 'm2', sets: 3, restSeconds: 120 }]);
    expect(r.dropped).toEqual(['a3', 'a2', 'a1']);
  });

  it('без ролей основные — первые два', () => {
    const plain = [{ id: 'x', sets: 4, reps: 8, restSeconds: 180 }, { id: 'y', sets: 4, reps: 8, restSeconds: 180 }, { id: 'z', sets: 3, reps: 12, restSeconds: 90 }];
    const r = fitWorkout(plain, 5);
    expect(r.keep.map((e) => e.id)).toEqual(['x', 'y']);
    expect(r.keep.every((e) => e.sets === 3)).toBe(true);
    expect(r.fits).toBe(false);
  });

  it('secondary — тоже основное; кор — вспомогательное', () => {
    const mix = [
      { id: 's', role: 'secondary', sets: 4, reps: 8, restSeconds: 180 },
      { id: 'c', role: 'core', sets: 3, reps: 12, restSeconds: 60 },
    ];
    const r = fitWorkout(mix, 1);
    expect(r.keep.map((e) => [e.id, e.sets])).toEqual([['s', 3]]);
    expect(r.dropped).toEqual(['c']);
  });

  it('все только вспомогательные по ролям — первые два считаем основными', () => {
    const only = [acc('a'), acc('b'), acc('c')];
    const r = fitWorkout(only, 1);
    expect(r.keep.map((e) => e.id)).toEqual(['a', 'b']);
    expect(r.keep.every((e) => e.sets === 3)).toBe(true);
  });

  it('учитывает темп человека', () => {
    // k = 3060 / 2691; предел в секундах модели 1800 / k = 1582,9; 1596 − 159 = 1437 с × k = 1634 с = 27,2 мин
    const r = fitWorkout(day, 30, { secPerSet: 180 });
    expect(r.keep).toEqual([
      { id: 'm1', sets: 4, restSeconds: 120 },
      { id: 'm2', sets: 3, restSeconds: 120 },
      { id: 'a1', sets: 2, restSeconds: 60 },
      { id: 'a2', sets: 2, restSeconds: 60 },
    ]);
    expect(r.estimatedMin).toBe(28);
    expect(fitWorkout(day, 60, { secPerSet: 180 }).estimatedMin).toBe(51);
  });

  it('отдых короче предела не увеличивает, подходов не добавляет', () => {
    const short = [{ id: 'm', role: 'main', sets: 2, reps: 8, restSeconds: 60 }, { id: 'a', role: 'accessory', sets: 1, reps: 12, restSeconds: 30 }];
    const r = fitWorkout(short, 1);
    expect(r.keep).toEqual([{ id: 'm', sets: 2, restSeconds: 60 }]);
    expect(r.fits).toBe(false);
  });

  it('пусто, неверные минуты и мусор в данных не ломают', () => {
    expect(fitWorkout([], 30)).toEqual({ keep: [], estimatedMin: 0, dropped: [], fits: true });
    for (const m of [Number.NaN, 0, -30]) {
      const r = fitWorkout(day, m);
      expect(r.fits).toBe(false);
      expect(r.dropped).toEqual([]);
      expect(r.estimatedMin).toBe(45);
    }
    const dirty = fitWorkout([{ id: 'x', sets: Number.NaN, reps: Number.NaN, restSeconds: -5 }], 30);
    expect(dirty.keep).toEqual([{ id: 'x', sets: 0, restSeconds: 0 }]);
  });

  it('опечатка на миллиард подходов не подвешивает расчёт', () => {
    const r = fitWorkout([{ id: 'x', role: 'main', sets: 1e9, reps: 1e9, restSeconds: 1e9 }], 30);
    expect(r.keep).toEqual([{ id: 'x', sets: 3, restSeconds: 120 }]);
    expect(r.fits).toBe(false);
  });

  it('не меняет входные данные', () => {
    const copy = JSON.parse(JSON.stringify(day));
    fitWorkout(day, 10);
    expect(day).toEqual(copy);
  });
});

describe('workoutPace', () => {
  const t = (minutes: number, sets: number) => ({ minutes, sets });

  it('нужно 3 тренировки по 5 подходов: медиана секунд на подход', () => {
    // 180, 180, 150 с на подход → 180
    expect(workoutPace([t(60, 20), t(45, 15), t(50, 20)])).toEqual({ secPerSet: 180 });
  });

  it('меньше 3 подходящих — темпа нет', () => {
    expect(workoutPace([])).toBeNull();
    expect(workoutPace([t(60, 20), t(45, 15)])).toBeNull();
    expect(workoutPace([t(60, 20), t(45, 15), t(10, 4)])).toBeNull();
  });

  it('ровно 5 подходов считается', () => {
    expect(workoutPace([t(15, 5), t(15, 5), t(15, 5)])).toEqual({ secPerSet: 180 });
  });

  it('забытая тренировка на 7 часов и мусор в расчёт не идут', () => {
    const r = workoutPace([t(60, 20), t(60, 20), t(60, 20), t(420, 12), t(Number.NaN, 20), t(-60, 20), t(60, Number.NaN), t(1, 20)]);
    expect(r).toEqual({ secPerSet: 180 });
    expect(workoutPace([t(60, 20), t(60, 20), t(420, 12)])).toBeNull();
  });
});
