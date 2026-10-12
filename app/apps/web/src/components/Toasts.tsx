import { useEffect, useState } from 'react';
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

/** Телефон без сети: пока так — держим табличку, чтобы пустые экраны не выглядели поломкой.
 *  Когда сеть вернулась, запросы повторяются сами (React Query), а мы говорим об этом. */
function useOffline(): boolean {
  const [offline, setOffline] = useState(() => typeof navigator !== 'undefined' && navigator.onLine === false);
  useEffect(() => {
    const off = () => setOffline(true);
    const on = () => {
      setOffline(false);
      useApp.getState().toast('Связь вернулась ✓');
    };
    window.addEventListener('offline', off);
    window.addEventListener('online', on);
    return () => {
      window.removeEventListener('offline', off);
      window.removeEventListener('online', on);
    };
  }, []);
  return offline;
}

export function Toasts() {
  const toasts = useApp((s) => s.toasts);
  const offline = useOffline();
  return (
    // role=status — экранный диктор зачитывает сообщение, не прерывая человека
    <div className="toast-wrap" role="status" aria-live="polite">
      {offline && (
        <div className="offline-pill">
          <Icon name="warning" size={15} strokeWidth={2.4} />
          <span>Нет интернета</span>
        </div>
      )}
      {toasts.map((t) => {
        const p = parts(t.text);
        return (
          <div
            key={t.id}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              // тёмная таблетка с пружиной — как в «Роме» владельца (06.10.2026)
              background: 'var(--text)',
              color: 'var(--bg)',
              boxShadow: '0 10px 30px rgba(0, 0, 0, 0.3)',
              padding: '10px 18px 10px 14px',
              borderRadius: 999,
              fontSize: 14,
              fontWeight: 700,
              animation: t.leaving ? 'toast-out .2s var(--ease-in) forwards' : 'toast-in .5s var(--ease-spring)',
            }}
          >
            {p.ok && (
              <span style={{ width: 22, height: 22, borderRadius: 999, display: 'grid', placeItems: 'center', background: 'var(--plate-green)', color: '#fff', flexShrink: 0 }}>
                <Icon name="check" size={13} strokeWidth={3} />
              </span>
            )}
            <span>{p.text}</span>
          </div>
        );
      })}
    </div>
  );
}
