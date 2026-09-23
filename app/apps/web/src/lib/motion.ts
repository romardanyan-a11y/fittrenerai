import { useEffect, useRef, useState } from 'react';

/**
 * Общие кирпичики анимаций. Без библиотек (принцип проекта — ноль зависимостей
 * ради анимаций): CSS делает движение, здесь — только когда его запускать.
 */

/**
 * Идёт ли сейчас переход между экранами (lib/transitions.ts). Пока он идёт,
 * кольца и полосы на новом экране не заливаются с нуля: общий элемент (кольцо
 * готовности из списка) прилетает уже заполненным, и «0 → 73» поверх перелёта
 * выглядело бы как сбой.
 */
export const motionState = { viewTransition: false };

/** Системная настройка «уменьшить движение». Бросать тут нечему, но webview бывают странные. */
export function prefersReducedMotion(): boolean {
  try {
    return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
  } catch {
    return false;
  }
}

/**
 * Число «накручивается» от 0 до цели за durationMs (ease-out). При смене цели
 * докручивается от текущего значения, а не с нуля — иначе обновление данных
 * выглядело бы как повторный запуск анимации.
 */
export function useCountUp(target: number, durationMs = 700): number {
  // во время перехода экрана число уже «долетело» вместе с кольцом — не крутим с нуля
  const [value, setValue] = useState(() => (prefersReducedMotion() || motionState.viewTransition ? target : 0));
  const fromRef = useRef(value);
  useEffect(() => {
    if (prefersReducedMotion()) { setValue(target); fromRef.current = target; return; }
    let raf = 0;
    const from = fromRef.current;
    const start = performance.now();
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / durationMs);
      const eased = 1 - Math.pow(1 - t, 3);
      const v = from + (target - from) * eased;
      fromRef.current = v;
      setValue(Number.isInteger(target) ? Math.round(v) : Math.round(v * 10) / 10);
      if (t < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, durationMs]);
  return value;
}

/**
 * Счётчик срабатываний «было false — стало true». Нужен, чтобы праздновать
 * именно момент (отметил подход), а не состояние: иначе при каждом открытии
 * экрана все уже сделанные подходы разом «взрывались» бы заново.
 * Возвращает 0, пока переход ни разу не случился, — удобно как key анимации.
 */
export function useRisingEdge(flag: boolean): number {
  const prev = useRef(flag);
  const [count, setCount] = useState(0);
  useEffect(() => {
    if (flag && !prev.current) setCount((c) => c + 1);
    prev.current = flag;
  }, [flag]);
  return count;
}

/**
 * true со второго кадра после монтирования. Для «заливки при появлении»: сначала
 * рисуем пустое кольцо/полосу, потом ставим настоящее значение — и срабатывает
 * CSS-transition. Если кадр не наступит (webview подморозил), значение всё равно
 * выставится таймером: пустое кольцо навсегда хуже, чем кольцо без анимации.
 */
export function useMountedFlag(): boolean {
  const [mounted, setMounted] = useState(() => prefersReducedMotion() || motionState.viewTransition);
  useEffect(() => {
    if (mounted) return;
    let raf2 = 0;
    const raf1 = requestAnimationFrame(() => { raf2 = requestAnimationFrame(() => setMounted(true)); });
    const fallback = setTimeout(() => setMounted(true), 120);
    return () => { cancelAnimationFrame(raf1); cancelAnimationFrame(raf2); clearTimeout(fallback); };
  }, [mounted]);
  return mounted;
}
