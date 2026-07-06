import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../api/index.js';
import { useApp } from '../../store/app.js';
import { useOverlay } from '../../store/ui.js';
import { Panel, Card, Button, SectionTitle } from '../../components/ui.js';

/** Массовая рассылка: одно сообщение выбранным клиентам через Telegram. */
export function BroadcastPanel() {
  const { close } = useOverlay();
  const toast = useApp((s) => s.toast);

  const { data: clients = [] } = useQuery({ queryKey: ['clients', ''], queryFn: () => api.listClients() });
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);

  const allSelected = clients.length > 0 && selected.size === clients.length;

  function toggle(id: string) {
    setSelected((prev) => {
      const n = new Set(prev);
      if (n.has(id)) n.delete(id); else n.add(id);
      return n;
    });
  }
  function toggleAll() {
    setSelected(allSelected ? new Set() : new Set(clients.map((c) => c.id)));
  }

  async function send() {
    if (selected.size === 0) { toast('Выберите хотя бы одного клиента'); return; }
    if (!text.trim()) { toast('Напишите сообщение'); return; }
    setSending(true);
    try {
      const r = await api.broadcast([...selected], text.trim());
      const tail = r.noTelegram > 0 ? ` · ${r.noTelegram} без Telegram` : '';
      toast(`Отправлено ${r.sent} из ${r.total}${tail} ✓`);
      setText('');
      setSelected(new Set());
      close();
    } catch {
      toast('Не удалось отправить рассылку');
    } finally {
      setSending(false);
    }
  }

  return (
    <Panel open onClose={close} title="Рассылка клиентам" subtitle="одно сообщение — всем выбранным">
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder="Например: Друзья, завтра зал работает до 20:00 — планируйте тренировки заранее 💪"
        rows={4}
        maxLength={2000}
        style={{
          width: '100%', padding: '11px 14px', borderRadius: 12, border: '1px solid var(--line)',
          background: 'var(--surface)', color: 'var(--text)', fontSize: 14, fontFamily: 'inherit',
          resize: 'vertical', minHeight: 90,
        }}
      />

      <SectionTitle
        action={clients.length > 0 ? (
          <button onClick={toggleAll} style={{ fontSize: 13, fontWeight: 700, color: 'var(--volt)', background: 'none', border: 'none' }}>
            {allSelected ? 'Снять всех' : 'Выбрать всех'}
          </button>
        ) : undefined}
      >
        Кому ({selected.size})
      </SectionTitle>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {clients.map((c) => {
          const on = selected.has(c.id);
          return (
            <Card
              key={c.id}
              onClick={() => toggle(c.id)}
              style={{ display: 'flex', alignItems: 'center', gap: 12, padding: 12, border: `1px solid ${on ? 'var(--volt)' : 'var(--line)'}` }}
            >
              <span style={{
                width: 22, height: 22, borderRadius: 6, flexShrink: 0, display: 'grid', placeItems: 'center',
                background: on ? 'var(--volt)' : 'var(--surface-2)', color: 'var(--volt-ink)', fontSize: 14, fontWeight: 800,
                border: on ? 'none' : '1px solid var(--line)',
              }}>
                {on ? '✓' : ''}
              </span>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 700, fontSize: 14 }}>{c.fullName}</div>
                <div style={{ fontSize: 11, color: 'var(--text-mute)' }}>{c.primaryGoal ?? '—'}</div>
              </div>
            </Card>
          );
        })}
        {clients.length === 0 && <div style={{ fontSize: 13, color: 'var(--text-mute)' }}>Нет клиентов для рассылки.</div>}
      </div>

      <div style={{ fontSize: 11, color: 'var(--text-mute)', margin: '12px 0', lineHeight: 1.5 }}>
        Сообщение придёт в Telegram только тем клиентам, кто зашёл в приложение по вашей ссылке-приглашению.
      </div>
      <Button full disabled={sending} onClick={send} style={{ minHeight: 50 }}>
        {sending ? 'Отправляю…' : `✈ Отправить (${selected.size})`}
      </Button>
    </Panel>
  );
}
