import { readinessColor } from '@fit/domain';
import type { MuscleReadiness, Sex, MuscleSlug } from '@fit/shared';
import { BODY, type BodyPartPaths } from './body/atlas.js';

/**
 * Анатомическая карта мышц v3 — реальные контуры тела и мышечных групп из
 * react-native-body-highlighter (MIT). Готовность — чернилами (readinessInk), нагрузка —
 * светофором readinessColor. Мужская/женская фигура из client.sex.
 */

type Theme = 'dark' | 'light';

/**
 * Готовность чернилами (облик «Мел и гриф», выбор владельца 02.10.2026 — «чёрное и серое»):
 * отдохнувшая мышца густая, наполовину — серая, уставшая — бледная. Светофор остался у карт
 * нагрузки (отчёт, тренировка): там цвет значит «сколько забили», и чернила читались бы
 * наоборот — их переводим вместе с экраном тренировки.
 */
export function readinessInk(score: number | null | undefined, theme: Theme): string {
  if (score == null) return 'var(--idle)';
  const t = Math.max(0, Math.min(100, score)) / 100;
  const l = theme === 'dark' ? 32 + 62 * t : 84 - 74 * t;
  return `hsl(220 3% ${l.toFixed(1)}%)`;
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
  ink,
  onSelect,
}: {
  view: 'front' | 'back';
  sex: Sex;
  scores: Map<MuscleSlug, number | null>;
  theme: Theme;
  ink: boolean;
  onSelect?: (m: MuscleSlug) => void;
}) {
  const side = BODY[sex][view];
  return (
    // height в процентах здесь не работает: у колонки высота auto, ссылка круговая,
    // и браузер отдавал колонке ровно высоту картинки — подпись «Спереди/Сзади»
    // вываливалась из блока и наезжала на легенду. Фиксированная высота + viewBox
    // держат обе фигуры одного размера и подпись внутри потока.
    <svg viewBox={side.viewBox} style={{ display: 'block', width: '100%', height: FIGURE_HEIGHT }}>
      {/* мышцы + части тела */}
      <g stroke={theme === 'dark' ? 'rgba(0,0,0,.45)' : 'rgba(255,255,255,.6)'} strokeWidth={1}>
        {side.parts.map((p) => {
          const { score, muscle, silhouette } = scoreFor(p.slug, view, scores);
          const fill = silhouette ? 'var(--surface-2)' : ink ? readinessInk(score, theme) : readinessColor(score, theme);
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
  ink = false,
  onSelect,
}: {
  readiness: MuscleReadiness[];
  sex: Sex | null;
  theme: Theme;
  /** готовность чернилами (главная клиента, карточка клиента); без него — светофор нагрузки */
  ink?: boolean;
  onSelect?: (m: MuscleSlug) => void;
}) {
  const scores = new Map<MuscleSlug, number | null>(readiness.map((r) => [r.muscle, r.score]));
  const sexResolved: Sex = sex ?? 'male';
  return (
    <div style={{ display: 'flex', gap: 6, justifyContent: 'center', alignItems: 'flex-start', paddingBottom: 6 }}>
      <div style={{ flex: 1, maxWidth: 150 }}>
        <MuscleFigure view="front" sex={sexResolved} scores={scores} theme={theme} ink={ink} onSelect={onSelect} />
        <div style={{ textAlign: 'center', fontSize: 11, color: 'var(--text-mute)', marginTop: 6 }}>Спереди</div>
      </div>
      <div style={{ flex: 1, maxWidth: 150 }}>
        <MuscleFigure view="back" sex={sexResolved} scores={scores} theme={theme} ink={ink} onSelect={onSelect} />
        <div style={{ textAlign: 'center', fontSize: 11, color: 'var(--text-mute)', marginTop: 6 }}>Сзади</div>
      </div>
    </div>
  );
}

/** Подпись к карте готовности — те же чернила, что на фигуре. */
export function ReadinessLegend({ theme }: { theme: Theme }) {
  const items = [
    { c: readinessInk(90, theme), t: 'Готова' },
    { c: readinessInk(57, theme), t: 'Частично' },
    { c: readinessInk(20, theme), t: 'Утомлена' },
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
