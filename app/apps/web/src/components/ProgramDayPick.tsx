import type { ClientProgram, ProgramSession } from '@fit/shared';
import { Sheet, ListCard, ListRow, SectionTitle } from './ui.js';
import { Icon } from './Icon.js';
import { nextProgramDay } from '../lib/program.js';
import { pluralRu } from '@fit/domain';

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

export interface PickDay { week: number; day: number; title: string; exercises: number; status: DayStatus }

/** Дни недели программы со статусами: сделан, сегодня по расписанию, следующий по порядку, пропущен. */
export function programWeekDays(program: Pick<ClientProgram, 'weeks' | 'lastDone' | 'doneDays'>, booked: Pick<ProgramSession, 'week' | 'day'> | null): PickDay[] {
  const seq = nextProgramDay(program);
  const weekNo = booked?.week ?? seq.week;
  const week = program.weeks.find((w) => w.week === weekNo) ?? program.weeks[0];
  if (!week) return [];
  const done = new Set(program.doneDays ?? []);
  return week.days.map((d, i) => {
    const day = i + 1;
    const isDone = done.has(`${week.week}:${day}`);
    const status: DayStatus = isDone ? 'done'
      : booked && booked.week === week.week && booked.day === day ? 'today'
      : seq.week === week.week && seq.day === day ? 'next'
      : booked && booked.week === week.week && day < booked.day ? 'skipped'
      : 'later';
    return { week: week.week, day, title: d.title, exercises: d.exercises.length, status };
  });
}

/** Первый несделанный день недели раньше сегодняшнего по расписанию — «День 1 ещё не сделан». */
export function earlierUndone(days: PickDay[]): PickDay | null {
  return days.find((d) => d.status === 'skipped' || d.status === 'next') ?? null;
}

const HINT: Record<DayStatus, string> = {
  done: 'сделана',
  today: 'сегодня по расписанию',
  next: 'следующая по порядку',
  skipped: 'ещё не сделана',
  later: '',
};

export function ProgramDayPickSheet({ open, onClose, days, onPick, onWholeProgram, shownLabel = 'сегодня по расписанию' }: {
  open: boolean;
  onClose: () => void;
  days: PickDay[];
  /** подпись дня, что на карточке: «сегодня по расписанию» или «следующая по расписанию» */
  shownLabel?: string;
  onPick: (d: PickDay) => void;
  onWholeProgram: () => void;
}) {
  const week = days[0]?.week;
  return (
    <Sheet local open={open} onClose={onClose} title="Какую тренировку сегодня?">
      <p style={{ margin: '-4px 0 12px', fontSize: 14, lineHeight: 1.45, color: 'var(--text-dim)' }}>
        На главной — тренировка по расписанию. Можно сделать любой день недели: веса подставятся из программы.
      </p>
      {week != null && <SectionTitle>Неделя {week}</SectionTitle>}
      <ListCard style={{ background: 'var(--surface-2)' }}>
        {days.map((d, i) => (
          <ListRow key={`${d.week}-${d.day}`} first={i === 0} onClick={() => onPick(d)}>
            <span
              aria-hidden
              style={{
                width: 36, height: 36, borderRadius: 12, flexShrink: 0, display: 'grid', placeItems: 'center', fontWeight: 650, fontSize: 14,
                // сделано — зелёный блин, сегодня — красный, остальное — лунка (как «План»)
                background: d.status === 'done' ? 'var(--hero-green)' : d.status === 'today' ? 'var(--plate-red)' : 'var(--surface)',
                color: d.status === 'done' || d.status === 'today' ? '#fff' : 'var(--text)',
              }}
            >
              {d.status === 'done' ? <Icon name="check" size={18} strokeWidth={2.6} /> : d.day}
            </span>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontWeight: 600, fontSize: 'var(--t-md)', overflowWrap: 'anywhere' }}>{d.title}</div>
              <div style={{ fontSize: 13.5, color: d.status === 'skipped' || d.status === 'next' ? 'var(--partial)' : 'var(--text-mute)', marginTop: 1 }}>
                {[pluralRu(d.exercises, 'упражнение', 'упражнения', 'упражнений'), d.status === 'today' ? shownLabel : HINT[d.status]].filter(Boolean).join(' · ')}
              </div>
            </div>
            <Icon name="chevron" size={16} color="var(--text-mute)" />
          </ListRow>
        ))}
        <ListRow onClick={onWholeProgram}>
          <span aria-hidden style={{ width: 36, height: 36, borderRadius: 12, flexShrink: 0, display: 'grid', placeItems: 'center', background: 'var(--surface)', color: 'var(--text-dim)' }}>
            <Icon name="blocks" size={18} />
          </span>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontWeight: 600, fontSize: 'var(--t-md)' }}>Вся программа</div>
            <div style={{ fontSize: 13.5, color: 'var(--text-mute)', marginTop: 1 }}>другая неделя</div>
          </div>
          <Icon name="chevron" size={16} color="var(--text-mute)" />
        </ListRow>
      </ListCard>
    </Sheet>
  );
}
