import { CORE_XDB_MEDIA, CURATED_PD_MEDIA, PD_EXERCISE_MAP, PD_MEDIA_MAP } from '@fit/shared/data';

/**
 * Анимации ExerciseDB (© Gym Visual) и их перекраска в «синий рентген», как у Symmetry.
 * Владелец получил разрешение правообладателя на использование и перекраску (29.09.2026).
 *
 * Адрес — константа сборки __XDB_BASE__ (vite.config.ts): по умолчанию свой /exmedia/xdb
 * через воркер (прямой CDN у части клиентов в РФ режется); VITE_XDB_MEDIA_BASE=off —
 * выключить, тогда подбор и таблицы выпадают из сборки. С сервера упражнения приходят уже
 * с ключом «g:<key>»; по id упражнения подбираем — для демо и там, где ключа нет.
 */
export function xdbEnabled(): boolean {
  return __XDB_BASE__ !== '';
}

/** media_id ExerciseDB по id картинки free-exercise-db: та же таблица PD_MEDIA_MAP, наоборот. */
const BY_PD: Record<string, string> | null = __XDB_BASE__
  ? Object.fromEntries(Object.entries(PD_MEDIA_MAP).map(([xdb, pd]) => [pd, xdb]))
  : null;

/**
 * URL анимации упражнения или null (нет пары / выключено). Ищем по упражнению: у базовых
 * (жим, присед…) показывается рисунок Everkinetic, а пара с ExerciseDB есть только через
 * их фото-ключ в каталоге. Без id упражнения — по самой картинке. «Похожее» (~) не подменяем.
 */
export function xdbGifUrl(mediaId: string | null | undefined, exerciseId?: string | null): string | null {
  if (!__XDB_BASE__ || !BY_PD) return null;
  // с сервера — уже ключ анимации
  if (mediaId?.startsWith('g:')) return gifUrl(mediaId.slice(2));
  // ядро каталога без пары через кадры — подобрано вручную (shared/data/core-xdb-media.ts)
  const core = exerciseId ? CORE_XDB_MEDIA[exerciseId] : undefined;
  if (core) return gifUrl(core);
  const byExercise = exerciseId
    ? PD_EXERCISE_MAP[exerciseId] ?? CURATED_PD_MEDIA[exerciseId] ?? null
    : null;
  const byMedia = mediaId && !mediaId.startsWith('~') && !mediaId.includes(':') ? mediaId : null;
  const key = (byExercise && BY_PD[byExercise]) || (byMedia && BY_PD[byMedia]) || null;
  return key ? gifUrl(key) : null;
}

/**
 * Откуда грузить анимацию. Через свой воркер (workers.dev) у российских провайдеров
 * ответы Cloudflare обрываются после первых ~16–19 КБ (проверено 08.10.2026: гифка 72 КБ
 * приходила обрезанной за 40 с, тот же файл с jsDelivr — за 0,2 с), и вместо анимации был
 * значок. Поэтому по умолчанию — напрямую с jsDelivr (тот же источник, что у воркера), а
 * свой адрес — запасной: у части клиентов режется уже jsDelivr (xdbFallback).
 */
const XDB_DIRECT = 'https://cdn.jsdelivr.net/gh/bootstrapping-lab/exercisedb-api@main/media';
const PROXY_DEFAULT = '/exmedia/xdb';
function gifUrl(key: string): string {
  const file = `${encodeURIComponent(key)}.gif`;
  return __XDB_BASE__ === PROXY_DEFAULT ? `${XDB_DIRECT}/${file}` : `${__XDB_BASE__}/${file}`;
}

/** Не загрузилась напрямую — тот же файл через свой воркер; null — запасного нет. */
export function xdbFallback(src: string): string | null {
  if (!src.startsWith(`${XDB_DIRECT}/`) || __XDB_BASE__ !== PROXY_DEFAULT) return null;
  return `${PROXY_DEFAULT}/${src.slice(XDB_DIRECT.length + 1)}`;
}

/**
 * onError для <img> с анимацией: первый раз меняет адрес на запасной и возвращает true
 * (ошибку не показывать), второй — false (значит, не загрузилась нигде).
 */
export function retryGif(img: HTMLImageElement): boolean {
  if (img.dataset.fallback) return false;
  const next = xdbFallback(img.src);
  if (!next) return false;
  img.dataset.fallback = '1';
  img.src = next;
  return true;
}

/**
 * Перекраска на лету, без копий файлов: инверсия делает фон чёрным, а фигуру светлой;
 * красные мышцы после инверсии — голубые, hue-rotate доводит их до синего. Серая фигура
 * от поворота оттенка не меняется — так получается «негатив» с синими мышцами.
 *
 * Только так, без выбора «как есть» (решение владельца, 29.09.2026): все упражнения —
 * в одном стиле; у упражнения без анимации вместо фото или рисунка — значок.
 */
export const XRAY_FILTER = 'invert(1) hue-rotate(28deg) saturate(1.35) contrast(1.06)';

/**
 * «Негатив» кладём на грифель мира «Мел и гриф» (--slate), а не в чёрную коробку: чёрный
 * фон кадра растворяется в грифеле (screen), и фигура выглядит как нарисованная мелом на
 * доске. Стиль кадра — тот же, что выбрал владелец (29.09); меняется только подложка.
 * Разбор Impeccable 04.10: «гифка в чёрной коробке» — категорийный дефолт, а не наш зал.
 */
export const XRAY_GROUND = 'var(--slate)';
export const XRAY_BLEND = 'screen' as const;
