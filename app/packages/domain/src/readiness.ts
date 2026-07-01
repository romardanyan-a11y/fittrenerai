/**
 * Muscle readiness colour + status.
 * Source of truth: README §Key Algorithms ("Цвет готовности мышцы").
 * The exact same scale powers the "Сетка зон" tiles AND the data-driven anatomy map.
 */

export type ReadinessStatus = 'ready' | 'partial' | 'fatigued';

/** Heat-scale hue: red(0) -> yellow(25) -> green(130) across score 0..100. */
export function readinessHue(score: number): number {
  const s = clamp(score, 0, 100);
  return s <= 40 ? (s / 40) * 25 : 25 + ((s - 40) / 60) * 105;
}

/**
 * Readiness colour. `score == null` => idle silhouette colour (var(--idle)).
 * Theme-aware saturation/lightness exactly per README.
 */
export function readinessColor(
  score: number | null | undefined,
  theme: 'dark' | 'light',
): string {
  if (score == null) return 'var(--idle)';
  const hue = readinessHue(score);
  return theme === 'dark'
    ? `hsl(${hue} 72% 48%)`
    : `hsl(${hue} 66% 43%)`;
}

/** Status bands per README: >=75 ready, >=40 partial, else fatigued. */
export function readinessStatus(score: number | null | undefined): ReadinessStatus | null {
  if (score == null) return null;
  if (score >= 75) return 'ready';
  if (score >= 40) return 'partial';
  return 'fatigued';
}

/** Russian label for a readiness status, as shown in the UI. */
export function readinessLabel(score: number | null | undefined): string {
  switch (readinessStatus(score)) {
    case 'ready':
      return 'Восстановлена';
    case 'partial':
      return 'Частично';
    case 'fatigued':
      return 'Утомлена';
    default:
      return '—';
  }
}

/** Average readiness across muscle groups (ignores nulls). */
export function averageReadiness(scores: Array<number | null | undefined>): number | null {
  const vals = scores.filter((s): s is number => typeof s === 'number');
  if (vals.length === 0) return null;
  return Math.round(vals.reduce((a, b) => a + b, 0) / vals.length);
}

export function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}
