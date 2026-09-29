import { describe, expect, it } from 'vitest';
import { nutritionTargets } from './nutrition.js';

describe('nutritionTargets — активность вне зала', () => {
  const base = { weightKg: 80, heightCm: 180, sex: 'male' as const, age: 30 };
  it('без ответа — прежний коэффициент 1,5', () => {
    // BMR = 800 + 1125 − 150 + 5 = 1780; × 1,5 = 2670
    expect(nutritionTargets(base).kcal).toBe(2670);
  });
  it('сидячая работа — меньше, физический труд — больше', () => {
    expect(nutritionTargets({ ...base, activity: 'sedentary' }).kcal).toBe(2490);
    expect(nutritionTargets({ ...base, activity: 'heavy' }).kcal).toBe(3200);
  });
});
