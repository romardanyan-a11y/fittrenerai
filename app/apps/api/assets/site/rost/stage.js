// 3D-сцена вопросов «РОСТ»: каждый ответ меняет картинку.
// bar: штанга и блины. press: человек жмёт и встаёт в своей точке. crowd: сто человек. stacks: стопки блинов.
import * as T from './three.js'
const OR='#ff6823',CR='#fff7eb'
// вес: [радиус, толщина] в метрах
const P={25:[.225,.05],20:[.225,.042],15:[.2,.038],10:[.165,.034],5:[.118,.028],2.5:[.092,.022],2:[.088,.02],1.25:[.074,.018],1:[.07,.016]}
const split=(s,set)=>{const o=[];for(const p of set)while(s>=p-1e-6){o.push(p);s-=p}return o}
export const platesFor=kg=>split(Math.max(0,(kg-20)/2),[25,20,15,10,5,2.5,1.25])
export const pileFor=kg=>split(kg,[20,15,10,5,2,1])
const cv=(w,h,f)=>{const c=document.createElement('canvas');c.width=w;c.height=h;f(c.getContext('2d'),w,h);return c}
const V=(x,y,z)=>new T.Vector3(x,y,z),lerp=(a,b,k)=>a+(b-a)*k,cl=(x,a=0,b=1)=>Math.max(a,Math.min(b,x)),ease=k=>k*k*(3-2*k)
function env(r){
  const e=new T.Scene();e.background=new T.Color(.006,.006,.008)
  const q=(x,y,z,w,h,c,i)=>{const m=new T.Mesh(new T.PlaneGeometry(w,h),new T.MeshBasicMaterial({color:new T.Color(c).multiplyScalar(i),side:2}));m.position.set(x,y,z);m.lookAt(0,0,0);e.add(m)}
  q(-3.6,3.2,4.2,1.5,5,'#fff4e6',13);q(1.2,1.6,-5,2.4,3,'#ff5a14',26);q(5.2,3.4,-2.6,.5,3.2,'#ffd9c0',5);q(5,-2.2,-3.6,3,.8,'#ff5a14',5);q(-4.8,.8,-3,.8,5,'#ff6a22',20);q(.4,6,-.5,5.5,1.2,'#ffffff',10);q(5,2.6,3.4,.6,4,'#ffe9d8',7);q(0,-5,2,8,2,'#ff5a14',.6)
  const g=new T.PMREMGenerator(r),t=g.fromScene(e,.012).texture;g.dispose();return t}
// склеить несколько форм в одну, чтобы сто человек рисовались за один проход
function merge(list){let n=0,m=0;for(const g of list){n+=g.attributes.position.count;m+=g.index.count}
  const p=new Float32Array(n*3),q=new Float32Array(n*3),ix=new Uint16Array(m);let a=0,b=0
  for(const g of list){p.set(g.attributes.position.array,a*3);q.set(g.attributes.normal.array,a*3);for(let i=0;i<g.index.count;i++)ix[b+i]=g.index.array[i]+a;a+=g.attributes.position.count;b+=g.index.count}
  const o=new T.BufferGeometry();o.setAttribute('position',new T.BufferAttribute(p,3));o.setAttribute('normal',new T.BufferAttribute(q,3));o.setIndex(new T.BufferAttribute(ix,1));return o}

export async function makeStage(canvas,tags){
  const r=new T.WebGLRenderer({canvas,antialias:true,alpha:true,powerPreference:'high-performance'})
  r.toneMapping=T.ACESFilmicToneMapping;r.toneMappingExposure=1.12;r.setClearColor(0,0)
  await document.fonts.load('700 100px Osw','025').catch(()=>{})
  const S=new T.Scene();S.environment=env(r);S.environmentIntensity=.95
  const cam=new T.PerspectiveCamera(22,1,.05,60)
  const L=new T.DirectionalLight('#fff1e0',1.6);L.position.set(1,3,2.4);S.add(L)
  const rim=new T.PointLight(OR,5,0,1.6);rim.position.set(-.6,.7,-1.4);S.add(rim)
  const hit=new T.PointLight('#ffb27a',0,0,1.6);hit.position.set(1.4,.1,.8);S.add(hit)
  const still=matchMedia('(prefers-reduced-motion:reduce)').matches
  const std=(c,m,q,o={})=>new T.MeshStandardMaterial({color:c,metalness:m,roughness:q,...o})
  const chr=std('#dededf',1,.14),knu=std('#a9a9ad',1,.36),iron=std('#1c1a1d',.75,.42)
  const rub=new T.MeshPhysicalMaterial({color:'#121113',roughness:.42,clearcoat:.35,clearcoatRoughness:.3})
  const ora=new T.MeshPhysicalMaterial({color:OR,roughness:.32,clearcoat:.7,emissive:OR,emissiveIntensity:.28})
  const hot=new T.MeshPhysicalMaterial({color:OR,roughness:.3,clearcoat:.6,emissive:OR,emissiveIntensity:.62})

  /* ---------- блин ---------- */
  const geo={},mat={}
  const plateGeo=kg=>{if(geo[kg])return geo[kg];const[R,t]=P[kg],h=t/2,b=Math.min(.008,h*.6),k=R>.15?.026:.014
    const pts=[[.026,-h*.8],[.045,-h*.8],[.05,-h*.45],[R-k-.012,-h*.45],[R-k,-h],[R-b,-h],[R-b*.3,-h+b*.3],[R,-h+b],[R,h-b],[R-b*.3,h-b*.3],[R-b,h],[R-k,h],[R-k-.012,h*.45],[.05,h*.45],[.045,h*.8],[.026,h*.8]].map(p=>new T.Vector2(p[0],p[1]))
    const g=new T.LatheGeometry(pts,96);g.rotateZ(-Math.PI/2);return geo[kg]=g}
  const label=(kg,dark)=>{const id=kg+(dark?'d':'');if(mat[id])return mat[id];const s=String(kg).replace('.',','),ink=dark?'#1a0803':CR
    const c=cv(512,512,(g,w)=>{g.translate(w/2,w/2);g.fillStyle=ink;g.textAlign='center';g.textBaseline='middle';g.font=`700 ${kg<10?92:104}px Osw, sans-serif`;for(const a of[0,Math.PI]){g.save();g.rotate(a);g.fillText(s,0,-w*.315);g.restore()}g.font='600 26px Unb, sans-serif';g.globalAlpha=.6;for(const a of[Math.PI/2,-Math.PI/2]){g.save();g.rotate(a);g.fillText('РОСТ',0,-w*.33);g.restore()}})
    const t=new T.CanvasTexture(c);t.colorSpace=T.SRGBColorSpace;t.anisotropy=8;return mat[id]=std('#fff',0,.5,{map:t,transparent:true,...(dark?{}:{emissive:'#fff',emissiveMap:t,emissiveIntensity:.35}),depthWrite:false,polygonOffset:true,polygonOffsetFactor:-2})}
  const plate=(kg,s,ghost)=>{const[R,t]=P[kg],g=new T.Group();g.add(new T.Mesh(plateGeo(kg),ghost?hot:rub))
    const k=R>.15?.026:.014;if(!ghost)for(const d of[1,-1]){const o=new T.Mesh(new T.TorusGeometry(R-k*.5,.0026,8,96),ora);o.rotation.y=Math.PI/2;o.position.x=d*(t/2+.0004);g.add(o)}
    const f=new T.Mesh(new T.CircleGeometry(R-k-.012,64),label(kg,ghost));f.rotation.y=s*Math.PI/2;f.position.x=s*(t/2*.45+.0008);g.add(f);g.rotation.x=(kg*7%5)*.12-.2;return g}
  const cyl=(par,x,rad,l,m)=>{const o=new T.Mesh(new T.CylinderGeometry(rad,rad,l,48),m);o.rotation.z=Math.PI/2;o.position.x=x;par.add(o);return o}
  const barbell=()=>{const g=new T.Group();cyl(g,0,.0145,1.31,knu);for(const s of[1,-1]){cyl(g,s*.655,.036,.03,chr);cyl(g,s*.87,.0252,.42,chr);cyl(g,s*1.083,.0262,.012,ora);cyl(g,s*.32,.0149,.012,chr)}return g}

  /* ---------- штанга крупно ---------- */
  const B=new T.Group(),G=barbell();B.add(G);S.add(B)
  let on=[],old=[],lift=null,shake=0,busy=0
  const lay=()=>{let x=[.674,-.674];on.forEach(p=>{const t=P[p.kg][1];p.to=[x[0]+t/2,x[1]-t/2];x[0]+=t+.0015;x[1]-=t+.0015})}
  const setBar=(kg,extra=0,quiet)=>{const base=platesFor(kg).map(k=>({k,g:0})),add=split(extra/2,[25,20,15,10,5,2.5,1.25]).map(k=>({k,g:1})),want=[...base,...add]
    let i=0;while(i<on.length&&i<want.length&&on[i].kg==want[i].k&&on[i].gh==want[i].g)i++
    old.push(...on.slice(i).map(p=>(p.v=0,p)));on=on.slice(0,i)
    want.slice(i).forEach((w,j)=>{const g=[plate(w.k,1,w.g),plate(w.k,-1,w.g)];g.forEach(o=>G.add(o));on.push({kg:w.k,gh:w.g,g,x:[1.45+j*.12,-1.45-j*.12],del:quiet?0:j*.05,hit:!!quiet})});lay()
    if(quiet)on.forEach(p=>p.x=[...p.to]);wake()}
  function drawBar(dt,t){
    for(const p of on){if(p.del>0){p.del-=dt;busy=1;p.g.forEach(o=>o.visible=false);p.x=[p.to[0]+.6,p.to[1]-.6];continue}
      p.g.forEach((o,i)=>{o.visible=true;const d=p.to[i]-p.x[i];if(Math.abs(d)>.0006){p.x[i]+=d*Math.min(1,dt*15);busy=1}else p.x[i]=p.to[i];o.position.x=p.x[i]})
      if(!p.hit&&Math.abs(p.to[0]-p.x[0])<.012){p.hit=true;shake=Math.min(1,shake+.28+p.kg/60);api.onhit?.(p.kg)}}
    old=old.filter(p=>{p.v+=dt*5;p.x[0]+=p.v*dt*1.6;p.x[1]-=p.v*dt*1.6;p.g.forEach((o,i)=>o.position.x=p.x[i]);busy=1;if(p.x[0]>1.9){p.g.forEach(o=>G.remove(o));return false}return true})
    shake*=Math.exp(-dt*9);if(shake<.004)shake=0;else busy=1
    let y=0,tilt=0
    if(lift){lift.t+=dt;busy=1;const n=lift.n,k=(lift.t/lift.d)%1,i=Math.floor(lift.t/lift.d);y=k<.42?-.17*Math.sin(k/.42*Math.PI/2):-.17+.17*(1-Math.pow(1-Math.min(1,(k-.42)/.5),2.2));tilt=Math.sin(t*34)*.004*(k>.42&&k<.8?1:0)
      if(i!=lift.i&&i<=n){lift.i=i;api.onrep?.(Math.min(n,i+1))}
      if(i>=n){y=tilt=0;const f=lift.ok;lift=null;f?.()}}
    G.position.y=y+Math.sin(t*70)*shake*.006;G.rotation.z=tilt+Math.sin(t*61)*shake*.006;G.rotation.x=still?0:Math.sin(t*.7)*.05
    hit.intensity=shake*9}

  /* ---------- человек из простых форм ---------- */
  const skin=()=>new T.MeshPhysicalMaterial({color:'#2b2527',roughness:.46,metalness:.25,clearcoat:.4,clearcoatRoughness:.4,emissive:OR,emissiveIntensity:0})
  const M=new T.Group();S.add(M)
  const parts={body:skin(),chest:skin(),front:skin(),tri:skin()}
  const bone=(ra,rb,m)=>{const o=new T.Mesh(new T.CylinderGeometry(rb,ra,1,24,1),m);M.add(o);return o},ball=(ra,m,sx=1,sy=1,sz=1)=>{const o=new T.Mesh(new T.SphereGeometry(ra,28,20),m);o.scale.set(sx,sy,sz);M.add(o);return o}
  const up=V(0,1,0),put=(o,a,b)=>{o.position.copy(a).add(b).multiplyScalar(.5);const d=b.clone().sub(a);o.scale.y=d.length();o.quaternion.setFromUnitVectors(up,d.normalize())}
  const box=(w,h,d,x,y,z,m)=>{const o=new T.Mesh(new T.BoxGeometry(w,h,d),m);o.position.set(x,y,z);M.add(o);return o}
  { // скамья и стойки
    const pad=std('#141214',.1,.5);box(.3,.07,1.28,0,.43,-.12,pad);box(.31,.012,1.29,0,.39,-.12,ora);box(.07,.38,.07,0,.19,.36,iron);box(.07,.38,.07,0,.19,-.6,iron);box(.5,.05,.07,0,.025,.36,iron);box(.6,.05,.07,0,.025,-.6,iron)
    for(const s of[1,-1]){box(.06,1.12,.07,s*.56,.56,-.62,iron);box(.07,.03,.14,s*.56,1.07,-.56,ora)}
    box(1.12,.05,.05,0,.3,-.62,iron)
    // тело
    ball(.105,parts.body,1,1.02,1.15).position.set(0,.575,-.67);const nk=bone(.058,.062,parts.body);put(nk,V(0,.57,-.58),V(0,.585,-.45))
    ball(.2,parts.chest,1.02,.66,.9).position.set(0,.6,-.3);ball(.165,parts.body,1.02,.68,1.5).position.set(0,.57,-.08);ball(.155,parts.body,1.08,.72,.85).position.set(0,.55,.17)
    for(const s of[1,-1]){const hip=V(s*.1,.55,.2),kn=V(s*.23,.5,.62),ft=V(s*.27,.07,.56);put(bone(.088,.066,parts.body),hip,kn);ball(.068,parts.body).position.copy(kn);put(bone(.062,.042,parts.body),kn,ft);const f=ball(.05,parts.body,1,.7,2);f.position.set(s*.27,.045,.62)}
  }
  const arm=[1,-1].map(s=>({s,sh:ball(.088,parts.front),el:ball(.05,parts.body),ha:ball(.045,parts.body,1.1,1,1),u:bone(.07,.055,parts.tri),f:bone(.052,.036,parts.body)}))
  const MB=barbell();MB.scale.set(.86,1,1);M.add(MB);let mp=[]
  const setPressPlates=kg=>{mp.forEach(o=>MB.remove(o));mp=[];let x=.674;for(const k of platesFor(kg)){const t=P[k][1];for(const s of[1,-1]){const g=plate(k,s);g.position.x=s*(x+t/2);MB.add(g);mp.push(g)}x+=t+.0015}wake()}
  // отметка высоты, где встаёт штанга
  const line=new T.Mesh(new T.PlaneGeometry(4.2,.009),new T.MeshBasicMaterial({color:OR,transparent:true,opacity:0,side:2}));M.add(line)
  const glow=new T.PointLight(OR,0,3,1.4);M.add(glow)
  const H0=.79,H1=1.17,Hs={bottom:.13,middle:.46,top:.8,unknown:2};let weak='unknown',pt=0
  function drawPress(dt,t){
    pt+=dt;busy=1;const c=3.4,k=still?.62:(pt%c)/c,h=Hs[weak];let y,stall=0
    if(h>1){y=k<.36?1-ease(k/.36):k<.42?0:k<.86?ease((k-.42)/.44):1}
    else{y=k<.3?1-ease(k/.3):k<.35?0:k<.47?h*ease((k-.35)/.12):k<.8?(stall=Math.min(1,(k-.47)/.05,(.8-k)/.05),h+Math.sin(k*20)*.008):k<.9?h*(1-ease((k-.8)/.1)*.0)+ (1-h)*ease((k-.8)/.1):1}
    const by=lerp(H0,H1,y),bz=lerp(-.17,-.3,y),j=stall*(still?0:Math.sin(t*46)*.0035)
    MB.position.set(0,by+j,bz);MB.rotation.z=j*1.6
    for(const a of arm){const sh=V(a.s*.205,.625,-.34),ha=V(a.s*.36,by+j-.012,bz),d=ha.clone().sub(sh),l=Math.min(.575,d.length()),L1=.3,L2=.28,c1=(L1*L1+l*l-L2*L2)/(2*L1*l),dir=d.normalize(),pole=V(a.s*.9,-.75,.35);pole.addScaledVector(dir,-pole.dot(dir)).normalize()
      const el=sh.clone().addScaledVector(dir,L1*c1).addScaledVector(pole,L1*Math.sqrt(Math.max(0,1-c1*c1)))
      a.sh.position.copy(sh);a.el.position.copy(el);a.ha.position.copy(ha);put(a.u,sh,el);put(a.f,el,ha)}
    const lit={bottom:'chest',middle:'front',top:'tri'}[weak],pulse=.75+.25*Math.sin(t*5)
    for(const n of['chest','front','tri'])parts[n].emissiveIntensity=lerp(parts[n].emissiveIntensity,n==lit?pulse*(.5+.5*stall):0,Math.min(1,dt*8))
    line.position.set(0,lerp(H0,H1,Math.min(1,h)),bz-.02);line.material.opacity=lerp(line.material.opacity,h>1?0:.25+.7*stall,Math.min(1,dt*10));glow.position.set(0,by,bz+.15);glow.intensity=stall*3.2*pulse}

  /* ---------- сто человек ---------- */
  const C=new T.Group();S.add(C);const N=100
  
  const fig=()=>{
    const h=new T.SphereGeometry(.108,20,16);h.scale(.9,1.14,1.02);h.translate(0,1.67,.015)
    const prof=[[.001,.86],[.125,.88],[.15,.95],[.138,1.06],[.15,1.16],[.186,1.3],[.2,1.39],[.178,1.46],[.1,1.505],[.062,1.53],[.055,1.6]].map(p=>new T.Vector2(p[0],p[1]))
    const c=new T.LatheGeometry(prof,28);c.scale(1.06,1,.66)
    const seg=(ra,rb,a,b)=>{const A=V(...a),B=V(...b),d=B.clone().sub(A),g=new T.CylinderGeometry(rb,ra,d.length(),16,1);g.applyQuaternion(new T.Quaternion().setFromUnitVectors(V(0,1,0),d.clone().normalize()));const m=A.add(B).multiplyScalar(.5);g.translate(m.x,m.y,m.z);return g},bl=(ra,p,sx=1,sy=1,sz=1)=>{const g=new T.SphereGeometry(ra,16,12);g.scale(sx,sy,sz);g.translate(...p);return g}
    const L=[h,c,bl(.132,[0,.89,0],1.06,.7,.72)];for(const s of[1,-1]){L.push(bl(.082,[s*.222,1.405,0],1,1.08,1),seg(.07,.052,[s*.232,1.39,0],[s*.29,1.13,-.01]),bl(.054,[s*.29,1.13,-.01]),seg(.052,.036,[s*.29,1.13,-.01],[s*.285,.88,.07]),bl(.043,[s*.284,.85,.078],.8,1.25,1),
      seg(.1,.068,[s*.09,.9,0],[s*.13,.5,.01]),bl(.069,[s*.13,.5,.01]),seg(.069,.042,[s*.13,.5,.01],[s*.15,.09,-.01]),bl(.05,[s*.155,.045,.04],.95,.8,2))}
    return merge(L)}
  const fg=fig(),fm=std('#ffffff',.3,.5);fm.onBeforeCompile=s=>{s.fragmentShader=s.fragmentShader.replace('#include <emissivemap_fragment>','#include <emissivemap_fragment>\n totalEmissiveRadiance+=vColor*vColor*vColor*.34;')}
  const crowd=new T.InstancedMesh(fg,fm,N);C.add(crowd)
  const you=new T.Mesh(fg,new T.MeshPhysicalMaterial({color:'#f4e8da',roughness:.42,clearcoat:.5,emissive:'#fff0dc',emissiveIntensity:.1}));C.add(you)
  const spot=new T.PointLight('#fff0dc',0,4,1.2);C.add(spot)
  const cc=[new T.Color('#2a2426'),new T.Color(OR)],m4=new T.Matrix4(),qq=new T.Quaternion(),lit=new Float32Array(N);let pct=0,yx=0,wide=1
  const at=i=>{const col=Math.floor(i/10),row=i%10;return[(col-4.5)*.74+(row%2?.12:-.12),-row*.92]}
  function drawCrowd(dt,t){
    const tmp=new T.Color();for(let i=0;i<N;i++){const w=i<pct?1:0,d=w-lit[i];if(Math.abs(d)>.002){lit[i]+=d*Math.min(1,dt*(6+(i*7%5)));busy=1}else lit[i]=w
      const[x,z]=at(i),s=.94+((i*37)%13)/100,j=lit[i]*(1-lit[i])*.5;m4.compose(V(x,j,z),qq,V(s,s,s));crowd.setMatrixAt(i,m4);crowd.setColorAt(i,tmp.copy(cc[0]).lerp(cc[1],lit[i]))}
    crowd.instanceMatrix.needsUpdate=true;crowd.instanceColor.needsUpdate=true
    const tx=(pct/10-5)*.74;if(Math.abs(tx-yx)>.002){yx+=(tx-yx)*Math.min(1,dt*7);busy=1}
    const sx=you.scale.x+(wide-you.scale.x)*Math.min(1,dt*7);if(Math.abs(wide-you.scale.x)>.002)busy=1;you.scale.set(sx,1.04,sx);you.position.set(yx,0,1.15);spot.position.set(yx,2.6,2);spot.intensity=3*C.scale.x}

  /* ---------- стопки блинов ---------- */
  const K=new T.Group();S.add(K);const MAX=220
  const flat=plateGeo(10).clone();flat.rotateZ(Math.PI/2);const ring=new T.TorusGeometry(.152,.0036,8,64);ring.rotateX(Math.PI/2);ring.translate(0,.0174,0)
  const ps=new T.InstancedMesh(flat,rub,MAX),rs=new T.InstancedMesh(ring,ora,MAX);for(const o of[ps,rs,crowd])o.frustumCulled=false;K.add(ps,rs)
  const base=new T.InstancedMesh(new T.TorusGeometry(.17,.004,8,64).rotateX(Math.PI/2),new T.MeshBasicMaterial({color:'#6b625e'}),8);K.add(base)
  const it=[];let cols=[]
  const setStacks=(list)=>{const n=list.length,gap=n>4?.375:.42;cols=list.map((c,i)=>({...c,x:(i-(n-1)/2)*gap}))
    cols.forEach((c,i)=>{for(let j=0;j<Math.max(c.n,...it.filter(o=>o.c==i).map(o=>o.j+1),0);j++){let o=it.find(o=>o.c==i&&o.j==j);if(!o){if(j>=c.n)continue;o={c:i,j,y:j*.035+1.5+j*.03,v:0};it.push(o)}o.live=j<c.n;o.x=c.x}})
    it.forEach(o=>{if(o.c>=n)o.live=false});wake()}
  // настоящие блины стопкой: столько лишнего
  const Q=new T.Group();S.add(Q);let pile=[]
  const setPile=kg=>{const want=pileFor(kg);let i=0;const alive=pile.filter(p=>p.live);while(i<alive.length&&i<want.length&&alive[i].kg==want[i])i++
    alive.slice(i).forEach(p=>{p.live=false;p.v=0});let y=0;const keep=alive.slice(0,i);keep.forEach(p=>y+=P[p.kg][1]+.002)
    want.slice(i).forEach((k,j)=>{const g=plate(k,1);const w=new T.Group();g.rotation.x=0;w.add(g);w.rotation.z=Math.PI/2;w.rotation.y=.5+(j*2.1);const t=P[k][1];Q.add(w);pile.push({kg:k,o:w,to:y+t/2,y:y+1.3+j*.22,live:true,hit:0});y+=t+.002});wake()}
  function drawStacks(dt){
    let n=0;for(let i=it.length-1;i>=0;i--){const o=it[i],to=o.live?o.j*.0355:2.2;const d=to-o.y;if(Math.abs(d)>.0008){o.y+=d*Math.min(1,dt*(o.live?11:4));busy=1}else o.y=to
      if(!o.live&&o.y>1.7){it.splice(i,1);continue}
      const s=o.live?1:cl((1.7-o.y)/1.2);m4.compose(V(o.x,o.y+.018,0),qq,V(s,1,s));ps.setMatrixAt(n,m4);rs.setMatrixAt(n,m4);n++}
    ps.count=rs.count=n;ps.instanceMatrix.needsUpdate=rs.instanceMatrix.needsUpdate=true
    cols.forEach((c,i)=>{m4.compose(V(c.x,.002,0),qq,V(1,1,1));base.setMatrixAt(i,m4)});base.count=cols.length;base.instanceMatrix.needsUpdate=true}
  function drawPile(dt){pile=pile.filter(p=>{const to=p.live?p.to:2.4,d=to-p.y;if(Math.abs(d)>.0008){p.y+=d*Math.min(1,dt*(p.live?12:3.5));busy=1}else p.y=to
      if(p.live&&!p.hit&&Math.abs(d)<.012){p.hit=1;shake=Math.min(1,shake+.3);api.onhit?.(p.kg)}
      if(!p.live&&p.y>1.9){Q.remove(p.o);return false}p.o.position.y=p.y;return true})}

  /* ---------- камера и смена сцен ---------- */
  const modes={bar:B,press:M,crowd:C,stacks:K,pile:Q},w={};for(const k in modes){w[k]=0;modes[k].visible=false}
  let off=false,mode='bar',W=0,H=0,raf=0,seen=true,last=0;const cp=V(2.25,.42,1.72),ct=V(.69,-.004,0);let fov=22,first=true
  const shots={bar:a=>({p:[2.25,.42+a*.06,1.72+a*.55],t:[.69-a*.4,-.004,0],f:22}),press:a=>({p:[2.5,1.62,2.75],t:[.02,.68+a*-.02,-.02],f:a>.5?24:27}),
    crowd:a=>({p:[0,3.15,9.6-a*1.2],t:[0,.72,-2.3],f:a>.5?30:33}),stacks:a=>({p:[0,1.2,3.6],t:[0,cols.length>4?.24:.2,0],f:fit(cols.length>4?1.4:.9,3.55)}),
    pile:()=>{const l=pile.filter(p=>p.live),R=Math.max(.07,...l.map(p=>P[p.kg][0])),h=l.reduce((q,p)=>q+P[p.kg][1],0);return{p:[.75,.95,1.35],t:[0,.03+h/2,0],f:lerp(fit(Math.max(R*1.35,h*1.6),1.76),22,.3)}}}
  const fit=(half,d)=>Math.max(9,Math.min(44,2*Math.atan(half/(d*Math.min(1.6,W/H||1)))*57.3))
  const live=new Map()
  const api={mode(m){if(m==mode&&!first)return;mode=m;if(m=='press')pt=0;tags.innerHTML='';live.clear();wake()},
    bar:setBar,press(kg,wk){setPressPlates(kg);if(wk!=weak){weak=wk;pt=.9}wake()},crowd(p,wd=1){pct=p;wide=wd;wake()},stacks:setStacks,pile:setPile,
    // подписи поверх сцены: [ключ, текст, x, y, z, класс]
    tags(list){const keep=new Set(list.map(l=>l[0]));for(const[k,v]of live)if(!keep.has(k)){v.el.remove();live.delete(k)}
      for(const[k,tx,x,y,z,c]of list){let v=live.get(k);if(!v){v={el:document.createElement('span')};tags.append(v.el);live.set(k,v)}if(v.tx!=tx){v.el.innerHTML=tx;v.tx=tx}v.el.className=c||'';v.p=V(x,y,z)}wake()},
    pause(v){off=v;if(!v){last=performance.now();wake()}},
    lift(n=1,d=1.5){return new Promise(ok=>{if(still||mode!='bar'){ok();return}if(lift){lift.ok?.()}lift={t:0,n,d,i:-1,ok};wake()})},stop(){if(lift){lift.ok?.();lift=null}},
    size(){const b=canvas.getBoundingClientRect();if(!b.width)return;W=b.width;H=b.height;r.setPixelRatio(Math.min(2,devicePixelRatio||1));r.setSize(W,H,false);wake()},
    settle(){for(let i=0;i<60;i++)draw(.07)},info:()=>r.info.render}
  function draw(dt){
    busy=0;const t=performance.now()/1000
    for(const k in modes){const to=k==mode?1:0;if(first)w[k]=to;const d=to-w[k];if(Math.abs(d)>.004){w[k]+=d*Math.min(1,dt*(to?7:13));busy=1}else w[k]=to
      const g=modes[k],q=w[k];g.visible=q>.02;g.scale.setScalar(.7+.3*q);g.position.y=(q-1)*.9}
    if(B.visible)drawBar(dt,t);if(M.visible)drawPress(dt,t);if(C.visible)drawCrowd(dt,t);if(K.visible)drawStacks(dt);if(Q.visible){drawPile(dt);shake*=Math.exp(-dt*9)}
    const a=cl((W/H-1)/1.2),s=shots[mode](a),e=first?1:Math.min(1,dt*5),sw=still?0:Math.sin(t*.45)*.05
    const tp=V(...s.p),tt=V(...s.t);if(cp.distanceTo(tp)>.004||Math.abs(fov-s.f)>.02)busy=1;cp.lerp(tp,e);ct.lerp(tt,e);fov=lerp(fov,s.f,e);first=false
    cam.position.set(cp.x+sw*(mode=='bar'?1.2:cp.z*.35),cp.y,cp.z);cam.fov=fov;cam.aspect=W/H||1;const sh={stacks:.17,pile:.17,crowd:.12,bar:.1}[mode]||0;W&&H&&(W<700?cam.setViewOffset(W,H,0,-sh*H*cl((340-H)/110),W,H):cam.clearViewOffset());cam.updateProjectionMatrix();cam.lookAt(ct);rim.intensity=mode=='bar'?5:2.5
    r.render(S,cam)
    for(const[k,v]of live){const p=v.p.clone();if(k=='you')p.x=yx;p.project(cam);v.el.style.transform=`translate(-50%,-50%) translate(${((p.x+1)/2*W).toFixed(1)}px,${((1-p.y)/2*H).toFixed(1)}px)`;v.el.style.opacity=w[mode]>.8?1:0}}
  function loop(n){raf=0;const dt=Math.min(.05,(n-last)/1000||.016);last=n;draw(dt);if(seen&&!off&&(busy||!still))raf=requestAnimationFrame(loop)}
  function wake(){if(!raf&&seen&&!off){last=performance.now();raf=requestAnimationFrame(loop)}}
  const io=new IntersectionObserver(e=>{seen=e[0].isIntersecting;wake()});io.observe(canvas)
  const ro=new ResizeObserver(()=>api.size());ro.observe(canvas);api.size();return api}
