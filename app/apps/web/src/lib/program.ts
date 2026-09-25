import type { ClientProgram } from '@fit/shared';

/**
 * Какая неделя программы идёт сейчас: считаем от даты составления. Раньше клиенту
 * всегда показывалась первая неделя — на месячных шаблонах это было терпимо,
 * а на программе в 12 недель клиент бы три месяца видел веса вводной недели.
 *
 * Пройденная программа идёт по кругу, а не залипает на последней неделе: у
 * 4-недельного шаблона последняя — разгрузка, и вечная разгрузка хуже повтора.
 */
export function programProgress(program: Pick<ClientProgram, 'createdAt' | 'weeks' | 'schedule' | 'upcoming'> | null | undefined, now = new Date()): { week: number; round: number } {
  if (!program || program.weeks.length === 0) return { week: 1, round: 1 };
  // программа в расписании: идёт неделя ближайшей несделанной тренировки
  const next = program.schedule ? program.upcoming?.[0] : undefined;
  if (next) return { week: next.week, round: 1 };
  // «YYYY-MM-DD» — дата по часам тренера; считаем её местной полуночью, а не UTC
  const m = program.createdAt.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return { week: 1, round: 1 };
  const start = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const passed = Math.max(0, Math.floor(Math.round((today - start) / 86_400_000) / 7));
  const len = program.weeks.length;
  return { week: (passed % len) + 1, round: Math.floor(passed / len) + 1 };
}

export function currentProgramWeek(program: Pick<ClientProgram, 'createdAt' | 'weeks' | 'schedule' | 'upcoming'> | null | undefined, now = new Date()): number {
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
export function repsLabel(ex: { reps: number; repsMin?: number | null; repsMax?: number | null }): string {
  return ex.repsMin != null && ex.repsMax != null && ex.repsMin !== ex.repsMax ? `${ex.repsMin}–${ex.repsMax}` : String(ex.reps);
}

/** RPE → «запас 2»: сколько повторов оставить до отказа — понятнее, чем шкала RPE. */
export function rirLabel(rpe: number | null | undefined): string | null {
  if (rpe == null) return null;
  const rir = Math.max(0, Math.round((10 - rpe) * 2) / 2);
  return `запас ${String(rir).replace('.', ',')}`;
}
