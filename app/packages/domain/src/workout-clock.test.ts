import { describe, it, expect } from 'vitest';
import { workoutClock, resumeAfterIdle } from './workout-clock.js';

const MIN = 60_000;
const start = 1_000_000_000_000;

describe('часы тренировки', () => {
  it('идёт: время — от старта до сейчас', () => {
    const c = workoutClock({ startedAtMs: start, lastActiveAtMs: start + 50 * MIN, elapsedSec: 0 }, start + 55 * MIN);
    expect(c).toEqual({ paused: false, endMs: start + 55 * MIN, activeSec: 55 * 60 });
  });
  it('забыли завершить: через 14 часов — стоит на последнем подходе, а не копит часы', () => {
    const c = workoutClock({ startedAtMs: start, lastActiveAtMs: start + 65 * MIN, elapsedSec: 0 }, start + 14 * 60 * MIN);
    expect(c).toEqual({ paused: true, endMs: start + 65 * MIN, activeSec: 65 * 60 });
  });
  it('черновик старой версии без отметки — паузы нет', () => {
    expect(workoutClock({ startedAtMs: start, lastActiveAtMs: null, elapsedSec: 0 }, start + 5 * 60 * MIN).paused).toBe(false);
  });
  it('вернулся после паузы: простой вычитается, секундомер идёт с того же места', () => {
    const st = { startedAtMs: start, lastActiveAtMs: start + 40 * MIN, elapsedSec: 0 };
    const now = start + 100 * MIN;
    const next = resumeAfterIdle(st, now);
    expect(workoutClock({ ...st, ...next }, now).activeSec).toBe(40 * 60);
  });
  it('обычный отдых между подходами начало не сдвигает', () => {
    const st = { startedAtMs: start, lastActiveAtMs: start + 10 * MIN, elapsedSec: 0 };
    expect(resumeAfterIdle(st, start + 14 * MIN).startedAtMs).toBe(start);
  });
});
