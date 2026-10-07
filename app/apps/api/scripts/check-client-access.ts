/**
 * Проверка изоляции клиентов: видит ли клиент чужие данные.
 *
 * Зачем отдельный скрипт: все ручки /clients/:id/* проверяли только тенант, а
 * клиент состоит в тенанте своего тренера. То есть, подставив id соседа по залу,
 * он прочитал бы его замеры, фото, заметки и прогресс. Тенант защищает от чужих
 * тренеров, но не от другого клиента того же тренера.
 *
 * Юнит-тестом это не покрыть — суть в хуке авторизации и живых запросах.
 * Поднимаем настоящий сервер на живой базе и стучимся настоящими токенами.
 *
 *   DATABASE_URL=postgresql://... pnpm --filter @fit/db exec prisma migrate deploy
 *   DATABASE_URL=postgresql://... pnpm --filter @fit/api exec tsx scripts/check-client-access.ts
 *
 * ⚠️ Скрипт создаёт и удаляет свои записи — не запускайте на боевой базе.
 */
import crypto from 'node:crypto';
import { prisma } from '@fit/db';
import { issueToken } from '../src/auth.js';

process.env.NODE_ENV ||= 'development';
const PORT = 8799;
process.env.PORT = String(PORT);
// Ручки медиа без токена бота отвечают «не настроено» ещё до проверки доступа —
// ставим заведомо ненастоящий токен. Настоящий Telegram, общий чат медиа и живой
// ИИ проверке не нужны: ни одно сообщение и ни один запрос к модели не должны уйти.
process.env.TELEGRAM_BOT_TOKEN = 'local-fake-token';
delete process.env.MEDIA_CHAT_ID;
delete process.env.ANTHROPIC_API_KEY;

// сервер поднимается импортом: он сам слушает порт на верхнем уровне модуля
await import('../src/server.js');
await new Promise((r) => setTimeout(r, 1500));

const base = `http://127.0.0.1:${PORT}`;

const tenant = await prisma.tenant.create({ data: { name: 'Проверка доступа' } });
const coachUser = await prisma.user.create({ data: { displayName: 'Тренер' } });
await prisma.tenantMembership.create({ data: { tenantId: tenant.id, userId: coachUser.id, role: 'owner', status: 'active' } });
const coach = await prisma.coachProfile.create({ data: { tenantId: tenant.id, userId: coachUser.id } });

const mkClient = async (name: string) => {
  const user = await prisma.user.create({ data: { displayName: name } });
  await prisma.tenantMembership.create({ data: { tenantId: tenant.id, userId: user.id, role: 'client', status: 'active' } });
  const client = await prisma.client.create({ data: { tenantId: tenant.id, coachId: coach.id, userId: user.id, fullName: name } });
  const token = await issueToken({ userId: user.id, tenantId: tenant.id, role: 'client' });
  return { user, client, token };
};

const anna = await mkClient('Анна');
const petr = await mkClient('Пётр');
const coachToken = await issueToken({ userId: coachUser.id, tenantId: tenant.id, role: 'owner' });

// чужие данные, к которым Анна не должна дотянуться
await prisma.bodyMeasurement.create({
  data: { tenantId: tenant.id, clientId: petr.client.id, measuredAt: new Date(), weightKg: 88 },
});

let failed = 0;
const expect = (label: string, actual: unknown, want: unknown) => {
  const okk = JSON.stringify(actual) === JSON.stringify(want);
  if (!okk) failed += 1;
  console.log(`  ${okk ? '✓' : '✗'} ${label}: ${JSON.stringify(actual)}${okk ? '' : ` (ожидали ${JSON.stringify(want)})`}`);
};
const status = async (path: string, token: string) =>
  (await fetch(base + path, { headers: { authorization: `Bearer ${token}` } })).status;

console.log('клиент и ЧУЖИЕ данные — должно быть 403:');
for (const p of ['measurements', 'progress', 'exercise-progress', 'lifts', 'notes', 'photos', 'readiness']) {
  expect(`/clients/<чужой>/${p}`, await status(`/clients/${petr.client.id}/${p}`, anna.token), 403);
}
expect('/clients (весь список тренера)', await status('/clients', anna.token), 403);
expect('карточка чужого клиента', await status(`/clients/${petr.client.id}`, anna.token), 403);

console.log('клиент и СВОИ данные — должно открываться:');
for (const p of ['measurements', 'progress', 'exercise-progress', 'lifts', 'notes', 'photos', 'readiness']) {
  expect(`/clients/<свой>/${p}`, await status(`/clients/${anna.client.id}/${p}`, anna.token), 200);
}

/* ---- Ручки НЕ под /clients: заслон их не видит, проверка в самих обработчиках ----
 *
 * Они сверяли только тенант. Отказ там приходит как error.code = FORBIDDEN при
 * HTTP 200 (так отвечают все проверки внутри обработчиков), поэтому здесь смотрим
 * на код ошибки, а не на статус. 'OK' — ответ без ошибки.
 */
const call = async (method: string, path: string, token: string, body?: unknown, form?: FormData) => {
  const res = await fetch(base + path, {
    method,
    headers: { authorization: `Bearer ${token}`, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
    body: form ?? (body !== undefined ? JSON.stringify(body) : undefined),
  });
  const j = (await res.json().catch(() => null)) as { data?: unknown; error?: { code?: string } | null } | null;
  return { code: j?.error?.code ?? (res.ok ? 'OK' : `HTTP_${res.status}`), data: j?.data };
};
const code = async (method: string, path: string, token: string, body?: unknown, form?: FormData) =>
  (await call(method, path, token, body, form)).code;

// упражнение для тренировок: из каталога, а на пустой базе — своё, потом удалим
const catalogExercise = await prisma.exercise.findFirst();
const exercise = catalogExercise ?? await prisma.exercise.create({
  data: { slug: `access-check-${Date.now()}`, nameRu: 'Проверочное', nameEn: 'Access check' },
});
const mkWorkout = async (tenantId: string, coachId: string, clientId: string, status: 'in_progress' | 'completed') => {
  const w = await prisma.workout.create({
    data: {
      tenantId, clientId, coachId, title: 'Проверка', status, startedAt: new Date(),
      ...(status === 'completed' ? { completedAt: new Date() } : {}),
    },
  });
  const we = await prisma.workoutExercise.create({ data: { tenantId, workoutId: w.id, exerciseId: exercise.id, orderIndex: 1 } });
  const set = await prisma.workoutSet.create({
    data: { tenantId, workoutExerciseId: we.id, setIndex: 1, actualWeightKg: 50, actualReps: 8, completed: true },
  });
  const media = await prisma.workoutSetMedia.create({
    data: {
      tenantId, workoutSetId: set.id, clientId, workoutId: w.id, workoutExerciseId: we.id,
      source: 'coach_upload', status: 'attached', telegramFileId: 'fake-file-id',
    },
  });
  return { w, set, media };
};

const petrLive = await mkWorkout(tenant.id, coach.id, petr.client.id, 'in_progress');
const petrDone = await mkWorkout(tenant.id, coach.id, petr.client.id, 'completed');
const annaLive = await mkWorkout(tenant.id, coach.id, anna.client.id, 'in_progress');
const annaDone = await mkWorkout(tenant.id, coach.id, anna.client.id, 'completed');
const petrMeasure = await prisma.bodyMeasurement.findFirstOrThrow({ where: { clientId: petr.client.id } });
const annaMeasure = await prisma.bodyMeasurement.create({ data: { tenantId: tenant.id, clientId: anna.client.id, measuredAt: new Date(), weightKg: 60 } });
const petrPhoto = await prisma.progressPhoto.create({ data: { tenantId: tenant.id, clientId: petr.client.id, telegramFileId: 'fake-photo' } });
const annaPhoto = await prisma.progressPhoto.create({ data: { tenantId: tenant.id, clientId: anna.client.id, telegramFileId: 'fake-photo' } });
const petrPkg = await prisma.clientPackage.create({ data: { tenantId: tenant.id, clientId: petr.client.id, totalSessions: 10, priceRub: 10000 } });
const coachTpl = await prisma.broadcastTemplate.create({ data: { tenantId: tenant.id, title: 'Оплата', text: 'Напоминаю об оплате' } });

console.log('клиент и ЧУЖИЕ записи вне /clients — должно быть FORBIDDEN:');
expect('GET /workouts/<чужая>', await code('GET', `/workouts/${petrLive.w.id}`, anna.token), 'FORBIDDEN');
expect('добавить упражнение в чужую', await code('POST', `/workouts/${petrLive.w.id}/exercises`, anna.token, { exerciseId: exercise.id }), 'FORBIDDEN');
expect('сохранить чужую пустой', await code('PATCH', `/workouts/${petrLive.w.id}`, anna.token, { exercises: [] }), 'FORBIDDEN');
expect('  упражнения чужой на месте', await prisma.workoutExercise.count({ where: { workoutId: petrLive.w.id } }), 1);
expect('завершить чужую', await code('POST', `/workouts/${petrLive.w.id}/complete`, anna.token), 'FORBIDDEN');
expect('отменить чужую', await code('POST', `/workouts/${petrLive.w.id}/cancel`, anna.token), 'FORBIDDEN');
expect('  чужая не отменена', (await prisma.workout.findUnique({ where: { id: petrLive.w.id } }))?.status, 'in_progress');
expect('замены для соседа', await status(`/clients/${petr.client.id}/workout-alternatives?exerciseId=${exercise.id}`, anna.token), 403);
expect('замены для себя', await code('GET', `/clients/${anna.client.id}/workout-alternatives?exerciseId=${exercise.id}`, anna.token), 'OK');
expect('  чужая не завершена', (await prisma.workout.findUnique({ where: { id: petrLive.w.id } }))?.status, 'in_progress');
expect('история упражнения соседа', await code('GET', `/exercises/${exercise.id}/history?clientId=${petr.client.id}`, anna.token), 'FORBIDDEN');
expect('повторить чужую тренировку у себя', await code('POST', `/clients/${anna.client.id}/workouts`, anna.token, { repeatWorkoutId: petrDone.w.id }), 'WORKOUT_NOT_FOUND');
expect('разбор текста в карточку соседа', await code('POST', '/ai/parse-workout-text', anna.token, { clientId: petr.client.id, text: 'присед 3х10 60' }), 'FORBIDDEN');
expect('расшифровка голоса на соседа', await code('POST', `/ai/transcribe?clientId=${petr.client.id}`, anna.token), 'FORBIDDEN');
expect('удалить чужой замер', await code('DELETE', `/measurements/${petrMeasure.id}`, anna.token), 'FORBIDDEN');
expect('  чужой замер на месте', await prisma.bodyMeasurement.count({ where: { id: petrMeasure.id } }), 1);
expect('править чужое фото', await code('PATCH', `/photos/${petrPhoto.id}`, anna.token, { note: 'x' }), 'FORBIDDEN');
expect('удалить чужое фото', await code('DELETE', `/photos/${petrPhoto.id}`, anna.token), 'FORBIDDEN');
expect('  чужое фото на месте', await prisma.progressPhoto.count({ where: { id: petrPhoto.id } }), 1);
expect('видео чужого подхода', await code('GET', `/workout-sets/${petrLive.set.id}/media`, anna.token), 'FORBIDDEN');
expect('залить видео в чужой подход', await code('POST', `/workout-sets/${petrLive.set.id}/media`, anna.token), 'FORBIDDEN');
expect('удалить видео чужого подхода', await code('DELETE', `/workout-set-media/${petrLive.media.id}`, anna.token), 'FORBIDDEN');
expect('  чужое видео на месте', await prisma.workoutSetMedia.count({ where: { id: petrLive.media.id } }), 1);

console.log('клиент и инструменты ТРЕНЕРА — должно быть FORBIDDEN:');
expect('заготовки рассылки: список', await code('GET', '/broadcast-templates', anna.token), 'FORBIDDEN');
expect('заготовки рассылки: добавить', await code('POST', '/broadcast-templates', anna.token, { title: 'x', text: 'x' }), 'FORBIDDEN');
expect('заготовки рассылки: удалить', await code('DELETE', `/broadcast-templates/${coachTpl.id}`, anna.token), 'FORBIDDEN');
expect('  заготовка тренера на месте', await prisma.broadcastTemplate.count({ where: { id: coachTpl.id } }), 1);
expect('отметить занятие в пакете', await code('POST', `/packages/${petrPkg.id}/mark`, anna.token, { dir: 1 }), 'FORBIDDEN');
expect('  пакет не тронут', (await prisma.clientPackage.findUnique({ where: { id: petrPkg.id } }))?.usedSessions, 0);
expect('шаблоны тренера', await code('GET', '/templates', anna.token), 'FORBIDDEN');
expect('итоги недели по клиентам', await code('GET', '/analytics/weekly', anna.token), 'FORBIDDEN');
expect('бизнес-аналитика', await code('GET', '/analytics/coach', anna.token), 'FORBIDDEN');
expect('тариф тренера', await code('GET', '/billing/subscription', anna.token), 'FORBIDDEN');
expect('оплата тарифа', await code('POST', '/billing/create-checkout', anna.token, { planCode: 'pro' }), 'FORBIDDEN');
expect('отмена подписки тренера', await code('POST', '/billing/cancel', anna.token), 'FORBIDDEN');
expect('подтверждение оплаты (dev)', await code('POST', '/billing/confirm-stub', anna.token, { paymentId: 'x', planCode: 'pro' }), 'FORBIDDEN');
expect('ссылка-приглашение тренера', await code('GET', '/telegram/invite', anna.token), 'FORBIDDEN');
// адресат — сосед по залу с Telegram (участник тенанта). Telegram у него только на время
// этой проверки: дальше тренер завершает его тренировку, и отчёт ушёл бы в сеть
const petrTg = `access-check-${Date.now()}`;
await prisma.user.update({ where: { id: petr.user.id }, data: { telegramUserId: petrTg } });
expect('сообщение от бота соседу по залу', await code('POST', '/telegram/send-notification', anna.token, { telegramUserId: petrTg, text: 'x' }), 'FORBIDDEN');
await prisma.user.update({ where: { id: petr.user.id }, data: { telegramUserId: null } });
expect('реферальная программа тренера', await code('GET', '/referral', anna.token), 'FORBIDDEN');

console.log('клиент и СВОИ записи вне /clients — должно работать:');
expect('список видео своего подхода', await code('GET', `/workout-sets/${annaLive.set.id}/media`, anna.token), 'OK');
// дальше проверки доступа ручка упирается в отсутствие Telegram у тестового пользователя — значит, пустила
expect('залить видео в свой подход', await code('POST', `/workout-sets/${annaLive.set.id}/media`, anna.token), 'NO_TELEGRAM');
expect('удалить видео своего подхода', await code('DELETE', `/workout-set-media/${annaLive.media.id}`, anna.token), 'OK');
expect('  своё видео удалено', await prisma.workoutSetMedia.count({ where: { id: annaLive.media.id } }), 0);
const own = await call('GET', `/workouts/${annaLive.w.id}`, anna.token);
expect('GET /workouts/<своя>', own.code, 'OK');
expect('добавить упражнение в свою', await code('POST', `/workouts/${annaLive.w.id}/exercises`, anna.token, { exerciseId: exercise.id }), 'OK');
const snap = own.data as { exercises: { id: string; exerciseId: string; orderIndex: number; sets: { id: string; setIndex: number; weight: number; reps: number; done: boolean }[] }[] };
expect('сохранить свою', await code('PATCH', `/workouts/${annaLive.w.id}`, anna.token, {
  exercises: snap.exercises.map((e) => ({ id: e.id, exerciseId: e.exerciseId, orderIndex: e.orderIndex, sets: e.sets.map((s) => ({ id: s.id, setIndex: s.setIndex, weight: s.weight, reps: s.reps, done: s.done })) })),
}), 'OK');
expect('завершить свою', await code('POST', `/workouts/${annaLive.w.id}/complete`, anna.token), 'OK');
expect('история своего упражнения', await code('GET', `/exercises/${exercise.id}/history?clientId=${anna.client.id}`, anna.token), 'OK');
expect('повторить свою тренировку', await code('POST', `/clients/${anna.client.id}/workouts`, anna.token, { repeatWorkoutId: annaDone.w.id }), 'OK');
const parsed = await code('POST', '/ai/parse-workout-text', anna.token, { clientId: anna.client.id, text: 'присед 3х10 60' });
expect('разбор текста в свою карточку пускает', parsed !== 'FORBIDDEN', true);
// форма без файла: проверку доступа прошли, до распознавания речи не дошли
const noFile = new FormData();
noFile.append('note', 'без файла');
expect('расшифровка голоса на себя пускает', await code('POST', `/ai/transcribe?clientId=${anna.client.id}`, anna.token, undefined, noFile), 'NO_FILE');
expect('удалить свой замер', await code('DELETE', `/measurements/${annaMeasure.id}`, anna.token), 'OK');
expect('править своё фото', await code('PATCH', `/photos/${annaPhoto.id}`, anna.token, { note: 'после' }), 'OK');
expect('удалить своё фото', await code('DELETE', `/photos/${annaPhoto.id}`, anna.token), 'OK');
expect('  своё фото удалено', await prisma.progressPhoto.count({ where: { id: annaPhoto.id } }), 0);

console.log('тренер — проверки ему не мешают:');
expect('чужая для клиента тренировка', await code('GET', `/workouts/${petrLive.w.id}`, coachToken), 'OK');
expect('история упражнения клиента', await code('GET', `/exercises/${exercise.id}/history?clientId=${petr.client.id}`, coachToken), 'OK');
expect('видео подхода клиента', await code('GET', `/workout-sets/${petrLive.set.id}/media`, coachToken), 'OK');
expect('удалить видео подхода клиента', await code('DELETE', `/workout-set-media/${petrLive.media.id}`, coachToken), 'OK');
expect('править фото клиента', await code('PATCH', `/photos/${petrPhoto.id}`, coachToken, { note: 'до' }), 'OK');
expect('удалить фото клиента', await code('DELETE', `/photos/${petrPhoto.id}`, coachToken), 'OK');
expect('удалить замер клиента', await code('DELETE', `/measurements/${petrMeasure.id}`, coachToken), 'OK');
expect('отметить занятие', await code('POST', `/packages/${petrPkg.id}/mark`, coachToken, { dir: 1 }), 'OK');
expect('заготовки рассылки', await code('GET', '/broadcast-templates', coachToken), 'OK');
expect('шаблоны', await code('GET', '/templates', coachToken), 'OK');
expect('итоги недели', await code('GET', '/analytics/weekly', coachToken), 'OK');
expect('бизнес-аналитика', await code('GET', '/analytics/coach', coachToken), 'OK');
expect('тариф', await code('GET', '/billing/subscription', coachToken), 'OK');
expect('ссылка-приглашение', await code('GET', '/telegram/invite', coachToken), 'OK');
expect('реферальная программа', await code('GET', '/referral', coachToken), 'OK');
expect('завершить тренировку клиента', await code('POST', `/workouts/${petrLive.w.id}/complete`, coachToken), 'OK');

// Занимающийся сам — владелец своего пространства и единственный клиент в нём:
// проверки «только своё» и «только тренеру» не должны его задеть.
console.log('занимающийся сам — всё своё доступно:');
const selfTenant = await prisma.tenant.create({ data: { name: 'Сам', type: 'self' } });
const selfUser = await prisma.user.create({ data: { displayName: 'Сам' } });
await prisma.tenantMembership.create({ data: { tenantId: selfTenant.id, userId: selfUser.id, role: 'owner', status: 'active' } });
const selfCoach = await prisma.coachProfile.create({ data: { tenantId: selfTenant.id, userId: selfUser.id } });
const selfClient = await prisma.client.create({ data: { tenantId: selfTenant.id, coachId: selfCoach.id, userId: selfUser.id, fullName: 'Сам' } });
const selfToken = await issueToken({ userId: selfUser.id, tenantId: selfTenant.id, role: 'owner' });
const selfLive = await mkWorkout(selfTenant.id, selfCoach.id, selfClient.id, 'in_progress');
const selfMeasure = await prisma.bodyMeasurement.create({ data: { tenantId: selfTenant.id, clientId: selfClient.id, measuredAt: new Date(), weightKg: 70 } });
expect('своя тренировка', await code('GET', `/workouts/${selfLive.w.id}`, selfToken), 'OK');
expect('видео своего подхода', await code('GET', `/workout-sets/${selfLive.set.id}/media`, selfToken), 'OK');
expect('история своего упражнения', await code('GET', `/exercises/${exercise.id}/history?clientId=${selfClient.id}`, selfToken), 'OK');
expect('удалить свой замер', await code('DELETE', `/measurements/${selfMeasure.id}`, selfToken), 'OK');
// анкета: рост и активность вне зала сохраняются, отдаются обратно и меняют калории
{
  const kcal = async () => ((await call('GET', `/clients/${selfClient.id}/nutrition`, selfToken)).data as { targetKcal: number }).targetKcal;
  await code('PATCH', '/me/client', selfToken, { currentWeightKg: 80, heightCm: 180, sex: 'male', activityLevel: 'sedentary' });
  const me = (await call('GET', '/me/client', selfToken)).data as { heightCm: number | null; activityLevel: string | null };
  expect('анкета: рост вернулся', me.heightCm, 180);
  expect('анкета: активность вернулась', me.activityLevel, 'sedentary');
  const sedentary = await kcal();
  await code('PATCH', '/me/client', selfToken, { activityLevel: 'heavy' });
  expect('анкета: физический труд — больше калорий', (await kcal()) > sedentary, true);
  expect('анкета: чужая активность не принимается', await code('PATCH', '/me/client', selfToken, { activityLevel: 'couch' }), 'BAD_REQUEST');
  // подстройка из анкеты: акцент, «без», время, питание, темп
  await code('PATCH', '/me/client', selfToken, { primaryGoal: 'Похудение', anketa: { pace: 'calm' } });
  const calm = await kcal();
  const a1 = await call('PATCH', '/me/client', selfToken, {
    anketa: { focus: ['Ягодицы', 'Спина'], avoidExerciseIds: ['ex_deadlift'], trainTime: 'evening', nutritionMode: 'off', pace: 'fast', diet: ['Без лактозы'], motivation: ['reminders'] },
  });
  expect('анкета: подстройка сохранилась', (a1.data as { anketa?: { focus?: string[]; trainTime?: string } }).anketa?.focus, ['Ягодицы', 'Спина']);
  const back = (await call('GET', '/me/client', selfToken)).data as { anketa?: { avoidExerciseIds?: string[]; pace?: string } };
  expect('  и отдаётся обратно', [back.anketa?.avoidExerciseIds, back.anketa?.pace], [['ex_deadlift'], 'fast']);
  expect('  быстрый темп — меньше калорий', (await kcal()) < calm, true);
  expect('  «питание не считаю» — без вечернего напоминания', (await prisma.client.findUnique({ where: { id: selfClient.id } }))?.foodReminders, false);
  await code('PATCH', '/me/client', selfToken, { anketa: { trainTime: 'morning' } });
  const a2 = ((await call('GET', '/me/client', selfToken)).data as { anketa?: { focus?: string[]; trainTime?: string } }).anketa;
  expect('  время обновилось, акцент остался', [a2?.trainTime, a2?.focus], ['morning', ['Ягодицы', 'Спина']]);
  expect('  неизвестная зона — отказ', await code('PATCH', '/me/client', selfToken, { anketa: { focus: ['Уши'] } }), 'BAD_REQUEST');
}
// ИИ-тренер в чате — только у занимающихся сами; ключа ИИ в проверке нет — лимит не тратится
expect('чат: свой', await code('GET', `/clients/${selfClient.id}/coach-chat`, selfToken), 'OK');
expect('чат без ключа ИИ — «недоступен»', await code('POST', `/clients/${selfClient.id}/coach-chat`, selfToken, { text: 'Как дела?' }), 'AI_UNAVAILABLE');
expect('чат: лимит не потрачен', ((await call('GET', `/clients/${selfClient.id}/coach-chat`, selfToken)).data as { used?: number } | undefined)?.used, 0);
// ИИ-тренер клиенту тренера — по тарифу тренера (решение 07.10.2026); пока онлайн-оплата не подключена,
// открыто всем (тарифы — в check-billing)
expect('чат: клиенту тренера — по тарифу тренера (пока оплата не подключена — открыт)', await code('GET', `/clients/${anna.client.id}/coach-chat`, anna.token), 'OK');
expect('чат: тренер за клиента не спрашивает', await code('POST', `/clients/${anna.client.id}/coach-chat`, coachToken, { text: 'x' }), 'FORBIDDEN');
expect('чат: чужой человек', await status(`/clients/${selfClient.id}/coach-chat`, anna.token), 403);
// согласие на сведения о здоровье (152-ФЗ, ст. 10): спрашиваем у клиента и у занимающегося сам, не у тренера
type Consent = { required: boolean; health: string | null };
const cs0 = (await call('GET', '/me/consent', anna.token)).data as Consent;
expect('согласие: клиенту нужно, пока не дано', [cs0.required, cs0.health], [true, null]);
expect('  тренеру за себя не нужно', ((await call('GET', '/me/consent', coachToken)).data as Consent).required, false);
expect('  занимающемуся сам — нужно', ((await call('GET', '/me/consent', selfToken)).data as Consent).required, true);
expect('  без отметки не принимаем', await code('POST', '/me/consent', anna.token, {}), 'BAD_REQUEST');
const given = ((await call('POST', '/me/consent', anna.token, { health: true })).data as { health: string }).health;
await new Promise((r) => setTimeout(r, 20));
const again = ((await call('POST', '/me/consent', anna.token, { health: true })).data as { health: string }).health;
const stored = await prisma.user.findUnique({ where: { id: anna.user.id }, select: { healthConsentAt: true, healthConsentVersion: true } });
expect('  дано: дата и редакция политики сохранены, повтор дату не переписывает', [Boolean(given), given === again, stored?.healthConsentAt?.toISOString() === given, Boolean(stored?.healthConsentVersion)], [true, true, true, true]);
expect('шаблоны', await code('GET', '/templates', selfToken), 'OK');
expect('тариф', await code('GET', '/billing/subscription', selfToken), 'OK');
expect('завершить свою', await code('POST', `/workouts/${selfLive.w.id}/complete`, selfToken), 'OK');
expect('чужой тенант не виден', await code('GET', `/workouts/${petrLive.w.id}`, selfToken), 'WORKOUT_NOT_FOUND');

// уборка этого блока: тренировки держат упражнение (без каскада), у фото, заготовок
// и журнала ИИ нет связи с тенантом — сами они при удалении тенанта не уйдут
// «Расчётный максимум» считается по завершённым тренировкам клиента: самый ранний день — старт
console.log('силовые «старт → сейчас»:');
const pastWorkout = async (daysAgo: number, kg: number) => {
  const at = new Date(Date.now() - daysAgo * 86_400_000);
  const w = await prisma.workout.create({ data: { tenantId: tenant.id, clientId: anna.client.id, coachId: coach.id, title: 'Проверка', status: 'completed', startedAt: at, completedAt: at } });
  const we = await prisma.workoutExercise.create({ data: { tenantId: tenant.id, workoutId: w.id, exerciseId: exercise.id, orderIndex: 1 } });
  await prisma.workoutSet.create({ data: { tenantId: tenant.id, workoutExerciseId: we.id, setIndex: 1, actualWeightKg: kg, actualReps: 8, completed: true } });
};
await pastWorkout(20, 40);
await pastWorkout(10, 45);
const lifts = ((await call('GET', `/clients/${anna.client.id}/lifts`, anna.token)).data as Array<{ exerciseId: string; start: number; sessions: number }> | undefined) ?? [];
const lift = lifts.find((l) => l.exerciseId === exercise.id);
expect('старт — самый ранний день (40 × 8)', lift?.start, 51);
expect('дней с упражнением не меньше двух', (lift?.sessions ?? 0) >= 2, true);

// прогресс по КАЖДОМУ упражнению: лучший подход дня → максимум на раз, старт → сейчас
console.log('прогресс по упражнениям:');
{
  const list = ((await call('GET', `/clients/${anna.client.id}/exercise-progress`, anna.token)).data as { exercises: Array<{ exerciseId: string; kind: string; first: number; last: number; count: number; sessions: unknown[] }> } | undefined)?.exercises ?? [];
  const ex = list.find((e) => e.exerciseId === exercise.id);
  expect('упражнение в списке, с весом', ex?.kind, 'weight');
  expect('дней не меньше трёх (20 и 10 дней назад, сегодня)', (ex?.count ?? 0) >= 3, true);
  expect('старт — 40 × 8 ≈ 50,7 кг на раз', ex?.first, 50.7);
  expect('сейчас не ниже старта', (ex?.last ?? 0) >= (ex?.first ?? Infinity), true);
}

// расписание «вся неделя»: с понедельника — ещё и проведённые тренировки прошедших дней
console.log('расписание — вся неделя:');
{
  type Row = { clientId: string; status?: string };
  const fromDay = new Date(Date.now() - 3 * 86_400_000).toISOString().slice(0, 10);
  const coachWeek = ((await call('GET', `/schedule?from=${fromDay}`, coachToken)).data as Row[] | undefined) ?? [];
  expect('тренер видит проведённые с начала недели', coachWeek.some((x) => x.status === 'done' && x.clientId === petr.client.id), true);
  const annaWeek = ((await call('GET', `/schedule?from=${fromDay}`, anna.token)).data as Row[] | undefined) ?? [];
  const annaDoneRows = annaWeek.filter((x) => x.status === 'done');
  expect('клиент — только свои проведённые', [annaDoneRows.length > 0, annaDoneRows.every((x) => x.clientId === anna.client.id)], [true, true]);
  const plain = ((await call('GET', '/schedule', coachToken)).data as Row[] | undefined) ?? [];
  expect('без from — только предстоящие', plain.every((x) => x.status !== 'done'), true);
  const old = ((await call('GET', `/schedule?from=2020-01-01`, coachToken)).data as Row[] | undefined) ?? [];
  expect('дальше недели назад — не отдаём', old.every((x) => x.status !== 'done'), true);
}

// самочувствие дня → рабочие веса: плохо спал — легче; «как в плане» — вернуть
console.log('самочувствие дня и рабочие веса:');
{
  const tpl = await prisma.workoutTemplate.create({
    data: { tenantId: tenant.id, title: 'Проверка веса', exercises: [{ exerciseId: exercise.id, sets: 3, reps: 8, weightKg: 60 }] },
  });
  type W = { id: string; loadAdjust?: { pct: number; reasons: string[]; applied: boolean } | null; exercises: { sets: { weight: number; done: boolean }[] }[] };
  const weights = (w: W | undefined) => w?.exercises.flatMap((e) => e.sets.map((st) => st.weight)) ?? [];
  const calm = (await call('POST', `/clients/${petr.client.id}/workouts`, coachToken, { templateId: tpl.id })).data as W | undefined;
  expect('без отметки — как в шаблоне', [weights(calm), calm?.loadAdjust ?? null], [[60, 60, 60], null]);
  expect('отметка «плохо спал»', await code('POST', `/clients/${anna.client.id}/checkin`, anna.token, { sleepQuality: 2, soreness: 4, energy: 4 }), 'OK');
  const tired = (await call('POST', `/clients/${anna.client.id}/workouts`, coachToken, { templateId: tpl.id })).data as W | undefined;
  expect('веса ниже плана, причина словами', [weights(tired).every((kg) => kg < 60), tired?.loadAdjust?.applied, tired?.loadAdjust?.reasons.includes('плохо спал')], [true, true, true]);
  const back = (await call('POST', `/workouts/${tired?.id}/load-adjust`, coachToken, { apply: false })).data as W | undefined;
  expect('«как в плане» — веса вернулись', [weights(back), back?.loadAdjust?.applied], [[60, 60, 60], false]);
  const again = (await call('POST', `/workouts/${tired?.id}/load-adjust`, coachToken, { apply: true })).data as W | undefined;
  expect('«легче» — снова ниже', weights(again).every((kg) => kg < 60), true);
  expect('чужую тренировку клиент не трогает', await code('POST', `/workouts/${calm?.id}/load-adjust`, anna.token, { apply: false }), 'FORBIDDEN');
  await prisma.workout.deleteMany({ where: { id: { in: [calm?.id ?? '', tired?.id ?? ''] } } });
  await prisma.workoutTemplate.delete({ where: { id: tpl.id } });
}

// «сохранить сделанное, остальное добить потом»
console.log('добить потом:');
{
  const tpl = await prisma.workoutTemplate.create({
    data: { tenantId: tenant.id, title: 'Добивка', exercises: [{ exerciseId: exercise.id, sets: 3, reps: 8, weightKg: 40 }] },
  });
  type W = { id: string; exercises: { id: string; exerciseId: string; orderIndex: number; sets: { id: string; setIndex: number; weight: number; reps: number; done: boolean }[] }[] };
  const w = (await call('POST', `/clients/${petr.client.id}/workouts`, coachToken, { templateId: tpl.id })).data as W;
  const snap = { exercises: w.exercises.map((e) => ({ id: e.id, exerciseId: e.exerciseId, orderIndex: e.orderIndex, sets: e.sets.map((st, i) => ({ id: st.id, setIndex: st.setIndex, weight: st.weight, reps: st.reps, done: i === 0 })) })) };
  expect('сохранили один подход из трёх', await code('PATCH', `/workouts/${w.id}`, coachToken, snap), 'OK');
  const pkgBefore = await prisma.clientPackage.create({ data: { tenantId: tenant.id, clientId: petr.client.id, totalSessions: 10, priceRub: 1, autoDeduct: true } });
  // списания — по всем пакетам клиента: какой из них спишется, решает сервер
  const usedAll = async () => (await prisma.clientPackage.aggregate({ where: { clientId: petr.client.id }, _sum: { usedSessions: true } }))._sum.usedSessions ?? 0;
  const used0 = await usedAll();
  const done = (await call('POST', `/workouts/${w.id}/complete`, coachToken, { carryOver: true })).data as { carryOverId?: string | null } | undefined;
  expect('завершили с «добить потом»', typeof done?.carryOverId, 'string');
  expect('  в сделанной — только сделанное', await prisma.workoutSet.count({ where: { workoutExercise: { workoutId: w.id } } }), 1);
  const list = ((await call('GET', `/clients/${petr.client.id}/assigned`, coachToken)).data as Array<{ id: string; carryOver?: boolean; setsCount: number; title: string }> | undefined) ?? [];
  const item = list.find((a) => a.id === done?.carryOverId);
  expect('  «Добить» ждёт: два подхода', [item?.carryOver, item?.setsCount, item?.title.startsWith('Добить:')], [true, 2, true]);
  const used1 = await usedAll();
  expect('  первая часть списала занятие', used1 - used0, 1);
  const started = (await call('POST', `/workouts/${done?.carryOverId}/start`, coachToken)).data as W | undefined;
  expect('  начали «Добить» — те же подходы и вес', started?.exercises.flatMap((e) => e.sets.map((st) => st.weight)), [40, 40]);
  await call('POST', `/workouts/${done?.carryOverId}/complete`, coachToken);
  expect('  завершение «Добить» не списывает второе занятие', await usedAll(), used1);
  await prisma.clientPackage.delete({ where: { id: pkgBefore.id } });
  await prisma.workout.deleteMany({ where: { id: { in: [w.id, done?.carryOverId ?? ''] } } });
  await prisma.workoutTemplate.delete({ where: { id: tpl.id } });
}

// привычки при первом входе: ровно выбранные + готовые шаблоны
console.log('привычки из анкеты и шаблонов:');
{
  const { habitsConfigFromPick, activeHabits } = await import('@fit/shared/data');
  const cfg = habitsConfigFromPick(['sleep', 'creatine', 'custom_nosugar', 'custom_bed23']);
  expect('сохранили выбор', await code('PUT', `/clients/${anna.client.id}/habits/config`, anna.token, cfg), 'OK');
  const st = (await call('GET', `/clients/${anna.client.id}/habits`, anna.token)).data as { config: Parameters<typeof activeHabits>[0] } | undefined;
  expect('  активны ровно выбранные', activeHabits(st?.config).map((h) => h.id), ['sleep', 'creatine', 'custom_nosugar', 'custom_bed23']);
  expect('  шаблон отмечается', await code('POST', `/clients/${anna.client.id}/habits/toggle`, anna.token, { habitId: 'custom_nosugar', on: true }), 'OK');
  expect('  ничего не выбрано — пусто, а не «все по умолчанию»', activeHabits(habitsConfigFromPick([])).length, 0);
  // убираем за собой: дальше проверки привычек ждут чистый день и набор по умолчанию
  await code('POST', `/clients/${anna.client.id}/habits/toggle`, anna.token, { habitId: 'custom_nosugar', on: false });
  await code('PUT', `/clients/${anna.client.id}/habits/config`, anna.token, { off: [], on: [], custom: [] });
}

// план питания руками и нормы от тренера
console.log('план питания от тренера:');
{
  const plan = {
    targetKcal: 1800, protein: 140, fat: 60, carbs: 175, goal: 'loss', notes: 'Вода 2 л',
    meals: [
      { name: 'Завтрак', time: '08:00', kcal: 500, protein: 40, fat: 15, carbs: 50, items: ['Овсянка 60 г', '2 яйца'] },
      { name: 'Обед', time: '13:00', kcal: 700, protein: 55, fat: 25, carbs: 65, items: ['Курица 150 г', 'Гречка 70 г'] },
      { name: 'Ужин', time: '19:00', kcal: 600, protein: 45, fat: 20, carbs: 60, items: ['Рыба 150 г', 'Овощи'] },
    ],
  };
  type Day = { targetKcal: number; targetsSource?: string; protein: { target: number }; autoTargets?: { kcal: number } };
  const before = (await call('GET', `/clients/${anna.client.id}/nutrition`, anna.token)).data as Day | undefined;
  expect('клиент тренера план себе не пишет', await code('PUT', `/clients/${anna.client.id}/nutrition/plan`, anna.token, { plan }), 'FORBIDDEN');
  expect('клиент нормы себе не ставит', await code('PUT', `/clients/${anna.client.id}/nutrition/targets`, anna.token, { targets: null }), 'FORBIDDEN');
  expect('опечатка «20000 ккал» не проходит', await code('PUT', `/clients/${anna.client.id}/nutrition/plan`, coachToken, { plan: { ...plan, targetKcal: 20000 } }), 'BAD_REQUEST');
  expect('тренер сохранил план с нормами в дневник', await code('PUT', `/clients/${anna.client.id}/nutrition/plan`, coachToken, { plan, applyTargets: true }), 'OK');
  const saved = (await call('GET', `/clients/${anna.client.id}/nutrition/plan`, anna.token)).data as { plan: { meals: { items: string[] }[] } } | undefined;
  expect('  клиент видит план', saved?.plan.meals[0]?.items, ['Овсянка 60 г', '2 яйца']);
  const after = (await call('GET', `/clients/${anna.client.id}/nutrition`, anna.token)).data as Day | undefined;
  expect('  в дневнике клиента — нормы тренера', [after?.targetKcal, after?.protein.target, after?.targetsSource], [1800, 140, 'coach']);
  expect('  расчёт по анкете виден для «как по анкете»', after?.autoTargets?.kcal, before?.targetKcal);
  expect('вернуть расчёт по анкете', await code('PUT', `/clients/${anna.client.id}/nutrition/targets`, coachToken, { targets: null }), 'OK');
  const back = (await call('GET', `/clients/${anna.client.id}/nutrition`, anna.token)).data as Day | undefined;
  expect('  нормы снова по анкете', [back?.targetKcal, back?.targetsSource], [before?.targetKcal, 'auto']);
}

// формат занятий (офлайн / онлайн / гибрид) отмечает тренер; ответы анкеты при этом целы
console.log('формат занятий:');
{
  await prisma.client.update({ where: { id: anna.client.id }, data: { questionnaire: { focus: ['Спина'], trainTime: 'evening', equipment: ['bands'] } } });
  const set = await call('PATCH', `/clients/${anna.client.id}`, coachToken, { anketa: { trainFormat: 'online' } });
  expect('тренер отметил «онлайн»', (set.data as { anketa?: { trainFormat?: string } } | undefined)?.anketa?.trainFormat, 'online');
  const q1 = (await prisma.client.findUnique({ where: { id: anna.client.id } }))?.questionnaire as Record<string, unknown>;
  expect('  прежние ответы и данные мастера программ на месте', [q1.focus, q1.trainTime, q1.equipment], [['Спина'], 'evening', ['bands']]);
  expect('  неизвестный формат — отказ', await code('PATCH', `/clients/${anna.client.id}`, coachToken, { anketa: { trainFormat: 'space' } }), 'BAD_REQUEST');
  expect('клиент правит свою анкету', await code('PATCH', '/me/client', anna.token, { anketa: { trainFormat: 'offline', trainTime: 'morning' } }), 'OK');
  const q2 = (await prisma.client.findUnique({ where: { id: anna.client.id } }))?.questionnaire as Record<string, unknown>;
  expect('  его ответ сохранён, формат — тренерский', [q2.trainTime, q2.trainFormat], ['morning', 'online']);
}

// План не затирается фактом: сохранение пишет только сделанное, план из программы остаётся
console.log('план и факт:');
{
  const w = await prisma.workout.create({ data: { tenantId: tenant.id, clientId: anna.client.id, coachId: coach.id, title: 'По плану', status: 'in_progress', startedAt: new Date() } });
  const we = await prisma.workoutExercise.create({ data: { tenantId: tenant.id, workoutId: w.id, exerciseId: exercise.id, orderIndex: 1 } });
  const st = await prisma.workoutSet.create({ data: { tenantId: tenant.id, workoutExerciseId: we.id, setIndex: 1, plannedWeightKg: 50, plannedReps: 8 } });
  const saved = await code('PATCH', `/workouts/${w.id}`, anna.token, {
    exercises: [{ id: we.id, exerciseId: exercise.id, orderIndex: 1, sets: [
      { id: st.id, setIndex: 1, weight: 50, reps: 6, done: true },
      { setIndex: 2, weight: 50, reps: 8, done: true },
    ] }],
  });
  expect('сохранение', saved, 'OK');
  const rows = await prisma.workoutSet.findMany({ where: { workoutExerciseId: we.id }, orderBy: { setIndex: 'asc' } });
  expect('план остался 50 × 8', [Number(rows[0]?.plannedWeightKg), rows[0]?.plannedReps], [50, 8]);
  expect('факт записан 50 × 6', [Number(rows[0]?.actualWeightKg), rows[0]?.actualReps], [50, 6]);
  expect('подход сверх плана — без плана', rows[1]?.plannedReps ?? null, null);
  expect('сон и план: свой', await code('GET', `/clients/${anna.client.id}/sleep-insight`, anna.token), 'OK');
  expect('сон и план: чужой', await status(`/clients/${petr.client.id}/sleep-insight`, anna.token), 403);
}

console.log('выйти из тренировки, не завершая:');
{
  // выйти, не завершая: разовая отменяется, из расписания — возвращается в расписание
  const oneOff = await mkWorkout(tenant.id, coach.id, anna.client.id, 'in_progress');
  expect('отменить свою разовую', await code('POST', `/workouts/${oneOff.w.id}/cancel`, anna.token), 'OK');
  expect('  отменена', (await prisma.workout.findUnique({ where: { id: oneOff.w.id } }))?.status, 'cancelled');
  const sched = await mkWorkout(tenant.id, coach.id, anna.client.id, 'in_progress');
  await prisma.workout.update({ where: { id: sched.w.id }, data: { scheduledAt: new Date(Date.now() + 3600_000), startedAt: new Date() } });
  await prisma.workoutSet.updateMany({ where: { workoutExercise: { workoutId: sched.w.id } }, data: { completed: true, actualReps: 8 } });
  expect('отменить из расписания', await code('POST', `/workouts/${sched.w.id}/cancel`, anna.token), 'OK');
  const back = await prisma.workout.findUnique({ where: { id: sched.w.id }, include: { exercises: { include: { sets: true } } } });
  expect('  вернулась в расписание', [back?.status, back?.startedAt], ['planned', null]);
  expect('  отметки сброшены', back?.exercises.flatMap((e) => e.sets).some((st) => st.completed), false);
  const done = await mkWorkout(tenant.id, coach.id, anna.client.id, 'completed');
  expect('завершённую не отменить', await code('POST', `/workouts/${done.w.id}/cancel`, anna.token), 'ALREADY_COMPLETED');
}

for (const tid of [tenant.id, selfTenant.id]) {
  await prisma.workout.deleteMany({ where: { tenantId: tid } });
  await prisma.progressPhoto.deleteMany({ where: { tenantId: tid } });
  await prisma.broadcastTemplate.deleteMany({ where: { tenantId: tid } });
  await prisma.parsedWorkoutInput.deleteMany({ where: { tenantId: tid } });
  await prisma.aiRequest.deleteMany({ where: { tenantId: tid } });
  await prisma.usageCounter.deleteMany({ where: { tenantId: tid } });
}
await prisma.tenant.delete({ where: { id: selfTenant.id } });
await prisma.user.delete({ where: { id: selfUser.id } });
if (!catalogExercise) await prisma.exercise.delete({ where: { id: exercise.id } });

console.log('тренер видит обоих — заслон не должен ему мешать:');
expect('замеры Анны', await status(`/clients/${anna.client.id}/measurements`, coachToken), 200);
expect('замеры Петра', await status(`/clients/${petr.client.id}/measurements`, coachToken), 200);
expect('список клиентов', await status('/clients', coachToken), 200);

// Травмы и ограничения клиент теперь правит сам (анкета). Удаление живёт не под
// /clients — общий заслон его не видит, проверка в самом обработчике.
const send = async (method: string, path: string, token: string, body?: unknown) =>
  (await fetch(base + path, {
    method,
    headers: { authorization: `Bearer ${token}`, ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  })).status;
const petrInjury = await prisma.clientConstraint.create({
  data: { tenantId: tenant.id, clientId: petr.client.id, type: 'injury', description: 'Колено' },
});
console.log('травмы и ограничения:');
expect('клиент добавляет себе', await send('POST', `/clients/${anna.client.id}/constraints`, anna.token, { type: 'limitation', description: 'Болит плечо' }), 200);
expect('клиент добавляет чужому', await send('POST', `/clients/${petr.client.id}/constraints`, anna.token, { type: 'limitation', description: 'x' }), 403);
expect('клиент снимает чужую', await send('DELETE', `/constraints/${petrInjury.id}`, anna.token), 403);
expect('чужая осталась активной', (await prisma.clientConstraint.findUnique({ where: { id: petrInjury.id } }))?.active, true);
const annaInjury = await prisma.clientConstraint.findFirst({ where: { clientId: anna.client.id } });
expect('своя запись появилась', annaInjury != null, true);
if (annaInjury) {
  expect('клиент снимает свою', await send('DELETE', `/constraints/${annaInjury.id}`, anna.token), 200);
  expect('своя снята', (await prisma.clientConstraint.findUnique({ where: { id: annaInjury.id } }))?.active, false);
}
expect('тренер снимает у клиента', await send('DELETE', `/constraints/${petrInjury.id}`, coachToken), 200);

// Избранное: у тренеров тенанта общий список, у клиента — свой. Раньше звёздочка
// клиента правила список тренера и могла снять тренерские.
console.log('избранное упражнений:');
const favs = async (token: string) => ((await call('GET', '/exercises/favorites', token)).data as string[] | undefined) ?? [];
expect('тренер отмечает', await code('POST', `/exercises/${exercise.id}/favorite`, coachToken), 'OK');
expect('клиент не видит тренерское', (await favs(anna.token)).includes(exercise.id), false);
expect('клиент снимает «своё» (у него его нет)', await code('DELETE', `/exercises/${exercise.id}/favorite`, anna.token), 'OK');
expect('у тренера осталось', (await favs(coachToken)).includes(exercise.id), true);
expect('клиент отмечает себе', await code('POST', `/exercises/${exercise.id}/favorite`, anna.token), 'OK');
expect('у клиента появилось', (await favs(anna.token)).includes(exercise.id), true);
expect('у другого клиента нет', (await favs(petr.token)).includes(exercise.id), false);
expect('тренер снимает своё', await code('DELETE', `/exercises/${exercise.id}/favorite`, coachToken), 'OK');
expect('у клиента осталось', (await favs(anna.token)).includes(exercise.id), true);
await prisma.exerciseFavorite.deleteMany({ where: { tenantId: tenant.id } });

// «Режим дня»: отметки и выбор привычек — только свои; тренер смотрит клиента
console.log('режим дня:');
expect('клиент видит свой', await code('GET', `/clients/${anna.client.id}/habits`, anna.token), 'OK');
expect('клиент отмечает свою', await code('POST', `/clients/${anna.client.id}/habits/toggle`, anna.token, { habitId: 'sleep', on: true }), 'OK');
const annaHabits = (await call('GET', `/clients/${anna.client.id}/habits`, anna.token)).data as { today: string; days: Record<string, string[]> };
expect('отметка сохранилась', annaHabits.days[annaHabits.today], ['sleep']);
expect('неизвестная привычка', await code('POST', `/clients/${anna.client.id}/habits/toggle`, anna.token, { habitId: 'hack', on: true }), 'HABIT_NOT_FOUND');
expect('задним числом нельзя', await code('POST', `/clients/${anna.client.id}/habits/toggle`, anna.token, { habitId: 'sleep', on: true, date: '2020-01-01' }), 'BAD_DATE');
expect('клиент читает чужой', await status(`/clients/${petr.client.id}/habits`, anna.token), 403);
expect('клиент отмечает чужому', await send('POST', `/clients/${petr.client.id}/habits/toggle`, anna.token, { habitId: 'sleep', on: true }), 403);
expect('клиент настраивает чужому', await send('PUT', `/clients/${petr.client.id}/habits/config`, anna.token, { off: ['sleep'], on: [], custom: [] }), 403);
expect('у чужого ничего не появилось', await prisma.clientHabitDay.count({ where: { clientId: petr.client.id } }), 0);
expect('клиент добавляет свою привычку', await code('PUT', `/clients/${anna.client.id}/habits/config`, anna.token, { off: ['noalc'], on: ['creatine'], custom: [{ id: 'custom_nosugar', title: 'Без сладкого', emoji: '🍬' }] }), 'OK');
expect('свою можно отметить', await code('POST', `/clients/${anna.client.id}/habits/toggle`, anna.token, { habitId: 'custom_nosugar', on: true }), 'OK');
expect('тренер смотрит клиента', await code('GET', `/clients/${anna.client.id}/habits`, coachToken), 'OK');
expect('самочувствие всех клиентов (для «Сегодня» тренера)', await code('GET', '/checkins/today', anna.token), 'FORBIDDEN');
expect('самочувствие всех клиентов — тренеру', await code('GET', '/checkins/today', coachToken), 'OK');


// Дневник питания: запись по фото/тексту и вручную, дни по часам телефона, лимит распознаваний
console.log('питание:');
{
  const tz = 'Europe/Moscow';
  const today = new Date().toLocaleDateString('en-CA', { timeZone: tz });
  const yest = new Date(Date.now() - 86_400_000).toLocaleDateString('en-CA', { timeZone: tz });
  type Day = { consumedKcal: number; meals: Array<{ id: string; name: string; meal: string; grams: number | null; source: string | null }>; week: Array<{ date: string; kcal: number }>; date: string };
  const day = async (date?: string, zone = tz) =>
    (await call('GET', `/clients/${anna.client.id}/nutrition?tz=${encodeURIComponent(zone)}${date ? `&date=${date}` : ''}`, anna.token)).data as Day;
  const item = { name: 'Гречка', grams: 180, kcal: 198, protein: 7, fat: 2, carbs: 38 };
  expect('еда соседу', await send('POST', `/clients/${petr.client.id}/nutrition/items`, anna.token, { items: [item], meal: 'lunch', source: 'photo', tz }), 403);
  expect('распознать за соседа', await send('POST', `/clients/${petr.client.id}/nutrition/recognize/text`, anna.token, { text: 'гречка' }), 403);
  expect('дневник соседа', await status(`/clients/${petr.client.id}/nutrition`, anna.token), 403);
  expect('своё распознанное', await code('POST', `/clients/${anna.client.id}/nutrition/items`, anna.token, { items: [item, { ...item, name: 'Котлета', kcal: 250 }], meal: 'snack', source: 'photo', tz }), 'OK');
  const d0 = await day();
  expect('  день — сегодня по часам телефона', d0.date, today);
  expect('  калории сложились', d0.consumedKcal, 448);
  expect('  приём, граммы и источник', d0.meals.map((m) => [m.meal, m.grams, m.source]), [['snack', 180, 'photo'], ['snack', 180, 'photo']]);
  expect('задним числом', await code('POST', `/clients/${anna.client.id}/nutrition/entries`, anna.token, { name: 'Ужин', kcal: 600, meal: 'dinner', date: yest, tz }), 'OK');
  const d1 = await day(yest);
  expect('  запись на вчера', d1.meals.map((m) => [m.name, m.meal, m.source]), [['Ужин', 'dinner', 'manual']]);
  expect('  сегодня не задело', (await day()).consumedKcal, 448);
  expect('  неделя видит оба дня', (await day()).week.filter((w) => w.kcal > 0).map((w) => [w.date, w.kcal]), [[yest, 600], [today, 448]]);
  expect('завтрашняя дата — это сегодня', (await day('2999-01-01')).date, today);
  expect('чужой приём пищи', await code('POST', `/clients/${anna.client.id}/nutrition/items`, anna.token, { items: [item], meal: 'brunch', source: 'photo' }), 'BAD_REQUEST');
  expect('граммы без меры', await code('POST', `/clients/${anna.client.id}/nutrition/items`, anna.token, { items: [{ ...item, grams: 99999 }], meal: 'lunch', source: 'photo' }), 'BAD_REQUEST');
  // день по часовому поясу: 01:30 по Москве — это ещё «вчера» по UTC и уже ужин
  const night = await prisma.nutritionEntry.create({ data: { tenantId: tenant.id, clientId: anna.client.id, name: 'Ночной перекус', kcal: 100, loggedAt: new Date('2026-01-10T22:30:00Z') } });
  expect('  01:30 МСК — 11 января в Москве', (await day('2026-01-11')).meals.map((m) => [m.name, m.meal]), [['Ночной перекус', 'dinner']]);
  expect('  и 10 января по UTC', (await day('2026-01-10', 'UTC')).meals.map((m) => m.name), ['Ночной перекус']);
  expect('  неизвестный пояс — Москва', (await day('2026-01-11', 'Mars/Olympus')).meals.map((m) => m.name), ['Ночной перекус']);
  // распознавание: ключа ИИ в проверке нет — ответ «недоступно», лимит возвращается
  const metric = `food_ai:${anna.client.id}`;
  expect('распознать без ключа ИИ', await code('POST', `/clients/${anna.client.id}/nutrition/recognize/text`, anna.token, { text: 'гречка с котлетой' }), 'AI_UNAVAILABLE');
  const used = await prisma.usageCounter.findFirst({ where: { tenantId: tenant.id, metric } });
  expect('  лимит не потрачен', used?.value ?? 0, 0);
  await prisma.usageCounter.updateMany({ where: { tenantId: tenant.id, metric }, data: { value: 120 } });
  expect('лимит исчерпан', await code('POST', `/clients/${anna.client.id}/nutrition/recognize/text`, anna.token, { text: 'гречка' }), 'LIMIT_REACHED');
  expect('  у соседа свой лимит', await code('POST', `/clients/${petr.client.id}/nutrition/recognize/text`, coachToken, { text: 'гречка' }), 'AI_UNAVAILABLE');
  expect('фото без файла', await code('POST', `/clients/${anna.client.id}/nutrition/recognize/photo`, anna.token, undefined, noFile), 'NO_FILE');
  const txt = new FormData();
  txt.append('photo', new Blob(['not an image'], { type: 'text/plain' }), 'x.txt');
  expect('не картинка', await code('POST', `/clients/${anna.client.id}/nutrition/recognize/photo`, anna.token, undefined, txt), 'BAD_FILE');
  // удаление: сосед не может, тренер может
  const petrFood = await prisma.nutritionEntry.create({ data: { tenantId: tenant.id, clientId: petr.client.id, name: 'Каша', kcal: 300 } });
  await code('DELETE', `/nutrition-entries/${petrFood.id}`, anna.token);
  expect('  чужая еда на месте', await prisma.nutritionEntry.count({ where: { id: petrFood.id } }), 1);
  expect('тренер удаляет еду клиента', await code('DELETE', `/nutrition-entries/${night.id}`, coachToken), 'OK');
  expect('тренер видит дневник клиента', await code('GET', `/clients/${anna.client.id}/nutrition?date=${yest}`, coachToken), 'OK');
  // в один тап: частая еда (от двух раз) и вчерашние приёмы, которых сегодня нет
  expect('частая еда соседа', await status(`/clients/${petr.client.id}/nutrition/quick`, anna.token), 403);
  await code('POST', `/clients/${anna.client.id}/nutrition/items`, anna.token, { items: [item], meal: 'lunch', source: 'photo', tz });
  const quick = (await call('GET', `/clients/${anna.client.id}/nutrition/quick?tz=${encodeURIComponent(tz)}`, anna.token)).data as { frequent: Array<{ name: string; times: number }>; yesterday: Array<{ meal: string; kcal: number }> };
  expect('  частое — Гречка (2 раза)', quick.frequent.map((f) => [f.name, f.times]), [['Гречка', 2]]);
  expect('  вчерашний ужин — повторить', quick.yesterday.map((y) => [y.meal, y.kcal]), [['dinner', 600]]);
  expect('  запись «повтором»', await code('POST', `/clients/${anna.client.id}/nutrition/items`, anna.token, { items: [{ name: 'Ужин', grams: 0, kcal: 600, protein: 0, fat: 0, carbs: 0 }], meal: 'dinner', source: 'repeat', tz }), 'OK');
  expect('  сегодня ужин есть — вчерашний не предлагаем', ((await call('GET', `/clients/${anna.client.id}/nutrition/quick?tz=${encodeURIComponent(tz)}`, anna.token)).data as { yesterday: unknown[] }).yesterday.length, 0);
  // этикетка: без ключа ИИ — «недоступно», лимит не тратится (лимит выше исчерпан нарочно — сбрасываем)
  await prisma.usageCounter.updateMany({ where: { tenantId: tenant.id, metric }, data: { value: 0 } });
  const lbl = new FormData();
  lbl.append('photo', new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], { type: 'image/jpeg' }), 'label.jpg');
  expect('этикетка без ключа ИИ', await code('POST', `/clients/${anna.client.id}/nutrition/recognize/label`, anna.token, undefined, lbl), 'AI_UNAVAILABLE');
  expect('этикетка соседа', (await fetch(`${base}/clients/${petr.client.id}/nutrition/recognize/label`, { method: 'POST', headers: { authorization: `Bearer ${anna.token}` } })).status, 403);
  // питание клиентов — сводка тренеру; клиенту она закрыта
  expect('питание всех клиентов — клиенту нельзя', await code('GET', '/analytics/nutrition', anna.token), 'FORBIDDEN');
  const food = (await call('GET', '/analytics/nutrition', coachToken)).data as Array<{ clientName: string; flag: string; loggedDays: number }>;
  expect('  тренер видит Анну (ведёт дневник)', food.some((f) => f.clientName === 'Анна'), true);
  expect('  у Петра один день с записью — выводов не делаем', food.filter((f) => f.clientName === 'Пётр').map((f) => [f.loggedDays, f.flag]), [[1, 'ok']]);
  // день тренера (кольца и неделя на «Сегодня») — только тренеру
  expect('день тренера — клиенту нельзя', await code('GET', '/analytics/coach-day?tz=Europe%2FMoscow', anna.token), 'FORBIDDEN');
  const cday = (await call('GET', '/analytics/coach-day?tz=Europe%2FMoscow', coachToken)).data as { week: unknown[]; clients: number; foodTrackers: number; todayTotal: number; todayDone: number };
  expect('  неделя — семь дней', cday.week.length, 7);
  expect('  клиенты посчитаны', cday.clients > 0, true);
  expect('  Анна ведёт дневник', cday.foodTrackers >= 1, true);
  expect('  сегодня: проведено не больше всех', cday.todayDone <= cday.todayTotal, true);
  // тренер — сам себе клиент («Глазами клиента» на себе): своя карточка, не в лимите тарифа
  const clientsBefore = ((await call('GET', '/billing/subscription', coachToken)).data as { currentClients: number }).currentClients;
  const selfA = (await call('POST', '/me/self-client', coachToken)).data as { id: string; created: boolean };
  const selfB = (await call('POST', '/me/self-client', coachToken)).data as { id: string; created: boolean };
  expect('своя карточка тренера заведена', selfA.created, true);
  expect('  повторно — та же', [selfB.id === selfA.id, selfB.created], [true, false]);
  expect('  /me/client у тренера — она', ((await call('GET', '/me/client', coachToken)).data as { id: string }).id, selfA.id);
  expect('  в лимит тарифа не идёт', ((await call('GET', '/billing/subscription', coachToken)).data as { currentClients: number }).currentClients, clientsBefore);
  expect('  в списке — с пометкой «это вы»', ((await call('GET', '/clients', coachToken)).data as Array<{ id: string; self?: boolean }>).find((x) => x.id === selfA.id)?.self, true);
  expect('  клиенту такое нельзя', await code('POST', '/me/self-client', anna.token), 'FORBIDDEN');
  await prisma.client.delete({ where: { id: selfA.id } });
  // часовой пояс телефона запоминается — только когда открывает сам человек
  await call('GET', `/clients/${anna.client.id}/nutrition?tz=Asia%2FVladivostok`, anna.token);
  expect('пояс клиента запомнен', (await prisma.client.findUnique({ where: { id: anna.client.id } }))?.timeZone, 'Asia/Vladivostok');
  await call('GET', `/clients/${anna.client.id}/nutrition?tz=Europe%2FLondon`, coachToken);
  expect('  тренер его не перетирает', (await prisma.client.findUnique({ where: { id: anna.client.id } }))?.timeZone, 'Asia/Vladivostok');
  // фото — только своё: чужой id к записи не привяжется
  const petrPhotoMeal = await prisma.mealPhoto.create({ data: { tenantId: tenant.id, clientId: petr.client.id, telegramFileId: 'petr-plate' } });
  expect('запись с чужим фото', await code('POST', `/clients/${anna.client.id}/nutrition/items`, anna.token, { items: [{ ...item, name: 'Фото-проба' }], meal: 'lunch', source: 'photo', photoId: petrPhotoMeal.id, tz }), 'OK');
  expect('  фото не привязалось', (await prisma.nutritionEntry.findFirst({ where: { clientId: anna.client.id, name: 'Фото-проба' } }))?.photoId, null);
  const annaPlate = await prisma.mealPhoto.create({ data: { tenantId: tenant.id, clientId: anna.client.id, telegramFileId: 'anna-plate' } });
  await code('POST', `/clients/${anna.client.id}/nutrition/items`, anna.token, { items: [{ ...item, name: 'Тарелка' }], meal: 'lunch', source: 'photo', photoId: annaPlate.id, tz });
  expect('своё фото в дне', ((await day()).photos as unknown as Array<{ fileId: string }> | undefined)?.map((p) => p.fileId), ['anna-plate']);
  const plateEntry = await prisma.nutritionEntry.findFirstOrThrow({ where: { photoId: annaPlate.id } });
  await code('DELETE', `/nutrition-entries/${plateEntry.id}`, anna.token);
  expect('  последняя запись ушла — и фото', await prisma.mealPhoto.count({ where: { id: annaPlate.id } }), 0);
  // комментарии к приёму пищи — только тренер
  expect('клиент комментирует сам себе', await code('PUT', `/clients/${anna.client.id}/nutrition/comment`, anna.token, { date: today, meal: 'lunch', text: 'x' }), 'FORBIDDEN');
  expect('тренер комментирует', await code('PUT', `/clients/${anna.client.id}/nutrition/comment`, coachToken, { date: today, meal: 'lunch', text: 'Добавь овощей' }), 'OK');
  const withComment = (await call('GET', `/clients/${anna.client.id}/nutrition?tz=${encodeURIComponent(tz)}&date=${today}`, anna.token)).data as { comments?: Array<{ meal: string; text: string }> };
  expect('  клиент видит', withComment.comments?.map((m) => [m.meal, m.text]), [['lunch', 'Добавь овощей']]);
  expect('  пустой — убрать', await code('PUT', `/clients/${anna.client.id}/nutrition/comment`, coachToken, { date: today, meal: 'lunch', text: '  ' }), 'OK');
  expect('  убран', await prisma.mealComment.count({ where: { clientId: anna.client.id } }), 0);
  expect('чужому клиенту не комментирует', await send('PUT', `/clients/${petr.client.id}/nutrition/comment`, anna.token, { date: today, meal: 'lunch', text: 'x' }), 403);
  // напоминание — выключает только сам человек
  expect('клиент выключает своё', await code('PUT', `/clients/${anna.client.id}/nutrition/reminders`, anna.token, { on: false }), 'OK');
  expect('  выключено', (await prisma.client.findUnique({ where: { id: anna.client.id } }))?.foodReminders, false);
  expect('  видно в дне', ((await day()) as unknown as { reminders?: boolean }).reminders, false);
  expect('тренер за клиента не переключает', await code('PUT', `/clients/${anna.client.id}/nutrition/reminders`, coachToken, { on: true }), 'FORBIDDEN');
  expect('  тренеру выключатель не отдаётся', ((await call('GET', `/clients/${anna.client.id}/nutrition`, coachToken)).data as { reminders?: boolean }).reminders, undefined);
  // вода: на норме привычка «Вода» отмечается сама, ниже — снимается
  const water = async (glasses: number, token = anna.token, who = anna.client.id) => call('PUT', `/clients/${who}/water`, token, { glasses, date: today });
  const w1 = (await water(3)).data as { glasses: number; goal: number; done: string[] };
  expect('вода: 3 стакана', [w1.glasses, w1.done.includes('water')], [3, false]);
  const w2 = (await water(w1.goal)).data as { done: string[] };
  expect('  на норме — привычка отмечена', w2.done.includes('water'), true);
  const w3 = (await water(w1.goal - 1)).data as { done: string[] };
  expect('  ниже нормы — снята', w3.done.includes('water'), false);
  expect('  видно в дне', ((await day(today)) as unknown as { water?: { glasses: number } }).water?.glasses, w1.goal - 1);
  expect('  не на месяц назад', await code('PUT', `/clients/${anna.client.id}/water`, anna.token, { glasses: 2, date: '2026-01-01' }), 'BAD_DATE');
  expect('  соседу нельзя', (await fetch(`${base}/clients/${petr.client.id}/water`, { method: 'PUT', headers: { authorization: `Bearer ${anna.token}`, 'content-type': 'application/json' }, body: JSON.stringify({ glasses: 2 }) })).status, 403);
  await prisma.mealPhoto.deleteMany({ where: { tenantId: tenant.id } });
  await prisma.nutritionEntry.deleteMany({ where: { tenantId: tenant.id } });
}

// Смена тренера: перейти к другому по короткому коду и открепиться совсем
console.log('смена тренера:');
const tenant2 = await prisma.tenant.create({ data: { name: 'Второй тренер' } });
const coach2User = await prisma.user.create({ data: { displayName: 'Тренер 2' } });
await prisma.tenantMembership.create({ data: { tenantId: tenant2.id, userId: coach2User.id, role: 'owner', status: 'active' } });
await prisma.coachProfile.create({ data: { tenantId: tenant2.id, userId: coach2User.id } });
const coach2Token = await issueToken({ userId: coach2User.id, tenantId: tenant2.id, role: 'owner' });
const inv = (await call('GET', '/telegram/invite', coach2Token)).data as { spokenCode?: string };
expect('короткий код — 6 символов', /^[A-HJKMNP-Z2-9]{6}$/.test(inv.spokenCode ?? ''), true);
expect('  тот же при повторе', ((await call('GET', '/telegram/invite', coach2Token)).data as { spokenCode?: string }).spokenCode, inv.spokenCode);
await prisma.user.update({ where: { id: petr.user.id }, data: { telegramUserId: `switch-${Date.now()}` } });
await prisma.client.update({ where: { id: petr.client.id }, data: { heightCm: 181, primaryGoal: 'Сила', status: 'active' } });
expect('неверный код', await code('POST', '/auth/redeem-invite', petr.token, { code: 'ZZZZZZ' }), 'INVALID_INVITE');
// как продиктовали: строчными и с пробелом
const spoken = `${inv.spokenCode!.slice(0, 3).toLowerCase()} ${inv.spokenCode!.slice(3).toLowerCase()}`;
const sw = await call('POST', '/auth/redeem-invite', petr.token, { code: spoken });
expect('перешёл по коду', [sw.code, (sw.data as { tenant?: { id: string } }).tenant?.id], ['OK', tenant2.id]);
expect('  от прежнего тренера откреплён', (await prisma.tenantMembership.findFirst({ where: { userId: petr.user.id, tenantId: tenant.id } }))?.status, 'left');
expect('  карточка у прежнего — в архиве', (await prisma.client.findUnique({ where: { id: petr.client.id } }))?.status, 'archived');
const petrNew = await prisma.client.findFirst({ where: { tenantId: tenant2.id, userId: petr.user.id } });
expect('  анкета переехала', [petrNew?.heightCm ? Number(petrNew.heightCm) : null, petrNew?.primaryGoal], [181, 'Сила']);
expect('  старый вход закрыт', await code('GET', `/clients/${petr.client.id}/measurements`, petr.token), 'AUTH_REQUIRED');
expect('  прежний тренер его не видит в списке', ((await call('GET', '/clients', coachToken)).data as Array<{ id: string }>).some((x) => x.id === petr.client.id), false);
expect('тренеру открепляться не от кого', await code('POST', '/me/leave-coach', coachToken), 'FORBIDDEN');
const left = await call('POST', '/me/leave-coach', anna.token);
const leftTenant = (left.data as { tenant?: { id: string; type: string } }).tenant;
expect('открепилась — теперь сама', [left.code, leftTenant?.type], ['OK', 'self']);
expect('  у тренера в архиве', (await prisma.client.findUnique({ where: { id: anna.client.id } }))?.status, 'archived');
expect('  старый вход закрыт', await code('GET', `/clients/${anna.client.id}/measurements`, anna.token), 'AUTH_REQUIRED');
const annaSelf = await prisma.client.findFirst({ where: { tenantId: leftTenant!.id, userId: anna.user.id } });
expect('  анкета с ней (пояс телефона)', annaSelf?.timeZone != null, true);
for (const tid of [tenant2.id, leftTenant!.id]) {
  await prisma.nutritionEntry.deleteMany({ where: { tenantId: tid } });
  await prisma.tenant.delete({ where: { id: tid } });
}
await prisma.coachInviteCode.deleteMany({ where: { tenantId: tenant2.id } });
await prisma.user.delete({ where: { id: coach2User.id } });

// Лента тренера и «👏»: клиенту — нельзя, чужому тренеру — не найдено, повтор не шлёт второе сообщение
console.log('лента тренера и «👏»:');
{
  const ira = await mkClient('Ира');
  const { w } = await mkWorkout(tenant.id, coach.id, ira.client.id, 'completed');
  expect('  клиенту лента тренера — нельзя', await code('GET', '/coach/feed', ira.token), 'FORBIDDEN');
  expect('  клиенту «👏» — нельзя', await code('POST', `/workouts/${w.id}/react`, ira.token, { reaction: '👏' }), 'FORBIDDEN');
  const feed = (await call('GET', '/coach/feed', coachToken)).data as Array<{ id: string; reaction: string | null; doneSets: number; tonnageKg: number }>;
  const item = feed.find((x) => x.id === w.id);
  expect('  тренер видит тренировку в ленте (подходы, тоннаж)', [item?.doneSets, item?.tonnageKg], [1, 400]);
  expect('  неизвестный значок — ошибка', await code('POST', `/workouts/${w.id}/react`, coachToken, { reaction: '🤡' }), 'BAD_REQUEST');
  const r1 = await call('POST', `/workouts/${w.id}/react`, coachToken, { reaction: '👏' });
  expect('  «👏» сохранено', [r1.code, (r1.data as { reaction?: string } | undefined)?.reaction], ['OK', '👏']);
  const again = (await call('GET', '/coach/feed', coachToken)).data as Array<{ id: string; reaction: string | null }>;
  expect('  и видно в ленте', again.find((x) => x.id === w.id)?.reaction, '👏');
  const r2 = await call('POST', `/workouts/${w.id}/react`, coachToken, { reaction: '🔥' });
  expect('  повтор — без второго сообщения', (r2.data as { sent?: boolean } | undefined)?.sent, false);
  // «💬» — пара слов тренера о тренировке
  expect('  клиенту «💬» — нельзя', await code('POST', `/workouts/${w.id}/comment`, ira.token, { text: 'Сам себя похвалю' }), 'FORBIDDEN');
  expect('  пустой комментарий — ошибка', await code('POST', `/workouts/${w.id}/comment`, coachToken, { text: '   ' }), 'BAD_REQUEST');
  const c1 = await call('POST', `/workouts/${w.id}/comment`, coachToken, { text: '  Хороший темп!  ' });
  expect('  «💬» сохранён без лишних пробелов', [c1.code, (c1.data as { comment?: string } | undefined)?.comment], ['OK', 'Хороший темп!']);
  const withComment = (await call('GET', '/coach/feed', coachToken)).data as Array<{ id: string; comment: string | null }>;
  expect('  и виден в ленте', withComment.find((x) => x.id === w.id)?.comment, 'Хороший темп!');
  const iraNotes = (await call('GET', `/clients/${ira.client.id}/notes`, ira.token)).data as Array<{ text: string; toClient?: boolean }> | undefined;
  expect('  клиент видит его у себя — «От тренера»', (iraNotes ?? []).some((n) => n.text.endsWith('Хороший темп!')), true);
  const t3 = await prisma.tenant.create({ data: { name: 'Чужой тренер' } });
  const u3 = await prisma.user.create({ data: { displayName: 'Чужой' } });
  await prisma.tenantMembership.create({ data: { tenantId: t3.id, userId: u3.id, role: 'owner', status: 'active' } });
  const tok3 = await issueToken({ userId: u3.id, tenantId: t3.id, role: 'owner' });
  expect('  чужой тренер — не найдено', await code('POST', `/workouts/${w.id}/react`, tok3, { reaction: '👏' }), 'WORKOUT_NOT_FOUND');
  expect('  чужому тренеру «💬» — не найдено', await code('POST', `/workouts/${w.id}/comment`, tok3, { text: 'Привет' }), 'WORKOUT_NOT_FOUND');
  expect('  в чужой ленте её нет', ((await call('GET', '/coach/feed', tok3)).data as Array<{ id: string }>).some((x) => x.id === w.id), false);
  await prisma.tenant.delete({ where: { id: t3.id } });
  await prisma.session.deleteMany({ where: { userId: { in: [u3.id, ira.user.id] } } });
  await prisma.user.delete({ where: { id: u3.id } });
  await prisma.workout.deleteMany({ where: { clientId: ira.client.id } });
  await prisma.client.delete({ where: { id: ira.client.id } });
  await prisma.tenantMembership.deleteMany({ where: { userId: ira.user.id } });
  await prisma.user.delete({ where: { id: ira.user.id } });
}

// Пауза (болею / травма / отпуск): себе — можно, соседу — нет; тренер своему клиенту — можно
console.log('пауза в тренировках:');
{
  const vera = await mkClient('Вера');
  const olga = await mkClient('Ольга');
  const put = (clientId: string, token: string, body: unknown) => call('PUT', `/clients/${clientId}/pause`, token, body);
  expect('  себе на неделю — можно', (await put(vera.client.id, vera.token, { reason: 'sick', days: 7 })).code, 'OK');
  const me = (await call('GET', `/clients/${vera.client.id}`, vera.token)).data as { pause?: { reason: string; until: string } | null };
  expect('  видно в карточке', me.pause?.reason, 'sick');
  expect('  соседке — нельзя', await code('PUT', `/clients/${olga.client.id}/pause`, vera.token, { reason: 'sick', days: 3 }), 'FORBIDDEN');
  expect('  без причины — ошибка', await code('PUT', `/clients/${vera.client.id}/pause`, vera.token, { days: 3 }), 'BAD_REQUEST');
  expect('  больше 60 дней — ошибка', await code('PUT', `/clients/${vera.client.id}/pause`, vera.token, { reason: 'vacation', days: 90 }), 'BAD_REQUEST');
  expect('  тренер своему клиенту — можно', (await put(olga.client.id, coachToken, { reason: 'vacation', days: 10 })).code, 'OK');
  const list = (await call('GET', '/clients', coachToken)).data as Array<{ id: string; pause?: { reason: string } | null }>;
  expect('  тренер видит паузу в списке', list.find((x) => x.id === olga.client.id)?.pause?.reason, 'vacation');
  expect('  «вернулась» снимает паузу', (await call('DELETE', `/clients/${vera.client.id}/pause`, vera.token)).code, 'OK');
  const after = (await call('GET', `/clients/${vera.client.id}`, vera.token)).data as { pause?: unknown };
  expect('  и в карточке её нет', after.pause ?? null, null);
  for (const x of [vera, olga]) {
    await prisma.session.deleteMany({ where: { userId: x.user.id } });
    await prisma.client.delete({ where: { id: x.client.id } });
    await prisma.tenantMembership.deleteMany({ where: { userId: x.user.id } });
    await prisma.user.delete({ where: { id: x.user.id } });
  }
}

// «Программа кончается» (как Due Soon у TrueCoach): осталось ≤ 3 тренировок после последнего сделанного дня
console.log('программа кончается:');
{
  const nina = await mkClient('Нина');
  await prisma.clientProgram.create({
    data: { tenantId: tenant.id, clientId: nina.client.id, templateKey: 'check', title: 'Проверка', plan: [{ week: 1, days: [{}, {}] }, { week: 2, days: [{}, {}] }] as object, meta: {} as object },
  });
  const { w } = await mkWorkout(tenant.id, coach.id, nina.client.id, 'completed');
  await prisma.workout.update({ where: { id: w.id }, data: { programWeek: 2, programDay: 1 } });
  const a = (await call('GET', '/analytics/coach', coachToken)).data as { endingPrograms?: Array<{ clientId: string; left: number }> };
  expect('  осталась одна тренировка из четырёх', a.endingPrograms?.find((x) => x.clientId === nina.client.id)?.left, 1);
  await prisma.workout.deleteMany({ where: { clientId: nina.client.id } });
  await prisma.clientProgram.deleteMany({ where: { clientId: nina.client.id } });
  await prisma.session.deleteMany({ where: { userId: nina.user.id } });
  await prisma.client.delete({ where: { id: nina.client.id } });
  await prisma.tenantMembership.deleteMany({ where: { userId: nina.user.id } });
  await prisma.user.delete({ where: { id: nina.user.id } });
}

// Вход из Telegram так, как его подписывает Telegram (ключ — наш ненастоящий токен бота)
const signedInitData = (user: { id: number; first_name: string }, startParam?: string) => {
  const p = new URLSearchParams({ auth_date: String(Math.floor(Date.now() / 1000)), user: JSON.stringify(user) });
  if (startParam) p.set('start_param', startParam);
  const check = [...p.entries()].map(([k, v]) => `${k}=${v}`).sort().join('\n');
  const secret = crypto.createHmac('sha256', 'WebAppData').update(process.env.TELEGRAM_BOT_TOKEN!).digest();
  p.set('hash', crypto.createHmac('sha256', secret).update(check).digest('hex'));
  return p.toString();
};
// Раньше два входа разом (мини-апп открыли дважды, вход совпал с /start у бота) оба не
// находили человека: один падал 500, а по приглашению у тренера появлялось две карточки
console.log('вход по приглашению — три запроса разом:');
{
  const { makeInviteCode } = await import('../src/telegram-bot.js');
  const tgId = String(700_000_000 + Math.floor(Math.random() * 90_000_000));
  const tgId2 = String(Number(tgId) + 1);
  const initData = signedInitData({ id: Number(tgId), first_name: 'Вера' }, makeInviteCode(coach.id));
  const logins = await Promise.all([1, 2, 3].map(() => call('POST', '/auth/telegram', '', { initData })));
  expect('  все три вошли клиентом', logins.map((l) => `${l.code}/${(l.data as { role?: string } | undefined)?.role}`), ['OK/client', 'OK/client', 'OK/client']);
  const users = await prisma.user.findMany({ where: { telegramUserId: tgId } });
  expect('  человек заведён один раз', users.length, 1);
  expect('  карточка у тренера одна', await prisma.client.count({ where: { tenantId: tenant.id, userId: users[0]?.id } }), 1);
  const bare = signedInitData({ id: Number(tgId2), first_name: 'Гость' });
  const guests = await Promise.all([1, 2].map(() => call('POST', '/auth/telegram', '', { initData: bare })));
  expect('  без приглашения — оба входа без ошибки', guests.map((g) => g.code), ['OK', 'OK']);
  await prisma.client.deleteMany({ where: { userId: { in: users.map((u) => u.id) } } });
  await prisma.user.deleteMany({ where: { telegramUserId: { in: [tgId, tgId2] } } });
}

await prisma.tenant.delete({ where: { id: tenant.id } });
await prisma.user.deleteMany({ where: { id: { in: [coachUser.id, anna.user.id, petr.user.id] } } });
await prisma.$disconnect();

console.log(failed === 0 ? '\nКлиент видит только свои данные.' : `\nНе сошлось: ${failed}`);
process.exit(failed === 0 ? 0 : 1);
