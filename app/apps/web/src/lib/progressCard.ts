import { CARD, UI_FONT, BAND_H, loadPlate, loadCardFonts, drawBarBand, drawBandTitle } from './reportCard.js';
import { APP_NAME } from '@fit/shared';

/**
 * Картинка «Отчёт о прогрессе» для Telegram (Н3). Раньше экран просил тренера
 * «сделать скриншот карточки» — лишний шаг, обрезанные края и статус-бар телефона
 * на картинке. Теперь её рисует канвас, как открытку после тренировки
 * (lib/reportCard.ts), в том же облике: имя на грифе, цифры мелом на чёрном железе.
 *
 * Высота подстраивается под содержимое (не меньше квадрата): у кого-то только вес,
 * у кого-то фото «до/после», пять рекордов и обхваты — в фиксированный кадр
 * это не влезает.
 */

export interface ProgressCardData {
  name: string;
  /** цель · период */
  subtitle: string | null;
  weight: { from: number; to: number; delta: number } | { current: number } | null;
  circumferences: { label: string; delta: number }[];
  /** адреса фото «до» и «после» — как для <img> */
  photos: { before: string; after: string | null } | null;
  records: { label: string; value: string }[];
  achievements: number;
}

const W = 1080;
const MIN_H = 1080;
const MAX_H = 2600;
const PAD = 64;
const FONT = UI_FONT;
const TEXT = CARD.chalk;
const DIM = CARD.dim;
const MUTE = CARD.mute;
const GOOD = CARD.ready;
const BAD = CARD.tired;
const TILE = CARD.well;

export async function renderProgressCard(d: ProgressCardData): Promise<Blob> {
  const [[before, after], plate] = await Promise.all([
    d.photos
      ? Promise.all([loadImage(d.photos.before), d.photos.after ? loadImage(d.photos.after) : Promise.resolve(null)])
      : Promise.resolve([null, null] as const),
    loadPlate(),
    loadCardFonts(),
  ]);
  try {
    return await draw(d, before, after, plate);
  } catch (e) {
    // фото с чужого адреса «пачкает» канвас, и toBlob бросает SecurityError —
    // лучше отправить карточку без фото, чем не отправить ничего
    if (before || after) return draw(d, null, null, plate);
    throw e;
  }
}

/** Картинка или null: не загрузилась за 8 секунд — рисуем без неё, а не ждём вечно. */
function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    const timer = setTimeout(() => resolve(null), 8000);
    img.onload = () => { clearTimeout(timer); resolve(img); };
    img.onerror = () => { clearTimeout(timer); resolve(null); };
    img.src = src;
  });
}

function draw(d: ProgressCardData, before: HTMLImageElement | null, after: HTMLImageElement | null, plate: HTMLImageElement | null): Promise<Blob> {
  // Содержимое рисуем на высоком прозрачном холсте, считая y, а потом переносим на
  // холст точной высоты с фоном: заранее высоту не узнать — строки переносятся.
  const content = document.createElement('canvas');
  content.width = W;
  content.height = MAX_H;
  const ctx = content.getContext('2d');
  if (!ctx) return Promise.reject(new Error('canvas 2d context unavailable'));
  const inner = W - PAD * 2;

  // шапка — полоса грифа (её рисуем на итоговом холсте, под этим): знак, подпись,
  // имя сжатым начертанием прописными и цель · период под ним
  ctx.fillStyle = TEXT;
  ctx.font = `700 38px ${FONT}`;
  ctx.fillText(APP_NAME, PAD, 104);
  ctx.fillStyle = DIM;
  ctx.font = `500 28px ${FONT}`;
  ctx.fillText('Отчёт о прогрессе', PAD, 146);
  drawBandTitle(ctx, d.name, PAD, d.subtitle ? BAND_H - 118 : BAND_H - 76, W * 0.72);
  if (d.subtitle) {
    ctx.fillStyle = DIM;
    ctx.font = `500 30px ${FONT}`;
    ctx.fillText(fit(ctx, d.subtitle, inner), PAD, BAND_H - 62);
  }
  let y = BAND_H + 100;

  // вес: разница крупно, «было → стало» рядом
  if (d.weight && 'from' in d.weight) {
    ctx.fillStyle = MUTE;
    ctx.font = `500 28px ${FONT}`;
    ctx.fillText('Вес', PAD, y);
    y += 92;
    const delta = `${signed(d.weight.delta)} кг`;
    ctx.fillStyle = d.weight.delta <= 0 ? GOOD : BAD;
    ctx.font = `800 88px ${FONT}`;
    ctx.fillText(delta, PAD, y);
    const dw = ctx.measureText(delta).width;
    ctx.fillStyle = DIM;
    ctx.font = `500 36px ${FONT}`;
    ctx.fillText(`${num(d.weight.from)} → ${num(d.weight.to)} кг`, PAD + dw + 28, y);
    y += 70;
  } else if (d.weight) {
    ctx.fillStyle = MUTE;
    ctx.font = `500 28px ${FONT}`;
    ctx.fillText('Текущий вес', PAD, y);
    y += 70;
    ctx.fillStyle = TEXT;
    ctx.font = `800 60px ${FONT}`;
    ctx.fillText(`${num(d.weight.current)} кг`, PAD, y);
    y += 96;
  }

  // обхваты — плашками, переносом на новую строку, если не влезли
  if (d.circumferences.length > 0) {
    const h = 64;
    let x = PAD;
    ctx.font = `700 30px ${FONT}`;
    for (const c of d.circumferences) {
      const text = `${c.label} ${signed(c.delta)} см`;
      const w = ctx.measureText(text).width + 48;
      if (x > PAD && x + w > W - PAD) { x = PAD; y += h + 14; }
      roundRect(ctx, x, y, w, h, 18);
      ctx.fillStyle = TILE;
      ctx.fill();
      ctx.fillStyle = c.delta <= 0 ? GOOD : DIM;
      ctx.fillText(text, x + 24, y + 43);
      x += w + 14;
    }
    y += h + 72;
  }

  // фото «до/после»
  if (before) {
    const gap = 24;
    const boxW = after ? (inner - gap) / 2 : inner;
    const boxH = after ? 580 : 640;
    drawCover(ctx, before, PAD, y, boxW, boxH, 'До');
    if (after) drawCover(ctx, after, PAD + boxW + gap, y, boxW, boxH, 'После');
    y += boxH + 60;
  }

  if (d.records.length > 0) {
    ctx.fillStyle = TEXT;
    ctx.font = `700 32px ${FONT}`;
    ctx.fillText('Личные рекорды', PAD, y);
    y += 56;
    for (const r of d.records.slice(0, 5)) {
      ctx.font = `700 32px ${FONT}`;
      const vw = ctx.measureText(r.value).width;
      ctx.fillStyle = TEXT;
      ctx.textAlign = 'right';
      ctx.fillText(r.value, W - PAD, y);
      ctx.textAlign = 'left';
      ctx.fillStyle = DIM;
      ctx.font = `400 30px ${FONT}`;
      ctx.fillText(fit(ctx, r.label, inner - vw - 32), PAD, y);
      y += 50;
    }
    y += 20;
  }

  if (d.achievements > 0) {
    ctx.fillStyle = MUTE;
    ctx.font = `500 30px ${FONT}`;
    ctx.fillText(`Открыто достижений: ${d.achievements}`, PAD, y);
    y += 50;
  }

  const H = Math.min(MAX_H, Math.max(MIN_H, y + 110));
  const out = document.createElement('canvas');
  out.width = W;
  out.height = H;
  const o = out.getContext('2d');
  if (!o) return Promise.reject(new Error('canvas 2d context unavailable'));
  o.fillStyle = CARD.iron;
  o.fillRect(0, 0, W, H);
  drawBarBand(o, plate, W, BAND_H);
  o.drawImage(content, 0, 0);

  o.fillStyle = MUTE;
  o.font = `400 24px ${FONT}`;
  o.fillText(new Date().toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' }), PAD, H - 60);

  return new Promise((resolve, reject) => {
    // toBlob бросает (а не зовёт колбэк), если холст «испачкан» чужой картинкой
    try {
      out.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('canvas toBlob failed'))), 'image/png');
    } catch (e) {
      reject(e);
    }
  });
}

/** Прямоугольник со скруглением — своим путём: ctx.roundRect нет в старых webview. */
function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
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

/** Фото «обложкой» (обрезаем лишнее, не сплющиваем) в скруглённой рамке, с подписью. */
function drawCover(ctx: CanvasRenderingContext2D, img: HTMLImageElement, x: number, y: number, w: number, h: number, label: string) {
  const scale = Math.max(w / img.naturalWidth, h / img.naturalHeight);
  const sw = w / scale;
  const sh = h / scale;
  ctx.save();
  roundRect(ctx, x, y, w, h, 24);
  ctx.clip();
  ctx.drawImage(img, (img.naturalWidth - sw) / 2, (img.naturalHeight - sh) / 2, sw, sh, x, y, w, h);
  ctx.restore();

  ctx.font = `700 28px ${FONT}`;
  const lw = ctx.measureText(label).width + 32;
  roundRect(ctx, x + 16, y + 16, lw, 48, 12);
  ctx.fillStyle = 'rgba(0,0,0,.6)';
  ctx.fill();
  ctx.fillStyle = TEXT;
  ctx.fillText(label, x + 32, y + 50);
}

/** Строка, обрезанная многоточием по ширине. */
function fit(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let t = text;
  while (t.length > 1 && ctx.measureText(`${t}…`).width > maxWidth) t = t.slice(0, -1);
  return `${t.trimEnd()}…`;
}

/** Дробное — с запятой (DESIGN.md, The Comma Rule). */
function num(n: number): string {
  return String(n).replace('.', ',');
}

/** Со знаком: «+1,5», «−2,5» (настоящий минус, а не дефис). */
function signed(n: number): string {
  return n > 0 ? `+${num(n)}` : n < 0 ? `−${num(-n)}` : '0';
}
