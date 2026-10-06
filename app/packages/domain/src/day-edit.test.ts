import { describe, it, expect } from 'vitest';
import { carryDayEdit, numsChanged } from './day-edit.js';

type Ex = { exerciseId: string; sets: number; reps: number; weightKg: number | null; restSeconds: number; repsMin?: number; repsMax?: number };
const ex = (sets: number, reps: number, weightKg: number | null, restSeconds = 90, extra: Partial<Ex> = {}): Ex => ({ exerciseId: 'x', sets, reps, weightKg, restSeconds, ...extra });

describe('правка дня — в следующие недели с сохранением роста', () => {
  it('подходы: та же прибавка, разгрузка остаётся легче', () => {
    expect(carryDayEdit(ex(4, 8, 65), ex(3, 8, 60), ex(4, 8, 60)).sets).toBe(5);
    expect(carryDayEdit(ex(2, 8, 50), ex(3, 8, 60), ex(4, 8, 60)).sets).toBe(3);
    expect(carryDayEdit(ex(1, 8, 50), ex(3, 8, 60), ex(1, 8, 60)).sets).toBe(1);
  });
  it('вес — в той же пропорции и по шагу блина; без веса — как поставили', () => {
    expect(carryDayEdit(ex(3, 8, 65), ex(3, 8, 60), ex(3, 8, 66)).weightKg).toBe(72.5); // 65 × 1,1 = 71,5 → 72,5
    expect(carryDayEdit(ex(3, 12, 14), ex(3, 12, 12), ex(3, 12, 14)).weightKg).toBe(16); // гантели — шагом 1 кг
    expect(carryDayEdit(ex(3, 8, null), ex(3, 8, null), ex(3, 8, 20)).weightKg).toBe(20);
    expect(carryDayEdit(ex(3, 8, 65), ex(3, 8, 60), ex(3, 8, null)).weightKg).toBeNull();
  });
  it('повторы — та же прибавка, диапазон снимается; отдых — тот же; нетронутое не меняется', () => {
    const r = carryDayEdit(ex(3, 6, 70, 120, { repsMin: 5, repsMax: 7 }), ex(3, 8, 60), ex(3, 10, 60, 150));
    expect([r.reps, r.repsMin, r.repsMax, r.restSeconds, r.weightKg, r.sets]).toEqual([8, undefined, undefined, 150, 70, 3]);
    expect(numsChanged(ex(3, 8, 60), ex(3, 8, 60))).toBe(false);
    expect(numsChanged(ex(3, 8, 60), ex(3, 8, 62.5))).toBe(true);
  });
});
