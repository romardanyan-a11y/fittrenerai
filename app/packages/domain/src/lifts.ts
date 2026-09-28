import { e1rmFromSet, E1RM_MAX } from './strength.js';
import type { MomentumWorkout } from './momentum.js';

/**
 * «Расчётный максимум на раз» по упражнениям — плитки «Прогресса», как в «Роме»:
 * с чего человек начал, где он сейчас и кривая между ними.
 *
 * Точка — лучший подход дня (Эпли, как везде в приложении). Старт — первый день
 * в окне, «сейчас» — последний, а не лучший за всё время: после разгрузки плитка
 * честно покажет спад, и рост после неё тоже будет виден.
 */

export interface LiftTrend {
  exerciseId: string;
  name: string;
  /** расчётный 1ПМ в первый и последний день, кг */
  start: number;
  now: number;
  /** лучший день в окне, кг */
  best: number;
  /** изменение «сейчас» к старту, %, одна цифра после запятой */
  changePct: number;
  /** сколько дней было это упражнение */
  sessions: number;
  /** лучший подход каждого дня, от старых к новым — для мини-графика (последние 12) */
  points: number[];
  /** первый день «YYYY-MM-DD» */
  since: string;
}

/** Больше 20 повторов формула уже не про силу — такие подходы в расчёт не берём. */
const MAX_REPS = 20;
const POINTS = 12;

export function liftTrends(workouts: MomentumWorkout[], max = 6): LiftTrend[] {
  const byEx = new Map<string, { name: string; days: Map<string, number> }>();
  for (const w of workouts) {
    for (const e of w.exercises) {
      let best = 0;
      for (const s of e.sets) {
        if (!s.done || s.weight <= 0 || s.reps <= 0 || s.reps > MAX_REPS) continue;
        const v = e1rmFromSet(s.weight, s.reps);
        if (v <= E1RM_MAX) best = Math.max(best, v);
      }
      if (best <= 0) continue;
      const entry = byEx.get(e.exerciseId) ?? { name: e.name, days: new Map<string, number>() };
      entry.days.set(w.date, Math.max(entry.days.get(w.date) ?? 0, best));
      byEx.set(e.exerciseId, entry);
    }
  }

  const trends: LiftTrend[] = [];
  for (const [exerciseId, { name, days }] of byEx) {
    // по одному дню движения не видно — такую плитку не показываем
    if (days.size < 2) continue;
    const series = [...days.entries()].sort((a, b) => a[0].localeCompare(b[0]));
    const values = series.map(([, v]) => v);
    const start = values[0]!;
    const now = values[values.length - 1]!;
    trends.push({
      exerciseId,
      name,
      start: Math.round(start),
      now: Math.round(now),
      best: Math.round(Math.max(...values)),
      changePct: Math.round((now / start - 1) * 1000) / 10,
      sessions: series.length,
      points: values.slice(-POINTS).map((v) => Math.round(v * 10) / 10),
      since: series[0]![0],
    });
  }
  // сначала то, что человек делает чаще всего — там прогресс заметнее и важнее
  return trends.sort((a, b) => b.sessions - a.sessions || b.now - a.now).slice(0, max);
}
