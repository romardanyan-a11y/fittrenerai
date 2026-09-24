import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api/index.js';
import { useApp } from '../../store/app.js';
import { useOverlay } from '../../store/ui.js';
import { errorText } from '../../lib/errors.js';
import { Sheet, Button, Chip, ScrollRow, Skeleton } from '../../components/ui.js';
import { Icon } from '../../components/Icon.js';

/**
 * Клиент записывается к тренеру сам: день → время → «Записаться». Окна считает
 * сервер (рабочие часы тренера минус занятое), время — по часам тренера.
 */

const WD = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'];
const MONTHS = ['янв', 'фев', 'мар', 'апр', 'мая', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
/** «YYYY-MM-DD» → «чт 26 сен» без часовых поясов: это дата по часам тренера. */
function dayLabel(date: string, withToday = true): string {
  const d = new Date(`${date}T12:00:00Z`);
  const today = new Date(); const t = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  const tomorrow = new Date(today); tomorrow.setDate(today.getDate() + 1);
  const tm = `${tomorrow.getFullYear()}-${String(tomorrow.getMonth() + 1).padStart(2, '0')}-${String(tomorrow.getDate()).padStart(2, '0')}`;
  if (withToday && date === t) return 'Сегодня';
  if (withToday && date === tm) return 'Завтра';
  return `${WD[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
}
const when = (iso: string) => {
  const d = new Date(iso);
  return `${WD[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}, ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

export function BookingSheet() {
  const { close } = useOverlay();
  const toast = useApp((s) => s.toast);
  const confirm = useApp((s) => s.confirm);
  const qc = useQueryClient();
  const { data, isLoading, isError } = useQuery({ queryKey: ['booking-slots'], queryFn: () => api.getBookingSlots() });
  const [day, setDay] = useState<string | null>(null);
  const [time, setTime] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const days = data?.days ?? [];
  const shownDay = days.find((d) => d.date === day) ?? days[0];

  async function book() {
    if (!shownDay || !time) return;
    setBusy(true);
    try {
      await api.book(shownDay.date, time);
      toast(`Записаны: ${dayLabel(shownDay.date).toLowerCase()} в ${time} ✓`);
      setTime(null);
      await Promise.all([qc.invalidateQueries({ queryKey: ['booking-slots'] }), qc.invalidateQueries({ queryKey: ['schedule'] })]);
    } catch (e) {
      const code = e instanceof Error ? e.message : '';
      toast(errorText(e, 'Не удалось записаться'));
      if (code === 'SLOT_TAKEN') { setTime(null); void qc.invalidateQueries({ queryKey: ['booking-slots'] }); }
    } finally {
      setBusy(false);
    }
  }

  async function cancel(id: string, at: string) {
    const ok = await confirm({ title: 'Отменить запись?', message: when(at), confirmLabel: 'Отменить запись', cancelLabel: 'Оставить' });
    if (!ok) return;
    try {
      await api.cancelBooking(id);
      toast('Запись отменена — тренеру сообщили');
      await qc.invalidateQueries({ queryKey: ['booking-slots'] });
    } catch (e) {
      toast(errorText(e, 'Не удалось отменить'));
    }
  }

  return (
    <Sheet open onClose={close} title="Запись на тренировку">
      {isLoading && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <Skeleton height={44} radius={10} />
          <Skeleton height={140} radius={14} />
        </div>
      )}
      {isError && <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)' }}>Не удалось загрузить окна — проверьте соединение.</div>}

      {data && data.mine.length > 0 && (
        <div style={{ marginBottom: 14 }}>
          <div style={{ fontSize: 'var(--t-xs)', fontWeight: 800, color: 'var(--text-mute)', textTransform: 'uppercase', letterSpacing: 1, margin: '0 2px 6px' }}>Мои записи</div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {data.mine.map((m) => (
              <div key={m.id} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 10px', borderRadius: 12, background: 'var(--surface-2)', border: '1px solid var(--line)' }}>
                <Icon name="calendar" size={16} style={{ color: 'var(--volt-text)' }} />
                <div style={{ flex: 1, minWidth: 0, fontWeight: 700, fontSize: 'var(--t-sm)' }}>{when(m.scheduledAt)}</div>
                {m.selfBooked && (
                  <button onClick={() => void cancel(m.id, m.scheduledAt)} style={{ minHeight: 32, padding: '0 8px', border: 0, background: 'transparent', color: 'var(--fatigued)', fontWeight: 700, fontSize: 'var(--t-sm)' }}>
                    Отменить
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {data && !data.enabled && (
        <div style={{ fontSize: 'var(--t-md)', color: 'var(--text-dim)', lineHeight: 1.5 }}>
          {data.coachName ?? 'Тренер'} пока записывает сам — напишите ему, чтобы договориться о времени.
        </div>
      )}
      {data?.enabled && days.length === 0 && (
        <div style={{ fontSize: 'var(--t-md)', color: 'var(--text-dim)', lineHeight: 1.5 }}>
          На ближайшие две недели свободных окон нет — напишите тренеру.
        </div>
      )}

      {data?.enabled && shownDay && (
        <>
          <ScrollRow gap={6} fadeTo="var(--surface)">
            {days.map((d) => (
              <Chip key={d.date} label={dayLabel(d.date)} active={d.date === shownDay.date} onClick={() => { setDay(d.date); setTime(null); }} />
            ))}
          </ScrollRow>
          <div key={shownDay.date} className="stagger-in" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(72px, 1fr))', gap: 6, marginTop: 12 }}>
            {shownDay.slots.map((t) => (
              <Chip key={t} label={t} active={time === t} onClick={() => setTime(t)} />
            ))}
          </div>
          <Button full disabled={!time || busy} onClick={book} style={{ marginTop: 14 }}>
            {busy ? '…' : time ? `Записаться: ${dayLabel(shownDay.date).toLowerCase()} в ${time}` : 'Выберите время'}
          </Button>
          <div style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)', lineHeight: 1.45, marginTop: 8 }}>
            Тренеру придёт уведомление, накануне бот напомнит о тренировке.
          </div>
        </>
      )}
    </Sheet>
  );
}
