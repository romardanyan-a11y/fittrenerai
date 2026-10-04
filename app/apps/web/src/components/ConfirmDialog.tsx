import { useApp } from '../store/app.js';
import { haptics } from '../platform/telegram.js';
import { Button, useEscLayer } from './ui.js';

/** Глобальный confirm-диалог (замена window.confirm), стилизован под тему. Монтируется один раз в App. */
export function ConfirmDialog() {
  const state = useApp((s) => s.confirmState);
  const resolveConfirm = useApp((s) => s.resolveConfirm);
  // Esc — «Отмена»; шторка под окном остаётся открытой
  useEscLayer(!!state, () => resolveConfirm(false));

  if (!state) return null;
  const { title, message, confirmLabel = 'Удалить', cancelLabel = 'Отмена', danger = true } = state;

  return (
    <div
      onClick={() => resolveConfirm(false)}
      style={{
        position: 'fixed', top: 0, right: 0, bottom: 0, left: 0, zIndex: 1200, background: 'rgba(0,0,0,.55)',
        display: 'grid', placeItems: 'center', padding: 24, animation: 'fade-in .15s ease',
      }}
    >
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="confirm-title"
        onClick={(e) => e.stopPropagation()}
        style={{
          width: '100%', maxWidth: 320, background: 'var(--raised)', border: '1px solid var(--line)',
          borderRadius: 18, padding: 20, boxShadow: 'var(--shadow)', animation: 'pop-in .18s ease',
        }}
      >
        <div id="confirm-title" className="display" style={{ fontSize: 16, fontWeight: 700, marginBottom: message ? 6 : 16 }}>{title}</div>
        {message && <div style={{ fontSize: 13, color: 'var(--text-dim)', lineHeight: 1.5, marginBottom: 18 }}>{message}</div>}
        <div style={{ display: 'flex', gap: 8 }}>
          <Button variant="surface" full onClick={() => resolveConfirm(false)}>{cancelLabel}</Button>
          <Button
            variant={danger ? 'danger' : 'volt'}
            full
            onClick={() => { haptics.impact('medium'); resolveConfirm(true); }}
          >
            {confirmLabel}
          </Button>
        </div>
      </div>
    </div>
  );
}
