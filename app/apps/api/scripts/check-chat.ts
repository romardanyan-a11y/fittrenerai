/**
 * Переписка клиента с тренером — на живой базе, с подменённым Telegram.
 *
 * Суть в цепочке «сообщение в приложении → копия в Telegram → ответ свайпом в Telegram →
 * та же переписка», и в том, что клиент не дотягивается до чужой переписки. Наружу ничего
 * не уходит: запросы к Telegram перехватываются и записываются.
 *
 *   DATABASE_URL=postgresql://... pnpm --filter @fit/db exec prisma migrate deploy
 *   DATABASE_URL=postgresql://... pnpm --filter @fit/api exec tsx scripts/check-chat.ts
 *
 * ⚠️ Скрипт создаёт и удаляет свои записи — не запускайте на боевой базе.
 */
import { prisma } from '@fit/db';
import { issueToken } from '../src/auth.js';

type Json = Record<string, unknown>;
const tg: Array<{ method: string; body: Json; id: number }> = [];
let nextId = 500;
const realFetch = globalThis.fetch;
globalThis.fetch = (async (url: Parameters<typeof realFetch>[0], init?: RequestInit) => {
  const u = String(url);
  if (u.startsWith('https://api.telegram.org/')) {
    const method = u.split('/').pop()!;
    const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as Json) : {};
    nextId += 1;
    tg.push({ method, body, id: nextId });
    return new Response(JSON.stringify({ ok: true, result: { message_id: nextId } }), { headers: { 'content-type': 'application/json' } });
  }
  return realFetch(url, init);
}) as typeof fetch;

process.env.NODE_ENV = 'development';
const PORT = 8797;
process.env.PORT = String(PORT);
// ненастоящий токен: всё, что ушло бы в Telegram, перехвачено выше
process.env.TELEGRAM_BOT_TOKEN = 'local-fake-token';
delete process.env.MEDIA_CHAT_ID;
delete process.env.ANTHROPIC_API_KEY;

await import('../src/server.js');
await new Promise((r) => setTimeout(r, 1500));
const base = `http://127.0.0.1:${PORT}`;

const stamp = Date.now() % 1_000_000;
const tgCoach = 920_000_000 + stamp;
const tgAnna = tgCoach + 1;
const tgPetr = tgCoach + 2;
const tgStranger = tgCoach + 3;

const tenant = await prisma.tenant.create({ data: { name: 'Проверка переписки' } });
const coachUser = await prisma.user.create({ data: { displayName: 'Илья', telegramUserId: String(tgCoach) } });
await prisma.tenantMembership.create({ data: { tenantId: tenant.id, userId: coachUser.id, role: 'owner', status: 'active' } });
const coach = await prisma.coachProfile.create({ data: { tenantId: tenant.id, userId: coachUser.id } });
const mkClient = async (name: string, tgId: number) => {
  const user = await prisma.user.create({ data: { displayName: name, telegramUserId: String(tgId) } });
  await prisma.tenantMembership.create({ data: { tenantId: tenant.id, userId: user.id, role: 'client', status: 'active' } });
  const client = await prisma.client.create({ data: { tenantId: tenant.id, coachId: coach.id, userId: user.id, fullName: name } });
  const token = await issueToken({ userId: user.id, tenantId: tenant.id, role: 'client' });
  return { user, client, token };
};
const anna = await mkClient('Анна', tgAnna);
const petr = await mkClient('Пётр', tgPetr);
const stranger = await prisma.user.create({ data: { displayName: 'Чужой', telegramUserId: String(tgStranger) } });
const coachToken = await issueToken({ userId: coachUser.id, tenantId: tenant.id, role: 'owner' });

let failed = 0;
const expect = (label: string, actual: unknown, want: unknown) => {
  const okk = JSON.stringify(actual) === JSON.stringify(want);
  if (!okk) failed += 1;
  console.log(`  ${okk ? '✓' : '✗'} ${label}: ${JSON.stringify(actual)}${okk ? '' : ` (ожидали ${JSON.stringify(want)})`}`);
};
const call = async (token: string, method: string, path: string, body?: Json) => {
  const r = await fetch(base + path, {
    method,
    headers: { authorization: `Bearer ${token}`, ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: r.status, json: (await r.json().catch(() => ({}))) as { error?: { code?: string }; data?: Json & { messages?: Json[]; message?: Json; byClient?: Record<string, number>; last?: Json | null; total?: number; delivered?: boolean } } };
};
const hook = async (update: Json) => {
  const r = await fetch(`${base}/telegram/webhook`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ update_id: 1, ...update }) });
  return ((await r.json()) as { data?: { handled?: string } }).data?.handled;
};
const textMsg = (fromId: number, text: string, replyTo?: number) => ({
  message: { message_id: 9000 + tg.length, chat: { id: fromId }, from: { id: fromId, first_name: 'X' }, text, ...(replyTo ? { reply_to_message: { message_id: replyTo } } : {}) },
});
const lastTo = (chatId: number) => [...tg].reverse().find((t) => t.method === 'sendMessage' && String(t.body.chat_id) === String(chatId));
const annaPath = `/clients/${anna.client.id}/chat`;

console.log('тренер пишет в приложении:');
const sent = await call(coachToken, 'POST', annaPath, { text: 'Анна, как плечо?' });
expect('сохранено', sent.json.data?.message?.text, 'Анна, как плечо?');
expect('  своё — справа', sent.json.data?.message?.mine, true);
expect('  дошло в Telegram', sent.json.data?.delivered, true);
const toAnna = lastTo(tgAnna);
expect('  копия Анне с именем тренера', String(toAnna?.body.text).startsWith('💬 Илья:'), true);
expect('  кнопка ведёт в переписку', JSON.stringify(toAnna?.body.reply_markup).includes('chat=1'), true);
expect('  номер копии запомнен', (await prisma.chatMessage.findFirst({ where: { clientId: anna.client.id } }))?.tgMessageId, toAnna?.id);

console.log('клиент читает и отвечает:');
const unread0 = await call(anna.token, 'GET', '/chat/unread');
expect('у Анны новое', unread0.json.data?.byClient?.[anna.client.id], 1);
expect('  и последнее от тренера для главной', unread0.json.data?.last?.text, 'Анна, как плечо?');
const read = await call(anna.token, 'GET', annaPath);
expect('Анна видит сообщение тренера слева', read.json.data?.messages?.map((m) => [m.author, m.mine]), [['coach', false]]);
expect('  открыла — прочитано', (await call(anna.token, 'GET', '/chat/unread')).json.data?.total, 0);
const reply = await call(anna.token, 'POST', annaPath, { text: 'Чуть тянет' });
expect('ответ Анны сохранён', reply.json.data?.message?.author, 'client');
const toCoach = lastTo(tgCoach);
expect('  тренеру в Telegram', String(toCoach?.body.text).startsWith('💬 Анна:'), true);
expect('  кнопка — в карточку клиента', JSON.stringify(toCoach?.body.reply_markup).includes(`/clients/${anna.client.id}?tab=notes`), true);
expect('у тренера новое по Анне', (await call(coachToken, 'GET', '/chat/unread')).json.data?.byClient?.[anna.client.id], 1);
expect('  тренер видит отметку «прочитано» у своего', (await call(coachToken, 'GET', annaPath)).json.data?.messages?.[0]?.read, true);

console.log('чужая переписка:');
expect('Пётр не читает переписку Анны', (await call(petr.token, 'GET', annaPath)).status, 403);
expect('  и не пишет в неё', (await call(petr.token, 'POST', annaPath, { text: 'привет' })).status, 403);
expect('  в его непрочитанном — только своё', Object.keys((await call(petr.token, 'GET', '/chat/unread')).json.data?.byClient ?? {}), []);
expect('пустое не отправить', (await call(anna.token, 'POST', annaPath, { text: '   ' })).json.error?.code, 'BAD_REQUEST');

console.log('ответ свайпом в Telegram:');
expect('Анна отвечает на копию — переписка', await hook(textMsg(tgAnna, 'Сегодня в 19:00 буду', toAnna!.id)), 'text');
const annaThread = await prisma.chatMessage.findMany({ where: { clientId: anna.client.id }, orderBy: { createdAt: 'asc' } });
expect('  легло в переписку Анны от неё', annaThread.map((m) => [m.author, m.text]).at(-1), ['client', 'Сегодня в 19:00 буду']);
expect('  тренеру пришла копия', String(lastTo(tgCoach)?.body.text).includes('Сегодня в 19:00 буду'), true);
expect('  Анне — отметка реакцией', [...tg].reverse().find((t) => t.method === 'setMessageReaction')?.body.chat_id, tgAnna);
const coachCopy = lastTo(tgCoach)!;
expect('тренер отвечает на копию — в переписку Анны', await hook(textMsg(tgCoach, 'Отлично, жду', coachCopy.id)), 'text');
expect('  от тренера', (await prisma.chatMessage.findFirst({ where: { clientId: anna.client.id }, orderBy: { createdAt: 'desc' } }))?.author, 'coach');
expect('  Анне пришла копия', String(lastTo(tgAnna)?.body.text).includes('Отлично, жду'), true);
const before = await prisma.chatMessage.count({ where: { clientId: anna.client.id } });
expect('Пётр отвечает на номер чужой копии — не в переписку Анны', await hook(textMsg(tgPetr, 'я тоже', toAnna!.id)), 'text');
expect('  у Анны не прибавилось', await prisma.chatMessage.count({ where: { clientId: anna.client.id } }), before);
expect('  легло в его переписку', (await prisma.chatMessage.findFirst({ where: { clientId: petr.client.id } }))?.text, 'я тоже');
expect('просто текст тренера без ответа — не наше', await hook(textMsg(tgCoach, 'привет боту')), 'ignored');
expect('незнакомый — не наше', await hook(textMsg(tgStranger, 'кто здесь')), 'ignored');
expect('команды не трогаем', await hook(textMsg(tgAnna, '/help')), 'ignored');

console.log('заметка «Сообщение клиенту»:');
const note = await call(coachToken, 'POST', `/clients/${anna.client.id}/notes`, { text: 'Не забудь воду', toClient: true });
expect('дошло', note.json.data?.delivered, true);
const last = await prisma.chatMessage.findFirst({ where: { clientId: anna.client.id }, orderBy: { createdAt: 'desc' } });
expect('  легло в переписку', [last?.author, last?.text], ['coach', 'Не забудь воду']);
expect('  с номером копии — ответ свайпом найдёт', last?.tgMessageId, lastTo(tgAnna)?.id);
const privateNote = await call(coachToken, 'POST', `/clients/${anna.client.id}/notes`, { text: 'для себя', toClient: false });
expect('личная заметка в переписку не попала', [privateNote.status, await prisma.chatMessage.count({ where: { clientId: anna.client.id, text: 'для себя' } })], [200, 0]);

await prisma.tenant.delete({ where: { id: tenant.id } });
await prisma.user.deleteMany({ where: { id: { in: [coachUser.id, anna.user.id, petr.user.id, stranger.id] } } });
await prisma.$disconnect();

console.log(failed === 0 ? '\nПереписка с тренером работает.' : `\nНе сошлось: ${failed}`);
process.exit(failed === 0 ? 0 : 1);
