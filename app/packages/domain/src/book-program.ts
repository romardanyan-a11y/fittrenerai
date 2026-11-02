import type { WeekPhase } from './strength.js';

/**
 * Программа из книги «РОСТ» → недели программы Setly. Данные — @fit/shared/data BOOK_PROGRAMS;
 * здесь только раскладка нагрузки по книге (Приложение 1, «Нагрузка внутри любого блока»):
 *
 * | недели | фаза      | подходы              | запас (база / изоляция) |
 * | 1–2    | освоение  | на 1 меньше          | 3–4                     |
 * | 3–6    | набор     | как указано          | 2–3 / 1–2               |
 * | 7–11   | прогресс  | как указано          | 1–2 / 0–1               |
 * | 12     | лёгкая    | половина             | тот же вес              |
 *
 * Запас переводим в RPE (10 − запас, середина диапазона). Поддержка на перерыв — ровно:
 * подходы как указаны, запас 1–2, без лёгкой недели. Вес считает вызывающий (`weightFor`) —
 * от силовых человека; тут только какие повторы и какое RPE. Рабочая неделя чуть тяжелее
 * прошлой (как в periodize): так видна двойная прогрессия, а «живая программа» поправит по факту.
 */

export interface BookExerciseInput {
  id: string;
  sets: number;
  repsMin: number;
  repsMax: number;
  restSeconds: number;
  role: 'main' | 'secondary' | 'accessory' | 'core';
  note?: string;
}
export interface BookProgramInput {
  level: 'beginner' | 'intermediate' | 'advanced';
  weeks: number;
  load: 'block' | 'keep';
  days: Array<{ title: string; focus: string[]; exercises: BookExerciseInput[] }>;
  weeksPattern?: [number[], number[]];
}

export interface BookWeekExercise {
  exerciseId: string;
  name: string;
  mediaId: string | null;
  scheme: 'strength' | 'hyper' | 'endurance' | 'core';
  sets: number;
  reps: number;
  repsMin?: number;
  repsMax?: number;
  weightKg: number | null;
  restSeconds: number;
  targetRpe: number | null;
  role: BookExerciseInput['role'];
  note?: string;
}
export interface BookWeek {
  week: number;
  label: string;
  phase: WeekPhase;
  block: number;
  days: Array<{ title: string; focus: string[]; exercises: BookWeekExercise[] }>;
}

export interface BookPhaseSpec {
  phase: WeekPhase;
  label: string;
  /** RPE базовых (main/secondary) и изоляции */
  rpeBase: number;
  rpeIso: number;
  sets: (n: number) => number;
}

const PHASES: Record<'intro' | 'build' | 'peak' | 'deload', BookPhaseSpec> = {
  intro: { phase: 'intro', label: 'освоение', rpeBase: 6.5, rpeIso: 6.5, sets: (n) => Math.max(1, n - 1) },
  build: { phase: 'build', label: 'набор', rpeBase: 7.5, rpeIso: 8.5, sets: (n) => n },
  peak: { phase: 'peak', label: 'прогресс', rpeBase: 8.5, rpeIso: 9.5, sets: (n) => n },
  deload: { phase: 'deload', label: 'лёгкая', rpeBase: 6.5, rpeIso: 7, sets: (n) => Math.max(1, Math.round(n / 2)) },
};
const KEEP: BookPhaseSpec = { phase: 'build', label: 'поддержка', rpeBase: 8.5, rpeIso: 8.5, sets: (n) => n };

/** Фаза недели блока по книге: 12 недель → 2 + 4 + 5 + 1; короче — пропорционально, лёгкая последней. */
export function bookPhaseOf(week: number, total: number, load: BookProgramInput['load']): BookPhaseSpec {
  if (load === 'keep') return KEEP;
  if (total >= 4 && week === total) return PHASES.deload;
  const work = total >= 4 ? total - 1 : total;
  const intro = Math.max(1, Math.round((work * 2) / 11));
  const build = Math.max(1, Math.round((work * 6) / 11));
  if (week <= intro) return PHASES.intro;
  if (week <= build) return PHASES.build;
  return PHASES.peak;
}

const GROWTH_PER_WEEK = { beginner: 0.012, intermediate: 0.006, advanced: 0.003 } as const;
const GROWTH_CAP = { beginner: 1.2, intermediate: 1.1, advanced: 1.05 } as const;

export function buildBookWeeks(
  p: BookProgramInput,
  opts: {
    /** упражнение каталога: имя, гифка; null — пропустить (нет в каталоге и замены) */
    resolve: (id: string) => { exerciseId: string; name: string; mediaId: string | null } | null;
    /** рабочий вес под повторы и RPE (growth — ожидаемый прирост к этой неделе); null — без веса */
    weightFor: (exerciseId: string, reps: number, rpe: number, growth: number) => number | null;
  },
): BookWeek[] {
  const total = Math.max(1, Math.min(16, Math.round(p.weeks)));
  const out: BookWeek[] = [];
  let worked = 0;
  // лёгкая неделя — «тот же вес», что в последнюю рабочую
  const lastWeight = new Map<string, number | null>();
  for (let w = 1; w <= total; w++) {
    const spec = bookPhaseOf(w, total, p.load);
    const deload = spec.phase === 'deload';
    if (w > 1 && !deload) worked += 1;
    const growth = Math.min(GROWTH_CAP[p.level], 1 + worked * GROWTH_PER_WEEK[p.level]);
    const order = p.weeksPattern ? p.weeksPattern[(w - 1) % 2]! : p.days.map((_, i) => i);
    out.push({
      week: w,
      label: `Неделя ${w} — ${spec.label}`,
      phase: spec.phase,
      block: 0,
      days: order.map((di) => {
        const d = p.days[di]!;
        return {
          title: d.title,
          focus: d.focus,
          exercises: d.exercises.flatMap((x): BookWeekExercise[] => {
            const r = opts.resolve(x.id);
            if (!r) return [];
            const core = x.role === 'core';
            const reps = Math.round((x.repsMin + x.repsMax) / 2);
            const rpe = core ? null : x.role === 'accessory' ? spec.rpeIso : spec.rpeBase;
            const key = `${di}:${r.exerciseId}`;
            const weightKg = core || rpe == null ? null
              : deload && lastWeight.has(key) ? lastWeight.get(key)!
              : opts.weightFor(r.exerciseId, reps, rpe, growth);
            if (!deload) lastWeight.set(key, weightKg);
            return [{
              exerciseId: r.exerciseId, name: r.name, mediaId: r.mediaId,
              scheme: core ? 'core' : x.repsMax <= 6 ? 'strength' : x.role === 'accessory' && x.repsMin >= 12 ? 'endurance' : 'hyper',
              sets: spec.sets(x.sets), reps,
              ...(x.repsMin !== x.repsMax ? { repsMin: x.repsMin, repsMax: x.repsMax } : {}),
              weightKg, restSeconds: x.restSeconds, targetRpe: rpe, role: x.role,
              ...(x.note ? { note: x.note } : {}),
            }];
          }),
        };
      }),
    });
  }
  return out;
}

/** Запас повторов фазы словами — для пояснения программы. */
export function bookLoadText(load: BookProgramInput['load'], weeks: number): string {
  if (load === 'keep') return 'Подходы и повторы — как в книге, каждый подход тяжело: запас 1–2 повтора.';
  return weeks >= 12
    ? 'Нагрузка — как в книге: недели 1–2 — освоение (подходов на 1 меньше, запас 3–4), 3–6 — набор, 7–11 — прогресс, 12-я — лёгкая (половина подходов, тот же вес). Сделал верх диапазона во всех подходах — прибавляй вес.'
    : 'Нагрузка — как в книге: сначала освоение, потом набор и прогресс, последняя неделя — лёгкая. Сделал верх диапазона во всех подходах — прибавляй вес.';
}
