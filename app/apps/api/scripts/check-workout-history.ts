/**
 * Прошлые тренировки, заметки к упражнениям и анимации в «Прогрессе» — на живой базе
 * (владелец 09.10.2026):
 *  1. удалить проведённую: пропала из истории, занятие вернулось в пакет; клиент тренера
 *     очную не удаляет;
 *  2. заметки к упражнению из прошлых тренировок: видно, новые сверху, текущая не в списке,
 *     стереть — пропала, чужому — нельзя;
 *  3. «Прогресс» отдаёт анимацию упражнения из ExerciseDB (было null — значок гантели).
 *
 *   DATABASE_URL=postgresql://... pnpm check:workout-history
 *
 * ⚠️ Скрипт создаёт и удаляет свои записи — не запускайте на боевой базе.
 */
import { prisma } from '@fit/db';

process.env.NODE_ENV = 'development';
const PORT = 8794;
process.env.PORT = String(PORT);
process.env.TELEGRAM_BOT_TOKEN = 'local-fake-token';
delete process.env.MEDIA_CHAT_ID;
const realFetch = globalThis.fetch;
globalThis.fetch = (async (url: Parameters<typeof realFetch>[0], init?: RequestInit) => (String(url).startsWith('https://api.telegram.org/')
  ? new Response(JSON.stringify({ ok: true, result: { message_id: 1 } }), { headers: { 'content-type': 'application/json' } })
  : realFetch(url, init))) as typeof fetch;

const { issueToken } = await import('../src/auth.js');
await import('../src/server.js');
await new Promise((r) => setTimeout(r, 1500));
const base = `http://127.0.0.1:${PORT}`;

let failed = 0;
const expect = (label: string, actual: unknown, want: unknown) => {
  const okk = JSON.stringify(actual) === JSON.stringify(want);
  if (!okk) failed += 1;
  console.log(`  ${okk ? '✓' : '✗'} ${label}: ${JSON.stringify(actual)}${okk ? '' : ` (ожидали ${JSON.stringify(want)})`}`);
};
const call = async <T>(token: string, path: string, method = 'GET', body?: unknown) => {
  const r = await fetch(base + path, {
    method, headers: { authorization: `Bearer ${token}`, ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return (await r.json().catch(() => ({}))) as { data: T; error?: { code: string } };
};

const created: { tenants: string[]; users: string[] } = { tenants: [], users: [] };
// упражнение ExerciseDB с гифкой в строке медиа (как в живом каталоге)
const xdb = await prisma.exercise.findFirst({ where: { id: { startsWith: 'xdb_' }, media: { some: { externalUrl: { contains: '/media/' } } } }, select: { id: true } });
const other = await prisma.exercise.findFirst({ where: { id: { not: xdb?.id ?? '' } }, select: { id: true } });
if (!xdb || !other) { console.log('В базе нет упражнений ExerciseDB — сначала db:seed'); process.exit(1); }

const coachUser = await prisma.user.create({ data: { displayName: 'Тренер проверки' } });
const clientUser = await prisma.user.create({ data: { displayName: 'Клиент проверки' } });
const tenant = await prisma.tenant.create({ data: { name: 'Проверка истории', type: 'solo_coach' } });
created.tenants.push(tenant.id); created.users.push(coachUser.id, clientUser.id);
await prisma.tenantMembership.create({ data: { tenantId: tenant.id, userId: coachUser.id, role: 'owner', status: 'active' } });
await prisma.tenantMembership.create({ data: { tenantId: tenant.id, userId: clientUser.id, role: 'client', status: 'active' } });
const coach = await prisma.coachProfile.create({ data: { tenantId: tenant.id, userId: coachUser.id } });
const client = await prisma.client.create({ data: { tenantId: tenant.id, coachId: coach.id, userId: clientUser.id, fullName: 'Клиент проверки' } });
const coachToken = await issueToken({ userId: coachUser.id, tenantId: tenant.id, role: 'owner' });
const clientToken = await issueToken({ userId: clientUser.id, tenantId: tenant.id, role: 'client' });

const day = 86_400_000;
const done = async (daysAgo: number, mode: string, note: string | null) => prisma.workout.create({
  data: {
    tenantId: tenant.id, clientId: client.id, coachId: coach.id, status: 'completed', mode, title: 'x',
    startedAt: new Date(Date.now() - daysAgo * day - 3600_000), completedAt: new Date(Date.now() - daysAgo * day),
    exercises: {
      create: [{
        tenantId: tenant.id, exerciseId: xdb.id, orderIndex: 1, notes: note,
        sets: { create: [{ tenantId: tenant.id, setIndex: 1, actualWeightKg: 40, actualReps: 8, completed: true }] },
      }],
    },
  },
  include: { exercises: true },
});
const pkg = await prisma.clientPackage.create({ data: { tenantId: tenant.id, clientId: client.id, totalSessions: 10, usedSessions: 3, priceRub: 10000, purchasedAt: new Date(Date.now() - 30 * day) } });

console.log('«Прогресс»: анимация у упражнения ExerciseDB:');
const w1 = await done(6, 'inperson', 'С зелёной резинкой');
const w2 = await done(3, 'online', 'Сиденье на 4');
const prog = await call<{ exercises: Array<{ exerciseId: string; mediaId: string | null }> }>(coachToken, `/clients/${client.id}/exercise-progress`);
expect('mediaId — гифка (g:…), а не пусто', prog.data?.exercises.find((x) => x.exerciseId === xdb.id)?.mediaId?.startsWith('g:'), true);

console.log('нагрузка по неделям (коридор):');
const lw = await call<{ weeks: Array<{ start: string; sets: number }> }>(clientToken, `/clients/${client.id}/load-weeks`);
expect('10 недель, обе тренировки посчитаны, последняя — эта неделя', [lw.data?.weeks.length, lw.data?.weeks.reduce((a, x) => a + x.sets, 0), (lw.data?.weeks.at(-1)?.start ?? '') <= new Date().toLocaleDateString('en-CA')], [10, 2, true]);

console.log('заметки к упражнению из прошлых тренировок:');
const current = await prisma.workout.create({
  data: { tenantId: tenant.id, clientId: client.id, coachId: coach.id, status: 'in_progress', mode: 'online', title: 'сегодня', startedAt: new Date() },
});
type Notes = { notes: Record<string, Array<{ id: string; text: string }>> };
let notes = await call<Notes>(clientToken, `/clients/${client.id}/exercise-notes?ids=${xdb.id},${other.id}&exclude=${current.id}`);
expect('обе заметки, новые сверху', notes.data?.notes[xdb.id]?.map((n) => n.text), ['Сиденье на 4', 'С зелёной резинкой']);
const stranger = await prisma.user.create({ data: { displayName: 'Чужой' } });
created.users.push(stranger.id);
const strangerTenant = await prisma.tenant.create({ data: { name: 'Чужой', type: 'solo_coach' } });
created.tenants.push(strangerTenant.id);
await prisma.tenantMembership.create({ data: { tenantId: strangerTenant.id, userId: stranger.id, role: 'owner', status: 'active' } });
const strangerToken = await issueToken({ userId: stranger.id, tenantId: strangerTenant.id, role: 'owner' });
// тренер другого пространства: запрос идёт в его тенант — подходов чужого клиента там нет
expect('нагрузку чужого клиента не видно (пустые недели)', (await call<{ weeks: Array<{ sets: number }> }>(strangerToken, `/clients/${client.id}/load-weeks`)).data?.weeks.reduce((a, x) => a + x.sets, 0), 0);
expect('чужой не стирает', (await call(strangerToken, `/exercise-notes/${w1.exercises[0]!.id}`, 'DELETE')).error?.code, 'NOTE_NOT_FOUND');
await call(clientToken, `/exercise-notes/${w1.exercises[0]!.id}`, 'DELETE');
notes = await call<Notes>(clientToken, `/clients/${client.id}/exercise-notes?ids=${xdb.id}`);
expect('стёртая пропала, подходы целы', [notes.data?.notes[xdb.id]?.map((n) => n.text), await prisma.workoutSet.count({ where: { workoutExerciseId: w1.exercises[0]!.id } })], [['Сиденье на 4'], 1]);

console.log('материалы файлом PDF:');
await prisma.user.update({ where: { id: clientUser.id }, data: { telegramUserId: String(970_000_000 + (Date.now() % 1_000_000)) } });
const sentPdf = await call<{ sent: boolean }>(coachToken, `/clients/${client.id}/articles/send`, 'POST', { articleId: 'protocol-sleep', asPdf: true });
const pdfRes = await fetch(`${base}/materials/protocol-warmup/pdf`, { headers: { authorization: `Bearer ${coachToken}` } });
const pdfHead = new TextDecoder().decode(new Uint8Array(await pdfRes.arrayBuffer()).slice(0, 5));
expect('протокол ушёл клиенту файлом, PDF открывается', [sentPdf.data?.sent, pdfRes.headers.get('content-type'), pdfHead], [true, 'application/pdf', '%PDF-']);
expect('клиент материал файлом не шлёт', (await call(clientToken, `/clients/${client.id}/articles/send`, 'POST', { articleId: 'protocol-sleep', asPdf: true })).error?.code, 'FORBIDDEN');

console.log('забытая тренировка — завершается временем последнего подхода:');
const forgotStart = new Date(Date.now() - 20 * 3600_000);
const mkForgot = () => prisma.workout.create({
  data: {
    tenantId: tenant.id, clientId: client.id, coachId: coach.id, status: 'in_progress', mode: 'online', title: 'забытая', startedAt: forgotStart,
    exercises: { create: [{ tenantId: tenant.id, exerciseId: other.id, orderIndex: 1, sets: { create: [{ tenantId: tenant.id, setIndex: 1, actualWeightKg: 30, actualReps: 10, completed: true }] } }] },
  },
});
const forgot = await mkForgot();
const lastSet = new Date(forgotStart.getTime() + 65 * 60_000);
await call(clientToken, `/workouts/${forgot.id}/complete`, 'POST', { endedAt: lastSet.toISOString(), activeSec: 65 * 60 });
const f1 = await prisma.workout.findUnique({ where: { id: forgot.id } });
expect('записана вчерашним временем, длительность 65 мин, а не 20 часов', [f1?.status, f1?.completedAt?.getTime() === lastSet.getTime(), Math.round((f1!.completedAt!.getTime() - f1!.startedAt!.getTime()) / 60_000)], ['completed', true, 65]);
// ушёл на час и вернулся: простой не в длительность — 50 минут работы из 2 часов
const paused = await mkForgot();
const end2 = new Date(forgotStart.getTime() + 120 * 60_000);
await call(clientToken, `/workouts/${paused.id}/complete`, 'POST', { endedAt: end2.toISOString(), activeSec: 50 * 60 });
const f2 = await prisma.workout.findUnique({ where: { id: paused.id } });
expect('простой внутри тренировки не в счёт: 50 мин', Math.round((f2!.completedAt!.getTime() - f2!.startedAt!.getTime()) / 60_000), 50);
// время из будущего или раньше старта — не верим, пишем «сейчас»
const bad = await mkForgot();
await call(clientToken, `/workouts/${bad.id}/complete`, 'POST', { endedAt: new Date(forgotStart.getTime() - 3600_000).toISOString(), activeSec: 10 });
const f3 = await prisma.workout.findUnique({ where: { id: bad.id } });
expect('время раньше старта не принимается — «сейчас»', Math.abs(f3!.completedAt!.getTime() - Date.now()) < 15_000, true);
await prisma.workout.deleteMany({ where: { id: { in: [forgot.id, paused.id, bad.id] } } });
// три завершения выше списали три занятия — возвращаем счётчик пакета к исходному для проверки удаления
await prisma.clientPackage.update({ where: { id: pkg.id }, data: { usedSessions: 3, status: 'active' } });

console.log('удалить проведённую тренировку:');
expect('клиент тренера очную не удаляет', (await call(clientToken, `/workouts/${w1.id}`, 'DELETE')).error?.code, 'FORBIDDEN');
expect('идущую удалить нельзя', (await call(coachToken, `/workouts/${current.id}`, 'DELETE')).error?.code, 'NOT_COMPLETED');
// возврат — только по записи о списании: её ставит onWorkoutCompleted, а эта тренировка создана напрямую
await prisma.workout.update({ where: { id: w1.id }, data: { packageId: pkg.id } });
const del = await call<{ packageReturned: boolean }>(coachToken, `/workouts/${w1.id}`, 'DELETE');
const after = await prisma.clientPackage.findUnique({ where: { id: pkg.id } });
expect('тренер удалил: тренировки нет, занятие вернулось (3 → 2)', [del.data?.packageReturned, await prisma.workout.count({ where: { id: w1.id } }), after?.usedSessions], [true, 0, 2]);
const delOwn = await call<{ ok: boolean }>(clientToken, `/workouts/${w2.id}`, 'DELETE');
expect('клиент удалил свою онлайн', [delOwn.data?.ok, await prisma.workout.count({ where: { id: w2.id } })], [true, 0]);
expect('  за неё не списывали — пакет тот же', (await prisma.clientPackage.findUnique({ where: { id: pkg.id } }))?.usedSessions, 2);

await prisma.tenant.deleteMany({ where: { id: { in: created.tenants } } });
await prisma.user.deleteMany({ where: { id: { in: created.users } } });
console.log(failed ? `\nПровалено: ${failed}` : '\nИстория, заметки и анимации в «Прогрессе» работают.');
process.exit(failed ? 1 : 0);
