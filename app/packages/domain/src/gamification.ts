/**
 * Геймификация клиента: опыт, уровни и серия недель.
 * Чистые функции от фактов истории — отдельных таблиц не требуется, всё считается
 * по завершённым тренировкам (как и достижения).
 */

export interface XpFacts {
  /** завершённых тренировок */
  workouts: number;
  /** выполненных подходов */
  sets: number;
  /** суммарный тоннаж, кг */
  tonnage: number;
  /** личных рекордов (рост e1RM) */
  prs: number;
  /** серия недель подряд с тренировками */
  streakWeeks: number;
}

/**
 * Опыт. Веса подобраны так, чтобы вознаграждать регулярность больше разовых
 * подвигов: тренировка сама по себе даёт больше, чем тоннаж внутри неё, а серия
 * недель — отдельный бонус, который теряется при пропуске.
 */
export function xpTotal(f: XpFacts): number {
  const perWorkout = 40 * Math.max(0, f.workouts);
  const perSet = 2 * Math.max(0, f.sets);
  const perTonne = 5 * Math.floor(Math.max(0, f.tonnage) / 1000);
  const perPr = 25 * Math.max(0, f.prs);
  const streakBonus = 15 * Math.max(0, f.streakWeeks);
  return perWorkout + perSet + perTonne + perPr + streakBonus;
}

export interface LevelTier {
  level: number;
  title: string;
  /** опыт, с которого начинается уровень */
  from: number;
}

/**
 * Пороги уровней: первые даются быстро, дальше — заметно медленнее.
 * Названия — про постоянство, а не про силу и опыт: «Новичок», «Опытный» и «Продвинутый»
 * уже значат опыт из анкеты и уровень в индексе силы, и на соседних вкладках человек
 * видел «новичок» и «Опытный» сразу (разбор Impeccable 04.10: «числа спорят»).
 */
export const LEVEL_TIERS: LevelTier[] = [
  { level: 1, title: 'Первые шаги', from: 0 },
  { level: 2, title: 'Втянулся', from: 200 },
  { level: 3, title: 'Регулярный', from: 600 },
  { level: 4, title: 'Завсегдатай', from: 1400 },
  { level: 5, title: 'Упорный', from: 2800 },
  { level: 6, title: 'Несгибаемый', from: 5000 },
  { level: 7, title: 'Ветеран', from: 8500 },
  { level: 8, title: 'Машина', from: 13000 },
  { level: 9, title: 'Железный', from: 20000 },
  { level: 10, title: 'Легенда зала', from: 30000 },
];

export interface LevelProgress {
  level: number;
  title: string;
  xp: number;
  /** сколько опыта набрано внутри текущего уровня */
  xpInLevel: number;
  /** сколько нужно на весь текущий уровень (null — максимальный) */
  xpForLevel: number | null;
  /** сколько осталось до следующего уровня (null — максимальный) */
  xpToNext: number | null;
}

export function levelFromXp(xp: number): LevelProgress {
  const safe = Math.max(0, Math.round(xp));
  let tier = LEVEL_TIERS[0]!;
  for (const t of LEVEL_TIERS) if (safe >= t.from) tier = t;
  const next = LEVEL_TIERS.find((t) => t.level === tier.level + 1) ?? null;
  return {
    level: tier.level,
    title: tier.title,
    xp: safe,
    xpInLevel: safe - tier.from,
    xpForLevel: next ? next.from - tier.from : null,
    xpToNext: next ? next.from - safe : null,
  };
}

/**
 * Серия недель подряд по датам завершённых тренировок.
 * Считается от текущей недели назад; пропущенная неделя обрывает серию.
 * Текущая неделя без тренировки серию НЕ обнуляет — она ещё не закончилась.
 */
export function streakWeeks(dates: Date[], now: Date): number {
  if (dates.length === 0) return 0;
  const weekIndex = (d: Date) => Math.floor((startOfWeek(d).getTime()) / 604_800_000);
  const weeks = new Set(dates.map(weekIndex));
  const current = weekIndex(now);
  let streak = 0;
  // если на этой неделе ещё не тренировались — начинаем считать с прошлой
  let cursor = weeks.has(current) ? current : current - 1;
  while (weeks.has(cursor)) {
    streak += 1;
    cursor -= 1;
  }
  return streak;
}

/** Понедельник недели, к которой относится дата (UTC-полночь). */
export function startOfWeek(d: Date): Date {
  const x = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const dow = (x.getUTCDay() + 6) % 7; // 0 = понедельник
  x.setUTCDate(x.getUTCDate() - dow);
  return x;
}
