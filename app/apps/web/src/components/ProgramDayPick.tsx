import type { ClientProgram, ProgramSession } from '@fit/shared';
import { dayIsOptional } from '@fit/domain';
import { dayLetter } from './Momentum.js';
import { nextProgramDay } from '../lib/program.js';

/**
 * Какую тренировку программы сделать сегодня (владелец 15.10.2026: «у жены по плану
 * день 1, а высветился день 2, и она не знала, куда зайти, чтобы выбрать другую»).
 *
 * Карточка дня показывает тренировку по расписанию — какой день стоит на сегодняшнюю дату.
 * Если раньше на неделе тренировка не сделана (пропустили или сделали что-то другое),
 * расписание всё равно ведёт дальше по датам. Здесь видно, что сделано, что сегодня по
 * расписанию и что следующее по порядку, — и любой день начинается одним касанием.
 */
export type DayStatus = 'done' | 'today' | 'next' | 'skipped' | 'later';

export interface PickDay { week: number; day: number; title: string; exercises: number; status: DayStatus; optional: boolean }

/** Буква дня на кнопке: из названия («День А: …», «Б»), иначе по месту. После перестановки место и название расходятся. */
export function dayChipLabel(title: string, day: number): string {
  const m = /^(?:день\s+|тренировка\s+)?([a-zа-яё0-9])(?=$|[\s:.,—-])/i.exec(title.trim());
  return m ? m[1]!.toUpperCase() : dayLetter(day);
}

/** Дни недели программы со статусами: сделан, сегодня по расписанию, следующий по порядку, пропущен. */
export function programWeekDays(program: Pick<ClientProgram, 'weeks' | 'lastDone' | 'doneDays'>, booked: Pick<ProgramSession, 'week' | 'day'> | null): PickDay[] {
  const seq = nextProgramDay(program);
  const weekNo = booked?.week ?? seq.week;
  const week = program.weeks.find((w) => w.week === weekNo) ?? program.weeks[0];
  if (!week) return [];
  const done = new Set(program.doneDays ?? []);
  const list = week.days.map((d, i): PickDay => {
    const day = i + 1;
    const isDone = done.has(`${week.week}:${day}`);
    const status: DayStatus = isDone ? 'done'
      : booked && booked.week === week.week && booked.day === day ? 'today'
      : seq.week === week.week && seq.day === day ? 'next'
      : booked && booked.week === week.week && day < booked.day ? 'skipped'
      : 'later';
    return { week: week.week, day, title: d.title, exercises: d.exercises.length, status, optional: dayIsOptional(d) };
  });
  // неделя закрыта, а день «по желанию» не сделан: пока следующая не начата, его ещё можно сделать
  const last = program.lastDone;
  const prev = last && last.week !== week.week && ![...done].some((k) => k.startsWith(`${week.week}:`))
    ? program.weeks.find((w) => w.week === last.week) : undefined;
  const extra: PickDay[] = (prev?.days ?? []).flatMap((d, i) => (dayIsOptional(d) && !done.has(`${prev!.week}:${i + 1}`)
    ? [{ week: prev!.week, day: i + 1, title: d.title, exercises: d.exercises.length, status: 'later' as const, optional: true }] : []));
  return [...list, ...extra];
}

/** Первый несделанный день недели раньше сегодняшнего по расписанию — «День 1 ещё не сделан». */
export function earlierUndone(days: PickDay[]): PickDay | null {
  return days.find((d) => !d.optional && (d.status === 'skipped' || d.status === 'next')) ?? null;
}
