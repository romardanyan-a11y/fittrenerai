/**
 * Проверка Setly для Claude (mcp.ts, mcp-oauth.ts): вход через OAuth, кому можно, чужие клиенты,
 * чтение и правки через инструменты.
 *
 * Поднимает настоящий сервер на живой базе и ходит настоящими запросами, как Claude.
 *
 *   DATABASE_URL=postgresql://... pnpm --filter @fit/db exec prisma migrate deploy
 *   DATABASE_URL=postgresql://... pnpm --filter @fit/api exec tsx scripts/check-mcp.ts
 *
 * ⚠️ Скрипт создаёт и удаляет свои записи — не запускайте на боевой базе.
 */
import crypto from 'node:crypto';
import { prisma } from '@fit/db';
import { issueToken } from '../src/auth.js';

process.env.NODE_ENV ||= 'development';
const PORT = 8798;
process.env.PORT = String(PORT);
process.env.TELEGRAM_BOT_TOKEN = 'local-fake-token';
delete process.env.MEDIA_CHAT_ID;
delete process.env.ANTHROPIC_API_KEY;
const OWNER_TG = String(900_000_000 + crypto.randomInt(1, 99_999_999));
const OTHER_TG = String(800_000_000 + crypto.randomInt(1, 99_999_999));
process.env.MCP_TELEGRAM_IDS = OWNER_TG;
delete process.env.MCP_PUBLIC_URL;
// как за nginx на боевом: адрес зеркала приходит в X-Forwarded-Host от своего прокси
process.env.TRUST_PROXY = '1';

await import('../src/server.js');
await new Promise((r) => setTimeout(r, 1500));
const base = `http://127.0.0.1:${PORT}`;

let failed = 0;
const check = (name: string, cond: unknown, extra?: unknown) => {
  if (cond) console.log(`  ✓ ${name}`);
  else { failed += 1; console.log(`  ✗ ${name}`, extra ?? ''); }
};

/* ---------------- данные: тренер-владелец с клиентом и программой, чужой тренер ---------------- */
const mkCoach = async (name: string, tg: string) => {
  const tenant = await prisma.tenant.create({ data: { name: `${name} · проверка MCP` } });
  const user = await prisma.user.create({ data: { displayName: name, telegramUserId: tg } });
  await prisma.tenantMembership.create({ data: { tenantId: tenant.id, userId: user.id, role: 'owner', status: 'active' } });
  const coach = await prisma.coachProfile.create({ data: { tenantId: tenant.id, userId: user.id } });
  return { tenant, user, coach };
};
const owner = await mkCoach('Рома', OWNER_TG);
const other = await mkCoach('Чужой', OTHER_TG);
const anna = await prisma.client.create({ data: { tenantId: owner.tenant.id, coachId: owner.coach.id, fullName: 'Анна MCP' } });
const stranger = await prisma.client.create({ data: { tenantId: other.tenant.id, coachId: other.coach.id, fullName: 'Чужая клиентка' } });
const bench = await prisma.exercise.create({ data: { slug: `mcp-bench-${crypto.randomUUID()}`, nameRu: 'Жим лёжа MCP', nameEn: 'Bench MCP' } });
const row = await prisma.exercise.create({ data: { slug: `mcp-row-${crypto.randomUUID()}`, nameRu: 'Тяга MCP', nameEn: 'Row MCP' } });
const curl = await prisma.exercise.create({ data: { slug: `mcp-curl-${crypto.randomUUID()}`, nameRu: 'Сгибания MCP', nameEn: 'Curl MCP' } });
const ex = (id: string, name: string, w: number) => ({ exerciseId: id, name, scheme: 'hyper', sets: 3, reps: 8, weightKg: w, restSeconds: 120 });
const plan = [1, 2, 3].map((week) => ({
  week, label: `Неделя ${week}`,
  days: [
    { title: 'Верх', focus: ['chest'], exercises: [ex(bench.id, 'Жим лёжа MCP', 50 + week * 2.5), ex(row.id, 'Тяга MCP', 40 + week * 2.5)] },
    { title: 'Низ', focus: ['legs'], exercises: [] },
  ],
}));
await prisma.clientProgram.create({ data: { tenantId: owner.tenant.id, clientId: anna.id, templateKey: 'custom', title: 'Проверка', plan } });
// неделя 2 уже начата: «from_current» должен начать с неё
await prisma.workout.create({
  data: { tenantId: owner.tenant.id, clientId: anna.id, coachId: owner.coach.id, title: 'Верх', status: 'completed', startedAt: new Date(Date.now() - 3600_000), completedAt: new Date(), programWeek: 2, programDay: 1 },
});

const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  fetch(`${base}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });

try {
  console.log('Поиск сервера входа');
  const prm = await (await fetch(`${base}/.well-known/oauth-protected-resource/mcp`)).json() as { resource: string; authorization_servers: string[] };
  check('ресурс — /mcp', prm.resource === `${base}/mcp`, prm);
  const asm = await (await fetch(`${base}/.well-known/oauth-authorization-server`)).json() as Record<string, unknown>;
  check('сервер входа с PKCE и регистрацией', asm.issuer === base && (asm.code_challenge_methods_supported as string[]).includes('S256') && asm.registration_endpoint === `${base}/api/oauth/register`, asm);
  const viaMirror = await (await fetch(`${base}/.well-known/oauth-authorization-server`, { headers: { 'x-forwarded-host': 'setly-mirror.example.dev', 'x-forwarded-proto': 'https' } })).json() as { issuer: string; token_endpoint: string };
  check('через зеркало — адреса зеркала', viaMirror.issuer === 'https://setly-mirror.example.dev' && viaMirror.token_endpoint === 'https://setly-mirror.example.dev/api/oauth/token', viaMirror);
  const anon = await post('/mcp', { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} });
  check('без токена — 401 и адрес описания', anon.status === 401 && /resource_metadata="[^"]+oauth-protected-resource"/.test(anon.headers.get('www-authenticate') ?? ''), anon.status);

  console.log('Регистрация');
  const evil = await post('/api/oauth/register', { redirect_uris: ['https://evil.example/cb'] });
  check('чужой адрес возврата — отказ', evil.status === 400);
  const CB = 'https://claude.ai/api/mcp/auth_callback';
  const reg = await post('/api/oauth/register', { redirect_uris: [CB], client_name: 'Claude' });
  const { client_id } = await reg.json() as { client_id: string };
  check('Claude зарегистрирован', reg.status === 201 && client_id?.includes('.'));
  const forged = `${client_id.split('.')[0]}.AAAA`;

  console.log('Страница входа');
  const verifier = crypto.randomBytes(48).toString('base64url');
  const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
  const q = (cid: string, cb: string) => `/api/oauth/authorize?${new URLSearchParams({ response_type: 'code', client_id: cid, redirect_uri: cb, code_challenge: challenge, code_challenge_method: 'S256', state: 'st-1' })}`;
  const okPage = await fetch(`${base}${q(client_id, CB)}`, { headers: { accept: 'text/html' } });
  const html = await okPage.text();
  check('страница входа открывается', okPage.status === 200 && html.includes('Подключить Setly к Claude') && html.includes('data-p="{'));
  const csp = okPage.headers.get('content-security-policy') ?? '';
  const nonce = /nonce-([^']+)'/.exec(csp)?.[1];
  check('строгая политика страницы: скрипт по nonce, без встраивания', Boolean(nonce) && html.includes(`<script nonce="${nonce}">`) && csp.includes("frame-ancestors 'none'"), csp);
  const badCb = await fetch(`${base}${q(client_id, 'https://claude.com/api/mcp/auth_callback')}`);
  check('адрес возврата не из регистрации — не уводим', badCb.status === 400);
  const badId = await fetch(`${base}${q(forged, CB)}`);
  check('подделанный client_id — отказ', badId.status === 400);

  console.log('Выдача кода');
  const otherToken = await issueToken({ userId: other.user.id, tenantId: other.tenant.id, role: 'owner' });
  const deny = await (await post('/api/oauth/approve', { sessionToken: otherToken, client_id, redirect_uri: CB, code_challenge: challenge, state: 'st-1' })).json() as { error?: string };
  check('чужой Telegram — «только владельцу»', deny.error?.includes('только владельцу'), deny);
  const revoked = await fetch(`${base}/clients`, { headers: { authorization: `Bearer ${otherToken}` } }).then((r) => r.json()) as { error?: unknown };
  check('его сессия закрыта', Boolean(revoked.error));

  const ownerToken = await issueToken({ userId: owner.user.id, tenantId: owner.tenant.id, role: 'owner' });
  const approve = await (await post('/api/oauth/approve', { sessionToken: ownerToken, client_id, redirect_uri: CB, code_challenge: challenge, state: 'st-1' })).json() as { redirect?: string };
  const back = approve.redirect ? new URL(approve.redirect) : null;
  check('владелец — возврат в Claude с кодом и state', back?.origin + (back?.pathname ?? '') === CB && back?.searchParams.get('state') === 'st-1' && back?.searchParams.get('code'), approve);
  const code = back?.searchParams.get('code') ?? '';
  const form = (o: Record<string, string>) => fetch(`${base}/api/oauth/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(o) });
  const wrongPkce = await form({ grant_type: 'authorization_code', code, redirect_uri: CB, client_id, code_verifier: crypto.randomBytes(48).toString('base64url') });
  check('неверный PKCE — invalid_grant', wrongPkce.status === 400);
  // неверный PKCE сжёг код — нужен новый
  const again = await (await post('/api/oauth/approve', { sessionToken: ownerToken, client_id, redirect_uri: CB, code_challenge: challenge })).json() as { redirect: string };
  const code2 = new URL(again.redirect).searchParams.get('code')!;
  const tok = await form({ grant_type: 'authorization_code', code: code2, redirect_uri: CB, client_id, code_verifier: verifier });
  const tokJson = await tok.json() as { access_token?: string; token_type?: string };
  check('верный PKCE — токен', tok.status === 200 && tokJson.token_type === 'Bearer' && tokJson.access_token === ownerToken);
  const reuse = await form({ grant_type: 'authorization_code', code: code2, redirect_uri: CB, client_id, code_verifier: verifier });
  check('код второй раз не работает', reuse.status === 400);

  console.log('MCP');
  let rpcId = 0;
  const rpc = async (method: string, params?: unknown, token = ownerToken) => {
    const r = await post('/mcp', { jsonrpc: '2.0', id: ++rpcId, method, params }, { authorization: `Bearer ${token}`, accept: 'application/json, text/event-stream' });
    return { status: r.status, json: await r.json().catch(() => null) as { result?: Record<string, unknown>; error?: unknown } | null };
  };
  const call = async (name: string, args: Record<string, unknown>) => {
    const r = await rpc('tools/call', { name, arguments: args });
    const res = r.json?.result as { content: Array<{ text: string }>; isError: boolean };
    const text = res?.content?.[0]?.text ?? '';
    let data: unknown = null;
    try { data = JSON.parse(text); } catch { /* текст ошибки */ }
    return { isError: res?.isError, text, data };
  };

  const init = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'check', version: '1' } });
  check('initialize', init.json?.result?.protocolVersion === '2025-06-18' && (init.json.result.capabilities as { tools?: unknown }).tools);
  const note = await post('/mcp', { jsonrpc: '2.0', method: 'notifications/initialized' }, { authorization: `Bearer ${ownerToken}` });
  check('уведомление — 202 без тела', note.status === 202);
  const list = await rpc('tools/list');
  const tools = (list.json?.result?.tools ?? []) as Array<{ name: string; inputSchema: { type: string } }>;
  check('инструменты со схемами', tools.length >= 15 && tools.every((t) => t.inputSchema?.type === 'object'), tools.map((t) => t.name));
  const otherMcp = await rpc('tools/list', undefined, await issueToken({ userId: other.user.id, tenantId: other.tenant.id, role: 'owner' }));
  check('чужой токен к /mcp — 403', otherMcp.status === 403);

  const clients = await call('clients_list', {});
  const names = (clients.data as Array<{ name: string }> | null)?.map((c) => c.name) ?? [];
  check('видны только свои клиенты', names.includes('Анна MCP') && !names.includes('Чужая клиентка'), clients.text);
  const peek = await call('client_overview', { clientId: stranger.id });
  check('чужой клиент по id — отказ', peek.isError, peek.text);
  const overview = await call('client_overview', { clientId: anna.id });
  check('карточка своего клиента', !overview.isError && overview.text.includes('Анна MCP'), overview.text.slice(0, 300));

  const prog = await call('program_get', { clientId: anna.id });
  const weeks = (prog.data as { weeks?: Array<{ week: number }> })?.weeks?.map((w) => w.week);
  check('программа: текущая и следующая неделя', JSON.stringify(weeks) === '[2,3]', prog.text.slice(0, 300));

  const found = await call('exercises_search', { query: 'Сгибания MCP' });
  check('поиск упражнения', !found.isError, found.text.slice(0, 200));

  const edit = await call('program_edit', {
    clientId: anna.id, day: 1, weeks: 'from_current',
    changes: [
      { action: 'update', exerciseId: bench.id, addWeightKg: 2.5 },
      { action: 'add', exerciseId: curl.id, sets: 3, reps: 12, weightKg: 12, position: 2 },
      { action: 'remove', exerciseId: row.id },
    ],
  });
  check('правка программы прошла', !edit.isError, edit.text);
  const saved = (await prisma.clientProgram.findFirstOrThrow({ where: { clientId: anna.id } })).plan as typeof plan;
  const benchW = saved.map((w) => w.days[0]!.exercises.find((e) => e.exerciseId === bench.id)?.weightKg);
  check('прибавка сохранила прогрессию, неделя 1 не тронута', JSON.stringify(benchW) === '[52.5,57.5,60]', benchW);
  check('добавлено на 2-е место, тяга убрана с недели 2', saved[1]!.days[0]!.exercises.map((e) => e.exerciseId).join() === [bench.id, curl.id].join() && saved[0]!.days[0]!.exercises.length === 2);
  const missing = await call('program_edit', { clientId: anna.id, day: 1, weeks: [1], changes: [{ action: 'remove', exerciseId: 'nope' }] });
  check('нет такого упражнения — понятная ошибка, программа не тронута', missing.isError && /нет упражнения/.test(missing.text));
  const badArgs = await call('program_edit', { clientId: anna.id, day: 9, weeks: 'all', changes: [] });
  check('неверные аргументы — ошибка инструмента, а не сбой', badArgs.isError && badArgs.text.startsWith('Неверные аргументы'));

  const when = new Date(Date.now() + 3 * 86_400_000);
  const at = `${when.toISOString().slice(0, 10)}T19:00`;
  const booked = await call('schedule_add', { clientId: anna.id, at, title: 'Верх' });
  const bookedId = (booked.data as { id?: string })?.id;
  check('запись в расписание', !booked.isError && bookedId && (booked.data as { scheduledAt: string }).scheduledAt === `${at.replace('T', ' ')}`, booked.text);
  const moved = await call('schedule_move', { workoutId: bookedId!, at: `${when.toISOString().slice(0, 10)}T20:00` });
  check('перенос', !moved.isError, moved.text);
  const cancel = await call('schedule_cancel', { workoutId: bookedId! });
  check('отмена', !cancel.isError && !(await prisma.workout.findUnique({ where: { id: bookedId! } })), cancel.text);

  const targets = await call('nutrition_set_targets', { clientId: anna.id, kcal: 2100, protein: 130, fat: 70, carbs: 230 });
  check('нормы КБЖУ', !targets.isError && (targets.data as { protein?: number })?.protein === 130, targets.text);
  const meal = await call('nutrition_log_meal', { clientId: anna.id, name: 'Овсянка', kcal: 350, protein: 12, fat: 8, carbs: 55, meal: 'breakfast' });
  check('запись еды', !meal.isError, meal.text);
  const food = await call('nutrition_get', { clientId: anna.id });
  check('питание за день видно', !food.isError && food.text.includes('Овсянка'), food.text.slice(0, 300));
  const hist = await call('workouts_history', { clientId: anna.id });
  check('история тренировок', !hist.isError && hist.text.includes('неделя 2, день 1'), hist.text.slice(0, 200));
  const msg = await call('chat_send', { clientId: anna.id, text: 'Проверка связи' });
  check('сообщение клиенту', !msg.isError && (await prisma.chatMessage.count({ where: { clientId: anna.id } })) === 1, msg.text);
  const strangerMsg = await call('chat_send', { clientId: stranger.id, text: 'Привет' });
  check('чужому клиенту не написать', strangerMsg.isError);
  const fromAnna = await prisma.chatMessage.create({ data: { tenantId: owner.tenant.id, clientId: anna.id, author: 'client', text: 'Колено ноет' } });
  const chat = await call('chat_read', { clientId: anna.id });
  check('переписка читается', !chat.isError && chat.text.includes('Проверка связи') && chat.text.includes('"unread":true'), chat.text);
  const still = await prisma.chatMessage.findUniqueOrThrow({ where: { id: fromAnna.id } });
  check('чтение из Claude не гасит «новое» в приложении', still.readAt === null);
  check('вес в программе — с запятой', edit.text.includes('57,5 кг'), edit.text);
  const today = await call('coach_today', {});
  check('день тренера', !today.isError, today.text.slice(0, 300));
  const progress = await call('exercise_progress', { clientId: anna.id });
  check('прогресс по упражнениям', !progress.isError, progress.text.slice(0, 300));
  if (process.env.SHOW) for (const [k, v] of Object.entries({ clients, overview, prog, found, edit, food, hist, chat, today, progress })) console.log(`\n--- ${k} (${v.text.length} знаков)\n${v.text.slice(0, 1500)}`);
} finally {
  for (const t of [owner.tenant.id, other.tenant.id]) {
    await prisma.chatMessage.deleteMany({ where: { tenantId: t } });
    await prisma.nutritionEntry.deleteMany({ where: { tenantId: t } });
    await prisma.workout.deleteMany({ where: { tenantId: t } });
    await prisma.clientProgram.deleteMany({ where: { tenantId: t } });
  }
  await prisma.client.deleteMany({ where: { id: { in: [anna.id, stranger.id] } } }).catch((e) => console.log('уборка клиентов:', e.message));
  await prisma.exercise.deleteMany({ where: { id: { in: [bench.id, row.id, curl.id] } } });
  for (const x of [owner, other]) {
    await prisma.session.deleteMany({ where: { userId: x.user.id } });
    await prisma.coachProfile.deleteMany({ where: { tenantId: x.tenant.id } });
    await prisma.tenantMembership.deleteMany({ where: { tenantId: x.tenant.id } });
    await prisma.tenant.delete({ where: { id: x.tenant.id } }).catch((e) => console.log('уборка тенанта:', e.message));
    await prisma.user.delete({ where: { id: x.user.id } }).catch((e) => console.log('уборка человека:', e.message));
  }
}

console.log(failed ? `\n✗ Не прошло: ${failed}` : '\n✓ Всё прошло');
process.exit(failed ? 1 : 0);
