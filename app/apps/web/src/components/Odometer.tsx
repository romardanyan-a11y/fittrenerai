import { memo, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { prefersReducedMotion } from '../lib/motion.js';

/**
 * Механические цифры (разбор облика 03.11.2026, приём 3): разряды крутятся, как на табло в зале,
 * и каждый сам по себе — меняется только та цифра, что изменилась.
 *
 * Как устроено, и почему так:
 * — настоящий текст лежит в разметке прозрачным: он задаёт ширину и базовую линию и его читает
 *   диктор; столбики сверху — только картинка (aria-hidden), поэтому текст для диктора один;
 * — цифры столбика и знаки рисуют псевдоэлементы (motion.css), а не десять узлов: в разметке
 *   и в textContent остаётся только само число;
 * — разряд считается от запятой (нет запятой — от конца): «42,5» → «45» крутит только 2 → 5,
 *   а «,5» уходит, и кругом число не перебирается;
 * — столбик крутится коротким путём: 9 → 0 идёт вперёд на один шаг, а не назад через все цифры.
 *
 * Анимируется только transform и opacity. При «меньше движения» — обычный текст.
 */

const CYCLES_LINE_PCT = 5; // столбик из 20 строк (два круга 0–9): одна строка — 5 % его высоты

type Cell = { key: string; ch: string; digit: boolean; order: number };

function cellsOf(s: string): Cell[] {
  const chars = [...s];
  const comma = chars.indexOf(',');
  const anchor = comma >= 0 ? comma : chars.length;
  return chars.map((ch, i) => {
    const digit = ch >= '0' && ch <= '9';
    return { key: `${i - anchor}${digit ? 'd' : ch}`, ch, digit, order: chars.length - 1 - i };
  });
}

/** Сдвиг строки: столбик держится посередине двух кругов, чтобы коротким путём было куда ехать. */
function transformAt(pos: number): string {
  return `translateY(${-pos * CYCLES_LINE_PCT}%)`;
}

function translateYPx(el: HTMLElement): number {
  try {
    const m = new DOMMatrixReadOnly(getComputedStyle(el).transform);
    return m.m42;
  } catch {
    return 0;
  }
}

function Digit({ d, order, enter }: { d: number; order: number; enter: boolean }) {
  const strip = useRef<HTMLElement>(null);
  const pos = useRef(10 + d);
  // начальное положение — один раз: дальше столбиком правит только эффект, React его не трогает
  const [first] = useState<CSSProperties>(() => ({ transform: transformAt(10 + d) }));
  const [entering] = useState(enter);
  useLayoutEffect(() => {
    const el = strip.current;
    if (!el || pos.current % 10 === d) return;
    let from = pos.current;
    // подошли к краю столбика — незаметно переставляем на круг назад: цифры те же, положение то же
    if (from < 5 || from > 14) {
      const shift = from < 5 ? 10 : -10;
      const line = el.offsetHeight / 20;
      const y = translateYPx(el) - shift * line;
      el.style.transition = 'none';
      el.style.transform = `translateY(${y}px)`;
      void el.offsetHeight;
      from += shift;
    }
    const delta = ((d - (from % 10) + 15) % 10) - 5;
    pos.current = from + delta;
    el.style.transition = `transform .42s cubic-bezier(.2, 1.18, .4, 1) ${order * 30}ms`;
    el.style.transform = transformAt(pos.current);
  }, [d, order]);
  return (
    <span className={entering ? 'odo-d odo-in' : 'odo-d'} data-clip-ok>
      <i ref={strip} style={first} />
    </span>
  );
}

function Text({ value }: { value: string }) {
  const comma = value.indexOf(',');
  if (comma < 0) return <>{value}</>;
  return <>{value.slice(0, comma)}<span className="odo-sep">,</span>{value.slice(comma + 1)}</>;
}

export const Odometer = memo(function Odometer({ value, decorative, className }: {
  value: string | number;
  /** только картинка: рядом есть поле или кнопка с подписью — диктор не должен читать число дважды */
  decorative?: boolean;
  className?: string;
}) {
  const str = typeof value === 'number' ? String(value).replace('.', ',') : value;
  const root = useRef<HTMLSpanElement>(null);
  const lastStr = useRef(str);
  const shownOnce = useRef(false);
  const leftBefore = useRef<number | null>(null);
  // стало больше или меньше знаков — число по центру съехало бы рывком; запоминаем, где оно стояло
  if (root.current && lastStr.current !== str && lastStr.current.length !== str.length) {
    leftBefore.current = root.current.getBoundingClientRect().left;
  }
  lastStr.current = str;
  useLayoutEffect(() => {
    shownOnce.current = true;
    const was = leftBefore.current;
    leftBefore.current = null;
    // при «меньше движения» число сразу на месте: ни сдвига, ни анимации
    if (was == null || !root.current || prefersReducedMotion()) return;
    const dx = was - root.current.getBoundingClientRect().left;
    if (Math.abs(dx) < 0.5) return;
    try {
      root.current.animate(
        [{ transform: `translateX(${dx}px)` }, { transform: 'none' }],
        { duration: 260, easing: 'cubic-bezier(.2, .8, .2, 1)' },
      );
    } catch { /* нет анимаций — число просто встанет на место */ }
  }, [str]);

  const cls = ['odo', className].filter(Boolean).join(' ');
  if (prefersReducedMotion()) {
    return <span ref={root} className={cls} aria-hidden={decorative || undefined}><span className="odo-plain"><Text value={str} /></span></span>;
  }
  return (
    <span ref={root} className={cls} aria-hidden={decorative || undefined}>
      <span className="odo-text"><Text value={str} /></span>
      <span className="odo-roll" aria-hidden>
        {cellsOf(str).map((c) => (c.digit
          ? <Digit key={c.key} d={Number(c.ch)} order={c.order} enter={shownOnce.current} />
          : <span key={c.key} className={c.ch === ',' ? 'odo-c odo-sep' : 'odo-c'} data-ch={c.ch} />))}
      </span>
    </span>
  );
});
