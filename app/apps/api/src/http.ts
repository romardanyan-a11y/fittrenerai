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
