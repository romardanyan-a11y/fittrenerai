import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { prisma } from '@fit/db';
import { ok, fail, ctx } from './http.js';

/**
 * Telegram bot channel (ADR-001): login/notifications/deeplinks only — no business logic.
 * Deep links are HMAC-signed and validated server-side (never trust startapp param, ADR-005).
 */

const BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN ?? '';
const BOT_USERNAME = process.env.TELEGRAM_BOT_USERNAME ?? 'FitTrenerAIbot';
// A well-known fallback secret in production would let anyone forge invites — refuse to boot.
if (process.env.NODE_ENV === 'production' && !process.env.INVITE_SECRET) {
  throw new Error('INVITE_SECRET must be set in production');
}
const SECRET = process.env.INVITE_SECRET ?? 'dev-invite-secret';

const b64url = (b: Buffer) => b.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

export function makeInviteCode(tenantId: string, coachId: string): string {
  const payload = `${tenantId}:${coachId}`;
  const sig = crypto.createHmac('sha256', SECRET).update(payload).digest();
  return `inv_${b64url(Buffer.from(payload))}.${b64url(sig).slice(0, 16)}`;
}

export function verifyInviteCode(code: string): { tenantId: string; coachId: string } | null {
  if (!code.startsWith('inv_')) return null;
  const body = code.slice(4);
  const [dataB64, sig] = body.split('.');
  if (!dataB64 || !sig) return null;
  let payload: string;
  try {
    payload = Buffer.from(dataB64.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
  } catch {
    return null;
  }
  const expected = b64url(crypto.createHmac('sha256', SECRET).update(payload).digest()).slice(0, 16);
  if (expected !== sig) return null;
  const [tenantId, coachId] = payload.split(':');
  if (!tenantId || !coachId) return null;
  return { tenantId, coachId };
}

export async function tgCall(method: string, body: Record<string, unknown>) {
  if (!BOT_TOKEN) return { ok: false, skipped: true };
  const res = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return res.json();
}

export function registerTelegram(app: FastifyInstance) {
  // Create an invite deeplink for the current coach's tenant (backs InvitePanel)
  app.get('/telegram/invite', async (req) => {
    const c = await ctx(req);
    if (!c) return fail('AUTH_REQUIRED', 'login');
    const coach = await prisma.coachProfile.findFirst({ where: { tenantId: c.tenantId } });
    const code = makeInviteCode(c.tenantId, coach?.id ?? c.userId);
    return ok({
      code,
      deeplink: `https://t.me/${BOT_USERNAME}?start=${code}`,
      miniAppLink: `https://t.me/${BOT_USERNAME}/app?startapp=${code}`,
    });
  });

  // Bot webhook — handle /start with invite, and successful payments
  app.post('/telegram/webhook', async (req) => {
    const update = (req.body ?? {}) as {
      message?: { chat?: { id: number }; from?: { id: number; first_name?: string }; text?: string; successful_payment?: unknown };
    };
    const msg = update.message;
    if (msg?.text?.startsWith('/start')) {
      const param = msg.text.split(' ')[1] ?? '';
      const invite = param ? verifyInviteCode(param) : null;
      if (invite) {
        const tenant = await prisma.tenant.findUnique({ where: { id: invite.tenantId } });
        if (tenant) {
          // create/ensure invited client membership for this telegram user
          await tgCall('sendMessage', {
            chat_id: msg.chat?.id,
            text: `Вас пригласил тренер (${tenant.name}). Откройте приложение, чтобы начать 💪`,
            reply_markup: {
              inline_keyboard: [[{ text: '▶ Открыть FitTrenerAI', web_app: { url: `${process.env.APP_URL ?? 'http://localhost:5173'}/me` } }]],
            },
          });
          return ok({ handled: 'invite' });
        }
      }
      await tgCall('sendMessage', {
        chat_id: msg.chat?.id,
        text: 'Добро пожаловать в FitTrenerAI! Откройте приложение из меню бота.',
      });
      return ok({ handled: 'start' });
    }
    if (msg?.successful_payment) {
      app.log.info({ payment: msg.successful_payment }, 'telegram successful_payment');
      return ok({ handled: 'payment' });
    }
    return ok({ handled: 'ignored' });
  });

  // Send a notification to a user (internal/job-triggered, e.g. "тренировка готова")
  app.post('/telegram/send-notification', async (req) => {
    const c = await ctx(req);
    if (!c) return fail('AUTH_REQUIRED', 'login');
    const { telegramUserId, text } = (req.body ?? {}) as { telegramUserId?: string; text?: string };
    if (!telegramUserId || !text || text.length > 2000) return fail('BAD_REQUEST', 'telegramUserId and text (≤2000) required');
    // only allow messaging members of THIS tenant (otherwise: authenticated spam relay)
    const target = await prisma.user.findUnique({ where: { telegramUserId } });
    const member = target
      ? await prisma.tenantMembership.findFirst({ where: { userId: target.id, tenantId: c.tenantId } })
      : null;
    if (!member) return fail('FORBIDDEN', 'recipient is not a member of your tenant');
    const result = await tgCall('sendMessage', { chat_id: telegramUserId, text });
    return ok({ sent: !('skipped' in (result as object)), result });
  });
}
