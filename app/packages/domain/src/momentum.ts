import { e1rmFromSet } from './strength.js';

/**
 * «Импульс» — то, ради чего хочется открыть приложение ещё раз: цель недели и
 * сколько до неё осталось, серия недель подряд и видимый прогресс в весах.
 *
 * Почему именно это. Возвращаются туда, где видно движение к цели: прогресс,
 * который человек не замечает сам (плюс 5 кг за месяц в зеркале не видно), и
 * близкая достижимая цель (осталась одна тренировка до недельной нормы) держат
 * лучше, чем очки и значки сами по себе. Серию считаем неделями, а не днями:
 * отдых между тренировками — часть плана, и дневная серия наказывала бы за него.
 */

export interface MomentumWorkout {
  /** местная дата завершения «YYYY-MM-DD» */
  date: string;
  exercises: { exerciseId: string; name: string; sets: { weight: number; reps: number; done: boolean }[] }[];
}

export interface LiftProgress {
  exerciseId: string;
  name: string;
  /** лучший подход прошлого окна и нынешнего — как их видит человек: вес × повторы */
  before: { weight: number; reps: number };
  after: { weight: number; reps: number };
  /** прирост расчётного 1ПМ, кг — по нему сортируем */
  gainKg: number;
}

export interface Momentum {
  week: {
    /** понедельник этой недели «YYYY-MM-DD» */
    start: string;
    /** тренировки по дням недели, пн…вс */
    days: number[];
    done: number;
    goal: number;
  };
  /** недель подряд с тренировкой; эта неделя ещё не закрыта — серия не рвётся до её конца */
  streakWeeks: number;
  /** на этой неделе тренировок пока нет, но серия есть — «не прерви» */
  streakAtRisk: boolean;
  daysSinceLast: number | null;
  progress: LiftProgress[];
  /**
   * Дни с тренировками за последние HISTORY_WEEKS недель (с понедельника самой ранней) —
   * календарь постоянства: пустых дней нет, только те, где что-то было.
   */
  history: Array<{ date: string; count: number }>;
}

/** Сколько недель показывает календарь постоянства (≈ полгода). */
export const HISTORY_WEEKS = 26;

const DAY = 86_400_000;
const toTime = (d: string) => Date.parse(`${d}T12:00:00Z`);
/** 0 — пн … 6 — вс */
const weekdayMon = (d: string) => (new Date(toTime(d)).getUTCDay() + 6) % 7;
const shift = (d: string, n: number) => new Date(toTime(d) + n * DAY).toISOString().slice(0, 10);

function bestSet(sets: { weight: number; reps: number; done: boolean }[]) {
  let best: { weight: number; reps: number; e1rm: number } | null = null;
  for (const s of sets) {
    if (!s.done || s.weight <= 0 || s.reps <= 0 || s.reps > 15) continue;
    const e = e1rmFromSet(s.weight, s.reps);
    if (!best || e > best.e1rm) best = { weight: s.weight, reps: s.reps, e1rm: e };
  }
  return best;
}

/**
 * @param today местная дата «YYYY-MM-DD»
 * @param goal тренировок в неделю (из программы; без программы — 3)
 * @param windowDays окно сравнения прогресса: последние N дней против N дней до них
 */
export function computeMomentum(workouts: MomentumWorkout[], today: string, goal: number, windowDays = 28): Momentum {
  const start = shift(today, -weekdayMon(today));
  const days = [0, 0, 0, 0, 0, 0, 0];
  for (const w of workouts) {
    const diff = Math.round((toTime(w.date) - toTime(start)) / DAY);
    if (diff >= 0 && diff < 7) days[diff]! += 1;
  }
  const done = days.reduce((a, b) => a + b, 0);

  // серия: недели подряд с тренировкой, считая от этой; пустая текущая не рвёт серию
  const weeks = new Set(workouts.map((w) => shift(w.date, -weekdayMon(w.date))));
  let cursor = done > 0 ? start : shift(start, -7);
  let streakWeeks = 0;
  while (weeks.has(cursor)) { streakWeeks += 1; cursor = shift(cursor, -7); }

  const last = workouts.reduce<string | null>((m, w) => (m == null || w.date > m ? w.date : m), null);
  const daysSinceLast = last ? Math.max(0, Math.round((toTime(today) - toTime(last)) / DAY)) : null;

  // прогресс: лучший подход по упражнению в последнем окне против предыдущего
  const splitAt = toTime(today) - windowDays * DAY;
  const floor = splitAt - windowDays * DAY;
  const recent = new Map<string, { name: string; best: NonNullable<ReturnType<typeof bestSet>> }>();
  const before = new Map<string, NonNullable<ReturnType<typeof bestSet>>>();
  for (const w of workouts) {
    const t = toTime(w.date);
    if (t < floor) continue;
    for (const ex of w.exercises) {
      const b = bestSet(ex.sets);
      if (!b) continue;
      if (t > splitAt) {
        const cur = recent.get(ex.exerciseId);
        if (!cur || b.e1rm > cur.best.e1rm) recent.set(ex.exerciseId, { name: ex.name, best: b });
      } else {
        const cur = before.get(ex.exerciseId);
        if (!cur || b.e1rm > cur.e1rm) before.set(ex.exerciseId, b);
      }
    }
  }
  const progress: LiftProgress[] = [];
  for (const [id, r] of recent) {
    const b = before.get(id);
    if (!b) continue;
    const gainKg = Math.round((r.best.e1rm - b.e1rm) * 2) / 2;
    // рост меньше 2,5 кг расчётного максимума — шум, а не прогресс
    if (gainKg < 2.5) continue;
    progress.push({
      exerciseId: id, name: r.name, gainKg,
      before: { weight: b.weight, reps: b.reps }, after: { weight: r.best.weight, reps: r.best.reps },
    });
  }
  progress.sort((a, b) => b.gainKg - a.gainKg);

  const from = shift(start, -7 * (HISTORY_WEEKS - 1));
  const perDay = new Map<string, number>();
  for (const w of workouts) if (w.date >= from && w.date <= today) perDay.set(w.date, (perDay.get(w.date) ?? 0) + 1);
  const history = [...perDay].sort(([a], [b]) => (a < b ? -1 : 1)).map(([date, count]) => ({ date, count }));

  return {
    week: { start, days, done, goal: Math.max(1, Math.min(7, Math.round(goal))) },
    streakWeeks,
    streakAtRisk: done === 0 && streakWeeks > 0,
    daysSinceLast,
    progress: progress.slice(0, 3),
    history,
  };
}
