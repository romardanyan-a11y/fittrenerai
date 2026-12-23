import type { BenchDay, BenchItem, BenchPlan, BenchWeek } from '@fit/domain';
import { benchPercentile, benchStandards, levelName } from './baza-level.js';
import {
  ARROW, CREAM, H, INK, M, OR, W,
  barImg, barStage, chips, docHtml, esc, fitNum, kg, logCells, note, photo, platesSvg, platesText, plural, setDots, steps,
  css as docCss,
  type DocPage,
} from './rost-doc.js';
import { PLAN_CSS, foodPage, nextPage, signalsPage } from './rost-pages.js';
import { load, renderDocPdf, withPage, renderPreviews } from './rost-print.js';

/**
 * PDF «Система жима» под одного человека. С 23.12.2026 в стиле «РОСТ» (Рома: «файлы переработать,
 * сделать просто абалденные»): одна тренировка — один экран, в начале каждой недели 3D-штанга
 * с весом этой недели, на каждой тренировке видно, какие блины надеть.
 * Числа считает buildBenchPlan, здесь только облик. Печатает Chromium (renderPlanPdf).
 */

const r25 = (x: number) => Math.max(20, Math.floor(x / 2.5 + 1e-9) * 2.5);
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

const WEAK_NAME = { bottom: 'у груди', middle: 'в середине', top: 'вверху', unknown: 'пока не ясно' } as const;
const PAIN_NAME = { none: 'ничего', shoulder: 'плечо', elbow: 'локоть', wrist: 'кисть' } as const;
const EXP_NAME = { lt1: 'меньше года', y1_3: '1–3 года', gt3: 'больше 3 лет' } as const;

const dayId = (w: number, d: number) => `w${w}d${d}`;
const dayName = (d: BenchDay) => d.title.split(' · ')[1] ?? d.title;
const isBar = (it: BenchItem) => it.kg != null;
const isPre = (it: BenchItem) => Boolean(it.note?.startsWith('перед жимом'));
/** Самый тяжёлый вес недели на штанге. */
const weekTop = (p: BenchPlan, wk: BenchWeek) => (wk.kind === 'test'
  ? p.goal[0]
  : Math.max(...wk.days.flatMap((d) => d.items.map((it) => it.kg ?? 0))));
/** Сколько килограммов пройдёт через штангу: вес × подходы × повторы. */
const tonnage = (days: BenchDay[]) => days.reduce((s, d) => s + d.items.reduce((q, it) => q + (it.kg ? it.kg * it.sets * Number(it.reps) : 0), 0), 0);
const tons = (x: number) => (x >= 10_000 ? String(Math.round(x / 1000)) : kg(Math.round(x / 100) / 10));

/** Разминка перед первым рабочим подходом: гриф, половина, три четверти; на тяжёлых ещё 90 %. */
function warmup(work: number): Array<[number, number]> {
  const all: Array<[number, number]> = [[20, 10], [r25(work * 0.5), 5], [r25(work * 0.75), 3], ...(work >= 100 ? [[r25(work * 0.9), 1] as [number, number]] : [])];
  return all.filter(([w], i) => w < work && (i === 0 || w > all[i - 1]![0]));
}

/** На что смотреть сегодня: по одной подсказке на тренировку, по кругу. */
const CUES: Array<[string, string]> = [
  ['лопатки', 'свёл и опустил, будто убираешь в задние карманы. Держишь до конца подхода.'],
  ['стопы', 'вся стопа давит в пол от первого повтора до последнего.'],
  ['хват', 'мизинцы на одних и тех же отметках. Кисть ровно над локтем.'],
  ['вдох', 'набрал воздух в живот до того, как снял гриф со стоек.'],
  ['касание', 'гриф приходит в одно и то же место: низ груди.'],
  ['дуга', 'грудь тянется к грифу, таз остаётся на скамье.'],
  ['кисть', 'гриф лежит на основании ладони, над предплечьем.'],
];
const WEAK_CUE: Record<string, [string, string]> = {
  bottom: ['пауза', 'гриф лёг и замер, раз-два. Лопатки и ноги держат напряжение.'],
  middle: ['стоп', 'остановился в 3 см над грудью, секунда, и вверх.'],
  top: ['трицепс', 'локти ближе к телу, гриф касается чуть ниже обычного.'],
  unknown: ['пауза', 'гриф лёг и замер, раз-два. Лопатки и ноги держат напряжение.'],
};

/* ------------------------------ графика ------------------------------ */

/** Где ты среди тех, кто записывает тренировки: шкала StrengthLog и твоя отметка. */
function levelBar(bw: number, max: number, female = false): string {
  const st = benchStandards(bw, female);
  const lo = Math.min(st[0]! * 0.8, max * 0.9);
  const hi = Math.max(st[4]! * 1.05, max * 1.05);
  const x = (v: number) => 4 + ((v - lo) / (hi - lo)) * 480;
  const names = ['новичок', 'начин.', 'средний', 'сильный', 'элита'];
  const t = (px: number, y: number, s: number, v: string | number, o = '') => `<text x="${px.toFixed(1)}" y="${y}" font-family="I" font-size="${s}" text-anchor="middle" fill="${CREAM}" ${o}>${v}</text>`;
  const mx = x(max);
  return `<svg viewBox="0 0 488 96" class="dia">
    <rect x="4" y="38" width="480" height="12" rx="6" fill="#fff7eb" fill-opacity=".14"/><rect x="4" y="38" width="${Math.max(12, mx - 4).toFixed(1)}" height="12" rx="6" fill="${OR}"/>
    ${st.map((v, i) => `<rect x="${(x(v) - 1).toFixed(1)}" y="38" width="2" height="12" fill="#080607"/>${t(x(v), 70, 11.5, names[i]!, 'font-weight="700" fill-opacity=".8"')}${t(x(v), 87, 11.5, v, 'font-weight="600" fill-opacity=".55"')}`).join('')}
    <circle cx="${mx.toFixed(1)}" cy="44" r="11" fill="${CREAM}" stroke="${OR}" stroke-width="5"/>
    ${t(Math.min(Math.max(mx, 34), 454), 22, 16, `ты · ${kg(Math.round(max * 2) / 2)}`, 'font-weight="800"')}
  </svg>`;
}

/** Обзор: столбик на неделю, высота — самый тяжёлый вес недели, счёт от пустого грифа. */
function overview(p: BenchPlan): string {
  const n = p.weeks.length;
  const top = p.weeks.map((wk) => weekTop(p, wk));
  const bw = 488 / n;
  const base = 400;
  const k = 340 / (Math.max(...top) - 20 || 1);
  return `<svg viewBox="0 0 488 432" class="dia">${p.weeks.map((wk, i) => {
    const h = Math.max(6, (top[i]! - 20) * k);
    const hot = wk.kind === 'test' || wk.kind === 'peak';
    const cx = i * bw + bw / 2;
    const w = bw - (n > 11 ? 5 : 8);
    return `<a href="#w${wk.n}"><path d="M${(cx - w / 2).toFixed(1)} ${base}V${(base - h + 6).toFixed(1)}q0 -6 6 -6h${(w - 12).toFixed(1)}q6 0 6 6V${base}Z" fill="${hot ? OR : CREAM}" fill-opacity="${hot ? 1 : wk.kind === 'deload' ? 0.16 : 0.42}"/>
      <text x="${cx.toFixed(1)}" y="${(base - h - 9).toFixed(1)}" font-family="O" font-weight="700" font-size="${n > 11 ? 14 : n > 8 ? 17 : 20}" text-anchor="middle" fill="${CREAM}">${kg(top[i]!)}</text>
      <text x="${cx.toFixed(1)}" y="${base + 24}" font-family="I" font-weight="700" font-size="14" text-anchor="middle" fill="${CREAM}" fill-opacity=".7">${wk.n}</text></a>`;
  }).join('')}<path d="M0 ${base}H488" stroke="${CREAM}" stroke-opacity=".4" stroke-width="1.5"/></svg>`;
}

/** Хват спереди: где должна быть кисть относительно локтя. */
const GRIP = (() => {
  const one = (ox: number, hand: number, elb: number, ok: boolean, t: string, sub: string) => {
    const c = ox + 72;
    return `<g><ellipse cx="${c}" cy="92" rx="34" ry="25" fill="#d9cfc3"/><rect x="${ox - 2}" y="31" width="148" height="6" rx="3" fill="${INK}"/><rect x="${ox - 2}" y="12" width="8" height="44" rx="3" fill="${INK}"/><rect x="${ox + 138}" y="12" width="8" height="44" rx="3" fill="${INK}"/>
    ${[-1, 1].map((k) => `<path d="M${c + k * 31} 84 ${c + k * elb} 108" stroke="#d9cfc3" stroke-width="12" stroke-linecap="round"/><path d="M${c + k * hand} 36 ${c + k * elb} 108" stroke="${ok ? OR : '#8d8683'}" stroke-width="10" stroke-linecap="round"/>`).join('')}
    ${ok ? `<path d="M${c - hand} 42V124M${c + hand} 42V124" stroke="${INK}" stroke-width="1.5" stroke-dasharray="3 4"/>` : ''}
    <text x="${ox}" y="154" font-family="O" font-size="23" font-weight="700" fill="${ok ? '#e04d08' : INK}">${t}</text><text x="${ox}" y="172" font-family="I" font-size="13" font-weight="600" fill="${INK}" fill-opacity=".7">${sub}</text></g>`;
  };
  return `<svg viewBox="-4 6 492 172" class="dia">${one(0, 52, 52, true, 'ТАК', 'локти под кистями')}${one(168, 62, 44, false, 'ШИРОКО', 'локти ближе кистей')}${one(336, 34, 56, false, 'УЗКО', 'локти дальше кистей')}</svg>`;
})();

/* ------------------------------ страницы ------------------------------ */

const srs = (it: BenchItem) => `${it.sets}<em>×</em>${it.reps}`;

/** Карточка жима: вес, блины на сторону, подходы. big — главный подход дня. */
function benchCard(it: BenchItem, big: boolean, rest: string, many = false): string {
  const w = it.kg!;
  const t = kg(w);
  const sub = it.note === 'добивка' ? 'добивка' : it.note?.startsWith('верхний') ? 'верхний подход, с запасом' : rest;
  if (!big) {
    return `<div class="mc sm"><div class="nm">${esc(it.name)}<span>${sub}</span></div><div class="bg"><div class="kg">${t}<i>кг</i></div><div class="side">на каждую сторону<b>${platesText(w)}</b></div></div><div class="bt"><div class="sr">${srs(it)}</div>${setDots(it.sets)}</div></div>`;
  }
  return `<div class="mc"><div class="nm">${esc(it.name)}<span>${sub}</span></div>
    <div class="bg"><div class="kg" style="font-size:${fitNum(t, many ? 190 : 208, many ? 100 : 150)}px">${t}<i>кг</i></div><div class="side">${platesSvg(w, many ? 0.86 : 1)}на каждую сторону</div></div>
    <div class="bt"><div class="sr">${srs(it)}</div>${setDots(it.sets)}</div></div>`;
}

function accRow(it: BenchItem): string {
  return `<div><div class="h"><b>${esc(it.name)}</b><span>${srs(it)}</span></div>${logCells(it.sets)}</div>`;
}

/** Одна тренировка — один экран. */
function dayPage(p: BenchPlan, wk: BenchWeek, di: number, next: [string, string] | null): DocPage {
  const d = wk.days[di]!;
  const bars = d.items.filter(isBar);
  const pre = d.items.filter(isPre);
  const acc = d.items.filter((it) => !isBar(it) && !isPre(it));
  const light = wk.kind === 'test';
  const speed = bars.some((it) => it.note?.startsWith('отдых 1,5'));
  const weakDay = p.input.tier !== 'low' && bars[0] && !bars[0].main && !speed && bars[0].name !== 'Жим лёжа';
  const cue: [string, string] = !bars.length ? ['контроль', 'вниз спокойно, без рывков. Два последних повтора тяжёлые, но чистые.']
    : speed ? ['скорость', 'вниз спокойно, вверх как можно быстрее. Отдых полторы минуты.']
    : light ? ['без усталости', 'сегодня только размяться. Все силы остаются на проверку.']
    : weakDay ? WEAK_CUE[p.input.weak]!
    : CUES[((wk.n - 1) * wk.days.length + di) % CUES.length]!;
  const rest = speed ? 'отдых 1,5 мин' : light ? 'легко' : 'отдых 3–4 мин';
  const many = acc.length + (bars.length - 1) * 1.6 > 2.5;
  const wu = bars[0] ? warmup(bars[0].kg!) : [];
  return {
    id: dayId(wk.n, di + 1), tone: 'light', sec: `неделя ${wk.n}, ${wk.phase}`, cls: many ? 'many' : '',
    body: `<div class="dh"><h2>${cap(dayName(d))}</h2><div>неделя ${wk.n}<br>день ${di + 1}</div></div>
      ${pre.map((it) => `<div class="pre"><b>Сначала:</b> ${esc(it.name.toLowerCase())}, ${it.sets}×${it.reps}, легко</div>`).join('')}
      ${wu.length ? `<div class="wu"><div class="t">раз-<br>минка</div>${wu.map(([w, r]) => `<div><b>${kg(w)}</b><span>${w === 20 ? 'гриф, ' : ''}×${r}</span></div>`).join('')}</div>` : ''}
      ${bars.map((it, i) => benchCard(it, i === 0, rest, many)).join('')}
      ${!bars.length ? `<div class="ph lt" style="height:176px;margin-bottom:8px"><img src="${photo('dumbbells')}" style="object-position:50% 26%"></div>` : ''}
      <div class="al">${bars.length ? 'после жима' : 'упражнения'}<span>запас 2 повтора, отдых 2 мин</span></div>
      <div class="ac">${acc.map(accRow).join('')}</div>
      <div class="cu"><b>${cue[0]}</b>${cue[1]}</div>
      ${many ? '' : '<div class="wr"><div>как прошло</div></div>'}
      <div class="nxt">${next ? `<a href="#${next[0]}">${next[1]}${ARROW}</a>` : ''}</div>`,
  };
}

function weekPage(p: BenchPlan, wk: BenchWeek): DocPage {
  const top = weekTop(p, wk);
  const hot = wk.kind === 'peak' || wk.kind === 'test';
  const sub = {
    load: 'Каждый подход с запасом 1–2 повтора. Сделал всё чисто, значит неделя засчитана.',
    deload: 'Веса и подходов специально меньше. Ничего не добавляй: сила проявится после отдыха.',
    peak: 'Самые тяжёлые веса цикла. Верхний подход с запасом, потом добивка.',
    test: 'Лёгкая тренировка, день отдыха и проверка. Ради неё всё и было.',
  }[wk.kind];
  const heavy = wk.days.flatMap((d) => d.items).filter((it) => it.kg === top)[0];
  return {
    id: `w${wk.n}`, tone: hot ? 'orange' : 'dark', sec: `неделя ${wk.n} из ${p.weeks.length}`, cls: `pw${wk.kind === 'deload' ? ' g' : ''}`,
    body: `<div class="wh"><h1${wk.n > 9 ? ' style="font-size:74px"' : ''}>Неделя ${wk.n}</h1><span class="tag">${esc(wk.phase)}</span></div><p>${sub}</p>
      <div class="grow"></div>
      ${barStage(kg(top), top, { h: 600 - wk.days.length * 54, max: 280, color: wk.kind === 'deload' ? '#6d6461' : CREAM })}
      <div class="sd">${wk.kind === 'test' ? `твой ориентир на проверке: ${kg(top)} кг` : `самый тяжёлый подход: ${kg(top)} кг${heavy ? ` на ${heavy.reps} ${plural(Number(heavy.reps), 'повтор', 'повтора', 'повторов')}` : ''}`}<small>на каждую сторону ${platesText(top)}</small></div>
      <div class="dl">${wk.days.map((d, i) => {
        const b = d.items.find(isBar);
        return `<a href="#${wk.kind === 'test' && i === 1 ? 'test' : dayId(wk.n, i + 1)}">${cap(dayName(d))}<b>${b ? `${kg(b.kg!)}<em>${b.sets}×${b.reps}</em>` : wk.kind === 'test' ? '3<em>попытки</em>' : ''}</b>${ARROW}</a>`;
      }).join('')}</div>
      <div class="pgs">${p.weeks.map((x) => `<i class="${x.n <= wk.n ? 'on' : ''}"></i>`).join('')}</div>`,
  };
}

function testPage(p: BenchPlan): DocPage {
  const e = p.e1rm;
  const lad: Array<[number, number]> = ([[20, 10], [r25(e * 0.4), 5], [r25(e * 0.6), 3], [r25(e * 0.75), 1], [r25(e * 0.85), 1]] as Array<[number, number]>).filter(([w], i, a) => i === 0 || w > a[i - 1]![0]);
  return {
    id: 'test', sec: `неделя ${p.weeks.length}, проверка`,
    body: `<h2>День <em>проверки</em></h2><span class="lab">разминка</span>
      <div class="lad">${lad.map(([w, r], i) => `<div style="height:${52 + i * 9}px"><b>${kg(w)}</b><span>${i === 0 ? 'гриф, ' : ''}×${r}</span></div>`).join('')}</div>
      <span class="lab">три попытки</span>
      <div class="at">${p.attempts.map((a, i) => `<div class="${i === 2 ? 'o' : ''}"><div><span class="t">${esc(a.label)}</span><b>${kg(a.kg)}<i>кг</i></b><span>${esc(a.note)}</span></div>${i === 2 ? `<img src="${barImg(a.kg)}" style="width:200px;height:118px;object-fit:cover;margin:-4px -18px -4px 0">` : platesSvg(a.kg, 0.74)}</div>`).join('')}</div>
      <div class="grow"></div>
      ${note('Правила дня', 'В разминке отдыхай 3–4 минуты, между попытками 5–6. Вторая ушла тяжело: третью не делай. Страхующий берёт гриф только по команде.')}
      <p class="cap" style="margin-top:12px">За день до проверки отдых. Еда и сон как обычно, без экспериментов.</p>`,
  };
}

function weakPage(p: BenchPlan): DocPage {
  const r3 = p.e1rm / 1.1; // примерно максимум на 3
  const rng = (a: number, b: number) => `${kg(r25(r3 * a))}–${kg(r25(r3 * b))}`;
  const weak = p.input.weak;
  const cues: Record<string, Array<[string, string]>> = {
    bottom: [['Пауза по-настоящему', 'Гриф лёг на грудь и замер, мысленно раз-два. Потом жми.'], ['Держи напряжение', 'Лопатки и ноги работают всю паузу, грудь не проваливается.']],
    middle: [['Стоп над грудью', 'Опускай как обычно и остановись в 3 см, не касаясь. Секунда, и вверх.'], ['Траектория та же', 'Гриф идёт к низу груди, как в обычном жиме.']],
    top: [['Хват на ширине плеч', 'Уже не надо: ломает кисти и локти.'], ['Локти ближе к телу', 'Жмёшь трицепсом, гриф касается чуть ниже, чем обычно.']],
    unknown: [['Пауза по-настоящему', 'Гриф лёг на грудь и замер, раз-два. Потом жми.'], ['Проверь себя на 5-й неделе', 'Цифры ниже покажут, где слабо. В следующем цикле поменяешь вариацию.']],
  };
  const row = (a: string, b: string, c: string) => `<div class="nr"><b>${a}</b><span>${b}</span><em>${c}</em></div>`;
  return {
    id: 'weak', tone: 'light', sec: 'слабая точка', toc: 'Слабая точка',
    body: `<span class="lab" style="color:#c93c00">встаёшь ${WEAK_NAME[weak]}</span><h2 style="font-size:${p.variation.split(':')[0]!.length > 22 ? 40 : 52}px">${esc(p.variation.split(':')[0]!.replace(/\s*\(.*\)/, ''))}</h2>
      ${steps(cues[weak]!)}
      <h3 style="margin:26px 0 4px">Проверь себя</h3><p class="cap" style="margin-bottom:12px">Максимум на три повтора в каждом упражнении. Ниже нормы, значит слабое место там.</p>
      ${row('Обычный жим', 'от него считаем остальные', `${kg(r25(r3))}`)}
      ${row('Пауза 2 секунды', 'меньше: слабый старт с груди', rng(0.9, 0.95))}
      ${row('Узкий хват', 'меньше: не хватает трицепса', rng(0.85, 0.92))}
      ${row('Тяга штанги в наклоне', 'меньше: спина не держит гриф', rng(0.8, 1))}
      <div class="grow"></div>
      <p class="src">Нормы взяты из тренерской практики, исследований по ним нет. Сравнивай себя с собой через цикл.</p>`,
  };
}

function painPage(p: BenchPlan): DocPage | null {
  if (!p.painNotes.length) return null;
  return {
    id: 'pain', tone: 'light', sec: 'если болит', toc: 'Если болит',
    body: `<span class="lab" style="color:#c93c00">поправки в твоей программе</span><h2>Бережём ${PAIN_NAME[p.input.pain]}</h2>
      ${steps(p.painNotes.map((t) => { const [a, ...b] = t.split(': '); return b.length ? [a!, cap(b.join(': '))] : [t]; }))}
      <div class="grow"></div>
      ${note('Когда остановиться', 'Боль резкая прямо в подходе: останови подход сразу. Ноет больше двух недель, есть щелчок, отёк или слабость: к врачу или спортивному реабилитологу. Программа подождёт.')}
      <p class="cap" style="margin-top:12px">Я не врач. Поправки снижают нагрузку на больное место, но не лечат его.</p>`,
  };
}

/** Вся программа на одном экране: недели × дни, каждая клетка ведёт на тренировку. */
function tocPage(p: BenchPlan, links: Array<[string, string]>): DocPage {
  const days = p.input.days;
  const n = p.weeks.length;
  // страница 876: заголовок, подпись, строка дней и ссылки внизу; остальное делим на недели
  const rowH = Math.min(62, Math.floor((876 - 66 - 34 - 26 - 14 - Math.ceil(links.length / 2) * 37) / n) - 6);
  const names = p.weeks[0]!.days.map(dayName);
  const cells = p.weeks.map((wk) => {
    const cls = wk.kind === 'test' || wk.kind === 'peak' ? ' o' : wk.kind === 'deload' ? ' g' : '';
    const head = `<a class="w" href="#w${wk.n}"><b>${wk.n}</b><span>${esc(wk.phase)}</span></a>`;
    if (wk.kind === 'test') return `${head}<a class="c" href="#${dayId(wk.n, 1)}"><b>${kg(wk.days[0]!.items[0]!.kg!)}</b><span>лёгкий</span></a><a class="c o" style="grid-column:span ${days - 1}" href="#test"><b>${kg(p.goal[0])}</b><span>проверка</span></a>`;
    return head + wk.days.map((d, i) => {
      const b = d.items.find(isBar);
      return `<a class="c${cls}" href="#${dayId(wk.n, i + 1)}"><b>${b ? kg(b.kg!) : dayName(d)}</b><span>${b ? `${b.sets}×${b.reps}` : 'без штанги'}</span></a>`;
    }).join('');
  }).join('');
  return {
    id: 'toc', sec: 'вся программа',
    body: `<h2 style="margin-bottom:4px">Вся программа</h2><p class="cap" style="margin-bottom:12px">Нажми на клетку, откроется тренировка. Число: вес на штанге.</p>
      <div class="gr${rowH < 40 ? ' tn' : rowH < 48 ? ' th' : ''}" style="grid-template-columns:${rowH < 40 ? 88 : 80}px repeat(${days},1fr);grid-auto-rows:${rowH}px;grid-template-rows:20px"><span></span>${names.map((t) => `<span class="hd">${esc(t)}</span>`).join('')}${cells}</div>
      <div class="grow"></div>
      <div class="ln">${links.map(([id, t]) => `<a href="#${id}">${esc(t)}${ARROW}</a>`).join('')}</div>`,
  };
}

export function planHtml(p: BenchPlan, name: string, preview = false): string {
  const inp = p.input;
  const who = esc(name.trim().slice(0, 40));
  const n = p.weeks.length;
  const workouts = p.weeks.reduce((s, wk) => s + wk.days.length, 0);
  const total = tonnage(p.weeks.flatMap((wk) => wk.days));
  const pct = inp.percentile ?? benchPercentile(inp.bw, p.e1rm, inp.female);
  const now = kg(Math.round(p.e1rm * 2) / 2);
  const goal = kg(p.goal[0]);
  const range = p.goal[1] > p.goal[0] ? `${goal}–${kg(p.goal[1])}` : goal;
  const pages: DocPage[] = [];

  pages.push({ id: 'cover', bare: true, pv: true, body: `<div class="cov">
    <div class="row"><b>РОСТ</b><span>Рома Марданян<br>жим 205 без химии</span></div>
    <h1>Система<br><em>жима</em></h1><div class="for">${who ? `собрана для: <b>${who}</b>` : 'собрана под твои цифры'}</div>
    <div class="grow"></div>
    ${barStage(goal, p.goal[0], { h: 420, max: 330 })}
    <div class="go">ориентир к ${n}-й неделе <b>${range} кг</b><br>сейчас около ${now} на раз</div>
    <div class="fx"><div><b>${n}</b><span>${plural(n, 'неделя', 'недели', 'недель')}</span></div><div><b>${workouts}</b><span>${plural(workouts, 'тренировка', 'тренировки', 'тренировок')} с весами</span></div><div><b>${tons(total)} т</b><span>пройдёт через твою штангу</span></div></div>
  </div>` });

  pages.push({ id: 'you', sec: 'твои цифры', toc: 'Твои цифры', pv: true, body: `<h2>Твои цифры</h2>
    <div class="jump">${now}${ARROW}<b>${goal}</b></div>
    <p style="text-align:center;margin:2px 0 18px;opacity:.8">${kg(inp.weight)} кг${inp.reps > 1 ? ` на ${inp.reps}` : ' на раз'} при весе ${kg(inp.bw)} кг</p>
    <div class="card" style="padding:16px 18px 10px;margin-bottom:8px"><p style="font-weight:800;margin-bottom:8px">Ты сильнее ${pct >= 95 ? '95' : pct}% ${inp.female ? 'девушек' : 'мужчин'} твоего веса, которые записывают тренировки. Уровень: ${levelName(inp.bw, p.e1rm, inp.female)}.</p>${levelBar(inp.bw, p.e1rm, inp.female)}</div>
    <div style="margin:6px 0 14px">${chips([`слабо ${WEAK_NAME[inp.weak]}`.replace('слабо пока не ясно', 'слабая точка: узнаем'), `болит: ${PAIN_NAME[inp.pain]}`, `стаж ${EXP_NAME[inp.exp]}`])}</div>
    ${steps(p.reasons.slice(0, 4).map((r) => { const m = /^(.+?[.:])\s+(.+)$/.exec(r); return m ? [m[1]!.replace(/:$/, '.'), cap(m[2]!)] : [r]; }))}` });

  const first = p.weeks[0]!.days[0]!.items.find(isBar);
  pages.push({ id: 'rules', sec: 'как пользоваться', toc: 'Пять правил', body: `<div class="ph top" style="height:372px;top:-58px"><img src="${photo('press200')}" style="object-position:50% 60%"></div><div style="height:250px;flex:none"></div><h2 style="position:relative">Пять правил</h2>
    ${steps([
      ['Веса уже твои', 'Посчитаны из твоего жима и округлены вниз до 2,5 кг. Сверху не прибавляй, даже если идёт легко.'],
      ['Запас 1–2 повтора', 'В каждом подходе мог бы сделать ещё один-два. В клетки пиши вес и повторы, например 30 × 10.'],
      ['Тяжело? Оставь вес', 'Не сделал все повторы, значит повтори эту неделю и только потом иди дальше.'],
      ['Пропустил неделю', 'Вернись на неделю назад и продолжай по плану.'],
      ['Отдыхай честно', `Жим 3–4 минуты, остальное 2. Перед первым рабочим подходом${first ? ` ${kg(first.kg!)} кг` : ''} всегда разминка: она расписана на каждой тренировке.`],
    ])}<div class="grow"></div><p class="cap">На фото мои чистые 200. Начинал с 60.</p>` });

  pages.push({ id: 'map', sec: 'обзор цикла', toc: 'Обзор цикла', body: `<h2>${{ low: 'Каждую неделю <em>чуть тяжелее</em>', mid: 'Две волны <em>и пик</em>', high: 'Объём, сила, <em>пик</em>' }[inp.tier]}</h2>
    <p style="margin-bottom:14px;opacity:.85">Самый тяжёлый вес каждой недели, кг. Нажми на столбик, откроется неделя.</p>${overview(p)}
    <div style="margin:14px 0 0">${chips(['<i style="display:inline-block;width:10px;height:10px;border-radius:3px;background:rgba(255,247,235,.42);margin-right:7px"></i>набираешь', '<i style="display:inline-block;width:10px;height:10px;border-radius:3px;background:rgba(255,247,235,.2);margin-right:7px"></i>разгрузка', `<i style="display:inline-block;width:10px;height:10px;border-radius:3px;background:${OR};margin-right:7px"></i>пик и проверка`])}</div>
    <div class="grow"></div>
    ${note('Главное правило цикла', 'Дойди до конца, не меняя программу. Даже если кажется, что легко. Выводы сделаем после проверки. На разгрузке вес падает специально: после неё ты сильнее.')}` });

  // порядок тренировок, чтобы на каждой была ссылка на следующую
  const order = p.weeks.flatMap((wk) => wk.days.map((d, i) => ({ wk, d, i })));
  for (const wk of p.weeks) {
    pages.push(weekPage(p, wk));
    wk.days.forEach((d, i) => {
      if (wk.kind === 'test' && i === 1) { pages.push(testPage(p)); return; }
      const k = order.findIndex((o) => o.wk === wk && o.i === i);
      const nx = order[k + 1];
      const link: [string, string] | null = !nx ? null
        : nx.wk.kind === 'test' && nx.i === 1 ? ['test', 'проверка']
        : nx.wk !== wk ? [`w${nx.wk.n}`, `неделя ${nx.wk.n}`]
        : [dayId(wk.n, i + 2), `день ${i + 2}, ${dayName(nx.d)}`];
      pages.push({ ...dayPage(p, wk, i, link), pv: wk.n === 1 });
    });
  }

  pages.push(weakPage(p));
  const pts: Array<[number, number]> = [[193, 224], [116, 134], [190, 286], [336, 518], [285, 334], [148, 200]];
  pages.push({ id: 'tech', sec: 'техника', toc: 'Техника жима', body: `<div class="ph top" style="height:615px;top:-58px"><img src="${photo('technique')}">${pts.map(([x, y], i) => `<i class="pt" style="font-style:normal;left:${x}px;top:${y}px">${i + 1}</i>`).join('')}</div><div style="height:520px;flex:none"></div>
    <h2 style="position:relative;margin-bottom:12px">Шесть точек</h2>
    <div class="six">${[['Глаза под грифом', 'лёг так, чтобы гриф был прямо над глазами'], ['Хват', 'мизинцы на одних и тех же отметках'], ['Лопатки', 'свёл и опустил, будто в задние карманы'], ['Стопы', 'вся стопа давит в пол весь подход'], ['Дуга', 'грудь к грифу, таз касается скамьи'], ['Предплечье', 'вертикально: кисть ровно над локтем']].map(([t, d], i) => `<div><i>${i + 1}</i><b>${t}</b><span>${d}</span></div>`).join('')}</div>` });
  pages.push({ id: 'grip', tone: 'light', sec: 'техника', body: `<h2>Какой <span style="color:#e04d08">хват</span> твой</h2>
    <p style="margin-bottom:16px">Посмотри спереди, когда гриф лежит на груди. Предплечья должны стоять вертикально.</p>
    <div class="card" style="padding:18px 16px 14px;margin-bottom:20px">${GRIP}</div>
    <h3 style="margin-bottom:8px">Один повтор</h3>
    ${steps([['Снял и замер', 'Вдох в живот, снял на прямые руки, секунда тишины.'], ['Вниз под контролем', 'Гриф идёт к низу груди. Локти под грифом.'], ['Коснулся', 'Мягко, без отбива. Лопатки прижаты.'], ['Вверх и чуть назад', 'Ноги давят в пол, гриф возвращается над плечи.']])}
    <div class="grow"></div>${note('Сними себя сбоку', 'Телефон на уровне скамьи, один рабочий подход в неделю. Сверь с шестью точками: так ошибки видно сразу.')}` });
  const pain = painPage(p);
  if (pain) pages.push(pain);
  pages.push(foodPage(inp.bw), signalsPage());


  pages.push({ id: 'log', tone: 'light', sec: 'до и после', toc: 'До и после', body: `<h2>До <span style="color:#e04d08">и после</span></h2><p style="margin-bottom:16px">Заполни справа в день проверки.</p>
    <table class="lg"><tr><th></th><th>до</th><th>после</th></tr>
      <tr><td>Жим на раз</td><td>${now}</td><td></td></tr>
      <tr><td>${inp.reps > 1 ? `Жим на ${inp.reps}` : 'Рабочий жим'}</td><td>${kg(inp.weight)}</td><td></td></tr>
      <tr><td>Вес тела</td><td>${kg(inp.bw)}</td><td></td></tr>
      <tr><td>Пауза 2 с, на три</td><td></td><td></td></tr>
      <tr><td>Узкий хват, на три</td><td></td><td></td></tr>
      <tr><td>Встаю</td><td style="font-family:I;font-size:15px">${WEAK_NAME[inp.weak]}</td><td></td></tr>
    </table>
    <div class="wr"><div>что получилось</div><div></div><div>что поменять в следующем цикле</div><div></div></div>
    <div class="grow"></div><p class="cap">Веса удобно вести в Setly: приложение само подскажет, когда прибавлять.</p>` });


  pages.push(nextPage({ title: 'Новый максимум пиши в бот', text: '@roma_baza_bot, новый вес и жим. Посчитаю следующий цикл.', bye: 'До встречи на проверке. Рома' }));

  pages.splice(1, 0, tocPage(p, pages.filter((x) => x.toc).map((x) => [x.id!, x.toc!])));
  return docHtml({ title: 'система жима', pages, css: PLAN_CSS, preview });
}

/* ------------------------------ печать ------------------------------ */

export function renderPlanPdf(p: BenchPlan, name: string): Promise<Buffer> {
  return renderDocPdf(planHtml(p, name));
}

/** До оплаты: обложка, «твои цифры» и вся первая неделя картинками, из того же HTML, что и PDF. */
export const renderPlanPreviews = (p: BenchPlan, name: string): Promise<Buffer[]> => renderPreviews(planHtml(p, name, true));

/* ------------------------------ карточка уровня ------------------------------ */

export interface LevelCard { bw: number; weight: number; reps: number; max: number; pct: number; reaction: string; level: string; female?: boolean }

/** Карточка результата 1080×1350: её хочется переслать другу, ролики живут отправками. */
export function levelCardHtml(c: LevelCard): string {
  const st = benchStandards(c.bw, c.female);
  const lo = Math.min(st[0]! * 0.8, c.max * 0.9);
  const hi = Math.max(st[4]! * 1.05, c.max * 1.05);
  const x = (v: number) => 6 + ((v - lo) / (hi - lo)) * 940;
  const names = ['новичок', 'начин.', 'средний', 'сильный', 'элита'];
  const mx = Math.min(Math.max(x(c.max), 20), 940);
  // эмодзи в карточке нет: «ты крутой 🫡 сильнее 95% зала» → «ты крутой, сильнее 95% зала»
  const react = esc(c.reaction.replace(/\s*[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]+\s*/gu, ', ').replace(/(,\s*)+$/, '').replace(/\s+/g, ' ').trim());
  return `<!doctype html><html><head><meta charset="utf-8"><style>${docCss()}
body{width:1080px;height:1350px;background:radial-gradient(ellipse 760px 600px at 50% 46%,rgba(255,104,35,.28),rgba(255,104,35,0) 72%),#080607;padding:58px 64px;position:relative;overflow:hidden}
.h{display:flex;justify-content:space-between;align-items:center;font-weight:700;font-size:29px;gap:40px}.h b{font-family:O;font-size:50px;line-height:1;color:${OR}}.h span{opacity:.75;text-align:right}
.lb{font-family:O;font-weight:700;font-size:72px;line-height:1;text-transform:uppercase;text-align:center;margin-top:22px}
.pc{position:absolute;left:0;right:0;top:86px;text-align:center;font-family:O;font-weight:700;font-size:470px;line-height:1.482;letter-spacing:-.01em;color:${CREAM};white-space:nowrap}.pc i{font-style:normal;font-size:210px;color:${OR};margin-left:14px;vertical-align:.86em}
.br{position:absolute;left:0;top:350px;width:1080px;height:880px}
.su{position:absolute;left:0;right:0;top:1092px;text-align:center;font-weight:800;font-size:32px;line-height:1.2}
svg.lv{position:absolute;left:64px;top:1130px;width:952px}
.f{position:absolute;left:64px;right:64px;bottom:28px;display:flex;justify-content:space-between;align-items:center}.f b{font-family:O;font-weight:700;font-size:40px;line-height:1.1;display:block}.f span{font-weight:600;font-size:24px;opacity:.7}
.cta{background:${OR};color:${INK};font-weight:800;font-size:26px;padding:10px 26px 12px;border-radius:20px;line-height:1.2;text-align:center}
</style></head><body>
<div class="h"><b>РОСТ</b><span>${react}</span></div>
<div class="lb">ты сильнее</div>
<div class="pc">${c.pct >= 95 ? '95' : c.pct}<i>%</i></div>
<img class="br" src="${barImg(c.max)}">
<div class="su">${c.female ? 'девушек' : 'мужчин'} твоего веса, которые записывают тренировки</div>
<svg class="lv" viewBox="0 0 952 96"><rect x="6" y="34" width="940" height="20" rx="10" fill="#fff7eb" fill-opacity=".15"/><rect x="6" y="34" width="${(mx - 6).toFixed(1)}" height="20" rx="10" fill="${OR}"/>
  ${st.map((v, i) => `<rect x="${(x(v) - 2).toFixed(1)}" y="34" width="4" height="20" fill="#080607"/><text x="${x(v).toFixed(1)}" y="88" font-family="I" font-size="23" font-weight="700" text-anchor="middle" fill="${CREAM}" fill-opacity=".85">${names[i]}</text>`).join('')}
  <circle cx="${mx.toFixed(1)}" cy="44" r="19" fill="${CREAM}" stroke="${OR}" stroke-width="9"/></svg>
<div class="f"><div><b>${kg(c.weight)} кг${c.reps > 1 ? ` × ${c.reps}` : ''} при весе ${kg(c.bw)}</b><span>${c.reps > 1 ? `около ${kg(Math.round(c.max * 2) / 2)} кг на раз, ` : ''}уровень «${esc(c.level)}»</span></div><div class="cta">узнай свой<br>@roma_baza_bot</div></div>
</body></html>`;
}

export function renderLevelCard(c: LevelCard): Promise<Buffer> {
  return withPage(1080, 1350, 1, async (page) => {
    await load(page, levelCardHtml(c));
    return page.screenshot({ type: 'jpeg', quality: 90 });
  });
}
