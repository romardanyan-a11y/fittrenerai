import type { WorkoutReport } from '@fit/shared';
import { APP_NAME } from '@fit/shared';
import { pluralRu } from '@fit/domain';

const W = 1080;
const H = 1350;

/** Разбивает строку на строки по ширине — Canvas не умеет переносить текст сам. */
export function wrapText(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, maxWidth: number, lineHeight: number): number {
  const words = text.split(' ');
  let line = '';
  let yy = y;
  for (const word of words) {
    const test = line ? `${line} ${word}` : word;
    if (line && ctx.measureText(test).width > maxWidth) {
      ctx.fillText(line, x, yy);
      line = word;
      yy += lineHeight;
    } else {
      line = test;
    }
  }
  if (line) { ctx.fillText(line, x, yy); yy += lineHeight; }
  return yy;
}

/**
 * Рисует открытку-итог тренировки на офскрин-канвасе — для отправки в Telegram
 * (item Ф4.4.7). Формат 4:5 — читается и в чате, и как сторис.
 */
export function renderReportCard(report: WorkoutReport, opts: { story?: boolean } = {}): Promise<Blob> {
  // для истории Telegram — 9:16: та же открытка по центру высокого холста
  const HH = opts.story ? 1920 : H;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = HH;
  const ctx = canvas.getContext('2d');
  if (!ctx) return Promise.reject(new Error('canvas 2d context unavailable'));

  const grad = ctx.createLinearGradient(0, 0, 0, HH);
  grad.addColorStop(0, '#12140f');
  grad.addColorStop(1, '#1c2018');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, HH);
  if (opts.story) ctx.translate(0, (HH - H) / 2);

  ctx.fillStyle = '#c8f135';
  ctx.font = '700 40px system-ui, -apple-system, sans-serif';
  ctx.fillText(APP_NAME, 64, 110);

  ctx.fillStyle = '#ffffff';
  ctx.font = '800 60px system-ui, -apple-system, sans-serif';
  let y = wrapText(ctx, report.title, 64, 210, W - 128, 68);

  y += 40;
  const kpis: [string, string][] = [
    [`${report.doneSets}/${report.totalSets}`, 'подходы'],
    [`${Math.round(report.tonnageKg)}`, 'кг тоннаж'],
  ];
  if (report.durationMinutes != null) kpis.push([`${report.durationMinutes}`, pluralRu(report.durationMinutes, 'минута', 'минуты', 'минут').replace(/^\S+ /, '')]);
  if (report.calories != null) kpis.push([`~${report.calories}`, 'ккал']);

  const kpiTop = y;
  kpis.forEach(([val, label], i) => {
    const col = i % 2;
    const row = Math.floor(i / 2);
    const x = 64 + col * ((W - 128) / 2);
    const yy = kpiTop + row * 150;
    ctx.fillStyle = '#c8f135';
    ctx.font = '800 68px system-ui, -apple-system, sans-serif';
    ctx.fillText(val, x, yy);
    ctx.fillStyle = '#9aa39a';
    ctx.font = '400 26px system-ui, -apple-system, sans-serif';
    ctx.fillText(label, x, yy + 38);
  });
  y = kpiTop + Math.ceil(kpis.length / 2) * 150 + 30;

  if (report.prs.length > 0) {
    ctx.fillStyle = '#c8f135';
    ctx.font = '700 30px system-ui, -apple-system, sans-serif';
    ctx.fillText(`🏆 Личные рекорды · ${report.prs.length}`, 64, y);
    y += 50;
    ctx.font = '500 28px system-ui, -apple-system, sans-serif';
    for (const pr of report.prs.slice(0, 5)) {
      ctx.fillStyle = '#ffffff';
      y = wrapText(ctx, `${pr.exercise} — e1RM ${pr.e1rm} кг`, 64, y, W - 128, 38);
    }
  }

  if (report.streakWeeks > 1) {
    ctx.fillStyle = '#ffb84d';
    ctx.font = '600 30px system-ui, -apple-system, sans-serif';
    ctx.fillText(`🔥 ${report.streakWeeks} нед. подряд`, 64, H - 130);
  }

  ctx.fillStyle = '#6b746b';
  ctx.font = '400 24px system-ui, -apple-system, sans-serif';
  const date = new Date().toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' });
  ctx.fillText(date, 64, H - 60);

  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('canvas toBlob failed'))), 'image/png');
  });
}
