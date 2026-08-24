/**
 * Копирование с фолбэком на execCommand — в части старых Telegram WebView
 * navigator.clipboard недоступен.
 *
 * `what` подставляется в сообщение: копируем не только ссылки (ещё, например,
 * свой Telegram-ID), а «Ссылка скопирована» на месте ID сбивает с толку.
 */
export function copyText(text: string, toast: (msg: string) => void, what = 'Ссылка'): void {
  if (!text || text === '…') return;
  if (navigator.clipboard?.writeText) {
    navigator.clipboard.writeText(text).then(
      () => toast(`${what} скопирована ✓`),
      () => copyFallback(text, toast, what),
    );
    return;
  }
  copyFallback(text, toast, what);
}

/** Частый случай — оставлен, чтобы не переписывать места вызова. */
export const copyLink = (text: string, toast: (msg: string) => void) => copyText(text, toast);

function copyFallback(text: string, toast: (msg: string) => void, what: string): void {
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    toast(ok ? `${what} скопирована ✓` : 'Не удалось скопировать — выделите вручную');
  } catch {
    toast('Не удалось скопировать — выделите вручную');
  }
}
