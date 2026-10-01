import { useEffect, type RefObject } from 'react';

/**
 * «Нижняя стопка» экрана тренировки: сколько места снизу заняли прибитые к низу кнопки
 * и отдых — в CSS-переменной --bottom-stack (px от нижнего края окна).
 *
 * Зачем (разбор Impeccable, 01.10.2026): подсказка после подхода с вопросом «Сколько ещё
 * мог бы?» висела сверху — пальцем не дотянуться, и закрывала упражнения. Теперь она
 * встаёт над нижними кнопками того вида, что открыт (лист, режим зала, по одному
 * упражнению), а содержимое этих видов отступает снизу на ту же высоту и не прячется
 * под панелью отдыха.
 *
 * Каждый вид регистрирует свои нижние элементы; берётся самый высокий — подсказка не
 * ляжет ни на один из них. Вид закрылся — его элементы ушли из стопки.
 */
const entries = new Map<number, number>();
let seq = 0;

function apply() {
  const root = document.documentElement;
  if (!entries.size) {
    root.style.removeProperty('--bottom-stack');
    return;
  }
  root.style.setProperty('--bottom-stack', `${Math.round(Math.max(...entries.values()))}px`);
}

export function useBottomStack(ref: RefObject<HTMLElement | null>, active = true) {
  useEffect(() => {
    if (!active) return;
    const el = ref.current;
    if (!el) return;
    const id = ++seq;
    const measure = () => {
      const top = el.getBoundingClientRect().top;
      entries.set(id, Math.max(0, window.innerHeight - top));
      apply();
    };
    measure();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    ro?.observe(el);
    window.addEventListener('resize', measure);
    // появление с анимацией (выезд снизу) меняет положение без смены размера — перемерить после неё
    const late = window.setTimeout(measure, 450);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', measure);
      window.clearTimeout(late);
      entries.delete(id);
      apply();
    };
  }, [ref, active]);
}
