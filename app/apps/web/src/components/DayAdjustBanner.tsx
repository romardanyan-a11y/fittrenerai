import { useState } from 'react';
import { api } from '../api/index.js';
import { useApp } from '../store/app.js';
import { useWorkout } from '../store/workout.js';
import { haptics } from '../platform/telegram.js';
import { errorText } from '../lib/errors.js';
import { Button } from './ui.js';
import { Icon } from './Icon.js';

/* ------------------------- Поправка весов на самочувствие ------------------------- */
/**
 * Самочувствие сегодня (отметка клиента) и восстановление мышц уже поправили веса на
 * старте — здесь видно, на сколько и почему, и одним тапом можно вернуть план.
 */
export function DayAdjustBanner({ workoutId, adjust, compact }: {
  workoutId: string;
  adjust: { pct: number; reasons: string[]; applied: boolean };
  compact?: boolean;
}) {
  const toast = useApp((s) => s.toast);
  const merge = useWorkout((s) => s.mergeLoadAdjust);
  const [busy, setBusy] = useState(false);
  async function toggle() {
    if (busy) return;
    setBusy(true);
    try {
      merge(await api.setLoadAdjust(workoutId, !adjust.applied));
      haptics.success();
    } catch (e) {
      toast(errorText(e, 'Не удалось поменять веса'));
    } finally {
      setBusy(false);
    }
  }
  const why = adjust.reasons.join(', ');
  return (
    <div
      style={{
        display: 'flex', alignItems: 'center', gap: 10, padding: compact ? '8px 8px 8px 10px' : '10px 10px 10px 12px', marginBottom: compact ? 0 : 14,
        borderRadius: 14, background: 'var(--surface)', border: `1px solid ${adjust.applied ? 'var(--c-blue)' : 'var(--line)'}`,
      }}
    >
      <span style={{ width: 32, height: 32, borderRadius: 10, flexShrink: 0, display: 'grid', placeItems: 'center', background: 'var(--surface-2)', color: adjust.applied ? 'var(--c-blue)' : 'var(--text-mute)' }}>
        <Icon name="moon" size={16} />
      </span>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontWeight: 800, fontSize: 'var(--t-sm)' }}>
          {adjust.applied ? `Сегодня легче: веса −${adjust.pct} %` : 'Веса — как в плане'}
        </div>
        {why && <div style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)', lineHeight: 1.35, overflowWrap: 'anywhere' }}>{adjust.applied ? why : `по самочувствию было бы легче: ${why}`}</div>}
      </div>
      <Button variant="surface" disabled={busy} onClick={() => void toggle()} style={{ minHeight: 36, padding: '0 10px', fontSize: 12.5, flexShrink: 0 }}>
        {busy ? '…' : adjust.applied ? 'Как в плане' : 'Легче'}
      </Button>
    </div>
  );
}

