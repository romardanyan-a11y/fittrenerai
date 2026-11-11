/**
 * Воркер Cloudflare (worker.js): зеркало и развилка на старом адресе (26.10.2026, «работает то с VPN,
 * то без»). Без Cloudflare и без сети: fetch подменён, развилка открывается в настоящем браузере.
 *   1. зеркало (MODE=mirror) берёт всё с основного сервера: страницы, сборку (в кэш края), API;
 *   2. старый адрес: страница — развилка < 2 КБ, файлы сборки и API — как раньше;
 *   3. развилка в браузере: основной отвечает — туда; молчит — в зеркало с alt=1; данные входа
 *      Telegram (после #) доезжают в обоих случаях.
 *   node scripts/check-worker.mjs   (нужен playwright, как для check-layout)
 */
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

let chromium;
for (const source of ['playwright', process.env.PLAYWRIGHT_MODULE].filter(Boolean)) {
  try { const mod = await import(source); chromium = mod.chromium ?? mod.default?.chromium; if (chromium) break; } catch { /* дальше */ }
}

// worker.js — модуль Cloudflare: грузим копией с .mjs, чтобы Node понял export default
const src = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'worker.js');
const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'setly-worker-')), 'worker.mjs');
fs.copyFileSync(src, tmp);
const realFetch = globalThis.fetch;
const calls = [];
globalThis.fetch = async (req, init) => { const r = typeof req === 'string' ? new Request(req) : req; calls.push({ url: r.url, xff: r.headers.get('X-Forwarded-For'), cf: init?.cf ?? null, method: r.method }); return new Response('upstream', { status: 200 }); };
const { default: w } = await import(tmp);
let bad = 0; const ok = (l, c, x = '') => { if (!c) bad++; console.log(`  ${c ? '✓' : '✗'} ${l}${x ? ' — ' + x : ''}`); };
const MAIN = { NEW_ORIGIN: 'https://setlyfit.ru', MIRROR_ORIGIN: 'https://setly-mirror.romardanyan.workers.dev' };
const MIRROR = { NEW_ORIGIN: 'https://setlyfit.ru', MODE: 'mirror' };
const req = (u, h = {}, m = 'GET') => new Request(u, { method: m, headers: h });
console.log('зеркало:');
calls.length = 0;
let r = await w.fetch(req('https://setly-mirror.x.workers.dev/me?x=1', { Accept: 'text/html', 'CF-Connecting-IP': '5.6.7.8' }), MIRROR);
ok('страница — с основного', calls[0]?.url === 'https://setlyfit.ru/me?x=1' && r.status === 200, calls[0]?.url);
ok('адрес человека в X-Forwarded-For', calls[0]?.xff === '5.6.7.8');
calls.length = 0; await w.fetch(req('https://setly-mirror.x.workers.dev/assets/index-1.js'), MIRROR);
ok('сборка — с основного и в кэш края', calls[0]?.url === 'https://setlyfit.ru/assets/index-1.js' && calls[0]?.cf?.cacheEverything === true);
calls.length = 0; await w.fetch(new Request('https://setly-mirror.x.workers.dev/api/auth/telegram', { method: 'POST', body: '{"initData":"x"}', headers: { 'content-type': 'application/json' } }), MIRROR);
ok('API (POST) — с основного', calls[0]?.url === 'https://setlyfit.ru/api/auth/telegram' && calls[0]?.method === 'POST');
console.log('старый адрес:');
calls.length = 0; r = await w.fetch(req('https://fittrenerai1.x.workers.dev/me', { Accept: 'text/html' }), MAIN);
const html = await r.text();
ok('страница — развилка, не перенаправление', r.status === 200 && /alt=1/.test(html) && calls.length === 0, `${html.length} байт`);
ok('развилка меньше 2 КБ', new TextEncoder().encode(html).length < 2048);
r = await w.fetch(req('https://fittrenerai1.x.workers.dev/assets/index-1.js', { Accept: '*/*' }), MAIN);
ok('файл сборки — как раньше, перенаправление', r.status === 302 && r.headers.get('Location') === 'https://setlyfit.ru/assets/index-1.js');
calls.length = 0; await w.fetch(req('https://fittrenerai1.x.workers.dev/api/health'), MAIN);
ok('API — как раньше, на основной', calls[0]?.url === 'https://setlyfit.ru/api/health');
r = await w.fetch(req('https://fittrenerai1.x.workers.dev/me', { Accept: 'text/html' }), { NEW_ORIGIN: 'https://setlyfit.ru' });
ok('без зеркала — прежнее перенаправление', r.status === 302);

// развилка в настоящем браузере — уже с настоящей сетью
globalThis.fetch = realFetch;
if (!chromium) { console.log('\n(нет playwright — развилку в браузере не проверяю)'); }
else {
  console.log('развилка в браузере:');
  const serve = (port, handler) => new Promise((res) => { const s = http.createServer(handler); s.listen(port, () => res(s)); });
  const page200 = (body) => (req, res) => { res.writeHead(200, { 'content-type': 'text/html' }); res.end(body); };
  const mainUp = await serve(8961, (req, res) => { if (req.url.startsWith('/api/health')) { res.writeHead(200); return res.end('{}'); } page200('<p>main</p>')(req, res); });
  const mirror = await serve(8962, page200('<p>mirror</p>'));
  // старый адрес: развилка из воркера, «основной» — живой (8961) или мёртвый (8969, никто не слушает)
  // «висит»: соединение принимает, но не отвечает — как сеть, которая режет путь в Москву
  const hang = await serve(8968, () => { /* молчим */ });
  const entry = (mainOrigin) => serve({ '8961': 8963, '8969': 8964, '8968': 8965 }[mainOrigin.slice(-4)], async (req, res) => {
    const r = await w.fetch(new Request('http://127.0.0.1' + req.url, { headers: { Accept: 'text/html' } }), { NEW_ORIGIN: mainOrigin, MIRROR_ORIGIN: 'http://127.0.0.1:8962' });
    res.writeHead(r.status, Object.fromEntries(r.headers)); res.end(await r.text());
  });
  const e1 = await entry('http://127.0.0.1:8961');
  const e2 = await entry('http://127.0.0.1:8969');
  const e3 = await entry('http://127.0.0.1:8968');
  const browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM } : {});
  const hash = '#tgWebAppData=user%3D1%26hash%3Dx&tgWebAppVersion=8.0';
  const ctxB = await browser.newContext();
  const land = async (port, wait = 5000) => { const p = await ctxB.newPage(); await p.goto(`http://127.0.0.1:${port}/me?week=1${hash}`); await p.waitForTimeout(wait); const u = p.url(); await p.close(); return u; };
  const u1 = await land(8963);
  ok('основной отвечает — туда, без alt', u1 === `http://127.0.0.1:8961/me?week=1${hash}`, u1);
  const u2 = await land(8964);
  ok('основной молчит — в зеркало с alt=1, данные входа на месте', u2 === `http://127.0.0.1:8962/me?week=1&alt=1${hash}`, u2);
  const toMirror = `http://127.0.0.1:8962/me?week=1&alt=1${hash}`;
  const u3 = await land(8965, 4500);
  ok('основной висит — через 3,5 с в зеркало', u3 === toMirror, u3);
  const u4 = await land(8965, 700);
  ok('второе открытие — сразу в зеркало, без ожидания', u4 === toMirror, u4);
  await browser.close();
  for (const s of [mainUp, mirror, e1, e2, e3, hang]) { s.closeAllConnections?.(); s.close(); }
}
console.log(bad ? `\nПроблем: ${bad}` : '\nВоркер работает как задумано.');
process.exit(bad ? 1 : 0);
