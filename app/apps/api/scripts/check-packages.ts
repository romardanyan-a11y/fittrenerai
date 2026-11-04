/**
 * Проверка пакетов тренировок: любое число занятий и способ списания.
 *
 * Зачем на живой базе: суть в том, ЧТО делает сервер при завершении тренировки.
 * Раньше он списывал занятие всегда, без вариантов. Тренерам, которые ведут
 * часть занятий офлайн или продают пакет консультаций, это молча ломало учёт:
 * пакет худел сам по себе, и заметить это можно было только по расхождению
 * с бумажкой.
 *
 *   DATABASE_URL=postgresql://... pnpm --filter @fit/db exec prisma migrate deploy
 *   DATABASE_URL=postgresql://... pnpm check:packages
 *
 * ⚠️ Скрипт создаёт и удаляет свои записи — не запускайте на боевой базе.
 */
import { prisma } from '@fit/db';
import { onWorkoutCompleted } from '../src/features.js';

const tenant = await prisma.tenant.create({ data: { name: 'Проверка пакетов' } });
const coachUser = await prisma.user.create({ data: { displayName: 'Тренер' } });
const coach = await prisma.coachProfile.create({ data: { tenantId: tenant.id, userId: coachUser.id } });

let failed = 0;
const expect = (label: string, actual: unknown, want: unknown) => {
  const okk = JSON.stringify(actual) === JSON.stringify(want);
  if (!okk) failed += 1;
  console.log(`  ${okk ? '✓' : '✗'} ${label}: ${JSON.stringify(actual)}${okk ? '' : ` (ожидали ${JSON.stringify(want)})`}`);
};

/** Клиент + пакет + завершённая тренировка; возвращает, сколько занятий списалось. */
async function runOne(name: string, totalSessions: number, autoDeduct: boolean, doneSets = 1, autoSaved = false) {
  const client = await prisma.client.create({
    data: { tenantId: tenant.id, coachId: coach.id, fullName: name },
  });
  const pkg = await prisma.clientPackage.create({
    data: { tenantId: tenant.id, clientId: client.id, totalSessions, priceRub: 1000, autoDeduct },
  });
  const workout = await prisma.workout.create({
    data: {
      tenantId: tenant.id, clientId: client.id, coachId: coach.id, title: 'Проверочная',
      status: 'completed', startedAt: new Date(Date.now() - 3600_000), completedAt: new Date(), autoSaved,
    },
  });
  // занятие — это хотя бы один сделанный подход; остальные — несделанные
  await prisma.workoutExercise.create({
    data: {
      tenantId: tenant.id, workoutId: workout.id, exerciseId: 'ex_bench_press', orderIndex: 0,
      sets: { create: [0, 1, 2].map((i) => ({ tenantId: tenant.id, setIndex: i, actualWeightKg: 40, actualReps: 10, completed: i < doneSets })) },
    },
  });
  await onWorkoutCompleted(tenant.id, workout.id);
  const after = await prisma.clientPackage.findUnique({ where: { id: pkg.id } });
  return { used: after?.usedSessions ?? -1, status: after?.status ?? '?', total: after?.totalSessions ?? -1 };
}

console.log('любое число занятий, а не только 5/10/20:');
for (const n of [1, 3, 8, 13, 200]) {
  const r = await runOne(`Клиент ${n}`, n, false);
  expect(`пакет на ${n}`, r.total, n);
}

console.log('автосписание включено — занятие списывается:');
const auto = await runOne('Авто', 10, true);
expect('использовано', auto.used, 1);
expect('статус', auto.status, 'active');

console.log('автосписание выключено — пакет не трогаем:');
const manual = await runOne('Ручной', 10, false);
expect('использовано', manual.used, 0);
expect('статус', manual.status, 'active');

console.log('ни одного сделанного подхода — это не занятие, пакет не трогаем:');
const empty = await runOne('Пустая', 10, true, 0);
expect('использовано', empty.used, 0);
expect('статус', empty.status, 'active');

console.log('автосохранение через сутки — человек не подтверждал, пакет не трогаем:');
const saved = await runOne('Автосохранённая', 10, true, 1, true);
expect('использовано', saved.used, 0);
expect('статус', saved.status, 'active');

console.log('последнее занятие закрывает пакет:');
const last = await runOne('Последнее', 1, true);
expect('использовано', last.used, 1);
expect('статус', last.status, 'exhausted');

await prisma.tenant.delete({ where: { id: tenant.id } });
await prisma.user.delete({ where: { id: coachUser.id } });
await prisma.$disconnect();

console.log(failed === 0 ? '\nПакеты считаются как задумано.' : `\nНе сошлось: ${failed}`);
process.exit(failed === 0 ? 0 : 1);
