import { describe, it, expect } from 'vitest';
import { dayIsOptional, isOptionalDay, nextPlannedDay, requiredDaysPerWeek } from './program-engine.js';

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

describe('nextPlannedDay', () => {
  const days = [{ title: 'А' }, { title: 'Б' }, { title: 'В' }, { title: 'Г', optional: true }];
  const weeks = [{ week: 1, days }, { week: 2, days }];

  it('начинает с первого обязательного', () => {
    expect(nextPlannedDay(weeks, null)).toEqual({ week: 1, day: 1 });
  });
  it('необязательный день пропускает и идёт в следующую неделю', () => {
    expect(nextPlannedDay(weeks, { week: 1, day: 3 }, ['1:1', '1:2', '1:3'])).toEqual({ week: 2, day: 1 });
  });
  it('необязательный сделан раньше обязательного — обязательный не теряется', () => {
    expect(nextPlannedDay(weeks, { week: 1, day: 4 }, ['1:1', '1:4'])).toEqual({ week: 1, day: 2 });
  });
  it('необязательный сделан в конце недели — дальше следующая неделя', () => {
    expect(nextPlannedDay(weeks, { week: 1, day: 4 }, ['1:1', '1:2', '1:3', '1:4'])).toEqual({ week: 2, day: 1 });
  });
  it('день, сделанный не по порядку, не предлагает снова', () => {
    expect(nextPlannedDay(weeks, { week: 1, day: 3 }, ['1:1', '1:3'])).toEqual({ week: 1, day: 2 });
  });
  it('в конце программы идёт по кругу', () => {
    expect(nextPlannedDay(weeks, { week: 2, day: 3 }, ['2:1', '2:2', '2:3'])).toEqual({ week: 1, day: 1 });
  });
  it('считает отмеченный вручную день необязательным', () => {
    expect(dayIsOptional({ title: 'Г', optional: true })).toBe(true);
    expect(requiredDaysPerWeek(days)).toBe(3);
  });
});
