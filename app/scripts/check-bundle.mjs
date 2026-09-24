/**
 * Проверка СОБРАННОЙ версии: запускается ли она вообще.
 *
 * Зачем отдельно от остальных проверок: check:layout и check:contrast гоняют
 * dev-сервер, а он отдаёт исходники по одному файлу и ничего не режет на куски.
 * Целый класс поломок виден только в сборке — например, разъехавшийся порядок
 * кусков: приложение падает с «Cannot read properties of undefined (reading
 * createContext)» ещё до отрисовки. В dev всё зелено, у пользователя — заставка
 * навсегда. Именно так я сам чуть не выложил сломанную сборку.
 *
 * Что проверяем:
 *   1. React смонтировался (заставка из index.html исчезла);
 *   2. при загрузке не было ни одной ошибки страницы;
 *   3. приложение пережило обрыв закачки кода и загрузилось со второй попытки.
 *
 * Запуск (dev-сервер НЕ нужен, нужна свежая сборка):
 *   pnpm --filter @fit/web build
 *   node scripts/check-bundle.mjs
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

/**
 * Синтаксис, которого нет в старых webview Telegram (цель сборки — safari13/chrome80).
 * esbuild не умеет понижать lookbehind в регулярках: он просто кладёт его в бандл,
 * и на iOS до 16.4 весь модуль падает с SyntaxError ещё до первого экрана —
 * белый лист без шанса поймать ошибку. Ищем это в собранном коде.
 */
{
  const assets = path.join(DIST, 'assets');
  const bad = [];
  for (const f of fs.readdirSync(assets).filter((n) => n.endsWith('.js'))) {
    const code = fs.readFileSync(path.join(assets, f), 'utf8');
    if (/\(\?<[=!]/.test(code)) bad.push(`${f}: lookbehind (?<= / (?<! в регулярке — не работает на iOS < 16.4`);
  }
  if (bad.length) {
    for (const b of bad) console.error('  ✗ ' + b);
    process.exit(1);
  }
  console.log('Синтаксис бандла совместим со старыми iPhone.');
}

const TYPES = {
  '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html',
  '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.json': 'application/json',
  '.webmanifest': 'application/manifest+json', '.png': 'image/png',
};

/**
 * Статика из dist. Если dropFirst=true — первый запрос за кодом приложения
 * обрывается, как это делает нестабильная мобильная сеть.
 */
function serve(port, dropFirst) {
  let dropped = false;
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      const p = req.url.split('?')[0];
      if (dropFirst && !dropped && /^\/assets\/index-.*\.js$/.test(p)) {
        dropped = true;
        res.destroy();
        return;
      }
      const f = path.join(DIST, p === '/' ? 'index.html' : p);
      if (!f.startsWith(DIST) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) {
        // как SPA-фолбэк в воркере: неизвестные пути отдают оболочку
        res.writeHead(200, { 'content-type': 'text/html' });
        return res.end(fs.readFileSync(path.join(DIST, 'index.html')));
      }
      res.writeHead(200, { 'content-type': TYPES[path.extname(f)] ?? 'application/octet-stream' });
      res.end(fs.readFileSync(f));
    });
    srv.listen(port, () => resolve(srv));
  });
}

/** Возвращает {mounted, errors} после ожидания waitMs. */
async function load(browser, port, waitMs) {
  const page = await (await browser.newContext({ viewport: { width: 390, height: 780 } })).newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'domcontentloaded' }).catch(() => {});
  await page.waitForTimeout(waitMs);
  const mounted = await page.evaluate(() => !document.getElementById('boot'));
  await page.close();
  return { mounted, errors };
}

const browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM } : {});
let bad = 0;

const clean = await serve(8931, false);
const normal = await load(browser, 8931, 4000);
clean.close();
if (normal.mounted) console.log('Сборка запускается.');
else { bad += 1; console.log('Сборка НЕ запускается: заставка так и осталась.'); }
// ошибку загрузки картинки/медиа сюда не относим — интересуют падения кода
const fatal = normal.errors.filter((e) => !/Failed to load resource/i.test(e));
if (fatal.length) {
  bad += 1;
  console.log('Ошибки при запуске:');
  for (const e of fatal.slice(0, 5)) console.log('   ' + e);
} else {
  console.log('Ошибок при запуске нет.');
}

const flaky = await serve(8932, true);
const retried = await load(browser, 8932, 9000);
flaky.close();
if (retried.mounted) console.log('Обрыв закачки кода — приложение переоткрывает и запускается.');
else { bad += 1; console.log('Обрыв закачки кода — приложение НЕ восстановилось.'); }

await browser.close();
console.log(bad === 0 ? '\nСобранная версия здорова.' : `\nПроблем: ${bad}`);
process.exit(bad === 0 ? 0 : 1);
