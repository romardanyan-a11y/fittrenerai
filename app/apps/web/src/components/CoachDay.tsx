import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { pluralRu } from '@fit/domain';
import { api } from '../api/index.js';
import type { CoachDay, ScheduledSession } from '../api/types.js';
import { Icon } from './Icon.js';
import { Card, ListCard, ListRow, Button, Avatar, SectionTitle, Skeleton } from './ui.js';
import { WeekDays } from './Momentum.js';
import { fmtTime } from '../lib/dates.js';
import { errorText } from '../lib/errors.js';
import { useTransitionNav } from '../lib/transitions.js';
import { useWorkout } from '../store/workout.js';
import { useApp } from '../store/app.js';
import { haptics } from '../platform/telegram.js';
import { ResponseBadge } from './ResponseBadge.js';

/*
 * День тренера: записи на сегодня и дни рождения. Жили вверху «Клиентов», теперь —
 * на вкладке «Сегодня» (CoachTodayScreen), а «Клиенты» остались списком.
 */

const plural = (n: number, one: string, few: string, many: string) => pluralRu(n, one, few, many).replace(/^\d+ /, '');

/** «через 40 мин» / «через 2 ч» / «идёт» — до начала записи. */
function startsIn(iso: string, now: number): string {
  const min = Math.round((new Date(iso).getTime() - now) / 60000);
  if (min <= 0) return min > -60 ? 'сейчас' : 'прошла';
  if (min < 60) return `через ${min} мин`;
  const h = Math.floor(min / 60);
  return `через ${h} ч${min % 60 >= 30 ? ' 30 мин' : ''}`;
}

/**
 * Записи на сегодня — как «Тренировка дня» у клиента: ближайшая крупной цветной
 * карточкой с одной кнопкой, остальные — списком под ней. Ответ клиента из бота
 * («придёт» / «просит перенести») видно сразу.
 */
export function TodaySessions({ onStart, onOpen, onPlan }: {
  onStart: (clientId: string, sessionId: string) => void;
  onOpen: (clientId: string) => void;
  onPlan: () => void;
}) {
  const { data: sessions = [], isLoading } = useQuery({ queryKey: ['schedule'], queryFn: () => api.getSchedule() });
  // «через 40 мин» должно тикать, пока экран открыт
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(t);
  }, []);
  const today = new Date(now).toDateString();
  const todays = sessions.filter((s) => new Date(s.scheduledAt).toDateString() === today);
  if (isLoading) return <Skeleton height={236} radius={26} style={{ marginBottom: 'var(--s-4)' }} />;

  if (todays.length === 0) {
    return (
      <Card style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 'var(--s-4)' }}>
        <span style={{ width: 44, height: 44, borderRadius: 14, flexShrink: 0, display: 'grid', placeItems: 'center', background: 'var(--surface-2)', color: 'var(--text-dim)' }}>
          <Icon name="calendar" size={20} />
        </span>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontWeight: 800, fontSize: 15 }}>Сегодня записей нет</div>
          <div style={{ fontSize: 12.5, color: 'var(--text-mute)', marginTop: 2, lineHeight: 1.4 }}>Свободный день — можно записать клиента</div>
        </div>
        <Button variant="surface" onClick={onPlan} style={{ minHeight: 38, padding: '0 12px', fontSize: 13, flexShrink: 0 }}>
          Записать
        </Button>
      </Card>
    );
  }

  // ближайшая ещё не прошедшая (с запасом в час: тренировка могла начаться чуть раньше)
  const next = todays.find((s) => new Date(s.scheduledAt).getTime() > now - 60 * 60000) ?? null;
  const rest = todays.filter((s) => s !== next);
  return (
    <div style={{ marginBottom: 'var(--s-4)' }}>
      {next && <SessionHero s={next} now={now} onStart={() => onStart(next.clientId, next.id)} onOpen={() => onOpen(next.clientId)} />}
      {rest.length > 0 && (
        <>
          <SectionTitle>{next ? 'Ещё сегодня' : 'Сегодня'}</SectionTitle>
          <ListCard>
            {rest.map((s, i) => (
              <ListRow key={s.id} first={i === 0} onClick={() => onStart(s.clientId, s.id)}>
                <div className="num" style={{ width: 58, flexShrink: 0, fontSize: 17, fontWeight: 800 }}>{fmtTime(s.scheduledAt)}</div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  {/* имя переносится, а не обрезается: «Анна Сок…» — это уже не имя */}
                  <div style={{ fontWeight: 700, fontSize: 'var(--t-md)', overflowWrap: 'anywhere' }}>{s.clientName}</div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', columnGap: 6, alignItems: 'center', fontSize: 'var(--t-xs)', color: 'var(--text-mute)', marginTop: 2 }}>
                    <span style={{ overflowWrap: 'anywhere' }}>{s.title}</span>
                    {s.clientResponse && <ResponseBadge response={s.clientResponse} />}
                  </div>
                </div>
                <span
                  style={{
                    display: 'inline-flex', alignItems: 'center', gap: 5, flexShrink: 0, padding: '8px 12px', borderRadius: 12,
                    background: 'var(--surface-2)', color: 'var(--text-dim)', border: '1px solid var(--line)', fontWeight: 800, fontSize: 12.5,
                  }}
                >
                  <Icon name="play" size={12} strokeWidth={2.4} />
                  Начать
                </span>
              </ListRow>
            ))}
          </ListCard>
        </>
      )}
    </div>
  );
}

/**
 * Ближайшая тренировка — та же большая карточка, что «Тренировка дня» у клиента:
 * время крупно, кто и что, одна белая кнопка. Тап по карточке — карточка клиента.
 */
function SessionHero({ s, now, onStart, onOpen }: { s: ScheduledSession; now: number; onStart: () => void; onOpen: () => void }) {
  return (
    <div
      onClick={onOpen}
      className="day-hero"
      data-tour="coach-next"
      data-clip-ok
      style={{
        // фон — гриф с насечкой из .day-hero (облик «Мел и гриф»), а не цветной градиент
        position: 'relative', overflow: 'hidden', borderRadius: 16, padding: '20px 20px 18px', color: '#fff', cursor: 'pointer',
      }}
    >
      {/* карточка открывается касанием, а для клавиатуры и диктора — отдельной кнопкой:
          раньше вся карточка была кнопкой, и «Начать тренировку» оказывалась кнопкой в кнопке */}
      <button type="button" className="row-open" aria-label={`Открыть карточку клиента: ${s.clientName}`} onClick={(e) => { e.stopPropagation(); onOpen(); }} />
      <span aria-hidden className="day-hero-ring" />
      <div style={{ position: 'relative', display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 }}>
        <div style={{ minWidth: 0 }}>
          <div style={{ fontSize: 13, fontWeight: 600, opacity: 0.9 }}>Следующая тренировка · {startsIn(s.scheduledAt, now)}</div>
          <div className="display" style={{ fontSize: 40, fontWeight: 700, lineHeight: 1, marginTop: 10, fontVariantNumeric: 'tabular-nums' }}>{fmtTime(s.scheduledAt)}</div>
          <div style={{ fontSize: 19, fontWeight: 700, marginTop: 10, lineHeight: 1.2, overflowWrap: 'anywhere' }}>{s.clientName}</div>
          <div style={{ fontSize: 14, opacity: 0.85, marginTop: 3, overflowWrap: 'anywhere' }}>{s.title}</div>
        </div>
        <span style={{ flexShrink: 0, borderRadius: 20, padding: 2, background: 'rgba(255,255,255,.28)' }}>
          <Avatar name={s.clientName} size={52} />
        </span>
      </div>
      {s.clientResponse && (
        <span
          style={{
            position: 'relative', display: 'inline-flex', alignItems: 'center', gap: 5, marginTop: 12, padding: '5px 10px',
            borderRadius: 999, background: 'rgba(255,255,255,.18)', fontSize: 12.5, fontWeight: 700,
          }}
        >
          <Icon name={s.clientResponse === 'confirmed' ? 'check' : 'refresh'} size={12} strokeWidth={2.6} />
          {s.clientResponse === 'confirmed' ? 'Придёт — подтверждено в боте' : 'Просит перенести — напишите клиенту'}
        </span>
      )}
      <button
        onClick={(e) => { e.stopPropagation(); onStart(); }}
        style={{
          position: 'relative', marginTop: 16, width: '100%', height: 52, borderRadius: 16, border: 0,
          display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8,
          background: 'rgba(255,255,255,.96)', color: '#121416', fontWeight: 700, fontSize: 16,
        }}
      >
        Начать тренировку
        <Icon name="chevron" size={18} strokeWidth={2.4} />
      </button>
    </div>
  );
}

/**
 * Неделя тренера — та же полоса, что у клиента: зелёный день — всё проведено,
 * сегодня — в обводке, под числом — сколько записей. Тап по дню — расписание на него.
 * Живёт в карточке с кольцами (RingsWeek), как неделя клиента.
 */
export function CoachWeekStrip({ day, onPick }: { day: CoachDay; onPick: (date: string) => void }) {
  const first = day.week[0];
  if (!first) return null;
  const todayIdx = day.week.findIndex((d) => d.date === day.today);
  const total = day.week.reduce((a, d) => a + d.planned + d.done, 0);
  const done = day.week.reduce((a, d) => a + d.done, 0);
  return (
    <>
      <WeekDays
        start={new Date(`${first.date}T12:00:00`)}
        today={todayIdx}
        diameter={34}
        onPick={(i) => { const d = day.week[i]; if (d) { haptics.selection(); onPick(d.date); } }}
        days={day.week.map((d) => {
          const n = d.planned + d.done;
          return { done: d.done > 0 && d.planned === 0 && d.date <= day.today, dots: { done: d.done, planned: d.planned }, dim: d.date < day.today && !n };
        })}
      />
      <div style={{ margin: '8px 8px 0', fontSize: 'var(--t-sm)', lineHeight: 1.4, color: 'var(--text-mute)' }}>
        {total
          ? (<>
              {`На неделе ${total} ${plural(total, 'тренировка', 'тренировки', 'тренировок')} · проведено ${done}`}
              {/* точки под датами — записи: зелёные проведены, серые впереди (раньше — число и объяснение словами) */}
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, marginLeft: 8, whiteSpace: 'nowrap' }}>
                <span aria-hidden style={{ width: 5, height: 5, borderRadius: 999, background: 'var(--text)' }} />было
                <span aria-hidden style={{ width: 5, height: 5, borderRadius: 999, background: 'var(--text-mute)', marginLeft: 4 }} />записано
              </span>
            </>)
          : 'На этой неделе записей нет — нажмите на день, чтобы записать клиента'}
      </div>
    </>
  );
}

/**
 * Тренировку начали и забыли закончить: таймер в центре меню показывал «617:29», и
 * непонятно было, что с этим делать. Через 4 часа спрашиваем прямо: завершить или отменить.
 */
export function StaleWorkoutBanner() {
  const workout = useWorkout((s) => s.workout);
  const startedAtMs = useWorkout((s) => s.startedAtMs);
  const go = useTransitionNav();
  const confirm = useApp((s) => s.confirm);
  const toast = useApp((s) => s.toast);
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  if (!workout || !startedAtMs) return null;
  const hours = Math.floor((Date.now() - startedAtMs) / 3_600_000);
  if (hours < STALE_HOURS) return null;
  const w = workout;

  async function cancel() {
    const ok = await confirm({
      title: 'Отменить тренировку?',
      message: 'Отметки подходов не сохранятся. Если тренировка была в расписании — она вернётся туда.',
      confirmLabel: 'Отменить тренировку',
    });
    if (!ok) return;
    setBusy(true);
    try {
      await api.cancelWorkout(w.id).catch((e: unknown) => {
        // на сервере её уже нет (закрыли с другого устройства) — просто убираем у себя
        if (!(e instanceof Error && /NOT_FOUND/.test(e.message))) throw e;
      });
      useWorkout.getState().clear();
      void qc.invalidateQueries();
      toast('Тренировка отменена');
    } catch (e) {
      toast(errorText(e, 'Не удалось отменить'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card style={{ marginBottom: 12 }}>
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12 }}>
        <span style={{ width: 40, height: 40, borderRadius: 13, flexShrink: 0, display: 'grid', placeItems: 'center', background: 'var(--surface-2)', color: 'var(--partial)' }}>
          <Icon name="timer" size={19} />
        </span>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontWeight: 800, fontSize: 15 }}>Тренировка идёт уже {hoursRu(hours)}</div>
          <div style={{ fontSize: 12.5, color: 'var(--text-mute)', marginTop: 2, lineHeight: 1.4 }}>
            {w.title ? `«${w.title}» — ` : ''}похоже, её забыли завершить
          </div>
        </div>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 8, marginTop: 12 }}>
        <Button variant="surface" disabled={busy} onClick={() => go(`/clients/${w.clientId}/workout`)}>Завершить</Button>
        <Button variant="surface" disabled={busy} onClick={() => void cancel()} style={{ color: 'var(--fatigued)' }}>Отменить</Button>
      </div>
    </Card>
  );
}

const STALE_HOURS = 4;
function hoursRu(h: number): string {
  if (h >= 48) { const d = Math.floor(h / 24); return `${d} ${plural(d, 'день', 'дня', 'дней')}`; }
  return `${h} ${plural(h, 'час', 'часа', 'часов')}`;
}

/** Сегодняшняя дата тренера строкой YYYY-MM-DD — по его часам, не по UTC. */
export function localToday(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
