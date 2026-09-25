import type React from 'react';
import { useQuery } from '@tanstack/react-query';
import { adviseSplit, suggestDeload } from '@fit/domain';
import { VOLUME_LANDMARKS } from '@fit/shared/data';
import { api } from '../api/index.js';
import { Card, Button, Pill } from './ui.js';
import { Icon } from './Icon.js';

/** 3 недельных средних из ежедневных точек истории — от старой к текущей. Пустая
 *  неделя (нет тренировок) => NaN, suggestDeload сам откажется от вывода на NaN. */
function weeklyReadinessBuckets(history: { date: string; avg: number }[]): [number, number, number] {
  const buckets: number[][] = [[], [], []];
  const now = Date.now();
  for (const h of history) {
    const daysAgo = Math.floor((now - new Date(h.date).getTime()) / 86_400_000);
    if (daysAgo < 0 || daysAgo >= 21) continue;
    const weekIdx = 2 - Math.floor(daysAgo / 7); // 0-6 дней назад → индекс 2 (текущая), 14-20 → индекс 0
    buckets[weekIdx]!.push(h.avg);
  }
  return buckets.map((b) => (b.length ? b.reduce((a, c) => a + c, 0) / b.length : NaN)) as [number, number, number];
}

/**
 * «Что тренировать сегодня» — подсказка по восстановлению и недельному объёму.
 *
 * Fitbod просто выдаёт готовую тренировку. Здесь решение объясняется: видно,
 * какие группы восстановились, что за неделю недобрали и чего сегодня лучше не
 * трогать. Тренер остаётся автором решения, а не исполнителем алгоритма.
 */
export function TodayAdvice({
  clientId,
  onPick,
  fallback = null,
}: {
  clientId: string;
  onPick?: (splitKey: string) => void;
  /**
   * Что показать, когда совета нет — готовность не пришла (нет связи, ошибка
   * сервера). У нового клиента совет есть: группы без данных считаются свежими.
   * На карточке клиента это запасная кнопка генератора: вход в ИИ должен быть
   * ровно один — либо здесь, либо там, но не оба сразу.
   */
  fallback?: React.ReactNode;
}) {
  const { data: readiness = [], isPending } = useQuery({
    queryKey: ['readiness', clientId],
    queryFn: () => api.getReadiness(clientId),
  });
  const { data: weekLoad } = useQuery({
    queryKey: ['muscle-week', clientId],
    queryFn: () => api.getMuscleWeek(clientId),
  });
  const { data: readinessHistory = [] } = useQuery({
    queryKey: ['readiness-history', clientId],
    queryFn: () => api.getReadinessHistory(clientId),
  });

  // пока готовность грузится — пусто, а не запасной вариант: иначе он мелькнул
  // бы на полсекунды и сменился советом
  if (isPending) return null;
  if (readiness.length === 0) return <>{fallback}</>;
  const advice = adviseSplit({
    readiness: Object.fromEntries(readiness.map((r) => [r.muscle, r.score])),
    weekLoad: weekLoad?.load ?? {},
  });
  if (!advice) return <>{fallback}</>;

  // Авто-разгрузка: готовность падает 3 недели подряд И объём выше нормы сразу
  // у нескольких мышц — один из двух признаков сам по себе ни о чём не говорит.
  const overMuscleCount = Object.entries(weekLoad?.sets ?? {})
    .filter(([slug, count]) => {
      const lm = VOLUME_LANDMARKS[slug as keyof typeof VOLUME_LANDMARKS];
      return lm && count > lm.mavHigh;
    }).length;
  const deload = suggestDeload({
    weeklyReadiness: weeklyReadinessBuckets(readinessHistory),
    overMuscleCount,
  });

  const tone = advice.readinessScore >= 75 ? 'var(--ready)' : advice.readinessScore >= 45 ? 'var(--partial)' : 'var(--fatigued)';

  return (
    <Card className="glow-volt" style={{ padding: 14 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 8 }}>
        <span
          style={{
            width: 34, height: 34, borderRadius: 11, display: 'grid', placeItems: 'center',
            background: 'var(--volt-soft)', color: 'var(--volt)', flexShrink: 0,
          }}
        >
          <Icon name="target" size={18} />
        </span>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 11.5, color: 'var(--text-mute)', fontWeight: 700, textTransform: 'uppercase', letterSpacing: 0.8 }}>
            Сегодня лучше всего
          </div>
          <div style={{ fontWeight: 800, fontSize: 15, letterSpacing: '-0.01em' }}>{advice.split.label}</div>
        </div>
        <span className="num" style={{ fontSize: 20, fontWeight: 800, color: tone }}>{advice.readinessScore}</span>
      </div>

      <div style={{ fontSize: 12.5, color: 'var(--text-dim)', lineHeight: 1.5 }}>
        {advice.reason.charAt(0).toUpperCase() + advice.reason.slice(1)}.
      </div>

      {advice.avoid.length > 0 && (
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 10 }}>
          <span style={{ fontSize: 11, color: 'var(--text-mute)' }}>сегодня не стоит:</span>
          {advice.avoid.map((a) => (
            <Pill key={a} color="var(--fatigued)">{a}</Pill>
          ))}
        </div>
      )}

      {onPick && (
        <Button full variant="surface" style={{ marginTop: 12 }} onClick={() => onPick(advice.split.key)}>
          <Icon name="sparkles" size={16} /> Собрать тренировку на эти группы
        </Button>
      )}

      {deload && (
        <div style={{ marginTop: 10, paddingTop: 10, borderTop: '1px solid var(--line-2)', display: 'flex', gap: 8, alignItems: 'flex-start' }}>
          <Icon name="sleep" size={15} style={{ color: 'var(--fatigued)', flexShrink: 0, marginTop: 1 }} />
          <span style={{ fontSize: 12, color: 'var(--text-dim)', lineHeight: 1.5 }}>
            {deload.reason.charAt(0).toUpperCase() + deload.reason.slice(1)} — например, вполовину меньше подходов на этот раз.
          </span>
        </div>
      )}
    </Card>
  );
}
