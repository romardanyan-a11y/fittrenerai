import type { ReactNode } from 'react';
import { Odometer } from './Odometer.js';
import { Icon } from './Icon.js';

/**
 * Табло — одно большое число на графите (брендбук 14.10.2026, путь «Живой зал + Табло»).
 * Правила: на экране одно табло; рядом с числом всегда слово — что оно значит и с чем
 * сравниваем; само число мелом, цвет — только у изменения (delta) и у шкалы.
 */
export function Board({
  label, aside, value, decimals = 0, prefix, unit, caption, delta, scale, side, onClick, ariaLabel,
}: {
  label: string;
  /** подпись справа в шапке («можно тяжело», «за месяц») */
  aside?: ReactNode;
  value: number;
  decimals?: number;
  /** «+» перед числом роста */
  prefix?: string;
  unit?: string;
  /** что значит число — одна-две строки справа от него */
  caption?: ReactNode;
  delta?: { text: string; tone: 'up' | 'down' };
  /** шкала из 10 делений: сколько закрашено и каким цветом */
  scale?: { filled: number; color: string };
  /** справа от числа — мини-картинка (фигуры мышц) */
  side?: ReactNode;
  onClick?: () => void;
  ariaLabel?: string;
}) {
  const body = (
    <>
      <span className="board-head">
        <span className="board-label">{label}</span>
        {aside != null && <span className="board-aside">{aside}</span>}
      </span>
      <span className="board-main">
        <span className="board-num">
          {prefix}<Odometer value={decimals ? value.toFixed(decimals).replace('.', ',') : String(Math.round(value))} />{unit && <u>{unit}</u>}
        </span>
        {(caption != null || delta) && (
          <span className="board-cap">
            {delta && <em className={`board-delta ${delta.tone}`}>{delta.text}</em>}
            {caption}
          </span>
        )}
        {side && <span className="board-side" aria-hidden>{side}</span>}
      </span>
      {scale && (
        <span className="board-scale" aria-hidden>
          {Array.from({ length: 10 }, (_, i) => (
            <i key={i} style={i < scale.filled ? { background: scale.color } : undefined} />
          ))}
        </span>
      )}
      {onClick && <span className="board-go" aria-hidden><Icon name="chevron" size={18} /></span>}
    </>
  );
  return onClick ? (
    <button type="button" className="board board-btn" onClick={onClick} aria-label={ariaLabel} data-ripple>
      {body}
    </button>
  ) : (
    <section className="board" aria-label={ariaLabel}>{body}</section>
  );
}
