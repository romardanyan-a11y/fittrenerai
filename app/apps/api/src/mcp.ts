import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { prisma } from '@fit/db';
import type { ProgramWeek } from '@fit/shared';
import { extendToken, resolveToken } from './auth.js';
import { canAccessClient, type Ctx } from './http.js';
import { mcpUserAllowed, publicBase, registerMcpOAuth } from './mcp-oauth.js';
import { TZ, localDate, localInstant, localTime } from './time.js';

/**
 * Setly для Claude — MCP-сервер (владелец 11.11.2026: «расписывать тренировки, смотреть питание,
 * корректировать сразу из чата в Claude»).
 *
 * Транспорт — Streamable HTTP без сессий: POST /mcp с JSON-RPC, ответ — обычный JSON (SSE не нужен,
 * уведомлений сервер не шлёт). Вход — OAuth (mcp-oauth.ts), токен — обычная сессия Setly.
 *
 * Инструменты вызывают те же ручки, что приложение (app.inject с токеном человека): одни и те же
 * проверки доступа, расчёты и сообщения бота, ничего не написано второй раз. Напрямую в базу —
 * только история тренировок с подходами (такой ручки нет) и сырой план программы для правки,
 * оба после canAccessClient.
 */

const PROTOCOLS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const MAX_TEXT = 60_000;

class ToolError extends Error {}

type Api = <T = unknown>(method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, body?: unknown) => Promise<T>;
type Cx = { c: Ctx; api: Api; tz: string };
type Tool = {
  name: string;
  title: string;
  description: string;
  input: z.ZodObject<z.ZodRawShape>;
  readOnly?: boolean;
  destructive?: boolean;
  run: (args: never, cx: Cx) => Promise<unknown>;
};

const tool = <S extends z.ZodRawShape>(t: Omit<Tool, 'input' | 'run'> & { input: z.ZodObject<S>; run: (args: z.infer<z.ZodObject<S>>, cx: Cx) => Promise<unknown> }) => t as unknown as Tool;

const clientId = z.string().min(1).max(64).describe('id клиента из clients_list');
const DATE = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const LOCAL_DT = z.string().regex(/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}$/).describe('местное время тренера: 2026-11-14T19:00');

const num = (v: unknown) => (v == null ? null : Number(v));
const qs = (o: Record<string, string | number | undefined>) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(o)) if (v !== undefined && v !== '') p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : '';
};
const localStamp = (d: Date | string | null | undefined, tz: string) => {
  if (!d) return null;
  const x = typeof d === 'string' ? new Date(d) : d;
  return `${localDate(x, tz)} ${localTime(x, tz)}`;
};
const toInstant = (s: string, tz: string) => {
  const [date, time] = s.replace(' ', 'T').split('T') as [string, string];
  return localInstant(date, time, tz);
};

/** Ответ без картинок, служебных ссылок и пустых полей — Claude не нужно читать мусор. */
const DROP = new Set(['mediaId', 'media', 'avatarFileId', 'telegramPhotoUrl', 'photoUrl', 'techniqueJson', 'techniqueRu', 'print', 'muscles', 'thumbUrl', 'url']);
function compact(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(compact);
  if (v && typeof v === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) {
      if (DROP.has(k) || x === null || x === undefined || (Array.isArray(x) && x.length === 0)) continue;
      out[k] = compact(x);
    }
    return out;
  }
  return v;
}

async function ensureAccess(c: Ctx, id: string) {
  if (!(await canAccessClient(c, id))) throw new ToolError('Нет доступа к этому клиенту');
  const cl = await prisma.client.findFirst({ where: { id, tenantId: c.tenantId }, select: { id: true, fullName: true } });
  if (!cl) throw new ToolError('Клиент не найден — возьми id из clients_list');
  return cl;
}

/* ------------------------------ программа: правка ------------------------------ */

type Ex = ProgramWeek['days'][number]['exercises'][number];
const schemeFor = (reps: number): Ex['scheme'] => (reps <= 6 ? 'strength' : reps <= 12 ? 'hyper' : 'endurance');

const ExFields = {
  sets: z.number().int().min(1).max(12).optional(),
  reps: z.number().int().min(1).max(100).optional().describe('целевые повторы (у упражнений на время — секунды)'),
  repsMin: z.number().int().min(1).max(100).optional(),
  repsMax: z.number().int().min(1).max(100).optional(),
  weightKg: z.number().min(0).max(500).nullable().optional().describe('рабочий вес, null — без веса'),
  restSeconds: z.number().int().min(0).max(900).optional(),
  targetRpe: z.number().min(5).max(10).nullable().optional(),
  note: z.string().max(300).optional(),
  tempo: z.string().max(12).optional(),
};
const Change = z.discriminatedUnion('action', [
  z.object({ action: z.literal('update'), exerciseId: z.string(), addWeightKg: z.number().min(-100).max(100).optional().describe('прибавить к весу каждой выбранной недели (сохраняет прогрессию)'), ...ExFields }),
  z.object({ action: z.literal('add'), exerciseId: z.string().describe('id из exercises_search'), position: z.number().int().min(1).optional().describe('место в дне с 1; без него — в конец'), ...ExFields }),
  z.object({ action: z.literal('remove'), exerciseId: z.string() }),
  z.object({ action: z.literal('replace'), exerciseId: z.string(), newExerciseId: z.string().describe('id из exercises_search'), ...ExFields }),
  z.object({ action: z.literal('move'), exerciseId: z.string(), position: z.number().int().min(1) }),
]);
type ChangeT = z.infer<typeof Change>;

function applyFields(ex: Ex, ch: Partial<z.infer<z.ZodObject<typeof ExFields>>> & { addWeightKg?: number }): Ex {
  const out = { ...ex };
  if (ch.sets !== undefined) out.sets = ch.sets;
  if (ch.reps !== undefined) {
    out.reps = ch.reps;
    // новый целевой повтор вне старого диапазона — диапазон больше не про это упражнение
    if (out.repsMin !== undefined && (ch.reps < out.repsMin || (out.repsMax !== undefined && ch.reps > out.repsMax))) { delete out.repsMin; delete out.repsMax; }
  }
  if (ch.repsMin !== undefined) out.repsMin = ch.repsMin;
  if (ch.repsMax !== undefined) out.repsMax = ch.repsMax;
  if (ch.weightKg !== undefined) out.weightKg = ch.weightKg;
  if (ch.addWeightKg !== undefined && out.weightKg != null) out.weightKg = Math.max(0, Math.round((out.weightKg + ch.addWeightKg) * 4) / 4);
  if (ch.restSeconds !== undefined) out.restSeconds = ch.restSeconds;
  if (ch.targetRpe !== undefined) out.targetRpe = ch.targetRpe;
  if (ch.note !== undefined) out.note = ch.note || undefined;
  if (ch.tempo !== undefined) out.tempo = ch.tempo || undefined;
  return out;
}

export function editProgramDay(
  weeks: ProgramWeek[],
  opts: { weeks: number[]; day: number; changes: ChangeT[]; dayTitle?: string; optional?: boolean },
  catalog: Map<string, { name: string; mediaId: string | null }>,
): { weeks: ProgramWeek[]; touched: number } {
  let touched = 0;
  const next = weeks.map((w) => {
    if (!opts.weeks.includes(w.week)) return w;
    const d = w.days[opts.day - 1];
    if (!d) throw new ToolError(`В неделе ${w.week} нет дня ${opts.day} — дней ${w.days.length}`);
    let list = [...d.exercises];
    const find = (id: string) => {
      const i = list.findIndex((e) => e.exerciseId === id);
      if (i < 0) throw new ToolError(`В неделе ${w.week}, день ${opts.day} нет упражнения ${id} — посмотри program_get`);
      return i;
    };
    for (const ch of opts.changes) {
      if (ch.action === 'update') {
        const i = find(ch.exerciseId);
        list[i] = applyFields(list[i]!, ch);
      } else if (ch.action === 'remove') {
        list.splice(find(ch.exerciseId), 1);
      } else if (ch.action === 'move') {
        const [ex] = list.splice(find(ch.exerciseId), 1);
        list.splice(Math.min(ch.position - 1, list.length), 0, ex!);
      } else if (ch.action === 'replace') {
        const i = find(ch.exerciseId);
        const info = catalog.get(ch.newExerciseId);
        if (!info) throw new ToolError(`Нет упражнения ${ch.newExerciseId} — найди через exercises_search`);
        list[i] = applyFields({ ...list[i]!, exerciseId: ch.newExerciseId, name: info.name, mediaId: info.mediaId, note: undefined }, ch);
      } else {
        const info = catalog.get(ch.exerciseId);
        if (!info) throw new ToolError(`Нет упражнения ${ch.exerciseId} — найди через exercises_search`);
        const reps = ch.reps ?? 10;
        const ex: Ex = applyFields({
          exerciseId: ch.exerciseId, name: info.name, mediaId: info.mediaId, scheme: schemeFor(reps),
          sets: ch.sets ?? 3, reps, weightKg: ch.weightKg ?? null, restSeconds: ch.restSeconds ?? (reps <= 6 ? 150 : 90),
          role: 'accessory',
        }, { ...ch, sets: undefined, reps: undefined, weightKg: undefined, restSeconds: undefined });
        list.splice(ch.position ? Math.min(ch.position - 1, list.length) : list.length, 0, ex);
      }
    }
    list = list.map((e) => ({ ...e, scheme: e.scheme ?? schemeFor(e.reps) }));
    const day = { ...d, exercises: list, ...(opts.dayTitle ? { title: opts.dayTitle } : {}), ...(opts.optional !== undefined ? { optional: opts.optional || undefined } : {}) };
    touched += 1;
    return { ...w, days: w.days.map((x, k) => (k === opts.day - 1 ? day : x)) };
  });
  return { weeks: next, touched };
}

const kg = (n: number) => String(n).replace('.', ',');
const exLine = (e: Ex) => ({
  exerciseId: e.exerciseId,
  name: e.name,
  plan: `${e.sets} × ${e.repsMin && e.repsMax ? `${e.repsMin}–${e.repsMax}` : e.reps}${e.weightKg != null ? ` · ${kg(e.weightKg)} кг` : ''}`,
  restSeconds: e.restSeconds,
  ...(e.targetRpe != null ? { targetRpe: e.targetRpe } : {}),
  ...(e.note ? { note: e.note } : {}),
  ...(e.tempo ? { tempo: e.tempo } : {}),
});
const dayView = (d: ProgramWeek['days'][number], i: number) => ({
  day: i + 1, title: d.title, focus: d.focus, ...(d.optional ? { optional: true } : {}), exercises: d.exercises.map(exLine),
});

/* ------------------------------------ инструменты ------------------------------------ */

const TOOLS: Tool[] = [
  tool({
    name: 'clients_list',
    title: 'Клиенты',
    description: 'Список активных клиентов тренера: id, имя, цель, готовность мышц, пауза, тренировки по дням текущей недели (Пн–Вс). С этого начинается почти любая работа — id нужен остальным инструментам.',
    readOnly: true,
    input: z.object({ search: z.string().max(120).optional().describe('часть имени') }),
    run: async (a, { api }) => {
      const rows = await api<Array<Record<string, unknown>>>('GET', `/clients${qs({ search: a.search })}`);
      return rows.map((r) => compact({
        id: r.id, name: r.fullName, goal: r.primaryGoal, level: r.experienceLevel, weightKg: r.currentWeightKg,
        readiness: r.avgReadiness, pause: r.pause, self: r.self || undefined, weekDays: r.weekDays,
      }));
    },
  }),
  tool({
    name: 'coach_today',
    title: 'Мой день',
    description: 'Сводка дня тренера: записи на сегодня и ближайшие дни, кто требует внимания. Время — местное.',
    readOnly: true,
    input: z.object({}),
    run: async (_a, { api, tz }) => {
      const [day, schedule] = await Promise.all([
        api('GET', `/analytics/coach-day${qs({ tz })}`).catch((e: Error) => ({ error: e.message })),
        api<Array<Record<string, unknown>>>('GET', `/schedule${qs({ tz })}`),
      ]);
      return compact({
        day,
        upcoming: schedule.slice(0, 30).map((s) => ({ ...s, scheduledAt: localStamp(s.scheduledAt as string, tz) })),
      });
    },
  }),
  tool({
    name: 'client_overview',
    title: 'Клиент целиком',
    description: 'Карточка клиента: анкета, цель, ограничения и травмы, готовность мышц, самочувствие за 7 дней, последние тренировки, разбор недели.',
    readOnly: true,
    input: z.object({ clientId }),
    run: async (a, { api, c }) => {
      await ensureAccess(c, a.clientId);
      const id = encodeURIComponent(a.clientId);
      const soft = (p: Promise<unknown>) => p.catch((e: Error) => ({ error: e.message }));
      const [card, constraints, readiness, checkins, workouts, week] = await Promise.all([
        api('GET', `/clients/${id}`),
        soft(api('GET', `/clients/${id}/constraints`)),
        soft(api('GET', `/clients/${id}/readiness`)),
        soft(api('GET', `/clients/${id}/checkin/recent`)),
        soft(api('GET', `/clients/${id}/workouts?limit=5`)),
        api('GET', `/clients/${id}/week-review`).catch(() => null),
      ]);
      return compact({ card, constraints, readiness, checkins, lastWorkouts: workouts, weekReview: week });
    },
  }),
  tool({
    name: 'program_get',
    title: 'Программа',
    description: 'Программа клиента: название, расписание, какие дни сделаны, ближайшие записи и упражнения по неделям (подходы × повторы · вес, отдых). По умолчанию — текущая неделя и следующая; weeks: "all" — все.',
    readOnly: true,
    input: z.object({
      clientId,
      weeks: z.union([z.literal('all'), z.array(z.number().int().min(1).max(16)).min(1).max(16)]).optional(),
    }),
    run: async (a, { api, c, tz }) => {
      await ensureAccess(c, a.clientId);
      const p = await api<Record<string, unknown> | null>('GET', `/clients/${encodeURIComponent(a.clientId)}/program`);
      if (!p) return { program: null, hint: 'Программы нет. Её можно составить в приложении (ИИ или шаблон).' };
      const weeks = p.weeks as ProgramWeek[];
      const last = p.lastDone as { week: number; day: number; at: string } | null;
      const current = last ? last.week : 1;
      const sel = a.weeks;
      const pick = sel === 'all' ? weeks : weeks.filter((w) => (sel ? sel.includes(w.week) : w.week === current || w.week === current + 1));
      return compact({
        title: p.title, createdAt: p.createdAt, totalWeeks: weeks.length, meta: p.meta, schedule: p.schedule,
        lastDone: last ? { ...last, at: localStamp(last.at, tz) } : null,
        doneDays: p.doneDays,
        upcoming: (p.upcoming as Array<{ scheduledAt: string }> | undefined)?.map((u) => ({ ...u, scheduledAt: localStamp(u.scheduledAt, tz) })),
        missed: p.missed,
        weeks: pick.map((w) => ({ week: w.week, label: w.label, phase: w.phase, days: w.days.map(dayView) })),
      });
    },
  }),
  tool({
    name: 'program_edit',
    title: 'Изменить день программы',
    description: [
      'Правка одного дня программы клиента на выбранных неделях: обновить подходы/повторы/вес/отдых упражнения, прибавить вес (addWeightKg — сохраняет прогрессию по неделям), добавить, убрать, заменить или переставить упражнение, переименовать день.',
      'Сначала посмотри program_get, id новых упражнений — из exercises_search.',
      'weeks: "from_current" — с текущей недели до конца (обычный выбор), "all" — все недели, или список номеров.',
      'Перед вызовом покажи тренеру, что именно изменится.',
    ].join(' '),
    input: z.object({
      clientId,
      day: z.number().int().min(1).max(7).describe('номер дня в неделе программы, с 1'),
      weeks: z.union([z.enum(['from_current', 'all']), z.array(z.number().int().min(1).max(16)).min(1).max(16)]),
      changes: z.array(Change).max(20),
      dayTitle: z.string().min(1).max(60).optional(),
      optional: z.boolean().optional().describe('день «по желанию»'),
    }),
    run: async (a, { api, c }) => {
      await ensureAccess(c, a.clientId);
      const row = await prisma.clientProgram.findFirst({ where: { clientId: a.clientId, tenantId: c.tenantId }, select: { plan: true } });
      if (!row) throw new ToolError('У клиента нет программы');
      const weeks = row.plan as ProgramWeek[];
      let numbers: number[];
      if (a.weeks === 'all') numbers = weeks.map((w) => w.week);
      else if (a.weeks === 'from_current') {
        const last = await prisma.workout.findFirst({
          where: { tenantId: c.tenantId, clientId: a.clientId, status: 'completed', programWeek: { not: null } },
          orderBy: { completedAt: 'desc' }, select: { programWeek: true },
        });
        const cur = last?.programWeek ?? 1;
        numbers = weeks.map((w) => w.week).filter((n) => n >= cur);
      } else numbers = a.weeks;
      const ids = a.changes.flatMap((ch) => (ch.action === 'add' ? [ch.exerciseId] : ch.action === 'replace' ? [ch.newExerciseId] : []));
      const found = ids.length
        ? await prisma.exercise.findMany({ where: { id: { in: ids } }, select: { id: true, nameRu: true, nameEn: true } })
        : [];
      // картинку программа берёт из каталога при чтении (withTimedSeconds) — свою не ставим
      const catalog = new Map(found.map((e) => [e.id, { name: e.nameRu || e.nameEn, mediaId: null }]));
      const { weeks: next, touched } = editProgramDay(weeks, { weeks: numbers, day: a.day, changes: a.changes, dayTitle: a.dayTitle, optional: a.optional }, catalog);
      if (!touched) throw new ToolError('Ни одна неделя не подошла — проверь номера недель');
      const saved = await api<{ weeks: ProgramWeek[] }>('PATCH', `/clients/${encodeURIComponent(a.clientId)}/program`, { weeks: next });
      const first = saved.weeks.find((w) => w.week === numbers[0]);
      return compact({
        ok: true, weeksChanged: numbers, day: a.day,
        result: first ? { week: first.week, ...dayView(first.days[a.day - 1]!, a.day - 1) } : undefined,
      });
    },
  }),
  tool({
    name: 'exercises_search',
    title: 'Найти упражнение',
    description: 'Поиск по каталогу упражнений Setly (прощает опечатки, понимает народные названия и «бицепс гантели»). Возвращает id для program_edit.',
    readOnly: true,
    input: z.object({ query: z.string().min(2).max(80), limit: z.number().int().min(1).max(25).optional() }),
    run: async (a, { api }) => {
      const rows = await api<Array<Record<string, unknown>>>('GET', `/exercises/search${qs({ q: a.query })}`);
      return rows.slice(0, a.limit ?? 10).map((e) => compact({
        id: e.id, name: e.nameRu || e.nameEn, equipment: e.equipment,
        primary: e.primaryMuscles, secondary: e.secondaryMuscles,
      }));
    },
  }),
  tool({
    name: 'workouts_history',
    title: 'История тренировок',
    description: 'Сделанные тренировки клиента с подходами: дата, длительность, день программы, упражнения (вес × повторы, тяжесть RPE), заметки клиента и комментарий тренера. Разминочные подходы не показаны.',
    readOnly: true,
    input: z.object({ clientId, limit: z.number().int().min(1).max(30).optional().describe('сколько последних, по умолчанию 5') }),
    run: async (a, { c, tz }) => {
      await ensureAccess(c, a.clientId);
      const list = await prisma.workout.findMany({
        where: { tenantId: c.tenantId, clientId: a.clientId, status: 'completed' },
        orderBy: { completedAt: 'desc' },
        take: a.limit ?? 5,
        include: {
          exercises: {
            orderBy: { orderIndex: 'asc' },
            include: { exercise: { select: { nameRu: true, nameEn: true } }, sets: { orderBy: { setIndex: 'asc' } } },
          },
        },
      });
      return list.map((w) => compact({
        id: w.id, title: w.title, at: localStamp(w.startedAt ?? w.completedAt, tz),
        minutes: w.startedAt && w.completedAt ? Math.round((w.completedAt.getTime() - w.startedAt.getTime()) / 60_000) : null,
        program: w.programWeek ? `неделя ${w.programWeek}, день ${w.programDay}` : null,
        notes: w.notes, coachComment: w.coachComment, autoSaved: w.autoSaved || undefined,
        exercises: w.exercises.map((e) => ({
          name: e.exercise.nameRu || e.exercise.nameEn,
          exerciseId: e.exerciseId,
          planned: e.plannedSets ? `${e.plannedSets} × ${e.plannedRepsMin ?? ''}${e.plannedRepsMax && e.plannedRepsMax !== e.plannedRepsMin ? `–${e.plannedRepsMax}` : ''}${e.plannedWeightKg != null ? ` · ${kg(num(e.plannedWeightKg)!)} кг` : ''}` : null,
          notes: e.notes,
          sets: e.sets.filter((s) => s.setType !== 'warmup').map((s) => {
            if (!s.completed) return 'не сделан';
            const load = s.durationSeconds ? `${s.durationSeconds} с` : `${kg(num(s.actualWeightKg) ?? 0)} × ${s.actualReps ?? 0}`;
            return `${load}${s.rpe != null ? ` · тяжесть ${kg(num(s.rpe)!)}` : ''}${s.notes ? ` (${s.notes})` : ''}`;
          }),
        })),
      }));
    },
  }),
  tool({
    name: 'exercise_progress',
    title: 'Прогресс по упражнениям',
    description: 'Как растут упражнения клиента: по каждому — лучший подход тренировки и расчётный максимум на раз по датам.',
    readOnly: true,
    input: z.object({ clientId }),
    run: async (a, { api, c }) => {
      await ensureAccess(c, a.clientId);
      return compact(await api('GET', `/clients/${encodeURIComponent(a.clientId)}/exercise-progress`));
    },
  }),
  tool({
    name: 'nutrition_get',
    title: 'Питание',
    description: 'Питание клиента за день: нормы КБЖУ и откуда они, что съедено по приёмам, итоги дня и последние 7 дней, план питания тренера.',
    readOnly: true,
    input: z.object({ clientId, date: DATE.optional().describe('по умолчанию сегодня') }),
    run: async (a, { api, c, tz }) => {
      await ensureAccess(c, a.clientId);
      const id = encodeURIComponent(a.clientId);
      const [day, plan] = await Promise.all([
        api('GET', `/clients/${id}/nutrition${qs({ date: a.date, tz })}`),
        api('GET', `/clients/${id}/nutrition/plan`).catch(() => null),
      ]);
      return compact({ day, plan });
    },
  }),
  tool({
    name: 'nutrition_set_targets',
    title: 'Нормы КБЖУ',
    description: 'Задать клиенту дневные нормы: ккал, белки, жиры, углеводы (граммы). reset: true — вернуть расчёт по анкете. Клиент увидит новые нормы сразу.',
    destructive: false,
    input: z.object({
      clientId,
      kcal: z.number().int().min(800).max(6000).optional(),
      protein: z.number().int().min(20).max(400).optional(),
      fat: z.number().int().min(10).max(300).optional(),
      carbs: z.number().int().min(0).max(900).optional(),
      reset: z.boolean().optional(),
    }),
    run: async (a, { api, c }) => {
      await ensureAccess(c, a.clientId);
      const all = [a.kcal, a.protein, a.fat, a.carbs];
      if (!a.reset && all.some((x) => x === undefined)) throw new ToolError('Нужны все четыре числа (kcal, protein, fat, carbs) или reset: true');
      const targets = a.reset ? null : { kcal: a.kcal!, protein: a.protein!, fat: a.fat!, carbs: a.carbs! };
      return compact(await api('PUT', `/clients/${encodeURIComponent(a.clientId)}/nutrition/targets`, { targets }));
    },
  }),
  tool({
    name: 'nutrition_log_meal',
    title: 'Записать еду',
    description: 'Записать приём пищи в дневник клиента (или свой): название и КБЖУ. Посчитай КБЖУ сам по описанию и покажи перед записью.',
    input: z.object({
      clientId,
      name: z.string().min(1).max(120),
      kcal: z.number().int().min(0).max(5000),
      protein: z.number().int().min(0).max(500).optional(),
      fat: z.number().int().min(0).max(500).optional(),
      carbs: z.number().int().min(0).max(1000).optional(),
      meal: z.enum(['breakfast', 'lunch', 'snack', 'dinner']).optional(),
      date: DATE.optional(),
    }),
    run: async (a, { api, c, tz }) => {
      await ensureAccess(c, a.clientId);
      const { clientId: id, ...body } = a;
      return compact(await api('POST', `/clients/${encodeURIComponent(id)}/nutrition/entries`, { ...body, tz }));
    },
  }),
  tool({
    name: 'schedule_add',
    title: 'Записать на тренировку',
    description: 'Поставить клиенту очную тренировку в расписание на дату и время (местное время тренера). Клиенту придёт напоминание от бота как обычно.',
    input: z.object({ clientId, at: LOCAL_DT, title: z.string().max(120).optional().describe('например «Верх тела»') }),
    run: async (a, { api, c, tz }) => {
      await ensureAccess(c, a.clientId);
      const when = toInstant(a.at, tz);
      if (when.getTime() < Date.now() - 60 * 60_000) throw new ToolError('Это время уже прошло');
      const r = await api<{ id: string; scheduledAt: string }>('POST', `/clients/${encodeURIComponent(a.clientId)}/schedule`, { scheduledAt: when.toISOString(), title: a.title });
      return { ...r, scheduledAt: localStamp(r.scheduledAt, tz) };
    },
  }),
  tool({
    name: 'schedule_move',
    title: 'Перенести запись',
    description: 'Перенести или переименовать ещё не начатую запись из расписания (id — из coach_today или program_get → upcoming).',
    input: z.object({ workoutId: z.string().min(1).max(64), at: LOCAL_DT.optional(), title: z.string().max(120).optional() }),
    run: async (a, { api, tz }) => {
      if (!a.at && !a.title) throw new ToolError('Укажи новое время или название');
      return compact(await api('PATCH', `/schedule/${encodeURIComponent(a.workoutId)}`, {
        ...(a.at ? { scheduledAt: toInstant(a.at, tz).toISOString() } : {}), ...(a.title ? { title: a.title } : {}),
      }));
    },
  }),
  tool({
    name: 'schedule_cancel',
    title: 'Отменить запись',
    description: 'Удалить ещё не начатую запись из расписания. Перед вызовом переспроси тренера.',
    destructive: true,
    input: z.object({ workoutId: z.string().min(1).max(64) }),
    run: async (a, { api }) => compact(await api('DELETE', `/schedule/${encodeURIComponent(a.workoutId)}`)),
  }),
  tool({
    name: 'chat_read',
    title: 'Переписка с клиентом',
    description: 'Последние 30 сообщений переписки тренера и клиента в Setly. Прочитанными не отмечает — в приложении новые сообщения останутся новыми.',
    readOnly: true,
    input: z.object({ clientId }),
    run: async (a, { c, tz }) => {
      await ensureAccess(c, a.clientId);
      const rows = await prisma.chatMessage.findMany({
        where: { tenantId: c.tenantId, clientId: a.clientId }, orderBy: { createdAt: 'desc' }, take: 30,
        select: { author: true, text: true, createdAt: true, readAt: true },
      });
      return rows.reverse().map((m) => compact({ from: m.author, text: m.text, at: localStamp(m.createdAt, tz), unread: m.readAt ? undefined : true }));
    },
  }),
  tool({
    name: 'chat_send',
    title: 'Написать клиенту',
    description: 'Отправить клиенту сообщение в переписку Setly; бот перешлёт его в Telegram. Пиши от лица тренера, на «ты», коротко. Текст покажи тренеру до отправки.',
    input: z.object({ clientId, text: z.string().trim().min(1).max(2000) }),
    run: async (a, { api, c }) => {
      await ensureAccess(c, a.clientId);
      const r = await api<{ delivered?: unknown }>('POST', `/clients/${encodeURIComponent(a.clientId)}/chat`, { text: a.text });
      return { ok: true, delivered: r.delivered };
    },
  }),
];

export const MCP_TOOL_NAMES = TOOLS.map((t) => t.name);

const INSTRUCTIONS = [
  'Setly — приложение тренера: клиенты, программы тренировок, расписание, питание, переписка.',
  'Отвечай тренеру по-русски, коротко. Числа — с запятой (42,5 кг).',
  'Начинай с clients_list, чтобы получить id. Время — местное время тренера.',
  'Перед любым изменением (program_edit, нормы, расписание, сообщение клиенту) покажи, что именно поменяется, и дождись согласия.',
  'Веса в программе посчитаны с прогрессией по неделям: чтобы поднять вес везде, используй addWeightKg, а не одно число на все недели.',
].join(' ');

/* -------------------------------------- JSON-RPC -------------------------------------- */

type Rpc = { jsonrpc?: string; id?: string | number | null; method?: string; params?: Record<string, unknown> };
const rpcOk = (id: Rpc['id'], result: unknown) => ({ jsonrpc: '2.0', id, result });
const rpcErr = (id: Rpc['id'], code: number, message: string) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } });

function toolList() {
  return TOOLS.map((t) => ({
    name: t.name,
    title: t.title,
    description: t.description,
    inputSchema: z.toJSONSchema(t.input, { target: 'draft-7', io: 'input' }),
    annotations: { title: t.title, readOnlyHint: Boolean(t.readOnly), destructiveHint: Boolean(t.destructive), openWorldHint: false },
  }));
}

async function handle(msg: Rpc, cx: Cx): Promise<unknown | null> {
  const isNotification = msg.id === undefined;
  switch (msg.method) {
    case 'initialize': {
      const asked = String(msg.params?.protocolVersion ?? '');
      return rpcOk(msg.id, {
        protocolVersion: PROTOCOLS.includes(asked) ? asked : PROTOCOLS[1],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'setly', title: 'Setly', version: process.env.GIT_SHA?.slice(0, 7) || '1.0.0' },
        instructions: INSTRUCTIONS,
      });
    }
    case 'ping':
      return isNotification ? null : rpcOk(msg.id, {});
    case 'tools/list':
      return rpcOk(msg.id, { tools: toolList() });
    case 'tools/call': {
      const name = String(msg.params?.name ?? '');
      const t = TOOLS.find((x) => x.name === name);
      if (!t) return rpcErr(msg.id, -32602, `Нет инструмента ${name}`);
      const parsed = t.input.safeParse(msg.params?.arguments ?? {});
      if (!parsed.success) {
        const why = parsed.error.issues.slice(0, 5).map((i) => `${i.path.join('.') || 'аргументы'}: ${i.message}`).join('; ');
        return rpcOk(msg.id, { content: [{ type: 'text', text: `Неверные аргументы — ${why}` }], isError: true });
      }
      try {
        const out = await t.run(parsed.data as never, cx);
        let text = JSON.stringify(out);
        if (text.length > MAX_TEXT) text = `${text.slice(0, MAX_TEXT)}… [обрезано — сузь запрос]`;
        return rpcOk(msg.id, { content: [{ type: 'text', text }], isError: false });
      } catch (e) {
        const known = e instanceof ToolError;
        return rpcOk(msg.id, { content: [{ type: 'text', text: known ? e.message : 'Сервер Setly не смог выполнить запрос' }], isError: true });
      }
    }
    default:
      // уведомления (notifications/initialized и др.) ответа не ждут
      return isNotification ? null : rpcErr(msg.id, -32601, `Метод ${msg.method} не поддерживается`);
  }
}

export function registerMcp(app: FastifyInstance) {
  registerMcpOAuth(app);

  const unauthorized = (req: FastifyRequest, reply: FastifyReply, why: string) =>
    reply.code(401)
      .header('WWW-Authenticate', `Bearer realm="Setly", resource_metadata="${publicBase(req)}/.well-known/oauth-protected-resource"`)
      .send(rpcErr(null, -32001, why));

  const methodNotAllowed = async (_req: FastifyRequest, reply: FastifyReply) => reply.code(405).header('Allow', 'POST').send(rpcErr(null, -32000, 'Только POST'));
  app.get('/mcp', methodNotAllowed);
  app.delete('/mcp', methodNotAllowed);

  // большой лимит: Claude может прислать длинный список правок; общий потолок запросов — свой
  app.post('/mcp', { bodyLimit: 256 * 1024, config: { rateLimit: { max: 120, timeWindow: '1 minute' } } }, async (req, reply) => {
    const auth = req.headers.authorization;
    const c = await resolveToken(auth);
    if (!c || c.role === 'guest') return unauthorized(req, reply, 'Нужен вход в Setly');
    if (!(await mcpUserAllowed(c.userId))) return reply.code(403).send(rpcErr(null, -32003, 'Подключение к Claude открыто только владельцу Setly'));
    void extendToken(auth).catch(() => undefined);

    const api: Api = async (method, url, body) => {
      const res = await app.inject({
        method, url,
        headers: { authorization: auth!, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
        ...(body !== undefined ? { payload: JSON.stringify(body) } : {}),
      });
      let json: { data?: unknown; error?: { message?: string } | null } | null = null;
      try { json = res.json(); } catch { /* не JSON */ }
      if (!json || res.statusCode >= 500) throw new ToolError(`Setly ответил ошибкой (${res.statusCode})`);
      if (json.error) throw new ToolError(json.error.message || 'Setly отказал');
      if (res.statusCode >= 400) throw new ToolError(`Setly отказал (${res.statusCode})`);
      return json.data as never;
    };
    const cx: Cx = { c, api, tz: process.env.MCP_TIMEZONE?.trim() || TZ };

    const body = req.body as Rpc | Rpc[] | undefined;
    if (!body || typeof body !== 'object') return reply.code(400).send(rpcErr(null, -32700, 'Ожидался JSON-RPC'));
    const batch = Array.isArray(body);
    const out = (await Promise.all((batch ? body : [body]).map((m) => handle(m, cx)))).filter((x) => x !== null);
    if (!out.length) return reply.code(202).send();
    return reply.type('application/json').send(batch ? out : out[0]);
  });
}
