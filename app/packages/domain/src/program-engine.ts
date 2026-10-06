/**
 * Движок месячных программ: шаблон (@fit/shared/data/programs) + данные клиента
 * → конкретный план на 4 недели с весами и прогрессией.
 * Чистая функция — одинаково работает в API и в mock.
 */

export type ProgramScheme = 'strength' | 'hyper' | 'endurance' | 'core';

export interface ProgramTemplateInput {
  key: string;
  title: string;
  days: {
    title: string;
    focus: string[];
    exercises: { id: string; scheme: ProgramScheme }[];
  }[];
}

export interface ProgramClientCtx {
  level: 'beginner' | 'intermediate' | 'advanced' | null;
  sex: 'male' | 'female' | null;
}

export interface ProgramPlanExercise {
  exerciseId: string;
  scheme: ProgramScheme;
  sets: number;
  reps: number;
  weightKg: number | null;
  restSeconds: number;
}
export interface ProgramPlanDay {
  title: string;
  focus: string[];
  exercises: ProgramPlanExercise[];
}
export interface ProgramPlanWeek {
  week: number; // 1..4
  label: string;
  days: ProgramPlanDay[];
}
export interface ProgramPlan {
  templateKey: string;
  title: string;
  weeks: ProgramPlanWeek[];
}

const SCHEMES: Record<ProgramScheme, { sets: number; reps: number; rest: number }> = {
  strength: { sets: 5, reps: 5, rest: 180 },
  hyper: { sets: 4, reps: 10, rest: 90 },
  endurance: { sets: 3, reps: 15, rest: 60 },
  core: { sets: 3, reps: 15, rest: 45 },
};

const LEVEL_MULT: Record<string, number> = { beginner: 0.55, intermediate: 0.8, advanced: 1.0 };

/**
 * Неделя → (множитель веса, поправка повторов, доля подходов, подпись). Классика: 3 недели
 * роста + разгрузка. Разгрузка — как у генератора (strength.ts): подходов на 40 % меньше
 * (не меньше двух) и веса легче. Раньше подходов в разгрузку было столько же, а «Плана»
 * писал «объём −40 %» рядом с 54/54/54/54 подходами в неделю.
 */
const WEEKS: { wMult: number; repDelta: number; setsMult: number; label: string }[] = [
  { wMult: 1.0, repDelta: 0, setsMult: 1, label: 'Неделя 1 — вход' },
  { wMult: 1.025, repDelta: 0, setsMult: 1, label: 'Неделя 2 — прогрессия' },
  { wMult: 1.05, repDelta: 1, setsMult: 1, label: 'Неделя 3 — пик' },
  { wMult: 0.9, repDelta: -1, setsMult: 0.6, label: 'Неделя 4 — разгрузка' },
];

const round25 = (x: number) => Math.max(0, Math.round(x / 2.5) * 2.5);

export function buildProgram(
  tpl: ProgramTemplateInput,
  ctx: ProgramClientCtx,
  baseWeights: Record<string, number>,
): ProgramPlan {
  const levelMult = LEVEL_MULT[ctx.level ?? 'intermediate'] ?? 0.8;
  const sexMult = ctx.sex === 'female' ? 0.7 : 1.0;

  const weeks: ProgramPlanWeek[] = WEEKS.map((wk, wi) => ({
    week: wi + 1,
    label: wk.label,
    days: tpl.days.map((day) => ({
      title: day.title,
      focus: day.focus,
      exercises: day.exercises.map((ex) => {
        const scheme = SCHEMES[ex.scheme];
        const base = baseWeights[ex.id] ?? 0;
        const weight = base > 0 ? round25(base * levelMult * sexMult * wk.wMult) : null;
        // силовые растим весом; выносливость/кор — повторами
        const repDelta = ex.scheme === 'endurance' || ex.scheme === 'core' ? wk.repDelta * 2 : wk.repDelta;
        return {
          exerciseId: ex.id,
          scheme: ex.scheme,
          sets: wk.setsMult < 1 ? Math.max(2, Math.round(scheme.sets * wk.setsMult)) : scheme.sets,
          reps: Math.max(3, scheme.reps + repDelta),
          weightKg: weight,
          restSeconds: scheme.rest,
        };
      }),
    })),
  }));

  return { templateKey: tpl.key, title: tpl.title, weeks };
}

/**
 * День программы «по желанию» («День D (по желанию): руки и дельты»): в расписание его не
 * ставим, если дней недели выбрано меньше, чем тренировок, — но сделанный он засчитывается.
 * Так у Романа: три дня в неделю A, B, C и D, когда есть время (владелец 06.10.2026).
 */
export function isOptionalDay(title: string | null | undefined): boolean {
  return /по\s+желанию|необязательн|опционал|optional/i.test(title ?? '');
}
/** Тренировок в неделю без дней «по желанию». */
export function requiredDaysPerWeek(days: ReadonlyArray<{ title: string }>): number {
  return days.filter((d) => !isOptionalDay(d.title)).length;
}
