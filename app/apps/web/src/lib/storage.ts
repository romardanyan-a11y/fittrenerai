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
  memory.set(key, value);
  try {
    ls()?.setItem(key, value);
  } catch {
    /* например, переполнена квота — в памяти значение уже лежит */
  }
}

export function storageRemove(key: string): void {
  memory.delete(key);
  try {
    ls()?.removeItem(key);
  } catch {
    /* недоступно — в памяти уже удалено */
  }
}
