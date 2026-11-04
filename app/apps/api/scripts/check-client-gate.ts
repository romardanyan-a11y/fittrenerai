/**
 * Проверка: заслон «клиент видит только своё» нельзя обойти закодированным адресом.
 * База не нужна: настоящий хук из src/client-gate.ts, настоящий rewriteRequestUrl и Fastify
 * той версии, что стоит в проекте; маршруты — модель, сессии — подставные.
 *
 *   pnpm check:client-gate
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';

// сайт на том же адресе (как на сервере): страницы уходят в раздачу, а не в маршруты
const webDist = fs.mkdtempSync(path.join(os.tmpdir(), 'gate-web-'));
fs.writeFileSync(path.join(webDist, 'index.html'), '<!doctype html><title>сайт</title>');
process.env.WEB_DIST = webDist;

const { installClientGate } = await import('../src/client-gate.js');
const { registerWebStatic, rewriteRequestUrl } = await import('../src/web-static.js');

let failed = 0;
function expect(name: string, got: unknown, want: unknown) {
  const pass = JSON.stringify(got) === JSON.stringify(want);
  console.log(`${pass ? '  ok ' : ' FAIL'} ${name}${pass ? '' : ` — получили ${JSON.stringify(got)}, ждали ${JSON.stringify(want)}`}`);
  if (!pass) failed += 1;
}

const OWN = 'cl_own';
const NEIGHBOR = 'cl_neighbor';
const SESSIONS: Record<string, { userId: string; tenantId: string; role: string }> = {
  client: { userId: 'u_client', tenantId: 't1', role: 'client' },
  coach: { userId: 'u_coach', tenantId: 't1', role: 'owner' },
};

const app = Fastify({ rewriteUrl: (req) => rewriteRequestUrl(req.url ?? '/', req.method, req.headers.accept) });
installClientGate(app, {
  session: async (req) => SESSIONS[String(req.headers.authorization)] ?? null,
  ownClientId: async (c) => (c.role === 'client' ? OWN : null),
});
const handler = async (req: { params: unknown }) => ({ reached: true, params: req.params });
app.get('/clients', handler);
app.post('/clients', handler);
app.post('/clients/broadcast', handler);
app.get('/clients/:id', handler);
app.patch('/clients/:id', handler);
app.get('/clients/:id/measurements', handler);
app.post('/clients/:id/measurements', handler);
app.delete('/clients/:id/program', handler);
app.get('/me/client', handler);
registerWebStatic(app);
await app.ready();

const status = async (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, who?: string, accept = 'application/json') =>
  (await app.inject({ method, url, headers: { accept, ...(who ? { authorization: who } : {}) } })).statusCode;

console.log('клиент и чужой id — обычный адрес:');
expect('GET /clients/сосед/measurements', await status('GET', `/clients/${NEIGHBOR}/measurements`, 'client'), 403);
expect('GET /api/clients/сосед/measurements', await status('GET', `/api/clients/${NEIGHBOR}/measurements`, 'client'), 403);
expect('DELETE /clients/сосед/program', await status('DELETE', `/clients/${NEIGHBOR}/program`, 'client'), 403);

console.log('клиент и чужой id — закодированный адрес:');
for (const prefix of ['/%63lients', '/%63%6cients', '/clien%74s', '/api/%63lients', '/api/clien%74s']) {
  expect(`GET ${prefix}/сосед/measurements`, await status('GET', `${prefix}/${NEIGHBOR}/measurements`, 'client'), 403);
  expect(`POST ${prefix}/сосед/measurements`, await status('POST', `${prefix}/${NEIGHBOR}/measurements`, 'client'), 403);
  expect(`PATCH ${prefix}/сосед`, await status('PATCH', `${prefix}/${NEIGHBOR}`, 'client'), 403);
  expect(`GET ${prefix} — список`, await status('GET', prefix, 'client'), 403);
  expect(`POST ${prefix} — завести клиента`, await status('POST', prefix, 'client'), 403);
  expect(`POST ${prefix}/broadcast — рассылка`, await status('POST', `${prefix}/broadcast`, 'client'), 403);
}
expect('закодирован сам id соседа', await status('GET', `/clients/%63l_neighbor/measurements`, 'client'), 403);
expect('сосед с запросом после адреса', await status('GET', `/%63lients/${NEIGHBOR}/measurements?x=1`, 'client'), 403);

console.log('клиент и список без подмены:');
expect('GET /clients', await status('GET', '/clients', 'client'), 403);
expect('POST /clients', await status('POST', '/clients', 'client'), 403);
expect('POST /clients/broadcast', await status('POST', '/clients/broadcast', 'client'), 403);

console.log('свой id проходит:');
expect('GET /clients/свой/measurements', await status('GET', `/clients/${OWN}/measurements`, 'client'), 200);
expect('GET /api/clients/свой/measurements', await status('GET', `/api/clients/${OWN}/measurements`, 'client'), 200);
expect('GET /%63lients/свой/measurements', await status('GET', `/%63lients/${OWN}/measurements`, 'client'), 200);
expect('закодирован сам свой id', await status('GET', `/clients/%63l_own/measurements`, 'client'), 200);
expect('чужие маршруты не трогаем', await status('GET', '/me/client', 'client'), 200);

console.log('остальным заслон не мешает:');
expect('тренер — чужая карточка', await status('GET', `/clients/${NEIGHBOR}/measurements`, 'coach'), 200);
expect('тренер — закодированный адрес', await status('GET', `/%63lients/${NEIGHBOR}/measurements`, 'coach'), 200);
expect('тренер — список', await status('GET', '/clients', 'coach'), 200);
expect('без входа решает сама ручка', await status('GET', `/clients/${NEIGHBOR}/measurements`), 200);
expect('страница сайта с адресом клиента отдаёт сайт', await status('GET', `/clients/${NEIGHBOR}`, 'client', 'text/html'), 200);
expect('  …в которой нет данных', (await app.inject({ method: 'GET', url: `/%63lients/${NEIGHBOR}`, headers: { accept: 'text/html', authorization: 'client' } })).body.includes('сайт'), true);

// заслон понимает только /clients, /clients/broadcast и /clients/:id…: другое имя параметра в новой ручке он закрыл бы и для своего
console.log('настоящие маршруты сервера:');
const srcDir = fileURLToPath(new URL('../src/', import.meta.url));
const known = /^\/clients(\/broadcast|\/:id(\/.*)?)?$/;
const odd: string[] = [];
let routes = 0;
for (const name of fs.readdirSync(srcDir).filter((f) => f.endsWith('.ts'))) {
  const text = fs.readFileSync(path.join(srcDir, name), 'utf8');
  for (const m of text.matchAll(/\bapp\.(?:get|post|put|patch|delete)\(\s*['"`](\/clients[^'"`]*)['"`]/g)) {
    routes += 1;
    if (!known.test(m[1]!)) odd.push(`${name}: ${m[1]}`);
  }
}
expect(`все ${routes} ручек /clients с параметром :id`, odd, []);
expect('server.ts ставит заслон до маршрутов', /installClientGate\(app,[\s\S]*app\.post\('\/auth\/telegram'/.test(fs.readFileSync(path.join(srcDir, 'server.ts'), 'utf8')), true);

await app.close();
fs.rmSync(webDist, { recursive: true, force: true });
console.log(failed === 0 ? '\nЗаслон держит закодированные адреса.' : `\nНе сошлось: ${failed}`);
process.exit(failed === 0 ? 0 : 1);
