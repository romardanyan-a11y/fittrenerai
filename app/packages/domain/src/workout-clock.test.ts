import { describe, it, expect } from 'vitest';
import { workoutClock, resumeAfterIdle, resumedClock } from './workout-clock.js';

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

describe('продолжение на другом устройстве', () => {
  const now = start + 40 * MIN;
  it('секундомер — от старта на сервере, а не с нуля', () => {
    const c = resumedClock({ startedAt: new Date(start).toISOString(), lastActiveAt: new Date(now - 2 * MIN).toISOString() }, now)!;
    expect(workoutClock({ ...c, elapsedSec: 0 }, now).activeSec).toBe(2400);
  });
  it('без отметок простой считается от старта', () => {
    const c = resumedClock({ startedAt: new Date(now - 10 * MIN).toISOString(), lastActiveAt: null }, now)!;
    expect(c).toEqual({ startedAtMs: now - 10 * MIN, lastActiveAtMs: now - 10 * MIN });
  });
  it('часы сервера впереди — в будущее не уходим', () => {
    const c = resumedClock({ startedAt: new Date(now + 5 * MIN).toISOString(), lastActiveAt: new Date(now + 6 * MIN).toISOString() }, now)!;
    expect(c).toEqual({ startedAtMs: now, lastActiveAtMs: now });
  });
  it('нет времени старта — секундомер с нуля', () => {
    expect(resumedClock({ startedAt: null }, now)).toBeUndefined();
  });
});
