/**
 * Cloudflare Worker: статика SPA + same-origin прокси API.
 *
 * Браузер ходит ТОЛЬКО на workers.dev (доступен в РФ), а /api/* воркер
 * проксирует на Render со стороны Cloudflare (сервер-сервер, DPI не мешает).
 * Заодно исчезает CORS: фронт и API на одном origin.
 */
const API_ORIGIN = 'https://fittrenerai-api.onrender.com';

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    // всё /api/* (включая /api/media/* — воспроизведение видео) проксируем на Render,
    // у которого уже есть токен бота. Токен в воркер не кладём.
    if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
      const target = API_ORIGIN + url.pathname.slice(4) + url.search; // '/api/x' → '/x'
      return fetch(new Request(target, request));
    }
    const res = await env.ASSETS.fetch(request);
    // Хешированные ассеты (/assets/*) кэшируем надолго; HTML-оболочку — НИКОГДА
    // (иначе webview Telegram держит старый index.html → старый бандл).
    const isAsset = url.pathname.startsWith('/assets/');
    const headers = new Headers(res.headers);
    headers.set('Cache-Control', isAsset ? 'public, max-age=31536000, immutable' : 'no-store, must-revalidate');
    return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
  },
};
