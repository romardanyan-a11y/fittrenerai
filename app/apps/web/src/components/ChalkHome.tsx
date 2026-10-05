import { useId, type CSSProperties } from 'react';
import type { ProgramDay } from '@fit/shared';
import { isTimedExercise } from '@fit/shared';
import type { Momentum } from '@fit/domain';
import { pluralRu } from '@fit/domain';
import { Avatar } from './ui.js';
import { WhatsNewDot } from './WhatsNew.js';
import { SteelNumber } from './SteelNumber.js';
import heroPlatePng from '../../assets/plates/hero-plate.png';
import heroPlateWebp from '../../assets/plates/hero-plate.webp';
import marksMeta from '../assets/marks/marks.json';

/**
 * Главная клиента в облике «Мел и гриф» (утверждённый макет .impeccable/mocks/home-1.png,
 * владелец, 02.10.2026). Зал без глянца: тренировка дня выбита на грифе с насечкой и
 * магнезией, сделанное отмечается меловой чертой на тёмной «грифельной» плашке.
 *
 * Размеры — в долях ширины экрана (--cw = 1% ширины, см. .home-chalk в global.css): на
 * 512 px экран совпадает с макетом, на телефоне сжимается целиком, а мелкие подписи не
 * опускаются ниже читаемого размера.
 */

const fmtKg = (n: number) => String(Math.round(n * 10) / 10).replace('.', ',');
/** вслух для экранного диктора: «42,5 килограмма», «40 килограммов» */
const kgSpoken = (n: number) => (Number.isInteger(n) ? pluralRu(n, 'килограмм', 'килограмма', 'килограммов') : `${fmtKg(n)} килограмма`);

/** Дата сверху, крупное приветствие, аватар справа — вход в профиль. */
export function HomeHead({ date, name, avatarSrc, newsDot, onAvatar }: {
  date: string;
  name: string;
  avatarSrc: string | null;
  newsDot: boolean;
  onAvatar: () => void;
}) {
  const first = name.split(' ')[0] ?? name;
  return (
    <div className="hc-head">
      <div style={{ minWidth: 0 }}>
        <div className="hc-date">{date}</div>
        <h1 className="hc-greet">Привет, {first}</h1>
      </div>
      <button
        onClick={onAvatar}
        aria-label={newsDot ? 'Профиль и настройки — есть новое' : 'Профиль и настройки'}
        data-tour="avatar"
        className="hc-avatar"
      >
        <Avatar name={name} size={48} src={avatarSrc} />
        {newsDot && <WhatsNewDot />}
      </button>
    </div>
  );
}

/** «6 упражнений · ~50 мин · неделя 2 из 4 — набор» */
export function heroMeta(day: ProgramDay, minutes: number | null | undefined, week: number, weeks: number, phase: string | null, at?: string | null): string {
  const n = day.exercises.length;
  return [
    pluralRu(n, 'упражнение', 'упражнения', 'упражнений'),
    minutes ? `~${minutes} мин` : null,
    `неделя ${week} из ${Math.max(week, weeks)}${phase ? ` — ${phase}` : ''}`,
    at ? `в ${at}` : null,
  ].filter(Boolean).join(' · ');
}

/**
 * Тренировка дня на грифе: название крупно, вес первого подхода стальным клеймом, белая кнопка.
 * Тап по полосе (мимо кнопки) — «Тренировка дня» целиком: упражнения, замена, «Начать».
 */
export function BarHero({ day, meta, onStart, onOpen, startLabel = 'Начать тренировку', rest = false }: {
  day: ProgramDay;
  meta: string;
  onStart: () => void;
  onOpen: () => void;
  startLabel?: string;
  /** сегодня отдых: на грифе — ближайшая тренировка, кнопка «Сделать сегодня» — контуром,
   *  не главным действием (разбор Impeccable 04.10: в день отдыха грифа на главной не было) */
  rest?: boolean;
}) {
  const title = day.title.split(':')[0]!.trim();
  const first = day.exercises[0];
  // длинное название («Ноги и ягодицы») — мельче, чтобы самое длинное слово влезало
  const longest = Math.max(...title.split(/\s+/).map((w) => w.length));
  const titleScale = longest > 8 ? Math.max(0.62, 8 / longest) : 1;
  const firstWeight = first?.weightKg && !isTimedExercise(first.name) ? first.weightKg : null;
  return (
    <section
      className="hc-hero"
      aria-label={rest ? 'Сегодня отдых — ближайшая тренировка' : 'Тренировка на сегодня'}
      onClick={onOpen}
      // название крупным шрифтом может касаться края полосы — так задумано
      data-clip-ok
    >
      {/* касание по полосе открывает тренировку целиком; клавиатуре и диктору — отдельной
          кнопкой (раньше просмотр дня с главной был им недоступен, разбор Impeccable 05.10) */}
      <button type="button" className="row-open" aria-label="Посмотреть тренировку целиком" onClick={(e) => { e.stopPropagation(); onOpen(); }} />
      <picture>
        <source srcSet={heroPlateWebp} type="image/webp" />
        <img className="hc-hero-plate" src={heroPlatePng} alt="" draggable={false} />
      </picture>
      <ChalkEdgeFilter />
      <div className="hc-hero-inner">
        <h2 className="hc-title" style={titleScale < 1 ? ({ '--title-scale': titleScale.toFixed(3) } as CSSProperties) : undefined}>
          {title}
        </h2>
        {/* переносится только между частями и не заходит на магнезию справа */}
        <div className="hc-meta">
          {meta.split(' · ').map((part, i, all) => (
            <span key={i}>
              {i > 0 && ' '}
              {/* точка — через обычный пробел: шире нельзя, на 512 «набор» заезжал на магнезию */}
              <span className="hc-meta-part">{part}{i < all.length - 1 && ' ·'}</span>
            </span>
          ))}
        </div>
        {first && (
          <>
            {firstWeight ? (
              <SteelNumber className="hc-weight" value={fmtKg(firstWeight)} unit="кг" label={kgSpoken(firstWeight)} />
            ) : isTimedExercise(first.name) ? (
              <SteelNumber className="hc-weight" value={String(first.reps)} unit="с" label={pluralRu(first.reps, 'секунда', 'секунды', 'секунд')} />
            ) : (
              <SteelNumber className="hc-weight" value={String(first.reps)} unit="раз" label={pluralRu(first.reps, 'повтор', 'повтора', 'повторов')} />
            )}
            <div className="hc-weight-label">первый подход · {first.name.toLowerCase()}</div>
          </>
        )}
        <button
          className={rest ? 'hc-start ghost' : 'hc-start'}
          onClick={(e) => { e.stopPropagation(); onStart(); }}
        >
          {startLabel}
        </button>
      </div>
    </section>
  );
}

/**
 * Мел на заголовке грифа: середина букв — чистая белая, износ только узкой кромкой и сухой
 * надлом края (разбор Impeccable: равномерный шум делал буквы серыми — «грязный мел»,
 * которого просил избежать владелец; широкая кромка съедала штрих и лохматила край).
 * Без поддержки фильтра — чистый белый.
 */
function ChalkEdgeFilter() {
  return (
    <svg width="0" height="0" aria-hidden style={{ position: 'absolute' }}>
      <filter id="hc-chalk-edge" x="-4%" y="-8%" width="108%" height="116%" colorInterpolationFilters="sRGB">
        <feMorphology in="SourceAlpha" operator="erode" radius="0.8" result="core" />
        <feComposite in="SourceAlpha" in2="core" operator="out" result="edge" />
        <feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" seed="5" result="noise" />
        <feColorMatrix in="noise" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  -2.4 0 0 0 1.75" result="keep" />
        <feComposite in="edge" in2="keep" operator="in" result="worn" />
        <feComposite in="core" in2="worn" operator="over" result="mask" />
        <feDisplacementMap in="mask" in2="noise" scale="1" xChannelSelector="R" yChannelSelector="G" result="rough" />
        <feComposite in="SourceGraphic" in2="rough" operator="in" />
      </filter>
    </svg>
  );
}

/**
 * Тренировка сегодня уже сделана: гриф говорит «сделано» и где следующая, а кнопка «Сделать
 * ещё» — контуром, не главным действием. Раньше после «Итога» главная сразу звала на новую
 * тренировку — конец дня был новым заданием, а не «молодец, отдыхай» (разбор Impeccable 05.10,
 * решение владельца 05.10).
 */
export function DoneHero({ next, onMore, onOpen }: {
  /** «Ноги · ср, 8 окт в 19:00» — следующая тренировка; нет — пусто */
  next: string | null;
  onMore: () => void;
  /** тап по полосе — посмотреть следующую тренировку (если она известна) */
  onOpen?: () => void;
}) {
  return (
    <section className="hc-hero" aria-label="Сегодня тренировка сделана" onClick={onOpen} data-clip-ok>
      {onOpen && (
        <button type="button" className="row-open" aria-label="Посмотреть следующую тренировку" onClick={(e) => { e.stopPropagation(); onOpen(); }} />
      )}
      <picture>
        <source srcSet={heroPlateWebp} type="image/webp" />
        <img className="hc-hero-plate" src={heroPlatePng} alt="" draggable={false} />
      </picture>
      <ChalkEdgeFilter />
      <div className="hc-hero-inner">
        <h2 className="hc-title">Сегодня сделано</h2>
        <div className="hc-meta">
          <span className="hc-meta-part">{next ? `следующая — ${next}` : 'следующую подберём, когда будешь готов'}</span>
        </div>
        {/* меловая черта, как сделанный день на плашке недели, — вместо веса первого подхода */}
        <div className="hc-done-mark"><ChalkMark kind="stroke" /></div>
        <div className="hc-weight-label">отдыхай: мышцы растут между тренировками</div>
        <button className="hc-start ghost" onClick={(e) => { e.stopPropagation(); onMore(); }}>
          Сделать ещё
        </button>
      </div>
    </section>
  );
}

/** Меловая отметка на плашке: черта — сделано, круг — сегодня. Сухой край, без пыли. */
export function ChalkMark({ kind }: { kind: 'stroke' | 'circle' }) {
  const id = useId().replace(/:/g, '');
  return (
    <svg viewBox="0 0 40 24" className="hc-chalk" aria-hidden>
      <defs>
        <filter id={`chalk-${id}`} x="-20%" y="-20%" width="140%" height="140%">
          <feTurbulence type="fractalNoise" baseFrequency="1.1" numOctaves="2" seed="7" result="n" />
          <feDisplacementMap in="SourceGraphic" in2="n" scale="1.4" />
        </filter>
      </defs>
      {/* pathLength=1 — черта «пишется» мелом один раз при появлении (.hc-chalk-draw) */}
      <g filter={`url(#chalk-${id})`} fill="none" stroke="var(--chalk)" strokeLinecap="round" className="hc-chalk-draw">
        {kind === 'stroke' ? (
          <>
            <path d="M16.5 19.5 L22.5 4.5" strokeWidth="3" pathLength={1} />
            <path d="M17.6 18.6 L23.1 5.6" strokeWidth="1" opacity=".45" pathLength={1} />
          </>
        ) : (
          <path d="M20 4.2 C27.5 4 30.6 7.6 30.2 12.2 C29.8 17.4 25.3 20 19.4 19.8 C13.5 19.6 9.6 16.6 10 11.6 C10.4 7.4 14.6 4.4 21.6 4.9" strokeWidth="2.6" pathLength={1} />
        )}
      </g>
    </svg>
  );
}

/**
 * Метки тушью, как на макете: черты счёта «//» и штрихи «–––––» нарисованы сухой кистью
 * (лист из ChatGPT владельца по вырезке макета, .impeccable/build/marks) и лежат масками —
 * цвет даёт тема: тушь на светлой карточке, мел на тёмной. Соседние метки — разные.
 */
const MARKS = import.meta.glob<string>('../assets/marks/*.webp', { eager: true, query: '?url', import: 'default' });
const MARK_META: Record<'tally' | 'dash', { file: string; aspect: number }[]> = marksMeta;

function inkMark(kind: 'tally' | 'dash', i: number): CSSProperties {
  const list = MARK_META[kind];
  const m = list[i % list.length]!;
  const url = `url(${MARKS[`../assets/marks/${m.file}.webp`]})`;
  return { WebkitMaskImage: url, maskImage: url, aspectRatio: String(m.aspect) };
}

/** Черты счёта: сделанные — тушью, оставшиеся — бледные. */
function Tally({ done, total }: { done: number; total: number }) {
  return (
    <span className="hc-tally" aria-hidden>
      {Array.from({ length: total }, (_, i) => (
        <span key={i} className={i < done ? 'hc-ink on' : 'hc-ink'} style={inkMark('tally', i)} />
      ))}
    </span>
  );
}

/** Пять коротких штрихов: сколько из пяти. */
export function Dashes({ value }: { value: number }) {
  return (
    <span className="hc-dashes" aria-hidden>
      {[1, 2, 3, 4, 5].map((n) => (
        <span key={n} className={n <= value ? 'hc-ink hc-dash on' : 'hc-ink hc-dash'} style={inkMark('dash', n - 1)} />
      ))}
    </span>
  );
}

const WD = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];

/**
 * Неделя мелом: под днём, когда тренировался, — черта на «грифельной» плашке, сегодня —
 * обведено. Ниже три счёта: тренировки недели, привычки сегодня, готовность из пяти.
 */
export function ChalkWeek({ m, habits, readiness5 }: {
  m: Momentum;
  /** доля отмеченных сегодня привычек, 0…100; null — привычек нет */
  habits: number | null;
  /** готовность мышц, 1…5; null — данных ещё нет */
  readiness5: number | null;
}) {
  const start = new Date(`${m.week.start}T12:00:00`);
  const now = new Date();
  const todayIdx = Math.floor((new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12).getTime() - start.getTime()) / 86_400_000);
  const goal = Math.max(m.week.goal, m.week.done);
  return (
    <section className="hc-card hc-week" aria-label="Неделя">
      <h2 className="hc-card-title">Неделя</h2>
      <div className="hc-days">
        {WD.map((d, i) => {
          const done = (m.week.days[i] ?? 0) > 0;
          const today = i === todayIdx;
          return (
            <div key={d} className="hc-day" role="img" aria-label={`${d}${done ? ', тренировка сделана' : today ? ', сегодня' : ''}`}>
              <span className={today ? 'hc-day-label today' : 'hc-day-label'}>{d}</span>
              <span className="hc-tile">
                {done ? <ChalkMark kind="stroke" /> : today ? <ChalkMark kind="circle" /> : null}
              </span>
            </div>
          );
        })}
      </div>
      <div className="hc-metrics">
        <div className="hc-metric">
          <div className="hc-metric-label">Тренировки</div>
          <div className="hc-metric-value">
            <span>{m.week.done}/{goal}</span>
            <Tally done={Math.min(m.week.done, goal)} total={Math.min(goal, 7)} />
          </div>
        </div>
        <div className="hc-metric">
          <div className="hc-metric-label">Привычки</div>
          <div className="hc-metric-value"><span>{habits != null ? `${habits}%` : '—'}</span></div>
        </div>
        <div className="hc-metric">
          <div className="hc-metric-label">Готовность</div>
          <div className="hc-metric-value">
            <span>{readiness5 != null ? `${readiness5}/5` : '—'}</span>
            {readiness5 != null && <Dashes value={readiness5} />}
          </div>
        </div>
      </div>
    </section>
  );
}
