/**
 * Проверка: тренировка всегда сохраняется и завершается.
 *
 * Зачем: владелец не мог завершить тренировку — приложение показывало «Нет связи» и
 * повторяло без конца. Любой отказ сервера (лишнее поле, тренировки нет на сервере)
 * выглядел как обрыв сети. Здесь — все шаблоны программ день за днём так, как это
 * делает приложение, «кривые» числа, неизвестное упражнение и пересохранение
 * тренировки, которой нет на сервере. Плюс упражнения на время: у планки секунды.
 *
 *   DATABASE_URL=postgresql://... pnpm --filter @fit/db exec prisma migrate deploy
 *   DATABASE_URL=postgresql://... pnpm check:save        (нужен каталог упражнений — dev-база)
 *
 * ⚠️ Скрипт создаёт и удаляет свои записи — не запускайте на боевой базе.
 */
import { prisma } from '@fit/db';
import { issueToken } from '../src/auth.js';

process.env.NODE_ENV ||= 'development';
const PORT = 8803;
process.env.PORT = String(PORT);
process.env.TELEGRAM_BOT_TOKEN = 'local-fake-token';
delete process.env.MEDIA_CHAT_ID;
await import('../src/server.js');
await new Promise((r) => setTimeout(r, 1500));
const base = `http://127.0.0.1:${PORT}`;

const tenant = await prisma.tenant.create({ data: { name: 'Проверка сохранения тренировки' } });
const coachUser = await prisma.user.create({ data: { displayName: 'Тренер' } });
await prisma.tenantMembership.create({ data: { tenantId: tenant.id, userId: coachUser.id, role: 'owner', status: 'active' } });
const coach = await prisma.coachProfile.create({ data: { tenantId: tenant.id, userId: coachUser.id } });
const client = await prisma.client.create({
  data: { tenantId: tenant.id, coachId: coach.id, fullName: 'Клиент', sex: 'male', currentWeightKg: 85, experienceLevel: 'intermediate', environment: 'gym', primaryGoal: 'Масса' },
});
const token = await issueToken({ userId: coachUser.id, tenantId: tenant.id, role: 'owner' });

let failed = 0;
const expect = (label: string, actual: unknown, want: unknown) => {
  const okk = JSON.stringify(actual) === JSON.stringify(want);
  if (!okk) failed += 1;
  console.log(`  ${okk ? '✓' : '✗'} ${label}: ${JSON.stringify(actual)}${okk ? '' : ` (ожидали ${JSON.stringify(want)})`}`);
};
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;
async function call(method: string, path: string, body?: unknown): Promise<{ data?: Json; error?: { code: string } }> {
  const res = await fetch(base + path, {
    method,
    headers: { authorization: `Bearer ${token}`, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  try { return (await res.json()) as { data?: Json; error?: { code: string } }; } catch { return { error: { code: `HTTP_${res.status}` } }; }
}

try {
  console.log('все шаблоны программ, каждый день — как в приложении:');
  const templates = ['fullbody_novice', 'ppl', 'upper_lower', 'strength_5x5', 'mass_4d', 'cut_3d', 'tone_female', 'glutes_focus'];
  const problems: string[] = [];
  let days = 0;
  for (const key of templates) {
    const p = await call('POST', `/clients/${client.id}/program`, { templateKey: key });
    if (p.error) { problems.push(`${key}: ${p.error.code}`); continue; }
    for (let d = 1; d <= p.data.weeks[0].days.length; d++) {
      const s = await call('POST', `/clients/${client.id}/workouts`, { start: true, programWeek: 1, programDay: d });
      if (s.error) { problems.push(`${key} ${d} start: ${s.error.code}`); continue; }
      const w = s.data;
      for (const ex of w.exercises) for (const st of ex.sets) { st.done = true; st.rpe = 8; }
      // подход, добавленный «+ подход»: id локальный, сервер его создаст
      const first = w.exercises[0];
      if (first) first.sets.push({ id: 'set_local1', setIndex: first.sets.length + 1, weight: first.sets[0]?.weight ?? 0, reps: 8, rpe: 8, done: true });
      const save = await call('PATCH', `/workouts/${w.id}`, w);
      if (save.error) { problems.push(`${key} ${d} save: ${save.error.code}`); continue; }
      const done = await call('POST', `/workouts/${w.id}/complete`);
      if (done.error) { problems.push(`${key} ${d} complete: ${done.error.code}`); continue; }
      days += 1;
    }
  }
  expect(`завершено дней (${days})`, problems, []);

  console.log('упражнения на время:');
  await call('POST', `/clients/${client.id}/program`, { templateKey: 'upper_lower' });
  const prog = await call('GET', `/clients/${client.id}/program`);
  const plankPlan = prog.data.weeks[0].days[1].exercises.find((e: Json) => e.name === 'Планка');
  expect('в программе у планки секунды, а не 15 повторов', plankPlan?.reps >= 20, true);
  const started = await call('POST', `/clients/${client.id}/workouts`, { start: true, programWeek: 1, programDay: 2 });
  const plank = started.data.exercises.find((e: Json) => e.name === 'Планка');
  expect('  в тренировке — те же секунды', plank?.sets[0]?.reps, plankPlan?.reps);

  console.log('терпимое сохранение:');
  const w = started.data;
  w.exercises[0].restSeconds = 5;
  w.exercises[0].sets[0].reps = 300; // планка на 5 минут — в секундах
  w.exercises[0].sets[0].rpe = 11;
  w.exercises[0].sets[0].note = 'x'.repeat(500);
  w.exercises.push({ ...w.exercises[1], id: 'we_local', exerciseId: 'no_such_exercise', sets: [{ setIndex: 1, weight: 10, reps: 10, rpe: null, done: true }] });
  for (const ex of w.exercises) for (const st of ex.sets) st.done = true;
  const save = await call('PATCH', `/workouts/${w.id}`, w);
  expect('странные числа не валят сохранение', save.error?.code ?? 'OK', 'OK');
  expect('  отдых подрезан до 15 с', save.data?.exercises[0].restSeconds, 15);
  expect('  300 секунд сохранились', save.data?.exercises[0].sets[0].reps, 300);
  expect('  неизвестное упражнение отброшено, остальные на месте', save.data?.exercises.length, w.exercises.length - 1);
  expect('  тренировка завершается', (await call('POST', `/workouts/${w.id}/complete`)).error?.code ?? 'OK', 'OK');

  console.log('тренировки нет на сервере (демо «Глазами клиента», удалена):');
  expect('сохранение говорит «нет такой», а не «нет связи»', (await call('PATCH', '/workouts/w_demo_123', w)).error?.code, 'WORKOUT_NOT_FOUND');
  const startedAt = new Date(Date.now() - 50 * 60000).toISOString();
  const fresh = await call('POST', `/clients/${client.id}/workouts`, { start: true, startedAt });
  const save2 = await call('PATCH', `/workouts/${fresh.data.id}`, { ...w, id: fresh.data.id });
  const done2 = await call('POST', `/workouts/${fresh.data.id}/complete`);
  expect('  заведена заново и сохранена', [save2.error?.code ?? 'OK', done2.error?.code ?? 'OK'], ['OK', 'OK']);
  expect('  длительность — с настоящего начала', done2.data?.report?.durationMinutes, 50);
  expect('  демо-клиента на сервере нет — приложение предложит закрыть', (await call('POST', '/clients/cl_anna/workouts', { start: true })).error?.code, 'CLIENT_NOT_FOUND');
} finally {
  await prisma.workout.deleteMany({ where: { tenantId: tenant.id } }).catch(() => undefined);
  await prisma.tenant.delete({ where: { id: tenant.id } }).catch(() => undefined);
  await prisma.user.deleteMany({ where: { id: coachUser.id } }).catch(() => undefined);
}

console.log(failed ? `\nПРОБЛЕМ: ${failed}` : '\nТренировка сохраняется и завершается при любых данных.');
process.exit(failed ? 1 : 0);
