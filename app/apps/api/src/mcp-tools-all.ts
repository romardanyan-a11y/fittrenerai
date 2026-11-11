import crypto from 'node:crypto';
import { z } from 'zod';
import { prisma } from '@fit/db';
import { INGREDIENTS } from '@fit/domain';
import { ToolError, tool, compact, qs, localStamp, ensureAccess, kg, clientId, DATE, LOCAL_DT, toInstant, type Tool } from './mcp-kit.js';
import { keepDraft } from './mcp-tools-more.js';

/**
 * Третья пачка инструментов Setly в Claude (владелец 11.11.2026: «прям чтоб полностью что угодно
 * можно было делать»). Тренировка целиком (назначить, начать, завершить, внести прошлую), пропуски,
 * замены упражнений, статистика, обзор тренера, залы, привычки, рецепты, шаблоны, самозапись,
 * настройки тренера, счета, перенос программы, удаление клиента.
 *
 * По-прежнему не даём: удаление аккаунта Setly и оплату тарифа Setly — это делается в приложении.
 * Удаление клиента — только с его полным именем в confirmName: ошибиться id ИИ может, именем — вряд ли.
 */

const id = (s: string) => encodeURIComponent(s);
const workoutId = z.string().min(1).max(64).describe('id тренировки (workouts_history, coach_today, workout_get)');
const MEAL = z.enum(['breakfast', 'lunch', 'snack', 'dinner']);
const HHMM = z.string().regex(/^\d{2}:\d{2}$/);
const ING = Object.keys(INGREDIENTS) as [string, ...string[]];

/** Тренировка тренера: тенант тот же и клиент доступен — иначе ручка ответила бы своим отказом, но мы скажем яснее. */
async function ownWorkout(cx: { c: { tenantId: string } & Parameters<typeof ensureAccess>[0] }, wid: string) {
  const w = await prisma.workout.findFirst({ where: { id: wid, tenantId: cx.c.tenantId }, select: { clientId: true, status: true } });
  if (!w) throw new ToolError('Нет такой тренировки');
  await ensureAccess(cx.c, w.clientId);
  return w;
}

const SetIn = z.object({
  weightKg: z.number().min(0).max(1000).nullable().optional(),
  reps: z.number().int().min(0).max(300).nullable().optional(),
  seconds: z.number().int().min(0).max(3600).nullable().optional(),
});

export const ALL_TOOLS: Tool[] = [
  /* ------------------------------- тренировка целиком ------------------------------- */
  tool({
    name: 'workout_parse_text',
    title: 'Разобрать тренировку из текста',
    description: 'Разобрать запись тренировки обычным текстом («жим 60×8×3, присед 80 на 5 по 5») в упражнения каталога и подходы. Ничего не сохраняет; тратит лимит разбора ИИ. Нераспознанные упражнения найди через exercises_search, потом workout_log_past.',
    readOnly: true,
    input: z.object({ clientId, text: z.string().min(1).max(4000) }),
    run: async (a, { api, c }) => {
      await ensureAccess(c, a.clientId);
      return compact(await api('POST', '/ai/parse-workout-text', { clientId: a.clientId, text: a.text }));
    },
  }),
  tool({
    name: 'workout_log_past',
    title: 'Внести прошлую тренировку',
    description: 'Внести сделанные тренировки задним числом (любая дата): упражнения с подходами. Без списания занятия и без сообщений клиенту. Одинаковые дата+название второй раз не создаются. programWeek/programDay — если это был день программы.',
    input: z.object({
      clientId,
      workouts: z.array(z.object({
        date: DATE,
        title: z.string().min(1).max(80),
        programWeek: z.number().int().min(1).max(52).optional(),
        programDay: z.number().int().min(1).max(14).optional(),
        exercises: z.array(z.object({ exerciseId: z.string().min(1).max(64), sets: z.array(SetIn).min(1).max(30) })).min(1).max(30),
      })).min(1).max(100),
    }),
    run: async (a, { api, c }) => {
      await ensureAccess(c, a.clientId);
      // у ручки все поля подхода и дня программы — обязательные null, а не пропуск
      const workouts = a.workouts.map((w) => ({
        date: w.date, title: w.title, programWeek: w.programWeek ?? null, programDay: w.programDay ?? null,
        exercises: w.exercises.map((e) => ({ exerciseId: e.exerciseId, sets: e.sets.map((x) => ({ weightKg: x.weightKg ?? null, reps: x.reps ?? null, seconds: x.seconds ?? null })) })),
      }));
      return compact(await api('POST', `/clients/${id(a.clientId)}/import/history`, { workouts }));
    },
  }),
  tool({
    name: 'workout_assign',
    title: 'Назначить тренировку',
    description: 'Создать клиенту тренировку: из шаблона тренировки (templateId из workout_templates), из дня программы (programWeek + programDay) или повтором прошлой (repeatWorkoutId). at — назначить на время (появится в расписании); без at — начать сейчас (тренер ведёт её в приложении). Упражнения потом — workout_manage add_exercise.',
    input: z.object({
      clientId,
      templateId: z.string().max(64).optional(),
      programWeek: z.number().int().min(1).max(16).optional(),
      programDay: z.number().int().min(1).max(7).optional(),
      repeatWorkoutId: z.string().max(64).optional(),
      at: LOCAL_DT.optional(),
      mode: z.enum(['inperson', 'online']).optional().describe('очно с тренером или клиент сам'),
    }),
    run: async (a, { api, c, tz }) => {
      await ensureAccess(c, a.clientId);
      if ((a.programWeek == null) !== (a.programDay == null)) throw new ToolError('День программы — это programWeek и programDay вместе');
      if (a.templateId && !(await prisma.workoutTemplate.findFirst({ where: { id: a.templateId, tenantId: c.tenantId }, select: { id: true } }))) {
        throw new ToolError('Нет такого шаблона — посмотри workout_templates');
      }
      // ручка молча создаёт пустую тренировку на неверном теле — поэтому проверяем всё сами выше
      const body = {
        ...(a.templateId ? { templateId: a.templateId } : {}),
        ...(a.programWeek ? { programWeek: a.programWeek, programDay: a.programDay } : {}),
        ...(a.repeatWorkoutId ? { repeatWorkoutId: a.repeatWorkoutId } : {}),
        ...(a.mode ? { mode: a.mode } : {}),
        ...(a.at ? { assign: true, scheduledAt: toInstant(a.at, tz).toISOString() } : {}),
      };
      const w = await api<{ id: string; title: string; status: string; exercises: Array<{ name: string; sets: unknown[] }> }>('POST', `/clients/${id(a.clientId)}/workouts`, body);
      return compact({ workoutId: w.id, title: w.title, status: w.status, exercises: w.exercises?.map((e) => `${e.name} — ${e.sets.length} подх.`) });
    },
  }),
  tool({
    name: 'workout_manage',
    title: 'Тренировка: действия',
    description: [
      'Действия с одной тренировкой:',
      'start — начать назначенную;',
      'complete — завершить (спишет занятие из пакета, клиенту уйдёт отчёт; carryOver: несделанное — в новую тренировку «Добить»);',
      'cancel — отменить незавершённую;',
      'add_exercise — добавить упражнение (3 × 10, вес поправь workout_fix_set);',
      'note — комментарий к тренировке (и к упражнениям по id упражнения тренировки из workout_get);',
      'lighter / normal — облегчить веса по самочувствию или вернуть план;',
      'set_gym — зал тренировки;',
      'delete — удалить ЗАВЕРШЁННУЮ (занятие вернётся в пакет). complete и delete — переспроси тренера.',
    ].join(' '),
    destructive: true,
    input: z.object({
      workoutId,
      action: z.enum(['start', 'complete', 'cancel', 'add_exercise', 'note', 'lighter', 'normal', 'set_gym', 'delete']),
      exerciseId: z.string().max(64).optional(),
      note: z.string().max(1000).optional(),
      exerciseNotes: z.array(z.object({ id: z.string().max(64), note: z.string().max(500) })).max(40).optional(),
      gymId: z.string().max(64).optional(),
      carryOver: z.boolean().optional(),
    }),
    run: async (a, cx) => {
      await ownWorkout(cx, a.workoutId);
      const w = `/workouts/${id(a.workoutId)}`;
      const { api, tz } = cx;
      switch (a.action) {
        case 'start': return compact({ started: true, ...(await api<Record<string, unknown>>('POST', `${w}/start`)), exercises: undefined });
        case 'complete': {
          const r = await api<{ report?: { doneSets: number; totalSets: number; tonnageKg: number; prs?: unknown[]; sentToTelegram: boolean } | null; carryOverId?: string | null }>('POST', `${w}/complete`, { endedAt: new Date().toISOString(), ...(a.carryOver ? { carryOver: true } : {}) });
          return compact({ completed: true, sets: r.report ? `${r.report.doneSets} из ${r.report.totalSets}` : null, tonnageKg: r.report?.tonnageKg, records: r.report?.prs, reportSent: r.report?.sentToTelegram, carryOverId: r.carryOverId });
        }
        case 'cancel': return compact(await api('POST', `${w}/cancel`));
        case 'add_exercise': {
          if (!a.exerciseId) throw new ToolError('Нужен exerciseId (exercises_search)');
          const r = await api<{ exercises: Array<{ name: string; exerciseId: string; sets: unknown[] }> }>('POST', `${w}/exercises`, { exerciseId: a.exerciseId });
          return { ok: true, exercises: r.exercises.map((e) => e.name) };
        }
        case 'note': {
          if (a.note === undefined && !a.exerciseNotes) throw new ToolError('Нужен note или exerciseNotes');
          await api('PATCH', `${w}/notes`, { ...(a.note !== undefined ? { note: a.note || null } : {}), ...(a.exerciseNotes ? { exercises: a.exerciseNotes.map((x) => ({ id: x.id, note: x.note || null })) } : {}) });
          return { ok: true };
        }
        case 'lighter':
        case 'normal': {
          const r = await api<{ loadAdjust?: unknown }>('POST', `${w}/load-adjust`, { apply: a.action === 'lighter' });
          return compact({ ok: true, loadAdjust: r.loadAdjust });
        }
        case 'set_gym': {
          if (!a.gymId) throw new ToolError('Нужен gymId (gyms)');
          const r = await api<{ gymName: string }>('PATCH', `${w}/gym`, { gymId: a.gymId });
          return { ok: true, gym: r.gymName };
        }
        case 'delete': {
          const r = await api<{ packageReturned: boolean }>('DELETE', w);
          return { deleted: true, packageReturned: r.packageReturned, at: localStamp(new Date(), tz) };
        }
      }
    },
  }),
  tool({
    name: 'missed_session',
    title: 'Пропущенная тренировка',
    description: 'Что делать с пропущенной тренировкой программы (из program_get → missed): done — отметить сделанной по плану (спишет занятие, отчёт клиенту), skip — пропустить, move — перенести на дату (следующие сдвинутся на столько же дней).',
    input: z.object({ workoutId, action: z.enum(['done', 'skip', 'move']), date: DATE.optional() }),
    run: async (a, cx) => {
      await ownWorkout(cx, a.workoutId);
      if (a.action === 'move' && !a.date) throw new ToolError('Для переноса нужна date');
      return compact(await cx.api('POST', `/schedule/${id(a.workoutId)}/missed`, a.action === 'move' ? { action: 'move', date: a.date } : { action: a.action }));
    },
  }),
  tool({
    name: 'workout_templates',
    title: 'Шаблоны тренировок',
    description: 'Шаблоны отдельных тренировок тренера (не программ): list, create, update, delete. Упражнения — exerciseId из exercises_search. Назначить по шаблону — workout_assign с templateId.',
    input: z.object({
      action: z.enum(['list', 'create', 'update', 'delete']),
      templateId: z.string().max(64).optional(),
      title: z.string().min(1).max(120).optional(),
      exercises: z.array(z.object({ exerciseId: z.string().max(64), name: z.string().max(120), sets: z.number().int().min(1).max(12), reps: z.number().int().min(1).max(100), weightKg: z.number().min(0).max(500).nullable() })).min(1).max(30).optional(),
    }),
    run: async (a, { api }) => {
      if (a.action === 'list') return compact(await api('GET', '/templates'));
      if (a.action === 'delete') {
        if (!a.templateId) throw new ToolError('Нужен templateId');
        return compact(await api('DELETE', `/templates/${id(a.templateId)}`));
      }
      if (!a.title || !a.exercises) throw new ToolError('Нужны title и exercises');
      if (a.action === 'create') return compact(await api('POST', '/templates', { title: a.title, exercises: a.exercises }));
      if (!a.templateId) throw new ToolError('Нужен templateId');
      return compact(await api('PUT', `/templates/${id(a.templateId)}`, { title: a.title, exercises: a.exercises }));
    },
  }),
  tool({
    name: 'exercise_alternatives',
    title: 'Чем заменить упражнение',
    description: 'Замены упражнения для клиента: похожие по движению и мышцам, с подобранным весом и тем, что он делал в прошлый раз.',
    readOnly: true,
    input: z.object({ clientId, exerciseId: z.string().min(1).max(64), reps: z.number().int().min(1).max(300).optional(), weightKg: z.number().min(0).max(1000).optional() }),
    run: async (a, { api, c }) => {
      await ensureAccess(c, a.clientId);
      const r = await api<{ list: Array<Record<string, unknown>> }>('GET', `/clients/${id(a.clientId)}/workout-alternatives${qs({ exerciseId: a.exerciseId, reps: a.reps, weightKg: a.weightKg })}`);
      return r.list.slice(0, 12).map((x) => compact({ exerciseId: x.exerciseId, name: x.name, equipment: x.equipment, weightKg: x.weightKg, last: x.last, sameLift: x.sameLift || undefined }));
    },
  }),
  tool({
    name: 'program_swap',
    title: 'Заменить упражнение в программе',
    description: 'Заменить упражнение в программе во всех неделях (scope "day" — только в этом дне, "all" — во всех днях, где оно есть), вес пересчитывается под новое упражнение. Для точечной правки отдельных недель — program_edit.',
    input: z.object({ clientId, fromExerciseId: z.string().max(64), toExerciseId: z.string().max(64), day: z.number().int().min(1).max(7), scope: z.enum(['day', 'all']) }),
    run: async (a, { api, c }) => {
      await ensureAccess(c, a.clientId);
      const r = await api<{ replaced?: number }>('POST', `/clients/${id(a.clientId)}/program/swap`, { fromExerciseId: a.fromExerciseId, toExerciseId: a.toExerciseId, day: a.day, scope: a.scope });
      return { ok: true, replaced: r.replaced };
    },
  }),
  tool({
    name: 'program_manage',
    title: 'Программа: отправить или убрать',
    description: 'send — отправить клиенту в Telegram сводку программы; remove — удалить программу клиента вместе с будущими записями программы (переспроси тренера).',
    destructive: true,
    input: z.object({ clientId, action: z.enum(['send', 'remove']) }),
    run: async (a, { api, c }) => {
      await ensureAccess(c, a.clientId);
      const p = `/clients/${id(a.clientId)}/program`;
      return compact(a.action === 'send' ? await api('POST', `${p}/send`) : await api('DELETE', p));
    },
  }),
  tool({
    name: 'program_import',
    title: 'Перенести программу',
    description: 'Перенести готовую программу (из таблицы, текста, фото — разбери сам) в Setly: дни с упражнениями каталога, подходами, повторами, весом. mode "as_is" — как есть на все недели, "progressive" — с прибавкой по неделям. Даёт черновик с draftId — сохранить через program_save_draft (заменит текущую программу).',
    input: z.object({
      clientId,
      title: z.string().max(60).optional(),
      weeks: z.number().int().min(1).max(16),
      mode: z.enum(['as_is', 'progressive']),
      days: z.array(z.object({
        title: z.string().min(1).max(80),
        week: z.number().int().min(1).max(52).optional().describe('если дни разные по неделям'),
        exercises: z.array(z.object({
          exerciseId: z.string().min(1).max(64),
          sets: z.number().int().min(1).max(12),
          repsMin: z.number().int().min(1).max(100).optional(),
          repsMax: z.number().int().min(1).max(100).optional(),
          weightKg: z.number().min(0).max(1000).optional(),
          seconds: z.number().int().min(1).max(3600).optional(),
          restSeconds: z.number().int().min(15).max(900).optional(),
          note: z.string().max(300).optional(),
        })).min(1).max(30),
      })).min(1).max(60),
    }),
    run: async (a, cx) => {
      await ensureAccess(cx.c, a.clientId);
      const body = {
        title: a.title ?? null, weeks: a.weeks, mode: a.mode,
        days: a.days.map((d) => ({
          title: d.title, week: d.week ?? null,
          exercises: d.exercises.map((e) => ({
            exerciseId: e.exerciseId, sets: e.sets, repsMin: e.repsMin ?? null, repsMax: e.repsMax ?? e.repsMin ?? null,
            weightKg: e.weightKg ?? null, seconds: e.seconds ?? null, restSeconds: e.restSeconds ?? null, note: e.note ?? null,
          })),
        })),
      };
      const draft = await cx.api<{ title: string; weeks: Array<{ days: Array<{ title: string; exercises: Array<{ name: string; sets: number; reps: number; weightKg: number | null }> }> }> }>('POST', `/clients/${id(a.clientId)}/import/program`, body);
      return compact({
        draftId: keepDraft(cx, a.clientId, draft), title: draft.title, weeks: draft.weeks.length,
        firstWeek: draft.weeks[0]?.days.map((d) => ({ title: d.title, exercises: d.exercises.map((e) => `${e.name} — ${e.sets} × ${e.reps}${e.weightKg != null ? ` · ${kg(e.weightKg)} кг` : ''}`) })),
        hint: 'Сохранить — program_save_draft.',
      });
    },
  }),
  tool({
    name: 'strength_set',
    title: 'Силовые',
    description: 'Записать клиенту максимум на раз в базовых упражнениях (по ним считаются веса программ). null — забыть значение.',
    input: z.object({
      clientId,
      bench: z.number().min(10).max(500).nullable().optional(),
      squat: z.number().min(10).max(500).nullable().optional(),
      deadlift: z.number().min(10).max(500).nullable().optional(),
      ohp: z.number().min(10).max(500).nullable().optional(),
      row: z.number().min(10).max(500).nullable().optional(),
    }),
    run: async (a, { api, c }) => {
      await ensureAccess(c, a.clientId);
      const { clientId: cid, ...lifts } = a;
      return compact(await api('PUT', `/clients/${id(cid)}/strength`, lifts));
    },
  }),

  /* -------------------------------------- статистика -------------------------------------- */
  tool({
    name: 'client_stats',
    title: 'Статистика клиента',
    description: [
      'Подробная статистика клиента, kind:',
      'achievements — награды; gamification — уровень, серии; insights — сводка-подсказки; momentum — неделя, серия, давно ли был;',
      'muscle_week — нагрузка по мышцам за 7 дней; load_weeks — подходы и тоннаж за 10 недель; readiness_history — готовность за 90 дней;',
      'sleep — как сон влияет на тренировки; strength_index — индекс силы; progress — графики по метрикам;',
      'exercise_history — одно упражнение (exerciseId); exercise_notes — заметки к упражнениям (exerciseIds);',
      'assigned — назначенные тренировки вне программы; checkin_today — самочувствие сегодня.',
    ].join(' '),
    readOnly: true,
    input: z.object({
      clientId,
      kind: z.enum(['achievements', 'gamification', 'insights', 'momentum', 'muscle_week', 'load_weeks', 'readiness_history', 'sleep', 'strength_index', 'progress', 'exercise_history', 'exercise_notes', 'assigned', 'checkin_today']),
      exerciseId: z.string().max(64).optional(),
      exerciseIds: z.array(z.string().max(64)).max(60).optional(),
    }),
    run: async (a, { api, c, tz }) => {
      await ensureAccess(c, a.clientId);
      const b = `/clients/${id(a.clientId)}`;
      const path: Record<typeof a.kind, string> = {
        achievements: `${b}/achievements`, gamification: `${b}/gamification`, insights: `${b}/insights${qs({ tz })}`, momentum: `${b}/momentum`,
        muscle_week: `${b}/muscle-week`, load_weeks: `${b}/load-weeks`, readiness_history: `${b}/readiness-history`, sleep: `${b}/sleep-insight`,
        strength_index: `${b}/strength-index`, progress: `${b}/progress`, assigned: `${b}/assigned`, checkin_today: `${b}/checkin/today`,
        exercise_history: `/exercises/${id(a.exerciseId ?? '')}/history${qs({ clientId: a.clientId })}`,
        exercise_notes: `${b}/exercise-notes${qs({ ids: a.exerciseIds?.join(',') })}`,
      };
      if (a.kind === 'exercise_history' && !a.exerciseId) throw new ToolError('Нужен exerciseId');
      if (a.kind === 'exercise_notes' && !a.exerciseIds?.length) throw new ToolError('Нужны exerciseIds');
      const r = await api('GET', path[a.kind]);
      // в «Наградах» лиги с чужими людьми нет (BRAND.md) — убираем, даже если ручка их отдаёт
      if (a.kind === 'gamification' && r && typeof r === 'object') delete (r as Record<string, unknown>).league;
      return compact(r);
    },
  }),
  tool({
    name: 'coach_overview',
    title: 'Обзор тренера',
    description: 'Обзоры по всем клиентам, kind: feed — кто что сделал за 7 дней (с реакциями и комментариями); checkins_today — самочувствие всех сегодня; chat_unread — непрочитанные сообщения; nutrition — кто как ведёт питание; weekly — неделя в цифрах и наблюдения; first_steps — первые шаги тренера в Setly.',
    readOnly: true,
    input: z.object({ kind: z.enum(['feed', 'checkins_today', 'chat_unread', 'nutrition', 'weekly', 'first_steps']) }),
    run: async (a, { api, tz }) => {
      const path = { feed: '/coach/feed', checkins_today: '/checkins/today', chat_unread: '/chat/unread', nutrition: '/analytics/nutrition', weekly: '/analytics/weekly', first_steps: '/coach/first-steps' }[a.kind];
      const r = await api<unknown>('GET', path);
      if (a.kind === 'feed' && Array.isArray(r)) return r.map((x: Record<string, unknown>) => compact({ ...x, completedAt: localStamp(x.completedAt as string, tz) }));
      return compact(r);
    },
  }),
  tool({
    name: 'ai_analysis',
    title: 'Разбор ИИ Setly',
    description: 'Разбор от ИИ Setly (тратит лимит ИИ): workout — разбор тренировки (workoutId): прогресс по упражнениям, что заметно, что на следующий раз; report_draft — черновик ответа на недельный отчёт (clientId + reportId), ничего не отправляет.',
    readOnly: true,
    input: z.object({ kind: z.enum(['workout', 'report_draft']), workoutId: z.string().max(64).optional(), clientId: z.string().max(64).optional(), reportId: z.string().max(64).optional() }),
    run: async (a, cx) => {
      if (a.kind === 'report_draft') {
        if (!a.clientId || !a.reportId) throw new ToolError('Нужны clientId и reportId');
        await ensureAccess(cx.c, a.clientId);
        return compact(await cx.api('POST', `/clients/${id(a.clientId)}/weekly-reports/${id(a.reportId)}/draft`));
      }
      if (!a.workoutId) throw new ToolError('Нужен workoutId');
      const w0 = await ownWorkout(cx, a.workoutId);
      type W = { title: string; exercises: Array<{ exerciseId: string; name: string; sets: Array<{ weight: number | null; reps: number | null; rpe: number | null; done: boolean; note: string | null; setType: string | null }> }> };
      const w = await cx.api<W>('GET', `/workouts/${id(a.workoutId)}`);
      const body = {
        title: w.title,
        exercises: w.exercises.slice(0, 30).map((e) => ({
          exerciseId: e.exerciseId, name: e.name.slice(0, 120),
          sets: e.sets.filter((s) => s.setType !== 'warmup').slice(0, 20).map((s) => ({
            weight: Math.min(1000, Number(s.weight ?? 0)), reps: Math.min(200, s.reps ?? 0), rpe: s.rpe ?? null, done: s.done, ...(s.note ? { note: s.note.slice(0, 280) } : {}),
          })),
        })),
      };
      return compact(await cx.api('POST', `/clients/${id(w0.clientId)}/workout-analysis`, body));
    },
  }),

  /* ------------------------------- питание, привычки, записи ------------------------------- */
  tool({
    name: 'nutrition_manage',
    title: 'Питание: ещё',
    description: 'comment — комментарий тренера к приёму пищи за день (клиент получит в Telegram; пустой текст — убрать); delete_entry — удалить запись из дневника (entryId из nutrition_get); frequent — что клиент ест чаще всего и вчерашние приёмы; ai_plan — составить план питания ИИ Setly (заменит текущий, тратит лимит ИИ).',
    input: z.object({ clientId, action: z.enum(['comment', 'delete_entry', 'frequent', 'ai_plan']), date: DATE.optional(), meal: MEAL.optional(), text: z.string().max(600).optional(), entryId: z.string().max(64).optional() }),
    run: async (a, { api, c, tz }) => {
      await ensureAccess(c, a.clientId);
      const b = `/clients/${id(a.clientId)}/nutrition`;
      switch (a.action) {
        case 'comment':
          if (!a.date || !a.meal || a.text === undefined) throw new ToolError('Нужны date, meal и text');
          return compact(await api('PUT', `${b}/comment`, { date: a.date, meal: a.meal, text: a.text }));
        case 'delete_entry': {
          const e = a.entryId ? await prisma.nutritionEntry.findFirst({ where: { id: a.entryId, tenantId: c.tenantId, clientId: a.clientId }, select: { id: true } }) : null;
          if (!e) throw new ToolError('Нет такой записи у этого клиента');
          return compact(await api('DELETE', `/nutrition-entries/${id(e.id)}`));
        }
        case 'frequent': return compact(await api('GET', `${b}/quick${qs({ tz })}`));
        case 'ai_plan': return compact(await api('POST', `${b}/plan`));
      }
    },
  }),
  tool({
    name: 'habits_config',
    title: 'Настроить привычки',
    description: 'Какие привычки у клиента: включить (on) или выключить (off) встроенные — sleep, protein, water, steps, noalc, creatine, caffeine; добавить свою (addCustom: название и эмодзи) или убрать свою (removeCustom: id). Остальное остаётся как было.',
    input: z.object({
      clientId,
      on: z.array(z.string().max(40)).max(20).optional(),
      off: z.array(z.string().max(40)).max(20).optional(),
      addCustom: z.array(z.object({ title: z.string().min(1).max(40), emoji: z.string().min(1).max(8) })).max(8).optional(),
      removeCustom: z.array(z.string().max(40)).max(8).optional(),
    }),
    run: async (a, { api, c }) => {
      await ensureAccess(c, a.clientId);
      const cur = (await api<{ config: { on: string[]; off: string[]; custom: Array<{ id: string; title: string; emoji: string }> } }>('GET', `/clients/${id(a.clientId)}/habits`)).config;
      const on = new Set(cur.on ?? []); const off = new Set(cur.off ?? []);
      for (const h of a.on ?? []) { on.add(h); off.delete(h); }
      for (const h of a.off ?? []) { off.add(h); on.delete(h); }
      const drop = new Set(a.removeCustom ?? []);
      const custom = (cur.custom ?? []).filter((x) => !drop.has(x.id));
      for (const x of a.addCustom ?? []) custom.push({ id: `custom_${crypto.randomBytes(5).toString('hex')}`, title: x.title, emoji: x.emoji });
      return compact(await api('PUT', `/clients/${id(a.clientId)}/habits/config`, { on: [...on], off: [...off], custom: custom.slice(0, 8) }));
    },
  }),
  tool({
    name: 'record_edit',
    title: 'Исправить или удалить запись',
    description: 'Исправить или удалить запись: note — заметку тренера (edit с text или delete), measurement — замер (delete), exercise_note — заметку к упражнению в тренировке (delete; id упражнения тренировки). id — из client_notes, body_get, client_stats exercise_notes.',
    destructive: true,
    input: z.object({ kind: z.enum(['note', 'measurement', 'exercise_note']), recordId: z.string().min(1).max(64), action: z.enum(['edit', 'delete']), text: z.string().min(1).max(2000).optional() }),
    run: async (a, { api, c }) => {
      // каждую запись сверяем с клиентом: ручки заметок смотрят только тенант
      const owner = a.kind === 'note'
        ? await prisma.clientNote.findFirst({ where: { id: a.recordId, tenantId: c.tenantId }, select: { clientId: true } })
        : a.kind === 'measurement'
          ? await prisma.bodyMeasurement.findFirst({ where: { id: a.recordId, tenantId: c.tenantId }, select: { clientId: true } })
          : await prisma.workoutExercise.findFirst({ where: { id: a.recordId, tenantId: c.tenantId }, select: { workout: { select: { clientId: true } } } }).then((x) => (x ? { clientId: x.workout.clientId } : null));
      if (!owner) throw new ToolError('Нет такой записи');
      await ensureAccess(c, owner.clientId);
      if (a.action === 'edit') {
        if (a.kind !== 'note' || !a.text) throw new ToolError('Исправить можно только заметку, нужен text');
        return compact(await api('PATCH', `/notes/${id(a.recordId)}`, { text: a.text }));
      }
      const path = { note: `/notes/${id(a.recordId)}`, measurement: `/measurements/${id(a.recordId)}`, exercise_note: `/exercise-notes/${id(a.recordId)}` }[a.kind];
      return compact(await api('DELETE', path));
    },
  }),
  tool({
    name: 'gyms',
    title: 'Залы',
    description: 'Залы клиента (веса тренажёров у каждого зала свои): list; add — новый зал (первый новый заводит и «Основной зал»); rename; set_main — сделать основным; set_current — где он сейчас; delete — тренировки зала уйдут в основной.',
    input: z.object({ clientId, action: z.enum(['list', 'add', 'rename', 'set_main', 'set_current', 'delete']), gymId: z.string().max(64).optional(), name: z.string().min(1).max(40).optional() }),
    run: async (a, { api, c }) => {
      await ensureAccess(c, a.clientId);
      const b = `/clients/${id(a.clientId)}/gyms`;
      if (a.action === 'list') return compact(await api('GET', b));
      if (a.action === 'add') {
        if (!a.name) throw new ToolError('Нужно name');
        return compact(await api('POST', b, { name: a.name, current: true }));
      }
      if (!a.gymId) throw new ToolError('Нужен gymId (gyms list)');
      if (a.action === 'rename') return compact(await api('PATCH', `${b}/${id(a.gymId)}`, { name: a.name }));
      if (a.action === 'set_main') return compact(await api('PATCH', `${b}/${id(a.gymId)}`, { home: true }));
      if (a.action === 'set_current') return compact(await api('PUT', `${b}/current`, { gymId: a.gymId }));
      return compact(await api('DELETE', `${b}/${id(a.gymId)}`));
    },
  }),
  tool({
    name: 'client_send',
    title: 'Напомнить или выгрузить',
    description: 'nudge — напомнить клиенту о себе в Telegram (свой text или стандартное «давно не виделись в зале»); journal — прислать ТЕБЕ в Telegram журнал тренировок клиента таблицей Excel.',
    input: z.object({ clientId, what: z.enum(['nudge', 'journal']), text: z.string().max(500).optional() }),
    run: async (a, { api, c }) => {
      await ensureAccess(c, a.clientId);
      const b = `/clients/${id(a.clientId)}`;
      return compact(a.what === 'nudge' ? await api('POST', `${b}/nudge`, a.text ? { text: a.text } : {}) : await api('POST', `${b}/journal/send`));
    },
  }),

  /* ------------------------------------ тренер и настройки ------------------------------------ */
  tool({
    name: 'booking_hours',
    title: 'Часы самозаписи',
    description: 'Рабочие часы тренера для самозаписи клиентов: get — посмотреть; set — включить/выключить и задать часы по дням недели (0 — вс … 6 — сб; null — выходной), длину занятия 45/60/90 мин и за сколько часов можно записаться.',
    input: z.object({
      action: z.enum(['get', 'set']),
      enabled: z.boolean().optional(),
      days: z.partialRecord(z.enum(['0', '1', '2', '3', '4', '5', '6']), z.object({ from: HHMM, to: HHMM }).nullable()).optional(),
      slotMinutes: z.union([z.literal(45), z.literal(60), z.literal(90)]).optional(),
      minNoticeHours: z.number().int().min(0).max(72).optional(),
    }),
    run: async (a, { api }) => {
      const cur = await api<{ enabled: boolean; days: Record<string, { from: string; to: string } | null>; slotMinutes: number; minNoticeHours: number }>('GET', '/me/availability');
      if (a.action === 'get') return compact(cur);
      const next = {
        enabled: a.enabled ?? cur.enabled,
        days: { ...(cur.days ?? {}), ...(a.days ?? {}) },
        slotMinutes: a.slotMinutes ?? cur.slotMinutes ?? 60,
        minNoticeHours: a.minNoticeHours ?? cur.minNoticeHours ?? 2,
      };
      return compact(await api('PUT', '/me/availability', next));
    },
  }),
  tool({
    name: 'coach_settings',
    title: 'Настройки тренера',
    description: 'Настройки тренера: реквизиты для счетов (paymentDetails), утренний план в боте, предложения продлить пакет, итоги недели клиентам, напоминания пропавшим. Без полей — посмотреть, вместе с общей ссылкой-приглашением тренера. rotateInvite: true — выпустить новую общую ссылку (старая и код перестанут работать, подключённые клиенты останутся) — переспроси.',
    input: z.object({
      paymentDetails: z.string().max(500).nullable().optional(),
      morningPlan: z.boolean().optional(),
      renewalOffers: z.boolean().optional(),
      weeklyRecaps: z.boolean().optional(),
      comebackNudges: z.boolean().optional(),
      rotateInvite: z.boolean().optional(),
    }),
    run: async (a, { api }) => {
      const { rotateInvite, ...patch } = a;
      const settings = Object.values(patch).some((v) => v !== undefined) ? await api('PATCH', '/me/coach-settings', patch) : await api('GET', '/me/coach-settings');
      const invite = await api(rotateInvite ? 'POST' : 'GET', rotateInvite ? '/telegram/invite/rotate' : '/telegram/invite').catch(() => null);
      return compact({ settings, invite });
    },
  }),
  tool({
    name: 'broadcast_templates',
    title: 'Шаблоны рассылок',
    description: 'Готовые тексты для рассылок: list, create (title, text), delete (templateId). Отправить — broadcast.',
    input: z.object({ action: z.enum(['list', 'create', 'delete']), templateId: z.string().max(64).optional(), title: z.string().min(1).max(80).optional(), text: z.string().min(1).max(2000).optional() }),
    run: async (a, { api }) => {
      if (a.action === 'list') return compact(await api('GET', '/broadcast-templates'));
      if (a.action === 'create') {
        if (!a.title || !a.text) throw new ToolError('Нужны title и text');
        return compact(await api('POST', '/broadcast-templates', { title: a.title, text: a.text }));
      }
      if (!a.templateId) throw new ToolError('Нужен templateId');
      return compact(await api('DELETE', `/broadcast-templates/${id(a.templateId)}`));
    },
  }),
  tool({
    name: 'recipes',
    title: 'Мои рецепты',
    description: `Рецепты тренера (клиенты видят их в «Питании»): list, create, update, delete. Продукты — только из справочника (ingredientId + граммы на все порции), КБЖУ считает Setly. Продукты: ${ING.join(', ')}.`,
    input: z.object({
      action: z.enum(['list', 'create', 'update', 'delete']),
      recipeId: z.string().max(64).optional(),
      title: z.string().min(2).max(80).optional(),
      meals: z.array(MEAL).min(1).max(4).optional(),
      minutes: z.number().int().min(1).max(600).optional(),
      servings: z.number().int().min(1).max(20).optional(),
      items: z.array(z.object({ ingredientId: z.enum(ING), grams: z.number().min(1).max(5000) })).min(1).max(30).optional(),
      steps: z.array(z.string().min(1).max(500)).max(20).optional(),
    }),
    run: async (a, { api }) => {
      if (a.action === 'list') return compact(await api('GET', '/recipes/coach'));
      if (a.action === 'delete') {
        if (!a.recipeId) throw new ToolError('Нужен recipeId');
        return compact(await api('DELETE', `/recipes/coach/${id(a.recipeId)}`));
      }
      if (!a.title || !a.meals || !a.minutes || !a.servings || !a.items) throw new ToolError('Нужны title, meals, minutes, servings, items');
      const body = { title: a.title, meals: a.meals, minutes: a.minutes, servings: a.servings, items: a.items.map((x) => [x.ingredientId, x.grams]), steps: a.steps ?? [] };
      if (a.action === 'create') return compact(await api('POST', '/recipes/coach', body));
      if (!a.recipeId) throw new ToolError('Нужен recipeId');
      return compact(await api('PUT', `/recipes/coach/${id(a.recipeId)}`, body));
    },
  }),
  tool({
    name: 'invoice_manage',
    title: 'Счёт: оплачен или отменить',
    description: 'confirm — клиент оплатил счёт: пакет активируется, клиенту придёт «Оплата подтверждена»; cancel — отменить неоплаченный счёт. invoiceId — из packages_get.',
    destructive: true,
    input: z.object({ invoiceId: z.string().min(1).max(64), action: z.enum(['confirm', 'cancel']) }),
    run: async (a, { api, c }) => {
      const inv = await prisma.packageInvoice.findFirst({ where: { id: a.invoiceId, tenantId: c.tenantId }, select: { clientId: true } });
      if (!inv) throw new ToolError('Нет такого счёта');
      await ensureAccess(c, inv.clientId);
      return compact(await api('POST', `/invoices/${id(a.invoiceId)}/${a.action}`));
    },
  }),
  tool({
    name: 'exercise_favorites',
    title: 'Избранные упражнения',
    description: 'Избранные упражнения тренера (наверху в выборе упражнений): list, add, remove.',
    input: z.object({ action: z.enum(['list', 'add', 'remove']), exerciseId: z.string().max(64).optional() }),
    run: async (a, { api }) => {
      if (a.action === 'list') {
        const ids = await api<string[]>('GET', '/exercises/favorites');
        const rows = ids.length ? await prisma.exercise.findMany({ where: { id: { in: ids } }, select: { id: true, nameRu: true, nameEn: true } }) : [];
        return rows.map((e) => ({ exerciseId: e.id, name: e.nameRu || e.nameEn }));
      }
      if (!a.exerciseId || !(await prisma.exercise.findUnique({ where: { id: a.exerciseId }, select: { id: true } }))) throw new ToolError('Нет такого упражнения — exercises_search');
      return compact(await api(a.action === 'add' ? 'POST' : 'DELETE', `/exercises/${id(a.exerciseId)}/favorite`));
    },
  }),
  tool({
    name: 'client_remove',
    title: 'Удалить клиента',
    description: 'Отвязать клиента от тренера: карточка в архив, будущие записи удаляются, место на тарифе освобождается, история остаётся; клиенту бот напишет, что работа закончена. Только после явного «да» тренера. confirmName — полное имя клиента, как в clients_list.',
    destructive: true,
    input: z.object({ clientId, confirmName: z.string().min(1).max(120) }),
    run: async (a, { api, c }) => {
      const cl = await ensureAccess(c, a.clientId);
      if (cl.fullName.trim().toLowerCase() !== a.confirmName.trim().toLowerCase()) throw new ToolError(`Имя не совпало: у этого клиента «${cl.fullName}». Ничего не удалено.`);
      return compact(await api('POST', `/clients/${id(a.clientId)}/remove`));
    },
  }),
];
