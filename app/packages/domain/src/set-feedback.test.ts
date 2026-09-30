import { describe, it, expect } from 'vitest';
import { setFeedback, techniqueCues, type SetFeedbackInput } from './set-feedback.js';

const base: SetFeedbackInput = {
  weight: 60, reps: 8, rpe: null, timed: false, plannedReps: 8, targetRpe: 8, tempo: '2-0-1-0',
  prev: { weight: 60, reps: 8 }, best: 90, compound: true, setIndex: 1,
};

describe('подсказка после подхода', () => {
  it('рекорд — по максимуму на раз, с прошлым рекордом в пояснении', () => {
    const f = setFeedback({ ...base, weight: 80, reps: 6, best: 90 });
    expect(f.kind).toBe('record');
    expect(f.title).toContain('рекорд');
  });
  it('лучше прошлого раза: 62,5 × 8 против 60 × 8', () => {
    const f = setFeedback({ ...base, weight: 62.5, best: 200 });
    expect(f).toMatchObject({ kind: 'better' });
    expect(f.title).toContain('+3,2 кг'); // 62,5 × 8 ≈ 79,2 на раз, 60 × 8 = 76
  });
  it('меньше прошлого — поддержка, а не упрёк', () => {
    expect(setFeedback({ ...base, weight: 50, plannedReps: null, best: 200 }).kind).toBe('less');
  });
  it('недобор повторов — совет облегчить следующий', () => {
    expect(setFeedback({ ...base, reps: 5, best: 200 })).toMatchObject({ kind: 'short', title: '5 из 8 — вес тяжеловат' });
  });
  it('отказ при запасе по плану', () => {
    expect(setFeedback({ ...base, rpe: 10, best: 200 }).kind).toBe('failure');
  });
  it('ровно как в прошлый раз — подсказка по технике, по кругу', () => {
    const a = setFeedback({ ...base, best: 200, setIndex: 1 });
    const b = setFeedback({ ...base, best: 200, setIndex: 2 });
    expect(a.kind).toBe('cue');
    expect(a.hint).not.toBe(b.hint);
  });
  it('без веса и на время — повторы и секунды', () => {
    expect(setFeedback({ ...base, weight: 0, reps: 12, prev: { weight: 0, reps: 10 }, best: 11 }).kind).toBe('record');
    expect(setFeedback({ ...base, weight: 0, reps: 11, prev: { weight: 0, reps: 10 }, best: 15 }).kind).toBe('better');
    expect(setFeedback({ ...base, weight: 0, timed: true, reps: 60, prev: null, best: 45 }).title).toBe('Рекорд: 60 с!');
  });
  it('подсказки по технике — из темпа и запаса плана', () => {
    const c = techniqueCues({ tempo: '3-1-1-0', targetRpe: 8, compound: true });
    expect(c[0]).toContain('Опускай 3 секунды');
    expect(c.some((x) => x.includes('Пауза 1 с'))).toBe(true);
    expect(c.some((x) => x.includes('Оставь 2 повтора в запасе'))).toBe(true);
    expect(techniqueCues({ tempo: '2-0-X-0', targetRpe: 10, compound: false }).some((x) => x.includes('до отказа'))).toBe(true);
  });
});
