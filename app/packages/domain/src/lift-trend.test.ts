import { describe, expect, it } from 'vitest';
import { liftTrend } from './lift-trend.js';

const at = (d: number) => new Date(Date.UTC(2026, 8, 1 + d)).toISOString().slice(0, 10);
/** Четыре тренировки через 10 дней вокруг 100 кг с заданным ростом, % в месяц: mean = 100. */
const withPct = (pct: number, days = [0, 10, 20, 30]) => days.map((d) => ({ at: at(d), e1rm: 100 + (pct / 30) * (d - 15) }));

describe('liftTrend', () => {
  it('растёт: наклон считается регрессией', () => {
    // 100, 105, 110 через неделю: наклон 5/7 кг в день = 21,43 кг в месяц, среднее 105 → 20,4 %
    const r = liftTrend([{ at: at(0), e1rm: 100 }, { at: at(7), e1rm: 105 }, { at: at(14), e1rm: 110 }]);
    expect(r.verdict).toBe('up');
    expect(r.pctPerMonth).toBe(20.4);
    expect(r.advice).toBeNull();
  });

  it('порог роста: +1,5 % — растёт, +1,4 % — стоит', () => {
    // 99,25 · 99,75 · 100,25 · 100,75 через 10 дней: наклон 0,05 кг в день = 1,5 кг в месяц при среднем 100
    expect(liftTrend([99.25, 99.75, 100.25, 100.75].map((e1rm, i) => ({ at: at(i * 10), e1rm }))).pctPerMonth).toBe(1.5);
    expect(liftTrend(withPct(1.5)).verdict).toBe('up');
    expect(liftTrend(withPct(1.4)).verdict).toBe('flat');
  });

  it('порог падения: −3 % — падает, −2,9 % — стоит', () => {
    const down = liftTrend(withPct(-3));
    expect(down.verdict).toBe('down');
    expect(down.pctPerMonth).toBe(-3);
    expect(down.advice).toMatch(/сном/);
    expect(liftTrend(withPct(-2.9)).verdict).toBe('flat');
  });

  it('стоит — совет на 10 % легче с теми же повторами', () => {
    const r = liftTrend(withPct(0));
    expect(r.verdict).toBe('flat');
    expect(r.pctPerMonth).toBe(0);
    expect(r.advice).toMatch(/10 %/);
    expect(r.advice).toMatch(/повтор/);
  });

  it('меньше 3 тренировок — мало данных; 3 без явного движения — тоже', () => {
    expect(liftTrend([])).toEqual({ verdict: 'few', pctPerMonth: null, advice: null });
    expect(liftTrend([{ at: at(0), e1rm: 100 }]).verdict).toBe('few');
    expect(liftTrend([{ at: at(0), e1rm: 100 }, { at: at(10), e1rm: 120 }]).verdict).toBe('few');
    const three = liftTrend(withPct(0, [0, 15, 30]));
    expect(three.verdict).toBe('few');
    expect(three.pctPerMonth).toBeNull();
  });

  it('берёт только 6 последних тренировок', () => {
    // сначала рост, последние 6 — ровно 100
    const old = [60, 70, 80].map((e1rm, i) => ({ at: at(i), e1rm }));
    const plateau = Array.from({ length: 6 }, (_, i) => ({ at: at(10 + i * 3), e1rm: 100 }));
    expect(liftTrend([...old, ...plateau]).verdict).toBe('flat');
  });

  it('за 12 недель: старше — не считается', () => {
    const old = [{ at: at(0), e1rm: 80 }, { at: at(7), e1rm: 80 }];
    const fresh = [{ at: at(90), e1rm: 100 }, { at: at(100), e1rm: 105 }, { at: at(110), e1rm: 110 }];
    expect(liftTrend([...old, ...fresh]).verdict).toBe('up');
    // вернулся через полгода — судить не по чем
    expect(liftTrend(fresh, { today: at(300) }).verdict).toBe('few');
  });

  it('опечатка за один день не меняет вывод', () => {
    const series = withPct(0, [0, 7, 14, 21, 28]);
    series[2]!.e1rm = 200;
    expect(liftTrend(series).verdict).toBe('flat');
  });

  it('NaN, отрицательные, неверные даты и дубли дня не ломают расчёт', () => {
    const r = liftTrend([
      ...withPct(0),
      { at: at(40), e1rm: Number.NaN },
      { at: at(41), e1rm: -100 },
      { at: 'мусор', e1rm: 100 },
      { at: at(30), e1rm: 90 }, // тот же день, что последний: берём лучшее
    ]);
    expect(r.verdict).toBe('flat');
    expect(r.pctPerMonth).toBe(0);
  });

  it('все тренировки за пару дней — движения не видно', () => {
    expect(liftTrend([{ at: at(0), e1rm: 100 }, { at: at(1), e1rm: 110 }, { at: at(2), e1rm: 120 }]).verdict).toBe('few');
    expect(liftTrend([{ at: at(0), e1rm: 100 }, { at: at(0), e1rm: 110 }, { at: at(0), e1rm: 120 }]).verdict).toBe('few');
  });

  it('тексты без жаргона и восклицаний', () => {
    for (const a of [liftTrend(withPct(0)).advice, liftTrend(withPct(-5)).advice]) {
      expect(a).toBeTruthy();
      expect(a).not.toMatch(/!|RPE|1ПМ|e1RM|плато/i);
    }
  });
});
