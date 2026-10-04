import { useApp } from '../store/app.js';
import { Icon } from './Icon.js';

/** Хвостовая «✓» или эмодзи в тексте уведомления — глиф, а не иконка (craft floor): «✓»
 *  рисуем галочкой, остальные хвостовые эмодзи убираем. Эмодзи посреди текста — содержание
 *  («получит 👏 в Telegram»), их не трогаем. */
const TAIL = /\s*(?:[\u2713\u2705]|[\u{1F300}-\u{1FAFF}\u2600-\u27BF]\uFE0F?)+\s*$/u;
function parts(text: string): { text: string; ok: boolean } {
  const m = text.match(TAIL);
  if (!m || m.index === undefined) return { text, ok: false };
  return { text: text.slice(0, m.index).trimEnd(), ok: /[\u2713\u2705]/.test(m[0]) };
}

export function Toasts() {
  const toasts = useApp((s) => s.toasts);
  return (
    // role=status — экранный диктор зачитывает сообщение, не прерывая человека
    <div className="toast-wrap" role="status" aria-live="polite">
      {toasts.map((t) => {
        const p = parts(t.text);
        return (
          <div
            key={t.id}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              background: 'var(--raised)',
              color: 'var(--text)',
              border: '1px solid var(--line)',
              boxShadow: 'var(--shadow)',
              padding: '10px 16px',
              borderRadius: 12,
              fontSize: 14,
              fontWeight: 600,
              animation: t.leaving ? 'toast-out .2s var(--ease-in) forwards' : 'toast-in .38s var(--ease-quick)',
            }}
          >
            {p.ok && <Icon name="check" size={16} strokeWidth={2.4} style={{ flexShrink: 0 }} />}
            <span>{p.text}</span>
          </div>
        );
      })}
    </div>
  );
}
