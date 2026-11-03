/**
 * Растёт, стоит или падает упражнение: наклон расчётного максимума по последним тренировкам.
 * Разница «первая против последней» зависит от одного удачного дня; линия через все точки — нет.
 *
 * Вывод сверяем с числом, округлённым до 0,1 %: на экране оба стоят рядом и не должны спорить.
 */
import { dayNumber } from './bodyweight.js';
import { E1RM_MAX } from './strength.js';

export type LiftVerdict = 'up' | 'flat' | 'down' | 'few';

export interface LiftTrendReading {
  verdict: LiftVerdict;
  /** изменение в месяц (30 дней), % от среднего; при few — null */
  pctPerMonth: number | null;
  advice: string | null;
}

const WINDOW_DAYS = 84;
const MAX_SESSIONS = 6;
const MIN_SESSIONS = 3;
const MIN_FLAT_SESSIONS = 4;
/** На отрезке короче недели наклон — случайность. */
const MIN_SPAN_DAYS = 7;
const UP_PCT = 1.5;
const DOWN_PCT = -3;
/** Дальше от медианы — опечатка, другой снаряд или разгрузка, а не изменение силы. */
const OUTLIER_SHARE = 0.25;

const ADVICE_FLAT = 'Сделай одну тренировку на 10 % легче с теми же повторами, потом снова вверх.';
const ADVICE_DOWN = 'Посмотри, как со сном и восстановлением: усталость снижает силу.';

const FEW: LiftTrendReading = { verdict: 'few', pctPerMonth: null, advice: null };

export function liftTrend(sessions: ReadonlyArray<{ at: string; e1rm: number }>, opts: { today?: string } = {}): LiftTrendReading {
  // в один день — лучшее значение
  const byDay = new Map<number, number>();
  for (const s of sessions) {
    const day = dayNumber(s?.at);
    if (day == null || !Number.isFinite(s.e1rm) || s.e1rm <= 0 || s.e1rm > E1RM_MAX) continue;
    byDay.set(day, Math.max(byDay.get(day) ?? 0, s.e1rm));
  }
  const all = [...byDay.entries()].map(([day, value]) => ({ day, value })).sort((a, b) => a.day - b.day);
  if (!all.length) return FEW;

  const today = opts.today != null ? dayNumber(opts.today) : null;
  const end = today ?? all[all.length - 1]!.day;
  const recent = all.filter((p) => p.day >= end - WINDOW_DAYS && p.day <= end).slice(-MAX_SESSIONS);
  if (!recent.length) return FEW;

  const sorted = recent.map((p) => p.value).sort((a, b) => a - b);
  const m = sorted.length >> 1;
  const med = sorted.length % 2 ? sorted[m]! : (sorted[m - 1]! + sorted[m]!) / 2;
  const points = recent.filter((p) => Math.abs(p.value - med) <= med * OUTLIER_SHARE);
  if (points.length < MIN_SESSIONS || points[points.length - 1]!.day - points[0]!.day < MIN_SPAN_DAYS) return FEW;

  const n = points.length;
  const meanX = points.reduce((a, p) => a + p.day, 0) / n;
  const meanY = points.reduce((a, p) => a + p.value, 0) / n;
  let sxy = 0;
  let sxx = 0;
  for (const p of points) {
    sxy += (p.day - meanX) * (p.value - meanY);
    sxx += (p.day - meanX) ** 2;
  }
  const pct = Math.round(((sxy / sxx) * 30 / meanY) * 1000) / 10 || 0;

  if (pct >= UP_PCT) return { verdict: 'up', pctPerMonth: pct, advice: null };
  if (pct <= DOWN_PCT) return { verdict: 'down', pctPerMonth: pct, advice: ADVICE_DOWN };
  return n >= MIN_FLAT_SESSIONS ? { verdict: 'flat', pctPerMonth: pct, advice: ADVICE_FLAT } : FEW;
}
