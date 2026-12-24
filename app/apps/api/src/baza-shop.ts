import { prisma } from '@fit/db';
import { buildBenchPlan, cycleGain, planLength, planSummary, type BenchPlanInput, type BenchTier } from '@fit/domain';
import { botUsername, TG_API, TG_TIMEOUT_MS } from './telegram-bot.js';
import { benchPercentile, benchTier, benchVerdict, levelName, levelReaction, oneRepMax, parseBench, type BenchInput } from './baza-level.js';
import { planHtml, renderLevelCard, renderPlanPdf, renderPlanPreviews } from './baza-plan-pdf.js';
import { FOCUS, programFacts, programKeyFor, renderProgramPdf, renderProgramPreviews, type RostProgramInput } from './baza-program-pdf.js';
import { BOOK_INSIDE, sendBookWithPlan } from './baza-book.js';
import { renderOfferCard } from './baza-offer-card.js';
import { plural } from './rost-doc.js';
import { parseLevelData, parseWidgetData, type SiteAnswers, type WidgetAnswers } from './baza-widget.js';
import { appButton } from './baza-app-link.js';
import { blue, green, h, lines, list, paras, progress, quote, textFields, type Text } from './baza-text.js';
import { tributeCode, tributeProducts, tributeWebhookUrl, type TributeProduct, type TributePurchase } from './baza-tribute.js';
import { bazaBookFile, bazaCall as call, bazaOwner, bazaSay as say, bazaSayCard as sayCard, EFFECT_PARTY, bazaSendFree, bazaTellRoma as tellRoma, bazaToken, restTime } from './baza-bot.js';

/**
 * Личный план в @roma_baza_bot. С 23.12.2026 целей три, путь один:
 *   «БАЗА» → «что хочешь больше всего?» → 3–5 вопросов кнопками → первая неделя картинками бесплатно
 *   → цена лесенкой 690 / 990 / 1 490 ₽ → оплата → PDF под человека → письма через 1, 3, 5 и 8 дней.
 *   bench — «Система жима» (buildBenchPlan), mass и fat — программа «РОСТ» на 12 недель (baza-program-pdf.ts).
 * Полные бесплатные программы по уровню жима перед предложением больше не шлём: бесплатная программа одна, в «БАЗЕ».
 * Оплата подтверждается тремя путями: вебхук ЮKassa (billing.ts отдаёт сюда платежи с metadata.kind = baza_plan),
 * кнопка «Проверить оплату», час в /cron/tick.
 *
 * Ключи ЮKassa: YOOKASSA_SHOP_ID / YOOKASSA_SECRET_KEY в .env, иначе команда Ромы в чате с ботом
 * «/kassa <shopId> <секретный ключ>» (сообщение с ключом бот удаляет). У всех трёх планов при
 * стандартных ценах ссылка ведёт в Tribute (24.12.2026 ЮKassa перестала принимать ключ), ЮKassa — резерв.
 */

export const PLAN_PRICE: Record<BenchTier, number> = { low: 690, mid: 990, high: 1490 };
const TIER_NAME: Record<BenchTier, string> = { low: 'ниже среднего', mid: 'средний', high: 'сильный' };
const kg = (x: number) => String(Math.round(x * 10) / 10).replace('.', ',');
const kgRange = (lo: number, hi: number) => (kg(lo) === kg(hi) ? kg(lo) : `${kg(lo)}–${kg(hi)}`);
/** 1490 → «1 490» */
const rub = (x: number | null | undefined) => String(x ?? 0).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');

/**
 * Суббота (решение Ромы 12.11.2026: «лучше в субботу не продавать»). С пятницы 15:00 до конца субботы
 * по Москве (restTime, как у писем цепочки) бот не даёт цену и ссылку на оплату: ответы анкеты
 * сохраняет, а в воскресенье днём присылает цену сам. Кто оплатил старой ссылкой — файл после субботы.
 */
const SABBATH_TEXT = h`<b>С вечера пятницы до конца субботы я не продаю</b>, у меня день отдыха 🙏\n\n${quote('ответы сохранил, в воскресенье пришлю тебе программу и цену сам')}`;
let clock = () => new Date();
const sabbath = () => restTime(clock());
/** Только для scripts/check-baza-plan.ts: проверить субботу в любой день. */
export const setPlanClockForCheck = (f: () => Date) => { clock = f; };

type Markup = { inline_keyboard: Array<Array<Record<string, unknown>>> };
type PlanRow = Awaited<ReturnType<typeof prisma.bazaPlan.findFirstOrThrow>>;

export type PlanGoal = 'bench' | 'mass' | 'fat';
const isGoal = (v: string): v is PlanGoal => v === 'bench' || v === 'mass' || v === 'fat';
/** Заказы до 23.12.2026 цели не знали: это всегда жим. */
const goalOf = (o: { goal: string | null }): PlanGoal => (o.goal === 'mass' || o.goal === 'fat' ? o.goal : 'bench');
const PRODUCT: Record<PlanGoal, string> = { bench: '«Система жима»', mass: 'План «Больше мышц»', fat: 'План «Меньше жира»' };
/** Лид хранит цель словами старой анкеты: muscle | bench | fat. */
const leadGoal = (g: PlanGoal) => (g === 'mass' ? 'muscle' : g);

export async function prices(): Promise<Record<BenchTier, number>> {
  const s = await prisma.bazaSetting.findUnique({ where: { key: 'plan_prices' } }).catch(() => null);
  const n = (s?.value ?? '').split(/\s+/).map(Number);
  return n.length === 3 && n.every((x) => x >= 100 && x <= 100000) ? { low: n[0]!, mid: n[1]!, high: n[2]! } : PLAN_PRICE;
}

const TRIBUTE_KEY = 'plan_tribute';
const CONFIRMATION = 'Спасибо! Проверю оплату и пришлю файл сюда 🤝';
const TRIBUTE_CONFIRMATION = h`<b>Спасибо!</b> Проверю оплату и пришлю файл сюда 🤝`;

async function planProof() {
  const rows = await prisma.bazaSetting.findMany({
    where: { key: { in: ['plan_video_note', 'plan_reviews'] } },
  }).catch(() => []);
  return {
    video: rows.find(({ key }) => key === 'plan_video_note')?.value,
    reviews: rows.find(({ key }) => key === 'plan_reviews')?.value,
  };
}

function reviewText(reviews: string | undefined) {
  return reviews ? h`<b>Результаты ребят, с которыми я работал</b>\n${quote(reviews)}` : null;
}

function isTributeUrl(link: string): boolean {
  try {
    const url = new URL(link);
    return url.protocol === 'https:' && !url.username && !url.password && !url.port &&
      (url.hostname === 'tribute.tg' || url.hostname === 'web.tribute.tg' || url.hostname === 'trbt.cc' ||
       (['t.me', 'telegram.me'].includes(url.hostname) && /^\/tribute(?:\/|$)/i.test(url.pathname)));
  } catch {
    return false;
  }
}

async function tributeLinks(): Promise<Record<BenchTier, string> | null> {
  const setting = await prisma.bazaSetting.findUnique({ where: { key: TRIBUTE_KEY } });
  const links = setting?.value.split(/\s+/);
  return links?.length === 3 && links.every(isTributeUrl) ? { low: links[0]!, mid: links[1]!, high: links[2]! } : null;
}

function tributeStatus(links: Awaited<ReturnType<typeof tributeLinks>>): string {
  return `Tribute: новичок ${links?.low ? '✅' : '—'}, средний ${links?.mid ? '✅' : '—'}, сильный ${links?.high ? '✅' : '—'}`;
}

export async function planTributeStatus(): Promise<string> {
  return `${tributeStatus(await tributeLinks())}\n${await tributeAutoStatus()}`;
}

/* ---- Tribute сам сообщает об оплате (baza-tribute.ts) ---- */

const setting = async (key: string) => (await prisma.bazaSetting.findUnique({ where: { key } }).catch(() => null))?.value;
const saveSetting = (key: string, value: string) => prisma.bazaSetting.upsert({ where: { key }, create: { key, value }, update: { value } });

export const tributeKey = () => setting('tribute_key');
/** Пришло настоящее уведомление: ключ и адрес на месте, можно обещать файл сразу после оплаты. */
export const tributeSeen = () => saveSetting('tribute_seen', new Date().toISOString());
const tributeAuto = async () => Boolean(await tributeKey() && await setting('tribute_seen'));

async function tributeAutoStatus(): Promise<string> {
  if (!await tributeKey()) return 'После оплаты в Tribute программу отправляешь ты (/give). Чтобы бот отправлял сам: /tribute_key ключ';
  const seen = await setting('tribute_seen');
  return seen
    ? `После оплаты в Tribute бот отправляет программу сам, последнее уведомление ${new Date(seen).toLocaleString('ru-RU', { timeZone: 'Europe/Moscow', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })}`
    : `Ключ Tribute есть, уведомлений ещё не было. Проверь адрес в Tribute (⋯ → Настройки → API-ключи → URL вебхука): ${tributeWebhookUrl()}`;
}

/** Какой товар Tribute какому уровню соответствует: по ссылке, а если вид ссылки незнакомый — по цене. */
function matchProducts(rows: TributeProduct[], links: Record<BenchTier, string>): Partial<Record<BenchTier, TributeProduct>> {
  const out: Partial<Record<BenchTier, TributeProduct>> = {};
  for (const tier of ['low', 'mid', 'high'] as const) {
    const code = tributeCode(links[tier]);
    const own = (r: TributeProduct) => [r.link, r.webLink].some((l) => l && (l === links[tier] || (code && tributeCode(l) === code)));
    const priced = rows.filter((r) => r.currency.toLowerCase() === 'rub' && r.amount === PLAN_PRICE[tier] * 100);
    const found = rows.find(own) ?? (priced.length === 1 ? priced[0] : undefined);
    if (found) out[tier] = found;
  }
  return out;
}

/** Обновить список товаров по ключу и ссылкам. null — Tribute не ответил или ссылок нет. */
async function syncTributeProducts(rows?: TributeProduct[]) {
  const [key, links] = [await tributeKey(), await tributeLinks()];
  const list = rows ?? (key ? await tributeProducts(key) : null);
  if (!links || !Array.isArray(list)) return null;
  const found = matchProducts(list, links);
  await saveSetting('tribute_products', Object.entries(found).map(([tier, p]) => `${p.id}:${tier}`).join(' '));
  return found;
}

async function tierOfProduct(id: number): Promise<BenchTier | null> {
  const read = async () => (await setting('tribute_products') ?? '').split(' ').map((x) => x.split(':')).find(([p]) => p === String(id))?.[1] as BenchTier | undefined;
  return await read() ?? (await syncTributeProducts() ? await read() : undefined) ?? null;
}

const TIER_RANK: Record<BenchTier, number> = { low: 0, mid: 1, high: 2 };

/** Оплата плана в Tribute подтверждена самим Tribute: отмечаем заказ и отправляем файл. */
export async function onTributePurchase(p: TributePurchase): Promise<void> {
  if (!p.product_id || !p.purchase_id || !p.telegram_user_id) return;
  const paymentId = `tribute_${p.purchase_id}`;
  if (await prisma.bazaPlan.count({ where: { paymentId } })) return; // то же событие ещё раз
  const tier = await tierOfProduct(p.product_id);
  if (!tier) return; // другой товар: книга, донат
  const tgId = String(p.telegram_user_id);
  const orders = await prisma.bazaPlan.findMany({
    where: { tgId, status: { in: ['draft', 'pending', 'wait'] } },
    orderBy: [{ tributePaidAt: { sort: 'desc', nulls: 'last' } }, { updatedAt: 'desc' }],
  });
  const ready = (o: PlanRow) => Boolean(planDoc({ ...o, tier: o.tier ?? 'mid' }));
  const order = orders.find((o) => o.payUrl && ready(o)) ?? orders.find(ready);
  if (order) { await applyTribute(order, p.purchase_id, tier); return; }
  // открыл товар в Tribute мимо анкеты: запоминаем оплату, программа уйдёт сразу после ответов (finish)
  if (await setting(prepaidKey(tgId))) return;
  await saveSetting(prepaidKey(tgId), `${p.purchase_id}:${tier}`);
  void tellRoma(`💳 Оплата в Tribute: «${p.product_name ?? 'Система жима'}», id ${tgId}. Анкеты ещё нет, попросил ответить на вопросы. Ответит, и программа уйдёт сама`);
  await say(tgId, h`<b>Оплата прошла</b> ✅\nосталось ответить на вопросы, чтобы я посчитал веса под тебя. файл придёт сразу после них 👇`, { inline_keyboard: [[blue({ text: 'Ответить на вопросы', callback_data: 'p:start' })]] }).catch(() => undefined);
}

const prepaidKey = (tgId: string) => `tribute_prepaid_${tgId}`;

/** Привязать покупку к заказу и отправить файл. Анкета заказа заполнена. */
async function applyTribute(order: PlanRow, purchaseId: number | string, tier: BenchTier): Promise<void> {
  const paymentId = `tribute_${purchaseId}`;
  const need = tierOf(order);
  const priceRub = order.priceRub ?? (await prices())[need];
  if (TIER_RANK[tier] < TIER_RANK[need]) {
    // оплатил по старой ссылке программу дешевле той, что собрана сейчас: решает Рома
    if (await setting(paymentId)) return;
    await saveSetting(paymentId, 'оплачен другой уровень');
    await prisma.bazaPlan.updateMany({ where: { id: order.id, tributePaidAt: null }, data: { status: 'wait', tributePaidAt: new Date() } });
    void tellRoma(`💳 Оплата в Tribute, id ${order.tgId}: оплачен уровень «${TIER_NAME[tier]}», а собрана программа «${TIER_NAME[need]}» за ${rub(priceRub)} ₽. Отправить её: /give ${order.tgId}`);
    await say(order.tgId, TRIBUTE_CONFIRMATION).catch(() => undefined);
    return;
  }
  const moved = await prisma.bazaPlan.updateMany({
    where: { id: order.id, status: { in: ['draft', 'pending', 'wait'] } },
    data: { status: 'paid', paidAt: new Date(), paymentId, tier: need, priceRub },
  }).catch(() => ({ count: 0 })); // paymentId уникален: два одинаковых события сразу отметят заказ один раз
  if (moved.count) await paidOrder({ ...order, tier: need, priceRub });
}

export async function onTributeRefund(p: TributePurchase): Promise<void> {
  if (await prisma.bazaPlan.count({ where: { paymentId: `tribute_${p.purchase_id}` } })) {
    void tellRoma(`↩️ Tribute вернул деньги: «${p.product_name ?? 'Система жима'}», id ${p.telegram_user_id}`);
  }
}

/** Деньги пришли: сказать Роме и отправить файл (в субботу — в воскресенье утром). Файл собирается до минуты, его не ждём. */
async function paidOrder(order: PlanRow): Promise<void> {
  void tellRoma(`💳 оплата, ${PRODUCT[goalOf(order)]}: ${order.firstName ?? 'без имени'} (id ${order.tgId}) · ${rub(order.priceRub)} ₽ · ${TIER_NAME[order.tier as BenchTier] ?? ''}`);
  if (sabbath()) { await say(order.tgId, h`<b>Оплата прошла</b> ✅\nсегодня у меня день отдыха, файл пришлю в воскресенье утром 🙏`).catch(() => undefined); return; }
  await say(order.tgId, h`<b>Оплата прошла, красава!</b> ✅\nсобираю твой файл, это до минуты ⏳`, undefined, EFFECT_PARTY).catch(() => undefined);
  void deliver(order.id);
}

/* ------------------------------ ЮKassa ------------------------------ */

async function kassa(): Promise<{ shopId: string; secret: string } | null> {
  if (process.env.YOOKASSA_SHOP_ID && process.env.YOOKASSA_SECRET_KEY) {
    return { shopId: process.env.YOOKASSA_SHOP_ID, secret: process.env.YOOKASSA_SECRET_KEY };
  }
  const rows = await prisma.bazaSetting.findMany({ where: { key: { in: ['yk_shop_id', 'yk_secret'] } } }).catch(() => []);
  const shopId = rows.find((r) => r.key === 'yk_shop_id')?.value;
  const secret = rows.find((r) => r.key === 'yk_secret')?.value;
  return shopId && secret ? { shopId, secret } : null;
}
const auth = (k: { shopId: string; secret: string }) => `Basic ${Buffer.from(`${k.shopId}:${k.secret}`).toString('base64')}`;

let botName = '';
async function botUser(): Promise<string> {
  if (botName) return botName;
  const r = await call('getMe', {}).catch(() => null) as { result?: { username?: string } } | null;
  botName = r?.result?.username ?? 'roma_baza_bot';
  return botName;
}

async function createPayment(order: PlanRow): Promise<{ id: string; url: string } | null> {
  const k = await kassa();
  if (!k || !order.priceRub) return null;
  const res = await fetch('https://api.yookassa.ru/v3/payments', {
    method: 'POST',
    headers: { Authorization: auth(k), 'Idempotence-Key': `${order.id}:${order.priceRub}${order.remindedAt ? ':r' : ''}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      amount: { value: order.priceRub.toFixed(2), currency: 'RUB' },
      capture: true,
      confirmation: { type: 'redirect', return_url: `https://t.me/${await botUser()}` },
      description: `${PRODUCT[goalOf(order)]}: личная программа`.slice(0, 128),
      metadata: { kind: 'baza_plan', orderId: order.id, tgId: order.tgId },
    }),
    signal: AbortSignal.timeout(12_000),
  });
  if (!res.ok) throw new Error(`YOOKASSA_${res.status} ${(await res.text()).slice(0, 200)}`);
  const p = (await res.json()) as { id: string; confirmation?: { confirmation_url?: string } };
  const url = p.confirmation?.confirmation_url;
  if (!p.id || !url?.startsWith('https://')) throw new Error('ЮKassa не вернула ссылку на оплату');
  return { id: p.id, url };
}

/** Статус платежа из API ЮKassa — единственный источник правды (тело вебхука подделать можно). */
async function paymentStatus(id: string): Promise<{ status: string; orderId?: string; amount?: number } | null> {
  const k = await kassa();
  if (!k) return null;
  const res = await fetch(`https://api.yookassa.ru/v3/payments/${encodeURIComponent(id)}`, { headers: { Authorization: auth(k) }, signal: AbortSignal.timeout(12_000) });
  if (res.status === 401) return { status: 'denied' }; // ключ отозвали или заменили: платёж уже не проверить
  if (!res.ok) return null;
  const p = (await res.json()) as { status?: string; amount?: { value?: string }; metadata?: Record<string, string> };
  return { status: p.status ?? 'unknown', orderId: p.metadata?.orderId, amount: p.amount?.value ? Number(p.amount.value) : undefined };
}

/** Проверить платёж заказа; оплачен — отметить и выдать файл. true — оплачено. */
export async function checkPlanPayment(paymentId: string): Promise<boolean> {
  const p = await paymentStatus(paymentId);
  if (!p || !p.orderId) return false;
  const order = await prisma.bazaPlan.findUnique({ where: { id: p.orderId } });
  if (!order || order.paymentId !== paymentId) return false;
  if (p.status === 'canceled') {
    await prisma.bazaPlan.updateMany({ where: { id: order.id, status: 'pending' }, data: { status: 'draft', step: 'done', paymentId: null, payUrl: null, checkoutOpenedAt: null, remindedAt: null } });
    return false;
  }
  if (p.status !== 'succeeded') return false;
  if (order.priceRub && p.amount != null && p.amount + 0.001 < order.priceRub) return false;
  const moved = await prisma.bazaPlan.updateMany({ where: { id: order.id, status: { in: ['pending', 'draft', 'wait'] } }, data: { status: 'paid', paidAt: new Date() } });
  if (moved.count) {
    await paidOrder(order);
  }
  return true;
}

/** Ссылка Tribute на план: только пока цена в боте та же, что у товара. */
const tributeFor = async (tier: BenchTier, price: number | null) => (price === PLAN_PRICE[tier] ? (await tributeLinks())?.[tier] : undefined);

/**
 * Старая ссылка ЮKassa, по которой уже не заплатить (платёж отменён или ЮKassa не принимает ключ), меняется на ссылку
 * Tribute. ЮKassa не ответила — ссылку не трогаем: человек мог по ней заплатить.
 */
async function withLivePayUrl(o: PlanRow): Promise<PlanRow> {
  if (!o.paymentId || !o.payUrl || !o.tier || !['draft', 'pending', 'wait'].includes(o.status)) return o;
  const status = (await paymentStatus(o.paymentId).catch(() => null))?.status;
  if (status !== 'denied' && status !== 'canceled') return o;
  const tribute = await tributeFor(o.tier as BenchTier, o.priceRub);
  if (!tribute) return o;
  await prisma.bazaPlan.updateMany({
    where: { id: o.id, paymentId: o.paymentId, status: { in: ['draft', 'pending', 'wait'] }, tributePaidAt: null },
    data: { status: 'draft', paymentId: null, payUrl: tribute, checkoutOpenedAt: null, remindedAt: null },
  });
  return prisma.bazaPlan.findUniqueOrThrow({ where: { id: o.id } });
}

/** Из вебхука ЮKassa (billing.ts): платёж с metadata.kind = baza_plan. */
export async function onBazaPaymentWebhook(paymentId: string): Promise<void> {
  if (paymentId) await checkPlanPayment(paymentId).catch(() => undefined);
}

/** Пока человек на странице оплаты — сами спрашиваем ЮKassa раз в 20 с, 20 минут. */
const watching = new Set<string>();
function watch(paymentId: string) {
  if (watching.has(paymentId)) return;
  watching.add(paymentId);
  let n = 0;
  const t = setInterval(() => {
    n++;
    checkPlanPayment(paymentId).then((paid) => {
      if (paid || n >= 60) { clearInterval(t); watching.delete(paymentId); }
    }).catch(() => undefined);
  }, 20_000);
  t.unref?.();
}

/* ------------------------------ выдача файла ------------------------------ */

export function benchInputOf(o: PlanRow): BenchPlanInput | null {
  if (!o.bw || !o.weight || !o.reps || !o.days || !o.exp || !o.weak || !o.pain || !o.tier) return null;
  return {
    bw: o.bw, weight: o.weight, reps: o.reps, days: o.days as 2 | 3 | 4,
    exp: o.exp as BenchPlanInput['exp'], weak: o.weak as BenchPlanInput['weak'], pain: o.pain as BenchPlanInput['pain'],
    weeks: o.weeks || null, tier: o.tier as BenchTier,
    percentile: benchPercentile(o.bw, oneRepMax(o.weight, o.reps), o.female),
    female: o.female,
  };
}

export function programInputOf(o: PlanRow): RostProgramInput | null {
  const goal = goalOf(o);
  if (goal === 'bench' || !o.bw || !o.days || !o.exp) return null;
  const exp = o.exp as BenchPlanInput['exp'];
  return {
    name: o.firstName ?? '', goal, key: programKeyFor(exp, o.days), bw: o.bw, female: o.female, fresh: exp === 'lt1',
    max: o.weight ? oneRepMax(o.weight, o.reps ?? 1) : null,
    // у планов на мышцы в weak лежит упор: что подтянуть первым
    focus: goal === 'mass' && o.weak && FOCUS[o.weak] ? o.weak : null,
  };
}

/** Ступень цены: в жиме по уровню, в остальных целях по стажу. */
const tierOf = (o: PlanRow): BenchTier => goalOf(o) === 'bench'
  ? benchTier({ bw: o.bw!, weight: o.weight!, reps: o.reps!, female: o.female })
  : o.exp === 'gt3' ? 'high' : o.exp === 'y1_3' ? 'mid' : 'low';

/** План человека: числа для сообщений, картинки и файл. null — анкета не заполнена. */
interface PlanDoc {
  weeks: number;
  /** название и объём для картинки предложения */
  title: string;
  volume: string;
  /** вступление, итог и «что внутри» для предложения */
  intro: Text;
  inside: string[];
  pages: number | null;
  first: string;
  promise: string;
  /** подпись к файлу после оплаты */
  caption: Text;
  /** первая тренировка второй недели, по строкам */
  second: string[];
  previews(): Promise<Buffer[]>;
  pdf(): Promise<Buffer>;
}

function planDoc(o: PlanRow): PlanDoc | null {
  return goalOf(o) === 'bench' ? benchDoc(o) : programDoc(o);
}

function benchDoc(o: PlanRow): PlanDoc | null {
  const inp = benchInputOf(o);
  if (!inp) return null;
  const plan = buildBenchPlan(inp);
  const name = o.firstName ?? '';
  const workouts = plan.weeks.reduce((n, w) => n + w.days.length, 0);
  const max = oneRepMax(inp.weight, inp.reps);
  const pct = benchPercentile(inp.bw, max, inp.female);
  const goalPct = benchPercentile(inp.bw, plan.goal[1], inp.female);
  const first = plan.weeks[0]!.days[0]!.items[0]!;
  const start = `${first.name.toLowerCase()} ${first.sets}×${first.reps} с ${kg(first.kg ?? 0)} кг`;
  const weak: Record<string, string> = {
    bottom: 'упражнение под твою слабую точку у груди: жим с паузой',
    middle: 'упражнение под твою слабую точку в середине: Spoto-жим',
    top: 'упражнение под твою слабую точку вверху: жим узким хватом',
    unknown: 'тест, который покажет твою слабую точку',
  };
  const pain: Record<string, string> = { shoulder: 'поправки под плечо: без тяжёлых одиночек и брусьев', elbow: 'поправки под локоть: без французского жима', wrist: 'поправки под кисть: бинты и нейтральный хват', none: '' };
  return {
    weeks: plan.weeks.length,
    title: 'Система жима',
    volume: `${plan.weeks.length} ${plural(plan.weeks.length, 'неделя', 'недели', 'недель')}, ${workouts} ${plural(workouts, 'тренировка', 'тренировки', 'тренировок')}`,
    intro: paras(levelReaction(pct, max), h`<b>Твоя «Система жима»</b> 📘\nуровень: <b>${TIER_NAME[inp.tier]}</b> · ${planSummary(plan)}\nкаждый подход и вес посчитаны под твой жим`),
    inside: [
      `${plan.weeks.length} недель по дням: упражнения, подходы и вес в кг`,
      weak[inp.weak]!, pain[inp.pain]!,
      `день проверки: разминка и три попытки ${plan.attempts.map((a) => kg(a.kg)).join(' / ')} кг`,
      'техника жима в схемах',
      `белок под твой вес: ${Math.round(inp.bw * 1.6)}–${Math.round(inp.bw * 2.2)} г в день`,
    ].filter(Boolean),
    pages: planHtml(plan, name).split('<section').length - 1,
    first: start,
    promise: `ориентир к концу цикла: ${kgRange(plan.goal[0], plan.goal[1])} кг${goalPct > pct ? `. сейчас ты сильнее ${pct}% зала, а там уже ${goalPct}%` : ''}`,
    caption: paras(h`<b>Держи свою «Систему жима»</b> 📘\n${planSummary(plan)}`, quote(h`<b>первая тренировка</b>\n${start}`)),
    second: plan.weeks[1]!.days[0]!.items.map((x) => `${x.name} ${x.sets}×${x.reps}${x.kg == null ? '' : ` с ${kg(x.kg)} кг`}`),
    previews: () => renderPlanPreviews(plan, name),
    pdf: () => renderPlanPdf(plan, name),
  };
}

function programDoc(o: PlanRow): PlanDoc | null {
  const inp = programInputOf(o);
  if (!inp) return null;
  const f = programFacts(inp);
  const fat = inp.goal === 'fat';
  const days = `${f.weeks} недель, ${f.workouts} ${plural(f.workouts, 'тренировка', 'тренировки', 'тренировок')}, ${f.perWeek} в неделю`;
  return {
    weeks: f.weeks,
    title: fat ? 'Меньше жира' : 'Больше мышц',
    volume: `${f.weeks} ${plural(f.weeks, 'неделя', 'недели', 'недель')}, ${f.workouts} ${plural(f.workouts, 'тренировка', 'тренировки', 'тренировок')}`,
    intro: h`<b>Твой план «${fat ? 'Меньше жира' : 'Больше мышц'}»</b> 📘\n${days}`,
    inside: [
      'каждая тренировка на своём экране: подходы, повторы и отдых расписаны',
      `нагрузка растёт по неделям: от ${f.setsFrom} до ${f.setsTo} подходов`,
      ...(inp.focus ? [`упор: ${FOCUS[inp.focus]!.name}, этим мышцам подходов больше`] : []),
      `белок под твой вес: ${f.protein} г в день, и сколько калорий ${fat ? 'убрать' : 'добавить'}`,
      'чем заменить упражнение, если тренажёр занят',
      'когда добавлять вес и что делать, если встал',
    ],
    pages: null,
    first: f.first,
    promise: fat ? `ориентир: минус ${f.pace} кг в неделю, мышцы при этом бережём` : `ориентир: плюс ${f.pace} кг в неделю, без лишнего жира`,
    caption: paras(h`<b>Держи свой план «${fat ? 'Меньше жира' : 'Больше мышц'}»</b> 📘\n${days}`, quote(h`<b>первая тренировка</b>\n${f.first}`)),
    second: f.second,
    previews: () => renderProgramPreviews(inp),
    pdf: () => renderProgramPdf(inp),
  };
}

async function sendPdf(chatId: string, pdf: Buffer, fileName: string, caption: Text, markup?: Markup) {
  const token = bazaToken();
  const form = new FormData();
  form.set('chat_id', chatId);
  for (const [k, v] of Object.entries(textFields('caption', caption))) form.set(k, v);
  if (markup) form.set('reply_markup', JSON.stringify(markup));
  form.set('document', new Blob([new Uint8Array(pdf)], { type: 'application/pdf' }), fileName);
  const res = await fetch(`${TG_API}/bot${token}/sendDocument`, { method: 'POST', body: form, signal: AbortSignal.timeout(Math.max(TG_TIMEOUT_MS, 60_000)) });
  const j = (await res.json()) as { ok?: boolean; description?: string };
  if (!j.ok) throw new Error(`sendDocument: ${j.description ?? res.status}`);
}

/** Картинки буфером: одна (sendPhoto) или альбомом (sendMediaGroup, подпись у первой). */
export async function sendPhotos(chatId: string | number, pics: Buffer[], caption?: Text, markup?: Markup) {
  const token = bazaToken();
  const form = new FormData();
  form.set('chat_id', String(chatId));
  if (pics.length === 1) {
    for (const [k, v] of Object.entries(caption ? textFields('caption', caption) : {})) form.set(k, v);
    if (markup) form.set('reply_markup', JSON.stringify(markup));
    form.set('photo', new Blob([new Uint8Array(pics[0]!)], { type: 'image/jpeg' }), 'card.jpg');
  } else {
    form.set('media', JSON.stringify(pics.map((_, i) => ({ type: 'photo', media: `attach://p${i}`, ...(i === 0 && caption ? textFields('caption', caption) : {}) }))));
    pics.forEach((b, i) => form.set(`p${i}`, new Blob([new Uint8Array(b)], { type: 'image/jpeg' }), `p${i}.jpg`));
  }
  const res = await fetch(`${TG_API}/bot${token}/${pics.length === 1 ? 'sendPhoto' : 'sendMediaGroup'}`, { method: 'POST', body: form, signal: AbortSignal.timeout(Math.max(TG_TIMEOUT_MS, 60_000)) });
  const j = (await res.json()) as { ok?: boolean; description?: string };
  if (!j.ok) throw new Error(`sendPhoto: ${j.description ?? res.status}`);
}

/* ------------------------------ уровень ------------------------------ */

/**
 * Вход из роликов про уровень (?start=lvl_…) и из цели «поднять жим»: вес и жим текстом → карточка результата
 * (её можно переслать другу) → пример первой тренировки и одна кнопка: собрать план под себя.
 */
/** Выбранный кнопкой пол для следующего сообщения с «вес и жим» (живёт 2 часа). */
const pendingSex = new Map<string, { female: boolean; at: number }>();
export function consumePendingFemale(tgId: string): boolean | undefined {
  const row = pendingSex.get(tgId);
  if (!row) return undefined;
  pendingSex.delete(tgId);
  return Date.now() - row.at <= 2 * 3600_000 ? row.female : undefined;
}

export async function sendLevelWidget(chatId: number | string, caption?: string) {
  await sayCard(
    chatId,
    'level',
    paras(
      caption,
      h`<b>Узнай, где ты по жиму</b> 💪`,
      'пришлю карточку, где видно, скольких людей ты сильнее, и покажу, сколько реально прибавить за ближайшие 8 недель',
      h`<b>Напиши вес тела и лучший жим за месяц:</b>\n${quote(h`<code>80 100</code>  если жал на раз\n<code>80 90 на 5</code>  если на несколько раз`)}`,
      'если ты девушка, сначала нажми кнопку ниже, считаю по женской таблице',
    ),
    { inline_keyboard: [[{ text: '👨 Парень', callback_data: 'p:sex:m' }, { text: '👩 Девушка', callback_data: 'p:sex:f' }]] },
  );
}

/** Ориентир по жиму за один цикл, шагами по 2,5 кг. */
function benchGoal(input: BenchInput): { lo: number; hi: number; weeks: number } {
  const max = oneRepMax(input.weight, input.reps);
  const weeks = planLength(benchTier(input), null);
  const [gLo, gHi] = cycleGain(benchPercentile(input.bw, max, Boolean(input.female)), weeks);
  const lo = Math.max(Math.ceil((max + 2.5) / 2.5 - 1e-9) * 2.5, Math.floor((max * (1 + gLo)) / 2.5 + 1e-9) * 2.5);
  return { lo, hi: Math.max(lo, Math.floor((max * (1 + gHi)) / 2.5 + 1e-9) * 2.5), weeks };
}

/** Результат уровня: карточка и предложение собрать план. */
export async function showLevelResult(chatId: number | string, input: BenchInput): Promise<void> {
  const max = oneRepMax(input.weight, input.reps);
  const female = Boolean(input.female);
  const pct = benchPercentile(input.bw, max, female);
  const tier = benchTier(input);
  // реакция, «где ты» и таблица: три абзаца из baza-level
  const [react, where, table] = benchVerdict(input).split('\n\n');
  const [levels, source] = (table ?? '').split('\n');
  const verdict = paras(h`<b>${react}</b>`, where, h`${quote(levels)}\n<i>${source}</i>`);
  try {
    const card = await renderLevelCard({ ...input, max, pct, reaction: levelReaction(pct, max), level: levelName(input.bw, max, female), female });
    await sendPhotos(chatId, [card], paras(verdict, 'перешли другу, пусть тоже проверит 👊'));
  } catch (error) {
    console.warn('baza level card failed', error);
    await say(chatId, verdict);
  }
  const lead = await prisma.bazaLead.findUnique({ where: { tgId: String(chatId) } });
  if (lead) {
    // пришёл из ролика про уровень и «БАЗУ» ещё не получал: бесплатная программа ему обещана
    if (/^lvl_/.test(lead.source) && !lead.levelFileAt) await bazaSendFree(chatId);
    await prisma.bazaLead.update({ where: { id: lead.id }, data: {
      benchInput: `${input.bw}:${input.weight}:${Math.min(10, input.reps)}${female ? ':f' : ''}`, benchTier: tier,
      levelFileAt: new Date(), ...(lead.goal ? {} : { goal: 'bench' }),
    } });
  }
  // сразу — с его реальным прогнозом прибавки и примером тренировки; в субботу не продаём, купившим не предлагаем
  const bought = await prisma.bazaPlan.count({ where: { tgId: String(chatId), status: { in: ['paid', 'sent'] } } });
  if (!sabbath() && !bought) {
    const price = (await prices())[tier];
    const { lo: goalLo, hi: goalHi, weeks: weeksN } = benchGoal(input);
    const nextPct = benchPercentile(input.bw, goalHi, female);
    const pctJump = nextPct > pct ? ` (это уже сильнее ${nextPct}% зала)` : '';
    const sample = buildBenchPlan({
      ...input, reps: Math.min(input.reps, 10), days: 3, weak: 'unknown', pain: 'none',
      exp: 'y1_3', weeks: null, tier, female, percentile: pct,
    }).weeks[0]?.days[0];
    const workout = sample?.items.map((item) => h`${item.name}: ${item.sets}×${item.reps}${item.kg != null && h`, <b>${kg(item.kg)} кг</b>`}`);
    await say(
      chatId,
      paras(
        workout && h`<b>Пример твоей первой тренировки по этим цифрам</b>\n${quote(list(workout))}`,
        h`🎯 за ${weeksN} недель реально выйти на <b>${kg(goalLo)}–${kg(goalHi)} кг</b>${pctJump}, если веса идут по плану, а не на глаз`,
        h`ответь на 5 вопросов, и соберу план под твой график, слабую точку и суставы. <b>Первая неделя бесплатно</b>, весь план ${rub(price)} ₽`,
      ),
      { inline_keyboard: [[blue({ text: '👀 Собрать мой план', callback_data: 'p:start' })]] },
    );
  }
}

const delivering = new Set<string>();

/** Собрать PDF и отправить. Ошибка — останется «paid», повторит час в /cron/tick (до 5 раз). */
export async function deliver(orderId: string): Promise<boolean> {
  if (delivering.has(orderId)) return false;
  delivering.add(orderId);
  try {
    const o = await prisma.bazaPlan.findUnique({ where: { id: orderId } });
    if (!o || o.status !== 'paid') return false;
    if (sabbath() && !o.gift) return false; // в субботу не выдаём — дособерёт час в воскресенье
    const doc = planDoc(o);
    if (!doc) { void tellRoma(`⚠️ ${PRODUCT[goalOf(o)]}: оплачено, но анкета неполная (заказ ${o.id}, id ${o.tgId}). Напиши человеку.`); return false; }
    try {
      const pdf = await doc.pdf();
      const title = PRODUCT[goalOf(o)].replace(/^План |[«»]/g, '');
      await sendPdf(o.tgId, pdf, `${title} — ${(o.firstName ?? 'для тебя').replace(/[\\/:*?"<>|]/g, '').slice(0, 30)}.pdf`,
        paras(doc.caption, 'вопросы по программе пиши сюда, отвечу сам 🤝'));
      await prisma.bazaPlan.update({ where: { id: o.id }, data: { status: 'sent', sentAt: new Date() } });
      await sendBookWithPlan(o.tgId);
      await say(
        o.tgId,
        paras(
          h`<b>Записывай каждую тренировку</b> 📱\nтак видно рост по неделям. можно в Setly, это моё бесплатное приложение`,
          h`🤝 <b>Захочешь разбор техники по видео и личный контроль</b>\nстоимость этой программы засчитаю в первый месяц ведения`,
        ),
        { inline_keyboard: [
          [blue({ text: '📱 Записывать веса в Setly', url: `https://t.me/${botUsername()}?start=src_baza_plan` })],
          [{ text: '🤝 Узнать про личное ведение', callback_data: 'b:coach' }],
        ] },
      ).catch(() => undefined);
      if (o.widgetMsg) {
        await call('editMessageWidgetData', { chat_id: o.tgId, message_id: o.widgetMsg, chat_data: JSON.stringify({ paid: 1 }) }).catch(() => undefined);
      }
      return true;
    } catch (e) {
      const tries = o.tries + 1;
      await prisma.bazaPlan.update({ where: { id: o.id }, data: { tries } });
      console.error('baza plan delivery failed', { orderId, tries, error: e });
      if (tries === 1) await say(o.tgId, o.gift ? 'PDF пока не собрался. Бот попробует ещё раз.' : 'Оплата подтверждена ✅ Файл пока не собрался. Бот попробует ещё раз.').catch(() => undefined);
      if (tries === 1 || tries === 5) void tellRoma(`⚠️ ${PRODUCT[goalOf(o)]}: файл не собрался (попытка ${tries}): ${String(e).slice(0, 300)}\nзаказ ${o.id}, id ${o.tgId}`);
      return false;
    }
  } finally {
    delivering.delete(orderId);
  }
}

/* ------------------------------ анкета ------------------------------ */

const EXP_BTN: Array<[string, string]> = [['lt1', 'до года'], ['y1_3', '1-3 года'], ['gt3', 'больше 3 лет']];
const WEAK_BTN: Array<[string, string]> = [['bottom', 'у груди'], ['middle', 'в середине'], ['top', 'вверху'], ['unknown', 'не знаю']];
const PAIN_BTN: Array<[string, string]> = [['none', 'ничего'], ['shoulder', 'плечо'], ['elbow', 'локоть'], ['wrist', 'кисть']];
const DATE_BTN: Array<[string, string]> = [['0', 'нет даты'], ['6', '6 недель'], ['8', '8 недель'], ['10', '10 недель'], ['12', '12 и больше']];
const row = (prefix: string, a: Array<[string, string]>, per = 3) => {
  const out: Array<Array<Record<string, string>>> = [];
  for (let i = 0; i < a.length; i += per) out.push(a.slice(i, i + per).map(([v, t]) => ({ text: t, callback_data: `p:${prefix}:${v}` })));
  return out;
};

const BENCH_FLOW = ['sex', 'bench', 'days', 'exp', 'weak', 'pain', 'date', 'done'];
const BODY_FLOW = ['sex', 'exp', 'days', 'bench', 'done'];
const flowOf = (o: { goal: string | null }) => (goalOf(o) === 'bench' ? BENCH_FLOW : BODY_FLOW);
const nextStep = (o: { goal: string | null }, step: string) => flowOf(o)[flowOf(o).indexOf(step) + 1] ?? 'done';
/** С какого вопроса начинать: что уже знаем из уровня жима, не спрашиваем. */
const firstStep = (o: Pick<PlanRow, 'goal' | 'bw' | 'weight'>) => (goalOf(o) === 'bench' ? (o.bw && o.weight ? 'bench' : 'sex') : o.bw ? 'exp' : 'sex');

/** Вопрос анкеты: в жиме их пять после веса и жима, в плане на тело три. */
function question(o: { goal: string | null; female: boolean }, step: string): [Text, Markup?] {
  const body = goalOf(o) !== 'bench';
  const ask = (bench: number, own: number, q: string, more?: Text) => paras(body ? progress(own, 3) : bench > 0 && progress(bench, 5), h`<b>${q}</b>${more && h`\n${more}`}`);
  switch (step) {
    case 'sex': return [h`<b>Кто ты?</b>`, { inline_keyboard: [[{ text: '👨 Парень', callback_data: 'p:psex:m' }, { text: '👩 Девушка', callback_data: 'p:psex:f' }]] }];
    case 'bench': return [body
      ? paras(
        ask(0, 3, 'Напиши свой вес и лучший жим лёжа'),
        quote(h`например: <code>${o.female ? '58 35' : '80 60'}</code>`),
        h`посчитаю белок и стартовый вес. не жмёшь, напиши просто вес: <code>${o.female ? '58' : '80'}</code>`,
      )
      : paras(
        ask(0, 0, 'Напиши вес тела и лучший жим за последний месяц'),
        quote(o.female ? h`например: <code>58 40</code> или <code>58 35 на 5</code>` : h`например: <code>80 100</code> или <code>80 90 на 5</code>`),
      )];
    case 'days': return [ask(1, 2, body ? 'Сколько раз в неделю готов ходить в зал?' : 'Сколько раз в неделю можешь жать?'), { inline_keyboard: [[2, 3, 4].map((d) => ({ text: `${d} ${body ? 'раза' : 'дня'}`, callback_data: `p:days:${d}` }))] }];
    case 'exp': return [ask(2, 1, 'Сколько уже занимаешься?'), { inline_keyboard: row('exp', EXP_BTN) }];
    case 'weak': return [ask(3, 0, 'Где штанга встаёт на тяжёлом подходе?'), { inline_keyboard: row('weak', WEAK_BTN, 2) }];
    case 'pain': return [ask(4, 0, 'Что-нибудь болит при жиме?'), { inline_keyboard: row('pain', PAIN_BTN, 4) }];
    default: return [ask(5, 0, 'Есть дата, к которой нужен максимум?', 'соревнования, спор, отпуск'), { inline_keyboard: row('date', DATE_BTN, 3) }];
  }
}

/** Развилка сразу после «БАЗЫ» и у каждого входа в план. */
export const GOAL_BUTTONS: Markup = { inline_keyboard: [
  [blue({ text: '💪 Набрать мышцы', callback_data: 'p:goal:mass' })],
  [blue({ text: '🏋️ Поднять жим', callback_data: 'p:goal:bench' })],
  [blue({ text: '🔥 Скинуть жир', callback_data: 'p:goal:fat' })],
] };
export const askGoal = (chatId: number | string, intro = '') =>
  sayCard(chatId, 'goal', paras(
    h`<b>Что хочешь сейчас больше всего?</b>`,
    `${intro ? `${intro}. ` : ''}${sabbath() ? 'запомню и в воскресенье соберу план под тебя' : 'выбери цель, и соберу план под тебя'}`,
    !sabbath() && quote(h`🎁 <b>первую неделю отдам бесплатно</b>, сразу здесь`),
  ), GOAL_BUTTONS);

async function draftFor(tgId: string, firstName: string | null, benchInput?: string | null): Promise<PlanRow> {
  const fresh = await prisma.bazaPlan.findFirst({
    where: {
      tgId, status: { in: ['draft', 'pending', 'wait'] },
      OR: [{ tributePaidAt: { not: null } }, { createdAt: { gte: new Date(Date.now() - 14 * 86400_000) } }],
    },
    orderBy: { createdAt: 'desc' },
  });
  if (fresh) return fresh;
  const savedBench = benchInput === undefined
    ? (await prisma.bazaLead.findUnique({ where: { tgId }, select: { benchInput: true } }))?.benchInput
    : benchInput;
  const [bw, weight, reps] = (savedBench ?? '').split(':').map(Number);
  const pre = bw && weight ? { bw, weight, reps: Math.min(10, reps || 1), female: (savedBench ?? '').endsWith(':f') } : {};
  return prisma.bazaPlan.create({ data: { tgId, firstName, step: bw && weight ? 'bench' : 'sex', ...pre } });
}

/** Старт анкеты: сразу кнопками прямо в чате, без Mini App и без ожидания виджета. Без цели сначала спрашиваем её. */
export async function startPlan(chatId: number, from: { id: number; first_name?: string }, benchInput?: string | null, goal?: PlanGoal) {
  const startedAt = performance.now();
  let o = await draftFor(String(from.id), from.first_name ?? null, benchInput);
  const elapsedMs = Math.round(performance.now() - startedAt);
  if (elapsedMs >= 2_000) console.warn('slow baza plan database lookup', { elapsedMs });
  if (o.tributePaidAt) { await say(chatId, TRIBUTE_CONFIRMATION); return; }
  const chosen = goal ?? (o.goal || o.days ? goalOf(o) : null);
  if (!chosen) { await askGoal(chatId); return; }
  if (goal) await prisma.bazaLead.updateMany({ where: { tgId: o.tgId }, data: { goal: leadGoal(goal) } });
  if (chosen !== o.goal) {
    // другая цель: другие вопросы и другой файл, старая ссылка на оплату больше не подходит
    const same = !o.goal && chosen === 'bench';
    o = await prisma.bazaPlan.update({ where: { id: o.id }, data: same ? { goal: chosen } : {
      goal: chosen, step: firstStep({ ...o, goal: chosen }), status: 'draft', paymentId: null, payUrl: null, checkoutOpenedAt: null, remindedAt: null,
    } });
  }
  if (sabbath()) {
    await prisma.bazaPlan.update({ where: { id: o.id }, data: { step: 'later' } });
    await say(chatId, h`<b>Записал</b> 🤝\nс вечера пятницы до конца субботы я не продаю, у меня день отдыха\nв воскресенье напишу сам и соберём план. а пока начни с тренировки А из БАЗЫ`);
    return;
  }
  if (o.step === 'done') o = await withLivePayUrl(o);
  if (o.step === 'done' && o.payUrl && (o.paymentId || isTributeUrl(o.payUrl))) {
    await showOffer(chatId, o, false, o.paymentId ? undefined : o.payUrl);
    return;
  }
  await askButtons(chatId, o, goalOf(o) === 'bench' ? 'соберу программу на жим под твои цифры 📘' : 'соберу план под тебя 📘 три коротких вопроса');
}

async function askButtons(chatId: number | string, o: PlanRow, intro?: Text) {
  if (o.step === 'done') { await finish(chatId, o); return; }
  const step = o.step && flowOf(o).includes(o.step) ? o.step : firstStep(o);
  if (o.step !== step) await prisma.bazaPlan.update({ where: { id: o.id }, data: { step } });
  if (step === 'bench' && o.bw && (goalOf(o) !== 'bench' || (o.weight && o.reps))) {
    const lift = o.weight && h` · жим <b>${kg(o.weight)} кг</b> ${(o.reps ?? 1) > 1 ? `на ${o.reps}` : 'на раз'}`;
    await say(chatId, paras(intro, h`<b>У меня записано, всё так?</b>\n${quote(h`${o.female ? 'девушка' : 'парень'} · вес <b>${kg(o.bw)} кг</b>${lift}`)}`), { inline_keyboard: [[green({ text: '✅ Да, дальше', callback_data: 'p:bench:ok' }), { text: 'изменить', callback_data: 'p:bench:edit' }]] });
    return;
  }
  const [text, markup] = question(o, step);
  await say(chatId, paras(intro, text), markup);
}

/** Принять ответы анкеты из Mini App (/telegram/baza/plan). */
export async function submitPlanAnswers(
  chatId: number,
  from: { id: number; first_name?: string },
  a: WidgetAnswers,
): Promise<{ sabbath: boolean; tier?: BenchTier; price?: number; weeks?: number }> {
  const o = await draftFor(String(from.id), from.first_name ?? null);
  if (o.tributePaidAt) { await say(chatId, TRIBUTE_CONFIRMATION); return { sabbath: false }; }
  const rest = sabbath();
  const updated = await prisma.bazaPlan.update({
    where: { id: o.id },
    data: {
      bw: a.bw, weight: a.weight, reps: a.reps, days: a.days, exp: a.exp, weak: a.weak, pain: a.pain, weeks: a.weeks, female: a.female, goal: 'bench',
      step: rest ? 'later' : 'done',
    },
  });
  if (rest) {
    await say(chatId, SABBATH_TEXT);
    return { sabbath: true };
  }
  const done = await finish(chatId, updated);
  return { sabbath: false, tier: done?.tier, price: done?.price, weeks: done?.weeks };
}

/**
 * Пришёл со страницы setlyfit.ru/rost: все ответы уже в ссылке, поэтому сразу первая неделя и предложение, без вопросов.
 * Ссылку на оплату от прошлых ответов снимаем: план мог поменяться целиком.
 */
export async function planFromSite(chatId: number, from: { id: number; first_name?: string }, a: SiteAnswers): Promise<void> {
  const draft = await draftFor(String(from.id), from.first_name ?? null);
  if (draft.tributePaidAt) { await say(chatId, TRIBUTE_CONFIRMATION); return; }
  const o = await prisma.bazaPlan.update({ where: { id: draft.id }, data: {
    goal: a.goal, female: a.female, bw: a.bw, weight: a.weight, reps: a.reps, days: a.days, exp: a.exp, weak: a.weak,
    ...(a.goal === 'bench' ? { pain: 'none', weeks: 0 } : {}),
    status: 'draft', paymentId: null, payUrl: null, checkoutOpenedAt: null, remindedAt: null, step: sabbath() ? 'later' : 'done',
  } });
  await prisma.bazaLead.updateMany({ where: { tgId: o.tgId }, data: {
    goal: leadGoal(a.goal),
    ...(a.weight ? { benchInput: `${a.bw}:${a.weight}:${a.reps}${a.female ? ':f' : ''}`, benchTier: benchTier({ bw: a.bw, weight: a.weight, reps: a.reps ?? 1, female: a.female }) } : {}),
  } });
  if (sabbath()) { await say(chatId, SABBATH_TEXT); return; }
  await say(chatId, h`<b>Привет${from.first_name ? `, ${from.first_name}` : ''}, это Рома</b> 🤝\nтвои ответы с сайта у меня, спрашивать заново не буду`);
  await finish(chatId, o);
}

/**
 * ?start=app_pay: из приложения нажали «Открыть весь план». Сразу предложение со ссылкой по последнему собранному
 * плану, без вопросов и без картинок недели. false — плана ещё нет, нужно обычное начало.
 */
export async function openPayFromApp(chatId: number, tgId: string): Promise<boolean> {
  const found = await prisma.bazaPlan.findFirst({ where: { tgId, step: { in: ['done', 'later'] } }, orderBy: { updatedAt: 'desc' } });
  if (!found || !planDoc({ ...found, tier: found.tier ?? 'mid' })) return false;
  if (found.status === 'paid' || found.status === 'sent') {
    await say(chatId, found.status === 'sent' ? h`<b>Этот план уже твой</b> ✅ файл здесь, в этом чате 👆` : h`<b>Оплата прошла</b> ✅ файл уже собирается`);
    return true;
  }
  if (found.tributePaidAt) { await say(chatId, TRIBUTE_CONFIRMATION); return true; }
  if (sabbath()) { await say(chatId, SABBATH_TEXT); return true; }
  const o = await withLivePayUrl(found);
  if (o.step === 'done' && o.payUrl) await showOffer(chatId, o, false, o.paymentId ? undefined : o.payUrl, true);
  else if (!await finish(chatId, o, true)) await showOffer(chatId, o);
  return true;
}

/** Анкета кнопками: ответ на вопрос. */
export async function onPlanCallback(q: { id: string; from: { id: number; first_name?: string }; data?: string; message?: { message_id: number; chat: { id: number }; reply_markup?: { inline_keyboard: Array<Array<{ url?: string }>> } } }) {
  const chatId = q.message?.chat.id ?? q.from.id;
  const [, kind, value = ''] = (q.data ?? '').split(':');
  const answer = (text?: string) => call('answerCallbackQuery', { callback_query_id: q.id, ...(text ? { text } : {}) }).catch(() => undefined);
  const drop = () => q.message && kind !== 'buttons' && kind !== 'edit' && call('editMessageReplyMarkup', { chat_id: chatId, message_id: q.message.message_id, reply_markup: { inline_keyboard: [] } }).catch(() => undefined);
  if (kind === 'start') { void answer(); await startPlan(chatId, q.from, undefined, value === 'any' ? undefined : 'bench'); return; }
  if (kind === 'goal' && isGoal(value)) { void answer(); void drop(); await startPlan(chatId, q.from, undefined, value); return; }
  if (kind === 'checkout') {
    void answer();
    if (sabbath()) { await say(chatId, SABBATH_TEXT); return; }
    const found = await prisma.bazaPlan.findFirst({
      where: { id: value, tgId: String(q.from.id), step: 'done', status: { in: ['draft', 'pending', 'wait'] }, tributePaidAt: null },
    });
    const order = found && await withLivePayUrl(found);
    if (!order?.payUrl) { await say(chatId, 'Эта ссылка уже недоступна. Открой /plan, чтобы вернуться к программе.'); return; }
    const auto = Boolean(order.paymentId) || await tributeAuto();
    // товары в Tribute заведены под жим, а оплачивают ими любой план
    const other = !order.paymentId && goalOf(order) !== 'bench' && 'в Tribute может быть написано «Система жима», так и надо: придёт план, который ты собрал здесь';
    const doc = planDoc(order);
    const result = await say(chatId, paras(
      h`<b>К оплате ${rub(order.priceRub)} ₽</b>`,
      quote(lines(doc && h`📘 ${doc.title}: ${doc.volume}`, await bazaBookFile() && '📕 книга «РОСТ» целиком', '💬 отвечаю на вопросы по программе')),
      auto && '⚡️ файл придёт сюда сразу после оплаты',
      other,
    ), checkoutButtons(order, order.payUrl));
    if (result.ok) {
      await prisma.bazaPlan.updateMany({
        where: { id: order.id, payUrl: order.payUrl, checkoutOpenedAt: null, tributePaidAt: null },
        data: { checkoutOpenedAt: clock() },
      });
      if (order.paymentId) watch(order.paymentId);
    }
    return;
  }
  if (kind === 'sex' && (value === 'm' || value === 'f')) {
    void answer(); void drop();
    const female = value === 'f';
    pendingSex.set(String(q.from.id), { female, at: Date.now() });
    await say(
      chatId,
      female
        ? 'Ок, считаю по женской таблице StrengthLog 💪\n\nНапиши вес тела и лучший жим, например:\n58 40 (на раз) или 58 35 на 5'
        : 'Ок 👍 Напиши вес тела и лучший жим, например:\n80 100 (на раз) или 80 90 на 5',
    );
    return;
  }
  if (kind === 'tribute_paid' || kind === 'tribute_late') {
    void answer();
    const already = value ? await prisma.bazaPlan.findFirst({ where: { id: value, tgId: String(q.from.id), status: { in: ['paid', 'sent'] } } }) : null;
    if (already) {
      await say(chatId, already.status === 'sent' ? h`<b>Оплата прошла</b> ✅ файл уже здесь, в этом чате 👆` : sabbath() ? h`<b>Оплата прошла</b> ✅ файл пришлю в воскресенье утром 🙏` : 'оплата прошла ✅ собираю твой файл, сейчас пришлю сюда');
      return;
    }
    const order = await prisma.bazaPlan.findFirst({
      where: { ...(value ? { id: value } : {}), tgId: String(q.from.id), step: 'done', status: { in: ['draft', 'wait'] }, paymentId: null, payUrl: { not: null } },
      orderBy: { updatedAt: 'desc' },
    });
    const offeredUrl = q.message?.reply_markup?.inline_keyboard[0]?.[0]?.url;
    if (!order?.payUrl || !isTributeUrl(order.payUrl) || (offeredUrl && offeredUrl !== order.payUrl)) {
      await say(chatId, 'Если оплатил через Tribute, напиши сюда, помогу найти заказ.');
      return;
    }
    if (kind === 'tribute_paid' && !order.tributePaidAt && await tributeAuto()) {
      await say(chatId, h`<b>Оплату пока не вижу</b>\nTribute сообщает о ней за минуту, и файл сразу придёт сюда\n\n${quote('если оплатил больше 10 минут назад, а файла нет, нажми кнопку, проверю сам')}`, {
        inline_keyboard: [[{ text: 'Оплатил, а файла нет', callback_data: `p:tribute_late:${order.id}` }]],
      });
      return;
    }
    const moved = await prisma.bazaPlan.updateMany({
      where: { id: order.id, status: { in: ['draft', 'wait'] }, paymentId: null, payUrl: order.payUrl, tributePaidAt: null },
      data: { status: 'wait', tributePaidAt: new Date() },
    });
    if (moved.count) {
      void tellRoma(`💳 Заявка об оплате Tribute, ${PRODUCT[goalOf(order)]}: ${order.firstName ?? 'без имени'} (id ${order.tgId}) · ${TIER_NAME[order.tier as BenchTier] ?? ''} · ${rub(order.priceRub)} ₽\nПосле проверки оплаты: /give ${order.tgId}`);
    }
    void drop();
    if (moved.count || order.tributePaidAt) await say(chatId, TRIBUTE_CONFIRMATION);
    return;
  }
  if (kind === 'check') {
    void answer();
    const order = await prisma.bazaPlan.findFirst({
      where: { ...(value ? { id: value } : {}), tgId: String(q.from.id), paymentId: { not: null } },
      orderBy: { updatedAt: 'desc' },
    });
    if (order?.status === 'paid' || order?.status === 'sent') return;
    const live = order && await withLivePayUrl(order);
    if (live?.payUrl && !live.paymentId) {
      await say(chatId, h`<b>Оплату не вижу, а прошлая ссылка больше не работает</b>\nвот новая, ${rub(live.priceRub)} ₽\n\n${quote('если по прошлой ссылке деньги уже списались, новую не оплачивай, напиши сюда, разберусь сам')}`, checkoutButtons(live, live.payUrl));
      return;
    }
    const paid = order?.paymentId ? await checkPlanPayment(order.paymentId).catch(() => false) : false;
    if (!paid) await say(chatId, h`<b>Оплату пока не вижу</b>\nесли только что оплатил, подожди минуту и нажми ещё раз`, {
      inline_keyboard: [[{ text: 'Проверить оплату', callback_data: value ? `p:check:${value}` : 'p:check' }]],
    });
    return;
  }
  const o = await draftFor(String(q.from.id), q.from.first_name ?? null);
  if (o.tributePaidAt && kind !== 'ask') { void answer(); await say(chatId, TRIBUTE_CONFIRMATION); return; }
  if (kind === 'edit' || (kind === 'buttons' && o.step === 'done')) {
    void answer();
    const reset = await prisma.bazaPlan.update({
      where: { id: o.id },
      data: { step: goalOf(o) === 'bench' ? 'bench' : 'exp', paymentId: null, payUrl: null, checkoutOpenedAt: null, remindedAt: null, status: 'draft' },
    });
    await askButtons(chatId, reset);
    return;
  }
  if (kind === 'ask') {
    void answer();
    await say(chatId, h`<b>Напиши вопрос прямо сюда</b> 🤝\nпередам Роме, он ответит лично\n\n${quote('например, если сомневаешься по оборудованию, графику или травме')}`);
    return;
  }
  if (kind === 'buttons') { void answer(); await askButtons(chatId, o); return; }
  if (kind === 'want') {
    void answer(); void drop();
    if (o.paymentId && o.payUrl) { await showOffer(chatId, o); return; }
    const waiting = await prisma.bazaPlan.updateMany({
      where: { id: o.id, status: { in: ['draft', 'wait'] } }, data: { status: 'wait' },
    });
    if (!waiting.count) { await finish(chatId, o); return; }
    await say(chatId, 'Записал твою заявку 🤝 Если оплата сейчас недоступна, можешь вернуться к программе через /plan.');
    void tellRoma(`📘 хочет купить, ${PRODUCT[goalOf(o)]}: ${o.firstName ?? 'без имени'} (id ${o.tgId}) · ${TIER_NAME[o.tier as BenchTier] ?? ''} · ${rub(o.priceRub)} ₽\nвыдать без оплаты: /give ${o.tgId}`);
    return;
  }
  if (kind === 'free' && bazaOwner(q.from.id)) {
    await answer('собираю'); void drop();
    await prisma.bazaPlan.update({ where: { id: o.id }, data: { status: 'paid', paidAt: new Date(), gift: true } });
    await deliver(o.id);
    return;
  }
  const data: Record<string, unknown> = {};
  if (kind === 'psex' && (value === 'm' || value === 'f')) {
    void answer(); void drop();
    const next = await prisma.bazaPlan.update({ where: { id: o.id }, data: { female: value === 'f', step: nextStep(o, 'sex') } });
    await say(chatId, ...question(next, next.step!));
    return;
  }
  if (kind === 'bench') {
    void answer(); void drop();
    if (value === 'edit') { await prisma.bazaPlan.update({ where: { id: o.id }, data: { bw: null, weight: null, reps: null, step: 'sex' } }); await say(chatId, ...question(o, 'sex')); return; }
    data.step = nextStep(o, 'bench');
  } else if (kind === 'days' && ['2', '3', '4'].includes(value)) data.days = Number(value);
  else if (kind === 'exp' && EXP_BTN.some(([v]) => v === value)) data.exp = value;
  else if (kind === 'weak' && WEAK_BTN.some(([v]) => v === value)) data.weak = value;
  else if (kind === 'pain' && PAIN_BTN.some(([v]) => v === value)) data.pain = value;
  else if (kind === 'date' && DATE_BTN.some(([v]) => v === value)) data.weeks = Number(value);
  else { await answer('кнопка устарела'); return; }
  if (kind !== 'bench') { void answer(); void drop(); data.step = nextStep(o, kind); }
  const next = await prisma.bazaPlan.update({ where: { id: o.id }, data });
  if (next.step === 'done') await finish(chatId, next);
  else await askButtons(chatId, next);
}

/** Текст во время анкеты: ждём «вес и жим». true — сообщение наше. */
export async function onPlanText(chatId: number, tgId: string, text: string): Promise<boolean> {
  const o = await prisma.bazaPlan.findFirst({ where: { tgId, status: 'draft', step: { in: ['sex', 'bench'] }, updatedAt: { gte: new Date(Date.now() - 86400_000) } }, orderBy: { updatedAt: 'desc' } });
  if (!o) return false;
  const body = goalOf(o) !== 'bench';
  const only = body ? /^\D{0,12}(\d{2,3}(?:[.,]\d)?)\s*(?:кг|kg)?\D{0,3}$/i.exec(text.trim()) : null; // «80»: вес есть, жима нет
  const bw = only ? Number(only[1]!.replace(',', '.')) : NaN;
  const b = bw >= 35 && bw <= 200 ? { bw, weight: null, reps: null, female: false } : parseBench(text);
  if (!b) {
    if (o.step === 'sex') return false;
    await say(chatId, body ? h`<b>Не понял цифры</b> 🙈\nнапиши свой вес и жим, например: <code>80 60</code>. или просто вес: <code>80</code>` : h`<b>Не понял цифры</b> 🙈\nнапиши просто два-три числа, например: <code>80 100</code> или <code>80 90 на 5</code>`);
    return true;
  }
  const next = await prisma.bazaPlan.update({ where: { id: o.id }, data: {
    bw: b.bw, weight: b.weight, reps: b.reps ? Math.min(10, b.reps) : null, female: Boolean(b.female || o.female), step: body && o.step === 'sex' ? 'exp' : nextStep(o, 'bench'),
  } });
  await askButtons(chatId, next);
  return true;
}

/** Все ответы есть: уровень, цена, ссылка на оплату. */
async function finish(chatId: number | string, o: PlanRow, paymentOnly = false): Promise<{ tier: BenchTier; price: number; weeks: number; paymentLinkSent: boolean } | null> {
  if (o.tributePaidAt) return null;
  if (!o.bw || (goalOf(o) === 'bench' && (!o.weight || !o.reps))) {
    if (!paymentOnly) await askButtons(chatId, { ...o, step: 'bench' });
    return null;
  }
  if (sabbath()) {
    await prisma.bazaPlan.update({ where: { id: o.id }, data: { step: 'later' } });
    await say(chatId, SABBATH_TEXT);
    return null;
  }
  const tier = tierOf(o);
  const price = (await prices())[tier];
  let order = await prisma.bazaPlan.update({ where: { id: o.id }, data: { tier, priceRub: price, step: 'done' } });
  const doc = planDoc(order);
  if (!doc) {
    if (!paymentOnly) await askButtons(chatId, { ...order, step: firstStep(order) });
    return null;
  }
  const prepaid = await setting(prepaidKey(order.tgId));
  if (prepaid) {
    const [purchase, paidTier] = prepaid.split(':');
    await prisma.bazaSetting.deleteMany({ where: { key: prepaidKey(order.tgId) } });
    await applyTribute(order, purchase!, paidTier as BenchTier);
    return null;
  }
  // ответы поменялись после ссылки (уровень и цена другие) — старую ссылку не показываем
  if (order.paymentId && o.priceRub !== price) {
    order = await prisma.bazaPlan.update({ where: { id: order.id }, data: { paymentId: null, payUrl: null, checkoutOpenedAt: null, remindedAt: null, status: 'draft' } });
  }
  let tributeUrl: string | undefined;
  if (!order.paymentId || !order.payUrl) {
    tributeUrl = await tributeFor(tier, price);
    const pay = tributeUrl ? null : await createPayment(order).catch((e: unknown) => { void tellRoma(`⚠️ ЮKassa не создала платёж, ${PRODUCT[goalOf(order)]} (Telegram ID ${order.tgId}): ${String(e).slice(0, 240)}`); return null; });
    if (pay || tributeUrl) {
      const moved = await prisma.bazaPlan.updateMany({
        where: { id: order.id, status: { in: ['draft', 'pending', 'wait'] }, paymentId: order.paymentId, tributePaidAt: null },
        data: pay ? { paymentId: pay.id, payUrl: pay.url, status: 'pending' } : { payUrl: tributeUrl },
      });
      if (!moved.count) return null;
      order = await prisma.bazaPlan.findUniqueOrThrow({ where: { id: order.id } });
      if (order.tributePaidAt || !['draft', 'pending', 'wait'].includes(order.status)) return null;
    }
  }
  const paymentLink = order.paymentId ? order.payUrl : tributeUrl;
  if (paymentOnly && !paymentLink) return null;
  const sent = await showOffer(chatId, order, !paymentOnly, tributeUrl, paymentOnly).catch((error: unknown) => {
    console.warn('baza plan offer failed', { orderId: order.id, error });
    return false;
  });
  if (!sent && tributeUrl && !o.payUrl) {
    await prisma.bazaPlan.updateMany({
      where: { id: order.id, paymentId: null, payUrl: tributeUrl, tributePaidAt: null },
      data: { payUrl: null },
    });
  }
  if (sent) await prisma.bazaLead.updateMany({ where: { tgId: order.tgId, levelFileAt: null }, data: { levelFileAt: clock() } });
  return { tier, price, weeks: doc.weeks, paymentLinkSent: sent && Boolean(paymentLink) };
}

function checkoutButtons(order: PlanRow, payUrl: string): Markup {
  return { inline_keyboard: [
    [green({ text: `💳 Оплатить ${rub(order.priceRub)} ₽`, url: payUrl })],
    [order.paymentId
      ? { text: '✅ Я оплатил, проверить', callback_data: `p:check:${order.id}` }
      : { text: '✅ Я оплатил в Tribute', callback_data: `p:tribute_paid:${order.id}` }],
    [{ text: '❓ Задать вопрос', callback_data: 'p:ask' }],
  ] };
}

/**
 * Предложение: сначала вся его первая неделя картинками (она бесплатная), потом что в остальных, с его цифрами,
 * цена и одна кнопка.
 */
async function showOffer(chatId: number | string, o: PlanRow, previews = false, tributeUrl?: string, directCheckout = false): Promise<boolean> {
  const doc = planDoc(o);
  if (!doc) return false;
  const proof = await planProof();
  const book = Boolean(await bazaBookFile());
  let card: Buffer | null = null;
  if (previews) {
    await say(chatId, h`⏳ <b>Собираю твой план</b>\nсчитаю подходы, веса и белок, это до минуты`).catch(() => undefined);
    void call('sendChatAction', { chat_id: chatId, action: 'upload_photo' }).catch(() => undefined);
    try {
      const pics = await doc.previews();
      await sendPhotos(chatId, pics, h`<b>Твоя первая неделя</b> 👆\nона бесплатная, можешь идти в зал уже завтра`);
      const app = await appButton(o).catch((error: unknown) => { console.warn('baza app button failed', { orderId: o.id, error }); return null; });
      if (app) {
        await say(chatId, h`📱 <b>Эту неделю можно тренить прямо с телефона</b>\nупражнения, подходы и веса уже внутри, останется только отмечать`, { inline_keyboard: [[blue(app)]] }).catch(() => undefined);
      }
      card = await renderOfferCard({ cover: pics[0]!, pages: pics.slice(2, 4), title: doc.title, sub: doc.volume, book });
    } catch (error) {
      console.warn('baza plan previews failed', { orderId: o.id, error });
    }
  }
  const payUrl = o.paymentId ? o.payUrl : tributeUrl;
  if (previews && payUrl && proof.video) {
    await call('sendVideoNote', { chat_id: chatId, video_note: proof.video }).catch(() => undefined);
  }
  const payHint = payUrl && (o.paymentId || await tributeAuto())
    ? '⚡️ файл придёт в этот чат сразу после оплаты'
    : payUrl ? 'после оплаты нажми «Я оплатил в Tribute». Проверю платёж и пришлю файл сюда'
      : 'ссылка на оплату сейчас недоступна, можешь оставить заявку';
  const pages = doc.pages ? `, ${doc.pages} ${plural(doc.pages, 'страница', 'страницы', 'страниц')}` : '';
  const text = paras(
    doc.intro,
    h`<b>Что внутри${pages}</b>\n${quote(list(doc.inside), true)}`,
    lines(
      book && h`📕 <b>и книга «РОСТ» целиком</b>: 8 программ, техника, еда и мой путь к 205`,
      '💬 вопросы по ходу пиши прямо сюда, отвечаю сам',
      !card && `🏋️ первая тренировка: ${doc.first}`,
      h`🎯 ${doc.promise}`,
    ),
    reviewText(proof.reviews),
    h`<b>Весь план ${rub(o.priceRub)} ₽</b>\n${payHint}\n<i>если потом придёшь ко мне в ведение, эту цену засчитаю</i>`,
  );
  const rows: Markup['inline_keyboard'] = payUrl
    ? directCheckout
      ? checkoutButtons(o, payUrl).inline_keyboard.slice(0, 2)
      : [[green({ text: `💳 Забрать весь план · ${rub(o.priceRub)} ₽`, callback_data: `p:checkout:${o.id}` })]]
    : [[green({ text: 'Хочу эту программу', callback_data: 'p:want' })]];
  rows.push([{ text: '❓ Задать вопрос', callback_data: 'p:ask' }, { text: '✏️ Изменить ответы', callback_data: 'p:edit' }]);
  if (bazaOwner(o.tgId)) rows.push([{ text: 'тест: собрать без оплаты', callback_data: 'p:free' }]);
  // подпись к картинке не длиннее 1024 знаков; длиннее или картинка не ушла — обычным сообщением
  const ok = card && text.plain.length <= 1000
    ? await sendPhotos(chatId, [card], text, { inline_keyboard: rows }).then(() => true, (error: unknown) => { console.warn('baza plan offer card failed', { orderId: o.id, error }); return false; })
    : false;
  const result = ok ? { ok } : await say(chatId, text, { inline_keyboard: rows });
  if (o.paymentId) watch(o.paymentId);
  return Boolean(result.ok);
}

/** Ответ виджета: все ответы одной строкой. Отвечаем за 15 с, ссылку на оплату — сообщением. */
export async function onWidgetQuery(q: { id: string; from: { id: number; first_name?: string }; data?: string; chat?: { id: number }; message_id?: number }) {
  const reply = (obj: Record<string, unknown>) => call('answerWidgetQuery', { widget_query_id: q.id, data: JSON.stringify(obj) }).catch(() => undefined);
  if ((q.data ?? '').startsWith('l:') || (q.data ?? '').startsWith('b:')) {
    const lv = parseLevelData(q.data ?? '');
    if (!lv) { await reply({ e: 'проверь цифры и нажми ещё раз' }); return; }
    await reply({ ok: 1 });
    await showLevelResult(q.chat?.id ?? q.from.id, lv);
    void tellRoma(`📊 ${q.from.first_name ?? 'без имени'} (id ${q.from.id}) проверил${lv.female ? 'а' : ''} уровень: вес ${lv.bw}, жим ${lv.weight}×${lv.reps}${lv.female ? ' (девушка)' : ''}`);
    return;
  }
  const a: WidgetAnswers | null = parseWidgetData(q.data ?? '');
  if (!a) { await reply({ e: 'проверь цифры и нажми ещё раз' }); return; }
  const o = await draftFor(String(q.from.id), q.from.first_name ?? null);
  if (o.tributePaidAt) { await reply({ e: CONFIRMATION }); return; }
  const rest = sabbath();
  const updated = await prisma.bazaPlan.update({ where: { id: o.id }, data: {
    bw: a.bw, weight: a.weight, reps: a.reps, days: a.days, exp: a.exp, weak: a.weak, pain: a.pain, weeks: a.weeks, female: a.female, goal: 'bench',
    step: rest ? 'later' : 'done', ...(q.message_id ? { widgetMsg: q.message_id } : {}),
  } });
  if (rest) {
    await reply({ e: 'в субботу не продаю 🙏 ответы сохранил, напишу в воскресенье' });
    return;
  }
  // ответ виджету — сразу (уровень и цена известны без ЮKassa), ссылка — следующим сообщением
  const tier = benchTier({ bw: a.bw, weight: a.weight, reps: a.reps, female: a.female });
  const price = (await prices())[tier];
  await reply({ l: TIER_NAME[tier], w: planDoc({ ...updated, tier })?.weeks ?? 8, p: price });
  await finish(q.chat?.id ?? q.from.id, updated);
}

/* ------------------------------ Рома ------------------------------ */

let notifyingPlanBuyers = false;

async function notifyPlanBuyers(chatId: number, includeCompleted: boolean): Promise<void> {
  if (notifyingPlanBuyers) { await say(chatId, 'Рассылка ссылок уже идёт.'); return; }
  if (sabbath()) { await say(chatId, SABBATH_TEXT); return; }
  notifyingPlanBuyers = true;
  try {
    const candidates = await prisma.bazaPlan.findMany({
      where: {
        tributePaidAt: null,
        AND: [
          { OR: [{ payUrl: null }, { payUrl: '' }] },
          { OR: [
            { status: 'wait' },
            ...(includeCompleted ? [{ status: { in: ['draft', 'pending'] }, step: 'done' }] : []),
          ] },
        ],
      },
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      distinct: ['tgId'],
    });
    const ids = candidates.map(({ tgId }) => tgId);
    const [alreadyReached, optedOut] = await Promise.all([
      prisma.bazaPlan.findMany({
        where: {
          tgId: { in: ids },
          OR: [
            { AND: [{ payUrl: { not: null } }, { payUrl: { not: '' } }] },
            { tributePaidAt: { not: null } },
            { status: { in: ['paid', 'sent'] } },
          ],
        },
        select: { tgId: true },
      }),
      prisma.bazaLead.findMany({
        where: { tgId: { in: ids }, OR: [{ stoppedAt: { not: null } }, { blockedAt: { not: null } }] },
        select: { tgId: true },
      }),
    ]);
    const skip = new Set([...alreadyReached, ...optedOut].map(({ tgId }) => tgId));
    const recipients = candidates.filter(({ tgId }) => !skip.has(tgId)).slice(0, 200);
    let sent = 0;
    for (const candidate of recipients) {
      const current = await prisma.bazaPlan.findUnique({ where: { id: candidate.id } });
      if (!current || current.updatedAt.getTime() !== candidate.updatedAt.getTime()) continue;
      const result = await finish(current.tgId, current, true).catch(() => null);
      if (result?.paymentLinkSent) sent++;
    }
    await say(chatId, `отправил ссылку на оплату: ${sent} из ${recipients.length}`);
  } finally {
    notifyingPlanBuyers = false;
  }
}

/** Команды владельца про программу. true — команда наша. */
export async function onPlanOwner(chatId: number, text: string, messageId?: number): Promise<boolean> {
  const tribute = /^\/set_plan_tribute(?:@\w+)?(?:\s+([\s\S]*))?$/.exec(text.trim());
  if (tribute) {
    const value = tribute[1] ?? '';
    const links = value.split(/\s+/);
    if (value === '-') {
      await prisma.bazaSetting.deleteMany({ where: { key: TRIBUTE_KEY } });
      await say(chatId, 'Новые ссылки Tribute отключены.');
    } else if (links.length === 3 && links.every(isTributeUrl) && new Set(links).size === 3) {
      const stored = links.join(' ');
      await prisma.bazaSetting.upsert({ where: { key: TRIBUTE_KEY }, create: { key: TRIBUTE_KEY, value: stored }, update: { value: stored } });
      await syncTributeProducts();
      await say(chatId, `${await planTributeStatus()}\nTribute в приоритете для стандартных цен; ЮKassa — резерв. Ждущим ссылку можно написать через /plan_notify.`);
    } else {
      await say(chatId, 'Укажи три разные HTTPS-ссылки Tribute по порядку: /set_plan_tribute новичок средний сильный. Отключить: /set_plan_tribute -');
    }
    return true;
  }
  const tk = /^\/tribute_key(?:@\w+)?\s+(\S+)/.exec(text);
  if (tk?.[1]) {
    if (messageId) await call('deleteMessage', { chat_id: chatId, message_id: messageId }).catch(() => undefined);
    if (tk[1] === '-') {
      await prisma.bazaSetting.deleteMany({ where: { key: { in: ['tribute_key', 'tribute_seen', 'tribute_products'] } } });
      await say(chatId, 'Ключ Tribute удалил. После оплаты в Tribute программу отправляешь ты: /give id');
      return true;
    }
    const rows = await tributeProducts(tk[1]);
    if (rows === 'denied') { await say(chatId, 'Tribute не принял ключ. Он лежит в Tribute: ⋯ → Настройки → API-ключи. Сообщение с ключом я удалил, пришли ещё раз.'); return true; }
    await saveSetting('tribute_key', tk[1]);
    const found = rows ? await syncTributeProducts(rows) : null;
    const seen = (['low', 'mid', 'high'] as const).map((t) => `${TIER_NAME[t]}: ${found?.[t] ? `«${found[t].name}», ${rub(found[t].amount / 100)} ₽ ✅` : 'товар не нашёл ❗️'}`);
    await say(chatId, [
      rows ? 'Ключ Tribute подошёл ✅ сообщение с ним удалил' : 'Ключ сохранил, но Tribute сейчас не ответил. Список товаров проверю при первой оплате. Сообщение с ключом удалил',
      ...(rows ? [found ? seen.join('\n') : 'Сначала дай ссылки на товары: /set_plan_tribute новичок средний сильный'] : []),
      `Осталось вставить адрес в Tribute: ⋯ → Настройки → API-ключи → URL вебхука\n${tributeWebhookUrl()}`,
      'После этого программа приходит человеку сама, сразу после оплаты.',
    ].join('\n\n'));
    return true;
  }
  const k = /^\/kassa(?:@\w+)?\s+(\S+)\s+(\S+)/.exec(text);
  if (k?.[1] && k[2]) {
    if (messageId) await call('deleteMessage', { chat_id: chatId, message_id: messageId }).catch(() => undefined);
    const res = await fetch('https://api.yookassa.ru/v3/me', { headers: { Authorization: auth({ shopId: k[1], secret: k[2] }) }, signal: AbortSignal.timeout(12_000) }).catch(() => null);
    if (!res?.ok) { await say(chatId, `ЮKassa не приняла ключи (${res?.status ?? 'нет ответа'}). shopId — число из личного кабинета, ключ — «секретный ключ» из раздела «Интеграция»`); return true; }
    await prisma.bazaSetting.upsert({ where: { key: 'yk_shop_id' }, create: { key: 'yk_shop_id', value: k[1] }, update: { value: k[1] } });
    await prisma.bazaSetting.upsert({ where: { key: 'yk_secret' }, create: { key: 'yk_secret', value: k[2] }, update: { value: k[2] } });
    await say(chatId, 'ЮKassa подключена ✅ сообщение с ключом удалил\nв кабинете ЮKassa поставь адрес уведомлений: https://setlyfit.ru/api/billing/webhooks/yookassa, событие payment.succeeded');
    const waiting = await prisma.bazaPlan.count({ where: { status: 'wait', tributePaidAt: null, payUrl: null } });
    if (waiting) await say(chatId, `ждут оплату: ${waiting}. разослать им ссылку — /plan_notify`);
    return true;
  }
  const notify = /^\/plan_notify(?:@\w+)?(?:\s+(all))?$/.exec(text.trim());
  if (notify) {
    await notifyPlanBuyers(chatId, notify[1] === 'all');
    return true;
  }
  const g = /^\/give(?:@\w+)?\s+(\d+)/.exec(text);
  if (g?.[1]) {
    const o = await prisma.bazaPlan.findFirst({
      where: { tgId: g[1], status: { in: ['draft', 'pending', 'wait', 'paid'] } },
      orderBy: [{ tributePaidAt: { sort: 'desc', nulls: 'last' } }, { updatedAt: 'desc' }],
    });
    if (!o || !planDoc({ ...o, tier: o.tier ?? 'mid' })) { await say(chatId, 'у этого человека нет заполненной анкеты'); return true; }
    const tier = o.tier ?? tierOf(o);
    const moved = await prisma.bazaPlan.updateMany({
      where: { id: o.id, status: { in: ['draft', 'pending', 'wait'] } },
      data: { tier, status: 'paid', paidAt: new Date(), gift: !o.tributePaidAt },
    });
    if (!moved.count && o.status !== 'paid') return true;
    if (o.tributePaidAt && sabbath()) { await say(chatId, 'Оплата подтверждена. Бот отправит PDF в воскресенье.'); return true; }
    const ok = await deliver(o.id);
    await say(chatId, ok ? 'отправил файл ✅' : 'не получилось собрать файл, подробности выше');
    return true;
  }
  const pr = /^\/set_plan_price(?:@\w+)?\s+(\d+)\s+(\d+)\s+(\d+)/.exec(text);
  if (pr) {
    await prisma.bazaSetting.upsert({ where: { key: 'plan_prices' }, create: { key: 'plan_prices', value: `${pr[1]} ${pr[2]} ${pr[3]}` }, update: { value: `${pr[1]} ${pr[2]} ${pr[3]}` } });
    const p = await prices();
    await say(chatId, `цены плана: новичок ${rub(p.low)} ₽, средний ${rub(p.mid)} ₽, сильный ${rub(p.high)} ₽`);
    return true;
  }
  return false;
}

/** Строки для /stats. */
export async function planStats(): Promise<string> {
  const [started, done, pending, wait, paid, sent, sum, paymentConfig, failedDeliveries, completedWithoutLink, recentPayments, giftSent, tribute, tributeWait, goals, reasons] = await Promise.all([
    prisma.bazaPlan.count(),
    prisma.bazaPlan.count({ where: { step: 'done' } }),
    prisma.bazaPlan.count({ where: { status: 'pending', AND: [{ payUrl: { not: null } }, { payUrl: { not: '' } }] } }),
    prisma.bazaPlan.count({ where: { status: 'wait', tributePaidAt: null, payUrl: null } }),
    prisma.bazaPlan.count({ where: { status: 'paid', gift: false } }),
    prisma.bazaPlan.count({ where: { status: 'sent', gift: false } }),
    prisma.bazaPlan.aggregate({ where: { status: { in: ['paid', 'sent'] }, gift: false }, _sum: { priceRub: true } }),
    kassa(),
    prisma.bazaPlan.findMany({
      where: { status: 'paid', gift: false, tries: { gte: 5 } },
      select: { tgId: true },
      orderBy: { updatedAt: 'desc' },
      take: 5,
    }),
    prisma.bazaPlan.count({ where: { status: { in: ['draft', 'wait', 'pending'] }, step: 'done', OR: [{ payUrl: null }, { payUrl: '' }] } }),
    prisma.bazaPlan.aggregate({
      where: { status: { in: ['paid', 'sent'] }, gift: false, paidAt: { gte: new Date(Date.now() - 7 * 86_400_000) } },
      _count: { _all: true },
      _sum: { priceRub: true },
    }),
    prisma.bazaPlan.count({ where: { status: 'sent', gift: true } }),
    tributeLinks(),
    prisma.bazaPlan.count({ where: { status: 'wait', tributePaidAt: { not: null } } }),
    prisma.bazaPlan.groupBy({ by: ['goal'], where: { step: 'done' }, _count: { _all: true } }),
    prisma.bazaLead.groupBy({ by: ['stopReason'], where: { stopReason: { not: null } }, _count: { _all: true } }),
  ]);
  const byGoal = (g: PlanGoal) => goals.filter((r) => goalOf(r) === g).reduce((n, r) => n + r._count._all, 0);
  const completion = started ? (100 * done / started).toLocaleString('ru-RU', { maximumFractionDigits: 1 }) + '%' : '—';
  return [
    '📋 Личный план',
    'Оплатили, PDF ещё не отправлен: ' + paid,
    ...(failedDeliveries.length ? [
      '⚠️ После 5 ошибок бот перестаёт повторять выдачу автоматически. Последние заказы с ошибкой (Telegram ID): ' +
        failedDeliveries.map((order) => order.tgId).join(', '),
      'Напиши клиенту через /msg ID текст, пока разбираешься с выдачей.',
    ] : []),
    'Заполнили анкету, ссылки на оплату нет: ' + completedWithoutLink,
    'Нажали «Хочу эту программу» и ждут ссылку: ' + wait,
    ...(wait && (paymentConfig || tribute) ? ['Чтобы попробовать отправить ссылки этим людям, используй /plan_notify.'] : []),
    'Ссылка на оплату создана, оплата пока не подтверждена: ' + pending,
    'За всё время: открыли анкету ' + started + ', заполнили ' + done + ' (' + completion + ' от открытых анкет).',
    'Собрали план: мышцы ' + byGoal('mass') + ', жим ' + byGoal('bench') + ', жир ' + byGoal('fat') + '.',
    'Что остановило: ' + (reasons.map((r) => (STOP_REASONS[r.stopReason!]?.button ?? r.stopReason) + ' ' + r._count._all).join(', ') || 'пока не отвечали') + '.',
    'Подтверждённые оплаты: ' + (paid + sent) + ' на ' + rub(sum._sum.priceRub) + ' ₽. Из них бот отправил PDF по ' + sent + ' заказам.',
    'За последние 7 дней: ' + recentPayments._count._all + ' подтверждённых оплат на ' + rub(recentPayments._sum.priceRub) + ' ₽.',
    'Выдано PDF без оплаты: ' + giftSent,
    'ЮKassa: ' + (paymentConfig ? 'ключи заданы' : 'ключи отсутствуют (/kassa shopId ключ)'),
    tributeStatus(tribute),
    await tributeAutoStatus(),
    'Сообщили об оплате Tribute, ждут проверки: ' + tributeWait,
  ].join('\n');
}

/* ------------------------------ час ------------------------------ */

/* ------------------------------ письма после результата ------------------------------ */

/**
 * Четыре письма вместо девяти (23.12.2026: 41% людей заблокировали бота). Каждое сначала помогает, под каждым
 * кнопка «не писать про программы». Без выдуманных скидок и «осталось 2 места».
 *   1 — через день: как прошла первая тренировка (кто план не собирал — совет под его уровень);
 *   2 — через 3 дня: что будет в плане дальше;
 *   3 — через 5 дней: «что остановило?», ответы видны в /stats;
 *   4 — через 8 дней: первая тренировка второй недели и «больше не пишу».
 * Открыл ссылку на оплату — одно напоминание на первом часовом тике после часа ожидания.
 * Купившим, отписавшимся и заблокировавшим — ничего. Днём (11–20 по Москве) и не в субботу.
 */
const NUDGE_DAYS = [1, 3, 5, 8];
/** Опоздавшее письмо не шлём: человек пришёл давно, «как прошла первая тренировка?» ему уже странно. */
const NUDGE_LATE_MS = 4 * 86_400_000;
const TIP: Record<BenchTier, string> = {
  low: 'прибавляй 2,5 кг, только когда все подходы сделаны чисто. не дожал, остаёшься на том же весе, это нормально, так сила и растёт',
  mid: 'если жим стоит месяц, не добавляй вес. сделай неделю полегче, а потом поменяй повторы: были пятёрки, сделай тройки',
  high: 'на твоём уровне сила растёт волнами: 3 недели набираешь объём, неделю разгружаешься, и только потом тяжёлые одиночки',
};
export const STOP_ROW = [{ text: 'не писать про программы', callback_data: 'b:stop' }];
const withStop = (...rows: Markup['inline_keyboard']): Markup => ({ inline_keyboard: [...rows, STOP_ROW] });
const openPlan = (text: string) => [blue({ text, callback_data: 'p:start:any' })];

/** Что остановило перед оплатой: ответ человеку и строка для Ромы в /stats. */
export const STOP_REASONS: Record<string, { button: string; reply: Text; next?: string }> = {
  price: { button: 'дорого', reply: h`<b>Понимаю</b> 🤝 первая неделя у тебя остаётся\n\n${quote(h`повтори её ещё раз и прибавь <b>по 2,5 кг</b> там, где все повторы были чистые`)}\nзахочешь дальше, план здесь`, next: 'открыть мой план' },
  unclear: { button: 'не понял, что внутри', reply: h`<b>Тогда покажу ещё раз</b> 👇\nтам вся первая неделя и что будет дальше. останется вопрос, напиши прямо сюда`, next: 'показать мой план' },
  have: { button: 'уже есть программа', reply: h`<b>Круто, тогда держись её</b> 💪\nесли вес встанет, приходи, посмотрим, что не так` },
  later: { button: 'не сейчас', reply: h`<b>Ок, без проблем</b> 🤝\nплан никуда не денется, он всегда здесь: /plan` },
};

async function runNudges(now: Date): Promise<number> {
  let sent = 0;
  const unpaid = { step: 'done', status: { in: ['draft', 'pending', 'wait'] }, tributePaidAt: null, remindedAt: null };
  const stale = await prisma.bazaPlan.findMany({
    where: { ...unpaid, payUrl: { not: null }, checkoutOpenedAt: { lte: new Date(now.getTime() - 3_600_000) } },
    orderBy: { checkoutOpenedAt: 'asc' }, take: 50,
  });
  for (const o of stale) {
    if (!o.payUrl) continue;
    const lead = await prisma.bazaLead.findUnique({ where: { tgId: o.tgId } });
    if (lead?.blockedAt || lead?.stoppedAt) continue;
    if (o.paymentId && (await paymentStatus(o.paymentId).catch(() => null))?.status !== 'pending') continue;
    const claimed = await prisma.bazaPlan.updateMany({
      where: { ...unpaid, id: o.id, paymentId: o.paymentId, payUrl: o.payUrl, checkoutOpenedAt: o.checkoutOpenedAt },
      data: { remindedAt: now },
    });
    if (!claimed.count) continue;
    const reminder = h`<b>Не вышло с оплатой или есть вопрос про программу?</b>\nнапиши сюда, отвечу сам 🤝`;
    const result = await say(o.tgId, paras(reminder, !o.paymentId && quote('если уже оплатил, нажми «Я оплатил в Tribute»')), checkoutButtons(o, o.payUrl)).catch(() => null);
    if (!result?.ok) {
      if (result?.error_code === 403 && lead) {
        await prisma.bazaLead.update({ where: { id: lead.id }, data: { blockedAt: now } });
      } else {
        await prisma.bazaPlan.updateMany({ where: { id: o.id, remindedAt: now }, data: { remindedAt: null } });
      }
      continue;
    }
    if (lead) await prisma.bazaLead.update({ where: { id: lead.id }, data: { planOfferAt: now } });
    sent++;
  }
  // 2) письма после результата
  const leads = await prisma.bazaLead.findMany({
    where: { levelFileAt: { not: null }, planNudge: { lt: NUDGE_DAYS.length }, blockedAt: null, stoppedAt: null },
    take: 200,
  });
  for (const l of leads) {
    const due = l.levelFileAt!.getTime() + NUDGE_DAYS[l.planNudge]! * 86400_000;
    if (due > now.getTime()) continue;
    // не чаще раза в сутки
    if (l.planOfferAt && now.getTime() - l.planOfferAt.getTime() < 20 * 3600_000) continue;
    const late = now.getTime() - due > NUDGE_LATE_MS;
    const busy = late || await prisma.bazaPlan.count({ where: { tgId: l.tgId, OR: [{ status: { in: ['paid', 'sent', 'wait'] } }, { tributePaidAt: { not: null } }] } });
    await prisma.bazaLead.update({ where: { id: l.id }, data: { planNudge: busy ? NUDGE_DAYS.length : l.planNudge + 1, ...(late ? {} : { planOfferAt: now }) } });
    if (busy) continue;
    const plan = await prisma.bazaPlan.findFirst({ where: { tgId: l.tgId, step: 'done', status: { in: ['draft', 'pending'] } }, orderBy: { updatedAt: 'desc' } });
    const [text, markup] = await nudge(l.planNudge, l, plan);
    const r = await say(l.tgId, text, markup).catch(() => null);
    if (r?.ok) sent++;
    else if (r?.error_code === 403) await prisma.bazaLead.update({ where: { id: l.id }, data: { blockedAt: now } });
  }
  return sent;
}

type LeadRow = Awaited<ReturnType<typeof prisma.bazaLead.findFirstOrThrow>>;

/** Письмо номер n: одно для тех, кто собрал план, другое для тех, кто узнал только уровень. */
async function nudge(n: number, l: LeadRow, plan: PlanRow | null): Promise<[Text, Markup]> {
  const doc = plan && planDoc(plan);
  const price = rub(plan?.priceRub ?? (await prices())[(l.benchTier ?? 'mid') as BenchTier]);
  if (n === 0) {
    if (doc) return [h`<b>Как прошла первая тренировка?</b> 💪\nесли какой-то вес не пошёл, напиши сюда, подскажу`, withStop([green({ text: '✅ сделал', callback_data: 'b:did:yes' }), { text: 'ещё не был', callback_data: 'b:did:no' }])];
    return [paras(h`<b>Один совет под твой уровень</b>\n${quote(TIP[(l.benchTier ?? 'mid') as BenchTier])}`, goalText(l.benchInput), h`<b>Собрать тебе план под эти цифры?</b> первая неделя бесплатно`), withStop(openPlan('Собрать мой план'))];
  }
  if (n === 1) {
    const reviews = reviewText((await planProof()).reviews);
    if (doc) return [paras(
      h`<b>Вот что будет дальше в твоём плане</b> 👀\n${quote(list([...doc.inside, await bazaBookFile() && BOOK_INSIDE].filter(Boolean)))}`,
      h`🎯 ${doc.promise}`,
      reviews,
      h`<b>Весь план ${price} ₽</b>\nне надо, ничего страшного, первая неделя остаётся у тебя 🤝`,
    ), withStop(openPlan('Открыть мой план'))];
    return [paras(
      h`<b>Программы из интернета хороши всем, кроме одного: веса там не твои</b> 🙂`,
      quote('я считаю каждый подход от твоего максимума, а нагрузка идёт по неделям'),
      reviews,
      h`<b>Первую неделю покажу бесплатно</b>, это 5 вопросов`,
    ), withStop(openPlan('Показать мою первую неделю'))];
  }
  if (n === 2) {
    const rows = Object.entries(STOP_REASONS).map(([k, v]) => [{ text: v.button, callback_data: `b:why:${k}` }]);
    return [h`<b>Честно, что остановило?</b>\nмне реально важно понять 🙏`, withStop(...rows)];
  }
  const more: Markup['inline_keyboard'] = [
    [{ text: '📖 Книга «РОСТ»', callback_data: 'b:openbook' }],
    [{ text: '🤝 Личное ведение', callback_data: 'b:coach' }],
  ];
  if (doc) return [paras(
    h`<b>Первая неделя позади. Вот первая тренировка второй</b>\n${quote(list(doc.second))}`,
    h`остальные уже ждут тебя, <b>весь план ${price} ₽</b>. больше про это не пишу 🤝`,
  ), { inline_keyboard: [openPlan('Продолжить программу'), ...more] }];
  return [h`<b>Последнее про программу, больше не пишу</b> 🤝\n\nесли захочешь план под свои цифры, он всегда здесь. вопросы пиши прямо сюда, отвечаю сам`, { inline_keyboard: [openPlan('Собрать мой план'), ...more] }];
}

/** «Реально выйти на 105–107,5 кг за 8 недель» — по весу и жиму из уровня. */
function goalText(benchInput: string | null): Text {
  const [bw, weight, reps] = (benchInput ?? '').split(':').map(Number);
  if (!bw || !weight) return '';
  const female = (benchInput ?? '').endsWith(':f');
  const { lo, hi, weeks } = benchGoal({ bw, weight, reps: reps || 1, female });
  return h`🎯 по твоим цифрам реально выйти на <b>${kgRange(lo, hi)} кг за ${weeks} недель</b>, если веса идут по плану, а не на глаз`;
}

/** Из runBazaChain раз в час: проверить висящие платежи, дособрать файлы, предложить программу. */
export async function runPlanJobs(now = new Date()): Promise<{ offers: number; delivered: number }> {
  let delivered = 0;
  const pending = await prisma.bazaPlan.findMany({ where: { status: 'pending', paymentId: { not: null }, updatedAt: { gte: new Date(now.getTime() - 3 * 86400_000) } }, take: 100 });
  for (const o of pending) if (o.paymentId) await checkPlanPayment(o.paymentId).catch(() => undefined);
  if (restTime(now)) return { offers: 0, delivered: 0 }; // суббота: ни выдачи, ни предложений
  const paid = await prisma.bazaPlan.findMany({ where: { status: 'paid', tries: { lt: 5 } }, take: 20 });
  for (const o of paid) if (await deliver(o.id)) delivered++;

  // письма после результата; днём и не в субботу
  let offers = 0;
  const hour = new Date(now.getTime() + 3 * 3600_000).getUTCHours();
  if (hour >= 11 && hour < 20) {
    // кто писал в субботу: ответы есть — сразу цена и оплата, нет — кнопка анкеты
    const later = await prisma.bazaPlan.findMany({ where: { step: 'later', status: { in: ['draft', 'pending'] } }, take: 100 });
    for (const o of later) {
      const reset = await prisma.bazaPlan.update({ where: { id: o.id }, data: { step: 'done' } });
      if (planDoc({ ...reset, tier: reset.tier ?? 'mid' })) {
        await say(o.tgId, h`<b>Обещал в воскресенье</b> 🙂 вот твоя программа`);
        if (await finish(o.tgId, reset).catch(() => null)) offers++;
      } else {
        await prisma.bazaPlan.update({ where: { id: o.id }, data: { step: firstStep(o) } });
        const r = await say(o.tgId, h`<b>Обещал в воскресенье</b> 🙂 собираем твой план?`, { inline_keyboard: [[planButton()]] }).catch(() => ({ ok: false }));
        if (r.ok) offers++;
      }
    }
    offers += await runNudges(now);
  }
  return { offers, delivered };
}

const planButton = () => openPlan('Собрать мой план')[0]!;
