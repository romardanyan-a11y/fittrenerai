import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api/index.js';
import { errorText } from '../../lib/errors.js';
import { fmtDateTime } from '../../lib/dates.js';
import { useApp } from '../../store/app.js';
import { useOverlay } from '../../store/ui.js';
import { Panel, Card, Button } from '../../components/ui.js';
import { Icon } from '../../components/Icon.js';

/** Лента заметок тренера о клиенте: датированный журнал вместо одного поля. */
export function NotesPanel() {
  const { ctx, close } = useOverlay();
  const clientId = ctx.clientId as string;
  const toast = useApp((s) => s.toast);
  const confirm = useApp((s) => s.confirm);
  const prompt = useApp((s) => s.prompt);
  const qc = useQueryClient();
  const [text, setText] = useState('');
  const [saving, setSaving] = useState(false);

  const { data: notes = [] } = useQuery({
    queryKey: ['notes', clientId],
    queryFn: () => api.getNotes(clientId),
  });

  async function add() {
    if (!text.trim()) return;
    setSaving(true);
    try {
      await api.addNote(clientId, text.trim());
      setText('');
      await qc.invalidateQueries({ queryKey: ['notes', clientId] });
      toast('Заметка добавлена ✓');
    } catch {
      toast('Не удалось сохранить');
    } finally {
      setSaving(false);
    }
  }

  async function remove(id: string) {
    const ok = await confirm({ title: 'Удалить заметку?', message: 'Запись будет удалена без возможности восстановить.' });
    if (!ok) return;
    try {
      await api.deleteNote(id);
      await qc.invalidateQueries({ queryKey: ['notes', clientId] });
    } catch (e) {
      toast(errorText(e, 'Не удалось удалить заметку'));
    }
  }

  async function edit(id: string, current: string) {
    const next = await prompt({ title: 'Изменить заметку', defaultValue: current, confirmLabel: 'Сохранить', maxLength: 2000, multiline: true });
    if (next == null || next === current) return;
    try {
      await api.updateNote(id, next);
      await qc.invalidateQueries({ queryKey: ['notes', clientId] });
      toast('Заметка обновлена ✓');
    } catch (e) {
      toast(errorText(e, 'Не удалось сохранить'));
    }
  }

  return (
    <Panel open onClose={close} title="Заметки о клиенте" subtitle="журнал наблюдений">
      <Card style={{ padding: 12 }}>
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Что заметили на тренировке? Травмы, прогресс, предпочтения…"
          rows={3}
          style={{
            width: '100%', resize: 'vertical', minHeight: 64, padding: 10, borderRadius: 10,
            border: '1px solid var(--line)', background: 'var(--surface-2)', color: 'var(--text)',
            fontSize: 14, fontFamily: 'inherit', lineHeight: 1.4,
          }}
        />
        <Button full disabled={saving || !text.trim()} onClick={add} style={{ marginTop: 10 }}>
          {saving ? '…' : (
            <>
              <Icon name="plus" size={15} strokeWidth={2.2} />
              Добавить заметку
            </>
          )}
        </Button>
      </Card>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 12 }}>
        {notes.map((n) => (
          <Card key={n.id} onClick={() => edit(n.id, n.text)} style={{ padding: 12 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 }}>
              <div style={{ fontSize: 13, lineHeight: 1.5, flex: 1 }}>{n.text}</div>
              <button
                onClick={(e) => { e.stopPropagation(); remove(n.id); }}
                title="Удалить"
                style={{ width: 30, height: 30, color: 'var(--text-mute)', display: 'grid', placeItems: 'center', flexShrink: 0, background: 'none', border: 'none' }}
              >
                <Icon name="close" size={15} strokeWidth={2.2} />
              </button>
            </div>
            <div style={{ fontSize: 11, color: 'var(--text-mute)', marginTop: 6 }}>{fmtDateTime(n.createdAt)} · тап — изменить</div>
          </Card>
        ))}
        {notes.length === 0 && (
          <div style={{ fontSize: 13, color: 'var(--text-mute)', textAlign: 'center', padding: 12 }}>
            Пока нет заметок. Записывайте наблюдения — они помогут вести клиента.
          </div>
        )}
      </div>
    </Panel>
  );
}
