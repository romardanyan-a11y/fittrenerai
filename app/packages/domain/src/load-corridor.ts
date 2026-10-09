/**
 * «Коридор нагрузки» (владелец 09.10.2026, референс — Activity Path у Gentler Streak):
 * обычная нагрузка человека — среднее подходов за 4 прошлые недели; коридор — от −20 % до
 * +30 % от неё (тот же смысл, что «острая/хроническая нагрузка» 0,8–1,3 в спортивной науке).
 * Выше коридора — растёт риск не восстановиться, ниже — можно добавить.
 * Текущая неделя ещё идёт: о ней говорим, только если коридор уже превышен.
 */
export interface LoadWeek { start: string; sets: number }
export interface CorridorWeek extends LoadWeek {
  /** коридор этой недели по 4 прошлым; null — истории ещё мало */
  low: number | null;
  high: number | null;
}
export type CorridorVerdict = 'above' | 'in' | 'below' | 'building' | 'none';

const LOW = 0.8;
const HIGH = 1.3;
const BASE_WEEKS = 4;

export function loadCorridor(weeks: LoadWeek[]): { weeks: CorridorWeek[]; verdict: CorridorVerdict; week: CorridorWeek | null; pct: number | null } {
  const out: CorridorWeek[] = weeks.map((w, i) => {
    const prev = weeks.slice(Math.max(0, i - BASE_WEEKS), i).filter((x) => x.sets > 0);
    if (prev.length < 2) return { ...w, low: null, high: null };
    const base = prev.reduce((a, x) => a + x.sets, 0) / prev.length;
    return { ...w, low: Math.round(base * LOW), high: Math.round(base * HIGH) };
  });
  if (!out.some((w) => w.sets > 0)) return { weeks: out, verdict: 'none', week: null, pct: null };
  const cur = out[out.length - 1]!;
  const last = out[out.length - 2] ?? null;
  // идущая неделя уже выше коридора — говорим сразу; иначе судим по прошлой, закрытой
  const week = cur.high != null && cur.sets > cur.high ? cur : last;
  if (!week || week.low == null || week.high == null) return { weeks: out, verdict: 'building', week: week ?? cur, pct: null };
  const mid = (week.low / LOW + week.high / HIGH) / 2;
  const pct = mid > 0 ? Math.round(((week.sets - mid) / mid) * 100) : null;
  const verdict: CorridorVerdict = week.sets > week.high ? 'above' : week.sets < week.low ? 'below' : 'in';
  return { weeks: out, verdict, week, pct };
}
