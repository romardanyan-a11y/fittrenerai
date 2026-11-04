/**
 * «Что-то вылетает» (просьба владельца): частицы поверх экрана на холсте, без библиотек.
 * burst — горстка из точки касания (подход отмечен), rain — конфетти сверху (рекорд,
 * тренировка завершена). Холст не ловит касания и сам исчезает, когда частицы упали.
 * При «уменьшить движение» в системе — ничего не летит.
 */

interface P { x: number; y: number; vx: number; vy: number; r: number; rot: number; vr: number; color: string; life: number; shape: 0 | 1 }

/**
 * Палитра по смыслу (Монохром, 04.11.2026): «done» — сделано (зелёный и тушь), «record» — рекорд
 * и награда (жёлтый и тушь). Красного нет: он только у беды. Тушь берём из темы в момент запуска —
 * холст не понимает var(), а на графите тёмные частицы не видны.
 */
export type ParticleKind = 'done' | 'record';
function palette(kind: ParticleKind): string[] {
  let ink = '#15161a';
  let mute = '#8d9399';
  try {
    const css = getComputedStyle(document.documentElement);
    ink = css.getPropertyValue('--text').trim() || ink;
    mute = css.getPropertyValue('--text-mute').trim() || mute;
  } catch { /* без темы — светлые значения по умолчанию */ }
  return [kind === 'record' ? '#f0b429' : '#2e9e5b', ink, mute];
}
let canvas: HTMLCanvasElement | null = null;
let parts: P[] = [];
let raf = 0;

function reduced(): boolean {
  try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; }
}

function ensureCanvas(): CanvasRenderingContext2D | null {
  if (!canvas) {
    canvas = document.createElement('canvas');
    canvas.setAttribute('aria-hidden', 'true');
    Object.assign(canvas.style, { position: 'fixed', inset: '0', width: '100%', height: '100%', pointerEvents: 'none', zIndex: '2000' });
    document.body.appendChild(canvas);
  }
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = window.innerWidth, h = window.innerHeight;
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
  }
  const g = canvas.getContext('2d');
  g?.setTransform(dpr, 0, 0, dpr, 0, 0);
  return g;
}

function tick(): void {
  const g = ensureCanvas();
  if (!g || !canvas) return;
  g.clearRect(0, 0, window.innerWidth, window.innerHeight);
  parts = parts.filter((p) => p.life > 0 && p.y < window.innerHeight + 40);
  for (const p of parts) {
    p.vy += 0.18; // тяжесть
    p.vx *= 0.99;
    p.x += p.vx;
    p.y += p.vy;
    p.rot += p.vr;
    p.life -= 1;
    g.save();
    g.globalAlpha = Math.min(1, p.life / 30);
    g.translate(p.x, p.y);
    g.rotate(p.rot);
    g.fillStyle = p.color;
    if (p.shape === 0) g.fillRect(-p.r, -p.r / 2, p.r * 2, p.r);
    else { g.beginPath(); g.arc(0, 0, p.r * 0.7, 0, Math.PI * 2); g.fill(); }
    g.restore();
  }
  if (parts.length) raf = requestAnimationFrame(tick);
  else { raf = 0; canvas.remove(); canvas = null; }
}

function start(): void {
  if (!raf) raf = requestAnimationFrame(tick);
}

/** Горстка частиц из точки (x, y) — «вылетает» из нажатой кнопки. */
export function burst(x: number, y: number, count = 14, kind: ParticleKind = 'done'): void {
  if (reduced()) return;
  const colors = palette(kind);
  for (let i = 0; i < count; i++) {
    const a = -Math.PI / 2 + (Math.random() - 0.5) * Math.PI * 1.1;
    const v = 3 + Math.random() * 4.5;
    parts.push({
      x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, r: 2.5 + Math.random() * 3,
      rot: Math.random() * Math.PI, vr: (Math.random() - 0.5) * 0.3,
      color: colors[i % colors.length]!, life: 55 + Math.random() * 25, shape: Math.random() < 0.6 ? 0 : 1,
    });
  }
  start();
}

/** Конфетти сверху по всей ширине — завершённая тренировка (kind «done»), рекорд (kind «record»). */
export function rain(count = 110, kind: ParticleKind = 'done'): void {
  if (reduced()) return;
  const colors = palette(kind);
  const w = window.innerWidth;
  for (let i = 0; i < count; i++) {
    parts.push({
      x: Math.random() * w, y: -20 - Math.random() * 160, vx: (Math.random() - 0.5) * 2.5, vy: 1 + Math.random() * 3,
      r: 3 + Math.random() * 3.5, rot: Math.random() * Math.PI, vr: (Math.random() - 0.5) * 0.25,
      color: colors[i % colors.length]!, life: 160 + Math.random() * 60, shape: Math.random() < 0.7 ? 0 : 1,
    });
  }
  start();
}

/** Последняя точка касания — чтобы «вылетало» из той кнопки, которую нажали. */
let lastPointer: { x: number; y: number } | null = null;
if (typeof window !== 'undefined') {
  window.addEventListener('pointerdown', (e) => { lastPointer = { x: e.clientX, y: e.clientY }; }, { passive: true, capture: true });
}
export function burstAtPointer(count?: number, kind?: ParticleKind): void {
  const p = lastPointer ?? { x: window.innerWidth / 2, y: window.innerHeight * 0.7 };
  burst(p.x, p.y, count, kind);
}
