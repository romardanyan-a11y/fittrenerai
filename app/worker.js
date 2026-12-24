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
/**
 * Запасной путь (26.10.2026, «работает то с VPN, то без — от страны зависит»). Тот же воркер под
 * другим именем (wrangler env «mirror», setly-mirror.*.workers.dev) с MODE=mirror — ЗЕРКАЛО: отдаёт
 * всё — страницы, сборку, API — забирая с основного сервера (NEW_ORIGIN) по каналу «сервер — сервер».
 * Выручает, когда сеть человека (VPN, страна) не пускает к серверу в России напрямую.
 * На старом адресе (MIRROR_ORIGIN задан) страницы не перенаправляются вслепую, а открываются через
 * крошечную страницу-развилку: отвечает основной — туда, нет — в зеркало (smartEntry ниже).
 */
const isMirror = (env) => Boolean(env && env.MODE === 'mirror');
const mirrorOrigin = (env) => (env && env.MIRROR_ORIGIN ? String(env.MIRROR_ORIGIN).replace(/\/$/, '') : '');

/** Файл сборки с хешем: /build/* (vite.config.ts), /assets/* — у открытых раньше страниц. */
const isBuildFile = (p) => p.startsWith('/build/') || p.startsWith('/assets/');

/** Зеркало: запрос как есть — на основной сервер; адрес человека — в X-Forwarded-For. */
function proxy(request, origin, url) {
  const r = new Request(origin + url.pathname + url.search, request);
  const ip = request.headers.get('CF-Connecting-IP');
  if (ip) r.headers.set('X-Forwarded-For', ip);
  // адрес зеркала — серверу: Setly для Claude (mcp-oauth.ts) пишет в описании входа тот адрес,
  // по которому его подключили, иначе Claude, подключённый через зеркало, ушёл бы на прямой
  r.headers.set('X-Forwarded-Host', url.host);
  // хешированная сборка не меняется — держим на краю Cloudflare, чтобы не гонять её из Москвы
  if (isBuildFile(url.pathname)) return fetch(r, { cf: { cacheEverything: true, cacheTtl: 31536000 } });
  return fetch(r);
}

/**
 * Развилка на старом адресе: меньше 2 КБ — проходит даже там, где Cloudflare режут после первых
 * килобайт. Пробуем основной сервер (no-cors: ответ не читаем, важно — дошли или нет) 3,5 с;
 * дошли — туда, нет — в зеркало. Данные входа Telegram — в адресе после #, переносятся сами.
 * Ушли в зеркало — помним 6 часов (localStorage развилки, 11.11.2026): следующее открытие сразу
 * туда, без 3,5 с ожидания; дошли до основного — память стирается.
 * Сюда ведут кнопки бота тех, кому основной не открывается (telegram-bot.ts, rememberFork).
 */
function smartEntry(main, mirror) {
  const html = `<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Setly</title></head>
<body style="margin:0;height:100vh;display:grid;place-items:center;background:#f5f6f8;color:#1d2026;font:600 18px system-ui,sans-serif">Setly
<script>(function(){var p=location.pathname+location.search,h=location.hash,done=false;
function go(o,alt){if(done)return;done=true;try{alt?localStorage.setItem(K,Date.now()+216e5):localStorage.removeItem(K)}catch(e){}location.replace(o+p+(alt?(p.indexOf('?')<0?'?':'&')+'alt=1':'')+h);}
var K='setly.mirror',M=${JSON.stringify(mirror)};
try{if(+localStorage.getItem(K)>Date.now()){go(M,true);return;}}catch(e){}
if(!window.fetch){go(${JSON.stringify(main)});return;}
setTimeout(function(){go(M,true);},3500);
fetch(${JSON.stringify(main + '/api/health')}+'?t='+Date.now(),{mode:'no-cors',cache:'no-store'}).then(function(){go(${JSON.stringify(main)});},function(){go(M,true);});
})();</script></body></html>`;
  return new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });
}
/**
 * Почтальон Telegram (16.10.2026). Свой сервер Setly стоит в России, а оттуда api.telegram.org
 * не открывается: сервер шлёт запросы бота сюда — /tgapi/bot<токен>/<метод> и
 * /tgapi/file/bot<токен>/<путь> — а воркер передаёт их в Telegram со стороны Cloudflare.
 * Пропускаем только наших ботов (номер — первая, несекретная часть токена): чужой бот через
 * нас ходить не будет. Токен в воркере не хранится — он приходит в адресе запроса.
 */
// 9111931265 — @roma_baza_bot, воронка «БАЗА» (apps/api/src/baza-bot.ts, 09.11.2026)
const TG_BOT_IDS = ['8840190231', '9111931265'];
const TG_PATH = /^\/tgapi\/(file\/)?bot(\d+):[A-Za-z0-9_-]{20,}\//;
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
    // переехали — у своего сервера свой будильник (cron в docker-compose.prod.yml)
    if (newOrigin(env)) return;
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
    if (url.pathname.startsWith('/tgapi/')) {
      const m = TG_PATH.exec(url.pathname);
      if (!m || !TG_BOT_IDS.includes(m[2])) return new Response('not found', { status: 404 });
      return fetch(new Request('https://api.telegram.org' + url.pathname.slice(6) + url.search, request));
    }
    // зеркало: всё — с основного сервера, ничего своего
    if (isMirror(env) && moved) return proxy(request, moved, url);
    if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
      // на своём сервере /api/ остаётся в пути — его снимает Caddy
      const target = moved ? moved + url.pathname + url.search : API_ORIGIN + url.pathname.slice(4) + url.search; // '/api/x' → '/x'
      return fetch(new Request(target, request));
    }
    // страницы, картинки упражнений, сборка — уже с нового адреса (хеш с данными Telegram
    // браузер переносит через переадресацию сам)
    if (moved) {
      // открытие приложения (страница, а не файл сборки) — через развилку, если зеркало есть
      const page = request.method === 'GET' && (request.headers.get('Accept') || '').includes('text/html') && !isBuildFile(url.pathname);
      if (page && mirrorOrigin(env)) return smartEntry(moved, mirrorOrigin(env));
      return Response.redirect(moved + url.pathname + url.search, 302);
    }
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
    // Хешированные ассеты (/build/*) кэшируем надолго; HTML-оболочку — НИКОГДА
    // (иначе webview Telegram держит старый index.html → старый бандл).
    const isAsset = isBuildFile(url.pathname);
    const headers = new Headers(res.headers);
    headers.set('Cache-Control', isAsset ? 'public, max-age=31536000, immutable' : 'no-store, must-revalidate');
    return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
  },
};
