import { useApp } from '../store/app.js';

export function Toasts() {
  const toasts = useApp((s) => s.toasts);
  return (
    // role=status — экранный диктор зачитывает сообщение, не прерывая человека
    <div className="toast-wrap" role="status" aria-live="polite">
      {toasts.map((t) => (
        <div
          key={t.id}
          style={{
            background: 'var(--raised)',
            color: 'var(--text)',
            border: '1px solid var(--line)',
            boxShadow: 'var(--shadow)',
            padding: '10px 16px',
            borderRadius: 12,
            fontSize: 13,
            fontWeight: 600,
            animation: t.leaving ? 'toast-out .2s var(--ease-in) forwards' : 'toast-in .38s var(--ease-spring)',
          }}
        >
          {t.text}
        </div>
      ))}
    </div>
  );
}
