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

/* ------------------------------- сглаженный тренд ------------------------------- */

export interface WeightTrendPoint {
  date: string;
  /** как записано, опечатка тоже видна на графике */
  kg: number;
  /** сглаженный вес, кг, три цифры после запятой */
  trend: number;
}

/** Постоянная времени сглаживания, дней: вчерашний вес весит около 10 % нового тренда. */
const TREND_DAYS = 10;
const MIN_KG = 20;
const MAX_KG = 400;
/** Выброс ищем среди соседей ± столько дней. */
const OUTLIER_WINDOW_DAYS = 10;
/** Вода и соль дают до 2–3 кг за день; дальше медианы соседей — уже опечатка или другие весы. */
const OUTLIER_KG = 3;
const OUTLIER_SHARE = 0.035;

const round3 = (x: number) => Math.round(x * 1000) / 1000;

/** Номер дня по дате «YYYY-MM-DD» (время после даты отбрасывается); неверная дата — null. */
export function dayNumber(date: unknown): number | null {
  if (typeof date !== 'string') return null;
  const iso = date.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
  const t = Date.parse(`${iso}T12:00:00Z`);
  // 31 февраля движок может молча превратить в 3 марта — сверяем обратно
  if (!Number.isFinite(t) || new Date(t).toISOString().slice(0, 10) !== iso) return null;
  return Math.floor(t / DAY);
}

const smoothing = (gapDays: number) => 1 - Math.exp(-gapDays / TREND_DAYS);

/** Начало линии: сколько первых замеров усреднить. Первое утро с водой иначе исказило бы скорость на недели. */
const SEED_POINTS = 3;
const SEED_DAYS = 7;
function seedSize(days: readonly number[]): number {
  let n = 1;
  while (n < SEED_POINTS && n < days.length && days[n]! - days[0]! <= SEED_DAYS) n += 1;
  return n;
}
const meanOfFirst = (xs: readonly number[], n: number) => xs.slice(0, n).reduce((a, b) => a + b, 0) / n;

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

/**
 * Заменяет одиночный выброс медианой соседей. Соседи берутся с обеих сторон, поэтому опечатка
 * в первом замере не утащит линию, а настоящий сдвиг веса (две недели на новом уровне) выбросом
 * не считается: соседи на новом уровне его подтверждают. Без двух соседей судить не о чем.
 */
function withoutOutliers(points: ReadonlyArray<{ day: number; kg: number }>): number[] {
  return points.map((p, i) => {
    const near: number[] = [];
    for (let j = i - 1; j >= 0 && p.day - points[j]!.day <= OUTLIER_WINDOW_DAYS; j--) near.push(points[j]!.kg);
    for (let j = i + 1; j < points.length && points[j]!.day - p.day <= OUTLIER_WINDOW_DAYS; j++) near.push(points[j]!.kg);
    if (near.length < 2) return p.kg;
    const mid = median(near);
    return Math.abs(p.kg - mid) > Math.max(OUTLIER_KG, mid * OUTLIER_SHARE) ? mid : p.kg;
  });
}

/**
 * Линия тренда для графика веса: экспоненциальное сглаживание с учётом пропусков,
 * α = 1 − exp(−Δдней/10). После долгого перерыва α почти 1: старый вес уже мало что значит.
 * Начало линии — среднее первых трёх замеров за неделю, поэтому она может стартовать не в первой точке.
 * За день берём последнее записанное, неверные значения и даты выбрасываем.
 */
export function weightTrendLine(entries: ReadonlyArray<{ date: string; kg: number }>): WeightTrendPoint[] {
  const byDay = new Map<number, { day: number; date: string; kg: number }>();
  for (const e of entries) {
    const day = dayNumber(e?.date);
    if (day == null || !Number.isFinite(e.kg) || e.kg < MIN_KG || e.kg > MAX_KG) continue;
    byDay.set(day, { day, date: e.date.slice(0, 10), kg: e.kg });
  }
  const points = [...byDay.values()].sort((a, b) => a.day - b.day);
  const clean = withoutOutliers(points);
  let trend = clean.length ? meanOfFirst(clean, seedSize(points.map((p) => p.day))) : 0;
  return points.map((p, i) => {
    if (i > 0) trend += smoothing(p.day - points[i - 1]!.day) * (clean[i]! - trend);
    return { date: p.date, kg: p.kg, trend: round3(trend) };
  });
}

/** Скорость короче этого отрезка — шум воды, а не изменение веса. */
const MIN_RATE_SPAN_DAYS = 7;

/**
 * Скорость по тренду, кг в неделю: разница тренда за opts.days (14), при minWeighIns (4)
 * взвешиваниях на этом отрезке. Передавать всю линию, а не её кусок.
 *
 * Сглаженная линия отстаёт от веса, и в начале истории отставание ещё растёт: простая разница
 * «минус 1 кг за 14 дней» показала бы меньше половины и занизила бы расход на сотни ккал. Поэтому
 * делим не на календарные дни, а на то, сколько за этот отрезок прошла бы та же линия при весе,
 * меняющемся на 1 кг в день. Длинной истории это почти не меняет, а пропуски учитывает сразу.
 *
 * today — вес не записывали дольше отрезка, скорости больше нет.
 */
export function weeklyRateKg(
  line: ReadonlyArray<{ date: string; trend: number }>,
  opts: { days?: number; minWeighIns?: number; today?: string } = {},
): number | null {
  const days = opts.days ?? 14;
  const minWeighIns = opts.minWeighIns ?? 4;
  const points = line
    .map((p) => ({ day: dayNumber(p?.date), trend: p?.trend }))
    .filter((p): p is { day: number; trend: number } => p.day != null && Number.isFinite(p.trend))
    .sort((a, b) => a.day - b.day);
  if (points.length < 2) return null;
  const last = points[points.length - 1]!;
  if (opts.today != null) {
    const today = dayNumber(opts.today);
    if (today == null || today - last.day > days) return null;
  }
  const startIdx = points.findIndex((p) => p.day >= last.day - days);
  const start = points[startIdx]!;
  if (points.length - startIdx < minWeighIns || last.day - start.day < MIN_RATE_SPAN_DAYS) return null;

  const dayList = points.map((p) => p.day - points[0]!.day);
  let ramp = meanOfFirst(dayList, seedSize(dayList));
  let rampAtStart = ramp;
  for (let i = 1; i < points.length; i++) {
    ramp += smoothing(points[i]!.day - points[i - 1]!.day) * (dayList[i]! - ramp);
    if (i === startIdx) rampAtStart = ramp;
  }
  const rate = ((last.trend - start.trend) / (ramp - rampAtStart)) * 7;
  return Math.round(rate * 100) / 100 || 0;
}
