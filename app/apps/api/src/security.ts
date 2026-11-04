import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';

/**
 * Чистые правила защиты (аудит 03.11.2026). Без базы и бота — проверяются scripts/check-security.ts.
 */

/** Сравнить секреты за постоянное время: через хеши, чтобы и длина не утекала. */
export function safeEqual(a: string, b: string): boolean {
  const left = crypto.createHash('sha256').update(a).digest();
  const right = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(left, right);
}

export const sha256Hex = (s: string): string => crypto.createHash('sha256').update(s).digest('hex');

/**
 * Пускать ли запрос на вебхук Telegram. В production секрет нужен всегда: он детерминированный
 * и известен до регистрации, а раньше до успешного setWebhook (и навсегда, если тот не удался)
 * «/start» от чужого имени проходил без него. В разработке — только после своей регистрации.
 */
export function webhookAllowed(o: { production: boolean; registered: boolean; expected: string; got: unknown }): boolean {
  if (!o.production && !o.registered) return true;
  return typeof o.got === 'string' && safeEqual(o.got, o.expected);
}

/**
 * Кому верить в X-Forwarded-For. Fastify 5.12 перестал понимать число прокси: оно не проверяет, кто
 * подключился, и прямой запрос подделывал бы адрес. TRUST_PROXY=1 теперь значит «свой прокси на этой
 * машине или во внутренней сети» (nginx, Caddy в docker); прямой запрос из интернета свой адрес не
 * подменит. Другое значение — явный список адресов и подсетей через запятую.
 */
export function trustProxyOption(env: string | undefined): string | false {
  const v = env?.trim();
  if (!v || v === '0') return false;
  return Number(v) > 0 ? 'loopback,linklocal,uniquelocal' : v;
}

/** Где можно встроить приложение: мини-приложение Telegram открывается внутри web.telegram.org. */
export const FRAME_ANCESTORS = "frame-ancestors 'self' https://web.telegram.org https://*.telegram.org https://t.me";

/**
 * Наблюдение за CSP: браузер только пишет нарушения, ничего не блокирует. В боевой режим — после
 * проверки на настоящем Telegram (спецификация). 'unsafe-inline' у скриптов — из-за инлайн-скрипта
 * в index.html: перед включением заменить на его hash. https: у картинок, видео и запросов — зеркало
 * на Cloudflare и запасной путь (lib/paths.ts) ходят на другой адрес.
 */
export const CSP_REPORT_ONLY = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' https://telegram.org",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https:",
  "media-src 'self' blob: https:",
  "font-src 'self' data:",
  "connect-src 'self' https:",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
].join('; ');

/**
 * Заголовки всем ответам. X-Frame-Options нет намеренно: он закрыл бы приложение внутри Telegram.
 * Cross-Origin-Resource-Policy тоже нет: картинки /media грузит страница зеркала с другого адреса.
 * Свой CSP ручки (рисунки SVG в exmedia.ts) не затираем.
 */
export function installSecurityHeaders(app: FastifyInstance, o: { production: boolean }) {
  app.addHook('onSend', async (_req, reply, payload) => {
    if (o.production) reply.header('Strict-Transport-Security', 'max-age=31536000');
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Referrer-Policy', 'strict-origin-when-cross-origin');
    if (!reply.hasHeader('Content-Security-Policy')) reply.header('Content-Security-Policy', FRAME_ANCESTORS);
    reply.header('Content-Security-Policy-Report-Only', CSP_REPORT_ONLY);
    return payload;
  });
}

/**
 * Сбой сервера — без внутренностей: у Prisma в сообщении пути к файлам и имена полей. Формат тот
 * же, что у Fastify: приложение читает его как HTTP_500 и повторяет запрос. Сообщения 4xx (лимит
 * запросов, слишком большое тело) остаются: они для человека. Подробности — в журнале и чате тревог.
 */
export function installErrorHandler(app: FastifyInstance) {
  app.setErrorHandler((error: Error & { statusCode?: number }, req, reply) => {
    const status = error.statusCode ?? 500;
    if (status < 500) return reply.send(error);
    req.log.error({ err: error }, 'request failed');
    return reply.code(status).send({ statusCode: status, error: 'Internal Server Error', message: 'Ошибка сервера' });
  });
}

/**
 * Загрузки на человека: без этого один аккаунт наполнял бы диск сервера (рядом база и второй
 * проект). Счёт в памяти процесса: после перезапуска начинается заново, зато база не нужна на
 * каждую загрузку, а простоя выкладки на заполнение диска не хватит.
 */
export class UploadLimiter {
  static readonly PER_MINUTE = 10;
  static readonly DAY_FILES = 200;
  static readonly DAY_BYTES = 500 * 1024 * 1024;

  private readonly people = new Map<string, { recent: number[]; day: number; files: number; bytes: number }>();

  private entry(userId: string, now: number) {
    const day = Math.floor(now / 86_400_000);
    let e = this.people.get(userId);
    if (!e || e.day !== day) {
      if (this.people.size > 10_000) this.people.clear(); // страховка от разрастания
      e = { recent: e?.recent ?? [], day, files: 0, bytes: 0 };
      this.people.set(userId, e);
    }
    e.recent = e.recent.filter((t) => now - t < 60_000);
    return e;
  }

  /** Можно ли загрузить ещё файл: null — да (и он посчитан), иначе какой лимит кончился. */
  take(userId: string, now = Date.now()): 'minute' | 'day' | null {
    const e = this.entry(userId, now);
    if (e.files >= UploadLimiter.DAY_FILES || e.bytes >= UploadLimiter.DAY_BYTES) return 'day';
    if (e.recent.length >= UploadLimiter.PER_MINUTE) return 'minute';
    e.recent.push(now);
    e.files += 1;
    return null;
  }

  addBytes(userId: string, bytes: number, now = Date.now()) {
    this.entry(userId, now).bytes += bytes;
  }
}

/**
 * Три кода на кнопках входа на сайт: верный и два случайных, вперемешку. Человек выбирает тот, что
 * видит на экране сайта. Без этого можно было прислать чужому свою ссылку входа, и он одним нажатием
 * «Войти» отдавал бы сессию браузеру злоумышленника: код только показывался, сверять его было не нужно.
 */
export function loginCodeChoices(code: string): string[] {
  const all = new Set([code]);
  while (all.size < 3) all.add(String(crypto.randomInt(1000, 10000)));
  const out = [...all];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = crypto.randomInt(i + 1);
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}
