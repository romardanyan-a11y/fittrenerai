/**
 * Медиа техники упражнений.
 *
 * Источники, по приоритету (выбирает API, см. mediaIdFor):
 *   'v:<id>'  — своё видео из бакета;
 *   'e:<id>'  — рисунок Everkinetic (CC BY-SA 4.0): векторные кадры
 *               «расслабление/напряжение», линии перекрашиваются под тему;
 *   '<id>'    — пара фото «старт/финиш» из free-exercise-db (public domain).
 * Анимации exercisedb (© Gym Visual) не используем, пока не куплена лицензия.
 *
 * Грузим с того же origin через воркер (/exmedia/*): прямой внешний CDN у части
 * клиентов в РФ режется DPI, из-за чего техника не открывалась.
 */

/**
 * Кадр «похожего движения»: своей пары в PD-базе у упражнения нет, показываем
 * вариацию того же движения. API помечает такие id префиксом «~», интерфейс
 * подписывает плитку — иначе получилось бы, что мы выдаём чужую технику за свою.
 */
export function isSimilarMedia(mediaId: string | null | undefined): boolean {
  return !!mediaId && mediaId.startsWith('~');
}

/**
 * Вид медиа техники по mediaId: видео из своего бакета ('v:<id>' — своя съёмка
 * или ИИ-генерация, залитые через packages/db/scripts/import-media.ts) или пара
 * PD-кадров (как раньше). См. WORKPLAN Ф4.3 — код общий для любого источника видео.
 */
export type MediaKind = 'video' | 'drawing' | 'frames' | null;
export function mediaKind(mediaId: string | null | undefined): MediaKind {
  if (!mediaId) return null;
  if (mediaId.startsWith('v:')) return 'video';
  return mediaId.startsWith('e:') ? 'drawing' : 'frames';
}

/** Чья картинка — лицензия Everkinetic требует подписи, фото PD подписываем из вежливости. */
export function mediaCredit(mediaId: string | null | undefined): { text: string; href: string } | null {
  const kind = mediaKind(mediaId);
  if (kind === 'drawing') return { text: 'Рисунок: Everkinetic · CC BY-SA 4.0', href: 'https://github.com/everkinetic/data' };
  if (kind === 'frames') return { text: 'Фото: free-exercise-db · общественное достояние', href: 'https://github.com/yuhonas/free-exercise-db' };
  return null;
}

/** URL видео техники (свой бакет через воркер /exmedia/v/<id>, кэш на краю 30 дней). */
export function videoTechniqueUrl(mediaId: string | null | undefined): string | null {
  return mediaId?.startsWith('v:') ? `/exmedia/v/${encodeURIComponent(mediaId.slice(2))}` : null;
}

/** Кадры техники: [старт, финиш] — чередуем, получается «живое» превью. */
export function frameUrls(mediaId: string | null | undefined): string[] {
  const kind = mediaKind(mediaId);
  if (kind === 'drawing') {
    const id = encodeURIComponent(mediaId!.slice(2));
    return [`/exmedia/ek/${id}/relaxation`, `/exmedia/ek/${id}/tension`];
  }
  if (!mediaId || kind !== 'frames') return [];
  const id = mediaId.startsWith('~') ? mediaId.slice(1) : mediaId;
  return [`/exmedia/frame/${encodeURIComponent(id)}/0`, `/exmedia/frame/${encodeURIComponent(id)}/1`];
}

/** Лёгкое статичное превью для сеток и списков — первый кадр. */
export function thumbUrl(mediaId: string | null | undefined): string | null {
  return frameUrls(mediaId)[0] ?? null;
}

/** Статичное превью (первый кадр). */
export function imageUrl(mediaId: string | null | undefined): string | null {
  return thumbUrl(mediaId);
}

/** URL воспроизведения кастомного видео тренера: blob/http как есть, иначе через воркер. */
export function videoUrl(fileId: string): string {
  return fileId.startsWith('blob:') || fileId.startsWith('http') ? fileId : `/api/media/${encodeURIComponent(fileId)}`;
}

/** URL фото-прогресса: blob/http как есть (мок/загрузка), иначе Telegram-файл через воркер. */
export function photoUrl(fileId: string): string {
  return fileId.startsWith('blob:') || fileId.startsWith('http') ? fileId : `/api/media/${encodeURIComponent(fileId)}`;
}
