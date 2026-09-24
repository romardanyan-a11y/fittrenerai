import type { ClientProgram } from '@fit/shared';

/**
 * Какая неделя программы идёт сейчас: считаем от даты составления. Раньше клиенту
 * всегда показывалась первая неделя — на месячных шаблонах это было терпимо,
 * а на программе в 12 недель клиент бы три месяца видел веса вводной недели.
 */
export function currentProgramWeek(program: Pick<ClientProgram, 'createdAt' | 'weeks'> | null | undefined, now = new Date()): number {
  if (!program || program.weeks.length === 0) return 1;
  const start = Date.parse(program.createdAt);
  if (Number.isNaN(start)) return 1;
  const n = Math.floor((now.getTime() - start) / (7 * 86_400_000)) + 1;
  return Math.min(program.weeks.length, Math.max(1, n));
}
