import { isDeloadWeek, liveRunning, searchExercises as searchExercisesFuzzy, workoutPrint, workoutReportExtras } from '@fit/domain';
import type { Api, StartedWorkout } from './types.js';
import { useApp } from '../store/app.js';
import {
  EXERCISES, BASE_WEIGHTS, EXERCISE_ALIASES, PLANS, MUSCLE_GROUPS, isCoreExercise, isCommonExercise, popularRank,
  DEMO_CLIENTS, DEMO_CONSTRAINTS, DEMO_RECENT, DEMO_MEASUREMENTS, DEMO_NUTRITION,
  DEMO_PROGRESS, buildReadiness, DEMO_READINESS, waterGoalGlasses,
} from '@fit/shared/data';
import type {
  Client, ClientConstraint, Workout, WorkoutExercise, BodyMeasurement, Exercise,
  MuscleReadiness, GenerateWorkoutRequest, GeneratedWorkout, GeneratedPlan, ParsedWorkout, Session,
  TrainingPackage, WorkoutTemplate, WorkoutReport, WorkoutSummary, MuscleSlug,
} from '@fit/shared';
import {
  e1rm, averageReadiness, suggestWeight, exerciseCount, isFatiguedForGen, workoutPrescription, isCompoundMovement, DEFAULT_SET_SCHEME, caloriesBurned,
  buildProgram, buildAchievements, habitRecoveryFactor, habitBoostPct, xpTotal, levelFromXp, sortForCatalog, analyzeWorkout, type StrengthProfile,
  LIFTS, completeBaselines, mergeBaselines, baselinesFromText, loadModelFor, workingWeight, swapLoad, isGymDependent, e1rmFromSet, usableForBaseline,
  computeMomentum, type MomentumWorkout, liftTrends, mealSlotAt, frequentFoods, estimate1rm, exerciseTrend, goalFromText,
  buildMicrocycle, expandProgram, splitForWeekdays, balanceWeeklyVolume, emphasisMuscles, splitFor, splitFrequency, deloadEvery, SPLIT_RU, type PartialBaselines, type Baselines, type LoadModel,
  programBias, refineMuscles, muscleShares, programVolumeRows, dailyStreak, softenForGuard, normMuscle, pickIsolationFor, exercisesForMinutes,
  parseImport, looksLikeTable, indexCatalog, matchCatalog, slangList, buildImportedProgram, describeDays,
  type ImportParsed, type ImportProgramDay,
  checkinAdjust, roundToPlate,
  reportRulesDraft, weekStartOf, strengthIndex, strengthIndexTrend, comparable, type Lift,
  isPeriod, periodEnd,
} from '@fit/domain';
import { xdbEnabled, xdbGifUrl } from '../lib/exerciseArt.js';
import { PROGRAM_TEMPLATES, resolveMuscleSplit, CURATED_TECHNIQUE, PLAN_LIMITS, bookProgram, BOOK_NAME } from '@fit/shared/data';

/** В БД техника хранится строкой ExerciseTechniqueMedia — тут её нет, подставляем то же,
 *  чем сид наполняет прод, чтобы демо-режим не расходился с реальными данными. */
function withTechnique(e: Exercise): Exercise {
  const t = CURATED_TECHNIQUE[e.id];
  if (!t) return e;
  return { ...e, techniqueRu: t.steps.join(' '), techniqueJson: t };
}
import type { WeeklyReportDto, WeeklyReportAnswersDto } from '@fit/shared';
import type { ClientProgram, ProgramWeek, ProgramExercise, ClientNote, MeasurementZone, BaselineInput, StrengthInfo, ProgramDraft, ProgramRequestInput, ProgramSchedule, ProgramScheduleInput, ProgramSession, Availability, BookingDay } from '@fit/shared';
import { ProgramRequestSchema, isTimedExercise, timedSeconds } from '@fit/shared';
import { DEFAULT_MEASUREMENT_ZONES, SELF_TENANT } from '@fit/shared';
import { storageGet, storageSet, storageRemove } from '../lib/storage.js';
import { guardedParts, riskyForParts, buildBookWeeks, bookLoadText } from '@fit/domain';
import { adaptProgram as adaptProgramPlan, applyAdapt } from '@fit/domain';

/** Назначенные клиенту тренировки в мок-режиме (в памяти). */
const assigned: Record<string, import('@fit/shared').AssignedWorkout[]> = {};

/** Зоны замеров, настроенные тренером в мок-режиме (в памяти). */
const measurementZones: Record<string, MeasurementZone[]> = {};

const delay = (ms = 220) => new Promise((r) => setTimeout(r, ms));
const uid = (p: string) => `${p}_${Math.random().toString(36).slice(2, 9)}`;

/* ---- mutable in-memory state (seeded from shared demo data) ---- */
/**
 * Клиенты, добавленные в мок-режиме, переживают перезагрузку: раньше они жили только
 * в памяти и «пропадали» при обновлении страницы — это выглядело как баг добавления,
 * хотя в live-режиме клиент честно пишется в базу.
 */
const ADDED_KEY = 'fit.mock.clients';
function loadAddedClients(): Client[] {
  try {
    const raw = localStorage.getItem(ADDED_KEY);
    return raw ? (JSON.parse(raw) as Client[]) : [];
  } catch {
    return [];
  }
}
function saveAddedClients(list: Client[]) {
  try {
    localStorage.setItem(ADDED_KEY, JSON.stringify(list.filter((c) => !DEMO_CLIENTS.some((d) => d.id === c.id))));
  } catch { /* приватный режим браузера — просто не сохраняем */ }
}

/** Демо: у Анны день рождения сегодня, у Михаила — через 3 дня, чтобы было видно напоминание. */
function demoBirthday(id: string): string | null {
  const shift = id === 'cl_anna' ? 0 : id === 'cl_mikhail' ? 3 : null;
  if (shift == null) return null;
  const d = new Date(Date.now() + shift * 86_400_000);
  const year = id === 'cl_anna' ? 1997 : 1991;
  return `${year}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const clients: Client[] = [
  ...loadAddedClients(),
  ...DEMO_CLIENTS.map((c) => ({
    ...c,
    avgReadiness: averageReadiness(buildReadiness(c.id).map((r) => r.score)),
    birthDate: c.birthDate ?? demoBirthday(c.id),
    // демо: Дмитрий в отпуске — в списке вместо «16 дн. без тренировок» видна пауза
    pause: c.id === 'cl_dmitry' ? { reason: 'vacation' as const, until: new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10) } : null,
  })),
];
// анкета демо-клиента — чтобы тренер в демо видел, как она выглядит в карточке
{
  const mk = clients.find((c) => c.id === 'cl_mikhail');
  if (mk && !mk.anketa) {
    mk.anketa = { focus: ['Спина', 'Плечи'], avoidExerciseIds: ['ex_deadlift'], trainTime: 'evening', nutritionMode: 'photo', pace: 'moderate', diet: ['Без лактозы'], motivation: ['progress', 'reminders'] };
  }
}
const constraints: Record<string, ClientConstraint[]> = {};
for (const [cid, list] of Object.entries(DEMO_CONSTRAINTS)) {
  constraints[cid] = list.map((c) => ({ id: uid('con'), active: true, ...c } as ClientConstraint));
}
const measurements: Record<string, BodyMeasurement[]> = JSON.parse(JSON.stringify(DEMO_MEASUREMENTS));
// Анна взвешивается и раньше двух недель ниже: в демо считается реальный расход
for (const [ago, kg] of [[26, 63.1], [23, 63.2], [20, 62.8], [17, 62.9], [15, 62.6]] as const) {
  measurements.cl_anna!.unshift({ id: `m_w${ago}`, measuredAt: new Date(Date.now() - ago * 86_400_000).toISOString(), weightKg: kg } as BodyMeasurement);
}
// утренние взвешивания Анны за две недели — чтобы в «Весе тела» было среднее, разница и кривая
{
  const anna = (measurements.cl_anna ??= []);
  const kg = [62.4, 62.1, 62.6, 62.2, 61.9, 62.3, 62.0, 61.8, 61.6, 61.9, 61.5];
  const daysAgo = [13, 12, 10, 9, 8, 6, 5, 4, 2, 1, 0];
  daysAgo.forEach((d, i) => anna.unshift({ id: `m_bw_${d}`, measuredAt: new Date(Date.now() - d * 86_400_000).toISOString(), weightKg: kg[i]! }));
  anna.sort((x, y) => y.measuredAt.localeCompare(x.measuredAt));
}
const workouts: Record<string, Workout> = {};
/** последнее действие идущей тренировки — приходит фоновой отправкой (syncWorkout), как lastActiveAt на сервере */
const mockLastActive: Record<string, number> = {};
/**
 * Одна идущая тренировка на клиента, как на сервере (workout-run.ts): идущая — с простоем меньше 3 часов.
 * Между вкладками мок этого не видит (у каждой своя память), но поведение экранов то же.
 */
function liveWorkoutOf(clientId: string, exceptId?: string): Workout | null {
  const now = Date.now();
  return Object.values(workouts)
    .filter((w) => w.clientId === clientId && w.status === 'in_progress' && w.id !== exceptId && w.startedAt)
    .sort((a, b) => Date.parse(b.startedAt!) - Date.parse(a.startedAt!))
    .find((w) => liveRunning({ startedAtMs: Date.parse(w.startedAt!), lastActiveAtMs: mockLastActive[w.id] ?? null, nowMs: now })) ?? null;
}
function resumedOf(w: Workout): StartedWorkout {
  return { ...w, resumed: true, lastActiveAt: mockLastActive[w.id] != null ? new Date(mockLastActive[w.id]!).toISOString() : null };
}
/** сколько шла тренировка без простоя — прислал экран при завершении */
const mockActiveSec: Record<string, number> = {};
/* заметки к упражнениям прошлых тренировок в демо: у Анны к жиму — как в просьбе владельца */
const mockExerciseNotes: Array<{ id: string; clientId: string; exerciseId: string; workoutId: string; date: string; text: string }> = [
  { id: 'exn_demo1', clientId: 'cl_anna', exerciseId: 'ex_bench_press', workoutId: 'w_demo_past1', date: new Date(Date.now() - 5 * 86_400_000).toLocaleDateString('en-CA'), text: 'Ставила ноги на скамью — так спина не отрывается' },
  { id: 'exn_demo2', clientId: 'cl_anna', exerciseId: 'ex_lat_pulldown', workoutId: 'w_demo_past1', date: new Date(Date.now() - 5 * 86_400_000).toLocaleDateString('en-CA'), text: 'Делала с зелёной резинкой, сиденье на 4' },
];
const workoutStartedAt: Record<string, number> = {};
const favoriteExerciseIds = new Set<string>();

/* ---- training packages (demo: у Анны заканчивается — тёплый повод продлить) ---- */
const packages: TrainingPackage[] = [
  { id: 'pkg_anna', clientId: 'cl_anna', totalSessions: 10, usedSessions: 8, priceRub: 25000, status: 'active', autoDeduct: true, purchasedAt: '2026-06-05', note: null },
  { id: 'pkg_mikhail', clientId: 'cl_mikhail', totalSessions: 10, usedSessions: 3, priceRub: 25000, status: 'active', autoDeduct: true, purchasedAt: '2026-06-20', note: null },
];

/* ---- monthly client programs ---- */
const programs: Record<string, ClientProgram> = {};
/** Какой день программы тренировка закрывает — для «следующей по порядку» при плавающем графике. */
const workoutProgramDay: Record<string, { week: number; day: number }> = {};
/** тренировки программы в расписании (мок): как Workout planned + programWeek/programDay в live */
const programSessions: Record<string, (ProgramSession & { title: string })[]> = {};
/** демо пропущенной тренировки (?missed=1) — добавлена этому клиенту */
const mockMissedSeeded = new Set<string>();

const p2 = (n: number) => String(n).padStart(2, '0');
const ymd = (d: Date) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;

/** Раскладка дней программы по выбранным дням недели — та же, что на сервере (program-schedule.ts). */
function mockSchedule(clientId: string, input: ProgramScheduleInput): import('./types.js').ProgramScheduleResult {
  const prog = programs[clientId];
  if (!prog) throw new Error('PROGRAM_NOT_FOUND');
  const perWeek = prog.weeks[0]?.days.length ?? 0;
  if (input.weekdays.length !== perWeek) throw new Error('WEEKDAYS_MISMATCH');
  const now = Date.now();
  const list = programSessions[clientId] ?? [];
  const future = list.filter((s) => Date.parse(s.scheduledAt) >= now);
  const from = !input.restart && future[0] ? { week: future[0].week, day: future[0].day } : { week: 1, day: 1 };
  const days: { week: number; day: number }[] = [];
  for (const w of prog.weeks) w.days.forEach((_, i) => { if (w.week > from.week || (w.week === from.week && i + 1 >= from.day)) days.push({ week: w.week, day: i + 1 }); });
  const want = new Set(input.weekdays);
  const cursor = new Date(`${input.startDate}T00:00`);
  const fresh: (ProgramSession & { title: string })[] = [];
  const mode = input.mode === 'self' ? 'online' as const : 'inperson' as const;
  for (let guard = 0; fresh.length < days.length && guard < 7 * 120; guard++, cursor.setDate(cursor.getDate() + 1)) {
    if (!want.has(cursor.getDay())) continue;
    const at = new Date(`${ymd(cursor)}T${input.time}`);
    if (at.getTime() <= now) continue;
    const d = days[fresh.length]!;
    const title = `${prog.weeks.find((w) => w.week === d.week)?.days[d.day - 1]?.title ?? 'Тренировка'} · нед. ${d.week}`;
    fresh.push({ id: uid('ps'), week: d.week, day: d.day, scheduledAt: at.toISOString(), mode, title });
  }
  const removed = future.length;
  const futureIds = new Set(future.map((s) => s.id));
  programSessions[clientId] = [...list.filter((s) => !futureIds.has(s.id)), ...fresh];
  // очные — в расписание тренера (как в live: самостоятельные туда не попадают)
  for (let i = schedule.length - 1; i >= 0; i--) if (futureIds.has(schedule[i]!.id)) schedule.splice(i, 1);
  const clientName = clients.find((c) => c.id === clientId)?.fullName ?? 'Клиент';
  if (mode === 'inperson') for (const s of fresh) schedule.push({ id: s.id, clientId, clientName, title: s.title, scheduledAt: s.scheduledAt, clientResponse: null });
  const sched: ProgramSchedule = {
    weekdays: [...input.weekdays].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7)),
    time: input.time, mode: input.mode, startDate: input.startDate,
  };
  prog.schedule = sched;
  return { created: fresh.length, removed, first: fresh[0]?.scheduledAt ?? null, last: fresh[fresh.length - 1]?.scheduledAt ?? null, schedule: sched };
}

function mockUnschedule(clientId: string): number {
  const now = Date.now();
  const list = programSessions[clientId] ?? [];
  const future = new Set(list.filter((s) => Date.parse(s.scheduledAt) >= now).map((s) => s.id));
  programSessions[clientId] = list.filter((s) => !future.has(s.id));
  for (let i = schedule.length - 1; i >= 0; i--) if (future.has(schedule[i]!.id)) schedule.splice(i, 1);
  if (programs[clientId]) programs[clientId]!.schedule = null;
  return future.size;
}

/* ---- самозапись (мок): рабочие часы тренера и окна на 2 недели, по часам устройства ---- */
let availability: Availability = {
  enabled: true,
  days: {
    '0': null, '1': { from: '09:00', to: '21:00' }, '2': { from: '09:00', to: '21:00' }, '3': { from: '09:00', to: '21:00' },
    '4': { from: '09:00', to: '21:00' }, '5': { from: '09:00', to: '21:00' }, '6': { from: '10:00', to: '14:00' },
  },
  slotMinutes: 60,
  minNoticeHours: 12,
};
function mockFreeSlots(): BookingDay[] {
  const out: BookingDay[] = [];
  const now = Date.now();
  const len = availability.slotMinutes * 60_000;
  const busy = schedule.map((s) => Date.parse(s.scheduledAt));
  for (let i = 0; i < 14; i++) {
    const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() + i);
    const win = availability.days[String(d.getDay()) as keyof Availability['days']];
    if (!win) continue;
    const toM = (x: string) => Number(x.slice(0, 2)) * 60 + Number(x.slice(3, 5));
    const slots: string[] = [];
    for (let m = toM(win.from); m + availability.slotMinutes <= toM(win.to); m += availability.slotMinutes) {
      const at = new Date(d); at.setMinutes(m);
      if (at.getTime() < now + availability.minNoticeHours * 3_600_000) continue;
      if (busy.some((b) => at.getTime() < b + len && b < at.getTime() + len)) continue;
      slots.push(`${p2(Math.floor(m / 60))}:${p2(m % 60)}`);
    }
    if (slots.length) out.push({ date: ymd(d), slots });
  }
  return out;
}

/** Не для силовой программы — как NOT_FOR_PROGRAMS на сервере. */
const NOT_FOR_PROGRAMS_MOCK = new Set(['stretch', 'smr', 'cardio', 'plyo', 'olympic', 'strongman']);

/** Вес замены — как на сервере: от силовых программы под то же RPE, иначе пропорция базовых весов. */
function mockSwapWeight(
  prog: ClientProgram, to: Exercise, from: Exercise | null,
  ex: { reps: number; targetRpe?: number | null; weightKg: number | null }, m: LoadModel | null,
): number | null {
  if (!m) return null;
  const b = prog.meta?.baselines as Record<string, { kg: number }> | undefined;
  if (b && ex.targetRpe != null && LIFTS.every((l) => b[l]?.kg)) {
    const base = Object.fromEntries(LIFTS.map((l) => [l, { kg: b[l]!.kg, source: 'coach' }])) as Baselines;
    return workingWeight(m, base, ex.reps, ex.targetRpe);
  }
  const toBase = BASE_WEIGHTS[to.id] ?? 20;
  const fromBase = from ? BASE_WEIGHTS[from.id] ?? (loadModelFor(from) ? 20 : 0) : 0;
  return ex.weightKg && fromBase > 0 ? Math.round((ex.weightKg * toBase) / fromBase / 2.5) * 2.5 : toBase;
}

/** Новая программа встаёт в прежнее расписание, если сходится число тренировок в неделю. */
function mockCarrySchedule(clientId: string, prev: ProgramSchedule | null | undefined, chosen?: number[]) {
  if (prev) {
    // дни из мастера новой программы важнее прежних (как на сервере, 19.10.2026)
    if (chosen?.length) {
      try { mockSchedule(clientId, { ...prev, weekdays: chosen, startDate: ymd(new Date()), restart: true }); return; } catch { /* не подошли — прежние */ }
    }
    try { mockSchedule(clientId, { ...prev, startDate: ymd(new Date()), restart: true }); return; } catch { /* не сошлось — снимаем */ }
  }
  mockUnschedule(clientId);
}

/* ---- кастомные видео (мок: object URL) ---- */
const customVideos: Record<string, string> = {};
let myAvatar: string | null = null;

/* ---- фото-прогресс (мок: object URL загруженного файла) ---- */
const progressPhotos: Record<string, import('./types.js').ProgressPhoto[]> = {};

/* ---- видео к подходу (мок: object URL) ---- */
const setVideos: Record<string, import('./types.js').SetVideo[]> = {};

/* ---- ежедневное самочувствие (мок) ---- */
function todayKey(): string {
  return new Date().toISOString().slice(0, 10);
}
/* Демо: Михаил сегодня плохо спал — его тренировка по плану стартует с поправкой весов
   («Сегодня легче: веса −5 %»), а в карточке видно «обратите внимание». */
const checkIns: Record<string, import('./types.js').DailyCheckInHistory[]> = {
  cl_mikhail: [{ date: todayKey(), sleepQuality: 2, soreness: 4, energy: 3, note: null }],
};

/* ---- дневник питания (мок: записи по дням; сегодня — демо-день) ---- */
type NutritionMeal = import('@fit/shared').NutritionDay['meals'][number];
type MockFood = NutritionMeal & { date: string };
const foodLog: Record<string, MockFood[]> = {};
function localDay(offset = 0): string {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return d.toLocaleDateString('en-CA');
}
// у демо-приёмов нет Б/Ж/У — раскладываем калории в типичной пропорции 28/28/44
const withMacros = (kcal: number) => ({ protein: Math.round((kcal * 0.28) / 4), fat: Math.round((kcal * 0.28) / 9), carbs: Math.round((kcal * 0.44) / 4) });
function foodLogOf(clientId: string): MockFood[] {
  if (!foodLog[clientId]) {
    const base = DEMO_NUTRITION[clientId] ?? DEMO_NUTRITION.cl_anna!;
    const today = localDay();
    const seeded: MockFood[] = base.meals.map((m, i) => ({
      ...withMacros(m.kcal), ...m, meal: m.meal ?? mealSlotAt(Number(m.time.slice(0, 2))), date: today,
      // у Анны обед записан по фото — чтобы в демо было видно тарелку и комментарий тренера
      ...(clientId === 'cl_anna' && i === 1 ? { source: 'photo' as const, photoId: 'ph_demo_lunch', grams: 350 } : {}),
    }));
    // прошлые дни — чтобы в демо ожила полоска недели; один день пропущен, как в жизни
    const past: MockFood[] = [[-1, 0.96], [-2, 1.07], [-3, 0.84], [-5, 1.0], [-6, 0.91]].flatMap(([off, k]) => {
      const total = Math.round(base.targetKcal * k!);
      return ([['breakfast', 'Каша с ягодами', '08:40', 0.25], ['lunch', 'Суп и второе', '13:20', 0.4], ['dinner', 'Рыба с овощами', '19:30', 0.35]] as const)
        .map(([meal, name, time, share]) => {
          const kcal = Math.round(total * share);
          return { id: uid('meal'), name, kcal, time, meal, date: localDay(off!), source: 'manual' as const, ...withMacros(kcal) };
        });
    });
    foodLog[clientId] = [...past, ...seeded];
  }
  return foodLog[clientId]!;
}
function nutritionDay(clientId: string, date?: string): import('@fit/shared').NutritionDay {
  const base = DEMO_NUTRITION[clientId] ?? DEMO_NUTRITION.cl_anna!;
  const day = date ?? localDay();
  const log = foodLogOf(clientId);
  const meals: NutritionMeal[] = log.filter((m) => m.date === day).map(({ date: _d, ...m }) => m);
  const sum = (f: (m: NutritionMeal) => number) => meals.reduce((t, m) => t + f(m), 0);
  const kcalOn = (d: string) => log.filter((m) => m.date === d).reduce((t, m) => t + m.kcal, 0);
  const at = new Date(`${day}T12:00:00`);
  const t = mockDayTargets(clientId);
  return {
    date: day,
    targetKcal: t.kcal,
    targetsSource: t.source,
    autoTargets: t.auto,
    consumedKcal: sum((m) => m.kcal),
    protein: { current: sum((m) => m.protein ?? 0), target: t.protein },
    fat: { current: sum((m) => m.fat ?? 0), target: t.fat },
    carbs: { current: sum((m) => m.carbs ?? 0), target: t.carbs },
    meals,
    week: Array.from({ length: 7 }, (_, i) => {
      const d = new Date(at);
      d.setDate(d.getDate() + i - 6);
      const iso = d.toLocaleDateString('en-CA');
      return { date: iso, kcal: kcalOn(iso) };
    }),
    photos: [...new Set(meals.map((m) => m.photoId).filter((p): p is string => !!p && !!mealPhotos[p]))].map((id) => ({ id, fileId: mealPhotos[id]! })),
    comments: [...(mealComments[clientId]?.[day] ?? [])],
    water: { glasses: mockWater[clientId]?.[day] ?? 0, goal: waterGoalGlasses(weightOf(clientId)) },
    reminders: mockFoodReminders[clientId] ?? true,
  };
}
/**
 * Фото тарелок в демо. Настоящих фото еды у демо нет — рисуем тарелку сами (SVG),
 * чужие снимки брать нельзя. Сфотографированное в демо живёт как blob: до перезагрузки.
 */
const DEMO_PLATE = `data:image/svg+xml;utf8,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120"><rect width="120" height="120" fill="#d9cdb8"/>' +
  '<circle cx="60" cy="60" r="48" fill="#f7f4ee"/><circle cx="60" cy="60" r="38" fill="#fffdf8"/>' +
  '<ellipse cx="46" cy="58" rx="20" ry="16" fill="#efe6cf"/><ellipse cx="74" cy="52" rx="16" ry="11" fill="#d99a5b"/>' +
  '<circle cx="72" cy="74" r="7" fill="#6aa84f"/><circle cx="82" cy="70" r="6" fill="#93c47d"/></svg>',
)}`;
const mealPhotos: Record<string, string> = { ph_demo_lunch: DEMO_PLATE };
const mealComments: Record<string, Record<string, Array<{ meal: import('@fit/shared').MealSlot; text: string; at: string }>>> = {
  cl_anna: { [localDay()]: [{ meal: 'lunch', text: 'Хороший обед 👍 Добавь горсть овощей — клетчатки маловато.', at: new Date().toISOString() }] },
};
const mockWater: Record<string, Record<string, number>> = { cl_anna: { [localDay()]: 5 } };
const mockFoodReminders: Record<string, boolean> = {};
const weightOf = (clientId: string) => clients.find((c) => c.id === clientId)?.currentWeightKg ?? null;

/** Демо-распознавание: сколько осталось в месяце, как на сервере. */
let foodAiLeft = 120;
const nowTime = () => new Date().toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
/** Подходы по мышцам за 4 недели (демо): у Анны недобор спины, у Михаила жимов больше, чем тяг. */
const DEMO_MUSCLE_WEEKS: Record<string, Array<Record<string, number>>> = {
  cl_anna: [
    { chest: 10, back: 6, quads: 12, hamstrings: 7, glutes: 11, side_delts: 7, rear_delts: 6, biceps: 6, triceps: 7, calves: 6, front_delts: 5 },
    { chest: 11, back: 7, quads: 11, hamstrings: 8, glutes: 10, side_delts: 6, rear_delts: 7, biceps: 7, triceps: 6, calves: 6, front_delts: 5.5 },
    { chest: 10, back: 5, quads: 13, hamstrings: 7, glutes: 12, side_delts: 8, rear_delts: 6, biceps: 6, triceps: 7, calves: 7, front_delts: 5 },
    { chest: 12, back: 6, quads: 12, hamstrings: 8, glutes: 11, side_delts: 7, rear_delts: 6, biceps: 7, triceps: 8, calves: 6, front_delts: 6 },
  ],
  cl_mikhail: [
    {},
    {},
    { chest: 18, back: 8, quads: 14, hamstrings: 5, triceps: 11, front_delts: 9, biceps: 4 },
    { chest: 20, back: 9, quads: 15, hamstrings: 6, triceps: 12, front_delts: 10, biceps: 5 },
  ],
};
/** Сохранённый AI-план питания (мок: в памяти, последний на клиента). */
const savedNutritionPlans: Record<string, import('@fit/shared').SavedNutritionPlan> = {};
/** Нормы от тренера (демо): поверх нормы по анкете, как на сервере. */
const mockTargets: Record<string, { kcal: number; protein: number; fat: number; carbs: number }> = {};
function mockDayTargets(clientId: string) {
  const base = DEMO_NUTRITION[clientId] ?? DEMO_NUTRITION.cl_anna!;
  const auto = { kcal: base.targetKcal, protein: base.protein.target, fat: base.fat.target, carbs: base.carbs.target };
  const ov = mockTargets[clientId];
  return { ...(ov ?? auto), source: ov ? 'coach' as const : 'auto' as const, auto };
}

/* ---- расписание (мок: in-memory planned-сессии) ----
   Две записи на сегодня — чтобы в демо был виден блок «Сегодня» на главной,
   шторка «Кого тренируем?» и отметки ответов клиентов («Приду / Перенести»). */
function todayAt(hours: number): string {
  const d = new Date();
  d.setHours(Math.min(23, Math.max(d.getHours() + hours, 8)), 0, 0, 0);
  return d.toISOString();
}
/** «Добить: …» (демо): несделанные подходы по id назначенной тренировки. */
const mockCarry: Record<string, import('@fit/shared').WorkoutExercise[]> = {};
/** Поправка весов на самочувствие (демо): исходные и сниженные веса по id подхода. */
const mockLoadAdjust: Record<string, { original: Record<string, number>; adjusted: Record<string, number> }> = {};
const schedule: import('./types.js').ScheduledSession[] = [
  { id: 'sch_demo1', clientId: 'cl_anna', clientName: 'Анна Соколова', title: 'Верх тела', scheduledAt: todayAt(1), clientResponse: 'confirmed' },
  { id: 'sch_demo2', clientId: 'cl_mikhail', clientName: 'Михаил Орлов', title: 'Тренировка', scheduledAt: todayAt(3), clientResponse: null },
];
/* Неделя в демо — чтобы сетка расписания была похожа на настоящую: записи на
   ближайшие дни и проведённые тренировки на прошедших днях этой недели. */
const DEMO_NAMES: Record<string, string> = { cl_anna: 'Анна Соколова', cl_mikhail: 'Михаил Орлов', cl_dmitry: 'Дмитрий Кузнецов' };
const DEMO_WEEK: Array<[number, number, string, string]> = [
  [1, 9, 'cl_dmitry', 'Ноги'], [1, 18, 'cl_anna', 'Низ тела'], [2, 19, 'cl_mikhail', 'Спина'], [3, 8, 'cl_anna', 'Верх тела'],
  [3, 17, 'cl_dmitry', 'Грудь и плечи'], [3, 20, 'cl_mikhail', 'Ноги'], [4, 18, 'cl_anna', 'Всё тело'], [5, 11, 'cl_mikhail', 'Руки'],
];
for (const [inDays, hour, clientId, title] of DEMO_WEEK) {
  const d = new Date(); d.setDate(d.getDate() + inDays); d.setHours(hour, 0, 0, 0);
  schedule.push({ id: `sch_week${inDays}_${hour}`, clientId, clientName: DEMO_NAMES[clientId]!, title, scheduledAt: d.toISOString(), clientResponse: inDays === 1 && hour === 9 ? 'confirmed' : null });
}
/** Проведённые на прошедших днях недели (с понедельника по вчера) — для сетки «вся неделя». */
function demoDoneSince(from: string): import('./types.js').ScheduledSession[] {
  const out: import('./types.js').ScheduledSession[] = [];
  const day = new Date(`${from}T12:00:00`);
  const today = new Date(); today.setHours(0, 0, 0, 0);
  for (let i = 0; day < today && i < 7; i++, day.setDate(day.getDate() + 1)) {
    const slots: Array<[number, string]> = i % 2 ? [[19, 'cl_mikhail']] : [[10, 'cl_dmitry'], [18, 'cl_anna']];
    for (const [hour, clientId] of slots) {
      const at = new Date(day); at.setHours(hour, 0, 0, 0);
      out.push({ id: `sch_done${i}_${hour}`, clientId, clientName: DEMO_NAMES[clientId]!, title: 'Тренировка', scheduledAt: at.toISOString(), clientResponse: null, status: 'done' });
    }
  }
  return out;
}
// «Режим дня» в демо: вчера и позавчера кое-что отмечено — видно серию
const mockHabitDays: Record<string, Record<string, string[]>> = {
  cl_anna: {
    [new Date(Date.now() - 86_400_000).toISOString().slice(0, 10)]: ['sleep', 'protein', 'water'],
    [new Date(Date.now() - 2 * 86_400_000).toISOString().slice(0, 10)]: ['sleep', 'protein', 'steps', 'noalc'],
  },
};
const mockHabitsConfig: Record<string, import('@fit/shared/data').HabitsConfig> = {};

/* ИИ-тренер в демо: заготовленные ответы по ключевым словам — без сети и без трат */
/** Переписка с тренером в демо: пара сообщений — экран чата не пустой. */
/** Тариф в демо: тренер на пробном Pro 25 — видно и тарифы, и пробный период. */
type MockSub = { planCode: import('@fit/shared').PlanCode; status: string; end: string; cancel: boolean; card?: string | null };
/** Демо-тренер — на пробном Pro 25; демо «сам» — бесплатно, пока не оформит Setly Pro. */
const mockSub: MockSub = {
  planCode: 'pro25', status: 'trialing', end: new Date(Date.now() + 9 * 86_400_000).toISOString().slice(0, 10), cancel: false,
};
const mockSelfSub: MockSub = { planCode: 'self_free', status: 'free', end: '—', cancel: false };
/** Демо — согласие уже дано; ?consent=ask — показать, как его спрашиваем. */
let mockConsentAt: string | null = new URLSearchParams(window.location.search).get('consent') === 'ask' ? null : '2026-10-01T09:00:00.000Z';
const subFor = () => (useApp.getState().session?.tenant.type === 'self' ? mockSelfSub : mockSub);
/** демо листа ожидания Pro: ?waitlisted=1 — уже записан */
let mockWaitlisted = new URLSearchParams(window.location.search).has('waitlisted');
let mockWeekAi: { text: string; at: string } | null = null;

/** Рецепты тренера в демо: один, чтобы раздел «От тренера» был виден. */
const mockCoachRecipes: import('./types.js').CoachRecipe[] = [
  { id: 'cr_demo', title: 'Курица с булгуром и овощами', meals: ['lunch', 'dinner'], minutes: 25, servings: 2,
    items: [['chicken_breast', 300], ['bulgur', 140], ['bell_pepper', 150], ['olive_oil', 10]],
    steps: ['Отвари булгур 15 минут.', 'Обжарь курицу кусочками 6–7 минут.', 'Добавь перец, прогрей 3 минуты и смешай с булгуром.'], updatedAt: new Date().toISOString() },
];

/** Залы в демо: в памяти; первый «Новый зал» заводит и «Основной зал». */
const mockGyms: Record<string, import('./types.js').GymsState> = {};
const gymsOf = (clientId: string) => (mockGyms[clientId] ??= { gyms: [], homeGymId: null, currentGymId: null });
const gymView = (st: import('./types.js').GymsState): import('./types.js').GymsState => ({
  ...st, gyms: st.gyms.map((g) => ({ ...g, home: g.id === st.homeGymId, current: g.id === (st.currentGymId ?? st.homeGymId) })),
});

const mockChat: Record<string, import('./types.js').ChatMessage[]> = {};
function demoChat(clientId: string): import('./types.js').ChatMessage[] {
  if (clientId !== 'cl_anna') return [];
  const at = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();
  return [
    { id: 'chat_1', author: 'coach', text: 'Анна, привет! Как плечо после жима? Если тянет — в среду поставлю жим гантелей вместо штанги.', at: at(26), mine: false, read: true },
    { id: 'chat_2', author: 'client', text: 'Привет! Чуть тянет, но терпимо. Давайте гантели 👍', at: at(25), mine: false, read: true },
    { id: 'chat_3', author: 'coach', text: 'Поменял. Сегодня держи запас 2 повтора и не геройствуй 🙂', at: at(3), mine: false, read: true },
    // новое от клиента — у тренера точка на вкладке «Чат» и повод в списке клиентов
    { id: 'chat_4', author: 'client', text: 'Хорошо! Сегодня в 19:00 буду в зале', at: at(1), mine: false, read: false },
  ];
}
const mockCoachChat: Record<string, import('./types.js').CoachChatMessage[]> = {};
/** демо: ?chatused=10 — вопросы ИИ-тренеру на этот месяц кончились (у бесплатного их 10) */
let mockCoachUsed = Number(new URLSearchParams(window.location.search).get('chatused') ?? 3) || 3;
function mockCoachReply(text: string): string {
  const t = text.toLowerCase();
  if (/болит|боль|плеч|колен|спин/.test(t)) {
    return 'Острую боль не терпи: упражнение, которое её вызывает, на эту неделю убери.\n— Жим над головой замени на жим гантелей сидя под углом 60° — плечу проще.\n— Если боль держится дольше двух недель или есть онемение — к спортивному врачу.\nЗамену выбери кнопкой «Заменить» в тренировке.';
  }
  if (/вес|сколько|ставить|жим|присед/.test(t)) {
    return 'В жиме лёжа у тебя 3 подхода по 8 с 52,5 кг, последний был тяжеловат. Сегодня оставь 52,5 кг и добери до 8 во всех подходах. Получится — в следующий раз +2,5 кг. Присед идёт ровно: 72,5 кг на 6, можно 75.';
  }
  if (/ест|пита|белок|перед|после/.test(t)) {
    return 'За 1,5–2 часа до тренировки — обычная еда с углеводами и белком: рис или гречка с курицей.\nПосле — 30–40 г белка в ближайшие пару часов: творог, яйца, мясо или протеин.\nЗа день держи белок около 100 г при твоём весе.';
  }
  if (/прогресс|раст|стоит|плато/.test(t)) {
    return 'За два месяца присед +12 %, жим +9 % — это хороший темп. Жим последние две недели стоит: проверь сон (в режиме дня он отмечен 3 дня из 7) и не добавляй вес, пока не сделаешь все подходы по 8.';
  }
  return 'Это демо-режим: здесь ответы заготовлены. В приложении тренер видит твою анкету, программу, последние тренировки и режим дня — и отвечает по ним. Спроси про веса, технику, замены, восстановление или питание.';
}
let coachSettings: import('./types.js').CoachSettings = { morningPlan: true, paymentDetails: null, renewalOffers: true, weeklyRecaps: true, comebackNudges: true };
/** запись расписания → тренировка, которая из неё началась (идемпотентный старт) */
const startedSessions = new Map<string, Promise<Workout>>();
const invoices: import('./types.js').PackageInvoice[] = [];
let broadcastTemplates: import('./types.js').BroadcastTemplate[] = [
  { id: 'bt_demo1', title: 'Напоминание об оплате', text: 'Привет! Напоминаю, что пора продлить абонемент 🙌 Пиши, если удобно оплатить на этой неделе.' },
  { id: 'bt_demo2', title: 'Перенос тренировки', text: 'Друзья, завтра тренировки переносятся на час позже. Спасибо за понимание! 💪' },
];

/* ---- coach notes (demo seed) ---- */
/** Отчёты клиентов за неделю (демо): у Анны — за прошлую неделю, тренер ещё не ответил. */
const weeklyReports: WeeklyReportDto[] = (() => {
  const prevWeek = weekStartOf(new Date(Date.now() - 7 * 86_400_000));
  return [{
    id: 'wr_anna_1', clientId: 'cl_anna', clientName: 'Анна Соколова', weekStart: prevWeek,
    answers: { energy: 3, sleep: 2, mood: 4, nutrition: 4, weightKg: 61.9, wins: 'Впервые сделала 3 тренировки за неделю, присед 50 кг', struggles: 'Плохо сплю — работа допоздна', question: 'Можно пить кофе перед тренировкой?' },
    coachReply: null, repliedAt: null, createdAt: new Date(Date.now() - 2 * 86_400_000).toISOString(),
  }];
})();
const DEMO_PREV_ANSWERS: WeeklyReportAnswersDto = { energy: 4, sleep: 4, mood: 4, nutrition: 3, weightKg: 62.5, wins: null, struggles: null, question: null };

const notes: Record<string, ClientNote[]> = {
  cl_anna: [
    { id: 'n3', text: 'Анна, отличная неделя! В четверг попробуем присед 52,5 кг — выспись накануне.', toClient: true, createdAt: '2026-07-01T09:00:00.000Z' },
    { id: 'n1', text: 'Жалуется на правое плечо при жиме над головой — заменил на жим в тренажёре.', toClient: false, createdAt: '2026-06-28T10:00:00.000Z' },
    { id: 'n2', text: 'Отлично прогрессирует в приседе, +5 кг за 2 недели.', toClient: false, createdAt: '2026-06-20T10:00:00.000Z' },
  ],
};

function makeProgram(clientId: string, templateKey: string): ClientProgram {
  const tpl = PROGRAM_TEMPLATES.find((t) => t.key === templateKey)!;
  const client = clients.find((c) => c.id === clientId);
  const plan = buildProgram(tpl, {
    level: (client?.experienceLevel ?? null) as 'beginner' | 'intermediate' | 'advanced' | null,
    sex: (client?.sex ?? null) as 'male' | 'female' | null,
  }, BASE_WEIGHTS);
  const weeks: ProgramWeek[] = plan.weeks.map((w) => ({
    week: w.week,
    label: w.label,
    days: w.days.map((d) => ({
      title: d.title,
      focus: d.focus,
      exercises: d.exercises.map((ex) => {
        const meta = exerciseById(ex.exerciseId);
        return {
          exerciseId: ex.exerciseId, name: meta?.nameRu ?? ex.exerciseId, mediaId: meta?.mediaId ?? null,
          scheme: ex.scheme, sets: ex.sets, reps: ex.reps, weightKg: ex.weightKg, restSeconds: ex.restSeconds,
        };
      }),
    })),
  }));
  return {
    id: uid('prog'), clientId, templateKey, title: tpl.title,
    createdAt: new Date().toISOString().slice(0, 10), weeks,
  };
}

/* ---- program templates (demo seed) ---- */
const templates: WorkoutTemplate[] = [
  {
    id: 'tpl_upper',
    title: 'Верх тела — база',
    createdAt: '2026-06-15T10:00:00.000Z',
    exercises: [
      { exerciseId: 'ex_bench_press', name: 'Жим лёжа', sets: 4, reps: 8, weightKg: 60 },
      { exerciseId: 'ex_lat_pulldown', name: 'Тяга верхнего блока', sets: 4, reps: 10, weightKg: 55 },
      { exerciseId: 'ex_ohp', name: 'Жим штанги стоя', sets: 3, reps: 8, weightKg: 35 },
    ],
  },
];

function exerciseById(id: string): Exercise | undefined {
  return EXERCISES.find((e) => e.id === id);
}

/* ---- силовые клиента и генератор v2 (та же математика, что на сервере) ---- */
const savedStrength: Record<string, PartialBaselines> = {};
const lastProgramRequest: Record<string, Record<string, unknown>> = {};
const HOME_OK = new Set(['bodyweight', 'dumbbells', 'pull_up_bar', 'resistance_band', 'kettlebell', 'bench']);

/**
 * Силовые демо-клиентов — одни на всё: индекс силы, «Силовые · 1ПМ», историю упражнений
 * и веса программы. Раньше у Анны (62 кг) индекс силы считался от жима 45 кг, «Силовые»
 * брали оценку по анкете (≈35,5), а история показывала жим 77,5 × 8 — три разных «максимума»
 * на одной вкладке (разбор Impeccable 04.10: «числа спорят»). Программа «Мел и гриф» ставит
 * Анне жим 42,5 × 8 — это ≈54 на раз, отсюда и цифры.
 */
const DEMO_STRENGTH: Record<string, { sex: string; bw: number; now: Partial<Record<Lift, number>>; before: Partial<Record<Lift, number>> }> = {
  cl_anna: { sex: 'female', bw: 62, now: { bench: 55, squat: 72.5, deadlift: 85, ohp: 32.5, row: 45 }, before: { bench: 52.5, squat: 70, deadlift: 80 } },
  cl_mikhail: { sex: 'male', bw: 84, now: { bench: 100, squat: 130, deadlift: 160, ohp: 60, row: 85 }, before: { bench: 95, squat: 125, deadlift: 155, ohp: 57.5 } },
};
/** «Показывать меня в лиге» у клиента демо — до перезагрузки страницы. */
let mockLeagueVisible = false;
/** демо входа на сайт: сколько раз сайт спросил «вошёл ли» */
let mockWebPolls = 0;
/** демо «Мои заготовки» */
/** Ссылка тренера в демо: одна, пока её не сменят. */
function makeMockInvite() {
  const code = `inv_${Math.random().toString(36).slice(2, 10)}`;
  return {
    code,
    spokenCode: Math.random().toString(36).slice(2, 8).toUpperCase().padEnd(6, 'X'),
    deeplink: `https://t.me/FitTrenerAIbot?start=${code}`,
    miniAppLink: `https://t.me/FitTrenerAIbot/app?startapp=${code}`,
  };
}
let mockInvite = makeMockInvite();
let mockTemplates: Array<{ id: string; title: string; weeks: ProgramWeek[]; meta: ClientProgram['meta'] | null; createdAt: string }> = [];

/** История упражнений демо (вкладка «Сила» → «Все упражнения»): от и до за восемь тренировок. */
const DEMO_LIFT_HISTORY: Record<string, Record<'bench' | 'squat' | 'lat' | 'curl' | 'pull' | 'plank', [number, number]>> = {
  cl_anna: { bench: [37.5, 42.5], squat: [50, 55], lat: [35, 40], curl: [6, 8], pull: [1, 3], plank: [40, 65] },
  cl_mikhail: { bench: [72.5, 80], squat: [100, 110], lat: [55, 65], curl: [14, 18], pull: [8, 12], plank: [45, 90] },
  default: { bench: [50, 57.5], squat: [65, 75], lat: [45, 52.5], curl: [10, 13], pull: [4, 7], plank: [30, 60] },
};
const demoHistoryStrength = (clientId: string): PartialBaselines => Object.fromEntries(
  Object.entries(DEMO_STRENGTH[clientId]?.now ?? {}).map(([l, kg]) => [l, { kg, source: 'history' as const }]),
) as PartialBaselines;

/** Лучший 1ПМ по базовым движениям из тренировок демо-режима. */
function historyStrength(clientId: string): PartialBaselines {
  const best: PartialBaselines = { ...demoHistoryStrength(clientId) };
  for (const w of Object.values(workouts)) {
    if (w.clientId !== clientId || w.status !== 'completed') continue;
    for (const we of w.exercises) {
      const ex = exerciseById(we.exerciseId);
      const model = ex ? loadModelFor(ex) : null;
      const m = ex && usableForBaseline(ex, model) ? model : null;
      if (!m) continue;
      for (const st of we.sets) {
        if (!st.done || st.weight <= 0 || st.reps < 1 || st.reps > 12) continue;
        const kg = Math.round((e1rmFromSet(st.weight, st.reps) / m.ratio) * 2) / 2;
        if (!best[m.lift] || kg > best[m.lift]!.kg) best[m.lift] = { kg, source: 'history' };
      }
    }
  }
  return best;
}

function resolveMockStrength(clientId: string, input?: BaselineInput, note?: string): { baselines: Baselines; history: PartialBaselines; persona: StrengthProfile } {
  const cl = clients.find((c) => c.id === clientId);
  const persona: StrengthProfile = { bodyWeightKg: cl?.currentWeightKg ?? null, sex: cl?.sex ?? null, level: cl?.experienceLevel ?? null };
  const history = historyStrength(clientId);
  const saved = { ...(savedStrength[clientId] ?? {}) };
  for (const l of LIFTS) if (saved[l] && history[l] && history[l]!.kg > saved[l]!.kg) delete saved[l];
  const fromNote = note ? baselinesFromText(note) : {};
  const fromInput: PartialBaselines = {};
  for (const l of LIFTS) { const v = input?.[l]; if (typeof v === 'number') fromInput[l] = { kg: v, source: 'coach' }; }
  const fresh = mergeBaselines(fromNote, fromInput);
  if (Object.keys(fresh).length) savedStrength[clientId] = { ...(savedStrength[clientId] ?? {}), ...fresh };
  return { baselines: completeBaselines(mergeBaselines(history, saved, fromNote, fromInput), persona), history, persona };
}

function strengthInfo(clientId: string, r: ReturnType<typeof resolveMockStrength>): StrengthInfo {
  const history: Record<string, number> = {};
  for (const l of LIFTS) if (r.history[l]) history[l] = r.history[l]!.kg;
  return {
    baselines: r.baselines, history,
    bodyWeightKg: r.persona.bodyWeightKg ?? null, sex: r.persona.sex ?? null, level: r.persona.level ?? null,
    lastRequest: lastProgramRequest[clientId] ?? null,
  };
}

/** Веса разовой тренировки — от 1ПМ, как на сервере (applyStrengthWeights). */
function applyMockStrength(result: GeneratedWorkout | GeneratedPlan, baselines: Baselines, intensity: string) {
  const rpeFor: Record<string, number> = { light: 7, medium: 8, heavy: 9 };
  const days = 'days' in result ? result.days : [{ exercises: result.exercises }];
  for (const d of days) {
    for (const ex of d.exercises) {
      const info = exerciseById(ex.exerciseId);
      if (!info) continue;
      const model = loadModelFor(info);
      for (const st of ex.sets) {
        if (!model) { if (!info.equipment.some((q) => q !== 'bodyweight' && q !== 'pull_up_bar' && q !== 'bench')) st.recommendedWeightKg = null; continue; }
        st.recommendedWeightKg = workingWeight(model, baselines, st.targetRepsMax ?? st.targetRepsMin ?? 10, st.targetRpe ?? rpeFor[intensity] ?? 8);
      }
    }
  }
}

/** Демо-лента «Сделали тренировку» у тренера: тренировки за последние дни. */
const DEMO_FEED = [
  { id: 'feed_m1', clientId: 'cl_mikhail', clientName: 'Михаил Орлов', title: 'Ноги', mode: 'inperson', hoursAgo: 3, minutes: 55, doneSets: 16, totalSets: 16, tonnageKg: 9200 },
  { id: 'feed_a1', clientId: 'cl_anna', clientName: 'Анна Соколова', title: 'Верх тела', mode: 'online', hoursAgo: 20, minutes: 48, doneSets: 14, totalSets: 14, tonnageKg: 6100 },
  { id: 'feed_d1', clientId: 'cl_dmitry', clientName: 'Дмитрий Кузнецов', title: 'Кардио и пресс', mode: 'online', hoursAgo: 70, minutes: 32, doneSets: 10, totalSets: 12, tonnageKg: 900 },
];

/* Демо-история без настоящих подходов в памяти (DEMO_RECENT в карточке клиента, лента
   «Сделали тренировку»): разбор собирается по названию — шторка «Разбор тренировки»
   показывает подходы, а не висит на «Загрузке». */
const DEMO_PAST_EXERCISES: Array<[RegExp, string[]]> = [
  [/ног/i, ['ex_squat', 'ex_leg_press', 'ex_rdl', 'ex_lunge']],
  [/кардио|пресс/i, ['ex_plank', 'ex_crunch', 'ex_hanging_leg_raise']],
  [/спин|бицепс/i, ['ex_lat_pulldown', 'ex_barbell_row', 'ex_seated_row', 'ex_db_curl']],
  [/жим|груд|трицепс|верх/i, ['ex_bench_press', 'ex_ohp', 'ex_lat_pulldown', 'ex_tricep_pushdown']],
];
/** Отпечаток завершённой в этом сеансе: с теми же рекордами, что были в «Итоге». */
const mockFinalPrint: Record<string, WorkoutSummary['print']> = {};
function demoPastWorkout(id: string): Workout | null {
  const feed = DEMO_FEED.find((x) => x.id === id);
  const recent = Object.entries(DEMO_RECENT).flatMap(([clientId, list]) => list.filter((x) => x.id === id).map((x) => ({ clientId, ...x })))[0];
  const meta = feed
    ? { clientId: feed.clientId, title: feed.title, at: Date.now() - feed.hoursAgo * 3_600_000 }
    : recent ? { clientId: recent.clientId, title: recent.title, at: Date.now() - recent.daysAgo * 86_400_000 } : null;
  if (!meta) return null;
  const ids = DEMO_PAST_EXERCISES.find(([re]) => re.test(meta.title))?.[1] ?? ['ex_squat', 'ex_bench_press', 'ex_barbell_row'];
  const w: Workout = {
    id, clientId: meta.clientId, title: meta.title, status: 'completed',
    startedAt: new Date(meta.at - 3_600_000).toISOString(), completedAt: new Date(meta.at).toISOString(),
    exercises: ids.flatMap((exId, i) => {
      const ex = exerciseById(exId);
      if (!ex) return [];
      const we = makeWorkoutExercise(ex, i + 1, DEFAULT_SET_SCHEME, meta.clientId);
      // к концу упражнения повторов чуть меньше — как в настоящем зале (и форма отпечатка живая)
      we.sets = we.sets.map((st, j) => ({ ...st, done: true, reps: Math.max(1, st.reps - Math.max(0, j - 1)) }));
      return [we];
    }),
  };
  workouts[id] = w;
  return w;
}

/** Упражнения из истории демо (вкладка «Сила») — им «в прошлый раз» и первый вес берём оттуда. */
const HISTORY_LIFT: Record<string, { key: 'bench' | 'squat' | 'lat' | 'curl'; reps: number }> = {
  ex_bench_press: { key: 'bench', reps: 8 }, ex_squat: { key: 'squat', reps: 8 },
  ex_lat_pulldown: { key: 'lat', reps: 10 }, ex_db_curl: { key: 'curl', reps: 12 },
};

/**
 * Build a WorkoutExercise with planned sets + a plausible "prev" for delta badges.
 * С клиентом — вес и «в прошлый раз» из его истории демо: общие веса каталога (жим 60) рядом
 * с историей Анны (42,5 × 8) давали на первом же подходе «Намного больше, чем в прошлый раз».
 */
function makeWorkoutExercise(ex: Exercise, order: number, scheme = DEFAULT_SET_SCHEME, clientId?: string): WorkoutExercise {
  const lift = clientId ? HISTORY_LIFT[ex.id] : undefined;
  const last = lift ? (DEMO_LIFT_HISTORY[clientId!] ?? DEMO_LIFT_HISTORY.default!)[lift.key][1] : null;
  const base = last ?? BASE_WEIGHTS[ex.id] ?? 20;
  const prevWeight = last ?? Math.max(0, base - 2.5);
  // план — как в прошлый раз (тот же вес и повторы): рекорд надо заработать, а не получить
  // на первом же подходе из-за того, что в плане на два повтора больше, чем в истории
  const reps = lift && last != null ? lift.reps : scheme.reps;
  return {
    id: uid('we'),
    exerciseId: ex.id,
    name: ex.nameRu,
    muscles: ex.primaryMuscles,
    muscleLoad: Object.entries(resolveMuscleSplit(ex.nameEn, ex.primaryMuscles, ex.secondaryMuscles))
      .map(([slug, contribution]) => ({ slug: slug as MuscleSlug, contribution })),
    mediaId: ex.mediaId ?? null,
    orderIndex: order,
    prev: base > 0 ? { weight: prevWeight, reps } : null,
    sets: Array.from({ length: scheme.sets }, (_, i) => ({
      id: uid('set'),
      setIndex: i + 1,
      weight: base,
      reps,
      rpe: null,
      done: false,
    })),
  };
}

/* ----------------------------- AI: text parser ----------------------------- */
const NUM_WORDS: Record<string, number> = {
  один: 1, одна: 1, два: 2, две: 2, три: 3, четыре: 4, пять: 5, шесть: 6, семь: 7, восемь: 8,
};
function toNum(token: string): number | null {
  const n = Number(token.replace(',', '.'));
  if (!Number.isNaN(n)) return n;
  return NUM_WORDS[token] ?? null;
}
function matchExercise(raw: string): { id: string | null; confidence: number } {
  const t = raw.trim().toLowerCase();
  if (EXERCISE_ALIASES[t]) return { id: EXERCISE_ALIASES[t]!, confidence: 0.95 };
  // longest alias contained in the phrase
  let best: { id: string; len: number } | null = null;
  for (const [alias, id] of Object.entries(EXERCISE_ALIASES)) {
    if (t.includes(alias) && (!best || alias.length > best.len)) best = { id, len: alias.length };
  }
  if (best) return { id: best.id, confidence: t === '' ? 0.4 : 0.8 };
  return { id: null, confidence: 0.2 };
}

function parseText(text: string): ParsedWorkout {
  const warnings: string[] = [];
  // split into exercise clauses on connectors / commas
  const clauses = text
    .toLowerCase()
    .replace(/\bпотом\b|\bзатем\b|\bи\b/g, ',')
    .split(/[;,\n]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const exercises = clauses.map((clause) => {
    // weight × reps: "60 на 8" | "60x8" | "60х8"
    const wr = clause.match(/(\d+[.,]?\d*)\s*(?:на|x|х|\*)\s*(\d+)/);
    const setsM = clause.match(/(\d+|один|одна|два|две|три|четыре|пять|шесть|семь|восемь)\s*подход/);
    const rpeM = clause.match(/rpe\s*(\d+)/);

    const weight = wr ? toNum(wr[1]!) : null;
    const reps = wr ? toNum(wr[2]!) : null;
    const setCount = setsM ? toNum(setsM[1]!) ?? 1 : 1;
    const rpe = rpeM ? toNum(rpeM[1]!) : null;

    // exercise name = clause with numbers/keywords stripped
    const nameRaw = clause
      .replace(/(\d+[.,]?\d*)\s*(?:на|x|х|\*)\s*(\d+)/g, '')
      .replace(/(\d+|один|одна|два|две|три|четыре|пять|шесть|восемь|семь)\s*подход\w*/g, '')
      .replace(/rpe\s*\d+/g, '')
      .replace(/\d+/g, '')
      .trim();

    const { id, confidence } = matchExercise(nameRaw || clause);
    if (id == null) warnings.push(`Не распознано упражнение: «${nameRaw || clause}»`);
    if (weight == null) warnings.push(`Не указан вес в «${clause}»`);

    return {
      exerciseNameRaw: nameRaw || clause,
      matchedExerciseId: id,
      confidence,
      sets: Array.from({ length: setCount }, () => ({ weightKg: weight, reps, rpe })),
    };
  });

  return { exercises, warnings };
}

/* --------------------------- AI: workout generator ------------------------- */
const muscleNameRu = (slug: string) => MUSCLE_GROUPS.find((m) => m.slug === slug)?.nameRu ?? slug;
const dayNameRu = (i: GenerateWorkoutRequest['intensity']) => (i === 'heavy' ? 'тяжёлый день' : i === 'light' ? 'лёгкий день' : 'рабочий день');

function generate(req: GenerateWorkoutRequest, readiness: MuscleReadiness[], profile?: StrengthProfile): GeneratedWorkout {
  const styleRu = dayNameRu(req.intensity);
  const level = profile?.level === 'beginner' || profile?.level === 'advanced' ? profile.level : 'intermediate';
  const readinessMap = new Map(readiness.map((r) => [r.muscle, r.score]));
  const focus = req.focus.filter((f) => f && f !== 'Авто');

  // candidate pool by focus (category), else all
  const catMap: Record<string, string> = {
    Грудь: 'Грудь', Спина: 'Спина', Ноги: 'Ноги', Плечи: 'Плечи', Руки: 'Руки', Кор: 'Кор',
  };
  let pool = EXERCISES;
  if (focus.length) pool = EXERCISES.filter((e) => focus.some((f) => catMap[f] === e.category));
  if (!pool.length) pool = EXERCISES;

  const count = exerciseCount(req.durationMinutes);
  // prefer exercises whose primary muscle is more recovered
  const ranked = [...pool].sort((a, b) => {
    const ra = readinessMap.get(a.primaryMuscles[0]!) ?? 50;
    const rb = readinessMap.get(b.primaryMuscles[0]!) ?? 50;
    return rb - ra;
  });
  // многосуставные — первыми, изоляция — в конце
  const chosen = ranked.slice(0, count).sort((a, b) => Number(isCompoundMovement(b)) - Number(isCompoundMovement(a)));
  const warnings: string[] = [];

  const exercises = chosen.map((ex, i) => {
    const primary = ex.primaryMuscles[0]!;
    const readinessScore = readinessMap.get(primary) ?? null;
    const fatigued = isFatiguedForGen(readinessScore);
    const core = ex.primaryMuscles.every((m) => m === 'abs' || m === 'obliques');
    const dose = workoutPrescription({ compound: isCompoundMovement(ex), core, intensity: req.intensity, level, heavySlot: i < 2 });
    const sets = fatigued ? Math.max(2, dose.sets - 1) : dose.sets;
    const base = BASE_WEIGHTS[ex.id] ?? 20;
    const weight = base > 0 ? suggestWeight(base, 'hypertrophy', req.intensity, profile) : null;
    if (fatigued) warnings.push(`${ex.nameRu}: целевая мышца утомлена (${readinessScore}) — снижен объём.`);
    return {
      exerciseId: ex.id,
      name: ex.nameRu,
      muscles: ex.primaryMuscles,
      orderIndex: i + 1,
      sets: Array.from({ length: sets }, () => ({
        targetRepsMin: dose.repsMin,
        targetRepsMax: dose.repsMax,
        recommendedWeightKg: weight,
        targetRpe: dose.rpe,
      })),
      restSeconds: dose.restSeconds,
      reason: fatigued
        ? `Лёгкий объём: ${muscleNameRu(primary)} ещё восстанавливается.`
        : `${muscleNameRu(primary)} восстановлена.`,
      fatiguedNote: fatigued ? `Мышца «${muscleNameRu(primary)}» утомлена` : null,
    };
  });

  return {
    title: focus.length ? `${focus.join(' + ')} — ${styleRu}` : `Тренировка — ${styleRu}`,
    goal: styleRu,
    estimatedDurationMinutes: req.durationMinutes,
    exercises,
    warnings,
    coachNotes: 'AI предлагает — решение за тренером. Проверьте веса и RPE после первого базового упражнения.',
  };
}

function generatePlan(req: GenerateWorkoutRequest, readiness: MuscleReadiness[]): GeneratedPlan {
  const splits = [
    { day: 'Пн', title: 'Верх тела (жим)', focus: ['Грудь', 'Плечи', 'Руки'] },
    { day: 'Вт', title: 'Низ тела', focus: ['Ноги'] },
    { day: 'Чт', title: 'Верх тела (тяга)', focus: ['Спина', 'Руки'] },
    { day: 'Пт', title: 'Низ тела + кор', focus: ['Ноги', 'Кор'] },
    { day: 'Сб', title: 'Плечи + руки', focus: ['Плечи', 'Руки'] },
    { day: 'Вс', title: 'Кор + кардио', focus: ['Кор'] },
    { day: 'Ср', title: 'Всё тело', focus: [] },
  ].slice(0, req.daysPerWeek);

  return {
    title: `План на неделю — ${req.daysPerWeek} тренировки`,
    explanation: 'Сбалансированный сплит с учётом текущего восстановления мышц. AI предлагает — решение за тренером.',
    days: splits.map((s) => {
      const w = generate({ ...req, mode: 'single', focus: s.focus }, readiness);
      return { day: s.day, title: s.title, exercises: w.exercises };
    }),
    warnings: [],
  };
}

/** «Занимаюсь сам» в моке — демо-Анна владеет своим пространством (её карточка — cl_anna). */
const SELF_SESSION: Session = {
  user: { id: 'u_client', displayName: 'Анна Соколова', telegramUserId: '200300400' },
  tenant: { id: 't_self', name: 'Анна Соколова · Сам', type: SELF_TENANT },
  role: 'owner',
  sessionToken: 'demo-token-self',
};

/* --------------------------------- the API --------------------------------- */
/* ---- демо «Мел и гриф»: ?mock=self&demo=chalk (снять — ?demo=off) ----
   Главная клиента ровно как на утверждённом макете (.impeccable/mocks/home-1.png): по
   нему сверяется вёрстка (Impeccable comp-diff). Программа на 4 недели, сегодня «Верх
   тела» с жимом гантелей 42,5 кг первым, сделаны понедельник и среда из трёх, привычки
   3 из 5, самочувствие 4 / 3 / 4. На живые данные не влияет — только мок. */
const CHALK_DEMO = (() => {
  if (typeof window === 'undefined') return false;
  const asked = new URLSearchParams(window.location.search).get('demo');
  if (asked) storageSet('fit-mock-demo', asked);
  return (asked ?? storageGet('fit-mock-demo')) === 'chalk';
})();
/* Демо тренера: у Анны та же программа, что в «Мел и гриф», — иначе запись «Верх тела»
   в расписании ссылалась на программу, которой в её карточке «не выбрана» (разбор 08.10.2026). */
/** ?recap=1 — «Итоги месяца» в демо в любой день; читается при загрузке (адрес потом меняется) */
const RECAP_DEMO = typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('recap') === '1';
const MOCK_COACH_AT_LOAD = (() => {
  if (typeof window === 'undefined') return false;
  return (new URLSearchParams(window.location.search).get('mock') ?? storageGet('fit-mock-as') ?? 'coach') === 'coach';
})();
// кто занимается сам, тренера не имеет — и «Тренер: Хороший обед 👍» в «Питании» ему не пишут
if (!MOCK_COACH_AT_LOAD) delete mealComments.cl_anna;
if (CHALK_DEMO || MOCK_COACH_AT_LOAD) {
  const ex = (exerciseId: string, name: string, sets: number, reps: number, weightKg: number | null, scheme: ProgramExercise['scheme'] = 'hyper', restSeconds = 90): ProgramExercise =>
    ({ exerciseId, name, mediaId: null, scheme, sets, reps, weightKg, restSeconds });
  const week = (n: number, phase: ProgramWeek['phase'], k: number): ProgramWeek => ({
    week: n,
    label: `Неделя ${n}`,
    phase,
    // разгрузка — как у генератора: подходов на 40 % меньше (не меньше двух) и веса легче
    days: (phase === 'deload' ? (d: ProgramWeek['days']) => d.map((day) => ({ ...day, exercises: day.exercises.map((e) => ({ ...e, sets: Math.max(2, Math.round(e.sets * 0.6)) })) })) : (d: ProgramWeek['days']) => d)([
      { title: 'Ноги', focus: ['ноги', 'ягодицы'], exercises: [
        ex('ex_squat', 'Приседания со штангой', 4, 8, Math.round(55 * k * 2) / 2, 'strength', 150),
        ex('ex_hip_thrust', 'Ягодичный мост', 4, 10, Math.round(70 * k * 2) / 2),
        ex('ex_leg_press', 'Жим ногами', 3, 12, Math.round(100 * k * 2) / 2),
        ex('ex_leg_curl', 'Сгибания ног', 3, 12, Math.round(30 * k * 2) / 2),
        ex('ex_calf_raise', 'Подъёмы на носки', 3, 15, Math.round(40 * k * 2) / 2),
      ] },
      { title: 'Спина', focus: ['спина'], exercises: [
        ex('ex_lat_pulldown', 'Тяга верхнего блока', 4, 10, Math.round(40 * k * 2) / 2),
        ex('ex_seated_row', 'Тяга блока к поясу', 4, 10, Math.round(35 * k * 2) / 2),
        ex('ex_db_row', 'Тяга гантели в наклоне', 3, 12, Math.round(16 * k * 2) / 2),
        ex('ex_face_pull', 'Тяга к лицу', 3, 15, Math.round(15 * k * 2) / 2),
        ex('ex_db_curl', 'Сгибания с гантелями', 3, 12, Math.round(8 * k)),
      ] },
      { title: 'Верх тела', focus: ['грудь', 'спина', 'плечи'], exercises: [
        // жим лёжа штангой — 42,5 кг на второй неделе, как на утверждённом макете; гантели
        // ниже — вес одной гантели (раньше «Жим гантелей 42,5» был весом пары и давал ложный рекорд)
        ex('ex_bench_press', 'Жим лёжа', 4, 8, Math.round(42.5 * k / 1.25) * 1.25, 'strength', 120),
        ex('ex_lat_pulldown', 'Тяга верхнего блока', 4, 10, Math.round(40 * k * 2) / 2),
        ex('ex_db_shoulder_press', 'Жим гантелей сидя', 3, 10, Math.round(10 * k)),
        ex('ex_seated_row', 'Тяга блока к поясу', 3, 12, Math.round(35 * k * 2) / 2),
        ex('ex_lat_raise', 'Разведения гантелей', 3, 12, Math.max(3, Math.round(5 * k))),
        ex('ex_plank', 'Планка', 3, 45, null, 'core', 60),
      ] },
    ]),
  });
  const created = new Date(Date.now() - 12 * 86_400_000);
  // вторая неделя — точные веса макета (42,5 кг); остальные — по ходу блока
  programs.cl_anna = {
    id: 'prog_chalk_demo', clientId: 'cl_anna', templateKey: 'ai', title: 'Рельеф и тонус',
    // как на сервере (localDate): только дата, без времени — иначе в шапке «с 23T12:24…»
    createdAt: created.toISOString().slice(0, 10),
    weeks: [week(1, 'intro', 0.94), week(2, 'build', 1), week(3, 'peak', 1.06), week(4, 'deload', 0.85)],
    meta: { weeks: 4, daysPerWeek: 3, minutesPerSession: 50, source: 'ai', level: 'intermediate' },
    schedule: null,
    lastDone: { week: 2, day: 2, at: new Date(Date.now() - 2 * 86_400_000).toISOString() },
    // пройденное до последней — как на сервере: первая неделя целиком и два дня второй
    doneDays: ['1:1', '1:2', '1:3', '2:1', '2:2'],
  } as ClientProgram;
  if (CHALK_DEMO) {
    checkIns.cl_anna = [{ date: todayKey(), sleepQuality: 4, soreness: 3, energy: 4, note: null }];
    mockHabitDays.cl_anna = { [new Date().toISOString().slice(0, 10)]: ['sleep', 'protein', 'water'] };
  }
}
/** Тренировки для полосы недели в демо: эта неделя — понедельник и среда (что уже прошло), раньше — по три. */
function chalkDemoWorkouts(): MomentumWorkout[] {
  const now = new Date();
  const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7), 12);
  const at = (offset: number) => {
    const d = new Date(monday.getTime() + offset * 86_400_000);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };
  const days = [0, 2].filter((o) => monday.getTime() + o * 86_400_000 <= now.getTime());
  for (let w = 1; w <= 5; w++) days.push(-7 * w, -7 * w + 2, -7 * w + 4);
  // те же подходы, что в обычном демо: иначе у «Мел и гриф» нет ни «Рост за месяц», ни роста в итогах месяца
  const lifted = (bench: number, squat: number) => [
    { exerciseId: 'ex_bench_press', name: 'Жим лёжа', sets: [{ weight: bench, reps: 8, done: true }] },
    { exerciseId: 'ex_squat', name: 'Приседания со штангой', sets: [{ weight: squat, reps: 6, done: true }] },
  ];
  return days.map((o) => ({ date: at(o), exercises: o <= -28 ? lifted(47.5, 62.5) : o >= -7 ? lifted(52.5, 70) : [] }));
}

export const mockApi: Api = {
  mode: 'mock',
  aiLive: false,

  async authenticate(): Promise<Session> {
    await delay(120);
    // ?weblogin=1 — экран входа на сайт через бота (демо): пока «не вошли» — он
    if (new URLSearchParams(window.location.search).get('weblogin') === '1' && storageGet('fit.mock.webIn') !== '1') throw new Error('WEB_LOGIN');
    // ?authexpired=1 — свёрнутое мини-приложение перезагрузилось с данными входа старше суток
    if (new URLSearchParams(window.location.search).has('authexpired')) throw new Error('AUTH_EXPIRED');
    // ?mock=guest — экран выбора роли, ?mock=self — «занимаюсь сам», ?mock=coach — обратно.
    // Запоминается, чтобы переходы внутри приложения не сбрасывали режим.
    const asked = new URLSearchParams(window.location.search).get('mock');
    if (asked) storageSet('fit-mock-as', asked);
    const as = asked ?? storageGet('fit-mock-as');
    if (as === 'guest') {
      return { user: { id: 'u_guest', displayName: 'Анна Соколова', telegramUserId: '200300400' }, tenant: { id: '', name: '', type: 'guest' }, role: 'guest', sessionToken: 'demo-token-guest' };
    }
    // ?coachswitch=1 — открыл ссылку другого тренера: вопрос в приложении (демо: ?mock=self&coachswitch=1)
    if (as === 'self') {
      return new URLSearchParams(window.location.search).has('coachswitch')
        ? { ...SELF_SESSION, coachSwitch: { code: 'inv_demo_switch', coachName: 'Илья Тренер', leaving: 'Мария' } }
        : SELF_SESSION;
    }
    return {
      user: { id: 'u_demo', displayName: 'Илья Тренер', telegramUserId: '100200300' },
      tenant: { id: 't_demo', name: 'Илья · Персональный тренинг', type: 'solo_coach' },
      role: 'owner',
      sessionToken: 'demo-token',
    };
  },
  // план из бота: ?mock=guest&plan=demo — экран «первая неделя готова», &paid=1 — оплачен, &rest=1 — день отдыха
  async getBotPlan(orderId) {
    await delay(120);
    const p = programs.cl_anna;
    const installed = p?.templateKey === 'baza_mass';
    if (!installed && !orderId) return null;
    const q = new URLSearchParams(window.location.search);
    const full = (await this.bookProgramDraft('cl_anna', 'rost_b1')).weeks;
    const paid = q.has('paid');
    const rest = q.has('rest');
    const unlockedNow = installed && paid && p!.weeks.length < full.length;
    if (unlockedNow) p!.weeks = full;
    const open = installed ? p!.weeks.length : paid ? full.length : 1;
    return {
      orderId: 'demo', goal: 'mass', title: 'Больше мышц', name: 'Анна', installed, unlockedNow, paid, paidOrderId: null,
      consent: false, replaces: p && !installed && storageGet('fit-mock-as') === 'self' ? p.title : null,
      weeks: full.length, openWeeks: open, workouts: full.reduce((n, w) => n + w.days.length, 0), perWeek: full[0]!.days.length,
      week: { days: full[0]!.days.map((d) => ({ title: d.title, exercises: d.exercises.map((e) => ({ name: e.name, exerciseId: e.exerciseId, mediaId: e.mediaId ?? null, sets: e.sets, reps: e.reps, repsMin: e.repsMin ?? null, repsMax: e.repsMax ?? null, weightKg: e.weightKg })) })) },
      locked: full.slice(open).map((w) => ({ week: w.week, phase: w.phase ?? null, days: w.days.map((d) => d.title), sets: w.days.reduce((n, d) => n + d.exercises.reduce((m, e) => m + e.sets, 0), 0) })),
      price: rest || paid ? null : 690, payUrl: rest || paid ? null : 'https://t.me/roma_baza_bot?start=app_pay', rest,
    };
  },
  async installBotPlan(_orderId) {
    await delay(300);
    storageSet('fit-mock-as', 'self');
    const anna = clients.find((c) => c.id === 'cl_anna');
    if (anna) { anna.primaryGoal = 'Набор массы'; anna.experienceLevel = 'beginner'; anna.environment = 'gym'; }
    const draft = await this.bookProgramDraft('cl_anna', 'rost_b1');
    const paid = new URLSearchParams(window.location.search).has('paid');
    programs.cl_anna = {
      id: uid('prog'), clientId: 'cl_anna', templateKey: 'baza_mass', title: 'Больше мышц', createdAt: new Date().toISOString().slice(0, 10),
      weeks: paid ? draft.weeks : draft.weeks.slice(0, 1), meta: { ...draft.meta, copiedFrom: 'План Ромы из бота' },
    };
    return { session: SELF_SESSION, clientId: 'cl_anna' };
  },
  async becomeSelf(): Promise<Session> {
    await delay(150);
    storageSet('fit-mock-as', 'self');
    // только что пришедший человек: анкета пустая, программы нет — как у настоящего новичка
    const anna = clients.find((c) => c.id === 'cl_anna');
    if (anna) { anna.primaryGoal = null; anna.experienceLevel = null; anna.environment = null; }
    delete programs.cl_anna;
    delete mealComments.cl_anna;
    return SELF_SESSION;
  },
  async becomeCoach(): Promise<Session> {
    await delay(150);
    storageSet('fit-mock-as', 'coach');
    return {
      user: { id: 'u_demo', displayName: 'Илья Тренер', telegramUserId: '100200300' },
      tenant: { id: 't_demo', name: 'Илья · Персональный тренинг', type: 'solo_coach' },
      role: 'owner', sessionToken: 'demo-token',
    };
  },
  async removeClient(clientId) {
    await delay(200);
    const i = clients.findIndex((c) => c.id === clientId);
    if (i < 0) throw new Error('CLIENT_NOT_FOUND');
    clients.splice(i, 1);
  },
  async leaveCoach(): Promise<Session> {
    await delay(150);
    storageSet('fit-mock-as', 'self');
    return SELF_SESSION;
  },
  async redeemInvite(_code: string, _opts?: { consented?: boolean }): Promise<Session> {
    await delay(150);
    return {
      user: { id: 'u_client', displayName: 'Анна Соколова', telegramUserId: '200300400' },
      tenant: { id: 't_demo', name: 'Илья · Персональный тренинг', type: 'solo_coach' },
      role: 'client', sessionToken: 'demo-token-client',
    };
  },

  async listClients(search?: string) {
    await delay();
    const q = (search ?? '').trim().toLowerCase();
    // демо-неделя точками: у каждого свой рисунок посещений
    const DEMO_WEEK: Record<string, number[]> = { cl_anna: [1, 0, 1, 0, 0, 0, 0], cl_mikhail: [0, 1, 0, 1, 0, 0, 0], cl_dmitry: [0, 0, 0, 0, 0, 0, 0] };
    return clients.filter((c) => !q || c.fullName.toLowerCase().includes(q)).map((c) => ({ ...c, weekDays: DEMO_WEEK[c.id] ?? [0, 0, 0, 0, 0, 0, 0] }));
  },
  async getClient(id) {
    await delay(120);
    const c = clients.find((x) => x.id === id);
    if (!c) throw new Error('CLIENT_NOT_FOUND');
    return c;
  },
  async createClient(input) {
    await delay();
    const c: Client = {
      id: uid('cl'),
      fullName: input.fullName,
      sex: input.sex ?? null,
      experienceLevel: input.experienceLevel ?? null,
      primaryGoal: input.primaryGoal ?? null,
      currentWeightKg: input.currentWeightKg ?? null,
      environment: input.environment ?? null,
      notes: input.notes ?? null,
      status: 'active',
      avgReadiness: null,
      lastVisit: 'новый',
      todayWorkouts: 0,
    };
    clients.unshift(c);
    saveAddedClients(clients);
    return c;
  },
  async updateClient(id, patch) {
    await delay(120);
    const c = clients.find((x) => x.id === id);
    if (!c) throw new Error('CLIENT_NOT_FOUND');
    // анкета — поверх прежней, как на сервере: формат занятий не стирает остальные ответы
    const { anketa, ...rest } = patch;
    Object.assign(c, rest);
    if (anketa) c.anketa = { ...(c.anketa ?? {}), ...anketa };
    saveAddedClients(clients);
    return c;
  },
  async getConstraints(clientId) {
    await delay(80);
    return constraints[clientId] ?? [];
  },
  async createConstraint(clientId, input) {
    await delay(150);
    const row = { id: uid('con'), active: true, bodyPart: null, severity: null, ...input };
    constraints[clientId] = [...(constraints[clientId] ?? []), row];
    return row;
  },
  async deleteConstraint(constraintId) {
    await delay(60);
    for (const cid of Object.keys(constraints)) {
      constraints[cid] = (constraints[cid] ?? []).filter((c) => c.id !== constraintId);
    }
  },
  async getReadiness(clientId) {
    await delay(120);
    // привычки сегодня и вчера ускоряют восстановление — как на сервере (habitRecoveryFactor)
    const day = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);
    const done = [...(mockHabitDays[clientId]?.[day(0)] ?? []), ...(mockHabitDays[clientId]?.[day(1)] ?? [])];
    const factor = habitRecoveryFactor(done);
    return buildReadiness(clientId).map((r) => ({ ...r, recoveryMultiplier: (r.recoveryMultiplier ?? 1) * factor, habitBoostPct: habitBoostPct(factor) }));
  },
  async getReadinessHistory(clientId) {
    await delay(120);
    // синтетическая, но детерминированная серия за ~6 недель (по дню тренировки)
    const base = buildReadiness(clientId).filter((r) => r.score != null);
    const avg = base.length ? Math.round(base.reduce((a, r) => a + (r.score ?? 0), 0) / base.length) : 60;
    const seed = clientId.length;
    return Array.from({ length: 8 }, (_, i) => {
      const d = new Date(); d.setDate(d.getDate() - (7 - i) * 5);
      const wobble = Math.round(Math.sin((i + seed) * 1.1) * 8);
      return { date: d.toISOString().slice(0, 10), avg: Math.max(20, Math.min(95, avg - 6 + i + wobble)) };
    });
  },
  async getRecentWorkouts(clientId) {
    await delay(100);
    // время начала — для «обычно тренируешься в вт и чт около 19:00» (в демо — вечером)
    const demo = DEMO_RECENT[clientId] ?? [];
    const demoIds = new Set(demo.map((w) => w.id));
    // сделанные в этом сеансе — первыми, как на сервере: из их настоящих подходов
    const fresh = Object.values(workouts)
      .filter((w) => w.clientId === clientId && w.status === 'completed' && !demoIds.has(w.id))
      .sort((a, b) => (b.completedAt ?? '').localeCompare(a.completedAt ?? ''))
      .map((w) => {
        const done = w.exercises.flatMap((e) => e.sets).filter((st) => st.done && st.setType !== 'warmup');
        return {
          id: w.id, title: w.title ?? 'Тренировка', setsCount: done.length,
          tonnage: Math.round(done.reduce((t, st) => t + st.weight * st.reps, 0) / 100) / 10,
          daysAgo: 0, at: w.completedAt ?? undefined,
          minutes: mockActiveSec[w.id] != null ? Math.max(1, Math.round(mockActiveSec[w.id]! / 60)) : null,
          print: mockFinalPrint[w.id] ?? workoutPrint(w.exercises.map((e) => ({ sets: e.sets.filter((st) => st.setType !== 'warmup') }))),
        };
      });
    return [...fresh, ...demo.map((w, i) => {
      const d = new Date(Date.now() - w.daysAgo * 86_400_000); d.setHours(19, 0, 0, 0);
      const past = workouts[w.id] ?? demoPastWorkout(w.id);
      return {
        ...w,
        at: w.at ?? d.toISOString(),
        // примерно 3,4 минуты на подход: у кого в демо три тренировки, у того есть свой темп
        minutes: w.minutes ?? Math.round(w.setsCount * 3.4),
        print: w.print ?? workoutPrint((past?.exercises ?? []).map((e, j) => ({ record: i === 0 && j === 0, sets: e.sets }))),
      };
    })];
  },
  async getHabits(clientId) {
    await delay(80);
    const today = new Date().toISOString().slice(0, 10);
    return { today, config: mockHabitsConfig[clientId] ?? { off: [], on: [], custom: [] }, days: { ...(mockHabitDays[clientId] ?? {}) } };
  },
  async toggleHabit(clientId, habitId, on, date) {
    await delay(60);
    const d = date ?? new Date().toISOString().slice(0, 10);
    const days = (mockHabitDays[clientId] ??= {});
    const set = new Set(days[d] ?? []);
    if (on) set.add(habitId); else set.delete(habitId);
    days[d] = [...set];
    return { date: d, done: days[d]! };
  },
  async getChat(clientId) {
    await delay(80);
    const viewer = useApp.getState().viewRole === 'client' ? 'client' : 'coach';
    const list = (mockChat[clientId] ??= demoChat(clientId));
    // открыл — сообщения другой стороны прочитаны
    for (const m of list) if (m.author !== viewer) m.read = true;
    return { messages: list.map((m) => ({ ...m, mine: m.author === viewer })) };
  },
  async sendChat(clientId, text) {
    await delay(120);
    const viewer = useApp.getState().viewRole === 'client' ? 'client' : 'coach';
    const m = { id: `chat_${Date.now()}`, author: viewer as 'coach' | 'client', text, at: new Date().toISOString(), mine: true, read: false };
    (mockChat[clientId] ??= demoChat(clientId)).push(m);
    return { message: m, delivered: true };
  },
  async getCoachRecipes() {
    await delay(80);
    // копия — иначе кэш запроса не увидит новый рецепт; писать может не клиент (занимающийся сам — может)
    return { recipes: mockCoachRecipes.map((r) => ({ ...r })), canEdit: useApp.getState().session?.role !== 'client' };
  },
  async saveCoachRecipe(id, body) {
    await delay(150);
    const now = new Date().toISOString();
    if (id) {
      const r = mockCoachRecipes.find((x) => x.id === id);
      if (r) Object.assign(r, body, { updatedAt: now });
      return r!;
    }
    const r = { id: `cr_${Date.now()}`, ...body, updatedAt: now };
    mockCoachRecipes.unshift(r);
    return r;
  },
  async deleteCoachRecipe(id) {
    await delay(100);
    const i = mockCoachRecipes.findIndex((x) => x.id === id);
    if (i >= 0) mockCoachRecipes.splice(i, 1);
  },
  async getGyms(clientId) {
    await delay(80);
    return gymView(gymsOf(clientId));
  },
  async addGym(clientId, name) {
    await delay(150);
    const st = gymsOf(clientId);
    if (!st.homeGymId) {
      st.gyms.push({ id: 'gym_home', name: 'Основной зал', home: true, current: true, workouts: 12 });
      st.homeGymId = 'gym_home';
    }
    const id = `gym_${Date.now()}`;
    st.gyms.push({ id, name, home: false, current: true, workouts: 0 });
    st.currentGymId = id;
    return gymView(st);
  },
  async updateGym(clientId, gymId, patch) {
    await delay(120);
    const st = gymsOf(clientId);
    const g = st.gyms.find((x) => x.id === gymId);
    if (g && patch.name) g.name = patch.name;
    if (g && patch.home) st.homeGymId = gymId;
    return gymView(st);
  },
  async setCurrentGym(clientId, gymId) {
    await delay(100);
    const st = gymsOf(clientId);
    st.currentGymId = gymId;
    return gymView(st);
  },
  async deleteGym(clientId, gymId) {
    await delay(120);
    const st = gymsOf(clientId);
    if (gymId === st.homeGymId) throw new Error('HOME_GYM');
    st.gyms = st.gyms.filter((g) => g.id !== gymId);
    if (st.currentGymId === gymId) st.currentGymId = st.homeGymId;
    return gymView(st);
  },
  async setWorkoutGym(workoutId, gymId) {
    await delay(150);
    const w = workouts[workoutId];
    const st = gymsOf(w?.clientId ?? 'cl_anna');
    st.currentGymId = gymId;
    const g = st.gyms.find((x) => x.id === gymId);
    const home = gymId === st.homeGymId;
    if (w) w.gymId = gymId;
    return {
      gymId, gymName: g?.name ?? 'Зал', home,
      exercises: (w?.exercises ?? []).map((e) => {
        const cat = exerciseById(e.exerciseId);
        const dependent = cat ? isGymDependent(cat) : false;
        // в демо истории по залам нет: в новом зале тренажёр «новый», в основном — как было
        return { id: e.id, exerciseId: e.exerciseId, dependent, prev: dependent && !home ? null : e.prev ?? null, gym: dependent && !home ? { newHere: true, home: e.prev ?? null } : null };
      }),
    };
  },
  async saveWorkoutNotes(workoutId, body) {
    await delay(100);
    const w = workouts[workoutId];
    if (!w) return null;
    if (body.note !== undefined) w.note = body.note;
    for (const e of body.exercises ?? []) { const ex = w.exercises.find((x) => x.id === e.id); if (ex) ex.note = e.note; }
    return w;
  },
  async sendJournal() {
    await delay(500);
    return { sent: true, workouts: 12 };
  },
  async downloadJournal() {
    await delay(300);
    // демо: тот же файл, что собирает сервер, — из нескольких демо-тренировок
    const { buildXlsx, journalSheets, journalFileName, XLSX_MIME } = await import('@fit/domain');
    const ex = (name: string, kg: number) => ({ name, sets: [{ weightKg: kg, reps: 8 }, { weightKg: kg, reps: 8 }, { weightKg: kg + 2.5, reps: 6 }] });
    const day = (n: number) => { const d = new Date(); d.setDate(d.getDate() - n); return d; };
    const bytes = buildXlsx(journalSheets([
      { date: day(2), title: 'Грудь и спина', programWeek: 2, programDay: 1, exercises: [ex('Жим лёжа', 52.5), ex('Тяга штанги в наклоне', 40)] },
      { date: day(5), title: 'Ноги', programWeek: 1, programDay: 2, exercises: [ex('Приседания со штангой', 70), ex('Румынская тяга', 50)] },
      { date: day(7), title: 'Грудь и спина', programWeek: 1, programDay: 1, exercises: [ex('Жим лёжа', 50), ex('Тяга штанги в наклоне', 37.5)] },
    ]));
    return { blob: new Blob([new Uint8Array(bytes)], { type: XLSX_MIME }), fileName: journalFileName('Анна Соколова', new Date()) };
  },
  async getChatUnread() {
    await delay(60);
    const viewer = useApp.getState().viewRole === 'client' ? 'client' : 'coach';
    const byClient: Record<string, number> = {};
    for (const id of ['cl_anna', 'cl_mikhail']) {
      const n = (mockChat[id] ??= demoChat(id)).filter((m) => m.author !== viewer && !m.read).length;
      if (n) byClient[id] = n;
    }
    const own = viewer === 'client' ? (mockChat.cl_anna ??= demoChat('cl_anna')) : [];
    const last = [...own].reverse().find((m) => m.author === 'coach') ?? null;
    return { total: Object.values(byClient).reduce((a, b) => a + b, 0), byClient, last: last ? { ...last, mine: false } : null };
  },
  async getCoachChat(clientId) {
    await delay(80);
    return { available: true, used: mockCoachUsed, limit: PLAN_LIMITS[subFor().planCode]?.ai_coach_chat_monthly_limit ?? 100, messages: [...(mockCoachChat[clientId] ?? [])] };
  },
  async askCoach(clientId, text) {
    await delay(900); // «думает»
    mockCoachUsed += 1;
    const at = new Date().toISOString();
    const q = { id: `m_${Date.now()}_q`, role: 'user' as const, text, at };
    const a = { id: `m_${Date.now()}_a`, role: 'assistant' as const, text: mockCoachReply(text), at };
    (mockCoachChat[clientId] ??= []).push(q, a);
    return { used: mockCoachUsed, limit: 100, messages: [q, a] };
  },
  async clearCoachChat(clientId) {
    await delay(60);
    mockCoachChat[clientId] = [];
  },
  async setHabitsConfig(clientId, config) {
    await delay(80);
    mockHabitsConfig[clientId] = config;
    return config;
  },
  async getMomentum(clientId) {
    await delay(90);
    // местная дата, как на сервере (по поясу): по UTC ночью «сегодня» было бы ещё вчера
    const local = (t: number) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
    const today = local(Date.now());
    const ago = (n: number) => local(Date.now() - n * 86_400_000);
    // демо: прошлые тренировки из списка «недавние» + месяц назад те же упражнения чуть легче
    const bench = { exerciseId: 'ex_bench_press', name: 'Жим лёжа' };
    const squat = { exerciseId: 'ex_squat', name: 'Приседания со штангой' };
    // тренировки, сделанные в этом демо-сеансе: после «Итога» неделя и гриф «Сегодня сделано»
    // видят их (раньше демо «Мел и гриф» оставалось на статичных «0/3»)
    const doneNow: MomentumWorkout[] = Object.values(workouts)
      // прошлые демо-тренировки создаются при первом открытии: они уже есть в списке ниже, второй раз не считаем
      .filter((w) => w.clientId === clientId && w.status === 'completed' && w.completedAt
        && !(DEMO_RECENT[clientId] ?? []).some((r) => r.id === w.id) && !DEMO_FEED.some((f) => f.id === w.id))
      .map((w) => ({
        date: local(Date.parse(w.completedAt!)),
        exercises: w.exercises.map((e) => ({ exerciseId: e.exerciseId, name: e.name, sets: e.sets.map((st) => ({ weight: st.weight, reps: st.reps, done: st.done })) })),
      }));
    const list: MomentumWorkout[] = [
      ...(DEMO_RECENT[clientId] ?? []).map((r, i) => ({
        date: ago(r.daysAgo),
        exercises: i === 0 ? [{ ...bench, sets: [{ weight: 52.5, reps: 8, done: true }] }, { ...squat, sets: [{ weight: 70, reps: 6, done: true }] }] : [],
      })),
      { date: ago(33), exercises: [{ ...bench, sets: [{ weight: 47.5, reps: 8, done: true }] }, { ...squat, sets: [{ weight: 62.5, reps: 6, done: true }] }] },
      { date: ago(12), exercises: [] }, { date: ago(19), exercises: [] }, { date: ago(26), exercises: [] },
      ...doneNow,
    ];
    const goal = programs[clientId]?.weeks[0]?.days.length ?? 3;
    const m = computeMomentum(CHALK_DEMO && clientId === 'cl_anna' ? [...chalkDemoWorkouts(), ...doneNow] : list, today, goal);
    // ?recap=1 — полные «Итоги месяца» в демо в любой день (по-настоящему — первые 7 дней месяца;
    // в эти дни расчёт уже дал итоги, но у демо нет упражнений за позапрошлый месяц и слайд роста пропадал)
    if (RECAP_DEMO) {
      const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - 1);
      m.month = {
        month: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`, workouts: 13, prevWorkouts: 10, tonnageKg: 18_640, prevTonnageKg: 15_200,
        // те же 13 тренировок, что в числе: сетка дней не должна спорить со слайдом
        days: [2, 4, 6, 9, 11, 13, 16, 18, 20, 23, 25, 27, 28].map((n) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(n).padStart(2, '0')}`),
        gains: [
          { exerciseId: 'ex_bench_press', name: 'Жим лёжа', gainKg: 5 },
          { exerciseId: 'ex_squat', name: 'Приседания со штангой', gainKg: 7.5 },
          { exerciseId: 'ex_lat_pulldown', name: 'Тяга верхнего блока', gainKg: 2.5 },
        ],
      };
    }
    return m;
  },
  async getSleepInsight(clientId) {
    await delay(90);
    // демо: у Анны уже видно разницу, у остальных сон ещё не отмечался
    return clientId === 'cl_anna'
      ? { good: { workouts: 5, pct: 92 }, poor: { workouts: 3, pct: 74 }, diff: 18, need: 0, tracking: true }
      : { good: null, poor: null, diff: null, need: 4, tracking: false };
  },
  async getLifts(clientId) {
    await delay(100);
    const ago = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);
    // демо: десять недель базовых движений с ровным ростом и разгрузкой на седьмой,
    // плюс то, что сделано в этой сессии, — плитки выглядят как у живого человека
    const demo: Array<[string, number, number]> = clientId === 'cl_anna'
      ? [['ex_squat', 60, 1.25], ['ex_bench_press', 40, 0.75], ['ex_deadlift', 75, 1.25], ['ex_lat_pulldown', 40, 0.75], ['ex_ohp', 25, 0.25], ['ex_hip_thrust', 60, 2.5]]
      : [];
    const history: MomentumWorkout[] = [...Array(10).keys()].map((week) => ({
      date: ago(70 - week * 7),
      exercises: demo.map(([id, base, step]) => ({
        exerciseId: id,
        name: exerciseById(id)?.nameRu ?? id,
        sets: [{ weight: week === 6 ? base + step * 4 : base + step * week, reps: week === 6 ? 5 : 6, done: true }],
      })),
    }));
    const done = Object.values(workouts)
      .filter((w) => w.clientId === clientId && w.status === 'completed' && w.completedAt)
      .map((w) => ({
        date: w.completedAt!.slice(0, 10),
        exercises: w.exercises.map((e) => ({ exerciseId: e.exerciseId, name: e.name, sets: e.sets.map((s) => ({ weight: s.weight, reps: s.reps, done: s.done })) })),
      }));
    return liftTrends([...history, ...done]);
  },

  async searchExercises(q?: string, category?: string) {
    await delay(120);
    // тот же порядок, что на сервере: сперва ядро каталога и то, у чего есть превью
    const list = sortForCatalog(EXERCISES.filter((e) => {
      const okCat = !category || category === 'Все' || e.category === category;
      // как на сервере: с анимациями в каталоге только упражнения с «негативом»
      return okCat && (!xdbEnabled() || !!xdbGifUrl(e.mediaId, e.id));
    }).map(withTechnique), isCoreExercise, popularRank);
    return q?.trim() ? searchExercisesFuzzy(list, q) : list;
  },
  async createExercise(input: { nameRu: string; category: string; equipment?: string }) {
    await delay(100);
    const id = `custom_${Date.now()}`;
    return {
      id,
      slug: id,
      nameRu: input.nameRu,
      nameEn: input.nameRu,
      movementType: 'compound',
      equipment: [input.equipment ?? 'machine'],
      primaryMuscles: ['chest'],
      secondaryMuscles: [],
      category: input.category,
      mediaId: null,
    } as unknown as Exercise;
  },
  async getFavoriteExerciseIds() {
    await delay(60);
    return [...favoriteExerciseIds];
  },
  async setFavoriteExercise(exerciseId, favorite) {
    await delay(60);
    if (favorite) favoriteExerciseIds.add(exerciseId); else favoriteExerciseIds.delete(exerciseId);
  },
  async getExercise(exerciseId) {
    await delay(80);
    const e = EXERCISES.find((x) => x.id === exerciseId);
    if (!e) throw new Error('EXERCISE_NOT_FOUND');
    return withTechnique(e);
  },

  async analyzeWorkout(_clientId, snapshot) {
    await delay(400);
    // мок гоняет те же правила, что и сервер без ключа модели — так в мок-режиме
    // видно ровно то, что увидит тренер на бесплатном тарифе
    const rules = analyzeWorkout({
      exercises: snapshot.exercises.map((ex) => ({
        name: ex.name,
        sets: ex.sets.map((s) => ({ weight: s.weight, reps: s.reps, rpe: s.rpe ?? null, done: s.done, note: s.note ?? null })),
        prevBestE1rm: BASE_WEIGHTS[ex.exerciseId] ? e1rm(BASE_WEIGHTS[ex.exerciseId]!, 8) : null,
        timesPerformed: 4,
      })),
    });
    return { ...rules, source: 'rules' as const };
  },

  async getExerciseHistory(exerciseId, clientId) {
    await delay(120);
    // прошлые разы в демо — от программы клиента (первая неделя — то, что было до текущей),
    // иначе от общих весов каталога, уменьшенных под клиента: раньше у Анны в тяге гантели
    // стояло «28×8» при плане 16 — числа на одном экране спорили (разбор 04.10)
    const planned = (programs[clientId]?.weeks[0]?.days ?? []).flatMap((d) => d.exercises).find((e) => e.exerciseId === exerciseId);
    const k = clientId === 'cl_anna' ? 0.55 : 1;
    const raw = planned?.weightKg && planned.weightKg > 0 ? planned.weightKg : (BASE_WEIGHTS[exerciseId] ?? 20) * k;
    const step = raw < 20 ? 1 : 2.5;
    const base = Math.max(0, Math.round(raw / step) * step);
    // без веса (подтягивания, отжимания, планка) — растут повторы или секунды, а не «0×8 · 0×8»;
    // у планки в reps — секунды, как на сервере (было «0:08»)
    const ex = exerciseById(exerciseId);
    const timed = isTimedExercise(ex?.nameRu, ex?.nameEn);
    const reps = timed ? timedSeconds(planned?.reps, null) : (planned?.reps ?? 8);
    const top = timed ? reps : (planned?.reps ?? 10);
    const by = timed ? 5 : 1;
    const last = base > 0 ? [
      { date: '20.06', weight: base, reps },
      { date: '13.06', weight: Math.max(0, base - step), reps },
      { date: '06.06', weight: Math.max(0, base - 2 * step), reps: reps + 1 },
    ] : [
      { date: '20.06', weight: 0, reps: top },
      { date: '13.06', weight: 0, reps: Math.max(1, top - by) },
      { date: '06.06', weight: 0, reps: Math.max(1, top - 2 * by) },
    ];
    return {
      timesPerformed: 4,
      bestE1rm: base > 0 ? Math.round(e1rm(base, 8)) : null,
      lastPerformances: last.map((l) => ({ ...l, e1rm: Math.round(e1rm(l.weight, l.reps)) })),
    };
  },

  async startWorkout(clientId, opts) {
    await delay(160);
    // уже идёт другая: продолжить, если просят, иначе отказ — как сервер. Пересохранение потерянной
    // (startedAt) — мимо проверки
    if (!opts?.startedAt) {
      const running = liveWorkoutOf(clientId);
      if (running) {
        if (opts?.resume) return resumedOf(running);
        throw new Error('WORKOUT_IN_PROGRESS');
      }
    }
    // предзаполнение: шаблон | день программы | повтор прошлой
    let title = 'Новая тренировка';
    let fill: { exerciseId: string; sets: number; reps: number; weightKg: number | null; restSeconds?: number | null; targetRpe?: number | null; tempo?: string }[] | null = null;
    let programDayOfNext: { week: number; day: number } | null = null;

    const tpl = opts?.templateId ? templates.find((t) => t.id === opts.templateId) : null;
    if (tpl) {
      title = tpl.title;
      fill = tpl.exercises;
    } else if (opts?.programWeek && opts?.programDay) {
      const prog = programs[clientId];
      const day = prog?.weeks[opts.programWeek - 1]?.days[opts.programDay - 1];
      if (day) {
        title = `${day.title} · нед. ${opts.programWeek}`;
        fill = day.exercises;
      }
      programDayOfNext = { week: opts.programWeek, day: opts.programDay };
    } else if (opts?.repeatWorkoutId) {
      const prev = workouts[opts.repeatWorkoutId];
      if (prev) {
        title = prev.title ?? 'Повтор тренировки';
        fill = prev.exercises.map((we) => ({
          exerciseId: we.exerciseId, sets: we.sets.length,
          reps: we.sets[0]?.reps ?? 8, weightKg: we.sets[0]?.weight ?? null, restSeconds: we.restSeconds ?? null,
        }));
      }
    }

    const w: Workout = {
      id: uid('wk'),
      clientId,
      title,
      status: 'in_progress',
      startedAt: new Date().toISOString(),
      completedAt: null,
      exercises: fill
        ? fill.flatMap((te, i) => {
            const ex = exerciseById(te.exerciseId);
            if (!ex) return [];
            const we = makeWorkoutExercise(ex, i + 1);
            we.restSeconds = te.restSeconds ?? null;
            // запас и темп из программы — для подсказок по ходу (как на сервере)
            we.targetRpe = te.targetRpe ?? null;
            we.tempo = te.tempo ?? null;
            // «в прошлый раз» в демо — из прошлой недели той же программы, а не из общих весов
            // каталога: «в прошлый раз 21,5 × 10» стоял рядом с планом 42,5 (разбор 04.10)
            if (programDayOfNext && te.weightKg != null && te.weightKg > 0) {
              const was = programs[clientId]?.weeks[programDayOfNext.week - 2]?.days.flatMap((d) => d.exercises).find((e) => e.exerciseId === te.exerciseId);
              we.prev = was?.weightKg ? { weight: was.weightKg, reps: was.reps } : { weight: roundToPlate(te.weightKg * 0.95, te.weightKg < 20 ? 1 : 2.5), reps: te.reps };
            } else if (programDayOfNext) {
              // без веса (подтягивания, отжимания, планка) — прошлый раз повторами или секундами, как на сервере
              const was = programs[clientId]?.weeks[programDayOfNext.week - 2]?.days.flatMap((d) => d.exercises).find((e) => e.exerciseId === te.exerciseId);
              const r = was?.reps ?? te.reps;
              we.prev = { weight: 0, reps: isTimedExercise(ex.nameRu) ? timedSeconds(r, null) : r };
            }
            we.sets = Array.from({ length: te.sets }, (_, si) => ({
              id: uid('set'), setIndex: si + 1, weight: te.weightKg ?? 0,
              // планка — на время: секунды, как на сервере
              reps: isTimedExercise(ex.nameRu) ? timedSeconds(te.reps, null) : te.reps, rpe: null, done: false,
            }));
            return [we];
          })
        : [
            makeWorkoutExercise(exerciseById('ex_bench_press')!, 1, DEFAULT_SET_SCHEME, clientId),
            makeWorkoutExercise(exerciseById('ex_lat_pulldown')!, 2, DEFAULT_SET_SCHEME, clientId),
          ],
    };
    // самочувствие сегодня → веса вниз (как на сервере, day-adjust.ts; без модели мышц)
    if (fill) {
      const row = (checkIns[clientId] ?? []).find((r) => r.date === todayKey());
      const day = checkinAdjust(row ?? null);
      if (day.factor < 1) {
        const original: Record<string, number> = {};
        const adjusted: Record<string, number> = {};
        for (const we of w.exercises) for (const st of we.sets) {
          const next = roundToPlate(st.weight * day.factor, 2.5);
          if (st.id && st.weight > 0 && next > 0 && next < st.weight) { original[st.id] = st.weight; adjusted[st.id] = next; st.weight = next; }
        }
        if (Object.keys(adjusted).length) {
          mockLoadAdjust[w.id] = { original, adjusted };
          w.loadAdjust = { pct: Math.round((1 - day.factor) * 100), reasons: day.reasons, applied: true };
        }
      }
    }
    workouts[w.id] = w;
    if (programDayOfNext) {
      workoutProgramDay[w.id] = programDayOfNext;
      w.programWeek = programDayOfNext.week;
      w.programDay = programDayOfNext.day;
    }
    workoutStartedAt[w.id] = Date.now();
    return w;
  },
  async setLoadAdjust(workoutId, apply) {
    await delay(120);
    const w = workouts[workoutId];
    const a = mockLoadAdjust[workoutId];
    if (!w || !a || !w.loadAdjust) throw new Error('NOTHING_TO_ADJUST');
    const map = apply ? a.adjusted : a.original;
    for (const we of w.exercises) for (const st of we.sets) if (st.id && !st.done && map[st.id] != null) st.weight = map[st.id]!;
    w.loadAdjust = { ...w.loadAdjust, applied: apply };
    return structuredClone(w);
  },
  async getMuscleWeek(clientId) {
    await delay(80);
    // демо-распределение недели: то, что чаще всего в демо-тренировках
    const load: Record<string, number> = { chest: 8, triceps: 5, lats: 6, biceps: 3, quads: 7, glutes: 4, shoulders: 3 };
    const sets: Record<string, number> = { chest: 11, triceps: 9, lats: 13, biceps: 8, quads: 10, glutes: 6, shoulders: 5 };
    return clientId === 'cl_anna'
      ? { load, sets }
      : { load: { ...load, chest: 3, quads: 9 }, sets: { ...sets, chest: 4, quads: 16 } };
  },

  /* ---- дистанционные тренировки (мок: в памяти) ---- */
  async getAssignedWorkouts(clientId) {
    await delay(80);
    return (assigned[clientId] ?? []).map((a) => ({ ...a }));
  },
  async assignWorkout(clientId, opts) {
    await delay(150);
    const tpl = opts.templateId ? templates.find((t) => t.id === opts.templateId) : undefined;
    const item = {
      id: uid('aw'),
      title: tpl?.title ?? 'Тренировка от тренера',
      mode: 'online' as const,
      scheduledAt: opts.scheduledAt ?? null,
      exercisesCount: tpl?.exercises.length ?? 0,
      setsCount: tpl?.exercises.reduce((n, e) => n + e.sets, 0) ?? 0,
    };
    assigned[clientId] = [...(assigned[clientId] ?? []), item];
    return { id: item.id };
  },
  async startAssignedWorkout(workoutId) {
    // запись из расписания: уходит из списка и становится тренировкой (как в live).
    // Повторный и даже одновременный вызов отдаёт ту же тренировку — как сервер
    // (planned → in_progress один раз). Поэтому обещание запоминается сразу, до
    // первого await: двойной эффект React в dev иначе падал бы «не найдено».
    const already = startedSessions.get(workoutId);
    // запись уже идёт (её начали раньше, в другом окне) — как сервер: с resumed и временем
    // последнего действия, иначе секундомер пошёл бы с нуля
    if (already) return already.then((w) => (workouts[w.id]?.status === 'in_progress' ? resumedOf(workouts[w.id]!) : w));
    for (const cid of Object.keys(programSessions)) {
      const ps = programSessions[cid]!.find((s) => s.id === workoutId);
      if (!ps) continue;
      // у клиента уже идёт другая — отдаём её, запись остаётся в расписании (как сервер)
      const running = liveWorkoutOf(cid);
      if (running) return resumedOf(running);
      programSessions[cid] = programSessions[cid]!.filter((s) => s.id !== workoutId);
      const bi = schedule.findIndex((x) => x.id === workoutId);
      if (bi >= 0) schedule.splice(bi, 1);
      const started = delay(150).then(() => this.startWorkout(cid, { programWeek: ps.week, programDay: ps.day }));
      startedSessions.set(workoutId, started);
      return started;
    }
    const booked = schedule.findIndex((x) => x.id === workoutId);
    if (booked >= 0) {
      const busy = liveWorkoutOf(schedule[booked]!.clientId);
      if (busy) {
        // очная запись, а клиент уже ведёт свою: она и есть занятие по записи (как сервер,
        // adoptCoachBooking) — запись уходит из расписания, а не висит непроведённой
        schedule.splice(booked, 1);
        return resumedOf(busy);
      }
      const [sess] = schedule.splice(booked, 1);
      // как на сервере: запись «Верх тела» — упражнения дня программы с тем же названием
      const prog = programs[sess!.clientId];
      // из нескольких «Верх тела» — первый после последнего сделанного (веса этой недели)
      const same = (prog?.weeks ?? []).flatMap((w) => w.days.map((d, i) => ({ programWeek: w.week, programDay: i + 1, title: d.title.trim() })))
        .filter((x) => x.title === sess!.title.trim());
      const ld = prog?.lastDone;
      const pick = same.find((x) => !ld || x.programWeek > ld.week || (x.programWeek === ld.week && x.programDay > ld.day)) ?? same[same.length - 1];
      const at = pick ? { programWeek: pick.programWeek, programDay: pick.programDay } : {};
      const started = delay(150).then(() => this.startWorkout(sess!.clientId, at));
      startedSessions.set(workoutId, started);
      return started;
    }
    await delay(150);
    for (const cid of Object.keys(assigned)) {
      const item = (assigned[cid] ?? []).find((a) => a.id === workoutId);
      if (!item) continue;
      const running = liveWorkoutOf(cid);
      if (running) return resumedOf(running);
      assigned[cid] = (assigned[cid] ?? []).filter((a) => a.id !== workoutId);
      const carried = mockCarry[workoutId];
      if (carried) {
        // «Добить: …» — те самые несделанные подходы
        const w = await this.startWorkout(cid, {});
        w.title = item.title;
        w.exercises = carried;
        delete mockCarry[workoutId];
        return w;
      }
      return this.startWorkout(cid, {});
    }
    throw new Error('WORKOUT_NOT_FOUND');
  },

  async getWorkout(id) {
    await delay(80);
    const w = workouts[id] ?? demoPastWorkout(id);
    if (!w) throw new Error('WORKOUT_NOT_FOUND');
    return w;
  },
  async addExerciseToWorkout(workoutId, exerciseId) {
    await delay(120);
    const w = workouts[workoutId];
    if (!w) throw new Error('WORKOUT_NOT_FOUND');
    const ex = exerciseById(exerciseId);
    if (ex) w.exercises.push(makeWorkoutExercise(ex, w.exercises.length + 1, DEFAULT_SET_SCHEME, w.clientId));
    return w;
  },
  async syncWorkout(workout, opts) {
    workouts[workout.id] = workout;
    if (opts.lastActiveAtMs != null) mockLastActive[workout.id] = Math.min(opts.lastActiveAtMs, Date.now());
    return { status: workout.status };
  },
  async saveWorkout(workout) {
    await delay(60);
    workouts[workout.id] = workout;
    return workout;
  },
  async deleteWorkout(workoutId) {
    await delay(150);
    delete workouts[workoutId];
    for (const k of Object.keys(DEMO_RECENT)) DEMO_RECENT[k] = (DEMO_RECENT[k] ?? []).filter((x) => x.id !== workoutId);
    return { ok: true as const, packageReturned: false };
  },
  async cancelWorkout(workoutId) {
    await delay(120);
    const w = workouts[workoutId];
    if (w) w.status = 'cancelled';
    return { status: 'cancelled' as const };
  },
  async completeWorkout(workoutId, opts) {
    await delay(200);
    const w = workouts[workoutId];
    if (!w) return { ok: true as const, report: null };
    w.status = 'completed';
    // как на сервере: забытую завершаем временем последнего подхода, а не «сейчас»
    w.completedAt = opts?.endedAt ?? new Date().toISOString();
    if (opts?.activeSec != null) mockActiveSec[w.id] = opts.activeSec;
    // «добить потом»: несделанные подходы — в отдельную тренировку «Добить: …» (как на сервере)
    let carryOverId: string | null = null;
    if (opts?.carryOver) {
      const left = w.exercises
        .map((e) => ({ ...e, id: uid('we'), sets: e.sets.filter((st) => !st.done && st.setType !== 'warmup').map((st, j) => ({ ...st, id: uid('set'), setIndex: j + 1, done: false, rpe: null })) }))
        .filter((e) => e.sets.length > 0)
        .map((e, i) => ({ ...e, orderIndex: i + 1 }));
      if (left.length) {
        carryOverId = uid('aw');
        mockCarry[carryOverId] = left;
        assigned[w.clientId] = [...(assigned[w.clientId] ?? []), {
          id: carryOverId, title: `Добить: ${w.title ?? 'тренировка'}`, mode: 'inperson' as const, scheduledAt: null,
          exercisesCount: left.length, setsCount: left.reduce((n, e) => n + e.sets.length, 0), carryOver: true,
        }];
        w.exercises = w.exercises.map((e) => ({ ...e, sets: e.sets.filter((st) => st.done) })).filter((e) => e.sets.length > 0);
      }
    }
    const pd = workoutProgramDay[workoutId];
    const prog = programs[w.clientId];
    if (pd && prog) {
      prog.lastDone = { ...pd, at: w.completedAt };
      prog.doneDays = [...new Set([...(prog.doneDays ?? []), `${pd.week}:${pd.day}`])];
    }

    const client = clients.find((c) => c.id === w.clientId);

    // burn a package session
    const pkg = packages.find((p) => p.clientId === w.clientId && p.status === 'active');
    if (pkg) {
      pkg.usedSessions += 1;
      if (pkg.usedSessions >= pkg.totalSessions) pkg.status = 'exhausted';
    }

    // build the client report (same shape the live API returns)
    // разминка — не работа: ни в счёт подходов, ни в тоннаж, ни в рекорды (как на сервере)
    const doneSets = w.exercises.flatMap((e) => e.sets).filter((s) => s.done && s.setType !== 'warmup');
    const totalSets = w.exercises.reduce((t, e) => t + e.sets.filter((s) => s.setType !== 'warmup').length, 0);
    // «Мало времени»: снятых подходов в сохранённой тренировке нет — план был больше (как на сервере)
    const cutBy = new Map<string, number>();
    for (const r of opts?.timeBox?.cut ?? []) if (r.sets > 0) cutBy.set(r.exerciseId, (cutBy.get(r.exerciseId) ?? 0) + r.sets);
    const cutSets = [...cutBy.values()].reduce((a, n) => a + n, 0);
    const timeBox = opts?.timeBox && cutSets > 0 ? { minutes: opts.timeBox.minutes, plannedSets: totalSets + cutSets } : null;
    const tonnage = doneSets.reduce((t, s) => t + s.weight * s.reps, 0);
    const durationMin = Math.max(1, Math.round(mockActiveSec[w.id] != null ? mockActiveSec[w.id]! / 60 : (Date.now() - (workoutStartedAt[w.id] ?? Date.now())) / 60000));
    const calories = client?.currentWeightKg
      ? caloriesBurned({ bodyKg: client.currentWeightKg, elapsedSec: durationMin * 60, doneSets: doneSets.length })
      : null;
    const prs: WorkoutReport['prs'] = w.exercises.flatMap((ex) => {
      const bestNow = ex.sets.filter((s) => s.done && s.setType !== 'warmup' && s.weight > 0 && s.reps > 0)
        .map((s) => e1rm(s.weight, s.reps)).reduce((m, v) => Math.max(m, v), 0);
      if (bestNow <= 0) return [];
      // как на сервере: рекорд — только когда есть с чем сравнить
      // прошлый раз без веса (подтягивания своим весом) — не база для рекорда веса, как на сервере
      const prevE1rm = ex.prev && ex.prev.weight > 0 ? e1rm(ex.prev.weight, ex.prev.reps) : null;
      return prevE1rm != null && bestNow > prevE1rm && comparable(bestNow, prevE1rm)
        ? [{ exercise: ex.name, e1rm: Math.round(bestNow), prevE1rm: Math.round(prevE1rm) }]
        : [];
    });

    // как на сервере: отпечаток и «на следующий раз» — одной функцией домена
    const planDay = pd ? prog?.weeks.find((x) => x.week === pd.week)?.days[pd.day - 1] : undefined;
    const extras = workoutReportExtras(w.exercises.map((ex) => {
      const plan = planDay?.exercises.find((x) => x.exerciseId === ex.exerciseId);
      return {
        name: ex.name,
        record: prs.some((p) => p.exercise === ex.name),
        timed: isTimedExercise(ex.name),
        equipment: exerciseById(ex.exerciseId)?.equipment ?? [],
        targetReps: plan?.repsMax ?? plan?.reps ?? null,
        targetRepsMin: plan?.repsMin ?? null,
        targetRpe: ex.targetRpe ?? plan?.targetRpe ?? null,
        cutSets: cutBy.get(ex.exerciseId) ?? 0,
        sets: ex.sets.map((s) => ({ weight: s.weight, reps: s.reps, rpe: s.rpe, done: s.done, warmup: s.setType === 'warmup', plannedReps: s.plannedReps ?? null })),
      };
    }), { deload: isDeloadWeek(prog?.weeks ?? [], pd?.week) });
    mockFinalPrint[w.id] = extras.print;
    const report: WorkoutReport = {
      print: extras.print,
      nextLoads: extras.nextLoads,
      workoutId: w.id,
      clientName: client?.fullName ?? 'Клиент',
      title: w.title ?? 'Тренировка',
      doneSets: doneSets.length,
      totalSets,
      timeBox,
      tonnageKg: Math.round(tonnage),
      calories,
      durationMinutes: durationMin,
      prs,
      streakWeeks: 3, // demo streak
      firstOfWeek: true, // демо: показать веху серии
      // «самый большой тоннаж» — только когда тоннаж настоящий (было и при 0,3 т)
      facts: tonnage >= 3000 ? ['Самый большой тоннаж за месяц'] : [],
      // день — через двое суток от сегодня (было всегда «к четвергу», и в четверг тоже)
      recovery: `🔄 Нагруженные мышцы восстановятся ${['к воскресенью', 'к понедельнику', 'ко вторнику', 'к среде', 'к четвергу', 'к пятнице', 'к субботе'][(new Date().getDay() + 2) % 7]} — тогда и вернёмся сильнее.`,
      sentToTelegram: false, // mock: нет реального бота
      text: '',
    };
    report.text = [
      `💪 Тренировка «${report.title}» завершена`,
      `Подходы: ${report.doneSets}/${report.totalSets}${timeBox ? ` · сжата под ${timeBox.minutes} мин, по плану было ${timeBox.plannedSets}` : ''} · Тоннаж: ${report.tonnageKg} кг · ${durationMin} мин${calories ? ` · ~${calories} ккал` : ''}`,
      ...prs.map((p) => `🏆 Рекорд: ${p.exercise} — ≈ ${p.e1rm} кг на раз${p.prevE1rm ? ` (было ${p.prevE1rm})` : ''}`),
      `🔥 Серия: ${report.streakWeeks} нед. подряд`,
      pkg ? `Пакет: осталось ${Math.max(0, pkg.totalSessions - pkg.usedSessions)} из ${pkg.totalSessions} занятий` : '',
    ].filter(Boolean).join('\n');
    // демо-карта нагрузки: мышцы упражнений тренировки краснеют, остальные серые
    const loaded = new Set(w.exercises.flatMap((e) => e.muscles));
    report.muscles = MUSCLE_GROUPS.map((g) => ({
      muscle: g.slug,
      score: loaded.has(g.slug) ? 15 : null,
      status: loaded.has(g.slug) ? ('fatigued' as const) : null,
    }));
    return { ok: true as const, carryOverId, report };
  },

  async getMeasurements(clientId) {
    await delay(120);
    // копия, как с сервера: тот же массив кэш счёл бы неизменившимся, и новый вес не появился бы
    return [...(measurements[clientId] ?? [])];
  },
  async getMeasurementZones(clientId) {
    await delay(60);
    return measurementZones[clientId] ?? DEFAULT_MEASUREMENT_ZONES;
  },
  async setMeasurementZones(clientId, zones) {
    await delay(60);
    measurementZones[clientId] = zones;
    return zones;
  },
  async addMeasurement(clientId, m) {
    await delay(120);
    const list = measurements[clientId] ?? (measurements[clientId] = []);
    const rec: BodyMeasurement = { id: uid('m'), ...m };
    list.unshift(rec);
    // keep client weight in sync (used for calories)
    if (m.weightKg) {
      const c = clients.find((x) => x.id === clientId);
      if (c) c.currentWeightKg = m.weightKg;
    }
    return list;
  },
  async deleteMeasurement(measurementId) {
    await delay(80);
    for (const clientId of Object.keys(measurements)) {
      const list = measurements[clientId]!;
      const idx = list.findIndex((m) => m.id === measurementId);
      if (idx < 0) continue;
      list.splice(idx, 1);
      const latestWeight = list.find((m) => m.weightKg != null)?.weightKg ?? null;
      const c = clients.find((x) => x.id === clientId);
      if (c) c.currentWeightKg = latestWeight;
      return;
    }
  },
  async getNutrition(clientId, date) {
    await delay(120);
    return nutritionDay(clientId, date);
  },
  async addNutritionEntry(clientId, input) {
    await delay(150);
    const today = localDay();
    const date = input.date && input.date < today ? input.date : today;
    const time = date === today ? nowTime() : '12:00';
    // Б/Ж/У храним в самой записи: иначе при удалении приёма их нечего было бы вычесть
    const meal: MockFood = {
      id: uid('meal'), name: input.name, kcal: input.kcal, time, protein: input.protein, fat: input.fat, carbs: input.carbs,
      meal: input.meal ?? mealSlotAt(new Date().getHours()), source: 'manual', date,
    };
    foodLogOf(clientId).push(meal);
    return { id: meal.id, name: meal.name, kcal: meal.kcal, time };
  },
  async addNutritionItems(clientId, input) {
    await delay(180);
    const today = localDay();
    const date = input.date && input.date < today ? input.date : today;
    const time = date === today ? nowTime() : '12:00';
    for (const i of input.items) {
      foodLogOf(clientId).push({ id: uid('meal'), ...i, time, meal: input.meal, source: input.source, photoId: input.photoId ?? null, date });
    }
    return { count: input.items.length };
  },
  async commentMeal(clientId, input) {
    await delay(120);
    const byDate = (mealComments[clientId] ??= {});
    const list = (byDate[input.date] ?? []).filter((c) => c.meal !== input.meal);
    if (input.text.trim()) list.push({ meal: input.meal, text: input.text.trim(), at: new Date().toISOString() });
    byDate[input.date] = list;
  },
  async setWater(clientId, glasses, date) {
    await delay(60);
    const d = date ?? localDay();
    (mockWater[clientId] ??= {})[d] = glasses;
    const goal = waterGoalGlasses(weightOf(clientId));
    // как на сервере: дошёл до нормы — привычка «Вода» отмечена сама
    const days = (mockHabitDays[clientId] ??= {});
    const set = new Set(days[d] ?? []);
    if (glasses >= goal) set.add('water'); else set.delete('water');
    days[d] = [...set];
    return { glasses, goal };
  },
  async setFoodReminders(clientId, on) {
    await delay(80);
    mockFoodReminders[clientId] = on;
  },
  async recognizeFoodPhoto(_clientId, photo) {
    await delay(1400); // как живая модель: пара секунд
    foodAiLeft = Math.max(0, foodAiLeft - 1);
    const photoId = uid('ph');
    mealPhotos[photoId] = URL.createObjectURL(photo);
    return {
      photoId,
      items: [
        { name: 'Гречка отварная', grams: 180, kcal: 198, protein: 7, fat: 2, carbs: 38 },
        { name: 'Куриная грудка запечённая', grams: 150, kcal: 248, protein: 46, fat: 6, carbs: 0 },
        { name: 'Салат из огурцов и помидоров', grams: 120, kcal: 30, protein: 1, fat: 0, carbs: 6 },
      ],
      note: 'Заправки в салате не видно — если там масло, это ещё около 90 ккал.',
      notFood: false,
      left: foodAiLeft,
    };
  },
  async recognizeFoodLabel(_clientId, _photo) {
    await delay(1200);
    foodAiLeft = Math.max(0, foodAiLeft - 1);
    // демо: греческий йогурт 2%, упаковка 140 г
    return {
      items: [{ name: 'Греческий йогурт 2%', grams: 100, kcal: 66, protein: 8, fat: 2, carbs: 4 }],
      note: null, notFood: false, left: foodAiLeft, photoId: null, label: { packageGrams: 140 },
    };
  },
  async getInsights(clientId) {
    await delay(110);
    const byDate = new Map<string, number>();
    for (const m of foodLogOf(clientId)) if (m.date) byDate.set(m.date, (byDate.get(m.date) ?? 0) + m.kcal);
    // Анна записывает весь месяц — расход посчитан; остальные ещё только начали
    if (clientId === 'cl_anna') {
      const target = (DEMO_NUTRITION.cl_anna ?? { targetKcal: 1900 }).targetKcal;
      for (let ago = 7; ago <= 27; ago++) if (ago % 9 !== 0) byDate.set(localDay(-ago), Math.round(target * (0.9 + ((ago * 7) % 13) / 60)));
    }
    const client = clients.find((c) => c.id === clientId);
    const goal = goalFromText(client?.primaryGoal);
    return {
      today: localDay(),
      goal: goal === 'loss' ? 'lose' as const : goal === 'gain' ? 'gain' as const : 'keep' as const,
      level: client?.experienceLevel === 'beginner' || client?.experienceLevel === 'advanced' ? client.experienceLevel : 'intermediate' as const,
      foodDays: [...byDate.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([date, kcal]) => ({ date, kcal })),
      muscleWeeks: DEMO_MUSCLE_WEEKS[clientId] ?? [],
    };
  },
  async getLoadWeeks(clientId) {
    await delay(90);
    const now = new Date();
    const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7), 12);
    // демо: ровно, потом неделя с перебором — видно и коридор, и выход за него
    const sets = clientId === 'cl_anna' ? [32, 36, 34, 38, 40, 38, 42, 61, 44, 18] : [0, 0, 20, 24, 22, 26, 25, 27, 24, 9];
    return {
      today: now.toLocaleDateString('en-CA'),
      weeks: sets.map((s, i) => ({ start: new Date(monday.getTime() + (i - 9) * 7 * 86_400_000).toLocaleDateString('en-CA'), sets: s, tonnageKg: s * 410 })),
    };
  },
  async getExerciseNotes(clientId, exerciseIds, excludeWorkoutId) {
    await delay(80);
    const fromWorkouts = Object.values(workouts)
      .filter((w) => w.clientId === clientId && w.status === 'completed' && w.id !== excludeWorkoutId)
      .flatMap((w) => w.exercises.filter((e) => e.note?.trim()).map((e) => ({ id: e.id, clientId, exerciseId: e.exerciseId, workoutId: w.id, date: (w.completedAt ?? new Date().toISOString()).slice(0, 10), text: e.note!.trim() })));
    const notes: Record<string, Array<{ id: string; workoutId: string; date: string; text: string }>> = {};
    for (const n of [...fromWorkouts, ...mockExerciseNotes.filter((x) => x.clientId === clientId)].sort((a, b) => b.date.localeCompare(a.date))) {
      if (!exerciseIds.includes(n.exerciseId)) continue;
      (notes[n.exerciseId] ??= []).push({ id: n.id, workoutId: n.workoutId, date: n.date, text: n.text });
    }
    return { notes };
  },
  async deleteExerciseNote(noteId) {
    await delay(80);
    const i = mockExerciseNotes.findIndex((x) => x.id === noteId);
    if (i >= 0) mockExerciseNotes.splice(i, 1);
    for (const w of Object.values(workouts)) for (const e of w.exercises) if (e.id === noteId) e.note = null;
    return { ok: true as const };
  },
  async getExerciseProgress(clientId) {
    await delay(140);
    // демо: восемь недель истории по нескольким упражнениям — рост с откатами, как в жизни
    const day = 86_400_000;
    const now = Date.now();
    const seed = clientId.length;
    // от и до за восемь тренировок — по силовым клиента (DEMO_STRENGTH): последний жим Анны
    // 42,5 × 8, как в её программе (≈54 на раз при 1ПМ 55), а не 77,5 × 8, как было у всех
    const h = DEMO_LIFT_HISTORY[clientId] ?? DEMO_LIFT_HISTORY.default!;
    const plan: Array<{ id: string; kind: 'weight' | 'reps' | 'time'; from: number; to: number; reps: number; step: number }> = [
      { id: 'ex_bench_press', kind: 'weight', from: h.bench[0], to: h.bench[1], reps: 8, step: 2.5 },
      { id: 'ex_squat', kind: 'weight', from: h.squat[0], to: h.squat[1], reps: 8, step: 2.5 },
      { id: 'ex_lat_pulldown', kind: 'weight', from: h.lat[0], to: h.lat[1], reps: 10, step: 2.5 },
      { id: 'ex_db_curl', kind: 'weight', from: h.curl[0], to: h.curl[1], reps: 12, step: 1 },
      { id: 'ex_pullup', kind: 'reps', from: h.pull[0], to: h.pull[1], reps: 0, step: 1 },
      { id: 'ex_plank', kind: 'time', from: h.plank[0], to: h.plank[1], reps: 0, step: 5 },
    ];
    const exercises = plan.map((p, pi) => {
      const ex = exerciseById(p.id);
      const sessions = Array.from({ length: 8 }, (_, i) => {
        const dip = (i + pi + seed) % 5 === 3 ? 1 : 0; // иногда хуже прошлого раза
        const step = (n: number) => Math.round((p.from + ((p.to - p.from) * Math.max(0, n)) / 7) / p.step) * p.step;
        const weightKg = p.kind === 'weight' ? step(i - dip) : 0;
        const reps = p.kind === 'weight' ? p.reps : step(i - dip);
        const at = now - (7 * (7 - i) + pi) * day;
        // как считает сервер: с запасом из тяжести подхода (в демо — обычные RPE 8, запас 2);
        // без него первый же подход любой тренировки в демо объявлялся «новым рекордом»
        const value = p.kind === 'weight' ? Math.round(estimate1rm(weightKg, reps, 2) * 10) / 10 : reps;
        return { at, date: new Date(at).toISOString().slice(0, 10), value, weightKg, reps };
      });
      const tr = exerciseTrend(sessions.map((x) => ({ at: x.at, value: x.value })), now)!;
      return {
        exerciseId: p.id, name: ex?.nameRu ?? p.id, mediaId: ex?.mediaId ?? null, kind: p.kind,
        sessions: sessions.map(({ at: _a, ...x }) => x),
        first: tr.first, best: tr.best, last: tr.last, changePct: tr.changePct, monthPct: tr.monthPct,
        lastDate: sessions[sessions.length - 1]!.date, count: sessions.length,
      };
    }).sort((a, b) => b.lastDate.localeCompare(a.lastDate));
    return { exercises };
  },
  async ensureSelfClient() {
    // в демо «я как клиент» — Анна: у неё программа, питание и прогресс для показа
    return { id: 'cl_anna', created: false };
  },
  async getCoachDay() {
    await delay(100);
    const now = new Date();
    const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7));
    const key = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const today = key(now);
    // те же записи, что в «Расписании»: проведённые на прошедших днях и записанные с сегодня —
    // раньше проведённые были выдуманы, и «Неделя» спорила с расписанием (18 против 13)
    const doneList = demoDoneSince(key(monday));
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const week = Array.from({ length: 7 }, (_, i) => {
      const d = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + i);
      const date = key(d);
      const planned = schedule.filter((s) => key(new Date(s.scheduledAt)) === date && new Date(s.scheduledAt) >= startOfToday).length;
      const done = doneList.filter((s) => key(new Date(s.scheduledAt)) === date).length;
      return { date, planned, done };
    });
    const t = week.find((d) => d.date === today)!;
    return { today, todayDone: t.done, todayTotal: t.done + t.planned, week, clients: clients.length, activeClients: Math.max(0, clients.length - 1), foodTrackers: 3 };
  },
  async getNutritionAnalytics() {
    await delay(120);
    return [
      { clientId: 'cl_mikhail', clientName: 'Михаил Орлов', flag: 'silent' as const, loggedDays: 3, kcalPct: 88, proteinPct: 92, daysSinceLast: 3 },
      { clientId: 'cl_anna', clientName: 'Анна Соколова', flag: 'lowProtein' as const, loggedDays: 6, kcalPct: 96, proteinPct: 68, daysSinceLast: 0 },
      { clientId: 'cl_dmitry', clientName: 'Дмитрий Ким', flag: 'ok' as const, loggedDays: 5, kcalPct: 101, proteinPct: 97, daysSinceLast: 0 },
    ];
  },
  async getQuickFoods(clientId) {
    await delay(100);
    const log = foodLogOf(clientId);
    const today = localDay();
    const yesterday = localDay(-1);
    const asItem = (m: MockFood) => ({ name: m.name, grams: m.grams ?? 0, kcal: m.kcal, protein: m.protein ?? 0, fat: m.fat ?? 0, carbs: m.carbs ?? 0 });
    const frequent = frequentFoods(log.map((m, i) => ({ ...asItem(m), at: i, meal: m.meal ?? null })), 12)
      .map((f) => ({ ...f, meal: (f.meal as import('@fit/shared').MealSlot | null) ?? null }));
    const todaySlots = new Set(log.filter((m) => m.date === today).map((m) => m.meal));
    const slots: import('@fit/shared').MealSlot[] = ['breakfast', 'lunch', 'snack', 'dinner'];
    const yest = slots.map((meal) => {
      const list = log.filter((m) => m.date === yesterday && m.meal === meal);
      return { meal, kcal: list.reduce((t, m) => t + m.kcal, 0), items: list.map(asItem) };
    }).filter((g) => g.items.length && !todaySlots.has(g.meal));
    return { frequent, yesterday: yest };
  },
  async recognizeFoodText(_clientId, text) {
    await delay(900);
    // демо: знакомые слова — по справочнику, остальное — типичной порцией
    const known: Array<[RegExp, import('@fit/shared').FoodItem]> = [
      [/яйц/i, { name: 'Яйца варёные, 2 шт', grams: 110, kcal: 157, protein: 14, fat: 11, carbs: 1 }],
      [/тост|хлеб/i, { name: 'Тост из белого хлеба', grams: 30, kcal: 79, protein: 3, fat: 1, carbs: 15 }],
      [/масл/i, { name: 'Сливочное масло', grams: 10, kcal: 75, protein: 0, fat: 8, carbs: 0 }],
      [/банан/i, { name: 'Банан', grams: 120, kcal: 107, protein: 1, fat: 0, carbs: 26 }],
      [/творог/i, { name: 'Творог 5%', grams: 150, kcal: 181, protein: 26, fat: 8, carbs: 4 }],
      [/овсян|каш/i, { name: 'Овсяная каша на молоке', grams: 250, kcal: 255, protein: 9, fat: 8, carbs: 36 }],
      [/кофе|капучино|латте/i, { name: 'Капучино', grams: 250, kcal: 110, protein: 6, fat: 5, carbs: 9 }],
    ];
    foodAiLeft = Math.max(0, foodAiLeft - 1);
    const items = known.filter(([re]) => re.test(text)).map(([, i]) => i);
    if (!items.length) items.push({ name: text.trim().slice(0, 40) || 'Блюдо', grams: 250, kcal: 320, protein: 18, fat: 12, carbs: 34 });
    return { items, note: null, notFood: false, left: foodAiLeft };
  },
  async deleteNutritionEntry(entryId) {
    await delay(80);
    for (const clientId of Object.keys(foodLog)) {
      foodLog[clientId] = foodLog[clientId]!.filter((m) => m.id !== entryId);
    }
  },
  async generateNutritionPlan(clientId) {
    await delay(700); // simulate AI
    // как и сервер, сразу сохраняем — план переживает закрытие панели
    // под нормы клиента (как на сервере): демо-меню масштабируем к его калориям
    const t = mockDayTargets(clientId);
    const k = t.kcal / 2100;
    const meal = (name: string, time: string, kcal: number, protein: number, fat: number, carbs: number, items: string[]) => ({
      name, time, kcal: Math.round(kcal * k), protein: Math.round(protein * k), fat: Math.round(fat * k), carbs: Math.round(carbs * k), items,
    });
    const plan: import('@fit/shared').NutritionPlan = {
      targetKcal: t.kcal, protein: t.protein, fat: t.fat, carbs: t.carbs, goal: 'maintain',
      notes: 'Ориентировочный план — тренер корректирует под предпочтения (демо).',
      meals: [
        meal('Завтрак', '08:00', 520, 35, 18, 55, ['Овсянка на молоке', '2 яйца', 'Банан']),
        meal('Обед', '13:00', 740, 55, 22, 80, ['Куриная грудка', 'Гречка', 'Овощной салат']),
        meal('Перекус', '16:30', 320, 25, 12, 25, ['Творог 5%', 'Горсть орехов']),
        meal('Ужин', '19:30', 520, 35, 18, 50, ['Запечённая рыба', 'Овощи гриль', 'Немного риса']),
      ],
    };
    savedNutritionPlans[clientId] = { plan, savedAt: new Date().toISOString() };
    return plan;
  },
  async getSavedNutritionPlan(clientId) {
    await delay(80);
    return savedNutritionPlans[clientId] ?? null;
  },
  async saveNutritionPlan(clientId, plan, opts) {
    await delay(200);
    savedNutritionPlans[clientId] = { plan, savedAt: new Date().toISOString() };
    if (opts?.applyTargets === true) mockTargets[clientId] = { kcal: plan.targetKcal, protein: plan.protein, fat: plan.fat, carbs: plan.carbs };
    if (opts?.applyTargets === false) delete mockTargets[clientId];
    return savedNutritionPlans[clientId]!;
  },
  async setNutritionTargets(clientId, targets) {
    await delay(150);
    if (targets) mockTargets[clientId] = targets; else delete mockTargets[clientId];
  },
  async sendNutritionPlan(clientId) {
    await delay(250);
    if (!savedNutritionPlans[clientId]) throw new Error('PLAN_NOT_SAVED');
    return { sent: true }; // mock: имитируем отправку в Telegram
  },
  async sendArticle(_clientId, _articleId) {
    await delay(250);
    return { sent: true };
  },
  async getProgress(clientId) {
    await delay(120);
    return DEMO_PROGRESS[clientId] ?? DEMO_PROGRESS.cl_anna!;
  },

  async parseWorkoutText(_clientId, text) {
    await delay(500); // simulate "thinking"
    return parseText(text);
  },
  async transcribeAudio(_clientId, _audio) {
    await delay(700); // simulate STT round-trip
    return { text: 'жим лёжа 60 на 8, три подхода' };
  },
  async generateWorkout(req) {
    await delay(900); // simulate "thinking"
    const readiness = buildReadiness(req.clientId);
    // анкета влияет на веса так же, как на сервере — иначе в разработке видно не то, что у людей
    const cl = clients.find((c) => c.id === req.clientId);
    const profile: StrengthProfile = {
      bodyWeightKg: cl?.currentWeightKg ?? null,
      sex: cl?.sex ?? null,
      level: cl?.experienceLevel ?? null,
    };
    const result = req.mode === 'week' ? generatePlan(req, readiness) : generate(req, readiness, profile);
    const strength = resolveMockStrength(req.clientId, req.baselines, req.note);
    applyMockStrength(result, strength.baselines, req.intensity);
    const basis = `Веса — от силовых клиента: ${LIFTS.map((l) => `${strength.baselines[l].kg}`).join(' / ')} кг (жим / присед / становая / жим стоя / тяга).`;
    if ('days' in result) result.explanation = `${result.explanation} ${basis}`;
    else result.coachNotes = `${result.coachNotes ?? ''} ${basis}`.trim();
    return result;
  },

  async getPlans() {
    await delay(80);
    const self = useApp.getState().session?.tenant.type === 'self';
    return PLANS.filter((p) => p.public && p.audience === (self ? 'self' : 'coach'));
  },
  async getFlags() {
    return { flags: {} };
  },
  async setFlags() {
    return { saved: 0 };
  },
  async trackEvents() {
    return { saved: 0 };
  },
  async adminWhoami() {
    // демо: статистику видит тренер — чтобы страницу можно было посмотреть
    return { admin: useApp.getState().session?.role === 'owner' && useApp.getState().session?.tenant.type !== 'self' };
  },
  async adminStats(q: { days: number; src?: string }) {
    await delay(120);
    return mockAdminStats(q.days, q.src);
  },
  async adminPerson(userId: string) {
    await delay(80);
    return mockAdminPerson(userId);
  },
  async adminFriction() {
    await delay(80);
    // демо: как выглядит сводка, когда люди спотыкаются
    return {
      from: new Date(Date.now() - 6 * 86_400_000).toISOString(),
      problems: [
        { name: 'rage_tap', key: 'Начать', path: '/me', n: 7, users: 3 },
        { name: 'toast', key: 'Не удалось сохранить', path: '/clients/:id/workout', n: 4, users: 2 },
        { name: 'api_error', key: '/clients/:id/program/ai · NETWORK_ERROR', path: '/me/program', n: 3, users: 2 },
        { name: 'dead_tap', key: 'Готовность', path: '/me', n: 5, users: 2 },
        { name: 'slow', key: '/me/client · 6 с', path: '/me', n: 2, users: 1 },
        { name: 'js_error', key: "Cannot read properties of undefined (reading 'weeks')", path: '/me/program', n: 1, users: 1 },
      ],
      exits: [
        { name: 'app_hidden', key: '', path: '/role', n: 9, users: 6 },
        { name: 'app_hidden', key: '', path: '/today', n: 6, users: 4 },
        { name: 'app_hidden', key: '', path: '/clients', n: 3, users: 2 },
      ],
      taps: [
        { name: 'tap', key: 'Я тренер', path: '/role', n: 14, users: 12 },
        { name: 'tap', key: 'Добавить клиента', path: '/clients', n: 9, users: 6 },
        { name: 'tap', key: 'Начать', path: '/me', n: 8, users: 5 },
      ],
      screens: [
        { path: '/role', visits: 20, medianSec: 34 },
        { path: '/today', visits: 15, medianSec: 12 },
        { path: '/clients', visits: 11, medianSec: 21 },
      ],
    };
  },
  async getSubscription() {
    await delay(80);
    const self = useApp.getState().session?.tenant.type === 'self';
    const mockSub = subFor();
    const plan = PLANS.find((p) => p.code === mockSub.planCode);
    return {
      planCode: mockSub.planCode,
      status: mockSub.status,
      currentClients: self ? 1 : clients.length,
      maxClients: plan?.maxClients ?? 1,
      currentPeriodEnd: mockSub.end,
      audience: self ? 'self' as const : 'coach' as const,
      // демо: ?live=1 — как будто онлайн-оплата подключена
      billingLive: new URLSearchParams(window.location.search).has('live'),
      trialEndsAt: mockSub.status === 'trialing' ? mockSub.end : null,
      discountPct: self ? 0 : 50,
      foundingLeft: self ? 0 : 37,
      cancelAtPeriodEnd: mockSub.cancel,
      savedMethod: mockSub.status === 'active' ? mockSub.card ?? null : null,
      waitlisted: mockWaitlisted,
    };
  },
  async getWeekReview() {
    await delay(120);
    // демо: прошлая неделя — 2 из 3, жим вырос, присед встал; ?weekai=0 — бесплатный разбор уже был
    const today = new Date();
    const monday = new Date(today); monday.setDate(today.getDate() - ((today.getDay() + 6) % 7) - (today.getDay() === 0 ? 0 : 7));
    const weekStart = monday.toLocaleDateString('en-CA');
    return {
      weekStart,
      review: {
        weekStart, workouts: 2, goal: 3, prevWorkouts: 3, sets: 34, tonnageKg: 9840, prevTonnageKg: 11200,
        gains: [{ exerciseId: 'bench', name: 'Жим лёжа', best: { weight: 47.5, reps: 8 }, gainKg: 2.5 }],
        stalls: [{ exerciseId: 'squat', name: 'Присед со штангой', best: { weight: 60, reps: 6 }, sessions: 3 }],
        paused: false, verdict: 'short' as const,
        tips: [
          'Было 2 из 3. Выбери 3 дня, когда точно получится, и поставь тренировки в расписание заранее.',
          'Присед со штангой — 3 тренировки без роста. Сделай раз полегче: 54 кг на те же повторы, потом снова вверх — так выходят из застоя.',
          'Жим лёжа: +2,5 кг к максимуму. Работает — продолжай по программе, не торопи веса.',
        ],
      },
      ai: mockWeekAi,
      aiLeft: new URLSearchParams(window.location.search).get('weekai') === '0' ? 0 : mockWeekAi ? 0 : 1,
      aiAvailable: true,
      pro: false,
    };
  },
  async askWeekReviewAI() {
    await delay(900);
    mockWeekAi = {
      text: 'Две тренировки из трёх и +2,5 кг в жиме — жим растёт, программа работает. Присед третью тренировку стоит на 60 × 6: в среду сделай его на 54 кг с теми же повторами, а в пятницу вернись к 60 — после лёгкого раза обычно идёт рост. Главное на этой неделе — три тренировки: поставь их на пн, ср и пт заранее, чтобы не решать каждый день заново.',
      at: new Date().toISOString(),
    };
    return mockWeekAi;
  },
  async joinProWaitlist() {
    await delay(200);
    mockWaitlisted = true;
    return { joined: true as const, position: 12 };
  },
  async createCheckout(planCode, period = 'month') {
    await delay(300);
    // mock: no real provider — return an in-app stub confirmation URL
    return { checkoutUrl: `${location.origin}/profile?stub_payment=1&plan=${planCode}&period=${period}`, paymentId: uid('pay'), provider: 'manual' };
  },
  async confirmStubPayment(_paymentId, planCode, period = 'month') {
    await delay(150);
    const end = new Date(); end.setMonth(end.getMonth() + (period === 'year' ? 12 : 1));
    Object.assign(subFor(), { planCode, status: 'active', end: end.toISOString().slice(0, 10), cancel: false, card: 'Карта •• 4242' });
    return { ok: true as const };
  },
  async cancelSubscription() {
    await delay(100);
    subFor().cancel = true;
  },
  async getConsent() {
    await delay(40);
    const s = useApp.getState().session;
    return { required: s?.role === 'client' || s?.tenant.type === 'self', health: mockConsentAt };
  },
  async deleteMyData() {
    // демо: ничего не стираем — данные демо и так в памяти
    await delay(400);
  },
  async getCoachFirstSteps() {
    await delay(60);
    // демо-тренер давно работает — всё сделано, карточки нет
    return { clients: clients.length, connected: clients.length, programs: 2, scheduled: 4, workouts: 12, firstClientId: clients[0]?.id ?? null, firstUnconnectedId: null };
  },
  async getClientInvite(clientId) {
    await delay(60);
    // демо-клиенты уже в приложении; заведённые в демо вручную — ещё нет
    return clientId.startsWith('cl_') ? { connected: true } : { connected: false, code: 'inv_cDEMO', deeplink: 'https://t.me/FitTrenerAI_Bot?start=inv_cDEMO' };
  },
  async requestAccountDeletion() {
    await delay(200);
  },
  async giveHealthConsent() {
    await delay(120);
    mockConsentAt ??= new Date().toISOString();
  },
  async resumeSubscription() {
    await delay(100);
    subFor().cancel = false;
  },
  async unlinkPaymentMethod() {
    await delay(150);
    Object.assign(subFor(), { card: null, cancel: true });
  },
  async syncBilling() {
    await delay(100);
    return { status: 'none' as const };
  },
  async getCoachChatAccess() {
    await delay(60);
    const self = useApp.getState().session?.tenant.type === 'self';
    return { available: true, withCoach: !self };
  },
  async getInvite() {
    await delay(80);
    return mockInvite;
  },
  async rotateInvite() {
    await delay(120);
    mockInvite = makeMockInvite();
    return mockInvite;
  },
  async getFriendLink() {
    await delay(60);
    return { code: 'fr_demo', url: 'https://t.me/FitTrenerAI_Bot?startapp=fr_demo', joined: 1, rewarded: 0 };
  },
  async getReferral() {
    await delay(80);
    const code = `ref_${Math.random().toString(36).slice(2, 10)}`;
    return {
      code,
      deeplink: `https://t.me/FitTrenerAIbot?start=${code}`,
      miniAppLink: `https://t.me/FitTrenerAIbot?startapp=${code}`,
      referredCount: 2,
      monthsEarned: 2,
      badge: 'Наставник',
    };
  },

  /* ---- training packages ---- */
  async getPackages(clientId) {
    await delay(80);
    return packages.filter((p) => p.clientId === clientId);
  },
  async addPackage(clientId, input) {
    await delay(150);
    for (const p of packages) if (p.clientId === clientId && p.status === 'active') p.status = 'archived';
    const period = { months: input.periodMonths ?? null, days: input.periodDays ?? null };
    const pkg: TrainingPackage = {
      id: uid('pkg'), clientId, totalSessions: isPeriod(period) ? 0 : input.totalSessions, usedSessions: 0,
      priceRub: input.priceRub, status: 'active', autoDeduct: isPeriod(period) ? false : input.autoDeduct ?? true,
      purchasedAt: new Date().toISOString().slice(0, 10), note: input.note ?? null,
      periodMonths: period.months, periodDays: period.days,
      endsAt: isPeriod(period) ? periodEnd(new Date(), period).toISOString().slice(0, 10) : null,
    };
    packages.unshift(pkg);
    return pkg;
  },
  async markPackageSession(packageId, dir) {
    await delay(100);
    const pkg = packages.find((p) => p.id === packageId);
    if (!pkg) throw new Error('PACKAGE_NOT_FOUND');
    if (pkg.status === 'archived') throw new Error('PACKAGE_ARCHIVED');
    pkg.usedSessions = pkg.endsAt ? Math.max(0, pkg.usedSessions + dir) : Math.max(0, Math.min(pkg.totalSessions, pkg.usedSessions + dir));
    pkg.status = pkg.usedSessions >= pkg.totalSessions ? 'exhausted' : 'active';
    return pkg;
  },

  /* ---- счета (мок): «клиент» сам отмечает оплату через пару секунд, чтобы в демо
     был виден весь путь — счёт ушёл → клиент сообщил → подтвердить ---- */
  async getInvoices(clientId) {
    await delay(80);
    return invoices.filter((i) => i.clientId === clientId);
  },
  async createInvoice(clientId, input) {
    await delay(200);
    if (!coachSettings.paymentDetails) throw new Error('NO_PAYMENT_DETAILS');
    const inv: import('./types.js').PackageInvoice = {
      id: uid('inv'), clientId, totalSessions: input.totalSessions, priceRub: input.priceRub,
      periodMonths: input.periodMonths ?? null, periodDays: input.periodDays ?? null,
      note: input.note ?? null, status: 'sent', createdAt: new Date().toISOString(), claimedAt: null, paidAt: null,
    };
    invoices.unshift(inv);
    setTimeout(() => {
      if (inv.status === 'sent') { inv.status = 'claimed'; inv.claimedAt = new Date().toISOString(); }
    }, 2500);
    return { ...inv };
  },
  async confirmInvoice(invoiceId) {
    await delay(150);
    const inv = invoices.find((i) => i.id === invoiceId);
    if (!inv) throw new Error('INVOICE_NOT_FOUND');
    if (inv.status === 'cancelled') throw new Error('INVOICE_CANCELLED');
    if (inv.status !== 'paid') {
      await mockApi.addPackage(inv.clientId, {
        totalSessions: inv.totalSessions, priceRub: inv.priceRub, note: inv.note ?? 'оплачен по счёту',
        periodMonths: inv.periodMonths ?? undefined, periodDays: inv.periodDays ?? undefined,
      });
      inv.status = 'paid';
      inv.paidAt = new Date().toISOString();
    }
    return { ...inv };
  },
  async cancelInvoice(invoiceId) {
    await delay(100);
    const inv = invoices.find((i) => i.id === invoiceId);
    if (!inv) throw new Error('INVOICE_NOT_FOUND');
    if (inv.status === 'paid') throw new Error('INVOICE_PAID');
    inv.status = 'cancelled';
    return { ...inv };
  },

  async getCoachSettings() {
    await delay(60);
    return { ...coachSettings };
  },
  async updateCoachSettings(patch) {
    await delay(100);
    coachSettings = {
      ...coachSettings,
      ...patch,
      ...(patch.paymentDetails !== undefined ? { paymentDetails: patch.paymentDetails?.trim() || null } : {}),
    };
    return { ...coachSettings };
  },
  async getCalendarLink() {
    await delay(60);
    const url = 'https://fittrenerai1.romardanyan.workers.dev/api/calendar/demo.ics';
    return { url, webcalUrl: url.replace(/^https?:\/\//, 'webcal://') };
  },

  /* ---- program templates ---- */
  async getTemplates() {
    await delay(80);
    return templates;
  },
  async saveTemplate(title, exercises) {
    await delay(120);
    const t: WorkoutTemplate = { id: uid('tpl'), title, exercises, createdAt: new Date().toISOString() };
    templates.unshift(t);
    return t;
  },
  async updateTemplate(id, title, exercises) {
    await delay(120);
    const t = templates.find((x) => x.id === id);
    if (!t) throw new Error('TEMPLATE_NOT_FOUND');
    t.title = title;
    t.exercises = exercises;
    return t;
  },
  async deleteTemplate(id) {
    await delay(80);
    const i = templates.findIndex((t) => t.id === id);
    if (i >= 0) templates.splice(i, 1);
  },

  /* ---- кастомное видео (в моке — object URL загруженного файла) ---- */
  async getExerciseVideo(exerciseId) {
    await delay(60);
    return customVideos[exerciseId] ? { fileId: customVideos[exerciseId]! } : null;
  },
  async uploadExerciseVideo(exerciseId, file) {
    await delay(300);
    const u = URL.createObjectURL(file);
    customVideos[exerciseId] = u;
    return { fileId: u };
  },
  async deleteExerciseVideo(exerciseId) {
    await delay(60);
    delete customVideos[exerciseId];
  },

  /* ---- аватарки (в моке — object URL загруженного файла, как и видео техники) ---- */
  async uploadMyAvatar(file) {
    await delay(250);
    myAvatar = URL.createObjectURL(file);
    return { fileId: myAvatar };
  },
  async deleteMyAvatar() {
    await delay(60);
    myAvatar = null;
  },
  async uploadClientAvatar(clientId, file) {
    await delay(250);
    const cl = clients.find((c) => c.id === clientId);
    if (!cl) throw new Error('CLIENT_NOT_FOUND');
    const u = URL.createObjectURL(file);
    cl.avatarFileId = u;
    return { fileId: u };
  },
  async deleteClientAvatar(clientId) {
    await delay(60);
    const cl = clients.find((c) => c.id === clientId);
    if (cl) cl.avatarFileId = null;
  },
  async shareReportCard() {
    await delay(400);
    return { sent: true };
  },
  async sendProgressCard() {
    await delay(400);
    return { sent: true };
  },
  async notifyRestOver() {
    await delay(200);
    return { sent: true };
  },

  async getTodayCheckIns() {
    await delay(80);
    // демо: отметки, сделанные в этой сессии, плюс пара заготовленных
    const own = Object.entries(checkIns).flatMap(([clientId, list]) => {
      const row = list.find((r) => r.date === todayKey());
      const c = clients.find((x) => x.id === clientId);
      return row && c ? [{ clientId, clientName: c.fullName, sleep: row.sleepQuality, soreness: row.soreness, energy: row.energy, note: row.note ?? null }] : [];
    });
    const demo = [
      { clientId: 'cl_mikhail', clientName: 'Михаил Орлов', sleep: 2, soreness: 3, energy: 2, note: 'Сдавал проект, спал 5 часов' },
    ].filter((d) => !own.some((o) => o.clientId === d.clientId) && clients.some((c) => c.id === d.clientId));
    return [...own, ...demo];
  },
  async getTodayCheckIn(clientId) {
    await delay(60);
    const row = (checkIns[clientId] ?? []).find((r) => r.date === todayKey());
    return row ? { sleepQuality: row.sleepQuality, soreness: row.soreness, energy: row.energy, note: row.note } : null;
  },
  async submitCheckIn(clientId, input) {
    await delay(150);
    const list = checkIns[clientId] ?? (checkIns[clientId] = []);
    const idx = list.findIndex((r) => r.date === todayKey());
    const row = { ...input, date: todayKey() };
    if (idx >= 0) list[idx] = row; else list.unshift(row);
  },
  async getRecentCheckIns(clientId) {
    await delay(80);
    return (checkIns[clientId] ?? []).slice(0, 7);
  },

  async getSetVideos(setId) {
    await delay(60);
    return setVideos[setId] ?? [];
  },
  async uploadSetVideo(setId, file) {
    await delay(300);
    const v: import('./types.js').SetVideo = {
      id: uid('sv'), fileId: URL.createObjectURL(file), coachNote: null, createdAt: new Date().toISOString(),
    };
    setVideos[setId] = [v, ...(setVideos[setId] ?? [])];
    return v;
  },
  async deleteSetVideo(mediaId) {
    await delay(60);
    for (const k of Object.keys(setVideos)) setVideos[k] = (setVideos[k] ?? []).filter((v) => v.id !== mediaId);
  },

  /* ---- фото-прогресс (мок: object URL) ---- */
  async getProgressPhotos(clientId) {
    await delay(80);
    return progressPhotos[clientId] ?? [];
  },
  async uploadProgressPhoto(clientId, file, meta) {
    await delay(300);
    const p: import('./types.js').ProgressPhoto = {
      id: uid('ph'),
      fileId: URL.createObjectURL(file),
      weightKg: meta?.weightKg ?? null,
      note: meta?.note ?? null,
      takenAt: new Date().toISOString(),
    };
    progressPhotos[clientId] = [...(progressPhotos[clientId] ?? []), p];
    return p;
  },
  async updateProgressPhoto(photoId, meta) {
    await delay(120);
    let updated: import('./types.js').ProgressPhoto | null = null;
    for (const k of Object.keys(progressPhotos)) {
      progressPhotos[k] = (progressPhotos[k] ?? []).map((p) => {
        if (p.id !== photoId) return p;
        updated = {
          ...p,
          weightKg: meta.weightKg !== undefined ? meta.weightKg : p.weightKg,
          note: meta.note !== undefined ? meta.note : p.note,
          takenAt: meta.takenAt ?? p.takenAt,
        };
        return updated;
      });
    }
    return updated!;
  },
  async deleteProgressPhoto(photoId) {
    await delay(80);
    for (const k of Object.keys(progressPhotos)) {
      progressPhotos[k] = (progressPhotos[k] ?? []).filter((p) => p.id !== photoId);
    }
  },

  /* ---- расписание (мок) ---- */
  async getSchedule(opts) {
    await delay(80);
    const startOfToday = new Date(); startOfToday.setHours(0, 0, 0, 0);
    const planned = schedule
      .filter((s) => new Date(s.scheduledAt) >= startOfToday)
      .map((s) => ({ ...s, status: 'planned' as const }));
    // остаток оплаченных тренировок — как на сервере (действующие пакеты клиента)
    const packOf = (clientId: string) => {
      const act = packages.filter((p) => p.clientId === clientId && p.status === 'active');
      return act.length ? { packageLeft: act.reduce((n, p) => n + Math.max(0, p.totalSessions - p.usedSessions), 0), packageTotal: act.reduce((n, p) => n + p.totalSessions, 0) } : {};
    };
    return [...(opts?.from ? demoDoneSince(opts.from) : []), ...planned]
      .map((s) => ({ ...s, ...packOf(s.clientId) }))
      .sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt));
  },
  async scheduleSession(clientId, input) {
    await delay(150);
    const cl = clients.find((c) => c.id === clientId);
    const s: import('./types.js').ScheduledSession = {
      id: uid('sch'), clientId, clientName: cl?.fullName ?? 'Клиент',
      title: input.title?.trim() || 'Тренировка', scheduledAt: input.scheduledAt,
    };
    schedule.push(s);
    return s;
  },
  async rescheduleSession(workoutId, input) {
    await delay(120);
    const s = schedule.find((x) => x.id === workoutId);
    if (!s) throw new Error('SESSION_NOT_FOUND');
    if (input.scheduledAt !== undefined && input.scheduledAt !== s.scheduledAt) {
      s.scheduledAt = input.scheduledAt;
      s.clientResponse = null; // новое время — клиента спросят заново
    }
    if (input.title !== undefined) s.title = input.title.trim() || 'Тренировка';
    return { ...s };
  },
  async cancelScheduled(workoutId) {
    await delay(80);
    const i = schedule.findIndex((s) => s.id === workoutId);
    if (i >= 0) schedule.splice(i, 1);
  },

  async broadcast(clientIds, _text) {
    await delay(300);
    return { sent: clientIds.length, total: clientIds.length, noTelegram: 0 };
  },
  async getBroadcastTemplates() {
    await delay(80);
    return broadcastTemplates;
  },
  async saveBroadcastTemplate(title, text) {
    await delay(120);
    const t: import('./types.js').BroadcastTemplate = { id: uid('bt'), title: title.trim(), text: text.trim() };
    broadcastTemplates = [t, ...broadcastTemplates];
    return t;
  },
  async deleteBroadcastTemplate(id) {
    await delay(80);
    broadcastTemplates = broadcastTemplates.filter((t) => t.id !== id);
  },

  /* ---- заметки тренера ---- */
  async getNotes(clientId) {
    await delay(80);
    return notes[clientId] ?? [];
  },
  async addNote(clientId, text, opts) {
    await delay(120);
    const n: ClientNote = { id: uid('n'), text, toClient: opts?.toClient === true, createdAt: new Date().toISOString() };
    notes[clientId] = [n, ...(notes[clientId] ?? [])];
    // в демо Telegram нет — считаем, что сообщение дошло
    return { ...n, delivered: n.toClient };
  },
  async updateNote(noteId, text) {
    await delay(120);
    let updated: ClientNote | null = null;
    for (const k of Object.keys(notes)) {
      notes[k] = (notes[k] ?? []).map((n) => {
        if (n.id !== noteId) return n;
        updated = { ...n, text };
        return updated;
      });
    }
    return updated!;
  },
  async deleteNote(noteId) {
    await delay(80);
    for (const k of Object.keys(notes)) notes[k] = (notes[k] ?? []).filter((n) => n.id !== noteId);
  },
  async sendProgram(_clientId) {
    await delay(200);
    return { sent: true };
  },

  /* ---- «мой профиль» клиента (в моке — демо Анна) ---- */
  async getMyClient() {
    await delay(80);
    // копия, как с сервера: иначе кэш держал тот же объект, что правит updateMyClient,
    // и экран не видел перемен (вкладки не появлялись после анкеты до перезагрузки)
    const cl = clients.find((c) => c.id === 'cl_anna');
    return cl ? { ...cl } : null;
  },
  async getMyCoach() {
    await delay(60);
    return { name: 'Илья Тренер', avatarFileId: myAvatar, telegramPhotoUrl: null };
  },
  async getMyActiveWorkout() {
    await delay(60);
    // как сервер: идущая тренировка Анны (своя карточка в демо), если в ней есть жизнь
    const w = liveWorkoutOf('cl_anna');
    if (!w) return null;
    const sets = w.exercises.flatMap((e) => e.sets);
    return {
      id: w.id, clientId: w.clientId, title: w.title ?? 'Тренировка', startedAt: w.startedAt,
      exercisesCount: w.exercises.length, setsDone: sets.filter((x) => x.done).length, setsTotal: sets.length,
    };
  },
  async updateMyClient(patch) {
    await delay(150);
    const cl = clients.find((c) => c.id === 'cl_anna');
    if (!cl) throw new Error('CLIENT_NOT_FOUND');
    if (patch.fullName) cl.fullName = patch.fullName;
    if (patch.sex !== undefined) cl.sex = patch.sex;
    if (patch.birthDate !== undefined) cl.birthDate = patch.birthDate;
    if (patch.currentWeightKg !== undefined) cl.currentWeightKg = patch.currentWeightKg;
    if (patch.experienceLevel !== undefined) cl.experienceLevel = patch.experienceLevel;
    if (patch.primaryGoal !== undefined) cl.primaryGoal = patch.primaryGoal;
    if (patch.environment !== undefined) cl.environment = patch.environment;
    if (patch.heightCm !== undefined) cl.heightCm = patch.heightCm;
    if (patch.activityLevel !== undefined) cl.activityLevel = patch.activityLevel;
    if (patch.leagueVisible !== undefined) mockLeagueVisible = patch.leagueVisible;
    if (patch.anketa) cl.anketa = { ...(cl.anketa ?? {}), ...patch.anketa };
    return { ...cl };
  },

  /* ---- monthly client program ---- */
  async adaptProgramPreview(clientId, body) {
    await delay(150);
    const p = programs[clientId];
    const byId = new Map(EXERCISES.map((e) => [e.id, e]));
    const weeks = p?.weeks ?? [];
    const first = weeks[0]?.days[0]?.exercises[0];
    // демо: по первому упражнению план отстал от последней тренировки
    const history = first?.weightKg ? { [first.exerciseId]: [{ at: new Date(Date.now() - 2 * 86_400_000).toISOString(), weight: first.weightKg + 10, reps: first.reps, rpe: null }] } : {};
    const today = new Date().getDay();
    const offsets = body.weekdays.map((d) => (d - today + 7) % 7);
    const start = body.weekdays[offsets.indexOf(Math.min(...offsets))] ?? today;
    return adaptProgramPlan({
      weeks, lastDone: null, doneDays: [], weekdays: body.weekdays, optionalDays: body.optionalDays, startWeekday: start,
      musclesOf: (id) => { const e = byId.get(id); return e ? { primary: e.primaryMuscles, secondary: e.secondaryMuscles } : null; },
      history, notes: [], nowMs: Date.now(),
    });
  },
  async adaptProgramApply(clientId, body) {
    await delay(150);
    const p = programs[clientId];
    if (!p) throw new Error('PROGRAM_NOT_FOUND');
    const preview = await mockApi.adaptProgramPreview(clientId, body);
    p.weeks = applyAdapt(p.weeks, preview, body.optionalDays, preview.weights.filter((w) => body.weights?.includes(w.exerciseId) ?? true));
    return { first: null };
  },
  async adaptProgramAi() {
    await delay(300);
    return { text: 'Дни разведены так, чтобы одни и те же мышцы не шли подряд. Веса подняты там, где последняя тренировка обогнала план. На ближайшей тренировке проверь новый вес первым подходом.' };
  },
  async getProgram(clientId) {
    await delay(100);
    const p = programs[clientId];
    if (!p) return null;
    const startOfToday = new Date(); startOfToday.setHours(0, 0, 0, 0);
    // демо пропущенной: ?missed=1 — вчерашняя тренировка программы не отмечена
    if (typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('missed') === '1' && !mockMissedSeeded.has(clientId)) {
      mockMissedSeeded.add(clientId);
      const y = new Date(startOfToday.getTime() - 86_400_000 + 19 * 3_600_000);
      const day = p.weeks[0]?.days[1] ?? p.weeks[0]?.days[0];
      (programSessions[clientId] ??= []).push({ id: `ms_${clientId}`, week: 1, day: 2, scheduledAt: y.toISOString(), mode: 'online', title: day?.title ?? 'Тренировка' });
      if (!p.schedule) p.schedule = { weekdays: [1, 3, 5], time: '19:00', mode: 'self', startDate: y.toISOString().slice(0, 10), tz: 'Europe/Moscow' };
    }
    // пропущенные: день прошёл, тренировка не начата (только когда программа уже начата)
    const started = !!p.lastDone || (p.doneDays?.length ?? 0) > 0 || mockMissedSeeded.has(clientId);
    const missed = started ? (programSessions[clientId] ?? [])
      .filter((s) => Date.parse(s.scheduledAt) < startOfToday.getTime())
      .sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt))
      .map(({ title: _t, ...s }) => s) : [];
    const upcoming = (programSessions[clientId] ?? [])
      .filter((s) => Date.parse(s.scheduledAt) >= startOfToday.getTime())
      .sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt))
      .slice(0, 12)
      .map(({ title: _t, ...s }) => s);
    // упражнения на время — секундами, как отдаёт сервер (programDto)
    const weeks = p.weeks.map((w) => ({
      ...w,
      days: w.days.map((d) => ({
        ...d,
        exercises: d.exercises.map((e) => (isTimedExercise(e.name) ? { ...e, reps: timedSeconds(e.reps, null), repsMin: undefined, repsMax: undefined } : e)),
      })),
    }));
    return { ...p, weeks, upcoming: p.schedule ? upcoming : [], missed: p.schedule ? missed : [], muscles: mockShares(weeks) };
  },
  async resolveMissed(workoutId, input) {
    await delay(200);
    const clientId = Object.keys(programSessions).find((k) => programSessions[k]!.some((s) => s.id === workoutId));
    const list = clientId ? programSessions[clientId]! : [];
    const s = list.find((x) => x.id === workoutId);
    if (!clientId || !s) throw new Error('SESSION_NOT_FOUND');
    if (input.action === 'move') {
      const from = new Date(s.scheduledAt); from.setHours(0, 0, 0, 0);
      const to = new Date(`${input.date}T00:00:00`);
      const shift = Math.round((to.getTime() - from.getTime()) / 86_400_000);
      const after = list.filter((x) => x.scheduledAt >= s.scheduledAt);
      for (const x of after) x.scheduledAt = new Date(Date.parse(x.scheduledAt) + shift * 86_400_000).toISOString();
      return { ok: true as const, shifted: after.length };
    }
    programSessions[clientId] = list.filter((x) => x.id !== workoutId);
    const p = programs[clientId];
    if (input.action === 'done' && p) {
      p.doneDays = [...new Set([...(p.doneDays ?? []), `${s.week}:${s.day}`])];
      p.lastDone = { week: s.week, day: s.day, at: s.scheduledAt };
    }
    return { ok: true as const };
  },
  async createProgram(clientId, templateKey) {
    await delay(400); // «генерация»
    const prev = programs[clientId]?.schedule;
    const p = makeProgram(clientId, templateKey);
    programs[clientId] = p;
    mockCarrySchedule(clientId, prev);
    return programs[clientId]!;
  },
  async scheduleProgram(clientId, input) {
    await delay(250);
    return mockSchedule(clientId, input);
  },
  async unscheduleProgram(clientId) {
    await delay(120);
    return { removed: mockUnschedule(clientId) };
  },
  async getAvailability() {
    await delay(100);
    return structuredClone(availability);
  },
  async setAvailability(av) {
    await delay(200);
    availability = structuredClone(av);
    return structuredClone(availability);
  },
  async getBookingSlots() {
    await delay(150);
    const me = 'cl_anna';
    const mine = schedule
      .filter((s) => s.clientId === me && Date.parse(s.scheduledAt) >= Date.now())
      .sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt))
      .map((s) => ({ id: s.id, scheduledAt: s.scheduledAt, title: s.title, selfBooked: s.id.startsWith('bk_') }));
    return { enabled: availability.enabled, coachName: 'Илья Тренер', slotMinutes: availability.slotMinutes, days: availability.enabled ? mockFreeSlots() : [], mine };
  },
  async book(date, time) {
    await delay(250);
    if (!mockFreeSlots().find((d) => d.date === date)?.slots.includes(time)) throw new Error('SLOT_TAKEN');
    const at = new Date(`${date}T${time}`).toISOString();
    const s = { id: uid('bk'), clientId: 'cl_anna', clientName: 'Анна Соколова', title: 'Тренировка', scheduledAt: at, clientResponse: null };
    schedule.push(s);
    return { id: s.id, scheduledAt: at, title: s.title, selfBooked: true };
  },
  async cancelBooking(id) {
    await delay(150);
    const i = schedule.findIndex((s) => s.id === id);
    if (i >= 0) schedule.splice(i, 1);
  },
  async getProgramAlternatives(clientId, exerciseId, week, day) {
    await delay(220);
    const prog = programs[clientId];
    const d = prog?.weeks.find((w) => w.week === week)?.days[day - 1];
    const slot = d?.exercises.find((e) => e.exerciseId === exerciseId);
    const orig = exerciseById(exerciseId);
    if (!prog || !d || !slot || !orig) throw new Error('PROGRAM_NOT_FOUND');
    const origModel = loadModelFor(orig);
    const inDay = new Set(d.exercises.map((e) => e.exerciseId));
    const list = EXERCISES
      .filter((e) => !inDay.has(e.id) && e.primaryMuscles.length && orig.primaryMuscles.includes(e.primaryMuscles[0]!) && !NOT_FOR_PROGRAMS_MOCK.has(e.movementType ?? ''))
      .map((e) => {
        const m = loadModelFor(e);
        const compound = (x: LoadModel) => x.ratio * (x.perHand ? 2 : 1) >= 0.6;
        const sameLift = Boolean(origModel && m && m.lift === origModel.lift && compound(m) === compound(origModel));
        const rank = popularRank(e.slug);
        const pop = rank != null ? 1.6 - Math.min(rank, 60) / 100 : isCoreExercise(e.slug) ? 0.5 : 0;
        return { e, m, sameLift, score: (sameLift ? 3 : 0) + (e.mediaId ? 0.6 : 0) + pop };
      })
      .sort((a, b) => b.score - a.score || a.e.nameRu.localeCompare(b.e.nameRu, 'ru'))
      .slice(0, 16)
      .sort((a, b) => Number(isCommonExercise(b.e.slug)) - Number(isCommonExercise(a.e.slug)))
      .map(({ e, m, sameLift }) => ({
        exerciseId: e.id, name: e.nameRu, mediaId: e.mediaId ?? null, equipment: e.equipment, primaryMuscles: e.primaryMuscles, sameLift,
        common: isCommonExercise(e.slug),
        weightKg: mockSwapWeight(prog, e, orig, slot, m),
      }));
    const otherDays = [...new Set(prog.weeks.flatMap((w) => w.days.map((x, i) => (i + 1 !== day && x.exercises.some((q) => q.exerciseId === exerciseId) ? i + 1 : 0))))].filter(Boolean).sort();
    return { list, otherDays };
  },
  async getWorkoutAlternatives(_clientId, exerciseId, opts) {
    await delay(200);
    const orig = exerciseById(exerciseId);
    if (!orig) return { list: [] };
    const origModel = loadModelFor(orig);
    const skip = new Set([exerciseId, ...opts.exclude]);
    const compound = (x: LoadModel) => x.ratio * (x.perHand ? 2 : 1) >= 0.6;
    const list = EXERCISES
      .filter((e) => !skip.has(e.id) && e.primaryMuscles.length && orig.primaryMuscles.includes(e.primaryMuscles[0]!) && !NOT_FOR_PROGRAMS_MOCK.has(e.movementType ?? ''))
      .map((e) => {
        const m = loadModelFor(e);
        const sameLift = Boolean(origModel && m && m.lift === origModel.lift && compound(m) === compound(origModel));
        return { e, m, sameLift, score: (sameLift ? 3 : 0) + (e.mediaId ? 0.6 : 0) + (isCoreExercise(e.slug) ? 0.5 : 0) };
      })
      .sort((a, b) => b.score - a.score || a.e.nameRu.localeCompare(b.e.nameRu, 'ru'))
      .slice(0, 14)
      .map(({ e, m, sameLift }) => {
        // тот же расчёт, что на сервере (domain/swap.ts): перенос с текущего веса по коэффициентам
        const r = swapLoad({ to: m, from: origModel, fromSet: opts.weightKg ? { weightKg: opts.weightKg, reps: opts.reps } : null, reps: opts.reps });
        const weightKg = r.weightKg ?? (m ? BASE_WEIGHTS[e.id] ?? null : null);
        return { exerciseId: e.id, name: e.nameRu, mediaId: e.mediaId ?? null, equipment: e.equipment, primaryMuscles: e.primaryMuscles, sameLift, weightKg, weightSource: r.weightKg != null ? r.source : weightKg != null ? 'program' as const : 'none' as const, last: null };
      });
    return { list };
  },
  async getSwapWeight(_clientId, opts) {
    await delay(120);
    const to = exerciseById(opts.to);
    const from = opts.from ? exerciseById(opts.from) : null;
    const m = to ? loadModelFor(to) : null;
    const r = swapLoad({ to: m, from: from ? loadModelFor(from) : null, fromSet: opts.weightKg ? { weightKg: opts.weightKg, reps: opts.reps } : null, reps: opts.reps });
    return { weightKg: r.weightKg, weightSource: r.source, last: null };
  },
  async swapProgramExercise(clientId, body) {
    await delay(260);
    const prog = programs[clientId];
    const to = exerciseById(body.toExerciseId);
    const from = exerciseById(body.fromExerciseId) ?? null;
    if (!prog || !to) throw new Error('PROGRAM_NOT_FOUND');
    const m = loadModelFor(to);
    let replaced = 0;
    const weeks = prog.weeks.map((w) => ({
      ...w,
      days: w.days.map((d, i) => (body.scope === 'day' && i + 1 !== body.day ? d : {
        ...d,
        exercises: d.exercises.map((ex) => {
          if (ex.exerciseId !== body.fromExerciseId) return ex;
          replaced += 1;
          return { ...ex, exerciseId: to.id, name: to.nameRu, mediaId: to.mediaId ?? null, weightKg: mockSwapWeight(prog, to, from, ex, m) };
        }),
      })),
    }));
    programs[clientId] = { ...prog, weeks };
    return { ...programs[clientId]!, replaced };
  },
  // как на сервере (programs.ts → addProgramExercise): по образцу подсобного упражнения дня
  async addProgramExercise(clientId, body) {
    await delay(260);
    const prog = programs[clientId];
    const to = exerciseById(body.exerciseId);
    if (!prog || !to) throw new Error('PROGRAM_NOT_FOUND');
    const m = loadModelFor(to);
    const timed = isTimedExercise(to.nameRu, to.nameEn);
    // кор — пресс и косые (isCoreExercise — про «ядро каталога», не про мышцы)
    const core = to.movementType === 'core' || to.primaryMuscles.some((m) => m === 'abs' || m === 'obliques');
    let added = 0;
    let exercise: ProgramExercise | null = null;
    const weeks = prog.weeks.map((w) => ((body.scope === 'week' ? w.week !== body.week : w.week < body.week) ? w : {
      ...w,
      days: w.days.map((d, i) => {
        if (i + 1 !== body.day || d.exercises.some((e) => e.exerciseId === to.id)) return d;
        const last = (pred: (e: ProgramExercise) => boolean) => [...d.exercises].reverse().find(pred);
        const tpl = core ? last((e) => e.role === 'core') : last((e) => e.role === 'accessory') ?? last((e) => e.role !== 'core');
        const ex: ProgramExercise = {
          exerciseId: to.id, name: to.nameRu, mediaId: to.mediaId ?? null, scheme: core ? 'core' : 'hyper',
          sets: tpl?.sets ?? 3, reps: timed ? timedSeconds(null, null) : tpl && !isTimedExercise(tpl.name) ? tpl.reps : 10,
          weightKg: null, restSeconds: tpl?.restSeconds ?? (core ? 60 : 90), targetRpe: tpl ? tpl.targetRpe ?? null : core ? null : 8, role: core ? 'core' : 'accessory',
        };
        if (!timed) ex.weightKg = mockSwapWeight(prog, to, null, ex, m);
        if (w.week === body.week) exercise = ex;
        added += 1;
        const coreAt = d.exercises.findIndex((e) => e.role === 'core');
        const at = core || coreAt < 0 ? d.exercises.length : coreAt;
        return { ...d, exercises: [...d.exercises.slice(0, at), ex, ...d.exercises.slice(at)] };
      }),
    }));
    if (!added) throw new Error('ALREADY_IN_DAY');
    programs[clientId] = { ...prog, weeks };
    return { ...programs[clientId]!, added, exercise };
  },
  async draftProgram(clientId, input: ProgramRequestInput) {
    await delay(1400); // мок не ходит в ИИ — даём увидеть экран «составляю»
    const parsed = ProgramRequestSchema.parse(input);
    // дни недели: их число — тренировок в неделю; подряд — другая схема (как на сервере)
    const weekdays = parsed.weekdays?.length ? [...parsed.weekdays].sort((a, b) => a - b).slice(0, 6) : null;
    // как на сервере: акцент при «Авто» строит дни вокруг себя (ягодицы — три дня из четырёх)
    const focusMuscles = emphasisMuscles(parsed.focus ?? []);
    const bias = parsed.split === 'auto' ? programBias(focusMuscles) : 'balanced';
    const req = weekdays ? { ...parsed, daysPerWeek: weekdays.length, split: bias === 'balanced' ? splitForWeekdays(weekdays, parsed.split) : parsed.split } : parsed;
    const prefs = { rest: req.rest, effort: req.effort, tempo: req.tempo, model: req.model };
    const { baselines: _b, ...remember } = req;
    lastProgramRequest[clientId] = remember;
    const cl = clients.find((c) => c.id === clientId);
    const level = (cl?.experienceLevel ?? 'intermediate') as 'beginner' | 'intermediate' | 'advanced';
    const strength = resolveMockStrength(clientId, req.baselines, req.note);
    const avoid = new Set(req.avoidExerciseIds);
    const home = cl?.environment === 'home';
    // как на сервере: беречь суставы — правилом (отметил «Колени» — без приседаний и выпадов)
    const guarded = guardedParts((constraints[clientId] ?? []).filter((x) => x.active !== false && x.type !== 'avoid_exercise').flatMap((x) => [x.bodyPart, x.description]));
    const available = (id: string) => {
      const ex = exerciseById(id);
      if (!ex || avoid.has(id)) return false;
      if (riskyForParts(ex, guarded)) return false;
      return !home || ex.equipment.every((q) => HOME_OK.has(q));
    };
    const draftMicro = buildMicrocycle({ daysPerWeek: req.daysPerWeek, minutes: req.minutesPerSession, level, split: req.split, bias, available });
    const musclesOf = (id: string) => {
      const e = exerciseById(id);
      return e ? refineMuscles({ primary: e.primaryMuscles, secondary: e.secondaryMuscles }, { name: `${e.nameEn} ${e.nameRu}`, movementType: e.movementType }) : null;
    };
    const { days: balanced, notes } = balanceWeeklyVolume(draftMicro, {
      level, minutes: req.minutesPerSession, emphasis: focusMuscles, musclesOf,
      addFor: (m, inDay) => pickIsolationFor(EXERCISES.filter((e) => available(e.id)), m, inDay),
      maxExercises: exercisesForMinutes(req.minutesPerSession),
    });
    const micro = softenForGuard(balanced, guarded, (id) => (musclesOf(id)?.primary ?? []).map(normMuscle));
    const models = new Map<string, LoadModel | null>(EXERCISES.map((e) => [e.id, loadModelFor(e)]));
    const expanded = expandProgram({ micro, weeks: req.weeks, level, baselines: strength.baselines, models, prefs, minutes: req.minutesPerSession });
    const weeks: ProgramWeek[] = expanded.map((w) => ({
      ...w,
      days: w.days.map((d) => ({
        ...d,
        exercises: d.exercises.map((ex) => ({
          ...ex,
          name: exerciseById(ex.exerciseId)?.nameRu ?? ex.exerciseId,
          mediaId: exerciseById(ex.exerciseId)?.mediaId ?? null,
        })),
      })),
    }));
    const split = req.split !== 'auto' && splitFor(req.daysPerWeek, level, req.split).join() !== splitFor(req.daysPerWeek, level, 'auto').join() ? req.split : 'auto';
    const splitRu = split !== 'auto' ? SPLIT_RU[split].toLowerCase()
      : req.daysPerWeek <= 3 ? 'всё тело' : req.daysPerWeek === 4 ? 'верх / низ' : req.daysPerWeek === 5 ? 'верх / низ + жим / тяга / ноги' : 'жим / тяга / ноги ×2';
    const freq = splitFrequency(split, req.daysPerWeek);
    const every = deloadEvery(level);
    // объём по мышцам рабочей недели — как на сервере, для «Объём по мышцам»
    const volWeek = expanded.find((w) => w.phase === 'build') ?? expanded[0];
    const emphSet = new Set(focusMuscles);
    const volume = volWeek ? {
      week: volWeek.week,
      rows: programVolumeRows(volWeek.days, (id) => { const m = musclesOf(id); return m ? muscleShares(m) : null; }, { level, emphasis: emphSet }),
    } : undefined;
    const focusTitle = (req.focus ?? []).length ? (() => { const t = (req.focus ?? []).slice(0, 2).map((f) => f.toLowerCase()).reverse().join(' и '); return t[0]!.toUpperCase() + t.slice(1); })() : null;
    const draft: ProgramDraft = {
      templateKey: 'rules_v3',
      title: focusTitle ? `${focusTitle} · ${req.daysPerWeek} ${req.daysPerWeek >= 2 && req.daysPerWeek <= 4 ? 'раза' : 'раз'} в неделю` : `${req.daysPerWeek} ${req.daysPerWeek >= 2 && req.daysPerWeek <= 4 ? 'раза' : 'раз'} в неделю · ${splitRu}`,
      weeks,
      meta: {
        weeks: req.weeks, daysPerWeek: req.daysPerWeek, minutesPerSession: req.minutesPerSession, split,
        baselines: strength.baselines,
        explanation: [
          bias === 'lower' ? `Акцент — ${(req.focus ?? []).map((f) => f.toLowerCase()).join(', ')}: дни строятся вокруг низа, верх — поддерживающим объёмом.`
            : bias === 'upper' ? `Акцент — ${(req.focus ?? []).map((f) => f.toLowerCase()).join(', ')}: основной объём — верх тела, ноги — поддерживающий.` : '',
          `${bias !== 'balanced' ? 'Мышцам акцента — повышенный объём, остальным — поддерживающий' : freq === 1 ? 'Каждая мышца — раз в неделю, но большим объёмом' : freq === 3 ? 'Каждая мышца — трижды в неделю понемногу' : 'Каждая мышца — дважды в неделю'}, объём в норме для уровня. Базовые движения идут волной: тяжёлый день на силу, объёмный — на рост; изоляция 10–15 повторов. Запас повторов уменьшается от недели к неделе${req.weeks >= every ? `, каждая ${every}-я неделя — разгрузка` : ''}.`,
        ].filter(Boolean).join(' '),
        warnings: notes, source: 'rules', level,
        ...((req.focus ?? []).length ? { focus: (req.focus ?? []).slice(0, 6) } : {}),
        ...(bias !== 'balanced' ? { bias } : {}),
        ...(volume ? { volume } : {}),
        prefs: { ...prefs, ...(weekdays ? { weekdays } : {}) },
      },
    };
    return draft;
  },
  async importParse(_clientId, text) {
    await delay(700); // как будто разбираем
    const parsed = parseImport(text);
    return { parsed, matches: mockImportMatches(parsed), via: looksLikeTable(text) ? 'table' : 'rules' };
  },
  async importParseImage() {
    await delay(600);
    // в демо модели нет — фото разбирает только сервер
    throw new Error('DEMO_NO_AI');
  },
  async importProgram(clientId, body) {
    await delay(400);
    const cl = clients.find((c) => c.id === clientId);
    const level = (cl?.experienceLevel ?? 'intermediate') as 'beginner' | 'intermediate' | 'advanced';
    const musclesOf = (id: string) => {
      const e = exerciseById(id);
      return e ? { primary: e.primaryMuscles, secondary: e.secondaryMuscles } : null;
    };
    const days: ImportProgramDay[] = body.days.map((d) => {
      let mains = 0;
      return {
        title: d.title, focus: [], week: d.week,
        exercises: d.exercises.map((e) => {
          const ex = exerciseById(e.exerciseId);
          const core = !!ex && ex.primaryMuscles.every((m) => m === 'abs' || m === 'obliques');
          const compound = !!ex && !core && isCompoundMovement(ex);
          const role = core ? 'core' as const : compound && e.weightKg != null && mains < 2 ? (mains++, 'main' as const) : compound ? 'secondary' as const : 'accessory' as const;
          return { ...e, name: ex?.nameRu ?? e.exerciseId, mediaId: ex?.mediaId ?? null, role };
        }),
      };
    });
    const described = describeDays(days.map((d) => ({ exercises: d.exercises })), musclesOf);
    days.forEach((d, i) => { d.focus = described[i]!.focus; });
    const weeks = buildImportedProgram(days, { weeks: body.weeks, mode: body.mode, level });
    return {
      templateKey: 'import_v1',
      title: (body.title?.trim() || 'Своя программа').slice(0, 60),
      weeks,
      meta: {
        weeks: weeks.length, daysPerWeek: weeks[0]?.days.length ?? days.length, source: 'import', level, warnings: [],
        explanation: body.mode === 'progressive'
          ? 'Упражнения, подходы и повторы — из вашей программы. Нагрузка идёт волной: вес из источника — рабочая неделя, вход чуть легче, интенсив тяжелее, разгрузка — меньше подходов; неделя за неделей вес растёт.'
          : 'Перенесено как в источнике: упражнения, подходы, повторы и веса — ваши. Веса можно править в днях программы.',
      },
    } satisfies ProgramDraft;
  },
  async getStrengthIndex(clientId) {
    await delay(150);
    // демо: по тренировкам Анны и Михаила — сейчас и месяц назад; у остальных данных мало
    const d = DEMO_STRENGTH[clientId];
    const asBaselines = (o: Record<string, number>) => Object.fromEntries(Object.entries(o).map(([l, kg]) => [l, { kg, source: 'history' as const }]));
    if (!d) return { ...strengthIndex({}, null, null), trend: null, bodyWeightKg: null };
    const now = strengthIndex(asBaselines(d.now), d.bw, d.sex);
    return { ...now, trend: strengthIndexTrend(now, strengthIndex(asBaselines(d.before), d.bw, d.sex)), bodyWeightKg: d.bw };
  },
  async getWeeklyReports(clientId) {
    await delay(120);
    return weeklyReports.filter((r) => r.clientId === clientId).sort((a, b) => b.weekStart.localeCompare(a.weekStart)).map(({ clientName: _n, ...r }) => r);
  },
  async submitWeeklyReport(clientId, body) {
    await delay(300);
    const existing = weeklyReports.find((r) => r.clientId === clientId && r.weekStart === body.weekStart);
    if (existing) { existing.answers = body.answers; return existing; }
    const r: WeeklyReportDto = { id: uid('wr'), clientId, weekStart: body.weekStart, answers: body.answers, coachReply: null, repliedAt: null, createdAt: new Date().toISOString() };
    weeklyReports.unshift(r);
    return r;
  },
  async getCoachWeeklyReports() {
    await delay(120);
    return weeklyReports.filter((r) => !r.coachReply).map((r) => ({ ...r, clientName: r.clientName ?? clients.find((c) => c.id === r.clientId)?.fullName ?? 'Клиент' }));
  },
  async getWeeklyReportStats() {
    await delay(150);
    return { workoutsDone: 3, workoutsPlanned: 3, records: 1 };
  },
  async draftWeeklyReply(clientId, reportId) {
    await delay(700);
    const r = weeklyReports.find((x) => x.id === reportId && x.clientId === clientId);
    if (!r) throw new Error('NOT_FOUND');
    const week = { workoutsDone: 3, workoutsPlanned: 3, records: 1 };
    // демо без ИИ — тот же черновик по правилам, что на сервере без ключа
    return { draft: reportRulesDraft({ name: clients.find((c) => c.id === clientId)?.fullName ?? 'Клиент', answers: r.answers, prev: DEMO_PREV_ANSWERS, week }), via: 'rules' as const, week };
  },
  async replyWeeklyReport(clientId, reportId, text) {
    await delay(300);
    const r = weeklyReports.find((x) => x.id === reportId && x.clientId === clientId);
    if (!r) throw new Error('NOT_FOUND');
    r.coachReply = text; r.repliedAt = new Date().toISOString();
    notes[clientId] = [{ id: uid('n'), text: `Ответ на отчёт за неделю: ${text}`, toClient: true, createdAt: new Date().toISOString() }, ...(notes[clientId] ?? [])];
    return { report: r, delivered: true };
  },
  async getBot() {
    await delay(60);
    // демо переезда бота: ?botmove в адресе — плашка «Подключите нового бота»
    const moving = typeof location !== 'undefined' && new URLSearchParams(location.search).has('botmove');
    return moving
      ? { username: 'SetlyAppBot', move: { to: 'SetlyAppBot', from: 'FitTrenerAI_Bot' }, connected: false }
      : { username: 'FitTrenerAI_Bot', move: null, connected: true };
  },
  async webLoginStart() {
    await delay(200);
    mockWebPolls = 0;
    return { id: 'demoLogin1234', secret: 'demo-secret-demo-secret', code: '4821', bot: 'FitTrenerAI_Bot', url: 'https://t.me/FitTrenerAI_Bot?start=login_demoLogin1234', expiresAt: new Date(Date.now() + 600_000).toISOString() };
  },
  async webLoginPoll() {
    await delay(150);
    // демо: «человек нажал Войти» на третьем опросе
    mockWebPolls += 1;
    if (mockWebPolls < 3) return { status: 'pending' as const };
    storageSet('fit.mock.webIn', '1');
    return { status: 'ok' as const, session: await mockApi.authenticate() };
  },
  async logout() {
    await delay(100);
    storageRemove('fit.mock.webIn');
  },
  async getBotPublic() {
    return { username: 'FitTrenerAI_Bot' };
  },
  async importHistory(clientId, body) {
    await delay(500);
    const today = new Date().toISOString().slice(0, 10);
    const dates: string[] = [];
    for (const w of body.workouts) {
      const date = w.date && w.date <= today ? w.date : today;
      dates.push(date);
      const at = new Date(`${date}T12:00:00Z`);
      const id = uid('wk');
      workouts[id] = {
        id, clientId, title: w.title, status: 'completed',
        startedAt: new Date(at.getTime() - 3_600_000).toISOString(), completedAt: at.toISOString(),
        exercises: w.exercises.flatMap((e, i) => {
          const ex = exerciseById(e.exerciseId);
          if (!ex) return [];
          const we = makeWorkoutExercise(ex, i + 1);
          we.sets = e.sets.map((st, j) => ({ id: uid('set'), setIndex: j + 1, weight: st.weightKg ?? 0, reps: st.reps ?? st.seconds ?? 0, rpe: null, done: true }));
          return [we];
        }),
      };
    }
    dates.sort();
    return { created: body.workouts.length, skipped: 0, from: dates[0] ?? null, to: dates[dates.length - 1] ?? null };
  },
  async bookProgramDraft(clientId, key, baselines) {
    await delay(600);
    const book = bookProgram(key);
    if (!book) throw new Error('TEMPLATE_NOT_FOUND');
    const strength = resolveMockStrength(clientId, baselines);
    // в демо-каталоге только кураторские 40 — упражнения ExerciseDB встают своей заменой
    const fb = new Map(book.days.flatMap((d) => d.exercises).filter((x) => x.fb).map((x) => [x.id, x.fb!]));
    const pick = (id: string) => exerciseById(id) ?? exerciseById(fb.get(id) ?? '');
    const weeks = buildBookWeeks(book, {
      resolve: (id) => { const ex = pick(id); return ex ? { exerciseId: ex.id, name: ex.nameRu, mediaId: ex.mediaId ?? null } : null; },
      weightFor: (id, reps, rpe, growth) => { const ex = exerciseById(id); const m = ex ? loadModelFor(ex) : null; return m ? workingWeight(m, strength.baselines, reps, rpe, growth) : null; },
    });
    return {
      templateKey: book.key, title: book.title, weeks,
      meta: {
        weeks: weeks.length, daysPerWeek: weeks[0]?.days.length ?? book.daysPerWeek, baselines: strength.baselines,
        source: 'book', copiedFrom: `${BOOK_NAME} · ${book.chapter}`, level: book.level, warnings: [],
        explanation: `Программа из книги «${BOOK_NAME}» (${book.chapter.toLowerCase()}, ${book.who}): упражнения, подходы, повторы и отдых — как в книге. ${bookLoadText(book.load, weeks.length)} Веса на старт посчитаны по силовым из анкеты и тренировок — первые тренировки их уточнят.`,
      },
    };
  },
  async saveProgram(clientId, draft) {
    await delay(200);
    const prev = programs[clientId]?.schedule;
    const p: ClientProgram = {
      id: uid('prog'), clientId, templateKey: draft.templateKey, title: draft.title,
      createdAt: new Date().toISOString().slice(0, 10), weeks: draft.weeks, meta: draft.meta,
    };
    programs[clientId] = p;
    mockCarrySchedule(clientId, prev, (draft.meta as { prefs?: { weekdays?: number[] } } | undefined)?.prefs?.weekdays);
    return programs[clientId]!;
  },
  async getStrength(clientId) {
    await delay(150);
    return strengthInfo(clientId, resolveMockStrength(clientId));
  },
  async setStrength(clientId, input) {
    await delay(150);
    const cur = { ...(savedStrength[clientId] ?? {}) };
    for (const l of LIFTS) {
      const v = input[l];
      if (v === null) delete cur[l];
      else if (typeof v === 'number') cur[l] = { kg: v, source: 'coach' };
    }
    savedStrength[clientId] = cur;
    return strengthInfo(clientId, resolveMockStrength(clientId));
  },
  async updateProgram(clientId, weeks) {
    await delay(150);
    const existing = programs[clientId];
    if (!existing) throw new Error('PROGRAM_NOT_FOUND');
    const p = { ...existing, weeks };
    programs[clientId] = p;
    return p;
  },
  async deleteProgram(clientId) {
    await delay(80);
    mockUnschedule(clientId);
    delete programs[clientId];
  },
  // «Мои заготовки» (демо): копии программ в памяти; веса в демо не пересчитываем
  async listProgramTemplates() {
    await delay(100);
    return mockTemplates.map((t) => ({ id: t.id, title: t.title, weeks: t.weeks.length, daysPerWeek: t.weeks[0]?.days.length ?? 0, createdAt: t.createdAt }));
  },
  async saveProgramTemplate(clientId, title) {
    await delay(150);
    const p = programs[clientId];
    if (!p) throw new Error('PROGRAM_NOT_FOUND');
    const t = { id: uid('ptpl'), title, weeks: structuredClone(p.weeks), meta: structuredClone(p.meta ?? null), createdAt: new Date().toISOString() };
    mockTemplates.unshift(t);
    return { id: t.id, title };
  },
  async programFromTemplate(clientId, templateId) {
    await delay(250);
    const t = mockTemplates.find((x) => x.id === templateId);
    if (!t) throw new Error('NOT_FOUND');
    const prev = programs[clientId]?.schedule;
    programs[clientId] = { id: uid('prog'), clientId, templateKey: 'copy', title: t.title, createdAt: new Date().toISOString().slice(0, 10), weeks: structuredClone(t.weeks), meta: { weeks: t.weeks.length, daysPerWeek: t.weeks[0]?.days.length ?? 0, ...(t.meta ?? {}), source: 'copy', copiedFrom: t.title, adjustments: undefined }, schedule: null };
    mockCarrySchedule(clientId, prev);
    return programs[clientId]!;
  },
  async copyProgramTo(clientId, targetClientId) {
    await delay(250);
    const p = programs[clientId];
    if (!p) throw new Error('PROGRAM_NOT_FOUND');
    const prev = programs[targetClientId]?.schedule;
    programs[targetClientId] = { ...structuredClone(p), id: uid('prog'), clientId: targetClientId, templateKey: 'copy', createdAt: new Date().toISOString().slice(0, 10), meta: { weeks: p.weeks.length, daysPerWeek: p.weeks[0]?.days.length ?? 0, ...(p.meta ?? {}), source: 'copy', copiedFrom: p.title, adjustments: undefined }, schedule: null };
    mockCarrySchedule(targetClientId, prev);
    return { clientId: targetClientId, title: p.title };
  },
  async deleteProgramTemplate(id) {
    await delay(80);
    mockTemplates = mockTemplates.filter((t) => t.id !== id);
  },

  /* ---- достижения клиента (демо: живая история + фора для вида) ---- */
  async getGamification(clientId) {
    await delay(120);
    const done = Object.values(workouts).filter((w) => w.clientId === clientId && w.status === 'completed');
    const doneSets = done.flatMap((w) => w.exercises.flatMap((e) => e.sets.filter((s) => s.done)));
    const tonnage = doneSets.reduce((t, s) => t + s.weight * s.reps, 0);
    // та же демо-фора, что и в достижениях, чтобы экран выглядел живым
    const boost = clientId === 'cl_anna' ? { n: 27, tonnage: 46_000 } : { n: 3, tonnage: 4_200 };
    const facts = {
      workouts: boost.n + done.length,
      sets: doneSets.length + boost.n * 12,
      tonnage: boost.tonnage + tonnage,
      prs: 2,
      streakWeeks: 3,
    };
    const xp = xpTotal(facts);
    const lvl = levelFromXp(xp);
    // «занимаюсь сам» — свой тенант, в лиге только он сам (как на сервере), и блока лиги нет;
    // у тренера — клиенты с именами; клиенту — имена только тех, кто сам их открыл
    // (в демо — Михаил), как на сервере
    const as = storageGet('fit-mock-as');
    const selfMode = as === 'self';
    const forClient = as === 'client';
    const visible = (id: string) => id === 'cl_mikhail' || (id === clientId && mockLeagueVisible);
    const league = clients.filter((c) => !selfMode || c.id === clientId).map((c, i) => ({
      clientId: forClient && c.id !== clientId ? `place-${i}` : c.id,
      name: forClient && c.id !== clientId && !visible(c.id) ? null : c.fullName.split(' ')[0] + (c.fullName.split(' ')[1] ? ` ${c.fullName.split(' ')[1]![0]}.` : ''),
      tonnage: [8600, 6400, 3100][i] ?? 900,
      isMe: c.id === clientId,
    })).sort((a, b) => b.tonnage - a.tonnage).map((r, i) => ({ ...r, place: i + 1 }));
    // серия активных дней (как на сервере): демо — 11 дней подряд до вчера, плюс то, что
    // человек отмечает сейчас (привычки, тренировки) — сегодня засчитается вживую
    const dayStr = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const todayStr = dayStr(new Date());
    const demoDays = Array.from({ length: 11 }, (_, i) => dayStr(new Date(Date.now() - (i + 1) * 86_400_000)));
    const daily = dailyStreak({
      active: [
        ...demoDays,
        ...done.filter((w) => w.completedAt).map((w) => dayStr(new Date(w.completedAt!))),
        ...Object.entries(mockHabitDays[clientId] ?? {}).filter(([, ids]) => ids.length > 0).map(([d]) => d),
      ],
      today: todayStr,
    });
    return {
      xp: lvl.xp, level: lvl.level, title: lvl.title,
      xpInLevel: lvl.xpInLevel, xpForLevel: lvl.xpForLevel, xpToNext: lvl.xpToNext,
      streakWeeks: facts.streakWeeks, daily, workouts: facts.workouts,
      tonnage: Math.round(facts.tonnage), prs: facts.prs,
      league, myPlace: league.find((r) => r.isMe)?.place ?? null,
      meVisible: mockLeagueVisible,
    };
  },
  async getAchievements(clientId) {
    await delay(120);
    const done = Object.values(workouts).filter((w) => w.clientId === clientId && w.status === 'completed');
    const doneSets = done.flatMap((w) => w.exercises.flatMap((e) => e.sets.filter((s) => s.done)));
    const tonnage = doneSets.reduce((t, s) => t + s.weight * s.reps, 0);
    // демо-фора, чтобы экран выглядел живым
    const boost = clientId === 'cl_anna' ? { n: 27, tonnage: 46_000 } : { n: 3, tonnage: 4_200 };
    return buildAchievements({
      n: boost.n + done.length,
      tonnage: boost.tonnage + tonnage,
      streak: 3,
      grew: true,
      early: clientId === 'cl_anna',
      sets: (clientId === 'cl_anna' ? 410 : 40) + doneSets.length,
      grewCount: clientId === 'cl_anna' ? 4 : 1,
      weekend: true,
      maxWeek: 3,
      late: false,
      comeback: false,
    });
  },

  /* ---- итоги недели (демо) ---- */
  async getWeeklyDigest() {
    await delay(180);
    return {
      periodLabel: 'последние 7 дней',
      workouts: demoDoneSince(localDay(-7)).length, workoutsPrev: 5,
      tonnageKg: 21_450, tonnagePrevKg: 17_800, prCount: 3,
      insights: [
        { emoji: '🏆', icon: 'trophy', text: 'Рекорд недели: Михаил Орлов — Жим лёжа, ≈ 96 кг на раз', clientId: 'cl_mikhail' },
        { emoji: '📈', icon: 'chart', text: 'Всего личных рекордов за неделю: 3' },
        { emoji: '🔁', icon: 'refresh', text: 'Анна Соколова: 2 тренировки без рекордов — возможно, пора сменить схему', clientId: 'cl_anna' },
        { emoji: '💪', icon: 'up', text: 'Суммарный тоннаж вырос на 21% к прошлой неделе' },
      ],
    };
  },

  /* ---- coach analytics ---- */
  async getCoachAnalytics() {
    await delay(200);
    const active = packages.filter((p) => p.status === 'active');
    return {
      periodLabel: new Date().toISOString().slice(0, 7),
      revenueRub: packages
        .filter((p) => p.purchasedAt >= new Date().toISOString().slice(0, 8))
        .reduce((t, p) => t + p.priceRub, 0) || 25000, // demo floor
      activePackages: active.length,
      sessionsThisMonth: 14,
      sessionsPrevMonth: 11,
      expiringPackages: active
        .filter((p) => p.totalSessions - p.usedSessions <= 2)
        .map((p) => ({
          clientId: p.clientId,
          clientName: clients.find((c) => c.id === p.clientId)?.fullName ?? '—',
          left: p.totalSessions - p.usedSessions,
          total: p.totalSessions,
        })),
      atRiskClients: clients
        // demo: Дмитрий давно не был; на паузе (отпуск) — не «риск ухода», как на сервере
        .filter((c) => c.id === 'cl_dmitry' && !(c.pause && c.pause.until >= new Date().toISOString().slice(0, 10)))
        .map((c) => ({ clientId: c.id, clientName: c.fullName, daysSinceVisit: 16 })),
      overtrainingRisk: clients
        .filter((c) => c.id === 'cl_mikhail') // demo: Михаил недовосстановлен
        .map((c) => ({ clientId: c.id, clientName: c.fullName, readiness: 34 })),
      attendanceDrops: clients
        // demo: у Дмитрия и посещаемость просела — но не пока он на паузе
        .filter((c) => c.id === 'cl_dmitry' && !(c.pause && c.pause.until >= new Date().toISOString().slice(0, 10)))
        .map((c) => ({ clientId: c.id, clientName: c.fullName, sessionsThisMonth: 1, sessionsPrevMonth: 5 })),
      // демо: у Михаила программа на исходе — пора готовить следующую
      endingPrograms: clients
        .filter((c) => c.id === 'cl_mikhail')
        .map((c) => ({ clientId: c.id, clientName: c.fullName, left: 2 })),
    };
  },
  async nudgeClient(_clientId, _text) {
    await delay(250);
    return { sent: true }; // mock: имитируем отправку в Telegram
  },
  async getCoachFeed() {
    await delay(150);
    const ago = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();
    const done = Object.values(workouts).filter((w) => w.status === 'completed').map((w) => {
      const sets = w.exercises.flatMap((e) => e.sets);
      const ok = sets.filter((x) => x.done);
      return {
        id: w.id, clientId: w.clientId, clientName: clients.find((c) => c.id === w.clientId)?.fullName ?? 'Клиент', avatarFileId: null,
        title: w.title ?? 'Тренировка', mode: 'inperson', completedAt: w.completedAt ?? ago(0.2), minutes: 1,
        doneSets: ok.length, totalSets: sets.length, tonnageKg: Math.round(ok.reduce((t, x) => t + x.weight * x.reps, 0)),
        reaction: mockReactions.get(w.id) ?? null,
        comment: mockComments.get(w.id) ?? null,
        clientNote: w.note ?? null,
        clientNotes: w.exercises.reduce((n, e) => n + (e.note ? 1 : 0) + e.sets.filter((x) => x.note).length, 0),
      };
    });
    // в демо первая строка ленты — круглая тренировка (поздравить одним касанием)
    const demo = DEMO_FEED.map(({ hoursAgo, ...x }, i) => ({
      ...x, completedAt: ago(hoursAgo), avatarFileId: null, reaction: mockReactions.get(x.id) ?? null, comment: mockComments.get(x.id) ?? null,
      milestone: i === 0 ? 10 : null,
    }));
    return [...done, ...demo];
  },
  async setPause(clientId, reason, days) {
    await delay(150);
    const d = new Date(Date.now() + (days - 1) * 86_400_000);
    const until = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const c = clients.find((x) => x.id === clientId);
    if (c) c.pause = { reason, until };
    return { reason, until };
  },
  async endPause(clientId) {
    await delay(120);
    const c = clients.find((x) => x.id === clientId);
    if (c) c.pause = null;
  },
  async reactToWorkout(workoutId, reaction) {
    await delay(200);
    const first = !mockReactions.has(workoutId);
    mockReactions.set(workoutId, reaction);
    return { reaction, sent: first };
  },
  async commentOnWorkout(workoutId, text) {
    await delay(200);
    const clean = text.trim();
    mockComments.set(workoutId, clean);
    // как на сервере: это и «Сообщение клиенту» — видно у него на главной («От тренера»)
    const w = workouts[workoutId];
    const target = w ? { clientId: w.clientId, title: w.title ?? 'Тренировка' } : DEMO_FEED_TARGETS[workoutId];
    if (target) {
      const n: ClientNote = { id: uid('n'), text: `О тренировке «${target.title}»: ${clean}`, toClient: true, createdAt: new Date().toISOString() };
      notes[target.clientId] = [n, ...(notes[target.clientId] ?? [])];
    }
    return { comment: clean, sent: true };
  },
};

/** Сопоставление названий из переноса с каталогом — тот же алгоритм, что на сервере (демо: только ядро каталога). */
let mockCatalogIndex: ReturnType<typeof indexMockCatalog> | null = null;
function indexMockCatalog() {
  const aliases = new Map<string, string[]>();
  for (const [alias, id] of Object.entries(EXERCISE_ALIASES)) aliases.set(id, [...(aliases.get(id) ?? []), alias]);
  return indexCatalog(EXERCISES.map((e) => ({
    id: e.id, nameRu: e.nameRu, mediaId: e.mediaId ?? null,
    names: [e.nameRu, e.nameEn ?? ''], aliases: aliases.get(e.id) ?? [],
    equipment: e.equipment, rank: 2 + (e.mediaId ? 1 : 0),
  })));
}
function mockImportMatches(parsed: ImportParsed): Record<string, import('@fit/shared').ImportMatch> {
  mockCatalogIndex ??= indexMockCatalog();
  const slang = slangList(EXERCISE_ALIASES);
  const names = new Set<string>();
  for (const d of parsed.days) for (const e of d.exercises) names.add(e.name);
  for (const w of parsed.workouts) for (const e of w.exercises) names.add(e.name);
  const out: Record<string, import('@fit/shared').ImportMatch> = {};
  for (const name of names) out[name] = matchCatalog(name, mockCatalogIndex, slang);
  return out;
}

/** Реакции тренера на тренировки (демо). */
const mockReactions = new Map<string, import('./types.js').WorkoutReaction>();
/** Демо-строки ленты «Сделали тренировку» — чья тренировка (для «💬» → «От тренера»). */
const DEMO_FEED_TARGETS: Record<string, { clientId: string; title: string }> = {
  feed_m1: { clientId: 'cl_mikhail', title: 'Ноги' },
  feed_a1: { clientId: 'cl_anna', title: 'Верх тела' },
  feed_d1: { clientId: 'cl_dmitry', title: 'Кардио и пресс' },
};
/** Комментарии тренера к тренировкам (демо): у Анны тренер уже написал пару слов. */
const mockComments = new Map<string, string>([['feed_a1', 'Хороший темп! В четверг прибавим 2,5 кг в жиме']]);

/** Expose readiness raw map for the client-side view that needs the source numbers. */
export { DEMO_READINESS };

/** Доли подхода по мышцам у упражнений программы — как programDto на сервере. */
function mockShares(weeks: ProgramWeek[]): Record<string, Record<string, number>> {
  const out: Record<string, Record<string, number>> = {};
  for (const w of weeks) for (const d of w.days) for (const e of d.exercises) {
    if (e.exerciseId in out) continue;
    const x = exerciseById(e.exerciseId);
    if (x) out[e.exerciseId] = muscleShares(refineMuscles({ primary: x.primaryMuscles, secondary: x.secondaryMuscles }, { name: `${x.nameEn} ${x.nameRu}`, movementType: x.movementType }));
  }
  return out;
}

/* ---------------- демо статистики владельца (страница /admin) ---------------- */
const DEMO_PEOPLE: Array<{ name: string; username: string | null; source: string; hoursAgo: number; kind: 'coach' | 'self' | 'guest'; steps: string[]; clients: number }> = [
  { name: 'Ирина Волкова', username: 'irina_fit', source: 'ig', hoursAgo: 3, kind: 'coach', steps: ['came', 'coach'], clients: 0 },
  { name: 'Олег Смирнов', username: 'oleg_trainer', source: 'ig', hoursAgo: 7, kind: 'coach', steps: ['came', 'coach', 'client'], clients: 2 },
  { name: 'Мария Ким', username: null, source: 'yt', hoursAgo: 12, kind: 'guest', steps: ['came'], clients: 0 },
  { name: 'Денис Орлов', username: 'denis_pro', source: 'tg', hoursAgo: 20, kind: 'coach', steps: ['came', 'coach', 'client', 'connected', 'workout', 'returned', 'billing'], clients: 4 },
  { name: 'Светлана Петрова', username: 'sveta_coach', source: 'ig', hoursAgo: 26, kind: 'coach', steps: ['came', 'coach', 'client', 'connected', 'returned'], clients: 3 },
  { name: 'Артём Белов', username: null, source: 'yt', hoursAgo: 30, kind: 'self', steps: ['came', 'self', 'program'], clients: 0 },
  { name: 'Юлия Новикова', username: 'yulia_lifts', source: 'ig', hoursAgo: 33, kind: 'self', steps: ['came', 'self', 'program', 'workout', 'returned', 'billing', 'want'], clients: 0 },
  { name: 'Наталья Лебедева', username: 'nata_lebed', source: 'ig', hoursAgo: 40, kind: 'coach', steps: ['came', 'coach'], clients: 0 },
  { name: 'Кирилл Зайцев', username: 'kirill_z', source: 'none', hoursAgo: 52, kind: 'coach', steps: ['came', 'coach', 'client', 'connected', 'workout', 'returned', 'billing', 'checkout', 'paid'], clients: 6 },
  { name: 'Елена Соколова', username: null, source: 'tg', hoursAgo: 70, kind: 'guest', steps: ['came'], clients: 0 },
  { name: 'Павел Морозов', username: 'pavel_m', source: 'ig', hoursAgo: 96, kind: 'coach', steps: ['came', 'coach', 'client'], clients: 1 },
];
const DEMO_COACH = [['came', 'Пришли'], ['coach', 'Выбрали «Я тренер»'], ['client', 'Добавили клиента'], ['connected', 'Клиент вошёл в Setly'], ['workout', 'Первая тренировка клиента'], ['returned', 'Вернулись на другой день'], ['billing', 'Открыли тарифы'], ['want', 'Хотят тариф (лист ожидания)'], ['checkout', 'Начали оплату'], ['paid', 'Оплатили']] as const;
const DEMO_SELF = [['came', 'Пришли'], ['self', 'Выбрали «Занимаюсь сам»'], ['program', 'Получили программу'], ['workout', 'Первая тренировка'], ['returned', 'Вернулись на другой день'], ['billing', 'Открыли Setly Pro'], ['want', 'Хотят Pro (лист ожидания)'], ['checkout', 'Начали оплату'], ['paid', 'Оплатили']] as const;
const DEMO_SRC: Record<string, string> = { ig: 'Instagram', yt: 'YouTube', tg: 'Telegram', none: 'Без метки' };

function mockAdminStats(days: number, src?: string): import('./types.js').AdminStats {
  const now = Date.now();
  const all = DEMO_PEOPLE.filter((p) => p.hoursAgo < days * 24).map((p, i) => {
    const list = p.kind === 'self' ? DEMO_SELF : DEMO_COACH;
    const done = list.filter(([k]) => p.steps.includes(k));
    return {
      userId: `demo-${i}`, name: p.name, username: p.username, telegramUserId: null, source: p.source,
      createdAt: new Date(now - p.hoursAgo * 3_600_000).toISOString(), kind: p.kind, steps: p.steps,
      furthest: p.kind === 'guest' ? 'Открыли, роль не выбрали' : done.at(-1)?.[1] ?? 'Пришли',
      next: p.kind === 'guest' ? 'Выбрать роль' : list.find(([k]) => !p.steps.includes(k) && k !== 'want')?.[1] ?? null,
      lastSeen: new Date(now - Math.max(1, p.hoursAgo - 2) * 3_600_000).toISOString(), clients: p.clients,
    };
  });
  const people = src ? all.filter((p) => p.source === src) : all;
  const funnel = (kind: 'coach' | 'self', list: typeof DEMO_COACH | typeof DEMO_SELF) => {
    const base = people.filter((p) => p.kind === kind || p.kind === 'guest');
    return list.map(([key, label]) => ({ key, label, count: key === 'came' ? base.length : base.filter((p) => p.steps.includes(key)).length }));
  };
  const srcRows = new Map<string, { source: string; name: string; came: number; coaches: number; self: number; client: number; paid: number }>();
  for (const p of all) {
    const r = srcRows.get(p.source) ?? { source: p.source, name: DEMO_SRC[p.source] ?? p.source, came: 0, coaches: 0, self: 0, client: 0, paid: 0 };
    r.came += 1; if (p.kind === 'coach') r.coaches += 1; if (p.kind === 'self') r.self += 1;
    if (p.steps.includes('client')) r.client += 1; if (p.steps.includes('paid')) r.paid += 1;
    srcRows.set(p.source, r);
  }
  const dayList = Array.from({ length: Math.min(days, 30) }, (_, i) => {
    const d = new Date(now - (Math.min(days, 30) - 1 - i) * 86_400_000);
    const date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const same = people.filter((p) => p.createdAt.slice(0, 10) === date);
    return { date, came: same.length, coaches: same.filter((p) => p.kind === 'coach').length };
  });
  return {
    from: new Date(now - days * 86_400_000).toISOString(),
    coach: funnel('coach', DEMO_COACH), self: funnel('self', DEMO_SELF),
    sources: [...srcRows.values()].sort((a, b) => b.came - a.came), days: dayList, people,
  };
}

function mockAdminPerson(userId: string) {
  const i = Number(userId.replace('demo-', '')) || 0;
  const p = DEMO_PEOPLE[i] ?? DEMO_PEOPLE[0]!;
  const t0 = Date.now() - p.hoursAgo * 3_600_000;
  const at = (min: number) => new Date(t0 + min * 60_000).toISOString();
  const ev: Array<{ name: string; at: string; props: Record<string, unknown> | null }> = [
    { name: 'bot_start', at: at(0), props: { src: p.source } },
    { name: 'app_open', at: at(1), props: { src: p.source } },
    { name: 'screen', at: at(1), props: { path: '/' } },
  ];
  if (p.kind !== 'guest') ev.push({ name: p.kind === 'self' ? 'role_self' : 'role_coach', at: at(2), props: null }, { name: 'screen', at: at(2), props: { path: p.kind === 'self' ? '/me' : '/today' } });
  if (p.kind === 'coach') {
    ev.push({ name: 'screen', at: at(3), props: { path: '/clients' } }, { name: 'panel', at: at(4), props: { name: 'invite' } });
    if (p.steps.includes('client')) ev.push({ name: 'client_added', at: at(6), props: { n: 1 } });
    if (p.steps.includes('billing')) ev.push({ name: 'panel', at: at(60 * 20), props: { name: 'billing' } });
    if (p.steps.includes('checkout')) ev.push({ name: 'checkout_start', at: at(60 * 20 + 2), props: { plan: 'pro10', amount: 495 } });
    if (p.steps.includes('paid')) ev.push({ name: 'payment', at: at(60 * 20 + 4), props: { plan: 'pro10', amount: 495 } });
  }
  return { events: ev };
}
