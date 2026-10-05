/**
 * «Что-то вылетает» (просьба владельца): частицы поверх экрана на холсте, без библиотек.
 * burst — горстка из точки касания (подход отмечен), rain — конфетти сверху (рекорд,
 * тренировка завершена). Холст не ловит касания и сам исчезает, когда частицы упали.
 * При «уменьшить движение» в системе — ничего не летит.
 */

interface P { x: number; y: number; vx: number; vy: number; r: number; rot: number; vr: number; color: string; life: number; shape: 0 | 1 }

// цвета мира «Мел и гриф» (красный блина, тушь, сталь, мел), как в «Итоге»: шесть
// разноцветных частиц были категорийным дефолтом (разбор Impeccable 05.10)
const COLORS = ['#d92827', '#171819', '#8d9399', '#cfd1d3', '#f2f2f0'];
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
export function burst(x: number, y: number, count = 14, colors = COLORS): void {
  if (reduced()) return;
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

/** Конфетти сверху по всей ширине — рекорд, завершённая тренировка. */
export function rain(count = 110): void {
  if (reduced()) return;
  const w = window.innerWidth;
  for (let i = 0; i < count; i++) {
    parts.push({
      x: Math.random() * w, y: -20 - Math.random() * 160, vx: (Math.random() - 0.5) * 2.5, vy: 1 + Math.random() * 3,
      r: 3 + Math.random() * 3.5, rot: Math.random() * Math.PI, vr: (Math.random() - 0.5) * 0.25,
      color: COLORS[i % COLORS.length]!, life: 160 + Math.random() * 60, shape: Math.random() < 0.7 ? 0 : 1,
    });
  }
  start();
}

/** Последняя точка касания — чтобы «вылетало» из той кнопки, которую нажали. */
let lastPointer: { x: number; y: number } | null = null;
if (typeof window !== 'undefined') {
  window.addEventListener('pointerdown', (e) => { lastPointer = { x: e.clientX, y: e.clientY }; }, { passive: true, capture: true });
}
export function burstAtPointer(count?: number): void {
  const p = lastPointer ?? { x: window.innerWidth / 2, y: window.innerHeight * 0.7 };
  burst(p.x, p.y, count);
}
