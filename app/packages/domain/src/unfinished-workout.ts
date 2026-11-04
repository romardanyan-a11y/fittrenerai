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

/**
 * Занятие из пакета при завершении. Автосохранение — решение сервера, а не человека, занятие же
 * оплачено (владелец 04.11.2026): не списываем, а спрашиваем тренера. Ответ «Сохранить» в боте —
 * действие человека, это обычное завершение. «Добить» — продолжение той же тренировки, одна
 * разминка — не занятие: там и спрашивать не о чем.
 */
export type SessionOnComplete = 'burn' | 'ask_coach' | 'none';

export function sessionOnComplete(a: { carryover: boolean; workDone: boolean; autoSaved: boolean }): SessionOnComplete {
  if (a.carryover || !a.workDone) return 'none';
  return a.autoSaved ? 'ask_coach' : 'burn';
}

/**
 * Пара к sessionOnComplete: что вернуть, когда тренировку удаляют. Пакет сюда приходит только тот, что
 * записан на самой тренировке (Workout.packageId), — иначе пакет вырос бы на ровном месте. Нет записи —
 * ничего не списывали, возвращать нечего. У абонемента на срок откатывается посещение, у пакета — занятие.
 */
export type SessionOnDelete = 'session' | 'visit' | 'none';

export function sessionOnDelete(pkg: { endsAt: Date | null } | null): SessionOnDelete {
  if (!pkg) return 'none';
  return pkg.endsAt ? 'visit' : 'session';
}
