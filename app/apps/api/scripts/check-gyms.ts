/**
 * Залы и комментарии в тренировке — на живой базе.
 *
 * Владелец 06.10.2026: «пришёл в новый зал — тут совсем другие веса, хоть упражнение
 * одинаковое; пришлось писать веса, что на тренажёрах, и это искажает статистику». И: «чтобы
 * можно было комментарии написать». Проверяем: первый зал заводит «Основной» и забирает
 * прежние тренировки; в новом зале у тренажёра нет чужого веса (подобрать) и подсказка «в
 * основном 100 × 10», у штанги — общий; рекорд и прогресс на тренажёре не смешивают залы;
 * комментарии к тренировке и упражнению сохраняются; чужие залы недоступны.
 *
 *   DATABASE_URL=postgresql://... pnpm --filter @fit/api exec tsx scripts/check-gyms.ts
 *
 * ⚠️ Скрипт создаёт и удаляет свои записи — не запускайте на боевой базе.
 */
import { prisma } from '@fit/db';
import { issueToken } from '../src/auth.js';

process.env.NODE_ENV = 'development';
const PORT = 8794;
process.env.PORT = String(PORT);
process.env.TELEGRAM_BOT_TOKEN = 'local-fake-token';
delete process.env.MEDIA_CHAT_ID;
delete process.env.ANTHROPIC_API_KEY;
// наружу ничего: Telegram перехватываем
const realFetch = globalThis.fetch;
globalThis.fetch = (async (url: Parameters<typeof realFetch>[0], init?: RequestInit) => (String(url).startsWith('https://api.telegram.org/')
  ? new Response(JSON.stringify({ ok: true, result: { message_id: 1 } }), { headers: { 'content-type': 'application/json' } })
  : realFetch(url, init))) as typeof fetch;

await import('../src/server.js');
await new Promise((r) => setTimeout(r, 1500));
const base = `http://127.0.0.1:${PORT}`;

const LEG = 'ex_leg_press';
const BENCH = 'ex_bench_press';
if (!(await prisma.exercise.count({ where: { id: { in: [LEG, BENCH] } } }))) throw new Error('нет жима ногами и жима лёжа — сначала pnpm db:seed');

const tenant = await prisma.tenant.create({ data: { name: 'Проверка залов' } });
const coachUser = await prisma.user.create({ data: { displayName: 'Тренер' } });
await prisma.tenantMembership.create({ data: { tenantId: tenant.id, userId: coachUser.id, role: 'owner', status: 'active' } });
const coach = await prisma.coachProfile.create({ data: { tenantId: tenant.id, userId: coachUser.id } });
const mk = async (name: string) => {
  const user = await prisma.user.create({ data: { displayName: name } });
  await prisma.tenantMembership.create({ data: { tenantId: tenant.id, userId: user.id, role: 'client', status: 'active' } });
  const client = await prisma.client.create({ data: { tenantId: tenant.id, coachId: coach.id, userId: user.id, fullName: name } });
  return { user, client, token: await issueToken({ userId: user.id, tenantId: tenant.id, role: 'client' }) };
};
const anna = await mk('Анна');
const petr = await mk('Пётр');

// прошлая тренировка в «старом» зале: жим ногами 100 × 10, жим лёжа 50 × 8
const past = await prisma.workout.create({
  data: {
    tenantId: tenant.id, clientId: anna.client.id, coachId: coach.id, title: 'Ноги и грудь', status: 'completed',
    startedAt: new Date(Date.now() - 3 * 86_400_000 - 3_600_000), completedAt: new Date(Date.now() - 3 * 86_400_000),
    exercises: {
      create: [
        { tenantId: tenant.id, exerciseId: LEG, orderIndex: 1, sets: { create: [{ tenantId: tenant.id, setIndex: 1, actualWeightKg: 100, actualReps: 10, plannedWeightKg: 100, plannedReps: 10, completed: true }] } },
        { tenantId: tenant.id, exerciseId: BENCH, orderIndex: 2, sets: { create: [{ tenantId: tenant.id, setIndex: 1, actualWeightKg: 50, actualReps: 8, plannedWeightKg: 50, plannedReps: 8, completed: true }] } },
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
const call = async <T>(token: string, method: string, path: string, body?: unknown) => {
  const r = await fetch(base + path, { method, headers: { authorization: `Bearer ${token}`, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, json: (await r.json().catch(() => ({}))) as { data: T; error?: { code: string } } };
};
type Gyms = { gyms: Array<{ id: string; name: string; home: boolean; current: boolean; workouts: number }>; homeGymId: string | null; currentGymId: string | null };
type Ex = { id: string; exerciseId: string; prev: { weight: number; reps: number } | null; gym: { newHere: boolean; home: { weight: number; reps: number } | null } | null; note?: string | null; sets: Array<{ id: string; setIndex: number; weight: number; reps: number; done: boolean }> };
type W = { id: string; gymId: string | null; note?: string | null; exercises: Ex[] };

console.log('первый зал:');
const none = await call<Gyms>(anna.token, 'GET', `/clients/${anna.client.id}/gyms`);
expect('пока залов нет', none.json.data.gyms.length, 0);
const added = (await call<Gyms>(anna.token, 'POST', `/clients/${anna.client.id}/gyms`, { name: 'Зал у работы' })).json.data;
expect('завёлся «Основной зал» и новый', added.gyms.map((g) => [g.name, g.home, g.current]), [['Основной зал', true, false], ['Зал у работы', false, true]]);
expect('  прежняя тренировка — в основном', (await prisma.workout.findUnique({ where: { id: past.id } }))?.gymId, added.homeGymId);
const newGym = added.gyms.find((g) => !g.home)!.id;

console.log('тренировка в новом зале:');
const started = (await call<W>(anna.token, 'POST', `/clients/${anna.client.id}/workouts`, { repeatWorkoutId: past.id })).json.data;
expect('встала в новый зал', started.gymId, newGym);
const leg = started.exercises.find((e) => e.exerciseId === LEG)!;
const bench = started.exercises.find((e) => e.exerciseId === BENCH)!;
expect('жим ногами: чужой вес не ставим — подобрать', leg.sets[0]?.weight, 0);
expect('  «новый тренажёр», в основном 100 × 10', leg.gym, { newHere: true, home: { weight: 100, reps: 10 } });
expect('  «в прошлый раз» здесь — нет', leg.prev, null);
expect('жим лёжа (штанга) — общий: 50 и «в прошлый раз» 50 × 8', [bench.sets[0]?.weight, bench.prev, bench.gym], [50, { weight: 50, reps: 8 }, null]);

console.log('комментарии:');
const saved = await call<W>(anna.token, 'PATCH', `/workouts/${started.id}`, {
  note: 'Новый зал, тренажёры другие',
  exercises: started.exercises.map((e) => ({
    id: e.id, exerciseId: e.exerciseId, orderIndex: e.exerciseId === LEG ? 1 : 2, note: e.exerciseId === LEG ? 'сиденье на 4' : undefined,
    sets: e.sets.map((s) => ({ id: s.id, setIndex: s.setIndex, weight: e.exerciseId === LEG ? 60 : 52.5, reps: 10, done: true })),
  })),
});
expect('сохранено', saved.status, 200);
await call(anna.token, 'POST', `/workouts/${started.id}/complete`);
const done = (await call<W>(anna.token, 'GET', `/workouts/${started.id}`)).json.data;
expect('комментарий к тренировке', done.note, 'Новый зал, тренажёры другие');
expect('комментарий к упражнению', done.exercises.find((e) => e.exerciseId === LEG)?.note, 'сиденье на 4');
const later = await call<W>(anna.token, 'PATCH', `/workouts/${started.id}/notes`, { note: 'Новый зал — тренажёры легче' });
expect('поправить после тренировки', later.json.data?.note, 'Новый зал — тренажёры легче');
const coachToken = await issueToken({ userId: coachUser.id, tenantId: tenant.id, role: 'owner' });
const feed = (await call<Array<{ id: string; clientNote: string | null; clientNotes: number }>>(coachToken, 'GET', '/coach/feed')).json.data;
const row = feed.find((f) => f.id === started.id);
expect('тренер видит в ленте: комментарий и сколько к упражнениям', [row?.clientNote, row?.clientNotes], ['Новый зал — тренажёры легче', 1]);

console.log('статистика не смешивает залы:');
type Prog = Array<{ exerciseId?: string; name: string; best?: number; sessions?: unknown[] }>;
const prog = (await call<Prog | { exercises: Prog }>(anna.token, 'GET', `/clients/${anna.client.id}/exercise-progress`)).json.data;
const list = (Array.isArray(prog) ? prog : prog.exercises) as Array<Record<string, unknown>>;
const legProg = list.find((x) => x.exerciseId === LEG || x.name === 'Жим ногами');
const sessions = (legProg?.sessions ?? legProg?.points ?? legProg?.history) as unknown[] | undefined;
expect('жим ногами: в прогрессе только основной зал', sessions?.length ?? (legProg ? 'есть' : 'нет'), 1);
const again = (await call<W>(anna.token, 'POST', `/clients/${anna.client.id}/workouts`, { repeatWorkoutId: past.id })).json.data;
expect('в новом зале снова: «в прошлый раз» уже этого зала — 60 × 10', again.exercises.find((e) => e.exerciseId === LEG)?.prev, { weight: 60, reps: 10 });
expect('  и вес на старт — 60', again.exercises.find((e) => e.exerciseId === LEG)?.sets[0]?.weight, 60);
const moved = await call<{ home: boolean; exercises: Array<{ exerciseId: string; prev: unknown; gym: unknown }> }>(anna.token, 'PATCH', `/workouts/${again.id}/gym`, { gymId: added.homeGymId });
expect('сменил на основной: подсказки основного зала', [moved.json.data.home, moved.json.data.exercises.find((e) => e.exerciseId === LEG)?.gym], [true, null]);

console.log('чужие залы и удаление:');
expect('Пётр не видит залы Анны', (await call(petr.token, 'GET', `/clients/${anna.client.id}/gyms`)).status, 403);
expect('основной не удалить', (await call(anna.token, 'DELETE', `/clients/${anna.client.id}/gyms/${added.homeGymId}`)).json.error?.code, 'HOME_GYM');
const afterDel = (await call<Gyms>(anna.token, 'DELETE', `/clients/${anna.client.id}/gyms/${newGym}`)).json.data;
expect('удалил новый: остался основной, он же текущий', afterDel.gyms.map((g) => [g.name, g.current]), [['Основной зал', true]]);
expect('  тренировки нового — в основном', await prisma.workout.count({ where: { clientId: anna.client.id, gymId: newGym } }), 0);

await prisma.tenant.delete({ where: { id: tenant.id } });
await prisma.user.deleteMany({ where: { id: { in: [coachUser.id, anna.user.id, petr.user.id] } } });
await prisma.$disconnect();
console.log(failed === 0 ? '\nЗалы и комментарии работают.' : `\nНе сошлось: ${failed}`);
process.exit(failed === 0 ? 0 : 1);
