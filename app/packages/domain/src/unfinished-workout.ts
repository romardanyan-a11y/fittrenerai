/**
 * Тренировка начата и не завершена (разбор логов 03.11.2026: человек полтора часа занимался,
 * не удержал кнопку завершения и закрыл приложение — тренировка не сохранилась). Что с ней
 * делать, решает простой: через 3 часа без действий бот спрашивает один раз, через сутки сохраняем
 * сами. Сохраняем только то, что отмечено на сервере: без отметок сохранять нечего — они могут
 * лежать на телефоне старой версии, туда и зовём.
 */
export const UNFINISHED_NOTICE_AFTER_MS = 3 * 3_600_000;
export const UNFINISHED_SAVE_AFTER_MS = 24 * 3_600_000;
/** Старше — не трогаем: человек давно забыл, сообщение только удивит. */
export const UNFINISHED_WINDOW_MS = 14 * 24 * 3_600_000;

export type UnfinishedAction = 'none' | 'ask' | 'save';

export function unfinishedAction(a: {
  startedAtMs: number;
  /** последнее действие; нет данных — время старта */
  lastActiveAtMs: number | null;
  doneSets: number;
  noticed: boolean;
  nowMs: number;
}): UnfinishedAction {
  if (a.nowMs - a.startedAtMs > UNFINISHED_WINDOW_MS) return 'none';
  const idle = a.nowMs - (a.lastActiveAtMs ?? a.startedAtMs);
  if (a.doneSets > 0 && idle >= UNFINISHED_SAVE_AFTER_MS) return 'save';
  if (!a.noticed && idle >= UNFINISHED_NOTICE_AFTER_MS) return 'ask';
  return 'none';
}
