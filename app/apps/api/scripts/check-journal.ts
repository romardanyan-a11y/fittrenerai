/**
 * Журнал тренировок таблицей Excel — на живой базе, с подменённым Telegram.
 *
 * Проверяем цепочку целиком: тренировки из базы → книга .xlsx → файл от бота тому, кто
 * попросил (sendDocument формой), скачивание на сайте — и что чужой журнал не отдаётся.
 *
 *   DATABASE_URL=postgresql://... pnpm --filter @fit/db exec prisma migrate deploy
 *   DATABASE_URL=postgresql://... pnpm --filter @fit/api exec tsx scripts/check-journal.ts
 *
 * ⚠️ Скрипт создаёт и удаляет свои записи — не запускайте на боевой базе.
 */
import { prisma } from '@fit/db';
import { issueToken } from '../src/auth.js';

const docs: Array<{ chatId: string; caption: string; name: string; size: number; head: string }> = [];
const realFetch = globalThis.fetch;
globalThis.fetch = (async (url: Parameters<typeof realFetch>[0], init?: RequestInit) => {
  const u = String(url);
  if (u.startsWith('https://api.telegram.org/')) {
    if (u.endsWith('/sendDocument') && init?.body instanceof FormData) {
      const f = init.body;
      const file = f.get('document') as File;
      const bytes = new Uint8Array(await file.arrayBuffer());
      docs.push({ chatId: String(f.get('chat_id')), caption: String(f.get('caption') ?? ''), name: file.name, size: bytes.length, head: String.fromCharCode(bytes[0]!, bytes[1]!) });
    }
    return new Response(JSON.stringify({ ok: true, result: { message_id: 1 } }), { headers: { 'content-type': 'application/json' } });
  }
  return realFetch(url, init);
}) as typeof fetch;

process.env.NODE_ENV = 'development';
const PORT = 8796;
process.env.PORT = String(PORT);
process.env.TELEGRAM_BOT_TOKEN = 'local-fake-token';
delete process.env.MEDIA_CHAT_ID;
delete process.env.ANTHROPIC_API_KEY;

await import('../src/server.js');
await new Promise((r) => setTimeout(r, 1500));
const base = `http://127.0.0.1:${PORT}`;

const stamp = Date.now() % 1_000_000;
const tenant = await prisma.tenant.create({ data: { name: 'Проверка журнала' } });
const coachUser = await prisma.user.create({ data: { displayName: 'Тренер', telegramUserId: String(930_000_000 + stamp) } });
await prisma.tenantMembership.create({ data: { tenantId: tenant.id, userId: coachUser.id, role: 'owner', status: 'active' } });
const coach = await prisma.coachProfile.create({ data: { tenantId: tenant.id, userId: coachUser.id } });
const mk = async (name: string, tg: number) => {
  const user = await prisma.user.create({ data: { displayName: name, telegramUserId: String(tg) } });
  await prisma.tenantMembership.create({ data: { tenantId: tenant.id, userId: user.id, role: 'client', status: 'active' } });
  const client = await prisma.client.create({ data: { tenantId: tenant.id, coachId: coach.id, userId: user.id, fullName: name, timeZone: 'Europe/Moscow' } });
  return { user, client, token: await issueToken({ userId: user.id, tenantId: tenant.id, role: 'client' }) };
};
const anna = await mk('Анна Соколова', 930_000_001 + stamp);
const petr = await mk('Пётр', 930_000_002 + stamp);
const coachToken = await issueToken({ userId: coachUser.id, tenantId: tenant.id, role: 'owner' });

const bench = await prisma.exercise.findFirst({ where: { slug: { contains: 'bench' } } }) ?? await prisma.exercise.findFirst();
if (!bench) throw new Error('в базе нет упражнений — сначала pnpm db:seed');
for (const [i, kg] of [[1, 50], [2, 52.5]] as const) {
  await prisma.workout.create({
    data: {
      tenantId: tenant.id, clientId: anna.client.id, coachId: coach.id, title: `Тренировка ${i}`, status: 'completed',
      startedAt: new Date(Date.now() - (10 - i) * 86_400_000 - 3_600_000), completedAt: new Date(Date.now() - (10 - i) * 86_400_000),
      programWeek: 1, programDay: i,
      exercises: {
        create: [{
          tenantId: tenant.id, exerciseId: bench.id, orderIndex: 0,
          sets: { create: [
            { tenantId: tenant.id, setIndex: 0, setType: 'warmup', actualWeightKg: 30, actualReps: 10, completed: true },
            { tenantId: tenant.id, setIndex: 1, actualWeightKg: kg, actualReps: 8, completed: true },
            { tenantId: tenant.id, setIndex: 2, actualWeightKg: kg, actualReps: 8, completed: false },
          ] },
        }],
      },
    },
  });
}

let failed = 0;
const expect = (label: string, actual: unknown, want: unknown) => {
  const okk = JSON.stringify(actual) === JSON.stringify(want);
  if (!okk) failed += 1;
  console.log(`  ${okk ? '✓' : '✗'} ${label}: ${JSON.stringify(actual)}${okk ? '' : ` (ожидали ${JSON.stringify(want)})`}`);
};
const post = async (token: string, path: string) => {
  const r = await fetch(base + path, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: '{}' });
  return { status: r.status, body: (await r.json()) as { data?: { sent?: boolean; workouts?: number }; error?: { code?: string } } };
};

console.log('клиент просит журнал в Telegram:');
const sent = await post(anna.token, `/clients/${anna.client.id}/journal/send`);
expect('прислан', [sent.body.data?.sent, sent.body.data?.workouts], [true, 2]);
const doc = docs.at(-1);
expect('  ей самой', doc?.chatId, anna.user.telegramUserId);
expect('  файлом Excel (zip)', [doc?.head, doc?.name.endsWith('.xlsx'), (doc?.size ?? 0) > 1000], ['PK', true, true]);
expect('  в имени — её имя', doc?.name.includes('Анна Соколова'), true);
// разминка и неотмеченный подход в счёт не идут
expect('  подпись: 2 тренировки, 2 подхода', doc?.caption.startsWith('📊 Журнал тренировок: 2 тренировки, 2 подхода.'), true);

console.log('тренер:');
await post(coachToken, `/clients/${anna.client.id}/journal/send`);
expect('журнал клиента — тренеру, с именем в подписи', [docs.at(-1)?.chatId, docs.at(-1)?.caption.includes('— Анна Соколова')], [coachUser.telegramUserId, true]);
const file = await fetch(`${base}/clients/${anna.client.id}/journal.xlsx`, { headers: { authorization: `Bearer ${coachToken}` } });
const bytes = new Uint8Array(await file.arrayBuffer());
expect('на сайте скачивается', [file.status, file.headers.get('content-type'), String.fromCharCode(bytes[0]!, bytes[1]!)], [200, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'PK']);
expect('  с русским именем файла', decodeURIComponent(/filename\*=UTF-8''([^;]+)/.exec(file.headers.get('content-disposition') ?? '')?.[1] ?? '').startsWith('Журнал — Анна Соколова'), true);

console.log('чужое и пустое:');
const before = docs.length;
expect('Пётр не получает журнал Анны', (await post(petr.token, `/clients/${anna.client.id}/journal/send`)).status, 403);
expect('  и не скачивает', (await fetch(`${base}/clients/${anna.client.id}/journal.xlsx`, { headers: { authorization: `Bearer ${petr.token}` } })).status, 403);
expect('  файлов не ушло', docs.length, before);
expect('пустой журнал — так и сказать', (await post(petr.token, `/clients/${petr.client.id}/journal/send`)).body.error?.code, 'EMPTY');

await prisma.tenant.delete({ where: { id: tenant.id } });
await prisma.user.deleteMany({ where: { id: { in: [coachUser.id, anna.user.id, petr.user.id] } } });
await prisma.$disconnect();
console.log(failed === 0 ? '\nЖурнал таблицей работает.' : `\nНе сошлось: ${failed}`);
process.exit(failed === 0 ? 0 : 1);
