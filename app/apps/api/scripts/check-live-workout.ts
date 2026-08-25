/**
 * Проверка синхронизации тренировки: тренер начал — клиент видит.
 *
 * Зачем на живой базе: суть в том, что видит КЛИЕНТ своим токеном, а не в чистой
 * функции. Раньше тренер начинал тренировку у себя, а у клиента на экране
 * по-прежнему висело «тренировка на сегодня» — при том, что оба стоят рядом
 * в зале и смотрят в разные приложения.
 *
 *   DATABASE_URL=postgresql://... pnpm --filter @fit/db exec prisma migrate deploy
 *   DATABASE_URL=postgresql://... pnpm check:live
 *
 * ⚠️ Скрипт создаёт и удаляет свои записи — не запускайте на боевой базе.
 */
import { prisma } from '@fit/db';
import { issueToken } from '../src/auth.js';

process.env.NODE_ENV ||= 'development';
const PORT = 8801;
process.env.PORT = String(PORT);
await import('../src/server.js');
await new Promise((r) => setTimeout(r, 1500));
const base = `http://127.0.0.1:${PORT}`;

const tenant = await prisma.tenant.create({ data: { name: 'Проверка синхронизации' } });
const coachUser = await prisma.user.create({ data: { displayName: 'Тренер' } });
await prisma.tenantMembership.create({ data: { tenantId: tenant.id, userId: coachUser.id, role: 'owner', status: 'active' } });
const coach = await prisma.coachProfile.create({ data: { tenantId: tenant.id, userId: coachUser.id } });

const annaUser = await prisma.user.create({ data: { displayName: 'Анна' } });
await prisma.tenantMembership.create({ data: { tenantId: tenant.id, userId: annaUser.id, role: 'client', status: 'active' } });
const anna = await prisma.client.create({ data: { tenantId: tenant.id, coachId: coach.id, userId: annaUser.id, fullName: 'Анна' } });
const annaToken = await issueToken({ userId: annaUser.id, tenantId: tenant.id, role: 'client' });

// второй клиент — чтобы убедиться, что чужая тренировка ему не видна
const petrUser = await prisma.user.create({ data: { displayName: 'Пётр' } });
await prisma.tenantMembership.create({ data: { tenantId: tenant.id, userId: petrUser.id, role: 'client', status: 'active' } });
await prisma.client.create({ data: { tenantId: tenant.id, coachId: coach.id, userId: petrUser.id, fullName: 'Пётр' } });
const petrToken = await issueToken({ userId: petrUser.id, tenantId: tenant.id, role: 'client' });

let failed = 0;
const expect = (label: string, actual: unknown, want: unknown) => {
  const okk = JSON.stringify(actual) === JSON.stringify(want);
  if (!okk) failed += 1;
  console.log(`  ${okk ? '✓' : '✗'} ${label}: ${JSON.stringify(actual)}${okk ? '' : ` (ожидали ${JSON.stringify(want)})`}`);
};
const active = async (token: string) => {
  const res = await fetch(base + '/me/active-workout', { headers: { authorization: `Bearer ${token}` } });
  return ((await res.json()) as { data: unknown }).data as
    | { id: string; title: string; setsDone: number; setsTotal: number } | null;
};

console.log('пока ничего не начато:');
expect('у клиента пусто', await active(annaToken), null);

// тренер начинает тренировку — ровно так, как это делает приложение
// упражнение нужно настоящее: WorkoutExercise ссылается на каталог
const exercise = await prisma.exercise.upsert({
  where: { slug: 'check_live_bench' },
  update: {},
  create: { slug: 'check_live_bench', nameRu: 'Жим лёжа', nameEn: 'Bench Press' },
});
const workout = await prisma.workout.create({
  data: {
    tenantId: tenant.id, clientId: anna.id, coachId: coach.id, title: 'Верх тела',
    status: 'in_progress', startedAt: new Date(),
    exercises: {
      create: [{
        tenantId: tenant.id, exerciseId: exercise.id, orderIndex: 1,
        sets: {
          create: [
            { tenantId: tenant.id, setIndex: 1, completed: true },
            { tenantId: tenant.id, setIndex: 2, completed: false },
            { tenantId: tenant.id, setIndex: 3, completed: false },
          ],
        },
      }],
    },
  },
});

console.log('тренер начал — клиент должен увидеть:');
const seen = await active(annaToken);
expect('название', seen?.title, 'Верх тела');
expect('подходов сделано', seen?.setsDone, 1);
expect('подходов всего', seen?.setsTotal, 3);

console.log('чужая тренировка соседу не видна:');
expect('у Петра пусто', await active(petrToken), null);

console.log('прогресс обновляется:');
const sets = await prisma.workoutSet.findMany({ where: { workoutExercise: { workoutId: workout.id } }, orderBy: { setIndex: 'asc' } });
await prisma.workoutSet.update({ where: { id: sets[1]!.id }, data: { completed: true } });
expect('подходов сделано', (await active(annaToken))?.setsDone, 2);

console.log('тренировка завершена — карточка пропадает:');
await prisma.workout.update({ where: { id: workout.id }, data: { status: 'completed', completedAt: new Date() } });
expect('у клиента пусто', await active(annaToken), null);

await prisma.tenant.delete({ where: { id: tenant.id } });
await prisma.user.deleteMany({ where: { id: { in: [coachUser.id, annaUser.id, petrUser.id] } } });
await prisma.$disconnect();

console.log(failed === 0 ? '\nКлиент видит тренировку, которую начал тренер.' : `\nНе сошлось: ${failed}`);
process.exit(failed === 0 ? 0 : 1);
