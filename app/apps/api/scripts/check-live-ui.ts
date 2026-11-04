/**
 * Живой прогон в браузере: веб в рабочем режиме против настоящего сервера и базы.
 *
 * Зачем: демо-режим (mock) и проверки сервера по отдельности не видят расхождений
 * между ними. Так нашлась гонка при входе по приглашению: два входа разом заводили
 * клиента дважды (у тренера в списке — две карточки) или падали с 500.
 *
 * Сценарий — как у живых людей: новый тренер; по его приглашению приходит новый клиент
 * и проходит анкету с привычками; тренер ставит формат занятий, план питания и
 * программу мастером; клиент отмечает плохое самочувствие (веса легче), делает подход
 * (подсказка), выходит — остальное уходит в «Добить»; видит норму от тренера; тренер
 * ставит программу в расписание — со следующего несделанного дня.
 *
 *   DATABASE_URL=postgresql://…localhost:5544/… PLAYWRIGHT_MODULE=… pnpm check:live-ui
 *   PLAYWRIGHT_CHROMIUM — путь к браузеру, если он не рядом с playwright
 *   LIVE_UI_SHOTS=папка — сохранить снимки экранов по шагам
 *
 * Сервер поднимается здесь же (ненастоящий токен бота, без ИИ), веб — vite в рабочем
 * режиме. ⚠️ Создаёт и удаляет свои записи — не запускайте на боевой базе.
 */
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { prisma } from '@fit/db';

process.env.NODE_ENV ||= 'development';
const PORT = 8797;
const WEB_PORT = 5181;
process.env.PORT = String(PORT);
process.env.TELEGRAM_BOT_TOKEN = 'local-fake-token';
delete process.env.MEDIA_CHAT_ID;
delete process.env.ANTHROPIC_API_KEY;

let chromium: any;
for (const source of ['playwright', process.env.PLAYWRIGHT_MODULE].filter(Boolean) as string[]) {
  try {
    const mod = await import(source);
    chromium = mod.chromium ?? mod.default?.chromium;
    if (chromium) break;
  } catch { /* следующий источник */ }
}
if (!chromium) {
  console.error('Нужен playwright: путь к модулю — в PLAYWRIGHT_MODULE, к браузеру — в PLAYWRIGHT_CHROMIUM');
  process.exit(2);
}

await import('../src/server.js');
const API = `http://127.0.0.1:${PORT}`;
const WEB = `http://127.0.0.1:${WEB_PORT}`;
const SHOTS = process.env.LIVE_UI_SHOTS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

// веб в рабочем режиме — отдельный vite, чтобы не трогать демо-сервер разработки
const webDir = fileURLToPath(new URL('../../web', import.meta.url));
const vite = spawn(process.execPath, [`${webDir}/node_modules/vite/bin/vite.js`, webDir, '--port', String(WEB_PORT), '--strictPort', '--host', '127.0.0.1'], {
  env: { ...process.env, NODE_ENV: 'development', VITE_API_MODE: 'live', VITE_API_URL: API },
  stdio: 'ignore',
});
const stopVite = () => { try { vite.kill(); } catch { /* уже нет */ } };
process.on('exit', stopVite);
for (let t = 0; ; t++) {
  const up = await fetch(WEB, { signal: AbortSignal.timeout(2000) }).then((r) => r.ok, () => false);
  if (up) break;
  if (t > 60) { console.error(`веб не поднялся на ${WEB}`); process.exit(2); }
  await new Promise((r) => setTimeout(r, 500));
}

/* ---------------- помощники ---------------- */
const problems: string[] = [];
let stage = '';
const bad = (m: string) => { problems.push(`[${stage}] ${m}`); console.log(`  ✗ ${m}`); };
const good = (m: string) => console.log(`  ✓ ${m}`);
const step = (s: string) => { stage = s; console.log(`\n— ${s}`); };

/** initData так, как его подписывает Telegram (ключ — наш ненастоящий токен бота). */
function signedInitData(user: Record<string, unknown>, startParam?: string): string {
  const p = new URLSearchParams({ auth_date: String(Math.floor(Date.now() / 1000)), user: JSON.stringify(user) });
  if (startParam) p.set('start_param', startParam);
  const check = [...p.entries()].map(([k, v]) => `${k}=${v}`).sort().join('\n');
  const secret = crypto.createHmac('sha256', 'WebAppData').update(process.env.TELEGRAM_BOT_TOKEN!).digest();
  p.set('hash', crypto.createHmac('sha256', secret).update(check).digest('hex'));
  return p.toString();
}
// так Telegram открывает мини-апп: данные входа — в адресе после #
const tgHash = (init: string) => `#tgWebAppData=${encodeURIComponent(init)}&tgWebAppVersion=8.0&tgWebAppPlatform=ios`;

async function api(path: string, token?: string, body?: unknown): Promise<{ data?: any; error?: { code?: string; message?: string } | null }> {
  const r = await fetch(API + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return r.json();
}

const browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM } : {});
async function openPage(who: string) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'ru-RU', timezoneId: 'Europe/Moscow' });
  // tsx помечает функции именами через __name(); функции, отданные в браузер (evaluate), зовут его там
  await ctx.addInitScript({ content: 'globalThis.__name = (f) => f;' });
  const page = await ctx.newPage();
  page.on('pageerror', (e: Error) => bad(`${who}, ошибка JS: ${e.message.slice(0, 200)}`));
  page.on('console', (m: any) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) bad(`${who}, консоль: ${m.text().slice(0, 200)}`); });
  // любой ответ сервера с ошибкой — проблема: экран мог её проглотить молча
  page.on('response', async (r: any) => {
    if (!r.url().startsWith(API)) return;
    const path = r.url().slice(API.length);
    const body = await r.json().catch(() => null);
    if (r.status() >= 400 || body?.error) bad(`${who}, сервер ${r.status()} ${r.request().method()} ${path} ${body?.error ? `${body.error.code}: ${body.error.message}` : ''}`);
  });
  return page;
}

function clickByLabel(label: string): boolean {
  const vis = (e: Element) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && !e.closest('[hidden]'); };
  const byAria = [...document.querySelectorAll(`[aria-label="${label}"]`)].find(vis) as HTMLElement | undefined;
  if (byAria) { byAria.click(); return true; }
  const candidates = [...document.querySelectorAll('button, [role="button"], [role="tab"], a, div[style], span')].filter(
    (e) => vis(e) && (e.textContent ?? '').trim().startsWith(label) && (e.textContent ?? '').trim().length < label.length + 60,
  ) as HTMLElement[];
  const el = candidates.find((e) => e.tagName === 'BUTTON' || ['button', 'tab'].includes(e.getAttribute('role') ?? '')) ?? candidates[candidates.length - 1]
    ?? ([...document.querySelectorAll(`[aria-label^="${label}"]`)].find(vis) as HTMLElement | undefined);
  if (!el) return false;
  el.click();
  return true;
}
const screenText = (page: any): Promise<string> => page.evaluate(() => document.body.innerText.replace(/\s+/g, ' ')).catch(() => '');
async function click(page: any, label: string, { optional = false, waitMs = 6000 } = {}) {
  for (let t = 0; t < Math.ceil(waitMs / 300); t++) {
    if (await page.evaluate(clickByLabel, label)) { await page.waitForTimeout(700); return true; }
    await page.waitForTimeout(300);
  }
  if (!optional) bad(`нет кнопки «${label}» · на экране: ${(await screenText(page)).slice(0, 220)}`);
  return false;
}
async function expectText(page: any, re: RegExp, what: string) {
  for (let t = 0; t < 20; t++) {
    if (re.test(await screenText(page))) { good(what); return; }
    await page.waitForTimeout(300);
  }
  bad(`${what}: не видно ${re} · на экране: ${(await screenText(page)).slice(0, 260)}`);
}
async function noErrorsOnScreen(page: any, what: string) {
  const m = (await screenText(page)).match(/(Не удалось[^.!]{0,60}|Ошибка[^.!]{0,60}|что-то пошло не так[^.!]{0,40}|NaN|undefined|\[object Object\])/i);
  if (m) bad(`${what}: на экране «${m[0]}»`);
  else good(`${what}: без ошибок`);
}
const shot = (page: any, name: string) => (SHOTS ? page.screenshot({ path: `${SHOTS}/${name}.png` }).catch(() => {}) : Promise.resolve());

/* ---------------- люди: новый тренер (с Pro — мастеру нужен ИИ-лимит) и новый клиент ---------------- */
const tgBase = 600_000_000 + Math.floor(Math.random() * 90_000_000);
const coachInit = signedInitData({ id: tgBase, first_name: 'Тренер', last_name: 'Живой', language_code: 'ru' });
const guest = await api('/auth/telegram', undefined, { initData: coachInit });
const coachSession = await api('/auth/become-coach', guest.data.sessionToken, {});
const coachToken: string = coachSession.data.sessionToken;
const tenantId: string = coachSession.data.tenant.id;
const coachUserId: string = coachSession.data.user.id;
await prisma.subscription.create({ data: { tenantId, planCode: 'pro', status: 'active', currentPeriodEnd: new Date(Date.now() + 86_400_000) } });
const code: string = (await api('/telegram/invite', coachToken)).data.code;
const clientInit = signedInitData({ id: tgBase + 1, first_name: 'Вера', last_name: 'Проверкина', language_code: 'ru' }, code);
let clientUserId: string | null = null;
let clientId = '';
// входы на сайт, заведённые прогоном, — убрать по точным id
const webLoginIds: string[] = [];

try {
  /* ============ 1. клиент: вход по приглашению, анкета с привычками ============ */
  step('клиент: приглашение → анкета с привычками');
  const cp = await openPage('клиент');
  await cp.goto(`${WEB}/${tgHash(clientInit)}`, { waitUntil: 'networkidle' });
  await cp.waitForTimeout(1200);
  clientUserId = (await prisma.user.findUnique({ where: { telegramUserId: String(tgBase + 1) } }))?.id ?? null;
  const clients = await prisma.client.findMany({ where: { tenantId, userId: clientUserId ?? '-' } });
  if (clients.length === 1) good('вошла клиентом тренера — одна карточка'); else bad(`карточек клиента у тренера: ${clients.length}`);
  clientId = clients[0]?.id ?? '';
  await shot(cp, '01-onboarding');
  // короткая анкета (цель, опыт, место, тело, что беспокоит) → итог; дальше — «подробнее»
  // первый экран анкеты: согласие на сведения о здоровье — без отметки «Начать» не нажать
  await click(cp, 'Даю согласие на обработку');
  for (const l of ['Начать', 'Здоровье', 'Опытный', 'Зал', 'Дальше', 'Женщина', 'Дальше', 'Дальше', 'Дальше', 'Ничего, всё в порядке', 'Дальше']) {
    if (!(await click(cp, l))) break;
  }
  // привычки — в основной анкете (08.10.2026): обычные уже отмечены, добавляем готовый шаблон
  await expectText(cp, /Какие привычки/, 'шаг привычек в основной анкете');
  const picked: string[] = await cp.evaluate(() => {
    const out: string[] = [];
    const water = [...document.querySelectorAll('button')].find((b) => /Вода/.test(b.textContent ?? '') && b.getBoundingClientRect().height > 0);
    if (water?.getAttribute('aria-pressed') !== 'false') out.push('Вода');
    const head = [...document.querySelectorAll('div')].find((d) => d.textContent?.trim() === 'Ещё — из готовых');
    const chip = head?.nextElementSibling?.querySelector('button');
    if (chip) { chip.click(); out.push((chip.textContent ?? '').trim()); }
    return out;
  });
  await cp.waitForTimeout(500);
  await shot(cp, '02-habits');
  await click(cp, 'Дальше');
  await expectText(cp, /Готово, Вера[\s\S]*Рассказать подробнее/, 'короткая анкета — итог после 11 вопросов');
  for (const l of ['Рассказать подробнее — ещё пара вопросов', 'Дальше', 'Нет', 'На ногах',
    'Ягодицы', 'Дальше', 'Выпады', 'Дальше', 'Вечером', 'Да, по фото', 'Без лактозы', 'Дальше', 'Итоги недели', 'Дальше']) {
    if (!(await click(cp, l))) break;
  }
  await click(cp, 'Готово');
  await cp.waitForTimeout(2000);
  await expectText(cp, /Привет, Вера/, 'главная клиента после анкеты');
  await expectText(cp, /Первые шаги/, 'новичку — «Первые шаги»');
  if (SHOTS) { await cp.setViewportSize({ width: 390, height: 1700 }); await shot(cp, '03-home-first-steps'); await cp.setViewportSize({ width: 390, height: 844 }); }
  await noErrorsOnScreen(cp, 'главная клиента');
  const habits = (await prisma.client.findUnique({ where: { id: clientId }, select: { habitsConfig: true } }))?.habitsConfig as { off?: string[]; custom?: Array<{ title: string }> } | null;
  // «Вода» — привычка по умолчанию: включена, пока её нет в off; шаблон — в custom
  if (picked.length === 2 && !(habits?.off ?? []).includes('water') && (habits?.custom ?? []).some((h) => picked[1]!.includes(h.title)))
    good(`привычки сохранены: ${picked.join(' + ')}`);
  else bad(`привычки: выбрали ${JSON.stringify(picked)}, на сервере ${JSON.stringify(habits)}`);

  /* ============ 2. тренер: карточка, формат, анкета ============ */
  step('тренер: карточка клиента, формат, анкета');
  const tp = await openPage('тренер');
  await tp.goto(`${WEB}/clients/${clientId}${tgHash(coachInit)}`, { waitUntil: 'networkidle' });
  await tp.waitForTimeout(1200);
  await expectText(tp, /Вера/, 'карточка открылась');
  await noErrorsOnScreen(tp, 'обзор');
  for (const [tab, re] of [['Прогресс', /Силов|Тело|Прогресс/], ['Питание', /ккал/], ['Чат', /Заметки для себя/]] as const) {
    await click(tp, tab);
    await expectText(tp, re, `вкладка «${tab}»`);
    await noErrorsOnScreen(tp, `вкладка «${tab}»`);
  }
  await click(tp, 'Обзор');
  // формат, пауза и анкета — за «Ещё о клиенте» (разбор экранов тренера 08.10.2026)
  await click(tp, 'Ещё о клиенте');
  await click(tp, 'Формат занятий');
  await click(tp, 'Гибрид');
  await tp.waitForTimeout(600);
  const format = (await api(`/clients/${clientId}`, coachToken)).data?.anketa?.trainFormat;
  if (format === 'hybrid') good('формат «Гибрид» сохранён'); else bad(`формат на сервере: ${JSON.stringify(format)}`);
  await tp.keyboard.press('Escape');
  // анкета — строкой «Ведения клиента» (была чипом в шапке)
  await click(tp, 'Анкета');
  await expectText(tp, /Здоровье|Ягодиц/, 'анкета показывает ответы клиента');
  await tp.keyboard.press('Escape');

  /* ============ 3. тренер: план питания ============ */
  step('тренер: план питания');
  await tp.goto(`${WEB}/clients/${clientId}?tab=nutrition`, { waitUntil: 'networkidle' });
  await tp.waitForTimeout(1000);
  await click(tp, 'Составить вручную');
  await tp.evaluate(() => {
    const inp = [...document.querySelectorAll('input')].find((i) => /ккал/i.test(i.getAttribute('aria-label') ?? ''));
    if (!inp) return;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(inp, '1850');
    inp.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await click(tp, 'Сохранить план');
  await tp.waitForTimeout(1200);
  await noErrorsOnScreen(tp, 'после сохранения плана');
  const plan = await api(`/clients/${clientId}/nutrition/plan`, coachToken);
  if (plan.data?.plan?.targetKcal === 1850) good('план с нормой 1850 ккал на сервере'); else bad(`план на сервере: ${JSON.stringify(plan.data).slice(0, 160)}`);

  /* ============ 4. тренер: программа мастером ============ */
  step('тренер: программа мастером');
  await tp.goto(`${WEB}/clients/${clientId}`, { waitUntil: 'networkidle' });
  await tp.waitForTimeout(1000);
  await click(tp, 'Собрать тренировку на эти группы');
  await click(tp, 'Программа на любой срок');
  await click(tp, 'Чт', { optional: true }); // четыре дня: пн, ср, чт, пт
  for (let i = 0; i < 4; i++) await click(tp, 'Дальше');
  await click(tp, 'Составить на');
  await tp.waitForTimeout(3000);
  await noErrorsOnScreen(tp, 'черновик программы');
  // составление программы с ИИ бывает долгим (на занятой машине — больше 10 с): ждём кнопку дольше
  await click(tp, 'Сохранить клиенту', { waitMs: 30000 });
  await tp.waitForTimeout(1500);
  const program = await prisma.clientProgram.findFirst({ where: { clientId }, select: { plan: true } });
  const weeks = Array.isArray(program?.plan) ? program!.plan.length : 0;
  if (weeks) good(`программа сохранена: ${weeks} нед.`); else bad('программа не сохранилась');

  /* ============ 5. клиент: самочувствие → тренировка → «Добить» ============ */
  step('клиент: плохое самочувствие → веса легче → подсказка → «Добить»');
  await cp.goto(`${WEB}/`, { waitUntil: 'networkidle' });
  // программу назначили, пока клиент был на главной: сохранённый экран должен обновиться сам
  // в облике «Мел и гриф» номер недели — в строке деталей на грифе: «неделя 1 из 8 — вход»
  await expectText(cp, /неделя 1/i, 'на главной — день новой программы');
  // «Начать» без отметки самочувствия — сначала спрашивают «Как ты сегодня?» (шторка поверх главной)
  await click(cp, 'Начать тренировку');
  await expectText(cp, /Веса на сегодня подстроятся под самочувствие/, 'перед стартом спросили самочувствие');
  await shot(cp, '09-checkin-gate');
  // в шторке — последние на странице такие кнопки (карточка самочувствия на главной — выше)
  const lastClick = (label: string) => cp.evaluate((l: string) => {
    const all = [...document.querySelectorAll('button')].filter((b) => b.getAttribute('aria-label') === l || (b.textContent ?? '').trim() === l);
    const el = all[all.length - 1] as HTMLElement | undefined;
    el?.click();
    return Boolean(el);
  }, label);
  for (const f of ['Сон', 'Мышцы', 'Энергия']) await lastClick(`${f}: 1 из 5`);
  await cp.waitForTimeout(300);
  if (!(await lastClick('Начать тренировку'))) bad('нет «Начать тренировку» в шторке самочувствия');
  await cp.waitForTimeout(2500);
  await shot(cp, '10-workout');
  await expectText(cp, /Сегодня легче: веса −\d+/, 'веса снижены по самочувствию');
  await noErrorsOnScreen(cp, 'экран тренировки');
  // «−/+» под текущим подходом: +2,5 кг без клавиатуры, такой же вес следующих подходов подтягивается
  {
    const kgOf = async (n: number) => Number((await cp.inputValue(`[aria-label="Подход ${n}: вес, кг"]`).catch(() => '0')).replace(',', '.'));
    const [w1, w2] = [await kgOf(1), await kgOf(2)];
    await click(cp, 'Подход 1: вес +2,5 кг');
    const [u1, u2] = [await kgOf(1), await kgOf(2)];
    if (u1 === w1 + 2.5 && (w2 !== w1 || u2 === u1)) good(`«+» у подхода: ${w1} → ${u1} кг${w2 === w1 ? ', следующий тоже' : ''}`);
    else bad(`«+» у подхода: ${w1} → ${u1}, подход 2: ${w2} → ${u2}`);
    await click(cp, 'Подход 1: вес −2,5 кг');
    if ((await kgOf(1)) !== w1) bad('«−» не вернул вес');
  }
  // сделала меньше плана — «вес тяжеловат», на «Как первый подход?» (один раз на упражнение,
  // в нижней полосе режима фокуса) ответила «Тяжело» — запас 0: следующий подход пересчитан
  // легче по запасу (плановые повторы — с сервера)
  const before = await cp.inputValue('[aria-label="Подход 2: вес, кг"]').catch(() => '');
  await cp.fill('[aria-label="Подход 1: повторы"]', '2').catch(() => bad('нет поля «Подход 1: повторы»'));
  // поле сохраняет при уходе фокуса — как при настоящем касании кнопки (программный click фокус не уводит)
  await cp.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await click(cp, 'Отметить подход 1');
  await expectText(cp, /вес тяжеловат/, 'подсказка «вес тяжеловат» после недобора');
  await click(cp, 'Тяжело');
  await expectText(cp, /Следующий подход — [\d,]+ кг: было тяжело — сделал легче/, 'пересчёт по запасу «0»');
  await cp.waitForTimeout(300);
  const after = await cp.inputValue('[aria-label="Подход 2: вес, кг"]').catch(() => '');
  const num = (v: string) => Number(v.replace(',', '.'));
  if (before && after && num(after) < num(before)) good(`следующий подход легче: ${before} → ${after} кг`);
  else bad(`вес следующего подхода не изменился: ${before} → ${after}`);

  // «Лёгкий день» вручную (меню «Действия с тренировкой»): сперва веса «как в плане», затем −10 % и обратно
  await click(cp, 'Как в плане');
  await cp.waitForTimeout(1200);
  const planKg = num(await cp.inputValue('[aria-label="Подход 4: вес, кг"]').catch(() => '0'));
  await click(cp, 'Действия с тренировкой');
  await click(cp, 'Лёгкий день');
  await expectText(cp, /Лёгкий день: веса −10/, 'плашка «Лёгкий день»');
  const lightKg = num(await cp.inputValue('[aria-label="Подход 4: вес, кг"]').catch(() => '0'));
  if (lightKg > 0 && lightKg < planKg) good(`лёгкий день: ${planKg} → ${lightKg} кг`); else bad(`лёгкий день не снизил вес: ${planKg} → ${lightKg}`);
  await click(cp, 'Как в плане');
  await cp.waitForTimeout(500);
  const backKg = num(await cp.inputValue('[aria-label="Подход 4: вес, кг"]').catch(() => '0'));
  if (backKg === planKg) good('«Как в плане» вернул веса'); else bad(`после «Как в плане»: ${backKg} вместо ${planKg}`);
  // перебор плана — «вес лёгкий» и одна кнопка «+2,5 кг» в нижней полосе: следующие подходы тяжелее
  {
    const planned = Number(await cp.inputValue('[aria-label="Подход 2: повторы"]').catch(() => '0'));
    const w3 = num(await cp.inputValue('[aria-label="Подход 3: вес, кг"]').catch(() => '0'));
    await cp.fill('[aria-label="Подход 2: повторы"]', String(planned + 2)).catch(() => bad('нет поля «Подход 2: повторы»'));
    await cp.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await click(cp, 'Отметить подход 2');
    await expectText(cp, /вес лёгкий/, `подсказка «вес лёгкий» после ${planned + 2} из ${planned}`);
    await shot(cp, '11b-easy');
    await click(cp, 'Следующие подходы тяжелее');
    await cp.waitForTimeout(500);
    const u3 = num(await cp.inputValue('[aria-label="Подход 3: вес, кг"]').catch(() => '0'));
    if (u3 > w3) good(`следующий подход тяжелее: ${w3} → ${u3} кг`); else bad(`«+2,5 кг» не прибавил: ${w3} → ${u3}`);
  }
  await shot(cp, '11-set-feedback');
  await cp.waitForTimeout(2000);
  await click(cp, 'Выйти из тренировки');
  await click(cp, 'Сохранить сделанное, остальное — потом');
  await cp.waitForTimeout(2500);
  await shot(cp, '12-report');
  await noErrorsOnScreen(cp, 'итог тренировки');
  await expectText(cp, /Первая тренировка — начало положено/, 'факт в итоге первой тренировки');
  // сравнивать не с чем — «Новые рекорды… выше, чем когда-либо раньше» было бы неправдой
  if (/Новые рекорды/.test(await screenText(cp))) bad('на первой тренировке — «Новые рекорды»'); else good('на первой тренировке нет «рекордов»');
  await cp.goto(`${WEB}/`, { waitUntil: 'networkidle' });
  await cp.waitForTimeout(1500);
  await expectText(cp, /Добить/, 'карточка «Добить» на главной');

  step('клиент: питание — норма от тренера');
  await cp.goto(`${WEB}/me/nutrition`, { waitUntil: 'networkidle' });
  await cp.waitForTimeout(1500);
  await expectText(cp, /1850[\s\S]*норма от тренера/, 'норма от тренера в дневнике');
  await expectText(cp, /так поставил тренер/, 'пояснение к норме — от тренера, не «по анкете»');
  await noErrorsOnScreen(cp, 'питание клиента');

  // лига: имя видят другие клиенты тренера, только если клиент сам включил (решение владельца 05.10)
  step('клиент: «Награды» — лига и «Показывать моё имя»');
  await cp.goto(`${WEB}/me/progress`, { waitUntil: 'networkidle' });
  await cp.waitForTimeout(1200);
  await click(cp, 'Награды');
  await cp.waitForTimeout(1500);
  await noErrorsOnScreen(cp, 'награды клиента');
  if (await cp.evaluate(() => !!document.querySelector('[aria-label="Показывать моё имя в лиге"]'))) {
    await click(cp, 'Показывать моё имя в лиге');
    await cp.waitForTimeout(1500);
    const on = await cp.evaluate(() => document.querySelector('[aria-label="Показывать моё имя в лиге"]')?.getAttribute('aria-checked'));
    if (on === 'true') good('«Показывать моё имя в лиге» включается и сохраняется'); else bad(`переключатель лиги после нажатия: aria-checked=${on}`);
  } else good('лиги у клиента нет (в ней один человек) — «Награды» без ошибок');

  /* ============ 5б. тренер: лента «Сделали тренировку» и «👏» ============ */
  step('тренер: лента «Сделали тренировку» и «👏»');
  await tp.goto(`${WEB}/today`, { waitUntil: 'networkidle' });
  await tp.waitForTimeout(1200);
  await expectText(tp, /Сделали тренировку[\s\S]*Вера/i, 'тренировка клиента в ленте на «Сегодня»');
  await click(tp, 'Похвалить: Вера Проверкина');
  await tp.waitForTimeout(800);
  const reacted = await prisma.workout.findFirst({ where: { clientId, status: 'completed' }, select: { coachReaction: true } });
  if (reacted?.coachReaction === '👏') good('«👏» сохранено на сервере'); else bad(`реакция на сервере: ${JSON.stringify(reacted)}`);
  // «Написать» — в разборе тренировки (тап по строке ленты): подходы этой сессии и пара слов
  // клиенту; готовая фраза одним касанием → в бота, в разборе и строкой в ленте
  await click(tp, 'Разбор тренировки: Вера Проверкина');
  await expectText(tp, /Написать о тренировке/, 'разбор тренировки из ленты');
  await noErrorsOnScreen(tp, 'разбор тренировки из ленты');
  await click(tp, 'Написать о тренировке');
  await click(tp, 'Отличная работа! 💪');
  await click(tp, 'Отправить');
  await tp.waitForTimeout(800);
  await expectText(tp, /Вы написали[\s\S]*«Отличная работа! 💪»/, 'комментарий тренера — в разборе тренировки');
  await tp.keyboard.press('Escape');
  await tp.waitForTimeout(500);
  await expectText(tp, /«Отличная работа! 💪»/, 'комментарий тренера — строкой в ленте');
  const commented = await prisma.workout.findFirst({ where: { clientId, status: 'completed' }, select: { coachComment: true } });
  if (commented?.coachComment === 'Отличная работа! 💪') good('«💬» сохранён на сервере'); else bad(`комментарий на сервере: ${JSON.stringify(commented)}`);
  await shot(tp, '15-coach-feed');

  /* ============ 6. тренер: программа → в расписание ============ */
  step('тренер: программа → в расписание');
  await tp.goto(`${WEB}/clients/${clientId}`, { waitUntil: 'networkidle' });
  await tp.waitForTimeout(1000);
  // программа — строкой «Ведения клиента» (заголовок «Программа», под ним название)
  if (!(await click(tp, 'Программа', { optional: true }))) bad('нет строки программы в карточке');
  await tp.waitForTimeout(900);
  await click(tp, 'Поставить в расписание');
  await click(tp, 'С тренером', { optional: true });
  await click(tp, 'Поставить');
  await tp.waitForTimeout(1500);
  await noErrorsOnScreen(tp, 'после «Поставить»');
  // клиент уже начал первый день сам — расписание продолжает со следующего, а не повторяет его
  const firstDay = await prisma.workout.findFirst({ where: { clientId, programWeek: { not: null }, status: { in: ['in_progress', 'completed'] } }, select: { programWeek: true, programDay: true } });
  const nextPlanned = await prisma.workout.findFirst({ where: { clientId, status: 'planned', programWeek: { not: null } }, orderBy: { scheduledAt: 'asc' }, select: { programWeek: true, programDay: true } });
  if (firstDay && nextPlanned && !(nextPlanned.programWeek === firstDay.programWeek && nextPlanned.programDay === firstDay.programDay))
    good(`расписание продолжает программу: нед. ${nextPlanned.programWeek}, день ${nextPlanned.programDay}`);
  else bad(`расписание: сделан ${JSON.stringify(firstDay)}, следующий ${JSON.stringify(nextPlanned)}`);
  await tp.goto(`${WEB}/schedule`, { waitUntil: 'networkidle' });
  await tp.waitForTimeout(1200);
  for (const v of ['Список', 'День', 'Сетка']) { await click(tp, v); await noErrorsOnScreen(tp, `расписание · ${v}`); }
  await click(tp, 'Список');
  await expectText(tp, /Вера/, 'занятия программы в расписании тренера');
  await shot(tp, '20-schedule');

  /* ============ 6б. тренер: правка дня — порядок, замена на любое, объём ============ */
  step('тренер: правка дня — порядок, замена из раздела «Руки», объём пересчитан');
  await tp.goto(`${WEB}/clients/${clientId}`, { waitUntil: 'networkidle' });
  await tp.waitForTimeout(1000);
  if (!(await click(tp, 'Программа', { optional: true }))) bad('нет строки программы в карточке');
  await tp.waitForTimeout(900);
  // «Объём по мышцам»: подпись → число (считается на экране из дней недели)
  const volumeOf = () => tp.evaluate(() => {
    const card = [...document.querySelectorAll('div')].find((d) => d.firstElementChild?.textContent === 'Объём по мышцам');
    const rows = card ? [...(card.children[2]?.children ?? [])] : [];
    return Object.fromEntries(rows.map((r) => {
      const spans = [...(r.firstElementChild?.querySelectorAll('span') ?? [])];
      return [spans[0]?.textContent ?? '', spans.find((x) => x.classList.contains('mono'))?.textContent ?? ''];
    }));
  });
  const volBefore = await volumeOf();
  if (Object.keys(volBefore).length >= 4) good(`объём по мышцам: ${Object.keys(volBefore).length} мышц`); else bad(`«Объём по мышцам» пуст: ${JSON.stringify(volBefore)}`);
  // тап по мышце — откуда её подходы: «Жим лёжа · день · 4 × 1 = 4»
  await tp.evaluate(() => [...document.querySelectorAll('button[aria-expanded]')].find((b) => /норма|до \d/.test(b.textContent ?? ''))?.click());
  await expectText(tp, /\d+ × (1|½) = \d/, 'разбор объёма мышцы по упражнениям');
  const progBefore = await prisma.clientProgram.findFirst({ where: { clientId }, select: { plan: true } });
  const day0 = ((progBefore?.plan as any[]) ?? [])[0]?.days?.[0]?.exercises?.map((e: any) => e.exerciseId) as string[] | undefined;
  await tp.locator('button[aria-label="Редактировать день"]').first().click();
  await tp.waitForTimeout(500);
  // первое упражнение — вниз, затем то, что встало первым, меняем на упражнение для рук
  await tp.locator('button[aria-label^="Ниже: «"]').first().click();
  await tp.locator('button[aria-label^="Заменить «"]').first().click();
  await tp.waitForTimeout(900);
  await tp.getByRole('button', { name: 'Руки', exact: true }).click();
  await tp.waitForTimeout(1200);
  const armPick = await tp.locator('button[aria-label^="Заменить на «"]').first().getAttribute('aria-label');
  await tp.locator('button[aria-label^="Заменить на «"]').first().click();
  await tp.waitForTimeout(1500);
  const volEdited = await volumeOf();
  if (JSON.stringify(volEdited) !== JSON.stringify(volBefore)) good(`объём пересчитан до сохранения: ${armPick}`);
  else bad(`объём не изменился после замены на ${armPick}: ${JSON.stringify(volEdited)}`);
  // и +1 подход тому, что было первым (теперь второе): прибавка должна уйти и в следующие недели
  const setsInput = tp.locator('input.num-plain').nth(4);
  await setsInput.fill(String(Number(await setsInput.inputValue()) + 1));
  await tp.waitForTimeout(300);
  await click(tp, 'Сохранить');
  await tp.waitForTimeout(1500);
  await noErrorsOnScreen(tp, 'после сохранения дня');
  const progAfter = await prisma.clientProgram.findFirst({ where: { clientId }, select: { plan: true } });
  const weeksAfter = (progAfter?.plan as any[]) ?? [];
  const firstIds = weeksAfter.map((w) => w.days?.[0]?.exercises?.map((e: any) => e.exerciseId) as string[]);
  // замена — во всех неделях (заменённого больше нет нигде); порядок — во всех неделях, где
  // есть оба упражнения (у длинной программы второй блок со своими упражнениями — его не трогаем)
  const X = firstIds[0]?.[0];
  const A = day0?.[0];
  const withBoth = firstIds.filter((ids) => X && A && ids.includes(X) && ids.includes(A));
  const okAll = day0 && X && X !== A && X !== day0[1] && firstIds.every((ids) => !ids.includes(day0[1]!))
    && withBoth.length >= 2 && withBoth.every((ids) => ids.indexOf(X) < ids.indexOf(A!));
  if (okAll) good(`замена — во всех неделях, порядок — в ${withBoth.length} неделях с этими упражнениями`);
  else bad(`день 1 по неделям: было ${JSON.stringify(day0)}, стало ${JSON.stringify(firstIds)}`);
  // +1 подход — в каждой неделе, где это упражнение есть (рост и разгрузка — свои)
  const setsOfA = (plan: any[]) => plan.map((w) => w.days?.[0]?.exercises?.find((e: any) => e.exerciseId === A)?.sets as number | undefined);
  const beforeSets = setsOfA((progBefore?.plan as any[]) ?? []);
  const afterSets = setsOfA(weeksAfter);
  const plusOne = afterSets.filter((v, i) => v != null && beforeSets[i] != null && v === beforeSets[i]! + 1).length;
  if (plusOne >= 2) good(`+1 подход — в ${plusOne} неделях`);
  else bad(`подходы по неделям: было ${JSON.stringify(beforeSets)}, стало ${JSON.stringify(afterSets)}`);

  await shot(tp, '21-program-edit');

  /* ============ 6в. тренер: заготовка программы и копия другому клиенту ============ */
  step('тренер: «Сохранить как заготовку», «Скопировать другому клиенту», «Мои заготовки»');
  const other = await api('/clients', coachToken, { fullName: 'Олег Копиев', sex: 'male', experienceLevel: 'beginner' });
  const otherId: string | undefined = other.data?.id;
  if (!otherId) bad(`второй клиент не создан: ${JSON.stringify(other.error)}`);
  const saved = await api(`/clients/${clientId}/program/save-template`, coachToken, { title: 'Живая заготовка' });
  if (saved.data?.id) good('заготовка сохранена'); else bad(`заготовка: ${JSON.stringify(saved.error)}`);
  if (otherId) {
    const copied = await api(`/clients/${clientId}/program/copy-to`, coachToken, { clientId: otherId });
    const src = await prisma.clientProgram.findFirst({ where: { clientId }, select: { plan: true, title: true } });
    const dst = await prisma.clientProgram.findFirst({ where: { clientId: otherId }, select: { plan: true, meta: true, title: true } });
    const ids = (plan: unknown) => ((plan as any[]) ?? []).flatMap((w) => w.days.flatMap((d: any) => d.exercises.map((e: any) => `${e.exerciseId}:${e.sets}`))).join();
    const kg = (plan: unknown) => ((plan as any[]) ?? []).flatMap((w) => w.days.flatMap((d: any) => d.exercises.map((e: any) => e.weightKg ?? 0)));
    if (copied.data && dst && ids(dst.plan) === ids(src?.plan)) good('копия: те же упражнения и подходы');
    else bad(`копия: ${JSON.stringify(copied.error)} · ${dst ? 'другой состав' : 'нет программы'}`);
    // новичок слабее: веса пересчитаны, а не скопированы
    const a = kg(src?.plan); const b = kg(dst?.plan);
    if (b.some((w, i) => w !== a[i])) good('веса пересчитаны под второго клиента'); else bad('веса скопированы как есть');
    const meta = (dst?.meta ?? {}) as { source?: string; copiedFrom?: string; explanation?: string };
    if (meta.source === 'copy' && !/Вера|Проверкина/.test(JSON.stringify(meta))) good('в копии нет имени первого клиента');
    else bad(`метаданные копии: ${JSON.stringify(meta).slice(0, 200)}`);
    // «Мои заготовки» — на экране выбора программы (панель программы Веры ещё открыта)
    await click(tp, 'Готовые шаблоны');
    await expectText(tp, /Мои заготовки[\s\S]*Живая заготовка/, '«Мои заготовки» в выборе программы');
    await click(tp, '← Вернуться к текущей программе', { optional: true });
    // выдать из заготовки второму клиенту — веса под его силовые
    const issued = await api(`/clients/${otherId}/program/from-template`, coachToken, { templateId: saved.data?.id });
    const fromTpl = await prisma.clientProgram.findFirst({ where: { clientId: otherId }, select: { title: true } });
    if (issued.data && fromTpl?.title === 'Живая заготовка') good('программа выдана из заготовки'); else bad(`из заготовки: ${JSON.stringify(issued.error ?? fromTpl?.title)}`);
    await noErrorsOnScreen(tp, 'после выдачи из заготовки');
  }

  /* ============ 7. пауза: клиент в отпуске — серия не сгорает, тренер видит ============ */
  step('клиент: пауза «отпуск» → тренер видит → «вернуться»');
  await cp.goto(`${WEB}/me/profile`, { waitUntil: 'networkidle' });
  await cp.waitForTimeout(1000);
  await click(cp, 'Пауза в тренировках');
  await click(cp, 'Отпуск');
  await click(cp, 'Поставить паузу');
  await cp.waitForTimeout(800);
  await cp.goto(`${WEB}/`, { waitUntil: 'networkidle' });
  await expectText(cp, /Пауза · отпуск до/, 'на главной — плашка паузы');
  await tp.goto(`${WEB}/clients`, { waitUntil: 'networkidle' });
  await expectText(tp, /Вера[\s\S]*отпуск до/, 'тренер видит паузу в списке');
  await click(cp, 'Пауза · отпуск');
  await click(cp, 'Вернуться к тренировкам');
  await cp.waitForTimeout(800);
  const paused = (await prisma.client.findUnique({ where: { id: clientId }, select: { pauses: true } }))?.pauses as Array<{ from: string; until: string }> | null;
  const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Moscow' });
  if (!(paused ?? []).some((p) => p.from <= today && today <= p.until)) good('пауза снята'); else bad(`пауза не снялась: ${JSON.stringify(paused)}`);

  /* ============ 8. сайт: вход через бота, сессия живёт, «Выйти», «Это не я» ============ */
  step('сайт: «Войти через Telegram» → бот → вход тренера → «Выйти»; «Это не я» не пускает');
  const wp = await openPage('сайт');
  // ссылку на бота браузер открывает новой вкладкой — в Telegram прогон не ходит
  await wp.context().route('https://t.me/**', (r: any) => r.abort());
  await wp.goto(`${WEB}/`, { waitUntil: 'networkidle' });
  await expectText(wp, /Вход через Telegram/, 'экран входа на сайте');
  // бот: человек открыл ссылку и нажал кнопку — так, как это пришлёт Telegram в вебхук
  const botSays = async (answer: 'ok' | 'no') => {
    const row = await prisma.webLogin.findFirst({ where: { status: 'pending' }, orderBy: { createdAt: 'desc' } });
    if (!row) { bad('вход на сайт не заведён'); return; }
    webLoginIds.push(row.id);
    const from = { id: tgBase, first_name: 'Тренер' };
    await fetch(`${API}/telegram/webhook`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ update_id: 1, message: { message_id: 1, chat: { id: tgBase }, from, text: `/start login_${row.id}` } }) });
    await fetch(`${API}/telegram/webhook`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ update_id: 2, callback_query: { id: 'cb-web', from, data: `wl:${row.id}:${answer === 'ok' ? row.code : 'no'}`, message: { message_id: 2, chat: { id: tgBase }, text: 'Вход на сайт' } } }) });
  };
  await click(wp, 'Войти через Telegram');
  await expectText(wp, /Подтвердите вход в Telegram/, 'ждём «Войти» с кодом');
  await botSays('ok');
  await wp.waitForTimeout(4500);
  await expectText(wp, /Клиенты/, 'после «Войти» — кабинет тренера на сайте');
  // перезагрузка: вход сохранён, второй раз через бота не нужно
  await wp.reload({ waitUntil: 'networkidle' });
  await wp.waitForTimeout(1500);
  await expectText(wp, /Клиенты/, 'вход на сайте сохраняется после перезагрузки');
  await wp.goto(`${WEB}/profile`, { waitUntil: 'networkidle' });
  await wp.waitForTimeout(1200);
  await click(wp, 'Выйти');
  await wp.waitForTimeout(400);
  await wp.evaluate(() => [...document.querySelectorAll('[role="alertdialog"] button, [role="dialog"] button')].find((b) => (b.textContent ?? '').trim() === 'Выйти')?.click());
  await wp.waitForTimeout(1500);
  await expectText(wp, /Вход через Telegram/, 'после «Выйти» — снова экран входа');
  // «Это не я»: никто не входит
  await click(wp, 'Войти через Telegram');
  await expectText(wp, /Подтвердите вход в Telegram/, 'второй вход: ждём');
  await botSays('no');
  await wp.waitForTimeout(3000);
  await expectText(wp, /Вход отменён/, '«Это не я» — вход отменён');
  const leaked = await prisma.webLogin.count({ where: { id: { in: webLoginIds }, status: 'approved' } });
  if (!leaked) good('одобренных входов не осталось: сессия выдана один раз'); else bad(`одобренных входов: ${leaked}`);
  await shot(wp, '30-web-login');
} catch (e) {
  bad(`сбой прогона: ${(e as Error)?.stack ?? e}`);
} finally {
  await browser.close().catch(() => {});
  stopVite();
  // своё — по точным id; у этих таблиц нет связи с тенантом, каскад их не уберёт
  const users = [coachUserId, clientUserId].filter(Boolean) as string[];
  await prisma.nutritionEntry.deleteMany({ where: { tenantId } });
  await prisma.usageCounter.deleteMany({ where: { tenantId } });
  await prisma.aiRequest.deleteMany({ where: { tenantId } });
  await prisma.tenant.delete({ where: { id: tenantId } }).catch((e: Error) => bad(`уборка: ${e.message.slice(0, 160)}`));
  await prisma.coachInviteCode.deleteMany({ where: { tenantId } });
  await prisma.programTemplate.deleteMany({ where: { tenantId } });
  await prisma.session.deleteMany({ where: { userId: { in: users } } });
  if (webLoginIds.length) await prisma.webLogin.deleteMany({ where: { id: { in: webLoginIds } } });
  await prisma.user.deleteMany({ where: { id: { in: users } } });
  await prisma.$disconnect();
}

console.log(problems.length ? `\nПроблем: ${problems.length}\n${problems.map((p) => ` • ${p}`).join('\n')}` : '\nЖивой прогон чистый: веб и сервер сходятся.');
process.exit(problems.length ? 1 : 0);
