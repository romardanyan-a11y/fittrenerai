import fs from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { isRostSite } from './rost-site.js';

/**
 * Сам сайт (сборка apps/web/dist) с этого же сервера — для Render, пока нет своего сервера в
 * Москве. Через workers.dev у российских провайдеров любой ответ больше ~16–19 КБ обрывается
 * (проверено 08.10.2026: код приложения 760 КБ приходил обрезанным — белый экран без VPN),
 * а onrender.com отдаёт целиком. Воркер переадресует на этот сервер (NEW_ORIGIN в
 * wrangler.jsonc), здесь — те же правила, что у воркера: хешированные файлы надолго в кэш,
 * index.html — никогда, неизвестный путь — index.html (маршруты SPA).
 *
 * Включается папкой WEB_DIST; без неё ничего не меняется (локально и на VPS — Caddy).
 * Текст отдаём сжатым (gzip, один раз на файл — в памяти): до Render из России ~80 КБ/с.
 */
const DIR = process.env.WEB_DIST?.trim() || null;

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml',
};
const TEXT = new Set(['.html', '.js', '.mjs', '.css', '.json', '.webmanifest', '.svg', '.txt', '.xml']);

interface Entry { body: Buffer; gz: Buffer | null; type: string; immutable: boolean }

export function registerWebStatic(app: FastifyInstance): boolean {
  if (!DIR) return false;
  const root = path.resolve(DIR);
  const index = path.join(root, 'index.html');
  if (!fs.existsSync(index)) {
    app.log.warn({ root }, 'WEB_DIST без index.html — сайт не раздаём');
    return false;
  }
  const cache = new Map<string, Entry>();

  function load(file: string): Entry | null {
    const hit = cache.get(file);
    if (hit) return hit;
    let body: Buffer;
    try {
      if (!fs.statSync(file).isFile()) return null;
      body = fs.readFileSync(file);
    } catch {
      return null;
    }
    const ext = path.extname(file).toLowerCase();
    const entry: Entry = {
      body,
      gz: TEXT.has(ext) && body.length > 1024 ? gzipSync(body, { level: 9 }) : null,
      type: TYPES[ext] ?? 'application/octet-stream',
      // сборка Vite кладёт файлы с хешем в /build (vite.config.ts) — их можно держать вечно
      immutable: file.startsWith(path.join(root, 'build') + path.sep),
    };
    // index.html меняется с каждой выкладкой — его в памяти не держим
    if (file !== index) cache.set(file, entry);
    return entry;
  }

  function send(req: FastifyRequest, reply: FastifyReply, e: Entry, noStore: boolean) {
    const gzip = !!e.gz && /\bgzip\b/.test(String(req.headers['accept-encoding'] ?? ''));
    reply
      .header('Content-Type', e.type)
      .header('Cache-Control', noStore ? 'no-store, must-revalidate' : e.immutable ? 'public, max-age=31536000, immutable' : 'public, max-age=3600')
      .header('Vary', 'Accept-Encoding');
    if (gzip) reply.header('Content-Encoding', 'gzip');
    return reply.send(gzip ? e.gz : e.body);
  }

  app.setNotFoundHandler((req, reply) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return reply.code(404).send({ data: null, error: { code: 'NOT_FOUND', message: 'not found' } });
    let pathname = req.url.split('?')[0] ?? '/';
    // браузер просил страницу (rewriteRequestUrl) — тогда и маршрут SPA; иначе это вызов API
    const page = pathname.startsWith(WEB_PREFIX);
    if (page) pathname = pathname.slice(WEB_PREFIX.length) || '/';
    try { pathname = decodeURIComponent(pathname); } catch { return reply.code(400).send('bad url'); }
    const file = path.resolve(root, `.${pathname}`);
    // только внутри папки сборки: «..» наружу не выведет
    if (file.startsWith(root + path.sep)) {
      const e = load(file);
      if (e) return send(req, reply, e, file === index);
    }
    // файл с расширением, которого нет, — 404; неизвестный адрес API — 404 в обычном виде
    if (path.extname(pathname)) return reply.code(404).send('not found');
    if (!page) return reply.code(404).send({ data: null, error: { code: 'NOT_FOUND', message: 'not found' } });
    const e = load(index);
    return e ? send(req, reply, e, true) : reply.code(404).send('not found');
  });
  return true;
}

/** Страница сайта, которую браузер открыл по адресу без /api, — внутренний путь, где маршрутов нет. */
const WEB_PREFIX = '/__web';
const WEB_ON = !!DIR && fs.existsSync(path.join(path.resolve(DIR), 'index.html'));

/**
 * Адрес запроса до маршрутизации. '/api/x' → '/x': веб ходит на same-origin /api/*, как за
 * воркером и Caddy. А страницы сайта (/me, /clients/…) совпадают с адресами API, поэтому
 * открытие страницы браузером (GET с Accept: text/html, без /api) уводим мимо маршрутов —
 * в раздачу сайта. Сервер-серверные вызовы (вебхуки Telegram и ЮKassa, cron, /health)
 * text/html не просят и идут в API, как раньше.
 */
export function rewriteRequestUrl(url: string, method: string | undefined, accept: string | undefined): string {
  if (url === '/api' || url.startsWith('/api?')) return `/${url.slice(4)}`;
  if (url.startsWith('/api/')) return url.slice(4);
  if (isRostSite(url)) return url;
  if (WEB_ON && (method === 'GET' || method === 'HEAD') && /\btext\/html\b/.test(accept ?? '')) return WEB_PREFIX + url;
  return url;
}
