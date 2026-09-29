/**
 * Медиа техники упражнений.
 *
 * Источники, по приоритету (выбирает API, см. mediaIdFor):
 *   'v:<id>'  — своё видео из бакета;
 *   'e:<id>'  — рисунок Everkinetic (CC BY-SA 4.0): векторные кадры
 *               «расслабление/напряжение», линии перекрашиваются под тему;
 *   '<id>'    — пара кадров «старт/финиш» из free-exercise-db (public domain),
 *               переведённых в контурный рисунок (apps/web/scripts/exdraw.py) —
 *               чтобы все картинки каталога были в одном стиле, а не фото
 *               вперемешку с рисунками. Лежат в public/exdraw/<id>/<0|1>.webp.
 * Префикс '~' — картинка похожего движения (см. isSimilarMedia).
 *   'g:<key>' — анимация ExerciseDB (© Gym Visual; разрешение правообладателя — 29.09.2026),
 *               адрес и перекраска — lib/exerciseArt.ts, раздаёт воркер (/exmedia/xdb).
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
export type MediaKind = 'video' | 'drawing' | null;
export function mediaKind(mediaId: string | null | undefined): MediaKind {
  if (!mediaId) return null;
  return mediaId.startsWith('v:') ? 'video' : 'drawing';
}

/** id без пометки «похожее». */
function bare(mediaId: string): string {
  return mediaId.startsWith('~') ? mediaId.slice(1) : mediaId;
}

/** Чья картинка — лицензия Everkinetic требует подписи, фото PD подписываем из вежливости. */
export function mediaCredit(mediaId: string | null | undefined): { text: string; href: string } | null {
  if (mediaKind(mediaId) !== 'drawing') return null;
  if (bare(mediaId!).startsWith('g:')) return { text: 'Анимация: Gym Visual · ExerciseDB', href: 'https://gymvisual.com' };
  return bare(mediaId!).startsWith('e:')
    ? { text: 'Рисунок: Everkinetic · CC BY-SA 4.0', href: 'https://github.com/everkinetic/data' }
    : { text: 'Рисунок по фото free-exercise-db · общественное достояние', href: 'https://github.com/yuhonas/free-exercise-db' };
}

/** URL видео техники (свой бакет через воркер /exmedia/v/<id>, кэш на краю 30 дней). */
export function videoTechniqueUrl(mediaId: string | null | undefined): string | null {
  return mediaId?.startsWith('v:') ? `/exmedia/v/${encodeURIComponent(mediaId.slice(2))}` : null;
}

/** Кадры техники: [старт, финиш] — чередуем, получается «живое» превью. */
export function frameUrls(mediaId: string | null | undefined): string[] {
  if (mediaKind(mediaId) !== 'drawing') return [];
  const id = bare(mediaId!);
  if (id.startsWith('e:')) {
    const ek = encodeURIComponent(id.slice(2));
    return [`/exmedia/ek/${ek}/relaxation`, `/exmedia/ek/${ek}/tension`];
  }
  // анимация ExerciseDB — одна гифка, анимируется сама
  if (id.startsWith('g:')) return [`/exmedia/xdb/${encodeURIComponent(id.slice(2))}.gif`];
  return [`/exdraw/${encodeURIComponent(id)}/0.webp`, `/exdraw/${encodeURIComponent(id)}/1.webp`];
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
  return fileId.startsWith('blob:') || fileId.startsWith('http') || fileId.startsWith('data:') ? fileId : `/api/media/${encodeURIComponent(fileId)}`;
}
