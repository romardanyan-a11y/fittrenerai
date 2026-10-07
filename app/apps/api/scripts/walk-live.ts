/**
 * Ручная прогулка по приложению «как живой человек»: поднимает сервер (ненастоящий токен бота,
 * без ИИ, локальная база) и веб в рабочем режиме, печатает ссылку входа как из Telegram для
 * нового человека — открыть в браузере и пройти путь глазами. Ctrl+C — остановить; созданные
 * записи удалить по точным id, которые скрипт печатает при выходе.
 *
 *   DATABASE_URL=postgresql://…localhost:5544/… pnpm --filter @fit/api exec tsx scripts/walk-live.ts [имя]
 *
 * ⚠️ Только локальная база.
 */
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { prisma } from '@fit/db';

process.env.NODE_ENV ||= 'development';
const PORT = 8796;
const WEB_PORT = 5182;
process.env.PORT = String(PORT);
process.env.TELEGRAM_BOT_TOKEN = 'local-fake-token';
delete process.env.MEDIA_CHAT_ID;
delete process.env.ANTHROPIC_API_KEY;
// Telegram наружу не ходит: сообщения бота — в консоль
const realFetch = globalThis.fetch;
globalThis.fetch = (async (url: Parameters<typeof realFetch>[0], init?: RequestInit) => {
  if (String(url).startsWith('https://api.telegram.org/')) {
    const body = typeof init?.body === 'string' ? init.body : '';
    console.log(`[бот] ${String(url).split('/').pop()} ${body.slice(0, 160)}`);
    return new Response(JSON.stringify({ ok: true, result: { message_id: 1 } }), { headers: { 'content-type': 'application/json' } });
  }
  return realFetch(url, init);
}) as typeof fetch;

await import('../src/server.js');
const API = `http://127.0.0.1:${PORT}`;
const WEB = `http://127.0.0.1:${WEB_PORT}`;
const webDir = fileURLToPath(new URL('../../web', import.meta.url));
const vite = spawn(process.execPath, [`${webDir}/node_modules/vite/bin/vite.js`, webDir, '--port', String(WEB_PORT), '--strictPort', '--host', '127.0.0.1'], {
  env: { ...process.env, NODE_ENV: 'development', VITE_API_MODE: 'live', VITE_API_URL: API },
  stdio: 'ignore',
});
for (let t = 0; ; t++) {
  if (await fetch(WEB, { signal: AbortSignal.timeout(2000) }).then((r) => r.ok, () => false)) break;
  if (t > 120) { console.error('веб не поднялся'); process.exit(2); }
  await new Promise((r) => setTimeout(r, 500));
}

const tgId = 970_000_000 + (Date.now() % 1_000_000);
const name = process.argv[2] ?? 'Тренер';
const p = new URLSearchParams({ auth_date: String(Math.floor(Date.now() / 1000)), user: JSON.stringify({ id: tgId, first_name: name, last_name: 'Новый', language_code: 'ru' }) });
const check = [...p.entries()].map(([k, v]) => `${k}=${v}`).sort().join('\n');
const secret = crypto.createHmac('sha256', 'WebAppData').update(process.env.TELEGRAM_BOT_TOKEN!).digest();
p.set('hash', crypto.createHmac('sha256', secret).update(check).digest('hex'));
console.log(`\nВХОД: ${WEB}/#tgWebAppData=${encodeURIComponent(p.toString())}&tgWebAppVersion=8.0&tgWebAppPlatform=ios\nTG_ID: ${tgId}\n`);

const stop = async () => {
  const u = await prisma.user.findUnique({ where: { telegramUserId: String(tgId) }, include: { memberships: true } });
  console.log(`\nСОЗДАНО: user ${u?.id ?? '—'} · tenants ${u?.memberships.map((m) => m.tenantId).join(',') ?? '—'}`);
  try { vite.kill(); } catch { /* уже нет */ }
  process.exit(0);
};
process.on('SIGINT', () => void stop());
process.on('SIGTERM', () => void stop());
