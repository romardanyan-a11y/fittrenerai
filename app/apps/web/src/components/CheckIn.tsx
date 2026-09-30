import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../api/index.js';
import type { DailyCheckIn } from '../api/types.js';
import { useApp } from '../store/app.js';
import { errorText } from '../lib/errors.js';
import { storageGet, storageSet } from '../lib/storage.js';
import { haptics } from '../platform/telegram.js';
import { Button, Sheet } from './ui.js';
import { Icon, type IconName } from './Icon.js';

export const MOOD = ['😣', '😕', '😐', '🙂', '🤩'];
/** Цвет отметки: от «плохо» к «отлично» — та же шкала, что у готовности. */
export const MOOD_TONE = ['var(--fatigued)', 'var(--partial)', 'var(--text-mute)', 'var(--ready)', 'var(--ready)'];

export const CHECKIN_FIELDS: { key: 'sleepQuality' | 'soreness' | 'energy'; label: string; icon: IconName; lowHint: string; highHint: string }[] = [
  { key: 'sleepQuality', label: 'Сон', icon: 'sleep', lowHint: 'не выспался', highHint: 'выспался' },
  { key: 'soreness', label: 'Мышцы', icon: 'muscle', lowHint: 'болят', highHint: 'свежие' },
  { key: 'energy', label: 'Энергия', icon: 'bolt', lowHint: 'нет сил', highHint: 'полно сил' },
];

export const NEUTRAL_CHECKIN: DailyCheckIn = { sleepQuality: 3, soreness: 3, energy: 3, note: null };

/** Три вопроса самочувствия: строка на вопрос, выбор — лицо в цветной подложке. */
export function CheckInScale({ value, onChange }: { value: DailyCheckIn; onChange: (v: DailyCheckIn) => void }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      {CHECKIN_FIELDS.map((f) => {
        const v = value[f.key];
        return (
          <div key={f.key}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 12, marginBottom: 5 }}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 700, color: 'var(--text-dim)' }}>
                <Icon name={f.icon} size={14} strokeWidth={2} />
                {f.label}
              </span>
              <span style={{ color: MOOD_TONE[v - 1], fontWeight: 600 }}>{v <= 2 ? f.lowHint : v >= 4 ? f.highHint : 'нормально'}</span>
            </div>
            <div role="radiogroup" aria-label={f.label} style={{ display: 'flex', gap: 3, padding: 3, borderRadius: 13, background: 'var(--surface-2)' }}>
              {[1, 2, 3, 4, 5].map((n) => {
                const on = v === n;
                return (
                  <button
                    key={n}
                    role="radio"
                    aria-checked={on}
                    aria-label={`${f.label}: ${n} из 5`}
                    onClick={() => { haptics.selection(); onChange({ ...value, [f.key]: n }); }}
                    style={{
                      flex: 1, minWidth: 0, height: 38, padding: 0, borderRadius: 10, border: 0,
                      display: 'grid', placeItems: 'center', lineHeight: 1,
                      fontSize: on ? 21 : 16,
                      background: on ? 'var(--surface)' : 'transparent',
                      boxShadow: on ? `inset 0 0 0 1.5px ${MOOD_TONE[n - 1]}, var(--card-shadow)` : 'none',
                      opacity: on ? 1 : 0.42,
                      transition: 'font-size .2s var(--ease-spring), opacity .15s ease, background .15s ease',
                    }}
                  >
                    {MOOD[n - 1]}
                  </button>
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function localDay(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/**
 * «Как ты сегодня?» — в момент старта тренировки, а не где-то внизу главной.
 *
 * Самочувствие снижает рабочие веса на сегодня, но сервер считает поправку в момент
 * старта тренировки. Карточка стояла в самом низу главной, и её отмечали уже после
 * тренировки (или никогда) — поправка не срабатывала. Теперь «Начать» сначала
 * спрашивает три вещи (если сегодня ещё не отмечено); «Пропустить» — до завтра не спросим.
 */
export function useCheckInGate(clientId: string, isSelf: boolean) {
  const toast = useApp((s) => s.toast);
  const qc = useQueryClient();
  const { data: today, isFetched } = useQuery({
    queryKey: ['checkin-today', clientId],
    queryFn: () => api.getTodayCheckIn(clientId),
    enabled: !!clientId,
  });
  const [pending, setPending] = useState<null | (() => void)>(null);
  const [draft, setDraft] = useState<DailyCheckIn>(NEUTRAL_CHECKIN);
  const [saving, setSaving] = useState(false);
  const skipKey = `fit.checkin.skip.${clientId}`;

  function gate(run: () => void) {
    // уже отмечено, отказались сегодня или ответ ещё не пришёл — не задерживаем старт
    if (today || !isFetched || storageGet(skipKey) === localDay()) { run(); return; }
    setDraft(NEUTRAL_CHECKIN);
    setPending(() => run);
  }

  async function submitAndStart() {
    const run = pending;
    setSaving(true);
    try {
      await api.submitCheckIn(clientId, draft);
      await qc.invalidateQueries({ queryKey: ['checkin-today', clientId] });
      haptics.success();
    } catch (e) {
      // не отметилось — всё равно начинаем: тренировка важнее отметки
      toast(errorText(e, 'Самочувствие не сохранилось — начинаем как есть'));
    } finally {
      setSaving(false);
      setPending(null);
    }
    run?.();
  }

  function skip() {
    const run = pending;
    storageSet(skipKey, localDay());
    setPending(null);
    run?.();
  }

  const low = CHECKIN_FIELDS.some((f) => draft[f.key] <= 2);
  const sheet = (
    <Sheet local open={pending != null} onClose={() => setPending(null)} title="Как ты сегодня?">
      <p style={{ margin: '-4px 0 14px', fontSize: 13.5, lineHeight: 1.45, color: 'var(--text-dim)' }}>
        {isSelf ? 'Веса на сегодня подстроятся под самочувствие.' : 'Веса на сегодня подстроятся под самочувствие, а тренер увидит отметку.'}
      </p>
      <CheckInScale value={draft} onChange={setDraft} />
      {low && (
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 12, padding: '10px 12px', borderRadius: 12, background: 'var(--surface-2)', fontSize: 12.5, lineHeight: 1.4, color: 'var(--text-dim)' }}>
          <Icon name="sleep" size={15} style={{ color: 'var(--partial)', flexShrink: 0 }} />
          Сделаем легче: веса снизятся, прогресс это не сломает.
        </div>
      )}
      <div style={{ display: 'flex', gap: 8, marginTop: 16 }}>
        <Button variant="surface" disabled={saving} onClick={skip} style={{ flexShrink: 0 }}>Пропустить</Button>
        <Button full disabled={saving} onClick={() => void submitAndStart()}>
          {saving ? 'Сохраняю…' : (<><Icon name="play" size={15} />Начать тренировку</>)}
        </Button>
      </div>
    </Sheet>
  );

  return { gate, sheet };
}
