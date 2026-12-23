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

const okNums = (bw: number, weight: number, reps: number, maxReps = 10) =>
  bw >= 40 && bw <= 180 && weight >= 20 && weight <= 350 && reps >= 1 && reps <= maxReps;

/** Анкета программы; null — не наша строка или числа вне пределов. */
export function parseWidgetData(data: string): WidgetAnswers | null {
  const m = /^p:(\d{2,3}(?:\.\d)?):(\d{2,3}(?:\.\d+)?):(\d{1,2}):([234]):([abc]):([bmtu]):([nsew]):(\d{1,2})(?::([mf]))?$/.exec(data.trim());
  if (!m) return null;
  const bw = Number(m[1]), weight = Number(m[2]), reps = Number(m[3]), weeks = Number(m[8]);
  if (!okNums(bw, weight, reps, 12) || weeks > 16) return null;
  return {
    bw, weight, reps: Math.min(10, reps), days: Number(m[4]) as 2 | 3 | 4,
    exp: EXP[m[5] as keyof typeof EXP], weak: WEAK[m[6] as keyof typeof WEAK], pain: PAIN[m[7] as keyof typeof PAIN], weeks,
    female: m[9] === 'f',
  };
}

const SITE_FOCUS = { c: 'chest', k: 'back', s: 'sh', a: 'arms', l: 'legs' } as const;
export interface SiteAnswers {
  goal: 'bench' | 'mass' | 'fat'; female: boolean; exp: WidgetAnswers['exp']; days: 2 | 3 | 4;
  /** жим: слабая точка; мышцы: что подтянуть первым (группа из FOCUS) или null */
  weak: string | null;
  bw: number; weight: number | null; reps: number | null; source: string;
}
/**
 * Ответы со страницы setlyfit.ru/rost в ссылке ?start=: web-<цель><пол><стаж><дни><точка или группа>-<вес>-<жим×10>-<повторы>[-<метка>],
 * например web-bmb3u-80-1000-5-ig. Жим 0: ещё не жал. Telegram пускает в start только буквы, цифры, «_» и «-», до 64 знаков.
 */
export function parseSiteStart(param: string): SiteAnswers | null {
  const m = /^web-([bmf])([mf])([abc])([234])([a-z])-(\d{2,3})-(\d{1,4})-(\d{1,2})(?:-([a-z0-9_]{1,12}))?$/.exec(param);
  if (!m) return null;
  const goal = ({ b: 'bench', m: 'mass', f: 'fat' } as const)[m[1] as 'b' | 'm' | 'f'];
  const bw = Number(m[6]), lift = Number(m[7]) / 10, reps = Number(m[8]);
  if (bw < 35 || bw > 200) return null;
  if (goal === 'bench' ? !okNums(bw, lift, reps, 12) : lift && !okNums(bw, lift, reps, 12)) return null;
  const weak = goal === 'bench' ? WEAK[m[5] as keyof typeof WEAK] ?? 'unknown' : goal === 'mass' ? SITE_FOCUS[m[5] as keyof typeof SITE_FOCUS] ?? null : null;
  return {
    goal, weak, bw, female: m[2] === 'f', exp: EXP[m[3] as keyof typeof EXP], days: Number(m[4]) as 2 | 3 | 4,
    weight: lift || null, reps: lift ? Math.min(10, reps) : null, source: m[9] ? `web_${m[9]}` : 'web',
  };
}

/** «Где ты по жиму?»: вес тела, жим, повторы. */
export function parseLevelData(data: string): { bw: number; weight: number; reps: number; female: boolean } | null {
  const m = /^[lb]:(\d{2,3}(?:\.\d)?):(\d{2,3}(?:\.\d+)?):(\d{1,2})(?::([mf]))?$/.exec(data.trim());
  if (!m) return null;
  const bw = Number(m[1]), weight = Number(m[2]), reps = Number(m[3]);
  return okNums(bw, weight, reps, 20) ? { bw, weight, reps, female: m[4] === 'f' } : null;
}

/** Форма расчёта уровня в Mini App, открывается кнопкой, если Telegram не отрендерил виджет. */
export const BENCH_MINI_APP_HTML = `<!doctype html>
<html lang="ru">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Калькулятор жима</title>
<script src="https://telegram.org/js/telegram-web-app.js"></script>
<style>
*{box-sizing:border-box}
body{margin:0;background:var(--tg-theme-bg-color,#18191b);color:var(--tg-theme-text-color,#f7f3eb);font:16px/1.45 system-ui,sans-serif}
main{max-width:440px;margin:auto;padding:22px 18px 24px}
h1{font-size:28px;line-height:1.08;letter-spacing:-.04em;margin:0}
p.lead{color:var(--tg-theme-hint-color,#a8a49c);margin:8px 0 18px;font-size:14px}
.seg{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:12px}
.seg button{margin:0;min-height:42px;border-radius:10px;border:1px solid rgba(127,127,127,.3);background:var(--tg-theme-secondary-bg-color,#27282b);color:inherit;font:600 15px system-ui;cursor:pointer}
.seg button.on{background:#1f3dff;border-color:#1f3dff;color:#fff}
label{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:10px 12px;margin-bottom:8px;background:var(--tg-theme-secondary-bg-color,#27282b);border-radius:10px;font-weight:600;font-size:15px}
input{width:112px;padding:9px;border:1px solid rgba(127,127,127,.4);border-radius:8px;background:var(--tg-theme-bg-color,#1d1e21);color:inherit;font:700 16px system-ui;text-align:right}
input:focus-visible,button:focus-visible{outline:2px solid #1f3dff;outline-offset:2px}
#preview{background:rgba(31,61,255,.14);border-radius:12px;padding:12px 14px;margin:12px 0;min-height:64px}
#preview b{display:block;font-size:16px;line-height:1.25}
#preview span{display:block;font-size:13px;color:var(--tg-theme-hint-color,#a8a49c);margin-top:4px}
button.primary{margin-top:8px;width:100%;min-height:48px;border:0;border-radius:11px;background:#1f3dff;color:#fff;font:700 16px system-ui;cursor:pointer}
button.secondary{margin-top:8px;width:100%;min-height:44px;border:1px solid rgba(127,127,127,.35);border-radius:11px;background:transparent;color:inherit;font:600 15px system-ui;cursor:pointer}
button:disabled{opacity:.55;cursor:default}
#status{min-height:1.45em;font-size:14px;text-align:center;margin:12px 0 0}
</style>
<main>
<h1>Где ты по жиму?</h1>
<p class="lead">Укажи лучший недавний подход. Карточка результата и бесплатная программа придут в чат.</p>
<div class="seg" role="group" aria-label="Пол">
<button type="button" data-g="m" class="on">Парень</button>
<button type="button" data-g="f">Девушка</button>
</div>
<form id="bench">
<label>Твой вес, кг <input name="bw" inputmode="decimal" required maxlength="5" placeholder="80"></label>
<label>Вес штанги, кг <input name="weight" inputmode="decimal" required maxlength="5" placeholder="100"></label>
<label>Повторы <input name="reps" inputmode="numeric" required maxlength="2" value="1" placeholder="1"></label>
<div id="preview"><b>Введи цифры выше</b><span>Считаем по таблице StrengthLog (17 тыс. мужчин / 7 тыс. женщин)</span></div>
<button type="submit" class="primary">Получить карточку и программу</button>
<button type="button" id="back" class="secondary" hidden>Вернуться в чат</button>
<p id="status" role="status"></p>
</form>
</main>
<script>
const app=window.Telegram?.WebApp;
app?.ready();
app?.expand?.();
const TM=${JSON.stringify(BENCH)},TW=${JSON.stringify(BENCH_W)},R=${JSON.stringify(LEVEL_REACTIONS)},P=[5,25,50,75,95];
let gender='m';
const form=document.getElementById('bench');
const submitBtn=form.querySelector('[type=submit]');
const back=document.getElementById('back');
const statusEl=document.getElementById('status');
const preview=document.getElementById('preview');
const fmt=(v)=>String(Math.round(v*10)/10).replace('.',',');
function standards(bw){
  const T=gender==='f'?TW:TM;
  if(bw<=T[0][0])return T[0][1];
  let a=T[T.length-2],b=T[T.length-1];
  for(let i=1;i<T.length;i++)if(bw<=T[i][0]){a=T[i-1];b=T[i];break}
  const k=(bw-a[0])/(b[0]-a[0]);
  return a[1].map((v,j)=>Math.round(v+(b[1][j]-v)*k));
}
function updatePreview(){
  const bw=Number(form.bw.value.trim().replace(',','.'));
  const wt=Number(form.weight.value.trim().replace(',','.'));
  const rp=Number(form.reps.value.trim());
  if(!(bw>=40&&bw<=180&&wt>=20&&wt<=350&&rp>=1&&rp<=20)){
    preview.innerHTML='<b>Введи вес тела, штанги и повторы</b><span>Вес: 40–180 кг · штанга: 20–350 кг · повторы: 1–20</span>';
    return;
  }
  const r=Math.min(10,Math.round(rp));
  const m=r>1?(wt*(1+r/30)+wt*36/(37-r))/2:wt;
  const s=standards(bw);
  let p=95;
  if(m<s[0])p=Math.max(1,Math.min(4,Math.floor(5*m/s[0])));
  else for(let i=0;i<4;i++)if(m<s[i+1]){p=Math.floor(P[i]+(P[i+1]-P[i])*(m-s[i])/(s[i+1]-s[i]));break}
  let row=R[0];R.forEach((x)=>{if(p>=x[0])row=x});
  const title=row[1][Math.round(m)%row[1].length].replace('{p}',String(p));
  let next='';
  for(let i=0;i<5;i++)if(m<s[i]){next=' · ещё +'+fmt(Math.ceil((s[i]-m)/2.5)*2.5)+' кг до '+P[i]+'%';break}
  preview.innerHTML='<b>'+title+'</b><span>'+(r>1?'≈ '+fmt(m)+' кг на раз':'максимум '+fmt(m)+' кг')+next+'</span>';
}
document.querySelectorAll('[data-g]').forEach((btn)=>{
  btn.onclick=()=>{
    gender=btn.dataset.g;
    document.querySelectorAll('[data-g]').forEach((b)=>b.classList.toggle('on',b===btn));
    form.bw.placeholder=gender==='f'?'60':'80';
    form.weight.placeholder=gender==='f'?'40':'100';
    updatePreview();
  };
});
form.addEventListener('input',updatePreview);
back.onclick=()=>app?.close();
if(!app?.initData){statusEl.textContent='Открой калькулятор кнопкой в чате с ботом.';submitBtn.disabled=true}
form.onsubmit=async(event)=>{
  event.preventDefault();
  if(submitBtn.disabled)return;
  const bw=form.bw.value.trim().replace(',','.');
  const weight=form.weight.value.trim().replace(',','.');
  const reps=form.reps.value.trim();
  const kg=/^\\d{2,3}(?:\\.\\d)?$/;
  if(!kg.test(bw)||Number(bw)<40||Number(bw)>180||!kg.test(weight)||Number(weight)<20||Number(weight)>350||!/^\\d{1,2}$/.test(reps)||Number(reps)<1||Number(reps)>20){
    statusEl.textContent='Твой вес: 40–180 кг. Штанга: 20–350 кг. Повторы: 1–20.';
    return;
  }
  submitBtn.disabled=true;
  statusEl.textContent='Собираю карточку и программу…';
  try{
    const response=await fetch(location.pathname,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({initData:app.initData,bench:['l',bw,weight,reps,gender].join(':')})});
    const result=await response.json();
    if(!response.ok){statusEl.textContent=result.error||'Попробуй ещё раз.';submitBtn.disabled=false;return}
    statusEl.textContent=result.result==='file'?'Карточка и программа уже в чате 👇':'Карточка уже в чате 👇';
    back.hidden=false;
  }catch{
    statusEl.textContent='Связь прервалась. Проверь чат или попробуй ещё раз.';
    submitBtn.disabled=false;
  }
};
</script>
</html>`;

/** Анкета «Системы жима» в Mini App — быстрый резервный вариант, если Telegram не отрендерил HTML-виджет. */
export const PLAN_MINI_APP_HTML = `<!doctype html>
<html lang="ru">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Твоя система жима</title>
<script src="https://telegram.org/js/telegram-web-app.js"></script>
<style>
*{box-sizing:border-box}
body{margin:0;background:var(--tg-theme-bg-color,#18191b);color:var(--tg-theme-text-color,#f7f3eb);font:15px/1.4 system-ui,sans-serif}
main{max-width:460px;margin:auto;padding:20px 16px 28px}
h1{font-size:26px;line-height:1.08;letter-spacing:-.035em;margin:0}
p.lead{color:var(--tg-theme-hint-color,#a8a49c);margin:6px 0 16px;font-size:13.5px}
.block{background:var(--tg-theme-secondary-bg-color,#27282b);border-radius:12px;padding:12px;margin-bottom:10px}
.block h2{font-size:13px;font-weight:700;margin:0 0 8px;color:var(--tg-theme-hint-color,#b7b3ab);text-transform:uppercase;letter-spacing:.03em}
.grid3{display:grid;grid-template-columns:1fr 1fr 1fr;gap:8px}
.field label{display:block;font-size:12px;color:var(--tg-theme-hint-color,#a8a49c);margin-bottom:4px}
.field input{width:100%;padding:9px 8px;border:1px solid rgba(127,127,127,.4);border-radius:8px;background:var(--tg-theme-bg-color,#1d1e21);color:inherit;font:700 16px system-ui;text-align:center}
.chips{display:flex;flex-wrap:wrap;gap:6px}
.chips button{flex:1 1 auto;min-height:38px;padding:6px 10px;border-radius:9px;border:1px solid rgba(127,127,127,.3);background:var(--tg-theme-bg-color,#1d1e21);color:inherit;font:600 13.5px system-ui;cursor:pointer}
.chips button.on{background:#1f3dff;border-color:#1f3dff;color:#fff}
button.primary{margin-top:8px;width:100%;min-height:48px;border:0;border-radius:11px;background:#1f3dff;color:#fff;font:700 16px system-ui;cursor:pointer}
button.secondary{margin-top:8px;width:100%;min-height:44px;border:1px solid rgba(127,127,127,.35);border-radius:11px;background:transparent;color:inherit;font:600 15px system-ui;cursor:pointer}
button:disabled{opacity:.55;cursor:default}
#status{min-height:1.4em;font-size:14px;text-align:center;margin:12px 0 0}
</style>
<main>
<h1>Твоя система жима</h1>
<p class="lead">Ответь на вопросы — пришлю превью программы и расчёт под твои цифры в чат.</p>
<form id="plan">
<div class="block"><h2>Кто ты</h2><div class="chips" data-key="f"><button type="button" data-v="m" class="on">Парень</button><button type="button" data-v="f">Девушка</button></div></div>
<div class="block"><h2>Твои цифры (лучший подход за месяц)</h2><div class="grid3"><div class="field"><label>Вес, кг</label><input name="bw" inputmode="decimal" required maxlength="5" placeholder="80"></div><div class="field"><label>Жим, кг</label><input name="weight" inputmode="decimal" required maxlength="5" placeholder="100"></div><div class="field"><label>Повторы</label><input name="reps" inputmode="numeric" required maxlength="2" value="1" placeholder="1"></div></div></div>
<div class="block"><h2>Жимовых дней в неделю</h2><div class="chips" data-key="d"><button type="button" data-v="2">2 дня</button><button type="button" data-v="3" class="on">3 дня</button><button type="button" data-v="4">4 дня</button></div></div>
<div class="block"><h2>Стаж тренировок</h2><div class="chips" data-key="e"><button type="button" data-v="a">До года</button><button type="button" data-v="b" class="on">1–3 года</button><button type="button" data-v="c">Больше 3 лет</button></div></div>
<div class="block"><h2>Где штанга встаёт на тяжёлом подходе?</h2><div class="chips" data-key="k"><button type="button" data-v="b">У груди</button><button type="button" data-v="m">В середине</button><button type="button" data-v="t">Вверху</button><button type="button" data-v="u" class="on">Не знаю</button></div></div>
<div class="block"><h2>Что-нибудь болит при жиме?</h2><div class="chips" data-key="p"><button type="button" data-v="n" class="on">Ничего</button><button type="button" data-v="s">Плечо</button><button type="button" data-v="e">Локоть</button><button type="button" data-v="w">Кисть</button></div></div>
<div class="block"><h2>Есть дата, к которой нужен максимум?</h2><div class="chips" data-key="n"><button type="button" data-v="0" class="on">Нет даты</button><button type="button" data-v="6">6 нед</button><button type="button" data-v="8">8 нед</button><button type="button" data-v="10">10 нед</button><button type="button" data-v="12">12+ нед</button></div></div>
<button type="submit" class="primary">Показать мою программу</button>
<button type="button" id="back" class="secondary" hidden>Вернуться в чат</button>
<p id="status" role="status"></p>
</form>
</main>
<script>
const app=window.Telegram?.WebApp;
app?.ready();
app?.expand?.();
const state={f:'m',d:'3',e:'b',k:'u',p:'n',n:'0'};
const form=document.getElementById('plan');
const submitBtn=form.querySelector('[type=submit]');
const back=document.getElementById('back');
const statusEl=document.getElementById('status');
const qs=new URLSearchParams(location.search);
if(qs.get('bw'))form.bw.value=qs.get('bw');
if(qs.get('wt'))form.weight.value=qs.get('wt');
if(qs.get('r'))form.reps.value=qs.get('r');
if(qs.get('f')==='f')state.f='f';
function syncChips(){
  document.querySelectorAll('.chips').forEach((g)=>{
    const k=g.dataset.key;
    g.querySelectorAll('button').forEach((b)=>b.classList.toggle('on',b.dataset.v===state[k]));
  });
}
document.querySelectorAll('.chips').forEach((g)=>{
  const k=g.dataset.key;
  g.querySelectorAll('button').forEach((b)=>{b.onclick=()=>{state[k]=b.dataset.v;syncChips()}});
});
syncChips();
back.onclick=()=>app?.close();
if(!app?.initData){statusEl.textContent='Открой анкету кнопкой в чате с ботом.';submitBtn.disabled=true}
form.onsubmit=async(event)=>{
  event.preventDefault();
  if(submitBtn.disabled)return;
  const bw=form.bw.value.trim().replace(',','.');
  const weight=form.weight.value.trim().replace(',','.');
  const reps=form.reps.value.trim();
  const kg=/^\\d{2,3}(?:\\.\\d)?$/;
  if(!kg.test(bw)||Number(bw)<40||Number(bw)>180||!kg.test(weight)||Number(weight)<20||Number(weight)>350||!/^\\d{1,2}$/.test(reps)||Number(reps)<1||Number(reps)>12){
    statusEl.textContent='Вес тела: 40–180 кг · штанга: 20–350 кг · повторы: 1–12.';
    return;
  }
  submitBtn.disabled=true;
  statusEl.textContent='Считаю программу и собираю превью…';
  try{
    const payload=['p',bw,weight,reps,state.d,state.e,state.k,state.p,state.n,state.f].join(':');
    const response=await fetch(location.pathname,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({initData:app.initData,plan:payload})});
    const result=await response.json();
    if(!response.ok){statusEl.textContent=result.error||'Попробуй ещё раз.';submitBtn.disabled=false;return}
    statusEl.textContent=result.sabbath?'Ответы сохранил — в воскресенье пришлю программу и цену 🙏':'Готово! Превью и расчёт уже в чате 👇';
    back.hidden=false;
  }catch{
    statusEl.textContent='Связь прервалась. Проверь чат или попробуй ещё раз.';
    submitBtn.disabled=false;
  }
};
</script>
</html>`;
