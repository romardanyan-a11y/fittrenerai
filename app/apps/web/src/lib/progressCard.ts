import { CARD, UI_FONT, PAD, loadPlates, loadCardFonts, drawHeroCard, drawHeroText, whiteCard, iconBadge, roundRect, fit, finishCanvas } from './reportCard.js';

/**
 * Картинка «Отчёт о прогрессе» для Telegram (Н3). Раньше экран просил тренера
 * «сделать скриншот карточки» — лишний шаг, обрезанные края и статус-бар телефона
 * на картинке. Теперь её рисует канвас, как открытку после тренировки
 * (lib/reportCard.ts), в том же облике: имя на красной карточке с блинами, как
 * тренировка дня на главной, ниже цифры тушью на белых карточках.
 *
 * Высота подстраивается под содержимое: у кого-то только вес,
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
const MAX_H = 2600;
const IN = 56;
const GAP = 24;
const FONT = UI_FONT;

export async function renderProgressCard(d: ProgressCardData): Promise<Blob> {
  const [[before, after], plate] = await Promise.all([
    d.photos
      ? Promise.all([loadImage(d.photos.before), d.photos.after ? loadImage(d.photos.after) : Promise.resolve(null)])
      : Promise.resolve([null, null] as const),
    loadPlates(),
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

function draw(d: ProgressCardData, before: HTMLImageElement | null, after: HTMLImageElement | null, plates: HTMLImageElement | null): Promise<Blob> {
  // Рисуем на высоком холсте, считая y, а потом переносим на холст точной высоты:
  // заранее высоту не узнать — строки переносятся.
  const content = document.createElement('canvas');
  content.width = W;
  content.height = MAX_H;
  const ctx = content.getContext('2d');
  if (!ctx) return Promise.reject(new Error('canvas 2d context unavailable'));
  const inner = W - PAD * 2;

  // шапка — красная карточка с блинами: «Отчёт о прогрессе», имя, цель · период
  const heroH = 520;
  drawHeroCard(ctx, plates, PAD, PAD, inner, heroH, CARD.heroRed);
  drawHeroText(ctx, PAD, PAD, inner, heroH, { kicker: 'Отчёт о прогрессе', title: d.name, meta: d.subtitle });
  let y = PAD + heroH + GAP;

  // вес: разница крупно (меньше — «готов», больше — «устал»), «было → стало» рядом
  if (d.weight) {
    const h = 'from' in d.weight ? 200 : 180;
    whiteCard(ctx, PAD, y, inner, h);
    ctx.fillStyle = CARD.ink2;
    ctx.font = `500 28px ${FONT}`;
    ctx.fillText('from' in d.weight ? 'Вес' : 'Текущий вес', PAD + IN, y + IN + 20);
    if ('from' in d.weight) {
      const delta = `${signed(d.weight.delta)} кг`;
      ctx.fillStyle = d.weight.delta <= 0 ? CARD.good : CARD.tired;
      ctx.font = `800 80px ${FONT}`;
      ctx.fillText(delta, PAD + IN, y + h - IN + 8);
      const dw = ctx.measureText(delta).width;
      ctx.fillStyle = CARD.ink2;
      ctx.font = `500 34px ${FONT}`;
      ctx.fillText(`${num(d.weight.from)} → ${num(d.weight.to)} кг`, PAD + IN + dw + 28, y + h - IN + 8);
    } else {
      ctx.fillStyle = CARD.ink;
      ctx.font = `800 64px ${FONT}`;
      ctx.fillText(`${num(d.weight.current)} кг`, PAD + IN, y + h - IN + 4);
    }
    y += h + GAP;
  }

  // обхваты — белыми таблетками, переносом на новую строку, если не влезли
  if (d.circumferences.length > 0) {
    const h = 72;
    let x = PAD;
    ctx.font = `700 30px ${FONT}`;
    for (const c of d.circumferences) {
      const text = `${c.label} ${signed(c.delta)} см`;
      const w = ctx.measureText(text).width + 56;
      if (x > PAD && x + w > W - PAD) { x = PAD; y += h + 16; }
      whiteCard(ctx, x, y, w, h, h / 2);
      ctx.fillStyle = c.delta <= 0 ? CARD.good : CARD.ink2;
      ctx.font = `700 30px ${FONT}`;
      ctx.fillText(text, x + 28, y + 47);
      x += w + 16;
    }
    y += h + GAP + 8;
  }

  // фото «до/после»
  if (before) {
    const boxW = after ? (inner - GAP) / 2 : inner;
    const boxH = after ? 600 : 660;
    drawCover(ctx, before, PAD, y, boxW, boxH, 'До');
    if (after) drawCover(ctx, after, PAD + boxW + GAP, y, boxW, boxH, 'После');
    y += boxH + GAP;
  }

  // рекорды — белой карточкой со значком кубка на жёлтом («рекорды»)
  if (d.records.length > 0) {
    const rows = d.records.slice(0, 5);
    const h = IN + 64 + 20 + rows.length * 54 + IN - 14;
    whiteCard(ctx, PAD, y, inner, h);
    iconBadge(ctx, 'trophy', PAD + IN + 32, y + IN + 32, 64, CARD.tintYellow, CARD.yellowText);
    ctx.fillStyle = CARD.ink;
    ctx.font = `800 34px ${FONT}`;
    ctx.fillText('Личные рекорды', PAD + IN + 88, y + IN + 44);
    let ry = y + IN + 64 + 20 + 34;
    for (const r of rows) {
      ctx.font = `800 32px ${FONT}`;
      const vw = ctx.measureText(r.value).width;
      ctx.fillStyle = CARD.ink;
      ctx.textAlign = 'right';
      ctx.fillText(r.value, W - PAD - IN, ry);
      ctx.textAlign = 'left';
      ctx.fillStyle = CARD.ink2;
      ctx.font = `500 30px ${FONT}`;
      ctx.fillText(fit(ctx, r.label, inner - IN * 2 - vw - 32), PAD + IN, ry);
      ry += 54;
    }
    y += h + GAP;
  }

  // достижения и дата — строкой внизу
  let foot = new Date().toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' });
  if (d.achievements > 0) foot = `Открыто достижений: ${d.achievements} · ${foot}`;
  y += 16;
  ctx.fillStyle = CARD.ink3;
  ctx.font = `500 28px ${FONT}`;
  ctx.fillText(foot, PAD + 8, y + 20);
  y += 20 + PAD + 8;

  return finishCanvas(content, Math.min(MAX_H, y));
}

/** Фото «обложкой» (обрезаем лишнее, не сплющиваем) со скруглением карточки, с подписью. */
function drawCover(ctx: CanvasRenderingContext2D, img: HTMLImageElement, x: number, y: number, w: number, h: number, label: string) {
  const scale = Math.max(w / img.naturalWidth, h / img.naturalHeight);
  const sw = w / scale;
  const sh = h / scale;
  ctx.save();
  roundRect(ctx, x, y, w, h, 36);
  ctx.clip();
  ctx.drawImage(img, (img.naturalWidth - sw) / 2, (img.naturalHeight - sh) / 2, sw, sh, x, y, w, h);
  ctx.restore();

  ctx.font = `700 28px ${FONT}`;
  // подпись — белой таблеткой с тушью: читается на любом фото
  const lw = ctx.measureText(label).width + 40;
  roundRect(ctx, x + 20, y + 20, lw, 52, 26);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
  ctx.fill();
  ctx.fillStyle = CARD.ink;
  ctx.fillText(label, x + 40, y + 56);
}

/** Дробное — с запятой (DESIGN.md, The Comma Rule). */
function num(n: number): string {
  return String(n).replace('.', ',');
}

/** Со знаком: «+1,5», «−2,5» (настоящий минус, а не дефис). */
function signed(n: number): string {
  return n > 0 ? `+${num(n)}` : n < 0 ? `−${num(-n)}` : '0';
}
