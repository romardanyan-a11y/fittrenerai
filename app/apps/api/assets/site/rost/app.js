import {buildBenchPlan,cycleGain} from './bench-plan.js'
import {X,GR,makeProg,startParam} from './calc.js'
import {benchStandards,benchPercentile,benchTier,oneRepMax} from './level.js'
import ATLAS from './atlas.js'
const $=i=>document.getElementById(i),n1=x=>String(Math.round(x*10)/10).replace('.',','),still=matchMedia('(prefers-reduced-motion:reduce)').matches
const pl=(n,a,b,c)=>n%10==1&&n%100!=11?a:n%10>1&&n%10<5&&(n%100<12||n%100>14)?b:c,weeksT=n=>`${n} ${pl(n,'неделя','недели','недель')}`,setsT=n=>pl(n,'подход','подхода','подходов')
const r25=x=>Math.round(x/2.5)*2.5,cl=(x,a,b)=>Math.max(a,Math.min(b,x))
const PART={front:{chest:'chest',deltoids:'front_delts',biceps:'biceps',triceps:'triceps',quadriceps:'quads',abs:'abs',obliques:'abs',trapezius:'traps',calves:'calves'},back:{deltoids:'rear_delts','upper-back':'back',trapezius:'traps',triceps:'triceps','lower-back':'lower_back',gluteal:'glutes',hamstring:'hams',calves:'calves'}}

const S={g:null,step:0,kg:80,reps:5,bw:80,exp:'y1_3',days:3,fem:false,nob:false,snd:false,done:false,weak:'unknown',goal:0,focus:'none',lose:0}
const start=new Date()
/* откуда пришёл: ?s=ig из ссылки или по адресу, с которого открыли */
const SRC=(()=>{const c=(new URLSearchParams(location.search).get('s')||'').toLowerCase().replace(/[^a-z0-9_]/g,'').slice(0,12),h=document.referrer;let v=c||(/instagram/.test(h)?'ig':/threads/.test(h)?'threads':/youtu/.test(h)?'yt':/tiktok/.test(h)?'tt':/\/\/t\.me|telegram/.test(h)?'tg':'');try{v?sessionStorage.src=v:v=sessionStorage.src||''}catch{}return v})()
const BOT='https://t.me/roma_baza_bot?start='
/* цены и книга из тех же настроек, что у бота; не ответил сервер: страница работает без цен */
let O=null
fetch('offer.json').then(r=>r.ok?r.json():null).then(o=>{O=o;offer()}).catch(()=>{})
const rub=n=>String(n).replace(/\B(?=(\d{3})+$)/g,' ')
$('sp').innerHTML=Array.from({length:16},(_,i)=>`<i style="--x:${(i*37)%100}%;--s:${2+i%3}px;--t:${6+i%5*1.4}s;--d:-${i*.9}s;--m:${(i%2?1:-1)*(20+i*4)}px"></i>`).join('')
$('yr').innerHTML=[[14,60],[15,100],[16,120],[17,140],[18,160],[19,180],[20,190],[21,205]].map(([a,k],i)=>`<li><i style="--k:${k/205*88}%;--i:${i}">${k}</i>${a}${i?'':' лет'}</li>`).join('')
$('vid').play?.().catch(()=>{})
const save=()=>{try{localStorage.rost=JSON.stringify(S)}catch{}}

/* звук: настоящий блин из зала */
let ac=null,buf=null
async function sound(){try{ac=ac||new(window.AudioContext||webkitAudioContext)();await ac.resume();if(!buf)buf=await ac.decodeAudioData(await(await fetch('plate.mp3')).arrayBuffer())}catch{}}
const clank=k=>{if(!S.snd||!buf)return;const s=ac.createBufferSource(),g=ac.createGain();s.buffer=buf;s.playbackRate.value=1.25-Math.min(.35,k/70);g.gain.value=.35+k/60;s.connect(g).connect(ac.destination);s.start()}
$('snd').onclick=async()=>{S.snd=!S.snd;$('snd').setAttribute('aria-pressed',S.snd);save();if(S.snd){await sound();clank(20)}}

/* ---------- расчёты ---------- */
const max=()=>S.nob?20:oneRepMax(S.kg,S.reps),pctOf=m=>benchPercentile(S.bw,m,S.fem),people=()=>S.fem?'девушек':'мужчин'
const bench=()=>{const inp={bw:S.bw,weight:S.kg,reps:S.reps,female:S.fem};return buildBenchPlan({...inp,days:S.days,weak:S.weak,pain:'none',exp:S.exp,weeks:null,tier:benchTier(inp),percentile:pctOf(max())})}
const tierLen=m=>{const s=benchStandards(S.bw,S.fem);return m>=s[3]?10:8}
// сколько кругов программы до цели: прибавка за круг берётся осторожно и падает с уровнем
function path(goal){let m=max(),n=0,w=0;while(m<goal-.01&&n<14){const l=tierLen(m),g=cycleGain(pctOf(m),l);m*=1+g[0]+(g[1]-g[0])*.5;w+=l;n++}return{n,w}}
const MO=['января','февраля','марта','апреля','мая','июня','июля','августа','сентября','октября','ноября','декабря']
const when=w=>{const d=new Date(+start+w*7*864e5),k=d.getDate();return`${k<11?'началу':k<21?'середине':'концу'} ${MO[d.getMonth()]}${w>44?' '+d.getFullYear():''}`}
const goalLim=()=>{const m=max();return[Math.ceil((m+2.5)/2.5)*2.5,Math.min(300,Math.max(r25(m)+15,Math.floor(m*1.4/5)*5))]}
const goalDef=()=>{const[a,b]=goalLim(),m=max();return[40,50,60,70,80,90,100,110,120,130,140,150,160,180,200,220,240].find(x=>x>=m*1.05&&x>=a&&x<=b)??a}
const loseMax=()=>Math.max(0,Math.floor(Math.min(S.bw*.25,S.bw-(S.fem?50:60)))),loseW=()=>{let b=S.bw,w=0;while(b>S.bw-S.lose+.01){b*=.993;w++}return w}
const prot=()=>Math.round(S.bw*1.6/5)*5
const isNew=()=>S.g=='bench'&&S.nob
const prog=(focus=S.focus)=>makeProg({goal:isNew()?'new':S.g,exp:S.exp,days:S.days,focus,nov:isNew()||S.exp=='lt1'})

/* ---------- сцена и фигура ---------- */
let st=null,stP=null,repT=0
const stage=()=>stP??=import('./stage.js').then(m=>m.makeStage($('cv'),$('tags'))).then(x=>{st=x;st.onhit=clank;st.onrep=n=>{const e=$('num').querySelector('em');if(e&&cur()=='lift')e.textContent='× '+n};paint(true)}).catch(e=>{console.log('3D недоступно',e.message);$('cv').hidden=true})
let figSex=null
function body(o,hi=[]){ // o: подходы по мышцам, hi: что горит ярче всего
  const sex=S.fem?'female':'male';if(figSex!=sex){figSex=sex;$('at').innerHTML=['front','back'].map(v=>{const b=ATLAS[sex][v];return`<svg viewBox="${b.viewBox}" aria-hidden="true"><path d="${b.outline}" fill="#1b1518" stroke="#fff7eb" stroke-opacity=".3" stroke-width="5"/>${Object.entries(b.parts).map(([k,d])=>`<path class="m" data-m="${PART[v][k]??''}" d="${d}" stroke="#ff6823" stroke-width="16" stroke-opacity="0" stroke-linejoin="round"/>`).join('')}</svg>`}).join('')}
  const mx=Math.max(1,...Object.values(o))
  $('at').querySelectorAll('.m').forEach(e=>{const m=e.dataset.m,k=o[m]?.valueOf()??0,on=hi.includes(m);e.style.fill=k||on?'#ff6823':'#3a3134';e.style.fillOpacity=on?1:k?(hi.length?.2+.25*k/mx:.22+.78*Math.pow(k/mx,1.4)):1;e.style.strokeOpacity=on?.35:0})}

/* ---------- вопросы: у каждой цели свои ---------- */
const FLOW={bench:['lift','body','weak','goal','plan'],mass:['plan','focus','body','lift'],fat:['body','lose','plan']}
const flow=()=>isNew()?['lift','body','plan']:FLOW[S.g]??FLOW.bench,cur=()=>flow()[S.step]
const rng=(k,a,b,s,v,t,u)=>`<div>${t?`<div class="fl"><span>${t}</span><b id="${k}v"></b></div>`:''}<div class="rng"><button data-s="${k}" data-d="-${s}" aria-label="Меньше">−</button><input id="${k}" data-r="${k}" type="range" min="${a}" max="${b}" step="${s}" value="${v}" aria-label="${u}"><button data-s="${k}" data-d="${s}" aria-label="Больше">+</button></div></div>`
const chips=(k,l,c='')=>`<div class="chips ${c}">${l.map(([v,t])=>`<button data-k="${k}" data-v="${v}">${t}</button>`).join('')}</div>`
const Q={
  lift:{q:'Сколько жмёшь лёжа?',pn:()=>rng('kg',20,250,2.5,S.kg,'','Вес на штанге')+rng('reps',1,10,1,S.reps,'На сколько повторов','Повторы')+`<button class="lnk" data-k="nob">Ещё не жал</button>`,
    draw(ch){const m=max(),ex=S.nob?0:Math.floor((m-S.kg)/2.5+1e-6)*2.5;st?.mode('bar');st?.bar(S.kg,ex);if(ch=='reps'&&st){st.stop();clearTimeout(repT);st.lift(1,.6);repT=setTimeout(()=>cur()=='lift'&&S.reps>1&&st.lift(S.reps,.58),650)}
      num(`${n1(S.kg)}<small>кг</small>${S.nob?'':`<em>× ${S.reps}</em>`}`)
      say(S.nob?'Начнём с пустого грифа, он весит <b>20 кг</b>. Через месяц вернёшься с блинами.':S.reps==1?`Это твой максимум. Добавь повторов, и увидишь, сколько в тебе спрятано.`:ex?`На один раз это около <b>${n1(m)} кг</b>. Оранжевые блины: вес, который в тебе уже есть.`:`На один раз это около <b>${n1(m)} кг</b>.`)}},
  body:{q:'Сколько весишь?',pn:()=>chips('fem',[['false','Мужчина'],['true','Девушка']])+rng('bw',45,150,1,S.bw,'Вес тела','Вес тела'),
    draw(){if(S.g=='bench'&&!S.nob){const m=max(),p=pctOf(m);st?.mode('crowd');st?.crowd(p,Math.sqrt(S.bw/80)*(S.fem?.9:1));st?.tags([['you','ты',0,2.12,1.15,'iam']]);num(`${p}<small>из 100</small>`)
        say(`Вот сто ${people()} твоего веса, которые записывают тренировки. Ты сильнее <b>${p}</b> и жмёшь <b>${(m/S.bw).toFixed(2).replace('.',',')}</b> своего веса.`)}
      else{const g=prot(),k=Math.round(g/4);st?.mode('stacks');st?.stacks([0,1,2,3].map(()=>({n:Math.max(1,Math.round(k/5))})));const h=Math.round(k/5)*.0355+.11;st?.tags(['завтрак','обед','перекус','ужин'].flatMap((t,i)=>[['a'+i,t,(i-1.5)*.42,-.1,.12],['b'+i,k+' г',(i-1.5)*.42,h,0,'hi']]));num(`${g}<small>г белка</small>`)
        say(`Столько в день нужно ${S.fem?'девушке':'мужчине'} твоего веса, один блин тут 5 г. Всё вместе как <b>${Math.round(g/.31/10)*10} г</b> готовой куриной грудки.`)}}},
  weak:{q:'Где штанга встаёт?',pn:()=>chips('weak',[['bottom','У груди'],['middle','В середине'],['top','Вверху'],['unknown','Не знаю']],'g2'),
    draw(){const p=bench(),d=p.weeks[0].days,acc=d.length>1?d[1].items.find(i=>!i.kg):null;st?.mode('press');st?.press(r25(max()),S.weak);num('')
      say({bottom:'Не хватает силы на старте.',middle:'Провисает середина подъёма.',top:'Не дожимает трицепс.',unknown:'Не страшно, слабое место покажет проверка в программе.'}[S.weak]+` Ставлю в план: <b class="wr">${p.variation.replace('на груди','на&nbsp;груди')}</b>${acc&&S.weak!='unknown'?` и ${acc.name.replace(/^./,c=>c.toLowerCase())}`:''}.`)}},
  goal:{q:'Сколько хочешь жать?',pn:()=>{const[a,b]=goalLim();S.goal=S.goal?cl(S.goal,a,b):goalDef();return rng('goal',a,b,2.5,S.goal,'Твоя цель','Цель в жиме')},
    draw(){const b=Math.max(20,Math.floor(max()/2.5+1e-6)*2.5),t=path(S.goal),p=bench();st?.mode('bar');st?.bar(b,S.goal-b);num(`${n1(S.goal)}<small>кг</small><em>+${n1(S.goal-max())}</em>`)
      say(t.n<2?`Реально за один круг программы: <b>${weeksT(p.weeks.length)}</b>. Проверка ближе к ${when(p.weeks.length)}.`:t.w<=60?`Это ${t.n} ${pl(t.n,'круг','круга','кругов')} программы, примерно <b>${weeksT(t.w)}</b>. Придёшь к ${when(t.w)}, если не бросать.`:`Дорога длинная, больше года. Первая ступень: <b>${n1(p.goal[0])} кг</b> через ${weeksT(p.weeks.length)}.`)}},
  lose:{q:'Сколько хочешь скинуть?',pn:()=>{const m=loseMax();if(m<2){S.lose=0;return''}S.lose=S.lose?cl(S.lose,1,m):Math.min(m,Math.max(2,Math.round(S.bw*.1)));return rng('lose',1,m,1,S.lose,`Сейчас ${S.bw} кг`,'Сколько скинуть')},
    draw(){st?.mode('pile');st?.pile(S.lose);if(!S.lose){num('0<small>кг</small>');say('При твоём весе скидывать не нужно. Лучше набери мышцы: вес останется, а форма поменяется.');return}
      const w=loseW();num(`−${S.lose}<small>кг</small>`);$('losev').textContent=`станет ${S.bw-S.lose}`
      say(`Столько ты носишь на себе. Уйдёт за <b>${weeksT(w).replace('неделя','неделю')}</b>, к ${when(w)}. Быстрее не надо: вместе с жиром уйдут мышцы.`)}},
  focus:{q:'Что подтянуть первым?',pn:()=>chips('focus',[...Object.entries(GR).map(([k,g])=>[k,g[0]]),['none','Всё ровно']],'g3'),
    draw(){const a=prog('none'),b=prog(),f=GR[S.focus];atlas();body(b.by().o,f?f[1].split(' '):[])
      document.querySelectorAll('[data-k=focus]').forEach(e=>{const g=GR[e.dataset.v];if(g)e.innerHTML=`${g[0]}<b>${b.grp(e.dataset.v)}</b>`})
      if(f){const x=a.grp(S.focus),y=b.grp(S.focus);num(`+${y-x}<small>${setsT(y-x)}</small>`);say(`${f[0]}: было ${x} ${setsT(x)} в неделю, станет <b>${y}</b>. Остальное держим на том же уровне.`)}
      else{num(`${b.tot(5)}<small>${setsT(b.tot(5))}</small>`);say('Растим всё тело ровно. Цифра на кнопке: сколько подходов в неделю получит мышца.')}}},
  plan:{q:'Сколько раз в неделю?',pn:()=>chips('days',[['2','2 раза'],['3','3 раза'],['4','4 раза']])+`<div><div class="fl"><span>Сколько ходишь в зал</span></div>${chips('exp',[['lt1','до года'],['y1_3','1–3 года'],['gt3','больше']])}</div>`,
    draw(){if(S.g=='bench'&&!S.nob){const p=bench(),d=p.weeks[1].days,n=d.map(x=>x.items.reduce((a,i)=>a+i.sets,0)),at={2:[0,3],3:[0,2,4],4:[0,1,3,4]}[d.length],c=[0,0,0,0,0,0,0];at.forEach((x,i)=>c[x]=n[i]);const tot=n.reduce((a,b)=>a+b,0)
        st?.mode('stacks');st?.stacks(c.map(n=>({n})));st?.tags(['пн','вт','ср','чт','пт','сб','вс'].flatMap((t,i)=>[['a'+i,t,(i-3)*.375,-.1,.12],...(c[i]?[['b'+i,String(c[i]),(i-3)*.375,c[i]*.0355+.12,0,'hi']]:[])]));num(`${tot}<small>${setsT(tot)}</small>`)
        say(`Один блин: один подход. `+{lt1:'Подсобки меньше, сейчас главное техника.',y1_3:`Жим есть в каждый из ${d.length} дней.`,gt3:'Стаж большой, поэтому в объёмный день добавил подход.'}[S.exp])}
      else{const b=prog(),{o,f}=b.by();atlas();body(o);const t=b.tot(5);num(`${t}<small>${setsT(t)}</small>`);const fr=Math.min(...['chest','back','quads'].map(m=>f[m]??0))
        say((S.exp=='lt1'||isNew())&&S.days==4?`Делю тело на верх и низ. За раз выходит около <b>${Math.round(t/4)} ${setsT(Math.round(t/4))}</b>: для первого года хватит, и успеешь восстановиться.`:`Грудь, спину и ноги грузим <b>${fr} ${pl(fr,'раз','раза','раз')}</b> в неделю. Чем ярче мышца, тем больше у неё подходов.`)}}},
}
const num=h=>{if($('num').dataset.h!=h){$('num').innerHTML=h;$('num').dataset.h=h}},say=h=>{$('say').innerHTML=h}
const atlas=()=>{$('stg').classList.add('b');$('ask').classList.add('fg');st?.pause(true);st?.tags([])}
let shown=null
function paint(ch){const k=cur(),d=Q[k];if(!d||$('ask').hidden)return
  if(shown!=k+S.g){shown=k+S.g;$('ask').dataset.k=k;$('q').textContent=d.q;$('pn').innerHTML=d.pn();$('pg').innerHTML=flow().map((_,i)=>`<i class="${i<=S.step?'on':''}"></i>`).join('');if(!['focus','plan'].includes(k)||k=='plan'&&S.g=='bench'&&!S.nob){$('stg').classList.remove('b');$('ask').classList.remove('fg')}st?.pause(false);$('nx').textContent=S.step<flow().length-1?'Дальше':S.done?'Пересчитать мою неделю':'Собрать мою неделю'}
  d.draw(ch)
  document.querySelectorAll('#pn [data-r]').forEach(e=>{const v=S[e.dataset.r];e.value=v;e.style.setProperty('--k',(v-e.min)/(e.max-e.min)*100+'%')})
  document.querySelectorAll('#pn [data-k]').forEach(b=>b.setAttribute('aria-pressed',b.dataset.k=='nob'?S.nob:String(S[b.dataset.k])==b.dataset.v))
  if($('repsv'))$('repsv').textContent=S.nob?'':`${S.reps} ${pl(S.reps,'раз','раза','раз')}`;if($('bwv'))$('bwv').textContent=S.bw+' кг';if($('goalv'))$('goalv').textContent=`сейчас ${n1(max())} кг`
  save()}
function set(k,v){if(k=='kg'){v=cl(r25(v),20,250);if(v>20)S.nob=false}if(S[k]===v)return;S[k]=v;if(k=='reps')S.nob=false;if(['kg','reps'].includes(k))S.goal=0;if(k=='bw'||k=='fem')S.lose=0;navigator.vibrate?.(6);paint(k)}
$('pn').addEventListener('input',e=>{const k=e.target.dataset.r;if(k)set(k,+e.target.value)})
$('pn').addEventListener('click',e=>{const b=e.target.closest('button');if(!b)return
  if(b.dataset.s){const i=$(b.dataset.s);set(b.dataset.s,cl(S[b.dataset.s]+ +b.dataset.d,+i.min,+i.max))}
  else if(b.dataset.k=='nob'){S.nob=!S.nob;if(S.nob){S.kg=20;S.reps=5;S.exp='lt1'}else S.kg=60;S.goal=0;shown=null;paint()}
  else if(b.dataset.k){const v=b.dataset.v;set(b.dataset.k,b.dataset.k=='days'?+v:b.dataset.k=='fem'?v=='true':v)}})
const to=(i,b)=>$(i).scrollIntoView({behavior:still||b?'auto':'smooth',block:'start'})
const go=d=>{S.step=cl(S.step+d,0,flow().length-1);shown=null;paint();to('ask',1)}
$('bk').onclick=()=>S.step?go(-1):to('hero')
$('nx').onclick=async()=>{if(S.step<flow().length-1)return go(1)
  const b=$('nx');b.disabled=true;b.textContent='Считаю';if(st&&cur()=='lift'){clearTimeout(repT);st.stop();await st.lift(1)}else await new Promise(r=>setTimeout(r,still?0:450))
  S.done=true;render();b.disabled=false;b.textContent='Пересчитать мою неделю';to('res')}
$('goals').onclick=e=>{const b=e.target.closest('button');if(!b)return;if(S.g!=b.dataset.g){S.g=b.dataset.g;S.step=0}else S.step=0;shown=null;$('ask').hidden=false;mark();paint();stage();mode();to('ask');if(S.done)render()}
/* пока человек отвечает, лишнее под вопросами убрано */
const mode=()=>document.querySelectorAll('.st').forEach(e=>e.hidden=!!S.g&&!S.done||e.id=='book'&&!O?.book)
const mark=()=>{for(const b of $('goals').children)b.setAttribute('aria-pressed',S.g==b.dataset.g)}

/* ---------- результат ---------- */
const day=(t,items,first)=>`<article class="day${items.some(x=>x.k)?'':' nk'}"><header><h3>${t}</h3>${first?'<span>бесплатно</span>':''}</header><ul>${items.map(x=>`<li><span>${x.n}</span><b>${x.s} × ${x.r}</b><b class="kg">${x.k?n1(x.k)+' кг':''}</b>${x.note?`<small>${x.note}</small>`:''}</li>`).join('')}</ul></article>`
let WK=[]
const chart=(hs,lab,dl)=>`<div class="wk" id="wk">${hs.map((h,i)=>`<button data-w="${i}" aria-pressed="${!i}" class="${dl(i)?'d':''}" style="--h:${h.p}%;--i:${i}" aria-label="Неделя ${i+1}: ${h.v}">${h.v}</button>`).join('')}</div><div class="wl">${hs.map((_,i)=>`<span>${i+1}</span>`).join('')}</div><p class="mu sm" style="margin-top:10px">${lab}</p><div class="wd" id="wd"></div>`
function week(i){const w=WK[i];document.querySelectorAll('#wk button').forEach((b,j)=>b.setAttribute('aria-pressed',i==j))
  $('wd').innerHTML=`<div><h3>Неделя ${i+1}: ${w.t}</h3><p>${w.d}</p></div>${i?`<ul aria-hidden="true">${w.l.map(t=>`<li><span>${t}</span><i></i></li>`).join('')}</ul><button class="go" data-to="get">Хочу все недели</button>`:'<button class="go" data-to="first">Смотреть неделю</button>'}`}
const PH=w=>w<3?['освоение','Нагрузка легче, запас 3–4 повтора. Ищешь рабочие веса и ставишь технику.']:w<7?['набор','Подходы выросли. Каждую неделю добавляй повтор или 2,5 кг.']:w<12?['прогресс','Самые продуктивные недели: подходы тяжёлые, в запасе 1–2 повтора.']:['лёгкая','Вес тот же, подходов вдвое меньше. Отдохнул, и можно на новый круг.']
const lvl=(m,pct)=>{const s=benchStandards(S.bw,S.fem),nm=['новичок','начинаю&shy;щий','средний','сильный','элита'];let li=-1;s.forEach((v,i)=>{if(m>=v)li=i});const x=m<s[0]?m/s[0]*20:li>=4?100:20+(li+(m-s[li])/(s[li+1]-s[li]))*20
  return`<div class="sc"><p class="ld">Сейчас ты сильнее <b>${pct}%</b> ${people()} твоего веса</p><div class="bar"><i data-bar="${x}"></i></div><ol>${nm.map((t,i)=>`<li class="${i==li?'on':''}"><b>${s[i]}</b>${t}</li>`).join('')}</ol></div>`}
function render(){
  const g=isNew()?'new':S.g||'bench',m=max(),pct=pctOf(m);let N,html,TR
  if(g=='bench'){
    if(!S.goal)S.goal=goalDef();const p=bench(),t=path(S.goal),near=S.goal<=p.goal[1];N=p.weeks.length;TR=p.weeks.reduce((s,w)=>s+w.days.length,0)
    const rm=x=>n1(Math.round(x*2)/2),tops=p.weeks.map(w=>w.kind=='test'?p.goal[0]:Math.max(...w.days.flatMap(d=>d.items.map(i=>i.kg||0)))),mn=Math.min(...tops)*.72,mx=Math.max(...tops)
    WK=p.weeks.map((w,i)=>{const it=w.days.flatMap(d=>d.items).filter(x=>x.kg==tops[i])[0];return{t:w.phase,d:w.kind=='test'?`День проверки: три попытки, на третьей ${n1(p.goal[0])} кг.`:`${w.days.length} ${pl(w.days.length,'тренировка','тренировки','тренировок')}. Самый тяжёлый подход: ${n1(tops[i])} кг на ${it?.reps} ${pl(+it?.reps||5,'раз','раза','раз')}.`,l:w.days.map(d=>d.title.replace(/^д/,'Д').replace(' · ',', '))}})
    html=`<div class="rs"><div><h2>Твоя цель</h2><div class="big"><span data-c="${S.goal}">${n1(S.goal)}</span><small>кг</small></div><p>${near?`Это реально за один круг: ${weeksT(N)}, проверка ближе к ${when(N)}.`:t.w<=60?`Это ${t.n} ${pl(t.n,'круг','круга','кругов')} программы, примерно ${weeksT(t.w)}. Придёшь к ${when(t.w)}, если не бросать.`:'Дорога длинная, больше года. Поэтому идём ступенями.'}</p></div>${lvl(m,pct)}</div>
     <div class="fc"><b>${rm(m)}</b><span class="ar">→</span><b class="up">${n1(p.goal[0])}${p.goal[1]>p.goal[0]?'–'+n1(p.goal[1]):''}</b><p>${near?'Ориентир':'Первая ступень. Ориентир'} через ${N} ${pl(N,'неделю','недели','недель')}, если идти по плану.</p></div>
     ${chart(tops.map(v=>({v:n1(v),p:Math.round((v-mn)/(mx-mn)*100)})),'Самый тяжёлый вес каждой недели, кг. Нажми на неделю. Штриховка: лёгкая.',i=>p.weeks[i].kind=='deload')}
     <h2 style="margin-top:52px" id="first">Твоя первая неделя</h2><div class="days">${p.weeks[0].days.map(d=>day(d.title.replace(/^д/,'Д').replace(' · ',', '),d.items.map(i=>({n:i.name,s:i.sets,r:i.reps,k:i.kg,note:i.note})),1)).join('')}</div>`
  }else{
    const b=prog(),{p,ord,sets}=b;N=12;TR=12*p.daysPerWeek;const tot=Array.from({length:12},(_,i)=>b.tot(i+1)),mx=Math.max(...tot),pr=prot(),knows=S.g!='fat'&&!S.nob
    WK=tot.map((v,i)=>{const[t,d]=PH(i+1);return{t,d:`${v} ${setsT(v)}. ${d}`,l:ord(i+1).map(d=>p.days[d].title.replace(' · ',', '))}})
    const bk=(lo,hi)=>Math.max(20,Math.floor(m/(1+((lo+hi)/2+3.5)/30)/2.5)*2.5),lw=g=='fat'&&S.lose?loseW():0
    const wt=lw?tot.map((_,i)=>Math.max(S.bw-S.lose,S.bw*Math.pow(.993,i+1))):null,wm=lw?Math.min(...wt)-(S.bw-Math.min(...wt))*.45:0;if(wt)WK.forEach((w,i)=>w.d=`К концу недели на весах около ${n1(wt[i])} кг. ${w.d}`)
    const slow=S.exp=='gt3',w1=n1(S.bw*.0025),w2=n1(S.bw*.005),g1=Math.round(S.bw*.03),g2=Math.round(S.bw*.06)
    const big=g=='new'?['Начинаем с грифа',20,'кг','Столько весит пустой гриф. Сначала ставим технику и собираем всё тело, жим вырастет вместе с ним. Через месяц вернись сюда и посмотри, кого обогнал.']:lw?['Твоя цель',S.bw-S.lose,'кг',`Минус ${S.lose} кг, примерно ${weeksT(lw)}. Придёшь к ${when(lw)}. Держи ${pr} г белка в день: он бережёт мышцы, уходит жир.`]:['За 12 недель',slow?`+${g1}`:`+${g1}–${g2}`,'кг',`Ориентир веса тела, ${slow?`около ${w1} кг в неделю: со стажем всё, что сверху, уходит в жир`:`по ${w1}–${w2} кг в неделю: так растут мышцы, а живот почти нет`}. Белка нужно ${pr} г в день, больше почти не ускоряет.`]
    html=`<div class="rs"><div><h2>${big[0]}</h2><div class="big"${big[1]>=0?'':' style="font-size:clamp(120px,34vw,230px)"'}><span${typeof big[1]=='number'?` data-c="${big[1]}"`:''}>${big[1]}</span><small>${big[2]}</small></div><p>${big[3]}</p></div>
     <div><h3>Твоя программа</h3><p style="font-size:20px;line-height:1.35;margin-top:8px">${p.short.replace(/^Блок \d · /,'').replace(/^./,c=>c.toUpperCase())}. ${p.daysPerWeek} ${pl(p.daysPerWeek,'тренировка','тренировки','тренировок')} в неделю, 12 недель.</p>${S.g=='mass'&&GR[S.focus]?`<p style="margin-top:8px">Упор: ${GR[S.focus][0].toLowerCase()}, <b style="color:var(--or)">${b.grp(S.focus)} ${setsT(b.grp(S.focus))}</b> в неделю.</p>`:''}${knows?`<p class="mu" style="margin-top:8px">По жиму ты сильнее ${pct}% ${people()} твоего веса.</p>`:''}</div></div>
     <div style="margin-top:34px">${wt?chart(wt.map(v=>({v:Math.round(v),p:Math.round((v-wm)/(S.bw-wm)*100)})),'Твой вес к концу каждой недели, кг. Нажми на неделю и посмотри, что в ней.',i=>i==11):chart(tot.map(v=>({v,p:Math.round(v/mx*100)})),'Рабочих подходов в неделю. Нажми на неделю и посмотри, что в ней.',i=>i==11)}</div>
     <h2 style="margin-top:52px" id="first">Твоя первая неделя</h2><div class="days">${ord(1).map(d=>day(p.days[d].title.replace(' · ',', '),p.days[d].exercises.map(e=>({n:X[e.id]?.[0]||e.id,s:sets(e,1),r:e.repsMin+'–'+e.repsMax,k:knows&&e.id=='ex_bench_press'?bk(e.repsMin,e.repsMax):0,note:[e.note,S.g=='mass'&&b.plus(e)?'+1 подход, твой упор':''].filter(Boolean).join(', ')})),1)).join('')}</div><p class="mu sm" style="margin-top:14px">Вес бери такой, чтобы в запасе оставалось 3–4 повтора.</p>`
  }
  $('out').innerHTML=html;week(0);PLAN={N,TR};$('res').hidden=$('get').hidden=false;mode();offer()
  requestAnimationFrame(()=>requestAnimationFrame(()=>{document.querySelectorAll('[data-bar]').forEach(e=>e.style.width=e.dataset.bar+'%')
    const c=document.querySelector('[data-c]');if(still||!c)return;const v=+c.dataset.c,t0=performance.now();(function f(t){const k=Math.min(1,(t-t0)/1100);c.textContent=k<1?Math.round(v*(1-Math.pow(1-k,3))):n1(v);if(k<1&&c.isConnected)requestAnimationFrame(f)})(t0)}))
  save()}

/* ---------- переход в бота ---------- */
let PLAN=null
const li=a=>a.map(t=>`<li>${t}</li>`).join('')
function offer(){mode();if(!PLAN)return
  const nw=isNew(),g=nw?'mass':S.g||'bench',{N,TR}=PLAN,tier=g=='bench'?benchTier({bw:S.bw,weight:S.kg,reps:S.reps,female:S.fem}):nw||S.exp=='lt1'?'low':S.exp=='gt3'?'high':'mid',p=O?.price?.[tier],rest=O?.rest
  const url=BOT+startParam({goal:g,nov:nw,fem:S.fem,exp:S.exp,days:S.days,weak:S.weak,focus:S.focus,bw:S.bw,kg:S.nob||S.g=='fat'?0:S.kg,reps:S.reps,src:SRC})
  document.querySelectorAll('[data-tg]').forEach(a=>a.href=url)
  $('ol').textContent=rest?'Ответы уже собраны, открой бота и нажми «Старт». Сейчас у меня день отдыха, поэтому неделю пришлю в воскресенье.':'Открой бота и нажми «Старт». Твои ответы уже там, неделя придёт картинками прямо в чат.'
  $('fan').innerHTML=[1,2,0].map(i=>`<img src="pl/${g}${i}.webp" alt="" loading="lazy">`).join('');see.observe($('fan'))
  $('tiers').hidden=!!rest||!p
  if(p){$('pr').textContent=rub(p)+' ₽';$('ua').textContent=`Один раз. Это ${Math.round(p/TR)} ₽ за тренировку, их тут ${TR}`;$('cp').innerHTML=`${O.coach} ₽ <small>в месяц</small>`}
  $('ta').innerHTML=li([...(g=='bench'?[`Все ${weeksT(N)}: каждый подход жима в килограммах`,'День проверки: разминка и три попытки','Техника жима в схемах']:['Все 12 недель, каждая тренировка на своём экране','Когда добавлять вес и что делать, если встал','Чем заменить упражнение, если тренажёр занят']),`Белок под твой вес${g=='bench'?'':g=='fat'?' и сколько калорий убрать':' и сколько калорий добавить'}`,...(O?.book?['Книга «РОСТ», 124 экрана, в подарок']:[])])
  dock()}
$('fq').textContent='Первая неделя бесплатно. Понравится, откроешь весь план там же, в боте: цена зависит от уровня, её видно до оплаты.'
const dock=()=>{const d=S.done,[a,b]=$('dk').children;a.textContent=d?'Забрать мою неделю':'Собрать мою неделю';b.textContent=d?'в Telegram':'бесплатно';if(d)$('dk').href=$('get').querySelector('[data-tg]').href;else $('dk').href='#hero'}
$('dk').onclick=e=>{if(!S.done){e.preventDefault();to('hero')}}
$('up').onclick=()=>S.done?to('get'):to('hero')

/* ---------- история ниже: появление, техника, книга ---------- */
const see=new IntersectionObserver(es=>es.forEach(e=>{if(e.isIntersecting){e.target.classList.add('in');see.unobserve(e.target)}}),{threshold:.25})
document.querySelectorAll('.rv,.yr').forEach(e=>see.observe(e))
const TECH=[['press','Жим лёжа','грудь, трицепс, плечи',['<b>Лопатки сведены</b> и прижаты к скамье','<b>Гриф на низ груди</b>, предплечья стоят вертикально','<b>Коснулся без отбива</b> и жмёшь вверх']],
 ['squat','Присед','бёдра спереди, ягодицы',['<b>Гриф на трапециях</b>, хват плотный','<b>Колени идут по носкам</b>, внутрь не падают','<b>Бёдра параллельно полу</b>, спина ровная']],
 ['row','Тяга в наклоне','спина, задняя дельта, бицепс',['<b>Корпус застыл</b> в наклоне, спина ровная','<b>Тянешь локтями</b> назад, к низу живота','<b>Внизу руки прямые</b>, лопатки расходятся']],
 ['raise','Махи в стороны','средняя дельта',['<b>Ведёт локоть</b>, руки чуть согнуты','<b>До уровня плеч</b>, выше не надо','<b>Опускай медленно</b>, вес не бросай']]]
/* на какой доле повтора загорается вторая и третья подсказка */
const CUE=[[.3,.6],[.17,.36],[.16,.66],[.16,.66]]
const EN=16,shots=TECH.map(()=>[]),cx=$('ex').getContext('2d');let loaded=false,tt=0,tn=-1,tk='',dirty=true
const loadTech=()=>{if(loaded)return;loaded=true;TECH.forEach(([k],a)=>{for(const i of[0,15,8,4,12,2,6,10,14,1,3,5,7,9,11,13]){const im=new Image;im.onload=()=>{shots[a][i]=im;dirty=true};im.src=`t/${k}${String(i).padStart(2,'0')}.webp`}})}
new IntersectionObserver(e=>e.some(x=>x.isIntersecting)&&loadTech(),{rootMargin:'1200px'}).observe($('tech'))
const wave=p=>{const k=p<.12?0:p<.46?(p-.12)/.34:p<.56?1:p<.9?1-(p-.56)/.34:0;return k*k*(3-2*k)}
function tech(p){const x=Math.min(3.9999,p*4),a=Math.floor(x),q=x-a,want=Math.round(wave(q)*(EN-1)),cue=q<CUE[a][0]?0:q<CUE[a][1]?1:2
  if(a!=tn){tn=a;const[,t,w,l]=TECH[a];$('xt').textContent=t;$('xw').textContent=w;$('xc').innerHTML=l.map((h,i)=>`<li data-n="${i+1}"><span>${h}</span></li>`).join('')}
  [...$('xc').children].forEach((e,i)=>e.classList.toggle('on',i==cue));[...$('xs').children].forEach((e,i)=>e.style.setProperty('--p',i<a?1:i==a?q:0))
  const key=a+':'+want;if(key==tk&&!dirty)return;const f=shots[a];let im=f[want];for(let d=1;!im&&d<EN;d++)im=f[want-d]||f[want+d];if(!im)return
  tk=key;dirty=false;cx.clearRect(0,0,720,640);cx.drawImage(im,0,640-im.height)}
/* книга открывается, когда доезжаешь до неё */
const BOOK=[['Мой путь',[2,3]],['Как растёт мышца',[4]],['Техника',[5]],['Программы',[6,7]],['Встал вес',[8]],['Еда',[9,10]],['Дневник',[11]]]
$('tab').innerHTML=BOOK.map(([t],i)=>`<button data-i="${i}" aria-pressed="${!i}">${t}</button>`).join('')
$('rail').innerHTML=BOOK.flatMap(([t,l],i)=>l.map(n=>`<img data-i="${i}" src="b/${n}.webp" alt="Экран книги: ${t}" loading="lazy">`)).join('')
const tabOn=i=>{for(const b of $('tab').children){const on=b.dataset.i==i;if(on&&b.getAttribute('aria-pressed')!='true'){const t=$('tab');t.scrollTo({left:b.offsetLeft-t.clientWidth/2+b.clientWidth/2,behavior:'smooth'})}b.setAttribute('aria-pressed',on)}}
let tabHold=0
$('tab').onclick=e=>{const b=e.target.closest('button');if(!b)return;const im=$('rail').querySelector(`[data-i="${b.dataset.i}"]`),r=$('rail');tabHold=Date.now()+700;tabOn(b.dataset.i);r.scrollTo({left:im.offsetLeft-r.offsetLeft-(r.clientWidth-im.clientWidth)/2,behavior:still?'auto':'smooth'})}
$('rail').addEventListener('scroll',()=>{if(Date.now()<tabHold)return;const r=$('rail'),m=r.scrollLeft+r.clientWidth/2+r.offsetLeft;let best=null,bd=1e9;for(const c of r.children){const d=Math.abs(c.offsetLeft+c.clientWidth/2-m);if(d<bd){bd=d;best=c}}tabOn(best.dataset.i)},{passive:true})
/* один проход на кадр: техника догоняет палец, книга поворачивается, нижняя кнопка появляется и уходит */
let run=false
function frame(){run=false;const h=innerHeight,T=$('tech');if(!T.hidden){const b=T.getBoundingClientRect();if(b.top<h&&b.bottom>0){const p=cl(-b.top/(b.height-h),0,1);tt+=still?p-tt:(p-tt)*.22;if(Math.abs(p-tt)<.0004)tt=p;else kick();tech(tt)}}
  const B=$('bk3');if(!$('book').hidden){const b=B.getBoundingClientRect();if(b.top<h&&b.bottom>0){const k=cl((h*.86-b.top-b.height*.4)/(h*.62),0,1);B.style.setProperty('--ry',-34+k*22+'deg');B.style.setProperty('--op',-Math.max(0,k-.35)/.65*46+'deg')}}
  const y=scrollY,g=$('get').getBoundingClientRect(),asking=!!S.g&&!S.done,up=$('up').getBoundingClientRect(),near=!$('get').hidden&&g.top<h*.8&&g.bottom>h*.3||up.top<h&&up.bottom>0,first=S.done?$('res').offsetTop+500:$('hero').offsetHeight*.8
  $('dock').classList.toggle('on',!asking&&!near&&y>first&&$('ask').getBoundingClientRect().bottom<(S.done?0:1e9))}
const kick=()=>{if(!run){run=true;requestAnimationFrame(frame)}}
addEventListener('scroll',kick,{passive:true});addEventListener('resize',kick)
$('out').onclick=e=>{const b=e.target.closest('button');if(b?.dataset.w)week(+b.dataset.w);else if(b?.dataset.to)to(b.dataset.to)}

/* ---------- запуск и возврат ---------- */
{let o=null;try{o=JSON.parse(localStorage.rost||'null')}catch{}
  if(o)for(const k of['kg','reps','bw','exp','days','fem','nob','weak','focus'])if(o[k]!=null)S[k]=o[k]
  if(o?.done&&o.g){S.g=o.g;S.goal=o.goal||0;S.lose=o.lose||0;S.done=true;S.step=0;mark();$('ask').hidden=false;S.step=flow().length-1;paint();stage();render()}
  mode();dock();kick()}
window.ready=1
