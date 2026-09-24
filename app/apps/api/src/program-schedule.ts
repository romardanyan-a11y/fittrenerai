import { prisma, Prisma } from '@fit/db';
import type { ProgramWeek, ProgramSchedule, ProgramScheduleInput, ProgramSession } from '@fit/shared';
import { addDays, dateWeekday, localDate, localDayRange, localInstant } from './time.js';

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

/**
 * Раскладка дней программы по календарю, начиная с дня программы `from`.
 * Время, которое сегодня уже прошло, пропускаем — день программы уйдёт на
 * следующую подходящую дату, а не потеряется.
 */
export function layoutProgram(
  weeks: ProgramWeek[],
  s: Pick<ProgramSchedule, 'weekdays' | 'time' | 'startDate'>,
  from: { week: number; day: number },
  now: Date,
): PlanSlot[] {
  const days: { week: number; day: number }[] = [];
  for (const w of weeks) {
    w.days.forEach((_, i) => {
      if (w.week > from.week || (w.week === from.week && i + 1 >= from.day)) days.push({ week: w.week, day: i + 1 });
    });
  }
  const want = new Set(s.weekdays);
  const out: PlanSlot[] = [];
  let date = s.startDate;
  // 16 недель × 7 дней — не больше 112 дат; запас на случай одного дня в неделю
  for (let guard = 0; out.length < days.length && guard < 7 * 120; guard++, date = addDays(date, 1)) {
    if (!want.has(dateWeekday(date))) continue;
    const at = localInstant(date, s.time);
    if (at.getTime() <= now.getTime()) continue;
    out.push({ ...days[out.length]!, at });
  }
  return out;
}

type ScheduleResult =
  | { created: number; removed: number; first: string | null; last: string | null; schedule: ProgramSchedule }
  | { error: 'PROGRAM_NOT_FOUND' | 'CLIENT_NOT_FOUND' }
  | { error: 'WEEKDAYS_MISMATCH'; perWeek: number };

/** Поставить программу в расписание (или переставить). Будущие тренировки программы пересоздаются. */
export async function scheduleProgram(tenantId: string, clientId: string, input: ProgramScheduleInput, now = new Date()): Promise<ScheduleResult> {
  const program = await prisma.clientProgram.findFirst({ where: { tenantId, clientId } });
  if (!program) return { error: 'PROGRAM_NOT_FOUND' };
  const client = await prisma.client.findFirst({ where: { id: clientId, tenantId }, select: { coachId: true } });
  if (!client) return { error: 'CLIENT_NOT_FOUND' };
  const weeks = program.plan as ProgramWeek[];
  const perWeek = weeks[0]?.days.length ?? 0;
  // по дню недели на тренировку: иначе недели программы разъедутся с неделями календаря
  if (input.weekdays.length !== perWeek) return { error: 'WEEKDAYS_MISMATCH', perWeek };

  // переставляем посреди программы — продолжаем с ближайшего несделанного дня
  let from = { week: 1, day: 1 };
  if (!input.restart) {
    const next = await prisma.workout.findFirst({
      where: futureProgramSessions(tenantId, clientId, now),
      orderBy: { scheduledAt: 'asc' },
      select: { programWeek: true, programDay: true },
    });
    if (next?.programWeek && next.programDay) from = { week: next.programWeek, day: next.programDay };
  }

  const schedule: ProgramSchedule = {
    weekdays: [...input.weekdays].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7)), // с понедельника
    time: input.time, mode: input.mode, startDate: input.startDate,
  };
  const slots = layoutProgram(weeks, schedule, from, now);
  const mode = input.mode === 'self' ? 'online' : 'inperson';
  const removed = await prisma.$transaction(async (tx) => {
    const del = await tx.workout.deleteMany({ where: futureProgramSessions(tenantId, clientId, now) });
    await tx.workout.createMany({
      data: slots.map((s) => ({
        tenantId, clientId, coachId: client.coachId,
        title: programSessionTitle(weeks, s.week, s.day),
        status: 'planned', mode, scheduledAt: s.at, source: 'program',
        programWeek: s.week, programDay: s.day,
      })),
    });
    await tx.clientProgram.update({ where: { id: program.id }, data: { schedule: schedule as object } });
    return del.count;
  });
  return {
    created: slots.length, removed, schedule,
    first: slots[0]?.at.toISOString() ?? null,
    last: slots[slots.length - 1]?.at.toISOString() ?? null,
  };
}

/** Снять программу с расписания: будущие тренировки программы удаляются, прошедшие остаются. */
export async function unscheduleProgram(tenantId: string, clientId: string, now = new Date()): Promise<number> {
  const [del] = await prisma.$transaction([
    prisma.workout.deleteMany({ where: futureProgramSessions(tenantId, clientId, now) }),
    prisma.clientProgram.updateMany({ where: { tenantId, clientId }, data: { schedule: Prisma.DbNull } }),
  ]);
  return del.count;
}

/**
 * Программу заменили новой. Расписание переносится на неё, если число тренировок
 * в неделю совпадает (тренер ведь не менял дни и время) — новая программа встаёт
 * в те же дни с первой недели. Иначе будущие тренировки старой просто снимаются.
 */
export async function carryScheduleToNewProgram(tenantId: string, clientId: string, old: unknown, now = new Date()) {
  const prev = old as ProgramSchedule | null | undefined;
  if (prev?.weekdays?.length && prev.time && prev.mode) {
    const r = await scheduleProgram(tenantId, clientId, { ...prev, startDate: localDate(now), restart: true }, now);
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
 * Старт запланированной тренировки: planned → in_progress ровно один раз, и тот,
 * кто перевёл, подставляет упражнения дня программы. В одной транзакции: второй
 * одновременный старт (двойной тап) ждёт на строке и видит уже заполненную.
 */
export async function claimAndFillPlanned(tenantId: string, workoutId: string, now = new Date()): Promise<boolean> {
  return prisma.$transaction(async (tx) => {
    const claimed = await tx.workout.updateMany({
      where: { id: workoutId, tenantId, status: 'planned' },
      data: { status: 'in_progress', startedAt: now },
    });
    if (claimed.count === 0) return false;
    const w = await tx.workout.findUnique({ where: { id: workoutId }, select: { clientId: true, programWeek: true, programDay: true } });
    if (!w?.programWeek || !w.programDay) return true;
    if (await tx.workoutExercise.count({ where: { workoutId } })) return true;
    const prog = await tx.clientProgram.findFirst({ where: { tenantId, clientId: w.clientId } });
    const weeks = (prog?.plan ?? []) as ProgramWeek[];
    const day = weeks.find((x) => x.week === w.programWeek)?.days[w.programDay - 1];
    if (!day) return true;
    await tx.workout.update({ where: { id: workoutId }, data: { title: programSessionTitle(weeks, w.programWeek, w.programDay) } });
    const known = new Set((await tx.exercise.findMany({
      where: { id: { in: day.exercises.map((e) => e.exerciseId) } }, select: { id: true },
    })).map((e) => e.id));
    let order = 1;
    for (const te of day.exercises) {
      if (!known.has(te.exerciseId)) continue;
      const we = await tx.workoutExercise.create({ data: { tenantId, workoutId, exerciseId: te.exerciseId, orderIndex: order++ } });
      await tx.workoutSet.createMany({
        data: Array.from({ length: Math.max(1, te.sets) }, (_, i) => ({
          tenantId, workoutExerciseId: we.id, setIndex: i + 1, plannedWeightKg: te.weightKg, plannedReps: te.reps,
        })),
      });
    }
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

/** Неделя программы, которая идёт по расписанию: неделя ближайшей несделанной тренировки. */
export async function scheduledProgramWeek(tenantId: string, clientId: string, now = new Date()): Promise<number | null> {
  const next = await prisma.workout.findFirst({
    where: { tenantId, clientId, status: 'planned', programWeek: { not: null }, scheduledAt: { gte: localDayRange(localDate(now)).gte } },
    orderBy: { scheduledAt: 'asc' },
    select: { programWeek: true },
  });
  return next?.programWeek ?? null;
}
