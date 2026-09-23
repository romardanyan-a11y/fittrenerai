import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { prisma, type Prisma } from '@fit/db';
import { ok, fail, ctx, type Ctx } from './http.js';
import { tgCall, onBotCallback, closeButtons, openAppKeyboard, appUrl, type BotCallbackQuery } from './telegram-bot.js';

/**
 * Счёт клиенту за пакет занятий — прямо в Telegram.
 *
 * Настоящего эквайринга нет (YooKassa требует самозанятость/ИП), поэтому схема
 * честная и ручная, как у большинства тренеров сегодня — только без переписки:
 *   1. тренер жмёт «Выставить счёт» → клиенту приходит сообщение с суммой,
 *      реквизитами тренера и кнопкой «Я оплатил(а)»;
 *   2. клиент переводит и жмёт кнопку → тренеру приходит «Анна сообщает об
 *      оплате» с кнопкой «Подтвердить оплату»;
 *   3. тренер подтверждает (в боте или в приложении) → пакет активируется,
 *      клиент получает уведомление.
 * Пакет создаётся только на шаге 3: деньги видит тренер, а не приложение.
 */

const isCoach = (c: Ctx) => c.role === 'owner' || c.role === 'coach';
const rub = (n: number) => `${new Intl.NumberFormat('ru-RU').format(n)} ₽`;
const sessionsWord = (n: number) =>
  n % 10 === 1 && n % 100 !== 11 ? 'занятие'
    : [2, 3, 4].includes(n % 10) && ![12, 13, 14].includes(n % 100) ? 'занятия' : 'занятий';
const packageLabel = (inv: { totalSessions: number; priceRub: number }) =>
  `${inv.totalSessions} ${sessionsWord(inv.totalSessions)} — ${rub(inv.priceRub)}`;

type Db = Prisma.TransactionClient | typeof prisma;

/**
 * Продать пакет: новый пакет заменяет активный (остаток не суммируется — так проще
 * учёт, так было и раньше). Общий путь для ручной продажи и оплаченного счёта.
 */
export async function sellPackage(
  db: Db,
  tenantId: string,
  clientId: string,
  input: { totalSessions: number; priceRub: number; note?: string | null; autoDeduct?: boolean },
) {
  await db.clientPackage.updateMany({
    where: { tenantId, clientId, status: 'active' },
    data: { status: 'archived' },
  });
  return db.clientPackage.create({
    data: {
      tenantId, clientId,
      totalSessions: input.totalSessions, priceRub: Math.round(input.priceRub), note: input.note ?? null,
      autoDeduct: input.autoDeduct ?? true,
    },
  });
}

function invoiceDto(i: {
  id: string; clientId: string; totalSessions: number; priceRub: number; note: string | null;
  status: string; createdAt: Date; claimedAt: Date | null; paidAt: Date | null;
}) {
  return {
    id: i.id, clientId: i.clientId, totalSessions: i.totalSessions, priceRub: i.priceRub, note: i.note,
    status: i.status as 'sent' | 'claimed' | 'paid' | 'cancelled',
    createdAt: i.createdAt.toISOString(),
    claimedAt: i.claimedAt?.toISOString() ?? null,
    paidAt: i.paidAt?.toISOString() ?? null,
  };
}

/**
 * Чей это счёт — имя и реквизиты в сообщении, Telegram для «клиент оплатил».
 * В студии тренеров несколько: берём профиль того, кто выставляет счёт (или
 * ведущего тренера клиента), и только потом — первый в тенанте.
 */
async function coachOf(tenantId: string, prefer: { userId?: string; coachProfileId?: string } = {}) {
  const include = { user: true } as const;
  const coach =
    (prefer.userId ? await prisma.coachProfile.findFirst({ where: { tenantId, userId: prefer.userId }, include }) : null)
    ?? (prefer.coachProfileId ? await prisma.coachProfile.findFirst({ where: { tenantId, id: prefer.coachProfileId }, include }) : null)
    ?? await prisma.coachProfile.findFirst({ where: { tenantId }, include, orderBy: { createdAt: 'asc' } });
  const tenant = await prisma.tenant.findUnique({ where: { id: tenantId }, select: { name: true } });
  return {
    profile: coach,
    name: coach?.user?.displayName ?? tenant?.name ?? 'ваш тренер',
    telegramUserId: coach?.user?.telegramUserId ?? null,
  };
}

/**
 * Подтвердить оплату: счёт → paid, пакет создаётся в той же транзакции. Повторное
 * подтверждение (двойной тап, бот + приложение) ничего не создаёт второй раз —
 * смену статуса выигрывает ровно один вызов.
 */
export async function confirmInvoice(invoiceId: string, tenantId: string) {
  const result = await prisma.$transaction(async (tx) => {
    const flipped = await tx.packageInvoice.updateMany({
      where: { id: invoiceId, tenantId, status: { in: ['sent', 'claimed'] } },
      data: { status: 'paid', paidAt: new Date() },
    });
    const inv = await tx.packageInvoice.findFirst({ where: { id: invoiceId, tenantId } });
    if (!inv) return { error: 'INVOICE_NOT_FOUND' as const };
    if (flipped.count === 0) return { invoice: inv, fresh: false };
    const pkg = await sellPackage(tx, tenantId, inv.clientId, {
      totalSessions: inv.totalSessions, priceRub: inv.priceRub, note: inv.note ?? 'оплачен по счёту',
    });
    const updated = await tx.packageInvoice.update({ where: { id: inv.id }, data: { packageId: pkg.id } });
    return { invoice: updated, fresh: true };
  });
  if ('error' in result) return result;

  if (result.fresh) {
    const client = await prisma.client.findUnique({ where: { id: result.invoice.clientId }, include: { user: true } });
    const tgId = client?.user?.telegramUserId;
    if (tgId) {
      await tgCall('sendMessage', {
        chat_id: tgId,
        text: `✅ Оплата подтверждена! Пакет активен: ${packageLabel(result.invoice)}.\nДо встречи на тренировке 💪`,
        reply_markup: openAppKeyboard('▶ Открыть FitTrenerAI', '/me'),
      }).catch(() => undefined);
    }
  }
  return result;
}

/** Клиент нажал «Я оплатил(а)». */
async function onClientPaid(q: BotCallbackQuery, invoiceId: string) {
  const inv = await prisma.packageInvoice.findUnique({
    where: { id: invoiceId },
    include: { client: { include: { user: true } } },
  });
  if (!inv) return 'Счёт не найден';
  if (inv.client.user?.telegramUserId !== String(q.from.id)) return 'Эта кнопка не для вас';
  if (inv.status === 'paid') { await closeButtons(q, '✅ Оплата уже подтверждена.'); return 'Уже подтверждено'; }
  if (inv.status === 'cancelled') { await closeButtons(q, 'Тренер отменил этот счёт.'); return 'Счёт отменён'; }
  // условная запись: двойной тап или повтор вебхука не должны прислать тренеру
  // два «сообщает об оплате» с двумя кнопками подтверждения
  const claimed = await prisma.packageInvoice.updateMany({
    where: { id: inv.id, status: 'sent' },
    data: { status: 'claimed', claimedAt: new Date() },
  });
  if (claimed.count === 1) {
    const coach = await coachOf(inv.tenantId, { coachProfileId: inv.client.coachId });
    if (coach.telegramUserId) {
      await tgCall('sendMessage', {
        chat_id: coach.telegramUserId,
        text: [
          `💰 ${inv.client.fullName} сообщает об оплате`,
          `Пакет: ${packageLabel(inv)}`,
          '',
          'Проверьте поступление и подтвердите — пакет активируется, клиент получит уведомление.',
        ].join('\n'),
        reply_markup: {
          inline_keyboard: [
            [{ text: '✅ Подтвердить оплату', callback_data: `ic:${inv.id}` }],
            [{ text: 'Открыть карточку клиента', web_app: { url: appUrl(`/clients/${inv.clientId}`) } }],
          ],
        },
      }).catch(() => undefined);
    }
  }
  await closeButtons(q, '⏳ Отметили оплату — ждём подтверждения тренера.');
  return 'Передали тренеру';
}

/** Тренер нажал «Подтвердить оплату» в боте. */
async function onCoachConfirm(q: BotCallbackQuery, invoiceId: string) {
  const inv = await prisma.packageInvoice.findUnique({ where: { id: invoiceId } });
  if (!inv) return 'Счёт не найден';
  // подтверждать может только тренер этого тенанта
  const user = await prisma.user.findUnique({ where: { telegramUserId: String(q.from.id) } });
  const member = user
    ? await prisma.tenantMembership.findFirst({
        where: { tenantId: inv.tenantId, userId: user.id, role: { in: ['owner', 'coach'] } },
      })
    : null;
  if (!member) return 'Эта кнопка не для вас';
  if (inv.status === 'cancelled') { await closeButtons(q, 'Счёт был отменён.'); return 'Счёт отменён'; }
  const res = await confirmInvoice(inv.id, inv.tenantId);
  if ('error' in res) return 'Счёт не найден';
  await closeButtons(q, '✅ Подтверждено — пакет активен, клиент получил уведомление.');
  return 'Пакет активирован';
}

const CreateInvoiceSchema = z.object({
  totalSessions: z.number().int().min(1).max(200),
  priceRub: z.number().min(1).max(1_000_000),
  note: z.string().max(200).optional(),
});

const SettingsSchema = z.object({
  morningPlan: z.boolean().optional(),
  paymentDetails: z.string().max(500).nullable().optional(),
});

export function registerInvoices(app: FastifyInstance) {
  onBotCallback('ip', onClientPaid);
  onBotCallback('ic', onCoachConfirm);

  const parse = <S extends z.ZodTypeAny>(schema: S, body: unknown): z.infer<S> | null => {
    const r = schema.safeParse(body ?? {});
    return r.success ? r.data : null;
  };
  const BAD = () => fail('BAD_REQUEST', 'Некорректные данные запроса');

  /* ---- настройки тренера: утренний план и реквизиты для счетов ---- */
  app.get('/me/coach-settings', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    if (!isCoach(c)) return fail('FORBIDDEN', 'только для тренера');
    const coach = await prisma.coachProfile.findFirst({ where: { tenantId: c.tenantId, userId: c.userId } })
      ?? await prisma.coachProfile.findFirst({ where: { tenantId: c.tenantId } });
    return ok({ morningPlan: coach?.morningPlan ?? true, paymentDetails: coach?.paymentDetails ?? null });
  });

  app.patch('/me/coach-settings', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    if (!isCoach(c)) return fail('FORBIDDEN', 'только для тренера');
    const body = parse(SettingsSchema, req.body);
    if (!body) return BAD();
    const coach = await prisma.coachProfile.findFirst({ where: { tenantId: c.tenantId, userId: c.userId } })
      ?? await prisma.coachProfile.findFirst({ where: { tenantId: c.tenantId } });
    if (!coach) return fail('COACH_NOT_FOUND', 'coach profile missing');
    const updated = await prisma.coachProfile.update({
      where: { id: coach.id },
      data: {
        ...(body.morningPlan !== undefined ? { morningPlan: body.morningPlan } : {}),
        ...(body.paymentDetails !== undefined ? { paymentDetails: body.paymentDetails?.trim() || null } : {}),
      },
    });
    return ok({ morningPlan: updated.morningPlan, paymentDetails: updated.paymentDetails });
  });

  /* ---- счета ---- */
  app.get('/clients/:id/invoices', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    const { id } = req.params as { id: string };
    const list = await prisma.packageInvoice.findMany({
      where: { tenantId: c.tenantId, clientId: id }, orderBy: { createdAt: 'desc' }, take: 10,
    });
    return ok(list.map(invoiceDto));
  });

  app.post('/clients/:id/invoices', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    if (!isCoach(c)) return fail('FORBIDDEN', 'только для тренера');
    const { id } = req.params as { id: string };
    const body = parse(CreateInvoiceSchema, req.body);
    if (!body) return BAD();
    const client = await prisma.client.findFirst({ where: { id, tenantId: c.tenantId }, include: { user: true } });
    if (!client) return fail('CLIENT_NOT_FOUND', 'not found');
    const tgId = client.user?.telegramUserId;
    if (!tgId) return fail('CLIENT_NO_TELEGRAM', 'клиент ещё не подключил Telegram — отправьте ему приглашение');
    const coach = await coachOf(c.tenantId, { userId: c.userId, coachProfileId: client.coachId });
    const details = coach.profile?.paymentDetails?.trim();
    if (!details) return fail('NO_PAYMENT_DETAILS', 'укажите реквизиты для оплаты во вкладке «Я»');

    const inv = await prisma.packageInvoice.create({
      data: {
        tenantId: c.tenantId, clientId: id,
        totalSessions: body.totalSessions, priceRub: Math.round(body.priceRub), note: body.note?.trim() || null,
      },
    });
    const text = [
      `💳 Счёт от тренера ${coach.name}`,
      '',
      `Пакет: ${packageLabel(inv)}`,
      ...(inv.note ? [inv.note] : []),
      '',
      'Как оплатить:',
      details,
      '',
      'После оплаты нажмите кнопку ниже — тренер проверит поступление и подтвердит. Пакет появится в приложении.',
    ].join('\n');
    const res = (await tgCall('sendMessage', {
      chat_id: tgId,
      text,
      reply_markup: { inline_keyboard: [[{ text: '✅ Я оплатил(а)', callback_data: `ip:${inv.id}` }]] },
    }).catch(() => null)) as { ok?: boolean; skipped?: boolean } | null;
    if (!res?.ok) {
      // счёт, который не дошёл, хуже его отсутствия: тренер думал бы, что клиент в курсе
      await prisma.packageInvoice.delete({ where: { id: inv.id } });
      return fail('SEND_FAILED', 'не удалось отправить счёт в Telegram — возможно, клиент заблокировал бота');
    }
    return ok(invoiceDto(inv));
  });

  app.post('/invoices/:id/confirm', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    if (!isCoach(c)) return fail('FORBIDDEN', 'только для тренера');
    const { id } = req.params as { id: string };
    const current = await prisma.packageInvoice.findFirst({ where: { id, tenantId: c.tenantId } });
    if (!current) return fail('INVOICE_NOT_FOUND', 'not found');
    if (current.status === 'cancelled') return fail('INVOICE_CANCELLED', 'счёт отменён');
    const res = await confirmInvoice(id, c.tenantId);
    if ('error' in res) return fail('INVOICE_NOT_FOUND', 'not found');
    return ok(invoiceDto(res.invoice));
  });

  app.post('/invoices/:id/cancel', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    if (!isCoach(c)) return fail('FORBIDDEN', 'только для тренера');
    const { id } = req.params as { id: string };
    const flipped = await prisma.packageInvoice.updateMany({
      where: { id, tenantId: c.tenantId, status: { in: ['sent', 'claimed'] } },
      data: { status: 'cancelled' },
    });
    const inv = await prisma.packageInvoice.findFirst({ where: { id, tenantId: c.tenantId } });
    if (!inv) return fail('INVOICE_NOT_FOUND', 'not found');
    if (flipped.count === 0 && inv.status === 'paid') return fail('INVOICE_PAID', 'счёт уже оплачен');
    return ok(invoiceDto(inv));
  });
}
