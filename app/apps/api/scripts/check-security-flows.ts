/**
 * Проверка без базы: настоящие ручки и логика (бот, вход на сайт, сессии, загрузки, удаление
 * аккаунта, права клиента) поверх хранилища в памяти. Postgres здесь нет: ограничения базы и
 * каскады не проверяются, для них есть check-connect, check-account и check-client-access.
 *
 *   pnpm check:security-flows
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { rowsOf, type Row } from './fake-prisma.js';

const media = fs.mkdtempSync(path.join(os.tmpdir(), 'flows-media-'));
Object.assign(process.env, {
  NODE_ENV: 'production', INVITE_SECRET: 'local-invite-secret', TELEGRAM_BOT_TOKEN: 'local-fake-token', TELEGRAM_BOT_USERNAME: 'FakeBot',
  TELEGRAM_API_BASE: 'http://telegram.fake', APP_URL: 'https://app.fake', MEDIA_DIR: media,
});
delete process.env.TELEGRAM_NEW_BOT_TOKEN;
delete process.env.YOOKASSA_SHOP_ID;
delete process.env.WEB_DIST;

// Telegram — подставной: только запоминаем, что бот отправил
const sent: Array<{ method: string; body: Row }> = [];
const realFetch = globalThis.fetch;
globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
  const m = /^http:\/\/telegram\.fake\/bot[^/]+\/(\w+)/.exec(String(url));
  if (!m) return realFetch(url, init);
  sent.push({ method: m[1]!, body: JSON.parse(String(init?.body ?? '{}')) });
  return new Response(JSON.stringify({ ok: true, result: {} }), { headers: { 'content-type': 'application/json' } });
}) as typeof fetch;

const { default: Fastify } = await import('fastify');
const { default: rateLimit } = await import('@fastify/rate-limit');
const { registerTelegram, makeInviteCode, requestAttach } = await import('../src/telegram-bot.js');
const { registerCoachLink } = await import('../src/coach-link.js');
const { registerWebLogin } = await import('../src/web-login.js');
const { registerFeatures } = await import('../src/features.js');
const { registerMedia } = await import('../src/media.js');
const { deletePersonalData } = await import('../src/account.js');
const { issueToken, resolveToken, extendToken, revokeToken } = await import('../src/auth.js');
const { saveMedia, openMedia } = await import('../src/storage.js');
const { makeClientInviteCode } = await import('../src/deeplink-code.js');
const { installErrorHandler } = await import('../src/security.js');

let failed = 0;
function expect(name: string, got: unknown, want: unknown) {
  const pass = JSON.stringify(got) === JSON.stringify(want);
  console.log(`${pass ? '  ok ' : ' FAIL'} ${name}${pass ? '' : ` — получили ${JSON.stringify(got)}, ждали ${JSON.stringify(want)}`}`);
  if (!pass) failed += 1;
}

const app = Fastify({ logger: false });
installErrorHandler(app);
await app.register(rateLimit, { max: 5000, timeWindow: '1 minute' });
registerTelegram(app);
registerCoachLink(app);
registerFeatures(app);
await registerMedia(app);
registerWebLogin(app, async ({ tgId }) => ({ sessionFor: tgId }));
await app.ready();

const SECRET = crypto.createHmac('sha256', process.env.INVITE_SECRET!).update('tg-webhook').digest('hex').slice(0, 48);
const hook = async (update: Row, secret: string | null = SECRET) => (await app.inject({
  method: 'POST', url: '/telegram/webhook', payload: update,
  headers: secret ? { 'x-telegram-bot-api-secret-token': secret } : {},
}));
const start = (tgId: number, param: string, secret?: string | null) =>
  hook({ update_id: 1, message: { message_id: 1, chat: { id: tgId }, from: { id: tgId, first_name: 'Человек' }, text: `/start ${param}` } }, secret);
const press = (tgId: number, data: string) =>
  hook({ update_id: 2, callback_query: { id: 'q', from: { id: tgId, first_name: 'Человек' }, data, message: { message_id: 5, chat: { id: tgId }, text: 'вопрос' } } });
const lastTo = (chat: number, method = 'sendMessage') => [...sent].reverse().find((s) => s.method === method && String(s.body.chat_id) === String(chat))?.body;
const buttons = (body: Row | undefined): Array<{ text: string; callback_data?: string; url?: string }> => (body?.reply_markup?.inline_keyboard ?? []).flat();

const db = (globalThis as Row).prisma;
async function mkCoach(name: string, tg: number) {
  const user = await db.user.create({ data: { telegramUserId: String(tg), displayName: name } });
  const tenant = await db.tenant.create({ data: { name: `${name} · Тренинг`, type: 'solo_coach' } });
  await db.tenantMembership.create({ data: { tenantId: tenant.id, userId: user.id, role: 'owner', status: 'active' } });
  const coach = await db.coachProfile.create({ data: { tenantId: tenant.id, userId: user.id, inviteVersion: 0 } });
  return { user, tenant, coach, code: makeInviteCode(coach.id) };
}
const statusIn = async (tenantId: string, userId: string) => (await db.tenantMembership.findFirst({ where: { tenantId, userId } }))?.status ?? null;
const cardIn = (tenantId: string, userId: string) => db.client.findFirst({ where: { tenantId, userId } });

const ilya = await mkCoach('Илья', 1001);
const mallory = await mkCoach('Незнакомец', 1002);

console.log('вебхук в production, настоящая ручка:');
{
  const before = rowsOf('client').length;
  const noSecret = await start(2001, ilya.code, null);
  expect('без секрета — отказ', [noSecret.statusCode, noSecret.json().error?.code], [403, 'FORBIDDEN']);
  expect('чужой секрет — отказ', (await start(2001, ilya.code, 'wrong')).statusCode, 403);
  expect('подделка никого не привязала', rowsOf('client').length, before);
}

console.log('новый человек по ссылке — сразу, без вопросов:');
const annaTg = 3001;
await start(annaTg, ilya.code);
const anna = await db.user.findUnique({ where: { telegramUserId: String(annaTg) } });
expect('Анна у Ильи', await statusIn(ilya.tenant.id, anna.id), 'active');
const annaCard = await cardIn(ilya.tenant.id, anna.id);
await db.client.update({ where: { id: annaCard.id }, data: { heightCm: 170, primaryGoal: 'Похудение', questionnaire: { injury: 'колено' } } });

console.log('чужая ссылка — вопрос в боте, до ответа ничего:');
{
  sent.length = 0;
  await start(annaTg, mallory.code);
  const q = lastTo(annaTg);
  expect('бот спрашивает «Перейти к тренеру X?» и про анкету', [String(q?.text).startsWith('Перейти к тренеру Незнакомец?'), String(q?.text).includes('Анкета будет передана')], [true, true]);
  expect('две кнопки', buttons(q).map((b) => b.text), ['Перейти', 'Остаться']);
  expect('Анна по-прежнему у Ильи', await statusIn(ilya.tenant.id, anna.id), 'active');
  expect('карточка не в архиве', (await db.client.findUnique({ where: { id: annaCard.id } })).status, 'active');
  expect('у незнакомца нет членства', await statusIn(mallory.tenant.id, anna.id), null);
  expect('у незнакомца нет карточки с анкетой', await cardIn(mallory.tenant.id, anna.id), null);
  expect('настоящему тренеру ничего не ушло', lastTo(1001), undefined);

  await press(annaTg, buttons(q).find((b) => b.text === 'Остаться')!.callback_data!);
  expect('«Остаться» — всё как было', [await statusIn(ilya.tenant.id, anna.id), await statusIn(mallory.tenant.id, anna.id)], ['active', null]);
  expect('чужой вход со start_param тоже спрашивает', (await requestAttach(mallory.code, String(annaTg), 'Анна')).status, 'confirm');
  expect('  и тоже ничего не меняет', [await statusIn(ilya.tenant.id, anna.id), await statusIn(mallory.tenant.id, anna.id)], ['active', null]);

  await press(annaTg, buttons(q).find((b) => b.text === 'Перейти')!.callback_data!);
  expect('«Перейти» — перешла, от прежнего ушла', [await statusIn(ilya.tenant.id, anna.id), await statusIn(mallory.tenant.id, anna.id)], ['left', 'active']);
  const moved = await cardIn(mallory.tenant.id, anna.id);
  expect('  анкета передана только теперь', [moved?.heightCm, moved?.primaryGoal], [170, 'Похудение']);
  expect('  прежнему тренеру — сообщение', String(lastTo(1001)?.text).includes('перешёл'), true);
  // обратно: кто ушёл сам, возвращается по ссылке, но тоже с вопросом
  await start(annaTg, ilya.code);
  const back = lastTo(annaTg);
  expect('вернуться к Илье — тоже вопрос', buttons(back).map((b) => b.text), ['Перейти', 'Остаться']);
  await press(annaTg, buttons(back)[0]!.callback_data!);
  expect('  вернулась', await statusIn(ilya.tenant.id, anna.id), 'active');
  sent.length = 0;
  await start(annaTg, ilya.code);
  expect('своя ссылка ещё раз — без вопроса', buttons(lastTo(annaTg)).some((b) => b.text === 'Перейти'), false);
}

console.log('сменить ссылку:');
{
  const token = await issueToken({ userId: ilya.user.id, tenantId: ilya.tenant.id, role: 'owner' });
  const auth = { authorization: `Bearer ${token}` };
  const first = (await app.inject({ url: '/telegram/invite', headers: auth })).json().data;
  expect('старая ссылка — та же, что раньше', first.code, ilya.code);
  const clientToken = await issueToken({ userId: anna.id, tenantId: ilya.tenant.id, role: 'client' });
  expect('клиенту менять нельзя', (await app.inject({ method: 'POST', url: '/telegram/invite/rotate', headers: { authorization: `Bearer ${clientToken}` } })).json().error?.code, 'FORBIDDEN');
  const next = (await app.inject({ method: 'POST', url: '/telegram/invite/rotate', headers: auth })).json().data;
  expect('новая ссылка и новый короткий код', [next.code !== first.code, next.spokenCode !== first.spokenCode, next.deeplink.endsWith(next.code)], [true, true, true]);
  expect('GET отдаёт новую', (await app.inject({ url: '/telegram/invite', headers: auth })).json().data.code, next.code);
  sent.length = 0;
  await start(3002, first.code);
  expect('по старой — отказ и понятный ответ', String(lastTo(3002)?.text).includes('не сработала'), true);
  expect('  человек никуда не привязан', rowsOf('tenantMembership').filter((m) => m.tenantId === ilya.tenant.id && rowsOf('user').find((u) => u.id === m.userId)?.telegramUserId === '3002').length, 0);
  expect('по старому короткому — нет', (await requestAttach(first.spokenCode, '3003', 'Кто-то')).status, 'failed');
  expect('по новой — да', (await requestAttach(next.code, '3004', 'Вера')).status, 'attached');
  expect('по новому короткому — да', (await requestAttach(next.spokenCode, '3005', 'Нина')).status, 'attached');
  expect('кто уже подключён, остаётся', await statusIn(ilya.tenant.id, anna.id), 'active');
  ilya.code = next.code;
}

console.log('удалённый тренером:');
{
  const token = await issueToken({ userId: ilya.user.id, tenantId: ilya.tenant.id, role: 'owner' });
  const res = await app.inject({ method: 'POST', url: `/clients/${annaCard.id}/remove`, headers: { authorization: `Bearer ${token}` } });
  expect('тренер удалил', res.json().data?.removed, true);
  expect('членство «удалён»', await statusIn(ilya.tenant.id, anna.id), 'removed');
  sent.length = 0;
  await start(annaTg, ilya.code);
  expect('по ссылке не вернулся', [await statusIn(ilya.tenant.id, anna.id), (await db.client.findUnique({ where: { id: annaCard.id } })).status], ['removed', 'archived']);
  expect('  ему объяснили', String(lastTo(annaTg)?.text).includes('Тренер завершил'), true);
  const ask = lastTo(1001);
  expect('  тренера спросили', buttons(ask).map((b) => b.text), ['Вернуть', 'Не надо']);
  sent.length = 0;
  await start(annaTg, ilya.code);
  expect('второй раз тренера не дёргаем', lastTo(1001), undefined);
  expect('  и ему за сутки второе сообщение не шлём', lastTo(annaTg), undefined);
  expect('вход с тем же кодом — тоже нет', (await requestAttach(ilya.code, String(annaTg), 'Анна', { consented: true })).status, 'removed');
  await press(1002, buttons(ask)[0]!.callback_data!);
  expect('чужой тренер кнопкой не вернёт', await statusIn(ilya.tenant.id, anna.id), 'removed');
  await press(1001, buttons(ask)[0]!.callback_data!);
  const invite = buttons(lastTo(annaTg)).find((b) => b.text === 'Подключиться');
  expect('тренер согласился — клиенту новая ссылка', invite?.url?.endsWith(ilya.code), true);
  expect('сам он ещё не подключён', await statusIn(ilya.tenant.id, anna.id), 'left');
  expect('теперь вернуться можно', (await requestAttach(ilya.code, String(annaTg), 'Анна', { consented: true })).status, 'attached');
}

console.log('карточка без Telegram, которую тренер удалил:');
{
  const token = await issueToken({ userId: ilya.user.id, tenantId: ilya.tenant.id, role: 'owner' });
  const card = await db.client.create({ data: { tenantId: ilya.tenant.id, coachId: ilya.coach.id, userId: null, fullName: 'Без Telegram', status: 'active' } });
  const code = makeClientInviteCode(card.id);
  await app.inject({ method: 'POST', url: `/clients/${card.id}/remove`, headers: { authorization: `Bearer ${token}` } });
  expect('в архиве', (await db.client.findUnique({ where: { id: card.id } })).status, 'archived');
  expect('старая ссылка не сработала', (await requestAttach(code, '3010', 'Новый')).status, 'failed');
  const after = await db.client.findUnique({ where: { id: card.id } });
  expect('  карточка осталась в архиве и ничья', [after.status, after.userId], ['archived', null]);
  const live = await db.client.create({ data: { tenantId: ilya.tenant.id, coachId: ilya.coach.id, userId: null, fullName: 'Ждёт', status: 'active' } });
  expect('действующая карточка привязывается как раньше', (await requestAttach(makeClientInviteCode(live.id), '3011', 'Ждёт')).status, 'attached');
}

console.log('вход на сайт:');
{
  const login = async () => (await app.inject({ method: 'POST', url: '/auth/web/start' })).json().data as { id: string; secret: string; code: string };
  const poll = async (l: { id: string; secret: string }) => (await app.inject({ method: 'POST', url: '/auth/web/poll', payload: { id: l.id, secret: l.secret } })).json().data;
  const tg = 4001;
  let l = await login();
  sent.length = 0;
  await start(tg, `login_${l.id}`);
  let msg = lastTo(tg);
  const codes = buttons(msg).filter((b) => /^\d{4}$/.test(b.text));
  expect('в боте три кода и «Это не я»', [codes.length, buttons(msg).at(-1)?.text], [3, 'Это не я']);
  expect('верный среди них, в тексте его нет', [codes.some((c) => c.text === l.code), String(msg?.text).includes(l.code)], [true, false]);
  await press(tg, codes.find((c) => c.text !== l.code)!.callback_data!);
  expect('неверный код отменяет вход', (await poll(l)).status, 'denied');
  await press(tg, codes.find((c) => c.text === l.code)!.callback_data!);
  expect('  верный после неверного уже не спасает', (await poll(l)).status, 'denied');
  l = await login();
  await start(tg, `login_${l.id}`);
  msg = lastTo(tg);
  expect('пока не выбран — ждём', (await poll(l)).status, 'pending');
  await press(tg, buttons(msg).find((b) => b.text === l.code)!.callback_data!);
  expect('верный код — вход', (await poll(l)).status, 'ok');
  expect('второй раз сессию не выдаём', (await poll(l)).status, 'used');
  l = await login();
  await start(tg, `login_${l.id}`);
  await press(tg, buttons(lastTo(tg)).find((b) => b.text === 'Это не я')!.callback_data!);
  expect('«Это не я» — отказ', (await poll(l)).status, 'denied');
}

console.log('токены сессий:');
{
  const sha = (s: string) => crypto.createHash('sha256').update(s).digest('hex');
  const p = { userId: 'u_s', tenantId: 't_s', role: 'client' };
  const token = await issueToken(p);
  const row = rowsOf('session').find((s) => s.userId === 'u_s');
  expect('в базе хеш, а не токен', [row?.token === token, row?.token === sha(token)], [false, true]);
  expect('по токену вход есть', (await resolveToken(`Bearer ${token}`))?.userId, 'u_s');
  expect('хеш из утёкшей базы за токен не сходит', await resolveToken(`Bearer ${row!.token}`), null);
  // сессия, переведённая миграцией: приложение держит старый токен, в базе его sha256
  const old = crypto.randomBytes(24).toString('hex');
  rowsOf('session').push({ id: 's_old', token: sha(old), userId: 'u_old', tenantId: 't', role: 'client', expiresAt: new Date(Date.now() + 86_400_000) });
  expect('после миграции старый токен работает', (await resolveToken(old))?.userId, 'u_old');
  // выдан старым процессом уже после миграции
  const late = crypto.randomBytes(24).toString('hex');
  rowsOf('session').push({ id: 's_late', token: late, userId: 'u_late', tenantId: 't', role: 'client', expiresAt: new Date(Date.now() + 86_400_000) });
  expect('токен «между» — работает', (await resolveToken(late))?.userId, 'u_late');
  expect('  и переведён на хеш', rowsOf('session').find((s) => s.id === 's_late')?.token, sha(late));
  // продление
  const soon = crypto.randomBytes(24).toString('hex');
  rowsOf('session').push({ id: 's_soon', token: sha(soon), userId: 'u_soon', tenantId: 't', role: 'client', expiresAt: new Date(Date.now() + 86_400_000) });
  await extendToken(soon);
  expect('сессия сайта продлевается', rowsOf('session').find((s) => s.id === 's_soon')!.expiresAt.getTime() > Date.now() + 20 * 86_400_000, true);
  await revokeToken(`Bearer ${token}`);
  expect('выход закрывает вход', await resolveToken(`Bearer ${token}`), null);
  rowsOf('session').push({ id: 's_gone', token: sha('x'.repeat(48)), userId: 'u', tenantId: 't', role: 'client', expiresAt: new Date(Date.now() - 1000) });
  expect('просроченная не пускает', await resolveToken('x'.repeat(48)), null);
}

const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 7)]);
function multipart(buf: Buffer) {
  const boundary = '----flows';
  const payload = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="a.jpg"\r\nContent-Type: image/jpeg\r\n\r\n`),
    buf,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  return { payload, headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } };
}

console.log('загрузки:');
{
  const guest = await issueToken({ userId: 'u_guest', tenantId: '', role: 'guest' });
  const up = async (token: string, url: string) => {
    const m = multipart(JPEG);
    return (await app.inject({ method: 'POST', url, payload: m.payload, headers: { ...m.headers, authorization: `Bearer ${token}` } })).json();
  };
  expect('гостю аватар нельзя', (await up(guest, '/me/avatar')).error?.code, 'FORBIDDEN');
  expect('гостю открытку в историю нельзя', (await up(guest, '/me/report-card?story=1')).error?.code, 'FORBIDDEN');
  const u = await db.user.create({ data: { telegramUserId: '5001', displayName: 'Загрузчик' } });
  const token = await issueToken({ userId: u.id, tenantId: ilya.tenant.id, role: 'coach' });
  const results: Array<string | null> = [];
  for (let i = 0; i < 11; i += 1) results.push((await up(token, '/me/avatar')).error?.code ?? null);
  expect('10 в минуту проходят', results.slice(0, 10).every((r) => r === null), true);
  expect('11-я — отказ', results[10], 'RATE_LIMITED');
}

console.log('права клиента на записи тренера:');
{
  const tenantId = ilya.tenant.id;
  const clientUser = await db.user.create({ data: { telegramUserId: '6001', displayName: 'Клиент' } });
  const card = await db.client.create({ data: { tenantId, coachId: ilya.coach.id, userId: clientUser.id, fullName: 'Клиент', status: 'active' } });
  const client = await issueToken({ userId: clientUser.id, tenantId, role: 'client' });
  const coach = await issueToken({ userId: ilya.user.id, tenantId, role: 'owner' });
  const call = async (token: string, method: 'POST' | 'PATCH' | 'DELETE', url: string, payload?: Row) =>
    (await app.inject({ method, url, payload: payload ?? {}, headers: { authorization: `Bearer ${token}` } })).json().error?.code ?? null;
  const url = `/clients/${card.id}`;
  const pkg = { totalSessions: 10, priceRub: 1000 };
  const when = { scheduledAt: new Date(Date.now() + 86_400_000).toISOString(), title: 'Тренировка' };
  const weeks = { weeks: [{ week: 1, days: [] }] };
  expect('клиент: продать себе пакет — нет', await call(client, 'POST', `${url}/packages`, pkg), 'FORBIDDEN');
  expect('клиент: запись в расписание тренера — нет', await call(client, 'POST', `${url}/schedule`, when), 'FORBIDDEN');
  expect('тренер: пакет — проходит заслон', (await call(coach, 'POST', `${url}/packages`, pkg)) !== 'FORBIDDEN', true);
  expect('тренер: расписание — проходит заслон', (await call(coach, 'POST', `${url}/schedule`, when)) !== 'FORBIDDEN', true);

  const program = await db.clientProgram.create({ data: { tenantId, clientId: card.id, templateKey: 'x', title: 'От тренера', plan: [], meta: null } });
  expect('клиент: заменить программу тренера — нет', await call(client, 'POST', `${url}/program`, { templateKey: 'x' }), 'FORBIDDEN');
  expect('клиент: переписать программу тренера — нет', await call(client, 'PATCH', `${url}/program`, weeks), 'FORBIDDEN');
  expect('клиент: удалить программу тренера — нет', await call(client, 'DELETE', `${url}/program`), 'FORBIDDEN');
  expect('программа тренера на месте', rowsOf('clientProgram').some((p) => p.id === program.id), true);
  expect('тренер: править — проходит заслон', (await call(coach, 'PATCH', `${url}/program`, weeks)) !== 'FORBIDDEN', true);

  await db.clientProgram.update({ where: { id: program.id }, data: { meta: { by: 'client' } } });
  expect('клиент: своя программа — править можно', (await call(client, 'PATCH', `${url}/program`, weeks)) !== 'FORBIDDEN', true);
  expect('клиент: своя программа — удалить можно', (await call(client, 'DELETE', `${url}/program`)) !== 'FORBIDDEN', true);
}

console.log('удаление аккаунта:');
{
  const u = await db.user.create({ data: { telegramUserId: '7001', displayName: 'Уходит', avatarFileId: null } });
  const self = await db.tenant.create({ data: { name: 'Уходит · Сам', type: 'self' } });
  await db.tenantMembership.create({ data: { tenantId: self.id, userId: u.id, role: 'owner', status: 'active' } });
  const card = await db.client.create({ data: { tenantId: self.id, coachId: null, userId: u.id, fullName: 'Уходит' } });
  const photo = await saveMedia(JPEG, 'image');
  const meal = await saveMedia(JPEG, 'image');
  const avatar = await saveMedia(JPEG, 'image');
  const video = await saveMedia(Buffer.concat([Buffer.alloc(4), Buffer.from('ftypisom'), Buffer.alloc(32)]), 'video');
  const shared = await saveMedia(JPEG, 'image');
  await db.user.update({ where: { id: u.id }, data: { avatarFileId: avatar } });
  await db.progressPhoto.create({ data: { tenantId: self.id, clientId: card.id, telegramFileId: photo } });
  await db.mealPhoto.create({ data: { tenantId: self.id, clientId: card.id, telegramFileId: meal } });
  await db.workoutSetMedia.create({ data: { tenantId: self.id, clientId: card.id, telegramFileId: video } });
  await db.progressPhoto.create({ data: { tenantId: self.id, clientId: card.id, telegramFileId: shared } });
  // тот же файл стоит у чужой записи: его стирать нельзя
  await db.progressPhoto.create({ data: { tenantId: 'other', clientId: 'other', telegramFileId: shared } });
  await db.productEvent.create({ data: { userId: u.id, name: 'screen', props: {} } });
  await db.productEvent.create({ data: { userId: 'someone-else', name: 'screen', props: {} } });
  await db.webLogin.create({ data: { id: 'w1', telegramUserId: '7001', code: '1111', secretHash: 'x', status: 'used', displayName: 'Уходит', expiresAt: new Date() } });
  await db.webLogin.create({ data: { id: 'w2', telegramUserId: '7002', code: '2222', secretHash: 'x', status: 'used', expiresAt: new Date() } });

  await deletePersonalData(u.id);
  expect('история действий стёрта, чужая на месте', rowsOf('productEvent').filter((e) => e.name === 'screen').map((e) => e.userId), ['someone-else']);
  expect('входы на сайт стёрты, чужие на месте', rowsOf('webLogin').filter((w) => ['w1', 'w2'].includes(w.id)).map((w) => w.id), ['w2']);
  expect('файлы стёрты сразу', [await openMedia(photo), await openMedia(meal), await openMedia(avatar), await openMedia(video)], [null, null, null, null]);
  expect('файл, который нужен другому, цел', Boolean(await openMedia(shared)), true);
}

await app.close();
fs.rmSync(media, { recursive: true, force: true });
console.log(failed === 0 ? '\nВсё сошлось.' : `\nНе сошлось: ${failed}`);
process.exit(failed === 0 ? 0 : 1);
