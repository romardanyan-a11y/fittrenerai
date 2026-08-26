import { useQuery } from '@tanstack/react-query';
import { api } from '../api/index.js';
import { useApp } from '../store/app.js';
import { Card, Ring, SectionTitle } from './ui.js';
import { Icon, type IconName } from './Icon.js';
import { readinessColor } from '@fit/domain';

/**
 * Самочувствие дня тремя кольцами: сон, мышцы, энергия.
 *
 * Восстановление по модели усталости показывает карточка выше — дублировать ту же
 * цифру здесь было бы шумом (после слияния веток она какое-то время шла дважды).
 * Здесь субъективная половина картины: то, чего не знает ни одна модель нагрузки
 * и ни один браслет — как человек себя чувствует сегодня.
 */
export function StateRings({ clientId }: { clientId: string }) {
  const theme = useApp((s) => s.theme);
  const { data: checkin } = useQuery({
    queryKey: ['checkin-today', clientId],
    queryFn: () => api.getTodayCheckIn(clientId),
  });

  const scale = (v: number | null | undefined) => (v == null ? null : Math.round(((v - 1) / 4) * 100));

  const items: Array<{ label: string; value: number | null; icon: IconName }> = [
    { label: 'Сон', value: scale(checkin?.sleepQuality), icon: 'sleep' },
    { label: 'Мышцы', value: scale(checkin?.soreness), icon: 'muscle' },
    { label: 'Энергия', value: scale(checkin?.energy), icon: 'bolt' },
  ];

  return (
    <>
      <SectionTitle>Самочувствие сегодня</SectionTitle>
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
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 4, marginTop: 7 }}>
              <Icon name={it.icon} size={12} color="var(--text-mute)" />
              <span style={{ fontSize: 11, fontWeight: 700 }}>{it.label}</span>
            </div>
          </div>
        ))}
      </div>
      {!checkin && (
        <div style={{ fontSize: 11, color: 'var(--text-mute)', textAlign: 'center', marginTop: 10 }}>
          Отметьте самочувствие ниже — кольца заполнятся
        </div>
      )}
      </Card>
    </>
  );
}
