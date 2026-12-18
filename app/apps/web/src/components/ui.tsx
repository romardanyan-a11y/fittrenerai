import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { haptics, backButton, isTelegram, setBackLayerCloser } from '../platform/telegram.js';
import { useOverlay } from '../store/ui.js';
import { useCountUp, useMountedFlag } from '../lib/motion.js';
import { Icon, type IconName } from './Icon.js';
import { errorText, inClientVoice, isNetworkError } from '../lib/errors.js';
import { createPortal } from 'react-dom';

/* ------------------------------- Нажатие ------------------------------- */
/**
 * Отклик на палец: вниз — быстро, обратно — с пружинкой. Раньше и туда, и обратно
 * было одинаковое линейное .08s, и кнопка «отщёлкивалась», а не отпружинивала.
 * Пишем прямо в DOM, без setState: это 60 кадров, а не перерисовка React.
 */
export function pressHandlers<T extends HTMLElement>(scale = 0.97) {
  // Свои переходы элемента (цвет чипа, фон) сохраняем: подменяем только transform.
  // Иначе после первого нажатия чип переставал плавно менять цвет.
  const others = (el: T) => {
    if (el.dataset.baseTransition === undefined) el.dataset.baseTransition = el.style.transition;
    return el.dataset.baseTransition.split(',').map((p) => p.trim()).filter((p) => p && !p.startsWith('transform')).join(', ');
  };
  const set = (el: T, transform: string, timing: string) => {
    const rest = others(el);
    el.style.transition = rest ? `transform ${timing}, ${rest}` : `transform ${timing}`;
    el.style.transform = transform;
  };
  const down = (e: React.PointerEvent<T>) => set(e.currentTarget, `scale(${scale})`, '.08s ease');
  const up = (e: React.PointerEvent<T>) => set(e.currentTarget, 'scale(1)', '.42s var(--ease-quick)');
  return { onPointerDown: down, onPointerUp: up, onPointerLeave: up, onPointerCancel: up };
}

/* ------------------------------- Card ------------------------------- */
export function Card({
  children,
  style,
  className,
  onClick,
  ariaLabel,
}: {
  children: React.ReactNode;
  style?: React.CSSProperties;
  className?: string;
  onClick?: () => void;
  /** подпись кликабельной карточки для скринридера (без неё читается весь текст внутри) */
  ariaLabel?: string;
}) {
  // тактильный отклик только у кликабельных карточек (лёгкое «вдавливание» под палец)
  const press = onClick ? pressHandlers<HTMLDivElement>(0.985) : {};
  // кликабельная карточка — кнопка и для клавиатуры/скринридера: роль, фокус, Enter/пробел
  const a11y = onClick
    ? {
        role: 'button' as const,
        tabIndex: 0,
        'aria-label': ariaLabel,
        onKeyDown: (e: React.KeyboardEvent<HTMLDivElement>) => {
          if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return;
          e.preventDefault();
          onClick();
        },
      }
    : {};
  return (
    <div
      className={className}
      onClick={onClick ? () => { haptics.selection(); onClick(); } : undefined}
      {...a11y}
      {...press}
      style={{
        // «Мел и гриф»: белая карточка без рамки, отделена тенью и тоном, скругление 16
        background: 'var(--surface)',
        boxShadow: 'var(--card-shadow)',
        borderRadius: 16,
        padding: 14,
        position: 'relative',
        overflow: 'hidden',
        ...(onClick ? { cursor: 'pointer', transition: 'transform .12s ease, box-shadow .2s ease' } : {}),
        ...style,
      }}
    >
      {/* цветной полосы сбоку нет: «Мел и гриф» отделяет важное иконкой и заголовком, а не
          краской по краю (DESIGN.md, Don't: «красные рамки и полосы сбоку карточки») */}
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
  className,
  type = 'button',
  disabled,
  'aria-label': ariaLabel,
}: {
  children: React.ReactNode;
  onClick?: (e?: React.MouseEvent<HTMLButtonElement>) => void;
  variant?: 'volt' | 'ghost' | 'surface' | 'danger';
  full?: boolean;
  style?: React.CSSProperties;
  className?: string;
  type?: 'button' | 'submit';
  disabled?: boolean;
  /** подпись для кнопки-значка без текста (и для проверок вёрстки) */
  'aria-label'?: string;
}) {
  const variants: Record<string, React.CSSProperties> = {
    volt: {
      background: 'var(--volt-grad)', color: 'var(--volt-ink)', fontWeight: 650,
      boxShadow: 'var(--volt-glow)', letterSpacing: 0.1,
    },
    ghost: { background: 'transparent', color: 'var(--text)', border: '1px solid var(--line)' },
    surface: { background: 'var(--surface-2)', color: 'var(--text)', border: '1px solid var(--line)' },
    danger: { background: 'var(--danger)', color: '#fff', fontWeight: 600 },
  };
  // главная (красная) кнопка — с бликом, как в «Роме» владельца (06.10.2026); у всех — волна
  const cls = [variant === 'volt' && !disabled ? 'btn-shine' : '', className ?? ''].filter(Boolean).join(' ') || undefined;
  return (
    <button
      type={type}
      className={cls}
      data-ripple
      aria-label={ariaLabel}
      onClick={onClick ? (e) => { haptics.impact('light'); onClick(e); } : undefined}
      disabled={disabled}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 8,
        minHeight: 44,
        padding: '0 18px',
        // кнопки — «таблетки», как «Начать тренировку» на утверждённом макете
        borderRadius: 999,
        fontSize: 14,
        width: full ? '100%' : undefined,
        transition: 'transform .08s ease, opacity .15s ease',
        ...variants[variant],
        // Выключенная кнопка раньше была просто полупрозрачным вольтом — получался
        // мутно-оливковый цвет, который читался как «сломалось», а не «пока нельзя».
        // Гасим акцент целиком: нейтральная плашка и приглушённый текст.
        ...(disabled
          ? {
              background: 'var(--surface-2)',
              color: 'var(--text-mute)',
              border: '1px solid var(--line)',
              boxShadow: 'none',
            }
          : null),
        ...style,
      }}
      {...pressHandlers<HTMLButtonElement>(0.96)}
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
        fontSize: 12,
        fontWeight: 600,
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
  // выбранный чип — в видимой части ряда: шторка «Добавить упражнение» открывается сразу на
  // «Плечах», а чип уезжал за край, и было не понять, какой раздел показан. Только по
  // горизонтали — страница вверх-вниз не прыгает
  const ref = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!active || !el) return;
    let row = el.parentElement;
    while (row && row.scrollWidth <= row.clientWidth + 1) row = row.parentElement;
    if (!row) return;
    const a = el.getBoundingClientRect();
    const b = row.getBoundingClientRect();
    if (a.left < b.left || a.right > b.right) row.scrollLeft += a.left - b.left - (b.width - a.width) / 2;
  }, [active]);
  return (
    <button
      ref={ref}
      aria-pressed={active ?? undefined}
      onClick={() => { haptics.selection(); onClick?.(); }}
      style={{
        padding: '7px 12px',
        minHeight: 44,
        // таблетка, как все кнопки облика (DESIGN.md, Shapes)
        borderRadius: 999,
        fontSize: 14,
        fontWeight: 600,
        whiteSpace: 'nowrap',
        border: '1px solid',
        borderColor: active ? 'transparent' : 'var(--line)',
        background: active ? 'var(--volt)' : 'var(--surface)',
        color: active ? 'var(--volt-ink)' : 'var(--text-dim)',
        // цвет перетекает, а не щёлкает: выбранный чип «загорается»
        transition: 'transform .08s ease, background .22s ease, color .22s ease, border-color .22s ease',
      }}
      {...pressHandlers<HTMLButtonElement>(0.94)}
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
  // Подложка выбранного пункта — одна, и она ездит между пунктами. Раньше фон
  // просто перепрыгивал: переключатель выглядел как две отдельные кнопки.
  const found = options.findIndex((o) => o.value === value);
  const idx = Math.max(0, found);
  const n = Math.max(1, options.length);
  return (
    <div
      style={{
        position: 'relative',
        display: 'flex',
        padding: 3,
        background: 'var(--surface-2)',
        // таблеткой, как вид тренировки: видов переключателя было три (разбор облика 03.11.2026, A14)
        borderRadius: 999,
      }}
    >
      <span
        aria-hidden
        style={{
          position: 'absolute',
          top: 3,
          bottom: 3,
          left: 3,
          width: `calc((100% - 6px) / ${n})`,
          borderRadius: 999,
          background: 'var(--raised)',
          boxShadow: 'var(--card-shadow)',
          transform: `translateX(${idx * 100}%)`,
          opacity: found < 0 ? 0 : 1,
          transition: 'transform .34s var(--ease-quick)',
        }}
      />
      {options.map((o) => {
        const active = o.value === value;
        return (
          <button
            key={o.value}
            onClick={() => { if (!active) haptics.selection(); onChange(o.value); }}
            style={{
              position: 'relative',
              flex: 1,
              minWidth: 0,
              // цель 44 px (было 38): «Сила / Тело / Фото / Награды» нажимают на ходу
              minHeight: 44,
              padding: '8px 6px',
              borderRadius: 999,
              fontSize: 14,
              fontWeight: 600,
              background: 'transparent',
              color: active ? 'var(--text)' : 'var(--text-mute)',
              transition: 'color .2s ease',
            }}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

/* ------------------------------- Switch ------------------------------- */
/**
 * Переключатель «вкл/выкл» с ездящим кружком — для настроек.
 * Цель — 44 px по высоте при том же виде 46×28 (поля ±8). stretch — нажимается вся строка
 * с подписью (растянутое ::after до ближайшей строки или карточки с position: relative):
 * раньше попадать приходилось в сам тумблер 46×28, а тап по названию настройки молчал.
 * Кнопка при этом одна — строка не становится «кнопкой с кнопкой».
 */
export function Switch({ on, onChange, label, stretch }: { on: boolean; onChange: (v: boolean) => void; label: string; stretch?: boolean }) {
  return (
    <button
      role="switch"
      aria-checked={on}
      aria-label={label}
      className={stretch ? 'switch-stretch' : undefined}
      onClick={(e) => { e.stopPropagation(); haptics.selection(); onChange(!on); }}
      style={{ flexShrink: 0, padding: '8px 0', margin: '-8px 0', border: 0, background: 'none', lineHeight: 0 }}
    >
      <span
        aria-hidden
        style={{
          position: 'relative', display: 'block', width: 46, height: 28, borderRadius: 999, boxSizing: 'border-box',
          background: on ? 'var(--volt)' : 'var(--surface-2)',
          border: `1px solid ${on ? 'transparent' : 'var(--line)'}`,
          transition: 'background .22s ease, border-color .22s ease',
        }}
      >
        <span
          style={{
            position: 'absolute', top: 2, left: 2, width: 22, height: 22, borderRadius: 999,
            background: on ? 'var(--volt-ink)' : 'var(--text-mute)',
            transform: `translateX(${on ? 18 : 0}px)`,
            transition: 'transform .3s var(--ease-quick), background .22s ease',
          }}
        />
      </span>
    </button>
  );
}

/* ------------------------------- Stepper ------------------------------- */
export function Stepper({
  value,
  onStep,
  format,
  width = 56,
  onTap,
  compact,
}: {
  value: number;
  onStep: (dir: 1 | -1) => void;
  format?: (v: number) => string;
  width?: number;
  /** тап по числу — быстрый прямой ввод вместо N нажатий ±1 (например, 60→80 кг) */
  onTap?: () => void;
  /** уже 30×44 вместо 44×44 — для плотных рядов (несколько степперов в строке), где
   * полноразмерные кнопки физически не влезают (см. ряд подхода в тренировке).
   * Высота остаётся 44: палец промахивается по вертикали, а не по горизонтали. */
  compact?: boolean;
}) {
  // В плотном ряду степпер тянется и сжимается: число забирает свободное место на
  // широком экране и ужимается до пола на узком — так строка подхода остаётся
  // в одну линию и на 360px, и на 420px, без обрезанных кнопок.
  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: compact ? 2 : 4,
        ...(compact ? { flex: '1 1 auto', minWidth: 0 } : null),
      }}
    >
      <StepBtn onClick={() => onStep(-1)} compact={compact}>−</StepBtn>
      {onTap ? (
        <button
          onClick={onTap}
          className="mono"
          style={{
            minWidth: width, minHeight: 44, textAlign: 'center', fontWeight: 600, fontSize: compact ? 14 : 15,
            // у <button> есть собственный padding по умолчанию — в плотном ряду
            // подхода эти лишние ~12px на каждый степпер и ломали ширину строки
            padding: 0,
            background: 'none', border: 'none', color: 'inherit', borderBottom: '1px dashed var(--text-mute)',
            ...(compact ? { flex: 1, minWidth: width } : null),
          }}
        >
          {format ? format(value) : value}
        </button>
      ) : (
        <span className="mono" style={{ minWidth: width, textAlign: 'center', fontWeight: 600, fontSize: 15 }}>
          {format ? format(value) : value}
        </span>
      )}
      <StepBtn onClick={() => onStep(1)} compact={compact}>+</StepBtn>
    </div>
  );
}
function StepBtn({ children, onClick, compact }: { children: React.ReactNode; onClick: () => void; compact?: boolean }) {
  return (
    <button
      onClick={() => { haptics.selection(); onClick(); }}
      data-repeat
      style={{
        width: compact ? 30 : 44,
        height: 44,
        borderRadius: compact ? 10 : 12,
        background: 'var(--surface-2)',
        border: '1px solid var(--line)',
        color: 'var(--text)',
        fontSize: 20,
        lineHeight: 1,
        display: 'grid',
        placeItems: 'center',
        flexShrink: 0,
        transition: 'transform .08s ease',
      }}
      {...pressHandlers<HTMLButtonElement>(0.9)}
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
  // по умолчанию тушью: кольцо — мера, а не главное действие (DESIGN.md, One Plate)
  color = 'var(--text)',
  track = 'var(--surface-2)',
  children,
  style,
}: {
  value: number;
  max?: number;
  size?: number;
  stroke?: number;
  color?: string;
  track?: string;
  children?: React.ReactNode;
  style?: React.CSSProperties;
}) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const pct = Math.max(0, Math.min(1, value / max));
  // Кольцо заливается при появлении, а не возникает сразу полным: это главный
  // «живой» элемент экрана (готовность, таймер отдыха), и он должен читаться
  // как измерение, а не как картинка.
  const mounted = useMountedFlag();
  const shown = mounted ? pct : 0;
  return (
    <div style={{ position: 'relative', width: size, height: size, ...style }}>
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
          strokeDashoffset={c * (1 - shown)}
          style={{ transition: 'stroke-dashoffset .9s var(--ease-out), stroke .3s ease' }}
        />
      </svg>
      <div style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, display: 'grid', placeItems: 'center', textAlign: 'center' }}>
        {children}
      </div>
    </div>
  );
}

/** Число, которое «накручивается» до значения при появлении и при смене. */
export function CountUp({ value, durationMs }: { value: number; durationMs?: number }) {
  return <>{useCountUp(value, durationMs)}</>;
}

/**
 * Число подпрыгивает, когда растёт (kinetics.colorion.co · «Number Counter»): отметил
 * стакан воды или подход — прибавка чувствуется. При уменьшении — без прыжка.
 */
export function Bump({ value, children }: { value: number; children?: React.ReactNode }) {
  const prev = React.useRef(value);
  const [n, setN] = useState(0);
  useEffect(() => {
    if (value > prev.current) setN((k) => k + 1);
    prev.current = value;
  }, [value]);
  return (
    <span key={n} className={n ? 'num-bump' : undefined} style={{ display: 'inline-block' }}>
      {children ?? value}
    </span>
  );
}

/* ------------------------------- Avatar ------------------------------- */
export function Avatar({ name, size = 44, dot, src }: { name: string; size?: number; dot?: string; src?: string | null }) {
  const [failed, setFailed] = useState(false);
  const initials = name.split(' ').map((w) => w[0]).slice(0, 2).join('').toUpperCase();
  return (
    <div style={{ position: 'relative', width: size, height: size }}>
      {src && !failed ? (
        <img
          src={src}
          alt={name}
          onError={() => setFailed(true)}
          style={{ width: size, height: size, borderRadius: '50%', objectFit: 'cover', display: 'block' }}
        />
      ) : (
        <div
          style={{
            width: size,
            height: size,
            // «Мел и гриф»: круг цвета стали с белыми инициалами — градиентные аватарки
            // разбор Impeccable назвал приметой «ИИшного» вида (01.10.2026)
            borderRadius: '50%',
            // темнее стали макета: белые инициалы на #808284 давали 3,9:1 вместо 4,5
            background: '#6b6f73',
            display: 'grid',
            placeItems: 'center',
            color: '#fff',
            fontWeight: 650,
            fontSize: size * 0.36,
          }}
        >
          {initials}
        </div>
      )}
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
/** Открытые слои (шторки, окна «подтвердить» и «ввести») по порядку: Esc закрывает только верхний. */
const escStack: number[] = [];
const escClose = new Map<number, { current: () => void }>();
let escSeq = 0;
// «Назад» Telegram закрывает верхний слой, как Esc, — а не экран или панель под ним
setBackLayerCloser(() => {
  const top = escStack[escStack.length - 1];
  const close = top != null ? escClose.get(top) : undefined;
  if (!close) return false;
  close.current();
  return true;
});

/**
 * Слой закрывается по Esc, но только когда он верхний: окно «ввести» поверх шторки
 * закрывается первым, шторка под ним остаётся. Ловим на погружении — раньше панелей
 * под слоем, которые тоже закрываются по Esc (им достаётся preventDefault).
 */
export function useEscLayer(active: boolean, onEsc: () => void) {
  const onEscRef = React.useRef(onEsc);
  onEscRef.current = onEsc;
  useEffect(() => {
    if (!active) return;
    const id = ++escSeq;
    escStack.push(id);
    escClose.set(id, onEscRef);
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || escStack[escStack.length - 1] !== id) return;
      e.preventDefault();
      onEscRef.current();
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      escClose.delete(id);
      const i = escStack.indexOf(id);
      if (i >= 0) escStack.splice(i, 1);
    };
  }, [active]);
}

export function Sheet({
  open,
  onClose,
  title,
  children,
  local,
}: {
  open: boolean;
  onClose: () => void;
  title?: React.ReactNode;
  children: React.ReactNode;
  /** Шторка живёт в самом экране (своё open), а не в OverlayHost: тогда уход
   *  она доигрывает сама — держит себя на экране 200 мс после open=false. */
  local?: boolean;
}) {
  const [dragY, setDragY] = React.useState(0);
  const dragging = React.useRef(false);
  const startY = React.useRef(0);
  const lastY = React.useRef(0);
  const lastT = React.useRef(0);
  const velocity = React.useRef(0);
  // шторка — окно для диктора и клавиатуры: role=dialog, заголовок, Esc, фокус внутрь и обратно
  // (разбор Impeccable 04.10: шторки не объявлялись окном и не закрывались по Esc)
  const titleId = React.useId();
  const panelRef = React.useRef<HTMLDivElement>(null);
  // шторки OverlayHost закрываются через стор — там закрытие отложено на время ухода
  const overlayClosing = useOverlay((s) => s.closing);
  const [rendered, setRendered] = useState(open);
  const [leaving, setLeaving] = useState(false);
  useEffect(() => {
    if (!local) return;
    if (open) { setRendered(true); setLeaving(false); return; }
    if (!rendered) return;
    setLeaving(true);
    const t = setTimeout(() => { setRendered(false); setLeaving(false); }, 200);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, local]);
  const closing = local ? leaving : overlayClosing;
  const visible = local ? rendered : open;

  useEffect(() => {
    if (!open) return;
    // сброс свайпа — при открытии, а не при закрытии: иначе отпущенная пальцем
    // шторка прыгала бы вверх перед тем, как уехать
    setDragY(0);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const root = document.documentElement;
    const count = Number(root.dataset.sheetDepth || '0') + 1;
    root.dataset.sheetDepth = String(count);
    root.classList.add('sheet-open');
    return () => {
      document.body.style.overflow = prev;
      const next = Math.max(0, Number(root.dataset.sheetDepth || '1') - 1);
      if (next === 0) {
        delete root.dataset.sheetDepth;
        root.classList.remove('sheet-open');
      } else {
        root.dataset.sheetDepth = String(next);
      }
    };
  }, [open]);

  // фокус — в шторку, когда она на экране; после закрытия — туда, откуда её открыли
  // Esc закрывает верхнюю шторку, даже если фокус не в ней
  useEscLayer(open && visible, onClose);
  useEffect(() => {
    if (!open || !visible) return;
    const opener = document.activeElement as HTMLElement | null;
    const raf = requestAnimationFrame(() => {
      const panel = panelRef.current;
      if (panel && !panel.contains(document.activeElement)) panel.focus({ preventScroll: true });
    });
    return () => {
      cancelAnimationFrame(raf);
      if (opener && opener.isConnected && typeof opener.focus === 'function') opener.focus({ preventScroll: true });
    };
  }, [open, visible]);

  /** Tab — по кругу внутри шторки, а не в экран под ней (Esc — выше, на окне). */
  function onKeyDown(e: React.KeyboardEvent<HTMLDivElement>) {
    if (e.key !== 'Tab') return;
    const panel = panelRef.current;
    if (!panel) return;
    const items = [...panel.querySelectorAll<HTMLElement>('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])')]
      .filter((el) => !el.hasAttribute('disabled') && el.offsetParent !== null);
    if (!items.length) { e.preventDefault(); return; }
    const first = items[0]!;
    const last = items[items.length - 1]!;
    if (e.shiftKey && (document.activeElement === first || document.activeElement === panel)) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  }

  function onDragStart(e: React.PointerEvent<HTMLDivElement>) {
    dragging.current = true;
    startY.current = e.clientY;
    lastY.current = e.clientY;
    lastT.current = performance.now();
    velocity.current = 0;
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* ignore */ }
  }
  function onDragMove(e: React.PointerEvent<HTMLDivElement>) {
    if (!dragging.current) return;
    const now = performance.now();
    const dt = Math.max(1, now - lastT.current);
    velocity.current = (e.clientY - lastY.current) / dt;
    lastY.current = e.clientY;
    lastT.current = now;
    const delta = e.clientY - startY.current;
    // вниз — 1:1 за пальцем; вверх — мягкое резиновое сопротивление как в iOS
    setDragY(delta >= 0 ? delta : -Math.min(22, Math.sqrt(-delta) * 2.4));
  }
  function onDragEnd() {
    if (!dragging.current) return;
    dragging.current = false;
    // отпущенная ниже порога или смахнутая быстрым флинком шторка уезжает с текущего места
    if (dragY > 90 || (velocity.current > 0.55 && dragY > 24)) {
      haptics.light();
      onClose();
      return;
    }
    setDragY(0);
  }

  if (!visible) return null;
  const sheet = (
    <div
      onClick={onClose}
      // метка открытой шторки: пока она есть, уведомления поднимаются наверх (см. .toast-wrap)
      className="sheet-scrim"
      style={{
        position: 'fixed',
        top: 0, right: 0, bottom: 0, left: 0,
        background: 'var(--scrim)',
        zIndex: 900,
        display: 'flex',
        alignItems: 'flex-end',
        justifyContent: 'center',
        animation: closing ? 'fade-out .2s var(--ease-in) forwards' : 'fade-in .18s ease',
        opacity: !closing && dragY > 0 ? Math.max(0.25, 1 - dragY / 360) : undefined,
        pointerEvents: closing ? 'none' : undefined,
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={title ? titleId : undefined}
        tabIndex={-1}
        onKeyDown={onKeyDown}
        onClick={(e) => e.stopPropagation()}
        style={{
          outline: 'none',
          width: '100%',
          maxWidth: 'var(--frame-w)',
          maxHeight: '88vh',
          overflowY: 'auto',
          background: 'var(--surface)',
          borderRadius: '26px 26px 0 0',
          border: '1px solid var(--line)',
          boxShadow: 'var(--shadow)',
          padding: '10px 16px calc(28px + env(safe-area-inset-bottom, 0px))',
          animation: closing ? 'sheet-out .2s var(--ease-in) forwards' : 'sheet-in .34s var(--ease-out)',
          transform: dragY ? `translateY(${dragY}px)` : undefined,
          transition: dragging.current ? 'none' : 'transform .34s cubic-bezier(0.22, 1.12, 0.36, 1)',
        }}
      >
        {/* грабер — свайп вниз закрывает шит (естественный для Telegram/iOS жест) */}
        <div
          onPointerDown={onDragStart}
          onPointerMove={onDragMove}
          onPointerUp={onDragEnd}
          onPointerCancel={onDragEnd}
          style={{ padding: '4px 0 12px', margin: '-4px 0 0', touchAction: 'none', cursor: 'grab' }}
        >
          <div style={{ width: 38, height: 4, borderRadius: 2, background: 'var(--line)', margin: '0 auto' }} />
        </div>
        {title && (
          <h3 id={titleId} className="display" style={{ margin: '0 0 12px', fontSize: 18, fontWeight: 600 }}>
            {title}
          </h3>
        )}
        {children}
      </div>
    </div>
  );
  // Шторка экрана — в корень документа: внутри блока с transform (анимация появления
  // вкладки карточки клиента) position: fixed считался от этого блока, и шторку
  // перекрывали прилипшие вкладки
  return local && typeof document !== 'undefined' ? createPortal(sheet, document.body) : sheet;
}

/* ------------------------------- Full-screen Panel ------------------------------- */
export function Panel({
  open,
  onClose,
  title,
  subtitle,
  right,
  children,
  closeIcon = 'back',
  variant = 'overlay',
  footer,
}: {
  open: boolean;
  onClose: () => void;
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  right?: React.ReactNode;
  children: React.ReactNode;
  closeIcon?: IconName;
  /** 'tab' — та же панель как корневой экран вкладки: без стрелки «назад» и оверлея. */
  variant?: 'overlay' | 'tab';
  /** Полоса внизу панели, которая не прокручивается: главное действие всегда под пальцем
   *  («Готово» в «Итоге»). Прилипание sticky внутри прокрутки отступало на нижнее поле
   *  и показывало содержимое под полосой. */
  footer?: React.ReactNode;
}) {
  const isTab = variant === 'tab';
  // корневая вкладка не закрывается — флаг ухода относится к оверлею поверх неё
  const closing = useOverlay((s) => s.closing) && !isTab;
  // В Telegram — нативная кнопка «назад» закрывает панель вместо своей стрелки.
  // У корневой вкладки закрывать нечего, поэтому кнопку не трогаем.
  useEffect(() => {
    if (!open || isTab) return;
    backButton.show(onClose);
    // Esc с клавиатуры — как «назад»; открытая поверх шторка закрывается первой (preventDefault)
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.defaultPrevented) onClose(); };
    window.addEventListener('keydown', onKey);
    return () => { backButton.hide(); window.removeEventListener('keydown', onKey); };
  }, [open, onClose, isTab]);

  if (!open) return null;
  return (
    <div
      // panel-ov — панель поверх экрана: на компьютере она встаёт справа от бокового меню (desktop.css)
      className={isTab ? 'panel-tab' : 'panel-ov'}
      style={{
        position: isTab ? 'relative' : 'fixed',
        // Вкладка живёт внутри .app-frame, который уже центрован и ограничен 420px.
        // Своё `margin: 0 auto` здесь отключало растягивание флекс-элемента, и панель
        // раздувалась до max-content (сетка каталога уезжала за правый край экрана),
        // поэтому в режиме вкладки ширину берём от родителя, без своих полей.
        ...(isTab
          ? { minHeight: '100%', width: '100%', minWidth: 0 }
          : { top: 0, right: 0, bottom: 0, left: 0, maxWidth: 'var(--frame-w)', margin: '0 auto' }),
        zIndex: isTab ? undefined : 800,
        background: 'var(--bg)',
        display: 'flex',
        flexDirection: 'column',
        animation: isTab ? undefined : closing ? 'panel-out .2s var(--ease-in) forwards' : 'panel-in .3s var(--ease-out)',
        pointerEvents: closing ? 'none' : undefined,
      }}
    >
      {/* шапка — цвета фона, без блюра и линии (Монохром): блюр тормозил слабые телефоны, а
          нейтральное стекло на синеватом графите давало другой тон; детали — .panel-head в vozdukh.css */}
      <header
        className="panel-head"
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 10,
          padding: 'calc(14px + env(safe-area-inset-top, 0px)) var(--gutter, 14px) 10px',
          position: 'sticky',
          top: 0,
          zIndex: 2,
        }}
      >
        {!isTab && (
        <button
          onClick={onClose}
          aria-label="Закрыть"
          // цель 44 px (видимый крестик — тот же), поля съедает отрицательный отступ
          style={{ color: 'var(--text)', width: 44, height: 44, margin: -6, display: 'grid', placeItems: 'center' }}
        >
          <Icon name={closeIcon} size={22} strokeWidth={2} />
        </button>
        )}
        {/* без minWidth: 0 длинный заголовок на узком экране раздувал flex-элемент
            и наезжал на кнопку закрытия/right — классическая ловушка (см. HANDOFF) */}
        <div style={{ flex: 1, minWidth: 0 }}>
          <h2 className="display" style={{ margin: 0 }}>
            {title}
          </h2>
          {subtitle && <div style={{ fontSize: 13, color: 'var(--text-mute)' }}>{subtitle}</div>}
        </div>
        {right}
      </header>
      {/* снизу — с запасом на домашнюю полосу iPhone: голые 96/40 px без неё прятали последние
          строки под док (владелец 06.10: «плашка снизу мешает долистать до конца») */}
      <div className="screen" style={{ paddingBottom: footer ? 16 : isTab ? 'calc(96px + env(safe-area-inset-bottom, 0px))' : 'calc(40px + env(safe-area-inset-bottom, 0px))' }}>
        {children}
      </div>
      {footer && <div className="panel-footer">{footer}</div>}
    </div>
  );
}

/* ------------------------------- misc ------------------------------- */
export function SectionTitle({
  children,
  action,
  icon,
}: {
  children: React.ReactNode;
  action?: React.ReactNode;
  /** необязательная иконка слева — вместо эмодзи-префиксов в тексте заголовка */
  icon?: IconName;
}) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, margin: '22px 2px 10px' }}>
      <h2
        // обычные слова жирным, как «Неделя» и «Как ты сегодня?» на макете: мелкие
        // ЗАГЛАВНЫЕ подписи разбор Impeccable назвал приметой «ИИшного» вида.
        // Настоящий h2: диктор слышит структуру экрана (h1 экрана → h2 блока → h3 карточки)
        style={{
          margin: 0,
          display: 'inline-flex',
          alignItems: 'center',
          gap: 7,
          minWidth: 0,
          fontFamily: 'var(--font-display)',
          fontSize: 18,
          fontWeight: 650,
          lineHeight: 1.2,
          color: 'var(--text)',
        }}
      >
        {icon && <Icon name={icon} size={17} strokeWidth={2.1} />}
        {children}
      </h2>
      {action}
    </div>
  );
}

export function ProgressBar({ value, max, color = 'var(--text)' }: { value: number; max: number; color?: string }) {
  const mounted = useMountedFlag();
  const pct = mounted ? Math.max(0, Math.min(1, value / max)) * 100 : 0;
  return (
    <div style={{ height: 8, borderRadius: 4, background: 'var(--surface-2)', overflow: 'hidden' }}>
      {/* растёт масштабом, а не шириной: ширину анимировать — дёргать раскладку */}
      <div style={{ width: '100%', height: '100%', borderRadius: 4, background: color, transform: `scaleX(${pct / 100})`, transformOrigin: '0 50%', transition: 'transform .7s var(--ease-out)' }} />
    </div>
  );
}

/* ------------------------------- Skeleton ------------------------------- */
/** Плейсхолдер загрузки с бегущим бликом — вместо пустых экранов/ложных «нет данных». */
export function Skeleton({ width = '100%', height = 14, radius = 6, style }: { width?: number | string; height?: number; radius?: number; style?: React.CSSProperties }) {
  return (
    <div
      style={{
        width, height, borderRadius: radius,
        background: 'linear-gradient(90deg, var(--surface-2) 25%, var(--raised) 37%, var(--surface-2) 63%)',
        backgroundSize: '400% 100%',
        animation: 'shimmer 1.4s ease infinite',
        ...style,
      }}
    />
  );
}

/** Скелетон карточки-строки (аватар + две строки текста) — самый частый паттерн списков. */
export function SkeletonRow() {
  return (
    <Card style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
      <Skeleton width={44} height={44} radius={13} />
      <div style={{ flex: 1 }}>
        <Skeleton width="55%" height={13} style={{ marginBottom: 7 }} />
        <Skeleton width="35%" height={10} />
      </div>
    </Card>
  );
}

/* ------------------------------- EmptyState ------------------------------- */
export function EmptyState({
  icon,
  title,
  description,
  action,
  photo,
}: {
  icon: IconName;
  title: string;
  description?: string;
  action?: React.ReactNode;
  /** фото «Живого зала» вместо значка (брендбук 14.10.2026: пустые места — люди, а не заглушка) */
  photo?: string;
}) {
  if (photo) {
    return (
      <Card style={{ padding: 0, overflow: 'hidden', textAlign: 'center', color: 'var(--text-mute)' }}>
        <img src={photo} alt="" className="empty-photo" />
        <div style={{ padding: '16px 22px 22px' }}>
          <div style={{ fontSize: 17, fontWeight: 650, color: 'var(--text)', marginBottom: description ? 6 : 0 }}>{title}</div>
          {description && <div style={{ fontSize: 14, lineHeight: 1.5 }}>{description}</div>}
          {action && <div style={{ marginTop: 14 }}>{action}</div>}
        </div>
      </Card>
    );
  }
  return (
    <Card style={{ textAlign: 'center', padding: 28, color: 'var(--text-mute)' }}>
      {/* иконка в мягком круге, а не голая эмодзи: пустой экран должен выглядеть
          частью интерфейса, а не заглушкой */}
      <div
        style={{
          width: 52,
          height: 52,
          margin: '0 auto 12px',
          borderRadius: 999,
          display: 'grid',
          placeItems: 'center',
          background: 'var(--surface-2)',
          border: '1px solid var(--line)',
          color: 'var(--text-dim)',
        }}
      >
        <span className="float-soft" style={{ display: 'grid', placeItems: 'center' }}>
          <Icon name={icon} size={24} />
        </span>
      </div>
      <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--text)', marginBottom: description ? 4 : 0 }}>{title}</div>
      {description && <div style={{ fontSize: 14, lineHeight: 1.5 }}>{description}</div>}
      {action && <div style={{ marginTop: 14 }}>{action}</div>}
    </Card>
  );
}

/* ------------------------------ MoreButton ------------------------------- */
/**
 * «Показать все», «Ещё 3», «Свернуть» — одной формой: белая таблетка с контуром и стрелкой.
 * Раньше это был серый текст без рамки, и он не читался как кнопка (владелец 13.10.2026:
 * «не выглядит как кнопка, на которую нажать можно… так с любыми кнопками»).
 * open — для сворачиваемых блоков: стрелка смотрит вверх, когда раскрыто.
 */
export function MoreButton({ children, onClick, open, full, style, 'aria-label': ariaLabel }: {
  children: React.ReactNode;
  onClick: () => void;
  open?: boolean;
  /** во всю ширину блока (в шторках и панелях) */
  full?: boolean;
  style?: React.CSSProperties;
  'aria-label'?: string;
}) {
  return (
    <button
      type="button"
      className={full ? 'btn-more full' : 'btn-more'}
      aria-expanded={open}
      aria-label={ariaLabel}
      onClick={() => { haptics.selection(); onClick(); }}
      style={style}
    >
      {children}
      <Icon name="chevron" size={15} strokeWidth={2.4} style={{ transform: open ? 'rotate(-90deg)' : 'rotate(90deg)', transition: 'transform .18s ease' }} />
    </button>
  );
}

/* ------------------------------- LoadError ------------------------------- */
/**
 * Данные не загрузились. Это не «пусто»: человеку нельзя показывать «Пока нет клиентов»
 * или «Программы ещё нет», когда на самом деле не ответил сервер. Говорим, что случилось,
 * и даём «Повторить» — одна и та же карточка на всех экранах.
 */
export function LoadError({
  error,
  what,
  onRetry,
  compact,
}: {
  error?: unknown;
  /** что не загрузилось, в винительном падеже: «клиентов», «программу» */
  what: string;
  onRetry?: () => void;
  /** внутри шторки: без карточки и круга, одной строкой с кнопкой */
  compact?: boolean;
}) {
  const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
  const network = offline || isNetworkError(error);
  const title = offline ? 'Нет интернета' : network ? 'Сервер не отвечает' : `Не удалось загрузить ${what}`;
  const description = offline
    ? inClientVoice('Проверьте сеть или включите VPN — и нажмите «Повторить».')
    : network
      ? inClientVoice('Так бывает при слабой сети. Ничего не потерялось — повторите через несколько секунд.')
      : errorText(error, 'Попробуйте ещё раз. Если не поможет — закройте и откройте приложение заново.');
  const retry = onRetry && (
    <Button variant="surface" onClick={onRetry} style={compact ? { minHeight: 40, padding: '8px 16px', flexShrink: 0 } : undefined}>
      <Icon name="refresh" size={16} />
      Повторить
    </Button>
  );
  if (compact) {
    return (
      <div role="alert" style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '10px 2px' }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--text)' }}>{title}</div>
          <div style={{ fontSize: 14, lineHeight: 1.45, color: 'var(--text-mute)', marginTop: 2 }}>{description}</div>
        </div>
        {retry}
      </div>
    );
  }
  return (
    <div role="alert">
      <Card style={{ textAlign: 'center', padding: 28, color: 'var(--text-mute)' }}>
        <div
          style={{
            width: 52,
            height: 52,
            margin: '0 auto 12px',
            borderRadius: 999,
            display: 'grid',
            placeItems: 'center',
            background: 'var(--surface-2)',
            border: '1px solid var(--line)',
            color: 'var(--partial)',
          }}
        >
          <Icon name="warning" size={24} />
        </div>
        <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--text)', marginBottom: 4 }}>{title}</div>
        <div style={{ fontSize: 14, lineHeight: 1.5 }}>{description}</div>
        {retry && <div style={{ marginTop: 14 }}>{retry}</div>}
      </Card>
    </div>
  );
}

/* ------------------------------ SearchField ------------------------------ */
/** Поле поиска с иконкой внутри — один вид в клиентах, каталоге и панелях. */
export function SearchField({
  value,
  onChange,
  placeholder,
  style,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
  style?: React.CSSProperties;
}) {
  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 9,
        height: 46,
        borderRadius: 'var(--r-md)',
        padding: '0 13px',
        background: 'var(--surface)',
        border: '1px solid var(--line-2)',
        boxShadow: 'var(--card-shadow)',
        ...style,
      }}
    >
      <Icon name="search" size={17} color="var(--text-mute)" />
      <input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        style={{ flex: 1, minWidth: 0, height: '100%', background: 'none', border: 'none', fontSize: 14, outline: 'none' }}
      />
    </div>
  );
}

/* -------------------------------- ScrollRow ------------------------------- */
/**
 * Горизонтальный ряд (чипы, дни, время) с затуханием у правого края: без него
 * ряд просто обрывался по границе экрана и выглядел обрезанным, а не прокручиваемым.
 */
export function ScrollRow({
  children,
  gap = 7,
  fadeTo = 'var(--bg)',
  style,
}: {
  children: React.ReactNode;
  gap?: number;
  /** цвет, в который уходит затухание — под фон того контейнера, где стоит ряд */
  fadeTo?: string;
  style?: React.CSSProperties;
}) {
  return (
    <div style={{ position: 'relative', ...style }}>
      <div style={{ display: 'flex', gap, overflowX: 'auto', paddingBottom: 4, scrollPaddingInline: 14 }}>{children}</div>
      <span
        aria-hidden
        style={{
          position: 'absolute',
          top: 0,
          bottom: 4,
          right: -2,
          width: 26,
          pointerEvents: 'none',
          background: `linear-gradient(to right, transparent, ${fadeTo})`,
        }}
      />
    </div>
  );
}

/* ------------------------------- TextField ------------------------------- */
/** Единый стиль текстового поля — вместо разномастных inputStyle-копий по панелям. */
export const textFieldStyle: React.CSSProperties = {
  width: '100%',
  padding: '11px 14px',
  borderRadius: 12,
  border: '1px solid var(--line)',
  background: 'var(--surface)',
  color: 'var(--text)',
  fontSize: 14,
  fontFamily: 'inherit',
};
export function TextField(props: React.InputHTMLAttributes<HTMLInputElement>) {
  const { style, ...rest } = props;
  return <input {...rest} style={{ ...textFieldStyle, ...style }} />;
}
export function TextArea(props: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  const { style, ...rest } = props;
  return <textarea {...rest} style={{ ...textFieldStyle, resize: 'vertical', minHeight: 74, ...style }} />;
}

/* ------------------------------- Список строк ------------------------------- */
/**
 * Контейнер-список: строки внутри одной поверхности, разделённые волосяной
 * линией. До этого каждый элемент был отдельной карточкой, и экран превращался
 * в стопку одинаковых прямоугольников — именно это читается как «наверстали
 * из компонентов», а не спроектировали. Список даёт ритм: одна поверхность,
 * внутри — плотные строки.
 */
export function ListCard({ children, style, className }: { children: React.ReactNode; style?: React.CSSProperties; className?: string }) {
  return (
    <div
      className={className}
      style={{
        // одна белая поверхность, как карточка: 16 px, без контура — отделена тенью и тоном
        background: 'var(--surface)',
        boxShadow: 'var(--card-shadow)',
        borderRadius: 16,
        overflow: 'hidden',
        ...style,
      }}
    >
      {children}
    </div>
  );
}

/** Строка списка: тап по всей строке, разделитель между соседями. */
export function ListRow({
  children,
  onClick,
  first,
  style,
  openLabel,
  selected,
}: {
  children: React.ReactNode;
  onClick?: () => void;
  /** Выбранная строка списка рядом с карточкой (компьютер: клиенты слева, карточка справа). */
  selected?: boolean;
  /** первая строка — без верхней линии */
  first?: boolean;
  style?: React.CSSProperties;
  /**
   * У строки внутри свои кнопки («Напомнить», «👏»)? Тогда сама строка — не кнопка
   * (кнопка в кнопке ломает диктор и клавиатуру), а «открыть» — отдельная скрытая кнопка
   * с этой подписью; пальцем строка нажимается целиком, как раньше.
   */
  openLabel?: string;
}) {
  const ownBackground = (style?.background as string | undefined) ?? 'transparent';
  // строка с действием — кнопка и для клавиатуры/диктора: роль, фокус, Enter/пробел (как у Card)
  const a11y = onClick && !openLabel
    ? {
        role: 'button' as const,
        tabIndex: 0,
        onKeyDown: (e: React.KeyboardEvent<HTMLDivElement>) => {
          if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return;
          e.preventDefault();
          onClick();
        },
      }
    : {};
  return (
    <div
      className={selected ? 'list-row is-selected' : 'list-row'}
      aria-current={selected ? 'true' : undefined}
      onClick={onClick ? () => { haptics.selection(); onClick(); } : undefined}
      {...a11y}
      style={{
        // опора для растянутых целей внутри строки (Switch stretch)
        position: 'relative',
        display: 'flex',
        alignItems: 'center',
        gap: 'var(--s-3)',
        padding: 'var(--s-3) var(--s-4)',
        borderTop: first ? 'none' : '1px solid var(--line-2)',
        cursor: onClick ? 'pointer' : 'default',
        transition: 'background .15s ease',
        ...style,
      }}
      /* Подсветка нажатия возвращает СВОЙ фон строки, а не 'transparent'.
         Раньше отпускание пальца затирало фон, заданный через style — строка
         с собственной заливкой (например, выбранный получатель рассылки) после
         первого же тапа становилась прозрачной и выглядела невыбранной. */
      onPointerDown={onClick ? (e) => (e.currentTarget.style.background = 'var(--surface-2)') : undefined}
      onPointerUp={onClick ? (e) => (e.currentTarget.style.background = ownBackground) : undefined}
      onPointerLeave={onClick ? (e) => (e.currentTarget.style.background = ownBackground) : undefined}
    >
      {onClick && openLabel && (
        <button
          type="button"
          className="row-open"
          aria-label={openLabel}
          onClick={(e) => { e.stopPropagation(); haptics.selection(); onClick(); }}
        />
      )}
      {children}
    </div>
  );
}

/* ------------------------------- Заголовок экрана ------------------------------- */
/** Крупный заголовок с подписью — один на экран, задаёт вертикальный ритм. */
export function ScreenTitle({ title, subtitle, right }: { title: string; subtitle?: React.ReactNode; right?: React.ReactNode }) {
  return (
    <div style={{ display: 'flex', alignItems: 'flex-start', gap: 'var(--s-3)', margin: '2px 0 var(--s-4)' }}>
      <div style={{ flex: 1, minWidth: 0 }}>
        <h1
          className="display"
          style={{ margin: 0, fontSize: 'var(--t-display)', fontWeight: 'var(--w-black)' as unknown as number, letterSpacing: 'var(--tr-tight)', lineHeight: 1.05 }}
        >
          {title}
        </h1>
        {subtitle && (
          <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)', marginTop: 6 }}>{subtitle}</div>
        )}
      </div>
      {right}
    </div>
  );
}
