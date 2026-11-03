/**
 * Проверка без базы: запускается настоящий server.ts поверх хранилища в памяти, запросы идут по
 * настоящему порту. Смотрим то, что держится на сборке целиком: заслон подключён, заголовки стоят,
 * вход и сжатое тело работают на новой версии Fastify, старых ручек почты нет.
 *
 *   pnpm check:server
 */
import crypto from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { rowsOf } from './fake-prisma.js';

const PORT = 8817;
Object.assign(process.env, {
  NODE_ENV: 'test', PORT: String(PORT), HOST: '127.0.0.1', INVITE_SECRET: 'local-invite-secret', TELEGRAM_BOT_TOKEN: 'local-fake-token',
  TELEGRAM_BOT_USERNAME: 'FakeBot', TELEGRAM_API_BASE: 'http://telegram.fake', TRUST_PROXY: '1',
});
for (const k of ['TELEGRAM_NEW_BOT_TOKEN', 'WEB_DIST', 'YOOKASSA_SHOP_ID', 'TELEGRAM_WEBHOOK_URL', 'RENDER_EXTERNAL_URL', 'DATABASE_URL']) delete process.env[k];

const sent: Array<{ method: string; body: Record<string, any> }> = [];
const realFetch = globalThis.fetch;
globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
  const m = /^http:\/\/telegram\.fake\/bot[^/]+\/(\w+)/.exec(String(url));
  if (!m) return realFetch(url, init);
  sent.push({ method: m[1]!, body: JSON.parse(String(init?.body ?? '{}')) });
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
  sent.length = 0;
  await login(signed({ auth_date: now(), user: annaTg, start_param: code }));
  expect('  повторный вход не дублирует вопрос', sent.filter((s) => s.method === 'sendMessage').length, 0);

  const nova = JSON.stringify({ id: 444, first_name: 'Вера' });
  const fresher = await login(signed({ auth_date: now(), user: nova, start_param: makeInviteCode(coach.id) }));
  expect('новый человек по start_param — сразу клиент', [fresher.error, fresher.data?.role], [null, 'client']);
}

console.log(failed === 0 ? '\nВсё сошлось.' : `\nНе сошлось: ${failed}`);
process.exit(failed === 0 ? 0 : 1);
