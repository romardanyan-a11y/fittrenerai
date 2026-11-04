import type { FastifyInstance } from 'fastify';
import { prisma } from '@fit/db';
import { SELF_TENANT } from '@fit/shared';
import { weekReview, reviewWeekStart, type MomentumWorkout, type WeekReview } from '@fit/domain';
import { ok, fail, ctx, type Ctx } from './http.js';
import { localDate, addDays } from './time.js';
import { validTimeZone } from './program-schedule.js';
import { pausesOf } from './pauses.js';
import { weekReviewAI, aiLive, type AiCallMeta } from './ai.js';
import { checkAndCountUsage, refundUsage, usageThisMonth, planForTenant } from './entitlements.js';

/**
 * «Итоги недели» в приложении для того, кто занимается сам (22.10.2026, docs/SELF_PRO_STRATEGY.md).
 * Цифры и советы — правилами (domain weekReview), бесплатно всем; разбор ИИ-тренера — по
 * лимиту тарифа (бесплатно один в месяц, в Setly Pro — каждую неделю) и один на неделю:
 * открыл ещё раз — тот же текст из базы, лимит не тратится.
 * Воскресное сообщение бота «Итоги недели» (recaps.ts) ведёт сюда (/me?week=1).
 */

const METRIC = 'ai_week_review_count';
const LIMIT_KEY = 'ai_week_review_monthly_limit';
const MONDAY_RE = /^\d{4}-\d{2}-\d{2}$/;

async function selfClient(c: Ctx, id: string) {
  const client = await prisma.client.findFirst({
    where: { id, tenantId: c.tenantId },
    select: { id: true, fullName: true, primaryGoal: true, pauses: true, timeZone: true, tenant: { select: { type: true } } },
  });
  if (!client) return { error: fail('CLIENT_NOT_FOUND', 'not found') };
  // у клиента тренера неделю разбирает тренер (отчёт за неделю, weekly-reports.ts)
  if (client.tenant.type !== SELF_TENANT) return { error: fail('FORBIDDEN', 'итоги недели — для тех, кто занимается сам') };
  return { client };
}

/** Тренировки за 6 недель до конца разбираемой (для «встало» нужно 4+ тренировки упражнения). */
async function reviewFor(tenantId: string, clientId: string, weekStart: string, pauses: unknown): Promise<WeekReview | null> {
  const since = new Date(`${addDays(weekStart, -36)}T00:00:00Z`);
  const until = new Date(`${addDays(weekStart, 8)}T00:00:00Z`);
  const [rows, program] = await Promise.all([
    prisma.workout.findMany({
      where: { tenantId, clientId, status: 'completed', completedAt: { gte: since, lt: until } },
      select: {
        completedAt: true,
        exercises: { select: { exerciseId: true, exercise: { select: { nameRu: true } }, sets: { where: { setType: { not: 'warmup' } }, select: { actualWeightKg: true, actualReps: true, completed: true } } } },
      },
    }),
    prisma.clientProgram.findFirst({ where: { tenantId, clientId }, select: { plan: true, meta: true } }),
  ]);
  const list: MomentumWorkout[] = rows.map((w) => ({
    date: localDate(w.completedAt!),
    exercises: w.exercises.map((e) => ({
      exerciseId: e.exerciseId, name: e.exercise.nameRu,
      sets: e.sets.map((s) => ({ weight: Number(s.actualWeightKg ?? 0), reps: s.actualReps ?? 0, done: s.completed })),
    })),
  }));
  // цель недели — как у «Импульса»: из программы, без программы — 3 тренировки
  const meta = program?.meta as { daysPerWeek?: number } | null | undefined;
  const plan = program?.plan as { days: unknown[] }[] | undefined;
  const goal = meta?.daysPerWeek ?? plan?.[0]?.days.length ?? 3;
  return weekReview(list, weekStart, goal, pausesOf(pauses));
}

function weekOf(raw: unknown, tz: string): string {
  const today = localDate(new Date(), tz);
  const want = typeof raw === 'string' && MONDAY_RE.test(raw) ? raw : null;
  // своя неделя — только понедельник и не в будущем; иначе — какую разбираем сегодня
  if (want && new Date(`${want}T12:00:00Z`).getUTCDay() === 1 && want <= today) return want;
  return reviewWeekStart(today);
}

export function registerWeekReview(app: FastifyInstance) {
  app.get('/clients/:id/week-review', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    const { id } = req.params as { id: string };
    const r = await selfClient(c, id); if ('error' in r) return r.error;
    const weekStart = weekOf((req.query as { week?: string }).week, validTimeZone(r.client.timeZone));
    const [review, saved, usage, plan] = await Promise.all([
      reviewFor(c.tenantId, id, weekStart, r.client.pauses),
      prisma.weekAiReview.findUnique({ where: { clientId_weekStart: { clientId: id, weekStart } }, select: { text: true, createdAt: true } }),
      usageThisMonth(c.tenantId, METRIC, LIMIT_KEY),
      planForTenant(c.tenantId),
    ]);
    return ok({
      weekStart,
      review,
      ai: saved ? { text: saved.text, at: saved.createdAt.toISOString() } : null,
      // сколько разборов ИИ осталось в этом месяце; null — без ограничения
      aiLeft: usage.limit < 0 ? null : Math.max(0, usage.limit - usage.used),
      aiAvailable: aiLive,
      // кончились разборы на Pro — предлагать Pro нечего, только «новые с 1-го числа»
      pro: plan.grace || plan.code === 'self_pro',
    });
  });

  app.post('/clients/:id/week-review/ai', { config: { rateLimit: { max: 6, timeWindow: '1 minute' } } }, async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    const { id } = req.params as { id: string };
    const r = await selfClient(c, id); if ('error' in r) return r.error;
    const weekStart = weekOf((req.body as { weekStart?: string } | null)?.weekStart, validTimeZone(r.client.timeZone));
    const saved = await prisma.weekAiReview.findUnique({ where: { clientId_weekStart: { clientId: id, weekStart } } });
    if (saved) return ok({ text: saved.text, at: saved.createdAt.toISOString() });
    const review = await reviewFor(c.tenantId, id, weekStart, r.client.pauses);
    if (!review) return fail('BAD_REQUEST', 'за эту неделю разбирать нечего');
    if (!aiLive) return fail('AI_UNAVAILABLE', 'ИИ-тренер сейчас недоступен');

    const usage = await checkAndCountUsage(c.tenantId, METRIC, LIMIT_KEY);
    if (!usage.allowed) return fail('LIMIT_REACHED', `Разборы недели на этот месяц закончились (${usage.limit}). Новые — с 1-го числа.`);

    // самочувствие недели — средним: сон и силы объясняют застой лучше, чем веса
    const checks = await prisma.dailyCheckIn.findMany({
      where: { tenantId: c.tenantId, clientId: id, date: { gte: new Date(`${weekStart}T00:00:00Z`), lt: new Date(`${addDays(weekStart, 7)}T00:00:00Z`) } },
      select: { sleepQuality: true, energy: true, soreness: true },
    });
    const avg = (k: 'sleepQuality' | 'energy' | 'soreness') => (checks.length ? Math.round((checks.reduce((t, x) => t + x[k], 0) / checks.length) * 10) / 10 : null);
    const meta: AiCallMeta = {};
    const t0 = Date.now();
    const text = await weekReviewAI({
      name: r.client.fullName.split(' ')[0] ?? r.client.fullName,
      goal: r.client.primaryGoal,
      review,
      feel: checks.length ? { sleep: avg('sleepQuality'), energy: avg('energy'), muscles: avg('soreness') } : null,
    }, meta);
    void prisma.aiRequest.create({
      data: {
        tenantId: c.tenantId, userId: c.userId, clientId: id, type: 'week_review', status: text ? 'ok' : 'error',
        model: meta.model ?? `rules(${meta.fallback ?? 'none'})`, latencyMs: Date.now() - t0, tokenUsage: meta.usage as object | undefined,
      },
    }).catch(() => undefined);
    if (!text) {
      // сбой модели — лимит не тратим
      await refundUsage(c.tenantId, METRIC);
      return fail('AI_UNAVAILABLE', 'ИИ-тренер сейчас недоступен — советы ниже посчитаны по твоим тренировкам');
    }
    // два касания подряд — второй получит тот же разбор, а не ошибку уникальности
    const row = await prisma.weekAiReview.upsert({
      where: { clientId_weekStart: { clientId: id, weekStart } },
      update: {},
      create: { tenantId: c.tenantId, clientId: id, weekStart, text, model: meta.model ?? null },
    });
    return ok({ text: row.text, at: row.createdAt.toISOString() });
  });
}
