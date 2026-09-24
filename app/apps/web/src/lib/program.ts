import type { ClientProgram } from '@fit/shared';

/**
 * Какая неделя программы идёт сейчас: считаем от даты составления. Раньше клиенту
 * всегда показывалась первая неделя — на месячных шаблонах это было терпимо,
 * а на программе в 12 недель клиент бы три месяца видел веса вводной недели.
 *
 * Пройденная программа идёт по кругу, а не залипает на последней неделе: у
 * 4-недельного шаблона последняя — разгрузка, и вечная разгрузка хуже повтора.
 */
export function programProgress(program: Pick<ClientProgram, 'createdAt' | 'weeks'> | null | undefined, now = new Date()): { week: number; round: number } {
  if (!program || program.weeks.length === 0) return { week: 1, round: 1 };
  // «YYYY-MM-DD» — дата по часам тренера; считаем её местной полуночью, а не UTC
  const m = program.createdAt.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return { week: 1, round: 1 };
  const start = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const passed = Math.max(0, Math.floor(Math.round((today - start) / 86_400_000) / 7));
  const len = program.weeks.length;
  return { week: (passed % len) + 1, round: Math.floor(passed / len) + 1 };
}

export function currentProgramWeek(program: Pick<ClientProgram, 'createdAt' | 'weeks'> | null | undefined, now = new Date()): number {
  return programProgress(program, now).week;
}
