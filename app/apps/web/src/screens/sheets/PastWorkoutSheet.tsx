import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { api } from '../../api/index.js';
import type { WorkoutSummary } from '@fit/shared';
import { Sheet, Card, Pill, Button } from '../../components/ui.js';
import { TechniqueThumb } from '../../components/TechniqueThumb.js';
import { useOverlay } from '../../store/ui.js';
import { Icon } from '../../components/Icon.js';

/** A6 — Разбор прошлой тренировки: реальные упражнения и подходы этой сессии. */
export function PastWorkoutSheet() {
  const { ctx, close } = useOverlay();
  const nav = useNavigate();
  const workout = (ctx.workout ?? null) as WorkoutSummary | null;
  const clientId = (ctx.clientId ?? null) as string | null;

  const { data: full, isLoading } = useQuery({
    queryKey: ['workout', workout?.id],
    queryFn: () => api.getWorkout(workout!.id),
    enabled: workout != null,
  });

  if (!workout) {
    return (
      <Sheet open onClose={close} title="Разбор тренировки">
        <div style={{ fontSize: 13, color: 'var(--text-mute)' }}>Тренировка не выбрана.</div>
      </Sheet>
    );
  }

  return (
    <Sheet open onClose={close} title={workout.title}>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: -4, marginBottom: 14 }}>
        <Pill>{workout.setsCount} подходов</Pill>
        <Pill bg="var(--volt-soft)" color="var(--volt-text)">{workout.tonnage} т</Pill>
        <Pill>{workout.daysAgo} дн назад</Pill>
      </div>

      {isLoading && (
        <div style={{ fontSize: 13, color: 'var(--text-mute)', textAlign: 'center', padding: 20 }}>Загрузка…</div>
      )}

      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {full?.exercises.map((ex) => {
          const doneSets = ex.sets.filter((s) => s.done);
          const weights = doneSets.map((s) => s.weight).filter((w) => w > 0);
          const weightLabel = weights.length
            ? (new Set(weights).size === 1 ? `${weights[0]} кг` : `${Math.min(...weights)}–${Math.max(...weights)} кг`)
            : '—';
          const repsLabel = doneSets.length ? doneSets.map((s) => s.reps).join('/') : '—';
          return (
            <Card key={ex.id} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: 12 }}>
              <TechniqueThumb mediaId={ex.mediaId} size={42} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 700, fontSize: 14 }}>{ex.name}</div>
                <div className="mono" style={{ fontSize: 12, color: 'var(--text-mute)' }}>
                  {doneSets.length}×{repsLabel}
                </div>
              </div>
              <span className="mono" style={{ fontWeight: 700, fontSize: 14, color: 'var(--text-dim)' }}>{weightLabel}</span>
            </Card>
          );
        })}
        {!isLoading && full && full.exercises.length === 0 && (
          <div style={{ fontSize: 13, color: 'var(--text-mute)', textAlign: 'center', padding: 12 }}>
            В этой тренировке нет записанных упражнений.
          </div>
        )}
      </div>

      {clientId && (
        <Button
          full
          variant="surface"
          style={{ marginTop: 14 }}
          onClick={() => { close(); nav(`/clients/${clientId}/workout?edit=${workout.id}`); }}
        >
          <Icon name="edit" size={15} />
          Редактировать тренировку
        </Button>
      )}
      <div style={{ fontSize: 11, color: 'var(--text-mute)', marginTop: 10, textAlign: 'center' }}>
        Можно поправить веса/повторы, если что-то записалось неверно.
      </div>
    </Sheet>
  );
}
