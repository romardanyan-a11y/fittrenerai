import { describe, it, expect } from 'vitest';
import { weekReview, reviewWeekStart, reviewCardVisible } from './week-review.js';
import type { MomentumWorkout } from './momentum.js';

const bench = (date: string, weight: number, reps = 8): MomentumWorkout => ({
  date,
  exercises: [{ exerciseId: 'bench', name: 'Жим лёжа', sets: [{ weight, reps, done: true }, { weight, reps, done: true }] }],
});

describe('Итоги недели', () => {
  it('какую неделю разбираем: в воскресенье — идущую, иначе — прошлую', () => {
    expect(reviewWeekStart('2026-10-25')).toBe('2026-10-19'); // вс
    expect(reviewWeekStart('2026-10-26')).toBe('2026-10-19'); // пн
    expect(reviewWeekStart('2026-10-22')).toBe('2026-10-12'); // чт
  });
  it('карточка — с понедельника по среду: в воскресенье неделя ещё идёт', () => {
    expect(reviewCardVisible('2026-10-25')).toBe(false); // вс
    expect(reviewCardVisible('2026-10-26')).toBe(true); // пн
    expect(reviewCardVisible('2026-10-28')).toBe(true); // ср
    expect(reviewCardVisible('2026-10-29')).toBe(false); // чт
  });
  it('разбирать нечего — null', () => {
    expect(weekReview([], '2026-10-19', 3)).toBeNull();
  });
  it('рост к лучшему за 4 недели до — в «выросло», неделя по плану — «great»', () => {
    const w = [bench('2026-10-01', 60), bench('2026-10-08', 60), bench('2026-10-20', 65), bench('2026-10-22', 62.5), bench('2026-10-24', 60)];
    const r = weekReview(w, '2026-10-19', 3)!;
    expect(r.workouts).toBe(3);
    expect(r.verdict).toBe('great');
    expect(r.gains[0]).toMatchObject({ exerciseId: 'bench', best: { weight: 65, reps: 8 } });
    expect(r.gains[0]!.gainKg).toBeGreaterThanOrEqual(1);
    expect(r.stalls).toEqual([]);
    expect(r.sets).toBe(6);
    expect(r.tonnageKg).toBe((65 + 62.5 + 60) * 8 * 2);
  });
  it('три тренировки подряд без роста — «встало» и совет облегчить', () => {
    const w = [bench('2026-09-28', 70), bench('2026-10-05', 70), bench('2026-10-12', 67.5), bench('2026-10-15', 70), bench('2026-10-21', 70)];
    const r = weekReview(w, '2026-10-19', 2)!;
    expect(r.stalls.map((s) => s.exerciseId)).toEqual(['bench']);
    expect(r.tips.some((t) => t.includes('63 кг'))).toBe(true);
    expect(r.verdict).toBe('short');
    expect(r.tips[0]).toMatch(/Было 1 из 2/);
  });
  it('неделя на паузе — не просим догонять', () => {
    const w = [bench('2026-10-08', 60)];
    const r = weekReview(w, '2026-10-19', 3, [{ from: '2026-10-18', until: '2026-10-24', reason: 'sick' }])!;
    expect(r.verdict).toBe('none');
    expect(r.paused).toBe(true);
    expect(r.tips[0]).toMatch(/паузе/);
  });
  it('скачок в 1,3 раза за неделю — не рост, а несопоставимые цифры', () => {
    const w = [bench('2026-10-08', 40), bench('2026-10-20', 60)];
    expect(weekReview(w, '2026-10-19', 1)!.gains).toEqual([]);
  });
  it('тоннаж вырос больше чем на 30 % — совет не добавлять', () => {
    const w = [bench('2026-10-13', 60), bench('2026-10-20', 60), bench('2026-10-22', 60)];
    const r = weekReview(w, '2026-10-19', 2)!;
    expect(r.tips.some((t) => /Нагрузка выросла на 100 %/.test(t))).toBe(true);
  });
});
