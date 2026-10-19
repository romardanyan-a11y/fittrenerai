import { create } from 'zustand';
import { api } from '../api/index.js';
import { hydrateSynced, onSyncedChange, syncedLocalEntries } from './storage.js';

/**
 * «Уже видел» на сервере (lib/storage.ts → SYNCED): при входе подтягиваем, при изменении —
 * отправляем пачкой. Экскурсия ждёт ready, чтобы не стартовать раньше, чем пришли отметки.
 */
export const useFlags = create<{ ready: boolean }>(() => ({ ready: false }));

const pending: Record<string, string | null> = {};
let timer: ReturnType<typeof setTimeout> | null = null;

function flush() {
  timer = null;
  const set = { ...pending };
  for (const k of Object.keys(pending)) delete pending[k];
  if (Object.keys(set).length) void Promise.resolve(api.setFlags(set)).catch(() => undefined);
}

let started = false;
export async function loadFlags() {
  if (!started) {
    started = true;
    onSyncedChange((key, value) => {
      pending[key] = value;
      if (!timer) timer = setTimeout(flush, 1200);
    });
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && timer) { clearTimeout(timer); flush(); } });
    }
  }
  try {
    // не ждём сервер дольше 3 секунд: экскурсия лучше покажется лишний раз, чем зависнет
    const r = await Promise.race([api.getFlags(), new Promise<null>((res) => setTimeout(() => res(null), 3000))]);
    if (r) {
      // что телефон знает, а сервер ещё нет, — отправить (отметки появились до синхронизации)
      const missing = Object.fromEntries(Object.entries(syncedLocalEntries()).filter(([k]) => !(k in r.flags)));
      hydrateSynced(r.flags);
      if (Object.keys(missing).length) void Promise.resolve(api.setFlags(missing)).catch(() => undefined);
    }
  } catch { /* без сети — живём памятью телефона */ }
  useFlags.setState({ ready: true });
}
