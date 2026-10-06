/**
 * Достижения клиента — чистая функция от фактов истории тренировок.
 * Используется API и mock'ом, отдельной таблицы не требует.
 *
 * Ступени (владелец 06.10.2026: «достижения сделать более дофаминовыми»): было девять
 * достижений, и после первого месяца открывать было нечего. Теперь — семейства со
 * ступенями (тренировки, тонны, недели подряд, рекорды, подходы) и особые случаи: ближайшая
 * ступень всегда рядом, а повод порадоваться бывает каждую неделю-две.
 */
export interface AchievementFacts {
  /** завершённых тренировок */
  n: number;
  /** суммарный тоннаж, кг */
  tonnage: number;
  /** серия недель подряд */
  streak: number;
  /** был ли рост e1RM хоть в одном упражнении */
  grew: boolean;
  /** была ли тренировка до 8 утра */
  early: boolean;
  /** отмеченных подходов за всё время */
  sets?: number;
  /** в скольких упражнениях вырос e1RM */
  grewCount?: number;
  /** была ли тренировка, начатая после 21:00 */
  late?: boolean;
  /** была ли тренировка в субботу или воскресенье */
  weekend?: boolean;
  /** больше всего тренировок за одну неделю */
  maxWeek?: number;
  /** вернулся после перерыва в две недели и больше */
  comeback?: boolean;
}

export interface AchievementItem {
  key: string;
  /** эмодзи оставлен для текстовых сообщений в Telegram, в интерфейсе — иконка по key */
  emoji: string;
  title: string;
  description: string;
  unlocked: boolean;
  progress: { current: number; target: number } | null;
}

/** Семейство достижения по ключу: на нём держатся цвет медали и «ближайшая ступень». */
export type AchievementFamily = 'workouts' | 'tonnage' | 'streak' | 'records' | 'sets' | 'special';
export function achievementFamily(key: string): AchievementFamily {
  if (key === 'first' || /^w\d+$/.test(key)) return 'workouts';
  if (/^t\d+$/.test(key)) return 'tonnage';
  if (key.startsWith('streak')) return 'streak';
  if (/^pr\d*$/.test(key)) return 'records';
  if (/^s\d+$/.test(key)) return 'sets';
  return 'special';
}

export function buildAchievements(f: AchievementFacts): AchievementItem[] {
  const tiers = (cur: number, target: number) => (cur >= target ? null : { current: Math.round(cur), target });
  const sets = f.sets ?? 0;
  const grewCount = f.grewCount ?? (f.grew ? 1 : 0);
  const step = (key: string, emoji: string, title: string, description: string, cur: number, target: number): AchievementItem =>
    ({ key, emoji, title, description, unlocked: cur >= target, progress: tiers(cur, target) });
  const once = (key: string, emoji: string, title: string, description: string, done: boolean): AchievementItem =>
    ({ key, emoji, title, description, unlocked: done, progress: null });
  return [
    // тренировки
    step('first', '🎯', 'Первый шаг', 'Первая завершённая тренировка', f.n, 1),
    step('w5', '🔥', 'В ритме', '5 тренировок', f.n, 5),
    step('w10', '💪', 'Десятка', '10 тренировок', f.n, 10),
    step('w25', '🚀', 'Четверть сотни', '25 тренировок', f.n, 25),
    step('w50', '⭐', 'Полсотни', '50 тренировок', f.n, 50),
    step('w100', '👑', 'Сотня', '100 тренировок', f.n, 100),
    step('w200', '🏅', 'Двести', '200 тренировок', f.n, 200),
    // поднятый вес за всё время
    step('t1', '🧱', 'Первая тонна', 'Поднято 1 000 кг за всё время', f.tonnage, 1_000),
    step('t10', '🏗', '10 тонн', 'Поднято 10 000 кг за всё время', f.tonnage, 10_000),
    step('t50', '🚚', '50 тонн', 'Поднято 50 000 кг за всё время', f.tonnage, 50_000),
    step('t100', '🏔', '100 тонн', 'Поднято 100 000 кг за всё время', f.tonnage, 100_000),
    step('t250', '🌋', '250 тонн', 'Поднято 250 000 кг за всё время', f.tonnage, 250_000),
    // недели подряд
    step('streak2', '⚡', 'Две недели подряд', 'Тренировки 2 недели без пропусков', f.streak, 2),
    step('streak4', '⚡', 'Месяц без пропусков', '4 недели подряд', f.streak, 4),
    step('streak8', '🔥', 'Два месяца подряд', '8 недель подряд', f.streak, 8),
    step('streak12', '📅', 'Три месяца подряд', '12 недель подряд', f.streak, 12),
    step('streak26', '🌟', 'Полгода подряд', '26 недель подряд', f.streak, 26),
    // рост силы
    step('pr', '🏆', 'Прогресс!', 'Сила выросла хотя бы в одном упражнении', grewCount, 1),
    step('pr5', '📈', 'Сильнее в пяти', 'Сила выросла в 5 упражнениях', grewCount, 5),
    step('pr15', '🏆', 'Сильнее во всём', 'Сила выросла в 15 упражнениях', grewCount, 15),
    // подходы
    step('s100', '✅', 'Сто подходов', '100 отмеченных подходов', sets, 100),
    step('s500', '✅', 'Пятьсот подходов', '500 отмеченных подходов', sets, 500),
    step('s1000', '💯', 'Тысяча подходов', '1 000 отмеченных подходов', sets, 1_000),
    // особые
    step('week4', '🔥', 'Четыре за неделю', '4 тренировки за одну неделю', f.maxWeek ?? 0, 4),
    once('early', '🌅', 'Ранняя пташка', 'Тренировка до 8 утра', f.early),
    once('late', '🌙', 'Вечерняя смена', 'Тренировка после 21:00', !!f.late),
    once('weekend', '🗓', 'Выходной в зале', 'Тренировка в субботу или воскресенье', !!f.weekend),
    once('comeback', '🔁', 'Возвращение', 'Вернулся к тренировкам после перерыва в 2 недели', !!f.comeback),
  ];
}
