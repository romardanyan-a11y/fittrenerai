import { useQuery } from '@tanstack/react-query';
import { averageReadiness } from '@fit/domain';
import { api } from '../api/index.js';
import { useApp } from '../store/app.js';
import { Card, Ring } from './ui.js';
import { readinessColor } from '@fit/domain';

/**
 * Состояние дня четырьмя кольцами: восстановление, сон, мышцы, энергия.
 *
 * Whoop показывает объективные метрики с трекера. У нас трекера нет, зато есть
 * то, чего у Whoop нет: реальная нагрузка из тренировок. Поэтому первое кольцо —
 * восстановление по модели усталости (объективное), а остальные три — сегодняшний
 * чек-ин клиента (субъективное). Вместе это честнее: цифра с браслета не знает,
 * что вчера был тяжёлый присед, а самочувствие не знает, что мышца ещё в работе.
 */
export function StateRings({ clientId }: { clientId: string }) {
  const theme = useApp((s) => s.theme);
  const { data: readiness = [] } = useQuery({
    queryKey: ['readiness', clientId],
    queryFn: () => api.getReadiness(clientId),
  });
  const { data: checkin } = useQuery({
    queryKey: ['checkin-today', clientId],
    queryFn: () => api.getTodayCheckIn(clientId),
  });

  const recovery = averageReadiness(readiness.map((r) => r.score));
  const scale = (v: number | null | undefined) => (v == null ? null : Math.round(((v - 1) / 4) * 100));

  const items: Array<{ label: string; value: number | null; hint: string }> = [
    // «Готовность», а не «Восстановление»: во-первых, так эта метрика называется
    // во всём остальном приложении, во-вторых, длинное слово не влезало в колонку
    // из четырёх и ломалось посередине («Восстановл/ение»).
    { label: 'Готовность', value: recovery, hint: 'по нагрузке' },
    { label: 'Сон', value: scale(checkin?.sleepQuality), hint: 'по чек-ину' },
    { label: 'Мышцы', value: scale(checkin?.soreness), hint: 'по чек-ину' },
    { label: 'Энергия', value: scale(checkin?.energy), hint: 'по чек-ину' },
  ];

  const filled = items.filter((i) => i.value != null);
  if (filled.length === 0) return null;

  return (
    <Card style={{ padding: '14px 10px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-around', gap: 4 }}>
        {items.map((it) => (
          <div key={it.label} style={{ textAlign: 'center', flex: 1, minWidth: 0 }}>
            <div style={{ display: 'grid', placeItems: 'center' }}>
              <Ring
                value={it.value ?? 0}
                size={58}
                stroke={5}
                color={it.value == null ? 'var(--idle)' : readinessColor(it.value, theme)}
                track="var(--surface-2)"
              >
                <span className="num" style={{ fontSize: 15, fontWeight: 800 }}>
                  {it.value ?? '—'}
                </span>
              </Ring>
            </div>
            {/* Колонок четыре, значит на 320px каждая ~70px, а «Восстановление» —
                одно длинное слово шире неё. Без переноса оно просто обрезалось.
                overflowWrap: anywhere ломает слово в любом месте: некрасиво, но
                прочитать можно, а обрезанное — нет. */}
            <div style={{ fontSize: 10.5, fontWeight: 700, marginTop: 7, lineHeight: 1.2, overflowWrap: 'anywhere' }}>{it.label}</div>
            <div style={{ fontSize: 9.5, color: 'var(--text-mute)', marginTop: 2 }}>{it.hint}</div>
          </div>
        ))}
      </div>
      {!checkin && (
        <div style={{ fontSize: 11, color: 'var(--text-mute)', textAlign: 'center', marginTop: 10 }}>
          Отметьте самочувствие ниже — три кольца справа заполнятся
        </div>
      )}
    </Card>
  );
}
