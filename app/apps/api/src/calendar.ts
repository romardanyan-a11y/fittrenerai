import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { prisma } from '@fit/db';
import { ok, fail, ctx } from './http.js';
import { appUrl } from './telegram-bot.js';
import { NOT_SELF_PROGRAM } from './program-schedule.js';
import { APP_NAME } from '@fit/shared';

/**
 * Расписание тренера в Google/Apple Календаре — подпиской по ссылке.
 *
 * Тренеры живут в календаре телефона: там личные дела, там и тренировки.
 * Ссылка вида …/api/calendar/<userId>.<подпись>.ics отдаёт файл iCalendar;
 * календарь сам перечитывает его раз в несколько часов, так что новые записи
 * и переносы доезжают без действий тренера.
 *
 * Ссылка без логина (календари не умеют авторизацию), поэтому она подписана
 * HMAC: угадать чужую нельзя. Кто получил ссылку — видит расписание, как
 * с любым «секретным адресом» календаря Google.
 */

const SECRET = process.env.INVITE_SECRET ?? 'dev-invite-secret';
const b64url = (b: Buffer) => b.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const sign = (userId: string) => b64url(crypto.createHmac('sha256', SECRET).update(`calendar:${userId}`).digest()).slice(0, 24);

export function calendarToken(userId: string): string {
  return `${userId}.${sign(userId)}`;
}

export function verifyCalendarToken(token: string): string | null {
  const dot = token.lastIndexOf('.');
  if (dot <= 0) return null;
  const userId = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  const expected = sign(userId);
  if (sig.length !== expected.length) return null;
  return crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected)) ? userId : null;
}

/** Экранирование текста по RFC 5545: запятая, точка с запятой, обратный слэш, перевод строки. */
const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');

/** Строки длиннее 75 байт переносятся (RFC 5545) — по байтам UTF-8, не разрывая символ. */
function fold(line: string): string {
  const out: string[] = [];
  let cur = '';
  let bytes = 0;
  for (const ch of line) {
    const b = Buffer.byteLength(ch);
    if (bytes + b > (out.length ? 74 : 75)) {
      out.push(cur);
      cur = '';
      bytes = 0;
    }
    cur += ch;
    bytes += b;
  }
  out.push(cur);
  return out.join('\r\n ');
}

const stamp = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');

/** Длительность события: в базе её нет, берём типичный час. */
const SESSION_MINUTES = 60;

export function buildCalendar(
  events: Array<{ id: string; start: Date; clientName: string; title: string | null; status: string; clientResponse: string | null; updatedAt: Date }>,
  now = new Date(),
): string {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    `PRODID:-//${APP_NAME}//Schedule//RU`,
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${APP_NAME} — тренировки`,
    'REFRESH-INTERVAL;VALUE=DURATION:PT1H',
    'X-PUBLISHED-TTL:PT1H',
  ];
  for (const e of events) {
    const end = new Date(e.start.getTime() + SESSION_MINUTES * 60 * 1000);
    const mark = e.clientResponse === 'confirmed' ? '✅ ' : e.clientResponse === 'reschedule' ? '🔁 ' : '';
    const title = e.title && e.title !== 'Тренировка' ? ` — ${e.title}` : '';
    lines.push(
      'BEGIN:VEVENT',
      `UID:${e.id}@fittrenerai`,
      `DTSTAMP:${stamp(now)}`,
      `LAST-MODIFIED:${stamp(e.updatedAt)}`,
      `DTSTART:${stamp(e.start)}`,
      `DTEND:${stamp(end)}`,
      `SUMMARY:${esc(`${mark}${e.clientName}${title}`)}`,
      `DESCRIPTION:${esc(e.clientResponse === 'reschedule' ? 'Клиент просит перенести. Открыть: ' + appUrl('/schedule') : `Открыть в ${APP_NAME}: ` + appUrl('/schedule'))}`,
      `STATUS:${e.status === 'cancelled' ? 'CANCELLED' : e.clientResponse === 'confirmed' ? 'CONFIRMED' : 'TENTATIVE'}`,
      'END:VEVENT',
    );
  }
  lines.push('END:VCALENDAR');
  return lines.map(fold).join('\r\n') + '\r\n';
}

export function registerCalendar(app: FastifyInstance) {
  // ссылка для подписки — только тренеру (у клиента нет расписания тренера)
  app.get('/me/calendar-link', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    if (c.role !== 'owner' && c.role !== 'coach') return fail('FORBIDDEN', 'только для тренера');
    const url = appUrl(`/api/calendar/${calendarToken(c.userId)}.ics`);
    return ok({ url, webcalUrl: url.replace(/^https?:\/\//, 'webcal://') });
  });

  app.get('/calendar/:file', async (req, reply) => {
    const { file } = req.params as { file: string };
    const userId = file.endsWith('.ics') ? verifyCalendarToken(file.slice(0, -4)) : null;
    if (!userId) return reply.code(404).send('not found');
    const memberships = await prisma.tenantMembership.findMany({
      where: { userId, role: { in: ['owner', 'coach'] } },
      select: { tenantId: true },
    });
    const now = new Date();
    const workouts = memberships.length
      ? await prisma.workout.findMany({
          where: {
            tenantId: { in: memberships.map((m) => m.tenantId) },
            status: { in: ['planned', 'in_progress', 'completed'] },
            scheduledAt: { gte: new Date(now.getTime() - 30 * 86_400_000), lte: new Date(now.getTime() + 120 * 86_400_000) },
            // тренировки программ — на 60 дней вперёд: записи на месяцы вперёд не вытесняют ближние
            OR: [{ programWeek: null }, { scheduledAt: { lte: new Date(now.getTime() + 60 * 86_400_000) } }],
            // самостоятельные тренировки клиента по программе — не события тренера
            ...NOT_SELF_PROGRAM,
          },
          orderBy: { scheduledAt: 'asc' },
          take: 3000,
          include: { client: { select: { fullName: true } } },
        })
      : [];
    const body = buildCalendar(
      workouts
        .filter((w) => w.scheduledAt)
        .map((w) => ({
          id: w.id, start: w.scheduledAt!, clientName: w.client.fullName, title: w.title,
          status: w.status, clientResponse: w.clientResponse, updatedAt: w.updatedAt,
        })),
      now,
    );
    return reply
      .header('content-type', 'text/calendar; charset=utf-8')
      .header('cache-control', 'no-store')
      .header('content-disposition', 'inline; filename="fittrenerai.ics"')
      .send(body);
  });
}
