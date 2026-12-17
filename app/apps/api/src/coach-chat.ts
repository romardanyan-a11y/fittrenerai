import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { prisma } from '@fit/db';
import { SELF_TENANT, type ProgramWeek, APP_NAME } from '@fit/shared';
import { HABITS, EXERCISES, activeHabits, type HabitsConfig } from '@fit/shared/data';
import { liftTrends, pluralRu, WEEK_PHASE_RU } from '@fit/domain';
import { ok, fail, ctx } from './http.js';
import { localDate } from './time.js';
import { aiLive, coachChatAI } from './ai.js';
import { checkAndCountUsage, entitlement, refundUsage, usageThisMonth } from './entitlements.js';
import { nutritionContext } from './nutrition.js';

/**
 * ИИ-тренер в чате — вкладка «Тренер» из «Ромы». Только для занимающихся сами:
 * у клиента тренера есть живой тренер, и второй советчик спорил бы с ним
 * (решение владельца, сентябрь 2026). Лимит — 100 вопросов в месяц (SELF_LIMITS).
 *
 * Модель видит анкету, программу, последние тренировки, силовые и режим дня —
 * собираем это заново на каждый вопрос, чтобы ответ шёл по свежим данным.
 */

const METRIC = 'ai_coach_chat_count';
const LIMIT_KEY = 'ai_coach_chat_monthly_limit';
/** сколько прошлых реплик отдаём модели — хватает держать нить, не раздувая запрос */
const HISTORY_TURNS = 12;

const SYSTEM = `Ты опытный тренер по силовым тренировкам в приложении ${APP_NAME}. Человек занимается сам, без живого тренера; первым сообщением идут его анкета, программа и журнал из трекера.
Отвечай по-русски, на «ты», коротко и конкретно — обычно 3–8 предложений, с цифрами из его данных: веса, повторы, даты. Советуй в рамках его программы. Если предлагаешь замену упражнения, называй конкретное упражнение — его можно выбрать кнопкой «Заменить» в тренировке. Сам ты ничего в приложении не меняешь — говори, что сделать человеку.
Диагнозов не ставь: при острой боли, онемении, боли дольше двух недель или после травмы советуй спортивного врача или травматолога. Лекарства, гормоны и фармакологию не советуй. Из добавок — только хорошо изученные (протеин, креатин, кофеин) в обычных дозах.
Про еду отвечай по его дневнику питания и норме из данных: называй конкретные продукты и граммы, чтобы добрать белок или уложиться в калории, и учитывай, что он уже съел сегодня. Норма и калории в дневнике — оценка, не медицинская диета.
Если вопрос не про тренировки, питание, сон и восстановление — коротко верни разговор к ним.
Пиши простым текстом: без заголовков, таблиц и звёздочек, без приветствий и воды. Список — короткими строками, каждая с новой строки.`;

const fmt = (n: number) => String(Math.round(n * 10) / 10).replace('.', ',');

async function isSelfTenant(tenantId: string) {
  const t = await prisma.tenant.findUnique({ where: { id: tenantId }, select: { type: true } });
  return t?.type === SELF_TENANT;
}

/**
 * Кому ИИ-тренер доступен и по какому счётчику (решение владельца 07.10.2026):
 * занимающемуся сам — на весь аккаунт; клиенту тренера — если тариф тренера платный,
 * до N вопросов на каждого клиента в месяц. null — недоступен.
 */
async function chatAccess(tenantId: string, clientId: string, role: string): Promise<{ metric: string; limitKey: string; withCoach: boolean } | null> {
  if (await isSelfTenant(tenantId)) return { metric: METRIC, limitKey: LIMIT_KEY, withCoach: false };
  // у клиента тренера это его личный помощник: тренер за него не спрашивает и его вопросы не читает
  if (role !== 'client') return null;
  const perClient = await entitlement(tenantId, 'client_ai_chat_monthly_limit', 0);
  return perClient !== 0 ? { metric: `${METRIC}:${clientId}`, limitKey: 'client_ai_chat_monthly_limit', withCoach: true } : null;
}

/** У клиента живой тренер: ИИ подсказывает, но программу тренера не переделывает. */
const WITH_COACH = `
У человека есть живой тренер, и программу составляет он. Не меняй программу, веса и нагрузку тренера и не спорь с ним: если вопрос про изменение программы, замену упражнений надолго, боль или травму — коротко ответь и посоветуй обсудить с тренером в переписке приложения (вкладка «Чат»).`;

/** Данные человека одним текстом — как ctxText() в «Роме», только из базы. */
export async function buildCoachContext(tenantId: string, clientId: string): Promise<string> {
  const now = new Date();
  const today = localDate(now);
  const [client, constraints, program, workouts, lastProgramDone, habitDays, checkin] = await Promise.all([
    prisma.client.findFirst({ where: { id: clientId, tenantId } }),
    prisma.clientConstraint.findMany({ where: { tenantId, clientId, active: true, type: { in: ['injury', 'limitation', 'avoid_exercise', 'preference'] } }, select: { type: true, description: true } }),
    prisma.clientProgram.findFirst({ where: { tenantId, clientId }, select: { title: true, plan: true, meta: true, createdAt: true } }),
    prisma.workout.findMany({
      where: { tenantId, clientId, status: 'completed', completedAt: { gte: new Date(now.getTime() - 183 * 86_400_000) } },
      orderBy: { completedAt: 'desc' },
      take: 60,
      select: {
        completedAt: true, title: true, notes: true,
        exercises: {
          orderBy: { orderIndex: 'asc' },
          select: { exerciseId: true, exercise: { select: { nameRu: true } }, sets: { orderBy: { setIndex: 'asc' }, select: { actualWeightKg: true, actualReps: true, completed: true, rpe: true } } },
        },
      },
    }),
    prisma.workout.findFirst({
      where: { tenantId, clientId, status: 'completed', programWeek: { not: null } },
      orderBy: { completedAt: 'desc' },
      select: { programWeek: true, programDay: true, completedAt: true, source: true },
    }),
    prisma.clientHabitDay.findMany({ where: { tenantId, clientId, date: { gte: localDate(new Date(now.getTime() - 6 * 86_400_000)) } }, select: { date: true, done: true } }),
    prisma.dailyCheckIn.findFirst({ where: { tenantId, clientId }, orderBy: { date: 'desc' }, select: { date: true, sleepQuality: true, soreness: true, energy: true, note: true } }),
  ]);

  const lines: string[] = [`Сегодня ${today}.`];
  if (client) {
    const age = client.birthDate ? Math.floor((now.getTime() - client.birthDate.getTime()) / (365.25 * 86_400_000)) : null;
    const level = { beginner: 'новичок', intermediate: 'средний', advanced: 'продвинутый' }[client.experienceLevel ?? ''] ?? null;
    const place = { home: 'дома', studio: 'в студии', gym: 'в зале' }[client.environment ?? ''] ?? null;
    lines.push([
      client.sex === 'female' ? 'Женщина' : client.sex === 'male' ? 'Мужчина' : null,
      age ? pluralRu(age, 'год', 'года', 'лет') : null,
      client.heightCm ? `рост ${Number(client.heightCm)} см` : null,
      client.currentWeightKg ? `вес ${fmt(Number(client.currentWeightKg))} кг` : null,
      level ? `опыт: ${level}` : null,
      client.primaryGoal ? `цель: ${client.primaryGoal}` : null,
      place ? `тренируется ${place}` : null,
    ].filter(Boolean).join(', ') + '.');
    const q = (client.questionnaire && typeof client.questionnaire === 'object' ? client.questionnaire : {}) as {
      daysPerWeek?: number; minutesPerSession?: number; equipment?: string[]; note?: string;
      focus?: string[]; avoidExerciseIds?: string[]; trainTime?: string;
    };
    const TIME_RU: Record<string, string> = { morning: 'утром', day: 'днём', evening: 'вечером' };
    const avoidNames = (q.avoidExerciseIds ?? []).map((id) => EXERCISES.find((e) => e.id === id)?.nameRu).filter(Boolean);
    const qs = [
      q.daysPerWeek ? `${pluralRu(q.daysPerWeek, 'тренировка', 'тренировки', 'тренировок')} в неделю` : null,
      q.minutesPerSession ? `по ${q.minutesPerSession} минут` : null,
      q.equipment?.length ? `оборудование: ${q.equipment.join(', ')}` : null,
      q.focus?.length ? `хочет подтянуть в первую очередь: ${q.focus.join(', ').toLowerCase()}` : null,
      avoidNames.length ? `не хочет делать: ${avoidNames.join(', ').toLowerCase()} — не предлагай` : null,
      q.trainTime && TIME_RU[q.trainTime] ? `удобнее тренироваться ${TIME_RU[q.trainTime]}` : null,
      q.note ? `пожелания: ${q.note.slice(0, 300)}` : null,
    ].filter(Boolean);
    if (qs.length) lines.push(`Анкета: ${qs.join('; ')}.`);
  }
  if (constraints.length) {
    const RU: Record<string, string> = { injury: 'травма', limitation: 'ограничение', avoid_exercise: 'не делает', preference: 'предпочтение' };
    lines.push(`Ограничения: ${constraints.map((x) => `${RU[x.type] ?? x.type} — ${x.description.slice(0, 160)}`).join('; ')}.`);
  }

  // программа: где он сейчас и план этой недели с весами
  const plan = program?.plan as ProgramWeek[] | undefined;
  if (program && plan?.length) {
    const last = lastProgramDone && (lastProgramDone.source === 'import' || (lastProgramDone.completedAt && lastProgramDone.completedAt >= program.createdAt))
      ? lastProgramDone
      : null;
    let week = last?.programWeek ?? 1;
    const daysInWeek = plan[week - 1]?.days.length ?? 0;
    if (last && last.programDay != null && last.programDay >= daysInWeek && week < plan.length) week += 1;
    const w = plan[Math.min(week, plan.length) - 1]!;
    lines.push('');
    lines.push(`Программа «${program.title}», ${plan.length} нед. Сейчас неделя ${w.week}${w.phase ? ` (${WEEK_PHASE_RU[w.phase]})` : ''}.` +
      (last ? ` Последний сделанный день программы: неделя ${last.programWeek}, день ${last.programDay}, ${localDate(last.completedAt!)}.` : ' Тренировок по программе ещё не было.'));
    w.days.forEach((d, i) => {
      lines.push(`День ${i + 1} «${d.title}»: ` + d.exercises.map((e) => `${e.name} ${e.sets}×${e.reps}${e.weightKg ? ` @${fmt(e.weightKg)} кг` : ''}${e.targetRpe ? ` RPE ${e.targetRpe}` : ''}`).join('; '));
    });
  } else {
    lines.push('', 'Программы пока нет — тренируется по своим тренировкам.');
  }

  // журнал: последние 8 тренировок подробно
  if (workouts.length) {
    lines.push('', 'Журнал, последние тренировки (вес×повторы, только сделанные подходы):');
    for (const w of workouts.slice(0, 8).reverse()) {
      const ex = w.exercises
        .map((e) => {
          const done = e.sets.filter((s) => s.completed && (s.actualReps ?? 0) > 0);
          if (!done.length) return null;
          const rpe = done.map((s) => Number(s.rpe ?? 0)).filter((v) => v > 0);
          return `${e.exercise.nameRu} ${done.map((s) => `${fmt(Number(s.actualWeightKg ?? 0))}×${s.actualReps}`).join(', ')}` +
            (rpe.length ? ` (RPE ~${fmt(rpe.reduce((a, b) => a + b, 0) / rpe.length)})` : '');
        })
        .filter(Boolean);
      lines.push(`${localDate(w.completedAt!)}${w.title ? ` «${w.title}»` : ''}: ${ex.join('; ') || 'без отмеченных подходов'}${w.notes ? `. Заметка: ${w.notes.slice(0, 200)}` : ''}`);
    }
  } else {
    lines.push('', 'Завершённых тренировок пока нет.');
  }

  // силовые «старт → сейчас» — тот же расчёт, что в плитках «Прогресса»
  const trends = liftTrends(workouts.map((w) => ({
    date: localDate(w.completedAt!),
    exercises: w.exercises.map((e) => ({
      exerciseId: e.exerciseId, name: e.exercise.nameRu,
      sets: e.sets.map((s) => ({ weight: Number(s.actualWeightKg ?? 0), reps: s.actualReps ?? 0, done: s.completed })),
    })),
  })));
  if (trends.length) {
    lines.push('', 'Расчётный максимум на раз за полгода (старт → сейчас): ' +
      trends.map((t) => `${t.name} ${t.start} → ${t.now} кг (${t.changePct > 0 ? '+' : ''}${fmt(t.changePct)} %, ${pluralRu(t.sessions, 'тренировка', 'тренировки', 'тренировок')})`).join('; ') + '.');
  }

  // режим дня за неделю и последний чек-ин
  const cfg = (client?.habitsConfig ?? null) as HabitsConfig | null;
  const active = activeHabits(cfg);
  if (active.length && habitDays.length) {
    const count = (id: string) => habitDays.filter((d) => d.done.includes(id)).length;
    lines.push('', 'Режим дня за 7 дней (сколько дней отмечено): ' + active.map((a) => {
      const title = a.def ? (HABITS.find((h) => h.id === a.id)?.short ?? a.id) : a.custom!.title;
      return `${title} ${count(a.id)}/7`;
    }).join(', ') + '.');
  }
  if (checkin) {
    lines.push(`Самочувствие ${localDate(checkin.date)} (1–5): сон ${checkin.sleepQuality}, мышцы ${checkin.soreness} (5 — свежие), энергия ${checkin.energy}${checkin.note ? `, заметка: ${checkin.note.slice(0, 160)}` : ''}.`);
  }
  // дневник питания: норма, сегодня по приёмам, неделя, вода
  if (client) lines.push(...(await nutritionContext(client)));
  return lines.join('\n');
}

export function registerCoachChat(app: FastifyInstance) {
  // доступен ли ИИ-тренер этому человеку — без ошибки (по нему приложение решает, показывать ли вход)
  app.get('/clients/:id/coach-chat/access', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    const { id } = req.params as { id: string };
    const access = await chatAccess(c.tenantId, id, c.role);
    return ok({ available: Boolean(access) && aiLive, withCoach: access?.withCoach ?? false });
  });

  // переписка, лимит и доступен ли тренер вообще
  app.get('/clients/:id/coach-chat', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    const { id } = req.params as { id: string };
    const access = await chatAccess(c.tenantId, id, c.role);
    if (!access) return fail('FORBIDDEN', 'ИИ-тренер — у занимающихся сами и в платном тарифе тренера');
    const client = await prisma.client.findFirst({ where: { id, tenantId: c.tenantId }, select: { id: true } });
    if (!client) return fail('CLIENT_NOT_FOUND', 'not found');
    const [rows, usage] = await Promise.all([
      prisma.coachChatMessage.findMany({ where: { tenantId: c.tenantId, clientId: id }, orderBy: { createdAt: 'desc' }, take: 60 }),
      usageThisMonth(c.tenantId, access.metric, access.limitKey),
    ]);
    return ok({
      available: aiLive,
      used: usage.used,
      limit: usage.limit,
      messages: rows.reverse().map((m) => ({ id: m.id, role: m.role, text: m.text, at: m.createdAt.toISOString() })),
    });
  });

  app.post('/clients/:id/coach-chat', { config: { rateLimit: { max: 8, timeWindow: '1 minute' } } }, async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    const { id } = req.params as { id: string };
    const body = z.object({ text: z.string().trim().min(1).max(1000) }).safeParse(req.body ?? {});
    if (!body.success) return fail('BAD_REQUEST', 'Напиши вопрос — до 1000 знаков');
    const access = await chatAccess(c.tenantId, id, c.role);
    if (!access) return fail('FORBIDDEN', 'ИИ-тренер — у занимающихся сами и в платном тарифе тренера');
    const client = await prisma.client.findFirst({ where: { id, tenantId: c.tenantId }, select: { id: true } });
    if (!client) return fail('CLIENT_NOT_FOUND', 'not found');
    if (!aiLive) return fail('AI_UNAVAILABLE', 'ИИ-тренер сейчас недоступен');

    const usage = await checkAndCountUsage(c.tenantId, access.metric, access.limitKey);
    if (!usage.allowed) return fail('LIMIT_REACHED', `В этом месяце вопросы закончились (${usage.limit}). Новые — с 1-го числа.`);

    const history = (await prisma.coachChatMessage.findMany({
      where: { tenantId: c.tenantId, clientId: id }, orderBy: { createdAt: 'desc' }, take: HISTORY_TURNS,
    })).reverse();
    const started = Date.now();
    try {
      const context = await buildCoachContext(c.tenantId, id);
      const res = await coachChatAI({
        system: access.withCoach ? SYSTEM + WITH_COACH : SYSTEM,
        context,
        history: history.map((m) => ({ role: m.role === 'assistant' ? 'assistant' as const : 'user' as const, text: m.text })),
        question: body.data.text,
      });
      if (!res.text) throw new Error('EMPTY_REPLY');
      // обе реплики пишем после ответа: при ошибке в переписке не остаётся вопроса без ответа
      const q = await prisma.coachChatMessage.create({ data: { tenantId: c.tenantId, clientId: id, role: 'user', text: body.data.text } });
      const a = await prisma.coachChatMessage.create({ data: { tenantId: c.tenantId, clientId: id, role: 'assistant', text: res.text.slice(0, 6000) } });
      await prisma.aiRequest.create({
        data: {
          tenantId: c.tenantId, userId: c.userId, clientId: id, type: 'coach_chat', status: 'ok',
          model: res.model, latencyMs: Date.now() - started, tokenUsage: res.usage,
        },
      });
      return ok({
        used: usage.used,
        limit: usage.limit,
        messages: [q, a].map((m) => ({ id: m.id, role: m.role, text: m.text, at: m.createdAt.toISOString() })),
      });
    } catch (e) {
      await refundUsage(c.tenantId, access.metric);
      await prisma.aiRequest.create({
        data: {
          tenantId: c.tenantId, userId: c.userId, clientId: id, type: 'coach_chat', status: 'error',
          latencyMs: Date.now() - started, errorMessage: (e instanceof Error ? e.message : String(e)).slice(0, 500),
        },
      });
      return fail('AI_FAILED', 'Не получилось получить ответ. Попробуй ещё раз.');
    }
  });

  // «Новый разговор»: старая переписка больше не тянется в контекст
  app.delete('/clients/:id/coach-chat', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    const { id } = req.params as { id: string };
    if (!(await chatAccess(c.tenantId, id, c.role))) return fail('FORBIDDEN', 'ИИ-тренер — у занимающихся сами и в платном тарифе тренера');
    await prisma.coachChatMessage.deleteMany({ where: { tenantId: c.tenantId, clientId: id } });
    return ok({ ok: true });
  });
}
