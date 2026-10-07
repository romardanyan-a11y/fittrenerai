/**
 * «Удалить мои данные» — на живой базе. Человек сам удаляет аккаунт: стираются карточки клиента
 * (и у бывшего тренера), свой кабинет занимающегося сам, тренировки, замеры, фото, питание,
 * самочувствие, переписка, входы; остаются только платежи (их хранить требует закон). Тренер
 * одной кнопкой себя не удаляет; тренеру клиента приходит сообщение; соседи по залу не задеты.
 *
 *   DATABASE_URL=postgresql://... pnpm --filter @fit/api exec tsx scripts/check-account.ts
 *
 * ⚠️ Скрипт создаёт и удаляет свои записи — не запускайте на боевой базе.
 */
import { prisma } from '@fit/db';

type Json = Record<string, unknown>;
const tg: Array<{ method: string; body: Json }> = [];
const realFetch = globalThis.fetch;
globalThis.fetch = (async (url: Parameters<typeof realFetch>[0], init?: RequestInit) => {
  const u = String(url);
  if (u.startsWith('https://api.telegram.org/')) {
    tg.push({ method: u.split('/').pop()!, body: typeof init?.body === 'string' ? (JSON.parse(init.body) as Json) : {} });
    return new Response(JSON.stringify({ ok: true, result: { message_id: 1 } }), { headers: { 'content-type': 'application/json' } });
  }
  return realFetch(url, init);
}) as typeof fetch;

process.env.NODE_ENV = 'development';
const PORT = 8791;
process.env.PORT = String(PORT);
process.env.TELEGRAM_BOT_TOKEN = 'local-fake-token';
delete process.env.MEDIA_CHAT_ID;
process.env.ALERT_TELEGRAM_CHAT_ID = '-100777';
delete process.env.ANTHROPIC_API_KEY;

const { issueToken } = await import('../src/auth.js');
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
  return { status: r.status, json: (await r.json().catch(() => ({}))) as { data: T; error?: { code: string } } };
};
const stamp = Date.now() % 1_000_000;

// тренер с двумя клиентами (Анна удалится, Пётр — сосед, его не трогаем) и бывший тренер Анны
const tenant = await prisma.tenant.create({ data: { name: 'Проверка удаления' } });
const coachUser = await prisma.user.create({ data: { displayName: 'Тренер', telegramUserId: String(930_000_000 + stamp) } });
await prisma.tenantMembership.create({ data: { tenantId: tenant.id, userId: coachUser.id, role: 'owner', status: 'active' } });
const coach = await prisma.coachProfile.create({ data: { tenantId: tenant.id, userId: coachUser.id } });
const coachToken = await issueToken({ userId: coachUser.id, tenantId: tenant.id, role: 'owner' });
const oldTenant = await prisma.tenant.create({ data: { name: 'Бывший тренер' } });
const oldCoachUser = await prisma.user.create({ data: { displayName: 'Бывший тренер' } });
await prisma.tenantMembership.create({ data: { tenantId: oldTenant.id, userId: oldCoachUser.id, role: 'owner', status: 'active' } });
const oldCoach = await prisma.coachProfile.create({ data: { tenantId: oldTenant.id, userId: oldCoachUser.id } });

async function person(name: string, tid: string, coachId: string, active = true) {
  const user = await prisma.user.findFirst({ where: { displayName: `${name} ${stamp}` } }) ?? await prisma.user.create({ data: { displayName: `${name} ${stamp}`, healthConsentAt: new Date() } });
  await prisma.tenantMembership.create({ data: { tenantId: tid, userId: user.id, role: 'client', status: active ? 'active' : 'inactive' } });
  const client = await prisma.client.create({ data: { tenantId: tid, coachId, userId: user.id, fullName: name } });
  return { user, client, token: await issueToken({ userId: user.id, tenantId: tid, role: 'client' }) };
}
const anna = await person('Анна', tenant.id, coach.id);
const annaOld = await person('Анна', oldTenant.id, oldCoach.id, false);
const petr = await person('Пётр', tenant.id, coach.id);

async function fill(tid: string, clientId: string, coachId: string) {
  await prisma.workout.create({ data: { tenantId: tid, clientId, coachId, title: 'Ноги', status: 'completed', completedAt: new Date(),
    exercises: { create: [{ tenantId: tid, exerciseId: 'ex_bench_press', orderIndex: 1, sets: { create: [{ tenantId: tid, setIndex: 1, actualWeightKg: 50, actualReps: 8, completed: true }] } }] } } });
  await prisma.bodyMeasurement.create({ data: { tenantId: tid, clientId, measuredAt: new Date(), weightKg: 70 } });
  await prisma.progressPhoto.create({ data: { tenantId: tid, clientId, telegramFileId: `file_${clientId}` } });
  await prisma.nutritionEntry.create({ data: { tenantId: tid, clientId, name: 'Овсянка', kcal: 300 } });
  await prisma.dailyCheckIn.create({ data: { tenantId: tid, clientId, date: new Date(), sleepQuality: 4, soreness: 3, energy: 4 } });
  await prisma.chatMessage.create({ data: { tenantId: tid, clientId, author: 'client', text: 'Привет' } });
  await prisma.coachChatMessage.create({ data: { tenantId: tid, clientId, role: 'user', text: 'Вопрос' } });
}
await fill(tenant.id, anna.client.id, coach.id);
await fill(oldTenant.id, annaOld.client.id, oldCoach.id);
await fill(tenant.id, petr.client.id, coach.id);

// занимающийся сам: свой кабинет, подписка, рецепт, счётчик ИИ и платёж
const selfTenant = await prisma.tenant.create({ data: { name: 'Сам', type: 'self' } });
const selfUser = await prisma.user.create({ data: { displayName: `Сам ${stamp}`, healthConsentAt: new Date() } });
await prisma.tenantMembership.create({ data: { tenantId: selfTenant.id, userId: selfUser.id, role: 'owner', status: 'active' } });
const selfCoach = await prisma.coachProfile.create({ data: { tenantId: selfTenant.id, userId: selfUser.id } });
const selfClient = await prisma.client.create({ data: { tenantId: selfTenant.id, coachId: selfCoach.id, userId: selfUser.id, fullName: 'Сам' } });
await fill(selfTenant.id, selfClient.id, selfCoach.id);
const now = new Date();
await prisma.usageCounter.create({ data: { tenantId: selfTenant.id, periodStart: now, periodEnd: new Date(now.getTime() + 86_400_000), metric: 'coach_chat', value: 3 } });
await prisma.coachRecipe.create({ data: { tenantId: selfTenant.id, title: 'Мой рецепт', meals: ['lunch'], minutes: 10, servings: 1, items: [['oats', 60]], steps: ['Сварить'] } });
const payment = await prisma.payment.create({ data: { tenantId: selfTenant.id, provider: 'yookassa', providerPaymentId: `acc_${stamp}`, amountMinor: 29900, status: 'succeeded', paidAt: now } });
const selfToken = await issueToken({ userId: selfUser.id, tenantId: selfTenant.id, role: 'owner' });

const left = async (clientIds: string[]) => ({
  clients: await prisma.client.count({ where: { id: { in: clientIds } } }),
  workouts: await prisma.workout.count({ where: { clientId: { in: clientIds } } }),
  rest: (await Promise.all([
    prisma.bodyMeasurement.count({ where: { clientId: { in: clientIds } } }),
    prisma.progressPhoto.count({ where: { clientId: { in: clientIds } } }),
    prisma.nutritionEntry.count({ where: { clientId: { in: clientIds } } }),
    prisma.dailyCheckIn.count({ where: { clientId: { in: clientIds } } }),
    prisma.chatMessage.count({ where: { clientId: { in: clientIds } } }),
    prisma.coachChatMessage.count({ where: { clientId: { in: clientIds } } }),
  ])).reduce((a, b) => a + b, 0),
});

console.log('подтверждение:');
expect('без слова «удалить» не удаляем', (await call(anna.token, 'POST', '/me/delete', { confirm: 'да' })).json.error?.code, 'BAD_REQUEST');
expect('тренер свой кабинет одной кнопкой не удаляет', (await call(coachToken, 'POST', '/me/delete', { confirm: 'удалить' })).json.error?.code, 'COACH_ACCOUNT');

console.log('тренер — запросом владельцу:');
const t1 = tg.length;
expect('запрос принят', (await call(coachToken, 'POST', '/me/delete-request')).json.data, { requested: true });
expect('  владельцу — в чат обращений, тренеру — подтверждение', [
  tg.slice(t1).some((t) => t.body.chat_id === '-100777' && String(t.body.text).includes('удаление аккаунта тренера')),
  tg.slice(t1).some((t) => t.body.chat_id === coachUser.telegramUserId && String(t.body.text).includes('Запрос на удаление аккаунта принят')),
], [true, true]);
expect('  кабинет тренера пока на месте', await prisma.tenant.count({ where: { id: tenant.id } }), 1);

console.log('клиент тренера:');
const t0 = tg.length;
expect('удалил', (await call(anna.token, 'POST', '/me/delete', { confirm: 'Удалить' })).json.data, { deleted: true });
expect('  аккаунта нет', await prisma.user.count({ where: { id: anna.user.id } }), 0);
expect('  карточки у тренера и у бывшего — со всеми данными', await left([anna.client.id, annaOld.client.id]), { clients: 0, workouts: 0, rest: 0 });
expect('  тренеру — сообщение', tg.slice(t0).some((t) => String(t.body.text ?? '').includes('больше нет в Setly')), true);
expect('  прежний вход больше не пускает', (await call(anna.token, 'GET', '/me/consent')).json.error?.code, 'AUTH_REQUIRED');
expect('Пётр, сосед по залу, на месте со всеми данными', await left([petr.client.id]), { clients: 1, workouts: 1, rest: 6 });
expect('  кабинет тренера на месте', await prisma.tenant.count({ where: { id: { in: [tenant.id, oldTenant.id] } } }), 2);

console.log('занимающийся сам:');
expect('удалил', (await call(selfToken, 'POST', '/me/delete', { confirm: 'удалить' })).json.data, { deleted: true });
expect('  кабинета, данных, рецепта и счётчиков нет', [
  await prisma.tenant.count({ where: { id: selfTenant.id } }),
  await prisma.user.count({ where: { id: selfUser.id } }),
  (await left([selfClient.id])).rest + (await left([selfClient.id])).workouts,
  await prisma.coachRecipe.count({ where: { tenantId: selfTenant.id } }),
  await prisma.usageCounter.count({ where: { tenantId: selfTenant.id } }),
], [0, 0, 0, 0, 0]);
expect('  платёж остался — его хранить требует закон', await prisma.payment.count({ where: { id: payment.id } }), 1);

await prisma.payment.deleteMany({ where: { id: payment.id } });
await prisma.tenant.deleteMany({ where: { id: { in: [tenant.id, oldTenant.id, selfTenant.id] } } });
await prisma.user.deleteMany({ where: { id: { in: [coachUser.id, oldCoachUser.id, petr.user.id, anna.user.id, selfUser.id] } } });
await prisma.$disconnect();
console.log(failed === 0 ? '\nУдаление данных работает.' : `\nНе сошлось: ${failed}`);
process.exit(failed === 0 ? 0 : 1);
