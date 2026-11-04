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

/** Цвет отметки: от «плохо» к «отлично» — та же шкала, что у готовности. */
export const MOOD_TONE = ['var(--fatigued)', 'var(--partial)', 'var(--text-mute)', 'var(--ready)', 'var(--ready)'];

/** tone — цвет блина строки (макет главной из ChatGPT владельца, 06.10.2026): сон — синий,
 *  мышцы — красный, энергия — жёлтый; закрашенные блоки и значок — этим цветом. */
export const CHECKIN_FIELDS: { key: 'sleepQuality' | 'soreness' | 'energy'; label: string; icon: IconName; tone: 'blue' | 'red' | 'yellow'; lowHint: string; highHint: string }[] = [
  { key: 'sleepQuality', label: 'Сон', icon: 'sleep', tone: 'blue', lowHint: 'не выспался', highHint: 'выспался' },
  { key: 'soreness', label: 'Мышцы', icon: 'muscle', tone: 'red', lowHint: 'болят', highHint: 'свежие' },
  { key: 'energy', label: 'Энергия', icon: 'bolt', tone: 'yellow', lowHint: 'нет сил', highHint: 'полно сил' },
];

export const NEUTRAL_CHECKIN: DailyCheckIn = { sleepQuality: 3, soreness: 3, energy: 3, note: null };

/**
 * Три вопроса самочувствия — строка на вопрос, пять полосок: чем лучше, тем больше
 * закрашено цветом строки (облик «Мел и гриф», октябрь 2026; цвет — 06.10.2026). Было: пять смайликов в ряд — эмодзи
 * разбор Impeccable насчитал 61 на экран, и они читались как игрушка, а не шкала.
 * Каждая полоска — кнопка во всю высоту строки (44 px под палец). Под названием — что
 * значит отметка сейчас («не выспался / нормально / выспался»): без подписи края шкалы
 * были немыми, и непонятно было, куда «лучше» (разбор Impeccable 05.10).
 */
export function CheckInScale({ value, onChange, readOnly = false }: {
  value: DailyCheckIn;
  onChange?: (v: DailyCheckIn) => void;
  /** только показать (уже отмечено) — тап по карточке открывает правку */
  readOnly?: boolean;
}) {
  return (
    <div className="checkin-bars">
      {CHECKIN_FIELDS.map((f) => {
        const v = value[f.key];
        const hint = v <= 2 ? f.lowHint : v >= 4 ? f.highHint : 'нормально';
        return (
          <div key={f.key} className={`checkin-row ${f.tone}`}>
            <span className="checkin-icon" aria-hidden><Icon name={f.icon} size={18} strokeWidth={2.2} /></span>
            <span className="checkin-label">
              {f.label}
              <span className="checkin-hint" aria-hidden>{hint}</span>
            </span>
            <div
              role={readOnly ? 'img' : 'radiogroup'}
              aria-label={readOnly ? `${f.label}: ${v} из 5, ${hint}` : `${f.label}, сейчас ${hint}`}
              className="checkin-track"
            >
              {[1, 2, 3, 4, 5].map((n) => {
                const filled = n <= v;
                return readOnly ? (
                  <span key={n} className={filled ? 'checkin-seg on' : 'checkin-seg'} />
                ) : (
                  <button
                    key={n}
                    role="radio"
                    aria-checked={v === n}
                    aria-label={`${f.label}: ${n} из 5`}
                    className="checkin-hit"
                    onClick={() => { haptics.selection(); onChange?.({ ...value, [f.key]: n }); }}
                  >
                    <span className={filled ? 'checkin-seg on' : 'checkin-seg'} />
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
  // тронул ли человек шкалы: нейтральные «3 из 5» сами по себе ответом не считаются (разбор 03.11.2026, №6)
  const [touched, setTouched] = useState(false);
  const [saving, setSaving] = useState(false);
  const skipKey = `fit.checkin.skip.${clientId}`;

  function gate(run: () => void) {
    // уже отмечено, отказались сегодня или ответ ещё не пришёл — не задерживаем старт
    if (today || !isFetched || storageGet(skipKey) === localDay()) { run(); return; }
    setDraft(NEUTRAL_CHECKIN);
    setTouched(false);
    setPending(() => run);
  }

  async function submitAndStart() {
    // ничего не выбрано — это «Пропустить»: иначе на главной появляется «Как ты? 3/5», которого человек не отмечал,
    // а тренер получает выдуманную отметку
    if (!touched) { skip(); return; }
    const run = pending;
    setSaving(true);
    try {
      await api.submitCheckIn(clientId, draft);
      await qc.invalidateQueries({ queryKey: ['checkin-today', clientId] });
      void qc.invalidateQueries({ queryKey: ['gamification', clientId] });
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
      <p style={{ margin: '-4px 0 14px', fontSize: 14, lineHeight: 1.45, color: 'var(--text-dim)' }}>
        {isSelf ? 'Веса на сегодня подстроятся под самочувствие.' : 'Веса на сегодня подстроятся под самочувствие, а тренер увидит отметку.'}
      </p>
      <CheckInScale value={draft} onChange={(v) => { setTouched(true); setDraft(v); }} />
      {low && (
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 12, padding: '10px 12px', borderRadius: 12, background: 'var(--surface-2)', fontSize: 14, lineHeight: 1.4, color: 'var(--text-dim)' }}>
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
