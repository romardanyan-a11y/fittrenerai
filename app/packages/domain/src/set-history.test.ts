import { describe, it, expect } from 'vitest';
import { bestOfSession, historyBySession, pickPrev } from './set-history.js';
import { e1rm } from './e1rm.js';

const d = (day: number) => new Date(Date.UTC(2026, 10, day, 12));

describe('История упражнения: подходы без веса тоже в счёт', () => {
  it('подтягивания своим весом — три тренировки, свежая первой', () => {
    const h = historyBySession([
      { sessionKey: 'a', at: d(1), weight: 0, reps: 8 },
      { sessionKey: 'a', at: d(1), weight: 0, reps: 7 },
      { sessionKey: 'b', at: d(3), weight: 0, reps: 10 },
      { sessionKey: 'c', at: d(5), weight: 0, reps: 9 },
    ]);
    expect(h.sessions).toHaveLength(3);
    expect(h.sessions.map((s) => s.reps)).toEqual([9, 10, 8]);
    expect(h.sessions.every((s) => s.weight === 0 && s.e1rm === 0)).toBe(true);
    expect(h.bestE1rm).toBeNull();
  });

  it('планка: лучший подход тренировки — больше секунд', () => {
    const h = historyBySession([
      { sessionKey: 'a', at: d(1), weight: 0, reps: 45 },
      { sessionKey: 'a', at: d(1), weight: 0, reps: 60 },
    ]);
    expect(h.sessions).toEqual([{ at: d(1), weight: 0, reps: 60, e1rm: 0 }]);
  });

  it('смешанная тренировка: подход с весом сильнее', () => {
    const h = historyBySession([
      { sessionKey: 'a', at: d(1), weight: 0, reps: 12 },
      { sessionKey: 'a', at: d(1), weight: 10, reps: 6 },
    ]);
    expect(h.sessions[0]).toMatchObject({ weight: 10, reps: 6 });
    expect(h.bestE1rm).toBe(Math.round(e1rm(10, 6)));
  });

  it('подходы без повторов отбрасываются', () => {
    const h = historyBySession([
      { sessionKey: 'a', at: d(1), weight: 0, reps: 0 },
      { sessionKey: 'b', at: d(2), weight: 40, reps: 0 },
    ]);
    expect(h.sessions).toEqual([]);
    expect(h.bestE1rm).toBeNull();
  });

  it('весовые не изменились: 60×10 сильнее 70×3', () => {
    const h = historyBySession([
      { sessionKey: 'a', at: d(1), weight: 70, reps: 3 },
      { sessionKey: 'a', at: d(1), weight: 60, reps: 10 },
    ]);
    expect(h.sessions[0]).toMatchObject({ weight: 60, reps: 10 });
    expect(h.bestE1rm).toBe(Math.round(e1rm(60, 10)));
  });
});

describe('bestOfSession', () => {
  it('подход с весом не уступает подходу без веса даже при меньших повторах', () => {
    expect(bestOfSession({ weight: 5, reps: 3 }, { weight: 0, reps: 30 })).toEqual({ weight: 5, reps: 3 });
    expect(bestOfSession({ weight: 0, reps: 30 }, { weight: 5, reps: 3 })).toEqual({ weight: 5, reps: 3 });
  });
});

describe('pickPrev: «в прошлый раз»', () => {
  it('без опции подходы без веса не дают «прошлого» — рекорды и анализ как раньше', () => {
    expect(pickPrev([{ weight: 0, reps: 8 }, { weight: 0, reps: 10 }])).toBeNull();
  });
  it('с опцией — лучший подход без веса', () => {
    expect(pickPrev([{ weight: 0, reps: 8 }, { weight: 0, reps: 10 }], { bodyweight: true })).toEqual({ weight: 0, reps: 10, e1rm: 0 });
  });
  it('есть подход с весом — он, с опцией и без', () => {
    const rows = [{ weight: 0, reps: 15 }, { weight: 10, reps: 6 }];
    const want = { weight: 10, reps: 6, e1rm: e1rm(10, 6) };
    expect(pickPrev(rows)).toEqual(want);
    expect(pickPrev(rows, { bodyweight: true })).toEqual(want);
  });
  it('подход 0×0 не считается', () => {
    expect(pickPrev([{ weight: 0, reps: 0 }], { bodyweight: true })).toBeNull();
  });
});
