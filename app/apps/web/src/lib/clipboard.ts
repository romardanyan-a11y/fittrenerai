/** Копирование с фолбэком на execCommand — в части старых Telegram WebView navigator.clipboard недоступен. */
export function copyLink(text: string, toast: (msg: string) => void): void {
  if (!text || text === '…') return;
  if (navigator.clipboard?.writeText) {
    navigator.clipboard.writeText(text).then(
      () => toast('Ссылка скопирована ✓'),
      () => copyFallback(text, toast),
    );
    return;
  }
  copyFallback(text, toast);
}

function copyFallback(text: string, toast: (msg: string) => void): void {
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
    toast(ok ? 'Ссылка скопирована ✓' : 'Не удалось скопировать — выделите вручную');
  } catch {
    toast('Не удалось скопировать — выделите вручную');
  }
}
