import React from 'react';
import ReactDOM from 'react-dom/client';
import { QueryClient, QueryClientProvider, QueryCache } from '@tanstack/react-query';
import { BrowserRouter } from 'react-router-dom';
import './theme/global.css';
import './theme/vozdukh.css';
import './theme/motion.css';
import './theme/desktop.css';
import { App } from './App.js';

// «Тарифы и условия», оферта и политика — открыты без входа (их смотрит ЮKassa); код отдельным файлом
const LegalScreen = React.lazy(() => import('./screens/LegalScreen.js').then((m) => ({ default: m.LegalScreen })));
const isLegal = /^\/legal(\/|$)/.test(window.location.pathname);
import { initPlatform, syncTelegramChrome } from './platform/telegram.js';
import { captureInstallPrompt } from './lib/install.js';
import { captureBookLink } from './lib/bookLink.js';
import { installRipple } from './lib/fx.js';
import { useApp } from './store/app.js';
import { errorText } from './lib/errors.js';
import { installErrorReporting, reportError } from './lib/errorReport.js';
import { APP_NAME } from '@fit/shared';

const CHUNK_RELOAD_KEY = 'setly:chunk-reload';
function isChunkLoadError(err: unknown): boolean {
  const msg = String((err as { message?: unknown })?.message ?? err ?? '');
  return /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|is not a valid JavaScript MIME type/i.test(msg);
}
function tryChunkReload(err?: unknown): boolean {
  if (err !== undefined && !isChunkLoadError(err)) return false;
  try {
    const prev = Number(sessionStorage.getItem(CHUNK_RELOAD_KEY) || 0);
    if (Date.now() - prev < 30_000) return false;
    sessionStorage.setItem(CHUNK_RELOAD_KEY, String(Date.now()));
    window.location.reload();
    return true;
  } catch {
    return false;
  }
}

/**
 * Last-resort error boundary. Uses INLINE hex colours (not CSS vars) so a message
 * shows even if the stylesheet failed to load — a blank white screen must never happen.
 */
class RootErrorBoundary extends React.Component<{ children: React.ReactNode }, { err: Error | null; reloading?: boolean }> {
  state = { err: null as Error | null, reloading: false };
  static getDerivedStateFromError(err: Error) { return { err }; }
  // упавший экран — ровно то, о чём мы должны узнать раньше, чем напишет пользователь
  componentDidCatch(err: Error, info: React.ErrorInfo) {
    // После выкладки старый index.html может запросить удалённый хешированный чанк:
    // мягко обновляем страницу один раз, не пугая пользователя экраном ошибки.
    if (tryChunkReload(err)) {
      this.setState({ reloading: true });
      return;
    }
    reportError('react', err, info.componentStack);
  }
  render() {
    if (this.state.reloading) {
      return (
        <div style={{ minHeight: '100vh', background: 'var(--bg, #f1f1f0)', color: 'var(--text, #15161a)', display: 'grid', placeItems: 'center', padding: 24, fontFamily: 'var(--font-ui, system-ui), sans-serif' }}>
          <div style={{ textAlign: 'center', maxWidth: 340 }}>
            <div style={{ fontSize: 22, fontWeight: 650, marginBottom: 10 }}>{APP_NAME}</div>
            <div style={{ fontSize: 14, color: 'var(--text-mute, #626466)' }}>Обновляем до свежей версии…</div>
          </div>
        </div>
      );
    }
    if (this.state.err) {
      return (
        <div style={{ minHeight: '100vh', background: 'var(--bg, #f1f1f0)', color: 'var(--text, #15161a)', display: 'grid', placeItems: 'center', padding: 24, fontFamily: 'var(--font-ui, system-ui), sans-serif' }}>
          <div style={{ textAlign: 'center', maxWidth: 340 }}>
            <div style={{ fontSize: 22, fontWeight: 650, marginBottom: 10 }}>{APP_NAME}</div>
            <div style={{ fontSize: 14, marginBottom: 8 }}>Ошибка запуска приложения</div>
            <div style={{ color: 'var(--text-mute, #626466)', fontSize: 13, marginBottom: 18, wordBreak: 'break-word' }}>
              {String(this.state.err?.message ?? this.state.err)}
            </div>
            <button onClick={() => window.location.reload()} style={{ background: 'var(--volt, #15161a)', color: 'var(--volt-ink, #fff)', border: 'none', borderRadius: 999, minHeight: 44, padding: '11px 22px', fontWeight: 650, fontSize: 14 }}>
              Обновить
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

installErrorReporting();
window.addEventListener('vite:preloadError', (e) => {
  e.preventDefault();
  tryChunkReload();
});
initPlatform();
// ссылка «Открыть в Setly» из книги «РОСТ» — запомнить программу до конца анкеты
captureBookLink();
// сайт: Android присылает «можно установить» рано — ловим до экранов
captureInstallPrompt();
installRipple();
// applyThemeAttr() в store/app.ts может выполниться раньше WebApp.ready() (порядок
// импортов ES-модулей) — досинхронизируем хром Telegram явно после initPlatform().
try {
  syncTelegramChrome(useApp.getState().theme);
} catch { /* не рушим старт из-за цвета шапки */ }

// A Telegram Mini App must always run the latest build. An app-shell service worker
// pinned stale bundles after redeploys (users stuck on an old, misconfigured version),
// so we no longer register one — and we self-heal: unregister any previously installed
// SW and wipe its caches so already-stuck clients recover on next open.
// try/catch, а не только проверка наличия: в webview, где запрещены данные сайтов,
// эти вызовы бросают синхронно. Здесь верхний уровень модуля — исключение отсюда
// убивает всё приложение до монтирования React, и пользователь видит только заставку.
try {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.getRegistrations?.()
      .then((regs) => regs.forEach((r) => r.unregister()))
      .catch(() => undefined);
  }
} catch { /* хранилище воркеров недоступно — и не нужно */ }
try {
  if (typeof caches !== 'undefined' && caches.keys) {
    caches.keys().then((keys) => keys.forEach((k) => caches.delete(k))).catch(() => undefined);
  }
} catch { /* то же самое */ }

// Молчаливо провалившийся запрос (например, пока Render просыпается) раньше просто
// оставлял пустой экран. Показываем один тактичный тост, но не спамим при каскаде.
let lastErrorToast = 0;
const qc = new QueryClient({
  defaultOptions: { queries: { refetchOnWindowFocus: false, staleTime: 30_000, retry: 2 } },
  queryCache: new QueryCache({
    onError: (err) => {
      const now = Date.now();
      if (now - lastErrorToast < 6000) return; // не чаще раза в 6с
      lastErrorToast = now;
      useApp.getState().toast(errorText(err));
    },
  }),
});

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <RootErrorBoundary>
      <QueryClientProvider client={qc}>
        <BrowserRouter>
          {isLegal ? <React.Suspense fallback={null}><LegalScreen /></React.Suspense> : <App />}
        </BrowserRouter>
      </QueryClientProvider>
    </RootErrorBoundary>
  </React.StrictMode>,
);
