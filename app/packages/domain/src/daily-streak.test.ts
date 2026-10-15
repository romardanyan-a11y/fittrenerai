import { describe, it, expect } from 'vitest';
import { dailyStreak, STREAK_MILESTONES } from './daily-streak.js';

const days = (from: string, n: number) => Array.from({ length: n }, (_, i) => new Date(Date.parse(`${from}T12:00:00Z`) + i * 86_400_000).toISOString().slice(0, 10));

describe('серия активных дней', () => {
  it('подряд — растёт; сегодня не отмечено — не сгорает', () => {
    const s = dailyStreak({ active: days('2026-10-01', 5), today: '2026-10-06' });
    expect(s.current).toBe(5);
    expect(s.todayDone).toBe(false);
    expect(s.week.at(-1)!.state).toBe('today');
  });
  it('пропуск без заморозки — серия с нуля', () => {
    const s = dailyStreak({ active: ['2026-10-01', '2026-10-02', '2026-10-04'], today: '2026-10-04' });
    expect(s.current).toBe(1);
    expect(s.best).toBe(2);
  });
  it('за 7 дней — заморозка, она спасает пропуск', () => {
    const a = [...days('2026-10-01', 7), '2026-10-09'];
    const s = dailyStreak({ active: a, today: '2026-10-09' });
    expect(s.current).toBe(8);
    expect(s.freezes).toBe(0);
    expect(s.week.find((d) => d.date === '2026-10-08')!.state).toBe('frozen');
  });
  it('заморозок не больше двух', () => {
    const s = dailyStreak({ active: days('2026-09-01', 30), today: '2026-09-30' });
    expect(s.freezes).toBe(2);
  });
  it('пауза (болею) не рвёт серию', () => {
    const s = dailyStreak({
      active: ['2026-10-01', '2026-10-02', '2026-10-06'],
      today: '2026-10-06',
      pauses: [{ from: '2026-10-03', until: '2026-10-05', reason: 'sick' }],
    });
    expect(s.current).toBe(3);
  });
  it('ближайший рубеж', () => {
    expect(dailyStreak({ active: days('2026-10-01', 5), today: '2026-10-05' }).nextMilestone).toBe(7);
    expect(STREAK_MILESTONES[0]).toBe(3);
  });
});
