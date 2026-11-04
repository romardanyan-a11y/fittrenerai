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

console.log('чужая личная ссылка при входе:');
{
  const { makeClientInviteCode } = await import('../src/deeplink-code.js');
  const taken = makeClientInviteCode(own.id); // карточка Анны занята ею самой
  sent.length = 0;
  const visitor = JSON.stringify({ id: 999, first_name: 'Посторонний' });
  const cards = rowsOf('client').length;
  const res = await login(signed({ auth_date: now(), user: visitor, start_param: taken }));
  await new Promise((r) => setTimeout(r, 100));
  expect('вход без привязки: ни карточки, ни кабинета тренера', [res.error, rowsOf('client').length, res.data?.tenant?.id === tenant.id], [null, cards, false]);
  expect('  причину говорит бот, один раз', sent.filter((s) => s.method === 'sendMessage' && String(s.body.chat_id) === '999' && String(s.body.text).includes('ссылка личная')).length, 1);
  await login(signed({ auth_date: now(), user: visitor, start_param: taken }));
  await new Promise((r) => setTimeout(r, 100));
  expect('  повторный вход не дублирует', sent.filter((s) => s.method === 'sendMessage' && String(s.body.chat_id) === '999').length, 1);
  const redeemer = await db.user.create({ data: { telegramUserId: '998', displayName: 'Посторонний' } });
  const t = await issueToken({ userId: redeemer.id, tenantId: otherTenant.id, role: 'client' });
  const typed = await post('/auth/redeem-invite', { code: taken, consented: true }, t);
  expect('ввод кода вручную: отказ понятным словом', [typed.error?.code, String(typed.error?.message).includes('ссылка личная')], ['INVALID_INVITE', true]);
  const self = await login(signed({ auth_date: now(), user: annaTg, start_param: taken }));
  expect('владелец по своей ссылке входит как обычно', [self.error, self.data?.tenant?.id === tenant.id], [null, true]);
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

const del = async (path: string, t: string) => (await realFetch(`${BASE}${path}`, { method: 'DELETE', headers: { authorization: `Bearer ${t}` } })).json();
/** Сделанная тренировка как её видит сервер: подходы — с тем, что реально приходит с телефона (тяжесть 8 без ответа). */
function finishedRow(overrides: Record<string, unknown> = {}, setType = 'working') {
  return {
    tenantId: tenant.id, clientId: own.id, coachId: coach.id, title: 'Жим', status: 'in_progress', mode: 'online', source: 'manual',
    startedAt: new Date(Date.now() - 3_600_000), completedAt: null,
    exercises: [{
      id: crypto.randomUUID(), exerciseId: 'ex_bench', plannedRpe: 7, plannedRepsMin: null, plannedRepsMax: null, orderIndex: 1,
      exercise: { id: 'ex_bench', nameRu: 'Жим лёжа', nameEn: 'Bench press', equipment: ['barbell'], muscles: [] },
      sets: [1, 2, 3].map((setIndex) => ({ id: crypto.randomUUID(), setIndex, setType, completed: true, actualWeightKg: 60, actualReps: 8, plannedReps: 8, rpe: 8, notes: null })),
    }],
    ...overrides,
  };
}
const packRow = (over: Record<string, unknown> = {}) => db.clientPackage.create({ data: { tenantId: tenant.id, clientId: own.id, totalSessions: 10, usedSessions: 3, status: 'active', autoDeduct: true, endsAt: null, purchasedAt: new Date(Date.now() - 86_400_000), ...over } });

console.log('завершение проводится один раз:');
{
  const pack = await packRow();
  const w = await db.workout.create({ data: finishedRow() });
  const first = await post(`/workouts/${w.id}/complete`, {}, token);
  const row = () => rowsOf('workout').find((x) => x.id === w.id)!;
  expect('первый вызов: завершена, занятие списано, есть отчёт', [first.error, row().status, pack.id && rowsOf('clientPackage').find((p) => p.id === pack.id)?.usedSessions, !!first.data?.report], [null, 'completed', 4, true]);
  const when = row().completedAt;
  const told = sent.length;
  const again = await post(`/workouts/${w.id}/complete`, { endedAt: new Date().toISOString() }, token);
  expect('повтор: ответ ok, без отчёта', [again.error, again.data?.ok, again.data?.report], [null, true, null]);
  expect('  списания нет, время то же', [rowsOf('clientPackage').find((p) => p.id === pack.id)?.usedSessions, row().completedAt === when], [4, true]);
  expect('  сообщений нет', sent.length, told);

  const w2 = await db.workout.create({ data: finishedRow() });
  const both = await Promise.all([post(`/workouts/${w2.id}/complete`, {}, token), post(`/workouts/${w2.id}/complete`, {}, token)]);
  expect('два вызова разом: списывает один', [both.map((b) => b.error), rowsOf('clientPackage').find((p) => p.id === pack.id)?.usedSessions], [[null, null], 5]);
  expect('  отчёт один', both.filter((b) => b.data?.report).length, 1);

  // две разные тренировки разом не теряют занятие: прибавка считается в базе
  const [a, b] = [await db.workout.create({ data: finishedRow() }), await db.workout.create({ data: finishedRow() })];
  await Promise.all([post(`/workouts/${a.id}/complete`, {}, token), post(`/workouts/${b.id}/complete`, {}, token)]);
  expect('две тренировки разом — минус два занятия', rowsOf('clientPackage').find((p) => p.id === pack.id)?.usedSessions, 7);

  const last = await packRow({ totalSessions: 8, usedSessions: 7 });
  rowsOf('clientPackage').find((p) => p.id === pack.id)!.status = 'cancelled';
  const w3 = await db.workout.create({ data: finishedRow() });
  await post(`/workouts/${w3.id}/complete`, {}, token);
  expect('последнее занятие закрывает пакет', [rowsOf('clientPackage').find((p) => p.id === last.id)?.usedSessions, rowsOf('clientPackage').find((p) => p.id === last.id)?.status], [8, 'exhausted']);
  rowsOf('clientPackage').find((p) => p.id === last.id)!.status = 'cancelled';
}

console.log('отметка занятия тренером считается в базе:');
{
  const pack = await packRow({ usedSessions: 5 });
  const row = rowsOf('clientPackage').find((p) => p.id === pack.id)!;
  // завершение тренировки успевает между чтением пакета и записью отметки: первое чтение отдаёт
  // старое число, а в «базе» уже на занятие больше
  let stored = 5;
  let burnPending = true;
  Object.defineProperty(row, 'usedSessions', {
    enumerable: true, configurable: true,
    get() { const seen = stored; if (burnPending) { burnPending = false; stored += 1; } return seen; },
    set(v: number) { stored = v; },
  });
  const mark = (id: string, dir: number) => post(`/packages/${id}/mark`, { dir }, coachToken);
  const marked = await mark(pack.id, 1);
  expect('прибавка от завершения не затёрта', [marked.error, stored, marked.data?.usedSessions], [null, 7, 7]);
  row.status = 'cancelled';

  const low = await packRow({ usedSessions: 0 });
  const lowRow = rowsOf('clientPackage').find((p) => p.id === low.id)!;
  const under = await mark(low.id, -1);
  expect('ниже нуля не уходит', [under.error, lowRow.usedSessions], [null, 0]);
  lowRow.status = 'cancelled';

  const top = await packRow({ totalSessions: 8, usedSessions: 7 });
  const topRow = rowsOf('clientPackage').find((p) => p.id === top.id)!;
  const last = await mark(top.id, 1);
  expect('последнее занятие закрывает пакет', [last.error, topRow.usedSessions, topRow.status], [null, 8, 'exhausted']);
  const over = await mark(top.id, 1);
  expect('выше пакета не уходит', [over.error, topRow.usedSessions, topRow.status], [null, 8, 'exhausted']);
  const undo = await mark(top.id, -1);
  expect('снятая отметка открывает пакет', [undo.error, topRow.usedSessions, topRow.status], [null, 7, 'active']);
  topRow.status = 'cancelled';

  const period = await packRow({ totalSessions: 1, usedSessions: 1, autoDeduct: false, endsAt: new Date(Date.now() + 86_400_000) });
  const periodRow = rowsOf('clientPackage').find((p) => p.id === period.id)!;
  const visit = await mark(period.id, 1);
  expect('абонемент: посещения без потолка, статус тот же', [visit.error, periodRow.usedSessions, periodRow.status], [null, 2, 'active']);
  periodRow.status = 'cancelled';

  const old = await packRow({ status: 'archived' });
  const archived = await mark(old.id, 1);
  expect('заменённый пакет не отмечается', [archived.error?.code ?? archived.error, rowsOf('clientPackage').find((p) => p.id === old.id)?.usedSessions], ['PACKAGE_ARCHIVED', 3]);
}

console.log('удаление возвращает то, что списало завершение:');
{
  const pack = await packRow({ usedSessions: 5 });
  const used = () => rowsOf('clientPackage').find((p) => p.id === pack.id)?.usedSessions;
  const warm = await db.workout.create({ data: finishedRow({}, 'warmup') });
  const burn = await post(`/workouts/${warm.id}/complete`, {}, token);
  expect('одна разминка занятие не списала', [burn.error, used()], [null, 5]);
  // в сервере подходы отбирает база, здесь подделка: кладём то, что база бы вернула по условию запроса
  warm.exercises[0].sets = warm.exercises[0].sets.filter((s: { setType: string }) => s.setType !== 'warmup');
  rowsOf('workout').find((x) => x.id === warm.id)!.exercises = warm.exercises;
  const gone = await del(`/workouts/${warm.id}`, token);
  expect('удаление такой тренировки занятие не возвращает', [gone.error, gone.data?.packageReturned, used()], [null, false, 5]);
  const real = await db.workout.create({ data: finishedRow() });
  await post(`/workouts/${real.id}/complete`, {}, token);
  expect('рабочая списала', used(), 6);
  const back = await del(`/workouts/${real.id}`, token);
  expect('её удаление возвращает', [back.error, back.data?.packageReturned, used()], [null, true, 5]);
  rowsOf('clientPackage').find((p) => p.id === pack.id)!.status = 'cancelled';
  const src = fs.readFileSync(new URL('../src/features.ts', import.meta.url), 'utf8');
  expect('условие удаления то же, что у списания', /sets: \{ where: \{ completed: true, \.\.\.WORKING_SET \}, select: \{ id: true \}, take: 1 \}/.test(src), true);
}

console.log('диапазон повторов и разгрузка из программы:');
{
  await db.exercise.create({ data: { id: 'ex_bench', nameRu: 'Жим лёжа', nameEn: 'Bench press', equipment: ['barbell'], muscles: [], media: [] } });
  await db.exercise.create({ data: { id: 'ex_plank', nameRu: 'Планка', nameEn: 'Plank', equipment: [], muscles: [], media: [] } });
  const day = { title: 'Верх', exercises: [
    { exerciseId: 'ex_bench', sets: 3, reps: 10, repsMin: 8, repsMax: 12, weightKg: 60, targetRpe: 7 },
    { exerciseId: 'ex_plank', sets: 3, reps: 45, repsMin: 30, repsMax: 60, weightKg: null },
  ] };
  await db.clientProgram.create({ data: { tenantId: tenant.id, clientId: own.id, plan: [{ week: 1, phase: 'build', days: [day] }, { week: 2, phase: 'deload', days: [day] }] } });
  rowsOf('workoutExercise').length = 0;
  const started = await post(`/clients/${own.id}/workouts`, { programWeek: 1, programDay: 1 }, token);
  const rowsOfWorkout = (id: string) => rowsOf('workoutExercise').filter((e) => e.workoutId === id);
  expect('старт по программе пишет диапазон дня', [started.error, rowsOfWorkout(started.data.id).map((e) => [e.plannedRepsMin, e.plannedRepsMax])], [null, [[8, 12], [null, null]]]);

  const planned = await db.workout.create({ data: { tenantId: tenant.id, clientId: own.id, coachId: coach.id, status: 'planned', mode: 'online', programWeek: 1, programDay: 1, title: 'Верх', client: { userId: user.id } } });
  // ответ собрать подделка не может (связей у неё нет), смотрим на записанное
  await post(`/workouts/${planned.id}/start`, {}, token);
  expect('запись по расписанию — тоже', rowsOfWorkout(planned.id).map((e) => [e.plannedRepsMin, e.plannedRepsMax]), [[8, 12], [null, null]]);

  const report = async (programWeek: number) => {
    const w = await db.workout.create({ data: finishedRow({ programWeek, programDay: 1 }) });
    const ex = rowsOf('workout').find((x) => x.id === w.id)!.exercises[0];
    Object.assign(ex, { plannedRepsMin: 8, plannedRepsMax: 12 });
    ex.sets.forEach((s: { plannedReps: number }) => { s.plannedReps = 10; });
    return (await post(`/workouts/${w.id}/complete`, {}, token)).data?.report;
  };
  const range = await report(1);
  expect('8–12, план 10, сделано по 8 — тот же вес, добрать до 12', [range?.nextLoads?.[0]?.kind, range?.nextLoads?.[0]?.weight, range?.nextLoads?.[0]?.reps, /до 12/.test(range?.nextLoads?.[0]?.why ?? '')], ['same', 60, 12, true]);
  const deload = await report(2);
  expect('на разгрузке совета нет, отпечаток есть', [deload?.nextLoads, deload?.print?.bars?.length], [[], 3]);
}

console.log('кто ведёт тренировку:');
{
  const before = rowsOf('workout').length;
  const mine = await post(`/clients/${own.id}/workouts`, {}, token);
  const forced = await post(`/clients/${own.id}/workouts`, { mode: 'inperson' }, token);
  const byCoach = await post(`/clients/${own.id}/workouts`, {}, coachToken);
  expect('начал клиент — ведёт сам, начал тренер — очная', [mine.data?.mode, forced.data?.mode, byCoach.data?.mode], ['online', 'online', 'inperson']);
  expect('  записаны все три', rowsOf('workout').length, before + 3);
}

console.log(failed === 0 ? '\nВсё сошлось.' : `\nНе сошлось: ${failed}`);
process.exit(failed === 0 ? 0 : 1);
