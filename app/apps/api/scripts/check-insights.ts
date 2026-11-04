/**
 * Проверка: данные для карточек «Прогресса» и «Питания» считаются верно, а ручка отдаёт их
 * только тому, кому можно. База не нужна: настоящая ручка, сессии и чтение из базы подставные.
 *
 *   pnpm --filter @fit/api exec tsx scripts/check-insights.ts
 */
import Fastify from 'fastify';
import { foodByDay, muscleWeeksOf, registerInsights, type InsightsDeps } from '../src/insights.js';

let failed = 0;
function expect(name: string, got: unknown, want: unknown) {
  const pass = JSON.stringify(got) === JSON.stringify(want);
  console.log(`${pass ? '  ok ' : ' FAIL'} ${name}${pass ? '' : ` — получили ${JSON.stringify(got)}, ждали ${JSON.stringify(want)}`}`);
  if (!pass) failed += 1;
}

const TZ = 'Europe/Moscow';

// 23:30 по Москве 2 ноября — ещё 2 ноября; 00:30 по Москве 3 ноября в UTC ещё 2 ноября
expect('еда складывается по местным дням, а не по UTC', foodByDay([
  { kcal: 500, loggedAt: new Date('2026-11-02T20:30:00Z') },
  { kcal: 300, loggedAt: new Date('2026-11-02T21:30:00Z') },
  { kcal: 200, loggedAt: new Date('2026-11-03T08:00:00Z') },
], TZ), [{ date: '2026-11-02', kcal: 500 }, { date: '2026-11-03', kcal: 500 }]);

const chest = { chest: 1, triceps: 0.5 };
expect('подходы идут по неделям, старые первыми', muscleWeeksOf([
  { completedAt: new Date('2026-11-03T10:00:00Z'), setType: 'working', shares: chest },
  { completedAt: new Date('2026-11-03T10:00:00Z'), setType: 'working', shares: chest },
  { completedAt: new Date('2026-10-20T10:00:00Z'), setType: 'working', shares: { back: 1 } },
], '2026-11-04', TZ), [{}, { back: 1 }, {}, { chest: 2, triceps: 1 }]);

expect('разминка в счёт не идёт', muscleWeeksOf([
  { completedAt: new Date('2026-11-03T10:00:00Z'), setType: 'warmup', shares: chest },
], '2026-11-04', TZ), [{}, {}, {}, {}]);

expect('подходы старше 4 недель не считаются', muscleWeeksOf([
  { completedAt: new Date('2026-10-01T10:00:00Z'), setType: 'working', shares: chest },
], '2026-11-04', TZ), [{}, {}, {}, {}]);

const SESSIONS: Record<string, { userId: string; tenantId: string; role: string }> = {
  client: { userId: 'u_client', tenantId: 't1', role: 'client' },
  coach: { userId: 'u_coach', tenantId: 't1', role: 'owner' },
};
const OWN = 'cl_own';
const asked: Array<{ tenantId: string; clientId: string; tz: string }> = [];
const deps: InsightsDeps = {
  session: async (req) => SESSIONS[String(req.headers.authorization)] ?? null,
  canAccess: async (c, id) => c.role === 'owner' || id === OWN,
  load: async (tenantId, clientId, tz) => {
    asked.push({ tenantId, clientId, tz });
    return clientId === 'cl_gone' ? null : { today: '2026-11-04', goal: 'keep', level: 'intermediate', foodDays: [], muscleWeeks: [] };
  },
};
const app = Fastify();
registerInsights(app, deps);
const get = async (url: string, who?: string) => (await app.inject({ method: 'GET', url, headers: who ? { authorization: who } : {} })).json();

expect('без входа — нельзя', (await get('/clients/cl_own/insights')).error?.code, 'AUTH_REQUIRED');
expect('чужой клиент — нельзя', (await get('/clients/cl_neighbor/insights', 'client')).error?.code, 'FORBIDDEN');
expect('чужого из базы не читаем', asked.length, 0);
expect('своё — можно', (await get('/clients/cl_own/insights', 'client')).data?.today, '2026-11-04');
expect('чтение идёт в тенанте сессии', asked[0]?.tenantId, 't1');
expect('тренеру — клиент его тенанта', (await get('/clients/cl_other/insights', 'coach')).error, null);
expect('нет карточки в тенанте — не нашли', (await get('/clients/cl_gone/insights', 'coach')).error?.code, 'CLIENT_NOT_FOUND');
await get('/clients/cl_own/insights?tz=Asia/Tokyo', 'client');
expect('верный пояс телефона доходит до чтения', asked[asked.length - 1]?.tz, 'Asia/Tokyo');

await app.close();
if (failed) {
  console.error(`\nНе прошло: ${failed}`);
  process.exit(1);
}
console.log('\nВсё прошло');
