import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { Availability } from '@fit/shared';
import { api } from '../../api/index.js';
import { useApp } from '../../store/app.js';
import { useOverlay } from '../../store/ui.js';
import { errorText } from '../../lib/errors.js';
import { Panel, Card, Button, Segmented, SectionTitle, Switch, Skeleton } from '../../components/ui.js';
import { Icon } from '../../components/Icon.js';

/**
 * Рабочие часы для самозаписи. Один раз задал — и клиенты сами выбирают
 * свободное время, без переписки «а в четверг можно?».
 */

type DayKey = keyof Availability['days'];
const DAYS: { key: DayKey; label: string }[] = [
  { key: '1', label: 'Пн' }, { key: '2', label: 'Вт' }, { key: '3', label: 'Ср' }, { key: '4', label: 'Чт' },
  { key: '5', label: 'Пт' }, { key: '6', label: 'Сб' }, { key: '0', label: 'Вс' },
];
const TIMES = Array.from({ length: 36 }, (_, i) => {
  const m = 6 * 60 + i * 30; // 06:00 … 23:30
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
});
const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));

export function AvailabilityPanel() {
  const { close } = useOverlay();
  const toast = useApp((s) => s.toast);
  const qc = useQueryClient();
  const { data, isLoading } = useQuery({ queryKey: ['availability'], queryFn: () => api.getAvailability() });
  const [av, setAv] = useState<Availability | null>(null);
  const [saving, setSaving] = useState(false);
  useEffect(() => { if (data && !av) setAv(structuredClone(data)); }, [data, av]);

  function setDay(key: DayKey, win: { from: string; to: string } | null) {
    setAv((p) => (p ? { ...p, days: { ...p.days, [key]: win } } : p));
  }

  async function save() {
    if (!av) return;
    const bad = DAYS.find((d) => { const w = av.days[d.key]; return w && toMin(w.from) + av.slotMinutes > toMin(w.to); });
    if (bad) { toast(`${bad.label}: конец раньше, чем помещается тренировка`); return; }
    setSaving(true);
    try {
      const next = await api.setAvailability(av);
      qc.setQueryData(['availability'], next);
      toast(next.enabled ? 'Самозапись открыта — клиенты видят свободные окна ✓' : 'Сохранено');
      close();
    } catch (e) {
      toast(errorText(e, 'Не удалось сохранить'));
    } finally {
      setSaving(false);
    }
  }

  const workDays = av ? DAYS.filter((d) => av.days[d.key]).length : 0;
  return (
    <Panel open onClose={close} title="Самозапись" subtitle="клиенты сами выбирают время">
      {isLoading || !av ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <Skeleton height={70} radius={16} />
          <Skeleton height={300} radius={16} />
        </div>
      ) : (
        <div className="stagger-in" style={{ display: 'flex', flexDirection: 'column' }}>
          <Card style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <span style={{ width: 40, height: 40, borderRadius: 12, flexShrink: 0, display: 'grid', placeItems: 'center', background: 'var(--surface-2)', color: av.enabled ? 'var(--text)' : 'var(--text-mute)', transition: 'background .25s ease, color .25s ease' }}>
              <Icon name="calendar" size={19} strokeWidth={2.2} />
            </span>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontWeight: 800, fontSize: 'var(--t-md)' }}>Клиенты записываются сами</div>
              <div style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)', marginTop: 2, lineHeight: 1.4 }}>
                Свободные окна на 2 недели — у клиента на главной. Вам — сообщение с кнопкой «Отменить».
              </div>
            </div>
            <Switch stretch label="Самозапись" on={av.enabled} onChange={(on) => setAv({ ...av, enabled: on })} />
          </Card>

          <SectionTitle icon="calendar">Рабочие часы · {workDays} дн.</SectionTitle>
          <Card style={{ padding: 4 }}>
            {DAYS.map((d, i) => {
              const w = av.days[d.key];
              return (
                <div key={d.key} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 8px', borderTop: i ? '1px solid var(--line)' : 'none' }}>
                  <button
                    onClick={() => setDay(d.key, w ? null : { from: '09:00', to: '21:00' })}
                    aria-pressed={Boolean(w)}
                    style={{
                      // 44 px и таблетка, как остальные ряды выбора (было 36 px)
                      width: 46, minHeight: 44, flexShrink: 0, borderRadius: 999, fontWeight: 800, fontSize: 13,
                      border: '1px solid', borderColor: w ? 'transparent' : 'var(--line)',
                      background: w ? 'var(--volt)' : 'var(--surface)', color: w ? 'var(--volt-ink)' : 'var(--text-mute)',
                    }}
                  >
                    {d.label}
                  </button>
                  {w ? (
                    <div style={{ flex: 1, minWidth: 0, display: 'grid', gridTemplateColumns: 'minmax(0,1fr) auto minmax(0,1fr)', alignItems: 'center', gap: 6 }}>
                      <select className="select" aria-label={`${d.label}: с`} value={w.from} onChange={(e) => setDay(d.key, { ...w, from: e.target.value })} style={{ minHeight: 44, padding: '6px 8px' }}>
                        {TIMES.map((t) => <option key={t} value={t}>{t}</option>)}
                      </select>
                      <span style={{ color: 'var(--text-mute)', fontSize: 12 }}>—</span>
                      <select className="select" aria-label={`${d.label}: до`} value={w.to} onChange={(e) => setDay(d.key, { ...w, to: e.target.value })} style={{ minHeight: 44, padding: '6px 8px' }}>
                        {TIMES.map((t) => <option key={t} value={t}>{t}</option>)}
                      </select>
                    </div>
                  ) : (
                    <div style={{ flex: 1, fontSize: 'var(--t-sm)', color: 'var(--text-mute)' }}>выходной</div>
                  )}
                </div>
              );
            })}
          </Card>

          <SectionTitle icon="timer">Длина тренировки</SectionTitle>
          <Segmented
            value={String(av.slotMinutes) as '45' | '60' | '90'}
            onChange={(v) => setAv({ ...av, slotMinutes: Number(v) as 45 | 60 | 90 })}
            options={[{ value: '45', label: '45 мин' }, { value: '60', label: '1 час' }, { value: '90', label: '1,5 часа' }]}
          />

          <SectionTitle icon="bell">Записаться не позже чем за</SectionTitle>
          <Segmented
            value={String(av.minNoticeHours) as '2' | '12' | '24'}
            onChange={(v) => setAv({ ...av, minNoticeHours: Number(v) })}
            options={[{ value: '2', label: '2 часа' }, { value: '12', label: '12 часов' }, { value: '24', label: 'сутки' }]}
          />

          <Button full onClick={save} disabled={saving} style={{ marginTop: 16 }}>
            {saving ? '…' : 'Сохранить'}
          </Button>
          <div style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)', lineHeight: 1.5, margin: '8px 2px 0' }}>
            Свободное окно — рабочие часы минус ваши записи. Клиент держит не больше трёх записей вперёд
            и может отменить свою не позже чем за 2 часа.
          </div>
        </div>
      )}
    </Panel>
  );
}
