import crypto from 'node:crypto';

export { validateInitData, type TelegramUser } from './init-data.js';

import { prisma } from '@fit/db';
import { sha256Hex } from './security.js';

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

/*
 * Токены сессий. В базе лежит только sha256 токена (аудит 03.11.2026): утечка базы или копии больше
 * не равна всем входам сразу. Сам токен знает только приложение человека. Старые сессии перевела
 * миграция 20261104000000_session_token_sha256, люди не выходят.
 */
const SESSION_TTL_DAYS = 30;
const tokenOf = (header: string) => header.replace(/^Bearer\s+/i, '');
// hot cache по хешу: avoids a DB roundtrip on every request; DB stays the source of truth
const sessionCache = new Map<string, { userId: string; tenantId: string; role: string; expiresAt: number }>();

/**
 * Токен выдан прежней версией уже после миграции (перед перезапуском старый процесс ещё пару секунд
 * отвечает): в базе он открытым текстом. Переводим при первой встрече. Только 48 знаков — длина
 * настоящего токена: хеш из утёкшей базы длиной 64 здесь не сойдёт за токен.
 */
async function adoptPlainSession(token: string, hash: string) {
  if (token.length !== 48) return null;
  const plain = await prisma.session.findUnique({ where: { token } });
  if (!plain) return null;
  return prisma.session.update({ where: { id: plain.id }, data: { token: hash } }).catch(() => null);
}

export async function issueToken(payload: { userId: string; tenantId: string; role: string }): Promise<string> {
  const token = crypto.randomBytes(24).toString('hex');
  const hash = sha256Hex(token);
  const expiresAt = new Date(Date.now() + SESSION_TTL_DAYS * 24 * 3600 * 1000);
  await prisma.session.create({ data: { token: hash, ...payload, expiresAt } });
  sessionCache.set(hash, { ...payload, expiresAt: expiresAt.getTime() });
  return token;
}

export async function resolveToken(header: string | undefined) {
  if (!header) return null;
  const token = tokenOf(header);
  const hash = sha256Hex(token);
  const cached = sessionCache.get(hash);
  if (cached) {
    if (cached.expiresAt > Date.now()) return { userId: cached.userId, tenantId: cached.tenantId, role: cached.role };
    sessionCache.delete(hash);
    return null;
  }
  const s = (await prisma.session.findUnique({ where: { token: hash } })) ?? (await adoptPlainSession(token, hash));
  if (!s || s.expiresAt.getTime() <= Date.now()) return null;
  sessionCache.set(hash, { userId: s.userId, tenantId: s.tenantId, role: s.role, expiresAt: s.expiresAt.getTime() });
  return { userId: s.userId, tenantId: s.tenantId, role: s.role };
}

/**
 * Продлить сессию сайта, если до конца меньше половины срока: приложение на экране телефона
 * открывают каждый день, и раз в месяц заново входить через бота незачем.
 */
export async function extendToken(header: string | undefined) {
  if (!header) return;
  const hash = sha256Hex(tokenOf(header));
  const s = await prisma.session.findUnique({ where: { token: hash } });
  if (!s || s.expiresAt.getTime() - Date.now() > (SESSION_TTL_DAYS / 2) * 24 * 3600 * 1000) return;
  const expiresAt = new Date(Date.now() + SESSION_TTL_DAYS * 24 * 3600 * 1000);
  await prisma.session.update({ where: { token: hash }, data: { expiresAt } });
  sessionCache.set(hash, { userId: s.userId, tenantId: s.tenantId, role: s.role, expiresAt: expiresAt.getTime() });
}

/** Закрыть все входы человека в этот тенант — ушёл от тренера, доступ должен пропасть сразу. */
export async function revokeUserTenantSessions(userId: string, tenantId: string) {
  for (const [hash, s] of sessionCache) if (s.userId === userId && s.tenantId === tenantId) sessionCache.delete(hash);
  await prisma.session.deleteMany({ where: { userId, tenantId } });
}

/** Человек удалил аккаунт — все его входы недействительны сразу, в том числе из памяти сервера. */
export function forgetUserSessions(userId: string) {
  for (const [hash, s] of sessionCache) if (s.userId === userId) sessionCache.delete(hash);
}

export async function revokeToken(header: string | undefined) {
  if (!header) return;
  const token = tokenOf(header);
  const hash = sha256Hex(token);
  sessionCache.delete(hash);
  await prisma.session.deleteMany({ where: { token: { in: token.length === 48 ? [hash, token] : [hash] } } });
}
