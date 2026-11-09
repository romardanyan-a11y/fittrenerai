import { describe, expect, it } from 'vitest';
import { syncRemoves, syncRowAction, touchedIds, workoutSigs, type DeltaSet } from './sync-delta.js';

type Ex = { id: string; exerciseId: string; orderIndex: number; restSeconds?: number | null; note?: string | null; sets: DeltaSet[] };
type W = { id: string; title: string | null; note: string | null; exercises: Ex[] };

const w = (patch: (x: W) => void = () => {}): W => {
  const x: W = {
    id: 'w1', title: 'Верх тела', note: null,
    exercises: [
      { id: 'e1', exerciseId: 'bench', orderIndex: 1, restSeconds: 120, note: null, sets: [
        { id: 's1', setIndex: 1, weight: 60, reps: 8, rpe: null, done: true },
        { id: 's2', setIndex: 2, weight: 60, reps: 8, rpe: null, done: false },
      ] },
      { id: 'e2', exerciseId: 'row', orderIndex: 2, sets: [{ id: 's3', setIndex: 1, weight: 40, reps: 10, done: false }] },
    ],
  };
  patch(x);
  return x;
};

describe('touchedIds', () => {
  it('ничего не меняли — тронутых нет: второе устройство не шлёт чужой снимок', () => {
    expect(touchedIds(workoutSigs(w()), workoutSigs(w()))).toEqual([]);
  });

  it('отметка, вес, новый подход и удалённое упражнение — только они', () => {
    const now = w((x) => {
      const e1 = x.exercises[0]!;
      e1.sets[1]!.done = true;
      x.exercises.splice(1, 1);
      e1.sets.push({ id: 'set_new', setIndex: 3, weight: 60, reps: 8, done: false });
    });
    expect(touchedIds(workoutSigs(w()), workoutSigs(now)).sort()).toEqual(['e2', 's2', 's3', 'set_new'].sort());
  });

  it('снятая галочка — тоже правка устройства', () => {
    const now = w((x) => { x.exercises[0]!.sets[0]!.done = false; });
    expect(touchedIds(workoutSigs(w()), workoutSigs(now))).toEqual(['s1']);
  });

  it('комментарий к тренировке — правка самой тренировки', () => {
    expect(touchedIds(workoutSigs(w()), workoutSigs(w((x) => { x.note = 'новый зал'; })))).toEqual(['w1']);
  });

  it('подход переехал в другое упражнение — правка подхода', () => {
    const now = w((x) => {
      const moved = x.exercises[0]!.sets.splice(1, 1)[0]!;
      x.exercises[1]!.sets.push(moved);
    });
    expect(touchedIds(workoutSigs(w()), workoutSigs(now))).toEqual(['s2']);
  });
});

describe('syncRowAction', () => {
  it('снимок целиком (старое приложение, правка завершённой) — применяется всё', () => {
    expect(syncRowAction({ merge: false, touched: false, onServer: true })).toBe('apply');
    expect(syncRowAction({ merge: false, touched: false, onServer: false })).toBe('apply');
  });

  it('тронутая строка применяется, нетронутая остаётся серверной, удалённая на другом устройстве не воскресает', () => {
    expect(syncRowAction({ merge: true, touched: true, onServer: true })).toBe('apply');
    expect(syncRowAction({ merge: true, touched: true, onServer: false })).toBe('apply');
    expect(syncRowAction({ merge: true, touched: false, onServer: true })).toBe('keep');
    expect(syncRowAction({ merge: true, touched: false, onServer: false })).toBe('skip');
  });

  it('удаляет только то, что удалило само устройство', () => {
    expect(syncRemoves({ merge: true, touched: false })).toBe(false);
    expect(syncRemoves({ merge: true, touched: true })).toBe(true);
    expect(syncRemoves({ merge: false, touched: false })).toBe(true);
  });
});
