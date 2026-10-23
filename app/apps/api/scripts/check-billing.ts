/**
 * Тарифы Setly (решение владельца 07.10.2026) — на живой базе, в режиме «онлайн-оплата
 * подключена» (ключи ЮKassa ненастоящие, к ЮKassa не ходим; Telegram перехвачен).
 *
 * Проверяем: новому тренеру — 14 дней Pro 25; тренеру — тренерские тарифы, занимающемуся
 * сам — Setly Pro; тариф меньше числа клиентов не оформить; на бесплатном (до 3) четвёртый
 * клиент по ссылке не встаёт, тренеру — сообщение; приглашение тренера — месяц Pro обоим;
 * ИИ-тренер клиенту — только на платном тарифе тренера; автопродление сохранённой картой (днём,
 * две попытки, напоминание о годовом за 3 дня), сверка платежа после возврата с ЮKassa.
 *
 *   DATABASE_URL=postgresql://... pnpm --filter @fit/api exec tsx scripts/check-billing.ts
 *
 * ⚠️ Скрипт создаёт и удаляет свои записи — не запускайте на боевой базе.
 */
import { prisma } from '@fit/db';

type Json = Record<string, unknown>;
const stamp = Date.now() % 1_000_000;
const yk = new Map<string, Json & { status: string }>();
const charges: Json[] = [];
/** магазин без автоплатежей: ЮKassa отказывает в сохранении способа оплаты */
let ykNoRecurring = false;
const tg: Array<{ method: string; body: Json }> = [];
const realFetch = globalThis.fetch;
globalThis.fetch = (async (url: Parameters<typeof realFetch>[0], init?: RequestInit) => {
  const u = String(url);
  if (u.startsWith('https://api.telegram.org/')) {
    tg.push({ method: u.split('/').pop()!, body: typeof init?.body === 'string' ? (JSON.parse(init.body) as Json) : {} });
    return new Response(JSON.stringify({ ok: true, result: { message_id: 1 } }), { headers: { 'content-type': 'application/json' } });
  }
  // ЮKassa — своя, в памяти: создать платёж и отдать его по id (как настоящая)
  if (u === 'https://api.yookassa.ru/v3/payments' && init?.method === 'POST') {
    const body = JSON.parse(String(init.body)) as Json;
    const id = `chk_${stamp}_${yk.size + 1}`;
    // автоплатёж сохранённой картой — сразу итог: карта «pm_decline» не проходит
    if (body.payment_method_id) {
      const status = body.payment_method_id === 'pm_decline' ? 'canceled' : 'succeeded';
      yk.set(id, { id, status, amount: body.amount, metadata: body.metadata, payment_method: { id: body.payment_method_id, saved: true } });
      charges.push(body);
      return new Response(JSON.stringify({ id, status }), { headers: { 'content-type': 'application/json' } });
    }
    if (ykNoRecurring && body.save_payment_method) return new Response(JSON.stringify({ type: 'error', code: 'forbidden' }), { status: 403 });
    yk.set(id, { id, status: 'pending', amount: body.amount, metadata: body.metadata, payment_method: { id: `pm_${id}`, saved: Boolean(body.save_payment_method) } });
    return new Response(JSON.stringify({ id, confirmation: { confirmation_url: `https://yoomoney.ru/checkout/payments/v2/contract?orderId=${id}` } }), { headers: { 'content-type': 'application/json' } });
  }
  if (u.startsWith('https://api.yookassa.ru/v3/payments/')) {
    const p = yk.get(decodeURIComponent(u.split('/').pop()!));
    return p ? new Response(JSON.stringify(p), { headers: { 'content-type': 'application/json' } }) : new Response('{}', { status: 404 });
  }
  if (u.startsWith('https://api.yookassa.ru/')) throw new Error('к настоящей ЮKassa в проверке не ходим');
  return realFetch(url, init);
}) as typeof fetch;

process.env.NODE_ENV = 'development';
const PORT = 8792;
process.env.PORT = String(PORT);
process.env.TELEGRAM_BOT_TOKEN = 'local-fake-token';
// режим «оплата подключена» — ключи ненастоящие
process.env.YOOKASSA_SHOP_ID = 'check-shop';
process.env.YOOKASSA_SECRET_KEY = 'check-secret';
delete process.env.MEDIA_CHAT_ID;
delete process.env.ANTHROPIC_API_KEY;

const { issueToken } = await import('../src/auth.js');
const { startTrialIfNew } = await import('../src/entitlements.js');
const { attachClientByInvite, makeInviteCode } = await import('../src/telegram-bot.js');
const { makeReferralCode, attachCoachByReferral } = await import('../src/referral.js');
await import('../src/server.js');
await new Promise((r) => setTimeout(r, 1500));
const base = `http://127.0.0.1:${PORT}`;

let failed = 0;
const expect = (label: string, actual: unknown, want: unknown) => {
  const okk = JSON.stringify(actual) === JSON.stringify(want);
  if (!okk) failed += 1;
  console.log(`  ${okk ? '✓' : '✗'} ${label}: ${JSON.stringify(actual)}${okk ? '' : ` (ожидали ${JSON.stringify(want)})`}`);
};
const call = async <T>(token: string, method: string, path: string, body?: unknown) => {
  const r = await fetch(base + path, { method, headers: { authorization: `Bearer ${token}`, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return (await r.json()) as { data: T; error?: { code: string } };
};
const created: { tenants: string[]; users: string[] } = { tenants: [], users: [] };
async function mkCoach(name: string, trial: boolean) {
  const tenant = await prisma.tenant.create({ data: { name } });
  const user = await prisma.user.create({ data: { displayName: name, telegramUserId: String(940_000_000 + stamp + created.users.length) } });
  await prisma.tenantMembership.create({ data: { tenantId: tenant.id, userId: user.id, role: 'owner', status: 'active' } });
  const coach = await prisma.coachProfile.create({ data: { tenantId: tenant.id, userId: user.id } });
  if (trial) await startTrialIfNew(tenant.id);
  created.tenants.push(tenant.id); created.users.push(user.id);
  return { tenant, user, coach, token: await issueToken({ userId: user.id, tenantId: tenant.id, role: 'owner' }) };
}
async function mkClient(t: { tenant: { id: string }; coach: { id: string } }, name: string) {
  const user = await prisma.user.create({ data: { displayName: name } });
  created.users.push(user.id);
  await prisma.tenantMembership.create({ data: { tenantId: t.tenant.id, userId: user.id, role: 'client', status: 'active' } });
  const client = await prisma.client.create({ data: { tenantId: t.tenant.id, coachId: t.coach.id, userId: user.id, fullName: name } });
  return { client, token: await issueToken({ userId: user.id, tenantId: t.tenant.id, role: 'client' }) };
}
type Access = { available: boolean; withCoach: boolean };
type Sub = { planCode: string; status: string; maxClients: number; audience: string; billingLive: boolean; trialEndsAt: string | null; discountPct: number; foundingLeft: number };
type Plan = { code: string; priceMonthlyRub: number; audience: string };

console.log('новый тренер:');
const fresh = await mkCoach('Новый тренер', true);
const sub1 = (await call<Sub>(fresh.token, 'GET', '/billing/subscription')).data;
expect('пробный Pro 25 на 14 дней', [sub1.planCode, sub1.status, sub1.maxClients, Boolean(sub1.trialEndsAt)], ['pro25', 'trialing', 25, true]);
expect('  оплата подключена, скидка первых тренеров', [sub1.billingLive, sub1.discountPct], [true, 50]);
await startTrialIfNew(fresh.tenant.id);
expect('  второй пробный не даём', await prisma.subscription.count({ where: { tenantId: fresh.tenant.id } }), 1);
const plans = (await call<Plan[]>(fresh.token, 'GET', '/billing/plans')).data;
expect('тренеру — тренерские тарифы', plans.map((p) => [p.code, p.priceMonthlyRub]), [['start', 0], ['pro10', 990], ['pro25', 1990], ['pro50', 2990], ['studio', 4900]]);
expect('Setly Pro тренеру не продаём', (await call(fresh.token, 'POST', '/billing/create-checkout', { planCode: 'self_pro' })).error?.code, 'PLAN_NOT_FOUND');

console.log('занимающийся сам:');
const selfTenant = await prisma.tenant.create({ data: { name: 'Сам', type: 'self' } });
const selfUser = await prisma.user.create({ data: { displayName: 'Сам' } });
await prisma.tenantMembership.create({ data: { tenantId: selfTenant.id, userId: selfUser.id, role: 'owner', status: 'active' } });
created.tenants.push(selfTenant.id); created.users.push(selfUser.id);
const selfToken = await issueToken({ userId: selfUser.id, tenantId: selfTenant.id, role: 'owner' });
expect('видит только Setly Pro 299', (await call<Plan[]>(selfToken, 'GET', '/billing/plans')).data.map((p) => [p.code, p.priceMonthlyRub]), [['self_pro', 299]]);
const selfSub = (await call<Sub>(selfToken, 'GET', '/billing/subscription')).data;
expect('  14 дней Setly Pro, без скидки первых тренеров', [selfSub.planCode, selfSub.status, Boolean(selfSub.trialEndsAt), selfSub.discountPct], ['self_pro', 'trialing', true, 0]);
// пробный кончился — бесплатный, и второй раз пробный не заводится
await prisma.subscription.updateMany({ where: { tenantId: selfTenant.id }, data: { currentPeriodEnd: new Date(Date.now() - 86_400_000) } });
const selfAfter = (await call<Sub>(selfToken, 'GET', '/billing/subscription')).data;
expect('  пробный кончился — бесплатно навсегда, второго пробного нет', [selfAfter.planCode, selfAfter.status], ['self_free', 'free']);

console.log('тренер, пришедший до запуска оплаты:');
const early = await mkCoach('Пришёл до оплаты', false);
const earlySub = (await call<Sub>(early.token, 'GET', '/billing/subscription')).data;
expect('при первом заходе — свои 14 дней Pro, а не сразу 3 клиента', [earlySub.planCode, earlySub.status], ['pro25', 'trialing']);

console.log('бесплатный тренер (пробный кончился, до 3 клиентов):');
const freeCoach = await mkCoach('Бесплатный тренер', false);
await prisma.subscription.create({ data: { tenantId: freeCoach.tenant.id, planCode: 'pro25', status: 'canceled', provider: 'trial', currentPeriodStart: new Date(Date.now() - 20 * 86_400_000), currentPeriodEnd: new Date(Date.now() - 6 * 86_400_000) } });
const freeSub = (await call<Sub>(freeCoach.token, 'GET', '/billing/subscription')).data;
expect('тариф — бесплатный, 3 клиента', [freeSub.planCode, freeSub.status, freeSub.maxClients], ['start', 'free', 3]);
for (let i = 0; i < 3; i++) await prisma.client.create({ data: { tenantId: freeCoach.tenant.id, coachId: freeCoach.coach.id, fullName: `Клиент ${i + 1}` } });
const code = makeInviteCode(freeCoach.coach.id);
const before = tg.length;
const fourth = await attachClientByInvite(code, String(950_000_000 + stamp), 'Четвёртый');
expect('четвёртый по ссылке не встаёт', fourth, null);
expect('  тренеру — «мест нет, тариф побольше»', tg.slice(before).some((t) => String(t.body.text).includes('места на 3 клиентов заняты')), true);
const extraUser = await prisma.user.findUnique({ where: { telegramUserId: String(950_000_000 + stamp) } });
if (extraUser) created.users.push(extraUser.id);
await prisma.client.deleteMany({ where: { tenantId: freeCoach.tenant.id, fullName: 'Клиент 3' } });
const freeClient = await mkClient(freeCoach, 'Клиент бесплатного');
expect('ИИ-тренера у клиента бесплатного тренера нет', (await call<Access>(freeClient.token, 'GET', `/clients/${freeClient.client.id}/coach-chat/access`)).data, { available: false, withCoach: false });

console.log('оплата (ЮKassa — своя, в памяти):');
type Checkout = { checkoutUrl: string; paymentId: string; provider: string; amountRub: number };
const chk = (await call<Checkout>(freeCoach.token, 'POST', '/billing/create-checkout', { planCode: 'pro10', period: 'year' })).data;
expect('Pro 10 на год со скидкой −50 %: 9 490 → 4 745 ₽, ссылка ЮKassa', [chk.provider, chk.amountRub, chk.checkoutUrl.startsWith('https://yoomoney.ru/')], ['yookassa', 4745, true]);
expect('  в ЮKassa ушли сумма и период', [(yk.get(chk.paymentId)?.amount as Json)?.value, (yk.get(chk.paymentId)?.metadata as Json)?.period], ['4745.00', 'year']);
expect('  ручное подтверждение при живой оплате закрыто', (await call(freeCoach.token, 'POST', '/billing/confirm-stub', { paymentId: chk.paymentId, planCode: 'pro10' })).error?.code, 'NOT_AVAILABLE');
const hook = (paymentId: string) => fetch(`${base}/billing/webhooks/yookassa`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ event: 'payment.succeeded', object: { id: paymentId, metadata: { tenantId: freeCoach.tenant.id, planCode: 'studio' } } }) });
await hook(chk.paymentId);
expect('уведомление без оплаты в ЮKassa — тариф не включает', await prisma.subscription.count({ where: { tenantId: freeCoach.tenant.id, status: { in: ['active', 'trialing'] } } }), 0);
yk.get(chk.paymentId)!.status = 'succeeded';
await hook(chk.paymentId);
const paid = await prisma.subscription.findFirst({ where: { tenantId: freeCoach.tenant.id, status: 'active' } });
const days = Math.round(((paid?.currentPeriodEnd?.getTime() ?? 0) - Date.now()) / 86_400_000);
expect('оплатил — Pro 10 на год (план из ЮKassa, а не из тела уведомления), карта сохранена', [paid?.planCode, days >= 364 && days <= 366, paid?.providerCustomerId], ['pro10', true, `pm_${chk.paymentId}`]);
await hook(chk.paymentId);
expect('  повторное уведомление год не добавляет', Math.round(((await prisma.subscription.findFirst({ where: { id: paid!.id } }))!.currentPeriodEnd!.getTime() - Date.now()) / 86_400_000), days);
const after = (await call<Sub>(freeCoach.token, 'GET', '/billing/subscription')).data;
expect('  тренер видит: Pro 10, 10 клиентов, скидка навсегда', [after.planCode, after.status, after.maxClients, after.discountPct], ['pro10', 'active', 10, 50]);
await call(freeCoach.token, 'POST', '/billing/cancel');
expect('отключил автопродление — тариф дорабатывает год', [(await prisma.subscription.findFirst({ where: { id: paid!.id } }))?.status, (await call<Sub>(freeCoach.token, 'GET', '/billing/subscription')).data.cancelAtPeriodEnd], ['active', true]);
for (let i = 3; i < 12; i++) await prisma.client.create({ data: { tenantId: freeCoach.tenant.id, coachId: freeCoach.coach.id, fullName: `Клиент ${i + 1}` } });
expect('  12 клиентов — Pro 10 нельзя', (await call(freeCoach.token, 'POST', '/billing/create-checkout', { planCode: 'pro10' })).error?.code, 'TOO_MANY_CLIENTS');
const up = (await call<Checkout>(freeCoach.token, 'POST', '/billing/create-checkout', { planCode: 'pro25', period: 'month' })).data;
yk.get(up.paymentId)!.status = 'succeeded';
await hook(up.paymentId);
const upSub = await prisma.subscription.findFirst({ where: { tenantId: freeCoach.tenant.id, status: 'active' } });
const upDays = Math.round(((upSub?.currentPeriodEnd?.getTime() ?? 0) - Date.now()) / 86_400_000);
// месяц Pro 25 + оставшийся год Pro 10 по цене: 365 × 990 / 1 990 ≈ 182 дня
expect('перешёл на Pro 25 — оплаченный год Pro 10 не сгорел (≈ 30 + 182 дня), автопродление снова включено', [upSub?.planCode, upDays >= 208 && upDays <= 215, upSub?.cancelAtPeriodEnd], ['pro25', true, false]);

console.log('ИИ-тренер клиенту:');
const trialClient = await mkClient(fresh, 'Клиент на пробном');
// ИИ в проверке выключен (нет ключа) — смотрим, что доступ есть «с тренером»
expect('у клиента тренера на Pro — есть, «с живым тренером»', (await call<Access>(trialClient.token, 'GET', `/clients/${trialClient.client.id}/coach-chat/access`)).data.withCoach, true);
expect('  тренер за клиента не спрашивает и его вопросы не читает', [(await call<Access>(fresh.token, 'GET', `/clients/${trialClient.client.id}/coach-chat/access`)).data.withCoach, (await call(fresh.token, 'GET', `/clients/${trialClient.client.id}/coach-chat`)).error?.code], [false, 'FORBIDDEN']);

console.log('приглашение тренера — месяц Pro обоим:');
const inviter = await mkCoach('Пригласивший', false);
const invited = await mkCoach('Приглашённый', true);
const trialEnd = (await prisma.subscription.findFirst({ where: { tenantId: invited.tenant.id } }))!.currentPeriodEnd!;
expect('привязка', await attachCoachByReferral(makeReferralCode(inviter.user.id), invited.user.id, invited.tenant.id), true);
const invSub = await prisma.subscription.findFirst({ where: { tenantId: inviter.tenant.id, status: 'active' } });
expect('пригласившему — Pro 25 на месяц', [invSub?.planCode, Math.round(((invSub?.currentPeriodEnd?.getTime() ?? 0) - Date.now()) / 86_400_000) >= 27], ['pro25', true]);
const newSub = await prisma.subscription.findFirst({ where: { tenantId: invited.tenant.id, status: 'active' } });
expect('приглашённому — месяц поверх пробных 14 дней', [newSub?.planCode, (newSub?.currentPeriodEnd?.getTime() ?? 0) > trialEnd.getTime() + 27 * 86_400_000], ['pro25', true]);

console.log('автопродление (сохранённой картой):');
const { runSubscriptionRenewals } = await import('../src/billing.js');
// «сейчас» — полдень по Москве: списываем только днём
const noon = new Date(); noon.setUTCHours(9, 0, 0, 0);
const at = (h: number) => new Date(noon.getTime() + h * 3_600_000);
async function paidCoach(name: string, planCode: string, period: 'month' | 'year', pm: string, endInH: number, cancel = false) {
  const t = await mkCoach(name, false);
  const sub = await prisma.subscription.create({ data: {
    tenantId: t.tenant.id, planCode, status: 'active', provider: 'yookassa', providerCustomerId: pm, providerSubscriptionId: period,
    currentPeriodStart: at(-24 * 30), currentPeriodEnd: at(endInH), cancelAtPeriodEnd: cancel,
  } });
  return { ...t, sub };
}
const said = (from: number, words: string) => tg.slice(from).some((t) => String(t.body.text ?? '').replace(/\u00a0/g, ' ').includes(words));
const renewOk = await paidCoach('Продление', 'pro10', 'month', 'pm_ok', 36);
const declined = await paidCoach('Карта не прошла', 'pro25', 'month', 'pm_decline', 36);
const yearly = await paidCoach('Годовой', 'pro50', 'year', 'pm_ok', 84);
const off = await paidCoach('Отключил', 'pro10', 'month', 'pm_ok', 30, true);
const mine = (r: { tenant: { id: string } }) => charges.filter((c) => (c.metadata as Json)?.tenantId === r.tenant.id).length;

expect('ночью не списываем', (await runSubscriptionRenewals(at(-9))).skipped, 'hour');
let t0 = tg.length;
await runSubscriptionRenewals(noon);
const renewed = await prisma.subscription.findUnique({ where: { id: renewOk.sub.id } });
const addDays = Math.round(((renewed?.currentPeriodEnd?.getTime() ?? 0) - at(36).getTime()) / 86_400_000);
expect('месяц Pro 10 продлился от конца периода, со скидкой первых: 495 ₽', [mine(renewOk), (charges.find((c) => (c.metadata as Json)?.tenantId === renewOk.tenant.id)?.amount as Json)?.value, addDays >= 28 && addDays <= 31, renewed?.renewTries], [1, '495.00', true, 0]);
expect('  бот: «Продлил Pro 10 … — 495 ₽»', said(t0, 'Продлил Pro 10') && said(t0, '495 ₽'), true);
expect('карта не прошла: одна попытка, бот — «попробую ещё раз завтра»', [mine(declined), said(t0, 'Попробую ещё раз завтра')], [1, true]);
expect('  годовой: сначала напоминание с суммой, без списания', [mine(yearly), said(t0, 'продлится на год — 14 345 ₽')], [0, true]);
expect('  отключил автопродление — не трогаем', mine(off), 0);
await runSubscriptionRenewals(at(1));
expect('повторный проход в тот же день ничего не списывает', [mine(renewOk), mine(declined), mine(yearly)], [1, 1, 0]);
t0 = tg.length;
await runSubscriptionRenewals(at(24));
expect('через сутки — вторая попытка, бот: «не продлился, действует до …»', [mine(declined), said(t0, 'Pro 25 не продлился')], [2, true]);
expect('  годовой за 2,5 дня — ещё рано', mine(yearly), 0);
await runSubscriptionRenewals(at(48));
const yearSub = await prisma.subscription.findUnique({ where: { id: yearly.sub.id } });
expect('годовой за 1,5 дня — списан и продлён на год', [mine(yearly), Math.round(((yearSub?.currentPeriodEnd?.getTime() ?? 0) - at(84).getTime()) / 86_400_000) >= 364], [1, true]);
expect('  третьей попытки по отклонённой карте нет', mine(declined), 2);

console.log('автоплатежи в магазине не включены:');
ykNoRecurring = true;
const noRec = await mkCoach('Без автоплатежей', false);
const nr = (await call<Checkout>(noRec.token, 'POST', '/billing/create-checkout', { planCode: 'pro10', period: 'month' }));
expect('оплата всё равно проходит — без сохранения карты', [nr.data?.provider, Boolean(nr.data?.checkoutUrl)], ['yookassa', true]);
yk.get(nr.data.paymentId)!.status = 'succeeded';
await hook(nr.data.paymentId);
const nrSub = await prisma.subscription.findFirst({ where: { tenantId: noRec.tenant.id, status: 'active' } });
expect('  тариф включён, карты для автопродления нет', [nrSub?.planCode, nrSub?.providerCustomerId ?? null], ['pro10', null]);
ykNoRecurring = false;
// за 2,5 дня до конца — напоминание «заканчивается», списания нет
await prisma.subscription.update({ where: { id: nrSub!.id }, data: { currentPeriodEnd: at(24 * 6 + 60), renewNoticeAt: null } });
const trialEnding = await mkCoach('Пробный кончается', true);
await prisma.subscription.updateMany({ where: { tenantId: trialEnding.tenant.id }, data: { currentPeriodEnd: at(24 * 6 + 48) } });
t0 = tg.length;
const chargesBefore = charges.length;
await runSubscriptionRenewals(at(24 * 6));
expect('бот: «Pro 10 заканчивается …» и «Пробный Pro заканчивается …», без списаний', [said(t0, 'Pro 10 заканчивается'), said(t0, 'Пробный Pro заканчивается'), charges.length - chargesBefore], [true, true, 0]);
t0 = tg.length;
await runSubscriptionRenewals(at(24 * 6 + 2));
expect('  второй раз не напоминает', said(t0, 'заканчивается'), false);

console.log('вернулся со страницы ЮKassa:');
const back = (await call<Checkout>(freeCoach.token, 'POST', '/billing/create-checkout', { planCode: 'pro50', period: 'month' })).data;
yk.get(back.paymentId)!.status = 'succeeded'; // уведомление ЮKassa ещё не пришло
t0 = tg.length;
const synced = (await call<{ status: string; planCode?: string }>(freeCoach.token, 'POST', '/billing/sync')).data;
expect('сверка: оплачено — Pro 50 включён сразу, бот: «Оплата прошла»', [synced.status, synced.planCode, (await prisma.subscription.findFirst({ where: { tenantId: freeCoach.tenant.id, status: 'active' } }))?.planCode, said(t0, 'Оплата прошла')], ['succeeded', 'pro50', 'pro50', true]);
expect('  чужой тренер этот платёж не подхватит', (await call<{ status: string }>(early.token, 'POST', '/billing/sync')).data.status, 'none');
await call(freeCoach.token, 'POST', '/billing/cancel');
await call(freeCoach.token, 'POST', '/billing/resume');
expect('отключил и включил автопродление обратно', (await call<Sub>(freeCoach.token, 'GET', '/billing/subscription')).data.cancelAtPeriodEnd, false);

await prisma.payment.deleteMany({ where: { providerPaymentId: { in: [...yk.keys()] } } });
await prisma.referral.deleteMany({ where: { invitedUserId: invited.user.id } });
await prisma.tenant.deleteMany({ where: { id: { in: created.tenants } } });
await prisma.user.deleteMany({ where: { id: { in: created.users } } });
await prisma.$disconnect();
console.log(failed === 0 ? '\nТарифы работают.' : `\nНе сошлось: ${failed}`);
process.exit(failed === 0 ? 0 : 1);
