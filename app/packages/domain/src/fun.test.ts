import { describe, it, expect } from 'vitest';
import { tonnageComparison, workoutFacts } from './fun.js';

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


describe('факты об итоге тренировки — только из настоящих цифр', () => {
  const h = (daysAgo: number, tonnageKg: number, minutes: number | null = 50, sets = 12) => ({ daysAgo, tonnageKg, minutes, sets });
  it('рекорд тоннажа за месяц и самая долгая за две недели', () => {
    const facts = workoutFacts({ tonnageKg: 7000, minutes: 70, sets: 14 }, [h(3, 5000), h(7, 6000), h(20, 6500)], 3);
    expect(facts).toEqual(['Самый большой тоннаж за месяц', 'Самая долгая тренировка за две недели']);
  });
  it('первая вообще и возвращение после перерыва', () => {
    expect(workoutFacts({ tonnageKg: 100, minutes: 30, sets: 5 }, [], 0)).toEqual(['Первая тренировка — начало положено']);
    expect(workoutFacts({ tonnageKg: 100, minutes: 30, sets: 5 }, [], 12)).toEqual(['Первая тренировка за месяц — с возвращением!']);
  });
  it('обычная тренировка — без фактов (не выдумываем)', () => {
    expect(workoutFacts({ tonnageKg: 4000, minutes: 40, sets: 10 }, [h(3, 5000), h(7, 6000), h(20, 6500)], 3)).toEqual([]);
  });
});
