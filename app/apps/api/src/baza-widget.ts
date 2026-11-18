/**
 * Виджет «Твоя система жима» в чате @roma_baza_bot (Bot API 10.4, HTML-виджеты, 12.11.2026).
 * Полей ввода в виджетах нет, поэтому вес — кнопками −/+, остальное — таблетками.
 * «Рассчитать» отправляет боту одну строку (TelegramWidget.request, до 64 байт):
 *   p:<вес тела>:<жим>:<повторы>:<дни>:<стаж a|b|c>:<точка b|m|t|u>:<боль n|s|e|w>:<недель до даты>
 * Бот отвечает JSON {l: уровень, w: недель, p: цена} и следом присылает кнопку оплаты.
 * Состояние чата (chat_data): {bw, wt, r} — подставить вес и жим; {paid: 1} — после оплаты.
 * Лимит Telegram: 32 КБ, после zlib — 4 КБ (проверяет baza-widget.test в scripts/check-baza-plan.ts).
 */
export const PLAN_WIDGET_HTML = `<style>
*{box-sizing:border-box;margin:0}
body{font:14px/1.25 system-ui,sans-serif;color:var(--tg-theme-text-color,#0c0c0c);background:var(--tg-theme-bg-color,#f4f3ef);padding:12px 14px}
h3{font-size:19px;font-weight:800;letter-spacing:-.02em}
.s{color:var(--tg-theme-hint-color,#888);font-size:12px;margin:2px 0 8px}
.r{display:flex;align-items:center;justify-content:space-between;border-top:1px solid rgba(127,127,127,.25);padding:6px 0}
.r b{font-weight:600;font-size:13px}
.st{display:flex;align-items:center;gap:8px}
.st i{font-style:normal;width:34px;height:30px;border-radius:9px;background:rgba(127,127,127,.15);display:flex;align-items:center;justify-content:center;font-size:19px;font-weight:700}
.st span{min-width:46px;text-align:center;font-weight:800;font-size:17px}
.c{display:flex;gap:4px;flex-wrap:wrap;justify-content:flex-end}
.c i{font-style:normal;padding:6px 9px;border-radius:15px;background:rgba(127,127,127,.15);font-size:12.5px;font-weight:600}
.c i.on{background:#1f3dff;color:#fff}
#go{margin-top:10px;background:#1f3dff;color:#fff;text-align:center;font-weight:800;font-size:15px;padding:12px;border-radius:12px}
#res{margin-top:8px;font-size:13px;text-align:center;font-weight:600}
</style>
<h3>твоя система жима</h3><div class="s">выбери и нажми «рассчитать», цена зависит от уровня</div>
<div id="f"></div><div id="go">Рассчитать</div><div id="res"></div>
<script>
var W=window.TelegramWidget,d={bw:80,wt:60,r:5,d:3,e:'b',k:'u',p:'n',n:0};
try{var c=JSON.parse(W&&W.chatData||'{}');if(c.bw)d.bw=c.bw;if(c.wt)d.wt=c.wt;if(c.r)d.r=c.r;if(c.paid)d.paid=1}catch(x){}
var S=[['bw','вес тела',1,40,180,' кг'],['wt','жим',2.5,20,350,' кг'],['r','повторов',1,1,12,'']],
C=[['d','дней в неделю',[[2,'2'],[3,'3'],[4,'4']]],['e','стаж',[['a','до года'],['b','1–3 г'],['c','3+']]],['k','где встаёт',[['b','у груди'],['m','середина'],['t','верх'],['u','не знаю']]],['p','что болит',[['n','нет'],['s','плечо'],['e','локоть'],['w','кисть']]],['n','дата',[[0,'нет'],[6,'6 нед'],[8,'8'],[10,'10'],[12,'12+']]]];
function h(t){try{HapticFeedback.selectionChanged()}catch(x){}}
function f(v){return String(v).replace('.',',')}
function draw(){var o='';S.forEach(function(s){o+='<div class="r"><b>'+s[1]+'</b><div class="st"><i data-s="'+s[0]+'" data-v="-1">−</i><span>'+f(d[s[0]])+s[5]+'</span><i data-s="'+s[0]+'" data-v="1">+</i></div></div>'});
C.forEach(function(q){o+='<div class="r"><b>'+q[1]+'</b><div class="c">';q[2].forEach(function(a){o+='<i data-c="'+q[0]+'" data-v="'+a[0]+'"'+(String(d[q[0]])==String(a[0])?' class="on"':'')+'>'+a[1]+'</i>'});o+='</div></div>'});
document.getElementById('f').innerHTML=o;if(d.paid)res('оплачено ✓ файл в чате')}
function res(t){document.getElementById('res').textContent=t}
function step(k,v){S.forEach(function(s){if(s[0]==k){var n=Math.round((d[k]+v*s[2])*10)/10;if(n>=s[3]&&n<=s[4])d[k]=n}})}
var tm;
document.addEventListener('pointerdown',function(e){var t=e.target,k=t.dataset&&t.dataset.s;if(!k)return;var v=+t.dataset.v;step(k,v);h();draw();clearInterval(tm);var n=0;tm=setInterval(function(){if(++n>3){step(k,v);draw()}},120)});
document.addEventListener('pointerup',function(){clearInterval(tm)});
document.addEventListener('pointercancel',function(){clearInterval(tm)});
document.addEventListener('click',function(e){var t=e.target;if(t.dataset&&t.dataset.c){var k=t.dataset.c,v=t.dataset.v;d[k]=k=='d'||k=='n'?+v:v;h();draw();return}
if(t.id=='go'){if(!W){res('открой в Telegram');return}res('считаю…');
W.request(['p',d.bw,d.wt,d.r,d.d,d.e,d.k,d.p,d.n].join(':')).then(function(a){var j={};try{j=JSON.parse(a.result)}catch(x){}
res(j.e?j.e:'уровень '+j.l+' · '+j.w+' нед · '+j.p+' ₽ — оплата ниже 👇')},function(x){res(x&&x.code=='RATE_LIMITED'?'подожди пару секунд':'не вышло, нажми ещё раз')})}});
if(W&&W.onEvent)W.onEvent('chatDataChanged',function(){try{if(JSON.parse(W.chatData).paid)d.paid=1}catch(x){}draw()});
draw();
</script>`;

const WEAK = { b: 'bottom', m: 'middle', t: 'top', u: 'unknown' } as const;
const PAIN = { n: 'none', s: 'shoulder', e: 'elbow', w: 'wrist' } as const;
const EXP = { a: 'lt1', b: 'y1_3', c: 'gt3' } as const;

export interface WidgetAnswers {
  bw: number; weight: number; reps: number; days: 2 | 3 | 4;
  exp: (typeof EXP)[keyof typeof EXP]; weak: (typeof WEAK)[keyof typeof WEAK]; pain: (typeof PAIN)[keyof typeof PAIN];
  weeks: number;
}

/** Разбор строки виджета; null — не наша или числа вне пределов. */
export function parseWidgetData(data: string): WidgetAnswers | null {
  const m = /^p:(\d{2,3}(?:\.\d)?):(\d{2,3}(?:\.\d+)?):(\d{1,2}):([234]):([abc]):([bmtu]):([nsew]):(\d{1,2})$/.exec(data.trim());
  if (!m) return null;
  const bw = Number(m[1]), weight = Number(m[2]), reps = Number(m[3]), weeks = Number(m[8]);
  if (!(bw >= 40 && bw <= 180) || !(weight >= 20 && weight <= 350) || !(reps >= 1 && reps <= 12) || weeks > 16) return null;
  return {
    bw, weight, reps, days: Number(m[4]) as 2 | 3 | 4,
    exp: EXP[m[5] as keyof typeof EXP], weak: WEAK[m[6] as keyof typeof WEAK], pain: PAIN[m[7] as keyof typeof PAIN], weeks,
  };
}
/** Бесплатный расчёт. У Telegram-виджетов нет системного текстового ввода. */
export const BENCH_WIDGET_HTML = `<style>
*{box-sizing:border-box}
body{margin:0;padding:16px 14px 18px;background:#18191b;color:#f7f3eb;font:14px/1.35 system-ui,sans-serif}
h3{margin:0;font-size:22px;letter-spacing:-.03em}
p{margin:4px 0 13px;color:#d0c9c1;font-size:13px}
button{font:inherit;cursor:pointer;color:inherit}
.row{display:flex;width:100%;justify-content:space-between;align-items:center;margin:5px 0;padding:9px 11px;min-height:42px;background:#27282b;border:1px solid transparent;border-radius:9px;text-align:left}
.row.active{border-color:#df896e}.row b{color:#f4ad94}
#keys{display:none;grid-template-columns:repeat(3,1fr);gap:4px;margin-top:8px}
#keys.open{display:grid}
#keys button{border:0;border-radius:7px;min-height:32px;background:#303136;touch-action:manipulation}
#go{margin-top:10px;width:100%;min-height:44px;border:0;border-radius:9px;background:#f4ad94;color:#1d1613;font-weight:800}
#go:disabled{opacity:.55}#status{margin:0;font-size:12px}#status:not(:empty){margin-top:6px}
</style>
<h3>Узнай свой уровень в жиме</h3>
<p>Укажи лучший недавний подход и получи бесплатную программу.</p>
<div id="rows">
<button class="row" data-field="0"><span>Твой вес</span><b>Указать</b></button>
<button class="row" data-field="1"><span>Вес штанги</span><b>Указать</b></button>
<button class="row" data-field="2"><span>Повторы</span><b>Указать</b></button>
</div>
<div id="keys"></div>
<button id="go" disabled>Рассчитать уровень</button>
<p id="status" role="status"></p>
<script>
var W=window.TelegramWidget, values=['','',''], limits=[[40,180],[20,350],[1,20]], active=-1, busy=false, sent=false;
var rows=document.querySelectorAll('.row'),keys=document.getElementById('keys'),go=document.getElementById('go'),statusEl=document.getElementById('status');
function valid(i){var v=Number(values[i]);return v>=limits[i][0]&&v<=limits[i][1]}
function draw(){
rows.forEach(function(row,i){
row.classList.toggle('active',i===active);
row.querySelector('b').textContent=values[i]?values[i].replace('.',',')+(i<2?' кг':''):'Указать';
row.disabled=busy;
});
keys.classList.toggle('open',active>=0);
go.disabled=busy||sent||!values.every(function(v,i){return valid(i)});
}
['1','2','3','4','5','6','7','8','9',',','0','⌫'].forEach(function(key){
var b=document.createElement('button');b.textContent=key;
b.onclick=function(){
if(active<0||busy)return;
var v=values[active];
if(key==='⌫')v=v.slice(0,-1);
else if(key===','){if(active<2&&v&&!v.includes('.'))v+='.'}
else if(v.length<5&&(!v.includes('.')||v.endsWith('.'))&&(v.includes('.')||v.length<(active===2?2:3)))v=(v==='0'?'':v)+key;
values[active]=v;sent=false;statusEl.textContent='';draw();
};
keys.appendChild(b);
});
rows.forEach(function(row,i){row.onclick=function(){active=active===i?-1:i;draw()}});
go.onclick=function(){
if(!W){statusEl.textContent='Отправь цифры сообщением в чате.';return}
active=-1;busy=true;statusEl.textContent='Считаю…';draw();
W.request(['b',Number(values[0]),Number(values[1]),Number(values[2])].join(':')).then(function(a){
var result;try{result=JSON.parse(a.result)}catch(x){}
sent=Boolean(result&&result.ok);
statusEl.textContent=sent?'Результат и программа появятся в чате.':'Не получилось. Попробуй ещё раз.';
},function(){statusEl.textContent='Не получилось. Попробуй ещё раз.'}).then(function(){busy=false;draw()});
};
draw();
</script>`;
