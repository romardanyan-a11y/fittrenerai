import { describe, it, expect } from 'vitest';
import { birthdayInfo, yearsRu } from './birthdays.js';

describe('дни рождения', () => {
  it('сегодня, завтра, уже прошёл в этом году', () => {
    expect(birthdayInfo('1990-09-24', '2026-09-24')).toEqual({ daysUntil: 0, turns: 36 });
    expect(birthdayInfo('1990-09-25', '2026-09-24')).toEqual({ daysUntil: 1, turns: 36 });
    expect(birthdayInfo('1990-09-23', '2026-09-24')).toEqual({ daysUntil: 364, turns: 37 });
  });
  it('через Новый год', () => {
    expect(birthdayInfo('2000-01-02', '2026-12-31')).toEqual({ daysUntil: 2, turns: 27 });
  });
  it('29 февраля в невисокосный год — 28-го', () => {
    expect(birthdayInfo('2000-02-29', '2027-02-28')).toEqual({ daysUntil: 0, turns: 27 });
    expect(birthdayInfo('2000-02-29', '2028-02-28')).toEqual({ daysUntil: 1, turns: 28 });
  });
  it('мусор и будущее — без ответа', () => {
    expect(birthdayInfo(null, '2026-09-24')).toBeNull();
    expect(birthdayInfo('завтра', '2026-09-24')).toBeNull();
    expect(birthdayInfo('2030-01-01', '2026-09-24')).toBeNull();
  });
  it('«1 января» из возраста в анкете — не день рождения', () => {
    expect(birthdayInfo('1996-01-01', '2026-01-01')).toBeNull();
    expect(birthdayInfo('1996-01-01', '2026-12-30')).toBeNull();
  });
  it('склонение лет', () => {
    expect([1, 2, 5, 11, 21, 22, 25, 30].map(yearsRu)).toEqual(['1 год', '2 года', '5 лет', '11 лет', '21 год', '22 года', '25 лет', '30 лет']);
  });
});
