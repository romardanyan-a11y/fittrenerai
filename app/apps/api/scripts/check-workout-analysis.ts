/**
 * Проверка разбора тренировки на живой базе.
 *
 * Зачем на живой: весь смысл разбора в контексте, которого нет у чата с ИИ —
 * история упражнения из прошлых тренировок, ограничения клиента, недельный
 * перекос по группам. Всё это читается из базы, и чистой функцией не проверяется.
 *
 * Что проверяем:
 *   1. тренд считается по расчётному 1ПМ относительно прошлой тренировки;
 *   2. заметки подходов и активные ограничения клиента попадают в «на что смотреть»;
 *   3. лёгкий RPE даёт совет прибавить вес;
 *   4. ответ помечен источником (ai или rules) — тренер должен знать, чьи слова читает.
 *
 *   DATABASE_URL=postgresql://... pnpm check:live-analysis
 *
 * ⚠️ Скрипт создаёт и удаляет свои записи — не запускайте на боевой базе.
 */
import { prisma } from '@fit/db';
import { issueToken } from '../src/auth.js';

process.env.NODE_ENV ||= 'development';
const PORT = 8804;
process.env.PORT = String(PORT);
await import('../src/server.js');
await new Promise((r) => setTimeout(r, 1500));
const base = `http://127.0.0.1:${PORT}`;

const tenant = await prisma.tenant.create({ data: { name: 'Проверка разбора' } });
const coachUser = await prisma.user.create({ data: { displayName: 'Тренер Р' } });
await prisma.tenantMembership.create({ data: { tenantId: tenant.id, userId: coachUser.id, role: 'owner', status: 'active' } });
const coach = await prisma.coachProfile.create({ data: { tenantId: tenant.id, userId: coachUser.id } });
const client = await prisma.client.create({ data: { tenantId: tenant.id, coachId: coach.id, fullName: 'Клиент Р', primaryGoal: 'набор массы' } });
await prisma.clientConstraint.create({ data: { tenantId: tenant.id, clientId: client.id, type: 'injury', description: 'Грыжа L4-L5 — без осевой нагрузки', active: true } });
const exercise = await prisma.exercise.findFirst();

// прошлая завершённая тренировка: 60×8 (1ПМ ≈76)
const past = await prisma.workout.create({ data: { tenantId: tenant.id, clientId: client.id, coachId: coach.id, status: 'completed', completedAt: new Date(Date.now() - 3 * 86400000) } });
const pastEx = await prisma.workoutExercise.create({ data: { tenantId: tenant.id, workoutId: past.id, exerciseId: exercise!.id, orderIndex: 1 } });
await prisma.workoutSet.create({ data: { tenantId: tenant.id, workoutExerciseId: pastEx.id, setIndex: 1, actualWeightKg: 60, actualReps: 8, completed: true } });

const token = await issueToken({ userId: coachUser.id, tenantId: tenant.id, role: 'owner' });
const H = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };

const res = await fetch(`${base}/clients/${client.id}/workout-analysis`, {
  method: 'POST', headers: H,
  body: JSON.stringify({
    title: 'Верх тела',
    exercises: [{
      exerciseId: exercise!.id, name: 'Жим лёжа',
      sets: [
        { weight: 65, reps: 10, rpe: 7, done: true, note: 'левое плечо щёлкает' },
        { weight: 65, reps: 8, rpe: null, done: false },
      ],
    }],
  }),
});
const body = await res.json() as any;
const a = body.data;
console.log(JSON.stringify(a, null, 1));

const fails: string[] = [];
if (body.error) fails.push('ошибка: ' + JSON.stringify(body.error));
if (a?.progress?.[0]?.trend !== 'up') fails.push(`тренд должен быть up (65×10≈86.7 против 60×8≈76), пришло ${a?.progress?.[0]?.trend}`);
if (!a?.watch?.some((w: string) => w.includes('левое плечо'))) fails.push('заметка подхода не попала в watch');
if (!a?.watch?.some((w: string) => w.includes('Грыжа'))) fails.push('ограничение клиента не попало в watch');
if (!a?.nextSession?.some((s: string) => s.includes('прибавить'))) fails.push('при RPE 7 нет совета прибавить');
if (a?.source !== 'rules' && a?.source !== 'ai') fails.push('нет пометки источника');

await prisma.tenant.delete({ where: { id: tenant.id } });
if (fails.length) { console.log('ПРОВАЛ:\n  ' + fails.join('\n  ')); process.exit(1); }
console.log(`OK: разбор считается на живой базе, источник «${a.source}»`);
process.exit(0);
