/**
 * Отчёты об ошибках с телефона на сервер (а оттуда — в Telegram владельцу).
 *
 * У пользователя нет консоли разработчика, а воспроизвести его iPhone и его сеть
 * нельзя. Без отчётов сбой, который валит приложение у части людей, не виден
 * вовсе. До запуска React ошибки ловит инлайновый скрипт в index.html (он работает,
 * даже если бандл не разобрался), после запуска — этот модуль.
 *
 * Только в боевом режиме (в демо некому слать), не больше 5 отчётов за запуск,
 * одинаковые — один раз. Сеть и отмены запросов — не ошибки кода, их не шлём.
 */
const LIVE = (import.meta.env.VITE_API_MODE as string) === 'live';
const BASE = import.meta.env.DEV ? ((import.meta.env.VITE_API_URL as string) || 'http://localhost:8787') : '/api';
const NOISE = /ResizeObserver loop|^Script error\.?$|^Load failed$|^Failed to fetch$|NetworkError|AbortError|aborted|TimeoutError|timed out/i;

const sent = new Set<string>();
let count = 0;

type Kind = 'error' | 'rejection' | 'react';

export function reportError(kind: Kind, err: unknown, extraStack?: string | null): void {
  if (!LIVE || count >= 5) return;
  // до монтирования ошибки ловит index.html — не дублируем
  if (typeof document !== 'undefined' && document.getElementById('boot')) return;
  const e = err instanceof Error ? err : null;
  const message = (e?.message ?? (typeof err === 'string' ? err : safeString(err))).slice(0, 1000);
  if (!message || NOISE.test(message)) return;
  const key = `${kind}:${message}`;
  if (sent.has(key)) return;
  sent.add(key);
  count += 1;
  const stack = [e?.stack, extraStack].filter(Boolean).join('\n--\n').slice(0, 6000) || undefined;
  try {
    void fetch(`${BASE}/client-errors`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ kind, message, stack, url: location.pathname, build: typeof __BUILD__ === 'string' ? __BUILD__ : undefined }),
      keepalive: true,
    }).catch(() => undefined);
  } catch { /* отчёт об ошибке не должен сам стать ошибкой */ }
}

function safeString(v: unknown): string {
  try {
    return typeof v === 'object' ? JSON.stringify(v) : String(v);
  } catch {
    return String(v);
  }
}

export function installErrorReporting(): void {
  if (!LIVE) return;
  try {
    window.addEventListener('error', (e) => {
      // сбой загрузки картинки/скрипта приходит без error — это сеть, не код
      if (!e.error && !e.message) return;
      reportError('error', e.error ?? e.message);
    });
    window.addEventListener('unhandledrejection', (e) => reportError('rejection', e.reason));
  } catch { /* webview без addEventListener на window — нечего ставить */ }
}
