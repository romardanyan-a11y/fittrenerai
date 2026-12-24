import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { prisma } from '@fit/db';
import { SELF_TENANT, APP_NAME } from '@fit/shared';
import { ok, fail, ctx } from './http.js';
import { tgCall, onBotStart, appUrl, openAppKeyboard, verifyInitData, rememberFork } from './telegram-bot.js';
import { findOrCreateTelegramUser } from './auth.js';
import { localDate, localHour, TZ } from './time.js';

/**
 * Статистика для владельца (16.10.2026, перед роликом для тренеров): откуда пришли люди,
 * на каком шаге теряются и что мешает дойти до оплаты.
 *
 *  - Метка источника — в ссылке: t.me/бот?start=src_ig (через чат с ботом) или
 *    ?startapp=src_ig (сразу в приложение). Запоминается у человека один раз: первое касание.
 *  - События — ProductEvent: важное пишет сервер (вход, роль, клиент, оплата), экраны и
 *    панели — приложение (POST /events).
 *  - Воронка считается по фактам из базы (клиенты, тренировки, платежи) — она верна и для
 *    тех, кто пришёл до появления событий; по событиям — только «вернулся» и «тарифы».
 *  - Смотрит владелец: страница /admin в приложении, сводка в боте в 9 утра и /stats.
 */

const DAY = 86_400_000;

/** Метки ссылок → названия. Новая площадка — новая строка; неизвестная метка покажется как есть. */
export const SOURCES: Record<string, string> = {
  ig: 'Instagram',
  yt: 'YouTube',
  tg: 'Telegram',
  vk: 'VK',
  ref: 'Приглашение тренера',
  friend: 'Позвал друг',
  book: 'Книга «РОСТ»',
  baza: 'Бот «БАЗА»',
  none: 'Без метки',
};

const SRC_RE = /^[a-z0-9]{1,24}$/;
/** «src_ig» / «ig» → «ig»; мусор → null. */
export function sourceFrom(raw: string | undefined | null): string | null {
  if (!raw) return null;
  // rost_… — ссылка «Открыть в Setly» у программы в книге «РОСТ»
  const v = raw.startsWith('src_') ? raw.slice(4) : raw.startsWith('ref_') ? 'ref' : raw.startsWith('fr_') ? 'friend' : raw.startsWith('rost_') ? 'book' : raw;
  return SRC_RE.test(v) ? v : null;
}

/* ------------------------------- запись ------------------------------- */

/** Записать событие. Никогда не роняет основной запрос: статистика — не повод для ошибки. */
export function track(name: string, o: { userId?: string | null; tenantId?: string | null; props?: Record<string, unknown> } = {}) {
  void prisma.productEvent
    .create({ data: { name, userId: o.userId ?? null, tenantId: o.tenantId || null, props: (o.props ?? undefined) as object | undefined } })
    .catch(() => undefined);
}

/** Источник ставится один раз — первое касание решает, откуда человек. */
export async function setSourceOnce(userId: string, source: string | null) {
  if (!source) return;
  await prisma.user.updateMany({ where: { id: userId, source: null }, data: { source } }).catch(() => undefined);
}

/* ------------------------------- доступ ------------------------------- */

/** Владелец Setly: ADMIN_TELEGRAM_IDS (через запятую) или чат тревог ALERT_TELEGRAM_CHAT_ID. */
export function adminIds(): string[] {
  return [...(process.env.ADMIN_TELEGRAM_IDS ?? '').split(','), process.env.ALERT_TELEGRAM_CHAT_ID ?? '']
    .map((s) => s.trim())
    .filter((s) => /^\d+$/.test(s));
}
async function isAdmin(userId: string): Promise<boolean> {
  const ids = adminIds();
  if (!ids.length) return false;
  const u = await prisma.user.findUnique({ where: { id: userId }, select: { telegramUserId: true } });
  return Boolean(u?.telegramUserId && ids.includes(u.telegramUserId));
}

/**
 * Ключ только на чтение статистики (26.10.2026, владелец: «чтобы ты тоже имел доступ, чтобы делать
 * анализ»): ANALYTICS_READ_KEY на сервере, заголовок x-setly-read-key в запросе. Открывает три отчёта
 * /admin (воронка, «где спотыкаются», история человека) — и ничего не меняет. Короче 32 знаков или не
 * задан — выключен.
 */
function readKeyOk(req: { headers: Record<string, unknown> }): boolean {
  const want = process.env.ANALYTICS_READ_KEY ?? '';
  const got = req.headers['x-setly-read-key'];
  if (want.length < 32 || typeof got !== 'string') return false;
  const a = Buffer.from(got);
  const b = Buffer.from(want);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/** Отчёты владельца: его вход через Telegram или ключ только на чтение. null — можно. */
async function adminGate(req: { headers: Record<string, unknown> }) {
  if (readKeyOk(req)) return null;
  const c = await ctx(req);
  if (!c) return fail('AUTH_REQUIRED', 'login');
  if (!(await isAdmin(c.userId))) return fail('FORBIDDEN', 'только для владельца');
  return null;
}

/* ------------------------------- воронка ------------------------------- */

export const COACH_STEPS = [
  { key: 'came', label: 'Пришли' },
  { key: 'coach', label: 'Выбрали «Я тренер»' },
  { key: 'client', label: 'Добавили клиента' },
  { key: 'connected', label: 'Клиент вошёл в Setly' },
  { key: 'workout', label: 'Первая тренировка клиента' },
  { key: 'returned', label: 'Вернулись на другой день' },
  { key: 'billing', label: 'Открыли тарифы' },
  { key: 'want', label: 'Хотят тариф (лист ожидания)' },
  { key: 'checkout', label: 'Начали оплату' },
  { key: 'paid', label: 'Оплатили' },
] as const;
export const SELF_STEPS = [
  { key: 'came', label: 'Пришли' },
  { key: 'self', label: 'Выбрали «Занимаюсь сам»' },
  { key: 'program', label: 'Получили программу' },
  { key: 'workout', label: 'Первая тренировка' },
  { key: 'returned', label: 'Вернулись на другой день' },
  { key: 'billing', label: 'Открыли Setly Pro' },
  { key: 'want', label: 'Хотят Pro (лист ожидания)' },
  { key: 'checkout', label: 'Начали оплату' },
  { key: 'paid', label: 'Оплатили' },
] as const;

type Kind = 'coach' | 'self' | 'guest';
export interface Person {
  userId: string;
  name: string;
  username: string | null;
  telegramUserId: string | null;
  source: string;
  createdAt: string;
  kind: Kind;
  /** пройденные шаги своей воронки (ключи) */
  steps: string[];
  /** самый дальний шаг — подпись */
  furthest: string;
  /** следующий шаг — на нём человек сейчас стоит */
  next: string | null;
  lastSeen: string;
  clients: number;
}

/** Люди, пришедшие за период (кроме клиентов, которых позвал тренер), с пройденными шагами. */
export async function cohort(from: Date, to: Date, src?: string | null): Promise<Person[]> {
  const users = await prisma.user.findMany({
    where: {
      createdAt: { gte: from, lt: to },
      ...(src === 'none' ? { source: null } : src ? { source: src } : {}),
    },
    select: {
      id: true, displayName: true, telegramUsername: true, telegramUserId: true, source: true, createdAt: true,
      memberships: { where: { status: 'active' }, select: { role: true, tenantId: true, tenant: { select: { type: true } } } },
    },
    orderBy: { createdAt: 'desc' },
    take: 1000,
  });
  // клиенты тренеров пришли по его ссылке — это не наша воронка
  const ours = users.filter((u) => !u.memberships.some((m) => m.role === 'client') || u.memberships.some((m) => m.role === 'owner'));
  const coachTenant = new Map<string, string>();
  const selfTenant = new Map<string, string>();
  for (const u of ours) {
    const c = u.memberships.find((m) => (m.role === 'owner' || m.role === 'coach') && m.tenant.type !== SELF_TENANT);
    const s = u.memberships.find((m) => m.tenant.type === SELF_TENANT);
    if (c) coachTenant.set(u.id, c.tenantId);
    if (s) selfTenant.set(u.id, s.tenantId);
  }
  const ids = ours.map((u) => u.id);
  const tenants = [...coachTenant.values(), ...selfTenant.values()];
  const [clientRows, workouts, programs, subs, payments, events] = await Promise.all([
    tenants.length ? prisma.client.findMany({ where: { tenantId: { in: tenants }, status: 'active' }, select: { tenantId: true, userId: true } }) : [],
    tenants.length ? prisma.workout.groupBy({ by: ['tenantId'], where: { tenantId: { in: tenants }, status: 'completed' }, _count: { _all: true } }) : [],
    selfTenant.size ? prisma.clientProgram.groupBy({ by: ['tenantId'], where: { tenantId: { in: [...selfTenant.values()] } }, _count: { _all: true } }) : [],
    tenants.length ? prisma.subscription.findMany({ where: { tenantId: { in: tenants }, status: 'active', NOT: { provider: 'trial' } }, select: { tenantId: true } }) : [],
    tenants.length ? prisma.payment.findMany({ where: { tenantId: { in: tenants } }, select: { tenantId: true, status: true } }) : [],
    ids.length ? prisma.productEvent.findMany({ where: { userId: { in: ids } }, select: { userId: true, name: true, at: true, props: true } }) : [],
  ]);
  const byTenant = <T extends { tenantId: string }>(rows: T[]) => {
    const m = new Map<string, T[]>();
    for (const r of rows) m.set(r.tenantId, [...(m.get(r.tenantId) ?? []), r]);
    return m;
  };
  const clientsBy = byTenant(clientRows);
  const workoutsBy = new Map(workouts.map((w) => [w.tenantId, w._count._all]));
  const programsBy = new Map(programs.map((p) => [p.tenantId, p._count._all]));
  const paidSet = new Set([...subs.map((s) => s.tenantId), ...payments.filter((p) => p.status === 'succeeded').map((p) => p.tenantId)]);
  const checkoutSet = new Set(payments.map((p) => p.tenantId));
  const evBy = new Map<string, typeof events>();
  for (const e of events) if (e.userId) evBy.set(e.userId, [...(evBy.get(e.userId) ?? []), e]);

  return ours.map((u): Person => {
    const ev = evBy.get(u.id) ?? [];
    const days = new Set(ev.map((e) => localDate(e.at, TZ)));
    days.add(localDate(u.createdAt, TZ));
    const returned = days.size >= 2;
    const billing = ev.some((e) => e.name === 'billing_open' || (e.name === 'panel' && (e.props as { name?: string } | null)?.name === 'billing'));
    // «хочу Pro», пока оплата не подключена (billing.ts → /billing/waitlist)
    const want = ev.some((e) => e.name === 'pro_waitlist');
    const lastSeen = ev.reduce((m, e) => (e.at > m ? e.at : m), u.createdAt);
    const ct = coachTenant.get(u.id);
    const st = selfTenant.get(u.id);
    const kind: Kind = ct ? 'coach' : st ? 'self' : 'guest';
    const steps: string[] = ['came'];
    let clients = 0;
    if (kind === 'coach' && ct) {
      const cl = (clientsBy.get(ct) ?? []).filter((c) => c.userId !== u.id);
      clients = cl.length;
      steps.push('coach');
      if (cl.length) steps.push('client');
      if (cl.some((c) => c.userId)) steps.push('connected');
      if ((workoutsBy.get(ct) ?? 0) > 0) steps.push('workout');
      if (returned) steps.push('returned');
      if (billing) steps.push('billing');
      if (want) steps.push('want');
      if (checkoutSet.has(ct) || ev.some((e) => e.name === 'checkout_start')) steps.push('checkout');
      if (paidSet.has(ct)) steps.push('paid');
    } else if (kind === 'self' && st) {
      steps.push('self');
      if ((programsBy.get(st) ?? 0) > 0) steps.push('program');
      if ((workoutsBy.get(st) ?? 0) > 0) steps.push('workout');
      if (returned) steps.push('returned');
      if (billing) steps.push('billing');
      if (want) steps.push('want');
      if (checkoutSet.has(st) || ev.some((e) => e.name === 'checkout_start')) steps.push('checkout');
      if (paidSet.has(st)) steps.push('paid');
    } else if (returned) {
      steps.push('returned');
    }
    const list = kind === 'self' ? SELF_STEPS : COACH_STEPS;
    // дальний шаг — последний по порядку воронки из пройденных; следующий — первый не пройденный
    const done = list.filter((s) => steps.includes(s.key));
    // «хотят Pro» — не шаг, который надо пройти (после запуска оплаты его не будет), а отметка спроса
    const nextStep = kind === 'guest' ? 'Выбрать роль' : list.find((s) => !steps.includes(s.key) && s.key !== 'want')?.label ?? null;
    return {
      userId: u.id,
      name: u.displayName ?? 'Без имени',
      username: u.telegramUsername,
      telegramUserId: u.telegramUserId,
      source: u.source ?? 'none',
      createdAt: u.createdAt.toISOString(),
      kind,
      steps,
      furthest: kind === 'guest' ? 'Открыли, роль не выбрали' : done.at(-1)?.label ?? 'Пришли',
      next: nextStep,
      lastSeen: lastSeen.toISOString(),
      clients,
    };
  });
}

export function funnel(people: Person[], kind: 'coach' | 'self') {
  const list = kind === 'coach' ? COACH_STEPS : SELF_STEPS;
  // «Пришли» — все, кто не выбрал другую дорогу: гости остаются в обеих воронках
  const base = people.filter((p) => p.kind === kind || p.kind === 'guest');
  return list.map((s) => ({ key: s.key, label: s.label, count: s.key === 'came' ? base.length : base.filter((p) => p.steps.includes(s.key)).length }));
}

export function bySource(people: Person[]) {
  const m = new Map<string, { source: string; came: number; coaches: number; self: number; client: number; paid: number }>();
  for (const p of people) {
    const r = m.get(p.source) ?? { source: p.source, came: 0, coaches: 0, self: 0, client: 0, paid: 0 };
    r.came += 1;
    if (p.kind === 'coach') r.coaches += 1;
    if (p.kind === 'self') r.self += 1;
    if (p.steps.includes('client')) r.client += 1;
    if (p.steps.includes('paid')) r.paid += 1;
    m.set(p.source, r);
  }
  return [...m.values()].sort((a, b) => b.came - a.came);
}

/** Пришедшие по дням (местная дата) — столбики на странице. */
function byDay(people: Person[], from: Date, to: Date) {
  const out: Array<{ date: string; came: number; coaches: number }> = [];
  for (let t = from.getTime(); t < to.getTime(); t += DAY) {
    const d = localDate(new Date(t), TZ);
    if (out.at(-1)?.date === d) continue;
    out.push({ date: d, came: 0, coaches: 0 });
  }
  const idx = new Map(out.map((r, i) => [r.date, i]));
  for (const p of people) {
    const i = idx.get(localDate(new Date(p.createdAt), TZ));
    if (i == null) continue;
    out[i]!.came += 1;
    if (p.kind === 'coach') out[i]!.coaches += 1;
  }
  return out;
}

/* ------------------------------- сводка ------------------------------- */

const srcName = (s: string) => SOURCES[s] ?? s;

export async function digestText(from: Date, to: Date, title: string): Promise<string> {
  const people = await cohort(from, to);
  const coaches = people.filter((p) => p.kind === 'coach');
  const self = people.filter((p) => p.kind === 'self');
  const guests = people.filter((p) => p.kind === 'guest');
  const src = bySource(people).map((r) => `${srcName(r.source)} ${r.came}`).join(', ');
  const n = (k: string) => people.filter((p) => p.steps.includes(k)).length;
  // застряли — тренеры за последние 14 дней без единого клиента дольше суток
  const recent = await cohort(new Date(Date.now() - 14 * DAY), new Date());
  const stuck = recent.filter((p) => p.kind === 'coach' && p.clients === 0 && Date.now() - Date.parse(p.createdAt) > DAY).length;
  // кто и сколько раз споткнулся: ошибки, «не сработало», сообщения об ошибках
  const bumps = await prisma.productEvent.findMany({
    where: { at: { gte: from, lte: to }, name: { in: ['signin_unreachable', 'js_error', 'api_error', 'rage_tap', 'dead_tap', 'slow'] } },
    select: { userId: true },
  });
  const bumpPeople = new Set(bumps.map((b) => b.userId).filter(Boolean)).size;
  const active = await prisma.productEvent.findMany({ where: { at: { gte: from, lte: to }, name: 'session_start' }, select: { userId: true }, distinct: ['userId'] });
  // спрос на Pro, пока оплата не подключена: лист ожидания за период и всего, упёрлись в лимит ИИ
  const [wantNow, wantAll, limitHits] = await Promise.all([
    prisma.productEvent.count({ where: { at: { gte: from, lte: to }, name: 'pro_waitlist' } }),
    prisma.productEvent.count({ where: { name: 'pro_waitlist' } }),
    prisma.productEvent.count({ where: { at: { gte: from, lte: to }, name: 'limit_hit' } }),
  ]);
  return [
    `${title}`,
    '',
    `Пришли: ${people.length}${people.length ? ` — ${src}` : ''}`,
    `Тренеры: ${coaches.length} · занимаются сами: ${self.length} · роль не выбрали: ${guests.length}`,
    `Добавили клиента: ${n('client')} · клиент вошёл: ${n('connected')}`,
    `Открыли тарифы: ${n('billing')} · начали оплату: ${n('checkout')} · оплатили: ${n('paid')}`,
    ...(wantAll || limitHits ? [`Хотят Pro: +${wantNow}, всего в листе ожидания ${wantAll}${limitHits ? ` · упёрлись в лимит ИИ: ${limitHits} раз` : ''}`] : []),
    `Заходили в приложение: ${active.length}${bumps.length ? ` · споткнулись: ${bumpPeople} (${bumps.length} раз) — подробно в «Где спотыкаются»` : ''}`,
    stuck ? `\nЗа 2 недели ${stuck} ${stuck === 1 ? 'тренер' : stuck < 5 ? 'тренера' : 'тренеров'} больше суток без клиента — список в статистике.` : '',
  ].filter((l, i, a) => l !== '' || a[i - 1] !== '').join('\n');
}

const dayStart = (d: string) => new Date(`${d}T00:00:00+03:00`);

/** Каждое утро в 9 по Москве — сводка за вчера владельцу. Один раз в день. */
export async function runAdminDigest(now = new Date()) {
  const ids = adminIds();
  if (!ids.length || localHour(now, TZ) !== 9) return { skipped: true };
  const today = localDate(now, TZ);
  const sent = await prisma.productEvent.findFirst({ where: { name: 'digest', props: { path: ['date'], equals: today } } });
  if (sent) return { skipped: true };
  track('digest', { props: { date: today } });
  const to = dayStart(today);
  const from = new Date(to.getTime() - DAY);
  const label = from.toLocaleDateString('ru-RU', { timeZone: TZ, day: 'numeric', month: 'long' });
  const text = await digestText(from, to, `${APP_NAME} за вчера, ${label}`);
  for (const chat of ids) {
    await tgCall('sendMessage', { chat_id: chat, text, reply_markup: openAppKeyboard('Открыть статистику', '/admin') }).catch(() => undefined);
  }
  return { sent: ids.length };
}

/* ------------------------- новые тренеры: подтолкнуть ------------------------- */

/**
 * Тренер, который пришёл и застрял, — самая дорогая потеря после ролика. Бот подталкивает
 * один раз на каждом шаге, днём (10–20 по Москве):
 *  - открыл, но роль не выбрал (3+ часа) — что такое Setly и кнопка;
 *  - тренер без клиентов (3+ часа) — добавить первого, это минута;
 *  - клиент заведён, но не вошёл (сутки) — переслать ему ссылку.
 * Отметка «уже писали» — событие nudge с видом, второй раз не пишем.
 */
export async function runCoachOnboardingNudges(now = new Date()) {
  const h = localHour(now, TZ);
  if (h < 10 || h >= 20) return { skipped: 'hour' as const };
  const people = await cohort(new Date(now.getTime() - 7 * DAY), new Date(now.getTime() - 3 * 3_600_000));
  const done = await prisma.productEvent.findMany({ where: { name: 'nudge', userId: { in: people.map((p) => p.userId) } }, select: { userId: true, props: true } });
  const had = new Set(done.map((d) => `${d.userId}:${(d.props as { kind?: string } | null)?.kind}`));
  let sent = 0;
  for (const p of people) {
    if (!p.telegramUserId) continue;
    const age = now.getTime() - Date.parse(p.createdAt);
    let kind: string | null = null;
    let text = '';
    let path = '/';
    let button = `Открыть ${APP_NAME}`;
    if (p.kind === 'guest' && p.source !== 'none') {
      kind = 'role';
      text = `${APP_NAME} — кабинет тренера прямо в Telegram: клиенты, программы, расписание и оплаты пакетов.\n\nОткройте и нажмите «Я тренер» — за минуту заведёте первого клиента. Первые 3 клиента — бесплатно.`;
    } else if (p.kind === 'coach' && p.clients === 0) {
      kind = 'first_client';
      text = 'Добавьте первого клиента — это минута: имя и ссылка, которую он откроет в Telegram.\n\nДальше клиент сам отмечает подходы, а вы видите его прогресс и самочувствие.';
      path = '/clients?add=1';
      button = 'Добавить клиента';
    } else if (p.kind === 'coach' && p.clients > 0 && !p.steps.includes('connected') && age > DAY) {
      kind = 'connect';
      text = 'Клиент заведён, но ещё не вошёл в Setly. Перешлите ему ссылку из карточки клиента — по ней он попадёт сразу к вам, с программой и расписанием.';
      path = '/clients';
      button = 'Открыть клиентов';
    }
    if (!kind || had.has(`${p.userId}:${kind}`)) continue;
    had.add(`${p.userId}:${kind}`);
    await prisma.productEvent.create({ data: { name: 'nudge', userId: p.userId, props: { kind } } });
    const res = (await tgCall('sendMessage', { chat_id: p.telegramUserId, text, reply_markup: openAppKeyboard(button, path) }).catch(() => null)) as { ok?: boolean } | null;
    if (res?.ok) sent += 1;
  }
  return { sent };
}

/* ------------------------------- маршруты ------------------------------- */

const EventsBody = z.object({
  events: z.array(z.object({
    name: z.string().regex(/^[a-z_]{2,32}$/),
    props: z.record(z.string(), z.union([z.string().max(120), z.number(), z.boolean(), z.null()])).optional(),
    /** время на телефоне — события копятся пачкой; верим, если не дальше суток */
    at: z.number().optional(),
  })).max(50),
});

/** События «споткнулся» — их сводка в /admin/friction и красным в истории человека. */
const PROBLEM = ['signin_unreachable', 'js_error', 'api_error', 'rage_tap', 'dead_tap', 'disabled_tap', 'slow', 'toast'];

/**
 * Что в сводку «где спотыкаются» не идёт (29.10.2026: наверху стояло «Отдых окончен» — 31 раз).
 * Сообщение-подтверждение — «Отмечено», «…добавлено ✓», «Серия: 8 дней», подсказка веса —
 * значит, всё сработало. «Script error.» — сбой чужого скрипта при сворачивании, без подробностей.
 * В истории человека они остаются — там видно, что было вокруг.
 */
const FINE_TOAST = /✓\s*$|^(Отмечено|Сохранено|Готово|Отправлено|Скопировано|Серия:|Отдых окончен|Следующий подход|Вес в самый раз|Сегодня — |Связь вернулась|Норма воды|Все подходы сделаны)/;
export function notAProblem(name: string, p: Record<string, unknown>): boolean {
  if (name === 'toast') return FINE_TOAST.test(String(p.text ?? ''));
  if (name === 'js_error') return String(p.message ?? '') === 'Script error.';
  return false;
}

const DiagSchema = z.object({
  path: z.enum(['main', 'mirror', 'other']),
  attempts: z.number().int().min(0).max(10).optional(),
  code: z.string().max(40).optional(),
  online: z.boolean().optional(),
  net: z.string().max(10).nullable().optional(),
  initData: z.string().max(4096).optional(),
});

const RANGE = z.object({
  days: z.coerce.number().int().min(1).max(365).default(7),
  src: z.string().regex(/^[a-z0-9]{1,24}$/).optional(),
});

/** Сводка «где спотыкаются» за период — для /admin/friction (и проверки на живой базе). */
export async function frictionSummary(from: Date, to: Date) {
  // владельца и его проверки не считаем — смотрим на людей
  const admins = await prisma.user.findMany({ where: { telegramUserId: { in: adminIds() } }, select: { id: true } });
  const skip = new Set(admins.map((a) => a.id));
  const rows = await prisma.productEvent.findMany({
    where: { at: { gte: from, lte: to }, name: { in: [...PROBLEM, 'tap', 'app_hidden', 'screen'] } },
    orderBy: { at: 'desc' },
    take: 30_000,
    select: { name: true, userId: true, props: true },
  });
  type Agg = { name: string; key: string; path: string; n: number; users: Set<string> };
  const group = (list: typeof rows, keyOf: (p: Record<string, unknown>) => string) => {
    const m = new Map<string, Agg>();
    for (const r of list) {
      if (r.userId && skip.has(r.userId)) continue;
      const p = (r.props ?? {}) as Record<string, unknown>;
      const key = keyOf(p);
      const path = String(p.path ?? '');
      const id = `${r.name}|${key}|${path}`;
      const a = m.get(id) ?? { name: r.name, key, path, n: 0, users: new Set<string>() };
      a.n += 1; if (r.userId) a.users.add(r.userId);
      m.set(id, a);
    }
    // who — до трёх id: по ним разбор открывает человека (/admin/person/:id) и видит, что было до сбоя
    return [...m.values()].sort((x, y) => y.users.size - x.users.size || y.n - x.n).map((a) => ({ name: a.name, key: a.key, path: a.path, n: a.n, users: a.users.size, who: [...a.users].slice(0, 3) }));
  };
  // что именно: подпись кнопки, текст ошибки или сообщения, адрес запроса с кодом/временем
  const keyOfProblem = (p: Record<string, unknown>) => (p.via
    // не дозвались до сервера (signin_unreachable): каким путём, с каким кодом, какая сеть
    ? `не дозвались до сервера · путь ${String(p.via)} · ${String(p.code ?? '')}${p.net ? ` · сеть ${String(p.net)}` : ''}`
    : String(p.label ?? p.message ?? p.text ?? (p.route ? `${String(p.route)} · ${String(p.code ?? `${Math.round(Number(p.ms ?? 0) / 1000)} с`)}` : '')));
  const problems = group(rows.filter((r) => PROBLEM.includes(r.name) && !notAProblem(r.name, (r.props ?? {}) as Record<string, unknown>)), (p) => (
    // нет связи — это сеть человека, а не адрес: одной строкой, а не по строке на каждый запрос главной
    p.code === 'NETWORK_ERROR' ? 'нет связи с сервером' : keyOfProblem(p)
  )).slice(0, 40);
  const exits = group(rows.filter((r) => r.name === 'app_hidden'), () => '').slice(0, 15);
  const taps = group(rows.filter((r) => r.name === 'tap'), (p) => String(p.label ?? '')).slice(0, 30);
  // сколько в среднем смотрят экран (медиана): долго — думают или не понимают
  const times = new Map<string, number[]>();
  for (const r of rows) {
    if (r.name !== 'screen' || (r.userId && skip.has(r.userId))) continue;
    const p = (r.props ?? {}) as Record<string, unknown>;
    const ms = Number(p.ms); const fromPath = String(p.from ?? '');
    if (!fromPath || !Number.isFinite(ms) || ms <= 0 || ms > 30 * 60_000) continue;
    (times.get(fromPath) ?? times.set(fromPath, []).get(fromPath)!).push(ms);
  }
  const screens = [...times.entries()].map(([path, arr]) => {
    const sorted = arr.sort((a, b) => a - b);
    return { path, visits: arr.length, medianSec: Math.round(sorted[Math.floor(sorted.length / 2)]! / 1000) };
  }).sort((a, b) => b.visits - a.visits).slice(0, 20);
  return { problems, exits, taps, screens };
}

export function registerAnalytics(app: FastifyInstance) {
  // приложение присылает экраны, панели и кнопки пачкой
  app.post('/events', { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    const parsed = EventsBody.safeParse(req.body);
    if (!parsed.success) return fail('BAD_REQUEST', 'events');
    const body = parsed.data;
    const now = Date.now();
    await prisma.productEvent.createMany({
      data: body.events.map((e) => ({
        name: e.name,
        userId: c.userId,
        tenantId: c.tenantId || null,
        at: e.at && Math.abs(now - e.at) < DAY ? new Date(e.at) : new Date(now),
        props: { ...(e.props ?? {}), role: c.role },
      })),
    });
    // открыл через зеркало — основной ему не открывается: дальше кнопки бота ведут через развилку
    if (body.events.some((e) => e.name === 'session_start' && (e.props as Record<string, unknown> | undefined)?.path === 'mirror')) {
      void rememberFork(c.userId).catch(() => undefined);
    }
    return ok({ saved: body.events.length });
  });

  /**
   * «Уже видел» интерфейса (экскурсия, «Новое в Setly», праздники, подсказки) — на сервере.
   * Webview Telegram бывает теряет память телефона, а после переезда на setlyfit.ru она и
   * вовсе началась с нуля: экскурсия показывалась на каждом заходе (владелец 19.10.2026).
   */
  app.get('/me/flags', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    const u = await prisma.user.findUnique({ where: { id: c.userId }, select: { uiFlags: true } });
    return ok({ flags: (u?.uiFlags ?? {}) as Record<string, string> });
  });
  app.patch('/me/flags', { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    const parsed = z.object({ set: z.record(z.string().max(80), z.string().max(120).nullable()) }).safeParse(req.body);
    if (!parsed.success) return fail('BAD_REQUEST', 'flags');
    const u = await prisma.user.findUnique({ where: { id: c.userId }, select: { uiFlags: true } });
    const flags = { ...((u?.uiFlags ?? {}) as Record<string, string>) };
    for (const [k, v] of Object.entries(parsed.data.set)) {
      if (!/^fit\.[\w.:-]+$/.test(k)) continue;
      if (v == null) delete flags[k]; else flags[k] = v;
    }
    // не разрастаться без конца: держим последние 300 отметок
    const keys = Object.keys(flags);
    for (const k of keys.slice(0, Math.max(0, keys.length - 300))) delete flags[k];
    await prisma.user.update({ where: { id: c.userId }, data: { uiFlags: flags } });
    return ok({ saved: Object.keys(parsed.data.set).length });
  });

  app.get('/admin/whoami', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    return ok({ admin: await isAdmin(c.userId) });
  });

  app.get('/admin/stats', async (req) => {
    const denied = await adminGate(req); if (denied) return denied;
    const q = RANGE.safeParse(req.query);
    if (!q.success) return fail('BAD_REQUEST', 'days/src');
    const to = new Date();
    // «7 дней» — с начала дня неделю назад, чтобы столбики были целыми днями
    const from = dayStart(localDate(new Date(to.getTime() - (q.data.days - 1) * DAY), TZ));
    const people = await cohort(from, to, q.data.src);
    const all = q.data.src ? await cohort(from, to) : people;
    return ok({
      from: from.toISOString(),
      coach: funnel(people, 'coach'),
      self: funnel(people, 'self'),
      sources: bySource(all).map((r) => ({ ...r, name: srcName(r.source) })),
      days: byDay(people, from, to),
      people: people.slice(0, 300),
    });
  });

  /**
   * Где спотыкаются (21.10.2026, владелец: «чтобы я понимал, что они делают и где
   * спотыкаются»): ошибки, отказы сервера, «злые» и мимо-кнопок касания, сообщения об
   * ошибках, медленные экраны; где уходят из приложения; что нажимают чаще всего.
   * Считаем в коде по сырым событиям периода — людей пока немного.
   */
  app.get('/admin/friction', async (req) => {
    const denied = await adminGate(req); if (denied) return denied;
    const q = RANGE.safeParse(req.query);
    if (!q.success) return fail('BAD_REQUEST', 'days/src');
    const to = new Date();
    const from = dayStart(localDate(new Date(to.getTime() - (q.data.days - 1) * DAY), TZ));
    return ok({ from: from.toISOString(), ...(await frictionSummary(from, to)) });
  });

  app.get('/admin/person/:id', async (req) => {
    const denied = await adminGate(req); if (denied) return denied;
    const { id } = req.params as { id: string };
    // с касаниями событий много: последние 1500 — это несколько дней пользования
    const events = await prisma.productEvent.findMany({ where: { userId: id }, orderBy: { at: 'desc' }, take: 1500, select: { name: true, at: true, props: true } });
    return ok({ events: events.reverse().map((e) => ({ name: e.name, at: e.at.toISOString(), props: e.props })) });
  });

  /**
   * Вход не удался ни одной из трёх попыток (26.10.2026, «то с VPN, то без»): приложение рассказывает
   * об этом через ДРУГОЙ путь (основной ↔ зеркало, web/lib/paths.ts) — прямым путём сервер такие
   * случаи не видит вовсе. Открытая ручка: маленькое тело, жёсткий лимит. Данные входа Telegram
   * проверяем подписью и только для того, чтобы привязать событие к человеку; не храним.
   */
  app.post('/diag/unreachable', { bodyLimit: 8 * 1024, config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req) => {
    let raw: unknown = req.body;
    if (typeof raw === 'string') { try { raw = JSON.parse(raw); } catch { raw = null; } }
    const p = DiagSchema.safeParse(raw);
    if (!p.success) return fail('BAD_REQUEST', 'diag');
    const v = p.data.initData ? verifyInitData(p.data.initData) : null;
    const user = v ? await prisma.user.findUnique({ where: { telegramUserId: String(v.user.id) }, select: { id: true } }) : null;
    const { initData: _skip, ...props } = p.data;
    track('signin_unreachable', { userId: user?.id ?? null, props: { ...props, via: props.path, reported: req.headers['cf-worker'] ? 'mirror' : 'main' } });
    // не дозвался до основного (отчёт пришёл через зеркало) — то же, что вход через зеркало
    if (user && props.path === 'main') void rememberFork(user.id).catch(() => undefined);
    return ok({ ok: true });
  });

  // ссылка из ролика через чат с ботом: t.me/бот?start=src_ig
  onBotStart('src', async ({ chatId, from, param }) => {
    const source = sourceFrom(param);
    const { user, created } = await findOrCreateTelegramUser(String(from.id), {
      displayName: [from.first_name, from.last_name].filter(Boolean).join(' ') || 'Тренер',
    });
    await setSourceOnce(user.id, source);
    if (created) track('signup', { userId: user.id, props: { src: source, via: 'bot' } });
    track('bot_start', { userId: user.id, props: { src: source } });
    const member = await prisma.tenantMembership.findFirst({ where: { userId: user.id, status: 'active' } });
    await tgCall('sendMessage', {
      chat_id: chatId,
      text: member
        ? 'С возвращением! Открывайте кабинет.'
        : `${APP_NAME} — кабинет тренера прямо в Telegram.\n\n` +
          '• клиенты, программы и расписание в одном месте;\n' +
          '• клиент отмечает подходы с телефона, а вы видите его прогресс и самочувствие;\n' +
          '• бот сам напоминает клиентам о тренировках и продлении пакета.\n\n' +
          'Первые 3 клиента — бесплатно. Нажмите кнопку и выберите «Я тренер».',
      reply_markup: { inline_keyboard: [[{ text: `▶ Открыть ${APP_NAME}`, web_app: { url: appUrl(`/?src=${source ?? ''}`) } }]] },
    });
  });

}

/** /stats в боте — только владельцу. */
export async function statsCommand(tgId: string): Promise<string | null> {
  if (!adminIds().includes(tgId)) return null;
  const now = new Date();
  const today = dayStart(localDate(now, TZ));
  const [t, w] = await Promise.all([
    digestText(today, now, `${APP_NAME} сегодня`),
    digestText(new Date(today.getTime() - 6 * DAY), now, 'За 7 дней'),
  ]);
  return `${t}\n\n${w}`;
}
