/**
 * Technique media URLs.
 * Гифки: зеркало ExerciseDB-медиа (bootstrapping-lab/exercisedb-api, файлы в git).
 *   ⚠ у этого медиа спорный правовой статус (см. hasaneyldrm/exercises-dataset README) —
 *   для белого продакшна замените EXERCISE_MEDIA_BASE_URL на свой бакет.
 * Кадры-пары (старт/финиш): free-exercise-db (PUBLIC DOMAIN) — фолбэк.
 * mediaId: 'g:<id>' → гифка; иначе — id упражнения free-exercise-db.
 * Always pair with onError fallback (README §Assets).
 */
// Медиа техники грузим с ТОГО ЖЕ origin через воркер (/exmedia/*), а не напрямую с
// jsDelivr: прямой внешний CDN у части клиентов в РФ режется DPI, из-за чего техника
// не грузилась. Воркер тянет с jsDelivr со своей стороны и кэширует на краю.
/** Кадры техники: [gif] (сама анимируется) или [старт, финиш] (чередуем). */
export function frameUrls(mediaId: string | null | undefined): string[] {
  if (!mediaId) return [];
  if (mediaId.startsWith('g:')) return [`/exmedia/gif/${encodeURIComponent(mediaId.slice(2))}`];
  return [`/exmedia/frame/${encodeURIComponent(mediaId)}/0`, `/exmedia/frame/${encodeURIComponent(mediaId)}/1`];
}

/**
 * Лёгкое статичное превью 180×180 (~6 КБ против ~93 КБ у анимации) — для сеток,
 * списков и карточек упражнений. Анимацию (frameUrls) оставляем там, где она
 * действительно нужна: в разборе техники.
 */
export function thumbUrl(mediaId: string | null | undefined): string | null {
  if (!mediaId) return null;
  if (mediaId.startsWith('g:')) return `/exmedia/thumb/${encodeURIComponent(mediaId.slice(2))}`;
  return `/exmedia/frame/${encodeURIComponent(mediaId)}/0`;
}

/** Статичное превью (первый кадр / гифка). */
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
