/**
 * «Система жима» в @roma_baza_bot — на живой базе, Telegram и ЮKassa перехвачены (в память).
 *
 * Проверяем: «БАЗА» → вопрос про цель → план на мышцы, жир или жим → первая неделя → оплата → файл; письма
 * через 1, 3, 5 и 8 дней, «что остановило», отписку; виджет влезает в лимит Telegram; «вес и жим»
 * запоминаются для анкеты; ответ виджета → уровень и цена (лесенка 690 / 990 / 1 490), платёж
 * ЮKassa с metadata заказа; вебхук → проверка в API → PDF человеку, повтор вебхука второй раз не
 * шлёт, поддельный вебхук и недоплата не проходят; Telegram без виджетов → вопросы кнопками;
 * без ключей ЮKassa → «Хочу эту программу» и /give владельца; в субботу не продаём. Книга «РОСТ»: пока файла нет,
 * продаётся отдельно; Рома прислал файл → приходит вместе с планом и по слову «книга», отдельной цены нет.
 *
 *   DATABASE_URL=postgresql://... CHROMIUM_PATH=... pnpm --filter @fit/api exec tsx scripts/check-baza-plan.ts
 *
 * ⚠️ Скрипт создаёт и удаляет свои записи — не запускайте на боевой базе.
 */
import { deflateSync } from 'node:zlib';
import Fastify from 'fastify';
import { prisma } from '@fit/db';
import { badHtml, readable } from './tg-html.js';

process.env.BAZA_BOT_TOKEN = '123456789:AAEchkchkchkchkchkchkchkchkchkchkchk';
process.env.ADMIN_TELEGRAM_IDS = '900000001';
process.env.YOOKASSA_SHOP_ID = 'shop';
process.env.YOOKASSA_SECRET_KEY = 'secret';

type Json = Record<string, unknown>;
const tg: Array<{ method: string; body: Json }> = [];
const yk = new Map<string, Json & { status: string }>();
let widgetsWork = true;
let refusedByRelay = 0;
const realFetch = globalThis.fetch;
globalThis.fetch = (async (url: Parameters<typeof realFetch>[0], init?: RequestInit) => {
  const u = String(url);
  const relay = u.startsWith('https://api.telegram.org/');
  if (relay || u.startsWith('https://fittrenerai1.romardanyan.workers.dev/tgapi/')) {
    const method = u.split('/').pop()!;
    // как на рабочем сервере: файл больше 1 МБ посредник отбивает своей страницей, запасная дорога пропускает
    if (relay && init?.body instanceof FormData && [...init.body.values()].reduce((n, v) => n + (typeof v === 'string' ? v.length : (v as File).size), 0) > 1048576) {
      refusedByRelay++;
      return new Response('<html>\r\n<head><title>413 Request Entity Too Large</title></head>\r\n</html>', { status: 413 });
    }
    let body: Json = {};
    if (typeof init?.body === 'string') body = JSON.parse(init.body) as Json;
    else if (init?.body instanceof FormData) body = Object.fromEntries([...init.body.entries()].map(([k, v]) => [k, typeof v === 'string' ? v : `<file ${(v as File).name} ${(v as File).size}>`]));
    body = readable(body);
    tg.push({ method, body });
    // предложение приходит картинкой с подписью и кнопками: для проверок это такое же сообщение
    if (method === 'sendPhoto' && (body.reply_markup || /вопрос 1 из 3/.test(String(body.caption)))) tg.push({ method: 'sendMessage', body: { chat_id: body.chat_id, text: body.caption, ...(body.reply_markup ? { reply_markup: JSON.parse(String(body.reply_markup)) } : {}) } });
    if (method === 'sendWidget' && !widgetsWork) return Response.json({ ok: false, error_code: 400, description: 'Bad Request: method not found' });
    if (method === 'getMe') return Response.json({ ok: true, result: { username: 'roma_baza_bot' } });
    return Response.json({ ok: true, result: { message_id: 77 } });
  }
  if (u === 'https://api.yookassa.ru/v3/payments' && init?.method === 'POST') {
    const body = JSON.parse(String(init.body)) as Json;
    const id = `bp_${yk.size + 1}`;
    yk.set(id, { id, status: 'pending', amount: body.amount, metadata: body.metadata, description: body.description });
    return Response.json({ id, status: 'pending', confirmation: { confirmation_url: `https://yoomoney.ru/checkout/${id}` } });
  }
  const m = /^https:\/\/api\.yookassa\.ru\/v3\/payments\/(.+)$/.exec(u);
  if (m) {
    const p = yk.get(decodeURIComponent(m[1]!));
    return p ? Response.json(p) : new Response('{}', { status: 404 });
  }
  return realFetch(url, init);
}) as typeof fetch;

const { registerBaza, runBazaChain } = await import('../src/baza-bot.js');
const { registerBilling } = await import('../src/billing.js');
const { LEVEL_WIDGET_HTML, PLAN_WIDGET_HTML } = await import('../src/baza-widget.js');
const { setPlanClockForCheck } = await import('../src/baza-shop.js');

let failed = 0;
const check = (name: string, ok: boolean, extra?: unknown) => {
  console.log(`${ok ? '✓' : '✗'} ${name}${ok || extra === undefined ? '' : ` — ${JSON.stringify(extra).slice(0, 400)}`}`);
  if (!ok) failed++;
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const app = Fastify();
registerBaza(app);
registerBilling(app);
await app.ready();

const U1 = 900000101, U2 = 900000102, U3 = 900000103, U4 = 900000104, U5 = 900000105, OWNER = 900000001;
const U7 = 900000107;
const ids = [U1, U2, U3, U4, U5, OWNER, 900000106, U7, 900000108, 900000109, 900000110, 900000111, 900000112].map(String);
async function clean() {
  await prisma.bazaPlan.deleteMany({ where: { tgId: { in: ids } } });
  await prisma.bazaLead.deleteMany({ where: { tgId: { in: ids } } });
  await prisma.bazaSetting.deleteMany({ where: { key: { in: ['plan_video_note', 'plan_reviews', 'plan_tribute', 'book_file_id'] } } });
}
await clean();

let upd = 1;
async function send(update: Json, wait = 400) {
  await app.inject({ method: 'POST', url: '/telegram/baza', payload: { update_id: upd++, ...update } });
  await sleep(wait);
}
const text = (id: number, t: string, name = 'Костя') => send({ message: { message_id: upd, chat: { id, type: 'private' }, from: { id, first_name: name }, text: t } });
const tap = (id: number, data: string) => send({ callback_query: { id: `cb${upd}`, from: { id, first_name: 'Костя' }, data, message: { message_id: 5, chat: { id } } } });
const sent = (method: string, chat?: number) => tg.filter((x) => x.method === method && (chat == null || String(x.body.chat_id) === String(chat)));
/** Карточки уровня: у остальных картинок бота другая подпись. */
const levelCards = (chat: number) => sent('sendPhoto', chat).filter((x) => /перешли другу/.test(String(x.body.caption)));
const lastText = (chat: number) => String(sent('sendMessage', chat).at(-1)?.body.text ?? '');
async function until(cond: () => boolean | Promise<boolean>, ms = 60_000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await cond()) return true; await sleep(250); }
  return false;
}

try {
  await send({ message: { chat: { id: OWNER }, from: { id: OWNER }, video_note: { file_id: 'test-circle' } } });
  await text(OWNER, '/set_plan_reviews\nКейс из тестовых данных');
  // 0 — виджет в лимите
  const z = deflateSync(Buffer.from(PLAN_WIDGET_HTML), { level: 9 }).length;
  check(`виджет анкеты: ${Buffer.byteLength(PLAN_WIDGET_HTML)} байт, сжатый ${z} ≤ 4096`, z <= 4096 && Buffer.byteLength(PLAN_WIDGET_HTML) <= 32768);
  const zl = deflateSync(Buffer.from(LEVEL_WIDGET_HTML), { level: 9 }).length;
  check(`виджет уровня: ${Buffer.byteLength(LEVEL_WIDGET_HTML)} байт, сжатый ${zl} ≤ 4096`, zl <= 4096 && Buffer.byteLength(LEVEL_WIDGET_HTML) <= 32768);

  // 1 — вес и жим: карточка результата, предложение посмотреть программу, всё запомнено
  await text(U1, 'вес 80 жим 90 на 5', 'Костя');
  await until(() => levelCards(U1).length > 0, 30_000);
  // новый человек: карточка уходит раньше, чем запись о нём
  await until(async () => Boolean((await prisma.bazaLead.findUnique({ where: { tgId: String(U1) } }))?.benchInput), 10_000);
  const lead = await prisma.bazaLead.findUnique({ where: { tgId: String(U1) } });
  check('«вес и жим» записаны в лида', lead?.benchInput === '80:90:5' && lead.benchTier === 'mid' && lead.goal === 'bench', lead);
  const card = levelCards(U1).at(-1);
  check('карточка результата с реакцией и «перешли другу»', !!card && /сильнее/.test(String(card.body.caption)) && /перешли другу/.test(String(card.body.caption)), card?.body.caption);
  check('сразу — предложение посмотреть свою программу за 990 ₽', sent('sendMessage', U1).some((x) => /Собрать мой план/.test(JSON.stringify(x.body.reply_markup ?? {})) && /990 ₽/.test(String(x.body.text))));
  check('до анкеты есть тренировка с подходами, повторами и весом', sent('sendMessage', U1).some((x) => /первой тренировки[^]*▪️ Жим лёжа: \d+×\d+, [\d,]+ кг/.test(String(x.body.text))));
  check('после результата виджет уровня не шлём повторно', sent('sendWidget', U1).length === 0);

  check('полную программу по уровню перед предложением не шлём', sent('sendDocument', U1).filter((x) => /уровень/.test(String(x.body.caption))).length === 0);

  // 1б — новый человек по /start: БАЗА и один вопрос про цель
  const U6 = 900000106;
  await text(U6, '/start src_ig', 'Петя');
  const goalKb = JSON.stringify(sent('sendMessage', U6).at(-1)?.body.reply_markup ?? {});
  check('/start src_ig → БАЗА, потом вопрос про цель с тремя кнопками', tg.filter((x) => String(x.body.chat_id) === String(U6) && /Держи БАЗУ/.test(String(x.body.caption ?? x.body.text))).length === 1 && ['p:goal:mass', 'p:goal:bench', 'p:goal:fat'].every((g) => goalKb.includes(g)), goalKb);
  check('метка src_ig сохранилась как источник', (await prisma.bazaLead.findUnique({ where: { tgId: String(U6) } }))?.source === 'ig');
  await text(U6, '74', 'Петя');
  check('одно число — переспрашиваем, а не «передал Роме»', /74 это вес или жим/.test(lastText(U6)), lastText(U6));
  await text(U6, '105 190', 'Петя');
  await until(() => levelCards(U6).length > 0, 30_000);
  check('текст «105 190» → карточка «95%»', /95/.test(String(levelCards(U6).at(-1)?.body.caption)), levelCards(U6).at(-1)?.body.caption);
  await text(U6, 'ведение', 'Петя');
  check('слово «ведение» запускает анкету на личное ведение', /Какая у тебя цель/.test(lastText(U6)), lastText(U6));
  await text(U6, '/menu', 'Петя');
  check('/menu показывает меню с ведением и калькулятором', /Личное ведение/.test(JSON.stringify(sent('sendMessage', U6).at(-1)?.body.reply_markup ?? {})));
  await prisma.bazaLead.deleteMany({ where: { tgId: String(U6) } });
  // 1в — девушка: кнопка «Девушка» в чате → просто «60 40» без слова «девушка»
  await text(U6, '/start lvl_ig', 'Аня');
  check('из ролика про уровень сразу спрашиваем вес и жим', /вес тела и лучший жим/.test(lastText(U6)), lastText(U6));
  await tap(U6, 'p:sex:f');
  await text(U6, '60 40', 'Аня');
  await until(() => levelCards(U6).length > 1, 30_000);
  const cf = String(levelCards(U6).at(-1)?.body.caption);
  check('девушка 60 кг, жим 40: женская таблица (средний 42, «7 тысяч девушек»)', /средний 42/.test(cf) && /7 тысяч девушек/.test(cf), cf);
  check('из ролика про уровень БАЗА приходит после карточки', await until(() => tg.some((x) => String(x.body.chat_id) === String(U6) && /Держи БАЗУ/.test(String(x.body.caption ?? x.body.text)) && tg.indexOf(x) > tg.indexOf(levelCards(U6).at(-1)!)), 5_000));
  check('у девушки в лиде отметка :f', (await prisma.bazaLead.findUnique({ where: { tgId: String(U6) } }))?.benchInput === '60:40:1:f');
  await prisma.bazaLead.deleteMany({ where: { tgId: String(U6) } });

  // 2 — /plan → цель → подтверждение записанных цифр прямо в чате
  await text(U1, '/plan');
  check('/plan без цели → вопрос про цель', /Что хочешь сейчас больше всего/.test(lastText(U1)), lastText(U1));
  await tap(U1, 'p:goal:bench');
  check('/plan → в чате подтверждение цифр из расчёта уровня', /У меня записано, всё так\?\nпарень · вес 80 кг · жим 90 кг на 5/.test(lastText(U1)), lastText(U1));

  // 3 — ответ виджета → уровень, цена, платёж
  await send({ widget_query: { id: 'wq1', from: { id: U1, first_name: 'Костя' }, chat: { id: U1, type: 'private' }, message_id: 77, data: 'p:80:90:5:3:b:m:n:0' } }, 800);
  const ans = sent('answerWidgetQuery').at(-1);
  const a = ans ? JSON.parse(String(ans.body.data)) as Json : {};
  check('виджету: средний, 8 недель, 990 ₽', a.l === 'средний' && a.w === 8 && a.p === 990, a);
  const pay = [...yk.values()].at(-1);
  check('платёж ЮKassa: 990 ₽, kind baza_plan', pay?.amount && (pay.amount as Json).value === '990.00' && (pay.metadata as Json).kind === 'baza_plan', pay);
  await until(() => sent('sendMessage', U1).some((x) => JSON.stringify(x.body.reply_markup ?? {}).includes('p:checkout:')), 60_000);
  const offer = sent('sendMessage', U1).at(-1);
  const kb = JSON.stringify(offer?.body.reply_markup ?? {});
  check('оффер ведёт к оплате за 990 ₽', kb.includes('Забрать весь план · 990') && kb.includes('p:checkout:'), offer?.body);
  check('кружок и настроенный кейс перед оплатой', sent('sendVideoNote', U1).at(-1)?.body.video_note === 'test-circle' && /Кейс из тестовых данных/.test(String(offer?.body.text)));
  const album = JSON.parse(String(sent('sendMediaGroup', U1)[0]?.body.media ?? '[]')) as Json[];
  check('перед ценой — обложка, цифры и вся первая неделя (3 дня)', album.length === 5 && /первая неделя/.test(String(album[0]?.caption)), album);
  check('что внутри — по пунктам, с его попытками и ориентиром', /Что внутри, \d+ страниц[аы]?\n/.test(String(offer?.body.text)) && /три попытки/.test(String(offer?.body.text)) && /ориентир к концу цикла/.test(String(offer?.body.text)), offer?.body.text);

  // 4 — поддельный вебхук и недоплата
  const order = await prisma.bazaPlan.findFirstOrThrow({ where: { tgId: String(U1) } });
  await app.inject({ method: 'POST', url: '/billing/webhooks/yookassa', payload: { event: 'payment.succeeded', object: { id: 'fake_1', metadata: { kind: 'baza_plan', orderId: order.id } } } });
  check('поддельный вебхук не оплачивает', (await prisma.bazaPlan.findUniqueOrThrow({ where: { id: order.id } })).status === 'pending');
  yk.set(pay!.id as string, { ...pay!, status: 'succeeded', amount: { value: '1.00', currency: 'RUB' } });
  await app.inject({ method: 'POST', url: '/billing/webhooks/yookassa', payload: { event: 'payment.succeeded', object: { id: pay!.id, metadata: { kind: 'baza_plan' } } } });
  check('недоплата не проходит', (await prisma.bazaPlan.findUniqueOrThrow({ where: { id: order.id } })).status === 'pending');

  // 5 — оплата → PDF
  yk.set(pay!.id as string, { ...pay!, status: 'succeeded' });
  const before = sent('sendDocument', U1).length;
  await app.inject({ method: 'POST', url: '/billing/webhooks/yookassa', payload: { event: 'payment.succeeded', object: { id: pay!.id, metadata: { kind: 'baza_plan' } } } });
  const got = await until(async () => (await prisma.bazaPlan.findUniqueOrThrow({ where: { id: order.id } })).status === 'sent');
  const doc = sent('sendDocument', U1).at(-1);
  check('после оплаты ушёл PDF', got && sent('sendDocument', U1).length === before + 1 && /\.pdf/.test(String(doc?.body.document)), doc?.body);
  check('в подписи — первая тренировка с весом', /первая тренировка\nжим лёжа 4×6 с 75 кг/.test(String(doc?.body.caption)), doc?.body.caption);
  check('виджет отмечен «оплачено»', sent('editMessageWidgetData', U1).some((x) => String(x.body.chat_data).includes('paid')));
  await app.inject({ method: 'POST', url: '/billing/webhooks/yookassa', payload: { event: 'payment.succeeded', object: { id: pay!.id, metadata: { kind: 'baza_plan' } } } });
  await sleep(500);
  check('большой файл посредник отбил, запасной дорогой он дошёл', refusedByRelay > 0, refusedByRelay);
  check('повтор вебхука не шлёт файл второй раз', sent('sendDocument', U1).length === before + 1);

  // 6 — Анкета кнопками в чате с нуля (пол → цифры → дни ...), сильный уровень
  widgetsWork = false;
  await text(U2, '/plan');
  await tap(U2, 'p:goal:bench');
  check('жим с нуля — сначала вопрос «кто ты?»', /Кто ты\?/.test(lastText(U2)), lastText(U2));
  await tap(U2, 'p:psex:m');
  check('после пола — вопрос про вес и жим', /вес тела и лучший жим/.test(lastText(U2)), lastText(U2));
  await text(U2, 'вешу 75 жму 120');
  check('дальше — дни', /Сколько раз в неделю можешь жать/.test(lastText(U2)), lastText(U2));
  for (const d of ['p:days:4', 'p:exp:gt3', 'p:weak:top', 'p:pain:elbow', 'p:date:12']) await tap(U2, d);
  await until(() => /уровень: сильный/.test(lastText(U2)), 60_000);
  check('кнопками до конца: сильный, 1 490 ₽', /уровень: сильный/.test(lastText(U2)) && JSON.stringify(sent('sendMessage', U2).at(-1)?.body.reply_markup).includes('1 490'), lastText(U2));
  check('дата 12 недель → программа 12 недель', /блочная, 12 нед\./.test(lastText(U2)), lastText(U2));
  await tap(U2, 'p:edit');
  check('«изменить ответы» реально сбрасывает анкету', /У меня записано/.test(lastText(U2)), lastText(U2));
  for (const d of ['p:bench:ok', 'p:days:4', 'p:exp:gt3', 'p:weak:top', 'p:pain:elbow', 'p:date:12']) await tap(U2, d);
  await until(() => JSON.stringify(sent('sendMessage', U2).at(-1)?.body.reply_markup ?? {}).includes('p:checkout:'), 60_000);

  const order2 = await prisma.bazaPlan.findFirstOrThrow({ where: { tgId: String(U2), status: 'pending' }, orderBy: { updatedAt: 'desc' } });
  const checkoutAt = new Date('2026-11-18T10:00:00Z');
  setPlanClockForCheck(() => checkoutAt);
  await tap(U2, `p:checkout:${order2.id}`);
  const checkout = sent('sendMessage', U2).at(-1);
  check('после запроса бот открывает исходную ссылку', JSON.stringify(checkout?.body.reply_markup).includes(order2.payUrl!));
  const reminders = () => sent('sendMessage', U2).filter((x) => /Не вышло с оплатой/.test(String(x.body.text)));
  await runBazaChain(new Date(checkoutAt.getTime() + 59 * 60_000));
  check('раньше часа напоминания нет', reminders().length === 0);
  const reminderAt = new Date(checkoutAt.getTime() + 90 * 60_000);
  await runBazaChain(reminderAt);
  await runBazaChain(reminderAt);
  check('через 90 минут одно напоминание с той же ссылкой', reminders().length === 1 && JSON.stringify(reminders()[0]?.body.reply_markup).includes(order2.payUrl!));
  setPlanClockForCheck(() => new Date());

  // 6а — книга: без файла отдельное предложение, с файлом только вместе с планом
  const U10 = 900000110;
  await text(U10, '/start rost', 'Вика');
  check('книги в боте нет: прежнее предложение', /если потом захочешь личное ведение, цену книги засчитаю/.test(lastText(U10)) && !sent('sendMediaGroup', U10).length, lastText(U10));
  const freeBefore = await prisma.bazaSetting.findUnique({ where: { key: 'pdf_file_id' } });
  await send({ message: { chat: { id: OWNER }, from: { id: OWNER }, document: { file_id: 'rost-file', file_name: 'РОСТ v17.pdf' } } });
  check('Рома прислал «РОСТ»: запомнили книгу, «БАЗУ» не тронули', /книга «РОСТ» это файл/.test(lastText(OWNER)) && (await prisma.bazaSetting.findUnique({ where: { key: 'pdf_file_id' } }))?.value === freeBefore?.value, lastText(OWNER));
  await text(U10, 'книга', 'Вика');
  check('спросил про книгу: шесть экранов, без отдельной цены, кнопка плана', (JSON.parse(String(sent('sendMediaGroup', U10)[0]?.body.media ?? '[]')) as Json[]).length === 6 && /отдельно книгу не продаю/.test(lastText(U10)) && !/₽/.test(lastText(U10)) && JSON.stringify(sent('sendMessage', U10).at(-1)?.body.reply_markup).includes('b:plan'), lastText(U10));
  await text(U10, '/menu', 'Вика');
  check('меню: книга идёт вместе с планом', /Книга «РОСТ»\nвсё, что я знаю про зал, идёт вместе с планом/.test(lastText(U10)), lastText(U10));

  // 6б — план на мышцы и на жир: свои вопросы, своя программа, свой файл
  const U8 = 900000108;
  await text(U8, '/start src_ig_belok', 'Илья');
  check('метка отдельного ролика сохраняется', (await prisma.bazaLead.findUnique({ where: { tgId: String(U8) } }))?.source === 'ig_belok');
  await tap(U8, 'p:goal:mass');
  check('мышцы: первый вопрос «кто ты?»', /Кто ты\?/.test(lastText(U8)), lastText(U8));
  await tap(U8, 'p:psex:m');
  check('мышцы: 1/3 — стаж', /^▰▱▱ вопрос 1 из 3\n\nСколько уже занимаешься/.test(lastText(U8)), lastText(U8));
  await tap(U8, 'p:exp:lt1');
  check('мышцы: 2/3 — дни', /^▰▰▱ вопрос 2 из 3\n\nСколько раз в неделю готов ходить в зал/.test(lastText(U8)), lastText(U8));
  await tap(U8, 'p:days:4');
  check('мышцы: 3/3 — вес, жим по желанию', /^▰▰▰ вопрос 3 из 3/.test(lastText(U8)) && /не жмёшь, напиши просто вес/.test(lastText(U8)), lastText(U8));
  await text(U8, '72 кг', 'Илья');
  await until(() => JSON.stringify(sent('sendMessage', U8).at(-1)?.body.reply_markup ?? {}).includes('p:checkout:'), 60_000);
  const mass = lastText(U8);
  check('мышцы: предложение с его числами за 690 ₽', /«Больше мышц»/.test(mass) && /48 тренировок, 4 в неделю/.test(mass) && /белок под твой вес: 115 г/.test(mass) && /книга «РОСТ» целиком/.test(mass) && /690 ₽/.test(mass) && !/undefined|NaN|null/.test(mass), mass);
  const offerCard = sent('sendPhoto', U8).at(-1);
  check('предложение: картинка «план и книга» с кнопкой оплаты в одном сообщении', /p:checkout:/.test(String(offerCard?.body.reply_markup)) && String(offerCard?.body.caption).length <= 1024, offerCard?.body);
  const massAlbum = JSON.parse(String(sent('sendMediaGroup', U8)[0]?.body.media ?? '[]')) as Json[];
  check('мышцы: новичок выбрал 4 дня и видит 4 тренировки первой недели', massAlbum.length === 6, massAlbum.length);
  const order8 = await prisma.bazaPlan.findFirstOrThrow({ where: { tgId: String(U8) } });
  check('мышцы: платёж назван своим планом', /Больше мышц/.test(String(yk.get(order8.paymentId!)?.description)), yk.get(order8.paymentId!));
  await tap(U8, 'p:goal:fat');
  const switched = await prisma.bazaPlan.findUniqueOrThrow({ where: { id: order8.id } });
  check('сменил цель на жир: старая ссылка снята, вес помним', switched.goal === 'fat' && !switched.paymentId && switched.status === 'draft' && /^соберу план[^]*вопрос 1 из 3/.test(lastText(U8)), lastText(U8));
  for (const d of ['p:exp:y1_3', 'p:days:3']) await tap(U8, d);
  check('жир: записанный вес подтверждаем, а не спрашиваем заново', /У меня записано, всё так\?\nпарень · вес 72 кг/.test(lastText(U8)), lastText(U8));
  await tap(U8, 'p:bench:ok');
  await until(() => JSON.stringify(sent('sendMessage', U8).at(-1)?.body.reply_markup ?? {}).includes('p:checkout:'), 60_000);
  const fat = lastText(U8);
  check('жир: предложение за 990 ₽', /«Меньше жира»/.test(fat) && /36 тренировок, 3 в неделю/.test(fat) && /990 ₽/.test(fat), fat);
  const pay8 = yk.get((await prisma.bazaPlan.findUniqueOrThrow({ where: { id: order8.id } })).paymentId!)!;
  yk.set(pay8.id as string, { ...pay8, status: 'succeeded' });
  await app.inject({ method: 'POST', url: '/billing/webhooks/yookassa', payload: { event: 'payment.succeeded', object: { id: pay8.id, metadata: { kind: 'baza_plan' } } } });
  const got8 = await until(async () => (await prisma.bazaPlan.findUniqueOrThrow({ where: { id: order8.id } })).status === 'sent');
  await until(() => sent('sendDocument', U8).some((x) => x.body.document === 'rost-file'), 5_000);
  const [doc8, book8] = sent('sendDocument', U8).slice(-2);
  check('жир: после оплаты ушёл файл «Меньше жира»', got8 && /Меньше жира — Костя\.pdf/.test(String(doc8?.body.document)), doc8?.body);

  check('следом пришла книга «РОСТ»', book8?.body.document === 'rost-file', book8?.body);
  const n8 = sent('sendDocument', U8).length;
  await text(U8, 'книга', 'Илья');
  check('купил план и попросил книгу ещё раз: файл, а не предложение', sent('sendDocument', U8).length === n8 + 1 && sent('sendDocument', U8).at(-1)?.body.document === 'rost-file');

  // 7 — без ключей ЮKassa: «хочу» и /give
  delete process.env.YOOKASSA_SHOP_ID; delete process.env.YOOKASSA_SECRET_KEY;
  widgetsWork = true;
  await text(U3, 'вес 70 жим 60 на 8');
  await until(() => sent('sendMessage', U3).some((x) => /Собрать мой план/.test(JSON.stringify(x.body.reply_markup ?? {}))), 30_000);
  await send({ widget_query: { id: 'wq3', from: { id: U3, first_name: 'Аня' }, chat: { id: U3, type: 'private' }, message_id: 78, data: 'p:70:60:8:2:a:u:n:0' } }, 800);
  await until(() => /690 ₽/.test(lastText(U3)), 60_000);
  const kb3 = JSON.stringify(sent('sendMessage', U3).at(-1)?.body.reply_markup ?? {});
  check('без ЮKassa — «Хочу эту программу», цена 690', kb3.includes('Хочу эту программу') && /690 ₽/.test(lastText(U3)), lastText(U3));
  await tap(U3, 'p:want');
  check('«хочу» → заказ ждёт, Роме сказано', (await prisma.bazaPlan.findFirstOrThrow({ where: { tgId: String(U3) } })).status === 'wait');
  await text(OWNER, `/give ${U3}`);
  const ok3 = await until(async () => (await prisma.bazaPlan.findFirstOrThrow({ where: { tgId: String(U3) } })).status === 'sent');
  check('/give выдаёт файл без оплаты и книгу', ok3 && await until(() => sent('sendDocument', U3).length === 2, 5_000));

  setPlanClockForCheck(() => checkoutAt);
  process.env.YOOKASSA_SHOP_ID = 'shop'; process.env.YOOKASSA_SECRET_KEY = 'secret';
  await text(OWNER, '/set_plan_tribute https://tribute.tg/test-low https://tribute.tg/test-mid https://tribute.tg/test-high');
  const ykBeforeTribute = yk.size;
  await send({ widget_query: { id: 'wq7', from: { id: U7, first_name: 'Тест' }, chat: { id: U7, type: 'private' }, message_id: 81, data: 'p:70:60:8:2:a:u:n:0' } }, 800);
  await until(() => /p:checkout:/.test(JSON.stringify(sent('sendMessage', U7).at(-1)?.body.reply_markup ?? {})), 60_000);
  const tribute = await prisma.bazaPlan.findFirstOrThrow({ where: { tgId: String(U7) }, orderBy: { updatedAt: 'desc' } });
  check('Tribute в приоритете даже при настроенной ЮKassa', tribute.payUrl === 'https://tribute.tg/test-low' && !tribute.paymentId && yk.size === ykBeforeTribute);
  await tap(U7, `p:checkout:${tribute.id}`);
  check('ссылка Tribute доступна из новой кнопки', JSON.stringify(sent('sendMessage', U7).at(-1)?.body.reply_markup).includes(tribute.payUrl!));
  await tap(U7, `p:tribute_paid:${tribute.id}`);
  await runBazaChain(reminderAt);
  check('после заявления об оплате Tribute напоминание не приходит', /Проверю оплату/.test(lastText(U7)) &&
    !sent('sendMessage', U7).some((x) => /Не вышло с оплатой/.test(String(x.body.text))));
  await text(OWNER, '/set_plan_tribute -');
  delete process.env.YOOKASSA_SHOP_ID; delete process.env.YOOKASSA_SECRET_KEY;
  setPlanClockForCheck(() => new Date());

  // 8 — письма после результата: 1, 3, 5 и 8 дней; одно и то же не шлём дважды, в субботу молчим
  const DAY = 86_400_000;
  const seen = new Date('2026-11-15T10:00:00Z'); // воскресенье, 13:00 по Москве
  const at = (days: number) => new Date(seen.getTime() + days * DAY);
  const kbOf = (id: number) => JSON.stringify(sent('sendMessage', id).at(-1)?.body.reply_markup ?? {});
  await prisma.bazaLead.updateMany({ where: { tgId: { in: ids } }, data: { planNudge: 4, nextAt: null } });
  // U6 узнал только уровень, U2 собрал план и не оплатил
  await prisma.bazaLead.upsert({ where: { tgId: String(U6) }, create: { tgId: String(U6), benchInput: '80:90:5', benchTier: 'mid', levelFileAt: seen }, update: {} });
  await prisma.bazaPlan.deleteMany({ where: { tgId: String(U6) } });
  await prisma.bazaLead.update({ where: { tgId: String(U2) }, data: { levelFileAt: seen, planNudge: 0, planOfferAt: null } });
  await runBazaChain(new Date('2026-11-14T10:00:00Z'));
  const n6 = sent('sendMessage', U6).length;
  await runBazaChain(at(1)); await runBazaChain(at(1));
  check('письмо 1, только уровень: совет, ориентир и кнопка', sent('sendMessage', U6).length === n6 + 1 && /Один совет под твой уровень/.test(lastText(U6)) && /реально выйти на/.test(lastText(U6)) && /Собрать мой план/.test(kbOf(U6)), lastText(U6));
  check('письмо 1, план собран: «как прошла первая тренировка?»', /Как прошла первая тренировка/.test(lastText(U2)) && kbOf(U2).includes('b:did:yes'), lastText(U2));
  check('под каждым письмом есть отписка', kbOf(U6).includes('b:stop') && kbOf(U2).includes('b:stop'));
  await tap(U2, 'b:did:yes');
  check('ответ «сделал» — похвалили и подсказали', /запиши веса/.test(lastText(U2)), lastText(U2));
  await runBazaChain(at(3));
  check('письмо 2: что дальше в плане, книга и отзыв', /книга «РОСТ» целиком/.test(lastText(U2)) && /что будет дальше/.test(lastText(U2)) && /Кейс из тестовых данных/.test(lastText(U2)) && /1 490 ₽/.test(lastText(U2)), lastText(U2));
  await runBazaChain(at(6)); // пятый день, пятница, уходит в субботу: письмо ждёт воскресенья
  check('в субботу писем нет', !/что остановило/.test(lastText(U2)), lastText(U2));
  await runBazaChain(at(7));
  check('письмо 3: «что остановило?»', /что остановило/.test(lastText(U2)) && kbOf(U2).includes('b:why:price'), lastText(U2));
  await tap(U2, 'b:why:price');
  check('ответ «дорого» записан и показан Роме', (await prisma.bazaLead.findUnique({ where: { tgId: String(U2) } }))?.stopReason === 'price' && /первая неделя у тебя остаётся/.test(lastText(U2)), lastText(U2));
  await runBazaChain(at(8));
  check('письмо 4: первая тренировка второй недели с весами', /первая тренировка второй/.test(lastText(U2)) && /▪️ Жим[^\n]+ с [\d,]+ кг/.test(lastText(U2)), lastText(U2));
  const n2 = sent('sendMessage', U2).length;
  await runBazaChain(at(9)); await runBazaChain(at(12));
  check('после 4-го письма тишина, вторая цепочка не начинается', sent('sendMessage', U2).length === n2, lastText(U2));
  await tap(U6, 'b:stop');
  const n6s = sent('sendMessage', U6).length;
  await runBazaChain(at(8)); await runBazaChain(at(9));
  check('отписался: писем больше нет', /больше не пишу/.test(lastText(U6)) && sent('sendMessage', U6).length === n6s, lastText(U6));
  // пришёл давно и писем не получал: догонять не начинаем
  await prisma.bazaLead.update({ where: { tgId: String(U3) }, data: { levelFileAt: at(-20), planNudge: 0, planOfferAt: null } });
  const n3 = sent('sendMessage', U3).length;
  await runBazaChain(at(9));
  check('давним людям старые письма не догоняем', sent('sendMessage', U3).length === n3 && (await prisma.bazaLead.findUnique({ where: { tgId: String(U3) } }))?.planNudge === 4);
  // взял «БАЗУ» и пропал: 4 письма цепочки, у каждого отписка
  const U9 = 900000109;
  await prisma.bazaLead.create({ data: { tgId: String(U9), firstName: 'Олег', source: 'ig', createdAt: seen, nextAt: at(1) } });
  const chain: string[] = [];
  for (let d = 1; d <= 12; d++) {
    const before = sent('sendMessage', U9).length;
    await runBazaChain(at(d));
    if (sent('sendMessage', U9).length > before) chain.push(`${d}:${kbOf(U9).includes('b:stop') ? 'стоп' : 'нет'}`);
  }
  check('цепочка «БАЗЫ»: 4 письма, под каждым отписка', chain.length === 4 && chain.every((x) => x.endsWith('стоп')), chain);
  await text(OWNER, '/stats');
  check('/stats: цели, причины и отписки', /Собрали план: мышцы \d+, жим \d+, жир \d+/.test(lastText(OWNER)) && /дорого 1/.test(lastText(OWNER)) && /Нажали «не писать про программы»: 1/.test(lastText(OWNER)), lastText(OWNER));

  // 9 — пришёл со страницы setlyfit.ru/rost: ответы в ссылке, вопросов нет, сразу неделя и цена
  process.env.YOOKASSA_SHOP_ID = 'shop'; process.env.YOOKASSA_SECRET_KEY = 'secret';
  const U11 = 900000111, U12 = 900000112;
  const albumsOf = (id: number) => sent('sendMediaGroup', id).length;
  await text(U11, '/start web-bmb3u-80-900-5-ig', 'Артём');
  check('с сайта, жим: предложение за 990 ₽', await until(() => kbOf(U11).includes('Забрать весь план · 990')), lastText(U11));
  const l11 = await prisma.bazaLead.findUniqueOrThrow({ where: { tgId: String(U11) } });
  check('с сайта: источник, цель и цифры записаны', l11.source === 'web_ig' && l11.goal === 'bench' && l11.benchInput === '80:90:5' && l11.benchTier === 'mid', l11);
  check('с сайта: поздоровались, вопросов не задали, неделя картинками', /ответы с сайта у меня/.test(String(sent('sendMessage', U11)[0]?.body.text)) && sent('sendWidget', U11).length === 0 && !sent('sendMessage', U11).some((x) => /p:goal:|p:d:|Кто ты\?|вопрос 1 из/.test(JSON.stringify(x.body))) && albumsOf(U11) === 1, sent('sendMessage', U11).map((x) => x.body.text));
  // вернулся на страницу и собрал другой план
  await text(U11, '/start web-mma4c-72-0-0', 'Артём');
  check('с сайта, мышцы: другой план и цена 690 ₽', await until(() => kbOf(U11).includes('Забрать весь план · 690')), lastText(U11));
  const p11 = await prisma.bazaPlan.findFirstOrThrow({ where: { tgId: String(U11) } });
  check('с сайта: упор на грудь дошёл до плана', p11.goal === 'mass' && p11.weak === 'chest' && p11.days === 4 && /упор: грудь/.test(lastText(U11)) && albumsOf(U11) === 2, [p11, lastText(U11)]);
  check('источник первый, а не последний', (await prisma.bazaLead.findUniqueOrThrow({ where: { tgId: String(U11) } })).source === 'web_ig');

  // 10 — суббота: не продаём, ответы храним, в воскресенье — цена; оплату старой ссылкой выдаём в воскресенье
  const sat = new Date('2026-11-14T10:00:00Z');
  setPlanClockForCheck(() => sat);
  const paysBefore = yk.size;
  await text(U4, 'вес 80 жим 90 на 5');
  await until(() => levelCards(U4).length > 0 && sent('sendMessage', U4).length > 0, 30_000);
  await sleep(500);
  await text(U4, '/plan');
  check('суббота: про первую неделю сегодня не обещаем', /в воскресенье соберу/.test(lastText(U4)), lastText(U4));
  await tap(U4, 'p:goal:bench');
  check('суббота: выбрал цель — запомнили, «не продаю»', sent('sendWidget', U4).length === 0 && /не продаю/.test(lastText(U4)), lastText(U4));
  await send({ widget_query: { id: 'wq4', from: { id: U4, first_name: 'Лёша' }, chat: { id: U4, type: 'private' }, message_id: 79, data: 'p:80:90:5:3:b:m:n:0' } }, 600);
  const a4 = JSON.parse(String(sent('answerWidgetQuery').at(-1)?.body.data ?? '{}')) as Json;
  check('суббота: виджету «не продаю», платёж не создан', /субботу/.test(String(a4.e)) && yk.size === paysBefore, a4);
  await text(U12, '/start web-fmc3n-90-0-0-tg', 'Глеб');
  check('суббота: со страницы пришёл — ответы сохранили, цену не дали', /не продаю/.test(lastText(U12)) && albumsOf(U12) === 0 && (await prisma.bazaPlan.findFirstOrThrow({ where: { tgId: String(U12) } })).step === 'later', lastText(U12));
  check('суббота: ответы сохранены', (await prisma.bazaPlan.findFirstOrThrow({ where: { tgId: String(U4) } })).step === 'later');
  // оплатил в субботу ссылкой, созданной в четверг
  setPlanClockForCheck(() => new Date());
  await text(U5, 'вес 90 жим 100 на 3');
  await until(() => levelCards(U5).length > 0, 30_000);
  await sleep(500);
  await send({ widget_query: { id: 'wq5', from: { id: U5, first_name: 'Дима' }, chat: { id: U5, type: 'private' }, message_id: 80, data: 'p:90:100:3:3:b:t:n:0' } }, 800);
  await until(() => /p:checkout:/.test(JSON.stringify(sent('sendMessage', U5).at(-1)?.body.reply_markup ?? {})), 60_000);
  const pay5 = [...yk.values()].at(-1)!;
  setPlanClockForCheck(() => sat);
  yk.set(pay5.id as string, { ...pay5, status: 'succeeded' });
  await app.inject({ method: 'POST', url: '/billing/webhooks/yookassa', payload: { event: 'payment.succeeded', object: { id: pay5.id, metadata: { kind: 'baza_plan' } } } });
  await sleep(500);
  await runBazaChain(sat);
  check('суббота: оплата принята, файл не ушёл', sent('sendDocument', U5).length === 0 && /воскресенье/.test(lastText(U5)), lastText(U5));
  const sun = new Date('2026-11-15T09:00:00Z'); // 12:00 по Москве
  setPlanClockForCheck(() => sun);
  await runBazaChain(sun);
  const ok5 = await until(async () => (await prisma.bazaPlan.findFirstOrThrow({ where: { tgId: String(U5) } })).status === 'sent');
  check('воскресенье: файл и книга ушли', ok5 && await until(() => sent('sendDocument', U5).length === 2, 5_000));
  check('воскресенье: субботнему — цена и оплата', sent('sendMessage', U4).some((x) => JSON.stringify(x.body.reply_markup ?? {}).includes('Забрать весь план · 990')) && yk.size > paysBefore + 1, lastText(U4));
  check('воскресенье: и пришедшему со страницы — неделя и цена 1 490 ₽', await until(() => kbOf(U12).includes('Забрать весь план · 1 490')) && albumsOf(U12) === 1, lastText(U12));
  setPlanClockForCheck(() => new Date());
  check('разметка всех сообщений годится для Telegram', badHtml.length === 0, badHtml.slice(0, 5));
} finally {
  await clean();
  await app.close();
  await prisma.$disconnect();
}
console.log(failed ? `\nне прошло: ${failed}` : '\nвсё прошло');
process.exit(failed ? 1 : 0);
