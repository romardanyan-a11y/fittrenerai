import { prisma, Prisma } from '@fit/db';
import type { ProgramWeek, ProgramSchedule, ProgramScheduleInput, ProgramSession } from '@fit/shared';
import { isTimedExercise, timedSeconds } from '@fit/shared';
import { randomUUID } from 'node:crypto';
import { TZ, addDays, dateWeekday, localDate, localDayRange, localInstant } from './time.js';
import { dayIsOptional, nextPlannedDay } from '@fit/domain';
import { lockWorkoutRun, liveWorkoutOf } from './workout-run.js';

/**
 * «Программа → расписание одной кнопкой».
 *
 * Раньше программа и расписание жили отдельно: тренер составлял программу на
 * 12 недель, а потом вручную записывал каждую тренировку — 36 раз. Теперь дни
 * программы ложатся на выбранные дни недели по порядку: k-я подходящая дата —
 * k-й день программы.
 *
 * Тренировки создаются пустыми (Workout: planned + programWeek/programDay), а
 * упражнения подставляются в момент старта — из программы, какой она стала к
 * этому дню: «живая программа» успела поднять веса, тренер мог заменить
 * упражнение. Записанные заранее упражнения к тому времени устарели бы.
 *
 * Режимы: coach — очно с тренером (обычная запись: напоминания, «Приду /
 * Перенести», утренний план тренера); self — клиент занимается сам (mode=online),
 * в расписание и календарь тренера такие не попадают.
 */

/** Будущие ещё не начатые тренировки программы — их пересоздаём при смене расписания. */
export function futureProgramSessions(tenantId: string, clientId: string, now: Date): Prisma.WorkoutWhereInput {
  return { tenantId, clientId, status: 'planned', programWeek: { not: null }, scheduledAt: { gte: now } };
}

/** Самостоятельные тренировки из программы — не встречи тренера: в его расписание не показываем. */
export const NOT_SELF_PROGRAM: Prisma.WorkoutWhereInput = { NOT: { mode: 'online', programWeek: { not: null } } };

export function programSessionTitle(weeks: ProgramWeek[], week: number, day: number): string {
  const d = weeks.find((w) => w.week === week)?.days[day - 1];
  return `${d?.title ?? 'Тренировка'} · нед. ${week}`;
}

export interface PlanSlot { week: number; day: number; at: Date }

/** Часовой пояс тренера из настроек (браузер сам его называет); неизвестный — пояс приложения. */
export function validTimeZone(tz: string | null | undefined): string {
  if (!tz) return TZ;
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return tz; } catch { return TZ; }
}

/**
 * Раскладка дней программы по календарю, начиная с дня программы `from`: k-я
 * подходящая дата от startDate — k-й день. Недели программы при этом не обязаны
 * совпадать с календарными (старт в пятницу — первая неделя пт/пн/ср).
 * Время, которое сегодня уже прошло, пропускаем — день программы уйдёт на
 * следующую подходящую дату, а не потеряется. Время — по часам тренера (tz).
 */
export function layoutProgram(
  weeks: ProgramWeek[],
  s: Pick<ProgramSchedule, 'weekdays' | 'time' | 'startDate' | 'tz'>,
  from: { week: number; day: number },
  now: Date,
): PlanSlot[] {
  const tz = validTimeZone(s.tz);
  // дней недели меньше, чем тренировок, — дни «по желанию» в календарь не ставим
  const skipOptional = s.weekdays.length < (weeks[0]?.days.length ?? 0);
  const days: { week: number; day: number }[] = [];
  for (const w of weeks) {
    w.days.forEach((d, i) => {
      if (skipOptional && dayIsOptional(d)) return;
      if (w.week > from.week || (w.week === from.week && i + 1 >= from.day)) days.push({ week: w.week, day: i + 1 });
    });
  }
  const want = new Set(s.weekdays);
  const out: PlanSlot[] = [];
  let date = s.startDate;
  // 16 недель × 7 дней — не больше 112 дат; запас на случай одного дня в неделю
  for (let guard = 0; out.length < days.length && guard < 7 * 120; guard++, date = addDays(date, 1)) {
    if (!want.has(dateWeekday(date))) continue;
    const at = localInstant(date, s.time, tz);
    if (at.getTime() <= now.getTime()) continue;
    out.push({ ...days[out.length]!, at });
  }
  return out;
}

type ScheduleResult =
  | { created: number; removed: number; first: string | null; last: string | null; schedule: ProgramSchedule }
  | { error: 'PROGRAM_NOT_FOUND' | 'CLIENT_NOT_FOUND' | 'BAD_START_DATE' }
  | { error: 'WEEKDAYS_MISMATCH'; perWeek: number };

type Tx = Prisma.TransactionClient;

/** Одна перестановка расписания клиента за раз: иначе два запроса подряд создали бы тренировки дважды. */
const lockProgram = (tx: Tx, clientId: string) => tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`program:${clientId}`}))`;

/**
 * С какого дня продолжать: следующий после последнего начатого/сделанного дня
 * этой программы. Пропущенные дни не теряются — они встанут в новое расписание.
 * Перенесённые из дневника и привязанные к дням — тоже в счёт, хоть они и старше
 * программы (их делали по ней же). null — программа пройдена целиком.
 */
async function continueFrom(tx: Tx, tenantId: string, clientId: string, programCreatedAt: Date, weeks: ProgramWeek[]) {
  const rows = await tx.workout.findMany({
    where: {
      tenantId, clientId, programWeek: { not: null }, status: { in: ['in_progress', 'completed'] },
      OR: [{ startedAt: { gte: programCreatedAt } }, { source: 'import' }],
    },
    orderBy: { startedAt: 'desc' },
    select: { programWeek: true, programDay: true },
  });
  const last = rows[0];
  if (!last?.programWeek || !last.programDay) return nextPlannedDay(weeks, null);
  const next = nextPlannedDay(weeks, { week: last.programWeek, day: last.programDay }, rows.map((r) => `${r.programWeek}:${r.programDay}`));
  const at = (w: number) => weeks.findIndex((x) => x.week === w);
  // последняя неделя закрыта — программа пройдена, по кругу здесь не идём
  return at(last.programWeek) >= 0 && at(next.week) < at(last.programWeek) ? null : next;
}

/** Первая дата с выбранным днём недели, когда нужное время ещё впереди. */
export function firstSlotDate(weekdays: number[], time: string, tz: string | null | undefined, now = new Date()): string {
  const zone = validTimeZone(tz);
  let date = localDate(now, zone);
  for (let i = 0; i < 8; i++, date = addDays(date, 1)) {
    if (weekdays.includes(dateWeekday(date)) && localInstant(date, time, zone).getTime() > now.getTime()) return date;
  }
  return localDate(now, zone);
}

/** Поставить программу в расписание (или переставить). Будущие тренировки программы пересоздаются. */
export async function scheduleProgram(tenantId: string, clientId: string, input: ProgramScheduleInput, now = new Date()): Promise<ScheduleResult> {
  const client = await prisma.client.findFirst({ where: { id: clientId, tenantId }, select: { coachId: true } });
  if (!client) return { error: 'CLIENT_NOT_FOUND' };
  const tz = validTimeZone(input.tz);
  // дата старта — настоящая и рядом с сегодня: «2000-01-01» стёрло бы расписание, ничего не поставив
  const today = localDate(now, tz);
  if (input.startDate < addDays(today, -1) || input.startDate > addDays(today, 120)) return { error: 'BAD_START_DATE' };

  const schedule: ProgramSchedule = {
    weekdays: [...input.weekdays].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7)), // с понедельника
    time: input.time, mode: input.mode, startDate: input.startDate, tz,
  };
  const mode = input.mode === 'self' ? 'online' : 'inperson';
  return prisma.$transaction(async (tx): Promise<ScheduleResult> => {
    await lockProgram(tx, clientId);
    const program = await tx.clientProgram.findFirst({ where: { tenantId, clientId } });
    if (!program) return { error: 'PROGRAM_NOT_FOUND' };
    const weeks = program.plan as ProgramWeek[];
    const perWeek = weeks[0]?.days.length ?? 0;
    const required = (weeks[0]?.days ?? []).filter((d) => !dayIsOptional(d)).length;
    // по дню недели на тренировку — тогда в неделе программы ровно одна неделя календаря;
    // дни «по желанию» можно не ставить в календарь
    if (input.weekdays.length !== perWeek && input.weekdays.length !== required) return { error: 'WEEKDAYS_MISMATCH', perWeek };

    const from = input.restart ? { week: 1, day: 1 } : await continueFrom(tx, tenantId, clientId, program.createdAt, weeks);
    const slots = from ? layoutProgram(weeks, schedule, from, now) : [];

    // прошедшие несделанные — пропущены: их дни уже встали в новое расписание
    await tx.workout.updateMany({
      where: { tenantId, clientId, status: 'planned', programWeek: { not: null }, scheduledAt: { lt: now } },
      data: { status: 'skipped' },
    });
    // то, что не изменилось (тот же день программы, время и режим), оставляем как есть:
    // у записи могут быть «✅ Приду» и отметка о напоминании
    const existing = await tx.workout.findMany({
      where: futureProgramSessions(tenantId, clientId, now),
      select: { id: true, programWeek: true, programDay: true, scheduledAt: true, mode: true },
    });
    const key = (w: number, d: number, at: Date, m: string) => `${w}.${d}@${at.getTime()}@${m}`;
    const keep = new Map(existing.map((e) => [key(e.programWeek!, e.programDay!, e.scheduledAt!, e.mode), e.id]));
    const fresh = slots.filter((x) => !keep.has(key(x.week, x.day, x.at, mode)));
    const kept = new Set(slots.map((x) => keep.get(key(x.week, x.day, x.at, mode))).filter(Boolean));
    const del = await tx.workout.deleteMany({ where: { id: { in: existing.filter((e) => !kept.has(e.id)).map((e) => e.id) } } });
    await tx.workout.createMany({
      data: fresh.map((x) => ({
        tenantId, clientId, coachId: client.coachId,
        title: programSessionTitle(weeks, x.week, x.day),
        status: 'planned', mode, scheduledAt: x.at, source: 'program',
        programWeek: x.week, programDay: x.day,
      })),
    });
    await tx.clientProgram.update({ where: { id: program.id }, data: { schedule: schedule as object } });
    return {
      created: slots.length, removed: del.count, schedule,
      first: slots[0]?.at.toISOString() ?? null,
      last: slots[slots.length - 1]?.at.toISOString() ?? null,
    };
  }, { timeout: 30_000 });
}

/**
 * Переставить расписание с того же дня недели и времени, продолжив с первого несделанного
 * дня: после переноса дневника с днями программы будущие записи стояли с «Дня A первой
 * недели», хотя первая неделя уже пройдена (владелец 06.10.2026, у Романа).
 */
export async function relayoutSchedule(tenantId: string, clientId: string, now = new Date()) {
  const program = await prisma.clientProgram.findFirst({ where: { tenantId, clientId }, select: { schedule: true } });
  const s = program?.schedule as ProgramSchedule | null | undefined;
  if (!s?.weekdays?.length || !s.time || !s.mode) return null;
  const today = localDate(now, validTimeZone(s.tz));
  const startDate = s.startDate && s.startDate > today ? s.startDate : today;
  return scheduleProgram(tenantId, clientId, { ...s, startDate, restart: false }, now);
}

/** Снять программу с расписания: будущие тренировки программы удаляются, прошедшие остаются. */
export async function unscheduleProgram(tenantId: string, clientId: string, now = new Date()): Promise<number> {
  return prisma.$transaction(async (tx) => {
    await lockProgram(tx, clientId);
    const del = await tx.workout.deleteMany({ where: futureProgramSessions(tenantId, clientId, now) });
    await tx.clientProgram.updateMany({ where: { tenantId, clientId }, data: { schedule: Prisma.DbNull } });
    return del.count;
  });
}

/**
 * Программу заменили новой. Расписание переносится на неё, если число тренировок
 * в неделю совпадает (тренер ведь не менял дни и время) — новая программа встаёт
 * в те же дни с первой недели (и не раньше прежней даты старта). Иначе будущие
 * тренировки старой просто снимаются.
 */
export async function carryScheduleToNewProgram(tenantId: string, clientId: string, old: unknown, now = new Date(), chosen?: unknown) {
  const prev = old as ProgramSchedule | null | undefined;
  // дни, выбранные в мастере новой программы («вс, вт, ср»), важнее прежних: раньше их брали
  // только для числа тренировок, а расписание вставало в старые пн/ср/пт (владелец 19.10.2026)
  const picked = Array.isArray(chosen) && chosen.length && chosen.every((d) => Number.isInteger(d) && d >= 0 && d <= 6)
    ? [...new Set(chosen as number[])]
    : null;
  if (prev?.weekdays?.length && prev.time && prev.mode) {
    const today = localDate(now, validTimeZone(prev.tz));
    const startDate = prev.startDate && prev.startDate > today ? prev.startDate : today;
    if (picked) {
      const r = await scheduleProgram(tenantId, clientId, { ...prev, weekdays: picked, startDate, restart: true }, now);
      if (!('error' in r)) return r.created;
    }
    const r = await scheduleProgram(tenantId, clientId, { ...prev, startDate, restart: true }, now);
    if (!('error' in r)) return r.created;
  }
  await unscheduleProgram(tenantId, clientId, now);
  return 0;
}

/** Тренер переименовал день программы — будущие записи в расписании зовутся так же. */
export async function syncSessionTitles(tenantId: string, clientId: string, weeks: ProgramWeek[], now = new Date()) {
  const list = await prisma.workout.findMany({
    where: futureProgramSessions(tenantId, clientId, now),
    select: { id: true, title: true, programWeek: true, programDay: true },
  });
  for (const w of list) {
    const title = programSessionTitle(weeks, w.programWeek!, w.programDay!);
    if (title !== w.title) await prisma.workout.update({ where: { id: w.id }, data: { title } });
  }
}

/**
 * Диапазон повторов дня программы для строки упражнения: «на следующий раз» добирает до верха и
 * прибавляет вес от низа. У упражнения на время диапазона нет, в «повторах» там секунды.
 */
export function plannedRange(te: { repsMin?: number | null; repsMax?: number | null }, timed = false): { plannedRepsMin: number | null; plannedRepsMax: number | null } {
  return !timed && te.repsMin != null && te.repsMax != null && te.repsMin <= te.repsMax
    ? { plannedRepsMin: te.repsMin, plannedRepsMax: te.repsMax }
    : { plannedRepsMin: null, plannedRepsMax: null };
}

/**
 * Старт запланированной тренировки: planned → in_progress ровно один раз, и тот,
 * кто перевёл, подставляет упражнения дня программы. В одной транзакции: второй
 * одновременный старт (двойной тап) ждёт на строке и видит уже заполненную.
 * Кто начал — пишем здесь же: кто первым перевёл, тот и начал, повторный вызов сюда не дойдёт.
 * Пишем всегда, а не только true: отменённая запись возвращается в planned, и начать её может уже тренер.
 */
export async function claimAndFillPlanned(
  tenantId: string, workoutId: string, now = new Date(), startedByClient = false,
  /** не начинать, если у клиента уже идёт другая тренировка (второе устройство, workout-run.ts).
   *  «Сделал» по пропущенной (resolveMissed) идёт без него: запись сразу закрывается */
  opts: { guardRunning?: boolean } = {},
): Promise<boolean> {
  return prisma.$transaction(async (tx) => {
    if (opts.guardRunning) {
      const own = await tx.workout.findFirst({ where: { id: workoutId, tenantId }, select: { clientId: true } });
      if (!own) return false;
      await lockWorkoutRun(tx, own.clientId);
      if (await liveWorkoutOf(tx, tenantId, own.clientId, now, workoutId)) return false;
    }
    const claimed = await tx.workout.updateMany({
      where: { id: workoutId, tenantId, status: 'planned' },
      data: { status: 'in_progress', startedAt: now, startedByClient },
    });
    if (claimed.count === 0) return false;
    const w = await tx.workout.findUnique({ where: { id: workoutId }, select: { clientId: true, programWeek: true, programDay: true, title: true } });
    if (!w) return true;
    if (await tx.workoutExercise.count({ where: { workoutId } })) return true;
    const prog = await tx.clientProgram.findFirst({ where: { tenantId, clientId: w.clientId } });
    const weeks = (prog?.plan ?? []) as ProgramWeek[];
    // запись тренера «Верх тела» без дня программы: «Сегодня» показывает упражнения дня
    // программы с тем же названием — их же и даём, а не пустую тренировку (разбор 08.10.2026).
    // Из нескольких «Верх тела» — первый после последнего сделанного дня: веса этой недели.
    let pos = w.programWeek && w.programDay ? { week: w.programWeek, day: w.programDay } : null;
    const title = w.title?.trim();
    if (!pos && title) {
      const last = await tx.workout.findFirst({
        where: {
          tenantId, clientId: w.clientId, status: 'completed', programWeek: { not: null },
          ...(prog ? { OR: [{ completedAt: { gte: prog.createdAt } }, { source: 'import' }] } : {}),
        },
        orderBy: { completedAt: 'desc' }, select: { programWeek: true, programDay: true },
      });
      const after = (x: { week: number; day: number }) => !last?.programWeek || x.week > last.programWeek || (x.week === last.programWeek && x.day > (last.programDay ?? 0));
      const same = weeks.flatMap((x) => x.days.map((d, i) => ({ week: x.week, day: i + 1, title: d.title?.trim() }))).filter((x) => x.title === title);
      pos = same.find(after) ?? same[same.length - 1] ?? null;
    }
    const day = pos ? weeks.find((x) => x.week === pos!.week)?.days[pos.day - 1] : undefined;
    if (!pos || !day) return true;
    // у дня программы — подпись «· нед. N»; запись тренера остаётся своей (без дня программы:
    // иначе пересборка расписания программы считала бы её своей и могла удалить)
    if (w.programWeek && w.programDay) {
      await tx.workout.update({ where: { id: workoutId }, data: { title: programSessionTitle(weeks, pos.week, pos.day) } });
    }
    const catalog = new Map((await tx.exercise.findMany({
      where: { id: { in: day.exercises.map((e) => e.exerciseId) } }, select: { id: true, nameRu: true, nameEn: true },
    })).map((e) => [e.id, e]));
    // двумя пакетными запросами, а не по два на упражнение: база за океаном (~150 мс на запрос)
    const exRows: Prisma.WorkoutExerciseCreateManyInput[] = [];
    const setRows: Prisma.WorkoutSetCreateManyInput[] = [];
    let order = 1;
    for (const te of day.exercises) {
      const ex = catalog.get(te.exerciseId);
      if (!ex) continue;
      const weId = randomUUID();
      const timed = isTimedExercise(ex.nameRu, ex.nameEn);
      // отдых из программы — в таймер; у упражнений на время в «повторах» секунды
      exRows.push({
        id: weId, tenantId, workoutId, exerciseId: te.exerciseId, orderIndex: order++, restSeconds: te.restSeconds ?? null,
        // запас, диапазон повторов и темп из программы — подсказки по ходу подхода и «на следующий раз»
        plannedRpe: te.targetRpe ?? null, ...plannedRange(te, timed), tempo: te.tempo ?? null,
      });
      const reps = timed ? timedSeconds(te.reps, null) : te.reps;
      for (let i = 0; i < Math.max(1, te.sets); i++) {
        setRows.push({ tenantId, workoutExerciseId: weId, setIndex: i + 1, plannedWeightKg: te.weightKg, plannedReps: reps });
      }
    }
    if (exRows.length) await tx.workoutExercise.createMany({ data: exRows });
    if (setRows.length) await tx.workoutSet.createMany({ data: setRows });
    return true;
  }, { timeout: 20_000 });
}

/** Ближайшие тренировки программы с начала сегодняшнего дня — для «сегодня по программе». */
export async function upcomingSessions(tenantId: string, clientId: string, now = new Date(), take = 12): Promise<ProgramSession[]> {
  const rows = await prisma.workout.findMany({
    where: { tenantId, clientId, status: 'planned', programWeek: { not: null }, scheduledAt: { gte: localDayRange(localDate(now)).gte } },
    orderBy: { scheduledAt: 'asc' },
    take,
    select: { id: true, programWeek: true, programDay: true, scheduledAt: true, mode: true },
  });
  return rows.map((w) => ({
    id: w.id, week: w.programWeek!, day: w.programDay!, scheduledAt: w.scheduledAt!.toISOString(),
    mode: w.mode === 'online' ? 'online' : 'inperson',
  }));
}

/** Программа начата: есть начатая или сделанная тренировка программы с её создания (или перенесённая из дневника). */
async function programStarted(tenantId: string, clientId: string, programCreatedAt: Date): Promise<boolean> {
  const n = await prisma.workout.count({
    where: {
      tenantId, clientId, programWeek: { not: null }, status: { in: ['in_progress', 'completed'] },
      OR: [{ startedAt: { gte: programCreatedAt } }, { source: 'import' }],
    },
  });
  return n > 0;
}

/** Начало сегодняшнего дня по часам расписания программы. */
function todayStart(schedule: ProgramSchedule | null | undefined, now: Date): Date {
  const tz = validTimeZone(schedule?.tz);
  return localDayRange(localDate(now, tz), tz).gte;
}

/**
 * Программа ждёт первую тренировку (владелец 08.10.2026: «нет смысла, чтобы программа
 * начиналась, пока человек не провёл даже первую тренировку»). Пока ни одной тренировки
 * программы не было, прошедшие даты — не пропуск: расписание тем же днём недели и временем
 * встаёт заново с сегодняшнего дня и с первого дня программы. Вызывается при чтении программы.
 * true — расписание переставлено.
 */
export async function holdUntilFirstWorkout(tenantId: string, clientId: string, now = new Date()): Promise<boolean> {
  const program = await prisma.clientProgram.findFirst({ where: { tenantId, clientId }, select: { schedule: true, createdAt: true } });
  const s = program?.schedule as ProgramSchedule | null | undefined;
  if (!program || !s?.weekdays?.length || !s.time || !s.mode) return false;
  const past = await prisma.workout.count({
    where: { tenantId, clientId, status: 'planned', programWeek: { not: null }, scheduledAt: { lt: todayStart(s, now) } },
  });
  if (!past || (await programStarted(tenantId, clientId, program.createdAt))) return false;
  const r = await scheduleProgram(tenantId, clientId, { ...s, startDate: localDate(now, validTimeZone(s.tz)), restart: true }, now);
  return !('error' in r);
}

/** Пропущенные тренировки программы: их день прошёл, а они не начаты. За последние 4 недели, старые первыми. */
export async function missedSessions(tenantId: string, clientId: string, schedule: ProgramSchedule | null | undefined, now = new Date()): Promise<ProgramSession[]> {
  const start = todayStart(schedule, now);
  const rows = await prisma.workout.findMany({
    where: {
      tenantId, clientId, status: 'planned', programWeek: { not: null },
      scheduledAt: { lt: start, gte: new Date(start.getTime() - 28 * 86_400_000) },
    },
    orderBy: { scheduledAt: 'asc' },
    take: 12,
    select: { id: true, programWeek: true, programDay: true, scheduledAt: true, mode: true },
  });
  return rows.map((w) => ({
    id: w.id, week: w.programWeek!, day: w.programDay!, scheduledAt: w.scheduledAt!.toISOString(),
    mode: w.mode === 'online' ? 'online' : 'inperson',
  }));
}

export type MissedAction = { action: 'done' } | { action: 'skip' } | { action: 'move'; date: string };
type MissedResult = { ok: true; shifted?: number } | { error: 'SESSION_NOT_FOUND' | 'BAD_DATE' };

/**
 * Что сделать с пропущенной тренировкой (владелец 08.10.2026):
 *  - skip — просто пропустить: день программы не делается, дальше всё как стояло;
 *  - move — на выбранную дату (сегодня или позже) в то же время, и все следующие
 *    тренировки программы сдвигаются на столько же дней;
 *  - done — «сделал, но не записал»: подставляются упражнения дня, подходы отмечаются
 *    сделанными как в плане, тренировка — сделанной в тот день. Дальше её завершает
 *    вызывающий (пакет, отчёт, «живая программа» — как у обычной).
 */
export async function resolveMissed(tenantId: string, workoutId: string, a: MissedAction, now = new Date()): Promise<MissedResult> {
  const w = await prisma.workout.findFirst({
    where: { id: workoutId, tenantId, status: 'planned' },
    select: { id: true, clientId: true, scheduledAt: true, programWeek: true },
  });
  if (!w?.scheduledAt) return { error: 'SESSION_NOT_FOUND' };
  if (a.action === 'skip') {
    await prisma.workout.update({ where: { id: w.id }, data: { status: 'skipped' } });
    return { ok: true };
  }
  if (a.action === 'move') {
    const program = await prisma.clientProgram.findFirst({ where: { tenantId, clientId: w.clientId }, select: { schedule: true } });
    const tz = validTimeZone((program?.schedule as ProgramSchedule | null | undefined)?.tz);
    const today = localDate(now, tz);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(a.date) || a.date < today || a.date > addDays(today, 120)) return { error: 'BAD_DATE' };
    const from = localDate(w.scheduledAt, tz);
    const shift = Math.round((Date.parse(`${a.date}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86_400_000);
    if (shift <= 0) return { ok: true, shifted: 0 };
    // эта и все следующие несделанные тренировки программы — на столько же дней вперёд, время то же
    const rows = await prisma.workout.findMany({
      where: { tenantId, clientId: w.clientId, status: 'planned', programWeek: { not: null }, scheduledAt: { gte: w.scheduledAt } },
      select: { id: true, scheduledAt: true },
    });
    const hhmm = (d: Date) => new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hour12: false }).format(d);
    await prisma.$transaction(rows.map((r) => prisma.workout.update({
      where: { id: r.id },
      data: {
        scheduledAt: localInstant(addDays(localDate(r.scheduledAt!, tz), shift), hhmm(r.scheduledAt!), tz),
        // новое время — старые напоминания и ответ клиента к нему не относятся
        reminderSentAt: null, dayBeforeSentAt: null, clientResponse: null, clientRespondedAt: null,
      },
    })));
    return { ok: true, shifted: rows.length };
  }
  // done: упражнения дня — как при старте, подходы — сделаны по плану, время — тот день
  if (!(await claimAndFillPlanned(tenantId, w.id, w.scheduledAt))) return { error: 'SESSION_NOT_FOUND' };
  const sets = await prisma.workoutSet.findMany({ where: { tenantId, workoutExercise: { workoutId: w.id } }, select: { id: true, plannedWeightKg: true, plannedReps: true } });
  await prisma.$transaction([
    ...sets.map((st) => prisma.workoutSet.update({
      where: { id: st.id }, data: { completed: true, actualWeightKg: st.plannedWeightKg, actualReps: st.plannedReps },
    })),
    prisma.workout.update({ where: { id: w.id }, data: { status: 'completed', completedAt: new Date(w.scheduledAt.getTime() + 60 * 60_000) } }),
  ]);
  return { ok: true };
}

/**
 * Неделя программы по расписанию. current — неделя, которую клиент уже начал
 * (есть начатая/сделанная тренировка этой недели и в ней ещё остались дни);
 * null — сейчас стык недель: прошлая закрыта, следующая не начата, замораживать
 * нечего. next — неделя ближайшей несделанной тренировки.
 */
export async function scheduledProgramWeek(
  tenantId: string, clientId: string, programCreatedAt: Date, now = new Date(),
): Promise<{ current: number | null; next: number | null }> {
  const nextRow = await prisma.workout.findFirst({
    where: { tenantId, clientId, status: 'planned', programWeek: { not: null }, scheduledAt: { gte: localDayRange(localDate(now)).gte } },
    orderBy: { scheduledAt: 'asc' },
    select: { programWeek: true },
  });
  const next = nextRow?.programWeek ?? null;
  if (next == null) return { current: null, next: null };
  const begun = await prisma.workout.count({
    where: { tenantId, clientId, programWeek: next, status: { in: ['in_progress', 'completed'] }, startedAt: { gte: programCreatedAt } },
  });
  return { current: begun ? next : null, next };
}
