import type React from 'react';
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { api } from '../../api/index.js';
import type { ScheduledSession } from '../../api/types.js';
import { fmtTime } from '../../lib/dates.js';
import { useApp } from '../../store/app.js';
import { useOverlay } from '../../store/ui.js';
import { Panel, Card, Button, SectionTitle } from '../../components/ui.js';

/** Лёгкое расписание: планирование сессий (без напоминаний по времени). */
export function SchedulePanel() {
  const { ctx, close } = useOverlay();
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
    <Panel open onClose={close} title="Расписание" subtitle="план тренировок">
      {/* add form */}
      <Card>
        <SectionTitle>Запланировать сессию</SectionTitle>
        <select value={clientId} onChange={(e) => setClientId(e.target.value)} style={inputStyle}>
          <option value="" disabled>Выберите клиента</option>
          {clients.map((c) => <option key={c.id} value={c.id}>{c.fullName}</option>)}
        </select>
        <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
          <input type="date" value={date} min={todayStr()} onChange={(e) => setDate(e.target.value)} style={{ ...inputStyle, flex: 1 }} />
          <input type="time" value={time} onChange={(e) => setTime(e.target.value)} style={{ ...inputStyle, width: 110 }} />
        </div>
        <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Название (необязательно)" style={{ ...inputStyle, marginTop: 8 }} />
        <Button full style={{ marginTop: 12 }} disabled={saving} onClick={add}>
          {saving ? 'Добавляю…' : '＋ Запланировать'}
        </Button>
      </Card>

      {/* upcoming */}
      <SectionTitle>Ближайшие</SectionTitle>
      {sessions.length === 0 && (
        <Card style={{ textAlign: 'center', padding: 24, color: 'var(--text-mute)' }}>
          <div style={{ fontSize: 30, marginBottom: 8 }}>📅</div>
          <div style={{ fontSize: 13, lineHeight: 1.5 }}>Пока ничего не запланировано. Добавьте первую сессию выше.</div>
        </Card>
      )}
      {groups.map((g) => (
        <div key={g.key} style={{ marginBottom: 12 }}>
          <div style={{ fontSize: 12, fontWeight: 800, color: 'var(--text-dim)', margin: '6px 2px' }}>{g.label}</div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {g.items.map((s) => (
              <SessionCard
                key={s.id}
                session={s}
                onStart={() => { close(); nav(`/clients/${s.clientId}/workout`); }}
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
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} style={{ ...inputStyle, flex: 1 }} />
          <input type="time" value={time} onChange={(e) => setTime(e.target.value)} style={{ ...inputStyle, width: 110 }} />
        </div>
        <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Название" style={inputStyle} />
        <div style={{ display: 'flex', gap: 8 }}>
          <Button variant="surface" full disabled={saving} onClick={() => setEditing(false)}>Отмена</Button>
          <Button full disabled={saving} onClick={save}>{saving ? '…' : 'Сохранить'}</Button>
        </div>
      </Card>
    );
  }

  return (
    <Card style={{ display: 'flex', alignItems: 'center', gap: 12, padding: 12 }}>
      <div style={{ textAlign: 'center', minWidth: 44 }}>
        <div className="display" style={{ fontSize: 16, fontWeight: 800, lineHeight: 1 }}>{fmtTime(session.scheduledAt)}</div>
      </div>
      <span style={{ width: 1, alignSelf: 'stretch', background: 'var(--line)' }} />
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontWeight: 700, fontSize: 14, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{session.clientName}</div>
        <div style={{ fontSize: 12, color: 'var(--text-mute)' }}>{session.title}</div>
      </div>
      <button
        onClick={onStart}
        style={{ padding: '8px 12px', borderRadius: 10, border: 'none', background: 'var(--volt)', color: 'var(--volt-ink)', fontWeight: 700, fontSize: 13 }}
      >
        ▶ Начать
      </button>
      <button
        onClick={() => setEditing(true)}
        title="Перенести"
        style={{ width: 34, height: 34, borderRadius: 10, border: '1px solid var(--line)', background: 'var(--surface-2)', color: 'var(--text-mute)', fontSize: 14, flexShrink: 0 }}
      >
        ✎
      </button>
      <button
        onClick={onCancel}
        title="Отменить"
        style={{ width: 34, height: 34, borderRadius: 10, border: '1px solid var(--line)', background: 'var(--surface-2)', color: 'var(--text-mute)', fontSize: 15, flexShrink: 0 }}
      >
        ✕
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
