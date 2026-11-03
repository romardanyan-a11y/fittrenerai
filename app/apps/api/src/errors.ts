import crypto from 'node:crypto';
import { pluralRu } from '@fit/domain';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { prisma } from '@fit/db';
import { ok, fail, ctx } from './http.js';
import { tgCall } from './telegram-bot.js';

/**
 * Ошибки с телефонов пользователей и падения API.
 *
 * Зачем: у пользователя нет консоли разработчика, а воспроизвести его iPhone и его
 * сеть мы не можем. Сбой, который валит приложение у части людей (как регулярка,
 * которую не понимал Safari до 16.4), без этого не виден вообще — о нём узнаёшь,
 * когда человек уже ушёл.
 *
 * Одинаковые ошибки склеиваются по отпечатку (сообщение + верхние строки стека без
 * хешей сборки), у отпечатка — счётчик. В Telegram (ALERT_TELEGRAM_CHAT_ID) приходит
 * сообщение о новой ошибке и на 10-м, 100-м, 1000-м повторе — масштаб видно, спама нет.
 */

const ALERT_CHAT = process.env.ALERT_TELEGRAM_CHAT_ID || '';
const ALERT_AT = new Set([1, 10, 100, 1000, 10_000]);

const ReportSchema = z.object({
  kind: z.enum(['boot', 'error', 'rejection', 'react']),
  message: z.string().min(1).max(1000),
  stack: z.string().max(6000).optional(),
  url: z.string().max(500).optional(),
  build: z.string().max(60).optional(),
});

/** Хеши сборки, номера строк и query меняются от выкладки к выкладке — в отпечаток не идут. */
function normalize(s: string): string {
  return s
    .replace(/-[A-Za-z0-9_]{8}\.js/g, '.js')
    .replace(/\?[^\s)]*/g, '')
    .replace(/:\d+:\d+/g, '')
    .replace(/\b[0-9a-f]{8}-[0-9a-f-]{27}\b/gi, '<id>')
    .replace(/\d+/g, '#')
    .trim();
}

export function errorFingerprint(kind: string, message: string, stack?: string | null): string {
  const frames = (stack ?? '').split('\n').map((l) => l.trim()).filter((l) => l && l !== message).slice(0, 2);
  return crypto.createHash('sha1').update([kind, normalize(message), ...frames.map(normalize)].join('|')).digest('hex');
}

const clip = (s: string | null | undefined, n: number) => (s ? (s.length > n ? `${s.slice(0, n)}…` : s) : null);

/** Записать ошибку и, если пора, сообщить в Telegram. Никогда не бросает. */
export async function recordError(e: {
  kind: string;
  message: string;
  stack?: string | null;
  url?: string | null;
  userAgent?: string | null;
  build?: string | null;
  userId?: string | null;
  /** false — только запись: без входа кто угодно слал бы сообщения в чат тревог, меняя текст ошибки */
  alert?: boolean;
}): Promise<number | null> {
  try {
    const fingerprint = errorFingerprint(e.kind, e.message, e.stack);
    const row = await prisma.clientError.upsert({
      where: { fingerprint },
      create: {
        fingerprint, kind: e.kind, message: clip(e.message, 1000)!, stack: clip(e.stack, 6000),
        url: clip(e.url, 500), userAgent: clip(e.userAgent, 300), build: clip(e.build, 60), userId: e.userId ?? null,
      },
      update: {
        count: { increment: 1 }, lastSeenAt: new Date(),
        url: clip(e.url, 500), userAgent: clip(e.userAgent, 300), build: clip(e.build, 60), userId: e.userId ?? undefined,
      },
      select: { count: true },
    });
    if (e.alert !== false && ALERT_CHAT && ALERT_AT.has(row.count)) {
      const where = e.kind === 'server' ? 'API' : 'приложении';
      const text = [
        `⚠️ Ошибка в ${where}${row.count > 1 ? ` — уже ${pluralRu(row.count, 'раз', 'раза', 'раз')}` : ' (новая)'}`,
        '',
        clip(e.message, 400),
        e.url ? `\n${clip(e.url, 200)}` : '',
        e.userAgent ? `\n${clip(e.userAgent, 160)}` : '',
        e.build ? `\nсборка ${e.build}` : '',
        e.stack ? `\n\n${clip(e.stack.split('\n').slice(0, 4).join('\n'), 600)}` : '',
      ].join('');
      await tgCall('sendMessage', { chat_id: ALERT_CHAT, text, disable_web_page_preview: true }).catch(() => undefined);
    }
    return row.count;
  } catch (err) {
    console.error('[errors] recordError failed:', err instanceof Error ? err.message : err);
    return null;
  }
}

export function registerErrors(app: FastifyInstance) {
  // отчёт с телефона: без входа (приложение могло упасть до авторизации), но с жёстким
  // лимитом и маленьким телом — это открытая ручка
  app.post('/client-errors', { bodyLimit: 16 * 1024, config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (req) => {
    const r = ReportSchema.safeParse(req.body ?? {});
    if (!r.success) return fail('BAD_REQUEST', 'Некорректные данные запроса');
    const c = await ctx(req).catch(() => null);
    await recordError({
      ...r.data,
      userAgent: String(req.headers['user-agent'] ?? '').slice(0, 300),
      userId: c?.userId ?? null,
      alert: Boolean(c),
    });
    return ok({ ok: true });
  });

  // падения самого API (5xx) — туда же: это тоже «у пользователя не работает»
  app.addHook('onError', async (req, _reply, error) => {
    const status = (error as { statusCode?: number }).statusCode ?? 500;
    if (status < 500) return;
    await recordError({
      kind: 'server',
      message: error.message || String(error),
      stack: error.stack ?? null,
      url: `${req.method} ${req.routeOptions?.url ?? req.url.split('?')[0]}`,
      userAgent: String(req.headers['user-agent'] ?? '').slice(0, 300),
    });
  });
}
