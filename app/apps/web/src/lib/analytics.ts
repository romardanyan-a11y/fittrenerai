import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { api } from '../api/index.js';
import { useApp } from '../store/app.js';
import { useOverlay } from '../store/ui.js';
import { currentPath } from './paths.js';
import { scrubPeople } from './privateNames.js';

/**
 * Что человек делает в приложении — для статистики владельца (16.10.2026, перед роликом):
 * экраны, панели и важные кнопки. События копятся и уходят пачкой раз в несколько секунд и
 * когда приложение сворачивают. Важное (вход, роль, клиент, оплата) пишет сам сервер —
 * здесь только то, чего сервер не видит. В демо ничего не отправляем.
 *
 * Яндекс Метрика с Вебвизором (видеозапись касаний) — рядом, по номеру счётчика YM_ID.
 * Вебвизор пишет только гостей и тренеров: экраны клиентов — сведения о здоровье, их не пишем.
 */

/** Номер счётчика Яндекс Метрики. Пусто — Метрика не грузится. Номер не секрет: он виден в коде любой страницы. */
const YM_ID: number | null = null;

type Props = Record<string, string | number | boolean | null>;
/** Частые события — в Метрику целями не шлём, только к нам. */
const NOISY = new Set(['screen', 'panel', 'tap', 'dead_tap', 'disabled_tap', 'toast', 'api_error', 'slow', 'app_hidden', 'session_start', 'rage_tap', 'js_error']);
const queue: Array<{ name: string; props?: Props; at: number }> = [];
let timer: ReturnType<typeof setTimeout> | null = null;

/** Записать действие. Важные — ещё и целью в Метрике. */
export function track(name: string, props?: Props) {
  if (api.mode !== 'live' || !useApp.getState().session) return;
  queue.push({ name, props, at: Date.now() });
  if (!NOISY.has(name)) ymCall('reachGoal', name, props);
  if (!timer) timer = setTimeout(flush, 4000);
}

function flush() {
  if (timer) { clearTimeout(timer); timer = null; }
  if (!queue.length) return;
  const batch = queue.splice(0, 50);
  // не дошло — не страшно: статистика не должна мешать человеку
  void Promise.resolve(api.trackEvents(batch)).catch(() => undefined);
  if (queue.length) timer = setTimeout(flush, 1000);
}

if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flush(); });
}

/** /clients/3f2a…/workout → /clients/:id/workout — экраны без личных номеров. */
export function screenPath(path: string): string {
  return path
    .split('/')
    .map((p) => (/^[0-9a-f-]{16,}$/i.test(p) || /^\d+$/.test(p) || /^(c|demo|cl)[-_]\w+$/i.test(p) ? ':id' : p))
    .join('/') || '/';
}

/** Экраны и панели — сами, без правок в каждом экране. Ставится один раз в корне приложения. */
export function useAnalytics() {
  const session = useApp((s) => s.session);
  const location = useLocation();
  const guest = session?.role === 'guest';
  const path = guest ? '/role' : screenPath(location.pathname);

  useEffect(() => {
    if (!session) return;
    initMetrika(session.role, session.tenant.type, session.user.id);
  }, [session]);

  useEffect(() => {
    if (!session) return;
    // сколько пробыл на прошлом экране — видно, где думают, а где проскакивают
    const now = Date.now();
    track('screen', { path, from: cur.path, ms: cur.path ? now - cur.since : null });
    cur.path = path; cur.since = now;
    ymCall('hit', path);
  }, [session, path]);

  useEffect(() => {
    if (!session) return;
    track('session_start', deviceInfo());
    return installFrictionWatch();
  }, [session]);

  useEffect(() => {
    let prev = useOverlay.getState().open;
    return useOverlay.subscribe((s) => {
      if (s.open && s.open !== prev) {
        track('panel', { name: s.open, path: cur.path });
        if (s.open === 'billing') track('billing_open');
      }
      prev = s.open;
    });
  }, []);
}

/* ------------------------------ где спотыкаются ------------------------------ */

/** Текущий экран и с какого момента — для времени на экране и подписи событий. */
const cur = { path: '', since: Date.now(), panel: '' as string };
const sessionStart = Date.now();

/** Что за устройство: Telegram или сайт, телефон, ширина — без личных данных. */
function deviceInfo(): Props {
  const ua = navigator.userAgent;
  const os = /iPhone|iPad/.test(ua) ? 'ios' : /Android/.test(ua) ? 'android' : /Mac/.test(ua) ? 'mac' : /Windows/.test(ua) ? 'windows' : 'other';
  const tg = (window as unknown as { Telegram?: { WebApp?: { platform?: string; version?: string; initData?: string } } }).Telegram?.WebApp;
  return {
    via: tg?.initData ? 'telegram' : 'web',
    os,
    tg: tg?.initData ? `${tg.platform ?? ''} ${tg.version ?? ''}`.trim() : null,
    w: window.innerWidth,
    theme: document.documentElement.getAttribute('data-theme'),
    // каким путём открыто: основной (Москва) или запасной (зеркало на Cloudflare) — lib/paths.ts
    path: currentPath(),
    alt: new URLSearchParams(location.search).has('alt'),
  };
}

/**
 * Подпись нажатой кнопки: aria-label или текст, коротко. Длинные числа прячем (это суммы,
 * коды, номера — не то, что нужно видеть в статистике), имена людей — тоже (lib/privateNames.ts).
 */
function labelOf(el: Element): string {
  // из текста — только первая строка: в строке клиента ниже имени идут сон, травмы и еда,
  // а это сведения о здоровье — им в статистике не место
  const text = ((el as HTMLElement).innerText || el.textContent || '').trim().split('\n')[0] ?? '';
  const raw = el.getAttribute('aria-label') || el.getAttribute('title') || text;
  return scrubPeople(raw.replace(/\s+/g, ' ').replace(/\d{5,}/g, '…').trim()).slice(0, 60);
}

/**
 * Какую карточку тронули мимо кнопок — по её заголовку, а не по тексту под пальцем:
 * под пальцем бывает сообщение в чате, еда или самочувствие.
 */
function cardTitle(card: Element): string {
  // подпись самой карточки для диктора («Неделя», «Сегодня») — точнее заголовка внутри;
  // без неё в отчёте было безымянное «section», и не понять, куда жали
  const own = card.getAttribute('aria-label');
  if (own) return scrubPeople(own.replace(/\d{5,}/g, '…').trim()).slice(0, 40);
  const h = card.querySelector('h1, h2, h3, h4, [class*=title]');
  return h ? labelOf(h).slice(0, 40) : card.tagName.toLowerCase();
}

/** Нажатия, «злые» нажатия, ошибки, отказы сервера, медленные ответы, сообщения на экране. */
function installFrictionWatch(): () => void {
  const clicks: Array<{ t: number; x: number; y: number }> = [];
  let lastRage = 0;
  const onClick = (e: MouseEvent) => {
    const target = e.target as Element | null;
    // поле веса или повторов — не «мимо кнопки»: человек вписывает цифру (29.10.2026 такие
    // касания были большей частью «Жмут мимо» в тренировке)
    if (target?.closest?.('input:not([type=checkbox]):not([type=radio]), textarea, [contenteditable=true]')) return;
    const el = target?.closest?.('button, a, label, [role=button], [role=tab], [role=radio], [role=switch], [role=checkbox], input[type=checkbox], select, summary');
    const now = Date.now();
    // три касания за секунду в одно место — человек жмёт, а ничего не происходит.
    // Кроме ступенек ± (data-repeat): «+» три раза подряд — это +7,5 кг, а не злость
    const card = el ? null : target?.closest?.('section, article, .card, [class*=card]') ?? null;
    if (!el?.closest('[data-repeat]')) {
      clicks.push({ t: now, x: e.clientX, y: e.clientY });
      while (clicks.length && now - clicks[0]!.t > 1000) clicks.shift();
      const near = clicks.filter((c) => Math.abs(c.x - e.clientX) < 30 && Math.abs(c.y - e.clientY) < 30);
      if (near.length >= 3 && now - lastRage > 3000) {
        lastRage = now;
        track('rage_tap', { path: cur.path, label: el ? labelOf(el) : card ? cardTitle(card) : 'фон', panel: useOverlay.getState().open ?? null });
      }
    }
    // карточка, которая сама отвечает на касание (упражнение в ленте) — не «мимо»
    if (!el && target?.closest?.('[data-activate]')) {
      const c = target.closest('[data-activate]')!;
      track('tap', { path: cur.path, label: `карточка: ${cardTitle(c)}`, panel: useOverlay.getState().open ?? null });
      return;
    }
    if (!el) {
      // касание мимо кнопок по карточке — «думал, что это кнопка»
      if (card) track('dead_tap', { path: cur.path, label: cardTitle(card) });
      return;
    }
    if ((el as HTMLButtonElement).disabled || el.getAttribute('aria-disabled') === 'true') {
      track('disabled_tap', { path: cur.path, label: labelOf(el) });
      return;
    }
    track('tap', { path: cur.path, label: labelOf(el), panel: useOverlay.getState().open ?? null });
  };
  const onError = (e: ErrorEvent) => {
    // «Script error.» без файла — сбой чужого скрипта (Telegram, расширение браузера), обычно
    // когда приложение сворачивают; браузер прячет подробности, и чинить у нас нечего
    if (e.message === 'Script error.' && !e.filename) return;
    track('js_error', { path: cur.path, message: String(e.message || 'error').slice(0, 120), src: (e.filename || '').split('/').pop()?.slice(0, 40) ?? null });
  };
  const onRejection = (e: PromiseRejectionEvent) => {
    const msg = e.reason instanceof Error ? e.reason.message : String(e.reason);
    // отказы сервера считаем отдельно (api_error) — здесь только сбои кода
    if (/^(NETWORK_ERROR|HTTP_\d+|RATE_LIMITED|[A-Z_]{3,})$/.test(msg)) return;
    track('js_error', { path: cur.path, message: msg.slice(0, 120), src: 'promise' });
  };
  const onApi = (e: Event) => {
    const d = (e as CustomEvent<{ path: string; ms: number; error: string | null }>).detail;
    const route = screenPath(d.path.split('?')[0] ?? d.path);
    if (d.error) track('api_error', { path: cur.path, route, code: d.error, ms: d.ms });
    else if (d.ms > 4000) track('slow', { path: cur.path, route, ms: d.ms });
  };
  const onToast = (e: Event) => track('toast', { path: cur.path, text: scrubPeople(String((e as CustomEvent<{ text: string }>).detail?.text ?? '')).slice(0, 120) });
  const onHide = () => {
    if (document.visibilityState !== 'hidden') return;
    // ушёл из приложения: где и через сколько — так видно, на каком экране бросают
    track('app_hidden', { path: cur.path, ms: Date.now() - cur.since, session_ms: Date.now() - sessionStart, panel: useOverlay.getState().open ?? null });
    flush();
  };
  document.addEventListener('click', onClick, true);
  window.addEventListener('error', onError);
  window.addEventListener('unhandledrejection', onRejection);
  window.addEventListener('setly:api', onApi);
  window.addEventListener('setly:toast', onToast);
  document.addEventListener('visibilitychange', onHide);
  return () => {
    document.removeEventListener('click', onClick, true);
    window.removeEventListener('error', onError);
    window.removeEventListener('unhandledrejection', onRejection);
    window.removeEventListener('setly:api', onApi);
    window.removeEventListener('setly:toast', onToast);
    document.removeEventListener('visibilitychange', onHide);
  };
}

/* ------------------------------ Яндекс Метрика ------------------------------ */

type Ym = (id: number, method: string, ...args: unknown[]) => void;
let ymReady = false;

function ymCall(method: string, ...args: unknown[]) {
  if (!ymReady || !YM_ID) return;
  try {
    (window as unknown as { ym?: Ym }).ym?.(YM_ID, method, ...args);
  } catch { /* Метрика не загрузилась — молча */ }
}

function initMetrika(role: string, tenantType: string, userId: string) {
  if (ymReady || !YM_ID || api.mode !== 'live') return;
  ymReady = true;
  const w = window as unknown as { ym?: Ym & { a?: unknown[]; l?: number } };
  // стандартный загрузчик Метрики: очередь вызовов до загрузки tag.js
  w.ym = w.ym || (function (...a: unknown[]) { ((w.ym as unknown as { a: unknown[] }).a ||= []).push(a); } as Ym);
  (w.ym as unknown as { l: number }).l = Date.now();
  const s = document.createElement('script');
  s.async = true;
  s.src = 'https://mc.yandex.ru/metrika/tag.js';
  document.head.appendChild(s);
  const coachSide = role === 'guest' || (tenantType !== 'self' && role !== 'client');
  w.ym(YM_ID, 'init', {
    defer: true,
    clickmap: true,
    trackLinks: true,
    accurateTrackBounce: true,
    // видеозапись — только гостей и тренеров (см. комментарий наверху)
    webvisor: coachSide,
  });
  w.ym(YM_ID, 'userParams', { UserID: userId, role: coachSide ? (role === 'guest' ? 'guest' : 'coach') : 'client' });
}
