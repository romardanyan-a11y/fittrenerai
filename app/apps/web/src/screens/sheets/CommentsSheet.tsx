import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api/index.js';
import { errorText } from '../../lib/errors.js';
import { fmtDateTime } from '../../lib/dates.js';
import { useApp } from '../../store/app.js';
import { useOverlay } from '../../store/ui.js';
import { Sheet, Button } from '../../components/ui.js';
import { Icon } from '../../components/Icon.js';

/**
 * Быстрые заметки к тренировке — тот же журнал, что и «Заметки о клиенте» (ClientNote),
 * только с доступом прямо во время тренировки. Клиент их не видит — это записи тренера.
 */
export function CommentsSheet() {
  const { ctx, close } = useOverlay();
  const clientId = typeof ctx.clientId === 'string' ? ctx.clientId : null;
  const toast = useApp((s) => s.toast);
  const qc = useQueryClient();
  const [draft, setDraft] = useState('');
  const [saving, setSaving] = useState(false);
  // клиенту — только почитать заметки тренера: писать в журнал тренера сервер ему не даст
  const readOnly = useApp((s) => s.session?.role === 'client');

  const { data: notes = [], isLoading } = useQuery({
    queryKey: ['notes', clientId],
    queryFn: () => api.getNotes(clientId!),
    enabled: clientId != null,
  });

  async function send() {
    const text = draft.trim();
    if (!text || !clientId) return;
    setSaving(true);
    try {
      await api.addNote(clientId, text);
      setDraft('');
      await qc.invalidateQueries({ queryKey: ['notes', clientId] });
    } catch (e) {
      toast(errorText(e, 'Не удалось сохранить заметку'));
    } finally {
      setSaving(false);
    }
  }

  if (!clientId) {
    return (
      <Sheet open onClose={close} title="Заметки">
        <div style={{ fontSize: 13, color: 'var(--text-mute)' }}>Клиент не выбран.</div>
      </Sheet>
    );
  }

  return (
    <Sheet open onClose={close} title={readOnly ? 'Заметки тренера' : 'Заметки к тренировке'}>
      {!readOnly && <div style={{ fontSize: 11, color: 'var(--text-mute)', marginTop: -6, marginBottom: 12 }}>
        Попадают в общий журнал наблюдений о клиенте.
      </div>}

      {isLoading && <div style={{ fontSize: 13, color: 'var(--text-mute)', padding: '8px 0' }}>Загрузка…</div>}

      <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 12 }}>
        {notes.map((n) => (
          <div key={n.id} style={{ display: 'flex', justifyContent: 'flex-end' }}>
            <div
              style={{
                maxWidth: '82%', padding: '8px 11px', borderRadius: 13,
                background: 'var(--volt)', color: 'var(--volt-ink)',
              }}
            >
              <div style={{ fontSize: 13, lineHeight: 1.4 }}>{n.text}</div>
              <div className="mono" style={{ fontSize: 9, marginTop: 3, textAlign: 'right', opacity: 0.7 }}>
                {fmtDateTime(n.createdAt)}
              </div>
            </div>
          </div>
        ))}
        {!isLoading && notes.length === 0 && (
          <div style={{ fontSize: 13, color: 'var(--text-mute)', textAlign: 'center', padding: 12 }}>
            {readOnly ? 'Тренер пока не оставлял заметок.' : 'Пока нет заметок об этом клиенте.'}
          </div>
        )}
      </div>

      {!readOnly && <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end' }}>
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
            flex: 1, resize: 'none', minHeight: 44, maxHeight: 120, padding: '11px 12px',
            borderRadius: 12, background: 'var(--surface-2)', border: '1px solid var(--line)',
            color: 'var(--text)', fontSize: 14, fontFamily: 'inherit',
          }}
        />
        <Button onClick={send} disabled={!draft.trim() || saving} aria-label="Отправить" style={{ minWidth: 52, minHeight: 44, padding: 0 }}>
          <Icon name="send" size={17} />
        </Button>
      </div>}
    </Sheet>
  );
}
