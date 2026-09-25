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
  const own = await prisma.client.findFirst({ where: { tenantId: c.tenantId, userId: c.userId }, select: { id: true } });
  return own != null && own.id === clientId;
}
