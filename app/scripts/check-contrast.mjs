/**
 * Проверка контраста текста — обе темы, по формуле WCAG, а не на глаз.
 *
 * Зачем: светлую тему в приложении никто не открывал, и в ней 171 подпись
 * не дотягивала до нормы (мелкий серый — 2.9:1, акцент вольт как текст — 1.6:1).
 * В тёмной было тише, но тоже мимо: 3.1:1 на приподнятых карточках.
 *
 * Норма: 4.5:1 для обычного текста, 3:1 для крупного (24px+ или 18.7px+ жирный).
 * Элементы поверх градиента (аватары) пропускаются — там фон не вычислить.
 *
 * Запуск:
 *   pnpm dev:web              # в соседнем терминале, MOCK-режим
 *   node scripts/check-contrast.mjs           # обе темы
 *   node scripts/check-contrast.mjs light     # только светлая
 *
 * Код возврата 1, если что-то не дотягивает — годится для CI.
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
  } catch (e) {
    console.error(`Не отвечает ${base} — запустите dev-сервер: pnpm dev:web`);
    process.exit(2);
  }
}
await requireServer(BASE);

const THEMES = process.argv.slice(2).filter((a) => a === 'light' || a === 'dark');
// Цвет акцента выбирается в «Я → Оформление»; каждая палитра обязана держать контраст
// в обеих темах. Аргумент --accent=sky проверит только её.
const ALL_ACCENTS = ['volt', 'sky', 'iris', 'graphite'];
const ACCENT_ARG = process.argv.slice(2).find((a) => a.startsWith('--accent='))?.slice('--accent='.length);
const ACCENTS = ACCENT_ARG ? [ACCENT_ARG] : ALL_ACCENTS;

const ROUTES = [
  '/today',
  '/clients',
  '/schedule',
  '/profile',
  '/me',
  '/me/progress',
  '/me/nutrition',
  '/clients/cl_anna',
  // разделы карточки клиента — вкладками (адрес хранит открытый раздел)
  '/clients/cl_anna?tab=progress',
  '/clients/cl_anna?tab=nutrition',
  '/clients/cl_anna?tab=notes',
  '/clients/cl_anna/workout',
  '/group-workout',
];

function collect() {
  const parse = (c) => {
    const m = c.match(/rgba?\(([^)]+)\)/);
    if (!m) return null;
    const [r, g, b, a = 1] = m[1].split(',').map(Number);
    return { r, g, b, a };
  };
  const lum = ({ r, g, b }) => {
    const f = (v) => {
      v /= 255;
      return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    };
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  };
  const flatten = (fg, bg) => ({
    r: fg.r * fg.a + bg.r * (1 - fg.a),
    g: fg.g * fg.a + bg.g * (1 - fg.a),
    b: fg.b * fg.a + bg.b * (1 - fg.a),
    a: 1,
  });
  /** null — если по пути встретился градиент: контраст поверх него не посчитать. */
  const bgOf = (el) => {
    const r = el.getBoundingClientRect();
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    for (let n = el, child = null; n; child = n, n = n.parentElement) {
      // Подложка-слой под текстом (подсветка активной вкладки, бегунок переключателя) —
      // соседний элемент с position: absolute раньше по DOM: рисуется под текстом, но
      // его предком не является, и подъём по родителям её не видел. Пока панель вкладок
      // была полупрозрачной, её подписи проверка пропускала; стала непрозрачной — сверяла
      // тёмную подпись активной вкладки с панелью, а не со светлой подсветкой под ней.
      if (child) {
        for (const sib of n.children) {
          if (sib === child) break;
          const ss = getComputedStyle(sib);
          if (ss.position !== 'absolute' || ss.display === 'none' || ss.visibility === 'hidden' || Number(ss.opacity) < 0.9) continue;
          const sr = sib.getBoundingClientRect();
          if (cx < sr.left || cx > sr.right || cy < sr.top || cy > sr.bottom) continue;
          if (ss.backgroundImage && ss.backgroundImage !== 'none') return null;
          const sc = parse(ss.backgroundColor);
          if (sc && sc.a > 0.9) return sc;
        }
      }
      const cs = getComputedStyle(n);
      if (cs.backgroundImage && cs.backgroundImage !== 'none') return null;
      const c = parse(cs.backgroundColor);
      if (c && c.a > 0.9) return c;
    }
    return { r: 255, g: 255, b: 255, a: 1 };
  };

  const out = [];
  for (const el of document.querySelectorAll('body *')) {
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden') continue;
    // берём только элементы с собственным текстом, иначе один и тот же текст
    // посчитается на каждом уровне вложенности
    const own = [...el.childNodes]
      .filter((n) => n.nodeType === 3 && n.textContent.trim())
      .map((n) => n.textContent.trim())
      .join(' ');
    if (!own) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 4 || r.height < 4) continue;

    const fg = parse(cs.color);
    if (!fg) continue;
    const bg = bgOf(el);
    if (!bg) continue;

    const l1 = lum(flatten(fg, bg));
    const l2 = lum(bg);
    const ratio = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
    const size = parseFloat(cs.fontSize);
    const large = size >= 24 || (size >= 18.66 && Number(cs.fontWeight) >= 700);
    const need = large ? 3 : 4.5;
    if (ratio < need) {
      out.push({
        text: own.slice(0, 30),
        ratio: Math.round(ratio * 100) / 100,
        need,
        size,
        color: cs.color,
        bg: `rgb(${Math.round(bg.r)},${Math.round(bg.g)},${Math.round(bg.b)})`,
      });
    }
  }
  return out;
}

const browser = await chromium.launch(CHROME ? { executablePath: CHROME } : {});
let total = 0;

for (const accent of ACCENTS) for (const theme of THEMES.length ? THEMES : ['dark', 'light']) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  // Кнопки темы в шапке больше нет (тема — во вкладке «Я»), поэтому тему задаём
  // так же, как её помнит приложение, — ключом в localStorage до старта страницы.
  await context.addInitScript(([t, a]) => {
    try { localStorage.setItem('fit-theme', t); localStorage.setItem('fit-accent', a); } catch { /* хранилище недоступно */ }
  }, [theme, accent]);
  const page = await context.newPage();
  await page.goto(BASE + '/clients', { waitUntil: 'networkidle' });
  await page.waitForTimeout(1200);
  const current = await page.evaluate(() => document.documentElement.getAttribute('data-theme'));
  const curAccent = await page.evaluate(() => document.documentElement.getAttribute('data-accent') ?? 'volt');
  if (curAccent !== accent) {
    console.log(`Не удалось включить акцент ${accent} (на странице ${curAccent}) — проверка недостоверна`);
    process.exit(2);
  }
  if (current !== theme) {
    console.log(`Не удалось включить тему ${theme} (на странице ${current}) — проверка недостоверна`);
    process.exit(2);
  }

  let problems = 0;
  for (const route of ROUTES) {
    await page.goto(BASE + route, { waitUntil: 'networkidle' }).catch(() => {});
    await page.waitForTimeout(900);
    const bad = await page.evaluate(collect);
    const seen = new Set();
    const uniq = bad.filter((x) => {
      const key = x.text + x.color;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    if (uniq.length) {
      problems += uniq.length;
      console.log(`\n${theme} · ${accent} · ${route}`);
      for (const x of uniq.slice(0, 8)) console.log('   ', JSON.stringify(x));
    }
  }
  console.log(`${theme} · ${accent}: слабый контраст у ${problems} мест`);
  total += problems;
  await page.close();
  await context.close();
}

await browser.close();
console.log(total === 0 ? '\nКонтраст в норме в обеих темах и во всех цветах акцента.' : `\nВсего: ${total}`);
process.exit(total === 0 ? 0 : 1);
