import React, { useEffect } from 'react';

/* ------------------------------- Card ------------------------------- */
export function Card({
  children,
  style,
  className,
  onClick,
  accent,
}: {
  children: React.ReactNode;
  style?: React.CSSProperties;
  className?: string;
  onClick?: () => void;
  /** left accent stripe colour (e.g. constraints card) */
  accent?: string;
}) {
  return (
    <div
      className={className}
      onClick={onClick}
      style={{
        background: 'var(--surface)',
        border: '1px solid var(--line)',
        boxShadow: 'var(--card-shadow)',
        borderRadius: 16,
        padding: 14,
        position: 'relative',
        overflow: 'hidden',
        ...(onClick ? { cursor: 'pointer' } : {}),
        ...style,
      }}
    >
      {accent && (
        <span style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: 4, background: accent }} />
      )}
      {children}
    </div>
  );
}

/* ------------------------------- Button ------------------------------- */
export function Button({
  children,
  onClick,
  variant = 'volt',
  full,
  style,
  type = 'button',
  disabled,
}: {
  children: React.ReactNode;
  onClick?: () => void;
  variant?: 'volt' | 'ghost' | 'surface' | 'danger';
  full?: boolean;
  style?: React.CSSProperties;
  type?: 'button' | 'submit';
  disabled?: boolean;
}) {
  const variants: Record<string, React.CSSProperties> = {
    volt: { background: 'var(--volt)', color: 'var(--volt-ink)', fontWeight: 800 },
    ghost: { background: 'transparent', color: 'var(--text)', border: '1px solid var(--line)' },
    surface: { background: 'var(--surface-2)', color: 'var(--text)', border: '1px solid var(--line)' },
    danger: { background: 'var(--fatigued)', color: '#fff', fontWeight: 700 },
  };
  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 8,
        minHeight: 44,
        padding: '0 16px',
        borderRadius: 12,
        fontSize: 14,
        width: full ? '100%' : undefined,
        opacity: disabled ? 0.5 : 1,
        transition: 'transform .08s ease, opacity .15s ease',
        ...variants[variant],
        ...style,
      }}
      onPointerDown={(e) => (e.currentTarget.style.transform = 'scale(0.97)')}
      onPointerUp={(e) => (e.currentTarget.style.transform = 'scale(1)')}
      onPointerLeave={(e) => (e.currentTarget.style.transform = 'scale(1)')}
    >
      {children}
    </button>
  );
}

/* ------------------------------- Pill / Chip ------------------------------- */
export function Pill({
  children,
  color,
  bg,
  style,
}: {
  children: React.ReactNode;
  color?: string;
  bg?: string;
  style?: React.CSSProperties;
}) {
  return (
    <span
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 4,
        padding: '3px 8px',
        borderRadius: 8,
        fontSize: 11,
        fontWeight: 700,
        color: color ?? 'var(--text-dim)',
        background: bg ?? 'var(--surface-2)',
        ...style,
      }}
    >
      {children}
    </span>
  );
}

export function Chip({
  label,
  active,
  onClick,
}: {
  label: string;
  active?: boolean;
  onClick?: () => void;
}) {
  return (
    <button
      onClick={onClick}
      style={{
        padding: '7px 12px',
        borderRadius: 9,
        fontSize: 13,
        fontWeight: 600,
        whiteSpace: 'nowrap',
        border: '1px solid',
        borderColor: active ? 'transparent' : 'var(--line)',
        background: active ? 'var(--volt)' : 'var(--surface)',
        color: active ? 'var(--volt-ink)' : 'var(--text-dim)',
      }}
    >
      {label}
    </button>
  );
}

/* ------------------------------- Segmented ------------------------------- */
export function Segmented<T extends string>({
  options,
  value,
  onChange,
}: {
  options: { value: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
}) {
  return (
    <div
      style={{
        display: 'flex',
        gap: 2,
        padding: 3,
        background: 'var(--surface-2)',
        borderRadius: 11,
        border: '1px solid var(--line)',
      }}
    >
      {options.map((o) => {
        const active = o.value === value;
        return (
          <button
            key={o.value}
            onClick={() => onChange(o.value)}
            style={{
              flex: 1,
              padding: '8px 6px',
              borderRadius: 8,
              fontSize: 13,
              fontWeight: 700,
              background: active ? 'var(--raised)' : 'transparent',
              color: active ? 'var(--text)' : 'var(--text-mute)',
              boxShadow: active ? 'var(--card-shadow)' : 'none',
            }}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

/* ------------------------------- Stepper ------------------------------- */
export function Stepper({
  value,
  onStep,
  format,
  width = 56,
}: {
  value: number;
  onStep: (dir: 1 | -1) => void;
  format?: (v: number) => string;
  width?: number;
}) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
      <StepBtn onClick={() => onStep(-1)}>−</StepBtn>
      <span className="mono" style={{ minWidth: width, textAlign: 'center', fontWeight: 700, fontSize: 15 }}>
        {format ? format(value) : value}
      </span>
      <StepBtn onClick={() => onStep(1)}>+</StepBtn>
    </div>
  );
}
function StepBtn({ children, onClick }: { children: React.ReactNode; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      style={{
        width: 30,
        height: 30,
        borderRadius: 9,
        background: 'var(--surface-2)',
        border: '1px solid var(--line)',
        color: 'var(--text)',
        fontSize: 18,
        lineHeight: 1,
        display: 'grid',
        placeItems: 'center',
      }}
    >
      {children}
    </button>
  );
}

/* ------------------------------- Ring ------------------------------- */
export function Ring({
  value,
  max = 100,
  size = 120,
  stroke = 10,
  color = 'var(--volt)',
  track = 'var(--surface-2)',
  children,
}: {
  value: number;
  max?: number;
  size?: number;
  stroke?: number;
  color?: string;
  track?: string;
  children?: React.ReactNode;
}) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const pct = Math.max(0, Math.min(1, value / max));
  return (
    <div style={{ position: 'relative', width: size, height: size }}>
      <svg width={size} height={size} style={{ transform: 'rotate(-90deg)' }}>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={track} strokeWidth={stroke} />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={color}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={c * (1 - pct)}
          style={{ transition: 'stroke-dashoffset .5s ease' }}
        />
      </svg>
      <div style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', textAlign: 'center' }}>
        {children}
      </div>
    </div>
  );
}

/* ------------------------------- Avatar ------------------------------- */
const GRADIENTS = [
  ['#c8f135', '#39e08a'],
  ['#ff5e54', '#ffc24b'],
  ['#5b8def', '#9b6dff'],
  ['#39e08a', '#5b8def'],
];
export function Avatar({ name, size = 44, dot }: { name: string; size?: number; dot?: string }) {
  const initials = name.split(' ').map((w) => w[0]).slice(0, 2).join('').toUpperCase();
  const g = GRADIENTS[name.charCodeAt(0) % GRADIENTS.length]!;
  return (
    <div style={{ position: 'relative', width: size, height: size }}>
      <div
        style={{
          width: size,
          height: size,
          borderRadius: size * 0.36,
          background: `linear-gradient(135deg, ${g[0]}, ${g[1]})`,
          display: 'grid',
          placeItems: 'center',
          color: '#0c0d10',
          fontWeight: 800,
          fontSize: size * 0.36,
        }}
      >
        {initials}
      </div>
      {dot && (
        <span
          style={{
            position: 'absolute',
            right: -1,
            bottom: -1,
            width: 12,
            height: 12,
            borderRadius: 6,
            background: dot,
            border: '2px solid var(--surface)',
          }}
        />
      )}
    </div>
  );
}

/* ------------------------------- BottomSheet ------------------------------- */
export function Sheet({
  open,
  onClose,
  title,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title?: React.ReactNode;
  children: React.ReactNode;
}) {
  useEffect(() => {
    if (open) {
      const prev = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
      return () => {
        document.body.style.overflow = prev;
      };
    }
  }, [open]);
  if (!open) return null;
  return (
    <div
      onClick={onClose}
      style={{
        position: 'fixed',
        inset: 0,
        background: 'rgba(0,0,0,.5)',
        zIndex: 900,
        display: 'flex',
        alignItems: 'flex-end',
        justifyContent: 'center',
        animation: 'fade-in .18s ease',
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width: '100%',
          maxWidth: 420,
          maxHeight: '88vh',
          overflowY: 'auto',
          background: 'var(--surface)',
          borderRadius: '26px 26px 0 0',
          border: '1px solid var(--line)',
          boxShadow: 'var(--shadow)',
          padding: '10px 16px 28px',
          animation: 'sheet-in .26s cubic-bezier(.2,.8,.2,1)',
        }}
      >
        <div style={{ width: 38, height: 4, borderRadius: 2, background: 'var(--line)', margin: '4px auto 12px' }} />
        {title && (
          <h3 className="display" style={{ margin: '0 0 12px', fontSize: 18, fontWeight: 700 }}>
            {title}
          </h3>
        )}
        {children}
      </div>
    </div>
  );
}

/* ------------------------------- Full-screen Panel ------------------------------- */
export function Panel({
  open,
  onClose,
  title,
  subtitle,
  right,
  children,
  closeGlyph = '‹',
}: {
  open: boolean;
  onClose: () => void;
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  right?: React.ReactNode;
  children: React.ReactNode;
  closeGlyph?: string;
}) {
  if (!open) return null;
  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 800,
        background: 'var(--bg)',
        display: 'flex',
        flexDirection: 'column',
        maxWidth: 420,
        margin: '0 auto',
        animation: 'fade-in .2s ease',
      }}
    >
      <header
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 10,
          padding: '14px 14px 10px',
          borderBottom: '1px solid var(--line)',
        }}
      >
        <button
          onClick={onClose}
          style={{ fontSize: 26, color: 'var(--text)', width: 32, height: 32, lineHeight: 1 }}
        >
          {closeGlyph}
        </button>
        <div style={{ flex: 1 }}>
          <h2 className="display" style={{ margin: 0, fontSize: 20, fontWeight: 700 }}>
            {title}
          </h2>
          {subtitle && <div style={{ fontSize: 12, color: 'var(--text-mute)' }}>{subtitle}</div>}
        </div>
        {right}
      </header>
      <div className="screen" style={{ paddingBottom: 40 }}>
        {children}
      </div>
    </div>
  );
}

/* ------------------------------- misc ------------------------------- */
export function SectionTitle({ children, action }: { children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', margin: '18px 2px 8px' }}>
      <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--text-dim)', textTransform: 'uppercase', letterSpacing: 0.5 }}>
        {children}
      </span>
      {action}
    </div>
  );
}

export function ProgressBar({ value, max, color = 'var(--volt)' }: { value: number; max: number; color?: string }) {
  const pct = Math.max(0, Math.min(1, value / max)) * 100;
  return (
    <div style={{ height: 8, borderRadius: 4, background: 'var(--surface-2)', overflow: 'hidden' }}>
      <div style={{ width: `${pct}%`, height: '100%', background: color, transition: 'width .4s ease' }} />
    </div>
  );
}
