import { buildBookWeeks, type BookWeek } from '@fit/domain';
import { BOOK_PROGRAMS, type BookProgram } from '@fit/shared/data';
import {
  ARROW, CREAM, INK, M, MUT, OR,
  docHtml, esc, kg, logCells, note, plural, steps,
  type DocPage,
} from './rost-doc.js';
import { bodySvg, sideLight, type Lit, type Muscle } from './rost-body.js';
import { PLAN_CSS, foodPage, nextPage, signalsPage } from './rost-pages.js';
import { renderDocPdf, renderPreviews } from './rost-print.js';

/**
 * PDF «План РОСТ» на 12 недель для целей «набрать мышцы» и «скинуть жир» (23.12.2026).
 * Программа — из книги «РОСТ» (BOOK_PROGRAMS), нагрузку по неделям раскладывает buildBookWeeks.
 * Одна тренировка — один экран: какие мышцы работают, упражнения и клетки под записи.
 */

export type RostGoal = 'mass' | 'fat';
export interface RostProgramInput {
  name: string;
  goal: RostGoal;
  /** ключ программы из BOOK_PROGRAMS */
  key: string;
  bw: number;
  female?: boolean;
  /** максимум в жиме на раз, если известен: подскажем стартовый вес */
  max?: number | null;
  /** первый год в зале: в сплите верх/низ на один подход меньше */
  fresh?: boolean;
  /** что подтянуть первым: этим мышцам плюс подход в каждом их упражнении (выбирают на странице продаж) */
  focus?: string | null;
}

/** Группы для упора. Так же считает страница продаж. */
export const FOCUS: Record<string, { name: string; muscles: Muscle[] }> = {
  chest: { name: 'грудь', muscles: ['chest'] },
  back: { name: 'спина', muscles: ['back', 'traps'] },
  sh: { name: 'плечи', muscles: ['front_delts', 'rear_delts'] },
  arms: { name: 'руки', muscles: ['biceps', 'triceps'] },
  legs: { name: 'ноги', muscles: ['quads', 'hams', 'glutes', 'calves'] },
};

/** Какая программа подходит: стаж и дни в неделю. Так же выбирает страница продаж. */
export function programKeyFor(exp: 'lt1' | 'y1_3' | 'gt3', days: number): string {
  if (exp === 'lt1' && days < 4) return days === 2 ? 'rost_b1_2d' : 'rost_b1';
  if (days === 2) return 'rost_min';
  if (days === 3) return 'rost_b2';
  return exp === 'gt3' ? 'rost_ul' : 'rost_b3';
}

/** Упражнение: имя, кто работает, кто помогает, чем заменить. */
const EX: Record<string, { n: string; m: Muscle[]; s: Muscle[]; alt: string }> = {
  ex_squat: { n: 'Присед со штангой', m: ['quads', 'glutes'], s: ['hams', 'lower_back'], alt: 'гакк-присед, жим ногами' },
  ex_bench_press: { n: 'Жим лёжа', m: ['chest'], s: ['triceps', 'front_delts'], alt: 'жим гантелей лёжа, жим в тренажёре' },
  ex_lat_pulldown: { n: 'Тяга верхнего блока', m: ['back'], s: ['biceps', 'rear_delts'], alt: 'подтягивания, гравитрон' },
  ex_lat_raise: { n: 'Махи в стороны', m: ['front_delts'], s: [], alt: 'махи на блоке' },
  ex_rdl: { n: 'Румынская тяга', m: ['hams', 'glutes'], s: ['lower_back'], alt: 'румынская тяга с гантелями, гиперэкстензия' },
  ex_seated_row: { n: 'Тяга горизонтального блока', m: ['back', 'traps'], s: ['biceps'], alt: 'тяга гантели в наклоне, тяга в тренажёре' },
  ex_leg_press: { n: 'Жим ногами', m: ['quads', 'glutes'], s: ['hams'], alt: 'гакк-присед, выпады' },
  ex_calf_raise: { n: 'Подъём на носки', m: ['calves'], s: [], alt: 'на носки в жиме ногами' },
  ex_db_shoulder_press: { n: 'Жим гантелей сидя', m: ['front_delts'], s: ['triceps'], alt: 'жим на плечи в тренажёре' },
  ex_leg_ext: { n: 'Разгибание ног', m: ['quads'], s: [], alt: 'выпады, гакк-присед' },
  ex_tricep_pushdown: { n: 'Разгибание на блоке', m: ['triceps'], s: [], alt: 'трицепс с гантелью из-за головы' },
  ex_barbell_row: { n: 'Тяга штанги в наклоне', m: ['back', 'traps'], s: ['biceps', 'rear_delts'], alt: 'тяга в тренажёре с упором в грудь' },
  ex_dips: { n: 'Брусья', m: ['chest', 'triceps'], s: ['front_delts'], alt: 'жим в тренажёре, гравитрон' },
  ex_barbell_curl: { n: 'Сгибание со штангой', m: ['biceps'], s: ['forearms'], alt: 'сгибание с гантелями' },
  ex_pullup: { n: 'Подтягивания', m: ['back'], s: ['biceps'], alt: 'тяга верхнего блока' },
  ex_hanging_leg_raise: { n: 'Подъём ног в висе', m: ['abs'], s: [], alt: 'скручивания на блоке' },
  ex_deadlift: { n: 'Становая тяга', m: ['lower_back', 'glutes', 'hams'], s: ['traps', 'quads'], alt: 'гиперэкстензия с весом' },
  ex_db_curl: { n: 'Сгибание с гантелями', m: ['biceps'], s: ['forearms'], alt: 'сгибание со штангой, на блоке' },
  ex_machine_press: { n: 'Жим в тренажёре', m: ['chest'], s: ['triceps'], alt: 'брусья, жим гантелей лёжа' },
  ex_db_row: { n: 'Тяга гантели', m: ['back'], s: ['biceps', 'rear_delts'], alt: 'тяга горизонтального блока' },
  ex_rear_fly: { n: 'Махи в наклоне', m: ['rear_delts'], s: [], alt: 'тяга к лицу, обратная бабочка' },
  ex_hammer_curl: { n: 'Молотки', m: ['biceps'], s: ['forearms'], alt: 'сгибание с канатом на блоке' },
  xdb_0743: { n: 'Гакк-присед', m: ['quads', 'glutes'], s: ['hams'], alt: 'жим ногами, присед' },
  xdb_0599: { n: 'Сгибание ног сидя', m: ['hams'], s: [], alt: 'сгибание ног лёжа' },
  xdb_0194: { n: 'Трицепс из-за головы на блоке', m: ['triceps'], s: [], alt: 'то же с гантелью' },
  xdb_0314: { n: 'Жим гантелей на наклонной', m: ['chest'], s: ['front_delts', 'triceps'], alt: 'жим штанги под углом 30°' },
  xdb_0318: { n: 'Бицепс на наклонной скамье', m: ['biceps'], s: ['forearms'], alt: 'сгибание с гантелями стоя' },
  xdb_0178: { n: 'Махи на блоке', m: ['front_delts'], s: [], alt: 'махи с гантелями' },
  xdb_0336: { n: 'Выпады с гантелями', m: ['quads', 'glutes'], s: ['hams'], alt: 'болгарские выпады, жим ногами' },
  xdb_2616: { n: 'Тяга верхнего блока узко', m: ['back'], s: ['biceps'], alt: 'подтягивания узким хватом' },
  xdb_0489: { n: 'Гиперэкстензия', m: ['lower_back', 'glutes', 'hams'], s: [], alt: 'румынская тяга' },
  xdb_0594: { n: 'Подъём на носки сидя', m: ['calves'], s: [], alt: 'подъём на носки стоя' },
};
const GROUPS: Array<[string, Muscle[]]> = [
  ['грудь', ['chest']], ['спина', ['back']], ['плечи', ['front_delts', 'rear_delts']], ['бицепс', ['biceps']], ['трицепс', ['triceps']],
  ['квадрицепс', ['quads']], ['бицепс бедра', ['hams']], ['ягодицы', ['glutes']], ['икры', ['calves']], ['пресс', ['abs']],
];

type Day = BookWeek['days'][number];
type Ex = Day['exercises'][number];
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const r25 = (x: number) => Math.max(20, Math.floor(x / 2.5 + 1e-9) * 2.5);
const dayId = (w: number, d: number) => `w${w}d${d}`;
const reps = (x: Ex) => (x.repsMin && x.repsMax ? `${x.repsMin}–${x.repsMax}` : String(x.reps));
const rest = (s: number) => `${kg(s / 60)} мин`;
const setsOf = (d: Day) => d.exercises.reduce((s, x) => s + x.sets, 0);
/** «Верх 1 · тяжелее» → «Верх 1»; «День 3 · Толкай» → «Толкай». */
const dayTitle = (d: Day) => { const [a, b] = d.title.split(' · '); return /^День/.test(a!) && b ? b : a!.replace(/^Тренировка /, 'Тренировка '); };
const daySub = (d: Day) => { const [a, b] = d.title.split(' · '); return /^День/.test(a!) ? '' : b ?? ''; };

function litOf(ex: Ex[]): Lit {
  const l: Lit = {};
  for (const x of ex) for (const m of EX[x.exerciseId]?.s ?? []) l[m] = Math.max(l[m] ?? 0, 0.4);
  for (const x of ex) for (const m of EX[x.exerciseId]?.m ?? []) l[m] = 1;
  return l;
}
const groupsOf = (ex: Ex[]) => { const l = litOf(ex); return GROUPS.filter(([, ms]) => ms.some((m) => l[m] === 1)).map(([t]) => t); };

/** Фаза недели словами книги: запас в базовых и в изоляции. */
const PHASE: Record<string, { tag: string; base: string; iso: string; text: string }> = {
  intro: { tag: 'освоение', base: '3–4', iso: '3–4', text: 'Подходов меньше, запас большой. Ищешь рабочие веса и ставишь технику.' },
  build: { tag: 'набор', base: '2–3', iso: '1–2', text: 'Подходы выросли. Каждую неделю добавляй повтор или 2,5 кг.' },
  peak: { tag: 'прогресс', base: '1–2', iso: '0–1', text: 'Самые продуктивные недели: подходы тяжёлые, техника чистая.' },
  deload: { tag: 'лёгкая', base: 'тот же вес', iso: 'тот же вес', text: 'Подходов меньше, вес тот же. Отдохнул, и можно на новый круг.' },
};

export const PROG_CSS = `
.hero{position:absolute;left:0;right:0;top:300px;height:660px;overflow:hidden}.hero .n{position:absolute;left:0;right:0;top:-46px;text-align:center;font-family:O;font-weight:700;font-size:400px;line-height:1;letter-spacing:.06em;text-indent:.06em;color:${CREAM}}.hero .b{position:absolute;left:50%;top:26px;transform:translateX(-50%)}.hero:after{content:'';position:absolute;left:0;right:0;bottom:0;height:330px;background:linear-gradient(rgba(8,6,7,0),#080607 52%)}
.cov .bot{position:relative;z-index:2}
.mm{display:flex;justify-content:center;gap:14px;margin-bottom:8px}.mg{display:grid;grid-template-columns:1fr 1fr;gap:0 22px}.mg div{display:grid;grid-template-columns:1fr auto;align-items:center;gap:0 10px;border-top:1px solid rgba(255,247,235,.16);padding:7px 0 8px;font-weight:700;font-size:16px}.mg b{font-family:O;font-weight:700;font-size:24px;line-height:1.1}.mg i{grid-column:1/3;height:5px;border-radius:3px;background:rgba(255,247,235,.14);margin-top:4px;overflow:hidden}.mg i:after{content:'';display:block;height:100%;width:var(--k);border-radius:3px;background:${OR}}
.ws{display:flex;align-items:center;gap:16px;margin:12px 0 14px}.ws b{font-family:O;font-weight:700;font-size:104px;line-height:1;letter-spacing:-.02em}.ws span{font-weight:700;font-size:17px;line-height:1.35}.ws small{display:block;font-weight:600;font-size:15px;opacity:.7;margin-top:3px}
.dc{flex:1;min-height:0;display:flex;flex-direction:column;gap:9px}.dc a{flex:1;min-height:0;max-height:290px;border-radius:20px;background:rgba(255,247,235,.06);border:1px solid rgba(255,247,235,.1);display:grid;grid-template-columns:1fr auto;align-items:center;padding:0 14px 0 18px;overflow:hidden}.orange .dc a{background:${INK};border:0;color:${CREAM}}.dc b{font-family:O;font-weight:700;font-size:29px;line-height:1.1;text-transform:uppercase;display:block}.dc span{font-size:14.5px;font-weight:600;line-height:1.35;opacity:.75;display:block;margin-top:4px}.dc em{font-style:normal;font-weight:700;font-size:14.5px;display:flex;align-items:center;gap:8px;margin-top:9px;color:${OR}}.dc .f{display:flex;gap:4px}
.hc{background:radial-gradient(ellipse 240px 170px at 82% 50%,rgba(255,104,35,.24),rgba(255,104,35,0) 78%),${INK};color:${CREAM};border-radius:22px;padding:12px 14px 12px 20px;display:grid;grid-template-columns:1fr auto;align-items:center;margin-bottom:6px}.hc h2{font-size:42px;margin:0 0 6px;line-height:1.02}.hc p{font-size:14.5px;line-height:1.38;font-weight:600;color:${MUT}}.hc p b{color:${CREAM}}.hc .f{display:flex;gap:4px}
.xr{flex:1;min-height:0;display:flex;flex-direction:column}.xr>div{flex:1;min-height:0;max-height:128px;border-top:1.5px solid rgba(21,18,22,.14);display:flex;flex-direction:column;justify-content:center;gap:6px}.xr>div:first-child{border-top:0}.xr .h{display:flex;justify-content:space-between;align-items:center;gap:12px}.xr .h b{font-weight:800;font-size:17.5px;line-height:1.15}.xr .h b small{font-weight:600;font-size:13.5px;opacity:.6;display:inline-block;margin-left:7px}.xr .h span{font-family:O;font-weight:700;font-size:25px;line-height:1;white-space:nowrap}.xr .h em{font-style:normal;opacity:.45;margin:0 3px;font-size:20px}
.xr .l{display:flex;align-items:center;gap:12px}.xr .cells{flex:1}.xr .cells i{height:38px;max-width:92px}.xr .l span{font-size:13.5px;font-weight:600;line-height:1.25;opacity:.65;text-align:right;white-space:nowrap}
.xr .alt{flex:1;font-size:14.5px;line-height:1.3;font-weight:600;opacity:.7}
.t7 .xr .cells i{height:31px}.t7 .xr>div{gap:4px}.t7 .xr .h b{font-size:16.5px}
.rz{display:flex;gap:7px;margin:4px 0 12px}.rz i{flex:1;height:74px;border-radius:12px;background:${OR};display:flex;align-items:center;justify-content:center;font-style:normal;font-family:O;font-weight:700;font-size:25px;color:${INK}}.rz .e{background:none;border:2.5px dashed rgba(255,247,235,.5);color:rgba(255,247,235,.7)}
.rl{font-size:15.5px;font-weight:700;margin-bottom:6px;display:flex;justify-content:space-between}.rl span{opacity:.7;font-weight:600}
.pt2{width:100%;border-collapse:collapse}.pt2 td{border-top:1.5px solid rgba(21,18,22,.14);padding:13px 0;font-size:16.5px;font-weight:700;line-height:1.25}.pt2 td:nth-child(2){font-family:O;font-size:27px;line-height:1;white-space:nowrap;text-align:center}.pt2 td:last-child{text-align:right;color:rgba(21,18,22,.6);font-weight:600}.pt2 tr.o td{background:${OR}}.pt2 tr.o td:first-child{padding-left:12px;border-radius:12px 0 0 12px}.pt2 tr.o td:last-child{padding-right:12px;border-radius:0 12px 12px 0;color:${INK};font-weight:800}
.al2 div{border-top:1px solid rgba(21,18,22,.15);display:grid;grid-template-columns:1fr 1.12fr;gap:14px;align-items:center;padding:var(--p) 0;font-size:16px;line-height:1.25}.al2 b{font-weight:800}.al2 span{opacity:.72;font-weight:500}
.jr{width:100%;border-collapse:collapse;table-layout:fixed}.jr th{font-family:O;font-size:19px;font-weight:700;padding-bottom:6px}.jr th:first-child{width:190px}.jr td{border-top:1.5px solid rgba(21,18,22,.15);height:var(--h);font-weight:800;font-size:16px;line-height:1.2}.jr td+td{background:#fff;border-left:1.5px solid rgba(21,18,22,.15)}
.ph3{display:grid;gap:9px}.ph3 a{display:grid;grid-template-columns:92px 1fr;gap:16px;align-items:center;border-radius:18px;background:rgba(255,247,235,.07);padding:13px 18px 14px}.ph3 .o{background:${OR};color:${INK}}.ph3 b{font-family:O;font-weight:700;font-size:38px;line-height:1;white-space:nowrap}.ph3 span{font-size:15.5px;line-height:1.35;font-weight:600;opacity:.85}.ph3 span strong{display:block;font-weight:800;font-size:18px}`;

const figs = (ex: Ex[], h: number, female?: boolean, both = true) => {
  const l = litOf(ex);
  const views: Array<'front' | 'back'> = both ? ['front', 'back'] : [sideLight(l, 'front') >= sideLight(l, 'back') ? 'front' : 'back'];
  return `<div class="f">${views.map((v) => bodySvg(v, l, { h, female })).join('')}</div>`;
};

/** Одна тренировка — один экран. */
export function dayPage(inp: Pick<RostProgramInput, 'female'>, wk: BookWeek, di: number, next: [string, string] | null): DocPage {
  const d = wk.days[di]!;
  const ph = PHASE[wk.phase]!;
  const n = d.exercises.length;
  const same = ph.base === ph.iso;
  const sub = daySub(d);
  return {
    id: dayId(wk.week, di + 1), tone: 'light', sec: `неделя ${wk.week}, день ${di + 1}`, cls: n > 6 ? 't7' : '',
    body: `<div class="hc"><div><h2>${esc(dayTitle(d))}</h2><p>${sub ? `${esc(sub)}, ` : ''}${setsOf(d)} ${plural(setsOf(d), 'подход', 'подхода', 'подходов')}<br>${wk.phase === 'deload' ? '<b>вес тот же</b>, подходов меньше' : same ? `в запасе <b>${ph.base} повтора</b>` : `запас <b>${ph.base}</b>, в мелких <b>${ph.iso}</b>`}</p></div>${figs(d.exercises, n > 6 ? 132 : 150, inp.female)}</div>
      <div class="xr">${d.exercises.map((x) => {
        const start = wk.week === 1 && x.weightKg ? `начни с ${kg(x.weightKg)} кг` : '';
        const tip = start || x.note;
        return `<div><div class="h"><b>${esc(x.name)}${tip ? `<small>${esc(tip)}</small>` : ''}</b><span>${x.sets}<em>×</em>${reps(x)}</span></div><div class="l">${logCells(x.sets)}<span>отдых<br>${rest(x.restSeconds)}</span></div></div>`;
      }).join('')}</div>
      <div class="nxt">${next ? `<a href="#${next[0]}">${next[1]}${ARROW}</a>` : ''}</div>`,
  };
}

/** Когда добавлять вес: общая страница для плана и «БАЗЫ». */
export const loadPage = (): DocPage => ({ id: 'load', tone: 'light', sec: 'когда добавлять вес', toc: 'Когда добавлять вес', body: `<h2>Когда <span style="color:#e04d08">добавлять</span></h2><p style="margin-bottom:16px">У каждого упражнения есть диапазон, например 6–10. Держи вес и добавляй повторы. Дошёл до верха во всех подходах: прибавь вес и начни снизу.</p>
  <table class="pt2"><tr><td>неделя 3, 60 кг</td><td>10 · 9 · 8</td><td>вес тот же</td></tr><tr><td>неделя 4, 60 кг</td><td>10 · 10 · 9</td><td>вес тот же</td></tr><tr class="o"><td>неделя 5, 60 кг</td><td>10 · 10 · 10</td><td>+2,5 кг</td></tr><tr><td>неделя 6, 62,5 кг</td><td>8 · 7 · 7</td><td>снова снизу</td></tr><tr><td>неделя 7, 62,5 кг</td><td>9 · 8 · 8</td><td>вес тот же</td></tr></table>
  <div class="fd" style="margin:20px 0 18px"><div style="color:${CREAM}"><b>+2,5<i>кг</i></b><span>штанга: присед, жим, тяга</span></div><div style="color:${CREAM}"><b>+1–2<i>кг</i></b><span>гантели и тренажёры</span></div></div>
  ${steps([['Перед подходом посмотри прошлую неделю', 'И побей её: плюс повтор или плюс вес.'], ['Повторы упали две тренировки подряд', 'Убери 5–10% веса, доделай неделю чисто и снова расти.']])}
  <div class="grow"></div>${note('Разминка', 'Перед первым упражнением 2–3 лёгких подхода: пустой гриф на 10, половина веса на 5, три четверти на 3. В записи она не идёт.')}` });

/** Тренировка на несколько недель сразу, с заменами вместо клеток: для общей программы «БАЗЫ». */
export function sharedDayPage(o: { id: string; sec: string; weeks: string; wk: BookWeek; di: number; next: [string, string] }): DocPage {
  const d = o.wk.days[o.di]!;
  const reserve = o.wk.phase === 'intro' ? 'в запасе <b>3–4 повтора</b>' : 'в запасе <b>1–3 повтора</b>';
  return {
    id: o.id, tone: 'light', sec: o.sec,
    body: `<div class="hc"><div><h2>${esc(dayTitle(d))}</h2><p>${o.weeks}, ${setsOf(d)} ${plural(setsOf(d), 'подход', 'подхода', 'подходов')}<br>${reserve}</p></div>${figs(d.exercises, 150)}</div>
      <div class="xr">${d.exercises.map((x) => `<div><div class="h"><b>${esc(x.name)}</b><span>${x.sets}<em>×</em>${reps(x)}</span></div><div class="l"><p class="alt">Замена: ${esc(EX[x.exerciseId]!.alt)}</p><span>отдых ${rest(x.restSeconds)}</span></div></div>`).join('')}</div>
      <div class="nxt"><a href="#${o.next[0]}">${o.next[1]}${ARROW}</a></div>`,
  };
}

function weekPage(inp: RostProgramInput, wk: BookWeek, total: number): DocPage {
  const ph = PHASE[wk.phase]!;
  const sets = wk.days.reduce((s, d) => s + setsOf(d), 0);
  const n = wk.days.length;
  const h = n <= 2 ? 262 : n === 3 ? 170 : n === 4 ? 128 : 100;
  return {
    id: `w${wk.week}`, tone: wk.phase === 'peak' ? 'orange' : 'dark', sec: `неделя ${wk.week} из ${total}`, cls: `pw${wk.phase === 'deload' ? ' g' : ''}`,
    body: `<div class="wh"><h1${wk.week > 9 ? ' style="font-size:74px"' : ''}>Неделя ${wk.week}</h1><span class="tag">${ph.tag}</span></div>
      <div class="ws"><b>${sets}</b><span>${plural(sets, 'подход', 'подхода', 'подходов')} за неделю<small>${ph.text}</small></span></div>
      <div class="dc">${wk.days.map((d, i) => `<a href="#${dayId(wk.week, i + 1)}"><div><b>${esc(dayTitle(d))}</b><span>${groupsOf(d.exercises).slice(0, n > 4 ? 4 : 6).join(', ')}</span><em>${setsOf(d)} ${plural(setsOf(d), 'подход', 'подхода', 'подходов')}${ARROW}</em></div>${figs(d.exercises, h, inp.female)}</a>`).join('')}</div>
      <div class="pgs">${Array.from({ length: total }, (_, i) => `<i class="${i < wk.week ? 'on' : ''}"></i>`).join('')}</div>`,
  };
}

function tocPage(weeks: BookWeek[], links: Array<[string, string]>): DocPage {
  const days = weeks[0]!.days.length;
  const rowH = Math.min(62, Math.floor((876 - 66 - 34 - 14 - Math.ceil(links.length / 2) * 37) / weeks.length) - 6);
  const short = (d: Day) => dayTitle(d).replace('Тренировка ', '').replace('Минимум ', '');
  const cells = weeks.map((wk) => {
    const cls = wk.phase === 'peak' ? ' o' : wk.phase === 'deload' ? ' g' : '';
    return `<a class="w" href="#w${wk.week}"><b>${wk.week}</b><span>${PHASE[wk.phase]!.tag}</span></a>${wk.days.map((d, i) => `<a class="c${cls}" href="#${dayId(wk.week, i + 1)}"><b>${esc(short(d))}</b><span>${setsOf(d)}</span></a>`).join('')}`;
  }).join('');
  return {
    id: 'toc', sec: 'вся программа',
    body: `<h2 style="margin-bottom:4px">Вся программа</h2><p class="cap" style="margin-bottom:12px">Нажми на клетку, откроется тренировка. Число: сколько подходов.</p>
      <div class="gr tn" style="grid-template-columns:92px repeat(${days},1fr);grid-auto-rows:${rowH}px">${cells}</div>
      <div class="grow"></div>
      <div class="ln">${links.map(([id, t]) => `<a href="#${id}">${esc(t)}${ARROW}</a>`).join('')}</div>`,
  };
}

/** Подходы на мышцу в неделю: главная работа целиком, помощь за половину. */
function weekSets(weeks: BookWeek[]): Array<[string, number]> {
  const work = weeks.filter((w) => w.phase === 'build').slice(0, 2);
  const by: Partial<Record<Muscle, number>> = {};
  for (const w of work) for (const d of w.days) for (const x of d.exercises) {
    for (const m of EX[x.exerciseId]?.m ?? []) by[m] = (by[m] ?? 0) + x.sets / work.length;
    for (const m of EX[x.exerciseId]?.s ?? []) by[m] = (by[m] ?? 0) + x.sets / 2 / work.length;
  }
  return GROUPS.map(([t, ms]) => [t, Math.round(Math.max(...ms.map((m) => by[m] ?? 0)))] as [string, number]).filter(([, v]) => v > 0);
}

/** Новичку в сплите на 4 дня хватает на подход меньше: иначе не успеет восстановиться. */
const lighter = (p: BookProgram): BookProgram => ({ ...p, days: p.days.map((d) => ({ ...d, exercises: d.exercises.map((x) => ({ ...x, sets: Math.max(2, x.sets - 1) })) })) });

/** Недели программы: подходы и запас по фазам, стартовый вес в жиме — если известен максимум. */
export function programWeeks(prog: BookProgram, max?: number | null): BookWeek[] {
  return buildBookWeeks(prog, {
    resolve: (id) => (EX[id] ? { exerciseId: id, name: EX[id]!.n, mediaId: null } : null),
    weightFor: (id, r, rpe) => (id === 'ex_bench_press' && max ? r25(max / (1 + (r + 10 - rpe) / 30)) : null),
  });
}

/** Упор: плюс подход в упражнениях, где эти мышцы главные. */
const withFocus = (p: BookProgram, muscles: Muscle[]): BookProgram => ({ ...p, days: p.days.map((d) => ({ ...d, exercises: d.exercises.map((x) => (EX[x.id]?.m.some((m) => muscles.includes(m)) ? { ...x, sets: x.sets + 1 } : x)) })) });

export function programFor(inp: Pick<RostProgramInput, 'key' | 'fresh' | 'focus'>): BookProgram {
  const found = BOOK_PROGRAMS.find((p) => p.key === inp.key);
  if (!found) throw new Error(`Нет программы ${inp.key}`);
  const base = inp.fresh && found.daysPerWeek > 3 ? lighter(found) : found;
  const focus = inp.focus ? FOCUS[inp.focus] : undefined;
  return focus ? withFocus(base, focus.muscles) : base;
}

/** Короткие факты о плане для сообщений бота: те же числа, что в файле. */
export interface ProgramFacts { weeks: number; workouts: number; perWeek: number; setsFrom: number; setsTo: number; protein: number; pace: string; first: string; second: string[] }
export function programFacts(inp: RostProgramInput): ProgramFacts {
  const weeks = programWeeks(programFor(inp), inp.max);
  const load = weeks.map((w) => w.days.reduce((s, d) => s + setsOf(d), 0));
  const line = (x: Ex) => `${x.name} ${x.sets}×${reps(x)}${x.weightKg ? ` с ${kg(x.weightKg)} кг` : ''}`;
  return {
    weeks: weeks.length, workouts: weeks.reduce((s, w) => s + w.days.length, 0), perWeek: weeks[0]!.days.length,
    setsFrom: load[0]!, setsTo: Math.max(...load), protein: proteinFor(inp.bw), pace: paceFor(inp),
    first: weeks[0]!.days[0]!.exercises.slice(0, 3).map((x) => line(x).toLowerCase()).join(', '),
    second: weeks[1]!.days[0]!.exercises.map(line),
  };
}
const proteinFor = (bw: number) => Math.round((bw * 1.6) / 5) * 5;
const paceFor = (inp: Pick<RostProgramInput, 'bw' | 'goal'>) => {
  const g1 = (x: number) => kg(Math.round(x * 10) / 10);
  return inp.goal === 'fat' ? `${g1(inp.bw * 0.005)}–${g1(inp.bw * 0.01)}` : `${g1(inp.bw * 0.0025)}–${g1(inp.bw * 0.005)}`;
};

export function programHtml(inp: RostProgramInput, preview = false): string {
  const prog = programFor(inp);
  const weeks = programWeeks(prog, inp.max);
  const total = weeks.length;
  const who = esc(inp.name.trim().slice(0, 40));
  const fat = inp.goal === 'fat';
  const perWeek = weeks[0]!.days.length;
  const workouts = weeks.reduce((s, w) => s + w.days.length, 0);
  const allSets = weeks.reduce((s, w) => s + w.days.reduce((q, d) => q + setsOf(d), 0), 0);
  const protein = proteinFor(inp.bw);
  const pace = paceFor(inp);
  const everything = litOf(weeks[Math.min(4, total - 1)]!.days.flatMap((d) => d.exercises));
  const pages: DocPage[] = [];

  pages.push({ id: 'cover', bare: true, pv: true, body: `<div class="hero"><div class="n">12</div><div class="b">${bodySvg('front', everything, { h: 700, female: inp.female })}</div></div>
    <div class="cov"><div class="row"><b>РОСТ</b><span>Рома Марданян<br>жим 205 без химии</span></div>
    <h1 style="position:relative;z-index:2">${fat ? 'Меньше<br><em>жира</em>' : 'Больше<br><em>мышц</em>'}</h1><div class="for" style="position:relative;z-index:2">${who ? `план для: <b>${who}</b>` : 'план под тебя'}${inp.focus && FOCUS[inp.focus] ? `, упор: <b>${FOCUS[inp.focus]!.name}</b>` : ''}</div>
    <div class="grow"></div>
    <div class="bot"><div class="fx"><div><b>${total}</b><span>${plural(total, 'неделя', 'недели', 'недель')} по дням</span></div><div><b>${workouts}</b><span>${plural(workouts, 'тренировка', 'тренировки', 'тренировок')}, ${perWeek} в неделю</span></div><div><b>${allSets}</b><span>${plural(allSets, 'подход', 'подхода', 'подходов')}, все расписаны</span></div></div></div></div>` });

  pages.push({ id: 'you', sec: 'твои цифры', toc: 'Твои цифры', pv: true, body: `<h2>Твои цифры</h2>
    <div class="fd" style="margin-bottom:18px"><div><b>${protein}<i>г</i></b><span>белка в день: 1,6 г на кило твоего веса</span></div><div><b>${fat ? '−' : '+'}${pace}<i>кг</i></b><span>в неделю: ${fat ? 'с такой скоростью уходит жир, а мышцы остаются' : 'быстрее уже набирается жир'}</span></div><div><b>${perWeek}<i>${plural(perWeek, 'раз', 'раза', 'раз')}</i></b><span>в неделю, между тренировками одной мышцы минимум день отдыха</span></div><div><b>7–9<i>ч</i></b><span>сна: мышцы растут, пока отдыхаешь</span></div></div>
    ${steps(fat ? [
      ['Посчитай обычный день', 'Запиши всё, что ешь, три дня подряд в любом счётчике калорий. Возьми среднее.'],
      ['Убери 300–500 ккал', 'Белок не трогай, снижай жирное и сладкое. Это и есть весь секрет.'],
      ['Взвешивайся утром', 'Каждый день, а сравнивай среднее за неделю. Один день ничего не значит.'],
      ['Записывай каждый подход', 'В клетки пиши вес и повторы, например 60 × 8. Держишь веса, значит мышцы на месте.'],
    ] : [
      ['Ешь чуть больше', 'Плюс 200–300 ккал к обычному дню. Вес стоит две недели: добавь ещё 100–200.'],
      ['Белок раздели на 3–4 раза', 'По 25–40 г за приём. Протеин просто удобная еда, без него тоже растут.'],
      ['Взвешивайся утром', 'Каждый день, а сравнивай среднее за неделю. Один день ничего не значит.'],
      ['Записывай каждый подход', 'В клетки пиши вес и повторы, например 60 × 8. Побил прошлую неделю, значит растёшь.'],
    ])}<div class="grow"></div><p class="src">Белок: Morton et al., 2018, British Journal of Sports Medicine. ${fat ? 'Скорость снижения веса: Helms et al., 2014, JISSN.' : 'Скорость набора: Iraki et al., 2019, Sports.'} Это ориентиры для здоровых взрослых. Есть болезни: сначала к врачу.</p>` });

  const ms = weekSets(weeks);
  const mx = Math.max(...ms.map(([, v]) => v));
  pages.push({ id: 'map', sec: 'карта мышц', toc: 'Карта мышц', body: `<h2 style="margin-bottom:6px">Что <em>${fat ? 'работает' : 'растёт'}</em></h2><p style="opacity:.82;margin-bottom:6px">Подходов на мышцу в неделю, когда разгонимся.</p>
    <div class="mm">${bodySvg('front', everything, { h: 440, female: inp.female })}${bodySvg('back', everything, { h: 440, female: inp.female })}</div>
    <div class="mg">${ms.map(([t, v]) => `<div><span>${t}</span><b>${v}</b><i style="--k:${Math.round((v / mx) * 100)}%"></i></div>`).join('')}</div>
    <div class="grow"></div><p class="cap">Где мышца помогает, считаю половину подхода. Для начала хватает 6–10, дальше прибавка всё меньше.</p>` });

  pages.push({ id: 'rir', sec: 'запас повторов', toc: 'Запас повторов', body: `<h2>Сколько <em>в запасе</em></h2><p style="margin-bottom:20px">В плане стоит запас. Это сколько ещё повторов ты сделал бы с хорошей техникой, если бы продолжил.</p>
    <div class="rl">запас 3<span>недели 1–2</span></div><div class="rz">${[1, 2, 3, 4, 5, 6, 7].map((i) => `<i>${i}</i>`).join('')}${[8, 9, 10].map((i) => `<i class="e">${i}</i>`).join('')}</div>
    <div class="rl">запас 2<span>недели 3–6</span></div><div class="rz">${[1, 2, 3, 4, 5, 6, 7, 8].map((i) => `<i>${i}</i>`).join('')}${[9, 10].map((i) => `<i class="e">${i}</i>`).join('')}</div>
    <div class="rl">запас 1<span>недели 7–11</span></div><div class="rz">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map((i) => `<i>${i}</i>`).join('')}<i class="e">10</i></div>
    <p class="cap" style="margin:4px 0 22px">Пример: вес, который ты поднял бы ровно 10 раз. Оранжевые сделал, пунктир оставил.</p>
    ${steps([['Присед, жим, тяга', 'Держи 2–3 в запасе. Отказ там опасен и забирает слишком много сил.'], ['Махи, бицепс, трицепс', 'Последний подход можно почти до конца: 0–1 в запасе.'], ['Проверь себя раз в две недели', 'Последний подход на тренажёре до отказа. Почти все занижают свой запас.']])}
    <div class="grow"></div>` });

  pages.push(loadPage());

  const range = (ph: string) => { const w = weeks.filter((x) => x.phase === ph).map((x) => x.week); return w.length > 1 ? `${w[0]}–${w[w.length - 1]}` : String(w[0] ?? ''); };
  const first = (ph: string) => weeks.find((x) => x.phase === ph)?.week ?? 1;
  const load = weeks.map((w) => w.days.reduce((s, d) => s + setsOf(d), 0));
  const lm = Math.max(...load);
  const bw = 488 / total;
  pages.push({ id: 'phases', sec: 'как устроен план', toc: 'Как устроен план', body: `<h2>Двенадцать <em>недель</em></h2>
    <svg viewBox="0 0 488 268" class="dia" style="margin:6px 0 18px">${weeks.map((w, i) => { const h = Math.round((load[i]! / lm) * 200); const x = i * bw + 2.5; const ww = bw - 5; return `<a href="#w${w.week}"><path d="M${x.toFixed(1)} 236V${236 - h + 6}q0 -6 6 -6h${(ww - 12).toFixed(1)}q6 0 6 6V236Z" fill="${w.phase === 'peak' ? OR : CREAM}" fill-opacity="${w.phase === 'peak' ? 1 : w.phase === 'deload' ? 0.16 : w.phase === 'intro' ? 0.26 : 0.46}"/><text x="${(x + ww / 2).toFixed(1)}" y="${236 - h - 8}" font-family="O" font-weight="700" font-size="16" text-anchor="middle" fill="${CREAM}">${load[i]}</text><text x="${(x + ww / 2).toFixed(1)}" y="258" font-family="I" font-weight="700" font-size="14" text-anchor="middle" fill="${CREAM}" fill-opacity=".7">${w.week}</text></a>`; }).join('')}<path d="M0 236H488" stroke="${CREAM}" stroke-opacity=".4" stroke-width="1.5"/></svg>
    <p class="cap" style="margin:-6px 0 16px">Рабочих подходов в неделю. Нажми на столбик, откроется неделя.</p>
    <div class="ph3">${(['intro', 'build', 'peak', 'deload'] as const).filter((k) => weeks.some((w) => w.phase === k)).map((k) => `<a class="${k === 'peak' ? 'o' : ''}" href="#w${first(k)}"><b>${range(k)}</b><span><strong>${cap(PHASE[k]!.tag)}${k === 'deload' ? '' : `, запас ${PHASE[k]!.base}`}</strong>${PHASE[k]!.text}</span></a>`).join('')}</div>
    <div class="grow"></div>` });

  weeks.forEach((wk, wi) => {
    pages.push(weekPage(inp, wk, total));
    wk.days.forEach((d, i) => {
      const nx: [string, string] | null = i + 1 < wk.days.length ? [dayId(wk.week, i + 2), `день ${i + 2}, ${dayTitle(wk.days[i + 1]!).toLowerCase().replace(/ ([абв])$/, (_, c: string) => ` ${c.toUpperCase()}`)}`]
        : weeks[wi + 1] ? [`w${wk.week + 1}`, `неделя ${wk.week + 1}`] : ['after', 'что изменилось'];
      pages.push({ ...dayPage(inp, wk, i, nx), pv: wk.week === 1 });
    });
  });

  const used = [...new Set(prog.days.flatMap((d) => d.exercises.map((x) => x.id)))].filter((id) => EX[id]);
  pages.push({ id: 'swap', tone: 'light', sec: 'чем заменить', toc: 'Чем заменить', body: `<h2>Тренажёр <span style="color:#e04d08">занят?</span></h2><p style="margin-bottom:12px">Меняй на похожее движение. Подходы и повторы те же.</p>
    <div class="al2" style="--p:${used.length > 19 ? 3 : used.length > 14 ? 6 : 11}px${used.length > 19 ? ';zoom:.9' : ''}">${used.map((id) => `<div><b>${EX[id]!.n}</b><span>${EX[id]!.alt}</span></div>`).join('')}</div><div class="grow"></div>` });
  const key = [...new Set(prog.days.flatMap((d) => d.exercises.filter((x) => x.role === 'main' || x.role === 'secondary').map((x) => x.id)))].slice(0, 9);
  pages.push({ id: 'best', tone: 'light', sec: 'журнал', toc: 'Лучшие веса', body: `<h2>Лучшие <span style="color:#e04d08">веса</span></h2><p style="margin-bottom:16px">Впиши лучший подход: вес и повторы. Сразу видно, что растёт, а что стоит.</p>
    <table class="jr" style="--h:${Math.min(72, Math.floor(590 / key.length))}px"><tr><th></th><th>1</th><th>4</th><th>8</th><th>11</th></tr>${key.map((id) => `<tr><td>${EX[id]!.n}</td><td></td><td></td><td></td><td></td></tr>`).join('')}</table>
    <div class="grow"></div><p class="cap">Числа сверху: номер недели. Считать прогресс за тебя умеет Setly: программа там уже есть.</p>` });
  pages.push(foodPage(inp.bw, {
    protein: String(protein),
    second: fat ? ['−300–500', 'ккал от обычного дня'] : ['+200–300', 'ккал к обычному дню'],
    foot: 'Добрать белок: 100 г курицы 30 г, 3 яйца 18 г, 100 г творога 17 г, 100 г тунца 23 г. Болезни почек или другие хронические: сначала к врачу, потом креатин.',
    title: fat ? 'Еда <em>и сон</em>' : undefined,
    sleep: fat ? 'сна: недосып добавляет голода' : 'сна: мышцы растут, пока отдыхаешь',
  }), signalsPage('Сделай лёгкую неделю: веса те же, подходов вдвое меньше.'));
  pages.push({ id: 'after', tone: 'light', sec: 'до и после', toc: 'До и после', body: `<h2>До <span style="color:#e04d08">и после</span></h2><p style="margin-bottom:16px">Заполни слева сегодня, справа через 12 недель.</p>
    <table class="lg"><tr><th></th><th>до</th><th>после</th></tr>
      <tr><td>Вес тела</td><td>${kg(inp.bw)}</td><td></td></tr><tr><td>Талия, см</td><td></td><td></td></tr><tr><td>Грудь, см</td><td></td><td></td></tr><tr><td>Рука, см</td><td></td><td></td></tr><tr><td>Бедро, см</td><td></td><td></td></tr>
      <tr><td>Жим на раз</td><td>${inp.max ? kg(Math.round(inp.max * 2) / 2) : ''}</td><td></td></tr></table>
    <div class="grow"></div>${note('Фото честнее весов', 'Сними себя спереди, сбоку и сзади сегодня и через 12 недель. То же место, тот же свет, утром до еды.')}` });
  pages.push(nextPage({ title: 'Прошёл 12 недель', text: 'Сравни «до и после» и бери следующий блок: он уже есть в книге «РОСТ» и в Setly. Веса начинай с тех, на которых закончил.', bye: 'Не пропускай. Рома' }));

  pages.splice(1, 0, tocPage(weeks, pages.filter((p) => p.toc).map((p) => [p.id!, p.toc!])));
  return docHtml({ title: fat ? 'меньше жира' : 'больше мышц', pages, css: PLAN_CSS + PROG_CSS, preview });
}

export function renderProgramPdf(inp: RostProgramInput): Promise<Buffer> {
  return renderDocPdf(programHtml(inp));
}

/** До оплаты: обложка, «твои цифры» и вся первая неделя картинками. */
export const renderProgramPreviews = (inp: RostProgramInput): Promise<Buffer[]> => renderPreviews(programHtml(inp, true));
