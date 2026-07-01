import { useState } from 'react';
import { useOverlay } from '../../store/ui.js';
import { Sheet, Button } from '../../components/ui.js';

interface Msg {
  id: string;
  from: 'coach' | 'client';
  text: string;
  time: string;
}

const DEMO: Msg[] = [
  { id: 'm1', from: 'coach', text: 'Сегодня акцент на ноги — таз держим нейтрально в приседе.', time: '09:14' },
  { id: 'm2', from: 'client', text: 'Понял! Колено справа немного тянет, можно полегче?', time: '09:31' },
  { id: 'm3', from: 'coach', text: 'Да, снизим вес на 5 кг и добавим разминочный подход.', time: '09:33' },
];

/** A6 — Комментарии. Лёгкая переписка тренер↔клиент, не мессенджер. */
export function CommentsSheet() {
  const { ctx, close } = useOverlay();
  const clientId = typeof ctx.clientId === 'string' ? ctx.clientId : null;
  const [messages, setMessages] = useState<Msg[]>(DEMO);
  const [draft, setDraft] = useState('');

  const send = () => {
    const text = draft.trim();
    if (!text) return;
    const now = new Date();
    const time = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    setMessages((prev) => [...prev, { id: `m_${Math.random().toString(36).slice(2, 8)}`, from: 'coach', text, time }]);
    setDraft('');
  };

  return (
    <Sheet open onClose={close} title="💬 Комментарии">
      <div style={{ fontSize: 11, color: 'var(--text-mute)', marginTop: -6, marginBottom: 12 }}>
        Заметки к тренировке — не полноценный мессенджер.
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 12 }}>
        {messages.map((m) => {
          const mine = m.from === 'coach';
          return (
            <div key={m.id} style={{ display: 'flex', justifyContent: mine ? 'flex-end' : 'flex-start' }}>
              <div
                style={{
                  maxWidth: '78%',
                  padding: '8px 11px',
                  borderRadius: 13,
                  background: mine ? 'var(--volt)' : 'var(--surface-2)',
                  color: mine ? 'var(--volt-ink)' : 'var(--text)',
                  border: mine ? 'none' : '1px solid var(--line)',
                }}
              >
                <div style={{ fontSize: 13, lineHeight: 1.4 }}>{m.text}</div>
                <div
                  className="mono"
                  style={{ fontSize: 9, marginTop: 3, textAlign: 'right', opacity: 0.7 }}
                >
                  {mine ? 'Тренер' : 'Клиент'} · {m.time}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end' }}>
        <textarea
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              send();
            }
          }}
          placeholder="Заметка к тренировке…"
          rows={1}
          style={{
            flex: 1,
            resize: 'none',
            minHeight: 44,
            maxHeight: 120,
            padding: '11px 12px',
            borderRadius: 12,
            background: 'var(--surface-2)',
            border: '1px solid var(--line)',
            color: 'var(--text)',
            fontSize: 14,
            fontFamily: 'inherit',
          }}
        />
        <Button onClick={send} disabled={!draft.trim()} style={{ minWidth: 52 }}>
          ➤
        </Button>
      </div>
      {clientId == null && (
        <div style={{ fontSize: 10, color: 'var(--text-mute)', marginTop: 8 }}>Клиент не выбран — демо-переписка.</div>
      )}
    </Sheet>
  );
}
