import { useWorkout } from '../store/workout.js';
import { useApp } from '../store/app.js';

/**
 * Начать тренировку клиента из «Сегодня» или «Кого тренируем?».
 *
 * Идёт тренировка другого клиента — сначала спрашиваем: вести можно одну, и
 * экран тренировки показал бы чужую под адресом этого клиента (заметки,
 * карта нагрузки и разбор считались бы не по тому человеку).
 * Возвращает адрес, куда идти, или null — остаёмся на месте.
 */
export async function sessionRoute(clientId: string, sessionId?: string): Promise<string | null> {
  const active = useWorkout.getState().workout;
  if (active) {
    if (active.clientId === clientId) return `/clients/${clientId}/workout`;
    const open = await useApp.getState().confirm({
      title: 'Уже идёт тренировка',
      message: 'Одновременно можно вести одну. Откройте текущую и завершите её — потом начнёте следующую.',
      confirmLabel: 'Открыть текущую',
      cancelLabel: 'Отмена',
    });
    return open ? `/clients/${active.clientId}/workout` : null;
  }
  return `/clients/${clientId}/workout${sessionId ? `?session=${encodeURIComponent(sessionId)}` : ''}`;
}
