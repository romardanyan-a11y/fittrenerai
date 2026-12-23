// Расчёт программы и ссылка в бота. Без страницы и без состояния: scripts/check-rost-site.ts сверяет отсюда каждое число с ботом.
import {BOOK_PROGRAMS} from './book-programs.js'
/* упражнение: имя и главные мышцы */
export const X={ex_squat:['Присед со штангой','quads glutes'],ex_bench_press:['Жим лёжа','chest'],ex_lat_pulldown:['Тяга верхнего блока','back'],ex_lat_raise:['Махи в стороны','front_delts'],ex_rdl:['Румынская тяга','hams glutes'],ex_seated_row:['Тяга горизонтального блока','back traps'],ex_leg_press:['Жим ногами','quads glutes'],ex_calf_raise:['Подъём на носки','calves'],ex_db_shoulder_press:['Жим гантелей сидя','front_delts'],ex_leg_ext:['Разгибание ног','quads'],ex_tricep_pushdown:['Разгибание на блоке','triceps'],ex_barbell_row:['Тяга штанги в наклоне','back traps'],ex_dips:['Брусья','chest triceps'],ex_barbell_curl:['Сгибание со штангой','biceps'],ex_pullup:['Подтягивания','back'],ex_hanging_leg_raise:['Подъём ног в висе','abs'],ex_deadlift:['Становая тяга','lower_back glutes hams'],ex_db_curl:['Сгибание с гантелями','biceps'],ex_machine_press:['Жим в тренажёре','chest'],ex_db_row:['Тяга гантели','back'],ex_rear_fly:['Задняя дельта','rear_delts'],ex_hammer_curl:['Молотки','biceps'],
 xdb_0743:['Гакк-присед','quads glutes'],xdb_0599:['Сгибание ног сидя','hams'],xdb_0194:['Трицепс из-за головы на блоке','triceps'],xdb_0314:['Жим гантелей на наклонной','chest'],xdb_0318:['Бицепс на наклонной скамье','biceps'],xdb_0178:['Махи на блоке','front_delts'],xdb_0336:['Выпады с гантелями','quads glutes'],xdb_2616:['Тяга верхнего блока узко','back'],xdb_0489:['Гиперэкстензия','lower_back glutes hams'],xdb_0594:['Подъём на носки сидя','calves']}
export const mus=id=>X[id]?.[1].split(' ')??[]
export const GR={chest:['Грудь','chest'],back:['Спина','back traps'],sh:['Плечи','front_delts rear_delts'],arms:['Руки','biceps triceps'],legs:['Ноги','quads hams glutes calves']}
/* nov: первый год или ещё не жал. Правила те же, что в боте: programKeyFor, lighter, withFocus и programWeeks (baza-program-pdf.ts) */
export function makeProg({goal,exp,days,focus,nov}){
  const key=nov?(days==2?'rost_b1_2d':days==4?'rost_b3':'rost_b1'):days==2?'rost_min':days==3?'rost_b2':exp=='gt3'?'rost_ul':'rost_b3',p=BOOK_PROGRAMS.find(x=>x.key==key),fm=goal=='mass'&&GR[focus]?GR[focus][1].split(' '):[]
  const ord=w=>p.weeksPattern?p.weeksPattern[(w-1)%2]:p.days.map((_,i)=>i),plus=e=>mus(e.id).some(m=>fm.includes(m))?1:0
  const sets=(e,w)=>{const s=(nov&&key=='rost_b3'?Math.max(2,e.sets-1):e.sets)+plus(e);return w<3?Math.max(1,s-1):w==12?Math.max(1,Math.round(s/2)):s}
  return{p,ord,sets,plus,tot:w=>ord(w).reduce((a,d)=>a+p.days[d].exercises.reduce((q,e)=>q+sets(e,w),0),0),
    by:(w=5)=>{const o={},f={};for(const d of ord(w)){const seen=new Set();for(const e of p.days[d].exercises)for(const m of mus(e.id)){o[m]=(o[m]??0)+sets(e,w);seen.add(m)}seen.forEach(m=>f[m]=(f[m]??0)+1)}return{o,f}},
    grp:(g,w=5)=>{const ms=GR[g][1].split(' ');return ord(w).reduce((a,d)=>a+p.days[d].exercises.reduce((q,e)=>q+(mus(e.id).some(m=>ms.includes(m))?sets(e,w):0),0),0)}}}

/* ответы одной строкой для ?start=: разбирает parseSiteStart (baza-widget.ts) */
const WEAK={bottom:'b',middle:'m',top:'t',unknown:'u'},PART={chest:'c',back:'k',sh:'s',arms:'a',legs:'l'},EXP={lt1:'a',y1_3:'b',gt3:'c'}
export function startParam({goal,nov,fem,exp,days,weak,focus,bw,kg,reps,src}){
  const g=nov?'m':goal[0],x=g=='b'?WEAK[weak]:g=='m'&&!nov&&PART[focus]||'n'
  return`web-${g}${fem?'f':'m'}${nov?'a':EXP[exp]}${days}${x}-${bw}-${kg?Math.round(kg*10):0}-${kg?reps:0}${src?'-'+src:''}`}
