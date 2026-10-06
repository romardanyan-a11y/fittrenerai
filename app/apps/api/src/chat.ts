import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { prisma } from '@fit/db';
import { ok, fail, ctx, canAccessClient, ownClientId } from './http.js';
import { SELF_TENANT } from '@fit/shared';
import { tgCall, openAppKeyboard, onBotText } from './telegram-bot.js';

/**
 * Переписка клиента с тренером (по «Роме» владельца, 06.10.2026: «отдельный чат с
 * тренером»). Раньше тренер писал клиенту из заметок, а ответить клиент мог только в
 * Telegram. Теперь — одна лента: пишут обе стороны, каждое сообщение бот присылает
 * другой стороне с кнопкой «Открыть переписку», непрочитанное видно точкой. Ответить можно
 * и прямо в Telegram — свайпом по сообщению бота: ответ ляжет в ту же переписку.
 */

const chatDto = (m: { id: string; author: string; text: string; createdAt: Date; readAt: Date | null }, viewer: 'coach' | 'client') => ({
  id: m.id,
  author: m.author as 'coach' | 'client',
  text: m.text,
  at: m.createdAt.toISOString(),
  mine: m.author === viewer,
  read: m.readAt != null,
});

const viewerOf = (role: string): 'coach' | 'client' => (role === 'client' ? 'client' : 'coach');

const threadSelect = {
  id: true, tenantId: true, fullName: true,
  user: { select: { telegramUserId: true } },
  coach: { select: { user: { select: { displayName: true, telegramUserId: true } } } },
} as const;
type Thread = { id: string; tenantId: string; fullName: string; user: { telegramUserId: string | null } | null; coach: { user: { displayName: string | null; telegramUserId: string | null } | null } | null };

/**
 * Копия сообщения другой стороне в Telegram — в приложение заходят не каждый час. Запоминаем,
 * какое это сообщение в Telegram: ответ на него (свайп влево) придёт в эту же переписку.
 */
async function deliver(m: { id: string; author: string; text: string }, t: Thread): Promise<boolean> {
  const fromCoach = m.author === 'coach';
  const to = fromCoach ? t.user?.telegramUserId : t.coach?.user?.telegramUserId;
  if (!to) return false;
  const name = fromCoach ? t.coach?.user?.displayName ?? 'Тренер' : t.fullName;
  try {
    const res = await tgCall('sendMessage', {
      chat_id: to,
      text: `💬 ${name}:\n\n${m.text}\n\n↩️ Можно ответить прямо здесь — свайпом по сообщению`,
      reply_markup: openAppKeyboard('Открыть переписку', fromCoach ? '/me?chat=1' : `/clients/${t.id}?tab=notes`),
    }) as { ok?: boolean; skipped?: boolean; result?: { message_id?: number } };
    if (res.ok && res.result?.message_id) {
      await prisma.chatMessage.update({ where: { id: m.id }, data: { tgChatId: String(to), tgMessageId: res.result.message_id } }).catch(() => undefined);
    }
    return res.ok === true && !res.skipped;
  } catch {
    // сообщение уже в переписке — увидят в приложении
    return false;
  }
}

/**
 * Сообщение тренера из заметки «Сообщение клиенту» (features.ts): в переписку и копией в
 * Telegram — как из чата, чтобы ответ клиента свайпом лёг в ту же переписку. true — дошло.
 */
export async function sendCoachChatMessage(tenantId: string, clientId: string, text: string): Promise<boolean> {
  const thread = await prisma.client.findFirst({ where: { id: clientId, tenantId }, select: threadSelect });
  if (!thread) return false;
  const m = await prisma.chatMessage.create({ data: { tenantId, clientId, author: 'coach', text } });
  return deliver(m, thread);
}

/**
 * Текст боту: ответ на «💬 …» — в ту же переписку (тренеру и клиенту); просто текст от клиента
 * тренера — тренеру. Остальное (занимающиеся сами, тренер без ответа на сообщение) — не наше.
 */
async function fromTelegram(tm: { message_id: number; chat: { id: number }; from: { id: number }; text: string; replyTo: number | null }): Promise<boolean> {
  const tgId = String(tm.from.id);
  const text = tm.text.trim().slice(0, 2000);
  if (!text) return false;
  let target: { clientId: string; author: 'coach' | 'client' } | null = null;
  if (tm.replyTo) {
    // искали по чату и номеру сообщения: ответить на чужую копию нельзя — она в чужом чате
    const orig = await prisma.chatMessage.findFirst({ where: { tgChatId: String(tm.chat.id), tgMessageId: tm.replyTo }, select: { clientId: true, author: true } });
    if (orig) target = { clientId: orig.clientId, author: orig.author === 'coach' ? 'client' : 'coach' };
  }
  if (!target) {
    // клиент живого тренера (не сам себе тренер): последняя его карточка
    const own = await prisma.client.findFirst({
      where: { user: { telegramUserId: tgId }, tenant: { type: { not: SELF_TENANT } }, NOT: { coach: { user: { telegramUserId: tgId } } } },
      orderBy: { updatedAt: 'desc' },
      select: { id: true },
    });
    if (own) target = { clientId: own.id, author: 'client' };
  }
  if (!target) return false;
  const thread = await prisma.client.findUnique({ where: { id: target.clientId }, select: threadSelect });
  if (!thread) return false;
  // писать может только сама сторона переписки
  const side = target.author === 'client' ? thread.user?.telegramUserId : thread.coach?.user?.telegramUserId;
  if (side !== tgId) return false;
  // поток из Telegram — тот же предел, что в приложении: 30 в минуту
  const recent = await prisma.chatMessage.count({ where: { clientId: thread.id, author: target.author, createdAt: { gte: new Date(Date.now() - 60_000) } } });
  if (recent >= 30) return true;
  const m = await prisma.chatMessage.create({ data: { tenantId: thread.tenantId, clientId: thread.id, author: target.author, text } });
  await deliver(m, thread);
  // отметка «доставлено» — реакцией на сообщение человека, без лишнего текста в чате
  await tgCall('setMessageReaction', { chat_id: tm.chat.id, message_id: tm.message_id, reaction: [{ type: 'emoji', emoji: '👍' }] }).catch(() => undefined);
  return true;
}

export function registerChat(app: FastifyInstance) {
  onBotText(fromTelegram);

  app.get('/clients/:id/chat', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    const { id } = req.params as { id: string };
    if (!(await canAccessClient(c, id))) return fail('FORBIDDEN', 'нет доступа к другому клиенту');
    const client = await prisma.client.findFirst({ where: { id, tenantId: c.tenantId }, select: { id: true } });
    if (!client) return fail('CLIENT_NOT_FOUND', 'not found');
    const viewer = viewerOf(c.role);
    const rows = (await prisma.chatMessage.findMany({
      where: { tenantId: c.tenantId, clientId: id }, orderBy: { createdAt: 'desc' }, take: 200,
    })).reverse();
    // открыл переписку — сообщения другой стороны прочитаны
    const other = viewer === 'coach' ? 'client' : 'coach';
    await prisma.chatMessage.updateMany({ where: { tenantId: c.tenantId, clientId: id, author: other, readAt: null }, data: { readAt: new Date() } });
    return ok({ messages: rows.map((m) => chatDto(m, viewer)) });
  });

  app.post('/clients/:id/chat', { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    const { id } = req.params as { id: string };
    const body = z.object({ text: z.string().trim().min(1).max(2000) }).safeParse(req.body ?? {});
    if (!body.success) return fail('BAD_REQUEST', 'Напиши сообщение — до 2000 знаков');
    if (!(await canAccessClient(c, id))) return fail('FORBIDDEN', 'нет доступа к другому клиенту');
    const client = await prisma.client.findFirst({ where: { id, tenantId: c.tenantId }, select: threadSelect });
    if (!client) return fail('CLIENT_NOT_FOUND', 'not found');
    const viewer = viewerOf(c.role);
    const m = await prisma.chatMessage.create({ data: { tenantId: c.tenantId, clientId: id, author: viewer, text: body.data.text } });
    const delivered = await deliver(m, client);
    return ok({ message: chatDto(m, viewer), delivered });
  });

  // непрочитанное: клиенту — от тренера; тренеру — по каждому клиенту
  app.get('/chat/unread', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    const viewer = viewerOf(c.role);
    const other = viewer === 'coach' ? 'client' : 'coach';
    // клиенту — только своя переписка (в тенанте тренера много клиентов)
    const own = viewer === 'client' ? await ownClientId(c) : null;
    if (viewer === 'client' && !own) return ok({ total: 0, byClient: {} });
    const rows = await prisma.chatMessage.groupBy({
      by: ['clientId'],
      where: { tenantId: c.tenantId, author: other, readAt: null, ...(own ? { clientId: own } : {}) },
      _count: { _all: true },
    });
    const byClient = Object.fromEntries(rows.map((r) => [r.clientId, r._count._all]));
    // клиенту — последнее сообщение тренера для карточки на главной (прочитанным не отмечаем)
    const last = own
      ? await prisma.chatMessage.findFirst({ where: { tenantId: c.tenantId, clientId: own, author: 'coach' }, orderBy: { createdAt: 'desc' } })
      : null;
    return ok({ total: rows.reduce((n, r) => n + r._count._all, 0), byClient, last: last ? chatDto(last, viewer) : null });
  });
}
