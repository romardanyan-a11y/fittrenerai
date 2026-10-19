import { pluralRu } from '@fit/domain';
import { Card } from './ui.js';

const MONTHS = ['янв', 'фев', 'мар', 'апр', 'май', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
const DAY = 86_400_000;

const toTime = (d: string) => Date.parse(`${d}T12:00:00Z`);
const ymd = (t: number) => new Date(t).toISOString().slice(0, 10);
/** понедельник недели, в которую попадает дата */
const mondayOf = (d: string) => ymd(toTime(d) - ((new Date(toTime(d)).getUTCDay() + 6) % 7) * DAY);

function localToday(): string {
  const n = new Date();
  return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}-${String(n.getDate()).padStart(2, '0')}`;
}

/**
 * Календарь постоянства: каждый день последних месяцев — клетка, тренировка — цветом.
 * Сетка «видно, как часто» мотивирует сильнее отдельной цифры серии: пустые недели
 * бросаются в глаза, заполненные — приятно копить.
 */
export function ActivityCalendar({
  history,
  weeks = 18,
  today = localToday(),
  forClient = true,
}: {
  history: Array<{ date: string; count: number }>;
  weeks?: number;
  today?: string;
  /** подпись для клиента («ты») или тренера (о клиенте) */
  forClient?: boolean;
}) {
  const byDate = new Map(history.map((h) => [h.date, h.count]));
  const firstMonday = ymd(toTime(mondayOf(today)) - (weeks - 1) * 7 * DAY);
  const cols = Array.from({ length: weeks }, (_, w) => Array.from({ length: 7 }, (_, d) => ymd(toTime(firstMonday) + (w * 7 + d) * DAY)));
  const shown = history.filter((h) => h.date >= firstMonday && h.date <= today);
  const total = shown.reduce((n, h) => n + h.count, 0);
  const activeWeeks = new Set(shown.map((h) => mondayOf(h.date))).size;
  const perWeek = Math.round((total / weeks) * 10) / 10;
  // название месяца — над неделей, где он начинается
  const monthOf = (col: string[]) => Number(col[0]!.slice(5, 7)) - 1;

  return (
    <Card>
      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 10, marginBottom: 4 }}>
        <span style={{ fontWeight: 650, fontSize: 'var(--t-md)' }}>Календарь тренировок</span>
        <span style={{ fontSize: 13, color: 'var(--text-mute)', whiteSpace: 'nowrap' }}>{Math.round(weeks / 4.35)} мес.</span>
      </div>
      <div style={{ fontSize: 13.5, color: 'var(--text-dim)', lineHeight: 1.4, marginBottom: 12 }}>
        {total === 0
          ? (forClient ? 'Первая тренировка закрасит первую клетку.' : 'Тренировок за это время не было.')
          // клиенту — что сделано, без «7 из 18 недель» и «≈0,8 в неделю»: это читалось упрёком
          // (разбор Impeccable 05.10); тренеру — полная картина постоянства
          : forClient
          ? `${pluralRu(total, 'тренировка', 'тренировки', 'тренировок')}${perWeek >= 1 ? ` · в среднем ${String(perWeek).replace('.', ',')} в неделю` : ''}`
          : `${pluralRu(total, 'тренировка', 'тренировки', 'тренировок')} · ${activeWeeks} из ${weeks} недель с тренировками${perWeek >= 0.5 ? ` · ≈${String(perWeek).replace('.', ',')} в неделю` : ''}`}
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: `16px repeat(${weeks}, minmax(0, 1fr))`, gap: 3, alignItems: 'center' }} role="img"
        aria-label={`Календарь тренировок за ${weeks} недель: ${pluralRu(total, 'тренировка', 'тренировки', 'тренировок')}`}>
        {/* месяцы над колонками: подпись растянута на все недели месяца (в одну узкую
            колонку «июн» не влезало), месяцу в одну неделю подпись не рисуем */}
        <span />
        {monthSpans(cols.map(monthOf)).map((m) => (
          <span key={`m${m.start}`} style={{ gridColumn: `span ${m.span}`, fontSize: 'var(--t-xs)', color: 'var(--text-mute)', height: 14, lineHeight: '14px', whiteSpace: 'nowrap', overflow: 'hidden' }}>
            {m.span >= 2 ? MONTHS[m.month] : ''}
          </span>
        ))}
        {Array.from({ length: 7 }, (_, d) => (
          <Row key={d} d={d} cols={cols} byDate={byDate} today={today} />
        ))}
      </div>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 5, marginTop: 10, fontSize: 12, color: 'var(--text-mute)' }}>
        нет
        <Cell count={0} />
        <Cell count={1} />
        <Cell count={2} />
        2+
      </div>
    </Card>
  );
}

/** Подряд идущие недели одного месяца — одним куском: [{месяц, с какой колонки, сколько колонок}]. */
function monthSpans(months: number[]): Array<{ month: number; start: number; span: number }> {
  const out: Array<{ month: number; start: number; span: number }> = [];
  months.forEach((m, i) => {
    const last = out[out.length - 1];
    if (last && last.month === m) last.span += 1;
    else out.push({ month: m, start: i, span: 1 });
  });
  return out;
}

function Row({ d, cols, byDate, today }: { d: number; cols: string[][]; byDate: Map<string, number>; today: string }) {
  return (
    <>
      <span style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)', lineHeight: 1 }}>{d === 0 ? 'пн' : d === 2 ? 'ср' : d === 4 ? 'пт' : ''}</span>
      {cols.map((col) => {
        const date = col[d]!;
        return <Cell key={date} count={date > today ? -1 : byDate.get(date) ?? 0} today={date === today} />;
      })}
    </>
  );
}

function Cell({ count, today }: { count: number; today?: boolean }) {
  const bg = count < 0 ? 'transparent'
    : count === 0 ? 'var(--surface-2)'
    // зелёным блином, как сделанный день недели на главной: была тренировка — светлее, две и больше — густо
    : count === 1 ? 'color-mix(in srgb, var(--plate-green) 55%, var(--surface-2))'
    : 'var(--plate-green)';
  return (
    <span
      aria-hidden
      style={{
        display: 'block', width: '100%', aspectRatio: '1', minWidth: 8, maxWidth: 16, borderRadius: 3.5, background: bg,
        // сегодня — красной рамкой, как «сегодня» в неделе на главной
        boxShadow: today ? 'inset 0 0 0 1.5px var(--plate-red)' : count < 0 ? 'inset 0 0 0 1px var(--surface-2)' : undefined,
      }}
    />
  );
}
