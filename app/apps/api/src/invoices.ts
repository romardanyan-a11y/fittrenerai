import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { prisma, type Prisma } from '@fit/db';
import { ok, fail, ctx, type Ctx } from './http.js';
import { tgCall, onBotCallback, closeButtons, openAppKeyboard, appUrl, type BotCallbackQuery } from './telegram-bot.js';
import { APP_NAME } from '@fit/shared';
import { isPeriod, periodEnd, periodLabel } from '@fit/domain';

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
type PeriodFields = { periodMonths?: number | null; periodDays?: number | null };
const periodOf = (x: PeriodFields) => ({ months: x.periodMonths ?? null, days: x.periodDays ?? null });
/** «10 занятий — 15 000 ₽» или «абонемент на 1 месяц — 5 000 ₽» (срок, а не занятия — 08.10.2026) */
const packageLabel = (inv: { totalSessions: number; priceRub: number } & PeriodFields) =>
  isPeriod(periodOf(inv))
    ? `абонемент на ${periodLabel(periodOf(inv))} — ${rub(inv.priceRub)}`
    : `${inv.totalSessions} ${sessionsWord(inv.totalSessions)} — ${rub(inv.priceRub)}`;
const dayMonth = (d: Date) => d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', timeZone: 'Europe/Moscow' });

type Db = Prisma.TransactionClient | typeof prisma;

/**
 * Продать пакет: новый пакет заменяет активный (остаток не суммируется — так проще
 * учёт, так было и раньше). Общий путь для ручной продажи и оплаченного счёта.
 *
 * Исключение — продление (carryOver): бот предлагает его, когда осталось 1–2
 * занятия, и клиент за них уже заплатил — они переходят в новый пакет.
 */
export async function sellPackage(
  db: Db,
  tenantId: string,
  clientId: string,
  input: { totalSessions: number; priceRub: number; note?: string | null; autoDeduct?: boolean; carryOver?: boolean } & PeriodFields,
) {
  // абонемент на срок: занятия не считаются; продление — с конца текущего срока, а не с
  // сегодня (оплаченные дни не теряются)
  if (isPeriod(periodOf(input))) {
    const now = new Date();
    const cur = input.carryOver
      ? await db.clientPackage.findFirst({ where: { tenantId, clientId, status: 'active', endsAt: { gt: now } }, orderBy: { endsAt: 'desc' }, select: { endsAt: true } })
      : null;
    const start = cur?.endsAt && cur.endsAt > now ? cur.endsAt : now;
    await db.clientPackage.updateMany({ where: { tenantId, clientId, status: 'active' }, data: { status: 'archived' } });
    return db.clientPackage.create({
      data: {
        tenantId, clientId, totalSessions: 0, priceRub: Math.round(input.priceRub), note: input.note?.trim() || null,
        autoDeduct: false, periodMonths: input.periodMonths ?? null, periodDays: input.periodDays ?? null,
        endsAt: periodEnd(start, periodOf(input)),
      },
    });
  }
  let carried = 0;
  if (input.carryOver) {
    const active = await db.clientPackage.findMany({ where: { tenantId, clientId, status: 'active' }, select: { totalSessions: true, usedSessions: true } });
    carried = active.reduce((n, p) => n + Math.max(0, p.totalSessions - p.usedSessions), 0);
  }
  await db.clientPackage.updateMany({
    where: { tenantId, clientId, status: 'active' },
    data: { status: 'archived' },
  });
  const note = [input.note ?? null, carried ? `+${carried} ${sessionsWord(carried)} с прошлого пакета` : null].filter(Boolean).join(' · ');
  return db.clientPackage.create({
    data: {
      tenantId, clientId,
      totalSessions: input.totalSessions + carried, priceRub: Math.round(input.priceRub), note: note || null,
      autoDeduct: input.autoDeduct ?? true,
    },
  });
}

function invoiceDto(i: {
  id: string; clientId: string; totalSessions: number; priceRub: number; note: string | null;
  status: string; createdAt: Date; claimedAt: Date | null; paidAt: Date | null;
} & PeriodFields) {
  return {
    id: i.id, clientId: i.clientId, totalSessions: i.totalSessions, priceRub: i.priceRub, note: i.note,
    periodMonths: i.periodMonths ?? null, periodDays: i.periodDays ?? null,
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
    if (flipped.count === 0) return { invoice: inv, fresh: false, pkg: null };
    const pkg = await sellPackage(tx, tenantId, inv.clientId, {
      totalSessions: inv.totalSessions, priceRub: inv.priceRub, note: inv.note ?? 'оплачен по счёту', carryOver: inv.carryOver,
      periodMonths: inv.periodMonths, periodDays: inv.periodDays,
    });
    const updated = await tx.packageInvoice.update({ where: { id: inv.id }, data: { packageId: pkg.id } });
    return { invoice: updated, fresh: true, pkg };
  });
  if ('error' in result) return result;

  if (result.fresh) {
    const client = await prisma.client.findUnique({ where: { id: result.invoice.clientId }, include: { user: true } });
    const tgId = client?.user?.telegramUserId;
    if (tgId) {
      await tgCall('sendMessage', {
        chat_id: tgId,
        text: `✅ Оплата подтверждена! ${result.pkg?.endsAt ? `Абонемент активен до ${dayMonth(result.pkg.endsAt)}` : `Пакет активен: ${packageLabel(result.invoice)}`}.`
          + (result.pkg && result.pkg.totalSessions > result.invoice.totalSessions
            ? `\nВместе с остатком прошлого — ${result.pkg.totalSessions} ${sessionsWord(result.pkg.totalSessions)}.` : '')
          + '\nДо встречи на тренировке 💪',
        reply_markup: openAppKeyboard(`▶ Открыть ${APP_NAME}`, '/me'),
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
  totalSessions: z.number().int().min(0).max(200),
  priceRub: z.number().min(1).max(1_000_000),
  note: z.string().max(200).optional(),
  // абонемент на срок — месяцами или днями; тогда занятий нет
  periodMonths: z.number().int().min(1).max(24).optional(),
  periodDays: z.number().int().min(1).max(730).optional(),
}).refine((x) => x.totalSessions > 0 || x.periodMonths || x.periodDays, { message: 'занятия или срок' });

const SettingsSchema = z.object({
  morningPlan: z.boolean().optional(),
  paymentDetails: z.string().max(500).nullable().optional(),
  renewalOffers: z.boolean().optional(),
  weeklyRecaps: z.boolean().optional(),
  comebackNudges: z.boolean().optional(),
});

type CoachInfo = Awaited<ReturnType<typeof coachOf>>;

/**
 * Выставить счёт: запись + сообщение клиенту с реквизитами и «Я оплатил(а)».
 * Общий путь для кнопки тренера и для «Продлить» из предложения бота.
 */
async function sendInvoice(input: {
  tenantId: string;
  clientId: string;
  clientTelegramId: string;
  coach: CoachInfo;
  totalSessions: number;
  priceRub: number;
  note?: string | null;
  carryOver?: boolean;
} & PeriodFields): Promise<{ invoice: Prisma.PackageInvoiceGetPayload<object> } | { error: 'NO_PAYMENT_DETAILS' | 'SEND_FAILED' }> {
  const details = input.coach.profile?.paymentDetails?.trim();
  if (!details) return { error: 'NO_PAYMENT_DETAILS' };
  const inv = await prisma.packageInvoice.create({
    data: {
      tenantId: input.tenantId, clientId: input.clientId,
      totalSessions: input.totalSessions, priceRub: Math.round(input.priceRub), note: input.note?.trim() || null,
      carryOver: input.carryOver ?? false, periodMonths: input.periodMonths ?? null, periodDays: input.periodDays ?? null,
    },
  });
  const text = [
    `💳 Счёт от тренера ${input.coach.name}`,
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
    chat_id: input.clientTelegramId,
    text,
    reply_markup: { inline_keyboard: [[{ text: '✅ Я оплатил(а)', callback_data: `ip:${inv.id}` }]] },
  }).catch(() => null)) as { ok?: boolean; skipped?: boolean } | null;
  if (!res?.ok) {
    // счёт, который не дошёл, хуже его отсутствия: тренер думал бы, что клиент в курсе
    await prisma.packageInvoice.delete({ where: { id: inv.id } });
    return { error: 'SEND_FAILED' };
  }
  return { invoice: inv };
}

/* ------------------------------ продление пакета ------------------------------ */

/**
 * Когда в пакете осталось 1–2 занятия, бот один раз предлагает клиенту продлить
 * такой же пакет. Кнопка «Продлить» сразу выставляет счёт с реквизитами тренера.
 * Продление, о котором не вспомнили вовремя, — это пропуск недели, а то и ушедший
 * клиент; тренеру напоминать самому неловко, боту — нормально.
 *
 * Если у тренера нет реквизитов или у пакета нет цены — счёт выставить нечем:
 * тогда пишем не клиенту, а тренеру («предложите продление»). Выключается во «Я».
 * Время (день по Москве) проверяет вызывающий — cron в reminders.ts.
 */
export async function runRenewalOffers(now = new Date()) {
  const since = new Date(now.getTime() - 30 * 86_400_000);
  // «осталось ≤ 2» — сравнение двух колонок, поэтому в SQL: отбор в коде после
  // take отдавал бы каждый час одни и те же 500 пакетов с большим остатком
  const ids = await prisma.$queryRaw<{ id: string }[]>`
    SELECT id FROM "ClientPackage"
    WHERE "renewalOfferedAt" IS NULL
      AND status IN ('active', 'exhausted')
      AND "usedSessions" >= 1
      AND "totalSessions" - "usedSessions" <= 2
      AND "updatedAt" >= ${since}
    ORDER BY "updatedAt" ASC
    LIMIT 500`;
  const sessionPkgs = ids.length
    ? await prisma.clientPackage.findMany({ where: { id: { in: ids.map((r) => r.id) }, endsAt: null }, orderBy: { updatedAt: 'asc' } })
    : [];
  // абонементы на срок: до конца ≤3 дней (или закончился в последние 2 дня)
  const periodPkgs = await prisma.clientPackage.findMany({
    where: {
      renewalOfferedAt: null, status: { in: ['active', 'exhausted'] },
      endsAt: { gte: new Date(now.getTime() - 2 * 86_400_000), lte: new Date(now.getTime() + 3 * 86_400_000) },
    },
    orderBy: { endsAt: 'asc' },
    take: 500,
  });
  const candidates = [...sessionPkgs, ...periodPkgs];
  let offered = 0;
  let coachNotified = 0;
  for (const pkg of candidates) {
    const period = !!pkg.endsAt;
    const left = period ? 0 : pkg.totalSessions - pkg.usedSessions;
    if (!period && left > 2) continue;
    // продали новый пакет или счёт уже выставлен — предлагать нечего
    const newer = await hasNewerPackageOrOpenInvoice(pkg);
    const client = await prisma.client.findFirst({
      where: { id: pkg.clientId, tenantId: pkg.tenantId, status: 'active' },
      include: { user: true },
    });
    const coach = client ? await coachOf(pkg.tenantId, { coachProfileId: client.coachId }) : null;
    // помечаем сразу и условно: второй параллельный проход этот пакет уже не возьмёт
    const claimed = await prisma.clientPackage.updateMany({
      where: { id: pkg.id, renewalOfferedAt: null },
      data: { renewalOfferedAt: now },
    });
    if (claimed.count === 0 || newer || !client || !coach || coach.profile?.renewalOffers === false) continue;

    const leftText = pkg.endsAt
      ? pkg.endsAt <= now ? 'Абонемент закончился' : `Абонемент заканчивается ${dayMonth(pkg.endsAt)}`
      : left <= 0 ? 'Пакет занятий закончился' : `Осталось ${left} ${sessionsWord(left)} из ${pkg.totalSessions}`;
    const canInvoice = Boolean(coach.profile?.paymentDetails?.trim()) && pkg.priceRub > 0;
    const clientTg = client.user?.telegramUserId;
    if (canInvoice && clientTg) {
      const res = (await tgCall('sendMessage', {
        chat_id: clientTg,
        text: [
          `🔔 ${leftText}.`,
          '',
          `Продлим? Такой же ${period ? 'абонемент' : 'пакет'}: ${packageLabel(pkg)}.`,
          period
            ? `Нажмите «Продлить» — придёт счёт с реквизитами тренера. Новый срок начнётся с конца текущего.`
            : left > 0
            ? `Нажмите «Продлить» — придёт счёт с реквизитами тренера. Оставшиеся ${left} ${sessionsWord(left)} перейдут в новый пакет.`
            : 'Нажмите «Продлить» — придёт счёт с реквизитами тренера.',
        ].join('\n'),
        reply_markup: {
          inline_keyboard: [[
            { text: '✅ Продлить', callback_data: `rn:${pkg.id}` },
            { text: 'Позже', callback_data: `rl:${pkg.id}` },
          ]],
        },
      }).catch(() => null)) as { ok?: boolean } | null;
      if (res?.ok) { offered += 1; continue; }
    }
    // счёт выставить нечем или клиенту не дойти — пусть решит тренер
    if (coach.telegramUserId) {
      await tgCall('sendMessage', {
        chat_id: coach.telegramUserId,
        text: `🔔 ${client.fullName}: ${leftText.toLowerCase()}. Самое время предложить продление.`
          + (canInvoice ? '' : !pkg.priceRub ? '' : '\n\nЧтобы бот сам присылал клиенту счёт, укажите реквизиты во вкладке «Я».'),
        reply_markup: openAppKeyboard('💳 Открыть карточку клиента', `/clients/${client.id}`),
      }).catch(() => undefined);
      coachNotified += 1;
    }
  }
  return { offered, coachNotified };
}

/** Есть пакет новее этого или открытый счёт клиента — продлевать уже нечего. */
async function hasNewerPackageOrOpenInvoice(pkg: { tenantId: string; clientId: string; purchasedAt: Date }): Promise<boolean> {
  const [newer, open] = await Promise.all([
    prisma.clientPackage.findFirst({
      where: { tenantId: pkg.tenantId, clientId: pkg.clientId, purchasedAt: { gt: pkg.purchasedAt } },
      select: { id: true },
    }),
    prisma.packageInvoice.findFirst({
      where: { tenantId: pkg.tenantId, clientId: pkg.clientId, status: { in: ['sent', 'claimed'] } },
      select: { id: true },
    }),
  ]);
  return Boolean(newer || open);
}

/** Клиент нажал «Продлить» — выставляем счёт на такой же пакет. */
async function onRenewAccept(q: BotCallbackQuery, packageId: string) {
  const pkg = await prisma.clientPackage.findUnique({ where: { id: packageId } });
  const client = pkg ? await prisma.client.findFirst({ where: { id: pkg.clientId, tenantId: pkg.tenantId }, include: { user: true } }) : null;
  if (!pkg || !client) {
    await closeButtons(q, 'Предложение уже неактуально.');
    return 'Неактуально';
  }
  if (client.user?.telegramUserId !== String(q.from.id)) return 'Эта кнопка не для вас';
  // тренер тем временем продал новый пакет или выставил счёт — второй не нужен
  if (pkg.status === 'archived' || await hasNewerPackageOrOpenInvoice(pkg)) {
    await closeButtons(q, '💳 Пакет уже продлён или счёт отправлен — проверьте сообщения выше.');
    return 'Уже продлено';
  }
  // нажать можно ровно один раз: двойной тап и повтор вебхука приходят параллельно,
  // и проверка «счёта ещё нет» пропустила бы оба
  const claimed = await prisma.clientPackage.updateMany({
    where: { id: pkg.id, renewalAcceptedAt: null },
    data: { renewalAcceptedAt: new Date() },
  });
  if (claimed.count === 0) {
    await closeButtons(q, '💳 Счёт уже отправлен — он чуть ниже.');
    return 'Счёт уже отправлен';
  }
  const coach = await coachOf(pkg.tenantId, { coachProfileId: client.coachId });
  const sent = await sendInvoice({
    tenantId: pkg.tenantId, clientId: client.id, clientTelegramId: client.user.telegramUserId!, coach,
    totalSessions: pkg.totalSessions, priceRub: pkg.priceRub, note: pkg.endsAt ? 'продление абонемента' : 'продление пакета', carryOver: true,
    periodMonths: pkg.periodMonths, periodDays: pkg.periodDays,
  });
  if ('error' in sent) {
    await closeButtons(q, 'Не получилось выставить счёт — тренер свяжется с вами.');
    if (coach.telegramUserId) {
      await tgCall('sendMessage', {
        chat_id: coach.telegramUserId,
        text: `🔔 ${client.fullName} хочет продлить пакет (${packageLabel(pkg)}), но счёт не отправился. Выставьте его вручную.`,
        reply_markup: openAppKeyboard('💳 Открыть карточку клиента', `/clients/${client.id}`),
      }).catch(() => undefined);
    }
    return 'Передали тренеру';
  }
  await closeButtons(q, '✅ Отлично! Счёт ниже.');
  if (coach.telegramUserId) {
    await tgCall('sendMessage', {
      chat_id: coach.telegramUserId,
      text: `💳 ${client.fullName} продлевает пакет: ${packageLabel(pkg)}. Счёт отправлен — после оплаты придёт кнопка «Подтвердить».`,
    }).catch(() => undefined);
  }
  return 'Счёт отправлен';
}

/** Клиент нажал «Позже» — просто убираем кнопки, тренеру не пишем: это не отказ. */
async function onRenewLater(q: BotCallbackQuery, packageId: string) {
  const pkg = await prisma.clientPackage.findUnique({ where: { id: packageId }, select: { clientId: true, tenantId: true } });
  const client = pkg ? await prisma.client.findFirst({ where: { id: pkg.clientId, tenantId: pkg.tenantId }, include: { user: true } }) : null;
  if (client && client.user?.telegramUserId !== String(q.from.id)) return 'Эта кнопка не для вас';
  await closeButtons(q, 'Хорошо! Когда будете готовы — напишите тренеру.');
  return 'Хорошо';
}

export function registerInvoices(app: FastifyInstance) {
  onBotCallback('ip', onClientPaid);
  onBotCallback('ic', onCoachConfirm);
  onBotCallback('rn', onRenewAccept);
  onBotCallback('rl', onRenewLater);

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
    return ok({
      morningPlan: coach?.morningPlan ?? true, paymentDetails: coach?.paymentDetails ?? null,
      renewalOffers: coach?.renewalOffers ?? true, weeklyRecaps: coach?.weeklyRecaps ?? true,
      comebackNudges: coach?.comebackNudges ?? true,
    });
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
        ...(body.renewalOffers !== undefined ? { renewalOffers: body.renewalOffers } : {}),
        ...(body.weeklyRecaps !== undefined ? { weeklyRecaps: body.weeklyRecaps } : {}),
        ...(body.comebackNudges !== undefined ? { comebackNudges: body.comebackNudges } : {}),
      },
    });
    return ok({
      morningPlan: updated.morningPlan, paymentDetails: updated.paymentDetails,
      renewalOffers: updated.renewalOffers, weeklyRecaps: updated.weeklyRecaps,
      comebackNudges: updated.comebackNudges,
    });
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
    const sent = await sendInvoice({
      tenantId: c.tenantId, clientId: id, clientTelegramId: tgId, coach,
      totalSessions: body.totalSessions, priceRub: body.priceRub, note: body.note,
      periodMonths: body.periodMonths, periodDays: body.periodDays,
    });
    if ('error' in sent) {
      return sent.error === 'NO_PAYMENT_DETAILS'
        ? fail('NO_PAYMENT_DETAILS', 'укажите реквизиты для оплаты во вкладке «Я»')
        : fail('SEND_FAILED', 'не удалось отправить счёт в Telegram — возможно, клиент заблокировал бота');
    }
    return ok(invoiceDto(sent.invoice));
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
