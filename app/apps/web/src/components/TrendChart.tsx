import { useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from './Icon.js';

/**
 * Линейный график динамики (SVG, без внешних библиотек).
 *
 * Почему не «просто polyline на фиксированном viewBox»: раньше график рисовался
 * в системе координат 300×H и растягивался на всю ширину через
 * preserveAspectRatio="none". Из-за неравномерного масштаба линия толстела по
 * горизонтали, а точки превращались в эллипсы. Теперь ширина берётся из реального
 * размера контейнера, масштаб 1:1 — штрихи и точки круглые.
 *
 * Одна серия — легенда не нужна, подписан только последний замер и края периода.
 * Тап/протяжка по графику показывает конкретную точку: на телефоне это
 * единственный способ «навести» на данные.
 */
export interface TrendPoint {
  label: string; // подпись по X (дата)
  value: number;
}

/** Слева — колонка под подписи шкалы, чтобы они не налезали на линию данных. */
const PAD_LEFT = 34;
const PAD_RIGHT = 8;
const PAD_TOP = 12;
const PAD_BOTTOM = 12;

export function TrendChart({
  points,
  unit = '',
  // линия — тушью: красный в «Меле и грифе» только у главного действия (DESIGN.md, One Plate)
  color = 'var(--text)',
  height = 96,
  lowerIsBetter = false,
  headline = false,
  deltaNote,
}: {
  points: TrendPoint[];
  unit?: string;
  color?: string;
  height?: number;
  /** для веса/талии: снижение — «хорошо» (зелёная дельта) */
  lowerIsBetter?: boolean;
  /** крупное текущее значение в шапке — для отдельной панели прогресса */
  headline?: boolean;
  /** период изменения словами под ним («с начала»): у процента рядом с другими экранами он нужен */
  deltaNote?: string;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(320);
  const [active, setActive] = useState<number | null>(null);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width;
      if (w && w > 40) setWidth(Math.round(w));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const geom = useMemo(() => {
    if (points.length < 2) return null;
    const values = points.map((p) => p.value);
    const min = Math.min(...values);
    const max = Math.max(...values);
    const span = max - min || 1;
    const x = (i: number) => PAD_LEFT + (i * (width - PAD_LEFT - PAD_RIGHT)) / (points.length - 1);
    const y = (v: number) => PAD_TOP + (1 - (v - min) / span) * (height - PAD_TOP - PAD_BOTTOM);
    return { min, max, span, x, y, values };
  }, [points, width, height]);

  if (points.length < 2) {
    return (
      <div
        style={{
          height,
          display: 'grid',
          placeItems: 'center',
          gap: 4,
          color: 'var(--text-mute)',
          fontSize: 13,
          textAlign: 'center',
          border: '1px dashed var(--line)',
          borderRadius: 12,
          padding: 12,
        }}
      >
        <Icon name="chart" size={20} style={{ opacity: 0.6 }} />
        {points.length === 1
          ? `${fmt(points[0]!.value)}${unit} — график появится со второго замера`
          : 'Пока нет данных'}
      </div>
    );
  }

  const { min, max, x, y, values } = geom!;
  const line = points.map((p, i) => `${x(i).toFixed(1)},${y(p.value).toFixed(1)}`).join(' ');
  const base = height - PAD_BOTTOM;
  const area = `${PAD_LEFT.toFixed(1)},${base} ${line} ${(width - PAD_RIGHT).toFixed(1)},${base}`;

  const first = values[0]!;
  const last = values[values.length - 1]!;
  const delta = Math.round((last - first) * 10) / 10;
  const deltaPct = first !== 0 ? Math.round((delta / first) * 100) : 0;
  const good = lowerIsBetter ? delta < 0 : delta > 0;
  const deltaColor = delta === 0 ? 'var(--text-mute)' : good ? 'var(--ready)' : 'var(--fatigued)';

  const shown = active != null ? points[active]! : null;

  /** координата пальца → ближайшая точка серии */
  function pick(clientX: number) {
    const el = wrapRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const rel = clientX - rect.left;
    const step = (width - PAD_LEFT - PAD_RIGHT) / (points.length - 1);
    const i = Math.round((rel - PAD_LEFT) / step);
    setActive(Math.min(points.length - 1, Math.max(0, i)));
  }

  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 10, marginBottom: headline ? 10 : 4 }}>
        <span
          className={headline ? 'display' : undefined}
          style={{ fontSize: headline ? 26 : 15, fontWeight: 650, fontVariantNumeric: 'tabular-nums' }}
        >
          {fmt(shown ? shown.value : last)}
          {unit}
        </span>
        <span
          style={{ display: 'inline-flex', alignItems: 'center', flexWrap: 'wrap', justifyContent: 'flex-end', gap: 4, fontSize: headline ? 14 : 12, fontWeight: 600, fontVariantNumeric: 'tabular-nums', color: shown ? 'var(--text-mute)' : deltaColor, flexShrink: 0, maxWidth: '100%' }}
        >
          {shown ? (
            shown.label
          ) : (
            <>
              {delta !== 0 && <Icon name={delta > 0 ? 'up' : 'down'} size={12} strokeWidth={2.4} />}
              {delta > 0 ? '+' : delta < 0 ? '−' : ''}
              {fmt(Math.abs(delta))}
              {unit}
              {headline ? ` (${deltaPct > 0 ? '+' : ''}${deltaPct}%)` : ' за период'}
              {deltaNote && <span style={{ flexBasis: '100%', textAlign: 'right', fontSize: 12, fontWeight: 500, color: 'var(--text-mute)' }}>{deltaNote}</span>}
            </>
          )}
        </span>
      </div>

      <div
        ref={wrapRef}
        style={{ position: 'relative', touchAction: 'pan-y' }}
        onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); pick(e.clientX); }}
        onPointerMove={(e) => { if (e.buttons || e.pointerType === 'touch') pick(e.clientX); }}
        onPointerUp={() => setActive(null)}
        onPointerCancel={() => setActive(null)}
        onPointerLeave={() => setActive(null)}
      >
        <svg width="100%" height={height} viewBox={`0 0 ${width} ${height}`} style={{ display: 'block', overflow: 'visible' }}>
          {/* сетка и шкала: минимум, середина, максимум — тише линии данных */}
          {[max, (max + min) / 2, min].map((v, i) => (
            <g key={i}>
              <line
                x1={PAD_LEFT}
                x2={width - PAD_RIGHT}
                y1={y(v)}
                y2={y(v)}
                stroke="var(--line)"
                strokeWidth={1}
                strokeDasharray={i === 2 ? undefined : '3 4'}
              />
              {i !== 1 && (
                <text
                  x={PAD_LEFT - 7}
                  y={y(v)}
                  textAnchor="end"
                  dominantBaseline="middle"
                  fontSize={11}
                  fill="var(--text-mute)"
                >
                  {/* без единицы: она есть в крупной цифре над графиком, а «61,5 кг» не влезало в поле слева */}
                  {fmt(v)}
                </text>
              )}
            </g>
          ))}

          {/* под линией — ровный лёгкий тон, без градиента (DESIGN.md, No-Gloss) */}
          <polygon points={area} fill={color} fillOpacity={0.06} />
          <polyline points={line} fill="none" stroke={color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />

          {/* выбранная точка — вертикаль + крупный маркер с кольцом под фон карточки */}
          {shown && (
            <>
              <line x1={x(active!)} x2={x(active!)} y1={PAD_TOP - 4} y2={base} stroke="var(--text-mute)" strokeWidth={1} strokeDasharray="3 3" />
              <circle cx={x(active!)} cy={y(shown.value)} r={5} fill={color} stroke="var(--surface)" strokeWidth={2} />
            </>
          )}
          {!shown && (
            <circle cx={x(points.length - 1)} cy={y(last)} r={4.5} fill={color} stroke="var(--surface)" strokeWidth={2} />
          )}
        </svg>
      </div>

      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, color: 'var(--text-mute)', marginTop: 4, paddingLeft: PAD_LEFT, paddingRight: PAD_RIGHT }}>
        <span>{points[0]!.label}</span>
        <span>{points[points.length - 1]!.label}</span>
      </div>
    </div>
  );
}

/** Короткое число: 72.5 → «72,5», 72.0 → «72». */
function fmt(v: number): string {
  return (Math.round(v * 10) / 10).toString().replace('.', ',');
}
