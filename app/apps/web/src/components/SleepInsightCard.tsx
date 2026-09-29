import { useQuery } from '@tanstack/react-query';
import { pluralRu } from '@fit/domain';
import { api } from '../api/index.js';
import { SectionTitle } from './ui.js';

/**
 * «Сон и выполнение плана» из «Ромы»: на тренировках самого человека видно, насколько
 * лучше идёт план после хорошего сна. Это убеждает спать сильнее любой статьи.
 * Пока сон не отмечается вовсе — карточки нет; отмечается, но мало — пишем, сколько ждать.
 */
export function SleepInsightCard({ clientId }: { clientId: string }) {
  const { data } = useQuery({ queryKey: ['sleep-insight', clientId], queryFn: () => api.getSleepInsight(clientId) });
  if (!data?.tracking) return null;
  const ready = data.diff != null && data.good && data.poor;
  const workouts = (n: number) => pluralRu(n, 'тренировка', 'тренировки', 'тренировок');
  return (
    <>
      <SectionTitle icon="sleep">Сон и выполнение плана</SectionTitle>
      <div style={{ background: 'var(--surface)', borderRadius: 22, padding: 16, boxShadow: 'var(--card-shadow)' }}>
        {ready ? (
          <>
            <p style={{ margin: '0 2px 10px', fontSize: 13, color: 'var(--text-mute)' }}>Сколько подходов сделано по плану:</p>
            <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr) minmax(0,1fr)', gap: 10 }}>
              <Tile value={`${data.good!.pct}%`} label="после хорошего сна" sub={workouts(data.good!.workouts)} />
              <Tile value={`${data.poor!.pct}%`} label="после недосыпа" sub={workouts(data.poor!.workouts)} />
            </div>
            <p style={{ margin: '10px 2px 0', fontSize: 13.5, color: 'var(--text-mute)', lineHeight: 1.45 }}>
              {data.diff! >= 5
                ? `Выспавшись, план выполняется на ${pluralRu(data.diff!, 'пункт', 'пункта', 'пунктов')} лучше — сон работает на результат.`
                : data.diff! <= -5
                  ? 'Пока разницы в пользу сна не видно. Данных станет больше — картина уточнится.'
                  : 'Разница пока небольшая. Посмотрим, как будет дальше.'}
            </p>
          </>
        ) : (
          <p style={{ margin: 0, fontSize: 14, color: 'var(--text-dim)', lineHeight: 1.5 }}>
            Здесь появится сравнение: как выполняется план после хорошего сна и после недосыпа. Нужно ещё примерно{' '}
            {workouts(Math.max(data.need, 1))} по плану с отметкой сна — привычкой «Сон» или в «Как ты сегодня?».
          </p>
        )}
      </div>
    </>
  );
}

function Tile({ value, label, sub }: { value: string; label: string; sub: string }) {
  return (
    <div style={{ background: 'var(--surface-2)', borderRadius: 16, padding: 12, minWidth: 0 }}>
      <b className="display" style={{ display: 'block', fontSize: 24, fontWeight: 700, lineHeight: 1.1, fontVariantNumeric: 'tabular-nums' }}>{value}</b>
      <span style={{ display: 'block', fontSize: 13, color: 'var(--text)', lineHeight: 1.3, marginTop: 4 }}>{label}</span>
      <span style={{ display: 'block', fontSize: 12, color: 'var(--text-mute)', lineHeight: 1.3, marginTop: 1 }}>{sub}</span>
    </div>
  );
}
