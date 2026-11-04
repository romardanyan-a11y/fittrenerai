/**
 * Приглашение карточки, которую тренер завёл вручную, — на живой базе. Раньше клиент по общей
 * ссылке появлялся у тренера второй карточкой, а анкета, травмы и программа оставались в первой.
 * Теперь ссылка из карточки привязывает к Telegram человека именно её.
 *
 *   DATABASE_URL=postgresql://... pnpm --filter @fit/api exec tsx scripts/check-connect.ts
 *
 * ⚠️ Скрипт создаёт и удаляет свои записи — не запускайте на боевой базе.
 */
import { prisma } from '@fit/db';

process.env.NODE_ENV = 'development';
const PORT = 8790;
process.env.PORT = String(PORT);
process.env.TELEGRAM_BOT_TOKEN = 'local-fake-token';
delete process.env.MEDIA_CHAT_ID;
const realFetch = globalThis.fetch;
globalThis.fetch = (async (url: Parameters<typeof realFetch>[0], init?: RequestInit) => (String(url).startsWith('https://api.telegram.org/')
  ? new Response(JSON.stringify({ ok: true, result: { message_id: 1 } }), { headers: { 'content-type': 'application/json' } })
  : realFetch(url, init))) as typeof fetch;

const { issueToken } = await import('../src/auth.js');
const { attachClientByInvite } = await import('../src/telegram-bot.js');
await import('../src/server.js');
await new Promise((r) => setTimeout(r, 1500));
const base = `http://127.0.0.1:${PORT}`;

let failed = 0;
const expect = (label: string, actual: unknown, want: unknown) => {
  const okk = JSON.stringify(actual) === JSON.stringify(want);
  if (!okk) failed += 1;
  console.log(`  ${okk ? '✓' : '✗'} ${label}: ${JSON.stringify(actual)}${okk ? '' : ` (ожидали ${JSON.stringify(want)})`}`);
};
const call = async <T>(token: string, path: string) => {
  const r = await fetch(base + path, { headers: { authorization: `Bearer ${token}` } });
  return { status: r.status, json: (await r.json().catch(() => ({}))) as { data: T; error?: { code: string } } };
};
const stamp = Date.now() % 1_000_000;

const tenant = await prisma.tenant.create({ data: { name: 'Проверка подключения' } });
const coachUser = await prisma.user.create({ data: { displayName: 'Тренер' } });
await prisma.tenantMembership.create({ data: { tenantId: tenant.id, userId: coachUser.id, role: 'owner', status: 'active' } });
const coach = await prisma.coachProfile.create({ data: { tenantId: tenant.id, userId: coachUser.id } });
const coachToken = await issueToken({ userId: coachUser.id, tenantId: tenant.id, role: 'owner' });
// клиент заведён вручную: анкета и травма уже есть
const manual = await prisma.client.create({ data: { tenantId: tenant.id, coachId: coach.id, fullName: 'Мария Иванова', primaryGoal: 'Похудение' } });
await prisma.clientConstraint.create({ data: { tenantId: tenant.id, clientId: manual.id, type: 'injury', description: 'болит плечо' } });

type Inv = { connected: boolean; code?: string; deeplink?: string };
console.log('ссылка из карточки:');
const inv = (await call<Inv>(coachToken, `/clients/${manual.id}/invite`)).json.data;
expect('не подключена — есть ссылка «inv_c…» на бота', [inv.connected, inv.code?.startsWith('inv_c'), inv.deeplink?.endsWith(`?start=${inv.code}`), (inv.code?.length ?? 99) <= 64], [false, true, true, true]);

console.log('клиент открыл ссылку:');
const tgMaria = String(960_000_000 + stamp);
const res = await attachClientByInvite(inv.code!, tgMaria, 'Маша из Telegram');
const cards = await prisma.client.findMany({ where: { tenantId: tenant.id }, select: { id: true, fullName: true, userId: true, primaryGoal: true } });
const mariaUser = await prisma.user.findUnique({ where: { telegramUserId: tgMaria } });
expect('привязана та же карточка — без второй', [res?.clientId === manual.id, cards.length], [true, 1]);
expect('  имя от тренера, анкета и травма на месте', [cards[0]?.fullName, cards[0]?.primaryGoal, await prisma.clientConstraint.count({ where: { clientId: manual.id } })], ['Мария Иванова', 'Похудение', 1]);
expect('  карточка теперь её (Telegram)', cards[0]?.userId === mariaUser?.id, true);
expect('  повторный вход — та же карточка', (await attachClientByInvite(inv.code!, tgMaria, 'Маша'))?.clientId === manual.id, true);
expect('в карточке — «уже в приложении», ссылки нет', (await call<Inv>(coachToken, `/clients/${manual.id}/invite`)).json.data, { connected: true });

console.log('чужие и битые ссылки:');
const tgOther = String(961_000_000 + stamp);
const other = await attachClientByInvite(inv.code!, tgOther, 'Пересланная');
const otherUser = await prisma.user.findUnique({ where: { telegramUserId: tgOther } });
expect('пересланная ссылка: карточку Марии не забрать, второй карточки у тренера нет', [other, (await prisma.client.findUnique({ where: { id: manual.id } }))?.userId === mariaUser?.id, otherUser ? await prisma.client.count({ where: { tenantId: tenant.id, userId: otherUser.id } }) : 0], [null, true, 0]);
expect('подделанная подпись — не работает', await attachClientByInvite(`${inv.code!.slice(0, -3)}abc`, String(962_000_000 + stamp), 'Подделка'), null);
const mariaToken = await issueToken({ userId: mariaUser!.id, tenantId: tenant.id, role: 'client' });
expect('клиенту ссылки карточек не выдаются', (await call(mariaToken, `/clients/${manual.id}/invite`)).json.error?.code, 'FORBIDDEN');

await prisma.tenant.delete({ where: { id: tenant.id } });
await prisma.user.deleteMany({ where: { id: { in: [coachUser.id, mariaUser?.id ?? '-', otherUser?.id ?? '-'] } } });
await prisma.$disconnect();
console.log(failed === 0 ? '\nПодключение карточки работает.' : `\nНе сошлось: ${failed}`);
process.exit(failed === 0 ? 0 : 1);
