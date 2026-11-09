import { describe, expect, it } from 'vitest';
import { isServerRowId, restoredExercisePlan, restoredSetPlan } from './save-plan.js';

const UUID = '3f2b8c1e-9a4d-4e6f-8b2a-1c3d5e7f9a0b';

describe('isServerRowId', () => {
  it('UUID с сервера — да, строки телефона — нет', () => {
    expect(isServerRowId(UUID)).toBe(true);
    expect(isServerRowId(UUID.toUpperCase())).toBe(true);
    expect(isServerRowId('set_ab12cd')).toBe(false);
    expect(isServerRowId('we_ab12cd')).toBe(false);
    expect(isServerRowId(undefined)).toBe(false);
    expect(isServerRowId(`${UUID}x`)).toBe(false);
  });
});

describe('restoredSetPlan', () => {
  it('вернувшийся подход (id с сервера) — план записывается', () => {
    expect(restoredSetPlan({ id: UUID, plannedWeight: 62.5, plannedReps: 8 })).toEqual({ plannedWeightKg: 62.5, plannedReps: 8 });
  });

  it('новый подход с телефона — без плана, даже если поля пришли', () => {
    expect(restoredSetPlan({ id: 'set_ab12cd', plannedWeight: 62.5, plannedReps: 8 })).toBeNull();
    expect(restoredSetPlan({ plannedWeight: 62.5, plannedReps: 8 })).toBeNull();
  });

  it('null и NaN не превращаются в 0', () => {
    expect(restoredSetPlan({ id: UUID, plannedWeight: null, plannedReps: null })).toEqual({ plannedWeightKg: null, plannedReps: null });
    expect(restoredSetPlan({ id: UUID, plannedWeight: Number.NaN, plannedReps: Number.NaN })).toEqual({ plannedWeightKg: null, plannedReps: null });
    expect(restoredSetPlan({ id: UUID })).toEqual({ plannedWeightKg: null, plannedReps: null });
    // вес 0 по плану — своим весом: это план, а не «нет»
    expect(restoredSetPlan({ id: UUID, plannedWeight: 0, plannedReps: 12 })).toEqual({ plannedWeightKg: 0, plannedReps: 12 });
  });
});

describe('restoredExercisePlan', () => {
  it('вернувшееся упражнение — запас, диапазон и темп', () => {
    expect(restoredExercisePlan({ id: UUID, targetRpe: 8, repsMin: 8, repsMax: 10, tempo: '3-1-1-0' }))
      .toEqual({ plannedRpe: 8, plannedRepsMin: 8, plannedRepsMax: 10, tempo: '3-1-1-0' });
  });

  it('новое с телефона — без плана', () => {
    expect(restoredExercisePlan({ id: 'we_ab12cd', targetRpe: 8, repsMin: 8, repsMax: 10 })).toBeNull();
  });

  it('мусор — «плана нет», а не ноль', () => {
    expect(restoredExercisePlan({ id: UUID, targetRpe: Number.NaN, repsMin: null, repsMax: Number.NaN, tempo: '  ' }))
      .toEqual({ plannedRpe: null, plannedRepsMin: null, plannedRepsMax: null, tempo: null });
    expect(restoredExercisePlan({ id: UUID, targetRpe: 0 })!.plannedRpe).toBeNull();
    // низ выше верха — не диапазон
    expect(restoredExercisePlan({ id: UUID, repsMin: 12, repsMax: 8 })).toEqual(expect.objectContaining({ plannedRepsMin: null, plannedRepsMax: 8 }));
  });
});
