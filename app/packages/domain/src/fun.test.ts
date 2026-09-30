import { describe, it, expect } from 'vitest';
import { tonnageComparison } from './fun.js';

describe('тоннаж понятным сравнением', () => {
  it('самый тяжёлый предмет, которого выходит 2–12 штук', () => {
    expect(tonnageComparison(6200)).toEqual({ emoji: '🚗', text: '4 легковушки' });
    expect(tonnageComparison(20_000)).toEqual({ emoji: '🐘', text: '4 слона' });
    expect(tonnageComparison(12_000)).toEqual({ emoji: '🐘', text: '2 слона' });
    expect(tonnageComparison(900)).toEqual({ emoji: '🎹', text: '2 рояля' });
    expect(tonnageComparison(60)).toEqual({ emoji: '🐕', text: '2 лабрадора' });
    expect(tonnageComparison(40_000)).toEqual({ emoji: '🚌', text: '3 автобуса' });
  });
  it('почти ничего не поднято — без сравнения', () => {
    expect(tonnageComparison(0)).toBeNull();
    expect(tonnageComparison(8)).toBeNull();
  });
});
