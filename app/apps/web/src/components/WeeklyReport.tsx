import { useQuery } from '@tanstack/react-query';
import { reportWindow, reportFlags, type WeeklyReportAnswers } from '@fit/domain';
import { api } from '../api/index.js';
import { useOverlay } from '../store/ui.js';
import { haptics } from '../platform/telegram.js';
import { Card, Button, SectionTitle } from './ui.js';
import { Icon } from './Icon.js';

/**
 * Отчёт клиента за неделю (weekly check-in, как у Trainerize): карточка клиенту на главной
 * с пятницы по понедельник и «Отчёты за неделю» тренеру на «Сегодня». Не путать с
 * ежедневным «Как ты сегодня?» — тот про веса на сегодня, этот — про неделю целиком.
 */

const MONTHS = ['янв', 'фев', 'мар', 'апр', 'мая', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
/** «28 сен — 4 окт» по понедельнику недели. */
export function fmtReportWeek(weekStart: string): string {
  const [y, m, d] = weekStart.split('-').map(Number) as [number, number, number];
  const a = new Date(y, m - 1, d);
  const b = new Date(y, m - 1, d + 6);
  return `${a.getDate()} ${MONTHS[a.getMonth()]} — ${b.getDate()} ${MONTHS[b.getMonth()]}`;
}

/** Демо: ?reportday в адресе открывает окно отчёта в любой день (проверка экранов). */
function nowForReport(): Date {
  if (api.mode === 'mock' && typeof location !== 'undefined' && new URLSearchParams(location.search).has('reportday')) {
    const d = new Date();
    d.setDate(d.getDate() + ((5 - d.getDay() + 7) % 7)); // ближайшая пятница
    return d;
  }
  return new Date();
}

/** Клиенту тренера: «Отчёт за неделю» — заполнить или «отправлен, тренер ответит». */
export function WeeklyReportCard({ clientId }: { clientId: string }) {
  const { show } = useOverlay();
  const win = reportWindow(nowForReport());
  const { data: reports } = useQuery({
    queryKey: ['weekly-reports', clientId],
    queryFn: () => api.getWeeklyReports(clientId),
    enabled: Boolean(win && clientId),
    staleTime: 60_000,
  });
  if (!win || !reports) return null;
  const sent = reports.find((r) => r.weekStart === win.weekStart);
  if (sent) {
    return (
      <Card onClick={() => { haptics.selection(); show('weekly-report', { clientId, weekStart: win.weekStart }); }} style={{ marginTop: 12 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <span aria-hidden style={{ width: 32, height: 32, borderRadius: 10, flexShrink: 0, display: 'grid', placeItems: 'center', background: 'var(--surface-2)', color: 'var(--text-dim)' }}>
            <Icon name="check" size={16} strokeWidth={2.4} />
          </span>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontWeight: 800, fontSize: 'var(--t-sm)' }}>Отчёт за неделю отправлен</div>
            <div style={{ fontSize: 12, color: 'var(--text-mute)', lineHeight: 1.4, marginTop: 1 }}>
              {sent.coachReply ? 'Тренер ответил — ответ в «От тренера» ниже' : 'Тренер ответит здесь и в Telegram'}
            </div>
          </div>
          <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-dim)', textDecoration: 'underline', textUnderlineOffset: 3, flexShrink: 0 }}>изменить</span>
        </div>
      </Card>
    );
  }
  return (
    <Card style={{ marginTop: 12 }}>
      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 8 }}>
        <span style={{ fontWeight: 800, fontSize: 'var(--t-md)' }}>Отчёт за неделю</span>
        <span style={{ fontSize: 11.5, color: 'var(--text-mute)', flexShrink: 0 }}>{fmtReportWeek(win.weekStart)}</span>
      </div>
      <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-dim)', lineHeight: 1.45, margin: '4px 0 12px' }}>
        Минута: сон, энергия, питание и пара слов — тренер увидит, как прошла неделя, и ответит.
      </div>
      <Button variant="surface" full onClick={() => { haptics.selection(); show('weekly-report', { clientId, weekStart: win.weekStart }); }}>
        <Icon name="note" size={15} />
        Заполнить
      </Button>
    </Card>
  );
}

/** Коротко, на что смотреть в отчёте: слабые места и вопрос. */
export function reportSummary(a: WeeklyReportAnswers): string {
  const flags = reportFlags(a);
  const parts = [...flags, ...(a.question ? ['вопрос тренеру'] : [])];
  return parts.length ? parts.join(' · ') : 'всё ровно';
}

/** Тренеру на «Сегодня»: новые отчёты за неделю — нажал, прочитал, ответил. */
export function WeeklyReportsCard() {
  const { show } = useOverlay();
  const { data: reports = [] } = useQuery({ queryKey: ['coach-weekly-reports'], queryFn: () => api.getCoachWeeklyReports(), staleTime: 60_000 });
  if (!reports.length) return null;
  return (
    <div style={{ marginBottom: 14 }}>
      <SectionTitle>Отчёты за неделю · {reports.length}</SectionTitle>
      <Card style={{ padding: 6 }}>
        {reports.slice(0, 5).map((r, i) => (
          <button
            key={r.id}
            onClick={() => { haptics.selection(); show('weekly-review', { clientId: r.clientId, reportId: r.id }); }}
            aria-label={`Отчёт за неделю: ${r.clientName ?? 'клиент'}`}
            style={{
              display: 'flex', alignItems: 'center', gap: 10, width: '100%', padding: '10px 8px', border: 0, background: 'none', color: 'var(--text)', textAlign: 'left',
              borderTop: i ? '1px solid var(--line)' : 0,
            }}
          >
            <span aria-hidden style={{ width: 32, height: 32, borderRadius: 10, flexShrink: 0, display: 'grid', placeItems: 'center', background: 'var(--surface-2)', color: 'var(--text-dim)' }}>
              <Icon name="note" size={16} />
            </span>
            <span style={{ flex: 1, minWidth: 0 }}>
              <span style={{ display: 'block', fontWeight: 800, fontSize: 'var(--t-sm)', overflowWrap: 'anywhere' }}>{r.clientName ?? 'Клиент'}</span>
              <span style={{ display: 'block', fontSize: 12, color: 'var(--text-mute)', marginTop: 1, lineHeight: 1.35, overflowWrap: 'anywhere' }}>
                {fmtReportWeek(r.weekStart)} · {reportSummary(r.answers)}
              </span>
            </span>
            <Icon name="chevron" size={15} style={{ color: 'var(--text-mute)', flexShrink: 0 }} />
          </button>
        ))}
      </Card>
    </div>
  );
}
