/**
 * Кэш готовности мышц (см. liveReadinessMany в server.ts): минута жизни, сброс —
 * когда меняется то, из чего она считается (тренировка, самочувствие).
 * Отдельным модулем, чтобы сбрасывать его и из features.ts без круговых импортов.
 */
export type LiveReadiness = { scores: Record<string, number>; recoveryMult: number; habitBoostPct?: number };

export const READINESS_TTL_MS = 60_000;
export const readinessCache = new Map<string, { at: number; value: LiveReadiness }>();

export function invalidateReadiness(tenantId: string, clientId: string) {
  readinessCache.delete(`${tenantId}:${clientId}`);
}
