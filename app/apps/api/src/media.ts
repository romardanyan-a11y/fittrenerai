import type { FastifyInstance } from 'fastify';
import multipart from '@fastify/multipart';
import { prisma } from '@fit/db';
import { ok, fail, ctx, canAccessClient } from './http.js';
import { openAppKeyboard, TG_API, TG_TIMEOUT_MS, TG_FILE_TIMEOUT_MS } from './telegram-bot.js';
import { APP_NAME } from '@fit/shared';

/**
 * Кастомные видео техники на упражнения. Хранилище — Telegram (бесплатно):
 * видео уходит в чат загрузившего через sendVideo, сохраняем file_id.
 * Отдача (стрим) — на стороне Cloudflare-воркера (getFile + proxy), токен там.
 * getFile качает только файлы ≤20 МБ → кэпируем аплоад на 20 МБ.
 */
const BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN ?? '';
const MAX_BYTES = 20 * 1024 * 1024;
// Выделенный чат-хранилище (приватная группа/канал с ботом-админом): туда уходят
// все медиа вместо личек тренеров. Не задан → фолбэк в личку загрузившего (как раньше).
const MEDIA_CHAT_ID = process.env.MEDIA_CHAT_ID?.trim() || null;

export async function registerMedia(app: FastifyInstance) {
  await app.register(multipart, { limits: { fileSize: MAX_BYTES, files: 1 } });

  // воспроизведение: /media/<fileId> → getFile + стрим (токен на сервере, не утекает).
  // Публичный (без auth): file_id непубличен, а <video> не шлёт заголовок Authorization.
  app.get('/media/:fileId', async (req, reply) => {
    const { fileId } = req.params as { fileId: string };
    if (!BOT_TOKEN || !fileId) return reply.code(404).send('not found');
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

  // загрузка: multipart video → Telegram sendVideo → сохранить file_id
  // Видео техники — одно на упражнение для всего тенанта: менять его может только тренер,
  // иначе клиент подменил бы эталон у всех клиентов тренера.
  app.post('/exercises/:exerciseId/video', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    if (c.role === 'client') return fail('FORBIDDEN', 'только для тренера');
    if (!BOT_TOKEN) return fail('NOT_CONFIGURED', 'бот не настроен');
    const { exerciseId } = req.params as { exerciseId: string };

    // хранилище: выделенный чат (если задан) или личка загрузившего (фолбэк)
    const user = await prisma.user.findUnique({ where: { id: c.userId } });
    const chatId = MEDIA_CHAT_ID ?? user?.telegramUserId;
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
    const res = await fetch(`${TG_API}/bot${BOT_TOKEN}/sendVideo`, { method: 'POST', body: form, signal: AbortSignal.timeout(TG_FILE_TIMEOUT_MS) });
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
    if (c.role === 'client') return fail('FORBIDDEN', 'только для тренера');
    const { exerciseId } = req.params as { exerciseId: string };
    await prisma.exerciseVideo.deleteMany({ where: { tenantId: c.tenantId, exerciseId } });
    return ok({ ok: true });
  });

  /* -------------------- Фото-прогресс клиента «до/после» -------------------- */
  // Хранилище — Telegram (sendPhoto → file_id), отдаётся тем же /media/:fileId.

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
    if (!BOT_TOKEN) return fail('NOT_CONFIGURED', 'бот не настроен');
    const { id } = req.params as { id: string };
    const client = await prisma.client.findFirst({ where: { id, tenantId: c.tenantId } });
    if (!client) return fail('CLIENT_NOT_FOUND', 'not found');

    // метаданные — через query, чтобы не зависеть от порядка полей в multipart
    const q = req.query as { weightKg?: string; note?: string };
    const weightKg = q.weightKg != null && q.weightKg !== '' && Number.isFinite(Number(q.weightKg))
      ? Number(q.weightKg) : null;
    const note = typeof q.note === 'string' && q.note.trim() ? q.note.trim().slice(0, 300) : null;

    // хранилище: выделенный чат (если задан) или личка загрузившего (фолбэк)
    const user = await prisma.user.findUnique({ where: { id: c.userId } });
    const chatId = MEDIA_CHAT_ID ?? user?.telegramUserId;
    if (!chatId) return fail('NO_TELEGRAM', 'нужен вход через Telegram');

    const file = await req.file();
    if (!file) return fail('NO_FILE', 'файл не передан');
    let buf: Buffer;
    try {
      buf = await file.toBuffer();
    } catch {
      return fail('FILE_TOO_LARGE', 'фото больше 20 МБ');
    }
    if (file.file.truncated) return fail('FILE_TOO_LARGE', 'фото больше 20 МБ');

    const form = new FormData();
    form.append('chat_id', chatId);
    form.append('caption', `Прогресс · ${client.fullName}${weightKg ? ` · ${weightKg} кг` : ''}`);
    form.append('photo', new Blob([new Uint8Array(buf)], { type: file.mimetype || 'image/jpeg' }), file.filename || 'photo.jpg');
    const res = await fetch(`${TG_API}/bot${BOT_TOKEN}/sendPhoto`, { method: 'POST', body: form, signal: AbortSignal.timeout(TG_FILE_TIMEOUT_MS) });
    const data = (await res.json()) as {
      ok: boolean;
      result?: { photo?: { file_id: string; file_unique_id: string }[]; document?: { file_id: string; file_unique_id: string } };
    };
    // sendPhoto отдаёт массив размеров — берём самый крупный (последний)
    const sizes = data.result?.photo;
    const media = (sizes && sizes.length ? sizes[sizes.length - 1] : undefined) ?? data.result?.document;
    if (!data.ok || !media) {
      app.log.error({ data }, 'sendPhoto failed');
      return fail('UPLOAD_FAILED', 'Telegram не принял фото');
    }

    const photo = await prisma.progressPhoto.create({
      data: {
        tenantId: c.tenantId, clientId: id, telegramFileId: media.file_id,
        telegramUniqueId: media.file_unique_id, weightKg, note, uploadedByUserId: c.userId,
      },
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
  // Тот же паттерн, что фото прогресса: sendPhoto → file_id, отдаётся /media/:fileId.

  // свой аватар (тренер или клиент со своим Telegram-логином)
  app.post('/me/avatar', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    if (!BOT_TOKEN) return fail('NOT_CONFIGURED', 'бот не настроен');

    const user = await prisma.user.findUnique({ where: { id: c.userId } });
    const chatId = MEDIA_CHAT_ID ?? user?.telegramUserId;
    if (!chatId) return fail('NO_TELEGRAM', 'нужен вход через Telegram');

    const file = await req.file();
    if (!file) return fail('NO_FILE', 'файл не передан');
    let buf: Buffer;
    try {
      buf = await file.toBuffer();
    } catch {
      return fail('FILE_TOO_LARGE', 'фото больше 20 МБ');
    }
    if (file.file.truncated) return fail('FILE_TOO_LARGE', 'фото больше 20 МБ');

    const form = new FormData();
    form.append('chat_id', chatId);
    form.append('caption', `Аватар · ${user?.displayName ?? 'пользователь'}`);
    form.append('photo', new Blob([new Uint8Array(buf)], { type: file.mimetype || 'image/jpeg' }), file.filename || 'avatar.jpg');
    const res = await fetch(`${TG_API}/bot${BOT_TOKEN}/sendPhoto`, { method: 'POST', body: form, signal: AbortSignal.timeout(TG_FILE_TIMEOUT_MS) });
    const data = (await res.json()) as {
      ok: boolean;
      result?: { photo?: { file_id: string }[]; document?: { file_id: string } };
    };
    const sizes = data.result?.photo;
    const media = (sizes && sizes.length ? sizes[sizes.length - 1] : undefined) ?? data.result?.document;
    if (!data.ok || !media) {
      app.log.error({ data }, 'sendPhoto (avatar) failed');
      return fail('UPLOAD_FAILED', 'Telegram не принял фото');
    }
    await prisma.user.update({ where: { id: c.userId }, data: { avatarFileId: media.file_id } });
    // клиент меняет себе — держим в синхроне и Client.avatarFileId, иначе на своей же
    // домашней вкладке (которая показывает Client, не User) фото не появится
    if (c.role === 'client') {
      await prisma.client.updateMany({ where: { tenantId: c.tenantId, userId: c.userId }, data: { avatarFileId: media.file_id } });
    }
    return ok({ fileId: media.file_id });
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
    if (!BOT_TOKEN) return fail('NOT_CONFIGURED', 'бот не настроен');
    const { id } = req.params as { id: string };
    const client = await prisma.client.findFirst({ where: { id, tenantId: c.tenantId } });
    if (!client) return fail('CLIENT_NOT_FOUND', 'not found');

    const user = await prisma.user.findUnique({ where: { id: c.userId } });
    const chatId = MEDIA_CHAT_ID ?? user?.telegramUserId;
    if (!chatId) return fail('NO_TELEGRAM', 'нужен вход через Telegram');

    const file = await req.file();
    if (!file) return fail('NO_FILE', 'файл не передан');
    let buf: Buffer;
    try {
      buf = await file.toBuffer();
    } catch {
      return fail('FILE_TOO_LARGE', 'фото больше 20 МБ');
    }
    if (file.file.truncated) return fail('FILE_TOO_LARGE', 'фото больше 20 МБ');

    const form = new FormData();
    form.append('chat_id', chatId);
    form.append('caption', `Аватар · ${client.fullName}`);
    form.append('photo', new Blob([new Uint8Array(buf)], { type: file.mimetype || 'image/jpeg' }), file.filename || 'avatar.jpg');
    const res = await fetch(`${TG_API}/bot${BOT_TOKEN}/sendPhoto`, { method: 'POST', body: form, signal: AbortSignal.timeout(TG_FILE_TIMEOUT_MS) });
    const data = (await res.json()) as {
      ok: boolean;
      result?: { photo?: { file_id: string }[]; document?: { file_id: string } };
    };
    const sizes = data.result?.photo;
    const media = (sizes && sizes.length ? sizes[sizes.length - 1] : undefined) ?? data.result?.document;
    if (!data.ok || !media) {
      app.log.error({ data }, 'sendPhoto (client avatar) failed');
      return fail('UPLOAD_FAILED', 'Telegram не принял фото');
    }
    await prisma.client.update({ where: { id }, data: { avatarFileId: media.file_id } });
    return ok({ fileId: media.file_id });
  });

  app.delete('/clients/:id/avatar', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    const { id } = req.params as { id: string };
    await prisma.client.updateMany({ where: { id, tenantId: c.tenantId }, data: { avatarFileId: null } });
    return ok({ ok: true });
  });

  /* ---------------- Открытка с результатом тренировки (Ф4.4.7) ---------------- */
  // Канвас рисуется на клиенте; сервер только пересылает готовую картинку в
  // Telegram через sendPhoto — тот же паттерн, что аватар. Личная открытка, поэтому
  // всегда в собственный чат пользователя, а не в общий MEDIA_CHAT_ID-склад.
  app.post('/me/report-card', async (req) => {
    const c = await ctx(req); if (!c) return fail('AUTH_REQUIRED', 'login');
    if (!BOT_TOKEN) return fail('NOT_CONFIGURED', 'бот не настроен');

    const q = req.query as { caption?: string; story?: string };
    // ?story=1 — картинка для «В историю» Telegram: shareToStory берёт только HTTPS-ссылку,
    // поэтому кладём в склад медиа (без сообщения человеку) и отдаём file_id → /media/:fileId
    const story = q.story === '1';
    const user = await prisma.user.findUnique({ where: { id: c.userId } });
    const chatId = story ? MEDIA_CHAT_ID ?? user?.telegramUserId : user?.telegramUserId;
    if (!chatId) return fail('NO_TELEGRAM', 'нужен вход через Telegram');

    const file = await req.file();
    if (!file) return fail('NO_FILE', 'файл не передан');
    let buf: Buffer;
    try {
      buf = await file.toBuffer();
    } catch {
      return fail('FILE_TOO_LARGE', 'картинка больше 20 МБ');
    }
    if (file.file.truncated) return fail('FILE_TOO_LARGE', 'картинка больше 20 МБ');

    const caption = story
      ? `Для истории · ${APP_NAME}`
      : typeof q.caption === 'string' && q.caption.trim() ? q.caption.trim().slice(0, 1024) : `Результат тренировки · ${APP_NAME}`;

    const form = new FormData();
    form.append('chat_id', chatId);
    form.append('caption', caption);
    if (story) form.append('disable_notification', 'true');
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
    return ok({ sent: !story, fileId: media.file_id });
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
  // Хранилище — тот же Telegram-паттерн; отдача через /media/:fileId.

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
    if (!BOT_TOKEN) return fail('NOT_CONFIGURED', 'бот не настроен');
    const { setId } = req.params as { setId: string };

    const set = await prisma.workoutSet.findFirst({
      where: { id: setId, tenantId: c.tenantId },
      include: { workoutExercise: { include: { workout: true } } },
    });
    if (!set) return fail('SET_NOT_FOUND', 'подход не найден');
    // клиент прикрепляет видео только к своим подходам
    if (!(await canAccessClient(c, set.workoutExercise.workout.clientId))) return fail('FORBIDDEN', 'нельзя менять чужую тренировку');

    const user = await prisma.user.findUnique({ where: { id: c.userId } });
    const chatId = MEDIA_CHAT_ID ?? user?.telegramUserId;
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
    form.append('caption', `Подход · ${set.workoutExercise.workout.title ?? 'Тренировка'}`);
    form.append('video', new Blob([new Uint8Array(buf)], { type: file.mimetype || 'video/mp4' }), file.filename || 'video.mp4');
    const res = await fetch(`${TG_API}/bot${BOT_TOKEN}/sendVideo`, { method: 'POST', body: form, signal: AbortSignal.timeout(TG_FILE_TIMEOUT_MS) });
    const data = (await res.json()) as { ok: boolean; result?: { video?: { file_id: string; file_unique_id: string }; document?: { file_id: string; file_unique_id: string } } };
    const media = data.result?.video ?? data.result?.document;
    if (!data.ok || !media) {
      app.log.error({ data }, 'sendVideo (set media) failed');
      return fail('UPLOAD_FAILED', 'Telegram не принял видео');
    }

    const row = await prisma.workoutSetMedia.create({
      data: {
        tenantId: c.tenantId, workoutSetId: setId, clientId: set.workoutExercise.workout.clientId,
        workoutId: set.workoutExercise.workoutId, workoutExerciseId: set.workoutExerciseId,
        source: c.role === 'client' ? 'client_upload' : 'coach_upload', status: 'attached',
        authorUserId: c.userId, authorRole: c.role === 'client' ? 'client' : 'coach',
        telegramFileId: media.file_id, telegramChatId: String(chatId), mimeType: file.mimetype || 'video/mp4',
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
