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
 * Идёт ли тренировка «по-настоящему»: простой меньше 3 часов (тогда же бот спросит «Сохранить?»).
 * Решает простой, а не возраст: старт пять дней назад с отметкой час назад — идёт. Брошенная
 * давно новой не мешает: очную тренировку тренера бот не спасает, и она заперла бы клиента навсегда.
 */
export function liveRunning(a: { startedAtMs: number; lastActiveAtMs: number | null; nowMs: number }): boolean {
  return a.nowMs - Math.max(a.startedAtMs, a.lastActiveAtMs ?? 0) < UNFINISHED_NOTICE_AFTER_MS;
}

/**
 * Старт тренировки, когда у клиента может уже идти другая (два устройства, вторая вкладка, тренер
 * и клиент сразу). Одна идущая на клиента, а не на тренера: у тренера их бывает несколько.
 * - назначить (assign) и пересохранить потерянную (resave, есть startedAt) — всегда создаём:
 *   первое в расписание, второе спасает подходы, которым на сервере больше некуда лечь;
 * - идёт живая и просят продолжить (resume) — отдаём её;
 * - идёт живая, а продолжить не просили — отказ: ИИ-генератор, конструктор и группа кладут в ответ
 *   свои упражнения, а группа ещё и завершает — идущая с отметками потерялась бы.
 */
export type StartDecision = 'create' | 'resume' | 'busy';

export function startDecision(a: {
  assign: boolean;
  resave: boolean;
  resume: boolean;
  running: { startedAtMs: number; lastActiveAtMs: number | null } | null;
  nowMs: number;
}): StartDecision {
  if (a.assign || a.resave || !a.running) return 'create';
  if (!liveRunning({ ...a.running, nowMs: a.nowMs })) return 'create';
  return a.resume ? 'resume' : 'busy';
}

/**
 * Телефон прислал отметки в тренировку, которую уже закрыли. Без сети фоновая отправка не доходит,
 * и через сутки сервер сохраняет то, что успело дойти; отметки новее лежат только на телефоне.
 * Принимаем их, если тренировку закрыл сервер (автосохранение или «Сохранить» в боте по старому
 * срезу), а у телефона действия новее. Отменил, вернул в расписание или уже правил в истории —
 * телефон её не переписывает. Занятие при этом второй раз не трогаем.
 *
 * Закрыл человек с другого устройства (тренер нажал «Завершить», пока отметки с телефона клиента
 * ещё не дошли) — тоже принимаем, но только отправку, которая называет свои строки (ownChanges,
 * domain/sync-delta.ts): она меняет лишь то, что тронул сам телефон, и чужого не снимает. Старый
 * снимок целиком — нет: он затёр бы то, с чем тренировку закрыли. Окно — сутки после закрытия.
 */
export const LATE_MERGE_WINDOW_MS = 24 * 3_600_000;

export type LateSyncAction = 'merge' | 'closed';

export function lateSyncAction(a: {
  status: string;
  autoSaved: boolean;
  /** бот спрашивал «Сохранить?» — значит, закрыть её мог ответ в боте */
  noticed: boolean;
  completedAtMs: number | null;
  localLastActiveAtMs: number | null;
  /** после закрытия подходы уже меняли (история, другое устройство) или при закрытии несделанное уехало в «Добить» */
  editedAfterClose: boolean;
  /** отправка называет строки, которые телефон изменил сам, и они есть (touched не пуст) */
  ownChanges: boolean;
  nowMs: number;
}): LateSyncAction {
  if (a.status !== 'completed' || a.editedAfterClose || a.completedAtMs == null) return 'closed';
  if ((a.autoSaved || a.noticed) && a.localLastActiveAtMs != null && a.localLastActiveAtMs > a.completedAtMs) return 'merge';
  if (a.ownChanges && a.nowMs - a.completedAtMs <= LATE_MERGE_WINDOW_MS) return 'merge';
  return 'closed';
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
