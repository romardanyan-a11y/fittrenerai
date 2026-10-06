/**
 * Рецепты тренера — на живой базе: тренер пишет, его клиенты читают, чужой тренер не видит,
 * клиент не может ни добавить, ни поправить; неизвестный продукт не пройдёт.
 *
 *   DATABASE_URL=postgresql://... pnpm --filter @fit/api exec tsx scripts/check-coach-recipes.ts
 *
 * ⚠️ Скрипт создаёт и удаляет свои записи — не запускайте на боевой базе.
 */
import { prisma } from '@fit/db';
import { issueToken } from '../src/auth.js';

process.env.NODE_ENV = 'development';
const PORT = 8793;
process.env.PORT = String(PORT);
process.env.TELEGRAM_BOT_TOKEN = 'local-fake-token';
delete process.env.MEDIA_CHAT_ID;
delete process.env.ANTHROPIC_API_KEY;

await import('../src/server.js');
await new Promise((r) => setTimeout(r, 1500));
const base = `http://127.0.0.1:${PORT}`;

const mkTenant = async (name: string) => {
  const tenant = await prisma.tenant.create({ data: { name } });
  const coachUser = await prisma.user.create({ data: { displayName: `Тренер ${name}` } });
  await prisma.tenantMembership.create({ data: { tenantId: tenant.id, userId: coachUser.id, role: 'owner', status: 'active' } });
  const coach = await prisma.coachProfile.create({ data: { tenantId: tenant.id, userId: coachUser.id } });
  return { tenant, coachUser, coach, token: await issueToken({ userId: coachUser.id, tenantId: tenant.id, role: 'owner' }) };
};
const a = await mkTenant('А');
const b = await mkTenant('Б');
const clientUser = await prisma.user.create({ data: { displayName: 'Анна' } });
await prisma.tenantMembership.create({ data: { tenantId: a.tenant.id, userId: clientUser.id, role: 'client', status: 'active' } });
await prisma.client.create({ data: { tenantId: a.tenant.id, coachId: a.coach.id, userId: clientUser.id, fullName: 'Анна' } });
const clientToken = await issueToken({ userId: clientUser.id, tenantId: a.tenant.id, role: 'client' });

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
type R = { id: string; title: string; items: [string, number][] };
const recipe = { title: 'Курица с булгуром', meals: ['lunch', 'dinner'], minutes: 25, servings: 2, items: [['chicken_breast', 300], ['bulgur', 140]], steps: ['Отвари булгур.', 'Обжарь курицу.'] };

console.log('тренер:');
const created = await call<R>(a.token, 'POST', '/recipes/coach', recipe);
expect('добавил', created.data?.title, 'Курица с булгуром');
expect('неизвестный продукт — нельзя', (await call(a.token, 'POST', '/recipes/coach', { ...recipe, items: [['unicorn', 100]] })).error?.code, 'BAD_REQUEST');
const edited = await call<R>(a.token, 'PUT', `/recipes/coach/${created.data.id}`, { ...recipe, title: 'Курица с булгуром и овощами' });
expect('поправил', edited.data?.title, 'Курица с булгуром и овощами');

console.log('клиент:');
const seen = await call<{ recipes: R[]; canEdit: boolean }>(clientToken, 'GET', '/recipes/coach');
expect('видит рецепт тренера', seen.data.recipes.map((r) => r.title), ['Курица с булгуром и овощами']);
expect('  править не может', seen.data.canEdit, false);
expect('  добавить не может', (await call(clientToken, 'POST', '/recipes/coach', recipe)).error?.code, 'FORBIDDEN');
expect('  удалить не может', (await call(clientToken, 'DELETE', `/recipes/coach/${created.data.id}`)).error?.code, 'FORBIDDEN');

console.log('чужой тренер:');
expect('не видит', (await call<{ recipes: R[] }>(b.token, 'GET', '/recipes/coach')).data.recipes.length, 0);
expect('не правит', (await call(b.token, 'PUT', `/recipes/coach/${created.data.id}`, recipe)).error?.code, 'RECIPE_NOT_FOUND');
expect('не удаляет', (await call(b.token, 'DELETE', `/recipes/coach/${created.data.id}`)).error?.code, 'RECIPE_NOT_FOUND');
expect('тренер удалил свой', (await call<{ deleted: boolean }>(a.token, 'DELETE', `/recipes/coach/${created.data.id}`)).data?.deleted, true);

await prisma.coachRecipe.deleteMany({ where: { tenantId: { in: [a.tenant.id, b.tenant.id] } } });
await prisma.tenant.deleteMany({ where: { id: { in: [a.tenant.id, b.tenant.id] } } });
await prisma.user.deleteMany({ where: { id: { in: [a.coachUser.id, b.coachUser.id, clientUser.id] } } });
await prisma.$disconnect();
console.log(failed === 0 ? '\nРецепты тренера работают.' : `\nНе сошлось: ${failed}`);
process.exit(failed === 0 ? 0 : 1);
