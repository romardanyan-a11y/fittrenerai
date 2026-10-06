import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { prisma } from '@fit/db';
import { INGREDIENTS } from '@fit/domain';
import { ok, fail, ctx } from './http.js';

/**
 * Рецепты тренера (очередь владельца: «рецепты тренера» в «Питании»). Та же форма, что у
 * встроенных рецептов: продукты из справочника (domain/recipe-data.ts) с граммами на все
 * порции и шаги — калории и БЖУ считает код, руками их не вписать и не соврать. Пишет
 * тренер (и занимающийся сам — у себя), читают все в тенанте: его клиенты видят раздел
 * «От тренера» среди рецептов.
 */

const MEALS = ['breakfast', 'lunch', 'snack', 'dinner'] as const;
const RecipeSchema = z.object({
  title: z.string().trim().min(2).max(80),
  meals: z.array(z.enum(MEALS)).min(1).max(4),
  minutes: z.number().int().min(1).max(600),
  servings: z.number().int().min(1).max(20),
  items: z.array(z.tuple([z.string().max(40), z.number().min(1).max(5000)])).min(1).max(30)
    .refine((xs) => xs.every(([id]) => id in INGREDIENTS), 'неизвестный продукт'),
  steps: z.array(z.string().trim().min(1).max(500)).max(20),
});

const dto = (r: { id: string; title: string; meals: string[]; minutes: number; servings: number; items: unknown; steps: unknown; updatedAt: Date }) => ({
  id: r.id, title: r.title, meals: r.meals, minutes: r.minutes, servings: r.servings,
  items: r.items as [string, number][], steps: r.steps as string[], updatedAt: r.updatedAt.toISOString(),
});

export function registerCoachRecipes(app: FastifyInstance) {
  app.get('/recipes/coach', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    const rows = await prisma.coachRecipe.findMany({ where: { tenantId: c.tenantId }, orderBy: { updatedAt: 'desc' }, take: 200 });
    return ok({ recipes: rows.map(dto), canEdit: c.role !== 'client' });
  });

  app.post('/recipes/coach', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    if (c.role === 'client') return fail('FORBIDDEN', 'рецепты добавляет тренер');
    const body = RecipeSchema.safeParse(req.body ?? {});
    if (!body.success) return fail('BAD_REQUEST', 'Проверьте название, продукты и граммы');
    if ((await prisma.coachRecipe.count({ where: { tenantId: c.tenantId } })) >= 200) return fail('TOO_MANY', 'Не больше 200 рецептов');
    const r = await prisma.coachRecipe.create({ data: { tenantId: c.tenantId, ...body.data } });
    return ok(dto(r));
  });

  app.put('/recipes/coach/:id', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    if (c.role === 'client') return fail('FORBIDDEN', 'рецепты меняет тренер');
    const { id } = req.params as { id: string };
    const body = RecipeSchema.safeParse(req.body ?? {});
    if (!body.success) return fail('BAD_REQUEST', 'Проверьте название, продукты и граммы');
    const found = await prisma.coachRecipe.findFirst({ where: { id, tenantId: c.tenantId }, select: { id: true } });
    if (!found) return fail('RECIPE_NOT_FOUND', 'not found');
    const r = await prisma.coachRecipe.update({ where: { id }, data: body.data });
    return ok(dto(r));
  });

  app.delete('/recipes/coach/:id', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    if (c.role === 'client') return fail('FORBIDDEN', 'рецепты удаляет тренер');
    const { id } = req.params as { id: string };
    const r = await prisma.coachRecipe.deleteMany({ where: { id, tenantId: c.tenantId } });
    return r.count ? ok({ deleted: true }) : fail('RECIPE_NOT_FOUND', 'not found');
  });
}
