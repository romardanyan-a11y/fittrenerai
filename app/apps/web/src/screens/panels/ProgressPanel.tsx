import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../api/index.js';
import { useOverlay } from '../../store/ui.js';
import { Panel, Card, Segmented, SectionTitle, EmptyState, ListCard, ListRow } from '../../components/ui.js';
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
          {/* Рекорды были стопкой отдельных карточек, и значение кричало сильнее
              названия упражнения. Один список, одна ступень акцента: подсвечено
              только число — оно и есть рекорд. */}
          <ListCard>
            {active.records.map((r, i) => (
              <ListRow key={`${r.label}-${r.date}`} first={i === 0}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 'var(--t-md)', fontWeight: 700 }}>{r.label}</div>
                  <div style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)', marginTop: 2 }}>{r.date}</div>
                </div>
                <span className="mono" style={{ fontSize: 'var(--t-lg)', fontWeight: 800, color: 'var(--volt-text)', flexShrink: 0 }}>
                  {r.value}
                </span>
              </ListRow>
            ))}
          </ListCard>
        </>
      )}
    </Panel>
  );
}
