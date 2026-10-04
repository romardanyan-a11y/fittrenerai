import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { pluralRu } from '@fit/domain';
import { api } from '../../api/index.js';
import type { WorkoutSummary } from '@fit/shared';
import { Sheet, Card, Button } from '../../components/ui.js';
import { TechniqueThumb } from '../../components/TechniqueThumb.js';
import { useWorkoutComment } from '../../components/CoachFeed.js';
import { useOverlay } from '../../store/ui.js';
import { Icon } from '../../components/Icon.js';

const comma = (n: number) => String(n).replace('.', ',');

function daysAgoLabel(n: number): string {
  return n <= 0 ? 'сегодня' : n === 1 ? 'вчера' : `${pluralRu(n, 'день', 'дня', 'дней')} назад`;
}

/**
 * A6 — Разбор прошлой тренировки: реальные упражнения и подходы этой сессии.
 * Из ленты «Сделали тренировку» (ctx.feedId) — ещё пара слов тренера о тренировке и
 * карточка клиента: в строке ленты осталась одна кнопка «👏» («меньше кнопок», 04.10.2026).
 */
export function PastWorkoutSheet() {
  const { ctx, close } = useOverlay();
  const nav = useNavigate();
  const workout = (ctx.workout ?? null) as WorkoutSummary | null;
  const clientId = (ctx.clientId ?? null) as string | null;
  const feedId = (ctx.feedId ?? null) as string | null;

  const { data: full, isLoading, isError } = useQuery({
    queryKey: ['workout', workout?.id],
    queryFn: () => api.getWorkout(workout!.id),
    enabled: workout != null,
    retry: 1,
  });
  // строка ленты — из того же кэша: после «Отправить» слова тренера видны здесь сразу
  const { data: feed } = useQuery({ queryKey: ['coach-feed'], queryFn: () => api.getCoachFeed(), enabled: feedId != null });
  const item = feedId ? feed?.find((x) => x.id === feedId) ?? null : null;
  const comment = useWorkoutComment();

  if (!workout) {
    return (
      <Sheet open onClose={close} title="Разбор тренировки">
        <div style={{ fontSize: 13, color: 'var(--text-mute)' }}>Тренировка не выбрана.</div>
      </Sheet>
    );
  }

  return (
    <Sheet open onClose={close} title={workout.title}>
      {/* строкой, а не таблетками: таблетки читались кнопками; число — с запятой */}
      <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)', marginTop: -4, marginBottom: 14, lineHeight: 1.4 }}>
        {[
          item?.clientName,
          pluralRu(workout.setsCount, 'подход', 'подхода', 'подходов').replace(' ', '\u00a0'),
          workout.tonnage > 0 ? `${String(workout.tonnage).replace('.', ',')}\u00a0т` : null,
          daysAgoLabel(workout.daysAgo),
        ].filter(Boolean).join(' · ')}
      </div>

      {isLoading && (
        <div style={{ fontSize: 13, color: 'var(--text-mute)', textAlign: 'center', padding: 20 }}>Загрузка…</div>
      )}
      {isError && (
        <div style={{ fontSize: 13, color: 'var(--text-mute)', textAlign: 'center', padding: 12 }}>Не удалось загрузить подходы.</div>
      )}

      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {full?.exercises.map((ex) => {
          const doneSets = ex.sets.filter((s) => s.done);
          const weights = doneSets.map((s) => s.weight).filter((w) => w > 0);
          const weightLabel = weights.length
            ? (new Set(weights).size === 1 ? `${comma(weights[0]!)} кг` : `${comma(Math.min(...weights))}–${comma(Math.max(...weights))} кг`)
            : '—';
          // «3 × 10», если повторы ровные; иначе — по подходам: «3 × 10/9/8»
          const reps = doneSets.map((s) => s.reps);
          const repsLabel = !reps.length ? '—' : new Set(reps).size === 1 ? String(reps[0]) : reps.join('/');
          return (
            <Card key={ex.id} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: 12 }}>
              <TechniqueThumb mediaId={ex.mediaId} size={42} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 700, fontSize: 14 }}>{ex.name}</div>
                <div className="mono" style={{ fontSize: 12, color: 'var(--text-mute)' }}>
                  {doneSets.length}{'\u00a0×\u00a0'}{repsLabel}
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

      {item ? (
        <>
          {/* из ленты: пара слов о тренировке — главное, что тренер делает, посмотрев подходы */}
          {item.comment && (
            <div style={{ marginTop: 14, padding: '10px 12px', borderRadius: 12, background: 'var(--surface-2)' }}>
              <div style={{ fontSize: 'var(--t-xs)', fontWeight: 700, color: 'var(--text-mute)' }}>Вы написали</div>
              <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text)', marginTop: 3, lineHeight: 1.45, overflowWrap: 'anywhere' }}>«{item.comment}»</div>
            </div>
          )}
          <Button full variant={item.comment ? 'surface' : 'volt'} style={{ marginTop: 14 }} onClick={() => void comment(item)}>
            <Icon name="note" size={15} />
            {item.comment ? 'Написать ещё' : 'Написать о тренировке'}
          </Button>
          <Button full variant="surface" style={{ marginTop: 8 }} onClick={() => { close(); nav(`/clients/${item.clientId}`); }}>
            Карточка клиента
          </Button>
        </>
      ) : clientId && (
        <>
          <Button
            full
            variant="surface"
            style={{ marginTop: 14 }}
            onClick={() => { close(); nav(`/clients/${clientId}/workout?edit=${workout.id}`); }}
          >
            <Icon name="edit" size={15} />
            Редактировать тренировку
          </Button>
          <div style={{ fontSize: 11, color: 'var(--text-mute)', marginTop: 10, textAlign: 'center' }}>
            Можно поправить веса и повторы, если что-то записалось неверно.
          </div>
        </>
      )}
    </Sheet>
  );
}
