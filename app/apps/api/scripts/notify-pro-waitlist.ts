/**
 * Оплата открылась — написать всем из листа ожидания Pro (billing.ts → /billing/waitlist).
 * Каждому один раз: отметка pro_waitlist_notified в событиях. Без --send только показывает, кому
 * и что уйдёт.
 *
 *   pnpm --filter @fit/api exec tsx scripts/notify-pro-waitlist.ts          # посмотреть
 *   pnpm --filter @fit/api exec tsx scripts/notify-pro-waitlist.ts --send   # отправить
 *
 * Запускать после того, как на сервере заданы ключи ЮKassa и «Оформить» работает.
 */
import { prisma } from '@fit/db';
import { planByCode } from '@fit/shared/data';
import { billingLive } from '../src/billing.js';
import { tgCall, openAppKeyboard } from '../src/telegram-bot.js';

const send = process.argv.includes('--send');
if (send && !billingLive) {
  console.error('Онлайн-оплата не подключена (нет ключей ЮKassa) — людям некуда платить. Отмена.');
  process.exit(1);
}

const [wanted, notified] = await Promise.all([
  prisma.productEvent.findMany({ where: { name: 'pro_waitlist' }, orderBy: { at: 'asc' }, select: { userId: true, props: true } }),
  prisma.productEvent.findMany({ where: { name: 'pro_waitlist_notified' }, select: { userId: true } }),
]);
const done = new Set(notified.map((n) => n.userId));
const queue = wanted.filter((w) => w.userId && !done.has(w.userId));
const users = await prisma.user.findMany({
  where: { id: { in: queue.map((q) => q.userId!) } },
  select: { id: true, displayName: true, telegramUserId: true, memberships: { select: { tenant: { select: { type: true } } } } },
});
const byId = new Map(users.map((u) => [u.id, u]));

let sent = 0;
for (const w of queue) {
  const u = byId.get(w.userId!);
  if (!u?.telegramUserId) continue;
  const self = u.memberships.some((m) => m.tenant.type === 'self');
  const plan = planByCode((w.props as { plan?: string } | null)?.plan)?.name ?? 'Pro';
  const text = self
    ? `${u.displayName ?? 'Привет'}, ${plan} открыт — ты просил написать первым.\nОформить можно в «Я» → «Setly Pro».`
    : `${u.displayName ?? 'Здравствуйте'}, тариф ${plan} можно оформить — вы просили написать первыми.\n«Я» → «Тариф и оплата».`;
  console.log(`${send ? '→' : '(посмотреть)'} ${u.displayName ?? u.id}: ${text.split('\n')[0]}`);
  if (!send) continue;
  const r = await tgCall('sendMessage', {
    chat_id: u.telegramUserId,
    text,
    reply_markup: openAppKeyboard(self ? 'Setly Pro' : 'Тарифы', self ? '/me/profile?billing=1' : '/profile?billing=1'),
  }).catch(() => ({ ok: false }));
  if ((r as { ok?: boolean }).ok) {
    sent += 1;
    await prisma.productEvent.create({ data: { name: 'pro_waitlist_notified', userId: u.id } });
  }
}
console.log(send ? `Отправлено: ${sent} из ${queue.length}` : `В очереди: ${queue.length}. Отправить: --send`);
await prisma.$disconnect();
