import { e1rmEpley } from './e1rm.js';

/**
 * Разбор тренировки без нейросети.
 *
 * Зачем правилами, а не только моделью: тренер копирует таблицу в ИИ ровно затем,
 * чтобы получить разбор — значит разбор должен быть в приложении. Но он обязан
 * работать и без ключа к модели, и без интернета в подвальном зале. Поэтому
 * основа — арифметика по истории, а модель поверх неё добавляет формулировки.
 *
 * Правила намеренно скупые: лучше три точных наблюдения, чем десять
 * правдоподобных. Всё, что здесь утверждается, посчитано из чисел тренировки —
 * никаких «вы отлично поработали».
 */

export type AnalysisSet = {
  weight: number;
  reps: number;
  rpe?: number | null;
  done?: boolean;
  note?: string | null;
};

export type AnalysisExercise = {
  name: string;
  sets: AnalysisSet[];
  /** лучший расчётный 1ПМ этого упражнения на прошлой тренировке */
  prevBestE1rm?: number | null;
  /** сколько раз упражнение уже делали (0 — впервые) */
  timesPerformed?: number;
};

export type AnalysisContext = {
  exercises: AnalysisExercise[];
  /** цель клиента словами: «набор массы», «рельеф и тонус» */
  goal?: string | null;
  /** травмы и ограничения из карточки клиента */
  constraints?: string[];
  /** доля недельной нагрузки по группам: 0..1, названия по-русски */
  weekLoad?: { muscle: string; share: number }[];
};

export type ExerciseTrend = 'up' | 'flat' | 'down' | 'new';

export type WorkoutAnalysis = {
  headline: string;
  progress: { exercise: string; trend: ExerciseTrend; comment: string }[];
  observations: string[];
  nextSession: string[];
  watch: string[];
};

/** Порог, ниже которого разница в 1ПМ — это шум округления, а не прогресс. */
const TREND_EPS = 0.02;

const round1 = (v: number) => Math.round(v * 10) / 10;

/** Лучший расчётный 1ПМ среди отмеченных подходов. */
function bestE1rm(sets: AnalysisSet[]): number | null {
  let best = 0;
  for (const s of sets) {
    if (s.done === false) continue;
    if (s.weight > 0 && s.reps > 0) best = Math.max(best, e1rmEpley(s.weight, s.reps));
  }
  return best > 0 ? best : null;
}

function trendOf(now: number | null, prev: number | null | undefined, times: number | undefined): ExerciseTrend {
  if (now == null) return 'new';
  if (prev == null || prev <= 0) return times && times > 0 ? 'flat' : 'new';
  const diff = (now - prev) / prev;
  if (diff > TREND_EPS) return 'up';
  if (diff < -TREND_EPS) return 'down';
  return 'flat';
}

/** «5 подходов», «21 подход» — без этого получается «21 подходов». */
export function pluralRu(n: number, one: string, few: string, many: string): string {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return `${n} ${one}`;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return `${n} ${few}`;
  return `${n} ${many}`;
}

export function analyzeWorkout(ctx: AnalysisContext): WorkoutAnalysis {
  const doneSets = ctx.exercises.flatMap((e) => e.sets).filter((s) => s.done !== false);
  const totalSets = ctx.exercises.reduce((t, e) => t + e.sets.length, 0);
  const tonnage = Math.round(doneSets.reduce((t, s) => t + s.weight * s.reps, 0));
  const rpes = doneSets.map((s) => s.rpe).filter((v): v is number => v != null);
  const avgRpe = rpes.length > 0 ? round1(rpes.reduce((a, b) => a + b, 0) / rpes.length) : null;

  const progress = ctx.exercises.map((ex) => {
    const now = bestE1rm(ex.sets);
    const trend = trendOf(now, ex.prevBestE1rm, ex.timesPerformed);
    let comment: string;
    if (trend === 'new') {
      comment = now == null ? 'подходы не отмечены' : `первый заход, расчётный максимум ${Math.round(now)} кг`;
    } else if (trend === 'up') {
      const gain = Math.round(now! - ex.prevBestE1rm!);
      comment = `максимум вырос на ${gain} кг: ${Math.round(ex.prevBestE1rm!)} → ${Math.round(now!)}`;
    } else if (trend === 'down') {
      const loss = Math.round(ex.prevBestE1rm! - now!);
      comment = `максимум ниже прошлого на ${loss} кг: ${Math.round(ex.prevBestE1rm!)} → ${Math.round(now!)}`;
    } else {
      comment = `держите прежний уровень, ${Math.round(now!)} кг расчётного максимума`;
    }
    return { exercise: ex.name, trend, comment };
  });

  const ups = progress.filter((p) => p.trend === 'up');
  const downs = progress.filter((p) => p.trend === 'down');

  const headline = (() => {
    if (doneSets.length === 0) return 'Тренировка ещё не начата — отмеченных подходов нет.';
    const base = `${pluralRu(doneSets.length, 'подход', 'подхода', 'подходов')} из ${totalSets}, тоннаж ${tonnage} кг`;
    if (ups.length > 0 && downs.length === 0) return `Рост в ${pluralRu(ups.length, 'упражнении', 'упражнениях', 'упражнениях')}: ${base}.`;
    if (downs.length > ups.length) return `Просадка по весам: ${base}.`;
    return `Рабочая тренировка: ${base}.`;
  })();

  const observations: string[] = [];
  if (avgRpe != null) {
    const how = avgRpe >= 9 ? 'близко к отказу' : avgRpe >= 7.5 ? 'в рабочей зоне' : 'заметно легче рабочей зоны';
    observations.push(`Средний RPE ${avgRpe} — ${how}.`);
  }
  if (doneSets.length > 0 && doneSets.length < totalSets) {
    observations.push(`Не отмечено ${pluralRu(totalSets - doneSets.length, 'подход', 'подхода', 'подходов')} — либо не сделаны, либо забыли отметить.`);
  }
  const heaviest = [...(ctx.weekLoad ?? [])].sort((a, b) => b.share - a.share)[0];
  if (heaviest && heaviest.share >= 0.3) {
    observations.push(`За неделю больше всего досталось группе «${heaviest.muscle}» — ${Math.round(heaviest.share * 100)}% нагрузки.`);
  }
  const untouched = (ctx.weekLoad ?? []).filter((g) => g.share <= 0.02).map((g) => g.muscle);
  if (untouched.length > 0) {
    observations.push(`За неделю почти не работали: ${untouched.slice(0, 4).join(', ')}.`);
  }

  const nextSession: string[] = [];
  for (const ex of ctx.exercises) {
    const p = progress.find((x) => x.exercise === ex.name);
    const exRpes = ex.sets.filter((s) => s.done !== false).map((s) => s.rpe).filter((v): v is number => v != null);
    const maxRpe = exRpes.length > 0 ? Math.max(...exRpes) : null;
    const topWeight = Math.max(0, ...ex.sets.filter((s) => s.done !== false).map((s) => s.weight));
    if (topWeight <= 0) continue;
    if (p?.trend === 'down') {
      nextSession.push(`«${ex.name}»: повторить ${topWeight} кг, вес не добавлять — прошлый максимум пока не восстановлен.`);
    } else if (maxRpe != null && maxRpe <= 7.5) {
      nextSession.push(`«${ex.name}»: было легко (RPE ${maxRpe}) — можно прибавить 2,5 кг.`);
    } else if (maxRpe != null && maxRpe >= 9.5) {
      nextSession.push(`«${ex.name}»: работали на пределе (RPE ${maxRpe}) — оставьте ${topWeight} кг ещё на тренировку.`);
    }
  }

  const watch: string[] = [];
  for (const ex of ctx.exercises) {
    for (const s of ex.sets) {
      if (s.note && s.note.trim()) watch.push(`«${ex.name}», подход ${s.weight}×${s.reps}: ${s.note.trim()}`);
    }
  }
  for (const c of ctx.constraints ?? []) watch.push(c);

  return { headline, progress, observations, nextSession, watch };
}
