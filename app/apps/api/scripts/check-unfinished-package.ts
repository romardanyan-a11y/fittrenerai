/**
 * Проверка без базы: незавершённая тренировка и занятие из пакета (решения владельца 04.11.2026).
 * Настоящий server.ts поверх хранилища в памяти: автосохранение занятие не списывает и при удалении
 * не возвращает, ответ «Сохранить» и обычное завершение — как раньше; запись тренера, начатая самим
 * клиентом, спасается, а для тренера остаётся очной. Ограничений базы и каскадов здесь нет.
 *
 *   pnpm --filter @fit/api exec tsx scripts/check-unfinished-package.ts
 */
import crypto from 'node:crypto';
import { rowsOf, type Row } from './fake-prisma.js';

const PORT = 8819;
Object.assign(process.env, {
  NODE_ENV: 'test', PORT: String(PORT), HOST: '127.0.0.1', INVITE_SECRET: 'local-invite-secret', TELEGRAM_BOT_TOKEN: 'local-fake-token',
  TELEGRAM_BOT_USERNAME: 'FakeBot', TELEGRAM_API_BASE: 'http://telegram.fake', TRUST_PROXY: '1',
});
for (const k of ['TELEGRAM_NEW_BOT_TOKEN', 'WEB_DIST', 'YOOKASSA_SHOP_ID', 'TELEGRAM_WEBHOOK_URL', 'RENDER_EXTERNAL_URL', 'DATABASE_URL']) delete process.env[k];

// Telegram — подставной: запоминаем, что бот отправил; failTelegram — сбой отправки
const sent: Array<{ method: string; body: Row }> = [];
let failTelegram = false;
const realFetch = globalThis.fetch;
globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
  const m = /^http:\/\/telegram\.fake\/bot[^/]+\/(\w+)/.exec(String(url));
  if (!m) return realFetch(url, init);
  if (failTelegram) throw new Error('telegram недоступен');
  sent.push({ method: m[1]!, body: JSON.parse(String(init?.body ?? '{}')) });
  return new Response(JSON.stringify({ ok: true, result: {} }), { headers: { 'content-type': 'application/json' } });
}) as typeof fetch;

await import('../src/server.js');
const { issueToken } = await import('../src/auth.js');
const { runUnfinishedWorkouts } = await import('../src/unfinished-workouts.js');
const db = (globalThis as Row).prisma;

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

const H = 3_600_000;
// полдень по Москве: окно бота с 9 до 21
const NOW = new Date(); NOW.setUTCHours(9, 0, 0, 0);
const COACH_TG = '200';
const tenant = await db.tenant.create({ data: { name: 'Илья', type: 'solo_coach' } });
const coachUser = await db.user.create({ data: { telegramUserId: COACH_TG, displayName: 'Илья' } });
const coachProfile = await db.coachProfile.create({ data: { tenantId: tenant.id, userId: coachUser.id } });
const coachToken = await issueToken({ userId: coachUser.id, tenantId: tenant.id, role: 'owner' });

let nextTg = 300;
/** Клиент тренера со своим Telegram; связи кладём в строку: хранилище само их не строит. */
async function newClient(name: string) {
  const user = await db.user.create({ data: { telegramUserId: String(nextTg++), displayName: name } });
  await db.tenantMembership.create({ data: { tenantId: tenant.id, userId: user.id, role: 'client', status: 'active' } });
  const client = await db.client.create({
    data: {
      tenantId: tenant.id, coachId: coachProfile.id, userId: user.id, fullName: name, timeZone: 'Europe/Moscow', pauses: [],
      coach: { comebackNudges: true, user: coachUser },
    },
  });
  return { user, client, token: await issueToken({ userId: user.id, tenantId: tenant.id, role: 'client' }), chat: user.telegramUserId as string };
}
type Person = Awaited<ReturnType<typeof newClient>>;

/** Занятие: один рабочий подход отмечен сутки с лишним назад. */
const doneExercises = (updatedAt: Date) => [{
  id: crypto.randomUUID(), exerciseId: 'ex_bench', orderIndex: 1, notes: null,
  exercise: { id: 'ex_bench', nameRu: 'Жим лёжа', nameEn: 'bench press', equipment: 'barbell', muscles: [], media: [] },
  sets: [{ id: crypto.randomUUID(), setIndex: 1, setType: 'working', completed: true, actualWeightKg: 40, actualReps: 8, plannedWeightKg: 40, plannedReps: 8, rpe: null, notes: null, media: [], updatedAt }],
}];

/** Брошенная тренировка: простаивает idleH часов. */
async function workout(p: Person, over: Row = {}, idleH = 25) {
  const last = new Date(NOW.getTime() - idleH * H);
  return db.workout.create({
    data: {
      tenantId: tenant.id, clientId: p.client.id, coachId: coachProfile.id, title: 'Верх тела', status: 'in_progress', mode: 'online', source: 'manual',
      startedAt: new Date(last.getTime() - H), lastActiveAt: last, unfinishedNoticeAt: null, startedByClient: false, autoSaved: false, gymId: null, programWeek: null,
      completedAt: null, scheduledAt: null, notes: null, exercises: doneExercises(last),
      client: { ...p.client, user: p.user, tenant },
      ...over,
    },
  });
}
const pack = (p: Person, over: Row = {}) => db.clientPackage.create({
  data: {
    tenantId: tenant.id, clientId: p.client.id, totalSessions: 10, usedSessions: 3, priceRub: 10000, status: 'active', autoDeduct: true,
    endsAt: null, purchasedAt: new Date(NOW.getTime() - 30 * 24 * H), ...over,
  },
});
const period = (p: Person) => pack(p, { autoDeduct: false, totalSessions: 0, usedSessions: 5, endsAt: new Date(NOW.getTime() + 20 * 24 * H) });

const pkgRow = (id: string) => rowsOf('clientPackage').find((x) => x.id === id)!;
const wRow = (id: string) => rowsOf('workout').find((x) => x.id === id)!;
const call = async (method: string, path: string, token: string, body?: unknown) => {
  const res = await realFetch(BASE + path, {
    method,
    headers: { authorization: `Bearer ${token}`, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  return (await res.json()) as { data: Row | null; error: { code: string } | null };
};
const messagesTo = (chat: string) => sent.filter((m) => m.method === 'sendMessage' && String(m.body.chat_id) === chat).map((m) => String(m.body.text));
const coachAsked = (from: number) => sent.slice(from).filter((m) => m.method === 'sendMessage' && String(m.body.chat_id) === COACH_TG && String(m.body.text).includes('Занятие не списано'));
const SECRET = crypto.createHmac('sha256', process.env.INVITE_SECRET!).update('tg-webhook').digest('hex').slice(0, 48);
const pressSave = (p: Person, workoutId: string) => realFetch(`${BASE}/telegram/webhook`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', 'x-telegram-bot-api-secret-token': SECRET },
  body: JSON.stringify({
    update_id: 1,
    callback_query: { id: 'q1', from: { id: Number(p.chat) }, data: `uw:${workoutId}`, message: { message_id: 1, chat: { id: Number(p.chat) }, text: 'Сохранить?' } },
  }),
});

console.log('автосохранение через сутки: занятие не списано, удаление не возвращает:');
{
  const anna = await newClient('Анна');
  const pkg = await pack(anna);
  const w = await workout(anna);
  const from = sent.length;
  expect('сохранили одну', (await runUnfinishedWorkouts(NOW)).saved >= 1, true);
  expect('тренировка закрыта', wRow(w.id).status, 'completed');
  expect('помечена автосохранённой', wRow(w.id).autoSaved, true);
  expect('занятие не списано', pkgRow(pkg.id).usedSessions, 3);
  const asked = coachAsked(from);
  expect('тренеру одно сообщение', asked.length, 1);
  expect('в нём имя, название и что нажать', asked[0]?.body.text,
    'Анна — тренировка «Верх тела» сохранена автоматически: сам клиент её не завершил. Занятие не списано — если оно было, нажмите «Отметить занятие» в пакете.');
  expect('кнопка ведёт в карточку клиента', String(asked[0]?.body.reply_markup?.inline_keyboard?.[0]?.[0]?.web_app?.url ?? '').endsWith(`/clients/${anna.client.id}`), true);
  expect('клиенту отчёт ушёл', messagesTo(anna.chat).filter((t) => t.includes('завершена')).length, 1);
  expect('клиенту ни слова про списание и остаток', messagesTo(anna.chat).filter((t) => /Пакет|списан/.test(t)), []);
  const again = sent.length;
  await runUnfinishedWorkouts(NOW);
  expect('второй проход ничего не меняет', [pkgRow(pkg.id).usedSessions, coachAsked(again).length], [3, 0]);
  const del = await call('DELETE', `/workouts/${w.id}`, coachToken);
  expect('удаление: занятие не вернулось', del.data?.packageReturned, false);
  expect('пакет не вырос', pkgRow(pkg.id).usedSessions, 3);
}

console.log('ответ «Сохранить» в боте — действие человека: списывает, удаление возвращает:');
{
  const boris = await newClient('Борис');
  const pkg = await pack(boris);
  const w = await workout(boris, { unfinishedNoticeAt: new Date(NOW.getTime() - H) }, 4);
  await pressSave(boris, w.id);
  expect('тренировка закрыта', wRow(w.id).status, 'completed');
  expect('не автосохранённая', wRow(w.id).autoSaved, false);
  expect('занятие списано', pkgRow(pkg.id).usedSessions, 4);
  const del = await call('DELETE', `/workouts/${w.id}`, boris.token);
  expect('удаление: занятие вернулось', [del.data?.packageReturned, pkgRow(pkg.id).usedSessions], [true, 3]);
}

console.log('обычное завершение: списывает, удаление возвращает:');
{
  const vera = await newClient('Вера');
  const pkg = await pack(vera);
  const w = await workout(vera, {}, 1);
  const r = await call('POST', `/workouts/${w.id}/complete`, vera.token, {});
  expect('завершена', r.data?.ok, true);
  expect('занятие списано', pkgRow(pkg.id).usedSessions, 4);
  expect('в отчёте остаток пакета', messagesTo(vera.chat).filter((t) => t.includes('Пакет: осталось 6 из 10')).length, 1);
  const del = await call('DELETE', `/workouts/${w.id}`, coachToken);
  expect('удаление: занятие вернулось', [del.data?.packageReturned, pkgRow(pkg.id).usedSessions], [true, 3]);
}

console.log('абонемент на срок: посещение считается и откатывается как было, тренеру не пишем:');
{
  const gleb = await newClient('Глеб');
  const pkg = await period(gleb);
  const w = await workout(gleb);
  const from = sent.length;
  await runUnfinishedWorkouts(NOW);
  expect('посещение посчитано', pkgRow(pkg.id).usedSessions, 6);
  expect('тренеру про занятие не пишем', coachAsked(from).length, 0);
  const del = await call('DELETE', `/workouts/${w.id}`, coachToken);
  expect('удаление: посещение откатилось, занятие не «вернулось»', [del.data?.packageReturned, pkgRow(pkg.id).usedSessions], [false, 5]);
}

console.log('удаление возвращает только в тот пакет, откуда списала сама тренировка:');
{
  // 11-я тренировка при пакете 10 из 10: списывать было неоткуда
  const pasha = await newClient('Паша');
  const full = await pack(pasha, { usedSessions: 10, status: 'exhausted' });
  const eleventh = await workout(pasha, {}, 1);
  await call('POST', `/workouts/${eleventh.id}/complete`, pasha.token, {});
  expect('завершение без занятий ничего не записало', [wRow(eleventh.id).packageId ?? null, pkgRow(full.id).usedSessions], [null, 10]);
  const delEleventh = await call('DELETE', `/workouts/${eleventh.id}`, coachToken);
  expect('удаление: пакет не вырос и не открылся', [delEleventh.data?.packageReturned, pkgRow(full.id).usedSessions, pkgRow(full.id).status], [false, 10, 'exhausted']);

  // импорт и всё старое без записи о списании — датировано после покупки, но пакет не меняется
  const roma = await newClient('Рома');
  const romaPack = await pack(roma);
  const imported = await workout(roma, { status: 'completed', source: 'import', completedAt: new Date(NOW.getTime() - H) });
  const delImported = await call('DELETE', `/workouts/${imported.id}`, coachToken);
  expect('импортированная: занятие не появилось', [delImported.data?.packageReturned, pkgRow(romaPack.id).usedSessions], [false, 3]);

  // подход в понедельник, вечером продан новый пакет, «Сохранить» во вторник: списал новый, хотя куплен позже подхода
  const sasha = await newClient('Саша');
  const oldPack = await pack(sasha, { usedSessions: 10, status: 'exhausted' });
  const newPack = await pack(sasha, { usedSessions: 0, purchasedAt: new Date(NOW.getTime() - 14 * H) });
  const monday = await workout(sasha, { unfinishedNoticeAt: new Date(NOW.getTime() - H) }, 15);
  await pressSave(sasha, monday.id);
  expect('списано из нового, записан он же', [pkgRow(newPack.id).usedSessions, wRow(monday.id).packageId], [1, newPack.id]);
  const delMonday = await call('DELETE', `/workouts/${monday.id}`, coachToken);
  expect('удаление: вернулось в новый, старый не тронут', [delMonday.data?.packageReturned, pkgRow(newPack.id).usedSessions, pkgRow(oldPack.id).usedSessions, pkgRow(oldPack.id).status], [true, 0, 10, 'exhausted']);

  // записанный пакет заменён новым: архивный не оживает, новый тоже не растёт
  const tanya = await newClient('Таня');
  const replaced = await pack(tanya);
  const beforeSale = await workout(tanya, {}, 1);
  await call('POST', `/workouts/${beforeSale.id}/complete`, tanya.token, {});
  pkgRow(replaced.id).status = 'archived';
  const current = await pack(tanya, { usedSessions: 2, purchasedAt: new Date(NOW.getTime() - H) });
  const delBeforeSale = await call('DELETE', `/workouts/${beforeSale.id}`, coachToken);
  expect('архивный пакет: ничего не возвращаем', [delBeforeSale.data?.packageReturned, pkgRow(replaced.id).usedSessions, pkgRow(current.id).usedSessions], [false, 4, 2]);

  // посещение: откатывается в тот абонемент, где посчитано
  const uliya = await newClient('Юля');
  const firstPeriod = await period(uliya);
  const visited = await workout(uliya, {}, 1);
  await call('POST', `/workouts/${visited.id}/complete`, uliya.token, {});
  expect('посещение записано на тренировке', [pkgRow(firstPeriod.id).usedSessions, wRow(visited.id).packageId], [6, firstPeriod.id]);
  pkgRow(firstPeriod.id).status = 'archived';
  const secondPeriod = await period(uliya);
  const delVisited = await call('DELETE', `/workouts/${visited.id}`, coachToken);
  expect('абонемент заменён: новый не тронут', [delVisited.data?.packageReturned, pkgRow(firstPeriod.id).usedSessions, pkgRow(secondPeriod.id).usedSessions], [false, 6, 5]);
}

console.log('нечего спрашивать у тренера:');
{
  const dina = await newClient('Дина');
  const w1 = await workout(dina);
  let from = sent.length;
  await runUnfinishedWorkouts(NOW);
  expect('нет пакета — молчим', [wRow(w1.id).status, coachAsked(from).length], ['completed', 0]);

  const egor = await newClient('Егор');
  const manual = await pack(egor, { autoDeduct: false });
  from = sent.length;
  const w2 = await workout(egor);
  await runUnfinishedWorkouts(NOW);
  expect('пакет без автосписания — молчим и не трогаем', [wRow(w2.id).status, coachAsked(from).length, pkgRow(manual.id).usedSessions], ['completed', 0, 3]);

  const zoya = await newClient('Зоя');
  const carried = await pack(zoya);
  from = sent.length;
  const w3 = await workout(zoya, { source: 'carryover' });
  await runUnfinishedWorkouts(NOW);
  expect('«Добить» — не занятие, молчим', [wRow(w3.id).status, coachAsked(from).length, pkgRow(carried.id).usedSessions], ['completed', 0, 3]);
}

console.log('сбой Telegram не ломает автосохранение:');
{
  const ivan = await newClient('Иван');
  const pkg = await pack(ivan);
  const w = await workout(ivan);
  failTelegram = true;
  await runUnfinishedWorkouts(NOW).catch(() => null);
  failTelegram = false;
  expect('тренировка закрыта, занятие не списано', [wRow(w.id).status, wRow(w.id).autoSaved, pkgRow(pkg.id).usedSessions], ['completed', true, 3]);
}

console.log('запись тренера, начатая клиентом: спасается, для тренера остаётся очной:');
{
  const katya = await newClient('Катя');
  const pkg = await pack(katya);
  const w = await workout(katya, { status: 'planned', mode: 'inperson', startedAt: null, lastActiveAt: null, scheduledAt: new Date(NOW.getTime() - 30 * H), exercises: [] });
  const started = await call('POST', `/workouts/${w.id}/start`, katya.token);
  expect('начата', [started.error, wRow(w.id).status], [null, 'in_progress']);
  expect('признак стоит, режим очный', [wRow(w.id).startedByClient, wRow(w.id).mode], [true, 'inperson']);
  // тренер заходит в уже начатую — кто начал первым, тот и начал
  await call('POST', `/workouts/${w.id}/start`, coachToken);
  expect('повторный старт тренера признак не снимает', wRow(w.id).startedByClient, true);

  // прошло 4 часа без действий
  const last = new Date(NOW.getTime() - 4 * H);
  Object.assign(wRow(w.id), { startedAt: new Date(last.getTime() - H), lastActiveAt: last, exercises: doneExercises(last) });
  let from = sent.length;
  await runUnfinishedWorkouts(NOW);
  expect('через 3 часа бот спрашивает клиента', sent.slice(from).filter((m) => String(m.body.chat_id) === katya.chat && String(m.body.text).includes('Сохранить?')).length, 1);
  expect('и пока не закрывает', wRow(w.id).status, 'in_progress');

  // прошли сутки
  const old = new Date(NOW.getTime() - 25 * H);
  Object.assign(wRow(w.id), { startedAt: new Date(old.getTime() - H), lastActiveAt: old, exercises: doneExercises(old) });
  from = sent.length;
  await runUnfinishedWorkouts(NOW);
  expect('через сутки сохранена без списания', [wRow(w.id).status, wRow(w.id).autoSaved, pkgRow(pkg.id).usedSessions], ['completed', true, 3]);
  expect('тренеру сказали', coachAsked(from).length, 1);
  expect('режим так и остался очным', wRow(w.id).mode, 'inperson');
  const denied = await call('DELETE', `/workouts/${w.id}`, katya.token);
  expect('клиент очную не удаляет', denied.error?.code, 'FORBIDDEN');
  const del = await call('DELETE', `/workouts/${w.id}`, coachToken);
  expect('тренер удаляет, занятие не возвращается', [del.data?.packageReturned, pkgRow(pkg.id).usedSessions], [false, 3]);
}

console.log('запись, начатую тренером, не трогаем:');
{
  const lev = await newClient('Лев');
  const pkg = await pack(lev);
  const w = await workout(lev, { status: 'planned', mode: 'inperson', startedAt: null, lastActiveAt: null, scheduledAt: new Date(NOW.getTime() - 30 * H), exercises: [] });
  await call('POST', `/workouts/${w.id}/start`, coachToken);
  expect('признака нет', wRow(w.id).startedByClient, false);
  await call('POST', `/workouts/${w.id}/start`, lev.token);
  expect('клиент зашёл в начатую тренером — признака всё равно нет', wRow(w.id).startedByClient, false);
  const old = new Date(NOW.getTime() - 25 * H);
  Object.assign(wRow(w.id), { startedAt: new Date(old.getTime() - H), lastActiveAt: old, exercises: doneExercises(old) });
  const from = sent.length;
  await runUnfinishedWorkouts(NOW);
  expect('бот молчит, тренировка идёт', [wRow(w.id).status, sent.slice(from).filter((m) => String(m.body.chat_id) === lev.chat).length, pkgRow(pkg.id).usedSessions], ['in_progress', 0, 3]);
  const done = await call('POST', `/workouts/${w.id}/complete`, coachToken, {});
  expect('завершение тренера списывает', [done.data?.ok, pkgRow(pkg.id).usedSessions], [true, 4]);
}

console.log('клиент начал, отменил, потом начал тренер — признак снят:');
{
  const mila = await newClient('Мила');
  const w = await workout(mila, { status: 'planned', mode: 'inperson', startedAt: null, lastActiveAt: null, scheduledAt: new Date(Date.now() + H), exercises: [] });
  await call('POST', `/workouts/${w.id}/start`, mila.token);
  expect('начала клиент', wRow(w.id).startedByClient, true);
  const cancelled = await call('POST', `/workouts/${w.id}/cancel`, mila.token, {});
  expect('запись вернулась в расписание', cancelled.data?.status, 'planned');
  await call('POST', `/workouts/${w.id}/start`, coachToken);
  expect('теперь начал тренер', wRow(w.id).startedByClient, false);
}

console.log('отмена: старая кнопка гаснет, новый запуск считается заново:');
{
  const vera = await newClient('Вера');
  const pkg = await pack(vera);
  const w = await workout(vera, { status: 'planned', mode: 'inperson', startedAt: null, lastActiveAt: null, scheduledAt: new Date(Date.now() + H), exercises: doneExercises(new Date(NOW.getTime() - 4 * H)) });
  await call('POST', `/workouts/${w.id}/start`, vera.token);
  await db.workout.update({ where: { id: w.id }, data: { lastActiveAt: new Date(NOW.getTime() - 4 * H), unfinishedNoticeAt: new Date(NOW.getTime() - H) } });
  await call('POST', `/workouts/${w.id}/cancel`, vera.token, {});
  expect('простой и вопрос стёрты', [wRow(w.id).lastActiveAt, wRow(w.id).unfinishedNoticeAt], [null, null]);
  await call('POST', `/workouts/${w.id}/start`, coachToken);
  await pressSave(vera, w.id);
  expect('старая кнопка не закрыла занятие тренера', [wRow(w.id).status, pkgRow(pkg.id).usedSessions], ['in_progress', 3]);

  // очная, начатая тренером, и кнопка: сама собой такой пары быть не может, но занятие она не закроет
  const yana = await newClient('Яна');
  const pkg2 = await pack(yana);
  const w2 = await workout(yana, { mode: 'inperson', unfinishedNoticeAt: new Date(NOW.getTime() - H) }, 4);
  await pressSave(yana, w2.id);
  expect('очную тренера кнопка не трогает', [wRow(w2.id).status, pkgRow(pkg2.id).usedSessions], ['in_progress', 3]);
}

console.log('клиент ушёл от тренера — тренеру про занятие не пишем:');
{
  const gleb = await newClient('Глеб');
  await pack(gleb);
  await db.client.update({ where: { id: gleb.client.id }, data: { status: 'archived' } });
  const w = await workout(gleb, { client: { ...rowsOf('client').find((x) => x.id === gleb.client.id), user: gleb.user, tenant } });
  const from = sent.length;
  await runUnfinishedWorkouts(NOW);
  expect('сохранена, сообщения тренеру нет', [wRow(w.id).status, coachAsked(from).length], ['completed', 0]);
}

console.log('тренер и автосохранение разом — занятие не задваивается:');
{
  const nina = await newClient('Нина');
  const pkg = await pack(nina);
  const w = await workout(nina, { mode: 'inperson', startedByClient: true });
  await runUnfinishedWorkouts(NOW);
  expect('успело автосохранение', [wRow(w.id).autoSaved, pkgRow(pkg.id).usedSessions], [true, 3]);
  const late = await call('POST', `/workouts/${w.id}/complete`, coachToken, {});
  expect('завершение тренера опоздало: без отчёта и списания', [late.data?.ok, late.data?.report, pkgRow(pkg.id).usedSessions], [true, null, 3]);

  const olga = await newClient('Ольга');
  const pkg2 = await pack(olga);
  const w2 = await workout(olga, { mode: 'inperson', startedByClient: true });
  await call('POST', `/workouts/${w2.id}/complete`, coachToken, {});
  const from = sent.length;
  await runUnfinishedWorkouts(NOW);
  expect('успел тренер: списано раз, автосохранения нет', [pkgRow(pkg2.id).usedSessions, wRow(w2.id).autoSaved, coachAsked(from).length], [4, false, 0]);
}

console.log(failed === 0 ? '\nНезавершённая тренировка и занятия считаются как задумано.' : `\nНе сошлось: ${failed}`);
process.exit(failed === 0 ? 0 : 1);
