import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { pluralRu } from '@fit/domain';
import { api } from '../../api/index.js';
import type { WorkoutSummary } from '@fit/shared';
import { Sheet, Card, Button, LoadError, Skeleton } from '../../components/ui.js';
import { TechniqueThumb } from '../../components/TechniqueThumb.js';
import { useWorkoutComment } from '../../components/CoachFeed.js';
import { useOverlay } from '../../store/ui.js';
import { Icon } from '../../components/Icon.js';
import { GymSheet } from '../../components/GymSheet.js';
import { WorkoutPrint } from '../../components/WorkoutPrint.js';
import { useApp } from '../../store/app.js';
import { useWorkout } from '../../store/workout.js';
import { errorText } from '../../lib/errors.js';
import { haptics } from '../../platform/telegram.js';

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

  const { data: full, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['workout', workout?.id],
    queryFn: () => api.getWorkout(workout!.id),
    enabled: workout != null,
    retry: 1,
  });
  // строка ленты — из того же кэша: после «Отправить» слова тренера видны здесь сразу
  const { data: feed } = useQuery({ queryKey: ['coach-feed'], queryFn: () => api.getCoachFeed(), enabled: feedId != null });
  const item = feedId ? feed?.find((x) => x.id === feedId) ?? null : null;
  const comment = useWorkoutComment();
  // зал тренировки: поправить, если она была в другом (веса тренажёров — не те)
  const ownerId = clientId ?? item?.clientId ?? full?.clientId ?? null;
  const [gymsOpen, setGymsOpen] = useState(false);
  const qc = useQueryClient();
  const confirm = useApp((s) => s.confirm);
  const toast = useApp((s) => s.toast);
  const [deleting, setDeleting] = useState(false);
  // очную тренировку удаляет тренер: клиенту кнопка «Удалить» вела в «Нет доступа» (журнал 08.11.2026)
  const isClient = useApp((s) => s.session?.role === 'client');
  const canDelete = !(isClient && full?.mode === 'inperson');

  /** правка — в экране тренировки; пока идёт другая, её бы заменило (а потом стёрло) */
  function startEdit() {
    if (!workout || !clientId) return;
    const active = useWorkout.getState().workout;
    if (active && active.id !== workout.id) { toast('Сначала завершите текущую тренировку'); return; }
    close();
    nav(`/clients/${clientId}/workout?edit=${workout.id}`);
  }

  /** повторить эту тренировку сегодня в 1 тап — с теми же упражнениями и весами */
  function startRepeat() {
    if (!workout || !clientId) return;
    const active = useWorkout.getState().workout;
    if (active) { toast('Сначала завершите текущую тренировку'); return; }
    haptics.medium();
    close();
    nav(`/clients/${clientId}/workout?repeat=${workout.id}`);
  }

  /** удалить прошлую тренировку (владелец 09.10.2026); рекорды и прогресс пересчитаются сами */
  async function remove() {
    if (!workout || !clientId) return;
    const ok = await confirm({
      title: 'Удалить тренировку?',
      message: 'Подходы пропадут из истории, рекордов и прогресса. Если за неё списали занятие из пакета — оно вернётся. Отмеченное вручную снимается в пакете кнопкой «Снять».',
      confirmLabel: 'Удалить',
      danger: true,
    });
    if (!ok) return;
    setDeleting(true);
    try {
      const r = await api.deleteWorkout(workout.id);
      haptics.success();
      toast(r.packageReturned ? 'Тренировка удалена, занятие вернулось в пакет' : 'Тренировка удалена');
      close();
      void qc.invalidateQueries();
    } catch (e) {
      toast(errorText(e, 'Не получилось удалить'));
    } finally {
      setDeleting(false);
    }
  }
  const { data: gyms } = useQuery({ queryKey: ['gyms', ownerId], queryFn: () => api.getGyms(ownerId!), enabled: !!ownerId, staleTime: 60_000 });
  const gymName = full?.gymId ? gyms?.gyms.find((g) => g.id === full.gymId)?.name ?? null : null;

  if (!workout) {
    return (
      <Sheet open onClose={close} title="Разбор тренировки">
        <div style={{ fontSize: 14, color: 'var(--text-mute)' }}>Тренировка не выбрана.</div>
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
      {/* тот же отпечаток, что в «Итоге»: открыл прошлую — узнал её по форме */}
      <WorkoutPrint print={workout.print} height={64} style={{ marginBottom: 14 }} />

      {isLoading && (
        <div style={{ display: 'grid', gap: 10 }} aria-busy="true"><Skeleton height={64} radius={16} /><Skeleton height={64} radius={16} /><Skeleton height={64} radius={16} /></div>
      )}
      {isError && (
        <LoadError compact error={error} what="подходы" onRetry={() => void refetch()} />
      )}

      {ownerId && full && (
        <button type="button" className="gym-chip" onClick={() => setGymsOpen(true)} style={{ marginBottom: 10, background: gymName && gyms?.gyms.find((g) => g.name === gymName)?.home ? 'var(--surface-2)' : undefined, color: gymName && gyms?.gyms.find((g) => g.name === gymName)?.home ? 'var(--text-dim)' : undefined }}>
          <Icon name="pin" size={14} />
          {gymName ? `Зал: ${gymName} · сменить` : 'Была в другом зале?'}
        </button>
      )}
      {ownerId && <GymSheet clientId={ownerId} workoutId={workout.id} open={gymsOpen} onClose={() => setGymsOpen(false)} />}

      {/* комментарий к тренировке — первым: «новый зал», «болела голова» объясняет цифры ниже */}
      {full?.note && (
        <div style={{ display: 'flex', gap: 8, marginBottom: 10, padding: '10px 12px', borderRadius: 12, background: 'var(--surface-2)', fontSize: 'var(--t-sm)', lineHeight: 1.45, overflowWrap: 'anywhere' }}>
          <Icon name="chat" size={16} style={{ flexShrink: 0, marginTop: 2 }} />
          <span>«{full.note}»</span>
        </div>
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
          // комментарии к упражнению и подходам — тренер видит, что писал клиент в зале
          const notes = [ex.note, ...ex.sets.map((s, i) => (s.note ? `подход ${i + 1}: ${s.note}` : null))].filter(Boolean) as string[];
          return (
            <Card key={ex.id} style={{ padding: 12 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                <TechniqueThumb mediaId={ex.mediaId} exerciseId={ex.exerciseId} size={42} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 600, fontSize: 14, overflowWrap: 'anywhere' }}>{ex.name}</div>
                  <div className="mono" style={{ fontSize: 13, color: 'var(--text-mute)' }}>
                    {doneSets.length}{'\u00a0×\u00a0'}{repsLabel}
                  </div>
                </div>
                <span className="mono" style={{ fontWeight: 600, fontSize: 14, color: 'var(--text-dim)' }}>{weightLabel}</span>
              </div>
              {notes.map((n) => (
                <div key={n} style={{ display: 'flex', gap: 6, marginTop: 8, fontSize: 14, color: 'var(--text-dim)', lineHeight: 1.4, overflowWrap: 'anywhere' }}>
                  <Icon name="chat" size={14} style={{ flexShrink: 0, marginTop: 2 }} />
                  <span>{n}</span>
                </div>
              ))}
            </Card>
          );
        })}
        {!isLoading && full && full.exercises.length === 0 && (
          <div style={{ fontSize: 14, color: 'var(--text-mute)', textAlign: 'center', padding: 12 }}>
            В этой тренировке нет записанных упражнений.
          </div>
        )}
      </div>

      {item ? (
        <>
          {/* из ленты: пара слов о тренировке — главное, что тренер делает, посмотрев подходы */}
          {item.comment && (
            <div style={{ marginTop: 14, padding: '10px 12px', borderRadius: 12, background: 'var(--surface-2)' }}>
              <div style={{ fontSize: 'var(--t-xs)', fontWeight: 600, color: 'var(--text-mute)' }}>Вы написали</div>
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
          <Button full variant="volt" style={{ marginTop: 14 }} onClick={startRepeat} disabled={deleting}>
            <Icon name="play" size={15} />
            Повторить тренировку
          </Button>
          {/* править и удалить — рядом: правка — шире (её делают чаще), удаление — тоном «устал» */}
          <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
            <Button full variant="surface" onClick={startEdit} disabled={deleting} style={{ minWidth: 0 }}>
              <Icon name="edit" size={15} />
              Редактировать
            </Button>
            {canDelete && (
              <Button variant="surface" onClick={() => void remove()} disabled={deleting} aria-label="Удалить тренировку" style={{ flexShrink: 0, padding: '0 16px', color: 'var(--fatigued)' }}>
                <Icon name="trash" size={15} />
                Удалить
              </Button>
            )}
          </div>
          <div style={{ fontSize: 13, color: 'var(--text-mute)', marginTop: 10, textAlign: 'center' }}>
            {canDelete
              ? 'Поправить веса и повторы, добавить или убрать упражнения — или удалить, если записалась лишняя.'
              : 'Поправить веса и повторы можно. Это тренировка с тренером — удалить её может только он.'}
          </div>
        </>
      )}
    </Sheet>
  );
}
