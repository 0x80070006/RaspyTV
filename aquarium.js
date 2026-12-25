// Mode Aquarium : un fond marin calculé une fois en lancer de rayons (Blender), animé en direct.
// La pieuvre vit sa vie : elle se repose, explore, vient te voir, chasse quand elle a faim.
(() => {
'use strict';
const DIR='assets/aquarium/',TAU=Math.PI*2,{sin,cos,sqrt,abs,min,max,atan2,exp,hypot,floor,round,random}=Math;
const clamp=(x,a=0,b=1)=>x<a?a:x>b?b:x,mix=(a,b,t)=>a+(b-a)*t,sst=(a,b,x)=>{x=clamp((x-a)/(b-a));return x*x*(3-2*x)},rnd=(a,b)=>a+random()*(b-a),turn=a=>{a=(a+Math.PI)%TAU;return(a<0?a+TAU:a)-Math.PI};
// ---------------------------------------------------------------- shaders
const WATER=`
vec3 tone(vec3 c){c=min(c,1.);return mix(c,c*c*(3.-2.*c),.42);}
uniform float t,light;uniform sampler2D caus;uniform vec2 res;
vec3 fogc(vec2 uv){float v=uv.y;vec3 a=vec3(.030,.165,.255),b=vec3(.026,.150,.235),c=vec3(.012,.088,.152),d=vec3(.005,.046,.088),e=vec3(.003,.030,.060);
 vec3 f=v<.25?mix(a,b,v*4.):v<.5?mix(b,c,v*4.-1.):v<.75?mix(c,d,v*4.-2.):mix(d,e,v*4.-3.);float u=uv.x-.55;return f*(1.12-1.1*u*u);}
float caustic(vec3 p){vec2 q=p.xy+p.z*vec2(.52,-.44);float a=textureLod(caus,q*.150+vec2(t*.013,t*.008),1.).r,b=textureLod(caus,q.yx*.183+vec2(-t*.011,t*.014)+.37,1.).r;float k=min(a,b);return k*k*2.6+a*b*.9+k*.25;}
vec3 finish(vec3 c,float d,vec2 uv){c*=exp(-max(d-9.5,0.)*vec3(.045,.012,.008));c=mix(c,fogc(uv),1.-exp(-max(d-12.2,0.)*.10));vec2 q=uv-vec2(.5,.46);c*=1.-.62*clamp(q.x*q.x*1.9+q.y*q.y*1.35,0.,1.);c=pow(max(c,0.),vec3(1./2.2));return tone(c);}
`;
const RACINE=`vec3 root(vec3 c){c=sqrt(max(c,0.));return c*(1.115-.115*c);}
`;
const DEPTH=RACINE+`uniform sampler2D depthMap;float groundDepth(ivec2 p){vec2 h=texelFetch(depthMap,p,0).rg;return 9.+(h.r*65280.+h.g*255.)/65535.*18.;}
float hidden(float d){ivec2 s=textureSize(depthMap,0);vec2 uv=gl_FragCoord.xy/res;uv.y=1.-uv.y;float g=groundDepth(clamp(ivec2(uv*vec2(s)),ivec2(0),s-1));return smoothstep(.10,-.05,d-g-.05);}`;
const LIT=`
vec3 shade(vec3 al,vec3 N,vec3 V,vec3 P,float ao,float gloss,float soft){
 float up=N.z*.5+.5;vec3 sky=mix(vec3(.10,.115,.115),vec3(.40,.62,.72),up*up);
 vec3 L=normalize(vec3(-.18,-.34,1.));float nl=dot(N,L),w=clamp((nl+soft)/(1.+soft),0.,1.);
 float c=caustic(P);vec3 sun=vec3(1.22,1.12,.95)*(.62+c*.95)*w;
 vec3 sss=vec3(.42,.13,.07)*soft*(1.-w)*w*2.2;
 vec3 H=normalize(L+V);float s=pow(max(dot(N,H),0.),mix(9.,70.,gloss))*gloss,f=pow(1.-max(dot(N,V),0.),4.);
 return al*(sky*ao+sun*mix(ao,1.,.5)+sss)+(s*.55*(.5+c)+f*.10*gloss*up)*vec3(.75,.95,1.)*ao;}
`;
// Même éclairage, mais avec les reflets de l'eau calculés par sommet
const LITV=LIT.replace('float c=caustic(P);','float c=cav;');
const CAV=`uniform sampler2D caus;uniform float t;float caustic(vec3 p){vec2 q=p.xy+p.z*vec2(.52,-.44);float a=textureLod(caus,q*.150+vec2(t*.013,t*.008),1.3).r,b=textureLod(caus,q.yx*.183+vec2(-t*.011,t*.014)+.37,1.3).r;float k=min(a,b);return k*k*2.6+a*b*.9+k*.25;}
`;
const V=s=>'#version 300 es\nprecision highp float;precision highp int;precision highp sampler2D;\n'+s;
const PROJ=`vec4 proj(vec3 p){float w=p.y+12.;return vec4(p.x*2.,(p.z-3.)*3.5555556,(w-20.)*.0666*w,w);}
vec4 top(vec3 p){return vec4(p.x/10.,(p.y-3.)/6.,-p.z*.1,1.);}uniform int shadow;`;
const SHOUT=`uniform int shadow;`;
const VS_UP=V(`out vec2 uv;void main(){vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);uv=p;gl_Position=vec4(p*2.-1.,1,1);}`);
const VS_FULL=V(`out vec2 uv;void main(){vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);uv=vec2(p.x,1.-p.y);gl_Position=vec4(p*2.-1.,0,1);}`);
// Lumière, ombres et mouvement de l'eau : calculés en demi-résolution, puis appliqués au décor net.
const FS_LOW=V(`in vec2 uv;out vec4 o;uniform sampler2D caus;uniform float t;
void main(){vec2 a=vec2(sin(t*.62+uv.x*9.+uv.y*3.)+.5*sin(t*1.13+uv.x*21.),.12*sin(t*.8+uv.x*14.))*.25+.5;
 float q=(uv.x-.36)/(uv.y+.80);float r=textureLod(caus,vec2(q*.55+t*.0030,.21+t*.0016),3.2).r*textureLod(caus,vec2(q*1.13-t*.0042,.63+t*.001),2.6).r*2.3;r*=.75+.25*sin(q*7.+t*.2);
 o=vec4(a,r*smoothstep(1.,.0,uv.y),.5+.18*(sin(uv.y*150.+t*1.3+uv.x*20.)+sin(uv.x*34.-t*.9+uv.y*90.)+.6*sin(uv.x*71.+t*1.4)));}`);
const FS_LIGHT=V(`in vec2 uv;out vec4 o;uniform sampler2D info,shade,low;${WATER}
uniform sampler2D depthMap;
void main(){vec4 I=texture(info,uv);float sf=I.b;vec3 L=texture(low,vec2(uv.x,1.-uv.y)).rgb;vec3 a=vec3(0);float g=1.;
 if(sf>.5){float d=min(3.75/max((.5-uv.y)*.5625,.01),40.);vec2 P=vec2((uv.x-.5)*d,d-12.);a=pow(caustic(vec3(P*vec2(1.3,1.),0.)),2.)*vec3(.16,.26,.30)*smoothstep(.24,.02,uv.y);}
 else{vec2 of=(L.rg-.5)*.034*I.g;ivec2 ds=textureSize(depthMap,0);vec2 h=texelFetch(depthMap,ivec2(clamp(uv+of,.0005,.9995)*vec2(ds)),0).rg;float d=9.+(h.r*65280.+h.g*255.)/65535.*18.;
  if(d<25.){vec3 P=vec3((uv.x-.5)*d,d-12.,3.+(.5-uv.y)*.5625*d);float dp=2.95/max((uv.y-.5)*.5625,.02),dc=mix(dp,d,smoothstep(.45,.95,abs(d-dp)));float ca=caustic(vec3((uv.x-.5)*dc,dc-12.,3.+(.5-uv.y)*.5625*dc)),far=exp(-max(d-11.,0.)*.085);g=min(1.+(ca*1.55-.36)*(.22+.95*I.r)*far*far,2.1);
   if(P.z<2.6){vec2 su=vec2((P.x+10.)/20.,(P.y+3.)/12.);vec2 s0=textureLod(shade,su,1.3).rg;float s1=textureLod(shade,su,2.8).r;if(s1>.004){float z0=s0.g/max(s0.r,.01)*10.,below=smoothstep(-.02,.22,z0-P.z);
    vec2 s2=textureLod(shade,su,0.).rg;float cz=s2.g/max(s2.r,.01)*10.-P.z;g*=1.-.42*s2.r*smoothstep(.22,.03,cz)*smoothstep(-.10,.0,cz);g*=1.-below*(.50*s0.r*smoothstep(1.6,.1,z0-P.z)+.34*smoothstep(0.,.8,s1));}}}}
 a+=vec3(.11,.231,.275)*L.b*light;a=min(a,vec3(1.25));o=vec4(min(a*mix(vec3(.61,.67,.79),vec3(1.),light)*1.55*(1.-.4*a),1.),pow(max(g,0.),.4545)*.5*mix(.67,1.,light));}`);
// Décor : l'image de fond, le mouvement des plantes et de la surface, la lumière, l'étalonnage
const FS_COMP=V(`in vec2 uv;out vec4 o;uniform sampler2D back,lit,low;
void main(){vec4 l=texture(lit,uv),L=texture(low,uv);float I=texture(back,uv).a;vec2 k=vec2(max(I-.5,0.)*.068,I<.5?I*.024:0.);o=vec4(texture(back,uv+(L.rg-.50196)*k.x+(L.aa-.50196)*k.y).rgb*(l.a*2.)+l.rgb,1);}`);
// Au chargement : décor à la taille du canevas, avec dans l'alpha ce qui bouge (plantes > .5, surface < .5, reste 0)
const FS_BAKE=V(`in vec2 uv;out vec4 o;uniform sampler2D back,info;uniform vec3 tint;void main(){vec2 q=uv;vec4 I=texture(info,q);vec3 c=min(texture(back,q).rgb*tint,1.);c=c*(.58+c*(1.26-.84*c));vec2 p=gl_FragCoord.xy;c+=(fract(52.9829189*fract(dot(p,vec2(.06711056,.00583715))))-.5)*.0045;o=vec4(c,I.g>.012?.5+I.g*.5:q.y<.24&&I.b>.02?I.b*.49*clamp((.235-q.y)*5.,0.,1.):0.);}`);
// Bras : la ligne centrale vient d'une petite texture (56 points par bras)
const AIR=`uniform float light;out vec4 att;out vec3 air;vec3 fogc(vec2 uv){float v=uv.y;vec3 a=vec3(.030,.165,.255),b=vec3(.026,.150,.235),c=vec3(.012,.088,.152),d=vec3(.005,.046,.088),e=vec3(.003,.030,.060);
 vec3 f=v<.25?mix(a,b,v*4.):v<.5?mix(b,c,v*4.-1.):v<.75?mix(c,d,v*4.-2.):mix(d,e,v*4.-3.);float u=uv.x-.55;return f*(1.12-1.1*u*u);}
void water(vec4 g,float d){vec2 uv=g.xy/g.w*vec2(.5,-.5)+.5;float k=1.-exp(-max(d-12.2,0.)*.10);vec2 q=uv-vec2(.5,.46);float v=1.-.62*clamp(q.x*q.x*1.9+q.y*q.y*1.35,0.,1.);att=vec4(mix(vec3(.34,.42,.60),vec3(1.),light)*exp(-max(d-9.5,0.)*vec3(.045,.012,.008))*(1.-k)*v,1.);air=fogc(uv)*k*v;}
`;
const VS_ARM=V(`layout(location=0)in vec3 a;uniform sampler2D joints,shadeMap;${PROJ}${AIR}${CAV}uniform vec2 res;out vec3 P,N,T;out vec4 S;uniform vec3 crown,upv;out float D,cav,shd_,lat,rpx,aov;out vec3 zone;
vec3 gt_;
void main(){int k=int(a.x),i=int(a.y);vec4 p=texelFetch(joints,ivec2(i,k*2),0),n=texelFetch(joints,ivec2(i,k*2+1),0);
 vec3 q0=texelFetch(joints,ivec2(max(i-1,0),k*2),0).xyz,q1=texelFetch(joints,ivec2(min(i+1,55),k*2),0).xyz;T=normalize(q1-q0+vec3(1e-5));vec3 B=normalize(cross(T,n.xyz)),U=cross(B,T);
 float s=float(i)/55.,c=cos(a.z),d=sin(a.z);float flat_=1.-.16*max(-d,0.);
 N=normalize(B*c+U*d);vec3 of=B*c+U*d*flat_,sd=cross(T,normalize(vec3(0,-12,3)-p.xyz));float ln=length(sd);sd/=max(ln,.001);lat=dot(of,sd)*smoothstep(.12,.45,ln);{vec3 g=lat<0.?-sd:sd;float bu=dot(g,U);bu*=bu<0.?.86:1.;lat*=1.03/max(length(vec2(dot(g,B),bu)),.3);}P=p.xyz+of*p.w*1.03;if(shadow==0&&P.y<-1.5){P.y=-1.5;N=normalize(vec3(N.x*.35,-1.,N.z*.35+.2));}S=vec4(s,a.z,d,float(k));D=P.y+12.;rpx=p.w*res.x/D;shd_=0.;{vec2 s0=textureLod(shadeMap,vec2((P.x+10.)/20.,(P.y+3.)/12.),1.6).rg;shd_=smoothstep(.14,.55,s0.g/max(s0.r,.01)*10.-P.z)*s0.r;}cav=caustic(P);{float gd=smoothstep(.40,.0,P.y+1.5);cav=min(cav,1.15)*(1.-.65*smoothstep(.55,.0,P.y+1.5));vec3 cr=P-crown;float ch=dot(cr,upv);aov=(1.-.38*shd_)*mix(.55,1.,smoothstep(.05,.62,length(cr-upv*ch)+max(ch+.05,0.)*2.2));gt_=vec3(1.)-vec3(.14,.08,.01)*gd*max(-N.y,0.);}aov*=mix(.62,1.,smoothstep(-.95,.35,d));zone=vec3(smoothstep(-.55,.75,dot(N,upv)),smoothstep(-.12,-.62,d),smoothstep(.12,.3,s));gl_Position=shadow==1?top(P):proj(P);water(gl_Position,D);att.rgb*=gt_;}`);
const VS_BODY=V(`layout(location=0)in vec3 a;layout(location=1)in vec3 n;layout(location=2)in vec4 r;uniform sampler2D shadeMap;${PROJ}${AIR}${CAV}out vec3 P,N,T;out vec4 S;uniform vec3 crown,upv;out float D,cav,shd_,aov;vec3 gt_;
void main(){P=a;N=n;T=vec3(0);S=r;D=a.y+12.;shd_=0.;{vec2 s0=textureLod(shadeMap,vec2((P.x+10.)/20.,(P.y+3.)/12.),1.6).rg;shd_=smoothstep(.14,.55,s0.g/max(s0.r,.01)*10.-P.z)*s0.r;}cav=caustic(P);{float gd=smoothstep(.40,.0,P.y+1.5);cav=min(cav,1.15)*(1.-.65*smoothstep(.55,.0,P.y+1.5));vec3 cr=P-crown;float ch=dot(cr,upv);aov=(1.-.38*shd_)*mix(.55,1.,smoothstep(.05,.62,length(cr-upv*ch)+max(ch+.05,0.)*2.2));gt_=vec3(1.)-vec3(.14,.08,.01)*gd*max(-N.y,0.);}gl_Position=shadow==1?top(P):proj(P);water(gl_Position,D);att.rgb*=gt_;}`);
// Cœur des bras et de la tête, un peu rétréci : n'écrit que la profondeur
const VS_CORE=V(`layout(location=0)in vec3 a;uniform sampler2D joints;${PROJ}void main(){int k=int(a.x),i=int(a.y);vec4 p=texelFetch(joints,ivec2(i,k*2),0);vec3 n=texelFetch(joints,ivec2(i,k*2+1),0).xyz,T=normalize(texelFetch(joints,ivec2(min(i+1,55),k*2),0).xyz-texelFetch(joints,ivec2(max(i-1,0),k*2),0).xyz+1e-5),B=normalize(cross(T,n)),U=cross(B,T);
 vec3 P=p.xyz+(B*cos(a.z)+U*sin(a.z))*p.w*.72*smoothstep(7.,12.,a.y);P.y=max(P.y,-1.47);gl_Position=proj(P);}`);
const VS_COREB=V(`layout(location=0)in vec3 a;layout(location=1)in vec3 n;${PROJ}void main(){gl_Position=proj(a-n*.06);}`);
const FS_CORE=V(`out vec4 o;void main(){o=vec4(0);}`);
// Peau : trois textures regroupées au chargement (claire + sillons, sombre + marbrures, relief)
const FS_PACK=V(`in vec2 uv;out vec4 o;uniform sampler2D a,b;uniform int mode;
void main(){vec2 q=vec2(uv.x,1.-uv.y);vec3 c=texture(a,q).rgb;if(mode==2){o=vec4(c,1);return;}vec3 m=texture(b,q).rgb;c=pow(c,vec3(2.2));c=mix(vec3(dot(c,vec3(.33))),c,mode==0?.80:.86);o=vec4(sqrt(c),mode==0?m.g:m.r);}`);
const FS_SKIN=body=>V((body?'#define BODY\n':'')+(body===2?'#define WEB\n':'')+`in vec3 P,N,T,air;in vec4 S,att;in float D,cav,shd_,aov;${body?'':'in float lat,rpx;in vec3 zone;'}out vec4 o;uniform sampler2D clear_,dark_,relief;uniform vec4 mood;uniform vec3 crown,upv;uniform float bumps,t;uniform vec2 res;${SHOUT}${DEPTH}
void main(){if(shadow==1){o=vec4(1,P.z*.1,0,1);return;}
 vec3 V=normalize(vec3(0,-12,3)-P),n=normalize(N);float fa=dot(n,V),ao=1.,oral=0.;vec3 g1,g2,r;vec4 A,B;
#ifdef BODY
#ifdef WEB
 const bool web=true;bool lip=S.w<-1.5;if(fa<0.)n=-n;g1=g2=vec3(0);vec2 q=S.zy*.80+.41;A=texture(clear_,q);B=texture(dark_,q);r=texture(relief,q).rgb;ao=.80;oral=lip?1.:smoothstep(-.05,.65,-dot(n,upv));
#else
 const bool web=false,lip=false;if(fa<0.)n=normalize(n-V*fa*1.05);
 float f=smoothstep(.38,.62,S.w),tip=smoothstep(1.02,1.17,S.y);vec2 qa=S.xy*.80+.13,qb=S.zy*.80+.41,q=f>.5?qa:qb;
 vec3 dx=dFdx(P),dy=dFdy(P);vec2 ux=dFdx(q),uy=dFdy(q);float lod=max(0.,.5*log2(max(dot(dx,dx),dot(dy,dy))*.64)+10.);
 A=textureLod(clear_,q,lod);B=textureLod(dark_,q,lod);r=textureLod(relief,q,lod).rgb;
 if(f>0.&&f<1.){vec2 p=f>.5?qb:qa;float k=f>.5?1.-f:f;A=mix(A,textureLod(clear_,p,lod),k);B=mix(B,textureLod(dark_,p,lod),k);r=mix(r,textureLod(relief,p,lod).rgb,k);}
 if(tip>0.){vec2 e=S.xz*.80+.27;A=mix(A,textureLod(clear_,e,lod),tip);B=mix(B,textureLod(dark_,e,lod),tip);r=mix(r,textureLod(relief,e,lod).rgb,tip);}
 float dt=ux.x*uy.y-ux.y*uy.x;g1=normalize((dx*uy.y-dy*ux.y)*sign(dt)+1e-6);g2=normalize((dy*ux.x-dx*uy.x)*sign(dt)+1e-6);oral=smoothstep(.55,-.45,dot(n,upv)+S.y*.45)*.55;
#endif
#else
 const bool web=false;if(fa<0.)n=normalize(n-V*fa*1.05);
 vec2 q=vec2(S.y/6.28318*mix(1.,.5,S.x)+S.w*.13,S.x*3.4+S.w*.37);A=texture(clear_,q);B=texture(dark_,q);r=texture(relief,q).rgb;
 oral=zone.y;g2=T;g1=cross(T,n);
#endif
 vec3 n0=n,L=A.rgb*A.rgb,K=B.rgb*B.rgb;float near=smoothstep(26.,12.,D);vec2 b=(r.xy-.5)*2.*(.85+bumps*1.15)*(1.-oral*.8)*(web?.5:1.)*near;n=normalize(n-(g1*b.x+g2*b.y));
 // dessus plus foncé que le ventre, bandes en travers des bras, marbrures ; mood : x marbrures, y foncé, z rouge, w pâleur
 float up=${body?'smoothstep(-.55,.75,dot(n0,upv))':'zone.x'},m=mix(.52,B.a,clamp(mood.x*1.15,0.,1.));
#ifndef BODY
 m+=(.20*sin(S.x*44.+S.w*2.1+3.*B.a)*zone.z-.05)*mood.x;
#endif
 m=clamp(m*.92+(up-.5)*.42+mood.y*.55-mood.w*.75-oral*.7+(r.b-.45)*.35,0.,1.);
 vec3 c=mix(L,K,smoothstep(.12,.88,m));c=mix(c,c*c*1.15+vec3(.006,.002,.001),mood.y*.42);c*=mix(vec3(1.),vec3(1.34,.70,.50),mood.z*(.35+.65*m));c=mix(c,L*1.10+.03,mood.w*.55);
 c=mix(c,vec3(.58,.40,.33)*(.85+.3*r.b),oral*.85);c*=1.-.38*A.a*(1.-oral);float gp=smoothstep(.035,.0,P.y+1.5);c=mix(c,c*1.18+.03,gp);if(web)c=mix(c,vec3(.36,.15,.085),.35*(1.-oral));
#ifdef BODY
 if(lip){c=mix(vec3(.50,.31,.25),vec3(.62,.40,.33),.5+.5*sin(S.x*50.))*(.8+.4*r.b);c=mix(c,vec3(.30,.10,.07),smoothstep(.62,.80,S.y));c=mix(c,vec3(.018,.010,.008),smoothstep(.80,.90,S.y));}
#endif
 // creux, dessous de la tête, ombre portée du corps sur ses propres bras
 float shd=shd_;
 ao*=aov*(.62+.62*r.b);
 const vec3 Lg=vec3(-.2002,-.3640,.9099);float h=n.z*.5+.5,nl=dot(n,Lg),ca=cav;vec3 sk=mix(vec3(.10,.105,.095),vec3(.36,.56,.68),h*sqrt(h)),sun=vec3(1.30,1.17,.96)*(1.-.58*shd);
 // chair translucide : le rouge pénètre plus loin que le bleu au passage de l'ombre
 vec3 w=clamp((mix(nl,dot(n0,Lg),.45)+vec3(.42,.20,.12))*vec3(.7042,.8333,.8929),0.,1.);w*=w*.35+.65;
 sk=mix(sk,sk*vec3(1.35,1.02,.82),shd*.7);vec3 col=c*(sk*ao*1.05+sun*(w*.55+w.g*ca*1.05)*mix(ao,1.,.45));if(web){float bk=clamp(.5-dot(V,Lg)*.5,0.,1.);col+=c*vec3(.29,.10,.054)*bk*bk;}
 // peau mouillée : brillance large et grain fin
 float nh=max(dot(n,normalize(Lg+V)),0.),fr=1.-max(dot(n,V),0.),f2=fr*fr;nh*=nh;nh*=nh;nh*=nh;nh*=1.-.5*gp;float p1=nh*nh*nh,p2=p1*p1;p2*=p2;p2*=nh*nh*nh*nh*nh;col+=(p1*.16+p2*.42)*(.4+ca)*ao*(1.-.8*shd)*vec3(.85,.97,1.)+f2*f2*fr*.13*sk*ao;
 if(web)col+=c*vec3(.30,.20,.16)*smoothstep(1.1,.0,P.y+1.5)*fr;
 col=min(root(col*att.rgb+air),1.);o=vec4(col*(.58+col*(1.26-.84*col)),hidden(D-.24)${body?'*(web?1.:clamp(abs(fa)/max(fwidth(fa)*1.2,.02)+.1,0.,1.))':'*clamp((1.-abs(lat))*rpx+.5,0.,1.)'});}`);
// Ventouses : deux rangées de coupelles sous chaque bras
const VS_SUCK=V(`layout(location=0)in vec3 a;layout(location=1)in float who;uniform sampler2D joints;${PROJ}${AIR}${CAV}${LITV.replace('vec3 shade(','float cav;vec3 shade(')}out vec4 col;
void main(){int id=int(who+.5),k=id/84,j=(id%84)/2,side=(id%2)*2-1;float f=2.+pow(float(j)/41.,.9)*50.;int i=int(f);float u=fract(f);
 vec4 p=mix(texelFetch(joints,ivec2(i,k*2),0),texelFetch(joints,ivec2(i+1,k*2),0),u);vec3 n=texelFetch(joints,ivec2(i,k*2+1),0).xyz,T=normalize(texelFetch(joints,ivec2(i+1,k*2),0).xyz-texelFetch(joints,ivec2(i-1,k*2),0).xyz+1e-5),B=normalize(cross(T,n)),U=cross(B,T);
 float D,R,G;vec3 dif,spe,P,N,O=normalize(-U+B*float(side)*.62),X=T,Y=cross(O,X);float gk=smoothstep(.17,.0,p.y+1.5-p.w*.9)*smoothstep(.45,.8,U.y);O=normalize(mix(O,-U+B*float(side)*.52,gk));X=T;Y=normalize(cross(O,X));float r=p.w*mix(.36,.41,gk);P=p.xyz+O*p.w*.90+(X*a.x+Y*a.y)*r+O*a.z*r*(1.-gk*.7);if(P.y<-1.488)P.y=-1.512+length(a.xy)*.004;N=normalize(X*a.x+Y*a.y+O*.6);G=gk;R=length(a.xy);D=P.y+12.;gl_Position=proj(P);water(gl_Position,D);gl_Position.z-=.0016*gl_Position.w;
 cav=caustic(P);vec3 v=normalize(vec3(0,-12,3)-P),m=normalize(mix(N,vec3(0,-.94,.34),G*.9));float ao=mix(.72,.95,G),gl=mix(.6,.12,G);spe=shade(vec3(0),m,v,P,ao,gl,.5);dif=shade(vec3(1),m,v,P,ao,gl,.5)-spe;vec3 k2=mix(vec3(1.),vec3(.88,.93,.99),smoothstep(.40,.0,P.y+1.5))*att.rgb;dif*=k2;spe=spe*k2+air;vec3 c=mix(vec3(.30,.15,.12),vec3(.74,.58,.50),smoothstep(.35,.75,R));vec3 dk=mix(vec3(.26,.13,.10),vec3(.70,.55,.47),smoothstep(.10,.34,R));dk=mix(dk,vec3(.84,.73,.66),smoothstep(.60,.78,R));dk*=1.-.62*smoothstep(.86,1.02,R);c=mix(c,dk,G);col=vec4(c*dif+spe,D);}`);
const FS_SUCK=V(`in vec4 col;out vec4 o;uniform vec2 res;${DEPTH}void main(){vec3 c=min(root(col.rgb),1.);o=vec4(c*(.58+c*(1.26-.84*c)),hidden(col.a));}`);
const VS_EYE=V(`layout(location=0)in vec3 a;uniform vec3 C,F,U;uniform float R;${PROJ}out vec3 P,N,L;out float D;
void main(){vec3 S=normalize(cross(F,U)),W=cross(S,F);L=a;N=S*a.x+W*a.y+F*a.z;P=C+N*R;D=P.y+12.;gl_Position=shadow==1?vec4(2,2,2,1):proj(P);}`);
const FS_EYE=V(`in vec3 P,N,L;in float D;out vec4 o;uniform float lid;uniform vec4 mood;uniform sampler2D clear_,dark_;${WATER}${DEPTH}${LIT}
void main(){float h=hidden(D);if(h<.02)discard;vec3 V=normalize(vec3(0,-12,3)-P),n=normalize(N);vec2 q=L.xy;float r=length(q),a=atan(q.y,q.x);
 vec3 iris=mix(vec3(.30,.17,.05),vec3(.60,.42,.17),smoothstep(.10,.70,r)+.08*sin(a*34.));iris=mix(iris,vec3(.10,.05,.03),smoothstep(.62,.80,r))*vec3(.62,.64,.60);
 float pu=smoothstep(.05,-.05,max(abs(q.x)-.60,abs(q.y+.04*cos(q.x*4.))-.185));vec3 c=mix(iris,vec3(.004),pu);
 float ld=smoothstep(-.06,.06,abs(q.y)-(.70-lid*.72)*sqrt(max(1.-q.x*q.x*.75,0.)));ld=max(ld,step(L.z,.05));vec2 sq=q*.10+vec2(.37,.61);vec4 sA=texture(clear_,sq),sB=texture(dark_,sq);vec3 sk=mix(sA.rgb*sA.rgb,sB.rgb*sB.rgb,smoothstep(.12,.88,mix(.5,sB.a,mood.x)+mood.y*.5-mood.w*.7+.1));sk*=(1.-.42*mood.w)*mix(vec3(1.),vec3(1.3,.72,.52),mood.z*.7)*mix(.42,1.,smoothstep(0.,.20,abs(abs(q.y)-(.70-lid*.72)*sqrt(max(1.-q.x*q.x*.75,0.)))));
 vec3 e=shade(c,n,V,P,.95,.2,.2);vec3 H=normalize(normalize(vec3(-.25,-.6,1.))+V);e+=pow(max(dot(n,H),0.),160.)*vec3(1.5,1.7,1.8)*(1.-ld);
 c=mix(e,shade(sk,n,V,P,.8,.5,.4),ld);vec2 uv=gl_FragCoord.xy/res;uv.y=1.-uv.y;o=vec4(finish(c*mix(vec3(.34,.42,.60),vec3(1.),light),D,uv),h);}`);
// Poissons : corps galbé et nageoires fines, ondulation du corps dans le vertex shader
const VS_FISH=V(`layout(location=0)in vec3 a;layout(location=1)in vec3 n;layout(location=2)in vec3 u;layout(location=3)in vec4 i0;layout(location=4)in vec4 i1;layout(location=5)in vec4 i2;${PROJ}${AIR}${CAV}out vec3 P,N,W;out float D,vary,cav;
void main(){vec3 p=a,m=n;float x=clamp(.5-a.x,0.,1.35),am=i1.z,ph=i1.w,bend=i2.x;float y=am*x*x*sin(ph-x*4.6)+bend*(x-.3)*abs(x-.3);float dy=am*(2.*x*sin(ph-x*4.6)-x*x*4.6*cos(ph-x*4.6))+bend*2.*abs(x-.3);
 if(u.z>1.5&&u.z<2.5){float f=.55+.45*sin(ph*.8+(a.y>0.?0.:1.2));p.y*=mix(.35,1.,f);p.z-=abs(a.y)*.35*f;}
 p.y+=y;m=normalize(vec3(m.x+m.y*dy,m.y,m.z));
 float cr=cos(i2.y),sr=sin(i2.y);p=vec3(p.x,p.y*cr-p.z*sr,p.y*sr+p.z*cr);m=vec3(m.x,m.y*cr-m.z*sr,m.y*sr+m.z*cr);
 float cp=cos(i1.y),sp=sin(i1.y);p=vec3(p.x*cp-p.z*sp,p.y,p.x*sp+p.z*cp);m=vec3(m.x*cp-m.z*sp,m.y,m.x*sp+m.z*cp);
 float cy=cos(i1.x),sy=sin(i1.x);p=vec3(p.x*cy-p.y*sy,p.x*sy+p.y*cy,p.z);m=vec3(m.x*cy-m.y*sy,m.x*sy+m.y*cy,m.z);
 P=i0.xyz+p*i0.w;cav=caustic(P);N=m;W=u;vary=i2.z;D=P.y+12.;gl_Position=shadow==1?top(P):proj(P);water(gl_Position,D);}`);
const FS_FISH=pt=>V((pt?'#define PETIT\n':'')+`in vec3 P,N,W,air;in vec4 att;in float D,vary,cav;out vec4 o;uniform sampler2D coat,scales;uniform vec4 fin;uniform float gloss;uniform vec2 eye;uniform float eyeR;uniform vec3 eyeC;${SHOUT}uniform vec2 res;vec3 tone(vec3 c){c=min(c,1.);return mix(c,c*c*(3.-2.*c),.42);}${DEPTH}${LITV}
void main(){if(shadow==1){o=vec4(1,P.z*.1,0,1);return;}float h=hidden(D);vec3 n=normalize(N),V=normalize(vec3(0,-12,3)-P);float fa=dot(n,V);if(fa<0.)n=W.z>.5?-n:normalize(n-V*fa*1.05);float al=h;vec3 c;
 if(W.z>.5){float r=mix(sin(W.x*fin.w*6.2832)*.5+.5,.5,smoothstep(.12,.45,fwidth(W.x)*fin.w));al*=(.38+.36*r)*smoothstep(1.02,.86,W.y+.10*(1.-r))*mix(1.35,.60,W.y);al=min(al,h);c=mix(fin.rgb*(.62+.5*r),vec3(.10,.30,.38),.30*W.y);c=shade(c,n,V,P,.95,.2,.8);}
 else{c=texture(coat,W.xy).rgb;c=c*c*(.75+.25*c)*(.86+.28*vary);
#ifdef PETIT
 const float mir=0.;
#else
  vec2 b=(texture(scales,W.xy).rg-.502)*1.6;n=normalize(n+vec3(b.x,0.,-b.y)*smoothstep(20.,12.,D));float mir=max(dot(reflect(-V,n),vec3(-.1054,-.5270,.8433)),0.);mir*=mir;mir*=mir*mir;
#endif

  al*=clamp(abs(fa)/max(fwidth(fa)*1.3,.02),0.,1.);c+=vec3(.02,.055,.075)*smoothstep(.1,-.8,n.z)*gloss;vec2 e=(W.xy-eye)*vec2(1.,eyeR);float r=length(e)/.034,fw=max(fwidth(r),.05);vec3 ec=mix(vec3(.003),eyeC,smoothstep(.55-fw,.55+fw,r));ec=mix(ec,vec3(.02),smoothstep(.92-fw,.92+fw,r));c=mix(ec,c,smoothstep(1.06-fw,1.06+fw,r));
  c=shade(c,n,V,P,mix(.55,1.,smoothstep(-.9,.4,n.z)),gloss,.25)+mir*gloss*.34*vec3(.8,.95,1.)*step(1.,r);c+=pow(max(0.,1.-length(e/.034-vec2(-.18,-.28))*3.6),2.)*vec3(.9);}
 c=min(root(c*att.rgb+air),1.);o=vec4(c*(.58+c*(1.26-.84*c)),al);}`);
const VS_DOT=V(`layout(location=0)in vec4 a;layout(location=1)in float k;uniform vec2 res;${PROJ}out float D,K;out float A;void main(){gl_Position=proj(a.xyz);D=a.y+12.;K=k;float s=a.w*res.x/D;A=min(1.,s/1.6);gl_PointSize=max(s,1.6);}`);
const FS_DOT=V(`in float D,K,A;out vec4 o;${WATER}${DEPTH}void main(){float h=hidden(D);vec2 q=gl_PointCoord*2.-1.;float r=length(q);if(r>1.||h<.02)discard;
 if(K<.5){o=vec4(vec3(.62,.80,.86),smoothstep(1.,.1,r)*(D<8.5?.085:.42)*h*A*light);}
 else{float e=smoothstep(.60,.96,r)*smoothstep(1.,.93,r),s=smoothstep(.30,.0,length(q-vec2(-.32,-.38)))+.5*smoothstep(.22,.0,length(q-vec2(.34,.42)));o=vec4(vec3(.72,.93,1.),(e*.62+s*.85+.05)*h*A);}}`);
// ---------------------------------------------------------------- moteur
let gl,cv,P={},T={},run=false,raf=0,time=0,last=0,frame=0,G,GW=256,GH=160,ready=false,lost=false,W=1920,HH=1080,onError=()=>{};
const stat={fps:0,ms:0,n:0,rate:60,hz:60};
function prog(v,f){const p=gl.createProgram();for(const[k,s]of[[gl.VERTEX_SHADER,v],[gl.FRAGMENT_SHADER,f]]){const h=gl.createShader(k);gl.shaderSource(h,s);gl.compileShader(h);if(!gl.getShaderParameter(h,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(h)+s.slice(0,160));gl.attachShader(p,h)}
 gl.linkProgram(p);if(!gl.getProgramParameter(p,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(p));const u={};for(let i=0,n=gl.getProgramParameter(p,gl.ACTIVE_UNIFORMS);i<n;i++){const a=gl.getActiveUniform(p,i);u[a.name]=gl.getUniformLocation(p,a.name)}return{p,u}}
async function image(name){const i=new Image();i.src=opts.image?await opts.image(name):DIR+name;if(i.src.endsWith('null'))throw Error('image absente : '+name);await i.decode();return i}
function texture(img,{mip=true,wrap=true,nearest=false,rg=false}={}){const t=gl.createTexture();gl.bindTexture(gl.TEXTURE_2D,t);gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL,gl.NONE);gl.texImage2D(gl.TEXTURE_2D,0,rg?gl.RG8:gl.RGBA,rg?gl.RG:gl.RGBA,gl.UNSIGNED_BYTE,img);
 if(mip)gl.generateMipmap(gl.TEXTURE_2D);const f=nearest?gl.NEAREST:gl.LINEAR;gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,mip?gl.LINEAR_MIPMAP_NEAREST:f);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,f);const w=wrap?gl.REPEAT:gl.CLAMP_TO_EDGE;gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,w);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,w);return t}
function bind(unit,t,loc){gl.activeTexture(gl.TEXTURE0+unit);gl.bindTexture(gl.TEXTURE_2D,t);if(loc)gl.uniform1i(loc,unit)}
function vao(attrs,index){const v=gl.createVertexArray();gl.bindVertexArray(v);const bufs=[];for(const[loc,size,data,div,dyn]of attrs){const b=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,b);gl.bufferData(gl.ARRAY_BUFFER,data,dyn?gl.DYNAMIC_DRAW:gl.STATIC_DRAW);gl.enableVertexAttribArray(loc);gl.vertexAttribPointer(loc,size,gl.FLOAT,false,0,0);if(div)gl.vertexAttribDivisor(loc,div);bufs.push(b)}
 let n=0;if(index){const b=gl.createBuffer();gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,b);gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,new Uint16Array(index),gl.STATIC_DRAW);n=index.length}gl.bindVertexArray(null);return{v,n,bufs}}
function grid(rows,cols,base=0,closed=false){const I=[],s=cols;for(let i=0;i<rows-1;i++)for(let j=0;j<cols-(closed?0:1);j++){const a=base+i*s+j,b=base+i*s+(j+1)%s;I.push(a,b,a+s,b,b+s,a+s)}return I}
function ground(x,y){const u=clamp((x+10)/20)*(GW-1),v=clamp((y+3)/12)*(GH-1),i=min(floor(u),GW-2),j=min(floor(v),GH-2),a=u-i,b=v-j,q=j*GW+i;return mix(mix(G[q],G[q+1],a),mix(G[q+GW],G[q+GW+1],a),b)}
// ---------------------------------------------------------------- pieuvre
const NA=8,NJ=28,NS=56,LEN=2.75,SEG=LEN/(NJ-1),RAD=s=>.128*Math.pow(1-s,.92)+.0065;
const PROFILE=[[0,.30],[.07,.272],[.16,.262],[.26,.262],[.35,.238],[.43,.285],[.55,.345],[.68,.372],[.80,.352],[.90,.276],[.96,.180],[1,0]];
function profile(b){for(let i=1;i<PROFILE.length;i++)if(b<=PROFILE[i][0]){const[a,x]=PROFILE[i-1],[c,y]=PROFILE[i],p=PROFILE[max(i-2,0)][1],q=PROFILE[min(i+1,PROFILE.length-1)][1],t=(b-a)/(c-a),t2=t*t,t3=t2*t;if(i===PROFILE.length-1)return x*sqrt(max(1-t*t,0));return .5*(2*x+(y-p)*t+(2*p-5*x+4*y-q)*t2+(3*x-p-3*y+q)*t3)}return 0}
const BR=34,BC=40,WR=8,WC=9,SR=6,SC=10,OR=7,OC=24,NB=BR*BC+NA*WR*WC+SR*SC+OR*OC;
const oct={p:[-3.55,2.75,.6],v:[0,0,0],yaw:-1.4,yawV:0,axis:[0,.8,.6],tip:[0,1,.2],J:[],V:[],foot:[],mode:'rest',until:0,goal:null,mood:[.8,.35,.2,.1],want:[.8,.35,.2,.1],bumps:.5,breath:0,puff:0,look:[0,-1,0],lid:0,blink:4,hunger:.35,joy:.6,prey:null,reach:null,swim:0,path:null,eaten:0,web:0};
const joints=new Float32Array(NS*4*(NA*2)),bodyV=new Float32Array(NB*3),bodyN=new Float32Array(NB*3),bodyR=new Float32Array(NB*4);
const norm=a=>{const l=hypot(a[0],a[1],a[2])||1;return[a[0]/l,a[1]/l,a[2]/l]},cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]],dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const PLACES={den:[-3.48,2.18],front:[-1.9,.1],middle:[.7,.7],back:[1.0,3.6],right:[3.3,.3],rock:[4.1,3.6],left:[-5.0,.7],glass:[-.2,-.8]};
function setMode(m,sec,goal){oct.mode=m;oct.until=time+sec;if(goal)oct.goal=goal}
const glassGoal=()=>[rnd(-3,3),0,rnd(1.9,4.3)];
const MOODS={glass:[.95,.02,.36,.12],rest:[1,.40,.08,.0],explore:[1,.16,.16,.05],visit:[.90,.0,.42,.10],stalk:[1,.62,.1,.0],strike:[.25,.0,.05,.85],eat:[.6,.30,.85,.0],happy:[.35,.0,.95,.15],swim:[.2,.05,.1,.6]};
function nearestFish(maxd){let best=null,b=maxd;for(const f of fishes){if(f.gone||f.held)continue;const d=hypot(f.p[0]-oct.p[0],f.p[1]-oct.p[1],(f.p[2]-oct.p[2])*1.1);if(d<b&&f.size<.62&&abs(f.p[0])<.46*(f.p[1]+12)){b=d;best=f}}return best}
function think(dt){const o=oct;o.hunger=clamp(o.hunger+dt/420);o.joy=clamp(o.joy-dt/2400);
 if(food&&!food.held&&!['strike','eat'].includes(o.mode)){o.mode='food';o.goal=[food.p[0],food.p[1]];if(hypot(food.p[0]-o.p[0],food.p[1]-o.p[1])<1.75&&food.p[2]<ground(food.p[0],food.p[1])+1.2)strike(food)}
 else if(o.mode==='hunt'){if(!o.prey||o.prey.gone||time>o.until){o.prey=null;setMode('explore',14,PLACES.middle)}else{const f=o.prey;o.goal=[clamp(f.p[0],-5.5,5.5),clamp(f.p[1],-.6,4)];const d=hypot(f.p[0]-o.p[0],f.p[1]-o.p[1],f.p[2]-o.p[2]);if(d<2.15&&f.p[2]-o.p[2]<.7)strike(f);else if(random()<dt*.5){const n=nearestFish(5);if(n)o.prey=n}}}
 else if(o.mode==='strike'){const r=o.reach;r.t+=dt;if(r.t<.34){const f=r.target;r.point=[f.p[0]+f.v[0]*.05,f.p[1]+f.v[1]*.05,f.p[2]]}
  else if(!r.got){const f=r.target;r.got=true;const hit=f===food||random()<(opts.sure?1:.86);r.hit=hit;if(hit){f.held=true;f.hold=0}else{f.scare=2.5;o.prey=null}}
  if(r.got&&!r.hit&&r.t>1){o.reach=null;setMode('explore',10,PLACES.back)}
  if(r.got&&r.hit){const f=r.target,k=sst(.55,2.1,r.t),m=mouth();r.point=[mix(r.start[0],m[0],k),mix(r.start[1],m[1],k),mix(r.start[2],m[2],k)-.10*sin(k*Math.PI)];if(r.t<.55)r.start=r.point=f.p.slice();if(k>=1){if(f===food)food=null;else{f.gone=time+rnd(35,70);f.held=false}o.eaten++;o.hunger=max(0,o.hunger-.75);o.joy=clamp(o.joy+.25);o.reach=null;o.prey=null;setMode('eat',9);save()}}}
 else if(time>o.until){if(o.mode==='eat'&&o.wish){o.wish=false;setMode('glass',55,[clamp(o.p[0]*.4,-1.5,1.5),0,2.9])}
  else if(o.mode==='eat'){setMode('home',30,PLACES.den);jet(PLACES.den);save()}
  else if(o.hunger>.72&&nearestFish(9)){o.prey=nearestFish(9);setMode('hunt',40)}
  else{const r=random();if(o.mode!=='rest'&&r<.30)setMode('rest',rnd(25,55),PLACES.den);else if(r<.62)setMode('glass',rnd(45,80),glassGoal());else if(r<.70)setMode('visit',rnd(16,28),PLACES.glass);else{const k=Object.keys(PLACES).filter(x=>x!=='den'&&x!=='glass'),g=PLACES[k[floor(random()*k.length)]];setMode('explore',rnd(16,30),g);if(random()<.22)jet(g)}}}
 if(o.mode==='glass'&&o.onGlass&&hypot(o.p[0]-o.goal[0],o.p[2]-o.goal[2])<.15&&random()<dt*.16)o.goal=glassGoal();
 if(o.onGlass&&o.cl>.6&&!o.path&&(o.mode==='food'||o.mode==='hunt'||o.mode==='home')&&o.goal)jet(o.goal);
 const m=o.mode==='hunt'||o.mode==='food'?'stalk':o.mode==='home'?'explore':o.mode;const w=o.swim>.3?MOODS.swim:MOODS[m]||MOODS.explore;const sp=o.mode==='strike'||o.swim>.3?7:o.mode==='eat'?1.6:1.1;for(let i=0;i<4;i++){let g=w[i];if(o.mode==='eat')g+=.22*sin(time*2.3+i*2);if(o.flash>time)g=MOODS.happy[i]+.18*sin(time*5+i);o.mood[i]+=(g-o.mood[i])*(1-exp(-dt*sp))}
 o.bumps+=((o.mode==='rest'||o.mode==='hunt'?1:.35)-o.bumps)*dt*.8}
function strike(f){oct.mode='strike';oct.until=time+6;const a=atan2(f.p[1]-oct.p[1],f.p[0]-oct.p[0]);const arms=[...Array(NA).keys()].sort((i,j)=>abs(turn(oct.yaw+(i+.5)/NA*TAU-a))-abs(turn(oct.yaw+(j+.5)/NA*TAU-a))).slice(0,3);oct.reach={target:f,arms,t:0,point:f.p.slice(),start:f.p.slice(),got:false}}
function jet(goal){if(hypot(goal[0]-oct.p[0],goal[1]-oct.p[1])<3)return;oct.path={from:oct.p.slice(),to:goal,t:0,d:hypot(goal[0]-oct.p[0],goal[1]-oct.p[1])/2.3+.6};for(let i=0;i<9;i++)puff(oct.p[0]+rnd(-.2,.2),oct.p[1]+rnd(-.2,.2),oct.p[2]+rnd(0,.4))}
const mouth=()=>oct.p.map((v,i)=>v-oct.U[i]*.17+oct.F[i]*.05);
// ---------------------------------------------------------------- physique
// Chaque bras est une chaîne de points (dynamique par positions) : muscles, traînée de l'eau, ventouses,
// contacts avec le relief, la vitre, le corps et les autres bras.
const GLASS=-1.5,NP=NA*NJ,X=new Float64Array(NP*3),VX=new Float64Array(NP*3),XP=new Float64Array(NP*3),XR=new Float64Array(NP*3),DN=new Float64Array(NP*3),CN=new Float64Array(NP*3),TC=new Uint8Array(NP),RJ=Float64Array.from({length:NJ},(_,i)=>RAD(i/(NJ-1))),RC=RJ.map(r=>max(r,.046)),
 KB=RJ.map((r,i)=>mix(.42,.15,i/(NJ-1))),CMAX=RJ.map(r=>Math.cos(min(.95,SEG/(1.7*r+.055)))),ROOT=.165,MID=14,BALL=[[0,0,0,.27],[0,0,0,.32],[0,0,0,.37],[0,0,0,.33]],NBK=6,BK=new Float64Array(NA*NBK*4);
const J3=k=>Array.from({length:NJ},(_,i)=>XR.subarray((k*NJ+i)*3,(k*NJ+i)*3+3));
const gn=[0,0,1];function groundN(x,y){const e=.07,a=(ground(x+e,y)-ground(x-e,y))/(2*e),b=(ground(x,y+e)-ground(x,y-e))/(2*e),l=1/sqrt(a*a+b*b+1);gn[0]=-a*l;gn[1]=-b*l;gn[2]=l;return gn}
function frameOf(o){const f=o.cl*Math.PI/2;o.E1=[1,0,0];o.U=[0,sin(f),cos(f)];o.E2=o.E0=[0,cos(f),-sin(f)];
 // en nageant, la couronne des bras s'incline avec le corps : rotation la plus courte vers la direction de nage
 if(o.tilt>.01&&o.vd){const A=o.U;let B=norm(A.map((v,i)=>mix(v,o.vd[i],o.tilt)));const k=1/max(1+dot(A,B),.05),S=A.map((v,i)=>v+B[i]),rot=v=>{const a=dot(v,A),q=dot(S,v)*k;return v.map((x,i)=>x-S[i]*q+2*a*B[i])};o.E1=rot(o.E1);o.E2=rot(o.E2);o.U=B}
 const c=cos(o.yaw),s=sin(o.yaw);o.F=o.E1.map((v,i)=>v*c+o.E2[i]*s)}
const radial=(o,a)=>{const c=cos(a),s=sin(a),p=o.E1,q=o.E2;return[p[0]*c+q[0]*s,p[1]*c+q[1]*s,p[2]*c+q[2]*s]};
const armAngle=(o,k)=>o.yaw+(k+.5)/NA*TAU;
function resetOctopus(){const o=oct;o.cl=0;o.clv=0;o.onGlass=false;frameOf(o);o.J=[];o.foot=[];for(let k=0;k<NA;k++){const a=armAngle(o,k);for(let i=0;i<NJ;i++){const r=ROOT+i*SEG*.8,x=o.p[0]+cos(a)*r,y=max(GLASS+.2,o.p[1]+sin(a)*r),w=(k*NJ+i)*3;X[w]=x;X[w+1]=y;X[w+2]=max(o.p[2]-i*.05,ground(x,y)+RJ[i]);DN[w+2]=1;VX[w]=VX[w+1]=VX[w+2]=0}
  o.J.push(J3(k));const m=(k*NJ+MID)*3;o.foot.push({A:[X[m],X[m+1],X[m+2]],T:[X[m],X[m+1],X[m+2]],N:[0,0,1],t:1,dur:1,idle:rnd(1,9),seed:random()*9,bow:k%2?1:-1,curl:rnd(.6,1.3),probe:0})}
 XR.set(X);
 o.m1=o.p.map((v,i)=>v+[0,.35,.42][i]);o.m2=o.m1.map((v,i)=>v+[0,.55,.1][i]);o.w1=[0,0,0];o.w2=[0,0,0]}
// Replie un point visé sur la surface la plus proche : au pied de la vitre, le bras qui dépasse remonte dessus.
function foothold(o,P,N){if(!o.onGlass)P[1]=max(P[1],GLASS+.30);P[0]=clamp(P[0],-6.4,6.4);if(P[1]<GLASS){const v=GLASS-P[1];P[1]=GLASS;P[2]+=v}let g=ground(P[0],P[1]);if(P[2]<g&&o.cl>.35){P[1]+=g-P[2];g=ground(P[0],P[1]);P[2]=g}
 const dg=P[1]-GLASS,dz=P[2]-g;if(o.cl>.5?dz>.12||dg<.05:dg<.05&&o.onGlass){P[1]=GLASS+.05;P[2]=clamp(P[2],g+.05,6.3);N[0]=0;N[1]=1;N[2]=0}else{P[2]=g+.05;const n=groundN(P[0],P[1]);N[0]=n[0];N[1]=n[1];N[2]=n[2]}}
function gait(dt){const o=oct,sp=hypot(o.v[0],o.v[1],o.v[2]);let busy=0;for(const F of o.foot)if(F.t<1)busy++;
 const reach=o.mode==='rest'?.70:o.mode==='eat'?.74:o.onGlass?1.24:1.10;
 for(let k=0;k<NA;k++){const F=o.foot[k],m=(k*NJ+MID)*3,a=armAngle(o,k),r=radial(o,a),P=[0,0,0],N=[0,0,1];for(let d=0;d<3;d++)P[d]=o.p[d]+r[d]*reach+o.v[d]*.95-o.U[d]*.3;
  // au repos, un bras ne s'appuie pas sur un rocher plus haut que le corps : il se ramasse
  if(o.mode==='rest'&&!o.onGlass)for(let q=reach*.8;q>.40&&ground(P[0],P[1])>o.p[2]-.10;q*=.85){P[0]=o.p[0]+r[0]*q;P[1]=o.p[1]+r[1]*q}
  foothold(o,P,N);
  const off=hypot(X[m]-P[0],X[m+1]-P[1],X[m+2]-P[2]),st=hypot(X[m]-o.p[0],X[m+1]-o.p[1],X[m+2]-o.p[2])/(MID*SEG+ROOT);F.idle-=dt;
  if(F.t>=1&&o.swim<.3){const near=o.foot[(k+1)%NA].t<1||o.foot[(k+NA-1)%NA].t<1,must=off>.66||st>1.0;if(must&&(busy<3&&!near||off>1.15||st>1.12)||F.idle<0&&busy<2&&!near){const j=must?.12:.30;F.A=[X[m],X[m+1],X[m+2]];F.T=P.map(v=>v+rnd(-j,j));foothold(o,F.T,F.N);F.t=0;F.dur=must?clamp(.95-sp*.7,.42,.95):rnd(1.2,2.1);F.idle=rnd(4,13);F.lift=must?rnd(.16,.30):rnd(.25,.5);if(random()<.3)F.bow*=-1;F.curl=rnd(.5,1.4);busy++}}
  if(F.t<1)F.t=min(1,F.t+dt/F.dur)}}
const tg=[0,0,0],swell=(x,y)=>sin(time*.62+(.5+x/(y+12))*9+1.2)+.35*sin(time*1.13+x*.8);
function sub(h){const o=oct,R=o.reach,sw=o.swim,vdir=sw>.04?o.vd:null,grav=sw>.05?(o.par||0)*3.2:o.land>0?2.5:.85,wave=swell(o.p[0],o.p[1])*.75;
 // corps : boules de contact
 BALL[0][0]=o.p[0]+o.axis[0]*.24;BALL[0][1]=o.p[1]+o.axis[1]*.24;BALL[0][2]=o.p[2]+o.axis[2]*.24;for(let d=0;d<3;d++){BALL[1][d]=o.p[d]+o.axis[d]*.52;BALL[2][d]=o.m1[d]+o.tip[d]*.26;BALL[3][d]=o.m1[d]+o.tip[d]*.50}
 for(let k=0;k<NA;k++){const F=o.foot[k],b=k*NJ,a=armAngle(o,k),r=radial(o,a),act=R?R.arms.indexOf(k):-1,swing=F.t<1,e=swing?F.t*F.t*(3-2*F.t):1,wob=time*.55+F.seed;let sT=0,ext=0,ix=0;
  if(act>=0){const D=hypot(R.point[0]-o.p[0],R.point[1]-o.p[1],R.point[2]-o.p[2]);ext=R.got?1:sst(.02+act*.04,.22+act*.04,R.t);sT=clamp(D/(LEN*1.12),.24,.88);ix=round(sT*(NJ-1));R.ix=ix}
  if(swing){const l=F.lift*sin(Math.PI*min(1,F.t*1.12));for(let d=0;d<3;d++)tg[d]=mix(F.A[d],F.T[d],e)+(F.N[d]*.75+o.U[d]*.25)*l}
  for(let i=1;i<NJ;i++){const w=(b+i)*3,s=i/(NJ-1);let vx=VX[w],vy=VX[w+1],vz=VX[w+2];const q=w-3,tx=X[w]-X[q],ty=X[w+1]-X[q+1],tz=X[w+2]-X[q+2],tl=1/(hypot(tx,ty,tz)||1);
   // l'eau freine bien plus un bras de travers que dans le sens de la longueur
   const al=(vx*tx+vy*ty+vz*tz)*tl*tl,dn=exp(-h*(5.5+3*s)),da=exp(-h*1.5);vx=(vx-al*tx)*dn+al*tx*da;vy=(vy-al*ty)*dn+al*ty*da;vz=(vz-al*tz)*dn+al*tz*da;
   if(act>=0){let k2=ext*(i<=ix?150*(i/ix)**2:60);let px,py,pz;if(i<=ix){const f=i/ix,arc=sin(f*Math.PI)*.12+(1-f)*f*sin(f*7-time*5+act*2)*.20*(R.got?1.5:1);px=mix(o.p[0]+r[0]*ROOT,R.point[0],f)+r[0]*arc;py=mix(o.p[1]+r[1]*ROOT,R.point[1],f)+r[1]*arc;pz=mix(o.p[2]+r[2]*ROOT,R.point[2],f)+arc}else{const rr=.11+RJ[i],q=(i-ix)*SEG/rr,an=q+act*2.1;if(q>4.7)k2=0;px=R.point[0]+cos(an)*rr;py=R.point[1]+(act-1)*.07;pz=R.point[2]+sin(an)*rr}
     vx+=(px-X[w])*k2*h;vy+=(py-X[w+1])*k2*h;vz+=(pz-X[w+2])*k2*h;const c=k2?exp(-h*9*ext):1;vx*=c;vy*=c;vz*=c}
   else if(vdir){const L=(o.par||0)*(1-sst(.12,.5,o.tilt||0)),f=max(sw,L*.8)*28*(1+2*(1-s)**3+L*1.6),u=i*SEG,c=.12*(1-.75*s)+L*u*.78,br=.06*sin(o.breath-s*4),dz=(u+.05)*(1-.55*L);for(let d=0;d<3;d++){const p=o.p[d]+r[d]*(ROOT*(.8-.35*(o.tilt||0))+c*min(u*2,1)+br*s)-vdir[d]*dz,g=(p-X[w+d])*f*h;if(d===0)vx+=g;else if(d===1)vy+=g;else vz+=g}}
   else if(swing){const f=exp(-(((i-MID)/4.5)**2))*34*h;vx+=(tg[0]-X[w])*f;vy+=(tg[1]-X[w+1])*f;vz+=(tg[2]-X[w+2])*f}
   if(!swing&&act<0&&sw<.3){const n=F.N,p=1.9*h*(i>2?1:0);vx-=n[0]*p;vy-=n[1]*p;vz-=n[2]*p}
   if(o.mode==='rest'&&sw<.3){const e=X[w+2]-o.p[2]+.05;if(e>0)vz-=min(e,.5)*44*h}vz-=grav*h;vx+=wave*h*(1-sw)*s;const vm=hypot(vx,vy,vz);if(vm>6){const c=6/vm;vx*=c;vy*=c;vz*=c}
   XP[w]=X[w];XP[w+1]=X[w+1];XP[w+2]=X[w+2];X[w]+=vx*h;X[w+1]+=vy*h;X[w+2]+=vz*h}
  // racine : portée par le corps, les premiers points sortent en éventail
  {const w=b*3;for(let d=0;d<3;d++){X[w+d]=o.p[d]+r[d]*ROOT*(1-.55*(o.tilt||0))-o.U[d]*.05;if(sw<.3)for(let i=1;i<4;i++){const y=o.p[d]+r[d]*(ROOT+i*SEG*.93)-o.U[d]*(.05+i*i*.022);X[w+i*3+d]+=(y-X[w+i*3+d])*[0,.42,.2,.07][i]}else if((o.par||0)<.4)for(let i=1;i<4;i++){const y=o.p[d]+r[d]*(ROOT*(1-.55*(o.tilt||0))+.045*i)-o.U[d]*(.05+i*SEG*.93);X[w+i*3+d]+=(y-X[w+i*3+d])*[0,.42,.2,.07][i]}}}
  // muscles : courbure voulue le long du bras
  const calm=o.mode==='rest'?1.25:1,uc=swing?sin(F.t*Math.PI):0;let ux=o.U[0]*.8+r[0]*.6,uy=o.U[1]*.8+r[1]*.6,uz=o.U[2]*.8+r[2]*.6;
  for(let i=1;i<NJ-1;i++){const w=(b+i)*3,p=w-3,n=w+3,s=i/(NJ-1);let tx=X[w]-X[p],ty=X[w+1]-X[p+1],tz=X[w+2]-X[p+2];const l=1/(hypot(tx,ty,tz)||1);tx*=l;ty*=l;tz*=l;
   if(TC[b+i]){const m=.45,c=(b+i)*3;ux=mix(ux,CN[c],m);uy=mix(uy,CN[c+1],m);uz=mix(uz,CN[c+2],m)}else{ux+=o.U[0]*.05;uy+=o.U[1]*.05;uz+=o.U[2]*.05}
   let g=ux*tx+uy*ty+uz*tz;ux-=tx*g;uy-=ty*g;uz-=tz*g;g=1/(hypot(ux,uy,uz)||1);ux*=g;uy*=g;uz*=g;DN[w]=ux;DN[w+1]=uy;DN[w+2]=uz;
   const bx=ty*uz-tz*uy,by=tz*ux-tx*uz,bz=tx*uy-ty*ux;let kl,kv;
   if(act>=0){kl=0;kv=i>ix&&i<ix+9?-.55*ext:0}
   else if(vdir&&sw>.3){kl=0;kv=.035*sin(o.breath-s*5)}
   else{const c=max(0,(s-.44)/.56);kl=F.bow*(s<.42?.055*sin(s*7.5):-F.curl*calm*c**1.25*.46)+.075*sin(wob*1.7-s*8)*s;kv=(s>.7?.05*(sin(wob*1.3+k)+.35)*(s-.7)*3.3:0)-uc*.16*c}
   const nx=tx+bx*kl+ux*kv,ny=ty+by*kl+uy*kv,nz=tz+bz*kl+uz*kv,m=SEG/hypot(nx,ny,nz),kb=KB[i]*(act>=0?.6:sw>.3?1.7:1);
   let cx=(X[w]+nx*m-X[n])*kb,cy=(X[w+1]+ny*m-X[n+1])*kb,cz=(X[w+2]+nz*m-X[n+2])*kb;
   // pas de pli : l'angle est limité par l'épaisseur du bras
   let sx=X[n]+cx-X[w],sy=X[n+1]+cy-X[w+1],sz=X[n+2]+cz-X[w+2];const sl=1/(hypot(sx,sy,sz)||1),co=(sx*tx+sy*ty+sz*tz)*sl;if(co<CMAX[i]){const f=min(1,(CMAX[i]-co)*1.6)*SEG;cx+=tx*f*.6;cy+=ty*f*.6;cz+=tz*f*.6}
   X[n]+=cx*.6;X[n+1]+=cy*.6;X[n+2]+=cz*.6;if(i>1){X[w]-=cx*.6;X[w+1]-=cy*.6;X[w+2]-=cz*.6}if(i>2){X[p]+=cx*.2;X[p+1]+=cy*.2;X[p+2]+=cz*.2}}
  {const w=(b+NJ-1)*3;DN[w]=ux;DN[w+1]=uy;DN[w+2]=uz;const z=b*3;DN[z]=DN[z+3];DN[z+1]=DN[z+4];DN[z+2]=DN[z+5]}}
 plans();paires();
 for(let it=0;it<ITER;it++){ecarte();
  for(let k=0;k<NA;k++){const b=k*NJ,R2=R&&R.arms.includes(k),L=SEG*(R2?1.13:1);
   for(let i=1;i<NJ;i++){const w=(b+i)*3,q=w-3;let dx=X[w]-X[q],dy=X[w+1]-X[q+1],dz=X[w+2]-X[q+2],l=sqrt(dx*dx+dy*dy+dz*dz)||1e-5,c=(l-L)/l*(l<L?.7:1),f=i===1?1:.56,g=1-f;X[w]-=dx*c*f;X[w+1]-=dy*c*f;X[w+2]-=dz*c*f;if(i>1){X[q]+=dx*c*g;X[q+1]+=dy*c*g;X[q+2]+=dz*c*g}
    // un bras ne se plie jamais plus serré que son épaisseur : distance minimale entre un point et le suivant du suivant
    if(i>1){const p=q-3,m=DMIN[i-1];dx=X[w]-X[p];dy=X[w+1]-X[p+1];dz=X[w+2]-X[p+2];l=sqrt(dx*dx+dy*dy+dz*dz);if(l<m){if(l<.02){dx=X[q]-X[p];dy=X[q+1]-X[p+1];dz=X[q+2]-X[p+2];l=sqrt(dx*dx+dy*dy+dz*dz)||1}c=(m-l)/l;const a=i>2?.5:0,e=1-a;X[w]+=dx*c*e;X[w+1]+=dy*c*e;X[w+2]+=dz*c*e;X[p]-=dx*c*a;X[p+1]-=dy*c*a;X[p+2]-=dz*c*a}}}}
  contacts(it===ITER-1)}
 for(let i=0;i<NP;i++){const w=i*3;if(i%NJ===0){VX[w]=VX[w+1]=VX[w+2]=0;continue}VX[w]=(X[w]-XP[w])/h;VX[w+1]=(X[w+1]-XP[w+1])/h;VX[w+2]=(X[w+2]-XP[w+2])/h}
 // ventouses trop tirées ou pliées : elles lâchent
 for(let k=0;k<NA;k++)for(let i=8;i<NJ;i++){const n=k*NJ+i;if(!AF[n])continue;const w=n*3,q=w-3,l=hypot(X[w]-X[q],X[w+1]-X[q+1],X[w+2]-X[q+2]);let bad=l>SEG*1.12||l<SEG*.72;if(!bad&&i<NJ-1){const e=w+3,p=hypot(X[e]-X[q],X[e+1]-X[q+1],X[e+2]-X[q+2]);bad=p<DMIN[i]*.985||hypot(X[e]-X[w],X[e+1]-X[w+1],X[e+2]-X[w+2])>SEG*1.12}if(bad)AF[n]=0}
 // la chair amortit : les écarts de vitesse entre points voisins s'éteignent, un bras posé ne frémit pas
 for(let k=0;k<NA;k++)for(let i=2;i<NJ;i++){const w=(k*NJ+i)*3,e=i===NJ-1,c=e?.6:.42;for(let d=0;d<3;d++){const q=w+d,m=e?VX[q-3]:(VX[q-3]+VX[q+3])*.5;VX[q]+=(m-VX[q])*c}if(TC[k*NJ+i]&&ST[k]){const v=hypot(VX[w],VX[w+1],VX[w+2]);if(v<.30){const f=v/.30;VX[w]*=f;VX[w+1]*=f;VX[w+2]*=f}}}
 const f=1-exp(-h*38);for(let i=0;i<NP*3;i++)XR[i]+=(X[i]-XR[i])*f}
const AN=new Float64Array(NP*3),AF=new Uint8Array(NP),ITER=6,DMIN=RJ.map(r=>2*SEG*Math.cos(min(.80,SEG/(1.5*r+.06))/2)),PN=new Float64Array(NP*3),PD=new Float64Array(NP),ST=new Uint8Array(NA),PA=new Int16Array(6000),PR=new Float64Array(3000);let np=0;
// Sol approché par un plan sous chaque point, une fois par pas
function plans(){const o=oct;for(let k=0;k<NA;k++)ST[k]=o.foot[k].t>=1&&o.swim<.3&&!(o.reach&&o.reach.arms.includes(k))?1:0;
 for(let i=0;i<NP;i++){const w=i*3,x=X[w],y=X[w+1],u=clamp((x+10)/20)*(GW-1),v=clamp((y+3)/12)*(GH-1),a=min(u|0,GW-2),b=min(v|0,GH-2),p=u-a,q=v-b,z=b*GW+a,h0=G[z],h1=G[z+1],h2=G[z+GW],h3=G[z+GW+1],g=(h0+(h1-h0)*p)*(1-q)+(h2+(h3-h2)*p)*q,gx=((h1-h0)*(1-q)+(h3-h2)*q)*(GW-1)/20,gy=((h2-h0)*(1-p)+(h3-h1)*p)*(GH-1)/12,l=1/sqrt(gx*gx+gy*gy+1);PN[w]=-gx*l;PN[w+1]=-gy*l;PN[w+2]=l;PD[i]=(g-gx*x-gy*y)*l}}
// Relief, vitre et corps ; les ventouses tiennent jusqu'à une certaine force, puis glissent.
function contacts(last){const o=oct;for(let k=0;k<NA;k++){const stick=ST[k];
 for(let i=2;i<NJ;i++){const n=k*NJ+i,w=n*3,r=RJ[i]*.86;let x=X[w],y=X[w+1],z=X[w+2],t=0;
  if(i>4)for(let q=0;q<4;q++){const B=BALL[q],dx=x-B[0],dy=y-B[1],dz=z-B[2],R=B[3]+RJ[i]*.9,d2=dx*dx+dy*dy+dz*dz;if(d2<R*R&&d2>1e-6){const d=sqrt(d2),c=(R-d)/d*.6;x+=dx*c;y+=dy*c;z+=dz*c}}
  const nx=PN[w],ny=PN[w+1],nz=PN[w+2],pen=PD[n]+r-(nx*x+ny*y+nz*z);if(pen>0){const c=min(pen,.09);x+=nx*c;y+=ny*c;z+=nz*c;t=1}else if(pen>-.08&&stick&&i>3){const c=pen*.06;x+=nx*c;y+=ny*c;z+=nz*c;t=1}
  const gy=y-GLASS-r*.82;if(gy<0){y=GLASS+r*.82;t=2}else if(gy<.12&&stick&&o.cl>.3&&i>3){y-=gy*.08;t=2}
  // ventouse : elle garde son point d'accroche, puis lâche si on tire trop
  if(!stick||!t||i<8||i>18)AF[n]=0;else if(AF[n]){let dx=AN[w]-x,dy=AN[w+1]-y,dz=AN[w+2]-z;const e=t===2?0:nx,f=t===2?1:ny,g=t===2?0:nz,m=dx*e+dy*f+dz*g;dx-=e*m;dy-=f*m;dz-=g*m;const d=dx*dx+dy*dy+dz*dz;if(d>.0110)AF[n]=0;else{const c=last?.55:.40;x+=dx*c;y+=dy*c;z+=dz*c}}else if(last){AF[n]=1;AN[w]=x;AN[w+1]=y;AN[w+2]=z}
  if(last){TC[n]=t;if(t){if(t===2){CN[w]=0;CN[w+1]=1;CN[w+2]=0}else{CN[w]=nx;CN[w+1]=ny;CN[w+2]=nz}}if(t&&!AF[n]){const ax=CN[w],ay=CN[w+1],az=CN[w+2];let dx=x-XP[w],dy=y-XP[w+1],dz=z-XP[w+2];const m=dx*ax+dy*ay+dz*az;dx-=ax*m;dy-=ay*m;dz-=az*m;const d=sqrt(dx*dx+dy*dy+dz*dz)||1e-9,hold=stick?mix(.0065,.0012,i/NJ):.0008,f=d<hold?1:hold/d;x-=dx*f;y-=dy*f;z-=dz*f}}
  X[w]=x;X[w+1]=y;X[w+2]=z}}}
// Les bras ne se traversent pas : boules englobantes, puis liste des points voisins, une fois par pas
function paires(){np=0;const L=4;for(let k=0;k<NA;k++)for(let q=0;q<NBK;q++){const u=(k*NBK+q)*4,i0=(k*NJ+4+q*L)*3;let x=0,y=0,z=0;for(let i=0;i<L;i++){x+=X[i0+i*3];y+=X[i0+i*3+1];z+=X[i0+i*3+2]}BK[u]=x/L;BK[u+1]=y/L;BK[u+2]=z/L;BK[u+3]=SEG*1.6+RC[4+q*L]}
 for(let a=0;a<NA*NBK;a++){const u=a*4,ka=a/NBK|0,qa=a%NBK;for(let c=a+1;c<NA*NBK;c++){const v=c*4,dx=BK[u]-BK[v],dy=BK[u+1]-BK[v+1],dz=BK[u+2]-BK[v+2],s=BK[u+3]+BK[v+3];if(dx*dx+dy*dy+dz*dz>s*s)continue;const kc=c/NBK|0,qc=c%NBK;
  for(let i=0;i<L;i++){const ia=4+qa*L+i,wa=(ka*NJ+ia)*3;for(let j=0;j<L;j++){const ic=4+qc*L+j;if(kc===ka&&ic-ia<5)continue;const wc=(kc*NJ+ic)*3,x=X[wa]-X[wc],y=X[wa+1]-X[wc+1],z=X[wa+2]-X[wc+2],r=RC[ia]+RC[ic];if(x*x+y*y+z*z<(r+.05)*(r+.05)&&np<2999){PA[np*2]=ka*NJ+ia;PA[np*2+1]=kc*NJ+ic;PR[np++]=r*1.07}}}}}}
function ecarte(){for(let p=0;p<np;p++){const a=PA[p*2]*3,c=PA[p*2+1]*3,x=X[a]-X[c],y=X[a+1]-X[c+1],z=X[a+2]-X[c+2],r=PR[p],d2=x*x+y*y+z*z;if(d2<r*r&&d2>1e-9){const d=sqrt(d2),f=(r-d)/d,m=RC[PA[p*2+1]%NJ]/r,n=1-m;X[a]+=x*f*m;X[a+1]+=y*f*m;X[a+2]+=z*f*m;X[c]-=x*f*n;X[c+1]-=y*f*n;X[c+2]-=z*f*n;const i=PA[p*2],j=PA[p*2+1];if(d<r*.9&&(TC[i]||TC[j])){const w=i%NJ>j%NJ?a:c,q=(TC[i]?i:j)*3,g=(r*.9-d)*.45;X[w]+=CN[q]*g;X[w+1]+=CN[q+1]*g;X[w+2]+=CN[q+2]*g}}}}
function moveArms(dt){const o=oct;gait(dt);const n=max(1,round(dt*60)),h=dt/n;for(let i=0;i<n;i++)sub(h);
 for(let k=0;k<NA;k++){const b=k*NJ,row=k*2*NS*4;for(let i=0;i<NS;i++){const s=i/(NS-1),fi=s*(NJ-1),q=min(floor(fi),NJ-2),t=fi-q,p0=(b+max(q-1,0))*3,p1=(b+q)*3,p2=p1+3,p3=(b+min(q+2,NJ-1))*3,t2=t*t,t3=t2*t,c0=-.5*t3+t2-.5*t,c1=1.5*t3-2.5*t2+1,c2=-1.5*t3+2*t2+.5*t,c3=.5*t3-.5*t2,w=row+i*4,z=w+NS*4;let ux=0;
   for(let d=0;d<3;d++){joints[w+d]=XR[p0+d]*c0+XR[p1+d]*c1+XR[p2+d]*c2+XR[p3+d]*c3;joints[z+d]=mix(DN[p1+d],DN[p2+d],t)}
   const l=hypot(XR[p2]-XR[p1],XR[p2+1]-XR[p1+1],XR[p2+2]-XR[p1+2]);joints[w+3]=RAD(s)*clamp(sqrt(SEG/(l||SEG)),.85,1.12)*(1+.04*sin(s*30-time*2+k))}}}
function moveBody(dt){const o=oct;let g=o.goal||PLACES.den;const climb=o.mode==='glass';
 if(o.path){const q=o.path;o.onGlass=false;q.t+=dt/q.d;const k=q.t<1?q.t*q.t*(3-2*q.t):1,x=mix(q.from[0],q.to[0],k),y=mix(q.from[1],q.to[1],k),z=mix(max(q.from[2],ground(x,y)+.45),ground(x,y)+.45,k)+1.35*sin(k*Math.PI)**.8*(q.from[2]>1.6?.35:1);const nv=[(x-o.p[0])/dt,(y-o.p[1])/dt,(z-o.p[2])/dt];o.v=o.v.map((v,i)=>mix(v,nv[i],1-exp(-dt*9)));o.p=[x,y,z];o.swim+=((q.t<.80?1:0)-o.swim)*(1-exp(-dt*(q.t<.8?8:4)));if(q.t>=1)o.path=null}
 else{o.swim*=exp(-dt*3);const still=o.mode==='strike'||o.mode==='eat';let want=[0,0,0];const pulse=.68+.32*sin(time*1.9);
  if(climb&&!o.onGlass){g=[g[0],GLASS+.80];if(o.p[1]<GLASS+1.0)o.onGlass=true}
  if(o.onGlass){const up=climb||still,gx=up?g[0]:o.p[0],gz=still?o.p[2]:climb?(g[2]||2.6):.55,dx=still?0:gx-o.p[0],dz=gz-o.p[2],d=hypot(dx,dz),sp=min(d*.8,.50)*pulse;if(d>.04){want[0]=dx/d*sp;want[2]=dz/d*sp}want[1]=(GLASS+mix(.80,.40,o.cl)+.02*sin(time*.9)-o.p[1])*2.4;if(!up&&o.p[2]<.95)o.onGlass=false}
  else{const dx=g[0]-o.p[0],dy=g[1]-o.p[1],d=hypot(dx,dy),sp=still?0:min(d*.9,o.mode==='hunt'||o.mode==='food'?.95:.52)*pulse;if(d>.05){want[0]=dx/d*sp;want[1]=dy/d*sp}if(o.mode==='strike'&&o.reach&&o.reach.t<1.2){const f=o.reach.point,x=f[0]-o.p[0],y=f[1]-o.p[1],l=hypot(x,y)||1;if(l>.35){want[0]=x/l*.32;want[1]=y/l*.32}}
   let q=0;for(let i=0;i<6;i++)q=max(q,ground(o.p[0]+cos(i*1.05)*.28,o.p[1]+sin(i*1.05)*.28));const low=o.mode==='rest'?.24:o.mode==='eat'?.27:o.mode==='hunt'?.30:.33;want[2]=(q+low+.03*sin(time*.9)-o.p[2])*2.6}
  const a=1-exp(-dt*2.6);for(let d=0;d<3;d++){o.v[d]+=(want[d]-o.v[d])*a;o.p[d]+=o.v[d]*dt}o.p[1]=max(o.p[1],GLASS+.34)}
 {// parachute : sur la fin du trajet, la couronne revient à plat et les bras s'ouvrent vers le sol
 o.par=o.path?sst(.52,.86,o.path.t):max(0,(o.par||0)-dt*2.5);const v0=norm([o.v[0],o.v[1],max(o.v[2],0)*.45+.06]),v=norm([v0[0]*(1-o.par),v0[1]*(1-o.par),mix(v0[2],1,o.par)]);if(o.reach)o.had=true;else if(o.had){o.had=false;o.land=max(o.land||0,1)}o.land=o.swim>.12?1.5:max(0,(o.land||0)-dt);const _=0,k=1-exp(-dt*5);o.vd=norm((o.vd||v).map((a,i)=>a+(v[i]-a)*k))}
 {const w=o.onGlass?sst(.42,1.25,o.p[2]-(ground(o.p[0],o.p[1])-.05)+(climb?.16:0)):0;o.clv+=((w-o.cl)*6-o.clv*4.6)*dt;o.cl=clamp(o.cl+o.clv*dt)}
 // regard : la proie, la direction de marche, ou toi
 let want=o.yaw;const pr=o.reach?.target||o.prey||food,E=o.E0,ve=o.v[1]*E[1]+o.v[2]*E[2];
 if(o.swim>.3||(o.tilt||0)>.15)want=o.yaw;else if(o.cl>.5)want=hypot(o.v[0],ve)>.10?atan2(ve,o.v[0]):-Math.PI/2+.5*sin(time*.17);else if(o.mode==='eat'||o.reach&&o.reach.got)want=o.yaw;else if(pr)want=atan2(pr.p[1]-o.p[1],pr.p[0]-o.p[0]);else if(climb||o.mode==='visit'&&hypot(g[0]-o.p[0],g[1]-o.p[1])<.8||o.mode==='rest'||o.flash>time)want=-Math.PI/2+.35*sin(time*.21)+(o.p[0]<0?.35:-.35);else if(hypot(o.v[0],o.v[1])>.08)want=atan2(o.v[1],o.v[0]);
 const e=turn(want-o.yaw);o.yawV+=(clamp(e*1.4,-1.1,1.1)*(o.cl>.5?.6:1)-o.yawV)*(1-exp(-dt*3));o.yaw+=o.yawV*dt;o.tilt=(o.tilt||0)+(o.swim*.88*(1-(o.par||0))-(o.tilt||0))*(1-exp(-dt*7));frameOf(o);
 // manteau : une masse molle qui suit avec retard, pèse un peu et ne traverse rien
 const sw=o.swim,vl=norm(norm([o.v[0],o.v[1],max(o.v[2],0)*.6+.15]).map((v,i)=>mix(v,o.U[i]*1.001,.65*(o.par||0)))),lean=o.mode==='visit'?.45:mix(o.mode==='rest'?1.05:.72,1.05,o.cl),rise=o.mode==='rest'?.55:.80;let ax=norm(o.F.map((f,i)=>-f*lean+o.U[i]*rise)),tp=norm(o.F.map((f,i)=>-f*(.95+.12*sin(time*.5))+o.U[i]*(.20+.10*sin(time*.37))));if(sw>.02){ax=norm(ax.map((a,i)=>mix(a,vl[i],sw)));tp=norm(tp.map((a,i)=>mix(a,vl[i],sw)))}
 const n=max(1,round(dt*60)),h=dt/n;for(let s=0;s<n;s++){const f1=95,f2=48,c1=exp(-h*9),c2=exp(-h*6);for(let d=0;d<3;d++){o.w1[d]=(o.w1[d]+((o.p[d]+ax[d]*.55-o.m1[d])*f1-(d===2?.5:0))*h)*c1;o.m1[d]+=(o.w1[d]+o.v[d]*.0)*h;o.w2[d]=(o.w2[d]+((o.m1[d]+tp[d]*.65-o.m2[d])*f2-(d===2?1.6:0))*h)*c2;o.m2[d]+=o.w2[d]*h}
  const lim=(m,w,r)=>{const g=ground(m[0],m[1])+r;if(m[2]<g){m[2]=g;w[2]=max(w[2],0)}if(m[1]<GLASS+r){m[1]=GLASS+r;w[1]=max(w[1],0)}};lim(o.m1,o.w1,.33);lim(o.m2,o.w2,.27);
  const fix=(a,m,L)=>{const x=m[0]-a[0],y=m[1]-a[1],z=m[2]-a[2],c=L/(hypot(x,y,z)||1);m[0]=a[0]+x*c;m[1]=a[1]+y*c;m[2]=a[2]+z*c};fix(o.p,o.m1,.55);fix(o.m1,o.m2,.65)}
 o.axis=norm(o.m1.map((v,i)=>v-o.p[i]));o.tip=norm(o.m2.map((v,i)=>v-o.m1[i]));
 o.breath+=dt*(o.swim>.3?7.5:o.mode==='eat'||o.mode==='strike'?3.4:o.mode==='rest'?1.5:2.1);o.blink-=dt;if(o.blink<0)o.blink=rnd(3,9);o.lid+=((o.blink<.16?1:o.swim>.3?.42:o.mode==='rest'?.26:o.mode==='hunt'?.04:.13)-o.lid)*(1-exp(-dt*(o.blink<.2?26:9)))}
const eyes=[{c:[0,0,0],f:[0,-1,0]},{c:[0,0,0],f:[0,-1,0]}];
const CA=new Float32Array(BC),SA=new Float32Array(BC),TW=new Float32Array(BR*BC),TB=new Float32Array(BR*BC),TR=new Float32Array(BR*BC);
for(let j=0;j<BC;j++){const a=j/BC*TAU,da=abs(turn(a-Math.PI/2));CA[j]=cos(a);SA[j]=sin(a);for(let i=0;i<BR;i++){const b=i/(BR-1),n=i*BC+j;TW[n]=sin(a*3+b*7);TB[n]=exp(-(((da-.98)/.42)**2))*exp(-(((b-.245)/.062)**2))*.135;TR[n]=exp(-(((da-.80)/.26)**2))*exp(-(((b-.285)/.030)**2))*.035}}
const WN=new Int32Array(WR*WC),WT=new Float32Array(WR*WC),WU=new Float32Array(WR*WC);for(let i=0;i<WR;i++)for(let j=0;j<WC;j++){const w=j/(WC-1),s=i/(WR-1)*(.37-.16*sin(w*Math.PI))*(NS-1);WN[i*WC+j]=floor(s)*4;WT[i*WC+j]=s%1;WU[i*WC+j]=sin(w*Math.PI)*.045*(i/(WR-1))}function buildBody(){const o=oct,side=norm(cross(o.U,o.F));let c=o.p.map((v,i)=>v-o.U[i]*.03);const Lb=1.40,br=sin(o.breath),puffy=.5+.5*br;const jetp=o.swim>.3?max(0,sin(o.breath)):0;let vi=0;const fr=[];
 const orth=(v,a)=>{const k=v[0]*a[0]+v[1]*a[1]+v[2]*a[2];return[v[0]-a[0]*k,v[1]-a[1]*k,v[2]-a[2]*k]};let bs;{const a=norm(o.axis);let w=orth(side,a);if(o.swim<.5&&dot(cross(a,w),o.U)<0)w=w.map(v=>-v);let q=orth(o.bs||side,a);if(hypot(...q)<.05)q=orth([a[1],-a[0],.01],a);q=norm(q);if(dot(q,w)<-.6*hypot(...w)){const t=cross(a,q);w=t.map(v=>v*(dot(t,w)<0?-1:1))}bs=o.bs=norm(orth(q.map((v,i)=>v+w[i]*.13),a))}o.sf=(o.sf||0)+((o.p[0]<0?1:-1)-(o.sf||0))*.05;
 for(let i=0;i<BR;i++){const b=i/(BR-1),k=sst(.12,.62,b),ax=norm(o.axis.map((a,d)=>mix(a,o.tip[d],k)));if(i)for(let d=0;d<3;d++)c[d]+=ax[d]*Lb/(BR-1);bs=norm(orth(bs,ax));const dr=cross(ax,bs);const m=sst(.38,.55,b);let r=profile(b)*(1+m*(.055*br-.13*jetp));r+=o.swim*max(0,.292-r)*exp(-(((b-.36)/.11)**2));r*=1+.05*sst(.30,.40,b)*sst(.52,.40,b)*puffy*1.8;fr.push([c.slice(),ax,dr,r,bs]);
  const s0=bs[0],s1=bs[1],s2=bs[2],d0=dr[0],d1=dr[1],d2=dr[2],cx=c[0],cy=c[1],cz=c[2],fl=1-.17*m,bb=1+o.bumps;
  for(let j=0;j<BC;j++){const ca=CA[j],sa=SA[j],q=r*(1+.035*TW[vi]*m)+TB[vi]+TR[vi]*bb,h=sa*fl-(sa<0?m*.10*sa:0),w=vi*3,u=vi*4;bodyV[w]=cx+(s0*ca+d0*h)*q;bodyV[w+1]=cy+(s1*ca+d1*h)*q;bodyV[w+2]=cz+(s2*ca+d2*h)*q;bodyR[u]=ca*r*1.15;bodyR[u+1]=b*Lb;bodyR[u+2]=sa*r*1.15+2;bodyR[u+3]=abs(sa);vi++}}
 const EX=[];for(let k=0;k<NA;k++){const A=k*2*NS*4+20,T=norm([0,1,2].map(d=>joints[A+4+d]-joints[A-4+d])),v=radial(o,armAngle(o,k)).map((x,d)=>x+o.U[d]),q=dot(v,T);EX.push(norm(v.map((x,d)=>x-T[d]*q)))}
 const f6=fr[6],ab=f6[1].map((v,d)=>v+o.U[d]),kk=1/max(1+dot(f6[1],o.U),.08);for(let j=0;j<BC;j++){const e0=[0,1,2].map(d=>f6[4][d]*CA[j]+f6[2][d]*SA[j]),g0=dot(e0,o.U)*kk,e1=e0.map((v,d)=>v-ab[d]*g0),ph=atan2(dot(e1,o.E2),dot(e1,o.E1)),q=((turn(ph-o.yaw)/TAU*NA-.5)%NA+NA)%NA,k=floor(q),t=q-k,A=k%NA*2*NS*4,B=(k+1)%NA*2*NS*4,sg=5,rim=[0,0,0];for(let d=0;d<3;d++){const e=sg*4,f=joints[A+e+d]+EX[k%NA][d]*joints[A+e+3]*.88,g=joints[B+e+d]+EX[(k+1)%NA][d]*joints[B+e+3]*.88;rim[d]=mix(f,g,t*t*(3-2*t))-o.U[d]*.035*sin(t*Math.PI)}
  for(let i=0;i<7;i++){const e=1-i/7,m=e*e*(3-2*e),v=(i*BC+j)*3;for(let d=0;d<3;d++)bodyV[v+d]=mix(bodyV[v+d],rim[d],m);bodyR[(i*BC+j)*4+1]-=m*.16}}
 normals(0,BR,BC,true);for(let i=0;i<BR;i++)for(let j=0;j<BC;j++){const v=(i*BC+j)*3,p=fr[min(i,BR-3)][0];if((bodyV[v]-p[0])*bodyN[v]+(bodyV[v+1]-p[1])*bodyN[v+1]+(bodyV[v+2]-p[2])*bodyN[v+2]<0){bodyN[v]*=-1;bodyN[v+1]*=-1;bodyN[v+2]*=-1}}
 // yeux
 {const i=round(.245*(BR-1)),[p,ax,dr,r,sd]=fr[i];for(const s of[0,1]){const an=Math.PI/2+(s?1:-1)*.98,ca=cos(an),sa=sin(an),out=norm([0,1,2].map(d=>sd[d]*ca+dr[d]*sa*.9)),q=r+.050;const e=eyes[s];const qe=q-.026*o.swim;e.c=p.map((v,d)=>v+out[d]*qe+ax[d]*.012);const pr=o.reach?.target||o.prey||food;let l=pr?norm([pr.p[0]-e.c[0],pr.p[1]-e.c[1],pr.p[2]-e.c[2]]):norm([-e.c[0]*.5+(pointer?pointer[0]*5:0),-12-e.c[1],3-e.c[2]+(pointer?pointer[1]*3:0)]);const want=norm([0,1,2].map(d=>out[d]*1.0+l[d]*.72));e.f=norm(e.f.map((v,d)=>v+(want[d]-v)*.16));e.u=norm([0,1,2].map(d=>(d===2?1:0)+dr[d]*.25))}}
 // membrane entre les bras
 for(let k=0;k<NA;k++){const A=k*2*NS*4,B=((k+1)%NA)*2*NS*4,base=vi;for(let i=0;i<WR;i++)for(let j=0;j<WC;j++){const q=i*WC+j,w=j/(WC-1),n=WN[q],t=WT[q],g=vi*3,up=WU[q],k0=.72-.30*i/(WR-1),a0=A+n,b0=B+n,ra=joints[a0+3]*k0,rb=joints[b0+3]*k0;for(let d=0;d<3;d++){const x=joints[a0+d],y=joints[b0+d],a=x+(joints[a0+4+d]-x)*t+joints[a0+NS*4+d]*ra,b=y+(joints[b0+4+d]-y)*t+joints[b0+NS*4+d]*rb;bodyV[g+d]=a+(b-a)*w+o.U[d]*up}const u=vi*4;bodyR[u]=(k+w)*.30;bodyR[u+1]=i*.115;bodyR[u+2]=(k+w)*.30;bodyR[u+3]=-1;vi++}normals(base,WR,WC,false)}
 // siphon
 {const[p,ax,dr,r,sd]=fr[round(.37*(BR-1))],s=o.sf,out=norm([0,1,2].map(d=>sd[d]*.75*s-dr[d]*.62)),dir=norm([0,1,2].map(d=>out[d]*.8-ax[d]*.65)),a1=norm(cross(dir,ax)),a2=cross(dir,a1),base=vi;for(let i=0;i<SR;i++)for(let j=0;j<SC;j++){const t=i/(SR-1),a=j/SC*TAU,q=(.082-.050*t+(i===SR-1?.008:0))*(1+.14*max(0,-br)*t),g=vi*3;for(let d=0;d<3;d++)bodyV[g+d]=p[d]+out[d]*r*.62+dir[d]*t*(.26-.08*o.swim)+(a1[d]*cos(a)+a2[d]*sin(a))*q;const u=vi*4;bodyR[u]=j/SC*.5;bodyR[u+1]=t*.3;bodyR[u+2]=j*.05;bodyR[u+3]=.6;vi++}normals(base,SR,SC,true)}
 {const base=vi,q=.5+.5*sin(time*.8);for(let i=0;i<OR;i++)for(let j=0;j<OC;j++){const t=i/(OR-1),a=j/OC*TAU,e=radial(o,a),R=mix(.215,.004,t),pl=1+.10*sin(a*8)*(1-t)*t*4,z=-.085-.050*sst(.15,.62,t)+.085*sst(.66,1,t)-.01*q*t+.008*sin(a*12)*sst(.3,.6,t),g=vi*3;for(let d=0;d<3;d++)bodyV[g+d]=o.p[d]+e[d]*R*pl+o.U[d]*z;const u=vi*4;bodyR[u]=a/TAU*3;bodyR[u+1]=t;bodyR[u+2]=a/TAU*3;bodyR[u+3]=-2;vi++}normals(base,OR,OC,true)}}
function normals(base,rows,cols,closed){const tx=oct.tip[0],ty=oct.tip[1],tz=oct.tip[2],V=bodyV,N=bodyN;for(let i=0;i<rows;i++){const ru=(base+(i?i-1:0)*cols)*3,rd=(base+(i<rows-1?i+1:i)*cols)*3,rr=(base+i*cols)*3;for(let j=0;j<cols;j++){const jl=j?j-1:closed?cols-1:0,jr=j<cols-1?j+1:closed?0:j,u0=ru+j*3,u1=rd+j*3,v0=rr+jl*3,v1=rr+jr*3,ax=V[u1]-V[u0],ay=V[u1+1]-V[u0+1],az=V[u1+2]-V[u0+2],bx=V[v1]-V[v0],by=V[v1+1]-V[v0+1],bz=V[v1+2]-V[v0+2];let x=by*az-bz*ay,y=bz*ax-bx*az,z=bx*ay-by*ax,l=sqrt(x*x+y*y+z*z);const w=rr+j*3;if(l<1e-9){x=tx;y=ty;z=tz;l=1}l=1/l;N[w]=x*l;N[w+1]=y*l;N[w+2]=z*l}}}
// ---------------------------------------------------------------- poissons
const KINDS={
 anthias:{n:13,size:[.40,.52],speed:.55,home:[4.1,1.7,3.3],spread:[2.0,.8,.9],fin:[.80,.46,.38,26],gloss:.35,eye:[.105,.40],eyeC:[.75,.45,.15],h:.175,th:.070,tail:.34,fork:.62,dors:.13,top:[0,.088,.140,.168,.175,.165,.13,.075,.045],bot:[0,.075,.112,.136,.145,.135,.10,.060,.043]},
 castagnole:{n:20,size:[.30,.38],speed:.62,home:[.2,5.0,4.0],spread:[3.0,1.4,.9],fin:[.10,.085,.075,20],gloss:.30,eye:[.105,.42],eyeC:[.55,.5,.42],h:.2,th:.080,tail:.32,fork:.75,dors:.10,top:[0,.108,.166,.198,.205,.185,.135,.07,.040],bot:[0,.090,.145,.182,.195,.175,.125,.065,.038]},
 sar:{n:4,size:[.95,1.15],speed:.42,home:[-.2,2.1,3.0],spread:[4.4,1.0,1.1],fin:[.55,.58,.55,30],gloss:.85,eye:[.115,.40],eyeC:[.72,.66,.45],h:.23,th:.082,tail:.25,fork:.55,dors:.09,top:[0,.135,.196,.226,.232,.205,.140,.065,.038],bot:[0,.095,.148,.178,.188,.165,.115,.058,.036]},
 girelle:{n:4,size:[.55,.70],speed:.60,home:[2.2,2.0,1.5],spread:[3.2,1.3,.6],fin:[.10,.42,.60,24],gloss:.45,eye:[.095,.42],eyeC:[.8,.35,.12],h:.13,th:.066,tail:.22,fork:.35,dors:.055,top:[0,.066,.092,.108,.115,.110,.092,.066,.050],bot:[0,.058,.084,.102,.110,.104,.086,.062,.048]}};
let fishes=[],food=null,pointer=null;
function lerpArr(a,t){const x=clamp(t)*(a.length-1),i=min(floor(x),a.length-2),f=x-i,p=a[max(i-1,0)],b=a[i],c=a[i+1],d=a[min(i+2,a.length-1)];return max(0,.5*(2*b+(c-p)*f+(2*p-5*b+4*c-d)*f*f+(3*b-p-3*c+d)*f*f*f))}
function fishMesh(K){const A=[],N=[],U=[],I=[];const nu=K.size[1]<.6?18:26,nv=K.size[1]<.6?12:16;
 for(let i=0;i<nu;i++){const u=(i/(nu-1))**1.12,x=.5-u,sn=u<.125?sqrt(max(0,1-(1-u/.125)**2)):1,tp=u<.125?max(.010,K.top[1]*sn):lerpArr(K.top,u),bt=u<.125?max(.010,K.bot[1]*sn):lerpArr(K.bot,u),th=K.th*sqrt(clamp(u*9))*(1-sst(.45,1,u)*.80)*(i===0?.3:1);for(let j=0;j<=nv;j++){const a=j/nv*TAU,s=sin(a),c=cos(a);const z=c>0?c*tp:c*bt,y=s*th*(abs(s)**.15)*(1-.25*max(-c,0));A.push(x,y,z);const du=1e-3;N.push(0,0,0);U.push(u,(1-c)/2*.94+.03,0)}}
 I.push(...grid(nu,nv+1));
 for(let i=0;i<nu;i++)for(let j=0;j<=nv;j++){const q=(a,b)=>(clamp(a,0,nu-1)*(nv+1)+(b+nv)%nv)*3,a=q(i-1,j),b=q(i+1,j),c=q(i,j-1),d=q(i,j+1),e=[A[b]-A[a],A[b+1]-A[a+1],A[b+2]-A[a+2]],f=[A[d]-A[c],A[d+1]-A[c+1],A[d+2]-A[c+2]],n=norm(cross(e,f)),w=(i*(nv+1)+j)*3,sg=(n[1]*A[w+1]+n[2]*A[w+2])<0?-1:1;N[w]=n[0]*sg;N[w+1]=n[1]*sg;N[w+2]=n[2]*sg}
 const body=I.length,fin=(fn,nu,nv,part,nrm)=>{const b=A.length/3;for(let i=0;i<nu;i++)for(let j=0;j<nv;j++){const u=i/(nu-1),v=j/(nv-1),p=fn(u,v);A.push(...p);N.push(...nrm);U.push(u,v,part)}I.push(...grid(nu,nv,b))};
 fin((u,v)=>{const x=mix(.22,-.36,u),b=lerpArr(K.top,.5-x);return[x-v*.055,0,b*.93+v*K.dors*(.55+.45*sin(u*2.6+.35))*(u<.03?.6:1)]},22,4,1,[0,1,0]);
 fin((u,v)=>{const x=mix(-.06,-.37,u),b=lerpArr(K.bot,.5-x);return[x-v*.06,0,-b*.93-v*K.dors*.92*(1-.45*u)]},14,4,1,[0,1,0]);
 fin((u,v)=>{const a=(u-.5)*2,l=K.tail*(1-K.fork*(1-abs(a))**1.0*.75);return[-.47-v*l*(1-.10*abs(a)),0,a*(.036+v*K.tail*.62)]},18,6,1,[0,1,0]);
 for(const s of[1,-1]){fin((u,v)=>[.235-v*.155+u*.02,s*(K.th*.86+v*.085),-.035+(u-.5)*(.03+v*.11)-v*.05],8,4,2,[0,s,.2]);fin((u,v)=>[.16-v*.11-u*.04,s*(.018+v*.03),-lerpArr(K.bot,.34+u*.04)*.9-v*.10],6,3,1,[0,s,0])}
 return{A:new Float32Array(A),N:new Float32Array(N),U:new Float32Array(U),I,body}}
function spawn(kind,K,off){const h=K.home,s=random()<.5?-1:1;return{kind,K,size:rnd(...K.size),p:off?[s*rnd(9.5,11),rnd(2,5),rnd(2,4)]:[h[0]+rnd(-1,1)*K.spread[0],h[1]+rnd(-1,1)*K.spread[1],h[2]+rnd(-1,1)*K.spread[2]],v:[rnd(-.4,.4),0,0],yaw:random()<.5?0:Math.PI,pitch:0,phase:random()*9,amp:.05,bend:0,roll:0,seed:random()*100,vary:random(),scare:0}}
function grip(R){const p=[0,0,0];for(const k of R.arms)for(let d=0;d<3;d++)p[d]+=(XR[(k*NJ+R.ix)*3+d]-DN[(k*NJ+R.ix)*3+d]*.05)/3;p[1]+=.05;return p}
const GORG=[-1.75,3.4,2.85];
function moveFish(dt){const prey=oct.mode==='hunt'?oct.prey:null;for(const k in KINDS){const K=KINDS[k];K.c=[K.home[0]+K.spread[0]*.75*sin(time*.043*(1+K.speed)+K.n),K.home[1]+K.spread[1]*.7*sin(time*.031+K.n*2),K.home[2]+K.spread[2]*.6*sin(time*.037+K.n*3)]}
 const hunting=oct.mode==='strike';
 for(let a=0;a<fishes.length;a++){const f=fishes[a],K=f.K;if(f.gone){if(time>f.gone){const n=spawn(f.kind,K,true);Object.assign(f,n,{gone:0,held:false})}continue}
  if(f.held){const R=oct.reach;if(R){f.p=grip(R);f.roll+=dt*(R.t<1.3?sin(time*24)*9:.8);f.amp=mix(.22,.0,sst(.4,1.6,R.t));f.phase+=dt*32;f.shrink=1-.25*sst(.4,.8,R.t)-.45*sst(1.3,2.0,R.t)}else f.held=false;continue}
  f.shrink=1;let ax=(K.c[0]-f.p[0])*.16+swell(f.p[0],f.p[1])*.16,ay=(K.c[1]-f.p[1])*.22,az=(K.c[2]-f.p[2])*.22;const s=f.seed;ax+=.55*sin(time*.23+s)+.3*sin(time*.61+s*2);ay+=.22*sin(time*.29+s*3);az+=.16*sin(time*.37+s*1.7);
  let nx=0,ny=0,nz=0,vx=0,vy=0,c=0;for(let b=0;b<fishes.length;b++){if(a===b)continue;const g=fishes[b];if(g.gone||g.held)continue;const dx=f.p[0]-g.p[0],dy=f.p[1]-g.p[1],dz=f.p[2]-g.p[2],d2=dx*dx+dy*dy+dz*dz,m=(f.size+g.size)*(f.kind==='sar'&&g.kind==='sar'?1.05:.62);if(d2<m*m){const w=(m*m-d2)/(m*m)/(sqrt(d2)+.05);nx+=dx*w;ny+=dy*w;nz+=dz*w}if(g.kind===f.kind&&d2<2.2){vx+=g.v[0];vy+=g.v[1];c++}}
  ax+=nx*3;ay+=ny*2.4;az+=nz*3;if(c){ax+=(vx/c-f.v[0])*.9;ay+=(vy/c-f.v[1])*.6}
  const ox=f.p[0]-oct.p[0],oy=f.p[1]-oct.p[1],oz=f.p[2]-oct.p[2]-.3,od=hypot(ox,oy,oz),rr=hunting?2.6:oct.swim>.3?2.1:oct.mode==='hunt'?1.25:1.7;if(od<rr){const w=(rr-od)/od*(hunting?9:2.6);ax+=ox*w;ay+=oy*w;az+=oz*w;if(hunting||oct.swim>.3)f.scare=max(f.scare,1.2)}
  if(pointer&&pointer[2]>time){const d=f.p[1]+12,px=pointer[0]*d,pz=3+pointer[1]*.5625*d,dx=f.p[0]-px,dz=f.p[2]-pz,q=hypot(dx,dz);if(q<1.1){ax+=dx/q*(1.1-q)*6;az+=dz/q*(1.1-q)*4;f.scare=max(f.scare,.5)}}
  if(f.p[1]>GORG[1]-.7){const k=(GORG[1]+12)/(f.p[1]+12),x=f.p[0]*k-GORG[0],z=3+(f.p[2]-3)*k-GORG[2],q=hypot(x,z),m=f.size*.5*k+1.0;if(q<m){const w=(m-q)/max(q,.1)*5;ax+=x*w;az+=z*w}}
  if(f===prey&&hypot(f.p[0]-oct.p[0],f.p[1]-oct.p[1])<3.6)az-=max(0,f.p[2]-oct.p[2]-.25)*3.4;
  const gz=ground(f.p[0]+f.v[0]*.5,f.p[1]+f.v[1]*.5)+f.size*.42+.12;if(f.p[2]<gz+.5)az+=(gz+.5-f.p[2])*3.2;if(f.p[2]>5.4)az-=(f.p[2]-5.4)*3;if(f.p[1]<-.4)ay+=(-.4-f.p[1])*3;if(f.p[1]>7.2)ay-=(f.p[1]-7.2)*3;const lim=.5*(f.p[1]+12)+.8;if(abs(f.p[0])>lim)ax-=Math.sign(f.p[0])*(abs(f.p[0])-lim)*2.4;
  f.scare=max(0,f.scare-dt);const top=K.speed*(1+f.scare*3.2);f.v[0]+=ax*dt;f.v[1]+=ay*dt*.8;f.v[2]+=az*dt*.7;const dr=exp(-dt*.55);f.v[0]*=dr;f.v[1]*=dr;f.v[2]*=exp(-dt*1.5);let sp=hypot(f.v[0],f.v[1],f.v[2]);if(sp>top){const m=mix(1,top/sp,1-exp(-dt*5));f.v=f.v.map(v=>v*m);sp*=m}if(sp<K.speed*.28){f.v[0]+=cos(f.yaw)*dt*.5;f.v[1]+=sin(f.yaw)*dt*.3}
  for(let d=0;d<3;d++)f.p[d]+=f.v[d]*dt;f.p[2]=max(f.p[2],gz-.1);
  const e=turn(atan2(f.v[1]*.8,f.v[0])-f.yaw),w=clamp(e*3,-3.4,3.4);f.yaw+=w*dt;f.bend+=(clamp(-w*.13,-.34,.34)-f.bend)*(1-exp(-dt*6));f.pitch+=(clamp(f.v[2]/(hypot(f.v[0],f.v[1])+.25),-.55,.55)-f.pitch)*(1-exp(-dt*3));f.roll+=(-w*.05-f.roll)*(1-exp(-dt*4));
  f.phase+=dt*(4.5+sp*11/max(f.size,.3)*.55);f.amp+=((.035+min(sp*.085,.13))-f.amp)*(1-exp(-dt*3))}
 if(food){const f=food;if(f.held&&oct.reach)f.p=grip(oct.reach);else{f.t+=dt;const g=ground(f.p[0],f.p[1])+.07;f.v[2]=max(f.v[2]-dt*.8,-.62);f.p[2]=max(g,f.p[2]+f.v[2]*dt);f.p[0]+=sin(f.t*2.3)*.10*dt*(f.p[2]>g+.05?1:0);f.roll+=((Math.PI/2)-f.roll)*dt*.8;f.yaw+=dt*.3*(f.p[2]>g+.05?1:0)}}}
// ---------------------------------------------------------------- particules et bulles
const ND=190,dots=new Float32Array(ND*4),dk=new Float32Array(ND),dv=[];let nextBub=0;
function initDots(){for(let i=0;i<ND;i++){const b=i>=136;dk[i]=b?1:0;dots.set(b?[0,-50,0,0]:i<8?[rnd(-3,3),rnd(-6.5,-4),rnd(1,5),rnd(.028,.055)]:[rnd(-8,8),rnd(-3,8),rnd(0,6.2),.008+.026*random()**2.2],i*4);dv[i]={s:random()*99,life:0}}}
function puff(x,y,z,r){for(let i=136;i<ND;i++)if(dots[i*4+1]<-20){dots.set([x,y,z,r||rnd(.018,.06)],i*4);dv[i].v=0;return}}
function moveDots(dt){for(let i=0;i<ND;i++){const w=i*4,s=dv[i].s;if(i<136){dots[w]+=(.03+.03*sin(time*.21+s)+.13*swell(dots[w],dots[w+1]))*dt;dots[w+1]+=.03*sin(time*.17+s*2)*dt;dots[w+2]+=(-.022+.05*sin(time*.27+s*3))*dt;if(dots[w]>8.5)dots[w]=-8.5;if(dots[w+2]<.05)dots[w+2]=6}
  else if(dots[w+1]>-20){dv[i].v=min((dv[i].v||0)+dt*1.4,.75+dots[w+3]*9);dots[w+2]+=dv[i].v*dt;dots[w]+=sin(time*5+s)*.12*dt;if(dots[w+2]>6.6)dots[w+1]=-50}}
 if(time>nextBub){nextBub=time+(random()<.75?rnd(.10,.35):rnd(5,14));puff(5.05+rnd(-.05,.05),2.9,ground(5.05,2.9)+.1)}}
// ---------------------------------------------------------------- mémoire du compagnon
function save(){try{localStorage.setItem('raspytv-pieuvre',JSON.stringify({hunger:oct.hunger,joy:oct.joy,eaten:oct.eaten,at:Date.now()}))}catch{}}
function restore(){try{const s=JSON.parse(localStorage.getItem('raspytv-pieuvre'));if(s){oct.hunger=clamp(s.hunger+(Date.now()-s.at)/1000/14400,0,.95);oct.joy=clamp(s.joy-(Date.now()-s.at)/1000/86400,.1,1);oct.eaten=s.eaten||0}}catch{}}
// ---------------------------------------------------------------- rendu
let geo={},fbo,shTex,jTex,light=1,LW,LH,lit,low;
async function init(canvas){cv=canvas;gl=cv.getContext('webgl2',{alpha:false,depth:true,stencil:false,antialias:false,powerPreference:'high-performance',preserveDrawingBuffer:false});if(!gl)throw Error('WebGL2 indisponible');
 const names=['fond.webp','profondeur.png','infos.png','caustiques.png','peau-claire.png','peau-sombre.png','peau-masques.png','peau-relief.png','ecailles.png',...Object.keys(KINDS).map(k=>k+'.png')],im=Object.fromEntries((await Promise.all(names.map(async n=>[n,await image(n)]))));
 const rel=await image('relief.png'),c2=document.createElement('canvas');c2.width=GW;c2.height=GH;const x2=c2.getContext('2d',{willReadFrequently:true});x2.drawImage(rel,0,0);const px=x2.getImageData(0,0,GW,GH).data;G=new Float32Array(GW*GH);for(let i=0;i<G.length;i++)G[i]=(px[i*4]*256+px[i*4+1])/65535*8-1;if(cv!==canvas||!gl)throw Error('ouverture abandonnée');
 {let f=im['fond.webp'];if(f.naturalWidth>cv.width){const c=document.createElement('canvas');c.width=cv.width;c.height=cv.height;const x=c.getContext('2d');x.imageSmoothingQuality='high';x.drawImage(f,0,0,c.width,c.height);f=c}T.back=texture(f,{mip:false,wrap:false})}T.depth=texture(im['profondeur.png'],{mip:false,wrap:false,nearest:true,rg:true});T.info=texture(im['infos.png'],{mip:false,wrap:false});T.caus=texture(im['caustiques.png']);T.scales=texture(im['ecailles.png']);for(const k in KINDS)T[k]=texture(im[k+'.png'],{wrap:false});
 P={low:prog(VS_FULL,FS_LOW),light:prog(VS_FULL,FS_LIGHT),comp:prog(VS_UP,FS_COMP),bake:prog(VS_FULL,FS_BAKE),arm:prog(VS_ARM,FS_SKIN(false)),core:prog(VS_CORE,FS_CORE),coreB:prog(VS_COREB,FS_CORE),body:prog(VS_BODY,FS_SKIN(1)),web:prog(VS_BODY,FS_SKIN(2)),suck:prog(VS_SUCK,FS_SUCK),eye:prog(VS_EYE,FS_EYE),fish:prog(VS_FISH,FS_FISH(false)),petit:prog(VS_FISH,FS_FISH(true)),dot:prog(VS_DOT,FS_DOT)};
 {const src=['claire','sombre','masques','relief'].map(k=>texture(im[`peau-${k}.png`],{mip:false})),p=prog(VS_FULL,FS_PACK),fb=gl.createFramebuffer();
 const pack=(a,b,mode)=>{const t=gl.createTexture(),S=1024;gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,t);gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA8,S,S,0,gl.RGBA,gl.UNSIGNED_BYTE,null);gl.bindFramebuffer(gl.FRAMEBUFFER,fb);gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,t,0);gl.viewport(0,0,S,S);gl.useProgram(p.p);gl.uniform1i(p.u.mode,mode);bind(0,a,p.u.a);bind(1,b,p.u.b);gl.disable(gl.BLEND);gl.disable(gl.DEPTH_TEST);gl.bindVertexArray(null);gl.drawArrays(gl.TRIANGLES,0,3);
  bind(0,t);gl.generateMipmap(gl.TEXTURE_2D);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);return t};
 T.skinL=pack(src[0],src[2],0);T.skinD=pack(src[1],src[2],1);T.relief=pack(src[3],src[3],2);src.forEach(t=>gl.deleteTexture(t));gl.deleteFramebuffer(fb)}
 const AC=16,a=[];for(let k=0;k<NA;k++)for(let i=0;i<NS;i++)for(let j=0;j<AC;j++)a.push(k,i,j/AC*TAU);let I=[];for(let k=0;k<NA;k++)I=I.concat(grid(NS,AC,k*NS*AC,true));{const q=[];for(let k=0;k<NA;k++){const b=k*NS*AC;for(let i=0;i<NS-3;i+=3)for(let j=0;j<AC;j+=4){const n=(j+4)%AC;q.push(b+i*AC+j,b+i*AC+n,b+(i+3)*AC+j,b+i*AC+n,b+(i+3)*AC+n,b+(i+3)*AC+j)}}geo.armN=I.length;geo.armS=q.length;geo.arm=vao([[0,3,new Float32Array(a)]],I.concat(q))}
 I=grid(BR,BC,0,true);for(let k=0;k<NA;k++)I=I.concat(grid(WR,WC,BR*BC+k*WR*WC));I=I.concat(grid(SR,SC,BR*BC+NA*WR*WC,true));I=I.concat(grid(OR,OC,BR*BC+NA*WR*WC+SR*SC,true));geo.body=vao([[0,3,bodyV,0,1],[1,3,bodyN,0,1],[2,4,bodyR,0,1]],I);
 const s=[],prf=[[1,0],[1.0,.34],[.80,.33],[.50,.27],[.12,.15]];for(const[r,z]of prf)for(let j=0;j<8;j++)s.push(cos(j/8*TAU)*r,sin(j/8*TAU)*r,z);geo.suck=vao([[0,3,new Float32Array(s)],[1,1,vues,1,1]],grid(5,8,0,true));
 const e=[];for(let i=0;i<=12;i++)for(let j=0;j<20;j++){const f=i/12*Math.PI*.62,g=j/20*TAU;e.push(sin(f)*cos(g),sin(f)*sin(g),cos(f))}geo.eye=vao([[0,3,new Float32Array(e)]],grid(13,20,0,true));
 for(const k in KINDS){const m=fishMesh(KINDS[k]),n=KINDS[k].n+1;KINDS[k].i0=new Float32Array(n*4);KINDS[k].i1=new Float32Array(n*4);KINDS[k].i2=new Float32Array(n*4);geo[k]=vao([[0,3,m.A],[1,3,m.N],[2,3,m.U],[3,4,KINDS[k].i0,1,1],[4,4,KINDS[k].i1,1,1],[5,4,KINDS[k].i2,1,1]],m.I);geo[k].body=m.body}
 initDots();geo.dot=vao([[0,4,dots,0,1],[1,1,dk]]);
 jTex=gl.createTexture();gl.bindTexture(gl.TEXTURE_2D,jTex);gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA32F,NS,NA*2,0,gl.RGBA,gl.FLOAT,null);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.NEAREST);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.NEAREST);
 shTex=gl.createTexture();gl.bindTexture(gl.TEXTURE_2D,shTex);gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA8,512,256,0,gl.RGBA,gl.UNSIGNED_BYTE,null);gl.generateMipmap(gl.TEXTURE_2D);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
 fbo=gl.createFramebuffer();gl.bindFramebuffer(gl.FRAMEBUFFER,fbo);gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,shTex,0);
 const tgt=mktgt=(w,h)=>{const t=gl.createTexture();gl.bindTexture(gl.TEXTURE_2D,t);gl.texStorage2D(gl.TEXTURE_2D,1,gl.RGBA8,w,h);for(const[k,v]of[[gl.TEXTURE_MIN_FILTER,gl.LINEAR],[gl.TEXTURE_MAG_FILTER,gl.LINEAR],[gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE],[gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE]])gl.texParameteri(gl.TEXTURE_2D,k,v);const f=gl.createFramebuffer();gl.bindFramebuffer(gl.FRAMEBUFFER,f);gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,t,0);return{t,f,w,h}};
 LW=opts.low||480;LH=LW*9/16;lit=tgt(LW,LH);low=tgt(160,180);
bake();
 if(!fishes.length){restore();oct.p[2]=ground(oct.p[0],oct.p[1])+.35;resetOctopus();for(const k in KINDS)for(let i=0;i<KINDS[k].n;i++)fishes.push(spawn(k,KINDS[k]));setMode('rest',9,PLACES.den);for(let i=0;i<90;i++)step(1/30)}ready=true}
function step(dt){time+=dt;think(dt);moveBody(dt);moveArms(dt);moveFish(dt);moveDots(dt)}
function use(p,sh){gl.useProgram(p.p);const u=p.u;if(u.shadow)gl.uniform1i(u.shadow,sh?1:0);if(u.t)gl.uniform1f(u.t,time);if(u.light)gl.uniform1f(u.light,light);if(u.res)gl.uniform2f(u.res,cv.width,cv.height);if(u.caus)bind(0,T.caus,u.caus);if(u.depthMap)bind(1,T.depth,u.depthMap);if(u.joints)bind(2,jTex,u.joints);if(u.clear_){bind(3,T.skinL,u.clear_);bind(4,T.relief,u.relief);bind(5,T.skinD,u.dark_);bind(7,sh?null:shTex,u.shadeMap)}if(u.mood)gl.uniform4fv(u.mood,oct.mood);if(u.crown)gl.uniform3fv(u.crown,oct.p);if(u.upv)gl.uniform3fv(u.upv,oct.U);if(u.bumps)gl.uniform1f(u.bumps,oct.bumps);return u}
const skip=new Set(),CULL=1028;
function drawOctopus(sh){if(skip.has('oct')||sh&&skip.has('shadow'))return;// du plus lointain au plus proche : les bords fondus laissent voir ce qui est derrière
 const near=oct.J.map((j,k)=>[min(j[6][1],j[14][1],j[22][1]),k]);near.push([oct.p[1],-1]);near.sort((a,b)=>b[0]-a[0]);const part=geo.armN/NA;let u,cur=0;if(sh){use(P.arm,sh);gl.bindVertexArray(geo.arm.v);gl.drawElements(gl.TRIANGLES,geo.armS,gl.UNSIGNED_SHORT,geo.armN*2);use(P.body,sh);gl.bindVertexArray(geo.body.v);gl.drawElements(gl.TRIANGLES,(BR-1)*BC*6,gl.UNSIGNED_SHORT,0);return}
 gl.colorMask(false,false,false,false);gl.disable(gl.BLEND);gl.enable(gl.CULL_FACE);gl.cullFace(CULL);use(P.core);gl.bindVertexArray(geo.arm.v);gl.drawElements(gl.TRIANGLES,geo.armN,gl.UNSIGNED_SHORT,0);gl.disable(gl.CULL_FACE);gl.enable(gl.BLEND);gl.colorMask(true,true,true,true);if(!skip.has('suck')&&nvues){use(P.suck);gl.bindVertexArray(geo.suck.v);gl.drawElementsInstanced(gl.TRIANGLES,geo.suck.n,gl.UNSIGNED_SHORT,0,nvues)}
 for(const[,k]of near){const w=k<0?2:1;if(w!==cur){u=use(w===2?P.body:P.arm,sh);gl.bindVertexArray(w===2?geo.body.v:geo.arm.v);cur=w}if(w===2){gl.disable(gl.CULL_FACE);const m=(BR-1)*BC*6,w=NA*(WR-1)*(WC-1)*6,q=(SR-1)*SC*6;gl.drawElements(gl.TRIANGLES,m,gl.UNSIGNED_SHORT,0);gl.drawElements(gl.TRIANGLES,q,gl.UNSIGNED_SHORT,(m+w)*2);use(P.web);gl.drawElements(gl.TRIANGLES,w,gl.UNSIGNED_SHORT,m*2);gl.drawElements(gl.TRIANGLES,geo.body.n-m-w-q,gl.UNSIGNED_SHORT,(m+w+q)*2)}else{if(!sh&&!skip.has('cull')){gl.enable(gl.CULL_FACE);gl.cullFace(CULL)}gl.drawElements(gl.TRIANGLES,part,gl.UNSIGNED_SHORT,k*part*2)}}gl.disable(gl.CULL_FACE);
 if(sh)return;u=use(P.eye);gl.bindVertexArray(geo.eye.v);gl.uniform1f(u.R,.091);gl.uniform1f(u.lid,oct.lid);for(const e of eyes){gl.uniform3fv(u.C,e.c);gl.uniform3fv(u.F,e.f);gl.uniform3fv(u.U,e.u);gl.drawElements(gl.TRIANGLES,geo.eye.n,gl.UNSIGNED_SHORT,0)}}
function drawFish(sh,fins){if(skip.has('fish')||sh&&skip.has('shadow')||fins&&skip.has('fins'))return;let u=null,q=null;for(const k in KINDS){const K=KINDS[k],pr=K.size[1]<.6?P.petit:P.fish;if(pr!==q){q=pr;u=use(pr,sh);if(!sh&&u.scales)bind(6,T.scales,u.scales)}if(sh&&(k==='castagnole'||k==='anthias'))continue;gl.bindVertexArray(geo[k].v);if(!sh){bind(5,T[k],u.coat);gl.uniform4f(u.fin,K.fin[0]**1.6,K.fin[1]**1.6,K.fin[2]**1.6,K.fin[3]);gl.uniform1f(u.gloss,K.gloss);gl.uniform2f(u.eye,K.eye[0],K.eye[1]);gl.uniform1f(u.eyeR,K.h*2);gl.uniform3fv(u.eyeC,K.eyeC)}
  const g=geo[k];if(!fins)gl.drawElementsInstanced(gl.TRIANGLES,g.body,gl.UNSIGNED_SHORT,0,K.live);else gl.drawElementsInstanced(gl.TRIANGLES,g.n-g.body,gl.UNSIGNED_SHORT,g.body*2,K.live)}}
const vues=new Float32Array(NA*84);let nvues=0;const ROW=Array.from({length:42},(_,j)=>2+(j/41)**.9*50);
function suckers(){nvues=0;for(let k=0;k<NA;k++)for(let j=0;j<42;j++){const i=floor(ROW[j]),a=(k*2*NS+i)*4,b=a+NS*4,x=joints[a],y=joints[a+1]+12,z=joints[a+2]-3,l=1/sqrt(x*x+y*y+z*z);if(abs(x)>.5*y+.3||abs(z)>.2813*y+.3)continue;
  const ux=joints[b],uy=joints[b+1],uz=joints[b+2],tx=joints[a+4]-joints[a-4],ty=joints[a+5]-joints[a-3],tz=joints[a+6]-joints[a-2],tl=1/(sqrt(tx*tx+ty*ty+tz*tz)||1),f=(ux*x+uy*y+uz*z)*l,s=((ty*uz-tz*uy)*x+(tz*ux-tx*uz)*y+(tx*uy-ty*ux)*z)*l*tl*.62;if(f-s>-.27)vues[nvues++]=(k*42+j)*2;if(f+s>-.27)vues[nvues++]=(k*42+j)*2+1}}
function upload(){suckers();if(nvues){gl.bindBuffer(gl.ARRAY_BUFFER,geo.suck.bufs[1]);gl.bufferSubData(gl.ARRAY_BUFFER,0,vues,0,nvues)}gl.bindTexture(gl.TEXTURE_2D,jTex);gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,NS,NA*2,gl.RGBA,gl.FLOAT,joints);const sub=(b,d)=>{gl.bindBuffer(gl.ARRAY_BUFFER,b);gl.bufferSubData(gl.ARRAY_BUFFER,0,d)};buildBody();geo.body.bufs.forEach((b,i)=>sub(b,[bodyV,bodyN,bodyR][i]));sub(geo.dot.bufs[0],dots);
 for(const k in KINDS){const K=KINDS[k];let n=0;const add=f=>{K.i0.set([...f.p,f.size*(f.shrink||1)],n*4);K.i1.set([f.yaw,f.pitch,f.amp,f.phase],n*4);K.i2.set([f.bend,f.roll,f.vary,0],n*4);n++};fishes.filter(f=>f.kind===k&&!f.gone).sort((a,b)=>b.p[1]-a.p[1]).forEach(add);if(food&&k==='sar')add(food);K.live=n;[K.i0,K.i1,K.i2].forEach((d,i)=>sub(geo[k].bufs[3+i],d))}}
let scr=null,mktgt=null,jour=1;const tgt2=(w,h)=>{const t=gl.createTexture();gl.activeTexture(gl.TEXTURE8);gl.bindTexture(gl.TEXTURE_2D,t);gl.texStorage2D(gl.TEXTURE_2D,1,gl.RGBA8,w,h);const f=gl.createFramebuffer();gl.bindFramebuffer(gl.FRAMEBUFFER,f);gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,t,0);const d=gl.createRenderbuffer();gl.bindRenderbuffer(gl.RENDERBUFFER,d);gl.renderbufferStorage(gl.RENDERBUFFER,gl.DEPTH_COMPONENT24,w,h);gl.framebufferRenderbuffer(gl.FRAMEBUFFER,gl.DEPTH_ATTACHMENT,gl.RENDERBUFFER,d);return{t,f}};
// Fond étalonné à la teinte de l'heure ; recalculé quand la lumière du jour a changé
let fond=null,teinte=0;function bake(){fond=fond||mktgt(cv.width,cv.height);teinte=jour;gl.disable(gl.BLEND);gl.disable(gl.DEPTH_TEST);const u=full(P.bake,fond),g=jour,k=1/mix(.67,1,g);gl.uniform3f(u.tint,mix(.61,1,g)*k,1,mix(.79,1,g)*k);bind(5,T.back,u.back);bind(6,T.info,u.info);gl.drawArrays(gl.TRIANGLES,0,3);T.fond=fond.t}
function decor(){const u=use(P.comp);frame++;gl.bindVertexArray(null);bind(5,T.fond,u.back);bind(3,lit.t,u.lit);bind(4,low.t,u.low);gl.drawArrays(gl.TRIANGLES,0,3)}
function target(dst){gl.bindFramebuffer(gl.FRAMEBUFFER,dst);gl.viewport(0,0,cv.width,cv.height);gl.clearColor(0,0,0,1);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT)}
function full(p,t){gl.bindFramebuffer(gl.FRAMEBUFFER,t.f);gl.viewport(0,0,t.w,t.h);gl.bindVertexArray(null);return use(p)}
function draw(){gl.activeTexture(gl.TEXTURE7);upload();gl.disable(gl.BLEND);gl.disable(gl.DEPTH_TEST);const slow=stat.rate<45,ph=frame%3,turnA=slow||ph===0,all=slow||frame<4,turnB=all||ph>0;let u;
 if(turnA){gl.bindFramebuffer(gl.FRAMEBUFFER,fbo);gl.viewport(0,0,512,256);gl.clearColor(0,0,0,0);gl.clear(gl.COLOR_BUFFER_BIT);bind(7,null);drawFish(true,false);drawOctopus(true);bind(7,shTex);gl.generateMipmap(gl.TEXTURE_2D)}
 if(turnB&&!skip.has('light')){const h=LH>>1;if(all||ph===1){full(P.low,low);gl.drawArrays(gl.TRIANGLES,0,3)}u=full(P.light,lit);if(!all){gl.enable(gl.SCISSOR_TEST);gl.scissor(0,ph===1?h:0,LW,ph===1?LH-h:h)}bind(6,T.info,u.info);bind(4,low.t,u.low);bind(7,shTex,u.shade);gl.drawArrays(gl.TRIANGLES,0,3);gl.disable(gl.SCISSOR_TEST)}
 target(null);if(!skip.has('back'))decor();
 creatures();drawFish(false,false);drawOctopus(false);gl.depthMask(false);drawFish(false,true);use(P.dot);gl.bindVertexArray(geo.dot.v);gl.drawArrays(gl.POINTS,0,ND);gl.depthMask(true);gl.disable(gl.BLEND);gl.disable(gl.DEPTH_TEST);gl.invalidateFramebuffer(gl.FRAMEBUFFER,[gl.DEPTH])}
function creatures(){gl.enable(gl.DEPTH_TEST);gl.enable(gl.BLEND);gl.blendFuncSeparate(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA,gl.ONE,gl.ONE_MINUS_SRC_ALPHA)}
let acc=0,cnt=0,mark=0,prev=0,per=16.67,late=0,seen=0,hold=0;
function loop(now){if(!run)return;raf=requestAnimationFrame(loop);if(document.hidden||lost){last=prev=now;return}
 // cadence de l'écran, puis un pas de temps exact en nombre d'images : le mouvement ne saccade pas
 const gap=now-prev;prev=now;if(gap>6&&gap<per*1.4)per+=(gap-per)*.04;stat.hz=1000/per;const every=stat.rate>45?1:2;if(now-last<per*(every-.4))return;
 const n=max(1,round((now-last)/per)),dt=min(n*per/1000,.05);last=now;stat.n++;
 // trop d'images en retard pendant 3 s : on passe à une image sur deux, parfaitement régulière ; nouvel essai plus tard
 if(!opts.fps){seen++;if(n>every&&seen>0)late++;if(seen>=180/every){if(every===1&&late>14){stat.rate=30;hold=now+(stat.back=min((stat.back||30)*2,900))*1000}else if(every===2&&now>hold&&!stat.fixed)stat.rate=60;seen=late=0}}else stat.rate=opts.fps;
 try{const a=performance.now();const h=new Date().getHours()+new Date().getMinutes()/60;jour=opts.light??mix(.45,1,sst(6,9,h)*sst(24.5,21,h));if(abs(jour-teinte)>.015)bake();light=jour*(1+.045*sin(time*.19)+.035*sin(time*.083+1));step(dt);draw();acc+=performance.now()-a;cnt++;if(now-mark>2000){stat.fps=cnt/(now-mark)*1000;stat.ms=acc/cnt;acc=cnt=0;mark=now}}catch(e){run=false;onError(e)}}
let opts={};
const api={
 async start(canvas,o={}){opts=o;lost=false;stat.rate=60;stat.back=late=hold=0;seen=-180;onError=o.error||(()=>{});canvas.width=W=o.width||1600;canvas.height=HH=o.height||900;canvas.addEventListener('webglcontextlost',e=>{e.preventDefault();if(canvas!==cv||!gl)return;lost=true;if(run)onError(Error('contexte WebGL perdu'))});await init(canvas);run=true;last=prev=mark=performance.now();raf=requestAnimationFrame(loop)},
 stop(){run=false;cancelAnimationFrame(raf);save();if(gl){gl.getExtension('WEBGL_lose_context')?.loseContext()}gl=null;ready=lost=false;fond=scr=null;frame=0;food=null;oct.reach=null;for(const f of fishes)f.held=false},
 feed(u){if(food||!ready)return false;const s=oct.p[0]>0?-1:1;food={kind:'sar',size:.44,p:[clamp(u===undefined?oct.p[0]+s*rnd(1.6,2.6):(u-.5)*12.4,-4.5,4.5),clamp(oct.p[1]-rnd(.2,1),-.6,2),5.6],v:[0,0,0],yaw:rnd(0,3),pitch:.2,amp:0,phase:0,bend:.05,roll:.3,vary:.5,t:0};for(let i=0;i<7;i++)puff(food.p[0]+rnd(-.2,.2),food.p[1],5.2+rnd(-.4,.3));if(oct.mode==='rest'||oct.mode==='visit')oct.until=time;return true},
 call(){if(!ready)return;if(food||['strike','eat','hunt'].includes(oct.mode))oct.wish=true;oct.flash=time+2.5;oct.joy=clamp(oct.joy+.08);if(!['strike','eat','hunt'].includes(oct.mode)){if(oct.onGlass)oct.until=max(oct.until,time+30);else setMode('glass',55,[clamp(oct.p[0]*.4,-1.5,1.5),0,2.9]);save()}},
 go(d){if(!ready||['strike','eat'].includes(oct.mode))return;if(oct.mode==='glass'){oct.goal=[clamp(oct.p[0]+d*1.8,-3.6,3.6),0,clamp(oct.p[2]+rnd(-.4,.6),1.8,4.4)];oct.until=max(oct.until,time+20);return}const x=clamp(oct.p[0]+d*2.6,-5,4.6);setMode('explore',12,[x,rnd(-.4,1.4)])},
 rest(){oct.wish=false;if(ready&&!['strike','eat'].includes(oct.mode)){setMode('rest',40,PLACES.den);jet(PLACES.den)}},
 hunt(){const f=nearestFish(12);if(f){oct.prey=f;oct.hunger=max(oct.hunger,.75);setMode('hunt',40)}},
 point(u,v){pointer=[u-.5,.5-v,time+.6]},
 pet(u,v){const d=oct.p[1]+12,x=.5+(oct.p[0]+oct.axis[0]*.3)/d,y=.5-(oct.p[2]+oct.axis[2]*.4-3)/(d*.5625);if(hypot((u-x)*1.78,v-y)<.16){oct.flash=time+3;oct.joy=clamp(oct.joy+.12);for(let i=0;i<4;i++)puff(oct.p[0],oct.p[1]-.3,oct.p[2]+.4);save();return true}return false},
 prof(n){const T={};const w=(k,f)=>{const a=performance.now();for(let i=0;i<n;i++)f();T[k]=((performance.now()-a)/n).toFixed(3)};w('pense',()=>think(1/60));w('corps',()=>moveBody(1/60));w('bras',()=>moveArms(1/60));w('poissons',()=>moveFish(1/60));w('points',()=>moveDots(1/60));w('maillage',()=>buildBody());w('envoi',()=>upload());return T},mood(){return{hunger:oct.hunger,joy:oct.joy,mode:oct.mode,eaten:oct.eaten}},
 debug:{passe(k,n){run=false;cancelAnimationFrame(raf);const T0=scr||(scr=tgt2(cv.width,cv.height)),only=f=>{target(T0.f);creatures();f();gl.disable(gl.BLEND);gl.disable(gl.DEPTH_TEST);gl.invalidateFramebuffer(gl.FRAMEBUFFER,[gl.DEPTH_ATTACHMENT]);gl.flush()};
  const oc=(...s)=>()=>only(()=>{const b=[...skip];for(const x of s)skip.add(x);drawOctopus(false);for(const x of s)skip.delete(x);for(const x of b)skip.add(x)});let u;
  const F={ombre(){gl.disable(gl.BLEND);gl.disable(gl.DEPTH_TEST);gl.bindFramebuffer(gl.FRAMEBUFFER,fbo);gl.viewport(0,0,512,256);gl.clearColor(0,0,0,0);gl.clear(gl.COLOR_BUFFER_BIT);bind(7,null);drawFish(true,false);drawOctopus(true);gl.flush()},mip(){F.ombre();bind(7,shTex);gl.generateMipmap(gl.TEXTURE_2D);gl.flush()},
   basse(){full(P.low,low);gl.drawArrays(gl.TRIANGLES,0,3);gl.flush()},lumiere(){u=full(P.light,lit);bind(6,T.info,u.info);bind(4,low.t,u.low);bind(7,shTex,u.shade);gl.drawArrays(gl.TRIANGLES,0,3);gl.flush()},
   vide(){only(()=>{})},poissons(){only(()=>{drawFish(false,false);gl.depthMask(false);drawFish(false,true);gl.depthMask(true)})},pieuvre:oc(),sansventouse:oc('suck'),...(()=>{const o={};for(const k in KINDS)o['p_'+k]=()=>only(()=>{const l={};for(const j in KINDS){l[j]=KINDS[j].live;if(j!==k)KINDS[j].live=0}drawFish(false,false);for(const j in l)KINDS[j].live=l[j]});return o})(),bras(){only(()=>{use(P.arm);gl.enable(gl.CULL_FACE);gl.cullFace(CULL);gl.bindVertexArray(geo.arm.v);gl.drawElements(gl.TRIANGLES,geo.armN,gl.UNSIGNED_SHORT,0);gl.disable(gl.CULL_FACE)})},corps(){only(()=>{use(P.body);gl.bindVertexArray(geo.body.v);gl.drawElements(gl.TRIANGLES,geo.body.n,gl.UNSIGNED_SHORT,0)})},points(){only(()=>{gl.depthMask(false);use(P.dot);gl.bindVertexArray(geo.dot.v);gl.drawArrays(gl.POINTS,0,ND);gl.depthMask(true)})},
   decor(){gl.disable(gl.BLEND);gl.disable(gl.DEPTH_TEST);target(T0.f);decor();gl.invalidateFramebuffer(gl.FRAMEBUFFER,[gl.DEPTH_ATTACHMENT]);gl.flush()}};if(!k)return Object.keys(F);for(let i=0;i<n;i++)F[k]();const px=new Uint8Array(4);gl.readPixels(0,0,1,1,gl.RGBA,gl.UNSIGNED_BYTE,px);return''},skip,X:XR,XS:X,TC,RJ,BALL,GLASS,NJ,oct,stat,fishes,step:n=>{for(let i=0;i<n;i++){step(1/30);if(n-i<60)buildBody()}},set:o=>Object.assign(opts,o),get time(){return time},places:PLACES,setMode,jet,draw:()=>draw()}
};
window.AquariumEngine=api;
})();
