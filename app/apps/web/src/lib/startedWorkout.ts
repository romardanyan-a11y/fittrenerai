import type { StartedWorkout } from '../api/types.js';
import { useWorkout, resumedClock } from '../store/workout.js';
import { useApp } from '../store/app.js';
import { adoptServerWorkout } from './workoutSync.js';

/**
 * Ответ старта тренировки — в стор. Сервер держит одну идущую тренировку на клиента: начата на
 * другом устройстве (телефон, вторая вкладка, клиент ведёт сам, а «Начать» нажал тренер) — он
 * отдаёт её с resumed, а не заводит вторую пустую рядом.
 * - та же тренировка уже в сторе — не трогаем: серверный снимок отстаёт на фоновую отправку (6 с)
 *   и стёр бы свежие отметки;
 * - resumed — секундомер от настоящего старта и одна строка, что это та, что уже идёт;
 * - снимок с сервера само устройство ещё не меняло: обратно его не отправляем (adoptServerWorkout),
 *   иначе через 6 с он откатил бы отметки, дошедшие с первого устройства за это время.
 * Возвращает true, если это продолжение идущей.
 */
export function takeStartedWorkout(w: StartedWorkout): boolean {
  const clock = w.resumed ? resumedClock(w) : null;
  // только что начатая — свой же старт секунду назад (двойной тап, двойной эффект в разработке):
  // не объявляем и продолжением не считаем, выбор «Мало времени» в превью к ней относится
  const own = !w.resumed || (!!clock && Date.now() - clock.startedAtMs < 15_000);
  if (useWorkout.getState().workout?.id === w.id) return !own;
  useWorkout.getState().setWorkout(w, clock ?? undefined);
  adoptServerWorkout(w.id);
  if (own) return false;
  const name = w.title ? `«${w.title}»` : 'тренировка';
  useApp.getState().toast(useApp.getState().viewRole === 'client'
    ? `Уже идёт ${name} — продолжаем её`
    : `У клиента уже идёт ${name} — открыли её`);
  return true;
}

/**
 * Старт с готовыми упражнениями (ИИ-генератор, конструктор, группа) сервер не даёт, пока у клиента
 * идёт другая тренировка: свои упражнения легли бы поверх её отметок. Куда вести вместо этого —
 * в идущую (экран тренировки продолжит её через resume), если стор не занят тренировкой другого клиента.
 */
export function isWorkoutBusy(e: unknown): boolean {
  return e instanceof Error && e.message === 'WORKOUT_IN_PROGRESS';
}

export function runningRoute(clientId: string): string | null {
  const active = useWorkout.getState().workout;
  return !active || active.clientId === clientId ? `/clients/${clientId}/workout` : null;
}
