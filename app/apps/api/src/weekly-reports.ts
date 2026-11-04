import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { prisma } from '@fit/db';
import { reportChanges, reportFlags, reportRulesDraft, estimate1rm, type WeeklyReportAnswers } from '@fit/domain';
import { WeeklyReportSubmitSchema, WeeklyReportAnswersSchema, SELF_TENANT, type WeeklyReportDto, type WeeklyReportStatsDto } from '@fit/shared';
import { ok, fail, ctx, canAccessClient, type Ctx } from './http.js';
import { tgCall, openAppKeyboard } from './telegram-bot.js';
import { checkAndCountUsage } from './entitlements.js';
import { weeklyReplyAI, type AiCallMeta } from './ai.js';

/**
 * Отчёт клиента за неделю (weekly check-in, идея из ночного разбора: так у Trainerize).
 * С пятницы по понедельник клиент тренера за минуту отмечает энергию, сон, настроение,
 * питание по плану, вес и пару фраз — тренер видит, что изменилось за неделю, получает
 * черновик ответа (ИИ, без него — по правилам) и отвечает: ответ ложится клиенту в «От
 * тренера» и приходит в Telegram. Не путать с ежедневным самочувствием (DailyCheckIn).
 */

const parse = <S extends z.ZodTypeAny>(schema: S, body: unknown): z.infer<S> | null => {
  const r = schema.safeParse(body ?? {});
  return r.success ? r.data : null;
};
const BAD = () => fail('BAD_REQUEST', 'Некорректные данные запроса');
const isCoach = (c: Ctx) => c.role === 'owner' || c.role === 'coach';
const DAY = 86_400_000;

type Row = { id: string; clientId: string; weekStart: string; answers: unknown; coachReply: string | null; repliedAt: Date | null; createdAt: Date };
function dto(r: Row, clientName?: string): WeeklyReportDto {
  return {
    id: r.id, clientId: r.clientId, weekStart: r.weekStart,
    answers: WeeklyReportAnswersSchema.parse(r.answers),
    coachReply: r.coachReply, repliedAt: r.repliedAt?.toISOString() ?? null, createdAt: r.createdAt.toISOString(),
    ...(clientName ? { clientName } : {}),
  };
}

/** Клиент этого тренера (тенант — свой: canAccessClient тренеру разрешает всё не глядя). */
async function ownClient(c: Ctx, id: string) {
  if (!(await canAccessClient(c, id))) return null;
  return prisma.client.findFirst({ where: { id, tenantId: c.tenantId }, include: { user: { select: { telegramUserId: true } } } });
}

/**
 * Неделя в делах — для тренера и черновика ответа: сколько тренировок сделано, сколько
 * было в плане (дней в неделю у программы) и сколько упражнений дали рекорд по максимуму
 * на раз против всего, что было раньше (за год).
 */
async function weekStats(tenantId: string, clientId: string, weekStart: string): Promise<WeeklyReportStatsDto> {
  const from = new Date(`${weekStart}T00:00:00Z`);
  const to = new Date(from.getTime() + 7 * DAY);
  const [done, program, sets] = await Promise.all([
    prisma.workout.count({ where: { tenantId, clientId, status: 'completed', completedAt: { gte: from, lt: to } } }),
    prisma.clientProgram.findFirst({ where: { tenantId, clientId }, select: { meta: true } }),
    prisma.workoutSet.findMany({
      where: {
        completed: true, actualWeightKg: { gt: 0 }, actualReps: { gt: 0 },
        workoutExercise: { workout: { tenantId, clientId, status: 'completed', completedAt: { gte: new Date(from.getTime() - 365 * DAY), lt: to } } },
      },
      select: { actualWeightKg: true, actualReps: true, workoutExercise: { select: { exerciseId: true, workout: { select: { completedAt: true } } } } },
      take: 5000,
    }),
  ]);
  const before = new Map<string, number>();
  const during = new Map<string, number>();
  for (const s of sets) {
    const e1 = estimate1rm(Number(s.actualWeightKg), s.actualReps ?? 0);
    const at = s.workoutExercise.workout.completedAt;
    const m = at && at >= from ? during : before;
    const id = s.workoutExercise.exerciseId;
    m.set(id, Math.max(m.get(id) ?? 0, e1));
  }
  let records = 0;
  for (const [id, best] of during) {
    const was = before.get(id);
    if (was && best > was * 1.005) records += 1;
  }
  const days = (program?.meta as { daysPerWeek?: unknown } | null)?.daysPerWeek;
  return { workoutsDone: done, workoutsPlanned: typeof days === 'number' && days > 0 ? days : null, records };
}

const fmtWeek = (weekStart: string) => {
  const d = new Date(`${weekStart}T00:00:00Z`);
  const e = new Date(d.getTime() + 6 * DAY);
  const m = ['янв', 'фев', 'мар', 'апр', 'мая', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
  return `${d.getUTCDate()} ${m[d.getUTCMonth()]} — ${e.getUTCDate()} ${m[e.getUTCMonth()]}`;
};

export function registerWeeklyReports(app: FastifyInstance) {
  // отчёты клиента: тренеру и самому клиенту (свои), новые — сверху
  app.get('/clients/:id/weekly-reports', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    const { id } = req.params as { id: string };
    const client = await ownClient(c, id);
    if (!client) return fail('CLIENT_NOT_FOUND', 'not found');
    const rows = await prisma.weeklyReport.findMany({ where: { tenantId: c.tenantId, clientId: id }, orderBy: { weekStart: 'desc' }, take: 12 });
    return ok(rows.map((r) => dto(r)));
  });

  // клиент присылает отчёт (повторно за ту же неделю — правит)
  app.post('/clients/:id/weekly-reports', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    if (c.role !== 'client') return fail('FORBIDDEN', 'отчёт присылает клиент');
    const { id } = req.params as { id: string };
    const body = parse(WeeklyReportSubmitSchema, req.body);
    if (!body) return BAD();
    const client = await ownClient(c, id);
    if (!client || client.userId !== c.userId) return fail('CLIENT_NOT_FOUND', 'not found');
    const tenant = await prisma.tenant.findUnique({ where: { id: c.tenantId }, select: { type: true } });
    if (tenant?.type === SELF_TENANT) return fail('FORBIDDEN', 'отчёт — для тренера, а его нет');
    // неделя — не в будущем и не старше двух
    const start = Date.parse(`${body.weekStart}T00:00:00Z`);
    if (!Number.isFinite(start) || start > Date.now() + DAY || start < Date.now() - 15 * DAY) return BAD();
    const answers = {
      ...body.answers,
      wins: body.answers.wins?.trim() || null,
      struggles: body.answers.struggles?.trim() || null,
      question: body.answers.question?.trim() || null,
    };
    const existed = await prisma.weeklyReport.findUnique({ where: { clientId_weekStart: { clientId: id, weekStart: body.weekStart } }, select: { id: true } });
    const r = await prisma.weeklyReport.upsert({
      where: { clientId_weekStart: { clientId: id, weekStart: body.weekStart } },
      update: { answers },
      create: { tenantId: c.tenantId, clientId: id, weekStart: body.weekStart, answers },
    });
    // тренеру — сразу в Telegram (первый раз; правки не шлём повторно)
    if (!existed) {
      const coach = await prisma.coachProfile.findUnique({ where: { id: client.coachId }, select: { userId: true } });
      const coachUser = coach ? await prisma.user.findUnique({ where: { id: coach.userId }, select: { telegramUserId: true } }) : null;
      if (coachUser?.telegramUserId) {
        const flags = reportFlags(answers as WeeklyReportAnswers);
        const text = [
          `📝 ${client.fullName} — отчёт за неделю ${fmtWeek(body.weekStart)}`,
          flags.length ? `Обратите внимание: ${flags.join(', ')}` : null,
          answers.question ? `Вопрос: ${answers.question}` : null,
        ].filter(Boolean).join('\n');
        await tgCall('sendMessage', { chat_id: coachUser.telegramUserId, text, reply_markup: openAppKeyboard('Открыть и ответить', '/today') }).catch(() => undefined);
      }
    }
    return ok(dto(r));
  });

  // тренеру: отчёты без ответа за последние 8 дней — карточка на «Сегодня»
  app.get('/coach/weekly-reports', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    if (!isCoach(c)) return fail('FORBIDDEN', 'только для тренера');
    const rows = await prisma.weeklyReport.findMany({
      where: { tenantId: c.tenantId, coachReply: null, createdAt: { gte: new Date(Date.now() - 8 * DAY) }, client: { status: 'active' } },
      include: { client: { select: { fullName: true } } },
      orderBy: { createdAt: 'desc' },
      take: 30,
    });
    return ok(rows.map((r) => dto(r, r.client.fullName)));
  });

  // неделя в делах — тренеру на экране отчёта
  app.get('/clients/:id/weekly-reports/:rid/stats', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    if (!isCoach(c)) return fail('FORBIDDEN', 'только для тренера');
    const { id, rid } = req.params as { id: string; rid: string };
    if (!(await ownClient(c, id))) return fail('CLIENT_NOT_FOUND', 'not found');
    const r = await prisma.weeklyReport.findFirst({ where: { id: rid, clientId: id, tenantId: c.tenantId } });
    if (!r) return fail('NOT_FOUND', 'нет такого отчёта');
    return ok(await weekStats(c.tenantId, id, r.weekStart));
  });

  // черновик ответа: ИИ по данным недели, без него (лимит, ключ, сбой) — по правилам
  app.post('/clients/:id/weekly-reports/:rid/draft', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    if (!isCoach(c)) return fail('FORBIDDEN', 'только для тренера');
    const { id, rid } = req.params as { id: string; rid: string };
    const client = await ownClient(c, id);
    if (!client) return fail('CLIENT_NOT_FOUND', 'not found');
    const r = await prisma.weeklyReport.findFirst({ where: { id: rid, clientId: id, tenantId: c.tenantId } });
    if (!r) return fail('NOT_FOUND', 'нет такого отчёта');
    const prevRow = await prisma.weeklyReport.findFirst({ where: { clientId: id, tenantId: c.tenantId, weekStart: { lt: r.weekStart } }, orderBy: { weekStart: 'desc' } });
    const answers = WeeklyReportAnswersSchema.parse(r.answers) as WeeklyReportAnswers;
    const prev = prevRow ? (WeeklyReportAnswersSchema.parse(prevRow.answers) as WeeklyReportAnswers) : null;
    const week = await weekStats(c.tenantId, id, r.weekStart);
    const changes = reportChanges(answers, prev).map((x) => `${x.label}: ${x.from} → ${x.to}`);
    const usage = await checkAndCountUsage(c.tenantId, 'ai_text_parse_count', 'ai_text_parse_monthly_limit');
    const meta: AiCallMeta = { noAi: !usage.allowed };
    // модели — только имя, фамилия ей не нужна (как в разборе недели и подстройке программы)
    const ai = await weeklyReplyAI({ name: client.fullName.split(' ')[0] ?? client.fullName, goal: client.primaryGoal, answers, prev, changes, week }, meta);
    if (usage.allowed) {
      await prisma.aiRequest.create({
        data: { tenantId: c.tenantId, clientId: id, type: 'weekly_reply', status: 'ok', model: meta.model ?? `rules(${meta.fallback ?? 'no_key'})`, tokenUsage: meta.usage ?? undefined },
      }).catch(() => undefined);
    }
    const draft = ai ?? reportRulesDraft({ name: client.fullName, answers, prev, week });
    return ok({ draft, via: ai ? 'ai' as const : 'rules' as const, week });
  });

  // ответ тренера: в отчёт, клиенту в «От тренера» и в Telegram
  app.post('/clients/:id/weekly-reports/:rid/reply', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    if (!isCoach(c)) return fail('FORBIDDEN', 'только для тренера');
    const { id, rid } = req.params as { id: string; rid: string };
    const body = parse(z.object({ text: z.string().trim().min(1).max(2000) }), req.body);
    if (!body) return BAD();
    const client = await ownClient(c, id);
    if (!client) return fail('CLIENT_NOT_FOUND', 'not found');
    const r = await prisma.weeklyReport.findFirst({ where: { id: rid, clientId: id, tenantId: c.tenantId } });
    if (!r) return fail('NOT_FOUND', 'нет такого отчёта');
    const [updated, , me] = await Promise.all([
      prisma.weeklyReport.update({ where: { id: r.id }, data: { coachReply: body.text, repliedAt: new Date() } }),
      prisma.clientNote.create({ data: { tenantId: c.tenantId, clientId: id, text: `Ответ на отчёт за неделю: ${body.text}`, toClient: true } }),
      prisma.user.findUnique({ where: { id: c.userId }, select: { displayName: true } }),
    ]);
    let delivered = false;
    const tgId = client.user?.telegramUserId;
    if (tgId) {
      const res = (await tgCall('sendMessage', {
        chat_id: tgId,
        text: `💬 ${me?.displayName ?? 'Тренер'} — ответ на ваш отчёт за неделю:\n\n${body.text}`,
        reply_markup: openAppKeyboard('Открыть приложение', '/me'),
      }).catch(() => null)) as { ok?: boolean; skipped?: boolean } | null;
      delivered = res?.ok === true && !res.skipped;
    }
    return ok({ report: dto(updated), delivered });
  });
}
