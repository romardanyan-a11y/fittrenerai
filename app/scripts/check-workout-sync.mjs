/**
 * Завершение тренировки на слабой сети (ремонт ветки F2, 04.11.2026): фоновая отправка отметок и
 * завершение не должны идти разом, иначе новые подходы на сервере задваиваются.
 *
 * Что проверяем в браузере, подменяя ответы сети в демо-API:
 *   1. фоновая отправка висит, нажали «Завершить тренировку», она падает с NETWORK_ERROR: пока идёт
 *      завершение, второй отправки нет — ни по таймеру 30 с, ни по «сеть вернулась», ни от правки
 *      подхода, ни при сворачивании;
 *   2. завершение упало по сети: фоновая отправка снова работает; сеть вернулась, и повтор
 *      завершения идёт один раз, даже если событие «online» пришло дважды.
 *
 * Запуск (демо-сервер уже идёт, новый не нужен):
 *   PLAYWRIGHT_CHROMIUM="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" \
 *   PLAYWRIGHT_MODULE="$(npm root -g)/playwright/index.mjs" node scripts/check-workout-sync.mjs
 * Код возврата 1, если сценарий не прошёл.
 */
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

const BASE = process.env.CHECK_LAYOUT_URL ?? 'http://127.0.0.1:5173';
const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM ?? undefined });
const failures = [];
const expect = (ok, what, got) => {
  console.log(`${ok ? 'да ' : 'НЕТ'} ${what}${ok ? '' : ` — получили ${JSON.stringify(got)}`}`);
  if (!ok) failures.push(what);
};

/** Открывает тренировку Анны, отмечает все подходы и подменяет сеть. */
async function openWorkout() {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log('ошибка на странице:', e.message));
  // ждать настоящие 6 и 30 с незачем: таймеры фоновой отправки в 20–40 раз короче
  await page.addInitScript(() => {
    const original = window.setTimeout.bind(window);
    window.setTimeout = (fn, ms, ...rest) => original(fn, ms === 6000 ? 200 : ms === 30000 ? 800 : ms, ...rest);
  });
  await page.goto(`${BASE}/clients/cl_anna?mock=coach`);
  await page.getByRole('button', { name: /^Начать тренировку/ }).first().click({ timeout: 15000 });
  await page.waitForURL(/\/workout/, { timeout: 15000 });
  await page.waitForTimeout(800);
  await page.evaluate(async () => {
    const find = (part) => performance.getEntriesByType('resource').map((r) => r.name).find((n) => n.includes(part));
    const { mockApi } = await import(find('/src/api/mock.ts'));
    const { useWorkout } = await import(find('/src/store/workout.ts'));
    const net = { log: [], syncGate: null, saveGate: null, saveFails: false };
    window.__net = net;
    window.__workout = useWorkout;
    const gate = () => { let open; const wait = new Promise((r) => { open = r; }); return { wait, open }; };
    window.__gate = gate;
    const { syncWorkout, saveWorkout, completeWorkout } = mockApi;
    mockApi.syncWorkout = async (w, o) => {
      net.log.push('sync');
      if (net.syncGate) { const g = net.syncGate; net.syncGate = null; const failed = await g.wait; if (failed) throw new Error('NETWORK_ERROR'); }
      return syncWorkout.call(mockApi, w, o);
    };
    mockApi.saveWorkout = async (w) => {
      net.log.push('save');
      if (net.saveGate) await net.saveGate.wait;
      if (net.saveFails) throw new Error('NETWORK_ERROR');
      return saveWorkout.call(mockApi, w);
    };
    mockApi.completeWorkout = async (id, o) => { net.log.push('complete'); return completeWorkout.call(mockApi, id, o); };
  });
  return { ctx, page };
}

const markAll = (page) => page.evaluate(() => {
  const s = window.__workout.getState();
  for (const ex of s.workout.exercises) for (const st of ex.sets) if (!st.done) window.__workout.getState().toggleSetDone(ex.id, st.id);
});
const net = (page) => page.evaluate(() => window.__net.log);
// первые 0,8 с кнопка не срабатывает: защита от второго касания по галочке
const pressFinish = async (page) => { await page.waitForTimeout(900); await page.getByRole('dialog', { name: 'Тренировка' }).getByRole('button', { name: 'Завершить тренировку', exact: true }).click({ timeout: 10000 }); };

// 1. Завершение идёт — фоновой отправки нет
{
  const { ctx, page } = await openWorkout();
  await page.evaluate(() => { window.__net.syncGate = window.__gate(); window.__net.saveGate = window.__gate(); window.__heldSync = window.__net.syncGate; });
  await markAll(page);
  await page.waitForFunction(() => window.__net.log.includes('sync'), null, { timeout: 5000 });
  await pressFinish(page);
  await page.waitForTimeout(100);
  // отправка, что шла, падает по сети, пока завершение её ждёт: дальше идёт сохранение
  await page.evaluate(() => window.__heldSync.open(true));
  await page.waitForFunction(() => window.__net.log.includes('save'), null, { timeout: 5000 });
  // пока сохранение висит: таймер после сбоя (30 с → 0,8 с), «сеть вернулась», правка подхода, сворачивание
  await page.evaluate(() => {
    window.dispatchEvent(new Event('online'));
    const w = window.__workout.getState().workout;
    const ex = w.exercises[0];
    window.__workout.getState().setSetWeight(ex.id, ex.sets[0].id, (ex.sets[0].weight || 0) + 2.5);
    window.dispatchEvent(new Event('pagehide'));
  });
  await page.waitForTimeout(1600);
  const during = await net(page);
  expect(during.filter((x) => x === 'sync').length === 1, 'пока идёт завершение, второй фоновой отправки нет', during);
  await page.evaluate(() => window.__net.saveGate.open());
  await page.waitForFunction(() => window.__net.log.includes('complete'), null, { timeout: 5000 });
  await page.waitForTimeout(1200);
  const after = await net(page);
  expect(after.filter((x) => x === 'sync').length === 1, 'после удачного завершения фоновых отправок нет', after);
  expect(after.filter((x) => x === 'complete').length === 1, 'завершение ушло один раз', after);
  await ctx.close();
}

// 2. Завершение упало — фоновая отправка снова работает, повтор один
{
  const { ctx, page } = await openWorkout();
  await page.evaluate(() => { window.__net.saveFails = true; });
  await markAll(page);
  await page.waitForFunction(() => window.__net.log.includes('sync'), null, { timeout: 5000 });
  await pressFinish(page);
  await page.waitForFunction(() => window.__net.log.includes('save'), null, { timeout: 5000 });
  await page.getByText('Нет связи', { exact: false }).first().waitFor({ timeout: 5000 });
  const failedAt = (await net(page)).length;
  await page.waitForTimeout(1200);
  const later = (await net(page)).slice(failedAt);
  expect(later.includes('sync'), 'завершение не удалось: фоновая отправка снова идёт', later);
  // сеть вернулась, событие пришло дважды: повтор завершения один
  await page.evaluate(() => {
    window.__net.saveFails = false;
    window.__net.saveGate = window.__gate();
    window.__heldSave = window.__net.saveGate;
    window.dispatchEvent(new Event('online'));
  });
  await page.waitForFunction(() => window.__net.log.filter((x) => x === 'save').length >= 2, null, { timeout: 5000 });
  await page.waitForTimeout(150);
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await page.waitForTimeout(300);
  await page.evaluate(() => { window.__heldSave.open(); window.__net.saveGate = null; });
  await page.waitForFunction(() => window.__net.log.includes('complete'), null, { timeout: 5000 });
  await page.waitForTimeout(600);
  const end = await net(page);
  expect(end.filter((x) => x === 'complete').length === 1, 'повтор завершения ушёл один раз', end);
  expect(end.filter((x) => x === 'save').length === 2, 'сохранение: первое упавшее и один повтор', end);
  await ctx.close();
}

await browser.close();
if (failures.length) {
  console.error(`\nНе прошло: ${failures.length}`);
  process.exit(1);
}
console.log('\nСценарий прошёл');
