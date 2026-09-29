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

describe('темп из анкеты', () => {
  const base = { weightKg: 80, heightCm: 180, sex: 'male' as const, age: 30, activity: 'light' as const };
  it('без ответа — как было (умеренно)', () => {
    expect(nutritionTargets({ ...base, goal: 'loss' }).kcal).toBe(nutritionTargets({ ...base, goal: 'loss', pace: 'moderate' }).kcal);
  });
  it('похудение: спокойно > умеренно > быстрее', () => {
    const k = (pace: 'calm' | 'moderate' | 'fast') => nutritionTargets({ ...base, goal: 'loss', pace }).kcal;
    expect(k('calm')).toBeGreaterThan(k('moderate'));
    expect(k('moderate')).toBeGreaterThan(k('fast'));
  });
  it('набор: быстрее — больше калорий', () => {
    expect(nutritionTargets({ ...base, goal: 'gain', pace: 'fast' }).kcal).toBeGreaterThan(nutritionTargets({ ...base, goal: 'gain', pace: 'calm' }).kcal);
  });
  it('поддержание темп не трогает', () => {
    expect(nutritionTargets({ ...base, goal: 'maintain', pace: 'fast' }).kcal).toBe(nutritionTargets({ ...base, goal: 'maintain' }).kcal);
  });
});

describe('безопасный минимум при похудении', () => {
  it('маленькая женщина с быстрым темпом — не ниже 1200', () => {
    expect(nutritionTargets({ weightKg: 45, heightCm: 150, sex: 'female', age: 50, activity: 'sedentary', goal: 'loss', pace: 'fast' }).kcal).toBe(1200);
  });
  it('мужчина — не ниже 1500', () => {
    expect(nutritionTargets({ weightKg: 55, heightCm: 160, sex: 'male', age: 60, activity: 'sedentary', goal: 'loss', pace: 'fast' }).kcal).toBeGreaterThanOrEqual(1500);
  });
});
