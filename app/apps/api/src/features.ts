import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { prisma, Prisma } from '@fit/db';
import { createHash, randomUUID } from 'node:crypto';
import {
  e1rm, caloriesBurned, DEFAULT_SET_SCHEME, buildProgram, buildAchievements,
  computeReadiness, fatigueStatusBand, daysUntilReadiness, recoveryMultiplier, projectReadiness,
  xpTotal, levelFromXp, streakWeeks, startOfWeek, readinessStatus, rpeFactor, volumeFactor,
  SET_TYPE_FACTOR, analyzeWorkout as analyzeWorkoutRules,
  strengthLevel, LIFTS, LIFT_RU, type Lift, type StrengthLevel,
  computeMomentum, type MomentumWorkout, liftTrends, estimate1rm, exerciseTrend, comparable,
  refineMuscles, muscleShares, workoutPrint, workoutReportExtras, isDeloadWeek, pickPrev,
} from '@fit/domain';
import { BASE_WEIGHTS, PROGRAM_TEMPLATES, EXERCISES, MUSCLE_GROUPS, PD_MEDIA_MAP, PD_SIMILAR_MAP, EK_MEDIA_MAP, PD_EXERCISE_MAP, SIMILAR_MEDIA_MAP, CURATED_PD_MEDIA, CORE_XDB_MEDIA } from '@fit/shared/data';
import type { MuscleSlug } from '@fit/shared';
import { AnketaSchema, ANKETA_FOCUS, type Anketa, isTimedExercise, timedSeconds } from '@fit/shared';
import {
  CreatePackageSchema, TemplateExerciseSchema, ProgramWeekSchema, AnalyzeWorkoutRequestSchema,
  type WorkoutReport, type TemplateExercise, type ProgramWeek, type ProgramMeta, type ProgramSchedule,
} from '@fit/shared';
import { ok, fail, ctx, canAccessClient, ownClientId as ownClientIdOf, canEditProgram, isCoach } from './http.js';
import { tgCall, openAppKeyboard } from './telegram-bot.js';
import { sendCoachChatMessage } from './chat.js';
import { gymOf, gymWhere, gymHints, countsForProgress } from './gyms.js';
import { sellPackage } from './invoices.js';
import { localDate, localDayRange, addDays, dateWeekday } from './time.js';
import { NOT_SELF_PROGRAM, validTimeZone, carryScheduleToNewProgram, claimAndFillPlanned, syncSessionTitles, unscheduleProgram, upcomingSessions, holdUntilFirstWorkout, missedSessions, resolveMissed } from './program-schedule.js';
import { analyzeWorkoutAI } from './ai.js';
import { recordError } from './errors.js';
import { invalidateReadiness } from './readiness-cache.js';
import { checkAndCountUsage } from './entitlements.js';
import { rewardFriendOnWorkout } from './referral.js';
import type { ResolvedStrength } from './programs.js';
import { adjustWorkoutForDay, toggleLoadAdjust, loadAdjustDto } from './day-adjust.js';
import { activePause, pausesOf } from './pauses.js';
import { clientDailyStreak } from './streak.js';
import { liveWorkoutOf } from './workout-run.js';
import { workoutFacts, readableNote, pluralRu, isGymDependent, periodDaysLeft, sessionOnComplete, sessionOnDelete, lateSyncAction, isServerRowId, restoredSetPlan, restoredExercisePlan, syncRowAction, syncRemoves } from '@fit/domain';

/**
 * Growth features (LAUNCH_PLAN §4): training packages, program templates,
 * post-workout Telegram reports + streak, coach analytics, at-risk nudge.
 * Plus the workout CRUD routes the web live-mode contract expects.
 */

/** externalUrl → web mediaId: '.../media/<id>.gif' → 'g:<id>'; '.../exercises/<id>/0.jpg' → '<id>'. */
/**
 * Идентификатор медиа техники для фронта.
 *
 * Отдаём ТОЛЬКО public-domain кадры из free-exercise-db: анимации из каталога
 * exercisedb принадлежат Gym Visual (лицензия ~$0.90 за упражнение), и без
 * покупки мы их не показываем. Сопоставление «наше упражнение → PD-упражнение»
 * лежит в PD_MEDIA_MAP; для несопоставленных упражнений медиа нет — карточка
 * покажет иконку, а русская инструкция по технике остаётся на месте (она под MIT).
 */
export function mediaIdFromUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  const gif = url.match(/\/media\/([A-Za-z0-9]+)\.gif/);
  if (gif) {
    const exact = PD_MEDIA_MAP[gif[1]!];
    if (exact) return exact;
    // Вариация уже сопоставленного движения: кадр не свой, поэтому уходит с
    // префиксом «~» — интерфейс подпишет его «похожее». Молча выдавать чужую
    // технику за свою нельзя, а показывать вариацию честно — полезно.
    const similar = PD_SIMILAR_MAP[gif[1]!];
    return similar ? `~${similar}` : null;
  }
  return url.match(/\/exercises\/([^/]+)\//)?.[1] ?? null;
}

interface MediaRow {
  externalUrl?: string | null;
  storageProvider?: string | null;
  storageKey?: string | null;
}

/**
 * mediaId с учётом своего бакета (Ф4.3): если у строки медиа задан storageProvider +
 * storageKey (своя съёмка или ИИ-видео, залитые через packages/db/scripts/import-media.ts),
 * это в приоритете над public-domain кадрами — отдаём 'v:<id>' (видео через /exmedia/v/<id>).
 */
export function mediaIdFromMedia(media: MediaRow | null | undefined): string | null {
  if (media?.storageProvider && media.storageKey) {
    const base = media.storageKey.replace(/\.[^./]+$/, '');
    return `v:${base}`;
  }
  return mediaIdFromUrl(media?.externalUrl);
}

const CURATED_MEDIA = new Map(EXERCISES.map((e) => [e.id, e.mediaId ?? null]));

/**
 * Анимации ExerciseDB (© Gym Visual). Владелец получил разрешение правообладателя на
 * использование и перекраску (29.09.2026) — показываем их у всех упражнений, где они есть.
 * Выключить разом — EXERCISE_GIFS=off (тогда снова рисунки, как раньше).
 */
export const GIFS_ON = process.env.EXERCISE_GIFS !== 'off';
const XDB_BY_PD = new Map(Object.entries(PD_MEDIA_MAP).map(([key, pd]) => [pd, key]));
/** Ключ анимации: из ссылки на гифку в базе (упражнения из ExerciseDB) или через кадр ядра каталога. */
export function xdbKeyFor(exerciseId: string, media: MediaRow | null | undefined): string | null {
  const fromUrl = media?.externalUrl?.match(/\/media\/([A-Za-z0-9]+)\.gif/)?.[1];
  if (fromUrl) return fromUrl;
  // ядро каталога без пары через кадры — подобрано вручную (shared/data/core-xdb-media.ts)
  if (CORE_XDB_MEDIA[exerciseId]) return CORE_XDB_MEDIA[exerciseId]!;
  const pd = PD_EXERCISE_MAP[exerciseId] ?? CURATED_PD_MEDIA[exerciseId];
  return pd ? XDB_BY_PD.get(pd) ?? null : null;
}

/**
 * mediaId упражнения с учётом всех источников, по убыванию приоритета:
 *   своё видео (v:) → рисунок Everkinetic (e:, CC BY-SA) → кадры free-exercise-db,
 *   сопоставленные по id упражнения → кадры ядра каталога → кадры по медиа-ключу →
 *   картинка похожего движения (SIMILAR_MEDIA_MAP, «~»).
 * Раньше у 40 упражнений ядра в живой базе кадров не было вовсе: их id кадров
 * жили только в общих данных, а строка медиа в базе была пустой.
 */
export function mediaIdFor(exerciseId: string, media: MediaRow | null | undefined): string | null {
  if (media?.storageProvider && media.storageKey && media.storageProvider !== 'telegram_only') return mediaIdFromMedia(media);
  // анимация ExerciseDB — сразу после своего видео: один стиль у всего каталога
  if (GIFS_ON) {
    const key = xdbKeyFor(exerciseId, media);
    if (key) return `g:${key}`;
    // только «негатив» (решение владельца, 29.09.2026): фото и рисунков рядом с анимациями
    // не показываем — без анимации будет значок. EXERCISE_GIFS=off вернёт прежние картинки
    return null;
  }
  const ek = EK_MEDIA_MAP[exerciseId];
  if (ek) return `e:${ek}`;
  const pd = PD_EXERCISE_MAP[exerciseId];
  if (pd) return pd;
  const own = CURATED_MEDIA.get(exerciseId) ?? mediaIdFromMedia(media);
  if (own) return own;
  // своей картинки нет — картинка похожего движения, с пометкой «~» (интерфейс подпишет «похожее»)
  const similar = SIMILAR_MEDIA_MAP[exerciseId];
  return similar ? `~${similar}` : null;
}

/** Ответы анкеты из questionnaire — только известные поля, мусор отбрасываем. */
export function anketaOf(q: unknown): Anketa | null {
  if (!q || typeof q !== 'object') return null;
  const r = AnketaSchema.safeParse(q);
  if (r.success) return r.data;
  // по полю: одно неподходящее значение (акцент из мастера программ — там можно выбрать
  // больше четырёх групп) не должно прятать всю анкету, включая формат занятий
  const src = q as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const [k, schema] of Object.entries(AnketaSchema.shape)) {
    const v = src[k];
    if (k === 'focus' && Array.isArray(v)) {
      const f = v.filter((x): x is (typeof ANKETA_FOCUS)[number] => (ANKETA_FOCUS as readonly unknown[]).includes(x)).slice(0, 4);
      if (f.length) out.focus = f;
      continue;
    }
    const one = (schema as z.ZodTypeAny).safeParse(v);
    if (one.success && one.data !== undefined) out[k] = one.data;
  }
  return out as Anketa;
}

const parse = <S extends z.ZodTypeAny>(schema: S, body: unknown): z.infer<S> | null => {
  const r = schema.safeParse(body ?? {});
  return r.success ? r.data : null;
};
const BAD = () => fail('BAD_REQUEST', 'Некорректные данные запроса');
/** Программа на 16 недель × 6 дней не влезает в общий лимит тела запроса (64 КБ). */
export const PROGRAM_BODY_LIMIT = 1024 * 1024;

/* ------------------------------ workout DTO map ------------------------------ */
type PrismaWorkout = Awaited<ReturnType<typeof loadWorkout>>;
// дательный падеж (после «к …»): вс, пн, вт, ср, чт, пт, сб
const WEEKDAY_DATIVE_RU = ['к воскресенью', 'к понедельнику', 'ко вторнику', 'к среде', 'к четвергу', 'к пятнице', 'к субботе'];
/** «Анна Соколова» → «Анна С.» — лига не должна раскрывать клиентов друг другу. */
function shortName(fullName: string): string {
  const [first, second] = fullName.trim().split(/\s+/);
  return second ? `${first} ${second[0]}.` : (first ?? fullName);
}

/** «уже завтра» / «к четвергу» / «~5 дн» — прогноз восстановления для сообщения клиенту. */
function recoveryEtaRu(days: number): string {
  const d = Math.ceil(days);
  if (d <= 1) return 'уже завтра';
  if (d <= 6) {
    const t = new Date(); t.setHours(0, 0, 0, 0); t.setDate(t.getDate() + d);
    return WEEKDAY_DATIVE_RU[t.getDay()]!;
  }
  return `примерно через ${d} дн`;
}

/** Строка прогноза восстановления для сообщения о завершении: основные мышцы + когда будут готовы. */
function recoveryForecast(
  exercises: Array<{ exercise: { muscles: Array<{ involvement: string; contribution: unknown; muscleGroup: { slug: string } }> }; sets: Array<{ completed: boolean; rpe: unknown; setType: string; actualReps?: number | null; plannedReps?: number | null }> }>,
  age: number | null,
  level: string | null,
): string {
  const mult = recoveryMultiplier({ age, level });
  // все мышцы (primary+secondary) — как и в основной модели готовности, чтобы прогноз
  // не расходился с картой тела; слабо нагруженные всё равно отсеются фильтром eta ниже
  const fatigueSets = exercises.flatMap((we) =>
    we.sets.filter((s) => s.completed).map((s) => ({
      contributions: Object.fromEntries(
        we.exercise.muscles.map((m) => [m.muscleGroup.slug, Number(m.contribution)]),
      ),
      rpe: s.rpe != null ? Number(s.rpe) : null, setType: s.setType, daysSince: 0,
      reps: s.actualReps ?? s.plannedReps ?? null,
    })),
  );
  const post = computeReadiness(fatigueSets, mult);
  const nameBySlug = new Map<string, string>(MUSCLE_GROUPS.map((m) => [m.slug, m.nameRu]));
  // сортируем по времени восстановления (узкое место сверху) — названные мышцы и
  // озвученный срок относятся к одним и тем же мышцам, а не расходятся
  const fatigued = Object.entries(post)
    .map(([slug, score]) => ({ slug, eta: daysUntilReadiness(slug, score, 75, mult) ?? 0 }))
    .filter((x) => x.eta > 0.3)
    .sort((a, b) => b.eta - a.eta);
  if (!fatigued.length) return '';
  const names = fatigued.slice(0, 2).map((x) => (nameBySlug.get(x.slug) ?? x.slug).toLowerCase());
  return `🔄 Нагруженные мышцы (${names.join(', ')}) восстановятся ${recoveryEtaRu(fatigued[0]!.eta)} — тогда и вернёмся сильнее.`;
}

/**
 * Клиенты в реальном недовосстановлении: самая нагруженная мышца всё ещё не
 * восстановилась спустя ВРЕМЯ (а не сразу после сессии). Восстанавливаем текущую
 * готовность из снимков ReadinessScore — берём последний снимок по каждой (клиент,
 * мышца) и проецируем decay вперёд на прошедшее время (projectReadiness), с учётом
 * персонального темпа. Снимки моложе ~0.75 дня пропускаем — там судить рано (только
 * что тренировали). Дёшево: 3 лёгких запроса вместо перерасчёта истории по клиентам.
 */
async function underRecoveredClients(tenantId: string): Promise<Array<{ clientId: string; clientName: string; readiness: number }>> {
  const now = Date.now();
  const [groups, snapshots, clients] = await Promise.all([
    prisma.muscleGroup.findMany({ select: { id: true, slug: true } }),
    prisma.readinessScore.findMany({
      where: { tenantId, calculatedAt: { gte: new Date(now - 14 * 86400000) } },
      select: { clientId: true, muscleGroupId: true, score: true, calculatedAt: true },
      orderBy: { calculatedAt: 'desc' },
    }),
    prisma.client.findMany({
      where: { tenantId, status: 'active' },
      select: { id: true, fullName: true, birthDate: true, experienceLevel: true },
    }),
  ]);
  const slugById = new Map(groups.map((g) => [g.id, g.slug]));
  const clientById = new Map(clients.map((c) => [c.id, c]));
  const multByClient = new Map<string, number>();
  const seen = new Set<string>();
  const minReadiness = new Map<string, number>(); // clientId -> самая низкая текущая готовность мышцы

  for (const s of snapshots) {
    const key = `${s.clientId}:${s.muscleGroupId}`;
    if (seen.has(key)) continue; // отсортировано desc → первый = последний снимок этой мышцы
    seen.add(key);
    const daysElapsed = (now - s.calculatedAt.getTime()) / 86400000;
    if (daysElapsed < 0.75) continue; // только что тренировали — пост-сессионная усталость, судить рано
    const cl = clientById.get(s.clientId);
    const slug = slugById.get(s.muscleGroupId);
    if (!cl || !slug) continue;
    let mult = multByClient.get(s.clientId);
    if (mult == null) {
      const age = cl.birthDate ? Math.floor((now - cl.birthDate.getTime()) / (365.25 * 86400000)) : null;
      mult = recoveryMultiplier({ age, level: cl.experienceLevel });
      multByClient.set(s.clientId, mult);
    }
    const current = projectReadiness(slug, Number(s.score), daysElapsed, mult);
    const prev = minReadiness.get(s.clientId);
    if (prev == null || current < prev) minReadiness.set(s.clientId, current);
  }

  return [...minReadiness.entries()]
    .map(([clientId, readiness]) => ({ clientId, clientName: clientById.get(clientId)?.fullName ?? '', readiness }))
    .filter((x) => x.clientName && x.readiness < 40)
    .sort((a, b) => a.readiness - b.readiness);
}

export function loadWorkout(id: string, tenantId: string) {
  return prisma.workout.findFirst({
    where: { id, tenantId },
    include: {
      exercises: {
        orderBy: { orderIndex: 'asc' },
        include: {
          exercise: { include: { muscles: { include: { muscleGroup: true } }, media: true } },
          sets: {
            orderBy: { setIndex: 'asc' },
            include: { media: { where: { status: 'attached' }, select: { id: true } } },
          },
        },
      },
    },
  });
}

export function workoutDto(w: NonNullable<PrismaWorkout>) {
  return {
    id: w.id,
    clientId: w.clientId,
    title: w.title,
    status: w.status,
    startedAt: w.startedAt?.toISOString() ?? null,
    completedAt: w.completedAt?.toISOString() ?? null,
    loadAdjust: loadAdjustDto(w.loadAdjust),
    note: w.notes ?? null,
    gymId: w.gymId ?? null,
    mode: w.mode,
    programWeek: w.programWeek ?? null,
    programDay: w.programDay ?? null,
    exercises: w.exercises.map((we) => ({
      id: we.id,
      exerciseId: we.exerciseId,
      name: we.exercise.nameRu,
      note: we.notes ?? null,
      muscles: we.exercise.muscles.filter((m) => m.involvement === 'primary').map((m) => m.muscleGroup.slug),
      muscleLoad: we.exercise.muscles.map((m) => ({ slug: m.muscleGroup.slug, contribution: Number(m.contribution) })),
      mediaId: mediaIdFor(we.exerciseId, we.exercise.media[0]),
      orderIndex: we.orderIndex,
      supersetGroup: we.supersetGroup,
      restSeconds: we.restSeconds,
      targetRpe: we.plannedRpe != null ? Number(we.plannedRpe) : null,
      tempo: we.tempo ?? null,
      repsMin: we.plannedRepsMin ?? null,
      repsMax: we.plannedRepsMax ?? null,
      prev: null as { weight: number; reps: number } | null, // filled below where needed
      /** не в основном зале: тренажёр здесь новый? что было на нём в основном (fillPrev) */
      gym: null as { newHere: boolean; home: { weight: number; reps: number } | null } | null,
      sets: we.sets.map((s) => ({
        id: s.id,
        setIndex: s.setIndex,
        weight: Number(s.actualWeightKg ?? s.plannedWeightKg ?? 0),
        reps: s.actualReps ?? s.plannedReps ?? 8,
        plannedReps: s.plannedReps ?? null,
        plannedWeight: s.plannedWeightKg == null ? null : Number(s.plannedWeightKg),
        rpe: s.rpe != null ? Number(s.rpe) : null,
        done: s.completed,
        hasMedia: s.media.length > 0,
        note: s.notes ?? null,
        setType: s.setType,
      })),
    })),
  };
}

/** Разминка — не работа: в тоннаж, подходы и рекорды она не идёт. Записи без типа — рабочие. */
const WORKING_SET = { setType: { not: 'warmup' } } as const;
const isWorkingDone = (s: { completed: boolean; setType?: string | null }) => s.completed && s.setType !== 'warmup';

/**
 * Best done-set e1RM for an exercise in workouts completed BEFORE the given date.
 * gym — для тренажёров и блоков: сравниваем только с тем же залом (там свои стеки).
 * opts.bodyweight — только для «в прошлый раз» (fillPrev): подходов с весом нет — лучший без веса
 * (подтягивания, отжимания, планка). Рекорды и анализ зовут без опции: им нужен вес.
 */
export async function prevBest(tenantId: string, clientId: string, exerciseId: string, before: Date, gym?: { gymId: string | null; dependent: boolean; homeGymId?: string | null }, opts: { bodyweight?: boolean } = {}) {
  const rows = await prisma.workoutSet.findMany({
    where: {
      tenantId, completed: true, ...WORKING_SET,
      workoutExercise: {
        exerciseId,
        workout: { clientId, status: 'completed', completedAt: { lt: before }, ...(gym?.dependent ? gymWhere(gym.gymId, gym.homeGymId ?? null) : {}) },
      },
    },
    orderBy: { createdAt: 'desc' },
    take: 30,
  });
  return pickPrev(rows.map((s) => ({ weight: Number(s.actualWeightKg ?? s.plannedWeightKg ?? 0), reps: s.actualReps ?? s.plannedReps ?? 0 })), opts);
}

/**
 * «В прошлый раз» по упражнениям тренировки — подсказки веса и «лучше прошлого». Раньше
 * заполнялось только при открытии тренировки на правку: в живой тренировке подсказок не было.
 */
export async function fillPrev(
  dto: { programWeek?: number | null; programDay?: number | null; exercises: Array<{ exerciseId: string; planNote?: string | null; prev?: { weight: number; reps: number } | null; gym?: { newHere: boolean; home: { weight: number; reps: number } | null } | null }> },
  tenantId: string, clientId: string, before: Date,
  /** зал тренировки: «в прошлый раз» на тренажёре — из того же зала */
  gymId: string | null = null,
) {
  const ids = [...new Set(dto.exercises.map((e) => e.exerciseId))];
  const [meta, client] = await Promise.all([
    prisma.exercise.findMany({ where: { id: { in: ids } }, select: { id: true, nameEn: true, equipment: true } }),
    prisma.client.findFirst({ where: { id: clientId, tenantId }, select: { homeGymId: true } }),
  ]);
  const home = client?.homeGymId ?? null;
  const here = gymOf(gymId, home);
  const dep = new Map(meta.map((m) => [m.id, isGymDependent(m)]));
  const [best, hints, planNotes] = await Promise.all([
    Promise.all(ids.map(async (id) => [id, await prevBest(tenantId, clientId, id, before, { gymId: here, dependent: dep.get(id) ?? false, homeGymId: home }, { bodyweight: true })] as const)).then((r) => new Map(r)),
    // не в основном зале: тренажёр здесь новый? и что было на нём в основном
    gymHints(tenantId, clientId, here, home, meta.map((m) => ({ exerciseId: m.id, nameEn: m.nameEn, equipment: m.equipment })), before),
    planNotesOf(dto, tenantId, clientId),
  ]);
  for (const ex of dto.exercises) {
    ex.planNote = planNotes.get(ex.exerciseId)?.shift() ?? null;
    const b = best.get(ex.exerciseId);
    ex.prev = b ? { weight: b.weight, reps: b.reps } : null;
    const h = hints.get(ex.exerciseId);
    ex.gym = h ? { newHere: h.newHere, home: h.home } : null;
  }
  return dto;
}

/**
 * Подсказки программы к упражнениям дня: «С паузой 2 с на груди», «Три попытки: 80 → 85 → 87,5 кг».
 * Вариант жима в каталоге — тот же «Жим лёжа», и без подсказки его делали бы как обычный.
 * Одно упражнение дважды за день — подсказки идут по порядку.
 */
async function planNotesOf(
  dto: { programWeek?: number | null; programDay?: number | null }, tenantId: string, clientId: string,
): Promise<Map<string, Array<string | null>>> {
  const notes = new Map<string, Array<string | null>>();
  if (!dto.programWeek || !dto.programDay) return notes;
  const p = await prisma.clientProgram.findFirst({ where: { clientId, tenantId }, select: { plan: true } });
  const day = (p?.plan as ProgramWeek[] | undefined)?.find((w) => w.week === dto.programWeek)?.days[dto.programDay - 1];
  for (const e of day?.exercises ?? []) notes.set(e.exerciseId, [...(notes.get(e.exerciseId) ?? []), e.note?.trim() ? readableNote(e.note.trim()) : null]);
  return notes;
}

/** Consecutive ISO-week streak (weeks with ≥1 completed workout, counting back from this week). */
function weekKey(d: Date): number {
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  t.setUTCDate(t.getUTCDate() + 4 - (t.getUTCDay() || 7)); // ISO week anchor (Thursday)
  const y = t.getUTCFullYear();
  const week = Math.ceil(((t.getTime() - Date.UTC(y, 0, 1)) / 86400000 + 1) / 7);
  return y * 100 + week;
}

function weekStreak(dates: Date[]): number {
  const weeks = new Set(dates.map(weekKey));
  let streak = 0;
  const cursor = new Date();
  while (weeks.has(weekKey(cursor))) {
    streak += 1;
    cursor.setUTCDate(cursor.getUTCDate() - 7);
  }
  return streak;
}

async function clientTelegramId(clientId: string, tenantId: string): Promise<string | null> {
  const c = await prisma.client.findFirst({ where: { id: clientId, tenantId }, include: { user: true } });
  return c?.user?.telegramUserId ?? null;
}

/* ================================== routes ================================== */
export function registerFeatures(app: FastifyInstance) {
  // картинки упражнений в программах — сразу после старта, до первого запроса программы
  void warmExerciseMedia();
  /* ------------------------------ workouts (live contract) ------------------------------ */
  /**
   * Недельная нагрузка по мышцам: сколько работы пришлось на каждую группу за 7
   * дней (load — условные единицы для тепловой карты) и сколько «эффективных
   * подходов» (sets — с учётом честной доли contribution, не «упражнение = подход
   * всем участвующим мышцам») — для сверки с ориентирами MEV/MAV/MRV.
   */
  app.get('/clients/:id/muscle-week', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    const { id } = req.params as { id: string };
    const since = new Date(Date.now() - 7 * 86_400_000);
    const workouts = await prisma.workout.findMany({
      where: { tenantId: c.tenantId, clientId: id, status: 'completed', completedAt: { gte: since } },
      include: { exercises: { include: { exercise: { include: { muscles: { include: { muscleGroup: true } } } }, sets: true } } },
    });
    const load: Record<string, number> = {};
    const sets: Record<string, number> = {};
    for (const w of workouts) {
      for (const we of w.exercises) {
        for (const st of we.sets) {
          if (!st.completed) continue;
          const effort = rpeFactor(st.rpe != null ? Number(st.rpe) : null)
            * volumeFactor(st.actualReps ?? st.plannedReps ?? null)
            * (SET_TYPE_FACTOR[st.setType] ?? 1);
          for (const m of we.exercise.muscles) {
            const contribution = Number(m.contribution);
            load[m.muscleGroup.slug] = (load[m.muscleGroup.slug] ?? 0) + contribution * effort;
            sets[m.muscleGroup.slug] = (sets[m.muscleGroup.slug] ?? 0) + contribution;
          }
        }
      }
    }
    return ok({
      load: Object.fromEntries(Object.entries(load).map(([k, v]) => [k, Math.round(v * 100) / 100])),
      sets: Object.fromEntries(Object.entries(sets).map(([k, v]) => [k, Math.round(v * 100) / 100])),
    });
  });

  /**
   * Разбор тренировки — то, ради чего таблицу копировали в чат с ИИ.
   *
   * Снимок тренировки приходит с экрана, а не читается из базы: разбор нужен и
   * посреди занятия, когда несохранённые подходы живут только в сторе. Всё
   * остальное — историю по упражнениям, ограничения клиента, недельный перекос —
   * сервер добирает сам. Именно этого контекста нет у чата с ИИ, и ради него
   * разбор имеет смысл делать внутри приложения.
   *
   * Без ключа модели и без тарифа Pro ручка не падает, а возвращает разбор по
   * правилам с пометкой source: 'rules'. Отказать здесь значило бы вернуть
   * тренера обратно в буфер обмена.
   */
  app.post('/clients/:id/workout-analysis', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    const { id } = req.params as { id: string };
    const body = parse(AnalyzeWorkoutRequestSchema, req.body);
    if (!body) return BAD();
    const client = await prisma.client.findFirst({ where: { id, tenantId: c.tenantId } });
    if (!client) return fail('CLIENT_NOT_FOUND', 'not found');

    const exercises = await Promise.all(body.exercises.map(async (ex) => {
      const prev = await prevBest(c.tenantId, id, ex.exerciseId, new Date());
      const sessions = await prisma.workout.count({
        where: {
          tenantId: c.tenantId, clientId: id, status: 'completed',
          exercises: { some: { exerciseId: ex.exerciseId } },
        },
      });
      return {
        name: ex.name,
        sets: ex.sets.map((st) => ({ weight: st.weight, reps: st.reps, rpe: st.rpe ?? null, done: st.done, note: st.note ?? null })),
        prevBestE1rm: prev ? prev.e1rm : null,
        timesPerformed: sessions,
      };
    }));

    const constraints = await prisma.clientConstraint.findMany({
      where: { tenantId: c.tenantId, clientId: id, active: true }, take: 10,
    });

    // недельный перекос: та же арифметика, что в /muscle-week, но долями от суммы
    const since = new Date(Date.now() - 7 * 86_400_000);
    const weekWorkouts = await prisma.workout.findMany({
      where: { tenantId: c.tenantId, clientId: id, status: 'completed', completedAt: { gte: since } },
      include: { exercises: { include: { exercise: { include: { muscles: { include: { muscleGroup: true } } } }, sets: true } } },
    });
    const load: Record<string, number> = {};
    for (const w of weekWorkouts) {
      for (const we of w.exercises) {
        for (const st of we.sets) {
          if (!st.completed) continue;
          const effort = rpeFactor(st.rpe != null ? Number(st.rpe) : null)
            * volumeFactor(st.actualReps ?? st.plannedReps ?? null)
            * (SET_TYPE_FACTOR[st.setType] ?? 1);
          for (const m of we.exercise.muscles) {
            load[m.muscleGroup.slug] = (load[m.muscleGroup.slug] ?? 0) + Number(m.contribution) * effort;
          }
        }
      }
    }
    const total = Object.values(load).reduce((a, b) => a + b, 0);
    const weekLoad = total > 0
      ? MUSCLE_GROUPS.map((g) => ({ muscle: g.nameRu, share: (load[g.slug] ?? 0) / total }))
      : [];

    const analysisCtx = {
      exercises,
      goal: client.primaryGoal ?? null,
      constraints: constraints.map((x) => x.description),
      weekLoad,
    };

    // Модель — только если тариф её даёт и лимит не выбран. Иначе правила:
    // разбор без ключа лучше, чем отказ с предложением обновить план.
    const usage = await checkAndCountUsage(c.tenantId, 'ai_nutrition_plan_count', 'ai_workout_generation_monthly_limit');
    if (!usage.allowed) return ok({ ...analyzeWorkoutRules(analysisCtx), source: 'rules' as const });

    const meta: import('./ai.js').AiCallMeta = {};
    const analysis = await analyzeWorkoutAI(analysisCtx, meta);
    await prisma.aiRequest.create({
      data: {
        tenantId: c.tenantId, clientId: id, type: 'workout_analysis', status: 'ok',
        model: meta.model ?? `rules(${meta.fallback ?? 'none'})`, tokenUsage: meta.usage ?? undefined,
      },
    });
    return ok(analysis);
  });

  /** Назначенные, но не начатые тренировки клиента — «дистанционка» от тренера. */
  app.get('/clients/:id/assigned', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    const { id } = req.params as { id: string };
    const list = await prisma.workout.findMany({
      // тренировки программы из расписания показываются в «Сегодня по программе»,
      // а не списком на три месяца вперёд
      where: { tenantId: c.tenantId, clientId: id, status: 'planned', programWeek: null },
      orderBy: [{ scheduledAt: 'asc' }, { createdAt: 'asc' }],
      take: 10,
      include: { exercises: { include: { sets: true } } },
    });
    return ok(list.map((w) => ({
      id: w.id,
      title: w.title ?? 'Тренировка',
      mode: w.mode,
      scheduledAt: w.scheduledAt?.toISOString() ?? null,
      exercisesCount: w.exercises.length,
      setsCount: w.exercises.reduce((n, e) => n + e.sets.length, 0),
      // «Добить: …» — недоделанное с прошлой тренировки
      carryOver: w.source === 'carryover',
    })));
  });

  /**
   * Идёт ли прямо сейчас тренировка у этого клиента.
   *
   * Зачем: тренер начинает тренировку у себя, а клиент об этом не знает —
   * у него на экране по-прежнему «тренировка на сегодня», как будто ничего не
   * происходит. При этом оба стоят рядом в зале и смотрят в разные приложения.
   *
   * Почему опрос раз в несколько секунд, а не постоянное соединение: на
   * бесплатном тарифе Render инстанс засыпает и рвёт долгие соединения, а
   * webview Telegram переживает сворачивание приложения хуже, чем обычная
   * вкладка. Короткий опрос переживает и сон сервера, и сворачивание — а
   * задержка в несколько секунд для тренировки в зале незаметна.
   */
  app.get('/me/active-workout', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    // своя карточка — из кэша (её ищет почти каждый запрос клиента)
    const clientId = await ownClientIdOf(c);
    if (!clientId) return ok(null);
    // та же «живая» идущая, что продолжит старт на этом устройстве (workout-run.ts): брошенная давно
    // карточкой «Идёт тренировка» звала бы туда, где откроется уже новая
    const live = await liveWorkoutOf(prisma, c.tenantId, clientId);
    const w = live && await prisma.workout.findFirst({
      where: { id: live.id, tenantId: c.tenantId },
      include: { exercises: { include: { sets: true } } },
    });
    if (!w) return ok(null);
    const sets = w.exercises.flatMap((e) => e.sets);
    return ok({
      id: w.id,
      clientId,
      title: w.title ?? 'Тренировка',
      startedAt: w.startedAt?.toISOString() ?? null,
      exercisesCount: w.exercises.length,
      setsDone: sets.filter((s) => s.completed).length,
      setsTotal: sets.length,
    });
  });

  /** Клиент начинает назначенную тренировку: planned → in_progress, время пошло у него. */
  app.post('/workouts/:id/start', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    const { id } = req.params as { id: string };
    const w = await prisma.workout.findFirst({ where: { id, tenantId: c.tenantId }, include: { client: { select: { userId: true, currentGymId: true, homeGymId: true } } } });
    if (!w) return fail('WORKOUT_NOT_FOUND', 'not found');
    // клиент начинает только свою: в тенанте тренера лежат записи всех его клиентов
    if (c.role === 'client' && w.client.userId !== c.userId) return fail('FORBIDDEN', 'нельзя начать чужую тренировку');
    // назначенная встаёт в зал, где клиент тренируется сейчас
    const gymNow = w.client.currentGymId ?? w.client.homeGymId;
    if (!w.gymId && gymNow) await prisma.workout.update({ where: { id }, data: { gymId: gymNow } });
    // planned → in_progress ровно один раз; тренировка из программы получает упражнения дня,
    // а веса — поправку на самочувствие сегодня
    let startedHere = false;
    if (w.status === 'planned') {
      if (await claimAndFillPlanned(c.tenantId, id, new Date(), c.role === 'client', { guardRunning: true })) {
        startedHere = true;
        await adjustWorkoutForDay(c.tenantId, id, w.clientId).catch(() => null);
      } else {
        // у клиента уже идёт другая (начата на другом устройстве) — продолжаем её: вторая идущая
        // тренировка того же человека разнесла бы отметки по двум
        const running = await liveWorkoutOf(prisma, c.tenantId, w.clientId, new Date(), id);
        if (running) {
          await adoptCoachBooking(c.tenantId, w, running.id);
          const other = await loadWorkout(running.id, c.tenantId);
          if (other) return ok(await resumedDto(other, c.tenantId));
        }
      }
    }
    const full = await loadWorkout(id, c.tenantId);
    // запись успели удалить (тренер переставил расписание) — понятная ошибка, а не 500
    if (!full) return fail('WORKOUT_NOT_FOUND', 'not found');
    // запись уже идёт — её начали на другом устройстве (клиент у себя, а «Начать» нажал тренер, или
    // наоборот): секундомер второго устройства — от настоящего старта, а не с нуля, иначе завершение
    // отсюда обрезало бы длительность
    if (full.status === 'in_progress' && !startedHere) return ok(await resumedDto(full, c.tenantId));
    return ok(await fillPrev(workoutDto(full), c.tenantId, full.clientId, full.startedAt ?? new Date(), full.gymId));
  });

  /**
   * Очная запись тренера, а клиент уже ведёт свою тренировку (начал на телефоне раньше). Эта
   * тренировка и есть занятие по записи: для тренера она очная (считается в «проведено», без метки
   * «без вас»), бросит клиент — спасается как своя (startedByClient), как запись, начатая клиентом
   * (DESIGN.md, «Решения 04.11.2026»). Запись из расписания уходит: иначе она висела бы непроведённой,
   * а повторное «Начать» завело бы вторую тренировку за день и второе списание из пакета.
   * Своя тренировка клиента, уже привязанная к другой записи, остаётся как есть.
   */
  async function adoptCoachBooking(
    tenantId: string,
    booking: { id: string; mode: string; scheduledAt: Date | null; clientResponse: string | null; clientRespondedAt: Date | null },
    runningId: string,
  ) {
    if (booking.mode !== 'inperson' || !booking.scheduledAt) return;
    await prisma.$transaction(async (tx) => {
      const run = await tx.workout.findFirst({ where: { id: runningId, tenantId, status: 'in_progress' }, select: { scheduledAt: true } });
      if (!run || run.scheduledAt) return;
      // запись успели начать — не трогаем ни её, ни идущую
      const gone = await tx.workout.deleteMany({ where: { id: booking.id, tenantId, status: 'planned' } });
      if (!gone.count) return;
      await tx.workout.update({
        where: { id: runningId },
        data: {
          mode: 'inperson', scheduledAt: booking.scheduledAt, startedByClient: true,
          clientResponse: booking.clientResponse, clientRespondedAt: booking.clientRespondedAt,
        },
      });
    });
  }

  /** Идущая тренировка для второго устройства: lastActiveAt — его секундомер знает простой. */
  async function resumedDto(full: NonNullable<PrismaWorkout>, tenantId: string) {
    const dto = await fillPrev(workoutDto(full), tenantId, full.clientId, full.startedAt ?? new Date(), full.gymId);
    return { ...dto, mode: full.mode, lastActiveAt: full.lastActiveAt?.toISOString() ?? null, resumed: true as const };
  }

  // «Как в плане» / «Снова легче» — поправка весов на самочувствие дня (day-adjust.ts)
  app.post('/workouts/:id/load-adjust', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    const { id } = req.params as { id: string };
    const body = parse(z.object({ apply: z.boolean() }), req.body);
    if (!body) return BAD();
    const w = await prisma.workout.findFirst({ where: { id, tenantId: c.tenantId }, select: { clientId: true, status: true } });
    if (!w) return fail('WORKOUT_NOT_FOUND', 'not found');
    if (!(await canAccessClient(c, w.clientId))) return fail('FORBIDDEN', 'нельзя менять чужую тренировку');
    if (w.status === 'completed') return fail('ALREADY_COMPLETED', 'тренировка уже завершена');
    if (!(await toggleLoadAdjust(id, body.apply))) return fail('NOTHING_TO_ADJUST', 'веса не поправлялись');
    const full = await loadWorkout(id, c.tenantId);
    if (!full) return fail('WORKOUT_NOT_FOUND', 'not found');
    return ok(workoutDto(full));
  });

  // Комментарии к уже сделанной тренировке (разбор, история): не трогая подходы.
  // Пишет тот, кто тренировался, и его тренер.
  app.patch('/workouts/:id/notes', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    const { id } = req.params as { id: string };
    const body = parse(z.object({
      note: cut(1000).nullable().optional(),
      exercises: z.array(z.object({ id: z.string().max(64), note: cut(500).nullable() })).max(40).optional(),
    }), req.body);
    if (!body) return BAD();
    const w = await prisma.workout.findFirst({ where: { id, tenantId: c.tenantId }, select: { id: true, clientId: true, status: true } });
    if (!w) return fail('WORKOUT_NOT_FOUND', 'not found');
    if (!(await canAccessClient(c, w.clientId))) return fail('FORBIDDEN', 'нельзя менять чужую тренировку');
    // правка завершённой: поздняя сверка старого телефона (lateSync) её не затирает
    const closedEdit = w.status === 'completed' ? { editedAfterCloseAt: new Date() } : {};
    await prisma.$transaction([
      ...(body.note !== undefined || w.status === 'completed'
        ? [prisma.workout.update({ where: { id }, data: { ...(body.note !== undefined ? { notes: body.note?.trim() || null } : {}), ...closedEdit } })]
        : []),
      ...(body.exercises ?? []).map((e) => prisma.workoutExercise.updateMany({ where: { id: e.id, workoutId: id }, data: { notes: e.note?.trim() || null } })),
    ]);
    const full = await loadWorkout(id, c.tenantId);
    return ok(full ? workoutDto(full) : null);
  });

  app.get('/workouts/:id', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    const { id } = req.params as { id: string };
    const w = await loadWorkout(id, c.tenantId);
    if (!w) return fail('WORKOUT_NOT_FOUND', 'not found');
    // путь не под /clients, а в тенанте тренера лежат тренировки всех его клиентов
    if (!(await canAccessClient(c, w.clientId))) return fail('FORBIDDEN', 'нет доступа к чужой тренировке');
    // «в прошлый раз» (подсказки веса, «лучше прошлого») — по тренировкам до этой
    return ok(await fillPrev(workoutDto(w), c.tenantId, w.clientId, w.startedAt ?? new Date(), w.gymId));
  });

  app.post('/workouts/:id/exercises', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    const { id } = req.params as { id: string };
    const body = parse(z.object({ exerciseId: z.string().min(1).max(64) }), req.body);
    if (!body) return BAD();
    const w = await loadWorkout(id, c.tenantId);
    if (!w) return fail('WORKOUT_NOT_FOUND', 'not found');
    if (!(await canAccessClient(c, w.clientId))) return fail('FORBIDDEN', 'нельзя менять чужую тренировку');
    const ex = await prisma.exercise.findUnique({ where: { id: body.exerciseId } });
    if (!ex) return fail('EXERCISE_NOT_FOUND', 'not found');
    const scheme = DEFAULT_SET_SCHEME;
    const base = BASE_WEIGHTS[ex.id] ?? 20;
    const we = await prisma.workoutExercise.create({
      data: {
        tenantId: c.tenantId, workoutId: id, exerciseId: ex.id,
        orderIndex: w.exercises.length + 1, plannedSets: scheme.sets, plannedRepsMax: scheme.reps,
      },
    });
    if (w.status === 'completed') await prisma.workout.update({ where: { id }, data: { editedAfterCloseAt: new Date() } });
    // вес и повторы по умолчанию — подсказка для ввода, а не план: план ставят только
    // программа, шаблон или генератор (иначе «выполнение плана» сравнивало бы с догадкой)
    await prisma.workoutSet.createMany({
      data: Array.from({ length: scheme.sets }, (_, i) => ({
        tenantId: c.tenantId, workoutExerciseId: we.id, setIndex: i + 1,
        actualWeightKg: base, actualReps: scheme.reps,
      })),
    });
    const fresh = await loadWorkout(id, c.tenantId);
    return ok(await fillPrev(workoutDto(fresh!), c.tenantId, fresh!.clientId, fresh!.startedAt ?? new Date(), fresh!.gymId));
  });

  /**
   * Сохранение тренировки прощает мелочи: число вне диапазона подрезаем, длинную
   * заметку обрезаем. Раньше любое такое поле отклоняло ВСЁ сохранение (400), а
   * приложение показывало «Нет связи» и повторяло без конца — завершить тренировку
   * было нельзя, хотя подходы сделаны. Пропустить отметки хуже, чем подрезать число.
   */
  const num = (lo: number, hi: number, int = false) => z.preprocess(
    (v) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, int ? Math.round(v) : v)) : v),
    z.number(),
  );
  const cut = (n: number) => z.preprocess((v) => (typeof v === 'string' ? v.slice(0, n) : v), z.string());
  // план вернувшейся строки (save-plan.ts): кривое значение — «плана нет», а не отказ всему сохранению
  const planNum = (lo: number, hi: number, int = false) => z.preprocess(
    (v) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, int ? Math.round(v) : v)) : null),
    z.number().nullable(),
  ).optional();
  const SaveSetSchema = z.object({
    id: z.string().optional(), // существующий id набора → update; иначе (или неизвестный) → create
    setIndex: num(1, 100, true),
    weight: num(0, 1000),
    // у упражнений на время здесь секунды (планка на 3 минуты — 180)
    reps: num(0, 3600, true),
    rpe: z.preprocess((v) => (typeof v === 'number' && Number.isFinite(v) ? (v < 1 || v > 10 ? null : v) : v), z.number().nullable().optional()),
    done: z.boolean().default(false),
    note: cut(280).nullable().optional(),
    // разминка приходит из приложения; старые версии поля не шлют, неизвестное значение подход не роняет
    setType: z.preprocess((v) => (v === 'warmup' || v === 'working' ? v : undefined), z.enum(['warmup', 'working']).optional()),
    // план пишется только у вернувшегося после «Мало времени» подхода (id с сервера), см. ниже
    plannedReps: planNum(1, 3600, true),
    plannedWeight: planNum(0, 1000),
  });
  /** «Мало времени»: под сколько минут сжата и сколько рабочих подходов снято по упражнению каталога */
  const TimeBoxBodySchema = z.object({
    minutes: z.number().int().min(1).max(600),
    cut: z.array(z.object({ exerciseId: z.string().min(1).max(64), sets: z.number().int().min(0).max(100) })).max(40),
  });
  const SaveWorkoutSchema = z.object({
    title: cut(200).nullable().optional(),
    /**
     * Строки, которые устройство изменило само (domain/sync-delta.ts): в идущей тренировке сервер
     * применяет только их. Без списка — снимок целиком, как раньше (старое приложение, правка истории).
     */
    touched: z.array(z.string().max(80)).max(2000).optional(),
    /** «Мало времени» с телефона (null — «Вернуть как было»): завершение без телефона пишет отчёт со сжатием */
    timeBox: z.preprocess(
      (v) => (v === null || TimeBoxBodySchema.safeParse(v).success ? v : undefined),
      TimeBoxBodySchema.nullable().optional(),
    ),
    /** последнее действие (фоновое сохранение отметок, ?sync=1) */
    // null — «отметок ещё не было»: так отдаёт сервер продолженную тренировку, и телефон шлёт её обратно
    // как есть. Раньше завершение отклонялось: «Сервер не принял тренировку»
    lastActiveAt: z.string().datetime().nullable().optional().transform((v) => v ?? undefined),
    /** комментарий к тренировке («новый зал, всё на тренажёрах», «болела голова») */
    note: cut(1000).nullable().optional(),
    exercises: z.array(z.object({
      id: z.string().optional(), // существующий id упражнения тренировки → update; иначе → create
      exerciseId: z.string().min(1).max(64),
      /** комментарий к упражнению («сиденье на 4», «плечо щёлкает») */
      note: cut(500).nullable().optional(),
      orderIndex: num(1, 1000, true),
      supersetGroup: cut(16).nullable().optional(),
      restSeconds: z.preprocess(
        (v) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(600, Math.max(15, Math.round(v))) : v),
        z.number().nullable().optional(),
      ),
      // план упражнения — как у подходов: только для вернувшегося после «Мало времени»
      targetRpe: planNum(1, 10),
      tempo: z.preprocess((v) => (typeof v === 'string' ? v.slice(0, 16) : null), z.string().nullable()).optional(),
      repsMin: planNum(1, 100, true),
      repsMax: planNum(1, 100, true),
      sets: z.array(SaveSetSchema).max(50),
    })).max(40),
  });

  /**
   * Заметки к упражнению из прошлых тренировок клиента (владелец 09.10.2026: «написал „делал с
   * зелёной резинкой“ — когда по плану выпадает то же упражнение, во время тренировки видит
   * комментарии; можно удалять и писать новые»). Заметка живёт в упражнении своей тренировки
   * (WorkoutExercise.notes): новая пишется в текущей, старые — отсюда, удалить — стереть её.
   */
  app.get('/clients/:id/exercise-notes', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    const { id } = req.params as { id: string };
    const q = req.query as { ids?: string; exclude?: string };
    if (!(await canAccessClient(c, id))) return fail('FORBIDDEN', 'нет доступа к другому клиенту');
    const ids = (q.ids ?? '').split(',').map((x) => x.trim()).filter(Boolean).slice(0, 60);
    if (!ids.length) return ok({ notes: {} });
    const rows = await prisma.workoutExercise.findMany({
      where: {
        tenantId: c.tenantId, exerciseId: { in: ids }, notes: { not: null },
        workout: { clientId: id, status: 'completed', ...(q.exclude ? { id: { not: q.exclude } } : {}) },
      },
      select: {
        id: true, exerciseId: true, notes: true, workoutId: true,
        workout: { select: { completedAt: true } },
        sets: {
          where: { completed: true, setType: { not: 'warmup' } },
          select: { actualWeightKg: true, actualReps: true },
        },
      },
      orderBy: { workout: { completedAt: 'desc' } },
      take: 400,
    });
    const notes: Record<string, Array<{ id: string; workoutId: string; date: string; text: string; weightKg?: number | null; reps?: number | null; setsCount?: number }>> = {};
    for (const r of rows) {
      const text = r.notes?.trim();
      if (!text) continue;
      const list = (notes[r.exerciseId] ??= []);
      if (list.length < 10) {
        let bestW: number | null = null;
        let bestR: number | null = null;
        for (const s of r.sets) {
          const w = s.actualWeightKg != null ? Number(s.actualWeightKg) : 0;
          const rp = s.actualReps ?? 0;
          if (bestW == null || w > bestW || (w === bestW && rp > (bestR ?? 0))) {
            bestW = w > 0 ? w : null;
            bestR = rp > 0 ? rp : null;
          }
        }
        list.push({
          id: r.id,
          workoutId: r.workoutId,
          date: localDate(r.workout.completedAt ?? new Date()),
          text,
          ...(bestW != null ? { weightKg: bestW } : {}),
          ...(bestR != null ? { reps: bestR } : {}),
          ...(r.sets.length > 0 ? { setsCount: r.sets.length } : {}),
        });
      }
    }
    return ok({ notes });
  });

  /** Стереть заметку к упражнению прошлой тренировки (подходы не трогаем). */
  app.delete('/exercise-notes/:id', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    const { id } = req.params as { id: string };
    const we = await prisma.workoutExercise.findFirst({ where: { id, tenantId: c.tenantId }, select: { id: true, workoutId: true, workout: { select: { clientId: true, status: true } } } });
    if (!we) return fail('NOTE_NOT_FOUND', 'not found');
    if (!(await canAccessClient(c, we.workout.clientId))) return fail('FORBIDDEN', 'нельзя менять чужую заметку');
    await prisma.$transaction([
      prisma.workoutExercise.update({ where: { id }, data: { notes: null } }),
      // стёртая заметка завершённой — правка после закрытия (lateSync)
      ...(we.workout.status === 'completed' ? [prisma.workout.update({ where: { id: we.workoutId }, data: { editedAfterCloseAt: new Date() } })] : []),
    ]);
    return ok({ ok: true as const });
  });

  /**
   * Удалить прошлую тренировку (владелец 09.10.2026: «нужно добавить возможность удалять и
   * редактировать прошлые тренировки»). Рекорды, прогресс, серия, награды и программа
   * считаются по тренировкам на лету — пересчитаются сами. Занятие возвращается в тот пакет, из
   * которого списала именно эта тренировка (Workout.packageId); у абонемента на срок — минус посещение
   * по той же записи. Записи нет — не списывали, пакет не трогаем. Клиент тренера удаляет только то,
   * что делал сам (онлайн); очную — тренер.
   */
  app.delete('/workouts/:id', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    const { id } = req.params as { id: string };
    const w = await prisma.workout.findFirst({
      where: { id, tenantId: c.tenantId },
      select: { id: true, clientId: true, status: true, mode: true, packageId: true },
    });
    if (!w) return fail('WORKOUT_NOT_FOUND', 'not found');
    if (!(await canAccessClient(c, w.clientId))) return fail('FORBIDDEN', 'нельзя удалить чужую тренировку');
    if (w.status !== 'completed') return fail('NOT_COMPLETED', 'удалить можно только проведённую тренировку');
    if (c.role === 'client' && w.mode !== 'online') return fail('FORBIDDEN', 'очную тренировку удаляет тренер');
    let returned = false;
    await prisma.$transaction(async (tx) => {
      if (w.packageId) {
        // пакет, заменённый новым (archived), не оживляем: отметки в нём уже недоступны
        const pkg = await tx.clientPackage.findFirst({
          where: { id: w.packageId, tenantId: c.tenantId, status: { in: ['active', 'exhausted'] }, usedSessions: { gt: 0 } },
        });
        const back = sessionOnDelete(pkg);
        if (pkg && back !== 'none') {
          const used = pkg.usedSessions - 1;
          await tx.clientPackage.update({
            where: { id: pkg.id },
            data: back === 'visit' ? { usedSessions: { increment: -1 } } : { usedSessions: { increment: -1 }, status: used >= pkg.totalSessions ? 'exhausted' : 'active' },
          });
          returned = back === 'session';
        }
      }
      // подходы, упражнения и видео к подходам уходят каскадом
      await tx.workout.delete({ where: { id: w.id } });
    });
    invalidateReadiness(c.tenantId, w.clientId);
    return ok({ ok: true as const, packageReturned: returned });
  });

  /**
   * Автосохранение или «Сохранить» в боте закрыли тренировку тем, что успело дойти, а телефон был без
   * сети: его отметки новее принимаем той же сверкой (PATCH ?sync=1). Так же — когда её закрыл человек
   * с другого устройства, пока отметки телефона ещё не дошли, если телефон называет свои строки
   * (touched): чужого он тогда не снимает. Тренировку второй раз не завершаем — занятие, отчёт и
   * сообщение тренеру уже решены при закрытии. Правку после закрытия (история, комментарии, удалённые
   * подходы и упражнения) старый телефон не затирает: она отмечена явно (editedAfterCloseAt). Раньше
   * признак выводился из updatedAt подходов, а комментарий и удаление следа не оставляли, реакция
   * тренера сдвигала updatedAt самой тренировки и прятала правку.
   */
  async function lateSync(
    w: { status: string; autoSaved: boolean; unfinishedNoticeAt: Date | null; completedAt: Date | null; editedAfterCloseAt: Date | null },
    lastActiveAt: string | undefined,
    touched: readonly string[] | undefined,
  ): Promise<boolean> {
    if (w.status !== 'completed') return false;
    return lateSyncAction({
      status: w.status, autoSaved: w.autoSaved, noticed: !!w.unfinishedNoticeAt, completedAtMs: w.completedAt?.getTime() ?? null,
      localLastActiveAtMs: lastActiveAt ? Math.min(new Date(lastActiveAt).getTime(), Date.now()) : null,
      editedAfterClose: !!w.editedAfterCloseAt,
      ownChanges: !!touched?.length,
      nowMs: Date.now(),
    }) === 'merge';
  }

  /**
   * Постоянный id строки телефона (`set_…`, `we_…`) в этой тренировке. Раньше каждая отправка
   * создавала её заново со случайным id и удаляла прежнюю: на двух устройствах копия второго
   * удалялась, а при сверке по тронутым строкам каждая правка создавала бы дубль.
   */
  function localRowId(workoutId: string, localId: string): string {
    const h = createHash('sha256').update(`${workoutId}:${localId}`).digest('hex');
    const variant = ((parseInt(h[16]!, 16) & 0x3) | 0x8).toString(16);
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-${variant}${h.slice(17, 20)}-${h.slice(20, 32)}`;
  }

  // Full-state save: reconciles exercise/set rows with the payload snapshot (update-in-place
  // for known ids, create for new, delete for removed). ВАЖНО: раньше это было
  // deleteMany+createMany на каждый save — все WorkoutSet id менялись, что каскадно
  // удаляло прикреплённые видео к подходам (WorkoutSetMedia onDelete: Cascade) при
  // каждом сохранении. Reconciliation сохраняет id существующих строк → медиа не теряется.
  app.patch('/workouts/:id', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    const { id } = req.params as { id: string };
    const body = parse(SaveWorkoutSchema, req.body);
    if (!body) return BAD();
    const w = await prisma.workout.findFirst({ where: { id, tenantId: c.tenantId } });
    if (!w) return fail('WORKOUT_NOT_FOUND', 'not found');
    // клиент сохраняет только свою тренировку — иначе переписал бы подходы соседа по залу
    if (!(await canAccessClient(c, w.clientId))) return fail('FORBIDDEN', 'нельзя менять чужую тренировку');
    // Фоновое сохранение отметок с телефона: в идущую тренировку. Завершённую или отменённую
    // старый телефон не переписывает — он узнаёт статус и убирает её у себя (lib/workoutSync.ts).
    // Исключение — late ниже: тренировку закрыл сервер по старому срезу, а отметки новее были без сети.
    const sync = (req.query as { sync?: string }).sync === '1';
    const late = sync && await lateSync(w, body.lastActiveAt, body.touched);
    if (sync && w.status !== 'in_progress' && !late) return ok({ status: w.status });
    /*
     * Идущую тренировку могут вести два устройства (второе продолжило её — resumed): у каждого свой
     * снимок, и снимок целиком снимал бы отметки другого. Устройство называет строки, которые изменило
     * само (touched), — применяем только их (domain/sync-delta.ts). Завершённую правят из истории одним
     * снимком без списка — там как раньше. Со списком в завершённую приходят поздние отметки (late) и
     * завершение с устройства, пока другое уже закрыло её: тоже только своё.
     */
    const merge = !!body.touched && (w.status === 'in_progress' || w.status === 'completed');
    const touched = new Set(body.touched ?? []);
    const isTouched = (raw: string | undefined) => !raw || touched.has(raw);
    // validate FK targets up-front → clean 4xx instead of a transaction blow-up
    const ids = [...new Set(body.exercises.map((e) => e.exerciseId))];
    const found = await prisma.exercise.findMany({ where: { id: { in: ids } }, select: { id: true } });
    if (found.length !== ids.length) {
      // упражнения, которого нет в каталоге, сохранить нельзя (ссылка на каталог) — но из-за
      // одного такого не теряем всю тренировку: сохраняем остальные, а случай записываем
      const known = new Set(found.map((e) => e.id));
      const lost = body.exercises.filter((e) => !known.has(e.exerciseId)).map((e) => e.exerciseId);
      await recordError({ kind: 'server', message: `save workout: unknown exerciseId ${lost.join(',')}`.slice(0, 900), url: 'PATCH /workouts/:id' });
      body.exercises = body.exercises.filter((e) => known.has(e.exerciseId));
    }

    /*
     * Сохранение — горсткой пакетных запросов, а не запросом на каждый подход. API
     * живёт на Render в США, база — на Neon во Франкфурте: каждый запрос ~150 мс.
     * Раньше тренировка на 5 упражнений и 20 подходов — это ~40 запросов внутри
     * транзакции, 6 секунд при лимите в 5: база обрывала транзакцию, и завершить
     * тренировку было нельзя (владелец видел «Нет связи», потом «ошибка .»).
     * Теперь: одно чтение, затем удалить/создать/обновить пачками — ~6 запросов.
     */
    const existingEx = await prisma.workoutExercise.findMany({
      where: { workoutId: id },
      select: {
        id: true, exerciseId: true, orderIndex: true, supersetGroup: true, restSeconds: true, notes: true,
        sets: { select: { id: true, setIndex: true, actualWeightKg: true, actualReps: true, plannedWeightKg: true, plannedReps: true, rpe: true, completed: true, notes: true, setType: true } },
      },
    });
    const exById = new Map(existingEx.map((e) => [e.id, e]));
    /*
     * «Мало времени» → фоновая отправка удалила снятые строки → «Вернуть как было» вернул их на телефоне
     * с прежними id. Создаём их заново с теми же id, если они свободны: иначе id на телефоне и на
     * сервере расходились, и упражнение пересоздавалось на каждой отправке, а «Как в плане» (веса по
     * setId) теряло подходы. Свободен — значит строки с таким id нет нигде (PK общий на всю базу).
     */
    // строка телефона (`set_…`, `we_…`) — тот же id на сервере при каждой отправке (localRowId)
    const rowId = (raw: string | undefined) => (raw == null ? undefined : isServerRowId(raw) ? raw : localRowId(id, raw));
    const touchedRows = new Set([...touched].map((x) => rowId(x)!));
    const ownSetIds = new Set(existingEx.flatMap((e) => e.sets.map((x) => x.id)));
    const backExIds = body.exercises.map((e) => e.id).filter((x): x is string => isServerRowId(x) && !exById.has(x));
    const backSetIds = body.exercises.flatMap((e) => e.sets.map((x) => x.id)).filter((x): x is string => isServerRowId(x) && !ownSetIds.has(x));
    const [takenEx, takenSets] = await Promise.all([
      backExIds.length ? prisma.workoutExercise.findMany({ where: { id: { in: backExIds } }, select: { id: true } }) : [],
      backSetIds.length ? prisma.workoutSet.findMany({ where: { id: { in: backSetIds } }, select: { id: true } }) : [],
    ]);
    const freeIds = new Set([...backExIds, ...backSetIds]);
    for (const t of [...takenEx, ...takenSets]) freeIds.delete(t.id);
    // каждый свободный id — один раз: дубль в теле получит новый. Строка телефона берёт свой
    // постоянный id: в этой тренировке его нет (иначе она нашлась бы), в других быть не может
    const usedLocal = new Set<string>();
    const claimId = (x: string | undefined) => {
      if (x && freeIds.delete(x)) return x;
      const local = x && !isServerRowId(x) ? localRowId(id, x) : null;
      if (local && !usedLocal.has(local)) { usedLocal.add(local); return local; }
      return randomUUID();
    };
    // нетронутые строки, которые на сервере не так (отметка с другого устройства), и удалённые там:
    // устройство подтянет их к себе (lib/workoutSync.ts), если само их с тех пор не трогало
    const remote: Array<{ id: string; done: boolean; weight: number; reps: number; rpe: number | null }> = [];
    const gone: string[] = [];
    type SetRow = { id: string; weId: string; setIndex: number; weight: number; reps: number; rpe: number | null; done: boolean; note: string | null; setType: string | null };
    const keepEx = new Set<string>();
    const keepSets = new Set<string>();
    const exCreates: Prisma.WorkoutExerciseCreateManyInput[] = [];
    const exUpdates: Array<{ id: string; data: Prisma.WorkoutExerciseUpdateInput }> = [];
    const swapped: string[] = [];
    const setCreates: Prisma.WorkoutSetCreateManyInput[] = [];
    const setUpdates: SetRow[] = [];
    for (const ex of body.exercises) {
      const known = ex.id ? exById.get(rowId(ex.id)!) : undefined;
      // в упражнении отметили подход — оно тоже своё: удалённое на другом устройстве вернётся с отметками
      // (поля самого упражнения — название, порядок, заметка — по-прежнему только тронутые)
      const exAction = known
        ? syncRowAction({ merge, touched: isTouched(ex.id), onServer: true })
        : syncRowAction({ merge, touched: isTouched(ex.id) || ex.sets.some((st) => isTouched(st.id)), onServer: false });
      if (exAction === 'skip') {
        // удалено на другом устройстве — старая копия его не воскрешает
        gone.push(ex.id!);
        continue;
      }
      const weId = known?.id ?? claimId(ex.id);
      if (known) {
        keepEx.add(weId);
      }
      if (known && exAction === 'apply') {
        const restChanged = ex.restSeconds !== undefined && (ex.restSeconds ?? null) !== known.restSeconds;
        const noteChanged = ex.note !== undefined && (ex.note?.trim() || null) !== (known.notes ?? null);
        if (known.exerciseId !== ex.exerciseId || known.orderIndex !== ex.orderIndex || (known.supersetGroup ?? null) !== (ex.supersetGroup ?? null) || restChanged || noteChanged) {
          exUpdates.push({
            id: weId,
            data: {
              exercise: { connect: { id: ex.exerciseId } }, orderIndex: ex.orderIndex, supersetGroup: ex.supersetGroup ?? null,
              // диапазон был для прежнего упражнения, как и план подходов ниже
              ...(known.exerciseId !== ex.exerciseId ? { plannedRepsMin: null, plannedRepsMax: null } : {}),
              ...(ex.restSeconds !== undefined ? { restSeconds: ex.restSeconds } : {}),
              ...(ex.note !== undefined ? { notes: ex.note?.trim() || null } : {}),
            },
          });
        }
        // упражнение заменили на другое — план был для прежнего, сравнивать с ним нечестно
        if (known.exerciseId !== ex.exerciseId) swapped.push(weId);
      } else if (!known) {
        exCreates.push({
          id: weId, tenantId: c.tenantId, workoutId: id, exerciseId: ex.exerciseId,
          orderIndex: ex.orderIndex, supersetGroup: ex.supersetGroup ?? null, restSeconds: ex.restSeconds ?? null,
          notes: ex.note?.trim() || null,
          // вернулось после «Мало времени»: план запаса, повторов и темпа — тот, что был до сжатия
          ...(restoredExercisePlan(ex) ?? {}),
        });
      }
      for (const st of ex.sets) {
        // Пишем только факт. План (planned*) ставят программа, шаблон и генератор при
        // создании подходов — раньше каждое сохранение затирало его фактом, и сравнить
        // «план / сделано» было не с чем. Новый подход сверх плана плана не имеет; исключение —
        // подход, вернувшийся после «Мало времени» (id с сервера): его план приходит с телефона.
        const sid = rowId(st.id);
        const prev = known && sid ? known.sets.find((x) => x.id === sid) : undefined;
        const row = { weId, setIndex: st.setIndex, weight: st.weight, reps: st.reps, rpe: st.rpe ?? null, done: st.done, note: st.note ?? null, setType: st.setType ?? null };
        // упражнение создаётся заново — все его подходы с ним, иначе вернулись бы одни тронутые
        const setAction = known ? syncRowAction({ merge, touched: isTouched(st.id), onServer: !!prev }) : 'apply';
        if (setAction === 'skip') {
          gone.push(st.id!);
          continue;
        }
        if (prev && setAction === 'keep') {
          keepSets.add(prev.id);
          // как на сервере (workoutDto): факт, а без него план
          const now = {
            done: prev.completed, weight: Number(prev.actualWeightKg ?? prev.plannedWeightKg ?? 0), reps: prev.actualReps ?? prev.plannedReps ?? 8,
            rpe: prev.rpe == null ? null : Number(prev.rpe),
          };
          if (now.done !== row.done || now.weight !== row.weight || now.reps !== row.reps || now.rpe !== row.rpe) remote.push({ id: st.id!, ...now });
          continue;
        }
        if (!prev) {
          const plan = restoredSetPlan(st);
          setCreates.push({
            id: claimId(st.id),
            tenantId: c.tenantId, workoutExerciseId: weId, setIndex: row.setIndex,
            actualWeightKg: row.weight, actualReps: row.reps, rpe: row.rpe, completed: row.done, notes: row.note,
            ...(row.setType ? { setType: row.setType } : {}),
            ...(plan ?? {}),
          });
          continue;
        }
        keepSets.add(prev.id);
        const same = prev.setIndex === row.setIndex && prev.actualWeightKg != null && Number(prev.actualWeightKg) === row.weight
          && prev.actualReps === row.reps && (prev.rpe == null ? null : Number(prev.rpe)) === row.rpe
          && prev.completed === row.done && (prev.notes ?? null) === row.note
          && (row.setType == null || row.setType === prev.setType);
        if (!same) setUpdates.push({ id: prev.id, ...row });
      }
    }
    // нет в теле: удаляем, только если это снимок целиком или строку удалило само устройство —
    // иначе это свежее с другого устройства, которого здесь ещё нет
    const removedEx = existingEx.filter((e) => !keepEx.has(e.id) && syncRemoves({ merge, touched: touchedRows.has(e.id) })).map((e) => e.id);
    const removedSets = existingEx.filter((e) => keepEx.has(e.id)).flatMap((e) => e.sets)
      .filter((x) => !keepSets.has(x.id) && syncRemoves({ merge, touched: touchedRows.has(x.id) })).map((x) => x.id);

    await prisma.$transaction(async (tx) => {
      // название и комментарий — тоже только свои (поменяло само устройство)
      const own = !merge || touched.has(id);
      const noteNow = body.note === undefined || !own ? undefined : body.note?.trim() || null;
      const titleChanged = own && body.title !== undefined && body.title !== w.title;
      // правка завершённой из истории: поздняя сверка старого телефона (lateSync) её не затирает
      const closedEdit = !sync && w.status === 'completed';
      // «Мало времени» из сохранения перед завершением: «Вернуть как было» за секунды до «Завершить»
      // фоновая отправка уже не донесла бы, и отчёт взял бы старое сжатие (Workout.timeBox)
      const boxNow = !sync && w.status === 'in_progress' && body.timeBox !== undefined ? { timeBox: body.timeBox ?? Prisma.DbNull } : null;
      if (titleChanged || (noteNow !== undefined && noteNow !== w.notes) || closedEdit || boxNow) {
        await tx.workout.update({
          where: { id },
          data: {
            ...(titleChanged ? { title: body.title } : {}), ...(noteNow !== undefined ? { notes: noteNow } : {}),
            ...(closedEdit ? { editedAfterCloseAt: new Date() } : {}), ...boxNow,
          },
        });
      }
      if (removedEx.length) await tx.workoutExercise.deleteMany({ where: { id: { in: removedEx }, workoutId: id } });
      // skipDuplicates: та же строка телефона в двух отправках разом (постоянный id) — одна строка, а не отказ
      if (exCreates.length) await tx.workoutExercise.createMany({ data: exCreates, skipDuplicates: true });
      for (const u of exUpdates) await tx.workoutExercise.update({ where: { id: u.id }, data: u.data });
      if (swapped.length) await tx.workoutSet.updateMany({ where: { workoutExerciseId: { in: swapped } }, data: { plannedWeightKg: null, plannedReps: null } });
      if (removedSets.length) await tx.workoutSet.deleteMany({ where: { id: { in: removedSets } } });
      if (setCreates.length) await tx.workoutSet.createMany({ data: setCreates, skipDuplicates: true });
      if (setUpdates.length) {
        // все изменённые подходы — одним UPDATE … FROM (VALUES …)
        const rows = setUpdates.map((u) => Prisma.sql`(${u.id}, ${u.weId}, ${u.setIndex}::int, ${u.weight}::numeric, ${u.reps}::int, ${u.rpe}::numeric, ${u.done}::boolean, ${u.note}::text, ${u.setType}::text)`);
        await tx.$executeRaw`
          UPDATE "WorkoutSet" AS s SET
            "workoutExerciseId" = v.we, "setIndex" = v.i, "actualWeightKg" = v.w, "actualReps" = v.r,
            "rpe" = v.rpe, "completed" = v.c, "notes" = v.n, "setType" = COALESCE(v.t, s."setType"), "updatedAt" = NOW()
          FROM (VALUES ${Prisma.join(rows)}) AS v(id, we, i, w, r, rpe, c, n, t)
          WHERE s."id" = v.id AND s."tenantId" = ${c.tenantId}`;
      }
    }, { maxWait: 10_000, timeout: 30_000 });
    if (w.status === 'completed') invalidateReadiness(c.tenantId, w.clientId);
    if (sync) {
      const at = body.lastActiveAt ? new Date(body.lastActiveAt) : new Date();
      const lastActiveAt = at.getTime() > Date.now() ? new Date() : at;
      // «Мало времени» помним на сервере: завершение без телефона (автосохранение, «Сохранить» в
      // боте) иначе писало бы «все по плану» и прибавку за урезанный план
      const timeBox = body.timeBox === undefined ? {} : { timeBox: body.timeBox ?? Prisma.DbNull };
      if (late) {
        // закрыл сервер — временем последнего действия, теперь оно с телефона, если новее; назад не
        // двигаем. Закрыл человек с другого устройства — его «Завершить» и есть конец тренировки:
        // поздний телефон не сдвигает день и не раздувает минуты. Списание, отчёт и autoSaved не трогаем
        const later = (prev: Date | null) => (prev && prev > lastActiveAt ? prev : lastActiveAt);
        const byServer = w.autoSaved || !!w.unfinishedNoticeAt;
        const moved = body.lastActiveAt
          ? { ...(byServer ? { completedAt: later(w.completedAt) } : {}), lastActiveAt: later(w.lastActiveAt) }
          : {};
        if (Object.keys(moved).length) await prisma.workout.updateMany({ where: { id, status: 'completed' }, data: moved });
        return ok({ status: 'completed', merged: true });
      }
      // два устройства: последнее действие — самое позднее из них, старый снимок его не откатывает
      const latest = merge && w.lastActiveAt && w.lastActiveAt > lastActiveAt ? w.lastActiveAt : lastActiveAt;
      await prisma.workout.update({ where: { id }, data: { lastActiveAt: latest, ...timeBox } });
      return ok({ status: w.status, ...(merge ? { remote, gone } : {}) });
    }
    const fresh = await loadWorkout(id, c.tenantId);
    return ok(workoutDto(fresh!));
  });

  /* ------------------------------ расписание (planned) ------------------------------ */
  // Лёгкое планирование сессий поверх Workout.scheduledAt; напоминания и ответы
  // клиентов («Приду / Перенести») — в reminders.ts.
  app.get('/schedule', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    // «с сегодняшнего утра» — по часам телефона: сервер живёт в UTC, и по его полуночи
    // утренние записи московского тренера до 03:00 выпадали из списка
    const q = req.query as { tz?: string; from?: string };
    const tz = validTimeZone(q.tz);
    const today = localDate(new Date(), tz);
    const startOfToday = localDayRange(today, tz).gte;
    // «вся неделя» (сетка расписания): с понедельника — ещё и проведённые тренировки
    // прошедших дней, чтобы неделя была видна целиком. Не дальше недели назад.
    const from = q.from && /^\d{4}-\d{2}-\d{2}$/.test(q.from) && q.from < today ? q.from : null;
    const fromStart = from ? localDayRange(from, tz).gte : null;
    const withDone = !!fromStart && fromStart.getTime() >= startOfToday.getTime() - 7 * 86_400_000;
    // клиент состоит в тенанте тренера — без этого фильтра он видел бы записи всех
    // клиентов своего тренера (имена и время), а не только свои
    let ownClientId: string | undefined;
    if (c.role === 'client') {
      const own = await ownClientIdOf(c);
      if (!own) return ok([]);
      ownClientId = own;
    }
    // самостоятельные тренировки из программы — не встречи тренера
    const whose = ownClientId ? { clientId: ownClientId } : NOT_SELF_PROGRAM;
    const [list, done] = await Promise.all([
      prisma.workout.findMany({
        where: {
          tenantId: c.tenantId, status: 'planned', scheduledAt: { gte: startOfToday },
          // тренировки программ — только на 45 дней вперёд: иначе записи на месяцы вперёд
          // вытеснили бы из списка ручные (ручные — без ограничения, как раньше)
          OR: [{ programWeek: null }, { scheduledAt: { lt: new Date(startOfToday.getTime() + 45 * 86_400_000) } }],
          ...whose,
        },
        orderBy: { scheduledAt: 'asc' }, take: 500,
        include: { client: { select: { fullName: true } } },
      }),
      withDone
        ? prisma.workout.findMany({
          where: { tenantId: c.tenantId, status: 'completed', completedAt: { gte: fromStart! }, ...whose },
          orderBy: { completedAt: 'asc' }, take: 300,
          include: { client: { select: { fullName: true } } },
        })
        : Promise.resolve([]),
    ]);
    // тренеру — сколько оплаченных тренировок осталось у клиента (по действующим пакетам):
    // видно прямо в расписании, кому пора продлевать (владелец 06.10)
    const pack = new Map<string, { left: number; total: number }>();
    if (!ownClientId) {
      const ids = [...new Set([...list, ...done].map((w) => w.clientId))];
      const packages = ids.length
        // абонементы на срок — без счёта занятий: в расписании им нечего показывать
        ? await prisma.clientPackage.findMany({ where: { tenantId: c.tenantId, clientId: { in: ids }, status: 'active', endsAt: null }, select: { clientId: true, totalSessions: true, usedSessions: true } })
        : [];
      for (const p of packages) {
        const cur = pack.get(p.clientId) ?? { left: 0, total: 0 };
        pack.set(p.clientId, { left: cur.left + Math.max(0, p.totalSessions - p.usedSessions), total: cur.total + p.totalSessions });
      }
    }
    const packOf = (clientId: string) => {
      const p = pack.get(clientId);
      return p ? { packageLeft: p.left, packageTotal: p.total } : {};
    };
    return ok([
      // проведённые — во время записи (или начала), с отметкой «было»
      ...done.map((w) => ({
        id: w.id, clientId: w.clientId, clientName: w.client.fullName,
        title: w.title ?? 'Тренировка', scheduledAt: (w.scheduledAt ?? w.startedAt ?? w.completedAt)?.toISOString() ?? null,
        clientResponse: null, status: 'done' as const, ...packOf(w.clientId),
      })),
      ...list.map((w) => ({
        id: w.id, clientId: w.clientId, clientName: w.client.fullName,
        title: w.title ?? 'Тренировка', scheduledAt: w.scheduledAt?.toISOString() ?? null,
        clientResponse: w.clientResponse ?? null, status: 'planned' as const, ...packOf(w.clientId),
      })),
    ]);
  });

  app.post('/clients/:id/schedule', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    // расписание ведёт тренер; клиент записывается сам через самозапись (booking.ts), там свои правила
    if (!isCoach(c)) return fail('FORBIDDEN', 'только для тренера');
    const { id } = req.params as { id: string };
    const body = parse(z.object({ scheduledAt: z.string().min(1).max(40), title: z.string().max(120).optional() }), req.body);
    if (!body) return BAD();
    const when = new Date(body.scheduledAt);
    if (Number.isNaN(when.getTime())) return BAD();
    const client = await prisma.client.findFirst({ where: { id, tenantId: c.tenantId } });
    if (!client) return fail('CLIENT_NOT_FOUND', 'not found');
    const coach = await prisma.coachProfile.findFirst({ where: { tenantId: c.tenantId } });
    if (!coach) return fail('COACH_NOT_FOUND', 'coach profile missing');
    const w = await prisma.workout.create({
      data: {
        tenantId: c.tenantId, clientId: id, coachId: coach.id,
        title: body.title?.trim() || 'Тренировка', status: 'planned', scheduledAt: when, source: 'manual',
      },
    });
    return ok({ id: w.id, clientId: id, clientName: client.fullName, title: w.title, scheduledAt: when.toISOString() });
  });

  // перенос/переименование запланированной сессии (только ещё не начатой)
  app.patch('/schedule/:workoutId', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    // переносит и отменяет тренер; клиент в тенанте тренера не должен двигать чужие записи
    if (c.role === 'client') return fail('FORBIDDEN', 'только для тренера');
    const { workoutId } = req.params as { workoutId: string };
    const body = parse(z.object({
      scheduledAt: z.string().min(1).max(40).optional(),
      title: z.string().max(120).optional(),
    }), req.body);
    if (!body) return BAD();
    const existing = await prisma.workout.findFirst({ where: { id: workoutId, tenantId: c.tenantId, status: 'planned' } });
    if (!existing) return fail('SESSION_NOT_FOUND', 'сессия не найдена или уже начата');
    const data: {
      scheduledAt?: Date; title?: string;
      reminderSentAt?: null; dayBeforeSentAt?: null; clientResponse?: null; clientRespondedAt?: null;
    } = {};
    if (body.scheduledAt !== undefined) {
      const when = new Date(body.scheduledAt);
      if (Number.isNaN(when.getTime())) return BAD();
      data.scheduledAt = when;
      // новое время — старые напоминания и ответ клиента к нему не относятся:
      // бот заново спросит накануне и напомнит перед стартом
      if (existing.scheduledAt?.getTime() !== when.getTime()) {
        Object.assign(data, { reminderSentAt: null, dayBeforeSentAt: null, clientResponse: null, clientRespondedAt: null });
      }
    }
    if (body.title !== undefined) data.title = body.title.trim() || 'Тренировка';
    const w = await prisma.workout.update({ where: { id: workoutId }, data });
    const client = await prisma.client.findFirst({ where: { id: w.clientId, tenantId: c.tenantId }, select: { fullName: true } });
    return ok({
      id: w.id, clientId: w.clientId, clientName: client?.fullName ?? '',
      title: w.title ?? 'Тренировка', scheduledAt: w.scheduledAt?.toISOString() ?? null,
      clientResponse: w.clientResponse ?? null,
    });
  });

  /**
   * Пропущенная тренировка программы (владелец 08.10.2026): «сделал» — отметить выполненной,
   * «пропустить» — просто пропустить, «перенести» — на дату, и следующие сдвигаются за ней.
   * Клиент решает только за свои самостоятельные (online); очные — тренер.
   */
  app.post('/schedule/:workoutId/missed', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    const { workoutId } = req.params as { workoutId: string };
    const body = parse(z.discriminatedUnion('action', [
      z.object({ action: z.literal('done') }),
      z.object({ action: z.literal('skip') }),
      z.object({ action: z.literal('move'), date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }),
    ]), req.body);
    if (!body) return BAD();
    const w = await prisma.workout.findFirst({ where: { id: workoutId, tenantId: c.tenantId, status: 'planned', programWeek: { not: null } }, select: { clientId: true, mode: true } });
    if (!w) return fail('SESSION_NOT_FOUND', 'тренировка не найдена или уже начата');
    if (!(await canAccessClient(c, w.clientId))) return fail('FORBIDDEN', 'чужая тренировка');
    if (c.role === 'client' && w.mode !== 'online') return fail('FORBIDDEN', 'очную тренировку переносит тренер');
    const r = await resolveMissed(c.tenantId, workoutId, body);
    if ('error' in r) return fail(r.error, r.error === 'BAD_DATE' ? 'дата — сегодня или позже' : 'тренировка не найдена');
    if (body.action === 'done') {
      invalidateReadiness(c.tenantId, w.clientId);
      // как у обычной: пакет, отчёт тренеру, «живая программа» (best-effort)
      await onWorkoutCompleted(c.tenantId, workoutId).catch(() => null);
    }
    return ok(r);
  });

  app.delete('/schedule/:workoutId', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    if (c.role === 'client') return fail('FORBIDDEN', 'только для тренера');
    const { workoutId } = req.params as { workoutId: string };
    // удаляем только ещё не начатую (planned) сессию своего тенанта
    await prisma.workout.deleteMany({ where: { id: workoutId, tenantId: c.tenantId, status: 'planned' } });
    return ok({ ok: true });
  });

  /* ------------------------------ массовая рассылка ------------------------------ */
  // Отправка одного сообщения нескольким клиентам своего тенанта через Telegram.
  app.post('/clients/broadcast', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    const body = parse(z.object({
      clientIds: z.array(z.string().max(64)).min(1).max(300),
      text: z.string().min(1).max(2000),
    }), req.body);
    if (!body) return BAD();
    // только клиенты ЭТОГО тенанта (никакой рассылки за пределы) и только с привязанным TG
    const targets = await prisma.client.findMany({
      where: { id: { in: body.clientIds }, tenantId: c.tenantId },
      include: { user: true },
    });
    let sent = 0;
    let noTelegram = 0;
    for (const cl of targets) {
      const tgId = cl.user?.telegramUserId;
      if (!tgId) { noTelegram += 1; continue; }
      const r = await tgCall('sendMessage', { chat_id: tgId, text: body.text });
      if (!('skipped' in (r as object))) sent += 1;
    }
    return ok({ sent, total: targets.length, noTelegram });
  });

  // Заготовки сообщений для рассылки — чтобы не набирать одно и то же каждый раз.
  // Рассылка — инструмент тренера; клиент в его тенанте читал, добавлял и удалял бы заготовки.
  app.get('/broadcast-templates', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    if (c.role === 'client') return fail('FORBIDDEN', 'только для тренера');
    const list = await prisma.broadcastTemplate.findMany({
      where: { tenantId: c.tenantId }, orderBy: { createdAt: 'desc' }, take: 50,
    });
    return ok(list.map((t) => ({ id: t.id, title: t.title, text: t.text })));
  });

  app.post('/broadcast-templates', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    if (c.role === 'client') return fail('FORBIDDEN', 'только для тренера');
    const body = parse(z.object({
      title: z.string().min(1).max(80),
      text: z.string().min(1).max(2000),
    }), req.body);
    if (!body) return BAD();
    const t = await prisma.broadcastTemplate.create({
      data: { tenantId: c.tenantId, title: body.title.trim(), text: body.text.trim() },
    });
    return ok({ id: t.id, title: t.title, text: t.text });
  });

  app.delete('/broadcast-templates/:id', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    if (c.role === 'client') return fail('FORBIDDEN', 'только для тренера');
    const { id } = req.params as { id: string };
    await prisma.broadcastTemplate.deleteMany({ where: { id, tenantId: c.tenantId } });
    return ok({ ok: true });
  });

  // Recent completed workouts (client card history)
  app.get('/clients/:id/workouts', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    const { id } = req.params as { id: string };
    // ?limit= — история тренировок во вкладке «План» берёт больше десяти
    const limit = Math.min(60, Math.max(1, Number((req.query as { limit?: string }).limit) || 10));
    const list = await prisma.workout.findMany({
      where: { tenantId: c.tenantId, clientId: id, status: 'completed' },
      orderBy: { completedAt: 'desc' },
      take: limit,
      include: {
        exercises: {
          orderBy: { orderIndex: 'asc' },
          include: { exercise: { select: { nameEn: true, equipment: true } }, sets: { orderBy: { setIndex: 'asc' } } },
        },
      },
    });
    const records = await historyRecords(c.tenantId, id, list);
    const now = Date.now();
    return ok(list.map((w) => {
      const sets = w.exercises.flatMap((e) => e.sets).filter(isWorkingDone);
      const tonnage = sets.reduce((t, s) => t + Number(s.actualWeightKg ?? 0) * (s.actualReps ?? 0), 0);
      const minutes = w.startedAt && w.completedAt ? Math.max(1, Math.round((w.completedAt.getTime() - w.startedAt.getTime()) / 60_000)) : null;
      return {
        id: w.id, title: w.title ?? 'Тренировка', setsCount: sets.length,
        // в тоннах, как ждёт экран («5,4 т»): раньше уходили килограммы — «4250 т»
        tonnage: Math.round(tonnage / 100) / 10,
        daysAgo: w.completedAt ? Math.floor((now - w.completedAt.getTime()) / 86400000) : 0,
        date: w.completedAt ? localDate(w.completedAt) : undefined,
        at: w.startedAt?.toISOString() ?? w.completedAt?.toISOString(),
        program: w.programWeek && w.programDay ? { week: w.programWeek, day: w.programDay } : undefined,
        // забытая на сутки — не темп человека
        minutes: minutes != null && minutes <= 300 ? minutes : null,
        print: workoutPrint(w.exercises.map((e) => ({
          record: records.get(e.id) ?? false,
          sets: e.sets.filter((s) => s.setType !== 'warmup').map((s) => ({ weight: Number(s.actualWeightKg ?? 0), reps: s.actualReps ?? 0, done: s.completed })),
        }))),
      };
    }));
  });

  // Progress — weight series from real measurements + e1RM records from real workouts
  /**
   * Прогресс по КАЖДОМУ упражнению из истории (просьба владельца: «видеть весь прогресс»).
   * Значение тренировки — лучший подход, переведённый в расчётный максимум на раз (с учётом
   * запаса по RPE: «8 с запасом 2» — как 10 до отказа); у упражнений без веса — лучшие
   * повторы, у упражнений на время — секунды. Так «80 × 8» и «85 × 6» сравнимы.
   */
  /**
   * Нагрузка по неделям — для «коридора нагрузки» (как Activity Path у Gentler Streak; владелец
   * 09.10.2026, референсы): сделанные подходы и тоннаж за 10 недель, с понедельника, текущая —
   * последней. Коридор (обычная нагрузка ±) считает интерфейс.
   */
  app.get('/clients/:id/load-weeks', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    const { id } = req.params as { id: string };
    if (!(await canAccessClient(c, id))) return fail('FORBIDDEN', 'нет доступа к другому клиенту');
    const now = new Date();
    const today = localDate(now);
    const monday = addDays(today, -((dateWeekday(today) + 6) % 7));
    const starts = Array.from({ length: 10 }, (_, i) => addDays(monday, (i - 9) * 7));
    const from = localDayRange(starts[0]!).gte;
    const sets = await prisma.workoutSet.findMany({
      where: { tenantId: c.tenantId, completed: true, ...WORKING_SET, workoutExercise: { workout: { clientId: id, status: 'completed', completedAt: { gte: from } } } },
      select: { actualWeightKg: true, actualReps: true, workoutExercise: { select: { workout: { select: { completedAt: true } } } } },
      take: 20000,
    });
    const weeks = starts.map((start) => ({ start, sets: 0, tonnageKg: 0 }));
    for (const st of sets) {
      const at = st.workoutExercise.workout.completedAt;
      if (!at) continue;
      const d = localDate(at);
      const i = weeks.findIndex((w, k) => d >= w.start && (k === weeks.length - 1 || d < weeks[k + 1]!.start));
      if (i < 0) continue;
      weeks[i]!.sets += 1;
      weeks[i]!.tonnageKg += Number(st.actualWeightKg ?? 0) * (st.actualReps ?? 0);
    }
    return ok({ today, weeks: weeks.map((w) => ({ ...w, tonnageKg: Math.round(w.tonnageKg) })) });
  });

  app.get('/clients/:id/exercise-progress', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    const { id } = req.params as { id: string };
    if (!(await canAccessClient(c, id))) return fail('FORBIDDEN', 'нет доступа к другому клиенту');
    const [sets, owner] = await Promise.all([prisma.workoutSet.findMany({
      where: { tenantId: c.tenantId, completed: true, ...WORKING_SET, workoutExercise: { workout: { clientId: id, status: 'completed' } } },
      select: {
        actualWeightKg: true, actualReps: true, rpe: true,
        // медиа — ради анимации: без строки медиа у упражнений ExerciseDB вместо гифки был значок
        // гантели (владелец 09.10.2026: «так и не отображаются многие упражнения»)
        workoutExercise: { select: { exerciseId: true, workoutId: true, exercise: { select: { nameRu: true, nameEn: true, equipment: true, media: { take: 1, select: { externalUrl: true, storageProvider: true, storageKey: true } } } }, workout: { select: { completedAt: true, gymId: true } } } },
      },
      orderBy: { createdAt: 'desc' }, take: 6000,
    }), prisma.client.findFirst({ where: { id, tenantId: c.tenantId }, select: { homeGymId: true } })]);
    type Sess = { at: number; value: number; weightKg: number; reps: number };
    const byEx = new Map<string, { name: string; nameEn: string | null; media: MediaRow | null; weighted: boolean; sessions: Map<string, Sess> }>();
    for (const st of sets) {
      const we = st.workoutExercise;
      // тренажёры другого зала — не в прогресс: там свои стеки, «60» там ≠ «60» здесь
      if (!countsForProgress(we.exercise, we.workout.gymId, owner?.homeGymId)) continue;
      const kg = Number(st.actualWeightKg ?? 0);
      const reps = st.actualReps ?? 0;
      if (reps <= 0) continue;
      const entry = byEx.get(we.exerciseId) ?? { name: we.exercise.nameRu, nameEn: we.exercise.nameEn, media: we.exercise.media[0] ?? null, weighted: false, sessions: new Map<string, Sess>() };
      if (kg > 0) entry.weighted = true;
      const rir = st.rpe != null ? Math.min(4, Math.max(0, 10 - Number(st.rpe))) : 0;
      const at = (we.workout.completedAt ?? new Date()).getTime();
      // значение подхода считаем позже, когда ясно, какое упражнение (вес / без веса / время)
      const cur = entry.sessions.get(we.workoutId);
      const cand: Sess = { at, value: kg > 0 ? estimate1rm(kg, reps, rir) : reps, weightKg: kg, reps };
      if (!cur || (kg > 0 && cur.weightKg <= 0) || (((kg > 0) === (cur.weightKg > 0)) && cand.value > cur.value)) entry.sessions.set(we.workoutId, cand);
      byEx.set(we.exerciseId, entry);
    }
    const list = [...byEx.entries()].map(([exerciseId, e]) => {
      const timed = isTimedExercise(e.name, e.nameEn);
      const kind: 'weight' | 'reps' | 'time' = timed ? 'time' : e.weighted ? 'weight' : 'reps';
      const sessions = [...e.sessions.values()]
        .filter((x) => (kind === 'weight' ? x.weightKg > 0 : true))
        .sort((a, b) => a.at - b.at)
        .map((x) => ({ ...x, value: kind === 'weight' ? Math.round(x.value * 10) / 10 : x.reps }));
      const trend = exerciseTrend(sessions.map((x) => ({ at: x.at, value: x.value })));
      return {
        exerciseId, name: e.name, mediaId: mediaIdFor(exerciseId, e.media), kind,
        sessions: sessions.map((x) => ({ date: localDate(new Date(x.at)), value: x.value, weightKg: x.weightKg, reps: x.reps })),
        first: trend?.first ?? 0, best: trend?.best ?? 0, last: trend?.last ?? 0,
        changePct: trend?.changePct ?? null, monthPct: trend?.monthPct ?? null,
        lastDate: sessions.length ? localDate(new Date(sessions[sessions.length - 1]!.at)) : '',
        count: sessions.length,
      };
    }).filter((x) => x.count > 0)
      .sort((a, b) => b.lastDate.localeCompare(a.lastDate) || b.count - a.count);
    return ok({ exercises: list });
  });

  app.get('/clients/:id/progress', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    const { id } = req.params as { id: string };
    // замеры и подходы — разом: база далеко, по очереди это два обмена вместо одного
    const [ms, sets] = await Promise.all([
      prisma.bodyMeasurement.findMany({
        where: { tenantId: c.tenantId, clientId: id }, orderBy: { measuredAt: 'asc' }, take: 24,
      }),
      prisma.workoutSet.findMany({
        where: { tenantId: c.tenantId, completed: true, ...WORKING_SET, workoutExercise: { workout: { clientId: id, status: 'completed' } } },
        include: { workoutExercise: { include: { exercise: true, workout: true } } },
        orderBy: { createdAt: 'desc' }, take: 300,
      }).then(async (rows) => {
        // тренажёры другого зала — не в рекорды и график (там свои стеки)
        const owner = await prisma.client.findFirst({ where: { id, tenantId: c.tenantId }, select: { homeGymId: true } });
        return rows.filter((r) => countsForProgress(r.workoutExercise.exercise, r.workoutExercise.workout.gymId, owner?.homeGymId));
      }),
    ]);
    // подписи графиков по-русски: «03.10» (день.месяц), а не «10-03» из ISO — его читали как 10 марта
    const dm = (iso: string) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}`;
    const weightPoints = ms.filter((m) => m.weightKg != null).map((m) => ({
      label: dm(m.measuredAt.toISOString()), value: Number(m.weightKg),
    }));
    const bestByExercise = new Map<string, { name: string; e1rm: number; date: string }>();
    for (const s of sets) {
      const w = Number(s.actualWeightKg ?? 0); const r = s.actualReps ?? 0;
      if (w <= 0 || r <= 0) continue;
      const v = Math.round(e1rm(w, r));
      const key = s.workoutExercise.exerciseId;
      const cur = bestByExercise.get(key);
      if (!cur || v > cur.e1rm) {
        bestByExercise.set(key, {
          name: s.workoutExercise.exercise.nameRu, e1rm: v,
          date: (s.workoutExercise.workout.completedAt ?? s.createdAt).toISOString().slice(0, 10),
        });
      }
    }
    const records = [...bestByExercise.values()].sort((a, b) => b.e1rm - a.e1rm).slice(0, 5)
      .map((x) => ({ label: x.name, value: `≈ ${x.e1rm} кг на раз`, date: x.date }));

    // Недельный объём (тоннаж) — реальная работа клиента, а не демо-числа.
    const weekMs = 7 * 86_400_000;
    const now = Date.now();
    const tonnageByWeek = new Map<number, number>(); // 0 = текущая неделя, 7 = восемь недель назад
    const setsByExercise = new Map<string, { name: string; points: Array<{ at: number; e1rm: number }> }>();
    for (const s of sets) {
      const kg = Number(s.actualWeightKg ?? 0); const reps = s.actualReps ?? 0;
      if (kg <= 0 || reps <= 0) continue;
      const at = (s.workoutExercise.workout.completedAt ?? s.createdAt).getTime();
      const weeksAgo = Math.floor((now - at) / weekMs);
      if (weeksAgo >= 0 && weeksAgo < 8) {
        tonnageByWeek.set(weeksAgo, (tonnageByWeek.get(weeksAgo) ?? 0) + (kg * reps) / 1000);
      }
      const key = s.workoutExercise.exerciseId;
      const entry = setsByExercise.get(key) ?? { name: s.workoutExercise.exercise.nameRu, points: [] };
      entry.points.push({ at, e1rm: Math.round(e1rm(kg, reps)) });
      setsByExercise.set(key, entry);
    }
    const volumePoints = [...Array(8).keys()].reverse()
      // «7 нед. назад … сейчас» вместо «−7н»: шифр на оси графика не читался
      .map((weeksAgo) => ({ label: weeksAgo === 0 ? 'сейчас' : `${weeksAgo} нед. назад`, value: Math.round((tonnageByWeek.get(weeksAgo) ?? 0) * 10) / 10 }))
      .filter((_, i, arr) => arr.some((p) => p.value > 0));

    // «1ПМ» строим по САМОМУ ЧАСТОМУ упражнению клиента и подписываем его настоящим
    // названием — раньше метрика была захардкожена («1ПМ жим») и ни на чём не основана.
    const topExercise = [...setsByExercise.entries()].sort((a, b) => b[1].points.length - a[1].points.length)[0];
    const e1rmSeries: Array<{ metric: string; points: Array<{ label: string; value: number }>; records: Array<{ label: string; value: string; date: string }> }> = [];
    if (topExercise && topExercise[1].points.length >= 3) {
      const [, ex] = topExercise;
      // лучший подход каждого дня → точка на графике (по возрастанию даты)
      const bestByDay = new Map<string, number>();
      for (const pt of ex.points) {
        const day = new Date(pt.at).toISOString().slice(0, 10);
        bestByDay.set(day, Math.max(bestByDay.get(day) ?? 0, pt.e1rm));
      }
      const days = [...bestByDay.entries()].sort((a, b) => a[0].localeCompare(b[0])).slice(-8);
      e1rmSeries.push({
        metric: `Максимум · ${ex.name}`,
        points: days.map(([day, value]) => ({ label: dm(day), value })),
        records: days.length ? [{ label: `Лучший максимум на раз · ${ex.name}`, value: `${Math.max(...days.map(([, v]) => v))} кг`, date: days[days.length - 1]![0] }] : [],
      });
    }

    const series = [
      ...(volumePoints.length ? [{ metric: 'Объём, т', points: volumePoints, records }] : []),
      ...e1rmSeries,
      ...(weightPoints.length ? [{ metric: 'Вес тела', points: weightPoints, records: weightPoints.length ? [{ label: 'Минимум', value: `${Math.min(...weightPoints.map((p) => p.value))} кг`, date: '' }] : [] }] : []),
    ];
    // если данных нет совсем — отдаём пустой список, панель покажет «добавьте замеры»
    return ok(series.length ? series : []);
  });

  /* ------------------------------ training packages ------------------------------ */
  app.get('/clients/:id/packages', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    const { id } = req.params as { id: string };
    // абонемент на срок кончается по дате — отмечаем при чтении (как «exhausted» у пакета занятий)
    await prisma.clientPackage.updateMany({ where: { tenantId: c.tenantId, clientId: id, status: 'active', endsAt: { lt: new Date() } }, data: { status: 'exhausted' } });
    const list = await prisma.clientPackage.findMany({
      where: { tenantId: c.tenantId, clientId: id }, orderBy: { purchasedAt: 'desc' }, take: 20,
    });
    return ok(list.map(packageDto));
  });

  app.post('/clients/:id/packages', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    // продажа — учёт денег тренера: клиент «продал» бы себе пакет, а настоящий ушёл бы в архив
    if (!isCoach(c)) return fail('FORBIDDEN', 'только для тренера');
    const { id } = req.params as { id: string };
    const body = parse(CreatePackageSchema, req.body);
    if (!body || (!body.totalSessions && !body.periodMonths && !body.periodDays)) return BAD();
    const client = await prisma.client.findFirst({ where: { id, tenantId: c.tenantId } });
    if (!client) return fail('CLIENT_NOT_FOUND', 'not found');
    // new sale archives the previous active package (remaining sessions do not stack — простота учёта);
    // тот же путь, что у оплаченного счёта (invoices.ts)
    const p = await sellPackage(prisma, c.tenantId, id, body);
    return ok(packageDto(p));
  });

  // Ручная отметка занятия — раньше пакет списывался ТОЛЬКО завершением тренировки в
  // приложении; тренер не мог учесть занятие, проведённое вне приложения.
  // dir=-1 отменяет последнюю отметку (опечатался/отменили занятие).
  app.post('/packages/:packageId/mark', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    // занятия отмечает тренер: клиент мог «вернуть» себе занятие или списать чужое
    if (c.role === 'client') return fail('FORBIDDEN', 'только для тренера');
    const { packageId } = req.params as { packageId: string };
    const body = parse(z.object({ dir: z.union([z.literal(1), z.literal(-1)]).default(1) }), req.body);
    if (!body) return BAD();
    const pkg = await prisma.clientPackage.findFirst({ where: { id: packageId, tenantId: c.tenantId } });
    if (!pkg) return fail('PACKAGE_NOT_FOUND', 'not found');
    if (pkg.status === 'archived') return fail('PACKAGE_ARCHIVED', 'пакет заменён более новым — отметки недоступны');
    // Изменение считает база: завершение тренировки в ту же секунду тоже прибавляет занятие,
    // и запись готового числа затёрла бы его. Абонемент на срок: отметка — посещение, без потолка
    // и без «закончился».
    const live = { id: packageId, tenantId: c.tenantId, status: { not: 'archived' as const } };
    const room = body.dir < 0 ? { usedSessions: { gt: 0 } } : pkg.endsAt ? {} : { usedSessions: { lt: pkg.totalSessions } };
    await prisma.clientPackage.updateMany({ where: { ...live, ...room }, data: { usedSessions: { increment: body.dir } } });
    if (!pkg.endsAt) {
      await prisma.clientPackage.updateMany({ where: { ...live, usedSessions: { gte: pkg.totalSessions } }, data: { status: 'exhausted' } });
      await prisma.clientPackage.updateMany({ where: { ...live, usedSessions: { lt: pkg.totalSessions } }, data: { status: 'active' } });
    }
    const p = await prisma.clientPackage.findUnique({ where: { id: packageId } });
    if (!p) return fail('PACKAGE_NOT_FOUND', 'not found');
    return ok(packageDto(p));
  });

  /* ------------------------------ program templates ------------------------------ */
  // Библиотека шаблонов — рабочий материал тренера; клиентскому интерфейсу список не нужен
  // (назначенные тренировки клиент открывает через /workouts/:id/start).
  app.get('/templates', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    if (c.role === 'client') return fail('FORBIDDEN', 'только для тренера');
    const list = await prisma.workoutTemplate.findMany({ where: { tenantId: c.tenantId }, orderBy: { createdAt: 'desc' }, take: 50 });
    return ok(list.map((t) => ({
      id: t.id, title: t.title, exercises: t.exercises as TemplateExercise[], createdAt: t.createdAt.toISOString(),
    })));
  });

  // Шаблоны — общая библиотека тренера: клиент, сохранивший тренировку «как шаблон»,
  // подкладывал её тренеру, а мог и переписать или удалить тренерские.
  app.post('/templates', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    if (c.role === 'client') return fail('FORBIDDEN', 'только для тренера');
    const body = parse(z.object({
      title: z.string().min(1).max(120),
      exercises: z.array(TemplateExerciseSchema).min(1).max(30),
    }), req.body);
    if (!body) return BAD();
    const t = await prisma.workoutTemplate.create({
      data: { tenantId: c.tenantId, title: body.title, exercises: body.exercises },
    });
    return ok({ id: t.id, title: t.title, exercises: body.exercises, createdAt: t.createdAt.toISOString() });
  });

  // правка сохранённого шаблона (конструктор тренировки и правка недельного плана)
  app.put('/templates/:id', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    if (c.role === 'client') return fail('FORBIDDEN', 'только для тренера');
    const { id } = req.params as { id: string };
    const body = parse(z.object({
      title: z.string().min(1).max(120),
      exercises: z.array(TemplateExerciseSchema).min(1).max(30),
    }), req.body);
    if (!body) return BAD();
    const existing = await prisma.workoutTemplate.findFirst({ where: { id, tenantId: c.tenantId } });
    if (!existing) return fail('TEMPLATE_NOT_FOUND', 'not found');
    const t = await prisma.workoutTemplate.update({
      where: { id }, data: { title: body.title, exercises: body.exercises },
    });
    return ok({ id: t.id, title: t.title, exercises: body.exercises, createdAt: t.createdAt.toISOString() });
  });

  app.delete('/templates/:id', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    if (c.role === 'client') return fail('FORBIDDEN', 'только для тренера');
    const { id } = req.params as { id: string };
    await prisma.workoutTemplate.deleteMany({ where: { id, tenantId: c.tenantId } });
    return ok({ ok: true });
  });

  /* ------------------------------ заметки тренера (лента) ------------------------------ */
  const noteDto = (n: { id: string; text: string; toClient: boolean; createdAt: Date }) =>
    ({ id: n.id, text: n.text, toClient: n.toClient, createdAt: n.createdAt.toISOString() });

  // Журнал личный: тренеру писали «видны только вам», а клиент читал всё. Теперь клиент
  // получает только то, что тренер отправил ему сам («Сообщение клиенту»).
  app.get('/clients/:id/notes', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    const { id } = req.params as { id: string };
    const list = await prisma.clientNote.findMany({
      where: { tenantId: c.tenantId, clientId: id, ...(c.role === 'client' ? { toClient: true } : {}) },
      orderBy: { createdAt: 'desc' }, take: 100,
    });
    return ok(list.map(noteDto));
  });

  // Журнал ведёт тренер. Клиент мог писать, править и удалять записи тренера о себе —
  // хук «только свои данные» проверял лишь чей это клиент, а не кто пишет.
  app.post('/clients/:id/notes', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    if (c.role === 'client') return fail('FORBIDDEN', 'только для тренера');
    const { id } = req.params as { id: string };
    const body = parse(z.object({ text: z.string().min(1).max(2000), toClient: z.boolean().optional() }), req.body);
    if (!body) return BAD();
    const client = await prisma.client.findFirst({ where: { id, tenantId: c.tenantId } });
    if (!client) return fail('CLIENT_NOT_FOUND', 'not found');
    const toClient = body.toClient === true;
    const n = await prisma.clientNote.create({ data: { tenantId: c.tenantId, clientId: id, text: body.text, toClient } });
    // Сообщение клиенту — в переписку (чат с тренером, одна лента для обоих) и копией в
    // Telegram: в приложение он может не заходить днями. Не дошло (нет Telegram, бот
    // заблокирован) — сообщение всё равно видно ему в приложении.
    const delivered = toClient ? await sendCoachChatMessage(c.tenantId, id, body.text) : false;
    return ok({ ...noteDto(n), delivered });
  });

  // Раньше заметку можно было только удалить и написать заново — теряя дату первой записи.
  app.patch('/notes/:noteId', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    if (c.role === 'client') return fail('FORBIDDEN', 'только для тренера');
    const { noteId } = req.params as { noteId: string };
    const body = parse(z.object({ text: z.string().min(1).max(2000) }), req.body);
    if (!body) return BAD();
    const existing = await prisma.clientNote.findFirst({ where: { id: noteId, tenantId: c.tenantId } });
    if (!existing) return fail('NOTE_NOT_FOUND', 'not found');
    const n = await prisma.clientNote.update({ where: { id: noteId }, data: { text: body.text } });
    return ok(noteDto(n));
  });

  /* -------------------- Ежедневное самочувствие клиента -------------------- */
  // Субъективный сигнал (сон/боль/энергия) — отдельно от вычисляемой готовности по нагрузке.
  function todayDate(): Date {
    const d = new Date(); d.setHours(0, 0, 0, 0);
    return d;
  }

  // «Как ты сегодня?» всех клиентов за сегодня — для вкладки тренера «Сегодня»: кто пришёл
  // невыспавшимся или с забитыми мышцами, видно до тренировки. Путь не под /clients —
  // клиенту закрываем здесь же, иначе он прочитал бы самочувствие соседей по залу.
  app.get('/checkins/today', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    if (c.role === 'client') return fail('FORBIDDEN', 'только для тренера');
    // отметки и имена — разом (имена всех активных: их немного, зато без второго обмена)
    const [rows, clients] = await Promise.all([
      prisma.dailyCheckIn.findMany({
        where: { tenantId: c.tenantId, date: todayDate() },
        orderBy: { createdAt: 'desc' },
        take: 100,
      }),
      prisma.client.findMany({ where: { tenantId: c.tenantId, status: 'active' }, select: { id: true, fullName: true } }),
    ]);
    const name = new Map(clients.map((x) => [x.id, x.fullName]));
    return ok(rows.filter((r) => name.has(r.clientId)).map((r) => ({
      clientId: r.clientId, clientName: name.get(r.clientId)!,
      sleep: r.sleepQuality, soreness: r.soreness, energy: r.energy, note: r.note ?? null,
    })));
  });

  app.get('/clients/:id/checkin/today', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    const { id } = req.params as { id: string };
    const row = await prisma.dailyCheckIn.findUnique({
      where: { tenantId_clientId_date: { tenantId: c.tenantId, clientId: id, date: todayDate() } },
    });
    return ok(row ? {
      sleepQuality: row.sleepQuality, soreness: row.soreness, energy: row.energy, note: row.note,
    } : null);
  });

  app.post('/clients/:id/checkin', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    const { id } = req.params as { id: string };
    const body = parse(z.object({
      sleepQuality: z.number().int().min(1).max(5),
      soreness: z.number().int().min(1).max(5),
      energy: z.number().int().min(1).max(5),
      note: z.string().max(300).nullish(), // клиент шлёт note: null — .optional() его отвергал → «не удалось сохранить»
    }), req.body);
    if (!body) return BAD();
    const client = await prisma.client.findFirst({ where: { id, tenantId: c.tenantId } });
    if (!client) return fail('CLIENT_NOT_FOUND', 'not found');
    invalidateReadiness(c.tenantId, id);
    await prisma.dailyCheckIn.upsert({
      where: { tenantId_clientId_date: { tenantId: c.tenantId, clientId: id, date: todayDate() } },
      update: { sleepQuality: body.sleepQuality, soreness: body.soreness, energy: body.energy, note: body.note ?? null },
      create: {
        tenantId: c.tenantId, clientId: id, date: todayDate(),
        sleepQuality: body.sleepQuality, soreness: body.soreness, energy: body.energy, note: body.note ?? null,
      },
    });
    return ok({ ok: true });
  });

  // Последние 7 чек-инов — для тренера (компактная лента на карточке клиента)
  app.get('/clients/:id/checkin/recent', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    const { id } = req.params as { id: string };
    const rows = await prisma.dailyCheckIn.findMany({
      where: { tenantId: c.tenantId, clientId: id }, orderBy: { date: 'desc' }, take: 7,
    });
    return ok(rows.map((r) => ({
      date: r.date.toISOString().slice(0, 10), sleepQuality: r.sleepQuality, soreness: r.soreness, energy: r.energy, note: r.note,
    })));
  });

  app.delete('/notes/:noteId', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    if (c.role === 'client') return fail('FORBIDDEN', 'только для тренера');
    const { noteId } = req.params as { noteId: string };
    await prisma.clientNote.deleteMany({ where: { id: noteId, tenantId: c.tenantId } });
    return ok({ ok: true });
  });

  // Отправить активную программу клиенту в Telegram (замыкает петлю)
  app.post('/clients/:id/program/send', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    const { id } = req.params as { id: string };
    const prog = await prisma.clientProgram.findFirst({ where: { clientId: id, tenantId: c.tenantId } });
    if (!prog) return fail('PROGRAM_NOT_FOUND', 'нет активной программы');
    const tgId = await clientTelegramId(id, c.tenantId);
    if (!tgId) return fail('NO_TELEGRAM', 'Клиент не подключил Telegram');
    const weeks = prog.plan as ProgramWeek[];
    const week1 = weeks[0];
    const lines = [
      `📅 Ваша программа: «${prog.title}»`,
      // «8 недель · 3 тренировки в неделю» — раньше было «8 недели · 3 тренировок»
      `${pluralRu(weeks.length, 'неделя', 'недели', 'недель')} · ${pluralRu(week1?.days.length ?? 0, 'тренировка', 'тренировки', 'тренировок')} в неделю`,
      '',
      ...(week1?.days ?? []).map((d) => `• ${d.title} — ${d.exercises.length} упр. (${d.focus.join(', ')})`),
      '',
      'Открой приложение, чтобы начать 💪',
    ];
    const res = await tgCall('sendMessage', { chat_id: tgId, text: lines.join('\n') });
    return ok({ sent: !('skipped' in (res as object)) });
  });

  /* --------------------------- «мой профиль» для role=client --------------------------- */
  // кто мой тренер — чтобы клиент видел, что он чей-то клиент и чей именно
  app.get('/me/coach', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    const [coach, tenant] = await Promise.all([
      prisma.coachProfile.findFirst({ where: { tenantId: c.tenantId }, include: { user: true } }),
      prisma.tenant.findUnique({ where: { id: c.tenantId }, select: { name: true } }),
    ]);
    const name = coach?.user?.displayName ?? tenant?.name ?? null;
    return ok({
      name,
      avatarFileId: coach?.user?.avatarFileId ?? null,
      telegramPhotoUrl: coach?.user?.telegramPhotoUrl ?? null,
    });
  });

  // Клиент заполняет/правит СВОЮ карточку (опенинг-опросник) — только свою, по userId.
  app.patch('/me/client', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    const body = parse(z.object({
      // имя и фамилию человек правит сам в «Моей анкете» — у тренера карточка обновится тоже
      fullName: z.string().trim().min(1).max(120).optional(),
      sex: z.enum(['male', 'female']).nullish(),
      birthDate: z.string().min(4).max(40).nullish(),
      heightCm: z.number().min(80).max(260).nullish(),
      currentWeightKg: z.number().min(20).max(400).nullish(),
      experienceLevel: z.enum(['beginner', 'intermediate', 'advanced']).nullish(),
      primaryGoal: z.string().max(200).nullish(),
      environment: z.enum(['home', 'studio', 'gym']).nullish(),
      activityLevel: z.enum(['sedentary', 'light', 'active', 'heavy']).nullish(),
      anketa: AnketaSchema.optional(),
      // «Показывать меня в лиге» — только сам клиент, тренер за него не включает
      leagueVisible: z.boolean().optional(),
    }), req.body);
    if (!body) return BAD();
    const client = await prisma.client.findFirst({ where: { tenantId: c.tenantId, userId: c.userId } });
    if (!client) return fail('CLIENT_NOT_FOUND', 'нет клиентской карточки');
    const data: Record<string, unknown> = {};
    // ответы анкеты — в questionnaire поверх прежних (там же живут ответы мастера программ)
    if (body.anketa) {
      const prev = (client.questionnaire && typeof client.questionnaire === 'object' ? client.questionnaire : {}) as Record<string, unknown>;
      // формат занятий (офлайн/онлайн/гибрид) отмечает тренер — из анкеты клиента не берём
      const { trainFormat: _coachOnly, ...own } = body.anketa;
      data.questionnaire = { ...prev, ...own };
      // «питание не считаю» — вечернее «в дневнике пусто» ни к чему
      if (body.anketa.nutritionMode) data.foodReminders = body.anketa.nutritionMode !== 'off';
    }
    if (body.leagueVisible !== undefined) data.leagueVisible = body.leagueVisible;
    for (const k of ['fullName', 'sex', 'heightCm', 'currentWeightKg', 'experienceLevel', 'primaryGoal', 'environment', 'activityLevel'] as const) {
      if (body[k] !== undefined) data[k] = body[k];
    }
    if (body.birthDate !== undefined) {
      const d = body.birthDate ? new Date(body.birthDate) : null;
      data.birthDate = d && !Number.isNaN(d.getTime()) ? d : null;
    }
    const updated = await prisma.client.update({ where: { id: client.id }, data });
    return ok({
      id: updated.id, fullName: updated.fullName, sex: updated.sex,
      birthDate: updated.birthDate ? updated.birthDate.toISOString().slice(0, 10) : null,
      currentWeightKg: updated.currentWeightKg ? Number(updated.currentWeightKg) : null,
      heightCm: updated.heightCm ? Number(updated.heightCm) : null,
      experienceLevel: updated.experienceLevel, primaryGoal: updated.primaryGoal,
      environment: updated.environment, activityLevel: updated.activityLevel, status: updated.status,
      avgReadiness: null, lastVisit: '', todayWorkouts: 0,
      avatarFileId: updated.avatarFileId,
      anketa: anketaOf(updated.questionnaire),
    });
  });

  app.get('/me/client', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    const client = await prisma.client.findFirst({ where: { tenantId: c.tenantId, userId: c.userId } });
    if (!client) return fail('CLIENT_NOT_FOUND', 'нет клиентской карточки в этом тенанте');
    return ok({
      id: client.id, fullName: client.fullName, sex: client.sex,
      // без даты рождения анкета не подставляла возраст и спрашивала его заново
      birthDate: client.birthDate ? client.birthDate.toISOString().slice(0, 10) : null,
      currentWeightKg: client.currentWeightKg ? Number(client.currentWeightKg) : null,
      // рост и активность отдаём — иначе анкета спрашивала их заново при каждом редактировании
      heightCm: client.heightCm ? Number(client.heightCm) : null,
      experienceLevel: client.experienceLevel, primaryGoal: client.primaryGoal,
      environment: client.environment, activityLevel: client.activityLevel, status: client.status,
      avgReadiness: null, lastVisit: '', todayWorkouts: 0,
      avatarFileId: client.avatarFileId,
      anketa: anketaOf(client.questionnaire),
      // пауза сейчас — плашка «Пауза до …» на главной и строка в «Я»
      pause: (() => { const p = activePause(pausesOf(client.pauses), localDate(new Date())); return p ? { reason: p.reason, until: p.until } : null; })(),
    });
  });

  /* --------------------------- monthly client program --------------------------- */
  app.get('/clients/:id/program', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    const { id } = req.params as { id: string };
    // программа ждёт первую тренировку: пока её не было, прошедшие даты переезжают на сегодня
    await holdUntilFirstWorkout(c.tenantId, id).catch(() => false);
    // программа, пройденные дни, ближайшие записи и картинки — разом: по очереди это были
    // три-четыре обмена с далёкой базой (~150 мс каждый) на одном из главных экранов
    const [p, doneAll, upcoming] = await Promise.all([
      prisma.clientProgram.findFirst({ where: { clientId: id, tenantId: c.tenantId } }),
      // плавающий график: следующая тренировка — после последней сделанной, а не по дню недели;
      // все пройденные дни программы вкладка «Программа» отмечает зелёным
      prisma.workout.findMany({
        where: { tenantId: c.tenantId, clientId: id, status: 'completed', programWeek: { not: null }, programDay: { not: null } },
        orderBy: { completedAt: 'desc' },
        select: { programWeek: true, programDay: true, completedAt: true, source: true },
        take: 200,
      }),
      upcomingSessions(c.tenantId, id),
      warmExerciseMedia(), // первая программа после старта — уже с точными картинками
    ]);
    if (!p) return ok(null);
    // только дни этой программы — сделанные после её создания; перенесённые из дневника и
    // привязанные к дням при переносе — тоже, хоть и старше программы (их делали по ней же)
    const done = doneAll.filter((w) => w.completedAt && (w.completedAt >= p.createdAt || w.source === 'import'));
    const last = done[0];
    const missed = p.schedule ? await missedSessions(c.tenantId, id, p.schedule as ProgramSchedule) : [];
    return ok({
      ...programDto(p),
      upcoming: p.schedule ? upcoming : [],
      missed,
      lastDone: last ? { week: last.programWeek!, day: last.programDay!, at: last.completedAt!.toISOString() } : null,
      doneDays: [...new Set(done.map((w) => `${w.programWeek}:${w.programDay}`))],
    });
  });

  app.post('/clients/:id/program', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    const { id } = req.params as { id: string };
    if (!(await canEditProgram(c, id))) return fail('FORBIDDEN', 'программу ведёт тренер');
    const body = parse(z.object({ templateKey: z.string().min(1).max(64) }), req.body);
    if (!body) return BAD();
    const tpl = PROGRAM_TEMPLATES.find((t) => t.key === body.templateKey);
    if (!tpl) return fail('TEMPLATE_NOT_FOUND', 'unknown program template');
    const client = await prisma.client.findFirst({ where: { id, tenantId: c.tenantId } });
    if (!client) return fail('CLIENT_NOT_FOUND', 'not found');

    // персонализация из карточки клиента
    const plan = buildProgram(tpl, {
      level: client.experienceLevel as 'beginner' | 'intermediate' | 'advanced' | null,
      sex: client.sex as 'male' | 'female' | null,
    }, BASE_WEIGHTS);
    const weeks = enrichWeeks(plan.weeks);

    const prev = await prisma.clientProgram.findFirst({ where: { clientId: id, tenantId: c.tenantId }, select: { schedule: true } });
    await prisma.clientProgram.deleteMany({ where: { clientId: id, tenantId: c.tenantId } });
    const p = await prisma.clientProgram.create({
      // взятая клиентом из шаблонов — его собственная: он и дальше сможет её менять
      data: { tenantId: c.tenantId, clientId: id, templateKey: tpl.key, title: tpl.title, plan: weeks, ...(c.role === 'client' ? { meta: { by: 'client' } } : {}) },
    });
    await carryScheduleToNewProgram(c.tenantId, id, prev?.schedule);
    return ok(programDto(await prisma.clientProgram.findUniqueOrThrow({ where: { id: p.id } })));
  });

  // прямая правка плана: тренер меняет название дня и сеты/повторы/вес упражнений
  // (или убирает упражнение) — без пересоздания программы из шаблона.
  // 16 недель × 6 дней — это сотни килобайт; общий лимит тела запроса 64 КБ
  app.patch('/clients/:id/program', { bodyLimit: PROGRAM_BODY_LIMIT }, async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    const { id } = req.params as { id: string };
    if (!(await canEditProgram(c, id))) return fail('FORBIDDEN', 'программу ведёт тренер');
    const body = parse(z.object({ weeks: z.array(ProgramWeekSchema).min(1).max(16) }), req.body);
    if (!body) return BAD();
    const existing = await prisma.clientProgram.findFirst({ where: { clientId: id, tenantId: c.tenantId } });
    if (!existing) return fail('PROGRAM_NOT_FOUND', 'нет активной программы');
    const p = await prisma.clientProgram.update({ where: { id: existing.id }, data: { plan: body.weeks } });
    if (p.schedule) await syncSessionTitles(c.tenantId, id, body.weeks);
    return ok(programDto(p));
  });

  app.delete('/clients/:id/program', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    const { id } = req.params as { id: string };
    if (!(await canEditProgram(c, id))) return fail('FORBIDDEN', 'программу ведёт тренер');
    // будущие тренировки программы уходят вместе с ней — пустые записи в расписании никому не нужны
    await unscheduleProgram(c.tenantId, id);
    await prisma.clientProgram.deleteMany({ where: { clientId: id, tenantId: c.tenantId } });
    return ok({ ok: true });
  });

  /* ------------------------------ достижения клиента ------------------------------ */
  /**
   * Геймификация клиента: опыт, уровень, серия недель и мини-лига внутри тренера.
   * Считается на лету по завершённым тренировкам — отдельных таблиц не заводим.
   */
  // «Импульс» для главной: цель недели, серия недель, прогресс в весах за месяц (momentum.ts)
  app.get('/clients/:id/momentum', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    const { id } = req.params as { id: string };
    const now = new Date();
    // в первую неделю месяца — итоги прошлого месяца против позапрошлого: подходы нужны
    // с начала позапрошлого (70 дней хватает с запасом), иначе — два окна по 28 дней
    const firstWeek = Number(localDate(now).slice(8, 10)) <= 7;
    const since = new Date(now.getTime() - (firstWeek ? 70 : 60) * 86_400_000);
    // подходы — только за два окна сравнения; для серии хватает дат за год.
    // Проверка карточки — в той же пачке: по очереди это лишний обмен с базой
    const [client, recent, older, program] = await Promise.all([
      prisma.client.findFirst({ where: { id, tenantId: c.tenantId }, select: { id: true, pauses: true } }),
      prisma.workout.findMany({
        where: { tenantId: c.tenantId, clientId: id, status: 'completed', completedAt: { gte: since } },
        select: {
          completedAt: true,
          exercises: { select: { exerciseId: true, exercise: { select: { nameRu: true } }, sets: { where: WORKING_SET, select: { actualWeightKg: true, actualReps: true, completed: true } } } },
        },
      }),
      prisma.workout.findMany({
        where: { tenantId: c.tenantId, clientId: id, status: 'completed', completedAt: { lt: since, gte: new Date(now.getTime() - 400 * 86_400_000) } },
        select: { completedAt: true },
      }),
      prisma.clientProgram.findFirst({ where: { tenantId: c.tenantId, clientId: id }, select: { plan: true, meta: true } }),
    ]);
    if (!client) return fail('CLIENT_NOT_FOUND', 'not found');
    const list: MomentumWorkout[] = [
      ...recent.map((w) => ({
        date: localDate(w.completedAt!),
        exercises: w.exercises.map((e) => ({
          exerciseId: e.exerciseId, name: e.exercise.nameRu,
          sets: e.sets.map((s) => ({ weight: Number(s.actualWeightKg ?? 0), reps: s.actualReps ?? 0, done: s.completed })),
        })),
      })),
      ...older.map((w) => ({ date: localDate(w.completedAt!), exercises: [] })),
    ];
    // цель недели — из программы (дней в неделю), без программы — 3 тренировки
    const meta = program?.meta as { daysPerWeek?: number } | null | undefined;
    const plan = program?.plan as { days: unknown[] }[] | undefined;
    const goal = meta?.daysPerWeek ?? plan?.[0]?.days.length ?? 3;
    // недели на паузе (болел, отпуск) серию не рвут
    return ok(computeMomentum(list, localDate(now), goal, undefined, pausesOf(client.pauses)));
  });

  // «Расчётный максимум на раз» — плитки «Прогресса»: старт → сейчас по упражнениям (lifts.ts)
  app.get('/clients/:id/lifts', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    const { id } = req.params as { id: string };
    // полгода — видно путь от начала цикла, а старые пробы не тянут «старт» в прошлое
    const [client, ws] = await Promise.all([
      prisma.client.findFirst({ where: { id, tenantId: c.tenantId }, select: { id: true, homeGymId: true } }),
      prisma.workout.findMany({
        where: { tenantId: c.tenantId, clientId: id, status: 'completed', completedAt: { gte: new Date(Date.now() - 183 * 86_400_000) } },
        orderBy: { completedAt: 'desc' },
        take: 200,
        select: {
          completedAt: true, gymId: true,
          exercises: { select: { exerciseId: true, exercise: { select: { nameRu: true, nameEn: true, equipment: true } }, sets: { where: WORKING_SET, select: { actualWeightKg: true, actualReps: true, completed: true } } } },
        },
      }),
    ]);
    if (!client) return fail('CLIENT_NOT_FOUND', 'not found');
    return ok(liftTrends(ws.map((w) => ({
      date: localDate(w.completedAt!),
      // тренажёры другого зала — не в силовые: там свои стеки
      exercises: w.exercises.filter((e) => countsForProgress(e.exercise, w.gymId, client.homeGymId)).map((e) => ({
        exerciseId: e.exerciseId, name: e.exercise.nameRu,
        sets: e.sets.map((s) => ({ weight: Number(s.actualWeightKg ?? 0), reps: s.actualReps ?? 0, done: s.completed })),
      })),
    }))));
  });

  app.get('/clients/:id/gamification', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    const { id } = req.params as { id: string };
    // четыре независимых запроса — разом, а не по очереди: база далеко, каждый ~150 мс
    const weekStart = startOfWeek(new Date());
    const [client, workouts, weekSets, clients] = await Promise.all([
      prisma.client.findFirst({ where: { id, tenantId: c.tenantId }, select: { id: true, pauses: true } }),
      prisma.workout.findMany({
        where: { tenantId: c.tenantId, clientId: id, status: 'completed' },
        include: { exercises: { include: { sets: true } } },
        orderBy: { completedAt: 'asc' },
      }),
      // мини-лига: тоннаж клиентов тренера за текущую неделю
      prisma.workoutSet.findMany({
        where: {
          tenantId: c.tenantId, completed: true, ...WORKING_SET,
          workoutExercise: { workout: { status: 'completed', completedAt: { gte: weekStart } } },
        },
        select: { actualWeightKg: true, actualReps: true, workoutExercise: { select: { workout: { select: { clientId: true } } } } },
      }),
      prisma.client.findMany({ where: { tenantId: c.tenantId, status: 'active' }, select: { id: true, fullName: true, leagueVisible: true } }),
    ]);
    if (!client) return fail('CLIENT_NOT_FOUND', 'not found');
    // серия активных дней (как в Duolingo): привычки и самочувствие тоже держат серию
    const daily = await clientDailyStreak(c.tenantId, id, client.pauses);
    const doneSets = workouts.flatMap((w) => w.exercises.flatMap((e) => e.sets.filter(isWorkingDone)));
    const tonnage = doneSets.reduce((t, s) => t + Number(s.actualWeightKg ?? 0) * (s.actualReps ?? 0), 0);
    const streak = streakWeeks(workouts.map((w) => w.completedAt!).filter(Boolean), new Date());

    // личные рекорды: упражнения, где лучший e1RM вырос относительно первого подхода
    const byEx = new Map<string, { first: number; best: number }>();
    for (const w of workouts) {
      for (const we of w.exercises) {
        for (const st of we.sets) {
          if (!isWorkingDone(st)) continue;
          const v = e1rm(Number(st.actualWeightKg ?? 0), st.actualReps ?? 0);
          if (v <= 0) continue;
          const cur = byEx.get(we.exerciseId);
          if (!cur) byEx.set(we.exerciseId, { first: v, best: v });
          else cur.best = Math.max(cur.best, v);
        }
      }
    }
    const prs = [...byEx.values()].filter((x) => x.best > x.first + 0.1).length;

    const xp = xpTotal({ workouts: workouts.length, sets: doneSets.length, tonnage, prs, streakWeeks: streak });
    const level = levelFromXp(xp);

    const tonByClient = new Map<string, number>();
    for (const st of weekSets) {
      const cid = st.workoutExercise.workout.clientId;
      const kg = Number(st.actualWeightKg ?? 0) * (st.actualReps ?? 0);
      if (kg > 0) tonByClient.set(cid, (tonByClient.get(cid) ?? 0) + kg);
    }
    // клиенту — без чужих id и без имён тех, кто не разрешил: место и тоннаж видны, а имя —
    // только у того, кто сам включил «Показывать меня в лиге» (leagueVisible, решение владельца
    // 05.10.2026); тренер видит имена, как раньше
    const forClient = c.role === 'client';
    const league = clients
      .map((cl) => ({
        clientId: cl.id,
        name: forClient && cl.id !== id && !cl.leagueVisible ? null : shortName(cl.fullName),
        tonnage: Math.round(tonByClient.get(cl.id) ?? 0),
        isMe: cl.id === id,
      }))
      .sort((a, b) => b.tonnage - a.tonnage)
      .map((row, i) => ({ ...row, clientId: forClient && !row.isMe ? `place-${i + 1}` : row.clientId, place: i + 1 }));

    return ok({
      xp: level.xp,
      level: level.level,
      title: level.title,
      xpInLevel: level.xpInLevel,
      xpForLevel: level.xpForLevel,
      xpToNext: level.xpToNext,
      streakWeeks: streak,
      daily,
      workouts: workouts.length,
      tonnage: Math.round(tonnage),
      prs,
      league: league.slice(0, 10),
      myPlace: league.find((r) => r.isMe)?.place ?? null,
      // включил ли сам клиент «Показывать меня в лиге»
      meVisible: clients.find((cl) => cl.id === id)?.leagueVisible ?? false,
    });
  });

  app.get('/clients/:id/achievements', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    const { id } = req.params as { id: string };
    const workouts = await prisma.workout.findMany({
      where: { tenantId: c.tenantId, clientId: id, status: 'completed' },
      include: { exercises: { include: { sets: true } } },
      orderBy: { completedAt: 'asc' },
    });
    const doneSets = workouts.flatMap((w) => w.exercises.flatMap((e) => e.sets.filter(isWorkingDone)));
    const tonnage = doneSets.reduce((t, s) => t + Number(s.actualWeightKg ?? 0) * (s.actualReps ?? 0), 0);
    const streak = weekStreak(workouts.map((w) => w.completedAt!).filter(Boolean));
    // рост e1RM: у какого-нибудь упражнения последний лучший сет сильнее первого
    const byEx = new Map<string, { first: number; last: number }>();
    for (const w of workouts) {
      for (const we of w.exercises) {
        for (const s of we.sets) {
          if (!isWorkingDone(s)) continue;
          const v = e1rm(Number(s.actualWeightKg ?? 0), s.actualReps ?? 0);
          if (v <= 0) continue;
          const cur = byEx.get(we.exerciseId);
          if (!cur) byEx.set(we.exerciseId, { first: v, last: v });
          else cur.last = Math.max(cur.last, v);
        }
      }
    }
    const grewCount = [...byEx.values()].filter((x) => x.last > x.first + 0.1).length;
    const grew = grewCount > 0;
    // время и день — по Москве (UTC+3), как и «до 8 утра»
    const msk = (d: Date) => new Date(d.getTime() + 3 * 3_600_000);
    const early = workouts.some((w) => w.startedAt && msk(w.startedAt).getUTCHours() < 8);
    const late = workouts.some((w) => w.startedAt && msk(w.startedAt).getUTCHours() >= 21);
    const weekend = workouts.some((w) => w.completedAt && [0, 6].includes(msk(w.completedAt).getUTCDay()));
    const perWeek = new Map<number, number>();
    for (const w of workouts) if (w.completedAt) perWeek.set(weekKey(w.completedAt), (perWeek.get(weekKey(w.completedAt)) ?? 0) + 1);
    const maxWeek = Math.max(0, ...perWeek.values());
    // вернулся после перерыва: между соседними тренировками две недели и больше
    const times = workouts.map((w) => w.completedAt?.getTime()).filter((t): t is number => t != null);
    const comeback = times.some((t, i) => i > 0 && t - times[i - 1]! >= 14 * 86_400_000);
    const n = workouts.length;

    return ok(buildAchievements({ n, tonnage, streak, grew, early, sets: doneSets.length, grewCount, late, weekend, maxWeek, comeback }));
  });

  /* ------------------------------ итоги недели (тренеру) ------------------------------ */
  app.get('/analytics/weekly', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    // сводка по всем клиентам тренера: имена, рекорды, недовосстановление — не для клиента
    if (c.role === 'client') return fail('FORBIDDEN', 'только для тренера');
    const now = Date.now();
    const week = 7 * 86400000;
    const from = new Date(now - week);
    const prevFrom = new Date(now - 2 * week);

    const [cur, prev] = await Promise.all([
      prisma.workout.findMany({
        where: { tenantId: c.tenantId, status: 'completed', completedAt: { gte: from } },
        include: { client: true, exercises: { include: { exercise: true, sets: true } } },
      }),
      prisma.workout.findMany({
        where: { tenantId: c.tenantId, status: 'completed', completedAt: { gte: prevFrom, lt: from } },
        include: { exercises: { include: { sets: true } } },
      }),
    ]);

    const tonnageOf = (ws: { exercises: { sets: { completed: boolean; setType: string; actualWeightKg: unknown; actualReps: number | null }[] }[] }[]) =>
      ws.reduce((t, w) => t + w.exercises.reduce((tt, e) =>
        tt + e.sets.filter(isWorkingDone).reduce((ttt, s) => ttt + Number(s.actualWeightKg ?? 0) * (s.actualReps ?? 0), 0), 0), 0);

    const insights: { emoji: string; icon: string; text: string; clientId?: string | null }[] = [];
    // рекорды недели: лучший done-сет тренировки против истории ДО неё
    let prCount = 0;
    let topPr: { name: string; ex: string; e1: number; clientId: string } | null = null;
    for (const w of cur) {
      for (const we of w.exercises) {
        const best = we.sets.filter((s) => s.completed)
          .map((s) => e1rm(Number(s.actualWeightKg ?? 0), s.actualReps ?? 0))
          .reduce((m, v) => Math.max(m, v), 0);
        if (best <= 0) continue;
        const before = await prevBest(c.tenantId, w.clientId, we.exerciseId, w.completedAt ?? new Date(), { gymId: gymOf(w.gymId, w.client.homeGymId), dependent: isGymDependent(we.exercise), homeGymId: w.client.homeGymId });
        if (!before || best > before.e1rm + 0.1) {
          prCount += 1;
          if (!topPr || best > topPr.e1) topPr = { name: w.client.fullName, ex: we.exercise.nameRu, e1: Math.round(best), clientId: w.clientId };
        }
      }
    }
    if (topPr) insights.push({ emoji: '🏆', icon: 'trophy', text: `Рекорд недели: ${topPr.name} — ${topPr.ex}, ≈ ${topPr.e1} кг на раз`, clientId: topPr.clientId });
    if (prCount > 1) insights.push({ emoji: '📈', icon: 'chart', text: `Всего личных рекордов за неделю: ${prCount}` });

    // застой: клиент с ≥3 тренировками за 3 недели и без единого PR за неделю
    const activeByClient = new Map<string, number>();
    for (const w of cur) activeByClient.set(w.clientId, (activeByClient.get(w.clientId) ?? 0) + 1);
    const prClientIds = new Set(topPr ? [topPr.clientId] : []);
    for (const w of cur) {
      // клиент с 2+ тренировками на неделе, но без рекордов
      const cnt = activeByClient.get(w.clientId) ?? 0;
      if (cnt >= 2 && !prClientIds.has(w.clientId) && prCount >= 0) {
        insights.push({ emoji: '🔁', icon: 'refresh', text: `${w.client.fullName}: ${pluralRu(cnt, 'тренировка', 'тренировки', 'тренировок')} без рекордов — возможно, пора сменить схему`, clientId: w.clientId });
        prClientIds.add(w.clientId); // не дублируем
      }
    }

    const tonnageKg = Math.round(tonnageOf(cur));
    const tonnagePrevKg = Math.round(tonnageOf(prev));
    if (tonnagePrevKg > 0) {
      const d = Math.round(((tonnageKg - tonnagePrevKg) / tonnagePrevKg) * 100);
      if (Math.abs(d) >= 15) insights.push({ emoji: d > 0 ? '💪' : '📉', icon: d > 0 ? 'up' : 'down', text: `Суммарный тоннаж ${d > 0 ? 'вырос' : 'упал'} на ${Math.abs(d)}% к прошлой неделе` });
    }

    // недовосстановление: мышца всё ещё утомлена спустя время после сессии (не пост-сессионная усталость)
    const underRecovered = (await underRecoveredClients(c.tenantId))[0];
    if (underRecovered) {
      insights.push({ emoji: '🥵', icon: 'flame', text: `${underRecovered.clientName}: мышцы не успевают восстанавливаться (${underRecovered.readiness}/100) — стоит добавить отдых`, clientId: underRecovered.clientId });
    }

    return ok({
      periodLabel: 'последние 7 дней',
      workouts: cur.length, workoutsPrev: prev.length,
      tonnageKg, tonnagePrevKg, prCount,
      insights: insights.slice(0, 5),
    });
  });

  /* ------------------------------ coach analytics ------------------------------ */
  app.get('/analytics/coach', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    // выручка, пакеты и «пропадающие» клиенты тренера — не для клиента
    if (c.role === 'client') return fail('FORBIDDEN', 'только для тренера');
    const now = new Date();
    const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    const prevStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));

    const [pkgsThisMonth, activePkgs, sessionsThis, sessionsPrev, clients, overtrainingRisk, programs, programDays] = await Promise.all([
      prisma.clientPackage.findMany({ where: { tenantId: c.tenantId, purchasedAt: { gte: monthStart } } }),
      prisma.clientPackage.findMany({ where: { tenantId: c.tenantId, status: 'active' }, include: { client: true } }),
      prisma.workout.count({ where: { tenantId: c.tenantId, status: 'completed', completedAt: { gte: monthStart } } }),
      prisma.workout.count({ where: { tenantId: c.tenantId, status: 'completed', completedAt: { gte: prevStart, lt: monthStart } } }),
      prisma.client.findMany({
        where: { tenantId: c.tenantId, status: 'active' },
        // за два месяца сразу — из этого же набора считаем и «давно не виделись»,
        // и посещаемость по месяцам, второй запрос не нужен
        include: { workouts: { where: { status: 'completed', completedAt: { gte: prevStart } }, orderBy: { completedAt: 'desc' }, select: { completedAt: true } } },
      }),
      // недовосстановление: текущая (спроецированная) готовность самой нагруженной мышцы < 40 —
      // в той же пачке, а не следом: база далеко, каждый обмен ~150 мс
      underRecoveredClients(c.tenantId),
      // «программа кончается» (как Due Soon у TrueCoach): программы и сделанные дни программ
      prisma.clientProgram.findMany({
        where: { tenantId: c.tenantId },
        select: { clientId: true, createdAt: true, plan: true },
      }),
      prisma.workout.findMany({
        where: { tenantId: c.tenantId, status: { in: ['completed', 'in_progress'] }, programWeek: { not: null }, startedAt: { gte: new Date(now.getTime() - 180 * 86_400_000) } },
        select: { clientId: true, startedAt: true, programWeek: true, programDay: true },
        orderBy: { startedAt: 'desc' },
      }),
    ]);

    // сколько тренировок программы осталось — после последнего сделанного дня (как расписание)
    const endingPrograms = programs.flatMap((p) => {
      // только действующие клиенты — имена из того же набора, что «давно не был»
      const name = clients.find((cl) => cl.id === p.clientId)?.fullName;
      if (!name) return [];
      const weeks = Array.isArray(p.plan) ? (p.plan as Array<{ week: number; days: unknown[] }>) : [];
      const flat = weeks.flatMap((w) => (Array.isArray(w.days) ? w.days.map((_, i) => ({ week: w.week, day: i + 1 })) : []));
      if (!flat.length) return [];
      const last = programDays.find((w) => w.clientId === p.clientId && w.startedAt && w.startedAt >= p.createdAt);
      if (!last) return [];
      const idx = flat.findIndex((x) => x.week === last.programWeek && x.day === last.programDay);
      if (idx < 0) return [];
      const left = flat.length - idx - 1;
      return left <= 3 ? [{ clientId: p.clientId, clientName: name, left }] : [];
    }).sort((a, b) => a.left - b.left);

    // пакет занятий — осталось ≤2; абонемент на срок — до конца ≤5 дней (или уже кончился)
    const expiring = activePkgs
      .filter((p) => (p.endsAt ? periodDaysLeft(p.endsAt, now) <= 5 : p.totalSessions - p.usedSessions <= 2))
      .map((p) => ({
        clientId: p.clientId, clientName: p.client.fullName,
        left: p.totalSessions - p.usedSessions, total: p.totalSessions,
        daysLeft: p.endsAt ? periodDaysLeft(p.endsAt, now) : null,
      }));

    const todayAt = localDate(now);
    const atRisk = clients.flatMap((cl) => {
      // на паузе (болеет, отпуск) — не «риск ухода»: тренер и так знает
      if (activePause(pausesOf(cl.pauses), todayAt)) return [];
      const last = cl.workouts[0]?.completedAt ?? cl.createdAt;
      const days = Math.floor((now.getTime() - last.getTime()) / 86400000);
      return days >= 14 ? [{ clientId: cl.id, clientName: cl.fullName, daysSinceVisit: days }] : [];
    }).sort((a, b) => b.daysSinceVisit - a.daysSinceVisit);


    // посещаемость: тренировок в этом/прошлом месяце по каждому активному клиенту.
    // «Пропуск» тут — не отменённая запись (такого статуса нет, см. HANDOFF), а
    // явный провал темпа: было занятие в прошлом месяце, а в этом — заметно меньше.
    // В первые 2 недели месяца сравнение нечестное (просто мало дней прошло) —
    // список тогда пустой, а не ложная тревога всем сразу первого числа.
    const dayOfMonth = now.getUTCDate();
    const attendance = dayOfMonth < 14 ? [] : clients
      // на паузе (болеет, отпуск) — меньше занятий и должно быть, как и в «риске ухода»
      .filter((cl) => !activePause(pausesOf(cl.pauses), todayAt))
      .map((cl) => {
        const thisMonth = cl.workouts.filter((w) => w.completedAt && w.completedAt >= monthStart).length;
        const prevMonth = cl.workouts.filter((w) => w.completedAt && w.completedAt < monthStart).length;
        return { clientId: cl.id, clientName: cl.fullName, sessionsThisMonth: thisMonth, sessionsPrevMonth: prevMonth };
      })
      // тише, чем в прошлом месяце, минимум на 2 занятия — то и держим «панелью», остальное шум
      .filter((a) => a.sessionsPrevMonth - a.sessionsThisMonth >= 2)
      .sort((a, b) => (b.sessionsPrevMonth - b.sessionsThisMonth) - (a.sessionsPrevMonth - a.sessionsThisMonth));

    return ok({
      periodLabel: now.toISOString().slice(0, 7),
      revenueRub: pkgsThisMonth.reduce((t, p) => t + p.priceRub, 0),
      activePackages: activePkgs.length,
      sessionsThisMonth: sessionsThis,
      sessionsPrevMonth: sessionsPrev,
      expiringPackages: expiring,
      atRiskClients: atRisk,
      overtrainingRisk,
      attendanceDrops: attendance,
      endingPrograms,
    });
  });

  // Нудж клиенту в Telegram («давно не виделись» / кастомный текст)
  app.post('/clients/:id/nudge', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    const { id } = req.params as { id: string };
    const body = parse(z.object({ text: z.string().max(500).optional() }), req.body);
    if (!body) return BAD();
    const client = await prisma.client.findFirst({ where: { id, tenantId: c.tenantId } });
    if (!client) return fail('CLIENT_NOT_FOUND', 'not found');
    const tgId = await clientTelegramId(id, c.tenantId);
    if (!tgId) return fail('NO_TELEGRAM', 'Клиент не подключил Telegram');
    const text = body.text ?? `${client.fullName.split(' ')[0]}, давно не виделись в зале! Запишемся на тренировку? 💪`;
    const result = await tgCall('sendMessage', { chat_id: tgId, text });
    return ok({ sent: !('skipped' in (result as object)) });
  });

  /**
   * Лента тренера: что клиенты сделали за неделю — прежде всего те, кто занимается сам
   * (онлайн, гибрид): тренер не стоял рядом и узнавал о тренировке, только открыв карточку.
   * Одним запросом (relationJoins): тренировка, имя, подходы.
   */
  app.get('/coach/feed', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    if (c.role === 'client') return fail('FORBIDDEN', 'только для тренера');
    const since = new Date(Date.now() - 7 * 86_400_000);
    const list = await prisma.workout.findMany({
      where: { tenantId: c.tenantId, status: 'completed', completedAt: { gte: since } },
      orderBy: { completedAt: 'desc' },
      take: 30,
      select: {
        id: true, clientId: true, title: true, mode: true, startedAt: true, completedAt: true, coachReaction: true, coachComment: true, notes: true, timeBox: true,
        client: { select: { fullName: true, avatarFileId: true } },
        exercises: { select: { notes: true, sets: { select: { completed: true, actualWeightKg: true, actualReps: true, notes: true, setType: true } } } },
      },
    });
    // какая это по счёту тренировка клиента — круглую (10, 25, 50, 100…) тренер поздравляет
    // одним касанием (15.10.2026: внимание тренера на вехе держит клиента)
    const all = await prisma.workout.findMany({
      where: { tenantId: c.tenantId, status: 'completed', clientId: { in: [...new Set(list.map((w) => w.clientId))] } },
      select: { id: true, clientId: true, completedAt: true },
      orderBy: { completedAt: 'asc' },
    });
    const ordinal = new Map<string, number>();
    const perClient = new Map<string, number>();
    for (const w of all) { const n = (perClient.get(w.clientId) ?? 0) + 1; perClient.set(w.clientId, n); ordinal.set(w.id, n); }
    return ok(list.map((w) => {
      const sets = w.exercises.flatMap((e) => e.sets).filter((x) => x.setType !== 'warmup');
      const done = sets.filter((x) => x.completed);
      const tonnageKg = Math.round(done.reduce((t, x) => t + Number(x.actualWeightKg ?? 0) * (x.actualReps ?? 0), 0));
      const n = ordinal.get(w.id) ?? null;
      const minutes = w.startedAt && w.completedAt ? Math.max(1, Math.round((w.completedAt.getTime() - w.startedAt.getTime()) / 60_000)) : null;
      // «Мало времени»: снятых подходов в базе нет — «из скольких» считаем от полного плана
      const cutSets = (storedTimeBox(w.timeBox)?.cut ?? []).reduce((a, r) => a + Math.max(0, r.sets), 0);
      return {
        id: w.id, clientId: w.clientId, clientName: w.client.fullName, avatarFileId: w.client.avatarFileId ?? null,
        title: w.title ?? 'Тренировка', mode: w.mode, completedAt: w.completedAt!.toISOString(),
        minutes: minutes != null && minutes <= 300 ? minutes : null, doneSets: done.length, totalSets: sets.length + cutSets, ...(cutSets > 0 ? { timeBoxed: true } : {}), tonnageKg,
        reaction: w.coachReaction ?? null,
        comment: w.coachComment ?? null,
        // что написал клиент: к тренировке — текстом, к упражнениям и подходам — сколько
        clientNote: w.notes ?? null,
        clientNotes: w.exercises.reduce((k, e) => k + (e.notes ? 1 : 0) + e.sets.filter((x) => x.notes).length, 0),
        milestone: n != null && isWorkoutMilestone(n) ? n : null,
      };
    }));
  });

  /** Круглая тренировка: 10, 25, 50, 75, 100 и дальше каждые 50. */
  function isWorkoutMilestone(n: number): boolean {
    return n === 10 || n === 25 || n === 50 || n === 75 || (n >= 100 && n % 50 === 0);
  }

  /** «👏» тренера на сделанную тренировку: сохраняем и шлём клиенту в бота (один раз). */
  app.post('/workouts/:id/react', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    if (c.role === 'client') return fail('FORBIDDEN', 'только для тренера');
    const { id } = req.params as { id: string };
    const body = parse(z.object({ reaction: z.enum(['👏', '🔥', '💪']) }), req.body);
    if (!body) return BAD();
    const w = await prisma.workout.findFirst({
      where: { id, tenantId: c.tenantId, status: 'completed' },
      select: { id: true, clientId: true, title: true, coachReaction: true },
    });
    if (!w) return fail('WORKOUT_NOT_FOUND', 'not found');
    // повторное нажатие не шлёт второе сообщение — только меняет значок
    const first = !w.coachReaction;
    await prisma.workout.update({ where: { id }, data: { coachReaction: body.reaction, coachReactedAt: new Date() } });
    let sent = false;
    if (first) {
      const tgId = await clientTelegramId(w.clientId, c.tenantId);
      if (tgId) {
        // без рода и имени тренера: «оценил/оценила» зависело бы от пола; круглая — с числом
        const n = await prisma.workout.count({ where: { tenantId: c.tenantId, clientId: w.clientId, status: 'completed', completedAt: { lte: (await prisma.workout.findUnique({ where: { id }, select: { completedAt: true } }))?.completedAt ?? new Date() } } });
        const text = isWorkoutMilestone(n)
          ? `${body.reaction} Тренер поздравляет: это ${n}-я тренировка! ${n} тренировок за плечами — так и строится результат.`
          : `${body.reaction} От тренера — за тренировку «${w.title ?? 'Тренировка'}». Так держать!`;
        const r = await tgCall('sendMessage', { chat_id: tgId, text });
        sent = !('skipped' in (r as object));
      }
    }
    return ok({ reaction: body.reaction, sent });
  });

  /**
   * Пара слов тренера о тренировке («💬» из ленты). Как комментарии к тренировке в
   * PT Distinction и TrueCoach: «👏» — это быстро, а «хороший темп, в четверг прибавим»
   * раньше приходилось писать отдельно в Telegram, выйдя из приложения.
   * Это то же «Сообщение клиенту», что и из заметок: клиент видит его на главной
   * («От тренера») и в «Я», получает в бота; тренер — в заметках клиента. На самой
   * тренировке храним последний — лента показывает, что уже сказано.
   */
  app.post('/workouts/:id/comment', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    if (c.role === 'client') return fail('FORBIDDEN', 'только для тренера');
    const { id } = req.params as { id: string };
    const body = parse(z.object({ text: z.string().trim().min(1).max(500) }), req.body);
    if (!body) return BAD();
    const w = await prisma.workout.findFirst({
      where: { id, tenantId: c.tenantId, status: 'completed' },
      select: { id: true, clientId: true, title: true },
    });
    if (!w) return fail('WORKOUT_NOT_FOUND', 'not found');
    const title = w.title ?? 'Тренировка';
    // одной пачкой: база далеко, по очереди это четыре обмена по ~150 мс
    const [coach, , , tgId] = await Promise.all([
      prisma.user.findUnique({ where: { id: c.userId }, select: { displayName: true } }),
      prisma.workout.update({ where: { id }, data: { coachComment: body.text, coachCommentedAt: new Date() } }),
      prisma.clientNote.create({ data: { tenantId: c.tenantId, clientId: w.clientId, text: `О тренировке «${title}»: ${body.text}`, toClient: true } }),
      clientTelegramId(w.clientId, c.tenantId),
    ]);
    let sent = false;
    if (tgId) {
      try {
        const res = await tgCall('sendMessage', {
          chat_id: tgId,
          text: `💬 ${coach?.displayName ?? 'Тренер'} — о тренировке «${title}»:\n\n${body.text}`,
          reply_markup: openAppKeyboard('Открыть приложение', '/me'),
        }) as { ok?: boolean; skipped?: boolean };
        sent = res.ok === true && !res.skipped;
      } catch {
        // сеть до Telegram упала — сообщение уже сохранено и видно клиенту в приложении
      }
    }
    return ok({ comment: body.text, sent });
  });

  // Таймер отдыха закончился, пока мини-апп свёрнут (Ф4.4.8) — push Telegram
  // Mini App не даёт, поэтому напоминание идёт сообщением от бота в свой чат.
  app.post('/me/rest-notify', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    const user = await prisma.user.findUnique({ where: { id: c.userId } });
    if (!user?.telegramUserId) return fail('NO_TELEGRAM', 'нужен вход через Telegram');
    const result = await tgCall('sendMessage', { chat_id: user.telegramUserId, text: '⏱ Отдых закончен — продолжай тренировку 💪' });
    return ok({ sent: !('skipped' in (result as object)) });
  });
}

/** Дополняем план именами/медиа из кураторского каталога (там же живут BASE_WEIGHTS). */
function enrichWeeks(weeks: import('@fit/domain').ProgramPlanWeek[]): ProgramWeek[] {
  const byId = new Map(EXERCISES.map((e) => [e.id, e]));
  return weeks.map((w) => ({
    week: w.week,
    label: w.label,
    days: w.days.map((d) => ({
      title: d.title,
      focus: d.focus,
      exercises: d.exercises.map((ex) => ({
        exerciseId: ex.exerciseId,
        name: byId.get(ex.exerciseId)?.nameRu ?? ex.exerciseId,
        mediaId: byId.get(ex.exerciseId)?.mediaId ?? null,
        scheme: ex.scheme,
        sets: ex.sets,
        reps: ex.reps,
        weightKg: ex.weightKg,
        restSeconds: ex.restSeconds,
      })),
    })),
  }));
}

export function programDto(p: { id: string; clientId: string; templateKey: string; title: string; plan: unknown; meta?: unknown; schedule?: unknown; createdAt: Date }) {
  const level = (p.meta as { level?: string } | null | undefined)?.level ?? null;
  return {
    id: p.id, clientId: p.clientId, templateKey: p.templateKey, title: p.title,
    // дата по часам тренера (Москва), а не UTC: от неё считается текущая неделя программы
    createdAt: localDate(p.createdAt), weeks: withTimedSeconds(p.plan as ProgramWeek[], level),
    meta: (p.meta as ProgramMeta | null | undefined) ?? null,
    schedule: (p.schedule as ProgramSchedule | null | undefined) ?? null,
    // доли подхода по мышцам у каждого упражнения программы: «Объём по мышцам» считается
    // на экране из текущих дней (и из правки до сохранения), а не берётся из расчёта ИИ
    // при составлении — раньше после замены упражнений он оставался прежним (владелец 05.10)
    muscles: programShares(p.plan as ProgramWeek[]),
  };
}

function programShares(weeks: ProgramWeek[]): Record<string, Record<string, number>> | undefined {
  const map = exerciseSharesCache;
  if (!map || !Array.isArray(weeks)) return undefined;
  const out: Record<string, Record<string, number>> = {};
  for (const w of weeks) for (const d of w.days) for (const e of d.exercises) {
    const sh = map.get(e.exerciseId);
    if (sh && !(e.exerciseId in out)) out[e.exerciseId] = sh;
  }
  return out;
}

/**
 * Планка «3 × 15» — это не повторы, а секунды, и 15 секунд мало. Старые программы и
 * шаблоны писали упражнениям на время повторы: при чтении ставим секунды по уровню
 * (30/45/60), диапазон повторов у них не нужен.
 */
/**
 * Медиа каталога по id упражнения — для картинок в программах. Без строки медиа
 * mediaIdFor берёт анимацию по сопоставлению free-exercise-db, а у упражнений из
 * ExerciseDB своя, точная (по ссылке в строке медиа) — они бывают разными. Кэш на
 * 10 минут; пока он грузится, в программе остаётся сохранённая анимация.
 */
let exerciseMediaCache: { at: number; map: Map<string, MediaRow | null> } | null = null;
/** доли подхода по мышцам (основная 1, помогающая 0,5) — тем же запросом, что и медиа */
let exerciseSharesCache: Map<string, Record<string, number>> | null = null;
let exerciseMediaLoading: Promise<void> | null = null;
export function warmExerciseMedia(): Promise<void> {
  if (exerciseMediaCache && Date.now() - exerciseMediaCache.at < 10 * 60_000) return Promise.resolve();
  exerciseMediaLoading ??= prisma.exercise
    .findMany({
      select: {
        id: true, nameEn: true, nameRu: true, movementType: true,
        media: { take: 1, select: { externalUrl: true, storageProvider: true, storageKey: true } },
        muscles: { select: { involvement: true, muscleGroup: { select: { slug: true } } } },
      },
    })
    .then((rows) => {
      exerciseMediaCache = { at: Date.now(), map: new Map(rows.map((r) => [r.id, r.media[0] ?? null])) };
      exerciseSharesCache = new Map(rows.map((r) => [r.id, muscleShares(refineMuscles({
        primary: r.muscles.filter((m) => m.involvement === 'primary').map((m) => m.muscleGroup.slug),
        secondary: r.muscles.filter((m) => m.involvement === 'secondary').map((m) => m.muscleGroup.slug),
      }, { name: `${r.nameEn} ${r.nameRu}`, movementType: r.movementType }))]));
    })
    .catch(() => undefined)
    .finally(() => { exerciseMediaLoading = null; });
  return exerciseMediaLoading;
}

export function withTimedSeconds(weeks: ProgramWeek[], level: string | null): ProgramWeek[] {
  if (!Array.isArray(weeks)) return weeks;
  void warmExerciseMedia();
  const media = exerciseMediaCache?.map;
  return weeks.map((w) => ({
    ...w,
    days: w.days.map((d) => ({
      ...d,
      exercises: d.exercises.map((ex) => {
        // картинка — по сегодняшнему каталогу: программа хранит ту, что была при её
        // создании, и у программ до анимаций вместо упражнений стояли значки-заглушки
        const row = media?.get(ex.exerciseId);
        const fresh = row !== undefined
          ? mediaIdFor(ex.exerciseId, row)
          : ex.mediaId?.startsWith('g:') ? ex.mediaId : mediaIdFor(ex.exerciseId, null);
        const withMedia = { ...ex, mediaId: fresh ?? ex.mediaId ?? null };
        return isTimedExercise(ex.name)
          ? { ...withMedia, reps: timedSeconds(ex.reps, level), repsMin: undefined, repsMax: undefined, weightKg: ex.weightKg || null }
          : withMedia;
      }),
    })),
  }));
}

function packageDto(p: {
  id: string; clientId: string; totalSessions: number; usedSessions: number;
  priceRub: number; status: string; autoDeduct: boolean; purchasedAt: Date; note: string | null;
  periodMonths?: number | null; periodDays?: number | null; endsAt?: Date | null;
}) {
  return {
    id: p.id, clientId: p.clientId, totalSessions: p.totalSessions, usedSessions: p.usedSessions,
    priceRub: p.priceRub, status: p.status, autoDeduct: p.autoDeduct,
    purchasedAt: p.purchasedAt.toISOString().slice(0, 10),
    note: p.note,
    periodMonths: p.periodMonths ?? null, periodDays: p.periodDays ?? null,
    endsAt: p.endsAt ? localDate(p.endsAt) : null,
  };
}

/**
 * Сравнивает уровень силы «до» и «после» тренировки по каждому базовому движению
 * (Ф.9). «До» — resolveStrength без этой тренировки в истории, «после» — с ней.
 * Тот же фильтр, что в nextLevelLine (recaps.ts): derived/estimate не считаем —
 * иначе можно «повысить уровень» просто потому, что подтянулась оценка по формуле,
 * а не потому, что клиент реально поднял больше.
 */
function detectLevelUps(
  before: ResolvedStrength | null,
  after: ResolvedStrength | null,
): { lift: Lift; from: StrengthLevel; to: StrengthLevel }[] {
  if (!before || !after) return [];
  const ups: { lift: Lift; from: StrengthLevel; to: StrengthLevel }[] = [];
  for (const l of LIFTS) {
    const bAfter = after.baselines[l];
    if (bAfter.source === 'derived' || bAfter.source === 'estimate') continue;
    const bBefore = before.baselines[l];
    const lvlBefore = strengthLevel(l, bBefore.kg, before.persona.bodyWeightKg, before.persona.sex);
    const lvlAfter = strengthLevel(l, bAfter.kg, after.persona.bodyWeightKg, after.persona.sex);
    if (lvlBefore && lvlAfter && lvlAfter.index > lvlBefore.index) {
      ups.push({ lift: l, from: lvlBefore, to: lvlAfter });
    }
  }
  return ups;
}

/* ---------------------- post-workout: report + package burn ---------------------- */
/**
 * Called from the /workouts/:id/complete route AFTER readiness recompute.
 * Burns one session from the active package, builds the report and (best-effort)
 * sends it to the client's Telegram. Never throws — a report must not fail the workout.
 */
/** Готовность мышц после завершённой тренировки: считаем по сделанным подходам (06_AI_SYSTEM_SPEC). */
export async function saveReadinessAfterWorkout(tenantId: string, clientId: string, exercises: Array<{
  exercise: { muscles: Array<{ contribution: unknown; muscleGroup: { slug: string } }> };
  sets: Array<{ completed: boolean; rpe: unknown; actualReps: number | null; plannedReps: number | null }>;
}>) {
  const fatigueSets = exercises.flatMap((we) =>
    we.sets.filter((s) => s.completed).map((s) => ({
      contributions: Object.fromEntries(we.exercise.muscles.map((m) => [m.muscleGroup.slug, Number(m.contribution)])),
      rpe: s.rpe ? Number(s.rpe) : null, daysSince: 0,
      reps: s.actualReps ?? s.plannedReps ?? null,
    })),
  );
  const readiness = computeReadiness(fatigueSets);
  const groups = await prisma.muscleGroup.findMany();
  // одним запросом: по записи на мышцу — это 20 обращений к базе за океан
  const rows = Object.entries(readiness).flatMap(([slug, score]) => {
    const g = groups.find((x) => x.slug === slug);
    return g ? [{ tenantId, clientId, muscleGroupId: g.id, score, status: fatigueStatusBand(score) }] : [];
  });
  if (rows.length) await prisma.readinessScore.createMany({ data: rows });
}

/**
 * Какие упражнения истории дали рекорд — то же правило, что в отчёте: сравнение с предыдущими
 * подходами, у тренажёра только в том же зале, скачок больше 30 % рекордом не считается.
 * Одним запросом на весь список: история стоит на вкладке «План», база далеко.
 */
async function historyRecords(
  tenantId: string,
  clientId: string,
  list: ReadonlyArray<{
    completedAt: Date | null;
    gymId: string | null;
    exercises: ReadonlyArray<{
      id: string;
      exerciseId: string;
      exercise: { nameEn: string | null; equipment: readonly string[] };
      sets: ReadonlyArray<{ completed: boolean; setType: string; actualWeightKg: unknown; actualReps: number | null }>;
    }>;
  }>,
): Promise<Map<string, boolean>> {
  const result = new Map<string, boolean>();
  const oldest = list[list.length - 1]?.completedAt;
  if (!oldest) return result;
  // как в prevBest: смотрим на 30 последних подходов упражнения
  const WINDOW = 30;
  const [client, earlier] = await Promise.all([
    prisma.client.findFirst({ where: { id: clientId, tenantId }, select: { homeGymId: true } }),
    prisma.workoutSet.findMany({
      where: {
        tenantId, completed: true, ...WORKING_SET,
        workoutExercise: {
          exerciseId: { in: [...new Set(list.flatMap((w) => w.exercises.map((e) => e.exerciseId)))] },
          workout: { clientId, status: 'completed', completedAt: { lt: oldest } },
        },
      },
      select: {
        actualWeightKg: true, actualReps: true,
        workoutExercise: { select: { exerciseId: true, exercise: { select: { nameEn: true, equipment: true } }, workout: { select: { gymId: true } } } },
      },
      orderBy: { createdAt: 'desc' },
      take: 20000,
    }),
  ]);
  const home = client?.homeGymId ?? null;
  const keyOf = (exerciseId: string, ex: { nameEn: string | null; equipment: readonly string[] }, gymId: string | null) =>
    (isGymDependent(ex) ? `${exerciseId}:${gymOf(gymId, home) ?? ''}` : exerciseId);
  const seen = new Map<string, number[]>();
  const push = (key: string, v: number) => {
    const row = seen.get(key) ?? [];
    row.push(v);
    if (row.length > WINDOW) row.shift();
    seen.set(key, row);
  };
  for (const s of [...earlier].reverse()) {
    const v = e1rm(Number(s.actualWeightKg ?? 0), s.actualReps ?? 0);
    const we = s.workoutExercise;
    if (v > 0) push(keyOf(we.exerciseId, we.exercise, we.workout.gymId), v);
  }
  for (const w of [...list].reverse()) {
    for (const e of w.exercises) {
      const key = keyOf(e.exerciseId, e.exercise, w.gymId);
      const now = e.sets.filter(isWorkingDone).map((s) => e1rm(Number(s.actualWeightKg ?? 0), s.actualReps ?? 0)).filter((v) => v > 0);
      const before = seen.get(key);
      if (before?.length && now.length) {
        const prev = Math.max(...before);
        const best = Math.max(...now);
        if (best > prev && comparable(best, prev)) result.set(e.id, true);
      }
      for (const v of now) push(key, v);
    }
  }
  return result;
}

/**
 * Списать занятие: прибавка считается в базе, поэтому две тренировки разом не теряют ни одну.
 * Последнее занятие закрывает пакет. Пустой ответ — занятий уже нет, списывать нечего.
 * Откуда списали, пишем на тренировку одной транзакцией: по этой записи занятие вернётся при удалении.
 */
async function burnPackageSession(pkg: { id: string; totalSessions: number }, workoutId: string) {
  return prisma.$transaction(async (tx) => {
    const burned = await tx.clientPackage.updateMany({
      where: { id: pkg.id, status: 'active', usedSessions: { lt: pkg.totalSessions } },
      data: { usedSessions: { increment: 1 } },
    });
    if (burned.count === 0) return null;
    await tx.clientPackage.updateMany({ where: { id: pkg.id, usedSessions: { gte: pkg.totalSessions } }, data: { status: 'exhausted' } });
    await tx.workout.update({ where: { id: workoutId }, data: { packageId: pkg.id } });
    return tx.clientPackage.findUnique({ where: { id: pkg.id } });
  });
}

/** Посещение абонемента на срок: занятия не списываются, запись на тренировке — та же, что у пакета. */
async function countPeriodVisit(tenantId: string, clientId: string, workoutId: string) {
  // продажа архивирует прошлый, поэтому действующий абонемент один; новейший — на случай старых данных
  const period = await prisma.clientPackage.findFirst({
    where: { tenantId, clientId, status: 'active', endsAt: { not: null } },
    orderBy: { purchasedAt: 'desc' }, select: { id: true },
  });
  if (!period) return;
  await prisma.$transaction(async (tx) => {
    await tx.clientPackage.update({ where: { id: period.id }, data: { usedSessions: { increment: 1 } } });
    await tx.workout.update({ where: { id: workoutId }, data: { packageId: period.id } });
  });
}

/** Что сняло «Мало времени» (lib/timeBox.ts на телефоне): снятых подходов в базе уже нет. */
export interface CompletedTimeBox {
  minutes: number;
  cut: Array<{ exerciseId: string; sets: number }>;
}

/** Сводка «Мало времени», сохранённая фоновой отправкой (Workout.timeBox); кривая — как нет. */
function storedTimeBox(raw: unknown): CompletedTimeBox | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as { minutes?: unknown; cut?: unknown };
  if (typeof r.minutes !== 'number' || !Array.isArray(r.cut)) return null;
  const cut = r.cut.filter((x): x is { exerciseId: string; sets: number } =>
    !!x && typeof (x as { exerciseId?: unknown }).exerciseId === 'string' && typeof (x as { sets?: unknown }).sets === 'number');
  return { minutes: r.minutes, cut };
}

export async function onWorkoutCompleted(tenantId: string, workoutId: string, opts: { timeBox?: CompletedTimeBox } = {}): Promise<WorkoutReport | null> {
  try {
    const w = await loadWorkout(workoutId, tenantId);
    if (!w) return null;
    const client = await prisma.client.findFirst({
      where: { id: w.clientId, tenantId },
      include: { user: true, coach: { include: { user: true } } },
    });
    if (!client) return null;

    // 1) burn a package session — только если тренер этого хочет.
    // Пакет не всегда означает «тренировка в приложении»: часть занятий ведут
    // офлайн и отмечают руками, а бывают пакеты консультаций. Раньше списание
    // было безусловным, и такие пакеты худели сами по себе.
    // «Добить» недоделанное — продолжение той же тренировки, второй раз занятие не списываем.
    // Ни одного сделанного подхода — это не занятие: не списываем и отчёт клиенту не шлём
    // (раньше случайное «Завершить» при 0 из 6 сжигало оплаченное занятие; приложение теперь
    // такое не пускает, а это — страховка для старых версий и других путей)
    const nothingDone = !w.exercises.some((e) => e.sets.some(isWorkingDone));
    // автосохранение через сутки (unfinished-workouts.ts) занятие не списывает: человек ничего не подтверждал
    const session = sessionOnComplete({ carryover: w.source === 'carryover', workDone: !nothingDone, autoSaved: w.autoSaved });
    const toBurn = session !== 'burn' ? null : await prisma.clientPackage.findFirst({
      where: { tenantId, clientId: w.clientId, status: 'active', autoDeduct: true },
    });
    const pkg = toBurn ? await burnPackageSession(toBurn, w.id) : null;
    // абонемент на срок (autoDeduct выключен) — посещения считаем, ничего не списываем
    if (!pkg && session !== 'none') await countPeriodVisit(tenantId, w.clientId, w.id);
    // было ли занятие, знает только тренер: говорим ему, а отметить он может сам. Абонемент на срок
    // сюда не идёт: посещение уже посчитано. Сбой отправки сохранение не ломает
    if (session === 'ask_coach') {
      const coachTg = client.coach?.user?.telegramUserId;
      const pack = coachTg && coachTg !== client.user?.telegramUserId && client.status !== 'archived' ? await prisma.clientPackage.findFirst({
        where: { tenantId, clientId: w.clientId, status: 'active', autoDeduct: true, endsAt: null }, select: { id: true },
      }) : null;
      if (pack) {
        await tgCall('sendMessage', {
          chat_id: coachTg,
          text: `${client.fullName} — тренировка «${w.title ?? 'Без названия'}» сохранена автоматически: сам клиент её не завершил. Занятие не списано — если оно было, нажмите «Отметить занятие» в пакете.`,
          reply_markup: openAppKeyboard('Открыть профиль клиента', `/clients/${w.clientId}`),
        }).catch(() => undefined);
      }
    }

    // 2) build the report
    // разминка — не работа: ни в счёт подходов, ни в тоннаж, ни в рекорды (разбор 03.11.2026)
    const doneSets = w.exercises.flatMap((e) => e.sets).filter(isWorkingDone);
    const totalSets = w.exercises.reduce((t, e) => t + e.sets.filter((s) => s.setType !== 'warmup').length, 0);
    // сжатая тренировка: сделанное считаем от того, на что решился, а «по плану было» — честно.
    // Сводку шлёт телефон при завершении; без него (автосохранение, «Сохранить» в боте, завершили
    // на другом устройстве) — та, что пришла фоновой отправкой
    const box = opts.timeBox ?? storedTimeBox(w.timeBox);
    const cutBy = new Map<string, number>();
    for (const r of box?.cut ?? []) if (r.sets > 0) cutBy.set(r.exerciseId, (cutBy.get(r.exerciseId) ?? 0) + r.sets);
    const cutSets = [...cutBy.values()].reduce((a, n) => a + n, 0);
    const timeBox = box && cutSets > 0 ? { minutes: box.minutes, plannedSets: totalSets + cutSets } : null;
    const tonnage = doneSets.reduce((t, s) => t + Number(s.actualWeightKg ?? 0) * (s.actualReps ?? 0), 0);
    const durationMin = w.startedAt && w.completedAt
      ? Math.max(1, Math.round((w.completedAt.getTime() - w.startedAt.getTime()) / 60000)) : null;
    const calories = durationMin != null && client.currentWeightKg
      ? caloriesBurned({ bodyKg: Number(client.currentWeightKg), elapsedSec: durationMin * 60, doneSets: doneSets.length })
      : null;

    const prCandidates = w.exercises.map((ex) => ({
      ex,
      bestNow: ex.sets.filter(isWorkingDone)
        .map((s) => e1rm(Number(s.actualWeightKg ?? 0), s.actualReps ?? 0))
        .reduce((m, v) => Math.max(m, v), 0),
    })).filter((c) => c.bestNow > 0);
    const gymIdForPr = gymOf(w.gymId, client.homeGymId);
    const prevList = await Promise.all(
      prCandidates.map(({ ex }) =>
        prevBest(tenantId, w.clientId, ex.exerciseId, w.completedAt ?? new Date(), {
          gymId: gymIdForPr,
          dependent: isGymDependent(ex.exercise),
          homeGymId: client.homeGymId,
        }),
      ),
    );
    const prs: WorkoutReport['prs'] = [];
    for (let i = 0; i < prCandidates.length; i++) {
      const { ex, bestNow } = prCandidates[i]!;
      const prev = prevList[i];
      // рекорд — только когда есть с чем сравнить: в первый раз «выше, чем когда-либо раньше»
      // было неправдой, а тренеру на каждую первую тренировку клиента летело «рекорд».
      // Скачок больше 30 % — несопоставимые цифры (пара гантелей против одной, опечатка), не рекорд
      if (prev && bestNow > prev.e1rm && comparable(bestNow, prev.e1rm)) {
        prs.push({ exercise: ex.exercise.nameRu, e1rm: Math.round(bestNow), prevE1rm: prev ? Math.round(prev.e1rm) : null });
      }
    }

    // даты для серии, тренировки месяца, группы мышц и программа — одной пачкой
    const [completed, recentDone, allGroups, programRow] = await Promise.all([
      prisma.workout.findMany({
        where: { tenantId, clientId: w.clientId, status: 'completed', completedAt: { not: null } },
        select: { completedAt: true }, orderBy: { completedAt: 'desc' }, take: 100,
      }),
      prisma.workout.findMany({
        where: { tenantId, clientId: w.clientId, status: 'completed', id: { not: w.id }, completedAt: { gte: new Date(Date.now() - 31 * 86_400_000) } },
        select: { startedAt: true, completedAt: true, exercises: { select: { sets: { where: { completed: true, ...WORKING_SET }, select: { actualWeightKg: true, actualReps: true } } } } },
      }),
      prisma.muscleGroup.findMany(),
      w.programWeek == null ? Promise.resolve(null) : prisma.clientProgram.findFirst({ where: { tenantId, clientId: w.clientId }, select: { plan: true } }),
    ]);
    // серия — той же логикой, что на главной: местные даты, недели на паузе не рвут
    const todayLocal = localDate(new Date());
    const dates = completed.map((x) => localDate(x.completedAt!));
    const streak = computeMomentum(dates.map((date) => ({ date, exercises: [] })), todayLocal, 3, undefined, pausesOf(client.pauses)).streakWeeks;
    // первая тренировка недели — момент отметить серию (как в Hevy: номер серии — на первой за неделю)
    const monday = addDays(todayLocal, -((dateWeekday(todayLocal) + 6) % 7));
    const firstOfWeek = dates.filter((d) => d >= monday).length === 1;
    // 1–2 факта из настоящих цифр: «самый большой тоннаж за месяц», «с возвращением»
    const facts = workoutFacts(
      { tonnageKg: Math.round(tonnage), minutes: durationMin, sets: doneSets.length },
      recentDone.map((r) => {
        const sets = r.exercises.flatMap((e) => e.sets);
        const min = r.startedAt && r.completedAt ? Math.round((r.completedAt.getTime() - r.startedAt.getTime()) / 60_000) : null;
        return {
          daysAgo: Math.floor((Date.now() - r.completedAt!.getTime()) / 86_400_000),
          tonnageKg: Math.round(sets.reduce((t, st) => t + Number(st.actualWeightKg ?? 0) * (st.actualReps ?? 0), 0)),
          minutes: min != null && min > 0 && min <= 300 ? min : null,
          sets: sets.length,
        };
      }),
      completed.length - 1,
    );


    const age = client.birthDate ? Math.floor((Date.now() - client.birthDate.getTime()) / (365.25 * 24 * 3600 * 1000)) : null;
    const recovery = recoveryForecast(w.exercises, age, client.experienceLevel);
    // карта тела в отчёте: готовность мышц сразу после этой тренировки
    const postSets = w.exercises.flatMap((we) =>
      we.sets.filter(isWorkingDone).map((st) => ({
        contributions: Object.fromEntries(
          we.exercise.muscles.map((m) => [m.muscleGroup.slug, Number(m.contribution)]),
        ),
        rpe: st.rpe != null ? Number(st.rpe) : null,
        setType: st.setType,
        daysSince: 0,
        reps: st.actualReps ?? st.plannedReps ?? null,
      })),
    );
    /**
     * Карта показывает НАГРУЗКУ этой тренировки, а не остаточную готовность:
     * после двух лёгких подходов готовность почти не падает, и карта осталась бы
     * зелёной, хотя мышцы работали. Считаем долю работы на мышцу и нормируем на
     * самую нагруженную — она станет красной, нетронутые останутся серыми.
     */
    const loadByMuscle = new Map<string, number>();
    for (const st of postSets) {
      const effort = rpeFactor(st.rpe) * volumeFactor(st.reps);
      for (const [slug, contribution] of Object.entries(st.contributions)) {
        loadByMuscle.set(slug, (loadByMuscle.get(slug) ?? 0) + contribution * effort);
      }
    }
    const maxLoad = Math.max(0, ...loadByMuscle.values());
    const muscles = allGroups.map((g) => {
      const load = loadByMuscle.get(g.slug) ?? 0;
      // нетронутая мышца — null (серый силуэт), нагруженная — тем «краснее», чем больше доля
      const score = load <= 0 || maxLoad <= 0 ? null : Math.round(100 - (load / maxLoad) * 100);
      return { muscle: g.slug as MuscleSlug, score, status: readinessStatus(score) };
    });

    // «живая программа»: клиент стал сильнее — веса следующих недель подтягиваются
    // (динамический импорт: programs.ts сам импортирует этот модуль — иначе цикл)
    const programsModule = await import('./programs.js');
    const adapted = await programsModule.adaptAndNotify(tenantId, w.clientId).catch(() => []);

    // уровень силы «до» этой тренировки (без неё в истории) и «после» (Ф.9) —
    // чтобы честно поздравить только с реальным ростом, а не с шумом в оценке
    const [strengthBefore, strengthAfter] = await Promise.all([
      programsModule.resolveStrength(tenantId, client, undefined, undefined, w.id).catch(() => null),
      programsModule.resolveStrength(tenantId, client).catch(() => null),
    ]);
    const levelUps = detectLevelUps(strengthBefore, strengthAfter);

    const lines = [
      `💪 Тренировка «${w.title ?? 'Без названия'}» завершена`,
      `Подходы: ${doneSets.length}/${totalSets}${timeBox ? ` · сжата под ${timeBox.minutes} мин, по плану было ${timeBox.plannedSets}` : ''} · Тоннаж: ${Math.round(tonnage)} кг${durationMin ? ` · ${durationMin} мин` : ''}${calories ? ` · ~${calories} ккал` : ''}`,
      ...prs.map((p) => `🏆 Рекорд: ${p.exercise} — ≈ ${p.e1rm} кг на раз${p.prevE1rm ? ` (было ${p.prevE1rm})` : ''}`),
      ...levelUps.map((u) => `🎉 Новый уровень силы: «${LIFT_RU[u.lift]}» теперь ${u.to.label}`),
      streak > 1 ? `🔥 Серия: ${streak} нед. подряд` : '',
      ...facts.map((f) => `✨ ${f}`),
      recovery,
      pkg ? `Пакет: осталось ${Math.max(0, pkg.totalSessions - pkg.usedSessions)} из ${pkg.totalSessions} занятий` : '',
      // снизить цифру мог только тренер (травма, перерыв) — «вы сильнее» тогда было бы враньём
      !adapted.length ? ''
        : adapted.every((a) => a.toKg > a.fromKg) ? '📈 Вы сильнее, чем в начале программы, — веса со следующей недели подросли.'
        : '📋 Веса программы со следующей недели пересчитаны под новые цифры.',
    ].filter(Boolean);
    const text = lines.join('\n');

    // 3–6) Отправку в Telegram и реферальную награду не держим на пути ответа:
    // api.telegram.org может отвечать 1–3 с, и кнопка «Завершить» не должна ждать сеть.
    const tgId = client.user?.telegramUserId;
    const sent = Boolean(tgId && !nothingDone && process.env.TELEGRAM_BOT_TOKEN);
    const coachTg = client.coach?.user?.telegramUserId;
    const comments = [
      w.notes ? `«${w.notes}»` : null,
      ...w.exercises.flatMap((e) => [
        e.notes ? `${e.exercise.nameRu}: «${e.notes}»` : null,
        ...e.sets.filter((s) => s.notes).map((s) => `${e.exercise.nameRu}, подход ${s.setIndex}: «${s.notes}»`),
      ]),
    ].filter((x): x is string => !!x);

    void (async () => {
      try {
        if (tgId && !nothingDone) {
          await tgCall('sendMessage', { chat_id: tgId, text }).catch(() => undefined);
        }
        // тренеру — отдельно и только когда реально есть повод (рекорд/уровень)
        if ((prs.length > 0 || levelUps.length > 0) && coachTg && coachTg !== tgId) {
          const highlights = [
            ...prs.map((p) => `🏆 ${p.exercise} — ≈ ${p.e1rm} кг на раз`),
            ...levelUps.map((u) => `🎉 ${LIFT_RU[u.lift]}: ${u.from.label} → ${u.to.label}`),
          ];
          await tgCall('sendMessage', {
            chat_id: coachTg,
            text: `${client.fullName} — рекорд на тренировке «${w.title ?? 'Без названия'}»:\n${highlights.join('\n')}`,
            reply_markup: openAppKeyboard('Открыть профиль клиента', `/clients/${w.clientId}`),
          }).catch(() => undefined);
        }
        // комментарии клиента к тренировке — тренеру сразу
        if (comments.length && coachTg && coachTg !== tgId) {
          await tgCall('sendMessage', {
            chat_id: coachTg,
            text: `💬 ${client.fullName} — комментарии к тренировке «${w.title ?? 'Тренировка'}»:\n${comments.slice(0, 8).join('\n')}${comments.length > 8 ? `\n… и ещё ${comments.length - 8}` : ''}`.slice(0, 3500),
            reply_markup: openAppKeyboard('Открыть профиль клиента', `/clients/${w.clientId}`),
          }).catch(() => undefined);
        }
        // «Позови друга»: первая тренировка приглашённого — месяц Setly Pro обоим
        if (!nothingDone && client.userId) await rewardFriendOnWorkout(client.userId).catch(() => undefined);
      } catch (err) {
        console.error('[report] background telegram notify failed:', err instanceof Error ? err.message : err);
      }
    })();

    // на разгрузке вес снижен специально: совета на следующий раз из него не делаем
    const programWeeks = programRow?.plan ?? null;
    const deload = Array.isArray(programWeeks) && isDeloadWeek(programWeeks as unknown as Array<{ week: number; phase?: string | null }>, w.programWeek);
    // отпечаток и «на следующий раз»: только из записанных подходов, поэтому у той же тренировки всегда то же
    const { print, nextLoads } = workoutReportExtras(w.exercises.map((we) => ({
      name: we.exercise.nameRu,
      record: prs.some((p) => p.exercise === we.exercise.nameRu),
      timed: isTimedExercise(we.exercise.nameRu, we.exercise.nameEn),
      equipment: we.exercise.equipment,
      targetReps: we.plannedRepsMax,
      targetRepsMin: we.plannedRepsMin,
      targetRpe: we.plannedRpe != null ? Number(we.plannedRpe) : null,
      // подходы, снятые «Мало времени»: план был больше, прибавки за урезанный нет
      cutSets: cutBy.get(we.exerciseId) ?? 0,
      sets: we.sets.map((s) => ({
        weight: Number(s.actualWeightKg ?? 0), reps: s.actualReps ?? 0, rpe: s.rpe != null ? Number(s.rpe) : null,
        done: s.completed, warmup: s.setType === 'warmup', plannedReps: s.plannedReps,
      })),
    })), { deload });

    return {
      muscles,
      facts,
      print,
      nextLoads,
      workoutId: w.id, clientName: client.fullName, title: w.title ?? 'Тренировка',
      doneSets: doneSets.length, totalSets, timeBox, tonnageKg: Math.round(tonnage),
      calories, durationMinutes: durationMin, prs, streakWeeks: streak, firstOfWeek,
      recovery: recovery || null, sentToTelegram: sent, text,
    };
  } catch (e) {
    console.error('[report] onWorkoutCompleted failed:', e instanceof Error ? e.message : e);
    return null;
  }
}
