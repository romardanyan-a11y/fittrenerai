import { useQuery } from '@tanstack/react-query';
import type { LiftTrend } from '@fit/domain';
import { api } from '../api/index.js';
import { SectionTitle } from './ui.js';

const fmt = (n: number) => String(n).replace('.', ',');

/**
 * «Расчётный максимум на раз» — плитки из «Ромы»: по каждому частому упражнению
 * процент роста, «старт → сейчас» и кривая лучших подходов. Отвечает на вопрос
 * «я вообще расту?» одним взглядом, без переключения графиков.
 */
export function LiftTiles({ clientId }: { clientId: string }) {
  const { data: lifts = [] } = useQuery({ queryKey: ['lifts', clientId], queryFn: () => api.getLifts(clientId) });
  // две колонки без одинокой плитки в последнем ряду
  const shown = lifts.length > 2 && lifts.length % 2 ? lifts.slice(0, -1) : lifts;
  if (!shown.length) return null;
  return (
    <>
      <SectionTitle icon="muscle">Расчётный максимум на раз</SectionTitle>
      <p style={{ margin: '-4px 2px 10px', fontSize: 13, color: 'var(--text-mute)', lineHeight: 1.4 }}>
        По лучшему подходу дня: с чего начал и где сейчас.
      </p>
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr) minmax(0,1fr)', gap: 10 }}>
        {shown.map((l) => <LiftTile key={l.exerciseId} l={l} />)}
      </div>
    </>
  );
}

function LiftTile({ l }: { l: LiftTrend }) {
  // типографский минус: дефис в крупных цифрах выглядит как тире-обрубок
  const sign = l.changePct > 0 ? '+' : l.changePct < 0 ? '−' : '';
  const tone = l.changePct > 0 ? 'var(--c-green-text)' : l.changePct < 0 ? 'var(--c-red)' : 'var(--text-mute)';
  return (
    <div
      role="group"
      aria-label={`${l.name}: ${l.start} → ${l.now} кг, ${sign}${fmt(Math.abs(l.changePct))} %`}
      style={{ background: 'var(--surface)', borderRadius: 20, padding: '13px 13px 10px', boxShadow: 'var(--card-shadow)', minWidth: 0 }}
    >
      <div style={{ fontSize: 13, color: 'var(--text-mute)', lineHeight: 1.25, minHeight: 32, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
        {l.name}
      </div>
      <b className="display" style={{ display: 'block', fontSize: 21, fontWeight: 600, lineHeight: 1.15, marginTop: 4, color: tone, fontVariantNumeric: 'tabular-nums' }}>
        {sign}{fmt(Math.abs(l.changePct))}%
      </b>
      <div style={{ fontSize: 12.5, color: 'var(--text-mute)', fontVariantNumeric: 'tabular-nums' }}>{l.start} → {l.now} кг</div>
      <Sparkline points={l.points} />
    </div>
  );
}

/** Кривая лучших подходов по дням: зелёная — выросло к старту, красная — упало. */
function Sparkline({ points }: { points: number[] }) {
  const mn = Math.min(...points);
  const range = Math.max(...points) - mn || 1;
  const d = points
    .map((v, i) => `${((i * 96) / Math.max(points.length - 1, 1) + 2).toFixed(1)},${(31 - ((v - mn) / range) * 28).toFixed(1)}`)
    .join(' ');
  const up = points[points.length - 1]! >= points[0]!;
  return (
    <svg viewBox="0 0 100 34" preserveAspectRatio="none" aria-hidden style={{ display: 'block', width: '100%', height: 34, marginTop: 6 }}>
      <polyline
        points={d}
        fill="none"
        stroke={up ? 'var(--c-green)' : 'var(--c-red)'}
        strokeWidth={2.5}
        strokeLinejoin="round"
        strokeLinecap="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}
