/**
 * «Есть 30 минут»: тренировка сжимается под время, а не обрывается на середине.
 * Основные упражнения держим до последнего: ради них человек и пришёл.
 *
 * Порядок сжатия: подходы вспомогательных до 2 → последнее вспомогательное → отдых
 * (вспомогательным до 60 с, основным до 120 с) → подходы основных не ниже 3 → остальные
 * вспомогательные с конца. Всё ещё не влезает — так и говорим (fits: false), основные не режем.
 *
 * Темп человека (секунд на подход вместе с отдыхом) — из его настоящих тренировок. В нём уже
 * сидит и его отдых, поэтому при сжатии масштабируем модель, а не считаем подходы × темп.
 */

export interface TimeBoxExercise {
  id: string;
  role?: string;
  sets: number;
  restSeconds: number;
  reps: number;
}

export interface WorkoutPace {
  secPerSet: number;
}

export interface FitWorkoutResult {
  keep: Array<{ id: string; sets: number; restSeconds: number }>;
  estimatedMin: number;
  dropped: string[];
  fits: boolean;
}

const SET_SETUP_SEC = 15;
const SEC_PER_REP = 3;
const TRANSITION_SEC = 60;
const DEFAULT_REPS = 10;
/** Опечатка вроде миллиона подходов не должна подвесить экран: сжатие идёт по одному подходу. */
const MAX_SETS = 100;
const MAX_REST_SEC = 3600;
const MAX_REPS = 1000;

const MIN_ACCESSORY_SETS = 2;
const MIN_MAIN_SETS = 3;
const MIN_ACCESSORY_REST = 60;
const MIN_MAIN_REST = 120;
const REST_STEP = 15;

const PACE_MIN_WORKOUTS = 3;
const PACE_MIN_SETS = 5;
/** Быстрее — не отмечал по ходу, медленнее — забыл завершить. */
const PACE_MIN_SEC = 45;
const PACE_MAX_SEC = 480;

interface Item {
  id: string;
  sets: number;
  rest: number;
  reps: number;
  main: boolean;
}

const nonNegative = (x: unknown, fallback = 0) => (typeof x === 'number' && Number.isFinite(x) && x > 0 ? x : fallback);

function toItems(exercises: readonly TimeBoxExercise[]): Item[] {
  const byRole = (e: TimeBoxExercise) => e.role === 'main' || e.role === 'secondary';
  const hasMain = exercises.some(byRole);
  return exercises.map((e, i) => ({
    id: e.id,
    sets: Math.min(MAX_SETS, Math.floor(nonNegative(e.sets))),
    rest: Math.min(MAX_REST_SEC, nonNegative(e.restSeconds)),
    reps: Math.min(MAX_REPS, nonNegative(e.reps, DEFAULT_REPS)),
    main: hasMain ? byRole(e) : i < 2,
  }));
}

function modelSeconds(items: readonly Item[]): number {
  let total = 0;
  for (const e of items) {
    if (e.sets <= 0) continue;
    total += e.sets * (SET_SETUP_SEC + SEC_PER_REP * e.reps) + (e.sets - 1) * e.rest + TRANSITION_SEC;
  }
  return total;
}

const toMinutes = (seconds: number) => Math.ceil(Math.round(seconds) / 60);
const validPace = (pace?: WorkoutPace | null) => (pace && Number.isFinite(pace.secPerSet) && pace.secPerSet > 0 ? pace.secPerSet : null);

/** Сколько минут займёт тренировка: по темпу человека, а без него — по модели. */
export function estimateMinutes(exercises: readonly TimeBoxExercise[], pace?: WorkoutPace | null): number {
  const items = toItems(exercises);
  const secPerSet = validPace(pace);
  if (secPerSet == null) return toMinutes(modelSeconds(items));
  return toMinutes(items.reduce((a, e) => a + e.sets, 0) * secPerSet);
}

export function fitWorkout(exercises: readonly TimeBoxExercise[], minutes: number, pace?: WorkoutPace | null): FitWorkoutResult {
  let items = toItems(exercises);
  const planned = modelSeconds(items);
  const secPerSet = validPace(pace);
  const totalSets = items.reduce((a, e) => a + e.sets, 0);
  // во сколько раз человек медленнее или быстрее модели
  const k = secPerSet != null && planned > 0 ? (totalSets * secPerSet) / planned : 1;

  const dropped: string[] = [];
  const result = (fits: boolean): FitWorkoutResult => ({
    keep: items.map((e) => ({ id: e.id, sets: e.sets, restSeconds: e.rest })),
    estimatedMin: toMinutes(modelSeconds(items) * k),
    dropped,
    fits,
  });

  if (!Number.isFinite(minutes) || minutes <= 0) return result(items.length === 0);
  const limit = (minutes * 60) / k;
  const fits = () => modelSeconds(items) <= limit;
  const from = (main: boolean) => items.filter((e) => e.main === main).reverse();
  const dropLastAccessory = () => {
    const last = from(false)[0];
    if (!last) return false;
    items = items.filter((e) => e !== last);
    dropped.push(last.id);
    return true;
  };

  if (fits()) return result(true);

  for (let again = true; again;) {
    again = false;
    for (const e of from(false)) {
      if (e.sets <= MIN_ACCESSORY_SETS) continue;
      e.sets -= 1;
      again = true;
      if (fits()) return result(true);
    }
  }

  dropLastAccessory();
  if (fits()) return result(true);

  for (const [main, floor] of [[false, MIN_ACCESSORY_REST], [true, MIN_MAIN_REST]] as const) {
    for (let again = true; again;) {
      again = false;
      for (const e of [...from(main)].reverse()) {
        if (e.rest <= floor) continue;
        e.rest = Math.max(floor, e.rest - REST_STEP);
        again = true;
        if (fits()) return result(true);
      }
    }
  }

  for (let again = true; again;) {
    again = false;
    for (const e of from(true)) {
      if (e.sets <= MIN_MAIN_SETS) continue;
      e.sets -= 1;
      again = true;
      if (fits()) return result(true);
    }
  }

  while (dropLastAccessory()) {
    if (fits()) return result(true);
  }
  return result(fits());
}

/** Подход упражнения в расчёте «Мало времени». */
export interface TimeBoxSet {
  done: boolean;
  reps: number;
  warmup?: boolean;
}

export interface TimeBoxPlanExercise {
  id: string;
  role?: string | undefined;
  restSeconds: number;
  sets: readonly TimeBoxSet[];
}

export interface TimeBoxPlan {
  /** сколько займёт то, что ещё не сделано, как есть и после сжатия */
  minutesBefore: number;
  minutesAfter: number;
  /** рабочих подходов всего, вместе со сделанными */
  setsBefore: number;
  setsAfter: number;
  fits: boolean;
  /** и так укладывается: менять нечего */
  alreadyFits: boolean;
  /** сжимать нечего: либо уже укладывается, либо всё уже на минимуме */
  unchanged: boolean;
  /** упражнения, которые уходят целиком: в них ничего не отмечено */
  removedExercises: string[];
  /** номера подходов (индексы в sets), которые уходят из оставшихся упражнений; бывает и несделанная разминка */
  removedSets: Record<string, number[]>;
  /** новый отдых там, где он меняется */
  rest: Record<string, number>;
}

/**
 * «Мало времени» для живой тренировки и для дня программы. Сжимается только то, что ещё не
 * сделано: отмеченные подходы остаются, разминка в расчёт не идёт. Упражнение, у которого
 * что-то уже отмечено, хотя бы разминка, целиком не уходит: у него снимаются только несделанные.
 */
export function timeBoxPlan(exercises: readonly TimeBoxPlanExercise[], minutes: number, pace?: WorkoutPace | null): TimeBoxPlan {
  const rows = exercises.map((ex) => {
    const open: number[] = [];
    let done = 0;
    let warmedUp = false;
    ex.sets.forEach((s, i) => {
      if (s.warmup) { if (s.done) warmedUp = true; return; }
      if (s.done) done += 1;
      else open.push(i);
    });
    return { ex, open, done, warmedUp };
  });
  const remaining = rows.filter((r) => r.open.length > 0).map((r) => ({
    id: r.ex.id,
    ...(r.ex.role ? { role: r.ex.role } : {}),
    sets: r.open.length,
    restSeconds: r.ex.restSeconds,
    reps: r.ex.sets[r.open[0]!]?.reps ?? DEFAULT_REPS,
  }));
  const fit = fitWorkout(remaining, minutes, pace);
  const keep = new Map(fit.keep.map((k) => [k.id, k]));
  const removedExercises: string[] = [];
  const removedSets: Record<string, number[]> = {};
  const rest: Record<string, number> = {};
  let removed = 0;
  for (const r of rows) {
    if (!r.open.length) continue;
    const kept = keep.get(r.ex.id);
    const left = kept?.sets ?? 0;
    removed += r.open.length - left;
    if (!kept && r.done === 0 && !r.warmedUp) {
      removedExercises.push(r.ex.id);
      continue;
    }
    if (left < r.open.length) {
      // от упражнения осталась только отмеченная разминка: несделанная не должна держать его открытым
      const coldWarmups = !left && r.done === 0 ? r.ex.sets.flatMap((s, i) => (s.warmup && !s.done ? [i] : [])) : [];
      removedSets[r.ex.id] = [...coldWarmups, ...r.open.slice(left)].sort((a, b) => b - a);
    }
    if (kept && kept.restSeconds !== r.ex.restSeconds) rest[r.ex.id] = kept.restSeconds;
  }
  const setsBefore = rows.reduce((a, r) => a + r.done + r.open.length, 0);
  const minutesBefore = estimateMinutes(remaining, pace);
  const unchanged = removed === 0 && Object.keys(rest).length === 0;
  return {
    minutesBefore,
    minutesAfter: unchanged ? minutesBefore : fit.estimatedMin,
    setsBefore,
    setsAfter: setsBefore - removed,
    fits: fit.fits,
    alreadyFits: unchanged && fit.fits,
    unchanged,
    removedExercises,
    removedSets,
    rest,
  };
}

/**
 * Темп человека: медиана секунд на подход. Нужно 3 завершённых тренировки по 5 подходов и больше;
 * иначе темпа нет, и минуты берутся из программы. Медиана — чтобы одна длинная не сдвинула всё.
 */
export function workoutPace(history: ReadonlyArray<{ minutes: number; sets: number }>): WorkoutPace | null {
  const paces = history
    .filter((w) => Number.isFinite(w?.minutes) && w.minutes > 0 && Number.isFinite(w?.sets) && w.sets >= PACE_MIN_SETS)
    .map((w) => (w.minutes * 60) / w.sets)
    .filter((sec) => sec >= PACE_MIN_SEC && sec <= PACE_MAX_SEC)
    .sort((a, b) => a - b);
  if (paces.length < PACE_MIN_WORKOUTS) return null;
  const m = paces.length >> 1;
  return { secPerSet: Math.round(paces.length % 2 ? paces[m]! : (paces[m - 1]! + paces[m]!) / 2) };
}

/** Сколько рабочих подходов упражнения сняло «Мало времени». */
export interface TimeBoxCutRow {
  /** упражнение каталога: id строки тренировки меняется, если её заводят заново */
  exerciseId: string;
  sets: number;
}

/**
 * Что сняло сжатие, для отчёта: рабочие несделанные подходы по упражнению каталога. Разминка не
 * в счёт — в подходы отчёта она тоже не идёт. Сервер о сжатии не знает (снятых строк в базе уже
 * нет), поэтому без этой сводки урезанный план выглядел бы полным: «все по плану» и прибавка.
 */
export function timeBoxCut(
  removed: ReadonlyArray<{ exerciseId: string; sets: ReadonlyArray<{ done: boolean; warmup?: boolean }> }> | null | undefined,
): TimeBoxCutRow[] {
  if (!Array.isArray(removed)) return [];
  const by = new Map<string, number>();
  for (const r of removed) {
    if (!r || typeof r.exerciseId !== 'string' || !r.exerciseId || !Array.isArray(r.sets)) continue;
    const n = (r.sets as ReadonlyArray<{ done: boolean; warmup?: boolean } | null>).filter((s) => s && !s.done && !s.warmup).length;
    if (n > 0) by.set(r.exerciseId, (by.get(r.exerciseId) ?? 0) + n);
  }
  return [...by].map(([exerciseId, sets]) => ({ exerciseId, sets }));
}
