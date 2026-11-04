import { describe, expect, it } from 'vitest';
import { SET_TYPE_FACTOR, computeReadiness } from './fatigue.js';

describe('разминка и усталость', () => {
  it('разминка не даёт усталости', () => {
    expect(SET_TYPE_FACTOR.warmup).toBe(0);
    const base = { contributions: { chest: 1 }, rpe: 8, reps: 8, daysSince: 0 };
    const onlyWarm = computeReadiness([{ ...base, setType: 'warmup' }]);
    const working = computeReadiness([{ ...base, setType: 'working' }]);
    expect(onlyWarm.chest ?? 100).toBe(100);
    expect(working.chest).toBeLessThan(100);
  });
});
