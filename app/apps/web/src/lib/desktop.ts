import { useSyncExternalStore } from 'react';
import { isTelegram } from '../platform/telegram.js';

/**
 * Версия для компьютера (владелец 11.11.2026: «с компа прям удобнее и круче делать», выбран
 * макет А — боковое меню и колонки). Включается в браузере на окне от 1100 px; в Telegram —
 * никогда: мини-приложение и на компьютере остаётся телефоном.
 *
 * Флаг дублируется атрибутом `data-desk` на <html>, чтобы стили (desktop.css) знали о нём
 * без пропсов.
 */
export const DESK_QUERY = '(min-width: 1100px)';

function subscribe(cb: () => void): () => void {
  if (typeof window === 'undefined' || !window.matchMedia) return () => undefined;
  const mq = window.matchMedia(DESK_QUERY);
  mq.addEventListener('change', cb);
  return () => mq.removeEventListener('change', cb);
}

function snapshot(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  return window.matchMedia(DESK_QUERY).matches && !isTelegram();
}

export function useDesktop(): boolean {
  return useSyncExternalStore(subscribe, snapshot, () => false);
}

/** Печатает ли человек сейчас: тогда клавиши-цифры — это текст, а не переход. */
export function typingTarget(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  return el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName);
}
