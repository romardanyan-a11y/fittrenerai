/**
 * Проверка: переезд на новый адрес бота — два бота работают одновременно.
 *
 * Telegram здесь поддельный (TELEGRAM_API_BASE → локальный сервер): он записывает, каким
 * токеном и что отправлено, — так видно, от какого бота уходит каждое сообщение.
 *   - вход в мини-апп: подпись прежнего бота и нового — оба пускают, чужая — нет;
 *   - ссылки-приглашения и «поделиться» — на нового бота;
 *   - уведомление тому, кто ещё не начал чат с новым ботом, — от прежнего; после /start
 *     у нового — от нового;
 *   - прежний бот на /start отвечает «мы переехали» с кнопкой к новому;
 *   - вебхук нового бота — на своём адресе и со своим секретом.
 *
 *   DATABASE_URL=postgresql://... pnpm --filter @fit/api exec tsx scripts/check-two-bots.ts
 *
 * ⚠️ Создаёт и удаляет свои записи по точным id — не запускайте на боевой базе.
 */
import crypto from 'node:crypto';
import http from 'node:http';
import { prisma } from '@fit/db';

const PORT = 8807;
const TG_PORT = 8808;
const OLD = 'old-fake-token';
const NEW = 'new-fake-token';
process.env.NODE_ENV ||= 'development';
process.env.PORT = String(PORT);
process.env.TELEGRAM_BOT_TOKEN = OLD;
process.env.TELEGRAM_NEW_BOT_TOKEN = NEW;
process.env.TELEGRAM_API_BASE = `http://127.0.0.1:${TG_PORT}`;
process.env.TELEGRAM_WEBHOOK_URL = `http://127.0.0.1:${PORT}/telegram/webhook`;
delete process.env.TELEGRAM_BOT_USERNAME;
delete process.env.MEDIA_CHAT_ID;
delete process.env.ANTHROPIC_API_KEY;

/* ---------- поддельный Telegram: запоминает вызовы ---------- */
interface Call { token: string; method: string; body: Record<string, any> }
const calls: Call[] = [];
const fakeTg = http.createServer((req, res) => {
  let raw = '';
  req.on('data', (c) => { raw += c; });
  req.on('end', () => {
    const m = /^\/bot([^/]+)\/(\w+)/.exec(req.url ?? '');
    const body = raw ? JSON.parse(raw) : {};
    if (m) calls.push({ token: m[1]!, method: m[2]!, body });
    const result = m?.[2] === 'getMe'
      ? { id: 1, is_bot: true, username: m[1] === NEW ? 'SetlyTestBot' : 'OldTestBot' }
      : m?.[2] === 'sendMessage' ? { message_id: 1 } : true;
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ ok: true, result }));
  });
});
await new Promise<void>((r) => fakeTg.listen(TG_PORT, '127.0.0.1', () => r()));

await import('../src/server.js');
await new Promise((r) => setTimeout(r, 1800));
const base = `http://127.0.0.1:${PORT}`;
const { issueToken } = await import('../src/auth.js');

let failed = 0;
const expect = (label: string, actual: unknown, want: unknown) => {
  const okk = JSON.stringify(actual) === JSON.stringify(want);
  if (!okk) failed += 1;
  console.log(`  ${okk ? '✓' : '✗'} ${label}: ${JSON.stringify(actual)}${okk ? '' : ` (ожидали ${JSON.stringify(want)})`}`);
};
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;
async function call(method: string, path: string, opts: { token?: string; body?: unknown; headers?: Record<string, string> } = {}): Promise<Json> {
  const res = await fetch(base + path, {
    method,
    headers: {
      ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {}),
      ...(opts.body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...(opts.headers ?? {}),
    },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  return res.json().catch(() => ({ error: { code: `HTTP_${res.status}` } }));
}
/** initData так, как его подписывает Telegram ботом с этим токеном. */
function signed(botToken: string, user: Record<string, unknown>): string {
  const p = new URLSearchParams({ auth_date: String(Math.floor(Date.now() / 1000)), user: JSON.stringify(user) });
  const check = [...p.entries()].map(([k, v]) => `${k}=${v}`).sort().join('\n');
  const secret = crypto.createHmac('sha256', 'WebAppData').update(botToken).digest();
  p.set('hash', crypto.createHmac('sha256', secret).update(check).digest('hex'));
  return p.toString();
}
const secretOf = (label: string) => crypto.createHmac('sha256', process.env.INVITE_SECRET ?? 'dev-invite-secret').update(label).digest('hex').slice(0, 48);
const sentTo = (chatId: string) => calls.filter((c) => c.method === 'sendMessage' && String(c.body.chat_id) === chatId);

const tgA = String(7_700_000_000 + Math.floor(Math.random() * 1_000_000));
const tgB = String(Number(tgA) + 1);
const tenant = await prisma.tenant.create({ data: { name: 'Проверка двух ботов' } });
const coachUser = await prisma.user.create({ data: { displayName: 'Тренер двух ботов', telegramUserId: tgA } });
await prisma.tenantMembership.create({ data: { tenantId: tenant.id, userId: coachUser.id, role: 'owner', status: 'active' } });
await prisma.coachProfile.create({ data: { tenantId: tenant.id, userId: coachUser.id } });
const clientUser = await prisma.user.create({ data: { displayName: 'Клиентка двух ботов', telegramUserId: tgB } });
await prisma.tenantMembership.create({ data: { tenantId: tenant.id, userId: clientUser.id, role: 'client', status: 'active' } });
const coachTok = await issueToken({ userId: coachUser.id, tenantId: tenant.id, role: 'owner' });
const clientTok = await issueToken({ userId: clientUser.id, tenantId: tenant.id, role: 'client' });

try {
  console.log('запуск:');
  const hooks = calls.filter((c) => c.method === 'setWebhook').map((c) => [c.token, c.body.url]);
  expect('вебхуки обоих ботов, у нового — свой адрес', hooks, [[OLD, `${base}/telegram/webhook`], [NEW, `${base}/telegram/webhook/new`]]);
  const pub = await call('GET', '/telegram/bot');
  expect('основной бот — новый, адрес из getMe', [pub.data?.username, pub.data?.move], ['SetlyTestBot', { to: 'SetlyTestBot', from: 'OldTestBot' }]);

  console.log('вход в мини-апп:');
  const viaOld = await call('POST', '/auth/telegram', { body: { initData: signed(OLD, { id: Number(tgB), first_name: 'Клиентка' }) } });
  expect('из чата прежнего бота — пускает', [viaOld.error ?? null, viaOld.data?.role], [null, 'client']);
  expect('  плашка «подключите нового бота» нужна', (await call('GET', '/me/bot', { token: clientTok })).data?.connected, false);
  const viaNew = await call('POST', '/auth/telegram', { body: { initData: signed(NEW, { id: Number(tgA), first_name: 'Тренер', allows_write_to_pm: true }) } });
  expect('из чата нового бота — пускает', [viaNew.error ?? null, viaNew.data?.role], [null, 'owner']);
  expect('  и он уже подключён (разрешил писать)', (await call('GET', '/me/bot', { token: coachTok })).data?.connected, true);
  const forged = await call('POST', '/auth/telegram', { body: { initData: signed('чужой-токен', { id: 1, first_name: 'X' }) } });
  expect('чужая подпись — нет', forged.error?.code, 'AUTH_INVALID');

  console.log('ссылки:');
  const inv = await call('GET', '/telegram/invite', { token: coachTok });
  expect('приглашение — на нового бота', [inv.data?.deeplink?.startsWith('https://t.me/SetlyTestBot?start='), inv.data?.miniAppLink?.startsWith('https://t.me/SetlyTestBot?startapp=')], [true, true]);

  console.log('уведомления:');
  calls.length = 0;
  await call('POST', '/telegram/send-notification', { token: coachTok, body: { telegramUserId: tgB, text: 'Тренировка готова' } });
  expect('клиентке без чата с новым — от прежнего', sentTo(tgB).map((c) => c.token), [OLD]);
  // клиентка нажала «Перейти» → «Запустить» у нового бота
  const hookNew = await call('POST', '/telegram/webhook/new', {
    headers: { 'x-telegram-bot-api-secret-token': secretOf('tg-webhook-new') },
    body: { message: { message_id: 1, chat: { id: Number(tgB) }, from: { id: Number(tgB), first_name: 'Клиентка' }, text: '/start moved' } },
  });
  expect('  /start у нового бота — принят, ответ от нового', [hookNew.error ?? null, sentTo(tgB).at(-1)?.token], [null, NEW]);
  calls.length = 0;
  await call('POST', '/telegram/send-notification', { token: coachTok, body: { telegramUserId: tgB, text: 'Тренировка готова' } });
  expect('  после этого — от нового', sentTo(tgB).map((c) => c.token), [NEW]);
  expect('  и плашки больше нет', (await call('GET', '/me/bot', { token: clientTok })).data?.connected, true);

  console.log('прежний бот:');
  calls.length = 0;
  await call('POST', '/telegram/webhook', {
    headers: { 'x-telegram-bot-api-secret-token': secretOf('tg-webhook') },
    body: { message: { message_id: 2, chat: { id: Number(tgA) }, from: { id: Number(tgA), first_name: 'Тренер' }, text: '/start' } },
  });
  const reply = sentTo(tgA).at(-1);
  const buttons = (reply?.body.reply_markup?.inline_keyboard ?? []).flat().map((b: Json) => b.url ?? b.web_app?.url);
  expect('отвечает он сам, «мы переехали» и кнопка к новому', [reply?.token, /Теперь мы — @SetlyTestBot/.test(reply?.body.text ?? ''), buttons.includes('https://t.me/SetlyTestBot?start=moved')], [OLD, true, true]);
  expect('чужой секрет вебхука нового бота — отказ', (await call('POST', '/telegram/webhook/new', { headers: { 'x-telegram-bot-api-secret-token': 'wrong-secret' }, body: { message: { text: '/start' } } })).error?.code, 'FORBIDDEN');
} finally {
  await prisma.tenant.delete({ where: { id: tenant.id } }).catch(() => undefined);
  await prisma.session.deleteMany({ where: { userId: { in: [coachUser.id, clientUser.id] } } }).catch(() => undefined);
  await prisma.user.deleteMany({ where: { id: { in: [coachUser.id, clientUser.id] } } }).catch(() => undefined);
  fakeTg.close();
}

console.log(failed ? `\nПРОБЛЕМ: ${failed}` : '\nДва бота работают как задумано.');
process.exit(failed ? 1 : 0);
