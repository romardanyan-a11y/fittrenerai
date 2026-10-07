import { haptics } from '../platform/telegram.js';

export type WeekPhase = 'intro' | 'build' | 'peak' | 'deload';

const PHASE_RU: Record<WeekPhase, string> = { intro: 'вход', build: 'набор', peak: 'интенсив', deload: 'разгрузка' };
/** Высота столбика — «тяжесть» недели: интенсив выше всех, разгрузка ниже всех. */
const HEIGHT: Record<WeekPhase, number> = { intro: 0.55, build: 0.76, peak: 1, deload: 0.34 };
// color-mix не годится: старые Android-webview Telegram его не знают, и столбик
// пропал бы совсем. Оттенок фазы — прозрачностью цветного слоя.
const COLOR: Record<WeekPhase, string> = { intro: 'var(--text)', build: 'var(--text)', peak: 'var(--text)', deload: 'var(--ready)' };
const ALPHA: Record<WeekPhase, number> = { intro: 0.5, build: 0.75, peak: 1, deload: 0.8 };

/**
 * Форма программы по неделям: столбик на неделю, высота — нагрузка, цвет — фаза.
 * В мастере это живое превью (меняешь срок — столбики дорастают), в программе —
 * переключатель недель: тап по столбику открывает неделю.
 */
export function PhaseChart({
  weeks,
  selected,
  onSelect,
  height = 64,
  legend = true,
}: {
  weeks: { week: number; phase?: WeekPhase | null }[];
  selected?: number;
  onSelect?: (week: number) => void;
  height?: number;
  legend?: boolean;
}) {
  const phases = new Set(weeks.map((w) => w.phase ?? 'build'));
  const many = weeks.length > 8;
  return (
    <div>
      <div
        role={onSelect ? 'tablist' : undefined}
        style={{ display: 'flex', alignItems: 'flex-end', gap: many ? 3 : 5, height: height + 18 }}
      >
        {weeks.map((w, i) => {
          const phase = w.phase ?? 'build';
          const active = selected === w.week;
          const inner = (
            <>
              <span
                className="phase-bar"
                style={{
                  display: 'block',
                  position: 'relative',
                  width: '100%',
                  height: Math.round(height * HEIGHT[phase]),
                  borderRadius: many ? 4 : 6,
                  background: 'var(--surface-2)',
                  overflow: 'hidden',
                  animationDelay: `${Math.min(i, 12) * 0.035}s`,
                  boxShadow: active ? '0 0 0 2px var(--bg), 0 0 0 4px var(--text)' : 'none',
                }}
              >
                <span style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, background: COLOR[phase], opacity: ALPHA[phase] }} />
              </span>
              <span
                className="mono"
                style={{
                  display: 'block', marginTop: 4, fontSize: 'var(--t-xs)', lineHeight: 1, textAlign: 'center',
                  fontWeight: active ? 800 : 600, color: active ? 'var(--text)' : 'var(--text-mute)',
                }}
              >
                {w.week}
              </span>
            </>
          );
          return onSelect ? (
            <button
              key={w.week}
              role="tab"
              aria-selected={active}
              aria-label={`Неделя ${w.week} — ${PHASE_RU[phase]}`}
              onClick={() => { if (!active) haptics.selection(); onSelect(w.week); }}
              style={{ flex: 1, minWidth: 0, padding: 0, background: 'transparent', border: 0, minHeight: 44, display: 'flex', flexDirection: 'column', justifyContent: 'flex-end' }}
            >
              {inner}
            </button>
          ) : (
            <div key={w.week} style={{ flex: 1, minWidth: 0 }}>{inner}</div>
          );
        })}
      </div>
      {legend && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 12px', marginTop: 8 }}>
          {(['intro', 'build', 'peak', 'deload'] as WeekPhase[]).filter((p) => phases.has(p)).map((p) => (
            <span key={p} style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 'var(--t-xs)', color: 'var(--text-mute)' }}>
              <span style={{ width: 8, height: 8, borderRadius: 2, background: COLOR[p], opacity: ALPHA[p] }} />
              {PHASE_RU[p]}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

export { PHASE_RU };
