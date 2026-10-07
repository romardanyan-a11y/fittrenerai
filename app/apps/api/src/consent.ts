import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { prisma } from '@fit/db';
import { SELF_TENANT } from '@fit/shared';
import { LEGAL } from '@fit/shared/data';
import { ok, fail, ctx, type Ctx } from './http.js';

/**
 * Согласие на обработку сведений о здоровье — вес, замеры, травмы и ограничения, самочувствие
 * (152-ФЗ, ст. 10: особая категория, только с согласия). Спрашиваем у тех, чьи это данные:
 * у клиента тренера и у занимающегося сам. Тренеру за себя отмечать нечего — за данные,
 * которые он сам вносит о клиенте, он отвечает по оферте (п. 5.3).
 *
 * Храним, когда дано и по какой редакции политики: в споре это и есть доказательство.
 */
async function required(c: Ctx): Promise<boolean> {
  if (c.role === 'client') return true;
  const t = await prisma.tenant.findUnique({ where: { id: c.tenantId }, select: { type: true } });
  return t?.type === SELF_TENANT;
}

export function registerConsent(app: FastifyInstance) {
  app.get('/me/consent', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    const u = await prisma.user.findUnique({ where: { id: c.userId }, select: { healthConsentAt: true, healthConsentVersion: true } });
    return ok({
      required: await required(c),
      health: u?.healthConsentAt?.toISOString() ?? null,
      version: u?.healthConsentVersion ?? null,
    });
  });

  app.post('/me/consent', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    const body = z.object({ health: z.literal(true) }).safeParse(req.body ?? {});
    if (!body.success) return fail('BAD_REQUEST', 'нужна отметка согласия');
    // уже дано — дату не переписываем: важна первая отметка
    const u = await prisma.user.findUnique({ where: { id: c.userId }, select: { healthConsentAt: true } });
    const at = u?.healthConsentAt ?? new Date();
    if (!u?.healthConsentAt) {
      await prisma.user.update({ where: { id: c.userId }, data: { healthConsentAt: at, healthConsentVersion: LEGAL.revision } });
    }
    return ok({ health: at.toISOString() });
  });
}
