import { useId, type KeyboardEvent, type ReactNode } from 'react';
import type { ProgramDay } from '@fit/shared';
import { isTimedExercise } from '@fit/shared';
import type { Momentum } from '@fit/domain';
import { pluralRu } from '@fit/domain';
import { Icon } from './Icon.js';
import photoLegs from '../assets/covers/training.webp';
import photoBack from '../assets/covers/motivation.webp';
import photoRest from '../assets/covers/recovery.webp';
import photoUpper from '../assets/hero/coach-client.webp';
import photoDone from '../assets/hero/after-workout.webp';

/**
 * Главная в облике «Воздух» (владелец 19.10.2026 выбрал вариант Б: основа — Bevel, тренировка
 * дня — фотокарточкой, как у Future и Ladder, неделя — кружками, как у Ladder). Макет:
 * https://claude.ai/artifact/7YqXa9XpD67A4zyGcA1ZbD.
 */

/** Фото «Живого зала» под тренировку: ноги — присед, спина — подтягивания, остальное — жим. */
export const PHOTOS = {
  legs: { src: photoLegs, pos: '50% 38%' },
  back: { src: photoBack, pos: '50% 30%' },
  upper: { src: photoUpper, pos: '50% 42%' },
  rest: { src: photoRest, pos: '50% 45%' },
  done: { src: photoDone, pos: '50% 22%' },
} as const;
export type PhotoKey = keyof typeof PHOTOS;

export function dayPhoto(day: ProgramDay | null | undefined): PhotoKey {
  if (!day) return 'legs';
  // сначала название дня, потом первое упражнение: «Верх тела» с тягой вторым — всё равно жим
  for (const text of [day.title, day.exercises[0]?.name ?? '']) {
    const t = text.toLowerCase();
    if (/ног|ягод|присед|выпад|бёдр|бедр|низ/.test(t)) return 'legs';
    if (/спин|тяг|подтяг/.test(t)) return 'back';
    if (/верх|груд|жим|плеч|рук|бицепс|трицепс/.test(t)) return 'upper';
  }
  return 'upper';
}

const fmtKg = (n: number) => String(Math.round(n * 10) / 10).replace('.', ',');

/** «6 упражнений · присед 60 кг» — сколько и с чего начинаем. */
export function daySummary(day: ProgramDay): string {
  const first = day.exercises[0];
  const parts = [pluralRu(day.exercises.length, 'упражнение', 'упражнения', 'упражнений')];
  if (first) {
    const timed = isTimedExercise(first.name);
    const what = first.name.split('(')[0]!.trim().toLowerCase();
    if (first.weightKg && !timed) parts.push(`${what} ${fmtKg(first.weightKg)} кг`);
    else if (timed) parts.push(`${what} ${first.reps} с`);
  }
  return parts.join(' · ');
}

const WD = ['пн', 'вт', 'ср', 'чт', 'пт', 'сб', 'вс'];

/**
 * Неделя кружками: сделано — зелёный с галочкой, сегодня — красный с числом.
 * С onOpen — вся полоса ведёт в «План»: кружки выглядят нажимаемыми, и по ним жали
 * мимо (29.10.2026, «Где спотыкаются» — главная, 3 человека, 16 раз).
 */
export function WeekStrip({ m, onOpen }: { m: Momentum; onOpen?: () => void }) {
  const start = new Date(`${m.week.start}T12:00:00`);
  const now = new Date();
  const todayIdx = Math.floor((new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12).getTime() - start.getTime()) / 86_400_000);
  const goal = Math.max(m.week.goal, m.week.done);
  return (
    <section
      className={onOpen ? 'air-week tap' : 'air-week'}
      aria-label={`${goal ? `Неделя: ${m.week.done} из ${goal} тренировок` : 'Неделя'}${onOpen ? ' — открыть план' : ''}`}
      {...(onOpen ? {
        role: 'button', tabIndex: 0, onClick: onOpen,
        onKeyDown: (e: KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpen(); } },
      } : {})}
    >
      {WD.map((d, i) => {
        const done = (m.week.days[i] ?? 0) > 0;
        const today = i === todayIdx;
        return (
          <div key={d} className="air-day" role="img" aria-label={`${d}${done ? ', тренировка сделана' : today ? ', сегодня' : ''}`}>
            <span className={done ? 'air-dot done' : today ? 'air-dot today' : 'air-dot'}>
              {done ? <Icon name="check" size={17} strokeWidth={3} /> : today ? now.getDate() : null}
            </span>
            <span className={today ? 'air-day-label today' : 'air-day-label'}>{d}</span>
          </div>
        );
      })}
    </section>
  );
}

type Action = { label: string; onClick: () => void; icon?: 'play' | 'sparkles' | 'refresh' };

/**
 * Карточка дня — фото во всю ширину, внизу на затемнении название и одна белая кнопка.
 * Сверху слева белая таблетка «что это», справа — необязательная «Другой день».
 * Касание мимо кнопок открывает тренировку целиком.
 */
export function PhotoHero({ photo, tag, title, sub, action, secondary, corner, onOpen, openLabel, ariaLabel }: {
  photo: PhotoKey;
  tag: string;
  title: string;
  sub?: string | null;
  action?: Action & { ghost?: boolean };
  secondary?: Action;
  corner?: { label: string; onClick: () => void; warn?: boolean };
  onOpen?: () => void;
  openLabel?: string;
  ariaLabel: string;
}) {
  const p = PHOTOS[photo];
  return (
    <section className="air-hero" aria-label={ariaLabel} onClick={onOpen} data-clip-ok>
      <img className="air-hero-img" src={p.src} alt="" style={{ objectPosition: p.pos }} draggable={false} />
      {onOpen && (
        <button type="button" className="row-open" aria-label={openLabel ?? 'Посмотреть тренировку целиком'} onClick={(e) => { e.stopPropagation(); onOpen(); }} />
      )}
      <div className="air-hero-top">
        <span className="air-tag">{tag}</span>
        {corner && (
          <button type="button" className={corner.warn ? 'air-tag air-corner warn' : 'air-tag air-corner'} onClick={(e) => { e.stopPropagation(); corner.onClick(); }}>
            {corner.label}
          </button>
        )}
      </div>
      <div className="air-hero-body">
        <h2 className="air-hero-title">{title}</h2>
        {sub && <div className="air-hero-sub">{sub}</div>}
        {action && (
          <button type="button" className={action.ghost ? 'air-btn ghost' : 'air-btn'} onClick={(e) => { e.stopPropagation(); action.onClick(); }}>
            {action.icon && <Icon name={action.icon} size={17} strokeWidth={2.4} />}
            {action.label}
          </button>
        )}
        {secondary && (
          <button type="button" className="air-btn ghost" onClick={(e) => { e.stopPropagation(); secondary.onClick(); }}>
            {secondary.icon && <Icon name={secondary.icon} size={16} strokeWidth={2.4} />}
            {secondary.label}
          </button>
        )}
      </div>
    </section>
  );
}

export type Ring = {
  key: string;
  label: string;
  /** число в центре; null — ещё нет данных («—» или знак) */
  value: ReactNode;
  /** заполнение 0…1; null — пустое кольцо */
  frac: number | null;
  tone: 'green' | 'blue' | 'yellow' | 'red';
  onClick?: () => void;
  aria: string;
  tour?: string;
};

const TONES: Record<Ring['tone'], [string, string]> = {
  green: ['#9be15d', '#2e9e5b'],
  blue: ['#7aa7ff', '#7c5cff'],
  yellow: ['#ffd76a', '#e09a00'],
  red: ['#ffb35c', '#d92827'],
};

/** Три тонких кольца с числом — как у Bevel. Касание кольца ведёт туда, где его меняют. */
export function Rings({ items }: { items: Ring[] }) {
  const uid = useId().replace(/:/g, '');
  const C = 2 * Math.PI * 26;
  return (
    <section className="air-card air-rings" aria-label="Сегодня">
      {items.map((r) => {
        const inner = (
          <>
            <span className="air-ring">
              <svg viewBox="0 0 64 64" aria-hidden>
                <defs>
                  <linearGradient id={`${uid}-${r.key}`} x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0" stopColor={TONES[r.tone][0]} />
                    <stop offset="1" stopColor={TONES[r.tone][1]} />
                  </linearGradient>
                </defs>
                <circle cx="32" cy="32" r="26" className="air-ring-track" />
                {r.frac != null && r.frac > 0 && (
                  <circle
                    cx="32" cy="32" r="26"
                    className="air-ring-arc"
                    stroke={`url(#${uid}-${r.key})`}
                    strokeDasharray={`${Math.max(0.04, Math.min(1, r.frac)) * C} ${C}`}
                  />
                )}
              </svg>
              <b className="air-ring-value">{r.value}</b>
            </span>
            <span className="air-ring-label">{r.label}</span>
          </>
        );
        return r.onClick ? (
          <button key={r.key} type="button" className="air-ring-cell" onClick={r.onClick} aria-label={r.aria} data-tour={r.tour}>{inner}</button>
        ) : (
          <div key={r.key} className="air-ring-cell" role="img" aria-label={r.aria} data-tour={r.tour}>{inner}</div>
        );
      })}
    </section>
  );
}
