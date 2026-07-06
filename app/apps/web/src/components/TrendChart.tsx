/**
 * Компактный линейный график динамики (SVG, без внешних библиотек).
 * Масштабируется по min/max серии, подписывает крайние значения и последнюю точку.
 * Тема-независимый: цвета через CSS-переменные.
 */
export interface TrendPoint {
  label: string; // подпись по X (дата)
  value: number;
}

export function TrendChart({
  points,
  unit = '',
  color = 'var(--volt)',
  height = 96,
  lowerIsBetter = false,
}: {
  points: TrendPoint[];
  unit?: string;
  color?: string;
  height?: number;
  /** для веса/талии: снижение — «хорошо» (зелёная дельта) */
  lowerIsBetter?: boolean;
}) {
  if (points.length < 2) {
    return (
      <div style={{ height, display: 'grid', placeItems: 'center', color: 'var(--text-mute)', fontSize: 12, border: '1px dashed var(--line)', borderRadius: 12 }}>
        {points.length === 1 ? `${points[0]!.value}${unit} — нужно ≥2 замеров для графика` : 'Нет данных'}
      </div>
    );
  }

  const W = 300;
  const H = height;
  const padX = 8;
  const padY = 14;
  const values = points.map((p) => p.value);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;

  const x = (i: number) => padX + (i * (W - padX * 2)) / (points.length - 1);
  const y = (v: number) => padY + (1 - (v - min) / span) * (H - padY * 2);

  const line = points.map((p, i) => `${x(i)},${y(p.value)}`).join(' ');
  const areaId = `grad_${Math.round(min)}_${Math.round(max)}_${points.length}`;
  const area = `${padX},${H - padY} ${line} ${W - padX},${H - padY}`;

  const first = values[0]!;
  const last = values[values.length - 1]!;
  const delta = Math.round((last - first) * 10) / 10;
  const good = lowerIsBetter ? delta < 0 : delta > 0;
  const deltaColor = delta === 0 ? 'var(--text-mute)' : good ? 'var(--ready)' : 'var(--fatigued)';

  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', marginBottom: 4 }}>
        <span className="mono" style={{ fontSize: 15, fontWeight: 800 }}>{last}{unit}</span>
        <span className="mono" style={{ fontSize: 12, fontWeight: 700, color: deltaColor }}>
          {delta > 0 ? '+' : ''}{delta}{unit} за период
        </span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" height={H} preserveAspectRatio="none" style={{ display: 'block' }}>
        <defs>
          <linearGradient id={areaId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity="0.25" />
            <stop offset="100%" stopColor={color} stopOpacity="0" />
          </linearGradient>
        </defs>
        <polygon points={area} fill={`url(#${areaId})`} />
        <polyline points={line} fill="none" stroke={color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
        {points.map((p, i) => (
          <circle key={i} cx={x(i)} cy={y(p.value)} r={i === points.length - 1 ? 3.5 : 2} fill={color} />
        ))}
      </svg>
      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 10, color: 'var(--text-mute)', marginTop: 2 }}>
        <span>{points[0]!.label}</span>
        <span>{points[points.length - 1]!.label}</span>
      </div>
    </div>
  );
}
