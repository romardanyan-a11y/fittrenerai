import { prisma } from '@fit/db';
import { buildBenchPlan, planSummary, type BenchPlanInput, type BenchTier } from '@fit/domain';
import { TG_API, TG_TIMEOUT_MS } from './telegram-bot.js';
import { benchTier, parseBench } from './baza-level.js';
import { renderPlanPdf } from './baza-plan-pdf.js';
import { PLAN_WIDGET_HTML, parseWidgetData, type WidgetAnswers } from './baza-widget.js';
import { bazaCall as call, bazaSay as say, bazaTellRoma as tellRoma, bazaToken, bazaOwner, BAZA_WIDGET_TIMEOUT_MS, restTime } from './baza-bot.js';

/**
 * Персональная «Система жима» в @roma_baza_bot (12.11.2026, решения Ромы):
 *   человек узнал уровень → получил бесплатный файл → через 2 дня (или сразу кнопкой) анкета
 *   → цена лесенкой по уровню жима 690 / 990 / 1 490 ₽ → оплата ЮKassa ссылкой → PDF под него.
 * Анкета — HTML-виджетом в чате (baza-widget.ts); старый Telegram или ошибка виджета — те же
 * вопросы кнопками. Оплата подтверждается тремя путями: вебхук ЮKassa (billing.ts отдаёт сюда
 * платежи с metadata.kind = baza_plan), кнопка «Проверить оплату», час в /cron/tick.
 *
 * Ключи ЮKassa: YOOKASSA_SHOP_ID / YOOKASSA_SECRET_KEY в .env, иначе команда Ромы в чате с ботом
 * «/kassa <shopId> <секретный ключ>» (сообщение с ключом бот удаляет). Без ключей кнопка оплаты
 * превращается в «Хочу эту программу»: Роме приходит заявка, выдать файл — «/give <id>».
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

type Markup = { inline_keyboard: Array<Array<Record<string, string>>> };
type PlanRow = Awaited<ReturnType<typeof prisma.bazaPlan.findFirstOrThrow>>;

async function prices(): Promise<Record<BenchTier, number>> {
  const s = await prisma.bazaSetting.findUnique({ where: { key: 'plan_prices' } }).catch(() => null);
  const n = (s?.value ?? '').split(/\s+/).map(Number);
  return n.length === 3 && n.every((x) => x >= 100 && x <= 100000) ? { low: n[0]!, mid: n[1]!, high: n[2]! } : PLAN_PRICE;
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
    headers: { Authorization: auth(k), 'Idempotence-Key': `${order.id}:${order.priceRub}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      amount: { value: order.priceRub.toFixed(2), currency: 'RUB' },
      capture: true,
      confirmation: { type: 'redirect', return_url: `https://t.me/${await botUser()}` },
      description: `Система жима: персональная программа (${TIER_NAME[order.tier as BenchTier] ?? ''})`.slice(0, 128),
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
    await prisma.bazaPlan.updateMany({ where: { id: order.id, status: 'pending' }, data: { status: 'draft', step: 'done', paymentId: null, payUrl: null } });
    return false;
  }
  if (p.status !== 'succeeded') return false;
  if (order.priceRub && p.amount != null && p.amount + 0.001 < order.priceRub) return false;
  const moved = await prisma.bazaPlan.updateMany({ where: { id: order.id, status: { in: ['pending', 'draft'] } }, data: { status: 'paid', paidAt: new Date() } });
  if (moved.count) {
    await tellRoma(`💳 оплата «Система жима»: ${order.firstName ?? 'без имени'} (id ${order.tgId}) · ${rub(order.priceRub)} ₽ · ${TIER_NAME[order.tier as BenchTier] ?? ''}`);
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
    if (!inp) { await tellRoma(`⚠️ «Система жима»: оплачено, но анкета неполная (заказ ${o.id}, id ${o.tgId}). Напиши человеку.`); return false; }
    const plan = buildBenchPlan(inp);
    try {
      const pdf = await renderPlanPdf(plan, o.firstName ?? '');
      const first = plan.weeks[0]!.days[0]!.items[0]!;
      await sendPdf(o.tgId, pdf, `Система жима — ${(o.firstName ?? 'для тебя').replace(/[\\/:*?"<>|]/g, '').slice(0, 30)}.pdf`,
        `держи свою систему жима 📘\n${planSummary(plan)}\nпервая тренировка: ${first.name.toLowerCase()} ${first.sets}×${first.reps} с ${kg(first.kg ?? 0)} кг\n\nвопросы по программе пиши сюда, отвечу сам 🤝`);
      await prisma.bazaPlan.update({ where: { id: o.id }, data: { status: 'sent', sentAt: new Date() } });
      if (o.widgetMsg) {
        await call('editMessageWidgetData', { chat_id: o.tgId, message_id: o.widgetMsg, chat_data: JSON.stringify({ paid: 1 }) }).catch(() => undefined);
      }
      return true;
    } catch (e) {
      const tries = o.tries + 1;
      await prisma.bazaPlan.update({ where: { id: o.id }, data: { tries } });
      if (tries === 1) await say(o.tgId, 'оплата прошла ✅ собираю файл, пришлю в течение часа');
      if (tries === 1 || tries === 5) await tellRoma(`⚠️ «Система жима» не собралась (попытка ${tries}): ${String(e).slice(0, 300)}\nзаказ ${o.id}, id ${o.tgId}`);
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

const QUESTIONS: Record<string, () => [string, Markup?]> = {
  bench: () => ['напиши вес тела и жим, например:\nвес 80 жим 100 на 5\n\nжим — лучший подход за последние 2 недели'],
  days: () => ['сколько раз в неделю можешь жать?', { inline_keyboard: [[2, 3, 4].map((d) => ({ text: String(d), callback_data: `p:days:${d}` }))] }],
  exp: () => ['сколько занимаешься?', { inline_keyboard: row('exp', EXP_BTN) }],
  weak: () => ['где штанга встаёт на тяжёлом подходе?', { inline_keyboard: row('weak', WEAK_BTN, 2) }],
  pain: () => ['что-нибудь болит при жиме?', { inline_keyboard: row('pain', PAIN_BTN, 4) }],
  date: () => ['есть дата, к которой нужен максимум? соревнования, спор, отпуск', { inline_keyboard: row('date', DATE_BTN, 3) }],
};
const NEXT: Record<string, string> = { bench: 'days', days: 'exp', exp: 'weak', weak: 'pain', pain: 'date', date: 'done' };

async function draftFor(tgId: string, firstName: string | null): Promise<PlanRow> {
  const fresh = await prisma.bazaPlan.findFirst({
    where: { tgId, status: { in: ['draft', 'pending', 'wait'] }, createdAt: { gte: new Date(Date.now() - 14 * 86400_000) } },
    orderBy: { createdAt: 'desc' },
  });
  if (fresh) return fresh;
  const lead = await prisma.bazaLead.findUnique({ where: { tgId } });
  const [bw, weight, reps] = (lead?.benchInput ?? '').split(':').map(Number);
  const pre = bw && weight ? { bw, weight, reps: Math.min(12, reps || 1) } : {};
  return prisma.bazaPlan.create({ data: { tgId, firstName, step: 'bench', ...pre } });
}

/** Старт анкеты: виджет, а если Telegram его не принял — вопросы кнопками. */
export async function startPlan(chatId: number, from: { id: number; first_name?: string }) {
  const o = await draftFor(String(from.id), from.first_name ?? null);
  if (sabbath()) {
    await prisma.bazaPlan.update({ where: { id: o.id }, data: { step: 'later' } });
    await say(chatId, 'с вечера пятницы до конца субботы я не продаю, у меня день отдыха 🙏\nв воскресенье пришлю тебе анкету сам');
    return;
  }
  if (o.status === 'pending' && o.payUrl) { await showOffer(chatId, o); return; }
  await say(chatId, 'соберу тебе программу на жим под твои цифры 📘\nкаждый вес посчитан из твоего жима, дней в неделю и слабой точки. ответь на 7 вопросов, это минута');
  const w = await call('sendWidget', {
    chat_id: chatId, html: PLAN_WIDGET_HTML, width: 360, height: 0, allow_queries: true,
    caption: 'выбери ответы и нажми «Рассчитать»',
    chat_data: JSON.stringify({ ...(o.bw ? { bw: o.bw } : {}), ...(o.weight ? { wt: o.weight } : {}), ...(o.reps ? { r: o.reps } : {}) }),
    reply_markup: { inline_keyboard: [[{ text: 'не открывается? ответить кнопками', callback_data: 'p:buttons' }]] },
  }, BAZA_WIDGET_TIMEOUT_MS).catch((e: unknown) => ({ ok: false, description: String(e) })) as { ok?: boolean; result?: { message_id?: number } };
  if (w.ok && w.result?.message_id) {
    await prisma.bazaPlan.update({ where: { id: o.id }, data: { widgetMsg: w.result.message_id } });
    return;
  }
  await askButtons(chatId, o);
}

async function askButtons(chatId: number | string, o: PlanRow) {
  let step = o.step && QUESTIONS[o.step] ? o.step : 'bench';
  if (step === 'bench' && o.bw && o.weight && o.reps) {
    await prisma.bazaPlan.update({ where: { id: o.id }, data: { step: 'bench' } });
    await say(chatId, `у меня записано: вес ${kg(o.bw)}, жим ${kg(o.weight)} на ${o.reps}. всё так?`, { inline_keyboard: [[{ text: 'да', callback_data: 'p:bench:ok' }, { text: 'изменить', callback_data: 'p:bench:edit' }]] });
    return;
  }
  if (o.step === 'done') step = 'done';
  if (step === 'done') { await finish(chatId, o); return; }
  await prisma.bazaPlan.update({ where: { id: o.id }, data: { step } });
  await say(chatId, ...QUESTIONS[step]!());
}

/** Анкета кнопками: ответ на вопрос. */
export async function onPlanCallback(q: { id: string; from: { id: number; first_name?: string }; data?: string; message?: { message_id: number; chat: { id: number } } }) {
  const chatId = q.message?.chat.id ?? q.from.id;
  const [, kind, value = ''] = (q.data ?? '').split(':');
  const answer = (text?: string) => call('answerCallbackQuery', { callback_query_id: q.id, ...(text ? { text } : {}) }).catch(() => undefined);
  const drop = () => q.message && kind !== 'buttons' && call('editMessageReplyMarkup', { chat_id: chatId, message_id: q.message.message_id, reply_markup: { inline_keyboard: [] } }).catch(() => undefined);
  if (kind === 'start') { void answer(); await startPlan(chatId, q.from); return; }
  const o = await draftFor(String(q.from.id), q.from.first_name ?? null);
  if (kind === 'buttons') { void answer(); await askButtons(chatId, o); return; }
  if (kind === 'check') {
    void answer();
    const paid = o.paymentId ? await checkPlanPayment(o.paymentId) : false;
    const sent = await prisma.bazaPlan.findFirst({ where: { tgId: String(q.from.id), status: { in: ['paid', 'sent'] } }, orderBy: { updatedAt: 'desc' } });
    if (!paid && !sent) await say(chatId, 'оплату пока не вижу. если только что оплатил, подожди минуту и нажми ещё раз', { inline_keyboard: [[{ text: 'Проверить оплату', callback_data: 'p:check' }]] });
    return;
  }
  if (kind === 'want') {
    void answer(); void drop();
    if (o.payUrl) { await showOffer(chatId, o); return; }
    const waiting = await prisma.bazaPlan.updateMany({
      where: { id: o.id, status: { in: ['draft', 'wait'] } }, data: { status: 'wait' },
    });
    if (!waiting.count) { await finish(chatId, o); return; }
    await say(chatId, 'Записал твою заявку 🤝 Если оплата сейчас недоступна, можешь вернуться к программе через /plan.');
    await tellRoma(`📘 хочет «Систему жима»: ${o.firstName ?? 'без имени'} (id ${o.tgId}) · ${TIER_NAME[o.tier as BenchTier] ?? ''} · ${rub(o.priceRub)} ₽\nвыдать без оплаты: /give ${o.tgId}`);
    return;
  }
  if (kind === 'free' && bazaOwner(q.from.id)) {
    await answer('собираю'); void drop();
    await prisma.bazaPlan.update({ where: { id: o.id }, data: { status: 'paid', paidAt: new Date(), gift: true } });
    await deliver(o.id);
    return;
  }
  const data: Record<string, unknown> = {};
  if (kind === 'bench') {
    void answer(); void drop();
    if (value === 'edit') { await prisma.bazaPlan.update({ where: { id: o.id }, data: { bw: null, weight: null, reps: null, step: 'bench' } }); await say(chatId, ...QUESTIONS.bench!()); return; }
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
  else await say(chatId, ...QUESTIONS[next.step!]!());
}

/** Текст во время анкеты: ждём «вес и жим». true — сообщение наше. */
export async function onPlanText(chatId: number, tgId: string, text: string): Promise<boolean> {
  const o = await prisma.bazaPlan.findFirst({ where: { tgId, status: 'draft', step: 'bench', updatedAt: { gte: new Date(Date.now() - 86400_000) } }, orderBy: { updatedAt: 'desc' } });
  if (!o) return false;
  const b = parseBench(text);
  if (!b) { await say(chatId, 'не понял цифры 🙈 напиши так: вес 80 жим 100 на 5'); return true; }
  const next = await prisma.bazaPlan.update({ where: { id: o.id }, data: { bw: b.bw, weight: b.weight, reps: Math.min(12, b.reps), step: 'days' } });
  await say(chatId, ...QUESTIONS[next.step!]!());
  return true;
}

/** Все ответы есть: уровень, цена, ссылка на оплату. */
async function finish(chatId: number | string, o: PlanRow): Promise<{ tier: BenchTier; price: number; weeks: number; paymentLinkSent: boolean } | null> {
  if (!o.bw || !o.weight || !o.reps) { await askButtons(chatId, { ...o, step: 'bench' }); return null; }
  if (sabbath()) {
    await prisma.bazaPlan.update({ where: { id: o.id }, data: { step: 'later' } });
    await say(chatId, SABBATH_TEXT);
    return null;
  }
  const tier = benchTier({ bw: o.bw, weight: o.weight, reps: o.reps });
  const price = (await prices())[tier];
  let order = await prisma.bazaPlan.update({ where: { id: o.id }, data: { tier, priceRub: price, step: 'done' } });
  const inp = planInput(order);
  if (!inp) { await askButtons(chatId, order); return null; }
  // ответы поменялись после ссылки (уровень и цена другие) — старую ссылку не показываем
  if (order.paymentId && o.priceRub !== price) {
    order = await prisma.bazaPlan.update({ where: { id: order.id }, data: { paymentId: null, payUrl: null, status: 'draft' } });
  }
  if (!order.paymentId || !order.payUrl) {
    const pay = await createPayment(order).catch(async (e: unknown) => { await tellRoma(`⚠️ ЮKassa не создала платёж по «Системе жима» (Telegram ID ${order.tgId}): ${String(e).slice(0, 240)}`); return null; });
    if (pay) order = await prisma.bazaPlan.update({ where: { id: order.id }, data: { paymentId: pay.id, payUrl: pay.url, status: 'pending' } });
  }
  const sent = await showOffer(chatId, order);
  return { tier, price, weeks: buildBenchPlan(inp).weeks.length, paymentLinkSent: Boolean(order.payUrl && sent) };
}

async function showOffer(chatId: number | string, o: PlanRow) {
  const inp = planInput(o);
  if (!inp) return;
  const plan = buildBenchPlan(inp);
  const first = plan.weeks[0]!.days[0]!.items[0]!;
  const text = `твоя система жима готова к сборке 📘\n\nуровень: ${TIER_NAME[inp.tier]}\nпрограмма: ${planSummary(plan)}\nпервая тренировка: ${first.sets}×${first.reps} с ${kg(first.kg ?? 0)} кг\nориентир к проверке: ${kg(plan.goal[0])}–${kg(plan.goal[1])} кг\n\nвнутри: каждая неделя с весами, вариация под твою слабую точку${inp.pain !== 'none' ? ', поправки под боль' : ''}, день проверки с тремя попытками, техника и восстановление\n\n${rub(o.priceRub)} ₽. ${o.payUrl ? 'После подтверждения оплаты PDF придёт в этот чат.' : 'Ссылка на оплату сейчас недоступна. Можешь оставить заявку.'}`;
  const rows: Markup['inline_keyboard'] = o.payUrl
    ? [[{ text: `Оплатить ${rub(o.priceRub)} ₽`, url: o.payUrl }], [{ text: 'Проверить оплату', callback_data: 'p:check' }]]
    : [[{ text: 'Хочу эту программу', callback_data: 'p:want' }]];
  rows.push([{ text: 'изменить ответы', callback_data: 'p:buttons' }]);
  if (bazaOwner(o.tgId)) rows.push([{ text: 'тест: собрать без оплаты', callback_data: 'p:free' }]);
  const result = await say(chatId, text, { inline_keyboard: rows });
  if (o.paymentId) watch(o.paymentId);
  return result.ok;
}

/** Ответ виджета: все ответы одной строкой. Отвечаем за 15 с, ссылку на оплату — сообщением. */
export async function onWidgetQuery(q: { id: string; from: { id: number; first_name?: string }; data?: string; chat?: { id: number }; message_id?: number }) {
  const reply = (obj: Record<string, unknown>) => call('answerWidgetQuery', { widget_query_id: q.id, data: JSON.stringify(obj) }).catch(() => undefined);
  const a: WidgetAnswers | null = parseWidgetData(q.data ?? '');
  if (!a) { await reply({ e: 'проверь цифры и нажми ещё раз' }); return; }
  const o = await draftFor(String(q.from.id), q.from.first_name ?? null);
  const rest = sabbath();
  const updated = await prisma.bazaPlan.update({ where: { id: o.id }, data: {
    bw: a.bw, weight: a.weight, reps: a.reps, days: a.days, exp: a.exp, weak: a.weak, pain: a.pain, weeks: a.weeks,
    step: rest ? 'later' : 'done', ...(q.message_id ? { widgetMsg: q.message_id } : {}),
  } });
  if (rest) {
    await reply({ e: 'в субботу не продаю 🙏 ответы сохранил, напишу в воскресенье' });
    return;
  }
  // ответ виджету — сразу (уровень и цена известны без ЮKassa), ссылка — следующим сообщением
  const tier = benchTier({ bw: a.bw, weight: a.weight, reps: a.reps });
  const price = (await prices())[tier];
  const inp = planInput({ ...updated, tier });
  await reply({ l: TIER_NAME[tier], w: inp ? buildBenchPlan(inp).weeks.length : 8, p: price });
  await finish(q.chat?.id ?? q.from.id, updated);
}

/* ------------------------------ Рома ------------------------------ */

/** Команды владельца про программу. true — команда наша. */
export async function onPlanOwner(chatId: number, text: string, messageId?: number): Promise<boolean> {
  const k = /^\/kassa(?:@\w+)?\s+(\S+)\s+(\S+)/.exec(text);
  if (k?.[1] && k[2]) {
    if (messageId) await call('deleteMessage', { chat_id: chatId, message_id: messageId }).catch(() => undefined);
    const res = await fetch('https://api.yookassa.ru/v3/me', { headers: { Authorization: auth({ shopId: k[1], secret: k[2] }) }, signal: AbortSignal.timeout(12_000) }).catch(() => null);
    if (!res?.ok) { await say(chatId, `ЮKassa не приняла ключи (${res?.status ?? 'нет ответа'}). shopId — число из личного кабинета, ключ — «секретный ключ» из раздела «Интеграция»`); return true; }
    await prisma.bazaSetting.upsert({ where: { key: 'yk_shop_id' }, create: { key: 'yk_shop_id', value: k[1] }, update: { value: k[1] } });
    await prisma.bazaSetting.upsert({ where: { key: 'yk_secret' }, create: { key: 'yk_secret', value: k[2] }, update: { value: k[2] } });
    await say(chatId, 'ЮKassa подключена ✅ сообщение с ключом удалил\nв кабинете ЮKassa поставь адрес уведомлений: https://setlyfit.ru/api/billing/webhooks/yookassa, событие payment.succeeded');
    const waiting = await prisma.bazaPlan.count({ where: { status: 'wait' } });
    if (waiting) await say(chatId, `ждут оплату: ${waiting}. разослать им ссылку — /plan_notify`);
    return true;
  }
  if (/^\/plan_notify/.test(text)) {
    const list = await prisma.bazaPlan.findMany({ where: { status: 'wait' }, take: 200 });
    let n = 0;
    for (const o of list) {
      const r = await finish(o.tgId, o).catch(() => null);
      if (r?.paymentLinkSent) n++;
    }
    await say(chatId, `отправил ссылку на оплату: ${n} из ${list.length}`);
    return true;
  }
  const g = /^\/give(?:@\w+)?\s+(\d+)/.exec(text);
  if (g?.[1]) {
    const o = await prisma.bazaPlan.findFirst({ where: { tgId: g[1], status: { in: ['draft', 'pending', 'wait', 'paid'] } }, orderBy: { updatedAt: 'desc' } });
    if (!o || !planInput({ ...o, tier: o.tier ?? 'mid' })) { await say(chatId, 'у этого человека нет заполненной анкеты'); return true; }
    const tier = o.tier ?? benchTier({ bw: o.bw!, weight: o.weight!, reps: o.reps! });
    await prisma.bazaPlan.update({ where: { id: o.id }, data: { tier, status: 'paid', paidAt: new Date(), gift: true } });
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
  const [started, done, pending, wait, paid, sent, sum, paymentConfig, failedDeliveries, completedWithoutLink, recentPayments, giftSent] = await Promise.all([
    prisma.bazaPlan.count(),
    prisma.bazaPlan.count({ where: { step: 'done' } }),
    prisma.bazaPlan.count({ where: { status: 'pending', AND: [{ payUrl: { not: null } }, { payUrl: { not: '' } }] } }),
    prisma.bazaPlan.count({ where: { status: 'wait' } }),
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
    ...(wait && paymentConfig ? ['Чтобы попробовать отправить ссылки этим людям, используй /plan_notify.'] : []),
    'Ссылка на оплату создана, оплата пока не подтверждена: ' + pending,
    'За всё время: открыли анкету ' + started + ', заполнили ' + done + ' (' + completion + ' от открытых анкет).',
    'Подтверждённые оплаты: ' + (paid + sent) + ' на ' + rub(sum._sum.priceRub) + ' ₽. Из них бот отправил PDF по ' + sent + ' заказам.',
    'За последние 7 дней: ' + recentPayments._count._all + ' подтверждённых оплат на ' + rub(recentPayments._sum.priceRub) + ' ₽.',
    'Выдано PDF без оплаты: ' + giftSent,
    'ЮKassa: ' + (paymentConfig ? 'ключи заданы' : '⚠️ ключи отсутствуют, бот не может создать ссылку на оплату'),
  ].join('\n');
}

/* ------------------------------ час ------------------------------ */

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
    const leads = await prisma.bazaLead.findMany({
      where: { levelFileAt: { lte: new Date(now.getTime() - 2 * 86400_000) }, planOfferAt: null, blockedAt: null, stoppedAt: null },
      take: 100,
    });
    for (const l of leads) {
      const bought = await prisma.bazaPlan.count({ where: { tgId: l.tgId, OR: [{ status: { in: ['paid', 'sent', 'pending', 'wait'] } }, { step: 'done' }] } });
      if (bought) {
        await prisma.bazaLead.update({ where: { id: l.id }, data: { planOfferAt: now } });
        continue;
      }
      const tier = (l.benchTier ?? 'mid') as BenchTier;
      const price = (await prices())[tier];
      const r = await say(l.tgId, `успел посмотреть программу? 👊\n\nесли хочешь узнать, с каких весов начать именно тебе, ответь на несколько вопросов. покажу первую тренировку до оплаты.\n\nвся «Система жима» с рабочими весами на каждую неделю для твоего уровня стоит ${rub(price)} ₽.`, { inline_keyboard: [[planButton()]] }).catch(() => ({ ok: false, error_code: undefined }));
      if (r.ok || r.error_code === 403) {
        await prisma.bazaLead.update({ where: { id: l.id }, data: {
          planOfferAt: now, ...(r.error_code === 403 ? { blockedAt: now } : {}),
        } });
      }
      if (r.ok) offers++;
    }
  }
  return { offers, delivered };
}

/** Кнопка под бесплатным файлом. */
export const planButton = () => ({ text: 'Посмотреть мою первую тренировку', callback_data: 'p:start' });
