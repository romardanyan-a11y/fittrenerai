import React from 'react';
import { readinessColor } from '@fit/domain';
import type { MuscleReadiness, Sex, MuscleSlug } from '@fit/shared';

/**
 * Data-driven anatomy map v2 — стилизованная «атлетичная» фигура.
 * Мышцы — скульптурные пластины с зазорами, окрашены readinessColor
 * (та же шкала, что «Сетка зон»). Пол — из client.sex (женская фигура ýже в плечах).
 *
 * viewBox 200×470, ось симметрии x=100. Парные мышцы описаны справа и зеркалятся.
 */

type Theme = 'dark' | 'light';

interface Shape {
  d: string;
  /** mirror across the centreline to make the symmetric pair */
  pair?: boolean;
}

/* ------------------------------- silhouette ------------------------------- */
/** Половина силуэта (правая) — зеркалится; голова отдельно. */
function silhouetteHalf(sex: Sex): string {
  const sh = sex === 'female' ? 136 : 145; // ширина плеч
  const wa = sex === 'female' ? 116 : 121; // талия
  const hip = sex === 'female' ? 134 : 130; // таз
  return [
    // шея → плечо → рука (со свободным зазором от корпуса) → кисть
    `M100 50 L109 52 C118 54 126 57 ${sh - 5} 62`,
    `C${sh + 6} 66 ${sh + 12} 74 ${sh + 13} 84`,
    `L${sh + 21} 148 C${sh + 23} 168 ${sh + 21} 186 ${sh + 15} 202`,
    `C${sh + 13} 210 ${sh + 15} 214 ${sh + 13} 219`, // запястье
    `C${sh + 16} 228 ${sh + 12} 235 ${sh + 5} 233`,  // кисть
    `C${sh - 1} 230 ${sh - 3} 222 ${sh - 2} 214`,
    `L${sh - 8} 160 L${sh - 12} 120`,
    // подмышка → латы → талия → таз
    `C${sh - 14} 104 ${sh - 16} 96 ${sh - 18} 92`,
    `L${wa} 150 C${wa - 1} 162 ${wa} 172 ${hip - 26} 182`,
    `C${hip - 6} 192 ${hip} 204 ${hip - 2} 222`,
    // нога: бедро → колено → икра → щиколотка → стопа
    `C${hip - 3} 258 ${hip - 6} 292 ${hip - 12} 318`,
    `C${hip - 14} 326 ${hip - 14} 334 ${hip - 12} 342`,
    `C${hip - 10} 368 ${hip - 12} 394 ${hip - 18} 418`,
    `C${hip - 19} 430 ${hip - 20} 438 ${hip - 19} 444`, // щиколотка
    `L${hip - 6} 452 C${hip - 4} 458 ${hip - 8} 462 ${hip - 14} 461`,
    `L${hip - 30} 458 C${hip - 34} 454 ${hip - 34} 448 ${hip - 32} 442`,
    `C${hip - 34} 414 ${hip - 35} 382 ${hip - 33} 348`,
    `C${hip - 34} 336 ${hip - 34} 326 ${hip - 33} 316`,
    `C${hip - 34} 288 ${hip - 34} 258 ${hip - 32} 230`,
    `L100 226 Z`,
  ].join(' ');
}

const HEAD = 'M100 6 C111 6 119 15 119 28 C119 38 113 47 105 50 L95 50 C87 47 81 38 81 28 C81 15 89 6 100 6 Z';

/* ------------------------------- front muscles ------------------------------- */
function frontShapes(sex: Sex): Partial<Record<MuscleSlug, Shape[]>> {
  const pw = sex === 'female' ? 30 : 36; // ширина грудной пластины
  return {
    // верхняя трапеция (видна спереди между шеей и дельтой)
    traps: [{ d: 'M104 54 C114 55 126 58 136 63 C130 68 120 71 110 70 C106 66 104 60 104 54 Z', pair: true }],
    front_delts: [{ d: 'M134 64 C144 65 152 71 156 80 C157 86 152 90 146 88 C139 84 134 74 134 64 Z', pair: true }],
    side_delts: [{ d: 'M152 72 C160 76 165 85 165 96 C164 102 158 104 154 99 C150 91 149 80 152 72 Z', pair: true }],
    chest: [{
      d: `M102 70 C${102 + pw * 0.45} 68 ${102 + pw * 0.9} 74 ${102 + pw} 86 C${102 + pw} 102 ${102 + pw * 0.62} 114 ${102 + pw * 0.28} 116 C108 117 102 114 102 108 Z`,
      pair: true,
    }],
    biceps: [{ d: 'M148 96 C156 96 161 104 162 116 L163 142 C162 152 154 154 149 147 C144 132 144 110 148 96 Z', pair: true }],
    forearms: [{ d: 'M150 152 C157 151 162 158 163 168 L164 196 C163 205 156 207 152 200 C148 185 147 166 150 152 Z', pair: true }],
    // пресс: 3 кубика + нижний сегмент (правая колонка, зеркалится)
    abs: [
      { d: 'M102 122 L114 124 C115 124 116 125 116 127 L115 138 C115 140 114 141 112 141 L102 140 Z', pair: true },
      { d: 'M102 145 L112 146 C114 146 115 147 115 149 L114 160 C114 162 113 163 111 163 L102 162 Z', pair: true },
      { d: 'M102 167 L111 168 C113 168 114 169 114 171 L113 182 C113 184 112 185 110 184 L102 184 Z', pair: true },
      { d: 'M102 189 L110 189 C112 190 113 191 112 193 L108 214 C106 218 102 219 102 214 Z', pair: true },
    ],
    obliques: [{ d: 'M118 128 C124 134 127 150 125 168 C124 180 120 190 116 196 C114 180 114 150 118 128 Z', pair: true }],
    quads: [
      // прямая мышца бедра (центр)
      { d: 'M108 230 C118 228 126 238 127 258 C128 286 124 310 117 322 C111 312 106 280 106 254 C106 244 106 236 108 230 Z', pair: true },
      // латеральная широкая (внешняя)
      { d: 'M128 240 C133 248 134 268 132 290 C130 306 126 316 122 320 C126 300 128 268 128 240 Z', pair: true },
    ],
    adductors: [{ d: 'M102 230 C108 232 111 244 110 262 C109 278 106 288 102 292 Z', pair: true }],
    calves: [{ d: 'M106 348 C114 344 121 352 122 368 C123 388 119 404 113 410 C107 400 104 372 106 348 Z', pair: true }],
  };
}

/* ------------------------------- back muscles ------------------------------- */
function backShapes(_sex: Sex): Partial<Record<MuscleSlug, Shape[]>> {
  return {
    // трапеция: ромб от шеи к плечам и вниз к середине спины
    traps: [{ d: 'M100 54 C112 55 126 60 136 66 C128 74 116 80 108 92 C104 106 102 124 100 138 L100 54 Z', pair: true }],
    rear_delts: [{ d: 'M138 66 C148 68 155 75 158 85 C158 92 152 95 146 92 C140 86 137 76 138 66 Z', pair: true }],
    triceps: [{ d: 'M148 98 C156 97 162 105 163 118 L163 144 C162 154 154 156 149 149 C144 133 144 112 148 98 Z', pair: true }],
    forearms: [{ d: 'M150 154 C157 153 162 160 163 170 L164 196 C163 205 156 207 152 200 C148 186 147 168 150 154 Z', pair: true }],
    // латы: крыло от подмышки к талии
    lats: [{
      d: 'M104 96 C116 98 128 104 134 114 C138 128 134 148 124 164 C116 174 108 180 103 182 C102 154 102 122 104 96 Z',
      pair: true,
    }],
    lower_back: [{ d: 'M102 158 C108 160 112 170 112 184 C112 196 108 206 102 210 Z', pair: true }],
    glutes: [{ d: 'M102 216 C116 214 128 222 129 238 C129 252 118 260 106 258 C102 256 101 250 101 244 Z', pair: true }],
    hamstrings: [{ d: 'M106 264 C118 262 127 272 128 292 C128 314 122 330 115 336 C109 326 105 296 106 264 Z', pair: true }],
    calves: [{ d: 'M105 348 C115 342 123 352 124 370 C125 392 119 408 112 412 C106 400 103 372 105 348 Z', pair: true }],
  };
}

const MIRROR = 'translate(200,0) scale(-1,1)';

function MuscleFigure({
  view,
  sex,
  scores,
  theme,
  onSelect,
}: {
  view: 'front' | 'back';
  sex: Sex;
  scores: Map<MuscleSlug, number | null>;
  theme: Theme;
  onSelect?: (m: MuscleSlug) => void;
}) {
  const shapes = view === 'front' ? frontShapes(sex) : backShapes(sex);
  const half = silhouetteHalf(sex);
  return (
    <svg viewBox="0 0 200 470" width="100%" height="100%" style={{ display: 'block' }}>
      <defs>
        <filter id="mm-soft" x="-20%" y="-20%" width="140%" height="140%">
          <feGaussianBlur stdDeviation="0.4" />
        </filter>
      </defs>

      {/* силуэт */}
      <g fill="var(--surface-2)" stroke="var(--line)" strokeWidth={1.1} strokeLinejoin="round">
        <path d={HEAD} />
        <path d={half} />
        <path d={half} transform={MIRROR} />
      </g>

      {/* мышцы, окрашенные готовностью */}
      <g filter="url(#mm-soft)">
        {Object.entries(shapes).map(([slug, list]) =>
          (list as Shape[]).map((sh, i) => {
            const score = scores.get(slug as MuscleSlug) ?? null;
            const fill = readinessColor(score, theme);
            const common = {
              d: sh.d,
              fill,
              opacity: score == null ? 0.4 : 0.95,
              stroke: theme === 'dark' ? 'rgba(0,0,0,.35)' : 'rgba(255,255,255,.5)',
              strokeWidth: 0.7,
              onClick: () => onSelect?.(slug as MuscleSlug),
              style: {
                cursor: onSelect ? 'pointer' : 'default',
                transition: 'fill .4s ease, opacity .4s ease',
              } as React.CSSProperties,
            };
            const els = [<path key={`${slug}-${i}`} {...common} />];
            if (sh.pair) els.push(<path key={`${slug}-${i}-m`} {...common} transform={MIRROR} />);
            return els;
          }),
        )}
      </g>
    </svg>
  );
}

export function MuscleMap({
  readiness,
  sex,
  theme,
  onSelect,
}: {
  readiness: MuscleReadiness[];
  sex: Sex | null;
  theme: Theme;
  onSelect?: (m: MuscleSlug) => void;
}) {
  const scores = new Map<MuscleSlug, number | null>(readiness.map((r) => [r.muscle, r.score]));
  const sexResolved: Sex = sex ?? 'male';
  return (
    <div style={{ display: 'flex', gap: 6, justifyContent: 'center', paddingBottom: 6 }}>
      <div style={{ flex: 1, maxWidth: 150 }}>
        <MuscleFigure view="front" sex={sexResolved} scores={scores} theme={theme} onSelect={onSelect} />
        <div style={{ textAlign: 'center', fontSize: 11, color: 'var(--text-mute)', marginTop: 6 }}>Спереди</div>
      </div>
      <div style={{ flex: 1, maxWidth: 150 }}>
        <MuscleFigure view="back" sex={sexResolved} scores={scores} theme={theme} onSelect={onSelect} />
        <div style={{ textAlign: 'center', fontSize: 11, color: 'var(--text-mute)', marginTop: 6 }}>Сзади</div>
      </div>
    </div>
  );
}

/** Shared legend used by anatomy + grid views. */
export function ReadinessLegend() {
  const items = [
    { c: 'var(--ready)', t: 'Готова' },
    { c: 'var(--partial)', t: 'Частично' },
    { c: 'var(--fatigued)', t: 'Утомлена' },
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
