/**
 * Проверка запуска ВНУТРИ ВЛОЖЕННОГО ОКНА с чужого домена — как в Telegram Web.
 *
 * Зачем отдельно: Telegram Web (в браузере, а не отдельным приложением) открывает
 * мини-апп в iframe на web.telegram.org. Для браузера наш код там — «сторонний»,
 * и правила другие: доступ к localStorage, кэшам и service worker'ам может быть
 * запрещён, причём бросает САМО обращение к свойству, а не вызов метода.
 *
 * Такое исключение на верхнем уровне модуля убивает приложение до монтирования
 * React — экран остаётся на заставке навсегда. Ни одна проверка этого не видела:
 * check:bundle грузит страницу напрямую, где хранилище доступно.
 *
 * Что проверяем — в трёх режимах, и все три обязаны запускаться:
 *   1. вложенное окно с чужого домена;
 *   2. то же, но обращение к localStorage бросает;
 *   3. то же, но бросают ещё и caches с serviceWorker.
 *
 * Запуск (нужна свежая сборка, dev-сервер не нужен):
 *   pnpm --filter @fit/web build
 *   node scripts/check-embedded.mjs
 *
 * Код возврата 1 при любой неудаче — годится для CI.
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

let chromium;
for (const source of ['playwright', process.env.PLAYWRIGHT_MODULE].filter(Boolean)) {
  try {
    const mod = await import(source);
    chromium = mod.chromium ?? mod.default?.chromium;
    if (chromium) break;
  } catch {
    /* пробуем следующий источник */
  }
}
if (!chromium) {
  console.error('Нужен playwright — см. комментарий в scripts/check-layout.mjs.');
  process.exit(2);
}

const DIST = path.resolve(fileURLToPath(import.meta.url), '../../apps/web/dist');
if (!fs.existsSync(path.join(DIST, 'index.html'))) {
  console.error(`Нет сборки в ${DIST} — сначала: pnpm --filter @fit/web build`);
  process.exit(2);
}

const TYPES = {
  '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html',
  '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.json': 'application/json',
  '.webmanifest': 'application/manifest+json', '.png': 'image/png',
};

const APP_PORT = 8941;
const HOST_PORT = 8942;

function serveApp() {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      const p = req.url.split('?')[0];
      const f = path.join(DIST, p === '/' ? 'index.html' : p);
      if (!f.startsWith(DIST) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) {
        res.writeHead(200, { 'content-type': 'text/html' });
        return res.end(fs.readFileSync(path.join(DIST, 'index.html')));
      }
      res.writeHead(200, { 'content-type': TYPES[path.extname(f)] ?? 'application/octet-stream' });
      res.end(fs.readFileSync(f));
    });
    srv.listen(APP_PORT, () => resolve(srv));
  });
}

/** Страница-хозяин на ДРУГОМ порту: для браузера это другой источник, как web.telegram.org. */
function serveHost() {
  // sandbox примерно как у Telegram Web
  const page = `<!doctype html><meta charset="utf-8"><title>host</title>
<body style="margin:0">
<iframe id="app" src="http://127.0.0.1:${APP_PORT}/"
  style="width:390px;height:780px;border:0"
  sandbox="allow-scripts allow-same-origin allow-forms allow-modals allow-popups"
  allow="clipboard-write"></iframe>`;
  return new Promise((resolve) => {
    const srv = http.createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end(page);
    });
    srv.listen(HOST_PORT, () => resolve(srv));
  });
}

/**
 * Запрещает хранилища так же, как это делает браузер в стороннем окне:
 * бросает при обращении к СВОЙСТВУ, а не при вызове метода.
 */
function denyScript(what) {
  return `(${((list) => {
    for (const name of list) {
      try {
        Object.defineProperty(window, name, {
          configurable: true,
          get() { throw new DOMException('Access denied', 'SecurityError'); },
        });
      } catch { /* переопределить не вышло — не страшно */ }
    }
  }).toString()})(${JSON.stringify(what)})`;
}

const CASES = [
  { name: 'вложенное окно с чужого домена', deny: [] },
  { name: '+ localStorage запрещён', deny: ['localStorage'] },
  { name: '+ caches и serviceWorker запрещены', deny: ['localStorage', 'caches'] },
];

const app = await serveApp();
const host = await serveHost();
const browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM } : {});
let bad = 0;

for (const c of CASES) {
  const ctx = await browser.newContext({ viewport: { width: 420, height: 820 } });
  if (c.deny.length) await ctx.addInitScript(denyScript(c.deny));
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`http://127.0.0.1:${HOST_PORT}/`, { waitUntil: 'domcontentloaded' }).catch(() => {});
  await page.waitForTimeout(5000);

  const frame = page.frames().find((f) => f.url().includes(`:${APP_PORT}`));
  const mounted = frame ? await frame.evaluate(() => !document.getElementById('boot')).catch(() => false) : false;
  const fatal = errors.filter((e) => !/Failed to load resource/i.test(e));

  if (mounted && !fatal.length) {
    console.log(`  ✓ ${c.name}`);
  } else {
    bad += 1;
    console.log(`  ✗ ${c.name}${mounted ? '' : ' — заставка так и осталась'}`);
    for (const e of fatal.slice(0, 3)) console.log(`      ${e}`);
  }

  // Не только старт: экран тренировки и режим зала тоже читают настройки из
  // хранилища (вид «лист/карточки», режим зала). Прямое обращение к localStorage
  // там роняло бы экран целиком — ровно в стороннем окне Telegram Web.
  // Экраны есть только у вошедшего: демо-сборка входит сама, а боевая (её
  // проверяет воркфлоу выкладки) без сервера и Telegram остаётся на «Не удалось
  // войти» — там этот шаг пропускаем, а не считаем провалом.
  const signedIn = mounted && frame
    ? await frame.evaluate(() => !!document.querySelector('.tab-bar')).catch(() => false)
    : false;
  if (mounted && c.deny.includes('localStorage') && !signedIn) {
    console.log(`  – ${c.name}: экраны после входа не проверяются (сборка без демо-режима, входа нет)`);
  }
  if (mounted && c.deny.includes('localStorage') && signedIn) {
    errors.length = 0;
    await page.evaluate((port) => { document.getElementById('app').src = `http://127.0.0.1:${port}/clients/cl_anna/workout`; }, APP_PORT);
    await page.waitForTimeout(4000);
    const wf = page.frames().find((f) => f.url().includes('/workout'));
    const opened = wf ? await wf.evaluate(() => {
      const gymBtn = [...document.querySelectorAll('button')].find((b) => b.textContent.trim().startsWith('Режим зала'));
      gymBtn?.click();
      return !!gymBtn;
    }).catch(() => false) : false;
    await page.waitForTimeout(1200);
    const gymShown = wf ? await wf.evaluate(() => !!document.querySelector('[aria-label="Режим зала"]')).catch(() => false) : false;
    const wErrors = errors.filter((e) => !/Failed to load resource/i.test(e));
    if (opened && gymShown && !wErrors.length) {
      console.log(`  ✓ ${c.name}: экран тренировки и режим зала`);
    } else {
      bad += 1;
      console.log(`  ✗ ${c.name}: экран тренировки${opened ? '' : ' не открылся'}${gymShown ? '' : ', режим зала не показался'}`);
      for (const e of wErrors.slice(0, 3)) console.log(`      ${e}`);
    }
  }
  await ctx.close();
}

await browser.close();
app.close();
host.close();
console.log(bad === 0 ? '\nВ стороннем окне приложение запускается.' : `\nПроблем: ${bad}`);
process.exit(bad === 0 ? 0 : 1);
