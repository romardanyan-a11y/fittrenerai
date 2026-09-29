/**
 * Проверка напоминаний на живой базе: что уходит, что нет и что не дублируется.
 *
 * Юнит-тестами это не покрыть — вся суть в выборке из базы, а не в чистой функции.
 * Поэтому отдельный скрипт: поднимаете пустую тестовую базу, накатываете миграции
 * и запускаете. Telegram подменён — наружу ничего не уходит.
 *
 *   DATABASE_URL=postgresql://... pnpm --filter @fit/db exec prisma migrate deploy
 *   DATABASE_URL=postgresql://... pnpm --filter @fit/api exec tsx scripts/check-reminders.ts
 *
 * ⚠️ Скрипт создаёт и удаляет свои записи — не запускайте на боевой базе.
 */
import { prisma } from '@fit/db';

const sent: { chat: string; text: string }[] = [];
const realFetch = globalThis.fetch;
globalThis.fetch = (async (url: Parameters<typeof realFetch>[0], init?: RequestInit) => {
  if (String(url).includes('api.telegram.org')) {
    const body = JSON.parse(String(init?.body ?? '{}')) as { chat_id: string; text: string };
    sent.push({ chat: String(body.chat_id), text: String(body.text) });
    return new Response(JSON.stringify({ ok: true, result: {} }), {
      headers: { 'content-type': 'application/json' },
    });
  }
  return realFetch(url, init);
}) as typeof fetch;

process.env.TELEGRAM_BOT_TOKEN ||= 'test-token';
const { runReminders, humanWhen, runMorningPlans, buildMorningDigest } = await import('../src/reminders.js');

const now = new Date('2026-08-21T09:00:00.000Z');
const at = (minutes: number) => new Date(now.getTime() + minutes * 60 * 1000);

const tenant = await prisma.tenant.create({ data: { name: 'Проверка напоминаний' } });
const coachUser = await prisma.user.create({ data: { displayName: 'Тренер' } });
const coach = await prisma.coachProfile.create({ data: { tenantId: tenant.id, userId: coachUser.id } });
const annaUser = await prisma.user.create({ data: { displayName: 'Анна', telegramUserId: `t-${tenant.id.slice(0, 8)}` } });
const anna = await prisma.client.create({
  data: { tenantId: tenant.id, coachId: coach.id, userId: annaUser.id, fullName: 'Анна Соколова' },
});
const petr = await prisma.client.create({
  data: { tenantId: tenant.id, coachId: coach.id, fullName: 'Пётр Без Телеграма' },
});

const mk = (clientId: string, minutes: number, title: string, status = 'planned') =>
  prisma.workout.create({
    data: { tenantId: tenant.id, clientId, coachId: coach.id, title, status, scheduledAt: at(minutes) },
  });

const cases = {
  'через час — должно уйти': await mk(anna.id, 60, 'Верх тела'),
  'через 5 часов — рано': await mk(anna.id, 300, 'Ноги'),
  'уже прошла — поздно': await mk(anna.id, -30, 'Вчерашняя'),
  'уже идёт — не planned': await mk(anna.id, 60, 'Идёт', 'in_progress'),
  'без телеграма — некому': await mk(petr.id, 60, 'Без телеграма'),
};

let failed = 0;
const expect = (label: string, actual: unknown, want: unknown) => {
  const okk = JSON.stringify(actual) === JSON.stringify(want);
  if (!okk) failed += 1;
  console.log(`  ${okk ? '✓' : '✗'} ${label}: ${JSON.stringify(actual)}${okk ? '' : ` (ожидали ${JSON.stringify(want)})`}`);
};

console.log('первый проход:');
const first = await runReminders(now);
expect('в окне нашлось', first.total, 2);
expect('отправлено', first.sent, 1);
expect('без телеграма', first.noTelegram, 1);
expect('сообщений ушло', sent.length, 1);
console.log('  текст:', JSON.stringify(sent[0]?.text));

console.log('второй проход — повторов быть не должно:');
const second = await runReminders(now);
expect('отправлено', second.sent, 0);
expect('сообщений всего', sent.length, 1);

console.log('отметки в базе:');
for (const [label, w] of Object.entries(cases)) {
  const fresh = await prisma.workout.findUnique({ where: { id: w.id } });
  const marked = Boolean(fresh?.reminderSentAt);
  expect(label, marked, label.startsWith('через час'));
}

console.log('подписи времени:');
expect('сегодня', humanWhen(at(60), now).startsWith('сегодня в '), true);
expect('завтра', humanWhen(at(60 * 20), now).startsWith('завтра в '), true);
expect('дальняя дата', /^\d+ \S+ в \d\d:\d\d$/.test(humanWhen(at(60 * 24 * 5), now)), true);

// Утренняя сводка тренеру: 08:00 по Москве. Тренировка дня, день рождения, пакет на
// последнем занятии и клиент, который не был ровно 14 дней, — и ничего лишнего.
console.log('утренняя сводка тренеру:');
{
  const morning = new Date('2026-08-21T05:00:00.000Z'); // 08:00 МСК
  const t2 = await prisma.tenant.create({ data: { name: 'Проверка сводки' } });
  const cu = await prisma.user.create({ data: { displayName: 'Тренер', telegramUserId: `c-${t2.id.slice(0, 8)}` } });
  const co = await prisma.coachProfile.create({ data: { tenantId: t2.id, userId: cu.id } });
  const cl = (fullName: string, extra: Record<string, unknown> = {}) =>
    prisma.client.create({ data: { tenantId: t2.id, coachId: co.id, fullName, createdAt: new Date('2026-06-01T10:00:00Z'), ...extra } });
  const olga = await cl('Ольга', { birthDate: new Date('1996-08-21') });
  const ivan = await cl('Иван');
  const lost = await cl('Дмитрий');
  await cl('Свежий', { createdAt: new Date('2026-08-20T10:00:00Z') }); // вчера пришёл — не «давно не был»
  await prisma.workout.create({ data: { tenantId: t2.id, clientId: ivan.id, coachId: co.id, title: 'Ноги', status: 'planned', scheduledAt: new Date('2026-08-21T15:00:00Z'), clientResponse: 'confirmed' } });
  // Дмитрий был 14 дней назад — рубеж; Ольга тренировалась вчера — не пропала
  await prisma.workout.create({ data: { tenantId: t2.id, clientId: lost.id, coachId: co.id, status: 'completed', completedAt: new Date('2026-08-07T12:00:00Z') } });
  await prisma.workout.create({ data: { tenantId: t2.id, clientId: olga.id, coachId: co.id, status: 'completed', completedAt: new Date('2026-08-20T12:00:00Z') } });
  await prisma.workout.create({ data: { tenantId: t2.id, clientId: ivan.id, coachId: co.id, status: 'completed', completedAt: new Date('2026-08-18T12:00:00Z') } });
  // пакет Ивана вчера дошёл до последнего занятия; у Ольги много — молчим
  await prisma.clientPackage.create({ data: { tenantId: t2.id, clientId: ivan.id, totalSessions: 10, usedSessions: 9, priceRub: 1, updatedAt: new Date('2026-08-20T18:00:00Z') } });
  await prisma.clientPackage.create({ data: { tenantId: t2.id, clientId: olga.id, totalSessions: 10, usedSessions: 2, priceRub: 1, updatedAt: new Date('2026-08-20T18:00:00Z') } });

  const before = sent.length;
  await runMorningPlans(morning);
  const mine = sent.slice(before).filter((m) => m.chat === cu.telegramUserId);
  expect('ушла одна сводка', mine.length, 1);
  const text = mine[0]?.text ?? '';
  console.log('  текст:\n' + text.split('\n').map((l) => '    ' + l).join('\n'));
  expect('тренировка с отметкой', text.includes('18:00 — Иван · Ноги ✅'), true);
  expect('день рождения', text.includes('🎂 Ольга — сегодня день рождения, 30 лет'), true);
  expect('пакет на последнем занятии', text.includes('🎟 Иван — осталось 1 занятие'), true);
  expect('много занятий — не пишем', text.includes('Ольга — осталось'), false);
  expect('пропал на 14 дней', text.includes('⏳ Дмитрий — 14 дней без тренировок'), true);
  expect('новичок не в «пропавших»', text.includes('Свежий'), false);
  await runMorningPlans(new Date(morning.getTime() + 3_600_000));
  expect('второй раз за день — не шлём', sent.slice(before).filter((m) => m.chat === cu.telegramUserId).length, 1);
  expect('сказать нечего — молчим', buildMorningDigest({ trainings: [], birthdays: [], packages: [], inactive: [] }), null);
  const withFood = buildMorningDigest({ trainings: [], birthdays: [], packages: [], inactive: [], food: [{ name: 'Анна', text: 'три дня не записывает еду' }] });
  expect('питание клиента — повод написать', String(withFood).includes('🍽 Анна — три дня не записывает еду'), true);
  await prisma.tenant.delete({ where: { id: t2.id } });
  await prisma.user.delete({ where: { id: cu.id } });
}

await prisma.tenant.delete({ where: { id: tenant.id } });
await prisma.user.deleteMany({ where: { id: { in: [coachUser.id, annaUser.id] } } });
await prisma.$disconnect();

console.log(failed === 0 ? '\nНапоминания работают как задумано.' : `\nНе сошлось: ${failed}`);
process.exit(failed === 0 ? 0 : 1);
