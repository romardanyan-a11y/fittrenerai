import type { FastifyInstance } from 'fastify';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { prisma } from '@fit/db';
import {
  parseImport, parseImportTable, looksLikeTable, indexCatalog, matchCatalog, slangList,
  buildImportedProgram, describeDays, isCompoundMovement, type ImportParsed, type ImportProgramDay,
  type CatalogEntry, type CatalogIndexed,
} from '@fit/domain';
import {
  ImportProgramRequestSchema, ImportHistoryRequestSchema,
  type ImportMatch, type ImportParseResult, type ProgramDraft,
} from '@fit/shared';
import { EXERCISE_ALIASES, IMPORT_EXTRA_ALIASES, isCoreExercise } from '@fit/shared/data';
import { ok, fail, ctx, canAccessClient, type Ctx } from './http.js';
import { mediaIdFor } from './features.js';
import { parseImportAI, type AiCallMeta } from './ai.js';
import { relayoutSchedule } from './program-schedule.js';
import { checkAndCountUsage } from './entitlements.js';
import { levelOf } from './programs.js';

/**
 * Перенос тренировок из своих источников (просьба владельца: «раньше пользовался
 * дневником… или было в эксель таблице, или в другом приложении — надо дать перенести»).
 *
 *  1. Разбор: таблица (Excel, Google Таблицы, CSV, выгрузки Strong и Hevy) — правилами,
 *     без ИИ; свободный текст и фото — моделью, при сбое или исчерпанном лимите — правилами.
 *  2. Сопоставление названий с каталогом: точное имя или синоним, словарь зального
 *     сленга, похожесть по основам слов. Неуверенное — с вариантами на выбор.
 *  3. Программа — черновик в обычный предпросмотр («как в источнике» или «с прогрессией»);
 *     история — завершённые тренировки по датам: прогресс, рекорды и силовые для весов
 *     сразу учитывают прошлое.
 */

const parse = <S extends z.ZodTypeAny>(schema: S, body: unknown): z.infer<S> | null => {
  const r = schema.safeParse(body ?? {});
  return r.success ? r.data : null;
};
const BAD = () => fail('BAD_REQUEST', 'Некорректные данные запроса');
const isCoach = (c: Ctx) => c.role === 'owner' || c.role === 'coach';
/** Растяжка, МФР и кардио в силовую программу и историю не переносим. */
const SKIP = new Set(['stretch', 'smr', 'cardio']);

/* ------------------------------ каталог для сопоставления ------------------------------ */

interface CatalogRow extends CatalogEntry {
  core: boolean;
  movementType: string | null;
  primary: string[];
  secondary: string[];
}
type IndexRow = CatalogIndexed<CatalogRow>;
let indexCache: { at: number; rows: Promise<IndexRow[]> } | null = null;

export function exerciseIndex(): Promise<IndexRow[]> {
  if (!indexCache || Date.now() - indexCache.at > 10 * 60_000) {
    const rows = prisma.exercise.findMany({
      select: {
        id: true, slug: true, nameRu: true, nameEn: true, movementType: true, equipment: true,
        aliases: { select: { alias: true } },
        media: { take: 1 },
        muscles: { select: { involvement: true, muscleGroup: { select: { slug: true } } } },
      },
    }).then((list) => indexCatalog(list.filter((e) => !SKIP.has(e.movementType ?? '')).map((e): CatalogRow => {
      const mediaId = mediaIdFor(e.id, e.media[0]);
      const core = isCoreExercise(e.slug);
      return {
        id: e.id,
        nameRu: e.nameRu,
        mediaId,
        names: [e.nameRu, e.nameEn ?? ''],
        aliases: e.aliases.map((a) => a.alias),
        equipment: e.equipment,
        // ядро каталога и с картинкой техники — выше при равной похожести
        rank: (core ? 2 : 0) + (mediaId ? 1 : 0),
        core,
        movementType: e.movementType,
        primary: e.muscles.filter((m) => m.involvement === 'primary').map((m) => m.muscleGroup.slug),
        secondary: e.muscles.filter((m) => m.involvement === 'secondary').map((m) => m.muscleGroup.slug),
      };
    })));
    indexCache = { at: Date.now(), rows };
    rows.catch(() => { if (indexCache?.rows === rows) indexCache = null; });
  }
  return indexCache.rows;
}

/** Зальный сленг: синонимы ядра и названия из большого каталога («бабочка», «шраги»). */
const SLANG = slangList({ ...EXERCISE_ALIASES, ...IMPORT_EXTRA_ALIASES });

export function matchExerciseName(raw: string, rows: IndexRow[]): ImportMatch {
  return matchCatalog(raw, rows, SLANG);
}

async function matchAll(parsed: ImportParsed): Promise<Record<string, ImportMatch>> {
  const rows = await exerciseIndex();
  const names = new Set<string>();
  for (const d of parsed.days) for (const e of d.exercises) names.add(e.name);
  for (const w of parsed.workouts) for (const e of w.exercises) names.add(e.name);
  const out: Record<string, ImportMatch> = {};
  for (const n of [...names].slice(0, 300)) out[n] = matchExerciseName(n, rows);
  return out;
}

/** Ровно столько, сколько примет схема ответа: длинный дневник режем, а не падаем. */
function clip(p: ImportParsed): ImportParsed {
  return {
    ...p,
    title: p.title?.slice(0, 120) ?? null,
    days: p.days.slice(0, 120).map((d) => ({ ...d, title: d.title.slice(0, 120), exercises: d.exercises.slice(0, 40).map((e) => ({ ...e, name: e.name.slice(0, 160), note: e.note?.slice(0, 300) ?? null })) })),
    workouts: p.workouts.slice(-600).map((w) => ({ ...w, title: w.title.slice(0, 120), exercises: w.exercises.slice(0, 40).map((e) => ({ ...e, name: e.name.slice(0, 160), sets: e.sets.slice(0, 30) })) })),
    warnings: p.warnings.slice(0, 12).map((x) => x.slice(0, 300)),
  };
}

async function logAi(c: Ctx, clientId: string, meta: AiCallMeta, type: string) {
  await prisma.aiRequest.create({
    data: { tenantId: c.tenantId, clientId, type, status: meta.fallback === 'error' ? 'error' : 'ok', model: meta.model ?? `deterministic(${meta.fallback})`, tokenUsage: meta.usage ?? undefined },
  }).catch(() => undefined);
}

const ownTenantClient = (c: Ctx, id: string) => prisma.client.findFirst({ where: { id, tenantId: c.tenantId }, select: { id: true } });

/* ---------------------------------- маршруты ---------------------------------- */

export function registerImport(app: FastifyInstance) {
  // разбор текста: заметки, дневник, вставленные из Excel ячейки, CSV-выгрузки
  app.post('/clients/:id/import/parse', { bodyLimit: 700 * 1024, config: { rateLimit: { max: 12, timeWindow: '1 minute' } } }, async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    const { id } = req.params as { id: string };
    if (!(await canAccessClient(c, id))) return fail('FORBIDDEN', 'нет доступа к другому клиенту');
    // тренеру canAccessClient разрешает весь тенант не глядя — сверяем, что клиент свой:
    // иначе чужой тренер тратил бы на разбор свой лимит ИИ с чужим id в журнале
    if (!(await ownTenantClient(c, id))) return fail('CLIENT_NOT_FOUND', 'not found');
    const body = parse(z.object({ text: z.string().min(1).max(400_000) }), req.body);
    if (!body) return BAD();
    const text = body.text.replace(/\r/g, '').trim();
    let parsed: ImportParsed;
    let via: ImportParseResult['via'];
    if (looksLikeTable(text)) {
      // таблица и выгрузки приложений — без ИИ: точнее и бесплатно
      parsed = parseImportTable(text);
      via = 'table';
    } else {
      const usage = await checkAndCountUsage(c.tenantId, 'ai_text_parse_count', 'ai_text_parse_monthly_limit');
      const meta: AiCallMeta = {};
      const ai = usage.allowed ? await parseImportAI({ text }, meta) : null;
      if (ai && (ai.days.some((d) => d.exercises.length) || ai.workouts.some((w) => w.exercises.length))) {
        parsed = ai;
        via = 'ai';
      } else {
        parsed = parseImport(text);
        via = 'rules';
        if (!usage.allowed) parsed.warnings.unshift('Лимит ИИ на этот месяц исчерпан — разобрали по правилам, проверьте результат.');
      }
      if (usage.allowed) await logAi(c, id, meta, 'import_parse');
    }
    const clean = clip(parsed);
    return ok<ImportParseResult>({ parsed: clean, matches: await matchAll(clean), via });
  });

  // фото страницы дневника или скриншот другого приложения — только моделью
  app.post('/clients/:id/import/parse-image', { config: { rateLimit: { max: 8, timeWindow: '1 minute' } } }, async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    const { id } = req.params as { id: string };
    if (!(await canAccessClient(c, id))) return fail('FORBIDDEN', 'нет доступа к другому клиенту');
    if (!(await ownTenantClient(c, id))) return fail('CLIENT_NOT_FOUND', 'not found');
    const file = await req.file();
    if (!file) return fail('NO_FILE', 'файл не передан');
    if (!/^image\/(jpeg|png|webp|gif)$/.test(file.mimetype)) return fail('BAD_FILE', 'нужна картинка: фото или скриншот');
    let buf: Buffer;
    try {
      buf = await file.toBuffer();
    } catch {
      return fail('FILE_TOO_LARGE', 'картинка больше 8 МБ');
    }
    if (buf.length > 8 * 1024 * 1024) return fail('FILE_TOO_LARGE', 'картинка больше 8 МБ');
    const usage = await checkAndCountUsage(c.tenantId, 'ai_text_parse_count', 'ai_text_parse_monthly_limit');
    if (!usage.allowed) return fail('LIMIT_REACHED', `Лимит ИИ на этот месяц исчерпан (${usage.limit}). Перенесите текстом или таблицей — они разбираются без ИИ.`);
    const meta: AiCallMeta = {};
    const ai = await parseImportAI({ image: { data: buf, mime: file.mimetype } }, meta);
    await logAi(c, id, meta, 'import_image');
    if (!ai || (!ai.days.some((d) => d.exercises.length) && !ai.workouts.some((w) => w.exercises.length))) {
      return fail('IMPORT_EMPTY', 'Не нашли на картинке упражнений — попробуйте другое фото или вставьте текстом');
    }
    const clean = clip(ai);
    return ok<ImportParseResult>({ parsed: clean, matches: await matchAll(clean), via: 'ai' });
  });

  // своя программа → черновик в обычный предпросмотр; сохраняет тот же PUT /program
  app.post('/clients/:id/import/program', { bodyLimit: 300 * 1024 }, async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    // программу клиента ведёт тренер (или сам занимающийся — он владелец своего пространства)
    if (!isCoach(c)) return fail('FORBIDDEN', 'программу переносит тренер');
    const { id } = req.params as { id: string };
    const body = parse(ImportProgramRequestSchema, req.body);
    if (!body) return BAD();
    const client = await prisma.client.findFirst({ where: { id, tenantId: c.tenantId }, select: { id: true, experienceLevel: true } });
    if (!client) return fail('CLIENT_NOT_FOUND', 'not found');
    const rows = await exerciseIndex();
    const byId = new Map(rows.map((r) => [r.id, r]));
    const unknown = body.days.flatMap((d) => d.exercises).find((e) => !byId.has(e.exerciseId));
    if (unknown) return fail('EXERCISE_NOT_FOUND', 'упражнение не найдено в базе');
    const musclesOf = (eid: string) => {
      const r = byId.get(eid);
      return r ? { primary: r.primary, secondary: r.secondary } : null;
    };
    // роль — по движению: первые многосуставные с весом — база, остальные многосуставные —
    // второстепенные, изоляция — подсобка, пресс — кор. От роли — отдых и подписи
    const days: ImportProgramDay[] = body.days.map((d) => {
      let mains = 0;
      const exercises = d.exercises.map((e) => {
        const r = byId.get(e.exerciseId)!;
        const core = r.primary.length > 0 && r.primary.every((m) => m === 'abs' || m === 'obliques');
        const compound = !core && isCompoundMovement({ movementType: r.movementType, primaryMuscles: r.primary, secondaryMuscles: r.secondary });
        const role = core ? 'core' as const : compound && e.weightKg != null && mains < 2 ? (mains++, 'main' as const) : compound ? 'secondary' as const : 'accessory' as const;
        return {
          exerciseId: e.exerciseId, name: r.nameRu, mediaId: r.mediaId, role, sets: e.sets,
          repsMin: e.repsMin, repsMax: e.repsMax ?? e.repsMin, weightKg: e.weightKg, seconds: e.seconds, restSeconds: e.restSeconds, note: e.note,
        };
      });
      return { title: d.title, focus: [], week: d.week, exercises };
    });
    const described = describeDays(days.map((d) => ({ exercises: d.exercises })), musclesOf);
    days.forEach((d, i) => { d.focus = described[i]!.focus; });
    const level = levelOf(client.experienceLevel);
    const weeks = buildImportedProgram(days, { weeks: body.weeks, mode: body.mode, level });
    const perWeek = weeks[0]?.days.length ?? days.length;
    const draft: ProgramDraft = {
      templateKey: 'import_v1',
      title: (body.title?.trim() || 'Своя программа').slice(0, 60),
      weeks,
      meta: {
        weeks: weeks.length,
        daysPerWeek: perWeek,
        source: 'import',
        level,
        explanation: body.mode === 'progressive'
          ? 'Упражнения, подходы и повторы — из вашей программы. Нагрузка идёт волной: вес из источника — рабочая неделя, вход чуть легче, интенсив тяжелее, разгрузка — меньше подходов; неделя за неделей вес растёт.'
          : 'Перенесено как в источнике: упражнения, подходы, повторы и веса — ваши. Веса можно править в днях программы.',
        warnings: [],
      },
    };
    return ok(draft);
  });

  // история: завершённые тренировки по датам — для прогресса, рекордов и силовых
  app.post('/clients/:id/import/history', { bodyLimit: 2 * 1024 * 1024 }, async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    const { id } = req.params as { id: string };
    // клиент переносит свой дневник сам — заслон /clients/:id пускает только к своей карточке
    if (!(await canAccessClient(c, id))) return fail('FORBIDDEN', 'нет доступа к другому клиенту');
    const body = parse(ImportHistoryRequestSchema, req.body);
    if (!body) return BAD();
    const client = await prisma.client.findFirst({ where: { id, tenantId: c.tenantId }, select: { id: true, coachId: true } });
    if (!client) return fail('CLIENT_NOT_FOUND', 'not found');
    const rows = await exerciseIndex();
    const known = new Set(rows.map((r) => r.id));
    if (body.workouts.some((w) => w.exercises.some((e) => !known.has(e.exerciseId)))) return fail('EXERCISE_NOT_FOUND', 'упражнение не найдено в базе');

    const today = new Date().toISOString().slice(0, 10);
    // повторный перенос того же дневника не задваивает: та же дата и название — пропускаем
    const dates = [...new Set(body.workouts.map((w) => w.date ?? today))];
    const existing = await prisma.workout.findMany({
      where: { tenantId: c.tenantId, clientId: id, source: 'import', completedAt: { gte: new Date(`${dates.sort()[0]}T00:00:00Z`) } },
      select: { id: true, title: true, completedAt: true, programWeek: true, programDay: true },
    });
    const seen = new Set(existing.map((w) => `${w.completedAt?.toISOString().slice(0, 10)}|${w.title}`));
    const byKey = new Map(existing.map((w) => [`${w.completedAt?.toISOString().slice(0, 10)}|${w.title}`, w]));
    // повторный перенос с днями программы — проставить их уже перенесённым тренировкам
    const relink: Array<{ id: string; programWeek: number; programDay: number }> = [];
    const workouts: Array<{ id: string; tenantId: string; clientId: string; coachId: string; status: string; mode: string; source: string; title: string; startedAt: Date; completedAt: Date; programWeek: number | null; programDay: number | null }> = [];
    const exercises: Array<{ id: string; tenantId: string; workoutId: string; exerciseId: string; orderIndex: number; restSeconds: number }> = [];
    const sets: Array<{ tenantId: string; workoutExerciseId: string; setIndex: number; plannedWeightKg: number | null; plannedReps: number | null; actualWeightKg: number | null; actualReps: number | null; completed: boolean }> = [];
    let skipped = 0;
    for (const w of body.workouts) {
      const date = w.date && w.date <= today ? w.date : today;
      if (seen.has(`${date}|${w.title}`)) {
        const old = byKey.get(`${date}|${w.title}`);
        if (old && w.programWeek && w.programDay && (old.programWeek !== w.programWeek || old.programDay !== w.programDay)) {
          relink.push({ id: old.id, programWeek: w.programWeek, programDay: w.programDay });
        }
        skipped += 1;
        continue;
      }
      seen.add(`${date}|${w.title}`);
      // полдень UTC — дата не съезжает ни в каком часовом поясе
      const completedAt = new Date(`${date}T12:00:00Z`);
      const wid = randomUUID();
      workouts.push({
        id: wid, tenantId: c.tenantId, clientId: id, coachId: client.coachId, status: 'completed', mode: 'online', source: 'import', title: w.title,
        startedAt: new Date(completedAt.getTime() - 60 * 60_000), completedAt,
        programWeek: w.programWeek ?? null, programDay: w.programDay ?? null,
      });
      w.exercises.forEach((e, i) => {
        const weId = randomUUID();
        exercises.push({ id: weId, tenantId: c.tenantId, workoutId: wid, exerciseId: e.exerciseId, orderIndex: i + 1, restSeconds: 90 });
        e.sets.forEach((s, j) => {
          // упражнение на время — секунды в повторах, как и в обычных тренировках (планка)
          const reps = s.seconds != null && (s.reps == null || s.reps === 0) ? s.seconds : s.reps;
          sets.push({ tenantId: c.tenantId, workoutExerciseId: weId, setIndex: j + 1, plannedWeightKg: s.weightKg, plannedReps: reps, actualWeightKg: s.weightKg, actualReps: reps, completed: true });
        });
      });
    }
    if (workouts.length) {
      await prisma.$transaction([
        prisma.workout.createMany({ data: workouts }),
        prisma.workoutExercise.createMany({ data: exercises }),
        prisma.workoutSet.createMany({ data: sets }),
      ]);
    }
    if (relink.length) {
      await prisma.$transaction(relink.map((r) => prisma.workout.updateMany({
        where: { id: r.id, tenantId: c.tenantId, clientId: id, source: 'import' },
        data: { programWeek: r.programWeek, programDay: r.programDay },
      })));
    }
    // тренировки с днями программы сдвинули «сделанное» — расписание продолжаем с первого несделанного
    if (body.workouts.some((w) => w.programWeek && w.programDay)) await relayoutSchedule(c.tenantId, id);
    const created = workouts.map((w) => w.completedAt.toISOString().slice(0, 10)).sort();
    return ok({ created: workouts.length, skipped, relinked: relink.length, from: created[0] ?? null, to: created[created.length - 1] ?? null });
  });
}
