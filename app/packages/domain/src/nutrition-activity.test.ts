import { describe, expect, it } from 'vitest';
import { nutritionTargets, proteinWeightKg } from './nutrition.js';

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

describe('нормы по исследованиям (15.10.2026)', () => {
  it('белок при лишнем весе — на скорректированный вес', () => {
    expect(proteinWeightKg(70, 180)).toBe(70);
    // ИМТ 25 при 182 см — 82,8 кг; плюс треть лишнего
    expect(Math.round(proteinWeightKg(120, 182))).toBe(95);
    const big = nutritionTargets({ weightKg: 120, heightCm: 182, sex: 'male', age: 35, activity: 'sedentary', goal: 'loss' });
    expect(big.protein).toBe(190); // было 216
  });
  it('похудение — 2 г белка на кг, набор — 1,8', () => {
    const base = { weightKg: 62, heightCm: 168, sex: 'female' as const, age: 30, activity: 'light' as const };
    expect(nutritionTargets({ ...base, goal: 'loss' }).protein).toBe(124);
    expect(nutritionTargets({ ...base, goal: 'gain' }).protein).toBe(112);
  });
  it('жиры — в норме 20–35 % калорий и у полных людей', () => {
    for (const kg of [55, 90, 120]) {
      const t = nutritionTargets({ weightKg: kg, heightCm: 168, sex: 'female', age: 40, activity: 'sedentary', goal: 'loss', pace: 'fast' });
      const share = (t.fat * 9) / t.kcal;
      expect(share).toBeGreaterThanOrEqual(0.2);
      expect(share).toBeLessThanOrEqual(0.35);
      expect(t.carbs).toBeGreaterThan(100);
    }
  });
  it('темп в кг — по дефициту этого человека', () => {
    const t = nutritionTargets({ weightKg: 55, heightCm: 160, sex: 'female', age: 25, activity: 'sedentary', goal: 'loss', pace: 'moderate' });
    expect(t.kgPerWeek).toBeLessThan(0);
    expect(t.kgPerWeek).toBeCloseTo(((t.kcal - t.tdee) * 7) / 7700, 1);
    expect(Math.abs(t.kgPerWeek)).toBeLessThan(0.4); // раньше на экране стояло «~0,5 кг в неделю»
    expect(nutritionTargets({ weightKg: 70, heightCm: 178, sex: 'male', age: 22, goal: 'gain' }).kgPerWeek).toBeGreaterThan(0);
  });
});

