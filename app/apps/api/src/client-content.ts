import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { prisma } from '@fit/db';
import { NutritionPlanSchema, NutritionPlanInputSchema, NutritionTargetsInputSchema, type NutritionPlan, type NutritionTargetsInput, type SavedNutritionPlan } from '@fit/shared';
import { clientTargets } from './nutrition.js';
import { MATERIALS } from '@fit/shared/data';
import { articlePdf } from './pdf.js';
import { ok, fail, ctx } from './http.js';
import { tgCall, openAppKeyboard, tgSendDocument } from './telegram-bot.js';

/**
 * Что тренер отдаёт клиенту из приложения: сохранённый AI-план питания и статьи
 * из «Полезного». Раньше и то и другое жило только на экране тренера: план
 * пропадал вместе с закрытой панелью, а статью «для клиентов» клиенту было
 * никак не передать — только пересказать своими словами.
 *
 * Отправка — сообщением от бота в личку клиента с кнопкой, которая открывает
 * приложение сразу на нужном месте (разбор ссылки — apps/web/src/lib/deepLink.ts).
 */

/** Последний план клиента перезаписывается: «Другой вариант» заменяет, а не копит историю. */
export async function saveNutritionPlan(tenantId: string, clientId: string, plan: NutritionPlan): Promise<SavedNutritionPlan> {
  const row = await prisma.savedNutritionPlan.upsert({
    where: { clientId },
    update: { tenantId, plan: plan as object },
    create: { tenantId, clientId, plan: plan as object },
  });
  return { plan, savedAt: row.updatedAt.toISOString() };
}

async function loadNutritionPlan(tenantId: string, clientId: string): Promise<SavedNutritionPlan | null> {
  const row = await prisma.savedNutritionPlan.findFirst({ where: { clientId, tenantId } });
  if (!row) return null;
  // JSON из базы не доверяем вслепую: план с битой структурой уронил бы экран клиента
  const parsed = NutritionPlanSchema.safeParse(row.plan);
  return parsed.success ? { plan: parsed.data, savedAt: row.updatedAt.toISOString() } : null;
}

/** План текстом для Telegram — клиенту, поэтому на «ты». Лимит сообщения — 4096 символов. */
function nutritionPlanText(plan: NutritionPlan, coachName: string | null): string {
  const lines = [
    coachName ? `🍎 План питания от тренера ${coachName}` : '🍎 План питания от тренера',
    `${plan.targetKcal} ккал в день · Б ${plan.protein} / Ж ${plan.fat} / У ${plan.carbs} г`,
  ];
  for (const m of plan.meals) {
    lines.push('', `${m.name}${m.time ? ` · ${m.time}` : ''} — ${m.kcal} ккал`, ...m.items.map((i) => `• ${i}`));
  }
  if (plan.notes) lines.push('', plan.notes);
  lines.push('', 'План сохранён у тебя в приложении — раздел «Питание».');
  return lines.join('\n').slice(0, 4000);
}

/**
 * Клиент тренера и его Telegram. Ошибка — уже готовый ответ API: клиента нет или
 * он ещё не подключил Telegram (тогда тренеру надо сначала отправить приглашение).
 */
async function recipient(tenantId: string, clientId: string) {
  const client = await prisma.client.findFirst({ where: { id: clientId, tenantId }, include: { user: true } });
  if (!client) return { error: fail('CLIENT_NOT_FOUND', 'not found') };
  const tgId = client.user?.telegramUserId;
  if (!tgId) return { error: fail('CLIENT_NO_TELEGRAM', 'клиент ещё не подключил Telegram — отправьте ему приглашение') };
  return { client, tgId };
}

async function coachName(userId: string): Promise<string | null> {
  const u = await prisma.user.findUnique({ where: { id: userId }, select: { displayName: true } });
  return u?.displayName?.trim() || null;
}

/** sendMessage с разбором ответа: не настроен бот / Telegram не принял (клиент заблокировал бота). */
async function sendToClient(tgId: string, text: string, replyMarkup: object) {
  const res = (await tgCall('sendMessage', { chat_id: tgId, text, reply_markup: replyMarkup }).catch(() => null)) as
    { ok?: boolean; skipped?: boolean } | null;
  if (res?.skipped) return fail('NOT_CONFIGURED', 'бот не настроен');
  if (!res?.ok) return fail('SEND_FAILED', 'не удалось отправить в Telegram — возможно, клиент заблокировал бота');
  return ok({ sent: true });
}

/**
 * Нормы от тренера — в questionnaire.nutritionTargets (рядом с ответами анкеты, которые
 * и так читает расчёт норм). null — вернуть расчёт по анкете.
 */
async function setTargetsOverride(client: { id: string; questionnaire: unknown }, t: NutritionTargetsInput | null): Promise<void> {
  const q = (client.questionnaire && typeof client.questionnaire === 'object' ? client.questionnaire : {}) as Record<string, unknown>;
  const { nutritionTargets: _prev, ...rest } = q;
  await prisma.client.update({ where: { id: client.id }, data: { questionnaire: (t ? { ...rest, nutritionTargets: t } : rest) as object } });
}

export function registerClientContent(app: FastifyInstance) {
  // Тренер правит план руками или составляет с нуля: приёмы пищи, продукты, КБЖУ, комментарий.
  // applyTargets: true — нормы плана становятся нормами клиента в дневнике; false — расчёт по анкете.
  app.put('/clients/:id/nutrition/plan', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    if (c.role === 'client') return fail('FORBIDDEN', 'план питания составляет тренер');
    const { id } = req.params as { id: string };
    const body = z.object({ plan: NutritionPlanInputSchema, applyTargets: z.boolean().optional() }).safeParse(req.body ?? {});
    if (!body.success) return fail('BAD_REQUEST', 'Проверьте цифры плана');
    const client = await prisma.client.findFirst({ where: { id, tenantId: c.tenantId }, select: { id: true, questionnaire: true } });
    if (!client) return fail('CLIENT_NOT_FOUND', 'not found');
    const { plan, applyTargets } = body.data;
    const saved = await saveNutritionPlan(c.tenantId, id, plan);
    if (applyTargets !== undefined) {
      await setTargetsOverride(client, applyTargets ? { kcal: plan.targetKcal, protein: plan.protein, fat: plan.fat, carbs: plan.carbs } : null);
    }
    return ok(saved);
  });

  // Только нормы: задать свои или вернуть расчёт по анкете (targets: null)
  app.put('/clients/:id/nutrition/targets', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    if (c.role === 'client') return fail('FORBIDDEN', 'нормы задаёт тренер');
    const { id } = req.params as { id: string };
    const body = z.object({ targets: NutritionTargetsInputSchema.nullable() }).safeParse(req.body ?? {});
    if (!body.success) return fail('BAD_REQUEST', 'Проверьте цифры норм');
    const client = await prisma.client.findFirst({ where: { id, tenantId: c.tenantId }, select: { id: true, questionnaire: true } });
    if (!client) return fail('CLIENT_NOT_FOUND', 'not found');
    await setTargetsOverride(client, body.data.targets);
    const fresh = await prisma.client.findFirst({ where: { id, tenantId: c.tenantId } });
    const t = fresh ? clientTargets(fresh) : null;
    return ok(t ? { kcal: t.kcal, protein: t.protein, fat: t.fat, carbs: t.carbs, source: t.source } : null);
  });

  // Сохранённый план: тренеру, самому клиенту (чужих отсекает хук в server.ts) и «занимающемуся сам»
  app.get('/clients/:id/nutrition/plan', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    const { id } = req.params as { id: string };
    return ok(await loadNutritionPlan(c.tenantId, id));
  });

  // Н2: сохранённый план — клиенту в Telegram, текстом, с кнопкой «Открыть питание»
  app.post('/clients/:id/nutrition/plan/send', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    if (c.role === 'client') return fail('FORBIDDEN', 'только для тренера');
    const { id } = req.params as { id: string };
    const to = await recipient(c.tenantId, id);
    if ('error' in to) return to.error;
    const saved = await loadNutritionPlan(c.tenantId, id);
    if (!saved) return fail('PLAN_NOT_SAVED', 'сначала составьте план');
    return sendToClient(
      to.tgId,
      nutritionPlanText(saved.plan, await coachName(c.userId)),
      openAppKeyboard('🍎 Открыть питание', '/?open=nutrition'),
    );
  });

  // PDF материала — посмотреть перед отправкой или сохранить себе (тренер и клиент)
  app.get('/materials/:id/pdf', async (req, reply) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    const { id } = req.params as { id: string };
    const article = MATERIALS.find((a) => a.id === id);
    if (!article) return fail('ARTICLE_NOT_FOUND', 'материал не найден');
    const name = c.role === 'client' ? null : await coachName(c.userId);
    const bytes = await articlePdf(article, { coachName: name });
    return reply
      .header('content-type', 'application/pdf')
      .header('content-disposition', `inline; filename="setly-${article.id}.pdf"`)
      .send(Buffer.from(bytes));
  });

  // Н4: статья из «Полезного» — заголовок, анонс и кнопка, открывающая её в приложении
  app.post('/clients/:id/articles/send', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    if (c.role === 'client') return fail('FORBIDDEN', 'только для тренера');
    const { id } = req.params as { id: string };
    const body = z.object({ articleId: z.string().min(1).max(80), asPdf: z.boolean().optional() }).safeParse(req.body ?? {});
    if (!body.success) return fail('BAD_REQUEST', 'Некорректные данные запроса');
    const article = MATERIALS.find((a) => a.id === body.data.articleId);
    if (!article) return fail('ARTICLE_NOT_FOUND', 'материал не найден');
    const to = await recipient(c.tenantId, id);
    if ('error' in to) return to.error;
    const name = await coachName(c.userId);
    // файлом PDF (владелец 09.10.2026): красиво свёрстанный материал прямо в чат с ботом
    if (body.data.asPdf) {
      const client = await prisma.client.findFirst({ where: { id, tenantId: c.tenantId }, select: { fullName: true } });
      const bytes = await articlePdf(article, { coachName: name, clientName: client?.fullName.split(' ')[0] ?? null });
      const caption = `${article.kind === 'protocol' ? '📋' : '📖'} ${name ? `Тренер ${name} прислал` : 'Тренер прислал'} ${article.kind === 'protocol' ? 'протокол' : 'материал'}: «${article.title}»`;
      const r = await tgSendDocument(to.tgId, { name: `Setly — ${article.title.replace(/[\\/:*?"<>|]/g, '').slice(0, 80)}.pdf`, bytes, type: 'application/pdf' }, caption);
      if (r.skipped) return ok({ sent: false });
      if (!r.ok) return fail('TELEGRAM_FAILED', r.description ?? 'не удалось отправить');
      return ok({ sent: true });
    }
    const lead = article.lead.length > 400 ? `${article.lead.slice(0, 400).trimEnd()}…` : article.lead;
    const text = [
      name ? `📖 Тренер ${name} советует прочитать:` : '📖 Тренер советует прочитать:',
      '',
      `«${article.title}»`,
      '',
      lead,
      '',
      `${article.minutes} мин чтения`,
    ].join('\n');
    return sendToClient(to.tgId, text, openAppKeyboard('📖 Читать', `/?article=${encodeURIComponent(article.id)}`));
  });
}
