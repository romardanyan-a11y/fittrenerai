import { useEffect, useRef, useState } from 'react';

/**
 * Эффекты движения по образцу «Ромы» владельца (06.10.2026: «посмотри, как тут всё плавно,
 * переливается, прям по красоте»): волна от пальца на кнопках и карточках, разлёт частиц
 * (зелёный и тушь, у рекорда — жёлтый) и счётчики чисел. Всё гаснет при «меньше
 * движения» в системе.
 */

const reduced = () => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/**
 * Палитра частиц — Монохром (04.11.2026): цвет только по смыслу. Отметка подхода и привычки —
 * зелёный «сделано» и тушь; рекорд — жёлтый и тушь. Тушь — переменной темы: на светлой она тёмная,
 * на графите светлая, и частицы видны в обеих. Сами частицы и пружина — решение владельца 06.10.2026.
 */
export const DONE_COLORS = ['var(--plate-green)', 'var(--text)'];
export const RECORD_COLORS = ['var(--plate-yellow)', 'var(--text)'];

function layer(): HTMLElement {
  let el = document.getElementById('fx-layer');
  if (!el) {
    el = document.createElement('div');
    el.id = 'fx-layer';
    el.setAttribute('aria-hidden', 'true');
    document.body.appendChild(el);
  }
  return el;
}

/** Частицы из точки (x, y): кружки разлетаются, вращаясь, и гаснут (0,65–0,95 с). */
export function burst(x: number, y: number, opts: { colors?: string[]; count?: number; spread?: number } = {}) {
  if (reduced()) return;
  const { colors = DONE_COLORS, count = 16, spread = 70 } = opts;
  const host = layer();
  for (let i = 0; i < count; i++) {
    const p = document.createElement('i');
    p.className = 'fx-pt';
    const a = Math.random() * Math.PI * 2;
    const d = spread * (0.5 + Math.random() * 0.7);
    p.style.left = `${x}px`;
    p.style.top = `${y}px`;
    p.style.background = colors[i % colors.length]!;
    p.style.setProperty('--dx', `${Math.cos(a) * d}px`);
    p.style.setProperty('--dy', `${Math.sin(a) * d - spread * 0.3}px`);
    p.style.setProperty('--r', `${(Math.random() - 0.5) * 540}deg`);
    p.style.animationDuration = `${650 + Math.random() * 300}ms`;
    host.appendChild(p);
    window.setTimeout(() => p.remove(), 1000);
  }
}

/** Частицы из середины элемента (кнопка подхода, пузырёк привычки). */
export function burstFrom(el: Element | null | undefined, opts?: Parameters<typeof burst>[2]) {
  if (!el) return;
  const r = el.getBoundingClientRect();
  burst(r.left + r.width / 2, r.top + r.height / 2, opts);
}

/**
 * Волна от точки касания: круг размером 2,2 стороны растёт и гаснет за 0,6 с. Ставится
 * один раз на документ: у элементов с data-ripple и у главных кнопок и карточек.
 */
const RIPPLE = '[data-ripple], .hc-start, .plan-next-start, .recipe-row, .recipe-cat, .rec-row, .plan-history-row';
/** Где последний раз коснулись экрана — оттуда разлетаются частицы отметки. */
let lastPointer: { x: number; y: number } | null = null;
export function burstAtPointer(opts?: Parameters<typeof burst>[2]) {
  const p = lastPointer ?? { x: window.innerWidth / 2, y: window.innerHeight * 0.6 };
  burst(p.x, p.y, opts);
}
export function installRipple() {
  if (typeof document === 'undefined') return;
  document.addEventListener('pointerdown', (e) => {
    lastPointer = { x: e.clientX, y: e.clientY };
    if (reduced()) return;
    const host = (e.target as Element | null)?.closest?.(RIPPLE) as HTMLElement | null;
    if (!host || (host as HTMLButtonElement).disabled) return;
    const r = host.getBoundingClientRect();
    const size = Math.max(r.width, r.height) * 2.2;
    const s = document.createElement('span');
    s.className = 'fx-ripple';
    s.style.width = s.style.height = `${size}px`;
    s.style.left = `${e.clientX - r.left - size / 2}px`;
    s.style.top = `${e.clientY - r.top - size / 2}px`;
    host.appendChild(s);
    window.setTimeout(() => s.remove(), 650);
  }, { passive: true });
}

/**
 * Число «добегает» до значения за 0,75 с (кривая 1−(1−k)³) — при появлении и при смене.
 * Возвращает текущее значение; дробные — с тем же числом знаков.
 */
export function useCountUp(target: number, ms = 750): number {
  const [v, setV] = useState(reduced() ? target : 0);
  const from = useRef(0);
  useEffect(() => {
    if (reduced()) { setV(target); return; }
    const start = performance.now();
    const a = from.current;
    let raf = 0;
    const tick = (t: number) => {
      const k = Math.min(1, (t - start) / ms);
      const e = 1 - (1 - k) ** 3;
      setV(a + (target - a) * e);
      if (k < 1) raf = requestAnimationFrame(tick);
      else from.current = target;
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, ms]);
  return v;
}

/** Счётчик целым числом: <CountUp value={73} />% */
export function CountUpText({ value, decimals = 0 }: { value: number; decimals?: number }) {
  const v = useCountUp(value);
  return decimals ? v.toFixed(decimals).replace('.', ',') : String(Math.round(v));
}
