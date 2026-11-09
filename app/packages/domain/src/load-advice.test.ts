import { describe, expect, it } from 'vitest';
import { loadAdviceVisible, type LoadAdviceInput } from './load-advice.js';

const base: LoadAdviceInput = {
  recWeight: 55, curWeight: 52.5, prevReps: 8, plannedReps: 8, doneOfEx: 0,
  dismissed: false, dayLighter: false, deload: false,
};

describe('loadAdviceVisible', () => {
  it('обычный случай: 52,5 в подходах, совет 55 — показываем', () => {
    expect(loadAdviceVisible(base)).toBe(true);
  });
  it('человек сам правил вес или нажал «Поставить» — молчим, и после перезагрузки тоже', () => {
    expect(loadAdviceVisible({ ...base, dismissed: true })).toBe(false);
  });
  it('вес уже как в совете — нечего предлагать', () => {
    expect(loadAdviceVisible({ ...base, curWeight: 55 })).toBe(false);
  });
  it('разница больше 25 % — другой снаряд, а не прогрессия', () => {
    expect(loadAdviceVisible({ ...base, recWeight: 70, curWeight: 52.5 })).toBe(false);
    expect(loadAdviceVisible({ ...base, recWeight: 62.5, curWeight: 52.5 })).toBe(true);
  });
  it('повторы плана дальше двух от прошлых — сравнивать нечего', () => {
    expect(loadAdviceVisible({ ...base, prevReps: 8, plannedReps: 12 })).toBe(false);
    expect(loadAdviceVisible({ ...base, prevReps: 8, plannedReps: 10 })).toBe(true);
    expect(loadAdviceVisible({ ...base, prevReps: null })).toBe(false);
  });
  it('после первого подхода, в лёгкий день и на разгрузке — молчим', () => {
    expect(loadAdviceVisible({ ...base, doneOfEx: 1 })).toBe(false);
    expect(loadAdviceVisible({ ...base, dayLighter: true })).toBe(false);
    expect(loadAdviceVisible({ ...base, deload: true })).toBe(false);
  });
  it('нет совета или вес пустой — молчим', () => {
    expect(loadAdviceVisible({ ...base, recWeight: null })).toBe(false);
    expect(loadAdviceVisible({ ...base, curWeight: 0 })).toBe(false);
  });
});
