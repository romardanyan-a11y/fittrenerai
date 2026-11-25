import { describe, it, expect } from 'vitest';
import { buildBenchPlan, planLength, r25, type BenchPlanInput } from './bench-plan.js';

const base: BenchPlanInput = { bw: 80, weight: 100, reps: 5, days: 3, weak: 'middle', pain: 'none', exp: 'y1_3', weeks: null, tier: 'mid' };

describe('система жима', () => {
  it('максимум по Эпли и веса вниз до 2,5', () => {
    const p = buildBenchPlan(base);
    expect(p.e1rm).toBeCloseTo(114.6, 1); // среднее Эпли (116,7) и Бжицки (112,5)
    const h1 = p.weeks[0]!.days[0]!.items[0]!;
    expect(h1).toMatchObject({ name: 'Жим лёжа', sets: 4, reps: '6', kg: 85, main: true }); // 114,6 × 0,75 = 85,9
    expect(r25(36)).toBe(35);
    expect(r25(10)).toBe(20);
  });

  it('длина по уровню и по дате', () => {
    expect(buildBenchPlan({ ...base, tier: 'low' }).weeks).toHaveLength(8);
    expect(buildBenchPlan({ ...base, tier: 'mid' }).weeks).toHaveLength(8);
    expect(buildBenchPlan({ ...base, tier: 'high' }).weeks).toHaveLength(10);
    expect(planLength('high', 12)).toBe(12);
    expect(planLength('high', 6)).toBe(8);
    expect(planLength('low', 16)).toBe(10);
    const p = buildBenchPlan({ ...base, tier: 'high', weeks: 13 });
    expect(p.weeks).toHaveLength(13);
    expect(p.weeks.at(-1)!.kind).toBe('test');
    expect(p.weeks.at(-2)!.kind).toBe('peak');
    // разгрузка — каждая 4-я неделя набора
    expect(p.weeks.filter((x) => x.kind === 'deload').map((x) => x.n)).toEqual([4, 8]);
  });

  it('набор растёт (у волны — внутри волны), пик тяжелее набора', () => {
    for (const tier of ['low', 'mid', 'high'] as const) {
      for (const weeks of [null, 6, 8, 10, 12, 14]) {
        const p = buildBenchPlan({ ...base, tier, weeks });
        const loads = p.weeks.filter((x) => x.kind === 'load').map((x) => x.top);
        if (tier !== 'mid') for (let i = 1; i < loads.length; i++) expect(loads[i]!).toBeGreaterThanOrEqual(loads[i - 1]! - 1e-9);
        const peak = p.weeks.filter((x) => x.kind === 'peak').map((x) => x.top);
        expect(Math.max(...peak)).toBeGreaterThanOrEqual(Math.max(...loads));
      }
    }
  });

  it('дни в неделю', () => {
    for (const days of [2, 3, 4] as const) {
      const p = buildBenchPlan({ ...base, days });
      expect(p.weeks[0]!.days).toHaveLength(days);
      expect(p.weeks.at(-1)!.days).toHaveLength(2); // неделя проверки: лёгкий день и проверка
    }
    const two = buildBenchPlan({ ...base, days: 2 });
    expect(two.weeks[0]!.days[1]!.items.map((i) => i.name)).toContain('Spoto-жим: стоп в 3 см над грудью');
    expect(two.weeks[0]!.days[1]!.items.filter((i) => i.name === 'Жим лёжа')).toHaveLength(1);
  });

  it('боль в плече: без одиночек тяжелее 87,5 % и без брусьев', () => {
    const p = buildBenchPlan({ ...base, tier: 'high', pain: 'shoulder', weak: 'bottom' });
    const all = p.weeks.flatMap((x) => x.days.flatMap((d) => d.items));
    expect(Math.max(...all.filter((i) => i.pct).map((i) => i.pct!))).toBeLessThanOrEqual(0.875);
    expect(all.some((i) => /брусьях/.test(i.name))).toBe(false);
    expect(all.some((i) => /вращения плеча/.test(i.name))).toBe(true);
    expect(p.painNotes.length).toBeGreaterThan(0);
  });

  it('локоть: без французского жима', () => {
    const p = buildBenchPlan({ ...base, weak: 'top', pain: 'elbow' });
    const names = p.weeks.flatMap((x) => x.days.flatMap((d) => d.items.map((i) => i.name)));
    expect(names.some((n) => /Французский/.test(n))).toBe(false);
  });

  it('попытки и ориентир', () => {
    const p = buildBenchPlan({ ...base, weight: 140, reps: 1, tier: 'high', percentile: 80 });
    expect(p.attempts.map((a) => a.kg)).toEqual([127.5, 135, 142.5]);
    expect(p.goal[0]).toBeGreaterThan(140);
    expect(p.goal[1]).toBeGreaterThanOrEqual(p.goal[0]);
  });

  it('сильный жим: ориентир скромный (Рома: 190 при весе 105 → не 220)', () => {
    const one = buildBenchPlan({ ...base, bw: 105, weight: 190, reps: 1, tier: 'high', percentile: 95 });
    expect(one.e1rm).toBe(190);
    expect(one.goal[0]).toBeGreaterThanOrEqual(192.5);
    expect(one.goal[1]).toBeLessThanOrEqual(195);
    const five = buildBenchPlan({ ...base, bw: 105, weight: 190, reps: 5, tier: 'high', percentile: 95 });
    expect(five.e1rm).toBeLessThan(219); // а не 222 по одной формуле Эпли
    expect(five.goal[1]).toBeLessThan(five.e1rm * 1.03);
  });

  it('новичку ориентир заметный', () => {
    const p = buildBenchPlan({ ...base, bw: 80, weight: 50, reps: 5, tier: 'low', percentile: 10 });
    expect(p.goal[1] / p.e1rm).toBeGreaterThan(1.08); // 57,3 → до 62,5
  });

  it('новичку меньше подсобки', () => {
    const p = buildBenchPlan({ ...base, tier: 'low', exp: 'lt1' });
    const acc = p.weeks[0]!.days[0]!.items.filter((i) => !i.kg);
    expect(acc.every((i) => i.sets <= 2)).toBe(true);
  });
});
