/**
 * Админ-инструмент: выдать Telegram-пользователю тариф вручную.
 *   DATABASE_URL=<url> pnpm --filter @fit/db exec tsx scripts/grant-plan.ts <telegramUserId> [planCode] [до]
 * Пример:
 *   DATABASE_URL=... pnpm --filter @fit/db exec tsx scripts/grant-plan.ts 826652615 studio 2036-01-01
 * Если пользователя/тенанта ещё нет — создаёт (та же логика, что /auth/telegram).
 */
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

async function main() {
  const [tgId, planCode = 'studio', until = '2036-01-01'] = process.argv.slice(2);
  if (!tgId) {
    console.error('usage: tsx scripts/grant-plan.ts <telegramUserId> [planCode=studio] [until=2036-01-01]');
    process.exit(1);
  }
  // тарифы — в коде (packages/shared/src/data/plans.ts, решение владельца 07.10.2026)
  const CODES = ['start', 'pro10', 'pro25', 'pro50', 'studio', 'pro', 'self_pro'];
  if (!CODES.includes(planCode)) {
    console.error(`план «${planCode}» не найден (есть: ${CODES.join(', ')})`);
    process.exit(1);
  }

  let user = await prisma.user.findUnique({ where: { telegramUserId: tgId } });
  if (!user) {
    user = await prisma.user.create({ data: { telegramUserId: tgId, displayName: `Тренер ${tgId}` } });
    console.log('создан user', user.id);
  }
  let membership = await prisma.tenantMembership.findFirst({ where: { userId: user.id, role: { in: ['owner', 'coach'] } } });
  if (!membership) {
    const tenant = await prisma.tenant.create({ data: { name: `${user.displayName ?? tgId} · Тренинг`, type: 'solo_coach' } });
    membership = await prisma.tenantMembership.create({
      data: { tenantId: tenant.id, userId: user.id, role: 'owner', status: 'active' },
    });
    await prisma.coachProfile.create({ data: { tenantId: tenant.id, userId: user.id } });
    console.log('создан tenant', tenant.id);
  }

  const end = new Date(until);
  await prisma.subscription.deleteMany({ where: { tenantId: membership.tenantId } });
  const sub = await prisma.subscription.create({
    data: {
      tenantId: membership.tenantId, planCode, status: 'active',
      provider: 'manual', currentPeriodStart: new Date(), currentPeriodEnd: end,
    },
  });
  console.log(`✅ ${tgId} → тариф ${planCode} до ${end.toISOString().slice(0, 10)}, sub ${sub.id}`);
}

main().finally(() => prisma.$disconnect());
