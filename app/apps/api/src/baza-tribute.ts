import { createHmac, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance } from 'fastify';

/**
 * Tribute сам сообщает об оплате: «Система жима» приходит человеку сразу, а не когда Рома проверит платёж.
 *
 * Рома один раз шлёт боту «/tribute_key <ключ>» (Tribute → ⋯ → Настройки → API-ключи) и вставляет там же адрес
 * уведомлений (tributeWebhookUrl). Подпись — HMAC-SHA256 тела запроса ключом, заголовок trbt-signature.
 * Одно событие может прийти несколько раз (до 9 попыток за сутки), отвечать надо за 10 секунд.
 * https://wiki.tribute.tg/for-content-creators/api-documentation/webhooks
 */
const PATH = '/billing/webhooks/tribute';

export const tributeWebhookUrl = () =>
  (process.env.TELEGRAM_WEBHOOK_URL ?? 'https://setlyfit.ru/api/telegram/webhook').replace(/\/telegram\/webhook\/?$/, '') + PATH;

export function tributeSigned(raw: Buffer, signature: unknown, key: string): boolean {
  if (typeof signature !== 'string') return false;
  // в документации не сказано, hex это или base64: принимаем оба вида
  const got = Buffer.from(signature, /^[0-9a-f]{64}$/i.test(signature) ? 'hex' : 'base64');
  const want = createHmac('sha256', key).update(raw).digest();
  return got.length === want.length && timingSafeEqual(got, want);
}

/** Код товара из ссылки: t.me/tribute/app?startapp=pf6 и web.tribute.tg/p/f6 — один и тот же товар f6. */
export function tributeCode(link: string): string | null {
  try {
    const url = new URL(link);
    return /^p(\w+)$/.exec(url.searchParams.get('startapp') ?? '')?.[1] ?? /\/p\/(\w+)\/?$/.exec(url.pathname)?.[1] ?? null;
  } catch {
    return null;
  }
}

export interface TributeProduct { id: number; name: string; amount: number; currency: string; link?: string; webLink?: string }

/** Товары автора. 'denied' — ключ не подошёл, null — Tribute не ответил. */
export async function tributeProducts(key: string): Promise<TributeProduct[] | 'denied' | null> {
  const res = await fetch('https://tribute.tg/api/v1/products?size=100', { headers: { 'Api-Key': key }, signal: AbortSignal.timeout(7_000) }).catch(() => null);
  if (!res) return null;
  if (res.status === 401 || res.status === 403) return 'denied';
  if (!res.ok) return null;
  const body = (await res.json().catch(() => null)) as { rows?: TributeProduct[] } | null;
  return body?.rows ?? null;
}

export interface TributePurchase { product_id?: number; product_name?: string; telegram_user_id?: number; purchase_id?: number }

export function registerTribute(app: FastifyInstance): void {
  // подпись считают по телу байт в байт, поэтому здесь свой разбор JSON
  void app.register(async (scope) => {
    scope.removeContentTypeParser('application/json');
    scope.addContentTypeParser('application/json', { parseAs: 'buffer', bodyLimit: 65_536 }, (_req, body, done) => done(null, body));
    scope.post(PATH, async (req, reply) => {
      const { onTributePurchase, onTributeRefund, tributeKey, tributeSeen } = await import('./baza-shop.js');
      const key = await tributeKey();
      const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      if (!key || !tributeSigned(raw, req.headers['trbt-signature'], key)) return reply.code(401).send({ error: 'bad signature' });
      let event: { name?: string; payload?: TributePurchase };
      try { event = JSON.parse(raw.toString('utf8')) as typeof event; } catch { return reply.code(400).send({ error: 'bad json' }); }
      await tributeSeen();
      if (event.name === 'new_digital_product' && event.payload) await onTributePurchase(event.payload);
      if (event.name === 'digital_product_refunded' && event.payload) await onTributeRefund(event.payload);
      return { status: 'ok' };
    });
  });
}
