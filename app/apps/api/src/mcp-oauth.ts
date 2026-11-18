import crypto from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { prisma } from '@fit/db';
import { resolveToken, revokeToken } from './auth.js';
import { adminIds } from './analytics.js';

/**
 * Вход Claude, Codex и ChatGPT в Setly (владелец 11.11.2026: «хочу управлять из ИИшки моей программой»).
 *
 * MCP-клиент подключается по OAuth 2.1 (спецификация MCP, раздел Authorization):
 *   1. ищет сервер входа: /.well-known/oauth-protected-resource → /.well-known/oauth-authorization-server;
 *   2. регистрирует себя (POST /oauth/register) и получает client_id;
 *   3. открывает человеку /api/oauth/authorize — наша страница: код из 4 цифр и кнопка «Открыть бота»,
 *      дальше тот же вход, что на сайт (web-login.ts): в боте выбрать код на экране;
 *   4. страница получает сессию, отдаёт её серверу (POST /oauth/approve) и уводит браузер обратно
 *      в клиент с одноразовым кодом;
 *   5. Клиент меняет код на токен (POST /oauth/token, PKCE S256). Токен — обычная сессия Setly:
 *      та же роль, тот же тенант и те же заслоны доступа, что в приложении.
 *
 * Без таблиц: client_id подписан (в нём адреса возврата), коды входа живут 5 минут в памяти —
 * перезапуск сервера посреди входа значит просто «войти ещё раз».
 *
 * Кому можно: MCP_TELEGRAM_IDS (через запятую), а без неё — владелец Setly (ADMIN_TELEGRAM_IDS).
 * Данные клиентов в Claude уходят за границу (152-ФЗ), поэтому открыто только своему аккаунту.
 *
 * Адреса возврата — Claude, ChatGPT и локальный /callback Codex (127.0.0.1). Произвольные внешние
 * адреса запрещены; код привязан к точному адресу из регистрации и PKCE S256.
 */

const CODE_TTL_MS = 5 * 60_000;
const CLAUDE_REDIRECTS = ['https://claude.ai/api/mcp/auth_callback', 'https://claude.com/api/mcp/auth_callback'];

export function mcpAllowedIds(): string[] {
  const own = (process.env.MCP_TELEGRAM_IDS ?? '').split(',').map((s) => s.trim()).filter((s) => /^\d+$/.test(s));
  return own.length ? own : adminIds();
}

const allowedCache = new Map<string, { ok: boolean; at: number }>();
/** Пускать ли этого человека к MCP. Ответ помним 5 минут: проверка идёт на каждом вызове. */
export async function mcpUserAllowed(userId: string): Promise<boolean> {
  const hit = allowedCache.get(userId);
  if (hit && Date.now() - hit.at < CODE_TTL_MS) return hit.ok;
  const ids = mcpAllowedIds();
  const u = ids.length ? await prisma.user.findUnique({ where: { id: userId }, select: { telegramUserId: true } }) : null;
  const ok = Boolean(u?.telegramUserId && ids.includes(u.telegramUserId));
  allowedCache.set(userId, { ok, at: Date.now() });
  return ok;
}

/** Известное зеркало сохраняет свой адрес даже при заданном основном MCP_PUBLIC_URL. */
export function publicBase(req: FastifyRequest): string {
  const fixed = process.env.MCP_PUBLIC_URL?.trim().replace(/\/$/, '');
  const origin = `${req.protocol}://${req.host}`;
  // Fastify читает X-Forwarded-* только через настроенный TRUST_PROXY.
  // Произвольный Host не может переопределить заданный адрес сервера входа.
  if (origin === 'https://setly-mirror.romardanyan.workers.dev') return origin;
  return fixed || origin;
}

const key = () => crypto.createHmac('sha256', process.env.INVITE_SECRET || 'dev-invite-secret').update('setly-mcp-oauth').digest();
const sign = (s: string) => crypto.createHmac('sha256', key()).update(s).digest('base64url');
const b64 = (s: string) => Buffer.from(s).toString('base64url');
const unb64 = (s: string) => Buffer.from(s, 'base64url').toString();

function redirectAllowed(uri: string): boolean {
  if (CLAUDE_REDIRECTS.includes(uri)) return true;
  if (uri === 'https://chatgpt.com/connector_platform_oauth_redirect') return true;
  // Новые подключения ChatGPT получают отдельный callback ID. Разрешаем только этот путь на chatgpt.com.
  if (/^https:\/\/chatgpt\.com\/connector\/oauth\/[A-Za-z0-9_-]{1,256}$/.test(uri)) return true;
  const extra = (process.env.MCP_EXTRA_REDIRECTS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  if (extra.includes(uri)) return true;
  // Codex — нативный клиент: случайный локальный порт, точный путь /callback[/id].
  // Не разрешаем произвольные пути, query, fragment, логин в URL или внешние хосты.
  if (/^http:\/\/127\.0\.0\.1(?::[0-9]{1,5})?\/callback(?:\/[A-Za-z0-9_-]{1,128})?$/.test(uri)) {
    try { return new URL(uri).hostname === '127.0.0.1'; } catch { return false; }
  }
  // проверка у себя на компьютере (MCP Inspector): только вне боевого сервера
  if (process.env.NODE_ENV !== 'production' && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//.test(uri)) return true;
  return false;
}

type ClientInfo = { r: string[]; n: string; b?: string };
function issueClientId(info: ClientInfo): string {
  const body = b64(JSON.stringify(info));
  return `${body}.${sign(body)}`;
}
function readClientId(id: string | undefined): ClientInfo | null {
  if (!id) return null;
  const [body, sig] = id.split('.');
  if (!body || !sig) return null;
  const want = sign(body);
  if (want.length !== sig.length || !crypto.timingSafeEqual(Buffer.from(want), Buffer.from(sig))) return null;
  try {
    const info = JSON.parse(unb64(body)) as ClientInfo;
    return Array.isArray(info.r) ? info : null;
  } catch {
    return null;
  }
}

type PendingCode = { token: string; clientId: string; redirectUri: string; challenge: string; exp: number };
const codes = new Map<string, PendingCode>();
function sweep() {
  const now = Date.now();
  for (const [k, v] of codes) if (v.exp < now) codes.delete(k);
}

const esc = (s: string) => s.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!);

const AuthorizeQuery = z.object({
  response_type: z.literal('code'),
  client_id: z.string().max(4000),
  redirect_uri: z.string().url().max(500),
  code_challenge: z.string().min(43).max(128),
  code_challenge_method: z.literal('S256'),
  state: z.string().max(1000).optional(),
  scope: z.string().max(500).optional(),
  resource: z.string().max(500).optional(),
});

export function registerMcpOAuth(app: FastifyInstance) {
  // токен и регистрация приходят формой (RFC 6749) — у сервера был только JSON
  if (!app.hasContentTypeParser('application/x-www-form-urlencoded')) {
    app.addContentTypeParser('application/x-www-form-urlencoded', { parseAs: 'string' }, (_req, body, done) => {
      done(null, Object.fromEntries(new URLSearchParams(String(body ?? ''))));
    });
  }

  const resourceMeta = (req: FastifyRequest) => {
    const base = publicBase(req);
    return {
      resource: `${base}/mcp`,
      authorization_servers: [base],
      bearer_methods_supported: ['header'],
      resource_name: 'Setly',
    };
  };
  app.get('/.well-known/oauth-protected-resource', async (req) => resourceMeta(req));
  app.get('/.well-known/oauth-protected-resource/*', async (req) => resourceMeta(req));

  const serverMeta = (req: FastifyRequest) => {
    const base = publicBase(req);
    return {
      issuer: base,
      // /api/… — иначе браузерный GET с Accept: text/html ушёл бы в раздачу сайта (web-static.ts)
      authorization_endpoint: `${base}/api/oauth/authorize`,
      token_endpoint: `${base}/api/oauth/token`,
      registration_endpoint: `${base}/api/oauth/register`,
      response_types_supported: ['code'],
      grant_types_supported: ['authorization_code'],
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none'],
      scopes_supported: ['setly'],
    };
  };
  app.get('/.well-known/oauth-authorization-server', async (req) => serverMeta(req));
  app.get('/.well-known/oauth-authorization-server/*', async (req) => serverMeta(req));
  app.get('/.well-known/openid-configuration', async (req) => serverMeta(req));

  app.post('/oauth/register', { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (req, reply) => {
    const body = z.object({
      redirect_uris: z.array(z.string().max(500)).min(1).max(5),
      client_name: z.string().max(120).optional(),
    }).safeParse(req.body ?? {});
    if (!body.success) return reply.code(400).send({ error: 'invalid_client_metadata', error_description: 'redirect_uris' });
    const bad = body.data.redirect_uris.find((u) => !redirectAllowed(u));
    if (bad) return reply.code(400).send({ error: 'invalid_redirect_uri', error_description: 'Адрес возврата не поддерживается: подключи Claude, Codex или ChatGPT' });
    const info: ClientInfo = { r: body.data.redirect_uris, n: body.data.client_name ?? 'Claude', b: publicBase(req) };
    return reply.code(201).send({
      client_id: issueClientId(info),
      client_id_issued_at: Math.floor(Date.now() / 1000),
      client_name: info.n,
      redirect_uris: info.r,
      grant_types: ['authorization_code'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
    });
  });

  app.get('/oauth/authorize', async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    // своя строгая политика: скрипт страницы — только с этим nonce, встроить страницу в чужой сайт нельзя
    const nonce = crypto.randomBytes(16).toString('base64');
    reply.header('Content-Security-Policy', `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`);
    reply.header('Referrer-Policy', 'no-referrer');
    const q = AuthorizeQuery.safeParse(req.query ?? {});
    const client = q.success ? readClientId(q.data.client_id) : null;
    // неверный адрес возврата — никуда не уводим, только объясняем (RFC 6749 §4.1.2.1)
    if (!q.success || !client || !client.r.includes(q.data.redirect_uri) || !redirectAllowed(q.data.redirect_uri)) {
      return reply.code(400).type('text/html; charset=utf-8').send(page(null, nonce));
    }
    return reply.type('text/html; charset=utf-8').send(page({
      client_id: q.data.client_id,
      redirect_uri: q.data.redirect_uri,
      code_challenge: q.data.code_challenge,
      state: q.data.state ?? '',
      client_name: client.n,
    }, nonce));
  });

  // страница входа: сессия получена через бота — выдаём одноразовый код и адрес возврата в MCP-клиент
  app.post('/oauth/approve', { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (req) => {
    const body = z.object({
      sessionToken: z.string().min(16).max(200),
      client_id: z.string().max(4000),
      redirect_uri: z.string().max(500),
      code_challenge: z.string().min(43).max(128),
      state: z.string().max(1000).optional(),
    }).safeParse(req.body ?? {});
    if (!body.success) return { error: 'Некорректный запрос — начни подключение в своём ИИ-приложении заново.' };
    const b = body.data;
    const client = readClientId(b.client_id);
    if (!client || !client.r.includes(b.redirect_uri) || !redirectAllowed(b.redirect_uri)) {
      return { error: 'Ссылка подключения испорчена — начни подключение в своём ИИ-приложении заново.' };
    }
    const s = await resolveToken(`Bearer ${b.sessionToken}`);
    if (!s || s.role === 'guest') return { error: 'Вход не удался — попробуй ещё раз.' };
    if (!(await mcpUserAllowed(s.userId))) {
      await revokeToken(`Bearer ${b.sessionToken}`);
      return { error: 'Подключение по MCP пока открыто только владельцу Setly.' };
    }
    sweep();
    const code = crypto.randomBytes(32).toString('base64url');
    codes.set(code, { token: b.sessionToken, clientId: b.client_id, redirectUri: b.redirect_uri, challenge: b.code_challenge, exp: Date.now() + CODE_TTL_MS });
    const url = new URL(b.redirect_uri);
    url.searchParams.set('code', code);
    if (b.state) url.searchParams.set('state', b.state);
    // Браузер не передаёт заголовки MCP-клиента. Адрес сервера входа берём
    // из подписанной регистрации, иначе зеркало на последнем шаге превращается в основной домен.
    url.searchParams.set('iss', client.b || publicBase(req));
    return { redirect: url.toString() };
  });

  app.post('/oauth/token', { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    const body = z.object({
      grant_type: z.string(),
      code: z.string().max(200).optional(),
      redirect_uri: z.string().max(500).optional(),
      client_id: z.string().max(4000).optional(),
      code_verifier: z.string().min(43).max(128).optional(),
    }).safeParse(req.body ?? {});
    if (!body.success) return reply.code(400).send({ error: 'invalid_request' });
    const b = body.data;
    if (b.grant_type !== 'authorization_code') return reply.code(400).send({ error: 'unsupported_grant_type' });
    const pending = b.code ? codes.get(b.code) : undefined;
    // код одноразовый: забираем сразу, даже если дальше что-то не сошлось
    if (b.code) codes.delete(b.code);
    if (!pending || pending.exp < Date.now()) return reply.code(400).send({ error: 'invalid_grant', error_description: 'код устарел' });
    if ((b.client_id && b.client_id !== pending.clientId) || (b.redirect_uri && b.redirect_uri !== pending.redirectUri)) {
      return reply.code(400).send({ error: 'invalid_grant' });
    }
    const challenge = b.code_verifier ? crypto.createHash('sha256').update(b.code_verifier).digest('base64url') : '';
    if (challenge !== pending.challenge) return reply.code(400).send({ error: 'invalid_grant', error_description: 'PKCE' });
    return reply.send({ access_token: pending.token, token_type: 'Bearer', scope: 'setly' });
  });
}

/** Страница входа — облик «Монохром»: серый фон, белая карточка, чёрная таблетка, Onest. */
function page(params: Record<string, string> | null, nonce: string): string {
  const data = params ? esc(JSON.stringify(params)) : '';
  const clientName = esc(params?.client_name || 'ИИ-приложение');
  return `<!doctype html>
<html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Setly · подключение по MCP</title>
<meta name="robots" content="noindex">
<style>
:root{--bg:#f1f1f0;--card:#fff;--ink:#171819;--dim:#414446;--faint:#626466;--sub:#e9e9e7;--bad:#b32a22}
@media (prefers-color-scheme:dark){:root{--bg:#12151b;--card:#1f232b;--ink:#f2f3f5;--dim:#c4c7c9;--faint:#9da1a5;--sub:#2a2f38;--bad:#ff6f6b}}
*{box-sizing:border-box}
body{margin:0;min-height:100vh;background:var(--bg);color:var(--ink);font:15px/1.45 Onest,system-ui,-apple-system,sans-serif;display:flex;align-items:center;justify-content:center;padding:16px}
.card{background:var(--card);border-radius:22px;padding:24px 20px;max-width:400px;width:100%}
.brand{font-weight:700;font-size:15px;margin-bottom:18px}
h1{font-size:24px;font-weight:600;line-height:1.15;margin:0 0 8px}
p{margin:0 0 16px;color:var(--dim)}
.code{font-size:44px;font-weight:700;letter-spacing:.12em;font-variant-numeric:tabular-nums;text-align:center;background:var(--sub);border-radius:16px;padding:14px 0;margin:0 0 16px}
.btn{display:flex;align-items:center;justify-content:center;width:100%;min-height:52px;border-radius:999px;background:var(--ink);color:var(--bg);font:600 15px Onest,system-ui,sans-serif;text-decoration:none;border:0;cursor:pointer}
.btn.sub{background:var(--sub);color:var(--ink);margin-top:10px}
.note{font-size:13px;color:var(--faint);margin:14px 0 0}
.err{color:var(--bad)}
[hidden]{display:none!important}
</style></head>
<body><main class="card" id="app" data-p="${data}">
<div class="brand">Setly</div>
${params ? `<h1>Подключить Setly к ${clientName}</h1>
<p id="lead">${clientName} сможет смотреть клиентов, программы и питание и менять их по твоей просьбе. Подтверждение действий настраивается в ИИ-приложении.</p>
<div id="wait"><div class="code" id="code">····</div>
<a class="btn" id="bot" href="#" target="_blank" rel="noopener">Открыть бота</a>
<p class="note">В боте нажми этот код. Неверный код отменит вход.</p></div>
<div id="fail" hidden><p class="err" id="why"></p><button class="btn" id="again" type="button">Начать заново</button></div>
<div id="done" hidden><p>Готово — возвращаемся в ${clientName}.</p></div>`
    : `<h1>Ссылка не подходит</h1><p>Начни подключение заново в настройках MCP своего ИИ-приложения.</p>`}
</main>
${params ? `<script nonce="${nonce}">
(function(){
  var P=JSON.parse(document.getElementById('app').getAttribute('data-p'));
  var $=function(id){return document.getElementById(id)};
  var login=null,timer=null;
  function show(which){['wait','fail','done'].forEach(function(k){$(k).hidden=k!==which})}
  function fail(msg){clearTimeout(timer);$('why').textContent=msg;show('fail')}
  function post(path,body){return fetch('/api'+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body||{})}).then(function(r){return r.json()})}
  function start(){
    show('wait');$('code').textContent='····';
    post('/auth/web/start').then(function(r){
      if(!r||!r.data){return fail('Сервер не ответил — попробуй ещё раз.')}
      login=r.data;$('code').textContent=login.code;$('bot').href=login.url;poll();
    }).catch(function(){fail('Нет связи с Setly — проверь интернет.')});
  }
  function poll(){
    timer=setTimeout(function(){
      post('/auth/web/poll',{id:login.id,secret:login.secret}).then(function(r){
        var d=r&&r.data;if(!d){return poll()}
        if(d.status==='pending'){return poll()}
        if(d.status==='denied'){return fail('Вход отменён в боте.')}
        if(d.status==='expired'){return fail('Код устарел.')}
        if(d.status!=='ok'){return fail('Вход уже использован.')}
        return post('/oauth/approve',{sessionToken:d.session.sessionToken,client_id:P.client_id,redirect_uri:P.redirect_uri,code_challenge:P.code_challenge,state:P.state||undefined}).then(function(a){
          if(a&&a.redirect){show('done');location.href=a.redirect}else{fail((a&&a.error)||'Не получилось — попробуй ещё раз.')}
        });
      }).catch(function(){poll()});
    },2000);
  }
  $('again').addEventListener('click',start);
  start();
})();
</script>` : ''}
</body></html>`;
}
