import { accessSync, constants, readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import type { BenchPlan, BenchItem, BenchWeek } from '@fit/domain';
import { benchStandards, levelName } from './baza-level.js';

/**
 * PDF «Система жима» под одного человека (12.11.2026). Облик — как бесплатные файлы уровня
 * («Жим встал», «Сильный жим», вариант 3 по выбору Ромы 11.11.2026): швейцарский плакат + инфографика,
 * Inter Tight, синий #1f3dff, тушь, бумага. Формат телефона 540×960.
 * HTML собирается здесь, печатает его Chromium (renderPlanPdf). Шрифты и фото — из assets/.
 * Фото — только настоящие кадры Ромы (r1, r2) и предметные (grip, food); лицо Ромы не генерируем.
 */

const here = dirname(fileURLToPath(import.meta.url));
const ASSETS = join(here, '..', 'assets');
const b64 = (p: string) => readFileSync(p).toString('base64');

const B = '#1f3dff', INK = '#0c0c0c', P = '#f4f3ef', G = '#c9c8c2';
const W = 540, H = 960, M = 30;

let fontCss: string | null = null;
function fonts(): string {
  if (fontCss) return fontCss;
  fontCss = [400, 500, 600, 700, 800, 900].flatMap((w) => ['cyrillic', 'latin'].map((s) => {
    const f = join(ASSETS, 'fonts', `inter-tight-${s}-${w}-normal.woff2`);
    return `@font-face{font-family:T;font-weight:${w};src:url(data:font/woff2;base64,${b64(f)}) format('woff2');${s === 'cyrillic' ? 'unicode-range:U+0400-04FF,U+2116;' : ''}}`;
  })).join('');
  return fontCss;
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
const kg = (x: number) => String(Math.round(x * 10) / 10).replace('.', ',');
const pct = (x: number) => `${kg(Math.round(x * 1000) / 10)} %`;
const r25 = (x: number) => Math.max(20, Math.floor(x / 2.5 + 1e-9) * 2.5);
const T = (x: number, y: number, s: number, t: string | number, o = '') => `<text x="${x}" y="${y}" font-family="T" font-size="${s}" ${o}>${t}</text>`;

function img(name: string, h: number, st = ''): string {
  const f = join(ASSETS, 'baza', `${name}.jpg`);
  if (!existsSync(f)) return '';
  return `<div class="ph" style="height:${h}px;${st}"><img src="data:image/jpeg;base64,${b64(f)}"></div>`;
}

/* ------------------------------ графика ------------------------------ */

const lb = (x: number, y: number, t: string, o = '') => T(x, y, 13, t, `font-weight="700" ${o}`);
const SIDE = `<svg viewBox="0 0 480 360" class="dia">
  <rect x="20" y="268" width="290" height="14" fill="${INK}"/><path d="M40 282V350M290 282V350" stroke="${INK}" stroke-width="5"/><path d="M0 350H480" stroke="${INK}" stroke-opacity=".25"/>
  <path d="M150 266C190 249 250 248 290 262Z" fill="${B}" fill-opacity=".25"/>
  <circle cx="56" cy="244" r="22" fill="${G}"/>
  <path d="M80 236C120 212 170 199 212 203C252 207 282 234 306 248L306 266C272 256 250 246 212 246C162 248 130 266 80 266Z" fill="${G}"/>
  <path d="M302 254 392 224" stroke="${G}" stroke-width="17" stroke-linecap="round"/><path d="M392 224 374 338" stroke="${G}" stroke-width="13" stroke-linecap="round"/><path d="M362 346H414" stroke="${G}" stroke-width="9" stroke-linecap="round"/>
  <path d="M392 236V350" stroke="${B}" stroke-width="2" stroke-dasharray="4 4"/>
  <path d="M100 226 104 78" stroke="${INK}" stroke-opacity=".22" stroke-width="12" stroke-linecap="round"/>
  <circle cx="104" cy="64" r="13" fill="${P}" stroke="${INK}" stroke-width="4"/>
  <path d="M222 178C222 120 160 84 124 70" fill="none" stroke="${B}" stroke-width="5"/><path d="M138 61 120 69 133 82" fill="none" stroke="${B}" stroke-width="5" stroke-linejoin="round" stroke-linecap="round"/>
  <path d="M222 196V258L102 228" fill="none" stroke="${INK}" stroke-width="12" stroke-linecap="round" stroke-linejoin="round"/>
  <path d="M222 110V176" stroke="${INK}" stroke-width="1.5" stroke-dasharray="3 4"/>
  <circle cx="222" cy="190" r="13" fill="${B}"/>
  ${lb(126, 50, 'A · вверху: гриф над плечами')}${lb(242, 174, 'B · внизу: гриф касается')}${lb(242, 190, 'низа груди')}
  ${lb(476, 194, 'стопы чуть позади', 'text-anchor="end"')}${lb(476, 210, 'коленей, давят в пол', 'text-anchor="end"')}
  ${([[118, 236, 1], [252, 257, 2], [240, 226, 3]] as const).map(([x, y, n]) => `<circle cx="${x}" cy="${y}" r="12" fill="${B}"/>${T(x, y + 5, 13, n, `text-anchor="middle" fill="#fff" font-weight="800"`)}`).join('')}
</svg>
<div class="sl3">${[['1', 'Лопатки сведены и опущены', 'грудь смотрит вверх'], ['2', 'Дуга в пояснице', 'таз остаётся на скамье'], ['3', 'Предплечье вертикально', 'локоть под грифом']].map(([n, a, b]) => `<div><i>${n}</i><b>${a}</b><span>${b}</span></div>`).join('')}</div>`;

const GRIP = (() => {
  const one = (ox: number, hand: number, elb: number, ok: boolean, t: string, sub: string) => {
    const c = ox + 75;
    return `<g><ellipse cx="${c}" cy="86" rx="32" ry="24" fill="${G}"/><path d="M${ox} 34H${ox + 150}" stroke="${INK}" stroke-width="6"/>
    ${[-1, 1].map((k) => `<path d="M${c + k * 30} 78L${c + k * elb} 100" stroke="${G}" stroke-width="9" stroke-linecap="round"/><path d="M${c + k * hand} 34L${c + k * elb} 100" stroke="${ok ? B : INK}" stroke-width="8" stroke-linecap="round"/>`).join('')}
    ${ok ? `<path d="M${c - hand} 40V112M${c + hand} 40V112" stroke="${B}" stroke-width="1.5" stroke-dasharray="3 4"/>` : ''}
    ${T(ox, 136, 15, t, `font-weight="900" ${ok ? `fill="${B}"` : ''}`)}${T(ox, 153, 11.5, sub, `font-weight="600" opacity=".7"`)}</g>`;
  };
  return `<svg viewBox="0 0 480 160" class="dia">${one(0, 56, 56, true, 'так', 'локти прямо под кистями')}${one(165, 72, 50, false, 'широко', 'локти ближе кистей')}${one(330, 36, 58, false, 'узко', 'локти дальше кистей')}</svg>`;
})();

const steps = (a: Array<[string, string?]>) => `<ol class="steps">${a.map(([t, d]) => `<li><b>${t}</b>${d ? `<span>${d}</span>` : ''}</li>`).join('')}</ol>`;
const note = (t: string, d: string, blue = false) => `<div class="note${blue ? ' b' : ''}"><b>${t}</b>${d}</div>`;

/** Где ты среди тех, кто записывает тренировки: шкала StrengthLog и твоя отметка. */
function levelBar(bw: number, max: number, female = false): string {
  const st = benchStandards(bw, female);
  const lo = Math.min(st[0]! * 0.8, max * 0.9);
  const hi = Math.max(st[4]! * 1.05, max * 1.05);
  const x = (v: number) => 10 + ((v - lo) / (hi - lo)) * 460;
  const names = ['новичок', 'начин.', 'средний', 'сильный', 'элита'];
  return `<svg viewBox="0 0 480 120" class="dia">
    <rect x="10" y="54" width="460" height="14" fill="${G}"/>
    ${st.map((v, i) => `<rect x="${x(v) - 1}" y="44" width="2" height="34" fill="${INK}"/>${T(x(v), 96, 11, names[i]!, `text-anchor="middle" font-weight="700"`)}${T(x(v), 112, 11, v, `text-anchor="middle" font-weight="600" opacity=".6"`)}`).join('')}
    <rect x="10" y="54" width="${Math.max(0, x(max) - 10)}" height="14" fill="${B}"/>
    <circle cx="${x(max)}" cy="61" r="10" fill="${B}" stroke="${P}" stroke-width="3"/>
    ${T(Math.min(Math.max(x(max), 40), 440), 30, 16, `ты · ${kg(max)}`, `text-anchor="middle" font-weight="900" fill="${B}"`)}
  </svg>`;
}

/** Обзор: столбик на неделю, высота — самый тяжёлый процент недели. */
function overview(weeks: BenchWeek[]): string {
  const n = weeks.length;
  const bw = 440 / n;
  const y = (p: number) => 250 - (p - 0.5) * 420;
  return `<svg viewBox="0 0 480 300" class="dia">
    ${[0.6, 0.7, 0.8, 0.9, 1].map((p) => `<path d="M10 ${y(p)}H450" stroke="${INK}" stroke-opacity=".12"/>${T(456, y(p) + 4, 10, `${Math.round(p * 100)}`, `font-weight="700" opacity=".5"`)}`).join('')}
    ${weeks.map((wk, i) => {
      const p = wk.kind === 'test' ? 1 : wk.top;
      const fill = wk.kind === 'test' || wk.kind === 'peak' ? B : wk.kind === 'deload' ? G : INK;
      const cx = 10 + i * bw + bw / 2;
      return `<rect x="${10 + i * bw + 3}" y="${y(p)}" width="${bw - 6}" height="${250 - y(p)}" fill="${fill}"/>${T(cx, 270, 13, wk.n, `text-anchor="middle" font-weight="900"`)}${wk.kind === 'test' ? T(cx, y(p) - 8, 11, 'max', `text-anchor="middle" font-weight="800" fill="${B}"`) : ''}`;
    }).join('')}
    <path d="M10 250H450" stroke="${INK}" stroke-width="3"/>
    ${T(10, 292, 11, 'неделя → столбик: самый тяжёлый подход недели, % от максимума', `font-weight="700"`)}
  </svg>`;
}

/* ------------------------------ стиль ------------------------------ */

function css(): string {
  return `${fonts()}
*{box-sizing:border-box;margin:0;padding:0}body{font-family:T;font-weight:500;color:${INK};-webkit-print-color-adjust:exact;font-feature-settings:'tnum' 1,'ss01' 1}
.pg{width:${W}px;height:${H}px;position:relative;overflow:hidden;page-break-after:always;background:${P}}
.pg.blue{background:${B};color:#fff}.pg.ink{background:${INK};color:${P}}
header{position:absolute;left:${M}px;right:${M}px;top:22px;display:grid;grid-template-columns:1fr 1fr auto;font-weight:700;font-size:11.5px;border-top:3px solid currentColor;padding-top:7px;letter-spacing:-.01em}
.in{position:absolute;left:${M}px;right:${M}px;top:70px;bottom:28px}.full{position:absolute;inset:0}
.lab{display:block;font-weight:700;font-size:12px;letter-spacing:-.005em;margin-bottom:6px}
h1,h2,h3{font-weight:900;letter-spacing:-.045em;line-height:.88}
h2{font-size:50px;margin:0 0 18px}h3{font-size:24px;letter-spacing:-.03em;line-height:1}
p{font-size:17px;line-height:1.38;margin-bottom:12px;letter-spacing:-.01em}p b{font-weight:800}
.cap{font-size:13px;line-height:1.42;margin:10px 0 0;opacity:.72}.src{font-size:10.5px;line-height:1.45;opacity:.5;margin-top:12px}
.ph{position:relative;overflow:hidden}.ph img{width:100%;height:100%;object-fit:cover;display:block}
.cv{position:absolute;inset:0;padding:22px ${M}px 28px}
.cvh{display:grid;grid-template-columns:1fr 1fr 1fr;gap:10px;border-top:3px solid ${INK};padding-top:8px;font-size:11.5px;font-weight:600;line-height:1.3}.cvh b{font-weight:900;color:${B}}
.c1{font-size:124px;letter-spacing:-.07em;line-height:.74;margin:40px 0 0 -6px}.c2{font-size:184px;letter-spacing:-.075em;line-height:.74;margin:8px 0 0 -8px;color:${B}}
.big{font-weight:900;font-size:230px;letter-spacing:-.08em;line-height:.8;margin:30px 0 0 -12px;white-space:nowrap}.big i{font-style:normal;font-size:60px;letter-spacing:-.04em;margin-left:8px}
.bigs{font-size:14px;font-weight:700;margin:10px 0 0;border-left:6px solid ${B};padding-left:10px;line-height:1.35}
.cvf{position:absolute;left:${M}px;right:${M}px;bottom:28px;display:grid;grid-template-columns:1fr 150px;gap:14px;align-items:end;border-top:3px solid ${INK};padding-top:12px}.cvf p{font-size:14.5px;margin:0}.cvb{background:${INK};color:${P};font-weight:800;font-size:13px;padding:10px 10px;text-align:center}
.nums{display:grid;grid-template-columns:1fr 1fr;border-top:3px solid ${INK};margin-bottom:14px}.nums div{border-bottom:1.5px solid ${INK};padding:10px 0 12px}.nums div:nth-child(odd){border-right:1.5px solid ${INK};padding-right:12px}.nums div:nth-child(even){padding-left:14px}
.nums b{font-weight:900;font-size:54px;letter-spacing:-.06em;line-height:.9;display:block;white-space:nowrap}.nums b small{font-size:22px;letter-spacing:-.02em}.nums .b b{color:${B}}.nums span{font-size:13.5px;font-weight:600;display:block;margin-top:6px;line-height:1.25}
.dia{width:100%;display:block;margin:4px 0 2px}
.steps{list-style:none;counter-reset:s}.steps li{counter-increment:s;position:relative;padding:9px 0 9px 54px;border-top:1.5px solid ${INK};min-height:52px}.steps li:last-child{border-bottom:1.5px solid ${INK}}
.steps li:before{content:counter(s);position:absolute;left:0;top:4px;font-weight:900;font-size:40px;letter-spacing:-.05em;line-height:1;color:${B}}
.steps b{font-weight:800;font-size:17px;display:block;letter-spacing:-.02em}.steps span{font-size:14px;line-height:1.36;display:block;margin-top:2px}
.note{border-top:3px solid ${INK};padding-top:9px;margin-top:16px;font-size:14px;line-height:1.4}.note b{display:block;font-weight:900;font-size:18px;letter-spacing:-.03em;margin-bottom:3px}.note.b{border-color:${B}}.note.b b{color:${B}}
.dv{position:absolute;inset:0}.dn{position:absolute;right:-30px;top:-120px;font-weight:900;font-size:560px;letter-spacing:-.08em;line-height:1;color:rgba(255,255,255,.14)}
.dv h1{position:absolute;left:0;right:0;top:300px;font-size:84px;letter-spacing:-.06em;line-height:.86}.dv p{position:absolute;left:0;width:400px;top:480px;font-size:19px}
.dv ol{position:absolute;left:0;right:0;bottom:0;list-style:none;counter-reset:d;border-top:3px solid #fff}.dv li{counter-increment:d;font-weight:700;font-size:15px;padding:9px 0;border-bottom:1.5px solid rgba(255,255,255,.4);display:flex;gap:16px}.dv li:before{content:counter(d,decimal-leading-zero);width:30px;opacity:.6}
.wn{position:absolute;right:-8px;top:-36px;font-weight:900;font-size:170px;letter-spacing:-.08em;line-height:1;color:${B}}
.wt{position:relative;width:320px;margin-bottom:8px;min-height:128px}.wt h2{font-size:46px;margin:0}.wt p{font-size:13.5px;margin:6px 0 0;line-height:1.35}
.dd{margin-top:10px}.dd h4{font-weight:900;font-size:15px;letter-spacing:-.02em;border-top:3px solid ${INK};padding-top:5px;margin-bottom:2px}
.dt{width:100%;border-collapse:collapse}.dt td{padding:4px 0;border-bottom:1px solid rgba(12,12,12,.18);font-size:13.5px;line-height:1.2;vertical-align:middle}
.dt td.s{width:58px;text-align:right;font-weight:800;white-space:nowrap}.dt td.k{width:74px;text-align:right;font-weight:900;font-size:16px;letter-spacing:-.02em;white-space:nowrap}
.dt tr.m td{font-weight:800;font-size:14.5px}.dt tr.m td.k{color:${B};font-size:18px}.dt td i{font-style:normal;display:block;font-size:11px;font-weight:600;opacity:.6;margin-top:1px}.dt td.k em{font-style:normal;font-size:11px;font-weight:700;opacity:.55}
.c4 .dt td{padding:3px 0;font-size:12.5px}.c4 .dt tr.m td{font-size:13.5px}.c4 .dt tr.m td.k{font-size:16px}.c4 .dd{margin-top:7px}.c4 .dt td i{display:none}
.lk{width:100%;border-collapse:collapse}.lk th{font-size:11px;font-weight:700;text-align:right;padding:0 8px 6px;border-bottom:3px solid ${INK}}.lk th:first-child{text-align:left;padding-left:0}
.lk td{font-weight:800;font-size:20px;text-align:right;padding:8px 8px;border-bottom:1px solid rgba(12,12,12,.2);letter-spacing:-.02em}.lk td:first-child{text-align:left;padding-left:0;font-weight:800;font-size:16px}.lk tr.o td{background:${B};color:#fff}.lk tr.o td:first-child{padding-left:8px}
.lad{display:flex;align-items:flex-end;gap:5px;margin:4px 0 16px}.lad div{flex:1;background:rgba(12,12,12,.1);padding:6px 5px;display:flex;flex-direction:column;justify-content:space-between}.lad b{font-weight:800;font-size:11.5px;letter-spacing:-.02em}.lad span{font-weight:900;font-size:15px;letter-spacing:-.03em}.lad .o{background:${B};color:#fff}
.sl3{display:grid;grid-template-columns:1fr 1fr 1fr;gap:8px;margin:2px 0 14px}.sl3 div{border-top:3px solid ${B};padding-top:6px}.sl3 i{font-style:normal;font-weight:900;font-size:22px;color:${B};display:block;line-height:1}.sl3 b{font-weight:800;font-size:13.5px;display:block;line-height:1.2;margin-top:4px}.sl3 span{font-size:12px;opacity:.7;display:block;margin-top:2px}
.six{list-style:none;border-top:3px solid ${INK}}.six li{display:flex;gap:14px;border-bottom:1.5px solid ${INK};padding:10px 0;align-items:center}.six i{font-style:normal;width:34px;height:34px;background:${B};color:#fff;font-weight:900;font-size:17px;display:flex;align-items:center;justify-content:center;flex:none}.six b{font-weight:900;font-size:19px;letter-spacing:-.02em;display:block}.six span{font-size:13.5px;opacity:.75}
.ra{border-top:1.5px solid ${INK};padding:11px 0}.ra b{font-weight:900;font-size:18px;letter-spacing:-.02em;display:block}.ra span{font-size:13px;opacity:.75;display:block;margin-top:2px;line-height:1.3}.ra em{font-style:normal;font-weight:900;color:${B};font-size:22px;letter-spacing:-.03em;display:block;margin-top:4px}
.chk{list-style:none}.chk li{display:flex;align-items:center;gap:16px;font-weight:900;font-size:22px;letter-spacing:-.035em;border-top:1.5px solid ${INK};padding:11px 0;line-height:1.05}.chk li:last-child{border-bottom:1.5px solid ${INK}}.chk i{font-style:normal;width:32px;height:32px;background:${B};color:#fff;font-size:15px;font-weight:800;display:flex;align-items:center;justify-content:center;flex:none;letter-spacing:0}
.pn li{font-size:16px;letter-spacing:-.02em;font-weight:800}
.log{width:100%;border-collapse:collapse}.log th{font-size:12px;font-weight:700;text-align:left;padding:0 0 6px 8px;border-bottom:3px solid ${INK}}.log td{height:44px;border-bottom:1.5px solid ${INK};border-left:1.5px solid ${INK};padding-left:8px;font-weight:800;font-size:16px}.log td:first-child{border-left:0;padding-left:0;font-weight:700;font-size:14px;width:170px}
.nx{border-top:3px solid ${INK}}.nx div{border-bottom:1.5px solid ${INK};padding:9px 0}.nx b{font-weight:900;font-size:21px;letter-spacing:-.03em;display:block}.nx span{font-size:14px;line-height:1.36;display:block;margin-top:2px}
.sign{font-size:15px;margin-top:14px;border-left:6px solid ${B};padding-left:14px}
.up{color:inherit;text-decoration:none;text-align:right}
.toc{border-top:3px solid ${INK}}.toc a.tr{display:flex;justify-content:space-between;align-items:baseline;border-bottom:1.5px solid ${INK};padding:8px 0;color:inherit;text-decoration:none}.toc b{font-weight:900;font-size:19px;letter-spacing:-.025em}.toc span{font-weight:900;font-size:19px;color:${B};letter-spacing:-.02em}
.wks{display:grid;grid-template-columns:repeat(4,1fr);gap:5px;margin:0 0 14px}.wks a{display:block;background:${INK};color:${P};text-decoration:none;padding:6px 7px 7px;min-height:52px}.wks a.o{background:${B};color:#fff}.wks a.g{background:${G};color:${INK}}.wks b{display:block;font-weight:900;font-size:22px;letter-spacing:-.04em;line-height:1}.wks span{display:block;font-size:10.5px;font-weight:700;margin-top:3px;line-height:1.1;opacity:.85}
.pr div{display:grid;grid-template-columns:150px 1fr;align-items:baseline;border-top:1.5px solid ${INK};padding:9px 0}.pr div:last-child{border-bottom:1.5px solid ${INK}}.pr span{font-size:13px;font-weight:700}.pr b{font-weight:900;font-size:30px;letter-spacing:-.04em}`;
}

/* ------------------------------ страницы ------------------------------ */

/** toc — строка в оглавлении (ссылка на эту страницу); pv — страница идёт в превью до оплаты. */
interface PageSpec { body: string; sec?: string; blue?: boolean; bare?: boolean; cls?: string; toc?: string; pv?: boolean }

const WEAK_NAME = { bottom: 'у груди', middle: 'в середине', top: 'вверху', unknown: 'пока не ясно' } as const;
const PAIN_NAME = { none: 'нет', shoulder: 'плечо', elbow: 'локоть', wrist: 'кисть' } as const;
const EXP_NAME = { lt1: 'меньше года', y1_3: '1–3 года', gt3: 'больше 3 лет' } as const;

function itemRow(it: BenchItem): string {
  const k = it.kg != null ? kg(it.kg) : '<em>запас 2</em>';
  return `<tr class="${it.main ? 'm' : ''}"><td>${esc(it.name)}${it.note ? `<i>${esc(it.note)}</i>` : ''}</td><td class="s">${it.sets}×${it.reps}</td><td class="k">${k}</td></tr>`;
}

function weekPage(p: BenchPlan, wk: BenchWeek): PageSpec {
  const sub = {
    load: 'Все подходы с запасом 1–2 повтора. Сделал всё чисто — неделя засчитана.',
    deload: 'Разгрузка: веса и подходов меньше специально. Не добавляй — так приходит сила.',
    peak: 'Самые тяжёлые веса цикла. Верхний подход идёт с запасом — добивку не пропускай.',
    test: '',
  }[wk.kind];
  const four = wk.days.length >= 4;
  return {
    sec: `неделя ${wk.n}`,
    cls: four ? 'c4' : '',
    body: `<div class="wn">${wk.n}</div><div class="wt"><span class="lab">неделя ${wk.n} из ${p.weeks.length} · ${esc(wk.phase)}</span><h2>${esc(wk.phase)}.</h2><p>${sub}</p></div>
      ${wk.days.map((d) => `<div class="dd"><h4>${esc(d.title)}</h4><table class="dt">${d.items.map(itemRow).join('')}</table></div>`).join('')}`,
  };
}

function testPage(p: BenchPlan): PageSpec {
  const e = p.e1rm;
  const ladder: Array<[string, string, boolean]> = [
    ['гриф', '×10', false], ['40 %', `${kg(r25(e * 0.4))}×5`, false], ['60 %', `${kg(r25(e * 0.6))}×3`, false],
    ['75 %', `${kg(r25(e * 0.75))}×1`, false], ['85 %', `${kg(r25(e * 0.85))}×1`, false],
    ...p.attempts.map((a, i) => [`${i + 1}-я`, kg(a.kg), true] as [string, string, boolean]),
  ];
  return {
    sec: `неделя ${p.weeks.length} · проверка`,
    body: `<span class="lab">неделя ${p.weeks.length} · день проверки</span><h2>разминка<br>и три попытки.</h2>
      <div class="lad">${ladder.map(([a, b, o], i) => `<div class="${o ? 'o' : ''}" style="height:${50 + i * 17}px"><b>${a}</b><span>${b}</span></div>`).join('')}</div>
      <table class="lk">${p.attempts.map((a, i) => `<tr class="${i === 2 ? 'o' : ''}"><td>${a.label}<br><span style="font-size:12px;font-weight:600;opacity:.75">${esc(a.note)}</span></td><td>${kg(a.kg)} кг</td></tr>`).join('')}</table>
      ${note('Правила дня', 'Отдых 3–4 минуты в разминке, 5–6 между попытками. Вторая ушла тяжело — третью не делай: рекорд в следующем цикле. Страхующий берёт гриф только по команде.', true)}
      <p class="cap">За день до проверки — отдых. Еда и сон как обычно, без экспериментов.</p>`,
  };
}

function weakPage(p: BenchPlan): PageSpec {
  const r3 = p.e1rm / 1.1; // примерно максимум на 3
  const rng = (a: number, b: number) => `${kg(r25(r3 * a))}–${kg(r25(r3 * b))} кг`;
  const weak = p.input.weak;
  const cues: Record<string, Array<[string, string]>> = {
    bottom: [['Пауза — по-настоящему', 'Гриф лёг на грудь и замер, мысленно раз-два. Только потом жми.'], ['Не расслабляйся на груди', 'Лопатки и ноги держат напряжение всю паузу.']],
    middle: [['Стоп над грудью', 'Опускай как обычно и остановись в 3 см, не касаясь. Секунда — и вверх.'], ['Траектория та же', 'Гриф идёт к низу груди, как в обычном жиме.']],
    top: [['Хват на ширине плеч', 'Не уже: узкий хват ломает кисти и локти.'], ['Локти ближе к телу', 'Жмёшь трицепсом, гриф касается чуть ниже, чем обычно.']],
    unknown: [['Пауза — по-настоящему', 'Гриф лёг на грудь и замер, раз-два. Потом жми.'], ['Сделай тест на 5-й неделе', 'Три пары цифр ниже покажут, что у тебя слабое. После этого цикла поменяй вариацию под результат.']],
  };
  return {
    sec: 'слабая точка',
    body: `<span class="lab">слабая точка · ${WEAK_NAME[weak]}</span><h2>${esc(p.variation.split(':')[0]!.toLowerCase())}.</h2>
      ${steps(cues[weak]!.map(([a, b]) => [a, b]))}
      <span class="lab" style="margin-top:20px">проверь себя: максимум на 3 повтора</span>
      <div class="ra"><b>Обычный жим</b><span>от этого числа считаем остальные</span><em>около ${kg(r25(r3))} кг</em></div>
      <div class="ra"><b>Жим с паузой 2 с</b><span>меньше нормы — слабый старт с груди</span><em>норма ${rng(0.9, 0.95)}</em></div>
      <div class="ra"><b>Жим узким хватом</b><span>меньше нормы — не хватает трицепса, встаёшь вверху</span><em>норма ${rng(0.85, 0.92)}</em></div>
      <div class="ra"><b>Тяга штанги в наклоне</b><span>меньше нормы — спина не держит гриф</span><em>норма ${rng(0.8, 1)}</em></div>
      <p class="src">Нормы — ориентиры из тренерской практики, а не из исследований. Сравнивай себя с собой через цикл.</p>`,
  };
}

function painPage(p: BenchPlan): PageSpec | null {
  if (!p.painNotes.length) return null;
  return {
    sec: 'если болит',
    body: `<span class="lab">поправки · ${PAIN_NAME[p.input.pain]}</span><h2>программа<br>с поправкой.</h2>
      <ul class="chk pn">${p.painNotes.map((t, k) => `<li><i>${k + 1}</i>${esc(t)}</li>`).join('')}</ul>
      ${note('Когда остановиться', 'Боль резкая, во время подхода — останови подход сразу. Ноет больше двух недель, щелчок, отёк или слабость — к врачу или спортивному реабилитологу, программа подождёт.', true)}
      <p class="cap">Я не врач. Эти поправки снижают нагрузку на больное место, но не лечат его.</p>`,
  };
}

/** Оглавление: разделы и сетка недель, всё — ссылки на страницы. wk0 — номер страницы первой недели после вставки оглавления. */
function tocPage(pages: PageSpec[], wk0: number, weeks: BenchWeek[]): PageSpec {
  const n = (i: number) => i + 2; // +1 за счёт счёта с единицы, +1 за само оглавление
  const row = (t: string, pg: number) => `<a class="tr" href="#p${pg}"><b>${esc(t)}</b><span>${String(pg).padStart(2, '0')}</span></a>`;
  const rows = pages.map((pg, i) => ({ pg, i })).filter(({ pg }) => pg.toc);
  const before = rows.filter(({ i }) => i < wk0 - 1).map(({ pg, i }) => row(pg.toc!, n(i))).join('');
  const after = rows.filter(({ i }) => i >= wk0 - 1).map(({ pg, i }) => row(pg.toc!, n(i))).join('');
  const grid = weeks.map((wk, k) => `<a class="wk${wk.kind === 'test' || wk.kind === 'peak' ? ' o' : wk.kind === 'deload' ? ' g' : ''}" href="#p${wk0 + k + 1}"><b>${wk.n}</b><span>${wk.kind === 'test' ? 'проверка' : esc(wk.phase)}</span></a>`).join('');
  return {
    sec: 'оглавление',
    body: `<span class="lab">нажми на строку — откроется страница</span><h2>оглавление.</h2>
      <div class="toc">${before}</div>
      <span class="lab" style="margin-top:14px">недели программы</span>
      <div class="wks">${grid}</div>
      <div class="toc">${after}</div>
      <p class="cap">Вверху каждой страницы есть «↑ оглавление» — оно вернёт сюда.</p>`,
  };
}

export function planHtml(p: BenchPlan, name: string, preview = false): string {
  const inp = p.input;
  const who = esc(name.trim().slice(0, 40) || 'тебя');
  const weeksN = p.weeks.length;
  const first = p.weeks[0]!.days[0]!.items[0]!;
  const fk = first.kg ?? r25(p.e1rm * 0.75);
  const pages: PageSpec[] = [];

  // 1 · обложка
  pages.push({ bare: true, pv: true, body: `<div class="cv">
    <div class="cvh"><span>персональная программа<br><b>для: ${who}</b></span><span>${esc(p.kind)}, ${weeksN} недель<br>${inp.days} жимовых дня в неделю</span><span>Рома<br>жим 205 без химии</span></div>
    <h1 class="c1">система</h1>
    <div class="big" style="font-size:${kg(p.goal[1]).length <= 3 ? 230 : kg(p.goal[1]).length === 4 ? 180 : 150}px">${kg(p.goal[1])}<i>кг</i></div>
    <p class="bigs">ориентир к ${weeksN}-й неделе: ${kg(p.goal[0])}–${kg(p.goal[1])} кг<br>сейчас около ${kg(p.e1rm)} на один раз</p>
    <h1 class="c2">жима.</h1>
    <div class="cvf"><p>Каждый вес в этом файле посчитан из твоих цифр: веса тела, жима, дней в неделю и слабой точки.</p><div class="cvb">@roma_baza_bot</div></div>
  </div>` });

  // 2 · твои данные
  pages.push({ sec: 'твои данные', toc: 'Твои цифры', pv: true, body: `<span class="lab">что ты рассказал</span><h2>твои цифры.</h2>
    <div class="nums">
      <div><b>${kg(inp.bw)}<small> кг</small></b><span>вес тела</span></div>
      <div><b>${kg(inp.weight)}<small>×${inp.reps}</small></b><span>жим сейчас</span></div>
      <div class="b"><b>${kg(p.e1rm)}</b><span>максимум на раз, расчёт</span></div>
      <div><b style="font-size:36px;padding-top:12px">${levelName(inp.bw, p.e1rm, inp.female)}</b><span>уровень по таблице StrengthLog</span></div>
    </div>
    ${levelBar(inp.bw, p.e1rm, inp.female)}
    <p class="cap" style="margin:4px 0 12px">Слабая точка: ${WEAK_NAME[inp.weak]} · боль: ${PAIN_NAME[inp.pain]} · стаж: ${EXP_NAME[inp.exp]}${inp.weeks ? ` · дата через ${inp.weeks} нед.` : ''}</p>
    <span class="lab">что это значит для программы</span>
    ${steps(p.reasons.slice(0, 4).map((r) => { const [a, ...b] = r.split('. '); return [`${a!.replace(/\.$/, '')}.`, b.join('. ')]; }))}` });

  // 3 · как пользоваться
  pages.push({ sec: 'как пользоваться', toc: 'Как пользоваться', body: `${img('r1', 300, `margin:0 -${M}px 18px`)}<span class="lab">как пользоваться</span><h2>пять правил.</h2>
    ${steps([
      ['Веса — уже твои', 'Округлены вниз до 2,5 кг. Не прибавляй сверх плана, даже если идёт легко.'],
      ['Запас 1–2 повтора', 'В каждом подходе мог бы сделать ещё один-два. Отказ не нужен.'],
      ['Не идёт — оставь вес', 'Не сделал все повторы — повтори эту неделю, а не следующую.'],
      ['Пропустил неделю', 'Вернись на неделю назад и иди дальше по плану.'],
      ['Отдых', `Жим — 3–4 минуты, подсобка — 1,5–2. Разминка перед первым подходом: гриф×10, ${kg(r25(fk * 0.5))}×5, ${kg(r25(fk * 0.75))}×3.`],
    ])}` });

  // 4 · обзор
  pages.push({ sec: 'обзор', toc: 'Обзор цикла', body: `<span class="lab">${esc(p.kind)} программа · ${weeksN} недель</span><h2>${esc(p.title.toLowerCase())}.</h2>${overview(p.weeks)}
    <p class="cap">Синее — пик и проверка, серое — разгрузка. Тяжесть растёт не каждую неделю, и это нормально: разгрузка нужна, чтобы сила проявилась.</p>
    ${note('Главное правило цикла', 'Не меняй программу на середине. Даже если кажется, что легко. Выводы — после проверки.', true)}` });

  // недели
  const wk0 = pages.length;
  for (const wk of p.weeks) pages.push(wk.kind === 'test' ? testPage(p) : weekPage(p, wk));
  pages[wk0]!.pv = true;

  // слабая точка, техника, боль
  pages.push({ ...weakPage(p), toc: 'Слабая точка' });
  pages.push({ sec: 'техника', toc: 'Техника', body: `<span class="lab">техника · вид сбоку</span><h2>как должно быть.</h2>${SIDE}<span class="lab">вид спереди, гриф на груди</span>${GRIP}` });
  pages.push({ sec: 'техника', body: `<span class="lab">сетап · перед каждым подходом</span><h2>шесть шагов.</h2>
    <ol class="six">${[['Глаза под грифом', 'лёг так, чтобы гриф был над глазами'], ['Хват', 'мизинцы и указательные — на одних и тех же отметках'], ['Лопатки', 'свёл и опустил, будто убираешь в задние карманы'], ['Стопы', 'позади коленей, вся стопа давит в пол'], ['Дуга', 'грудь вверх к грифу, таз касается скамьи'], ['Вдох и снятие', 'вдох в живот, снял на прямые руки, пауза секунда']].map(([t, d], k) => `<li><i>${k + 1}</i><div><b>${t}</b><span>${d}</span></div></li>`).join('')}</ol>
    ${img('grip', 220, 'margin-top:16px')}` });
  const pain = painPage(p);
  if (pain) pages.push({ ...pain, toc: 'Если болит' });

  // восстановление
  const pr = [Math.round(inp.bw * 1.6), Math.round(inp.bw * 2.2)];
  pages.push({ sec: 'восстановление', toc: 'Еда и сон', body: `${img('food', 200, 'margin-bottom:16px')}<span class="lab">еда и сон под твой вес</span><h2>топливо.</h2>
    <div class="pr">
      <div><span>белок в день</span><b>${pr[0]}–${pr[1]} г</b></div>
      <div><span>калории</span><b style="font-size:20px">+200–300 ккал, если вес стоит</b></div>
      <div><span>креатин</span><b>3–5 г</b></div>
      <div><span>сон</span><b>7–9 ч</b></div>
    </div>
    <p class="cap">Худеешь — рекорды отложи: на дефиците жим держат, а не растят. Креатин моногидрат каждый день; есть болезни почек или другие хронические — сначала врач.</p>` });
  pages.push({ sec: 'восстановление', toc: 'Сигналы разгрузки', body: `<span class="lab">когда отдыхать не по плану</span><h2>сигналы<br>разгрузки.</h2>
    <ul class="chk">${['Три ночи подряд меньше 6 часов сна', 'Разминочный вес кажется тяжёлым', 'Вес на тройках упал две тренировки подряд', 'Ноют локти или плечо больше недели', 'Не хочется в зал третью тренировку подряд'].map((t, k) => `<li><i>${k + 1}</i>${t}</li>`).join('')}</ul>
    ${note('Два пункта и больше', 'Сделай неделю как разгрузочную из программы, потом продолжай с того места, где остановился.', true)}` });

  // журнал
  pages.push({ sec: 'журнал', toc: 'Журнал до и после', body: `<span class="lab">журнал цикла</span><h2>до и после.</h2>
    <table class="log"><tr><th></th><th>до</th><th>после</th></tr>
      <tr><td>Жим, максимум</td><td>${kg(p.e1rm)}</td><td></td></tr>
      <tr><td>Жим, ${inp.reps > 1 ? `на ${inp.reps}` : 'на 1'}</td><td>${kg(inp.weight)}</td><td></td></tr>
      <tr><td>Вес тела</td><td>${kg(inp.bw)}</td><td></td></tr>
      <tr><td>Пауза 2 с, на 3</td><td></td><td></td></tr>
      <tr><td>Узкий хват, на 3</td><td></td><td></td></tr>
      <tr><td>Слабая точка</td><td style="font-size:13px">${WEAK_NAME[inp.weak]}</td><td></td></tr>
    </table>
    <p class="cap">Пиши каждый подход: вес × повторы и запас. Проще всего в Setly — приложение само подскажет, когда прибавлять.</p>` });

  // дальше
  pages.push({ sec: 'дальше', toc: 'Что дальше', body: `${img('r2', 340, `margin:0 -${M}px 20px`)}<span class="lab">после проверки</span><h2>что дальше.</h2>
    <div class="nx">
      <div><b>Новый максимум — в бот</b><span>Напиши @roma_baza_bot новый вес и жим — посчитаю следующий цикл.</span></div>
      <div><b>Личное ведение</b><span>Хочешь, чтобы я вёл тебя сам: программа под тебя, разбор техники по видео. Напиши боту «ведение».</span></div>
    </div>
    <p class="sign">Сила — это терпение, которое записали в журнал. <b>Рома</b></p>` });

  // оглавление второй страницей: каждая строка — ссылка (Chromium делает из #якорей переходы внутри PDF)
  pages.splice(1, 0, tocPage(pages, wk0 + 1, p.weeks));

  const total = pages.length;
  const html = pages.map((pg, i) => {
    const cls = ['pg', pg.blue && 'blue', pg.cls].filter(Boolean).join(' ');
    const num = `${String(i + 1).padStart(2, '0')}/${total}`;
    const head = pg.bare ? '' : `<header><span>система жима.</span><span>${esc(pg.sec ?? '')}</span>${i === 1 ? `<span>${num}</span>` : `<a class="up" href="#toc">↑ оглавление · ${num}</a>`}</header>`;
    return `<section class="${cls}" id="${i === 1 ? 'toc' : `p${i + 1}`}">${head}<div class="${pg.bare ? 'full' : 'in'}">${pg.body}</div></section>`;
  }).filter((_, i) => !preview || pages[i]!.pv).join('');
  return `<!doctype html><html lang="ru"><head><meta charset="utf-8"><style>${css()}</style></head><body>${html}</body></html>`;
}

/* ------------------------------ печать ------------------------------ */

const RENDER_TIMEOUT_MS = 10_000;

function chromiumPath(): string | undefined {
  const path = process.env.CHROMIUM_PATH?.trim();
  if (path) {
    try {
      accessSync(path, constants.X_OK);
    } catch (cause) {
      throw new Error(`CHROMIUM_PATH не указывает на исполняемый Chromium: ${path}`, { cause });
    }
  }
  return path || undefined;
}

let queue: Promise<unknown> = Promise.resolve();

type Page = import('playwright-core').Page;
/** Последовательный рендер ограничивает расход памяти на VPS. */
function withPage<T>(w: number, h: number, scale: number, fn: (page: Page) => Promise<T>): Promise<T> {
  const job = queue.then(async () => {
    const { chromium } = await import('playwright-core');
    const browser = await chromium.launch({
      executablePath: chromiumPath(),
      timeout: RENDER_TIMEOUT_MS,
      args: ['--disable-dev-shm-usage', '--disable-gpu', '--renderer-process-limit=1'],
    });
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: scale });
      page.setDefaultTimeout(RENDER_TIMEOUT_MS);
      return await Promise.race([
        fn(page),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error('Chromium: превышено время рендера')), RENDER_TIMEOUT_MS);
        }),
      ]);
    } finally {
      clearTimeout(timer);
      await browser.close().catch(() => undefined);
    }
  });
  queue = job.catch(() => undefined);
  return job;
}

async function load(page: Page, html: string) {
  await page.setContent(html, { waitUntil: 'load' });
  await page.evaluate(() => (document as unknown as { fonts: { ready: Promise<unknown> } }).fonts.ready.then(() => undefined));
}

export function renderPlanPdf(p: BenchPlan, name: string): Promise<Buffer> {
  return withPage(W, H, 1, async (page) => {
    await load(page, planHtml(p, name));
    return page.pdf({ width: `${W}px`, height: `${H}px`, printBackground: true });
  });
}

/**
 * Превью его программы до оплаты (Рома 12.11.2026: «чтобы больше раскрывалось, что будет в файле»):
 * обложка, «твои цифры» и первая неделя — картинками из того же HTML, что и PDF.
 */
export function renderPlanPreviews(p: BenchPlan, name: string): Promise<Buffer[]> {
  return withPage(W, H, 2, async (page) => {
    await load(page, planHtml(p, name, true));
    const pages = page.locator('section.pg');
    const out: Buffer[] = [];
    for (const i of [0, 1, 2]) out.push(await pages.nth(i).screenshot({ type: 'jpeg', quality: 85 }));
    return out;
  });
}

/* ------------------------------ карточка уровня ------------------------------ */

export interface LevelCard { bw: number; weight: number; reps: number; max: number; pct: number; reaction: string; level: string; female?: boolean }

/** Карточка результата 1080×1350: её хочется переслать другу — ролики живут отправками. */
export function levelCardHtml(c: LevelCard): string {
  const st = benchStandards(c.bw, c.female);
  const lo = Math.min(st[0]! * 0.8, c.max * 0.9);
  const hi = Math.max(st[4]! * 1.05, c.max * 1.05);
  const x = (v: number) => 20 + ((v - lo) / (hi - lo)) * 940;
  const names = ['5%', '25%', '50%', '75%', '95%'];
  const mx = Math.min(Math.max(x(c.max), 20), 960);
  // эмодзи в карточке нет: «ты крутой 🫡 сильнее 95% зала» → «ты крутой, сильнее 95% зала»
  const react = esc(c.reaction.replace(/\s*[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]+\s*/gu, ', ').replace(/(,\s*)+$/, '').replace(/\s+/g, ' ').trim());
  return `<!doctype html><html><head><meta charset="utf-8"><style>${fonts()}
*{box-sizing:border-box;margin:0;padding:0}body{width:1080px;height:1350px;background:${P};color:${INK};font-family:T;font-feature-settings:'tnum' 1;padding:64px 64px 60px;position:relative;overflow:hidden}
.h{display:grid;grid-template-columns:1fr 1fr auto;border-top:6px solid ${INK};padding-top:14px;font-weight:700;font-size:24px}
.lab{font-weight:700;font-size:30px;margin-top:70px}
.pc{font-weight:900;font-size:430px;letter-spacing:-.08em;line-height:.8;color:${B};margin:24px 0 0 -18px;white-space:nowrap}.pc i{font-style:normal;font-size:200px;letter-spacing:-.04em}
.sub{font-weight:900;font-size:78px;letter-spacing:-.05em;line-height:.95;margin-top:26px}
.re{font-weight:700;font-size:36px;margin-top:22px;border-left:10px solid ${B};padding-left:20px;line-height:1.2}
svg{display:block;width:952px;margin:60px 0 0}
.f{position:absolute;left:64px;right:64px;bottom:60px;display:grid;grid-template-columns:1fr auto;align-items:end;border-top:6px solid ${INK};padding-top:20px}
.f b{font-weight:900;font-size:44px;letter-spacing:-.03em;display:block}.f span{font-weight:600;font-size:26px;display:block;margin-top:6px;opacity:.7}
.cta{background:${INK};color:${P};font-weight:800;font-size:28px;padding:20px 26px;text-align:center;line-height:1.25}
</style></head><body>
<div class="h"><span>сколько ты жмёшь</span><span>по таблице StrengthLog</span><span>жим лёжа</span></div>
<div class="lab">ты сильнее</div>
<div class="pc">${c.pct >= 95 ? '95' : c.pct}<i>%</i></div>
<div class="sub">${c.female ? 'девушек, которые записывают тренировки' : 'тех, кто записывает тренировки'}${c.pct >= 95 ? '. элита.' : ''}</div>
<div class="re">${react}</div>
<svg viewBox="0 0 980 180">
  <rect x="20" y="80" width="940" height="22" fill="${G}"/><rect x="20" y="80" width="${mx - 20}" height="22" fill="${B}"/>
  ${st.map((v, i) => `<rect x="${x(v) - 2}" y="64" width="4" height="54" fill="${INK}"/><text x="${x(v)}" y="150" font-family="T" font-size="24" font-weight="800" text-anchor="middle">${names[i]}</text><text x="${x(v)}" y="176" font-family="T" font-size="20" font-weight="600" text-anchor="middle" opacity=".55">${v} кг</text>`).join('')}
  <circle cx="${mx}" cy="91" r="20" fill="${B}" stroke="${P}" stroke-width="6"/>
  <text x="${Math.min(Math.max(mx, 70), 910)}" y="40" font-family="T" font-size="30" font-weight="900" text-anchor="middle" fill="${B}">ты</text>
</svg>
<div class="f"><div><b>жим ${kg(c.weight)}${c.reps > 1 ? ` × ${c.reps}` : ''} · вес ${kg(c.bw)}</b><span>${c.reps > 1 ? `≈ ${kg(Math.round(c.max * 2) / 2)} кг на раз · ` : ''}уровень «${esc(c.level)}»</span></div><div class="cta">узнай свой<br>@roma_baza_bot</div></div>
</body></html>`;
}

export function renderLevelCard(c: LevelCard): Promise<Buffer> {
  return withPage(1080, 1350, 1, async (page) => {
    await load(page, levelCardHtml(c));
    return page.screenshot({ type: 'jpeg', quality: 90 });
  });
}
