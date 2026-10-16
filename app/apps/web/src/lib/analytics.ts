import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { api } from '../api/index.js';
import { useApp } from '../store/app.js';
import { useOverlay } from '../store/ui.js';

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
const queue: Array<{ name: string; props?: Props; at: number }> = [];
let timer: ReturnType<typeof setTimeout> | null = null;

/** Записать действие. Важные — ещё и целью в Метрике. */
export function track(name: string, props?: Props) {
  if (api.mode !== 'live' || !useApp.getState().session) return;
  queue.push({ name, props, at: Date.now() });
  if (name !== 'screen' && name !== 'panel') ymCall('reachGoal', name, props);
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
    track('screen', { path });
    ymCall('hit', path);
  }, [session, path]);

  useEffect(() => {
    let prev = useOverlay.getState().open;
    return useOverlay.subscribe((s) => {
      if (s.open && s.open !== prev) {
        track('panel', { name: s.open });
        if (s.open === 'billing') track('billing_open');
      }
      prev = s.open;
    });
  }, []);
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
