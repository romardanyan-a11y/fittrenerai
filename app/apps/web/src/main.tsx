import React from 'react';
import ReactDOM from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter } from 'react-router-dom';
import './theme/global.css';
import { App } from './App.js';
import { initPlatform } from './platform/telegram.js';

/**
 * Last-resort error boundary. Uses INLINE hex colours (not CSS vars) so a message
 * shows even if the stylesheet failed to load — a blank white screen must never happen.
 */
class RootErrorBoundary extends React.Component<{ children: React.ReactNode }, { err: Error | null }> {
  state = { err: null as Error | null };
  static getDerivedStateFromError(err: Error) { return { err }; }
  render() {
    if (this.state.err) {
      return (
        <div style={{ minHeight: '100vh', background: '#0c0d10', color: '#c8f135', display: 'grid', placeItems: 'center', padding: 24, fontFamily: 'system-ui, sans-serif' }}>
          <div style={{ textAlign: 'center', maxWidth: 340 }}>
            <div style={{ fontSize: 22, fontWeight: 800, marginBottom: 10 }}>FitTrenerAI</div>
            <div style={{ color: '#e6e6e6', fontSize: 14, marginBottom: 8 }}>Ошибка запуска приложения</div>
            <div style={{ color: '#8a8a8a', fontSize: 12, marginBottom: 18, fontFamily: 'monospace', wordBreak: 'break-word' }}>
              {String(this.state.err?.message ?? this.state.err)}
            </div>
            <button onClick={() => window.location.reload()} style={{ background: '#c8f135', color: '#0c0d10', border: 'none', borderRadius: 12, padding: '11px 22px', fontWeight: 700, fontSize: 14 }}>
              Обновить
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

initPlatform();

// A Telegram Mini App must always run the latest build. An app-shell service worker
// pinned stale bundles after redeploys (users stuck on an old, misconfigured version),
// so we no longer register one — and we self-heal: unregister any previously installed
// SW and wipe its caches so already-stuck clients recover on next open.
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.getRegistrations?.()
    .then((regs) => regs.forEach((r) => r.unregister()))
    .catch(() => undefined);
}
if (typeof caches !== 'undefined' && caches.keys) {
  caches.keys().then((keys) => keys.forEach((k) => caches.delete(k))).catch(() => undefined);
}

const qc = new QueryClient({
  defaultOptions: { queries: { refetchOnWindowFocus: false, staleTime: 30_000 } },
});

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <RootErrorBoundary>
      <QueryClientProvider client={qc}>
        <BrowserRouter>
          <App />
        </BrowserRouter>
      </QueryClientProvider>
    </RootErrorBoundary>
  </React.StrictMode>,
);
