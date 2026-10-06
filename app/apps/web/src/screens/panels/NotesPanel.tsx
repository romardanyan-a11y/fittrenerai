import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api/index.js';
import { errorText } from '../../lib/errors.js';
import { fmtDateTime } from '../../lib/dates.js';
import { useApp, useIsSelf } from '../../store/app.js';
import { useOverlay } from '../../store/ui.js';
import { Panel, Card, Button, ListCard, ListRow, Pill, Segmented } from '../../components/ui.js';
import { Icon } from '../../components/Icon.js';

type Mode = 'self' | 'client';

/**
 * Одно окно заметок на всё приложение (раньше их было два: этот журнал и шторка
 * «Заметки к тренировке» с тем же содержимым, но другим видом).
 *
 * Кто что видит:
 * - тренер — свой личный журнал о клиенте + «Сообщение клиенту», которое уходит
 *   клиенту в Telegram и появляется у него в приложении;
 * - клиент с тренером — только сообщения тренера (личные записи ему не отдаёт сервер;
 *   здесь фильтр ещё раз — для просмотра «Глазами клиента», где сессия тренерская);
 * - занимающийся сам — собственный дневник: самочувствие, травмы, мысли.
 */
export function NotesPanel({ clientId: ownId, embedded, privateOnly }: {
  clientId?: string;
  embedded?: boolean;
  /** вкладка «Чат» у тренера: сообщения клиенту — в переписке выше, здесь только личные заметки */
  privateOnly?: boolean;
} = {}) {
  const { ctx, close } = useOverlay();
  const clientId = ownId ?? (ctx.clientId as string);
  const toast = useApp((s) => s.toast);
  const confirm = useApp((s) => s.confirm);
  const prompt = useApp((s) => s.prompt);
  const isSelf = useIsSelf();
  const clientView = useApp((s) => s.viewRole === 'client');
  const qc = useQueryClient();
  const [text, setText] = useState('');
  const [mode, setMode] = useState<Mode>('self');
  const [saving, setSaving] = useState(false);

  const readOnly = clientView && !isSelf;
  const coach = !clientView && !isSelf;

  const { data: all = [] } = useQuery({
    queryKey: ['notes', clientId],
    queryFn: () => api.getNotes(clientId),
  });
  const notes = readOnly ? all.filter((n) => n.toClient) : privateOnly ? all.filter((n) => !n.toClient) : all;

  async function add() {
    const body = text.trim();
    if (!body) return;
    setSaving(true);
    try {
      const toClient = coach && mode === 'client';
      const n = await api.addNote(clientId, body, { toClient });
      setText('');
      await qc.invalidateQueries({ queryKey: ['notes', clientId] });
      if (!toClient) toast('Заметка сохранена ✓');
      else toast(n.delivered ? 'Отправлено клиенту ✓' : 'Сохранено. В Telegram не дошло — клиент увидит в приложении');
    } catch (e) {
      toast(errorText(e, 'Не удалось сохранить'));
    } finally {
      setSaving(false);
    }
  }

  async function remove(id: string, toClient: boolean) {
    const ok = await confirm({
      title: toClient ? 'Удалить сообщение?' : 'Удалить заметку?',
      message: toClient
        ? 'Оно пропадёт из приложения клиента. Сообщение в Telegram останется.'
        : 'Запись будет удалена без возможности восстановить.',
    });
    if (!ok) return;
    try {
      await api.deleteNote(id);
      await qc.invalidateQueries({ queryKey: ['notes', clientId] });
    } catch (e) {
      toast(errorText(e, 'Не удалось удалить'));
    }
  }

  async function edit(id: string, current: string) {
    const next = await prompt({ title: 'Изменить запись', defaultValue: current, confirmLabel: 'Сохранить', maxLength: 2000, multiline: true });
    if (next == null || next === current) return;
    try {
      await api.updateNote(id, next);
      await qc.invalidateQueries({ queryKey: ['notes', clientId] });
      toast('Сохранено ✓');
    } catch (e) {
      toast(errorText(e, 'Не удалось сохранить'));
    }
  }

  const title = readOnly ? 'Сообщения тренера' : isSelf ? 'Мои заметки' : 'Заметки о клиенте';
  const subtitle = readOnly ? 'советы и комментарии к тренировкам'
    : isSelf ? 'самочувствие, травмы, мысли'
    : 'заметки видны только вам';
  const placeholder = isSelf ? 'Как спалось, что болело, что получилось…'
    : mode === 'client' ? 'Например: «Отличная неделя! В четверг пробуем присед 60 кг»'
    : 'Что заметили на тренировке? Травмы, прогресс, предпочтения…';
  const empty = readOnly ? 'Тренер пока ничего не писал.'
    : isSelf ? 'Пока пусто. Записывай, как себя чувствуешь — потом легко понять, что помогает.'
    : 'Пока нет заметок. Записывайте наблюдения — клиент их не видит.';

  const body = (
    <>
      {!readOnly && <Card style={{ padding: 12 }}>
        {coach && !privateOnly && (
          <div style={{ marginBottom: 10 }}>
            <Segmented<Mode>
              options={[{ value: 'self', label: 'Для себя' }, { value: 'client', label: 'Клиенту' }]}
              value={mode}
              onChange={setMode}
            />
          </div>
        )}
        <textarea
          id="note-text"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={placeholder}
          rows={3}
          style={{
            width: '100%', resize: 'vertical', minHeight: 64, padding: 10, borderRadius: 10,
            border: '1px solid var(--line)', background: 'var(--surface-2)', color: 'var(--text)',
            fontSize: 14, fontFamily: 'inherit', lineHeight: 1.4,
          }}
        />
        {coach && mode === 'client' && (
          <div style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)', marginTop: 6, lineHeight: 1.4 }}>
            Придёт клиенту в Telegram и появится у него на главной.
          </div>
        )}
        <Button full disabled={saving || !text.trim()} onClick={add} style={{ marginTop: 10 }}>
          {saving ? '…' : coach && mode === 'client' ? (
            <>
              <Icon name="send" size={15} />
              Отправить клиенту
            </>
          ) : (
            <>
              <Icon name="plus" size={15} strokeWidth={2.2} />
              Сохранить заметку
            </>
          )}
        </Button>
      </Card>}

      <div style={{ marginTop: readOnly ? 0 : 12 }}>
        <ListCard>
          {notes.map((n, i) => (
            <ListRow
              key={n.id}
              first={i === 0}
              onClick={readOnly ? undefined : () => edit(n.id, n.text)}
              // строка с «×» — не кнопка с кнопкой внутри: «изменить» — отдельная скрытая кнопка
              openLabel={readOnly ? undefined : 'Изменить заметку'}
              style={{ alignItems: 'flex-start' }}
            >
              <div style={{ flex: 1, minWidth: 0 }}>
                {coach && n.toClient && (
                  <Pill color="var(--text-dim)" bg="var(--volt-soft)" style={{ marginBottom: 6 }}>
                    <Icon name="send" size={11} />
                    клиенту
                  </Pill>
                )}
                <div style={{ fontSize: 'var(--t-md)', lineHeight: 1.45, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{n.text}</div>
                <div style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)', marginTop: 5 }}>
                  {fmtDateTime(n.createdAt)}{readOnly ? '' : ' · тап — изменить'}
                </div>
              </div>
              {!readOnly && <button
                onClick={(e) => { e.stopPropagation(); void remove(n.id, n.toClient === true); }}
                title="Удалить заметку"
                aria-label="Удалить заметку"
                // цель 44 px (было 28) на прежнем месте
                style={{ width: 44, height: 44, margin: '-10px -12px -8px 0', color: 'var(--text-mute)', display: 'grid', placeItems: 'center', flexShrink: 0, background: 'none', border: 'none' }}
              >
                <Icon name="close" size={15} strokeWidth={2.2} />
              </button>}
            </ListRow>
          ))}
          {notes.length === 0 && (
            <ListRow first>
              <span style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)' }}>{empty}</span>
            </ListRow>
          )}
        </ListCard>
      </div>
    </>
  );
  // вкладкой в карточке клиента — без своей шапки
  if (embedded) return body;
  return (
    <Panel open onClose={close} title={title} subtitle={subtitle}>
      {body}
    </Panel>
  );
}
