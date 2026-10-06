/**
 * Проверка: перенос тренировок из своих источников — заметок, дневника, Excel, выгрузок.
 *
 * Без ИИ (ключа нет — разбор правилами): так проверяется код, а не модель.
 *   - заметки → программа: дни, упражнения, названия сопоставлены с каталогом;
 *   - таблица из Excel (вставка с табами) — без ИИ;
 *   - программа «как в источнике» и «с прогрессией» — черновик сохраняется обычным PUT;
 *   - дневник с датами → история: завершённые тренировки, повторный перенос не задваивает;
 *   - права: чужой тренер — нет; клиент тренера программу не подменит, свой дневник — перенесёт.
 *
 *   DATABASE_URL=postgresql://... pnpm --filter @fit/api exec tsx scripts/check-import.ts
 *
 * ⚠️ Скрипт создаёт и удаляет свои записи — не запускайте на боевой базе.
 */
import { prisma } from '@fit/db';
import { issueToken } from '../src/auth.js';

process.env.NODE_ENV ||= 'development';
const PORT = 8806;
process.env.PORT = String(PORT);
process.env.TELEGRAM_BOT_TOKEN = 'local-fake-token';
delete process.env.MEDIA_CHAT_ID;
delete process.env.ANTHROPIC_API_KEY;
await import('../src/server.js');
await new Promise((r) => setTimeout(r, 1500));
const base = `http://127.0.0.1:${PORT}`;

let failed = 0;
const expect = (label: string, actual: unknown, want: unknown) => {
  const okk = JSON.stringify(actual) === JSON.stringify(want);
  if (!okk) failed += 1;
  console.log(`  ${okk ? '✓' : '✗'} ${label}: ${JSON.stringify(actual)}${okk ? '' : ` (ожидали ${JSON.stringify(want)})`}`);
};
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;
async function call(token: string, method: string, path: string, body?: unknown): Promise<{ data?: Json; error?: { code: string } }> {
  const res = await fetch(base + path, {
    method,
    headers: { authorization: `Bearer ${token}`, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  try { return (await res.json()) as { data?: Json; error?: { code: string } }; } catch { return { error: { code: `HTTP_${res.status}` } }; }
}

const tenant = await prisma.tenant.create({ data: { name: 'Проверка переноса' } });
const coachUser = await prisma.user.create({ data: { displayName: 'Тренер переноса' } });
await prisma.tenantMembership.create({ data: { tenantId: tenant.id, userId: coachUser.id, role: 'owner', status: 'active' } });
const coach = await prisma.coachProfile.create({ data: { tenantId: tenant.id, userId: coachUser.id } });
const clientUser = await prisma.user.create({ data: { displayName: 'Клиентка переноса' } });
await prisma.tenantMembership.create({ data: { tenantId: tenant.id, userId: clientUser.id, role: 'client', status: 'active' } });
const client = await prisma.client.create({
  data: { tenantId: tenant.id, coachId: coach.id, userId: clientUser.id, fullName: 'Клиентка', sex: 'female', currentWeightKg: 60, experienceLevel: 'beginner', environment: 'gym' },
});
const other = await prisma.tenant.create({ data: { name: 'Чужой тренер' } });
const otherUser = await prisma.user.create({ data: { displayName: 'Чужой' } });
await prisma.tenantMembership.create({ data: { tenantId: other.id, userId: otherUser.id, role: 'owner', status: 'active' } });
const coachTok = await issueToken({ userId: coachUser.id, tenantId: tenant.id, role: 'owner' });
const clientTok = await issueToken({ userId: clientUser.id, tenantId: tenant.id, role: 'client' });
const otherTok = await issueToken({ userId: otherUser.id, tenantId: other.id, role: 'owner' });

try {
  console.log('заметки → программа:');
  const notes = `Моя программа
День 1 — ноги
Присед 4х8 50 кг
Румынская тяга 3х10 40кг
Ягодичный мост 3х12 60 кг
День 2: верх
Жим гантелей лёжа 3x10 12 кг
Тяга верхнего блока 3х12 35
Планка 3х45 сек`;
  const p = await call(coachTok, 'POST', `/clients/${client.id}/import/parse`, { text: notes });
  expect('без ошибки, правилами (ключа ИИ нет)', [p.error ?? null, p.data?.via], [null, 'rules']);
  expect('программа, 2 дня, название из источника', [p.data?.parsed?.kind, p.data?.parsed?.days?.length, p.data?.parsed?.title], ['program', 2, 'Моя программа']);
  const m = p.data?.matches ?? {};
  expect('названия сопоставлены с каталогом', ['Присед', 'Румынская тяга', 'Ягодичный мост', 'Жим гантелей лёжа', 'Тяга верхнего блока', 'Планка'].map((n) => m[n]?.exerciseId), ['ex_squat', 'ex_rdl', 'ex_hip_thrust', 'ex_db_bench', 'ex_lat_pulldown', 'ex_plank']);

  console.log('зальные названия:');
  const slangText = `День 1
Присед со штангой 4х8 50
Хип-траст 3х12 60
Мертвая тяга 3х10 40
Сгибание ног лёжа 3х12 25
Сведение ног 3х15 30
Жим гантелей на наклонной 3х10 12`;
  const sm = (await call(coachTok, 'POST', `/clients/${client.id}/import/parse`, { text: slangText })).data?.matches ?? {};
  expect('присед, хип-траст, мёртвая, сгибание ног — ядро каталога', ['Присед со штангой', 'Хип-траст', 'Мертвая тяга', 'Сгибание ног лёжа'].map((n) => sm[n]?.exerciseId), ['ex_squat', 'ex_hip_thrust', 'ex_rdl', 'ex_leg_curl']);
  expect('  «сведение ног» — не кроссовер на грудь, «на наклонной» — не жим лёжа', [sm['Сведение ног']?.exerciseId !== 'ex_cable_fly', sm['Жим гантелей на наклонной']?.exerciseId !== 'ex_db_bench'], [true, true]);

  console.log('таблица из Excel — без ИИ:');
  const table = 'День\tУпражнение\tПодходы\tПовторы\tВес\nДень 1\tПрисед\t4\t8\t50\nДень 1\tЖим лёжа\t3\t8-10\t40\nДень 2\tСтановая тяга\t3\t5\t70';
  const t = await call(coachTok, 'POST', `/clients/${client.id}/import/parse`, { text: table });
  expect('таблица, 2 дня, диапазон повторов', [t.data?.via, t.data?.parsed?.days?.length, t.data?.parsed?.days?.[0]?.exercises?.[1]?.repsMax], ['table', 2, 10]);

  console.log('сборка программы:');
  const days = (p.data?.parsed?.days ?? []).map((d: Json) => ({
    title: d.title, week: d.week,
    exercises: d.exercises.map((e: Json) => ({ exerciseId: m[e.name].exerciseId, sets: e.sets, repsMin: e.repsMin, repsMax: e.repsMax, weightKg: e.weightKg, seconds: e.seconds, restSeconds: e.restSeconds, note: e.note })),
  }));
  const asIs = await call(coachTok, 'POST', `/clients/${client.id}/import/program`, { title: 'Моя программа', weeks: 4, mode: 'as_is', days });
  const sq = asIs.data?.weeks?.[3]?.days?.[0]?.exercises?.[0];
  expect('как в источнике: 4 недели, вес и подходы свои, без фаз', [asIs.error ?? null, asIs.data?.weeks?.length, sq?.weightKg, sq?.sets, asIs.data?.weeks?.[0]?.phase, asIs.data?.meta?.source], [null, 4, 50, 4, 'build', 'import']);
  expect('  планка — секунды', asIs.data?.weeks?.[0]?.days?.[1]?.exercises?.[2]?.reps, 45);
  const prog = await call(coachTok, 'POST', `/clients/${client.id}/import/program`, { title: null, weeks: 8, mode: 'progressive', days });
  const w = (prog.data?.weeks ?? []).map((x: Json) => x.days[0].exercises[0].weightKg);
  // у лёгких весов облегчение входа (−2–3 %) съедает шаг блина — поэтому «не тяжелее»
  expect('с прогрессией: 8 недель, вход не тяжелее источника, пик тяжелее, разгрузка есть', [prog.data?.weeks?.length, w[0] <= 50, Math.max(...w) > 50, (prog.data?.weeks ?? []).some((x: Json) => x.phase === 'deload')], [8, true, true, true]);
  const saved = await call(coachTok, 'PUT', `/clients/${client.id}/program`, prog.data);
  expect('  черновик сохраняется как программа', [saved.error ?? null, saved.data?.weeks?.length, saved.data?.meta?.source], [null, 8, 'import']);
  expect('  клиент тренера программу не подменит', (await call(clientTok, 'POST', `/clients/${client.id}/import/program`, { title: null, weeks: 4, mode: 'as_is', days })).error?.code, 'FORBIDDEN');
  expect('  чужой тренер — не найдено', (await call(otherTok, 'POST', `/clients/${client.id}/import/parse`, { text: notes })).error?.code, 'CLIENT_NOT_FOUND');
  expect('  неизвестное упражнение — ошибка', (await call(coachTok, 'POST', `/clients/${client.id}/import/program`, { title: null, weeks: 4, mode: 'as_is', days: [{ title: 'Д', week: null, exercises: [{ ...days[0].exercises[0], exerciseId: 'ex_нет_такого' }] }] })).error?.code, 'EXERCISE_NOT_FOUND');

  console.log('дневник → история:');
  const diary = `01.09.2026
Присед 60×10, 70×8, 80×6
Жим лёжа 3х8 40
03.09.2026 Спина
Тяга штанги в наклоне 4х8 40кг`;
  const h = await call(clientTok, 'POST', `/clients/${client.id}/import/parse`, { text: diary });
  expect('клиентка разбирает свой дневник: история, 2 тренировки', [h.error ?? null, h.data?.parsed?.kind, h.data?.parsed?.workouts?.length], [null, 'history', 2]);
  const hm = h.data?.matches ?? {};
  const workouts = (h.data?.parsed?.workouts ?? []).map((x: Json) => ({
    date: x.date, title: x.title,
    exercises: x.exercises.map((e: Json) => ({ exerciseId: hm[e.name].exerciseId, sets: e.sets })),
  }));
  const hs = await call(clientTok, 'POST', `/clients/${client.id}/import/history`, { workouts });
  expect('  добавлено в историю, с датами', [hs.error ?? null, hs.data?.created, hs.data?.from, hs.data?.to], [null, 2, '2026-09-01', '2026-09-03']);
  const again = await call(clientTok, 'POST', `/clients/${client.id}/import/history`, { workouts });
  expect('  повторный перенос не задваивает', [again.data?.created, again.data?.skipped], [0, 2]);
  const done = await prisma.workout.findMany({ where: { clientId: client.id, status: 'completed' }, include: { exercises: { include: { sets: true } } }, orderBy: { completedAt: 'asc' } });
  expect('  в базе — завершённые, подходы по отдельности', [done.length, done[0]?.exercises[0]?.sets.map((s) => [Number(s.actualWeightKg), s.actualReps])], [2, [[60, 10], [70, 8], [80, 6]]]);
  expect('  чужому тренеру — не найдено', (await call(otherTok, 'POST', `/clients/${client.id}/import/history`, { workouts })).error?.code, 'CLIENT_NOT_FOUND');

  // случай Романа (владелец 06.10.2026): программа в расписании, дневник перенесли позже —
  // первая неделя уже сделана, а «План» показывал неделю 1 и день A
  console.log('перенос с днями программы → «План» и расписание:');
  const wd = [1, 3]; // пн и ср — по дню на тренировку (в программе 2 дня в неделю)
  const today = new Date().toISOString().slice(0, 10);
  const sch = await call(coachTok, 'PUT', `/clients/${client.id}/program/schedule`, { weekdays: wd, time: '23:59', mode: 'coach', startDate: today, tz: 'Europe/Moscow' });
  const before = await call(clientTok, 'GET', `/clients/${client.id}/program`);
  expect('  в расписании, ближайшая — неделя 1, день 1', [sch.error ?? null, before.data?.upcoming?.[0]?.week, before.data?.upcoming?.[0]?.day], [null, 1, 1]);
  const linked = workouts.map((x: Json, i: number) => ({ ...x, programWeek: 1, programDay: i + 1 }));
  const rl = await call(clientTok, 'POST', `/clients/${client.id}/import/history`, { workouts: linked });
  expect('  повторный перенос с днями: дублей нет, дни проставлены', [rl.data?.created, rl.data?.relinked], [0, 2]);
  const after = await call(clientTok, 'GET', `/clients/${client.id}/program`);
  expect('  «План» засчитал их, хоть они старше программы', [...(after.data?.doneDays ?? [])].sort(), ['1:1', '1:2']);
  expect('  расписание продолжено с недели 2', [after.data?.upcoming?.[0]?.week, after.data?.upcoming?.[0]?.day], [2, 1]);
} finally {
  await prisma.workout.deleteMany({ where: { tenantId: tenant.id } }).catch(() => undefined);
  await prisma.clientProgram.deleteMany({ where: { tenantId: tenant.id } }).catch(() => undefined);
  await prisma.aiRequest.deleteMany({ where: { tenantId: { in: [tenant.id, other.id] } } }).catch(() => undefined);
  await prisma.tenant.delete({ where: { id: tenant.id } }).catch(() => undefined);
  await prisma.tenant.delete({ where: { id: other.id } }).catch(() => undefined);
  await prisma.session.deleteMany({ where: { userId: { in: [coachUser.id, clientUser.id, otherUser.id] } } }).catch(() => undefined);
  await prisma.user.deleteMany({ where: { id: { in: [coachUser.id, clientUser.id, otherUser.id] } } }).catch(() => undefined);
}

console.log(failed ? `\nПРОБЛЕМ: ${failed}` : '\nПеренос тренировок работает как задумано.');
process.exit(failed ? 1 : 0);
