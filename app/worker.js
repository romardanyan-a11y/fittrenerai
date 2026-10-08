/**
 * Cloudflare Worker: статика SPA + same-origin прокси API.
 *
 * Браузер ходит ТОЛЬКО на workers.dev (доступен в РФ), а /api/* воркер
 * проксирует на Render со стороны Cloudflare (сервер-сервер, DPI не мешает).
 * Заодно исчезает CORS: фронт и API на одном origin.
 */
const API_ORIGIN = 'https://fittrenerai-api.onrender.com';
/**
 * После переезда на свой сервер (deploy/README.md) в wrangler.jsonc задаётся NEW_ORIGIN (vars) —
 * например https://setlyapp.ru. Тогда старый адрес никого не теряет: страницы уводят на
 * новый адрес, а запросы /api/* из уже открытого приложения идут на новый сервер. Пусто —
 * всё как раньше (Render).
 */
const newOrigin = (env) => (env && env.NEW_ORIGIN ? String(env.NEW_ORIGIN).replace(/\/$/, '') : '');
/** Закреплённая версия рисунков Everkinetic (github.com/everkinetic/data). */
const EK_COMMIT = '446bb9a3d0c3beb6b84f7c9d77dfc8af707a2ab6';

export default {
  /**
   * Будильник уведомлений бота: раз в час (cron в wrangler.jsonc) дёргаем API,
   * а оно само решает, что пора отправить — напоминание за пару часов до
   * тренировки, «Приду / Перенести» вечером накануне, утренний план тренеру.
   * Render на бесплатном тарифе спит и просыпается до минуты — воркер
   * дождётся (у cron-вызова лимит по времени — минуты, а не миллисекунды).
   */
  async scheduled(event, env, ctx) {
    // переехали на свой сервер — у него свой будильник (cron в docker-compose.prod.yml);
    // переадресация на тот же Render (обход обрезки workers.dev) — будим, как раньше
    const moved = newOrigin(env);
    if (moved && moved !== API_ORIGIN) return;
    // раз в час (:07) — уведомления; остальные срабатывания (каждые 10 минут) —
    // просто не дать Render уснуть: GET /health без обращения к базе
    const hourly = event.cron === '7 * * * *';
    ctx.waitUntil(
      fetch(API_ORIGIN + (hourly ? '/cron/tick' : '/health'), {
        method: hourly ? 'POST' : 'GET',
        signal: AbortSignal.timeout(120000),
      })
        .then((r) => r.text())
        .catch(() => undefined),
    );
  },

  async fetch(request, env) {
    const url = new URL(request.url);
    // всё /api/* (включая /api/media/* — воспроизведение видео) проксируем на Render,
    // у которого уже есть токен бота. Токен в воркер не кладём.
    const moved = newOrigin(env);
    if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
      // на своём сервере /api/ остаётся в пути — его снимает Caddy
      const target = moved ? moved + url.pathname + url.search : API_ORIGIN + url.pathname.slice(4) + url.search; // '/api/x' → '/x'
      return fetch(new Request(target, request));
    }
    // страницы, картинки упражнений, сборка — уже с нового адреса (хеш с данными Telegram
    // браузер переносит через переадресацию сам)
    if (moved) return Response.redirect(moved + url.pathname + url.search, 302);
    // Медиа техники упражнений: браузер грузит с того же origin, воркер тянет их с
    // jsDelivr со стороны Cloudflare (edge-to-edge, RU-DPI не мешает) и кэширует на краю.
    // /exmedia/frame/<id>/<n> → кадр старт/финиш из free-exercise-db (public domain).
    // /exmedia/xdb/<key> → анимация ExerciseDB (© Gym Visual): разрешение правообладателя
    // получено владельцем 29.09.2026. Через свой адрес — прямой CDN у части клиентов в РФ режется.
    // /exmedia/v/<id> → своё видео (съёмка или ИИ-генерация) из своего бакета
    // (EXERCISE_MEDIA_BASE_URL, см. packages/db/scripts/import-media.ts) — кэш дольше,
    // чем у кадров, потому что своё видео не меняется после заливки.
    if (url.pathname.startsWith('/exmedia/')) {
      const p = url.pathname.split('/').filter(Boolean); // ['exmedia', kind, id, (n)]
      let target = null;
      let cacheTtl = 604800; // 7 дней
      if (p[1] === 'frame' && p[2] && p[3] != null) {
        target = `https://cdn.jsdelivr.net/gh/yuhonas/free-exercise-db@main/exercises/${p[2]}/${p[3]}.jpg`;
      } else if (p[1] === 'ek' && /^\d{4}$/.test(p[2] ?? '') && (p[3] === 'relaxation' || p[3] === 'tension')) {
        // рисунки Everkinetic (CC BY-SA 4.0) — векторные кадры «расслабление/напряжение»;
        // коммит закреплён: картинки не поменяются под ногами у кэша
        target = `https://cdn.jsdelivr.net/gh/everkinetic/data@${EK_COMMIT}/src/exercises/${p[2]}/${p[2]}-${p[3]}.svg`;
        cacheTtl = 2592000; // 30 дней
      } else if (p[1] === 'xdb' && /^[A-Za-z0-9]{4,16}\.gif$/.test(p[2] ?? '')) {
        target = `https://cdn.jsdelivr.net/gh/bootstrapping-lab/exercisedb-api@main/media/${p[2]}`;
        cacheTtl = 2592000; // 30 дней
      } else if (p[1] === 'v' && p[2] && env.EXERCISE_MEDIA_BASE_URL) {
        target = `${env.EXERCISE_MEDIA_BASE_URL}/${p[2]}.mp4`;
        cacheTtl = 2592000; // 30 дней
      }
      if (!target) return new Response('not found', { status: 404 });
      const upstream = await fetch(target, { cf: { cacheEverything: true, cacheTtl } });
      const headers = new Headers(upstream.headers);
      // SVG отдаём картинкой, а не документом: в <img> скрипты не исполняются,
      // а прямой переход по ссылке не должен открывать активный документ
      if (p[1] === 'ek') {
        headers.set('Content-Type', 'image/svg+xml');
        headers.set('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox");
      }
      headers.set('Cache-Control', `public, max-age=${cacheTtl}, immutable`);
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
