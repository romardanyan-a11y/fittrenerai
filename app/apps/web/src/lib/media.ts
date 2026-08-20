/**
 * Медиа техники упражнений.
 *
 * Источник один — free-exercise-db (public domain, Unlicense): пара кадров
 * «старт/финиш» на упражнение. Анимации exercisedb (© Gym Visual) не используем,
 * пока не куплена лицензия — упражнения без пары в PD-базе показывают иконку.
 *
 * Грузим с того же origin через воркер (/exmedia/*): прямой внешний CDN у части
 * клиентов в РФ режется DPI, из-за чего техника не открывалась.
 */

/** Кадры техники: [старт, финиш] — чередуем, получается «живое» превью. */
export function frameUrls(mediaId: string | null | undefined): string[] {
  if (!mediaId) return [];
  return [`/exmedia/frame/${encodeURIComponent(mediaId)}/0`, `/exmedia/frame/${encodeURIComponent(mediaId)}/1`];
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
