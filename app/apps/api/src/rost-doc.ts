import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

/**
 * Общий облик файлов «РОСТ» (23.12.2026): тот же, что у страницы продаж и роликов.
 * Почти чёрный тёплый фон, оранжевый, огромное число частично за 3D-штангой; тренировки — на
 * светлых страницах, чтобы читались в зале. Формат телефона 540×960.
 *
 * Штанги нарисованы заранее той же 3D-сценой, что на странице: assets/rost/bar/bar-<кг>.webp,
 * от 20 до 300 кг через 2,5, прозрачный фон. Фото — только настоящие кадры Ромы и предметные.
 */

const here = dirname(fileURLToPath(import.meta.url));
const ASSETS = join(here, '..', 'assets');
const b64 = (p: string) => readFileSync(p).toString('base64');

export const W = 540, H = 960, M = 26;
export const OR = '#ff6823', DARK = '#080607', INK = '#151216', CREAM = '#fff7eb', MUT = '#c3bcb7', GOLD = '#ffd164';

const cache = new Map<string, string>();
const once = (key: string, make: () => string): string => {
  let v = cache.get(key);
  if (v === undefined) cache.set(key, v = make());
  return v;
};

const fonts = () => once('fonts', () => ([['O', 'oswald', 700], ['U', 'unbounded', 600], ...[500, 600, 700, 800].map((w) => ['I', 'intertight', w])] as Array<[string, string, number]>)
  .map(([fam, file, w]) => `@font-face{font-family:${fam};font-weight:${w};src:url(data:font/woff2;base64,${b64(join(ASSETS, 'fonts', `rost-${file}-${w}.woff2`))}) format('woff2')}`).join(''));

export const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
export const kg = (x: number) => String(Math.round(x * 100) / 100).replace('.', ',');
export const plural = (n: number, one: string, few: string, many: string) => {
  const a = n % 100, b = n % 10;
  return a > 10 && a < 20 ? many : b === 1 ? one : b > 1 && b < 5 ? few : many;
};

/** Фото из assets/rost. */
export const photo = (name: string) => once(`ph:${name}`, () => `data:image/jpeg;base64,${b64(join(ASSETS, 'rost', `${name}.jpg`))}`);
/** 3D-штанга с этим весом: ближайшая заготовка. */
export function barImg(weight: number): string {
  const k = Math.min(300, Math.max(20, Math.round(weight / 2.5) * 2.5));
  return once(`bar:${k}`, () => `data:image/webp;base64,${b64(join(ASSETS, 'rost', 'bar', `bar-${k}.webp`))}`);
}

const PLATES = [25, 20, 15, 10, 5, 2.5, 1.25];
/** Блины на одну сторону под вес на штанге (гриф 20 кг). */
export function platesFor(weight: number): number[] {
  let side = Math.max(0, (weight - 20) / 2);
  const out: number[] = [];
  for (const p of PLATES) while (side >= p - 1e-6) { out.push(p); side -= p; }
  return out;
}
export const platesText = (weight: number) => platesFor(weight).map(kg).join(' + ') || 'пустой гриф';

/** Что надеть на одну сторону: блины сбоку, подпись под каждым. */
export function platesSvg(weight: number, scale = 1): string {
  const w = 214, h = 158;
  const size: Record<number, [number, number]> = { 25: [128, 27], 20: [128, 23], 15: [110, 20], 10: [90, 17], 5: [66, 14], 2.5: [52, 12], 1.25: [40, 10] };
  const list = platesFor(weight);
  const slot = (p: number) => Math.max(size[p]![1], kg(p).length * 8 + 3) + 3;
  const need = list.reduce((s, p) => s + slot(p), 0);
  const k = Math.min(1, (w - 62) / Math.max(1, need));
  const cy = 66;
  const end = Math.max(74, 26 + need * k + 22);
  let x = 26;
  const body = list.map((p) => {
    const [ph, pw] = size[p]!;
    const step = slot(p) * k;
    const rw = pw * k;
    const cx = x + step / 2;
    x += step;
    return `<rect x="${(cx - rw / 2).toFixed(1)}" y="${cy - ph / 2}" width="${rw.toFixed(1)}" height="${ph}" rx="${Math.min(5, rw / 2.6).toFixed(1)}" fill="url(#pg)" stroke="${OR}" stroke-width="1.8"/>
      <text x="${cx.toFixed(1)}" y="${h - 8}" font-family="I" font-weight="800" font-size="${k < 0.75 ? 11.5 : 14}" text-anchor="middle" fill="${CREAM}">${kg(p)}</text>`;
  }).join('');
  return `<svg viewBox="0 0 ${w} ${h}" width="${Math.round(w * scale)}" height="${Math.round(h * scale)}" class="pl"><defs><linearGradient id="pg" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#6b2a10"/><stop offset=".22" stop-color="#2b1a18"/><stop offset=".7" stop-color="#191317"/><stop offset="1" stop-color="#4a1f0f"/></linearGradient><linearGradient id="sg" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#f3ece4"/><stop offset=".5" stop-color="#a39b97"/><stop offset="1" stop-color="#5f5855"/></linearGradient></defs>
    <rect x="0" y="${cy - 5}" width="18" height="10" fill="url(#sg)"/><rect x="18" y="${cy - 8}" width="${(end - 18).toFixed(1)}" height="16" fill="url(#sg)"/><rect x="${end.toFixed(1)}" y="${cy - 8}" width="8" height="16" rx="2.5" fill="${OR}"/><rect x="16" y="${cy - 17}" width="8" height="34" rx="3" fill="url(#sg)"/>${body}</svg>`;
}

/** Искры: одинаковые при каждом рендере. */
function sparks(seed: number): string {
  let s = seed * 9301 + 49297;
  const r = () => (s = (s * 9301 + 49297) % 233280) / 233280;
  return `<svg class="sp" viewBox="0 0 ${W} ${H}">${Array.from({ length: 26 }, () => {
    const o = 0.25 + r() * 0.6;
    return `<circle cx="${(r() * W).toFixed(0)}" cy="${(120 + r() * (H - 160)).toFixed(0)}" r="${(0.5 + r() * 1.5).toFixed(1)}" fill="${r() > 0.35 ? OR : GOLD}" fill-opacity="${o.toFixed(2)}"/>`;
  }).join('')}</svg>`;
}

export const ARROW = `<svg class="ar" viewBox="0 0 20 14"><path d="M1 7H18M12 1.5 18 7l-6 5.5" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
export const CHECK = `<svg class="ck" viewBox="0 0 18 14"><path d="M1.5 7.5 6.5 12 16.5 2" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

/** Размер огромного числа, чтобы оно занимало ширину страницы. Oswald 700: цифра ≈ 0,5 em, запятая ≈ 0,25. */
export const fitNum = (t: string, width: number, max: number) => {
  const em = [...t].reduce((s, c) => s + (/[,.]/.test(c) ? 0.25 : /1/.test(c) ? 0.4 : 0.52), 0);
  return Math.floor(Math.min(max, width / em));
};

/** Сцена: огромное число за 3D-штангой, нижняя часть числа уходит за блины. Число не вылезает выше блока. */
export function barStage(num: string, weight: number, o: { h?: number; max?: number; unit?: string; color?: string } = {}): string {
  const { h = 440, max = 330, unit = 'кг', color = CREAM } = o;
  const big = platesFor(weight)[0] ?? 0;
  const imgTop = h - 374; // низ больших блинов почти у нижнего края блока
  const edge = imgTop + (big >= 20 ? 84 : big >= 15 ? 106 : big >= 10 ? 126 : 158); // верх блинов
  const s = Math.floor(Math.min(fitNum(num, 450, max), (edge - 22) / 0.62));
  return `<div class="stage" style="height:${h}px"><div class="sn" style="font-size:${s}px;color:${color};top:${Math.round(edge - s * 0.6)}px"><span>${num}<i style="top:${Math.round(s * 0.37)}px">${unit}</i></span></div><img src="${barImg(weight)}" style="top:${imgTop}px"></div>`;
}

export const steps = (a: Array<[string, string?]>) => `<ol class="steps">${a.map(([t, d]) => `<li><b>${t}</b>${d ? `<span>${d}</span>` : ''}</li>`).join('')}</ol>`;
export const note = (t: string, d: string) => `<div class="note"><b>${t}</b><span>${d}</span></div>`;
export const chips = (a: string[]) => `<div class="chips">${a.map((t) => `<span>${t}</span>`).join('')}</div>`;

/** Пустые клетки под записи, по одной на подход: вес × повторы. */
export const logCells = (sets: number, hint = '×') => `<div class="cells">${Array.from({ length: sets }, () => `<i>${hint}</i>`).join('')}</div>`;
/** Кружки подходов: отмечать пальцем в разметке или ручкой на печати. */
export const setDots = (sets: number) => `<div class="dots">${Array.from({ length: sets }, (_, i) => `<i>${i + 1}</i>`).join('')}</div>`;

/** Страница. tone: тёмная, светлая или оранжевая; bare — без шапки; id — якорь для ссылок. */
export interface DocPage {
  body: string;
  id?: string;
  sec?: string;
  tone?: 'dark' | 'light' | 'orange';
  bare?: boolean;
  cls?: string;
  /** строка в оглавлении */
  toc?: string;
  /** страница видна в превью до оплаты */
  pv?: boolean;
}

export function css(): string {
  return `${fonts()}
*{box-sizing:border-box;margin:0;padding:0}body{font-family:I;font-weight:500;color:${CREAM};-webkit-print-color-adjust:exact;font-feature-settings:'tnum' 1}a{color:inherit;text-decoration:none}
.pg{width:${W}px;height:${H}px;position:relative;overflow:hidden;page-break-after:always;background:${DARK}}
.pg.dark{background:radial-gradient(ellipse 420px 330px at 50% 44%,rgba(255,104,35,.20),rgba(255,104,35,0) 72%),${DARK}}.pg.light{background:${CREAM};color:${INK}}.pg.orange{background:${OR};color:${INK}}
.sp{position:absolute;inset:0;width:100%;height:100%}
header{position:absolute;z-index:3;left:${M}px;right:${M}px;top:20px;height:22px;display:flex;align-items:center;gap:12px;font-weight:700;font-size:13.5px}
header b{font-family:O;font-size:21px;letter-spacing:.01em;color:${OR}}.orange header b{color:${INK}}header span{opacity:.62;flex:1}header a{display:flex;align-items:center;gap:7px}header a i{font-style:normal;opacity:.62}header svg{width:15px;height:12px}
.in{position:absolute;left:${M}px;right:${M}px;top:58px;bottom:26px;display:flex;flex-direction:column}.full{position:absolute;inset:0}
h1,h2,h3{font-family:O;font-weight:700;text-transform:uppercase;letter-spacing:-.01em;line-height:1}
h2{font-size:58px;line-height:1.02;margin:0 0 14px}h2 em,h1 em{font-style:normal;color:${OR}}h3{font-size:27px;line-height:1.1}
.lab{font-family:U;font-weight:600;font-size:13px;letter-spacing:.01em;color:${OR};margin-bottom:8px;display:block}.orange .lab{color:${INK}}
p{font-size:18px;line-height:1.4}p b{font-weight:800}.cap{font-size:14.5px;line-height:1.42;opacity:.72}.src{font-size:12.5px;line-height:1.45;opacity:.55}
.grow{flex:1;min-height:0}
.stage{position:relative;margin:0 -${M}px}.stage img{position:absolute;left:0;width:${W}px;height:440px;display:block}.sn{position:absolute;left:0;right:22px;text-align:center;font-family:O;font-weight:700;line-height:.86;letter-spacing:-.02em;white-space:nowrap}.sn span{position:relative}.sn i{font-style:normal;font-family:U;font-weight:600;font-size:21px;letter-spacing:0;position:absolute;left:calc(100% + 7px);color:${OR};line-height:1}.orange .sn i{color:${INK}}
.chips{display:flex;flex-wrap:wrap;gap:7px}.chips span{font-weight:700;font-size:14.5px;line-height:1;padding:10px 13px;border-radius:99px;background:rgba(255,247,235,.1)}.light .chips span{background:rgba(21,18,22,.07)}.orange .chips span{background:rgba(21,18,22,.14)}
.ph{position:relative;overflow:hidden;margin:0 -${M}px}.ph img{width:100%;height:100%;object-fit:cover;display:block}.ph:after{content:'';position:absolute;left:0;right:0;bottom:-1px;height:45%;background:linear-gradient(rgba(8,6,7,0),${DARK})}.ph.lt:after{display:none}
.top{position:absolute;left:0;right:0;top:0}.ph.top:before{content:'';position:absolute;z-index:1;left:0;right:0;top:0;height:110px;background:linear-gradient(rgba(8,6,7,.82),rgba(8,6,7,0))}
.steps{list-style:none;counter-reset:s}.steps li{counter-increment:s;position:relative;padding:11px 0 12px 48px;border-top:1px solid rgba(255,247,235,.16);min-height:54px}.light .steps li{border-color:rgba(21,18,22,.16)}
.steps li:before{content:counter(s);position:absolute;left:0;top:7px;font-family:O;font-weight:700;font-size:36px;line-height:1.1;color:${OR}}
.steps b{font-weight:800;font-size:18.5px;line-height:1.25;display:block}.steps span{font-size:16px;line-height:1.36;display:block;margin-top:3px;opacity:.78}
.note{border-radius:18px;padding:16px 18px;background:${OR};color:${INK}}.note b{display:block;font-family:O;font-weight:700;font-size:23px;line-height:1.1;text-transform:uppercase;margin-bottom:5px}.note span{display:block;font-size:16px;line-height:1.4;font-weight:600}.orange .note{background:${INK};color:${CREAM}}
.card{border-radius:20px;border:1px solid rgba(255,247,235,.13);padding:16px 18px;background:rgba(255,247,235,.055)}.light .card{background:#fff;border-color:rgba(21,18,22,.09)}
.ck{width:18px;height:14px}.ar{width:20px;height:14px}
.dots{display:flex;gap:8px}.dots i{font-style:normal;width:42px;height:42px;border-radius:50%;border:2px solid rgba(255,247,235,.42);display:flex;align-items:center;justify-content:center;font-weight:700;font-size:16px;color:rgba(255,247,235,.62)}
.cells{display:flex;gap:7px}.cells i{font-style:normal;flex:1;max-width:117px;height:44px;border-radius:11px;background:#fff;border:1.5px solid rgba(21,18,22,.2);display:flex;align-items:center;justify-content:center;padding-left:14%;font-size:16px;font-weight:600;color:rgba(21,18,22,.4)}`;
}

/** Собирает документ: шапка с именем файла, разделом и ссылкой в оглавление. */
export function docHtml(o: { title: string; pages: DocPage[]; css?: string; preview?: boolean; tocId?: string }): string {
  const { pages, tocId = 'toc' } = o;
  const html = pages.map((p, i) => {
    if (o.preview && !p.pv) return '';
    const tone = p.tone ?? 'dark';
    const num = `${i + 1} из ${pages.length}`;
    const head = p.bare ? '' : `<header><b>РОСТ</b><span>${esc(p.sec ?? o.title)}</span>${p.id === tocId ? `<i style="font-style:normal;opacity:.62">${num}</i>` : `<a href="#${tocId}"><i>${num}</i><svg viewBox="0 0 15 12"><path d="M1 1.5H14M1 6H14M1 10.5H14" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg></a>`}</header>`;
    return `<section class="pg ${tone}${p.cls ? ` ${p.cls}` : ''}" id="${p.id ?? `p${i + 1}`}">${tone === 'dark' ? sparks(i + 1) : ''}${head}<div class="${p.bare ? 'full' : 'in'}">${p.body}</div></section>`;
  }).join('');
  return `<!doctype html><html lang="ru"><head><meta charset="utf-8"><title>${esc(o.title)}</title><style>${css()}${o.css ?? ''}</style></head><body>${html}</body></html>`;
}
