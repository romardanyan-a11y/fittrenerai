import { describe, it, expect } from 'vitest';
import { duelVerdict, duelScore, duelOverall } from './duel.js';

describe('Пунктир: сегодня против прошлого раза', () => {
  it('больше чем на 1 % — впереди, меньше — позади, в пределах — вровень', () => {
    expect(duelVerdict(60, 56.7)).toBe('win');
    expect(duelVerdict(56.7, 56.7)).toBe('tie');
    expect(duelVerdict(57, 56.7)).toBe('tie');
    expect(duelVerdict(50, 56.7)).toBe('loss');
  });
  it('счёт по упражнениям и общий итог', () => {
    const s = duelScore(['win', 'win', 'tie', 'loss', 'first']);
    expect(s).toEqual({ win: 2, tie: 1, loss: 1, first: 1 });
    expect(duelOverall(s)).toBe('win');
    expect(duelOverall(duelScore(['win', 'loss']))).toBe('tie');
    expect(duelOverall(duelScore(['loss', 'tie']))).toBe('loss');
  });
  it('первая тренировка: сравнивать не с чем', () => {
    expect(duelOverall(duelScore(['first', 'first']))).toBe('first');
    expect(duelOverall(duelScore([]))).toBe('first');
  });
});
