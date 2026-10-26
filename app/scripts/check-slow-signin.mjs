/**
 * Вход на слабой сети (26.10.2026, «у людей бывает, что не грузит»): СОБРАННАЯ версия, открытая
 * «из Telegram» (данные входа в адресе, как их передаёт Telegram).
 *
 * Что проверяем:
 *   1. первые два запроса входа застревают (сеть телефона), третий проходит — приложение
 *      само входит, а на заставке видно «пробую ещё раз»;
 *   2. сервер трижды отвечает ошибкой — экран «Не удалось войти» с «Повторить», без слов про
 *      «бесплатный хостинг»; связь вернулась — «Повторить» впускает без перезагрузки страницы.
 *
 * Нужна РАБОЧАЯ сборка (VITE_API_MODE=live, как в deploy.sh): демо-сборка в сеть не ходит.
 * Кладём её отдельно, чтобы не трогать обычную dist:
 *   VITE_API_MODE=live pnpm --filter @fit/web exec vite build --outDir /tmp/setly-live --emptyOutDir
 *   CHECK_DIST=/tmp/setly-live node scripts/check-slow-signin.mjs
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

const DIST = process.env.CHECK_DIST ? path.resolve(process.env.CHECK_DIST) : path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'apps', 'web', 'dist');
if (!fs.existsSync(path.join(DIST, 'index.html'))) {
  console.error('Нет сборки — см. «Запуск» в начале файла');
  process.exit(2);
}
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.woff2': 'font/woff2', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.jpg': 'image/jpeg' };

const SESSION = {
  user: { id: 'u-check', displayName: 'Проверка', telegramUserId: '1', avatarFileId: null, telegramPhotoUrl: null },
  tenant: { id: '', name: '', type: 'solo_coach' },
  role: 'guest',
  sessionToken: 'check-token',
};

/**
 * Статика из dist и /api: mode(n) решает, что делать с n-м запросом входа —
 * 'hang' (не отвечать), 'fail' (502) или 'ok'. Остальные /api — пустой ответ.
 */
function serve(port, mode) {
  let n = 0;
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      const p = req.url.split('?')[0];
      if (p === '/api/auth/telegram') {
        n += 1;
        const m = mode(n);
        if (m === 'hang') return; // как застрявшая мобильная сеть: ни ответа, ни обрыва
        if (m === 'fail') { res.writeHead(502, { 'content-type': 'text/html' }); return res.end('<html>502 Bad Gateway</html>'); }
        res.writeHead(200, { 'content-type': 'application/json' });
        return res.end(JSON.stringify({ data: SESSION, error: null }));
      }
      if (p.startsWith('/api/')) {
        res.writeHead(200, { 'content-type': 'application/json' });
        return res.end(JSON.stringify({ data: null, error: null }));
      }
      const f = path.join(DIST, p === '/' ? 'index.html' : p);
      if (!f.startsWith(DIST) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) {
        res.writeHead(200, { 'content-type': 'text/html' });
        return res.end(fs.readFileSync(path.join(DIST, 'index.html')));
      }
      res.writeHead(200, { 'content-type': TYPES[path.extname(f)] ?? 'application/octet-stream' });
      res.end(fs.readFileSync(f));
    });
    srv.listen(port, () => resolve({ srv, count: () => n }));
  });
}

// данные входа Telegram в адресе — по ним приложение понимает, что открыто из Telegram
const initData = new URLSearchParams({ user: JSON.stringify({ id: 1, first_name: 'Проверка' }), auth_date: '1792700000', hash: 'check' }).toString();
const hash = `#tgWebAppData=${encodeURIComponent(initData)}&tgWebAppVersion=8.0&tgWebAppPlatform=ios`;

const browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM } : {});
let bad = 0;
const ok = (label, cond, extra = '') => {
  if (!cond) bad += 1;
  console.log(`  ${cond ? '✓' : '✗'} ${label}${extra ? ` — ${extra}` : ''}`);
};
const text = (page) => page.evaluate(() => document.body.innerText);
const inApp = (page) => page.evaluate(() => !document.getElementById('boot') && !document.querySelector('.boot-wrap') && !/Не удалось войти/.test(document.body.innerText));

console.log('застряли две попытки, третья прошла:');
{
  const s = await serve(8941, (n) => (n <= 2 ? 'hang' : 'ok'));
  const page = await (await browser.newContext({ viewport: { width: 390, height: 780 } })).newPage();
  await page.goto(`http://127.0.0.1:8941/${hash}`, { waitUntil: 'domcontentloaded' });
  let sawRetry = false;
  let entered = false;
  const t0 = Date.now();
  while (Date.now() - t0 < 35_000) {
    await page.waitForTimeout(500);
    if (/пробую ещё раз/.test(await text(page))) sawRetry = true;
    if (await inApp(page)) { entered = true; break; }
  }
  const sec = Math.round((Date.now() - t0) / 1000);
  ok('приложение само вошло', entered, `за ${sec} с, запросов входа: ${s.count()}`);
  ok('на заставке было «пробую ещё раз»', sawRetry);
  ok('без «бесплатного хостинга»', !/хостинг|просыпается/.test(await text(page)));
  await page.close();
  s.srv.close();
}

console.log('сервер трижды ответил ошибкой, потом связь вернулась:');
{
  let healed = false;
  const s = await serve(8942, () => (healed ? 'ok' : 'fail'));
  const page = await (await browser.newContext({ viewport: { width: 390, height: 780 } })).newPage();
  await page.goto(`http://127.0.0.1:8942/${hash}`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => /Не удалось войти/.test(document.body.innerText), null, { timeout: 15_000 }).catch(() => {});
  const err = await text(page);
  ok('экран «Не удалось войти»', /Не удалось войти/.test(err), `попыток: ${s.count()}`);
  ok('три попытки до ошибки', s.count() === 3);
  ok('подсказка про связь, без «просыпается»', /слабый интернет/.test(err) && !/просыпается|хостинг/.test(err));
  healed = true;
  let reloaded = false;
  page.on('framenavigated', (f) => { if (f === page.mainFrame()) reloaded = true; });
  await page.getByRole('button', { name: 'Повторить' }).click().catch(() => {});
  let entered = false;
  for (let i = 0; i < 20 && !entered; i += 1) { await page.waitForTimeout(500); entered = await inApp(page); }
  ok('«Повторить» впускает', entered);
  ok('без перезагрузки страницы', !reloaded);
  await page.close();
  s.srv.close();
}

await browser.close();
console.log(bad === 0 ? '\nВход на слабой сети работает.' : `\nПроблем: ${bad}`);
process.exit(bad === 0 ? 0 : 1);
