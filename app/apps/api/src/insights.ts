import type { FastifyInstance, FastifyRequest } from 'fastify';
import { prisma } from '@fit/db';
import { dayNumber, goalFromText, muscleShares, refineMuscles, type EnergyGoal, type PrescriptionLevel } from '@fit/domain';
import { canAccessClient, ctx, fail, ok, type Ctx } from './http.js';
import { validTimeZone } from './program-schedule.js';
import { addDays, localDate, localDayRange } from './time.js';

/**
 * Сырьё для карточек «Прогресса» и «Питания»: еда по дням за 4 недели и подходы по мышцам.
 * Сами выводы («твой расход», «не хватает спины») считает домен на экране, одной и той же
 * функцией и здесь, и в демо: сервер отдаёт только то, чего у экрана нет.
 */
export interface ClientInsights {
  /** сегодня по часам телефона, YYYY-MM-DD */
  today: string;
  goal: EnergyGoal;
  level: PrescriptionLevel;
  /** съедено по дням за 28 дней, дней без записей нет */
  foodDays: Array<{ date: string; kcal: number }>;
  /** подходы по мышцам за 4 недели, старые первыми; неделя — 7 дней от сегодня назад */
  muscleWeeks: Array<Record<string, number>>;
}

const WINDOW_DAYS = 28;
const WEEKS = 4;
const round2 = (x: number) => Math.round(x * 100) / 100;

/** Съеденное по местным дням: ужин в 23:30 не должен уехать на завтра из-за UTC. */
export function foodByDay(entries: ReadonlyArray<{ kcal: number; loggedAt: Date }>, tz: string): ClientInsights['foodDays'] {
  const byDate = new Map<string, number>();
  for (const e of entries) {
    const date = localDate(e.loggedAt, tz);
    byDate.set(date, (byDate.get(date) ?? 0) + e.kcal);
  }
  return [...byDate.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([date, kcal]) => ({ date, kcal }));
}

/**
 * Рабочие подходы по неделям. Неделя отсчитывается от сегодня, а не от понедельника:
 * иначе в понедельник утром идущая неделя пуста и средняя за месяц занижена.
 */
export function muscleWeeksOf(
  sets: ReadonlyArray<{ completedAt: Date; setType: string; shares: Record<string, number> }>,
  today: string,
  tz: string,
): ClientInsights['muscleWeeks'] {
  const now = dayNumber(today);
  const weeks: Array<Record<string, number>> = Array.from({ length: WEEKS }, () => ({}));
  if (now == null) return weeks;
  for (const s of sets) {
    if (s.setType === 'warmup') continue;
    const day = dayNumber(localDate(s.completedAt, tz));
    if (day == null) continue;
    const ago = Math.floor((now - day) / 7);
    if (ago < 0 || ago >= WEEKS) continue;
    const week = weeks[WEEKS - 1 - ago]!;
    for (const [muscle, share] of Object.entries(s.shares)) week[muscle] = round2((week[muscle] ?? 0) + share);
  }
  return weeks;
}

const energyGoal = (primaryGoal: string | null): EnergyGoal => {
  const goal = goalFromText(primaryGoal);
  return goal === 'loss' ? 'lose' : goal === 'gain' ? 'gain' : 'keep';
};

async function loadInsights(tenantId: string, clientId: string, tz: string): Promise<ClientInsights | null> {
  const client = await prisma.client.findFirst({
    where: { id: clientId, tenantId },
    select: { primaryGoal: true, experienceLevel: true },
  });
  if (!client) return null;
  const today = localDate(new Date(), tz);
  const since = localDayRange(addDays(today, -WINDOW_DAYS), tz).gte;
  const [entries, sets] = await Promise.all([
    prisma.nutritionEntry.findMany({
      where: { tenantId, clientId, loggedAt: { gte: since } },
      select: { kcal: true, loggedAt: true },
      take: 5000,
    }),
    prisma.workoutSet.findMany({
      where: { tenantId, completed: true, workoutExercise: { workout: { tenantId, clientId, status: 'completed', completedAt: { gte: since } } } },
      select: {
        setType: true,
        workoutExercise: {
          select: {
            exerciseId: true,
            workout: { select: { completedAt: true } },
            exercise: {
              select: {
                nameEn: true, nameRu: true, movementType: true,
                muscles: { select: { involvement: true, muscleGroup: { select: { slug: true } } } },
              },
            },
          },
        },
      },
      take: 6000,
    }),
  ]);
  // доля считается один раз на упражнение: подходов сотни, а упражнений десятки
  const sharesOf = new Map<string, Record<string, number>>();
  const shared = sets.map((s) => {
    const we = s.workoutExercise;
    let shares = sharesOf.get(we.exerciseId);
    if (!shares) {
      shares = muscleShares(refineMuscles({
        primary: we.exercise.muscles.filter((m) => m.involvement === 'primary').map((m) => m.muscleGroup.slug),
        secondary: we.exercise.muscles.filter((m) => m.involvement === 'secondary').map((m) => m.muscleGroup.slug),
      }, { name: `${we.exercise.nameEn} ${we.exercise.nameRu}`, movementType: we.exercise.movementType }));
      sharesOf.set(we.exerciseId, shares);
    }
    return { completedAt: we.workout.completedAt ?? new Date(), setType: s.setType, shares };
  });
  const level = client.experienceLevel;
  return {
    today,
    goal: energyGoal(client.primaryGoal),
    level: level === 'beginner' || level === 'advanced' ? level : 'intermediate',
    foodDays: foodByDay(entries, tz),
    muscleWeeks: muscleWeeksOf(shared, today, tz),
  };
}

export interface InsightsDeps {
  session: (req: FastifyRequest) => Promise<Ctx | null>;
  canAccess: (c: Ctx, clientId: string) => Promise<boolean>;
  load: (tenantId: string, clientId: string, tz: string) => Promise<ClientInsights | null>;
}

const LIVE: InsightsDeps = { session: (req) => ctx(req), canAccess: canAccessClient, load: loadInsights };

export function registerInsights(app: FastifyInstance, deps: InsightsDeps = LIVE) {
  app.get('/clients/:id/insights', async (req) => {
    const c = await deps.session(req);
    if (!c) return fail('AUTH_REQUIRED', 'login');
    const { id } = req.params as { id: string };
    if (!(await deps.canAccess(c, id))) return fail('FORBIDDEN', 'нет доступа к другому клиенту');
    const data = await deps.load(c.tenantId, id, validTimeZone((req.query as { tz?: string }).tz));
    return data ? ok(data) : fail('CLIENT_NOT_FOUND', 'not found');
  });
}
