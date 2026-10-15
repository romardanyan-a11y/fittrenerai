/**
 * Серия активных дней на живой базе (streak.ts, comeback.ts → runFreshStartNudges):
 *  - вечером «серия сгорит» уходит тому, у кого серия от 3 дней и сегодня ничего, — один раз;
 *  - отметил привычку — не уходит; «Не напоминать» выключает;
 *  - «новый старт» в понедельник тому, кто пропал на 15–60 дней, и не в другие дни.
 *
 *   DATABASE_URL=postgresql://... pnpm --filter @fit/api exec tsx scripts/check-streak.ts
 *
 * ⚠️ Скрипт создаёт и удаляет свои записи — не запускайте на боевой базе.
 */
import { prisma } from '@fit/db';

const sent: Array<{ chat_id: unknown; text: string }> = [];
const realFetch = globalThis.fetch;
globalThis.fetch = (async (url: Parameters<typeof realFetch>[0], init?: RequestInit) => {
  if (String(url).includes('api.telegram.org')) {
    const b = JSON.parse(String(init?.body ?? '{}')) as { chat_id: unknown; text: string };
    sent.push({ chat_id: b.chat_id, text: b.text ?? '' });
    return new Response(JSON.stringify({ ok: true, result: { message_id: 1 } }), { headers: { 'content-type': 'application/json' } });
  }
  return realFetch(url, init);
}) as typeof fetch;
process.env.TELEGRAM_BOT_TOKEN ||= 'test-token';

const { runStreakReminders, clientDailyStreak } = await import('../src/streak.js');
const { runFreshStartNudges } = await import('../src/comeback.js');

let failed = 0;
const expect = (label: string, actual: unknown, want: unknown) => {
  const ok = JSON.stringify(actual) === JSON.stringify(want);
  if (!ok) failed += 1;
  console.log(`  ${ok ? '✓' : '✗'} ${label}: ${JSON.stringify(actual)}${ok ? '' : ` (ожидали ${JSON.stringify(want)})`}`);
};

const tag = `st-${Date.now()}`;
// 20:00 по Москве в среду 14.10.2026 и 19:00 в понедельник 19.10.2026
const evening = new Date(Date.UTC(2026, 9, 14, 17, 0));
const monday = new Date(Date.UTC(2026, 9, 19, 16, 0));
const day = (d: number) => `2026-10-${String(d).padStart(2, '0')}`;

const tenant = await prisma.tenant.create({ data: { name: tag, type: 'self' } });
const mk = async (tg: string, name: string) => {
  const user = await prisma.user.create({ data: { displayName: name, telegramUserId: `${tag}-${tg}` } });
  const coach = await prisma.coachProfile.create({ data: { tenantId: tenant.id, userId: user.id } });
  return prisma.client.create({ data: { tenantId: tenant.id, coachId: coach.id, userId: user.id, fullName: name } });
};
const mine = () => sent.filter((s) => String(s.chat_id).startsWith(tag));
try {
  const a = await mk('a', 'Анна Серия');
  const b = await mk('b', 'Борис Отметил');
  const c = await mk('c', 'Вера Пропала');
  // Анна и Борис — привычки 10–13 октября (4 дня), Борис ещё и сегодня (14-го)
  for (const cl of [a, b]) for (const d of [10, 11, 12, 13]) await prisma.clientHabitDay.create({ data: { tenantId: tenant.id, clientId: cl.id, date: day(d), done: ['water'] } });
  await prisma.clientHabitDay.create({ data: { tenantId: tenant.id, clientId: b.id, date: day(14), done: ['sleep'] } });
  // Вера тренировалась 20 дней назад
  await prisma.workout.create({ data: { tenantId: tenant.id, clientId: c.id, coachId: c.coachId, status: 'completed', startedAt: new Date(monday.getTime() - 20 * 86_400_000), completedAt: new Date(monday.getTime() - 20 * 86_400_000), title: 'Тест' } });

  console.log('серия:');
  const sa = await clientDailyStreak(tenant.id, a.id, null, evening);
  expect('у Анны 4 дня, сегодня не отмечено', [sa.current, sa.todayDone], [4, false]);
  await runStreakReminders(evening);
  expect('«серия сгорит» — только Анне', mine().map((s) => s.chat_id), [`${tag}-a`]);
  expect('в тексте число и «будет 5»', /Серия 4 дня[\s\S]*будет 5/.test(mine()[0]?.text ?? ''), true);
  await runStreakReminders(new Date(evening.getTime() + 20 * 60_000));
  expect('второй раз за вечер — не пишет', mine().length, 1);

  console.log('новый старт:');
  sent.length = 0;
  await runFreshStartNudges(new Date(Date.UTC(2026, 9, 20, 16, 0)));
  expect('во вторник — молчит', mine().length, 0);
  await runFreshStartNudges(monday);
  expect('в понедельник — Вере', mine().map((s) => s.chat_id), [`${tag}-c`]);
  expect('текст про новую неделю', /Новая неделя|новая неделя/.test(mine()[0]?.text ?? ''), true);
} finally {
  await prisma.workout.deleteMany({ where: { tenantId: tenant.id } });
  await prisma.clientHabitDay.deleteMany({ where: { tenantId: tenant.id } });
  await prisma.client.deleteMany({ where: { tenantId: tenant.id } });
  await prisma.coachProfile.deleteMany({ where: { tenantId: tenant.id } });
  await prisma.user.deleteMany({ where: { telegramUserId: { startsWith: tag } } });
  await prisma.tenant.deleteMany({ where: { id: tenant.id } });
  await prisma.$disconnect();
}
console.log(failed ? `\nОшибок: ${failed}` : '\nСерия и «новый старт» работают как задумано.');
process.exit(failed ? 1 : 0);
