/** OAuth Claude, Codex и ChatGPT на настоящих маршрутах, без Postgres и внешних запросов. */
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import { rowsOf } from './fake-prisma.js';

Object.assign(process.env, {
  NODE_ENV: 'production', INVITE_SECRET: 'local-mcp-test', MCP_TELEGRAM_IDS: '1001',
  MCP_PUBLIC_URL: 'https://setlyfit.ru',
});
delete process.env.MCP_EXTRA_REDIRECTS;
const { default: Fastify } = await import('fastify');
const { registerMcpOAuth } = await import('../src/mcp-oauth.js');
const { issueToken } = await import('../src/auth.js');
const app = Fastify({ trustProxy: '127.0.0.1' });
registerMcpOAuth(app);
const post = (url: string, payload: Record<string, unknown>) => app.inject({ method: 'POST', url, payload });
const callback = 'http://127.0.0.1:49152/callback/Codex_123';
const chatGptCallbacks = [
  'https://chatgpt.com/connector_platform_oauth_redirect',
  'https://chatgpt.com/connector/oauth/00000000-0000-4000-8000-000000000001',
];
const verifier = crypto.randomBytes(48).toString('base64url');
const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
let checks = 0;
function check(name: string, actual: unknown, expected: unknown) {
  assert.deepEqual(actual, expected, name);
  checks += 1;
  console.log(`  ok ${name}`);
}
try {
  for (const uri of [callback, 'http://127.0.0.1/callback', 'http://127.0.0.1:53214/callback/other-id', 'https://claude.ai/api/mcp/auth_callback', 'https://claude.com/api/mcp/auth_callback']) {
    check(`регистрация ${uri}`, (await post('/oauth/register', { redirect_uris: [uri], client_name: 'Codex' })).statusCode, 201);
  }
  for (const uri of ['https://evil.example/callback', 'http://127.0.0.1.evil.example/callback', 'http://127.0.0.1@evil.example/callback', 'http://127.0.0.2/callback', 'http://127.0.0.1:70000/callback', 'http://127.0.0.1/other', 'http://127.0.0.1/callback?next=https://evil.example', 'http://127.0.0.1/callback#token', 'http://127.0.0.1/callback/../other']) {
    check(`запрещён ${uri}`, (await post('/oauth/register', { redirect_uris: [uri] })).statusCode, 400);
  }
  const mirror = { 'x-forwarded-host': 'setly-mirror.romardanyan.workers.dev', 'x-forwarded-proto': 'https' };
  const metadata = (await app.inject({ url: '/.well-known/oauth-authorization-server', headers: mirror })).json();
  check('все адреса OAuth остаются на зеркале при заданном основном URL', [metadata.issuer, metadata.authorization_endpoint, metadata.token_endpoint, metadata.registration_endpoint], ['https://setly-mirror.romardanyan.workers.dev', 'https://setly-mirror.romardanyan.workers.dev/api/oauth/authorize', 'https://setly-mirror.romardanyan.workers.dev/api/oauth/token', 'https://setly-mirror.romardanyan.workers.dev/api/oauth/register']);
  check('произвольный forwarded-host не подменяет фиксированный issuer', (await app.inject({ url: '/.well-known/oauth-authorization-server', headers: { ...mirror, 'x-forwarded-host': 'evil.example' } })).json().issuer, 'https://setlyfit.ru');
  check('недоверенный прямой запрос не выбирает зеркало', (await app.inject({ url: '/.well-known/oauth-authorization-server', headers: mirror, remoteAddress: '203.0.113.1' })).json().issuer, 'https://setlyfit.ru');
  check('ресурс MCP тоже на зеркале', (await app.inject({ url: '/.well-known/oauth-protected-resource/mcp', headers: mirror })).json().resource, 'https://setly-mirror.romardanyan.workers.dev/mcp');
  const { client_id } = (await app.inject({ method: 'POST', url: '/oauth/register', headers: mirror, payload: { redirect_uris: [callback], client_name: 'Codex' } })).json();
  const params = { client_id, redirect_uri: callback, code_challenge: challenge, code_challenge_method: 'S256', response_type: 'code', state: 'test-state' };
  const page = await app.inject({ url: `/oauth/authorize?${new URLSearchParams(params)}` });
  check('страница показывает Codex', page.statusCode === 200 && page.body.includes('Подключить Setly к Codex'), true);
  check('другой порт после регистрации не допускается', (await app.inject({ url: `/oauth/authorize?${new URLSearchParams({ ...params, redirect_uri: callback.replace('49152', '49153') })}` })).statusCode, 400);
  const unsafe = (await post('/oauth/register', { redirect_uris: [callback], client_name: '<script>alert(1)</script>' })).json();
  check('имя клиента экранировано', (await app.inject({ url: `/oauth/authorize?${new URLSearchParams({ ...params, client_id: unsafe.client_id })}` })).body.includes('&lt;script&gt;alert(1)&lt;/script&gt;'), true);
  rowsOf('user').push({ id: 'owner', telegramUserId: '1001' }, { id: 'other', telegramUserId: '1002' });
  const token = await issueToken({ userId: 'owner', tenantId: 'test', role: 'owner' });
  const approve = async (sessionToken = token) => (await app.inject({ method: 'POST', url: '/oauth/approve', payload: { ...params, sessionToken } })).json();
  const denied = await approve(await issueToken({ userId: 'other', tenantId: 'other', role: 'owner' }));
  check('доступ остаётся только разрешённому аккаунту', denied.error.includes('только владельцу'), true);
  const exchange = (code: string, codeVerifier = verifier, redirectUri = callback) => app.inject({ method: 'POST', url: '/oauth/token', headers: { 'content-type': 'application/x-www-form-urlencoded' }, payload: new URLSearchParams({ grant_type: 'authorization_code', client_id, redirect_uri: redirectUri, code, code_verifier: codeVerifier }).toString() });
  const back = new URL((await approve()).redirect);
  check('браузер без заголовков клиента сохраняет state и issuer зеркала', [back.searchParams.get('state'), back.searchParams.get('iss')], ['test-state', 'https://setly-mirror.romardanyan.workers.dev']);
  const code = back.searchParams.get('code')!;
  const exchanged = await exchange(code);
  check('полный вход Codex через PKCE и form-urlencoded', [exchanged.statusCode, exchanged.json().access_token], [200, token]);
  check('повтор кода запрещён', (await exchange(code)).statusCode, 400);
  const freshCode = async () => new URL((await approve()).redirect).searchParams.get('code')!;
  check('неверный PKCE запрещён', (await exchange(await freshCode(), crypto.randomBytes(48).toString('base64url'))).statusCode, 400);
  check('подмена адреса на обмене запрещена', (await exchange(await freshCode(), verifier, callback.replace('49152', '49153'))).statusCode, 400);
  for (const uri of chatGptCallbacks) {
    const registered = await post('/oauth/register', {
      client_name: 'ChatGPT',
      redirect_uris: [uri],
      grant_types: ['authorization_code'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
    });
    check(`регистрация ChatGPT ${uri}`, registered.statusCode, 201);
    const chatGptParams = {
      ...params,
      client_id: registered.json().client_id,
      redirect_uri: uri,
      resource: 'https://setlyfit.ru/mcp',
      scope: 'setly',
    };
    const authPage = await app.inject({ url: `/oauth/authorize?${new URLSearchParams(chatGptParams)}` });
    check('страница подключения ChatGPT', authPage.statusCode === 200 && authPage.body.includes('Подключить Setly к ChatGPT'), true);
    const approval = await post('/oauth/approve', { ...chatGptParams, sessionToken: token });
    const result = new URL(approval.json().redirect);
    check('точный адрес возврата и state ChatGPT', [result.origin + result.pathname, result.searchParams.get('state')], [uri, params.state]);
    const exchanged = await app.inject({
      method: 'POST', url: '/oauth/token',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      payload: new URLSearchParams({
        grant_type: 'authorization_code', client_id: chatGptParams.client_id, redirect_uri: uri,
        code: result.searchParams.get('code')!, code_verifier: verifier, resource: chatGptParams.resource,
      }).toString(),
    });
    check('обмен кода ChatGPT через PKCE', [exchanged.statusCode, exchanged.json().access_token], [200, token]);
  }
  for (const uri of [
    'http://chatgpt.com/connector/oauth/test',
    'https://chatgpt.com.example.invalid/connector/oauth/test',
    'https://chatgpt.com/connector/oauth/test/extra',
    'https://chatgpt.com/connector/oauth/test?next=elsewhere',
    'https://chatgpt.com/connector/oauth/test#fragment',
    'https://chatgpt.com/other',
  ]) {
    check(`запрещён адрес ${uri}`, (await post('/oauth/register', { redirect_uris: [uri] })).statusCode, 400);
  }
  console.log(`Пройдено проверок: ${checks}`);
} finally {
  await app.close();
}
