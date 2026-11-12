import { BENCH, BENCH_W, LEVEL_REACTIONS } from './baza-level.js';

/**
 * HTML-виджеты в чате @roma_baza_bot (Bot API 10.4, 12.11.2026). Два вида из одного кода:
 *
 *   level — «Где ты по жиму?»: вес тела, жим, повторы → вживую реакция («ничего себе, сильнее 63% зала»)
 *           и сколько до следующей ступени. Кнопка шлёт `l:<вес>:<жим>:<повторы>`; бот присылает
 *           карточку результата, бесплатный файл уровня и предложение посмотреть свою программу.
 *   plan  — анкета «Системы жима»: то же + дни, стаж, слабая точка, боль, дата. Шлёт
 *           `p:<вес>:<жим>:<повторы>:<дни>:<стаж a|b|c>:<точка b|m|t|u>:<боль n|s|e|w>:<недель до даты>`.
 *
 * Полей ввода в виджетах нет, поэтому вес — кнопками: одно касание — один шаг, крупный шаг отдельной
 * кнопкой (−5/+5 кг, −10/+10 кг жима), без автоповтора (Рома 12.11.2026: «нажимаешь — и он едет»).
 * Повторов по умолчанию 1: «190» без повторов — это максимум, а не подход на 5 (так появлялись 222 кг).
 * Максимум на раз — как у бота (baza-level.ts): среднее Эпли и Бжицки, не больше 10 повторов.
 * Состояние чата (chat_data): {bw, wt, r} — подставить цифры; {paid: 1} — после оплаты.
 * Лимит Telegram: 32 КБ, после zlib — 4 КБ (проверяет scripts/check-baza-plan.ts).
 */
function widgetHtml(kind: 'level' | 'plan'): string {
  const plan = kind === 'plan';
  return `<style>
*{box-sizing:border-box;margin:0}
body{font:14px/1.25 system-ui,sans-serif;color:var(--tg-theme-text-color,#0c0c0c);background:var(--tg-theme-bg-color,#f4f3ef);padding:12px 14px;user-select:none;-webkit-user-select:none}
h3{font-size:19px;font-weight:800;letter-spacing:-.02em}
.s{color:var(--tg-theme-hint-color,#888);font-size:12px;margin:2px 0 6px}
.r{display:flex;align-items:center;justify-content:space-between;gap:6px;border-top:1px solid rgba(127,127,127,.25);padding:5px 0}
.r b{font-weight:600;font-size:13px}
.st{display:flex;align-items:center;gap:4px}
.st i{font-style:normal;min-width:34px;height:32px;padding:0 4px;border-radius:9px;background:rgba(127,127,127,.15);display:flex;align-items:center;justify-content:center;font-size:13px;font-weight:700}
.st i.x{background:rgba(127,127,127,.08);font-weight:600}
.st span{min-width:62px;text-align:center;font-weight:800;font-size:17px}
.c{display:flex;gap:4px;flex-wrap:wrap;justify-content:flex-end}
.c i{font-style:normal;padding:6px 9px;border-radius:15px;background:rgba(127,127,127,.15);font-size:12.5px;font-weight:600}
.c i.on{background:#1f3dff;color:#fff}
#lv{background:rgba(31,61,255,.1);border-radius:12px;padding:${plan ? '8px 10px' : '12px'};margin:4px 0 6px}
#lv b{display:block;font-size:${plan ? 15 : 17}px;font-weight:800;letter-spacing:-.01em}
#lv span{display:block;font-size:12px;color:var(--tg-theme-hint-color,#666);margin-top:3px}
#go{margin-top:10px;background:#1f3dff;color:#fff;text-align:center;font-weight:800;font-size:15px;padding:12px;border-radius:12px}
#res{margin-top:8px;font-size:13px;text-align:center;font-weight:600}
</style>
<h3>${plan ? 'твоя система жима' : 'где ты по жиму?'}</h3><div class="s">${plan ? 'выбери и нажми «рассчитать», цена зависит от уровня' : 'лучший подход за последний месяц: вес и сколько раз'}</div>
<div id="f"></div><div id="go">${plan ? 'Рассчитать' : 'Показать мой результат'}</div><div id="res"></div>
<script>
var W=window.TelegramWidget,d={f:'m',bw:80,wt:80,r:1,d:3,e:'b',k:'u',p:'n',n:0},TM=${JSON.stringify(BENCH)},TW=${JSON.stringify(BENCH_W)},T=TM,R=${JSON.stringify(LEVEL_REACTIONS)},P=[5,25,50,75,95];
try{var c=JSON.parse(W&&W.chatData||'{}');if(c.bw)d.bw=c.bw;if(c.wt)d.wt=c.wt;if(c.r)d.r=c.r;if(c.f)d.f='f';if(c.paid)d.paid=1}catch(x){}
var S=[['bw','вес тела',[5,1],40,180,' кг'],['wt','жим',[10,2.5],20,350,' кг'],['r','повторов',[1],1,10,'']],
G=['f','кто ты',[['m','парень'],['f','девушка']]],C=${plan ? `[['d','дней в неделю',[[2,'2'],[3,'3'],[4,'4']]],['e','стаж',[['a','до года'],['b','1–3 г'],['c','3+']]],['k','где встаёт',[['b','у груди'],['m','середина'],['t','верх'],['u','не знаю']]],['p','что болит',[['n','нет'],['s','плечо'],['e','локоть'],['w','кисть']]],['n','дата',[[0,'нет'],[6,'6 нед'],[8,'8'],[10,'10'],[12,'12+']]]]` : '[]'};
function h(){try{HapticFeedback.selectionChanged()}catch(x){}}
function f(v){return String(Math.round(v*10)/10).replace('.',',')}
function st(bw){var a=T[T.length-2],b=T[T.length-1];if(bw<=T[0][0])return T[0][1];for(var i=1;i<T.length;i++)if(bw<=T[i][0]){a=T[i-1];b=T[i];break}var k=(bw-a[0])/(b[0]-a[0]);return a[1].map(function(v,j){return Math.round(v+(b[1][j]-v)*k)})}
function lv(){var r=Math.min(10,d.r),m=r>1?(d.wt*(1+r/30)+d.wt*36/(37-r))/2:d.wt,s=st(d.bw),p=95,i;if(m<s[0])p=Math.max(1,Math.min(4,Math.floor(5*m/s[0])));else for(i=0;i<4;i++)if(m<s[i+1]){p=Math.floor(P[i]+(P[i+1]-P[i])*(m-s[i])/(s[i+1]-s[i]));break}
var row=R[0];R.forEach(function(x){if(p>=x[0])row=x});var t=row[1][Math.round(m)%row[1].length].replace('{p}',p),n='';
for(i=0;i<5;i++)if(m<s[i]){n=' · ещё +'+f(Math.ceil((s[i]-m)/2.5)*2.5)+' кг — и сильнее '+P[i]+'% зала';break}
return '<b>'+t+'</b><span>'+(r>1?'≈ '+f(m)+' кг на раз':'максимум '+f(m)+' кг')+n+'</span>'}
function chips(q){var o='<div class="r"><b>'+q[1]+'</b><div class="c">';q[2].forEach(function(a){o+='<i data-c="'+q[0]+'" data-v="'+a[0]+'"'+(String(d[q[0]])==String(a[0])?' class="on"':'')+'>'+a[1]+'</i>'});return o+'</div></div>'}
function draw(){T=d.f=='f'?TW:TM;var o=chips(G);S.forEach(function(s){var b='';s[2].forEach(function(v,j){b+='<i'+(j||s[2].length<2?'':' class="x"')+' data-s="'+s[0]+'" data-v="-'+v+'">−'+(s[2].length>1?f(v):'')+'</i>'});
var a='';s[2].slice().reverse().forEach(function(v,j){a+='<i'+(j==s[2].length-1&&s[2].length>1?' class="x"':'')+' data-s="'+s[0]+'" data-v="'+v+'">+'+(s[2].length>1?f(v):'')+'</i>'});
o+='<div class="r"><b>'+s[1]+'</b><div class="st">'+b+'<span>'+f(d[s[0]])+s[5]+'</span>'+a+'</div></div>'});
o+='<div id="lv">'+lv()+'</div>';
C.forEach(function(q){o+=chips(q)});
document.getElementById('f').innerHTML=o;if(d.paid)res('оплачено ✓ файл в чате')}
function res(t){document.getElementById('res').textContent=t}
document.addEventListener('click',function(e){var t=e.target,ds=t.dataset||{};
if(ds.s){S.forEach(function(s){if(s[0]==ds.s){var n=Math.round((d[s[0]]+ +ds.v)*10)/10;n=Math.min(s[4],Math.max(s[3],n));if(n!=d[s[0]]){d[s[0]]=n;h();draw()}}});return}
if(ds.c){if(ds.c=='f'&&d.f!=ds.v){d.bw=ds.v=='f'?60:80;d.wt=ds.v=='f'?30:80}d[ds.c]=ds.c=='d'||ds.c=='n'?+ds.v:ds.v;h();draw();return}
if(t.id=='go'){if(!W){res('открой в Telegram');return}res('считаю…');
W.request(${plan ? `['p',d.bw,d.wt,d.r,d.d,d.e,d.k,d.p,d.n,d.f]` : `['l',d.bw,d.wt,d.r,d.f]`}.join(':')).then(function(a){var j={};try{j=JSON.parse(a.result)}catch(x){}
res(j.e?j.e:${plan ? `'уровень '+j.l+' · '+j.w+' нед · '+j.p+' ₽ — оплата ниже 👇'` : `'готово, смотри ниже 👇'`})},function(x){res(x&&x.code=='RATE_LIMITED'?'подожди пару секунд':'не вышло, нажми ещё раз')})}});
if(W&&W.onEvent)W.onEvent('chatDataChanged',function(){try{if(JSON.parse(W.chatData).paid)d.paid=1}catch(x){}draw()});
draw();
</script>`;
}

export const PLAN_WIDGET_HTML = widgetHtml('plan');
export const LEVEL_WIDGET_HTML = widgetHtml('level');

const WEAK = { b: 'bottom', m: 'middle', t: 'top', u: 'unknown' } as const;
const PAIN = { n: 'none', s: 'shoulder', e: 'elbow', w: 'wrist' } as const;
const EXP = { a: 'lt1', b: 'y1_3', c: 'gt3' } as const;

export interface WidgetAnswers {
  bw: number; weight: number; reps: number; days: 2 | 3 | 4;
  exp: (typeof EXP)[keyof typeof EXP]; weak: (typeof WEAK)[keyof typeof WEAK]; pain: (typeof PAIN)[keyof typeof PAIN];
  weeks: number;
  female: boolean;
}

const okNums = (bw: number, weight: number, reps: number) => bw >= 40 && bw <= 180 && weight >= 20 && weight <= 350 && reps >= 1 && reps <= 10;

/** Анкета программы; null — не наша строка или числа вне пределов. */
export function parseWidgetData(data: string): WidgetAnswers | null {
  const m = /^p:(\d{2,3}(?:\.\d)?):(\d{2,3}(?:\.\d+)?):(\d{1,2}):([234]):([abc]):([bmtu]):([nsew]):(\d{1,2})(?::([mf]))?$/.exec(data.trim());
  if (!m) return null;
  const bw = Number(m[1]), weight = Number(m[2]), reps = Number(m[3]), weeks = Number(m[8]);
  if (!okNums(bw, weight, reps) || weeks > 16) return null;
  return {
    bw, weight, reps, days: Number(m[4]) as 2 | 3 | 4,
    exp: EXP[m[5] as keyof typeof EXP], weak: WEAK[m[6] as keyof typeof WEAK], pain: PAIN[m[7] as keyof typeof PAIN], weeks,
    female: m[9] === 'f',
  };
}

/** «Где ты по жиму?»: вес тела, жим, повторы. */
export function parseLevelData(data: string): { bw: number; weight: number; reps: number; female: boolean } | null {
  const m = /^l:(\d{2,3}(?:\.\d)?):(\d{2,3}(?:\.\d+)?):(\d{1,2})(?::([mf]))?$/.exec(data.trim());
  if (!m) return null;
  const bw = Number(m[1]), weight = Number(m[2]), reps = Number(m[3]);
  return okNums(bw, weight, reps) ? { bw, weight, reps, female: m[4] === 'f' } : null;
}
