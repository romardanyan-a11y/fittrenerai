import { bookProgram, type BookProgram } from '@fit/shared/data';
import { startParam } from '../platform/telegram.js';
import { storageGet, storageSet, storageRemove } from './storage.js';

/**
 * Ссылка «Открыть в Setly» у программы в книге «РОСТ»: t.me/<бот>?startapp=rost_b1
 * (на сайте — ?book=rost_b1). Ключ запоминаем до конца анкеты: новому человеку сначала
 * роль и анкета, и только потом — программа из книги одним шагом (FirstProgramScreen).
 */
const KEY = 'setly.bookProgram';

/** Прочитать ключ из ссылки один раз при старте и запомнить. */
export function captureBookLink(): void {
  let raw: string | null = startParam();
  if (!raw?.startsWith('rost_')) {
    try { raw = new URLSearchParams(window.location.search).get('book'); } catch { raw = null; }
  }
  if (raw && bookProgram(raw)) storageSet(KEY, raw);
}

/** Программа из книги, по ссылке на которую пришёл человек (ещё не поставлена). */
export function pendingBookProgram(): BookProgram | null {
  return bookProgram(storageGet(KEY));
}

export function clearBookLink(): void {
  storageRemove(KEY);
}
