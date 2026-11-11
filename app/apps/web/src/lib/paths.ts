/**
 * Два пути до сервера (26.10.2026, владелец: «работает то с VPN, то без — от страны зависит, а
 * хочется, чтобы открывалось в любом виде»):
 *  - основной — setlyfit.ru, сервер в Москве: из России без VPN надёжнее всего;
 *  - запасной — зеркало на Cloudflare (воркер setly-mirror): берёт всё с основного по каналу
 *    «сервер — сервер». Выручает, когда сеть человека (VPN, страна) не пускает в Россию.
 * Оба отдают одно и то же приложение и API; данные входа Telegram (в адресе после #) переносятся.
 */
export const MAIN_ORIGIN = 'https://setlyfit.ru';
export const MIRROR_ORIGIN = 'https://setly-mirror.romardanyan.workers.dev';

/** Другой путь для текущего адреса; null — мы не на одном из двух (тестовый, свой компьютер). */
export function otherOrigin(): string | null {
  if (typeof location === 'undefined') return null;
  if (location.origin === MAIN_ORIGIN) return MIRROR_ORIGIN;
  if (location.origin === MIRROR_ORIGIN) return MAIN_ORIGIN;
  return null;
}

/** Каким путём открыто — для статистики: main | mirror | other. */
export function currentPath(): 'main' | 'mirror' | 'other' {
  if (typeof location === 'undefined') return 'other';
  return location.origin === MAIN_ORIGIN ? 'main' : location.origin === MIRROR_ORIGIN ? 'mirror' : 'other';
}

/** Перейти на другой путь с тем же экраном и данными входа Telegram. alt=1 — чтобы не скакать по кругу. */
export function switchPath(): boolean {
  const other = otherOrigin();
  if (!other) return false;
  const q = new URLSearchParams(location.search);
  q.set('alt', '1');
  // помним 6 часов: следующее открытие этим путём сразу уйдёт на другой (index.html, «Сам на другой путь»)
  try { localStorage.setItem('setly.path.failed', String(Date.now() + 6 * 3600_000)); } catch { /* без памяти — просто переходим */ }
  location.replace(`${other}${location.pathname}?${q.toString()}${location.hash}`);
  return true;
}

/** Отвечает ли другой путь: если этот молчит, а тот на связи, — дело в сети человека (VPN, страна). */
export async function otherPathAlive(ms = 4000): Promise<boolean> {
  const other = otherOrigin();
  if (!other || new URLSearchParams(location.search).has('alt')) return false;
  try {
    await fetch(`${other}/api/health`, { mode: 'no-cors', cache: 'no-store', signal: AbortSignal.timeout(ms) });
    return true;
  } catch {
    return false;
  }
}

/**
 * Вход не удался — рассказать серверу через ДРУГОЙ путь: прямым путём сервер такие случаи не видит
 * вовсе (запрос до него не дошёл). sendBeacon — без ожидания и без предзапроса CORS; не вышло — молчим.
 */
export function reportUnreachable(detail: Record<string, string | number | boolean | null>, initData: string): void {
  const other = otherOrigin();
  if (!other || typeof navigator === 'undefined' || typeof navigator.sendBeacon !== 'function') return;
  const conn = (navigator as unknown as { connection?: { effectiveType?: string } }).connection;
  const body = JSON.stringify({
    ...detail,
    path: currentPath(),
    online: navigator.onLine,
    net: conn?.effectiveType ?? null,
    initData,
  });
  try { navigator.sendBeacon(`${other}/api/diag/unreachable`, body); } catch { /* старый webview */ }
}
