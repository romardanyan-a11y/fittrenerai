/**
 * Подсказка «что тренировать сегодня».
 *
 * Fitbod подбирает следующую тренировку по восстановлению. Здесь тот же принцип,
 * но с двумя добавками: учитывается перекос объёма за неделю (что недобрали) и
 * решение объясняется словами — тренер видит, ПОЧЕМУ предложены эти группы,
 * и может не согласиться.
 */

export interface SplitOption {
  key: string;
  label: string;
  slugs: string[];
}

/** Классические сплиты — то, чем реально оперирует тренер при планировании дня. */
export const SPLITS: SplitOption[] = [
  { key: 'push', label: 'Жим: грудь, плечи, трицепс', slugs: ['chest', 'shoulders', 'front_delts', 'side_delts', 'triceps'] },
  { key: 'pull', label: 'Тяга: спина, бицепс', slugs: ['back', 'lats', 'traps', 'rear_delts', 'biceps'] },
  { key: 'legs', label: 'Ноги: квадрицепс, бицепс бедра, ягодицы', slugs: ['quads', 'hamstrings', 'glutes', 'calves'] },
  { key: 'core', label: 'Кор и пресс', slugs: ['abs', 'obliques', 'lower_back'] },
];

export interface AdviceInput {
  /** готовность мышц сейчас: slug → 0..100 (null — данных нет) */
  readiness: Record<string, number | null>;
  /** нагрузка за последние 7 дней: slug → условные единицы */
  weekLoad: Record<string, number>;
}

export interface Advice {
  split: SplitOption;
  /** средняя готовность групп сплита, 0..100 */
  readinessScore: number;
  /** доля недельного объёма, пришедшаяся на этот сплит, 0..1 */
  weekShare: number;
  /** объяснение выбора человеческим языком */
  reason: string;
  /** сплиты, которые сегодня лучше не трогать */
  avoid: string[];
}

/**
 * Итоговый балл = готовность (главное) минус штраф за уже набранный объём.
 * Мышца может быть свежей просто потому, что её всю неделю не трогали — такой
 * сплит и должен выигрывать, поэтому недобор объёма добавляет очков.
 */
export function adviseSplit(input: AdviceInput): Advice | null {
  const totalLoad = Object.values(input.weekLoad).reduce((a, b) => a + b, 0);
  const scored = SPLITS.map((split) => {
    const scores = split.slugs
      .map((s) => input.readiness[s])
      .filter((v): v is number => typeof v === 'number');
    // нет данных о готовности — считаем группу свежей, но без переоценки
    const readinessScore = scores.length ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) : 85;
    const load = split.slugs.reduce((a, s) => a + (input.weekLoad[s] ?? 0), 0);
    const weekShare = totalLoad > 0 ? load / totalLoad : 0;
    // 25 очков максимум за недобор объёма — восстановление всё равно важнее
    const score = readinessScore + (1 - weekShare) * 25;
    return { split, readinessScore, weekShare, score };
  }).sort((a, b) => b.score - a.score);

  const best = scored[0];
  if (!best) return null;
  const worst = scored.filter((s) => s.readinessScore < 45).map((s) => s.split.label.split(':')[0]!);

  const parts: string[] = [];
  parts.push(best.readinessScore >= 75
    ? 'группы восстановились'
    : best.readinessScore >= 45
      ? 'группы восстановились частично'
      : 'полностью свежих групп сегодня нет');
  if (totalLoad > 0 && best.weekShare < 0.2) parts.push('и за неделю получили меньше всего работы');
  else if (totalLoad > 0 && best.weekShare > 0.45) parts.push('но объём по ним за неделю уже большой — добавьте аккуратно');

  return {
    split: best.split,
    readinessScore: best.readinessScore,
    weekShare: Math.round(best.weekShare * 100) / 100,
    reason: parts.join(' '),
    avoid: worst,
  };
}
