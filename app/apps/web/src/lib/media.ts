/**
 * Technique media URLs.
 * Гифки: зеркало ExerciseDB-медиа (bootstrapping-lab/exercisedb-api, файлы в git).
 *   ⚠ у этого медиа спорный правовой статус (см. hasaneyldrm/exercises-dataset README) —
 *   для белого продакшна замените EXERCISE_MEDIA_BASE_URL на свой бакет.
 * Кадры-пары (старт/финиш): free-exercise-db (PUBLIC DOMAIN) — фолбэк.
 * mediaId: 'g:<id>' → гифка; иначе — id упражнения free-exercise-db.
 * Always pair with onError fallback (README §Assets).
 */
const GIF_CDN = 'https://cdn.jsdelivr.net/gh/bootstrapping-lab/exercisedb-api@main/media';
const FRAMES_CDN = 'https://cdn.jsdelivr.net/gh/yuhonas/free-exercise-db@main/exercises';

/** Кадры техники: [gif] (сама анимируется) или [старт, финиш] (чередуем). */
export function frameUrls(mediaId: string | null | undefined): string[] {
  if (!mediaId) return [];
  if (mediaId.startsWith('g:')) return [`${GIF_CDN}/${mediaId.slice(2)}.gif`];
  return [`${FRAMES_CDN}/${mediaId}/0.jpg`, `${FRAMES_CDN}/${mediaId}/1.jpg`];
}

/** Статичное превью (первый кадр / гифка). */
export function imageUrl(mediaId: string | null | undefined): string | null {
  return frameUrls(mediaId)[0] ?? null;
}

/** URL воспроизведения кастомного видео тренера: blob/http как есть, иначе через воркер. */
export function videoUrl(fileId: string): string {
  return fileId.startsWith('blob:') || fileId.startsWith('http') ? fileId : `/api/media/${encodeURIComponent(fileId)}`;
}

/** URL фото-прогресса: blob/http как есть (мок/загрузка), иначе Telegram-файл через воркер. */
export function photoUrl(fileId: string): string {
  return fileId.startsWith('blob:') || fileId.startsWith('http') ? fileId : `/api/media/${encodeURIComponent(fileId)}`;
}
