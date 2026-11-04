import { describe, it, expect } from 'vitest';
import { loadStep, loadStepLabel, stepWeight } from './units.js';

describe('шаг веса в тренировке', () => {
  it('гантели и гири — 1 кг, даже если вес больше десяти', () => {
    expect(loadStep(9, true)).toBe(1);
    expect(loadStep(24, true)).toBe(1);
  });
  it('лёгкие веса до 10 кг — 1 кг: 9 → 10, а не 11,5', () => {
    expect(loadStep(9)).toBe(1);
    expect(stepWeight(9, 1, loadStep(9))).toBe(10);
  });
  it('штанга и тренажёр — 2,5 кг: 42,5 → 45', () => {
    expect(loadStep(42.5)).toBe(2.5);
    expect(stepWeight(42.5, 1, loadStep(42.5))).toBe(45);
  });
  it('десять килограммов — уже блины: 10 → 12,5', () => {
    expect(loadStep(10)).toBe(2.5);
  });
  it('подпись шага для диктора — с запятой', () => {
    expect(loadStepLabel(2.5)).toBe('2,5 кг');
    expect(loadStepLabel(1)).toBe('1 кг');
  });
  it('вниз шаг не уводит в минус', () => {
    expect(stepWeight(1, -1, 2.5)).toBe(0);
  });
});
