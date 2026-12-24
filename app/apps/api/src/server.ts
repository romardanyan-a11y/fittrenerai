import { registerStreak } from './streak.js';
import { randomUUID } from 'node:crypto';
import { createGunzip } from 'node:zlib';
import Fastify from 'fastify';
import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import { z } from 'zod';
import { prisma, Prisma, syncCatalogExtras } from '@fit/db';
import {
  searchExercises, type SearchableExercise,
  readinessStatus, averageReadiness, e1rm, fatigueStatusBand, computeReadiness, recoveryMultiplier, habitRecoveryFactor, habitBoostPct, sortForCatalog,
  nutritionTargets, goalFromText, MAX_PROGRAM_WEEKS, startDecision, type ActivityLevel, historyBySession,
} from '@fit/domain';
import { EXERCISE_ALIASES, isCoreExercise, popularRank } from '@fit/shared/data';
import { GenerateWorkoutRequestSchema, AnketaSchema, MeasurementZoneSchema, DEFAULT_MEASUREMENT_ZONES, CONSTRAINT_TYPES, SELF_TENANT, type MeasurementZone, type MuscleReadiness, type MuscleSlug, type Exercise } from '@fit/shared';
import { issueToken, findOrCreateTelegramUser, revokeToken, extendToken } from './auth.js';
import { installClientGate } from './client-gate.js';
import { installSecurityHeaders, installErrorHandler, trustProxyOption } from './security.js';
import { registerAnalytics, track, setSourceOnce, sourceFrom } from './analytics.js';
import { registerWebLogin } from './web-login.js';
import { registerMcp } from './mcp.js';
import { isMcpInternal } from './mcp-kit.js';
import {
  parseTextAI, generateAI, generateDeterministic, generateWeekAI, generateNutritionAI, aiLive, type GenerateContext,
} from './ai.js';
import { ok, fail, ctx, canAccessClient, ownClientId } from './http.js';
import { checkAndCountUsage, countWithLimit, refundUsage, entitlement, startTrialIfNew } from './entitlements.js';
import { registerBilling } from './billing.js';
import { acceptBazaLogin, registerTelegram, requestAttach, promptCoachSwitch, tellInviteTaken, INVITE_TAKEN_TEXT, inviteCodeFull, setupTelegramWebhook, tgCall, openAppKeyboard, verifyInitData, markMainBotChat, telegramConfigured } from './telegram-bot.js';
import { registerReferral, attachCoachByReferral } from './referral.js';
import { registerWeekReview } from './week-review.js';
import { registerFeatures, onWorkoutCompleted, saveReadinessAfterWorkout, mediaIdFor, GIFS_ON, anketaOf, fillPrev, loadWorkout, workoutDto } from './features.js';
import { lockWorkoutRun, liveWorkoutOf } from './workout-run.js';
import { registerMedia, migrateTelegramMedia, sweepUnusedMedia } from './media.js';
import { registerReminders } from './reminders.js';
import { bazaToken, registerBaza, setupBazaWebhook } from './baza-bot.js';
import { hasBazaProgram, registerBazaPlanApp } from './baza-plan-app.js';
import { noteFriendInvite } from './referral.js';
import { transcribe } from './stt.js';
import { registerInvoices } from './invoices.js';
import { registerCalendar } from './calendar.js';
import { registerErrors } from './errors.js';
import { registerBooking } from './booking.js';
import { registerClientContent, saveNutritionPlan } from './client-content.js';
import { registerHabits } from './habits.js';
import { registerCoachChat } from './coach-chat.js';
import { registerChat } from './chat.js';
import { registerGyms, gymHints } from './gyms.js';
import { registerCoachRecipes } from './coach-recipes.js';
import { registerConsent } from './consent.js';
import { registerAccount } from './account.js';
import { registerFirstSteps } from './first-steps.js';
import { registerJournal } from './journal.js';
import { registerNutrition, clientTargets, anketaField } from './nutrition.js';
import { registerCoachLink, countRealClients } from './coach-link.js';
import { registerCoachDay } from './coach-day.js';
import { registerInsights } from './insights.js';
import { localDate, localDayRange, addDays, dateWeekday } from './time.js';
import { plannedRange } from './program-schedule.js';
import { activePause, pausesOf } from './pauses.js';
import { readinessCache, READINESS_TTL_MS, invalidateReadiness, type LiveReadiness } from './readiness-cache.js';
import { adjustWorkoutForDay, setReadinessProvider, loadAdjustDto } from './day-adjust.js';
import { registerImport } from './import.js';
import { registerWeeklyReports } from './weekly-reports.js';
import { registerExmedia } from './exmedia.js';
import { registerRostSite } from './rost-site.js';
import { registerTribute } from './baza-tribute.js';
import { registerWebStatic, rewriteRequestUrl } from './web-static.js';
import { registerPrograms, programCandidates, resolveStrength, applyStrengthWeights, normalizeWorkoutDose, levelOf, legacyBaseWeight, baselinesSummary } from './programs.js';
import { APP_NAME, isTimedExercise, timedSeconds } from '@fit/shared';

const PORT = Number(process.env.PORT ?? 8787);
const DEV = process.env.NODE_ENV !== 'production';

/* ---- fail fast on missing production config (better than dying on first request) ---- */
if (!DEV) {
  const required = ['DATABASE_URL', 'TELEGRAM_BOT_TOKEN', 'INVITE_SECRET', 'APP_URL', 'ALLOWED_ORIGINS'];
  const missing = required.filter((k) => !process.env[k]);
  if (missing.length) throw new Error(`Missing required env vars in production: ${missing.join(', ')}`);
}

const app = Fastify({
  logger: DEV ? true : { level: 'info', redact: ['req.headers.authorization'] },
  bodyLimit: 64 * 1024, // 64 KB — largest legit payload is a parsed workout text
  // за своим прокси (nginx) адрес клиента — в X-Forwarded-For (security.ts). Без этого все клиенты
  // для лимита запросов — один адрес прокси, и общий потолок 300/мин делился бы на всех сразу
  trustProxy: trustProxyOption(process.env.TRUST_PROXY),
  // сайт и сервер на одном адресе (Render с WEB_DIST): /api/* — снимаем префикс, как воркер
  // и Caddy; страницы сайта — в раздачу сайта (web-static.ts). Своих маршрутов на /api нет
  rewriteUrl: (req) => rewriteRequestUrl(req.url ?? '/', req.method, req.headers.accept),
});
// Заголовки всем ответам и 500 без внутренностей Prisma (security.ts)
installSecurityHeaders(app, { production: !DEV });
installErrorHandler(app);
// Сжатое тело запроса (Content-Encoding: gzip). Из России соединение с Cloudflare рвётся на
// больших загрузках (~20 КБ+): программа на 13 недель — 90 КБ JSON, сжатая — около 10 КБ.
// Лимит маршрута (bodyLimit) Fastify считает по уже распакованным байтам — «бомба» не пройдёт.
app.addHook('preParsing', async (req, _reply, payload) => {
  if (String(req.headers['content-encoding'] ?? '').toLowerCase() !== 'gzip') return payload;
  const out = payload.pipe(createGunzip()) as unknown as typeof payload & { receivedEncodedLength?: number };
  // Content-Length сверяется с принятыми (сжатыми) байтами, а не с распакованными
  let received = 0;
  payload.on('data', (c: Buffer) => { received += c.length; out.receivedEncodedLength = received; });
  return out;
});
// пустое JSON-тело (POST/DELETE без body) → {} вместо 400 FST_ERR_CTP_EMPTY_JSON_BODY
app.addContentTypeParser('application/json', { parseAs: 'string' }, (_req, body, done) => {
  if (body === '' || body == null) return done(null, {});
  try {
    done(null, JSON.parse(body as string));
  } catch (e) {
    (e as { statusCode?: number }).statusCode = 400;
    done(e as Error, undefined);
  }
});
// prod: explicit origin whitelist; dev: allow all (Vite on random ports)
const origins = (process.env.ALLOWED_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
await app.register(cors, { origin: origins.length > 0 ? origins : DEV });
// global per-IP ceiling; внутренние вызовы Setly для Claude — мимо (mcp-kit.ts, isMcpInternal)
await app.register(rateLimit, { max: 300, timeWindow: '1 minute', allowList: (req) => isMcpInternal(req) });

/* ---- Zod body validation helper: returns null and a uniform 400 shape on bad input ---- */
function parseBody<S extends z.ZodTypeAny>(schema: S, body: unknown): z.infer<S> | null {
  const r = schema.safeParse(body ?? {});
  return r.success ? r.data : null;
}
const BAD = () => fail('BAD_REQUEST', 'Некорректные данные запроса');

// Клиент видит только свои данные — заслон на шаблоне маршрута (client-gate.ts)
installClientGate(app, { session: ctx, ownClientId });

/* =============================== AUTH =============================== */
const AUTH_RATE = { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } };

app.post('/auth/telegram', AUTH_RATE, async (req) => {
  const body = parseBody(z.object({ initData: z.string().max(8192).optional() }), req.body);
  if (!body) return BAD();
  const { initData } = body;
  let tgId: string | null = null;
  let displayName = 'Тренер';
  let startParam: string | undefined;
  let photoUrl: string | undefined;
  let username: string | undefined;
  let isDevFallback = false;

  let viaMainBot = false;
  let viaBaza = false;
  let allowsWrite = false;
  if (initData && telegramConfigured) {
    // открыть приложение можно из чата прежнего бота и нового — подпись любого из них
    const v = verifyInitData(initData);
    if (!v) return fail('AUTH_INVALID', 'initData invalid or expired');
    const u = v.user;
    viaMainBot = v.viaMain;
    viaBaza = v.viaBaza === true;
    allowsWrite = u.allowsWriteToPm === true;
    tgId = u.id;
    displayName = [u.firstName, u.lastName].filter(Boolean).join(' ') || u.username || 'Тренер';
    startParam = u.startParam;
    photoUrl = u.photoUrl;
    username = u.username;
  } else if (DEV) {
    tgId = '100200300'; // dev fallback → demo coach
    displayName = 'Илья Тренер';
    isDevFallback = true;
  } else {
    return fail('AUTH_REQUIRED', 'initData required');
  }
  return ok(await telegramSession({ tgId, displayName, startParam, photoUrl, username, isDevFallback, viaMainBot, viaBaza, allowsWrite }));
});

/**
 * Сессия человека по его Telegram id — после проверки initData (вход из Telegram) или после
 * «Войти» в чате бота (вход на сайт, web-login.ts): одна логика ролей и тенантов на оба пути.
 */
async function telegramSession(o: {
  tgId: string; displayName: string; startParam?: string; photoUrl?: string; username?: string;
  isDevFallback?: boolean; viaMainBot?: boolean; viaBaza?: boolean; allowsWrite?: boolean;
}) {
  const { tgId, displayName, startParam, photoUrl, username, isDevFallback = false, viaMainBot = false, viaBaza = false, allowsWrite = false } = o;
  // приглашённый клиент: t.me/<bot>/app?startapp=inv_… → HMAC-проверка + привязка к тенанту тренера
  let invitedTenantId: string | null = null;
  let coachSwitch: { code: string; coachName: string; leaving: string | null } | undefined;
  if (startParam?.startsWith('inv_')) {
    const invited = await requestAttach(startParam, tgId, displayName);
    if (invited.status === 'attached') invitedTenantId = invited.tenantId;
    // есть тренер или анкета: вопрос — в чате с ботом, а вход идёт как обычно, ничего не меняя
    if (invited.status === 'confirm') {
      // не ждём: таймаут отправки 15 с, а первая попытка входа — 8 с
      void promptCoachSwitch(tgId, tgId, invited, true).catch((e) => app.log.warn({ e }, 'coach switch prompt failed'));
      // бот может не суметь написать (человек его не запускал или заблокировал), а человек уже в приложении:
      // тот же вопрос там. Согласие — только нажатием, через /auth/redeem-invite
      coachSwitch = { code: invited.code, coachName: invited.coachName, leaving: invited.leaving };
    }
    // чужая личная ссылка: вход идёт как обычно, причину говорит бот (не ждём его, как и вопрос выше)
    if (invited.status === 'taken') void tellInviteTaken(tgId).catch((e) => app.log.warn({ e }, 'invite taken notice failed'));
  }

  const found = await findOrCreateTelegramUser(tgId, { displayName, telegramPhotoUrl: photoUrl ?? null });
  let user = found.user;
  // открыл из чата основного бота и разрешил ему писать — уведомления дальше от него
  if (viaMainBot && allowsWrite) await markMainBotChat(tgId);
  const isNewUser = found.created;
  // статистика: откуда пришёл (метка ссылки из ролика — один раз) и что открыл приложение
  const source = startParam?.startsWith('src_') || startParam?.startsWith('ref_') || startParam?.startsWith('fr_') || startParam?.startsWith('rost_') ? sourceFrom(startParam) : viaBaza ? 'baza' : null;
  await setSourceOnce(user.id, source);
  // «Позови друга»: новому — запомнить, кто позвал; месяц Setly Pro обоим — после первой тренировки
  if (isNewUser && startParam?.startsWith('fr_')) await noteFriendInvite(startParam, user.id).catch(() => undefined);
  if (username && username !== user.telegramUsername) {
    await prisma.user.update({ where: { id: user.id }, data: { telegramUsername: username } }).catch(() => undefined);
  }
  if (isNewUser) track('signup', { userId: user.id, props: { src: source, via: 'app' } });
  track('app_open', { userId: user.id, props: { src: source, invited: Boolean(invitedTenantId) } });
  if (!isNewUser && photoUrl && photoUrl !== user.telegramPhotoUrl) {
    // фото профиля могло смениться с прошлого входа — держим свежим
    user = await prisma.user.update({ where: { id: user.id }, data: { telegramPhotoUrl: photoUrl } });
  }
  // приоритет owner/coach: тенант тренера теперь заводится только осознанно (через выбор
  // роли/become-coach/реферал), поэтому если он есть — человек прежде всего тренер и должен
  // попадать в СВОЙ кабинет, а не «залипать» в клиентском виде чужого тенанта. Чистый клиент
  // (без owner-мембершипа) по-прежнему видит клиентский экран.
  // Своё пространство «занимаюсь сам» — последним: если человек потом пришёл к тренеру
  // по приглашению, он должен попадать к тренеру, а не залипать в самостоятельных.
  // только действующие: от кого ушёл (status 'left'), к тому вход не ведёт
  const memberships = await prisma.tenantMembership.findMany({ where: { userId: user.id, status: 'active' }, include: { tenant: true } });
  const coachM = memberships.find((m) => (m.role === 'owner' || m.role === 'coach') && m.tenant.type !== SELF_TENANT);
  const clientM = (invitedTenantId && memberships.find((m) => m.role === 'client' && m.tenantId === invitedTenantId))
    || memberships.find((m) => m.role === 'client');
  // Пришёл по приглашению — ведём к пригласившему тренеру. И вообще: пустой кабинет
  // тренера (ни одного клиента — обычно «Я тренер», нажатое по ошибке) не должен
  // перебивать то, что человек — клиент у настоящего тренера.
  let preferClient = Boolean(invitedTenantId && clientM?.tenantId === invitedTenantId);
  if (!preferClient && coachM && clientM) {
    preferClient = (await prisma.client.count({ where: { tenantId: coachM.tenantId, NOT: { userId: user.id } } })) === 0;
  }
  let membership = (preferClient ? clientM : coachM)
    ?? coachM
    ?? clientM
    ?? memberships.find((m) => m.tenant.type === SELF_TENANT)
    ?? memberships[0] ?? null;
  // из бота «БАЗА» открывают свою тренировку: у тренера и у клиента это их пространство «занимаюсь сам»
  if (viaBaza && !invitedTenantId) {
    const own = memberships.find((m) => m.tenant.type === SELF_TENANT);
    if (own && await hasBazaProgram(own.tenantId)) membership = own;
  }
  let createdOwnerTenant = false;

  // кому сразу заводим тренерский тенант, а кому показываем экран выбора роли:
  // - dev-фолбэк (без initData) → сразу тренер, не мешаем разработке
  // - пришёл по реферальной ссылке другого тренера (ref_) → намерение стать тренером
  // остальные холодные входы без приглашения → «гость», роль выберет на экране (не создаём пустой тенант молча)
  const wantsCoach = isDevFallback || startParam?.startsWith('ref_');
  if (!membership && wantsCoach) {
    const tenant = await prisma.tenant.create({ data: { name: `${displayName} · Тренинг`, type: 'solo_coach' } });
    membership = await prisma.tenantMembership.create({
      data: { tenantId: tenant.id, userId: user.id, role: 'owner', status: 'active' },
      include: { tenant: true },
    });
    await prisma.coachProfile.create({ data: { tenantId: tenant.id, userId: user.id } });
    createdOwnerTenant = true;
    track('role_coach', { userId: user.id, tenantId: tenant.id, props: { via: 'link' } });
    // новому тренеру — 14 дней Pro (решение владельца 07.10.2026)
    await startTrialIfNew(tenant.id).catch(() => undefined);
  }

  if (!membership) {
    // гость: пользователь заведён, но тенанта/роли ещё нет — фронт покажет выбор «тренер / жду приглашения»
    const token = await issueToken({ userId: user.id, tenantId: '', role: 'guest' });
    return {
      user: { id: user.id, displayName: user.displayName ?? displayName, telegramUserId: tgId, avatarFileId: user.avatarFileId, telegramPhotoUrl: user.telegramPhotoUrl },
      tenant: { id: '', name: '', type: 'guest' },
      role: 'guest',
      sessionToken: token,
      ...(coachSwitch ? { coachSwitch } : {}),
    };
  }

  // реферал: награда рефереру только когда по ref_-ссылке пришёл НОВЫЙ тренер
  // (свежий пользователь, впервые создавший собственный тенант-owner) — не клиент.
  if (startParam?.startsWith('ref_') && isNewUser && createdOwnerTenant) {
    await attachCoachByReferral(startParam, user.id, membership.tenantId);
  }
  const token = await issueToken({ userId: user.id, tenantId: membership.tenantId, role: membership.role });
  return {
    user: { id: user.id, displayName: user.displayName ?? displayName, telegramUserId: tgId, avatarFileId: user.avatarFileId, telegramPhotoUrl: user.telegramPhotoUrl },
    tenant: { id: membership.tenant.id, name: membership.tenant.name, type: membership.tenant.type },
    role: membership.role,
    sessionToken: token,
    ...(coachSwitch ? { coachSwitch } : {}),
  };
}

// вход на сайт через бота — та же сессия, что из Telegram
registerWebLogin(app, telegramSession);
// Setly в Claude: MCP-сервер и вход для него через бота (mcp.ts, mcp-oauth.ts)
registerMcp(app);

/**
 * Сохранённая сессия сайта: приложение вне Telegram держит токен у себя и при запуске
 * спрашивает, кто это (роль и тенант — те, с которыми входили). Истекла — экран входа.
 */
app.get('/auth/session', async (req) => {
  const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
  const [user, tenant] = await Promise.all([
    prisma.user.findUnique({ where: { id: c.userId } }),
    c.tenantId ? prisma.tenant.findUnique({ where: { id: c.tenantId } }) : null,
  ]);
  if (!user) return fail('AUTH_REQUIRED', 'login');
  await extendToken(req.headers.authorization);
  const token = (req.headers.authorization ?? '').replace(/^Bearer\s+/i, '');
  return ok({
    user: { id: user.id, displayName: user.displayName ?? 'Тренер', telegramUserId: user.telegramUserId, avatarFileId: user.avatarFileId, telegramPhotoUrl: user.telegramPhotoUrl },
    tenant: tenant ? { id: tenant.id, name: tenant.name, type: tenant.type } : { id: '', name: '', type: 'guest' },
    role: tenant ? c.role : 'guest',
    sessionToken: token,
  });
});

// «Выйти» на сайте: токен перестаёт действовать сразу
app.post('/auth/logout', async (req) => {
  await revokeToken(req.headers.authorization);
  return ok({ done: true });
});

/* ---- guest выбирает роль: стать тренером или привязаться к тренеру по коду приглашения ---- */
app.post('/auth/become-coach', AUTH_RATE, async (req) => {
  const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
  const user = await prisma.user.findUnique({ where: { id: c.userId } });
  if (!user) return fail('AUTH_REQUIRED', 'login');
  // Транзакция + advisory-lock по пользователю: параллельные/повторные become-coach
  // (двойной тап, перезагрузка на «просыпающемся» хостинге) сериализуются — второй
  // дождётся первого и переиспользует уже созданный тенант, а не заведёт дубль.
  const membership = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('become-coach'), hashtext(${user.id}))`;
    const existing = await tx.tenantMembership.findFirst({
      where: { userId: user.id, role: { in: ['owner', 'coach'] }, tenant: { type: { not: SELF_TENANT } } }, include: { tenant: true },
    });
    if (existing) return existing;
    const displayName = user.displayName ?? 'Тренер';
    const tenant = await tx.tenant.create({ data: { name: `${displayName} · Тренинг`, type: 'solo_coach' } });
    const m = await tx.tenantMembership.create({
      data: { tenantId: tenant.id, userId: user.id, role: 'owner', status: 'active' }, include: { tenant: true },
    });
    await tx.coachProfile.create({ data: { tenantId: tenant.id, userId: user.id } });
    return m;
  });
  // новому тренеру — 14 дней Pro (у кабинета ещё не было ни одной подписки)
  await startTrialIfNew(membership.tenantId).catch(() => undefined);
  track('role_coach', { userId: user.id, tenantId: membership.tenantId });
  const token = await issueToken({ userId: user.id, tenantId: membership.tenantId, role: membership.role });
  return ok({
    user: { id: user.id, displayName: user.displayName ?? 'Тренер', telegramUserId: user.telegramUserId, avatarFileId: user.avatarFileId, telegramPhotoUrl: user.telegramPhotoUrl },
    tenant: { id: membership.tenant.id, name: membership.tenant.name, type: membership.tenant.type },
    role: membership.role, sessionToken: token,
  });
});

/**
 * «Занимаюсь сам»: своё пространство, где человек и владелец, и единственный клиент.
 * Владельцем — чтобы ему были доступны все инструменты тренера над собой (программа
 * с ИИ, расписание, замена упражнений) без отдельной ветки прав на сервере.
 */
async function ensureSelf(userId: string) {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
  let created = false;
  const membership = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('become-self'), hashtext(${user.id}))`;
    const existing = await tx.tenantMembership.findFirst({
      where: { userId: user.id, tenant: { type: SELF_TENANT } }, include: { tenant: true },
    });
    if (existing) return existing;
    const displayName = user.displayName ?? 'Спортсмен';
    const tenant = await tx.tenant.create({ data: { name: `${displayName} · Сам`, type: SELF_TENANT } });
    const m = await tx.tenantMembership.create({
      data: { tenantId: tenant.id, userId: user.id, role: 'owner', status: 'active' }, include: { tenant: true },
    });
    // утренний план тренера и продления пакетов — про чужих клиентов, себе они не нужны
    const coach = await tx.coachProfile.create({
      data: { tenantId: tenant.id, userId: user.id, morningPlan: false, renewalOffers: false },
    });
    await tx.client.create({
      data: { tenantId: tenant.id, coachId: coach.id, userId: user.id, fullName: displayName, status: 'active' },
    });
    created = true;
    return m;
  });
  if (created) {
    // 14 дней Setly Pro (когда оплата подключена; до этого и так всё открыто)
    await startTrialIfNew(membership.tenantId).catch(() => undefined);
    track('role_self', { userId: user.id, tenantId: membership.tenantId });
  }
  return membership;
}
async function selfSession(userId: string) {
  const membership = await ensureSelf(userId);
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
  const token = await issueToken({ userId: user.id, tenantId: membership.tenantId, role: membership.role });
  return {
    user: { id: user.id, displayName: user.displayName ?? 'Спортсмен', telegramUserId: user.telegramUserId, avatarFileId: user.avatarFileId, telegramPhotoUrl: user.telegramPhotoUrl },
    tenant: { id: membership.tenant.id, name: membership.tenant.name, type: membership.tenant.type },
    role: membership.role, sessionToken: token,
  };
}
app.post('/auth/become-self', AUTH_RATE, async (req) => {
  const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
  if (!(await prisma.user.count({ where: { id: c.userId } }))) return fail('AUTH_REQUIRED', 'login');
  return ok(await selfSession(c.userId));
});

app.post('/auth/redeem-invite', AUTH_RATE, async (req) => {
  const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
  // consented — только когда человек сам ввёл код в форме или нажал «Перейти». Автоматический вызов его
  // не передаёт: тогда при риске ответ несёт вопрос (coachSwitch), а человек остаётся, где был
  const body = parseBody(z.object({ code: z.string().min(1).max(256), consented: z.boolean().optional() }), req.body);
  if (!body) return BAD();
  const user = await prisma.user.findUnique({ where: { id: c.userId } });
  if (!user?.telegramUserId) return fail('AUTH_REQUIRED', 'нужен вход через Telegram');
  // принимаем и голый код, и ссылку (обрезаем хвост &utm=…), и код без «inv_» — как его продиктовал тренер
  const raw = body.code.trim();
  // короткий код из 6 символов (продиктовал тренер) resolveInviteCode понимает сам
  const code = /inv_/.test(raw) ? raw.replace(/^.*?(inv_[^/?#&\s]+).*$/, '$1') : raw;
  if (await inviteCodeFull(code)) return fail('COACH_FULL', 'У тренера сейчас нет свободных мест — мы сообщили ему.');
  const res = await requestAttach(code, user.telegramUserId, user.displayName ?? 'Клиент', { consented: body.consented === true });
  const userDto = { id: user.id, displayName: user.displayName ?? 'Клиент', telegramUserId: user.telegramUserId, avatarFileId: user.avatarFileId, telegramPhotoUrl: user.telegramPhotoUrl };
  if (res.status === 'confirm') {
    const tenant = c.tenantId ? await prisma.tenant.findUnique({ where: { id: c.tenantId } }) : null;
    return ok({
      user: userDto,
      tenant: tenant ? { id: tenant.id, name: tenant.name, type: tenant.type } : { id: '', name: '', type: 'guest' },
      role: c.role, sessionToken: await issueToken({ userId: user.id, tenantId: c.tenantId, role: c.role }),
      coachSwitch: { code: res.code, coachName: res.coachName, leaving: res.leaving },
    });
  }
  // код тот же, что у неподошедшей ссылки: экраны говорят «попроси тренера прислать ссылку заново»
  if (res.status === 'taken') return fail('INVALID_INVITE', INVITE_TAKEN_TEXT);
  const attached = res.status === 'attached' ? res : null;
  if (!attached) return fail('INVALID_INVITE', 'Код приглашения не подошёл. Проверьте ссылку или попросите новую.');
  const membership = await prisma.tenantMembership.findFirst({
    where: { userId: user.id, tenantId: attached.tenantId }, include: { tenant: true },
  });
  if (!membership) return fail('INVALID_INVITE', 'not attached');
  const token = await issueToken({ userId: user.id, tenantId: membership.tenantId, role: membership.role });
  return ok({
    user: userDto,
    tenant: { id: membership.tenant.id, name: membership.tenant.name, type: membership.tenant.type },
    role: membership.role, sessionToken: token,
  });
});

/* =============================== helpers =============================== */
/** За пределами этого окна усталость от подхода уже физически неотличима от нуля у любой группы мышц. */
const READINESS_WINDOW_DAYS = 21;


/*
 * Готовность мышц считается пачкой и помнится минуту. Каждый запрос к базе идёт
 * ~150 мс (API и база в разных регионах): раньше список клиентов считал её для
 * каждого отдельно — по 3–6 запросов на человека, секунды ожидания. Теперь — один
 * набор запросов на всех, а повторные экраны (карточка, готовность, список) берут
 * посчитанное. Минуты хватает: готовность меняется от тренировки (кэш сбрасываем)
 * и медленно дрейфует со временем.
 */

/** Группы мышц — справочник, меняется только сидом: держим в памяти. */
let muscleGroupsCache: { at: number; value: Awaited<ReturnType<typeof prisma.muscleGroup.findMany>> } | null = null;
async function muscleGroups() {
  if (muscleGroupsCache && Date.now() - muscleGroupsCache.at < 10 * 60_000) return muscleGroupsCache.value;
  const value = await prisma.muscleGroup.findMany();
  muscleGroupsCache = { at: Date.now(), value };
  return value;
}

/**
 * Живой расчёт готовности мышц: реальное время между завершением тренировки и
 * «сейчас» подставляется в decay при каждом чтении — мышцы «зеленеют» сами по
 * себе, без новой тренировки. Заменяет чтение замороженных ReadinessScore.
 * recoveryMult персонализирует скорость восстановления под конкретного клиента
 * (возраст + уровень + недавняя болезненность из чек-инов).
 */
async function liveReadinessMany(tenantId: string, clientIds: string[]): Promise<Map<string, LiveReadiness>> {
  const out = new Map<string, LiveReadiness>();
  const now = Date.now();
  const missing: string[] = [];
  for (const id of clientIds) {
    const hit = readinessCache.get(`${tenantId}:${id}`);
    if (hit && now - hit.at < READINESS_TTL_MS) out.set(id, hit.value);
    else missing.push(id);
  }
  if (!missing.length) return out;

  const since = new Date(now - READINESS_WINDOW_DAYS * 24 * 60 * 60 * 1000);
  // привычки сегодня и вчера ускоряют восстановление (habitRecoveryFactor)
  const habitSince = localDate(new Date(now - 86_400_000));
  const [workouts, clients, checkins, habitDays, doneCounts] = await Promise.all([
    prisma.workout.findMany({
      where: { tenantId, clientId: { in: missing }, status: 'completed', completedAt: { gte: since } },
      include: {
        exercises: {
          include: {
            exercise: { include: { muscles: { include: { muscleGroup: true } } } },
            sets: { where: { completed: true } },
          },
        },
      },
    }),
    prisma.client.findMany({ where: { id: { in: missing }, tenantId }, select: { id: true, birthDate: true, experienceLevel: true } }),
    prisma.dailyCheckIn.findMany({
      where: { tenantId, clientId: { in: missing }, date: { gte: new Date(now - 14 * 24 * 60 * 60 * 1000) } },
      select: { clientId: true, soreness: true },
    }),
    prisma.clientHabitDay.findMany({
      where: { tenantId, clientId: { in: missing }, date: { gte: habitSince } },
      select: { clientId: true, done: true },
    }),
    // сколько тренировок уже сделано — новичку от этого зависит срок восстановления
    // (первые тренировки — непривычная нагрузка, см. recoveryMultiplier)
    prisma.workout.groupBy({ by: ['clientId'], where: { tenantId, clientId: { in: missing }, status: 'completed' }, _count: { _all: true } }),
  ]);

  for (const clientId of missing) {
    const client = clients.find((c) => c.id === clientId);
    const soreness = checkins.filter((c) => c.clientId === clientId).map((c) => c.soreness);
    const age = client?.birthDate ? Math.floor((now - client.birthDate.getTime()) / (365.25 * 86_400_000)) : null;
    const avgSoreness = soreness.length ? soreness.reduce((a, b) => a + b, 0) / soreness.length : null;
    const habitFactor = habitRecoveryFactor(habitDays.filter((h) => h.clientId === clientId).flatMap((h) => h.done));
    const workoutsDone = doneCounts.find((d) => d.clientId === clientId)?._count._all ?? 0;
    const recoveryMult = recoveryMultiplier({ age, level: client?.experienceLevel ?? null, avgSoreness, workoutsDone }) * habitFactor;
    const habitBoost = habitBoostPct(habitFactor);
    const mine = workouts.filter((w) => w.clientId === clientId);
    let value: LiveReadiness;
    if (!mine.length) {
      value = { scores: {}, recoveryMult, habitBoostPct: habitBoost };
    } else {
      // лучший e1RM по каждому упражнению в окне — знаменатель для intensityFactor
      const bestE1rm = new Map<string, number>();
      for (const w of mine) {
        for (const we of w.exercises) {
          for (const st of we.sets) {
            const est = e1rm(Number(st.actualWeightKg ?? st.plannedWeightKg ?? 0), st.actualReps ?? st.plannedReps ?? 0);
            if (est > (bestE1rm.get(we.exerciseId) ?? 0)) bestE1rm.set(we.exerciseId, est);
          }
        }
      }
      const fatigueSets = mine.flatMap((w) => {
        const daysSince = w.completedAt ? (now - w.completedAt.getTime()) / 86_400_000 : READINESS_WINDOW_DAYS;
        return w.exercises.flatMap((we) => {
          const contributions = Object.fromEntries(we.exercise.muscles.map((m) => [m.muscleGroup.slug, Number(m.contribution)]));
          const best = bestE1rm.get(we.exerciseId) ?? 0;
          return we.sets.map((st) => {
            const est = e1rm(Number(st.actualWeightKg ?? st.plannedWeightKg ?? 0), st.actualReps ?? st.plannedReps ?? 0);
            const intensityFactor = best > 0 && est > 0 ? est / best : 1;
            return {
              contributions, rpe: st.rpe != null ? Number(st.rpe) : null,
              setType: st.setType, daysSince, intensityFactor,
              reps: st.actualReps ?? st.plannedReps ?? null,
            };
          });
        });
      });
      value = { scores: computeReadiness(fatigueSets, recoveryMult), recoveryMult, habitBoostPct: habitBoost };
    }
    readinessCache.set(`${tenantId}:${clientId}`, { at: now, value });
    out.set(clientId, value);
  }
  return out;
}

async function computeLiveReadiness(tenantId: string, clientId: string): Promise<LiveReadiness> {
  return (await liveReadinessMany(tenantId, [clientId])).get(clientId) ?? { scores: {}, recoveryMult: 1 };
}
// поправка весов на самочувствие берёт готовность мышц отсюда (day-adjust.ts)
setReadinessProvider(computeLiveReadiness);

async function readinessDto(tenantId: string, clientId: string): Promise<MuscleReadiness[]> {
  const [groups, live] = await Promise.all([
    muscleGroups(),
    computeLiveReadiness(tenantId, clientId),
  ]);
  return groups.map((g): MuscleReadiness => {
    const score = g.slug in live.scores ? live.scores[g.slug]! : null;
    // recoveryMultiplier дублируется в каждом элементе (одинаков для клиента) —
    // так фронт берёт его из любой мышцы для прогноза ETA/слайдера, не меняя форму ответа.
    return { muscle: g.slug as MuscleSlug, score, status: readinessStatus(score), recoveryMultiplier: live.recoveryMult, habitBoostPct: live.habitBoostPct ?? 0 };
  });
}

async function clientDto(tenantId: string, c: { id: string; fullName: string; sex: string | null; birthDate?: Date | null; currentWeightKg: unknown; heightCm?: unknown; activityLevel?: string | null; experienceLevel: string | null; primaryGoal: string | null; environment: string | null; status: string; avatarFileId?: string | null; questionnaire?: unknown; userId?: string | null; pauses?: unknown }, viewerUserId?: string) {
  const live = await computeLiveReadiness(tenantId, c.id);
  const avg = averageReadiness(Object.values(live.scores));
  return {
    id: c.id, fullName: c.fullName, sex: c.sex,
    currentWeightKg: c.currentWeightKg ? Number(c.currentWeightKg) : null,
    // рост и активность — в анкете клиента у тренера и в правке его данных
    heightCm: c.heightCm ? Number(c.heightCm) : null,
    activityLevel: (c.activityLevel ?? null) as 'sedentary' | 'light' | 'active' | 'heavy' | null,
    experienceLevel: c.experienceLevel, primaryGoal: c.primaryGoal, environment: c.environment,
    status: c.status, avgReadiness: avg, lastVisit: '', todayWorkouts: 0,
    avatarFileId: c.avatarFileId ?? null,
    // для напоминания о дне рождения на главном экране тренера
    birthDate: c.birthDate ? c.birthDate.toISOString().slice(0, 10) : null,
    // анкета клиента: что подтянуть, чего не делает, когда удобно, как питается — тренер подстраивается
    anketa: anketaOf(c.questionnaire),
    // карточка самого тренера («Глазами клиента» на себе) — в списке с пометкой «это вы»
    self: viewerUserId != null && c.userId === viewerUserId,
    // пауза сейчас (болеет, травма, отпуск) — тренеру вместо тревоги «давно не был»
    pause: (() => { const p = activePause(pausesOf(c.pauses), localDate(new Date())); return p ? { reason: p.reason, until: p.until } : null; })(),
  };
}

/* =============================== ПАУЗА =============================== */
/**
 * Пауза в тренировках (как «перерыв» в Gentler Streak): болею, травма, отпуск.
 * Серия недель не сгорает, бот не зовёт «вернись», тренер видит «на паузе до …».
 * Ставит сам клиент или его тренер (доступ к /clients/:id — в общем заслоне).
 */
const PauseBodySchema = z.object({ reason: z.enum(['sick', 'injury', 'vacation']), days: z.number().int().min(1).max(60) });
app.put('/clients/:id/pause', async (req) => {
  const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
  const { id } = req.params as { id: string };
  const body = parseBody(PauseBodySchema, req.body);
  if (!body) return BAD();
  const cl = await prisma.client.findFirst({ where: { id, tenantId: c.tenantId }, select: { pauses: true } });
  if (!cl) return fail('CLIENT_NOT_FOUND', 'not found');
  const today = localDate(new Date());
  // новая пауза заменяет текущую; история — для серии (последние 20)
  const rest = pausesOf(cl.pauses).filter((p) => p.until < today);
  const pause = { from: today, until: addDays(today, body.days - 1), reason: body.reason };
  await prisma.client.update({ where: { id }, data: { pauses: [...rest.slice(-19), pause] as unknown as object } });
  // клиент поставил сам — тренеру коротко в бота (без рода: «поставил/поставила»)
  if (c.role === 'client') {
    const full = await prisma.client.findFirst({ where: { id }, select: { fullName: true, coach: { select: { user: { select: { telegramUserId: true } } } } } });
    const coachTg = full?.coach?.user?.telegramUserId;
    const what = { sick: '🤒 болеет', injury: '🩹 травма', vacation: '🏖 отпуск' }[pause.reason];
    const [, mm, dd] = pause.until.split('-');
    if (coachTg && full) {
      await tgCall('sendMessage', {
        chat_id: coachTg,
        text: `Пауза у клиента: ${full.fullName} — ${what} до ${dd}.${mm}. Серия недель на это время не сгорает.`,
        reply_markup: openAppKeyboard('Открыть карточку клиента', `/clients/${id}`),
      }).catch(() => undefined);
    }
  }
  return ok({ reason: pause.reason, until: pause.until });
});
app.delete('/clients/:id/pause', async (req) => {
  const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
  const { id } = req.params as { id: string };
  const cl = await prisma.client.findFirst({ where: { id, tenantId: c.tenantId }, select: { pauses: true } });
  if (!cl) return fail('CLIENT_NOT_FOUND', 'not found');
  const today = localDate(new Date());
  // вернулся раньше: пауза заканчивается вчера (сегодняшний день — уже обычный); начатая сегодня — убирается
  const list = pausesOf(cl.pauses)
    .map((p) => (p.from <= today && today <= p.until ? { ...p, until: addDays(today, -1) } : p))
    .filter((p) => p.until >= p.from);
  await prisma.client.update({ where: { id }, data: { pauses: list as unknown as object } });
  return ok({ ok: true });
});

/* =============================== CLIENTS =============================== */
app.get('/clients', async (req) => {
  const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
  const q = parseBody(z.object({ search: z.string().max(120).optional() }), req.query);
  if (!q) return BAD();
  const clients = await prisma.client.findMany({
    where: { tenantId: c.tenantId, status: 'active', ...(q.search ? { fullName: { contains: q.search, mode: 'insensitive' } } : {}) },
    orderBy: { createdAt: 'desc' },
  });
  // Неделя каждого клиента точками Пн–Вс (как активность за 7 дней в списке Hevy Coach) —
  // одним запросом для всех, параллельно с готовностью (clientDto возьмёт её из кэша)
  const today = localDate(new Date());
  const monday = addDays(today, -((dateWeekday(today) + 6) % 7));
  const [, done] = await Promise.all([
    liveReadinessMany(c.tenantId, clients.map((x) => x.id)),
    prisma.workout.findMany({
      where: { tenantId: c.tenantId, status: 'completed', completedAt: { gte: localDayRange(monday).gte } },
      select: { clientId: true, completedAt: true },
    }),
  ]);
  const week = new Map<string, number[]>();
  for (const w of done) {
    const idx = Math.round((Date.parse(`${localDate(w.completedAt!)}T12:00:00Z`) - Date.parse(`${monday}T12:00:00Z`)) / 86_400_000);
    if (idx < 0 || idx > 6) continue;
    const days = week.get(w.clientId) ?? [0, 0, 0, 0, 0, 0, 0];
    days[idx]! += 1;
    week.set(w.clientId, days);
  }
  const dtos = await Promise.all(clients.map((x) => clientDto(c.tenantId, x, c.userId)));
  return ok(dtos.map((d) => ({ ...d, weekDays: week.get(d.id) ?? [0, 0, 0, 0, 0, 0, 0] })));
});

app.get('/clients/:id', async (req) => {
  const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
  const { id } = req.params as { id: string };
  const cl = await prisma.client.findFirst({ where: { id, tenantId: c.tenantId } });
  if (!cl) return fail('CLIENT_NOT_FOUND', 'not found');
  return ok(await clientDto(c.tenantId, cl, c.userId));
});

const ClientBodySchema = z.object({
  fullName: z.string().min(1).max(120),
  sex: z.enum(['male', 'female']).nullish(),
  experienceLevel: z.enum(['beginner', 'intermediate', 'advanced']).nullish(),
  primaryGoal: z.string().max(200).nullish(),
  currentWeightKg: z.number().min(20).max(400).nullish(),
  environment: z.enum(['home', 'studio', 'gym']).nullish(),
  notes: z.string().max(2000).nullish(),
  birthDate: z.string().min(4).max(40).nullish(),
  heightCm: z.number().min(80).max(260).nullish(),
});

app.post('/clients', async (req) => {
  const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
  const body = parseBody(ClientBodySchema, req.body);
  if (!body) return BAD();
  // entitlement check: max_clients (ADR-007), expiry-aware
  const maxClients = await entitlement(c.tenantId, 'max_clients', 3);
  // сам тренер как клиент (проверка клиентских экранов) место в лимите не занимает
  const count = await countRealClients(c.tenantId);
  if (count >= maxClients) {
    track('limit_reached', { userId: c.userId, tenantId: c.tenantId, props: { max: maxClients } });
    return fail('LIMIT_REACHED', `Достигнут лимит тарифа (${maxClients}). Обновите план.`);
  }

  const coach = await prisma.coachProfile.findFirst({ where: { tenantId: c.tenantId } });
  if (!coach) return fail('COACH_NOT_FOUND', 'coach profile missing');
  const created = await prisma.client.create({
    data: {
      tenantId: c.tenantId, coachId: coach.id, fullName: body.fullName,
      sex: body.sex ?? null, experienceLevel: body.experienceLevel ?? null,
      primaryGoal: body.primaryGoal ?? null,
      currentWeightKg: body.currentWeightKg ?? null,
      environment: body.environment ?? null, notes: body.notes ?? null,
    },
  });
  track('client_added', { userId: c.userId, tenantId: c.tenantId, props: { n: count + 1 } });
  return ok(await clientDto(c.tenantId, created));
});

app.patch('/clients/:id', async (req) => {
  const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
  const { id } = req.params as { id: string };
  const body = parseBody(ClientBodySchema.partial().extend({ anketa: AnketaSchema.optional() }), req.body);
  if (!body) return BAD();
  const data: Record<string, unknown> = {};
  for (const k of ['fullName', 'sex', 'experienceLevel', 'primaryGoal', 'environment', 'notes', 'currentWeightKg', 'heightCm'] as const) {
    if (body[k] !== undefined) data[k] = body[k];
  }
  // ответы анкеты (и формат занятий, который отмечает тренер) — поверх прежних:
  // в questionnaire живут и ответы мастера программ, их не затираем
  if (body.anketa && Object.keys(body.anketa).length) {
    const prev = await prisma.client.findFirst({ where: { id, tenantId: c.tenantId }, select: { questionnaire: true } });
    if (!prev) return fail('CLIENT_NOT_FOUND', 'not found');
    const q = (prev.questionnaire && typeof prev.questionnaire === 'object' ? prev.questionnaire : {}) as Record<string, unknown>;
    data.questionnaire = { ...q, ...body.anketa };
  }
  // дата рождения — для возраста (восстановление) и поздравления в день рождения
  if (body.birthDate !== undefined) {
    const d = body.birthDate ? new Date(body.birthDate) : null;
    data.birthDate = d && !Number.isNaN(d.getTime()) ? d : null;
  }
  await prisma.client.updateMany({ where: { id, tenantId: c.tenantId }, data });
  const cl = await prisma.client.findFirst({ where: { id, tenantId: c.tenantId } });
  if (!cl) return fail('CLIENT_NOT_FOUND', 'not found');
  return ok(await clientDto(c.tenantId, cl));
});

app.get('/clients/:id/constraints', async (req) => {
  const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
  const { id } = req.params as { id: string };
  const list = await prisma.clientConstraint.findMany({ where: { tenantId: c.tenantId, clientId: id, active: true } });
  return ok(list.map((x) => ({ id: x.id, type: x.type, bodyPart: x.bodyPart, description: x.description, severity: x.severity, active: x.active })));
});

// травмы/нелюбимые упражнения — пишет и мастер месячной программы (Ф2.2), и
// экран «Ограничения» тренера напрямую; до сих пор был только список (GET).
app.post('/clients/:id/constraints', async (req) => {
  const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
  const { id } = req.params as { id: string };
  const body = parseBody(z.object({
    type: z.enum(CONSTRAINT_TYPES),
    bodyPart: z.string().max(60).nullable().optional(),
    description: z.string().min(1).max(300),
    severity: z.string().max(30).nullable().optional(),
  }), req.body);
  if (!body) return BAD();
  const client = await prisma.client.findFirst({ where: { id, tenantId: c.tenantId } });
  if (!client) return fail('CLIENT_NOT_FOUND', 'not found');
  const row = await prisma.clientConstraint.create({
    data: {
      tenantId: c.tenantId, clientId: id, type: body.type,
      bodyPart: body.bodyPart ?? null, description: body.description, severity: body.severity ?? null,
    },
  });
  return ok({ id: row.id, type: row.type, bodyPart: row.bodyPart, description: row.description, severity: row.severity, active: row.active });
});

// мягкое удаление (active:false), а не DELETE-строка — история ограничений видна тренеру.
//
// Травмы теперь правит и сам клиент (анкета в «Я»). Этот маршрут не под /clients,
// поэтому общий заслон «клиент видит только своё» (preHandler выше) его не
// касается: без проверки здесь клиент снял бы ограничение соседа по залу, зная
// его id. Клиенту — только записи своей карточки; тренеру (и занимающемуся сам,
// он владелец своего пространства) — любые в своём тенанте, как и раньше.
app.delete('/constraints/:constraintId', async (req, reply) => {
  const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
  const { constraintId } = req.params as { constraintId: string };
  let clientId: string | undefined;
  if (c.role === 'client') {
    const [own, row] = await Promise.all([
      ownClientId(c),
      prisma.clientConstraint.findFirst({ where: { id: constraintId, tenantId: c.tenantId }, select: { clientId: true } }),
    ]);
    if (!own || !row || row.clientId !== own) {
      return reply.code(403).send(fail('FORBIDDEN', 'нет доступа к ограничениям другого клиента'));
    }
    clientId = own;
  }
  await prisma.clientConstraint.updateMany({ where: { id: constraintId, tenantId: c.tenantId, ...(clientId ? { clientId } : {}) }, data: { active: false } });
  return ok({ ok: true });
});

app.get('/clients/:id/readiness', async (req) => {
  const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
  const { id } = req.params as { id: string };
  return ok(await readinessDto(c.tenantId, id));
});

// История готовности: средняя по всем группам мышц готовность сразу после каждой
// тренировки (снимок пишется в ReadinessScore при завершении). Это «общая готовность
// тела после сессии» — интенсивная тренировка проседает её сильнее лёгкой.
app.get('/clients/:id/readiness-history', async (req) => {
  const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
  const { id } = req.params as { id: string };
  const since = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000);
  const rows = await prisma.readinessScore.findMany({
    where: { tenantId: c.tenantId, clientId: id, calculatedAt: { gte: since } },
    orderBy: { calculatedAt: 'asc' },
    select: { score: true, calculatedAt: true },
  });
  // группируем по календарному дню UTC (клиентский часовой пояс на бэке недоступен —
  // для 90-дневного тренда сдвиг на границе суток некритичен), усредняем группы мышц за день
  const byDay = new Map<string, { sum: number; n: number }>();
  for (const r of rows) {
    const day = r.calculatedAt.toISOString().slice(0, 10);
    const acc = byDay.get(day) ?? { sum: 0, n: 0 };
    acc.sum += Number(r.score); acc.n += 1;
    byDay.set(day, acc);
  }
  const points = [...byDay.entries()].map(([date, { sum, n }]) => ({ date, avg: Math.round(sum / n) }));
  return ok(points);
});

app.get('/clients/:id/measurements', async (req) => {
  const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
  const { id } = req.params as { id: string };
  const list = await prisma.bodyMeasurement.findMany({ where: { tenantId: c.tenantId, clientId: id }, orderBy: { measuredAt: 'desc' } });
  return ok(list.map(measurementDto));
});

/** Зоны замеров клиента: свой набор или стандартные пять. */
app.get('/clients/:id/measurement-zones', async (req) => {
  const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
  const { id } = req.params as { id: string };
  const client = await prisma.client.findFirst({ where: { id, tenantId: c.tenantId } });
  if (!client) return fail('CLIENT_NOT_FOUND', 'not found');
  const zones = client.measurementZones as MeasurementZone[] | null;
  return ok(zones?.length ? zones : DEFAULT_MEASUREMENT_ZONES);
});

/** Тренер сам решает, что мерить: добавить плечи/ягодицы, убрать ненужное. */
app.put('/clients/:id/measurement-zones', async (req) => {
  const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
  const { id } = req.params as { id: string };
  const client = await prisma.client.findFirst({ where: { id, tenantId: c.tenantId } });
  if (!client) return fail('CLIENT_NOT_FOUND', 'not found');
  const b = parseBody(z.object({ zones: z.array(MeasurementZoneSchema).min(1).max(16) }), req.body);
  if (!b) return BAD();
  await prisma.client.update({ where: { id }, data: { measurementZones: b.zones } });
  return ok(b.zones);
});

app.post('/clients/:id/measurements', async (req) => {
  const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
  const { id } = req.params as { id: string };
  // tenant check BEFORE writing (updateMany-style scoping does not apply to create)
  const client = await prisma.client.findFirst({ where: { id, tenantId: c.tenantId } });
  if (!client) return fail('CLIENT_NOT_FOUND', 'not found');
  const b = parseBody(z.object({
    measuredAt: z.string().datetime().or(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)).optional(),
    weightKg: z.number().min(20).max(400).nullish(),
    chestCm: z.number().min(30).max(250).nullish(),
    waistCm: z.number().min(30).max(250).nullish(),
    armCm: z.number().min(10).max(100).nullish(),
    thighCm: z.number().min(20).max(150).nullish(),
    // произвольные зоны тренера: ключ → значение в см
    extra: z.record(z.string(), z.number().min(0).max(400)).nullish(),
  }), req.body);
  if (!b) return BAD();
  await prisma.bodyMeasurement.create({
    data: {
      tenantId: c.tenantId, clientId: id, measuredAt: b.measuredAt ? new Date(b.measuredAt) : new Date(),
      weightKg: b.weightKg ?? null, chestCm: b.chestCm ?? null,
      waistCm: b.waistCm ?? null, armCm: b.armCm ?? null,
      thighCm: b.thighCm ?? null,
      extra: b.extra && Object.keys(b.extra).length ? b.extra : undefined,
    },
  });
  if (b.weightKg != null) await prisma.client.update({ where: { id }, data: { currentWeightKg: b.weightKg } });
  const list = await prisma.bodyMeasurement.findMany({ where: { tenantId: c.tenantId, clientId: id }, orderBy: { measuredAt: 'desc' } });
  return ok(list.map(measurementDto));
});

// Ошибочный замер раньше нельзя было исправить — оставался навсегда и искажал график/дельты.
app.delete('/measurements/:measurementId', async (req) => {
  const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
  const { measurementId } = req.params as { measurementId: string };
  const m = await prisma.bodyMeasurement.findFirst({ where: { id: measurementId, tenantId: c.tenantId } });
  if (!m) return fail('NOT_FOUND', 'not found');
  // путь не под /clients — общий заслон его не видит: клиент удалял бы замеры соседа по залу
  if (!(await canAccessClient(c, m.clientId))) return fail('FORBIDDEN', 'нельзя удалить чужой замер');
  await prisma.bodyMeasurement.delete({ where: { id: measurementId } });
  // если удалили самый свежий замер веса — синхронизируем currentWeightKg с новым последним,
  // иначе профиль клиента продолжает показывать вес из удалённой (ошибочной) записи
  const latest = await prisma.bodyMeasurement.findFirst({
    where: { tenantId: c.tenantId, clientId: m.clientId, weightKg: { not: null } },
    orderBy: { measuredAt: 'desc' },
  });
  await prisma.client.update({ where: { id: m.clientId }, data: { currentWeightKg: latest?.weightKg ?? null } });
  return ok({ ok: true });
});

/* =============================== EXERCISES =============================== */
/**
 * Каталог для поиска — в памяти и в порядке каталога (популярные выше): поиск считает
 * в памяти (domain/exercise-search), потому что SQL `contains` не прощает опечаток, раскладки и
 * народных названий. Кэш на 10 минут: каталог меняется редко, зато /exercises/search отвечает
 * за миллисекунды без повторной выгрузки 1600 упражнений с джойнами из Postgres на каждую букву.
 */
type CachedExercise = SearchableExercise & {
  slug: string;
  movementType: string | null;
  secondaryMuscles: string[];
  category: string;
  mediaId: string | null;
  techniqueRu?: string | null;
  techniqueJson?: Exercise['techniqueJson'] | null;
};
let searchCache: { at: number; list: CachedExercise[] } | null = null;
async function exerciseSearchCatalog(): Promise<CachedExercise[]> {
  if (searchCache && Date.now() - searchCache.at < 10 * 60_000) return searchCache.list;
  const rows = await prisma.exercise.findMany({
    select: {
      id: true, slug: true, nameRu: true, nameEn: true, movementType: true, equipment: true,
      aliases: { select: { alias: true } },
      muscles: { select: { involvement: true, muscleGroup: { select: { slug: true } } } },
      media: {
        take: 1,
        select: {
          externalUrl: true, storageProvider: true, storageKey: true,
          ...(GIFS_ON ? {} : { description: true, techniqueJson: true }),
        },
      },
    },
  });
  const known = new Map<string, string[]>();
  for (const [alias, id] of Object.entries(EXERCISE_ALIASES)) (known.get(id) ?? known.set(id, []).get(id)!).push(alias);
  const list: CachedExercise[] = rows.map((e) => {
    const primary = e.muscles.filter((m) => m.involvement === 'primary').map((m) => m.muscleGroup.slug);
    const secondary = e.muscles.filter((m) => m.involvement === 'secondary').map((m) => m.muscleGroup.slug);
    return {
      id: e.id, slug: e.slug, nameRu: e.nameRu, nameEn: e.nameEn, movementType: e.movementType, equipment: e.equipment,
      primaryMuscles: primary,
      secondaryMuscles: secondary,
      category: categoryOf(primary),
      aliases: [...e.aliases.map((a) => a.alias), ...(known.get(e.id) ?? [])],
      mediaId: mediaIdFor(e.id, e.media[0]),
      ...(GIFS_ON ? {} : {
        techniqueRu: (e.media[0] as { description?: string | null } | undefined)?.description ?? null,
        techniqueJson: ((e.media[0] as { techniqueJson?: unknown } | undefined)?.techniqueJson as Exercise['techniqueJson']) ?? null,
      }),
    };
  });
  searchCache = { at: Date.now(), list: sortForCatalog(list, isCoreExercise, popularRank) };
  return searchCache.list;
}

const exerciseSearchDto = (e: CachedExercise) => ({
  id: e.id, slug: e.slug, nameRu: e.nameRu, nameEn: e.nameEn, movementType: e.movementType,
  equipment: e.equipment, primaryMuscles: e.primaryMuscles, secondaryMuscles: e.secondaryMuscles,
  category: e.category, mediaId: e.mediaId,
  ...(GIFS_ON ? {} : { techniqueRu: e.techniqueRu ?? null, techniqueJson: e.techniqueJson ?? null }),
});

app.get('/exercises/search', async (req) => {
  const { q, category } = req.query as { q?: string; category?: string };
  const catalog = await exerciseSearchCatalog();
  // С анимациями ExerciseDB (GIFS_ON) каталог — упражнения с картинкой + созданные пользователем.
  const base = GIFS_ON ? catalog.filter((e) => e.mediaId != null || e.slug.startsWith('custom_')) : catalog;
  const byCategory = category && category !== 'Все' ? base.filter((e) => e.category === category) : base;

  if (q?.trim()) {
    // порядок найденного — от поиска: лучшее совпадение сверху
    const hits = searchExercises(byCategory, q).slice(0, 300);
    return ok(hits.map(exerciseSearchDto));
  }

  if (GIFS_ON) return ok(byCategory.slice(0, 2000).map(exerciseSearchDto));
  // Без GIFS_ON: сперва те, у кого есть картинка, затем добор остальными до 200
  const withMedia = byCategory.filter((e) => e.mediaId != null).slice(0, 200);
  const rest = withMedia.length >= 200 ? [] : byCategory.filter((e) => e.mediaId == null).slice(0, 200 - withMedia.length);
  return ok([...withMedia, ...rest].map(exerciseSearchDto));
});

/** Создать своё упражнение (редкий тренажёр, вариация), чтобы не портить историю другого упражнения. */
app.post('/exercises', async (req) => {
  const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
  const body = parseBody(z.object({
    nameRu: z.string().trim().min(2).max(120),
    category: z.enum(['Грудь', 'Спина', 'Ноги', 'Плечи', 'Руки', 'Кор']),
    equipment: z.enum(['machine', 'barbell', 'dumbbell', 'cable', 'bodyweight', 'kettlebell']).optional(),
  }), req.body);
  if (!body) return BAD();
  const primarySlug = CATEGORY_SLUGS[body.category]?.[0] ?? 'chest';
  const mg = await prisma.muscleGroup.findFirst({ where: { slug: primarySlug }, select: { id: true, slug: true } });
  const equip = body.equipment ?? 'machine';
  const slug = `custom_${c.tenantId.slice(0, 8)}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const created = await prisma.exercise.create({
    data: {
      slug,
      nameRu: body.nameRu,
      nameEn: body.nameRu,
      movementType: 'compound',
      equipment: [equip],
      isBodyweight: equip === 'bodyweight',
      ...(mg ? { muscles: { create: [{ muscleGroupId: mg.id, involvement: 'primary', contribution: 1 }] } } : {}),
    },
  });
  searchCache = null;
  return ok({
    id: created.id,
    slug: created.slug,
    nameRu: created.nameRu,
    nameEn: created.nameEn,
    movementType: created.movementType,
    equipment: created.equipment,
    primaryMuscles: mg ? [mg.slug] : [primarySlug],
    secondaryMuscles: [],
    category: body.category,
    mediaId: null,
  });
});

// избранные упражнения тренера (общий список на тенант — коллеги в студии видят одно и то же)
app.get('/exercises/:id', async (req) => {
  const { id } = req.params as { id: string };
  const e = await prisma.exercise.findUnique({
    where: { id },
    include: { muscles: { include: { muscleGroup: true } }, media: true },
  });
  if (!e) return fail('EXERCISE_NOT_FOUND', 'not found');
  const primary = e.muscles.filter((m) => m.involvement === 'primary').map((m) => m.muscleGroup.slug);
  return ok({
    id: e.id, slug: e.slug, nameRu: e.nameRu, nameEn: e.nameEn, movementType: e.movementType,
    equipment: e.equipment, primaryMuscles: primary,
    secondaryMuscles: e.muscles.filter((m) => m.involvement === 'secondary').map((m) => m.muscleGroup.slug),
    category: categoryOf(primary),
    mediaId: mediaIdFor(e.id, e.media[0]),
    techniqueRu: e.media[0]?.description ?? null,
    techniqueJson: (e.media[0]?.techniqueJson as Exercise['techniqueJson']) ?? null,
  });
});

// Избранное: тренеры тенанта делят один список (userId = ''), у клиента — своё.
// Раньше список был один на тенант, и звёздочка клиента правила список тренера.
const favOwner = (c: { role: string; userId: string }) => (c.role === 'client' ? c.userId : '');
app.get('/exercises/favorites', async (req) => {
  const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
  const rows = await prisma.exerciseFavorite.findMany({ where: { tenantId: c.tenantId, userId: favOwner(c) }, select: { exerciseId: true } });
  return ok(rows.map((r) => r.exerciseId));
});
app.post('/exercises/:id/favorite', async (req) => {
  const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
  const { id } = req.params as { id: string };
  const userId = favOwner(c);
  await prisma.exerciseFavorite.upsert({
    where: { tenantId_userId_exerciseId: { tenantId: c.tenantId, userId, exerciseId: id } },
    update: {}, create: { tenantId: c.tenantId, userId, exerciseId: id },
  });
  return ok({ ok: true });
});
app.delete('/exercises/:id/favorite', async (req) => {
  const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
  const { id } = req.params as { id: string };
  await prisma.exerciseFavorite.deleteMany({ where: { tenantId: c.tenantId, userId: favOwner(c), exerciseId: id } });
  return ok({ ok: true });
});

/**
 * История упражнения у клиента: по одному лучшему подходу на тренировку.
 *
 * До этого ручка отдавала выдуманные числа (base, base-2.5 с датами «20.06»),
 * не заглядывая в базу вообще. Тренер видел их в карточке техники и в полоске
 * истории — и принимал по ним решения о весе. Хуже выдуманных данных в трекере
 * ничего нет, поэтому теперь считаем по-настоящему.
 *
 * Лучший подход выбираем по расчётному 1ПМ, а не по весу: 60×10 прогрессивнее,
 * чем 70×3, и полоска истории должна показывать именно это.
 *
 * Подходы без веса (подтягивания, отжимания, планка) — тоже история: раньше они
 * отбрасывались, и в «Списке» стояло «первый раз». Лучший у них — по повторам
 * (у планки — секундам), bestE1rm считается только по подходам с весом. Разминка — не в счёт.
 */
app.get('/exercises/:id/history', async (req) => {
  const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
  const { id } = req.params as { id: string };
  const { clientId } = req.query as { clientId?: string };
  if (!clientId) return ok({ timesPerformed: 0, bestE1rm: null, lastPerformances: [] });
  // clientId приходит в query, а не в пути /clients/:id — клиент читал бы веса соседа по залу
  if (!(await canAccessClient(c, clientId))) return fail('FORBIDDEN', 'нет доступа к истории другого клиента');

  const rows = await prisma.workoutSet.findMany({
    where: {
      tenantId: c.tenantId, completed: true, setType: { not: 'warmup' },
      workoutExercise: { exerciseId: id, workout: { clientId, status: 'completed' } },
    },
    select: {
      actualWeightKg: true, plannedWeightKg: true, actualReps: true, plannedReps: true,
      workoutExercise: { select: { workoutId: true, workout: { select: { completedAt: true } } } },
    },
    // с запасом: 12 тренировок по 5 подходов перекрывают и объёмные программы
    orderBy: { createdAt: 'desc' },
    take: 300,
  });

  const { sessions, bestE1rm } = historyBySession(rows.flatMap((s) => {
    const date = s.workoutExercise.workout.completedAt;
    if (!date) return [];
    return [{
      sessionKey: s.workoutExercise.workoutId, at: date,
      weight: Number(s.actualWeightKg ?? s.plannedWeightKg ?? 0), reps: s.actualReps ?? s.plannedReps ?? 0,
    }];
  }));
  const dd = (d: Date) => `${String(d.getDate()).padStart(2, '0')}.${String(d.getMonth() + 1).padStart(2, '0')}`;
  return ok({
    timesPerformed: sessions.length,
    bestE1rm,
    lastPerformances: sessions.slice(0, 6).map((s) => ({
      date: dd(s.at), weight: s.weight, reps: s.reps, e1rm: Math.round(s.e1rm),
    })),
  });
});

/* =============================== WORKOUTS =============================== */
app.post('/clients/:id/workouts', async (req) => {
  const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
  const { id } = req.params as { id: string };
  const body = parseBody(z.object({
    templateId: z.string().max(64).optional(),
    programWeek: z.number().int().min(1).max(MAX_PROGRAM_WEEKS).optional(), // программа бывает до 16 недель
    programDay: z.number().int().min(1).max(7).optional(),
    repeatWorkoutId: z.string().max(64).optional(),
    /** online — тренировка назначается клиенту, он ведёт её сам со своим таймером */
    mode: z.enum(['inperson', 'online']).optional(),
    /** true — только назначить (status=planned), не начинать сейчас */
    assign: z.boolean().optional(),
    scheduledAt: z.string().datetime().optional(),
    /** когда на самом деле начали — для тренировки, которую приложение пересохраняет
     *  заново (прежней на сервере нет): иначе длительность и калории были бы нулевыми */
    startedAt: z.string().datetime().optional(),
    /** у клиента уже идёт тренировка (начата на другом устройстве) — продолжить её, а не отказать */
    resume: z.boolean().optional(),
  }).passthrough(), req.body);
  // назначить и поставить на время — дело тренера: так клиент писал бы в его расписание
  if (c.role === 'client' && (body?.assign || body?.scheduledAt)) return fail('FORBIDDEN', 'расписание ведёт тренер');
  const client = await prisma.client.findFirst({ where: { id, tenantId: c.tenantId } });
  if (!client) return fail('CLIENT_NOT_FOUND', 'not found');
  // клиент может стартовать тренировку только для себя (домашка)
  if (c.role === 'client' && client.userId !== c.userId) return fail('FORBIDDEN', 'нельзя вести чужую тренировку');
  const coach = await prisma.coachProfile.findFirst({ where: { tenantId: c.tenantId } });
  if (!coach) return fail('COACH_NOT_FOUND', 'coach profile missing');

  // Одна идущая тренировка на клиента (workout-run.ts): второе устройство, вторая вкладка, тренер при
  // тренировке, которую клиент ведёт сам. Назначить и пересохранить потерянную (startedAt) — мимо проверки.
  const assign = body?.assign === true;
  const decide = (running: { startedAt: Date | null; lastActiveAt: Date | null } | null) => startDecision({
    assign, resave: !!body?.startedAt, resume: body?.resume === true, nowMs: Date.now(),
    running: running?.startedAt ? { startedAtMs: running.startedAt.getTime(), lastActiveAtMs: running.lastActiveAt?.getTime() ?? null } : null,
  });
  const resumeRunning = async (runId: string) => {
    let full = await loadWorkout(runId, c.tenantId);
    // начали только что, и первый запрос ещё раскладывает упражнения (страница перезагрузилась, двойное касание):
    // отданная сейчас тренировка была бы пустой, «Упражнений пока нет», и такой бы и осталась на телефоне
    const filling = () => full && full.source !== 'manual' && Date.now() - (full.startedAt?.getTime() ?? 0) < 15_000
      && (!full.exercises.length || full.exercises.some((e) => !e.sets.length));
    for (let i = 0; i < 12 && filling(); i++) {
      await new Promise((r) => setTimeout(r, 200));
      full = await loadWorkout(runId, c.tenantId);
    }
    if (!full) return fail('WORKOUT_NOT_FOUND', 'not found');
    const dto = await fillPrev(workoutDto(full), c.tenantId, id, full.startedAt ?? new Date(), full.gymId);
    // lastActiveAt — секундомер второго устройства идёт от настоящего старта и знает простой
    return ok({ ...dto, mode: full.mode, lastActiveAt: full.lastActiveAt?.toISOString() ?? null, resumed: true as const });
  };
  // быстрый ответ до сборки упражнений; окончательно решает проверка под блокировкой при создании
  if (!assign && !body?.startedAt) {
    const running = await liveWorkoutOf(prisma, c.tenantId, id);
    const early = decide(running);
    if (early === 'busy') return fail('WORKOUT_IN_PROGRESS', 'уже идёт другая тренировка');
    if (early === 'resume' && running) return resumeRunning(running.id);
  }

  // источники предзаполнения: шаблон | день месячной программы | повтор прошлой тренировки
  type Prefill = { title: string; source: string; exercises: { exerciseId: string; sets: number; reps: number; repsMin?: number | null; repsMax?: number | null; weightKg: number | null; restSeconds?: number | null; targetRpe?: number | null; tempo?: string }[] };
  let prefill: Prefill | null = null;

  const tpl = body?.templateId
    ? await prisma.workoutTemplate.findFirst({ where: { id: body.templateId, tenantId: c.tenantId } })
    : null;
  if (tpl) {
    prefill = { title: tpl.title, source: 'template', exercises: tpl.exercises as Prefill['exercises'] };
  } else if (body?.programWeek && body?.programDay) {
    const prog = await prisma.clientProgram.findFirst({ where: { clientId: id, tenantId: c.tenantId } });
    const day = (prog?.plan as { days: { title: string; exercises: { exerciseId: string; sets: number; reps: number; repsMin?: number; repsMax?: number; weightKg: number | null; restSeconds?: number; targetRpe?: number | null; tempo?: string }[] }[] }[] | undefined)
      ?.[body.programWeek - 1]?.days[body.programDay - 1];
    if (!day) return fail('PROGRAM_DAY_NOT_FOUND', 'нет такого дня в программе');
    prefill = { title: `${day.title} · нед. ${body.programWeek}`, source: 'template', exercises: day.exercises };
  } else if (body?.repeatWorkoutId) {
    const prev = await prisma.workout.findFirst({
      // клиент повторяет только свою тренировку: заслон сверил id в пути, а не этот —
      // иначе чужая тренировка (упражнения и веса) скопировалась бы к нему целиком
      where: { id: body.repeatWorkoutId, tenantId: c.tenantId, ...(c.role === 'client' ? { clientId: id } : {}) },
      include: { exercises: { orderBy: { orderIndex: 'asc' }, include: { sets: { orderBy: { setIndex: 'asc' } } } } },
    });
    if (!prev) return fail('WORKOUT_NOT_FOUND', 'not found');
    prefill = {
      title: prev.title ?? 'Повтор тренировки',
      source: 'copied',
      exercises: prev.exercises.map((we) => ({
        exerciseId: we.exerciseId,
        sets: Math.max(1, we.sets.length),
        reps: we.sets[0]?.actualReps ?? we.sets[0]?.plannedReps ?? 8,
        weightKg: we.sets[0] ? Number(we.sets[0].actualWeightKg ?? we.sets[0].plannedWeightKg ?? 0) || null : null,
        restSeconds: we.restSeconds,
      })),
    };
  }

  // назначенная тренировка ждёт клиента: без startedAt, статус planned
  const data = {
    tenantId: c.tenantId, clientId: id, coachId: coach.id,
    title: prefill?.title ?? 'Новая тренировка',
    status: assign ? 'planned' : 'in_progress',
    // присланное время старта — не раньше чем 12 часов назад и не в будущем
    startedAt: assign ? null : body?.startedAt
      ? new Date(Math.min(Date.now(), Math.max(Date.now() - 12 * 3_600_000, Date.parse(body.startedAt))))
      : new Date(),
    scheduledAt: body?.scheduledAt ? new Date(body.scheduledAt) : null,
    // клиент сам начал — ведёт её сам, тренера рядом нет: онлайн, как назначенная (на это опираются
    // спасение незавершённой тренировки, удаление клиентом и метка «без вас» в ленте тренера)
    mode: c.role === 'client' ? 'online' : body?.mode ?? (assign ? 'online' : 'inperson'),
    source: prefill?.source ?? 'manual',
    // зал — где клиент тренируется сейчас (залов нет — null, как раньше)
    gymId: client.currentGymId ?? client.homeGymId ?? null,
    // день программы помним: по нему видно, какая неделя программы идёт. Только у
    // начатой сразу — назначенная должна остаться в списке «назначено клиенту»
    ...(prefill && !assign && body?.programWeek && body?.programDay ? { programWeek: body.programWeek, programDay: body.programDay } : {}),
  } satisfies Prisma.WorkoutUncheckedCreateInput;
  // поиск идущей и создание — под одной блокировкой на клиента: два старта сразу (две вкладки,
  // двойной тап) иначе оба не увидели бы идущую. Упражнения — после, транзакция короткая
  type Made = { kind: 'created'; w: Awaited<ReturnType<typeof prisma.workout.create>> } | { kind: 'busy' | 'resume'; runId: string };
  const made: Made = assign || body?.startedAt
    ? { kind: 'created', w: await prisma.workout.create({ data }) }
    : await prisma.$transaction(async (tx): Promise<Made> => {
      await lockWorkoutRun(tx, id);
      const running = await liveWorkoutOf(tx, c.tenantId, id);
      const decision = decide(running);
      if (decision !== 'create' && running) return { kind: decision, runId: running.id };
      return { kind: 'created', w: await tx.workout.create({ data }) };
    });
  if (made.kind !== 'created') {
    return made.kind === 'busy' ? fail('WORKOUT_IN_PROGRESS', 'уже идёт другая тренировка') : resumeRunning(made.runId);
  }
  const w = made.w;
  let adjusted = null as Awaited<ReturnType<typeof adjustWorkoutForDay>>;
  if (prefill) {
    // тремя запросами на всю тренировку, а не по три на упражнение: база далеко (~150 мс)
    const catalog = new Map((await prisma.exercise.findMany({
      where: { id: { in: prefill.exercises.map((e) => e.exerciseId) } }, select: { id: true, nameRu: true, nameEn: true, equipment: true },
    })).map((e) => [e.id, e]));
    // не в основном зале: на тренажёрах — вес этого зала (был здесь) или пусто (новый
    // тренажёр — подобрать), а не вес основного: там другие стеки и рычаги
    const gymHere = await gymHints(c.tenantId, id, w.gymId, client.homeGymId, [...catalog.values()].map((e) => ({ exerciseId: e.id, nameEn: e.nameEn, equipment: e.equipment })), new Date());
    const exRows: Array<{ id: string; tenantId: string; workoutId: string; exerciseId: string; orderIndex: number; restSeconds: number | null; plannedRpe: number | null; plannedRepsMin: number | null; plannedRepsMax: number | null; tempo: string | null }> = [];
    const setRows: Array<{ tenantId: string; workoutExerciseId: string; setIndex: number; plannedWeightKg: number | null; plannedReps: number }> = [];
    let order = 1;
    for (const te of prefill.exercises) {
      const ex = catalog.get(te.exerciseId);
      if (!ex) continue;
      const weId = randomUUID();
      // упражнение на время: в «повторах» секунды — старые планы писали планке 15 повторов
      const timed = isTimedExercise(ex.nameRu, ex.nameEn);
      // отдых из программы (3 мин на тяжёлую базу, минута на пресс) — в таймер тренировки
      // запас (RPE) и темп из программы — для подсказок по ходу подхода
      exRows.push({
        id: weId, tenantId: c.tenantId, workoutId: w.id, exerciseId: ex.id, orderIndex: order++, restSeconds: te.restSeconds ?? null,
        plannedRpe: te.targetRpe ?? null, ...plannedRange(te, timed), tempo: te.tempo ?? null,
      });
      for (let i = 0; i < Math.max(1, te.sets); i++) {
        setRows.push({
          tenantId: c.tenantId, workoutExerciseId: weId, setIndex: i + 1,
          plannedWeightKg: gymHere.has(ex.id) ? gymHere.get(ex.id)!.here?.weight ?? null : te.weightKg,
          plannedReps: timed ? timedSeconds(te.reps, null) : te.reps, // как в программе (programDto) — те же секунды
        });
      }
    }
    if (exRows.length) await prisma.workoutExercise.createMany({ data: exRows });
    if (setRows.length) await prisma.workoutSet.createMany({ data: setRows });
    // самочувствие сегодня и восстановление мышц — веса вниз, если день не тот
    if (!assign) adjusted = await adjustWorkoutForDay(c.tenantId, w.id, id).catch(() => null);
  }
  // ответ — тем же workoutDto, что GET, /start и продолжение идущей: вручную собранный ответ терял
  // план (вес по плану у подходов, диапазон повторов у упражнений), и «Вернуть как было» после
  // «Мало времени» возвращал подходы уже без него
  const full = await loadWorkout(w.id, c.tenantId);
  if (!full) return fail('WORKOUT_NOT_FOUND', 'not found');
  // «в прошлый раз» — сразу при старте: без него подсказки веса в тренировке не появлялись
  const dto = workoutDto(full);
  await fillPrev(dto, c.tenantId, id, new Date(), w.gymId);
  return ok({ ...dto, mode: w.mode, loadAdjust: loadAdjustDto(adjusted) ?? dto.loadAdjust });
});

/**
 * Выйти из тренировки, не завершая, — и отменить её. Из расписания — вернётся в
 * расписание как была (отметки подходов сбрасываются), разовая — помечается
 * отменённой и в историю не попадает. Завершённую отменить нельзя.
 */
app.post('/workouts/:id/cancel', async (req) => {
  const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
  const { id } = req.params as { id: string };
  const w = await prisma.workout.findFirst({ where: { id, tenantId: c.tenantId }, select: { id: true, clientId: true, status: true, scheduledAt: true } });
  if (!w) return fail('WORKOUT_NOT_FOUND', 'not found');
  if (!(await canAccessClient(c, w.clientId))) return fail('FORBIDDEN', 'нельзя отменить чужую тренировку');
  if (w.status === 'completed') return fail('ALREADY_COMPLETED', 'тренировка уже завершена');
  if (w.scheduledAt && w.scheduledAt.getTime() > Date.now() - 12 * 3600_000) {
    await prisma.$transaction([
      prisma.workoutSet.updateMany({ where: { workoutExercise: { workoutId: id } }, data: { completed: false, actualReps: null, actualWeightKg: null, rpe: null } }),
      // простой, вопрос бота и «Мало времени» — про этот запуск: следующий старт считает их заново, а старая кнопка «Сохранить» гаснет
      prisma.workout.update({ where: { id }, data: { status: 'planned', startedAt: null, lastActiveAt: null, unfinishedNoticeAt: null, timeBox: Prisma.DbNull } }),
    ]);
    return ok({ status: 'planned' });
  }
  await prisma.workout.update({ where: { id }, data: { status: 'cancelled' } });
  return ok({ status: 'cancelled' });
});

app.post('/workouts/:id/complete', async (req) => {
  const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
  const { id } = req.params as { id: string };
  const w = await prisma.workout.findFirst({ where: { id, tenantId: c.tenantId }, include: { exercises: { include: { exercise: { include: { muscles: { include: { muscleGroup: true } } } }, sets: true } } } });
  if (!w) return fail('WORKOUT_NOT_FOUND', 'not found');
  // клиент завершает только свою: чужое завершение списало бы занятие из пакета соседа
  if (!(await canAccessClient(c, w.clientId))) return fail('FORBIDDEN', 'нельзя завершить чужую тренировку');
  // Забытая тренировка (владелец 12.10.2026: «забыл завершить — в следующий раз там куча часов»):
  // приложение присылает, когда был последний подход (endedAt) и сколько шла без простоя
  // (activeSec) — пишем этим временем и в тот день, а не «сейчас». Время проверяем: не раньше
  // начала и не в будущем; старые версии ничего не шлют — для них, как раньше, «сейчас».
  const timing = parseBody(z.object({ endedAt: z.string().datetime().optional(), activeSec: z.number().int().min(0).max(24 * 3600).optional() }).passthrough(), req.body ?? {});
  const nowAt = new Date();
  let completedAt = nowAt;
  let startedAt = w.startedAt;
  if (timing?.endedAt) {
    const end = new Date(timing.endedAt);
    const floor = w.startedAt ?? new Date(nowAt.getTime() - 24 * 3600_000);
    if (end.getTime() <= nowAt.getTime() + 60_000 && end.getTime() >= floor.getTime()) {
      completedAt = end.getTime() > nowAt.getTime() ? nowAt : end;
      // простой внутри тренировки (ушёл и вернулся) — не в длительность: начало сдвигаем к концу
      if (timing.activeSec != null && startedAt) {
        const span = Math.round((completedAt.getTime() - startedAt.getTime()) / 1000);
        if (span - timing.activeSec > 60) startedAt = new Date(completedAt.getTime() - timing.activeSec * 1000);
      }
    }
  }
  // «Сохранить сделанное, остальное добить потом» (просьба владельца: «сегодня что-то
  // сделал, завтра приду — доделаю»): несделанные подходы уезжают в отдельную
  // тренировку «Добить: …», она ждёт в «Назначено» у клиента и у тренера.
  const carry = parseBody(z.object({ carryOver: z.boolean().optional() }), req.body ?? {})?.carryOver === true;
  const left = !carry ? [] : w.exercises
    .map((we) => ({ we, sets: we.sets.filter((st) => !st.completed && st.setType !== 'warmup').sort((a, b) => a.setIndex - b.setIndex) }))
    .filter((x) => x.sets.length > 0)
    .sort((a, b) => a.we.orderIndex - b.we.orderIndex);
  // Завершает ровно один вызов: двойное касание и повтор при плохой сети дают тот же ответ, а занятие
  // не списывается второй раз, отчёт не уходит заново, время завершения не перезаписывается.
  // Несделанное уезжает в «Добить» — это правка при закрытии: поздние отметки другого телефона
  // (lateSync) её не дописывают, иначе переехавший подход вернулся бы сюда и остался в «Добить».
  // Пишем вместе со статусом, чтобы отправка между закрытием и переездом её уже видела.
  const claimed = await prisma.workout.updateMany({
    where: { id, tenantId: c.tenantId, status: { not: 'completed' } },
    data: {
      status: 'completed', completedAt, ...(startedAt && startedAt !== w.startedAt ? { startedAt } : {}),
      ...(left.length ? { editedAfterCloseAt: nowAt } : {}),
    },
  });
  if (claimed.count === 0) return ok({ ok: true, report: null, carryOverId: null });
  invalidateReadiness(c.tenantId, w.clientId);

  let carryOverId: string | null = null;
  if (left.length) {
    const cw = await prisma.workout.create({
      data: {
        tenantId: c.tenantId, clientId: w.clientId, coachId: w.coachId, status: 'planned', mode: w.mode, source: 'carryover',
        title: `Добить: ${w.title ?? 'тренировка'}`.slice(0, 120),
      },
    });
    const exRows = left.map(({ we }, i) => ({
      id: randomUUID(), tenantId: c.tenantId, workoutId: cw.id, exerciseId: we.exerciseId, orderIndex: i + 1,
      restSeconds: we.restSeconds, plannedRpe: we.plannedRpe, plannedRepsMin: we.plannedRepsMin, plannedRepsMax: we.plannedRepsMax, tempo: we.tempo,
    }));
    const setRows = left.flatMap(({ sets }, i) => sets.map((st, j) => ({
      tenantId: c.tenantId, workoutExerciseId: exRows[i]!.id, setIndex: j + 1,
      plannedWeightKg: st.plannedWeightKg ?? st.actualWeightKg, plannedReps: st.plannedReps ?? st.actualReps,
    })));
    await prisma.workoutExercise.createMany({ data: exRows });
    await prisma.workoutSet.createMany({ data: setRows });
    // в сделанной тренировке остаётся только сделанное — несделанное переехало
    const movedSets = left.flatMap((x) => x.sets.map((st) => st.id));
    const emptyEx = left.filter((x) => x.sets.length === x.we.sets.length).map((x) => x.we.id);
    await prisma.workoutSet.deleteMany({ where: { id: { in: movedSets } } });
    if (emptyEx.length) await prisma.workoutExercise.deleteMany({ where: { id: { in: emptyEx } } });
    carryOverId = cw.id;
  }

  await saveReadinessAfterWorkout(c.tenantId, w.clientId, w.exercises);

  // «Мало времени»: снятые подходы фоновая отправка уже удалила, сервер видел бы урезанный план
  // полным — «все по плану» и прибавку за неполный объём. Кривая сводка завершению не мешает.
  const timeBox = parseBody(z.object({
    timeBox: z.object({
      minutes: z.number().int().min(1).max(600),
      cut: z.array(z.object({ exerciseId: z.string().min(1).max(64), sets: z.number().int().min(0).max(100) })).max(40),
    }).optional(),
  }), req.body ?? {})?.timeBox;

  // сводку храним и в тренировке: по ней лента тренера пишет «12/16», а не «12/12» (без неё — как раньше)
  if (timeBox) await prisma.workout.update({ where: { id }, data: { timeBox } }).catch(() => {});
  // burn a package session + build/send the client report (best-effort, never fails the workout)
  const report = await onWorkoutCompleted(c.tenantId, id, timeBox ? { timeBox } : {});
  return ok({ ok: true, report, carryOverId });
});

/* =============================== AI =============================== */
const AI_RATE = { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }; // AI costs real money

app.post('/ai/parse-workout-text', AI_RATE, async (req) => {
  const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
  const body = parseBody(z.object({ clientId: z.string().min(1).max(64), text: z.string().min(1).max(4000) }), req.body);
  if (!body) return BAD();
  const client = await prisma.client.findFirst({ where: { id: body.clientId, tenantId: c.tenantId } });
  if (!client) return fail('CLIENT_NOT_FOUND', 'not found');
  // clientId в теле, не в пути — клиент писал бы разбор в карточку соседа по залу
  if (!(await canAccessClient(c, client.id))) return fail('FORBIDDEN', 'нет доступа к другому клиенту');
  const usage = await checkAndCountUsage(c.tenantId, 'ai_text_parse_count', 'ai_text_parse_monthly_limit');
  if (!usage.allowed) return fail('LIMIT_REACHED', `Лимит AI-парсинга исчерпан (${usage.limit}/мес). Обновите тариф.`);
  const { clientId, text } = body;
  const aliasMap = new Map(Object.entries(EXERCISE_ALIASES));
  const meta: import('./ai.js').AiCallMeta = {};
  const parsed = await parseTextAI(text, aliasMap, { recent: [] }, meta);
  await prisma.parsedWorkoutInput.create({ data: { tenantId: c.tenantId, clientId, rawText: text, parsedJson: parsed, confirmedByUser: false } });
  await prisma.aiRequest.create({
    data: {
      tenantId: c.tenantId, clientId, type: 'parse_text', status: 'ok',
      model: meta.model ?? `deterministic(${meta.fallback})`, tokenUsage: meta.usage ?? undefined,
    },
  });
  return ok(parsed);
});

/**
 * Расшифровка голосовой заметки (Ф2.4): удержал кнопку в TextParser → сказал →
 * отпустил → это. Формат — какой дал браузер (webm/opus Android, mp4/aac iOS),
 * не перекодируем. Текст уходит в то же поле ввода, что печать/Web Speech API —
 * пользователь видит расшифровку и правит её, прежде чем жать «Разложить»
 * (то самое «подтверждение перед записью» из плана — совпадает с уже готовым
 * UI parse-workout-text, отдельного экрана строить не пришлось).
 */
const TRANSCRIBE_METRIC = 'ai_transcribe_count';
/** Запись — до минуты, три голосовых заметки в день ≈ 90 в месяц: с запасом для человека. */
const TRANSCRIBE_MONTHLY_LIMIT = 200;

app.post('/ai/transcribe', AI_RATE, async (req) => {
  const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
  // распознавание платное: у гостя кабинета нет, считать некуда
  if (c.role === 'guest') return fail('FORBIDDEN', 'сначала выберите, тренер вы или занимаетесь');
  // clientId (в query) идёт только в журнал запросов ИИ — но и туда клиент пишет лишь о себе
  const q = req.query as { clientId?: string };
  if (q.clientId && !(await canAccessClient(c, q.clientId))) return fail('FORBIDDEN', 'нет доступа к другому клиенту');
  const file = await req.file();
  if (!file) return fail('NO_FILE', 'файл не передан');
  let buf: Buffer;
  try {
    buf = await file.toBuffer();
  } catch {
    return fail('FILE_TOO_LARGE', 'запись больше 5 МБ');
  }
  if (buf.length > 5 * 1024 * 1024) return fail('FILE_TOO_LARGE', 'запись больше 5 МБ');

  // на человека, как распознавание еды: клиенты тренера не делят один запас
  const metric = `${TRANSCRIBE_METRIC}:${c.userId}`;
  const usage = await countWithLimit(c.tenantId, metric, TRANSCRIBE_MONTHLY_LIMIT);
  if (!usage.allowed) return fail('LIMIT_REACHED', `Голосовые заметки на этот месяц закончились (${usage.limit}). Пока можно писать текстом.`);
  const { text, model } = await transcribe(buf, file.mimetype || 'audio/webm');
  // ничего не распозналось — списывать не за что
  if (!text) await refundUsage(c.tenantId, metric).catch(() => undefined);
  if (q.clientId) {
    await prisma.aiRequest.create({
      data: { tenantId: c.tenantId, clientId: q.clientId, type: 'transcribe', status: text ? 'ok' : 'empty', model },
    }).catch(() => undefined);
  }
  return ok({ text });
});

app.post('/ai/generate-workout', AI_RATE, async (req) => {
  const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
  // генератор — инструмент тренера: клиент не должен видеть и менять силовые чужих карточек
  if (c.role !== 'owner' && c.role !== 'coach') return fail('FORBIDDEN', 'только для тренера');
  const body = parseBody(GenerateWorkoutRequestSchema, req.body);
  if (!body) return BAD();
  const client = await prisma.client.findFirst({ where: { id: body.clientId, tenantId: c.tenantId } });
  if (!client) return fail('CLIENT_NOT_FOUND', 'not found');
  // ИИ по тарифу нет — тренировка по правилам (как без ключа), а не ошибка
  const usage = await checkAndCountUsage(c.tenantId, 'ai_workout_gen_count', 'ai_workout_generation_monthly_limit');
  const readiness = await readinessDto(c.tenantId, body.clientId);

  // Ограничения клиента — до промпта, не после (WORKPLAN Ф2.1 п.5): запреты вырезают
  // упражнения из кандидатов ЗАРАНЕЕ, чтобы модель физически не могла их выбрать.
  // Травмы по части тела так строго не отфильтровать — они уходят в промпт текстом.
  // Пул тот же, что у программы: ядро каталога + упражнения с картинкой по мышцам,
  // дома — без штанги и тренажёров.
  const { list: pool, constraintTexts } = await programCandidates({
    tenantId: c.tenantId, clientId: body.clientId, environment: client.environment, limit: 120,
  });
  const candidates = pool.map((e) => ({
    id: e.id, slug: e.id, nameRu: e.nameRu, nameEn: e.nameEn, movementType: null, equipment: e.equipment,
    primaryMuscles: e.primaryMuscles, secondaryMuscles: e.secondaryMuscles, category: '', mediaId: e.mediaId,
    baseWeight: legacyBaseWeight(e),
  })) as never[];

  // Силовые клиента (ИИ v2): история + сохранённые + «жмёт 200» из пожеланий + ввод
  // в мастере. Модель выбирает упражнения, а килограммы после неё пересчитываются
  // от 1ПМ — раньше они шли из общей таблицы, и 200 кг в пожеланиях терялись.
  const strength = await resolveStrength(c.tenantId, client, body.baselines, body.note);
  const profile = strength.persona;

  // последние 3 тренировки — чтобы генератор не предлагал то же самое подряд
  const recent = await prisma.workout.findMany({
    where: { tenantId: c.tenantId, clientId: body.clientId, status: 'completed' },
    orderBy: { completedAt: 'desc' }, take: 3,
    include: { exercises: { include: { exercise: true, sets: true } } },
  });
  const clientCtx: GenerateContext = {
    goal: client.primaryGoal,
    environment: client.environment,
    constraints: constraintTexts,
    recentWorkouts: recent.map((w) => ({
      title: w.title ?? 'Тренировка',
      exercises: w.exercises.map((we) => {
        const best = we.sets.filter((s) => s.completed).sort((a, b) => Number(b.actualWeightKg ?? 0) - Number(a.actualWeightKg ?? 0))[0];
        const wt = best?.actualWeightKg ?? best?.plannedWeightKg;
        const reps = best?.actualReps ?? best?.plannedReps;
        return wt != null && reps != null ? `${we.exercise.nameRu} ${wt}×${reps}` : we.exercise.nameRu;
      }),
    })),
  };

  const meta: import('./ai.js').AiCallMeta = { noAi: !usage.allowed };
  const result = body.mode === 'week'
    ? await generateWeekAI(body, readiness, candidates, meta, profile, clientCtx)
    : await generateAI(body, readiness, candidates, meta, profile, clientCtx);
  const poolById = new Map(pool.map((e) => [e.id, e]));
  normalizeWorkoutDose(result, poolById, body.intensity, levelOf(client.experienceLevel));
  applyStrengthWeights(result, poolById, strength.baselines, body.intensity);
  // без ИИ по тарифу — первой фразой, чтобы тренер не гадал, почему тренировка проще
  const noAi = usage.allowed ? '' : 'Собрано по правилам, без ИИ: его нет в тарифе или закончился месячный лимит.';
  const basis = `Веса — от силовых клиента: ${baselinesSummary(strength.baselines)}.`;
  if ('days' in result) result.explanation = [noAi, result.explanation, basis].filter(Boolean).join(' ');
  else result.coachNotes = [noAi, result.coachNotes, basis].filter(Boolean).join(' ');
  await prisma.aiRequest.create({
    data: {
      tenantId: c.tenantId, clientId: body.clientId, type: 'generate_workout', status: 'ok',
      model: meta.model ?? `deterministic(${meta.fallback ?? 'no_key'})`, tokenUsage: meta.usage ?? undefined,
    },
  });
  return ok(result);
});

app.post('/clients/:id/nutrition/plan', AI_RATE, async (req) => {
  const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
  // Клиент тренера план себе не составляет: питание ведёт тренер (клиент видит сохранённый
  // план у себя), да и AI-лимит тарифа — тренерский. «Занимающийся сам» — owner, его не трогаем.
  if (c.role === 'client') return fail('FORBIDDEN', 'план питания составляет тренер');
  const { id } = req.params as { id: string };
  const client = await prisma.client.findFirst({ where: { id, tenantId: c.tenantId } });
  if (!client) return fail('CLIENT_NOT_FOUND', 'not found');
  const usage = await checkAndCountUsage(c.tenantId, 'ai_nutrition_plan_count', 'ai_workout_generation_monthly_limit');
  if (!usage.allowed) return fail('LIMIT_REACHED', 'AI-функции доступны на тарифе Pro. Обновите план.');
  // та же норма, что в дневнике: с темпом из анкеты
  const targets = clientTargets(client);
  const diet = anketaField(client.questionnaire, 'diet');
  const meta: import('./ai.js').AiCallMeta = {};
  const plan = await generateNutritionAI(targets, { note: client.notes ?? undefined, diet: Array.isArray(diet) ? diet.filter((d): d is string => typeof d === 'string') : undefined }, meta);
  // сохраняем сразу: план переживает закрытие панели и виден клиенту (Н2)
  await saveNutritionPlan(c.tenantId, id, plan);
  await prisma.aiRequest.create({
    data: {
      tenantId: c.tenantId, clientId: id, type: 'nutrition_plan', status: 'ok',
      model: meta.model ?? `deterministic(${meta.fallback ?? 'none'})`, tokenUsage: meta.usage ?? undefined,
    },
  });
  return ok(plan);
});

/* =============================== BILLING + TELEGRAM + FEATURES (modules) =============================== */
registerBilling(app);
registerAnalytics(app);
registerTelegram(app);
registerReferral(app);
registerFeatures(app);
registerWeekReview(app);
await registerMedia(app);
// медиа упражнений с кэшем на диске — только на своём сервере (EXMEDIA_DIR); на Render это делает воркер
registerExmedia(app);
// сам сайт с этого же адреса — когда задан WEB_DIST (Render, пока нет своего сервера)
registerWebStatic(app);
registerReminders(app);
registerBaza(app);
// кнопка «Начать тренировку» открывает приложение в чате бота «БАЗА» — вход с подписью его токеном
acceptBazaLogin(bazaToken);
// страница плана «РОСТ»: setlyfit.ru/rost
registerRostSite(app);
// Tribute сообщает об оплате «Системы жима» → файл сразу (baza-tribute.ts)
registerTribute(app);
registerInvoices(app);
registerCalendar(app);
registerPrograms(app);
// план из бота @roma_baza_bot сразу программой в приложении (baza-plan-app.ts)
registerBazaPlanApp(app, { ensureSelf, selfSession });
registerImport(app);
registerWeeklyReports(app);
registerBooking(app);
registerClientContent(app);
registerHabits(app);
registerCoachChat(app);
registerChat(app);
registerJournal(app);
registerGyms(app);
registerCoachRecipes(app);
registerConsent(app);
registerAccount(app);
registerFirstSteps(app);
registerNutrition(app);
registerStreak();
registerCoachLink(app);
registerCoachDay(app);
registerInsights(app);
registerErrors(app);

app.get('/health', async (req) => {
  // ?db=1 — сколько миллисекунд до базы: если API и база в разных регионах (Render в США,
  // Neon во Франкфурте), каждый запрос к базе ~150 мс — это и есть «лаги» приложения
  if ((req.query as { db?: string }).db) {
    const times: number[] = [];
    for (let i = 0; i < 3; i++) {
      const t = performance.now();
      await prisma.$queryRaw`SELECT 1`;
      times.push(Math.round(performance.now() - t));
    }
    return ok({ status: 'up', aiLive, version: VERSION, dbMs: times });
  }
  return ok({ status: 'up', aiLive, version: VERSION });
});
// какой коммит сейчас работает (Render подставляет его сам) — видно, доехала ли выкладка
// коммит сборки: на Render его выставляет Render, на своём сервере — deploy/push.sh
const VERSION = (process.env.GIT_COMMIT?.trim() || process.env.RENDER_GIT_COMMIT)?.slice(0, 7) ?? null;

/** Замер → DTO: стандартные колонки + произвольные зоны из extra. */
function measurementDto(m: {
  id: string; measuredAt: Date; weightKg: unknown; chestCm: unknown; waistCm: unknown;
  armCm: unknown; thighCm: unknown; extra: unknown;
}) {
  const num = (v: unknown) => (v == null ? null : Number(v));
  return {
    id: m.id, measuredAt: m.measuredAt.toISOString().slice(0, 10),
    weightKg: num(m.weightKg), chestCm: num(m.chestCm), waistCm: num(m.waistCm),
    armCm: num(m.armCm), thighCm: num(m.thighCm),
    extra: (m.extra as Record<string, number> | null) ?? null,
  };
}

/** Категория → slug'и первичных мышц (для SQL-фильтра каталога). */
const CATEGORY_SLUGS: Record<string, string[]> = {
  'Грудь': ['chest'],
  'Спина': ['back', 'lats', 'traps', 'lower_back'],
  'Ноги': ['quads', 'hamstrings', 'glutes', 'calves', 'adductors', 'abductors'],
  'Плечи': ['shoulders', 'front_delts', 'side_delts', 'rear_delts'],
  'Руки': ['biceps', 'triceps', 'forearms'],
  'Кор': ['abs', 'obliques'],
};

function categoryOf(primary: string[]): string {
  const s = primary[0] ?? '';
  if (['chest'].includes(s)) return 'Грудь';
  if (['back', 'lats', 'traps', 'lower_back'].includes(s)) return 'Спина';
  if (['quads', 'hamstrings', 'glutes', 'calves', 'adductors', 'abductors'].includes(s)) return 'Ноги';
  if (['shoulders', 'front_delts', 'side_delts', 'rear_delts'].includes(s)) return 'Плечи';
  if (['biceps', 'triceps', 'forearms'].includes(s)) return 'Руки';
  return 'Кор';
}

/* ---- graceful shutdown: finish in-flight requests, close DB connections ---- */
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.on(signal, async () => {
    app.log.info(`${signal} received, shutting down`);
    try {
      await app.close();
      await prisma.$disconnect();
      process.exit(0);
    } catch (e) {
      app.log.error(e, 'shutdown error');
      process.exit(1);
    }
  });
}

app.listen({ port: PORT, host: process.env.HOST?.trim() || '0.0.0.0' }).then(async () => {
  app.log.info(`${APP_NAME} API on :${PORT} (AI ${aiLive ? 'live: Claude' : 'fallback: deterministic'})`);
  // регистрируем вебхук бота — без него ссылки-приглашения (?start=inv_…) не работают
  await setupTelegramWebhook((m) => app.log.info(m)).catch((e) => app.log.error({ e }, 'setupTelegramWebhook failed'));
  await setupBazaWebhook((m) => app.log.info(m)).catch((e) => app.log.error({ e }, 'setupBazaWebhook failed'));
  // Расширение каталога (Everkinetic + free-exercise-db): прод-базу руками не сидят,
  // поэтому недостающие упражнения досоздаются при старте. Уже созданные не трогаем.
  await syncCatalogExtras(prisma)
    .then((n) => { if (n) app.log.info(`catalog extras: +${n} exercises`); })
    .catch((e) => app.log.error({ e }, 'syncCatalogExtras failed'));
  // Фото и видео людей: старое — из Telegram на наш сервер (media.ts), потом стираем файлы,
  // на которых больше нет ссылок. Через минуту после старта и в фоне — запуск не ждёт;
  // уборка ещё и раз в сутки (выкладки бывают чаще — поэтому и при старте)
  const tidyMedia = () => sweepUnusedMedia()
    .then((r) => { if (r.removed) app.log.info({ media: r }, 'media sweep'); })
    .catch((e) => app.log.error({ e }, 'sweepUnusedMedia failed'));
  setTimeout(() => {
    void migrateTelegramMedia()
      .then((r) => { if (r.moved || r.failed) app.log.info({ media: r }, 'media from telegram'); })
      .catch((e) => app.log.error({ e }, 'migrateTelegramMedia failed'))
      .then(tidyMedia);
  }, 60_000).unref();
  setInterval(() => void tidyMedia(), 24 * 3600_000).unref();
});
