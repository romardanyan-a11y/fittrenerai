/**
 * «Позови друга» у занимающегося сам (referral.ts) на живой базе:
 *  - ссылка fr_ подписана: битый код и само-приглашение не считаются;
 *  - новый человек по ссылке — привязка «ждёт», источник «friend»;
 *  - первая тренировка друга — месяц Setly Pro обоим, по сообщению каждому, ровно один раз;
 *  - позвал клиент тренера (не занимается сам) — только источник, без награды;
 *  - друг, ставший клиентом тренера, награды не получает.
 *
 *   DATABASE_URL=postgresql://... pnpm --filter @fit/api exec tsx scripts/check-friend-invite.ts
 *
 * ⚠️ Скрипт создаёт и удаляет свои записи — не запускайте на боевой базе.
 */
import { prisma } from '@fit/db';

const sent: Array<{ chat_id: unknown; text: string }> = [];
const realFetch = globalThis.fetch;
globalThis.fetch = (async (url: Parameters<typeof realFetch>[0], init?: RequestInit) => {
  if (String(url).includes('api.telegram.org')) {
    const b = JSON.parse(String(init?.body ?? '{}')) as { chat_id: unknown; text: string };
    sent.push({ chat_id: b.chat_id, text: b.text ?? '' });
    return new Response(JSON.stringify({ ok: true, result: { message_id: 1 } }), { headers: { 'content-type': 'application/json' } });
  }
  return realFetch(url, init);
}) as typeof fetch;
process.env.TELEGRAM_BOT_TOKEN ||= 'test-token';

const { makeFriendCode, noteFriendInvite, rewardFriendOnWorkout } = await import('../src/referral.js');
const { sourceFrom } = await import('../src/analytics.js');

let failed = 0;
const expect = (label: string, actual: unknown, want: unknown) => {
  const okk = JSON.stringify(actual) === JSON.stringify(want);
  if (!okk) failed += 1;
  console.log(`  ${okk ? '✓' : '✗'} ${label}: ${JSON.stringify(actual)}${okk ? '' : ` (ожидали ${JSON.stringify(want)})`}`);
};

const tag = `fr-${Date.now()}`;
const users: string[] = [];
const tenants: string[] = [];
const mkUser = async (k: string) => {
  const u = await prisma.user.create({ data: { displayName: `Тест ${k}`, telegramUserId: `${tag}-${k}` } });
  users.push(u.id);
  return u;
};
const mkTenant = async (userId: string, type: string, role = 'owner') => {
  const t = await prisma.tenant.create({ data: { name: `${tag}-${type}`, type } });
  tenants.push(t.id);
  await prisma.tenantMembership.create({ data: { tenantId: t.id, userId, role, status: 'active' } });
  return t.id;
};
const proUntil = async (tenantId: string) => {
  const s = await prisma.subscription.findFirst({ where: { tenantId, status: 'active' } });
  return s ? [s.planCode, Math.round(((s.currentPeriodEnd?.getTime() ?? 0) - Date.now()) / 86_400_000) >= 27] : null;
};

try {
  console.log('ссылка:');
  const anna = await mkUser('anna');
  const annaSelf = await mkTenant(anna.id, 'self');
  const code = makeFriendCode(anna.id);
  expect('код fr_ → источник «friend»', [code.startsWith('fr_'), sourceFrom(code)], [true, 'friend']);
  const stranger = await mkUser('stranger');
  expect('битый код — не считается', await noteFriendInvite(`${code.slice(0, -2)}xx`, stranger.id), false);
  expect('сам себя — не считается', await noteFriendInvite(code, anna.id), false);

  console.log('друг пришёл и потренировался:');
  const boris = await mkUser('boris');
  expect('привязка заведена', await noteFriendInvite(code, boris.id), true);
  expect('второй раз — нет', await noteFriendInvite(code, boris.id), false);
  expect('без своего зала (ещё не выбрал «Занимаюсь сам») — награды нет', await rewardFriendOnWorkout(boris.id), false);
  const borisSelf = await mkTenant(boris.id, 'self');
  sent.length = 0;
  expect('первая тренировка — награда', await rewardFriendOnWorkout(boris.id), true);
  expect('Анне — месяц Setly Pro', await proUntil(annaSelf), ['self_pro', true]);
  expect('Борису — месяц Setly Pro', await proUntil(borisSelf), ['self_pro', true]);
  expect('сообщения обоим', sent.map((s) => s.chat_id).sort(), [`${tag}-anna`, `${tag}-boris`]);
  expect('вторая тренировка — без второй награды', await rewardFriendOnWorkout(boris.id), false);

  console.log('позвал клиент тренера:');
  const vera = await mkUser('vera');
  await mkTenant(vera.id, 'solo_coach', 'client');
  const gleb = await mkUser('gleb');
  expect('у клиента тренера ссылка лишь подписывает источник — привязки нет', await noteFriendInvite(makeFriendCode(vera.id), gleb.id), false);

  console.log('друг стал клиентом тренера:');
  const dima = await mkUser('dima');
  await noteFriendInvite(code, dima.id);
  await mkTenant(dima.id, 'solo_coach', 'client');
  expect('награды нет — Setly Pro ему не нужен', await rewardFriendOnWorkout(dima.id), false);
} finally {
  await prisma.productEvent.deleteMany({ where: { userId: { in: users } } });
  await prisma.referral.deleteMany({ where: { OR: [{ referrerUserId: { in: users } }, { invitedUserId: { in: users } }] } });
  await prisma.subscription.deleteMany({ where: { tenantId: { in: tenants } } });
  await prisma.tenantMembership.deleteMany({ where: { tenantId: { in: tenants } } });
  await prisma.tenant.deleteMany({ where: { id: { in: tenants } } });
  await prisma.user.deleteMany({ where: { id: { in: users } } });
  await prisma.$disconnect();
}
console.log(failed ? `\nОшибок: ${failed}` : '\n«Позови друга» работает как задумано.');
process.exit(failed ? 1 : 0);
