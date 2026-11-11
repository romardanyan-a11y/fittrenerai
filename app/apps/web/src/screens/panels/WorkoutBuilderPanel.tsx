import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { api } from '../../api/index.js';
import { useApp, useIsSelf } from '../../store/app.js';
import { useOverlay } from '../../store/ui.js';
import { useBuilder } from '../../store/builder.js';
import { useWorkout } from '../../store/workout.js';
import { errorText } from '../../lib/errors.js';
import { isWorkoutBusy, runningRoute } from '../../lib/startedWorkout.js';
import { sessionRoute } from '../../lib/startSession.js';
import { withTransition } from '../../lib/transitions.js';
import type { WorkoutExercise } from '@fit/shared';
import { pluralRu } from '@fit/domain';
import { Panel, Card, Button, Stepper, SectionTitle, EmptyState, Sheet } from '../../components/ui.js';
import { ClientPickList } from '../../components/ClientPicker.js';
import { TechniqueThumb } from '../../components/TechniqueThumb.js';
import { Icon } from '../../components/Icon.js';

/**
 * Конструктор тренировки: тренер сам собирает упражнения с подходами/повторами/весом,
 * сохраняет как шаблон и при желании сразу запускает с клиентом. До этого создать
 * тренировку можно было только через AI-генератор или «на ходу» во время занятия.
 */
const rnd = () => Math.random().toString(36).slice(2, 8);

export function WorkoutBuilderPanel() {
  const { close, closeNow } = useOverlay();
  const show = useOverlay((s) => s.show);
  const nav = useNavigate();
  const toast = useApp((s) => s.toast);
  const isSelf = useIsSelf();
  // клиент и занимающийся сам собирают тренировку для себя: без шаблонов (библиотека
  // шаблонов — тренерская) и без «отправить клиенту», только «Начать»
  const clientView = useApp((s) => s.viewRole === 'client');
  const qc = useQueryClient();
  // id сохранённого шаблона, пока тренер выбирает, с кем его начать
  const [pickFor, setPickFor] = useState<string | null>(null);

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

  /**
   * Тренировка по этому шаблону — тем же путём, что и из карточки клиента
   * (`workout?tpl=`). Если уже идёт другая, sessionRoute сначала спросит: вести
   * можно одну, и новая молча не должна подменить начатую.
   */
  async function startWith(targetId: string, tplId: string) {
    const active = useWorkout.getState().workout;
    const to = await sessionRoute(targetId);
    if (!to) return;
    if (active?.clientId === targetId) toast('Тренировка уже идёт — открываю её');
    const path = active ? to : `${to}?tpl=${encodeURIComponent(tplId)}`;
    withTransition(() => { closeNow(); nav(path); }, 'forward');
  }

  /**
   * «Начать». Раньше без клиента кнопка только сохраняла шаблон и просила
   * «запустите его из карточки клиента» — то есть не начинала ничего. Теперь:
   * открыт из карточки клиента — с ним; занимается сам — для себя; иначе
   * спрашиваем «Кого тренируем?».
   */
  /**
   * Клиенту — сразу тренировка из собранного, без шаблона: сохранять шаблоны ему
   * нельзя (они общие у тренера), да и незачем — прошлую можно «Повторить».
   */
  async function startDirect(targetId: string) {
    if (exercises.length === 0) { toast('Добавь хотя бы одно упражнение'); return; }
    const to = await sessionRoute(targetId);
    if (!to) return;
    if (useWorkout.getState().workout) { withTransition(() => { closeNow(); nav(to); }, 'forward'); return; }
    setSaving(true);
    try {
      const w = await api.startWorkout(targetId);
      const list: WorkoutExercise[] = exercises.map((e, i) => ({
        id: `we_${rnd()}`, exerciseId: e.exerciseId, name: e.name, muscles: [], mediaId: e.mediaId,
        orderIndex: i + 1, prev: null,
        sets: Array.from({ length: e.sets }, (_, si) => ({
          id: `set_${rnd()}`, setIndex: si + 1, weight: e.weightKg ?? 0, reps: e.reps, rpe: null, done: false,
        })),
      }));
      useWorkout.getState().setWorkout({ ...w, title: title.trim() || w.title, exercises: list });
      withTransition(() => { closeNow(); nav(`/clients/${targetId}/workout`); }, 'forward');
    } catch (err) {
      toast(errorText(err, 'Не удалось начать тренировку'));
      // уже идёт другая (с другого устройства): ведём в неё — экран тренировки её продолжит
      const busyTo = isWorkoutBusy(err) ? runningRoute(targetId) : null;
      if (busyTo) withTransition(() => { closeNow(); nav(busyTo); }, 'forward');
    } finally {
      setSaving(false);
    }
  }

  async function startNow() {
    if (clientView) {
      const me = clientId ?? (await qc.fetchQuery({ queryKey: ['me-client'], queryFn: () => api.getMyClient() }).catch(() => null))?.id;
      if (me) await startDirect(me);
      else toast('Не удалось открыть твою карточку — попробуй ещё раз');
      return;
    }
    const id = await save();
    if (!id) return;
    if (clientId) { await startWith(clientId, id); return; }
    if (isSelf) {
      const me = await qc.fetchQuery({ queryKey: ['me-client'], queryFn: () => api.getMyClient() }).catch(() => null);
      if (me) await startWith(me.id, id);
      else toast('Не удалось открыть твою карточку — попробуй ещё раз');
      return;
    }
    setPickFor(id);
  }

  return (
    <Panel
      open
      onClose={close}
      title={templateId ? 'Правка тренировки' : 'Своя тренировка'}
      subtitle={exercises.length ? `${exercises.length} упр. · ${pluralRu(totalSets, 'подход', 'подхода', 'подходов')}` : clientView ? 'собери из базы' : 'соберите из базы'}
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
        <EmptyState
          icon="blocks"
          title="Тренировка пустая"
          description={clientView
            ? 'Добавь упражнения из базы — подходы, повторы и вес задаются тут же.'
            : 'Добавьте упражнения из базы — подходы, повторы и вес задаются тут же.'}
        />
      )}

      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {exercises.map((e, i) => (
          <Card key={`${e.exerciseId}-${i}`} style={{ padding: 12 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <TechniqueThumb mediaId={e.mediaId} exerciseId={e.exerciseId} size={40} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ overflowWrap: 'break-word', fontWeight: 600, fontSize: 14 }}>
                  {e.name}
                </div>
                <div style={{ fontSize: 12, color: 'var(--text-mute)' }}>
                  {e.sets} × {e.reps}{e.weightKg ? ` · ${String(e.weightKg).replace(".", ",")} кг` : ''}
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
        {!clientView && (
          <Button variant="surface" full disabled={saving} onClick={() => void save()}>
            {saving ? 'Сохраняю…' : 'Сохранить'}
          </Button>
        )}
        <Button
          full
          disabled={saving || exercises.length === 0}
          onClick={() => void startNow()}
        >
          Начать
        </Button>
      </div>

      <Sheet local open={pickFor != null} onClose={() => setPickFor(null)} title="Кого тренируем?">
        <ClientPickList
          onPick={(id) => { if (pickFor) void startWith(id, pickFor); }}
          empty={(
            <EmptyState
              icon="users"
              title="Пока нет клиентов"
              description="Шаблон сохранён. Добавьте клиента — и начнёте тренировку по нему."
              action={<Button onClick={() => show('invite')}><Icon name="plus" size={16} /> Добавить клиента</Button>}
            />
          )}
        />
      </Sheet>

      {/* дистанционная тренировка: клиент выполнит сам, со своим таймером */}
      {clientId && !clientView && (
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
  return <span style={{ fontSize: 12, color: 'var(--text-mute)' }}>{children}</span>;
}

function arrowStyle(disabled: boolean): React.CSSProperties {
  return {
    width: 30, height: 30, borderRadius: 8, border: '1px solid var(--line)',
    background: 'var(--surface-2)', color: 'var(--text-dim)', fontSize: 14,
    opacity: disabled ? 0.35 : 1, flexShrink: 0,
  };
}
