'use strict';
// La bobine : accueil 3D de RaspyTV. Chaque rubrique est une pellicule, le film choisi s'arrête devant la lampe.
// WebGL2 sans bibliothèque. Pendant un mouvement le rendu est en 720p ; à l'arrêt il est refait une fois en
// pleine définition, puis plus rien ne tourne. Interface : start, setRows, setInfo, show, key, active.
window.Bobine=(()=>{
const $=s=>document.querySelector(s);
let host=null,stage=null,cv=null,gl=null,engine=null,visible=false,reduced=false,hooks={};
const mod=(a,n)=>((a%n)+n)%n, smooth=(a,b,x)=>{x=Math.min(1,Math.max(0,(x-a)/(b-a)));return x*x*(3-2*x)}, lerp=(a,b,t)=>a+(b-a)*t;
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
// Boutons de la DualShock 4, dessinés avec leurs vraies formes et couleurs.
const PAD={cross:['#8db9f0','<path d="M7.5 7.5l9 9M16.5 7.5l-9 9"/>'],circle:['#ff7d78','<circle cx="12" cy="12" r="5.4"/>'],triangle:['#54e0ac','<path d="M12 6.4l5.8 10H6.2z"/>'],square:['#eba0cf','<path d="M7.3 7.3h9.4v9.4H7.3z"/>']};
// Sans manette (souris ou téléphone), les mêmes commandes deviennent de vrais boutons à cliquer.
let pad=false;
const PLAY='<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4.5v15l12.500-7.500z" fill="currentColor"/></svg>';
const glyph=n=>`<svg class="pad" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="11.5" fill="#1b1817"/><g fill="none" stroke="${PAD[n][0]}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round">${PAD[n][1]}</g></svg>`;

// ---- état : les rubriques survivent à une remise en route du moteur graphique
let touched=false,rows=[],curId=null,cur=0,rowX=0,rowV=0,opened=false,push=0,pushV=0,mixv=1,from=null,to=null,power=1,glow=[1,.9,.8],detail=false,introDone=false;
const sway=0;
const wraps=r=>r.items.length>2, pick=(r,i)=>{const n=r.items.length;return wraps(r)?r.items[mod(i,n)]:r.items[i]||null};
const item=()=>{const r=rows[cur];return r?pick(r,r.sel):null};
const same=(a,b)=>a&&b&&a.key===b.key;
function setRows(next){
  const old=new Map(rows.map(r=>[r.id,r]));
  rows=next.filter(r=>r.items.length).map(n=>{const o=old.get(n.id),known=new Map((o?.items||[]).map(i=>[i.key,i]));
    const items=n.items.map(i=>{const k=known.get(i.key);if(!k)return{...i};known.delete(i.key);return Object.assign(k,i)});
    known.forEach(drop);
    const r={id:n.id,name:n.name,items,sel:0,x:0,v:0};
    if(o){const was=pick(o,o.sel),at=was?items.findIndex(i=>i.key===was.key):-1;r.sel=Math.max(0,at);r.x=r.sel+(at>=0?o.x-o.sel:0);r.v=o.v}
    return r});
  old.forEach((o,id)=>{if(!rows.some(r=>r.id===id))o.items.forEach(drop)});
  // Tant que personne n'a rien touché, on reste sur la première rubrique, même si les films arrivent après.
  if(!touched&&rows.length){curId=rows[0].id;cur=0;rowX=rowV=0}
  const at=rows.findIndex(r=>r.id===curId);if(at<0){cur=Math.min(cur,Math.max(0,rows.length-1))}else if(at!==cur){rowX+=at-cur;cur=at}
  curId=rows[cur]?.id??null;
  if(!introDone&&rows.length&&visible){introDone=true;if(!reduced)rows[cur].x=-3}
  label(true);wake();
}
function drop(it){if(engine){if(it.tex)gl.deleteTexture(it.tex);if(it.light)gl.deleteTexture(it.light)}it.tex=it.light=null;if(from===it)from=null}

// ---- textes
let titleTimer,shown=null;
function label(now){const it=item();clearTimeout(titleTimer);if(!host)return;const el=$('#bobine-title'),changed=!same(it,shown);
  if(changed)detail=false;
  const paint=()=>{shown=it;const h=el.querySelector('h1');h.textContent=it?it.name:'';h.className=it&&it.name.length>22?'long':'';
    el.querySelector('p').textContent=it?.overview||'';el.classList.toggle('detail',detail&&!!it?.overview);
    const second=it?.overview?(detail?'Masquer le résumé':'Résumé'):it?.alt||'';
    el.querySelector('.act').innerHTML=it?`<b role="button">${pad?glyph('cross'):it.kind==='film'||it.kind==='game'?PLAY:''}${esc(it.action)}</b>${second?`<span class="second" role="button">${pad?glyph('triangle'):''}${esc(second)}</span>`:''}<span class="meta">${esc([it.sub,it.progress?`vu à ${Math.round(it.progress)} %`:''].filter(Boolean).join(', '))}</span>`:'';
    el.style.opacity=1};
  if(now||!changed)paint();else{el.classList.remove('in');el.style.opacity=0;titleTimer=setTimeout(()=>{paint();void el.offsetWidth;el.classList.add('in')},170)}
  $('#bobine-rows').innerHTML=rows.map((r,i)=>`<div data-row="${i}" class="${i===cur?'on':''}">${esc(r.name)}</div>`).join('');
  if(it&&it!==to){from=mixv>.5?to:from;to=it;mixv=0}}
function setInfo({date='',time='',weather='',alert=''}){if(!host)return;$('#bobine-date').textContent=[weather,date].filter(Boolean).join('   ');$('#bobine-clock').textContent=time;$('#bobine-alert').textContent=alert}

// ---- commandes : renvoie true si la touche a servi
function key(k){if(!visible||!rows.length)return false;touched=true;if(opened)return true;const r=rows[cur],n=r.items.length;let moved=false;
  if(k==='ArrowRight'){if(wraps(r)||r.sel<n-1){r.sel++;moved=true}}
  else if(k==='ArrowLeft'){if(wraps(r)||r.sel>0){r.sel--;moved=true}}
  else if(k==='ArrowDown'){if(cur<rows.length-1){cur++;moved=true}}
  else if(k==='ArrowUp'){if(cur>0){cur--;moved=true}}
  else if(k==='Enter'){open();return true}
  else if(k==='Context'){const it=item();if(it?.overview){detail=!detail;label(true);hooks.sound?.()}else it?.onAlt?.();return true}
  else if(k==='Back'){if(detail){detail=false;label(true);return true}return false}
  else return false;
  if(moved){curId=rows[cur].id;hooks.sound?.();label();wake()}return true}
async function open(){const it=item();if(!it)return;if(!it.zoom){it.run();return}
  opened=true;host.classList.add('open');wake();
  try{await new Promise(done=>setTimeout(done,reduced?0:420));await it.run()}catch(e){hooks.error?.(e)}
  // Le service s'affiche par-dessus : l'accueil se remet en place derrière lui.
  setTimeout(settle,1400)}
function settle(){opened=false;host?.classList.remove('open');wake()}

const TQ=.75, TW=1024, TH=736, W=4, H=W*TH/TW, IMG={x:20,y:88,w:984,h:560};
const SEG=24, U0=-11, U1=4, STEP=1/64, N=Math.round((U1-U0)/STEP)+1;

// ---- images : développées à la demande autour du film choisi, les plus anciennes sont libérées
let queue=[],busy=0,stamp=0,blank=null;const LIMIT=40;
function want(it,rank){it.used=stamp;if(it.tex||it.loading||it.failedAt>performance.now()-30000)return;it.rank=rank;if(!queue.includes(it))queue.push(it)}
function pump(){while(busy<2&&queue.length){queue.sort((a,b)=>a.rank-b.rank);const it=queue.shift();if(it.tex||it.loading)continue;busy++;it.loading=true;
    const mine=engine;develop(it).catch(()=>{it.failedAt=performance.now()}).finally(()=>{it.loading=false;busy--;if(mine===engine&&visible)wake()})}
  queue=[]}
function trim(){const all=rows.flatMap(r=>r.items).filter(i=>i.tex);if(all.length<=LIMIT)return;all.sort((a,b)=>a.used-b.used);for(const it of all.slice(0,all.length-LIMIT))if(it.used!==stamp&&it!==to&&it!==from)drop(it)}
const loadImage=src=>new Promise((ok,no)=>{const i=new Image();i.crossOrigin='anonymous';i.decoding='async';i.onload=()=>ok(i);i.onerror=no;i.src=src});
async function picture(it){if(!it.src)return null;try{
    // Jellyfin autorise la lecture des pixels ; le suffixe évite une copie en cache faite sans cette autorisation.
    if(it.direct)return await loadImage(it.src+(it.src.includes('?')?'&':'?')+'bobine=1');
    const data=await hooks.imageData?.(it.src);return data?await loadImage(data):null}catch{return null}}
function rasterise(it,pic){
  const c=document.createElement('canvas');c.width=TW*TQ;c.height=TH*TQ;const x=c.getContext('2d',{willReadFrequently:true});x.scale(TQ,TQ);
  x.fillStyle='#0d0907';x.fillRect(0,0,TW,TH);
  const pw=pic?(pic.naturalWidth||256):0,ph=pic?(pic.naturalHeight||256):0;
  if(it.kind==='app'||(it.kind==='game'&&!pic)){const col=it.color||'#33261a';x.fillStyle=`color-mix(in oklab,${col} 24%,#0b0806)`;x.fillRect(IMG.x,IMG.y,IMG.w,IMG.h);
    const g=x.createRadialGradient(512,368,30,512,368,560);g.addColorStop(0,`color-mix(in oklab,${col} 34%,transparent)`);g.addColorStop(1,'transparent');x.fillStyle=g;x.fillRect(IMG.x,IMG.y,IMG.w,IMG.h);
    if(pic){const s=240/Math.max(pw,ph);x.imageSmoothingQuality='high';x.drawImage(pic,512-pw*s/2,368-ph*s/2,pw*s,ph*s)}
    else{x.fillStyle='#fff3df';x.font=it.mark?'500 220px Archivo':'800 84px Archivo';x.textAlign='center';x.textBaseline='middle';x.fillText(it.mark||it.name,512,376,880);x.textAlign='left'}}
  else if(pic){const cover=(sx)=>{const s=Math.max(IMG.w/pw,IMG.h/ph)*sx,w=IMG.w/s,h=IMG.h/s;x.drawImage(pic,(pw-w)/2,(ph-h)*(it.kind==='game'?.28:.5),w,h,IMG.x,IMG.y,IMG.w,IMG.h)};
    if(ph>pw){cover(1);x.fillStyle='rgba(8,5,3,.72)';x.fillRect(IMG.x,IMG.y,IMG.w,IMG.h);const s=IMG.h/ph;x.drawImage(pic,512-pw*s/2,IMG.y,pw*s,IMG.h)}else cover(1)}
  else if(it.name){x.fillStyle='#241a12';x.fillRect(IMG.x,IMG.y,IMG.w,IMG.h);x.fillStyle='#fff3df';x.font='800 72px Archivo';x.textAlign='center';x.textBaseline='middle';x.fillText(it.name,512,368,900);x.textAlign='left'}
  x.fillStyle='#ffae3d';x.font='600 19px Archivo';x.textBaseline='middle';
  if(it.name){x.fillText(it.name.toUpperCase(),IMG.x+8,75,780);x.textAlign='right';x.fillText(it.count||'',TW-28,75);x.textAlign='left'}
  if(it.progress){x.fillStyle='#4a3115';x.fillRect(IMG.x,657,IMG.w,10);x.fillStyle='#ffae3d';x.fillRect(IMG.x,657,IMG.w*it.progress/100,10)}
  x.globalCompositeOperation='destination-out';x.fillStyle='#000';
  for(let i=0;i<16;i++)for(const y of[18,TH-18-38]){x.beginPath();x.roundRect(i*64+18,y,28,38,7);x.fill()}
  return c}
function upload(c){const t=gl.createTexture();gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,t);gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,true);
  gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA8,gl.RGBA,gl.UNSIGNED_BYTE,c);gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);for(const k of[gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T])gl.texParameteri(gl.TEXTURE_2D,k,gl.CLAMP_TO_EDGE);return t}
async function develop(it){
  const mine=engine,pic=await picture(it);if(mine!==engine)return;
  const c=rasterise(it,pic);await new Promise(done=>requestAnimationFrame(done));if(mine!==engine)return;
  // vignette floue : la lumière que ce film jette dans la salle
  const m=document.createElement('canvas');m.width=32;m.height=18;const y=m.getContext('2d',{willReadFrequently:true});y.filter='blur(1px)';y.drawImage(c,IMG.x*TQ,IMG.y*TQ,IMG.w*TQ,IMG.h*TQ,-1,-1,34,20);
  const px=y.getImageData(0,0,32,18).data;let r=0,g=0,b=0;for(let i=0;i<px.length;i+=4){r+=px[i];g+=px[i+1];b+=px[i+2]}const mx=Math.max(r,g,b,1);it.glow=[r/mx,g/mx,b/mx].map(v=>.25+.75*v);
  it.power=Math.min(1.9,.55/Math.max((r+g+b)/(3*576*255),.18));
  const l=gl.createTexture();gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,l);gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA8,gl.RGBA,gl.UNSIGNED_BYTE,m);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);for(const k of[gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T])gl.texParameteri(gl.TEXTURE_2D,k,gl.CLAMP_TO_EDGE);
  it.light=l;it.tex=upload(c)}

// ---- mouvement
function spring(o,x,v,target,w,dt){const d=o[x]-target,e=Math.exp(-w*dt),t=(o[v]+w*d)*dt;o[v]=(o[v]-w*t)*e;o[x]=target+(d+t)*e;return Math.abs(o[x]-target)+Math.abs(o[v])*.1}
const S={get rowX(){return rowX},set rowX(v){rowX=v},get rowV(){return rowV},set rowV(v){rowV=v},get push(){return push},set push(v){push=v},get pushV(){return pushV},set pushV(v){pushV=v}};

// ---- moteur graphique, reconstructible si la puce graphique perd son contexte
function buildEngine(){
// --- Trajectoire (abscisse en photogrammes, 0 = fenêtre de projection) ---
function buildPath(){
  const pos=new Float32Array(N*4), up=new Float32Array(N*4), zero=Math.round(-U0/STEP), ds=STEP*W;
  const put=(i,x,y,z,th,roll)=>{pos.set([x,y,z,0],i*4);
    // le roulis fait vriller le ruban autour de sa tangente
    const n=[-Math.sin(th),0,Math.cos(th)];up.set([n[0]*Math.sin(roll),Math.cos(roll),n[2]*Math.sin(roll),0],i*4)};
  let x=0,z=0,y=0;put(zero,0,0,0,0,0);
  for(let i=zero+1;i<N;i++){const u=(i-zero)*STEP;            // vers la droite : fonce sur le spectateur
    const th=1.28*smooth(.5,1.25,u);x+=Math.cos(th)*ds;z+=Math.sin(th)*ds;y+=.16*smooth(.5,1.6,u)*ds;put(i,x,y,z,th,-.5*smooth(.5,1.9,u))}
  x=z=y=0;let a=0;
  for(let i=zero-1;i>=0;i--){const u=(zero-i)*STEP;            // vers la gauche : s'enroule sur la bobine
    const r=1.95-.115*Math.max(0,u-1);const k=smooth(.5,.8,u)/r;
    a+=k*ds;x-=Math.cos(a)*ds;z-=Math.sin(a)*ds;put(i,x,y,z,a,0)}
  return{pos,up};
}
// --- Shaders ---
const VS=`#version 300 es
precision highp float;precision highp sampler2D;
layout(location=0)in vec2 p;uniform sampler2D path;uniform mat4 vp;uniform float at,wob;uniform vec3 off;uniform vec2 band;
out vec2 uv;out float u,dist,facing;
vec4 f(int r,float s){s=clamp(s,0.,${N-1}.);int i=int(s);return mix(texelFetch(path,ivec2(i,r),0),texelFetch(path,ivec2(min(i+1,${N-1}),r),0),fract(s));}
void main(){u=at+p.x-.5;float s=(u-(${U0}.))/${STEP};vec3 c=f(0,s).xyz,t=normalize(f(0,s+1.).xyz-f(0,s-1.).xyz),q=normalize(f(1,s).xyz);
 vec3 n=cross(t,q);c+=n*wob*sin(u*5.)*.10*smoothstep(.45,1.2,abs(u));
 float yy=mix(band.x,band.y,p.y);vec3 w=c+q*(yy-.5)*${H.toFixed(4)}+off;gl_Position=vp*vec4(w,1);dist=gl_Position.w;facing=dot(n,normalize(-vec3(vp[0][3],vp[1][3],vp[2][3])));
 uv=vec2(p.x,1.-yy);}`;
const mkFS=holes=>`#version 300 es
precision mediump float;in vec2 uv;in float u,dist,facing;uniform sampler2D tex;uniform float lit,focal,row;uniform vec3 glow;out vec4 o;
void main(){float b=clamp(abs(dist-focal)*.34-.35,0.,4.2);vec4 c=texture(tex,uv,b);${holes?'if(c.a<.4)discard;c.rgb/=c.a;':''}
 float gate=1.-smoothstep(.35,.75,abs(u));float fall=exp(-abs(u)*.33);
 vec2 e=abs(uv-vec2(.5,.5))-vec2(.4805,.3805);float inside=1.-smoothstep(-.004,.004,max(e.x,e.y));
 float l=mix(.10+.52*fall,1.12,gate*lit)*row;
 vec3 col=c.rgb*mix(.75+.25*gate,l,1.)*l/max(l,.001);
 // la matière : lumière de la lampe rasante sur l'acétate, plus forte dos à dos
 float sheen=pow(1.-abs(facing),3.)*.55*fall+.05*fall;
 col+=glow*sheen*row*(1.-gate*inside);
 float back=step(facing,0.);col=mix(col,col*.55+glow*row*(.035+.16*smoothstep(.45,0.,uv.y)*exp(-max(abs(u)-1.5,0.)*.16)),back);
 o=vec4(col,${holes?'smoothstep(.4,.7,c.a)':'1.'});}`;
const BV=`#version 300 es
in vec2 p;out vec2 v;void main(){v=p;gl_Position=vec4(p,.9999,1);}`;
// La lumière traverse l'image et file dans la salle : les couleurs du bord sont étirées en rayons.
const BF=`#version 300 es
precision highp float;in vec2 v;uniform sampler2D a,b;uniform float mixv,power,asp,zoom;uniform vec2 c,s;out vec4 o;
float h(vec2 x){return fract(sin(dot(x,vec2(12.9898,78.233)))*43758.5453);}
void main(){vec2 d=(v-c)*vec2(asp,1.);float r=length(d);vec2 dir=d/max(r,1e-4);
 float k=min(s.x*asp/max(abs(dir.x),1e-3),s.y/max(abs(dir.y),1e-3));float beyond=max(r-k,0.);
 vec2 hit=dir*min(r,k)*.93/vec2(asp,1.)/s;vec2 t=vec2(hit.x,-hit.y)*.5+.5;
 vec3 g=mix(texture(a,t).rgb,texture(b,t).rgb,mixv);g*=g;
 float ang=atan(dir.y,dir.x);float ray=.72+.28*sin(ang*23.+sin(ang*7.)*2.)*sin(ang*41.+1.3);
 vec3 col=g*(exp(-beyond*2.1)*.95*mix(1.,ray,smoothstep(0.,.5,beyond))+.05)*power;
 col*=1.-.55*smoothstep(.2,1.,-v.y);col+=(h(gl_FragCoord.xy)-.5)/170.;o=vec4(col,1);}`;
function prog(v,f){const p=gl.createProgram();for(const[t,s]of[[gl.VERTEX_SHADER,v],[gl.FRAGMENT_SHADER,f]]){const h=gl.createShader(t);gl.shaderSource(h,s);gl.compileShader(h);if(!gl.getShaderParameter(h,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(h));gl.attachShader(p,h)}
  gl.bindAttribLocation(p,0,'p');gl.linkProgram(p);const u={};for(let i=0;i<gl.getProgramParameter(p,gl.ACTIVE_UNIFORMS);i++){const n=gl.getActiveUniform(p,i).name;u[n]=gl.getUniformLocation(p,n)}return{p,u}}
const film=prog(VS,mkFS(true)), solid=prog(VS,mkFS(false)), room=prog(BV,BF);
// la lumière de la salle est floue par nature : calculée en petit, puis agrandie
const RW=320,RH=180,copy=prog(BV,`#version 300 es
precision mediump float;in vec2 v;uniform sampler2D a;out vec4 o;void main(){o=vec4(texture(a,v*.5+.5).rgb,1);}`);
const roomTex=gl.createTexture(),roomFb=gl.createFramebuffer();gl.bindTexture(gl.TEXTURE_2D,roomTex);gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA8,RW,RH,0,gl.RGBA,gl.UNSIGNED_BYTE,null);for(const[k,v]of[[gl.TEXTURE_MIN_FILTER,gl.LINEAR],[gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE],[gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE]])gl.texParameteri(gl.TEXTURE_2D,k,v);
gl.bindFramebuffer(gl.FRAMEBUFFER,roomFb);gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,roomTex,0);gl.bindFramebuffer(gl.FRAMEBUFFER,null);
const strip=[];for(let i=0;i<=SEG;i++)strip.push(i/SEG,0,i/SEG,1);
function vao(data){const v=gl.createVertexArray();gl.bindVertexArray(v);gl.bindBuffer(gl.ARRAY_BUFFER,gl.createBuffer());gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(data),gl.STATIC_DRAW);gl.enableVertexAttribArray(0);gl.vertexAttribPointer(0,2,gl.FLOAT,false,0,0);return v}
const ribbon=vao(strip), quad=vao([-1,-1,3,-1,-1,3]);
const pathTex=gl.createTexture();{const p=buildPath(),d=new Float32Array(N*8);d.set(p.pos);d.set(p.up,N*4);gl.bindTexture(gl.TEXTURE_2D,pathTex);gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA32F,N,2,0,gl.RGBA,gl.FLOAT,d);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.NEAREST);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.NEAREST);}

// --- Caméra ---
function persp(f,a,n,r){const t=1/Math.tan(f/2);return[t/a,0,0,0,0,t,0,0,0,0,(r+n)/(n-r),-1,0,0,2*r*n/(n-r),0]}
function mul(a,b){const o=new Float32Array(16);for(let c=0;c<4;c++)for(let r=0;r<4;r++)o[c*4+r]=a[r]*b[c*4]+a[4+r]*b[c*4+1]+a[8+r]*b[c*4+2]+a[12+r]*b[c*4+3];return o}
function look(e,t,roll){const n=v=>{const l=Math.hypot(...v);return v.map(q=>q/l)},X=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]],d=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
  const z=n([e[0]-t[0],e[1]-t[1],e[2]-t[2]]),x=n(X([Math.sin(roll),Math.cos(roll),0],z)),y=X(z,x);return[x[0],y[0],z[0],0,x[1],y[1],z[1],0,x[2],y[2],z[2],0,-d(x,e),-d(y,e),-d(z,e),1]}
const FOV=.62;
// Deux rendus : léger pendant le mouvement (Pi), Full HD lissé dès que l'image se pose.

const LW=1280,LH=720,lo={},hi={};
function targets(w,h){for(const o of[lo,hi]){for(const b of[o.c,o.d])if(b)gl.deleteRenderbuffer(b);if(o.t)gl.deleteTexture(o.t);if(!o.f)o.f=gl.createFramebuffer()}if(!hi.r)hi.r=gl.createFramebuffer();
  gl.activeTexture(gl.TEXTURE0);lo.t=gl.createTexture();gl.bindTexture(gl.TEXTURE_2D,lo.t);gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA8,LW,LH,0,gl.RGBA,gl.UNSIGNED_BYTE,null);for(const k of[gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T])gl.texParameteri(gl.TEXTURE_2D,k,gl.CLAMP_TO_EDGE);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
  lo.d=gl.createRenderbuffer();gl.bindRenderbuffer(gl.RENDERBUFFER,lo.d);gl.renderbufferStorage(gl.RENDERBUFFER,gl.DEPTH_COMPONENT16,LW,LH);
  gl.bindFramebuffer(gl.FRAMEBUFFER,lo.f);gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,lo.t,0);gl.framebufferRenderbuffer(gl.FRAMEBUFFER,gl.DEPTH_ATTACHMENT,gl.RENDERBUFFER,lo.d);
  hi.t=gl.createTexture();gl.bindTexture(gl.TEXTURE_2D,hi.t);gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA8,w,h,0,gl.RGBA,gl.UNSIGNED_BYTE,null);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);for(const k of[gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T])gl.texParameteri(gl.TEXTURE_2D,k,gl.CLAMP_TO_EDGE);
  gl.bindFramebuffer(gl.FRAMEBUFFER,hi.r);gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,hi.t,0);
  hi.c=gl.createRenderbuffer();gl.bindRenderbuffer(gl.RENDERBUFFER,hi.c);gl.renderbufferStorageMultisample(gl.RENDERBUFFER,4,gl.RGBA8,w,h);
  hi.d=gl.createRenderbuffer();gl.bindRenderbuffer(gl.RENDERBUFFER,hi.d);gl.renderbufferStorageMultisample(gl.RENDERBUFFER,4,gl.DEPTH_COMPONENT16,w,h);
  gl.bindFramebuffer(gl.FRAMEBUFFER,hi.f);gl.framebufferRenderbuffer(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.RENDERBUFFER,hi.c);gl.framebufferRenderbuffer(gl.FRAMEBUFFER,gl.DEPTH_ATTACHMENT,gl.RENDERBUFFER,hi.d)}
function draw(fine){
  const w=Math.round(stage.clientWidth*1),h=Math.round(w*9/16);if(cv.width!==w){cv.width=w;cv.height=h;targets(w,h)}
  const p=push,sx=Math.sin(sway*.35)*(1-p),sy=Math.sin(sway*.27+1)*(1-p);
  // plein cadre : distance à laquelle l'image remplit exactement l'écran
  const full=(W*IMG.w/TW*9/16/2)/Math.tan(FOV/2)*.985;
  const eye=[lerp(-1.9+sx*.16,0,p),lerp(2.5+sy*.10,0,p),lerp(7.9,full,p)],tgt=[lerp(-.72,0,p),lerp(-.5,0,p),0];
  const vp=mul(persp(FOV,16/9,.2,60),look(eye,tgt,lerp(-.045,0,p)));
  const pr=(x,y,z)=>{const q=[0,1,3].map(r=>vp[r]*x+vp[4+r]*y+vp[8+r]*z+vp[12+r]);return[q[0]/q[2],q[1]/q[2]]},c=pr(0,0,0),e=pr(W/2,0,0),t=pr(0,H*.38,0);
  gl.bindFramebuffer(gl.FRAMEBUFFER,roomFb);gl.viewport(0,0,RW,RH);gl.disable(gl.DEPTH_TEST);gl.disable(gl.SAMPLE_ALPHA_TO_COVERAGE);gl.useProgram(room.p);gl.bindVertexArray(quad);
  gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,(from&&from.light)||(to&&to.light)||null);gl.activeTexture(gl.TEXTURE1);gl.bindTexture(gl.TEXTURE_2D,(to&&to.light)||null);
  const m=smooth(0,1,mixv);power=lerp((from&&from.power)||0,(to&&to.power)||0,m);glow=[0,1,2].map(i=>lerp((from&&from.glow||[0,0,0])[i],(to&&to.glow||[0,0,0])[i],m));
  gl.uniform1i(room.u.a,0);gl.uniform1i(room.u.b,1);gl.uniform1f(room.u.mixv,m);gl.uniform1f(room.u.power,power*(1-p));gl.uniform1f(room.u.asp,16/9);gl.uniform2f(room.u.c,c[0],c[1]);gl.uniform2f(room.u.s,Math.abs(e[0]-c[0]),Math.abs(t[1]-c[1]));gl.drawArrays(gl.TRIANGLES,0,3);
  const o2=fine?hi:lo;gl.bindFramebuffer(gl.FRAMEBUFFER,o2.f);gl.viewport(0,0,fine?w:LW,fine?h:LH);gl.clearColor(0,0,0,1);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
  gl.enable(gl.DEPTH_TEST);gl.depthFunc(gl.LEQUAL);
  const order=[];rows.map((r,i)=>[r,i-rowX]).filter(q=>Math.abs(q[1])<1.7).sort((a,b)=>Math.abs(a[1])-Math.abs(b[1])).forEach(([r,d])=>{
    const near=1-smooth(0,1,Math.abs(d)),dim=lerp(.26,1,near)*(1-p*(1-near));if(dim<.01)return;
    const lo=near>.05?U0:Math.max(U0,-5),a=Math.ceil(r.x+lo+.5),b=Math.floor(r.x+U1-.5),list=[];for(let i=a;i<=b;i++)list.push(i);list.sort((m,n)=>Math.abs(m-r.x)-Math.abs(n-r.x));
    for(const i of list){const at=i-r.x;if(at>=2.6)continue;const it=at<-3.6?null:pick(r,i);if(it)want(it,Math.abs(d)*3+Math.abs(at));order.push({tex:it&&it.tex||blank,at,d,dim,lit:near*(1-Math.min(1,Math.abs(r.v)*.12)),wob:Math.max(-1,Math.min(1,r.v*.16))})}});
  const pass=(g,bands)=>{gl.useProgram(g.p);gl.bindVertexArray(ribbon);gl.uniformMatrix4fv(g.u.vp,false,vp);gl.uniform1i(g.u.path,1);gl.uniform1i(g.u.tex,0);gl.uniform1f(g.u.focal,eye[2]);gl.uniform3fv(g.u.glow,glow);
    gl.activeTexture(gl.TEXTURE1);gl.bindTexture(gl.TEXTURE_2D,pathTex);gl.activeTexture(gl.TEXTURE0);
    for(const o of order){const inner=o.at<-3.4;           // les tours intérieurs ne dépassent que par le haut
      gl.bindTexture(gl.TEXTURE_2D,o.tex);gl.uniform1f(g.u.at,o.at);gl.uniform3f(g.u.off,o.d*-.5,-o.d*3.7,-Math.abs(o.d)*1.6);gl.uniform1f(g.u.row,o.dim);gl.uniform1f(g.u.lit,o.lit);gl.uniform1f(g.u.wob,o.wob);
      for(const b of bands){if(inner&&b[0]<.5&&!b[2])continue;gl.uniform2f(g.u.band,inner?Math.max(b[0],.62):b[0],b[1]);gl.drawArrays(gl.TRIANGLE_STRIP,0,(SEG+1)*2)}}};
  const E=.09;gl.disable(gl.SAMPLE_ALPHA_TO_COVERAGE);pass(solid,[[E,1-E,1]]);
  gl.disable(gl.DEPTH_TEST);gl.enable(gl.DEPTH_TEST);gl.activeTexture(gl.TEXTURE0);
  gl.bindVertexArray(quad);gl.useProgram(copy.p);gl.bindTexture(gl.TEXTURE_2D,roomTex);gl.uniform1i(copy.u.a,0);gl.drawArrays(gl.TRIANGLES,0,3);
  if(fine)gl.enable(gl.SAMPLE_ALPHA_TO_COVERAGE);pass(film,[[1-E,1],[0,E]]);gl.disable(gl.SAMPLE_ALPHA_TO_COVERAGE);
  gl.invalidateFramebuffer(gl.FRAMEBUFFER,[gl.DEPTH_ATTACHMENT]);
  if(fine){gl.bindFramebuffer(gl.READ_FRAMEBUFFER,hi.f);gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER,hi.r);gl.blitFramebuffer(0,0,w,h,0,0,w,h,gl.COLOR_BUFFER_BIT,gl.NEAREST)}
  {gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.viewport(0,0,w,h);gl.disable(gl.DEPTH_TEST);gl.activeTexture(gl.TEXTURE0);gl.bindVertexArray(quad);gl.useProgram(copy.p);gl.bindTexture(gl.TEXTURE_2D,o2.t);gl.uniform1i(copy.u.a,0);gl.drawArrays(gl.TRIANGLES,0,3)}
}
return{draw}}

let running=false,last=0,crisp;
function wake(){if(!visible||!engine)return;clearTimeout(crisp);if(!running){running=true;last=performance.now();requestAnimationFrame(tick)}}
function tick(t){if(!visible||!engine){running=false;return}
  const dt=Math.min(.05,Math.max(.001,(t-last)/1000));last=t;let live=0;stamp++;
  for(const r of rows)live+=spring(r,'x','v',r.sel,reduced?60:9.5,dt);
  live+=spring(S,'rowX','rowV',cur,reduced?60:7.5,dt);live+=spring(S,'push','pushV',opened?1:0,reduced?60:5,dt);
  if(mixv<1&&(!to||to.light||to.failedAt)){mixv=Math.min(1,mixv+dt*2.6);live+=1}
  engine.draw(false);pump();
  if(live>.0008)requestAnimationFrame(tick);
  else{running=false;crisp=setTimeout(()=>{if(!running&&visible&&engine){stamp++;engine.draw(true);trim();pump()}},280)}}

// ---- mise en route
function power3d(){
  const old=cv;cv=document.createElement('canvas');stage.prepend(cv);old?.remove();
  gl=cv.getContext('webgl2',{antialias:false,depth:false,alpha:false,powerPreference:'high-performance'});if(!gl)throw Error('WebGL2 indisponible');
  for(const it of rows.flatMap(r=>r.items)){it.tex=it.light=null;it.loading=false}
  engine=buildEngine();blank=upload(rasterise({},null));
  cv.addEventListener('webglcontextlost',e=>{e.preventDefault();if(e.target!==cv)return;engine=null;running=false;
    setTimeout(()=>{try{power3d();wake()}catch(error){hooks.fatal?.(error)}},1200)})}
async function start(options){hooks=options;host=$('#bobine');stage=$('#bobine-stage');
  await Promise.all(['600 19px Archivo','800 84px Archivo'].map(f=>document.fonts.load(f)));power3d();
  addEventListener('resize',wake);
  // Souris : clic sur une rubrique, un bouton ou un film ; molette, glisser et clic droit pour le reste.
  let idle,dragX=null,dragged=false,wheelAt=0;
  const stir=()=>{host.classList.add('mouse');clearTimeout(idle);idle=setTimeout(()=>host.classList.remove('mouse'),2600)};
  host.addEventListener('pointermove',e=>{if(!e.movementX&&!e.movementY)return;stir();if(dragX===null)return;
    const step=stage.clientWidth*.13,moved=e.clientX-dragX;if(Math.abs(moved)>step){dragged=true;dragX+=Math.sign(moved)*step;key(moved<0?'ArrowRight':'ArrowLeft')}});
  host.addEventListener('pointerdown',e=>{stir();dragged=false;dragX=e.button===0?e.clientX:null});
  addEventListener('pointerup',()=>{dragX=null});
  host.addEventListener('wheel',e=>{e.preventDefault();stir();const now=performance.now(),side=Math.abs(e.deltaX)>Math.abs(e.deltaY)||e.shiftKey,d=side?e.deltaX||e.deltaY:e.deltaY;
    if(Math.abs(d)<4||now-wheelAt<230)return;wheelAt=now;key(side?(d>0?'ArrowRight':'ArrowLeft'):(d>0?'ArrowDown':'ArrowUp'))},{passive:false});
  host.addEventListener('contextmenu',e=>{e.preventDefault();key('Context')});
  host.addEventListener('click',e=>{if(dragged){dragged=false;return}
    const r=e.target.closest('[data-row]');if(r){touched=true;cur=Number(r.dataset.row);curId=rows[cur].id;hooks.sound?.();label();wake();return}
    const k=e.target.closest('[data-key]');if(k)return key(k.dataset.key);
    if(e.target.closest('.panel-hint'))return hooks.panel?.();
    if(e.target.closest('.second'))return key('Context');if(e.target.closest('.act b'))return key('Enter');
    const b=stage.getBoundingClientRect(),x=(e.clientX-b.left)/b.width,y=(e.clientY-b.top)/b.height;if(y>.68||y<.08)return;key(x<.36?'ArrowLeft':x>.78?'ArrowRight':'Enter')})}
function setPad(on){on=!!on;if(on===pad&&host?.classList.contains(on?'has-pad':'no-pad'))return;pad=on;host?.classList.toggle('has-pad',on);host?.classList.toggle('no-pad',!on);label(true)}
function show(on){on=!!on&&!!engine;if(on===visible)return;visible=on;if(host)host.hidden=!on;if(on){if(!introDone&&rows.length){introDone=true;if(!reduced)rows[cur].x-=3}label(true);wake()}else{running=false;clearTimeout(crisp);if(opened)settle()}}
return{start,setPad,setRows,setInfo,show,key,wake,setReduced(v){reduced=!!v},active:()=>visible,ready:()=>!!engine,debug:()=>({cur,row:rows[cur]?.id,item:item()?.name,running,tex:rows.flatMap(r=>r.items).filter(i=>i.tex).length,opened,detail})};
})();
