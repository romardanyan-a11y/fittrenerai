import { describe, expect, it } from 'vitest';
import { adaptProgram, applyAdapt, type AdaptInput } from './program-adapt.js';
import { nextPlannedDay } from './program-engine.js';

const NOW = Date.parse('2026-11-03T12:00:00Z');
const ex = (exerciseId: string, weightKg: number, reps = 10) => ({ exerciseId, name: exerciseId, reps, weightKg, targetRpe: 8 });
// два дня на грудь и один на ноги: грудь подряд ставить нельзя
const days = [
  { title: 'А: грудь', exercises: [ex('bench', 50)] },
  { title: 'Б: грудь и плечи', exercises: [ex('press', 30)] },
  { title: 'В: ноги', exercises: [ex('squat', 80)] },
  { title: 'Г: руки', exercises: [ex('curl', 10)] },
];
const weeks = [1, 2, 3].map((week) => ({ week, days }));
const muscles: Record<string, string[]> = { bench: ['chest'], press: ['chest', 'shoulders'], squat: ['quads'], curl: ['biceps'] };
const base: AdaptInput = {
  weeks, lastDone: null, doneDays: [], weekdays: [0, 2, 3], optionalDays: [4], startWeekday: 0,
  musclesOf: (id) => ({ primary: muscles[id] ?? [], secondary: [] }), history: {}, notes: [], nowMs: NOW,
};

describe('adaptProgram', () => {
  it('просит столько дней, сколько обязательных тренировок', () => {
    const p = adaptProgram({ ...base, weekdays: [1, 2] });
    expect(p.ok).toBe(false);
    expect(p.needDays).toBe(3);
  });
  it('вс, вт, ср: тренировки на грудь не ставит подряд', () => {
    const p = adaptProgram(base);
    expect(p.ok).toBe(true);
    const tue = p.slots.find((s) => s.weekday === 2)!.day;
    const wed = p.slots.find((s) => s.weekday === 3)!.day;
    // вт и ср идут подряд, между ними обязательно ноги
    expect([tue, wed]).toContain(3);
    expect(p.warnings).toEqual([]);
  });
  it('предупреждает, когда развести мышцы не выходит', () => {
    const same = [{ title: 'А', exercises: [ex('bench', 50)] }, { title: 'Б', exercises: [ex('press', 30)] }];
    const p = adaptProgram({ ...base, weeks: [{ week: 1, days: same }], weekdays: [2, 3], optionalDays: [] });
    expect(p.warnings.length).toBe(1);
    expect(p.warnings[0]).toMatch(/вт и ср подряд/);
  });
  it('поднимает вес, когда план отстал от последней тренировки', () => {
    const p = adaptProgram({ ...base, history: { bench: [{ at: '2026-11-01T10:00:00Z', weight: 60, reps: 10, rpe: null }] } });
    const w = p.weights.find((x) => x.exerciseId === 'bench')!;
    expect(w.fromKg).toBe(50);
    expect(w.toKg).toBeGreaterThan(50);
    expect(w.toKg).toBeLessThanOrEqual(62.5);
  });
  it('опускает вес, когда план тяжёл', () => {
    const p = adaptProgram({ ...base, history: { bench: [{ at: '2026-11-01T10:00:00Z', weight: 40, reps: 8, rpe: 9.5 }] } });
    expect(p.weights.find((x) => x.exerciseId === 'bench')!.toKg).toBeLessThan(50);
  });
  it('заметка про боль запрещает прибавку и попадает в подсказки', () => {
    const p = adaptProgram({
      ...base,
      history: { bench: [{ at: '2026-11-01T10:00:00Z', weight: 60, reps: 10, rpe: null }] },
      notes: [{ exerciseId: 'bench', name: 'Жим', text: 'плечо щёлкает', at: '2026-11-01T10:00:00Z' }],
    });
    expect(p.weights.find((x) => x.exerciseId === 'bench')).toBeUndefined();
    expect(p.tips.join(' ')).toMatch(/плечо щёлкает/);
  });
  it('старую историю не считает: 45 дней — данные устарели', () => {
    const p = adaptProgram({ ...base, history: { bench: [{ at: '2026-08-01T10:00:00Z', weight: 90, reps: 10, rpe: null }] } });
    expect(p.weights).toEqual([]);
  });
  it('разгрузочную неделю не берёт за основу сравнения', () => {
    const deload = [{ week: 1, phase: 'deload', days: [{ title: 'А', exercises: [ex('bench', 30)] }] }, { week: 2, days: [{ title: 'А', exercises: [ex('bench', 58)] }] }];
    const p = adaptProgram({ ...base, weeks: deload, weekdays: [1], optionalDays: [], history: { bench: [{ at: '2026-11-01T10:00:00Z', weight: 60, reps: 10, rpe: 8 }] } });
    expect(p.weights).toEqual([]);
  });
});

describe('applyAdapt', () => {
  it('сделанные недели не трогает, будущие переставляет, Г остаётся по желанию', () => {
    const input = { ...base, lastDone: { week: 1, day: 3 }, doneDays: ['1:1', '1:2', '1:3'] };
    const p = adaptProgram(input);
    expect(p.fromWeek).toBe(2);
    const out = applyAdapt(weeks, p, [4], []);
    expect(out[0]!.days.map((d) => d.title)).toEqual(days.map((d) => d.title));
    expect(out[1]!.days.map((d) => d.title)).toEqual([...p.order.map((d) => days[d - 1]!.title), 'Г: руки']);
    expect((out[1]!.days[3] as { optional?: boolean }).optional).toBe(true);
    // следующая по порядку — первый день новой недели, а не Г
    expect(nextPlannedDay(out, input.lastDone, input.doneDays)).toEqual({ week: 2, day: 1 });
  });
  it('в начатой неделе сделанный день остаётся на месте', () => {
    const input = { ...base, lastDone: { week: 1, day: 1 }, doneDays: ['1:1'] };
    const p = adaptProgram(input);
    const out = applyAdapt(weeks, p, [4], []);
    expect(out[0]!.days[0]!.title).toBe('А: грудь');
    expect(out[0]!.days.map((d) => d.title).sort()).toEqual(days.map((d) => d.title).sort());
    expect(p.fromWeek).toBe(2);
  });
  it('веса меняет только впереди', () => {
    const p = adaptProgram({ ...base, lastDone: { week: 1, day: 3 }, doneDays: ['1:1', '1:2', '1:3'] });
    const out = applyAdapt(weeks, p, [4], [{ exerciseId: 'bench', name: 'bench', fromKg: 50, toKg: 60, why: '' }]);
    const bench = (w: number) => out[w]!.days.flatMap((d) => d.exercises).find((e) => e.exerciseId === 'bench')!.weightKg;
    expect(bench(0)).toBe(50);
    expect(bench(1)).toBe(60);
  });
});
