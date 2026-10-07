import crypto from 'node:crypto';

/**
 * Telegram Mini App initData validation (02_PLATFORM_STRATEGY / Telegram docs).
 * Verifies the HMAC-SHA256 signature against the bot token, then returns the user.
 */
export interface TelegramUser {
  id: string;
  username?: string;
  firstName?: string;
  lastName?: string;
  /** t.me/<bot>/app?startapp=XXX → Telegram кладёт XXX сюда (инвайт-код клиента) */
  startParam?: string;
  /** есть только у пользователей с открытым фото профиля — бесплатный аватар «из коробки» */
  photoUrl?: string;
  /** человек разрешил боту писать ему первым (allows_write_to_pm) */
  allowsWriteToPm?: boolean;
}

export function validateInitData(initData: string, botToken: string): TelegramUser | null {
  if (!initData) return null;
  const params = new URLSearchParams(initData);
  const hash = params.get('hash');
  if (!hash) return null;
  params.delete('hash');

  const dataCheckString = [...params.entries()]
    .map(([k, v]) => `${k}=${v}`)
    .sort()
    .join('\n');

  const secret = crypto.createHmac('sha256', 'WebAppData').update(botToken).digest();
  const computed = crypto.createHmac('sha256', secret).update(dataCheckString).digest('hex');
  if (computed !== hash) return null;

  try {
    const user = JSON.parse(params.get('user') ?? '{}');
    return {
      id: String(user.id),
      username: user.username,
      firstName: user.first_name,
      lastName: user.last_name,
      startParam: params.get('start_param') ?? undefined,
      photoUrl: typeof user.photo_url === 'string' ? user.photo_url : undefined,
      allowsWriteToPm: user.allows_write_to_pm === true,
    };
  } catch {
    return null;
  }
}

/* ---- email/password (Web/PWA fallback, 05_API_SPEC) ---- */
import { prisma } from '@fit/db';
import { startTrialIfNew } from './entitlements.js';

function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}
function verifyPassword(password: string, stored: string): boolean {
  const [salt, derived] = stored.split(':');
  if (!salt || !derived) return false;
  const check = crypto.scryptSync(password, salt, 64).toString('hex');
  return crypto.timingSafeEqual(Buffer.from(check), Buffer.from(derived));
}

type AuthUser = { id: string; displayName: string | null; telegramUserId: string | null };
type AuthTenant = { id: string; name: string; type: string };
type AuthResult =
  | { ok: false; error: string }
  | { ok: true; user: AuthUser; tenant: AuthTenant; role: string };

export async function registerEmail(email: string, password: string, displayName?: string): Promise<AuthResult> {
  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) return { ok: false, error: 'EMAIL_TAKEN' };
  const user = await prisma.user.create({
    data: { email, passwordHash: hashPassword(password), displayName: displayName ?? email.split('@')[0]! },
  });
  const tenant = await prisma.tenant.create({ data: { name: `${user.displayName} · Тренинг`, type: 'solo_coach' } });
  const membership = await prisma.tenantMembership.create({
    data: { tenantId: tenant.id, userId: user.id, role: 'owner', status: 'active' },
  });
  await prisma.coachProfile.create({ data: { tenantId: tenant.id, userId: user.id } });
  await startTrialIfNew(tenant.id).catch(() => undefined);
  return { ok: true, user, tenant, role: membership.role };
}

export async function loginEmail(email: string, password: string): Promise<AuthResult> {
  const user = await prisma.user.findUnique({ where: { email } });
  if (!user?.passwordHash || !verifyPassword(password, user.passwordHash)) return { ok: false, error: 'INVALID_CREDENTIALS' };
  const membership = await prisma.tenantMembership.findFirst({ where: { userId: user.id, status: 'active' }, include: { tenant: true } });
  if (!membership) return { ok: false, error: 'NO_TENANT' };
  return { ok: true, user, tenant: membership.tenant, role: membership.role };
}

/**
 * Человек из Telegram — найти или завести. Раньше было «не нашли → создаём», и два
 * входа разом (двойное открытие мини-аппа, вход одновременно с /start у бота) оба
 * не находили и оба создавали: второй падал 500 на уникальном telegramUserId.
 */
export async function findOrCreateTelegramUser(
  telegramUserId: string,
  data: { displayName: string; telegramPhotoUrl?: string | null },
) {
  const found = await prisma.user.findUnique({ where: { telegramUserId } });
  if (found) return { user: found, created: false };
  try {
    return { user: await prisma.user.create({ data: { telegramUserId, ...data } }), created: true };
  } catch (e) {
    // параллельный вход успел создать — берём его запись
    if ((e as { code?: string }).code !== 'P2002') throw e;
    return { user: await prisma.user.findUniqueOrThrow({ where: { telegramUserId } }), created: false };
  }
}

/* ---- opaque session tokens, persisted in DB (survive restarts / multi-instance) ---- */
const SESSION_TTL_DAYS = 30;
// hot cache: avoids a DB roundtrip on every request; DB stays the source of truth
const sessionCache = new Map<string, { userId: string; tenantId: string; role: string; expiresAt: number }>();

export async function issueToken(payload: { userId: string; tenantId: string; role: string }): Promise<string> {
  const token = crypto.randomBytes(24).toString('hex');
  const expiresAt = new Date(Date.now() + SESSION_TTL_DAYS * 24 * 3600 * 1000);
  await prisma.session.create({ data: { token, ...payload, expiresAt } });
  sessionCache.set(token, { ...payload, expiresAt: expiresAt.getTime() });
  return token;
}

export async function resolveToken(header: string | undefined) {
  if (!header) return null;
  const token = header.replace(/^Bearer\s+/i, '');
  const cached = sessionCache.get(token);
  if (cached) {
    if (cached.expiresAt > Date.now()) return { userId: cached.userId, tenantId: cached.tenantId, role: cached.role };
    sessionCache.delete(token);
    return null;
  }
  const s = await prisma.session.findUnique({ where: { token } });
  if (!s || s.expiresAt.getTime() <= Date.now()) return null;
  sessionCache.set(token, { userId: s.userId, tenantId: s.tenantId, role: s.role, expiresAt: s.expiresAt.getTime() });
  return { userId: s.userId, tenantId: s.tenantId, role: s.role };
}

/**
 * Продлить сессию сайта, если до конца меньше половины срока: приложение на экране телефона
 * открывают каждый день, и раз в месяц заново входить через бота незачем.
 */
export async function extendToken(header: string | undefined) {
  if (!header) return;
  const token = header.replace(/^Bearer\s+/i, '');
  const s = await prisma.session.findUnique({ where: { token } });
  if (!s || s.expiresAt.getTime() - Date.now() > (SESSION_TTL_DAYS / 2) * 24 * 3600 * 1000) return;
  const expiresAt = new Date(Date.now() + SESSION_TTL_DAYS * 24 * 3600 * 1000);
  await prisma.session.update({ where: { token }, data: { expiresAt } });
  sessionCache.set(token, { userId: s.userId, tenantId: s.tenantId, role: s.role, expiresAt: expiresAt.getTime() });
}

/** Закрыть все входы человека в этот тенант — ушёл от тренера, доступ должен пропасть сразу. */
export async function revokeUserTenantSessions(userId: string, tenantId: string) {
  for (const [token, s] of sessionCache) if (s.userId === userId && s.tenantId === tenantId) sessionCache.delete(token);
  await prisma.session.deleteMany({ where: { userId, tenantId } });
}

/** Человек удалил аккаунт — все его входы недействительны сразу, в том числе из памяти сервера. */
export function forgetUserSessions(userId: string) {
  for (const [token, s] of sessionCache) if (s.userId === userId) sessionCache.delete(token);
}

export async function revokeToken(header: string | undefined) {
  if (!header) return;
  const token = header.replace(/^Bearer\s+/i, '');
  sessionCache.delete(token);
  await prisma.session.deleteMany({ where: { token } });
}
