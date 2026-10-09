import { describe, it, expect } from 'vitest';
import { loadCorridor } from './load-corridor.js';

const w = (sets: number[]) => sets.map((s, i) => ({ start: `2026-08-${String(i + 1).padStart(2, '0')}`, sets: s }));

describe('коридор нагрузки', () => {
  it('ровная нагрузка — в коридоре', () => {
    const r = loadCorridor(w([40, 42, 38, 40, 41, 10]));
    expect(r.verdict).toBe('in');
    expect(r.week?.sets).toBe(41);
    expect(r.weeks[4]!.low).toBe(32);
    expect(r.weeks[4]!.high).toBe(52);
  });
  it('прошлая неделя сильно выше — «выше коридора»', () => {
    expect(loadCorridor(w([40, 40, 40, 40, 70, 5])).verdict).toBe('above');
  });
  it('идущая неделя уже перебрала — говорим сразу', () => {
    const r = loadCorridor(w([40, 40, 40, 40, 40, 60]));
    expect(r.verdict).toBe('above');
    expect(r.week?.sets).toBe(60);
  });
  it('мало — ниже коридора; истории мало — коридор строится', () => {
    expect(loadCorridor(w([40, 40, 40, 40, 20, 0])).verdict).toBe('below');
    expect(loadCorridor(w([0, 0, 0, 0, 30, 10])).verdict).toBe('building');
    expect(loadCorridor(w([0, 0, 0, 0, 0, 0])).verdict).toBe('none');
  });
});
