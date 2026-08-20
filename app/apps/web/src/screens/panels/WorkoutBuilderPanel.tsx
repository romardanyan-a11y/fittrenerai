import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { api } from '../../api/index.js';
import { useApp } from '../../store/app.js';
import { useOverlay } from '../../store/ui.js';
import { useBuilder } from '../../store/builder.js';
import { errorText } from '../../lib/errors.js';
import { Panel, Card, Button, Stepper, SectionTitle } from '../../components/ui.js';
import { TechniqueThumb } from '../../components/TechniqueThumb.js';
import { Icon } from '../../components/Icon.js';

/**
 * Конструктор тренировки: тренер сам собирает упражнения с подходами/повторами/весом,
 * сохраняет как шаблон и при желании сразу запускает с клиентом. До этого создать
 * тренировку можно было только через AI-генератор или «на ходу» во время занятия.
 */
export function WorkoutBuilderPanel() {
  const { close } = useOverlay();
  const show = useOverlay((s) => s.show);
  const nav = useNavigate();
  const toast = useApp((s) => s.toast);
  const qc = useQueryClient();

  const { templateId, title, exercises, clientId } = useBuilder();
  const setTitle = useBuilder((s) => s.setTitle);
  const remove = useBuilder((s) => s.removeExercise);
  const move = useBuilder((s) => s.moveExercise);
  const patch = useBuilder((s) => s.patchExercise);
  const [saving, setSaving] = useState(false);

  const totalSets = exercises.reduce((a, e) => a + e.sets, 0);

  async function save(): Promise<string | null> {
    const name = title.trim() || 'Моя тренировка';
    if (exercises.length === 0) { toast('Добавьте хотя бы одно упражнение'); return null; }
    setSaving(true);
    try {
      const payload = exercises.map((e) => ({
        exerciseId: e.exerciseId, name: e.name, sets: e.sets, reps: e.reps, weightKg: e.weightKg,
      }));
      const saved = templateId
        ? await api.updateTemplate(templateId, name, payload)
        : await api.saveTemplate(name, payload);
      await qc.invalidateQueries({ queryKey: ['templates'] });
      toast(templateId ? 'Шаблон обновлён ✓' : 'Шаблон сохранён ✓');
      return saved.id;
    } catch (err) {
      toast(errorText(err, 'Не удалось сохранить'));
      return null;
    } finally {
      setSaving(false);
    }
  }

  return (
    <Panel
      open
      onClose={close}
      title={templateId ? 'Правка тренировки' : 'Своя тренировка'}
      subtitle={exercises.length ? `${exercises.length} упр. · ${totalSets} подходов` : 'соберите из базы'}
    >
      <input
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        placeholder="Название (например «Верх тела · среда»)"
        style={{
          width: '100%', height: 46, borderRadius: 12, border: '1px solid var(--line)',
          background: 'var(--surface)', padding: '0 14px', fontSize: 14, outline: 'none',
        }}
      />

      <SectionTitle>Упражнения</SectionTitle>
      {exercises.length === 0 && (
        <Card style={{ textAlign: 'center', padding: '22px 14px' }}>
          <div style={{ display: 'grid', placeItems: 'center', marginBottom: 8, color: 'var(--text-mute)' }}>
            <Icon name="blocks" size={26} />
          </div>
          <div style={{ fontSize: 13, color: 'var(--text-dim)', lineHeight: 1.5 }}>
            Пока пусто. Добавьте упражнения из базы — подходы, повторы и вес задаются тут же.
          </div>
        </Card>
      )}

      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {exercises.map((e, i) => (
          <Card key={`${e.exerciseId}-${i}`} style={{ padding: 12 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <TechniqueThumb mediaId={e.mediaId} size={40} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 700, fontSize: 14, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {e.name}
                </div>
                <div style={{ fontSize: 11, color: 'var(--text-mute)' }}>
                  {e.sets} × {e.reps}{e.weightKg ? ` · ${e.weightKg} кг` : ''}
                </div>
              </div>
              <button onClick={() => move(i, -1)} disabled={i === 0} aria-label="Выше" style={{ ...arrowStyle(i === 0), display: 'grid', placeItems: 'center' }}>
                <Icon name="up" size={14} strokeWidth={2.2} />
              </button>
              <button onClick={() => move(i, 1)} disabled={i === exercises.length - 1} aria-label="Ниже" style={{ ...arrowStyle(i === exercises.length - 1), display: 'grid', placeItems: 'center' }}>
                <Icon name="down" size={14} strokeWidth={2.2} />
              </button>
              <button onClick={() => remove(i)} aria-label="Убрать" style={{ ...arrowStyle(false), color: 'var(--fatigued)', display: 'grid', placeItems: 'center' }}>
                <Icon name="close" size={14} strokeWidth={2.2} />
              </button>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 10, flexWrap: 'wrap' }}>
              <FieldLabel>подходы</FieldLabel>
              <Stepper
                value={e.sets}
                width={34}
                compact
                onStep={(d) => patch(i, { sets: Math.max(1, Math.min(10, e.sets + d)) })}
              />
              <FieldLabel>повторы</FieldLabel>
              <Stepper
                value={e.reps}
                width={34}
                compact
                onStep={(d) => patch(i, { reps: Math.max(1, Math.min(50, e.reps + d)) })}
              />
              <FieldLabel>вес</FieldLabel>
              <Stepper
                value={e.weightKg ?? 0}
                width={52}
                compact
                format={(v) => (v > 0 ? `${v} кг` : '—')}
                onStep={(d) => patch(i, { weightKg: Math.max(0, (e.weightKg ?? 0) + d * 2.5) || null })}
              />
            </div>
          </Card>
        ))}
      </div>

      <Button
        variant="surface"
        full
        style={{ marginTop: 12, minHeight: 48, borderStyle: 'dashed' }}
        onClick={() => show('db', { mode: 'pick' })}
      >
        <Icon name="plus" size={16} strokeWidth={2.2} />
        Добавить упражнение
      </Button>

      <div style={{ display: 'flex', gap: 8, marginTop: 18 }}>
        <Button variant="surface" full disabled={saving} onClick={() => void save()}>
          {saving ? 'Сохраняю…' : 'Сохранить'}
        </Button>
        <Button
          full
          disabled={saving || exercises.length === 0}
          onClick={async () => {
            const id = await save();
            if (!id) return;
            if (clientId) { close(); nav(`/clients/${clientId}/workout?tpl=${id}`); }
            else toast('Шаблон сохранён — запустите его из карточки клиента');
          }}
        >
          Начать
        </Button>
      </div>

      {/* дистанционная тренировка: клиент выполнит сам, со своим таймером */}
      {clientId && (
        <Button
          variant="surface"
          full
          style={{ marginTop: 8 }}
          disabled={saving || exercises.length === 0}
          onClick={async () => {
            const id = await save();
            if (!id) return;
            try {
              await api.assignWorkout(clientId, { templateId: id });
              toast('Отправлено клиенту — он выполнит сам');
              close();
            } catch (err) {
              toast(errorText(err, 'Не удалось отправить'));
            }
          }}
        >
          Отправить клиенту (онлайн)
        </Button>
      )}
    </Panel>
  );
}

function FieldLabel({ children }: { children: React.ReactNode }) {
  return <span style={{ fontSize: 11, color: 'var(--text-mute)' }}>{children}</span>;
}

function arrowStyle(disabled: boolean): React.CSSProperties {
  return {
    width: 30, height: 30, borderRadius: 8, border: '1px solid var(--line)',
    background: 'var(--surface-2)', color: 'var(--text-dim)', fontSize: 14,
    opacity: disabled ? 0.35 : 1, flexShrink: 0,
  };
}
