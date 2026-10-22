import { SELF_TENANT } from '@fit/shared';
import { prisma } from '@fit/db';
import { LIFTS, LIFT_RU, STRENGTH_LEVELS, e1rmFromSet, strengthLevel, type Lift } from '@fit/domain';
import { tgCall, openAppKeyboard } from './telegram-bot.js';
import { localDate, localDayRange, addDays, localWeekday, localHour } from './time.js';
import { resolveStrength } from './programs.js';
import { foodWeekFor, foodLoggersIn } from './nutrition.js';

/**
 * Итог недели клиенту — в воскресенье вечером, в Telegram.
 *
 * Тренер видит прогресс клиента каждую тренировку, а сам клиент — почти никогда:
 * между тренировками он не открывает приложение. Короткое «3 тренировки, 12 т,
 * рекорд в жиме, до „продвинутого“ в приседе 7,5 кг» — это то, ради чего хочется
 * прийти и на следующей неделе. Тренеру это ничего не стоит.
 *
 * Шлём только тем, кто тренировался на этой неделе: упрёк «вы не тренировались»
 * от бота — плохая мотивация. Раз в неделю (Client.weeklyRecapSentOn), выключается
 * во «Я» у тренера.
 */

const RECAP_FROM = 18;
const RECAP_TO = 22;

const fmt = (n: number) => String(Math.round(n * 10) / 10).replace('.', ',');
const tonnage = (kg: number) => (kg >= 1000 ? `${fmt(kg / 1000)} т` : `${Math.round(kg)} кг`);
const workoutsWord = (n: number) =>
  n % 10 === 1 && n % 100 !== 11 ? 'тренировка'
    : [2, 3, 4].includes(n % 10) && ![12, 13, 14].includes(n % 100) ? 'тренировки' : 'тренировок';

export interface WeekStats {
  workouts: number;
  prevWorkouts: number;
  tonnageKg: number;
  records: { name: string; weight: number; reps: number; e1rm: number }[];
}

/** Статистика недели клиента: тренировки, тоннаж, рекорды по расчётному 1ПМ. */
export async function weekStats(tenantId: string, clientId: string, weekStart: Date, now: Date): Promise<WeekStats> {
  const workouts = await prisma.workout.findMany({
    where: { tenantId, clientId, status: 'completed', completedAt: { gte: weekStart, lte: now } },
    include: { exercises: { include: { exercise: { select: { id: true, nameRu: true } }, sets: true } } },
  });
  const prevWorkouts = await prisma.workout.count({
    where: { tenantId, clientId, status: 'completed', completedAt: { gte: new Date(weekStart.getTime() - 7 * 86_400_000), lt: weekStart } },
  });

  let tonnageKg = 0;
  const bestThisWeek = new Map<string, { name: string; weight: number; reps: number; e1rm: number }>();
  for (const w of workouts) {
    for (const we of w.exercises) {
      for (const s of we.sets) {
        if (!s.completed || s.setType === 'warmup') continue;
        const weight = Number(s.actualWeightKg ?? s.plannedWeightKg ?? 0);
        const reps = s.actualReps ?? s.plannedReps ?? 0;
        if (weight <= 0 || reps <= 0) continue;
        tonnageKg += weight * reps;
        if (reps > 12) continue; // рекорд по 1ПМ из подхода на 20 повторов — не рекорд
        const e = e1rmFromSet(weight, reps);
        const cur = bestThisWeek.get(we.exercise.id);
        if (!cur || e > cur.e1rm) bestThisWeek.set(we.exercise.id, { name: we.exercise.nameRu, weight, reps, e1rm: e });
      }
    }
  }

  // рекорд — если лучше всего, что было до этой недели (за год); первое выполнение — не рекорд
  const records: WeekStats['records'] = [];
  if (bestThisWeek.size) {
    const before = await prisma.workoutSet.findMany({
      where: {
        tenantId, completed: true,
        workoutExercise: {
          exerciseId: { in: [...bestThisWeek.keys()] },
          workout: { clientId, status: 'completed', completedAt: { gte: new Date(weekStart.getTime() - 365 * 86_400_000), lt: weekStart } },
        },
      },
      select: { actualWeightKg: true, actualReps: true, plannedWeightKg: true, plannedReps: true, workoutExercise: { select: { exerciseId: true } } },
      take: 5000,
    });
    const bestBefore = new Map<string, number>();
    for (const s of before) {
      const weight = Number(s.actualWeightKg ?? s.plannedWeightKg ?? 0);
      const reps = s.actualReps ?? s.plannedReps ?? 0;
      if (weight <= 0 || reps <= 0 || reps > 12) continue;
      const e = e1rmFromSet(weight, reps);
      const id = s.workoutExercise.exerciseId;
      if (e > (bestBefore.get(id) ?? 0)) bestBefore.set(id, e);
    }
    for (const [id, b] of bestThisWeek) {
      const prev = bestBefore.get(id);
      if (prev != null && b.e1rm > prev + 0.01) records.push(b);
    }
    records.sort((a, b) => b.e1rm - a.e1rm);
  }
  return { workouts: workouts.length, prevWorkouts, tonnageKg, records: records.slice(0, 3) };
}

/** Строка «до следующего уровня» — ближайшая достижимая цель среди подтверждённых силовых. */
export function nextLevelLine(
  baselines: Partial<Record<Lift, { kg: number; source: string }>>,
  bodyWeightKg: number | null | undefined,
  sex: string | null | undefined,
): string | null {
  let best: { lift: Lift; toNext: number; label: string } | null = null;
  for (const l of LIFTS) {
    const b = baselines[l];
    if (!b || b.source === 'derived' || b.source === 'estimate') continue;
    const lvl = strengthLevel(l, b.kg, bodyWeightKg, sex);
    if (!lvl || lvl.toNextKg == null || lvl.toNextKg <= 0) continue;
    // ближе по доле от текущего 1ПМ — реальнее цель
    if (!best || lvl.toNextKg / b.kg < best.toNext / (baselines[best.lift]!.kg)) {
      best = { lift: l, toNext: lvl.toNextKg, label: STRENGTH_LEVELS[lvl.index + 1]! };
    }
  }
  return best ? `До уровня «${best.label}» в движении «${LIFT_RU[best.lift]}» — ${fmt(best.toNext)} кг` : null;
}

export interface FoodWeek {
  loggedDays: number; avgKcal: number; avgProtein: number; inRangeDays: number; tip: string;
  targetKcal: number; targetProtein: number; waterDays: number | null;
}

export function recapText(firstName: string, st: WeekStats, levelLine: string | null, food: FoodWeek | null = null): string {
  const lines = [`📊 Итоги недели, ${firstName}!`, ''];
  if (st.workouts > 0) {
    lines.push(`Тренировок: ${st.workouts}`);
    if (st.tonnageKg > 0) lines.push(`Поднято за неделю: ${tonnage(st.tonnageKg)}`);
    if (st.records.length) {
      lines.push(`🏆 Рекорды: ${st.records.map((r) => `${r.name} ${fmt(r.weight)}×${r.reps}`).join(', ')}`);
    }
    if (levelLine) lines.push(`💪 ${levelLine}`);
  }
  // питание — тем, кто записывал еду; средние только по дням с записями
  if (food) {
    if (st.workouts > 0) lines.push('');
    lines.push(`🍽 Питание: записано ${food.loggedDays} из 7 дней`);
    lines.push(`В среднем ${food.avgKcal} из ${food.targetKcal} ккал · белок ${food.avgProtein} из ${food.targetProtein} г`);
    lines.push(`В норме по калориям: ${food.inRangeDays} ${food.inRangeDays === 1 ? 'день' : food.inRangeDays >= 2 && food.inRangeDays <= 4 ? 'дня' : 'дней'}` +
      (food.waterDays != null ? ` · вода в норме: ${food.waterDays} ${food.waterDays === 1 ? 'день' : food.waterDays >= 2 && food.waterDays <= 4 ? 'дня' : 'дней'}` : ''));
    lines.push(`💡 ${food.tip}`);
  }
  if (st.workouts > 0) {
    lines.push('');
    lines.push(
      st.workouts > st.prevWorkouts && st.prevWorkouts > 0 ? 'Больше, чем на прошлой неделе — так держать!'
        : st.records.length ? 'Рекорды сами не ставятся — отличная работа!'
        : st.workouts >= 3 ? 'Стабильная неделя — это и есть прогресс.'
        : 'Каждая тренировка в копилку. До встречи на следующей неделе!',
    );
  }
  return lines.join('\n');
}

export async function runWeeklyRecaps(now = new Date()) {
  if (localWeekday(now) !== 0) return { skipped: 'day' as const, sent: 0 };
  const hour = localHour(now);
  if (hour < RECAP_FROM || hour >= RECAP_TO) return { skipped: 'hour' as const, sent: 0 };
  const today = localDate(now);
  const weekStart = localDayRange(addDays(today, -6)).gte; // понедельник 00:00 по часам тренера
  const days = Array.from({ length: 7 }, (_, i) => addDays(today, i - 6));
  // итог — и тем, кто не тренировался, но вёл дневник питания: им есть что показать
  const eaters = await foodLoggersIn(days);

  const clients = await prisma.client.findMany({
    where: {
      status: 'active',
      user: { telegramUserId: { not: null } },
      coach: { weeklyRecaps: true },
      AND: [
        { OR: [{ weeklyRecapSentOn: null }, { weeklyRecapSentOn: { not: today } }] },
        { OR: [{ workouts: { some: { status: 'completed', completedAt: { gte: weekStart } } } }, { id: { in: eaters } }] },
      ],
    },
    include: { user: true, tenant: { select: { type: true } } },
    take: 1000,
  });

  let sent = 0;
  for (const client of clients) {
    // помечаем до отправки и условно: параллельный проход этого клиента уже не возьмёт
    const claimed = await prisma.client.updateMany({
      where: { id: client.id, OR: [{ weeklyRecapSentOn: null }, { weeklyRecapSentOn: { not: today } }] },
      data: { weeklyRecapSentOn: today },
    });
    if (claimed.count === 0) continue;
    const st = await weekStats(client.tenantId, client.id, weekStart, now);
    const food = await foodWeekFor(client, days).catch(() => null);
    if (st.workouts === 0 && !food) continue;
    const strength = st.workouts ? await resolveStrength(client.tenantId, client).catch(() => null) : null;
    const level = strength ? nextLevelLine(strength.baselines, strength.persona.bodyWeightKg, strength.persona.sex) : null;
    const res = (await tgCall('sendMessage', {
      chat_id: client.user!.telegramUserId!,
      text: recapText(client.fullName.split(' ')[0] ?? client.fullName, st, level, food),
      // кто занимается сам — сразу в «Итоги недели» с разбором (week-review.ts); клиенту тренера — главная
      reply_markup: client.tenant.type === SELF_TENANT ? openAppKeyboard('📊 Разбор недели', '/me?week=1') : openAppKeyboard('📈 Мой прогресс', '/me'),
    }).catch(() => null)) as { ok?: boolean } | null;
    if (res?.ok) sent += 1;
  }
  return { sent };
}
