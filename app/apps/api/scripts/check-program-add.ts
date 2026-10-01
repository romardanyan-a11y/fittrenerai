/**
 * Проверка: добавить упражнение в день готовой программы (programs.ts → addProgramExercise).
 *   - во всех неделях с выбранной: подходы и повторы — по образцу дня этой недели, вес — посчитан;
 *   - только в одной неделе; на время (планка) — секунды, без веса, в конце дня;
 *   - второй раз то же — нельзя; растяжку и кардио программа не расписывает;
 *   - тренеру и занимающемуся сам — можно; клиенту тренера и чужому тренеру — нет.
 *
 *   DATABASE_URL=postgresql://…localhost:5544/… pnpm check:program-add
 *
 * ⚠️ Создаёт и удаляет свои записи — не запускайте на боевой базе.
 */
import { prisma } from '@fit/db';
import { SELF_TENANT } from '@fit/shared';
import { issueToken } from '../src/auth.js';

process.env.NODE_ENV ||= 'development';
const PORT = 8814;
process.env.PORT = String(PORT);
process.env.TELEGRAM_BOT_TOKEN = 'local-fake-token';
delete process.env.TELEGRAM_NEW_BOT_TOKEN;
delete process.env.MEDIA_CHAT_ID;
delete process.env.ANTHROPIC_API_KEY;
await import('../src/server.js');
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
  const res = await fetch(base + path, {
    method,
    headers: { authorization: `Bearer ${token}`, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  try { return (await res.json()) as { data?: Json; error?: { code: string } }; } catch { return { error: { code: `HTTP_${res.status}` } }; }
}
type Ex = { exerciseId: string; sets: number; reps: number; weightKg: number | null; role?: string; targetRpe?: number | null };
const dayOf = (p: Json, week: number, day = 1): Ex[] => p.weeks.find((w: Json) => w.week === week).days[day - 1].exercises;
const has = (p: Json, week: number, id: string) => dayOf(p, week).some((e) => e.exerciseId === id);

const tenant = await prisma.tenant.create({ data: { name: 'Проверка добавления в программу' } });
const coachUser = await prisma.user.create({ data: { displayName: 'Тренер' } });
await prisma.tenantMembership.create({ data: { tenantId: tenant.id, userId: coachUser.id, role: 'owner', status: 'active' } });
const coach = await prisma.coachProfile.create({ data: { tenantId: tenant.id, userId: coachUser.id } });
const annaUser = await prisma.user.create({ data: { displayName: 'Анна' } });
await prisma.tenantMembership.create({ data: { tenantId: tenant.id, userId: annaUser.id, role: 'client', status: 'active' } });
const anna = await prisma.client.create({ data: { tenantId: tenant.id, coachId: coach.id, userId: annaUser.id, fullName: 'Анна', sex: 'female', currentWeightKg: 62, experienceLevel: 'intermediate' } });
// занимается сам: своё пространство, он в нём хозяин
const selfTenant = await prisma.tenant.create({ data: { name: 'Сам', type: SELF_TENANT } });
const selfUser = await prisma.user.create({ data: { displayName: 'Олег' } });
await prisma.tenantMembership.create({ data: { tenantId: selfTenant.id, userId: selfUser.id, role: 'owner', status: 'active' } });
const selfCoach = await prisma.coachProfile.create({ data: { tenantId: selfTenant.id, userId: selfUser.id } });
const oleg = await prisma.client.create({ data: { tenantId: selfTenant.id, coachId: selfCoach.id, userId: selfUser.id, fullName: 'Олег', experienceLevel: 'beginner' } });
const other = await prisma.tenant.create({ data: { name: 'Чужой тренер' } });
const otherUser = await prisma.user.create({ data: { displayName: 'Чужой' } });
await prisma.tenantMembership.create({ data: { tenantId: other.id, userId: otherUser.id, role: 'owner', status: 'active' } });
const coachTok = await issueToken({ userId: coachUser.id, tenantId: tenant.id, role: 'owner' });
const annaTok = await issueToken({ userId: annaUser.id, tenantId: tenant.id, role: 'client' });
const selfTok = await issueToken({ userId: selfUser.id, tenantId: selfTenant.id, role: 'owner' });
const otherTok = await issueToken({ userId: otherUser.id, tenantId: other.id, role: 'owner' });

try {
  const created = await call(coachTok, 'POST', `/clients/${anna.id}/program`, { templateKey: 'ppl' });
  const weeks = created.data?.weeks?.length ?? 0;
  expect('программа из шаблона есть', [created.error ?? null, weeks >= 2], [null, true]);
  const before1 = dayOf(created.data, 1).map((e) => e.exerciseId);

  const add = (tok: string, client: string, body: Json) => call(tok, 'POST', `/clients/${client}/program/add-exercise`, body);
  const r = await add(coachTok, anna.id, { exerciseId: 'ex_db_bench', week: 2, day: 1, scope: 'forward' });
  expect('жим гантелей — во всех неделях со 2-й', [r.error ?? null, r.data?.added], [null, weeks - 1]);
  expect('  в 1-й неделе день не тронут', dayOf(r.data, 1).map((e) => e.exerciseId), before1);
  expect('  со 2-й — есть в каждой', Array.from({ length: weeks - 1 }, (_, i) => has(r.data, i + 2, 'ex_db_bench')), Array(weeks - 1).fill(true));
  const w2 = dayOf(r.data, 2);
  const mine = w2.find((e) => e.exerciseId === 'ex_db_bench')!;
  const sample = [...w2].reverse().find((e) => e.exerciseId !== 'ex_db_bench' && e.role !== 'core' && e.role !== 'main') ?? w2[w2.length - 2]!;
  expect('  подходы — как у подсобного упражнения дня', mine.sets, sample.sets);
  expect('  подсобное, с посчитанным весом', [mine.role, (mine.weightKg ?? 0) > 0], ['accessory', true]);
  expect('  в ответе — как встало во 2-ю неделю', r.data?.exercise?.exerciseId, 'ex_db_bench');
  const last = dayOf(r.data, weeks).find((e) => e.exerciseId === 'ex_db_bench')!;
  console.log(`    (2-я неделя: ${mine.sets}×${mine.reps} · ${mine.weightKg} кг; последняя: ${last.sets}×${last.reps} · ${last.weightKg} кг)`);
  // шаблон без силовых: вес добавленного идёт за весами самого шаблона (рост, разгрузка)
  const ref = (w: number) => dayOf(r.data, w).find((e) => e.exerciseId === 'ex_bench_press')?.weightKg ?? 0;
  expect('  вес по неделям — как у шаблона (разгрузка легче)', Math.sign((last.weightKg ?? 0) - (mine.weightKg ?? 0)), Math.sign(ref(weeks) - ref(2)));

  expect('второй раз то же — нельзя', (await add(coachTok, anna.id, { exerciseId: 'ex_db_bench', week: 2, day: 1, scope: 'forward' })).error?.code, 'ALREADY_IN_DAY');

  const plank = await add(coachTok, anna.id, { exerciseId: 'ex_plank', week: 1, day: 1, scope: 'week' });
  const p1 = dayOf(plank.data, 1);
  const pl = p1.find((e) => e.exerciseId === 'ex_plank');
  expect('планка — только в 1-й неделе', [plank.error ?? null, plank.data?.added, has(plank.data, 2, 'ex_plank')], [null, 1, false]);
  expect('  на время: секунды, без веса, кор — в конце дня', [(pl?.reps ?? 0) >= 20, pl?.weightKg ?? null, pl?.role, p1[p1.length - 1]?.exerciseId], [true, null, 'core', 'ex_plank']);

  const stretch = await prisma.exercise.findFirst({ where: { movementType: { in: ['stretch', 'cardio'] } }, select: { id: true } });
  if (stretch) expect('растяжку и кардио программа не расписывает', (await add(coachTok, anna.id, { exerciseId: stretch.id, week: 1, day: 1, scope: 'week' })).error?.code, 'EXERCISE_NOT_FOUND');
  expect('нет такого дня — ошибка', (await add(coachTok, anna.id, { exerciseId: 'ex_db_curl', week: 1, day: 7, scope: 'week' })).error?.code, 'DAY_NOT_FOUND');

  expect('клиенту тренера — нельзя (программу ведёт тренер)', (await add(annaTok, anna.id, { exerciseId: 'ex_db_curl', week: 1, day: 1, scope: 'week' })).error?.code, 'FORBIDDEN');
  expect('чужому тренеру — нет такой программы', (await add(otherTok, anna.id, { exerciseId: 'ex_db_curl', week: 1, day: 1, scope: 'week' })).error?.code, 'PROGRAM_NOT_FOUND');

  await call(selfTok, 'POST', `/clients/${oleg.id}/program`, { templateKey: 'fullbody_novice' });
  const s = await add(selfTok, oleg.id, { exerciseId: 'ex_db_curl', week: 1, day: 1, scope: 'forward' });
  expect('занимающемуся сам — в свою программу можно', [s.error ?? null, (s.data?.added ?? 0) >= 1], [null, true]);
} finally {
  await prisma.clientProgram.deleteMany({ where: { tenantId: { in: [tenant.id, selfTenant.id] } } }).catch(() => undefined);
  for (const t of [tenant.id, selfTenant.id, other.id]) await prisma.tenant.delete({ where: { id: t } }).catch(() => undefined);
  const users = [coachUser.id, annaUser.id, selfUser.id, otherUser.id];
  await prisma.session.deleteMany({ where: { userId: { in: users } } }).catch(() => undefined);
  await prisma.user.deleteMany({ where: { id: { in: users } } }).catch(() => undefined);
}

console.log(failed ? `\nПРОБЛЕМ: ${failed}` : '\nДобавление в программу работает как задумано.');
process.exit(failed ? 1 : 0);
