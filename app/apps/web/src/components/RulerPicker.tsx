import { useLayoutEffect, useRef } from 'react';
import { haptics } from '../platform/telegram.js';

const TICK = 12;

/**
 * Линейка для веса, роста и возраста — как у Symmetry: крупное число сверху, под ним
 * шкала, которую листают пальцем. Быстрее «−/+» по килограмму и нагляднее поля ввода.
 */
export function RulerPicker({ min, max, step, value, onChange, unit, major = 10, label }: {
  min: number; max: number; step: number; value: number;
  onChange: (v: number) => void; unit: string;
  /** подпись под каждым major-м делением */
  major?: number;
  label: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const last = useRef(value);
  const count = Math.round((max - min) / step);
  const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1).replace('.', ','));

  useLayoutEffect(() => {
    if (ref.current) ref.current.scrollLeft = Math.round((value - min) / step) * TICK;
    // только при первом показе: дальше значение ведёт сама прокрутка
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function onScroll() {
    const el = ref.current;
    if (!el) return;
    const i = Math.min(count, Math.max(0, Math.round(el.scrollLeft / TICK)));
    const v = Math.round((min + i * step) * 100) / 100;
    if (v !== last.current) {
      last.current = v;
      haptics.selection();
      onChange(v);
    }
  }

  return (
    <div>
      <div className="display" aria-live="polite" style={{ textAlign: 'center', fontSize: 52, fontWeight: 700, lineHeight: 1, fontVariantNumeric: 'tabular-nums', letterSpacing: '-0.02em' }}>
        {fmt(value)} <span style={{ fontSize: 26, color: 'var(--text-mute)' }}>{unit}</span>
      </div>
      <div style={{ position: 'relative', marginTop: 22 }}>
        {/* центральная метка */}
        <span aria-hidden style={{ position: 'absolute', left: '50%', top: 0, bottom: 18, width: 3, marginLeft: -1.5, borderRadius: 2, background: 'var(--text)', zIndex: 1 }} />
        <div
          ref={ref}
          onScroll={onScroll}
          role="slider"
          aria-label={label}
          aria-valuemin={min}
          aria-valuemax={max}
          aria-valuenow={value}
          // диктор читает значение с единицей («62 кг»), а не голое число
          aria-valuetext={`${fmt(value)} ${unit}`}
          tabIndex={0}
          onKeyDown={(e) => {
            const el = ref.current;
            if (!el) return;
            // вверх/вниз — как у обычного ползунка (так шлёт и часть экранных дикторов)
            if (e.key === 'ArrowRight' || e.key === 'ArrowUp') { e.preventDefault(); el.scrollLeft += TICK; }
            if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') { e.preventDefault(); el.scrollLeft -= TICK; }
          }}
          style={{
            display: 'flex', overflowX: 'auto', scrollbarWidth: 'none', scrollSnapType: 'x mandatory',
            padding: `0 calc(50% - ${TICK / 2}px)`, height: 86,
            maskImage: 'linear-gradient(to right, transparent, #000 18%, #000 82%, transparent)',
            WebkitMaskImage: 'linear-gradient(to right, transparent, #000 18%, #000 82%, transparent)',
          }}
        >
          {Array.from({ length: count + 1 }, (_, i) => {
            const isMajor = i % major === 0;
            const isHalf = !isMajor && i % (major / 2) === 0;
            return (
              <div key={i} style={{ flex: `0 0 ${TICK}px`, scrollSnapAlign: 'center', display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
                <span style={{ width: isMajor ? 2 : 1.5, height: isMajor ? 44 : isHalf ? 30 : 20, marginTop: isMajor ? 0 : isHalf ? 7 : 12, borderRadius: 1, background: isMajor ? 'var(--text-dim)' : 'var(--line)' }} />
                {isMajor && (
                  <span style={{ marginTop: 8, fontSize: 12, color: 'var(--text-mute)', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>{fmt(min + i * step)}</span>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
