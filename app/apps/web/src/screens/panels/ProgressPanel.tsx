import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../api/index.js';
import { useOverlay } from '../../store/ui.js';
import { Panel, Card, Segmented, SectionTitle, EmptyState } from '../../components/ui.js';
import { TrendChart } from '../../components/TrendChart.js';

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
        <EmptyState
          icon="chart"
          title="Пока нет данных"
          description="График появится, когда наберётся история подходов — после двух-трёх тренировок."
        />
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
        {/* тот же компонент, что в замерах и восстановлении — один язык графиков */}
        <TrendChart
          points={active.points.map((p) => ({ label: p.label, value: p.value }))}
          height={150}
          headline
        />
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
                <span className="mono display" style={{ fontSize: 17, fontWeight: 800, color: 'var(--volt-text)' }}>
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
