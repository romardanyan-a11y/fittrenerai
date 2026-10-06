import { describe, expect, it } from 'vitest';
import { loadModelFor } from './strength.js';
import { roundForModel, scaleSets, swapLoad } from './swap.js';

const BENCH = loadModelFor({ nameEn: 'Barbell Bench Press', equipment: ['barbell'] })!;
const DB_BENCH = loadModelFor({ nameEn: 'Dumbbell Bench Press', equipment: ['dumbbell'] })!;
const SMITH_BENCH = loadModelFor({ nameEn: 'Smith Machine Bench Press', equipment: ['smith_machine'] })!;
const DB_FLY = loadModelFor({ nameEn: 'Dumbbell Fly', equipment: ['dumbbell'] });
const SQUAT = loadModelFor({ nameEn: 'Barbell Squat', equipment: ['barbell'] })!;
const PUSHUP = loadModelFor({ nameEn: 'Push Up', equipment: [] });
const now = new Date('2026-10-06T12:00:00Z');
const daysAgo = (n: number) => new Date(now.getTime() - n * 86_400_000);

describe('замена упражнения: вес', () => {
  it('модели есть у штанги, гантелей и Смита, у отжиманий — нет', () => {
    expect([BENCH.lift, DB_BENCH.perHand, SMITH_BENCH.lift, PUSHUP]).toEqual(['bench', true, 'bench', null]);
  });

  it('своё тело — без веса, а не старые 80 кг', () => {
    expect(swapLoad({ to: PUSHUP, from: BENCH, fromSet: { weightKg: 80, reps: 8 }, reps: 12, now })).toEqual({ weightKg: null, source: 'none', last: null });
  });

  it('штанга 80 × 8 → гантели: вес на гантель в пропорции упражнений, шаг 2 кг', () => {
    const r = swapLoad({ to: DB_BENCH, from: BENCH, fromSet: { weightKg: 80, reps: 8 }, reps: 8, now });
    expect(r.source).toBe('transfer');
    // 80 × 0,4 = 32 кг на гантель при тех же повторах и запасе
    expect(r.weightKg).toBe(32);
  });

  it('больше повторов в новом — вес ниже', () => {
    const r = swapLoad({ to: SMITH_BENCH, from: BENCH, fromSet: { weightKg: 80, reps: 5 }, reps: 10, now });
    // 80 на 5 (запас 2) → 1ПМ ≈ 101 → Смит 0,92 → на 10 с запасом 2 ≈ 66 → 65
    expect(r.weightKg).toBe(65);
  });

  it('разводка от штанги — не «80 кг на гантель»', () => {
    const r = swapLoad({ to: DB_FLY, from: BENCH, fromSet: { weightKg: 80, reps: 8 }, reps: 12, now });
    expect(r.weightKg).not.toBeNull();
    expect(r.weightKg!).toBeLessThan(25);
  });

  it('между разными движениями — через силовые программы', () => {
    const baselines = { bench: { kg: 100, source: 'coach' }, squat: { kg: 150, source: 'coach' }, deadlift: { kg: 180, source: 'coach' }, ohp: { kg: 60, source: 'coach' }, row: { kg: 80, source: 'coach' } } as const;
    const r = swapLoad({ to: SQUAT, from: BENCH, fromSet: { weightKg: 80, reps: 8 }, reps: 8, baselines, now });
    // 80 на жиме → присед в полтора раза тяжелее
    expect(r.weightKg).toBe(120);
  });

  it('своя история нового упражнения важнее переноса', () => {
    const r = swapLoad({
      to: DB_BENCH, from: BENCH, fromSet: { weightKg: 80, reps: 8 }, reps: 8, now,
      toHistory: [
        { weightKg: 26, reps: 10, date: daysAgo(5) },
        { weightKg: 24, reps: 10, date: daysAgo(5) },
        { weightKg: 30, reps: 6, date: daysAgo(30) },
      ],
    });
    expect(r.source).toBe('history');
    expect(r.last).toEqual({ weightKg: 26, reps: 10, date: daysAgo(5) });
    // 26 × 10 → 1ПМ ≈ 34,7; на 8 с запасом 2 ≈ 26 → 26
    expect(r.weightKg).toBe(26);
  });

  it('старая история (больше 4 месяцев) не в счёт', () => {
    const r = swapLoad({ to: DB_BENCH, from: BENCH, fromSet: { weightKg: 80, reps: 8 }, reps: 8, now, toHistory: [{ weightKg: 40, reps: 8, date: daysAgo(200) }] });
    expect(r.source).toBe('transfer');
  });

  it('без веса в старом и без истории — честно «подбери вес» или по силовым', () => {
    expect(swapLoad({ to: DB_BENCH, from: PUSHUP, fromSet: { weightKg: null, reps: 15 }, reps: 10, now }).weightKg).toBeNull();
    const baselines = { bench: { kg: 100, source: 'coach' }, squat: { kg: 150, source: 'coach' }, deadlift: { kg: 180, source: 'coach' }, ohp: { kg: 60, source: 'coach' }, row: { kg: 80, source: 'coach' } } as const;
    expect(swapLoad({ to: DB_BENCH, from: PUSHUP, fromSet: null, reps: 10, baselines, now }).source).toBe('program');
  });

  it('округление вверх больше чем на 2,5 % — шаг вниз', () => {
    // 31,1 → 32 было бы +2,9 % → 30
    expect(roundForModel(31.1, DB_BENCH)).toBe(30);
    expect(roundForModel(8.6, DB_BENCH)).toBe(8);
    expect(roundForModel(0.4, DB_BENCH)).toBeNull();
  });

  it('разминка и лесенка сохраняются в той же доле', () => {
    expect(scaleSets([40, 60, 80, 80], 80, 32, DB_BENCH.step)).toEqual([16, 24, 32, 32]);
    expect(scaleSets([40, 80], 80, null, null)).toEqual([null, null]);
    expect(scaleSets([null, null], null, 20, DB_BENCH.step)).toEqual([20, 20]);
  });
});
