/**
 * «Первая тренировка ждёт» (comeback.ts → runFirstWorkoutNudges) на живой базе:
 * новичок без единой тренировки получает два сообщения — через сутки и на третий день —
 * и больше не получает; тот, кто уже тренировался, и клиент тренера — не получают.
 *
 *   DATABASE_URL=postgresql://... pnpm --filter @fit/api exec tsx scripts/check-first-workout.ts
 *
 * ⚠️ Скрипт создаёт и удаляет свои записи — не запускайте на боевой базе.
 */
import { prisma } from '@fit/db';

const sent: Array<{ chat_id: unknown; text: string }> = [];
const realFetch = globalThis.fetch;
globalThis.fetch = (async (url: Parameters<typeof realFetch>[0], init?: RequestInit) => {
  if (String(url).includes('api.telegram.org')) {
    const b = JSON.parse(String(init?.body ?? '{}')) as { chat_id: unknown; text: string };
    sent.push({ chat_id: b.chat_id, text: b.text });
    return new Response(JSON.stringify({ ok: true, result: { message_id: 1 } }), { headers: { 'content-type': 'application/json' } });
  }
  return realFetch(url, init);
}) as typeof fetch;
process.env.TELEGRAM_BOT_TOKEN ||= 'test-token';

const { runFirstWorkoutNudges } = await import('../src/comeback.js');

let failed = 0;
const expect = (label: string, actual: unknown, want: unknown) => {
  const ok = JSON.stringify(actual) === JSON.stringify(want);
  if (!ok) failed += 1;
  console.log(`  ${ok ? '✓' : '✗'} ${label}: ${JSON.stringify(actual)}${ok ? '' : ` (ожидали ${JSON.stringify(want)})`}`);
};

const tag = `fw-${Date.now()}`;
const DAY = 86_400_000;
// 19:00 по Москве — окно «вечером»
const at = (daysAfter: number) => new Date(Date.UTC(2026, 9, 10 + daysAfter, 16, 0));
const created = new Date(Date.UTC(2026, 9, 10, 8, 0));

const tenant = await prisma.tenant.create({ data: { name: tag, type: 'self' } });
const coachTenant = await prisma.tenant.create({ data: { name: `${tag}-coach`, type: 'solo_coach' } });
const mk = async (t: string, tg: string, name: string) => {
  const user = await prisma.user.create({ data: { displayName: name, telegramUserId: `${tag}-${tg}` } });
  const coach = await prisma.coachProfile.create({ data: { tenantId: t, userId: user.id } });
  return prisma.client.create({ data: { tenantId: t, coachId: coach.id, userId: user.id, fullName: name, createdAt: created } });
};
const newbie = await mk(tenant.id, 'a', 'Анна Новичок');
const trained = await mk(tenant.id, 'b', 'Борис Тренировался');
const coachClient = await mk(coachTenant.id, 'c', 'Вера Клиентка');
const mine = () => sent.filter((s) => String(s.chat_id).startsWith(tag));
try {
await prisma.workout.create({ data: { tenantId: tenant.id, clientId: trained.id, coachId: trained.coachId, status: 'completed', startedAt: created, completedAt: created, title: 'Тест' } });
await prisma.clientProgram.create({ data: { tenantId: tenant.id, clientId: newbie.id, templateKey: 'rules_v3', title: 'Тест', plan: [{ week: 1, label: 'н1', days: [{ title: 'Всё тело А', focus: [], exercises: [{}, {}, {}, {}] }] }], meta: { minutesPerSession: 45 } } });

  console.log('первая тренировка ждёт:');
  await runFirstWorkoutNudges(new Date(created.getTime() + 2 * 3_600_000));
  expect('через 2 часа — рано', mine().length, 0);
  await runFirstWorkoutNudges(at(1));
  expect('через сутки — одно сообщение новичку', mine().map((s) => s.chat_id), [`${tag}-a`]);
  expect('в нём первая тренировка программы', /Всё тело А.*4 упражнений.*45 мин/.test(mine()[0]?.text ?? ''), true);
  await runFirstWorkoutNudges(new Date(at(1).getTime() + 3_600_000));
  expect('через час — не повторяет', mine().length, 1);
  await runFirstWorkoutNudges(at(3));
  expect('на третий день — второе', mine().length, 2);
  await runFirstWorkoutNudges(at(5));
  expect('на пятый — больше не пишет', mine().length, 2);
  expect('тренировавшемуся и клиенту тренера — ничего', mine().every((s) => s.chat_id === `${tag}-a`), true);
} finally {
  await prisma.workout.deleteMany({ where: { tenantId: { in: [tenant.id, coachTenant.id] } } });
  await prisma.clientProgram.deleteMany({ where: { tenantId: tenant.id } });
  await prisma.client.deleteMany({ where: { tenantId: { in: [tenant.id, coachTenant.id] } } });
  await prisma.coachProfile.deleteMany({ where: { tenantId: { in: [tenant.id, coachTenant.id] } } });
  await prisma.user.deleteMany({ where: { telegramUserId: { startsWith: tag } } });
  await prisma.tenant.deleteMany({ where: { id: { in: [tenant.id, coachTenant.id] } } });
  await prisma.$disconnect();
}
console.log(failed ? `\nОшибок: ${failed}` : '\n«Первая тренировка ждёт» работает как задумано.');
process.exit(failed ? 1 : 0);
