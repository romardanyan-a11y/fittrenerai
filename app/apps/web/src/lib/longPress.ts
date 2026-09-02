import { useRef } from 'react';
import { haptics } from '../platform/telegram.js';

/**
 * Долгий тап по элементу — без конфликта со свайпом.
 *
 * Ряд подхода уже умеет свайп влево (удалить), поэтому таймер сбрасывается на
 * первом же заметном движении пальца: иначе попытка смахнуть подход открывала бы
 * заметку. Порог в 8px — примерно то, что палец проходит непроизвольно.
 *
 * На мыши работает через правую кнопку (onContextMenu) — так удобнее с ноутбука.
 */
const MOVE_TOLERANCE = 8;
const HOLD_MS = 450;

export function useLongPress(onLongPress: () => void) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const start = useRef<{ x: number; y: number } | null>(null);
  const fired = useRef(false);

  const clear = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    start.current = null;
  };

  return {
    /** true, если долгий тап только что сработал — вызывающему стоит проглотить click */
    consumeFired: () => {
      const v = fired.current;
      fired.current = false;
      return v;
    },
    handlers: {
      onTouchStart: (e: React.TouchEvent) => {
        const t = e.touches[0];
        if (!t) return;
        start.current = { x: t.clientX, y: t.clientY };
        fired.current = false;
        timer.current = setTimeout(() => {
          fired.current = true;
          haptics.impact('medium');
          onLongPress();
          clear();
        }, HOLD_MS);
      },
      onTouchMove: (e: React.TouchEvent) => {
        const t = e.touches[0];
        const s = start.current;
        if (!t || !s) return;
        if (Math.abs(t.clientX - s.x) > MOVE_TOLERANCE || Math.abs(t.clientY - s.y) > MOVE_TOLERANCE) clear();
      },
      onTouchEnd: clear,
      onTouchCancel: clear,
      onContextMenu: (e: React.MouseEvent) => {
        e.preventDefault();
        onLongPress();
      },
    },
  };
}
