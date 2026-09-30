import { cyclePlan, MESO_EMPHASIS_RU, type CycleModel, type MesoEmphasis, type TrainingLevel } from '@fit/domain';
import { PhaseChart } from './PhaseChart.js';

/** Цвет задачи мезоцикла — со смыслом: накопление спокойное, реализация — «горячая». */
const EMPHASIS_COLOR: Record<MesoEmphasis, string> = {
  base: 'var(--text-dim)',
  accumulation: 'var(--c-blue)',
  intensification: 'var(--c-yellow)',
  realization: 'var(--c-red)',
};

const DAY_RU = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'];

function weeksWord(n: number): string {
  const m10 = n % 10, m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return 'неделя';
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return 'недели';
  return 'недель';
}

/**
 * Циклы программы наглядно (просьба владельца: «учесть все виды циклов — микро, макро…»):
 * макроцикл — вся программа, полоса мезоциклов (блоков) с их задачами, под ней недели —
 * микроциклы с фазами «вход → набор → интенсив → разгрузка».
 */
export function CyclesDiagram({ weeks, level, model, days, weekdays, selected, onSelect }: {
  weeks: number;
  level: TrainingLevel;
  model: CycleModel;
  days: number;
  weekdays?: number[];
  selected?: number;
  onSelect?: (week: number) => void;
}) {
  const blocks = cyclePlan(weeks, level, model);
  const specs = blocks.flatMap((b) => b.weeks);
  const dayNames = weekdays?.length ? [...weekdays].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7)).map((d) => DAY_RU[d]).join(', ') : null;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ fontSize: 'var(--t-sm)', fontWeight: 800 }}>
        Макроцикл — {weeks} {weeksWord(weeks)}
        <span style={{ fontWeight: 500, color: 'var(--text-mute)' }}> · {weeks * days} тренировок</span>
      </div>

      {/* мезоциклы: доли полосы — по числу недель */}
      <div aria-hidden style={{ display: 'flex', gap: 3 }}>
        {blocks.map((b) => (
          <span
            key={b.index}
            style={{ flex: b.weeks.length, height: 8, borderRadius: 999, background: EMPHASIS_COLOR[b.emphasis], opacity: b.emphasis === 'base' ? 0.45 : 1 }}
          />
        ))}
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        {blocks.map((b) => {
          const info = MESO_EMPHASIS_RU[b.emphasis];
          return (
            <div key={b.index} style={{ display: 'grid', gridTemplateColumns: '10px minmax(0, 1fr)', gap: 8, alignItems: 'start' }}>
              <span style={{ width: 8, height: 8, borderRadius: 999, marginTop: 5, background: EMPHASIS_COLOR[b.emphasis], opacity: b.emphasis === 'base' ? 0.6 : 1 }} />
              <div style={{ fontSize: 'var(--t-xs)', lineHeight: 1.4, color: 'var(--text-dim)' }}>
                <b style={{ color: 'var(--text)' }}>
                  {blocks.length > 1 ? `Мезоцикл ${b.index + 1}` : 'Мезоцикл'} · {b.emphasis === 'base' ? info.label.toLowerCase() : info.label}
                </b>
                {' '}· нед. {b.fromWeek === b.toWeek ? b.fromWeek : `${b.fromWeek}–${b.toWeek}`} — {info.hint}
              </div>
            </div>
          );
        })}
      </div>

      {/* микроциклы — недели: высота столбика — нагрузка недели */}
      <PhaseChart weeks={specs.map((s) => ({ week: s.week, phase: s.phase }))} height={46} selected={selected} onSelect={onSelect} />
      <div style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)', lineHeight: 1.45 }}>
        Микроцикл — неделя: {days} {days === 1 ? 'тренировка' : days < 5 ? 'тренировки' : 'тренировок'}{dayNames ? ` (${dayNames})` : ''}. Внутри блока недели идут «вход → набор → интенсив → разгрузка».
      </div>
    </div>
  );
}
