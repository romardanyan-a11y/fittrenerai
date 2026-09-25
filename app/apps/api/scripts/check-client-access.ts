/**
 * Проверка изоляции клиентов: видит ли клиент чужие данные.
 *
 * Зачем отдельный скрипт: все ручки /clients/:id/* проверяли только тенант, а
 * клиент состоит в тенанте своего тренера. То есть, подставив id соседа по залу,
 * он прочитал бы его замеры, фото, заметки и прогресс. Тенант защищает от чужих
 * тренеров, но не от другого клиента того же тренера.
 *
 * Юнит-тестом это не покрыть — суть в хуке авторизации и живых запросах.
 * Поднимаем настоящий сервер на живой базе и стучимся настоящими токенами.
 *
 *   DATABASE_URL=postgresql://... pnpm --filter @fit/db exec prisma migrate deploy
 *   DATABASE_URL=postgresql://... pnpm --filter @fit/api exec tsx scripts/check-client-access.ts
 *
 * ⚠️ Скрипт создаёт и удаляет свои записи — не запускайте на боевой базе.
 */
import { prisma } from '@fit/db';
import { issueToken } from '../src/auth.js';

process.env.NODE_ENV ||= 'development';
const PORT = 8799;
process.env.PORT = String(PORT);

// сервер поднимается импортом: он сам слушает порт на верхнем уровне модуля
await import('../src/server.js');
await new Promise((r) => setTimeout(r, 1500));

const base = `http://127.0.0.1:${PORT}`;

const tenant = await prisma.tenant.create({ data: { name: 'Проверка доступа' } });
const coachUser = await prisma.user.create({ data: { displayName: 'Тренер' } });
await prisma.tenantMembership.create({ data: { tenantId: tenant.id, userId: coachUser.id, role: 'owner', status: 'active' } });
const coach = await prisma.coachProfile.create({ data: { tenantId: tenant.id, userId: coachUser.id } });

const mkClient = async (name: string) => {
  const user = await prisma.user.create({ data: { displayName: name } });
  await prisma.tenantMembership.create({ data: { tenantId: tenant.id, userId: user.id, role: 'client', status: 'active' } });
  const client = await prisma.client.create({ data: { tenantId: tenant.id, coachId: coach.id, userId: user.id, fullName: name } });
  const token = await issueToken({ userId: user.id, tenantId: tenant.id, role: 'client' });
  return { user, client, token };
};

const anna = await mkClient('Анна');
const petr = await mkClient('Пётр');
const coachToken = await issueToken({ userId: coachUser.id, tenantId: tenant.id, role: 'owner' });

// чужие данные, к которым Анна не должна дотянуться
await prisma.bodyMeasurement.create({
  data: { tenantId: tenant.id, clientId: petr.client.id, measuredAt: new Date(), weightKg: 88 },
});

let failed = 0;
const expect = (label: string, actual: unknown, want: unknown) => {
  const okk = JSON.stringify(actual) === JSON.stringify(want);
  if (!okk) failed += 1;
  console.log(`  ${okk ? '✓' : '✗'} ${label}: ${JSON.stringify(actual)}${okk ? '' : ` (ожидали ${JSON.stringify(want)})`}`);
};
const status = async (path: string, token: string) =>
  (await fetch(base + path, { headers: { authorization: `Bearer ${token}` } })).status;

console.log('клиент и ЧУЖИЕ данные — должно быть 403:');
for (const p of ['measurements', 'progress', 'notes', 'photos', 'readiness']) {
  expect(`/clients/<чужой>/${p}`, await status(`/clients/${petr.client.id}/${p}`, anna.token), 403);
}
expect('/clients (весь список тренера)', await status('/clients', anna.token), 403);
expect('карточка чужого клиента', await status(`/clients/${petr.client.id}`, anna.token), 403);

console.log('клиент и СВОИ данные — должно открываться:');
for (const p of ['measurements', 'progress', 'notes', 'photos', 'readiness']) {
  expect(`/clients/<свой>/${p}`, await status(`/clients/${anna.client.id}/${p}`, anna.token), 200);
}

console.log('тренер видит обоих — заслон не должен ему мешать:');
expect('замеры Анны', await status(`/clients/${anna.client.id}/measurements`, coachToken), 200);
expect('замеры Петра', await status(`/clients/${petr.client.id}/measurements`, coachToken), 200);
expect('список клиентов', await status('/clients', coachToken), 200);

// Травмы и ограничения клиент теперь правит сам (анкета). Удаление живёт не под
// /clients — общий заслон его не видит, проверка в самом обработчике.
const send = async (method: string, path: string, token: string, body?: unknown) =>
  (await fetch(base + path, {
    method,
    headers: { authorization: `Bearer ${token}`, ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  })).status;
const petrInjury = await prisma.clientConstraint.create({
  data: { tenantId: tenant.id, clientId: petr.client.id, type: 'injury', description: 'Колено' },
});
console.log('травмы и ограничения:');
expect('клиент добавляет себе', await send('POST', `/clients/${anna.client.id}/constraints`, anna.token, { type: 'limitation', description: 'Болит плечо' }), 200);
expect('клиент добавляет чужому', await send('POST', `/clients/${petr.client.id}/constraints`, anna.token, { type: 'limitation', description: 'x' }), 403);
expect('клиент снимает чужую', await send('DELETE', `/constraints/${petrInjury.id}`, anna.token), 403);
expect('чужая осталась активной', (await prisma.clientConstraint.findUnique({ where: { id: petrInjury.id } }))?.active, true);
const annaInjury = await prisma.clientConstraint.findFirst({ where: { clientId: anna.client.id } });
expect('своя запись появилась', annaInjury != null, true);
if (annaInjury) {
  expect('клиент снимает свою', await send('DELETE', `/constraints/${annaInjury.id}`, anna.token), 200);
  expect('своя снята', (await prisma.clientConstraint.findUnique({ where: { id: annaInjury.id } }))?.active, false);
}
expect('тренер снимает у клиента', await send('DELETE', `/constraints/${petrInjury.id}`, coachToken), 200);

await prisma.tenant.delete({ where: { id: tenant.id } });
await prisma.user.deleteMany({ where: { id: { in: [coachUser.id, anna.user.id, petr.user.id] } } });
await prisma.$disconnect();

console.log(failed === 0 ? '\nКлиент видит только свои данные.' : `\nНе сошлось: ${failed}`);
process.exit(failed === 0 ? 0 : 1);
