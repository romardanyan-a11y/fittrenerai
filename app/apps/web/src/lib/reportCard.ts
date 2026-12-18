import type { WorkoutReport } from '@fit/shared';
import { APP_NAME } from '@fit/shared';
import { pluralRu, reportPlannedSets, reportTimeBox } from '@fit/domain';
import heroPlatesWebp from '../../assets/plates/hero-plates.webp';
import heroPlatesPng from '../../assets/plates/hero-plates.png';

const W = 1080;
const MAX_H = 1900;
const STORY_H = 1920;
/** поле кадра и внутреннее поле карточек */
export const PAD = 48;
const IN = 56;

/**
 * Цвета картинок в Telegram — облик «Монохром» (DESIGN.md, 02.11.2026): ровный серый фон,
 * белые карточки, серые подложки, текст тушью. Шапка — тушью с блинами настоящих цветов
 * (единственное яркое место кадра). Цвет только по смыслу: зелёный — прирост, жёлтый —
 * рекорды, тон «устал» — спад. Красных и зелёных шапок больше нет.
 */
export const CARD = {
  /** фон кадра — как фон приложения (--bg светлой темы) */
  chalk: '#f1f1f0',
  white: '#ffffff',
  /** подложка (--surface-2) */
  well: '#e9e9e7',
  /** тушь (--text светлой темы) и заливка шапки */
  ink: '#15161a',
  ink2: '#3c3e44',
  ink3: '#5c5e65',
  /** шапка-карточка */
  hero: '#15161a',
  /** прирост — «готов» для текста на белом */
  good: '#1e7f45',
  tintGreen: '#e6f4eb',
  /** спад — тон «устал» */
  tired: '#b32a22',
  /** рекорды */
  record: '#f0b429',
  yellowText: '#8a5b00',
  tintYellow: '#fdf4dc',
} as const;
/** Onest — шрифт приложения; системный — только пока файл не доехал. */
export const UI_FONT = "Onest, system-ui, -apple-system, 'Segoe UI', sans-serif";

/** Шрифт холста: начертание и размер в пикселях. */
export const f = (weight: number, size: number) => `${weight} ${size}px ${UI_FONT}`;

/** Плотный трекинг заголовка, где холст умеет letterSpacing (Chrome, Safari 17+). */
export function setTracking(ctx: CanvasRenderingContext2D, px: number): void {
  try {
    (ctx as CanvasRenderingContext2D & { letterSpacing?: string }).letterSpacing = `${px}px`;
  } catch { /* старый webview — без трекинга */ }
}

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
  const sample = 'Верх тела Подходы 0123456789 Setly Личные рекорды';
  const all = Promise.all([
    document.fonts.load(`800 120px Onest`, sample),
    document.fonts.load(`700 84px Onest`, sample),
    document.fonts.load(`600 34px Onest`, sample),
    document.fonts.load(`500 28px Onest`, sample),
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
 * Карточка-шапка: тушь (графит) со скруглением, блины справа за краем с тенью. Пропорции —
 * от главной: ширина карточки ≈ 93,7 cw, блины высотой 82 % карточки, на 24 cw правее и
 * 7 cw ниже края. Блины — настоящих цветов: на этом кадре они единственное яркое.
 */
export function drawHeroCard(ctx: CanvasRenderingContext2D, plates: HTMLImageElement | null, x: number, y: number, w: number, h: number, fill: string = CARD.hero) {
  const cw = w / 93.7;
  ctx.save();
  roundRect(ctx, x, y, w, h, 56);
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.clip();
  if (plates) {
    const ph = h * 0.82;
    const pw = ph * (plates.naturalWidth / plates.naturalHeight);
    ctx.shadowColor = 'rgba(0, 0, 0, 0.5)';
    ctx.shadowBlur = cw * 4;
    ctx.shadowOffsetX = -cw * 2;
    ctx.shadowOffsetY = cw * 2;
    ctx.drawImage(plates, x + w + cw * 24 - pw, y + h + cw * 7 - ph, pw, ph);
  }
  ctx.restore();
}

/**
 * Текст карточки-шапки, прижатый к низу: подпись → название Onest 700 обычными словами →
 * строка деталей. Название держится левее блинов (56 % ширины); длинное слово уменьшает
 * весь заголовок, но не меньше 0,6. Сверху слева — знак приложения.
 */
export function drawHeroText(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, t: { kicker: string; title: string; meta?: string | null }) {
  const left = x + IN;
  // Onest шире прежнего сжатого начертания: колонка текста уже, чтобы не заходить на блины
  const maxW = w * 0.56;
  ctx.fillStyle = '#fff';
  ctx.font = f(650, 36);
  ctx.fillText(APP_NAME, left, y + IN + 30);

  let bottom = y + h - IN;
  if (t.meta) {
    ctx.font = f(500, 30);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.72)';
    ctx.fillText(fit(ctx, t.meta, w * 0.56), left, bottom);
    bottom -= 64;
  }
  const title = t.title.trim();
  // длинное название уменьшаем целиком, пока не уложится в три строки; не помогло — многоточие
  let size = 112;
  let lines: string[] = [];
  for (;;) {
    ctx.font = f(700, size);
    setTracking(ctx, -size * 0.025);
    const longest = Math.max(...title.split(' ').map((word) => ctx.measureText(word).width));
    lines = splitLines(ctx, title, maxW);
    // подпись над названием не должна наезжать на знак приложения
    const kickerTop = bottom - (Math.min(lines.length, 3) - 1) * size * 1.02 - size * 0.74 - 22 - 26;
    if ((longest <= maxW && lines.length <= 3 && kickerTop > y + IN + 30 + 14) || size <= 56) break;
    size -= 4;
  }
  if (lines.length > 3) {
    lines = lines.slice(0, 3);
    lines[2] = fit(ctx, `${lines[2]}…`, maxW);
  }
  lines = lines.map((line) => fit(ctx, line, maxW));
  const lh = size * 1.02;
  ctx.fillStyle = '#fff';
  lines.forEach((line, i) => ctx.fillText(line, left, bottom - (lines.length - 1 - i) * lh));
  setTracking(ctx, 0);
  const top = bottom - (lines.length - 1) * lh - size * 0.74;
  ctx.font = f(600, 30);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.72)';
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
 * Отпечаток на холсте: те же столбики, что в «Итоге». Столбик держится не тоньше 4 px, а зазоры
 * ужимаются: 60 подходов всё равно должны влезть в ширину карточки.
 */
export function drawWorkoutPrint(ctx: CanvasRenderingContext2D, print: NonNullable<WorkoutReport['print']>, x: number, y: number, w: number, h: number) {
  const bars = print.bars;
  if (!bars.length) return;
  const breaks = bars.filter((b, i) => i > 0 && bars[i - 1]!.exercise !== b.exercise).length;
  const dense = bars.length > 28;
  const gap = dense ? 4 : 8;
  const extra = dense ? 8 : 18;
  const room = w - gap * (bars.length - 1) - extra * breaks;
  const barW = Math.min(80, Math.max(4, room / bars.length));
  let cx = x;
  bars.forEach((b, i) => {
    if (i > 0 && bars[i - 1]!.exercise !== b.exercise) cx += extra;
    const bh = Math.max(8, b.h * h);
    roundRect(ctx, cx, y + h - bh, barW, bh, Math.min(8, barW / 2));
    ctx.fillStyle = b.record ? CARD.record : CARD.ink;
    ctx.fill();
    cx += barW + gap;
  });
}

/**
 * Рисует открытку-итог тренировки на офскрин-канвасе — для отправки в Telegram
 * (item Ф4.4.7). Облик «Монохром»: шапка тушью с блинами, под ней цифры
 * тушью на белых карточках, рекорды — жёлтым («рекорды»). Высота — по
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
  const hasPrint = !!report.print?.bars.length;
  // отпечаток — главное на открытке: шапка уступает ему место
  const heroH = hasPrint ? 440 : report.prs.length > 0 ? 560 : HERO_H;
  drawHeroCard(ctx, plates, PAD, PAD, inner, heroH);
  drawHeroText(ctx, PAD, PAD, inner, heroH, { kicker: 'Тренировка сделана', title: report.title, meta: [date, streak].filter(Boolean).join(' · ') });

  const kpis: [string, string][] = [
    // после «Мало времени» — из полного плана, как в «Итоге»
    [`${report.doneSets}/${reportPlannedSets(report)}`, reportTimeBox(report) ? 'подходы · сжата' : 'подходы'],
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
  if (hasPrint) {
    const printH = 260;
    const cardH = printH + 92 + (report.prs.length ? 44 : 0) + IN;
    whiteCard(ctx, PAD, y, inner, cardH);
    ctx.fillStyle = CARD.ink2;
    ctx.font = f(600, 30);
    ctx.fillText('Отпечаток тренировки', PAD + IN, y + 68);
    drawWorkoutPrint(ctx, report.print!, PAD + IN, y + 92, inner - IN * 2, printH);
    if (report.prs.length) {
      ctx.fillStyle = CARD.ink3;
      ctx.font = f(500, 26);
      ctx.fillText('Жёлтый столбик — рекорд', PAD + IN, y + 92 + printH + 44);
    }
    y += cardH + gap;
  }
  kpis.forEach(([val, label], i) => {
    const x = PAD + (i % cols) * (tileW + gap);
    const ty = y + Math.floor(i / cols) * (tileH + gap);
    whiteCard(ctx, x, ty, tileW, tileH);
    ctx.fillStyle = CARD.ink;
    ctx.font = f(700, cols === 3 ? 68 : 76);
    setTracking(ctx, -2);
    ctx.fillText(val, x + 40, ty + 92);
    setTracking(ctx, 0);
    ctx.fillStyle = CARD.ink2;
    ctx.font = f(500, 28);
    ctx.fillText(label, x + 40, ty + 134);
  });
  y += Math.ceil(kpis.length / cols) * (tileH + gap);

  if (report.prs.length > 0) {
    // высоту карточки рекордов узнаём, только разложив строки
    ctx.font = f(500, 30);
    const rows = report.prs.slice(0, hasPrint ? 3 : 4).map((pr) => splitLines(ctx, `${pr.exercise} — ${comma(pr.e1rm)} кг на раз`, inner - IN * 2));
    const cardH = IN + 64 + 24 + rows.reduce((s, r) => s + r.length * 42 + 8, 0) + IN - 24;
    whiteCard(ctx, PAD, y, inner, cardH);
    iconBadge(ctx, 'trophy', PAD + IN + 32, y + IN + 32, 64, CARD.tintYellow, CARD.yellowText);
    ctx.fillStyle = CARD.ink;
    ctx.font = f(650, 34);
    ctx.fillText(report.prs.length === 1 ? 'Личный рекорд' : `Личные рекорды · ${report.prs.length}`, PAD + IN + 88, y + IN + 44);
    let ry = y + IN + 64 + 24 + 30;
    ctx.font = f(500, 30);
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

/**
 * Прозрачный стикер для сторис и Reels (PNG с альфа-каналом — как у Strava).
 * Накладывается поверх фото или видео из зала в Instagram Stories / Telegram / CapCut.
 */
export async function renderStickerCard(
  report: WorkoutReport,
  opts: { tone?: 'light' | 'dark' } = {},
): Promise<Blob> {
  await loadCardFonts();
  const light = opts.tone !== 'dark';
  const fg = light ? '#ffffff' : '#15161a';
  const fgSoft = light ? 'rgba(255, 255, 255, 0.78)' : 'rgba(21, 22, 26, 0.68)';
  const fgBar = light ? 'rgba(255, 255, 255, 0.92)' : 'rgba(21, 22, 26, 0.9)';
  const accent = '#f0b429';
  const sw = 1080;
  const pad = 64;
  const inner = sw - pad * 2;

  const hasPrint = !!report.print?.bars.length;
  const hasPr = report.prs.length > 0;
  const sh = 320 + (hasPrint ? 210 : 0) + (hasPr ? 84 : 0) + 70;

  const canvas = document.createElement('canvas');
  canvas.width = sw;
  canvas.height = sh;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('canvas 2d context unavailable');

  // Прозрачный фон — без fillRect!
  if (light) {
    ctx.shadowColor = 'rgba(0, 0, 0, 0.38)';
    ctx.shadowBlur = 16;
    ctx.shadowOffsetY = 3;
  }

  let y = 78;
  // Заголовок и название тренировки
  ctx.fillStyle = fgSoft;
  ctx.font = f(700, 26);
  const date = new Date().toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' }).toUpperCase();
  ctx.fillText(`${report.title.toUpperCase()} · ${date}`, pad, y);

  y += 96;
  // 3 главные цифры в ряд
  const metrics: [string, string][] = [
    report.tonnageKg >= 1000
      ? [`${comma(Math.round(report.tonnageKg / 100) / 10)} т`, 'тоннаж']
      : [`${Math.round(report.tonnageKg)} кг`, 'тоннаж'],
    [`${report.doneSets}/${reportPlannedSets(report)}`, 'подходы'],
    report.durationMinutes != null
      ? [`${report.durationMinutes} мин`, 'время']
      : [`${report.streakWeeks > 1 ? `${report.streakWeeks} нед` : 'готово'}`, report.streakWeeks > 1 ? 'серия' : 'статус'],
  ];
  const colW = inner / metrics.length;
  metrics.forEach(([val, lbl], i) => {
    const x = pad + i * colW;
    ctx.fillStyle = fg;
    ctx.font = f(800, 74);
    setTracking(ctx, -2);
    ctx.fillText(val, x, y);
    setTracking(ctx, 0);
    ctx.fillStyle = fgSoft;
    ctx.font = f(600, 28);
    ctx.fillText(lbl, x, y + 40);
  });

  y += 96;
  // Отпечаток тренировки прямо в воздухе
  if (hasPrint && report.print) {
    const bars = report.print.bars;
    const groups = bars.filter((b, i) => i > 0 && bars[i - 1]!.exercise !== b.exercise).length;
    const dense = bars.length > 28;
    const gap = dense ? 5 : 9;
    const groupGap = dense ? 10 : 20;
    const barW = Math.min(72, Math.max(5, (inner - gap * (bars.length - 1) - groupGap * groups) / bars.length));
    const maxH = 156;
    let cx = pad;
    bars.forEach((b, i) => {
      if (i > 0 && bars[i - 1]!.exercise !== b.exercise) cx += groupGap;
      const bh = Math.max(12, b.h * maxH);
      roundRect(ctx, cx, y + maxH - bh, barW, bh, Math.min(9, barW / 2));
      ctx.fillStyle = b.record ? accent : fgBar;
      ctx.fill();
      cx += barW + gap;
    });
    y += maxH + 46;
  }

  // Главный рекорд
  if (hasPr) {
    const topPr = report.prs[0]!;
    ctx.fillStyle = accent;
    ctx.font = f(700, 34);
    ctx.fillText(`★ РЕКОРД · ${topPr.exercise} — ${comma(topPr.e1rm)} кг на раз`, pad, y + 18);
    y += 74;
  }

  // Подпись Setly
  ctx.fillStyle = fgSoft;
  ctx.font = f(800, 28);
  setTracking(ctx, 3);
  ctx.fillText('SETLY', pad, y + 24);
  setTracking(ctx, 0);

  return new Promise<Blob>((resolve, reject) => {
    try {
      canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('sticker toBlob failed'))), 'image/png');
    } catch (e) {
      reject(e);
    }
  });
}
