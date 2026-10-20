import type { Momentum } from '@fit/domain';
import { e1rm } from '@fit/domain';
import { Board } from './Board.js';
import type { ProgramDay } from '@fit/shared';
import { isTimedExercise } from '@fit/shared';
import { Card } from './ui.js';
import { Icon } from './Icon.js';
import { repsLabel } from '../lib/program.js';
import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { storageGet, storageSet } from '../lib/storage.js';
import { rain } from '../lib/confetti.js';
import { playSound } from '../lib/sound.js';
import { haptics } from '../platform/telegram.js';
import { useMountedFlag } from '../lib/motion.js';

/*
 * Главная клиента в стиле «Ромы» (выбор владельца, сентябрь 2026): кольца недели,
 * полоса дней и большая цветная карточка тренировки. Кольца и полоса — про
 * движение к цели (ради них возвращаются), карточка — одно главное действие.
 */

const WD = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];
const DAY_LETTERS = ['А', 'Б', 'В', 'Г', 'Д', 'Е', 'Ж'];
const fmtKg = (n: number) => String(n).replace('.', ',');
const weeksRu = (n: number) => (n % 10 === 1 && n % 100 !== 11 ? 'неделя' : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? 'недели' : 'недель');
const plural = (n: number, one: string, few: string, many: string) =>
  n % 10 === 1 && n % 100 !== 11 ? one : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? few : many;

export const dayLetter = (dayNumber: number) => DAY_LETTERS[(dayNumber - 1) % DAY_LETTERS.length] ?? String(dayNumber);

/* ------------------------------- кольца ------------------------------- */

export interface RingRow { label: string; value: number | null; max: number; shown: string; unit?: string; color: string }

/**
 * Три кольца, как в «Роме» (и в Apple Fitness), рядом — подписи с цифрами. Кольцо,
 * которое почти замкнулось, — сильный повод сделать последний шаг сегодня.
 */
function Rings({ rows, size = 86, stroke = 9 }: { rows: RingRow[]; size?: number; stroke?: number }) {
  // кольца заливаются при появлении — как одиночное Ring и кольца активности Apple; раньше
  // возникали сразу полными, «картинкой». Лесенка между кольцами — только в первый раз:
  // отметка привычки потом двигает кольцо без задержки
  const mounted = useMountedFlag();
  const [intro, setIntro] = useState(true);
  useEffect(() => { const t = window.setTimeout(() => setIntro(false), 1600); return () => window.clearTimeout(t); }, []);
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden style={{ flexShrink: 0, transform: 'rotate(-90deg)' }}>
        {rows.map((r, i) => {
          const rad = size / 2 - stroke / 2 - i * (stroke + 2.5);
          const c = 2 * Math.PI * rad;
          const pct = r.value == null || r.max <= 0 ? 0 : Math.max(0, Math.min(1, r.value / r.max));
          return (
            <g key={r.label}>
              <circle cx={size / 2} cy={size / 2} r={rad} fill="none" stroke={r.color} strokeOpacity={0.18} strokeWidth={stroke} />
              <circle
                cx={size / 2} cy={size / 2} r={rad} fill="none" stroke={r.color} strokeWidth={stroke} strokeLinecap="round"
                strokeDasharray={c} strokeDashoffset={c * (1 - (mounted ? pct : 0))}
                style={{ transition: `stroke-dashoffset 1.1s var(--ease-out) ${intro ? i * 0.12 : 0}s` }}
              />
            </g>
          );
        })}
      </svg>
      <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
        {rows.map((r) => (
          <div key={r.label} style={{ display: 'grid', gridTemplateColumns: '8px minmax(0, 1fr) auto', gap: 8, alignItems: 'center' }}>
            <i style={{ width: 8, height: 8, borderRadius: 999, background: r.color }} />
            <span style={{ fontSize: 13.5, color: 'var(--text-mute)', lineHeight: 1.2 }}>{r.label}</span>
            <b className="display" style={{ fontSize: 16, fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>
              {r.shown}{r.unit && <small style={{ fontFamily: 'var(--font-ui)', fontSize: 13, color: 'var(--text-mute)', fontWeight: 600 }}>{r.unit}</small>}
            </b>
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * Кольца и неделя — одной карточкой (distill по Impeccable, выбор владельца 01.10.2026).
 * Раньше это были две карточки подряд — кольца крупно и полоса недели отдельно, — и
 * тренировка дня уезжала за первый экран. Цифры и дни те же, места — меньше.
 * У клиента и у тренера вид один; тап по кольцам — onRings (у тренера — «Мой бизнес»).
 */
export function RingsWeek({ rows, onRings, ringsLabel, children }: {
  rows: RingRow[];
  onRings?: () => void;
  /** подпись кнопки колец для скринридера */
  ringsLabel?: string;
  /** полоса недели и строка под ней */
  children: ReactNode;
}) {
  return (
    <Card style={{ padding: '14px 8px 12px' }}>
      <div style={{ padding: '0 8px' }}>
        {onRings ? (
          <button
            onClick={() => { haptics.selection(); onRings(); }}
            aria-label={ringsLabel}
            style={{ display: 'block', width: '100%', padding: 0, border: 0, background: 'none', color: 'inherit', textAlign: 'left', borderRadius: 12 }}
          >
            <Rings rows={rows} />
          </button>
        ) : <Rings rows={rows} />}
      </div>
      <div aria-hidden style={{ height: 1, background: 'var(--line)', margin: '12px 8px 10px' }} />
      {children}
    </Card>
  );
}

/**
 * Главная клиента: тренировки недели, режим дня (привычки за сегодня), готовность
 * мышц — и неделя с буквами дней программы под ними.
 */
export function MomentumCard({ m, habits, readiness, planned }: {
  m: Momentum;
  habits: number | null;
  readiness: number | null;
  planned: Record<number, string>;
}) {
  return (
    <RingsWeek rows={[
      { label: 'Тренировки недели', value: m.week.done, max: m.week.goal, shown: String(m.week.done), unit: `/${m.week.goal}`, color: 'var(--plate-red)' },
      // как в «Роме»: второе кольцо — режим дня (привычки за сегодня)
      { label: 'Режим дня', value: habits, max: 100, shown: habits == null ? '—' : String(habits), unit: habits == null ? undefined : '%', color: 'var(--plate-yellow)' },
      { label: 'Готовность мышц', value: readiness, max: 100, shown: readiness == null ? '—' : String(readiness), unit: readiness == null ? undefined : '%', color: 'var(--plate-green)' },
    ]}>
      <WeekStrip m={m} planned={planned} />
    </RingsWeek>
  );
}

/* ------------------------------- неделя ------------------------------- */

export interface WeekDay {
  /** день закрыт: зелёный кружок с галочкой */
  done?: boolean;
  /** подпись под числом: буква дня программы у клиента, число записей у тренера */
  below?: string;
  /** прошедший день без данных — бледнее */
  dim?: boolean;
  /** записи дня точками вместо числа: проведённые — зелёные, остальные — серые (у тренера) */
  dots?: { done: number; planned: number };
}

/** До четырёх точек — видно «сколько» без подписи; больше — числом. */
function DayDots({ done, planned }: { done: number; planned: number }) {
  const n = done + planned;
  if (!n) return null;
  if (n > 4) return <>{n}</>;
  return (
    <span aria-hidden style={{ display: 'inline-flex', gap: 2.5, alignItems: 'center', height: 14 }}>
      {Array.from({ length: n }, (_, i) => (
        // проведённые — тушью, запланированные — пустым кружком (облик «Мел и гриф»: без светофора)
        <span key={i} style={{ width: 5, height: 5, borderRadius: 999, background: i < done ? 'var(--text)' : 'transparent', boxShadow: i < done ? undefined : 'inset 0 0 0 1.2px var(--text-mute)' }} />
      ))}
    </span>
  );
}

/** Подпись к точкам под днями — теми же точками: «● было ○ записано». Без неё точки
 *  под датами были немыми (разбор Impeccable 05.10). */
export function DotsLegend({ style }: { style?: CSSProperties }) {
  const dot = (done: boolean): CSSProperties => ({
    width: 6, height: 6, borderRadius: 999, flexShrink: 0,
    background: done ? 'var(--text)' : 'transparent', boxShadow: done ? undefined : 'inset 0 0 0 1.2px var(--text-mute)',
  });
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, whiteSpace: 'nowrap', fontSize: 'var(--t-sm)', color: 'var(--text-mute)', ...style }}>
      <span aria-hidden style={dot(true)} />было
      <span aria-hidden style={{ ...dot(false), marginLeft: 6 }} />записано
    </span>
  );
}

/**
 * Семь дней с понедельника: числа, закрытые дни — галочкой тушью, сегодня — в обводке,
 * выбранный (если полосой выбирают день) — залит цветом текста, как активная вкладка.
 */
export function WeekDays({ start, days, today, selected, onPick, diameter = 38, collapseEmpty = false }: {
  start: Date;
  days: WeekDay[];
  /** индекс сегодняшнего дня; нет в этой неделе — -1 */
  today: number;
  selected?: number;
  onPick?: (i: number) => void;
  /** диаметр кружка дня: в карточке с кольцами — поменьше */
  diameter?: number;
  /** подписей под числами нет ни у одного дня — не держать под них строку (в расписании
   *  не сворачиваем: полоса прыгала бы при листании недель) */
  collapseEmpty?: boolean;
}) {
  const below = !collapseEmpty || days.some((d) => d.below || d.dots);
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0, 1fr))', gap: 4 }}>
      {WD.map((d, i) => {
        const date = new Date(start.getTime() + i * 86_400_000).getDate();
        const day = days[i] ?? {};
        const isToday = i === today;
        const picked = selected === i;
        const circle = (
          <span
            style={{
              width: diameter, height: diameter, maxWidth: '100%', borderRadius: 999, display: 'grid', placeItems: 'center',
              fontWeight: 600, fontSize: diameter < 38 ? 14 : 15, fontVariantNumeric: 'tabular-nums',
              // закрытый день — галочкой тушью на лунке, а не зелёным кругом.
              // «Сегодня» — красным кругом, как на главной и в сетке расписания (разбор 12.10.2026:
              // было три способа — красный круг, обводка тушью и чёрная плашка); выбранный
              // другой день — тушью
              background: isToday && !day.done ? 'var(--plate-red)' : picked ? 'var(--text)' : day.done ? 'var(--surface-2)' : 'transparent',
              color: isToday && !day.done ? '#fff' : picked ? 'var(--bg)' : day.done ? 'var(--text)' : day.dim ? 'var(--text-mute)' : 'var(--text)',
              boxShadow: isToday && !day.done ? (picked ? '0 0 0 4px var(--tint-red)' : undefined) : isToday && picked ? '0 0 0 4px var(--tint-green)' : undefined,
              transition: 'background .2s ease, color .2s ease',
            }}
          >
            {day.done && !picked ? <Icon name="check" size={17} strokeWidth={2.8} /> : date}
          </span>
        );
        const body = (
          <>
            <span style={{ fontSize: 13, color: isToday ? 'var(--plate-red-text)' : 'var(--text-mute)', fontWeight: isToday ? 700 : 500 }}>{d}</span>
            {circle}
            {below && (
              <span style={{ fontSize: 12, fontWeight: 600, color: picked ? 'var(--text)' : 'var(--text-mute)', height: 14, display: 'grid', placeItems: 'center' }}>
                {day.dots ? <DayDots {...day.dots} /> : day.below ?? ''}
              </span>
            )}
          </>
        );
        return onPick ? (
          <button
            key={d}
            onClick={() => onPick(i)}
            aria-pressed={picked}
            aria-label={`${d}, ${date}${day.dots && day.dots.done + day.dots.planned ? ` · записей: ${day.dots.done + day.dots.planned}` : day.below ? ` · ${day.below}` : ''}`}
            style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 5, padding: 0, border: 0, background: 'none', color: 'inherit', minWidth: 0 }}
          >
            {body}
          </button>
        ) : (
          <div key={d} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 5 }}>{body}</div>
        );
      })}
    </div>
  );
}

/**
 * Полоса недели: числа, сделанные дни — зелёные, сегодня — в обводке, под числом —
 * буква дня программы, если на этот день стоит тренировка. Живёт в карточке с кольцами.
 */
function WeekStrip({ m, planned }: { m: Momentum; planned: Record<number, string> }) {
  const todayIdx = (new Date().getDay() + 6) % 7;
  const start = new Date(`${m.week.start}T12:00:00`);
  // цель недели закрыта — один раз за неделю маленький праздник: конфетти, отклик и строка вспыхивает
  const goalDone = m.week.goal > 0 && m.week.done >= m.week.goal;
  const [celebrate, setCelebrate] = useState(false);
  useEffect(() => {
    if (!goalDone) return;
    const key = `fit.weekGoal.${m.week.start}`;
    if (storageGet(key)) return;
    storageSet(key, '1');
    const t = window.setTimeout(() => {
      setCelebrate(true);
      rain(90);
      haptics.success();
      playSound('finish');
    }, 700);
    return () => window.clearTimeout(t);
  }, [goalDone, m.week.start]);
  return (
    <>
      <WeekDays
        start={start}
        today={todayIdx}
        diameter={34}
        collapseEmpty
        days={WD.map((_, i) => ({ done: (m.week.days[i] ?? 0) > 0, below: planned[i] }))}
      />
      {(m.streakWeeks > 0 || m.week.done > 0) && (
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 6, margin: '8px 8px 0', fontSize: 'var(--t-sm)', lineHeight: 1.4, color: m.streakAtRisk ? 'var(--partial)' : celebrate ? 'var(--c-green-text)' : 'var(--text-mute)', fontWeight: celebrate ? 700 : undefined, animation: celebrate ? 'badge-pop .6s var(--ease-quick)' : undefined }}>
          {m.streakWeeks > 0 && <Icon name="flame" size={13} strokeWidth={2.2} style={{ color: 'var(--partial)', flexShrink: 0, marginTop: 2 }} />}
          <span>
            {m.streakAtRisk
              ? `Серия ${m.streakWeeks} ${weeksRu(m.streakWeeks)} подряд — потренируйся на этой неделе, чтобы её не прервать`
              : m.week.done >= m.week.goal
                ? `Цель недели выполнена${m.streakWeeks > 1 ? ` · ${m.streakWeeks} ${weeksRu(m.streakWeeks)} подряд` : ''}`
                : `Ещё ${m.week.goal - m.week.done} до цели недели${m.streakWeeks > 1 ? ` · ${m.streakWeeks} ${weeksRu(m.streakWeeks)} подряд` : ''}`}
          </span>
        </div>
      )}
    </>
  );
}

/* ------------------------------- карточка дня ------------------------------- */

export const PHASE_RU: Record<string, string> = { intro: 'вход', build: 'набор', peak: 'интенсив', deload: 'разгрузка' };
/** Фаза для клиента — словами пользы, а не термином тренера: «набор» на грифе читался как
 *  «набор массы» у того, кто худеет (разбор Impeccable 05.10). Тренер видит PHASE_RU. */
export const PHASE_PLAIN: Record<string, string> = { intro: 'втягиваемся', build: 'веса растут', peak: 'тяжёлая', deload: 'лёгкая' };

/**
 * Большая карточка тренировки, как «День А» в «Роме»: цвет — фаза программы,
 * крупно — что за день, списком — первые упражнения с весами, внизу — одна кнопка.
 */
export function DayHero({ day, dayNumber, week, phase, minutes, readiness, note, onStart, onOpen }: {
  day: ProgramDay;
  dayNumber: number;
  week: number;
  phase?: string | null;
  minutes?: number | null;
  readiness: number | null;
  note?: string | null;
  onStart: () => void;
  onOpen: () => void;
}) {
  const sets = day.exercises.reduce((a, e) => a + e.sets, 0);
  // три упражнения, остальное — «и ещё N» (облик «Воздух»: карточка короче)
  const shown = day.exercises.slice(0, 3);
  const more = day.exercises.length - shown.length;
  const title = day.title.split(':')[0]!.trim();
  // подзаголовок — то, что после двоеточия («Жим: грудь · плечи»), иначе фокус дня,
  // если он не повторяет заголовок («Всё тело А» / «всё тело»)
  const focus = day.focus.join(', ');
  const subtitle = day.title.includes(':')
    ? day.title.split(':').slice(1).join(':').trim()
    : title.toLowerCase().includes(focus.toLowerCase()) ? '' : focus;
  return (
    <div
      onClick={onOpen}
      className="air-card"
      // облик «Воздух» (19.10.2026): белая карточка, а не красная с блинами; кнопка — тушью
      data-clip-ok
      style={{
        position: 'relative', overflow: 'hidden', borderRadius: 'var(--r-xl)', padding: '20px 18px 18px', color: 'var(--text)', cursor: 'pointer',
      }}
    >
      {/* программа открывается касанием по карточке, а для клавиатуры и диктора — отдельной
          кнопкой: раньше вся карточка была кнопкой, и «Начать тренировку» была кнопкой в кнопке */}
      <button type="button" className="row-open" aria-label="Открыть программу" onClick={(e) => { e.stopPropagation(); onOpen(); }} />
      <span aria-hidden className="day-hero-ring" />
      <div style={{ position: 'relative', display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 }}>
        <div style={{ minWidth: 0 }}>
          <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--text-mute)' }}>
            Неделя {week}{phase && PHASE_RU[phase] ? `, ${PHASE_RU[phase]}` : ''} · день {dayLetter(dayNumber)}
          </div>
          <div className="display" style={{ fontSize: 30, fontWeight: 600, lineHeight: 1.08, marginTop: 10, textWrap: 'balance' }}>{title}</div>
          {subtitle && <div style={{ fontSize: 16, fontWeight: 600, marginTop: 6 }}>{subtitle}</div>}
          <div style={{ fontSize: 14, color: 'var(--text-mute)', marginTop: 3 }}>
            {day.exercises.length} {plural(day.exercises.length, 'упражнение', 'упражнения', 'упражнений')}, {sets} {plural(sets, 'подход', 'подхода', 'подходов')}
            {minutes ? `, около ${minutes} мин` : ''}
          </div>
        </div>
        {readiness != null && (
          <span title="Готовность мышц" style={{ position: 'relative', width: 50, height: 50, flexShrink: 0 }}>
            <svg width={50} height={50} viewBox="0 0 50 50" style={{ transform: 'rotate(-90deg)' }} aria-hidden>
              <circle cx={25} cy={25} r={21} fill="none" stroke="var(--ring-track)" strokeWidth={4.5} />
              <circle cx={25} cy={25} r={21} fill="none" stroke="var(--plate-green)" strokeWidth={4.5} strokeLinecap="round"
                strokeDasharray={2 * Math.PI * 21} strokeDashoffset={2 * Math.PI * 21 * (1 - readiness / 100)} />
            </svg>
            <b style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', fontSize: 14, fontWeight: 650 }}>{readiness}</b>
          </span>
        )}
      </div>
      <div style={{ position: 'relative', marginTop: 14, borderTop: '1px solid var(--line)', paddingTop: 8 }}>
        {shown.map((e, i) => (
          <div key={i} style={{ display: 'flex', justifyContent: 'space-between', gap: 10, fontSize: 14, padding: '3px 0' }}>
            <span style={{ overflowWrap: 'break-word', fontWeight: 500, minWidth: 0 }}>{e.name}</span>
            <b style={{ fontWeight: 600, fontVariantNumeric: 'tabular-nums', flexShrink: 0 }}>
              {isTimedExercise(e.name)
                ? `${e.sets} × ${repsLabel(e)}${e.weightKg ? ` · ${fmtKg(e.weightKg)} кг` : ''}`
                : e.weightKg ? `${fmtKg(e.weightKg)} × ${e.reps}` : `${e.sets} × ${repsLabel(e)}`}
            </b>
          </div>
        ))}
        {more > 0 && <div style={{ fontSize: 14, color: 'var(--text-mute)', padding: '3px 0' }}>и ещё {more}</div>}
      </div>
      <button
        // по этой метке карточка клиента понимает, видна ли кнопка, и прячет нижнюю
        data-hero-start
        onClick={(e) => { e.stopPropagation(); onStart(); }}
        style={{
          position: 'relative', marginTop: 16, width: '100%', height: 52, borderRadius: 999, border: 0,
          display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8,
          background: 'var(--volt)', color: 'var(--volt-ink)', fontWeight: 600, fontSize: 16,
        }}
      >
        Начать тренировку
        <Icon name="chevron" size={18} strokeWidth={2.4} />
      </button>
      {/* пояснение под кнопкой: справа блины, текст на них не читался (разбор 12.10.2026) */}
      {note && <div style={{ position: 'relative', fontSize: 14, color: 'var(--text-mute)', marginTop: 10, lineHeight: 1.4 }}>{note}</div>}
    </div>
  );
}

/* ------------------------------- прогресс ------------------------------- */

/**
 * «Прогресс за месяц»: лучший подход сейчас против месяца назад. Плюс 5 кг в
 * зеркале не видно — а это главная причина продолжать, поэтому показываем прямо.
 */
export function ProgressMomentumCard({ m }: { m: Momentum }) {
  if (!m.progress.length) return null;
  // Табло (брендбук 14.10.2026): самый большой рост — одним числом на графите, остальное
  // строками ниже. Процент — к расчётному максимуму месяц назад.
  const [top, ...rest] = m.progress;
  const before1rm = e1rm(top!.before.weight, top!.before.reps);
  const pct = before1rm > 0 ? Math.round((top!.gainKg / before1rm) * 100) : 0;
  return (
    <>
      <Board
        label="РОСТ ЗА МЕСЯЦ"
        aside={top!.name}
        value={top!.gainKg}
        decimals={Number.isInteger(top!.gainKg) ? 0 : 1}
        prefix="+"
        unit="кг"
        delta={pct > 0 ? { text: `+${pct}%`, tone: 'up' } : undefined}
        caption={<>к максимуму на раз<br />{fmtKg(top!.before.weight)}×{top!.before.reps} → {fmtKg(top!.after.weight)}×{top!.after.reps}</>}
        ariaLabel={`${top!.name}: плюс ${fmtKg(top!.gainKg)} килограмма к максимуму на раз за месяц`}
      />
      {rest.length > 0 && (
        <Card style={{ marginTop: 10 }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {rest.map((p) => (
              <div key={p.exerciseId} style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ overflowWrap: 'break-word', fontWeight: 600, fontSize: 'var(--t-md)' }}>{p.name}</div>
                  <div className="mono" style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)', marginTop: 2 }}>
                    {fmtKg(p.before.weight)}×{p.before.reps} → <b style={{ color: 'var(--text)' }}>{fmtKg(p.after.weight)}×{p.after.reps}</b>
                  </div>
                </div>
                <span
                  className="mono"
                  style={{ flexShrink: 0, padding: '5px 9px', borderRadius: 999, fontWeight: 650, fontSize: 'var(--t-sm)', background: 'var(--surface-2)', color: 'var(--c-green-text)' }}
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
      )}
    </>
  );
}
