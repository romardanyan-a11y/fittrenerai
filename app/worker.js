/**
 * Cloudflare Worker: статика SPA + same-origin прокси API.
 *
 * Браузер ходит ТОЛЬКО на workers.dev (доступен в РФ), а /api/* воркер
 * проксирует на Render со стороны Cloudflare (сервер-сервер, DPI не мешает).
 * Заодно исчезает CORS: фронт и API на одном origin.
 */
import MEDIA_NUM from './packages/shared/src/data/exercise-media-map.json';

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
    // Медиа техники упражнений: браузер грузит с того же origin, воркер тянет их с
    // jsDelivr со стороны Cloudflare (edge-to-edge, RU-DPI не мешает) и кэширует на краю.
    // /exmedia/gif/<id> → гифка; /exmedia/frame/<id>/<n> → кадр старт/финиш.
    if (url.pathname.startsWith('/exmedia/')) {
      const p = url.pathname.split('/').filter(Boolean); // ['exmedia', kind, id, (n)]
      let target = null;
      if (p[1] === 'gif' && p[2]) {
        target = `https://cdn.jsdelivr.net/gh/bootstrapping-lab/exercisedb-api@main/media/${p[2]}.gif`;
      } else if (p[1] === 'thumb' && p[2]) {
        // Статичное превью 180×180 (~6 КБ) вместо анимации (~93 КБ): списки и сетка
        // каталога грузятся в разы легче, гифка нужна только в карточке техники.
        // Имя файла в датасете — «<номер>-<media_id>.jpg», номер берём из карты.
        const num = MEDIA_NUM[p[2]];
        target = num
          ? `https://cdn.jsdelivr.net/gh/hasaneyldrm/exercises-dataset@main/images/${num}-${p[2]}.jpg`
          // неизвестный id (например, своё упражнение) — отдаём анимацию, чтобы не было пустоты
          : `https://cdn.jsdelivr.net/gh/bootstrapping-lab/exercisedb-api@main/media/${p[2]}.gif`;
      } else if (p[1] === 'frame' && p[2] && p[3] != null) {
        target = `https://cdn.jsdelivr.net/gh/yuhonas/free-exercise-db@main/exercises/${p[2]}/${p[3]}.jpg`;
      }
      if (!target) return new Response('not found', { status: 404 });
      const upstream = await fetch(target, { cf: { cacheEverything: true, cacheTtl: 604800 } });
      const headers = new Headers(upstream.headers);
      headers.set('Cache-Control', 'public, max-age=604800, immutable');
      headers.set('Access-Control-Allow-Origin', '*');
      return new Response(upstream.body, { status: upstream.status, headers });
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
