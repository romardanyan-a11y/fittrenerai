import type { Momentum } from '@fit/domain';
import { Card, Ring, SectionTitle } from './ui.js';
import { Icon } from './Icon.js';

const DAYS = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];
const fmtKg = (n: number) => String(n).replace('.', ',');
const weeksRu = (n: number) => (n % 10 === 1 && n % 100 !== 11 ? 'неделя' : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? 'недели' : 'недель');
const workoutsRu = (n: number) => (n % 10 === 1 && n % 100 !== 11 ? 'тренировка' : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? 'тренировки' : 'тренировок');

/**
 * «Эта неделя»: сколько сделано из цели, по каким дням, и серия недель подряд.
 * Близкая достижимая цель («ещё одна до цели недели») тянет открыть приложение
 * сильнее, чем абстрактные очки. Серия — неделями: отдых между тренировками
 * не должен её рвать.
 */
export function WeekMomentumCard({ m }: { m: Momentum }) {
  const { done, goal, days } = m.week;
  const left = Math.max(0, goal - done);
  const todayIdx = (new Date().getDay() + 6) % 7;
  const title = left === 0 ? 'Цель недели выполнена' : done === 0 ? `Цель недели — ${goal} ${workoutsRu(goal)}` : `Ещё ${left} до цели недели`;
  const sub = m.streakAtRisk
    ? `Серия ${m.streakWeeks} ${weeksRu(m.streakWeeks)} подряд — потренируйся на этой неделе, чтобы её не прервать`
    : m.streakWeeks > 1
      ? `${m.streakWeeks} ${weeksRu(m.streakWeeks)} подряд без пропусков`
      : left === 0 ? 'Отличная неделя — дальше можно отдыхать или добрать объём' : 'Каждая тренировка приближает к цели';
  return (
    <Card style={{ marginBottom: 12 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
        <Ring value={Math.min(done, goal)} max={goal} size={58} stroke={6} color={left === 0 ? 'var(--ready)' : 'var(--volt)'}>
          <span className="mono" style={{ fontWeight: 800, fontSize: 15 }}>{done}/{goal}</span>
        </Ring>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontWeight: 800, fontSize: 'var(--t-md)' }}>{title}</div>
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: 5, fontSize: 'var(--t-sm)', color: m.streakAtRisk ? 'var(--partial)' : 'var(--text-mute)', marginTop: 3, lineHeight: 1.4 }}>
            {m.streakWeeks > 0 && <Icon name="flame" size={13} strokeWidth={2.2} style={{ color: 'var(--partial)', flexShrink: 0, marginTop: 2 }} />}
            <span>{sub}</span>
          </div>
        </div>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0, 1fr))', gap: 4, marginTop: 12 }}>
        {DAYS.map((d, i) => {
          const on = (days[i] ?? 0) > 0;
          const today = i === todayIdx;
          return (
            <div key={d} style={{ textAlign: 'center' }}>
              <div
                style={{
                  height: 26, borderRadius: 8, display: 'grid', placeItems: 'center',
                  background: on ? 'var(--volt)' : 'var(--surface-2)',
                  color: on ? 'var(--volt-ink)' : 'transparent',
                  border: today && !on ? '1.5px solid var(--volt)' : '1px solid var(--line)',
                }}
              >
                {on && <Icon name="check" size={13} strokeWidth={2.8} />}
              </div>
              <div style={{ fontSize: 10, marginTop: 3, color: today ? 'var(--text)' : 'var(--text-mute)', fontWeight: today ? 800 : 600 }}>{d}</div>
            </div>
          );
        })}
      </div>
    </Card>
  );
}

/**
 * «Прогресс за месяц»: лучший подход сейчас против месяца назад. Плюс 5 кг в
 * зеркале не видно — а это главная причина продолжать, поэтому показываем прямо.
 */
export function ProgressMomentumCard({ m }: { m: Momentum }) {
  if (!m.progress.length) return null;
  return (
    <>
      <SectionTitle icon="chart">Прогресс за месяц</SectionTitle>
      <Card>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {m.progress.map((p) => (
            <div key={p.exerciseId} style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 700, fontSize: 'var(--t-md)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{p.name}</div>
                <div className="mono" style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)', marginTop: 2 }}>
                  {fmtKg(p.before.weight)}×{p.before.reps} → <b style={{ color: 'var(--text)' }}>{fmtKg(p.after.weight)}×{p.after.reps}</b>
                </div>
              </div>
              <span
                className="mono"
                style={{ flexShrink: 0, padding: '5px 9px', borderRadius: 9, fontWeight: 800, fontSize: 'var(--t-sm)', background: 'var(--volt-soft)', color: 'var(--volt-text)' }}
              >
                +{fmtKg(p.gainKg)} кг
              </span>
            </div>
          ))}
        </div>
        <div style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)', marginTop: 10, lineHeight: 1.4 }}>
          «+ кг» — насколько выросла сила: расчётный максимум на один раз по лучшему подходу.
        </div>
      </Card>
    </>
  );
}
