/**
 * Проверка старта: приложение не должно зависеть от чужих серверов.
 *
 * Зачем: мини-апп открывался чёрным окном. Причина оказалась не в коде экранов,
 * а в двух строчках <head>: ссылка на fonts.googleapis.com и <script> на
 * telegram.org. Обе блокируют отрисовку — пока запрос висит, браузер не рисует
 * НИЧЕГО. В России оба домена отвечают через раз, и в webview Telegram это
 * давало пустой экран без единого сообщения.
 *
 * Что проверяем:
 *   1. при загрузке страницы нет запросов на посторонние домены;
 *   2. что-то нарисовано в первые секунды — заставка, а не пустота.
 *
 * Запуск:
 *   pnpm dev:web            # в соседнем терминале
 *   node scripts/check-boot.mjs
 *
 * Код возврата 1 при нарушении — годится для CI.
 */
let chromium;
for (const source of ['playwright', process.env.PLAYWRIGHT_MODULE].filter(Boolean)) {
  try {
    const mod = await import(source);
    // при импорте по пути к файлу именованных экспортов нет — playwright отдаёт всё
    // через default; раньше проверка из-за этого «не находила» установленный браузер
    chromium = mod.chromium ?? mod.default?.chromium;
    if (chromium) break;
  } catch {
    /* пробуем следующий источник */
  }
}
if (!chromium) {
  console.error(
    'Нужен playwright. Проще всего: cd app && pnpm add -D playwright\n' +
      'Если он стоит глобально — путь к модулю передайте через PLAYWRIGHT_MODULE,\n' +
      'а путь к браузеру (если он не рядом) — через PLAYWRIGHT_CHROMIUM.',
  );
  process.exit(2);
}

const BASE = process.env.CHECK_LAYOUT_URL ?? 'http://127.0.0.1:5173';
const CHROME = process.env.PLAYWRIGHT_CHROMIUM ?? undefined;

/** Без запущенного dev-сервера проверка молча «проходила» — это ложное «чисто». */
async function requireServer(base) {
  try {
    const res = await fetch(base, { signal: AbortSignal.timeout(5000) });
    if (!res.ok) throw new Error(String(res.status));
  } catch {
    console.error(`Не отвечает ${base} — запустите dev-сервер: pnpm dev:web`);
    process.exit(2);
  }
}
await requireServer(BASE);

const OWN = new URL(BASE).host;
const browser = await chromium.launch(CHROME ? { executablePath: CHROME } : {});
const page = await (await browser.newContext({ viewport: { width: 390, height: 780 } })).newPage();

const foreign = new Map(); // домен → что именно с него тянули
page.on('request', (r) => {
  const url = new URL(r.url());
  if (url.host === OWN || url.protocol === 'data:' || url.protocol === 'blob:') return;
  if (!foreign.has(url.host)) foreign.set(url.host, `${r.resourceType()} ${url.pathname}`);
});

await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
// заставка обязана быть видна сразу; ждём чуть-чуть только на разбор HTML
await page.waitForTimeout(400);
const painted = await page.evaluate(() => document.body.innerText.trim().length);

let bad = 0;
if (foreign.size) {
  bad += foreign.size;
  console.log('Старт зависит от чужих доменов:');
  for (const [host, what] of foreign) console.log(`   ${host} — ${what}`);
  console.log('   Так делать нельзя: пока такой запрос висит, экран пустой.');
  console.log('   Шрифты кладите к себе (scripts/build-fonts.mjs), SDK берите из бандла.');
} else {
  console.log('Внешних запросов при старте нет.');
}

if (painted === 0) {
  bad += 1;
  console.log('Через 400 мс на экране пусто — заставки в index.html нет или она сломана.');
} else {
  console.log('Заставка появляется сразу.');
}

await browser.close();
console.log(bad === 0 ? '\nСтарт не зависит ни от кого постороннего.' : `\nПроблем: ${bad}`);
process.exit(bad === 0 ? 0 : 1);
