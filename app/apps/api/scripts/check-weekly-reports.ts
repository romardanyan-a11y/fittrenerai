/**
 * Проверка: отчёт клиента за неделю (weekly check-in) — от отправки до ответа тренера.
 *
 * Без ИИ (ключа нет — черновик по правилам): так проверяется код, а не модель.
 *   - клиентка шлёт отчёт за неделю, повторная отправка правит тот же;
 *   - сосед по залу чужой отчёт не видит, тренер — видит в «Отчётах за неделю»;
 *   - неделя в делах: тренировки недели и рекорд против прошлого;
 *   - черновик ответа — по данным, ответ — клиентке в «От тренера», из списка новых уходит;
 *   - права: клиентка за тренера не отвечает, чужой тренер ничего не видит.
 *
 *   DATABASE_URL=postgresql://... pnpm --filter @fit/api exec tsx scripts/check-weekly-reports.ts
 *
 * ⚠️ Создаёт и удаляет свои записи — не запускайте на боевой базе.
 */
import { prisma } from '@fit/db';
import { weekStartOf } from '@fit/domain';
import { issueToken } from '../src/auth.js';

process.env.NODE_ENV ||= 'development';
const PORT = 8809;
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

const tenant = await prisma.tenant.create({ data: { name: 'Проверка отчётов' } });
const coachUser = await prisma.user.create({ data: { displayName: 'Тренер Илья' } });
await prisma.tenantMembership.create({ data: { tenantId: tenant.id, userId: coachUser.id, role: 'owner', status: 'active' } });
const coach = await prisma.coachProfile.create({ data: { tenantId: tenant.id, userId: coachUser.id } });
const annaUser = await prisma.user.create({ data: { displayName: 'Анна' } });
await prisma.tenantMembership.create({ data: { tenantId: tenant.id, userId: annaUser.id, role: 'client', status: 'active' } });
const anna = await prisma.client.create({ data: { tenantId: tenant.id, coachId: coach.id, userId: annaUser.id, fullName: 'Анна Соколова', sex: 'female', currentWeightKg: 62 } });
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

const week = weekStartOf(new Date());
const prevWeek = weekStartOf(new Date(Date.now() - 7 * 86_400_000));
const answers = (o: Json = {}) => ({ energy: 4, sleep: 4, mood: 4, nutrition: 4, weightKg: 62, wins: null, struggles: null, question: null, ...o });

try {
  console.log('клиентка шлёт отчёт:');
  const p = await call(annaTok, 'POST', `/clients/${anna.id}/weekly-reports`, { weekStart: prevWeek, answers: answers({ weightKg: 62.6 }) });
  expect('прошлая неделя — принят', [p.error ?? null, p.data?.weekStart], [null, prevWeek]);
  const r1 = await call(annaTok, 'POST', `/clients/${anna.id}/weekly-reports`, { weekStart: week, answers: answers({ sleep: 2, question: '  Можно кофе до тренировки?  ' }) });
  const r2 = await call(annaTok, 'POST', `/clients/${anna.id}/weekly-reports`, { weekStart: week, answers: answers({ sleep: 2, mood: 3, question: 'Можно кофе до тренировки?' }) });
  expect('эта неделя — принят, повторно правит тот же', [r1.error ?? null, r2.data?.id === r1.data?.id, r2.data?.answers?.mood, r1.data?.answers?.question], [null, true, 3, 'Можно кофе до тренировки?']);
  expect('  неделя в будущем — нет', (await call(annaTok, 'POST', `/clients/${anna.id}/weekly-reports`, { weekStart: '2099-01-05', answers: answers() })).error?.code, 'BAD_REQUEST');
  expect('  шкала вне 1…5 — нет', (await call(annaTok, 'POST', `/clients/${anna.id}/weekly-reports`, { weekStart: week, answers: answers({ sleep: 7 }) })).error?.code, 'BAD_REQUEST');
  const mine = await call(annaTok, 'GET', `/clients/${anna.id}/weekly-reports`);
  expect('  свои — видит, новые сверху', mine.data?.map((x: Json) => x.weekStart), [week, prevWeek]);
  expect('  сосед по залу чужие — не видит', (await call(bobTok, 'GET', `/clients/${anna.id}/weekly-reports`)).data ?? null, null);
  expect('  тренер за клиентку отчёт не пишет', (await call(coachTok, 'POST', `/clients/${anna.id}/weekly-reports`, { weekStart: week, answers: answers() })).error?.code, 'FORBIDDEN');

  console.log('тренер:');
  const list = await call(coachTok, 'GET', '/coach/weekly-reports');
  expect('в «Отчётах за неделю» — оба, с именем', [list.data?.length, list.data?.[0]?.clientName], [2, 'Анна Соколова']);
  // неделя в делах: тренировки этой недели и рекорд против давнего
  const old = new Date(Date.now() - 60 * 86_400_000).toISOString().slice(0, 10);
  await call(annaTok, 'POST', `/clients/${anna.id}/import/history`, { workouts: [
    { date: old, title: 'Давно', exercises: [{ exerciseId: 'ex_bench_press', sets: [{ weightKg: 40, reps: 8, seconds: null }] }] },
    { date: week, title: 'Верх', exercises: [{ exerciseId: 'ex_bench_press', sets: [{ weightKg: 45, reps: 8, seconds: null }] }] },
  ] });
  await prisma.clientProgram.create({ data: { tenantId: tenant.id, clientId: anna.id, templateKey: 'check', title: 'Проверка', plan: [], meta: { daysPerWeek: 3 } } });
  const stats = await call(coachTok, 'GET', `/clients/${anna.id}/weekly-reports/${r1.data?.id}/stats`);
  expect('неделя в делах: 1 из 3 тренировок, 1 рекорд', stats.data, { workoutsDone: 1, workoutsPlanned: 3, records: 1 });
  const draft = await call(coachTok, 'POST', `/clients/${anna.id}/weekly-reports/${r1.data?.id}/draft`);
  expect('черновик — по правилам (ключа нет), по данным', [draft.data?.via, draft.data?.draft?.startsWith('Анна, спасибо за отчёт!'), /Сон просел/.test(draft.data?.draft ?? ''), /1 из 3 тренировок/.test(draft.data?.draft ?? '')], ['rules', true, true, true]);
  expect('  клиентке черновик не положен', (await call(annaTok, 'POST', `/clients/${anna.id}/weekly-reports/${r1.data?.id}/draft`)).error?.code, 'FORBIDDEN');
  const reply = await call(coachTok, 'POST', `/clients/${anna.id}/weekly-reports/${r1.data?.id}/reply`, { text: 'Анна, отличная неделя! Кофе — за 30–60 минут до тренировки, если сон в порядке.' });
  expect('ответ сохранён', [reply.error ?? null, reply.data?.report?.coachReply?.startsWith('Анна, отличная неделя'), !!reply.data?.report?.repliedAt], [null, true, true]);
  const notes = await call(annaTok, 'GET', `/clients/${anna.id}/notes`);
  expect('  клиентке — в «От тренера»', notes.data?.[0]?.text?.startsWith('Ответ на отчёт за неделю: Анна, отличная неделя'), true);
  expect('  из новых ушёл', (await call(coachTok, 'GET', '/coach/weekly-reports')).data?.map((x: Json) => x.weekStart), [prevWeek]);
  expect('  клиентка за тренера не отвечает', (await call(annaTok, 'POST', `/clients/${anna.id}/weekly-reports/${r1.data?.id}/reply`, { text: 'сам себе' })).error?.code, 'FORBIDDEN');
  expect('чужой тренер — не найдено', [(await call(otherTok, 'GET', `/clients/${anna.id}/weekly-reports`)).error?.code, (await call(otherTok, 'GET', '/coach/weekly-reports')).data?.length], ['CLIENT_NOT_FOUND', 0]);
} finally {
  await prisma.workout.deleteMany({ where: { tenantId: tenant.id } }).catch(() => undefined);
  await prisma.clientProgram.deleteMany({ where: { tenantId: tenant.id } }).catch(() => undefined);
  await prisma.aiRequest.deleteMany({ where: { tenantId: { in: [tenant.id, other.id] } } }).catch(() => undefined);
  await prisma.tenant.delete({ where: { id: tenant.id } }).catch(() => undefined);
  await prisma.tenant.delete({ where: { id: other.id } }).catch(() => undefined);
  await prisma.session.deleteMany({ where: { userId: { in: [coachUser.id, annaUser.id, bobUser.id, otherUser.id] } } }).catch(() => undefined);
  await prisma.user.deleteMany({ where: { id: { in: [coachUser.id, annaUser.id, bobUser.id, otherUser.id] } } }).catch(() => undefined);
}

console.log(failed ? `\nПРОБЛЕМ: ${failed}` : '\nОтчёт за неделю работает как задумано.');
process.exit(failed ? 1 : 0);
