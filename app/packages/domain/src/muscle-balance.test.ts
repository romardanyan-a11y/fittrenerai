import { describe, expect, it } from 'vitest';
import { muscleBalance } from './muscle-balance.js';

const norm = { chest: 12, back: 12, quads: 12, hamstrings: 12, glutes: 12, side_delts: 12, biceps: 8, triceps: 8, calves: 8, rear_delts: 8, front_delts: 8 };
const weeks = (w: Record<string, number>, n = 4) => Array.from({ length: n }, () => ({ ...w }));
const row = (r: ReturnType<typeof muscleBalance>, m: string) => r.rows.find((x) => x.muscle === m);

describe('muscleBalance', () => {
  it('среднее за недели и статус против нормы', () => {
    const r = muscleBalance([{ ...norm, chest: 8 }, { ...norm, chest: 12 }, { ...norm, chest: 10 }, { ...norm, chest: 10 }], { level: 'intermediate' });
    expect(row(r, 'chest')).toEqual({ muscle: 'chest', name: 'грудь', setsPerWeek: 10, status: 'ok' }); // норма 10–16, средняя граница входит
    expect(row(r, 'back')!.status).toBe('ok');
    expect(r.advice).toBeNull();
  });

  it('ниже нормы — low, выше — high, граница — ok', () => {
    const r = muscleBalance(weeks({ ...norm, chest: 9.9, back: 16, quads: 16.5 }), { level: 'intermediate' });
    expect(row(r, 'chest')!.status).toBe('low');
    expect(row(r, 'back')!.status).toBe('ok');
    expect(row(r, 'quads')!.status).toBe('high');
  });

  it('норма зависит от уровня', () => {
    const w = weeks({ ...norm, chest: 9 });
    expect(row(muscleBalance(w, { level: 'beginner' }), 'chest')!.status).toBe('ok'); // 8–12
    expect(row(muscleBalance(w, { level: 'advanced' }), 'chest')!.status).toBe('low'); // 12–20
    expect(row(muscleBalance(w), 'chest')!.status).toBe('low'); // по умолчанию средний: 10–16
  });

  it('берёт широчайшие как спину, а передняя дельта без нижней нормы', () => {
    const r = muscleBalance(weeks({ ...norm, back: 6, lats: 6, front_delts: 3 }), { level: 'intermediate' });
    expect(row(r, 'back')!.setsPerWeek).toBe(12);
    expect(row(r, 'front_delts')!.status).toBe('ok');
  });

  it('толкай/тяни: 1,5 не отмечаем, выше — отмечаем', () => {
    const base = { chest: 15, triceps: 0, front_delts: 0, back: 10, biceps: 0, rear_delts: 0 };
    const ok = muscleBalance(weeks({ ...norm, ...base }), {});
    expect(ok.pushPull).toBe(1.5);
    expect(ok.pushPullOff).toBe(false);
    const off = muscleBalance(weeks({ ...norm, ...base, chest: 16 }), {});
    expect(off.pushPull).toBe(1.6);
    expect(off.pushPullOff).toBe(true);
  });

  it('толкай/тяни: 0,67 не отмечаем, ниже — отмечаем', () => {
    const base = { triceps: 0, front_delts: 0, biceps: 0, rear_delts: 0 };
    expect(muscleBalance(weeks({ ...norm, ...base, chest: 10, back: 15 }), {}).pushPullOff).toBe(false); // 0,67
    const low = muscleBalance(weeks({ ...norm, ...base, chest: 10, back: 16 }), {}); // 0,63
    expect(low.pushPull).toBe(0.63);
    expect(low.pushPullOff).toBe(true);
  });

  it('считает жимы и тяги вместе с помогающими мышцами', () => {
    // жимы: 10 + 5 + 5 = 20; тяги: 10 + 5 + 5 = 20
    const r = muscleBalance(weeks({ chest: 10, triceps: 5, front_delts: 5, back: 10, biceps: 5, rear_delts: 5 }), {});
    expect(r.pushPull).toBe(1);
  });

  it('перед/зад бедра: 2 не отмечаем, выше — отмечаем', () => {
    expect(muscleBalance(weeks({ ...norm, quads: 16, hamstrings: 8 }), {}).quadHamOff).toBe(false);
    const off = muscleBalance(weeks({ ...norm, quads: 17, hamstrings: 8 }), {});
    expect(off.quadHam).toBe(2.13);
    expect(off.quadHamOff).toBe(true);
  });

  it('совет один — про самый большой недобор в подходах', () => {
    // ягодицы 4 при норме от 10 — недобор 6; бицепс 2 при норме от 6 — недобор 4
    const r = muscleBalance(weeks({ ...norm, glutes: 4, biceps: 2 }), { level: 'intermediate' });
    expect(r.advice).toMatch(/ягодицы/);
    expect(r.advice).toMatch(/норме от 10/);
    expect(r.advice).toMatch(/6 подходов/);
    expect(r.advice).not.toMatch(/бицепс/);
  });

  it('недобора нет, но перекос есть — совет про перекос', () => {
    const r = muscleBalance(weeks({ ...norm, quads: 16, hamstrings: 10, chest: 16, triceps: 12, front_delts: 6, back: 10, biceps: 6, rear_delts: 6 }), {});
    expect(r.pushPullOff).toBe(true);
    expect(r.advice).toMatch(/тяг/);
  });

  it('пустая неделя — пауза, а не недобор', () => {
    const r = muscleBalance([{ ...norm }, {}, { ...norm }, {}], { level: 'intermediate' });
    expect(row(r, 'chest')!.setsPerWeek).toBe(12);
    expect(r.advice).toBeNull();
  });

  it('больше 4 недель — берём последние 4', () => {
    const r = muscleBalance([{ ...norm, chest: 40 }, ...weeks(norm)], {});
    expect(row(r, 'chest')!.setsPerWeek).toBe(12);
  });

  it('нет данных — ничего не утверждаем', () => {
    for (const w of [[], [{}], [{ chest: Number.NaN, back: -3 }]]) {
      expect(muscleBalance(w, {})).toEqual({ rows: [], pushPull: null, pushPullOff: false, quadHam: null, quadHamOff: false, advice: null });
    }
  });

  it('неделя только с незнакомой мышцей — не данные', () => {
    expect(muscleBalance([{ unknown_muscle: 10 }], {}).rows).toEqual([]);
    expect(muscleBalance([{ ...norm }, { unknown_muscle: 10 }], {}).advice).toBeNull();
  });

  it('мусорные значения считаем нулём', () => {
    const r = muscleBalance(weeks({ ...norm, chest: Number.NaN, back: -5, unknown_muscle: 10 }), {});
    expect(row(r, 'chest')!.setsPerWeek).toBe(0);
    expect(row(r, 'back')!.setsPerWeek).toBe(0);
    expect(row(r, 'unknown_muscle')).toBeUndefined();
  });

  it('одна сторона пустая: отношения нет, но перекос виден; при малом объёме — молчим', () => {
    const off = muscleBalance(weeks({ ...norm, back: 0, biceps: 0, rear_delts: 0 }), {});
    expect(off.pushPull).toBeNull();
    expect(off.pushPullOff).toBe(true);
    const small = muscleBalance(weeks({ chest: 2, back: 0 }), {});
    expect(small.pushPullOff).toBe(false);
  });

  it('совет без жаргона и восклицаний', () => {
    const r = muscleBalance(weeks({ ...norm, glutes: 4.5 }), {});
    expect(r.advice).toMatch(/4,5 подхода/);
    expect(r.advice).toMatch(/Добавь/);
    expect(r.advice).not.toMatch(/!/);
  });
});
