import { BOOK_PROGRAMS } from '@fit/shared/data';
import { ARROW, CREAM, DARK, INK, M, OR, docHtml, note, photo, type DocPage } from './rost-doc.js';
import { bodySvg } from './rost-body.js';
import { PLAN_CSS } from './rost-pages.js';
import { PROG_CSS, loadPage, programWeeks, sharedDayPage } from './baza-program-pdf.js';
import { renderDocPdf } from './rost-print.js';

/**
 * Бесплатный файл «БАЗА» (23.12.2026): 10 правил, по одному на экран, и программа на 12 недель.
 * Правила, цифры и исследования — из прежней «БАЗЫ» Ромы. Файл общий для всех, без имени:
 * печатается один раз, дальше Рома присылает PDF боту.
 */

const DEEP = '#e04d08'; // оранжевый текст на светлой странице
const bot = (start: string) => `https://t.me/roma_baza_bot?start=${start}`;

interface Rule {
  title: string;
  /** коротко для карты и чек-листа */
  short: string;
  check: string;
  tone: 'dark' | 'light' | 'orange';
  visual: string;
  why: string;
  how: Array<[string, string]>;
  miss: string;
  src: string;
  bg?: string;
}

/** Столбик сравнения: подпись, длина в процентах, значение. */
const cmp = (t: string, k: number, v: string, on: boolean) => `<div class="cm${on ? ' on' : ''}"><span>${t}</span><div><i style="width:${k}%"></i><b>${v}</b></div></div>`;

const ladder = (() => {
  const w = [['60', '8'], ['60', '9'], ['60', '10'], ['62,5', '8']];
  return `<div class="ld">${w.map(([k, r], i) => `<div style="height:${150 + i * 46}px"${i === 3 ? ' class="o"' : ''}><b>${k}<em>×</em>${r}</b><span>неделя ${i + 1}</span></div>`).join('')}</div>`;
})();

const reserve = `<div class="big2"><b>1–3</b><span>повтора<br>в запасе</span></div><div class="rz" style="margin-bottom:8px">${[1, 2, 3, 4, 5, 6, 7, 8].map((i) => `<i>${i}</i>`).join('')}<i class="e">9</i><i class="e">10</i></div><p class="cap">Мог бы сделать 10, остановился на 8. Запас два.</p>`;

const order = `<div class="ord">
  <div class="p1"><img src="${photo('technique')}" style="object-position:38% 20%"><b>1</b><span>жим, присед, тяга</span></div>
  <div class="p2"><img src="${photo('triceps')}" style="object-position:30% 40%"><b>2</b><span>трицепс, бицепс, махи</span></div></div>`;

const stretch = `<div class="st"><div>${cmp('Сгибание ног сидя', 65, '+14%', true)}${cmp('лёжа', 42, '+9%', false)}<div style="height:20px"></div>${cmp('Трицепс из-за головы', 92, '+20%', true)}${cmp('руки внизу', 64, '+14%', false)}</div>${bodySvg('back', { hams: 1, triceps: 1 }, { h: 316 })}</div><p class="cap">Рост мышцы за 12 недель. Замер на МРТ.</p>`;

const twice = (() => {
  const A = { quads: 1, chest: 1, back: 1, hams: 1, front_delts: 1, triceps: 1 } as const;
  const d = ['пн', 'вт', 'ср', 'чт', 'пт', 'сб', 'вс'];
  return `<div class="wk">${d.map((t, i) => `<div class="${i % 2 === 0 && i < 6 ? 'o' : ''}">${i % 2 === 0 && i < 6 ? bodySvg('front', A, { h: 142 }) : ''}<b>${t}</b></div>`).join('')}</div>
  ${cmp('мышца 2–3 раза в неделю', 100, '0,49', true)}${cmp('мышца 1 раз в неделю', 61, '0,30', false)}<p class="cap">Величина эффекта: чем больше, тем сильнее рост.</p>`;
})();

const curve = (() => {
  const X = (s: number) => 14 + s * 15.2;
  const Y = (s: number) => 214 - 178 * (1 - Math.exp(-s / 9));
  const pts = Array.from({ length: 61 }, (_, i) => i / 2);
  const line = (from: number, to: number) => pts.filter((s) => s >= from && s <= to).map((s, i) => `${i ? 'L' : 'M'}${X(s).toFixed(1)} ${Y(s).toFixed(1)}`).join('');
  return `<svg viewBox="0 0 488 250" class="dia"><path d="${line(6, 10)}L${X(10)} 214L${X(6)} 214Z" fill="${OR}" fill-opacity=".22"/><path d="${line(0, 30)}" fill="none" stroke="${INK}" stroke-opacity=".28" stroke-width="7" stroke-linecap="round"/><path d="${line(0, 10)}" fill="none" stroke="${OR}" stroke-width="9" stroke-linecap="round"/><circle cx="${X(10)}" cy="${Y(10).toFixed(1)}" r="12" fill="${OR}" stroke="${CREAM}" stroke-width="4"/>
    <text x="${X(10) + 20}" y="${(Y(10) + 38).toFixed(0)}" font-family="O" font-weight="700" font-size="42" fill="${INK}">6–10</text><text x="${X(10) + 20}" y="${(Y(10) + 60).toFixed(0)}" font-family="I" font-weight="700" font-size="16" fill="${INK}" fill-opacity=".7">хватает на первые месяцы</text>
    <path d="M14 214H474" stroke="${INK}" stroke-opacity=".35" stroke-width="2"/>${[0, 10, 20, 30].map((s) => `<text x="${X(s)}" y="238" font-family="I" font-weight="700" font-size="15" text-anchor="middle" fill="${INK}" fill-opacity=".65">${s}</text>`).join('')}</svg><p class="cap">Подходов на мышцу в неделю. Это схема, форма кривой примерная.</p>`;
})();

const range = `<div class="big2"><b>6–30</b><span>повторов<br>растят мышцы</span></div><div class="rg"><i style="flex:5"><b>1–5</b>сила</i><i class="m" style="flex:7"><b>6–12</b>удобнее всего</i><i class="o" style="flex:12"><b>13–30</b>растёт так же</i></div><p class="cap">Главное, чтобы конец подхода был тяжёлым.</p>`;

const timer = (() => {
  const c = 2 * Math.PI * 118;
  return `<svg viewBox="0 0 280 280" width="306" height="306" style="display:block;margin:0 auto 4px"><circle cx="140" cy="140" r="118" fill="none" stroke="${INK}" stroke-opacity=".18" stroke-width="20"/><circle cx="140" cy="140" r="118" fill="none" stroke="${INK}" stroke-width="20" stroke-linecap="round" stroke-dasharray="${(c * 0.82).toFixed(0)} ${c.toFixed(0)}" transform="rotate(-90 140 140)"/>${Array.from({ length: 12 }, (_, i) => `<path d="M140 44V54" stroke="${INK}" stroke-opacity=".5" stroke-width="3" stroke-linecap="round" transform="rotate(${i * 30} 140 140)"/>`).join('')}<text x="140" y="169" font-family="O" font-weight="700" font-size="84" text-anchor="middle" fill="${INK}">2:30</text></svg>`;
})();

const protein = `<div class="pr">${[60, 70, 80, 90, 100].map((k) => `<div><b>${k * 1.6}</b><span>${k} кг</span></div>`).join('')}</div><p class="cap">Граммов белка в день под твой вес.</p>`;

const sleep = `<div class="sl"><div><b>−18%</b><span>синтез белка<br>в мышцах</span></div><div><b>−24%</b><span>тестостерон</span></div><div><b>+21%</b><span>кортизол, гормон<br>стресса</span></div></div><p class="cap">Одна ночь совсем без сна. Замер на следующий день.</p>`;

const RULES: Rule[] = [
  { title: 'Записывай<br>тренировки', short: 'Записывай тренировки', check: 'Записал подходы и побил прошлый раз', tone: 'dark', visual: ladder,
    why: 'Мышце нужна причина расти: сегодня чуть больше, чем в прошлый раз. 43 человека 8 недель добавляли либо вес, либо повторы. Выросли почти одинаково.',
    how: [['Пиши вес и повторы', 'каждого подхода, хоть в заметках'], ['Побей прошлый раз', 'плюс повтор или плюс 2,5 кг'], ['Дошёл до верха диапазона', 'прибавь вес и начни снизу']],
    miss: 'Каждый раз брать случайный вес и менять упражнения каждую неделю.', src: 'Plotkin et al., 2022, PeerJ' },
  { title: 'Почти<br>до отказа', short: 'Почти до отказа', check: 'Оставил 1–3 повтора в запасе', tone: 'light', visual: reserve,
    why: 'Растят последние тяжёлые повторы. Полный отказ явной прибавки не дал, а устаёшь от него сильно.',
    how: [['Спроси себя после подхода', 'сколько ещё сделал бы чисто'], ['Присед, жим, тяга', '2–3 в запасе, отказ тут опасен'], ['Махи, бицепс, трицепс', 'последний подход до 0–1']],
    miss: 'Думать «больше не могу», когда можешь ещё 4–5. Раз в две недели проверь себя на тренажёре.', src: 'Robinson et al., 2024, Sports Medicine. Refalo et al., 2023, Sports Medicine' },
  { title: 'Тяжёлое<br>первым', short: 'Тяжёлое первым', check: 'Начал с тяжёлого, мелкое в конце', tone: 'dark', visual: order,
    why: 'Устал трицепс, и жим не пойдёт. Я сам так испортил себе тренировку. По 11 исследованиям сила растёт в том, что стоит в начале.',
    how: [['Сначала присед, жим или тяга', 'то, в чём хочешь стать сильнее'], ['Потом тренажёры и гантели', 'жимы, тяги блоков, жим ногами'], ['В конце мелкие мышцы', 'руки, плечи, икры, пресс']],
    miss: 'Начинать с пресса или трицепса до жжения, а потом идти под штангу.', src: 'Nunes et al., 2021, European Journal of Sport Science' },
  { title: 'Растягивай<br>под весом', short: 'Растягивай под весом', check: 'Опускал вес до растяжения', tone: 'light', visual: stretch,
    why: 'Мышца растёт сильнее, когда работает растянутой. Одно и то же движение в разных положениях даёт разный рост.',
    how: [['Ноги сгибай сидя', 'корпус чуть вперёд'], ['Трицепс из-за головы', 'канат на блоке или гантель'], ['Опускай медленно и до конца', 'низ движения не обрезай']],
    miss: 'Делать половинки сверху, где легко. Штанга касается груди, присед глубокий.', src: 'Maeo et al., 2021, MSSE. Maeo et al., 2023, European Journal of Sport Science' },
  { title: 'Два раза<br>в неделю', short: 'Каждая мышца дважды', check: 'Каждая мышца дважды в неделю', tone: 'dark', visual: twice,
    why: 'Раздели те же подходы на две тренировки, и каждый сделаешь свежим.',
    how: [['Ходишь 3 раза', 'всё тело каждый раз'], ['Ходишь 4 раза', 'верх, низ, верх, низ'], ['Между ними день отдыха', 'для одной и той же мышцы']],
    miss: 'Сплит на 5 дней, когда ходишь 2–3 раза. Половина мышц выпадает.', src: 'Schoenfeld et al., 2016, Sports Medicine. По 67 исследованиям важнее всего общее число подходов: Pelland et al., 2026' },
  { title: 'До 10 подходов<br>на мышцу', short: 'До 10 подходов на мышцу', check: '6–10 подходов на мышцу за неделю', tone: 'light', visual: curve,
    why: 'Каждый следующий подход добавляет всё меньше, а восстановиться всё тяжелее.',
    how: [['Считай только рабочие', 'разминка не в счёт'], ['Начни с 6–10 в неделю', 'на каждую мышцу'], ['Встал прогресс, а силы есть', 'добавь 2–3 подхода']],
    miss: '5 упражнений на бицепс по 4 подхода. Через неделю болят локти, а руки те же.', src: 'Schoenfeld et al., 2017, Journal of Sports Sciences. Pelland et al., 2026, Sports Medicine' },
  { title: 'От 6 до 30<br>повторов', short: 'От 6 до 30 повторов', check: 'Повторы от 6 до 30, конец тяжёлый', tone: 'dark', visual: range,
    why: '8 тяжёлых и 25 лёгких растят одинаково, если конец подхода близко к отказу. Это 21 исследование. Для силы нужны тяжёлые веса.',
    how: [['Присед, жим, тяги', '6–10 повторов'], ['Тренажёры и гантели', '8–15 повторов'], ['Плечи, руки, икры', '12–20 повторов']],
    miss: 'Лёгкий вес «для рельефа». Рельеф даёт низкий процент жира.', src: 'Schoenfeld et al., 2017, Journal of Strength and Conditioning Research' },
  { title: 'Отдыхай<br>2–3 минуты', short: 'Отдыхай 2–3 минуты', check: 'Отдыхал 2–3 минуты по таймеру', tone: 'orange', visual: timer,
    why: 'Отдохнул 40 секунд, и следующий подход слабее. За 8 недель отдых 3 минуты дал больше силы и бедра, чем 1 минута.',
    how: [['Присед, жим, тяга', '2–3 минуты'], ['Тренажёры и мелкие мышцы', '1,5–2 минуты'], ['Ставь таймер', 'чтобы не залипнуть в телефоне']],
    miss: 'Силовая по кругу без отдыха, «чтобы жир горел». Теряешь повторы и рост.', src: 'Schoenfeld et al., 2016, JSCR. Singer et al., 2024, Frontiers in Sports and Active Living' },
  { title: 'Белок: вес<br>на 1,6', short: 'Белок: твой вес на 1,6', check: 'Белок: вес тела на 1,6 г', tone: 'dark', visual: protein, bg: 'food',
    why: '49 исследований, 1 863 человека: белок усиливает рост, но выше 1,6 г на кило прибавки уже нет.',
    how: [['Умножь свой вес на 1,6', 'это граммы в день'], ['Раздели на 3–4 приёма', 'по 25–40 г, время неважно'], ['100 г курицы это 30 г', '3 яйца 18 г, 100 г творога 17 г']],
    miss: 'Думать «я и так много ем». Запиши три обычных дня и посчитай.', src: 'Morton et al., 2018, British Journal of Sports Medicine' },
  { title: 'Спи<br>7–9 часов', short: 'Спи 7–9 часов', check: 'Спал 7–9 часов', tone: 'dark', visual: sleep,
    why: 'В зале даёшь мышце сигнал, растёт она потом. Недосып бьёт как раз по росту.',
    how: [['Ложись в одно время', 'даже в выходные'], ['За час до сна без телефона', 'темно, тихо, прохладно'], ['Не выспался', 'сделай тренировку легче, но приди']],
    miss: '«Отосплюсь на выходных». Одной длинной ночью неделю не отыграть.', src: 'Lamon et al., 2021, Physiological Reports. Watson et al., 2015, Sleep' },
];

const CROSS = `<svg viewBox="0 0 28 28"><path d="M4 4 24 24M24 4 4 24" stroke="${OR}" stroke-width="5" stroke-linecap="round"/></svg>`;
const MYTHS: Array<[string, string, string]> = [
  ['Протеин за полчаса', 'Важно, сколько белка за весь день. По 23 исследованиям время само по себе разницы не дало.', 'Schoenfeld, 2013'],
  ['Качай пресс, уйдёт живот', 'Люди 12 недель тренировали одну ногу. Жир ушёл в основном с рук и туловища.', 'Ramírez-Campillo, 2013'],
  ['BCAA растят мышцы', 'Мышцам нужен полный белок. Он есть в обычной еде.', 'Wolfe, 2017'],
  ['Лёгкий вес на рельеф', 'Рост от лёгкого и тяжёлого одинаковый. Рельеф это процент жира.', 'Schoenfeld, 2017'],
];

const SOURCES = [
  'Plotkin D. et al. Progressive overload without progressing load? PeerJ, 2022',
  'Robinson Z.P. et al. Proximity to failure, strength gain and hypertrophy. Sports Medicine, 2024',
  'Refalo M.C. et al. Proximity-to-failure and muscle hypertrophy. Sports Medicine, 2023',
  'Nunes J.P. et al. Resistance exercise order. European Journal of Sport Science, 2021',
  'Maeo S. et al. Hamstrings hypertrophy at long vs short muscle lengths. MSSE, 2021',
  'Maeo S. et al. Triceps hypertrophy, overhead vs neutral arm. European Journal of Sport Science, 2023',
  'Schoenfeld B.J. et al. Training frequency and hypertrophy. Sports Medicine, 2016',
  'Pelland J.C. et al. Dose response: volume and frequency. Sports Medicine, 2026',
  'Schoenfeld B.J. et al. Weekly volume and muscle mass. Journal of Sports Sciences, 2017',
  'Schoenfeld B.J. et al. Low- vs high-load training. JSCR, 2017',
  'Schoenfeld B.J. et al. Longer interset rest periods. JSCR, 2016',
  'Singer A. et al. Inter-set rest interval and hypertrophy. Frontiers in Sports and Active Living, 2024',
  'Morton R.W. et al. Protein supplementation. British Journal of Sports Medicine, 2018',
  'Lamon S. et al. Acute sleep deprivation. Physiological Reports, 2021',
  'Watson N.F. et al. Recommended amount of sleep. Sleep, 2015',
  'Schoenfeld B.J. et al. Protein timing. JISSN, 2013',
  'Ramírez-Campillo R. et al. Regional fat changes. JSCR, 2013',
  'Wolfe R.R. Branched-chain amino acids: myth or reality? JISSN, 2017',
  'Kreider R.B. et al. ISSN position stand: creatine. JISSN, 2017',
  'Burke R. et al. Creatine and regional hypertrophy. Nutrients, 2023',
];

const FREE_CSS = `
.bz{position:absolute;left:0;right:0;bottom:0;padding:0 ${M}px 30px;z-index:2}.bz h1{font-size:224px;line-height:.98;letter-spacing:-.03em;margin-left:-6px;white-space:nowrap}.bz h3{white-space:nowrap;font-size:37px;line-height:1.08}
.rh{display:flex;align-items:center;gap:18px;margin:2px 0 14px}.rh b{font-family:O;font-weight:700;font-size:118px;line-height:.95;letter-spacing:-.03em;color:${OR}}.orange .rh b{color:${CREAM}}.rh h2{white-space:nowrap;font-size:46px;line-height:1.04;margin:0}
.rl .why{font-size:18px;line-height:1.38;font-weight:600;margin:14px 0 10px;opacity:.9}.rl .in{bottom:20px}.rl .cap{font-size:14px}
.rl.pg{font-weight:500}
.hw{list-style:none;counter-reset:s}.hw li{counter-increment:s;display:grid;grid-template-columns:34px 1fr;border-top:1px solid rgba(255,247,235,.16);padding:9px 0 10px;line-height:1.3;font-size:16px}.hw li:before{content:counter(s);font-family:O;font-weight:700;font-size:28px;line-height:1.25;color:${OR};grid-row:1/3}.light .hw li,.orange .hw li{border-color:rgba(21,18,22,.18)}.light .hw li:before{color:${DEEP}}.orange .hw li:before{color:${INK}}.hw b{font-weight:800;font-size:18px}.hw span{opacity:.76;grid-column:2}
.ms{border-radius:16px;padding:12px 16px 13px;background:rgba(255,104,35,.16);font-size:15.5px;line-height:1.36;font-weight:600;margin-top:8px}.ms b{font-family:O;font-weight:700;font-size:19px;text-transform:uppercase;color:${OR};margin-right:8px}.light .ms b{color:#c93c00}.orange .ms{background:${INK};color:${CREAM}}
.rl .src{margin-top:10px;font-size:12.5px;line-height:1.35}
.ld{display:flex;align-items:flex-end;gap:7px}.ld div{flex:1;border-radius:16px;background:rgba(255,247,235,.1);padding:14px 12px;display:flex;flex-direction:column;justify-content:space-between}.ld .o{background:${OR};color:${INK}}.ld b{font-family:O;font-weight:700;font-size:33px;line-height:1;white-space:nowrap;letter-spacing:-.02em}.ld em{font-style:normal;opacity:.5;margin:0 2px;font-size:22px}.ld span{font-size:14px;font-weight:700;opacity:.7}
.big2{display:flex;align-items:center;gap:16px;margin-bottom:10px}.big2 b{font-family:O;font-weight:700;font-size:158px;line-height:1;letter-spacing:-.03em;color:${OR};white-space:nowrap}.light .big2 b{color:${DEEP}}.big2 span{font-weight:800;font-size:20px;line-height:1.25}
.light .rz .e{border-color:rgba(21,18,22,.4);color:rgba(21,18,22,.55)}
.ord{display:grid;grid-template-columns:1.55fr 1fr;gap:8px;height:330px}.ord div{position:relative;border-radius:20px;overflow:hidden}.ord img{width:100%;height:100%;object-fit:cover;display:block}.ord div:after{content:'';position:absolute;inset:0;background:linear-gradient(rgba(8,6,7,0) 42%,rgba(8,6,7,.9))}.ord b{position:absolute;z-index:2;left:14px;bottom:28px;font-family:O;font-weight:700;font-size:92px;line-height:1;color:${OR}}.ord span{position:absolute;z-index:2;left:16px;bottom:13px;font-weight:800;font-size:15px}
.st{display:grid;grid-template-columns:1fr auto;gap:14px;align-items:center}.cm span{font-size:15.5px;font-weight:700;display:block;margin:5px 0 4px}.cm>div{display:flex;align-items:center;gap:10px;padding-right:78px}.cm i{height:33px;border-radius:9px;background:rgba(255,247,235,.24);flex:none}.light .cm i{background:rgba(21,18,22,.2)}.cm b{font-family:O;font-weight:700;font-size:25px;line-height:1}.cm.on i{background:${OR}!important}.cm.on b{font-size:32px}
.wk{display:grid;grid-template-columns:repeat(7,1fr);gap:5px;margin-bottom:8px}.wk div{height:188px;border-radius:13px;background:rgba(255,247,235,.05);display:flex;flex-direction:column;align-items:center;justify-content:flex-end;padding-bottom:9px;gap:5px;overflow:hidden}.wk .o{background:rgba(255,104,35,.17)}.wk b{font-weight:700;font-size:15px;opacity:.7}.wk .o b{opacity:1}
.rg{display:flex;gap:5px;margin:2px 0 9px}.rg i{font-style:normal;border-radius:14px;background:rgba(255,247,235,.12);padding:11px 12px 13px;font-size:14px;font-weight:700;line-height:1.25;white-space:nowrap}.rg b{display:block;font-family:O;font-weight:700;font-size:31px;line-height:1.15}.rg .m{background:${OR};color:${INK}}.rg .o{background:rgba(255,104,35,.34)}
.pr{display:grid;grid-template-columns:repeat(5,1fr);gap:6px;margin-bottom:7px}.pr div{border-radius:14px;background:#1d1815;padding:9px 10px 11px;text-align:center}.pr b{font-family:O;font-weight:700;font-size:38px;line-height:1.1;display:block}.pr span{font-size:14px;font-weight:700;opacity:.7}.pr div:nth-child(3){background:${OR};color:${INK}}
.sl{display:grid;gap:3px;margin-bottom:6px}.sl div{display:grid;grid-template-columns:272px 1fr;align-items:center;border-top:1px solid rgba(255,247,235,.16)}.sl div:first-child{border:0}.sl b{font-family:O;font-weight:700;font-size:98px;line-height:1.08;letter-spacing:-.03em;color:${OR}}.sl span{font-size:18px;font-weight:700;line-height:1.3}
.mp a{display:grid;grid-template-columns:62px 1fr 20px;align-items:center;border-top:1px solid rgba(255,247,235,.16);height:67px;font-weight:800;font-size:20.5px}.mp b{font-family:O;font-weight:700;font-size:40px;line-height:1;color:${OR}}.mp svg{color:${OR}}
.my div{border-top:1px solid rgba(255,247,235,.17);padding:18px 0 19px 46px;position:relative}.my svg{position:absolute;left:0;top:20px;width:28px;height:28px}.my b{font-family:O;font-weight:700;font-size:27px;line-height:1.15;display:block;text-transform:uppercase}.my span{display:block;font-size:17px;line-height:1.38;margin-top:5px;opacity:.85}.my small{font-size:12.5px;opacity:.6;margin-left:6px;white-space:nowrap}
.ch div{display:flex;align-items:center;gap:16px;border-top:1.5px solid rgba(21,18,22,.14);height:69px;font-weight:800;font-size:18.5px;line-height:1.2}.ch i{flex:none;width:36px;height:36px;border-radius:11px;border:2.5px solid ${OR};background:#fff}
.sc{list-style:none;counter-reset:s}.sc li{counter-increment:s;display:grid;grid-template-columns:28px 1fr;font-size:13.5px;line-height:1.35;padding:5px 0;opacity:.85}.sc li:before{content:counter(s);font-weight:800;color:${OR}}
.p12{display:grid;grid-template-columns:34px 1fr 1fr 1fr;gap:5px 6px;align-items:center;margin-bottom:12px}.p12 span{font-size:14px;font-weight:700;opacity:.65;text-align:center}.p12 b{font-family:O;font-weight:700;font-size:22px;line-height:1;opacity:.75}.p12 a{height:33px;border-radius:9px;background:rgba(255,247,235,.17);display:flex;align-items:center;justify-content:center;font-family:O;font-weight:700;font-size:22px;line-height:1}.p12 .m{background:rgba(255,104,35,.42)}.p12 .o{background:${OR};color:${INK}}.p12 .g{background:none;border:2px dashed rgba(255,247,235,.38)}
.lgd{display:grid;gap:6px}.lgd div{display:flex;align-items:center;gap:12px;font-size:16px;font-weight:600}.lgd i{flex:none;width:24px;height:24px;border-radius:7px;background:rgba(255,247,235,.17)}.lgd .m{background:rgba(255,104,35,.42)}.lgd .o{background:${OR}}.lgd .g{background:none;border:2px dashed rgba(255,247,235,.38)}.lgd b{display:inline-block;min-width:44px;font-family:O;font-weight:700;font-size:20px}
.j12 th:first-child{width:46px!important}.j12 th{font-size:17px!important}.j12 td:first-child{font-family:O;font-size:22px!important}
.bt{display:flex;align-items:center;justify-content:space-between;border-radius:20px;background:${OR};color:${INK};padding:17px 20px 18px;margin-bottom:10px}.bt b{font-family:O;font-weight:700;font-size:29px;line-height:1.08;text-transform:uppercase;display:block}.bt span span{display:block;font-size:15.5px;font-weight:600;line-height:1.32;margin-top:4px}.bt svg{width:30px;height:21px;flex:none;margin-left:14px}.bt.g{background:#1f1916;color:${CREAM};border:1px solid rgba(255,247,235,.14)}.bt.g svg{color:${OR}}`;

function rulePage(r: Rule, i: number): DocPage {
  const n = String(i + 1).padStart(2, '0');
  const head = `<div class="rh"><b>${n}</b><h2>${r.title}</h2></div>`;
  const bg = r.bg ? `<div class="ph top" style="height:470px;top:-58px"><img src="${photo(r.bg)}" style="object-position:50% 6%"><i style="position:absolute;inset:0;background:linear-gradient(rgba(8,6,7,0) 38%,rgba(8,6,7,.86) 66%,${DARK} 94%)"></i></div><div style="height:246px;flex:none"></div>` : '';
  return {
    id: `r${i + 1}`, tone: r.tone, cls: 'rl', sec: `правило ${i + 1} из 10`,
    body: `${bg}<div style="position:relative">${head}${r.visual}</div><p class="why">${r.why}</p>
      <div class="grow"></div><ol class="hw">${r.how.map(([t, d]) => `<li><b>${t}</b><span>${d}</span></li>`).join('')}</ol>
      <div class="ms"><b>Ошибка</b>${r.miss}</div><p class="src">${r.src}</p>`,
  };
}

export function bazaFreeHtml(): string {
  const prog = BOOK_PROGRAMS.find((p) => p.key === 'rost_b1');
  if (!prog) throw new Error('Нет программы rost_b1');
  const weeks = programWeeks(prog);
  const letter = (d: { title: string }) => (d.title.includes('Б') ? 'b' : 'a');
  // в неделях 1–2 и 12 подходов меньше, в неделях 3–11 нагрузка одна: хватает четырёх экранов
  const easy = weeks[0]!, work = weeks[2]!;
  const target = (w: number, d: { title: string }) => `${w < 3 || w === 12 ? 'e' : 'w'}${letter(d)}`;
  const tone = (w: number) => (w === 12 ? 'g' : w < 3 ? '' : w < 7 ? 'm' : 'o');
  const pages: DocPage[] = [
    { id: 'cover', bare: true, body: `<img src="${photo('roma-full')}" style="position:absolute;left:0;top:0;width:540px;height:794px;object-fit:cover"><div style="position:absolute;left:0;right:0;top:300px;bottom:0;background:linear-gradient(rgba(8,6,7,0),rgba(8,6,7,.93) 52%,${DARK} 78%)"></div>
      <div class="cov" style="z-index:3"><div class="row"><b>РОСТ</b><span>Рома Марданян<br>жим 205 без химии</span></div></div>
      <div class="bz"><h1>База</h1><h3>10 правил,<br>на которых <em style="font-style:normal;color:${OR}">растут мышцы</em></h3><p class="go" style="text-align:left;margin:12px 0 0">Каждое проверено исследованиями.<br>В конце программа на 12 недель.</p></div>` },
    { id: 'toc', sec: 'вся база', body: `<h2 style="margin-bottom:4px">Вся <em>база</em></h2><p class="cap" style="margin-bottom:14px">Сохрани скрин. Нажми на правило, оно откроется.</p>
      <div class="mp">${RULES.map((r, i) => `<a href="#r${i + 1}"><b>${i + 1}</b><span>${r.short}</span>${ARROW}</a>`).join('')}</div><div class="grow"></div>
      <div class="ln"><a href="#prog">Программа на 12 недель${ARROW}</a><a href="#check">Чек-лист${ARROW}</a></div><p class="src" style="margin-top:10px">Есть травмы, боли или болезни: сначала к врачу.</p>` },
    ...RULES.map(rulePage),
    { id: 'myths', sec: 'мифы', body: `<h2>Не трать <em>силы</em></h2><div class="my">${MYTHS.map(([t, d, s]) => `<div>${CROSS}<b>${t}</b><span>${d}<small>${s}</small></span></div>`).join('')}</div>
      <div class="grow"></div>${note('А креатин работает', 'Моногидрат, 3–5 г каждый день. Самая изученная добавка: небольшая прибавка к росту мышц. Болезни почек: сначала к врачу.')}<p class="src" style="margin-top:10px">Kreider et al., 2017, JISSN. Burke et al., 2023, Nutrients</p>` },
    { id: 'prog', sec: 'программа на 12 недель', body: `<h2 style="margin-bottom:8px">12 <em>недель</em></h2><p style="margin-bottom:14px">Три тренировки в неделю, А и Б по очереди. Нажми на клетку, она откроется.</p>
      <div class="p12"><span></span><span>пн</span><span>ср</span><span>пт</span>${weeks.map((w) => `<b>${w.week}</b>${w.days.map((d) => `<a class="${tone(w.week)}" href="#${target(w.week, d)}">${letter(d) === 'a' ? 'А' : 'Б'}</a>`).join('')}`).join('')}</div>
      <div class="lgd"><div><i></i><span><b>1–2</b> мало подходов, ищешь веса</span></div><div><i class="m"></i><span><b>3–6</b> подходов больше</span></div><div><i class="o"></i><span><b>7–11</b> те же подходы, но ближе к отказу</span></div><div><i class="g"></i><span><b>12</b> лёгкая неделя, вес тот же</span></div></div>
      <div class="grow"></div>${note('Разминка', 'Перед первым упражнением 2–3 лёгких подхода. Пустой гриф на 10, потом половина веса на 5.')}` },
    sharedDayPage({ id: 'ea', sec: 'недели 1, 2 и 12', weeks: 'недели 1, 2 и 12', wk: easy, di: 0, next: ['eb', 'тренировка Б'] }),
    sharedDayPage({ id: 'eb', sec: 'недели 1, 2 и 12', weeks: 'недели 1, 2 и 12', wk: easy, di: 1, next: ['wa', 'недели 3–11'] }),
    sharedDayPage({ id: 'wa', sec: 'недели 3–11', weeks: 'недели 3–11', wk: work, di: 0, next: ['wb', 'тренировка Б'] }),
    sharedDayPage({ id: 'wb', sec: 'недели 3–11', weeks: 'недели 3–11', wk: work, di: 1, next: ['load', 'когда добавлять вес'] }),
    loadPage(),
    { id: 'log', tone: 'light', sec: 'дневник', body: `<h2 style="margin-bottom:6px">Дневник</h2><p style="margin-bottom:12px">Впиши лучший подход недели: вес и повторы. Например 60 × 8.</p>
      <table class="jr j12" style="--h:54px"><tr><th></th><th>присед</th><th>жим</th><th>румынская</th><th>гантели</th></tr>${weeks.map((w) => `<tr><td>${w.week}</td><td></td><td></td><td></td><td></td></tr>`).join('')}</table>
      <div class="grow"></div><p class="cap">Слева номер недели. Не хочешь печатать: веди в заметках.</p>` },
    { id: 'check', tone: 'light', sec: 'чек-лист', body: `<h2 style="margin-bottom:6px">10 <span style="color:${DEEP}">из 10?</span></h2><p style="margin-bottom:14px">Отметь, что выполнил за неделю.</p><div class="ch">${RULES.map((r) => `<div><i></i>${r.check}</div>`).join('')}</div><div class="grow"></div><p style="font-weight:800">Семь и больше: растёшь.</p>` },
    { id: 'next', sec: 'что дальше', body: `<div class="ph top" style="height:600px;top:-58px"><img src="${photo('dumbbells')}" style="object-position:50% 0"></div><div style="height:438px;flex:none"></div>
      <h2 style="position:relative;margin-bottom:8px">А дальше <em>план</em></h2><p style="position:relative;margin-bottom:16px">Эта программа одна на всех. Твой план считаю по твоему жиму, цели и дням.</p>
      <a class="bt" href="${bot('plan')}"><span><b>Собрать мой план</b><span>несколько вопросов в боте, первую тренировку покажу сразу</span></span>${ARROW}</a>
      <a class="bt g" href="${bot('lvl_ig')}"><span><b>Узнать свой уровень</b><span>скольких людей ты сильнее в жиме</span></span>${ARROW}</a>
      <div class="grow"></div><p style="font-weight:800">Увидимся в зале. Рома</p>` },
    { id: 'src', sec: 'исследования', body: `<h2 style="margin-bottom:6px">Проверь <em>сам</em></h2><p class="cap" style="margin-bottom:10px">Все исследования из файла. Ищи по названию в PubMed или Google Scholar.</p><ol class="sc">${SOURCES.map((s) => `<li><span>${s}</span></li>`).join('')}</ol><div class="grow"></div>` },
  ];
  return docHtml({ title: 'БАЗА', pages, css: PLAN_CSS + PROG_CSS + FREE_CSS });
}

export const renderBazaFree = (): Promise<Buffer> => renderDocPdf(bazaFreeHtml());
