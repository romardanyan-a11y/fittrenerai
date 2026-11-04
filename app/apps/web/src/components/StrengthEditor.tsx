import { useEffect, useRef, useState } from 'react';
import { LIFTS, LIFT_RU, BASELINE_SOURCE_RU, e1rmFromSet, E1RM_MIN, E1RM_MAX, type Lift, type BaselineSource } from '@fit/domain';
import { useApp } from '../store/app.js';

export interface StrengthRow {
  kg: number;
  source: BaselineSource;
}

/** Цвет метки источника: подтверждённое — ярко, оценка — тихо. */
const SOURCE_TONE: Record<BaselineSource, { fg: string; bg: string }> = {
  coach: { fg: 'var(--text-dim)', bg: 'var(--volt-soft)' },
  note: { fg: 'var(--text-dim)', bg: 'var(--volt-soft)' },
  history: { fg: 'var(--ready)', bg: 'transparent' },
  derived: { fg: 'var(--text-mute)', bg: 'transparent' },
  estimate: { fg: 'var(--text-mute)', bg: 'transparent' },
};

/**
 * «120», «120 кг», «120×5», «120 на 5» → 1ПМ. Тренер думает рабочими весами,
 * а не максимумами — пусть пишет как привык, пересчёт делаем сами.
 */
export function parseLiftInput(text: string): number | null {
  const m = text.replace(',', '.').match(/(\d+(?:\.\d+)?)\s*(?:кг|kg)?\s*(?:[xх×*]|на)?\s*(\d{1,2})?/i);
  if (!m) return null;
  const w = Number(m[1]);
  const reps = m[2] ? Number(m[2]) : 1;
  const kg = Math.round(e1rmFromSet(w, reps) * 2) / 2;
  return kg >= E1RM_MIN && kg <= E1RM_MAX ? kg : null;
}

/**
 * Силовые клиента: пять базовых движений, у каждой цифры — откуда она.
 * Тренер правит любую; найденное в тексте пожеланий подсвечивается вспышкой,
 * чтобы было видно: «жмёт 200» услышано и попало в расчёт.
 */
export function StrengthEditor({
  rows,
  history,
  onEdit,
}: {
  rows: Record<Lift, StrengthRow>;
  history?: Partial<Record<Lift, number>>;
  onEdit: (lift: Lift, kg: number | null) => void;
}) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column' }}>
      {LIFTS.map((l, i) => (
        <LiftRow key={l} lift={l} row={rows[l]} history={history?.[l]} first={i === 0} onEdit={(kg) => onEdit(l, kg)} />
      ))}
    </div>
  );
}

function LiftRow({ lift, row, history, first, onEdit }: {
  lift: Lift;
  row: StrengthRow;
  history?: number;
  first: boolean;
  onEdit: (kg: number | null) => void;
}) {
  const forClient = useApp((s) => s.viewRole === 'client');
  const [text, setText] = useState(String(row.kg));
  const [focused, setFocused] = useState(false);
  const [flash, setFlash] = useState(0);
  const prev = useRef(row);
  // значение пришло снаружи (из текста пожеланий, с сервера) — показываем и подсвечиваем
  useEffect(() => {
    if (focused) return;
    setText(String(row.kg));
    if (prev.current.kg !== row.kg && row.source === 'note') setFlash((f) => f + 1);
    prev.current = row;
  }, [row, focused]);

  const tone = SOURCE_TONE[row.source];
  const approx = row.source === 'derived' || row.source === 'estimate';
  const typed = parseLiftInput(text);
  const converted = focused && typed != null && /[xх×*]|на/i.test(text) ? typed : null;

  return (
    <div
      style={{
        display: 'flex', alignItems: 'center', gap: 10, padding: '10px 0',
        borderTop: first ? 'none' : '1px solid var(--line)',
      }}
    >
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: 'var(--t-md)', fontWeight: 600 }}>{LIFT_RU[lift]}</div>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6, marginTop: 3 }}>
          <span
            style={{
              fontSize: 'var(--t-xs)', fontWeight: 600, color: tone.fg, background: tone.bg,
              borderRadius: 6, padding: tone.bg === 'transparent' ? 0 : '1px 6px',
            }}
          >
            {BASELINE_SOURCE_RU[row.source]}
          </span>
          {history != null && row.source !== 'history' && (
            <span style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)' }}>по тренировкам {history}</span>
          )}
          {converted != null && (
            <span style={{ fontSize: 'var(--t-xs)', color: 'var(--text-dim)', fontWeight: 600 }}>{forClient ? `около ${converted} кг на раз` : `≈ ${converted} на раз`}</span>
          )}
        </div>
      </div>
      <label
        key={flash}
        className={flash ? 'value-flash' : undefined}
        style={{
          display: 'flex', alignItems: 'baseline', gap: 4, flexShrink: 0,
          padding: '8px 10px', borderRadius: 12, background: 'var(--surface)',
          border: `1px solid ${focused ? 'var(--volt)' : 'var(--line)'}`,
          transition: 'border-color .18s ease',
        }}
      >
        {approx && !focused && <span style={{ fontSize: 14, color: 'var(--text-mute)' }}>{forClient ? 'около' : '≈'}</span>}
        <input
          value={text}
          inputMode="decimal"
          aria-label={`${LIFT_RU[lift]}, максимум на раз, кг`}
          onFocus={(e) => { setFocused(true); e.currentTarget.select(); }}
          onChange={(e) => setText(e.target.value)}
          onBlur={() => {
            setFocused(false);
            const kg = parseLiftInput(text);
            if (kg == null) { setText(String(row.kg)); return; }
            setText(String(kg));
            // просто тронул поле — не повод превращать оценку в «вписал тренер»
            if (kg !== row.kg) onEdit(kg);
          }}
          onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
          className="mono"
          style={{
            width: 64, border: 0, outline: 'none', background: 'transparent', color: 'var(--text)',
            fontSize: 16, fontWeight: 650, textAlign: 'right', padding: 0,
          }}
        />
        <span style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)', fontWeight: 600 }}>кг</span>
      </label>
    </div>
  );
}
