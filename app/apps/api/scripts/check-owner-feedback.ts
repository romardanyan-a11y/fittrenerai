/**
 * Замечания владельца 19.10.2026 — проверка на живой базе:
 *  - дни из мастера программы (вс, вт, ср) идут в расписание, а не прежние пн/ср/пт;
 *  - клиент тренера составляет программу себе сам, пока тренер её не назначил; назначенную — не трогает;
 *  - веса подстраиваются под реальные: тренажёр сделан легче плана — дальше в программе легче;
 *  - «уже видел» интерфейса хранится на сервере.
 *
 *   DATABASE_URL=postgresql://… pnpm check:owner-feedback
 *
 * ⚠️ Создаёт и удаляет свои записи — не запускайте на боевой базе.
 */
import { prisma } from '@fit/db';
import { loadModelFor, usableForBaseline } from '@fit/domain';
import { issueToken } from '../src/auth.js';

process.env.NODE_ENV ||= 'development';
const PORT = 8817;
process.env.PORT = String(PORT);
process.env.TELEGRAM_BOT_TOKEN = 'local-fake-token';
delete process.env.TELEGRAM_NEW_BOT_TOKEN;
delete process.env.ANTHROPIC_API_KEY;
const realFetch = globalThis.fetch;
globalThis.fetch = (async (url: Parameters<typeof realFetch>[0], init?: RequestInit) => {
  if (String(url).includes('api.telegram.org')) return new Response(JSON.stringify({ ok: true, result: { message_id: 1 } }), { headers: { 'content-type': 'application/json' } });
  return realFetch(url, init);
}) as typeof fetch;
await import('../src/server.js');
const { calibrateExercisesAfterWorkout } = await import('../src/programs.js');
await new Promise((r) => setTimeout(r, 1500));
const base = `http://127.0.0.1:${PORT}`;

let failed = 0;
const expect = (label: string, actual: unknown, want: unknown) => {
  const okk = JSON.stringify(actual) === JSON.stringify(want);
  if (!okk) failed += 1;
  console.log(`  ${okk ? '✓' : '✗'} ${label}: ${JSON.stringify(actual)}${okk ? '' : ` (ожидали ${JSON.stringify(want)})`}`);
};
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;
async function call(token: string, method: string, path: string, body?: unknown): Promise<{ data?: Json; error?: { code: string } }> {
  const res = await realFetch(base + path, {
    method,
    headers: { authorization: `Bearer ${token}`, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  try { return (await res.json()) as { data?: Json; error?: { code: string } }; } catch { return { error: { code: `HTTP_${res.status}` } }; }
}
const draftReq = (weekdays: number[]) => ({ weeks: 4, daysPerWeek: weekdays.length, weekdays, focus: [], baselines: {}, split: 'auto', equipment: [], minutesPerSession: 60, rest: 'standard', effort: 'standard', tempo: 'controlled', model: 'wave' });

const tenant = await prisma.tenant.create({ data: { name: 'Проверка замечаний 19.10' } });
const coachUser = await prisma.user.create({ data: { displayName: 'Тренер' } });
await prisma.tenantMembership.create({ data: { tenantId: tenant.id, userId: coachUser.id, role: 'owner', status: 'active' } });
const coach = await prisma.coachProfile.create({ data: { tenantId: tenant.id, userId: coachUser.id } });
const annaUser = await prisma.user.create({ data: { displayName: 'Анна' } });
await prisma.tenantMembership.create({ data: { tenantId: tenant.id, userId: annaUser.id, role: 'client', status: 'active' } });
const anna = await prisma.client.create({ data: { tenantId: tenant.id, coachId: coach.id, userId: annaUser.id, fullName: 'Анна', sex: 'female', currentWeightKg: 62, experienceLevel: 'intermediate', environment: 'gym' } });
const coachTok = await issueToken({ userId: coachUser.id, tenantId: tenant.id, role: 'owner' });
const annaTok = await issueToken({ userId: annaUser.id, tenantId: tenant.id, role: 'client' });
try {
  console.log('дни недели:');
  const d1 = await call(coachTok, 'POST', `/clients/${anna.id}/program/ai`, draftReq([1, 3, 5]));
  await call(coachTok, 'PUT', `/clients/${anna.id}/program`, d1.data);
  await call(coachTok, 'PUT', `/clients/${anna.id}/program/schedule`, { weekdays: [1, 3, 5], time: '19:00', mode: 'coach', startDate: new Date().toISOString().slice(0, 10), tz: 'Europe/Moscow' });
  const d2 = await call(coachTok, 'POST', `/clients/${anna.id}/program/ai`, draftReq([0, 2, 3]));
  expect('черновик с вс/вт/ср', d2.data?.meta?.prefs?.weekdays, [0, 2, 3]);
  await call(coachTok, 'PUT', `/clients/${anna.id}/program`, d2.data);
  const p2 = await prisma.clientProgram.findFirst({ where: { clientId: anna.id } });
  expect('в расписании — вс, вт, ср (а не прежние пн/ср/пт)', [...((p2?.schedule as Json)?.weekdays ?? [])].sort(), [0, 2, 3]);

  console.log('программа клиента:');
  const deny = await call(annaTok, 'PUT', `/clients/${anna.id}/program`, d2.data);
  expect('программу тренера клиент не перепишет', deny.error?.code, 'FORBIDDEN');
  await prisma.workout.deleteMany({ where: { clientId: anna.id } });
  await prisma.clientProgram.deleteMany({ where: { clientId: anna.id } });
  const own = await call(annaTok, 'POST', `/clients/${anna.id}/program/ai`, draftReq([1, 4]));
  expect('без программы клиент составляет черновик', Boolean(own.data?.weeks?.length), true);
  const saved = await call(annaTok, 'PUT', `/clients/${anna.id}/program`, own.data);
  expect('и сохраняет — с пометкой «сам»', saved.data?.meta?.by, 'client');
  const again = await call(annaTok, 'POST', `/clients/${anna.id}/program/ai`, draftReq([1, 4]));
  expect('свою — может составить заново', Boolean(again.data?.weeks?.length), true);
  const byCoach = await call(coachTok, 'PUT', `/clients/${anna.id}/program`, d2.data);
  expect('тренер заменяет своей — пометка уходит', byCoach.data?.meta?.by ?? null, null);

  console.log('веса по факту:');
  const prog = await prisma.clientProgram.findFirstOrThrow({ where: { clientId: anna.id } });
  const weeks = prog.plan as Json[];
  const ids = [...new Set(weeks.flatMap((w: Json) => w.days.flatMap((d: Json) => d.exercises.filter((e: Json) => e.weightKg > 0).map((e: Json) => e.exerciseId))))] as string[];
  const rows = await prisma.exercise.findMany({ where: { id: { in: ids } }, select: { id: true, nameEn: true, equipment: true } });
  const target = rows.find((r) => { const m = loadModelFor(r); return m && !usableForBaseline(r, m); });
  if (!target) throw new Error('в программе нет тренажёров/изоляции с весом');
  const planned = weeks[0].days.flatMap((d: Json) => d.exercises).find((e: Json) => e.exerciseId === target.id) ?? weeks.flatMap((w: Json) => w.days.flatMap((d: Json) => d.exercises)).find((e: Json) => e.exerciseId === target.id);
  const W = Number(planned.weightKg);
  const w = await prisma.workout.create({ data: { tenantId: tenant.id, clientId: anna.id, coachId: coach.id, status: 'completed', startedAt: new Date(), completedAt: new Date(), title: 'Тест' } });
  const we = await prisma.workoutExercise.create({ data: { tenantId: tenant.id, workoutId: w.id, exerciseId: target.id, orderIndex: 0 } });
  for (let i = 0; i < 3; i++) {
    await prisma.workoutSet.create({ data: { tenantId: tenant.id, workoutExerciseId: we.id, setIndex: i, plannedWeightKg: W, plannedReps: planned.reps, actualWeightKg: W * 0.75, actualReps: planned.reps, completed: true } });
  }
  const cal = await calibrateExercisesAfterWorkout(tenant.id, anna.id);
  expect('упражнение подстроилось', cal.length > 0 && cal[0]!.toKg < cal[0]!.fromKg, true);
  const after = await prisma.clientProgram.findFirstOrThrow({ where: { clientId: anna.id } });
  const later = (after.plan as Json[]).at(-1).days.flatMap((d: Json) => d.exercises).find((e: Json) => e.exerciseId === target.id);
  const before = weeks.at(-1).days.flatMap((d: Json) => d.exercises).find((e: Json) => e.exerciseId === target.id);
  if (later && before) expect('в последней неделе тоже легче (~−25 %)', Math.abs(Number(later.weightKg) / Number(before.weightKg) - 0.75) < 0.08, true);
  const twice = await calibrateExercisesAfterWorkout(tenant.id, anna.id);
  expect('та же тренировка второй раз не пересчитывается', twice.length, 0);

  console.log('«уже видел» на сервере:');
  await call(annaTok, 'PATCH', '/me/flags', { set: { 'fit.tour.client.v1': '1', 'bad key': '1' } });
  const fl = await call(annaTok, 'GET', '/me/flags');
  expect('отметка экскурсии сохранена, мусорный ключ — нет', fl.data?.flags, { 'fit.tour.client.v1': '1' });
} finally {
  await prisma.workout.deleteMany({ where: { tenantId: tenant.id } });
  await prisma.clientProgram.deleteMany({ where: { tenantId: tenant.id } });
  await prisma.client.deleteMany({ where: { tenantId: tenant.id } });
  await prisma.coachProfile.deleteMany({ where: { tenantId: tenant.id } });
  await prisma.tenantMembership.deleteMany({ where: { tenantId: tenant.id } });
  await prisma.session.deleteMany({ where: { userId: { in: [coachUser.id, annaUser.id] } } });
  await prisma.user.deleteMany({ where: { id: { in: [coachUser.id, annaUser.id] } } });
  await prisma.tenant.deleteMany({ where: { id: tenant.id } });
  await prisma.$disconnect();
}
console.log(failed ? `\nОшибок: ${failed}` : '\nЗамечания владельца исправлены — проверено на базе.');
process.exit(failed ? 1 : 0);
