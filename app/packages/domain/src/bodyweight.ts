/**
 * «Вес тела» из «Ромы»: среднее за 7 дней и изменение к прошлой неделе.
 *
 * Разовое взвешивание врёт на ±1 кг из-за воды, соли и еды — по нему нельзя решать,
 * идёт ли набор или сушка. Среднее за неделю сглаживает скачки, а разница двух
 * соседних недель и есть настоящий темп.
 */

export interface WeighIn {
  /** местная дата «YYYY-MM-DD» */
  date: string;
  kg: number;
}

export interface BodyWeightTrend {
  /** среднее за 7 дней, заканчивая сегодняшним, кг (одна цифра после запятой) */
  avg7: number | null;
  /** среднее за предыдущие 7 дней */
  prevAvg7: number | null;
  /** avg7 − prevAvg7, кг; нет одной из недель — null */
  delta: number | null;
  /** сколько дней с весом за последние 7 */
  days7: number;
  /** вес по дням за последние 21 день, от старых к новым — для мини-графика */
  points: number[];
  last: WeighIn | null;
}

const DAY = 86_400_000;
const shift = (iso: string, n: number) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const round1 = (x: number) => Math.round(x * 10) / 10;

export function bodyWeightTrend(entries: WeighIn[], today: string): BodyWeightTrend {
  // несколько взвешиваний за день — берём последнее записанное
  const byDay = new Map<string, number>();
  for (const e of entries) if (e.kg > 0 && e.date <= today) byDay.set(e.date, e.kg);
  const days = [...byDay.entries()].sort((a, b) => a[0].localeCompare(b[0]));

  const avg = (from: string, to: string) => {
    const xs = days.filter(([d]) => d >= from && d <= to).map(([, kg]) => kg);
    return xs.length ? { value: round1(xs.reduce((a, b) => a + b, 0) / xs.length), n: xs.length } : null;
  };
  const cur = avg(shift(today, -6), today);
  const prev = avg(shift(today, -13), shift(today, -7));
  const last = days.length ? { date: days[days.length - 1]![0], kg: days[days.length - 1]![1] } : null;
  return {
    avg7: cur?.value ?? null,
    prevAvg7: prev?.value ?? null,
    delta: cur && prev ? round1(cur.value - prev.value) : null,
    days7: cur?.n ?? 0,
    points: days.filter(([d]) => d >= shift(today, -20)).map(([, kg]) => kg),
    last,
  };
}

/** Куда должен идти вес при этой цели: +1 набор, −1 снижение, 0 — держать. */
export function weightDirection(goal: string | null | undefined): 1 | -1 | 0 {
  const g = (goal ?? '').toLowerCase();
  if (/масс|набор/.test(g)) return 1;
  if (/похуд|сниж|жир|сушк|стройн/.test(g)) return -1;
  return 0;
}
