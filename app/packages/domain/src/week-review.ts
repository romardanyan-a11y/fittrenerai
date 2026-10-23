import { e1rmFromSet } from './strength.js';
import type { MomentumWorkout, TrainingPause } from './momentum.js';
import { pluralRu } from './analysis.js';

/**
 * «Итоги недели» для тех, кто занимается сам (22.10.2026): у них нет тренера, который в
 * понедельник скажет, как прошла неделя и что менять. Код считает факты — тренировки против
 * плана, тоннаж против прошлой недели, что выросло и что встало — и даёт советы правилами.
 * Разбор ИИ-тренера (Pro) пересказывает эти факты живыми словами, но цифр не придумывает.
 */

export interface WeekLift {
  exerciseId: string;
  name: string;
  /** лучший подход недели — как его видит человек */
  best: { weight: number; reps: number };
}

export interface WeekReview {
  /** понедельник разобранной недели «YYYY-MM-DD» */
  weekStart: string;
  workouts: number;
  /** тренировок в неделю по плану */
  goal: number;
  prevWorkouts: number;
  /** сделанных рабочих подходов */
  sets: number;
  /** тоннаж, кг: вес × повторы сделанных подходов */
  tonnageKg: number;
  prevTonnageKg: number;
  /** лучший подход недели выше лучшего за 4 недели до неё (расчётный максимум, от 1 кг) */
  gains: Array<WeekLift & { gainKg: number }>;
  /** делал на неделе, но 3 последних тренировки упражнения без роста — пора менять подход */
  stalls: Array<WeekLift & { sessions: number }>;
  /** неделя на паузе (болел, отпуск) — не ругаем и не советуем догонять */
  paused: boolean;
  verdict: 'great' | 'ok' | 'short' | 'none';
  /** советы на следующую неделю, по важности, не больше трёх */
  tips: string[];
}

const DAY = 86_400_000;
const toTime = (d: string) => Date.parse(`${d}T12:00:00Z`);
const shift = (d: string, n: number) => new Date(toTime(d) + n * DAY).toISOString().slice(0, 10);
/** 0 — пн … 6 — вс */
const weekdayMon = (d: string) => (new Date(toTime(d)).getUTCDay() + 6) % 7;
const kg = (n: number) => String(Math.round(n * 10) / 10).replace('.', ',');

/** Какую неделю разбирать: в воскресенье — идущую (итоги приходят вечером), иначе — прошлую. */
export function reviewWeekStart(today: string): string {
  const monday = shift(today, -weekdayMon(today));
  return weekdayMon(today) === 6 ? monday : shift(monday, -7);
}

/**
 * Карточку на главной показываем с понедельника по среду — неделя уже закрыта, а дальше она уже
 * не «прошлая». В воскресенье неделя ещё идёт (утром «2 из 3» — неправда): вечером туда ведёт
 * кнопка воскресных итогов в Telegram, в любой день — «Я» → «Итоги недели».
 */
export function reviewCardVisible(today: string): boolean {
  return weekdayMon(today) <= 2;
}

function bestSet(sets: { weight: number; reps: number; done: boolean }[]) {
  let best: { weight: number; reps: number; e1rm: number } | null = null;
  for (const s of sets) {
    if (!s.done || s.weight <= 0 || s.reps <= 0 || s.reps > 15) continue;
    const e = e1rmFromSet(s.weight, s.reps);
    if (!best || e > best.e1rm) best = { weight: s.weight, reps: s.reps, e1rm: e };
  }
  return best;
}

const tonnage = (list: MomentumWorkout[]) => Math.round(list.reduce((t, w) => t + w.exercises.reduce((te, ex) =>
  te + ex.sets.reduce((ts, st) => ts + (st.done && st.weight > 0 && st.reps > 0 ? st.weight * st.reps : 0), 0), 0), 0));

/**
 * @param workouts сделанные тренировки с подходами — хотя бы за 6 недель до конца разбираемой
 * @param weekStart понедельник разбираемой недели (reviewWeekStart)
 * @param goal тренировок в неделю по плану
 * @returns null — разбирать нечего: ни в эту неделю, ни раньше тренировок не было
 */
export function weekReview(
  workouts: MomentumWorkout[],
  weekStart: string,
  goal: number,
  pauses: readonly TrainingPause[] = [],
): WeekReview | null {
  const weekEnd = shift(weekStart, 6);
  const prevStart = shift(weekStart, -7);
  const inWeek = workouts.filter((w) => w.date >= weekStart && w.date <= weekEnd);
  const inPrev = workouts.filter((w) => w.date >= prevStart && w.date < weekStart);
  const earlier = workouts.filter((w) => w.date < weekStart);
  if (!inWeek.length && !earlier.length) return null;

  // что выросло: лучший подход недели против лучшего за 4 недели до неё
  const baseFrom = shift(weekStart, -28);
  const baseBest = new Map<string, number>();
  for (const w of workouts) {
    if (w.date < baseFrom || w.date >= weekStart) continue;
    for (const ex of w.exercises) {
      const b = bestSet(ex.sets);
      if (b && b.e1rm > (baseBest.get(ex.exerciseId) ?? 0)) baseBest.set(ex.exerciseId, b.e1rm);
    }
  }
  const weekBest = new Map<string, WeekLift & { e1rm: number }>();
  for (const w of inWeek) for (const ex of w.exercises) {
    const b = bestSet(ex.sets);
    if (!b) continue;
    const cur = weekBest.get(ex.exerciseId);
    if (!cur || b.e1rm > cur.e1rm) weekBest.set(ex.exerciseId, { exerciseId: ex.exerciseId, name: ex.name, best: { weight: b.weight, reps: b.reps }, e1rm: b.e1rm });
  }
  const gains: WeekReview['gains'] = [];
  for (const cur of weekBest.values()) {
    const was = baseBest.get(cur.exerciseId);
    // в первый раз — не рост; в 1,3 раза за неделю — несопоставимые цифры (опечатка, другой снаряд)
    if (!was || cur.e1rm > was * 1.3) continue;
    const gainKg = Math.round((cur.e1rm - was) * 2) / 2;
    if (gainKg >= 1) gains.push({ exerciseId: cur.exerciseId, name: cur.name, best: cur.best, gainKg });
  }
  gains.sort((a, b) => b.gainKg - a.gainKg);

  // что встало: упражнение недели, у которого три последних тренировки не превзошли лучшее до них
  // (сессий за 6 недель — от четырёх, иначе рано судить)
  const stalls: WeekReview['stalls'] = [];
  const histFrom = shift(weekStart, -35);
  for (const cur of weekBest.values()) {
    if (gains.some((g) => g.exerciseId === cur.exerciseId)) continue;
    const sessions = workouts
      .filter((w) => w.date >= histFrom && w.date <= weekEnd)
      .sort((a, b) => a.date.localeCompare(b.date))
      .map((w) => bestSet(w.exercises.find((e) => e.exerciseId === cur.exerciseId)?.sets ?? []))
      .filter((b): b is NonNullable<typeof b> => !!b);
    if (sessions.length < 4) continue;
    const last3 = sessions.slice(-3);
    const before = Math.max(...sessions.slice(0, -3).map((s) => s.e1rm));
    if (Math.max(...last3.map((s) => s.e1rm)) <= before * 1.005) stalls.push({ exerciseId: cur.exerciseId, name: cur.name, best: cur.best, sessions: last3.length });
  }

  const sets = inWeek.reduce((t, w) => t + w.exercises.reduce((te, ex) => te + ex.sets.filter((s) => s.done && s.reps > 0).length, 0), 0);
  const paused = pauses.some((p) => p.from <= weekEnd && p.until >= weekStart);
  const n = inWeek.length;
  const verdict: WeekReview['verdict'] = n === 0 ? 'none' : n >= goal ? (gains.length ? 'great' : 'ok') : 'short';
  const tonnageKg = tonnage(inWeek);
  const prevTonnageKg = tonnage(inPrev);

  const tips: string[] = [];
  if (paused && n < goal) {
    tips.push('Неделя была на паузе — это нормально. Начни с лёгкой тренировки: веса на 10 % ниже, тело вспомнит быстро.');
  } else if (n === 0) {
    tips.push('Неделя без тренировок — бывает. Начни с одной: 30 минут и привычные веса, без рекордов.');
  } else if (n < goal) {
    tips.push(`Было ${n} из ${goal}. Выбери ${pluralRu(goal, 'день', 'дня', 'дней')}, когда точно получится, и поставь тренировки в расписание заранее.`);
  }
  const stall = stalls[0];
  if (stall) tips.push(`${stall.name} — ${pluralRu(stall.sessions, 'тренировка', 'тренировки', 'тренировок')} без роста. Сделай раз полегче: ${kg(stall.best.weight * 0.9)} кг на те же повторы, потом снова вверх — так выходят из застоя.`);
  if (prevTonnageKg > 0 && tonnageKg > prevTonnageKg * 1.3 && n > 0) {
    tips.push(`Нагрузка выросла на ${Math.round((tonnageKg / prevTonnageKg - 1) * 100)} % за неделю. Эту неделю держи так же — организму нужно время догнать.`);
  }
  const gain = gains[0];
  if (gain && tips.length < 3) tips.push(`${gain.name}: +${kg(gain.gainKg)} кг к максимуму. Работает — продолжай по программе, не торопи веса.`);
  if (!tips.length && n >= goal) tips.push('Неделя по плану. Держи тот же ритм — рост идёт от постоянства, а не от рывков.');

  return {
    weekStart, workouts: n, goal, prevWorkouts: inPrev.length, sets, tonnageKg, prevTonnageKg,
    gains: gains.slice(0, 3), stalls: stalls.slice(0, 3), paused, verdict, tips: tips.slice(0, 3),
  };
}
