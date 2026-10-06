import { describe, it, expect } from 'vitest';
import { habitRecoveryFactor, habitBoostPct, projectReadiness } from './fatigue.js';

describe('привычки ускоряют восстановление', () => {
  it('сон и белок — быстрее, остальное не влияет; не больше чем на 25 %', () => {
    expect(habitRecoveryFactor([])).toBe(1);
    expect(habitRecoveryFactor(['steps', 'creatine'])).toBe(1);
    expect(habitRecoveryFactor(['sleep', 'protein'])).toBeCloseTo(0.88 * 0.94, 5);
    expect(habitRecoveryFactor(['sleep', 'protein', 'water', 'noalc', 'sleep'])).toBe(0.8);
    expect(habitBoostPct(habitRecoveryFactor(['sleep']))).toBe(14);
  });
  it('с привычками мышца к тому же часу восстановлена больше', () => {
    const base = projectReadiness('chest', 40, 1, 1);
    const fast = projectReadiness('chest', 40, 1, habitRecoveryFactor(['sleep', 'protein']));
    expect(fast).toBeGreaterThan(base);
  });
});
