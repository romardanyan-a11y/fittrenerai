import { CREAM, INK, M, MUT, OR, note, photo, type DocPage } from './rost-doc.js';

/** Стиль и страницы, общие для файлов «Система жима» и «План РОСТ». */

export const PLAN_CSS = `
.cov{position:absolute;inset:0;padding:30px ${M}px 28px;display:flex;flex-direction:column}
.cov .row{display:flex;justify-content:space-between;align-items:flex-start;font-weight:700;font-size:14.5px;line-height:1.35}.cov .row b{font-family:O;font-size:32px;line-height:1;color:${OR}}.cov .row span{text-align:right;opacity:.75}
.cov h1{font-size:88px;margin-top:22px}
.cov .for{font-size:19px;font-weight:600;margin-top:10px;color:${MUT}}.cov .for b{color:${CREAM};font-weight:800}
.fx{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}.fx div{border-radius:16px;background:rgba(255,247,235,.07);padding:12px 14px 13px}.fx b{font-family:O;font-weight:700;font-size:38px;line-height:1.1;display:block}.fx span{font-size:14px;font-weight:600;line-height:1.25;display:block;opacity:.7}
.go{text-align:center;margin:0 0 20px;font-size:17.5px;font-weight:600;line-height:1.4;color:${MUT}}.go b{color:${CREAM};font-weight:800}
.gr{display:grid;gap:6px}.gr .w{display:flex;flex-direction:column;justify-content:center;padding-left:2px}.gr .w b{font-family:O;font-weight:700;font-size:25px;line-height:1}.gr .w span{font-size:12.5px;font-weight:600;opacity:.6;margin-top:2px}
.gr .c{border-radius:11px;background:rgba(255,247,235,.09);display:flex;flex-direction:column;align-items:center;justify-content:center;line-height:1}.gr .c b{font-family:O;font-weight:700;font-size:26px}.gr .c span{font-size:13px;font-weight:600;opacity:.65;margin-top:3px}.gr.th .c b{font-size:22px}.gr.th .c span{font-size:11.5px;margin-top:1px}.gr.th .w b{font-size:21px}.gr.tn .c{flex-direction:row;gap:6px}.gr.tn .c b{font-size:20px}.gr.tn .c span{font-size:12px;margin:2px 0 0}.gr.tn .w{flex-direction:row;align-items:center;justify-content:flex-start;gap:5px}.gr.tn .w b{font-size:20px;width:20px}.gr.tn .w span{font-size:10.5px}
.gr .g{background:rgba(255,247,235,.04)}.gr .g b{opacity:.6}.gr .o{background:${OR};color:${INK}}.gr .o span{opacity:.8}
.gr .hd{font-size:13px;font-weight:700;opacity:.6;text-align:center;align-self:end}
.ln{display:grid;grid-template-columns:1fr 1fr;gap:0 18px}.ln a{display:flex;justify-content:space-between;align-items:center;border-top:1px solid rgba(255,247,235,.16);height:37px;font-weight:700;font-size:16px}.ln svg{color:${OR};width:16px}
.jump{display:flex;align-items:center;justify-content:center;gap:16px;font-family:O;font-weight:700;font-size:92px;line-height:1.05;white-space:nowrap}.jump b{color:${OR}}.jump svg{width:44px;height:30px;color:${OR}}
.dia{width:100%;display:block}
.pw h1{font-size:84px;white-space:nowrap}.wh{display:flex;align-items:center;justify-content:space-between;gap:12px}.pw .tag{font-weight:800;font-size:15px;line-height:1;background:${OR};color:${INK};border-radius:99px;padding:9px 13px 10px}.orange .tag{background:${INK};color:${CREAM}}.g .tag{background:rgba(255,247,235,.16);color:${CREAM}}
.pw p{font-size:18.5px;margin-top:14px;max-width:470px;opacity:.86}
.sd{position:relative;z-index:2;text-align:center;font-weight:700;font-size:17px;line-height:1.4;margin-bottom:16px}.sd small{display:block;font-size:15.5px;font-weight:600;opacity:.65}
.dl a{display:grid;grid-template-columns:1fr auto 26px;align-items:center;gap:14px;border-top:1px solid rgba(255,247,235,.18);padding:11px 0;font-weight:700;font-size:18px}.dl b{font-family:O;font-weight:700;font-size:28px;line-height:1.1}.dl b em{font-style:normal;opacity:.55;font-size:22px;margin-left:8px}.dl svg{color:${OR}}.orange .dl a{border-color:rgba(21,18,22,.3)}.orange .dl svg{color:${INK}}
.pgs{display:flex;gap:4px;margin-top:14px}.pgs i{flex:1;height:5px;border-radius:3px;background:rgba(255,247,235,.17)}.pgs .on{background:${OR}}.orange .pgs i{background:rgba(21,18,22,.22)}.orange .pgs .on{background:${INK}}
.dh{display:flex;justify-content:space-between;align-items:flex-end;margin-bottom:14px}.dh h2{font-size:60px;margin:0;line-height:1}.dh div{font-size:15px;font-weight:700;line-height:1.3;text-align:right;opacity:.6;padding-bottom:5px}
.wu{display:flex;gap:7px;margin-bottom:12px;align-items:stretch}.wu div{flex:1;border-radius:14px;background:rgba(21,18,22,.07);padding:8px 12px 9px;white-space:nowrap}.wu .t{flex:none;background:none;padding:0 6px 0 0;font-size:14px;font-weight:700;line-height:1.25;display:flex;align-items:center;white-space:normal}.wu b{font-family:O;font-weight:700;font-size:26px;line-height:1.1;display:block}.wu span{font-size:14px;font-weight:600;opacity:.65}
.pre{font-size:15px;font-weight:600;line-height:1.35;margin:-3px 0 11px}.pre b{color:#c93c00}
.mc{background:radial-gradient(ellipse 330px 240px at 24% 42%,rgba(255,104,35,.26),rgba(255,104,35,0) 75%),${INK};color:${CREAM};border-radius:24px;padding:17px 20px 19px;margin-bottom:10px}
.mc .nm{font-weight:800;font-size:18px;line-height:1.25;display:flex;justify-content:space-between;align-items:baseline;gap:10px}.mc .nm span{font-weight:600;font-size:14.5px;opacity:.65;text-align:right;flex:none}
.mc .bg{display:flex;justify-content:space-between;align-items:center;margin:6px 0 8px}.mc .kg{font-family:O;font-weight:700;color:${OR};line-height:1.06;letter-spacing:-.02em;white-space:nowrap;position:relative}.mc .kg i{font-style:normal;font-family:U;font-weight:600;font-size:16px;letter-spacing:0;color:${CREAM};margin-left:5px}
.mc .side{text-align:center;font-size:13.5px;font-weight:600;color:${MUT};line-height:1}.pl{display:block;margin-bottom:5px}
.mc .bt{display:flex;justify-content:space-between;align-items:center;gap:12px}.mc .sr{font-family:O;font-weight:700;font-size:44px;line-height:1;white-space:nowrap}.mc .sr em{font-style:normal;opacity:.5;margin:0 6px;font-size:34px}
.mc.sm{padding:13px 20px 15px}.mc.sm .bg{margin:0 0 6px}.mc.sm .kg{font-size:62px}.mc.sm .side{text-align:right;font-size:14px;line-height:1.35}.mc.sm .side b{display:block;color:${CREAM};font-weight:800;font-size:17px}.mc.sm .sr{font-size:34px}.mc.sm .dots i{width:36px;height:36px}
.al{font-size:14.5px;font-weight:700;margin:8px 0 5px;display:flex;justify-content:space-between}.al span{opacity:.6;font-weight:600}
.ac{flex:1;min-height:0;display:flex;flex-direction:column}.ac>div{flex:1;max-height:132px;border-top:1.5px solid rgba(21,18,22,.14);display:flex;flex-direction:column;justify-content:center;gap:9px;padding:6px 0}.ac .h{display:flex;justify-content:space-between;align-items:center;gap:12px}.ac .h b{font-weight:800;font-size:19px;line-height:1.18}.ac .h span{font-family:O;font-weight:700;font-size:28px;line-height:1;white-space:nowrap}.ac .h em{font-style:normal;opacity:.45;margin:0 4px;font-size:22px}
.many .ac .h b{font-size:16.5px}.many .ac .h span{font-size:23px}.many .ac>div{gap:5px;padding:4px 0}.many .cells i{height:32px}.many .wu{margin-bottom:9px}.many .wu div{padding:5px 11px 6px}.many .wu b{font-size:22px}.many .wu span,.many .wu .t{font-size:12.5px}.many .mc{padding:12px 18px 14px;margin-bottom:8px;border-radius:20px}.many .mc .bg{margin:0 0 4px}.many .dh{margin-bottom:9px}.many .dh h2{font-size:48px}.many .mc .sr{font-size:34px}.many .dots i{width:36px;height:36px}.many .mc.sm .kg{font-size:50px}.many .mc.sm .sr{font-size:30px}
.cu{border-radius:17px;background:rgba(255,104,35,.15);padding:13px 17px 14px;font-size:16px;line-height:1.36;font-weight:600;margin-top:8px}.cu b{font-family:O;font-weight:700;font-size:22px;line-height:1.1;text-transform:uppercase;color:#c93c00;margin-right:7px}
.many .cu{padding:9px 15px 10px;font-size:14.5px}.many .cu b{font-size:19px}
.wr{margin-top:8px}.wr div{height:42px;border-bottom:1.5px solid rgba(21,18,22,.2);font-size:14px;font-weight:600;color:rgba(21,18,22,.5);display:flex;align-items:flex-end;padding-bottom:6px}
.nxt{display:flex;justify-content:flex-end;font-weight:700;font-size:16px;padding-top:13px}.nxt svg{color:${OR};margin-left:9px;vertical-align:-1px}
.at{display:flex;flex-direction:column;gap:8px}.at>div{border-radius:20px;background:rgba(255,247,235,.07);padding:9px 18px 11px;display:grid;grid-template-columns:1fr auto;align-items:center}.at b{font-family:O;font-weight:700;font-size:56px;line-height:1.05;letter-spacing:-.02em}.at b i{font-style:normal;font-family:U;font-weight:600;font-size:13px;margin-left:6px;letter-spacing:0}.at span{display:block;font-size:15px;font-weight:600;line-height:1.35;opacity:.8}.at .t{font-weight:800;font-size:16.5px;opacity:1}.at .o{background:${OR};color:${INK}}
.lad{display:flex;align-items:flex-end;gap:6px;margin:2px 0 13px}.lad div{flex:1;border-radius:11px;background:rgba(255,247,235,.1);padding:8px 9px;display:flex;flex-direction:column;justify-content:flex-end}.lad b{font-family:O;font-weight:700;font-size:25px;line-height:1.1}.lad span{font-size:13.5px;font-weight:600;opacity:.65}
.nr{border-top:1px solid rgba(21,18,22,.16);padding:11px 0;display:grid;grid-template-columns:1fr auto;gap:2px 12px;align-items:center}.nr b{font-weight:800;font-size:18px}.nr span{font-size:15px;opacity:.7;grid-column:1;line-height:1.3}.nr em{font-style:normal;font-family:O;font-weight:700;font-size:29px;color:#e04d08;grid-column:2;grid-row:1/3;white-space:nowrap}
.pt{position:absolute;width:32px;height:32px;margin:-16px 0 0 -16px;border-radius:50%;background:${OR};color:${INK};font-family:O;font-weight:700;font-size:18px;display:flex;align-items:center;justify-content:center;border:2.5px solid ${CREAM};z-index:2}
.six{display:grid;grid-template-columns:1fr 1fr;gap:0 20px}.six div{border-top:1px solid rgba(255,247,235,.17);padding:10px 0 12px;display:grid;grid-template-columns:30px 1fr}.six i{font-style:normal;font-family:O;font-weight:700;font-size:25px;line-height:1.1;color:${OR};grid-row:1/3}.six b{font-weight:800;font-size:17.5px;line-height:1.3}.six span{font-size:15px;line-height:1.35;opacity:.75}
.fd{position:relative;display:grid;grid-template-columns:1fr 1fr;gap:10px}.fd div{border-radius:18px;background:#1d1815;padding:14px 16px}.fd b{font-family:O;font-weight:700;font-size:42px;line-height:1.1;display:block;white-space:nowrap}.fd b i{font-style:normal;font-size:20px;margin-left:4px}.fd span{font-size:15.5px;font-weight:600;line-height:1.3;opacity:.75;display:block}
.sg div{display:flex;align-items:center;gap:16px;border-top:1.5px solid rgba(21,18,22,.14);padding:21px 0;font-weight:800;font-size:21px;line-height:1.25}.sg i{flex:none;width:40px;height:40px;border-radius:12px;border:2.5px solid ${OR};background:#fff}
.lg{width:100%;border-collapse:collapse}.lg th{font-size:15px;font-weight:700;text-align:left;padding:0 0 8px 12px;opacity:.6}.lg td{height:62px;border-top:1.5px solid rgba(21,18,22,.16);padding-left:12px;font-family:O;font-weight:700;font-size:26px}.lg td:first-child{padding-left:0;font-family:I;font-size:18px;line-height:1.25;width:190px}.lg td:last-child{background:#fff;border-left:1.5px solid rgba(21,18,22,.12);width:136px}
.nx div{border-top:1px solid rgba(255,247,235,.18);padding:14px 0}.nx b{font-family:O;font-weight:700;font-size:28px;line-height:1.15;display:block;text-transform:uppercase}.nx span{font-size:17px;line-height:1.4;display:block;margin-top:3px;opacity:.8}`;

/** Еда и сон под вес тела. protein — готовый диапазон; second — плитка про калории под цель. */
export function foodPage(bw: number, o: { protein?: string; second?: [string, string]; foot?: string; title?: string; sleep?: string } = {}): DocPage {
  const protein = o.protein ?? `${Math.round(bw * 1.6)}–${Math.round(bw * 2.2)}`;
  const second = o.second ?? ['+200–300', 'ккал в день, если вес тела стоит'];
  const foot = o.foot ?? 'Худеешь? Тогда рекорды отложи: на дефиците жим держат. Болезни почек или другие хронические: сначала к врачу, потом креатин.';
  return { id: 'food', sec: 'еда и сон', toc: 'Еда и сон', body: `<div class="ph top" style="height:640px;top:-58px"><img src="${photo('food')}" style="object-position:50% 30%"></div><div style="height:476px;flex:none"></div>
    <h2 style="position:relative">${o.title ?? 'Чтобы <em>росло</em>'}</h2>
    <div class="fd"><div><b>${protein}<i>г</i></b><span>белка в день под твой вес</span></div><div><b>${second[0]}</b><span>${second[1]}</span></div><div><b>7–9<i>ч</i></b><span>${o.sleep ?? 'сна, без него сила не растёт'}</span></div><div><b>3–5<i>г</i></b><span>креатина моногидрата каждый день</span></div></div>
    <div class="grow"></div>
    <p class="cap">${foot}</p>` };
}

export function signalsPage(week = 'Сделай неделю как разгрузочную из программы.'): DocPage {
  return { id: 'signals', tone: 'light', sec: 'когда отдохнуть', toc: 'Когда отдохнуть', body: `<h2>Пора <span style="color:#e04d08">отдохнуть?</span></h2><p style="margin-bottom:18px">Отметь, что про тебя сейчас.</p>
    <div class="sg">${['Три ночи подряд меньше 6 часов сна', 'Разминочный вес кажется тяжёлым', 'Вес упал две тренировки подряд', 'Ноют локти или плечо больше недели', 'Третью тренировку подряд не хочется в зал'].map((t) => `<div><i></i>${t}</div>`).join('')}</div>
    <div class="grow"></div>
    ${note('Отметил два и больше', `${week} Потом продолжай с того места, где остановился. После отдыха веса пойдут легче.`)}` };
}

/** Последняя страница: что делать после программы. */
export function nextPage(o: { title: string; text: string; bye: string }): DocPage {
  return { id: 'next', sec: 'что дальше', toc: 'Что дальше', body: `<div class="ph top" style="height:560px;top:-58px"><img src="${photo('roma')}" style="object-position:50% 0"></div><div style="height:452px;flex:none"></div>
    <h2 style="position:relative">Что <em>дальше</em></h2>
    <div class="nx"><div><b>${o.title}</b><span>${o.text}</span></div>
    <div><b>Хочешь, чтобы я вёл тебя сам</b><span>Программа под тебя и разбор техники по видео. Напиши боту «ведение».</span></div></div>
    <div class="grow"></div><p style="font-weight:800">${o.bye}</p>` };
}
