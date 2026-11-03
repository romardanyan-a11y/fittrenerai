import { dehydrate, hydrate, type QueryClient } from '@tanstack/react-query';
import { storageGet, storageSet } from './storage.js';

/**
 * Последние данные экранов — на устройстве. Каждый запрос к серверу идёт секунду-две
 * (сервер и база далеко друг от друга, бесплатный хостинг), и экраны открывались
 * пустыми, а потом заполнялись кусками: «что-то пропадает, что-то появляется».
 * Теперь при открытии сразу видно то, что было в прошлый раз, а свежее тихо
 * подтягивается поверх (данные «несвежие» — react-query сам перезапросит).
 *
 * Хранится одним куском на человека и режим (тренер / «глазами клиента»): чужое не
 * показываем. Каталог упражнений и прочее большое и редкое — не храним.
 */
const KEY = 'fit.cache.v1';
const MAX_AGE_MS = 3 * 86_400_000;
const MAX_CHARS = 1_500_000;
const SKIP = new Set(['exercises', 'exercise-search', 'exercise', 'exercise-history', 'articles', 'photos', 'workout-alts']);

export function cacheOwner(userId: string, tenantId: string, viewRole: string): string {
  return `${userId}|${tenantId}|${viewRole}`;
}

/** До первого экрана: подставить сохранённое, если оно этого же человека и не старое. */
export function restoreQueryCache(qc: QueryClient, owner: string): void {
  try {
    const raw = storageGet(KEY);
    if (!raw) return;
    const saved = JSON.parse(raw) as { owner?: string; at?: number; state?: unknown };
    if (saved.owner !== owner || !saved.at || Date.now() - saved.at > MAX_AGE_MS || !saved.state) return;
    hydrate(qc, saved.state as Parameters<typeof hydrate>[1]);
    // пустая карточка могла сохраниться от старого сбоя сети: спросим сервер, а не откроем демо-карточку
    if (qc.getQueryData(['me-client']) === null) qc.removeQueries({ queryKey: ['me-client'] });
  } catch {
    /* повреждённый кэш — просто грузим с сервера */
  }
}

let stop: (() => void) | null = null;

/** Сохранять свежие ответы (не чаще раза в полторы секунды). */
export function persistQueryCache(qc: QueryClient, owner: string): () => void {
  stop?.();
  let timer: number | null = null;
  const save = () => {
    timer = null;
    try {
      const state = dehydrate(qc, {
        shouldDehydrateQuery: (q) => q.state.status === 'success' && !SKIP.has(String(q.queryKey[0])),
      });
      const json = JSON.stringify({ owner, at: Date.now(), state });
      if (json.length <= MAX_CHARS) storageSet(KEY, json);
    } catch {
      /* места нет или данные не сериализуются — живём без кэша */
    }
  };
  const unsub = qc.getQueryCache().subscribe((e) => {
    if (e.type !== 'updated' || e.action.type !== 'success') return;
    if (timer == null) timer = window.setTimeout(save, 1500);
  });
  stop = () => {
    unsub();
    if (timer != null) window.clearTimeout(timer);
  };
  return stop;
}
