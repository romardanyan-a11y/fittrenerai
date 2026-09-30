/**
 * Сколько стоит каждый запрос экранов при базе «за океаном» — как в проде.
 *
 * Зачем: жалоба владельца «лаги, экраны не прогружаются». В проде API и база в разных
 * регионах, каждый обмен с базой ~150 мс. Локально база рядом, и медленный запрос не
 * видно. Здесь между сервером и базой — прокси с задержкой на КАЖДЫЙ обмен (как сеть),
 * поэтому честно считаются и «скрытые» дозапросы: include в Prisma — это отдельные
 * SQL-запросы, транзакция — ещё обмены.
 *
 *   DATABASE_URL=postgresql://…localhost:5544/… pnpm --filter @fit/api exec tsx scripts/profile-screens.ts
 *   RTT_MS=150 — задержка обмена (по умолчанию 150)
 *
 * ⚠️ Создаёт и удаляет свои записи — не запускайте на боевой базе.
 */
import net from 'node:net';

const RTT = Number(process.env.RTT_MS ?? 150);
const direct = new URL(process.env.DATABASE_URL ?? '');
if (!direct.hostname) { console.error('нужен DATABASE_URL'); process.exit(2); }

// прокси: каждый кусок данных в обе стороны — с половиной задержки
let exchanges = 0;
const proxy = net.createServer((client) => {
  const up = net.connect(Number(direct.port || 5432), direct.hostname);
  client.on('data', (d) => { exchanges += 1; setTimeout(() => up.write(d), RTT / 2); });
  up.on('data', (d) => setTimeout(() => client.write(d), RTT / 2));
  const end = () => { client.destroy(); up.destroy(); };
  client.on('error', end); up.on('error', end); client.on('close', end); up.on('close', end);
});
await new Promise<void>((r) => proxy.listen(0, '127.0.0.1', () => r()));
const proxyPort = (proxy.address() as net.AddressInfo).port;
const slow = new URL(direct.toString());
slow.hostname = '127.0.0.1';
slow.port = String(proxyPort);
// POOL=5 — сколько соединений держит Prisma (в проде на слабой машине их немного)
if (process.env.POOL) slow.searchParams.set('connection_limit', process.env.POOL);
process.env.DATABASE_URL = slow.toString();

process.env.NODE_ENV ||= 'development';
const PORT = 8811;
process.env.PORT = String(PORT);
process.env.TELEGRAM_BOT_TOKEN = 'local-fake-token';
delete process.env.MEDIA_CHAT_ID;
delete process.env.ANTHROPIC_API_KEY;

const { prisma } = await import('@fit/db');
const { issueToken } = await import('../src/auth.js');
await import('../src/server.js');
await new Promise((r) => setTimeout(r, 1500));
const base = `http://127.0.0.1:${PORT}`;

/* ---------------- данные: тренер, клиент с историей, ещё двое ---------------- */
const tenant = await prisma.tenant.create({ data: { name: 'Замер скорости' } });
const coachUser = await prisma.user.create({ data: { displayName: 'Тренер' } });
await prisma.tenantMembership.create({ data: { tenantId: tenant.id, userId: coachUser.id, role: 'owner', status: 'active' } });
const coach = await prisma.coachProfile.create({ data: { tenantId: tenant.id, userId: coachUser.id } });
const clientUser = await prisma.user.create({ data: { displayName: 'Клиент' } });
await prisma.tenantMembership.create({ data: { tenantId: tenant.id, userId: clientUser.id, role: 'client', status: 'active' } });
const cl = await prisma.client.create({
  data: { tenantId: tenant.id, coachId: coach.id, userId: clientUser.id, fullName: 'Анна Замерова', sex: 'female', currentWeightKg: 62, heightCm: 168, experienceLevel: 'intermediate', environment: 'gym', primaryGoal: 'Форма' },
});
await prisma.client.createMany({
  data: ['Пётр', 'Мария'].map((n) => ({ tenantId: tenant.id, coachId: coach.id, fullName: `${n} Замеров`, experienceLevel: 'beginner', environment: 'gym' })),
});
const coachToken = await issueToken({ userId: coachUser.id, tenantId: tenant.id, role: 'owner' });
const clientToken = await issueToken({ userId: clientUser.id, tenantId: tenant.id, role: 'client' });

const exercises = await prisma.exercise.findMany({ where: { id: { in: ['ex_bench_press', 'ex_squat', 'ex_lat_pulldown', 'ex_db_curl'] } }, select: { id: true } });
// 8 тренировок за месяц: 4 упражнения × 3 подхода
for (let k = 0; k < 8; k++) {
  const at = new Date(Date.now() - (28 - k * 3.5) * 86_400_000);
  const w = await prisma.workout.create({ data: { tenantId: tenant.id, clientId: cl.id, coachId: coach.id, title: `Тренировка ${k + 1}`, status: 'completed', startedAt: at, completedAt: new Date(at.getTime() + 3_600_000) } });
  const exRows = exercises.map((e, i) => ({ id: crypto.randomUUID(), tenantId: tenant.id, workoutId: w.id, exerciseId: e.id, orderIndex: i + 1 }));
  await prisma.workoutExercise.createMany({ data: exRows });
  await prisma.workoutSet.createMany({
    data: exRows.flatMap((we) => [1, 2, 3].map((s) => ({ tenantId: tenant.id, workoutExerciseId: we.id, setIndex: s, actualWeightKg: 40 + k, actualReps: 8, plannedReps: 8, completed: true, rpe: 8 }))),
  });
}
await prisma.dailyCheckIn.create({ data: { tenantId: tenant.id, clientId: cl.id, date: (() => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; })(), sleepQuality: 3, soreness: 4, energy: 4 } });
await prisma.clientPackage.create({ data: { tenantId: tenant.id, clientId: cl.id, totalSessions: 10, priceRub: 10000 } });

/* ---------------------------------- замер ---------------------------------- */
type Row = { screen: string; path: string; ms: number; ex: number; ok: boolean };
const rows: Row[] = [];
async function hit(screen: string, path: string, token: string) {
  const before = exchanges;
  const t0 = performance.now();
  const res = await fetch(base + path, { headers: { authorization: `Bearer ${token}` } });
  const body = (await res.json().catch(() => null)) as { error?: { code?: string } | null } | null;
  rows.push({ screen, path, ms: Math.round(performance.now() - t0), ex: exchanges - before, ok: res.ok && !body?.error });
}

const tz = encodeURIComponent('Europe/Moscow');
const id = cl.id;
// прогрев: первый запрос поднимает кэши каталога и т. п.
await hit('прогрев', '/clients', coachToken);
rows.length = 0;

const COACH_TODAY = ['/analytics/coach-day?tz=' + tz, '/checkins/today', '/clients', '/analytics/nutrition', '/analytics/coach', `/schedule?tz=${tz}`];
const CLIENT_CARD = [
  `/clients/${id}`, `/clients/${id}/readiness`, `/clients/${id}/readiness-history`, `/clients/${id}/constraints`,
  `/clients/${id}/workouts?recent=1`, `/clients/${id}/assigned`, `/clients/${id}/program`, `/clients/${id}/packages`, '/templates',
  `/clients/${id}/checkin/today`,
];
const CARD_TABS = [
  `/clients/${id}/exercise-progress`, `/clients/${id}/progress`, `/clients/${id}/strength`, `/clients/${id}/lifts`,
  `/clients/${id}/measurements`, `/clients/${id}/photos`, `/clients/${id}/sleep-insight`,
  `/clients/${id}/nutrition?tz=${tz}`, `/clients/${id}/nutrition/plan`, `/clients/${id}/notes`,
];
const CLIENT_HOME = [
  '/me/client', '/me/coach', '/me/active-workout', `/clients/${id}/readiness`, `/clients/${id}/program`,
  `/clients/${id}/nutrition?tz=${tz}`, `/clients/${id}/notes`, `/clients/${id}/momentum`, `/clients/${id}/habits`,
  `/clients/${id}/gamification`, '/me/booking-slots', `/clients/${id}/assigned`, `/clients/${id}/achievements`, `/clients/${id}/checkin/today`,
];
const SCHEDULE = [`/schedule?tz=${tz}&from=${new Date(Date.now() - 2 * 86_400_000).toISOString().slice(0, 10)}`];

const SCREENS: Array<[string, string[], string]> = [
  ['тренер · Сегодня', COACH_TODAY, coachToken],
  ['тренер · карточка клиента', CLIENT_CARD, coachToken],
  ['тренер · вкладки карточки', CARD_TABS, coachToken],
  ['тренер · расписание', SCHEDULE, coachToken],
  ['клиент · главная', CLIENT_HOME, clientToken],
];
// 1) по одному — сколько стоит каждый запрос (второй проход: соединения и кэши прогреты)
for (let pass = 0; pass < 2; pass++) {
  rows.length = 0;
  for (const [name, paths, token] of SCREENS) for (const p of paths) await hit(name, p, token);
}
// 2) экран целиком — все его запросы разом, как шлёт браузер
const screenMs: Array<[string, number]> = [];
for (const [name, paths, token] of SCREENS) {
  const t0 = performance.now();
  await Promise.all(paths.map((p) => fetch(base + p, { headers: { authorization: `Bearer ${token}` } }).then((r) => r.text())));
  screenMs.push([name, Math.round(performance.now() - t0)]);
}

const byScreen = new Map<string, Row[]>();
for (const r of rows) byScreen.set(r.screen, [...(byScreen.get(r.screen) ?? []), r]);
console.log(`\nЗадержка обмена с базой: ${RTT} мс\n`);
for (const [screen, list] of byScreen) {
  const worst = Math.max(...list.map((r) => r.ms));
  console.log(`${screen}: ${list.length} запросов, самый долгий ${worst} мс (браузер шлёт их параллельно — экран ждёт самый долгий)`);
  for (const r of [...list].sort((a, b) => b.ms - a.ms)) {
    console.log(`  ${String(r.ms).padStart(5)} мс  ${String(r.ex).padStart(3)} обм.  ${r.ok ? ' ' : '✗'} ${r.path.replace(id, ':id')}`);
  }
}

console.log('\nЭкран целиком (все запросы разом, как браузер):');
for (const [name, ms] of screenMs) console.log(`  ${String(ms).padStart(5)} мс  ${name}`);

/* --------------------------------- уборка --------------------------------- */
await prisma.workout.deleteMany({ where: { tenantId: tenant.id } });
await prisma.tenant.delete({ where: { id: tenant.id } }).catch(() => undefined);
await prisma.user.deleteMany({ where: { id: { in: [coachUser.id, clientUser.id] } } }).catch(() => undefined);
proxy.close();
process.exit(0);
