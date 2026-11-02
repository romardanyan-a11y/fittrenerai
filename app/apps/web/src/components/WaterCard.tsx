import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { api } from '../api/index.js';
import { errorText } from '../lib/errors.js';
import { useApp } from '../store/app.js';
import { haptics } from '../platform/telegram.js';
import { Card, Bump } from './ui.js';
import { Icon } from './Icon.js';

// выпитое — чернилами, пустое — контуром: в «Меле и грифе» цвет только у главного действия
// вода — синим блином: восстановление (вода ускоряет его, см. Body Recovery)
const WATER = 'var(--plate-blue)';
const liters = (glasses: number) => String(glasses / 4).replace('.', ',');

/** Стакан: пустой — контур, выпитый — налит водой. Рисуем сами — иконки стакана в наборе нет. */
function Glass({ full }: { full: boolean }) {
  return (
    <svg width="18" height="24" viewBox="0 0 18 24" aria-hidden style={{ flexShrink: 0 }}>
      {full && <path d="M3.6 8 L14.4 8 L13.1 21.2 Q13 22 12.2 22 L5.8 22 Q5 22 4.9 21.2 Z" fill={WATER} />}
      <path d="M2 2 L16 2 L13.9 21.4 Q13.7 23 12.1 23 L5.9 23 Q4.3 23 4.1 21.4 Z" fill="none" stroke={full ? WATER : 'var(--line)'} strokeWidth="1.6" strokeLinejoin="round" />
    </svg>
  );
}

/**
 * Вода за день стаканами по 250 мл. Норма — та же, что у привычки «Вода» (35 мл на кг);
 * дошёл до нормы — привычка отмечается сама. Тренер видит, но не меняет.
 */
export function WaterCard({ clientId, date, glasses, goal, editable, style }: {
  clientId: string;
  /** день «YYYY-MM-DD»; без него — сегодня */
  date?: string;
  glasses: number;
  goal: number;
  editable: boolean;
  style?: React.CSSProperties;
}) {
  const qc = useQueryClient();
  const toast = useApp((s) => s.toast);
  const [count, setCount] = useState(glasses);
  const pending = useRef(0);
  // пришли свежие данные с сервера — берём их, если сами ничего не шлём
  useEffect(() => { if (!pending.current) setCount(glasses); }, [glasses]);

  async function set(next: number) {
    if (next < 0 || next > 30) return;
    haptics.impact(next > count ? 'light' : 'soft');
    if (next >= goal && count < goal) { haptics.success(); toast('Норма воды на сегодня выпита'); }
    setCount(next);
    pending.current += 1;
    try {
      await api.setWater(clientId, next, date);
    } catch (e) {
      toast(errorText(e, 'Не удалось сохранить'));
    } finally {
      pending.current -= 1;
      if (!pending.current) {
        void qc.invalidateQueries({ queryKey: ['nutrition', clientId] });
        void qc.invalidateQueries({ queryKey: ['habits', clientId] });
      }
    }
  }

  const shown = Math.max(goal, count);
  return (
    <Card style={{ padding: 14, ...style }}>
      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 10 }}>
        <span style={{ fontWeight: 600, fontSize: 15 }}>Вода</span>
        <span className="mono" style={{ fontSize: 14, color: 'var(--text-dim)' }}><Bump value={count}>{liters(count)}</Bump> из {liters(goal)} л</span>
      </div>
      <div
        role="img"
        aria-label={`Выпито ${count} из ${goal} стаканов`}
        style={{ display: 'flex', flexWrap: 'wrap', gap: 5, margin: '10px 0 2px' }}
      >
        {Array.from({ length: shown }, (_, i) => <Glass key={i} full={i < count} />)}
      </div>
      {editable && (
        // data-repeat: стакан за стаканом подряд — не «не срабатывает» в статистике
        <div data-repeat style={{ display: 'flex', gap: 8, marginTop: 10 }}>
          <button
            onClick={() => void set(count - 1)}
            disabled={count === 0}
            aria-label="Убрать стакан"
            style={{ width: 52, height: 44, borderRadius: 999, border: '1px solid var(--line)', background: 'var(--surface-2)', color: 'var(--text-dim)', display: 'grid', placeItems: 'center', opacity: count === 0 ? 0.4 : 1 }}
          >
            <Icon name="minus" size={17} strokeWidth={2.2} />
          </button>
          <button
            onClick={() => void set(count + 1)}
            style={{ flex: 1, height: 44, borderRadius: 999, border: 0, background: 'var(--surface-2)', color: 'var(--text)', fontWeight: 600, fontSize: 14, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 7, boxShadow: `inset 0 0 0 1px ${count >= goal ? 'var(--line)' : WATER}` }}
          >
            <Icon name="plus" size={16} strokeWidth={2.2} />
            Стакан 250 мл
          </button>
        </div>
      )}
    </Card>
  );
}
