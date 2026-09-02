/**
 * Проверка истории упражнения на живой базе.
 *
 * Зачем: ручка `/exercises/:id/history` долгое время вообще не заглядывала в базу —
 * возвращала выдуманные веса и даты («20.06», base − 2.5). Тренер видел эти числа
 * в карточке техники и по ним решал, какой вес ставить сегодня. Выдуманные данные
 * в трекере хуже отсутствующих, и проверка нужна, чтобы это не вернулось.
 *
 * Что проверяем:
 *   1. считаются реальные завершённые тренировки, а не заглушка;
 *   2. на тренировку берётся ОДИН лучший подход, и лучший — по расчётному 1ПМ
 *      (62.5×10 прогрессивнее, чем 70×5, хотя вес меньше);
 *   3. незавершённая тренировка в историю не попадает.
 *
 *   DATABASE_URL=postgresql://... pnpm --filter @fit/db exec prisma migrate deploy
 *   DATABASE_URL=postgresql://... pnpm check:live-history
 *
 * ⚠️ Скрипт создаёт и удаляет свои записи — не запускайте на боевой базе.
 */
import { prisma } from '@fit/db';
import { issueToken } from '../src/auth.js';

process.env.NODE_ENV ||= 'development';
const PORT = 8802;
process.env.PORT = String(PORT);
await import('../src/server.js');
await new Promise((r) => setTimeout(r, 1500));
const base = `http://127.0.0.1:${PORT}`;

const tenant = await prisma.tenant.create({ data: { name: 'Проверка истории' } });
const coachUser = await prisma.user.create({ data: { displayName: 'Тренер И' } });
await prisma.tenantMembership.create({ data: { tenantId: tenant.id, userId: coachUser.id, role: 'owner', status: 'active' } });
const coach = await prisma.coachProfile.create({ data: { tenantId: tenant.id, userId: coachUser.id } });
const client = await prisma.client.create({ data: { tenantId: tenant.id, coachId: coach.id, fullName: 'Тестовый Клиент' } });

const exercise = await prisma.exercise.findFirst();
if (!exercise) { console.log('в базе нет упражнений — сначала pnpm db:seed'); process.exit(1); }

// три завершённые тренировки: 60×8, 65×8 и одна с двумя подходами (70×5 и 62.5×10)
const sessions: Array<{ days: number; sets: Array<[number, number]> }> = [
  { days: 21, sets: [[60, 8]] },
  { days: 14, sets: [[65, 8]] },
  { days: 7, sets: [[70, 5], [62.5, 10]] },
];
for (const s of sessions) {
  const at = new Date(Date.now() - s.days * 86400000);
  const w = await prisma.workout.create({
    data: { tenantId: tenant.id, clientId: client.id, coachId: coach.id, status: 'completed', completedAt: at },
  });
  const we = await prisma.workoutExercise.create({
    data: { tenantId: tenant.id, workoutId: w.id, exerciseId: exercise.id, orderIndex: 0 },
  });
  let i = 1;
  for (const [weight, reps] of s.sets) {
    await prisma.workoutSet.create({
      data: { tenantId: tenant.id, workoutExerciseId: we.id, setIndex: i++, actualWeightKg: weight, actualReps: reps, completed: true },
    });
  }
}
// плюс незавершённая тренировка — она в историю попадать НЕ должна
const draft = await prisma.workout.create({ data: { tenantId: tenant.id, clientId: client.id, coachId: coach.id, status: 'in_progress' } });
const draftEx = await prisma.workoutExercise.create({ data: { tenantId: tenant.id, workoutId: draft.id, exerciseId: exercise.id, orderIndex: 0 } });
await prisma.workoutSet.create({ data: { tenantId: tenant.id, workoutExerciseId: draftEx.id, setIndex: 1, actualWeightKg: 999, actualReps: 1, completed: true } });

const token = await issueToken({ userId: coachUser.id, tenantId: tenant.id, role: 'owner' });
const res = await fetch(`${base}/exercises/${exercise.id}/history?clientId=${client.id}`, {
  headers: { authorization: `Bearer ${token}` },
});
const body = await res.json() as any;
console.log('ответ:', JSON.stringify(body.data ?? body, null, 1));

const d = body.data ?? body;
const fails: string[] = [];
if (d.timesPerformed !== 3) fails.push(`тренировок должно быть 3, пришло ${d.timesPerformed}`);
if (d.lastPerformances?.length !== 3) fails.push(`записей должно быть 3, пришло ${d.lastPerformances?.length}`);
// свежая первой, и в ней лучший подход по 1ПМ: 62.5×10 (≈83) выше, чем 70×5 (≈81.7)
const first = d.lastPerformances?.[0];
if (!(first?.weight === 62.5 && first?.reps === 10)) fails.push(`свежая запись должна быть 62.5×10, пришло ${first?.weight}×${first?.reps}`);
if (d.lastPerformances?.some((p: any) => p.weight === 999)) fails.push('незавершённая тренировка попала в историю');

await prisma.tenant.delete({ where: { id: tenant.id } });
if (fails.length) { console.log('ПРОВАЛ:\n  ' + fails.join('\n  ')); process.exit(1); }
console.log('OK: история считается по реальным тренировкам, незавершённые не учтены');
process.exit(0);
