/**
 * Проверка: «Индекс силы» и баланс мышц по настоящей истории тренировок.
 *   - индекс по пяти движениям, группы мышц, рост за месяц (тогда — по двум движениям);
 *   - клиентке — свой, тренеру — его клиентки; соседу по залу и чужому тренеру — нет.
 *
 *   DATABASE_URL=postgresql://... pnpm --filter @fit/api exec tsx scripts/check-strength-index.ts
 *
 * ⚠️ Создаёт и удаляет свои записи — не запускайте на боевой базе.
 */
import { prisma } from '@fit/db';
import { issueToken } from '../src/auth.js';

process.env.NODE_ENV ||= 'development';
const PORT = 8810;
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

const tenant = await prisma.tenant.create({ data: { name: 'Проверка индекса силы' } });
const coachUser = await prisma.user.create({ data: { displayName: 'Тренер' } });
await prisma.tenantMembership.create({ data: { tenantId: tenant.id, userId: coachUser.id, role: 'owner', status: 'active' } });
const coach = await prisma.coachProfile.create({ data: { tenantId: tenant.id, userId: coachUser.id } });
const annaUser = await prisma.user.create({ data: { displayName: 'Анна' } });
await prisma.tenantMembership.create({ data: { tenantId: tenant.id, userId: annaUser.id, role: 'client', status: 'active' } });
const anna = await prisma.client.create({ data: { tenantId: tenant.id, coachId: coach.id, userId: annaUser.id, fullName: 'Анна', sex: 'female', currentWeightKg: 62, experienceLevel: 'intermediate' } });
const bobUser = await prisma.user.create({ data: { displayName: 'Борис' } });
await prisma.tenantMembership.create({ data: { tenantId: tenant.id, userId: bobUser.id, role: 'client', status: 'active' } });
await prisma.client.create({ data: { tenantId: tenant.id, coachId: coach.id, userId: bobUser.id, fullName: 'Борис' } });
const other = await prisma.tenant.create({ data: { name: 'Чужой тренер' } });
const otherUser = await prisma.user.create({ data: { displayName: 'Чужой' } });
await prisma.tenantMembership.create({ data: { tenantId: other.id, userId: otherUser.id, role: 'owner', status: 'active' } });
const coachTok = await issueToken({ userId: coachUser.id, tenantId: tenant.id, role: 'owner' });
const annaTok = await issueToken({ userId: annaUser.id, tenantId: tenant.id, role: 'client' });
const bobTok = await issueToken({ userId: bobUser.id, tenantId: tenant.id, role: 'client' });
const otherTok = await issueToken({ userId: otherUser.id, tenantId: other.id, role: 'owner' });

const day = (ago: number) => new Date(Date.now() - ago * 86_400_000).toISOString().slice(0, 10);
const set = (weightKg: number, reps: number) => ({ weightKg, reps, seconds: null });

try {
  const empty = await call(coachTok, 'GET', `/clients/${anna.id}/strength-index`);
  expect('без тренировок — индекса нет (оценки по анкете не считаются)', [empty.error ?? null, empty.data?.index, empty.data?.basedOn], [null, null, 0]);

  await call(annaTok, 'POST', `/clients/${anna.id}/import/history`, { workouts: [
    { date: day(45), title: 'Тогда', exercises: [
      { exerciseId: 'ex_bench_press', sets: [set(37.5, 8)] },
      { exerciseId: 'ex_squat', sets: [set(60, 8)] },
    ] },
    { date: day(2), title: 'Сейчас', exercises: [
      { exerciseId: 'ex_bench_press', sets: [set(42.5, 8)] },
      { exerciseId: 'ex_squat', sets: [set(65, 8)] },
      { exerciseId: 'ex_deadlift', sets: [set(75, 5)] },
      { exerciseId: 'ex_ohp', sets: [set(22.5, 8)] },
      { exerciseId: 'ex_barbell_row', sets: [set(27.5, 8)] },
    ] },
  ] });
  const r = await call(coachTok, 'GET', `/clients/${anna.id}/strength-index`);
  expect('индекс по пяти движениям, четыре группы', [r.error ?? null, r.data?.basedOn, typeof r.data?.index, r.data?.groups?.length], [null, 5, 'number', 4]);
  expect('  уровень — словом, рост за месяц — плюс', [typeof r.data?.level, r.data?.trend > 0], ['string', true]);
  expect('  перекос замечен: тяга отстаёт от жима', /Тяга отстаёт от жима/.test((r.data?.insights ?? []).join(' ')), true);
  const own = await call(annaTok, 'GET', `/clients/${anna.id}/strength-index`);
  expect('клиентке — свой, тот же', own.data?.index, r.data?.index);
  expect('соседу по залу — нет', own.error ?? (await call(bobTok, 'GET', `/clients/${anna.id}/strength-index`)).error?.code, 'FORBIDDEN');
  expect('чужому тренеру — нет', (await call(otherTok, 'GET', `/clients/${anna.id}/strength-index`)).error?.code, 'CLIENT_NOT_FOUND');
} finally {
  await prisma.workout.deleteMany({ where: { tenantId: tenant.id } }).catch(() => undefined);
  await prisma.tenant.delete({ where: { id: tenant.id } }).catch(() => undefined);
  await prisma.tenant.delete({ where: { id: other.id } }).catch(() => undefined);
  await prisma.session.deleteMany({ where: { userId: { in: [coachUser.id, annaUser.id, bobUser.id, otherUser.id] } } }).catch(() => undefined);
  await prisma.user.deleteMany({ where: { id: { in: [coachUser.id, annaUser.id, bobUser.id, otherUser.id] } } }).catch(() => undefined);
}

console.log(failed ? `\nПРОБЛЕМ: ${failed}` : '\nИндекс силы работает как задумано.');
process.exit(failed ? 1 : 0);
