/**
 * Статистика владельца на живой базе (analytics.ts):
 *  - метка ссылки src_ig запоминается один раз;
 *  - воронка тренеров считает шаги по фактам: роль, клиент, клиент вошёл, тренировка, оплата;
 *  - клиенты, позванные тренером, в воронку не попадают;
 *  - застрявшему тренеру бот пишет «добавьте первого клиента» один раз, днём;
 *  - сводка владельцу собирается без ошибок.
 *
 *   DATABASE_URL=postgresql://... pnpm --filter @fit/api exec tsx scripts/check-analytics.ts
 *
 * ⚠️ Скрипт создаёт и удаляет свои записи — не запускайте на боевой базе.
 */
import { prisma } from '@fit/db';

const sent: Array<{ chat_id: unknown; text: string }> = [];
const realFetch = globalThis.fetch;
globalThis.fetch = (async (url: Parameters<typeof realFetch>[0], init?: RequestInit) => {
  if (String(url).includes('api.telegram.org')) {
    const b = JSON.parse(String(init?.body ?? '{}')) as { chat_id: unknown; text: string };
    sent.push({ chat_id: b.chat_id, text: b.text ?? '' });
    return new Response(JSON.stringify({ ok: true, result: { message_id: 1 } }), { headers: { 'content-type': 'application/json' } });
  }
  return realFetch(url, init);
}) as typeof fetch;
process.env.TELEGRAM_BOT_TOKEN ||= 'test-token';

const { sourceFrom, setSourceOnce, cohort, funnel, bySource, runCoachOnboardingNudges, digestText, track, frictionSummary } = await import('../src/analytics.js');
const { countWithLimit } = await import('../src/entitlements.js');

let failed = 0;
const expect = (label: string, actual: unknown, want: unknown) => {
  const ok = JSON.stringify(actual) === JSON.stringify(want);
  if (!ok) failed += 1;
  console.log(`  ${ok ? '✓' : '✗'} ${label}: ${JSON.stringify(actual)}${ok ? '' : ` (ожидали ${JSON.stringify(want)})`}`);
};

const tag = `an-${Date.now()}`;
// всё — сегодня: пришли в 06:00 по Москве, бот смотрит в 12:00
const noon = new Date(); noon.setUTCHours(9, 0, 0, 0);
const t0 = new Date(noon.getTime() - 6 * 3_600_000);
const users: string[] = [];
const tenants: string[] = [];
const mkUser = async (k: string, name: string, src: string | null) => {
  const u = await prisma.user.create({ data: { displayName: name, telegramUserId: `${tag}-${k}`, source: src, createdAt: t0 } });
  users.push(u.id);
  return u;
};
const mkCoach = async (userId: string) => {
  const t = await prisma.tenant.create({ data: { name: `${tag}-t`, type: 'solo_coach' } });
  tenants.push(t.id);
  await prisma.tenantMembership.create({ data: { tenantId: t.id, userId, role: 'owner', status: 'active' } });
  const coach = await prisma.coachProfile.create({ data: { tenantId: t.id, userId } });
  return { tenantId: t.id, coachId: coach.id };
};
try {
  console.log('метки:');
  expect('src_ig → ig', sourceFrom('src_ig'), 'ig');
  expect('ref_… → ref', sourceFrom('ref_abc'), 'ref');
  expect('мусор → null', sourceFrom('src_<script>'), null);

  // A — тренер без клиентов (Instagram), B — тренер с клиентом, который вошёл и тренировался (YouTube),
  // C — гость (Instagram), D — клиент тренера B (в воронку не входит)
  const a = await mkUser('a', 'Анна Тренер', null);
  await setSourceOnce(a.id, 'ig');
  await setSourceOnce(a.id, 'yt');
  expect('метка ставится один раз', (await prisma.user.findUnique({ where: { id: a.id } }))?.source, 'ig');
  await mkCoach(a.id);
  const b = await mkUser('b', 'Борис Тренер', 'yt');
  const bt = await mkCoach(b.id);
  const c = await mkUser('c', 'Вера Гость', 'ig');
  const d = await mkUser('d', 'Дина Клиентка', null);
  await prisma.tenantMembership.create({ data: { tenantId: bt.tenantId, userId: d.id, role: 'client', status: 'active' } });
  const cl = await prisma.client.create({ data: { tenantId: bt.tenantId, coachId: bt.coachId, userId: d.id, fullName: 'Дина Клиентка' } });
  await prisma.workout.create({ data: { tenantId: bt.tenantId, clientId: cl.id, coachId: bt.coachId, status: 'completed', completedAt: new Date(), title: 'Тест' } });
  // Борис возвращался на другой день и открывал тарифы
  await prisma.productEvent.createMany({ data: [
    { name: 'app_open', userId: b.id, at: t0 },
    { name: 'app_open', userId: b.id, at: new Date(t0.getTime() + 25 * 3_600_000) },
    { name: 'panel', userId: b.id, props: { name: 'billing' } },
  ] });

  console.log('воронка:');
  const people = (await cohort(new Date(t0.getTime() - 60_000), new Date(t0.getTime() + 86_400_000))).filter((p) => users.includes(p.userId));
  expect('в воронке трое, клиентки тренера нет', people.map((p) => p.name).sort(), ['Анна Тренер', 'Борис Тренер', 'Вера Гость']);
  const f = Object.fromEntries(funnel(people, 'coach').map((s) => [s.key, s.count]));
  expect('пришли 3 · тренеры 2 · с клиентом 1 · вошёл 1 · тренировка 1 · тарифы 1 · оплатили 0',
    [f.came, f.coach, f.client, f.connected, f.workout, f.billing, f.paid], [3, 2, 1, 1, 1, 1, 0]);
  expect('по источникам: ig 2, yt 1', bySource(people).map((r) => [r.source, r.came]), [['ig', 2], ['yt', 1]]);
  const bp = people.find((p) => p.name === 'Борис Тренер');
  expect('у Бориса дальше — начать оплату', bp?.next, 'Начали оплату');

  console.log('подтолкнуть застрявших:');
  const mine = () => sent.filter((s) => String(s.chat_id).startsWith(tag));
  await runCoachOnboardingNudges(noon);
  const to = mine().map((s) => s.chat_id).sort();
  expect('Анне — про первого клиента, Вере — про роль, Борису — ничего', to, [`${tag}-a`, `${tag}-c`]);
  expect('текст Анне про первого клиента', /первого клиента/.test(mine().find((s) => s.chat_id === `${tag}-a`)?.text ?? ''), true);
  sent.length = 0;
  await runCoachOnboardingNudges(noon);
  expect('второй раз не пишет', mine().length, 0);

  console.log('сводка:');
  track('screen', { userId: a.id, props: { path: '/today' } });
  const text = await digestText(new Date(t0.getTime() - 60_000), new Date(t0.getTime() + 86_400_000), 'Тест');
  expect('сводка собирается', /Пришли: \d+/.test(text) && /оплатили: \d+/.test(text), true);

  console.log('где спотыкаются:');
  const ev = (userId: string, name: string, props: Record<string, unknown>) =>
    prisma.productEvent.create({ data: { name, userId, at: new Date(), props: props as object } });
  await ev(a.id, 'rage_tap', { path: '/me', label: `Начать ${tag}` });
  await ev(b.id, 'rage_tap', { path: '/me', label: `Начать ${tag}` });
  await ev(b.id, 'rage_tap', { path: '/me', label: `Начать ${tag}` });
  await ev(a.id, 'api_error', { path: '/me', route: `/x/${tag}`, code: 'NETWORK_ERROR' });
  await ev(a.id, 'app_hidden', { path: `/role-${tag}` });
  await ev(a.id, 'tap', { path: '/today', label: `Добавить ${tag}` });
  await ev(a.id, 'screen', { path: '/clients', from: `/today-${tag}`, ms: 12_000 });
  await ev(b.id, 'screen', { path: '/clients', from: `/today-${tag}`, ms: 30_000 });
  const fr = await frictionSummary(new Date(Date.now() - 60_000), new Date(Date.now() + 60_000));
  const rage = fr.problems.find((r) => r.key === `Начать ${tag}`);
  expect('«злые» касания: 2 человека, 3 раза', rage && [rage.name, rage.users, rage.n], ['rage_tap', 2, 3]);
  expect('отказ сервера — с адресом и кодом', fr.problems.some((r) => r.key === `/x/${tag} · NETWORK_ERROR`), true);
  expect('где вышли', fr.exits.some((r) => r.path === `/role-${tag}` && r.users === 1), true);
  expect('что нажимают', fr.taps.some((r) => r.key === `Добавить ${tag}`), true);
  expect('время на экране — медиана', fr.screens.find((r) => r.path === `/today-${tag}`)?.medianSec, 30);

  console.log('спрос на Pro:');
  // Борис записался в лист ожидания: шаг «хотят» есть, а «дальше» — всё ещё оплата
  await prisma.productEvent.create({ data: { name: 'pro_waitlist', userId: b.id, props: { plan: 'pro10', period: 'year' } } });
  const after = (await cohort(new Date(t0.getTime() - 60_000), new Date(t0.getTime() + 86_400_000))).filter((p) => users.includes(p.userId));
  const bw = after.find((p) => p.name === 'Борис Тренер');
  expect('у Бориса отмечено «хочет тариф»', bw?.steps.includes('want'), true);
  expect('дальше у Бориса — по-прежнему оплата', bw?.next, 'Начали оплату');
  expect('в воронке тренеров «хотят» — 1', Object.fromEntries(funnel(after, 'coach').map((s) => [s.key, s.count])).want, 1);
  // упёрся в лимит — событие limit_hit на кабинет
  await countWithLimit(bt.tenantId, `ai_coach_chat_count:${tag}`, 0);
  await new Promise((r) => setTimeout(r, 200));
  expect('лимит записан событием', await prisma.productEvent.count({ where: { tenantId: bt.tenantId, name: 'limit_hit' } }), 1);
  const digest = await digestText(new Date(Date.now() - 60_000), new Date(Date.now() + 60_000), 'Тест');
  expect('в сводке — «Хотят Pro» и лимит', /Хотят Pro: \+\d+/.test(digest) && /упёрлись в лимит ИИ: \d+/.test(digest), true);

  console.log('ключ только на чтение:');
  const Fastify = (await import('fastify')).default;
  const { registerAnalytics } = await import('../src/analytics.js');
  const app = Fastify();
  registerAnalytics(app);
  await app.ready();
  const KEY = 'k'.repeat(40);
  const get = (url: string, key?: string) => app.inject({ method: 'GET', url, headers: key ? { 'x-setly-read-key': key } : {} }).then((r) => r.json() as { data: unknown; error: { code: string } | null });
  process.env.ANALYTICS_READ_KEY = KEY;
  expect('верный ключ — «где спотыкаются»', (await get('/admin/friction?days=7', KEY)).error, null);
  expect('верный ключ — воронка', (await get('/admin/stats?days=7', KEY)).error, null);
  expect('верный ключ — история человека', (await get(`/admin/person/${a.id}`, KEY)).error, null);
  expect('неверный ключ — нет', (await get('/admin/friction?days=7', 'x'.repeat(40))).error?.code, 'AUTH_REQUIRED');
  expect('без ключа — нет', (await get('/admin/friction?days=7')).error?.code, 'AUTH_REQUIRED');
  expect('whoami ключ не открывает', (await get('/admin/whoami', KEY)).error?.code, 'AUTH_REQUIRED');
  process.env.ANALYTICS_READ_KEY = 'short';
  expect('короткий ключ на сервере — выключен', (await get('/admin/friction?days=7', 'short')).error?.code, 'AUTH_REQUIRED');
  delete process.env.ANALYTICS_READ_KEY;

  console.log('отчёт «не дозвались»:');
  const diag = (body: string, ct = 'text/plain;charset=UTF-8') => app.inject({ method: 'POST', url: '/diag/unreachable', headers: { 'content-type': ct }, payload: body }).then((r) => r.json() as { error: { code: string } | null });
  expect('принят текстом (sendBeacon)', (await diag(JSON.stringify({ path: 'main', attempts: 3, code: 'NETWORK_ERROR', online: true, net: '3g', initData: 'user=%7B%22id%22%3A1%7D&hash=bad' }))).error, null);
  await new Promise((r) => setTimeout(r, 200));
  const ue = await prisma.productEvent.findFirst({ where: { name: 'signin_unreachable' }, orderBy: { at: 'desc' } });
  const props = (ue?.props ?? {}) as Record<string, unknown>;
  expect('записан без данных входа и без человека (подпись неверна)', [props.via, props.code, 'initData' in props, ue?.userId ?? null], ['main', 'NETWORK_ERROR', false, null]);
  expect('мусор — отказ', (await diag('{"path":"evil"}')).error?.code, 'BAD_REQUEST');
  const fr2 = await frictionSummary(new Date(Date.now() - 60_000), new Date(Date.now() + 60_000));
  expect('в «где спотыкаются»', fr2.problems.some((r) => r.name === 'signin_unreachable' && /не дозвались до сервера · путь main · NETWORK_ERROR · сеть 3g/.test(r.key)), true);
  if (ue) await prisma.productEvent.delete({ where: { id: ue.id } });
  await app.close();
} finally {
  await new Promise((r) => setTimeout(r, 300));
  await prisma.productEvent.deleteMany({ where: { OR: [{ userId: { in: users } }, { tenantId: { in: tenants } }] } });
  await prisma.usageCounter.deleteMany({ where: { tenantId: { in: tenants } } });
  await prisma.workout.deleteMany({ where: { tenantId: { in: tenants } } });
  await prisma.client.deleteMany({ where: { tenantId: { in: tenants } } });
  await prisma.coachProfile.deleteMany({ where: { tenantId: { in: tenants } } });
  await prisma.tenantMembership.deleteMany({ where: { tenantId: { in: tenants } } });
  await prisma.subscription.deleteMany({ where: { tenantId: { in: tenants } } });
  await prisma.tenant.deleteMany({ where: { id: { in: tenants } } });
  await prisma.user.deleteMany({ where: { id: { in: users } } });
  await prisma.$disconnect();
}
console.log(failed ? `\nОшибок: ${failed}` : '\nСтатистика считает как задумано.');
process.exit(failed ? 1 : 0);
