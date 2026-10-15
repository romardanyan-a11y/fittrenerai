import type { TrainingPause } from './momentum.js';

/**
 * Серия активных дней — как в Duolingo (владелец 15.10.2026: «сделать серии как в дуолинго,
 * чтобы человеку хотелось прям»), но с поправкой на тело: тренироваться каждый день не нужно
 * и вредно — мышцам нужен отдых. Поэтому активный день — это тренировка ИЛИ маленькое дело
 * для себя: отметить самочувствие или хотя бы одну привычку (сон, вода, белок…). В день
 * отдыха серию держит режим, а не штанга.
 *
 * Как у Duolingo:
 *  - сегодня ещё не отмечено — серия не сгорела, день идёт («сделай сегодня — будет 13»);
 *  - заморозка: за каждые 7 активных дней подряд — одна, держим не больше двух; пропущенный
 *    день сам съедает заморозку, и серия живёт;
 *  - пауза (болею, травма, отпуск) — дни не рвут серию и не считаются;
 *  - рубежи 3, 7, 14, 30, 50, 100… — праздник.
 * Даты — местные «YYYY-MM-DD».
 */
export const STREAK_MILESTONES = [3, 7, 14, 30, 50, 100, 150, 200, 365, 500, 1000] as const;
export const FREEZE_EVERY = 7;
export const MAX_FREEZES = 2;

export type StreakDayState = 'active' | 'frozen' | 'paused' | 'missed' | 'today';

export interface DailyStreak {
  /** дней подряд (заморозки и паузы не прибавляют, но и не рвут) */
  current: number;
  /** сегодня уже отмечено */
  todayDone: boolean;
  /** заморозок в запасе */
  freezes: number;
  /** лучшая серия за всё время */
  best: number;
  /** ближайший рубеж впереди */
  nextMilestone: number | null;
  /** последние 7 дней (старые первыми) — для полосы недели */
  week: Array<{ date: string; state: StreakDayState }>;
}

const DAY = 86_400_000;
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * DAY).toISOString().slice(0, 10);

export function dailyStreak(opts: {
  /** дни, когда было что-то сделано */
  active: Iterable<string>;
  today: string;
  pauses?: readonly TrainingPause[];
}): DailyStreak {
  const active = new Set(opts.active);
  const paused = (d: string) => (opts.pauses ?? []).some((p) => p.from <= d && d <= p.until);
  const first = [...active].filter((d) => d <= opts.today).sort()[0];
  const states = new Map<string, StreakDayState>();
  let current = 0;
  let best = 0;
  let run = 0;
  let freezes = 0;
  if (first) {
    for (let d = first; d <= opts.today; d = addDays(d, 1)) {
      if (active.has(d)) {
        current += 1;
        run += 1;
        best = Math.max(best, current);
        if (run % FREEZE_EVERY === 0 && freezes < MAX_FREEZES) freezes += 1;
        states.set(d, 'active');
      } else if (d === opts.today) {
        states.set(d, 'today'); // день ещё идёт — серия не сгорела
      } else if (paused(d)) {
        states.set(d, 'paused');
      } else if (current > 0 && freezes > 0) {
        freezes -= 1;
        states.set(d, 'frozen');
      } else {
        current = 0;
        run = 0;
        states.set(d, 'missed');
      }
    }
  }
  const week = Array.from({ length: 7 }, (_, i) => {
    const date = addDays(opts.today, i - 6);
    return { date, state: states.get(date) ?? (date === opts.today ? 'today' as const : 'missed' as const) };
  });
  return {
    current,
    todayDone: active.has(opts.today),
    freezes,
    best,
    nextMilestone: STREAK_MILESTONES.find((m) => m > current) ?? null,
    week,
  };
}

/** «12 дней», «1 день», «3 дня». */
export function daysWord(n: number): string {
  const m10 = n % 10;
  const m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return 'день';
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return 'дня';
  return 'дней';
}
