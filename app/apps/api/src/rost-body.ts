import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { OR } from './rost-doc.js';

/**
 * Фигура со светящимися мышцами для файлов «РОСТ». Контуры — react-native-body-highlighter
 * (MIT, © HichamELBSI), тот же атлас, что в приложении.
 */

interface Side { viewBox: string; outline: string; parts: Record<string, string> }
type Atlas = Record<'male' | 'female', Record<'front' | 'back', Side>>;
let atlas: Atlas | null = null;
const getAtlas = (): Atlas => (atlas ??= JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'assets', 'rost', 'body-atlas.json'), 'utf8')) as Atlas);

/** Мышцы, которыми размечены упражнения. */
export type Muscle = 'chest' | 'back' | 'traps' | 'front_delts' | 'rear_delts' | 'biceps' | 'triceps' | 'quads' | 'hams' | 'glutes' | 'calves' | 'abs' | 'lower_back' | 'forearms';
const PART: Record<'front' | 'back', Partial<Record<string, Muscle>>> = {
  front: { chest: 'chest', deltoids: 'front_delts', biceps: 'biceps', triceps: 'triceps', quadriceps: 'quads', abs: 'abs', obliques: 'abs', forearm: 'forearms', trapezius: 'traps', calves: 'calves' },
  back: { deltoids: 'rear_delts', 'upper-back': 'back', trapezius: 'traps', triceps: 'triceps', 'lower-back': 'lower_back', gluteal: 'glutes', hamstring: 'hams', calves: 'calves', forearm: 'forearms' },
};

/** Сколько света на мышце: 1 — работает главной, меньше — помогает. */
export type Lit = Partial<Record<Muscle, number>>;

/** Есть ли что показать с этой стороны: по сумме света. */
export const sideLight = (lit: Lit, view: 'front' | 'back') => [...new Set(Object.values(PART[view]))].reduce((s, m) => s + (lit[m!] ?? 0), 0);

export function bodySvg(view: 'front' | 'back', lit: Lit, o: { h: number; female?: boolean; style?: string }): string {
  const b = getAtlas()[o.female ? 'female' : 'male'][view];
  const [, , vw, vh] = b.viewBox.split(' ').map(Number) as [number, number, number, number];
  const w = Math.round((o.h * vw) / vh);
  const rest: string[] = [];
  const glow: string[] = [];
  for (const [slug, d] of Object.entries(b.parts)) {
    const m = PART[view][slug];
    const k = m ? lit[m] ?? 0 : 0;
    if (k <= 0) { rest.push(d); continue; }
    const a = k >= 0.95 ? 1 : 0.28 + k * 0.42;
    glow.push(`${k >= 0.95 ? `<path d="${d}" fill="none" stroke="${OR}" stroke-width="34" stroke-opacity=".10" stroke-linejoin="round"/><path d="${d}" fill="none" stroke="${OR}" stroke-width="16" stroke-opacity=".2" stroke-linejoin="round"/>` : ''}<path d="${d}" fill="${OR}" fill-opacity="${a.toFixed(2)}" stroke="#ffb489" stroke-opacity="${(a * 0.8).toFixed(2)}" stroke-width="3"/>`);
  }
  return `<svg viewBox="${b.viewBox}" width="${w}" height="${o.h}" style="display:block;${o.style ?? ''}"><path d="${b.outline}" fill="#1b1518" stroke="#fff7eb" stroke-opacity=".3" stroke-width="5"/><path d="${rest.join('')}" fill="#3b3135" stroke="#120d0f" stroke-width="2.5"/>${glow.join('')}</svg>`;
}
