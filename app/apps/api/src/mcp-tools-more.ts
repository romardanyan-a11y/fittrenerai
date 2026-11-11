import crypto from 'node:crypto';
import { z } from 'zod';
import { prisma } from '@fit/db';
import type { ProgramWeek } from '@fit/shared';
import { BOOK_PROGRAMS, MATERIALS, PROGRAM_TEMPLATES } from '@fit/shared/data';
import { ToolError, tool, compact, qs, localStamp, ensureAccess, kg, clientId, DATE, type Cx, type Tool } from './mcp-kit.js';
import { localDate } from './time.js';

/**
 * Вторая пачка инструментов Setly в Claude (владелец 11.11.2026: «расширить инструменты»):
 * программа целиком, клиенты, тело, тренировки, питание и привычки, деньги, отчёты, материалы.
 *
 * Как и первая пачка (mcp.ts) — через ручки приложения с токеном человека. Не даём: удаление
 * клиента и аккаунта, отмену оплат — одна ошибка ИИ там стоит слишком дорого.
 */

const id = (s: string) => encodeURIComponent(s);
const LIFTS = z.object({
  bench: z.number().min(10).max(500).nullable().optional(),
  squat: z.number().min(10).max(500).nullable().optional(),
  deadlift: z.number().min(10).max(500).nullable().optional(),
  ohp: z.number().min(10).max(500).nullable().optional(),
  row: z.number().min(10).max(500).nullable().optional(),
}).describe('максимум на раз, кг: жим лёжа, присед, становая, жим стоя, тяга');
const WEEKDAYS = z.array(z.number().int().min(0).max(6)).min(1).max(7).describe('дни недели: 0 — вс, 1 — пн … 6 — сб');
const HHMM = z.string().regex(/^\d{2}:\d{2}$/);

/* ---------- черновики программ ИИ: Claude показывает, тренер соглашается, сохраняем тот же ---------- */
type Draft = { userId: string; clientId: string; body: unknown; exp: number };
const drafts = new Map<string, Draft>();
const DRAFT_TTL = 60 * 60_000;
export function keepDraft(cx: Cx, client: string, body: unknown): string {
  const now = Date.now();
  for (const [k, d] of drafts) if (d.exp < now) drafts.delete(k);
  const key = crypto.randomBytes(9).toString('base64url');
  drafts.set(key, { userId: cx.c.userId, clientId: client, body, exp: now + DRAFT_TTL });
  return key;
}

type DraftBody = { title: string; weeks: ProgramWeek[]; meta?: { explanation?: string } & Record<string, unknown> };
const draftView = (d: DraftBody) => ({
  title: d.title,
  weeks: d.weeks.length,
  explanation: d.meta?.explanation,
  firstWeek: d.weeks[0]?.days.map((day, i) => ({
    day: i + 1, title: day.title,
    exercises: day.exercises.map((e) => `${e.name} — ${e.sets} × ${e.repsMin && e.repsMax ? `${e.repsMin}–${e.repsMax}` : e.reps}${e.weightKg != null ? ` · ${kg(e.weightKg)} кг` : ''}`),
  })),
  phases: d.weeks.map((w) => `${w.week}: ${w.label}`),
});

export const MORE_TOOLS: Tool[] = [
  /* -------------------------------- программа целиком -------------------------------- */
  tool({
    name: 'program_catalog',
    title: 'Каталог программ',
    description: 'Готовые программы: шаблоны Setly, программы из книги «РОСТ» и сохранённые шаблоны тренера. Ключи и id — для program_create.',
    readOnly: true,
    input: z.object({}),
    run: async (_a, { api }) => {
      const saved = await api<Array<Record<string, unknown>>>('GET', '/program-templates').catch(() => []);
      return compact({
        templates: PROGRAM_TEMPLATES.map((t) => ({ key: t.key, title: t.title, goal: t.goal, daysPerWeek: t.daysPerWeek, where: t.environment, about: t.description })),
        book: BOOK_PROGRAMS.map((b) => ({ key: b.key, title: b.title, who: b.who, daysPerWeek: b.daysPerWeek, weeks: b.weeks })),
        saved: saved.map((s) => ({ id: s.id, title: s.title, weeks: s.weeks, daysPerWeek: s.daysPerWeek })),
      });
    },
  }),
  tool({
    name: 'program_create',
    title: 'Новая программа из готовой',
    description: 'Поставить клиенту готовую программу ВМЕСТО текущей (старая удаляется, расписание переносится): source "template" — шаблон Setly (key), "book" — книга «РОСТ» (key, веса от силовых lifts), "saved" — сохранённый шаблон тренера (id). Веса подстраиваются под клиента. Перед вызовом переспроси тренера.',
    destructive: true,
    input: z.object({
      clientId,
      source: z.enum(['template', 'book', 'saved']),
      key: z.string().min(1).max(64).describe('key или id из program_catalog'),
      lifts: LIFTS.optional(),
    }),
    run: async (a, { api, c }) => {
      await ensureAccess(c, a.clientId);
      const path = `/clients/${id(a.clientId)}/program`;
      let saved: { title: string; weeks: ProgramWeek[] };
      if (a.source === 'template') saved = await api('POST', path, { templateKey: a.key });
      else if (a.source === 'saved') saved = await api('POST', `${path}/from-template`, { templateId: a.key });
      else {
        const draft = await api<Record<string, unknown>>('POST', `${path}/book`, { key: a.key, ...(a.lifts ? { baselines: a.lifts } : {}) });
        saved = await api('PUT', path, draft);
      }
      return compact({ ok: true, ...draftView(saved) });
    },
  }),
  tool({
    name: 'program_generate',
    title: 'Составить программу ИИ',
    description: 'Составить программу ИИ Setly по параметрам (15–40 секунд, тратит лимит ИИ тренера). Возвращает ЧЕРНОВИК с draftId — ничего не меняет. Покажи тренеру первую неделю, после согласия — program_save_draft. Учитывает травмы и ограничения клиента.',
    input: z.object({
      clientId,
      weeks: z.number().int().min(1).max(16),
      daysPerWeek: z.number().int().min(1).max(6),
      minutesPerSession: z.number().int().min(20).max(150).optional(),
      split: z.enum(['auto', 'fullbody', 'upperlower', 'ppl', 'bodypart']).optional(),
      focus: z.array(z.string().max(40)).max(8).optional().describe('например ["Ягодицы", "Спина"]'),
      equipment: z.array(z.string().max(40)).max(12).optional(),
      effort: z.enum(['easy', 'standard', 'hard']).optional(),
      weekdays: WEEKDAYS.optional(),
      favoriteExerciseIds: z.array(z.string()).max(5).optional(),
      avoidExerciseIds: z.array(z.string()).max(10).optional(),
      lifts: LIFTS.optional(),
      note: z.string().max(1000).optional().describe('пожелания словами'),
    }),
    run: async (a, cx) => {
      await ensureAccess(cx.c, a.clientId);
      const { clientId: cid, lifts, ...rest } = a;
      const draft = await cx.api<DraftBody>('POST', `/clients/${id(cid)}/program/ai`, { ...rest, baselines: lifts ?? {} });
      return compact({ draftId: keepDraft(cx, cid, draft), ...draftView(draft), hint: 'Черновик живёт час. Сохранить — program_save_draft.' });
    },
  }),
  tool({
    name: 'program_save_draft',
    title: 'Сохранить черновик программы',
    description: 'Сохранить черновик из program_generate как программу клиента ВМЕСТО текущей (расписание переносится).',
    destructive: true,
    input: z.object({ draftId: z.string().min(4).max(40) }),
    run: async (a, { api, c }) => {
      const d = drafts.get(a.draftId);
      if (!d || d.userId !== c.userId || d.exp < Date.now()) throw new ToolError('Черновик не найден или устарел — составь заново');
      await ensureAccess(c, d.clientId);
      const saved = await api<DraftBody>('PUT', `/clients/${id(d.clientId)}/program`, d.body);
      drafts.delete(a.draftId);
      return compact({ ok: true, title: saved.title, weeks: saved.weeks.length });
    },
  }),
  tool({
    name: 'program_adapt',
    title: 'Подстроить программу',
    description: 'Подстроить программу под дни, когда клиент может ходить: какие дни «по желанию», время. Дни расставляются, чтобы одни мышцы не шли подряд; веса сверяются с последними тренировками. apply: false — только показать, что изменится (сначала всегда так); true — применить (будущие записи программы пересоздаются).',
    input: z.object({
      clientId,
      weekdays: WEEKDAYS,
      optionalDays: z.array(z.number().int().min(1).max(7)).max(6).describe('номера дней программы «по желанию», можно пусто'),
      time: HHMM.optional(),
      acceptWeights: z.array(z.string()).max(200).optional().describe('exerciseId, у которых принять новый вес; без списка — все'),
      apply: z.boolean(),
    }),
    run: async (a, { api, c, tz }) => {
      await ensureAccess(c, a.clientId);
      const body = { weekdays: a.weekdays, optionalDays: a.optionalDays, time: a.time, tz, ...(a.acceptWeights ? { weights: a.acceptWeights } : {}) };
      const base = `/clients/${id(a.clientId)}/program/adapt`;
      if (!a.apply) return compact(await api('POST', `${base}/preview`, body));
      const r = await api<{ first?: string }>('POST', `${base}/apply`, body);
      return { ok: true, firstSession: localStamp(r.first, tz) };
    },
  }),
  tool({
    name: 'program_schedule',
    title: 'Расписание программы',
    description: 'Поставить программу в расписание: дни недели, время, с какой даты (записи создаются на все тренировки программы). clear: true — убрать будущие записи программы. mode "coach" — очно с тренером, "self" — клиент сам.',
    input: z.object({
      clientId,
      weekdays: WEEKDAYS.optional(),
      time: HHMM.optional(),
      startDate: DATE.optional().describe('по умолчанию сегодня'),
      mode: z.enum(['coach', 'self']).optional(),
      restart: z.boolean().optional().describe('начать программу заново с 1-й недели'),
      clear: z.boolean().optional(),
    }),
    run: async (a, { api, c, tz }) => {
      await ensureAccess(c, a.clientId);
      const path = `/clients/${id(a.clientId)}/program/schedule`;
      if (a.clear) return compact(await api('DELETE', path));
      if (!a.weekdays || !a.time) throw new ToolError('Нужны weekdays и time (или clear: true)');
      const r = await api<{ created: number; removed: number; first?: string; last?: string }>('PUT', path, {
        weekdays: a.weekdays, time: a.time, mode: a.mode ?? 'coach', startDate: a.startDate ?? localDate(new Date(), tz), tz, ...(a.restart ? { restart: true } : {}),
      });
      return { created: r.created, removed: r.removed, first: localStamp(r.first, tz), last: localStamp(r.last, tz) };
    },
  }),
  tool({
    name: 'program_copy',
    title: 'Копировать программу',
    description: 'Дать другому клиенту такую же программу (его текущая заменяется). Или сохранить программу клиента шаблоном тренера (saveAsTemplate).',
    input: z.object({
      fromClientId: clientId,
      toClientId: z.string().min(1).max(64).optional(),
      saveAsTemplate: z.string().min(1).max(60).optional().describe('название шаблона'),
    }),
    run: async (a, { api, c }) => {
      await ensureAccess(c, a.fromClientId);
      const path = `/clients/${id(a.fromClientId)}/program`;
      if (a.saveAsTemplate) return compact(await api('POST', `${path}/save-template`, { title: a.saveAsTemplate }));
      if (!a.toClientId) throw new ToolError('Укажи toClientId или saveAsTemplate');
      await ensureAccess(c, a.toClientId);
      return compact(await api('POST', `${path}/copy-to`, { clientId: a.toClientId }));
    },
  }),

  /* -------------------------------------- клиенты -------------------------------------- */
  tool({
    name: 'client_create',
    title: 'Новый клиент',
    description: 'Завести клиента и получить личную ссылку-приглашение в Telegram (по ней он подключится к этой карточке). Учитывает лимит клиентов тарифа.',
    input: z.object({
      fullName: z.string().min(1).max(120),
      sex: z.enum(['male', 'female']).optional(),
      experienceLevel: z.enum(['beginner', 'intermediate', 'advanced']).optional(),
      primaryGoal: z.string().max(200).optional(),
      currentWeightKg: z.number().min(20).max(400).optional(),
      heightCm: z.number().min(80).max(260).optional(),
      birthDate: DATE.optional(),
      environment: z.enum(['home', 'studio', 'gym']).optional(),
      notes: z.string().max(2000).optional(),
    }),
    run: async (a, { api }) => {
      const { heightCm, birthDate, ...base } = a;
      const created = await api<{ id: string; fullName: string }>('POST', '/clients', base);
      // рост и дату рождения создание пропускает — дописываем правкой
      if (heightCm || birthDate) await api('PATCH', `/clients/${id(created.id)}`, { heightCm, birthDate });
      const invite = await api<{ deeplink?: string }>('GET', `/clients/${id(created.id)}/invite`).catch(() => null);
      return compact({ id: created.id, name: created.fullName, inviteLink: invite?.deeplink });
    },
  }),
  tool({
    name: 'client_update',
    title: 'Изменить карточку клиента',
    description: 'Поменять цель, вес, рост, уровень, место занятий, пол, дату рождения, имя или заметку в карточке клиента. Можно также получить личную ссылку-приглашение (inviteLink: true).',
    input: z.object({
      clientId,
      fullName: z.string().min(1).max(120).optional(),
      sex: z.enum(['male', 'female']).optional(),
      experienceLevel: z.enum(['beginner', 'intermediate', 'advanced']).optional(),
      primaryGoal: z.string().max(200).optional(),
      currentWeightKg: z.number().min(20).max(400).optional(),
      heightCm: z.number().min(80).max(260).optional(),
      birthDate: DATE.optional(),
      environment: z.enum(['home', 'studio', 'gym']).optional(),
      notes: z.string().max(2000).optional(),
      inviteLink: z.boolean().optional(),
    }),
    run: async (a, { api, c }) => {
      await ensureAccess(c, a.clientId);
      const { clientId: cid, inviteLink, ...patch } = a;
      const out: Record<string, unknown> = {};
      if (Object.values(patch).some((v) => v !== undefined)) out.card = await api('PATCH', `/clients/${id(cid)}`, patch);
      if (inviteLink) out.invite = await api('GET', `/clients/${id(cid)}/invite`);
      if (!Object.keys(out).length) throw new ToolError('Нечего менять');
      return compact(out);
    },
  }),
  tool({
    name: 'client_constraints',
    title: 'Травмы и ограничения',
    description: 'Добавить или снять ограничение клиента: травма, упражнение, которое нельзя, предпочтение. ИИ-программы и замены их учитывают. Список — в client_overview.',
    input: z.object({
      clientId,
      add: z.object({
        type: z.enum(['injury', 'avoid_exercise', 'preference', 'limitation', 'note']),
        bodyPart: z.string().max(60).optional(),
        description: z.string().min(1).max(300),
        severity: z.string().max(30).optional(),
      }).optional(),
      removeId: z.string().max(64).optional().describe('id ограничения из client_overview'),
    }),
    run: async (a, { api, c }) => {
      await ensureAccess(c, a.clientId);
      if (a.removeId) {
        const own = await prisma.clientConstraint.findFirst({ where: { id: a.removeId, clientId: a.clientId, tenantId: c.tenantId }, select: { id: true } });
        if (!own) throw new ToolError('Нет такого ограничения у этого клиента');
        await api('DELETE', `/constraints/${id(a.removeId)}`);
      }
      if (a.add) await api('POST', `/clients/${id(a.clientId)}/constraints`, a.add);
      if (!a.add && !a.removeId) throw new ToolError('Укажи add или removeId');
      return compact(await api('GET', `/clients/${id(a.clientId)}/constraints`));
    },
  }),
  tool({
    name: 'client_notes',
    title: 'Заметки о клиенте',
    description: 'Заметки тренера о клиенте. Без text — прочитать последние. С text — добавить: toClient: false — только для себя, true — клиент получит её сообщением в Telegram.',
    input: z.object({ clientId, text: z.string().min(1).max(2000).optional(), toClient: z.boolean().optional() }),
    run: async (a, { api, c, tz }) => {
      await ensureAccess(c, a.clientId);
      const path = `/clients/${id(a.clientId)}/notes`;
      if (a.text) return compact(await api('POST', path, { text: a.text, toClient: a.toClient ?? false }));
      const rows = await api<Array<{ text: string; toClient: boolean; createdAt: string }>>('GET', path);
      return rows.slice(0, 30).map((n) => compact({ text: n.text, toClient: n.toClient || undefined, at: localStamp(n.createdAt, tz) }));
    },
  }),
  tool({
    name: 'client_pause',
    title: 'Пауза',
    description: 'Поставить клиента на паузу (болеет, травма, отпуск) на N дней — серия не сгорает, напоминания не идут. end: true — снять паузу.',
    input: z.object({ clientId, reason: z.enum(['sick', 'injury', 'vacation']).optional(), days: z.number().int().min(1).max(60).optional(), end: z.boolean().optional() }),
    run: async (a, { api, c }) => {
      await ensureAccess(c, a.clientId);
      const path = `/clients/${id(a.clientId)}/pause`;
      if (a.end) return compact(await api('DELETE', path));
      if (!a.reason || !a.days) throw new ToolError('Нужны reason и days (или end: true)');
      return compact(await api('PUT', path, { reason: a.reason, days: a.days }));
    },
  }),

  /* ---------------------------------------- тело ---------------------------------------- */
  tool({
    name: 'body_get',
    title: 'Вес, замеры и сила',
    description: 'Вес тела и обхваты по датам, силовые (максимум на раз по базовым упражнениям) и рост главных упражнений за полгода.',
    readOnly: true,
    input: z.object({ clientId }),
    run: async (a, { api, c }) => {
      await ensureAccess(c, a.clientId);
      const base = `/clients/${id(a.clientId)}`;
      const [measurements, strength, lifts] = await Promise.all([
        api<unknown[]>('GET', `${base}/measurements`),
        api('GET', `${base}/strength`).catch(() => null),
        api('GET', `${base}/lifts`).catch(() => null),
      ]);
      return compact({ measurements: measurements.slice(0, 20), strength, lifts });
    },
  }),
  tool({
    name: 'body_log',
    title: 'Записать вес и замеры',
    description: 'Записать вес тела и (или) обхваты: грудь, талия, рука, бедро. Вес обновит карточку клиента.',
    input: z.object({
      clientId,
      date: DATE.optional(),
      weightKg: z.number().min(20).max(400).optional(),
      chestCm: z.number().min(30).max(250).optional(),
      waistCm: z.number().min(30).max(250).optional(),
      armCm: z.number().min(10).max(100).optional(),
      thighCm: z.number().min(20).max(150).optional(),
    }),
    run: async (a, { api, c }) => {
      await ensureAccess(c, a.clientId);
      const { clientId: cid, date, ...m } = a;
      if (!Object.values(m).some((v) => v !== undefined)) throw new ToolError('Нечего записать');
      const list = await api<unknown[]>('POST', `/clients/${id(cid)}/measurements`, { ...m, ...(date ? { measuredAt: date } : {}) });
      return compact({ ok: true, latest: list.slice(0, 3) });
    },
  }),
  tool({
    name: 'checkin_log',
    title: 'Самочувствие',
    description: 'Отметить самочувствие за сегодня: сон, мышцы (крепатура: 1 — болят сильно, 5 — свежие), энергия — от 1 до 5. Веса тренировки подстроятся.',
    input: z.object({
      clientId,
      sleep: z.number().int().min(1).max(5),
      muscles: z.number().int().min(1).max(5),
      energy: z.number().int().min(1).max(5),
      note: z.string().max(300).optional(),
    }),
    run: async (a, { api, c }) => {
      await ensureAccess(c, a.clientId);
      return compact(await api('POST', `/clients/${id(a.clientId)}/checkin`, { sleepQuality: a.sleep, soreness: a.muscles, energy: a.energy, note: a.note }));
    },
  }),

  /* ------------------------------------- тренировки ------------------------------------- */
  tool({
    name: 'workout_get',
    title: 'Тренировка подробно',
    description: 'Одна тренировка целиком (id из workouts_history): упражнения, каждый подход с id, план и факт, «в прошлый раз». Нужна перед workout_fix_set.',
    readOnly: true,
    input: z.object({ workoutId: z.string().min(1).max(64) }),
    run: async (a, { api, tz }) => {
      const w = await api<Record<string, unknown> & { exercises: Array<Record<string, unknown> & { sets: Array<Record<string, unknown>> }> }>('GET', `/workouts/${id(a.workoutId)}`);
      return compact({
        id: w.id, title: w.title, status: w.status, startedAt: localStamp(w.startedAt as string, tz), completedAt: localStamp(w.completedAt as string, tz),
        note: w.note, program: w.programWeek ? `неделя ${w.programWeek}, день ${w.programDay}` : null,
        exercises: w.exercises.map((e) => ({
          name: e.name, exerciseId: e.exerciseId, note: e.note,
          prev: e.prev,
          sets: e.sets.map((s) => ({
            setId: s.id, n: s.setIndex, warmup: s.setType === 'warmup' || undefined, done: s.done,
            fact: `${kg(Number(s.weight ?? 0))} × ${s.reps ?? 0}`, rpe: s.rpe,
            plan: s.plannedReps != null ? `${s.plannedWeight != null ? kg(Number(s.plannedWeight)) : '—'} × ${s.plannedReps}` : undefined,
            note: s.note,
          })),
        })),
      });
    },
  }),
  tool({
    name: 'workout_fix_set',
    title: 'Исправить подход',
    description: 'Исправить один подход в тренировке (опечатка в весе, повторах, забытая галочка). setId — из workout_get. Остальные подходы не трогаются; тренировка помечается «исправлена после завершения».',
    input: z.object({
      workoutId: z.string().min(1).max(64),
      setId: z.string().min(1).max(64),
      weightKg: z.number().min(0).max(1000).optional(),
      reps: z.number().int().min(0).max(3600).optional(),
      rpe: z.number().min(1).max(10).nullable().optional(),
      done: z.boolean().optional(),
    }),
    run: async (a, { api }) => {
      type S = { id: string; setIndex: number; weight: number | null; reps: number | null; rpe: number | null; done: boolean; note: string | null; setType: string | null };
      type E = { id: string; exerciseId: string; orderIndex: number; sets: S[] };
      const w = await api<{ status: string; exercises: E[] }>('GET', `/workouts/${id(a.workoutId)}`);
      if (w.status !== 'completed') throw new ToolError('Править можно только завершённую тренировку — идущую клиент ведёт сам');
      const ex = w.exercises.find((e) => e.sets.some((s) => s.id === a.setId));
      const set = ex?.sets.find((s) => s.id === a.setId);
      if (!ex || !set) throw new ToolError('Нет такого подхода — посмотри workout_get');
      const next = {
        id: set.id, setIndex: set.setIndex,
        weight: a.weightKg ?? Number(set.weight ?? 0), reps: a.reps ?? set.reps ?? 0,
        rpe: a.rpe !== undefined ? a.rpe : set.rpe, done: a.done ?? set.done,
        ...(set.note ? { note: set.note } : {}), ...(set.setType ? { setType: set.setType } : {}),
      };
      // только этот подход (touched): сервер не трогает остальное и ничего не удаляет
      await api('PATCH', `/workouts/${id(a.workoutId)}`, {
        touched: [set.id],
        exercises: [{ id: ex.id, exerciseId: ex.exerciseId, orderIndex: ex.orderIndex, sets: [next] }],
      });
      return { ok: true, set: `${kg(next.weight)} × ${next.reps}${next.done ? '' : ' (не сделан)'}` };
    },
  }),
  tool({
    name: 'workout_comment',
    title: 'Комментарий к тренировке',
    description: 'Оставить клиенту комментарий тренера к завершённой тренировке (придёт в Telegram) и (или) реакцию 👏 🔥 💪.',
    input: z.object({ workoutId: z.string().min(1).max(64), text: z.string().trim().min(1).max(500).optional(), reaction: z.enum(['👏', '🔥', '💪']).optional() }),
    run: async (a, { api }) => {
      if (!a.text && !a.reaction) throw new ToolError('Укажи text или reaction');
      const out: Record<string, unknown> = {};
      if (a.reaction) out.reaction = await api('POST', `/workouts/${id(a.workoutId)}/react`, { reaction: a.reaction });
      if (a.text) out.comment = await api('POST', `/workouts/${id(a.workoutId)}/comment`, { text: a.text });
      return compact(out);
    },
  }),

  /* ---------------------------------- питание и привычки ---------------------------------- */
  tool({
    name: 'nutrition_plan_set',
    title: 'План питания',
    description: 'Записать клиенту план питания: КБЖУ на день и приёмы пищи с продуктами (заменяет прежний). applyTargets: true — числа плана станут нормами дневника. send: true — отправить план клиенту в Telegram. Составь план сам по анкете и нормам (nutrition_get) и покажи до записи.',
    input: z.object({
      clientId,
      targetKcal: z.number().int().min(800).max(6000),
      protein: z.number().int().min(20).max(400),
      fat: z.number().int().min(10).max(300),
      carbs: z.number().int().min(0).max(900),
      goal: z.string().max(40).describe('например «похудение»'),
      meals: z.array(z.object({
        name: z.string().min(1).max(40),
        time: z.string().max(10).describe('«8:00»'),
        kcal: z.number().int().min(0).max(3000),
        protein: z.number().int().min(0).max(300),
        fat: z.number().int().min(0).max(300),
        carbs: z.number().int().min(0).max(500),
        items: z.array(z.string().min(1).max(120)).max(12).describe('«овсянка 60 г»'),
      })).min(1).max(8),
      notes: z.string().max(600).optional(),
      applyTargets: z.boolean().optional(),
      send: z.boolean().optional(),
    }),
    run: async (a, { api, c }) => {
      await ensureAccess(c, a.clientId);
      const { clientId: cid, applyTargets, send, ...plan } = a;
      const base = `/clients/${id(cid)}/nutrition/plan`;
      await api('PUT', base, { plan, ...(applyTargets !== undefined ? { applyTargets } : {}) });
      const sent = send ? await api<{ sent: boolean }>('POST', `${base}/send`).then((r) => r.sent, (e: Error) => `не отправлен: ${e.message}`) : undefined;
      return compact({ ok: true, sent });
    },
  }),
  tool({
    name: 'habits_get',
    title: 'Привычки',
    description: 'Привычки клиента: какие включены и что отмечено за 4 недели (сон, белок, вода, шаги, без алкоголя, креатин, свои).',
    readOnly: true,
    input: z.object({ clientId }),
    run: async (a, { api, c }) => {
      await ensureAccess(c, a.clientId);
      return compact(await api('GET', `/clients/${id(a.clientId)}/habits`));
    },
  }),
  tool({
    name: 'habit_mark',
    title: 'Отметить привычку',
    description: 'Отметить или снять привычку за сегодня или вчера (habitId из habits_get: sleep, protein, water, steps, noalc, creatine, caffeine или custom_*). Для воды можно сразу число стаканов (waterGlasses).',
    input: z.object({ clientId, habitId: z.string().max(40).optional(), on: z.boolean().optional(), date: DATE.optional(), waterGlasses: z.number().int().min(0).max(30).optional() }),
    run: async (a, { api, c }) => {
      await ensureAccess(c, a.clientId);
      const base = `/clients/${id(a.clientId)}`;
      if (a.waterGlasses !== undefined) return compact(await api('PUT', `${base}/water`, { glasses: a.waterGlasses, ...(a.date ? { date: a.date } : {}) }));
      if (!a.habitId || a.on === undefined) throw new ToolError('Нужны habitId и on (или waterGlasses)');
      return compact(await api('POST', `${base}/habits/toggle`, { habitId: a.habitId, on: a.on, ...(a.date ? { date: a.date } : {}) }));
    },
  }),

  /* ----------------------------------------- деньги ----------------------------------------- */
  tool({
    name: 'money_month',
    title: 'Мой бизнес',
    description: 'Деньги и занятия за месяц: выручка (проданные пакеты), активные пакеты, занятий в этом и прошлом месяце, кончающиеся пакеты, кто под риском уйти, у кого кончается программа.',
    readOnly: true,
    input: z.object({}),
    run: async (_a, { api }) => compact(await api('GET', '/analytics/coach')),
  }),
  tool({
    name: 'packages_get',
    title: 'Пакеты клиента',
    description: 'Пакеты занятий и абонементы клиента (сколько осталось, до какого числа) и последние счета.',
    readOnly: true,
    input: z.object({ clientId }),
    run: async (a, { api, c, tz }) => {
      await ensureAccess(c, a.clientId);
      const [packages, invoices] = await Promise.all([
        api<Array<Record<string, unknown>>>('GET', `/clients/${id(a.clientId)}/packages`),
        api<Array<Record<string, unknown>>>('GET', `/clients/${id(a.clientId)}/invoices`).catch(() => []),
      ]);
      return compact({
        packages: packages.map((p) => ({ ...p, purchasedAt: localStamp(p.purchasedAt as string, tz), clientId: undefined })),
        invoices: invoices.map((i) => ({ ...i, createdAt: localStamp(i.createdAt as string, tz), clientId: undefined })),
      });
    },
  }),
  tool({
    name: 'package_sell',
    title: 'Продать пакет',
    description: 'Записать проданный пакет занятий (totalSessions) или абонемент на срок (periodMonths / periodDays) — текущий активный уходит в архив. invoice: true — вместо записи отправить клиенту счёт в Telegram с кнопкой «Я оплатил» (нужны реквизиты в настройках тренера).',
    input: z.object({
      clientId,
      totalSessions: z.number().int().min(0).max(200).optional(),
      periodMonths: z.number().int().min(1).max(24).optional(),
      periodDays: z.number().int().min(1).max(730).optional(),
      priceRub: z.number().min(0).max(1_000_000),
      autoDeduct: z.boolean().optional().describe('списывать занятие автоматически после тренировки'),
      note: z.string().max(200).optional(),
      invoice: z.boolean().optional(),
    }),
    run: async (a, { api, c }) => {
      await ensureAccess(c, a.clientId);
      if (!a.totalSessions && !a.periodMonths && !a.periodDays) throw new ToolError('Укажи число занятий или срок');
      const { clientId: cid, invoice, autoDeduct, ...body } = a;
      const base = { ...body, totalSessions: body.totalSessions ?? 0 };
      if (invoice) return compact(await api('POST', `/clients/${id(cid)}/invoices`, base));
      return compact(await api('POST', `/clients/${id(cid)}/packages`, { ...base, ...(autoDeduct !== undefined ? { autoDeduct } : {}) }));
    },
  }),
  tool({
    name: 'package_mark',
    title: 'Отметить занятие',
    description: 'Списать одно занятие из пакета (packageId из packages_get) или вернуть последнее списанное (undo: true).',
    input: z.object({ packageId: z.string().min(1).max(64), undo: z.boolean().optional() }),
    run: async (a, { api, c }) => {
      const pkg = await prisma.clientPackage.findFirst({ where: { id: a.packageId, tenantId: c.tenantId }, select: { clientId: true } });
      if (!pkg) throw new ToolError('Нет такого пакета');
      await ensureAccess(c, pkg.clientId);
      return compact(await api('POST', `/packages/${id(a.packageId)}/mark`, { dir: a.undo ? -1 : 1 }));
    },
  }),

  /* ----------------------------------- отчёты и материалы ----------------------------------- */
  tool({
    name: 'weekly_reports',
    title: 'Отчёты за неделю',
    description: 'Еженедельные отчёты клиентов (энергия, сон, настроение, питание 1–5, вес, победы, трудности, вопрос). Без clientId — все неотвеченные за 8 дней, с clientId — последние отчёты клиента.',
    readOnly: true,
    input: z.object({ clientId: z.string().min(1).max(64).optional() }),
    run: async (a, { api, c }) => {
      if (!a.clientId) return compact(await api('GET', '/coach/weekly-reports'));
      await ensureAccess(c, a.clientId);
      return compact(await api('GET', `/clients/${id(a.clientId)}/weekly-reports`));
    },
  }),
  tool({
    name: 'weekly_report_reply',
    title: 'Ответить на отчёт',
    description: 'Ответить клиенту на недельный отчёт (reportId из weekly_reports) — ответ уйдёт в Telegram. Пиши от лица тренера, на «ты», хвали цифрой. Покажи текст до отправки.',
    input: z.object({ clientId, reportId: z.string().min(1).max(64), text: z.string().trim().min(1).max(2000) }),
    run: async (a, { api, c }) => {
      await ensureAccess(c, a.clientId);
      const r = await api<{ delivered?: unknown }>('POST', `/clients/${id(a.clientId)}/weekly-reports/${id(a.reportId)}/reply`, { text: a.text });
      return { ok: true, delivered: r.delivered };
    },
  }),
  tool({
    name: 'materials_list',
    title: 'Материалы',
    description: 'Статьи и протоколы Setly для клиентов (прогрессия, белок, сон, крепатура, разминка, дефицит, плато, разгрузка…). id — для material_send.',
    readOnly: true,
    input: z.object({}),
    run: async () => MATERIALS.map((m) => ({ id: m.id, title: m.title, category: m.category, minutes: m.minutes, lead: m.lead })),
  }),
  tool({
    name: 'material_send',
    title: 'Отправить материал',
    description: 'Отправить клиенту статью или протокол в Telegram — ссылкой или файлом PDF.',
    input: z.object({ clientId, articleId: z.string().min(1).max(80), asPdf: z.boolean().optional() }),
    run: async (a, { api, c }) => {
      await ensureAccess(c, a.clientId);
      return compact(await api('POST', `/clients/${id(a.clientId)}/articles/send`, { articleId: a.articleId, asPdf: a.asPdf ?? false }));
    },
  }),
  tool({
    name: 'broadcast',
    title: 'Рассылка',
    description: 'Отправить одно сообщение сразу нескольким клиентам в Telegram (all: true — всем активным). Необратимо: покажи текст и список получателей и дождись согласия.',
    destructive: true,
    input: z.object({ text: z.string().trim().min(1).max(2000), clientIds: z.array(z.string().max(64)).max(300).optional(), all: z.boolean().optional() }),
    run: async (a, { api, c }) => {
      let ids = a.clientIds ?? [];
      if (a.all) ids = (await prisma.client.findMany({ where: { tenantId: c.tenantId, status: 'active' }, select: { id: true } })).map((x) => x.id);
      if (!ids.length) throw new ToolError('Кому? Укажи clientIds или all: true');
      return compact(await api('POST', '/clients/broadcast', { clientIds: ids, text: a.text }));
    },
  }),
];

export const MORE_TOOL_NAMES = MORE_TOOLS.map((t) => t.name);
