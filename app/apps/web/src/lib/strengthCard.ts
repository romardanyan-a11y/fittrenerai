import { CARD, UI_FONT, PAD, loadPlates, loadCardFonts, drawHeroCard, drawHeroText, whiteCard, iconBadge, fit, finishCanvas } from './reportCard.js';

/**
 * Картинка «Силовые» — показать другу, сколько поднимаешь (владелец 15.10.2026: «хотел
 * скинуть другу свои силовые, но пришлось делать скриншоты экрана»). Тот же облик, что
 * открытка тренировки и отчёт о прогрессе: красная шапка с блинами, ниже цифры тушью на
 * белых карточках. Только настоящие цифры — оценки «около» на картинку не идут: другу
 * незачем показывать догадку.
 */
export interface StrengthCardData {
  name: string;
  /** «по тренировкам · 15 октября 2026» */
  subtitle: string | null;
  /** kg — максимум на раз; sub — «лучший подход 60 × 8 · +6 % за месяц» */
  lifts: { label: string; kg: number; sub?: string | null }[];
  /** рост за месяц: «Присед», +9 кг */
  gains: { label: string; kg: number }[];
}

const W = 1080;
const MAX_H = 2400;
const IN = 56;
const GAP = 24;
const FONT = UI_FONT;

export async function renderStrengthCard(d: StrengthCardData, opts: { story?: boolean } = {}): Promise<Blob> {
  const [plates] = await Promise.all([loadPlates(), loadCardFonts()]);
  const content = document.createElement('canvas');
  content.width = W;
  content.height = MAX_H;
  const ctx = content.getContext('2d');
  if (!ctx) throw new Error('canvas 2d context unavailable');
  const inner = W - PAD * 2;

  const heroH = 480;
  drawHeroCard(ctx, plates, PAD, PAD, inner, heroH, CARD.heroRed);
  drawHeroText(ctx, PAD, PAD, inner, heroH, { kicker: 'Силовые · максимум на раз', title: d.name, meta: d.subtitle });
  let y = PAD + heroH + GAP;

  // движения: название, уровень силы — слева; вес крупно справа
  if (d.lifts.length) {
    const rowH = 132;
    const h = IN * 2 + rowH * d.lifts.length - 24;
    whiteCard(ctx, PAD, y, inner, h);
    let ry = y + IN;
    d.lifts.forEach((l, i) => {
      if (i > 0) {
        ctx.fillStyle = 'rgba(23, 24, 25, 0.1)';
        ctx.fillRect(PAD + IN, ry - 22, inner - IN * 2, 2);
      }
      const val = `${num(l.kg)}`;
      ctx.font = `800 76px ${FONT}`;
      const vw = ctx.measureText(val).width;
      ctx.font = `700 34px ${FONT}`;
      const uw = ctx.measureText(' кг').width;
      ctx.textAlign = 'right';
      ctx.fillStyle = CARD.ink;
      ctx.font = `700 34px ${FONT}`;
      ctx.fillText(' кг', W - PAD - IN, ry + 66);
      ctx.font = `800 76px ${FONT}`;
      ctx.fillText(val, W - PAD - IN - uw, ry + 66);
      ctx.textAlign = 'left';
      const textW = inner - IN * 2 - vw - uw - 32;
      ctx.fillStyle = CARD.ink;
      ctx.font = `800 38px ${FONT}`;
      ctx.fillText(fit(ctx, l.label, textW), PAD + IN, ry + 34);
      const sub = l.sub ?? '';
      if (sub) {
        ctx.fillStyle = CARD.ink2;
        ctx.font = `500 28px ${FONT}`;
        ctx.fillText(fit(ctx, sub, textW), PAD + IN, ry + 80);
      }
      ry += rowH;
    });
    y += h + GAP;
  }

  // рост за месяц — зелёным, как «готов» (рост — хорошо)
  if (d.gains.length) {
    const rows = d.gains.slice(0, 4);
    const h = IN + 64 + 20 + rows.length * 58 + IN - 14;
    whiteCard(ctx, PAD, y, inner, h);
    iconBadge(ctx, 'star', PAD + IN + 32, y + IN + 32, 64, CARD.tintGreen, CARD.good);
    ctx.fillStyle = CARD.ink;
    ctx.font = `800 34px ${FONT}`;
    ctx.fillText('Рост за месяц', PAD + IN + 88, y + IN + 44);
    let ry = y + IN + 64 + 20 + 36;
    for (const g of rows) {
      const v = `+${num(g.kg)} кг`;
      ctx.font = `800 36px ${FONT}`;
      const vw = ctx.measureText(v).width;
      ctx.fillStyle = CARD.good;
      ctx.textAlign = 'right';
      ctx.fillText(v, W - PAD - IN, ry);
      ctx.textAlign = 'left';
      ctx.fillStyle = CARD.ink2;
      ctx.font = `500 32px ${FONT}`;
      ctx.fillText(fit(ctx, g.label, inner - IN * 2 - vw - 32), PAD + IN, ry);
      ry += 58;
    }
    y += h + GAP;
  }

  y += 8;
  ctx.fillStyle = CARD.ink3;
  ctx.font = `500 28px ${FONT}`;
  ctx.fillText('Максимум на раз — по лучшему подходу (вес × повторы)', PAD + 8, y + 20);
  y += 20 + PAD + 8;

  return finishCanvas(content, Math.min(MAX_H, y), opts.story);
}

function num(n: number): string {
  return String(Math.round(n * 10) / 10).replace('.', ',');
}
