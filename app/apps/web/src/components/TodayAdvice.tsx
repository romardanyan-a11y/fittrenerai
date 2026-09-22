import { useQuery } from '@tanstack/react-query';
import { adviseSplit } from '@fit/domain';
import { api } from '../api/index.js';
import { Card, Button, Pill } from './ui.js';
import { Icon } from './Icon.js';

/**
 * «Что тренировать сегодня» — подсказка по восстановлению и недельному объёму.
 *
 * Fitbod просто выдаёт готовую тренировку. Здесь решение объясняется: видно,
 * какие группы восстановились, что за неделю недобрали и чего сегодня лучше не
 * трогать. Тренер остаётся автором решения, а не исполнителем алгоритма.
 */
export function TodayAdvice({ clientId, onPick }: { clientId: string; onPick?: (splitKey: string) => void }) {
  const { data: readiness = [] } = useQuery({
    queryKey: ['readiness', clientId],
    queryFn: () => api.getReadiness(clientId),
  });
  const { data: weekLoad } = useQuery({
    queryKey: ['muscle-week', clientId],
    queryFn: () => api.getMuscleWeek(clientId),
  });

  if (readiness.length === 0) return null;
  const advice = adviseSplit({
    readiness: Object.fromEntries(readiness.map((r) => [r.muscle, r.score])),
    weekLoad: weekLoad?.load ?? {},
  });
  if (!advice) return null;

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
    </Card>
  );
}
