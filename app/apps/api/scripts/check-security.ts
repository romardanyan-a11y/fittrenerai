/**
 * Проверка без базы: подпись и срок initData, секрет вебхука, заголовки, общий обработчик ошибок,
 * лимит загрузок, коды входа на сайт, версии приглашений, хеш токена сессии, конфиг nginx.
 *
 *   pnpm check:security
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import { validateInitData } from '../src/init-data.js';
import { safeEqual, sha256Hex, webhookAllowed, installSecurityHeaders, installErrorHandler, UploadLimiter, loginCodeChoices, trustProxyOption, FRAME_ANCESTORS, CSP_REPORT_ONLY } from '../src/security.js';
import { makeShortCode, readVersionedCode, readShortCode, makeClientInviteCode, readClientInviteCode } from '../src/deeplink-code.js';

let failed = 0;
function expect(name: string, got: unknown, want: unknown) {
  const pass = JSON.stringify(got) === JSON.stringify(want);
  console.log(`${pass ? '  ok ' : ' FAIL'} ${name}${pass ? '' : ` — получили ${JSON.stringify(got)}, ждали ${JSON.stringify(want)}`}`);
  if (!pass) failed += 1;
}

console.log('initData:');
const TOKEN = 'local-fake-token';
const NOW = Date.UTC(2026, 10, 4, 12);
const DAY = 24 * 3600;
function signed(fields: Record<string, string>, token = TOKEN) {
  const p = new URLSearchParams(fields);
  const check = [...p.entries()].map(([k, v]) => `${k}=${v}`).sort().join('\n');
  const secret = crypto.createHmac('sha256', 'WebAppData').update(token).digest();
  p.set('hash', crypto.createHmac('sha256', secret).update(check).digest('hex'));
  return p.toString();
}
const user = JSON.stringify({ id: 42, first_name: 'Анна' });
const at = (secondsAgo: number) => String(Math.floor(NOW / 1000) - secondsAgo);
expect('свежая подпись — человек', validateInitData(signed({ auth_date: at(60), user }), TOKEN, NOW)?.id, '42');
expect('23 ч 59 мин — ещё да', validateInitData(signed({ auth_date: at(DAY - 60), user }), TOKEN, NOW)?.id, '42');
expect('24 ч и минута — нет', validateInitData(signed({ auth_date: at(DAY + 60), user }), TOKEN, NOW), null);
expect('месячной давности — нет', validateInitData(signed({ auth_date: at(30 * DAY), user }), TOKEN, NOW), null);
expect('без auth_date — нет', validateInitData(signed({ user }), TOKEN, NOW), null);
expect('auth_date не число — нет', validateInitData(signed({ auth_date: 'вчера', user }), TOKEN, NOW), null);
expect('часы телефона спешат на минуту — да', validateInitData(signed({ auth_date: at(-60), user }), TOKEN, NOW)?.id, '42');
expect('дата из будущего на сутки — нет', validateInitData(signed({ auth_date: at(-DAY), user }), TOKEN, NOW), null);
expect('чужой токен бота — нет', validateInitData(signed({ auth_date: at(60), user }, 'other'), TOKEN, NOW), null);
const tampered = signed({ auth_date: at(60), user }).replace('42', '43');
expect('подменённый человек — нет', validateInitData(tampered, TOKEN, NOW), null);
const old = signed({ auth_date: at(DAY * 2), user });
const freshDate = old.replace(/auth_date=\d+/, `auth_date=${at(60)}`);
expect('старая подпись с новой датой — нет', validateInitData(freshDate, TOKEN, NOW), null);
expect('подпись короче нужной — нет, без падения', validateInitData(`auth_date=${at(60)}&user=x&hash=ab`, TOKEN, NOW), null);
const authSrc = fs.readFileSync(fileURLToPath(new URL('../src/init-data.ts', import.meta.url)), 'utf8');
expect('сравнение подписи постоянного времени', [/safeEqual\(computed, hash\)/.test(authSrc), /computed !== hash/.test(authSrc)], [true, false]);

console.log('постоянное сравнение и хеш:');
expect('одинаковые', safeEqual('abc', 'abc'), true);
expect('разные той же длины', safeEqual('abc', 'abd'), false);
expect('разная длина — без падения', safeEqual('abc', 'abcd'), false);
// известный вектор SHA-256 из FIPS 180: так же считает Postgres, encode(sha256(...), 'hex')
expect('sha256 как в миграции', sha256Hex('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');

console.log('вебхук Telegram:');
const expected = 'webhook-secret';
expect('production, до регистрации, без секрета — нет', webhookAllowed({ production: true, registered: false, expected, got: undefined }), false);
expect('production, до регистрации, чужой секрет — нет', webhookAllowed({ production: true, registered: false, expected, got: 'x' }), false);
expect('production, до регистрации, верный — да', webhookAllowed({ production: true, registered: false, expected, got: expected }), true);
expect('production, после регистрации, без секрета — нет', webhookAllowed({ production: true, registered: true, expected, got: undefined }), false);
expect('production, заголовок массивом — нет', webhookAllowed({ production: true, registered: true, expected, got: [expected] }), false);
expect('разработка без регистрации — да', webhookAllowed({ production: false, registered: false, expected, got: undefined }), true);
expect('разработка после регистрации без секрета — нет', webhookAllowed({ production: false, registered: true, expected, got: undefined }), false);

console.log('адрес за прокси (Fastify той версии, что стоит):');
{
  expect('без настройки — никому', [trustProxyOption(undefined), trustProxyOption('0')], [false, false]);
  const app = Fastify({ logger: false, trustProxy: trustProxyOption('1') });
  app.get('/ip', async (req) => ({ ip: req.ip }));
  const ipOf = async (remoteAddress: string, xff?: string) =>
    (await app.inject({ url: '/ip', remoteAddress, headers: xff ? { 'x-forwarded-for': xff } : {} })).json().ip;
  expect('через nginx — адрес человека', await ipOf('127.0.0.1', '203.0.113.7'), '203.0.113.7');
  expect('через прокси в docker — тоже', await ipOf('172.18.0.3', '203.0.113.7'), '203.0.113.7');
  expect('подставленный слева адрес не обманет', await ipOf('127.0.0.1', '1.1.1.1, 203.0.113.7'), '203.0.113.7');
  expect('прямой запрос из интернета адрес не подменит', await ipOf('198.51.100.9', '1.1.1.1'), '198.51.100.9');
  await app.close();
}

console.log('заголовки:');
{
  const app = Fastify({ logger: false });
  installSecurityHeaders(app, { production: true });
  app.get('/page', async () => ({ ok: true }));
  app.get('/svg', async (_req, reply) => reply.header('Content-Security-Policy', "default-src 'none'; sandbox").send('x'));
  const h = (await app.inject({ url: '/page' })).headers;
  expect('HSTS', String(h['strict-transport-security']).startsWith('max-age='), true);
  expect('nosniff', h['x-content-type-options'], 'nosniff');
  expect('Referrer-Policy', h['referrer-policy'], 'strict-origin-when-cross-origin');
  const csp = String(h['content-security-policy']);
  expect('frame-ancestors пускает Telegram', ['frame-ancestors', "'self'", 'https://web.telegram.org', 'https://*.telegram.org'].every((x) => csp.includes(x)), true);
  expect('X-Frame-Options нет — иначе Telegram не откроет', h['x-frame-options'], undefined);
  const ro = String(h['content-security-policy-report-only']);
  expect('CSP на скрипты — только наблюдает', ro.includes('script-src') && !csp.includes('script-src'), true);
  expect('скрипт Telegram и наш адрес в наблюдении', ro.includes('https://telegram.org') && ro.includes("'self'"), true);
  expect('свой CSP ручки не затираем (рисунки SVG)', (await app.inject({ url: '/svg' })).headers['content-security-policy'], "default-src 'none'; sandbox");
  expect('картинка на странице через любой https не ломается', /img-src[^;]*https:/.test(ro), true);
  expect('CORP не ставим: картинки зеркала грузятся с другого адреса', h['cross-origin-resource-policy'], undefined);
  await app.close();
  const dev = Fastify({ logger: false });
  installSecurityHeaders(dev, { production: false });
  dev.get('/page', async () => ({ ok: true }));
  expect('на своём компьютере HSTS нет', (await dev.inject({ url: '/page' })).headers['strict-transport-security'], undefined);
  await dev.close();
}

console.log('общий обработчик ошибок:');
{
  const app = Fastify({ logger: false });
  installErrorHandler(app);
  app.get('/boom', async () => { throw new Error('Invalid `prisma.client.findFirst()` invocation in /srv/app/server.ts: Unknown field'); });
  app.get('/bad', async () => { const e = new Error('слишком большое тело') as Error & { statusCode: number }; e.statusCode = 413; throw e; });
  app.get('/limit', async () => { const e = new Error('Rate limit exceeded') as Error & { statusCode: number }; e.statusCode = 429; throw e; });
  const boom = await app.inject({ url: '/boom' });
  expect('500 остаётся 500', boom.statusCode, 500);
  expect('внутренностей Prisma наружу нет', /prisma|\/srv|Unknown field/.test(boom.body), false);
  expect('формат прежний: приложение читает его как HTTP_500', [boom.json().statusCode, typeof boom.json().error], [500, 'string']);
  const bad = await app.inject({ url: '/bad' });
  expect('413 — с понятным текстом', [bad.statusCode, bad.json().message], [413, 'слишком большое тело']);
  expect('429 не превращается в 500', (await app.inject({ url: '/limit' })).statusCode, 429);
  await app.close();
}

console.log('лимит загрузок:');
{
  const lim = new UploadLimiter();
  const t0 = Date.UTC(2026, 10, 4, 10);
  const ten = Array.from({ length: 10 }, (_, i) => lim.take('u1', t0 + i));
  expect('10 в минуту проходят', ten.every((r) => r === null), true);
  expect('11-я — нет', lim.take('u1', t0 + 20), 'minute');
  expect('у другого человека свой счёт', lim.take('u2', t0 + 20), null);
  expect('через минуту снова можно', lim.take('u1', t0 + 61_000), null);
  const count = new UploadLimiter();
  let refused: string | null = null;
  let done = 0;
  for (let i = 0; i < 400 && !refused; i += 1) {
    refused = count.take('u', t0 + i * 61_000);
    if (!refused) done += 1;
  }
  expect('суточная квота по числу файлов', [refused, done], ['day', UploadLimiter.DAY_FILES]);
  const bytes = new UploadLimiter();
  expect('объём ещё не исчерпан', bytes.take('v', t0), null);
  bytes.addBytes('v', UploadLimiter.DAY_BYTES, t0);
  expect('суточная квота по объёму', bytes.take('v', t0 + 61_000), 'day');
  expect('на следующий день снова можно', bytes.take('v', t0 + 25 * 3600_000), null);
}

console.log('коды входа на сайт:');
{
  for (const code of ['4821', '1000', '9999']) {
    const c = loginCodeChoices(code);
    expect(`три разных для ${code}, верный среди них`, [c.length, new Set(c).size, c.includes(code), c.every((x) => /^\d{4}$/.test(x))], [3, 3, true, true]);
  }
  const places = new Set<number>();
  for (let i = 0; i < 200; i += 1) places.add(loginCodeChoices('4821').indexOf('4821'));
  expect('верный не всегда на одном месте', places.size, 3);
  expect('кнопка влезает в callback_data Telegram', Buffer.byteLength(`wl:${'x'.repeat(16)}:4821`) <= 64, true);
}

console.log('версия приглашения:');
{
  const coach = '3f2b8c1e-9d4a-4e6b-8a7c-1234567890ab';
  const v0 = makeShortCode('inv', coach);
  const v1 = makeShortCode('inv', coach, 1);
  expect('разосланная раньше ссылка — та же и при версии 0', v0, makeShortCode('inv', coach, 0));
  expect('сменили — ссылка другая', v0 === v1, false);
  expect('новая в лимите Telegram (64)', v1.length <= 64, true);
  const r0 = readVersionedCode('inv', v0);
  const r1 = readVersionedCode('inv', v1);
  expect('из кода читается тренер', [r0?.id, r1?.id], [coach, coach]);
  expect('старая подходит только к версии 0', [r0?.signedFor(0), r0?.signedFor(1)], [true, false]);
  expect('новая подходит только к версии 1', [r1?.signedFor(0), r1?.signedFor(1)], [false, true]);
  expect('подделка не подходит ни к чему', readVersionedCode('inv', `${v0.slice(0, -3)}abc`)?.signedFor(0), false);
  expect('длинный старый формат сюда не идёт', readVersionedCode('inv', 'inv_abc.def'), null);
  const ref = makeShortCode('ref', coach);
  expect('реферальные коды работают как раньше', readShortCode('ref', ref), coach);
  const card = makeClientInviteCode(coach);
  expect('код карточки работает как раньше', readClientInviteCode(card), coach);
  expect('подтверждение перехода влезает в callback_data', [Buffer.byteLength(`cs:${v1}:y`) <= 64, Buffer.byteLength(`cs:${card}:y`) <= 64], [true, true]);
}

console.log('конфиг nginx:');
{
  const conf = fs.readFileSync(fileURLToPath(new URL('../../../deploy/timeweb/nginx-setly.conf', import.meta.url)), 'utf8');
  const active = conf.split('\n').filter((l) => !l.trim().startsWith('#')).join('\n');
  expect('HSTS, nosniff, Referrer-Policy', [/add_header Strict-Transport-Security/.test(active), /add_header X-Content-Type-Options/.test(active), /add_header Referrer-Policy/.test(active)], [true, true, true]);
  expect('frame-ancestors и наблюдение CSP', [/frame-ancestors[^\n]*web\.telegram\.org/.test(active), /Content-Security-Policy-Report-Only/.test(active)], [true, true]);
  expect('те же значения, что ставит сервер', [active.includes(`"${FRAME_ANCESTORS}"`), active.includes(`"${CSP_REPORT_ONLY}"`)], [true, true]);
  expect('X-Frame-Options нет', /X-Frame-Options/i.test(active), false);
  expect('будильник закрыт снаружи и в рабочем, и в тестовом', (active.match(/location = \/api\/cron\/tick \{ deny all; \}/g) ?? []).length, 2);
  expect('  …и без /api', (active.match(/location = \/cron\/tick \{ deny all; \}/g) ?? []).length, 2);
}

console.log('имена в подписях статистики:');
{
  const { rememberPeople, scrubPeople } = await import('../../web/src/lib/privateNames.js');
  rememberPeople({ items: [{ id: 'c1', fullName: 'Анна Соколова' }, { clientName: 'Михаил Орлов' }], coachName: 'Илья' });
  rememberPeople([{ displayName: 'Тренер' }, { fullName: 'Клиент' }]);
  expect('полное имя', scrubPeople('Анна Соколова'), 'имя');
  expect('только имя', scrubPeople('Анна'), 'имя');
  expect('имя в падеже внутри подписи', scrubPeople('Записать Анну'), 'Записать имя');
  expect('фамилия', scrubPeople('Соколовой'), 'имя');
  expect('незнакомое «Имя Ф.» из расписания', scrubPeople('Пётр К.'), 'имя');
  expect('незнакомое имя с фамилией', scrubPeople('Начать Пётр Кузнецов'), 'имя');
  expect('подпись кнопки не трогаем', scrubPeople('Начать тренировку'), 'Начать тренировку');
  expect('слова «Тренер» и «Клиент» — не имена', scrubPeople('Тренировка · Клиенты'), 'Тренировка · Клиенты');
  expect('похожее слово с заглавной остаётся', scrubPeople('Аннотация'), 'Аннотация');
  expect('латиница не считается именем', scrubPeople('Setly Pro'), 'Setly Pro');
}

console.log(failed === 0 ? '\nВсё сошлось.' : `\nНе сошлось: ${failed}`);
process.exit(failed === 0 ? 0 : 1);
