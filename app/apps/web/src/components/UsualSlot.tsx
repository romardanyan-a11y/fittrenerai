import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { ClientProgram } from '@fit/shared';
import { usualSlot, requiredDaysPerWeek } from '@fit/domain';
import { api } from '../api/index.js';
import { useApp } from '../store/app.js';
import { Card, Button } from './ui.js';
import { Icon } from './Icon.js';
import { haptics } from '../platform/telegram.js';
import { storageGet, storageSet } from '../lib/storage.js';
import { errorText } from '../lib/errors.js';

const DOW = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'];

/**
 * «Ты обычно тренируешься по вт и чт около 19:00 — поставить в расписание?» (15.10.2026).
 * Намерение «когда» закрепляет привычку (Gollwitzer, Sheeran 2006): одной кнопкой дни и
 * время встают в расписание программы, и бот начинает напоминать. Только занимающемуся
 * самому с программой без расписания; «Не надо» — больше не спрашиваем.
 */
export function UsualSlotCard({ clientId, program }: { clientId: string; program: ClientProgram | null | undefined }) {
  const qc = useQueryClient();
  const toast = useApp((s) => s.toast);
  const key = `fit.usualslot.no.${clientId}`;
  const [hidden, setHidden] = useState(() => storageGet(key) === '1');
  const [busy, setBusy] = useState(false);
  const { data: recent = [] } = useQuery({ queryKey: ['recent', clientId, 30], queryFn: () => api.getRecentWorkouts(clientId, 30), enabled: !hidden && !!program && !program.schedule });
  if (hidden || !program || program.schedule) return null;
  const perWeek = requiredDaysPerWeek(program.weeks[0]?.days ?? []);
  const slot = usualSlot(recent.filter((w) => w.at).map((w) => new Date(w.at!)), { days: perWeek || 3 });
  if (!slot) return null;
  const days = slot.weekdays.map((d) => DOW[d]).join(slot.weekdays.length === 2 ? ' и ' : ', ');

  async function accept() {
    if (!slot) return;
    setBusy(true);
    try {
      const now = new Date();
      const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
      await api.scheduleProgram(clientId, { weekdays: slot.weekdays, time: slot.time, mode: 'self', startDate: today, tz: Intl.DateTimeFormat().resolvedOptions().timeZone });
      haptics.success();
      toast(`В расписании: ${days} в ${slot.time} — бот напомнит`);
      await qc.invalidateQueries({ queryKey: ['program', clientId] });
    } catch (e) {
      toast(errorText(e, 'Не получилось поставить в расписание'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card style={{ marginTop: 12 }}>
      <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start' }}>
        <span aria-hidden style={{ width: 40, height: 40, borderRadius: 13, flexShrink: 0, display: 'grid', placeItems: 'center', background: 'var(--surface-2)', color: 'var(--text-dim)' }}>
          <Icon name="calendar" size={19} />
        </span>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontWeight: 650, fontSize: 15, lineHeight: 1.3 }}>Ты обычно тренируешься в {days} около {slot.time}</div>
          <div style={{ fontSize: 14, color: 'var(--text-dim)', marginTop: 3, lineHeight: 1.45 }}>Поставить эти дни в расписание? Бот напомнит заранее — так привычка держится лучше.</div>
        </div>
      </div>
      <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
        <Button variant="surface" disabled={busy} onClick={() => void accept()} style={{ flex: 1, minHeight: 44 }}>{busy ? 'Ставлю…' : 'Поставить'}</Button>
        <Button variant="ghost" onClick={() => { haptics.selection(); try { storageSet(key, '1'); } catch { /* ok */ } setHidden(true); }} style={{ minHeight: 44, padding: '0 16px' }}>Не надо</Button>
      </div>
    </Card>
  );
}
