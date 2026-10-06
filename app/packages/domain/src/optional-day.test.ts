import { describe, it, expect } from 'vitest';
import { isOptionalDay, requiredDaysPerWeek } from './program-engine.js';

describe('день «по желанию»', () => {
  it('узнаётся по названию', () => {
    expect(isOptionalDay('День D (по желанию): руки и дельты · объём')).toBe(true);
    expect(isOptionalDay('День A: присед, брусья, подтягивания')).toBe(false);
    expect(isOptionalDay('Руки — необязательно')).toBe(true);
  });
  it('обязательных в неделе — без него', () => {
    expect(requiredDaysPerWeek([{ title: 'День A' }, { title: 'День B' }, { title: 'День C' }, { title: 'День D (по желанию)' }])).toBe(3);
  });
});
