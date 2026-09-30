import type { ClientProgram } from '@fit/shared';
import { isTimedExercise, fmtSeconds } from '@fit/shared';

type ProgramLike = Pick<ClientProgram, 'createdAt' | 'weeks' | 'schedule' | 'upcoming' | 'lastDone'>;

/**
 * Следующая по порядку тренировка программы — для «плавающего графика» (без
 * расписания): день после последнего сделанного. Раньше без расписания день
 * брался по дню недели, и при плавающем графике тренировки перескакивали: в
 * понедельник «День 1», пропустил до четверга — уже «День 3», а «День 2» потерян.
 * Пройденная программа идёт по кругу.
 */
export function nextProgramDay(program: Pick<ClientProgram, 'weeks' | 'lastDone'> | null | undefined): { week: number; day: number } {
  const weeks = program?.weeks ?? [];
  if (!weeks.length) return { week: 1, day: 1 };
  const last = program?.lastDone;
  if (!last) return { week: weeks[0]!.week, day: 1 };
  const idx = weeks.findIndex((w) => w.week === last.week);
  const perWeek = weeks[idx]?.days.length ?? weeks[0]!.days.length;
  if (idx >= 0 && last.day < perWeek) return { week: last.week, day: last.day + 1 };
  return { week: weeks[(idx + 1) % weeks.length]!.week, day: 1 };
}

/**
 * Какая неделя программы идёт сейчас. В расписании — неделя ближайшей записи;
 * без расписания — неделя следующей по порядку тренировки (nextProgramDay): при
 * плавающем графике неделя сменяется, когда сделаны её тренировки, а не по календарю.
 */
export function programProgress(program: ProgramLike | null | undefined, now = new Date()): { week: number; round: number } {
  if (!program || program.weeks.length === 0) return { week: 1, round: 1 };
  // программа в расписании: идёт неделя ближайшей несделанной тренировки
  const next = program.schedule ? program.upcoming?.[0] : undefined;
  if (next) return { week: next.week, round: 1 };
  if (!program.schedule) return { week: nextProgramDay(program).week, round: 1 };
  // «YYYY-MM-DD» — дата по часам тренера; считаем её местной полуночью, а не UTC
  const m = program.createdAt.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return { week: 1, round: 1 };
  const start = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const passed = Math.max(0, Math.floor(Math.round((today - start) / 86_400_000) / 7));
  const len = program.weeks.length;
  return { week: (passed % len) + 1, round: Math.floor(passed / len) + 1 };
}

export function currentProgramWeek(program: ProgramLike | null | undefined, now = new Date()): number {
  return programProgress(program, now).week;
}

/** Тренировка программы, назначенная на сегодня (по расписанию). */
export function todaysProgramSession(program: Pick<ClientProgram, 'schedule' | 'upcoming'> | null | undefined, now = new Date()) {
  if (!program?.schedule) return null;
  const day = now.toDateString();
  return program.upcoming?.find((s) => new Date(s.scheduledAt).toDateString() === day) ?? null;
}

/** У программ из шаблонов фазы не записаны — у них классика: 3 недели роста и разгрузка. */
export function legacyPhase(week: number, total: number): 'intro' | 'build' | 'peak' | 'deload' {
  if (total === 4 && week === 4) return 'deload';
  return week === 1 ? 'intro' : week === 3 ? 'peak' : 'build';
}

/** «3×6–8» — диапазон для двойной прогрессии; у старых программ — одно число. */
export function repsLabel(ex: { reps: number; repsMin?: number | null; repsMax?: number | null; name?: string }): string {
  // планка и прочее «на время»: в reps секунды — «45 с», а не «45»
  if (isTimedExercise(ex.name)) return fmtSeconds(ex.reps);
  return ex.repsMin != null && ex.repsMax != null && ex.repsMin !== ex.repsMax ? `${ex.repsMin}–${ex.repsMax}` : String(ex.reps);
}

/** RPE → «запас 2»: сколько повторов оставить до отказа — понятнее, чем шкала RPE. */
export function rirLabel(rpe: number | null | undefined): string | null {
  if (rpe == null) return null;
  const rir = Math.max(0, Math.round((10 - rpe) * 2) / 2);
  return rir === 0 ? 'до отказа' : `запас ${String(rir).replace('.', ',')}`;
}

/** «темп 3-1-1-0»: опускать 3 с, пауза 1 с, поднять за 1 с, без паузы наверху. */
export function tempoLabel(tempo: string | null | undefined): string | null {
  return tempo ? `темп ${tempo}` : null;
}

/**
 * Следующая тренировка программы глазами тренера: запись из расписания (сегодняшняя
 * или ближайшая), а без расписания — следующая по порядку. У клиента «сегодня» может
 * быть отдых, а тренеру в карточке клиента нужна ближайшая работа.
 */
export function upcomingProgramDay(program: ClientProgram | null | undefined) {
  if (!program || !program.weeks.length) return null;
  const session = program.schedule ? program.upcoming?.[0] ?? null : null;
  const pos = session ? { week: session.week, day: session.day } : nextProgramDay(program);
  const week = program.weeks.find((w) => w.week === pos.week) ?? program.weeks[0]!;
  const day = week.days[pos.day - 1];
  if (!day) return null;
  return { week: week.week, dayNumber: pos.day, day, phase: week.phase ?? null, session };
}
