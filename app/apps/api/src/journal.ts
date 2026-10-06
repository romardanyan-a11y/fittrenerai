import type { FastifyInstance } from 'fastify';
import { prisma } from '@fit/db';
import { buildXlsx, journalFileName, journalSheets, pluralRu, XLSX_MIME, type JournalWorkout } from '@fit/domain';
import { ok, fail, ctx, canAccessClient } from './http.js';
import { tgSendDocument } from './telegram-bot.js';
import { localDate, TZ } from './time.js';

/**
 * Журнал тренировок таблицей Excel — по «Роме» владельца (06.10.2026: «можно сохранить
 * журнал в виде таблицы красивой»). В Telegram скачать файл из мини-приложения нельзя,
 * поэтому файл присылает бот — он остаётся в чате; на сайте — обычное скачивание.
 */

const num = (v: unknown) => (v == null ? null : Number(v));

async function buildJournal(tenantId: string, clientId: string) {
  const client = await prisma.client.findFirst({ where: { id: clientId, tenantId }, select: { fullName: true, timeZone: true } });
  if (!client) return null;
  const list = await prisma.workout.findMany({
    where: { tenantId, clientId, status: 'completed' },
    orderBy: { completedAt: 'desc' },
    take: 1000,
    include: {
      exercises: {
        orderBy: { orderIndex: 'asc' },
        include: { exercise: { select: { nameRu: true } }, sets: { where: { completed: true }, orderBy: { setIndex: 'asc' } } },
      },
    },
  });
  const tz = client.timeZone ?? TZ;
  const workouts: JournalWorkout[] = list.map((w) => {
    const at = w.completedAt ?? w.startedAt ?? w.createdAt;
    const [y, m, d] = localDate(at, tz).split('-').map(Number) as [number, number, number];
    const minutes = w.startedAt && w.completedAt ? Math.round((w.completedAt.getTime() - w.startedAt.getTime()) / 60_000) : null;
    return {
      date: new Date(y, m - 1, d),
      title: w.title,
      programWeek: w.programWeek,
      programDay: w.programDay,
      // забытая на часы тренировка или перенесённая без времени — длительность врала бы
      minutes: minutes != null && minutes >= 5 && minutes <= 300 ? minutes : null,
      note: w.notes,
      exercises: w.exercises.map((e) => ({
        name: e.exercise.nameRu,
        note: e.notes,
        sets: e.sets.map((s) => ({
          weightKg: num(s.actualWeightKg), reps: s.actualReps, seconds: s.durationSeconds, rpe: num(s.rpe),
          note: s.notes, warmup: s.setType === 'warmup',
        })),
      })),
    };
  });
  const sheets = journalSheets(workouts);
  const count = Math.max(0, sheets[1]!.rows.length - 1);
  const sets = workouts.reduce((n, w) => n + w.exercises.reduce((k, e) => k + e.sets.filter((s) => !s.warmup).length, 0), 0);
  return { name: client.fullName, count, sets, bytes: buildXlsx(sheets), fileName: journalFileName(client.fullName, new Date()) };
}

export function registerJournal(app: FastifyInstance) {
  // в Telegram — файлом от бота тому, кто попросил (клиенту — свой, тренеру — клиента)
  app.post('/clients/:id/journal/send', { config: { rateLimit: { max: 5, timeWindow: '1 minute' } } }, async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    const { id } = req.params as { id: string };
    if (!(await canAccessClient(c, id))) return fail('FORBIDDEN', 'нет доступа к другому клиенту');
    const me = await prisma.user.findUnique({ where: { id: c.userId }, select: { telegramUserId: true } });
    if (!me?.telegramUserId) return fail('NO_TELEGRAM', 'Нет Telegram — скачайте файл на сайте');
    const j = await buildJournal(c.tenantId, id);
    if (!j) return fail('CLIENT_NOT_FOUND', 'not found');
    if (!j.count) return fail('EMPTY', 'Журнал пока пустой — появится после первой тренировки');
    const own = c.role === 'client';
    const caption = [
      `📊 Журнал тренировок${own ? '' : ` — ${j.name}`}: ${pluralRu(j.count, 'тренировка', 'тренировки', 'тренировок')}, ${pluralRu(j.sets, 'подход', 'подхода', 'подходов')}.`,
      'Листы: «Журнал» — каждый подход, «Тренировки» — итоги, «Лучшее» — рекорды. Открывается в Excel, Google Таблицах и Numbers.',
    ].join('\n');
    try {
      const res = await tgSendDocument(me.telegramUserId, { name: j.fileName, bytes: j.bytes, type: XLSX_MIME }, caption);
      if (!res.ok || res.skipped) return fail('TG_FAILED', 'Не получилось прислать файл. Попробуйте ещё раз');
    } catch {
      return fail('TG_FAILED', 'Не получилось прислать файл. Попробуйте ещё раз');
    }
    return ok({ sent: true, workouts: j.count });
  });

  // на сайте — скачать файлом
  app.get('/clients/:id/journal.xlsx', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req, reply) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    const { id } = req.params as { id: string };
    if (!(await canAccessClient(c, id))) return fail('FORBIDDEN', 'нет доступа к другому клиенту');
    const j = await buildJournal(c.tenantId, id);
    if (!j) return fail('CLIENT_NOT_FOUND', 'not found');
    if (!j.count) return fail('EMPTY', 'Журнал пока пустой — появится после первой тренировки');
    return reply
      .header('content-type', XLSX_MIME)
      .header('content-disposition', `attachment; filename="journal.xlsx"; filename*=UTF-8''${encodeURIComponent(j.fileName)}`)
      .send(Buffer.from(j.bytes));
  });
}
