/**
 * План из бота «БАЗА» в приложении (baza-plan-app.ts) — проверка на живой базе:
 *  - вход по кнопке из @roma_baza_bot (подпись его токеном) работает, чужая подпись — нет;
 *  - закрытых недель нет ни в ответе, ни в программе: только названия дней;
 *  - установка заводит «занимаюсь сам», анкету не спрашиваем, без согласия не ставим ничего;
 *  - веса жима совпадают с планом бота, все упражнения плана нашлись в каталоге;
 *  - после оплаты дописываются остальные недели, первая и сделанное остаются.
 *
 *   DATABASE_URL=postgresql://… pnpm check:baza-app
 *
 * ⚠️ Создаёт и удаляет свои записи — не запускайте на боевой базе.
 */
import crypto from 'node:crypto';
import { prisma } from '@fit/db';
import { buildBenchPlan, completeBaselines } from '@fit/domain';

process.env.NODE_ENV ||= 'development';
const PORT = 8823;
process.env.PORT = String(PORT);
process.env.TELEGRAM_BOT_TOKEN = '111111:local-fake-token';
const BAZA = '222222222:AAEfakefakefakefakefakefakefakefakefake';
process.env.BAZA_BOT_TOKEN = BAZA;
delete process.env.TELEGRAM_NEW_BOT_TOKEN;
delete process.env.ANTHROPIC_API_KEY;
const realFetch = globalThis.fetch;
globalThis.fetch = (async (url: Parameters<typeof realFetch>[0], init?: RequestInit) => {
  if (String(url).startsWith('http://127.0.0.1')) return realFetch(url, init);
  return new Response(JSON.stringify({ ok: true, result: { message_id: 1 } }), { headers: { 'content-type': 'application/json' } });
}) as typeof fetch;
await import('../src/server.js');
const { planWeeks, benchExerciseIds, snapshotOf } = await import('../src/baza-plan-app.js');
const { benchInputOf } = await import('../src/baza-shop.js');
await new Promise((r) => setTimeout(r, 1200));
const base = `http://127.0.0.1:${PORT}`;

let failed = 0;
const expect = (label: string, actual: unknown, want: unknown = true) => {
  const okk = JSON.stringify(actual) === JSON.stringify(want);
  if (!okk) failed += 1;
  console.log(`  ${okk ? '✓' : '✗'} ${label}${okk ? '' : `: ${JSON.stringify(actual)} (ожидали ${JSON.stringify(want)})`}`);
};
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;
async function call(token: string, method: string, path: string, body?: unknown): Promise<{ data?: Json; error?: { code: string; message?: string } }> {
  const res = await realFetch(base + path, {
    method, headers: { authorization: `Bearer ${token}`, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  try { return (await res.json()) as { data?: Json; error?: { code: string } }; } catch { return { error: { code: `HTTP_${res.status}` } }; }
}
function initData(id: string, name: string, botToken: string): string {
  const p = new URLSearchParams({ auth_date: String(Math.floor(Date.now() / 1000)), user: JSON.stringify({ id: Number(id), first_name: name }) });
  const s = [...p.entries()].map(([k, v]) => `${k}=${v}`).sort().join('\n');
  const key = crypto.createHmac('sha256', 'WebAppData').update(botToken).digest();
  p.set('hash', crypto.createHmac('sha256', key).update(s).digest('hex'));
  return p.toString();
}
const TG = ['990000101', '990000102', '990000103', '990000104'] as const;
const clean = async () => {
  await prisma.bazaPlan.deleteMany({ where: { tgId: { in: [...TG] } } });
  const users = await prisma.user.findMany({ where: { telegramUserId: { in: [...TG] } }, include: { memberships: true } });
  for (const u of users) {
    for (const m of u.memberships) {
      await prisma.workout.deleteMany({ where: { tenantId: m.tenantId } });
      await prisma.tenant.delete({ where: { id: m.tenantId } });
    }
    await prisma.productEvent.deleteMany({ where: { userId: u.id } });
    await prisma.session.deleteMany({ where: { userId: u.id } });
    await prisma.user.delete({ where: { id: u.id } });
  }
};
const bench = { goal: 'bench', step: 'done', status: 'pending', bw: 82, weight: 90, reps: 5, days: 3, exp: 'y1_3', weak: 'bottom', pain: 'none', weeks: 0, tier: 'mid', priceRub: 990 };
await clean();
try {
  console.log('все планы на жим раскладываются по каталогу:');
  const missing = new Set<string>();
  const catalog = new Set((await prisma.exercise.findMany({ select: { id: true } })).map((e) => e.id));
  for (const [bw, weight] of [[80, 50], [82, 100], [85, 150]] as const) for (const days of [2, 3, 4]) for (const exp of ['lt1', 'y1_3', 'gt3']) for (const weak of ['bottom', 'middle', 'top', 'unknown']) for (const pain of ['none', 'shoulder', 'elbow']) {
    const row = { ...bench, bw, weight, days, exp, weak, pain, tier: null } as Json;
    const inp = snapshotOf(row);
    if (inp?.goal !== 'bench') { missing.add('нет ввода'); continue; }
    for (const w of buildBenchPlan(inp.bench).weeks) for (const d of w.days) for (const it of d.items) if (!benchExerciseIds(it.name).some((id) => catalog.has(id))) missing.add(it.name);
  }
  expect('у каждого упражнения есть пара', [...missing], []);

  console.log('вход и экран плана:');
  const order = await prisma.bazaPlan.create({ data: { tgId: TG[0], firstName: 'Костя', ...bench } });
  const bad = await call('', 'POST', '/auth/telegram', { initData: initData(TG[0], 'Костя', '333333333:AAEchuzhoychuzhoychuzhoychuzhoychuz') });
  expect('чужая подпись не проходит', bad.error?.code, 'AUTH_INVALID');
  const login = await call('', 'POST', '/auth/telegram', { initData: initData(TG[0], 'Костя', BAZA) });
  expect('вход из бота «БАЗА»: гость', login.data?.role, 'guest');
  const guest = login.data.sessionToken as string;
  const plan = (await call(guest, 'GET', `/me/plan?order=${order.id}`)).data;
  expect('план показан, не установлен', [plan?.title, plan?.installed, plan?.openWeeks], ['Система жима', false, 1]);
  expect('последний план без номера', (await call(guest, 'GET', '/me/plan?order=latest')).data?.orderId, order.id);
  expect('закрытые недели: только дни и число подходов', Object.keys(plan.locked[0]).sort(), ['days', 'phase', 'sets', 'week']);
  const day = new Date(Date.now() + 3 * 3600_000).getUTCDay();
  expect(plan.rest ? 'день отдыха: цены и кнопки нет' : 'цена и ссылка на оплату', plan.rest ? [plan.price, plan.payUrl] : [plan.price, plan.payUrl], plan.rest ? [null, null] : [990, 'https://t.me/roma_baza_bot?start=app_pay']);
  expect('день отдыха только в пятницу и субботу', !plan.rest || day === 5 || day === 6, true);
  const kgs = buildBenchPlan(benchInputOf(order)!).weeks[0]!.days[0]!.items;
  expect('веса жима — как в плане бота', plan.week.days[0].exercises.filter((_: Json, i: number) => kgs[i]?.kg).map((e: Json) => e.weightKg), kgs.filter((i) => i.kg).map((i) => i.kg));

  const stranger = await call('', 'POST', '/auth/telegram', { initData: initData(TG[1], 'Чужой', BAZA) });
  expect('чужой заказ не виден', (await call(stranger.data.sessionToken, 'GET', `/me/plan?order=${order.id}`)).data, null);
  expect('и не ставится', (await call(stranger.data.sessionToken, 'POST', '/me/plan/install', { orderId: order.id, health: true })).error?.code, 'PLAN_NOT_FOUND');

  console.log('установка:');
  expect('без согласия не ставим', (await call(guest, 'POST', '/me/plan/install', { orderId: order.id })).error?.code, 'CONSENT_REQUIRED');
  expect('и ничего не завели', await prisma.client.count({ where: { user: { telegramUserId: TG[0] } } }), 0);
  const inst = (await call(guest, 'POST', '/me/plan/install', { orderId: order.id, health: true })).data;
  const tok = inst.session.sessionToken as string;
  const cid = inst.clientId as string;
  expect('своё пространство', [inst.session.tenant.type, inst.session.role], ['self', 'owner']);
  const me = (await call(tok, 'GET', '/me/client')).data;
  expect('анкету не спросим', [me.primaryGoal, me.experienceLevel, me.environment, me.sex, Number(me.currentWeightKg)], ['Сила', 'intermediate', 'gym', 'male', 82]);
  const prog = (await call(tok, 'GET', `/clients/${cid}/program`)).data;
  expect('в программе одна неделя', [prog.weeks.length, prog.weeks[0].days.length], [1, 3]);
  expect('в ответах программы закрытых недель нет', JSON.stringify(prog).includes('"week":2'), false);
  const user = await prisma.user.findUniqueOrThrow({ where: { telegramUserId: TG[0] } });
  expect('источник и согласие записаны', [user.source, Boolean(user.healthConsentAt)], ['baza', true]);

  console.log('тренировка:');
  // два запроса разом (перезагрузка страницы, двойное касание): второй ждёт упражнений, а не отдаёт пустую
  const pair = await Promise.all([0, 1].map(() => call(tok, 'POST', `/clients/${cid}/workouts`, { programWeek: 1, programDay: 1, resume: true })));
  const w = pair[0]!.data;
  expect('двойной старт: одна тренировка, обе полные', pair.map((x) => [x.data?.id === w.id, x.data?.exercises.length, x.data?.exercises.every((e: Json) => e.sets.length > 0)]), [[true, kgs.length, true], [true, kgs.length, true]]);
  expect('подходы с весами на месте', [w.exercises.length, w.exercises[0].sets.length > 0, w.exercises[0].sets[0].weight > 0], [kgs.length, true, true]);
  const notes = prog.weeks[0].days[0].exercises.filter((e: Json) => e.note).length;
  expect('подсказки плана дошли до тренировки', w.exercises.filter((e: Json) => e.planNote).length, notes);
  // продолженная тренировка приходит с lastActiveAt: null, телефон шлёт её обратно как есть
  const resumed = pair.map((x) => x.data).find((x) => x?.resumed);
  expect('продолженную тренировку можно сохранить', [Boolean(resumed), (await call(tok, 'PATCH', `/workouts/${w.id}`, { ...resumed, exercises: w.exercises })).error ?? null], [true, null]);
  const done = await call(tok, 'POST', `/workouts/${w.id}/complete`, { exercises: w.exercises.map((e: Json) => ({ id: e.id, exerciseId: e.exerciseId, orderIndex: e.orderIndex, sets: e.sets.map((s: Json) => ({ ...s, done: true })) })) });
  expect('тренировка завершается', done.error ?? null, null);
  expect('повторная установка ничего не меняет', (await call(tok, 'POST', '/me/plan/install', { orderId: order.id })).data?.clientId, cid);
  const relog = await call('', 'POST', '/auth/telegram', { initData: initData(TG[0], 'Костя', BAZA) });
  expect('следующий вход сразу в своё', relog.data?.tenant?.type, 'self');

  console.log('оплата:');
  await call(tok, 'PUT', `/clients/${cid}/program/schedule`, { weekdays: [1, 3, 5], time: '19:00', mode: 'self', startDate: new Date().toISOString().slice(0, 10), tz: 'Europe/Moscow' });
  const before = (await prisma.clientProgram.findUniqueOrThrow({ where: { clientId: cid } })).plan as Json[];
  await prisma.bazaPlan.update({ where: { id: order.id }, data: { paidAt: new Date(), status: 'sent' } });
  const paid = (await call(tok, 'GET', '/me/plan')).data;
  expect('весь план открылся', [paid.paid, paid.unlockedNow, paid.locked.length, paid.payUrl], [true, true, 0, null]);
  const full = (await call(tok, 'GET', `/clients/${cid}/program`)).data;
  expect('недели дописаны', full.weeks.length, plan.weeks);
  expect('первая неделя та же', JSON.stringify(((await prisma.clientProgram.findUniqueOrThrow({ where: { clientId: cid } })).plan as Json[])[0]) === JSON.stringify(before[0]));
  expect('сделанное на месте', full.doneDays, ['1:1']);
  expect('расписание продолжилось на новые недели', new Set(full.upcoming.map((u: Json) => u.week)).size > 1);
  expect('второй раз не дописываем', (await call(tok, 'GET', '/me/plan')).data.unlockedNow, false);

  console.log('мышцы и жир, другая программа, другой оплаченный план:');
  const mass = await prisma.bazaPlan.create({ data: { tgId: TG[2], firstName: 'Аня', goal: 'mass', step: 'done', status: 'pending', bw: 58, female: true, days: 3, exp: 'lt1', weak: 'glutes', pain: 'none', tier: 'low', priceRub: 690 } });
  const anya = await call('', 'POST', '/auth/telegram', { initData: initData(TG[2], 'Аня', BAZA) });
  const mp = (await call(anya.data.sessionToken, 'GET', `/me/plan?order=${mass.id}`)).data;
  expect('план «Больше мышц»', [mp?.title, mp?.weeks > 4], ['Больше мышц', true]);
  expect('в каждом дне есть упражнения', mp.week.days.every((d: Json) => d.exercises.length >= 4));
  const mi = (await call(anya.data.sessionToken, 'POST', '/me/plan/install', { orderId: mass.id, health: true })).data;
  // ответила боту заново и купила уже другой план
  const fat = await prisma.bazaPlan.create({ data: { tgId: TG[2], firstName: 'Аня', goal: 'fat', step: 'done', status: 'sent', bw: 58, female: true, days: 2, exp: 'lt1', weak: 'glutes', pain: 'none', tier: 'low', priceRub: 690, paidAt: new Date(Date.now() + 1000) } });
  const other = (await call(mi.session.sessionToken, 'GET', '/me/plan')).data;
  expect('предложит поставить купленный', [other.paid, other.paidOrderId], [false, fat.id]);
  await call(mi.session.sessionToken, 'POST', '/me/plan/install', { orderId: fat.id });
  const fp = (await call(mi.session.sessionToken, 'GET', `/clients/${mi.clientId}/program`)).data;
  expect('встал целиком', [fp.title, fp.weeks.length > 4], ['Меньше жира', true]);
  const base0 = completeBaselines({}, { bodyWeightKg: 58, sex: 'female', level: 'beginner' });
  expect('недели считаются одинаково', (await planWeeks(snapshotOf(fat)!, base0)).length, fp.weeks.length);
} finally {
  await clean();
  await prisma.$disconnect();
}
console.log(failed ? `\n✗ не прошло: ${failed}` : '\n✓ план из бота в приложении работает');
process.exit(failed ? 1 : 0);
