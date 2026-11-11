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
// проверка шлёт сотни вызовов за пару минут с одного адреса — потолок /mcp ей не помеха
process.env.MCP_RATE_MAX = '5000';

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

  /* ------------------------------ вторая пачка (mcp-tools-more.ts) ------------------------------ */
  console.log('Программа целиком');
  const cat = await call('program_catalog', {});
  check('каталог программ', !cat.isError && cat.text.includes('fullbody_novice') && cat.text.includes('rost_b1'), cat.text.slice(0, 200));
  const boris = await prisma.client.create({ data: { tenantId: owner.tenant.id, coachId: owner.coach.id, fullName: 'Борис MCP' } });
  const created = await call('program_create', { clientId: boris.id, source: 'template', key: 'fullbody_novice' });
  check('программа из шаблона', !created.isError && (await prisma.clientProgram.count({ where: { clientId: boris.id } })) === 1, created.text.slice(0, 300));
  const gen = await call('program_generate', { clientId: boris.id, weeks: 4, daysPerWeek: 3, note: 'без становой' });
  const draftId = (gen.data as { draftId?: string })?.draftId;
  check('ИИ-программа — черновик, программа не тронута', !gen.isError && draftId && (await prisma.clientProgram.findFirstOrThrow({ where: { clientId: boris.id } })).templateKey === 'fullbody_novice', gen.text.slice(0, 300));
  const savedDraft = await call('program_save_draft', { draftId: draftId! });
  check('черновик сохранён', !savedDraft.isError && (await prisma.clientProgram.findFirstOrThrow({ where: { clientId: boris.id } })).templateKey !== 'fullbody_novice', savedDraft.text);
  const twice = await call('program_save_draft', { draftId: draftId! });
  check('черновик второй раз не сохранить', twice.isError);
  const sched = await call('program_schedule', { clientId: boris.id, weekdays: [1, 3, 5], time: '19:00' });
  check('расписание программы', !sched.isError && ((sched.data as { created?: number })?.created ?? 0) > 0, sched.text);
  const adapt = await call('program_adapt', { clientId: boris.id, weekdays: [2, 4, 6], optionalDays: [], time: '18:00', apply: false });
  check('подстроить: показ без изменений', !adapt.isError, adapt.text.slice(0, 300));
  const unsched = await call('program_schedule', { clientId: boris.id, clear: true });
  check('расписание снято', !unsched.isError && (await prisma.workout.count({ where: { clientId: boris.id, status: 'planned' } })) === 0, unsched.text);
  const copy = await call('program_copy', { fromClientId: anna.id, toClientId: boris.id });
  check('копия программы другому', !copy.isError && (await prisma.clientProgram.findFirstOrThrow({ where: { clientId: boris.id } })).title === 'Проверка', copy.text);
  const copyOut = await call('program_copy', { fromClientId: anna.id, toClientId: stranger.id });
  check('чужому клиенту не скопировать', copyOut.isError);
  const tpl = await call('program_copy', { fromClientId: anna.id, saveAsTemplate: 'Шаблон MCP' });
  check('шаблон тренера', !tpl.isError && (await call('program_catalog', {})).text.includes('Шаблон MCP'), tpl.text);

  console.log('Клиенты');
  const newbie = await call('client_create', { fullName: 'Вера MCP', primaryGoal: 'похудеть', heightCm: 168, currentWeightKg: 70 });
  const veraId = (newbie.data as { id?: string })?.id;
  const vera = veraId ? await prisma.client.findUnique({ where: { id: veraId } }) : null;
  check('новый клиент с ростом', !newbie.isError && vera && Number(vera.heightCm) === 168, newbie.text);
  const upd = await call('client_update', { clientId: anna.id, primaryGoal: 'сила', currentWeightKg: 61.5 });
  check('карточка изменена', !upd.isError && (await prisma.client.findUniqueOrThrow({ where: { id: anna.id } })).primaryGoal === 'сила', upd.text.slice(0, 200));
  const knee = await call('client_constraints', { clientId: anna.id, add: { type: 'injury', bodyPart: 'колено', description: 'не грузить глубокий присед' } });
  const kneeId = ((knee.data as Array<{ id: string }>) ?? [])[0]?.id;
  check('травма добавлена', !knee.isError && kneeId, knee.text);
  const foreignC = await prisma.clientConstraint.create({ data: { tenantId: other.tenant.id, clientId: stranger.id, type: 'note', description: 'чужое' } });
  const delForeign = await call('client_constraints', { clientId: anna.id, removeId: foreignC.id });
  check('чужое ограничение не снять', delForeign.isError && (await prisma.clientConstraint.findUniqueOrThrow({ where: { id: foreignC.id } })).active);
  const kneeOff = await call('client_constraints', { clientId: anna.id, removeId: kneeId! });
  check('травма снята', !kneeOff.isError && !kneeOff.text.includes('колено'), kneeOff.text);
  await call('client_notes', { clientId: anna.id, text: 'Любит утро' });
  const notes = await call('client_notes', { clientId: anna.id });
  check('заметки', !notes.isError && notes.text.includes('Любит утро'), notes.text);
  const pause = await call('client_pause', { clientId: anna.id, reason: 'sick', days: 3 });
  const unpause = await call('client_pause', { clientId: anna.id, end: true });
  check('пауза и снятие', !pause.isError && !unpause.isError, pause.text + unpause.text);

  console.log('Тело');
  const logged = await call('body_log', { clientId: anna.id, weightKg: 60.8, waistCm: 68 });
  const body = await call('body_get', { clientId: anna.id });
  check('вес и замеры', !logged.isError && body.text.includes('60.8'), body.text.slice(0, 300));
  const ci = await call('checkin_log', { clientId: anna.id, sleep: 4, muscles: 3, energy: 5 });
  check('самочувствие', !ci.isError && (await prisma.dailyCheckIn.count({ where: { clientId: anna.id } })) === 1, ci.text);

  console.log('Тренировки');
  const done = await prisma.workout.create({
    data: { tenantId: owner.tenant.id, clientId: anna.id, coachId: owner.coach.id, title: 'Проверка правки', status: 'completed', startedAt: new Date(Date.now() - 7200_000), completedAt: new Date(Date.now() - 3600_000) },
  });
  const mkEx = async (exerciseId: string, orderIndex: number, w: number) => {
    const we = await prisma.workoutExercise.create({ data: { tenantId: owner.tenant.id, workoutId: done.id, exerciseId, orderIndex } });
    for (const i of [1, 2]) await prisma.workoutSet.create({ data: { tenantId: owner.tenant.id, workoutExerciseId: we.id, setIndex: i, setType: 'working', actualWeightKg: w, actualReps: 8, completed: true } });
    return we;
  };
  const weB = await mkEx(bench.id, 1, 50);
  await mkEx(row.id, 2, 40);
  const wg = await call('workout_get', { workoutId: done.id });
  check('тренировка подробно', !wg.isError && wg.text.includes('setId') && wg.text.includes('50 × 8'), wg.text.slice(0, 300));
  const target = await prisma.workoutSet.findFirstOrThrow({ where: { workoutExerciseId: weB.id, setIndex: 2 } });
  const fix = await call('workout_fix_set', { workoutId: done.id, setId: target.id, weightKg: 52.5 });
  const sets = await prisma.workoutSet.findMany({ where: { workoutExercise: { workoutId: done.id } }, orderBy: [{ workoutExerciseId: 'asc' }, { setIndex: 'asc' }] });
  const fixed = sets.find((x) => x.id === target.id);
  check('подход исправлен', !fix.isError && Number(fixed?.actualWeightKg) === 52.5, fix.text);
  check('остальные подходы целы', sets.length === 4 && sets.filter((x) => x.id !== target.id).every((x) => [50, 40].includes(Number(x.actualWeightKg)) && x.actualReps === 8 && x.completed), sets.map((x) => `${x.actualWeightKg}×${x.actualReps}`));
  check('тренировка помечена «исправлена после завершения»', (await prisma.workout.findUniqueOrThrow({ where: { id: done.id } })).editedAfterCloseAt);
  const strangerW = await prisma.workout.create({ data: { tenantId: other.tenant.id, clientId: stranger.id, coachId: other.coach.id, status: 'completed', completedAt: new Date() } });
  const peekW = await call('workout_get', { workoutId: strangerW.id });
  check('чужую тренировку не открыть', peekW.isError);
  const cm = await call('workout_comment', { workoutId: done.id, text: 'Хорошо держишь технику', reaction: '💪' });
  check('комментарий тренера', !cm.isError && (await prisma.workout.findUniqueOrThrow({ where: { id: done.id } })).coachComment === 'Хорошо держишь технику', cm.text);

  console.log('Питание и привычки');
  const np = await call('nutrition_plan_set', { clientId: anna.id, targetKcal: 2000, protein: 130, fat: 65, carbs: 220, goal: 'похудение', applyTargets: true,
    meals: [{ name: 'Завтрак', time: '8:00', kcal: 500, protein: 30, fat: 15, carbs: 60, items: ['овсянка 60 г', 'творог 150 г'] }] });
  check('план питания', !np.isError && (await call('nutrition_get', { clientId: anna.id })).text.includes('овсянка 60 г'), np.text);
  const water = await call('habit_mark', { clientId: anna.id, waterGlasses: 6 });
  const sleep = await call('habit_mark', { clientId: anna.id, habitId: 'sleep', on: true });
  const habits = await call('habits_get', { clientId: anna.id });
  check('привычки и вода', !water.isError && !sleep.isError && habits.text.includes('sleep'), water.text + sleep.text);

  console.log('Деньги');
  const sold = await call('package_sell', { clientId: anna.id, totalSessions: 10, priceRub: 15000 });
  const pkgId = (sold.data as { id?: string })?.id;
  check('пакет продан', !sold.isError && pkgId, sold.text);
  await call('package_mark', { packageId: pkgId! });
  const marked = await prisma.clientPackage.findUniqueOrThrow({ where: { id: pkgId! } });
  await call('package_mark', { packageId: pkgId!, undo: true });
  check('занятие списано и возвращено', marked.usedSessions === 1 && (await prisma.clientPackage.findUniqueOrThrow({ where: { id: pkgId! } })).usedSessions === 0);
  const foreignPkg = await prisma.clientPackage.create({ data: { tenantId: other.tenant.id, clientId: stranger.id, totalSessions: 5, priceRub: 1 } });
  const markForeign = await call('package_mark', { packageId: foreignPkg.id });
  check('чужой пакет не тронуть', markForeign.isError && (await prisma.clientPackage.findUniqueOrThrow({ where: { id: foreignPkg.id } })).usedSessions === 0);
  const month = await call('money_month', {});
  check('мой бизнес', !month.isError && month.text.includes('revenueRub'), month.text.slice(0, 200));
  const pk = await call('packages_get', { clientId: anna.id });
  check('пакеты клиента', !pk.isError && pk.text.includes('15000'), pk.text.slice(0, 200));

  console.log('Отчёты и материалы');
  const wr = await call('weekly_reports', {});
  check('отчёты за неделю', !wr.isError, wr.text.slice(0, 200));
  const mats = await call('materials_list', {});
  check('материалы', !mats.isError && mats.text.includes('protein'), mats.text.slice(0, 120));
  const ms = await call('material_send', { clientId: anna.id, articleId: 'protein' });
  check('без Telegram — понятный отказ, а не сбой', ms.isError && !ms.text.includes('Сервер Setly не смог'), ms.text);
  const bc = await call('broadcast', { clientIds: [anna.id], text: 'Завтра зал закрыт' });
  check('рассылка', !bc.isError && bc.text.includes('total'), bc.text);
  const bcForeign = await call('broadcast', { clientIds: [stranger.id], text: 'Привет' });
  check('рассылка чужим не уходит', bcForeign.isError || !/"sent":[1-9]/.test(bcForeign.text), bcForeign.text);

  /* ------------------------------ третья пачка (mcp-tools-all.ts) ------------------------------ */
  console.log('Тренировка целиком');
  const past = await call('workout_log_past', { clientId: anna.id, workouts: [{ date: '2026-10-01', title: 'Старый верх', exercises: [{ exerciseId: bench.id, sets: [{ weightKg: 45, reps: 10 }, { weightKg: 47.5, reps: 8 }] }] }] });
  const pastAgain = await call('workout_log_past', { clientId: anna.id, workouts: [{ date: '2026-10-01', title: 'Старый верх', exercises: [{ exerciseId: bench.id, sets: [{ weightKg: 45, reps: 10 }] }] }] });
  check('прошлая тренировка внесена, повтор не задвоен', !past.isError && (past.data as { created?: number })?.created === 1 && (pastAgain.data as { created?: number })?.created === 0, past.text + pastAgain.text);
  const badTpl = await call('workout_assign', { clientId: anna.id, templateId: 'nope' });
  check('неверный шаблон — отказ, пустая тренировка не создана', badTpl.isError && (await prisma.workout.count({ where: { clientId: anna.id, status: 'in_progress' } })) === 0, badTpl.text);
  const tplC = await call('workout_templates', { action: 'create', title: 'Шаблон верх', exercises: [{ exerciseId: bench.id, name: 'Жим лёжа MCP', sets: 3, reps: 8, weightKg: 50 }] });
  const tplId = (tplC.data as { id?: string })?.id;
  check('шаблон тренировки', !tplC.isError && tplId && (await call('workout_templates', { action: 'list' })).text.includes('Шаблон верх'), tplC.text);
  const inFuture = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10);
  const assigned = await call('workout_assign', { clientId: anna.id, templateId: tplId!, at: `${inFuture}T10:00` });
  const aw = (assigned.data as { workoutId?: string })?.workoutId;
  check('назначена по шаблону', !assigned.isError && aw && (await prisma.workout.findUniqueOrThrow({ where: { id: aw } })).status === 'planned', assigned.text);
  const st = await call('workout_manage', { workoutId: aw!, action: 'start' });
  check('начата', !st.isError && (await prisma.workout.findUniqueOrThrow({ where: { id: aw! } })).status === 'in_progress', st.text.slice(0, 200));
  const addEx = await call('workout_manage', { workoutId: aw!, action: 'add_exercise', exerciseId: row.id });
  const noteW = await call('workout_manage', { workoutId: aw!, action: 'note', note: 'новый зал' });
  check('упражнение и комментарий', !addEx.isError && !noteW.isError && addEx.text.includes('Тяга MCP'), addEx.text + noteW.text);
  const comp = await call('workout_manage', { workoutId: aw!, action: 'complete' });
  check('завершена', !comp.isError && (await prisma.workout.findUniqueOrThrow({ where: { id: aw! } })).status === 'completed', comp.text);
  const an = await call('ai_analysis', { kind: 'workout', workoutId: aw! });
  check('разбор тренировки', !an.isError && an.text.includes('headline'), an.text.slice(0, 200));
  const del = await call('workout_manage', { workoutId: aw!, action: 'delete' });
  check('удалена', !del.isError && !(await prisma.workout.findUnique({ where: { id: aw! } })), del.text);
  const foreignW2 = await call('workout_manage', { workoutId: strangerW.id, action: 'delete' });
  check('чужую не удалить', foreignW2.isError && Boolean(await prisma.workout.findUnique({ where: { id: strangerW.id } })));
  const missed = await prisma.workout.create({ data: { tenantId: owner.tenant.id, clientId: anna.id, coachId: owner.coach.id, title: 'Низ', status: 'planned', scheduledAt: new Date(Date.now() - 2 * 86_400_000), programWeek: 1, programDay: 2, mode: 'online' } });
  const skip = await call('missed_session', { workoutId: missed.id, action: 'skip' });
  check('пропуск отмечен', !skip.isError && (await prisma.workout.findUniqueOrThrow({ where: { id: missed.id } })).status === 'skipped', skip.text);
  await call('workout_templates', { action: 'delete', templateId: tplId! });

  console.log('Программа: ещё');
  const alt = await call('exercise_alternatives', { clientId: anna.id, exerciseId: bench.id });
  check('замены упражнения', !alt.isError, alt.text.slice(0, 200));
  const swap = await call('program_swap', { clientId: anna.id, fromExerciseId: bench.id, toExerciseId: row.id, day: 1, scope: 'day' });
  const afterSwap = (await prisma.clientProgram.findFirstOrThrow({ where: { clientId: anna.id } })).plan as typeof plan;
  // в 1-й неделе тяга уже стоит в этом дне — там замены нет (ALREADY_IN_DAY), во 2-й и 3-й жим стал тягой
  check('замена в программе', !swap.isError && afterSwap.slice(1).every((w) => !w.days[0]!.exercises.some((e) => e.exerciseId === bench.id) && w.days[0]!.exercises.some((e) => e.exerciseId === row.id)), swap.text);
  const imp = await call('program_import', { clientId: boris.id, title: 'Из таблицы', weeks: 2, mode: 'as_is', days: [{ title: 'А', exercises: [{ exerciseId: bench.id, sets: 3, repsMin: 8, repsMax: 10, weightKg: 40 }] }] });
  const impDraft = (imp.data as { draftId?: string })?.draftId;
  const impSaved = impDraft ? await call('program_save_draft', { draftId: impDraft }) : null;
  check('перенос программы черновиком', !imp.isError && impSaved && !impSaved.isError && (await prisma.clientProgram.findFirstOrThrow({ where: { clientId: boris.id } })).title === 'Из таблицы', imp.text.slice(0, 300));
  const str = await call('strength_set', { clientId: anna.id, bench: 55, squat: 70 });
  check('силовые', !str.isError && str.text.includes('55'), str.text.slice(0, 200));

  console.log('Статистика и обзоры');
  const kinds = ['achievements', 'gamification', 'insights', 'momentum', 'muscle_week', 'load_weeks', 'readiness_history', 'sleep', 'strength_index', 'progress', 'assigned', 'checkin_today'];
  const statErr: string[] = [];
  for (const kind of kinds) { const r = await call('client_stats', { clientId: anna.id, kind }); if (r.isError) statErr.push(`${kind}: ${r.text}`); if (kind === 'gamification' && r.text.includes('league')) statErr.push('лига с чужими видна'); }
  const eh = await call('client_stats', { clientId: anna.id, kind: 'exercise_history', exerciseId: bench.id });
  if (eh.isError) statErr.push(`exercise_history: ${eh.text}`);
  check('вся статистика клиента', statErr.length === 0, statErr);
  const ovErr: string[] = [];
  for (const kind of ['feed', 'checkins_today', 'chat_unread', 'nutrition', 'weekly', 'first_steps']) { const r = await call('coach_overview', { kind }); if (r.isError) ovErr.push(`${kind}: ${r.text}`); }
  check('обзоры тренера', ovErr.length === 0, ovErr);

  console.log('Питание, привычки, записи');
  const freq = await call('nutrition_manage', { clientId: anna.id, action: 'frequent' });
  check('частая еда', !freq.isError, freq.text.slice(0, 200));
  const strangerEntry = await prisma.nutritionEntry.create({ data: { tenantId: other.tenant.id, clientId: stranger.id, name: 'чужое', kcal: 100, loggedAt: new Date() } });
  const delStr = await call('nutrition_manage', { clientId: anna.id, action: 'delete_entry', entryId: strangerEntry.id });
  check('чужую запись еды не удалить', delStr.isError && Boolean(await prisma.nutritionEntry.findUnique({ where: { id: strangerEntry.id } })));
  const myEntry = await prisma.nutritionEntry.findFirstOrThrow({ where: { clientId: anna.id } });
  const delMine = await call('nutrition_manage', { clientId: anna.id, action: 'delete_entry', entryId: myEntry.id });
  check('свою запись еды удалить', !delMine.isError && !(await prisma.nutritionEntry.findUnique({ where: { id: myEntry.id } })), delMine.text);
  const hc = await call('habits_config', { clientId: anna.id, off: ['steps'], addCustom: [{ title: 'Растяжка', emoji: '🧘' }] });
  check('настройка привычек', !hc.isError && hc.text.includes('Растяжка') && /"off":\[[^\]]*"steps"/.test(hc.text), hc.text);
  const myNote = await prisma.clientNote.findFirstOrThrow({ where: { clientId: anna.id } });
  const ed = await call('record_edit', { kind: 'note', recordId: myNote.id, action: 'edit', text: 'Любит утро, не любит выпады' });
  check('заметка исправлена', !ed.isError && (await prisma.clientNote.findUniqueOrThrow({ where: { id: myNote.id } })).text.includes('выпады'), ed.text);
  const strangerNote = await prisma.clientNote.create({ data: { tenantId: other.tenant.id, clientId: stranger.id, text: 'чужая' } });
  const edF = await call('record_edit', { kind: 'note', recordId: strangerNote.id, action: 'delete' });
  check('чужую заметку не тронуть', edF.isError && Boolean(await prisma.clientNote.findUnique({ where: { id: strangerNote.id } })));
  const meas = await prisma.bodyMeasurement.findFirstOrThrow({ where: { clientId: anna.id } });
  const md = await call('record_edit', { kind: 'measurement', recordId: meas.id, action: 'delete' });
  check('замер удалён', !md.isError && !(await prisma.bodyMeasurement.findUnique({ where: { id: meas.id } })), md.text);
  const g1 = await call('gyms', { clientId: anna.id, action: 'add', name: 'Зал у дома' });
  const gl = (await call('gyms', { clientId: anna.id, action: 'list' })).data as { gyms?: Array<{ id: string; name: string; home: boolean }> };
  const newGym = gl?.gyms?.find((g) => g.name === 'Зал у дома');
  const gm = newGym ? await call('gyms', { clientId: anna.id, action: 'set_main', gymId: newGym.id }) : null;
  check('залы: новый и основной', !g1.isError && gm && !gm.isError && gm.text.includes('Зал у дома'), g1.text);
  const nudge = await call('client_send', { clientId: anna.id, what: 'nudge' });
  check('напоминание без Telegram — понятный отказ', nudge.isError ? !nudge.text.includes('Сервер Setly не смог') : true, nudge.text);

  console.log('Тренер и настройки');
  const bh = await call('booking_hours', { action: 'set', enabled: true, days: { '1': { from: '09:00', to: '18:00' }, '3': { from: '10:00', to: '14:00' } }, slotMinutes: 60, minNoticeHours: 3 });
  check('часы самозаписи', !bh.isError && (await call('booking_hours', { action: 'get' })).text.includes('09:00'), bh.text);
  const cs = await call('coach_settings', { paymentDetails: 'Карта Т-банк 2200…', weeklyRecaps: true });
  check('настройки тренера', !cs.isError && cs.text.includes('2200'), cs.text.slice(0, 200));
  const bt = await call('broadcast_templates', { action: 'create', title: 'Праздник', text: 'Зал закрыт 31-го' });
  check('шаблон рассылки', !bt.isError && (await call('broadcast_templates', { action: 'list' })).text.includes('Праздник'), bt.text);
  const rc = await call('recipes', { action: 'create', title: 'Омлет MCP', meals: ['breakfast'], minutes: 10, servings: 1, items: [{ ingredientId: 'egg', grams: 150 }, { ingredientId: 'milk', grams: 50 }], steps: ['Взбить', 'Пожарить'] });
  check('рецепт', !rc.isError && (await call('recipes', { action: 'list' })).text.includes('Омлет MCP'), rc.text);
  const inv = await prisma.packageInvoice.create({ data: { id: crypto.randomUUID(), tenantId: owner.tenant.id, clientId: anna.id, totalSessions: 8, priceRub: 12000 } });
  const ic = await call('invoice_manage', { invoiceId: inv.id, action: 'cancel' });
  check('счёт отменён', !ic.isError && (await prisma.packageInvoice.findUniqueOrThrow({ where: { id: inv.id } })).status === 'cancelled', ic.text);
  const fav = await call('exercise_favorites', { action: 'add', exerciseId: curl.id });
  check('избранное', !fav.isError && (await call('exercise_favorites', { action: 'list' })).text.includes('Сгибания MCP'), fav.text);
  await call('exercise_favorites', { action: 'remove', exerciseId: curl.id });

  console.log('Удаление клиента');
  const wrongName = await call('client_remove', { clientId: veraId!, confirmName: 'Анна MCP' });
  check('чужое имя — ничего не удалено', wrongName.isError && (await prisma.client.findUniqueOrThrow({ where: { id: veraId! } })).status === 'active', wrongName.text);
  const removed = await call('client_remove', { clientId: veraId!, confirmName: 'вера mcp' });
  check('клиент отвязан', !removed.isError && (await prisma.client.findUniqueOrThrow({ where: { id: veraId! } })).status !== 'active', removed.text);
  check('всего инструментов — 72', tools.length === 72, tools.length);
  // 310 внутренних вызовов подряд — больше общего потолка 300 в минуту на адрес
  let limited = 0;
  for (let i = 0; i < 310; i++) if ((await call('clients_list', {})).isError) limited += 1;
  check('внутренние вызовы не упираются в общий потолок сервера', limited === 0, limited);
  const outside = await Promise.all(Array.from({ length: 5 }, () => fetch(`${base}/health`)));
  check('снаружи сервер отвечает как обычно', outside.every((r) => r.status === 200));
  if (process.env.SHOW) for (const [k, v] of Object.entries({ clients, overview, prog, found, edit, food, hist, chat, today, progress })) console.log(`\n--- ${k} (${v.text.length} знаков)\n${v.text.slice(0, 1500)}`);
} finally {
  // всё, что инструменты могли завести в тенантах проверки; дважды — из-за связей между таблицами
  const MODELS = ['chatMessage', 'nutritionEntry', 'workoutSet', 'workoutExercise', 'workout', 'clientProgram', 'clientConstraint', 'clientNote',
    'measurement', 'bodyMeasurement', 'dailyCheckIn', 'habitLog', 'waterLog', 'clientPackage', 'packageInvoice', 'nutritionPlan', 'programTemplate', 'workoutTemplate', 'broadcastTemplate', 'coachRecipe', 'exerciseFavorite', 'clientGym', 'parsedWorkoutInput', 'aiRequest', 'readinessScore', 'client'];
  for (let round = 0; round < 2; round++) {
    for (const t of [owner.tenant.id, other.tenant.id]) {
      for (const m of MODELS) {
        const model = (prisma as unknown as Record<string, { deleteMany?: (q: unknown) => Promise<unknown> }>)[m];
        await model?.deleteMany?.({ where: { tenantId: t } }).catch((e: Error) => { if (round) console.log(`уборка ${m}:`, e.message.split('\n').pop()); });
      }
    }
  }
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
