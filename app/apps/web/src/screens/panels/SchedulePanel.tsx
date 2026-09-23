import type React from 'react';
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { api } from '../../api/index.js';
import type { ScheduledSession } from '../../api/types.js';
import { fmtTime } from '../../lib/dates.js';
import { useApp } from '../../store/app.js';
import { useOverlay } from '../../store/ui.js';
import { Panel, Card, Button, Chip, SectionTitle, EmptyState, ScrollRow } from '../../components/ui.js';
import { Icon } from '../../components/Icon.js';
import { ResponseBadge } from '../../components/ResponseBadge.js';
import { sessionRoute } from '../../lib/startSession.js';


/** Слоты времени под реальный график тренера: утро, день, вечер. */
const TIME_SLOTS = ['08:00', '09:00', '10:00', '11:00', '12:00', '15:00', '16:00', '17:00', '18:00', '19:00', '20:00', '21:00'];

const WEEKDAY_SHORT_RU = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'];

/** Ближайшие N дней для чипов выбора («Сегодня», «Завтра», «ср 21»). */
function nextDays(n: number): Array<{ value: string; label: string }> {
  const out: Array<{ value: string; label: string }> = [];
  for (let i = 0; i < n; i++) {
    const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() + i);
    const p = (x: number) => String(x).padStart(2, '0');
    out.push({
      value: `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`,
      label: i === 0 ? 'Сегодня' : i === 1 ? 'Завтра' : `${WEEKDAY_SHORT_RU[d.getDay()]} ${d.getDate()}`,
    });
  }
  return out;
}

/** Подпись выбранного дня (по строке даты) для кнопки записи. */
function pickedDayLabel(value: string): string {
  const found = nextDays(7).find((d) => d.value === value);
  if (found) return found.label.toLowerCase();
  const d = new Date(`${value}T00:00`);
  return Number.isNaN(d.getTime()) ? value : `${d.getDate()}.${String(d.getMonth() + 1).padStart(2, '0')}`;
}

/** Лёгкое расписание: планирование сессий (без напоминаний по времени). */
export function SchedulePanel({ asTab }: { asTab?: boolean } = {}) {
  const { ctx, close, show } = useOverlay();
  const nav = useNavigate();
  const toast = useApp((s) => s.toast);
  const confirm = useApp((s) => s.confirm);
  const qc = useQueryClient();

  const { data: sessions = [] } = useQuery({ queryKey: ['schedule'], queryFn: () => api.getSchedule() });
  const { data: clients = [] } = useQuery({ queryKey: ['clients', ''], queryFn: () => api.listClients() });

  const [clientId, setClientId] = useState<string>((ctx.clientId as string) ?? '');
  const [date, setDate] = useState(todayStr());
  const [time, setTime] = useState('12:00');
  const [title, setTitle] = useState('');
  const [saving, setSaving] = useState(false);

  async function add() {
    if (!clientId) { toast('Выберите клиента'); return; }
    const local = new Date(`${date}T${time || '12:00'}`);
    if (Number.isNaN(local.getTime())) { toast('Проверьте дату и время'); return; }
    setSaving(true);
    try {
      await api.scheduleSession(clientId, { scheduledAt: local.toISOString(), title: title.trim() || undefined });
      await qc.invalidateQueries({ queryKey: ['schedule'] });
      toast('Сессия запланирована ✓');
      setTitle('');
    } catch {
      toast('Не удалось запланировать');
    } finally {
      setSaving(false);
    }
  }

  async function cancel(id: string) {
    const ok = await confirm({ title: 'Отменить сессию?', confirmLabel: 'Отменить сессию', cancelLabel: 'Оставить' });
    if (!ok) return;
    try {
      await api.cancelScheduled(id);
      await qc.invalidateQueries({ queryKey: ['schedule'] });
      toast('Отменено');
    } catch {
      toast('Не удалось отменить');
    }
  }

  async function reschedule(id: string, scheduledAt: string, newTitle: string) {
    try {
      await api.rescheduleSession(id, { scheduledAt, title: newTitle.trim() || undefined });
      await qc.invalidateQueries({ queryKey: ['schedule'] });
      toast('Сессия перенесена ✓');
    } catch {
      toast('Не удалось перенести');
    }
  }

  const groups = groupByDay(sessions);

  return (
    <Panel open onClose={close} title="Расписание" subtitle="план тренировок" variant={asTab ? 'tab' : 'overlay'}>
      {/* быстрая запись: день и время выбираются тапом, без возни с полями даты */}
      <Card>
        <SectionTitle>Записать на тренировку</SectionTitle>
        <select className="select" value={clientId} onChange={(e) => setClientId(e.target.value)}>
          <option value="" disabled>Выберите клиента</option>
          {clients.map((c) => <option key={c.id} value={c.id}>{c.fullName}</option>)}
        </select>

        <ScrollRow gap={6} fadeTo="var(--surface)" style={{ marginTop: 10 }}>
          {nextDays(7).map((d) => (
            <Chip key={d.value} label={d.label} active={date === d.value} onClick={() => setDate(d.value)} />
          ))}
        </ScrollRow>

        {/* auto-fill вместо жёстких 4 колонок: на узких экранах ряд сам
            перестраивается в 3 колонки, а не вылезает за карточку */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(68px, 1fr))', gap: 6, marginTop: 10 }}>
          {TIME_SLOTS.map((t) => (
            <button
              key={t}
              onClick={() => setTime(t)}
              className="mono"
              style={{
                minHeight: 38, borderRadius: 10, fontSize: 13, fontWeight: 700,
                border: '1px solid', borderColor: time === t ? 'transparent' : 'var(--line)',
                background: time === t ? 'var(--volt)' : 'var(--surface-2)',
                color: time === t ? 'var(--volt-ink)' : 'var(--text-dim)',
              }}
            >
              {t}
            </button>
          ))}
        </div>

        <details style={{ marginTop: 10 }}>
          <summary style={{ fontSize: 12, color: 'var(--text-mute)', cursor: 'pointer' }}>Другое время или название</summary>
          <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
            <input type="date" value={date} min={todayStr()} onChange={(e) => setDate(e.target.value)} style={{ ...inputStyle, flex: 1, minWidth: 0 }} />
            <input type="time" value={time} onChange={(e) => setTime(e.target.value)} style={{ ...inputStyle, width: 104, flexShrink: 0 }} />
          </div>
          <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Название (необязательно)" style={{ ...inputStyle, marginTop: 8 }} />
        </details>

        <Button full style={{ marginTop: 12, minHeight: 50, fontSize: 15 }} disabled={saving || !clientId} onClick={add}>
          {saving ? 'Записываю…' : (
            <>
              <Icon name="calendar" size={16} strokeWidth={2} />
              {`Записать · ${pickedDayLabel(date)} ${time}`}
            </>
          )}
        </Button>
      </Card>

      {/* upcoming */}
      <SectionTitle
        action={
          <button
            onClick={() => show('calendar')}
            style={{ display: 'inline-flex', alignItems: 'center', gap: 5, minHeight: 32, padding: 0, background: 'none', border: 'none', color: 'var(--volt-text)', fontSize: 'var(--t-xs)', fontWeight: 700 }}
          >
            <Icon name="calendar" size={13} /> в календарь телефона
          </button>
        }
      >
        Ближайшие
      </SectionTitle>
      {sessions.length === 0 && (
        <EmptyState
          icon="calendar"
          title="Пока ничего не запланировано"
          description="Выберите клиента, день и время выше — сессия появится здесь."
        />
      )}
      {groups.map((g) => (
        <div key={g.key} style={{ marginBottom: 12 }}>
          <div style={{ fontSize: 12, fontWeight: 800, color: 'var(--text-dim)', margin: '6px 2px' }}>{g.label}</div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {g.items.map((s) => (
              <SessionCard
                key={s.id}
                session={s}
                onStart={async () => {
                  // тренировка начинается из самой записи — она уходит из расписания
                  const to = await sessionRoute(s.clientId, s.id);
                  if (to) { close(); nav(to); }
                }}
                onCancel={() => cancel(s.id)}
                onReschedule={(iso, t) => reschedule(s.id, iso, t)}
              />
            ))}
          </div>
        </div>
      ))}
    </Panel>
  );
}

function SessionCard({
  session, onStart, onCancel, onReschedule,
}: {
  session: ScheduledSession;
  onStart: () => void;
  onCancel: () => void;
  onReschedule: (iso: string, title: string) => Promise<void>;
}) {
  const d = new Date(session.scheduledAt);
  const p = (n: number) => String(n).padStart(2, '0');
  const [editing, setEditing] = useState(false);
  const [date, setDate] = useState(`${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`);
  const [time, setTime] = useState(`${p(d.getHours())}:${p(d.getMinutes())}`);
  const [title, setTitle] = useState(session.title);
  const [saving, setSaving] = useState(false);

  async function save() {
    const local = new Date(`${date}T${time || '12:00'}`);
    if (Number.isNaN(local.getTime())) return;
    setSaving(true);
    try {
      await onReschedule(local.toISOString(), title);
      setEditing(false);
    } finally {
      setSaving(false);
    }
  }

  if (editing) {
    return (
      <Card style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
        <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-dim)' }}>Перенести · {session.clientName}</div>
        <div style={{ display: 'flex', gap: 8 }}>
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} style={{ ...inputStyle, flex: 1, minWidth: 0 }} />
          <input type="time" value={time} onChange={(e) => setTime(e.target.value)} style={{ ...inputStyle, width: 104, flexShrink: 0 }} />
        </div>
        <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Название" style={inputStyle} />
        <div style={{ display: 'flex', gap: 8 }}>
          <Button variant="surface" full disabled={saving} onClick={() => setEditing(false)}>Назад</Button>
          <Button full disabled={saving} onClick={save}>{saving ? '…' : 'Сохранить'}</Button>
        </div>
        {/* отмена сессии живёт здесь, а не отдельной кнопкой в карточке: в ряду
            из трёх кнопок имени клиента оставалось ~70px, и оно обрезалось */}
        <Button variant="ghost" full disabled={saving} onClick={onCancel} style={{ color: 'var(--fatigued)' }}>
          <Icon name="close" size={14} strokeWidth={2.2} /> Отменить сессию
        </Button>
      </Card>
    );
  }

  return (
    <Card style={{ display: 'flex', alignItems: 'center', gap: 10, padding: 12 }}>
      <div style={{ textAlign: 'center', minWidth: 46, flexShrink: 0 }}>
        <div className="display" style={{ fontSize: 16, fontWeight: 800, lineHeight: 1 }}>{fmtTime(session.scheduledAt)}</div>
      </div>
      <span style={{ width: 1, alignSelf: 'stretch', background: 'var(--line)' }} />
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontWeight: 700, fontSize: 14, overflowWrap: 'anywhere' }}>{session.clientName}</div>
        <div style={{ fontSize: 12, color: 'var(--text-mute)', display: 'flex', flexWrap: 'wrap', alignItems: 'center', columnGap: 6 }}>
          <span style={{ overflowWrap: 'anywhere' }}>{session.title}</span>
          {/* ответ на напоминание бота накануне: видно, кого ждать, а кому звонить */}
          {session.clientResponse && <ResponseBadge response={session.clientResponse} />}
        </div>
      </div>
      <button
        onClick={onStart}
        aria-label="Начать"
        style={{ padding: '8px 12px', borderRadius: 10, border: 'none', background: 'var(--volt)', color: 'var(--volt-ink)', fontWeight: 700, fontSize: 13, flexShrink: 0 }}
      >
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
          <Icon name="play" size={13} strokeWidth={2.4} />
          {/* на самых узких экранах — только значок: иначе имени клиента не хватало места */}
          <span className="hide-narrow">Начать</span>
        </span>
      </button>
      <button
        onClick={() => setEditing(true)}
        aria-label="Перенести или отменить"
        style={{ width: 34, height: 34, borderRadius: 10, border: '1px solid var(--line)', background: 'var(--surface-2)', color: 'var(--text-mute)', display: 'grid', placeItems: 'center', flexShrink: 0 }}
      >
        <Icon name="edit" size={15} />
      </button>
    </Card>
  );
}

function todayStr(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
function dayLabel(d: Date): string {
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const target = new Date(d); target.setHours(0, 0, 0, 0);
  const diff = Math.round((target.getTime() - today.getTime()) / 86400000);
  if (diff === 0) return 'Сегодня';
  if (diff === 1) return 'Завтра';
  return target.toLocaleDateString('ru-RU', { weekday: 'short', day: 'numeric', month: 'long' });
}
function groupByDay(sessions: ScheduledSession[]): { key: string; label: string; items: ScheduledSession[] }[] {
  const map = new Map<string, { label: string; items: ScheduledSession[] }>();
  for (const s of sessions) {
    const d = new Date(s.scheduledAt);
    const key = d.toISOString().slice(0, 10);
    if (!map.has(key)) map.set(key, { label: dayLabel(d), items: [] });
    map.get(key)!.items.push(s);
  }
  return [...map.entries()].map(([key, v]) => ({ key, ...v }));
}

const inputStyle: React.CSSProperties = {
  width: '100%',
  padding: '10px 12px',
  borderRadius: 10,
  border: '1px solid var(--line)',
  background: 'var(--surface)',
  color: 'var(--text)',
  fontSize: 14,
  fontFamily: 'inherit',
};
