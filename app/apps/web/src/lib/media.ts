/**
 * Technique media URLs — free-exercise-db (yuhonas), PUBLIC DOMAIN (Unlicense):
 * можно использовать коммерчески. У каждого упражнения два кадра (старт/финиш),
 * mediaId = id упражнения в датасете (например 'Barbell_Curl').
 * Always pair with onError fallback (README §Assets).
 */
const CDN = 'https://cdn.jsdelivr.net/gh/yuhonas/free-exercise-db@main/exercises';

/** Оба кадра техники: [старт, финиш]. Пусто, если медиа нет. */
export function frameUrls(mediaId: string | null | undefined): string[] {
  if (!mediaId) return [];
  return [`${CDN}/${mediaId}/0.jpg`, `${CDN}/${mediaId}/1.jpg`];
}

/** Первый кадр (статичное превью). */
export function imageUrl(mediaId: string | null | undefined): string | null {
  if (!mediaId) return null;
  return `${CDN}/${mediaId}/0.jpg`;
}
