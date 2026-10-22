/**
 * «Итоги недели» для занимающегося сам (week-review.ts) на живой базе:
 *  - цифры и советы правилами приходят всем;
 *  - разбор ИИ: бесплатно один в месяц, второй — LIMIT_REACHED; повторное открытие — тот же текст
 *    из базы, без нового вызова модели и без траты лимита;
 *  - сбой модели — лимит возвращается;
 *  - клиенту тренера итоги недели не положены (FORBIDDEN).
 *
 *   DATABASE_URL=postgresql://... pnpm --filter @fit/api exec tsx scripts/check-week-review.ts
 *
 * Модель подменена (http://ai.fake), наружу ничего не уходит.
 * ⚠️ Скрипт создаёт и удаляет свои записи — не запускайте на боевой базе.
 */
import Fastify from 'fastify';
import { prisma } from '@fit/db';

type Json = Record<string, unknown>;
const ai: Json[] = [];
let aiFails = false;
const realFetch = globalThis.fetch;
globalThis.fetch = (async (url: Parameters<typeof realFetch>[0], init?: RequestInit) => {
  if (String(url).startsWith('http://ai.fake')) {
    ai.push(JSON.parse(String(init?.body ?? '{}')) as Json);
    if (aiFails) return new Response('{"error":"boom"}', { status: 500, headers: { 'content-type': 'application/json' } });
    return new Response(JSON.stringify({
      choices: [{ message: { content: JSON.stringify({ draft: 'Три тренировки из трёх и +5 кг в жиме — отличная неделя. На этой держи тот же ритм.' }) } }],
      usage: { prompt_tokens: 700, completion_tokens: 90 },
    }), { headers: { 'content-type': 'application/json' } });
  }
  return realFetch(url, init);
}) as typeof fetch;
process.env.ANTHROPIC_API_KEY = 'fake-key';
process.env.ANTHROPIC_BASE_URL = 'http://ai.fake';
process.env.AI_MODEL = 'gemini-2.5-flash';
// оплата не подключена → льготный режим отдал бы лимиты Pro; проверяем бесплатный — подпиской нет,
// поэтому ключи ЮKassa делаем «настоящими» только для расчёта тарифа
process.env.YOOKASSA_SHOP_ID = 'test-shop';
process.env.YOOKASSA_SECRET_KEY = 'test-secret';

const { registerWeekReview } = await import('../src/week-review.js');
const { issueToken } = await import('../src/auth.js');
const { reviewWeekStart } = await import('@fit/domain');
const { localDate, addDays } = await import('../src/time.js');

const app = Fastify();
registerWeekReview(app);
await app.ready();

let failed = 0;
const expect = (label: string, actual: unknown, want: unknown) => {
  const okk = JSON.stringify(actual) === JSON.stringify(want);
  if (!okk) failed += 1;
  console.log(`  ${okk ? '✓' : '✗'} ${label}: ${JSON.stringify(actual)}${okk ? '' : ` (ожидали ${JSON.stringify(want)})`}`);
};

const tag = `wr-${Date.now()}`;
const tenants: string[] = [];
const users: string[] = [];
let exerciseId = '';
try {
  const ex = await prisma.exercise.create({ data: { slug: `${tag}-bench`, nameRu: 'Жим лёжа', nameEn: 'Bench press' } });
  exerciseId = ex.id;
  const mk = async (type: string, k: string) => {
    const u = await prisma.user.create({ data: { displayName: `Тест ${k}`, telegramUserId: `${tag}-${k}` } });
    users.push(u.id);
    const t = await prisma.tenant.create({ data: { name: `${tag}-${k}`, type } });
    tenants.push(t.id);
    await prisma.tenantMembership.create({ data: { tenantId: t.id, userId: u.id, role: 'owner', status: 'active' } });
    const coach = await prisma.coachProfile.create({ data: { tenantId: t.id, userId: u.id } });
    const client = await prisma.client.create({ data: { tenantId: t.id, coachId: coach.id, userId: u.id, fullName: 'Анна Тест', primaryGoal: 'сила' } });
    // пробные 14 дней Setly Pro уже были и кончились — проверяем бесплатный тариф (иначе лимит — 6)
    if (type === 'self') await prisma.subscription.create({ data: { tenantId: t.id, planCode: 'self_pro', status: 'canceled', provider: 'trial', currentPeriodStart: new Date(Date.now() - 20 * 86_400_000), currentPeriodEnd: new Date(Date.now() - 6 * 86_400_000) } });
    const token = await issueToken({ userId: u.id, tenantId: t.id, role: type === 'self' ? 'client' : 'owner' });
    return { tenantId: t.id, coachId: coach.id, clientId: client.id, token };
  };
  const self = await mk('self', 'self');
  const coach = await mk('solo_coach', 'coach');

  // неделя для разбора и тренировки: 4 недели назад жим 60, на неделе — 65 / 62,5 / 60
  const week = reviewWeekStart(localDate(new Date()));
  const addWorkout = async (date: string, weight: number) => {
    const w = await prisma.workout.create({ data: { tenantId: self.tenantId, clientId: self.clientId, coachId: self.coachId, status: 'completed', completedAt: new Date(`${date}T15:00:00Z`), title: 'Верх' } });
    const we = await prisma.workoutExercise.create({ data: { tenantId: self.tenantId, workoutId: w.id, exerciseId, orderIndex: 0 } });
    for (let i = 0; i < 2; i += 1) {
      await prisma.workoutSet.create({ data: { tenantId: self.tenantId, workoutExerciseId: we.id, setIndex: i, actualWeightKg: weight, actualReps: 8, completed: true } });
    }
  };
  await addWorkout(addDays(week, -14), 60);
  await addWorkout(addDays(week, 0), 65);
  await addWorkout(addDays(week, 2), 62.5);
  await addWorkout(addDays(week, 4), 60);

  const get = (who: { clientId: string; token: string }) => app.inject({ method: 'GET', url: `/clients/${who.clientId}/week-review`, headers: { authorization: `Bearer ${who.token}` } }).then((r) => r.json() as Json);
  const askAi = (who: { clientId: string; token: string }, weekStart = week) => app.inject({ method: 'POST', url: `/clients/${who.clientId}/week-review/ai`, headers: { authorization: `Bearer ${who.token}` }, payload: { weekStart } }).then((r) => r.json() as Json);

  console.log('цифры и советы:');
  const g = (await get(self)).data as { weekStart: string; review: { workouts: number; goal: number; gains: { name: string }[]; tips: string[] }; ai: unknown; aiLeft: number };
  expect('неделя — та, что разбираем сегодня', g.weekStart, week);
  expect('3 тренировки из 3 по умолчанию', [g.review.workouts, g.review.goal], [3, 3]);
  expect('жим вырос', g.review.gains.map((x) => x.name), ['Жим лёжа']);
  expect('есть совет', g.review.tips.length > 0, true);
  expect('разбора ИИ ещё нет, бесплатно остался 1, не Pro', [g.ai, g.aiLeft, (g as unknown as { pro: boolean }).pro], [null, 1, false]);

  console.log('разбор ИИ:');
  const a1 = await askAi(self);
  expect('разбор пришёл', typeof (a1.data as Json | undefined)?.text, 'string');
  expect('модель позвали один раз', ai.length, 1);
  const a2 = await askAi(self);
  expect('повторно — тот же текст, модель не зовём', [(a2.data as Json).text === (a1.data as Json).text, ai.length], [true, 1]);
  const g2 = (await get(self)).data as { ai: { text: string } | null; aiLeft: number };
  expect('в итогах — сохранённый разбор, лимит потрачен', [!!g2.ai, g2.aiLeft], [true, 0]);

  console.log('лимит:');
  const prevWeek = addDays(week, -7);
  const a3 = await askAi(self, prevWeek);
  expect('второй разбор в месяц на бесплатном — лимит', (a3.error as Json | undefined)?.code, 'LIMIT_REACHED');

  console.log('сбой модели:');
  await prisma.usageCounter.deleteMany({ where: { tenantId: self.tenantId } });
  aiFails = true;
  const a4 = await askAi(self, prevWeek);
  expect('сбой — понятная ошибка', (a4.error as Json | undefined)?.code, 'AI_UNAVAILABLE');
  const used = await prisma.usageCounter.findFirst({ where: { tenantId: self.tenantId, metric: 'ai_week_review_count' } });
  expect('лимит вернулся', used?.value ?? 0, 0);
  aiFails = false;

  console.log('клиент тренера:');
  const c1 = await get(coach);
  expect('итоги недели — только тем, кто сам', (c1.error as Json | undefined)?.code, 'FORBIDDEN');
} finally {
  await prisma.weekAiReview.deleteMany({ where: { tenantId: { in: tenants } } });
  await prisma.subscription.deleteMany({ where: { tenantId: { in: tenants } } });
  await prisma.aiRequest.deleteMany({ where: { tenantId: { in: tenants } } });
  await prisma.usageCounter.deleteMany({ where: { tenantId: { in: tenants } } });
  await prisma.productEvent.deleteMany({ where: { tenantId: { in: tenants } } });
  await prisma.workoutSet.deleteMany({ where: { tenantId: { in: tenants } } });
  await prisma.workoutExercise.deleteMany({ where: { tenantId: { in: tenants } } });
  await prisma.workout.deleteMany({ where: { tenantId: { in: tenants } } });
  await prisma.client.deleteMany({ where: { tenantId: { in: tenants } } });
  await prisma.coachProfile.deleteMany({ where: { tenantId: { in: tenants } } });
  await prisma.session.deleteMany({ where: { userId: { in: users } } });
  await prisma.tenantMembership.deleteMany({ where: { tenantId: { in: tenants } } });
  await prisma.tenant.deleteMany({ where: { id: { in: tenants } } });
  await prisma.user.deleteMany({ where: { id: { in: users } } });
  if (exerciseId) await prisma.exercise.delete({ where: { id: exerciseId } }).catch(() => undefined);
  await app.close();
  await prisma.$disconnect();
}
console.log(failed ? `\nОшибок: ${failed}` : '\nИтоги недели работают как задумано.');
process.exit(failed ? 1 : 0);
