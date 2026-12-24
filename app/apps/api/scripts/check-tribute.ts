/**
 * Оплата «Системы жима» в Tribute — на живой базе, Telegram и Tribute перехвачены (в память).
 *
 * Проверяем: ключ от Ромы принят, проверен и удалён из чата; уведомление с подписью → файл человеку сразу, второе
 * такое же ничего не шлёт; без подписи, с чужим ключом и про другой товар — ничего; нажал «я оплатил» раньше оплаты;
 * оплатил мимо анкеты; оплатил уровень дешевле собранного; суббота; возврат.
 *
 *   DATABASE_URL=postgresql://... CHROMIUM_PATH=... pnpm --filter @fit/api exec tsx scripts/check-tribute.ts
 *
 * ⚠️ Скрипт создаёт и удаляет свои записи — не запускайте на боевой базе.
 */
import { createHmac } from 'node:crypto';
import Fastify from 'fastify';
import { prisma } from '@fit/db';
import { badHtml, readable } from './tg-html.js';

process.env.BAZA_BOT_TOKEN = '123456789:AAEchkchkchkchkchkchkchkchkchkchkchk';
process.env.ADMIN_TELEGRAM_IDS = '900000001';
delete process.env.YOOKASSA_SHOP_ID;
delete process.env.YOOKASSA_SECRET_KEY;

type Json = Record<string, unknown>;
const KEY = 'proverka-klyucha';
const ykCalls: string[] = [];
let ykStatus: 'denied' | 'pending' | 'canceled' | 'silent' = 'denied';
const tg: Array<{ method: string; body: Json }> = [];
const realFetch = globalThis.fetch;
globalThis.fetch = (async (url: Parameters<typeof realFetch>[0], init?: RequestInit) => {
  const u = String(url);
  if (u.startsWith('https://api.telegram.org/')) {
    const method = u.split('/').pop()!;
    let body: Json = {};
    if (typeof init?.body === 'string') body = JSON.parse(init.body) as Json;
    else if (init?.body instanceof FormData) body = Object.fromEntries([...init.body.entries()].map(([k, v]) => [k, typeof v === 'string' ? v : `<file ${(v as File).name} ${(v as File).size}>`]));
    body = readable(body);
    if (method === 'sendPhoto' && body.reply_markup) tg.push({ method: 'sendMessage', body: { chat_id: body.chat_id, text: body.caption, reply_markup: JSON.parse(String(body.reply_markup)) } });
    else tg.push({ method, body });
    return Response.json({ ok: true, result: { message_id: 77, username: 'roma_baza_bot' } });
  }
  if (u.startsWith('https://tribute.tg/api/v1/products')) {
    if (new Headers(init?.headers).get('api-key') !== KEY) return new Response('{}', { status: 401 });
    const row = (id: number, name: string, amount: number, code: string) => ({ id, name, amount, currency: 'rub', link: `https://t.me/tribute_bot/app?startapp=p${code}`, webLink: `https://web.tribute.tg/p/${code}` });
    return Response.json({ rows: [row(1, 'Книга РОСТ', 139000, 'kn'), row(11, 'Система жима: новичок', 69000, 'aa'), row(12, 'Система жима: средний', 99000, 'bb'), row(13, 'Система жима: сильный', 149000, 'cc')] });
  }
  if (u.startsWith('https://api.yookassa.ru/')) {
    ykCalls.push(`${init?.method ?? 'GET'} ${u}`);
    if (ykStatus === 'silent') throw new Error('нет ответа');
    if (ykStatus === 'denied') return new Response('{"type":"error","code":"invalid_credentials"}', { status: 401 });
    return Response.json({ id: 'old', status: ykStatus, amount: { value: '690.00' }, metadata: {} });
  }
  return realFetch(url, init);
}) as typeof fetch;

const { registerBaza, runBazaChain } = await import('../src/baza-bot.js');
const { registerTribute } = await import('../src/baza-tribute.js');
const { setPlanClockForCheck } = await import('../src/baza-shop.js');

let failed = 0;
const check = (name: string, ok: boolean, extra?: unknown) => {
  console.log(`${ok ? '✓' : '✗'} ${name}${ok || extra === undefined ? '' : ` — ${JSON.stringify(extra).slice(0, 500)}`}`);
  if (!ok) failed++;
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const app = Fastify();
registerBaza(app);
registerTribute(app);
await app.ready();

const OWNER = 900000001, [A, B, C, D, E, F, G, H] = [900000121, 900000122, 900000123, 900000124, 900000125, 900000126, 900000127, 900000128] as const;
const ids = [OWNER, A, B, C, D, E, F, G, H].map(String);
async function clean() {
  await prisma.bazaPlan.deleteMany({ where: { tgId: { in: ids } } });
  await prisma.bazaLead.deleteMany({ where: { tgId: { in: ids } } });
  await prisma.bazaSetting.deleteMany({ where: { OR: [{ key: { startsWith: 'tribute_' } }, { key: { in: ['plan_tribute', 'plan_prices', 'book_file_id'] } }] } });
}
await clean();

let upd = 1;
async function send(update: Json, wait = 400) {
  await app.inject({ method: 'POST', url: '/telegram/baza', payload: { update_id: upd++, ...update } });
  await sleep(wait);
}
const text = (id: number, t: string) => send({ message: { message_id: upd, chat: { id, type: 'private' }, from: { id, first_name: 'Костя' }, text: t } });
const tap = (id: number, data: string) => send({ callback_query: { id: `cb${upd}`, from: { id, first_name: 'Костя' }, data, message: { message_id: 5, chat: { id } } } });
const sent = (method: string, chat?: number) => tg.filter((x) => x.method === method && (chat == null || String(x.body.chat_id) === String(chat)));
const lastText = (chat: number) => String(sent('sendMessage', chat).at(-1)?.body.text ?? '');
const kbOf = (id: number) => JSON.stringify(sent('sendMessage', id).at(-1)?.body.reply_markup ?? {});
const roma = (re: RegExp) => sent('sendMessage', OWNER).filter((x) => re.test(String(x.body.text))).length;
async function until(cond: () => boolean | Promise<boolean>, ms = 60_000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await cond()) return true; await sleep(250); }
  return false;
}
const order = (id: number) => prisma.bazaPlan.findFirstOrThrow({ where: { tgId: String(id) }, orderBy: { updatedAt: 'desc' } });
const files = (id: number) => sent('sendDocument', id).length;

let ev = 1;
function hook(name: string, payload: Json, key = KEY, encoding: 'hex' | 'base64' = 'hex') {
  const body = JSON.stringify({ name, created_at: '2026-12-24T01:15:58.33246Z', sent_at: new Date().toISOString(), event_id: ev++, payload });
  return app.inject({ method: 'POST', url: '/billing/webhooks/tribute', payload: body, headers: { 'content-type': 'application/json', ...(key ? { 'trbt-signature': createHmac('sha256', key).update(body).digest(encoding) } : {}) } });
}
const buy = (tgId: number, product: number, purchase: number, key = KEY) =>
  hook('new_digital_product', { product_id: product, product_name: 'Система жима', amount: 69000, currency: 'rub', telegram_user_id: tgId, purchase_id: purchase }, key);
/** Ответы анкеты: 70 кг, жим 60×8 — новичок, 690 ₽; 90 кг, жим 150×1 — сильный. */
const answers = (id: number, data = 'p:70:60:8:2:a:u:n:0') => send({ widget_query: { id: `wq${upd}`, from: { id, first_name: 'Костя' }, chat: { id, type: 'private' }, message_id: 78, data } }, 800);
const offered = (id: number) => until(() => /p:checkout:/.test(kbOf(id)));

try {
  // понедельник, 13:00 по Москве
  setPlanClockForCheck(() => new Date('2026-12-28T10:00:00Z'));
  check('без ключа уведомление не принимаем', (await buy(A, 11, 1)).statusCode === 401);
  await text(OWNER, '/set_plan_tribute https://t.me/tribute/app?startapp=paa https://web.tribute.tg/p/bb https://t.me/tribute/app?startapp=pcc');
  check('пока ключа нет, бот говорит, что выдаёт Рома', /отправляешь ты/.test(lastText(OWNER)), lastText(OWNER));
  await text(OWNER, '/tribute_key chuzhoy');
  check('чужой ключ: не принят и удалён из чата', /не принял ключ/.test(lastText(OWNER)) && sent('deleteMessage', OWNER).length === 1, lastText(OWNER));
  await text(OWNER, `/tribute_key ${KEY}`);
  check('ключ принят, три товара узнали по ссылкам', (lastText(OWNER).match(/✅/g) ?? []).length === 4 && /«Система жима: сильный», 1 490 ₽/.test(lastText(OWNER).replace(/\u00a0/g, ' ')), lastText(OWNER));
  check('ключ удалён из чата, адрес уведомлений на месте', sent('deleteMessage', OWNER).length === 2 && !tg.some((x) => JSON.stringify(x.body).includes(KEY)) && lastText(OWNER).includes('https://setlyfit.ru/api/billing/webhooks/tribute'));

  await answers(A);
  check('A: предложение с кнопкой', await offered(A), lastText(A));
  check('уведомлений ещё не было: файл «сразу» не обещаем', /нажми «Я оплатил в Tribute»/.test(lastText(A)), lastText(A));
  check('без подписи — 401', (await buy(A, 11, 1, '')).statusCode === 401);
  check('подпись чужим ключом — 401', (await buy(A, 11, 1, 'chuzhoy')).statusCode === 401 && (await order(A)).status === 'draft');
  check('донат: приняли и ничего не выдали', (await hook('new_donation', { telegram_user_id: A, amount: 100 })).statusCode === 200 && (await order(A)).status === 'draft');
  await tap(A, `p:checkout:${(await order(A)).id}`);
  check('после первого уведомления обещаем файл сразу', /файл придёт сюда сразу/.test(lastText(A)), lastText(A));
  check('другой товар (книга): заказ не трогаем', (await buy(A, 1, 900)).statusCode === 200 && (await order(A)).status === 'draft');
  const t0 = Date.now();
  const first = await buy(A, 11, 101);
  check('оплата: Tribute получает ответ быстрее 5 секунд', first.statusCode === 200 && Date.now() - t0 < 5_000, Date.now() - t0);
  check('оплата: файл пришёл человеку сам', await until(async () => (await order(A)).status === 'sent') && files(A) === 1, lastText(A));
  await buy(A, 11, 101);
  await sleep(1500);
  check('то же уведомление ещё раз: второго файла нет, Роме сказали один раз', files(A) === 1 && roma(/💳 оплата/) === 1, [files(A), roma(/💳 оплата/)]);
  await tap(A, `p:tribute_paid:${(await order(A)).id}`);
  check('нажал «я оплатил» после файла', /файл уже здесь/.test(lastText(A)), lastText(A));

  await answers(B);
  await offered(B);
  check('B: предложение обещает файл сразу после оплаты', /файл придёт в этот чат сразу после оплаты/.test(lastText(B)), lastText(B));
  const b = await order(B);
  await tap(B, `p:tribute_paid:${b.id}`);
  check('нажал раньше оплаты: объяснили, заказ не застрял', /пока не вижу/.test(lastText(B)) && kbOf(B).includes(`p:tribute_late:${b.id}`) && !(await order(B)).tributePaidAt, lastText(B));
  await tap(B, `p:tribute_late:${b.id}`);
  check('«оплатил, а файла нет» → заявка Роме', roma(/Заявка об оплате Tribute/) === 1 && /Проверю оплату/.test(lastText(B)), lastText(B));
  const signed64 = await hook('new_digital_product', { product_id: 11, telegram_user_id: B, purchase_id: 102 }, KEY, 'base64');
  check('уведомление пришло позже: файл всё равно ушёл сам', signed64.statusCode === 200 && await until(async () => (await order(B)).status === 'sent') && files(B) === 1);

  check('C: купил в Tribute мимо анкеты', (await buy(C, 11, 103)).statusCode === 200 && /осталось ответить на вопросы/.test(lastText(C)) && kbOf(C).includes('p:start'), lastText(C));
  await buy(C, 11, 103);
  check('C: то же уведомление ещё раз не беспокоит', sent('sendMessage', C).length === 1);
  await answers(C);
  check('C: ответил, файл пришёл без предложения заплатить', await until(async () => (await order(C)).status === 'sent') && files(C) === 1 && !sent('sendMessage', C).some((x) => /весь план 690|p:checkout/.test(JSON.stringify(x.body))), sent('sendMessage', C).map((x) => x.body.text));

  await answers(D, 'p:90:150:1:3:c:u:n:0');
  await offered(D);
  check('D: собран план дороже', (await order(D)).tier === 'high', await order(D));
  await buy(D, 11, 104);
  await buy(D, 11, 104);
  check('D: оплачен уровень дешевле — решает Рома, сказали один раз', (await order(D)).status === 'wait' && files(D) === 0 && roma(/оплачен уровень/) === 1 && /Проверю оплату/.test(lastText(D)), lastText(D));
  await text(OWNER, `/give ${D}`);
  check('D: /give отправляет', await until(async () => (await order(D)).status === 'sent') && files(D) === 1);

  // ЮKassa подключена, но ключ больше не принимает: планы на мышцы и жир тоже покупают в Tribute
  process.env.YOOKASSA_SHOP_ID = 'shop'; process.env.YOOKASSA_SECRET_KEY = 'staryi';
  for (const [id, goal, purchase] of [[F, 'mass', 201], [G, 'fat', 202]] as const) {
    await text(id, '/plan'); await tap(id, `p:goal:${goal}`); await tap(id, 'p:psex:m'); await tap(id, 'p:exp:lt1'); await tap(id, 'p:days:3'); await text(id, '80 60');
    check(`${goal}: предложение с кнопкой, ЮKassa не трогаем, Рому не пугаем`, await offered(id) && !ykCalls.length && !roma(/ЮKassa не создала/), [lastText(id), ykCalls]);
    const o = await order(id);
    await tap(id, `p:checkout:${o.id}`);
    check(`${goal}: ссылка в Tribute и пояснение про название товара`, kbOf(id).includes('startapp=paa') && /придёт план, который ты собрал здесь/.test(lastText(id)), [lastText(id), kbOf(id)]);
    await buy(id, 11, purchase);
    check(`${goal}: файл пришёл сам`, await until(async () => (await order(id)).status === 'sent') && files(id) === 1, lastText(id));
  }
  // раньше бот дал ссылку ЮKassa: пока она живая, не трогаем, а мёртвую меняем на Tribute
  await answers(H);
  await offered(H);
  const old = () => prisma.bazaPlan.updateMany({ where: { tgId: String(H) }, data: { status: 'pending', paymentId: 'old', payUrl: 'https://yoomoney.ru/checkout/old' } });
  const h = await order(H);
  for (const st of ['pending', 'silent'] as const) {
    await old(); ykStatus = st;
    await tap(H, `p:checkout:${h.id}`);
    check(`старая ссылка ЮKassa, ${st}: остаётся`, kbOf(H).includes('checkout/old') && (await order(H)).paymentId === 'old', kbOf(H));
  }
  for (const st of ['denied', 'canceled'] as const) {
    await old(); ykStatus = st;
    await tap(H, `p:checkout:${h.id}`);
    check(`старая ссылка ЮKassa, ${st}: вместо неё Tribute`, kbOf(H).includes('startapp=paa') && !(await order(H)).paymentId, kbOf(H));
    await old();
    await tap(H, `p:check:${h.id}`);
    check(`«проверить оплату», ${st}: новая ссылка и просьба не платить второй раз`, kbOf(H).includes('startapp=paa') && /новую не оплачивай/.test(lastText(H)), [lastText(H), kbOf(H)]);
  }
  await old(); ykStatus = 'denied';
  await text(H, '/plan');
  await sleep(400);
  check('/plan со старой ссылкой: предложение ведёт в Tribute', (await order(H)).payUrl === 'https://t.me/tribute/app?startapp=paa' && kbOf(H).includes(`p:checkout:${h.id}`), kbOf(H));
  // из приложения: «Открыть весь план» → сразу ссылка на оплату, без вопросов и картинок недели
  const albums = sent('sendMediaGroup', H).length;
  await text(H, '/start app_pay');
  await until(() => /startapp=paa/.test(kbOf(H)), 5_000);
  check('?start=app_pay: предложение и ссылка на оплату без повторной недели', /Весь план 690 ₽/.test(lastText(H)) && kbOf(H).includes('startapp=paa') && sent('sendMediaGroup', H).length === albums, [lastText(H), kbOf(H)]);
  await buy(H, 11, 203);
  check('после замены ссылки файл приходит сам', await until(async () => (await order(H)).status === 'sent') && files(H) === 1, lastText(H));
  await text(H, '/start app_pay');
  check('?start=app_pay после оплаты: план уже его', /Этот план уже твой/.test(lastText(H)), lastText(H));
  delete process.env.YOOKASSA_SHOP_ID; delete process.env.YOOKASSA_SECRET_KEY;

  await answers(E);
  await offered(E);
  const sat = new Date('2027-01-02T10:00:00Z');
  setPlanClockForCheck(() => sat);
  await buy(E, 11, 105);
  await sleep(500);
  check('суббота: оплату приняли, файл в воскресенье', (await order(E)).status === 'paid' && files(E) === 0 && /в воскресенье/.test(lastText(E)), lastText(E));
  const sun = new Date('2027-01-03T09:00:00Z');
  setPlanClockForCheck(() => sun);
  await runBazaChain(sun);
  check('воскресенье: файл ушёл', await until(async () => (await order(E)).status === 'sent') && files(E) === 1);

  await hook('digital_product_refunded', { product_id: 11, telegram_user_id: A, purchase_id: 101 });
  await sleep(300);
  check('возврат: сказали Роме', roma(/вернул деньги/) === 1);
  await text(OWNER, '/stats');
  check('/stats: бот выдаёт сам и когда было последнее уведомление', sent('sendMessage', OWNER).some((x) => /бот отправляет программу сам, последнее уведомление/.test(String(x.body.text))));
  await text(OWNER, '/tribute_key -');
  check('ключ убрали: уведомления больше не принимаем', (await buy(A, 11, 106)).statusCode === 401 && /Ключ Tribute удалил/.test(lastText(OWNER)));
  check('разметка всех сообщений годится для Telegram', badHtml.length === 0, badHtml.slice(0, 5));
} finally {
  await clean();
  await app.close();
  await prisma.$disconnect();
}
console.log(failed ? `\nне прошло: ${failed}` : '\nвсё прошло');
process.exit(failed ? 1 : 0);
