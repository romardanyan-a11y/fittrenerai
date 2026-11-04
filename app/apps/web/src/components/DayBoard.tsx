import { useLayoutEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { Momentum } from '@fit/domain';
import { api } from '../api/index.js';
import { storageGet, storageSet } from '../lib/storage.js';
import { prefersReducedMotion } from '../lib/motion.js';
import { haptics } from '../platform/telegram.js';
import { Icon, type IconName } from './Icon.js';
import { Card, LoadError, Sheet, Skeleton } from './ui.js';
import { WeekStrip } from './AirHome.js';
import { WaterCard } from './WaterCard.js';
import { LoadedBar } from './LoadedBar.js';
import { Odometer } from './Odometer.js';

/**
 * Главная клиента как сводка дня (облик «Монохром», владелец 02.11.2026, референс — Onlyfits):
 * вкладки «Вчера · Сегодня · Завтра», белая карточка тренировки с неделей, питание шкалой.
 * Свои блоки можно спрятать и поменять местами — «Настроить главный экран».
 */

export type DayOffset = -1 | 0 | 1;

/** Дата в поясе телефона: `yyyy-mm-dd`, со сдвигом в днях от сегодня. */
export function dayKey(offset: number): string {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function DayTabs({ value, onChange }: { value: DayOffset; onChange: (v: DayOffset) => void }) {
  const tabs: Array<[DayOffset, string]> = [[-1, 'Вчера'], [0, 'Сегодня'], [1, 'Завтра']];
  const root = useRef<HTMLDivElement>(null);
  const line = useRef<HTMLElement>(null);
  const shown = useRef(value);
  // сменили день: черта на бегу чуть растягивается, новый день въезжает со стороны перехода
  useLayoutEffect(() => {
    const was = shown.current;
    shown.current = value;
    if (was === value || prefersReducedMotion()) return;
    const dir = value > was ? 1 : -1;
    try {
      line.current?.animate(
        [{ transform: 'scaleX(1)' }, { transform: 'scaleX(1.22)', offset: 0.4 }, { transform: 'scaleX(1)' }],
        { duration: 380, easing: 'ease-out' },
      );
      for (const el of Array.from(root.current?.parentElement?.children ?? [])) {
        if (el === root.current || !(el as HTMLElement).offsetParent) continue;
        el.animate(
          [{ transform: `translateX(${dir * 14}px)`, opacity: 0 }, { transform: 'none', opacity: 1 }],
          { duration: 280, easing: 'cubic-bezier(.2, .8, .2, 1)' },
        );
      }
    } catch { /* нет анимаций — день просто сменится */ }
  }, [value]);
  return (
    <div ref={root} className="day-tabs" role="tablist" aria-label="День">
      {tabs.map(([v, label]) => (
        <button
          key={v}
          type="button"
          role="tab"
          aria-selected={value === v}
          className={value === v ? 'day-tab on' : 'day-tab'}
          onClick={() => { if (value !== v) { haptics.selection(); onChange(v); } }}
        >
          {label}
        </button>
      ))}
      <span className="day-tabs-line" aria-hidden style={{ transform: `translateX(${(value + 1) * 100}%)` }}><i ref={line} /></span>
    </div>
  );
}

type Action = { label: string; onClick: () => void; icon?: IconName; ghost?: boolean };

/** Тренировка дня: что, с чего начать, неделя кружками и одна кнопка тушью. Касание мимо кнопок — тренировка целиком. */
export function GymCard({ tag, title, sub, action, secondary, corner, onOpen, openLabel, ariaLabel, week, onWeek, barKg, days, pending }: {
  tag: string;
  title: string;
  sub?: string | null;
  action?: Action;
  secondary?: Action;
  corner?: { label: string; onClick: () => void; warn?: boolean };
  onOpen?: () => void;
  openLabel?: string;
  ariaLabel: string;
  week?: Momentum | null;
  onWeek?: () => void;
  /** вес первой штанги дня — заряженный гриф на карточке */
  barKg?: number | null;
  /** тренировки недели буквами: выбрать нужную прямо здесь, без шторок (владелец 03.11.2026) */
  days?: Array<{ key: string; label: string; aria: string; done: boolean; selected: boolean; optional: boolean; onClick: () => void }>;
  /** гриф ещё неизвестен: на месте грифа и кнопки — заглушки той же высоты, кнопку показываем уже на своём месте */
  pending?: boolean;
}) {
  return (
    <section className="gym-card" aria-label={ariaLabel} onClick={onOpen} data-clip-ok>
      {onOpen && (
        <button type="button" className="row-open" aria-label={openLabel ?? 'Посмотреть тренировку целиком'} onClick={(e) => { e.stopPropagation(); onOpen(); }} />
      )}
      <div className="gym-card-tag">
        <span>{tag}</span>
        {corner && (
          <button type="button" className={corner.warn ? 'gym-card-corner warn' : 'gym-card-corner'} onClick={(e) => { e.stopPropagation(); corner.onClick(); }}>
            {corner.label}
          </button>
        )}
      </div>
      <h2 className="gym-card-title">{title}</h2>
      {sub && <div className="gym-card-sub">{sub}</div>}
      {days && days.length > 1 && (
        <div className="gym-days" role="group" aria-label="Какую тренировку сделать">
          {days.map((d) => (
            <button
              key={d.key}
              type="button"
              aria-label={d.aria}
              aria-pressed={d.selected}
              className={['gym-day', d.done ? 'done' : '', d.selected ? 'on' : '', d.optional ? 'opt' : ''].filter(Boolean).join(' ')}
              onClick={(e) => { e.stopPropagation(); d.onClick(); }}
            >
              {d.done && !d.selected ? <Icon name="check" size={17} strokeWidth={2.6} /> : d.label}
            </button>
          ))}
        </div>
      )}
      {pending && (
        <div aria-hidden>
          {/* пропорции грифа — viewBox 240 × 60 в LoadedBar */}
          <div className="loaded-bar"><Skeleton radius={12} style={{ height: 'auto', aspectRatio: '4 / 1' }} /></div>
          <Skeleton height={50} radius={999} style={{ marginTop: 12 }} />
        </div>
      )}
      {!pending && barKg ? <LoadedBar weightKg={barKg} /> : null}
      {week && <WeekStrip m={week} onOpen={onWeek} />}
      {action && !pending && (
        <button type="button" className={action.ghost ? 'gym-btn quiet' : 'gym-btn'} onClick={(e) => { e.stopPropagation(); action.onClick(); }}>
          {action.icon && <Icon name={action.icon} size={17} strokeWidth={2.4} />}
          {action.label}
        </button>
      )}
      {secondary && (
        <button type="button" className="gym-btn quiet" onClick={(e) => { e.stopPropagation(); secondary.onClick(); }}>
          {secondary.icon && <Icon name={secondary.icon} size={16} strokeWidth={2.4} />}
          {secondary.label}
        </button>
      )}
    </section>
  );
}

const MEALS = [
  { key: 'breakfast', label: 'Завтрак' },
  { key: 'lunch', label: 'Обед' },
  { key: 'dinner', label: 'Ужин' },
  { key: 'snack', label: 'Перекус' },
] as const;

const ARC = Math.PI * 44;
const n0 = (v: number) => Math.round(v).toLocaleString('ru-RU');

/**
 * Питание за день: сколько калорий осталось шкалой, белки-жиры-углеводы полосками, четыре приёма.
 * Сегодня — «осталось» и плюс у приёма; вчера — «съедено»; завтра — норма.
 */
export function NutritionBoard({ clientId, offset, onOpen, onLog }: { clientId: string; offset: DayOffset; onOpen: () => void; onLog: () => void }) {
  const date = offset === 0 ? undefined : dayKey(offset);
  const { data: day, isError, error, refetch } = useQuery({ queryKey: ['nutrition', clientId, date ?? 'today'], queryFn: () => api.getNutrition(clientId, date) });
  // не загрузилось — говорим об этом: под заголовком «Питание» иначе оставалась пустота
  if (!day && isError) return <Card style={{ padding: '12px 14px' }}><LoadError compact error={error} what="питание" onRetry={() => void refetch()} /></Card>;
  if (!day) return null;
  const left = Math.round(day.targetKcal - day.consumedKcal);
  const over = day.targetKcal > 0 && left < 0;
  const frac = day.targetKcal > 0 ? Math.min(1, day.consumedKcal / day.targetKcal) : 0;
  const big = offset < 0 || !day.targetKcal ? day.consumedKcal : offset > 0 ? day.targetKcal : Math.abs(left);
  const caption = offset < 0 || !day.targetKcal ? 'ккал съедено' : offset > 0 ? 'ккал на день' : over ? 'ккал сверх нормы' : 'ккал осталось';
  const macros = [
    { label: 'Белки', v: day.protein },
    { label: 'Жиры', v: day.fat },
    { label: 'Углеводы', v: day.carbs },
  ];
  return (
    <div>
      <div className="nb-top">
        <button type="button" className="nb-gauge" onClick={onOpen} aria-label={`Питание: ${n0(big)} ${caption}`}>
          <svg viewBox="0 0 104 58" aria-hidden>
            <path d="M 8 52 A 44 44 0 0 1 96 52" className="nb-gauge-track" />
            {frac > 0 && <path d="M 8 52 A 44 44 0 0 1 96 52" className={over ? 'nb-gauge-arc over' : 'nb-gauge-arc'} strokeDasharray={`${Math.max(0.02, frac) * ARC} ${ARC}`} />}
          </svg>
          <span className="nb-gauge-num"><Odometer value={n0(big)} decorative /></span>
          <span className="nb-gauge-sub">{caption}</span>
        </button>
        <button type="button" className="nb-macros" onClick={onOpen} aria-label="Белки, жиры и углеводы — открыть питание">
          {macros.map((m) => (
            <span key={m.label}>
              <span className="nb-macro-head">{m.label}<b>{n0(m.v.current)}/{n0(m.v.target)} г</b></span>
              <span className="nb-macro-bar"><i style={{ width: `${m.v.target ? Math.min(100, (m.v.current / m.v.target) * 100) : 0}%` }} /></span>
            </span>
          ))}
        </button>
      </div>
      <div className="nb-meals">
        {MEALS.map((m) => {
          const kcal = day.meals.filter((x) => x.meal === m.key).reduce((n, x) => n + x.kcal, 0);
          return (
            <button key={m.key} type="button" className="nb-meal" onClick={offset === 0 ? onLog : onOpen} aria-label={`${m.label}: ${n0(kcal)} ккал${offset === 0 ? ' — записать еду' : ''}`}>
              <span className="nb-meal-name">{m.label}</span>
              <b>{n0(kcal)}</b>
              {offset === 0 && <span className="nb-meal-plus" aria-hidden><Icon name="plus" size={12} strokeWidth={2.6} /></span>}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** Вода — стаканами прямо на главной: отмечают чаще, чем открывают «Питание». */
export function WaterBlock({ clientId }: { clientId: string }) {
  const { data: day } = useQuery({ queryKey: ['nutrition', clientId, 'today'], queryFn: () => api.getNutrition(clientId) });
  if (!day?.water) return null;
  return <WaterCard clientId={clientId} glasses={day.water.glasses} goal={day.water.goal} editable />;
}

/* ------------------------------ настройка главной ------------------------------ */

export type HomeBlock = 'gym' | 'nutrition' | 'water' | 'weight' | 'habits';
const BLOCK_NAMES: Record<HomeBlock, string> = { gym: 'Тренировка', nutrition: 'Питание', water: 'Вода', weight: 'Вес', habits: 'Добавки и режим' };
const DEFAULT_ORDER: HomeBlock[] = ['gym', 'nutrition', 'water', 'weight', 'habits'];
const KEY = 'fit.home.blocks';

type Layout = { order: HomeBlock[]; off: HomeBlock[] };

function readLayout(): Layout {
  try {
    const raw = JSON.parse(storageGet(KEY) ?? 'null') as Partial<Layout> | null;
    const order = (raw?.order ?? []).filter((b) => DEFAULT_ORDER.includes(b));
    return { order: [...order, ...DEFAULT_ORDER.filter((b) => !order.includes(b))], off: (raw?.off ?? []).filter((b) => DEFAULT_ORDER.includes(b)) };
  } catch {
    return { order: DEFAULT_ORDER, off: [] };
  }
}

/** Какие блоки показывать на главной и в каком порядке — запоминается на устройстве. */
export function useHomeLayout() {
  const [layout, setLayoutState] = useState<Layout>(readLayout);
  const setLayout = (l: Layout) => { setLayoutState(l); storageSet(KEY, JSON.stringify(l)); };
  return { layout, setLayout };
}

export function HomeEditSheet({ open, onClose, layout, onChange }: { open: boolean; onClose: () => void; layout: Layout; onChange: (l: Layout) => void }) {
  const move = (i: number, dir: -1 | 1) => {
    const order = [...layout.order];
    const [b] = order.splice(i, 1);
    order.splice(i + dir, 0, b!);
    haptics.selection();
    onChange({ ...layout, order });
  };
  const toggle = (b: HomeBlock) => {
    haptics.selection();
    onChange({ ...layout, off: layout.off.includes(b) ? layout.off.filter((x) => x !== b) : [...layout.off, b] });
  };
  return (
    <Sheet local open={open} onClose={onClose} title="Настроить главный экран">
      {layout.order.map((b, i) => {
        const off = layout.off.includes(b);
        return (
          <div key={b} className={off ? 'home-edit-row off' : 'home-edit-row'}>
            <span>{BLOCK_NAMES[b]}</span>
            <button type="button" disabled={i === 0} onClick={() => move(i, -1)} aria-label={`${BLOCK_NAMES[b]} выше`}>
              <Icon name="chevron" size={18} style={{ transform: 'rotate(-90deg)' }} />
            </button>
            <button type="button" disabled={i === layout.order.length - 1} onClick={() => move(i, 1)} aria-label={`${BLOCK_NAMES[b]} ниже`}>
              <Icon name="chevron" size={18} style={{ transform: 'rotate(90deg)' }} />
            </button>
            <button type="button" aria-pressed={!off} onClick={() => toggle(b)} aria-label={`${BLOCK_NAMES[b]}: ${off ? 'показать' : 'спрятать'}`}>
              <Icon name={off ? 'plus' : 'check'} size={18} strokeWidth={2.4} />
            </button>
          </div>
        );
      })}
    </Sheet>
  );
}
