import type { WorkoutReport } from '@fit/shared';
import { APP_NAME } from '@fit/shared';
import { pluralRu } from '@fit/domain';
import heroPlateWebp from '../../assets/plates/hero-plate.webp';
import heroPlatePng from '../../assets/plates/hero-plate.png';

const W = 1080;
const H = 1350;
const PAD = 72;

/**
 * Цвета «Мела и грифа» для картинок в Telegram: чёрное железо, мел и тона графитовой
 * темы (DESIGN.md). Салатовый «Вольт» и зелёный градиент старого облика ушли отсюда
 * вместе с ним. Красный блина — только у знака приложения, не украшением.
 */
export const CARD = {
  iron: '#171819',
  slate: '#1f2122',
  well: '#2a2a2d',
  chalk: '#f2f2f0',
  dim: '#c4c7c9',
  mute: '#9da1a5',
  ready: '#3fb673',
  tired: '#ff6f6b',
} as const;
export const UI_FONT = 'Moderustic, system-ui, -apple-system, sans-serif';
const TITLE_FONT = "'Fira Sans Condensed', Moderustic, system-ui, sans-serif";

/** Высота полосы грифа на картинке — как полоса тренировки дня на главной (около трети кадра). */
export const BAND_H = 560;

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
    document.fonts.load('500 28px Moderustic', 'подходы'),
  ]).catch(() => undefined);
  await Promise.race([all, new Promise((r) => setTimeout(r, 3000))]);
}

/** Плита грифа (свой файл приложения — холст не «пачкается»). Не загрузилась за 5 с — без неё. */
export function loadPlate(): Promise<HTMLImageElement | null> {
  const load = (src: string) => new Promise<HTMLImageElement | null>((resolve) => {
    const img = new Image();
    const timer = setTimeout(() => resolve(null), 5000);
    img.onload = () => { clearTimeout(timer); resolve(img); };
    img.onerror = () => { clearTimeout(timer); resolve(null); };
    img.src = src;
  });
  // webp легче; старый webview без него — png того же кадра
  return load(heroPlateWebp).then((img) => img ?? load(heroPlatePng));
}

/**
 * Полоса грифа: плита «обложкой», прижатая вправо (магнезия справа), и затемнение
 * слева направо, как у полосы на главной — колонка текста тёмная, пыль не над текстом.
 */
export function drawBarBand(ctx: CanvasRenderingContext2D, plate: HTMLImageElement | null, w: number, h: number) {
  ctx.fillStyle = CARD.slate;
  ctx.fillRect(0, 0, w, h);
  if (plate) {
    const scale = Math.max(w / plate.naturalWidth, h / plate.naturalHeight);
    const sw = w / scale;
    const sh = h / scale;
    ctx.drawImage(plate, plate.naturalWidth - sw, (plate.naturalHeight - sh) / 2, sw, sh, 0, 0, w, h);
  }
  const scrim = ctx.createLinearGradient(0, 0, w, 0);
  scrim.addColorStop(0, 'rgba(10, 11, 12, 0.8)');
  scrim.addColorStop(0.5, 'rgba(10, 11, 12, 0.66)');
  scrim.addColorStop(0.66, 'rgba(10, 11, 12, 0.5)');
  scrim.addColorStop(0.88, 'rgba(10, 11, 12, 0)');
  ctx.fillStyle = scrim;
  ctx.fillRect(0, 0, w, h);
}

/**
 * Заголовок на грифе — сжатым чёрным начертанием, прописными, мелом; последняя строка
 * стоит на `bottom`. Длинное слово уменьшает весь заголовок, но не меньше 0,62.
 */
export function drawBandTitle(ctx: CanvasRenderingContext2D, text: string, x: number, bottom: number, maxWidth: number) {
  const upper = text.toUpperCase();
  let size = 132;
  ctx.font = `900 ${size}px ${TITLE_FONT}`;
  const longest = Math.max(...upper.split(' ').map((word) => ctx.measureText(word).width));
  if (longest > maxWidth) {
    size = Math.round(size * Math.max(0.62, maxWidth / longest));
    ctx.font = `900 ${size}px ${TITLE_FONT}`;
  }
  const lines = splitLines(ctx, upper, maxWidth).slice(0, 3);
  const lh = size * 0.86;
  ctx.fillStyle = CARD.chalk;
  lines.forEach((line, i) => ctx.fillText(line, x, bottom - (lines.length - 1 - i) * lh));
}

const comma = (n: number) => String(n).replace('.', ',');

/**
 * Рисует открытку-итог тренировки на офскрин-канвасе — для отправки в Telegram
 * (item Ф4.4.7). Формат 4:5 — читается и в чате, и как сторис. Облик — как тренировка
 * дня на главной: название на грифе, цифры мелом на чёрном железе.
 */
export async function renderReportCard(report: WorkoutReport, opts: { story?: boolean } = {}): Promise<Blob> {
  const [plate] = await Promise.all([loadPlate(), loadCardFonts()]);
  // для истории Telegram — 9:16: та же открытка по центру высокого холста
  const HH = opts.story ? 1920 : H;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = HH;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('canvas 2d context unavailable');

  ctx.fillStyle = CARD.iron;
  ctx.fillRect(0, 0, W, HH);
  if (opts.story) ctx.translate(0, (HH - H) / 2);

  drawBarBand(ctx, plate, W, BAND_H);
  ctx.fillStyle = CARD.chalk;
  ctx.font = `700 38px ${UI_FONT}`;
  ctx.fillText(APP_NAME, PAD, 104);
  drawBandTitle(ctx, report.title, PAD, BAND_H - 76, W * 0.72);

  const kpis: [string, string][] = [
    [`${report.doneSets}/${report.totalSets}`, 'подходы'],
    [`${Math.round(report.tonnageKg)}`, 'кг тоннаж'],
  ];
  if (report.durationMinutes != null) kpis.push([`${report.durationMinutes}`, pluralRu(report.durationMinutes, 'минута', 'минуты', 'минут').replace(/^\S+ /, '')]);
  if (report.calories != null) kpis.push([`~${report.calories}`, 'ккал']);

  const kpiTop = BAND_H + 128;
  kpis.forEach(([val, label], i) => {
    const x = PAD + (i % 2) * ((W - PAD * 2) / 2);
    const yy = kpiTop + Math.floor(i / 2) * 160;
    ctx.fillStyle = CARD.chalk;
    ctx.font = `800 80px ${UI_FONT}`;
    ctx.fillText(val, x, yy);
    ctx.fillStyle = CARD.mute;
    ctx.font = `500 28px ${UI_FONT}`;
    ctx.fillText(label, x, yy + 42);
  });
  let y = kpiTop + Math.ceil(kpis.length / 2) * 160 + 24;

  if (report.prs.length > 0) {
    ctx.fillStyle = CARD.chalk;
    ctx.font = `700 34px ${UI_FONT}`;
    ctx.fillText(`Личные рекорды · ${report.prs.length}`, PAD, y);
    y += 52;
    ctx.font = `500 30px ${UI_FONT}`;
    for (const pr of report.prs.slice(0, 4)) {
      ctx.fillStyle = CARD.dim;
      y = wrapText(ctx, `${pr.exercise} — ${comma(pr.e1rm)} кг`, PAD, y, W - PAD * 2, 40);
    }
  }

  ctx.font = `500 26px ${UI_FONT}`;
  ctx.fillStyle = CARD.mute;
  const date = new Date().toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' });
  ctx.fillText(date, PAD, H - 64);
  if (report.streakWeeks > 1) {
    ctx.fillStyle = CARD.chalk;
    ctx.font = `700 30px ${UI_FONT}`;
    ctx.textAlign = 'right';
    ctx.fillText(`${report.streakWeeks} нед. подряд`, W - PAD, H - 64);
    ctx.textAlign = 'left';
  }

  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('canvas toBlob failed'))), 'image/png');
  });
}
