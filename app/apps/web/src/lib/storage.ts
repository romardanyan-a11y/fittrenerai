/**
 * Безопасный доступ к localStorage.
 *
 * Обращение к localStorage — не «просто чтение»: в webview, где запрещены данные
 * сайтов (или в приватном режиме), сам доступ к свойству бросает SecurityError.
 * Это было вызвано на верхнем уровне модуля store/app.ts, то есть падение убивало
 * приложение целиком ещё до монтирования React — экран оставался на заставке,
 * и обработчик ошибок помочь не мог, потому что до него дело не доходило.
 *
 * Здесь всё завёрнуто в try/catch, а если хранилище недоступно — работаем с
 * объектом в памяти. Настройки не переживут перезапуск, но приложение запустится:
 * потерять выбранную тему несравнимо лучше, чем не открыться вовсе.
 */

const memory = new Map<string, string>();

/**
 * «Уже видел» интерфейса — ещё и на сервере (19.10.2026): webview Telegram теряет память
 * телефона, а после переезда на setlyfit.ru она началась с нуля — экскурсия шла на каждом
 * заходе. Здесь — какие ключи синхронизировать; отправляет и загружает lib/flags.ts.
 */
const SYNCED = /^fit\.(tour|whatsNew|ach\.seen|streak\.celebrated|monthRecap|weekReview|firstSteps|homeScreenHint|installHint|botMove|measure\.later|usualslot\.no|checkin\.skip)/;
let syncer: ((key: string, value: string | null) => void) | null = null;
export function onSyncedChange(fn: (key: string, value: string | null) => void) { syncer = fn; }
export function isSynced(key: string) { return SYNCED.test(key); }
/** Отметки, что уже лежат на телефоне, — один раз отправить на сервер (появились до синхронизации). */
export function syncedLocalEntries(): Record<string, string> {
  const out: Record<string, string> = {};
  try {
    const st = ls();
    for (let i = 0; st && i < st.length; i++) {
      const k = st.key(i);
      if (k && isSynced(k)) { const v = st.getItem(k); if (v != null) out[k] = v; }
    }
  } catch { /* недоступно */ }
  for (const [k, v] of memory) if (isSynced(k)) out[k] = v;
  return out;
}
/** С сервера: только то, чего на телефоне ещё нет (свежая отметка телефона важнее). */
export function hydrateSynced(flags: Record<string, string>) {
  for (const [k, v] of Object.entries(flags)) {
    if (!isSynced(k) || storageGet(k) != null) continue;
    memory.set(k, v);
    try { ls()?.setItem(k, v); } catch { /* в памяти уже есть */ }
  }
}

/** Хранилище может бросить не только при вызове метода, но и при обращении к самому свойству. */
function ls(): Storage | null {
  try {
    return window.localStorage ?? null;
  } catch {
    return null;
  }
}

export function storageGet(key: string): string | null {
  try {
    const v = ls()?.getItem(key);
    if (v != null) return v;
  } catch {
    /* хранилище есть, но читать не даёт */
  }
  return memory.get(key) ?? null;
}

export function storageSet(key: string, value: string): void {
  if (syncer && isSynced(key) && storageGet(key) !== value) syncer(key, value);
  memory.set(key, value);
  try {
    ls()?.setItem(key, value);
  } catch {
    /* например, переполнена квота — в памяти значение уже лежит */
  }
}

export function storageRemove(key: string): void {
  if (syncer && isSynced(key) && storageGet(key) != null) syncer(key, null);
  memory.delete(key);
  try {
    ls()?.removeItem(key);
  } catch {
    /* недоступно — в памяти уже удалено */
  }
}
