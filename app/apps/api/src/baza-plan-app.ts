import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { prisma } from '@fit/db';
import type { ProgramExercise, ProgramMeta, ProgramWeek } from '@fit/shared';
import { SELF_TENANT } from '@fit/shared';
import { LEGAL } from '@fit/shared/data';
import {
  buildBenchPlan, buildBookWeeks, completeBaselines, estimate1RM, loadModelFor, r25, workingWeight,
  type Baselines, type BenchItem, type BenchPlanInput,
} from '@fit/domain';
import { ok, fail, ctx, type Ctx } from './http.js';
import { track, setSourceOnce } from './analytics.js';
import { bazaCall, restTime } from './baza-bot.js';
import { FORK_URL, appUrl, prefersFork } from './telegram-bot.js';
import { benchTier } from './baza-level.js';
import { benchInputOf, programInputOf, prices } from './baza-shop.js';
import { programFor, type RostProgramInput } from './baza-program-pdf.js';
import { mediaIdFor } from './features.js';
import { resolveStrength } from './programs.js';
import { unscheduleProgram, scheduleProgram } from './program-schedule.js';
import { localDate } from './time.js';

/**
 * План из бота @roma_baza_bot — сразу тренировкой в приложении (24.12.2026, Рома: «перейди по ссылке, и
 * тренировка ставится сразу в приложение… Захочет — останется дальше заниматься»).
 *
 * Кнопка под бесплатной неделей открывает Setly с `?plan=<заказ>`. Анкету человек уже прошёл в боте, поэтому
 * здесь ни роли, ни вопросов: один экран с первой тренировкой и согласием на сведения о здоровье, дальше —
 * подходы с полями для веса и повторов.
 *
 * Бесплатно открыта неделя 1. Остальные недели на телефон не уходят вовсе: в программе лежит одна неделя, а от
 * закрытых видны только названия дней. Оплата приходит туда же, куда и раньше (BazaPlan.paidAt), и при следующем
 * открытии приложения сервер дописывает остальные недели. Сделанное за первую неделю остаётся.
 */

type Order = Awaited<ReturnType<typeof prisma.bazaPlan.findFirstOrThrow>>;

/** Ответы анкеты на момент установки: заказ до оплаты можно переписать, а программа уже идёт. */
export type PlanSnapshot =
  | { goal: 'bench'; bench: BenchPlanInput }
  | { goal: 'mass' | 'fat'; program: RostProgramInput };

interface BazaMeta { orderId: string; snapshot: PlanSnapshot; at: string; unlockedAt?: string }
type StoredMeta = ProgramMeta & { baza?: BazaMeta };

export const PLAN_TITLE = { bench: 'Система жима', mass: 'Больше мышц', fat: 'Меньше жира' } as const;
const PAY_URL = 'https://t.me/roma_baza_bot?start=app_pay';

export function snapshotOf(o: Order): PlanSnapshot | null {
  // уровень бот пишет вместе с предложением; спросили раньше — считаем тем же правилом
  const tier = o.tier ?? (o.goal === 'bench' && o.bw && o.weight && o.reps ? benchTier({ bw: o.bw, weight: o.weight, reps: o.reps, female: o.female }) : null);
  const bench = benchInputOf({ ...o, tier });
  if (bench && o.goal === 'bench') return { goal: 'bench', bench };
  const program = programInputOf(o);
  return program ? { goal: program.goal, program } : null;
}
const sameSnapshot = (a: PlanSnapshot, b: PlanSnapshot) => {
  // имя на план не влияет: человек мог сменить его в Telegram. Ключи по алфавиту: jsonb хранит их в своём порядке
  const plain = (s: PlanSnapshot) => JSON.stringify(Object.entries(s.goal === 'bench' ? s.bench : { ...s.program, name: '' })
    .filter(([, v]) => v != null).sort(([x], [y]) => (x < y ? -1 : 1)));
  return a.goal === b.goal && plain(a) === plain(b);
};

/* ------------------------------ план → недели программы ------------------------------ */

/**
 * Упражнения «Системы жима» названы словами, в каталоге у них есть id. Вариант жима (пауза, стоп над грудью)
 * остаётся жимом лёжа, а как его делать — подсказкой `note` на экране тренировки.
 */
const BENCH_EXERCISES: Array<[RegExp, string, string?]> = [
  [/^Жим узким хватом/, 'xdb_0030', 'ex_bench_press'],
  [/^(Жим лёжа|Жим с паузой|Spoto-жим)/, 'ex_bench_press'],
  [/^Жим штанги под углом/, 'ex_incline_press'],
  [/^Жим гантелей под углом/, 'xdb_0314', 'ex_db_bench'],
  [/^Жим гантелей лёжа/, 'ex_db_bench'],
  [/^Жим гантелей сидя/, 'ex_db_shoulder_press'],
  [/^Отжимания на брусьях/, 'ex_dips'],
  [/^Отжимания узким упором/, 'xdb_0259', 'ex_pushup'],
  [/^Отжимания от пола/, 'ex_pushup'],
  [/^Французский жим/, 'ex_french_press'],
  [/^Разгибания на блоке с канатом/, 'xdb_0200', 'ex_tricep_pushdown'],
  [/^Разгибания на блоке/, 'ex_tricep_pushdown'],
  [/^Тяга гантели в наклоне/, 'ex_db_row'],
  [/^Тяга штанги в наклоне/, 'ex_barbell_row'],
  [/^Тяга верхнего блока/, 'ex_lat_pulldown'],
  [/^Тяга к лицу/, 'ex_face_pull'],
  [/^Махи гантелями в стороны/, 'ex_lat_raise'],
  [/^Наружные вращения/, 'pd_external_rotation_with_band', 'ex_face_pull'],
];
export const benchExerciseIds = (name: string): string[] =>
  (BENCH_EXERCISES.find(([re]) => re.test(name))?.slice(1).filter(Boolean) ?? []) as string[];

/** Что из названия потерялось бы в каталоге: «Жим с паузой 2 с на груди» → «С паузой 2 с на груди». */
function benchNote(it: BenchItem): string | undefined {
  const [, tail] = it.name.match(/^Жим (с паузой .+)$/) ?? it.name.match(/^Spoto-жим: (.+)$/)
    ?? it.name.match(/^Жим лёжа, (быстро вверх)$/) ?? it.name.match(/^[^,(]+, (.+)$/) ?? it.name.match(/^[^(]+\((.+)\)$/)
    ?? it.name.match(/^Отжимания от пола (.+)$/) ?? [];
  const text = [tail, it.note].filter(Boolean).join('. ');
  return text ? text[0]!.toUpperCase() + text.slice(1) : undefined;
}
function repsOf(s: string): { reps: number; repsMin?: number; repsMax?: number } {
  const [a, b] = s.split(/[–-]/).map(Number);
  if (!a) return { reps: 8 };
  return b ? { reps: Math.round((a + b) / 2), repsMin: a, repsMax: b } : { reps: a };
}

const round = (n: number) => Math.round(n * 10) / 10;
const kgText = (n: number) => String(round(n)).replace('.', ',');
const EXERCISE_SELECT = { id: true, nameRu: true, nameEn: true, equipment: true, media: { take: 1 } } as const;

/** Все недели плана в виде программы Setly. Веса подсобных — от силовых человека, жим — как в плане бота. */
export async function planWeeks(snap: PlanSnapshot, baselines: Baselines): Promise<ProgramWeek[]> {
  if (snap.goal !== 'bench') {
    const book = programFor(snap.program);
    const ids = book.days.flatMap((d) => d.exercises.flatMap((x) => [x.id, x.fb ?? x.id]));
    const rows = new Map((await prisma.exercise.findMany({ where: { id: { in: [...new Set(ids)] } }, select: EXERCISE_SELECT })).map((r) => [r.id, r]));
    const fallback = new Map(book.days.flatMap((d) => d.exercises).filter((x) => x.fb).map((x) => [x.id, x.fb!]));
    const max = snap.program.max;
    return buildBookWeeks(book, {
      resolve: (id) => {
        const r = rows.get(id) ?? rows.get(fallback.get(id) ?? '');
        return r ? { exerciseId: r.id, name: r.nameRu, mediaId: mediaIdFor(r.id, r.media[0]) } : null;
      },
      weightFor: (id, reps, rpe, growth) => {
        // тем же счётом, что на картинке бота: другой вес в приложении выглядел бы ошибкой
        if (id === 'ex_bench_press' && max) return r25(max / (1 + (reps + 10 - rpe) / 30));
        const r = rows.get(id);
        const m = r ? loadModelFor(r) : null;
        return m ? workingWeight(m, baselines, reps, rpe, growth) : null;
      },
    });
  }

  const plan = buildBenchPlan(snap.bench);
  const names = [...new Set(plan.weeks.flatMap((w) => w.days.flatMap((d) => d.items.map((x) => x.name))))];
  const rows = new Map((await prisma.exercise.findMany({ where: { id: { in: [...new Set(names.flatMap(benchExerciseIds))] } }, select: EXERCISE_SELECT })).map((r) => [r.id, r]));
  const attempts = plan.attempts.map((a) => kgText(a.kg)).join(' → ');
  return plan.weeks.map((w): ProgramWeek => ({
    week: w.n,
    label: `Неделя ${w.n} — ${w.phase}`,
    phase: w.kind === 'load' ? 'build' : w.kind === 'deload' ? 'deload' : 'peak',
    block: 0,
    days: w.days.map((d) => {
      return {
        title: d.title[0]!.toUpperCase() + d.title.slice(1), // «День 1 · тяжёлый»
        focus: ['chest', 'triceps', 'back'],
        exercises: d.items.flatMap((it): ProgramExercise[] => {
          const r = benchExerciseIds(it.name).map((id) => rows.get(id)).find(Boolean);
          if (!r) return [];
          const reps = repsOf(it.reps);
          const test = /проверка максимума/.test(it.name);
          const model = loadModelFor(r);
          const bar = it.kg != null || test;
          const note = test ? `Три попытки: ${attempts} кг. Каждая следующая, только если прошлая ушла уверенно` : benchNote(it);
          return [{
            exerciseId: r.id, name: r.nameRu, mediaId: mediaIdFor(r.id, r.media[0]),
            scheme: bar ? 'strength' : 'hyper', sets: it.sets, ...reps,
            weightKg: test ? plan.attempts[0]!.kg : it.kg ?? (model ? workingWeight(model, baselines, reps.reps, 8) : null),
            restSeconds: test ? 300 : it.main ? 180 : bar ? 150 : 90,
            targetRpe: bar ? null : 8, role: it.main ? 'main' : bar ? 'secondary' : 'accessory',
            ...(note ? { note } : {}),
          }];
        }),
      };
    }),
  }));
}

/* ------------------------------ заказ и программа человека ------------------------------ */

async function tgIdOf(c: Ctx): Promise<string | null> {
  const u = await prisma.user.findUnique({ where: { id: c.userId }, select: { telegramUserId: true } });
  return u?.telegramUserId ?? null;
}
const selfClientOf = (userId: string) =>
  prisma.client.findFirst({ where: { userId, tenant: { type: SELF_TENANT } }, orderBy: { createdAt: 'asc' } });

const strengthInput = (s: PlanSnapshot) => {
  const max = s.goal === 'bench' ? estimate1RM(s.bench.weight, s.bench.reps) : s.program.max;
  return max && max >= 10 && max <= 500 ? { bench: round(max) } : undefined;
};

/** Оплаченный план человека: тот же, что стоит в приложении, или другой — его предложим поставить. */
async function paidState(tgId: string, meta: BazaMeta | null, orderId: string) {
  const orders = await prisma.bazaPlan.findMany({ where: { tgId, paidAt: { not: null } }, orderBy: { paidAt: 'desc' }, take: 10 });
  const same = orders.some((o) => {
    const s = snapshotOf(o);
    return meta ? Boolean(s && sameSnapshot(s, meta.snapshot)) : o.id === orderId;
  });
  // купил после того, как ответил иначе: в приложении стоит неделя старого плана
  const other = same ? null : orders.find((o) => meta && o.paidAt!.toISOString() > meta.at && snapshotOf(o)) ?? null;
  return { paid: same, otherId: other?.id ?? null };
}

const planMeta = (snap: PlanSnapshot, baza: BazaMeta, weeks: number, perWeek: number, baselines: Baselines): StoredMeta => {
  const exp = snap.goal === 'bench' ? snap.bench.exp : snap.program.fresh ? 'lt1' : 'y1_3';
  return {
    weeks, daysPerWeek: perWeek, baselines, source: 'book', copiedFrom: 'План Ромы из бота',
    level: exp === 'lt1' ? 'beginner' : exp === 'gt3' ? 'advanced' : 'intermediate',
    warnings: [], baza,
  };
};

/**
 * Оплатил — остальные недели дописываются к той, что уже идёт. Первую не трогаем: в ней человек мог заменить
 * упражнения, и по ней уже есть тренировки.
 */
async function unlock(program: { id: string; tenantId: string; clientId: string; plan: unknown; meta: unknown; schedule: unknown }): Promise<void> {
  const meta = program.meta as StoredMeta;
  const client = await prisma.client.findUniqueOrThrow({ where: { id: program.clientId } });
  const strength = await resolveStrength(program.tenantId, client);
  const full = await planWeeks(meta.baza!.snapshot, strength.baselines);
  const have = program.plan as ProgramWeek[];
  const weeks = [...have, ...full.filter((w) => w.week > have.length)];
  const next: StoredMeta = { ...meta, weeks: weeks.length, baza: { ...meta.baza!, unlockedAt: new Date().toISOString() } };
  await prisma.clientProgram.update({ where: { id: program.id }, data: { plan: weeks as object[], meta: next as object } });
  const s = program.schedule as { weekdays: number[]; time: string; startDate: string; tz?: string } | null;
  // дни и время прежние, продолжаем со следующей несделанной: старая дата старта уже прошла
  if (s) await scheduleProgram(program.tenantId, program.clientId, { ...s, startDate: localDate(new Date(), s.tz), mode: 'self', restart: false });
}

/** Кнопка в чате @roma_baza_bot, которая открывает приложение прямо в нём. Кого сеть не пускает к серверу — через развилку. */
async function webAppButton(tgId: string, text: string, path = '/'): Promise<{ text: string; web_app: { url: string } }> {
  const fork = await prefersFork(tgId).catch(() => false);
  return { text, web_app: { url: fork ? `${FORK_URL}${path}` : appUrl(path) } };
}
/** Под бесплатной неделей (baza-app-link.ts). Анкета не дозаполнена — кнопки нет. */
export async function planAppButton(o: Order): Promise<{ text: string; web_app: { url: string } } | null> {
  return snapshotOf(o) ? webAppButton(o.tgId, 'Начать тренировку', `/?plan=${o.id}`) : null;
}

/** Стоит ли в этом пространстве план из бота. */
export async function hasBazaProgram(tenantId: string): Promise<boolean> {
  return (await prisma.clientProgram.count({ where: { tenantId, templateKey: { startsWith: 'baza_' } } })) > 0;
}

export interface BazaPlanAppDeps {
  /** своё пространство «занимаюсь сам» — то же, что у кнопки на экране выбора роли */
  ensureSelf(userId: string): Promise<{ tenantId: string }>;
  selfSession(userId: string): Promise<unknown>;
}

export function registerBazaPlanApp(app: FastifyInstance, deps: BazaPlanAppDeps) {
  /**
   * План из бота глазами приложения. С `order` — экран «первая неделя готова» по кнопке из бота, без него —
   * что с планом, который уже стоит программой (карточка «открыть весь план»). Нет плана — null.
   */
  app.get('/me/plan', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    const q = z.object({ order: z.string().max(64).optional() }).safeParse(req.query);
    if (!q.success) return fail('BAD_REQUEST', 'order');
    const tgId = await tgIdOf(c);
    if (!tgId) return ok(null);
    const client = await selfClientOf(c.userId);
    const program = client ? await prisma.clientProgram.findUnique({ where: { clientId: client.id } }) : null;
    const meta = (program?.meta as StoredMeta | null)?.baza ?? null;

    // «latest» — кнопка без номера заказа: последний заполненный план человека
    const wanted = q.data.order ?? meta?.orderId;
    if (!wanted) return ok(null);
    let order = wanted === 'latest'
      ? (await prisma.bazaPlan.findMany({ where: { tgId }, orderBy: { updatedAt: 'desc' }, take: 5 })).find((o) => snapshotOf(o)) ?? null
      : await prisma.bazaPlan.findUnique({ where: { id: wanted } });
    if (order && order.tgId !== tgId) order = null; // чужой номер заказа
    const installed = Boolean(meta && order && meta.orderId === order.id);
    const snap = installed ? meta!.snapshot : order ? snapshotOf(order) : null;
    if (!order || !snap) return ok(null);

    const state = await paidState(tgId, installed ? meta : null, order.id);
    let have = installed ? (program!.plan as ProgramWeek[]) : null;
    let unlockedNow = false;
    const user = await prisma.user.findUniqueOrThrow({ where: { id: c.userId }, select: { healthConsentAt: true, displayName: true } });
    const base = client
      ? (await resolveStrength(client.tenantId, client)).baselines
      : previewBaselines(snap);
    const full = await planWeeks(snap, base);
    if (installed && state.paid && have!.length < full.length) {
      await unlock(program!);
      unlockedNow = true;
      have = full;
      track('baza_plan_unlocked', { userId: c.userId, tenantId: client!.tenantId, props: { goal: snap.goal } });
    }
    const open = have ? have.length : state.paid ? full.length : 1;
    const first = (have ?? full)[0]!;
    const rest = restTime(new Date());
    if (q.data.order && !installed) track('baza_plan_open', { userId: c.userId, tenantId: c.tenantId, props: { goal: snap.goal } });
    return ok({
      orderId: order.id,
      goal: snap.goal,
      title: PLAN_TITLE[snap.goal],
      name: order.firstName ?? user.displayName ?? null,
      installed,
      unlockedNow,
      paid: state.paid,
      paidOrderId: state.otherId,
      consent: Boolean(user.healthConsentAt),
      /** своя программа, которую этот план заменит */
      replaces: program && !installed ? program.title : null,
      weeks: full.length,
      openWeeks: open,
      workouts: full.reduce((n, w) => n + w.days.length, 0),
      perWeek: full[0]!.days.length,
      week: { days: first.days.map((d) => ({ title: d.title, exercises: d.exercises.map((e) => ({ name: e.name, exerciseId: e.exerciseId, mediaId: e.mediaId ?? null, sets: e.sets, reps: e.reps, repsMin: e.repsMin ?? null, repsMax: e.repsMax ?? null, weightKg: e.weightKg })) })) },
      locked: full.slice(open).map((w) => ({ week: w.week, phase: w.phase ?? null, days: w.days.map((d) => d.title), sets: w.days.reduce((n, d) => n + d.exercises.reduce((m, e) => m + e.sets, 0), 0) })),
      // с пятницы 15:00 до конца субботы не продаём — ни цены, ни кнопки оплаты
      price: rest || state.paid ? null : order.priceRub ?? (order.tier ? (await prices())[order.tier as 'low' | 'mid' | 'high'] : null),
      payUrl: rest || state.paid ? null : PAY_URL,
      rest,
    });
  });

  /** «Начать тренировку»: пространство «занимаюсь сам», карточка из ответов боту, программа и согласие — разом. */
  app.post('/me/plan/install', { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    const body = z.object({ orderId: z.string().max(64), health: z.boolean().optional() }).safeParse(req.body ?? {});
    if (!body.success) return fail('BAD_REQUEST', 'нужен номер плана');
    const user = await prisma.user.findUnique({ where: { id: c.userId } });
    if (!user?.telegramUserId) return fail('AUTH_REQUIRED', 'нужен вход через Telegram');
    const order = await prisma.bazaPlan.findUnique({ where: { id: body.data.orderId } });
    const snap = order && order.tgId === user.telegramUserId ? snapshotOf(order) : null;
    if (!order || !snap) return fail('PLAN_NOT_FOUND', 'план не найден');
    // вес и ограничения — сведения о здоровье: без отметки человека не сохраняем ничего (152-ФЗ, ст. 10)
    if (!user.healthConsentAt) {
      if (!body.data.health) return fail('CONSENT_REQUIRED', 'нужна отметка согласия');
      await prisma.user.update({ where: { id: user.id }, data: { healthConsentAt: new Date(), healthConsentVersion: LEGAL.revision } });
    }
    await setSourceOnce(user.id, 'baza');
    const { tenantId } = await deps.ensureSelf(user.id);
    const card = (await selfClientOf(user.id))!;
    const female = snap.goal === 'bench' ? Boolean(snap.bench.female) : Boolean(snap.program.female);
    const bw = snap.goal === 'bench' ? snap.bench.bw : snap.program.bw;
    // что человек уже рассказал приложению сам, ответы боту не переписывают
    const client = await prisma.client.update({
      where: { id: card.id },
      data: {
        primaryGoal: card.primaryGoal ?? { bench: 'Сила', mass: 'Набор массы', fat: 'Похудение' }[snap.goal],
        experienceLevel: card.experienceLevel ?? (order.exp === 'gt3' ? 'advanced' : order.exp === 'y1_3' ? 'intermediate' : 'beginner'),
        environment: card.environment ?? 'gym',
        sex: card.sex ?? (female ? 'female' : 'male'),
        currentWeightKg: card.currentWeightKg ?? bw,
      },
    });
    const program = await prisma.clientProgram.findUnique({ where: { clientId: client.id } });
    const already = (program?.meta as StoredMeta | null)?.baza?.orderId === order.id;
    if (!already) {
      const strength = await resolveStrength(tenantId, client, strengthInput(snap));
      const full = await planWeeks(snap, strength.baselines);
      const { paid } = await paidState(user.telegramUserId, null, order.id);
      const weeks = paid ? full : full.slice(0, 1);
      const baza: BazaMeta = { orderId: order.id, snapshot: snap, at: new Date().toISOString(), ...(paid ? { unlockedAt: new Date().toISOString() } : {}) };
      if (program?.schedule) await unscheduleProgram(tenantId, client.id);
      await prisma.$transaction([
        prisma.clientProgram.deleteMany({ where: { clientId: client.id } }),
        prisma.clientProgram.create({
          data: {
            tenantId, clientId: client.id, templateKey: `baza_${snap.goal}`, title: PLAN_TITLE[snap.goal],
            plan: weeks as object[], meta: planMeta(snap, baza, weeks.length, full[0]!.days.length, strength.baselines) as object,
          },
        }),
      ]);
      // вернуться к тренировкам — кнопкой меню в том же чате: искать сообщение с первой неделей не нужно
      void webAppButton(user.telegramUserId, 'Тренировка')
        .then((b) => bazaCall('setChatMenuButton', { chat_id: Number(user.telegramUserId), menu_button: { type: 'web_app', ...b } }))
        .catch(() => undefined);
      track('baza_plan_installed', { userId: user.id, tenantId, props: { goal: snap.goal, paid, replaced: Boolean(program) } });
    }
    return ok({ session: await deps.selfSession(user.id), clientId: client.id });
  });
}

/** Силовые для экрана до установки: карточки человека ещё нет, считаем по ответам боту, ничего не сохраняя. */
function previewBaselines(snap: PlanSnapshot): Baselines {
  const bench = strengthInput(snap)?.bench;
  const s = snap.goal === 'bench' ? snap.bench : snap.program;
  const level = snap.goal === 'bench' ? (snap.bench.exp === 'lt1' ? 'beginner' : snap.bench.exp === 'gt3' ? 'advanced' : 'intermediate') : snap.program.fresh ? 'beginner' : 'intermediate';
  return completeBaselines(bench ? { bench: { kg: bench, source: 'coach' } } : {}, { bodyWeightKg: s.bw, sex: s.female ? 'female' : 'male', level });
}
