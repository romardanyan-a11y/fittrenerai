import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { ConstraintType } from '@fit/shared';
import { api } from '../api/index.js';
import { errorText } from '../lib/errors.js';
import { useApp } from '../store/app.js';
import { Button, ListCard, ListRow, Segmented, textFieldStyle } from './ui.js';
import { Icon } from './Icon.js';

type Kind = Extract<ConstraintType, 'injury' | 'avoid_exercise' | 'note'>;

const KINDS: Array<{ value: Kind; label: string; prefix: string; placeholder: string }> = [
  { value: 'injury', label: 'Травма', prefix: 'Травма', placeholder: 'Например: болит правое плечо при жиме над головой' },
  // генератор выкидывает упражнения, в названии которых есть этот текст (programs.ts, avoidTerms)
  { value: 'avoid_exercise', label: 'Не делать', prefix: 'Не делать', placeholder: 'Упражнение, например: становая тяга' },
  // 'limitation' не берём: этот тип — то, что клиент написал о себе в анкете (ClientOnboardingScreen)
  { value: 'note', label: 'Другое', prefix: 'Ограничение', placeholder: 'Например: не больше 45 минут, давление' },
];
const PREFIX: Record<string, string> = { limitation: 'Со слов клиента' };

/**
 * Травмы и ограничения клиента — по записи на каждое, сразу в базу.
 *
 * Раньше тренер писал их в текстовое поле карточки (Client.notes), а генератор программ и
 * красная карточка «Ограничения» читают ClientConstraint — травмы до ИИ не доходили.
 * Теперь поле одно, и оно то самое, что читает ИИ.
 */
export function ConstraintsEditor({ clientId }: { clientId: string }) {
  const toast = useApp((s) => s.toast);
  const qc = useQueryClient();
  const [kind, setKind] = useState<Kind>('injury');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);

  const { data: list = [] } = useQuery({ queryKey: ['constraints', clientId], queryFn: () => api.getConstraints(clientId) });
  const current = KINDS.find((k) => k.value === kind)!;

  async function add() {
    const description = text.trim();
    if (!description || busy) return;
    setBusy(true);
    try {
      await api.createConstraint(clientId, { type: kind, description: description.slice(0, 300) });
      setText('');
      await qc.invalidateQueries({ queryKey: ['constraints', clientId] });
    } catch (e) {
      toast(errorText(e, 'Не удалось сохранить'));
    } finally {
      setBusy(false);
    }
  }

  async function remove(id: string) {
    try {
      await api.deleteConstraint(id);
      await qc.invalidateQueries({ queryKey: ['constraints', clientId] });
    } catch (e) {
      toast(errorText(e, 'Не удалось удалить'));
    }
  }

  return (
    <div>
      {list.length > 0 && (
        <ListCard style={{ marginBottom: 10 }}>
          {list.map((c, i) => (
            <ListRow key={c.id} first={i === 0} style={{ alignItems: 'flex-start' }}>
              <div style={{ flex: 1, minWidth: 0, fontSize: 'var(--t-md)', lineHeight: 1.45, overflowWrap: 'anywhere' }}>
                <span style={{ color: 'var(--text-mute)' }}>{KINDS.find((k) => k.value === c.type)?.prefix ?? PREFIX[c.type] ?? 'Ограничение'}: </span>
                {c.description}
              </div>
              <button
                onClick={() => void remove(c.id)}
                aria-label="Убрать"
                title="Убрать"
                style={{ width: 28, height: 28, color: 'var(--text-mute)', display: 'grid', placeItems: 'center', flexShrink: 0, background: 'none', border: 'none' }}
              >
                <Icon name="close" size={15} strokeWidth={2.2} />
              </button>
            </ListRow>
          ))}
        </ListCard>
      )}
      <Segmented<Kind> value={kind} onChange={setKind} options={KINDS.map((k) => ({ value: k.value, label: k.label }))} />
      <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
        <input
          id="constraint-text"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void add(); } }}
          placeholder={current.placeholder}
          maxLength={300}
          style={{ ...textFieldStyle, flex: 1, minWidth: 0 }}
        />
        <Button variant="surface" disabled={busy || !text.trim()} onClick={() => void add()} aria-label="Добавить" style={{ minWidth: 48, padding: 0 }}>
          <Icon name="plus" size={16} strokeWidth={2.2} />
        </Button>
      </div>
      <div style={{ fontSize: 11, color: 'var(--text-mute)', marginTop: 6 }}>
        ИИ учитывает это при составлении программ и тренировок.
      </div>
    </div>
  );
}
