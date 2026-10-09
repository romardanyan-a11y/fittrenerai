import { useEffect, useRef, useState } from 'react';
import type React from 'react';
import { haptics } from '../platform/telegram.js';

/**
 * Кнопка «держи, чтобы подтвердить» (Kinetics · Hold to Confirm): держишь — заливка бежит
 * слева направо, дошла — действие; отпустил раньше — ничего, подсказка «держи». Вместо окна
 * «Вы уверены?» и против случайного двойного касания: «Подход 4 из 4 готов» превращается в
 * «Завершить тренировку» под тем же пальцем (владелец 09.10.2026, референсы).
 * С клавиатуры (Enter, пробел) — сразу: удерживать там нечем.
 */
export function HoldButton({ onConfirm, disabled, ms = 700, style, children, hint = 'Держи, чтобы завершить' }: {
  onConfirm: () => void;
  disabled?: boolean;
  ms?: number;
  style?: React.CSSProperties;
  children: React.ReactNode;
  hint?: string;
}) {
  const [holding, setHolding] = useState(false);
  const [nudge, setNudge] = useState(false);
  const timer = useRef<number | null>(null);
  const fired = useRef(false);

  const stop = () => {
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = null;
    setHolding(false);
  };
  useEffect(() => stop, []);

  function start(e: React.PointerEvent) {
    if (disabled || e.button > 0) return;
    fired.current = false;
    setNudge(false);
    setHolding(true);
    haptics.impact('light');
    timer.current = window.setTimeout(() => {
      fired.current = true;
      setHolding(false);
      haptics.success();
      onConfirm();
    }, ms);
  }
  function end() {
    if (!holding) return;
    const early = !fired.current;
    stop();
    if (early) { setNudge(true); haptics.selection(); window.setTimeout(() => setNudge(false), 1600); }
  }

  return (
    <button
      type="button"
      disabled={disabled}
      className={holding ? 'hold-btn holding' : nudge ? 'hold-btn nudge' : 'hold-btn'}
      style={{ ...style, ['--hold-ms' as string]: `${ms}ms` }}
      onPointerDown={start}
      onPointerUp={end}
      onPointerLeave={end}
      onPointerCancel={end}
      onContextMenu={(e) => e.preventDefault()}
      // клавиатура и читалка экрана: click без указателя (detail === 0) — сразу
      onClick={(e) => { if (e.detail === 0 && !disabled) onConfirm(); }}
      aria-description="Нажмите и удерживайте"
    >
      <span className="hold-fill" aria-hidden />
      <span className="hold-label">{nudge ? hint : children}</span>
    </button>
  );
}
