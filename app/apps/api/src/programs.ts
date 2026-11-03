import type { FastifyInstance } from 'fastify';
import { prisma } from '@fit/db';
import {
  LIFTS, LIFT_RU, BASELINE_SOURCE_RU, completeBaselines, mergeBaselines, baselinesFromText, loadModelFor, expandProgram,
  buildMicrocycle, workingWeight, e1rmFromSet, usableForBaseline, periodize, E1RM_MIN, E1RM_MAX,
  balanceWeeklyVolume, emphasisMuscles, workoutPrescription, isCompoundMovement, splitFor, splitFrequency, deloadEvery, SPLIT_RU,
  splitForWeekdays, hasBackToBack, cyclePlan, tempoLoadFactor, MESO_EMPHASIS_RU,
  programBias, describeDays, biasLayoutHint, TEMPLATE_EXERCISE_IDS, strengthIndex, strengthIndexTrend,
  refineMuscles, muscleShares, programVolumeRows, swapLoad, buildBookWeeks, bookLoadText,
  type SwapHistorySet, type SwapSource,
  type Baselines, type PartialBaselines, type Lift, type LoadModel, type TrainingLevel, type StrengthPersona,
  type RestPref, type EffortPref, type TempoPref, type CycleModel,
} from '@fit/domain';
import {
  ProgramRequestSchema, ProgramDraftSchema, BaselineInputSchema, ProgramQuestionnaireSchema, ProgramScheduleInputSchema,
  type BaselineInput, type ProgramRequest, type ProgramDraft, type ProgramWeek, type StrengthInfo,
  type GeneratedWorkout, type GeneratedPlan, type ProgramDay, type ProgramExercise,
  isTimedExercise, timedSeconds,
} from '@fit/shared';
import { adaptProgram as adaptPlan, applyAdapt, type AdaptSession } from '@fit/domain';
import { BASE_WEIGHTS, EXERCISES, isCoreExercise, isCommonExercise, popularRank, bookProgram, BOOK_NAME } from '@fit/shared/data';
import { z } from 'zod';
import { ok, fail, ctx, canAccessClient, ownClientId, type Ctx } from './http.js';
import { mediaIdFor, programDto, PROGRAM_BODY_LIMIT, GIFS_ON } from './features.js';
import { checkAndCountUsage, refundUsage } from './entitlements.js';
import { track } from './analytics.js';
import { tgCall, openAppKeyboard } from './telegram-bot.js';
import { localDate } from './time.js';
import { countsForProgress } from './gyms.js';
import { scheduleProgram, unscheduleProgram, carryScheduleToNewProgram, scheduledProgramWeek, firstSlotDate } from './program-schedule.js';
import { generateMicrocycleAI, programAdaptAI, type AiCallMeta, type GenerateContext, type MicrocycleCandidate } from './ai.js';
import { guardedParts, riskyForParts, softenForGuard, normMuscle, pickIsolationFor, exercisesForMinutes, GUARD_PART_RU } from '@fit/domain';

/**
 * ИИ-генератор v2: программа на любой срок от силовых клиента.
 *
 * Как устроено:
 *   1. Силовые (1ПМ по пяти базовым движениям) собираются из истории тренировок,
 *      сохранённых тренером цифр, текста пожеланий («жмёт 200») и ввода в мастере;
 *      недостающие выводятся из известных, а без цифр — оцениваются по анкете.
 *   2. Модель составляет один недельный шаблон: упражнения, их роли и подходы.
 *      Без ключа или при плохом ответе — детерминированный шаблон по сплиту.
 *   3. Код выравнивает недельный объём по мышцам, разворачивает шаблон на N недель
 *      и сам назначает повторы, усилие, отдых и килограммы — по данным, а не по
 *      «цели масса / сила» (см. packages/domain/src/prescription.ts).
 * Результат — черновик: тренер смотрит и сохраняет его клиенту отдельным запросом.
 */

const parse = <S extends z.ZodTypeAny>(schema: S, body: unknown): z.infer<S> | null => {
  const r = schema.safeParse(body ?? {});
  return r.success ? r.data : null;
};
const BAD = () => fail('BAD_REQUEST', 'Некорректные данные запроса');
const isCoach = (c: Ctx) => c.role === 'owner' || c.role === 'coach';

/**
 * Клиент тренера может составить программу себе сам (владелец 19.10.2026: «тренер увидит,
 * исправит, если что»): только на своей карточке и только пока программы нет или она его
 * собственная (meta.by === 'client'). Программу, которую назначил тренер, клиент не перепишет.
 */
async function canEditProgram(c: Ctx, clientId: string): Promise<boolean> {
  if (isCoach(c)) return true;
  if (c.role !== 'client' || (await ownClientId(c)) !== clientId) return false;
  const p = await prisma.clientProgram.findFirst({ where: { tenantId: c.tenantId, clientId }, select: { meta: true } });
  return !p || (p.meta as { by?: string } | null)?.by === 'client';
}

/** Дома нет штанги и тренажёров — тот же список, что в features.ts/server.ts. */
const HOME_EQUIPMENT = [
  'bodyweight', 'body weight', 'dumbbells', 'dumbbell', 'band', 'resistance band', 'resistance_band',
  'kettlebell', 'medicine ball', 'medicine_ball', 'stability ball', 'roller', 'wheel roller', 'pull_up_bar',
  // скамья: без неё дома пропадали жим гантелей лёжа, разводка, тяга гантели
  'bench',
];

/** Чипы оборудования мастера → equipment в базе. Скамья и своё тело есть всегда. */
const EQUIPMENT_CHIPS: Record<string, string[]> = {
  'Штанга': ['barbell'],
  'Гантели': ['dumbbells', 'dumbbell'],
  'Тренажёры': ['machine', 'cable', 'smith_machine'],
  'Турник': ['pull_up_bar'],
  'Эспандер': ['resistance_band', 'band'],
  'Гиря': ['kettlebell'],
  'Своё тело': ['bodyweight'],
};
const ALWAYS_AVAILABLE = ['bench', 'bodyweight', 'body weight'];
const NOT_FOR_PROGRAMS = new Set(['stretch', 'smr', 'cardio', 'plyo', 'olympic', 'strongman']);

type Level = TrainingLevel;
export const levelOf = (l: string | null | undefined): Level => (l === 'beginner' || l === 'advanced' ? l : 'intermediate');

/* ------------------------------- силовые клиента ------------------------------- */

type ClientRow = NonNullable<Awaited<ReturnType<typeof prisma.client.findFirst>>>;

async function personaOf(tenantId: string, client: ClientRow): Promise<StrengthPersona> {
  const lastWeighIn = await prisma.bodyMeasurement.findFirst({
    where: { tenantId, clientId: client.id, weightKg: { not: null } },
    orderBy: { measuredAt: 'desc' }, select: { weightKg: true },
  });
  return {
    bodyWeightKg: Number(lastWeighIn?.weightKg ?? client.currentWeightKg ?? 0) || null,
    sex: client.sex,
    level: client.experienceLevel,
  };
}

/**
 * Лучший расчётный 1ПМ по базовым движениям за последние 4 месяца. Считаем только
 * по близким вариантам со штангой (usableForBaseline) и подходам до 12 повторов:
 * жим гантелей 30×15 или 200×10 на носках — плохая основа для жима и приседа.
 * Дата лучшего подхода нужна, чтобы понять, свежее ли он цифры тренера.
 */
type HistoryBaselines = PartialBaselines & { dates?: Partial<Record<Lift, number>> };
async function historyBaselines(tenantId: string, clientId: string, excludeWorkoutId?: string, until?: Date): Promise<HistoryBaselines> {
  // until — лучшее «на ту дату» (индекс силы месяц назад); по умолчанию — на сейчас
  const end = until ?? new Date();
  const since = new Date(end.getTime() - 120 * 86_400_000);
  const sets = await prisma.workoutSet.findMany({
    where: {
      tenantId, completed: true,
      workoutExercise: {
        workout: {
          clientId, status: 'completed', completedAt: { gte: since, ...(until ? { lt: until } : {}) },
          ...(excludeWorkoutId ? { id: { not: excludeWorkoutId } } : {}),
        },
      },
    },
    select: {
      actualWeightKg: true, actualReps: true, plannedWeightKg: true, plannedReps: true,
      workoutExercise: { select: { exercise: { select: { nameEn: true, equipment: true } }, workout: { select: { completedAt: true, gymId: true } } } },
    },
    orderBy: { createdAt: 'desc' },
    take: 4000,
  });
  // Смит в другом зале — не в силовые: у тренажёров свои веса (залы, 06.10.2026)
  const owner = await prisma.client.findFirst({ where: { id: clientId, tenantId }, select: { homeGymId: true } });
  const models = new Map<string, LoadModel | null>();
  const best: HistoryBaselines = {};
  const dates: Partial<Record<Lift, number>> = {};
  for (const s of sets) {
    const ex = s.workoutExercise.exercise;
    if (!countsForProgress(ex, s.workoutExercise.workout.gymId, owner?.homeGymId)) continue;
    const key = `${ex.nameEn}|${ex.equipment.join(',')}`;
    if (!models.has(key)) {
      const model = loadModelFor(ex);
      models.set(key, usableForBaseline(ex, model) ? model : null);
    }
    const m = models.get(key);
    if (!m) continue;
    const w = Number(s.actualWeightKg ?? s.plannedWeightKg ?? 0);
    const r = s.actualReps ?? s.plannedReps ?? 0;
    if (w <= 0 || r < 1 || r > 12) continue;
    const kg = Math.round((e1rmFromSet(w, r) / m.ratio) * 2) / 2;
    if (kg < E1RM_MIN || kg > E1RM_MAX) continue;
    if (!best[m.lift] || kg > best[m.lift]!.kg) {
      best[m.lift] = { kg, source: 'history' };
      dates[m.lift] = s.workoutExercise.workout.completedAt?.getTime() ?? 0;
    }
  }
  best.dates = dates;
  return best;
}

/** Сохранённые тренером цифры: { bench: { kg, source, at } } — только проверенное. */
function savedBaselines(raw: unknown): PartialBaselines & { dates: Partial<Record<Lift, number>> } {
  const out: PartialBaselines & { dates: Partial<Record<Lift, number>> } = { dates: {} };
  if (!raw || typeof raw !== 'object') return out;
  for (const l of LIFTS) {
    const v = (raw as Record<string, unknown>)[l] as { kg?: unknown; source?: unknown; at?: unknown } | undefined;
    if (v && typeof v.kg === 'number' && v.kg >= E1RM_MIN && v.kg <= E1RM_MAX) {
      out[l] = { kg: v.kg, source: v.source === 'note' ? 'note' : 'coach' };
      out.dates[l] = typeof v.at === 'string' ? Date.parse(v.at) || 0 : 0;
    }
  }
  return out;
}

function inputBaselines(input: BaselineInput | undefined): PartialBaselines {
  const out: PartialBaselines = {};
  for (const l of LIFTS) {
    const v = input?.[l];
    if (typeof v === 'number') out[l] = { kg: Math.round(v * 2) / 2, source: 'coach' };
  }
  return out;
}

export interface ResolvedStrength {
  baselines: Baselines;
  history: PartialBaselines;
  persona: StrengthPersona;
}

/**
 * Итоговые силовые по старшинству: история < сохранённое < текст пожеланий < ввод
 * тренера. Исключение: если по истории клиент уже сильнее сохранённой цифры, а
 * подход сделан ПОЗЖЕ, чем цифру записали, — цифра устарела, верим истории. Если же
 * тренер сам поставил цифру ниже истории (травма, откат), это решение тренера:
 * история старше — его цифра остаётся. Новые цифры из текста и ввода сохраняются
 * на клиенте, чтобы в следующий раз мастер открылся уже с ними.
 */
export async function resolveStrength(
  tenantId: string,
  client: ClientRow,
  input?: BaselineInput,
  note?: string,
  /** исключить эту тренировку из истории — снимок «до» для сравнения уровня силы (Ф.9) */
  excludeWorkoutId?: string,
): Promise<ResolvedStrength> {
  const [history, persona] = await Promise.all([historyBaselines(tenantId, client.id, excludeWorkoutId), personaOf(tenantId, client)]);
  const saved = savedBaselines(client.strengthBaselines);
  for (const l of LIFTS) {
    const h = history[l];
    const sv = saved[l];
    if (!sv || !h || h.kg <= sv.kg) continue;
    const newer = (history.dates?.[l] ?? 0) > (saved.dates[l] ?? 0);
    if (newer) delete saved[l];
  }
  const fromNote = note ? baselinesFromText(note) : {};
  const fromInput = inputBaselines(input);
  const known = mergeBaselines(history, saved, fromNote, fromInput);

  const fresh = mergeBaselines(fromNote, fromInput);
  if (Object.keys(fresh).length) {
    const next = { ...(client.strengthBaselines && typeof client.strengthBaselines === 'object' ? client.strengthBaselines as Record<string, unknown> : {}) };
    const at = new Date().toISOString();
    for (const l of LIFTS) if (fresh[l]) next[l] = { kg: fresh[l]!.kg, source: fresh[l]!.source, at };
    await prisma.client.update({ where: { id: client.id }, data: { strengthBaselines: next as object } });
  }
  return { baselines: completeBaselines(known, persona), history, persona };
}

function strengthDto(r: ResolvedStrength): StrengthInfo {
  const history: Record<string, number> = {};
  for (const l of LIFTS) if (r.history[l]) history[l] = r.history[l]!.kg;
  return {
    baselines: r.baselines,
    history,
    bodyWeightKg: r.persona.bodyWeightKg ?? null,
    sex: r.persona.sex ?? null,
    level: r.persona.level ?? null,
  };
}

/** «Жим лёжа 200 (из описания) · Присед 260 (от других движений)» — для пояснений. */
export function baselinesSummary(b: Baselines): string {
  return LIFTS.map((l) => `${LIFT_RU[l]} ${b[l].kg} кг (${BASELINE_SOURCE_RU[b[l].source]})`).join(' · ');
}

/* ------------------------------ кандидаты упражнений ------------------------------ */

export interface ProgramCandidate extends MicrocycleCandidate {
  nameEn: string;
  mediaId: string | null;
  core: boolean;
  /** ходовое упражнение (популярное или из ядра) и его место среди популярных */
  common: boolean;
  popular: number | undefined;
  model: LoadModel | null;
}

/**
 * Пул упражнений для генерации: всё ядро каталога + до ~110 упражнений внешней
 * базы с картинкой техники, по 8 на мышцу — чтобы у модели был выбор, а промпт
 * не раздувался до всех 1400. Запреты тренера и чужое оборудование вырезаются
 * ДО промпта: модель физически не может выбрать то, чего нет в списке.
 */
/**
 * Весь каталог с мышцами и медиа — ~1650 строк, меняется только при деплое.
 * Кэш на 10 минут: генерация не должна каждый раз перечитывать базу целиком.
 */
let catalogCache: { at: number; rows: Promise<CatalogRow[]> } | null = null;
type CatalogRow = Awaited<ReturnType<typeof loadCatalogRows>>[number];
function loadCatalogRows() {
  return prisma.exercise.findMany({
    include: { muscles: { include: { muscleGroup: true } }, media: { take: 1 } },
  });
}
function catalogRows(): Promise<CatalogRow[]> {
  if (!catalogCache || Date.now() - catalogCache.at > 10 * 60_000) {
    const rows = loadCatalogRows();
    catalogCache = { at: Date.now(), rows };
    // сбой запроса не должен залипнуть в кэше на 10 минут
    rows.catch(() => { if (catalogCache?.rows === rows) catalogCache = null; });
  }
  return catalogCache.rows;
}

interface PoolOpts {
  tenantId: string;
  clientId: string;
  environment: string | null;
  equipment?: string[];
  avoidExerciseIds?: string[];
}

/** Всё, что клиенту можно поставить в силовую программу: без запретов, чужого оборудования, растяжки. */
async function candidatePool(opts: PoolOpts): Promise<{ all: ProgramCandidate[]; constraintTexts: string[] }> {
  const constraints = await prisma.clientConstraint.findMany({ where: { tenantId: opts.tenantId, clientId: opts.clientId, active: true } });
  const avoidTerms = constraints.filter((x) => x.type === 'avoid_exercise').map((x) => x.description.toLowerCase().trim()).filter(Boolean);
  const constraintTexts = constraints.map((x) => `${x.type === 'injury' ? 'травма' : x.type === 'avoid_exercise' ? 'не делать' : 'ограничение'}${x.bodyPart ? ` (${x.bodyPart})` : ''}: ${x.description}`);
  const avoidIds = new Set(opts.avoidExerciseIds ?? []);
  // беречь суставы — правилом, а не только словами для модели: человек отметил «Колени» —
  // приседаний, выпадов и разгибаний ног в наборе нет вовсе (разбор 12.10.2026)
  const guarded = guardedParts(constraints.filter((x) => x.type !== 'avoid_exercise').flatMap((x) => [x.bodyPart, x.description]));
  if (guarded.length) constraintTexts.push(`беречь ${guarded.map((g) => GUARD_PART_RU[g]).join(', ')}: упражнения, которые прямо грузят эти суставы, из набора убраны — не предлагай их и похожие`);

  const chips = (opts.equipment ?? []).filter((e) => EQUIPMENT_CHIPS[e]);
  const allowed = chips.length
    ? new Set([...chips.flatMap((e) => EQUIPMENT_CHIPS[e]!), ...ALWAYS_AVAILABLE])
    : opts.environment === 'home' ? new Set(HOME_EQUIPMENT) : null;

  const exs = await catalogRows();
  const all: ProgramCandidate[] = [];
  for (const e of exs) {
    const n = e.nameRu.toLowerCase();
    if (avoidIds.has(e.id) || avoidTerms.some((t) => n.includes(t) || t.includes(n))) continue;
    if (riskyForParts(e, guarded)) continue;
    // растяжка, МФР, кардио, плиометрика, тяжёлая атлетика и стронгмен — не для силовой программы
    if (NOT_FOR_PROGRAMS.has(e.movementType ?? '') || /stretch|растяжк/i.test(`${e.nameEn} ${e.nameRu}`) || e.equipment.includes('cardio_machine')) continue;
    if (allowed && !e.equipment.every((q) => allowed.has(q))) continue;
    const primary = e.muscles.filter((m) => m.involvement === 'primary').map((m) => m.muscleGroup.slug);
    if (!primary.length) continue;
    const secondary = e.muscles.filter((m) => m.involvement === 'secondary').map((m) => m.muscleGroup.slug);
    const model = loadModelFor(e);
    const mediaId = mediaIdFor(e.id, e.media[0]);
    // только «негатив»: в программу и в замены — упражнения с анимацией (или своим видео)
    if (GIFS_ON && !mediaId) continue;
    all.push({
      id: e.id, nameRu: e.nameRu, nameEn: e.nameEn, primaryMuscles: primary, secondaryMuscles: secondary, equipment: e.equipment,
      loadable: model != null, model, mediaId, core: isCoreExercise(e.slug),
      common: isCommonExercise(e.slug), popular: popularRank(e.slug),
    });
  }
  return { all, constraintTexts };
}

/**
 * Что человеку пока не по силам: со своим весом нельзя облегчить. Новичку — подтягивания,
 * брусья, подъём ног в висе; среднему уровню — подтягивания без поддержки, если человек
 * (по полу — в среднем) их вряд ли сделает, а тренер не отметил их в избранном. Раньше
 * девушке 60 кг программа ставила «Подтягивания 3×8–12» — невыполнимо для большинства.
 * Гравитрон и подтягивания с резинкой остаются.
 */
function beyondReach(c: { id: string; nameRu: string }, level: TrainingLevel, sex: string | null): boolean {
  const n = c.nameRu.toLowerCase();
  const assisted = /поддерж|резинк|гравитрон|с колен/.test(n);
  const pullup = c.id === 'ex_pullup' || (/подтягиван/.test(n) && !assisted);
  const dips = c.id === 'ex_dips' || (/на брусьях/.test(n) && !assisted);
  const hard = /пистолет|нордическ|выход силой|в стойке на руках|флажок/.test(n);
  if (level === 'beginner') return pullup || dips || hard || c.id === 'ex_hanging_leg_raise' || (/в висе/.test(n) && !assisted);
  if (level === 'intermediate') return hard || (pullup && sex !== 'male');
  return false;
}

export async function programCandidates(opts: PoolOpts & {
  favoriteExerciseIds?: string[];
  limit?: number;
  /** уровень и пол — чтобы не предлагать невыполнимое (см. beyondReach) */
  level?: TrainingLevel;
  sex?: string | null;
}): Promise<{ list: ProgramCandidate[]; constraintTexts: string[] }> {
  const { all: pool, constraintTexts } = await candidatePool(opts);
  const favorites = new Set(opts.favoriteExerciseIds ?? []);
  const all = opts.level ? pool.filter((c) => favorites.has(c.id) || !beyondReach(c, opts.level!, opts.sex ?? null)) : pool;
  const limit = opts.limit ?? 150;
  // шаблонные упражнения (отведение бедра, гоблет-присед…) — всегда: на них стоит сборщик без ИИ
  const core = all.filter((c) => c.core || favorites.has(c.id) || TEMPLATE_EXERCISE_IDS.has(c.id));
  const perMuscle = new Map<string, number>();
  const extra = all
    .filter((c) => !c.core && !favorites.has(c.id) && !TEMPLATE_EXERCISE_IDS.has(c.id) && c.mediaId && !c.mediaId.startsWith('~'))
    .sort((a, b) => Number(b.loadable) - Number(a.loadable) || a.nameRu.localeCompare(b.nameRu, 'ru'))
    .filter((c) => {
      const m = c.primaryMuscles[0]!;
      const n = perMuscle.get(m) ?? 0;
      if (n >= 8) return false;
      perMuscle.set(m, n + 1);
      return true;
    });
  const list = [...core, ...extra].slice(0, limit);
  // любимые — первыми: модель охотнее берёт то, что выше в списке
  list.sort((a, b) => Number(favorites.has(b.id)) - Number(favorites.has(a.id)));
  return { list, constraintTexts };
}

/* ------------------------------ сборка черновика ------------------------------ */

export async function buildProgramDraft(
  c: Ctx,
  client: ClientRow,
  reqIn: ProgramRequest,
  meta: AiCallMeta,
): Promise<ProgramDraft> {
  // анкета человека: «чего не хочу» — всегда мимо программы, «что подтянуть» — если
  // акцент не выбрали прямо в генераторе (тренер свой акцент задаёт сам)
  const anketa = (client.questionnaire && typeof client.questionnaire === 'object' ? client.questionnaire : {}) as { focus?: unknown; avoidExerciseIds?: unknown };
  const strs = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
  // дни недели из мастера: их число — тренировок в неделю, а дни подряд (пн + вт)
  // при «Авто» меняют «всё тело» на схему, где соседние дни грузят разные мышцы
  const weekdays = reqIn.weekdays?.length ? [...reqIn.weekdays].sort((a, b) => a - b).slice(0, 6) : null;
  const focus = reqIn.focus.length ? reqIn.focus : strs(anketa.focus).slice(0, 4);
  const focusMuscles = emphasisMuscles(focus);
  // уклон по акценту — при «Авто»: дни строятся вокруг акцента. Раскладки уклона сами
  // чередуют низ и верх, поэтому замена «всего тела» на жим/тягу/ноги при днях подряд
  // им не нужна — она оставила бы ягодицам один день из трёх
  const bias = reqIn.split === 'auto' ? programBias(focusMuscles) : 'balanced';
  const req: ProgramRequest = {
    ...reqIn,
    ...(weekdays ? { daysPerWeek: weekdays.length, split: bias === 'balanced' ? splitForWeekdays(weekdays, reqIn.split) : reqIn.split } : {}),
    focus,
    avoidExerciseIds: [...new Set([...reqIn.avoidExerciseIds, ...strs(anketa.avoidExerciseIds)])].slice(0, 20),
  };
  const prefs = { rest: req.rest, effort: req.effort, tempo: req.tempo, model: req.model };
  const strength = await resolveStrength(c.tenantId, client, req.baselines, req.note);
  const level = levelOf(client.experienceLevel);
  const { list: candidates, constraintTexts } = await programCandidates({
    tenantId: c.tenantId, clientId: client.id, environment: client.environment,
    equipment: req.equipment, avoidExerciseIds: req.avoidExerciseIds, favoriteExerciseIds: req.favoriteExerciseIds,
    level, sex: client.sex,
  });
  const byId = new Map(candidates.map((x) => [x.id, x]));
  const age = client.birthDate ? Math.floor((Date.now() - client.birthDate.getTime()) / (365.25 * 86_400_000)) : null;
  const clientCtx: GenerateContext = {
    goal: client.primaryGoal, environment: client.environment, constraints: constraintTexts,
    sex: client.sex, age, bodyweightKg: client.currentWeightKg ? Number(client.currentWeightKg) : null,
  };
  const musclesOf = (id: string) => {
    const x = byId.get(id);
    // «плечи» из большой базы — в нужную головку дельты, иначе махи не давали средней дельте ничего
    return x ? refineMuscles({ primary: x.primaryMuscles, secondary: x.secondaryMuscles }, { name: `${x.nameEn} ${x.nameRu}` }) : null;
  };

  const layoutHint = biasLayoutHint(req.daysPerWeek, bias, (id) => byId.get(id)?.nameRu ?? null);
  const ai = await generateMicrocycleAI(req, candidates, strength.baselines, meta, clientCtx, level, { bias, layoutHint, focusMuscles });
  // дни от модели называем по тому, что в них на самом деле (модель называла два дня
  // «Всё тело А» и писала «растяжение» там, где растяжки нет); у шаблонов названия свои
  const aiDays = ai?.days.map((d, i, all) => ({ ...d, ...describeDays(all, musclesOf)[i]! }));
  const draftMicro = aiDays ?? buildMicrocycle({
    daysPerWeek: req.daysPerWeek, minutes: req.minutesPerSession, level, split: req.split, bias,
    available: (id) => byId.has(id),
  });
  // Объём по мышцам считает код, а не модель: добираем подходы до нормы и снимаем
  // лишнее — модель хорошо выбирает упражнения, но в арифметике недельного объёма ошибается.
  // С акцентом — мышцам акцента норма выше, остальным поддержка (muscleTarget).
  const { days: balanced, notes: volumeNotes } = balanceWeeklyVolume(draftMicro, {
    level, minutes: req.minutesPerSession, emphasis: focusMuscles, musclesOf,
    // мышце не хватает подходов, а у её упражнений уже по 4 — изоляцией из того же набора
    addFor: (m, inDay) => pickIsolationFor(candidates, m, inDay),
    maxExercises: exercisesForMinutes(req.minutesPerSession),
  });
  // «Колени»: жим ногами — не тяжёлым главным на 4–6 (injury-guard.ts)
  const micro = softenForGuard(balanced, guardedParts(constraintTexts), (id) => (musclesOf(id)?.primary ?? []).map(normMuscle));

  const models = new Map<string, LoadModel | null>(candidates.map((x) => [x.id, x.model]));
  const expanded = expandProgram({ micro, weeks: req.weeks, level, baselines: strength.baselines, models, prefs, minutes: req.minutesPerSession });
  const catalog = new Map(EXERCISES.map((e) => [e.id, e]));
  const weeks: ProgramWeek[] = expanded.map((w) => ({
    week: w.week,
    label: w.label,
    phase: w.phase,
    block: w.block,
    emphasis: w.emphasis,
    days: w.days.map((d) => ({
      title: d.title,
      focus: d.focus,
      exercises: d.exercises.map((ex) => ({
        exerciseId: ex.exerciseId,
        name: byId.get(ex.exerciseId)?.nameRu ?? catalog.get(ex.exerciseId)?.nameRu ?? ex.exerciseId,
        mediaId: byId.get(ex.exerciseId)?.mediaId ?? catalog.get(ex.exerciseId)?.mediaId ?? null,
        scheme: ex.scheme,
        sets: ex.sets,
        reps: ex.reps,
        repsMin: ex.repsMin,
        repsMax: ex.repsMax,
        weightKg: ex.weightKg,
        restSeconds: ex.restSeconds,
        targetRpe: ex.targetRpe,
        role: ex.role,
        ...(ex.note ? { note: ex.note } : {}),
        ...(ex.tempo ? { tempo: ex.tempo } : {}),
      })),
    })),
  }));

  // объём по мышцам в рабочую неделю (первая «набор»; нет — первая) — тренер видит, что
  // акцент настоящий: ягодицам 16 подходов, груди — поддерживающие 6
  const volWeek = expanded.find((w) => w.phase === 'build') ?? expanded[0];
  const emphSet = new Set(focusMuscles);
  const volume = volWeek ? {
    week: volWeek.week,
    rows: programVolumeRows(volWeek.days, (id) => { const m = musclesOf(id); return m ? muscleShares(m) : null; }, { level, emphasis: emphSet }),
  } : undefined;

  // схема по факту (невозможная при таком числе дней превращается в «Авто»)
  const splitKeys = splitFor(req.daysPerWeek, level, req.split).join(',');
  const autoKeys = splitFor(req.daysPerWeek, level, 'auto').join(',');
  const split = req.split !== 'auto' && splitKeys !== autoKeys ? req.split : 'auto';
  const splitRu = split !== 'auto' ? SPLIT_RU[split].toLowerCase()
    : req.daysPerWeek <= 3 ? 'всё тело' : req.daysPerWeek === 4 ? 'верх / низ' : req.daysPerWeek === 5 ? 'верх / низ + жим / тяга / ноги' : 'жим / тяга / ноги ×2';
  const freq = splitFrequency(split, req.daysPerWeek);
  const every = deloadEvery(level);
  // «масса / сила / тонус» в названии — ровно тот миф, от которого ушли
  const aiTitle = ai?.title?.trim();
  // без названия от модели — по акценту («Ягодицы и ноги · 4 раза в неделю»), иначе по схеме
  const focusTitle = req.focus.length ? (() => { const t = req.focus.slice(0, 2).map((f) => f.toLowerCase()).reverse().join(' и '); return t[0]!.toUpperCase() + t.slice(1); })() : null;
  const title = aiTitle && !/(^|[^а-яё])(масс[аыуеой]?|сил[аыуеой]?|тонус[а-яё]*)(?![а-яё])/iu.test(aiTitle) ? aiTitle
    : focusTitle ? `${focusTitle} · ${req.daysPerWeek} ${req.daysPerWeek >= 2 && req.daysPerWeek <= 4 ? 'раза' : 'раз'} в неделю` : `${req.daysPerWeek} ${req.daysPerWeek >= 2 && req.daysPerWeek <= 4 ? 'раза' : 'раз'} в неделю · ${splitRu}`;
  const focusText = req.focus.map((f) => f.toLowerCase()).join(', ');
  const biasText = bias === 'lower'
    ? `Акцент — ${focusText}: из ${req.daysPerWeek} дн. ${req.daysPerWeek >= 3 ? `${micro.filter((d) => /ягод|квадр|задн|ноги/i.test(d.title)).length} строятся вокруг низа` : 'оба — с упором на низ'}, верх — поддерживающим объёмом.`
    : bias === 'upper' ? `Акцент — ${focusText}: основной объём — верх тела, ноги — поддерживающий.` : '';
  const explanation = [
    ai?.explanation?.trim()
      || [biasText, `${bias !== 'balanced' ? 'Мышцам акцента — повышенный объём, остальным — поддерживающий' : freq === 1 ? 'Каждая мышца — раз в неделю, но большим объёмом' : freq === 3 ? 'Каждая мышца — трижды в неделю понемногу' : 'Каждая мышца — дважды в неделю'}, всё в норме для уровня. Базовые движения идут волной: тяжёлый день на силу, объёмный — на рост; изоляция 10–15 повторов. Запас повторов уменьшается от недели к неделе${req.weeks >= every ? `, каждая ${every}-я неделя — разгрузка` : ''}.`].filter(Boolean).join(' '),
    prefsSentence(prefs, weekdays, req.weeks, level),
  ].filter(Boolean).join(' ');
  return {
    templateKey: ai ? 'ai_v3' : 'rules_v3',
    title: title.slice(0, 60),
    weeks,
    meta: {
      weeks: req.weeks,
      daysPerWeek: req.daysPerWeek,
      split,
      minutesPerSession: req.minutesPerSession,
      baselines: strength.baselines,
      explanation,
      warnings: [...(ai?.warnings ?? []), ...volumeNotes].slice(0, 6),
      source: ai ? 'ai' : 'rules',
      level,
      ...(req.focus.length ? { focus: req.focus.slice(0, 6) } : {}),
      ...(bias !== 'balanced' ? { bias } : {}),
      ...(volume ? { volume } : {}),
      prefs: { ...prefs, ...(weekdays ? { weekdays } : {}) },
    },
  };
}

/**
 * Почему программа составлена без ИИ — первой фразой в «Как составлена». Раньше на
 * «Старте» (ИИ-составлений 0) мастер из пяти шагов заканчивался ошибкой «лимит»;
 * теперь — программа по правилам: цель, акцент, объём и периодизация в них те же.
 */
export function noAiNote(limit: number): string {
  return limit === 0
    ? 'Составлено по правилам, без ИИ: на тарифе «Старт» ИИ-составление не входит. Цель, акцент, объём по мышцам и периодизация учтены.'
    : `Составлено по правилам, без ИИ: ИИ-составления на этот месяц (${limit}) закончились. Цель, акцент, объём по мышцам и периодизация учтены.`;
}

/** Что из ответов мастера поменяло программу — одной-двумя фразами для тренера. */
function prefsSentence(
  prefs: { rest: RestPref; effort: EffortPref; tempo: TempoPref; model: CycleModel },
  weekdays: number[] | null,
  weeks: number,
  level: TrainingLevel,
): string {
  const parts: string[] = [];
  const DAY = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'];
  if (weekdays && hasBackToBack(weekdays)) parts.push(`Дни ${weekdays.map((d) => DAY[d]).join(', ')} идут подряд — соседние тренировки грузят разные мышцы.`);
  if (prefs.rest === 'short') parts.push('Отдых короче обычного — тренировка быстрее.');
  if (prefs.rest === 'long') parts.push('Отдых дольше обычного — больше повторов в тяжёлых подходах.');
  if (prefs.effort === 'easy') parts.push('Подходы с запасом: на повтор дальше от отказа.');
  if (prefs.effort === 'hard') parts.push('Изоляция — до отказа, тяжёлая база по-прежнему с запасом.');
  if (prefs.tempo === 'slow_eccentric') parts.push('Темп 3-1-1-0: медленно вниз с паузой — рабочие веса ниже примерно на 5 %.');
  if (prefs.tempo === 'explosive') parts.push('Подъём взрывной (2-0-X-0), опускание под контролем.');
  if (prefs.model === 'blocks') {
    const blocks = cyclePlan(weeks, level, 'blocks');
    if (blocks.length > 1) parts.push(`Мезоциклы: ${blocks.map((b) => `${MESO_EMPHASIS_RU[b.emphasis].label.toLowerCase()} (нед. ${b.fromWeek}–${b.toWeek})`).join(' → ')}.`);
  }
  return parts.join(' ');
}

/* ------------------------- дозировка разовой тренировки ------------------------- */

/**
 * Повторы, усилие и отдых разовой тренировки после модели выставляет код — по
 * тем же правилам, что в программе (prescription.ts): многосуставные 6–10
 * (в тяжёлый день 4–6), изоляция 10–15, кор отдельно. Модель выбирает упражнения,
 * их порядок и сколько подходов (меньше — если мышца не восстановилась).
 */
export function normalizeWorkoutDose(
  result: GeneratedWorkout | GeneratedPlan,
  info: ReadonlyMap<string, { primaryMuscles: string[]; secondaryMuscles: string[]; model: LoadModel | null }>,
  intensity: 'light' | 'medium' | 'heavy',
  level: TrainingLevel,
): void {
  const days = 'days' in result ? result.days : [{ exercises: result.exercises }];
  for (const d of days) {
    let heavySlots = 0;
    for (const ex of d.exercises) {
      const i = info.get(ex.exerciseId);
      if (!i) continue;
      const core = i.primaryMuscles.every((m) => m === 'abs' || m === 'obliques');
      // многосуставность — по работающим мышцам: у выпадов с гантелями «доля от 1ПМ»
      // маленькая, но это всё равно тяжёлое многосуставное движение
      const compound = !core && ((i.model != null && isCompound(i.model)) || isCompoundMovement(i));
      // тяжёлые 4–6 — только главным движениям (присед, жимы, становая), и не больше двух за день
      const big = i.model != null && i.model.ratio >= 0.9 && i.model.lift !== 'row';
      const heavySlot = compound && big && heavySlots < 2;
      if (heavySlot && intensity === 'heavy') heavySlots += 1;
      const dose = workoutPrescription({ compound, core, intensity, level, heavySlot });
      // сколько подходов — решение модели (она видит усталость), но в разумных пределах
      const count = ex.sets.length >= 2 && ex.sets.length <= dose.sets + 1 ? ex.sets.length : dose.sets;
      const proto = ex.sets[0] ?? { recommendedWeightKg: null };
      ex.sets = Array.from({ length: count }, (_, k) => ({
        ...(ex.sets[k] ?? proto),
        targetRepsMin: dose.repsMin, targetRepsMax: dose.repsMax, targetRpe: dose.rpe,
      }));
      ex.restSeconds = dose.restSeconds;
    }
  }
}

/* ------------------------- веса разовой тренировки от 1ПМ ------------------------- */

const INTENSITY_RPE: Record<string, number> = { light: 7, medium: 8, heavy: 9 };

/**
 * Разовая тренировка и неделя из старого генератора: модель по-прежнему
 * выбирает упражнения, но килограммы теперь пересчитываются от 1ПМ клиента.
 * Упражнения без модели нагрузки (своё тело) остаются без веса, а не с 20 кг.
 */
export function applyStrengthWeights(
  result: GeneratedWorkout | GeneratedPlan,
  exercises: ReadonlyMap<string, { nameEn: string; equipment: string[] }>,
  baselines: Baselines,
  intensity: string,
): void {
  const days = 'days' in result ? result.days : [{ exercises: result.exercises }];
  for (const d of days) {
    for (const ex of d.exercises) {
      const info = exercises.get(ex.exerciseId);
      if (!info) continue;
      const model = loadModelFor(info);
      for (const s of ex.sets) {
        if (!model) {
          if (!info.equipment.some((q) => q !== 'bodyweight' && q !== 'pull_up_bar' && q !== 'bench')) s.recommendedWeightKg = null;
          continue;
        }
        const reps = s.targetRepsMax ?? s.targetRepsMin ?? 10;
        const rpe = s.targetRpe ?? INTENSITY_RPE[intensity] ?? 8;
        s.recommendedWeightKg = workingWeight(model, baselines, reps, rpe);
      }
    }
  }
}

/** Старые вызовы (BASE_WEIGHTS) видят нулевой базовый вес у упражнений со своим весом. */
export function legacyBaseWeight(e: { id: string; nameEn: string; equipment: string[] }): number {
  return BASE_WEIGHTS[e.id] ?? (loadModelFor(e) ? 20 : 0);
}

/* ------------------------------ живая программа ------------------------------ */

/** Минимальный сдвиг 1ПМ, ради которого стоит трогать программу (иначе дрожание весов). */
const ADAPT_MIN_SHIFT = 0.02;

type Adjustment = NonNullable<ProgramDraft['meta']['adjustments']>[number];

/** Текущая неделя программы (1…N) по дате составления, пройденная программа — по кругу. */
function programWeekNow(createdAt: Date, weeks: number, now = new Date()): number {
  const days = Math.round((Date.parse(localDate(now)) - Date.parse(localDate(createdAt))) / 86_400_000);
  return (Math.max(0, Math.floor(days / 7)) % Math.max(1, weeks)) + 1;
}

/**
 * «Живая программа»: после тренировки пересчитать силовые по факту и подтянуть
 * веса программы там, где клиент стал сильнее, чем был при её составлении.
 *
 * Правила — чтобы программа не «дрожала» и не спорила с тренером:
 *   • только движения с прямым подтверждением (история или цифра тренера), не выведенные;
 *   • сдвиг ≥ 2 %; по истории — только вверх (плохой день не повод облегчать),
 *     цифра тренера — в обе стороны (он поставил ниже — значит, так надо);
 *   • если в последней тренировке было RPE ≥ 9,5 в этом движении — не повышаем:
 *     клиент на пределе, рост подождёт;
 *   • текущая неделя не меняется (клиент мог уже начать её), остальные — да;
 *   • вес, который тренер поправил руками, не трогаем: меняем только те, что
 *     совпадают с посчитанными по старым силовым.
 * Возвращает, что поменялось, — для сообщения тренеру и строки клиенту.
 */
export async function adaptProgramAfterWorkout(tenantId: string, clientId: string, now = new Date()): Promise<Adjustment[]> {
  const program = await prisma.clientProgram.findFirst({ where: { tenantId, clientId } });
  const meta = program?.meta as ProgramDraft['meta'] | null | undefined;
  if (!program || !meta?.baselines) return [];
  const weeks = program.plan as ProgramWeek[];
  if (!Array.isArray(weeks) || !weeks.some((w) => w.days.some((d) => d.exercises.some((e) => e.targetRpe != null)))) return [];
  const client = await prisma.client.findFirst({ where: { id: clientId, tenantId } });
  if (!client) return [];

  const strength = await resolveStrength(tenantId, client);
  const old = meta.baselines as Record<Lift, { kg: number; source: string }>;
  if (!LIFTS.every((l) => old[l]?.kg)) return [];

  // RPE на пределе в последней тренировке — по каким движениям рост откладываем
  const last = await prisma.workout.findFirst({
    where: { tenantId, clientId, status: 'completed' },
    orderBy: { completedAt: 'desc' },
    include: { exercises: { include: { exercise: { select: { nameEn: true, equipment: true } }, sets: true } } },
  });
  const maxedOut = new Set<Lift>();
  for (const we of last?.exercises ?? []) {
    const m = loadModelFor(we.exercise);
    if (m && we.sets.some((st) => st.completed && Number(st.rpe ?? 0) >= 9.5)) maxedOut.add(m.lift);
  }

  const changed = new Map<Lift, { from: number; to: number; reason: 'history' | 'coach' }>();
  for (const l of LIFTS) {
    const now1 = strength.baselines[l];
    const was = old[l]!.kg;
    if (now1.source !== 'history' && now1.source !== 'coach') continue;
    const shift = (now1.kg - was) / was;
    if (Math.abs(shift) < ADAPT_MIN_SHIFT) continue;
    // программа составлена по оценке (анкета, выведено из других движений) — первые тренировки
    // её калибруют в обе стороны: веса «с потолка» оказались тяжелы — опускаем (владелец 19.10.2026:
    // «не знал рабочих весов, вся программа с некорректными весами»). Дальше — только вверх.
    const calibrating = old[l]!.source !== 'history' && old[l]!.source !== 'coach';
    if (now1.source === 'history' && ((shift < 0 && !calibrating) || (shift > 0 && maxedOut.has(l)))) continue;
    if (now1.source === 'coach' && shift > 0 && maxedOut.has(l)) continue;
    changed.set(l, { from: was, to: now1.kg, reason: now1.source });
  }

  // по расписанию — начатая клиентом неделя (на стыке недель — никакая: следующая ещё
  // не начата и должна получить новые веса); без расписания — по дате составления
  const sched = program.schedule ? await scheduledProgramWeek(tenantId, clientId, program.createdAt, now) : null;
  const current = sched ? sched.current ?? 0 : programWeekNow(program.createdAt, weeks.length, now);
  // неделя, пропущенная прошлой подстройкой как текущая, — пора догнать, если она уже не идёт
  const lag = meta.lagging && meta.lagging.week !== current ? meta.lagging : null;
  if (!changed.size && !lag) return [];

  const asBase = (b: Record<string, { kg: number }>) =>
    Object.fromEntries(LIFTS.map((l) => [l, { kg: b[l]?.kg ?? old[l]!.kg, source: 'coach' }])) as Baselines;
  const oldBase = asBase(old);
  const newBase = { ...oldBase } as Baselines;
  for (const [l, c] of changed) newBase[l] = { kg: c.to, source: 'coach' };

  const ids = [...new Set(weeks.flatMap((w) => w.days.flatMap((d) => d.exercises.map((e) => e.exerciseId))))];
  const exRows = await prisma.exercise.findMany({ where: { id: { in: ids } }, select: { id: true, nameEn: true, equipment: true } });
  const models = new Map(exRows.map((e) => [e.id, loadModelFor(e)]));
  const specs = periodize(weeks.length, (client.experienceLevel === 'beginner' || client.experienceLevel === 'advanced') ? client.experienceLevel : 'intermediate');
  let touchedNew = 0;
  let touchedLag = 0;
  const nextWeeks = weeks.map((w) => {
    if (w.week === current) return w;
    // от каких 1ПМ посчитана эта неделя: отставшая — от своих, остальные — от прежних
    const fromBase = lag && w.week === lag.week ? asBase(lag.baselines) : oldBase;
    const growth = specs[w.week - 1]?.growth ?? 1;
    return {
      ...w,
      days: w.days.map((d) => ({
        ...d,
        exercises: d.exercises.map((ex) => {
          const m = models.get(ex.exerciseId);
          if (!m || ex.targetRpe == null || ex.weightKg == null) return ex;
          if (fromBase[m.lift].kg === newBase[m.lift].kg) return ex;
          const before = workingWeight(m, fromBase, ex.reps, ex.targetRpe, growth, tempoLoadFactor(ex.tempo));
          if (before == null || Math.abs(before - ex.weightKg) > 0.01) return ex; // правил тренер — не трогаем
          const after = workingWeight(m, newBase, ex.reps, ex.targetRpe, growth, tempoLoadFactor(ex.tempo));
          if (after == null || after === ex.weightKg) return ex;
          if (changed.has(m.lift)) touchedNew += 1; else touchedLag += 1;
          return { ...ex, weightKg: after };
        }),
      })),
    };
  });

  const at = now.toISOString();
  const fromWeek = current === 0 ? sched?.next ?? 1 : current < weeks.length ? current + 1 : 1;
  const adjustments: Adjustment[] = [...changed].map(([lift, c]) => ({ at, lift, fromKg: c.from, toKg: c.to, fromWeek, reason: c.reason }));
  // текущая неделя остаётся на своих 1ПМ — запоминаем их (если она уже отставала — прежние, более старые)
  const lagging = changed.size && current > 0
    ? (meta.lagging && meta.lagging.week === current ? meta.lagging : { week: current, baselines: Object.fromEntries(LIFTS.map((l) => [l, { kg: oldBase[l].kg }])) })
    : (lag ? null : meta.lagging ?? null);
  const nextMeta = {
    ...meta,
    baselines: { ...meta.baselines, ...Object.fromEntries([...changed].map(([l, c]) => [l, { kg: c.to, source: c.reason }])) },
    // в журнал — только то, что правда поменяло веса (все могли быть поправлены руками)
    adjustments: touchedNew ? [...(meta.adjustments ?? []), ...adjustments].slice(-30) : meta.adjustments,
    lagging,
  };
  // силовые запоминаем в любом случае: следующий пересчёт сравнивает с ними
  await prisma.clientProgram.update({
    where: { id: program.id },
    data: { ...(touchedNew || touchedLag ? { plan: nextWeeks as object } : {}), meta: nextMeta as object },
  });
  return touchedNew ? adjustments : [];
}

/**
 * Подстройка по каждому упражнению (19.10.2026). Веса всех упражнений программы считаются от пяти
 * базовых 1ПМ по коэффициентам — для тренажёров, блоков и изоляции это лишь догадка, а их
 * результат на программу не влиял. После тренировки сравниваем, что клиент реально сделал,
 * с тем, что стояло в плане: разница от 5 % — веса этого упражнения во всей программе
 * умножаются на неё (не больше чем на ±30 % за раз). Рост не берём, если подход был на пределе
 * (RPE ≥ 9,5). Базовые движения со штангой подстраиваются через 1ПМ выше — здесь их пропускаем.
 */
export async function calibrateExercisesAfterWorkout(tenantId: string, clientId: string, now = new Date()): Promise<Array<{ name: string; fromKg: number; toKg: number }>> {
  const program = await prisma.clientProgram.findFirst({ where: { tenantId, clientId } });
  const meta = (program?.meta ?? null) as (ProgramDraft['meta'] & { calibrated?: string[] }) | null;
  const weeks = program?.plan as ProgramWeek[] | undefined;
  if (!program || !meta || !Array.isArray(weeks)) return [];
  const last = await prisma.workout.findFirst({
    where: { tenantId, clientId, status: 'completed' },
    orderBy: { completedAt: 'desc' },
    include: { exercises: { include: { exercise: { select: { nameRu: true, nameEn: true, equipment: true } }, sets: true } } },
  });
  if (!last?.completedAt || now.getTime() - last.completedAt.getTime() > 2 * 86_400_000) return [];
  if (meta.calibrated?.includes(last.id)) return [];

  const ratio = new Map<string, { r: number; name: string; step: number }>();
  for (const we of last.exercises) {
    const model = loadModelFor(we.exercise);
    if (!model || usableForBaseline(we.exercise, model)) continue;
    const done = we.sets.filter((st) => st.completed && Number(st.actualWeightKg ?? 0) > 0 && (st.actualReps ?? 0) > 0);
    const plan = we.sets.filter((st) => Number(st.plannedWeightKg ?? 0) > 0 && (st.plannedReps ?? 0) > 0);
    if (!done.length || !plan.length) continue;
    const act = Math.max(...done.map((st) => e1rmFromSet(Number(st.actualWeightKg), st.actualReps!)));
    const want = Math.max(...plan.map((st) => e1rmFromSet(Number(st.plannedWeightKg), st.plannedReps!)));
    if (!want) continue;
    let r = act / want;
    if (Math.abs(r - 1) < 0.05) continue;
    if (r > 1 && done.some((st) => Number(st.rpe ?? 0) >= 9.5)) continue;
    r = Math.min(1.3, Math.max(0.7, r));
    ratio.set(we.exerciseId, { r, name: we.exercise.nameRu, step: model.step });
  }
  const calibrated = [...(meta.calibrated ?? []), last.id].slice(-20);
  if (!ratio.size) {
    await prisma.clientProgram.update({ where: { id: program.id }, data: { meta: { ...meta, calibrated } as object } });
    return [];
  }
  // и в оставшихся днях этой недели: запланированная тренировка берёт упражнения из программы
  // в момент старта, так что следующий же день получит поправленный вес
  const seen = new Map<string, { name: string; fromKg: number; toKg: number }>();
  const nextWeeks = weeks.map((w) => ({
    ...w,
    days: w.days.map((d) => ({
      ...d,
      exercises: d.exercises.map((ex) => {
        const c = ratio.get(ex.exerciseId);
        if (!c || ex.weightKg == null || ex.weightKg <= 0) return ex;
        const to = Math.max(c.step, Math.round((ex.weightKg * c.r) / c.step) * c.step);
        if (to === ex.weightKg) return ex;
        if (!seen.has(ex.exerciseId)) seen.set(ex.exerciseId, { name: c.name, fromKg: ex.weightKg, toKg: to });
        return { ...ex, weightKg: Math.round(to * 100) / 100 };
      }),
    })),
  }));
  await prisma.clientProgram.update({
    where: { id: program.id },
    data: { plan: (seen.size ? nextWeeks : weeks) as object, meta: { ...meta, calibrated } as object },
  });
  return [...seen.values()];
}

async function tellCoachClientProgram(tenantId: string, clientId: string, title: string, weeks: number) {
  const cl = await prisma.client.findFirst({ where: { id: clientId, tenantId }, include: { coach: { include: { user: true } } } });
  const tg = cl?.coach?.user?.telegramUserId;
  if (!tg || cl!.coach.userId === cl!.userId) return;
  await tgCall('sendMessage', {
    chat_id: tg,
    text: `У клиента ${cl!.fullName} теперь своя программа «${title}» на ${weeks} нед. — составлена в Setly. Посмотрите и поправьте, если нужно, или назначьте свою.`,
    reply_markup: openAppKeyboard('Открыть карточку', `/clients/${clientId}`),
  });
}

/** «Жим лёжа 120 → 126 кг» для сообщений. */
export function adjustmentsText(list: Adjustment[]): string {
  return list.map((a) => `${LIFT_RU[a.lift as Lift] ?? a.lift} ${String(a.fromKg).replace('.', ',')} → ${String(a.toKg).replace('.', ',')} кг`).join(', ');
}

/** После тренировки: подстроить программу и сказать тренеру, что поменялось. Никогда не бросает. */
export async function adaptAndNotify(tenantId: string, clientId: string): Promise<Adjustment[]> {
  try {
    const list = await adaptProgramAfterWorkout(tenantId, clientId);
    const cal = await calibrateExercisesAfterWorkout(tenantId, clientId).catch(() => []);
    if (cal.length) {
      const c2 = await prisma.client.findFirst({ where: { id: clientId, tenantId }, include: { coach: { include: { user: true } } } });
      const tg = c2?.coach?.user?.telegramUserId;
      if (tg && c2!.coach.userId !== c2!.userId) {
        const kg = (n: number) => String(n).replace('.', ',');
        await tgCall('sendMessage', {
          chat_id: tg,
          text: `📋 Программа ${c2!.fullName} подстроилась под реальные веса тренировки: ${cal.slice(0, 5).map((x) => `${x.name} ${kg(x.fromKg)} → ${kg(x.toKg)} кг`).join(', ')}${cal.length > 5 ? ` и ещё ${cal.length - 5}` : ''}. Уже в следующих тренировках.`,
          reply_markup: openAppKeyboard('📅 Открыть программу', `/clients/${clientId}`),
        }).catch(() => undefined);
      }
    }
    if (!list.length) return list;
    const client = await prisma.client.findFirst({ where: { id: clientId, tenantId }, include: { coach: { include: { user: true } } } });
    const coachTg = client?.coach?.user?.telegramUserId;
    const allUp = list.every((a) => a.toKg > a.fromKg);
    // занимается сам — строку «вы сильнее» он уже получил в отчёте о тренировке
    if (coachTg && client!.coach.userId !== client!.userId) {
      await tgCall('sendMessage', {
        chat_id: coachTg,
        text: `${allUp ? '📈' : '📋'} Программа ${client!.fullName} подстроилась ${allUp ? 'по факту тренировок' : 'под новые цифры'}: ${adjustmentsText(list)} (1ПМ). `
          + `Веса со следующей недели ${allUp ? 'выше' : list.every((a) => a.toKg < a.fromKg) ? 'ниже' : 'пересчитаны'} — поправленные вручную не тронуты.`,
        reply_markup: openAppKeyboard('📅 Открыть программу', `/clients/${clientId}`),
      }).catch(() => undefined);
    }
    return list;
  } catch (e) {
    console.error('[programs] adapt failed:', e instanceof Error ? e.message : e);
    return [];
  }
}

/* ------------------------------ замена упражнения ------------------------------ */

/**
 * Вариант базового движения (жим гантелей, в тренажёре, на наклонной — к жиму лёжа)
 * или подсобка к нему (разводка, трицепс)? По доле от 1ПМ базового движения: у
 * вариантов она от ~0,7, у подсобки — до ~0,45. «То же движение» — только внутри одного вида.
 */
const isCompound = (m: LoadModel) => m.ratio * (m.perHand ? 2 : 1) >= 0.6;
const levelOfClient = (l: string | null | undefined): TrainingLevel => (l === 'beginner' || l === 'advanced' ? l : 'intermediate');
const plate = (n: number) => Math.round(n / 2.5) * 2.5;

/**
 * Вес нового упражнения на месте старого (domain/swap.ts, 06.10.2026 — владелец: «перерасчёт
 * весов какой-то неправильный»). Сначала своя история нового упражнения (если передана),
 * потом перенос с веса старого (в нём уже рост недели и правки тренера) через коэффициенты
 * упражнений, потом силовые программы. Раньше вес брался из таблицы на 40 упражнений, а
 * остальные считались по 20 кг — отсюда «80 кг на гантель» и «жим ногами 700».
 * Своё тело — без веса.
 */
function swapLoadFor(
  to: { id: string; nameEn: string; equipment: string[] },
  from: { id: string; nameEn: string; equipment: string[] } | null,
  ex: { reps: number; targetRpe?: number | null; weightKg: number | null; tempo?: string },
  growth: number,
  baselines: Baselines | null,
  extra: { history?: SwapHistorySet[]; sex?: string | null } = {},
): { weightKg: number | null; source: SwapSource; last: { weightKg: number; reps: number; date: Date } | null } {
  const m = loadModelFor(to);
  const factor = growth * tempoLoadFactor(ex.tempo);
  // силовые — с ростом этой недели и поправкой на темп, как у генератора
  const scaled = baselines ? (Object.fromEntries(LIFTS.map((l) => [l, { ...baselines[l], kg: baselines[l].kg * factor }])) as Baselines) : null;
  const r = swapLoad({
    to: m, from: from ? loadModelFor(from) : null,
    fromSet: ex.weightKg ? { weightKg: ex.weightKg, reps: ex.reps } : null,
    reps: ex.reps, rpe: ex.targetRpe ?? 8,
    toHistory: extra.history, baselines: scaled, sex: extra.sex === 'female' ? 'female' : 'male',
  });
  if (r.weightKg != null || !m) return r;
  // шаблон без весов и без силовых: стартовый вес ходового упражнения, если он известен
  const base = BASE_WEIGHTS[to.id];
  return base ? { ...r, weightKg: base } : r;
}

function swapWeight(
  to: { id: string; nameEn: string; equipment: string[] },
  from: { id: string; nameEn: string; equipment: string[] } | null,
  ex: { reps: number; targetRpe?: number | null; weightKg: number | null; tempo?: string },
  growth: number,
  baselines: Baselines | null,
): number | null {
  return swapLoadFor(to, from, ex, growth, baselines).weightKg;
}

/** Своя история упражнений клиента за 4 месяца: подходы с весом по дням — для замены. */
async function swapHistory(tenantId: string, clientId: string, exerciseIds: string[]): Promise<Map<string, SwapHistorySet[]>> {
  const out = new Map<string, SwapHistorySet[]>();
  if (!exerciseIds.length) return out;
  const rows = await prisma.workoutSet.findMany({
    where: {
      tenantId, completed: true, actualWeightKg: { gt: 0 }, setType: { not: 'warmup' },
      workoutExercise: { exerciseId: { in: exerciseIds }, workout: { clientId, status: 'completed', completedAt: { gte: new Date(Date.now() - 120 * 86_400_000) } } },
    },
    select: { actualWeightKg: true, actualReps: true, workoutExercise: { select: { exerciseId: true, workout: { select: { completedAt: true } } } } },
    take: 3000,
  });
  for (const s of rows) {
    const id = s.workoutExercise.exerciseId;
    const at = s.workoutExercise.workout.completedAt;
    if (!at || !s.actualReps) continue;
    const list = out.get(id) ?? [];
    list.push({ weightKg: Number(s.actualWeightKg), reps: s.actualReps, date: at });
    out.set(id, list);
  }
  return out;
}

function programBaselines(meta: ProgramDraft['meta'] | null | undefined): Baselines | null {
  const b = meta?.baselines as Record<string, { kg: number }> | undefined;
  if (!b || !LIFTS.every((l) => b[l]?.kg)) return null;
  return Object.fromEntries(LIFTS.map((l) => [l, { kg: b[l]!.kg, source: 'coach' }])) as Baselines;
}

export interface ExerciseAlternative {
  exerciseId: string;
  name: string;
  mediaId: string | null;
  equipment: string[];
  primaryMuscles: string[];
  /** то же базовое движение (жим, присед, тяга…) — замена без потери смысла дня */
  sameLift: boolean;
  /** ходовое упражнение; редкие шторка показывает ниже, под «Реже используют» */
  common: boolean;
  weightKg: number | null;
  /** откуда вес: своя история, перенос со старого, силовые; none — подобрать самому */
  weightSource?: SwapSource;
  /** последняя тренировка этого упражнения — «в прошлый раз 26 × 10» */
  last?: { weightKg: number; reps: number; date: string } | null;
}

/**
 * Чем заменить упражнение программы: те же целевые мышцы, сперва то же базовое
 * движение (штанга → гантели → тренажёр), с картинкой техники. Запреты клиента,
 * чужое оборудование и то, что уже есть в этом дне, — не предлагаем.
 */
export async function exerciseAlternatives(tenantId: string, clientId: string, exerciseId: string, week: number, day: number) {
  const program = await prisma.clientProgram.findFirst({ where: { tenantId, clientId } });
  const client = await prisma.client.findFirst({ where: { id: clientId, tenantId } });
  if (!program || !client) return null;
  const weeks = program.plan as ProgramWeek[];
  const d = weeks.find((w) => w.week === week)?.days[day - 1];
  const slot = d?.exercises.find((e) => e.exerciseId === exerciseId);
  if (!d || !slot) return null;
  const baselines = programBaselines(program.meta as ProgramDraft['meta']);
  const growth = periodize(weeks.length, levelOfClient(client.experienceLevel))[week - 1]?.growth ?? 1;
  const list = await rankAlternatives(tenantId, client, exerciseId, new Set(d.exercises.map((e) => e.exerciseId)), slot, growth, baselines);
  // в каких ещё днях стоит это упражнение — чтобы предложить заменить везде
  const otherDays = new Set<number>();
  for (const w of weeks) w.days.forEach((x, i) => { if (i + 1 !== day && x.exercises.some((e) => e.exerciseId === exerciseId)) otherDays.add(i + 1); });
  return { list, otherDays: [...otherDays].sort((a, b) => a - b) };
}

/**
 * Подбор замены: те же целевые мышцы, сперва то же базовое движение, с картинкой
 * техники и пересчитанным весом. Общий для программы и для разовой тренировки ИИ
 * (там замена нужна до старта, программы может не быть вовсе).
 */
async function rankAlternatives(
  tenantId: string,
  client: { id: string; environment: string | null; questionnaire: unknown; sex?: string | null },
  exerciseId: string,
  exclude: Set<string>,
  slot: { reps: number; targetRpe?: number | null; weightKg: number | null },
  growth: number,
  baselines: Baselines | null,
  /** своя история — только для замены в тренировке: в программе вес идёт от веса недели */
  withHistory = false,
): Promise<ExerciseAlternative[]> {
  const rows = await catalogRows();
  const orig = rows.find((r) => r.id === exerciseId);
  const origPrimary = orig ? orig.muscles.filter((m) => m.involvement === 'primary').map((m) => m.muscleGroup.slug) : [];
  const origModel = orig ? loadModelFor(orig) : null;
  // оборудование и «не ставить» — из последнего запроса генератора: у программы «только
  // гантели» штанга и тренажёр в замену не годятся
  const q = (client.questionnaire && typeof client.questionnaire === 'object' ? client.questionnaire : {}) as { equipment?: unknown; avoidExerciseIds?: unknown };
  const { all } = await candidatePool({
    tenantId, clientId: client.id, environment: client.environment,
    equipment: Array.isArray(q.equipment) ? q.equipment.filter((x): x is string => typeof x === 'string') : undefined,
    avoidExerciseIds: Array.isArray(q.avoidExerciseIds) ? q.avoidExerciseIds.filter((x): x is string => typeof x === 'string') : undefined,
  });
  const scored = all
    .filter((c) => c.id !== exerciseId && !exclude.has(c.id))
    .map((c) => {
      const overlap = origPrimary.length ? c.primaryMuscles.filter((m) => origPrimary.includes(m)).length / origPrimary.length : 0;
      const sameLift = Boolean(origModel && c.model && c.model.lift === origModel.lift && isCompound(c.model) === isCompound(origModel));
      const realMedia = Boolean(c.mediaId && !c.mediaId.startsWith('~'));
      // главная мышца кандидата должна быть среди целевых — иначе это другое упражнение
      const fits = origPrimary.includes(c.primaryMuscles[0]!) || overlap >= 0.5;
      // ходовые — выше редких вариантов того же движения (владелец 05.10: «популярные в начале, редкие в конце»)
      const pop = c.popular != null ? 1.6 - Math.min(c.popular, 60) / 100 : c.core ? 0.5 : 0;
      const score = (sameLift ? 3 : 0) + overlap * 2 + (realMedia ? 0.6 : 0) + pop + (c.loadable === Boolean(origModel) ? 0.3 : 0);
      return { c, fits, sameLift, score };
    })
    .filter((x) => x.fits)
    .sort((a, b) => b.score - a.score || a.c.nameRu.localeCompare(b.c.nameRu, 'ru'))
    .slice(0, 16)
    // ходовые — первыми, редкие — следом (шторка ставит над ними «Реже используют»)
    .sort((a, b) => Number(b.c.common) - Number(a.c.common));
  const history = withHistory ? await swapHistory(tenantId, client.id, scored.map((x) => x.c.id)) : null;
  return scored.map(({ c, sameLift }) => {
    const r = swapLoadFor({ id: c.id, nameEn: c.nameEn, equipment: c.equipment }, orig ?? null, slot, growth, baselines, {
      history: history?.get(c.id), sex: client.sex,
    });
    return {
      exerciseId: c.id, name: c.nameRu, mediaId: c.mediaId, equipment: c.equipment, primaryMuscles: c.primaryMuscles, sameLift, common: c.common,
      weightKg: r.weightKg, weightSource: r.source, last: r.last ? { ...r.last, date: localDate(r.last.date) } : null,
    };
  });
}

/**
 * Замена прямо в тренировке (и в разовой тренировке ИИ до старта): вес — по своей истории
 * нового упражнения, иначе перенос с текущего веса, иначе по силовым программы.
 */
export async function workoutAlternatives(
  tenantId: string, clientId: string, exerciseId: string, exclude: string[], slot: { reps: number; weightKg: number | null },
) {
  const client = await prisma.client.findFirst({ where: { id: clientId, tenantId } });
  if (!client) return null;
  const program = await prisma.clientProgram.findFirst({ where: { tenantId, clientId }, select: { meta: true } });
  return rankAlternatives(tenantId, client, exerciseId, new Set(exclude), slot, 1, programBaselines(program?.meta as ProgramDraft['meta']), true);
}

/** Вес для замены, выбранной в базе упражнений (не из списка похожих). */
export async function swapWeightFor(
  tenantId: string, clientId: string, fromId: string | null, toId: string, slot: { reps: number; weightKg: number | null },
) {
  const client = await prisma.client.findFirst({ where: { id: clientId, tenantId }, select: { sex: true } });
  if (!client) return null;
  const [to, from, program] = await Promise.all([
    prisma.exercise.findUnique({ where: { id: toId }, select: { id: true, nameEn: true, equipment: true } }),
    fromId ? prisma.exercise.findUnique({ where: { id: fromId }, select: { id: true, nameEn: true, equipment: true } }) : null,
    prisma.clientProgram.findFirst({ where: { tenantId, clientId }, select: { meta: true } }),
  ]);
  if (!to) return null;
  const history = await swapHistory(tenantId, clientId, [toId]);
  const r = swapLoadFor(to, from, slot, 1, programBaselines(program?.meta as ProgramDraft['meta']), { history: history.get(toId), sex: client.sex });
  return { weightKg: r.weightKg, weightSource: r.source, last: r.last ? { ...r.last, date: localDate(r.last.date) } : null };
}

/**
 * Заменить упражнение во всех неделях — в этом дне (scope=day) или везде в
 * программе (scope=all). Подходы/повторы/RPE остаются, вес пересчитывается под
 * новое упражнение для каждой недели (с её ростом).
 */
export async function swapProgramExercise(
  tenantId: string, clientId: string,
  input: { fromExerciseId: string; toExerciseId: string; day: number; scope: 'day' | 'all' },
) {
  const program = await prisma.clientProgram.findFirst({ where: { tenantId, clientId } });
  const client = await prisma.client.findFirst({ where: { id: clientId, tenantId } });
  if (!program || !client) return { error: 'PROGRAM_NOT_FOUND' as const };
  const [to, from] = await Promise.all([
    prisma.exercise.findUnique({ where: { id: input.toExerciseId }, include: { media: { take: 1 } } }),
    prisma.exercise.findUnique({ where: { id: input.fromExerciseId } }),
  ]);
  if (!to || NOT_FOR_PROGRAMS.has(to.movementType ?? '')) return { error: 'EXERCISE_NOT_FOUND' as const };
  const weeks = program.plan as ProgramWeek[];
  const baselines = programBaselines(program.meta as ProgramDraft['meta']);
  const specs = periodize(weeks.length, levelOfClient(client.experienceLevel));
  const mediaId = mediaIdFor(to.id, to.media[0]);
  let replaced = 0;
  let duplicates = 0;
  const next = weeks.map((w) => ({
    ...w,
    days: w.days.map((d, i) => {
      if (input.scope === 'day' && i + 1 !== input.day) return d;
      // новое упражнение уже есть в этом дне — второй раз его не ставим
      if (d.exercises.some((ex) => ex.exerciseId === input.toExerciseId)) {
        if (d.exercises.some((ex) => ex.exerciseId === input.fromExerciseId)) duplicates += 1;
        return d;
      }
      return {
        ...d,
        exercises: d.exercises.map((ex) => {
          if (ex.exerciseId !== input.fromExerciseId) return ex;
          replaced += 1;
          const { note: _note, ...rest } = ex;
          return {
            ...rest, exerciseId: to.id, name: to.nameRu, mediaId,
            weightKg: swapWeight(to, from, ex, specs[w.week - 1]?.growth ?? 1, baselines),
          };
        }),
      };
    }),
  }));
  if (!replaced) return { error: duplicates ? 'ALREADY_IN_DAY' as const : 'NOTHING_TO_SWAP' as const };
  const updated = await prisma.clientProgram.update({ where: { id: program.id }, data: { plan: next as object } });
  return { program: updated, replaced };
}

/**
 * Предписание для упражнения, добавленного в день программы руками: по образцу подсобного
 * упражнения того же дня этой недели — так разгрузка остаётся разгрузкой, а интенсив
 * интенсивом. Вес — как при замене: под упражнение и рост недели. На время — секунды.
 */
function prescribeAdded(
  to: { id: string; nameRu: string; nameEn: string; equipment: string[] },
  core: boolean, day: ProgramDay, growth: number, baselines: Baselines | null, mediaId: string | null, level: TrainingLevel,
  /** без силовых (программа из шаблона): во сколько раз вес этой недели больше стартовой — по образцу дня */
  scale = 1,
): ProgramExercise {
  const timed = isTimedExercise(to.nameRu, to.nameEn);
  const last = (pred: (e: ProgramExercise) => boolean) => [...day.exercises].reverse().find(pred);
  const tpl = core
    ? last((e) => e.role === 'core') ?? last((e) => e.role !== 'main')
    : last((e) => e.role === 'accessory') ?? last((e) => e.role === 'secondary') ?? last((e) => e.role !== 'core');
  const ex: ProgramExercise = {
    exerciseId: to.id, name: to.nameRu, mediaId,
    scheme: core ? 'core' : tpl?.scheme === 'core' ? 'hyper' : tpl?.scheme ?? 'hyper',
    sets: tpl?.sets ?? 3,
    reps: timed ? timedSeconds(tpl && isTimedExercise(tpl.name) ? tpl.reps : null, level) : tpl && !isTimedExercise(tpl.name) ? tpl.reps : 10,
    weightKg: null,
    restSeconds: tpl?.restSeconds ?? (core ? 60 : 90),
    // запас повторов — как у образца (в шаблонах его нет — тогда и тут нет); у кора не задаётся
    targetRpe: tpl ? tpl.targetRpe ?? null : core ? null : 8,
    role: core ? 'core' : 'accessory',
  };
  if (!timed) {
    if (tpl?.repsMin != null && tpl.repsMax != null && !isTimedExercise(tpl.name)) { ex.repsMin = tpl.repsMin; ex.repsMax = tpl.repsMax; }
    if (tpl?.tempo) ex.tempo = tpl.tempo;
    if (baselines) ex.weightKg = swapWeight(to, null, ex, growth, baselines);
    else {
      const w0 = swapWeight(to, null, ex, 1, null);
      // в стартовой неделе — как есть (гантели бывают по 24 кг), дальше — по шагу блина
      ex.weightKg = w0 && scale !== 1 ? plate(w0 * scale) : w0;
    }
  }
  return ex;
}

/**
 * Добавить упражнение в день программы — только в этой неделе или во всех с неё.
 * Раньше в готовой программе упражнение можно было только убрать: добавить — лишь
 * запустив день как тренировку, и тогда оно попадало в одну тренировку, а не в программу.
 */
export async function addProgramExercise(
  tenantId: string, clientId: string,
  input: { exerciseId: string; week: number; day: number; scope: 'week' | 'forward' },
) {
  const program = await prisma.clientProgram.findFirst({ where: { tenantId, clientId } });
  const client = await prisma.client.findFirst({ where: { id: clientId, tenantId } });
  if (!program || !client) return { error: 'PROGRAM_NOT_FOUND' as const };
  const to = await prisma.exercise.findUnique({
    where: { id: input.exerciseId },
    include: { media: { take: 1 }, muscles: { where: { involvement: 'primary' }, include: { muscleGroup: true } } },
  });
  if (!to || NOT_FOR_PROGRAMS.has(to.movementType ?? '')) return { error: 'EXERCISE_NOT_FOUND' as const };
  // кор — пресс и косые (isCoreExercise тут не подходит: он про «ядро каталога», а не про мышцы)
  const core = to.movementType === 'core' || to.muscles.some((m) => m.muscleGroup.slug === 'abs' || m.muscleGroup.slug === 'obliques');
  const weeks = program.plan as ProgramWeek[];
  const baselines = programBaselines(program.meta as ProgramDraft['meta']);
  const level = levelOfClient(client.experienceLevel);
  const specs = periodize(weeks.length, level);
  const mediaId = mediaIdFor(to.id, to.media[0]);
  // без силовых веса недель задаёт сам шаблон (рост, разгрузка) — добавленное идёт за ним:
  // берём упражнение дня с весом и смотрим, во сколько раз его вес в неделе больше стартовой
  const startWeek = weeks.find((w) => w.week === input.week);
  const refId = baselines ? undefined : startWeek?.days[input.day - 1]?.exercises.find((e) => (e.weightKg ?? 0) > 0)?.exerciseId;
  const refWeight = (w: ProgramWeek | undefined) => w?.days[input.day - 1]?.exercises.find((e) => e.exerciseId === refId)?.weightKg ?? null;
  const startRef = refWeight(startWeek);
  const scaleFor = (w: ProgramWeek) => { const r = refWeight(w); return startRef && r ? r / startRef : 1; };
  let added = 0;
  let duplicates = 0;
  let exercise: ProgramExercise | null = null;
  const next = weeks.map((w) => {
    if (input.scope === 'week' ? w.week !== input.week : w.week < input.week) return w;
    return {
      ...w,
      days: w.days.map((d, i) => {
        if (i + 1 !== input.day) return d;
        if (d.exercises.some((e) => e.exerciseId === to.id)) { duplicates += 1; return d; }
        const ex = prescribeAdded(to, core, d, specs[w.week - 1]?.growth ?? 1, baselines, mediaId, level, scaleFor(w));
        if (w.week === input.week) exercise = ex;
        added += 1;
        // подсобное — перед упражнениями на кор: их по традиции оставляют на конец дня
        const coreAt = d.exercises.findIndex((e) => e.role === 'core');
        const at = ex.role === 'core' || coreAt < 0 ? d.exercises.length : coreAt;
        return { ...d, exercises: [...d.exercises.slice(0, at), ex, ...d.exercises.slice(at)] };
      }),
    };
  });
  if (!added) return { error: duplicates ? 'ALREADY_IN_DAY' as const : 'DAY_NOT_FOUND' as const };
  const updated = await prisma.clientProgram.update({ where: { id: program.id }, data: { plan: next as object } });
  return { program: updated, added, exercise };
}

/* ------------------------------------ роуты ------------------------------------ */

/* ------------------- заготовки программ: программа одного клиента — другому ------------------- */

/**
 * Программа под нового клиента: те же дни, упражнения, подходы и повторы, а веса — под его
 * силовые (известные или оценённые по полу, весу и опыту). Упражнения с моделью нагрузки и
 * запасом повторов считаются заново, как у генератора; без запаса — в пропорции силовых этого
 * движения у обоих клиентов; свой вес и тренажёры без модели — как в заготовке.
 */
async function adaptProgram(tenantId: string, client: ClientRow, weeks: ProgramWeek[], sourceMeta: ProgramDraft['meta'] | null, from: string) {
  const strength = await resolveStrength(tenantId, client);
  const tb = strength.baselines;
  const sb = programBaselines(sourceMeta);
  const level = levelOfClient(client.experienceLevel);
  const specs = periodize(weeks.length, level);
  const rows = new Map((await catalogRows()).map((r) => [r.id, r]));
  const next: ProgramWeek[] = weeks.map((w) => ({
    ...w,
    days: w.days.map((d) => ({
      ...d,
      exercises: d.exercises.map((ex) => {
        const row = rows.get(ex.exerciseId);
        const m = row ? loadModelFor(row) : null;
        if (!m) return ex;
        if (ex.targetRpe != null && ex.weightKg != null) {
          return { ...ex, weightKg: workingWeight(m, tb, ex.reps, ex.targetRpe, specs[w.week - 1]?.growth ?? 1, tempoLoadFactor(ex.tempo)) };
        }
        const s0 = sb?.[m.lift]?.kg;
        const t0 = tb[m.lift]?.kg;
        return ex.weightKg && s0 && t0 ? { ...ex, weightKg: plate(ex.weightKg * (t0 / s0)) } : ex;
      }),
    })),
  }));
  const src = (sourceMeta ?? {}) as Record<string, unknown>;
  // своё у прежнего клиента не копируем: подстройки по его тренировкам, отстающие веса, его дни
  // недели — и пояснение с предупреждениями ИИ: там могут быть его травмы и ограничения, а
  // программу увидит другой человек
  const { adjustments: _a, lagging: _l, explanation: _e, warnings: _w, ...rest } = src as Record<string, unknown>;
  const prefs = (src.prefs && typeof src.prefs === 'object') ? { ...(src.prefs as Record<string, unknown>), weekdays: undefined } : undefined;
  const meta = {
    ...rest, prefs, baselines: tb, level, source: 'copy', copiedFrom: from.slice(0, 80),
    explanation: `Программа по заготовке «${from.slice(0, 60)}»: дни, упражнения, подходы и повторы — как в ней, веса посчитаны под силовые клиента. Перед стартом проверьте ограничения и самочувствие клиента.`,
  };
  return { weeks: next, meta };
}

/** Заменить программу клиента (как сохранение черновика): прежние дни и время расписания — новой. */
async function replaceProgram(tenantId: string, clientId: string, data: { templateKey: string; title: string; weeks: ProgramWeek[]; meta: object }) {
  const prev = await prisma.clientProgram.findFirst({ where: { clientId, tenantId }, select: { schedule: true } });
  const p = await prisma.$transaction(async (tx) => {
    await tx.clientProgram.deleteMany({ where: { clientId, tenantId } });
    return tx.clientProgram.create({ data: { tenantId, clientId, templateKey: data.templateKey, title: data.title.slice(0, 60), plan: data.weeks as object, meta: data.meta } });
  });
  await carryScheduleToNewProgram(tenantId, clientId, prev?.schedule, new Date(), (data.meta as { prefs?: { weekdays?: unknown } }).prefs?.weekdays);
  return prisma.clientProgram.findUniqueOrThrow({ where: { id: p.id } });
}

const TEMPLATE_LIMIT = 50;

export function registerPrograms(app: FastifyInstance) {
  // «Мои заготовки» тренера: список (без самих недель — они тяжёлые)
  app.get('/program-templates', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    if (!isCoach(c)) return fail('FORBIDDEN', 'только для тренера');
    const rows = await prisma.programTemplate.findMany({ where: { tenantId: c.tenantId }, orderBy: { createdAt: 'desc' } });
    return ok(rows.map((t) => {
      const weeks = Array.isArray(t.plan) ? (t.plan as ProgramWeek[]) : [];
      return { id: t.id, title: t.title, weeks: weeks.length, daysPerWeek: weeks[0]?.days.length ?? 0, createdAt: t.createdAt.toISOString() };
    }));
  });

  // сохранить программу клиента заготовкой
  app.post('/clients/:id/program/save-template', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    if (!isCoach(c)) return fail('FORBIDDEN', 'только для тренера');
    const { id } = req.params as { id: string };
    const body = parse(z.object({ title: z.string().trim().min(1).max(60) }), req.body);
    if (!body) return BAD();
    const p = await prisma.clientProgram.findFirst({ where: { clientId: id, tenantId: c.tenantId } });
    if (!p) return fail('PROGRAM_NOT_FOUND', 'нет активной программы');
    if ((await prisma.programTemplate.count({ where: { tenantId: c.tenantId } })) >= TEMPLATE_LIMIT) {
      return fail('LIMIT', `заготовок уже ${TEMPLATE_LIMIT} — удалите ненужные`);
    }
    const t = await prisma.programTemplate.create({ data: { tenantId: c.tenantId, title: body.title, plan: p.plan as object, meta: (p.meta as object | null) ?? undefined } });
    return ok({ id: t.id, title: t.title });
  });

  // выдать клиенту программу из заготовки — веса под его силовые
  app.post('/clients/:id/program/from-template', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    if (!isCoach(c)) return fail('FORBIDDEN', 'только для тренера');
    const { id } = req.params as { id: string };
    const body = parse(z.object({ templateId: z.string().min(1).max(64) }), req.body);
    if (!body) return BAD();
    const [client, t] = await Promise.all([
      prisma.client.findFirst({ where: { id, tenantId: c.tenantId } }),
      prisma.programTemplate.findFirst({ where: { id: body.templateId, tenantId: c.tenantId } }),
    ]);
    if (!client) return fail('CLIENT_NOT_FOUND', 'not found');
    if (!t) return fail('NOT_FOUND', 'заготовка не найдена');
    const a = await adaptProgram(c.tenantId, client, t.plan as ProgramWeek[], t.meta as ProgramDraft['meta'] | null, t.title);
    const p = await replaceProgram(c.tenantId, id, { templateKey: 'copy', title: t.title, weeks: a.weeks, meta: a.meta });
    return ok(programDto(p));
  });

  // скопировать программу этого клиента другому — веса под силовые того
  app.post('/clients/:id/program/copy-to', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    if (!isCoach(c)) return fail('FORBIDDEN', 'только для тренера');
    const { id } = req.params as { id: string };
    const body = parse(z.object({ clientId: z.string().min(1).max(64) }), req.body);
    if (!body || body.clientId === id) return BAD();
    const [p, from, target] = await Promise.all([
      prisma.clientProgram.findFirst({ where: { clientId: id, tenantId: c.tenantId } }),
      prisma.client.findFirst({ where: { id, tenantId: c.tenantId }, select: { id: true } }),
      prisma.client.findFirst({ where: { id: body.clientId, tenantId: c.tenantId } }),
    ]);
    if (!p || !from) return fail('PROGRAM_NOT_FOUND', 'нет активной программы');
    if (!target) return fail('CLIENT_NOT_FOUND', 'not found');
    // в «откуда» — только название программы: имя прежнего клиента новому не показываем
    const a = await adaptProgram(c.tenantId, target, p.plan as ProgramWeek[], p.meta as ProgramDraft['meta'] | null, p.title);
    const copy = await replaceProgram(c.tenantId, target.id, { templateKey: 'copy', title: p.title, weeks: a.weeks, meta: a.meta });
    return ok({ clientId: target.id, title: copy.title });
  });

  app.delete('/program-templates/:tid', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    if (!isCoach(c)) return fail('FORBIDDEN', 'только для тренера');
    const { tid } = req.params as { tid: string };
    await prisma.programTemplate.deleteMany({ where: { id: tid, tenantId: c.tenantId } });
    return ok({ done: true });
  });

  // силовые клиента для мастера: полный набор с источниками + лучшее по истории.
  // Читать — и самому клиенту: с 19.10.2026 клиент тренера составляет программу себе сам,
  // и мастер у него падал «Нет доступа» (29.10.2026). Вписывать цифры (PUT) — только тренеру.
  app.get('/clients/:id/strength', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    const { id } = req.params as { id: string };
    if (!(await canAccessClient(c, id))) return fail('FORBIDDEN', 'нет доступа к другому клиенту');
    const client = await prisma.client.findFirst({ where: { id, tenantId: c.tenantId } });
    if (!client) return fail('CLIENT_NOT_FOUND', 'not found');
    const dto = strengthDto(await resolveStrength(c.tenantId, client));
    const q = client.questionnaire;
    return ok({ ...dto, lastRequest: q && typeof q === 'object' && 'weeks' in q ? q as Record<string, unknown> : null });
  });

  /**
   * Индекс силы и баланс мышц (как Strength Score у Caliber) — тренеру и самому клиенту.
   * Рост за месяц — по тренировкам «тогда» и «сейчас» (цифры тренера в рост не входят:
   * сравниваем одинаково посчитанное).
   */
  app.get('/clients/:id/strength-index', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    const { id } = req.params as { id: string };
    if (!(await canAccessClient(c, id))) return fail('FORBIDDEN', 'нет доступа к другому клиенту');
    const client = await prisma.client.findFirst({ where: { id, tenantId: c.tenantId } });
    if (!client) return fail('CLIENT_NOT_FOUND', 'not found');
    const r = await resolveStrength(c.tenantId, client);
    const bw = r.persona.bodyWeightKg ?? null;
    const sex = r.persona.sex ?? null;
    const now = strengthIndex(r.baselines, bw, sex);
    const monthAgo = await historyBaselines(c.tenantId, id, undefined, new Date(Date.now() - 30 * 86_400_000));
    const trend = strengthIndexTrend(strengthIndex(r.history, bw, sex), strengthIndex(monthAgo, bw, sex));
    return ok({ ...now, trend, bodyWeightKg: bw });
  });

  // тренер вписал цифры: сохраняем как «вписал тренер», null — забыть цифру
  app.put('/clients/:id/strength', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    if (!isCoach(c)) return fail('FORBIDDEN', 'только для тренера');
    const { id } = req.params as { id: string };
    const body = parse(BaselineInputSchema, req.body);
    if (!body) return BAD();
    const client = await prisma.client.findFirst({ where: { id, tenantId: c.tenantId } });
    if (!client) return fail('CLIENT_NOT_FOUND', 'not found');
    const next: Record<string, unknown> = { ...(client.strengthBaselines && typeof client.strengthBaselines === 'object' ? client.strengthBaselines as Record<string, unknown> : {}) };
    const at = new Date().toISOString();
    for (const l of LIFTS as readonly Lift[]) {
      const v = body[l];
      if (v === null) delete next[l];
      else if (typeof v === 'number') next[l] = { kg: Math.round(v * 2) / 2, source: 'coach', at };
    }
    const updated = await prisma.client.update({ where: { id }, data: { strengthBaselines: next as object } });
    return ok(strengthDto(await resolveStrength(c.tenantId, updated)));
  });

  // черновик программы на любой срок — клиенту не сохраняется, пока тренер не нажмёт «Сохранить»
  app.post('/clients/:id/program/ai', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    /* права — ниже, после id: клиент может править свою программу */
    const { id } = req.params as { id: string };
    if (!(await canEditProgram(c, id))) return fail('FORBIDDEN', 'программу ведёт тренер');
    const body = parse(ProgramRequestSchema, req.body);
    if (!body) return BAD();
    const client = await prisma.client.findFirst({ where: { id, tenantId: c.tenantId } });
    if (!client) return fail('CLIENT_NOT_FOUND', 'not found');
    // ИИ по тарифу нет (на «Старте» 0, или месячные закончились) — не ошибка в конце
    // мастера, а программа по правилам с честной пометкой
    const usage = await checkAndCountUsage(c.tenantId, 'ai_workout_gen_count', 'ai_workout_generation_monthly_limit');

    // параметры мастера — на клиенте: в следующий раз он откроется с ними. Поверх
    // прежнего, а не вместо: там же ответы анкеты (темп питания, диета, формат
    // занятий) — раньше каждая генерация программы их стирала
    const { baselines: _b, ...remember } = body;
    const prevQ = (client.questionnaire && typeof client.questionnaire === 'object' ? client.questionnaire : {}) as Record<string, unknown>;
    await prisma.client.update({ where: { id }, data: { questionnaire: { ...prevQ, ...remember } } });

    const meta: AiCallMeta = { noAi: !usage.allowed };
    const draft = await buildProgramDraft(c, client, body, meta);
    if (!usage.allowed) draft.meta.explanation = `${noAiNote(usage.limit)} ${draft.meta.explanation ?? ''}`.trim();
    await prisma.aiRequest.create({
      data: {
        tenantId: c.tenantId, clientId: id, type: 'generate_program', status: 'ok',
        model: meta.model ?? `deterministic(${meta.fallback ?? 'no_key'})`, tokenUsage: meta.usage ?? undefined,
      },
    });
    return ok(draft);
  });

  /**
   * Программа из книги «РОСТ» (@fit/shared/data BOOK_PROGRAMS) → черновик: дни, упражнения,
   * подходы, повторы и отдых — как в книге, веса — от силовых человека (анкета, история).
   * Сохраняет тот же PUT /program, что и мастер, — с расписанием и «живой программой».
   * В книге у каждой программы ссылка t.me/<бот>?startapp=<key> (владелец 02.11.2026).
   */
  app.post('/clients/:id/program/book', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    const { id } = req.params as { id: string };
    if (!(await canEditProgram(c, id))) return fail('FORBIDDEN', 'программу ведёт тренер');
    const body = parse(z.object({ key: z.string().min(1).max(64), baselines: BaselineInputSchema.optional() }), req.body);
    if (!body) return BAD();
    const book = bookProgram(body.key);
    if (!book) return fail('TEMPLATE_NOT_FOUND', 'нет такой программы в книге');
    const client = await prisma.client.findFirst({ where: { id, tenantId: c.tenantId } });
    if (!client) return fail('CLIENT_NOT_FOUND', 'not found');
    const strength = await resolveStrength(c.tenantId, client, body.baselines);
    const rows = new Map((await catalogRows()).map((r) => [r.id, r]));
    // упражнения книги — по id каталога; нет в базе — кураторская замена из данных книги
    const fallback = new Map(book.days.flatMap((d) => d.exercises).filter((x) => x.fb).map((x) => [x.id, x.fb!]));
    const pick = (exId: string) => rows.get(exId) ?? rows.get(fallback.get(exId) ?? '') ?? null;
    const weeks = buildBookWeeks(book, {
      resolve: (exId) => {
        const r = pick(exId);
        return r ? { exerciseId: r.id, name: r.nameRu, mediaId: mediaIdFor(r.id, r.media[0]) } : null;
      },
      weightFor: (exId, reps, rpe, growth) => {
        const r = rows.get(exId);
        const m = r ? loadModelFor(r) : null;
        return m ? workingWeight(m, strength.baselines, reps, rpe, growth) : null;
      },
    });
    const level = book.level;
    const draft: ProgramDraft = {
      templateKey: book.key,
      title: book.title,
      weeks,
      meta: {
        weeks: weeks.length,
        daysPerWeek: weeks[0]?.days.length ?? book.daysPerWeek,
        baselines: strength.baselines,
        source: 'book',
        copiedFrom: `${BOOK_NAME} · ${book.chapter}`,
        level,
        explanation: `Программа из книги «${BOOK_NAME}» (${book.chapter.toLowerCase()}, ${book.who}): упражнения, подходы, повторы и отдых — как в книге. ${bookLoadText(book.load, weeks.length)} Веса на старт посчитаны по силовым из анкеты и тренировок — первые тренировки их уточнят.`,
        warnings: [],
      },
    };
    track('book_program', { userId: c.userId, tenantId: c.tenantId, props: { key: book.key } });
    return ok(draft);
  });

  // сохранить черновик клиенту (заменяет текущую программу)
  app.put('/clients/:id/program', { bodyLimit: PROGRAM_BODY_LIMIT }, async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    /* права — ниже, после id: клиент может править свою программу */
    const { id } = req.params as { id: string };
    if (!(await canEditProgram(c, id))) return fail('FORBIDDEN', 'программу ведёт тренер');
    const body = parse(ProgramDraftSchema, req.body);
    if (!body) return BAD();
    const client = await prisma.client.findFirst({ where: { id, tenantId: c.tenantId }, select: { id: true } });
    if (!client) return fail('CLIENT_NOT_FOUND', 'not found');
    const prev = await prisma.clientProgram.findFirst({ where: { clientId: id, tenantId: c.tenantId }, select: { schedule: true } });
    const byClient = !isCoach(c);
    const p = await prisma.$transaction(async (tx) => {
      await tx.clientProgram.deleteMany({ where: { clientId: id, tenantId: c.tenantId } });
      return tx.clientProgram.create({
        data: { tenantId: c.tenantId, clientId: id, templateKey: body.templateKey, title: body.title, plan: body.weeks, meta: byClient ? { ...body.meta, by: 'client' } : body.meta },
      });
    });
    // клиент составил себе сам — тренеру в Telegram: посмотреть и поправить
    if (byClient) void tellCoachClientProgram(c.tenantId, id, body.title, body.weeks.length).catch(() => undefined);
    // новая программа встаёт в дни, выбранные в мастере (иначе — в прежние), в прежнее время
    await carryScheduleToNewProgram(c.tenantId, id, prev?.schedule, new Date(), (body.meta as { prefs?: { weekdays?: unknown } } | undefined)?.prefs?.weekdays);
    return ok(programDto(await prisma.clientProgram.findUniqueOrThrow({ where: { id: p.id } })));
  });

  /**
   * Старый мастер «программа на месяц» (Ф2.2) — теперь тот же генератор v2 на 4
   * недели, сразу с сохранением. Оставлен для открытых у тренеров старых вкладок.
   */
  app.post('/clients/:id/program/generate', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    if (!isCoach(c)) return fail('FORBIDDEN', 'только для тренера');
    const { id } = req.params as { id: string };
    const q = parse(ProgramQuestionnaireSchema, req.body);
    if (!q) return BAD();
    const client = await prisma.client.findFirst({ where: { id, tenantId: c.tenantId } });
    if (!client) return fail('CLIENT_NOT_FOUND', 'not found');
    const usage = await checkAndCountUsage(c.tenantId, 'ai_workout_gen_count', 'ai_workout_generation_monthly_limit');
    const body: ProgramRequest = {
      weeks: 4, daysPerWeek: Math.min(6, q.daysPerWeek), minutesPerSession: q.minutesPerSession,
      focus: [], baselines: {}, note: q.note, equipment: q.equipment,
      favoriteExerciseIds: q.favoriteExerciseIds, avoidExerciseIds: q.avoidExerciseIds, split: 'auto',
      rest: 'standard', effort: 'standard', tempo: 'controlled', model: 'wave',
    };
    const meta: AiCallMeta = { noAi: !usage.allowed };
    const draft = await buildProgramDraft(c, client, body, meta);
    if (!usage.allowed) draft.meta.explanation = `${noAiNote(usage.limit)} ${draft.meta.explanation ?? ''}`.trim();
    const prev = await prisma.clientProgram.findFirst({ where: { clientId: id, tenantId: c.tenantId }, select: { schedule: true } });
    const p = await prisma.$transaction(async (tx) => {
      await tx.clientProgram.deleteMany({ where: { clientId: id, tenantId: c.tenantId } });
      return tx.clientProgram.create({
        data: { tenantId: c.tenantId, clientId: id, templateKey: draft.templateKey, title: draft.title, plan: draft.weeks, meta: draft.meta },
      });
    });
    await prisma.aiRequest.create({
      data: {
        tenantId: c.tenantId, clientId: id, type: 'generate_program', status: 'ok',
        model: meta.model ?? `deterministic(${meta.fallback ?? 'no_key'})`, tokenUsage: meta.usage ?? undefined,
      },
    });
    await carryScheduleToNewProgram(c.tenantId, id, prev?.schedule);
    return ok(programDto(await prisma.clientProgram.findUniqueOrThrow({ where: { id: p.id } })));
  });

  /**
   * Программа → расписание одной кнопкой: дни недели, время, с тренером или сам.
   * Повторный вызов переставляет: будущие тренировки программы пересоздаются,
   * продолжая с ближайшего несделанного дня (restart — с 1-й недели).
   */
  app.put('/clients/:id/program/schedule', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    /* права — ниже, после id: клиент может править свою программу */
    const { id } = req.params as { id: string };
    if (!(await canEditProgram(c, id))) return fail('FORBIDDEN', 'программу ведёт тренер');
    const body = parse(ProgramScheduleInputSchema, req.body);
    if (!body) return BAD();
    // клиент ставит в расписание только свои самостоятельные тренировки
    if (!isCoach(c)) body.mode = 'self';
    const r = await scheduleProgram(c.tenantId, id, body);
    if ('error' in r) {
      if (r.error === 'WEEKDAYS_MISMATCH') return fail('WEEKDAYS_MISMATCH', `Выберите ${r.perWeek} дн. — по дню на тренировку`);
      return fail(r.error, r.error === 'PROGRAM_NOT_FOUND' ? 'нет активной программы' : 'not found');
    }
    return ok(r);
  });

  /* ---- подстроить идущую программу: новые дни, веса по факту, заметки (domain/program-adapt.ts) ---- */
  const AdaptSchema = z.object({
    weekdays: z.array(z.number().int().min(0).max(6)).min(1).max(7),
    optionalDays: z.array(z.number().int().min(1).max(7)).max(6),
    time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).optional(),
    tz: z.string().max(64).optional(),
    /** какие правки весов принять; нет — все */
    weights: z.array(z.string().max(64)).max(200).optional(),
  });
  async function adaptPreview(tenantId: string, clientId: string, body: z.infer<typeof AdaptSchema>, now = new Date()) {
    const program = await prisma.clientProgram.findFirst({ where: { tenantId, clientId } });
    if (!program) return null;
    const weeks = program.plan as ProgramWeek[];
    const old = program.schedule as { time?: string; tz?: string | null } | null;
    const time = body.time ?? old?.time ?? '18:00';
    const tz = body.tz ?? old?.tz ?? null;
    const weekdays = [...new Set(body.weekdays)];
    const startDate = firstSlotDate(weekdays, time, tz, now);
    const done = await prisma.workout.findMany({
      where: {
        tenantId, clientId, status: 'completed', programWeek: { not: null },
        OR: [{ completedAt: { gte: program.createdAt } }, { source: 'import' }],
      },
      orderBy: { completedAt: 'desc' },
      select: { programWeek: true, programDay: true },
    });
    const ids = [...new Set(weeks.flatMap((w) => w.days.flatMap((d) => d.exercises.map((e) => e.exerciseId))))];
    const [catalog, sets, noted] = await Promise.all([
      prisma.exercise.findMany({ where: { id: { in: ids } }, select: { id: true, muscles: { select: { involvement: true, muscleGroup: { select: { slug: true } } } } } }),
      prisma.workoutSet.findMany({
        where: {
          tenantId, completed: true, actualWeightKg: { gt: 0 }, actualReps: { gt: 0 },
          workoutExercise: { exerciseId: { in: ids }, workout: { clientId, status: 'completed', completedAt: { gte: new Date(now.getTime() - 120 * 86_400_000) } } },
        },
        select: { actualWeightKg: true, actualReps: true, rpe: true, workoutExercise: { select: { exerciseId: true, workoutId: true, workout: { select: { completedAt: true } } } } },
        take: 3000,
      }),
      prisma.workoutExercise.findMany({
        where: { tenantId, exerciseId: { in: ids }, notes: { not: null }, workout: { clientId, status: 'completed' } },
        select: { exerciseId: true, notes: true, exercise: { select: { nameRu: true } }, workout: { select: { completedAt: true } } },
        orderBy: { workout: { completedAt: 'desc' } },
        take: 30,
      }),
    ]);
    const muscles = new Map(catalog.map((e) => [e.id, {
      primary: e.muscles.filter((m) => m.involvement === 'primary').map((m) => m.muscleGroup.slug),
      secondary: e.muscles.filter((m) => m.involvement !== 'primary').map((m) => m.muscleGroup.slug),
    }]));
    // лучший подход каждой тренировки по упражнению, свежие первыми
    const best = new Map<string, AdaptSession>();
    for (const s of sets) {
      const at = s.workoutExercise.workout.completedAt;
      if (!at) continue;
      const key = `${s.workoutExercise.exerciseId}:${s.workoutExercise.workoutId}`;
      const row: AdaptSession = { at: at.toISOString(), weight: Number(s.actualWeightKg), reps: s.actualReps ?? 0, rpe: s.rpe == null ? null : Number(s.rpe) };
      const cur = best.get(key);
      if (!cur || e1rmFromSet(row.weight, row.reps) > e1rmFromSet(cur.weight, cur.reps)) best.set(key, row);
    }
    const history: Record<string, AdaptSession[]> = {};
    for (const [key, row] of best) (history[key.split(':')[0]!] ??= []).push(row);
    for (const list of Object.values(history)) list.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
    const last = done[0];
    const preview = adaptPlan({
      weeks,
      lastDone: last ? { week: last.programWeek!, day: last.programDay! } : null,
      doneDays: [...new Set(done.map((w) => `${w.programWeek}:${w.programDay}`))],
      weekdays, optionalDays: body.optionalDays,
      startWeekday: new Date(`${startDate}T12:00:00Z`).getUTCDay(),
      musclesOf: (id) => muscles.get(id) ?? null,
      history,
      notes: noted.flatMap((n) => (n.notes?.trim() && n.workout.completedAt ? [{ exerciseId: n.exerciseId, name: n.exercise.nameRu, text: n.notes.trim(), at: n.workout.completedAt.toISOString() }] : [])),
      nowMs: now.getTime(),
    });
    return { program, weeks, preview, time, tz, weekdays, startDate };
  }

  app.post('/clients/:id/program/adapt/preview', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    const { id } = req.params as { id: string };
    if (!(await canEditProgram(c, id))) return fail('FORBIDDEN', 'программу ведёт тренер');
    const body = parse(AdaptSchema, req.body);
    if (!body) return BAD();
    const r = await adaptPreview(c.tenantId, id, body);
    return r ? ok(r.preview) : fail('PROGRAM_NOT_FOUND', 'нет активной программы');
  });

  app.post('/clients/:id/program/adapt/apply', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    const { id } = req.params as { id: string };
    if (!(await canEditProgram(c, id))) return fail('FORBIDDEN', 'программу ведёт тренер');
    const body = parse(AdaptSchema, req.body);
    if (!body) return BAD();
    const r = await adaptPreview(c.tenantId, id, body);
    if (!r) return fail('PROGRAM_NOT_FOUND', 'нет активной программы');
    if (!r.preview.ok) return fail('WEEKDAYS_MISMATCH', `Выберите ${r.preview.needDays} дн. — по дню на тренировку`);
    const accepted = body.weights ? r.preview.weights.filter((w) => body.weights!.includes(w.exerciseId)) : r.preview.weights;
    const plan = applyAdapt(r.weeks, r.preview, body.optionalDays, accepted);
    await prisma.clientProgram.update({ where: { id: r.program.id }, data: { plan: plan as object[] } });
    // будущие записи стоят с прежними названиями и порядком: снимаем и ставим заново
    await unscheduleProgram(c.tenantId, id);
    const scheduled = await scheduleProgram(c.tenantId, id, {
      weekdays: r.weekdays, time: r.time, mode: 'self', startDate: r.startDate, tz: r.tz ?? undefined, restart: false,
    });
    if ('error' in scheduled) return fail(scheduled.error, 'не получилось поставить в расписание');
    track('program_adapted', { userId: c.userId, props: { days: r.weekdays.length, weights: accepted.length, warnings: r.preview.warnings.length } });
    return ok({ first: scheduled.first });
  });

  app.post('/clients/:id/program/adapt/ai', { config: { rateLimit: { max: 6, timeWindow: '1 minute' } } }, async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    const { id } = req.params as { id: string };
    if (!(await canEditProgram(c, id))) return fail('FORBIDDEN', 'программу ведёт тренер');
    const body = parse(AdaptSchema, req.body);
    if (!body) return BAD();
    const r = await adaptPreview(c.tenantId, id, body);
    if (!r?.preview.ok) return fail('BAD_REQUEST', 'сначала выбери дни');
    const client = await prisma.client.findFirst({ where: { id, tenantId: c.tenantId }, select: { fullName: true, primaryGoal: true } });
    const usage = await checkAndCountUsage(c.tenantId, 'ai_week_review_count', 'ai_week_review_monthly_limit');
    if (!usage.allowed) return fail('LIMIT_REACHED', `Разборы ИИ на этот месяц закончились (${usage.limit}). Новые — с 1-го числа.`);
    const text = await programAdaptAI({ name: client?.fullName.split(' ')[0] ?? '', goal: client?.primaryGoal ?? null, preview: r.preview });
    if (!text) {
      await refundUsage(c.tenantId, 'ai_week_review_count');
      return fail('AI_UNAVAILABLE', 'ИИ-тренер сейчас недоступен — подсказки выше посчитаны по твоим тренировкам');
    }
    return ok({ text });
  });

  // чем заменить упражнение дня программы — с картинками и пересчитанным весом
  app.get('/clients/:id/program/alternatives', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    if (!isCoach(c)) return fail('FORBIDDEN', 'только для тренера');
    const { id } = req.params as { id: string };
    const q = parse(z.object({
      exerciseId: z.string().min(1).max(64),
      week: z.coerce.number().int().min(1).max(16),
      day: z.coerce.number().int().min(1).max(7),
    }), req.query);
    if (!q) return BAD();
    const r = await exerciseAlternatives(c.tenantId, id, q.exerciseId, q.week, q.day);
    if (!r) return fail('PROGRAM_NOT_FOUND', 'нет такого упражнения в программе');
    return ok(r);
  });

  // чем заменить упражнение в тренировке (программы может не быть). Клиенту тренера тоже:
  // нет тренажёра — заменить на сегодня он может сам; путь под /clients/:id — только своё
  app.get('/clients/:id/workout-alternatives', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    const { id } = req.params as { id: string };
    const q = parse(z.object({
      exerciseId: z.string().min(1).max(64),
      exclude: z.string().max(2000).optional(),
      reps: z.coerce.number().int().min(1).max(300).default(10),
      weightKg: z.coerce.number().min(0).max(1000).optional(),
    }), req.query);
    if (!q) return BAD();
    const exclude = (q.exclude ?? '').split(',').map((x) => x.trim()).filter(Boolean).slice(0, 30);
    const list = await workoutAlternatives(c.tenantId, id, q.exerciseId, exclude, { reps: q.reps, weightKg: q.weightKg || null });
    if (!list) return fail('CLIENT_NOT_FOUND', 'not found');
    return ok({ list });
  });

  // вес для замены, выбранной в базе упражнений: раньше старые веса копировались как есть
  // (присед 100 → «гоблет 100»)
  app.get('/clients/:id/swap-weight', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    const { id } = req.params as { id: string };
    const q = parse(z.object({
      from: z.string().max(64).optional(),
      to: z.string().min(1).max(64),
      reps: z.coerce.number().int().min(1).max(300).default(10),
      weightKg: z.coerce.number().min(0).max(1000).optional(),
    }), req.query);
    if (!q) return BAD();
    const r = await swapWeightFor(c.tenantId, id, q.from ?? null, q.to, { reps: q.reps, weightKg: q.weightKg || null });
    if (!r) return fail('EXERCISE_NOT_FOUND', 'not found');
    return ok(r);
  });

  // заменить упражнение во всех неделях (в этом дне или везде)
  app.post('/clients/:id/program/swap', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    /* права — ниже, после id: клиент может править свою программу */
    const { id } = req.params as { id: string };
    if (!(await canEditProgram(c, id))) return fail('FORBIDDEN', 'программу ведёт тренер');
    const body = parse(z.object({
      fromExerciseId: z.string().min(1).max(64),
      toExerciseId: z.string().min(1).max(64),
      day: z.number().int().min(1).max(7),
      scope: z.enum(['day', 'all']),
    }), req.body);
    if (!body || body.fromExerciseId === body.toExerciseId) return BAD();
    const r = await swapProgramExercise(c.tenantId, id, body);
    if (r.error !== undefined) {
      return fail(r.error, r.error === 'EXERCISE_NOT_FOUND' ? 'упражнение не найдено' : r.error === 'ALREADY_IN_DAY' ? 'это упражнение уже есть в дне' : 'нечего заменять');
    }
    return ok({ ...programDto(r.program), replaced: r.replaced });
  });

  // добавить упражнение в день программы: в этой неделе или во всех с неё
  app.post('/clients/:id/program/add-exercise', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    if (!isCoach(c)) return fail('FORBIDDEN', 'только для тренера');
    const { id } = req.params as { id: string };
    const body = parse(z.object({
      exerciseId: z.string().min(1).max(64),
      week: z.number().int().min(1).max(16),
      day: z.number().int().min(1).max(7),
      scope: z.enum(['week', 'forward']),
    }), req.body);
    if (!body) return BAD();
    const r = await addProgramExercise(c.tenantId, id, body);
    if (r.error !== undefined) {
      return fail(r.error, r.error === 'EXERCISE_NOT_FOUND' ? 'упражнение не найдено' : r.error === 'ALREADY_IN_DAY' ? 'это упражнение уже есть в дне' : r.error === 'DAY_NOT_FOUND' ? 'нет такого дня' : 'нет активной программы');
    }
    return ok({ ...programDto(r.program), added: r.added, exercise: r.exercise });
  });

  app.delete('/clients/:id/program/schedule', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    /* права — ниже, после id: клиент может править свою программу */
    const { id } = req.params as { id: string };
    if (!(await canEditProgram(c, id))) return fail('FORBIDDEN', 'программу ведёт тренер');
    const client = await prisma.client.findFirst({ where: { id, tenantId: c.tenantId }, select: { id: true } });
    if (!client) return fail('CLIENT_NOT_FOUND', 'not found');
    return ok({ removed: await unscheduleProgram(c.tenantId, id) });
  });
}
