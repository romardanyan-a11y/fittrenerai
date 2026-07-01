import React from 'react';
import { readinessColor } from '@fit/domain';
import type { MuscleReadiness, Sex, MuscleSlug } from '@fit/shared';

/**
 * Data-driven anatomy map. Anatomical muscle contours (ported/adapted from
 * melihcolpan/MuscleMap, MIT) coloured by client readiness on the SAME scale as
 * the grid view (readinessColor). Gender comes from the client `sex` field.
 *
 * viewBox is 200 × 460, centreline x=100. Paired muscles are authored on the
 * right half and mirrored via transform. Fill = readinessColor(score).
 */

type Theme = 'dark' | 'light';

interface Shape {
  d: string;
  /** mirror across the centreline to make the symmetric pair */
  pair?: boolean;
}

/* ------------------------------- silhouette ------------------------------- */
/** Central, symmetric body parts (head, neck, torso, pelvis) — drawn once. */
const SILHOUETTE_CENTER = [
  // head
  'M100 10 C110 10 118 19 118 31 C118 41 111 49 100 49 C89 49 82 41 82 31 C82 19 90 10 100 10 Z',
  // neck
  'M92 47 L108 47 L108 60 C108 64 104 66 100 66 C96 66 92 64 92 60 Z',
  // torso: shoulders -> waist -> pelvis
  'M64 70 C54 74 48 82 47 94 L51 150 C53 168 60 178 70 184 L67 214 C88 220 112 220 133 214 L130 184 C140 178 147 168 149 150 L153 94 C152 82 146 74 136 70 C124 66 112 65 100 65 C88 65 76 66 64 70 Z',
];
/** Side parts (arm + leg) authored on the right, mirrored for the left. */
const SILHOUETTE_SIDE = [
  // right arm (upper + fore)
  'M150 82 C160 86 166 96 166 108 L169 150 C170 166 168 182 163 196 C160 204 153 204 150 196 C146 182 145 166 146 150 L144 104 C144 92 146 86 150 82 Z',
  // right leg (thigh + shin)
  'M133 216 C140 220 144 230 144 246 L142 330 C141 360 138 396 133 424 C132 432 122 432 121 424 C118 396 116 360 116 330 L110 250 C110 232 112 222 118 217 C123 215 128 214 133 216 Z',
  // right foot
  'M120 424 C120 434 128 440 136 438 C142 436 143 430 141 424 Z',
];

/* ------------------------------- front muscles ------------------------------- */
function frontShapes(sex: Sex): Partial<Record<MuscleSlug, Shape[]>> {
  const pecW = sex === 'female' ? 30 : 34; // narrower chest for female model
  return {
    front_delts: [{ d: 'M138 74 C150 76 158 84 159 96 C159 103 152 106 145 102 C139 95 136 84 138 74 Z', pair: true }],
    side_delts: [{ d: 'M158 92 C165 95 168 104 167 115 C166 121 160 122 156 117 C155 107 155 99 158 92 Z', pair: true }],
    chest: [{ d: `M100 82 C${100 + pecW * 0.4} 80 ${100 + pecW} 84 ${100 + pecW} 96 C${100 + pecW} 110 ${100 + pecW * 0.5} 118 100 116 Z`, pair: true }],
    biceps: [{ d: 'M40 108 C47 108 53 116 53 128 L52 150 C51 159 44 160 40 154 C36 142 35 122 40 108 Z', pair: true }],
    forearms: [{ d: 'M37 156 C44 156 49 164 49 176 L47 197 C46 204 40 204 37 198 C33 185 32 170 37 156 Z', pair: true }],
    abs: [{ d: 'M100 120 L112 120 C114 120 115 122 115 125 L114 178 C114 182 108 186 100 187 Z', pair: true }],
    obliques: [{ d: 'M116 126 C122 133 123 152 118 172 C115 158 114 140 115 127 Z', pair: true }],
    quads: [{ d: 'M104 220 C116 220 127 230 127 252 C127 288 119 315 111 318 C106 300 103 262 104 238 C104 228 104 224 104 220 Z', pair: true }],
    adductors: [{ d: 'M100 222 C107 224 110 240 108 262 C106 282 102 292 100 294 Z', pair: true }],
    calves: [{ d: 'M108 330 C118 330 125 340 125 360 C125 386 118 402 112 402 C107 386 106 354 108 330 Z', pair: true }],
  };
}

/* ------------------------------- back muscles ------------------------------- */
function backShapes(_sex: Sex): Partial<Record<MuscleSlug, Shape[]>> {
  return {
    traps: [{ d: 'M100 62 C86 64 74 72 70 84 C82 92 92 94 100 94 C108 94 118 92 130 84 C126 72 114 64 100 62 Z' }],
    rear_delts: [{ d: 'M138 76 C150 78 158 86 159 98 C159 105 152 108 145 104 C139 97 136 86 138 76 Z', pair: true }],
    triceps: [{ d: 'M40 110 C47 110 53 118 53 130 L52 152 C51 161 44 162 40 156 C36 144 35 124 40 110 Z', pair: true }],
    lats: [{ d: 'M100 96 C120 98 135 110 138 132 C139 152 129 168 112 174 C108 150 104 122 100 100 Z', pair: true }],
    lower_back: [{ d: 'M100 150 C108 150 113 160 113 174 C113 184 108 190 100 191 Z', pair: true }],
    glutes: [{ d: 'M100 196 C114 196 127 205 127 221 C127 236 114 244 100 244 Z', pair: true }],
    hamstrings: [{ d: 'M104 246 C116 246 127 256 127 278 C127 308 119 318 111 320 C106 302 103 272 104 254 Z', pair: true }],
    calves: [{ d: 'M108 330 C119 330 126 341 126 363 C126 388 118 400 112 400 C107 384 106 352 108 330 Z', pair: true }],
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
  return (
    <svg viewBox="0 0 200 460" width="100%" height="100%" style={{ display: 'block' }}>
      {/* silhouette */}
      <g fill="var(--surface-2)" stroke="var(--line)" strokeWidth={1.2} strokeLinejoin="round">
        {SILHOUETTE_CENTER.map((d, i) => (
          <path key={`c${i}`} d={d} />
        ))}
        {SILHOUETTE_SIDE.map((d, i) => (
          <React.Fragment key={`s${i}`}>
            <path d={d} />
            <path d={d} transform={MIRROR} />
          </React.Fragment>
        ))}
      </g>

      {/* muscles coloured by readiness */}
      {Object.entries(shapes).map(([slug, list]) =>
        (list as Shape[]).map((sh, i) => {
          const score = scores.get(slug as MuscleSlug) ?? null;
          const fill = readinessColor(score, theme);
          const common = {
            d: sh.d,
            fill,
            opacity: score == null ? 0.45 : 0.95,
            stroke: 'rgba(0,0,0,.22)',
            strokeWidth: 0.6,
            onClick: () => onSelect?.(slug as MuscleSlug),
            style: { cursor: onSelect ? 'pointer' : 'default', transition: 'fill .4s ease, opacity .4s ease' } as React.CSSProperties,
          };
          const els = [<path key={`${slug}-${i}`} {...common} />];
          if (sh.pair) els.push(<path key={`${slug}-${i}-m`} {...common} transform={MIRROR} />);
          return els;
        }),
      )}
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
