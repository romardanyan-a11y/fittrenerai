import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { PDFDocument, rgb, type PDFFont, type PDFPage, type RGB } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import type { Article, ArticleBlock } from '@fit/shared/data';

/*
 * Материал тренера файлом PDF (владелец 09.10.2026: «красивые pdf статьи, протоколы, которые
 * можно прям в чат в телеге высылать клиентам»). Облик «Мел и гриф»: шапка — цветная плашка
 * цветом блина по разделу (тренировки — красный, питание — жёлтый, восстановление — синий,
 * мотивация — зелёный) с блинами за краем, название Fira Sans Condensed 900 прописными; текст —
 * тушью на меловом белом; шаги протокола — номерами в красных кругах; цитата — на жёлтой
 * подложке. Шрифт — из @fontsource: кириллица и латиница отдельными файлами, поэтому строка
 * рисуется кусками (run) своим файлом.
 */

const here = dirname(fileURLToPath(import.meta.url));
const FONT_DIR = join(here, '..', 'assets', 'fonts');
const W = 595.28;
const H = 841.89;
const M = 48;

const C = {
  ink: rgb(0.09, 0.094, 0.098),
  dim: rgb(0.255, 0.267, 0.275),
  mute: rgb(0.384, 0.392, 0.4),
  chalk: rgb(0.969, 0.969, 0.965),
  line: rgb(0.86, 0.865, 0.86),
  red: rgb(0.851, 0.157, 0.153),
  blue: rgb(0.239, 0.482, 0.937),
  yellow: rgb(0.941, 0.706, 0.161),
  green: rgb(0.114, 0.498, 0.275),
  yellowTint: rgb(0.992, 0.957, 0.863),
  white: rgb(1, 1, 1),
  yellowInk: rgb(0.165, 0.114, 0),
};

const TONE: Record<Article['category'], { bg: RGB; fg: RGB }> = {
  'Тренировки': { bg: C.red, fg: C.white },
  'Питание': { bg: C.yellow, fg: C.yellowInk },
  'Восстановление': { bg: C.blue, fg: C.white },
  'Мотивация': { bg: C.green, fg: C.white },
};

type Weight = 400 | 600 | 900;
type Fonts = Record<Weight, { cyr: PDFFont; lat: PDFFont }>;

/** Знаки, которых нет в подмножествах шрифта, — привычными заменами. */
function clean(s: string): string {
  return s.replace(/≈/g, '~').replace(/[“”„]/g, '"').replace(/ /g, ' ').replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, '').replace(/\s+/g, ' ').trim();
}

const CYR = /[Ѐ-ӿ№]+/g;
/** Строка кусками: кириллица — одним файлом шрифта, остальное — другим. */
function runs(text: string): Array<{ t: string; cyr: boolean }> {
  const out: Array<{ t: string; cyr: boolean }> = [];
  let last = 0;
  for (const m of text.matchAll(CYR)) {
    if (m.index! > last) out.push({ t: text.slice(last, m.index), cyr: false });
    out.push({ t: m[0], cyr: true });
    last = m.index! + m[0].length;
  }
  if (last < text.length) out.push({ t: text.slice(last), cyr: false });
  return out;
}

class Writer {
  page!: PDFPage;
  y = 0;
  pages: PDFPage[] = [];
  constructor(private doc: PDFDocument, private f: Fonts) {}

  width(text: string, size: number, w: Weight): number {
    return runs(text).reduce((a, r) => a + (r.cyr ? this.f[w].cyr : this.f[w].lat).widthOfTextAtSize(r.t, size), 0);
  }

  draw(text: string, x: number, y: number, size: number, w: Weight, color: RGB, page = this.page) {
    let cx = x;
    for (const r of runs(text)) {
      const font = r.cyr ? this.f[w].cyr : this.f[w].lat;
      page.drawText(r.t, { x: cx, y, size, font, color });
      cx += font.widthOfTextAtSize(r.t, size);
    }
  }

  /** Перенос по словам в ширину; возвращает строки. */
  wrap(text: string, size: number, w: Weight, maxW: number): string[] {
    const words = clean(text).split(' ');
    const lines: string[] = [];
    let cur = '';
    for (const word of words) {
      const next = cur ? `${cur} ${word}` : word;
      if (this.width(next, size, w) <= maxW || !cur) cur = next;
      else { lines.push(cur); cur = word; }
    }
    if (cur) lines.push(cur);
    return lines;
  }

  newPage() {
    this.page = this.doc.addPage([W, H]);
    this.page.drawRectangle({ x: 0, y: 0, width: W, height: H, color: C.chalk });
    this.pages.push(this.page);
    this.y = H - M;
  }

  /** Место под блок: не помещается — новая страница. */
  need(h: number) {
    if (this.y - h < M + 28) this.newPage();
  }

  paragraph(text: string, opts: { size?: number; w?: Weight; color?: RGB; x?: number; maxW?: number; lead?: number; gapAfter?: number } = {}) {
    const size = opts.size ?? 11.5;
    const w = opts.w ?? 400;
    const x = opts.x ?? M;
    const maxW = opts.maxW ?? W - M * 2;
    const lh = size * (opts.lead ?? 1.5);
    for (const line of this.wrap(text, size, w, maxW)) {
      this.need(lh);
      this.y -= lh;
      this.draw(line, x, this.y + (lh - size) / 2 + 1, size, w, opts.color ?? C.ink);
    }
    this.y -= opts.gapAfter ?? 8;
  }
}

/** Блин: диск цветом, отверстие и ободок светлее — как в шапке карточки дня. */
function plate(page: PDFPage, x: number, y: number, r: number, color: RGB) {
  // мягкая тень влево-вниз — как у блинов на карточке дня
  page.drawCircle({ x: x - r * 0.06, y: y - r * 0.06, size: r * 1.01, color: rgb(0.1, 0, 0), opacity: 0.22 });
  page.drawCircle({ x, y, size: r, color, borderColor: rgb(0, 0, 0), borderOpacity: 0.12, borderWidth: 1.5 });
  page.drawCircle({ x, y, size: r * 0.78, borderColor: C.white, borderOpacity: 0.28, borderWidth: 1.2 });
  page.drawCircle({ x, y, size: r * 0.22, color: rgb(0.2, 0.2, 0.22) });
  page.drawCircle({ x, y, size: r * 0.12, color: rgb(0.75, 0.75, 0.75) });
}

/** Скруглённый прямоугольник путём SVG (у pdf-lib нет радиуса у drawRectangle). */
function roundRect(page: PDFPage, x: number, y: number, w: number, h: number, r: number, color: RGB, opacity = 1) {
  const p = `M ${r} 0 H ${w - r} A ${r} ${r} 0 0 1 ${w} ${r} V ${h - r} A ${r} ${r} 0 0 1 ${w - r} ${h} H ${r} A ${r} ${r} 0 0 1 0 ${h - r} V ${r} A ${r} ${r} 0 0 1 ${r} 0 Z`;
  // drawSvgPath рисует от (x, y) вниз — переворачиваем: y — верх фигуры
  page.drawSvgPath(p, { x, y: y + h, color, opacity });
}

let fontBytes: Record<string, Uint8Array> | null = null;
function loadFontBytes() {
  if (fontBytes) return fontBytes;
  fontBytes = {};
  for (const w of [400, 600, 900]) {
    for (const s of ['cyrillic', 'latin']) fontBytes[`${s}-${w}`] = readFileSync(join(FONT_DIR, `fira-sans-condensed-${s}-${w}-normal.woff`));
  }
  return fontBytes;
}

export async function articlePdf(article: Article, opts: { coachName?: string | null; clientName?: string | null } = {}): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  doc.setTitle(article.title);
  doc.setAuthor(opts.coachName ? `${opts.coachName} · Setly` : 'Setly');
  doc.setCreator('Setly');
  const bytes = loadFontBytes();
  const f = {} as Fonts;
  for (const w of [400, 600, 900] as Weight[]) {
    f[w] = {
      cyr: await doc.embedFont(bytes[`cyrillic-${w}`]!, { subset: true }),
      lat: await doc.embedFont(bytes[`latin-${w}`]!, { subset: true }),
    };
  }
  const wr = new Writer(doc, f);
  wr.newPage();
  const tone = TONE[article.category];
  const protocol = article.kind === 'protocol';

  // ---- шапка: цветная плашка с блинами за правым краем ----
  const titleSize = 30;
  const titleMaxW = (W - M * 2) * 0.62;
  const titleLines = wr.wrap(article.title.toUpperCase(), titleSize, 900, titleMaxW);
  const headH = 118 + titleLines.length * titleSize * 0.98;
  const headTop = H - M + 8;
  const headY = headTop - headH;
  const page = wr.page;
  roundRect(page, M - 8, headY, W - (M - 8) * 2, headH, 26, tone.bg);
  // блины — справа, частично за краем плашки (обрезаем белой полосой поля справа)
  // блины целиком в высоту плашки (не вылезают снизу), правый уходит за край — его
  // срезает меловая полоса поля
  const py = headY + headH / 2;
  const edge = W - (M - 8);
  // и не заходят на название: четыре блина занимают ~2,2 R слева от края
  const titleEnd = M + 14 + Math.max(...titleLines.map((l) => wr.width(l, titleSize, 900)));
  const R = Math.max(40, Math.min(96, headH / 2 - 8, (edge - titleEnd - 14) / 2.22));
  plate(page, edge + R * 0.15, py, R, C.red);
  plate(page, edge - R * 0.55, py, R * 0.86, C.blue);
  plate(page, edge - R * 1.15, py, R * 0.72, C.yellow);
  plate(page, edge - R * 1.62, py, R * 0.6, rgb(0.247, 0.663, 0.416));
  page.drawRectangle({ x: edge, y: headY - 4, width: M, height: headH + 8, color: C.chalk });
  // надписи
  let ty = headTop - 32;
  wr.draw('SETLY', M + 14, ty, 10, 900, tone.fg, page);
  const kicker = `${protocol ? 'ПРОТОКОЛ' : 'СТАТЬЯ'} · ${article.category.toUpperCase()}`;
  wr.draw(kicker, M + 14 + wr.width('SETLY', 10, 900) + 12, ty, 10, 600, tone.fg, page);
  ty -= 22;
  for (const line of titleLines) {
    ty -= titleSize * 0.98;
    wr.draw(line, M + 14, ty + 6, titleSize, 900, tone.fg, page);
  }
  // без падежей: «тренер Илья», «для: Анна» — имя как есть
  const meta = [`${article.minutes} мин чтения`, opts.coachName ? `тренер ${opts.coachName}` : null, opts.clientName ? `для: ${opts.clientName}` : null].filter(Boolean).join(' · ');
  wr.draw(meta, M + 14, headY + 22, 11, 600, tone.fg, page);
  wr.y = headY - 22;

  // ---- анонс ----
  wr.paragraph(article.lead, { size: 13.5, w: 600, color: C.dim, lead: 1.45, gapAfter: 14 });

  // ---- тело ----
  // нумерация шагов — своя в каждом разделе (1–3, а не 3–5)
  for (const b of article.body) {
    let step = 0;
    block(wr, b, () => ++step);
  }

  // ---- подвал на каждой странице ----
  const total = wr.pages.length;
  wr.pages.forEach((p, i) => {
    p.drawLine({ start: { x: M, y: M + 12 }, end: { x: W - M, y: M + 12 }, thickness: 0.6, color: C.line });
    wr.draw(opts.coachName ? `Setly · тренер ${opts.coachName}` : 'Setly · тренировки, питание, восстановление', M, M - 2, 8.5, 400, C.mute, p);
    const pg = `${i + 1} / ${total}`;
    wr.draw(pg, W - M - wr.width(pg, 8.5, 600), M - 2, 8.5, 600, C.mute, p);
  });
  return doc.save();
}

function block(wr: Writer, b: ArticleBlock, nextStep: () => number) {
  if (b.type === 'h' && b.text) {
    wr.need(46);
    wr.y -= 10;
    const lines = wr.wrap(b.text.toUpperCase(), 15, 900, W - M * 2);
    for (const line of lines) {
      wr.y -= 19;
      wr.draw(line, M, wr.y, 15, 900, C.ink);
    }
    wr.y -= 10;
    return;
  }
  if (b.type === 'p' && b.text) { wr.paragraph(b.text, { gapAfter: 10 }); return; }
  if (b.type === 'list' && b.items) {
    for (const it of b.items) {
      const lines = wr.wrap(it, 11.5, 400, W - M * 2 - 20);
      wr.need(lines.length * 17 + 4);
      // точка — маленький красный блин
      wr.page.drawCircle({ x: M + 4.5, y: wr.y - 11.5, size: 3.2, color: C.red });
      wr.paragraph(it, { x: M + 18, maxW: W - M * 2 - 20, gapAfter: 4 });
    }
    wr.y -= 6;
    return;
  }
  if (b.type === 'steps' && b.items) {
    for (const it of b.items) {
      const n = nextStep();
      const lines = wr.wrap(it, 11.5, 400, W - M * 2 - 40);
      wr.need(Math.max(28, lines.length * 17) + 8);
      const top = wr.y;
      wr.page.drawCircle({ x: M + 11, y: top - 13, size: 11, color: C.red });
      const num = String(n);
      wr.draw(num, M + 11 - wr.width(num, 11, 900) / 2, top - 17, 11, 900, C.white);
      wr.paragraph(it, { x: M + 32, maxW: W - M * 2 - 40, gapAfter: 0 });
      wr.y = Math.min(wr.y, top - 28) - 8;
    }
    wr.y -= 4;
    return;
  }
  if (b.type === 'quote' && b.text) {
    const lines = wr.wrap(b.text, 12, 600, W - M * 2 - 44);
    const h = lines.length * 12 * 1.5 + 26;
    wr.need(h + 8);
    roundRect(wr.page, M, wr.y - h, W - M * 2, h, 14, C.yellowTint);
    wr.page.drawRectangle({ x: M, y: wr.y - h + 10, width: 4, height: h - 20, color: C.yellow });
    wr.y -= 13;
    wr.paragraph(b.text, { size: 12, w: 600, x: M + 22, maxW: W - M * 2 - 44, gapAfter: 0 });
    wr.y -= 13 + 12;
  }
}
