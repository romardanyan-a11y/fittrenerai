import { useQuery } from '@tanstack/react-query';
import { averageReadiness } from '@fit/domain';
import { api } from '../api/index.js';
import type { DailyCheckIn } from '../api/types.js';
import { useApp } from '../store/app.js';
import { Card, SectionTitle } from './ui.js';
import { MuscleMap, ReadinessLegend } from './MuscleMap.js';
import { Dashes } from './ChalkHome.js';

/**
 * Готовность простыми словами. Считается только по нагрузке (объективно) — но если
 * сегодняшнее самочувствие (сон/боль/энергия) ей прямо противоречит, это честно
 * показывается рядом, а не подмешивается в цифру.
 */
export function readinessBlurb(avg: number, checkin?: DailyCheckIn | null): string {
  const base = avg >= 75
    ? 'Мышцы восстановились — можно тренироваться в полную силу.'
    : avg >= 50
    ? 'Восстановление неплохое — тренироваться можно, но без рекордов.'
    : 'Тело ещё устало — сегодня лучше лёгкая тренировка и побольше отдыха.';
  if (!checkin) return base;
  const feelsBad = checkin.soreness <= 2 || checkin.sleepQuality <= 2 || checkin.energy <= 2;
  const feelsGreat = checkin.soreness >= 4 && checkin.sleepQuality >= 4 && checkin.energy >= 4;
  if (avg >= 50 && feelsBad) return `${base} Но по самочувствию сегодня не очень — доверяй себе, а не только цифре.`;
  if (avg < 50 && feelsGreat) return `${base} Хотя чувствуешь себя бодро — можно попробовать размяться полегче.`;
  return base;
}

/**
 * Восстановление мышц: «4/5» с пятью чертами, вывод словами и карта тела тушью.
 * Раньше жила на главной клиента; главная теперь — только про сегодняшний день
 * (владелец 04.10: «слишком много кнопок — человек теряется»), а подробности по
 * мышцам — во вкладке «Прогресс → Тело». Пока данных нет (новичок) — карточки нет.
 */
export function RecoveryCard({ clientId }: { clientId: string }) {
  const theme = useApp((s) => s.theme);
  const { data: readiness = [] } = useQuery({ queryKey: ['readiness', clientId], queryFn: () => api.getReadiness(clientId) });
  const { data: todayCheckin } = useQuery({ queryKey: ['checkin-today', clientId], queryFn: () => api.getTodayCheckIn(clientId) });
  const { data: me } = useQuery({ queryKey: ['me-client'], queryFn: () => api.getMyClient() });
  const avg = averageReadiness(readiness.map((r) => r.score));
  if (avg == null) return null;
  const five = Math.max(1, Math.min(5, Math.round(avg / 20)));
  return (
    <>
      <SectionTitle icon="muscle">Восстановление мышц</SectionTitle>
      <Card style={{ marginBottom: 12 }}>
        {/* «Мел и гриф»: вместо кольца — крупная цифра и пять черт, как «Готовность 4/5» в неделе */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
          <div style={{ flexShrink: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div className="display" style={{ fontSize: 40, fontWeight: 800, lineHeight: 1 }}>{five}/5</div>
            <Dashes value={five} />
          </div>
          <div style={{ flex: 1, minWidth: 0, fontSize: 13, lineHeight: 1.5, color: 'var(--text-dim)' }}>
            {readinessBlurb(avg, todayCheckin)}
          </div>
        </div>
        <div style={{ marginTop: 14 }}>
          <MuscleMap readiness={readiness} sex={me?.sex ?? null} theme={theme} />
          <ReadinessLegend theme={theme} />
        </div>
      </Card>
    </>
  );
}
