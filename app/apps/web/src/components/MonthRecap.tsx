import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { MonthRecap } from '@fit/domain';
import { pluralRu, tonnageComparison } from '@fit/domain';
import { APP_NAME } from '@fit/shared';
import { storageGet, storageSet } from '../lib/storage.js';
import { shareToTelegram, haptics } from '../platform/telegram.js';
import { CountUp } from './ui.js';
import { Icon } from './Icon.js';
import { useBotUsername } from './BotMoveCard.js';
import heroPlatesPng from '../../assets/plates/hero-plates.png';
import heroPlatesWebp from '../../assets/plates/hero-plates.webp';

const GEN = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
const NOM = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь', 'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь'];
const PREP = ['январе', 'феврале', 'марте', 'апреле', 'мае', 'июне', 'июле', 'августе', 'сентябре', 'октябре', 'ноябре', 'декабре'];

const fmt = (n: number) => String(n).replace('.', ',');
/** Слово к числу без самого числа: 1 тонна, 2 тонны, 5 тонн. */
const word = (n: number, one: string, few: string, many: string) => pluralRu(n, one, few, many).replace(/^\S+ /, '');

/** «на 2 больше, чем в августе» — меньше пишем спокойно, без красного: не стыдим. */
function deltaText(now: number, before: number, prevMi: number, unit = ''): string | null {
  if (!before) return null;
  const d = Math.round((now - before) * 10) / 10;
  if (d === 0) return `столько же, сколько в ${PREP[prevMi]}`;
  return `на ${fmt(Math.abs(d))}${unit} ${d > 0 ? 'больше' : 'меньше'}, чем в ${PREP[prevMi]}`;
}

/**
 * «Итоги сентября» — в первые 7 дней месяца (как месячный отчёт Hevy). На главной и в
 * «Наградах» — цветная карточка-приглашение; касание открывает сторис на весь экран:
 * тренировки (красный), тонны (жёлтый — рекорды), что выросло (зелёный — сделано),
 * «поделиться». Крестик убирает до следующего месяца.
 */
export function MonthRecapCard({ clientId, recap, style }: { clientId: string; recap: MonthRecap; style?: React.CSSProperties }) {
  const key = `fit.monthRecap.${clientId}.${recap.month}`;
  const [hidden, setHidden] = useState(() => storageGet(key) === '1');
  const [open, setOpen] = useState(false);
  if (hidden) return null;
  const mi = Number(recap.month.slice(5, 7)) - 1;
  return (
    <>
      <div className="mr-card" style={style}>
        {/* блины за правым краем — намеренно, как на карточке дня */}
        <button type="button" className="mr-card-open" data-clip-ok onClick={() => { haptics.impact('light'); setOpen(true); }} aria-label={`Итоги ${GEN[mi]}: смотреть`}>
          <span className="mr-card-kicker">Месяц позади</span>
          <span className="mr-card-title">Итоги {GEN[mi]}</span>
          <span className="mr-card-meta">
            {pluralRu(recap.workouts, 'тренировка', 'тренировки', 'тренировок')}
            {recap.gains.length ? ` · ${pluralRu(recap.gains.length, 'упражнение выросло', 'упражнения выросли', 'упражнений выросло')}` : ''}
          </span>
          <span className="mr-card-cta">Смотреть <Icon name="chevron" size={16} strokeWidth={2.6} /></span>
          <picture aria-hidden="true">
            <source srcSet={heroPlatesWebp} type="image/webp" />
            <img className="mr-card-plates" src={heroPlatesPng} alt="" draggable={false} />
          </picture>
        </button>
        <button type="button" className="mr-card-close" onClick={() => { storageSet(key, '1'); setHidden(true); }} aria-label="Скрыть итоги месяца">
          <Icon name="close" size={14} strokeWidth={2.4} />
        </button>
      </div>
      {open && createPortal(<MonthStory recap={recap} onClose={() => setOpen(false)} />, document.body)}
    </>
  );
}

const SLIDE_MS = 5200;

/** Сторис итогов месяца: полосы сверху, касание справа — дальше, слева — назад. */
export function MonthStory({ recap, onClose }: { recap: MonthRecap; onClose: () => void }) {
  const bot = useBotUsername();
  const mi = Number(recap.month.slice(5, 7)) - 1;
  const prevMi = (mi + 11) % 12;
  const tons = Math.round(recap.tonnageKg / 100) / 10;
  const prevTons = Math.round(recap.prevTonnageKg / 100) / 10;
  const fun = tonnageComparison(recap.tonnageKg);
  type Slide = { tone: 'red' | 'yellow' | 'green' | 'ink'; key: string };
  const slides: Slide[] = [
    { tone: 'red', key: 'workouts' },
    ...(tons > 0 ? [{ tone: 'yellow' as const, key: 'tons' }] : []),
    ...(recap.gains.length ? [{ tone: 'green' as const, key: 'gains' }] : []),
    { tone: 'ink', key: 'share' },
  ];
  const [i, setI] = useState(0);
  const [paused, setPaused] = useState(false);
  const last = i === slides.length - 1;
  const reduced = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

  const go = useCallback((dir: 1 | -1) => {
    haptics.selection();
    setI((x) => {
      const n = x + dir;
      if (n >= slides.length) { onClose(); return x; }
      return Math.max(0, n);
    });
  }, [slides.length, onClose]);

  // сам листается, пока не держат палец; на последнем — стоит
  const timer = useRef<number | null>(null);
  useEffect(() => {
    if (paused || last || reduced) return;
    timer.current = window.setTimeout(() => setI((x) => Math.min(slides.length - 1, x + 1)), SLIDE_MS);
    return () => { if (timer.current) window.clearTimeout(timer.current); };
  }, [i, paused, last, reduced, slides.length]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'ArrowRight') go(1);
      if (e.key === 'ArrowLeft') go(-1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [go, onClose]);

  function share() {
    haptics.selection();
    const lines = [
      `Мои итоги ${GEN[mi]} в ${APP_NAME}:`,
      `🏋️ ${pluralRu(recap.workouts, 'тренировка', 'тренировки', 'тренировок')}`,
      tons > 0 ? `⚖️ ${fmt(tons)} т поднято` : '',
      ...recap.gains.map((g) => `📈 ${g.name}: +${fmt(g.gainKg)} кг к максимуму`),
    ].filter(Boolean);
    shareToTelegram(`https://t.me/${bot}`, lines.join('\n'));
  }

  const s = slides[i]!;
  const workoutsDelta = deltaText(recap.workouts, recap.prevWorkouts, prevMi);
  const tonsDelta = deltaText(tons, prevTons, prevMi, ' т');
  return (
    <div className={`mr-story ${s.tone}`} role="dialog" aria-modal="true" aria-label={`Итоги ${GEN[mi]}`}>
      <div className="mr-bars" aria-hidden>
        {slides.map((x, k) => (
          <span key={x.key}><i className={k < i ? 'full' : k === i ? (paused || last || reduced ? 'full' : 'run') : ''} style={k === i && !paused && !last && !reduced ? { animationDuration: `${SLIDE_MS}ms` } : undefined} /></span>
        ))}
      </div>
      <button type="button" className="mr-x" onClick={onClose} aria-label="Закрыть итоги">
        <Icon name="close" size={20} strokeWidth={2.4} />
      </button>

      {/* касание слева — назад, справа — дальше; удержание — пауза */}
      <div
        className="mr-tap"
        onPointerDown={() => setPaused(true)}
        onPointerUp={(e) => {
          setPaused(false);
          const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
          if (!last) go(e.clientX - r.left < r.width * 0.3 ? -1 : 1);
          else if (e.clientX - r.left < r.width * 0.3) go(-1);
        }}
        onPointerLeave={() => setPaused(false)}
      />

      <div key={s.key} className="mr-slide">
        {s.key === 'workouts' && (
          <>
            <span className="mr-kicker">Итоги {GEN[mi]}</span>
            <b className="mr-big"><CountUp value={recap.workouts} /></b>
            <span className="mr-word">{word(recap.workouts, 'тренировка', 'тренировки', 'тренировок')}</span>
            {workoutsDelta && <span className="mr-chip">{workoutsDelta}</span>}
            <picture aria-hidden="true">
              <source srcSet={heroPlatesWebp} type="image/webp" />
              <img className="mr-plates" src={heroPlatesPng} alt="" draggable={false} />
            </picture>
          </>
        )}
        {s.key === 'tons' && (
          <>
            <span className="mr-kicker">Поднято за месяц</span>
            <b className="mr-big">{fmt(tons)}</b>
            <span className="mr-word">{Number.isInteger(tons) ? word(tons, 'тонна', 'тонны', 'тонн') : 'тонны'}</span>
            {fun && <span className="mr-line">Это как {fun.text}</span>}
            {tonsDelta && <span className="mr-chip">{tonsDelta}</span>}
          </>
        )}
        {s.key === 'gains' && (
          <>
            <span className="mr-kicker">Сильнее, чем месяц назад</span>
            <span className="mr-title">{pluralRu(recap.gains.length, 'упражнение выросло', 'упражнения выросли', 'упражнений выросло')}</span>
            <ol className="mr-gains">
              {recap.gains.slice(0, 4).map((g) => (
                <li key={g.exerciseId}>
                  <span>{g.name}</span>
                  <b>+{fmt(g.gainKg)}<small> кг</small></b>
                </li>
              ))}
            </ol>
            <span className="mr-line small">к максимуму на раз — сильнее, чем в {PREP[prevMi]}</span>
          </>
        )}
        {s.key === 'share' && (
          <>
            <span className="mr-kicker">{NOM[mi]} закрыт</span>
            <span className="mr-title">{NOM[(mi + 1) % 12]} начинается с тебя</span>
            <div className="mr-actions">
              <button type="button" className="mr-share" onClick={share}>
                <Icon name="send" size={18} />
                Поделиться итогами
              </button>
              <button type="button" className="mr-done" onClick={onClose}>Готово</button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
