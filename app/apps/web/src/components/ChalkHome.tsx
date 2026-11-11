import type { ReactNode } from 'react';
import type { CSSProperties } from 'react';
import type { ProgramDay } from '@fit/shared';
import { isTimedExercise } from '@fit/shared';
import type { Momentum } from '@fit/domain';
import { pluralRu } from '@fit/domain';
import { Avatar } from './ui.js';
import { useDesktop } from '../lib/desktop.js';
import { WhatsNewDot } from './WhatsNew.js';
import { Icon } from './Icon.js';
import { CountUpText } from '../lib/fx.js';
import heroPlatesPng from '../../assets/plates/hero-plates.png';
import heroPlatesWebp from '../../assets/plates/hero-plates.webp';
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
export function HomeHead({ date, name, avatarSrc, newsDot, onAvatar, chat, streak }: {
  /** подпись над приветствием; в облике «Воздух» у клиента её нет */
  date?: string;
  name: string;
  avatarSrc: string | null;
  newsDot: boolean;
  onAvatar: () => void;
  /** переписка с тренером — круглая кнопка слева от аватара (только у клиента тренера) */
  chat?: { unread: number; onOpen: () => void };
  /** огонёк серии активных дней (DailyStreak) — первым в ряду кнопок шапки */
  streak?: ReactNode;
}) {
  // на компьютере «Setly» уже стоит в боковом меню — в шапке день, как у других экранов
  const desk = useDesktop();
  const today = desk ? new Date().toLocaleDateString('ru-RU', { weekday: 'long', day: 'numeric', month: 'long' }) : '';
  return (
    <div className="hc-head">
      <div style={{ minWidth: 0 }}>
        {desk ? <div className="hc-date">{today.charAt(0).toUpperCase() + today.slice(1)}</div> : date && <div className="hc-date">{date}</div>}
        <h1 className="hc-logo">{desk ? 'Сегодня' : 'Setly'}</h1>
      </div>
      <div className="hc-head-actions">
        {streak}
        {chat && (
          <button
            onClick={chat.onOpen}
            className="hc-chat"
            data-ripple
            aria-label={chat.unread ? `Переписка с тренером — новых сообщений: ${chat.unread}` : 'Переписка с тренером'}
          >
            <Icon name="chat" size={22} />
            {chat.unread > 0 && <span key={chat.unread} className="hc-chat-count" aria-hidden>{chat.unread > 9 ? '9+' : chat.unread}</span>}
          </button>
        )}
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

/** Блины на прозрачном фоне — правая часть цветной карточки тренировки дня. */
function HeroPlates() {
  return (
    // украшение, которое намеренно уходит за край карточки (обрезает .hc-hero) — диктору не нужно
    <picture aria-hidden="true">
      <source srcSet={heroPlatesWebp} type="image/webp" />
      <img className="hc-hero-plates" src={heroPlatesPng} alt="" draggable={false} />
    </picture>
  );
}

/**
 * Тренировка дня — цветная карточка по макету главной из ChatGPT владельца (06.10.2026,
 * «приложение слишком серое»): красная, справа блины, название крупно, вес первого подхода
 * и белая кнопка. Сегодня отдых — синяя, ближайшая тренировка и «Сделать сегодня» контуром.
 * Тап по карточке (мимо кнопки) — «Тренировка дня» целиком: упражнения, замена, «Начать».
 */
export function BarHero({ day, meta, onStart, onOpen, startLabel = 'Начать тренировку', rest = false, kicker, heading, openLabel }: {
  day: ProgramDay;
  meta: string;
  /** подпись над названием; по умолчанию «Тренировка дня» / «Сегодня отдых» */
  kicker?: string;
  /** крупное название; по умолчанию — название дня программы (у тренера — имя клиента) */
  heading?: string;
  /** что откроет касание по карточке — для клавиатуры и диктора */
  openLabel?: string;
  onStart: () => void;
  onOpen: () => void;
  startLabel?: string;
  /** сегодня отдых: на карточке — ближайшая тренировка, кнопка «Сделать сегодня» — контуром,
   *  не главным действием (разбор Impeccable 04.10: в день отдыха тренировки на главной не было) */
  rest?: boolean;
}) {
  const title = heading ?? day.title.split(':')[0]!.trim();
  const first = day.exercises[0];
  // длинное название («Ноги и ягодицы») — мельче, чтобы самое длинное слово влезало
  const longest = Math.max(...title.split(/\s+/).map((w) => w.length));
  // с 7 букв, а не с 8: восемь прописных («СОКОЛОВА» у тренера) вылезали за 66 % карточки
  const titleScale = longest > 7 ? Math.max(0.62, 7 / longest) : 1;
  const timed = !!first && isTimedExercise(first.name);
  const firstWeight = first?.weightKg && !timed ? first.weightKg : null;
  const value = first ? (firstWeight ? fmtKg(firstWeight) : String(first.reps)) : null;
  const unit = firstWeight ? 'кг' : timed ? 'с' : 'раз';
  const spoken = !first ? '' : firstWeight ? kgSpoken(firstWeight)
    : timed ? pluralRu(first.reps, 'секунда', 'секунды', 'секунд') : pluralRu(first.reps, 'повтор', 'повтора', 'повторов');
  return (
    <section
      className={rest ? 'hc-hero rest' : 'hc-hero'}
      aria-label={kicker ?? (rest ? 'Сегодня отдых — ближайшая тренировка' : 'Тренировка на сегодня')}
      onClick={onOpen}
      // блины и крупное название могут касаться края карточки — так задумано
      data-clip-ok
    >
      {/* касание по карточке открывает тренировку целиком; клавиатуре и диктору — отдельной
          кнопкой (раньше просмотр дня с главной был им недоступен, разбор Impeccable 05.10) */}
      <button type="button" className="row-open" aria-label={openLabel ?? 'Посмотреть тренировку целиком'} onClick={(e) => { e.stopPropagation(); onOpen(); }} />
      <HeroPlates />
      <div className="hc-hero-inner">
        <div className="hc-kicker">{kicker ?? (rest ? 'Сегодня отдых' : 'Тренировка дня')}</div>
        {/* у «Ё» точки выше прописных: при межстрочном 0,84 они налезали на подпись сверху */}
        <h2
          className={/ё/i.test(title) ? 'hc-title yo' : 'hc-title'}
          style={titleScale < 1 ? ({ '--title-scale': titleScale.toFixed(3) } as CSSProperties) : undefined}
        >
          {title}
        </h2>
        {/* переносится только между частями и не заходит на блины справа */}
        <div className="hc-meta">
          {meta.split(' · ').map((part, i, all) => (
            <span key={i}>
              {i > 0 && ' '}
              <span className="hc-meta-part">{part}{i < all.length - 1 && ' ·'}</span>
            </span>
          ))}
        </div>
        {first && value && (
          <div className="hc-first">
            <span className="hc-weight" role="img" aria-label={spoken}>
              {value}<span className="hc-weight-unit"> {unit}</span>
            </span>
            <span className="hc-weight-label">первый подход<br />{first.name.toLowerCase()}</span>
          </div>
        )}
        <button
          className={rest ? 'hc-start ghost' : 'hc-start'}
          onClick={(e) => { e.stopPropagation(); onStart(); }}
        >
          {startLabel}
          <Icon name="chevron" size={18} strokeWidth={2.4} />
        </button>
      </div>
    </section>
  );
}

/**
 * Тренировка сегодня уже сделана: зелёная карточка говорит «сделано» и где следующая, а кнопка
 * «Сделать ещё» — контуром, не главным действием. Раньше после «Итога» главная сразу звала на
 * новую тренировку — конец дня был новым заданием, а не «молодец, отдыхай» (разбор Impeccable
 * 05.10, решение владельца 05.10).
 */
export function DoneHero({ next, onMore, onOpen }: {
  /** «Ноги · ср, 8 окт в 19:00» — следующая тренировка; нет — пусто */
  next: string | null;
  onMore: () => void;
  /** тап по карточке — посмотреть следующую тренировку (если она известна) */
  onOpen?: () => void;
}) {
  return (
    <section className="hc-hero done" aria-label="Сегодня тренировка сделана" onClick={onOpen} data-clip-ok>
      {onOpen && (
        <button type="button" className="row-open" aria-label="Посмотреть следующую тренировку" onClick={(e) => { e.stopPropagation(); onOpen(); }} />
      )}
      <HeroPlates />
      <div className="hc-hero-inner">
        <div className="hc-kicker">Тренировка дня</div>
        <h2 className="hc-title">Сегодня сделано</h2>
        <div className="hc-meta">
          <span className="hc-meta-part">{next ? `следующая — ${next}` : 'следующую подберём, когда будешь готов'}</span>
        </div>
        <div className="hc-first">
          <span className="hc-done-check" aria-hidden><Icon name="check" size={26} strokeWidth={3} /></span>
          <span className="hc-weight-label">мышцы растут<br />на отдыхе</span>
        </div>
        <button className="hc-start ghost" onClick={(e) => { e.stopPropagation(); onMore(); }}>
          Сделать ещё
        </button>
      </div>
    </section>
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
 * Неделя цветом (макет главной из ChatGPT владельца, 06.10.2026): сделанный день — зелёный
 * круг с галочкой, сегодня — красный круг с днём, остальные — светлые. Ниже три счёта
 * плитками со своим цветом: тренировки — красный, привычки — жёлтый, готовность — зелёный.
 * Числа — те же, что в блоках ниже: привычки «3/5», как «Режим дня», готовность мышц «73 %»,
 * как в карточке «Восстановление» и в «Теле» (было «Привычки 60 %» и «Готовность 4/5» —
 * самочувствие — рядом с «73 %»: разбор глазами клиента 08.10.2026, одно слово — разные числа).
 * «Восстановление» в плитку на 320 px не влезает — плитка зовёт число его именем.
 * На главной (свежий разбор 08.10.2026) третья плитка — серия недель подряд: готовность
 * там уже крупно в карточке с картой тела, а повода вернуться на главной не было.
 */
export function ChalkWeek({ m, habits, recovery, streak }: {
  m: Momentum;
  /** отмечено сегодня привычек из скольких; null — привычек нет */
  habits: { done: number; total: number } | null;
  /** средняя готовность мышц, 0…100; null — данных ещё нет */
  recovery: number | null;
  /** недель подряд с тренировками — вместо готовности (главная); undefined — плитка готовности */
  streak?: number | null;
}) {
  const start = new Date(`${m.week.start}T12:00:00`);
  const now = new Date();
  const todayIdx = Math.floor((new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12).getTime() - start.getTime()) / 86_400_000);
  const goal = Math.max(m.week.goal, m.week.done);
  return (
    <section className="hc-card hc-week" aria-label="Неделя">
      <div className="hc-card-head">
        <h2 className="hc-card-title">Неделя</h2>
        {goal > 0 && (
          <span className="hc-card-note">
            {/* что даст следующая тренировка, а не просто «ещё 1» (15.10.2026, эффект близкой цели) */}
            {m.week.done >= goal ? 'цель недели взята'
              : m.week.done === 0 && m.streakWeeks > 0 ? `одна — и серия ${m.streakWeeks + 1} нед.`
              : goal - m.week.done === 1 ? 'ещё одна — и цель недели'
              : `ещё ${pluralRu(goal - m.week.done, 'тренировка', 'тренировки', 'тренировок')}`}
          </span>
        )}
      </div>
      <div className="hc-days">
        {WD.map((d, i) => {
          const done = (m.week.days[i] ?? 0) > 0;
          const today = i === todayIdx;
          const cls = done ? 'hc-dot done' : today ? 'hc-dot today' : i < todayIdx ? 'hc-dot past' : 'hc-dot';
          return (
            <div key={d} className="hc-day" role="img" aria-label={`${d}${done ? ', тренировка сделана' : today ? ', сегодня' : ''}`}>
              <span className={today && done ? `${cls} now` : cls}>
                {done ? <Icon name="check" size={18} strokeWidth={3} /> : today ? now.getDate() : <i />}
              </span>
              <span className={today ? 'hc-day-label today' : 'hc-day-label'}>{d}</span>
            </div>
          );
        })}
      </div>
      <div className="hc-metrics">
        <div className="hc-metric red">
          <div className="hc-metric-label">Тренировки</div>
          <div className="hc-metric-value">
            <span className="hc-metric-icon" aria-hidden><Icon name="dumbbell" size={17} strokeWidth={2.3} /></span>
            <span><CountUpText value={m.week.done} />/{goal}</span>
          </div>
        </div>
        <div className="hc-metric yellow">
          <div className="hc-metric-label">Привычки</div>
          <div className="hc-metric-value">
            <span className="hc-metric-icon" aria-hidden><Icon name="target" size={17} strokeWidth={2.3} /></span>
            {habits != null ? <span><CountUpText value={habits.done} />/{habits.total}</span> : '—'}
          </div>
        </div>
        {streak !== undefined ? (
          // серия — зелёным, как медали «недели подряд» в наградах
          <div className="hc-metric green" aria-label={streak ? `Серия: ${pluralRu(streak, 'неделя', 'недели', 'недель')} подряд` : 'Серия: пока нет'}>
            <div className="hc-metric-label" aria-hidden>Серия</div>
            <div className="hc-metric-value" aria-hidden>
              <span className="hc-metric-icon"><Icon name="flame" size={17} strokeWidth={2.3} /></span>
              {/* «нед.» мелко и в строку с числом: на 390 px «3 нед.» переносилось */}
              {streak ? <span style={{ whiteSpace: 'nowrap' }}><CountUpText value={streak} /><small style={{ fontSize: 'max(11px, 0.5em)', marginLeft: 3 }}>нед.</small></span> : '—'}
            </div>
          </div>
        ) : (
          <div className="hc-metric green">
            <div className="hc-metric-label">Готовность</div>
            <div className="hc-metric-value">
              <span className="hc-metric-icon" aria-hidden><Icon name="bars" size={17} strokeWidth={2.3} /></span>
              {recovery != null ? <span><CountUpText value={recovery} />%</span> : '—'}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
