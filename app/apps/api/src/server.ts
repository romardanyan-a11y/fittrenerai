import Fastify from 'fastify';
import cors from '@fastify/cors';
import { prisma } from '@fit/db';
import {
  readinessStatus, averageReadiness, e1rm, fatigueStatusBand, computeReadiness,
} from '@fit/domain';
import { BASE_WEIGHTS, EXERCISE_ALIASES } from '@fit/shared/data';
import type { GenerateWorkoutRequest, MuscleReadiness, MuscleSlug } from '@fit/shared';
import { validateInitData, issueToken, registerEmail, loginEmail } from './auth.js';
import {
  parseTextAI, generateAI, generateDeterministic, aiLive,
} from './ai.js';
import { ok, fail, ctx } from './http.js';
import { checkAndCountUsage } from './entitlements.js';
import { registerBilling } from './billing.js';
import { registerTelegram } from './telegram-bot.js';

const PORT = Number(process.env.PORT ?? 8787);
const BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN ?? '';
const DEV = process.env.NODE_ENV !== 'production';

const app = Fastify({ logger: true });
await app.register(cors, { origin: true });

/* =============================== AUTH =============================== */
app.post('/auth/telegram', async (req) => {
  const { initData } = (req.body ?? {}) as { initData?: string };
  let tgId: string | null = null;
  let displayName = 'Тренер';

  if (initData && BOT_TOKEN) {
    const u = validateInitData(initData, BOT_TOKEN);
    if (!u) return fail('AUTH_INVALID', 'initData signature invalid');
    tgId = u.id;
    displayName = [u.firstName, u.lastName].filter(Boolean).join(' ') || u.username || 'Тренер';
  } else if (DEV) {
    tgId = '100200300'; // dev fallback → demo coach
    displayName = 'Илья Тренер';
  } else {
    return fail('AUTH_REQUIRED', 'initData required');
  }

  let user = await prisma.user.findUnique({ where: { telegramUserId: tgId } });
  if (!user) {
    user = await prisma.user.create({ data: { telegramUserId: tgId, displayName } });
  }
  let membership = await prisma.tenantMembership.findFirst({ where: { userId: user.id }, include: { tenant: true } });
  if (!membership) {
    const tenant = await prisma.tenant.create({ data: { name: `${displayName} · Тренинг`, type: 'solo_coach' } });
    membership = await prisma.tenantMembership.create({
      data: { tenantId: tenant.id, userId: user.id, role: 'owner', status: 'active' },
      include: { tenant: true },
    });
    await prisma.coachProfile.create({ data: { tenantId: tenant.id, userId: user.id } });
  }
  const token = issueToken({ userId: user.id, tenantId: membership.tenantId, role: membership.role });
  return ok({
    user: { id: user.id, displayName: user.displayName ?? displayName, telegramUserId: tgId },
    tenant: { id: membership.tenant.id, name: membership.tenant.name, type: membership.tenant.type },
    role: membership.role,
    sessionToken: token,
  });
});

/* ---- email/password (Web/PWA fallback, 05_API_SPEC) ---- */
app.post('/auth/register', async (req) => {
  const { email, password, displayName } = (req.body ?? {}) as { email?: string; password?: string; displayName?: string };
  if (!email || !password || password.length < 6) return fail('BAD_REQUEST', 'email + пароль (мин. 6 символов)');
  const r = await registerEmail(email, password, displayName);
  if (!r.ok) return fail(r.error, 'Email уже занят');
  const token = issueToken({ userId: r.user.id, tenantId: r.tenant.id, role: r.role });
  return ok({
    user: { id: r.user.id, displayName: r.user.displayName ?? email, telegramUserId: null },
    tenant: { id: r.tenant.id, name: r.tenant.name, type: r.tenant.type },
    role: r.role, sessionToken: token,
  });
});

app.post('/auth/login', async (req) => {
  const { email, password } = (req.body ?? {}) as { email?: string; password?: string };
  if (!email || !password) return fail('BAD_REQUEST', 'email + пароль');
  const r = await loginEmail(email, password);
  if (!r.ok) return fail(r.error, 'Неверные учётные данные');
  const token = issueToken({ userId: r.user.id, tenantId: r.tenant.id, role: r.role });
  return ok({
    user: { id: r.user.id, displayName: r.user.displayName ?? email, telegramUserId: r.user.telegramUserId },
    tenant: { id: r.tenant.id, name: r.tenant.name, type: r.tenant.type },
    role: r.role, sessionToken: token,
  });
});

/* =============================== helpers =============================== */
async function readinessDto(tenantId: string, clientId: string) {
  const groups = await prisma.muscleGroup.findMany();
  const scores = await prisma.readinessScore.findMany({ where: { tenantId, clientId } });
  const byMuscle = new Map(scores.map((s) => [s.muscleGroupId, Number(s.score)]));
  return groups.map((g): MuscleReadiness => {
    const score = byMuscle.has(g.id) ? byMuscle.get(g.id)! : null;
    return { muscle: g.slug as MuscleSlug, score, status: readinessStatus(score) };
  });
}

async function clientDto(tenantId: string, c: { id: string; fullName: string; sex: string | null; currentWeightKg: unknown; experienceLevel: string | null; primaryGoal: string | null; environment: string | null; status: string }) {
  const r = await prisma.readinessScore.findMany({ where: { tenantId, clientId: c.id } });
  const avg = averageReadiness(r.map((x) => Number(x.score)));
  return {
    id: c.id, fullName: c.fullName, sex: c.sex,
    currentWeightKg: c.currentWeightKg ? Number(c.currentWeightKg) : null,
    experienceLevel: c.experienceLevel, primaryGoal: c.primaryGoal, environment: c.environment,
    status: c.status, avgReadiness: avg, lastVisit: '', todayWorkouts: 0,
  };
}

/* =============================== CLIENTS =============================== */
app.get('/clients', async (req) => {
  const c = ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
  const { search } = req.query as { search?: string };
  const clients = await prisma.client.findMany({
    where: { tenantId: c.tenantId, status: 'active', ...(search ? { fullName: { contains: search, mode: 'insensitive' } } : {}) },
    orderBy: { createdAt: 'desc' },
  });
  return ok(await Promise.all(clients.map((x) => clientDto(c.tenantId, x))));
});

app.get('/clients/:id', async (req) => {
  const c = ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
  const { id } = req.params as { id: string };
  const cl = await prisma.client.findFirst({ where: { id, tenantId: c.tenantId } });
  if (!cl) return fail('CLIENT_NOT_FOUND', 'not found');
  return ok(await clientDto(c.tenantId, cl));
});

app.post('/clients', async (req) => {
  const c = ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
  // entitlement check: max_clients (ADR-007)
  const sub = await prisma.subscription.findFirst({ where: { tenantId: c.tenantId, status: 'active' } });
  const plan = await prisma.plan.findUnique({ where: { code: sub?.planCode ?? 'start' }, include: { entitlements: true } });
  const maxClients = Number(plan?.entitlements.find((e) => e.key === 'max_clients')?.value ?? 2);
  const count = await prisma.client.count({ where: { tenantId: c.tenantId, status: 'active' } });
  if (count >= maxClients) return fail('LIMIT_REACHED', `Достигнут лимit тарифа (${maxClients}). Обновите план.`);

  const coach = await prisma.coachProfile.findFirst({ where: { tenantId: c.tenantId } });
  const body = req.body as Record<string, unknown>;
  const created = await prisma.client.create({
    data: {
      tenantId: c.tenantId, coachId: coach!.id, fullName: String(body.fullName ?? 'Без имени'),
      sex: (body.sex as string) ?? null, experienceLevel: (body.experienceLevel as string) ?? null,
      primaryGoal: (body.primaryGoal as string) ?? null,
      currentWeightKg: body.currentWeightKg != null ? Number(body.currentWeightKg) : null,
      environment: (body.environment as string) ?? null, notes: (body.notes as string) ?? null,
    },
  });
  return ok(await clientDto(c.tenantId, created));
});

app.patch('/clients/:id', async (req) => {
  const c = ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
  const { id } = req.params as { id: string };
  const body = req.body as Record<string, unknown>;
  const data: Record<string, unknown> = {};
  for (const k of ['fullName', 'sex', 'experienceLevel', 'primaryGoal', 'environment', 'notes'] as const) {
    if (body[k] !== undefined) data[k] = body[k];
  }
  if (body.currentWeightKg !== undefined) data.currentWeightKg = Number(body.currentWeightKg);
  await prisma.client.updateMany({ where: { id, tenantId: c.tenantId }, data });
  const cl = await prisma.client.findFirst({ where: { id, tenantId: c.tenantId } });
  return ok(await clientDto(c.tenantId, cl!));
});

app.get('/clients/:id/constraints', async (req) => {
  const c = ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
  const { id } = req.params as { id: string };
  const list = await prisma.clientConstraint.findMany({ where: { tenantId: c.tenantId, clientId: id, active: true } });
  return ok(list.map((x) => ({ id: x.id, type: x.type, bodyPart: x.bodyPart, description: x.description, severity: x.severity, active: x.active })));
});

app.get('/clients/:id/readiness', async (req) => {
  const c = ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
  const { id } = req.params as { id: string };
  return ok(await readinessDto(c.tenantId, id));
});

app.get('/clients/:id/measurements', async (req) => {
  const c = ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
  const { id } = req.params as { id: string };
  const list = await prisma.bodyMeasurement.findMany({ where: { tenantId: c.tenantId, clientId: id }, orderBy: { measuredAt: 'desc' } });
  return ok(list.map((m) => ({
    id: m.id, measuredAt: m.measuredAt.toISOString().slice(0, 10),
    weightKg: m.weightKg ? Number(m.weightKg) : null, chestCm: m.chestCm ? Number(m.chestCm) : null,
    waistCm: m.waistCm ? Number(m.waistCm) : null, armCm: m.armCm ? Number(m.armCm) : null, thighCm: m.thighCm ? Number(m.thighCm) : null,
  })));
});

app.post('/clients/:id/measurements', async (req) => {
  const c = ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
  const { id } = req.params as { id: string };
  const b = req.body as Record<string, unknown>;
  await prisma.bodyMeasurement.create({
    data: {
      tenantId: c.tenantId, clientId: id, measuredAt: new Date(String(b.measuredAt ?? new Date().toISOString())),
      weightKg: b.weightKg != null ? Number(b.weightKg) : null, chestCm: b.chestCm != null ? Number(b.chestCm) : null,
      waistCm: b.waistCm != null ? Number(b.waistCm) : null, armCm: b.armCm != null ? Number(b.armCm) : null,
      thighCm: b.thighCm != null ? Number(b.thighCm) : null,
    },
  });
  if (b.weightKg != null) await prisma.client.update({ where: { id }, data: { currentWeightKg: Number(b.weightKg) } });
  const list = await prisma.bodyMeasurement.findMany({ where: { tenantId: c.tenantId, clientId: id }, orderBy: { measuredAt: 'desc' } });
  return ok(list.map((m) => ({ id: m.id, measuredAt: m.measuredAt.toISOString().slice(0, 10), weightKg: m.weightKg ? Number(m.weightKg) : null, chestCm: m.chestCm ? Number(m.chestCm) : null, waistCm: m.waistCm ? Number(m.waistCm) : null, armCm: m.armCm ? Number(m.armCm) : null, thighCm: m.thighCm ? Number(m.thighCm) : null })));
});

/* =============================== EXERCISES =============================== */
app.get('/exercises/search', async (req) => {
  const { q, category } = req.query as { q?: string; category?: string };
  const exs = await prisma.exercise.findMany({
    where: q ? { OR: [{ nameRu: { contains: q, mode: 'insensitive' } }, { nameEn: { contains: q, mode: 'insensitive' } }] } : {},
    include: { muscles: { include: { muscleGroup: true } }, media: true },
    take: 200,
  });
  const mapped = exs.map((e) => ({
    id: e.id, slug: e.slug, nameRu: e.nameRu, nameEn: e.nameEn, movementType: e.movementType,
    equipment: e.equipment,
    primaryMuscles: e.muscles.filter((m) => m.involvement === 'primary').map((m) => m.muscleGroup.slug),
    secondaryMuscles: e.muscles.filter((m) => m.involvement === 'secondary').map((m) => m.muscleGroup.slug),
    category: categoryOf(e.muscles.filter((m) => m.involvement === 'primary').map((m) => m.muscleGroup.slug)),
    mediaId: e.media[0]?.externalUrl?.match(/\/(\d+)\.gif/)?.[1] ?? null,
  }));
  return ok(category && category !== 'Все' ? mapped.filter((m) => m.category === category) : mapped);
});

app.get('/exercises/:id/history', async (req) => {
  const { id } = req.params as { id: string };
  const base = BASE_WEIGHTS[id] ?? 20;
  const last = [{ date: '20.06', weight: base, reps: 8 }, { date: '13.06', weight: Math.max(0, base - 2.5), reps: 8 }];
  return ok({
    timesPerformed: 4, bestE1rm: base > 0 ? Math.round(e1rm(base, 8)) : null,
    lastPerformances: last.map((l) => ({ ...l, e1rm: Math.round(e1rm(l.weight, l.reps)) })),
  });
});

/* =============================== WORKOUTS =============================== */
app.post('/clients/:id/workouts', async (req) => {
  const c = ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
  const { id } = req.params as { id: string };
  const coach = await prisma.coachProfile.findFirst({ where: { tenantId: c.tenantId } });
  const w = await prisma.workout.create({
    data: { tenantId: c.tenantId, clientId: id, coachId: coach!.id, title: 'Новая тренировка', status: 'in_progress', startedAt: new Date(), source: 'manual' },
  });
  return ok({ id: w.id, clientId: id, title: w.title, status: w.status, startedAt: w.startedAt?.toISOString() ?? null, completedAt: null, exercises: [] });
});

app.post('/workouts/:id/complete', async (req) => {
  const c = ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
  const { id } = req.params as { id: string };
  const w = await prisma.workout.findFirst({ where: { id, tenantId: c.tenantId }, include: { exercises: { include: { exercise: { include: { muscles: { include: { muscleGroup: true } } } }, sets: true } } } });
  if (!w) return fail('WORKOUT_NOT_FOUND', 'not found');
  await prisma.workout.update({ where: { id }, data: { status: 'completed', completedAt: new Date() } });

  // recompute readiness from completed sets (06_AI_SYSTEM_SPEC)
  const fatigueSets = w.exercises.flatMap((we) =>
    we.sets.filter((s) => s.completed).map((s) => ({
      contributions: Object.fromEntries(we.exercise.muscles.map((m) => [m.muscleGroup.slug, Number(m.contribution)])),
      rpe: s.rpe ? Number(s.rpe) : null, daysSince: 0,
    })),
  );
  const readiness = computeReadiness(fatigueSets);
  const groups = await prisma.muscleGroup.findMany();
  for (const [slug, score] of Object.entries(readiness)) {
    const g = groups.find((x) => x.slug === slug);
    if (g) {
      await prisma.readinessScore.create({ data: { tenantId: c.tenantId, clientId: w.clientId, muscleGroupId: g.id, score, status: fatigueStatusBand(score) } });
    }
  }
  return ok({ ok: true });
});

/* =============================== AI =============================== */
app.post('/ai/parse-workout-text', async (req) => {
  const c = ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
  const usage = await checkAndCountUsage(c.tenantId, 'ai_text_parse_count', 'ai_text_parse_monthly_limit');
  if (!usage.allowed) return fail('LIMIT_REACHED', `Лимит AI-парсинга исчерпан (${usage.limit}/мес). Обновите тариф.`);
  const { clientId, text } = req.body as { clientId: string; text: string };
  const aliasMap = new Map(Object.entries(EXERCISE_ALIASES));
  const parsed = await parseTextAI(text, aliasMap, { recent: [] });
  await prisma.parsedWorkoutInput.create({ data: { tenantId: c.tenantId, clientId, rawText: text, parsedJson: parsed, confirmedByUser: false } });
  return ok(parsed);
});

app.post('/ai/generate-workout', async (req) => {
  const c = ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
  const usage = await checkAndCountUsage(c.tenantId, 'ai_workout_gen_count', 'ai_workout_generation_monthly_limit');
  if (!usage.allowed) return fail('LIMIT_REACHED', `Лимит AI-генерации исчерпан (${usage.limit}/мес). Обновите тариф.`);
  const body = req.body as GenerateWorkoutRequest;
  const readiness = await readinessDto(c.tenantId, body.clientId);
  const exs = await prisma.exercise.findMany({ include: { muscles: { include: { muscleGroup: true } } }, take: 60 });
  const candidates = exs.map((e) => ({
    id: e.id, slug: e.slug, nameRu: e.nameRu, nameEn: e.nameEn, movementType: e.movementType, equipment: e.equipment,
    primaryMuscles: e.muscles.filter((m) => m.involvement === 'primary').map((m) => m.muscleGroup.slug),
    secondaryMuscles: [] as string[], category: '', mediaId: null,
    baseWeight: BASE_WEIGHTS[e.id] ?? 20,
  })) as never[];
  const result = body.mode === 'week'
    ? generateDeterministic({ ...body, mode: 'single' }, readiness, candidates) // simple: single-day engine; week composition lives in UI/mock
    : await generateAI(body, readiness, candidates);
  await prisma.aiRequest.create({ data: { tenantId: c.tenantId, clientId: body.clientId, type: 'generate_workout', status: 'ok', model: aiLive ? 'claude' : 'deterministic' } });
  return ok(result);
});

/* =============================== BILLING + TELEGRAM (modules) =============================== */
registerBilling(app);
registerTelegram(app);

app.get('/health', async () => ok({ status: 'up', aiLive }));

function categoryOf(primary: string[]): string {
  const s = primary[0] ?? '';
  if (['chest'].includes(s)) return 'Грудь';
  if (['back', 'lats', 'traps', 'lower_back'].includes(s)) return 'Спина';
  if (['quads', 'hamstrings', 'glutes', 'calves', 'adductors', 'abductors'].includes(s)) return 'Ноги';
  if (['shoulders', 'front_delts', 'side_delts', 'rear_delts'].includes(s)) return 'Плечи';
  if (['biceps', 'triceps', 'forearms'].includes(s)) return 'Руки';
  return 'Кор';
}

app.listen({ port: PORT, host: '0.0.0.0' }).then(() => {
  app.log.info(`FitTrenerAI API on :${PORT} (AI ${aiLive ? 'live: Claude' : 'fallback: deterministic'})`);
});
