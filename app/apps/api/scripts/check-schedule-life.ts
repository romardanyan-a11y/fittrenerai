/**
 * Жизнь расписания и денег тренера — на живой базе (владелец 08.10.2026):
 *  1. программа ждёт первую тренировку: прошедшие даты до неё — не пропуск, расписание встаёт с сегодня;
 *  2. пропущенная после старта: «сделал», «пропустить», «перенести» (следующие сдвигаются);
 *     клиент тренера не двигает очные;
 *  3. тренер убирает клиента у себя: карточка в архив, доступ закрыт, будущие записи сняты;
 *  4. абонемент на срок: продажа, «до какого числа», посещения без списания, «пора продлить».
 *
 *   DATABASE_URL=postgresql://... pnpm --filter @fit/api exec tsx scripts/check-schedule-life.ts
 *
 * ⚠️ Скрипт создаёт и удаляет свои записи — не запускайте на боевой базе.
 */
import { prisma } from '@fit/db';
import { SELF_TENANT } from '@fit/shared';

process.env.NODE_ENV = 'development';
const PORT = 8793;
process.env.PORT = String(PORT);
process.env.TELEGRAM_BOT_TOKEN = 'local-fake-token';
delete process.env.MEDIA_CHAT_ID;
const realFetch = globalThis.fetch;
// сообщения бота не уходят наружу, а копятся здесь — проверяем текст и кнопки
const botSent: Array<{ chat_id?: string; text?: string; reply_markup?: { inline_keyboard?: Array<Array<{ callback_data?: string }>> } }> = [];
globalThis.fetch = (async (url: Parameters<typeof realFetch>[0], init?: RequestInit) => {
  if (!String(url).startsWith('https://api.telegram.org/')) return realFetch(url, init);
  if (String(url).endsWith('/sendMessage') && typeof init?.body === 'string') botSent.push(JSON.parse(init.body));
  return new Response(JSON.stringify({ ok: true, result: { message_id: 1 } }), { headers: { 'content-type': 'application/json' } });
}) as typeof fetch;

const { issueToken } = await import('../src/auth.js');
const { runMissedMessages, onMissedAnswer } = await import('../src/reminders.js');
const { localDate, localDayRange, localInstant, addDays } = await import('../src/time.js');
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

const now = new Date();
const today = localDate(now);
const at = (date: string) => localInstant(date, '19:00');
const todayStart = localDayRange(today).gte;
const exIds = (await prisma.exercise.findMany({ take: 2, select: { id: true } })).map((e) => e.id);
const day = (title: string) => ({ title, exercises: exIds.map((exerciseId) => ({ exerciseId, name: 'x', mediaId: null, scheme: 'hyper', sets: 2, reps: 10, weightKg: 20, restSeconds: 60 })) });
const plan = [1, 2].map((week) => ({ week, label: `Неделя ${week}`, phase: 'build', days: [day('A'), day('B'), day('C')] }));
const created: { tenants: string[]; users: string[] } = { tenants: [], users: [] };

/* ---------- занимается сам: своё пространство ---------- */
const selfUser = await prisma.user.create({ data: { displayName: 'Сам' } });
const selfTenant = await prisma.tenant.create({ data: { name: 'Проверка расписания', type: SELF_TENANT } });
created.tenants.push(selfTenant.id); created.users.push(selfUser.id);
await prisma.tenantMembership.create({ data: { tenantId: selfTenant.id, userId: selfUser.id, role: 'owner', status: 'active' } });
const selfCoach = await prisma.coachProfile.create({ data: { tenantId: selfTenant.id, userId: selfUser.id } });
const me = await prisma.client.create({ data: { tenantId: selfTenant.id, coachId: selfCoach.id, userId: selfUser.id, fullName: 'Сам' } });
const meToken = await issueToken({ userId: selfUser.id, tenantId: selfTenant.id, role: 'owner' });
const weekdays = [0, 1, 2, 3, 4, 5, 6].filter((d) => d % 2 === 0).slice(0, 3);
await prisma.clientProgram.create({
  data: {
    tenantId: selfTenant.id, clientId: me.id, templateKey: 'ai', title: 'Проверка', plan,
    createdAt: new Date(now.getTime() - 10 * 86_400_000),
    schedule: { weekdays, time: '19:00', mode: 'self', startDate: addDays(today, -9), tz: 'Europe/Moscow' },
  },
});
const planned = (dateOffset: number, week: number, dayN: number) => prisma.workout.create({
  data: {
    tenantId: selfTenant.id, clientId: me.id, coachId: selfCoach.id, status: 'planned', mode: 'online', source: 'program',
    title: 'x', scheduledAt: at(addDays(today, dateOffset)), programWeek: week, programDay: dayN,
  },
});

type Program = { upcoming: Array<{ week: number; day: number; scheduledAt: string }>; missed: Array<{ id: string; scheduledAt: string }> };
console.log('программа ждёт первую тренировку:');
await planned(-5, 1, 1); await planned(-3, 1, 2); await planned(2, 1, 3);
let prog = (await call<Program>(meToken, `/clients/${me.id}/program`)).data;
const pastPlanned = await prisma.workout.count({ where: { clientId: me.id, status: 'planned', scheduledAt: { lt: todayStart } } });
expect('прошедшие до первой тренировки — не пропуск, пропусков нет', [pastPlanned, prog.missed.length], [0, 0]);
expect('расписание встало заново с 1-го дня', [prog.upcoming[0]?.week, prog.upcoming[0]?.day, prog.upcoming[0]!.scheduledAt >= todayStart.toISOString()], [1, 1, true]);

console.log('после первой тренировки — пропуски:');
await prisma.workout.deleteMany({ where: { clientId: me.id } });
await prisma.workout.create({
  data: {
    tenantId: selfTenant.id, clientId: me.id, coachId: selfCoach.id, status: 'completed', mode: 'online', source: 'program', title: 'x',
    programWeek: 1, programDay: 1, startedAt: new Date(now.getTime() - 4 * 86_400_000), completedAt: new Date(now.getTime() - 4 * 86_400_000),
  },
});
const miss1 = await planned(-1, 1, 2);
const next1 = await planned(2, 1, 3);
prog = (await call<Program>(meToken, `/clients/${me.id}/program`)).data;
expect('вчерашняя — в пропущенных', prog.missed.map((m) => m.id), [miss1.id]);

const moved = await call<{ shifted: number }>(meToken, `/schedule/${miss1.id}/missed`, 'POST', { action: 'move', date: addDays(today, 1) });
const [m1, n1] = await Promise.all([prisma.workout.findUnique({ where: { id: miss1.id } }), prisma.workout.findUnique({ where: { id: next1.id } })]);
expect('перенесена на завтра в то же время, следующая сдвинулась на 2 дня', [
  moved.data?.shifted, localDate(m1!.scheduledAt!), localDate(n1!.scheduledAt!), m1!.scheduledAt!.getTime() === at(addDays(today, 1)).getTime(),
], [2, addDays(today, 1), addDays(today, 4), true]);
expect('перенос в прошлое — нельзя', (await call(meToken, `/schedule/${next1.id}/missed`, 'POST', { action: 'move', date: addDays(today, -2) })).error?.code, 'BAD_DATE');

const miss2 = await planned(-2, 2, 1);
await call(meToken, `/schedule/${miss2.id}/missed`, 'POST', { action: 'skip' });
expect('«пропустить» — пропущена', (await prisma.workout.findUnique({ where: { id: miss2.id } }))?.status, 'skipped');

const miss3 = await planned(-2, 2, 2);
await call(meToken, `/schedule/${miss3.id}/missed`, 'POST', { action: 'done' });
const done3 = await prisma.workout.findUnique({ where: { id: miss3.id }, include: { exercises: { include: { sets: true } } } });
const sets3 = done3?.exercises.flatMap((e) => e.sets) ?? [];
expect('«сделал» — сделана в тот день, подходы как в плане', [
  done3?.status, done3?.completedAt ? localDate(done3.completedAt) : null, sets3.length > 0 && sets3.every((s) => s.completed && s.actualReps === s.plannedReps),
], ['completed', addDays(today, -2), true]);

/* ---------- клиент тренера ---------- */
const coachUser = await prisma.user.create({ data: { displayName: 'Тренер Проверка' } });
const clientUser = await prisma.user.create({ data: { displayName: 'Клиент', telegramUserId: String(990_000_000 + (Date.now() % 1_000_000)) } });
created.users.push(coachUser.id, clientUser.id);
const tenant = await prisma.tenant.create({ data: { name: 'Проверка тренера' } });
created.tenants.push(tenant.id);
await prisma.tenantMembership.createMany({
  data: [
    { tenantId: tenant.id, userId: coachUser.id, role: 'owner', status: 'active' },
    { tenantId: tenant.id, userId: clientUser.id, role: 'client', status: 'active' },
  ],
});
const coach = await prisma.coachProfile.create({ data: { tenantId: tenant.id, userId: coachUser.id } });
const card = await prisma.client.create({ data: { tenantId: tenant.id, coachId: coach.id, userId: clientUser.id, fullName: 'Клиент Проверка' } });
const coachToken = await issueToken({ userId: coachUser.id, tenantId: tenant.id, role: 'owner' });
const clientToken = await issueToken({ userId: clientUser.id, tenantId: tenant.id, role: 'client' });
await prisma.clientProgram.create({ data: { tenantId: tenant.id, clientId: card.id, templateKey: 'ai', title: 'Очная', plan } });
const inperson = await prisma.workout.create({
  data: { tenantId: tenant.id, clientId: card.id, coachId: coach.id, status: 'planned', mode: 'inperson', source: 'program', title: 'x', scheduledAt: at(addDays(today, -1)), programWeek: 1, programDay: 1 },
});
console.log('клиент тренера:');
expect('очную пропущенную клиент не переносит', (await call(clientToken, `/schedule/${inperson.id}/missed`, 'POST', { action: 'skip' })).error?.code, 'FORBIDDEN');

console.log('абонемент на срок:');
const sold = (await call<{ endsAt: string; totalSessions: number; periodMonths: number }>(coachToken, `/clients/${card.id}/packages`, 'POST', { totalSessions: 0, priceRub: 6000, periodMonths: 1 })).data;
const inMonth = new Date(now); inMonth.setUTCMonth(inMonth.getUTCMonth() + 1);
expect('продан на месяц: без занятий, до той же даты через месяц', [sold?.totalSessions, sold?.periodMonths, Math.abs(Date.parse(`${sold?.endsAt}T12:00:00Z`) - inMonth.getTime()) < 2 * 86_400_000], [0, 1, true]);
const visit = await prisma.workout.create({
  data: {
    tenantId: tenant.id, clientId: card.id, coachId: coach.id, status: 'in_progress', mode: 'inperson', title: 'визит', startedAt: now,
    exercises: { create: [{ tenantId: tenant.id, exerciseId: exIds[0]!, orderIndex: 1, sets: { create: [{ tenantId: tenant.id, setIndex: 1, plannedReps: 10, actualReps: 10, completed: true }] } }] },
  },
});
await call(coachToken, `/workouts/${visit.id}/complete`, 'POST', {});
const pkgAfter = await prisma.clientPackage.findFirst({ where: { clientId: card.id, status: { not: 'archived' } } });
expect('тренировка — посещение +1, абонемент не закрылся', [pkgAfter?.usedSessions, pkgAfter?.status], [1, 'active']);
await prisma.clientPackage.update({ where: { id: pkgAfter!.id }, data: { endsAt: new Date(now.getTime() + 3 * 86_400_000) } });
const an = (await call<{ expiringPackages: Array<{ clientId: string; daysLeft: number | null }> }>(coachToken, '/analytics/coach')).data;
expect('за 3 дня до конца — «пора продлить» с днями', an?.expiringPackages.find((p) => p.clientId === card.id)?.daysLeft, 3);

console.log('тренер убирает клиента:');
expect('клиент убрать никого не может', (await call(clientToken, `/clients/${card.id}/remove`, 'POST', {})).error?.code, 'FORBIDDEN');
const future = await prisma.workout.create({
  data: { tenantId: tenant.id, clientId: card.id, coachId: coach.id, status: 'planned', mode: 'inperson', title: 'x', scheduledAt: at(addDays(today, 3)) },
});
await call(coachToken, `/clients/${card.id}/remove`, 'POST', {});
const [cardAfter, mAfter, futureAfter] = await Promise.all([
  prisma.client.findUnique({ where: { id: card.id } }),
  prisma.tenantMembership.findFirst({ where: { tenantId: tenant.id, userId: clientUser.id } }),
  prisma.workout.findUnique({ where: { id: future.id } }),
]);
expect('карточка в архиве, доступ закрыт, будущая запись снята', [cardAfter?.status, mAfter?.status, futureAfter], ['archived', 'left', null]);
const listed = (await call<Array<{ id: string }>>(coachToken, '/clients')).data ?? [];
expect('в списке клиентов её нет', listed.some((c) => c.id === card.id), false);

console.log('запись тренера с названием дня программы:');
// «Сегодня» тренера показывает упражнения дня «B» — старт записи «B» даёт их же, а не пустую
const booked = await prisma.workout.create({
  data: { tenantId: selfTenant.id, clientId: me.id, coachId: selfCoach.id, status: 'planned', mode: 'inperson', title: 'B', scheduledAt: at(today) },
});
const startedB = await call<{ exercises: unknown[] }>(meToken, `/workouts/${booked.id}/start`, 'POST');
const bookedAfter = await prisma.workout.findUnique({ where: { id: booked.id } });
expect('упражнения дня «B», запись осталась своей (без дня программы)', [startedB.data?.exercises?.length, bookedAfter?.programWeek, bookedAfter?.title], [exIds.length, null, 'B']);
await prisma.workout.delete({ where: { id: booked.id } });

console.log('бот: вчерашний пропуск и «перенести на завтра»:');
const tgSelf = String(980_000_000 + (Date.now() % 1_000_000));
await prisma.user.update({ where: { id: selfUser.id }, data: { telegramUserId: tgSelf } });
await prisma.workout.deleteMany({ where: { clientId: me.id, status: 'planned' } });
const yest = await planned(-1, 2, 3);
const later = await planned(3, 3, 1).catch(() => null);
const morning = localInstant(today, '08:00');
botSent.length = 0;
const run = await runMissedMessages(morning);
const msg = botSent.find((m) => m.chat_id === tgSelf);
const buttons = (msg?.reply_markup?.inline_keyboard ?? []).flat().map((b) => b.callback_data).filter(Boolean);
expect('утром — «вчера не отмечена» с кнопками', [run && 'sent' in run ? run.sent : null, /не отмечена/.test(msg?.text ?? ''), buttons], [1, true, [`ms:${yest.id}:d`, `ms:${yest.id}:s`, `ms:${yest.id}:t`]]);
expect('второй проход не шлёт повторно', ((await runMissedMessages(morning)) as { sent: number }).sent, 0);
const fakeQ = { id: 'q', from: { id: Number(tgSelf) }, data: '' } as unknown as Parameters<typeof onMissedAnswer>[0];
await onMissedAnswer(fakeQ, `${yest.id}:t`, 'ms');
const yAfter = await prisma.workout.findUnique({ where: { id: yest.id } });
expect('«на сегодня» — сегодня в то же время', [localDate(yAfter!.scheduledAt!), yAfter!.scheduledAt!.getTime() === at(today).getTime()], [today, true]);
await onMissedAnswer(fakeQ, yest.id, 'mt');
expect('«перенести на завтра» — завтра', localDate((await prisma.workout.findUnique({ where: { id: yest.id } }))!.scheduledAt!), addDays(today, 1));
expect('чужое нажатие не работает', await onMissedAnswer({ ...fakeQ, from: { id: 1 } } as typeof fakeQ, `${yest.id}:s`, 'ms'), 'Эта кнопка не для вас');
if (later) await prisma.workout.delete({ where: { id: later.id } }).catch(() => undefined);

await prisma.tenant.deleteMany({ where: { id: { in: created.tenants } } });
await prisma.user.deleteMany({ where: { id: { in: created.users } } });
await prisma.$disconnect();
console.log(failed === 0 ? '\nРасписание, пропуски, удаление клиента и абонемент работают.' : `\nНе сошлось: ${failed}`);
process.exit(failed === 0 ? 0 : 1);
