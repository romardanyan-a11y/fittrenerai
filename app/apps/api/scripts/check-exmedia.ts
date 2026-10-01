/**
 * Проверка: медиа упражнений на своём сервере (exmedia.ts) — анимация и рисунок
 * скачиваются один раз и дальше отдаются с диска; лишнее и «../» — 404.
 *
 *   DATABASE_URL=postgresql://…localhost:5544/… pnpm check:exmedia
 *
 * Нужен интернет (jsDelivr или GitHub). База нужна только чтобы сервер стартовал —
 * в неё ничего не пишется.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'exmedia-'));
process.env.NODE_ENV ||= 'development';
process.env.PORT = '8813';
process.env.EXMEDIA_DIR = dir;
process.env.TRUST_PROXY = '1';
process.env.TELEGRAM_BOT_TOKEN = 'local-fake-token';
delete process.env.TELEGRAM_NEW_BOT_TOKEN;
delete process.env.ANTHROPIC_API_KEY;
await import('../src/server.js');
await new Promise((r) => setTimeout(r, 1500));
const base = 'http://127.0.0.1:8813';

let failed = 0;
const expect = (label: string, actual: unknown, want: unknown) => {
  const okk = JSON.stringify(actual) === JSON.stringify(want);
  if (!okk) failed += 1;
  console.log(`  ${okk ? '✓' : '✗'} ${label}: ${JSON.stringify(actual)}${okk ? '' : ` (ожидали ${JSON.stringify(want)})`}`);
};
const get = async (p: string) => {
  const t = Date.now();
  const r = await fetch(base + p);
  const body = Buffer.from(await r.arrayBuffer());
  return { status: r.status, type: r.headers.get('content-type'), csp: r.headers.get('content-security-policy'), size: body.length, ms: Date.now() - t, head: body.subarray(0, 6).toString('latin1') };
};

try {
  const first = await get('/exmedia/xdb/0V2YQjW.gif');
  expect('анимация ExerciseDB: скачана и отдана гифкой', [first.status, first.type, first.head.startsWith('GIF8')], [200, 'image/gif', true]);
  expect('  легла в кэш на диске', fs.existsSync(path.join(dir, 'xdb', '0V2YQjW.gif')), true);
  const again = await get('/exmedia/xdb/0V2YQjW.gif');
  expect('  второй раз — с диска, тот же файл', [again.status, again.size === first.size], [200, true]);
  console.log(`    (первый раз ${first.ms} мс, второй ${again.ms} мс, ${Math.round(first.size / 1024)} КБ)`);

  const ek = await get('/exmedia/ek/0001/relaxation');
  expect('рисунок Everkinetic — svg с запретом скриптов', [ek.status, ek.type, Boolean(ek.csp?.includes('sandbox'))], [200, 'image/svg+xml', true]);

  expect('несуществующая анимация — 404', (await get('/exmedia/xdb/Zzzz9999.gif')).status, 404);
  expect('чужое расширение — 404', (await get('/exmedia/xdb/0V2YQjW.svg')).status, 404);
  expect('«../» в пути — 404', (await get('/exmedia/frame/..%2F..%2Fetc/0')).status, 404);
  expect('неизвестный вид — 404', (await get('/exmedia/zzz/1')).status, 404);
  expect('своё видео без EXERCISE_MEDIA_BASE_URL — 404', (await get('/exmedia/v/abc')).status, 404);
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}

console.log(failed ? `\nПРОБЛЕМ: ${failed}` : '\nМедиа упражнений на своём сервере работают.');
process.exit(failed ? 1 : 0);
