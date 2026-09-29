import { create } from 'zustand';
import { CURATED_PD_MEDIA, PD_EXERCISE_MAP, PD_MEDIA_MAP } from '@fit/shared/data';

/**
 * Анимации ExerciseDB (© Gym Visual) и их перекраска в «синий рентген», как у Symmetry.
 *
 * Включаются ТОЛЬКО адресом VITE_XDB_MEDIA_BASE (при сборке). В рабочей сборке он не задан — там
 * этих картинок нет вовсе (лицензия не куплена). После покупки: файлы в своё хранилище
 * (лицензия разрешает self-hosted), адрес — в сборку. До покупки — только локальная
 * тестовая сборка владельца «для себя», не выкладывается (см. HANDOFF).
 */
// __XDB_BASE__ — константа сборки (vite.config.ts): при пустой условия ниже известны заранее,
// и сборщик выбрасывает весь подбор вместе с таблицами (иначе +30 КБ всем)
export const XDB_ENABLED = __XDB_BASE__ !== '';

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
  const byExercise = exerciseId
    ? PD_EXERCISE_MAP[exerciseId] ?? CURATED_PD_MEDIA[exerciseId] ?? null
    : null;
  const byMedia = mediaId && !mediaId.startsWith('~') && !mediaId.includes(':') ? mediaId : null;
  const key = (byExercise && BY_PD[byExercise]) || (byMedia && BY_PD[byMedia]) || null;
  return key ? `${__XDB_BASE__}/${encodeURIComponent(key)}.gif` : null;
}

export type ArtStyle = 'original' | 'xray';

/**
 * Перекраска на лету, без копий файлов: инверсия делает фон чёрным, а фигуру светлой;
 * красные мышцы после инверсии — голубые, hue-rotate доводит их до синего. Серая фигура
 * от поворота оттенка не меняется — так получается «рентген» с синими мышцами.
 */
export const XRAY_FILTER = 'invert(1) hue-rotate(28deg) saturate(1.35) contrast(1.06)';

const KEY = 'fit.artStyle';
function load(): ArtStyle {
  try { return localStorage.getItem(KEY) === 'original' ? 'original' : 'xray'; } catch { return 'xray'; }
}
export const useArtStyle = create<{ style: ArtStyle; set: (s: ArtStyle) => void }>((set) => ({
  style: load(),
  set: (style) => {
    try { localStorage.setItem(KEY, style); } catch { /* приватный режим — живём без памяти */ }
    set({ style });
  },
}));
