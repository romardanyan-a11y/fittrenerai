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
    };
  } catch {
    return null;
  }
}

/* ---- email/password (Web/PWA fallback, 05_API_SPEC) ---- */
import { prisma } from '@fit/db';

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
  return { ok: true, user, tenant, role: membership.role };
}

export async function loginEmail(email: string, password: string): Promise<AuthResult> {
  const user = await prisma.user.findUnique({ where: { email } });
  if (!user?.passwordHash || !verifyPassword(password, user.passwordHash)) return { ok: false, error: 'INVALID_CREDENTIALS' };
  const membership = await prisma.tenantMembership.findFirst({ where: { userId: user.id }, include: { tenant: true } });
  if (!membership) return { ok: false, error: 'NO_TENANT' };
  return { ok: true, user, tenant: membership.tenant, role: membership.role };
}

/* ---- minimal opaque session tokens (MVP; swap for JWT in prod) ---- */
const sessions = new Map<string, { userId: string; tenantId: string; role: string }>();

export function issueToken(payload: { userId: string; tenantId: string; role: string }): string {
  const token = crypto.randomBytes(24).toString('hex');
  sessions.set(token, payload);
  return token;
}

export function resolveToken(token: string | undefined) {
  if (!token) return null;
  return sessions.get(token.replace(/^Bearer\s+/i, '')) ?? null;
}
