import { prisma } from '@fit/db';
import { resolveToken } from './auth.js';

/** Shared HTTP helpers + auth context (tenant resolution, ADR-005). */

export const ok = <T>(data: T) => ({ data, error: null });
export const fail = (code: string, message: string) => ({ data: null, error: { code, message } });

export interface Ctx {
  userId: string;
  tenantId: string;
  role: string;
}

export function ctx(req: { headers: Record<string, unknown> }): Promise<Ctx | null> {
  return resolveToken(req.headers['authorization'] as string | undefined);
}

/**
 * Можно ли текущему пользователю трогать запись клиента с этим clientId.
 *
 * Клиент живёт в тенанте своего тренера вместе с остальными его клиентами, поэтому
 * проверки по tenantId ему мало: подставив чужой id (тренировки, подхода, фото,
 * замера), он дотянулся бы до данных соседа по залу. Заслон в server.ts закрывает
 * только пути /clients/:id/*, а у ручек вроде /workouts/:id или /photos/:id клиент
 * виден лишь по самой записи — её и сверяем с его собственной карточкой.
 *
 * Тренеру (owner/coach, в том числе занимающемуся сам — он владелец своего
 * пространства) доступен весь тенант: для него сразу true, без запроса в базу.
 * Всем остальным (client, guest) — только своя карточка.
 */
export async function canAccessClient(c: Ctx, clientId: string): Promise<boolean> {
  if (c.role === 'owner' || c.role === 'coach') return true;
  return (await ownClientId(c)) === clientId;
}

export const isCoach = (c: Ctx) => c.role === 'owner' || c.role === 'coach';

/**
 * Клиент тренера может составить программу себе сам (владелец 19.10.2026: «тренер увидит,
 * исправит, если что»): только на своей карточке и только пока программы нет или она его
 * собственная (meta.by === 'client'). Программу, которую назначил тренер, клиент не перепишет.
 */
export async function canEditProgram(c: Ctx, clientId: string): Promise<boolean> {
  if (isCoach(c)) return true;
  if (c.role !== 'client' || (await ownClientId(c)) !== clientId) return false;
  const p = await prisma.clientProgram.findFirst({ where: { tenantId: c.tenantId, clientId }, select: { meta: true } });
  return !p || (p.meta as { by?: string } | null)?.by === 'client';
}

/**
 * Карточка клиента этого человека в тенанте. Её ищет почти каждый запрос клиента
 * (заслон «только своё»), а база далеко — каждый поиск ~150 мс. Помним минуту и
 * только найденную: только что привязанный по приглашению сразу найдётся заново,
 * а ушедший от тренера теряет вход вместе с сессией (revokeUserTenantSessions).
 */
const ownCache = new Map<string, { id: string; at: number }>();
const OWN_TTL_MS = 60_000;
export async function ownClientId(c: { tenantId: string; userId: string }): Promise<string | null> {
  const key = `${c.tenantId}:${c.userId}`;
  const hit = ownCache.get(key);
  if (hit && Date.now() - hit.at < OWN_TTL_MS) return hit.id;
  const own = await prisma.client.findFirst({ where: { tenantId: c.tenantId, userId: c.userId }, select: { id: true } });
  if (own) ownCache.set(key, { id: own.id, at: Date.now() });
  else ownCache.delete(key);
  if (ownCache.size > 5000) ownCache.clear(); // страховка от разрастания
  return own?.id ?? null;
}
