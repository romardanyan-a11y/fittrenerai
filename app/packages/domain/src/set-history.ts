/**
 * История упражнения и «в прошлый раз» — с учётом подходов без веса.
 *
 * Раньше ручка истории и «прошлый раз» отбрасывали подходы с весом 0: у подтягиваний своим
 * весом, отжиманий и планки истории не было, в «Списке» стояло «первый раз», хотя человек делал
 * их неделю назад. Теперь подход без веса — тоже история (повторы или секунды: у упражнений на
 * время в reps лежат секунды). Расчёты, которым нужен вес (максимум на раз, рекорды, совет
 * веса), по-прежнему видят только подходы с весом.
 */
import { e1rm } from './e1rm.js';

export interface HistorySet {
  weight: number;
  reps: number;
}

/**
 * Какой подход лучше в одной тренировке — то же правило, что в «Прогрессе» упражнения
 * (exercise-progress): подход с весом сильнее подхода без веса, без веса у обоих — больше повторов
 * (секунд), с весом у обоих — больший расчётный максимум на раз (60×10 сильнее 70×3).
 */
export function bestOfSession<T extends HistorySet>(cur: T | null | undefined, cand: T): T {
  if (!cur) return cand;
  const curW = cur.weight > 0, candW = cand.weight > 0;
  if (curW !== candW) return candW ? cand : cur;
  if (!candW) return cand.reps > cur.reps ? cand : cur;
  return e1rm(cand.weight, cand.reps) > e1rm(cur.weight, cur.reps) ? cand : cur;
}

export interface HistoryRow extends HistorySet {
  /** тренировка — по ней подходы группируются */
  sessionKey: string;
  at: Date;
}

export interface SessionBest extends HistorySet {
  at: Date;
  /** расчётный максимум на раз; 0 у подхода без веса */
  e1rm: number;
}

export interface SetHistory {
  /** по одному лучшему подходу на тренировку, свежие первыми */
  sessions: SessionBest[];
  /** лучший максимум на раз — только по подходам с весом; нет таких — null */
  bestE1rm: number | null;
}

/** История по тренировкам: подход без повторов (и секунд) — не подход, остальное в счёт. */
export function historyBySession(rows: HistoryRow[]): SetHistory {
  const by = new Map<string, HistoryRow>();
  for (const r of rows) {
    if (!(r.reps > 0)) continue;
    const w = r.weight > 0 ? r.weight : 0;
    const cand = { ...r, weight: w };
    by.set(r.sessionKey, bestOfSession(by.get(r.sessionKey), cand));
  }
  const sessions = [...by.values()]
    .map((r) => ({ at: r.at, weight: r.weight, reps: r.reps, e1rm: r.weight > 0 ? e1rm(r.weight, r.reps) : 0 }))
    .sort((a, b) => b.at.getTime() - a.at.getTime());
  const weighted = sessions.filter((s) => s.weight > 0);
  return {
    sessions,
    bestE1rm: weighted.length > 0 ? Math.round(Math.max(...weighted.map((s) => s.e1rm))) : null,
  };
}

/**
 * Лучший прошлый подход для «в прошлый раз». По умолчанию — только с весом: на этом стоят
 * рекорды недели, рекорды отчёта и анализ тренировки (максимум 0 дал бы деление на ноль).
 * bodyweight — для подсказки «в прошлый раз»: подходов с весом нет — лучший без веса.
 */
export function pickPrev(rows: HistorySet[], opts: { bodyweight?: boolean } = {}): { weight: number; reps: number; e1rm: number } | null {
  let best: { weight: number; reps: number; e1rm: number } | null = null;
  let bodyweight: { weight: number; reps: number; e1rm: number } | null = null;
  for (const s of rows) {
    if (!(s.reps > 0)) continue;
    if (s.weight > 0) {
      const v = e1rm(s.weight, s.reps);
      if (!best || v > best.e1rm) best = { weight: s.weight, reps: s.reps, e1rm: v };
    } else if (!bodyweight || s.reps > bodyweight.reps) {
      bodyweight = { weight: 0, reps: s.reps, e1rm: 0 };
    }
  }
  return best ?? (opts.bodyweight ? bodyweight : null);
}
