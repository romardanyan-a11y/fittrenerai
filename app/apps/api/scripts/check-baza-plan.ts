/**
 * «Система жима» в @roma_baza_bot — на живой базе, Telegram и ЮKassa перехвачены (в память).
 *
 * Проверяем: виджет влезает в лимит Telegram; «вес и жим» запоминаются для анкеты; /plan шлёт виджет
 * с подставленными цифрами; ответ виджета → уровень и цена (лесенка 690 / 990 / 1 490), платёж
 * ЮKassa с metadata заказа; вебхук → проверка в API → PDF человеку, повтор вебхука второй раз не
 * шлёт, поддельный вебхук и недоплата не проходят; Telegram без виджетов → вопросы кнопками;
 * без ключей ЮKassa → «Хочу эту программу» и /give владельца; предложение через 2 дня — один раз.
 *
 *   DATABASE_URL=postgresql://... CHROMIUM_PATH=... pnpm --filter @fit/api exec tsx scripts/check-baza-plan.ts
 *
 * ⚠️ Скрипт создаёт и удаляет свои записи — не запускайте на боевой базе.
 */
import { deflateSync } from 'node:zlib';
import Fastify from 'fastify';
import { prisma } from '@fit/db';

process.env.BAZA_BOT_TOKEN = '123456789:AAEchkchkchkchkchkchkchkchkchkchkchk';
process.env.ADMIN_TELEGRAM_IDS = '900000001';
process.env.YOOKASSA_SHOP_ID = 'shop';
process.env.YOOKASSA_SECRET_KEY = 'secret';

type Json = Record<string, unknown>;
const tg: Array<{ method: string; body: Json }> = [];
const yk = new Map<string, Json & { status: string }>();
let widgetsWork = true;
const realFetch = globalThis.fetch;
globalThis.fetch = (async (url: Parameters<typeof realFetch>[0], init?: RequestInit) => {
  const u = String(url);
  if (u.startsWith('https://api.telegram.org/')) {
    const method = u.split('/').pop()!;
    let body: Json = {};
    if (typeof init?.body === 'string') body = JSON.parse(init.body) as Json;
    else if (init?.body instanceof FormData) body = Object.fromEntries([...init.body.entries()].map(([k, v]) => [k, typeof v === 'string' ? v : `<file ${(v as File).name} ${(v as File).size}>`]));
    tg.push({ method, body });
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
const ids = [U1, U2, U3, U4, U5, OWNER, 900000106, U7].map(String);
async function clean() {
  await prisma.bazaPlan.deleteMany({ where: { tgId: { in: ids } } });
  await prisma.bazaLead.deleteMany({ where: { tgId: { in: ids } } });
  await prisma.bazaSetting.deleteMany({ where: { key: { in: ['plan_video_note', 'plan_reviews', 'plan_tribute'] } } });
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
  await until(() => sent('sendPhoto', U1).length > 0, 30_000);
  const lead = await prisma.bazaLead.findUnique({ where: { tgId: String(U1) } });
  check('«вес и жим» записаны в лида', lead?.benchInput === '80:90:5' && lead.benchTier === 'mid' && lead.goal === 'bench', lead);
  const card = sent('sendPhoto', U1).at(-1);
  check('карточка результата с реакцией и «перешли другу»', !!card && /сильнее/.test(String(card.body.caption)) && /перешли другу/.test(String(card.body.caption)), card?.body.caption);
  check('сразу — предложение посмотреть свою программу за 990 ₽', sent('sendMessage', U1).some((x) => /Подстроить тренировку под меня/.test(JSON.stringify(x.body.reply_markup ?? {})) && /990 ₽/.test(String(x.body.text))));
  check('до анкеты есть тренировка с подходами, повторами и весом', sent('sendMessage', U1).some((x) => /первой тренировки[^]*▪️ Жим лёжа: \d+×\d+, [\d,]+ кг/.test(String(x.body.text))));
  check('после результата виджет уровня не шлём повторно', sent('sendWidget', U1).length === 0);

  // 1б — новый человек по /start: БАЗА и сразу запрос уровня в чате (без виджета/Mini App)
  const U6 = 900000106;
  await text(U6, '/start src_ig', 'Петя');
  check('/start → в чате запрос веса и жима + кнопки Парень/Девушка', /вес тела и лучший жим/.test(lastText(U6)) && /Девушка/.test(JSON.stringify(sent('sendMessage', U6).at(-1)?.body.reply_markup ?? {})), lastText(U6));
  await text(U6, '105 190', 'Петя');
  await until(() => sent('sendPhoto', U6).length > 0, 30_000);
  check('текст «105 190» → карточка «95%»', /95/.test(String(sent('sendPhoto', U6).at(-1)?.body.caption)), sent('sendPhoto', U6).at(-1)?.body.caption);
  await text(U6, 'ведение', 'Петя');
  check('слово «ведение» запускает анкету на личное ведение', /какая у тебя цель/.test(lastText(U6)), lastText(U6));
  await text(U6, '/menu', 'Петя');
  check('/menu показывает меню с ведением и калькулятором', /Личное ведение/.test(JSON.stringify(sent('sendMessage', U6).at(-1)?.body.reply_markup ?? {})));
  await prisma.bazaLead.deleteMany({ where: { tgId: String(U6) } });
  // 1в — девушка: кнопка «Девушка» в чате → просто «60 40» без слова «девушка»
  await text(U6, '/start', 'Аня');
  await tap(U6, 'p:sex:f');
  await text(U6, '60 40', 'Аня');
  await until(() => sent('sendPhoto', U6).length > 1, 30_000);
  const cf = String(sent('sendPhoto', U6).at(-1)?.body.caption);
  check('девушка 60 кг, жим 40: женская таблица (средний 42, «7 тысяч девушек»)', /средний 42/.test(cf) && /7 тысяч девушек/.test(cf), cf);
  check('у девушки в лиде отметка :f', (await prisma.bazaLead.findUnique({ where: { tgId: String(U6) } }))?.benchInput === '60:40:1:f');
  await prisma.bazaLead.deleteMany({ where: { tgId: String(U6) } });

  // 2 — /plan → сразу подтверждение записанных цифр прямо в чате
  await text(U1, '/plan');
  check('/plan → в чате подтверждение цифр из расчёта уровня', /у меня записано: парень, вес 80, жим 90 на 5/.test(lastText(U1)), lastText(U1));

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
  check('оффер ведёт к оплате за 990 ₽', kb.includes('К оплате · 990') && kb.includes('p:checkout:'), offer?.body);
  check('кружок и настроенный кейс перед оплатой', sent('sendVideoNote', U1).at(-1)?.body.video_note === 'test-circle' && /Кейс из тестовых данных/.test(String(offer?.body.text)));
  check('перед ценой — три страницы его программы', sent('sendMediaGroup', U1).length === 1 && /p2/.test(String(sent('sendMediaGroup', U1)[0]?.body.p2)), sent('sendMediaGroup', U1)[0]?.body.media);
  check('что внутри — по пунктам, с его попытками и ориентиром', /что внутри, \d+ страниц/.test(String(offer?.body.text)) && /три попытки/.test(String(offer?.body.text)) && /ориентир к концу цикла/.test(String(offer?.body.text)), offer?.body.text);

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
  check('в подписи — первая тренировка с весом', /первая тренировка: жим лёжа 4×6 с 75 кг/.test(String(doc?.body.caption)), doc?.body.caption);
  check('виджет отмечен «оплачено»', sent('editMessageWidgetData', U1).some((x) => String(x.body.chat_data).includes('paid')));
  await app.inject({ method: 'POST', url: '/billing/webhooks/yookassa', payload: { event: 'payment.succeeded', object: { id: pay!.id, metadata: { kind: 'baza_plan' } } } });
  await sleep(500);
  check('повтор вебхука не шлёт файл второй раз', sent('sendDocument', U1).length === before + 1);

  // 6 — Анкета кнопками в чате с нуля (пол → цифры → дни ...), сильный уровень
  widgetsWork = false;
  await text(U2, '/plan');
  check('новый /plan — сначала вопрос «кто ты?»', await until(
    () => /кто ты\?/.test(String(sent('sendMessage', U2)[0]?.body.text)),
    5_000,
  ), sent('sendMessage', U2)[0]?.body.text);
  await tap(U2, 'p:psex:m');
  check('после пола — вопрос про вес и жим', /вес тела и лучший жим/.test(lastText(U2)), lastText(U2));
  await text(U2, 'вешу 75 жму 120');
  check('дальше — дни', /сколько раз в неделю/.test(lastText(U2)), lastText(U2));
  for (const d of ['p:days:4', 'p:exp:gt3', 'p:weak:top', 'p:pain:elbow', 'p:date:12']) await tap(U2, d);
  await until(() => /уровень: сильный/.test(lastText(U2)), 60_000);
  check('кнопками до конца: сильный, 1 490 ₽', /уровень: сильный/.test(lastText(U2)) && JSON.stringify(sent('sendMessage', U2).at(-1)?.body.reply_markup).includes('1 490'), lastText(U2));
  check('дата 12 недель → программа 12 недель', /блочная, 12 нед\./.test(lastText(U2)), lastText(U2));
  await tap(U2, 'p:edit');
  check('«изменить ответы» реально сбрасывает анкету', /у меня записано/.test(lastText(U2)), lastText(U2));
  for (const d of ['p:bench:ok', 'p:days:4', 'p:exp:gt3', 'p:weak:top', 'p:pain:elbow', 'p:date:12']) await tap(U2, d);
  await until(() => JSON.stringify(sent('sendMessage', U2).at(-1)?.body.reply_markup ?? {}).includes('p:checkout:'), 60_000);

  const order2 = await prisma.bazaPlan.findFirstOrThrow({ where: { tgId: String(U2), status: 'pending' }, orderBy: { updatedAt: 'desc' } });
  const checkoutAt = new Date('2026-11-18T10:00:00Z');
  setPlanClockForCheck(() => checkoutAt);
  await tap(U2, `p:checkout:${order2.id}`);
  const checkout = sent('sendMessage', U2).at(-1);
  check('после запроса бот открывает исходную ссылку', JSON.stringify(checkout?.body.reply_markup).includes(order2.payUrl!));
  const reminders = () => sent('sendMessage', U2).filter((x) => /Если с оплатой что-то не вышло/.test(String(x.body.text)));
  await runBazaChain(new Date(checkoutAt.getTime() + 59 * 60_000));
  check('раньше часа напоминания нет', reminders().length === 0);
  const reminderAt = new Date(checkoutAt.getTime() + 90 * 60_000);
  await runBazaChain(reminderAt);
  await runBazaChain(reminderAt);
  check('через 90 минут одно напоминание с той же ссылкой', reminders().length === 1 && JSON.stringify(reminders()[0]?.body.reply_markup).includes(order2.payUrl!));
  setPlanClockForCheck(() => new Date());

  // 7 — без ключей ЮKassa: «хочу» и /give
  delete process.env.YOOKASSA_SHOP_ID; delete process.env.YOOKASSA_SECRET_KEY;
  widgetsWork = true;
  await text(U3, 'вес 70 жим 60 на 8');
  await until(() => sent('sendMessage', U3).some((x) => /Подстроить тренировку под меня/.test(JSON.stringify(x.body.reply_markup ?? {}))), 30_000);
  await send({ widget_query: { id: 'wq3', from: { id: U3, first_name: 'Аня' }, chat: { id: U3, type: 'private' }, message_id: 78, data: 'p:70:60:8:2:a:u:n:0' } }, 800);
  await until(() => /690 ₽/.test(lastText(U3)), 60_000);
  const kb3 = JSON.stringify(sent('sendMessage', U3).at(-1)?.body.reply_markup ?? {});
  check('без ЮKassa — «Хочу эту программу», цена 690', kb3.includes('Хочу эту программу') && /690 ₽/.test(lastText(U3)), lastText(U3));
  await tap(U3, 'p:want');
  check('«хочу» → заказ ждёт, Роме сказано', (await prisma.bazaPlan.findFirstOrThrow({ where: { tgId: String(U3) } })).status === 'wait');
  await text(OWNER, `/give ${U3}`);
  const ok3 = await until(async () => (await prisma.bazaPlan.findFirstOrThrow({ where: { tgId: String(U3) } })).status === 'sent');
  check('/give выдаёт файл без оплаты', ok3 && sent('sendDocument', U3).length === 1);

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
    !sent('sendMessage', U7).some((x) => /Если с оплатой что-то не вышло/.test(String(x.body.text))));
  await text(OWNER, '/set_plan_tribute -');
  delete process.env.YOOKASSA_SHOP_ID; delete process.env.YOOKASSA_SECRET_KEY;
  setPlanClockForCheck(() => new Date());

  // 8 — предложение через 2 дня, один раз, не в субботу
  await prisma.bazaLead.update({ where: { tgId: String(U2) }, data: { levelFileAt: new Date('2026-11-15T10:00:00Z'), benchTier: 'high', planOfferAt: null } }).catch(() => undefined);
  await prisma.bazaLead.upsert({ where: { tgId: String(OWNER) }, create: { tgId: String(OWNER), levelFileAt: new Date('2026-11-15T10:00:00Z'), benchTier: 'low' }, update: { levelFileAt: new Date('2026-11-15T10:00:00Z'), planOfferAt: null } });
  const saturday = new Date('2026-11-14T10:00:00Z');
  await runBazaChain(saturday);
  check('в субботу предложений нет', !sent('sendMessage', OWNER).some((x) => /как тебе файл/.test(String(x.body.text))));
  const wed = new Date('2026-11-18T10:00:00Z'); // 13:00 по Москве
  await runBazaChain(wed);
  await runBazaChain(wed);
  const offers = sent('sendMessage', OWNER).filter((x) => /как тебе файл/.test(String(x.body.text)));
  check('предложение ушло один раз, с ценой уровня', offers.length === 1 && /690 ₽/.test(String(offers[0]?.body.text)), offers.map((x) => x.body.text));
  check('в предложении на второй день есть настроенный кейс', /Кейс из тестовых данных/.test(String(offers[0]?.body.text)));
  // 8б — дожим: 2-е письмо (картинка первой недели) через 4 дня, 3-е через 7, потом тишина
  await prisma.bazaLead.update({ where: { tgId: String(OWNER) }, data: { benchInput: '70:60:5' } });
  const d4 = new Date('2026-11-20T10:00:00Z'); // пятница, 13:00 по Москве — до заката
  const photosBefore = sent('sendPhoto', OWNER).length;
  await runBazaChain(d4);
  await until(() => sent('sendPhoto', OWNER).length > photosBefore, 60_000);
  check('дожим 2: картинка первой недели с весами из его жима', /первая неделя/.test(String(sent('sendPhoto', OWNER).at(-1)?.body.caption)), sent('sendPhoto', OWNER).at(-1)?.body.caption);
  const d7 = new Date('2026-11-23T10:00:00Z'); // понедельник
  await runBazaChain(d7);
  check('дожим 3: частые вопросы и «больше не буду»', /больше не буду/.test(lastText(OWNER)), lastText(OWNER));
  const n3 = sent('sendMessage', OWNER).length;
  await runBazaChain(new Date(d7.getTime() + 3 * 86400_000));
  check('после 3-го письма — тишина', !sent('sendMessage', OWNER).slice(n3).some((x) => /Собрать мою систему/.test(JSON.stringify(x.body.reply_markup ?? {}))));

  // 9 — суббота: не продаём, ответы храним, в воскресенье — цена; оплату старой ссылкой выдаём в воскресенье
  process.env.YOOKASSA_SHOP_ID = 'shop'; process.env.YOOKASSA_SECRET_KEY = 'secret';
  const sat = new Date('2026-11-14T10:00:00Z');
  setPlanClockForCheck(() => sat);
  const paysBefore = yk.size;
  await text(U4, 'вес 80 жим 90 на 5');
  await until(() => sent('sendPhoto', U4).length > 0 && sent('sendMessage', U4).length > 0, 30_000);
  await sleep(500);
  await text(U4, '/plan');
  check('суббота: /plan — без виджета, «не продаю»', sent('sendWidget', U4).length === 0 && /не продаю/.test(lastText(U4)), lastText(U4));
  await send({ widget_query: { id: 'wq4', from: { id: U4, first_name: 'Лёша' }, chat: { id: U4, type: 'private' }, message_id: 79, data: 'p:80:90:5:3:b:m:n:0' } }, 600);
  const a4 = JSON.parse(String(sent('answerWidgetQuery').at(-1)?.body.data ?? '{}')) as Json;
  check('суббота: виджету «не продаю», платёж не создан', /субботу/.test(String(a4.e)) && yk.size === paysBefore, a4);
  check('суббота: ответы сохранены', (await prisma.bazaPlan.findFirstOrThrow({ where: { tgId: String(U4) } })).step === 'later');
  // оплатил в субботу ссылкой, созданной в четверг
  setPlanClockForCheck(() => new Date());
  await text(U5, 'вес 90 жим 100 на 3');
  await until(() => sent('sendPhoto', U5).length > 0, 30_000);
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
  check('воскресенье: файл ушёл', ok5 && sent('sendDocument', U5).length === 1);
  check('воскресенье: субботнему — цена и оплата', sent('sendMessage', U4).some((x) => JSON.stringify(x.body.reply_markup ?? {}).includes('К оплате · 990')) && yk.size > paysBefore + 1, lastText(U4));
  setPlanClockForCheck(() => new Date());
} finally {
  await clean();
  await app.close();
  await prisma.$disconnect();
}
console.log(failed ? `\nне прошло: ${failed}` : '\nвсё прошло');
process.exit(failed ? 1 : 0);
