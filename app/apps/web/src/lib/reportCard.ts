import type { WorkoutReport } from '@fit/shared';
import { APP_NAME } from '@fit/shared';
import { pluralRu } from '@fit/domain';
import heroPlatesWebp from '../../assets/plates/hero-plates.webp';
import heroPlatesPng from '../../assets/plates/hero-plates.png';

const W = 1080;
const MAX_H = 1500;
const STORY_H = 1920;
/** поле кадра и внутреннее поле карточек */
export const PAD = 48;
const IN = 56;

/**
 * Цвета мира для картинок в Telegram — светлая тема «Мела и грифа» с цветами блинов
 * (DESIGN.md, Plate Palette): меловой белый фон, белые карточки, тушь текста. Цвет —
 * по смыслу блина: карточка-шапка как карточка дня на главной (зелёная — сделано,
 * красная — главное), рекорды — жёлтым, рост — «готов» для текста.
 */
export const CARD = {
  chalk: '#f7f7f6',
  white: '#ffffff',
  well: '#f0f0ee',
  ink: '#171819',
  ink2: '#414446',
  ink3: '#626466',
  heroRed: '#d92827',
  heroGreen: '#1d7f46',
  good: '#1e6e31',
  tired: '#b32a22',
  yellowText: '#8a5b00',
  tintYellow: '#fdf4dc',
  tintGreen: '#e6f4eb',
} as const;
export const UI_FONT = 'Moderustic, system-ui, -apple-system, sans-serif';
const TITLE_FONT = "'Fira Sans Condensed', Moderustic, system-ui, sans-serif";

/** Высота карточки-шапки — как карточка дня на главной (около трети кадра). */
export const HERO_H = 600;

/** Разбивает строку на строки по ширине — Canvas не умеет переносить текст сам. */
export function splitLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const lines: string[] = [];
  let line = '';
  for (const word of text.split(' ')) {
    const test = line ? `${line} ${word}` : word;
    if (line && ctx.measureText(test).width > maxWidth) {
      lines.push(line);
      line = word;
    } else {
      line = test;
    }
  }
  if (line) lines.push(line);
  return lines;
}

/** Пишет текст с переносом по ширине; возвращает y под последней строкой. */
export function wrapText(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, maxWidth: number, lineHeight: number): number {
  let yy = y;
  for (const line of splitLines(ctx, text, maxWidth)) {
    ctx.fillText(line, x, yy);
    yy += lineHeight;
  }
  return yy;
}

/**
 * Шрифты мира для холста: canvas не ждёт @font-face сам и молча рисует системным.
 * Не успели за 3 с — рисуем системным, но картинку отдаём.
 */
export async function loadCardFonts(): Promise<void> {
  if (typeof document === 'undefined' || !('fonts' in document)) return;
  const all = Promise.all([
    document.fonts.load(`900 120px 'Fira Sans Condensed'`, 'ВЕРХ ТЕЛА'),
    document.fonts.load('800 84px Moderustic', 'Подходы 0123456789'),
    document.fonts.load('700 34px Moderustic', 'Личные рекорды'),
    document.fonts.load('500 28px Moderustic', 'подходы'),
  ]).catch(() => undefined);
  await Promise.race([all, new Promise((r) => setTimeout(r, 3000))]);
}

/** Блины на прозрачном фоне (свой файл приложения — холст не «пачкается»). Не загрузились за 5 с — без них. */
export function loadPlates(): Promise<HTMLImageElement | null> {
  const load = (src: string) => new Promise<HTMLImageElement | null>((resolve) => {
    const img = new Image();
    const timer = setTimeout(() => resolve(null), 5000);
    img.onload = () => { clearTimeout(timer); resolve(img); };
    img.onerror = () => { clearTimeout(timer); resolve(null); };
    img.src = src;
  });
  // webp чётче; старый webview без него — png того же кадра
  return load(heroPlatesWebp).then((img) => img ?? load(heroPlatesPng));
}

/** Прямоугольник со скруглением — своим путём: ctx.roundRect нет в старых webview. */
export function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

/** Белая карточка с мягкой тенью — как карточки на меловом белом (Elevation: «Карточка, светлая»). */
export function whiteCard(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r = 36) {
  ctx.save();
  ctx.shadowColor = 'rgba(23, 24, 25, 0.08)';
  ctx.shadowBlur = 36;
  ctx.shadowOffsetY = 12;
  roundRect(ctx, x, y, w, h, r);
  ctx.fillStyle = CARD.white;
  ctx.fill();
  ctx.restore();
}

/**
 * Карточка-шапка — как карточка дня на главной (Day Card): заливка блина со скруглением,
 * блины справа за краем с тенью. Пропорции — от главной: ширина карточки ≈ 93,7 cw,
 * блины высотой 82 % карточки, на 24 cw правее и 7 cw ниже края.
 */
export function drawHeroCard(ctx: CanvasRenderingContext2D, plates: HTMLImageElement | null, x: number, y: number, w: number, h: number, fill: string) {
  const cw = w / 93.7;
  ctx.save();
  roundRect(ctx, x, y, w, h, 56);
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.clip();
  if (plates) {
    const ph = h * 0.82;
    const pw = ph * (plates.naturalWidth / plates.naturalHeight);
    ctx.shadowColor = fill === CARD.heroRed ? 'rgba(40, 0, 0, 0.45)' : 'rgba(0, 0, 0, 0.35)';
    ctx.shadowBlur = cw * 4;
    ctx.shadowOffsetX = -cw * 2;
    ctx.shadowOffsetY = cw * 2;
    ctx.drawImage(plates, x + w + cw * 24 - pw, y + h + cw * 7 - ph, pw, ph);
  }
  ctx.restore();
}

/**
 * Текст карточки-шапки, прижатый к низу: подпись → название сжатым чёрным начертанием
 * прописными → строка деталей. Название держится левее блинов (66 % ширины); длинное
 * слово уменьшает весь заголовок, но не меньше 0,62. Сверху слева — знак приложения.
 */
export function drawHeroText(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, t: { kicker: string; title: string; meta?: string | null }) {
  const left = x + IN;
  const maxW = w * 0.66;
  ctx.fillStyle = '#fff';
  ctx.font = `800 36px ${UI_FONT}`;
  ctx.fillText(APP_NAME, left, y + IN + 30);

  let bottom = y + h - IN;
  if (t.meta) {
    ctx.font = `600 30px ${UI_FONT}`;
    ctx.fillStyle = 'rgba(255, 255, 255, 0.94)';
    ctx.fillText(fit(ctx, t.meta, w * 0.62), left, bottom);
    bottom -= 64;
  }
  const upper = t.title.toUpperCase();
  let size = 128;
  ctx.font = `900 ${size}px ${TITLE_FONT}`;
  const longest = Math.max(...upper.split(' ').map((word) => ctx.measureText(word).width));
  if (longest > maxW) {
    size = Math.round(size * Math.max(0.62, maxW / longest));
    ctx.font = `900 ${size}px ${TITLE_FONT}`;
  }
  const lines = splitLines(ctx, upper, maxW).slice(0, 3);
  const lh = size * 0.86;
  ctx.fillStyle = '#fff';
  lines.forEach((line, i) => ctx.fillText(line, left, bottom - (lines.length - 1 - i) * lh));
  const top = bottom - (lines.length - 1) * lh - size * 0.84;
  ctx.font = `700 30px ${UI_FONT}`;
  ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
  ctx.fillText(t.kicker, left, top - 22);
}

/** Знак набора иконок (сетка 24, штрих 1,75, скруглённые концы) — тот же рисунок, что в Icon.tsx. */
const ICON_PATHS = {
  trophy: ['M7.5 4.5h9v5a4.5 4.5 0 0 1-9 0z', 'M7.5 6H5a2.5 2.5 0 0 0 2.5 4.5M16.5 6H19a2.5 2.5 0 0 1-2.5 4.5', 'M12 14v3.5M8.5 20h7'],
  flame: ['M12 3.5s5 3.7 5 8.2a5 5 0 0 1-10 0c0-1.6.7-3 1.6-4.1.3 1.2 1 2 1.9 2.2C10.8 8 11.5 5.6 12 3.5z', 'M12 20.5a3 3 0 0 0 3-3c0-1.8-3-3.8-3-3.8s-3 2-3 3.8a3 3 0 0 0 3 3z'],
  star: ['M12 4l2.4 4.9 5.4.8-3.9 3.8.9 5.4-4.8-2.5-4.8 2.5.9-5.4-3.9-3.8 5.4-.8z'],
} as const;

/** Значок в круге подложки — как цветной значок в круге на главной. */
export function iconBadge(ctx: CanvasRenderingContext2D, name: keyof typeof ICON_PATHS, cx: number, cy: number, d: number, tint: string, color: string) {
  ctx.beginPath();
  ctx.arc(cx, cy, d / 2, 0, Math.PI * 2);
  ctx.fillStyle = tint;
  ctx.fill();
  if (typeof Path2D === 'undefined') return;
  const s = (d * 0.56) / 24;
  ctx.save();
  ctx.translate(cx - 12 * s, cy - 12 * s);
  ctx.scale(s, s);
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.9;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const p of ICON_PATHS[name]) ctx.stroke(new Path2D(p));
  ctx.restore();
}

/** Строка, обрезанная многоточием по ширине. */
export function fit(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let t = text;
  while (t.length > 1 && ctx.measureText(`${t}…`).width > maxWidth) t = t.slice(0, -1);
  return `${t.trimEnd()}…`;
}

/** Холст точной высоты с меловым фоном; для истории — тот же кадр по центру 9:16. */
export function finishCanvas(content: HTMLCanvasElement, height: number, story = false): Promise<Blob> {
  const out = document.createElement('canvas');
  out.width = W;
  out.height = story ? STORY_H : height;
  const o = out.getContext('2d');
  if (!o) return Promise.reject(new Error('canvas 2d context unavailable'));
  o.fillStyle = CARD.chalk;
  o.fillRect(0, 0, out.width, out.height);
  o.drawImage(content, 0, 0, W, height, 0, story ? Math.max(0, (STORY_H - height) / 2) : 0, W, height);
  return new Promise((resolve, reject) => {
    // toBlob бросает (а не зовёт колбэк), если холст «испачкан» чужой картинкой
    try {
      out.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('canvas toBlob failed'))), 'image/png');
    } catch (e) {
      reject(e);
    }
  });
}

const comma = (n: number) => String(n).replace('.', ',');

/**
 * Рисует открытку-итог тренировки на офскрин-канвасе — для отправки в Telegram
 * (item Ф4.4.7). Облик — как «Сегодня сделано» на главной: зелёная карточка с блинами,
 * под ней цифры тушью на белых карточках, рекорды — жёлтым («рекорды»). Высота — по
 * содержимому (пустого мелового низа нет); для истории — тот же кадр по центру 9:16.
 */
export async function renderReportCard(report: WorkoutReport, opts: { story?: boolean } = {}): Promise<Blob> {
  const [plates] = await Promise.all([loadPlates(), loadCardFonts()]);
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = MAX_H;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('canvas 2d context unavailable');
  const inner = W - PAD * 2;

  const date = new Date().toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' });
  const streak = report.streakWeeks > 1 ? `${report.streakWeeks} ${pluralRu(report.streakWeeks, 'неделя', 'недели', 'недель').replace(/^\S+ /, '')} подряд` : null;
  const heroH = report.prs.length > 0 ? 560 : HERO_H;
  drawHeroCard(ctx, plates, PAD, PAD, inner, heroH, CARD.heroGreen);
  drawHeroText(ctx, PAD, PAD, inner, heroH, { kicker: 'Тренировка сделана', title: report.title, meta: [date, streak].filter(Boolean).join(' · ') });

  const kpis: [string, string][] = [
    [`${report.doneSets}/${report.totalSets}`, 'подходы'],
    report.tonnageKg >= 1000
      ? [comma(Math.round(report.tonnageKg / 100) / 10), 'т тоннаж']
      : [`${Math.round(report.tonnageKg)}`, 'кг тоннаж'],
  ];
  if (report.durationMinutes != null) kpis.push([`${report.durationMinutes}`, pluralRu(report.durationMinutes, 'минута', 'минуты', 'минут').replace(/^\S+ /, '')]);
  if (report.calories != null) kpis.push([`~${report.calories}`, 'ккал']);

  // цифры — плитками по две в ряд (при трёх — в ряд по три)
  const cols = kpis.length === 3 ? 3 : 2;
  const gap = 24;
  const tileW = (inner - gap * (cols - 1)) / cols;
  const tileH = 168;
  let y = PAD + heroH + gap;
  kpis.forEach(([val, label], i) => {
    const x = PAD + (i % cols) * (tileW + gap);
    const ty = y + Math.floor(i / cols) * (tileH + gap);
    whiteCard(ctx, x, ty, tileW, tileH);
    ctx.fillStyle = CARD.ink;
    ctx.font = `800 ${cols === 3 ? 68 : 76}px ${UI_FONT}`;
    ctx.fillText(val, x + 40, ty + 92);
    ctx.fillStyle = CARD.ink2;
    ctx.font = `500 28px ${UI_FONT}`;
    ctx.fillText(label, x + 40, ty + 134);
  });
  y += Math.ceil(kpis.length / cols) * (tileH + gap);

  if (report.prs.length > 0) {
    // высоту карточки рекордов узнаём, только разложив строки
    ctx.font = `500 30px ${UI_FONT}`;
    const rows = report.prs.slice(0, 4).map((pr) => splitLines(ctx, `${pr.exercise} — ${comma(pr.e1rm)} кг на раз`, inner - IN * 2));
    const cardH = IN + 64 + 24 + rows.reduce((s, r) => s + r.length * 42 + 8, 0) + IN - 24;
    whiteCard(ctx, PAD, y, inner, cardH);
    iconBadge(ctx, 'trophy', PAD + IN + 32, y + IN + 32, 64, CARD.tintYellow, CARD.yellowText);
    ctx.fillStyle = CARD.ink;
    ctx.font = `800 34px ${UI_FONT}`;
    ctx.fillText(report.prs.length === 1 ? 'Личный рекорд' : `Личные рекорды · ${report.prs.length}`, PAD + IN + 88, y + IN + 44);
    let ry = y + IN + 64 + 24 + 30;
    ctx.font = `500 30px ${UI_FONT}`;
    ctx.fillStyle = CARD.ink2;
    for (const lines of rows) {
      for (const line of lines) { ctx.fillText(line, PAD + IN, ry); ry += 42; }
      ry += 8;
    }
    y += cardH + gap;
  }

  const height = Math.min(MAX_H, y - gap + PAD);
  return finishCanvas(canvas, height, opts.story);
}
