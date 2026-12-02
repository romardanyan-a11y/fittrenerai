import { prisma } from '@fit/db';
import { buildBenchPlan, cycleGain, planLength, planSummary, type BenchPlanInput, type BenchTier } from '@fit/domain';
import { botUsername, TG_API, TG_TIMEOUT_MS } from './telegram-bot.js';
import { benchPercentile, benchTier, benchVerdict, levelName, levelReaction, oneRepMax, parseBench, type BenchInput } from './baza-level.js';
import { planHtml, renderLevelCard, renderPlanPdf, renderPlanPreviews } from './baza-plan-pdf.js';
import { parseLevelData, parseWidgetData, type WidgetAnswers } from './baza-widget.js';
import { bazaCall as call, bazaOwner, bazaSay as say, bazaTellRoma as tellRoma, bazaToken, restTime } from './baza-bot.js';

/**
 * Персональная «Система жима» в @roma_baza_bot (12.11.2026, решения Ромы):
 *   человек узнал уровень → получил бесплатный файл → через 2 дня (или сразу кнопкой) анкета
 *   → цена лесенкой по уровню жима 690 / 990 / 1 490 ₽ → оплата ЮKassa ссылкой → PDF под него.
 * Анкета — HTML-виджетом в чате (baza-widget.ts); старый Telegram или ошибка виджета — те же
 * вопросы кнопками. Оплата подтверждается тремя путями: вебхук ЮKassa (billing.ts отдаёт сюда
 * платежи с metadata.kind = baza_plan), кнопка «Проверить оплату», час в /cron/tick.
 *
 * Ключи ЮKassa: YOOKASSA_SHOP_ID / YOOKASSA_SECRET_KEY в .env, иначе команда Ромы в чате с ботом
 * «/kassa <shopId> <секретный ключ>» (сообщение с ключом бот удаляет). Если ЮKassa не дала ссылку, бот предлагает Tribute или собирает заявки.
 */

export const PLAN_PRICE: Record<BenchTier, number> = { low: 690, mid: 990, high: 1490 };
const TIER_NAME: Record<BenchTier, string> = { low: 'ниже среднего', mid: 'средний', high: 'сильный' };
const kg = (x: number) => String(Math.round(x * 10) / 10).replace('.', ',');
/** 1490 → «1 490» */
const rub = (x: number | null | undefined) => String(x ?? 0).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');

/**
 * Суббота (решение Ромы 12.11.2026: «лучше в субботу не продавать»). С пятницы 15:00 до конца субботы
 * по Москве (restTime, как у писем цепочки) бот не даёт цену и ссылку на оплату: ответы анкеты
 * сохраняет, а в воскресенье днём присылает цену сам. Кто оплатил старой ссылкой — файл после субботы.
 */
const SABBATH_TEXT = 'с вечера пятницы до конца субботы я не продаю, у меня день отдыха 🙏\nответы сохранил, в воскресенье пришлю тебе программу и цену сам';
let clock = () => new Date();
const sabbath = () => restTime(clock());
/** Только для scripts/check-baza-plan.ts: проверить субботу в любой день. */
export const setPlanClockForCheck = (f: () => Date) => { clock = f; };

type Markup = { inline_keyboard: Array<Array<Record<string, unknown>>> };
type PlanRow = Awaited<ReturnType<typeof prisma.bazaPlan.findFirstOrThrow>>;

async function prices(): Promise<Record<BenchTier, number>> {
  const s = await prisma.bazaSetting.findUnique({ where: { key: 'plan_prices' } }).catch(() => null);
  const n = (s?.value ?? '').split(/\s+/).map(Number);
  return n.length === 3 && n.every((x) => x >= 100 && x <= 100000) ? { low: n[0]!, mid: n[1]!, high: n[2]! } : PLAN_PRICE;
}

const TRIBUTE_KEY = 'plan_tribute';
const TRIBUTE_CONFIRMATION = 'Спасибо! Проверю оплату и пришлю файл сюда 🤝';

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
  return reviews ? `\n\nРезультаты ребят, с которыми я работал:\n${reviews}` : '';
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
  return tributeStatus(await tributeLinks());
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

class KassaPaymentHttpError extends Error {
  constructor(readonly status: number) {
    super(`YOOKASSA_${status}`);
  }
}

// Не повторяем одну и ту же тревогу по каждому заказу или в массовой рассылке.
const PLAN_PAYMENT_ALERT_INTERVAL_MS = 60 * 60_000;
const lastPlanPaymentAlert = new Map<string, number>();
function notifyPlanPaymentFailure(error: unknown, hasTribute: boolean) {
  const status = error instanceof KassaPaymentHttpError ? error.status : null;
  const authRejected = status === 401 || status === 403;
  const reason = authRejected ? 'проверь ID магазина и секретный ключ'
    : status === null ? 'ошибка запроса или ответа от платёжной системы'
    : `HTTP ${status}`;
  console.warn('baza plan payment creation failed', { status, hasTribute });
  const key = `${hasTribute}:${authRejected ? 'auth' : 'other'}`;
  const now = Date.now();
  const last = lastPlanPaymentAlert.get(key);
  if (last !== undefined && now - last < PLAN_PAYMENT_ALERT_INTERVAL_MS) return;
  lastPlanPaymentAlert.set(key, now);
  const fallback = hasTribute ? 'Резервная оплата через Tribute доступна.' : 'Для этого тарифа резервной ссылки Tribute нет.';
  void tellRoma(`⚠️ ЮKassa не создаёт платежи по «Системе жима»: ${reason}. ${fallback}`);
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
      description: `Система жима: персональная программа (${TIER_NAME[order.tier as BenchTier] ?? ''})`.slice(0, 128),
      metadata: { kind: 'baza_plan', orderId: order.id, tgId: order.tgId },
    }),
    signal: AbortSignal.timeout(12_000),
  });
  if (!res.ok) {
    await res.body?.cancel().catch(() => undefined);
    throw new KassaPaymentHttpError(res.status);
  }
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
    void tellRoma(`💳 оплата «Система жима»: ${order.firstName ?? 'без имени'} (id ${order.tgId}) · ${rub(order.priceRub)} ₽ · ${TIER_NAME[order.tier as BenchTier] ?? ''}`);
    if (sabbath()) await say(order.tgId, 'оплата прошла ✅\nсегодня у меня день отдыха, файл пришлю в воскресенье утром 🙏');
    else await deliver(order.id);
  }
  return true;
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

function planInput(o: PlanRow): BenchPlanInput | null {
  if (!o.bw || !o.weight || !o.reps || !o.days || !o.exp || !o.weak || !o.pain || !o.tier) return null;
  return {
    bw: o.bw, weight: o.weight, reps: o.reps, days: o.days as 2 | 3 | 4,
    exp: o.exp as BenchPlanInput['exp'], weak: o.weak as BenchPlanInput['weak'], pain: o.pain as BenchPlanInput['pain'],
    weeks: o.weeks || null, tier: o.tier as BenchTier,
    percentile: benchPercentile(o.bw, oneRepMax(o.weight, o.reps), o.female),
    female: o.female,
  };
}

async function sendPdf(chatId: string, pdf: Buffer, fileName: string, caption: string, markup?: Markup) {
  const token = bazaToken();
  const form = new FormData();
  form.set('chat_id', chatId);
  form.set('caption', caption);
  if (markup) form.set('reply_markup', JSON.stringify(markup));
  form.set('document', new Blob([new Uint8Array(pdf)], { type: 'application/pdf' }), fileName);
  const res = await fetch(`${TG_API}/bot${token}/sendDocument`, { method: 'POST', body: form, signal: AbortSignal.timeout(Math.max(TG_TIMEOUT_MS, 60_000)) });
  const j = (await res.json()) as { ok?: boolean; description?: string };
  if (!j.ok) throw new Error(`sendDocument: ${j.description ?? res.status}`);
}

/** Картинки буфером: одна (sendPhoto) или альбомом (sendMediaGroup, подпись у первой). */
async function sendPhotos(chatId: string | number, pics: Buffer[], caption?: string, markup?: Markup) {
  const token = bazaToken();
  const form = new FormData();
  form.set('chat_id', String(chatId));
  if (pics.length === 1) {
    if (caption) form.set('caption', caption);
    if (markup) form.set('reply_markup', JSON.stringify(markup));
    form.set('photo', new Blob([new Uint8Array(pics[0]!)], { type: 'image/jpeg' }), 'card.jpg');
  } else {
    form.set('media', JSON.stringify(pics.map((_, i) => ({ type: 'photo', media: `attach://p${i}`, ...(i === 0 && caption ? { caption } : {}) }))));
    pics.forEach((b, i) => form.set(`p${i}`, new Blob([new Uint8Array(b)], { type: 'image/jpeg' }), `p${i}.jpg`));
  }
  const res = await fetch(`${TG_API}/bot${token}/${pics.length === 1 ? 'sendPhoto' : 'sendMediaGroup'}`, { method: 'POST', body: form, signal: AbortSignal.timeout(Math.max(TG_TIMEOUT_MS, 60_000)) });
  const j = (await res.json()) as { ok?: boolean; description?: string };
  if (!j.ok) throw new Error(`sendPhoto: ${j.description ?? res.status}`);
}

/* ------------------------------ уровень ------------------------------ */

/**
 * Вход из ролика (Рома 12.11.2026: «зашёл, нажал — и сразу результат, потом файл, потом платное»):
 * /start → БАЗА и виджет «где ты по жиму?» → карточка результата (её можно переслать другу) →
 * бесплатный файл уровня → сразу мягкое предложение посмотреть свою программу. Через 2 дня — напоминание.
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
  const head = caption ? `${caption}\n\n` : '';
  await say(
    chatId,
    `${head}Узнай, где ты по жиму 💪\nПришлю твою карточку (% зала), бесплатный файл под уровень и покажу, сколько реально прибавить за ближайшие 8 недель.\n\nНапиши вес тела и лучший жим за месяц:\n• 80 100 — если жал на раз\n• 80 90 на 5 — если на несколько раз\n\nЕсли ты девушка, сначала нажми кнопку ниже (считаю по женской таблице):`,
    { inline_keyboard: [[{ text: '👨 Парень', callback_data: 'p:sex:m' }, { text: '👩 Девушка', callback_data: 'p:sex:f' }]] },
  );
}

const LEVEL_FILE_TEXT: Record<BenchTier, string> = {
  low: 'держи файл под твой уровень 📘\nпрограмма на 6 недель: как собрать вес в жиме, техника, еда',
  mid: 'держи файл под твой уровень 📘\nпочему жим встал и программа на 8 недель, чтобы его сдвинуть',
  high: 'держи файл под твой уровень 📘\n10 недель блоками: накопление, усиление, пик и проверка максимума',
};

/** Результат уровня: карточка, бесплатный файл, предложение. 'file' — файл ушёл, 'level' — только результат. */
export async function showLevelResult(chatId: number | string, input: BenchInput): Promise<'file' | 'level'> {
  const max = oneRepMax(input.weight, input.reps);
  const female = Boolean(input.female);
  const pct = benchPercentile(input.bw, max, female);
  const tier = benchTier(input);
  const verdict = benchVerdict(input);
  try {
    const card = await renderLevelCard({ ...input, max, pct, reaction: levelReaction(pct, max), level: levelName(input.bw, max, female), female });
    await sendPhotos(chatId, [card], `${verdict}\n\nперешли другу, пусть тоже проверит 👊`);
  } catch (error) {
    console.warn('baza level card failed', error);
    await say(chatId, verdict);
  }
  const fileId = (await prisma.bazaSetting.findUnique({ where: { key: `pdf_level_${tier}` } }).catch(() => null))?.value;
  const fileRes = fileId ? await call('sendDocument', { chat_id: chatId, document: fileId, caption: LEVEL_FILE_TEXT[tier] }).catch(() => null) : null;
  const sent = Boolean(fileRes?.ok);
  if (!sent) {
    await say(chatId, 'PDF для твоего уровня сейчас недоступен. Пока можешь открыть общий файл «БАЗА».', {
      inline_keyboard: [[{ text: 'Открыть «БАЗУ»', callback_data: 'b:pdf' }]],
    });
  }
  const lead = await prisma.bazaLead.findUnique({ where: { tgId: String(chatId) } });
  if (lead) await prisma.bazaLead.update({ where: { id: lead.id }, data: {
    benchInput: `${input.bw}:${input.weight}:${Math.min(10, input.reps)}${female ? ':f' : ''}`, benchTier: tier,
    ...(sent ? { levelFileAt: new Date() } : {}), ...(lead.goal ? {} : { goal: 'bench' }),
  } });
  // сразу — с его реальным прогнозом прибавки и бесплатным превью 3 страниц; в субботу не продаём, купившим не предлагаем
  const bought = await prisma.bazaPlan.count({ where: { tgId: String(chatId), status: { in: ['paid', 'sent'] } } });
  if (!sabbath() && !bought) {
    const price = (await prices())[tier];
    const weeksN = planLength(tier, null);
    const [gLo, gHi] = cycleGain(pct, weeksN);
    const up25 = (x: number) => Math.ceil(x / 2.5 - 1e-9) * 2.5;
    const r25 = (x: number) => Math.max(20, Math.floor(x / 2.5 + 1e-9) * 2.5);
    const goalLo = Math.max(up25(max + 2.5), r25(max * (1 + gLo)));
    const goalHi = Math.max(goalLo, r25(max * (1 + gHi)));
    const nextPct = benchPercentile(input.bw, goalHi, female);
    const pctJump = nextPct > pct ? ` (это уже сильнее ${nextPct}% зала)` : '';
    const sample = buildBenchPlan({
      ...input, reps: Math.min(input.reps, 10), days: 3, weak: 'unknown', pain: 'none',
      exp: 'y1_3', weeks: null, tier, female, percentile: pct,
    }).weeks[0]?.days[0];
    const workout = sample?.items.map((item) =>
      `▪️ ${item.name}: ${item.sets}×${item.reps}${item.kg == null ? '' : `, ${kg(item.kg)} кг`}`,
    ).join('\n');
    await say(
      chatId,
      `${workout ? `Вот пример твоей первой тренировки по текущим цифрам (вариант на 3 дня в неделю):\n${workout}\n\n` : ''}В «Системе жима» подстрою нагрузку под твой график, слабую точку и то, что беспокоит в суставах. Ориентир за ${weeksN} недель: ${kg(goalLo)}–${kg(goalHi)} кг${pctJump}.\n\nОтветь на 5 вопросов. Покажу 3 страницы с твоими весами бесплатно. Полный PDF стоит ${rub(price)} ₽.`,
      { inline_keyboard: [[{ text: '👀 Подстроить тренировку под меня', callback_data: 'p:start' }]] },
    );
  }
  return sent ? 'file' : 'level';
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
    const inp = planInput(o);
    if (!inp) { void tellRoma(`⚠️ «Система жима»: оплачено, но анкета неполная (заказ ${o.id}, id ${o.tgId}). Напиши человеку.`); return false; }
    const plan = buildBenchPlan(inp);
    try {
      const pdf = await renderPlanPdf(plan, o.firstName ?? '');
      const first = plan.weeks[0]!.days[0]!.items[0]!;
      await sendPdf(o.tgId, pdf, `Система жима — ${(o.firstName ?? 'для тебя').replace(/[\\/:*?"<>|]/g, '').slice(0, 30)}.pdf`,
        `держи свою систему жима 📘\n${planSummary(plan)}\nпервая тренировка: ${first.name.toLowerCase()} ${first.sets}×${first.reps} с ${kg(first.kg ?? 0)} кг\n\nвопросы по программе пиши сюда, отвечу сам 🤝`);
      await prisma.bazaPlan.update({ where: { id: o.id }, data: { status: 'sent', sentAt: new Date() } });
      await say(
        o.tgId,
        'Чтобы не терять подходы и видеть рост каждую неделю, можешь записывать тренировки в Setly (моё бесплатное приложение).\n\nА если захочешь разбор техники по видео и личный контроль — стоимость этой программы засчитаю в первый месяц ведения 🤝',
        { inline_keyboard: [
          [{ text: '📱 Записывать веса в Setly', url: `https://t.me/${botUsername()}?start=src_baza_plan` }],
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
      if (tries === 1 || tries === 5) void tellRoma(`⚠️ «Система жима» не собралась (попытка ${tries}): ${String(e).slice(0, 300)}\nзаказ ${o.id}, id ${o.tgId}`);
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

const QUESTIONS: Record<string, (female?: boolean) => [string, Markup?]> = {
  sex: () => ['кто ты?', { inline_keyboard: [[{ text: '👨 Парень', callback_data: 'p:psex:m' }, { text: '👩 Девушка', callback_data: 'p:psex:f' }]] }],
  bench: (female) => [female
    ? 'напиши вес тела и лучший жим за последний месяц:\nнапример: 58 40 или 58 35 на 5'
    : 'напиши вес тела и лучший жим за последний месяц:\nнапример: 80 100 или 80 90 на 5'],
  days: () => ['1/5 · сколько раз в неделю можешь жать?', { inline_keyboard: [[2, 3, 4].map((d) => ({ text: `${d} дня`, callback_data: `p:days:${d}` }))] }],
  exp: () => ['2/5 · сколько занимаешься?', { inline_keyboard: row('exp', EXP_BTN) }],
  weak: () => ['3/5 · где штанга встаёт на тяжёлом подходе?', { inline_keyboard: row('weak', WEAK_BTN, 2) }],
  pain: () => ['4/5 · что-нибудь болит при жиме?', { inline_keyboard: row('pain', PAIN_BTN, 4) }],
  date: () => ['5/5 · последний вопрос! есть дата, к которой нужен максимум? (соревнования, спор, отпуск)', { inline_keyboard: row('date', DATE_BTN, 3) }],
};
const NEXT: Record<string, string> = { sex: 'bench', bench: 'days', days: 'exp', exp: 'weak', weak: 'pain', pain: 'date', date: 'done' };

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

/** Старт анкеты: сразу кнопками прямо в чате, без Mini App и без ожидания виджета. */
export async function startPlan(chatId: number, from: { id: number; first_name?: string }, benchInput?: string | null) {
  const startedAt = performance.now();
  const o = await draftFor(String(from.id), from.first_name ?? null, benchInput);
  const elapsedMs = Math.round(performance.now() - startedAt);
  if (elapsedMs >= 2_000) console.warn('slow baza plan database lookup', { elapsedMs });
  if (o.tributePaidAt) { await say(chatId, TRIBUTE_CONFIRMATION); return; }
  if (sabbath()) {
    await prisma.bazaPlan.update({ where: { id: o.id }, data: { step: 'later' } });
    await say(chatId, 'с вечера пятницы до конца субботы я не продаю, у меня день отдыха 🙏\nв воскресенье пришлю тебе анкету сам');
    return;
  }
  if (o.step === 'done' && o.payUrl && (o.paymentId || isTributeUrl(o.payUrl))) {
    await showOffer(chatId, o, false, o.paymentId ? undefined : o.payUrl);
    return;
  }
  await askButtons(chatId, o, 'Соберу тебе программу на жим под твои цифры 📘\n\n');
}

async function askButtons(chatId: number | string, o: PlanRow, intro = '') {
  let step = o.step && QUESTIONS[o.step] ? o.step : (o.bw && o.weight ? 'bench' : 'sex');
  if (step === 'bench' && o.bw && o.weight && o.reps) {
    if (o.step !== 'bench') await prisma.bazaPlan.update({ where: { id: o.id }, data: { step: 'bench' } });
    await say(chatId, `${intro}у меня записано: ${o.female ? 'девушка' : 'парень'}, вес ${kg(o.bw)}, жим ${kg(o.weight)} на ${o.reps}. всё так?`, { inline_keyboard: [[{ text: 'да, дальше', callback_data: 'p:bench:ok' }, { text: 'изменить', callback_data: 'p:bench:edit' }]] });
    return;
  }
  if (o.step === 'done') step = 'done';
  if (step === 'done') { await finish(chatId, o); return; }
  if (o.step !== step) await prisma.bazaPlan.update({ where: { id: o.id }, data: { step } });
  const [text, markup] = QUESTIONS[step]!(o.female);
  await say(chatId, intro + text, markup);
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
      bw: a.bw, weight: a.weight, reps: a.reps, days: a.days, exp: a.exp, weak: a.weak, pain: a.pain, weeks: a.weeks, female: a.female,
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

/** Анкета кнопками: ответ на вопрос. */
export async function onPlanCallback(q: { id: string; from: { id: number; first_name?: string }; data?: string; message?: { message_id: number; chat: { id: number }; reply_markup?: { inline_keyboard: Array<Array<{ url?: string }>> } } }) {
  const chatId = q.message?.chat.id ?? q.from.id;
  const [, kind, value = ''] = (q.data ?? '').split(':');
  const answer = (text?: string) => call('answerCallbackQuery', { callback_query_id: q.id, ...(text ? { text } : {}) }).catch(() => undefined);
  const drop = () => q.message && kind !== 'buttons' && kind !== 'edit' && call('editMessageReplyMarkup', { chat_id: chatId, message_id: q.message.message_id, reply_markup: { inline_keyboard: [] } }).catch(() => undefined);
  if (kind === 'start') { void answer(); await startPlan(chatId, q.from); return; }
  if (kind === 'checkout') {
    void answer();
    if (sabbath()) { await say(chatId, SABBATH_TEXT); return; }
    const order = await prisma.bazaPlan.findFirst({
      where: { id: value, tgId: String(q.from.id), step: 'done', status: { in: ['draft', 'pending', 'wait'] }, tributePaidAt: null },
    });
    if (!order?.payUrl) { await say(chatId, 'Эта ссылка уже недоступна. Открой /plan, чтобы вернуться к программе.'); return; }
    const result = await say(chatId, `Вот ссылка на оплату «Системы жима» за ${rub(order.priceRub)} ₽.`, checkoutButtons(order, order.payUrl));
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
  if (kind === 'tribute_paid') {
    void answer();
    const order = await prisma.bazaPlan.findFirst({
      where: { ...(value ? { id: value } : {}), tgId: String(q.from.id), step: 'done', status: { in: ['draft', 'wait'] }, paymentId: null, payUrl: { not: null } },
      orderBy: { updatedAt: 'desc' },
    });
    const offeredUrl = q.message?.reply_markup?.inline_keyboard[0]?.[0]?.url;
    if (!order?.payUrl || !isTributeUrl(order.payUrl) || (offeredUrl && offeredUrl !== order.payUrl)) {
      await say(chatId, 'Если оплатил через Tribute, напиши сюда, помогу найти заказ.');
      return;
    }
    const moved = await prisma.bazaPlan.updateMany({
      where: { id: order.id, status: { in: ['draft', 'wait'] }, paymentId: null, payUrl: order.payUrl, tributePaidAt: null },
      data: { status: 'wait', tributePaidAt: new Date() },
    });
    if (moved.count) {
      void tellRoma(`💳 Заявка об оплате Tribute, «Система жима»: ${order.firstName ?? 'без имени'} (id ${order.tgId}) · ${TIER_NAME[order.tier as BenchTier] ?? ''} · ${rub(order.priceRub)} ₽\nПосле проверки оплаты: /give ${order.tgId}`);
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
    const paid = order?.paymentId ? await checkPlanPayment(order.paymentId).catch(() => false) : false;
    if (!paid) await say(chatId, 'оплату пока не вижу. если только что оплатил, подожди минуту и нажми ещё раз', {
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
      data: { step: 'bench', paymentId: null, payUrl: null, checkoutOpenedAt: null, remindedAt: null, status: 'draft' },
    });
    await askButtons(chatId, reset);
    return;
  }
  if (kind === 'ask') {
    void answer();
    await say(chatId, 'Напиши свой вопрос прямо сюда в чат — передам Роме, он ответит лично 🤝\n(например, если сомневаешься по оборудованию, графику или травме)');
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
    void tellRoma(`📘 хочет «Систему жима»: ${o.firstName ?? 'без имени'} (id ${o.tgId}) · ${TIER_NAME[o.tier as BenchTier] ?? ''} · ${rub(o.priceRub)} ₽\nвыдать без оплаты: /give ${o.tgId}`);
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
    const next = await prisma.bazaPlan.update({ where: { id: o.id }, data: { female: value === 'f', step: 'bench' } });
    await say(chatId, ...QUESTIONS.bench!(next.female));
    return;
  }
  if (kind === 'bench') {
    void answer(); void drop();
    if (value === 'edit') { await prisma.bazaPlan.update({ where: { id: o.id }, data: { bw: null, weight: null, reps: null, step: 'sex' } }); await say(chatId, ...QUESTIONS.sex!()); return; }
    data.step = 'days';
  } else if (kind === 'days' && ['2', '3', '4'].includes(value)) data.days = Number(value);
  else if (kind === 'exp' && EXP_BTN.some(([v]) => v === value)) data.exp = value;
  else if (kind === 'weak' && WEAK_BTN.some(([v]) => v === value)) data.weak = value;
  else if (kind === 'pain' && PAIN_BTN.some(([v]) => v === value)) data.pain = value;
  else if (kind === 'date' && DATE_BTN.some(([v]) => v === value)) data.weeks = Number(value);
  else { await answer('кнопка устарела'); return; }
  if (kind !== 'bench') { void answer(); void drop(); data.step = NEXT[kind]; }
  const next = await prisma.bazaPlan.update({ where: { id: o.id }, data });
  if (next.step === 'done') await finish(chatId, next);
  else await say(chatId, ...QUESTIONS[next.step!]!(next.female));
}

/** Текст во время анкеты: ждём «вес и жим». true — сообщение наше. */
export async function onPlanText(chatId: number, tgId: string, text: string): Promise<boolean> {
  const o = await prisma.bazaPlan.findFirst({ where: { tgId, status: 'draft', step: { in: ['sex', 'bench'] }, updatedAt: { gte: new Date(Date.now() - 86400_000) } }, orderBy: { updatedAt: 'desc' } });
  if (!o) return false;
  const b = parseBench(text);
  if (!b) {
    if (o.step === 'sex') return false;
    await say(chatId, 'не понял цифры 🙈 напиши просто два-три числа, например: 80 100 или 80 90 на 5');
    return true;
  }
  const next = await prisma.bazaPlan.update({ where: { id: o.id }, data: { bw: b.bw, weight: b.weight, reps: Math.min(10, b.reps), female: Boolean(b.female || o.female), step: 'days' } });
  await say(chatId, ...QUESTIONS[next.step!]!(next.female));
  return true;
}

/** Все ответы есть: уровень, цена, ссылка на оплату. */
async function finish(chatId: number | string, o: PlanRow, paymentOnly = false): Promise<{ tier: BenchTier; price: number; weeks: number; paymentLinkSent: boolean } | null> {
  if (o.tributePaidAt) return null;
  if (!o.bw || !o.weight || !o.reps) {
    if (!paymentOnly) await askButtons(chatId, { ...o, step: 'bench' });
    return null;
  }
  if (sabbath()) {
    await prisma.bazaPlan.update({ where: { id: o.id }, data: { step: 'later' } });
    await say(chatId, SABBATH_TEXT);
    return null;
  }
  const tier = benchTier({ bw: o.bw, weight: o.weight, reps: o.reps, female: o.female });
  const price = (await prices())[tier];
  let order = await prisma.bazaPlan.update({ where: { id: o.id }, data: { tier, priceRub: price, step: 'done' } });
  const inp = planInput(order);
  if (!inp) {
    if (!paymentOnly) await askButtons(chatId, order);
    return null;
  }
  // ответы поменялись после ссылки (уровень и цена другие) — старую ссылку не показываем
  if (order.paymentId && o.priceRub !== price) {
    order = await prisma.bazaPlan.update({ where: { id: order.id }, data: { paymentId: null, payUrl: null, checkoutOpenedAt: null, remindedAt: null, status: 'draft' } });
  }
  let tributeUrl: string | undefined;
  if (!order.paymentId || !order.payUrl) {
    const payment = await createPayment(order).then(
      (pay) => ({ pay, failure: null }),
      (error: unknown) => ({ pay: null, failure: { error } }),
    );
    const { pay, failure } = payment;
    tributeUrl = !pay && price === PLAN_PRICE[tier] ? (await tributeLinks())?.[tier] : undefined;
    if (failure) notifyPlanPaymentFailure(failure.error, Boolean(tributeUrl));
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
  return { tier, price, weeks: buildBenchPlan(inp).weeks.length, paymentLinkSent: sent && Boolean(paymentLink) };
}

function checkoutButtons(order: PlanRow, payUrl: string): Markup {
  return { inline_keyboard: [
    [{ text: `💳 Оплатить ${rub(order.priceRub)} ₽`, url: payUrl }],
    [order.paymentId
      ? { text: '✅ Я оплатил, проверить', callback_data: `p:check:${order.id}` }
      : { text: '✅ Я оплатил в Tribute', callback_data: `p:tribute_paid:${order.id}` }],
    [{ text: '❓ Задать вопрос', callback_data: 'p:ask' }],
  ] };
}

/**
 * Предложение (Рома 12.11.2026: «красивее, презентабельнее, чтобы раскрывалось, что будет в файле»):
 * сначала три страницы его же программы картинками, потом что внутри по пунктам с его цифрами.
 */
async function showOffer(chatId: number | string, o: PlanRow, previews = false, tributeUrl?: string, directCheckout = false): Promise<boolean> {
  const inp = planInput(o);
  if (!inp) return false;
  const plan = buildBenchPlan(inp);
  const name = o.firstName ?? '';
  const proof = await planProof();
  if (previews) {
    void call('sendChatAction', { chat_id: chatId, action: 'upload_photo' }).catch(() => undefined);
    try {
      const pics = await renderPlanPreviews(plan, name);
      await sendPhotos(chatId, pics, 'так будет выглядеть твой файл 👀\nобложка, твои цифры и первая неделя');
    } catch (error) {
      console.warn('baza plan previews failed', { orderId: o.id, error });
    }
  }
  const max = oneRepMax(inp.weight, inp.reps);
  const first = plan.weeks[0]!.days[0]!.items[0]!;
  const pages = planHtml(plan, name).split('<section').length - 1;
  const weakLine: Record<string, string> = {
    bottom: 'вариация под твою слабую точку у груди: жим с паузой',
    middle: 'вариация под твою слабую точку в середине: Spoto-жим',
    top: 'вариация под твою слабую точку вверху: жим узким хватом',
    unknown: 'тест, который покажет твою слабую точку, и пауза, которая полезна всем',
  };
  const painLine: Record<string, string> = { shoulder: 'поправки под плечо: без тяжёлых одиночек и брусьев', elbow: 'поправки под локоть: без французского жима', wrist: 'поправки под кисть: бинты и нейтральный хват', none: '' };
  const lines = [
    `${plan.weeks.length} недель по дням: упражнения, подходы и вес в кг`,
    weakLine[inp.weak]!,
    painLine[inp.pain]!,
    `день проверки: разминка и три попытки ${plan.attempts.map((a) => kg(a.kg)).join(' / ')} кг`,
    'техника жима в схемах и сетап из 6 шагов',
    `белок под твой вес: ${Math.round(inp.bw * 1.6)}–${Math.round(inp.bw * 2.2)} г в день`,
    'журнал «до и после», чтобы видеть рост',
  ].filter(Boolean);
  const curPct = benchPercentile(inp.bw, max, inp.female);
  const goalPct = benchPercentile(inp.bw, plan.goal[1], inp.female);
  const pctLine = goalPct > curPct ? ` (выход с ${curPct}% на ${goalPct}% зала)` : '';
  const payUrl = o.paymentId ? o.payUrl : tributeUrl;
  if (previews && payUrl && proof.video) {
    await call('sendVideoNote', { chat_id: chatId, video_note: proof.video }).catch(() => undefined);
  }
  const payHint = o.paymentId && payUrl
    ? 'файл придёт в этот чат сразу после оплаты. если потом придёшь в личное ведение — цену программы засчитаю в первый месяц'
    : payUrl ? 'после оплаты нажми «Я оплатил в Tribute». Проверю платёж и пришлю файл сюда'
      : 'ссылка на оплату сейчас недоступна, можешь оставить заявку';
  const text = `${levelReaction(curPct, max)}\n\nтвоя «Система жима» 📘\nуровень: ${TIER_NAME[inp.tier]} · ${planSummary(plan)}\nкаждый подход и вес посчитаны под твой жим\n\nчто внутри, ${pages} страниц:\n${lines.map((l) => `▪️ ${l}`).join('\n')}\n▪️ вопросы по ходу цикла можно задавать прямо сюда — отвечаю сам\n\nпервая тренировка: жим ${first.sets}×${first.reps} с ${kg(first.kg ?? 0)} кг\nориентир к концу цикла: ${kg(plan.goal[0])}–${kg(plan.goal[1])} кг${pctLine}${reviewText(proof.reviews)}\n\n${rub(o.priceRub)} ₽. ${payHint}`;
  const rows: Markup['inline_keyboard'] = payUrl
    ? directCheckout
      ? checkoutButtons(o, payUrl).inline_keyboard.slice(0, 2)
      : [[{ text: `💳 К оплате · ${rub(o.priceRub)} ₽`, callback_data: `p:checkout:${o.id}` }]]
    : [[{ text: 'Хочу эту программу', callback_data: 'p:want' }]];
  rows.push([{ text: '❓ Задать вопрос', callback_data: 'p:ask' }, { text: '✏️ Изменить ответы', callback_data: 'p:edit' }]);
  if (bazaOwner(o.tgId)) rows.push([{ text: 'тест: собрать без оплаты', callback_data: 'p:free' }]);
  const result = await say(chatId, text, { inline_keyboard: rows });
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
  if (o.tributePaidAt) { await reply({ e: TRIBUTE_CONFIRMATION }); return; }
  const rest = sabbath();
  const updated = await prisma.bazaPlan.update({ where: { id: o.id }, data: {
    bw: a.bw, weight: a.weight, reps: a.reps, days: a.days, exp: a.exp, weak: a.weak, pain: a.pain, weeks: a.weeks, female: a.female,
    step: rest ? 'later' : 'done', ...(q.message_id ? { widgetMsg: q.message_id } : {}),
  } });
  if (rest) {
    await reply({ e: 'в субботу не продаю 🙏 ответы сохранил, напишу в воскресенье' });
    return;
  }
  // ответ виджету — сразу (уровень и цена известны без ЮKassa), ссылка — следующим сообщением
  const tier = benchTier({ bw: a.bw, weight: a.weight, reps: a.reps, female: a.female });
  const price = (await prices())[tier];
  const inp = planInput({ ...updated, tier });
  await reply({ l: TIER_NAME[tier], w: inp ? buildBenchPlan(inp).weeks.length : 8, p: price });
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
      await say(chatId, `${await planTributeStatus()}\nЮKassa в приоритете. Ждущим ссылку можно написать через /plan_notify.`);
    } else {
      await say(chatId, 'Укажи три разные HTTPS-ссылки Tribute по порядку: /set_plan_tribute новичок средний сильный. Отключить: /set_plan_tribute -');
    }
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
    if (!o || !planInput({ ...o, tier: o.tier ?? 'mid' })) { await say(chatId, 'у этого человека нет заполненной анкеты'); return true; }
    const tier = o.tier ?? benchTier({ bw: o.bw!, weight: o.weight!, reps: o.reps!, female: o.female });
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
    await say(chatId, `цены «Системы жима»: новичок ${rub(p.low)} ₽, средний ${rub(p.mid)} ₽, сильный ${rub(p.high)} ₽`);
    return true;
  }
  return false;
}

/** Строки для /stats. */
export async function planStats(): Promise<string> {
  const [started, done, pending, wait, paid, sent, sum, paymentConfig, failedDeliveries, completedWithoutLink, recentPayments, giftSent, tribute, tributeWait] = await Promise.all([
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
  ]);
  const completion = started ? (100 * done / started).toLocaleString('ru-RU', { maximumFractionDigits: 1 }) + '%' : '—';
  return [
    '📋 Персональная программа жима',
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
    'Подтверждённые оплаты: ' + (paid + sent) + ' на ' + rub(sum._sum.priceRub) + ' ₽. Из них бот отправил PDF по ' + sent + ' заказам.',
    'За последние 7 дней: ' + recentPayments._count._all + ' подтверждённых оплат на ' + rub(recentPayments._sum.priceRub) + ' ₽.',
    'Выдано PDF без оплаты: ' + giftSent,
    'ЮKassa: ' + (paymentConfig ? 'ключи заданы' : 'ключи отсутствуют (/kassa shopId ключ)'),
    tributeStatus(tribute),
    'Сообщили об оплате Tribute, ждут проверки: ' + tributeWait,
  ].join('\n');
}

/* ------------------------------ час ------------------------------ */

/* ------------------------------ дожим ------------------------------ */

/**
 * Дожим после бесплатного файла (Рома 13.11.2026: «чтобы ещё сообщения потом отправлялись, дожимали»).
 * Каждое письмо сначала даёт пользу, потом одна кнопка. Без выдуманных скидок и «осталось 2 места».
 *   1 — через 2 дня: совет под его уровень + предложение;
 *   2 — через 4 дня: картинка его первой недели, веса уже из его жима;
 *   3 — через 7 дней: частые вопросы и «больше не пишу про программу».
 * Запросил ссылку в чате — одно напоминание на первом часовом тике после часа ожидания.
 * Купившим, отписавшимся и заблокировавшим — ничего. Днём (11–20 по Москве) и не в субботу.
 */
const NUDGE_DAYS = [2, 4, 7];
const TIP: Record<BenchTier, string> = {
  low: 'прибавляй 2,5 кг, только когда все подходы сделаны чисто. не дожал — остаёшься на том же весе, это нормально, так сила и растёт',
  mid: 'если жим стоит месяц, не добавляй вес. сделай неделю полегче, а потом поменяй повторы: были пятёрки, сделай тройки',
  high: 'на твоём уровне сила растёт волнами: 3 недели набираешь объём, неделю разгружаешься, и только потом тяжёлые одиночки',
};
const startBtn = { inline_keyboard: [[{ text: 'Собрать мою систему', callback_data: 'p:start' }]] };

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
    const reminder = 'Если с оплатой что-то не вышло или есть вопрос про программу, напиши сюда, отвечу сам 🤝';
    const confirmation = o.paymentId ? '' : '\nЕсли уже оплатил, нажми «Я оплатил в Tribute».';
    const result = await say(o.tgId, reminder + confirmation, checkoutButtons(o, o.payUrl)).catch(() => null);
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
  // 2) дожим после бесплатного файла
  const leads = await prisma.bazaLead.findMany({
    where: { levelFileAt: { not: null }, planNudge: { lt: NUDGE_DAYS.length }, blockedAt: null, stoppedAt: null },
    take: 200,
  });
  const reviews = leads.length ? reviewText((await planProof()).reviews) : '';
  for (const l of leads) {
    const due = new Date(l.levelFileAt!.getTime() + NUDGE_DAYS[l.planNudge]! * 86400_000);
    if (due > now) continue;
    // не чаще раза в сутки, даже если человек пришёл давно и пропустил письма
    if (l.planOfferAt && now.getTime() - l.planOfferAt.getTime() < 20 * 3600_000) continue;
    const busy = await prisma.bazaPlan.count({ where: { tgId: l.tgId, status: { in: ['paid', 'sent', 'pending', 'wait'] } } });
    await prisma.bazaLead.update({ where: { id: l.id }, data: { planNudge: busy ? NUDGE_DAYS.length : l.planNudge + 1, planOfferAt: now } });
    if (busy) continue;
    const tier = (l.benchTier ?? 'mid') as BenchTier;
    const price = rub((await prices())[tier]);
    const [bw, weight, reps] = (l.benchInput ?? '').split(':').map(Number);
    const female = (l.benchInput ?? '').endsWith(':f');
    try {
      if (l.planNudge === 0) {
        let goalText = '';
        if (bw && weight) {
          const m = oneRepMax(weight, reps || 1);
          const wN = planLength(tier, null);
          const [gLo, gHi] = cycleGain(benchPercentile(bw, m, female), wN);
          const up25 = (x: number) => Math.ceil(x / 2.5 - 1e-9) * 2.5;
          const r25 = (x: number) => Math.max(20, Math.floor(x / 2.5 + 1e-9) * 2.5);
          const lo = Math.max(up25(m + 2.5), r25(m * (1 + gLo)));
          const hi = Math.max(lo, r25(m * (1 + gHi)));
          goalText = `\n\nпо твоим цифрам реально выйти на ${kg(lo)}–${kg(hi)} кг за ${wN} недель, если веса идут по плану, а не на глаз.`;
        }
        await say(l.tgId, `как тебе файл? 🙂\n\nодин совет под твой уровень: ${TIP[tier]}${goalText}${reviews}\n\nВ «Системе жима» посчитаю рабочие веса под твой график и слабую точку. Первые 3 страницы бесплатно. Полный PDF за ${price} ₽.`, startBtn);
      } else if (l.planNudge === 1 && bw && weight) {
        const inp: BenchPlanInput = { bw, weight, reps: Math.min(10, reps || 1), days: 3, weak: 'unknown', pain: 'none', exp: 'y1_3', weeks: null, tier, female,
          percentile: benchPercentile(bw, oneRepMax(weight, reps || 1), female) };
        const plan = buildBenchPlan(inp);
        const pics = await renderPlanPreviews(plan, l.firstName ?? '');
        await sendPhotos(l.tgId, [pics[2]!], `вот так выглядела бы твоя первая неделя 👀\nвеса уже посчитаны из твоего жима ${kg(weight)}${(reps ?? 1) > 1 ? `×${reps}` : ''}, ориентир к концу цикла: ${kg(plan.goal[0])}–${kg(plan.goal[1])} кг.\n\nответь на 5 вопросов в чате — бесплатно покажу 3 страницы программы, оплата ${price} ₽ только если зайдёт`, startBtn);
      } else if (l.planNudge === 1) {
        await say(l.tgId, `короче, в программе под тебя каждая неделя расписана с весами в кг, а в конце день проверки с тремя попытками 📘\nчтобы посчитать, нужен твой вес и жим, это минута. ${price} ₽`, startBtn);
      } else {
        await say(l.tgId, `последнее про программу, больше не буду 🙂\n\nчасто спрашивают:\n▪️ чем лучше бесплатной из интернета? там веса не твои. здесь каждый подход посчитан от твоего максимума, а нагрузка идёт по неделям\n▪️ а если что-то болит? в анкете есть вопрос про плечо, локоть и кисть, программа подстроится\n▪️ а если вопросы по ходу? пиши сюда, отвечаю сам\n▪️ а если потом захочу в личное ведение? цену программы засчитаю в первый месяц\n\nесли решишь, кнопка ниже. ${price} ₽`, {
          inline_keyboard: [
            [{ text: '👀 Показать мою программу', callback_data: 'p:start' }],
            [{ text: '📖 «РОСТ» · тренировки на всё тело', callback_data: 'b:openbook' }],
            [{ text: '🤝 Ведение · тренировки под моим контролем', callback_data: 'b:coach' }],
          ],
        });
      }
      sent++;
    } catch { /* заблокировал бота или не собралась картинка — следующее письмо по расписанию */ }
  }
  return sent;
}

/** Из runBazaChain раз в час: проверить висящие платежи, дособрать файлы, предложить программу. */
export async function runPlanJobs(now = new Date()): Promise<{ offers: number; delivered: number }> {
  let delivered = 0;
  const pending = await prisma.bazaPlan.findMany({ where: { status: 'pending', paymentId: { not: null }, updatedAt: { gte: new Date(now.getTime() - 3 * 86400_000) } }, take: 100 });
  for (const o of pending) if (o.paymentId) await checkPlanPayment(o.paymentId).catch(() => undefined);
  if (restTime(now)) return { offers: 0, delivered: 0 }; // суббота: ни выдачи, ни предложений
  const paid = await prisma.bazaPlan.findMany({ where: { status: 'paid', tries: { lt: 5 } }, take: 20 });
  for (const o of paid) if (await deliver(o.id)) delivered++;

  // предложение через 2 дня после бесплатного файла по уровню; днём и не в субботу
  let offers = 0;
  const hour = new Date(now.getTime() + 3 * 3600_000).getUTCHours();
  if (hour >= 11 && hour < 20) {
    // кто писал в субботу: ответы есть — сразу цена и оплата, нет — кнопка анкеты
    const later = await prisma.bazaPlan.findMany({ where: { step: 'later', status: { in: ['draft', 'pending'] } }, take: 100 });
    for (const o of later) {
      const reset = await prisma.bazaPlan.update({ where: { id: o.id }, data: { step: 'done' } });
      if (planInput({ ...reset, tier: reset.tier ?? 'mid' })) {
        await say(o.tgId, 'обещал в воскресенье 🙂 вот твоя программа');
        if (await finish(o.tgId, reset).catch(() => null)) offers++;
      } else {
        await prisma.bazaPlan.update({ where: { id: o.id }, data: { step: 'bench' } });
        const r = await say(o.tgId, 'обещал в воскресенье 🙂 собираем твою систему жима?', { inline_keyboard: [[planButton()]] }).catch(() => ({ ok: false }));
        if (r.ok) offers++;
      }
    }
    offers += await runNudges(now);
  }
  return { offers, delivered };
}

/** Кнопка под бесплатным файлом. */
export const planButton = () => ({ text: 'Программа под мои цифры', callback_data: 'p:start' });
