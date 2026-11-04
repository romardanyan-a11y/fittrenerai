/**
 * Проверка без базы: запускается настоящий server.ts поверх хранилища в памяти, запросы идут по
 * настоящему порту. Смотрим то, что держится на сборке целиком: заслон подключён, заголовки стоят,
 * вход и сжатое тело работают на новой версии Fastify, старых ручек почты нет.
 *
 *   pnpm check:server
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import { gzipSync } from 'node:zlib';
import { rowsOf } from './fake-prisma.js';

const PORT = 8817;
Object.assign(process.env, {
  NODE_ENV: 'test', PORT: String(PORT), HOST: '127.0.0.1', INVITE_SECRET: 'local-invite-secret', TELEGRAM_BOT_TOKEN: 'local-fake-token',
  TELEGRAM_BOT_USERNAME: 'FakeBot', TELEGRAM_API_BASE: 'http://telegram.fake', TRUST_PROXY: '1',
});
for (const k of ['TELEGRAM_NEW_BOT_TOKEN', 'WEB_DIST', 'YOOKASSA_SHOP_ID', 'TELEGRAM_WEBHOOK_URL', 'RENDER_EXTERNAL_URL', 'DATABASE_URL']) delete process.env[k];

const sent: Array<{ method: string; body: Record<string, any> }> = [];
let telegramDelayMs = 0;
const realFetch = globalThis.fetch;
globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
  const m = /^http:\/\/telegram\.fake\/bot[^/]+\/(\w+)/.exec(String(url));
  if (!m) return realFetch(url, init);
  sent.push({ method: m[1]!, body: JSON.parse(String(init?.body ?? '{}')) });
  if (telegramDelayMs) await new Promise((r) => setTimeout(r, telegramDelayMs));
  return new Response(JSON.stringify({ ok: true, result: {} }), { headers: { 'content-type': 'application/json' } });
}) as typeof fetch;

await import('../src/server.js');
const { issueToken } = await import('../src/auth.js');
const { makeInviteCode } = await import('../src/telegram-bot.js');
const db = (globalThis as Record<string, any>).prisma;

let failed = 0;
function expect(name: string, got: unknown, want: unknown) {
  const pass = JSON.stringify(got) === JSON.stringify(want);
  console.log(`${pass ? '  ok ' : ' FAIL'} ${name}${pass ? '' : ` — получили ${JSON.stringify(got)}, ждали ${JSON.stringify(want)}`}`);
  if (!pass) failed += 1;
}

const BASE = `http://127.0.0.1:${PORT}`;
for (let i = 0; i < 50; i += 1) {
  if (await realFetch(`${BASE}/health`).then((r) => r.ok).catch(() => false)) break;
  await new Promise((r) => setTimeout(r, 100));
}

const user = await db.user.create({ data: { telegramUserId: '111', displayName: 'Анна' } });
const coachUser = await db.user.create({ data: { telegramUserId: '222', displayName: 'Илья' } });
const otherCoachUser = await db.user.create({ data: { telegramUserId: '333', displayName: 'Незнакомец' } });
const tenant = await db.tenant.create({ data: { name: 'Илья · Тренинг', type: 'solo_coach' } });
const otherTenant = await db.tenant.create({ data: { name: 'Незнакомец · Тренинг', type: 'solo_coach' } });
const coach = await db.coachProfile.create({ data: { tenantId: tenant.id, userId: coachUser.id } });
const otherCoach = await db.coachProfile.create({ data: { tenantId: otherTenant.id, userId: otherCoachUser.id } });
await db.tenantMembership.create({ data: { tenantId: tenant.id, userId: user.id, role: 'client', status: 'active' } });
await db.tenantMembership.create({ data: { tenantId: tenant.id, userId: coachUser.id, role: 'owner', status: 'active' } });
await db.tenantMembership.create({ data: { tenantId: otherTenant.id, userId: otherCoachUser.id, role: 'owner', status: 'active' } });
const own = await db.client.create({ data: { tenantId: tenant.id, coachId: coach.id, userId: user.id, fullName: 'Анна', heightCm: 170 } });
const neighbor = await db.client.create({ data: { tenantId: tenant.id, coachId: coach.id, userId: null, fullName: 'Сосед' } });
const token = await issueToken({ userId: user.id, tenantId: tenant.id, role: 'client' });
const coachToken = await issueToken({ userId: coachUser.id, tenantId: tenant.id, role: 'owner' });
const get = (path: string, t = token) => realFetch(`${BASE}${path}`, { headers: { authorization: `Bearer ${t}` } });

console.log('заслон в настоящем сервере:');
for (const p of [`/clients/${neighbor.id}/measurements`, `/%63lients/${neighbor.id}/measurements`, `/api/%63lients/${neighbor.id}/measurements`, `/clien%74s/${neighbor.id}/constraints`, '/%63lients', '/api/%63lients']) {
  expect(`клиент: ${p.replace(neighbor.id, 'сосед')}`, (await get(p)).status, 403);
}
const mine = await get(`/%63lients/${own.id}/measurements`);
expect('клиент: свой id проходит', [mine.status === 403, (await mine.json()).error], [false, null]);
expect('тренер: сосед проходит', (await get(`/%63lients/${neighbor.id}/measurements`, coachToken)).status === 403, false);

console.log('заголовки:');
{
  const h = (await realFetch(`${BASE}/health`)).headers;
  expect('nosniff и Referrer-Policy', [h.get('x-content-type-options'), h.get('referrer-policy')], ['nosniff', 'strict-origin-when-cross-origin']);
  expect('frame-ancestors под Telegram', h.get('content-security-policy')?.includes('https://web.telegram.org'), true);
  expect('наблюдение CSP', h.get('content-security-policy-report-only')?.includes('script-src'), true);
  expect('X-Frame-Options нет', h.get('x-frame-options'), null);
}

console.log('почта и пароль убраны:');
for (const p of ['/auth/register', '/auth/login']) {
  const r = await realFetch(`${BASE}${p}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'a@b.ru', password: '123456' }) });
  expect(p, r.status, 404);
}

console.log('сжатое тело на новой версии Fastify:');
{
  const json = JSON.stringify({ kind: 'error', message: 'проверка сжатого тела', url: '/me' });
  const r = await realFetch(`${BASE}/client-errors`, { method: 'POST', headers: { 'content-type': 'application/json', 'content-encoding': 'gzip' }, body: gzipSync(json) });
  expect('принято', (await r.json()).error ?? null, null);
  expect('записано', rowsOf('clientError').some((e) => e.message === 'проверка сжатого тела'), true);
  expect('без входа в чат тревог не идёт', sent.some((s) => String(s.body.text).includes('проверка сжатого тела')), false);
}

console.log('вход из Telegram:');
function signed(fields: Record<string, string>) {
  const p = new URLSearchParams(fields);
  const check = [...p.entries()].map(([k, v]) => `${k}=${v}`).sort().join('\n');
  const secret = crypto.createHmac('sha256', 'WebAppData').update(process.env.TELEGRAM_BOT_TOKEN!).digest();
  p.set('hash', crypto.createHmac('sha256', secret).update(check).digest('hex'));
  return p.toString();
}
const login = async (initData: string) => (await realFetch(`${BASE}/auth/telegram`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ initData }) })).json();
const now = () => String(Math.floor(Date.now() / 1000));
const annaTg = JSON.stringify({ id: 111, first_name: 'Анна' });
{
  const old = await login(signed({ auth_date: String(Math.floor(Date.now() / 1000) - 25 * 3600), user: annaTg }));
  expect('initData старше суток — отказ', old.error?.code, 'AUTH_INVALID');
  const fresh = await login(signed({ auth_date: now(), user: annaTg }));
  expect('свежая — вход', [fresh.error, fresh.data?.role, fresh.data?.tenant?.id === tenant.id], [null, 'client', true]);
  const stored = rowsOf('session').some((s) => s.token === fresh.data.sessionToken);
  expect('в базе токена нет', stored, false);
  expect('выданным токеном можно ходить', (await get(`/clients/${own.id}/measurements`, fresh.data.sessionToken)).status === 403, false);

  sent.length = 0;
  const code = makeInviteCode(otherCoach.id);
  const invited = await login(signed({ auth_date: now(), user: annaTg, start_param: code }));
  expect('чужой start_param: вход к прежнему тренеру', [invited.error, invited.data?.tenant?.id === tenant.id], [null, true]);
  expect('  у незнакомца ни членства, ни карточки', [rowsOf('tenantMembership').filter((m) => m.tenantId === otherTenant.id && m.userId === user.id).length, rowsOf('client').filter((c) => c.tenantId === otherTenant.id).length], [0, 0]);
  const question = sent.find((s) => s.method === 'sendMessage' && String(s.body.chat_id) === '111');
  expect('  вопрос в чате с ботом', String(question?.body.text).startsWith('Перейти к тренеру Незнакомец?'), true);
  // бот может не суметь написать (человек не запускал его или заблокировал): вопрос есть и в приложении
  expect('  вопрос и в приложении', [invited.data?.coachSwitch?.coachName, invited.data?.coachSwitch?.code === code], ['Незнакомец', true]);
  sent.length = 0;
  await login(signed({ auth_date: now(), user: annaTg, start_param: code }));
  expect('  повторный вход не дублирует вопрос', sent.filter((s) => s.method === 'sendMessage').length, 0);

  const nova = JSON.stringify({ id: 444, first_name: 'Вера' });
  const fresher = await login(signed({ auth_date: now(), user: nova, start_param: makeInviteCode(coach.id) }));
  expect('новый человек по start_param — сразу клиент', [fresher.error, fresher.data?.role], [null, 'client']);
  expect('  ему вопрос в приложении не нужен', fresher.data?.coachSwitch ?? null, null);
  expect('  обычный вход — без вопроса', (await login(signed({ auth_date: now(), user: annaTg }))).data?.coachSwitch ?? null, null);
}

const post = async (path: string, body: unknown, t: string) => (await realFetch(`${BASE}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${t}` }, body: JSON.stringify(body) })).json();

console.log('клиент и расписание тренера:');
{
  const at = new Date(Date.now() + 86_400_000).toISOString();
  const plannedBefore = rowsOf('workout').filter((w) => w.status === 'planned').length;
  const assign = await post(`/clients/${own.id}/workouts`, { assign: true, mode: 'inperson', scheduledAt: at }, token);
  expect('клиент не назначает запись себе', assign.error?.code, 'FORBIDDEN');
  expect('клиент не ставит время в расписание', (await post(`/clients/${own.id}/workouts`, { scheduledAt: at }, token)).error?.code, 'FORBIDDEN');
  expect('  записи нет', rowsOf('workout').filter((w) => w.status === 'planned').length, plannedBefore);
  const started = await post(`/clients/${own.id}/workouts`, {}, token);
  expect('обычный старт своей тренировки работает', [started.error, rowsOf('workout').at(-1)?.status], [null, 'in_progress']);
  const coached = await post(`/clients/${own.id}/workouts`, { assign: true, mode: 'online', scheduledAt: at }, coachToken);
  expect('тренер назначает как раньше', [coached.error, rowsOf('workout').at(-1)?.status], [null, 'planned']);
}

console.log('согласие на переход — только явное:');
{
  const zoya = await db.user.create({ data: { telegramUserId: '888', displayName: 'Зоя' } });
  await db.tenantMembership.create({ data: { tenantId: tenant.id, userId: zoya.id, role: 'client', status: 'active' } });
  await db.client.create({ data: { tenantId: tenant.id, coachId: coach.id, userId: zoya.id, fullName: 'Зоя' } });
  const t = await issueToken({ userId: zoya.id, tenantId: tenant.id, role: 'client' });
  const code = makeInviteCode(otherCoach.id);
  const memberOfStranger = () => rowsOf('tenantMembership').filter((m) => m.tenantId === otherTenant.id && m.userId === zoya.id).length;
  const silent = await post('/auth/redeem-invite', { code }, t);
  expect('без поля consented — вопрос, а не переход', [silent.error, silent.data?.coachSwitch?.coachName, silent.data?.tenant?.id === tenant.id, silent.data?.role], [null, 'Незнакомец', true, 'client']);
  expect('  у незнакомца её нет', memberOfStranger(), 0);
  const refused = await post('/auth/redeem-invite', { code, consented: false }, t);
  expect('consented: false — тоже вопрос', [refused.data?.coachSwitch?.coachName, memberOfStranger()], ['Незнакомец', 0]);
  const moved = await post('/auth/redeem-invite', { code, consented: true }, t);
  expect('consented: true — перешла', [moved.error, moved.data?.tenant?.id === otherTenant.id, memberOfStranger()], [null, true, 1]);
  const src = (name: string) => fs.readFileSync(new URL(`../../web/src/${name}`, import.meta.url), 'utf8');
  const app = src('App.tsx');
  expect('автоматический вызов в App без согласия', [app.includes('api.redeemInvite(redeem)'), /redeemInvite\(redeem,/.test(app)], [true, false]);
  expect('согласие — из вопроса и форм ввода кода', ['App.tsx', 'screens/RoleChoiceScreen.tsx', 'screens/MyProfileScreen.tsx'].map((f) => /redeemInvite\(.*\{ consented: true \}\)/.test(src(f))), [true, true, true]);
}

console.log('вход не ждёт Telegram:');
{
  telegramDelayMs = 3000;
  const olga = await db.user.create({ data: { telegramUserId: '666', displayName: 'Оля' } });
  await db.tenantMembership.create({ data: { tenantId: tenant.id, userId: olga.id, role: 'client', status: 'active' } });
  const olgaTg = JSON.stringify({ id: 666, first_name: 'Оля' });
  let from = Date.now();
  const asked = await login(signed({ auth_date: now(), user: olgaTg, start_param: makeInviteCode(otherCoach.id) }));
  expect('вопрос о переходе: вход сразу', [asked.error, asked.data?.coachSwitch?.coachName, Date.now() - from < 2000], [null, 'Незнакомец', true]);

  const gone = await db.user.create({ data: { telegramUserId: '777', displayName: 'Рита' } });
  await db.tenantMembership.create({ data: { tenantId: otherTenant.id, userId: gone.id, role: 'client', status: 'removed' } });
  const goneTg = JSON.stringify({ id: 777, first_name: 'Рита' });
  from = Date.now();
  const removed = await login(signed({ auth_date: now(), user: goneTg, start_param: makeInviteCode(otherCoach.id) }));
  expect('удалённый тренером: вход сразу', [removed.error, Date.now() - from < 2000], [null, true]);
  telegramDelayMs = 0;
  await new Promise((r) => setTimeout(r, 300));
  const toRita = () => sent.filter((s) => s.method === 'sendMessage' && String(s.body.chat_id) === '777').length;
  expect('  сообщение ушло в фоне', toRita(), 1);
  await login(signed({ auth_date: now(), user: goneTg, start_param: makeInviteCode(otherCoach.id) }));
  await new Promise((r) => setTimeout(r, 300));
  expect('  второе за сутки не шлём', toRita(), 1);
}

console.log(failed === 0 ? '\nВсё сошлось.' : `\nНе сошлось: ${failed}`);
process.exit(failed === 0 ? 0 : 1);
