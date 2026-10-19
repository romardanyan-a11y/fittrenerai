/**
 * Проверка ИИ-генератора v2 на живой базе: программа на любой срок от силовых.
 *
 * Главное, ради чего он переписан: тренер пишет «клиент жмёт 200 кг», а жим
 * в программе выходил 60 кг из общей таблицы. Здесь проверяем, что цифра из
 * пожеланий доходит до килограммов, что срок любой (12 недель — это 12 недель
 * с разгрузками), что черновик не затирает программу клиента без «Сохранить»,
 * что силовые берутся из истории и запоминаются на клиенте.
 *
 * Без ключа модели работает детерминированный шаблон — его и проверяем: веса
 * в обоих путях считает один и тот же код.
 *
 *   DATABASE_URL=postgresql://... pnpm --filter @fit/db exec prisma migrate deploy
 *   DATABASE_URL=postgresql://... pnpm check:program
 *
 * ⚠️ Скрипт создаёт и удаляет свои записи — не запускайте на боевой базе.
 */
import { prisma } from '@fit/db';

delete process.env.ANTHROPIC_API_KEY;
process.env.NODE_ENV ||= 'development';
// оплата «подключена» (те же проверочные значения, что в check-billing): без неё действует
// льгота «пока платить некуда — всё открыто», и лимиты тарифа «Старт» не проверить
process.env.YOOKASSA_SHOP_ID = 'check-shop';
process.env.YOOKASSA_SECRET_KEY = 'check-secret';
const PORT = 8797;
process.env.PORT = String(PORT);

const { issueToken } = await import('../src/auth.js');
await import('../src/server.js');
await new Promise((r) => setTimeout(r, 1500));
const base = `http://127.0.0.1:${PORT}`;

let failed = 0;
const expect = (label: string, actual: unknown, want: unknown) => {
  const okk = JSON.stringify(actual) === JSON.stringify(want);
  if (!okk) failed += 1;
  console.log(`  ${okk ? '✓' : '✗'} ${label}: ${JSON.stringify(actual)}${okk ? '' : ` (ожидали ${JSON.stringify(want)})`}`);
};
const call = async (method: string, path: string, token?: string, body?: unknown) => {
  const res = await fetch(base + path, {
    method,
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  try { return { status: res.status, json: JSON.parse(text) as { data: any; error: any } }; } catch { return { status: res.status, json: null }; }
};

/* ---------- данные ---------- */
const tenant = await prisma.tenant.create({ data: { name: 'Проверка генератора' } });
const coachUser = await prisma.user.create({ data: { displayName: 'Тренер' } });
// генерация — функция тарифа Pro; на бесплатном «Старте» лимит 0
await prisma.subscription.create({ data: { tenantId: tenant.id, planCode: 'pro', status: 'active', currentPeriodEnd: new Date(Date.now() + 30 * 86_400_000) } });
await prisma.tenantMembership.create({ data: { tenantId: tenant.id, userId: coachUser.id, role: 'owner', status: 'active' } });
const coach = await prisma.coachProfile.create({ data: { tenantId: tenant.id, userId: coachUser.id } });
const clientUser = await prisma.user.create({ data: { displayName: 'Клиент' } });
await prisma.tenantMembership.create({ data: { tenantId: tenant.id, userId: clientUser.id, role: 'client', status: 'active' } });
const strong = await prisma.client.create({
  data: { tenantId: tenant.id, coachId: coach.id, userId: clientUser.id, fullName: 'Сильный', sex: 'male', currentWeightKg: 110, experienceLevel: 'advanced', environment: 'gym' },
});
const home = await prisma.client.create({
  data: { tenantId: tenant.id, coachId: coach.id, fullName: 'Домашняя', sex: 'female', currentWeightKg: 58, experienceLevel: 'beginner', environment: 'home' },
});
const coachToken = await issueToken({ userId: coachUser.id, tenantId: tenant.id, role: 'owner' });
const clientToken = await issueToken({ userId: clientUser.id, tenantId: tenant.id, role: 'client' });

/* ---------- силовые ---------- */
console.log('силовые без истории — оценка по анкете:');
const s0 = await call('GET', `/clients/${strong.id}/strength`, coachToken);
expect('жим — оценка', s0.json?.data?.baselines?.bench?.source, 'estimate');
expect('оценка правдоподобна для 110 кг продвинутого (100–200)', s0.json?.data?.baselines?.bench?.kg > 100 && s0.json?.data?.baselines?.bench?.kg < 200, true);
expect('клиенту силовые не отдаются', (await call('GET', `/clients/${strong.id}/strength`, clientToken)).json?.error?.code, 'FORBIDDEN');

console.log('история тренировок — жим 150×5 даёт 1ПМ 175:');
const w = await prisma.workout.create({
  data: {
    tenantId: tenant.id, clientId: strong.id, coachId: coach.id, title: 'Грудь', status: 'completed',
    startedAt: new Date(Date.now() - 86_400_000), completedAt: new Date(Date.now() - 86_000_000),
  },
});
const we = await prisma.workoutExercise.create({ data: { tenantId: tenant.id, workoutId: w.id, exerciseId: 'ex_bench_press', orderIndex: 1 } });
await prisma.workoutSet.create({ data: { tenantId: tenant.id, workoutExerciseId: we.id, setIndex: 1, actualWeightKg: 150, actualReps: 5, completed: true } });
// гантели на руку в 1ПМ жима не пересчитываются — слишком грубо
const we2 = await prisma.workoutExercise.create({ data: { tenantId: tenant.id, workoutId: w.id, exerciseId: 'ex_db_bench', orderIndex: 2 } });
await prisma.workoutSet.create({ data: { tenantId: tenant.id, workoutExerciseId: we2.id, setIndex: 1, actualWeightKg: 60, actualReps: 8, completed: true } });
// подъём на носки 200×10 — не присед: 1ПМ приседа из него не выводится
const we3 = await prisma.workoutExercise.create({ data: { tenantId: tenant.id, workoutId: w.id, exerciseId: 'ex_calf_raise', orderIndex: 3 } });
await prisma.workoutSet.create({ data: { tenantId: tenant.id, workoutExerciseId: we3.id, setIndex: 1, actualWeightKg: 200, actualReps: 10, completed: true } });
const s1 = await call('GET', `/clients/${strong.id}/strength`, coachToken);
expect('жим по истории', s1.json?.data?.baselines?.bench, { kg: 175, source: 'history' });
expect('подсказка «лучшее по истории»', s1.json?.data?.history?.bench, 175);
expect('присед выведен из жима, а не из подъёма на носки', s1.json?.data?.baselines?.squat?.source, 'derived');
expect('присед не раздут носками (< 260)', s1.json?.data?.baselines?.squat?.kg < 260, true);

/* ---------- программа ---------- */
console.log('«клиент жмёт 200 кг» + 12 недель:');
const r = await call('POST', `/clients/${strong.id}/program/ai`, coachToken, {
  weeks: 12, daysPerWeek: 4, minutesPerSession: 75, style: 'strength', note: 'Клиент жмёт 200кг, хочет пауэрлифтинг',
});
const draft = r.json?.data;
expect('ответ без ошибки', r.json?.error ?? null, null);
expect('12 недель', draft?.weeks?.length, 12);
expect('4 дня в неделе', draft?.weeks?.[0]?.days?.length, 4);
expect('фазы: разгрузка на 4-й, 8-й и 12-й', draft?.weeks?.map((x: any) => x.phase).filter((p: string) => p === 'deload').length, 3);
expect('силовые в черновике: жим 200 из описания', draft?.meta?.baselines?.bench, { kg: 200, source: 'note' });
const benchW = (wk: number) => draft?.weeks?.[wk]?.days?.flatMap((d: any) => d.exercises).find((e: any) => e.exerciseId === 'ex_bench_press');
expect('жим в 1-й неделе ≥ 150 кг (а не 60)', (benchW(0)?.weightKg ?? 0) >= 150, true);
expect('жим растёт к пику', (benchW(2)?.weightKg ?? 0) > (benchW(0)?.weightKg ?? 0), true);
expect('в разгрузку легче', (benchW(3)?.weightKg ?? 999) < (benchW(0)?.weightKg ?? 0), true);
expect('целевое RPE у основного движения', typeof benchW(0)?.targetRpe, 'number');
expect('у всех упражнений есть русское имя, а не id', draft?.weeks?.[0]?.days?.flatMap((d: any) => d.exercises).every((e: any) => e.name && e.name !== e.exerciseId), true);
expect('без ключа — шаблон по правилам', draft?.meta?.source, 'rules');
expect('черновик НЕ заменил программу клиента', (await call('GET', `/clients/${strong.id}/program`, coachToken)).json?.data, null);
const saved = await prisma.client.findUnique({ where: { id: strong.id }, select: { strengthBaselines: true, questionnaire: true } });
expect('жим 200 запомнен на клиенте', (saved?.strengthBaselines as any)?.bench?.kg, 200);
expect('параметры мастера запомнены', (saved?.questionnaire as any)?.weeks, 12);
// с 19.10.2026 клиент тренера составляет себе сам, пока тренер программу не назначил (владелец)
expect('клиент без программы составляет черновик себе сам', Boolean((await call('POST', `/clients/${strong.id}/program/ai`, clientToken, { weeks: 4, daysPerWeek: 3 })).json?.data?.weeks?.length), true);
expect('срок больше 16 недель — отказ', (await call('POST', `/clients/${strong.id}/program/ai`, coachToken, { weeks: 40, daysPerWeek: 3 })).json?.error?.code, 'BAD_REQUEST');

console.log('сохранение черновика:');
const put = await call('PUT', `/clients/${strong.id}/program`, coachToken, draft);
expect('сохранено', put.json?.data?.weeks?.length, 12);
const got = await call('GET', `/clients/${strong.id}/program`, coachToken);
expect('программа с параметрами генерации', got.json?.data?.meta?.weeks, 12);
const patched = await call('PATCH', `/clients/${strong.id}/program`, coachToken, { weeks: [...draft.weeks, ...draft.weeks.slice(0, 4)] });
if (!patched.json?.data) console.log(patched.status, JSON.stringify(patched.json).slice(0, 300));
expect('правка 16 недель проходит', patched.json?.data?.weeks?.length, 16);

console.log('ввод тренера старше текста, история не перебивает свежую цифру:');
const s2 = await call('PUT', `/clients/${strong.id}/strength`, coachToken, { bench: 190, squat: 250 });
expect('жим — вписал тренер', s2.json?.data?.baselines?.bench, { kg: 190, source: 'coach' });
expect('присед — вписал тренер', s2.json?.data?.baselines?.squat, { kg: 250, source: 'coach' });
const s3 = await call('PUT', `/clients/${strong.id}/strength`, coachToken, { squat: null });
expect('null — забыть цифру', s3.json?.data?.baselines?.squat?.source, 'derived');
const s4 = await call('PUT', `/clients/${strong.id}/strength`, coachToken, { bench: 150 });
expect('тренер может поставить ниже истории (травма) — его цифра главнее старых подходов', s4.json?.data?.baselines?.bench, { kg: 150, source: 'coach' });

console.log('дома без штанги:');
const h = await call('POST', `/clients/${home.id}/program/ai`, coachToken, { weeks: 1, daysPerWeek: 2, minutesPerSession: 45, style: 'hypertrophy' });
const homeIds: string[] = h.json?.data?.weeks?.[0]?.days?.flatMap((d: any) => d.exercises.map((e: any) => e.exerciseId)) ?? [];
const homeEx = await prisma.exercise.findMany({ where: { id: { in: homeIds } }, select: { equipment: true } });
expect('есть упражнения', homeIds.length > 0, true);
expect('ни штанги, ни тренажёров', homeEx.some((e) => e.equipment.some((q) => ['barbell', 'machine', 'cable', 'smith_machine'].includes(q))), false);
expect('одна неделя — рабочая, без разгрузки', h.json?.data?.weeks?.map((x: any) => x.phase), ['build']);
expect('дома есть упражнения с гантелями на скамье', homeIds.some((id) => ['ex_db_bench', 'ex_db_row', 'ex_db_shoulder_press', 'ex_db_fly'].includes(id)), true);

console.log('разовая тренировка тоже от силовых:');
expect('клиенту генератор недоступен', (await call('POST', '/ai/generate-workout', clientToken, { clientId: strong.id, mode: 'single' })).json?.error?.code, 'FORBIDDEN');
const one = await call('POST', '/ai/generate-workout', coachToken, { clientId: strong.id, mode: 'single', durationMinutes: 60, style: 'strength', intensity: 'medium', note: 'жмёт 210' });
expect('в пояснении — от чего посчитаны веса', String(one.json?.data?.coachNotes ?? '').includes('Жим лёжа 210'), true);
const oneBench = one.json?.data?.exercises?.find((e: any) => e.exerciseId === 'ex_bench_press');
if (oneBench) expect('жим в разовой ≥ 150', oneBench.sets[0].recommendedWeightKg >= 150, true);
const bodyweightWithKg = (one.json?.data?.exercises ?? []).filter((e: any) => ['ex_pushup', 'ex_pullup', 'ex_plank', 'ex_dips'].includes(e.exerciseId) && e.sets[0].recommendedWeightKg != null);
expect('у упражнений со своим весом нет выдуманных кг', bodyweightWithKg.length, 0);

console.log('старый мастер «на месяц» работает через новый генератор:');
const old = await call('POST', `/clients/${home.id}/program/generate`, coachToken, { daysPerWeek: 3, minutesPerSession: 60, equipment: ['Гантели'] });
expect('4 недели сразу сохранены', old.json?.data?.weeks?.length, 4);

/* ---------- живая программа ---------- */
console.log('живая программа: веса подтягиваются по факту тренировок:');
const { adaptProgramAfterWorkout } = await import('../src/programs.js');
const grow = await prisma.client.create({
  data: { tenantId: tenant.id, coachId: coach.id, fullName: 'Растущий', sex: 'male', currentWeightKg: 90, experienceLevel: 'intermediate', environment: 'gym' },
});
await call('PUT', `/clients/${grow.id}/strength`, coachToken, { bench: 100 });
const gd = (await call('POST', `/clients/${grow.id}/program/ai`, coachToken, { weeks: 8, daysPerWeek: 3, style: 'strength' })).json?.data;
const benchAt = (weeks: any[], wk: number) => weeks[wk - 1].days.flatMap((d: any) => d.exercises).find((e: any) => e.exerciseId === 'ex_bench_press');
expect('в программе есть жим', !!benchAt(gd.weeks, 1), true);
// тренер руками поставил свой вес в жиме на 3-й неделе — его не трогаем
const w3 = gd.weeks[2].days.find((d: any) => d.exercises.some((e: any) => e.exerciseId === 'ex_bench_press'));
w3.exercises.find((e: any) => e.exerciseId === 'ex_bench_press').weightKg = 77.5;
await call('PUT', `/clients/${grow.id}/program`, coachToken, gd);
const before = (await call('GET', `/clients/${grow.id}/program`, coachToken)).json?.data;
const mkSet = async (weight: number, reps: number, rpe: number | null) => {
  const w = await prisma.workout.create({ data: { tenantId: tenant.id, clientId: grow.id, coachId: coach.id, title: 'Жим', status: 'completed', startedAt: new Date(), completedAt: new Date() } });
  const we = await prisma.workoutExercise.create({ data: { tenantId: tenant.id, workoutId: w.id, exerciseId: 'ex_bench_press', orderIndex: 1 } });
  await prisma.workoutSet.create({ data: { tenantId: tenant.id, workoutExerciseId: we.id, setIndex: 1, actualWeightKg: weight, actualReps: reps, rpe, completed: true } });
};
await mkSet(110, 5, 10); // на пределе
expect('после подхода на пределе рост откладывается', (await adaptProgramAfterWorkout(tenant.id, grow.id)).length, 0);
await mkSet(100, 8, 8);  // уверенно: 1ПМ ≈ 126,5
const adj = await adaptProgramAfterWorkout(tenant.id, grow.id);
// 1ПМ — по лучшему подходу за период (110×5 на пределе → 128,5); «на пределе»
// откладывает рост только пока это последняя тренировка
expect('жим подтянулся: 100 → 128,5', adj.map((a) => [a.lift, a.fromKg, a.toKg]), [['bench', 100, 128.5]]);
const after = (await call('GET', `/clients/${grow.id}/program`, coachToken)).json?.data;
expect('текущая (1-я) неделя не тронута', benchAt(after.weeks, 1).weightKg, benchAt(before.weeks, 1).weightKg);
expect('2-я неделя тяжелее', benchAt(after.weeks, 2).weightKg > benchAt(before.weeks, 2).weightKg, true);
expect('ручная правка тренера на 3-й неделе сохранена', after.weeks[2].days.flatMap((d: any) => d.exercises).find((e: any) => e.exerciseId === 'ex_bench_press').weightKg, 77.5);
expect('журнал изменений в программе', after.meta?.adjustments?.[0]?.lift, 'bench');
expect('повторный пересчёт ничего не меняет', (await adaptProgramAfterWorkout(tenant.id, grow.id)).length, 0);
expect('текущая неделя помечена как отставшая', after.meta?.lagging?.week, 1);
// через неделю 1-я уже не текущая — догоняем её до новых 1ПМ (программа идёт по кругу)
const nextWeek = new Date(Date.now() + 7 * 86_400_000);
expect('догонка отставшей недели — без новых подстроек', (await adaptProgramAfterWorkout(tenant.id, grow.id, nextWeek)).length, 0);
const caught = (await call('GET', `/clients/${grow.id}/program`, coachToken)).json?.data;
expect('1-я неделя догнала новые 1ПМ', benchAt(caught.weeks, 1).weightKg > benchAt(before.weeks, 1).weightKg, true);
expect('отметка отставания снята', caught.meta?.lagging ?? null, null);
// тренер снизил цифру (травма) — веса вниз, и это видно как снижение
await call('PUT', `/clients/${grow.id}/strength`, coachToken, { bench: 90 });
const down = await adaptProgramAfterWorkout(tenant.id, grow.id, nextWeek);
expect('снижение от тренера: 128,5 → 90', down.map((a) => [a.lift, a.fromKg, a.toKg, a.reason]), [['bench', 128.5, 90, 'coach']]);

/* ---------- программа → расписание ---------- */
console.log('программа → расписание одной кнопкой:');
const { layoutProgram } = await import('../src/program-schedule.js');
const { localDate: ld, addDays: plus, dateWeekday: wd } = await import('../src/time.js');
const twoWeeks = [1, 2].map((week) => ({ week, label: `Неделя ${week}`, days: ['А', 'Б', 'В'].map((t) => ({ title: t, focus: [], exercises: [] })) })) as any[];
// ближайший понедельник строго в будущем
let monday = plus(ld(new Date()), 1);
while (wd(monday) !== 1) monday = plus(monday, 1);
const slots = layoutProgram(twoWeeks, { weekdays: [1, 3, 5], time: '19:00', startDate: monday }, { week: 1, day: 1 }, new Date());
expect('раскладка: 6 тренировок пн/ср/пт', slots.map((x) => wd(ld(x.at))), [1, 3, 5, 1, 3, 5]);
expect('дни программы по порядку', slots.map((x) => `${x.week}.${x.day}`), ['1.1', '1.2', '1.3', '2.1', '2.2', '2.3']);
expect('время по часам тренера', slots[0]!.at.toLocaleTimeString('ru-RU', { timeZone: 'Europe/Moscow', hour: '2-digit', minute: '2-digit' }), '19:00');
const cont = layoutProgram(twoWeeks, { weekdays: [1, 3, 5], time: '19:00', startDate: monday }, { week: 2, day: 2 }, new Date());
expect('продолжение с нед. 2, дня 2', cont.map((x) => `${x.week}.${x.day}`), ['2.2', '2.3']);

const sch = await prisma.client.create({
  data: { tenantId: tenant.id, coachId: coach.id, userId: clientUser.id, fullName: 'Расписанный', sex: 'female', currentWeightKg: 60, experienceLevel: 'beginner', environment: 'gym' },
});
const sd = (await call('POST', `/clients/${sch.id}/program/ai`, coachToken, { weeks: 2, daysPerWeek: 3, style: 'hypertrophy' })).json?.data;
await call('PUT', `/clients/${sch.id}/program`, coachToken, sd);
expect('дней должно быть столько же, сколько тренировок', (await call('PUT', `/clients/${sch.id}/program/schedule`, coachToken, { weekdays: [1, 3], time: '19:00', mode: 'coach', startDate: monday })).json?.error?.code, 'WEEKDAYS_MISMATCH');
expect('клиенту ставить нельзя', (await call('PUT', `/clients/${sch.id}/program/schedule`, clientToken, { weekdays: [1, 3, 5], time: '19:00', mode: 'coach', startDate: monday })).json?.error?.code, 'FORBIDDEN');
const put1 = (await call('PUT', `/clients/${sch.id}/program/schedule`, coachToken, { weekdays: [5, 1, 3], time: '19:00', mode: 'coach', startDate: monday })).json?.data;
expect('поставлено 6 тренировок', put1?.created, 6);
expect('дни — с понедельника', put1?.schedule?.weekdays, [1, 3, 5]);
// «оставить как было»: тот же день, время и режим — запись не пересоздаётся, «✅ Приду» остаётся
const confirmedRow = await prisma.workout.findFirst({ where: { clientId: sch.id, status: 'planned' }, orderBy: { scheduledAt: 'asc' } });
await prisma.workout.update({ where: { id: confirmedRow!.id }, data: { clientResponse: 'confirmed' } });
const same = (await call('PUT', `/clients/${sch.id}/program/schedule`, coachToken, { weekdays: [1, 3, 5], time: '19:00', mode: 'coach', startDate: monday })).json?.data;
expect('без изменений — ничего не удалено', same?.removed, 0);
expect('подтверждение клиента сохранилось', (await prisma.workout.findUnique({ where: { id: confirmedRow!.id } }))?.clientResponse, 'confirmed');
// одновременные перестановки не задваивают тренировки
await Promise.all([0, 1, 2].map((i) => call('PUT', `/clients/${sch.id}/program/schedule`, coachToken, { weekdays: [1, 3, 5], time: `1${7 + i}:00`, mode: 'coach', startDate: monday })));
expect('3 перестановки разом — всё равно 6 записей', await prisma.workout.count({ where: { clientId: sch.id, status: 'planned' } }), 6);
// часовой пояс тренера: 19:00 в Новосибирске — это 12:00 UTC
await call('PUT', `/clients/${sch.id}/program/schedule`, coachToken, { weekdays: [1, 3, 5], time: '19:00', mode: 'coach', startDate: monday, tz: 'Asia/Novosibirsk' });
const nsk = await prisma.workout.findFirst({ where: { clientId: sch.id, status: 'planned' }, orderBy: { scheduledAt: 'asc' } });
expect('время по поясу тренера', nsk?.scheduledAt?.toISOString().slice(11, 16), '12:00');
expect('несуществующая дата — ошибка', (await call('PUT', `/clients/${sch.id}/program/schedule`, coachToken, { weekdays: [1, 3, 5], time: '19:00', mode: 'coach', startDate: '2026-02-31' })).json?.error?.code, 'BAD_REQUEST');
expect('старт в далёком прошлом — ошибка, расписание не стирается', [(await call('PUT', `/clients/${sch.id}/program/schedule`, coachToken, { weekdays: [1, 3, 5], time: '19:00', mode: 'coach', startDate: '2000-01-01' })).json?.error?.code, await prisma.workout.count({ where: { clientId: sch.id, status: 'planned' } })], ['BAD_START_DATE', 6]);
await call('PUT', `/clients/${sch.id}/program/schedule`, coachToken, { weekdays: [1, 3, 5], time: '19:00', mode: 'coach', startDate: monday });
const pg = (await call('GET', `/clients/${sch.id}/program`, coachToken)).json?.data;
expect('в программе — расписание и ближайшие', [pg?.schedule?.time, pg?.upcoming?.length], ['19:00', 6]);
const firstTitle = `${sd.weeks[0].days[0].title} · нед. 1`;
const coachSched = (await call('GET', '/schedule', coachToken)).json?.data as any[];
expect('очные — в расписании тренера', coachSched.filter((x) => x.clientId === sch.id).length, 6);
expect('с названием дня программы', coachSched.find((x) => x.clientId === sch.id)?.title, firstTitle);
expect('в «назначено клиенту» не дублируются', ((await call('GET', `/clients/${sch.id}/assigned`, coachToken)).json?.data as any[]).length, 0);

// сам: в расписание тренера не попадают, но у клиента — есть
const put2 = (await call('PUT', `/clients/${sch.id}/program/schedule`, coachToken, { weekdays: [1, 3, 5], time: '08:00', mode: 'self', startDate: monday })).json?.data;
expect('переставили: 6 убрано, 6 создано', [put2?.removed, put2?.created], [6, 6]);
expect('самостоятельные — не в расписании тренера', ((await call('GET', '/schedule', coachToken)).json?.data as any[]).filter((x) => x.clientId === sch.id).length, 0);
const selfRows = await prisma.workout.findMany({ where: { clientId: sch.id, status: 'planned' }, orderBy: { scheduledAt: 'asc' } });
expect('mode=online, дни программы', [selfRows.length, selfRows[0]?.mode, selfRows[0]?.programWeek, selfRows[0]?.programDay], [6, 'online', 1, 1]);

// старт: упражнения подставляются из программы, двойной старт не задваивает
const firstId = selfRows[0]!.id;
const [st1, st2] = await Promise.all([call('POST', `/workouts/${firstId}/start`, clientToken), call('POST', `/workouts/${firstId}/start`, clientToken)]);
const dayEx = sd.weeks[0].days[0].exercises.length;
expect('старт: упражнения дня программы', st1.json?.data?.exercises?.length, dayEx);
expect('второй одновременный старт — те же упражнения', st2.json?.data?.exercises?.length, dayEx);
expect('в базе без дублей', await prisma.workoutExercise.count({ where: { workoutId: firstId } }), dayEx);
expect('вес из программы', st1.json?.data?.exercises?.[0]?.sets?.[0]?.weight, sd.weeks[0].days[0].exercises[0].weightKg ?? 0);
const other = await prisma.user.create({ data: { displayName: 'Чужой' } });
await prisma.tenantMembership.create({ data: { tenantId: tenant.id, userId: other.id, role: 'client', status: 'active' } });
const otherToken = await issueToken({ userId: other.id, tenantId: tenant.id, role: 'client' });
expect('чужой клиент не начнёт мою тренировку', (await call('POST', `/workouts/${selfRows[1]!.id}/start`, otherToken)).json?.error?.code, 'FORBIDDEN');

// переставить посреди программы — продолжаем с ближайшего несделанного дня
const put3 = (await call('PUT', `/clients/${sch.id}/program/schedule`, coachToken, { weekdays: [2, 4, 6], time: '18:00', mode: 'self', startDate: monday })).json?.data;
expect('продолжение: 5 оставшихся', put3?.created, 5);
const cont2 = await prisma.workout.findFirst({ where: { clientId: sch.id, status: 'planned' }, orderBy: { scheduledAt: 'asc' } });
expect('первая — нед. 1, день 2', [cont2?.programWeek, cont2?.programDay], [1, 2]);
// пропущенные дни не теряются: две записи «прошли» несделанными — перестановка снова ставит их
const missed = await prisma.workout.findMany({ where: { clientId: sch.id, status: 'planned' }, orderBy: { scheduledAt: 'asc' }, take: 2 });
for (const [i, m] of missed.entries()) await prisma.workout.update({ where: { id: m.id }, data: { scheduledAt: new Date(Date.now() - (3 - i) * 86_400_000) } });
const put4 = (await call('PUT', `/clients/${sch.id}/program/schedule`, coachToken, { weekdays: [2, 4, 6], time: '18:00', mode: 'self', startDate: monday })).json?.data;
expect('после пропусков — снова с нед. 1, дня 2 (5 дней)', put4?.created, 5);
expect('пропущенные помечены', await prisma.workout.count({ where: { clientId: sch.id, status: 'skipped' } }), 2);
const { scheduledProgramWeek } = await import('../src/program-schedule.js');
const progRow = await prisma.clientProgram.findFirstOrThrow({ where: { clientId: sch.id } });
expect('неделя 1 начата — текущая 1', (await scheduledProgramWeek(tenant.id, sch.id, progRow.createdAt)).current, 1);

// тренер переименовал день — будущие записи зовутся так же
const renamed = structuredClone(sd.weeks);
renamed[1].days[0].title = 'Ноги и попа';
await call('PATCH', `/clients/${sch.id}/program`, coachToken, { weeks: renamed });
expect('название подтянулось', (await prisma.workout.findFirst({ where: { clientId: sch.id, status: 'planned', programWeek: 2, programDay: 1 } }))?.title, 'Ноги и попа · нед. 2');

// новая программа с тем же числом тренировок — встаёт в те же дни с 1-й недели
await call('PUT', `/clients/${sch.id}/program`, coachToken, sd);
const carried = (await call('GET', `/clients/${sch.id}/program`, coachToken)).json?.data;
expect('расписание перенеслось на новую программу', [carried?.schedule?.time, carried?.upcoming?.[0]?.week, carried?.upcoming?.[0]?.day], ['18:00', 1, 1]);
expect('на стыке (ничего не начато) текущей недели нет', (await scheduledProgramWeek(tenant.id, sch.id, (await prisma.clientProgram.findFirstOrThrow({ where: { clientId: sch.id } })).createdAt)).current, null);
// старт через две недели — новая программа не должна начаться раньше
const later = plus(monday, 14);
await call('PUT', `/clients/${sch.id}/program/schedule`, coachToken, { weekdays: [1, 3, 5], time: '18:00', mode: 'self', startDate: later, restart: true });
await call('PUT', `/clients/${sch.id}/program`, coachToken, sd);
const carried2 = (await call('GET', `/clients/${sch.id}/program`, coachToken)).json?.data;
expect('перенос не раньше прежней даты старта', ld(new Date(carried2?.upcoming?.[0]?.scheduledAt)) >= later, true);

// снять
const off = (await call('DELETE', `/clients/${sch.id}/program/schedule`, coachToken)).json?.data;
expect('снято 6', off?.removed, 6);
expect('расписания нет', (await call('GET', `/clients/${sch.id}/program`, coachToken)).json?.data?.schedule, null);
await call('PUT', `/clients/${sch.id}/program/schedule`, coachToken, { weekdays: [1, 3, 5], time: '19:00', mode: 'coach', startDate: monday });
await call('DELETE', `/clients/${sch.id}/program`, coachToken);
expect('удалили программу — ушли и её тренировки', await prisma.workout.count({ where: { clientId: sch.id, status: 'planned' } }), 0);

/* ---------- ответы мастера: дни, отдых, отказ, темп, циклы ---------- */
console.log('мастер: дни недели, отдых, темп, блоки — меняют программу, анкета цела:');
{
  const pref = await prisma.client.create({
    data: {
      tenantId: tenant.id, coachId: coach.id, fullName: 'С настройками', sex: 'female', currentWeightKg: 64, experienceLevel: 'intermediate', environment: 'gym',
      questionnaire: { trainTime: 'evening', pace: 'calm', diet: ['Без лактозы'], trainFormat: 'online' },
    },
  });
  const base = (await call('POST', `/clients/${pref.id}/program/ai`, coachToken, { weeks: 12, daysPerWeek: 3 })).json?.data;
  const d = (await call('POST', `/clients/${pref.id}/program/ai`, coachToken, {
    weeks: 12, daysPerWeek: 3, weekdays: [1, 2, 3], rest: 'short', effort: 'easy', tempo: 'slow_eccentric', model: 'blocks',
  })).json?.data;
  expect('дни подряд (пн, вт, ср) — жим / тяга / ноги вместо «всё тело»', d?.meta?.split, 'ppl');
  expect('дни запомнены в программе', d?.meta?.prefs?.weekdays, [1, 2, 3]);
  const mainOf = (dr: any) => dr?.weeks?.[1]?.days?.flatMap((x: any) => x.exercises).find((e: any) => e.role === 'main');
  expect('темп медленной уступающей у базы', mainOf(d)?.tempo, '3-1-1-0');
  expect('отдых короче обычного', (mainOf(d)?.restSeconds ?? 999) < (mainOf(base)?.restSeconds ?? 0), true);
  expect('мезоциклы: накопление → интенсификация → реализация', [d?.weeks?.[0]?.emphasis, d?.weeks?.[5]?.emphasis, d?.weeks?.[11]?.emphasis], ['accumulation', 'intensification', 'realization']);
  expect('в пояснении — что поменяли ответы', /Темп 3-1-1-0/.test(d?.meta?.explanation ?? '') && /Мезоциклы/.test(d?.meta?.explanation ?? ''), true);
  const q = (await prisma.client.findUnique({ where: { id: pref.id } }))?.questionnaire as Record<string, unknown>;
  expect('генерация не стёрла анкету (время, темп питания, диета, формат)', [q.trainTime, q.pace, q.diet, q.trainFormat], ['evening', 'calm', ['Без лактозы'], 'online']);
  expect('и запомнила ответы мастера', [q.rest, q.tempo, q.model], ['short', 'slow_eccentric', 'blocks']);
  const saved = await call('PUT', `/clients/${pref.id}/program`, coachToken, d);
  expect('черновик с темпом и циклами сохраняется', saved.json?.error ?? null, null);
  const back = (await call('GET', `/clients/${pref.id}/program`, coachToken)).json?.data;
  expect('  и отдаётся с темпом', back?.weeks?.[0]?.days?.[0]?.exercises?.find((e: any) => e.role === 'main')?.tempo, '3-1-1-0');
  expect('карточка клиента: анкета с форматом на месте', ((await call('GET', `/clients/${pref.id}`, coachToken)).json?.data)?.anketa?.trainFormat, 'online');
  // тренировка по дню программы несёт запас и темп — для подсказок по ходу подхода
  const wk = (await call('POST', `/clients/${pref.id}/workouts`, coachToken, { programWeek: 1, programDay: 1 })).json?.data;
  const mainEx = wk?.exercises?.find((e: any) => e.tempo === '3-1-1-0');
  expect('тренировка из программы: темп и запас у упражнения', [Boolean(mainEx), typeof mainEx?.targetRpe], [true, 'number']);
  const again = (await call('GET', `/workouts/${wk?.id}`, coachToken)).json?.data;
  expect('  и после перезагрузки', again?.exercises?.some((e: any) => e.tempo === '3-1-1-0'), true);
}

/* ---------- замена упражнения ---------- */
console.log('замена упражнения в программе в один тап:');
const swp = await prisma.client.create({
  data: { tenantId: tenant.id, coachId: coach.id, fullName: 'Меняющий', sex: 'male', currentWeightKg: 85, experienceLevel: 'intermediate', environment: 'gym' },
});
await call('PUT', `/clients/${swp.id}/strength`, coachToken, { bench: 100, squat: 140, deadlift: 170 });
const swd = (await call('POST', `/clients/${swp.id}/program/ai`, coachToken, { weeks: 4, daysPerWeek: 3, style: 'strength' })).json?.data;
await call('PUT', `/clients/${swp.id}/program`, coachToken, swd);
const benchDayIdx = swd.weeks[0].days.findIndex((d: any) => d.exercises.some((e: any) => e.exerciseId === 'ex_bench_press'));
expect('в программе есть день с жимом', benchDayIdx >= 0, true);
const alts = (await call('GET', `/clients/${swp.id}/program/alternatives?exerciseId=ex_bench_press&week=1&day=${benchDayIdx + 1}`, coachToken)).json?.data;
expect('варианты есть', (alts?.list?.length ?? 0) >= 5, true);
expect('первым — то же движение (жим)', alts?.list?.[0]?.sameLift, true);
const dayIds = new Set(swd.weeks[0].days[benchDayIdx].exercises.map((e: any) => e.exerciseId));
expect('без того, что уже есть в дне', alts?.list?.some((a: any) => dayIds.has(a.exerciseId)), false);
expect('у всех — грудь среди главных мышц', alts?.list?.slice(0, 5).every((a: any) => a.primaryMuscles.includes('chest')), true);
expect('клиенту варианты не отдаём', (await call('GET', `/clients/${swp.id}/program/alternatives?exerciseId=ex_bench_press&week=1&day=1`, clientToken)).json?.error?.code, 'FORBIDDEN');
const pickAlt = alts.list.find((a: any) => a.weightKg) ?? alts.list[0];
const sw = (await call('POST', `/clients/${swp.id}/program/swap`, coachToken, { fromExerciseId: 'ex_bench_press', toExerciseId: pickAlt.exerciseId, day: benchDayIdx + 1, scope: 'day' })).json?.data;
expect('заменено во всех 4 неделях', sw?.replaced, 4);
const swEx = (wk: number) => sw.weeks[wk - 1].days[benchDayIdx].exercises.find((e: any) => e.exerciseId === pickAlt.exerciseId);
expect('имя и картинка нового', [swEx(1)?.name, swEx(1)?.mediaId ?? null], [pickAlt.name, pickAlt.mediaId]);
expect('вес 1-й недели — как в предложении', swEx(1)?.weightKg ?? null, pickAlt.weightKg);
const origEx = swd.weeks[0].days[benchDayIdx].exercises.find((e: any) => e.exerciseId === 'ex_bench_press');
expect('подходы/повторы/RPE сохранены', [swEx(1)?.sets, swEx(1)?.reps, swEx(1)?.targetRpe], [origEx.sets, origEx.reps, origEx.targetRpe]);
expect('жима в этом дне больше нет', sw.weeks.some((w: any) => w.days[benchDayIdx].exercises.some((e: any) => e.exerciseId === 'ex_bench_press')), false);
expect('то же на себя — ошибка', (await call('POST', `/clients/${swp.id}/program/swap`, coachToken, { fromExerciseId: 'ex_bench_press', toExerciseId: 'ex_bench_press', day: 1, scope: 'all' })).json?.error?.code, 'BAD_REQUEST');
expect('нечего заменять', (await call('POST', `/clients/${swp.id}/program/swap`, coachToken, { fromExerciseId: 'ex_bench_press', toExerciseId: pickAlt.exerciseId, day: benchDayIdx + 1, scope: 'day' })).json?.error?.code, 'NOTHING_TO_SWAP');
// повтор в дне: второй раз то же упражнение в день не ставим
const dayNow = sw.weeks[0].days[benchDayIdx].exercises.map((e: any) => e.exerciseId);
expect('замена на то, что уже есть в дне, — ошибка', (await call('POST', `/clients/${swp.id}/program/swap`, coachToken, { fromExerciseId: dayNow[0] === pickAlt.exerciseId ? dayNow[1] : dayNow[0], toExerciseId: pickAlt.exerciseId, day: benchDayIdx + 1, scope: 'day' })).json?.error?.code, 'ALREADY_IN_DAY');
// «только гантели» в запросе генератора — штанга и тренажёры в замену не предлагаются
await prisma.client.update({ where: { id: swp.id }, data: { questionnaire: { equipment: ['Гантели'] } } });
const dbAlts = (await call('GET', `/clients/${swp.id}/program/alternatives?exerciseId=${pickAlt.exerciseId}&week=1&day=${benchDayIdx + 1}`, coachToken)).json?.data;
expect('только гантели — без штанги и тренажёров', dbAlts?.list?.every((a: any) => a.equipment.every((q: string) => ['dumbbells', 'dumbbell', 'bench', 'bodyweight', 'body weight'].includes(q))), true);
await prisma.client.update({ where: { id: swp.id }, data: { questionnaire: {} } });
// шаблон без силовых — вес в пропорции базовых весов, прогрессия недель сохраняется
await call('POST', `/clients/${swp.id}/program`, coachToken, { templateKey: (await import('@fit/shared/data')).PROGRAM_TEMPLATES[0]!.key });
const tp = (await call('GET', `/clients/${swp.id}/program`, coachToken)).json?.data;
const tEx = tp.weeks[0].days[0].exercises.find((e: any) => e.weightKg);
if (tEx) {
  const tAlts = (await call('GET', `/clients/${swp.id}/program/alternatives?exerciseId=${tEx.exerciseId}&week=1&day=1`, coachToken)).json?.data;
  const tPick = tAlts.list.find((a: any) => a.weightKg) ?? tAlts.list[0];
  const tsw = (await call('POST', `/clients/${swp.id}/program/swap`, coachToken, { fromExerciseId: tEx.exerciseId, toExerciseId: tPick.exerciseId, day: 1, scope: 'all' })).json?.data;
  const w1 = tsw.weeks[0].days[0].exercises.find((e: any) => e.exerciseId === tPick.exerciseId)?.weightKg;
  const w3 = tsw.weeks[2].days[0].exercises.find((e: any) => e.exerciseId === tPick.exerciseId)?.weightKg;
  expect('шаблон: замена с весом и ростом к 3-й неделе', tPick.weightKg == null || (w1 > 0 && w3 >= w1), true);
}

/* ---------- «Старт»: ИИ-составления на месяц закончились ---------- */
// раньше мастер из пяти шагов заканчивался ошибкой «лимит» — теперь программа по правилам.
// С 07.10.2026 на «Старте» 5 ИИ-составлений в месяц (было 0): исчерпываем счётчик месяца.
console.log('тариф «Старт» (ИИ-составления на месяц закончились):');
await prisma.subscription.updateMany({ where: { tenantId: tenant.id }, data: { status: 'canceled' } });
const monthStart = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1));
await prisma.usageCounter.upsert({
  where: { tenantId_periodStart_metric: { tenantId: tenant.id, periodStart: monthStart, metric: 'ai_workout_gen_count' } },
  update: { value: 999 },
  create: { tenantId: tenant.id, periodStart: monthStart, periodEnd: new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() + 1, 1)), metric: 'ai_workout_gen_count', value: 999 },
});
const start = await call('POST', `/clients/${home.id}/program/ai`, coachToken, { weeks: 8, daysPerWeek: 3, minutesPerSession: 60, focus: ['Ягодицы'] });
expect('программа без ошибки, по правилам', [start.json?.error ?? null, start.json?.data?.meta?.source, start.json?.data?.weeks?.length], [null, 'rules', 8]);
expect('  первой фразой — почему без ИИ', String(start.json?.data?.meta?.explanation ?? '').startsWith('Составлено по правилам, без ИИ: ИИ-составления на этот месяц'), true);
const startOne = await call('POST', '/ai/generate-workout', coachToken, { clientId: home.id, mode: 'single', durationMinutes: 45 });
expect('  тренировка тоже собирается, с пометкой', [startOne.json?.error ?? null, String(startOne.json?.data?.coachNotes ?? '').startsWith('Собрано по правилам, без ИИ')], [null, true]);

/* ---------- беречь суставы: «Колени» из анкеты ---------- */
console.log('беречь колени — правилом, а не только словами для ИИ:');
await prisma.clientConstraint.create({ data: { tenantId: tenant.id, clientId: home.id, type: 'injury', description: 'Беречь: колени.', active: true } });
const kneeCall = () => call('POST', `/clients/${home.id}/program/ai`, coachToken, { weeks: 4, daysPerWeek: 3, minutesPerSession: 60, focus: ['Ноги'] });
let knee = await kneeCall();
// скрипт выше вызывает генератор много раз подряд — упираемся в лимит частоты; ждём окно и повторяем
if (/Too Many Requests/i.test(JSON.stringify(knee.json ?? {}))) { await new Promise((r) => setTimeout(r, 62_000)); knee = await kneeCall(); }
const kneeNames: string[] = (knee.json?.data?.weeks ?? []).flatMap((w: any) => w.days.flatMap((d: any) => d.exercises.map((e: any) => String(e.name))));
expect('программа есть, приседаний, выпадов и разгибаний ног в ней нет', [knee.json?.error ?? null, kneeNames.length > 0, kneeNames.filter((n) => /присед|выпад|разгибани\S* ног/i.test(n))], [null, true, []]);

/* ---------- уборка ---------- */
await prisma.clientProgram.deleteMany({ where: { tenantId: tenant.id } });
await prisma.tenant.delete({ where: { id: tenant.id } });
await prisma.session.deleteMany({ where: { userId: { in: [coachUser.id, clientUser.id] } } });
await prisma.session.deleteMany({ where: { userId: other.id } });
await prisma.user.deleteMany({ where: { id: { in: [coachUser.id, clientUser.id, other.id] } } });
await prisma.$disconnect();

console.log(failed === 0 ? '\nГенератор программ работает как задумано.' : `\nПровалено проверок: ${failed}`);
process.exit(failed === 0 ? 0 : 1);
