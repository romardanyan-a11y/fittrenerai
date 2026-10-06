import { describe, expect, it } from 'vitest';
import { isGymDependent, sameGymFor } from './gyms.js';

describe('залы: какие веса зависят от зала', () => {
  it('тренажёры, блоки, Смит и жим ногами — свои в каждом зале', () => {
    expect(isGymDependent({ nameEn: 'Lever Chest Press', equipment: ['machine'] })).toBe(true);
    expect(isGymDependent({ nameEn: 'Cable Row', equipment: ['cable'] })).toBe(true);
    expect(isGymDependent({ nameEn: 'Smith Machine Squat', equipment: ['smith_machine'] })).toBe(true);
    expect(isGymDependent({ nameEn: 'Leg Press', equipment: [] })).toBe(true);
    expect(isGymDependent({ nameEn: 'Lat Pulldown', equipment: [] })).toBe(true);
  });
  it('штанга, гантели, гири и своё тело — общие', () => {
    expect(isGymDependent({ nameEn: 'Bench Press', equipment: ['barbell', 'bench'] })).toBe(false);
    expect(isGymDependent({ nameEn: 'Dumbbell Bench Press', equipment: ['dumbbells', 'bench'] })).toBe(false);
    expect(isGymDependent({ nameEn: 'Kettlebell Swing', equipment: ['kettlebell'] })).toBe(false);
    expect(isGymDependent({ nameEn: 'Push Up', equipment: ['bodyweight'] })).toBe(false);
  });
  it('сравнение: свободные — везде, тренажёры — только в своём зале; без залов — всё как раньше', () => {
    expect(sameGymFor(false, 'a', 'b')).toBe(true);
    expect(sameGymFor(true, 'a', 'b')).toBe(false);
    expect(sameGymFor(true, 'a', 'a')).toBe(true);
    expect(sameGymFor(true, null, undefined)).toBe(true);
  });
});
