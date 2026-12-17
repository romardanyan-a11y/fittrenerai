import type { FastifyInstance, FastifyRequest } from 'fastify';
import multipart from '@fastify/multipart';
import { prisma } from '@fit/db';
import { ok, fail, ctx, canAccessClient, type Ctx } from './http.js';
import { openAppKeyboard, TG_API, TG_TIMEOUT_MS, TG_FILE_TIMEOUT_MS, tgDownloadAny } from './telegram-bot.js';
import { APP_NAME } from '@fit/shared';
import { MediaError, deleteMedia, isLocalId, openMedia, parseRange, readMedia, saveMedia, sniff, storageReady, sweepMedia } from './storage.js';
import { UploadLimiter } from './security.js';

/**
 * Фото и видео людей: прогресс «до/после», аватары, видео техники и подходов, фото еды.
 * С 29.10.2026 — на нашем сервере в России (storage.ts), а не в Telegram-канале владельца.
 * Старые file_id из Telegram ещё отдаются через бота, пока migrateTelegramMedia их не перенесёт.
 */
const BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN ?? '';
const MAX_BYTES = 20 * 1024 * 1024;

const TOO_BIG = { image: 'фото больше 20 МБ', video: 'видео больше 20 МБ — снимите короче' } as const;
const BAD_KIND = { image: 'нужна картинка JPEG, PNG или WebP', video: 'нужно видео MP4, MOV или WebM' } as const;

/**
 * Лимит загрузок (аудит 03.11.2026): до 20 МБ за раз при общем потолке 300 запросов в минуту с
 * адреса наполняли бы диск сервера, где лежит и база. Гостю (ещё не выбрал роль) файлы не нужны.
 */
const uploads = new UploadLimiter();

/** Можно ли этому человеку загрузить ещё файл; null — да, и файл уже посчитан. */
export function uploadRefusal(c: Ctx): ReturnType<typeof fail> | null {
  if (c.role === 'guest') return fail('FORBIDDEN', 'сначала выберите, тренер вы или занимаетесь');
  const hit = uploads.take(c.userId);
  if (hit === 'minute') return fail('RATE_LIMITED', 'слишком много файлов подряд — подождите минуту');
  if (hit === 'day') return fail('RATE_LIMITED', 'на сегодня файлов уже слишком много — продолжим завтра');
  return null;
}

/** Принять файл из формы и положить на сервер: id для базы или готовый ответ с ошибкой. */
async function upload(req: FastifyRequest, c: Ctx, kind: 'image' | 'video'): Promise<string | ReturnType<typeof fail>> {
  if (!storageReady()) return fail('NOT_CONFIGURED', 'хранилище файлов не настроено');
  const refused = uploadRefusal(c);
  if (refused) return refused;
  const file = await req.file().catch(() => undefined);
  if (!file) return fail('NO_FILE', 'файл не передан');
  let buf: Buffer;
  try {
    buf = await file.toBuffer();
  } catch {
    return fail('FILE_TOO_LARGE', TOO_BIG[kind]);
  }
  if (file.file.truncated) return fail('FILE_TOO_LARGE', TOO_BIG[kind]);
  uploads.addBytes(c.userId, buf.length);
  return saveImageOrVideo(buf, kind);
}

async function saveImageOrVideo(buf: Buffer, kind: 'image' | 'video'): Promise<string | ReturnType<typeof fail>> {
  try {
    return await saveMedia(buf, kind);
  } catch (e) {
    if (e instanceof MediaError && e.message === 'BAD_FILE') return fail('BAD_FILE', BAD_KIND[kind]);
    if (e instanceof MediaError) return fail('NOT_CONFIGURED', 'хранилище файлов не настроено');
    throw e;
  }
}

export async function registerMedia(app: FastifyInstance) {
  await app.register(multipart, { limits: { fileSize: MAX_BYTES, files: 1 } });

  // показ: /media/<id>. Без входа — <img> и <video> не шлют заголовок Authorization;
  // ключ — сам id (storage.ts). Видео отдаём кусками: Safari иначе его не играет.
  app.get('/media/:fileId', async (req, reply) => {
    const { fileId } = req.params as { fileId: string };
    if (isLocalId(fileId)) {
      const f = await openMedia(fileId);
      if (!f) return reply.code(404).send('not found');
      const range = parseRange(req.headers.range, f.size);
      if (range === 'bad') return reply.code(416).header('Content-Range', `bytes */${f.size}`).send();
      reply.header('Content-Type', f.type);
      reply.header('Accept-Ranges', 'bytes');
      // файл не меняется никогда; private — не класть в общие кэши по дороге
      reply.header('Cache-Control', 'private, max-age=31536000, immutable');
      reply.header('X-Content-Type-Options', 'nosniff');
      if (range) {
        reply.code(206).header('Content-Range', `bytes ${range.start}-${range.end}/${f.size}`);
        reply.header('Content-Length', range.end - range.start + 1);
        return reply.send(readMedia(f.file, range));
      }
      reply.header('Content-Length', f.size);
      return reply.send(readMedia(f.file));
    }
    // старый file_id из Telegram — пока не перенесён. Формат проверяем до сети:
    // сканеры шлют /media/.env и /media/wp-login.php, без проверки сервер ходит в api.telegram.org.
    if (!BOT_TOKEN || !fileId || !/^[A-Za-z0-9_-]{20,200}$/.test(fileId)) return reply.code(404).send('not found');
    const gf = await fetch(`${TG_API}/bot${BOT_TOKEN}/getFile?file_id=${encodeURIComponent(fileId)}`, { signal: AbortSignal.timeout(TG_TIMEOUT_MS) });
    const j = (await gf.json().catch(() => null)) as { result?: { file_path?: string } } | null;
    const path = j?.result?.file_path;
    if (!path) return reply.code(404).send('not found');
    const fileRes = await fetch(`${TG_API}/file/bot${BOT_TOKEN}/${path}`, { signal: AbortSignal.timeout(TG_FILE_TIMEOUT_MS) });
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

  // загрузка: видео → на сервер → id в базу
  // Видео техники — одно на упражнение для всего тенанта: менять его может только тренер,
  // иначе клиент подменил бы эталон у всех клиентов тренера.
  app.post('/exercises/:exerciseId/video', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    if (c.role === 'client') return fail('FORBIDDEN', 'только для тренера');
    const { exerciseId } = req.params as { exerciseId: string };
    const fileId = await upload(req, c, 'video');
    if (typeof fileId !== 'string') return fileId;
    // поле зовётся telegramFileId по истории — теперь в нём id файла на сервере
    await prisma.exerciseVideo.upsert({
      where: { tenantId_exerciseId: { tenantId: c.tenantId, exerciseId } },
      update: { telegramFileId: fileId, telegramUniqueId: null, uploadedByUserId: c.userId },
      create: { tenantId: c.tenantId, exerciseId, telegramFileId: fileId, uploadedByUserId: c.userId },
    });
    return ok({ fileId });
  });

  app.delete('/exercises/:exerciseId/video', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    if (c.role === 'client') return fail('FORBIDDEN', 'только для тренера');
    const { exerciseId } = req.params as { exerciseId: string };
    await prisma.exerciseVideo.deleteMany({ where: { tenantId: c.tenantId, exerciseId } });
    return ok({ ok: true });
  });

  /* -------------------- Фото-прогресс клиента «до/после» -------------------- */

  app.get('/clients/:id/photos', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    const { id } = req.params as { id: string };
    const [client, photos] = await Promise.all([
      prisma.client.findFirst({ where: { id, tenantId: c.tenantId }, select: { id: true } }),
      prisma.progressPhoto.findMany({
        where: { tenantId: c.tenantId, clientId: id },
        orderBy: { takenAt: 'asc' }, // старые → новые: слева «до», справа «после»
      }),
    ]);
    if (!client) return fail('CLIENT_NOT_FOUND', 'not found');
    return ok(photos.map((p) => ({
      id: p.id,
      fileId: p.telegramFileId,
      weightKg: p.weightKg != null ? Number(p.weightKg) : null,
      note: p.note,
      takenAt: p.takenAt.toISOString(),
    })));
  });

  app.post('/clients/:id/photos', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    const { id } = req.params as { id: string };
    const client = await prisma.client.findFirst({ where: { id, tenantId: c.tenantId } });
    if (!client) return fail('CLIENT_NOT_FOUND', 'not found');

    // метаданные — через query, чтобы не зависеть от порядка полей в multipart
    const q = req.query as { weightKg?: string; note?: string };
    const weightKg = q.weightKg != null && q.weightKg !== '' && Number.isFinite(Number(q.weightKg))
      ? Number(q.weightKg) : null;
    const note = typeof q.note === 'string' && q.note.trim() ? q.note.trim().slice(0, 300) : null;

    const fileId = await upload(req, c, 'image');
    if (typeof fileId !== 'string') return fileId;
    const photo = await prisma.progressPhoto.create({
      data: { tenantId: c.tenantId, clientId: id, telegramFileId: fileId, weightKg, note, uploadedByUserId: c.userId },
    });
    return ok({
      id: photo.id, fileId: photo.telegramFileId, weightKg, note,
      takenAt: photo.takenAt.toISOString(),
    });
  });

  // правка метаданных фото — вес/заметка/дата съёмки (само изображение неизменно)
  app.patch('/photos/:photoId', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    const { photoId } = req.params as { photoId: string };
    const raw = (req.body ?? {}) as { weightKg?: unknown; note?: unknown; takenAt?: unknown };
    const existing = await prisma.progressPhoto.findFirst({ where: { id: photoId, tenantId: c.tenantId } });
    if (!existing) return fail('PHOTO_NOT_FOUND', 'not found');
    // путь не под /clients — без этой проверки клиент правил бы фото соседа по залу
    if (!(await canAccessClient(c, existing.clientId))) return fail('FORBIDDEN', 'нельзя менять чужое фото');
    const data: { weightKg?: number | null; note?: string | null; takenAt?: Date } = {};
    if ('weightKg' in raw) {
      if (raw.weightKg === null) data.weightKg = null;
      else if (typeof raw.weightKg === 'number' && Number.isFinite(raw.weightKg) && raw.weightKg >= 20 && raw.weightKg <= 400) data.weightKg = raw.weightKg;
      else return fail('BAD_REQUEST', 'вес должен быть 20..400 кг');
    }
    if ('note' in raw) {
      if (raw.note === null) data.note = null;
      else if (typeof raw.note === 'string') data.note = raw.note.trim().slice(0, 300) || null;
      else return fail('BAD_REQUEST', 'bad note');
    }
    if ('takenAt' in raw) {
      if (typeof raw.takenAt !== 'string') return fail('BAD_REQUEST', 'bad date');
      const when = new Date(raw.takenAt);
      if (Number.isNaN(when.getTime())) return fail('BAD_REQUEST', 'bad date');
      data.takenAt = when;
    }
    const p = await prisma.progressPhoto.update({ where: { id: photoId }, data });
    return ok({
      id: p.id, fileId: p.telegramFileId,
      weightKg: p.weightKg != null ? Number(p.weightKg) : null,
      note: p.note, takenAt: p.takenAt.toISOString(),
    });
  });

  app.delete('/photos/:photoId', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    const { photoId } = req.params as { photoId: string };
    // удаляем только фото своего тенанта, а клиент — только своё
    const photo = await prisma.progressPhoto.findFirst({ where: { id: photoId, tenantId: c.tenantId }, select: { clientId: true } });
    if (photo && !(await canAccessClient(c, photo.clientId))) return fail('FORBIDDEN', 'нельзя удалить чужое фото');
    await prisma.progressPhoto.deleteMany({ where: { id: photoId, tenantId: c.tenantId } });
    return ok({ ok: true });
  });

  /* -------------------------------- Аватарки -------------------------------- */

  // свой аватар (тренер или клиент со своим Telegram-логином)
  app.post('/me/avatar', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    const fileId = await upload(req, c, 'image');
    if (typeof fileId !== 'string') return fileId;
    await prisma.user.update({ where: { id: c.userId }, data: { avatarFileId: fileId } });
    // клиент меняет себе — держим в синхроне и Client.avatarFileId, иначе на своей же
    // домашней вкладке (которая показывает Client, не User) фото не появится
    if (c.role === 'client') {
      await prisma.client.updateMany({ where: { tenantId: c.tenantId, userId: c.userId }, data: { avatarFileId: fileId } });
    }
    return ok({ fileId });
  });

  app.delete('/me/avatar', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    if (c.role === 'client') {
      await prisma.client.updateMany({ where: { tenantId: c.tenantId, userId: c.userId }, data: { avatarFileId: null } });
    }
    await prisma.user.update({ where: { id: c.userId }, data: { avatarFileId: null } });
    return ok({ ok: true });
  });

  // аватар клиента — ставит тренер (или сам клиент себе, доступ те же правила, что и на остальные /clients/:id/*)
  app.post('/clients/:id/avatar', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    const { id } = req.params as { id: string };
    const client = await prisma.client.findFirst({ where: { id, tenantId: c.tenantId } });
    if (!client) return fail('CLIENT_NOT_FOUND', 'not found');
    const fileId = await upload(req, c, 'image');
    if (typeof fileId !== 'string') return fileId;
    await prisma.client.update({ where: { id }, data: { avatarFileId: fileId } });
    return ok({ fileId });
  });

  app.delete('/clients/:id/avatar', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    const { id } = req.params as { id: string };
    await prisma.client.updateMany({ where: { id, tenantId: c.tenantId }, data: { avatarFileId: null } });
    return ok({ ok: true });
  });

  /* ---------------- Открытка с результатом тренировки (Ф4.4.7) ---------------- */
  // Канвас рисуется на клиенте; сервер пересылает готовую картинку человеку в его же
  // чат с ботом (оттуда её пересылают друзьям) — это его открытка, ему и отправляем.
  app.post('/me/report-card', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    const q = req.query as { caption?: string; story?: string };
    // ?story=1 — картинка для «В историю» Telegram: shareToStory берёт только HTTPS-ссылку,
    // поэтому кладём её на наш сервер (без сообщения человеку) и отдаём id → /media/:id
    if (q.story === '1') {
      const fileId = await upload(req, c, 'image');
      if (typeof fileId !== 'string') return fileId;
      return ok({ sent: false, fileId });
    }
    if (!BOT_TOKEN) return fail('NOT_CONFIGURED', 'бот не настроен');
    const user = await prisma.user.findUnique({ where: { id: c.userId } });
    const chatId = user?.telegramUserId;
    if (!chatId) return fail('NO_TELEGRAM', 'нужен вход через Telegram');
    const refused = uploadRefusal(c);
    if (refused) return refused;

    const file = await req.file();
    if (!file) return fail('NO_FILE', 'файл не передан');
    let buf: Buffer;
    try {
      buf = await file.toBuffer();
    } catch {
      return fail('FILE_TOO_LARGE', 'картинка больше 20 МБ');
    }
    if (file.file.truncated) return fail('FILE_TOO_LARGE', 'картинка больше 20 МБ');

    const caption = typeof q.caption === 'string' && q.caption.trim() ? q.caption.trim().slice(0, 1024) : `Результат тренировки · ${APP_NAME}`;

    const form = new FormData();
    form.append('chat_id', chatId);
    form.append('caption', caption);
    form.append('photo', new Blob([new Uint8Array(buf)], { type: file.mimetype || 'image/png' }), file.filename || 'report.png');
    const res = await fetch(`${TG_API}/bot${BOT_TOKEN}/sendPhoto`, { method: 'POST', body: form, signal: AbortSignal.timeout(TG_FILE_TIMEOUT_MS) });
    const data = (await res.json()) as {
      ok: boolean;
      result?: { photo?: { file_id: string }[]; document?: { file_id: string } };
    };
    const sizes = data.result?.photo;
    const media = (sizes && sizes.length ? sizes[sizes.length - 1] : undefined) ?? data.result?.document;
    if (!data.ok || !media) {
      app.log.error({ data }, 'sendPhoto (report card) failed');
      return fail('UPLOAD_FAILED', 'Telegram не принял картинку');
    }
    return ok({ sent: true, fileId: media.file_id });
  });

  /* ---------------- Отчёт о прогрессе — картинкой клиенту (Н3) ---------------- */
  // Раньше тренеру предлагали «сделать скриншот карточки». Теперь канвас рисует
  // картинку у тренера, а сервер отдаёт её клиенту в личку от бота — тот же
  // sendPhoto, что у открытки выше, только получатель не сам пользователь, а клиент.
  app.post('/clients/:id/progress-card', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    if (c.role === 'client') return fail('FORBIDDEN', 'только для тренера');
    if (!BOT_TOKEN) return fail('NOT_CONFIGURED', 'бот не настроен');
    const { id } = req.params as { id: string };
    const client = await prisma.client.findFirst({ where: { id, tenantId: c.tenantId }, include: { user: true } });
    if (!client) return fail('CLIENT_NOT_FOUND', 'not found');
    const chatId = client.user?.telegramUserId;
    if (!chatId) return fail('CLIENT_NO_TELEGRAM', 'клиент ещё не подключил Telegram — отправьте ему приглашение');
    const refused = uploadRefusal(c);
    if (refused) return refused;

    const file = await req.file();
    if (!file) return fail('NO_FILE', 'файл не передан');
    let buf: Buffer;
    try {
      buf = await file.toBuffer();
    } catch {
      return fail('FILE_TOO_LARGE', 'картинка больше 20 МБ');
    }
    if (file.file.truncated) return fail('FILE_TOO_LARGE', 'картинка больше 20 МБ');

    const q = req.query as { caption?: string };
    const caption = typeof q.caption === 'string' && q.caption.trim() ? q.caption.trim().slice(0, 1024) : `Твой прогресс · ${APP_NAME}`;

    const form = new FormData();
    form.append('chat_id', chatId);
    form.append('caption', caption);
    // кнопка — в приложение, где цифры можно посмотреть подробнее
    form.append('reply_markup', JSON.stringify(openAppKeyboard('📊 Открыть приложение', '/')));
    form.append('photo', new Blob([new Uint8Array(buf)], { type: file.mimetype || 'image/png' }), file.filename || 'progress.png');
    const res = await fetch(`${TG_API}/bot${BOT_TOKEN}/sendPhoto`, { method: 'POST', body: form, signal: AbortSignal.timeout(TG_FILE_TIMEOUT_MS) });
    const data = (await res.json().catch(() => null)) as { ok?: boolean } | null;
    if (!data?.ok) {
      app.log.error({ data }, 'sendPhoto (progress card) failed');
      // картинку сделали мы сами — не принял её, скорее всего, сам клиент (заблокировал бота)
      return fail('SEND_FAILED', 'не удалось отправить в Telegram — возможно, клиент заблокировал бота');
    }
    return ok({ sent: true });
  });

  /* -------------------- Видео к конкретному подходу тренировки -------------------- */

  app.get('/workout-sets/:setId/media', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    const { setId } = req.params as { setId: string };
    // видео подхода — часть чужой тренировки; клиенту — только подходы своих тренировок
    const set = await prisma.workoutSet.findFirst({
      where: { id: setId, tenantId: c.tenantId },
      select: { workoutExercise: { select: { workout: { select: { clientId: true } } } } },
    });
    if (set && !(await canAccessClient(c, set.workoutExercise.workout.clientId))) return fail('FORBIDDEN', 'нет доступа к чужому подходу');
    const rows = await prisma.workoutSetMedia.findMany({
      where: { workoutSetId: setId, tenantId: c.tenantId, status: 'attached' },
      orderBy: { createdAt: 'desc' },
    });
    return ok(rows.map((m) => ({ id: m.id, fileId: m.telegramFileId, coachNote: m.coachNote, createdAt: m.createdAt.toISOString() })));
  });

  app.post('/workout-sets/:setId/media', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    const { setId } = req.params as { setId: string };

    const set = await prisma.workoutSet.findFirst({
      where: { id: setId, tenantId: c.tenantId },
      include: { workoutExercise: { include: { workout: true } } },
    });
    if (!set) return fail('SET_NOT_FOUND', 'подход не найден');
    // клиент прикрепляет видео только к своим подходам
    if (!(await canAccessClient(c, set.workoutExercise.workout.clientId))) return fail('FORBIDDEN', 'нельзя менять чужую тренировку');

    const fileId = await upload(req, c, 'video');
    if (typeof fileId !== 'string') return fileId;

    const row = await prisma.workoutSetMedia.create({
      data: {
        tenantId: c.tenantId, workoutSetId: setId, clientId: set.workoutExercise.workout.clientId,
        workoutId: set.workoutExercise.workoutId, workoutExerciseId: set.workoutExerciseId,
        source: c.role === 'client' ? 'client_upload' : 'coach_upload', status: 'attached',
        authorUserId: c.userId, authorRole: c.role === 'client' ? 'client' : 'coach',
        telegramFileId: fileId, storageProvider: 'local', mimeType: (await openMedia(fileId))?.type ?? 'video/mp4',
        attachedAt: new Date(),
      },
    });
    return ok({ id: row.id, fileId: row.telegramFileId, coachNote: null, createdAt: row.createdAt.toISOString() });
  });

  app.delete('/workout-set-media/:mediaId', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    const { mediaId } = req.params as { mediaId: string };
    // клиент удаляет видео только со своих подходов, не с чужих
    const media = await prisma.workoutSetMedia.findFirst({ where: { id: mediaId, tenantId: c.tenantId }, select: { clientId: true } });
    if (media && !(await canAccessClient(c, media.clientId))) return fail('FORBIDDEN', 'нельзя удалить чужое видео');
    await prisma.workoutSetMedia.deleteMany({ where: { id: mediaId, tenantId: c.tenantId } });
    return ok({ ok: true });
  });
}

/* ------------------- перенос старых файлов из Telegram и уборка ------------------- */

type Row = { id: string; fileId: string | null };

/**
 * Стереть файлы удалённого человека сразу, а не суточной уборкой: адрес /media/<id> открывается
 * без входа. Файл, на который ссылается другая запись, оставляем.
 */
export async function eraseMedia(ids: Array<string | null | undefined>) {
  const candidates = [...new Set(ids)].filter((id): id is string => !!id && isLocalId(id));
  if (!candidates.length) return;
  const inUse = await mediaInUse();
  await Promise.all(candidates.filter((id) => !inUse.has(id)).map(deleteMedia));
}

/** Все id наших файлов, на которые ссылается база. */
async function mediaInUse(): Promise<Set<string>> {
  const local = { startsWith: 'l_' };
  const [photos, videos, sets, meals, users, clients] = await Promise.all([
    prisma.progressPhoto.findMany({ where: { telegramFileId: local }, select: { telegramFileId: true } }),
    prisma.exerciseVideo.findMany({ where: { telegramFileId: local }, select: { telegramFileId: true } }),
    prisma.workoutSetMedia.findMany({ where: { telegramFileId: local }, select: { telegramFileId: true } }),
    prisma.mealPhoto.findMany({ where: { telegramFileId: local }, select: { telegramFileId: true } }),
    prisma.user.findMany({ where: { avatarFileId: local }, select: { avatarFileId: true } }),
    prisma.client.findMany({ where: { avatarFileId: local }, select: { avatarFileId: true } }),
  ]);
  const ids = [...photos, ...videos, ...sets, ...meals].map((r) => r.telegramFileId)
    .concat([...users, ...clients].map((r) => r.avatarFileId));
  return new Set(ids.filter((v): v is string => !!v));
}

/** Стереть с диска файлы, которых больше нет в базе (раз в сутки). */
export async function sweepUnusedMedia() {
  if (!storageReady()) return { removed: 0, kept: 0 };
  return sweepMedia(await mediaInUse());
}

/**
 * Перенести на сервер то, что ещё лежит в Telegram. Идёт само после запуска и до конца;
 * что не скачалось — попробуем при следующем запуске, а до тех пор оно отдаётся через бота.
 */
export async function migrateTelegramMedia(): Promise<{ moved: number; failed: number }> {
  if (!storageReady()) return { moved: 0, failed: 0 };
  const done = new Map<string, string>(); // старый file_id → наш id (аватар бывает у User и Client сразу)
  let moved = 0, failed = 0;
  const bring = async (old: string): Promise<string | null> => {
    const known = done.get(old);
    if (known) return known;
    const data = await tgDownloadAny(old);
    const ext = data ? sniff(data) : null;
    if (!data || !ext) { failed++; return null; }
    const id = await saveMedia(data, ext === 'mp4' || ext === 'mov' || ext === 'webm' ? 'video' : 'image').catch(() => null);
    if (!id) { failed++; return null; }
    done.set(old, id);
    moved++;
    return id;
  };
  const each = async (rows: Row[], save: (row: Row, id: string) => Promise<unknown>) => {
    for (const r of rows) {
      if (!r.fileId || isLocalId(r.fileId)) continue;
      const id = await bring(r.fileId);
      if (id) await save(r, id);
    }
  };
  const notLocal = { not: { startsWith: 'l_' } };

  await each(
    (await prisma.progressPhoto.findMany({ where: { telegramFileId: notLocal }, select: { id: true, telegramFileId: true } })).map((r) => ({ id: r.id, fileId: r.telegramFileId })),
    (r, id) => prisma.progressPhoto.update({ where: { id: r.id }, data: { telegramFileId: id, telegramUniqueId: null } }),
  );
  await each(
    (await prisma.mealPhoto.findMany({ where: { telegramFileId: notLocal }, select: { id: true, telegramFileId: true } })).map((r) => ({ id: r.id, fileId: r.telegramFileId })),
    (r, id) => prisma.mealPhoto.update({ where: { id: r.id }, data: { telegramFileId: id } }),
  );
  await each(
    (await prisma.exerciseVideo.findMany({ where: { telegramFileId: notLocal }, select: { id: true, telegramFileId: true } })).map((r) => ({ id: r.id, fileId: r.telegramFileId })),
    (r, id) => prisma.exerciseVideo.update({ where: { id: r.id }, data: { telegramFileId: id, telegramUniqueId: null } }),
  );
  await each(
    (await prisma.workoutSetMedia.findMany({ where: { telegramFileId: notLocal }, select: { id: true, telegramFileId: true } })).map((r) => ({ id: r.id, fileId: r.telegramFileId })),
    (r, id) => prisma.workoutSetMedia.update({ where: { id: r.id }, data: { telegramFileId: id, telegramChatId: null, storageProvider: 'local' } }),
  );
  await each(
    (await prisma.user.findMany({ where: { avatarFileId: notLocal }, select: { id: true, avatarFileId: true } })).map((r) => ({ id: r.id, fileId: r.avatarFileId })),
    (r, id) => prisma.user.update({ where: { id: r.id }, data: { avatarFileId: id } }),
  );
  await each(
    (await prisma.client.findMany({ where: { avatarFileId: notLocal }, select: { id: true, avatarFileId: true } })).map((r) => ({ id: r.id, fileId: r.avatarFileId })),
    (r, id) => prisma.client.update({ where: { id: r.id }, data: { avatarFileId: id } }),
  );
  return { moved, failed };
}
