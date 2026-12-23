import { createReadStream, readFileSync, statSync } from 'node:fs';
import { dirname, extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { bazaBookFile, bazaCoachPrice, restTime } from './baza-bot.js';
import { prices } from './baza-shop.js';

/**
 * Страница плана «РОСТ» на setlyfit.ru/rost (24.12.2026): вопросы, первая неделя и переход в @roma_baza_bot,
 * где по этим же ответам собирается план (parseSiteStart). Файлы лежат в assets/site/rost и отдаются отсюда, а не из
 * сборки сайта Setly: страница не зависит от приложения. Цены, книгу и день отдыха (в субботу
 * цен на странице нет) страница берёт из offer.json, из тех же настроек, что бот.
 */
const ROOT = resolve(join(dirname(fileURLToPath(import.meta.url)), '..', 'assets', 'site', 'rost'));
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.jpg': 'image/jpeg', '.webp': 'image/webp', '.png': 'image/png', '.svg': 'image/svg+xml',
  '.mp4': 'video/mp4', '.mp3': 'audio/mpeg', '.woff2': 'font/woff2',
};
/** сжатые файлы: путь → время правки и тело */
const packed = new Map<string, { at: number; body: Buffer }>();

function file(req: FastifyRequest, reply: FastifyReply, name: string) {
  let path: string;
  try { path = resolve(ROOT, `./${decodeURIComponent(name) || 'index.html'}`); } catch { return reply.code(400).send('bad url'); }
  const type = TYPES[extname(path)];
  let size = 0, at = 0;
  try { const s = statSync(path); if (s.isFile()) { size = s.size; at = s.mtimeMs; } } catch { /* нет файла */ }
  if (!path.startsWith(ROOT + sep) || !type || !size) return reply.code(404).send('not found');
  const page = path.endsWith('.html');
  reply.type(type).header('Cache-Control', page ? 'no-cache' : 'public, max-age=86400');
  if (/^(text|image\/svg)/.test(type)) {
    if (!/\bgzip\b/.test(String(req.headers['accept-encoding'] ?? ''))) return reply.send(readFileSync(path));
    let hit = packed.get(path);
    if (hit?.at !== at) packed.set(path, hit = { at, body: gzipSync(readFileSync(path), { level: 9 }) });
    return reply.header('Content-Encoding', 'gzip').header('Vary', 'Accept-Encoding').send(hit.body);
  }
  // Safari не играет видео без ответов частями
  reply.header('Accept-Ranges', 'bytes');
  const range = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range ?? ''));
  if (range && (range[1] || range[2])) {
    const from = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
    const to = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
    if (from > to) return reply.code(416).header('Content-Range', `bytes */${size}`).send();
    return reply.code(206).header('Content-Range', `bytes ${from}-${to}/${size}`).header('Content-Length', to - from + 1).send(createReadStream(path, { start: from, end: to }));
  }
  return reply.header('Content-Length', size).send(createReadStream(path));
}

export function registerRostSite(app: FastifyInstance): void {
  // картинок на странице много, а за одним адресом мобильного оператора сидят сотни людей: общий лимит запросов тут не нужен
  const open = { config: { rateLimit: false as const } };
  app.get('/rost', open, (req, reply) => reply.redirect(`/rost/${req.url.slice('/rost'.length)}`, 302));
  app.get('/rost/offer.json', open, async (_req, reply) => {
    const [price, book, coach] = await Promise.all([prices(), bazaBookFile(), bazaCoachPrice()]);
    return reply.header('Cache-Control', 'no-store').send({ price, book: Boolean(book), coach, rest: restTime(new Date()) });
  });
  app.get<{ Params: { '*': string } }>('/rost/*', open, (req, reply) => file(req, reply, req.params['*']));
}

/** Адреса страницы: браузер просит text/html, но это не приложение Setly (web-static.ts). */
export const isRostSite = (url: string) => /^\/rost(?:[/?]|$)/.test(url);
