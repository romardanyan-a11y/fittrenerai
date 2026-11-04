import { MoreButton } from './ui.js';
import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { ClientProgram, ProgramDay, MuscleSlug, Sex, WorkoutSummary } from '@fit/shared';
import { MUSCLE_GROUPS } from '@fit/shared/data';
import { pluralRu, programVolumeRows } from '@fit/domain';
import { api } from '../api/index.js';
import { useApp } from '../store/app.js';
import { useOverlay } from '../store/ui.js';
import { Icon } from './Icon.js';
import { JournalExport } from './JournalExport.js';
import { CountUpText } from '../lib/fx.js';
import { MuscleMap, ReadinessLegend } from './MuscleMap.js';
import { dayLetter, PHASE_PLAIN } from './Momentum.js';
import { PHASE_RU } from './PhaseChart.js';
import { WorkoutPrint } from './WorkoutPrint.js';

/** «грудь, спина, плечи» — группы мышц дня словами (до трёх, остальное — «и ещё 1»). */
export function dayGroups(day: ProgramDay, max = 3): string {
  const names = day.focus.map((g) => MUSCLE_GROUPS.find((m) => m.slug === g)?.nameRu?.toLowerCase() ?? g);
  if (!names.length) return 'всё тело';
  return names.slice(0, max).join(', ') + (names.length > max ? ` и ещё ${names.length - max}` : '');
}

/**
 * Программа целиком одной карточкой наверху «Плана» (владелец 06.10.2026: «вкладка план
 * пустовато выглядит»): сколько тренировок пройдено, полоса по неделям — каждый блок одна
 * тренировка (сделана — зелёным, следующая — красным), и следующая тренировка с кнопкой
 * «Начать» — главное действие экрана.
 */
export function PlanHero({ program, nowWeek, done, next, nextLabel, minutes, onStart }: {
  program: ClientProgram;
  nowWeek: number;
  /** «неделя:день» сделанных */
  done: Set<string>;
  /** следующая по порядку или сегодняшняя по расписанию; null — программа пройдена */
  next: { week: number; day: number } | null;
  nextLabel: string;
  minutes: number | null;
  onStart: () => void;
}) {
  const total = program.weeks.reduce((n, w) => n + w.days.length, 0);
  const doneCount = program.weeks.reduce((n, w) => n + w.days.filter((_, i) => done.has(`${w.week}:${i + 1}`)).length, 0);
  const week = program.weeks.find((w) => w.week === nowWeek);
  const phase = week?.phase ? PHASE_PLAIN[week.phase] ?? PHASE_RU[week.phase] : null;
  const nextDay = next ? program.weeks.find((w) => w.week === next.week)?.days[next.day - 1] ?? null : null;
  const weeksLeft = program.weeks.filter((w) => w.week > nowWeek).length;
  // длинная программа — без номеров недель под полосой, иначе цифры слипаются
  const numbered = program.weeks.length <= 12;
  return (
    <section className="plan-hero" aria-label="Программа">
      <div className="plan-hero-head">
        <div style={{ minWidth: 0 }}>
          <h2 className="plan-hero-title">{program.title}</h2>
          <div className="plan-hero-sub">
            неделя {nowWeek} из {program.weeks.length}{phase ? ` · ${phase}` : ''}
          </div>
        </div>
        <div className="plan-hero-count" aria-label={`Сделано ${doneCount} из ${total} тренировок`}>
          <b><CountUpText value={doneCount} /></b>
          <span>из {total}</span>
        </div>
      </div>

      {/* полоса программы: блок — тренировка, группа — неделя */}
      <div className="plan-track" aria-hidden>
        {program.weeks.map((w) => (
          <div key={w.week} className="plan-track-week">
            <div className="plan-track-days">
              {w.days.map((_, i) => {
                const isDone = done.has(`${w.week}:${i + 1}`);
                const isNext = !!next && next.week === w.week && next.day === i + 1;
                return <i key={i} className={isDone ? 'done' : isNext ? 'next' : undefined} />;
              })}
            </div>
            {numbered && <span className={w.week === nowWeek ? 'now' : undefined}>{w.week}</span>}
          </div>
        ))}
      </div>
      <div className="plan-hero-note">
        {doneCount === 0
          ? 'первая тренировка впереди — полоса начнёт зеленеть'
          : doneCount >= total
            ? 'программа пройдена целиком'
            : `${pluralRu(total - doneCount, 'тренировка', 'тренировки', 'тренировок')} до конца${weeksLeft > 0 ? ` · ещё ${pluralRu(weeksLeft, 'неделя', 'недели', 'недель')}` : ''}`}
      </div>

      {next && nextDay && (
        <div className="plan-next">
          <span className="plan-next-letter">{dayLetter(next.day)}</span>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div className="plan-next-title">{nextDay.title}</div>
            <div className="plan-next-meta">
              {nextLabel} · {dayGroups(nextDay)}{minutes ? ` · ~${minutes} мин` : ''}
            </div>
          </div>
          <button className="plan-next-start" onClick={onStart}>
            <Icon name="play" size={15} strokeWidth={2.4} />
            Начать
          </button>
        </div>
      )}
    </section>
  );
}

/**
 * «Что качаем на этой неделе»: подходы недели по мышцам (с долями: жим лёжа — грудь целиком,
 * трицепс и передняя дельта наполовину) на фигуре светофором, как карта нагрузки после
 * тренировки (владелец 06.10.2026: «по цветам светофора, чтобы было понятнее»): больше всего —
 * кирпич, средне — охра, чуть-чуть — зелень. Видно, где главная работа недели.
 */
export function WeekMuscles({ program, week, sex }: { program: ClientProgram; week: number; sex: Sex | null }) {
  const theme = useApp((s) => s.theme);
  const days = program.weeks.find((w) => w.week === week)?.days ?? [];
  const shares = program.muscles;
  const rows = useMemo(
    () => (shares ? programVolumeRows(days, (id) => shares[id], { level: program.meta?.level ?? 'intermediate' }).filter((r) => r.sets > 0) : []),
    [days, shares, program.meta?.level],
  );
  if (!rows.length) return null;
  const top = Math.max(...rows.map((r) => r.sets));
  // шкала готовности: 0 — кирпич, 100 — зелень; самая нагруженная мышца — 0
  const readiness = rows.map((r) => ({ muscle: r.muscle as MuscleSlug, score: Math.round(100 - (r.sets / top) * 100) }));
  const leaders = [...rows].sort((a, b) => b.sets - a.sets).slice(0, 3).map((r) => r.label.toLowerCase());
  return (
    <section className="plan-muscles" aria-label={`Что качаем на неделе ${week}`}>
      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 8 }}>
        <h3 style={{ margin: 0, fontSize: 17, fontWeight: 650 }}>Что качаем на неделе</h3>
        <span style={{ fontSize: 14, fontWeight: 600, color: 'var(--text-mute)' }}>неделя {week}</span>
      </div>
      <p style={{ margin: '4px 0 6px', fontSize: 14, lineHeight: 1.4, color: 'var(--text-dim)' }}>
        Больше всего — {leaders.join(', ')}
      </p>
      <MuscleMap readiness={readiness} sex={sex} theme={theme} height={220} />
      <ReadinessLegend theme={theme} load />
    </section>
  );
}

const WD_SHORT = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'];
const MONTH_SHORT = ['янв', 'фев', 'мар', 'апр', 'мая', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
/** «сегодня», «вчера», «вс, 4 окт» — по дате с сервера, иначе по «дней назад». */
function whenLabel(w: WorkoutSummary): string {
  if (w.daysAgo === 0) return 'сегодня';
  if (w.daysAgo === 1) return 'вчера';
  const d = w.date ? new Date(`${w.date}T12:00:00`) : new Date(Date.now() - w.daysAgo * 86_400_000);
  return `${WD_SHORT[d.getDay()]}, ${d.getDate()} ${MONTH_SHORT[d.getMonth()]}`;
}

/**
 * История тренировок прямо в «Плане» (владелец 06.10.2026: «в плане должна быть история
 * тренировок»): последние тренировки с датой, подходами и тоннажем, у тренировки по
 * программе — буква дня. Касание — разбор тренировки. Перенесённые из дневника — тоже здесь.
 */
export function WorkoutHistory({ clientId }: { clientId: string }) {
  const show = useOverlay((s) => s.show);
  const [all, setAll] = useState(false);
  const { data: list = [] } = useQuery({
    queryKey: ['recent', clientId, 30],
    queryFn: () => api.getRecentWorkouts(clientId, 30),
    enabled: !!clientId,
  });
  const shown = all ? list : list.slice(0, 5);
  return (
    <section className="plan-history" aria-label="История тренировок">
      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 8 }}>
        <h3 style={{ margin: 0, fontSize: 17, fontWeight: 650 }}>История тренировок</h3>
        {list.length > 0 && <span style={{ fontSize: 14, fontWeight: 600, color: 'var(--text-mute)' }}>последние {list.length}</span>}
      </div>
      {list.length === 0 ? (
        <p style={{ margin: '8px 0 0', fontSize: 14, lineHeight: 1.45, color: 'var(--text-mute)' }}>
          Здесь появятся сделанные тренировки. Есть старый дневник — перенеси его: «Прогресс» → «Перенести прошлые тренировки».
        </p>
      ) : (
        <div style={{ marginTop: 6 }}>
          {shown.map((w, i) => (
            <button key={w.id} className="plan-history-row" style={{ borderTop: i ? '1px solid var(--line)' : undefined }} onClick={() => show('past', { workout: w, clientId })}>
              <span className="plan-history-mark" aria-hidden>
                {w.program ? dayLetter(w.program.day) : <Icon name="check" size={16} strokeWidth={2.6} />}
              </span>
              <span style={{ flex: 1, minWidth: 0 }}>
                <span className="plan-history-title">{w.title}</span>
                <span className="plan-history-meta">
                  {whenLabel(w)} · {pluralRu(w.setsCount, 'подход', 'подхода', 'подходов').replace(' ', '\u00a0')}{w.tonnage > 0 ? ` · ${String(w.tonnage).replace('.', ',')}\u00a0т` : ''}
                </span>
              </span>
              <WorkoutPrint print={w.print} height={30} mini />
              <Icon name="chevron" size={16} color="var(--text-mute)" />
            </button>
          ))}
          {list.length > 5 && (
            <MoreButton open={all} onClick={() => setAll((v) => !v)}>{all ? 'Свернуть' : `Показать все · ${list.length}`}</MoreButton>
          )}
          {/* весь журнал файлом Excel — как «Копия журнала» в «Роме» владельца */}
          <JournalExport clientId={clientId} />
        </div>
      )}
    </section>
  );
}
