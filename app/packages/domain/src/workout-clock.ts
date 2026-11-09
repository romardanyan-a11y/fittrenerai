/**
 * Часы тренировки (владелец 12.10.2026: «забыл завершить — в следующий раз там куча часов»).
 * 30 минут без действий — тренировка на паузе: секундомер стоит на времени последнего
 * действия, этим временем её и завершают. Вернулся и продолжил — простой не в счёт.
 */
export const WORKOUT_IDLE_MS = 30 * 60_000;

export interface WorkoutClockState {
  startedAtMs: number | null;
  /** последнее действие; null — черновик старой версии, паузы нет */
  lastActiveAtMs: number | null;
  elapsedSec: number;
}

/** Идёт или стоит, когда «кончилась» и сколько шла без простоя. */
export function workoutClock(st: WorkoutClockState, now: number): { paused: boolean; endMs: number; activeSec: number } {
  if (!st.startedAtMs) return { paused: false, endMs: now, activeSec: st.elapsedSec };
  const paused = st.lastActiveAtMs != null && now - st.lastActiveAtMs > WORKOUT_IDLE_MS;
  const endMs = paused ? Math.max(st.startedAtMs, st.lastActiveAtMs!) : now;
  return { paused, endMs, activeSec: Math.max(0, Math.round((endMs - st.startedAtMs) / 1000)) };
}

/** Действие после паузы: начало сдвигается на простой — секундомер идёт с того же места. */
export function resumeAfterIdle(st: WorkoutClockState, now: number): { startedAtMs: number | null; lastActiveAtMs: number } {
  const gap = st.lastActiveAtMs != null ? now - st.lastActiveAtMs : 0;
  return { lastActiveAtMs: now, startedAtMs: st.startedAtMs && gap > WORKOUT_IDLE_MS ? st.startedAtMs + gap : st.startedAtMs };
}

/**
 * Тренировку продолжают на другом устройстве (сервер ответил resumed): секундомер — от её старта на
 * сервере, простой — от последнего действия там. Иначе он пошёл бы с нуля, и завершение отсюда
 * отправило бы длительность по этим часам — сервер обрезал бы тренировку. Часы телефона могут
 * спешить или отставать: в будущее не уходим.
 */
export function resumedClock(w: { startedAt: string | null; lastActiveAt?: string | null }, now: number): { startedAtMs: number; lastActiveAtMs: number } | undefined {
  const started = w.startedAt ? Date.parse(w.startedAt) : NaN;
  if (!Number.isFinite(started)) return undefined;
  const startedAtMs = Math.min(now, started);
  const last = w.lastActiveAt ? Date.parse(w.lastActiveAt) : NaN;
  return { startedAtMs, lastActiveAtMs: Math.min(now, Number.isFinite(last) ? Math.max(startedAtMs, last) : startedAtMs) };
}
