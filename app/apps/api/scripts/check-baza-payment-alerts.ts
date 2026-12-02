/**
 * Regression check for /plan_notify on a local, empty test database.
 * Telegram and YooKassa are mocked; no messages or payments leave the test.
 * DATABASE_URL=postgresql://... pnpm --filter @fit/api exec tsx scripts/check-baza-payment-alerts.ts
 */
import assert from 'node:assert/strict';
import { prisma } from '@fit/db';

const db = new URL(process.env.DATABASE_URL ?? 'about:blank');
assert(['localhost', '127.0.0.1'].includes(db.hostname), 'Use a local test database');
assert.equal(await prisma.bazaPlan.count(), 0, 'Use an empty test database');
assert.equal(await prisma.bazaSetting.count(), 0, 'Use an empty test database');

const owner = 900000001;
const buyers = ['900000101', '900000102', '900000103', '900000104', '900000105'];
const links = ['https://tribute.tg/low', 'https://tribute.tg/mid', 'https://tribute.tg/high'];
Object.assign(process.env, {
  BAZA_BOT_TOKEN: '123456789:mock',
  BAZA_BOT_USERNAME: 'roma_baza_bot',
  ADMIN_TELEGRAM_IDS: String(owner),
  ALERT_TELEGRAM_CHAT_ID: '',
  YOOKASSA_SHOP_ID: 'test-shop',
  YOOKASSA_SECRET_KEY: 'test-secret',
});

type Message = { chat_id: number | string; text: string; reply_markup?: unknown };
const messages: Message[] = [];
let attempts = 0;
const originalFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  const target = new URL(String(url));
  if (target.host === 'api.yookassa.ru' && target.pathname === '/v3/payments' && init?.method === 'POST') {
    attempts++;
    return Response.json({ description: 'raw-provider-response' }, { status: 401 });
  }
  if (target.host === 'api.telegram.org') {
    if (target.pathname.endsWith('/getMe')) return Response.json({ ok: true, result: { username: 'roma_baza_bot' } });
    if (target.pathname.endsWith('/sendMessage')) {
      messages.push(JSON.parse(String(init?.body)) as Message);
      return Response.json({ ok: true, result: { message_id: messages.length } });
    }
  }
  throw new Error(`Unexpected test request: ${target.host}`);
};

const { onPlanOwner, setPlanClockForCheck } = await import('../src/baza-shop.js');
setPlanClockForCheck(() => new Date('2026-12-02T09:00:00Z'));

async function seed(ids: string[]) {
  await prisma.bazaPlan.createMany({ data: ids.map((tgId) => ({
    tgId, bw: 80, weight: 90, reps: 5, days: 3, exp: 'mid', weak: 'bottom', pain: 'none',
    status: 'wait', step: 'done',
  })) });
}
const alerts = () => messages.filter((m) => Number(m.chat_id) === owner && m.text.includes('ЮKassa не создаёт платежи'));

try {
  assert.equal(await onPlanOwner(owner, `/set_plan_tribute ${links.join(' ')}`), true);
  await seed(buyers.slice(0, 3));
  assert.equal(await onPlanOwner(owner, '/plan_notify'), true);
  assert.equal(attempts, 3);
  assert.equal(alerts().length, 1, 'Multiple identical failures produce one owner alert');
  assert.match(alerts()[0]!.text, /проверь ID магазина и секретный ключ.*Tribute доступна/);
  for (const id of buyers.slice(0, 3)) {
    assert.ok(messages.some((m) => String(m.chat_id) === id && JSON.stringify(m.reply_markup).includes(links[1]!)));
  }

  assert.equal(await onPlanOwner(owner, '/set_plan_tribute -'), true);
  await seed(buyers.slice(3));
  assert.equal(await onPlanOwner(owner, '/plan_notify'), true);
  assert.equal(attempts, 5);
  assert.equal(alerts().length, 2, 'No fallback generates one distinct, immediate alert');
  assert.match(alerts()[1]!.text, /резервной ссылки Tribute нет/);
  assert.doesNotMatch(alerts().map((m) => m.text).join('\n'), /raw-provider-response|90000010\d/);
  assert.ok(messages.some((m) => Number(m.chat_id) === owner && m.text === 'отправил ссылку на оплату: 0 из 2'));
  assert.equal(await prisma.bazaPlan.count({ where: { status: 'wait', payUrl: null } }), 2);
  console.log('Payment alert regression checks passed');
} finally {
  globalThis.fetch = originalFetch;
  await prisma.bazaPlan.deleteMany({ where: { tgId: { in: buyers } } });
  await prisma.bazaSetting.deleteMany({ where: { key: 'plan_tribute' } });
  await prisma.$disconnect();
}
