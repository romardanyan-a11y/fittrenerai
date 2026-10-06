/**
 * Замена упражнения и «в прошлый раз» — на живой базе.
 *
 * Владелец 06.10.2026: «перерасчёт весов какой-то неправильный». Проверяем, что вес замены
 * берётся из своей истории нового упражнения, иначе переносится с текущего веса по
 * коэффициентам (а не «20 кг» для всего, чего нет в таблице), своё тело — без веса; и что
 * подсказка «в прошлый раз» приходит сразу при старте тренировки.
 *
 *   DATABASE_URL=postgresql://... pnpm --filter @fit/api exec tsx scripts/check-swap.ts
 *
 * ⚠️ Скрипт создаёт и удаляет свои записи — не запускайте на боевой базе.
 */
import { prisma } from '@fit/db';
import { issueToken } from '../src/auth.js';

process.env.NODE_ENV = 'development';
const PORT = 8795;
process.env.PORT = String(PORT);
process.env.TELEGRAM_BOT_TOKEN = 'local-fake-token';
delete process.env.MEDIA_CHAT_ID;
delete process.env.ANTHROPIC_API_KEY;

await import('../src/server.js');
await new Promise((r) => setTimeout(r, 1500));
const base = `http://127.0.0.1:${PORT}`;

const find = (where: object) => prisma.exercise.findFirst({ where, select: { id: true, nameRu: true, nameEn: true, equipment: true } });
const bench = await find({ id: 'ex_bench_press' });
const dbBench = await find({ id: 'ex_db_bench' });
const pushUp = await find({ id: 'ex_pushup' });
if (!bench || !dbBench || !pushUp) throw new Error('в базе нет жима штанги, жима гантелей или отжиманий — сначала pnpm db:seed');

const tenant = await prisma.tenant.create({ data: { name: 'Проверка замены' } });
const coachUser = await prisma.user.create({ data: { displayName: 'Тренер' } });
await prisma.tenantMembership.create({ data: { tenantId: tenant.id, userId: coachUser.id, role: 'owner', status: 'active' } });
const coach = await prisma.coachProfile.create({ data: { tenantId: tenant.id, userId: coachUser.id } });
const client = await prisma.client.create({ data: { tenantId: tenant.id, coachId: coach.id, fullName: 'Анна', sex: 'female' } });
const token = await issueToken({ userId: coachUser.id, tenantId: tenant.id, role: 'owner' });

// прошлая тренировка: жим штанги 50 × 8 и жим гантелей 18 × 10 (своя история нового упражнения)
const past = await prisma.workout.create({
  data: {
    tenantId: tenant.id, clientId: client.id, coachId: coach.id, title: 'Грудь', status: 'completed',
    startedAt: new Date(Date.now() - 5 * 86_400_000 - 3_600_000), completedAt: new Date(Date.now() - 5 * 86_400_000),
    exercises: {
      create: [
        { tenantId: tenant.id, exerciseId: bench.id, orderIndex: 0, sets: { create: [{ tenantId: tenant.id, setIndex: 1, actualWeightKg: 50, actualReps: 8, plannedReps: 8, plannedWeightKg: 50, completed: true }] } },
        { tenantId: tenant.id, exerciseId: dbBench.id, orderIndex: 1, sets: { create: [{ tenantId: tenant.id, setIndex: 1, actualWeightKg: 18, actualReps: 10, completed: true }] } },
      ],
    },
  },
});

let failed = 0;
const expect = (label: string, actual: unknown, want: unknown) => {
  const okk = JSON.stringify(actual) === JSON.stringify(want);
  if (!okk) failed += 1;
  console.log(`  ${okk ? '✓' : '✗'} ${label}: ${JSON.stringify(actual)}${okk ? '' : ` (ожидали ${JSON.stringify(want)})`}`);
};
type Alt = { exerciseId: string; weightKg: number | null; weightSource?: string; last?: { weightKg: number; reps: number } | null };
const get = async <T>(path: string) => ((await (await fetch(base + path, { headers: { authorization: `Bearer ${token}` } })).json()) as { data: T }).data;

console.log(`замена в тренировке («${bench.nameRu}» 50 × 8):`);
const alts = (await get<{ list: Alt[] }>(`/clients/${client.id}/workout-alternatives?exerciseId=${bench.id}&reps=8&weightKg=50`)).list;
const db = alts.find((a) => a.exerciseId === dbBench.id);
expect(`«${dbBench.nameRu}» в списке`, Boolean(db), true);
expect('  вес — по своей истории', db?.weightSource, 'history');
expect('  «в прошлый раз» 18 × 10', db?.last && [db.last.weightKg, db.last.reps], [18, 10]);
// 18 × 10 → 1ПМ 24 → на 8 с запасом 2 = 18
expect('  вес под 8 повторов', db?.weightKg, 18);
expect('ни у одной замены нет «20 кг для всех» сверх веса штанги', alts.every((a) => a.weightKg == null || a.weightKg <= 50), true);

console.log('замена из базы:');
const toPush = await get<Alt>(`/clients/${client.id}/swap-weight?from=${bench.id}&to=${pushUp.id}&reps=8&weightKg=50`);
expect(`«${pushUp.nameRu}» — без веса`, [toPush.weightKg, toPush.weightSource], [null, 'none']);
await prisma.workoutSet.deleteMany({ where: { workoutExercise: { exerciseId: dbBench.id, workoutId: past.id } } });
const transfer = await get<Alt>(`/clients/${client.id}/swap-weight?from=${bench.id}&to=${dbBench.id}&reps=8&weightKg=50`);
// истории нет — перенос: 50 × 0,4 = 20 кг на гантель
expect('без истории — перенос с веса штанги', [transfer.weightSource, transfer.weightKg], ['transfer', 20]);

console.log('«в прошлый раз» при старте:');
const started = await (await fetch(`${base}/clients/${client.id}/workouts`, {
  method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ repeatWorkoutId: past.id }),
})).json() as { data?: { exercises: Array<{ exerciseId: string; prev: { weight: number; reps: number } | null }> }; error?: unknown };
const benchEx = started.data?.exercises.find((e) => e.exerciseId === bench.id);
expect('подсказка пришла сразу', benchEx?.prev, { weight: 50, reps: 8 });

await prisma.tenant.delete({ where: { id: tenant.id } });
await prisma.user.deleteMany({ where: { id: coachUser.id } });
await prisma.$disconnect();
console.log(failed === 0 ? '\nЗамена и «в прошлый раз» работают.' : `\nНе сошлось: ${failed}`);
process.exit(failed === 0 ? 0 : 1);
