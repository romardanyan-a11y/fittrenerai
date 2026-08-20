import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../api/index.js';
import type { ProgressSeries } from '@fit/shared';
import { useOverlay } from '../../store/ui.js';
import { Panel, Card, Segmented, SectionTitle, Pill } from '../../components/ui.js';
import { Icon } from '../../components/Icon.js';

export function ProgressPanel() {
  const { ctx, close } = useOverlay();
  const clientId = ctx.clientId as string;

  const { data: series = [] } = useQuery({
    queryKey: ['progress', clientId],
    queryFn: () => api.getProgress(clientId),
  });

  const [metric, setMetric] = useState<string>('');

  if (series.length === 0) {
    return (
      <Panel open onClose={close} title="Прогресс" subtitle="динамика и рекорды">
        <div style={{ textAlign: 'center', padding: '40px 0' }}>
          <Pill>Пока нет данных для графика</Pill>
        </div>
      </Panel>
    );
  }

  const active = series.find((s) => s.metric === metric) ?? series[0]!;

  return (
    <Panel open onClose={close} title="Прогресс" subtitle="динамика за 8 недель">
      <Segmented
        value={active.metric}
        onChange={setMetric}
        options={series.map((s) => ({ value: s.metric, label: s.metric }))}
      />

      <Card style={{ marginTop: 12 }}>
        <ProgressChart series={active} />
      </Card>

      {active.records.length > 0 && (
        <>
          <SectionTitle icon="trophy">Личные рекорды</SectionTitle>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {active.records.map((r) => (
              <Card key={`${r.label}-${r.date}`} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: 12 }}>
                <div style={{ flex: 1 }}>
                  <div style={{ fontSize: 13, fontWeight: 700 }}>{r.label}</div>
                  <div style={{ fontSize: 11, color: 'var(--text-mute)' }}>{r.date}</div>
                </div>
                <span className="mono display" style={{ fontSize: 17, fontWeight: 800, color: 'var(--volt)' }}>
                  {r.value}
                </span>
              </Card>
            ))}
          </div>
        </>
      )}
    </Panel>
  );
}

function ProgressChart({ series }: { series: ProgressSeries }) {
  const points = series.points;
  if (points.length < 2) {
    return <div style={{ fontSize: 13, color: 'var(--text-mute)' }}>Недостаточно точек для графика.</div>;
  }

  const W = 320;
  const H = 150;
  const PAD = 8;
  const values = points.map((p) => p.value);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;

  const x = (i: number) => PAD + (i / (points.length - 1)) * (W - PAD * 2);
  const y = (v: number) => PAD + (1 - (v - min) / span) * (H - PAD * 2);

  const line = points.map((p, i) => `${i === 0 ? 'M' : 'L'} ${x(i).toFixed(1)} ${y(p.value).toFixed(1)}`).join(' ');
  const area = `${line} L ${x(points.length - 1).toFixed(1)} ${(H - PAD).toFixed(1)} L ${x(0).toFixed(1)} ${(H - PAD).toFixed(1)} Z`;

  const first = points[0]!.value;
  const last = points[points.length - 1]!.value;
  const delta = last - first;
  const deltaPct = first !== 0 ? (delta / first) * 100 : 0;
  const up = delta >= 0;
  const deltaColor = up ? 'var(--ready)' : 'var(--fatigued)';

  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', marginBottom: 10 }}>
        <span className="display" style={{ fontSize: 26, fontWeight: 800 }}>{last}</span>
        <span className="mono" style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 14, fontWeight: 700, color: deltaColor }}>
          <Icon name={up ? 'up' : 'down'} size={13} strokeWidth={2.4} />
          {up ? '+' : ''}{delta.toFixed(1)} ({deltaPct.toFixed(0)}%)
        </span>
      </div>

      <svg viewBox={`0 0 ${W} ${H}`} width="100%" style={{ display: 'block' }} preserveAspectRatio="none">
        <path d={area} fill="var(--volt-soft)" stroke="none" />
        <path d={line} fill="none" stroke="var(--volt)" strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" />
        {points.map((p, i) => (
          <circle key={i} cx={x(i)} cy={y(p.value)} r={3} fill="var(--volt)" stroke="var(--surface)" strokeWidth={1.5} />
        ))}
      </svg>

      <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 6 }}>
        <span style={{ fontSize: 10, color: 'var(--text-mute)' }}>{points[0]!.label}</span>
        <span style={{ fontSize: 10, color: 'var(--text-mute)' }}>{points[points.length - 1]!.label}</span>
      </div>
    </div>
  );
}
