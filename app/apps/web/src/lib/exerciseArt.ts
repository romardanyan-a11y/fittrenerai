import { CURATED_PD_MEDIA, PD_EXERCISE_MAP, PD_MEDIA_MAP } from '@fit/shared/data';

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
  if (mediaId?.startsWith('g:')) return `${__XDB_BASE__}/${encodeURIComponent(mediaId.slice(2))}.gif`;
  const byExercise = exerciseId
    ? PD_EXERCISE_MAP[exerciseId] ?? CURATED_PD_MEDIA[exerciseId] ?? null
    : null;
  const byMedia = mediaId && !mediaId.startsWith('~') && !mediaId.includes(':') ? mediaId : null;
  const key = (byExercise && BY_PD[byExercise]) || (byMedia && BY_PD[byMedia]) || null;
  return key ? `${__XDB_BASE__}/${encodeURIComponent(key)}.gif` : null;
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
