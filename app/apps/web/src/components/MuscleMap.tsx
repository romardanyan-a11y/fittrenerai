import type { MuscleReadiness, Sex, MuscleSlug } from '@fit/shared';
import { BODY, type BodyPartPaths } from './body/atlas.js';

/**
 * Анатомическая карта мышц v3 — реальные контуры тела и мышечных групп из
 * react-native-body-highlighter (MIT). Готовность и нагрузка — светофором приглушённых
 * тонов (readinessColor). Мужская/женская фигура из client.sex.
 */

type Theme = 'dark' | 'light';

/**
 * Готовность светофором (владелец 06.10.2026: «всё-таки светофором, только цвета подходящие»):
 * устала — кирпич, частично — охра, готова — приглушённая зелень, с плавным переходом. Не
 * кислотные цвета старого облика и не красный блина: красный в «Мелу и грифе» — только у
 * главного действия, у кирпича другой тон. На графите — те же тона чуть светлее.
 * Карты нагрузки (тренировка, «Что поработало») — той же шкалой: нагруженное — кирпич.
 */
const STOPS: Record<Theme, [string, string, string]> = {
  // устала — кирпич, частично — охра, готова — приглушённая зелень
  light: ['#c4553f', '#d69a2d', '#3f8c5e'],
  dark: ['#dd6b54', '#deab46', '#52a877'],
};

// Смешиваем в OKLab — как видит глаз: по кругу оттенков переход «охра → зелень» шёл через
// салатовый (лайм) и выглядел кислотным светофором; здесь середина — спокойная олива
type Lab = [number, number, number];
const toLin = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const toSrgb = (c: number) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);
function hexToLab(hex: string): Lab {
  const [r, g, b] = [1, 3, 5].map((i) => toLin(parseInt(hex.slice(i, i + 2), 16) / 255)) as [number, number, number];
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}
function labToRgb([L, A, B]: Lab): string {
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
  const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
  const s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
  const rgb = [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s];
  return `rgb(${rgb.map((c) => Math.round(Math.max(0, Math.min(1, toSrgb(c))) * 255)).join(' ')})`;
}
const LAB: Record<Theme, [Lab, Lab, Lab]> = {
  light: STOPS.light.map(hexToLab) as [Lab, Lab, Lab],
  dark: STOPS.dark.map(hexToLab) as [Lab, Lab, Lab],
};

export function readinessColor(score: number | null | undefined, theme: Theme): string {
  if (score == null) return 'var(--idle)';
  const t = Math.max(0, Math.min(100, score)) / 100;
  const [a, b] = t < 0.5 ? [LAB[theme][0], LAB[theme][1]] : [LAB[theme][1], LAB[theme][2]];
  const k = t < 0.5 ? t / 0.5 : (t - 0.5) / 0.5;
  return labToRgb([a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k]);
}

/**
 * Нагрузка недели по плану — оттенками красного блина (цвет тренировки, Plate Meaning Rule):
 * чуть задетая мышца — бледно-розовая, главная мышца недели — красная. Не светофор: это не
 * «устала / готова», а сколько работы запланировано. score — доля от самой нагруженной, 0…100.
 */
const PLAN_STOPS: Record<Theme, [Lab, Lab]> = {
  light: [hexToLab('#f6d6d3'), hexToLab('#c8211f')],
  dark: [hexToLab('#4d2827'), hexToLab('#ff6b66')],
};
export function planLoadColor(score: number | null | undefined, theme: Theme): string {
  if (score == null) return 'var(--idle)';
  const k = Math.max(0, Math.min(100, score)) / 100;
  const [a, b] = PLAN_STOPS[theme];
  return labToRgb([a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k]);
}

/** атлас-slug → наш MuscleSlug (или спец-обработка дельт по стороне) */
const SLUG_MAP: Record<string, MuscleSlug | 'delts' | 'silhouette'> = {
  chest: 'chest',
  abs: 'abs',
  obliques: 'obliques',
  biceps: 'biceps',
  triceps: 'triceps',
  forearm: 'forearms',
  deltoids: 'delts', // front→front/side delts, back→rear delts
  trapezius: 'traps',
  'upper-back': 'lats',
  'lower-back': 'lower_back',
  gluteal: 'glutes',
  hamstring: 'hamstrings',
  quadriceps: 'quads',
  adductors: 'adductors',
  calves: 'calves',
  tibialis: 'calves',
  // не-мышечные части — рисуем как силуэт
  head: 'silhouette',
  hair: 'silhouette',
  neck: 'silhouette',
  hands: 'silhouette',
  feet: 'silhouette',
  knees: 'silhouette',
  ankles: 'silhouette',
};

function scoreFor(
  atlasSlug: string,
  view: 'front' | 'back',
  scores: Map<MuscleSlug, number | null>,
): { score: number | null; muscle: MuscleSlug | null; silhouette: boolean } {
  const mapped = SLUG_MAP[atlasSlug];
  if (!mapped || mapped === 'silhouette') return { score: null, muscle: null, silhouette: true };
  if (mapped === 'delts') {
    if (view === 'back') {
      const s = scores.get('rear_delts') ?? scores.get('shoulders') ?? null;
      return { score: s, muscle: 'rear_delts', silhouette: false };
    }
    const f = scores.get('front_delts');
    const side = scores.get('side_delts');
    const both = [f, side].filter((x): x is number => x != null);
    const s = both.length ? Math.round(both.reduce((a, b) => a + b, 0) / both.length) : scores.get('shoulders') ?? null;
    return { score: s, muscle: 'front_delts', silhouette: false };
  }
  let s = scores.get(mapped) ?? null;
  if (s == null && mapped === 'lats') s = scores.get('back') ?? null;
  if (s == null && mapped === 'back') s = scores.get('lats') ?? null;
  return { score: s, muscle: mapped, silhouette: false };
}

function partPaths(p: BodyPartPaths): string[] {
  if (p.pathArray) return p.pathArray;
  if (!p.path) return [];
  return [...(p.path.common ?? []), ...(p.path.left ?? []), ...(p.path.right ?? [])];
}

/** Высота фигуры. Обе проекции рисуются в одинаковой рамке — подписи идут вровень. */
const FIGURE_HEIGHT = 330;

function MuscleFigure({
  view,
  sex,
  scores,
  theme,
  onSelect,
  colorOf = readinessColor,
  height = FIGURE_HEIGHT,
}: {
  view: 'front' | 'back';
  sex: Sex;
  scores: Map<MuscleSlug, number | null>;
  theme: Theme;
  onSelect?: (m: MuscleSlug) => void;
  colorOf?: (score: number | null | undefined, theme: Theme) => string;
  height?: number;
}) {
  const side = BODY[sex][view];
  return (
    // height в процентах здесь не работает: у колонки высота auto, ссылка круговая,
    // и браузер отдавал колонке ровно высоту картинки — подпись «Спереди/Сзади»
    // вываливалась из блока и наезжала на легенду. Фиксированная высота + viewBox
    // держат обе фигуры одного размера и подпись внутри потока.
    <svg viewBox={side.viewBox} style={{ display: 'block', width: '100%', height }}>
      {/* мышцы + части тела */}
      <g stroke={theme === 'dark' ? 'rgba(0,0,0,.45)' : 'rgba(255,255,255,.6)'} strokeWidth={1}>
        {side.parts.map((p) => {
          const { score, muscle, silhouette } = scoreFor(p.slug, view, scores);
          const fill = silhouette ? 'var(--surface-2)' : colorOf(score, theme);
          const opacity = silhouette ? 1 : score == null ? 0.45 : 0.95;
          return partPaths(p).map((d, i) => (
            <path
              key={`${p.slug}-${i}`}
              d={d}
              fill={fill}
              opacity={opacity}
              onClick={muscle && onSelect ? () => onSelect(muscle) : undefined}
              style={{
                cursor: muscle && onSelect ? 'pointer' : 'default',
                transition: 'fill .4s ease, opacity .4s ease',
              }}
            />
          ));
        })}
      </g>
      {/* контур тела поверх */}
      <path d={side.outline} fill="none" stroke="var(--line)" strokeWidth={2.5} strokeLinecap="round" />
    </svg>
  );
}

export function MuscleMap({
  readiness,
  sex,
  theme,
  onSelect,
  colorOf,
  height,
}: {
  readiness: Pick<MuscleReadiness, 'muscle' | 'score'>[];
  sex: Sex | null;
  theme: Theme;
  onSelect?: (m: MuscleSlug) => void;
  /** своя шкала цвета (нагрузка недели по плану — planLoadColor); по умолчанию — готовность */
  colorOf?: (score: number | null | undefined, theme: Theme) => string;
  /** высота фигуры, px; по умолчанию 330 */
  height?: number;
}) {
  const scores = new Map<MuscleSlug, number | null>(readiness.map((r) => [r.muscle, r.score]));
  const sexResolved: Sex = sex ?? 'male';
  return (
    <div style={{ display: 'flex', gap: 6, justifyContent: 'center', alignItems: 'flex-start', paddingBottom: 6 }}>
      <div style={{ flex: 1, maxWidth: 150 }}>
        <MuscleFigure view="front" sex={sexResolved} scores={scores} theme={theme} onSelect={onSelect} colorOf={colorOf} height={height} />
        <div style={{ textAlign: 'center', fontSize: 11, color: 'var(--text-mute)', marginTop: 6 }}>Спереди</div>
      </div>
      <div style={{ flex: 1, maxWidth: 150 }}>
        <MuscleFigure view="back" sex={sexResolved} scores={scores} theme={theme} onSelect={onSelect} colorOf={colorOf} height={height} />
        <div style={{ textAlign: 'center', fontSize: 11, color: 'var(--text-mute)', marginTop: 6 }}>Сзади</div>
      </div>
    </div>
  );
}

/** Подпись к карте — те же цвета, что на фигуре. Для нагрузки — свои слова (load). */
export function ReadinessLegend({ theme, load }: { theme: Theme; load?: boolean }) {
  const items = load
    ? [
      { c: readinessColor(10, theme), t: 'Больше всего' },
      { c: readinessColor(50, theme), t: 'Средне' },
      { c: readinessColor(90, theme), t: 'Чуть-чуть' },
    ]
    : [
      { c: readinessColor(90, theme), t: 'Готова' },
      { c: readinessColor(55, theme), t: 'Частично' },
      { c: readinessColor(15, theme), t: 'Утомлена' },
    ];
  return (
    <div style={{ display: 'flex', gap: 14, justifyContent: 'center', marginTop: 8 }}>
      {items.map((i) => (
        <span key={i.t} style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 11, color: 'var(--text-dim)' }}>
          <span style={{ width: 10, height: 10, borderRadius: 3, background: i.c }} />
          {i.t}
        </span>
      ))}
    </div>
  );
}
