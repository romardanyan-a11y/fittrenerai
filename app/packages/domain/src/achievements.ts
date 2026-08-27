/**
 * Достижения клиента — чистая функция от фактов истории тренировок.
 * Используется API и mock'ом, отдельной таблицы не требует.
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

export function buildAchievements(f: AchievementFacts): AchievementItem[] {
  const tiers = (cur: number, target: number) => (cur >= target ? null : { current: Math.round(cur), target });
  return [
    { key: 'first', emoji: '🎯', title: 'Первый шаг', description: 'Первая завершённая тренировка', unlocked: f.n >= 1, progress: tiers(f.n, 1) },
    { key: 'w5', emoji: '🔥', title: 'В ритме', description: '5 тренировок', unlocked: f.n >= 5, progress: tiers(f.n, 5) },
    { key: 'w25', emoji: '🚀', title: 'Четверть сотни', description: '25 тренировок', unlocked: f.n >= 25, progress: tiers(f.n, 25) },
    { key: 'w100', emoji: '👑', title: 'Сотня', description: '100 тренировок', unlocked: f.n >= 100, progress: tiers(f.n, 100) },
    { key: 't10', emoji: '🏗', title: '10 тонн', description: 'Суммарный тоннаж 10 000 кг', unlocked: f.tonnage >= 10_000, progress: tiers(f.tonnage, 10_000) },
    { key: 't100', emoji: '🏔', title: '100 тонн', description: 'Суммарный тоннаж 100 000 кг', unlocked: f.tonnage >= 100_000, progress: tiers(f.tonnage, 100_000) },
    { key: 'streak4', emoji: '⚡', title: 'Месяц без пропусков', description: '4 недели подряд', unlocked: f.streak >= 4, progress: tiers(f.streak, 4) },
    { key: 'pr', emoji: '🏆', title: 'Прогресс!', description: 'Рост e1RM хотя бы в одном упражнении', unlocked: f.grew, progress: null },
    { key: 'early', emoji: '🌅', title: 'Ранняя пташка', description: 'Тренировка до 8 утра', unlocked: f.early, progress: null },
  ];
}
