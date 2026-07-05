import type { FastifyInstance } from 'fastify';
import multipart from '@fastify/multipart';
import { prisma } from '@fit/db';
import { ok, fail, ctx } from './http.js';

/**
 * Кастомные видео техники на упражнения. Хранилище — Telegram (бесплатно):
 * видео уходит в чат загрузившего через sendVideo, сохраняем file_id.
 * Отдача (стрим) — на стороне Cloudflare-воркера (getFile + proxy), токен там.
 * getFile качает только файлы ≤20 МБ → кэпируем аплоад на 20 МБ.
 */
const BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN ?? '';
const MAX_BYTES = 20 * 1024 * 1024;

export async function registerMedia(app: FastifyInstance) {
  await app.register(multipart, { limits: { fileSize: MAX_BYTES, files: 1 } });

  // воспроизведение: /media/<fileId> → getFile + стрим (токен на сервере, не утекает).
  // Публичный (без auth): file_id непубличен, а <video> не шлёт заголовок Authorization.
  app.get('/media/:fileId', async (req, reply) => {
    const { fileId } = req.params as { fileId: string };
    if (!BOT_TOKEN || !fileId) return reply.code(404).send('not found');
    const gf = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/getFile?file_id=${encodeURIComponent(fileId)}`);
    const j = (await gf.json().catch(() => null)) as { result?: { file_path?: string } } | null;
    const path = j?.result?.file_path;
    if (!path) return reply.code(404).send('not found');
    const fileRes = await fetch(`https://api.telegram.org/file/bot${BOT_TOKEN}/${path}`);
    if (!fileRes.ok || !fileRes.body) return reply.code(502).send('file unavailable');
    reply.header('Content-Type', fileRes.headers.get('content-type') || 'video/mp4');
    reply.header('Cache-Control', 'public, max-age=86400');
    reply.header('Accept-Ranges', 'bytes');
    const len = fileRes.headers.get('content-length');
    if (len) reply.header('Content-Length', len);
    return reply.send(fileRes.body);
  });

  // текущее кастомное видео тренера на упражнение (или null)
  app.get('/exercises/:exerciseId/video', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    const { exerciseId } = req.params as { exerciseId: string };
    const v = await prisma.exerciseVideo.findFirst({ where: { tenantId: c.tenantId, exerciseId } });
    return ok(v ? { fileId: v.telegramFileId } : null);
  });

  // загрузка: multipart video → Telegram sendVideo → сохранить file_id
  app.post('/exercises/:exerciseId/video', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    if (!BOT_TOKEN) return fail('NOT_CONFIGURED', 'бот не настроен');
    const { exerciseId } = req.params as { exerciseId: string };

    // чат для хранения = чат загрузившего с ботом (он его точно запускал)
    const user = await prisma.user.findUnique({ where: { id: c.userId } });
    const chatId = user?.telegramUserId;
    if (!chatId) return fail('NO_TELEGRAM', 'нужен вход через Telegram');

    const file = await req.file();
    if (!file) return fail('NO_FILE', 'файл не передан');
    let buf: Buffer;
    try {
      buf = await file.toBuffer();
    } catch {
      return fail('FILE_TOO_LARGE', 'видео больше 20 МБ — снимите короче');
    }
    if (file.file.truncated) return fail('FILE_TOO_LARGE', 'видео больше 20 МБ — снимите короче');

    const form = new FormData();
    form.append('chat_id', chatId);
    form.append('caption', `Техника · ${exerciseId}`);
    form.append('video', new Blob([new Uint8Array(buf)], { type: file.mimetype || 'video/mp4' }), file.filename || 'video.mp4');
    const res = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/sendVideo`, { method: 'POST', body: form });
    const data = (await res.json()) as { ok: boolean; result?: { video?: { file_id: string; file_unique_id: string }; document?: { file_id: string; file_unique_id: string } } };
    const media = data.result?.video ?? data.result?.document;
    if (!data.ok || !media) {
      app.log.error({ data }, 'sendVideo failed');
      return fail('UPLOAD_FAILED', 'Telegram не принял видео');
    }

    await prisma.exerciseVideo.upsert({
      where: { tenantId_exerciseId: { tenantId: c.tenantId, exerciseId } },
      update: { telegramFileId: media.file_id, telegramUniqueId: media.file_unique_id, uploadedByUserId: c.userId },
      create: {
        tenantId: c.tenantId, exerciseId, telegramFileId: media.file_id,
        telegramUniqueId: media.file_unique_id, uploadedByUserId: c.userId,
      },
    });
    return ok({ fileId: media.file_id });
  });

  app.delete('/exercises/:exerciseId/video', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    const { exerciseId } = req.params as { exerciseId: string };
    await prisma.exerciseVideo.deleteMany({ where: { tenantId: c.tenantId, exerciseId } });
    return ok({ ok: true });
  });
}
