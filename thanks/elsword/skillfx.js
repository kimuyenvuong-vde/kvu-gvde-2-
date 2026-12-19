/* Skill effects for the Elsword page: the winners of the fxlab competition merged into one file.
   window.SkillFX.play(name, opts) -> Promise; opts { host, rect, origin {x,y}, dir, reduced, color? }.
   Each source module runs in its own scope against a private registry; only the winning names are kept.
   sonic, shockwave, berserker: fxlab/swords-gl (WebGL2, Canvas2D fallback)
   luna: fxlab/magic-gl (WebGL2, Canvas2D fallback); phoenix, splash: fxlab/magic-2d (Canvas2D)
   field: fxlab/spirit-gl (WebGL2, Canvas2D fallback); shelling, tiger, wrath, eun: fxlab/spirit-2d (Canvas2D) */
(function () {
  'use strict';
  var REG = {};
  function fit(opts) {
    /* keep the strike origin on screen with room to travel: the cut-in art can put it near the far edge on phones */
    try {
      var W = innerWidth, H = innerHeight, dir = opts.dir === -1 ? -1 : 1, o = opts.origin;
      if (!o) return opts;
      var x = o.x, y = Math.max(H * 0.2, Math.min(H * 0.8, o.y));
      x = dir > 0 ? Math.max(W * 0.06, Math.min(x, W * 0.45)) : Math.min(W * 0.94, Math.max(x, W * 0.55));
      var n = {}; for (var k in opts) n[k] = opts[k]; n.origin = { x: x, y: y }; n.dir = dir; return n;
    } catch (e) { return opts; }
  }
  var FX = { _r: REG,
    register: function (name, fn) { REG[name] = fn; },
    play: function (name, opts) {
      var f = REG[name]; if (!f || !opts || opts.reduced) return Promise.resolve();
      try { return Promise.resolve(f(fit(opts))).then(function () {}, function () {}); } catch (e) { return Promise.resolve(); }
    } };
  function load(names, body) {
    var tmp = { _r: {}, register: function (n, fn) { this._r[n] = fn; }, play: FX.play };
    window.SkillFX = tmp;
    try { body(); } catch (e) {}
    names.forEach(function (n) { if (tmp._r[n]) REG[n] = tmp._r[n]; });
  }

  /* ======================= swords-gl: sonic, shockwave, berserker ======================= */
  load(['sonic', 'shockwave', 'berserker'], function () {
/* skillfx-swords.js : Elsword SWORDS family (sonic, shockwave, berserker)
   WebGL2 fragment-shader VFX: SDF crescents, fbm energy, HDR float buffer, 3-level bloom,
   pooled instanced particles (sparks, debris, dust), chromatic refraction rings.
   Canvas2D fallback when WebGL2 is missing. No libraries, no network. */
(function () {
  'use strict';
  var W = window;
  W.SkillFX = W.SkillFX || { _r: {}, register: function (name, fn) { this._r[name] = fn; },
    play: function (name, opts) { var f = this._r[name]; if (!f || opts.reduced) return Promise.resolve(); try { return Promise.resolve(f(opts)).catch(function () {}); } catch (e) { return Promise.resolve(); } } };
  var FX = W.SkillFX;

  /* ------------------------------------------------------------------ math */
  function clamp(x, a, b) { return x < a ? a : x > b ? b : x; }
  function sat(x) { return clamp(x, 0, 1); }
  function sstep(a, b, x) { var t = sat((x - a) / (b - a)); return t * t * (3 - 2 * t); }
  function eo3(x) { x = sat(x); return 1 - Math.pow(1 - x, 3); }
  function eoX(x) { x = sat(x); return x >= 1 ? 1 : 1 - Math.pow(2, -9 * x); }
  function mulberry(a) { return function () { a |= 0; a = a + 0x6D2B79F5 | 0; var t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
  function clockNow() { return FX._clock ? FX._clock() : performance.now(); }

  /* ------------------------------------------------------------------ GLSL */
  var VS_FULL = '#version 300 es\nvoid main(){vec2 p=vec2(float((gl_VertexID<<1)&2),float(gl_VertexID&2));gl_Position=vec4(p*2.-1.,0.,1.);}';

  var HEAD = '#version 300 es\nprecision highp float;\n' +
    'uniform vec2 uView;uniform float uScale;uniform float uT;uniform float uDir;\n' +
    'uniform vec4 uA;uniform vec4 uB;uniform vec4 uC;uniform vec4 uD;\nout vec4 o;\n' +
    'float h21(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}\n' +
    'float h11(float x){return fract(sin(x*127.1)*43758.5453);}\n' +
    'float vn(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h21(i),h21(i+vec2(1,0)),f.x),mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x),f.y);}\n' +
    'float fbm(vec2 p){float s=0.,a=.5;for(int i=0;i<4;i++){s+=a*vn(p);p=p*2.07+vec2(3.1,1.7);a*=.5;}return s/.9375;}\n' +
    'vec2 cssP(){vec2 f=gl_FragCoord.xy/uScale;return vec2(f.x,uView.y-f.y);}\n' +
    'vec2 loc(vec2 p,vec2 c){vec2 q=p-c;q.x*=uDir;return q;}\n' +
    'vec3 ramp(float I,vec3 k){return 1.-exp(-max(I,0.)*k)+vec3(max(I-1.6,0.)*.35);}\n' +
    'float segD(vec2 p,vec2 a,vec2 b,out float h){vec2 pa=p-a,ba=b-a;h=clamp(dot(pa,ba)/dot(ba,ba),0.,1.);return length(pa-ba*h);}\n' +
    /* angular smear of a swung blade around a pivot: 0 = up, + = forward */
    'float sweepF(vec2 q,float th,float th0,float R,float thick,float t,out float core){core=0.;\n' +
    ' float rad=length(q);float ang=atan(q.x,-q.y);float bh=th-ang;\n' +
    ' if(bh<-.08||ang<th0-.4||rad>R+thick*.5||rad<R*.15)return 0.;\n' +
    ' float lead=smoothstep(-.08,0.,bh);float st=smoothstep(th0-.4,th0+.3,ang);\n' +
    ' float tw=thick*(.35+.65*exp(-max(bh,0.)*1.1));float rb=R-rad;\n' +
    ' float band=rb>0.?exp(-rb/(tw+1.)):exp(rb/(tw*.04+.8));band*=smoothstep(R*.2,R*.6,rad);\n' +
    ' float tr=exp(-max(bh,0.)/1.1);float n=fbm(vec2(rad/(R*.03),ang*1.3-t*.7));\n' +
    ' core=exp(-abs(rb-tw*.05)/(tw*.035+.7))*exp(-max(bh,0.)/.55)*lead*st;\n' +
    ' return band*tr*lead*st*(.35+1.*n*n*1.4);}\n' +
    /* ground ring seen in perspective: bright leading edge, soft interior */
    'float ringF(vec2 q,float R,float w,float sq){float r=length(vec2(q.x,q.y*sq));float d=r-R;\n' +
    ' return d>0.?exp(-d/(w*.18+.5)):(exp(d/(w*.35+.5))*.55+exp(d/(w*2.2+.5))*.3);}\n' +
    'float troughF(vec2 q,float R,float w,float sq){float r=length(vec2(q.x,q.y*sq));float d=r-R+w*1.3;return exp(-d*d/(w*w*.9+1.));}\n';

  /* --- Sonic Blade (Lord Knight): huge crimson crescent wave with silver edge --- */
  var FS_SONIC = HEAD +
    'float cres(vec2 q,float Rc,float A,float W,float sm,float t,bool det,out float core,out float dark){core=0.;dark=0.;\n' +
    ' vec2 c=vec2(q.x+Rc,q.y);float r=length(c);float a=atan(c.y,c.x);float aa=abs(a)/A;\n' +
    ' if(aa>=1.||c.x<0.)return 0.;\n' +
    ' float tp=pow(cos(aa*1.5708),1.25);float w=W*tp+.8;float dr=r-Rc;\n' +
    ' float n=det?fbm(vec2(a*16./A,r/W*.5-t*7.)):.55;\n' +
    ' dr+=(n-.5)*w*.22;\n' +
    ' float front=exp(-max(dr,0.)/(w*.035+.45));\n' +
    ' float body=dr<0.?exp(dr/(w*.42)):front;\n' +
    ' float smr=dr<0.?exp(dr/(w*sm)):0.;\n' +
    ' core=exp(-abs(dr+w*.06)/(w*.035+.55))*tp;\n' +
    ' dark=(dr<0.?exp(dr/(w*1.3)):front)*tp;\n' +
    ' return (body*(.45+.95*n)+smr*.55*n*n*n*2.)*tp;}\n' +
    'void main(){vec2 p=cssP();float t=uT*.001;vec3 add=vec3(0.);float al=0.;float U=uC.z;\n' +
    ' if(uA.w>.001){vec2 q=loc(p,uA.xy);float Rc=uA.z;float Wd=Rc*.30;\n' +
    '  if(abs(q.y)<Rc*.95&&q.x>-Rc*1.25&&q.x<Wd*1.5){float c1,d1,c2,d2,c3,d3;\n' +
    '   float b1=cres(q,Rc,1.05,Wd,uB.z,t,true,c1,d1);\n' +
    '   float b2=cres(q+vec2(Rc*.2,0.),Rc*.94,1.,Wd*.7,1.3,t,false,c2,d2);\n' +
    '   float b3=cres(q+vec2(Rc*.4,0.),Rc*.88,.95,Wd*.5,1.3,t,false,c3,d3);\n' +
    '   float m=1.;if(uB.w>0.){float nn=fbm(q/(Rc*.085)+vec2(7.,3.));m=smoothstep(uB.w-.06,uB.w+.1,nn);}\n' +
    '   float E=(b1+.34*b2+.16*b3)*uA.w*m;float C=(c1+.25*c2)*uA.w*m;\n' +
    '   add+=ramp(E*1.25,vec3(2.3,.36,.24))+vec3(.95,.94,1.)*C*1.7;\n' +
    /* compressed-air line just ahead of the edge (refraction-like) */
    '   vec2 cc=vec2(q.x+Rc,q.y);float pr=length(cc)-Rc;float pa=abs(atan(cc.y,cc.x))/1.05;\n' +
    '   if(pa<1.&&cc.x>0.){float tp=cos(pa*1.5708);add+=vec3(.55,.6,.75)*exp(-abs(pr-Wd*.28*tp)/1.6)*.22*tp*uA.w*m;}\n' +
    '   al=clamp((d1+.35*d2)*.45*uA.w*m,0.,.55);}}\n' +
    ' vec2 g=loc(p,uC.xy);float rad=length(g);float ang=atan(g.y,g.x);\n' +
    ' if(uB.x>.001){float st=pow(vn(vec2(ang*26.,rad/U*2.5+t*16.)),11.)*smoothstep(U*.55,U*.06,rad)*smoothstep(0.,U*.03,rad);\n' +
    '  float orb=exp(-rad/(U*.03));add+=ramp((st*2.+orb*1.7)*uB.x,vec3(2.,.5,.35));}\n' +
    ' if(uB.y>.001){float an=exp(-abs(g.y)/(U*.004+.8))*exp(-abs(g.x)/(U*.9));float rr=exp(-rad/(U*.055));\n' +
    '  add+=uB.y*(vec3(1.,.72,.66)*an*1.3+vec3(1.,.85,.8)*rr*.5);}\n' +
    ' o=vec4(add+vec3(.10,0.,.015)*al,al);}\n';

  /* --- Shockwave (Blade Master): downward slash, slam, ground wave + field of slashes --- */
  var FS_SHOCK = HEAD +
    'void main(){vec2 p=cssP();float t=uT*.001;float U=uA.w;vec3 add=vec3(0.);float al=0.;\n' +
    ' const vec3 KB=vec3(.42,.95,2.6);\n' +
    ' if(uB.y>.001){vec2 q=loc(p,uD.xy);float core;float e=sweepF(q,uB.x,uD.w,uD.z,uD.z*.3,t,core);\n' +
    '  add+=ramp(e*uB.y*1.5,KB)+vec3(.9,.95,1.)*core*uB.y*1.5;al=max(al,clamp(e*uB.y*.4,0.,.45));}\n' +
    ' vec2 q=loc(p,uA.xy);float gy=p.y-uA.z;float h=-gy;\n' +
    ' if(uB.w>.001){float R=uB.z,w=U*.035,sq=3.6;\n' +
    '  float rr=ringF(q,R*1.01,w,sq),rg=ringF(q,R,w,sq),rb=ringF(q,R*.99,w,sq);\n' +
    '  add+=vec3(rr*.35,rg*.75,rb*1.3)*uB.w*1.1+vec3(pow(rg,5.))*uB.w*.7;\n' +
    '  al=max(al,troughF(q,R,w,sq)*uB.w*.38);}\n' +
    ' float wx=uC.x;\n' +
    ' if(uC.y>.001){float H=uC.z;\n' +
    '  if(h>-U*.08&&h<H*1.15&&q.x>wx-U*1.3&&q.x<wx+U*.2){float hn=clamp(h/H,0.,1.);\n' +
    '   float xf=wx-pow(hn,1.6)*H*.45;float w=U*.055*(1.-hn*.6)+1.;\n' +
    '   float n=fbm(vec2(h/(U*.045)-t*8.,(q.x-wx)/(U*.15)));\n' +
    '   float d=q.x-xf+(n-.5)*w*.6;\n' +
    '   float tv=smoothstep(H*1.02,H*.45,h)*smoothstep(-U*.035,U*.01,h);\n' +
    '   float front=d>0.?exp(-d/(w*.05+.5)):exp(d/(w*.55));\n' +
    '   float wisp=d<0.?exp(d/(w*7.))*pow(fbm(vec2(d/(U*.25)+t*3.,h/(U*.012)-t*2.)),4.)*3.2:0.;\n' +
    '   float core=exp(-abs(d+w*.07)/(w*.035+.55));\n' +
    '   float E=(front*(.45+.9*n)+wisp)*tv*uC.y;\n' +
    '   add+=ramp(E*1.3,KB)+vec3(.85,.93,1.)*core*tv*uC.y*1.6;\n' +
    '   al=max(al,clamp((d<0.?exp(d/(w*1.4)):front)*tv*uC.y*.42,0.,.5));}\n' +
    '  float bh=wx-q.x;\n' +
    '  if(bh>0.&&q.x>-U*.05){float age=bh/(U*2.4);\n' +
    '   float sc=exp(-abs(gy)/(1.2+U*.005))*exp(-age*3.)*(.4+vn(vec2(q.x*.07,t*3.)));\n' +
    '   add+=ramp(sc*uC.y*1.3,KB);\n' +
    '   float cw=U*.2;float ci=floor(q.x/cw);vec2 sp=vec2(q.x,gy);\n' +
    '   for(int k=-1;k<=1;k++){float cc=ci+float(k);float hh=h11(cc*7.13+3.);\n' +
    '    if(cc<1.||hh<.28)continue;float cx=(cc+.5)*cw+(hh-.5)*cw*.5;float ag=(wx-cx)/(U*2.4);if(ag<0.)continue;\n' +
    '    float life=exp(-ag*5.)*smoothstep(0.,.012,ag);if(life<.01)continue;\n' +
    '    float Ls=U*(.2+.32*h11(cc*3.7+1.));float an=(.22+.4*h11(cc*1.9))*(hh>.62?1.:-1.);\n' +
    '    vec2 dv=vec2(sin(an),-cos(an));float hs;float ds=segD(sp,vec2(cx,0.)-dv*Ls*.12,vec2(cx,0.)+dv*Ls*.88,hs);\n' +
    '    float tap=sin(hs*3.1416);float lw=.8+U*.0035*tap;\n' +
    '    add+=(vec3(.86,.95,1.)*exp(-ds/lw)*tap*1.7+ramp(exp(-ds/(lw*6.))*tap*.9,KB))*life;\n' +
    '    if(hh>.78){vec2 d2=vec2(-dv.x,dv.y);float h2;float ds2=segD(sp,vec2(cx,0.)-d2*Ls*.1,vec2(cx,0.)+d2*Ls*.75,h2);float t2=sin(h2*3.1416);\n' +
    '     add+=(vec3(.86,.95,1.)*exp(-ds2/(.8+U*.0035*t2))*t2*1.5+ramp(exp(-ds2/6.)*t2*.6,KB))*life;}\n' +
    '   }}}\n' +
    ' float a2=0.;\n' +
    ' if(uC.w>.001&&h>-U*.05&&h<U*.6){float bh=wx-q.x;\n' +
    '  float reach=smoothstep(-U*.12,U*.1,bh)*smoothstep(-U*.35,0.,q.x);float imp=exp(-length(q*vec2(1.,2.))/(U*.45));\n' +
    '  float cover=max(reach,imp);\n' +
    '  if(cover>.01){float hD=U*(.05+.17*min(max(bh,0.)/(U*1.2),1.))*(.6+.8*fbm(vec2(q.x/(U*.22),t*.5)));\n' +
    '   float dn=fbm(vec2(q.x/(U*.16)-t*.6,h/(U*.085)+t*1.2));\n' +
    '   float mk=smoothstep(hD,hD*.15,h)*smoothstep(-U*.05,U*.015,h)*cover;\n' +
    '   a2=smoothstep(.42,.8,dn)*mk*uC.w*.55*exp(-max(bh,0.)/(U*1.8));\n' +
    '   add+=vec3(.3,.55,1.)*a2*exp(-max(bh,0.)/(U*.18))*.6;}}\n' +
    ' float A=1.-(1.-al)*(1.-a2);\n' +
    ' o=vec4(add+vec3(.01,.03,.08)*al*(1.-a2)+vec3(.34,.38,.46)*a2,A);}\n';

  /* --- Berserker Blade (Blade Master): Nasod arm forms a giant blade, overhead slam --- */
  var FS_BERSERK = HEAD +
    'void main(){vec2 p=cssP();float t=uT*.001;float U=uD.w;vec3 add=vec3(0.);float al=0.;\n' +
    ' const vec3 KB=vec3(.38,.9,2.7);\n' +
    ' vec2 q=loc(p,uA.xy);float rad=length(q);\n' +
    ' if(uB.z>.001){float core;float e=sweepF(q,uA.w,uB.w,uA.z,uA.z*.2,t,core);float m=1.;\n' +
    '  if(uD.z>0.){float nn=fbm(q/(U*.065)+vec2(2.,9.));m=smoothstep(uD.z-.06,uD.z+.1,nn);}\n' +
    '  add+=(ramp(e*uB.z*1.2,KB)+vec3(.9,.96,1.)*core*uB.z*1.5)*m;al=max(al,clamp(e*uB.z*.5*m,0.,.5));}\n' +
    ' if(uB.x>.001){float th=uA.w;vec2 d=vec2(sin(th),-cos(th));vec2 nr=vec2(-d.y,d.x);\n' +
    '  float s=dot(q,d),c=dot(q,nr);float Lc=uA.z*uB.y;float Wb=U*.034;\n' +
    '  if(s>-U*.1&&s<Lc+U*.1&&abs(c)<Wb*5.){\n' +
    '   float hw=Wb*clamp((Lc-s)/(Wb*3.2),0.,1.)*smoothstep(-U*.06,U*.03,s)+.5;\n' +
    '   float n=fbm(vec2(s/(U*.05)-t*11.,c/hw*.8));float ac=abs(c)/hw;\n' +
    '   float inside=exp(-ac*ac*1.3);float edge=exp(-abs(ac-.92)*7.)*.85;float core=exp(-ac*3.2)*1.25;\n' +
    '   float aura=exp(-ac*.55)*.28*(.7+.6*vn(vec2(s*.03-t*20.,t*7.)));\n' +
    '   float E=(inside*(.3+.85*n)+edge*.8+aura)*uB.x;\n' +
    '   float sg=s/(U*.025);float i0=floor(sg);float tk=floor(t*24.);float j=mix(h21(vec2(i0,tk)),h21(vec2(i0+1.,tk)),fract(sg))*2.-1.;\n' +
    '   float sd=h21(vec2(floor(s/(U*.3)),tk+7.))>.5?1.:-1.;float lc=abs(c-sd*hw*(1.6+.9*j));\n' +
    '   float lon=step(.62,h21(vec2(floor(s/(U*.07)),tk+3.)));\n' +
    '   float lt=exp(-lc/.8)*lon*step(uB.z,.01)*smoothstep(Lc,Lc*.8,s)*uB.x;\n' +
    '   add+=ramp(E*1.05,KB)+vec3(.9,.97,1.)*core*uB.x*1.1*smoothstep(Lc+hw,Lc-hw*2.,s)+vec3(.7,.86,1.)*lt*1.;\n' +
    '   al=max(al,clamp(exp(-ac*.45)*.42*uB.x,0.,.45));}}\n' +
    ' float ch=uC.x;\n' +
    ' if(ch>.001){float ang=atan(q.y,q.x);\n' +
    '  float st=pow(vn(vec2(ang*26.,rad/U*2.5+t*13.)),11.)*smoothstep(U*.6,U*.08,rad)*smoothstep(0.,U*.03,rad);\n' +
    '  float orb=exp(-rad/(U*.04))*(.8+.4*vn(vec2(t*30.,0.)));float arcs=0.;\n' +
    '  for(int k=0;k<3;k++){float fk=float(k);float tk=floor(t*22.+fk*.37);float a0=h11(tk*1.3+fk*5.1)*6.2832;\n' +
    '   float jit=(vn(vec2(rad/(U*.03)+fk*7.,tk))-.5)*.9;float da=abs(mod(ang-a0-jit+3.1416,6.2832)-3.1416)*rad;\n' +
    '   arcs+=exp(-da/1.)*smoothstep(U*.38*ch,U*.05,rad);}\n' +
    '  add+=ramp((st*1.4+orb*1.6)*ch,KB)+vec3(.8,.9,1.)*arcs*ch*1.3;}\n' +
    ' vec2 qi=loc(p,uD.xy);\n' +
    ' if(uC.y>.001){float ri=length(qi);float an=exp(-abs(qi.y)/(U*.005+.8))*exp(-abs(qi.x)/U);\n' +
    '  add+=uC.y*(vec3(.75,.88,1.)*an*1.25+vec3(.85,.92,1.)*exp(-ri/(U*.09))*.5);}\n' +
    ' if(uC.w>.001){float R=uC.z,w=U*.04,sq=3.4;float rr=ringF(qi,R*1.01,w,sq),rg=ringF(qi,R,w,sq),rb=ringF(qi,R*.99,w,sq);\n' +
    '  add+=vec3(rr*.35,rg*.75,rb*1.3)*uC.w*1.1+vec3(pow(rg,5.))*uC.w*.7;al=max(al,troughF(qi,R,w,sq)*uC.w*.38);}\n' +
    ' o=vec4(add+vec3(0.,.02,.07)*al,al);}\n';

  /* --- particles: velocity-stretched additive streaks + alpha smoke/debris, one premultiplied blend --- */
  var VS_PART = '#version 300 es\nlayout(location=0) in vec2 aC;layout(location=1) in vec4 aPV;layout(location=2) in vec4 aPr;layout(location=3) in vec4 aCol;\n' +
    'uniform vec2 uView;out vec2 vUV;out vec4 vCol;out float vK;\n' +
    'void main(){vec2 v=aPV.zw;float sp=length(v);vec2 d=sp>1e-3?v/sp:vec2(1.,0.);vec2 n=vec2(-d.y,d.x);\n' +
    ' float sz=aPr.x;float len=max(sz,sz+sp*aPr.y);\n' +
    ' vec2 p=aPV.xy-d*(len-sz)*.5+d*aC.x*len*.5+n*aC.y*sz*.5;\n' +
    ' vUV=aC;vCol=aCol;vK=aPr.w;gl_Position=vec4(p.x/uView.x*2.-1.,1.-p.y/uView.y*2.,0.,1.);}';
  var FS_PART = '#version 300 es\nprecision mediump float;in vec2 vUV;in vec4 vCol;in float vK;out vec4 o;\n' +
    'float h21(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}\n' +
    'float vn(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h21(i),h21(i+vec2(1,0)),f.x),mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x),f.y);}\n' +
    'void main(){if(vK<.5){float a=max(0.,1.-vUV.y*vUV.y);a*=a;float al=max(0.,1.-vUV.x*vUV.x);float hd=mix(.25,1.,vUV.x*.5+.5);\n' +
    '  float I=a*al*hd*vCol.a;o=vec4(vCol.rgb*I+vec3(I*I*.25),0.);}\n' +
    ' else{float r=length(vUV);float nz=vn(vUV*2.2+vec2(vK*37.,vK*11.));float a=smoothstep(1.,.15,r+(nz-.5)*.55)*vCol.a;o=vec4(vCol.rgb*a,a);}}';

  var FS_DOWN = '#version 300 es\nprecision mediump float;uniform sampler2D uTex;uniform vec2 uSrcT;uniform vec2 uDst;uniform float uThr;out vec4 o;\n' +
    'void main(){vec2 uv=gl_FragCoord.xy/uDst;vec3 c=(texture(uTex,uv+vec2(-1.,-1.)*uSrcT).rgb+texture(uTex,uv+vec2(1.,-1.)*uSrcT).rgb+texture(uTex,uv+vec2(-1.,1.)*uSrcT).rgb+texture(uTex,uv+vec2(1.,1.)*uSrcT).rgb)*.25;\n' +
    ' float m=max(c.r,max(c.g,c.b));c*=smoothstep(uThr,uThr+.45,m);o=vec4(c,1.);}';
  var FS_BLUR = '#version 300 es\nprecision mediump float;uniform sampler2D uTex;uniform vec2 uStep;uniform vec2 uDst;out vec4 o;\n' +
    'void main(){vec2 uv=gl_FragCoord.xy/uDst;vec3 c=texture(uTex,uv).rgb*.227027;\n' +
    ' c+=(texture(uTex,uv+uStep*1.3846).rgb+texture(uTex,uv-uStep*1.3846).rgb)*.3162162;\n' +
    ' c+=(texture(uTex,uv+uStep*3.2307).rgb+texture(uTex,uv-uStep*3.2307).rgb)*.0702703;o=vec4(c,1.);}';
  var FS_COMP = '#version 300 es\nprecision mediump float;uniform sampler2D uM;uniform sampler2D uB1;uniform sampler2D uB2;uniform sampler2D uB3;uniform vec2 uDst;uniform vec3 uK;out vec4 o;\n' +
    'void main(){vec2 uv=gl_FragCoord.xy/uDst;vec4 m=texture(uM,uv);vec3 c=m.rgb+texture(uB1,uv).rgb*uK.x+texture(uB2,uv).rgb*uK.y+texture(uB3,uv).rgb*uK.z;\n' +
    ' vec3 k=step(.8,c);c=mix(c,.8+.2*(1.-exp(-(c-.8)/.2)),k);o=vec4(c,clamp(m.a,0.,1.));}';

  /* ------------------------------------------------------------------ engine */
  var MAXP = 720, PF = 12;
  var E = { ok: null, gl: null, cv: null, progs: {}, fx: [], raf: 0, last: 0, w: 0, h: 0, s: 1, vw: 0, vh: 0,
    tex: {}, fbo: {}, half: false, vaoP: null, vaoE: null, ibuf: null, idata: new Float32Array(MAXP * PF), acc: 0, stat: { ms: 0, n: 0 } };
  var P = { x: new Float32Array(MAXP), y: new Float32Array(MAXP), vx: new Float32Array(MAXP), vy: new Float32Array(MAXP),
    life: new Float32Array(MAXP), max: new Float32Array(MAXP), sz: new Float32Array(MAXP), gr: new Float32Array(MAXP),
    st: new Float32Array(MAXP), dr: new Float32Array(MAXP), gv: new Float32Array(MAXP), k: new Float32Array(MAXP),
    r: new Float32Array(MAXP), g: new Float32Array(MAXP), b: new Float32Array(MAXP), a: new Float32Array(MAXP), tb: new Float32Array(MAXP), ptr: 0, live: 0 };

  function spawn(x, y, vx, vy, life, sz, st, dr, gv, kind, r, g, b, a, gr, tb) {
    var i = P.ptr; P.ptr = (P.ptr + 1) % MAXP;
    P.x[i] = x; P.y[i] = y; P.vx[i] = vx; P.vy[i] = vy; P.life[i] = life; P.max[i] = life; P.sz[i] = sz; P.st[i] = st;
    P.dr[i] = dr; P.gv[i] = gv; P.k[i] = kind; P.r[i] = r; P.g[i] = g; P.b[i] = b; P.a[i] = a; P.gr[i] = gr || 0; P.tb[i] = tb || 0;
  }
  function simP(dt, tt) {
    for (var i = 0; i < MAXP; i++) {
      if (P.life[i] <= 0) continue;
      P.life[i] -= dt;
      var f = Math.exp(-P.dr[i] * dt);
      if (P.tb[i] > 0) { P.vx[i] += Math.sin(P.y[i] * 0.021 + tt * 2.3 + i) * P.tb[i] * dt; P.vy[i] += Math.cos(P.x[i] * 0.017 + tt * 1.7 + i * 1.3) * P.tb[i] * dt; }
      P.vx[i] *= f; P.vy[i] = P.vy[i] * f + P.gv[i] * dt;
      P.x[i] += P.vx[i] * dt; P.y[i] += P.vy[i] * dt; P.sz[i] += P.gr[i] * dt;
    }
  }
  function packP() {
    var d = E.idata, n = 0;
    for (var i = 0; i < MAXP; i++) {
      if (P.life[i] <= 0) continue;
      var lf = P.life[i] / P.max[i], o = n * PF, sm = P.k[i] >= 0.5;
      var fade = sm ? Math.min(1, (1 - lf) * 6) * lf : Math.pow(lf, 0.6);
      d[o] = P.x[i]; d[o + 1] = P.y[i]; d[o + 2] = P.vx[i]; d[o + 3] = P.vy[i];
      d[o + 4] = P.sz[i]; d[o + 5] = P.st[i]; d[o + 6] = lf; d[o + 7] = P.k[i];
      d[o + 8] = P.r[i]; d[o + 9] = P.g[i]; d[o + 10] = P.b[i]; d[o + 11] = P.a[i] * fade; n++;
    }
    return n;
  }

  function compile(gl, vs, fs) {
    function sh(t, s) { var o = gl.createShader(t); gl.shaderSource(o, s); gl.compileShader(o); if (!gl.getShaderParameter(o, gl.COMPILE_STATUS)) { var m = gl.getShaderInfoLog(o); gl.deleteShader(o); throw new Error(m); } return o; }
    var p = gl.createProgram(); gl.attachShader(p, sh(gl.VERTEX_SHADER, vs)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs)); gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    var u = {}, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (var i = 0; i < n; i++) { var nm = gl.getActiveUniform(p, i).name; u[nm] = gl.getUniformLocation(p, nm); }
    return { p: p, u: u };
  }
  var SRC = { sonic: FS_SONIC, shockwave: FS_SHOCK, berserker: FS_BERSERK };
  function prog(name) {
    if (!E.progs[name]) E.progs[name] = compile(E.gl, name === 'part' ? VS_PART : VS_FULL,
      name === 'part' ? FS_PART : name === 'down' ? FS_DOWN : name === 'blur' ? FS_BLUR : name === 'comp' ? FS_COMP : SRC[name]);
    return E.progs[name];
  }

  function initGL() {
    if (E.ok && E.gl && !E.gl.isContextLost()) return true;
    if (E.ok === false) return false;
    try {
      var cv = document.createElement('canvas');
      cv.setAttribute('aria-hidden', 'true');
      cv.style.cssText = 'position:fixed;left:0;top:0;width:100vw;height:100vh;pointer-events:none;z-index:2147483000;';
      var gl = cv.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false, powerPreference: 'high-performance' });
      if (!gl) { E.ok = false; return false; }
      E.cv = cv; E.gl = gl;
      E.half = !!gl.getExtension('EXT_color_buffer_float');
      E.vaoE = gl.createVertexArray();
      E.vaoP = gl.createVertexArray(); gl.bindVertexArray(E.vaoP);
      var qb = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, qb);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      E.ibuf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, E.ibuf); gl.bufferData(gl.ARRAY_BUFFER, E.idata.byteLength, gl.DYNAMIC_DRAW);
      var st = PF * 4;
      for (var a = 1; a <= 3; a++) { gl.enableVertexAttribArray(a); gl.vertexAttribPointer(a, 4, gl.FLOAT, false, st, (a - 1) * 16); gl.vertexAttribDivisor(a, 1); }
      gl.bindVertexArray(null);
      ['part', 'down', 'blur', 'comp'].forEach(prog);
      E.ok = true; return true;
    } catch (e) { E.ok = false; return false; }
  }
  function mkTarget(key, w, h) {
    var gl = E.gl, t = E.tex[key];
    if (t && t.w === w && t.h === h) return;
    if (t) { gl.deleteTexture(t.t); gl.deleteFramebuffer(E.fbo[key]); }
    var tx = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tx);
    if (E.half) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null);
    else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    var fb = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tx, 0);
    if (E.half && gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) { E.half = false; gl.deleteTexture(tx); gl.deleteFramebuffer(fb); E.tex[key] = null; return mkTarget(key, w, h); }
    E.tex[key] = { t: tx, w: w, h: h }; E.fbo[key] = fb;
  }
  function sizeUp() {
    var vw = W.innerWidth, vh = W.innerHeight, s = Math.min(W.devicePixelRatio || 1, 2);
    var cap = 760000; if (vw * vh * s * s > cap) s = Math.sqrt(cap / (vw * vh));
    var w = Math.max(2, Math.round(vw * s)), h = Math.max(2, Math.round(vh * s));
    E.vw = vw; E.vh = vh; E.s = w / vw;
    if (E.cv.width !== w || E.cv.height !== h) { E.cv.width = w; E.cv.height = h; }
    E.w = w; E.h = h;
    var w1 = Math.max(1, w >> 1), h1 = Math.max(1, h >> 1), w2 = Math.max(1, w >> 2), h2 = Math.max(1, h >> 2), w3 = Math.max(1, w >> 3), h3 = Math.max(1, h >> 3);
    mkTarget('m', w, h); mkTarget('l1', w1, h1); mkTarget('l2', w2, h2); mkTarget('l2b', w2, h2); mkTarget('l3', w3, h3); mkTarget('l3b', w3, h3);
  }
  function pass(pr, key, w, h) { var gl = E.gl; gl.bindFramebuffer(gl.FRAMEBUFFER, key ? E.fbo[key] : null); gl.viewport(0, 0, w, h); gl.useProgram(pr.p); }
  function bindT(pr, name, key, unit) { var gl = E.gl; gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, E.tex[key].t); gl.uniform1i(pr.u[name], unit); }

  function render() {
    var gl = E.gl, i;
    gl.bindVertexArray(E.vaoE);
    gl.bindFramebuffer(gl.FRAMEBUFFER, E.fbo.m); gl.viewport(0, 0, E.w, E.h);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    for (i = 0; i < E.fx.length; i++) {
      var f = E.fx[i], pr = prog(f.name); gl.useProgram(pr.p);
      gl.uniform2f(pr.u.uView, E.vw, E.vh); gl.uniform1f(pr.u.uScale, E.s); gl.uniform1f(pr.u.uT, f.te * 1000); gl.uniform1f(pr.u.uDir, f.g.dir);
      gl.uniform4fv(pr.u.uA, f.A); gl.uniform4fv(pr.u.uB, f.B); gl.uniform4fv(pr.u.uC, f.C); gl.uniform4fv(pr.u.uD, f.D);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    var n = packP(); P.live = n;
    if (n) {
      var pp = prog('part'); gl.useProgram(pp.p); gl.uniform2f(pp.u.uView, E.vw, E.vh);
      gl.bindVertexArray(E.vaoP); gl.bindBuffer(gl.ARRAY_BUFFER, E.ibuf); gl.bufferSubData(gl.ARRAY_BUFFER, 0, E.idata, 0, n * PF);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, n); gl.bindVertexArray(E.vaoE);
    }
    gl.disable(gl.BLEND);
    var t = E.tex, d = prog('down'), b = prog('blur'), c = prog('comp');
    pass(d, 'l1', t.l1.w, t.l1.h); bindT(d, 'uTex', 'm', 0); gl.uniform2f(d.u.uSrcT, 1 / t.m.w, 1 / t.m.h); gl.uniform2f(d.u.uDst, t.l1.w, t.l1.h); gl.uniform1f(d.u.uThr, 0.22); gl.drawArrays(gl.TRIANGLES, 0, 3);
    pass(d, 'l2', t.l2.w, t.l2.h); bindT(d, 'uTex', 'l1', 0); gl.uniform2f(d.u.uSrcT, 1 / t.l1.w, 1 / t.l1.h); gl.uniform2f(d.u.uDst, t.l2.w, t.l2.h); gl.uniform1f(d.u.uThr, 0.0); gl.drawArrays(gl.TRIANGLES, 0, 3);
    blur2('l2', 'l2b', b);
    pass(d, 'l3', t.l3.w, t.l3.h); bindT(d, 'uTex', 'l2', 0); gl.uniform2f(d.u.uSrcT, 1 / t.l2.w, 1 / t.l2.h); gl.uniform2f(d.u.uDst, t.l3.w, t.l3.h); gl.uniform1f(d.u.uThr, 0.0); gl.drawArrays(gl.TRIANGLES, 0, 3);
    blur2('l3', 'l3b', b);
    pass(c, null, E.w, E.h); bindT(c, 'uM', 'm', 0); bindT(c, 'uB1', 'l1', 1); bindT(c, 'uB2', 'l2', 2); bindT(c, 'uB3', 'l3', 3);
    gl.uniform2f(c.u.uDst, E.w, E.h); gl.uniform3f(c.u.uK, 0.32, 0.5, 0.75);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
  function blur2(a, tmp, b) {
    var gl = E.gl, t = E.tex[a];
    pass(b, tmp, t.w, t.h); bindT(b, 'uTex', a, 0); gl.uniform2f(b.u.uStep, 1 / t.w, 0); gl.uniform2f(b.u.uDst, t.w, t.h); gl.drawArrays(gl.TRIANGLES, 0, 3);
    pass(b, a, t.w, t.h); bindT(b, 'uTex', tmp, 0); gl.uniform2f(b.u.uStep, 0, 1 / t.h); gl.uniform2f(b.u.uDst, t.w, t.h); gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  /* host shake (only the host, restored afterwards) */
  var baseT = new WeakMap();
  function hostBase(h) { var b = baseT.get(h); if (!b) { b = { t: h.style.transform || '', n: 0 }; baseT.set(h, b); } return b; }
  function applyShake(f) {
    if (!f.host || !f.sh) return;
    var k = (f.t - f.sh.t0) / f.sh.dur;
    if (k >= 1) { f.host.style.transform = f.sh.base.t; f.sh = null; return; }
    if (k < 0) return;
    var a = f.sh.amp * (1 - k) * (1 - k);
    f.host.style.transform = f.sh.base.t + ' translate3d(' + (a * Math.sin(f.t * 97 + 1.3)).toFixed(2) + 'px,' + (a * f.sh.vy * Math.cos(f.t * 83 + 0.4)).toFixed(2) + 'px,0)';
  }

  function warp(f) {
    var t = f.t, te = t;
    for (var i = 0; i < f.stops.length; i++) { var s = f.stops[i]; te -= 0.92 * clamp(t - s[0], 0, s[1]); }
    return te;
  }
  function frame() {
    E.raf = 0;
    try {
      var t0 = performance.now();
      var now = clockNow(), manual = !!FX._clock, dt = (now - E.last) / 1000; E.last = now;
      if (!manual) dt = Math.min(dt, 0.05) * (FX.timeScale || 1);
      if (dt < 0) dt = 0;
      var rate = 1, done = [];
      for (var i = 0; i < E.fx.length; i++) {
        var f = E.fx[i]; f.t += dt;
        var te = warp(f), dte = te - f.te; f.te = te;
        for (var j = 0; j < f.stops.length; j++) { var s = f.stops[j]; if (f.t >= s[0] && f.t < s[0] + s[1]) rate = 0.08; }
        f.spec.update(f, te, dte);
        applyShake(f);
        if (te >= f.spec.dur) done.push(f);
      }
      E.acc += dt * rate; var steps = 0, maxSteps = manual ? 900 : 10, h = 1 / 120;
      while (E.acc >= h && steps < maxSteps) { simP(h, now / 1000); E.acc -= h; steps++; }
      if (steps >= maxSteps) E.acc = 0;
      render();
      for (i = 0; i < done.length; i++) finish(done[i]);
      E.stat.ms = E.stat.ms * 0.9 + (performance.now() - t0) * 0.1; E.stat.n++;
      if (E.fx.length) E.raf = requestAnimationFrame(frame); else stopAll();
    } catch (err) { killAll(); }
  }
  function finish(f) {
    var k = E.fx.indexOf(f); if (k >= 0) E.fx.splice(k, 1);
    if (f.host) { if (f.sh) f.sh = null; var b = baseT.get(f.host); if (b && --b.n <= 0) { f.host.style.transform = b.t; baseT.delete(f.host); } }
    try { f.resolve(); } catch (e) {}
  }
  function stopAll() {
    if (E.raf) cancelAnimationFrame(E.raf); E.raf = 0;
    for (var i = 0; i < MAXP; i++) P.life[i] = 0;
    if (E.cv && E.cv.parentNode) E.cv.parentNode.removeChild(E.cv);
  }
  function killAll() { var l = E.fx.slice(); for (var i = 0; i < l.length; i++) finish(l[i]); E.fx.length = 0; stopAll(); }

  function geo(o) {
    var r = o.rect || (o.host && o.host.getBoundingClientRect()) || { left: 0, top: 0, width: W.innerWidth, height: W.innerHeight, right: W.innerWidth, bottom: W.innerHeight };
    var dir = o.dir === -1 ? -1 : 1;
    var ox = o.origin ? o.origin.x : (dir > 0 ? r.left + r.width * 0.2 : r.left + r.width * 0.8);
    var oy = o.origin ? o.origin.y : r.top + r.height * 0.55;
    var U = clamp(Math.min(r.height * 0.95, r.width * 0.75), 170, 560);
    var far = dir > 0 ? r.left + r.width : r.left;
    return { r: r, vw: W.innerWidth, vh: W.innerHeight, dir: dir, ox: ox, oy: oy, U: U, far: far, top: r.top, bot: r.top + r.height };
  }
  function run(name, opts, build) {
    if (!opts || opts.reduced) return Promise.resolve();
    var ok = false; try { ok = initGL(); } catch (e) { ok = false; }
    if (!ok) return fallback(name, opts);
    return new Promise(function (resolve) {
      try {
        prog(name);
        var g = geo(opts), spec = build(g, mulberry((Math.random() * 1e9) | 0));
        var f = { name: name, g: g, spec: spec, t: 0, te: 0, host: opts.host || null, resolve: resolve, sh: null,
          A: new Float32Array(4), B: new Float32Array(4), C: new Float32Array(4), D: new Float32Array(4), em: {}, fl: {} };
        var off = 0; f.stops = (spec.stops || []).map(function (s) { var r = [s[0] + off, s[1]]; off += s[1] * 0.92; return r; });
        f.shake = function (amp, dur, vy) { if (!f.host) return; var b = hostBase(f.host); f.sh = { t0: f.t, dur: dur, amp: amp, vy: vy || 1, base: b }; };
        f.emit = function (key, rate, dt) { var a = (f.em[key] || 0) + rate * dt; var n = Math.floor(a); f.em[key] = a - n; return n; };
        f.once = function (key) { if (f.fl[key]) return false; f.fl[key] = 1; return true; };
        if (f.host) { hostBase(f.host).n++; f.sh = null; }
        sizeUp();
        if (!E.cv.parentNode) document.body.appendChild(E.cv);
        E.fx.push(f);
        if (!E.raf) { E.last = clockNow(); E.raf = requestAnimationFrame(frame); }
      } catch (e) { killAll(); resolve(); }
    });
  }

  /* ------------------------------------------------------------------ effects */
  // Sonic Blade (Lord Knight): wind-up glint, release, giant crimson crescent wave that crosses the target and breaks apart.
  function buildSonic(g, rnd) {
    var T0 = 0.15, TR = 0.92, U = g.U, dir = g.dir;
    var dist = Math.max(U * 0.6, Math.abs(g.far - g.ox) - U * 0.12), lastCx = g.ox, hitX = g.r.left + g.r.width * 0.5;
    return { dur: 1.28, stops: [[T0, 0.045]],
      update: function (f, te, dt) {
        var u = sat((te - T0) / TR), pr = 1 - Math.pow(1 - u, 1.65);
        var cx = g.ox + dir * (U * 0.1 + dist * pr);
        var pop = te < T0 ? 0.6 : 0.62 + 0.38 * eo3((te - T0) / 0.1);
        var Rc = U * 0.58 * (pop + 0.12 * u);
        var inten = te < T0 ? 0 : sat((te - T0) / 0.025) * (1 - sstep(0.6, 1, u) * 0.45);
        var dis = sstep(0.5, 1, u) * 0.92;
        var gat = te < T0 ? Math.pow(te / T0, 1.5) : Math.exp(-(te - T0) / 0.05);
        var fl = te >= T0 ? Math.exp(-(te - T0) / 0.07) : 0;
        var sm = 1.5 + 4.5 * sat((te - T0) / 0.08) * (1 - u * 0.6);
        f.A[0] = cx; f.A[1] = g.oy; f.A[2] = Rc; f.A[3] = inten;
        f.B[0] = gat; f.B[1] = fl; f.B[2] = sm; f.B[3] = dis;
        f.C[0] = g.ox; f.C[1] = g.oy; f.C[2] = U;
        var vwave = dt > 0 ? (cx - lastCx) / dt : 0; lastCx = cx;
        var i, n, a, c;
        if (te < T0) { // gather embers
          n = f.emit('g', 140, dt);
          for (i = 0; i < n; i++) { a = rnd() * 6.283; var rr = U * (0.25 + rnd() * 0.4), lf = 0.12 + rnd() * 0.08;
            spawn(g.ox + Math.cos(a) * rr, g.oy + Math.sin(a) * rr, -Math.cos(a) * rr / lf, -Math.sin(a) * rr / lf, lf, 1.6 + rnd(), 0.025, 0, 0, 0, 1, 0.45, 0.3, 1.4); }
        }
        if (te >= T0 && f.once('launch')) {
          for (i = 0; i < 46; i++) { a = (rnd() - 0.5) * 1.3; var sp = 500 + rnd() * 1100; c = rnd();
            spawn(g.ox + dir * U * 0.08, g.oy + (rnd() - 0.5) * U * 0.3, dir * Math.cos(a) * sp, Math.sin(a) * sp, 0.25 + rnd() * 0.35, 1.4 + rnd() * 2, 0.035, 3.5, 300, 0, 1, 0.5 + c * 0.45, 0.35 + c * 0.5, 1.6); }
          for (i = 0; i < 7; i++) spawn(g.ox + dir * U * 0.05, g.oy + (rnd() - 0.5) * U * 0.4, dir * (60 + rnd() * 120), (rnd() - 0.5) * 60, 0.7 + rnd() * 0.4, U * (0.12 + rnd() * 0.1), 0, 2, -30, 1 + rnd() * 0.5, 0.22, 0.06, 0.07, 0.35, U * 0.25, 60);
        }
        if (inten > 0.2 && u < 0.88) { // sparks shed from the leading edge and tips
          n = f.emit('e', 260, dt);
          for (i = 0; i < n; i++) { a = (rnd() * 2 - 1) * 1.0; var lx = Rc * Math.cos(a) - Rc, ly = Rc * Math.sin(a); c = rnd();
            spawn(cx + dir * lx, g.oy + ly, dir * (vwave * dir * 0.3 + (rnd() - 0.3) * 260), ly / Rc * 260 + (rnd() - 0.5) * 140, 0.22 + rnd() * 0.4, 1.2 + rnd() * 2.2, 0.04, 3, 220, 0, 1, 0.3 + c * 0.55, 0.2 + c * 0.45, 1.3 + rnd()); }
        }
        if ((cx - hitX) * dir > 0 && inten > 0.3 && f.once('hit')) {
          f.shake(Math.min(7, U * 0.02), 0.2, 0.6);
          for (i = 0; i < 34; i++) { a = (rnd() - 0.5) * 2.4; var s2 = 300 + rnd() * 700; c = rnd();
            spawn(hitX, g.oy + (rnd() - 0.5) * U * 0.6, dir * Math.cos(a) * s2, Math.sin(a) * s2, 0.3 + rnd() * 0.3, 1.3 + rnd() * 1.8, 0.03, 3, 500, 0, 1, 0.55 + c * 0.4, 0.4 + c * 0.5, 1.5); }
        }
      } };
  }

  // Shockwave (Blade Master): overhead downward slash, slam into the ground (hit-stop), a perspective ring,
  // and a standing blade-wave of compressed air that runs forward, cutting a field of slashes and raising dust.
  function buildShock(g, rnd) {
    var U = g.U, dir = g.dir;
    var ground = clamp(g.top + g.r.height * 0.86, g.oy + U * 0.22, g.vh - 6);
    var ix = g.ox + dir * U * 0.4, iy = ground;
    var lx = U * 0.4, ly = ground - g.oy;
    var Rs = clamp(Math.hypot(lx, ly), U * 0.35, U * 0.95);
    var thEnd = Math.atan2(lx, -ly), th0 = -0.55;
    var TS = 0.03, TI = 0.17;
    var D = Math.abs(g.far - ix) + U * 0.25, lastWx = 0;
    return { dur: 1.38, stops: [[TI, 0.07]],
      update: function (f, te, dt) {
        var x = sat((te - TS) / (TI - TS)), th = th0 + (thEnd - th0) * (x * x * (2.2 - 1.2 * x));
        var swI = te < TS ? 0 : te < TI ? sat((te - TS) / 0.03) : Math.exp(-(te - TI) / 0.11);
        var k = te - TI, rx = sat(k / 0.6);
        var ringR = k > 0 ? U * 0.04 + U * 0.78 * eoX(rx) : 0, ringI = k > 0 ? Math.pow(1 - rx, 2) : 0;
        var wu = sat(k / 0.82), wx = U * 0.04 + D * (1 - Math.pow(1 - wu, 2.1));
        var wI = k > 0 ? sat(k / 0.03) * (1 - sstep(0.62, 1, wu)) : 0;
        var wH = U * 0.58 * (1 - 0.5 * wu);
        var dI = k > 0 ? sat(k / 0.08) * (1 - sstep(0.75, 1.18, te)) : 0;
        f.A[0] = ix; f.A[1] = iy; f.A[2] = ground; f.A[3] = U;
        f.B[0] = Math.min(th, thEnd); f.B[1] = swI; f.B[2] = ringR; f.B[3] = ringI;
        f.C[0] = wx; f.C[1] = wI; f.C[2] = wH; f.C[3] = dI;
        f.D[0] = g.ox; f.D[1] = g.oy; f.D[2] = Rs; f.D[3] = th0;
        var i, n, a, c, s;
        if (te >= TI && f.once('imp')) {
          f.shake(Math.min(9, U * 0.026), 0.3, 1.5);
          for (i = 0; i < 44; i++) { a = -1.57 + (rnd() - 0.5) * 2.6; s = 350 + rnd() * 900; c = rnd();
            spawn(ix, iy - 2, Math.cos(a) * s, Math.sin(a) * s, 0.3 + rnd() * 0.4, 1.3 + rnd() * 1.8, 0.03, 2.8, 1300, 0, 0.55 + c * 0.4, 0.78 + c * 0.2, 1, 1.6); }
          for (i = 0; i < 16; i++) { a = -1.57 + (rnd() - 0.5) * 2.0; s = 250 + rnd() * 550;
            spawn(ix + (rnd() - 0.5) * U * 0.15, iy - 3, Math.cos(a) * s, Math.sin(a) * s, 0.5 + rnd() * 0.35, 2.5 + rnd() * 4, 0, 1, 1600, 1 + rnd() * 0.5, 0.06, 0.07, 0.1, 0.95, 0); }
          for (i = 0; i < 9; i++) spawn(ix + (rnd() - 0.5) * U * 0.6, iy - rnd() * U * 0.08, (rnd() - 0.5) * 200, -30 - rnd() * 60, 0.8 + rnd() * 0.45, U * (0.1 + rnd() * 0.1), 0, 2.2, -20, 1 + rnd() * 0.5, 0.36, 0.4, 0.48, 0.5, U * 0.3, 80);
        }
        if (wI > 0.15) {
          var fx = ix + dir * wx, vw = dt > 0 ? (wx - lastWx) / dt : 0;
          n = f.emit('sp', 150, dt);
          for (i = 0; i < n; i++) { c = rnd(); spawn(fx, ground - rnd() * wH * 0.7, dir * (vw * 0.35 + rnd() * 120), -80 - rnd() * 420, 0.2 + rnd() * 0.3, 1.1 + rnd() * 1.6, 0.04, 3, 700, 0, 0.6 + c * 0.35, 0.82 + c * 0.18, 1, 1.4); }
          n = f.emit('db', 34, dt);
          for (i = 0; i < n; i++) spawn(fx, ground - 2, dir * (vw * 0.2 + rnd() * 100), -200 - rnd() * 380, 0.45 + rnd() * 0.3, 2 + rnd() * 3.5, 0, 1, 1500, 1 + rnd() * 0.5, 0.07, 0.08, 0.11, 0.9, 0);
          n = f.emit('du', 26, dt);
          for (i = 0; i < n; i++) spawn(fx - dir * rnd() * U * 0.1, ground - rnd() * U * 0.05, dir * vw * 0.12, -20 - rnd() * 50, 0.7 + rnd() * 0.4, U * (0.07 + rnd() * 0.07), 0, 2, -15, 1 + rnd() * 0.5, 0.38, 0.42, 0.5, 0.42, U * 0.22, 70);
        }
        lastWx = wx;
      } };
  }

  // Berserker Blade (Blade Master): the Nasod arm charges, a giant energy blade grows overhead,
  // a wind-up then a 150 degree overhead slam, hit-stop, ground ring, the slash afterimage dissolves.
  function buildBerserk(g, rnd) {
    var U = g.U, dir = g.dir;
    var px = g.ox, py = g.oy - U * 0.12, L = U * 1.3;
    var ground = clamp(g.top + g.r.height * 0.9, py + U * 0.3, g.vh - 6);
    var cphi = clamp((ground - py) / L, 0.2, 0.95), thEnd = Math.PI - Math.acos(cphi), th0 = -0.42;
    var ix = px + dir * L * Math.sin(thEnd), iy = py - L * Math.cos(thEnd);
    var TC = 0.42, TI = 0.54;
    return { dur: 1.62, stops: [[TI, 0.085]],
      update: function (f, te, dt) {
        var grow = eo3((te - 0.06) / 0.3), th;
        if (te < 0.3) th = th0 * 0.6 + th0 * 0.4 * sat(te / 0.3);
        else if (te < TC) th = th0 - 0.16 * Math.sin(sat((te - 0.3) / (TC - 0.3)) * 1.5708);
        else { var x = sat((te - TC) / (TI - TC)); var s0 = th0 - 0.16; th = s0 + (thEnd - s0) * (x * x * (2.4 - 1.4 * x)); }
        var k = te - TI;
        var bI = te < TI ? sat(te / 0.12) * (te > TC ? 0.75 : 1) : Math.exp(-k / 0.1);
        var swI = te < TC ? 0 : te < TI ? 1 : Math.max(0, 1 - sstep(0.05, 0.95, k));
        var ch = te < TC ? sstep(0, 0.25, te) : Math.exp(-(te - TC) / 0.05);
        var fl = k >= 0 ? Math.exp(-k / 0.07) : 0;
        var rx = sat(k / 0.62), ringR = k > 0 ? U * 0.04 + U * 0.95 * eoX(rx) : 0, ringI = k > 0 ? Math.pow(1 - rx, 1.8) : 0;
        var dis = k > 0 ? sstep(0.08, 0.95, k) * 0.9 : 0;
        f.A[0] = px; f.A[1] = py; f.A[2] = L; f.A[3] = Math.min(th, thEnd);
        f.B[0] = bI; f.B[1] = grow; f.B[2] = swI; f.B[3] = th0 - 0.16;
        f.C[0] = ch; f.C[1] = fl; f.C[2] = ringR; f.C[3] = ringI;
        f.D[0] = ix; f.D[1] = iy; f.D[2] = dis; f.D[3] = U;
        var i, n, a, c, s, rr, lf;
        if (te < TC) {
          n = f.emit('in', 170, dt);
          for (i = 0; i < n; i++) { a = rnd() * 6.283; rr = U * (0.3 + rnd() * 0.5); lf = 0.16 + rnd() * 0.12;
            spawn(px + Math.cos(a) * rr, py + Math.sin(a) * rr, -Math.cos(a) * rr / lf, -Math.sin(a) * rr / lf, lf, 1.4 + rnd() * 1.2, 0.03, 0, 0, 0, 0.55, 0.8, 1, 1.4); }
          n = f.emit('bl', 70 * grow, dt);
          for (i = 0; i < n; i++) { var sl = rnd() * L * grow, bx = px + dir * Math.sin(th) * sl, by = py - Math.cos(th) * sl;
            spawn(bx + (rnd() - 0.5) * 14, by, (rnd() - 0.5) * 90, -40 - rnd() * 120, 0.3 + rnd() * 0.3, 1.2 + rnd(), 0.02, 2, -50, 0, 0.6, 0.85, 1, 1.2); }
        }
        if (te >= TC && te < TI) {
          n = f.emit('tr', 520, dt);
          for (i = 0; i < n; i++) { var fr = 0.55 + rnd() * 0.45, tx = px + dir * Math.sin(th) * L * fr, ty = py - Math.cos(th) * L * fr;
            spawn(tx, ty, dir * Math.cos(th) * 300 * rnd() + (rnd() - 0.5) * 160, Math.sin(th) * 300 * rnd() + (rnd() - 0.5) * 160, 0.25 + rnd() * 0.3, 1.3 + rnd() * 1.5, 0.03, 3, 400, 0, 0.6, 0.85, 1, 1.5); }
        }
        if (te >= TI && f.once('imp')) {
          f.shake(Math.min(12, U * 0.032), 0.38, 1.6);
          for (i = 0; i < 90; i++) { a = -1.57 + (rnd() - 0.5) * 2.9; s = 400 + rnd() * 1200; c = rnd();
            spawn(ix, iy - 2, Math.cos(a) * s, Math.sin(a) * s, 0.3 + rnd() * 0.5, 1.3 + rnd() * 2.2, 0.03, 2.6, 1300, 0, 0.55 + c * 0.45, 0.8 + c * 0.2, 1, 1.7); }
          for (i = 0; i < 22; i++) { a = -1.57 + (rnd() - 0.5) * 2.2; s = 300 + rnd() * 650;
            spawn(ix + (rnd() - 0.5) * U * 0.2, iy - 3, Math.cos(a) * s, Math.sin(a) * s, 0.55 + rnd() * 0.4, 3 + rnd() * 5, 0, 1, 1700, 1 + rnd() * 0.5, 0.05, 0.06, 0.09, 0.95, 0); }
          for (i = 0; i < 14; i++) spawn(ix + (rnd() - 0.5) * U * 0.9, iy - rnd() * U * 0.12, (rnd() - 0.5) * 260, -40 - rnd() * 90, 0.9 + rnd() * 0.5, U * (0.12 + rnd() * 0.12), 0, 2, -20, 1 + rnd() * 0.5, 0.34, 0.38, 0.47, 0.5, U * 0.35, 90);
        }
      } };
  }

  /* ------------------------------------------------------------------ Canvas2D fallback */
  function fallback(name, opts) {
    return new Promise(function (resolve) {
      var cv, raf = 0;
      try {
        var g = geo(opts), s = Math.min(W.devicePixelRatio || 1, 2);
        cv = document.createElement('canvas'); cv.width = Math.round(g.vw * s); cv.height = Math.round(g.vh * s);
        cv.style.cssText = 'position:fixed;left:0;top:0;width:100vw;height:100vh;pointer-events:none;z-index:2147483000;';
        document.body.appendChild(cv);
        var c = cv.getContext('2d'), t0 = clockNow(), U = g.U, dir = g.dir;
        var col = name === 'sonic' ? ['255,80,60', '255,235,225'] : ['90,170,255', '235,245,255'];
        var end = function () { if (raf) cancelAnimationFrame(raf); if (cv && cv.parentNode) cv.parentNode.removeChild(cv); resolve(); };
        var draw = function () {
          raf = 0;
          var t = (clockNow() - t0) / 1000 * (FX.timeScale || 1);
          if (t > 1.1) return end();
          c.setTransform(s, 0, 0, s, 0, 0); c.clearRect(0, 0, g.vw, g.vh); c.globalCompositeOperation = 'lighter';
          var u = eo3(t / 0.9), fade = 1 - sstep(0.6, 1.1, t);
          if (name === 'sonic') {
            var cx = g.ox + dir * (Math.abs(g.far - g.ox) + U * 0.3) * u, R = U * 0.58;
            for (var k = 0; k < 3; k++) { c.beginPath(); c.lineWidth = U * (0.16 - k * 0.05); c.strokeStyle = 'rgba(' + (k === 2 ? col[1] : col[0]) + ',' + (0.35 + k * 0.25) * fade + ')';
              c.arc(cx - dir * R, g.oy, R, dir > 0 ? -1 : Math.PI - 1, dir > 0 ? 1 : Math.PI + 1); c.stroke(); }
          } else {
            var gy = clamp(g.top + g.r.height * 0.86, g.oy + U * 0.2, g.vh - 6), rr = U * 1.6 * u;
            c.save(); c.translate(g.ox + dir * U * 0.4, gy); c.scale(1, 0.3); c.beginPath(); c.arc(0, 0, rr, 0, 6.283);
            c.lineWidth = U * 0.06; c.strokeStyle = 'rgba(' + col[0] + ',' + 0.7 * fade + ')'; c.stroke(); c.restore();
            c.beginPath(); c.lineWidth = U * 0.05; c.strokeStyle = 'rgba(' + col[1] + ',' + 0.8 * (1 - sstep(0, 0.4, t)) + ')';
            c.arc(g.ox, g.oy, U * (name === 'berserker' ? 1.1 : 0.6), -1.9, -1.9 + 2.8 * eo3(t / 0.2)); c.stroke();
          }
          raf = requestAnimationFrame(draw);
        };
        raf = requestAnimationFrame(draw);
      } catch (e) { if (raf) cancelAnimationFrame(raf); if (cv && cv.parentNode) cv.parentNode.removeChild(cv); resolve(); }
    });
  }

  FX.register('sonic', function (o) { return run('sonic', o, buildSonic); });
  FX.register('shockwave', function (o) { return run('shockwave', o, buildShock); });
  FX.register('berserker', function (o) { return run('berserker', o, buildBerserk); });

  W.SkillFXSwords = {
    warm: function () { try { if (initGL()) { prog('sonic'); prog('shockwave'); prog('berserker'); } } catch (e) {} },
    killAll: function () { try { killAll(); } catch (e) {} },
    stats: function () { return { cpuMs: E.stat.ms, frames: E.stat.n, particles: P.live, gl: !!E.ok, hdr: E.half, scale: E.s }; }
  };
})();

  });

  /* ======================= magic-gl: luna ======================= */
  load(['luna'], function () {
/* skillfx-magic.js: Rune Slayer skill effects (Luna Blade, Phoenix Talon, Splash Explosion).
   WebGL2: HDR scene buffer, per-effect fragment shaders (domain-warped noise fire with a colour ramp,
   SDF rune circles that draw on and shatter, SDF phoenix), analytic GPU particles (instanced streaks,
   embers, rune shards, smoke), a 4-level bloom chain and a filmic composite. Minimal Canvas2D fallback.
   Every frame is a pure function of time, so effects can be slowed (window.SkillFXSpeed) or frozen
   (window.__skillfxSeek = ms) for study. */
(function () {
  'use strict';
  window.SkillFX = window.SkillFX || { _r: {}, register(name, fn) { this._r[name] = fn; },
    play(name, opts) { const f = this._r[name]; if (!f || opts.reduced) return Promise.resolve(); try { return Promise.resolve(f(opts)).catch(() => {}); } catch (e) { return Promise.resolve(); } } };
  const SFX = window.SkillFX;

  /* ------------------------------------------------------------------ GLSL */
  const COMMON = `#version 300 es
precision highp float;
uniform vec2 uRes; uniform float uSc; uniform float uT; uniform vec2 uO; uniform vec2 uTg; uniform float uDir;
uniform float uS; uniform float uEnc; uniform vec4 uV0; uniform vec4 uV1; uniform vec4 uV2;
out vec4 o;
#define PI 3.14159265
#define TAU 6.2831853
float hash(vec2 p){ p=fract(p*vec2(123.34,456.21)); p+=dot(p,p+45.32); return fract(p.x*p.y); }
vec2 hash2(vec2 p){ float n=hash(p); return vec2(n, hash(p+n+17.17)); }
float noise(vec2 p){ vec2 i=floor(p), f=fract(p); vec2 u=f*f*(3.-2.*f);
  float a=dot(hash2(i)*2.-1., f), b=dot(hash2(i+vec2(1,0))*2.-1., f-vec2(1,0));
  float c=dot(hash2(i+vec2(0,1))*2.-1., f-vec2(0,1)), d=dot(hash2(i+vec2(1,1))*2.-1., f-vec2(1,1));
  return 0.5+0.75*mix(mix(a,b,u.x),mix(c,d,u.x),u.y); }
const mat2 FM=mat2(1.6,1.2,-1.2,1.6);
float fbm(vec2 p){ float s=0., a=0.5; for(int i=0;i<5;i++){ s+=a*noise(p); p=FM*p; a*=0.5; } return s/0.96875; }
float fbm3(vec2 p){ float s=0., a=0.5; for(int i=0;i<3;i++){ s+=a*noise(p); p=FM*p; a*=0.5; } return s/0.875; }
mat2 rot(float a){ float c=cos(a), s=sin(a); return mat2(c,s,-s,c); }
float sdSeg(vec2 p, vec2 a, vec2 b){ vec2 pa=p-a, ba=b-a; float h=clamp(dot(pa,ba)/max(dot(ba,ba),1e-5),0.,1.); return length(pa-ba*h); }
float tapered(vec2 p, vec2 a, vec2 b, float ra, float rb){ vec2 pa=p-a, ba=b-a; float h=clamp(dot(pa,ba)/max(dot(ba,ba),1e-5),0.,1.); return length(pa-ba*h)-mix(ra,rb,h); }
float smin(float a, float b, float k){ float h=clamp(0.5+0.5*(b-a)/k,0.,1.); return mix(b,a,h)-k*h*(1.-h); }
float ln(float d, float w){ return exp(-(d*d)/(w*w)); }
float eo(float x){ x=clamp(x,0.,1.); return 1.-pow(1.-x,3.); }
vec2 px(){ vec2 f=gl_FragCoord.xy/uSc; return vec2(f.x, uRes.y-f.y); }
vec3 fireRamp(float x){ x=clamp(x,0.,1.);
  vec3 c=mix(vec3(0.0),vec3(0.42,0.03,0.02),smoothstep(0.0,0.22,x));
  c=mix(c,vec3(1.0,0.26,0.03),smoothstep(0.18,0.48,x));
  c=mix(c,vec3(1.0,0.66,0.18),smoothstep(0.45,0.72,x));
  c=mix(c,vec3(1.0,0.95,0.82),smoothstep(0.72,0.96,x));
  return c*(1.+1.5*smoothstep(0.62,1.,x)); }
vec2 vorCell(vec2 x){ vec2 n=floor(x), f=fract(x); float md=8.; vec2 mc=n;
  for(int j=-1;j<=1;j++) for(int i=-1;i<=1;i++){ vec2 g=vec2(i,j); vec2 r=g+hash2(n+g)-f; float d=dot(r,r); if(d<md){ md=d; mc=n+g+hash2(n+g); } }
  return mc; }
const vec4 GS[8]=vec4[8](vec4(-.28,-.32,-.28,.32),vec4(.28,-.32,.28,.32),vec4(0.,-.34,0.,.34),vec4(-.28,-.32,.28,-.32),
  vec4(-.28,.32,.28,.32),vec4(-.28,-.32,.28,.32),vec4(-.28,0.,.28,0.),vec4(.28,-.32,-.28,.32));
float glyph(vec2 g, float id){ float d=1e3; int cnt=0;
  for(int k=0;k<8;k++){ float h=hash(vec2(id*1.37+3.1, float(k)*7.13+id)); if(h>0.56 && cnt<3){ cnt++; vec4 s=GS[k]; d=min(d, sdSeg(g, s.xy, s.zw)); } }
  if(cnt==0) d=min(sdSeg(g,GS[2].xy,GS[2].zw), length(g-vec2(0.,-.1))-0.0);
  return d; }
/* SDF rune circle: returns (crisp line intensity, soft halo, draw head). q in px around centre. */
vec3 runeCircle(vec2 q, float R, float ang, float draw, float sh, float seed, float nStar, float w){
  if(dot(q,q)>R*R*(1.15+sh*1.8)*(1.15+sh*1.8)) return vec3(0.);
  float fadeMul=1., flash=0.;
  if(sh>0.){ vec2 cc=vorCell(q/(R*0.26)+seed); vec2 h=hash2(cc*1.7+seed); float dl=h.x*0.45;
    float s=clamp((sh-dl)/(1.-dl*0.9),0.,1.); vec2 ctr=cc*R*0.26 - seed*R*0.26; vec2 dv=normalize(ctr+vec2(1e-3));
    q -= dv*(s*s*R*0.55 + s*R*0.08) + vec2(0., s*s*R*0.25);
    q = rot((h.y-0.5)*s*1.2)*q;
    fadeMul=1.-smoothstep(0.25,1.,s); flash=step(0.001,s)*exp(-s*9.)*2.; }
  float r=length(q); float a=atan(q.y,q.x);
  float aa=fract((a-ang)/TAU+2.);
  float dR=smoothstep(0.,0.55,draw), dG=smoothstep(0.25,0.8,draw), dS=clamp((draw-0.45)/0.45,0.,1.), dI=smoothstep(0.85,1.,draw);
  float I=0., dmin=1e4;
  float vr=smoothstep(dR+0.004,dR-0.004,aa);
  float d1=abs(r-R), d2=abs(r-R*0.945), d3=abs(r-R*0.66), d4=abs(r-R*0.61);
  I+=(ln(d1,w*1.25)+ln(d2,w*0.8)*0.8)*vr; dmin=min(dmin, mix(1e4,min(d1,d2),vr));
  float vr2=smoothstep(dR+0.004,dR-0.004,fract(aa+0.5));
  I+=(ln(d3,w)*0.9+ln(d4,w*0.7)*0.6)*vr2; dmin=min(dmin, mix(1e4,min(d3,d4),vr2));
  /* glyph band */
  float b0=R*0.70, b1=R*0.905; float ch=b1-b0; float N=32.;
  float ca=aa*N; float ci=floor(ca); float cu=fract(ca)-0.5; float cw=TAU*(b0+b1)*0.5/N;
  float cv=(r-(b0+b1)*0.5)/ch;
  if(abs(cv)<0.6 && ci/N<dG){ float gd=glyph(vec2(cu*cw/ch, cv)*1.12, ci+seed*31.)*ch/1.12; I+=ln(gd,w*0.85); dmin=min(dmin,gd); }
  /* star polygon */
  float rs=R*0.61; float sa=-ang*1.4+seed;
  for(int i=0;i<6;i++){ float fi=float(i); if(fi>=nStar) break;
    float pr=clamp(dS*nStar-fi,0.,1.); if(pr<=0.) break;
    float a0=sa+fi*2.*TAU/nStar, a1=sa+(fi+1.)*2.*TAU/nStar;
    if(nStar>5.5){ a0=sa+fi*TAU/6.; a1=a0+2.*TAU/6.; }
    vec2 A=rs*vec2(cos(a0),sin(a0)), B=rs*vec2(cos(a1),sin(a1)); B=mix(A,B,pr);
    float sd=sdSeg(q,A,B); I+=ln(sd,w); dmin=min(dmin,sd);
    if(pr<1.) I+=ln(length(q-B),w*4.)*2.; }
  float d5=abs(r-R*0.26); I+=ln(d5,w)*dI; dmin=min(dmin,mix(1e4,d5,dI));
  float head=0.; if(dR<0.999 && dR>0.001){ vec2 hp=R*vec2(cos(ang+dR*TAU),sin(ang+dR*TAU)); head=exp(-dot(q-hp,q-hp)/(w*w*36.)); }
  return vec3(I*fadeMul*(1.+flash), exp(-dmin/(w*7.))*fadeMul*(1.+flash), head);
}
/* fireball: rgb emissive, a smoke. */
vec4 fireball(vec2 p, vec2 c, float R, float tau, float life, float seed){
  vec2 q=(p-c)/max(R,1.); float r=length(q);
  if(r>1.7) return vec4(0.);
  float age=clamp(tau/life,0.,1.);
  vec2 w=vec2(fbm3(q*1.7+seed+vec2(0.,tau*1.2)), fbm3(q*1.7+seed+5.2-vec2(tau*0.9,0.)));
  vec2 qq=q*(1.-0.3*age);
  float n=fbm(qq*2.4+(w-0.5)*2.2+vec2(0.,tau*0.8)+seed*3.);
  float dens=smoothstep(1.0,0.35,r+(n-0.5)*1.1);
  float hot=dens*(0.15+1.6*n*n);
  float heat=hot*(1.25-age*1.3)-r*r*0.4*age-(1.-dens)*0.3-age*age*0.35;
  heat=clamp(heat,0.,1.);
  vec3 e=fireRamp(heat)*smoothstep(0.03,0.2,heat);
  float sm=dens*smoothstep(0.15,0.5,age)*(1.-smoothstep(0.65,1.,age))*smoothstep(0.3,0.,heat)*(0.4+0.8*n)*0.5*smoothstep(0.25,0.85,r+max(-q.y,0.)*0.6);
  e+=vec3(0.5,0.12,0.04)*sm*0.5*(1.-age);
  return vec4(e*(1.-smoothstep(0.75,1.,age)), sm);
}
`;

  /* ---- Luna Blade: a rune circle hovers over the target, a giant moon blade forms in it and is cast down;
          two moon-crescent slashes and a ground ring on impact; the circle shatters into shards. */
  const LUNA = COMMON + `
float bladeSD(vec2 q, float L, float W){
  float v=-q.y; float hw=W*0.5*min(1., v/(W*2.2)); hw*=1.-0.18*smoothstep(L*0.4,L,v);
  float d=max(max(abs(q.x)-hw, -v), v-L);
  vec2 g=q-vec2(0.,-L-W*0.12); g.y-= abs(g.x)*abs(g.x)/(W*9.); vec2 bb=abs(g)-vec2(W*1.45,W*0.13); float dg=length(max(bb,0.))+min(max(bb.x,bb.y),0.);
  vec2 h=q-vec2(0.,-L-W*0.95); vec2 hb=abs(h)-vec2(W*0.15,W*0.7); float dh=length(max(hb,0.))+min(max(hb.x,hb.y),0.);
  vec2 m=q-vec2(0.,-L-W*2.05); float dm=max(length(m)-W*0.6, -(length(m-vec2(W*0.26,-W*0.16))-W*0.5));
  return min(min(d,dg),min(dh,dm)); }
float crescent(vec2 q, float R, float a0, float span, float rev, float th, out float edge){
  float r=length(q); float a=atan(q.y,q.x); float u=mod(a-a0+TAU*2.,TAU)/span; edge=0.;
  if(u>1.||u>rev) return 0.;
  float tp=th*pow(sin(PI*u),0.7); float dOut=r-R, dIn=(R-tp)-r;
  float inside=smoothstep(1.6,-1.6,max(dOut,dIn));
  float tail=smoothstep(rev-0.95,rev-0.05,u);
  edge=ln(dOut,1.8)*step(-tp-2.,-dOut*0.)*tail;
  return inside*tail; }
void main(){
  vec2 p=px(); float t=uT, S=uS, TI=0.44; vec2 C=uV0.xy, G=uTg;
  vec3 col=vec3(0.); float sm=0.;
  /* hovering rune circle (horizontal disc in perspective) */
  if(t<1.3){
    vec2 q=p-C; q.y/=0.36; float R=S*0.5;
    float draw=eo(t/0.3); float sh=clamp((t-0.52)/0.55,0.,1.);
    vec3 rc=runeCircle(q,R,t*0.8,draw,sh,2.0,6.,1.9);
    float fl=1.+2.2*exp(-max(t-TI,0.)*9.)*step(TI,t);
    col+=(vec3(0.5,0.3,1.0)*rc.x*1.2+vec3(0.35,0.2,0.9)*rc.y*0.2+vec3(1.)*rc.z*2.5)*fl;
  }
  /* the giant moon blade */
  float tau=t-TI;
  if(t>0.14 && t<1.0){
    float L=S*0.92, W=S*0.15;
    float y0=C.y+S*0.12, y1=G.y+S*0.12;
    float ty = t<0.34 ? mix(C.y-L*0.25, y0, eo((t-0.14)/0.2)) : mix(y0, y1, pow(clamp((t-0.34)/(TI-0.34),0.,1.),2.6));
    vec2 B=vec2(G.x, ty); vec2 q=p-B;
    float d=bladeSD(q,L,W);
    float n=fbm(vec2(q.x/W*1.4, q.y/W*0.45 - t*5.));
    float form=smoothstep(0.14,0.32,t)*1.25, gone=smoothstep(0.6,0.95,t)*1.3;
    float show=smoothstep(n-0.08,n+0.08,form)*(1.-smoothstep(n-0.1,n+0.1,gone));
    if(tau>0.) show*=1.-smoothstep(G.y-2., G.y+S*0.05, p.y);
    float fill=smoothstep(1.2,-2.5,d), rim=ln(d,1.7), fuller=ln(q.x,1.5)*step(0.,-q.y)*step(-q.y,L)*smoothstep(0.,W*2.,-q.y);
    vec3 bc=vec3(0.3,0.2,0.85)*fill*(0.2+0.9*n*n)+vec3(0.75,0.7,1.0)*rim*1.5+vec3(1.0,0.97,1.0)*fuller*1.5+vec3(0.35,0.2,1.)*exp(-max(d,0.)/8.)*0.22;
    col+=bc*show;
    /* fall smear: ghosts of the blade above it, plus streaks off the edges */
    if(t>0.34 && t<TI+0.06){
      float k=clamp((t-0.34)/(TI-0.34),0.,1.); float off=S*0.09*k*k*(1.-smoothstep(TI,TI+0.06,t))*3.;
      float tr=0.;
      for(int i=1;i<6;i++){ float fi=float(i); tr+=exp(-max(bladeSD(q+vec2(0.,fi*off),L,W),0.)/2.5)*(1.-fi/6.); }
      float streak=ln(abs(q.x)-W*0.5,2.)*smoothstep(0.,-S*0.9*k,q.y)*step(q.y,0.);
      col+=vec3(0.45,0.4,1.)*(tr*0.35+streak*0.6);
    }
  }
  if(tau>0.){
    /* impact core flash, local and brief */
    vec2 dg=p-G; dg.y*=1.6;
    col+=vec3(0.9,0.85,1.)*exp(-dot(dg,dg)/(S*S*0.01))*exp(-tau*14.)*2.4;
    /* moon-crescent slashes */
    vec2 q=p-G; q.x*=uDir; float e1, e2;
    float r1=eo(tau/0.09), f1=1.-smoothstep(0.14,0.5,tau);
    float c1=crescent(q-vec2(-S*0.12,-S*0.18),S*0.56,-2.55,2.8,r1,S*0.13,e1);
    float r2=eo((tau-0.05)/0.09), f2=1.-smoothstep(0.2,0.55,tau);
    float c2=tau>0.05?crescent(vec2(-q.x,q.y)-vec2(-S*0.12,-S*0.18),S*0.5,-2.55,2.8,r2,S*0.11,e2):0.;
    if(tau<=0.05) e2=0.;
    vec3 cb=vec3(0.48,0.36,1.0), ce=vec3(0.92,0.95,1.0);
    col+=(cb*c1*1.1+ce*(c1*smoothstep(0.,1.,e1)+e1)*2.0)*f1;
    col+=(cb*c2*1.0+ce*(c2*smoothstep(0.,1.,e2)+e2)*1.8)*f2;
    /* ground ring + ground rune flash */
    vec2 g=p-G; g.y/=0.3; float rr=S*(0.1+1.05*eo(tau/0.5)); float k=clamp(tau/0.5,0.,1.);
    float gr=length(g);
    col+=vec3(0.6,0.55,1.)*ln(gr-rr,2.5+9.*k)*pow(1.-k,1.6)*1.6;
    col+=vec3(0.4,0.3,1.)*smoothstep(rr,0.,gr)*0.25*(1.-k)*(1.-k);
    vec3 gc=runeCircle(g, S*0.42, -tau*1.2, eo(tau/0.12), clamp((tau-0.3)/0.5,0.,1.), 7., 5., 2.2);
    col+=(vec3(0.5,0.3,1.)*gc.x*1.3+vec3(0.3,0.2,1.)*gc.y*0.3)*(1.-smoothstep(0.35,0.8,tau));
  }
  o=vec4(col*uEnc, sm);
}`;

  /* ---- Phoenix Talon: a summoning rune at the caster, a fire phoenix bursts out, swoops up and dives
          on the target: talon rakes, fireball, shock ring, embers and smoke. */
  const PHOENIX = COMMON + `
vec2 bez(float u){ float v=1.-u; return v*v*v*uV0.xy+3.*v*v*u*uV0.zw+3.*v*u*u*uV1.xy+u*u*u*uV1.zw; }
vec2 bezD(float u){ float v=1.-u; return 3.*v*v*(uV0.zw-uV0.xy)+6.*v*u*(uV1.xy-uV0.zw)+3.*u*u*(uV1.zw-uV1.xy); }
float flightU(float t){ float x=clamp((t-0.16)/0.56,0.,1.); return x*x*(1.5-0.5*x)*0.9+x*0.1; }
float wing(vec2 v, float span, float fl, float S, out float spine){
  float r=length(v); float th=atan(v.y,v.x);
  float thL=1.25-0.3*fl, thT=2.75; float rr=r/span;
  float thc=th-0.45*rr*rr;
  float u=(thc-thL)/(thT-thL);
  float fu=fract(u*7.);
  float R=span*(1.-0.5*clamp(u,0.,1.))*(1.-0.18*fu*fu)*(0.92+0.08*sin(u*19.));
  float ang=max(thL-thc, thc-thT)*max(r,S*0.02);
  spine=ln((fu-0.5)*(thT-thL)/7.*r, S*0.006)*smoothstep(0.,0.2,rr)*step(0.,u)*step(u,1.);
  spine+=ln(ang+S*0.0, S*0.01)*step(-0.05,u)*step(u,0.15)*smoothstep(R,R*0.3,r)*0.0;
  return max(r-R, ang); }
float bird(vec2 q, float S, float t, out float body, out float spine){
  float fl=sin(t*19.+1.2); float d=1e5; spine=0.;
  for(int s=0;s<2;s++){ float sg=s==0?-1.:1.; float span=S*0.5*(sg>0.?1.:0.66)*(0.72+0.28*fl);
    vec2 v=q-vec2(S*0.02, sg*S*0.015); v.y*=sg; float sp;
    float dw=wing(v,span,fl,S,sp); d=smin(d,dw,S*0.02); spine=max(spine,sp*smoothstep(S*0.01,-S*0.01,dw)); }
  body=tapered(q,vec2(S*0.1,0.),vec2(-S*0.12,0.),S*0.032,S*0.012);
  body=min(body, length(q-vec2(S*0.12,-S*0.004))-S*0.03);
  body=min(body, tapered(q,vec2(S*0.145,0.),vec2(S*0.195,S*0.012),S*0.012,S*0.002));
  body=min(body, tapered(q,vec2(S*0.115,-S*0.02),vec2(S*0.05,-S*0.08),S*0.009,S*0.002));
  body=min(body, tapered(q,vec2(S*0.1,-S*0.02),vec2(S*0.03,-S*0.065),S*0.007,S*0.002));
  return smin(d,body,S*0.02); }
void main(){
  vec2 p=px(); float t=uT, S=uS, TI=0.72; vec2 O=uO, G=uTg;
  vec3 col=vec3(0.); float sm=0.;
  /* summoning: small upright rune circle and a gathering fire at the caster */
  if(t<0.5){
    vec2 q=p-O; q.x/=0.42; float fd=1.-smoothstep(0.24,0.45,t);
    vec3 rc=runeCircle(q,S*0.22,-t*2.,eo(t/0.16),0.,4.,5.,1.6);
    col+=(vec3(1.,0.35,0.55)*rc.x*1.3+vec3(0.9,0.3,0.1)*rc.y*0.4+vec3(1.,0.9,0.7)*rc.z*2.5)*fd;
    vec4 fb=fireball(p,O,S*0.14*eo(t/0.18),t*0.6,0.9,1.3);
    col+=fb.rgb*fd*1.3;
  }
  /* the phoenix */
  if(t>0.1 && t<TI+0.07){
    float ub=flightU(t); vec2 B=bez(ub); vec2 T=normalize(bezD(max(ub,0.02))+vec2(1e-4)); vec2 N=vec2(T.y,-T.x)*uDir;
    vec2 dd=p-B; vec2 q=vec2(dot(dd,T),dot(dd,N));
    float grow=0.25+0.75*eo((t-0.1)/0.18); q/=grow;
    float body, spine; float d=bird(q,S*1.25,t,body,spine);
    float td=1e5;
    vec2 prv[3];
    for(int s=0;s<3;s++) prv[s]=B;
    for(int j=1;j<9;j++){ float fj=float(j); float uj=max(ub-fj*0.03,0.); vec2 Pj=bez(uj); vec2 Tj=normalize(bezD(max(uj,0.02))+vec2(1e-4)); vec2 Nj=vec2(-Tj.y,Tj.x);
      for(int s=0;s<3;s++){ float sd=float(s)-1.; vec2 Q=Pj+Nj*(sd*S*0.06*fj/8.+sin(t*12.-fj*0.9+sd*2.)*S*0.02*fj/8.);
        float wa=S*(0.036-0.0034*(fj-1.))*(sd==0.?1.2:0.8), wb=S*(0.036-0.0034*fj)*(sd==0.?1.2:0.8);
        td=min(td, tapered(p,prv[s],Q,wa,wb)); prv[s]=Q; } }
    td/=grow;
    float tailW=smoothstep(0.12,0.3,t);
    float dw=d; d=smin(d, mix(1e5,td,tailW), S*0.03);
    float isTail=smoothstep(-S*0.01,S*0.03,dw-td);
    float n=fbm(vec2(q.x/S*7.+t*10., q.y/S*7.));
    float n2=fbm3(vec2(q.x/S*16.+t*16., q.y/S*16.));
    float amp=mix(0.045,0.1,isTail);
    float de=d+(n-0.5)*S*amp+(n2-0.5)*S*0.025;
    float m=smoothstep(S*0.02,-S*0.02,de);
    float core=smoothstep(0.,-S*0.025,body);
    float heat=m*(0.36+0.34*n)+spine*m*0.26+core*0.5;
    float fade=1.-smoothstep(TI,TI+0.06,t);
    col+=(fireRamp(heat)*m*1.15+vec3(1.,0.22,0.04)*exp(-max(de,0.)/(S*0.03))*0.35)*fade;
    sm+=smoothstep(S*0.07,S*0.0,de)*(1.-m)*0.12*fade;
  }
  float tau=t-TI;
  if(tau>0.){
    vec2 dg=p-G; col+=vec3(1.,0.85,0.6)*exp(-dot(dg,dg)/(S*S*0.016))*exp(-tau*12.)*3.;
    /* talon rakes: three curved claw slashes of fire */
    vec2 q=p-G; q.x*=uDir; q=rot(-0.75)*q; float rv=eo(tau/0.07); float rf=1.-smoothstep(0.08,0.35,tau);
    for(int i=0;i<3;i++){ float fi=float(i)-1.; vec2 cq=q-vec2(0.,fi*S*0.1); cq.y+=cq.x*cq.x/(S*1.4);
      float u=(cq.x/(S*0.42)+1.)*0.5; float th=S*0.028*pow(sin(PI*clamp(u,0.,1.)),0.8)*(1.-abs(fi)*0.25);
      float inb=step(0.,u)*step(u,rv)*smoothstep(rv-0.9,rv,u);
      float dd=abs(cq.y)-th; col+=(fireRamp(0.95)*smoothstep(1.,-1.,dd)+vec3(1.,0.4,0.08)*exp(-max(dd,0.)/6.)*0.6)*inb*rf; }
    /* fireball rising and cooling into smoke */
    vec4 fb=fireball(p, G-vec2(0.,S*0.22*tau*tau), S*0.4*(1.-exp(-tau*7.))+2., tau, 0.85, 7.7);
    col+=fb.rgb*1.0; sm+=fb.a;
    /* shock ring */
    float k=clamp(tau/0.32,0.,1.); float rr=S*(0.15+1.05*eo(k)); float r=length(p-G);
    col+=vec3(1.,0.55,0.2)*ln(r-rr,2.+7.*k)*pow(1.-k,1.8)*1.4;
  }
  o=vec4(col*uEnc, sm);
}`;

  /* ---- Splash Explosion: a large rune is carved in the air (magenta lines licked by flame), it contracts
          and goes white, then detonates: fireball, shattering rune, shock rings, smoke column, debris. */
  const SPLASH = COMMON + `
void main(){
  vec2 p=px(); float t=uT, S=uS, TE=0.56; vec2 G=uTg;
  vec3 col=vec3(0.); float sm=0.; float tau=t-TE;
  /* the carved rune */
  if(t<1.25){
    float R=S*0.5*(1.-0.13*smoothstep(0.42,TE,t)*(1.-step(TE,t)));
    float draw=eo(t/0.42); float sh=clamp((t-TE)/0.5,0.,1.);
    vec2 q=p-G;
    vec3 rc=runeCircle(q,R,-1.57+t*0.5+smoothstep(0.42,TE,t)*0.6,draw,sh,5.,5.,1.6);
    float charge=smoothstep(0.38,TE,t)*(1.-step(TE,t));
    vec3 lc=mix(vec3(0.85,0.18,0.85),vec3(1.,0.9,1.),charge*0.8);
    float n=rc.y>0.02?fbm(p/S*7.+vec2(0.,t*4.5)):0.;
    col+=lc*rc.x*(0.95+charge*1.2)+vec3(1.)*rc.z*2.5;
    col+=fireRamp(0.25+0.6*n)*rc.y*smoothstep(0.35,0.8,n)*1.6*(1.-0.5*charge);
    col+=vec3(0.6,0.1,0.7)*rc.y*0.1;
    /* charge: glow gathering in the centre */
    float cr=length(q); col+=vec3(1.,0.6,1.)*exp(-cr*cr/(S*S*0.01))*charge*2.;
  }
  if(tau>0.){
    vec2 dg=p-G; float r=length(dg);
    col+=vec3(1.,0.75,1.)*exp(-r*r/(S*S*0.016))*exp(-tau*10.)*2.6;
    vec4 fb=fireball(p, G-vec2(0.,S*0.3*tau*tau), S*0.62*(1.-exp(-tau*6.5))+2., tau, 1.05, 3.3);
    col+=fb.rgb*1.1; sm+=fb.a;
    /* magenta inner rune energy in the young fireball */
    col+=vec3(0.9,0.25,1.)*smoothstep(S*0.3,0.,r)*exp(-tau*7.)*1.2;
    /* shock rings: a magenta air ring and a ground ring */
    float k=clamp(tau/0.4,0.,1.); float rr=S*(0.2+1.0*eo(k));
    col+=vec3(1.,0.45,0.95)*ln(r-rr,2.+8.*k)*pow(1.-k,1.7)*1.5;
    col+=vec3(1.,0.85,0.7)*ln(r-rr+4.,1.2)*pow(1.-k,3.)*1.2;
    vec2 g=p-(G+vec2(0.,S*0.35)); g.y/=0.28; float k2=clamp((tau-0.03)/0.55,0.,1.); float r2=S*(0.15+1.3*eo(k2));
    col+=vec3(1.,0.5,0.2)*ln(length(g)-r2,3.+10.*k2)*pow(1.-k2,1.6)*step(0.03,tau)*1.2;
    /* smoke column (mushroom) */
    if(tau>0.15 && abs(p.x-G.x)<S*0.6 && p.y<G.y+S*0.25){ float a=clamp((tau-0.15)/0.95,0.,1.); vec2 c=p-G; float top=S*(0.25+0.85*eo(a));
      float hgt=clamp(-c.y/top,0.,1.); float wid=S*(0.1+0.06*hgt);
      float n=fbm(vec2(c.x/S*4., c.y/S*4.+tau*1.8));
      float colm=smoothstep(wid*1.2,wid*0.2,abs(c.x)+(n-0.5)*S*0.12)*smoothstep(S*0.15,-S*0.1,c.y)*smoothstep(-top-S*0.05,-top*0.6,c.y);
      vec2 cap=c+vec2(0.,top); cap.y*=1.5; float capd=length(cap)-S*0.26*eo(a)+(n-0.5)*S*0.14;
      float sd=max(colm, smoothstep(S*0.05,-S*0.05,capd));
      float env=smoothstep(0.,0.2,a)*(1.-smoothstep(0.6,1.,a));
      sm+=sd*env*0.26*(0.5+0.7*n);
      col+=fireRamp(0.35*n*(1.-a))*sd*env*0.6; }
  }
  o=vec4(col*uEnc, sm);
}`;

  const PART_VS = `#version 300 es
precision highp float;
layout(location=0) in vec4 aP; layout(location=1) in vec4 aT; layout(location=2) in vec4 aK;
uniform vec2 uRes; uniform float uT;
out vec2 vUv; out float vAge; flat out vec4 vK;
vec2 posAt(float t){ float k=max(aT.z,0.001); float e=exp(-k*t); return aP.xy+aP.zw*(1.-e)/k+vec2(0.,aT.w)/k*(t-(1.-e)/k); }
vec2 velAt(float t){ float k=max(aT.z,0.001); float e=exp(-k*t); return aP.zw*e+vec2(0.,aT.w)/k*(1.-e); }
void main(){
  float t=uT-aT.x; float age=t/aT.y;
  vec2 corner=vec2(float(gl_VertexID&1), float(gl_VertexID>>1))*2.-1.;
  if(t<0.||age>1.){ gl_Position=vec4(2.,2.,2.,1.); vUv=vec2(0.); vAge=1.; vK=aK; return; }
  vec2 p=posAt(t); vec2 v=velAt(t); float kind=aK.y; float sz=aK.x; float len=sz; vec2 dv=vec2(1.,0.);
  if(kind>0.5&&kind<1.5 || kind>2.5&&kind<3.5){ p+=vec2(sin(t*3.1+aK.z*6.28), cos(t*2.3+aK.z*4.))*(14.*t); }
  if(kind<0.5){ float sp=length(v); dv=sp>1.?v/sp:vec2(1.,0.); sz*=1.-age*0.5; len=max(sz*1.5, sp*0.02); p-=dv*len*0.5; }
  else if(kind>2.5&&kind<3.5){ sz*=1.+age*2.2; len=sz; }
  else { float a=aK.z*20.+t*(kind>1.5&&kind<2.5?7.*(aK.z-0.5):0.); dv=vec2(cos(a),sin(a)); len=sz*(kind>1.5&&kind<2.5?1.:1.); }
  vec2 nr=vec2(-dv.y,dv.x);
  vec2 w=p+dv*corner.x*len+nr*corner.y*sz;
  vUv=corner; vAge=age; vK=aK;
  vec2 ndc=w/uRes*2.-1.; gl_Position=vec4(ndc.x,-ndc.y,0.,1.);
}`;
  const PART_FS = `#version 300 es
precision highp float;
in vec2 vUv; in float vAge; flat in vec4 vK; out vec4 o; uniform float uEnc;
vec3 fireRamp(float x){ x=clamp(x,0.,1.);
  vec3 c=mix(vec3(0.0),vec3(0.42,0.03,0.02),smoothstep(0.0,0.22,x));
  c=mix(c,vec3(1.0,0.26,0.03),smoothstep(0.18,0.48,x)); c=mix(c,vec3(1.0,0.66,0.18),smoothstep(0.45,0.72,x));
  c=mix(c,vec3(1.0,0.95,0.82),smoothstep(0.72,0.96,x)); return c*(1.+1.5*smoothstep(0.62,1.,x)); }
vec3 pal(float id, float h){ if(id<0.5) return fireRamp(h);
  if(id<1.5) return mix(vec3(0.6,0.1,0.85),vec3(1.,0.8,1.),h*h)*(1.+h*1.6);
  return mix(vec3(0.3,0.3,1.),vec3(0.9,0.93,1.),h*h)*(1.+h*1.6); }
void main(){ float k=vK.y, a=vAge; vec3 c=vec3(0.); float s=0.;
  if(k<0.5){ float f=(1.-vUv.x*vUv.x)*(1.-vUv.y*vUv.y); f*=f; float h=1.-a; c=pal(vK.w,0.25+0.75*h)*f*1.4*(1.-a*a); }
  else if(k<1.5){ float d=length(vUv); float f=exp(-d*d*4.)*(1.-a)*(0.65+0.35*sin(vK.z*50.+a*38.)); c=pal(vK.w,0.25+0.6*(1.-a))*f*1.6; }
  else if(k<2.5){ float d=abs(vUv.x)*0.6+abs(vUv.y); float f=smoothstep(1.,0.75,d); float e=smoothstep(0.6,0.95,d)*f; c=pal(vK.w,0.9-a*0.6)*(f*0.7+e*1.2)*(1.-a)*1.5; }
  else if(k<3.5){ float d=length(vUv); float f=smoothstep(1.,0.,d); s=f*f*0.36*smoothstep(0.,0.15,a)*(1.-a); }
  else { float d=length(vUv); c=pal(vK.w,0.85)*exp(-d*d*5.)*sin(3.14159*a)*1.6; }
  o=vec4(c*uEnc, s); }`;

  const FULL_VS = `#version 300 es
void main(){ vec2 p=vec2(float((gl_VertexID<<1)&2), float(gl_VertexID&2)); gl_Position=vec4(p*2.-1.,0.,1.); }`;
  const DOWN_FS = `#version 300 es
precision highp float; uniform sampler2D uSrc; uniform vec2 uTx; uniform vec2 uDst; uniform float uKnee; out vec4 o;
void main(){ vec2 uv=gl_FragCoord.xy/uDst; vec2 d=uTx;
  vec3 c=texture(uSrc,uv+vec2(-d.x,-d.y)).rgb+texture(uSrc,uv+vec2(d.x,-d.y)).rgb+texture(uSrc,uv+vec2(-d.x,d.y)).rgb+texture(uSrc,uv+vec2(d.x,d.y)).rgb;
  c*=0.25; if(uKnee>0.){ float l=max(c.r,max(c.g,c.b)); c*=max(l-uKnee,0.)/max(l,1e-4); } o=vec4(c,0.); }`;
  const UP_FS = `#version 300 es
precision highp float; uniform sampler2D uSrc; uniform vec2 uTx; uniform vec2 uDst; uniform float uK; out vec4 o;
void main(){ vec2 uv=gl_FragCoord.xy/uDst; vec2 d=uTx;
  vec3 c=texture(uSrc,uv).rgb*4.;
  c+=(texture(uSrc,uv+vec2(d.x,0.)).rgb+texture(uSrc,uv-vec2(d.x,0.)).rgb+texture(uSrc,uv+vec2(0.,d.y)).rgb+texture(uSrc,uv-vec2(0.,d.y)).rgb)*2.;
  c+=texture(uSrc,uv+d).rgb+texture(uSrc,uv-d).rgb+texture(uSrc,uv+vec2(d.x,-d.y)).rgb+texture(uSrc,uv+vec2(-d.x,d.y)).rgb;
  o=vec4(c/16.*uK,0.); }`;
  const COMP_FS = `#version 300 es
precision highp float; uniform sampler2D uScene; uniform sampler2D uBloom; uniform vec2 uDst; uniform float uEnc; out vec4 o;
void main(){ vec2 uv=gl_FragCoord.xy/uDst; vec4 s=texture(uScene,uv); vec3 b=texture(uBloom,uv).rgb;
  vec3 e=(s.rgb+b*0.65)/uEnc;
  e=1.-exp(-e*1.15);
  float smoke=clamp(s.a,0.,1.)*0.85;
  vec3 sc=vec3(0.045,0.035,0.045)*smoke;
  float a=clamp(max(max(e.r,max(e.g,e.b))*0.35, smoke),0.,0.95);
  o=vec4(e*(1.-smoke*0.6)+sc, a); }`;

  /* ------------------------------------------------------------------ engine */
  let E = null, engineFailed = false;
  const active = []; const hostBase = new Map();

  function mkShader(gl, type, src) {
    const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) { console.warn('[skillfx-magic]', gl.getShaderInfoLog(s)); gl.deleteShader(s); return null; }
    return s;
  }
  function mkProg(gl, vs, fs) {
    const v = mkShader(gl, gl.VERTEX_SHADER, vs), f = mkShader(gl, gl.FRAGMENT_SHADER, fs); if (!v || !f) return null;
    const p = gl.createProgram(); gl.attachShader(p, v); gl.attachShader(p, f); gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) { console.warn('[skillfx-magic]', gl.getProgramInfoLog(p)); return null; }
    const u = {}; const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < n; i++) { const info = gl.getActiveUniform(p, i); u[info.name] = gl.getUniformLocation(p, info.name); }
    return { p, u };
  }

  function getEngine() {
    if (E) return E; if (engineFailed) return null;
    try {
      const cv = document.createElement('canvas');
      cv.setAttribute('aria-hidden', 'true');
      cv.style.cssText = 'position:fixed;left:0;top:0;width:100vw;height:100vh;pointer-events:none;z-index:2147483000;';
      const gl = cv.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false, preserveDrawingBuffer: false, powerPreference: 'high-performance' });
      if (!gl) { engineFailed = true; return null; }
      const hdr = !!gl.getExtension('EXT_color_buffer_float');
      const e = { cv, gl, hdr, enc: hdr ? 1 : 0.25, progs: {}, vao: gl.createVertexArray(), tex: [], w: 0, h: 0, sw: 0, sh: 0, lost: false };
      e.progs.part = mkProg(gl, PART_VS, PART_FS); e.progs.down = mkProg(gl, FULL_VS, DOWN_FS);
      e.progs.up = mkProg(gl, FULL_VS, UP_FS); e.progs.comp = mkProg(gl, FULL_VS, COMP_FS);
      if (!e.progs.part || !e.progs.down || !e.progs.up || !e.progs.comp) { engineFailed = true; return null; }
      cv.addEventListener('webglcontextlost', ev => { ev.preventDefault(); e.lost = true; engineFailed = true; E = null; finishAll(); });
      E = e; return e;
    } catch (err) { engineFailed = true; return null; }
  }
  function fxProg(name) { const e = E; if (!e.progs[name]) e.progs[name] = mkProg(e.gl, FULL_VS, DEFS[name].fs); return e.progs[name]; }

  function mkTarget(gl, w, h, hdr) {
    const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
    if (hdr) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null);
    else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const f = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, f); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
    return { t, f, w, h };
  }
  function resize() {
    const e = E, gl = e.gl; const W = Math.max(1, window.innerWidth), H = Math.max(1, window.innerHeight);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const sc = 1;
    if (W === e.w && H === e.h && dpr === e.dpr) return;
    e.w = W; e.h = H; e.dpr = dpr; e.sc = sc;
    e.cv.width = Math.round(W * dpr); e.cv.height = Math.round(H * dpr);
    for (const t of e.tex) { gl.deleteTexture(t.t); gl.deleteFramebuffer(t.f); }
    e.tex = []; let w = Math.round(W * sc), h = Math.round(H * sc);
    e.tex.push(mkTarget(gl, w, h, e.hdr));
    for (let i = 0; i < 4; i++) { w = Math.max(1, w >> 1); h = Math.max(1, h >> 1); e.tex.push(mkTarget(gl, w, h, e.hdr)); }
  }

  let raf = 0, last = 0, onResize = null; const stats = { frames: 0, cpuMs: 0 };
  function speed() { const s = +window.SkillFXSpeed; return s > 0 ? s : 1; }
  function frame(now) {
    raf = 0;
    try {
      const dt = Math.min(now - last, 50); last = now;
      const seek = typeof window.__skillfxSeek === 'number' ? window.__skillfxSeek : null;
      for (let i = active.length - 1; i >= 0; i--) {
        const a = active[i]; a.real = seek !== null ? seek : a.real + dt * speed();
        if (seek === null && a.real >= a.total) finish(a);
      }
      if (!active.length || !E) return;
      const c0 = performance.now(); render(); stats.frames++; stats.cpuMs += performance.now() - c0;
      raf = requestAnimationFrame(frame);
    } catch (err) { finishAll(); }
  }
  function remap(ms, d) { const hs = d.hit, hd = d.hitDur; if (ms <= hs) return ms; if (ms <= hs + hd) return hs + (ms - hs) * 0.08; return ms - hd * 0.92; }

  function render() {
    const e = E, gl = e.gl, sc = e.sc, s0 = e.tex[0];
    gl.bindVertexArray(e.vao);
    gl.bindFramebuffer(gl.FRAMEBUFFER, s0.f); gl.viewport(0, 0, s0.w, s0.h);
    gl.disable(gl.SCISSOR_TEST); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);
    for (const a of active) {
      const tl = remap(a.real, a.def) / 1000;
      const P = fxProg(a.name); if (!P) continue;
      const b = a.box; const x0 = Math.max(0, Math.floor(b[0] * sc)), y0 = Math.max(0, Math.floor((e.h - b[3]) * sc));
      const x1 = Math.min(s0.w, Math.ceil(b[2] * sc)), y1 = Math.min(s0.h, Math.ceil((e.h - b[1]) * sc));
      if (x1 > x0 && y1 > y0) {
        gl.enable(gl.SCISSOR_TEST); gl.scissor(x0, y0, x1 - x0, y1 - y0);
        gl.useProgram(P.p); const u = P.u;
        gl.uniform2f(u.uRes, e.w, e.h); gl.uniform1f(u.uSc, sc); gl.uniform1f(u.uT, tl);
        gl.uniform2f(u.uO, a.O[0], a.O[1]); gl.uniform2f(u.uTg, a.G[0], a.G[1]); gl.uniform1f(u.uDir, a.dir);
        gl.uniform1f(u.uS, a.S); gl.uniform1f(u.uEnc, e.enc);
        if (u.uV0) gl.uniform4fv(u.uV0, a.V0); if (u.uV1) gl.uniform4fv(u.uV1, a.V1); if (u.uV2) gl.uniform4fv(u.uV2, a.V2);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        gl.disable(gl.SCISSOR_TEST);
      }
      const PP = e.progs.part; gl.useProgram(PP.p);
      gl.uniform2f(PP.u.uRes, e.w, e.h); gl.uniform1f(PP.u.uT, tl); gl.uniform1f(PP.u.uEnc, e.enc);
      gl.bindVertexArray(a.vao); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, a.n); gl.bindVertexArray(e.vao);
      shake(a, tl);
    }
    /* bloom: down chain with a soft knee, then tent upsample added back up */
    const D = e.progs.down, U = e.progs.up;
    gl.disable(gl.BLEND); gl.useProgram(D.p); gl.activeTexture(gl.TEXTURE0); gl.uniform1i(D.u.uSrc, 0);
    for (let i = 1; i < 5; i++) {
      const src = e.tex[i - 1], dst = e.tex[i];
      gl.bindFramebuffer(gl.FRAMEBUFFER, dst.f); gl.viewport(0, 0, dst.w, dst.h);
      gl.bindTexture(gl.TEXTURE_2D, src.t); gl.uniform2f(D.u.uTx, 1 / src.w, 1 / src.h); gl.uniform2f(D.u.uDst, dst.w, dst.h);
      gl.uniform1f(D.u.uKnee, i === 1 ? 0.22 * e.enc : 0); gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE); gl.useProgram(U.p); gl.uniform1i(U.u.uSrc, 0);
    for (let i = 4; i > 1; i--) {
      const src = e.tex[i], dst = e.tex[i - 1];
      gl.bindFramebuffer(gl.FRAMEBUFFER, dst.f); gl.viewport(0, 0, dst.w, dst.h);
      gl.bindTexture(gl.TEXTURE_2D, src.t); gl.uniform2f(U.u.uTx, 1 / src.w, 1 / src.h); gl.uniform2f(U.u.uDst, dst.w, dst.h);
      gl.uniform1f(U.u.uK, 1.0); gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    gl.disable(gl.BLEND);
    const C = e.progs.comp; gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, e.cv.width, e.cv.height);
    gl.useProgram(C.p);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, s0.t); gl.uniform1i(C.u.uScene, 0);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, e.tex[1].t); gl.uniform1i(C.u.uBloom, 1);
    gl.uniform2f(C.u.uDst, e.cv.width, e.cv.height); gl.uniform1f(C.u.uEnc, e.enc);
    gl.drawArrays(gl.TRIANGLES, 0, 3); gl.activeTexture(gl.TEXTURE0);
  }

  /* host shake + hit-stop push: transform on opts.host only, restored at the end */
  function shake(a, tl) {
    if (!a.host) return;
    for (let i = active.length - 1; i >= 0; i--) if (active[i].host === a.host) { if (active[i] !== a) return; break; }
    const d = a.def, real = a.real; let x = 0, y = 0, s = 1;
    const k = (real - d.hit) / 1000;
    if (k > 0 && k < 0.45) {
      const amp = d.shake * Math.exp(-k * 9);
      x = amp * Math.sin(k * 260 + 1.3) * d.sx; y = amp * Math.cos(k * 310) * d.sy;
      if (k < d.hitDur / 1000) s = 1.012;
    }
    const v = (x || y || s !== 1) ? `translate3d(${x.toFixed(2)}px,${y.toFixed(2)}px,0) scale(${s})` : '';
    if (v !== a.lastT) { a.host.style.transform = (a.baseT ? a.baseT + ' ' : '') + v; a.lastT = v; }
  }

  function finish(a) {
    const i = active.indexOf(a); if (i >= 0) active.splice(i, 1);
    try { if (a.host) { if (!active.some(o => o.host === a.host)) { a.host.style.transform = hostBase.get(a.host) || ''; hostBase.delete(a.host); } else for (const o of active) if (o.host === a.host) o.lastT = null; } } catch (e) {}
    try { if (E && a.vao) { E.gl.deleteVertexArray(a.vao); E.gl.deleteBuffer(a.buf); } } catch (e) {}
    if (!active.length) {
      if (raf) cancelAnimationFrame(raf); raf = 0;
      if (onResize) { window.removeEventListener('resize', onResize); onResize = null; }
      if (E && E.cv.parentNode) { clearCanvas(); E.cv.parentNode.removeChild(E.cv); }
    }
    a.resolve();
  }
  function clearCanvas() { try { const gl = E.gl; gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.disable(gl.SCISSOR_TEST); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); } catch (e) {} }
  function finishAll() { while (active.length) finish(active[0]); }

  /* ------------------------------------------------------------------ particles (CPU-built once per play) */
  function rng(seed) { let s = seed >>> 0; return () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
  /* kind: 0 spark streak, 1 ember, 2 rune shard, 3 smoke puff, 4 mote. pal: 0 fire, 1 rune magenta, 2 moon blue */
  function Parts() { const a = []; return { a, add(x, y, vx, vy, t0, life, drag, grav, size, kind, seed, pal) { a.push(x, y, vx, vy, t0, life, drag, grav, size, kind, seed, pal); } }; }
  function converge(P, r, cx, cy, rad, ys, n, t0, t1, life, pal, size) {
    for (let i = 0; i < n; i++) { const an = r() * 6.283, rr = rad * (0.6 + 0.6 * r()); const x = cx + Math.cos(an) * rr, y = cy + Math.sin(an) * rr * ys; const k = 6;
      P.add(x, y, (cx - x) * k * 0.97, (cy - y) * k * 0.97, t0 + r() * (t1 - t0), life, k, 0, size * (0.7 + 0.6 * r()), 4, r(), pal); }
  }
  function burst(P, r, x, y, n, t0, sp0, sp1, a0, a1, life0, life1, drag, grav, size, kind, pal) {
    for (let i = 0; i < n; i++) { const an = a0 + (a1 - a0) * r(), sp = sp0 + (sp1 - sp0) * Math.pow(r(), 0.7);
      P.add(x, y, Math.cos(an) * sp, Math.sin(an) * sp, t0 + r() * 0.03, life0 + (life1 - life0) * r(), drag, grav, size * (0.6 + 0.8 * r()), kind, r(), pal); }
  }

  /* ------------------------------------------------------------------ effect definitions */
  const DEFS = {
    luna: { fs: LUNA, dur: 1350, hit: 440, hitDur: 70, shake: 7, sx: 0.35, sy: 1,
      setup(a, r) {
        const S = a.S, G = a.G; const C = [G[0], Math.max(S * 0.3, G[1] - S * 0.95)]; a.V0 = [C[0], C[1], 0, 0];
        const P = Parts(), TI = 0.44;
        converge(P, r, C[0], C[1], S * 0.85, 0.4, 46, 0, 0.18, 0.3, 2, 3);
        burst(P, r, G[0], G[1], 54, TI, 300, 1000, -Math.PI * 0.98, -Math.PI * 0.02, 0.3, 0.65, 3, 1200, 1.6, 0, 2);
        burst(P, r, G[0], G[1], 22, TI, 200, 600, -Math.PI * 0.85, -Math.PI * 0.15, 0.4, 0.8, 2.5, 900, 3.5, 2, 1);
        for (let i = 0; i < 64; i++) { const an = r() * 6.283, R = S * 0.5 * (0.6 + 0.4 * r()); const x = C[0] + Math.cos(an) * R, y = C[1] + Math.sin(an) * R * 0.36; const sp = 60 + 200 * r();
          P.add(x, y, Math.cos(an) * sp, Math.sin(an) * sp * 0.5 - 40, 0.52 + r() * 0.28, 0.5 + 0.4 * r(), 1.5, 520, 2.5 + 3.5 * r(), 2, r(), r() < 0.6 ? 1 : 2); }
        for (let i = 0; i < 34; i++) P.add(G[0] + (r() - 0.5) * S * 0.7, G[1] - r() * S * 0.1, (r() - 0.5) * 30, -60 - 120 * r(), TI + 0.06 + r() * 0.35, 0.6 + 0.4 * r(), 0.6, -50, 2.2 + 2 * r(), 4, r(), 2);
        for (let i = 0; i < 16; i++) { const s = r() < 0.5 ? -1 : 1; P.add(G[0] + s * S * 0.05, G[1], s * (250 + 450 * r()), -20 - 40 * r(), TI + r() * 0.04, 0.7 + 0.3 * r(), 4, -30, S * 0.05 * (0.7 + 0.6 * r()), 3, r(), 0); }
        a.box = [G[0] - S * 1.3, C[1] - S * 0.45, G[0] + S * 1.3, G[1] + S * 0.45];
        return P.a;
      } },
    phoenix: { fs: PHOENIX, dur: 1500, hit: 720, hitDur: 70, shake: 6, sx: 1, sy: 0.7,
      setup(a, r) {
        const S = a.S, G = a.G, O = a.O, d = a.dir;
        const P0 = [O[0] + d * S * 0.05, O[1] - S * 0.05], P1 = [O[0] + d * S * 0.85, Math.max(S * 0.3, O[1] - S * 0.55)];
        const P2 = [G[0] + d * S * 0.4, Math.max(S * 0.3, G[1] - S * 1.0)], P3 = [G[0], G[1]];
        a.V0 = [P0[0], P0[1], P1[0], P1[1]]; a.V1 = [P2[0], P2[1], P3[0], P3[1]];
        const bez = u => { const v = 1 - u; return [v * v * v * P0[0] + 3 * v * v * u * P1[0] + 3 * v * u * u * P2[0] + u * u * u * P3[0], v * v * v * P0[1] + 3 * v * v * u * P1[1] + 3 * v * u * u * P2[1] + u * u * u * P3[1]]; };
        const fu = t => { const x = Math.min(1, Math.max(0, (t - 0.16) / 0.56)); return x * x * (1.5 - 0.5 * x) * 0.9 + x * 0.1; };
        const P = Parts(), TI = 0.72;
        converge(P, r, O[0], O[1], S * 0.45, 1, 36, 0, 0.14, 0.24, 0, 3);
        for (let i = 0; i < 110; i++) { const t = 0.16 + r() * (TI - 0.18); const u = fu(t), p = bez(u), q = bez(Math.max(0, u - 0.01)); let tx = p[0] - q[0], ty = p[1] - q[1]; const l = Math.hypot(tx, ty) || 1; tx /= l; ty /= l;
          const off = (r() - 0.5) * S * 0.5; const x = p[0] - ty * off, y = p[1] + tx * off; const sp = r() < 0.3;
          P.add(x, y, -tx * (60 + 160 * r()) + (r() - 0.5) * 80, -ty * 120 + (r() - 0.5) * 80, t, sp ? 0.25 + 0.2 * r() : 0.45 + 0.5 * r(), 2.2, sp ? 500 : -90, sp ? 1.4 : 2 + 2.5 * r(), sp ? 0 : 1, r(), 0); }
        for (let i = 0; i < 8; i++) { const t = 0.3 + r() * 0.4, p = bez(fu(t)); P.add(p[0], p[1], (r() - 0.5) * 40, -30, t, 0.8, 1.5, -60, S * 0.045, 3, r(), 0); }
        burst(P, r, G[0], G[1], 80, TI, 300, 1150, -Math.PI * 1.05, Math.PI * 0.05, 0.4, 0.9, 2.4, 1100, 1.7, 0, 0);
        burst(P, r, G[0], G[1], 46, TI + 0.05, 60, 260, -Math.PI, 0, 0.6, 1.0, 1.8, -120, 2.6, 1, 0);
        for (let i = 0; i < 20; i++) P.add(G[0] + (r() - 0.5) * S * 0.5, G[1] - r() * S * 0.2, (r() - 0.5) * 80, -40 - 60 * r(), TI + 0.15 + r() * 0.3, 0.7 + 0.3 * r(), 1.2, -60, S * 0.07 * (0.7 + 0.6 * r()), 3, r(), 0);
        const xs = [O[0], P1[0], P2[0], G[0]], ys = [O[1], P1[1], P2[1], G[1]];
        a.box = [Math.min(...xs) - S * 0.75, Math.min(...ys) - S * 0.5, Math.max(...xs) + S * 0.75, Math.max(...ys) + S * 0.6];
        return P.a;
      } },
    splash: { fs: SPLASH, dur: 1600, hit: 560, hitDur: 80, shake: 10, sx: 1, sy: 1,
      setup(a, r) {
        const S = a.S, G = a.G, P = Parts(), TE = 0.56, R = S * 0.5;
        for (let i = 0; i < 70; i++) { const t = r() * 0.42; const x = 1 - Math.pow(1 - t / 0.42, 3); const an = -1.57 + t * 0.5 + Math.min(x / 0.55, 1) * 6.283;
          const px = G[0] + Math.cos(an) * R, py = G[1] + Math.sin(an) * R; const ta = an + 1.57;
          P.add(px, py, Math.cos(ta) * (100 + 300 * r()) + (r() - 0.5) * 160, Math.sin(ta) * (100 + 300 * r()) + (r() - 0.5) * 160, t, 0.2 + 0.25 * r(), 3, 700, 1.3, 0, r(), r() < 0.5 ? 1 : 0); }
        converge(P, r, G[0], G[1], S * 0.75, 1, 50, 0.36, 0.5, 0.2, 1, 3);
        burst(P, r, G[0], G[1], 120, TE, 400, 1450, -Math.PI * 1.1, Math.PI * 0.1, 0.5, 1.1, 2.2, 950, 1.8, 0, 0);
        burst(P, r, G[0], G[1], 40, TE, 300, 900, 0, 6.283, 0.3, 0.6, 3, 300, 1.6, 0, 1);
        for (let i = 0; i < 76; i++) { const an = r() * 6.283, rr = R * (0.6 + 0.4 * r()); const sp = 120 + 380 * r();
          P.add(G[0] + Math.cos(an) * rr, G[1] + Math.sin(an) * rr, Math.cos(an) * sp, Math.sin(an) * sp - 60, TE + r() * 0.2, 0.5 + 0.5 * r(), 1.6, 600, 2.5 + 4 * r(), 2, r(), 1); }
        burst(P, r, G[0], G[1], 60, TE + 0.08, 60, 300, -Math.PI, 0, 0.7, 1.1, 1.6, -140, 2.6, 1, 0);
        for (let i = 0; i < 26; i++) P.add(G[0] + (r() - 0.5) * S * 0.7, G[1] - r() * S * 0.3, (r() - 0.5) * 120, -50 - 90 * r(), TE + 0.15 + r() * 0.35, 0.8 + 0.3 * r(), 1, -70, S * 0.08 * (0.7 + 0.6 * r()), 3, r(), 0);
        a.box = [G[0] - S * 1.6, G[1] - S * 1.6, G[0] + S * 1.6, G[1] + S * 1.0];
        return P.a;
      } }
  };

  /* ------------------------------------------------------------------ Canvas2D fallback (minimal) */
  const FB_COL = { luna: ['200,190,255', '120,80,255'], phoenix: ['255,220,150', '255,90,20'], splash: ['255,200,255', '230,60,200'] };
  function fallback(name, opts, G, S, dur) {
    return new Promise(res => {
      try {
        const cv = document.createElement('canvas'), dpr = Math.min(window.devicePixelRatio || 1, 2), W = innerWidth, H = innerHeight;
        cv.width = W * dpr; cv.height = H * dpr; cv.style.cssText = 'position:fixed;left:0;top:0;width:100vw;height:100vh;pointer-events:none;z-index:2147483000;';
        document.body.appendChild(cv); const c = cv.getContext('2d'); c.scale(dpr, dpr); const [hot, body] = FB_COL[name]; let t0 = 0, id = 0;
        const step = now => { if (!t0) t0 = now; const k = (now - t0) * speed() / dur; c.clearRect(0, 0, W, H);
          if (k >= 1) { cv.remove(); res(); return; }
          c.globalCompositeOperation = 'lighter'; const e = 1 - Math.pow(1 - Math.min(k * 1.6, 1), 3), f = 1 - k;
          const g = c.createRadialGradient(G[0], G[1], 0, G[0], G[1], S * 0.6 * e + 1);
          g.addColorStop(0, `rgba(${hot},${0.55 * f})`); g.addColorStop(0.4, `rgba(${body},${0.4 * f})`); g.addColorStop(1, `rgba(${body},0)`);
          c.fillStyle = g; c.fillRect(G[0] - S, G[1] - S, S * 2, S * 2);
          c.strokeStyle = `rgba(${hot},${0.8 * f})`; c.lineWidth = 3 * f + 0.5; c.beginPath(); c.arc(G[0], G[1], S * (0.2 + e), 0, 6.283); c.stroke();
          id = requestAnimationFrame(step); };
        id = requestAnimationFrame(step);
      } catch (e) { res(); }
    });
  }

  /* ------------------------------------------------------------------ play */
  function play(name, opts) {
    try {
      const def = DEFS[name]; const rect = opts.rect || opts.host.getBoundingClientRect();
      const dir = opts.dir === -1 ? -1 : 1;
      const S = Math.max(170, Math.min(520, Math.min(rect.width, rect.height) * 0.85));
      const gx = { luna: [0.5 + 0.06 * dir, 0.62], phoenix: [0.5 + 0.08 * dir, 0.58], splash: [0.5, 0.5] }[name];
      const G = [rect.left + rect.width * gx[0], rect.top + rect.height * gx[1]];
      const O = opts.origin ? [opts.origin.x, opts.origin.y] : [rect.left + (dir > 0 ? 0 : rect.width), rect.top + rect.height * 0.5];
      const e = getEngine();
      const total = def.dur + def.hitDur * 0.92;
      if (!e) return fallback(name, opts, G, S, total);
      const gl = e.gl;
      if (!fxProg(name)) return fallback(name, opts, G, S, total);
      return new Promise(resolve => {
        const a = { name, def, host: opts.host, baseT: '', lastT: '', S, G, O, dir, V0: [0, 0, 0, 0], V1: [0, 0, 0, 0], V2: [0, 0, 0, 0], real: 0, total, resolve };
        if (a.host) { if (!hostBase.has(a.host)) hostBase.set(a.host, a.host.style.transform); a.baseT = hostBase.get(a.host); }
        for (const o of active.slice()) if (o.host === a.host && o.name === name) finish(o);
        const r = rng(((Math.random() * 1e9) | 0) ^ name.length * 7919);
        const data = new Float32Array(def.setup(a, r)); a.n = data.length / 12;
        a.vao = gl.createVertexArray(); gl.bindVertexArray(a.vao); a.buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, a.buf); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
        for (let i = 0; i < 3; i++) { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, 4, gl.FLOAT, false, 48, i * 16); gl.vertexAttribDivisor(i, 1); }
        gl.bindVertexArray(null);
        resize();
        if (!e.cv.parentNode) { clearCanvas(); document.body.appendChild(e.cv); }
        if (!onResize) { onResize = () => { try { if (E) resize(); } catch (err) {} }; window.addEventListener('resize', onResize); }
        active.push(a);
        if (!raf) { last = performance.now(); raf = requestAnimationFrame(frame); }
      });
    } catch (err) { return Promise.resolve(); }
  }
  for (const n of Object.keys(DEFS)) SFX.register(n, opts => play(n, opts));
  /* optional: compile shaders ahead of the first cut-in */
  window.SkillFXMagic = { stats, warm() { try { if (getEngine()) for (const n of Object.keys(DEFS)) fxProg(n); } catch (e) {} } };
})();

  });

  /* ======================= magic-2d: phoenix, splash ======================= */
  load(['phoenix', 'splash'], function () {
/* skillfx-magic.js: Rune Slayer skill effects (luna, phoenix, splash) for the Elsword tribute page.
   Canvas2D only. Procedural sprites (noise flame atlas, smoke puffs, glow and streak sprites) are generated once
   at first play; particles move through a curl-noise flow field; rune circles are crisp vector paths that draw on,
   rotate and shatter; everything is composited additively and finished with a cheap downsampled bloom. */
(function () {
  'use strict';
  var W = window, D = document;
  if (!W.SkillFX) {
    W.SkillFX = { _r: {}, register(name, fn) { this._r[name] = fn; },
      play(name, opts) { const f = this._r[name]; if (!f || opts.reduced) return Promise.resolve(); try { return Promise.resolve(f(opts)).catch(() => {}); } catch (e) { return Promise.resolve(); } } };
  }
  var FX = W.SkillFX;
  if (typeof FX.timeScale !== 'number') FX.timeScale = 1;
  function clock() { return FX._now ? FX._now() : performance.now(); }

  /* ------------------------------------------------------------------ math */
  var PI = Math.PI, TAU = PI * 2;
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function sat(v) { return v < 0 ? 0 : v > 1 ? 1 : v; }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function seg(t, a, b) { return sat((t - a) / (b - a)); }
  function eo2(t) { t = 1 - sat(t); return 1 - t * t; }
  function eo3(t) { t = 1 - sat(t); return 1 - t * t * t; }
  function eo5(t) { t = 1 - sat(t); return 1 - t * t * t * t * t; }
  function ei2(t) { t = sat(t); return t * t; }
  function ei3(t) { t = sat(t); return t * t * t; }
  function eio(t) { t = sat(t); return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; }
  var rs = 1;
  function seed(s) { rs = s >>> 0 || 1; }
  function rnd() { rs = (Math.imul(rs, 1664525) + 1013904223) >>> 0; return rs / 4294967296; }
  function rr(a, b) { return a + (b - a) * rnd(); }

  /* gradient noise */
  var PERM = new Uint8Array(512), GX = [1, -1, 0, 0, 0.7071, -0.7071, 0.7071, -0.7071], GY = [0, 0, 1, -1, 0.7071, 0.7071, -0.7071, -0.7071];
  (function () { var p = [], i, j, t, s = 7919; for (i = 0; i < 256; i++) p[i] = i;
    for (i = 255; i > 0; i--) { s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff; j = s % (i + 1); t = p[i]; p[i] = p[j]; p[j] = t; }
    for (i = 0; i < 512; i++) PERM[i] = p[i & 255]; })();
  function fade(t) { return t * t * t * (t * (t * 6 - 15) + 10); }
  function noise(x, y) {
    var xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi; xi &= 255; yi &= 255;
    var u = fade(xf), v = fade(yf);
    var aa = PERM[PERM[xi] + yi] & 7, ab = PERM[PERM[xi] + yi + 1] & 7, ba = PERM[PERM[xi + 1] + yi] & 7, bb = PERM[PERM[xi + 1] + yi + 1] & 7;
    var n00 = GX[aa] * xf + GY[aa] * yf, n10 = GX[ba] * (xf - 1) + GY[ba] * yf, n01 = GX[ab] * xf + GY[ab] * (yf - 1), n11 = GX[bb] * (xf - 1) + GY[bb] * (yf - 1);
    return lerp(lerp(n00, n10, u), lerp(n01, n11, u), v) * 1.45;
  }
  function fbm(x, y, o) { var s = 0, a = 0.5, f = 1, i; for (i = 0; i < o; i++) { s += a * noise(x * f, y * f); f *= 2.03; a *= 0.5; } return s; }

  /* curl-noise flow field, precomputed on a grid and sampled bilinearly (no per-particle noise evaluations) */
  var FN = 96, FCELL = 22, FLX = null, FLY = null, FXV = 0, FYV = 0;
  function buildFlow() {
    FLX = new Float32Array(FN * FN); FLY = new Float32Array(FN * FN);
    var i, j, e = 0.5, k = 0.11, m = 0;
    for (j = 0; j < FN; j++) for (i = 0; i < FN; i++) {
      var vx = (fbm(i * k, (j + e) * k, 3) - fbm(i * k, (j - e) * k, 3)) / (2 * e * k);
      var vy = -(fbm((i + e) * k, j * k, 3) - fbm((i - e) * k, j * k, 3)) / (2 * e * k);
      FLX[j * FN + i] = vx; FLY[j * FN + i] = vy; m = Math.max(m, Math.abs(vx), Math.abs(vy));
    }
    for (i = 0; i < FN * FN; i++) { FLX[i] /= m * 0.6; FLY[i] /= m * 0.6; }
  }
  function flowAt(x, y, t) {
    var gx = x / FCELL + t * 0.9, gy = y / FCELL - t * 1.3;
    var x0 = Math.floor(gx), y0 = Math.floor(gy), fx = gx - x0, fy = gy - y0;
    x0 = ((x0 % FN) + FN) % FN; y0 = ((y0 % FN) + FN) % FN;
    var x1 = (x0 + 1) % FN, y1 = (y0 + 1) % FN, a = y0 * FN, b = y1 * FN;
    FXV = lerp(lerp(FLX[a + x0], FLX[a + x1], fx), lerp(FLX[b + x0], FLX[b + x1], fx), fy);
    FYV = lerp(lerp(FLY[a + x0], FLY[a + x1], fx), lerp(FLY[b + x0], FLY[b + x1], fx), fy);
  }

  /* ------------------------------------------------------------------ procedural sprites */
  function mk(w, h) { var c = D.createElement('canvas'); c.width = Math.max(1, Math.ceil(w)); c.height = Math.max(1, Math.ceil(h)); return c; }
  var T_WHITE = 0, T_FIRE = 1, T_GOLD = 2, T_VIOLET = 3, T_MAGENTA = 4, T_BLUE = 5, T_LILAC = 6, T_RED = 7;
  var TINTS = [[255, 255, 255], [255, 128, 36], [255, 204, 110], [150, 80, 255], [240, 70, 220], [70, 140, 255], [196, 160, 255], [255, 60, 24]];
  var RAMPS = [
    [[255, 251, 236], [255, 226, 140], [255, 162, 52], [242, 96, 22], [180, 44, 14], [80, 22, 12]],      /* fire */
    [[255, 246, 255], [246, 172, 255], [206, 98, 255], [146, 58, 240], [92, 34, 186], [46, 18, 104]]     /* rune */
  ];
  var RAMP_A = [1, 0.96, 0.9, 0.78, 0.6, 0.38];
  var SP = null;
  function sprites() { if (!SP) { buildFlow(); SP = buildSprites(); } return SP; }

  function glowSprite(c) {
    var n = 64, cv = mk(n, n), x = cv.getContext('2d'), im = x.createImageData(n, n), d = im.data, i, j;
    for (j = 0; j < n; j++) for (i = 0; i < n; i++) {
      var dx = (i + 0.5 - n / 2) / (n / 2), dy = (j + 0.5 - n / 2) / (n / 2), r2 = dx * dx + dy * dy, o = (j * n + i) * 4;
      if (r2 >= 1) continue;
      var f = (1 - r2) * (1 - r2), a = (Math.exp(-r2 * 5) * 0.85 + Math.exp(-r2 * 1.6) * 0.15) * f, core = Math.exp(-r2 * 30);
      d[o] = c[0] + (255 - c[0]) * core; d[o + 1] = c[1] + (255 - c[1]) * core; d[o + 2] = c[2] + (255 - c[2]) * core;
      d[o + 3] = Math.min(255, (a + core * 0.4) * 255);
    }
    x.putImageData(im, 0, 0); return cv;
  }
  function streakSprite(c) {   /* head at the right end, tail tapering to the left */
    var w = 64, h = 16, cv = mk(w, h), x = cv.getContext('2d'), im = x.createImageData(w, h), d = im.data, i, j;
    for (j = 0; j < h; j++) for (i = 0; i < w; i++) {
      var u = i / (w - 1), v = (j + 0.5 - h / 2) / (h / 2), o = (j * w + i) * 4;
      var along = u < 0.86 ? Math.pow(u / 0.86, 2.0) : Math.sqrt(Math.max(0, 1 - Math.pow((u - 0.86) / 0.14, 2)));
      var across = Math.exp(-v * v * 6), core = Math.exp(-v * v * 34) * along;
      d[o] = c[0] + (255 - c[0]) * core; d[o + 1] = c[1] + (255 - c[1]) * core; d[o + 2] = c[2] + (255 - c[2]) * core;
      d[o + 3] = Math.min(255, (along * across * 0.9 + core * 0.3) * 255);
    }
    x.putImageData(im, 0, 0); return cv;
  }
  /* flame atlas: 6 temperature stages across, 4 noise variants per ramp down; ragged turbulent puffs */
  function smooth(a, b, x) { x = sat((x - a) / (b - a)); return x * x * (3 - 2 * x); }
  /* billowy lobed puff: domain-warped fbm around a radial falloff, so edges break into wisps and tongues */
  function puffBody(px, py, sx, sy) {
    var wx = px + 0.42 * fbm(px * 1.3 + sx, py * 1.3 + sy, 3), wy = py + 0.42 * fbm(px * 1.3 + sy + 17.1, py * 1.3 + sx + 3.3, 3);
    var d = Math.sqrt(wx * wx + wy * wy);
    return (1 - d * 1.08) + fbm(wx * 2.1 + sx, wy * 2.1 + sy, 5) * 0.75 - 0.12;
  }
  function flameAtlas() {
    var n = 64, NS = 6, NV = 4, cv = mk(n * NS, n * NV * 2), x = cv.getContext('2d'), im = x.createImageData(cv.width, cv.height), d = im.data;
    var r, v, s, i, j;
    for (r = 0; r < 2; r++) for (v = 0; v < NV; v++) {
      var sx = v * 13.37 + r * 41.13 + 0.29, sy = v * 7.21 + r * 3.93 + 0.53;
      for (j = 0; j < n; j++) for (i = 0; i < n; i++) {
        var px = (i + 0.5 - n / 2) / (n / 2), py = (j + 0.5 - n / 2) / (n / 2), dd = Math.sqrt(px * px + py * py);
        if (dd >= 1) continue;
        var body = puffBody(px, py, sx, sy), rid = 1 - Math.abs(noise(px * 3.1 + sy + 0.37, py * 3.1 + sx + 0.61));
        var shape = smooth(0.0, 0.42, body) * (0.8 + 0.2 * rid);
        var edgeFade = sat((1 - dd) * 2.5);
        for (s = 0; s < NS; s++) {
          var c = RAMPS[r][s], hot = smooth(0.25, 0.75, body) * (1 - s / NS);
          var o = ((r * NV + v) * n + j) * cv.width * 4 + (s * n + i) * 4;
          d[o] = c[0] + (255 - c[0]) * hot * 0.7; d[o + 1] = c[1] + (255 - c[1]) * hot * 0.55; d[o + 2] = c[2] + (255 - c[2]) * hot * 0.4;
          d[o + 3] = shape * edgeFade * RAMP_A[s] * 255;
        }
      }
    }
    x.putImageData(im, 0, 0); return cv;
  }
  function puffAtlas(col, alpha) {
    var n = 64, NV = 4, cv = mk(n * NV, n), x = cv.getContext('2d'), im = x.createImageData(cv.width, n), d = im.data, v, i, j;
    for (v = 0; v < NV; v++) for (j = 0; j < n; j++) for (i = 0; i < n; i++) {
      var px = (i + 0.5 - n / 2) / (n / 2), py = (j + 0.5 - n / 2) / (n / 2), dd = Math.sqrt(px * px + py * py);
      if (dd >= 1) continue;
      var body = puffBody(px, py, v * 9.3 + 50, v * 4.1), a = smooth(0.0, 0.5, body) * sat((1 - dd) * 2.5);
      var shade = 0.7 + 0.6 * sat(body), o = (j * cv.width + v * n + i) * 4;
      d[o] = Math.min(255, col[0] * shade); d[o + 1] = Math.min(255, col[1] * shade); d[o + 2] = Math.min(255, col[2] * shade); d[o + 3] = a * alpha * 255;
    }
    x.putImageData(im, 0, 0); return cv;
  }
  function crescentSprite(inner, mid, rim) {
    var n = 256, cv = mk(n, n), x = cv.getContext('2d'), g = x.createRadialGradient(128, 128, 0, 128, 128, 122);
    g.addColorStop(0, 'rgba(' + inner + ',0)'); g.addColorStop(0.7, 'rgba(' + inner + ',0.0)'); g.addColorStop(0.86, 'rgba(' + mid + ',0.32)');
    g.addColorStop(0.95, 'rgba(' + rim + ',0.75)'); g.addColorStop(0.985, 'rgba(255,255,255,0.85)'); g.addColorStop(1, 'rgba(255,255,255,0)');
    x.fillStyle = g; x.beginPath(); x.arc(128, 128, 122, 0, TAU); x.fill();
    x.globalCompositeOperation = 'destination-out';
    var g2 = x.createRadialGradient(176, 128, 0, 176, 128, 116);
    g2.addColorStop(0, 'rgba(0,0,0,1)'); g2.addColorStop(0.9, 'rgba(0,0,0,1)'); g2.addColorStop(1, 'rgba(0,0,0,0)');
    x.fillStyle = g2; x.beginPath(); x.arc(176, 128, 116, 0, TAU); x.fill();
    return cv;
  }
  function buildSprites() {
    var o = { glow: [], streak: [] };
    for (var i = 0; i < TINTS.length; i++) { o.glow.push(glowSprite(TINTS[i])); o.streak.push(streakSprite(TINTS[i])); }
    o.flame = flameAtlas();
    o.smoke = puffAtlas([52, 40, 46], 0.9);
    o.dust = puffAtlas([150, 136, 170], 0.7);
    o.cres = crescentSprite('120,70,255', '150,90,255', '214,180,255');
    /* rune glyphs: 3 to 4 strokes on a 3x3 lattice, angular like carved runes */
    o.glyphs = []; seed(4242);
    for (var g = 0; g < 18; g++) {
      var segs = [], ns = 3 + (rnd() * 2 | 0), px = (rnd() * 3 | 0) - 1, py = -1;
      for (var s = 0; s < ns; s++) {
        var qx = (rnd() * 3 | 0) - 1, qy = (rnd() * 3 | 0) - 1;
        if (qx === px && qy === py) qy = py === 1 ? -1 : py + 1;
        segs.push(px, py, qx, qy); px = qx; py = qy;
      }
      if (rnd() < 0.4) segs.push(-0.6, 0.9, 0.6, 0.9);
      o.glyphs.push(segs);
    }
    return o;
  }

  /* ------------------------------------------------------------------ particle pool (struct of arrays, swap-remove) */
  var K_FLAME = 0, K_SMOKE = 1, K_SPARK = 2, K_GLOW = 3, K_SHARD = 4, K_DUST = 5;
  function Pool(n) {
    var F = Float32Array; this.n = n; this.c = 0;
    this.x = new F(n); this.y = new F(n); this.vx = new F(n); this.vy = new F(n); this.age = new F(n); this.life = new F(n);
    this.s0 = new F(n); this.s1 = new F(n); this.a0 = new F(n); this.drag = new F(n); this.grav = new F(n); this.flow = new F(n);
    this.rot = new F(n); this.vr = new F(n); this.hs = new F(n); this.k = new Uint8Array(n); this.tn = new Uint8Array(n);
  }
  Pool.prototype.add = function (k, x, y, vx, vy, life, s0, s1, tn) {
    if (this.c >= this.n) return -1;
    var i = this.c++;
    this.k[i] = k; this.x[i] = x; this.y[i] = y; this.vx[i] = vx; this.vy[i] = vy; this.age[i] = 0; this.life[i] = life;
    this.s0[i] = s0; this.s1[i] = s1; this.tn[i] = tn | 0; this.a0[i] = 1; this.drag[i] = 0; this.grav[i] = 0; this.flow[i] = 0;
    this.rot[i] = rnd() * TAU; this.vr[i] = 0; this.hs[i] = 0; if (k === K_FLAME) { this.a0[i] = 0.72; this.hs[i] = 0.12; }
    return i;
  };
  Pool.prototype.phys = function (i, drag, grav, flow) { if (i >= 0) { this.drag[i] = drag; this.grav[i] = grav; this.flow[i] = flow; } return i; };
  Pool.prototype.kill = function (i) {
    var j = --this.c; if (i === j) return;
    this.k[i] = this.k[j]; this.x[i] = this.x[j]; this.y[i] = this.y[j]; this.vx[i] = this.vx[j]; this.vy[i] = this.vy[j];
    this.age[i] = this.age[j]; this.life[i] = this.life[j]; this.s0[i] = this.s0[j]; this.s1[i] = this.s1[j]; this.a0[i] = this.a0[j];
    this.drag[i] = this.drag[j]; this.grav[i] = this.grav[j]; this.flow[i] = this.flow[j]; this.rot[i] = this.rot[j]; this.vr[i] = this.vr[j];
    this.hs[i] = this.hs[j]; this.tn[i] = this.tn[j];
  };
  Pool.prototype.update = function (dt, t) {
    if (dt <= 0) return;
    for (var i = 0; i < this.c; i++) {
      this.age[i] += dt;
      if (this.age[i] >= this.life[i]) { this.kill(i); i--; continue; }
      var dr = this.drag[i];
      if (dr > 0) { var f = 1 / (1 + dr * dt); this.vx[i] *= f; this.vy[i] *= f; }
      this.vy[i] += this.grav[i] * dt;
      if (this.flow[i] > 0) { flowAt(this.x[i], this.y[i], t); this.vx[i] += FXV * this.flow[i] * dt; this.vy[i] += FYV * this.flow[i] * dt; }
      this.x[i] += this.vx[i] * dt; this.y[i] += this.vy[i] * dt; this.rot[i] += this.vr[i] * dt;
    }
  };
  Pool.prototype.drawSmoke = function (ctx, dpr, sp) {
    for (var i = 0; i < this.c; i++) {
      var k = this.k[i]; if (k !== K_SMOKE && k !== K_DUST) continue;
      var q = this.age[i] / this.life[i], s = (this.s0[i] + (this.s1[i] - this.s0[i]) * eo2(q)) * dpr;
      var a = this.a0[i] * sat(q * 6) * Math.pow(1 - q, 1.4); if (a < 0.004) continue;
      var c = Math.cos(this.rot[i]) * s, sn = Math.sin(this.rot[i]) * s;
      ctx.globalAlpha = a; ctx.setTransform(c, sn, -sn, c, this.x[i] * dpr, this.y[i] * dpr);
      ctx.drawImage(k === K_SMOKE ? sp.smoke : sp.dust, (this.tn[i] & 3) * 64, 0, 64, 64, -0.5, -0.5, 1, 1);
    }
    ctx.globalAlpha = 1; ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  };
  Pool.prototype.drawAdd = function (ctx, dpr, sp) {
    for (var i = 0; i < this.c; i++) {
      var k = this.k[i]; if (k === K_SMOKE || k === K_DUST) continue;
      var q = this.age[i] / this.life[i], a, s, c, sn, x = this.x[i] * dpr, y = this.y[i] * dpr;
      if (k === K_FLAME) {
        s = (this.s0[i] + (this.s1[i] - this.s0[i]) * eo2(q)) * dpr;
        a = this.a0[i] * sat(q * 10) * (1 - q); if (a < 0.004) continue;
        var st = Math.min(5, (sat(Math.pow(q, 0.85) * (1 - this.hs[i]) + this.hs[i]) * 6) | 0), tn = this.tn[i];
        var fvx = this.vx[i], fvy = this.vy[i], fsp = Math.sqrt(fvx * fvx + fvy * fvy), stx = 1 + Math.min(1.3, fsp * 0.0022);
        if (stx > 1.08) { var fa = Math.atan2(fvy, fvx); c = Math.cos(fa); sn = Math.sin(fa); ctx.globalAlpha = a; ctx.setTransform(c * s * stx, sn * s * stx, -sn * s, c * s, x, y); }
        else { c = Math.cos(this.rot[i]) * s; sn = Math.sin(this.rot[i]) * s; ctx.globalAlpha = a; ctx.setTransform(c, sn, -sn, c, x, y); }
        ctx.drawImage(sp.flame, st * 64, (tn & 7) * 64, 64, 64, -0.5, -0.5, 1, 1);
      } else if (k === K_SPARK || k === K_SHARD) {
        a = this.a0[i] * Math.pow(1 - q, 1.3); if (a < 0.004) continue;
        var ang, len, th;
        if (k === K_SPARK) { var vx = this.vx[i], vy = this.vy[i], sp2 = Math.sqrt(vx * vx + vy * vy); ang = Math.atan2(vy, vx); len = (this.s0[i] * 3 + sp2 * this.s1[i]) * dpr; th = this.s0[i] * dpr; }
        else { ang = this.rot[i]; len = this.s0[i] * (1 - q * 0.5) * dpr; th = len * 0.2; a *= 0.7 + 0.3 * Math.sin(this.age[i] * 40 + this.hs[i] * 9); }
        c = Math.cos(ang); sn = Math.sin(ang);
        ctx.globalAlpha = a; ctx.setTransform(c * len, sn * len, -sn * th, c * th, x, y);
        ctx.drawImage(sp.streak[this.tn[i]], -1, -0.5, 1, 1);
      } else {
        s = (this.s0[i] + (this.s1[i] - this.s0[i]) * q) * dpr;
        a = this.a0[i] * sat(q * 8) * (1 - q) * (0.72 + 0.28 * Math.sin(this.age[i] * 26 + this.rot[i] * 3)); if (a < 0.004) continue;
        ctx.globalAlpha = a; ctx.setTransform(s, 0, 0, s, x, y);
        ctx.drawImage(sp.glow[this.tn[i]], -0.5, -0.5, 1, 1);
      }
    }
    ctx.globalAlpha = 1; ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  };

  /* ------------------------------------------------------------------ vector helpers */
  /* plane transform for rune circles: local (x,y) -> rotate(rot) -> scale(sx,sy) -> translate(cx,cy); keeps line widths uniform */
  var TCX = 0, TCY = 0, TSX = 1, TSY = 1, TC = 1, TS = 0;
  function setTF(cx, cy, sx, sy, rot) { TCX = cx; TCY = cy; TSX = sx; TSY = sy; TC = Math.cos(rot); TS = Math.sin(rot); }
  function tfx(x, y) { return TCX + (x * TC - y * TS) * TSX; }
  function tfy(x, y) { return TCY + (x * TS + y * TC) * TSY; }
  function arcTo(ctx, r, a0, frac) {   /* frac may be negative (reverse) */
    if (frac === 0) return;
    var n = Math.max(2, Math.ceil(Math.abs(frac) * 72)), i, a;
    ctx.moveTo(tfx(Math.cos(a0) * r, Math.sin(a0) * r), tfy(Math.cos(a0) * r, Math.sin(a0) * r));
    for (i = 1; i <= n; i++) { a = a0 + frac * TAU * i / n; ctx.lineTo(tfx(Math.cos(a) * r, Math.sin(a) * r), tfy(Math.cos(a) * r, Math.sin(a) * r)); }
  }
  function lineP(ctx, x0, y0, x1, y1, f) {
    if (f <= 0) return;
    ctx.moveTo(tfx(x0, y0), tfy(x0, y0)); var x = x0 + (x1 - x0) * f, y = y0 + (y1 - y0) * f; ctx.lineTo(tfx(x, y), tfy(x, y));
  }
  function glyphP(ctx, g, gx, gy, size, ang, f) {   /* rune glyph in plane coords, oriented by ang */
    var c = Math.cos(ang) * size, s = Math.sin(ang) * size, n = g.length / 4, m = Math.min(n, f * n), i;
    for (i = 0; i < m; i++) {
      var k = i * 4, ff = Math.min(1, m - i);
      var ax = gx + g[k] * c - g[k + 1] * s, ay = gy + g[k] * s + g[k + 1] * c;
      var bx = gx + g[k + 2] * c - g[k + 3] * s, by = gy + g[k + 2] * s + g[k + 3] * c;
      lineP(ctx, ax, ay, bx, by, ff);
    }
  }
  /* the Rune Slayer circle: double outer ring, glyph band, hexagram, inner ring, center sigil. prog 0..1 draws it on. */
  function runeCircle(ctx, sp, cx, cy, R, sx, sy, rot, prog, alpha, col, lw, gseed) {
    if (alpha <= 0.004 || prog <= 0) return;
    setTF(cx, cy, sx, sy, rot);
    var p1 = sat(prog / 0.35), p2 = sat((prog - 0.08) / 0.35), p3 = sat((prog - 0.25) / 0.35), p4 = sat((prog - 0.42) / 0.4), p5 = sat((prog - 0.6) / 0.4), i;
    ctx.beginPath();
    arcTo(ctx, R, -PI / 2, p1); arcTo(ctx, R * 0.93, PI / 2, -p2);
    arcTo(ctx, R * 0.7, 0, p3); arcTo(ctx, R * 0.64, PI, -p3);
    for (i = 0; i < 12; i++) { var a = i * TAU / 12 + PI / 12; lineP(ctx, Math.cos(a) * R * 0.7, Math.sin(a) * R * 0.7, Math.cos(a) * R * 0.93, Math.sin(a) * R * 0.93, sat(p3 * 12 - i)); }
    for (i = 0; i < 6; i++) {
      var tri = i % 2, j = (i / 2) | 0, b0 = -PI / 2 + tri * PI / 3 + j * TAU / 3, b1 = b0 + TAU / 3, rh = R * 0.64;
      lineP(ctx, Math.cos(b0) * rh, Math.sin(b0) * rh, Math.cos(b1) * rh, Math.sin(b1) * rh, sat(p4 * 6 - i));
    }
    arcTo(ctx, R * 0.3, -PI / 2, p5); arcTo(ctx, R * 0.24, PI / 2, -p5);
    for (i = 0; i < 12; i++) {
      var ga = i * TAU / 12, gr = R * 0.815;
      glyphP(ctx, sp.glyphs[(i + gseed) % sp.glyphs.length], Math.cos(ga) * gr, Math.sin(ga) * gr, R * 0.05, ga + PI / 2, sat(p3 * 3 - i * 0.18));
    }
    glyphP(ctx, sp.glyphs[(gseed + 5) % sp.glyphs.length], 0, 0, R * 0.12, 0, p5);
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.strokeStyle = col; ctx.globalAlpha = alpha * 0.42; ctx.lineWidth = lw * 4.2; ctx.stroke();
    ctx.globalAlpha = alpha * 0.75; ctx.lineWidth = lw * 1.8; ctx.stroke();
    ctx.strokeStyle = '#fff'; ctx.globalAlpha = alpha; ctx.lineWidth = lw * 0.75; ctx.stroke();
    ctx.globalAlpha = 1;
  }
  function ringE(ctx, x, y, rx, ry, wide, col, alpha) {   /* glowing expanding ring with a white leading edge */
    if (alpha <= 0.004 || rx <= 0) return;
    ctx.beginPath(); ctx.ellipse(x, y, rx, ry, 0, 0, TAU);
    ctx.strokeStyle = col; ctx.globalAlpha = alpha * 0.35; ctx.lineWidth = wide * 2.4; ctx.stroke();
    ctx.globalAlpha = alpha * 0.7; ctx.lineWidth = wide; ctx.stroke();
    ctx.strokeStyle = '#fff'; ctx.globalAlpha = alpha; ctx.lineWidth = Math.max(1, wide * 0.28); ctx.stroke();
    ctx.globalAlpha = 1;
  }
  function glowAt(ctx, sp, tint, x, y, w, h, a) { if (a <= 0.004) return; ctx.globalAlpha = Math.min(1, a); ctx.drawImage(sp.glow[tint], x - w / 2, y - h / 2, w, h); ctx.globalAlpha = 1; }

  /* ------------------------------------------------------------------ runtime */
  function geom(o, vw, vh) {
    var r = o.rect || (o.host && o.host.getBoundingClientRect()) || { left: 0, top: 0, width: vw, height: vh };
    var dir = o.dir === -1 ? -1 : 1, rw = r.width || vw, rh = r.height || vh;
    var org = o.origin || { x: r.left + rw * (dir > 0 ? 0.22 : 0.78), y: r.top + rh * 0.5 };
    var S = clamp(Math.min(vw, rw, vh * 0.95) / 460, 0.72, 1.7);
    var reach = clamp(rw * 0.42, 150 * S, vw * 0.62);
    return { ox: org.x, oy: org.y, dir: dir, S: S, tx: clamp(org.x + dir * reach, 50, vw - 50), gy: clamp(Math.max(org.y + 60 * S, r.top + rh * 0.68), 90, vh - 30), r: r, vw: vw, vh: vh };
  }
  function run(opts, build, sd) {
    return new Promise(function (resolve) {
      var done = false, raf = 0, timer = 0, cv = null, host = opts && opts.host, owns = false;
      function finish() {
        if (done) return; done = true;
        if (raf) cancelAnimationFrame(raf); if (timer) clearTimeout(timer);
        if (cv && cv.parentNode) cv.parentNode.removeChild(cv);
        if (owns) { host._sfxN = Math.max(0, (host._sfxN || 1) - 1); if (!host._sfxN) host.style.translate = host._sfxTr || ''; }
        resolve();
      }
      try {
        seed(sd);
        var vw = W.innerWidth || D.documentElement.clientWidth, vh = W.innerHeight || D.documentElement.clientHeight;
        var dpr = Math.min(2, W.devicePixelRatio || 1), sp = sprites();
        cv = mk(vw * dpr, vh * dpr); cv.setAttribute('aria-hidden', 'true');
        cv.style.cssText = 'position:fixed;left:0;top:0;width:' + vw + 'px;height:' + vh + 'px;max-width:none;pointer-events:none;z-index:2147483000;display:block;margin:0;padding:0;border:0;';
        var ctx = cv.getContext('2d');
        var b1 = mk(vw / 4, vh / 4), b2 = mk(vw / 8, vh / 8), b3 = mk(vw / 8, vh / 8), x1 = b1.getContext('2d'), x2 = b2.getContext('2d'), x3 = b3.getContext('2d');
        if (host && host.style) { if (!host._sfxN) host._sfxTr = host.style.translate || ''; host._sfxN = (host._sfxN || 0) + 1; owns = true; }
        var R = { ctx: ctx, dpr: dpr, vw: vw, vh: vh, sp: sp, P: new Pool(1500), t: 0, freeze: 0, shA: 0, shT: 9, shX: 1,
          hit: function (fr, amp, dx) { R.freeze = Math.max(R.freeze, fr); R.shA = amp; R.shT = 0; R.shX = dx || 1; } };
        var G = geom(opts || {}, vw, vh), fx = build(R, G), bloom = fx.bloom || [0.5, 0.85];
        D.body.appendChild(cv);
        var last = clock(), stats = FX._stats || (FX._stats = { frames: 0, ms: 0, max: 0 });
        var frame = function () {
          if (done) return; raf = requestAnimationFrame(frame);
          try {
            var t0 = performance.now(), nw = clock(), rdt = Math.min(0.05, Math.max(0, (nw - last) / 1000)) * FX.timeScale, dt = rdt; last = nw;
            if (R.freeze > 0) { R.freeze -= rdt; dt = 0; }
            R.t += dt;
            /* hit-stop shake on the host only, via the independent CSS translate property */
            if (owns && R.shT < 0.35) {
              R.shT += rdt; var e = Math.exp(-R.shT * 14) * R.shA, ph = R.shT * 95;
              host.style.translate = R.shT >= 0.35 ? (host._sfxTr || '') : (Math.sin(ph) * e * R.shX).toFixed(2) + 'px ' + (Math.cos(ph * 1.3) * e * 0.8).toFixed(2) + 'px';
            }
            fx.update(R.t, dt);
            R.P.update(dt, R.t);
            ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 1;
            ctx.clearRect(0, 0, cv.width, cv.height);
            ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
            R.P.drawSmoke(ctx, dpr, sp);
            if (fx.under) fx.under(ctx, R.t);
            ctx.globalCompositeOperation = 'lighter';
            if (fx.over) fx.over(ctx, R.t);
            R.P.drawAdd(ctx, dpr, sp);
            if (fx.top) fx.top(ctx, R.t);
            /* bloom: 1/4 and blurred 1/8 copies added back on top */
            x1.globalCompositeOperation = 'copy'; x1.drawImage(cv, 0, 0, b1.width, b1.height);
            x2.globalCompositeOperation = 'copy'; x2.drawImage(b1, 0, 0, b2.width, b2.height);
            x3.globalCompositeOperation = 'copy'; x3.globalAlpha = 1; x3.drawImage(b2, 0, 0);
            x3.globalCompositeOperation = 'lighter'; x3.globalAlpha = 0.5;
            x3.drawImage(b2, -1.5, 0); x3.drawImage(b2, 1.5, 0); x3.drawImage(b2, 0, -1.5); x3.drawImage(b2, 0, 1.5);
            ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalCompositeOperation = 'lighter';
            ctx.globalAlpha = bloom[0]; ctx.drawImage(b1, 0, 0, cv.width, cv.height);
            ctx.globalAlpha = bloom[1] * 0.55; ctx.drawImage(b3, 0, 0, cv.width, cv.height);
            ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
            var ms = performance.now() - t0; stats.frames++; stats.ms += ms; if (ms > stats.max) stats.max = ms;
            if (R.t >= fx.dur || (R.t > fx.dur - 0.3 && R.P.c === 0 && fx.quiet && fx.quiet(R.t))) finish();
          } catch (err) { if (FX._debug) console.error(err); finish(); }
        };
        raf = requestAnimationFrame(frame);
        if (!FX._noTimeout) timer = setTimeout(finish, ((fx.dur + 1) / Math.max(0.05, FX.timeScale)) * 1000 + 3000);
      } catch (err) { if (FX._debug) console.error(err); finish(); }
    });
  }

  /* ================================================================== LUNA BLADE
     Rune Slayer: a gigantic magic blade is conjured above and cast downward onto the enemy (mana burn).
     Portal rune circle + moon draw on, the blade slides out tip first, rises (anticipation), plunges,
     hit-stop, crescent moon slashes, ground rune circle, rings, dust, mana sparks; then the blade dissolves upward. */
  function makeBlade(S, dpr, sp) {
    var L = 220 * S, w = 34 * S, gw = 104 * S, hilt = 50 * S, pad = 12 * S;
    var cw = gw + pad * 2, ch = L + hilt + pad * 2 + 26 * S, c = mk(cw * dpr, ch * dpr), x = c.getContext('2d');
    x.scale(dpr, dpr);
    var cx = cw / 2, tip = ch - pad, base = tip - L;
    /* blade body */
    x.beginPath(); x.moveTo(cx, tip);
    x.quadraticCurveTo(cx + w * 0.56, tip - L * 0.16, cx + w * 0.5, tip - L * 0.34); x.lineTo(cx + w * 0.42, base);
    x.lineTo(cx - w * 0.42, base); x.lineTo(cx - w * 0.5, tip - L * 0.34); x.quadraticCurveTo(cx - w * 0.56, tip - L * 0.16, cx, tip); x.closePath();
    var g = x.createLinearGradient(cx - w / 2, 0, cx + w / 2, 0);
    g.addColorStop(0, 'rgba(200,160,255,0.9)'); g.addColorStop(0.14, 'rgba(130,80,255,0.5)'); g.addColorStop(0.4, 'rgba(70,40,200,0.28)');
    g.addColorStop(0.5, 'rgba(200,180,255,0.75)'); g.addColorStop(0.6, 'rgba(70,40,200,0.28)'); g.addColorStop(0.86, 'rgba(130,80,255,0.5)'); g.addColorStop(1, 'rgba(200,160,255,0.9)');
    x.fillStyle = g; x.fill();
    var vg = x.createLinearGradient(0, base, 0, tip); vg.addColorStop(0, 'rgba(60,110,255,0.3)'); vg.addColorStop(1, 'rgba(255,255,255,0.0)');
    x.fillStyle = vg; x.fill();
    x.strokeStyle = 'rgba(235,220,255,0.85)'; x.lineWidth = 1.2 * S; x.stroke();
    /* fuller and engraved runes */
    x.lineCap = 'round';
    x.strokeStyle = 'rgba(240,230,255,0.75)'; x.lineWidth = 1.6 * S; x.beginPath(); x.moveTo(cx, tip - 18 * S); x.lineTo(cx, base + 4 * S); x.stroke();
    x.strokeStyle = 'rgba(200,170,255,0.55)'; x.lineWidth = 1 * S; x.beginPath();
    x.moveTo(cx - w * 0.2, tip - L * 0.3); x.lineTo(cx - w * 0.2, base + 6 * S); x.moveTo(cx + w * 0.2, tip - L * 0.3); x.lineTo(cx + w * 0.2, base + 6 * S); x.stroke();
    x.strokeStyle = 'rgba(255,240,255,0.95)'; x.lineWidth = 1.3 * S; x.beginPath();
    for (var k = 0, yy = base + 22 * S; yy < tip - L * 0.32; yy += 27 * S, k++) {
      var gl = sp.glyphs[(k * 5 + 3) % sp.glyphs.length];
      for (var q = 0; q < gl.length; q += 4) { x.moveTo(cx + gl[q] * 5 * S, yy + gl[q + 1] * 6 * S); x.lineTo(cx + gl[q + 2] * 5 * S, yy + gl[q + 3] * 6 * S); }
    }
    x.stroke();
    /* crescent moon crossguard cradling the blade */
    var r1 = gw * 0.5, gc = base - r1 * 0.62;
    x.beginPath(); x.arc(cx, gc, r1, 0.1 * PI, 0.9 * PI, false); x.arc(cx, gc - r1 * 0.2, r1 * 0.9, 0.87 * PI, 0.13 * PI, true); x.closePath();
    var gg = x.createLinearGradient(0, gc, 0, gc + r1); gg.addColorStop(0, 'rgba(110,70,230,0.45)'); gg.addColorStop(1, 'rgba(205,180,255,0.85)');
    x.fillStyle = gg; x.fill(); x.strokeStyle = 'rgba(255,255,255,0.9)'; x.lineWidth = 1.4 * S; x.stroke();
    /* grip, gem, pommel */
    x.fillStyle = 'rgba(120,80,220,0.7)'; x.fillRect(cx - 5 * S, base - hilt, 10 * S, hilt - 6 * S);
    x.strokeStyle = 'rgba(230,210,255,0.8)'; x.lineWidth = 1.2 * S; x.beginPath();
    for (var yy2 = base - hilt + 6 * S; yy2 < base - 8 * S; yy2 += 7 * S) { x.moveTo(cx - 5 * S, yy2); x.lineTo(cx + 5 * S, yy2 + 4 * S); }
    x.stroke();
    x.beginPath(); x.moveTo(cx, base - hilt - 14 * S); x.lineTo(cx + 8 * S, base - hilt - 4 * S); x.lineTo(cx, base - hilt + 4 * S); x.lineTo(cx - 8 * S, base - hilt - 4 * S); x.closePath();
    x.fillStyle = 'rgba(200,180,255,0.9)'; x.fill(); x.strokeStyle = '#fff'; x.stroke();
    x.drawImage(sp.glow[T_BLUE], cx - 16 * S, base - 22 * S, 32 * S, 32 * S);
    x.drawImage(sp.glow[T_WHITE], cx - 7 * S, base - 13 * S, 14 * S, 14 * S);
    return { c: c, w: cw, h: ch, tipX: cx, tipY: tip, L: L, bw: w };
  }
  function makeMoon(r, dpr) {
    var n = r * 2 + 8, c = mk(n * dpr, n * dpr), x = c.getContext('2d'); x.scale(dpr, dpr);
    var g = x.createRadialGradient(n / 2 - r * 0.35, n / 2 - r * 0.2, r * 0.1, n / 2, n / 2, r);
    g.addColorStop(0, 'rgba(250,245,255,0.95)'); g.addColorStop(0.65, 'rgba(200,175,255,0.8)'); g.addColorStop(1, 'rgba(130,90,255,0.6)');
    x.fillStyle = g; x.beginPath(); x.arc(n / 2, n / 2, r, 0, TAU); x.fill();
    x.globalCompositeOperation = 'destination-out'; x.beginPath(); x.arc(n / 2 + r * 0.45, n / 2 - r * 0.2, r * 0.86, 0, TAU); x.fill();
    return { c: c, n: n };
  }
  function luna(R, G) {
    var S = G.S, P = R.P, sp = R.sp, dir = G.dir, X = G.tx, GY = G.gy;
    /* fit the blade into the space above the ground line */
    var bs = clamp(Math.min(S * 1.1, (GY - 50) / 400), 0.45, 1.8);
    var bl = makeBlade(bs, R.dpr, sp), mo = makeMoon(58 * bs, R.dpr);
    var drop = 110 * bs, hover = GY - drop, Cy = hover - bl.tipY + 22 * bs;
    if (Cy < 36) { var sh = 36 - Cy; Cy += sh; hover += sh; }
    var imp = 0.64, hitDone = false, acc = 0, acc2 = 0, acc3 = 0, acc4 = 0, shat = false;
    function tipAt(t) {
      if (t < 0.45) return lerp(Cy, hover, eo3(seg(t, 0.16, 0.45)));
      if (t < 0.55) return hover - 16 * bs * eo2(seg(t, 0.45, 0.55));
      if (t < imp) return lerp(hover - 16 * bs, GY + 18 * bs, ei3(seg(t, 0.55, imp)));
      return GY + 18 * bs;
    }
    function emit(rate, dt) { acc += rate * dt; var n = acc | 0; acc -= n; return n; }
    return {
      dur: 1.6, bloom: [0.32, 0.6],
      update: function (t, dt) {
        var i, n, p, a, v;
        if (dt <= 0) return;
        if (t < 0.5) {   /* motes drawn into the portal */
          n = emit(90, dt);
          for (i = 0; i < n; i++) { a = rnd() * TAU; var rd = rr(110, 170) * bs, px = X + Math.cos(a) * rd, py = Cy + Math.sin(a) * rd * 0.4;
            p = P.add(K_GLOW, px, py, (X - px) * 2.4, (Cy - py) * 2.4, 0.42, rr(5, 8) * S, 2 * S, rnd() < 0.25 ? T_WHITE : T_LILAC); if (p >= 0) P.a0[p] = 0.8; }
        }
        if (t > 0.2 && t < 0.98) {   /* rune energy wisps peeling off the blade edges */
          acc4 += 70 * dt; n = acc4 | 0; acc4 -= n;
          var tp = tipAt(t), top = t < 0.5 ? Cy : tp - bl.L - 10 * bs;
          for (i = 0; i < n; i++) { var yy = rr(Math.max(top, tp - bl.L), tp - 10 * bs); if (yy > GY) continue; var side = i % 2 ? 1 : -1;
            p = P.add(K_FLAME, X + side * bl.bw * 0.45, yy, side * rr(20, 60) * S, -rr(20, 70) * S, rr(0.25, 0.45), rr(10, 16) * bs, rr(22, 34) * bs, 4 + (i & 3)); P.phys(p, 1.5, -60 * S, 200 * S); if (p >= 0) { P.a0[p] = 0.55; P.hs[p] = 0.25; } }
        }
        if (t > 0.58 && !shat) {   /* the portal breaks into embers as the blade leaves */
          shat = true;
          for (i = 0; i < 40; i++) { a = rnd() * TAU; var r0 = 92 * bs;
            p = P.add(K_GLOW, X + Math.cos(a) * r0, Cy + Math.sin(a) * r0 * 0.3, Math.cos(a) * rr(60, 200) * S, Math.sin(a) * rr(20, 80) * S - 40 * S, rr(0.5, 0.9), rr(5, 9) * S, 1.5 * S, rnd() < 0.5 ? T_LILAC : T_VIOLET);
            P.phys(p, 1.5, -60 * S, 260 * S);
            if (i % 3 === 0) { p = P.add(K_SHARD, X + Math.cos(a) * r0, Cy + Math.sin(a) * r0 * 0.3, Math.cos(a) * rr(80, 260) * S, rr(-80, 40) * S, rr(0.4, 0.7), rr(8, 14) * S, 0, T_LILAC); P.phys(p, 2, 300 * S, 0); if (p >= 0) P.vr[p] = rr(-10, 10); }
          }
        }
        if (t >= imp && !hitDone) {
          hitDone = true; R.hit(0.075, 10 * S, dir);
          for (i = 0; i < 54; i++) { a = -PI / 2 + rr(-1.3, 1.3); v = rr(320, 1000) * S;
            p = P.add(K_SPARK, X + rr(-6, 6) * S, GY, Math.cos(a) * v, Math.sin(a) * v, rr(0.3, 0.7), rr(1.8, 3) * S, 0.026, i % 4 ? T_LILAC : T_WHITE); P.phys(p, 2.4, 1300 * S, 0); }
          for (i = 0; i < 24; i++) { a = -PI / 2 + rr(-1.4, 1.4); v = rr(200, 600) * S;
            p = P.add(K_SHARD, X, GY - 8 * S, Math.cos(a) * v, Math.sin(a) * v, rr(0.5, 0.95), rr(9, 18) * S, 0, i % 2 ? T_VIOLET : T_LILAC); P.phys(p, 2.2, 900 * S, 0); if (p >= 0) { P.vr[p] = rr(-16, 16); P.hs[p] = rnd(); } }
          for (i = 0; i < 24; i++) { var sd = i % 2 ? 1 : -1;
            p = P.add(K_DUST, X + sd * rr(0, 40) * S, GY - rr(0, 10) * S, sd * rr(140, 460) * S, -rr(10, 70) * S, rr(0.9, 1.5), rr(22, 34) * S, rr(70, 120) * S, i & 3); P.phys(p, 2.8, -25 * S, 90 * S); if (p >= 0) P.a0[p] = 0.3; }
          for (i = 0; i < 20; i++) { a = -PI / 2 + rr(-1, 1); v = rr(90, 360) * S;
            p = P.add(K_FLAME, X + rr(-14, 14) * S, GY - rr(0, 20) * S, Math.cos(a) * v, Math.sin(a) * v, rr(0.35, 0.6), rr(24, 36) * S, rr(56, 84) * S, 4 + (i & 3)); P.phys(p, 3, -80 * S, 160 * S); if (p >= 0) P.a0[p] = 0.6; }
        }
        if (t > imp && t < 1.2) {   /* mana burn: blue motes rising off the target */
          acc2 += 60 * dt; n = acc2 | 0; acc2 -= n;
          for (i = 0; i < n; i++) { p = P.add(K_GLOW, X + rr(-70, 70) * S, GY - rr(0, 60) * S, rr(-30, 30) * S, -rr(110, 280) * S, rr(0.6, 1.1), rr(6, 10) * S, 2 * S, rnd() < 0.2 ? T_WHITE : T_BLUE); P.phys(p, 0.6, 0, 300 * S); }
        }
        if (t > 0.98 && t < 1.4) {   /* dissolve from the hilt down, embers lifting off the edge */
          var dy = lerp(tipAt(t) - bl.tipY, GY, eio(seg(t, 0.98, 1.38)));
          acc3 += 240 * dt; n = acc3 | 0; acc3 -= n;
          for (i = 0; i < n; i++) {
            var hw = dy < GY + 18 * bs - bl.L ? 40 * bs : bl.bw * 0.5 * sat((GY + 18 * bs - dy) / (bl.L * 0.3));
            var gl = i % 4 !== 0;
            p = P.add(gl ? K_GLOW : K_FLAME, X + rr(-1, 1) * hw, dy + rr(-4, 4) * S, rr(-40, 40) * S, -rr(60, 180) * S, rr(0.45, 0.85), (gl ? rr(5, 8) : rr(12, 20)) * S, gl ? 1.5 * S : 28 * S, gl ? (rnd() < 0.5 ? T_LILAC : T_VIOLET) : 4 + (i & 3));
            P.phys(p, 1, -40 * S, 320 * S);
          }
        }
      },
      under: function (ctx, t) {
        if (t >= imp) {   /* a dark refraction band just inside the shock ring and a contact shadow */
          var q = seg(t, imp, imp + 0.5), r = 270 * S * eo3(q);
          if (q < 1) { ctx.beginPath(); ctx.ellipse(X, GY, Math.max(1, r * 0.93), Math.max(1, r * 0.2), 0, 0, TAU); ctx.strokeStyle = 'rgb(10,6,24)'; ctx.globalAlpha = 0.28 * (1 - q); ctx.lineWidth = 14 * S; ctx.stroke(); }
          ctx.globalAlpha = 0.35 * (1 - seg(t, 1.1, 1.5)); ctx.drawImage(sp.smoke, 0, 0, 64, 64, X - 90 * S, GY - 20 * S, 180 * S, 40 * S); ctx.globalAlpha = 1;
        }
      },
      over: function (ctx, t) {
        var fadeSky = 1 - seg(t, 0.56, 0.8), q;
        if (fadeSky > 0) {   /* moon behind a horizontal rune portal */
          var mp = eo3(seg(t, 0, 0.26)), my = Math.max(mo.n * 0.3, Cy - 44 * bs);
          glowAt(ctx, sp, T_VIOLET, X, my, 300 * bs, 260 * bs, 0.22 * mp * fadeSky);
          ctx.globalAlpha = 0.75 * mp * fadeSky; var ms = mo.n * (0.9 + 0.1 * mp);
          ctx.drawImage(mo.c, X - ms / 2 + 14 * bs * dir, my - ms / 2, ms, ms); ctx.globalAlpha = 1;
          glowAt(ctx, sp, T_VIOLET, X, Cy, 260 * bs, 60 * bs, 0.5 * mp * fadeSky);
          runeCircle(ctx, sp, X, Cy, 100 * bs, 1, 0.28, t * 1.6, eo2(seg(t, 0, 0.3)), 0.9 * fadeSky, '#8f5cff', 1.3 * S, 0);
        }
        if (t > 0.16 && t < 1.42) {
          var tip = tipAt(t), top = t < 0.5 ? Cy : -1e4, bot = t >= imp - 0.012 ? GY + 3 * S : 1e5;
          var bx = X - bl.tipX, by = tip - bl.tipY;
          if (t > 0.98) top = Math.max(top, lerp(by, GY, eio(seg(t, 0.98, 1.38))));
          ctx.save(); ctx.beginPath(); ctx.rect(0, top, R.vw, Math.max(0, bot - top)); ctx.clip();
          if (t > 0.55 && t < imp + 0.03) {   /* motion smear: ghost copies trailing upward */
            var v = seg(t, 0.55, imp);
            for (var gi = 3; gi >= 1; gi--) { ctx.globalAlpha = 0.2 / gi * v; ctx.drawImage(bl.c, bx, by - gi * 30 * bs * v, bl.w, bl.h); }
          }
          ctx.globalAlpha = 1; ctx.drawImage(bl.c, bx, by, bl.w, bl.h);
          q = seg(t, imp, imp + 0.3);
          if (t > imp && q < 1) { ctx.globalAlpha = 0.4 * (1 - q); ctx.drawImage(bl.c, bx, by, bl.w, bl.h); }
          ctx.restore(); ctx.globalAlpha = 1;
          if (t < 0.5) glowAt(ctx, sp, T_LILAC, X, Cy, 100 * bs, 12 * bs, 0.8 * (1 - seg(t, 0.4, 0.5)));
          if (t > 0.98) glowAt(ctx, sp, T_LILAC, X, Math.max(top, by), 80 * bs, 14 * bs, 0.7 * (1 - seg(t, 1.3, 1.42)));
          var y0 = Math.max(top, by), y1 = Math.min(bot, tip);
          if (y1 > y0) glowAt(ctx, sp, T_VIOLET, X, (y0 + y1) / 2, 90 * bs, (y1 - y0) * 1.25, 0.16);
        }
        if (t >= imp) {
          q = t - imp;
          glowAt(ctx, sp, T_VIOLET, X, GY - 150 * S, 50 * S, 340 * S, 0.45 * (1 - seg(q, 0, 0.3)));
          glowAt(ctx, sp, T_WHITE, X, GY - 8 * S, 200 * S * (0.6 + 0.4 * eo3(q / 0.12)), 110 * S, 0.45 * (1 - seg(q, 0, 0.18)));
          runeCircle(ctx, sp, X, GY, 130 * S, 1, 0.26, -q * 1.1, eo3(seg(q, 0, 0.22)), 0.9 * (1 - seg(t, 1.0, 1.45)), '#8f5cff', 1.3 * S, 7);
          var k1 = seg(q, 0, 0.5); ringE(ctx, X, GY, 280 * S * eo3(k1), 280 * S * eo3(k1) * 0.2, 6 * S * (1 - k1) + 1, '#a47cff', 0.8 * (1 - k1));
          var k2 = seg(q, 0.06, 0.5); if (k2 > 0) ringE(ctx, X, GY, 190 * S * eo3(k2), 190 * S * eo3(k2) * 0.2, 4 * S * (1 - k2) + 1, '#6a4cff', 0.7 * (1 - k2));
          /* two crescent moon slashes crossing over the impact, each with a short smear */
          for (var c = 0; c < 2; c++) {
            var kc = seg(q, c * 0.05, 0.38 + c * 0.05); if (kc <= 0 || kc >= 1) continue;
            var cx = X + (c ? 34 : -30) * S * dir, cy = GY - (c ? 70 : 100) * S, sz = (c ? 210 : 270) * S * (0.8 + 0.2 * eo3(kc));
            var base = (c ? 2.35 : 0.75), sw = (c ? -0.6 : 0.6) * eo3(seg(kc, 0, 0.5));
            for (var sm = 2; sm >= 0; sm--) {
              var ang = base + sw - sm * 0.13 * (c ? -1 : 1);
              ctx.globalAlpha = (sm ? 0.28 / sm : 0.85) * Math.pow(1 - kc, 1.3);
              var co = Math.cos(ang), si = Math.sin(ang), d = R.dpr;
              ctx.setTransform(co * d, si * d, -si * d, co * d, cx * d, cy * d);
              ctx.drawImage(sp.cres, -sz / 2, -sz / 2, sz, sz);
            }
          }
          ctx.setTransform(R.dpr, 0, 0, R.dpr, 0, 0); ctx.globalAlpha = 1;
        }
      }
    };
  }

  /* ================================================================== PHOENIX TALON
     Rune Slayer: a fire phoenix is summoned, strikes the enemies in front, then flies back and lands on
     Elsword, who absorbs its power (buff). Gather, burst out, arc up, hover, dive (talon strike skims the ground),
     swoop up, return and absorb with a fire aura. The bird is drawn symmetric (wings spread to both sides of its
     flight line) so it can turn freely without ever mirroring or flipping. */
  function bez(p0, p1, p2, p3, u, o) {
    var m = 1 - u, a = m * m * m, b = 3 * m * m * u, c = 3 * m * u * u, d = u * u * u;
    o[0] = a * p0[0] + b * p1[0] + c * p2[0] + d * p3[0]; o[1] = a * p0[1] + b * p1[1] + c * p2[1] + d * p3[1];
  }
  function phoenix(R, G) {
    var S = G.S, P = R.P, sp = R.sp, dir = G.dir, ox = G.ox, oy = G.oy, vw = G.vw;
    function cx(x) { return clamp(x, 40, vw - 40); }
    function cy(y) { return clamp(y, 60, G.vh - 30); }
    var A0 = [cx(ox + dir * 10 * S), cy(oy - 10 * S)], A1 = [cx(ox + dir * 80 * S), cy(oy - 190 * S)], B1 = [G.tx, cy(G.gy - 14 * S)];
    var C1 = [cx(G.tx + dir * 90 * S), cy(B1[1] - 220 * S)], D1 = [cx(ox + dir * 6 * S), cy(oy - 20 * S)];
    var SEGS = [
      [0.2, 0.5, A0, [A0[0] - dir * 70 * S, A0[1] - 120 * S], [A1[0] - dir * 100 * S, A1[1]], A1, eo2],
      [0.5, 0.74, A1, [A1[0] + dir * 100 * S, A1[1]], [B1[0] - dir * 170 * S, B1[1] - 10 * S], B1, ei2],
      [0.74, 1.05, B1, [B1[0] + dir * 170 * S, B1[1] + 10 * S], [C1[0] + dir * 70 * S, C1[1] + 90 * S], C1, eo2],
      [1.05, 1.42, C1, [C1[0] - dir * 70 * S, C1[1] - 90 * S], [D1[0] + dir * 40 * S, D1[1] - 140 * S], D1, eio]
    ];
    var pos = [0, 0], px = A0[0], py = A0[1], head = -PI / 2, phase = 0, fold = 0, sc = 0.2, bA = 1;
    var HN = 30, HX = new Float32Array(HN), HY = new Float32Array(HN), hc = 0;
    var FT = new Float32Array(48), nft = 0, acc = 0, acc2 = 0, acc3 = 0, hitDone = false, absorbed = false, B = 72 * S;
    var bx = A0[0], by = A0[1], ch = 0, shh = -1, SPR = sp, WFX = new Float32Array(8), WFY = new Float32Array(8), WFA = new Float32Array(8), WFL = new Float32Array(8);
    function pathAt(t, o) {
      if (t <= SEGS[0][0]) { o[0] = A0[0]; o[1] = A0[1]; return; }
      for (var i = 0; i < SEGS.length; i++) { var s = SEGS[i]; if (t <= s[1] || i === SEGS.length - 1) { bez(s[2], s[3], s[4], s[5], s[6](seg(t, s[0], s[1])), o); return; } }
    }
    function W2(lx, ly) { FXV = bx + (ch * lx - shh * ly) * B * sc; FYV = by + (shh * lx + ch * ly) * B * sc; }
    /* one wing in local units (forward +x); side = 1 or -1 mirrors it across the flight line */
    function wing(ctx, side, sweep, len, alpha) {
      var wa = PI / 2 + sweep, sx = 0.12, sy = 0.08;
      var ex = sx + Math.cos(wa - 0.25) * len * 0.48, ey = sy + Math.sin(wa - 0.25) * len * 0.48;
      var tx = ex + Math.cos(wa + 0.15) * len * 0.56, ty = ey + Math.sin(wa + 0.15) * len * 0.56;
      var fa = wa + (PI - wa) * 0.62, k, f;
      ctx.beginPath();
      for (k = 0; k < 8; k++) {
        f = 0.18 + k * 0.117; var rx, ry;
        if (f < 0.5) { rx = lerp(sx, ex, f / 0.5); ry = lerp(sy, ey, f / 0.5); } else { rx = lerp(ex, tx, (f - 0.5) / 0.5); ry = lerp(ey, ty, (f - 0.5) / 0.5); }
        var a = fa - (k - 4) * 0.08, fl2 = (0.38 + 0.6 * f) * len * (k === 7 ? 1.12 : 1), ftx = rx + Math.cos(a) * fl2, fty = ry + Math.sin(a) * fl2;
        var nx = -Math.sin(a), ny = Math.cos(a), wr = 0.12 * len, curl = 0.09 * Math.sin(phase * 0.7 + k * 0.9) * len;
        var mx = (rx + ftx) / 2 + nx * curl, my = (ry + fty) / 2 + ny * curl;
        ctx.moveTo(rx + nx * wr, side * (ry + ny * wr)); ctx.quadraticCurveTo(mx + nx * wr * 0.7, side * (my + ny * wr * 0.7), ftx, side * fty);
        ctx.quadraticCurveTo(mx - nx * wr * 0.5, side * (my - ny * wr * 0.5), rx - nx * wr, side * (ry - ny * wr)); ctx.closePath();
        if (k > 2 && nft < 22) { FT[nft * 2] = ftx; FT[nft * 2 + 1] = side * fty; nft++; }
        WFX[k] = (rx + ftx) / 2; WFY[k] = side * (ry + fty) / 2; WFA[k] = side * a; WFL[k] = fl2;
      }
      ctx.globalAlpha = alpha * 0.34; ctx.fillStyle = '#ff5a14'; ctx.fill();
      ctx.globalAlpha = alpha * 0.2; ctx.fillStyle = '#ffa53a'; ctx.fill();
      /* fire plumage: flame sprites riding each feather, flickering through atlas variants */
      var fr = (phase * 2.2) | 0;
      for (k = 0; k < 8; k++) {
        var L2 = WFL[k] * 1.45, H2 = L2 * 0.5, st = k > 5 ? 3 : 2, vv = (k + fr) & 3;
        ctx.save(); ctx.translate(WFX[k], WFY[k]); ctx.rotate(WFA[k]); ctx.globalAlpha = alpha * 0.42;
        ctx.drawImage(SPR.flame, st * 64, vv * 64, 64, 64, -L2 / 2, -H2 / 2, L2, H2); ctx.restore();
      }
      ctx.beginPath();
      for (k = 0; k < 8; k++) { var ca = WFA[k], hl = WFL[k] * 0.45; ctx.moveTo(WFX[k] - Math.cos(ca) * hl, WFY[k] - Math.sin(ca) * hl); ctx.lineTo(WFX[k] + Math.cos(ca) * hl, WFY[k] + Math.sin(ca) * hl); }
      ctx.lineCap = 'round'; ctx.strokeStyle = '#ffd890'; ctx.globalAlpha = alpha * 0.5; ctx.lineWidth = 0.02; ctx.stroke();
      ctx.beginPath(); ctx.moveTo(sx, side * sy); ctx.quadraticCurveTo(ex, side * ey, tx, side * ty);
      ctx.lineCap = 'round'; ctx.strokeStyle = '#ffc870'; ctx.globalAlpha = alpha * 0.75; ctx.lineWidth = 0.08; ctx.stroke();
      ctx.strokeStyle = '#fff6dc'; ctx.globalAlpha = alpha * 0.6; ctx.lineWidth = 0.025; ctx.stroke();
      if (nft < 23) { FT[nft * 2] = tx; FT[nft * 2 + 1] = side * ty; nft++; }
    }
    return {
      dur: 1.9, bloom: [0.32, 0.62],
      update: function (t, dt) {
        var i, n, p, a, v;
        if (dt <= 0) return;
        if (t < 0.24) {   /* gather: flames spiral into Elsword */
          acc += 140 * dt; n = acc | 0; acc -= n;
          for (i = 0; i < n; i++) { a = rnd() * TAU; var rd = rr(70, 130) * S, qx = ox + Math.cos(a) * rd, qy = oy + Math.sin(a) * rd, fl = i % 3 === 0;
            p = P.add(fl ? K_FLAME : K_GLOW, qx, qy, (ox - qx) * 3 - Math.sin(a) * 160 * S, (oy - qy) * 3 + Math.cos(a) * 160 * S, 0.3, (fl ? 20 : 6) * S, (fl ? 10 : 2) * S, fl ? (i & 3) : T_GOLD); }
        }
        pathAt(t, pos);
        var dx = pos[0] - px, dy = pos[1] - py, dist = Math.sqrt(dx * dx + dy * dy);
        if (dist > 0.3 * S) { var ta = Math.atan2(dy, dx), d2 = ta - head; while (d2 > PI) d2 -= TAU; while (d2 < -PI) d2 += TAU; head += d2 * Math.min(1, dt * 14); }
        px = pos[0]; py = pos[1]; bx = px; by = py; ch = Math.cos(head); shh = Math.sin(head);
        var hz = t < 0.5 ? 3.6 : t < 0.74 ? 1.0 : t < 1.05 ? 3.0 : 2.2;
        phase += dt * hz * TAU;
        var tf = t > 0.58 && t < 0.76 ? 0.8 : t > 1.28 ? 0.6 : 0; fold += (tf - fold) * Math.min(1, dt * 9);
        sc = t < 0.2 ? 0.2 : t < 0.32 ? lerp(0.2, 1, eo3(seg(t, 0.2, 0.32))) : t < 1.2 ? 1 : lerp(1, 0.4, ei2(seg(t, 1.2, 1.42)));
        bA = t < 0.2 ? 0 : sat((t - 0.2) / 0.04) * (1 - seg(t, 1.34, 1.43));
        if (t > 0.2 && t < 1.43) { for (i = HN - 1; i > 0; i--) { HX[i] = HX[i - 1]; HY[i] = HY[i - 1]; } HX[0] = px - ch * B * 0.4 * sc; HY[0] = py - shh * B * 0.4 * sc; if (hc === 0) { for (i = 1; i < HN; i++) { HX[i] = HX[0]; HY[i] = HY[0]; } } if (hc < HN) hc++; }
        else if (t >= 1.43 && hc > 0) hc = Math.max(0, hc - 2);
        if (t > 0.21 && t < 1.4) {   /* fire shed from feather tips and the tail */
          var vel = dist / dt;
          acc2 += (120 + Math.min(vel, 3000) * 0.08) * dt; n = acc2 | 0; acc2 -= n;
          for (i = 0; i < n; i++) {
            var src = nft > 0 && rnd() < 0.75 ? (rnd() * nft) | 0 : -1;
            if (src >= 0) W2(FT[src * 2], FT[src * 2 + 1]); else W2(rr(-0.6, -0.3), rr(-0.1, 0.1));
            var wx = FXV, wy = FYV, sp2 = rr(40, 110) * S;
            p = P.add(K_FLAME, wx, wy, -ch * sp2 + rr(-40, 40) * S, -shh * sp2 - rr(20, 80) * S, rr(0.22, 0.45), rr(13, 20) * S * sc, rr(26, 38) * S * sc, i & 3);
            P.phys(p, 2, -160 * S, 240 * S); if (p >= 0) { P.hs[p] = rr(0.15, 0.35); P.a0[p] = 0.6 * bA; }
          }
          acc3 += 45 * dt; n = acc3 | 0; acc3 -= n;
          for (i = 0; i < n; i++) { W2(rr(-0.6, 0.3), rr(-1, 1));
            p = P.add(K_GLOW, FXV, FYV, rr(-80, 80) * S - ch * 60 * S, rr(-140, 20) * S, rr(0.5, 1.0), rr(4, 7) * S, 1.5 * S, rnd() < 0.6 ? T_GOLD : T_FIRE); P.phys(p, 1.2, -50 * S, 380 * S); }
        }
        if (t >= 0.74 && !hitDone) {   /* talon strike */
          hitDone = true; R.hit(0.06, 8 * S, dir); var X = B1[0], Y = Math.min(G.gy, B1[1] + 14 * S);
          for (i = 0; i < 40; i++) { a = -PI / 2 + rr(-1.5, 1.5) + dir * 0.3; v = rr(150, 480) * S;
            p = P.add(K_FLAME, X + rr(-20, 20) * S, Y - rr(0, 24) * S, Math.cos(a) * v, Math.sin(a) * v * 0.8, rr(0.4, 0.8), rr(24, 36) * S, rr(60, 96) * S, i & 3); P.phys(p, 3.2, -200 * S, 200 * S); if (p >= 0) P.hs[p] = rr(0.05, 0.25); }
          for (i = 0; i < 16; i++) { var sd = i % 2 ? 1 : -1;
            p = P.add(K_FLAME, X + sd * rr(0, 30) * S, Y - 6 * S, sd * rr(200, 520) * S, -rr(0, 60) * S, rr(0.35, 0.6), rr(20, 28) * S, rr(46, 64) * S, i & 3); P.phys(p, 3.5, -120 * S, 120 * S); }
          for (i = 0; i < 40; i++) { a = -PI / 2 + rr(-1.4, 1.4); v = rr(300, 1050) * S;
            p = P.add(K_SPARK, X, Y - 10 * S, Math.cos(a) * v, Math.sin(a) * v, rr(0.35, 0.8), rr(1.8, 3) * S, 0.03, i % 4 ? T_GOLD : T_WHITE); P.phys(p, 2, 1100 * S, 0); }
          for (i = 0; i < 10; i++) {
            p = P.add(K_SMOKE, X + rr(-60, 60) * S, Y - rr(10, 50) * S, rr(-60, 60) * S, -rr(40, 120) * S, rr(1.1, 1.7), rr(40, 60) * S, rr(110, 170) * S, i & 3); P.phys(p, 1.4, -30 * S, 140 * S); if (p >= 0) P.a0[p] = 0.45; }
        }
        if (t >= 1.42 && !absorbed) {   /* absorbed into Elsword: a fire aura rises around him */
          absorbed = true;
          for (i = 0; i < 36; i++) { a = rnd() * TAU; var ex2 = ox + Math.cos(a) * 62 * S, ey2 = oy + 50 * S + Math.sin(a) * 16 * S;
            p = P.add(K_FLAME, ex2, ey2, Math.cos(a) * 30 * S, -rr(200, 420) * S, rr(0.35, 0.6), rr(16, 24) * S, rr(30, 46) * S, i & 3); P.phys(p, 2, -100 * S, 200 * S); if (p >= 0) P.hs[p] = 0.2; }
          for (i = 0; i < 36; i++) { a = rnd() * TAU;
            p = P.add(K_GLOW, ox + rr(-50, 50) * S, oy + rr(-60, 60) * S, Math.cos(a) * rr(20, 90) * S, -rr(60, 200) * S, rr(0.6, 1.1), rr(5, 8) * S, 1.5 * S, rnd() < 0.5 ? T_GOLD : T_FIRE); P.phys(p, 1, -40 * S, 300 * S); }
        }
      },
      over: function (ctx, t) {
        var i, q;
        if (t < 0.36) { var gs = 220 * S * eo2(seg(t, 0, 0.24)); glowAt(ctx, sp, T_FIRE, ox, oy, gs, gs, 0.45 * (1 - seg(t, 0.24, 0.36))); }
        if (bA > 0.003) {
          if (hc > 3) {   /* tail streamers from the flight history */
            for (var r = 0; r < 3; r++) {
              ctx.beginPath(); var amp = (8 + r * 6) * S * sc, wd = (r === 1 ? 12 : 7) * S * sc, sgn = r - 1;
              for (i = 0; i < hc; i++) { var f = i / (hc - 1), j = Math.min(hc - 1, i + 1), j0 = Math.max(0, i - 1);
                var tx = HX[j] - HX[j0], ty = HY[j] - HY[j0], tl = Math.sqrt(tx * tx + ty * ty) || 1, nx = -ty / tl, ny = tx / tl;
                var off = Math.sin(i * 0.45 - t * 18 + r * 2.1) * amp * f + sgn * 10 * S * f * sc, w = wd * (1 - f);
                if (i === 0) ctx.moveTo(HX[i] + nx * (off + w), HY[i] + ny * (off + w)); else ctx.lineTo(HX[i] + nx * (off + w), HY[i] + ny * (off + w)); }
              for (i = hc - 1; i >= 0; i--) { var f2 = i / (hc - 1), k = Math.min(hc - 1, i + 1), k0 = Math.max(0, i - 1);
                var ux = HX[k] - HX[k0], uy = HY[k] - HY[k0], ul = Math.sqrt(ux * ux + uy * uy) || 1, mx = -uy / ul, my = ux / ul;
                var off2 = Math.sin(i * 0.45 - t * 18 + r * 2.1) * amp * f2 + sgn * 10 * S * f2 * sc, w2 = wd * (1 - f2);
                ctx.lineTo(HX[i] + mx * (off2 - w2), HY[i] + my * (off2 - w2)); }
              ctx.closePath(); ctx.fillStyle = r === 1 ? '#ff8a2a' : '#ff4a12'; ctx.globalAlpha = 0.42 * bA; ctx.fill();
            }
            ctx.globalAlpha = 1;
          }
          glowAt(ctx, sp, T_FIRE, bx, by, 300 * S * sc, 260 * S * sc, 0.3 * bA);
          /* the bird, symmetric about its flight line */
          ctx.save(); ctx.translate(bx, by); ctx.rotate(head); ctx.scale(B * sc, B * sc);
          var flap = Math.sin(phase), sweep = lerp(0.25 + 0.42 * flap, 1.25, fold), len = 1.4 * (0.82 + 0.18 * Math.cos(phase)) * (1 - 0.15 * fold);
          nft = 0;
          wing(ctx, 1, sweep, len, bA); wing(ctx, -1, sweep, len, bA);
          ctx.beginPath(); ctx.moveTo(-0.45, 0);   /* short tail fan at the body */
          for (i = -2; i <= 2; i++) { var ta2 = PI + i * 0.16 + Math.sin(phase * 0.5 + i) * 0.05; ctx.moveTo(-0.35, 0); ctx.quadraticCurveTo(-0.7, i * 0.08, -0.35 + Math.cos(ta2) * 0.75, Math.sin(ta2) * 0.75); }
          ctx.lineCap = 'round'; ctx.strokeStyle = '#ff7a26'; ctx.globalAlpha = 0.6 * bA; ctx.lineWidth = 0.07; ctx.stroke();
          ctx.beginPath(); ctx.ellipse(-0.02, 0, 0.56, 0.16, 0, 0, TAU); ctx.fillStyle = '#ff7a22'; ctx.globalAlpha = 0.6 * bA; ctx.fill();
          ctx.beginPath(); ctx.ellipse(0.08, 0, 0.38, 0.08, 0, 0, TAU); ctx.fillStyle = '#ffe2a0'; ctx.globalAlpha = 0.75 * bA; ctx.fill();
          ctx.beginPath(); ctx.arc(0.6, 0, 0.12, 0, TAU); ctx.fillStyle = '#ffd890'; ctx.globalAlpha = 0.85 * bA; ctx.fill();
          ctx.beginPath(); ctx.moveTo(0.7, -0.05); ctx.lineTo(0.9, 0); ctx.lineTo(0.7, 0.05); ctx.closePath(); ctx.fillStyle = '#fff4d8'; ctx.fill();
          ctx.beginPath();
          for (i = -1; i <= 1; i += 2) { ctx.moveTo(0.58, i * 0.08); ctx.quadraticCurveTo(0.4, i * 0.24, 0.12 + Math.sin(phase + i) * 0.03, i * 0.3); ctx.moveTo(0.56, i * 0.04); ctx.quadraticCurveTo(0.34, i * 0.14, 0.05, i * 0.18); }
          ctx.strokeStyle = '#ffb04a'; ctx.globalAlpha = 0.75 * bA; ctx.lineWidth = 0.05; ctx.stroke();
          ctx.restore(); ctx.globalAlpha = 1;
          glowAt(ctx, sp, T_GOLD, bx + ch * B * 0.25 * sc, by + shh * B * 0.25 * sc, 60 * S * sc, 60 * S * sc, 0.6 * bA);
        }
        if (t >= 0.74) {   /* talon strike: flash and ground ring */
          q = seg(t, 0.74, 1.2); var Y = Math.min(G.gy, B1[1] + 14 * S);
          glowAt(ctx, sp, T_FIRE, B1[0], Y - 20 * S, 260 * S, 190 * S, 0.45 * (1 - seg(t, 0.74, 0.95)));
          glowAt(ctx, sp, T_WHITE, B1[0], Y - 14 * S, 110 * S, 60 * S, 0.4 * (1 - seg(t, 0.74, 0.86)));
          ringE(ctx, B1[0], Y, 230 * S * eo3(q), 230 * S * eo3(q) * 0.2, 5 * S * (1 - q) + 1, '#ff7a2a', 0.75 * (1 - q));
        }
        if (t >= 1.42) {   /* buff: aura flare at Elsword */
          q = seg(t, 1.42, 1.85);
          glowAt(ctx, sp, T_FIRE, ox, oy, 260 * S, 300 * S, 0.38 * (1 - q));
          var rx = 70 * S + 90 * S * eo3(q); ringE(ctx, ox, oy + 55 * S, rx, rx * 0.26, 4 * S * (1 - q) + 1, '#ffb040', 0.8 * (1 - q));
        }
      }
    };
  }

  /* ================================================================== SPLASH EXPLOSION
     Rune Slayer: carve a large rune in front, then it explodes (two hits: Rune Carve, Rune Explosion).
     The rune is slashed on with a hot cutting head, charges with fire licking its rim, compresses, then
     detonates: shattering ring fragments, white core, fireball with flame jets, shock rings, sparks, smoke. */
  function splash(R, G) {
    var S = G.S, P = R.P, sp = R.sp, dir = G.dir;
    var CX = clamp(G.ox + dir * clamp(G.r.width * 0.3, 130 * S, 240 * S), 120 * S, G.vw - 120 * S), CY = clamp(G.oy - 10 * S, 140 * S, G.vh - 140 * S);
    var RAD = 118 * S, SX = 0.74, det = 0.7, hitDone = false, carved = false, acc = 0, acc2 = 0, acc3 = 0, pops = 0;
    var NF = 22, FA0 = new Float32Array(NF), FA1 = new Float32Array(NF), FV = new Float32Array(NF), FS = new Float32Array(NF), FR = new Float32Array(NF);
    for (var i0 = 0; i0 < NF; i0++) { var outer = i0 < 14, cnt = outer ? 14 : 8, ii = outer ? i0 : i0 - 14, w0 = TAU / cnt;
      FA0[i0] = ii * w0 + rr(0, 0.1); FA1[i0] = (ii + 1) * w0 - rr(0.05, 0.2); FV[i0] = rr(300, 700) * S; FS[i0] = rr(-5, 5); FR[i0] = outer ? RAD : RAD * 0.7; }
    function rot(t) { return t * 0.9 * dir; }
    function burst(x, y, n, big) {
      var i, a, v, p;
      for (i = 0; i < n; i++) { a = rnd() * TAU; v = rr(80, 560) * S * big;
        p = P.add(K_FLAME, x + Math.cos(a) * rr(0, 20) * S, y + Math.sin(a) * rr(0, 20) * S, Math.cos(a) * v, Math.sin(a) * v, rr(0.45, 0.95), rr(28, 44) * S * big, rr(70, 115) * S * big, i % 5 ? (i & 3) : 4 + (i & 3));
        P.phys(p, 3.4, -150 * S, 170 * S); if (p >= 0) { P.hs[p] = rr(0.05, 0.3); P.a0[p] = 0.6; } }
    }
    return {
      dur: 1.85, bloom: [0.34, 0.65],
      update: function (t, dt) {
        var i, n, p, a, v;
        if (dt <= 0) return;
        /* carving head: hot sparks thrown off where the rune is being cut */
        if (t > 0.05 && t < 0.5) {
          var pr = seg(t, 0.05, 0.5), ang = -PI / 2 + sat(pr / 0.35) * TAU;
          setTF(CX, CY, SX, 1, rot(t)); var hx = tfx(Math.cos(ang) * RAD, Math.sin(ang) * RAD), hy = tfy(Math.cos(ang) * RAD, Math.sin(ang) * RAD);
          acc += 150 * dt; n = acc | 0; acc -= n;
          for (i = 0; i < n; i++) { a = rnd() * TAU; v = rr(120, 420) * S;
            p = P.add(K_SPARK, hx, hy, Math.cos(a) * v, Math.sin(a) * v, rr(0.18, 0.4), rr(1.6, 2.6) * S, 0.03, rnd() < 0.5 ? T_MAGENTA : T_WHITE); P.phys(p, 3, 500 * S, 0); }
        }
        if (t > 0.5 && !carved) { carved = true;   /* Rune Carve hit: a small pulse */
          for (i = 0; i < 24; i++) { a = rnd() * TAU; p = P.add(K_GLOW, CX + Math.cos(a) * RAD * SX, CY + Math.sin(a) * RAD, Math.cos(a) * 90 * S, Math.sin(a) * 90 * S, rr(0.3, 0.5), rr(6, 10) * S, 2 * S, T_MAGENTA); P.phys(p, 2, 0, 200 * S); } }
        /* charge: fire licks the rim, motes spiral in */
        if (t > 0.4 && t < det) {
          acc2 += 170 * dt; n = acc2 | 0; acc2 -= n;
          for (i = 0; i < n; i++) { a = rnd() * TAU; setTF(CX, CY, SX, 1, 0);
            var rx = tfx(Math.cos(a) * RAD, Math.sin(a) * RAD), ry = tfy(Math.cos(a) * RAD, Math.sin(a) * RAD);
            if (i % 2) { p = P.add(K_FLAME, rx, ry, rr(-20, 20) * S, -rr(60, 160) * S, rr(0.2, 0.36), rr(14, 22) * S, rr(26, 36) * S, rnd() < 0.5 ? (i & 3) : 4 + (i & 3)); P.phys(p, 2, -120 * S, 160 * S); P.hs[p] = 0.15; }
            else { p = P.add(K_GLOW, CX + Math.cos(a) * RAD * 1.5, CY + Math.sin(a) * RAD * 1.5, -Math.cos(a) * RAD * 4.4 - Math.sin(a) * 120 * S, -Math.sin(a) * RAD * 4.4 + Math.cos(a) * 120 * S, 0.3, rr(5, 8) * S, 2 * S, rnd() < 0.5 ? T_WHITE : T_MAGENTA); }
          }
        }
        if (t >= det && !hitDone) {
          hitDone = true; R.hit(0.085, 13 * S, dir);
          burst(CX, CY, 64, 1);
          for (var ray = 0; ray < 9; ray++) { var ra = ray * TAU / 9 + rr(-0.15, 0.15);   /* flame jets: a star-shaped first instant */
            for (i = 0; i < 6; i++) { v = (520 + i * 150) * S;
              p = P.add(K_FLAME, CX, CY, Math.cos(ra) * v, Math.sin(ra) * v, rr(0.3, 0.5), (30 - i * 3) * S, (58 - i * 5) * S, i & 3); P.phys(p, 5, 0, 60 * S); if (p >= 0) { P.hs[p] = 0.1 + i * 0.03; P.a0[p] = 0.65; } } }
          for (i = 0; i < 70; i++) { a = rnd() * TAU; v = rr(400, 1500) * S;
            p = P.add(K_SPARK, CX, CY, Math.cos(a) * v, Math.sin(a) * v, rr(0.4, 0.95), rr(2, 3.6) * S, 0.026, i % 5 ? T_GOLD : (i % 2 ? T_WHITE : T_MAGENTA)); P.phys(p, 1.9, 900 * S, 0); }
          for (i = 0; i < 30; i++) { a = rnd() * TAU; v = rr(250, 700) * S;
            p = P.add(K_SHARD, CX + Math.cos(a) * RAD * 0.6, CY + Math.sin(a) * RAD * 0.6, Math.cos(a) * v, Math.sin(a) * v, rr(0.5, 0.9), rr(9, 18) * S, 0, i % 2 ? T_MAGENTA : T_VIOLET); P.phys(p, 2.4, 500 * S, 0); P.vr[p] = rr(-18, 18); P.hs[p] = rnd(); }
          for (i = 0; i < 40; i++) { a = rnd() * TAU; v = rr(60, 300) * S;
            p = P.add(K_GLOW, CX + Math.cos(a) * 30 * S, CY + Math.sin(a) * 30 * S, Math.cos(a) * v, Math.sin(a) * v - 60 * S, rr(0.8, 1.4), rr(5, 9) * S, 1.5 * S, i % 3 ? T_FIRE : T_MAGENTA); P.phys(p, 1.6, -60 * S, 380 * S); }
        }
        if (hitDone && t > det + 0.06 && t < det + 0.4) {   /* smoke billows in behind the fireball */
          acc3 += 70 * dt; n = acc3 | 0; acc3 -= n;
          for (i = 0; i < n; i++) { a = rnd() * TAU; v = rr(60, 200) * S;
            p = P.add(K_SMOKE, CX + Math.cos(a) * rr(20, 80) * S, CY + Math.sin(a) * rr(20, 70) * S, Math.cos(a) * v, Math.sin(a) * v * 0.7 - 70 * S, rr(1.0, 1.5), rr(50, 80) * S, rr(150, 230) * S, i & 3);
            P.phys(p, 1.6, -40 * S, 150 * S); P.a0[p] = 0.55; }
        }
        if (hitDone && pops === 0 && t > det + 0.12) { pops = 1; burst(CX + dir * 70 * S, CY - 40 * S, 16, 0.55); }
        if (hitDone && pops === 1 && t > det + 0.2) { pops = 2; burst(CX - dir * 40 * S, CY + 50 * S, 14, 0.5); }
      },
      under: function (ctx, t) {
        if (t >= det) { var q = seg(t, det, det + 0.4), r = 360 * S * eo3(q);
          if (q < 1) { ctx.beginPath(); ctx.arc(CX, CY, Math.max(1, r * 0.9), 0, TAU); ctx.strokeStyle = 'rgba(14,6,10,1)'; ctx.globalAlpha = 0.3 * (1 - q); ctx.lineWidth = 22 * S * (1 - q) + 2; ctx.stroke(); ctx.globalAlpha = 1; } }
      },
      over: function (ctx, t) {
        var q, i;
        if (t < det + 0.02) {
          var pr = seg(t, 0.05, 0.5), ch2 = seg(t, 0.5, det), pulse = 1 + 0.06 * Math.sin(t * 60) * ch2, squash = 1 - 0.07 * ei2(ch2);
          var rr2 = RAD * pulse * squash;
          glowAt(ctx, sp, T_MAGENTA, CX, CY, rr2 * 2.6 * SX, rr2 * 2.6, 0.25 + 0.35 * ch2);
          runeCircle(ctx, sp, CX, CY, rr2, SX, 1, rot(t), pr, 0.85 + 0.15 * ch2, '#d050ff', (1.7 + 0.8 * ch2) * S, 2);
          if (pr > 0 && pr < 1) { var ang = -PI / 2 + sat(pr / 0.35) * TAU; setTF(CX, CY, SX, 1, rot(t));
            if (pr < 0.35) glowAt(ctx, sp, T_WHITE, tfx(Math.cos(ang) * RAD, Math.sin(ang) * RAD), tfy(Math.cos(ang) * RAD, Math.sin(ang) * RAD), 44 * S, 44 * S, 1); }
          /* charging core */
          glowAt(ctx, sp, T_FIRE, CX, CY, 170 * S * ch2, 170 * S * ch2, 0.7 * ch2);
          glowAt(ctx, sp, T_WHITE, CX, CY, 70 * S * ch2, 70 * S * ch2, 0.8 * ch2);
        }
        if (t >= det) {
          q = t - det;
          /* shattered ring fragments flying out and spinning */
          var fq = seg(q, 0, 0.5);
          if (fq < 1) {
            var rt = rot(det); ctx.beginPath();
            for (i = 0; i < NF; i++) {
              var a0 = FA0[i], a1 = FA1[i], am = (a0 + a1) / 2, rad = FR[i], k = 6, dd = FV[i] / k * (1 - Math.exp(-k * q)), spn = FS[i] * q;
              var mx = Math.cos(am) * rad, my = Math.sin(am) * rad, ofx = Math.cos(am) * dd, ofy = Math.sin(am) * dd, cs = Math.cos(spn), sn = Math.sin(spn);
              setTF(CX, CY, SX, 1, rt);
              for (var s = 0; s <= 6; s++) { var aa = a0 + (a1 - a0) * s / 6, lx = Math.cos(aa) * rad - mx, ly = Math.sin(aa) * rad - my;
                var wx = mx + lx * cs - ly * sn + ofx, wy = my + lx * sn + ly * cs + ofy;
                if (s === 0) ctx.moveTo(tfx(wx, wy), tfy(wx, wy)); else ctx.lineTo(tfx(wx, wy), tfy(wx, wy)); }
            }
            ctx.lineCap = 'round'; ctx.strokeStyle = '#d050ff'; ctx.globalAlpha = 0.6 * (1 - fq); ctx.lineWidth = 6 * S; ctx.stroke();
            ctx.strokeStyle = '#fff'; ctx.globalAlpha = 1 - fq; ctx.lineWidth = 1.8 * S; ctx.stroke(); ctx.globalAlpha = 1;
          }
          /* core flash (local, short) and the fireball heart */
          glowAt(ctx, sp, T_WHITE, CX, CY, 240 * S * (0.5 + 0.5 * eo3(q / 0.1)), 240 * S * (0.5 + 0.5 * eo3(q / 0.1)), 0.5 * (1 - seg(q, 0, 0.16)));
          glowAt(ctx, sp, T_FIRE, CX, CY, 420 * S * (0.6 + 0.4 * eo2(q / 0.3)), 380 * S * (0.6 + 0.4 * eo2(q / 0.3)), 0.42 * (1 - seg(q, 0.05, 0.7)));
          glowAt(ctx, sp, T_MAGENTA, CX, CY, 360 * S, 360 * S, 0.25 * (1 - seg(q, 0, 0.5)));
          /* shock rings */
          var k1 = seg(q, 0, 0.38); ringE(ctx, CX, CY, 380 * S * eo3(k1), 380 * S * eo3(k1), 7 * S * (1 - k1) + 1, '#ff9a40', 0.8 * (1 - k1));
          var k2 = seg(q, 0.07, 0.5); if (k2 > 0) ringE(ctx, CX, CY, 270 * S * eo3(k2) * SX, 270 * S * eo3(k2), 5 * S * (1 - k2) + 1, '#c050ff', 0.75 * (1 - k2));
        }
      }
    };
  }

  FX._magicSprites = sprites;
  FX.register('luna', function (opts) { return run(opts, luna, 101); });
  FX.register('phoenix', function (opts) { return run(opts, phoenix, 202); });
  FX.register('splash', function (opts) { return run(opts, splash, 303); });
})();

  });

  /* ======================= spirit-gl: field ======================= */
  load(['field'], function () {
/* skillfx-spirit.js: ARTILLERY and SPIRIT skill effects (shelling, field, tiger, wrath, eun).
   WebGL2: every element of an effect is one GPU instance (glow, spark streak, noise smoke, noise fireball,
   shockwave ring, light beam, tech field, foxfire flame, claw crescent, lotus petal, flare, debris).
   Motion is analytic in the vertex shader (velocity, linear drag, gravity), so a frame costs one instanced
   draw per effect plus a small HDR bloom chain; nothing is allocated per frame.
   A minimal Canvas2D fallback draws the same instances as soft additive sprites. */
(function () {
  'use strict';
  var SFX = window.SkillFX = window.SkillFX || { _r: {}, register: function (name, fn) { this._r[name] = fn; },
    play: function (name, opts) { var f = this._r[name]; if (!f || opts.reduced) return Promise.resolve(); try { return Promise.resolve(f(opts)).catch(function () {}); } catch (e) { return Promise.resolve(); } } };
  /* debug clock for the demo and tests: scale slows time, hold (ms) freezes every running effect at that time */
  var CLK = window.__fxSpirit = window.__fxSpirit || { scale: 1, hold: null };
  CLK.info = function () { return { gl: !!(G && G.ok), half: !!(G && G.half), size: G ? [G.w, G.h] : null, err: CLK.err || null }; };

  /* ------------------------------------------------------------ shaders ------------------------------------------------------------ */
  var VS = '#version 300 es\nprecision highp float;\n' +
    'layout(location=0) in vec2 aC; layout(location=1) in vec4 iA; layout(location=2) in vec4 iB; layout(location=3) in vec4 iC; layout(location=4) in vec4 iD; layout(location=5) in vec4 iE;\n' +
    'uniform float uT; uniform vec2 uRes;\n' +
    'out vec2 vUV; out vec4 vCol; out vec4 vP; flat out int vK;\n' +
    'void main(){\n' +
    ' float age = uT - iB.x; float u = age / iB.y; vK = int(iD.x + 0.5);\n' +
    ' if (u < 0.0 || u > 1.0) { gl_Position = vec4(0.0, 0.0, 2.0, 1.0); vUV = vec2(0.0); vCol = vec4(0.0); vP = vec4(0.0); return; }\n' +
    ' vec2 g = vec2(0.0, iD.z); float k = iD.y; vec2 p; vec2 v;\n' +
    ' if (k < 0.001) { p = iA.xy + iA.zw * age + 0.5 * g * age * age; v = iA.zw + g * age; }\n' +
    ' else { vec2 vt = g / k; float e = exp(-k * age); p = iA.xy + vt * age + (iA.zw - vt) * (1.0 - e) / k; v = vt + (iA.zw - vt) * e; }\n' +
    ' float eu = 1.0 - pow(1.0 - u, 3.0); float s = mix(iB.z, iB.w, eu);\n' +
    ' float ang = iE.x; vec2 hs = vec2(s, s * iE.z); float back = 0.0;\n' +
    ' if (iE.y > 0.0) { float sp = length(v); if (sp > 0.001) ang = atan(v.y, v.x); hs.x = s + sp * iE.y; back = hs.x - s; }\n' +
    ' vec2 cs = vec2(cos(ang), sin(ang)); vec2 l = aC * hs; l.x -= back;\n' +
    ' vec2 w = p + vec2(l.x * cs.x - l.y * cs.y, l.x * cs.y + l.y * cs.x);\n' +
    ' gl_Position = vec4(w.x / uRes.x * 2.0 - 1.0, 1.0 - w.y / uRes.y * 2.0, 0.0, 1.0);\n' +
    ' vUV = aC; vCol = iC; vP = vec4(u, age, iD.w, iE.w);\n' +
    '}';

  var FS = '#version 300 es\nprecision highp float;\n' +
    'in vec2 vUV; in vec4 vCol; in vec4 vP; flat in int vK; out vec4 o;\n' +
    'float h31(vec3 p){ p = fract(p * vec3(.1031, .1030, .0973)); p += dot(p, p.yxz + 33.33); return fract((p.x + p.y) * p.z); }\n' +
    'float vn(vec3 x){ vec3 i = floor(x); vec3 f = fract(x); f = f * f * (3.0 - 2.0 * f);\n' +
    ' return mix(mix(mix(h31(i), h31(i + vec3(1,0,0)), f.x), mix(h31(i + vec3(0,1,0)), h31(i + vec3(1,1,0)), f.x), f.y),\n' +
    '            mix(mix(h31(i + vec3(0,0,1)), h31(i + vec3(1,0,1)), f.x), mix(h31(i + vec3(0,1,1)), h31(i + vec3(1,1,1)), f.x), f.y), f.z); }\n' +
    'float fbm4(vec3 p){ float s = 0.0, a = 0.5; for (int i = 0; i < 4; i++) { s += a * vn(p); p = p * 2.03 + vec3(3.1, 1.7, 5.3); a *= 0.5; } return s / 0.9375; }\n' +
    'float fbm3(vec3 p){ float s = 0.0, a = 0.5; for (int i = 0; i < 3; i++) { s += a * vn(p); p = p * 2.03 + vec3(3.1, 1.7, 5.3); a *= 0.5; } return s / 0.875; }\n' +
    /* white > yellow > orange > red > dark: blackbody-like ramp, HDR at the top */
    'vec3 fire(float t){ vec3 c = mix(vec3(0.0), vec3(0.45, 0.05, 0.015), smoothstep(0.04, 0.25, t));\n' +
    ' c = mix(c, vec3(1.0, 0.32, 0.05), smoothstep(0.22, 0.5, t)); c = mix(c, vec3(1.0, 0.72, 0.22), smoothstep(0.48, 0.78, t));\n' +
    ' c = mix(c, vec3(1.25, 1.15, 0.95), smoothstep(0.78, 1.15, t)); return c * (0.35 + 1.1 * t); }\n' +
    'float hexEdge(vec2 p){ const vec2 s = vec2(1.0, 1.7320508); vec4 hc = floor(vec4(p, p - vec2(0.5, 1.0)) / s.xyxy) + 0.5;\n' +
    ' vec4 h = vec4(p - hc.xy * s, p - (hc.zw + 0.5) * s); vec2 q = dot(h.xy, h.xy) < dot(h.zw, h.zw) ? h.xy : h.zw; q = abs(q); return 0.5 - max(dot(q, s * 0.5), q.x); }\n' +
    'void main(){\n' +
    ' vec2 uv = vUV; float u = vP.x, age = vP.y, sd = vP.z, ex = vP.w; vec3 c = vCol.rgb; float I = vCol.a; float r = length(uv);\n' +
    ' vec3 col = vec3(0.0); float a = 0.0; o = vec4(0.0);\n' +
    /* early out of the quad corners for the round kinds: saves the noise on about a fifth of every quad */
    ' if (r > 1.0 && (vK == 0 || vK == 2 || vK == 3 || vK == 4 || vK == 6)) return;\n' +
    ' if (vK == 0) {\n' + /* GLOW: soft gaussian with a white-hot core; ex = fade-in fraction */
    '  float env = (ex > 0.0 ? smoothstep(0.0, ex, u) : 1.0) * pow(1.0 - u, 1.6);\n' +
    '  float g = exp(-r * r * 6.0), core = exp(-r * r * 42.0);\n' +
    '  col = (c * g + vec3(1.0) * core * 0.7) * I * env * smoothstep(1.0, 0.85, r);\n' +
    ' } else if (vK == 1) {\n' + /* SPARK: velocity-stretched streak, thin tail, hot head cooling to colour */
    '  float t = (uv.x + 1.0) * 0.5; float w = mix(0.18, 1.0, t * t);\n' +
    '  float ac = exp(-pow(uv.y / w, 2.0) * 4.0); float al = smoothstep(0.0, 0.75, t) * smoothstep(1.0, 0.88, t);\n' +
    '  vec3 hot = mix(vec3(1.0, 0.96, 0.88), c, smoothstep(0.0, 0.65, u));\n' +
    '  col = (hot * ac + vec3(1.0) * pow(ac, 6.0) * 0.8 * (1.0 - u)) * al * I * (1.0 - u * u);\n' +
    ' } else if (vK == 2) {\n' + /* SMOKE: fbm-eroded puff, lit from above, underlit by the fire while young; ex = fire underlight */
    '  float n = fbm3(vec3(uv * 1.7 + sd * 13.0, age * 0.7 + sd * 7.0));\n' +
    '  float n2 = vn(vec3(uv * 5.0 + sd * 3.0, age * 1.3));\n' +
    '  float dens = clamp((1.0 - r) * 1.7 + (n - 0.55) * 2.4 + (n2 - 0.5) * 0.35, 0.0, 1.0) * smoothstep(1.0, 0.7, r);\n' +
    '  float env = smoothstep(0.0, 0.12, u) * pow(1.0 - u, 1.25);\n' +
    '  a = dens * I * env;\n' +
    '  float lit = 0.7 + 0.6 * (n - 0.5) - uv.y * 0.25;\n' +
    '  col = c * lit * a + vec3(1.0, 0.42, 0.1) * ex * dens * pow(1.0 - u, 3.5) * (0.4 + 0.6 * (uv.y * 0.5 + 0.5)) * env * 0.9;\n' +
    ' } else if (vK == 3) {\n' + /* FIREBALL: turbulent billowing ball, temperature ramp, cools into dark smoke */
    '  vec2 wp = uv * 2.1 + sd * 17.0; float w0 = vn(vec3(wp * 0.8, age * 1.5 + sd)); wp += (w0 - 0.5) * 1.4;\n' +
    '  float n = fbm4(vec3(wp, age * 2.4 + sd * 3.0 - r * 1.6));\n' +
    '  float ball = clamp(1.0 - r * 1.15 + (n - 0.5) * 1.6, 0.0, 1.0) * smoothstep(1.0, 0.8, r);\n' +
    '  float heat = pow(ball, 1.3) * pow(1.0 - u, 1.6) * 1.55 * (0.35 + 1.1 * n) * (ex > 0.0 ? ex : 1.0);\n' +
    '  float sm = smoothstep(0.08, 0.45, ball) * smoothstep(0.2, 0.75, u) * (1.0 - smoothstep(0.78, 1.0, u)) * 0.85;\n' +
    '  a = sm * (1.0 - clamp(heat * 1.4, 0.0, 1.0));\n' +
    '  vec3 tint = mix(vec3(1.0), c, 0.35);\n' +
    '  col = fire(heat) * tint * I * (1.0 - smoothstep(0.85, 1.0, u)) + vec3(0.085, 0.07, 0.065) * a;\n' +
    ' } else if (vK == 4) {\n' + /* RING: shockwave, sharp bright leading edge, soft trailing interior, broken by noise */
    '  float R0 = 0.84; float d = r - R0; float th = mix(0.24, 0.07, u);\n' +
    '  float edge = d > 0.0 ? exp(-d * d * 900.0) : exp(-d * d / (th * th));\n' +
    '  float n = vn(vec3(uv / max(r, 0.001) * 3.0, sd * 9.0 + age * 3.0));\n' +
    '  edge *= 0.5 + 0.9 * n;\n' +
    '  float lead = exp(-d * d * 2200.0); float fill = 0.1 * smoothstep(R0, 0.0, r) * (1.0 - u);\n' +
    '  col = (c * (edge + fill) + vec3(1.0) * lead * 0.9 * (1.0 - u)) * I * pow(1.0 - u, 1.4);\n' +
    ' } else if (vK == 5) {\n' + /* BEAM: light pillar / spear of light, grows from the back (x=-1) to a pointed head; ex = grow fraction */
    '  float gr = ex > 0.0 ? clamp(u / ex, 0.0, 1.0) : 1.0; gr = 1.0 - pow(1.0 - gr, 3.0);\n' +
    '  float head = -1.0 + 2.0 * gr; float x = uv.x;\n' +
    '  float fu = smoothstep(max(ex, 0.0), 1.0, u);\n' +
    '  float tipw = mix(1.0, 0.1, smoothstep(head - 0.28, head, x));\n' +
    '  float y = uv.y / max((1.0 - 0.75 * fu) * tipw, 0.02);\n' +
    '  float al = smoothstep(-1.0, -0.75, x) * smoothstep(head + 0.02, head - 0.05, x);\n' +
    '  float n = vn(vec3(x * 5.0 - age * 10.0, y * 1.5, sd * 11.0));\n' +
    '  float core = exp(-y * y * 30.0), body = exp(-y * y * 4.0) * (0.5 + 0.8 * n);\n' +
    '  float hb = 1.0 + 1.8 * exp(-pow((x - head) * 7.0, 2.0));\n' +
    '  col = (c * body + vec3(1.0) * core * 1.3) * al * (1.0 - fu) * I * hb;\n' +
    ' } else if (vK == 6) {\n' + /* FIELD: tech field on the ground, unrolls from the centre: hex grid, rings, ticks, radar sweep */
    '  float rev = 1.0 - pow(1.0 - clamp(u / 0.26, 0.0, 1.0), 3.0); float env = 1.0 - smoothstep(0.72, 1.0, u);\n' +
    '  float ins = smoothstep(rev + 0.01, rev - 0.03, r);\n' +
    '  vec2 q = uv * 7.0; float he = hexEdge(q);\n' +
    '  float hl = smoothstep(0.08, 0.0, he) * (0.25 + 0.75 * vn(vec3(q * 0.6, age * 2.0 + sd * 5.0)));\n' +
    '  float cell = step(0.86, vn(vec3(q * 1.3, floor(age * 7.0)))) * smoothstep(0.1, 0.3, he) * 0.35;\n' +
    '  float rings = exp(-pow((r - 0.965) * 60.0, 2.0)) * 1.6 + exp(-pow((r - 0.9) * 120.0, 2.0)) * 0.7 + exp(-pow((r - 0.6) * 80.0, 2.0)) * 0.8 + exp(-pow((r - 0.28) * 70.0, 2.0)) * 0.7;\n' +
    '  float an = atan(uv.y, uv.x);\n' +
    '  float ticks = step(0.55, fract(an * 36.0 / 6.2831853 + age * 0.9)) * smoothstep(0.76, 0.78, r) * smoothstep(0.84, 0.82, r);\n' +
    '  float ticks2 = step(0.7, fract(an * 8.0 / 6.2831853 - age * 0.35)) * smoothstep(0.4, 0.42, r) * smoothstep(0.47, 0.45, r);\n' +
    '  float sw = pow(fract(an / 6.2831853 - age * 0.9), 8.0) * smoothstep(0.98, 0.1, r) * 0.7;\n' +
    '  float front = exp(-pow((r - rev) * 26.0, 2.0)) * (1.0 - smoothstep(0.22, 0.4, u)) * 1.3;\n' +
    '  float fill = 0.16 * (1.0 - r * 0.5) + 0.25 * exp(-r * r * 9.0);\n' +
    '  float v = (hl * 0.55 + cell + rings + ticks * 0.8 + ticks2 * 0.7 + sw + fill) * ins + front;\n' +
    '  col = (c * v + vec3(1.0) * (rings * 0.35 + front * 0.45) * ins) * I * env;\n' +
    ' } else if (vK == 7) {\n' + /* FLAME (foxfire): teardrop flame along +x with noise tongues scrolling to the tip */
    '  float n = fbm3(vec3(uv.x * 2.2 - age * 4.0, uv.y * 2.6, sd * 10.0));\n' +
    '  float t = clamp((uv.x + 0.5) / 1.5, 0.0, 1.0);\n' +
    '  float yy = uv.y + (n - 0.5) * 0.9 * t;\n' +
    '  float w = uv.x < -0.5 ? sqrt(max(0.0, 0.25 - (uv.x + 0.5) * (uv.x + 0.5))) : 0.5 * (1.0 - t) * (1.0 - 0.25 * t);\n' +
    '  float d = abs(yy) / max(w, 0.001);\n' +
    '  float body = smoothstep(1.05, 0.35, d + (n - 0.5) * 0.7) * step(-1.0, uv.x) * smoothstep(1.0, 0.9, uv.x);\n' +
    '  float core = smoothstep(0.62, 0.0, length(vec2((uv.x + 0.42) * 1.1, yy * 2.1)));\n' +
    '  float env = smoothstep(0.0, 0.14, u) * (1.0 - smoothstep(0.62, 1.0, u)) * (0.85 + 0.15 * sin(age * 31.0 + sd * 40.0));\n' +
    '  vec3 deep = c * vec3(0.62, 0.45, 1.0);\n' +
    '  col = (mix(deep, c, body) * body * 1.1 + vec3(1.0) * core * 1.5) * I * env;\n' +
    ' } else if (vK == 8) {\n' + /* CRESCENT claw rake: bowed tapered stroke that draws on fast and erases from the back; ex = bow */
    '  float x = uv.x;\n' +
    '  float head = -1.0 + 2.25 * (1.0 - pow(1.0 - clamp(u / 0.2, 0.0, 1.0), 3.0));\n' +
    '  float tail = -1.05 + 2.25 * smoothstep(0.28, 1.0, u);\n' +
    '  float cy = ex * (1.0 - x * x); float th = 0.2 * pow(max(1.0 - x * x, 0.0), 0.8) + 0.01;\n' +
    '  float dy = uv.y - cy;\n' +
    '  float n = vn(vec3(x * 7.0 - age * 14.0, dy * 5.0, sd * 13.0));\n' +
    '  float core = exp(-pow(dy / (th * 0.3), 2.0)); float body = exp(-pow(dy / th, 2.0)) * (0.55 + 0.7 * n);\n' +
    '  float glow = exp(-pow(dy / (th * 2.4), 2.0)) * 0.18;\n' +
    '  float vis = smoothstep(tail, tail + 0.25, x) * smoothstep(head, head - 0.06, x);\n' +
    '  float hb = 1.0 + 2.0 * exp(-pow((x - head) * 5.0, 2.0));\n' +
    '  col = (c * (body + glow) + vec3(1.0) * core * 0.9) * vis * hb * I * (1.0 - smoothstep(0.8, 1.0, u));\n' +
    ' } else if (vK == 9) {\n' + /* PETAL: a lotus petal outline written on by the spear tip, then filled; ex = draw fraction */
    '  float t = (uv.x + 1.0) * 0.5;\n' +
    '  float w = 0.88 * pow(max(sin(3.14159 * t), 0.0), 0.8) * (1.0 - 0.3 * t);\n' +
    '  float d = abs(uv.y) - w;\n' +
    '  float pr = clamp(u / max(ex, 0.01), 0.0, 1.0); pr = 1.0 - pow(1.0 - pr, 2.0);\n' +
    '  float drawn = smoothstep(pr * 1.04, pr * 1.04 - 0.04, t);\n' +
    '  float line = exp(-d * d * 300.0) * drawn;\n' +
    '  float fl = smoothstep(0.03, -0.2, d) * smoothstep(0.55, 1.0, pr) * (0.35 + 0.65 * t);\n' +
    '  float vein = exp(-uv.y * uv.y * 260.0) * smoothstep(0.05, 0.4, t) * drawn * 0.5;\n' +
    '  float tip = exp(-pow((t - pr) * 9.0, 2.0)) * exp(-d * d * 120.0) * (1.0 - step(0.999, pr)) * 2.5;\n' +
    '  float env = 1.0 - smoothstep(0.7, 1.0, u);\n' +
    '  col = (c * (line * 1.3 + fl * 0.3 + vein) + vec3(1.0) * (line * 0.45 + tip)) * I * env;\n' +
    ' } else if (vK == 10) {\n' + /* FLARE: short local impact flash with an anamorphic streak */
    '  float env = pow(1.0 - u, 2.4);\n' +
    '  float g = exp(-r * r * 9.0) * 1.5; float hz = exp(-abs(uv.y) * 20.0) * exp(-abs(uv.x) * 2.4);\n' +
    '  float vt = exp(-abs(uv.x) * 26.0) * exp(-abs(uv.y) * 4.0) * 0.45;\n' +
    '  col = (mix(c, vec3(1.0), 0.55) * (g + hz) + c * vt) * I * env;\n' +
    ' } else if (vK == 12) {\n' + /* TAIL: a fluffy fox-fire tail, base at x=-1, curving by ex, grows out, edges torn by flowing noise */
    '  float x = (uv.x + 1.0) * 0.5;\n' +
    '  float gr = 1.0 - pow(1.0 - clamp(u / 0.28, 0.0, 1.0), 3.0);\n' +
    '  float sway = sin(age * 3.2 + sd * 6.28) * 0.07;\n' +
    '  float yc = (ex + sway) * x * x;\n' +
    '  if (abs(uv.y - yc) > 0.34 * 1.9 + 0.05) return;\n' +
    '  float n = fbm3(vec3(x * 5.0 - age * 3.0, uv.y * 3.2, sd * 7.0));\n' +
    '  float w = 0.34 * pow(max(sin(3.14159 * pow(x, 0.7)), 0.0), 0.7) * (0.15 + 0.85 * smoothstep(0.0, 0.3, x));\n' +
    '  float d = abs(uv.y - yc) / max(w, 0.001) + (n - 0.5) * 0.8;\n' +
    '  float cut = smoothstep(gr + 0.02, gr - 0.14, x);\n' +
    '  float body = smoothstep(1.0, 0.55, d) * cut;\n' +
    '  float core = smoothstep(0.5, -0.2, d) * cut;\n' +
    '  float wisp = pow(n, 3.0) * smoothstep(1.5, 0.9, d) * cut * 0.8;\n' +
    '  float tipw = smoothstep(0.6, 0.95, x);\n' +
    '  float env = smoothstep(0.0, 0.05, u) * (1.0 - smoothstep(0.66, 1.0, u));\n' +
    '  vec3 deep = c * vec3(0.66, 0.5, 1.0);\n' +
    '  float fade0 = smoothstep(0.08, 0.38, x);\n' +
    '  float rim = smoothstep(0.35, 1.0, d) * body;\n' +
    '  col = (mix(vec3(0.9, 0.88, 1.0), deep, rim) * body * 0.8 + c * wisp + vec3(1.0) * (core * 0.25 + tipw * body * 0.5)) * I * env * fade0;\n' +
    ' } else {\n' + /* DEBRIS: tumbling dark shard, red hot while young */
    '  float sp = age * (7.0 + sd * 12.0) + sd * 6.28; vec2 q = mat2(cos(sp), sin(sp), -sin(sp), cos(sp)) * uv;\n' +
    '  float sh = abs(q.x) * (0.75 + 0.5 * sd) + abs(q.y) * (1.35 - 0.5 * sd) + 0.15 * abs(q.x * q.y);\n' +
    '  float m = smoothstep(0.78, 0.62, sh);\n' +
    '  a = m * (1.0 - smoothstep(0.7, 1.0, u)) * I;\n' +
    '  col = c * a + vec3(1.0, 0.45, 0.12) * m * pow(1.0 - u, 3.0) * 1.4;\n' +
    ' }\n' +
    ' o = vec4(col, a);\n' +
    '}';

  var FSQ = '#version 300 es\nout vec2 vUv; void main(){ vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2)); vUv = p; gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0); }';
  var FDOWN = '#version 300 es\nprecision highp float; in vec2 vUv; out vec4 o; uniform sampler2D uTex; uniform vec2 uTx; uniform float uThr;\n' +
    'void main(){ vec4 s = texture(uTex, vUv) * 4.0 + texture(uTex, vUv - uTx) + texture(uTex, vUv + uTx) + texture(uTex, vUv + vec2(uTx.x, -uTx.y)) + texture(uTex, vUv - vec2(uTx.x, -uTx.y));\n' +
    ' s /= 8.0; vec3 c = max(s.rgb - vec3(uThr), 0.0); o = vec4(c, 1.0); }';
  var FUP = '#version 300 es\nprecision highp float; in vec2 vUv; out vec4 o; uniform sampler2D uTex; uniform vec2 uTx;\n' +
    'void main(){ vec3 s = texture(uTex, vUv + vec2(-2.0 * uTx.x, 0.0)).rgb + texture(uTex, vUv + vec2(2.0 * uTx.x, 0.0)).rgb + texture(uTex, vUv + vec2(0.0, -2.0 * uTx.y)).rgb + texture(uTex, vUv + vec2(0.0, 2.0 * uTx.y)).rgb;\n' +
    ' s += 2.0 * (texture(uTex, vUv + uTx).rgb + texture(uTex, vUv - uTx).rgb + texture(uTex, vUv + vec2(uTx.x, -uTx.y)).rgb + texture(uTex, vUv - vec2(uTx.x, -uTx.y)).rgb);\n' +
    ' o = vec4(s / 12.0, 1.0); }';
  var FCOMP = '#version 300 es\nprecision highp float; in vec2 vUv; out vec4 o; uniform sampler2D uScene; uniform sampler2D uBloom; uniform float uBloomK;\n' +
    'void main(){ vec4 s = texture(uScene, vUv); vec3 c = s.rgb + texture(uBloom, vUv).rgb * uBloomK;\n' +
    ' vec3 pc = 1.0 - exp(-c); float L = dot(c, vec3(0.2126, 0.7152, 0.0722)); vec3 hc = c * ((1.0 - exp(-L)) / max(L, 0.0001));\n' +
    ' c = clamp(mix(hc, pc, 0.4), 0.0, 1.0); float a = clamp(s.a, 0.0, 1.0);\n' +
    ' o = vec4(c, a); }';
  /* output is premultiplied with alpha only where smoke occludes: emitted light adds onto the page */

  /* ------------------------------------------------------------ renderer ------------------------------------------------------------ */
  var NF = 20, STRIDE = NF * 4;
  var G = null, runs = [], raf = 0, lastNow = 0;

  function sh(gl, type, src) { var s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) { var e = gl.getShaderInfoLog(s); gl.deleteShader(s); throw new Error(e); } return s; }
  function prog(gl, vs, fs) { var p = gl.createProgram(); gl.attachShader(p, sh(gl, gl.VERTEX_SHADER, vs)); gl.attachShader(p, sh(gl, gl.FRAGMENT_SHADER, fs)); gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p)); var u = {}, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); for (var i = 0; i < n; i++) { var nm = gl.getActiveUniform(p, i).name; u[nm] = gl.getUniformLocation(p, nm); } return { p: p, u: u }; }

  function makeCanvas() {
    var cv = document.createElement('canvas');
    cv.setAttribute('aria-hidden', 'true');
    cv.style.cssText = 'position:fixed;left:0;top:0;width:100vw;height:100vh;pointer-events:none;z-index:2147483000;display:block;';
    return cv;
  }

  function init() {
    if (G) return G.ok ? G : null;
    G = { ok: false };
    try {
      var cv = makeCanvas();
      var gl = cv.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false, powerPreference: 'high-performance' });
      if (!gl) return null;
      G.cv = cv; G.gl = gl;
      G.half = !!gl.getExtension('EXT_color_buffer_float');
      G.pp = prog(gl, VS, FS); G.pd = prog(gl, FSQ, FDOWN); G.pu = prog(gl, FSQ, FUP); G.pc = prog(gl, FSQ, FCOMP);
      G.quad = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, G.quad); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
      G.empty = gl.createVertexArray();
      G.w = 0; G.h = 0; G.tg = [];
      cv.addEventListener('webglcontextlost', function (e) { e.preventDefault(); G.ok = false; G.lost = true; }, false);
      G.ok = true;
      return G;
    } catch (e) { G.ok = false; CLK.err = String(e && e.message || e); return null; }
  }

  function target(gl, w, h) {
    var t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, G.half ? gl.RGBA16F : gl.RGBA8, w, h, 0, gl.RGBA, G.half ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    var f = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, f); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE && G.half) { G.half = false; gl.deleteFramebuffer(f); gl.deleteTexture(t); return target(gl, w, h); }
    return { t: t, f: f, w: w, h: h };
  }

  function sizeTo(vw, vh) {
    var gl = G.gl, dpr = Math.min(window.devicePixelRatio || 1, 2), rs = Math.max(0.75, Math.min(1.2, dpr * 0.65));
    var w = Math.max(64, Math.round(vw * rs)), h = Math.max(64, Math.round(vh * rs));
    G.vw = vw; G.vh = vh;
    if (w === G.w && h === G.h) return;
    G.tg.forEach(function (T) { gl.deleteFramebuffer(T.f); gl.deleteTexture(T.t); });
    G.w = w; G.h = h; G.cv.width = w; G.cv.height = h;
    G.tg = [target(gl, w, h)];
    var lw = w, lh = h;
    for (var i = 0; i < 4; i++) { lw = Math.max(4, lw >> 1); lh = Math.max(4, lh >> 1); G.tg.push(target(gl, lw, lh)); }
  }

  function upload(run) {
    var gl = G.gl;
    run.vao = gl.createVertexArray(); gl.bindVertexArray(run.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, G.quad); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0); gl.vertexAttribDivisor(0, 0);
    run.buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, run.buf); gl.bufferData(gl.ARRAY_BUFFER, run.data, gl.STATIC_DRAW);
    for (var i = 0; i < 5; i++) { gl.enableVertexAttribArray(1 + i); gl.vertexAttribPointer(1 + i, 4, gl.FLOAT, false, STRIDE, i * 16); gl.vertexAttribDivisor(1 + i, 1); }
    gl.bindVertexArray(null);
  }

  function drawGL() {
    var gl = G.gl, T = G.tg, i;
    gl.disable(gl.DEPTH_TEST); gl.disable(gl.CULL_FACE);
    gl.bindFramebuffer(gl.FRAMEBUFFER, T[0].f); gl.viewport(0, 0, T[0].w, T[0].h);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(G.pp.p); gl.uniform2f(G.pp.u.uRes, G.vw, G.vh);
    for (i = 0; i < runs.length; i++) { var R = runs[i]; if (!R.vao) continue; gl.uniform1f(G.pp.u.uT, R.tEff); gl.bindVertexArray(R.vao); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, R.count); }
    /* bloom: dual-filter down and up the chain */
    gl.bindVertexArray(G.empty); gl.disable(gl.BLEND);
    gl.useProgram(G.pd.p); gl.activeTexture(gl.TEXTURE0); gl.uniform1i(G.pd.u.uTex, 0);
    for (i = 1; i < T.length; i++) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, T[i].f); gl.viewport(0, 0, T[i].w, T[i].h);
      gl.bindTexture(gl.TEXTURE_2D, T[i - 1].t); gl.uniform2f(G.pd.u.uTx, 1 / T[i - 1].w, 1 / T[i - 1].h); gl.uniform1f(G.pd.u.uThr, i === 1 ? 0.55 : 0.0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    gl.useProgram(G.pu.p); gl.uniform1i(G.pu.u.uTex, 0); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);
    for (i = T.length - 1; i > 1; i--) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, T[i - 1].f); gl.viewport(0, 0, T[i - 1].w, T[i - 1].h);
      gl.bindTexture(gl.TEXTURE_2D, T[i].t); gl.uniform2f(G.pu.u.uTx, 0.5 / T[i].w, 0.5 / T[i].h);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    gl.disable(gl.BLEND);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, G.w, G.h);
    gl.useProgram(G.pc.p);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, T[0].t); gl.uniform1i(G.pc.u.uScene, 0);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, T[1].t); gl.uniform1i(G.pc.u.uBloom, 1);
    gl.uniform1f(G.pc.u.uBloomK, 0.75);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.activeTexture(gl.TEXTURE0); gl.bindVertexArray(null);
  }

  /* ---------------------------------------------------- Canvas2D fallback (minimal) ---------------------------------------------------- */
  var F = null;
  function initF() {
    if (F) return F;
    var cv = makeCanvas(), x = cv.getContext('2d'); if (!x) return null;
    F = { cv: cv, x: x, tint: {} }; return F;
  }
  /* one small tinted glow sprite per colour, made once */
  function spriteF(r, g, b) {
    var key = (r * 255 | 0) + ',' + (g * 255 | 0) + ',' + (b * 255 | 0), sp = F.tint[key];
    if (sp) return sp;
    sp = document.createElement('canvas'); sp.width = sp.height = 64; var s = sp.getContext('2d'), gr = s.createRadialGradient(32, 32, 0, 32, 32, 32);
    gr.addColorStop(0, 'rgba(255,255,255,.9)'); gr.addColorStop(0.18, 'rgba(' + key + ',.75)'); gr.addColorStop(0.5, 'rgba(' + key + ',.22)'); gr.addColorStop(1, 'rgba(' + key + ',0)');
    s.fillStyle = gr; s.fillRect(0, 0, 64, 64); F.tint[key] = sp; return sp;
  }
  function drawF() {
    var x = F.x, dpr = Math.min(window.devicePixelRatio || 1, 2), vw = innerWidth, vh = innerHeight;
    if (F.cv.width !== Math.round(vw * dpr) || F.cv.height !== Math.round(vh * dpr)) { F.cv.width = Math.round(vw * dpr); F.cv.height = Math.round(vh * dpr); }
    x.setTransform(1, 0, 0, 1, 0, 0); x.clearRect(0, 0, F.cv.width, F.cv.height); x.setTransform(dpr, 0, 0, dpr, 0, 0); x.globalCompositeOperation = 'lighter'; x.lineCap = 'round';
    for (var n = 0; n < runs.length; n++) {
      var R = runs[n], d = R.data, t = R.tEff;
      for (var i = 0; i < R.count; i++) {
        var o = i * NF, k = d[o + 12] | 0; if (k === 2 || k === 11) continue;
        var age = t - d[o + 4], u = age / d[o + 5]; if (u < 0 || u > 1) continue;
        var dr = d[o + 13], gy = d[o + 14], px, py, vx, vy;
        if (dr < 0.001) { px = d[o] + d[o + 2] * age; py = d[o + 1] + d[o + 3] * age + 0.5 * gy * age * age; vx = d[o + 2]; vy = d[o + 3] + gy * age; }
        else { var vt = gy / dr, e = Math.exp(-dr * age); px = d[o] + d[o + 2] * (1 - e) / dr; py = d[o + 1] + vt * age + (d[o + 3] - vt) * (1 - e) / dr; vx = d[o + 2] * e; vy = vt + (d[o + 3] - vt) * e; }
        var s = d[o + 6] + (d[o + 7] - d[o + 6]) * (1 - Math.pow(1 - u, 3)), env = 1 - u, I = Math.min(1, d[o + 11]);
        var col = 'rgb(' + (d[o + 8] * 255 | 0) + ',' + (d[o + 9] * 255 | 0) + ',' + (d[o + 10] * 255 | 0) + ')', ang = d[o + 16], asp = d[o + 18];
        x.globalAlpha = Math.min(0.5, env * I * 0.6);
        if (k === 1) { var sp = Math.hypot(vx, vy) || 1, ln = s + sp * d[o + 17]; x.strokeStyle = col; x.lineWidth = Math.max(1, s); x.beginPath(); x.moveTo(px, py); x.lineTo(px - vx / sp * ln * 2, py - vy / sp * ln * 2); x.stroke(); }
        else if (k === 5 || k === 8) { var gr = k === 5 ? Math.min(1, u / Math.max(0.01, d[o + 19])) : Math.min(1, u / 0.2), ca = Math.cos(ang), sa = Math.sin(ang); x.strokeStyle = col; x.lineWidth = Math.max(1.5, Math.min(14, s * asp * (k === 8 ? 0.25 : 0.6))); x.beginPath(); x.moveTo(px - ca * s, py - sa * s); x.lineTo(px - ca * s + ca * 2 * s * gr, py - sa * s + sa * 2 * s * gr); x.stroke(); }
        else if (k === 4 || k === 6) { x.strokeStyle = col; x.lineWidth = k === 6 ? 2 : Math.max(1, 5 * env); x.beginPath(); x.ellipse(px, py, s * 0.85, s * 0.85 * asp, ang, 0, 6.2832); x.stroke(); if (k === 6) { x.beginPath(); x.ellipse(px, py, s * 0.55, s * 0.55 * asp, 0, 0, 6.2832); x.stroke(); } }
        else { var sz = Math.min(s * (k === 12 ? 0.35 : k === 10 ? 0.5 : 0.8), 120); x.drawImage(spriteF(d[o + 8], d[o + 9], d[o + 10]), px - sz, py - sz, sz * 2, sz * 2); }
      }
    }
    x.globalAlpha = 1;
  }

  /* ------------------------------------------------------------ the loop ------------------------------------------------------------ */
  function stopped(R, t) { var s = 0; for (var i = 0; i < R.stops.length; i++) { var st = R.stops[i]; s += Math.max(0, Math.min(t - st[0], st[1])); } return s; }
  function shake(R, t) {
    if (!R.host || !R.shakes.length) return;
    var dx = 0, dy = 0;
    for (var i = 0; i < R.shakes.length; i++) { var S = R.shakes[i], p = (t - S[0]) / S[1]; if (p < 0 || p > 1) continue; var a = S[2] * (1 - p) * (1 - p); dx += Math.sin(t * 0.093 + i * 1.7) * a * Math.cos(t * 0.051); dy += Math.cos(t * 0.117 + i) * a * 0.75; }
    var on = Math.abs(dx) + Math.abs(dy) > 0.05;
    if (on) { R.host.style.transform = R.tf0 + ' translate3d(' + dx.toFixed(2) + 'px,' + dy.toFixed(2) + 'px,0)'; R.shook = true; }
    else if (R.shook) { R.host.style.transform = R.tf0; R.shook = false; }
  }
  function finish(R) {
    if (R.host && R.shook) R.host.style.transform = R.tf0;
    if (G && G.ok && R.vao) { G.gl.deleteVertexArray(R.vao); G.gl.deleteBuffer(R.buf); }
    R.vao = null; R.data = null;
    try { R.resolve(); } catch (e) {}
  }
  function frame(now) {
    raf = 0; var pt0 = performance.now();
    try {
      var dt = Math.min(50, Math.max(0, now - (lastNow || now))); lastNow = now;
      for (var i = runs.length - 1; i >= 0; i--) {
        var R = runs[i];
        R.tReal = CLK.hold != null ? +CLK.hold : R.tReal + dt * (CLK.scale > 0 ? CLK.scale : 1);
        R.tEff = (R.tReal - stopped(R, R.tReal)) / 1000;
        shake(R, R.tReal);
        if (R.tReal >= R.dur || (G && G.lost && R.gl)) { runs.splice(i, 1); finish(R); }
      }
      if (G && G.ok && G.cv.parentNode) { if (runs.some(function (r) { return r.gl; })) drawGL(); }
      if (F && F.cv.parentNode) drawF();
    } catch (e) { while (runs.length) finish(runs.pop()); }
    var st = CLK.stats || (CLK.stats = { frames: 0, ms: 0, max: 0 }), dtm = performance.now() - pt0; st.frames++; st.ms += dtm; if (dtm > st.max) st.max = dtm;
    if (runs.length) raf = requestAnimationFrame(frame);
    else { lastNow = 0; if (G && G.cv && G.cv.parentNode) G.cv.parentNode.removeChild(G.cv); if (F && F.cv.parentNode) F.cv.parentNode.removeChild(F.cv); }
  }

  /* ------------------------------------------------------------ instance builder ------------------------------------------------------------ */
  function Fx() { this.a = []; this.stops = []; this.shakes = []; }
  var E0 = {};
  /* k kind, x y px, t0 life s, s0 s1 size px, c rgb 0..1, I intensity, o: vx vy dr(drag) g(gravity y) rot st(stretch) asp ex sd */
  Fx.prototype.p = function (k, x, y, t0, life, s0, s1, c, I, o) {
    o = o || E0;
    this.a.push(x, y, o.vx || 0, o.vy || 0, t0, life, s0, s1, c[0], c[1], c[2], I, k, o.dr || 0, o.g || 0, o.sd != null ? o.sd : Math.random(), o.rot || 0, o.st || 0, o.asp != null ? o.asp : 1, o.ex || 0);
  };
  Fx.prototype.stop = function (atS, ms) { this.stops.push([atS * 1000, ms]); };
  Fx.prototype.shake = function (atS, ms, amp) { this.shakes.push([atS * 1000, ms, amp]); };
  var K = { GLOW: 0, SPARK: 1, SMOKE: 2, FIRE: 3, RING: 4, BEAM: 5, FIELD: 6, FLAME: 7, CLAW: 8, PETAL: 9, FLARE: 10, DEBRIS: 11, TAIL: 12 };

  /* the hit-stop is a time remap: real time keeps running, effect time pauses. Stops are given in effect time, convert to real */
  function launch(fx, opts) {
    return new Promise(function (resolve) {
      try {
        var n = fx.a.length / NF, end = 0;
        for (var i = 0; i < n; i++) end = Math.max(end, fx.a[i * NF + 4] + fx.a[i * NF + 5]);
        fx.stops.sort(function (a, b) { return a[0] - b[0]; });
        var acc = 0, stops = fx.stops.map(function (s) { var r = [s[0] + acc, s[1]]; acc += s[1]; return r; });
        var host = opts.host && opts.host.style ? opts.host : null;
        var R = { data: new Float32Array(fx.a), count: n, tReal: 0, tEff: 0, dur: end * 1000 + acc + 30, stops: stops, shakes: [], host: host, tf0: host ? host.style.transform || '' : '', resolve: resolve, gl: false };
        /* hit-stop shakes start when the stop starts (the stop is inserted at s[0] in effect time) */
        R.shakes = fx.shakes.map(function (s) { var tr = s[0]; for (var j = 0; j < fx.stops.length; j++) if (fx.stops[j][0] < s[0]) tr += fx.stops[j][1]; return [tr, s[1], s[2]]; });
        var vw = innerWidth, vh = innerHeight;
        var g = init();
        if (g && g.ok) {
          sizeTo(vw, vh); upload(R); R.gl = true;
          if (!g.cv.parentNode) document.body.appendChild(g.cv);
        } else {
          var f = initF(); if (!f) { resolve(); return; }
          if (!f.cv.parentNode) document.body.appendChild(f.cv);
        }
        runs.push(R); CLK.lastCount = n;
        if (!raf) { lastNow = 0; raf = requestAnimationFrame(frame); }
      } catch (e) { resolve(); }
    });
  }

  /* ------------------------------------------------------------ helpers ------------------------------------------------------------ */
  function rnd(a, b) { return a + Math.random() * (b - a); }
  function geo(opts) {
    var r = opts.rect || (opts.host && opts.host.getBoundingClientRect ? opts.host.getBoundingClientRect() : { left: 0, top: 0, width: innerWidth, height: innerHeight });
    var vw = innerWidth, vh = innerHeight;
    var L = Math.max(0, r.left), T = Math.max(0, r.top), Rr = Math.min(vw, r.left + r.width), B = Math.min(vh, r.top + r.height);
    if (Rr - L < 40 || B - T < 40) { L = 0; T = 0; Rr = vw; B = vh; }
    var W = Rr - L, H = B - T, M = Math.min(W, H);
    var o = opts.origin || { x: L + W * 0.15, y: T + H * 0.55 }, dir = opts.dir === -1 ? -1 : 1;
    return { L: L, T: T, W: W, H: H, M: M, cx: L + W / 2, cy: T + H / 2, ox: Math.min(vw, Math.max(0, o.x)), oy: Math.min(vh, Math.max(0, o.y)), dir: dir, S: Math.max(0.55, Math.min(1.6, M / 520)) };
  }
  var WHITE = [1, 1, 1];

  /* =============================================== SIEGE SHELLING (Tactical Trooper, Chung) ===============================================
     The stance: Chung plants the Destroyer and fires shell after shell (up to 7), the last one launching.
     Layers per shot: muzzle flash and fire cone, smoke puff, a shell tracer on a ballistic arc with a smoke trail,
     impact: flare, hot core, noise fireballs that cool into smoke, a ground shockwave in cyan (Chung's energy),
     velocity-stretched sparks with gravity, tumbling debris, dust thrown along the ground and a smoke column. */
  function shelling(opts) {
    var g = geo(opts), fx = new Fx(), S = g.S, d = g.dir;
    var CY = [0.45, 0.85, 1], OR = [1, 0.55, 0.16], SMK = [0.2, 0.2, 0.21], DUST = [0.42, 0.37, 0.32], DEB = [0.08, 0.07, 0.06];
    var mx = g.ox + d * 18 * S, my = g.oy - 6 * S, grav = 1500 * S, shots = 7, gap = 0.085, t = 0.14;
    /* anticipation: the barrel charges */
    fx.p(K.GLOW, mx, my, 0, 0.2, 10 * S, 46 * S, CY, 1.4, { ex: 0.85 });
    for (var c = 0; c < 8; c++) { var ca = rnd(0, 6.283), cr = rnd(40, 70) * S; fx.p(K.SPARK, mx + Math.cos(ca) * cr, my + Math.sin(ca) * cr, rnd(0, 0.04), 0.11, 1.6 * S, 1.2 * S, CY, 1.6, { vx: -Math.cos(ca) * cr / 0.11, vy: -Math.sin(ca) * cr / 0.11, st: 0.02 }); }
    for (var i = 0; i < shots; i++) {
      var big = i === shots - 1, ts = t + i * gap;
      var f = shots === 1 ? 0.5 : i / (shots - 1);
      var tx = g.cx + d * g.W * (-0.18 + 0.5 * f + rnd(-0.04, 0.04)), ty = g.T + g.H * (big ? 0.66 : rnd(0.55, 0.82));
      if (big) tx = g.cx + d * g.W * 0.12;
      var dx = tx - mx, dy = ty - my, dist = Math.hypot(dx, dy), T = 0.16 + dist / (3600 * S);
      var vx = dx / T, vy = (dy - 0.5 * grav * T * T) / T, la = Math.atan2(vy, vx);
      /* muzzle */
      fx.p(K.FLARE, mx, my, ts, 0.09, 40 * S, 58 * S, CY, 1.1, { rot: la, asp: 0.4 });
      fx.p(K.GLOW, mx, my, ts, 0.14, 22 * S, 30 * S, [1, 0.7, 0.4], 0.9);
      for (var m = 0; m < 3; m++) fx.p(K.FIRE, mx, my, ts, rnd(0.16, 0.24), 8 * S, rnd(18, 26) * S, OR, 1.2, { vx: Math.cos(la + rnd(-0.25, 0.25)) * rnd(420, 700) * S, vy: Math.sin(la + rnd(-0.25, 0.25)) * rnd(420, 700) * S, dr: 9 });
      if (i % 2 === 0 || big) fx.p(K.SMOKE, mx, my, ts + 0.03, rnd(0.6, 0.8), 12 * S, 40 * S, [0.32, 0.33, 0.36], 0.5, { vx: Math.cos(la) * 160 * S, vy: Math.sin(la) * 160 * S - 30, dr: 3, g: -60 * S });
      /* the shell: hot tracer on its arc + a cyan glow riding with it */
      fx.p(K.SPARK, mx, my, ts, T, (big ? 5 : 3.6) * S, (big ? 5 : 3.6) * S, [1, 0.75, 0.35], 2.2, { vx: vx, vy: vy, g: grav, st: 0.028 });
      fx.p(K.GLOW, mx, my, ts, T, 11 * S, 11 * S, CY, 0.9, { vx: vx, vy: vy, g: grav });
      for (var s = 1; s <= 3; s++) { var tt = T * s / 4; fx.p(K.SMOKE, mx + vx * tt, my + vy * tt + 0.5 * grav * tt * tt, ts + tt, 0.45, 4 * S, 15 * S, [0.5, 0.5, 0.52], 0.28, { g: -30 * S }); }
      /* impact */
      var ti = ts + T, k = big ? 2.0 : 1.3;
      if (big) { fx.stop(ti + 0.01, 70); fx.shake(ti, 260, 9); } else if (i === 2 || i === 4) fx.shake(ti, 120, 3);
      fx.p(K.FLARE, tx, ty, ti, 0.1, 50 * S * k, 80 * S * k, [1, 0.75, 0.5], 1.0, { asp: 0.4 });
      fx.p(K.GLOW, tx, ty, ti, 0.26, 40 * S * k, 70 * S * k, [1, 0.5, 0.18], 0.8);
      var nf = big ? 6 : 3;
      for (var b = 0; b < nf; b++) { var ba = rnd(-Math.PI * 0.95, -Math.PI * 0.05), bv = rnd(80, 260) * S * k; fx.p(K.FIRE, tx + rnd(-10, 10) * S, ty - rnd(0, 14) * S, ti + b * 0.012, rnd(0.5, 0.75) * (big ? 1.2 : 1), 16 * S * k, rnd(40, 62) * S * k, OR, 1.25, { vx: Math.cos(ba) * bv, vy: Math.sin(ba) * bv, dr: 4.5, g: -90 * S }); }
      fx.p(K.RING, tx, ty, ti + 0.01, big ? 0.45 : 0.32, 10 * S, 120 * S * k, CY, 1.1, { asp: 0.3 });
      if (big) fx.p(K.RING, tx, ty, ti + 0.05, 0.4, 10 * S, 150 * S, [1, 0.7, 0.4], 0.9, { asp: 1 });
      var ns = big ? 26 : 11;
      for (var p = 0; p < ns; p++) { var pa = rnd(-Math.PI * 0.97, -Math.PI * 0.03), pv = rnd(380, 1100) * S * (big ? 1.2 : 1); fx.p(K.SPARK, tx, ty - 4 * S, ti, rnd(0.3, 0.65), rnd(1.6, 2.6) * S, 1.4 * S, [1, 0.6, 0.2], 2.4, { vx: Math.cos(pa) * pv, vy: Math.sin(pa) * pv, dr: 2.2, g: 1700 * S, st: 0.018 }); }
      var nd = big ? 9 : 4;
      for (var q = 0; q < nd; q++) { var qa = rnd(-Math.PI * 0.85, -Math.PI * 0.15), qv = rnd(300, 720) * S; fx.p(K.DEBRIS, tx, ty, ti, rnd(0.55, 0.85), rnd(3, 6.5) * S, rnd(2.5, 5) * S, DEB, 1, { vx: Math.cos(qa) * qv, vy: Math.sin(qa) * qv, dr: 0.8, g: 2100 * S }); }
      for (var u2 = 0; u2 < 2; u2++) { var sgn = u2 ? 1 : -1; fx.p(K.SMOKE, tx + sgn * 10 * S, ty, ti + 0.03, rnd(0.65, 0.85), 12 * S, rnd(40, 55) * S * k, DUST, 0.5, { vx: sgn * rnd(200, 320) * S, vy: -20 * S, dr: 3.5, g: -25 * S }); }
      var nc = big ? 4 : 2;
      for (var w = 0; w < nc; w++) fx.p(K.SMOKE, tx + rnd(-12, 12) * S, ty - 10 * S, ti + 0.08 + w * 0.04, rnd(0.75, 0.95) * (big ? 1.15 : 1), 22 * S * k, rnd(58, 80) * S * k, SMK, 0.72, { vy: -rnd(70, 150) * S, dr: 1.2, g: -40 * S, ex: 0.9 });
    }
    return launch(fx, opts);
  }

  /* =============================================== TACTICAL FIELD (Tactical Trooper) ===============================================
     Chung sets up a field that refills his cannonballs and gives allies inside super armor, damage reduction and MP.
     Layers: a beacon lobbed to the ground (anticipation), a landing burst and ground shockwave, the field disc unrolling
     from the centre (hex grid, rings, rotating ticks, radar sweep), light pillars rising around the rim one after another,
     a central column and motes of light rising inside the field. */
  function field(opts) {
    var g = geo(opts), fx = new Fx(), S = g.S, d = g.dir;
    var CY = [0.35, 0.8, 1], CW = [0.75, 0.95, 1];
    var gx = g.cx, gy = g.T + g.H * 0.8, Rf = Math.min(g.W * 0.44, g.M * 0.95), asp = 0.3, land = 0.2;
    /* the beacon */
    var bx = g.ox + d * 14 * S, by = g.oy - 20 * S, grav = 2200 * S, vx = (gx - bx) / land, vy = (gy - by - 0.5 * grav * land * land) / land;
    fx.p(K.SPARK, bx, by, 0, land, 4 * S, 4 * S, CW, 2.4, { vx: vx, vy: vy, g: grav, st: 0.025 });
    fx.p(K.GLOW, bx, by, 0, land, 16 * S, 16 * S, CY, 1.3, { vx: vx, vy: vy, g: grav });
    /* landing */
    fx.p(K.FLARE, gx, gy, land, 0.14, 50 * S, 110 * S, CY, 0.9, { asp: 0.35 });
    fx.p(K.GLOW, gx, gy, land, 0.4, 40 * S, 70 * S, CY, 0.8);
    fx.p(K.RING, gx, gy, land, 0.5, 12 * S, Rf * 1.35, CW, 1.0, { asp: asp });
    fx.p(K.RING, gx, gy, land + 0.06, 0.4, 12 * S, Rf * 0.8, CY, 1, { asp: asp });
    for (var s = 0; s < 14; s++) { var sa = rnd(0, 6.283), sv = rnd(300, 700) * S; fx.p(K.SPARK, gx, gy, land, rnd(0.25, 0.45), 1.8 * S, 1.2 * S, CW, 2, { vx: Math.cos(sa) * sv, vy: Math.sin(sa) * sv * asp - rnd(60, 200) * S, dr: 3, g: 900 * S, st: 0.02 }); }
    fx.shake(land, 140, 3);
    /* the field */
    fx.p(K.FIELD, gx, gy, land + 0.02, 1.38, Rf * 0.98, Rf, CY, 0.95, { asp: asp });
    fx.p(K.GLOW, gx, gy, land + 0.05, 1.3, Rf * 0.9, Rf * 1.0, CY, 0.22, { asp: asp, ex: 0.15 });
    /* the central column */
    var ch = g.H * 0.72;
    fx.p(K.BEAM, gx, gy - ch / 2, land + 0.04, 1.2, ch / 2, ch / 2, CY, 0.85, { rot: -Math.PI / 2, asp: (30 * S) / (ch / 2), ex: 0.22 });
    fx.p(K.BEAM, gx, gy - ch / 2, land + 0.06, 1.0, ch / 2, ch / 2, CW, 0.9, { rot: -Math.PI / 2, asp: (9 * S) / (ch / 2), ex: 0.2 });
    /* the rim pillars, in order around the ring */
    var NP = 10;
    for (var i = 0; i < NP; i++) {
      var a = (i / NP) * Math.PI * 2 + 0.3, px = gx + Math.cos(a) * Rf * 0.93, py = gy + Math.sin(a) * Rf * 0.93 * asp, front = Math.sin(a) > 0;
      var ph = g.H * rnd(0.32, 0.5) * (front ? 1 : 0.85), t0 = land + 0.18 + ((i * 3) % NP) * 0.035;
      fx.p(K.BEAM, px, py - ph / 2, t0, rnd(0.95, 1.1), ph / 2, ph / 2, front ? CW : CY, front ? 1.2 : 0.75, { rot: -Math.PI / 2, asp: (8 * S) / (ph / 2), ex: 0.2 });
      fx.p(K.GLOW, px, py, t0, 0.9, 12 * S, 18 * S, CY, 1.1, { asp: 0.6 });
      fx.p(K.FLARE, px, py, t0, 0.14, 22 * S, 36 * S, CW, 1.1, { asp: 0.4 });
    }
    /* motes rising inside the field */
    for (var m = 0; m < 46; m++) {
      var ma = rnd(0, 6.283), mr = Math.sqrt(Math.random()) * Rf * 0.9;
      fx.p(K.GLOW, gx + Math.cos(ma) * mr, gy + Math.sin(ma) * mr * asp, land + rnd(0.15, 0.95), rnd(0.5, 0.85), rnd(2, 4.5) * S, rnd(1, 2) * S, m % 3 ? CY : CW, 1.6, { vy: -rnd(60, 220) * S, dr: 0.6, g: -60 * S });
    }
    return launch(fx, opts);
  }

  /* =============================================== SECRET TIGER ARTS 'FIERCE TIGER' (Sakra Devanam) ===============================================
     Triggered after Tiger Stance 1 to 4 in order (Rock Smash, Tiger Claw, Earth Axis, Raging Wave): a relentless barrage
     ending in a powerful slash, and it gives nearby allies the Fierce Tiger buff.
     Layers: chi gathering at Ara's spear, four fast spear thrusts (light spears with hot tips and hit flares),
     then the tiger claw: four bowed claw rakes torn across the target with a hit-stop, a gold roar shockwave,
     sparks thrown along the rake and embers drifting up. */
  function tiger(opts) {
    var g = geo(opts), fx = new Fx(), S = g.S, d = g.dir;
    var GO = [1, 0.66, 0.2], GW = [1, 0.85, 0.5], OR = [1, 0.42, 0.1];
    var sx = g.ox + d * 26 * S, sy = g.oy - 10 * S;
    /* gather */
    fx.p(K.GLOW, sx, sy, 0, 0.16, 12 * S, 44 * S, GO, 1.3, { ex: 0.85 });
    for (var c = 0; c < 10; c++) { var ca = rnd(0, 6.283), cr = rnd(50, 90) * S; fx.p(K.SPARK, sx + Math.cos(ca) * cr, sy + Math.sin(ca) * cr, rnd(0, 0.05), 0.11, 1.8 * S, 1.2 * S, GW, 1.8, { vx: -Math.cos(ca) * cr / 0.11, vy: -Math.sin(ca) * cr / 0.11, st: 0.02 }); }
    /* the thrusts */
    var TH = [0.12, 0.19, 0.26, 0.33];
    for (var i = 0; i < TH.length; i++) {
      var tx = g.cx + d * rnd(-0.06, 0.1) * g.W, ty = g.cy + (i - 1.5) * g.H * 0.085 + rnd(-8, 8) * S;
      var ex = tx + d * 40 * S, dx = ex - sx, dy = ty - sy, L = Math.hypot(dx, dy), ang = Math.atan2(dy, dx), t0 = TH[i];
      fx.p(K.BEAM, sx + dx / 2, sy + dy / 2, t0, 0.2, L / 2, L / 2, GO, 1.2, { rot: ang, asp: (11 * S) / (L / 2), ex: 0.3 });
      fx.p(K.BEAM, sx + dx / 2, sy + dy / 2, t0, 0.24, L / 2, L / 2, OR, 0.3, { rot: ang, asp: (30 * S) / (L / 2), ex: 0.34 });
      fx.p(K.BEAM, sx + dx / 2, sy + dy / 2, t0, 0.17, L / 2, L / 2, GW, 0.9, { rot: ang, asp: (2.6 * S) / (L / 2), ex: 0.3 });
      var th = t0 + 0.05;
      fx.p(K.FLARE, ex, ty, th, 0.1, 44 * S, 70 * S, GW, 0.9, { rot: ang, asp: 0.4 });
      fx.p(K.GLOW, ex, ty, th, 0.18, 24 * S, 34 * S, GO, 0.7);
      fx.p(K.RING, ex, ty, th, 0.2, 6 * S, 40 * S, GO, 1.1, { rot: ang, asp: 0.5 });
      for (var s = 0; s < 6; s++) { var sa = ang + rnd(-0.7, 0.7), sv = rnd(300, 750) * S; fx.p(K.SPARK, ex, ty, th, rnd(0.18, 0.32), 1.6 * S, 1.2 * S, GO, 2, { vx: Math.cos(sa) * sv, vy: Math.sin(sa) * sv, dr: 4, g: 600 * S, st: 0.02 }); }
    }
    /* the claw: four rakes, down and forward */
    var ct = 0.43, ra = d > 0 ? 0.92 : Math.PI - 0.92, ux = Math.cos(ra), uy = Math.sin(ra), nx = -uy, ny = ux, hl = g.M * 0.46;
    for (var k = 0; k < 4; k++) {
      var off = (k - 1.5) * g.M * 0.095, kx = g.cx + nx * off + ux * (k - 1.5) * 6 * S, ky = g.cy + ny * off;
      fx.p(K.CLAW, kx, ky, ct + k * 0.022, 0.6, hl * (0.92 + 0.05 * (k === 1 || k === 2)), hl, GO, 1.5, { rot: ra, asp: 0.2, ex: d > 0 ? 0.3 : -0.3 });
      fx.p(K.CLAW, kx, ky, ct + k * 0.022, 0.5, hl, hl, OR, 0.35, { rot: ra, asp: 0.4, ex: d > 0 ? 0.15 : -0.15 });
    }
    var hit = ct + 0.07;
    fx.stop(hit, 75); fx.shake(hit, 240, 9);
    fx.p(K.FLARE, g.cx, g.cy, hit, 0.14, g.M * 0.24, g.M * 0.34, GW, 0.9, { rot: ra, asp: 0.2 });
    fx.p(K.GLOW, g.cx, g.cy, hit, 0.35, g.M * 0.14, g.M * 0.2, OR, 0.45);
    fx.p(K.RING, g.cx, g.cy, hit + 0.02, 0.36, 20 * S, g.M * 0.7, GO, 0.6);
    fx.p(K.RING, g.cx, g.cy, hit + 0.1, 0.3, 20 * S, g.M * 0.45, GW, 0.35);
    for (var p = 0; p < 34; p++) {
      var along = rnd(-0.8, 0.8) * hl, lane = (Math.floor(rnd(0, 4)) - 1.5) * g.M * 0.095, px = g.cx + ux * along + nx * lane, py = g.cy + uy * along + ny * lane;
      var pa = ra + rnd(-0.5, 0.5) + (Math.random() < 0.5 ? 0 : (d > 0 ? -1.2 : 1.2)), pv = rnd(260, 900) * S;
      fx.p(K.SPARK, px, py, hit + rnd(0, 0.05), rnd(0.3, 0.6), rnd(1.4, 2.4) * S, 1.2 * S, p % 3 ? GO : GW, 2.2, { vx: Math.cos(pa) * pv, vy: Math.sin(pa) * pv, dr: 3, g: 1000 * S, st: 0.018 });
    }
    for (var e = 0; e < 22; e++) fx.p(K.GLOW, g.cx + rnd(-0.4, 0.4) * g.M, g.cy + rnd(-0.3, 0.35) * g.M, hit + rnd(0.02, 0.3), rnd(0.6, 0.9), rnd(2, 4) * S, 1.2 * S, e % 2 ? GO : OR, 1.6, { vx: rnd(-40, 40) * S, vy: -rnd(40, 140) * S, dr: 1, g: -50 * S });
    return launch(fx, opts);
  }

  /* =============================================== HEAVEN'S WRATH (Sakra Devanam, hyper active) ===============================================
     Elwiki: a Secret Art of the Haan Family, "as if drawing a flower with the tip of Ara's spear" (other servers call it
     Thousand Blossoms). Layers: the spear tip writes a golden lotus (petals drawn on one after another, inner ring second),
     light spears rain down from the sky into the flower with small hit flares, then the flower blooms: hit-stop,
     a gold flare, a double shockwave, petal sparks thrown outward and motes drifting up. */
  function wrath(opts) {
    var g = geo(opts), fx = new Fx(), S = g.S, d = g.dir;
    var GD = [1, 0.74, 0.28], GW = [1, 0.92, 0.66], OR = [1, 0.5, 0.12];
    var cx = g.cx, cy = g.cy, Rf = g.M * 0.38;
    fx.p(K.GLOW, cx, cy, 0, 1.05, Rf * 0.15, Rf * 0.5, GD, 0.45, { ex: 0.8 });
    /* the lotus: outer 8 petals, then the inner 8 offset by half a petal */
    var bloom = 0.98;
    for (var i = 0; i < 8; i++) {
      var a = -Math.PI / 2 + i * Math.PI / 4 * d, t0 = 0.02 + i * 0.035;
      fx.p(K.PETAL, cx + Math.cos(a) * Rf * 0.56, cy + Math.sin(a) * Rf * 0.56, t0, bloom + 0.22 - t0, Rf * 0.44, Rf * 0.44, GD, 1.0, { rot: a, asp: 0.42, ex: 0.3 });
      var b = a + Math.PI / 8, t1 = 0.2 + i * 0.03;
      fx.p(K.PETAL, cx + Math.cos(b) * Rf * 0.38, cy + Math.sin(b) * Rf * 0.38, t1, bloom + 0.18 - t1, Rf * 0.27, Rf * 0.27, GW, 0.7, { rot: b, asp: 0.45, ex: 0.32 });
    }
    fx.p(K.RING, cx, cy, 0.1, 0.9, Rf * 0.16, Rf * 0.2, GD, 0.9);
    /* the rain of spear light */
    var NS = 24, tilt = d * 0.28;
    for (var s = 0; s < NS; s++) {
      var rr = Math.sqrt(Math.random()) * Rf * 1.05, ra = rnd(0, 6.283), tx = cx + Math.cos(ra) * rr, ty = cy + Math.sin(ra) * rr * 0.8;
      var ang = Math.PI / 2 - tilt + rnd(-0.08, 0.08), L = g.H * rnd(0.45, 0.7), t0 = 0.36 + (s / NS) * 0.5 + rnd(-0.03, 0.03), life = 0.26;
      fx.p(K.BEAM, tx - Math.cos(ang) * L / 2, ty - Math.sin(ang) * L / 2, t0, life, L / 2, L / 2, s % 3 ? GD : GW, 1.1, { rot: ang, asp: (rnd(3.5, 6) * S) / (L / 2), ex: 0.32 });
      var th = t0 + life * 0.32;
      fx.p(K.FLARE, tx, ty, th, 0.1, 18 * S, 34 * S, GW, 1.2, { asp: 0.4 });
      fx.p(K.GLOW, tx, ty, th, 0.22, 14 * S, 22 * S, GD, 1.2);
      for (var p = 0; p < 3; p++) { var pa = -Math.PI / 2 + rnd(-1.2, 1.2), pv = rnd(200, 450) * S; fx.p(K.SPARK, tx, ty, th, rnd(0.2, 0.35), 1.4 * S, 1 * S, GD, 1.8, { vx: Math.cos(pa) * pv, vy: Math.sin(pa) * pv, dr: 3, g: 900 * S, st: 0.02 }); }
    }
    /* the bloom */
    fx.stop(bloom, 85); fx.shake(bloom, 260, 8);
    fx.p(K.FLARE, cx, cy, bloom, 0.18, g.M * 0.34, g.M * 0.5, GW, 0.9, { asp: 0.22 });
    fx.p(K.GLOW, cx, cy, bloom, 0.5, Rf * 0.8, Rf * 1.2, GD, 0.5);
    fx.p(K.RING, cx, cy, bloom + 0.01, 0.55, Rf * 0.3, Rf * 2.3, GD, 1.0);
    fx.p(K.RING, cx, cy, bloom + 0.08, 0.5, Rf * 0.2, Rf * 1.5, GW, 0.9);
    for (var q = 0; q < 16; q++) {
      var qa = q * Math.PI / 8 + 0.2;
      fx.p(K.PETAL, cx + Math.cos(qa) * Rf * 0.7, cy + Math.sin(qa) * Rf * 0.7, bloom + 0.02, 0.42, Rf * 0.35, Rf * 0.7, q % 2 ? GW : GD, 0.6, { rot: qa, asp: 0.36, ex: 0.01, vx: Math.cos(qa) * 220 * S, vy: Math.sin(qa) * 220 * S, dr: 5 });
    }
    for (var k = 0; k < 44; k++) { var ka = rnd(0, 6.283), kv = rnd(280, 820) * S; fx.p(K.SPARK, cx + Math.cos(ka) * Rf * 0.3, cy + Math.sin(ka) * Rf * 0.3, bloom + rnd(0, 0.04), rnd(0.4, 0.75), rnd(1.4, 2.4) * S, 1.1 * S, k % 3 ? GD : GW, 2.1, { vx: Math.cos(ka) * kv, vy: Math.sin(ka) * kv, dr: 2.6, g: 260 * S, st: 0.02 }); }
    for (var m = 0; m < 26; m++) { var ma = rnd(0, 6.283), mr = rnd(0.2, 1.2) * Rf; fx.p(K.GLOW, cx + Math.cos(ma) * mr, cy + Math.sin(ma) * mr, bloom + rnd(0.05, 0.3), rnd(0.55, 0.85), rnd(2, 4) * S, 1.2 * S, m % 2 ? GD : OR, 1.5, { vy: -rnd(30, 110) * S, dr: 1, g: -40 * S }); }
    return launch(fx, opts);
  }

  /* =============================================== EUN (Ara Haan, Nine-Tailed Fox mode) ===============================================
     At three awakening beads Ara is possessed by Eun, the nine-tailed fox spirit: white hair, nine fox tails, fox fire.
     Layers: foxfire wisps spiral in (gather), a burst with a soft lilac flare and shockwave, nine tails of fox fire unfurl
     behind the host from the base outward, nine foxfire orbs hang around it, then each orb bursts into lilac sparks,
     with small wisps rising. */
  function eun(opts) {
    var g = geo(opts), fx = new Fx(), S = g.S;
    var LI = [0.82, 0.7, 1], WL = [0.96, 0.92, 1], VI = [0.62, 0.45, 1];
    var cx = g.cx, cy = g.cy, Rr = g.M * 0.42, burst = 0.3;
    /* gather: wisps spiral in */
    for (var w = 0; w < 14; w++) {
      var wa = w / 14 * 6.283, wr = g.M * rnd(0.5, 0.62), wx = cx + Math.cos(wa) * wr, wy = cy + Math.sin(wa) * wr;
      var tv = 0.8, vx = (cx - wx) * 3.2 + -Math.sin(wa) * wr * tv * 2, vy = (cy - wy) * 3.2 + Math.cos(wa) * wr * tv * 2;
      fx.p(K.FLAME, wx, wy, rnd(0, 0.06), burst - 0.03, 16 * S, 9 * S, LI, 1.4, { vx: vx, vy: vy, dr: 3, st: 0.0, rot: Math.atan2(-vy, -vx) });
      fx.p(K.GLOW, wx, wy, rnd(0, 0.06), burst - 0.03, 9 * S, 5 * S, WL, 1.2, { vx: vx, vy: vy, dr: 3 });
    }
    fx.p(K.GLOW, cx, cy, 0.05, burst, 10 * S, 50 * S, LI, 0.7, { ex: 0.9 });
    /* burst */
    fx.stop(burst, 50); fx.shake(burst, 150, 4);
    fx.p(K.FLARE, cx, cy, burst, 0.16, g.M * 0.26, g.M * 0.4, WL, 0.8, { asp: 0.3 });
    fx.p(K.RING, cx, cy, burst, 0.4, 20 * S, g.M * 0.8, LI, 0.45);
    fx.p(K.GLOW, cx, cy, burst, 1.1, g.M * 0.32, g.M * 0.42, VI, 0.45, { ex: 0.05 });
    /* nine tails fanned behind the host from a base below the centre, each one fluffy plume curling outward */
    var bx = cx, by = cy + g.M * 0.18, TL = g.M * 0.62;
    fx.p(K.GLOW, bx, by, burst, 1.0, g.M * 0.12, g.M * 0.16, LI, 0.35, { asp: 0.8 });
    for (var t = 0; t < 9; t++) {
      var side = (t - 4) / 4, ta = -Math.PI / 2 + side * 1.55, L = TL * (1 - 0.15 * Math.abs(side)), t0 = burst + 0.02 + Math.abs(t - 4) * 0.035;
      var curl = -side * 0.72 + (t === 4 ? 0.25 : 0);
      fx.p(K.TAIL, bx + Math.cos(ta) * L / 2, by + Math.sin(ta) * L / 2, t0, 1.15 - Math.abs(t - 4) * 0.02, L / 2, L / 2, t % 2 ? LI : WL, 0.42, { rot: ta, asp: 0.7, ex: curl });
    }
    /* foxfire orbs around the host, then they burst */
    var pop = 1.0;
    for (var o = 0; o < 9; o++) {
      var oa = -Math.PI / 2 + o / 9 * 6.283 + 0.35, ox = cx + Math.cos(oa) * Rr, oy = cy + Math.sin(oa) * Rr * 0.82, t0 = burst + 0.04 + o * 0.03;
      fx.p(K.FLAME, ox, oy + 10 * S, t0, pop - t0 + 0.06, 26 * S, 36 * S, LI, 1.1, { rot: -Math.PI / 2, asp: 0.75, vy: -14 * S });
      fx.p(K.GLOW, ox, oy, t0, pop - t0 + 0.04, 18 * S, 24 * S, LI, 0.7);
      var tp = pop + o * 0.018;
      fx.p(K.FLARE, ox, oy, tp, 0.12, 20 * S, 34 * S, WL, 1.2, { asp: 0.45 });
      fx.p(K.RING, ox, oy, tp, 0.3, 4 * S, 40 * S, LI, 1);
      for (var p = 0; p < 7; p++) { var pa = rnd(0, 6.283), pv = rnd(220, 520) * S; fx.p(K.SPARK, ox, oy, tp, rnd(0.3, 0.5), 1.5 * S, 1 * S, p % 2 ? LI : WL, 2, { vx: Math.cos(pa) * pv, vy: Math.sin(pa) * pv, dr: 3, g: -120 * S, st: 0.02 }); }
    }
    for (var m = 0; m < 26; m++) { var ma = rnd(0, 6.283), mr = rnd(0.1, 0.55) * g.M; fx.p(K.FLAME, cx + Math.cos(ma) * mr, cy + Math.sin(ma) * mr, burst + rnd(0.1, 0.8), rnd(0.45, 0.7), rnd(5, 9) * S, rnd(3, 5) * S, m % 2 ? LI : VI, 1.2, { rot: -Math.PI / 2, vy: -rnd(50, 130) * S, dr: 1, g: -50 * S }); }
    return launch(fx, opts);
  }

  SFX.register('shelling', shelling);
  SFX.register('field', field);
  SFX.register('tiger', tiger);
  SFX.register('wrath', wrath);
  SFX.register('eun', eun);

  /* compile the shaders while the page is idle so the first cut-in does not hitch */
  var warm = function () { try { init(); } catch (e) {} };
  if (window.requestIdleCallback) requestIdleCallback(warm, { timeout: 2500 }); else setTimeout(warm, 600);
})();

  });

  /* ======================= spirit-2d: shelling, tiger, wrath, eun ======================= */
  load(['shelling', 'tiger', 'wrath', 'eun'], function () {
/* skillfx-spirit.js: ARTILLERY and SPIRIT skill effects (Canvas2D)
   shelling  Tactical Trooper, Siege Shelling: seven cannon shots arc in as a barrage, the seventh lands hardest
   field     Tactical Trooper, Tactical Field: a tech field slams down, draws on, light pillars rise, cannonballs reload
   tiger     Sakra Devanam, Secret Tiger Art 'Fierce Tiger': three spear thrusts, then a four-claw tiger rake
   wrath     Sakra Devanam, Heaven's Wrath (Thousand Blossoms): golden spear light rains down, a lotus of light blooms
   eun       Eun, the nine-tailed fox: foxfire gathers, nine tails unfurl, nine foxfires orbit the host and burst
   Rendering: procedural sprite sheets (fbm fire, foxfire, smoke) built once, a pooled particle system with drag
   and gravity, additive light pass, a 3-level downsampled bloom, smoke composited behind the light, debris on top. */
(function () {
  'use strict';
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  window.SkillFX = window.SkillFX || { _r: {}, register(name, fn) { this._r[name] = fn; },
    play(name, opts) { const f = this._r[name]; if (!f || opts.reduced) return Promise.resolve(); try { return Promise.resolve(f(opts)).catch(() => {}); } catch (e) { return Promise.resolve(); } } };
  var FX = window.SkillFX;
  var PI = Math.PI, TAU = PI * 2;
  function now() { var c = FX.clock || performance; return c.now(); }
  function clamp(v, a, b) { return v < (a === undefined ? 0 : a) ? (a === undefined ? 0 : a) : v > (b === undefined ? 1 : b) ? (b === undefined ? 1 : b) : v; }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function eo(t) { t = clamp(t); return 1 - (1 - t) * (1 - t) * (1 - t); }
  function eo5(t) { t = clamp(t); var u = 1 - t; return 1 - u * u * u * u * u; }
  function ei(t) { t = clamp(t); return t * t; }
  function rnd(a, b) { return a + Math.random() * (b - a); }
  function rgb(c, a) { return 'rgba(' + c[0] + ',' + c[1] + ',' + c[2] + ',' + (a === undefined ? 1 : a) + ')'; }

  /* ---------------- palettes ---------------- */
  var CYAN = [70, 190, 255], ICE = [190, 238, 255], ORANGE = [255, 120, 30], AMBER = [255, 160, 50],
      GOLD = [255, 196, 70], PALEGOLD = [255, 236, 170], LILAC = [196, 160, 255], VIOLET = [140, 96, 255], WHITE = [255, 255, 255];
  var RAMP_FIRE = [[0, 60, 8, 0, 0], [0.12, 150, 25, 5, 0.45], [0.3, 240, 80, 10, 0.85], [0.52, 255, 160, 40, 1], [0.75, 255, 225, 140, 1], [1, 255, 255, 245, 1]];
  var RAMP_FOX = [[0, 50, 20, 110, 0], [0.14, 110, 60, 220, 0.4], [0.36, 170, 130, 255, 0.8], [0.62, 220, 200, 255, 1], [1, 255, 255, 255, 1]];
  var RAMP_GOLD = [[0, 80, 40, 0, 0], [0.14, 200, 120, 20, 0.45], [0.36, 255, 190, 60, 0.85], [0.66, 255, 236, 160, 1], [1, 255, 255, 240, 1]];

  /* ---------------- procedural textures ---------------- */
  function mk(w, h) { var c = document.createElement('canvas'); c.width = w; c.height = h; return c; }
  function hash(x, y, s) { var h = (x * 374761393 + y * 668265263 + s * 1442695041) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; }
  function vnoise(x, y, s) {
    var xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi, u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
    var a = hash(xi, yi, s), b = hash(xi + 1, yi, s), c = hash(xi, yi + 1, s), d = hash(xi + 1, yi + 1, s);
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  }
  function fbm(x, y, s) { var t = 0, amp = 0.5, f = 1; for (var o = 0; o < 4; o++) { t += amp * vnoise(x * f, y * f, s + o * 31); amp *= 0.5; f *= 2.03; } return t / 0.9375; }
  function ramp(R, i, out) {
    for (var k = 1; k < R.length; k++) if (i <= R[k][0]) break;
    if (k >= R.length) k = R.length - 1;
    var A = R[k - 1], B = R[k], t = clamp((i - A[0]) / (B[0] - A[0] || 1));
    out[0] = lerp(A[1], B[1], t); out[1] = lerp(A[2], B[2], t); out[2] = lerp(A[3], B[3], t); out[3] = lerp(A[4], B[4], t);
  }
  /* an 8 frame flame sheet: noise eats the shape away frame by frame (shape 0 round fireball, 1 upward flame tongue) */
  function sheet(R, seed, shape) {
    var N = 8, Z = 64, out = [], col = [0, 0, 0, 0];
    for (var k = 0; k < N; k++) {
      var c = mk(Z, Z), x = c.getContext('2d'), im = x.createImageData(Z, Z), D = im.data, e = k / (N - 1);
      for (var py = 0; py < Z; py++) for (var px = 0; px < Z; px++) {
        var dx = (px + 0.5) / (Z / 2) - 1, dy = (py + 0.5) / (Z / 2) - 1;
        if (shape) { dy = dy < 0 ? dy * 0.62 : dy * 1.5; dx *= 1.15 + (py / Z) * 0.3; }
        var r = Math.sqrt(dx * dx + dy * dy);
        var n = fbm(px / 15 + k * 0.41, py / 15 + k * (shape ? 0.9 : 0.47), seed);
        var d = (1 - r) * (0.45 + 1.15 * n) * 1.28 - e * 0.95 + Math.pow(clamp(1 - r), 4) * 0.22 * (1 - e);
        var i = clamp(d);
        ramp(R, i, col);
        var o = (py * Z + px) * 4; D[o] = col[0]; D[o + 1] = col[1]; D[o + 2] = col[2]; D[o + 3] = col[3] * 255 * clamp(d * 3);
      }
      x.putImageData(im, 0, 0); out.push(c);
    }
    return out;
  }
  function smokeSet(tint, seed) {
    var out = [], Z = 64;
    for (var v = 0; v < 4; v++) {
      var c = mk(Z, Z), x = c.getContext('2d'), im = x.createImageData(Z, Z), D = im.data;
      for (var py = 0; py < Z; py++) for (var px = 0; px < Z; px++) {
        var dx = (px + 0.5) / 32 - 1, dy = (py + 0.5) / 32 - 1, r = Math.sqrt(dx * dx + dy * dy);
        var n = fbm(px / 13 + v * 7.3, py / 13 + v * 3.1, seed + v), n2 = fbm(px / 9 + 40, py / 9 + v * 5, seed + 9);
        var a = clamp((Math.pow(clamp(1 - r), 1.1) * (0.3 + 1.2 * n) - 0.2) * 1.8);
        var sh = 0.72 + 0.5 * (n2 - 0.5) - dy * 0.12;
        var o = (py * Z + px) * 4; D[o] = tint[0] * sh; D[o + 1] = tint[1] * sh; D[o + 2] = tint[2] * sh; D[o + 3] = a * 255;
      }
      x.putImageData(im, 0, 0); out.push(c);
    }
    return out;
  }
  var GL = {};
  function gl(c) {
    var k = c[0] + ',' + c[1] + ',' + c[2]; if (GL[k]) return GL[k];
    var s = mk(64, 64), x = s.getContext('2d'), g = x.createRadialGradient(32, 32, 0, 32, 32, 32);
    var l = [Math.round(lerp(c[0], 255, 0.6)), Math.round(lerp(c[1], 255, 0.6)), Math.round(lerp(c[2], 255, 0.6))];
    g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.08, rgb(l, 0.95)); g.addColorStop(0.22, rgb(c, 0.55));
    g.addColorStop(0.45, rgb(c, 0.18)); g.addColorStop(0.7, rgb(c, 0.05)); g.addColorStop(1, rgb(c, 0));
    x.fillStyle = g; x.fillRect(0, 0, 64, 64); return (GL[k] = s);
  }
  var BM = {};
  function beam(c) {
    var k = c.join(','); if (BM[k]) return BM[k];
    var s = mk(64, 256), x = s.getContext('2d'), g = x.createLinearGradient(0, 0, 64, 0);
    g.addColorStop(0, rgb(c, 0)); g.addColorStop(0.22, rgb(c, 0.12)); g.addColorStop(0.38, rgb(c, 0.5)); g.addColorStop(0.47, 'rgba(255,255,255,0.95)');
    g.addColorStop(0.53, 'rgba(255,255,255,0.95)'); g.addColorStop(0.62, rgb(c, 0.5)); g.addColorStop(0.78, rgb(c, 0.12)); g.addColorStop(1, rgb(c, 0));
    x.fillStyle = g; x.fillRect(0, 0, 64, 256);
    var v = x.createLinearGradient(0, 0, 0, 256); v.addColorStop(0, 'rgba(0,0,0,0)'); v.addColorStop(0.4, 'rgba(0,0,0,0.55)'); v.addColorStop(0.9, 'rgba(0,0,0,1)'); v.addColorStop(1, 'rgba(0,0,0,0.6)');
    x.globalCompositeOperation = 'destination-in'; x.fillStyle = v; x.fillRect(0, 0, 64, 256);
    return (BM[k] = s);
  }
  var TX = null;
  function tex() {
    if (TX) return TX;
    TX = { fire: sheet(RAMP_FIRE, 11, 0), flame: sheet(RAMP_FIRE, 5, 1), fox: sheet(RAMP_FOX, 23, 1), gold: sheet(RAMP_GOLD, 41, 1),
      smoke: smokeSet([104, 94, 86], 3), dust: smokeSet([150, 132, 110], 7), steam: smokeSet([170, 182, 196], 13) };
    return TX;
  }
  if (window.requestIdleCallback) requestIdleCallback(function () { try { tex(); } catch (e) {} }, { timeout: 2500 });

  /* ---------------- particle pool ---------------- */
  var K_GLOW = 0, K_SPARK = 1, K_SMOKE = 2, K_DEBRIS = 3, K_FIRE = 4, K_PETAL = 5, K_MOTE = 6;
  var NP = 1500, POOL = [], pc = 0;
  for (var i = 0; i < NP; i++) POOL.push({ on: false, k: 0, x: 0, y: 0, vx: 0, vy: 0, dr: 0, g: 0, life: 1, age: 0, s0: 1, s1: 1, rot: 0, vr: 0, a: 1,
    img: null, imgs: null, col: '#fff', gy: 1e9, cu: 0, sd: 0, asp: 1, pw: 1.5 });
  function spawn(k) {
    var p = null;
    for (var i = 0; i < NP; i++) { var j = (pc + i) % NP; if (!POOL[j].on) { p = POOL[j]; pc = (j + 1) % NP; break; } }
    if (!p) { p = POOL[pc]; pc = (pc + 1) % NP; }
    p.on = true; p.k = k; p.vx = p.vy = p.dr = p.g = p.age = p.rot = p.vr = p.cu = 0; p.life = 1; p.s0 = p.s1 = 10; p.a = 1;
    p.img = null; p.imgs = null; p.gy = 1e9; p.sd = Math.random() * 100; p.asp = 1; p.pw = 1.5; return p;
  }
  function glow(x, y, s0, s1, life, c, a, asp, rot) { var p = spawn(K_GLOW); p.x = x; p.y = y; p.s0 = s0; p.s1 = s1; p.life = life; p.img = gl(c); p.a = a; p.asp = asp || 1; p.rot = rot || 0; return p; }
  function sparks(x, y, n, ang, spread, v0, v1, life, col, w, g, dr) {
    for (var i = 0; i < n; i++) { var p = spawn(K_SPARK), a = ang + (Math.random() - 0.5) * spread, v = rnd(v0, v1);
      p.x = x; p.y = y; p.vx = Math.cos(a) * v; p.vy = Math.sin(a) * v; p.life = life * rnd(0.55, 1.1); p.col = col; p.s0 = w * rnd(0.6, 1.2); p.g = g; p.dr = dr; }
  }
  function smoke(x, y, n, r, vx, vy, s0, s1, life, a, set, cu) {
    var T = tex();
    for (var i = 0; i < n; i++) { var p = spawn(K_SMOKE), an = Math.random() * TAU, rr = Math.random() * r;
      p.x = x + Math.cos(an) * rr; p.y = y + Math.sin(an) * rr * 0.6; p.vx = vx * rnd(-1, 1) + Math.cos(an) * 20; p.vy = vy * rnd(0.6, 1.2);
      p.s0 = s0 * rnd(0.7, 1.2); p.s1 = s1 * rnd(0.8, 1.25); p.life = life * rnd(0.75, 1.15); p.a = a; p.imgs = T[set]; p.img = p.imgs[i & 3];
      p.rot = Math.random() * TAU; p.vr = rnd(-0.8, 0.8); p.dr = 1.6; p.cu = cu || 30; p.g = -12; }
  }
  function debris(x, y, n, v0, v1, gy, sc) {
    for (var i = 0; i < n; i++) { var p = spawn(K_DEBRIS), a = -PI / 2 + rnd(-1.15, 1.15), v = rnd(v0, v1);
      p.x = x + rnd(-6, 6); p.y = y - 4; p.vx = Math.cos(a) * v; p.vy = Math.sin(a) * v; p.g = 1500; p.dr = 0.6; p.gy = gy;
      p.s0 = rnd(3, 9) * sc; p.life = rnd(0.7, 1.15); p.rot = Math.random() * TAU; p.vr = rnd(-14, 14); }
  }
  function fire(x, y, n, r, vy, s0, s1, life, set, a) {
    var T = tex();
    for (var i = 0; i < n; i++) { var p = spawn(K_FIRE), an = Math.random() * TAU, rr = Math.random() * r;
      p.x = x + Math.cos(an) * rr; p.y = y + Math.sin(an) * rr * 0.7; p.vx = Math.cos(an) * rr * 2.2; p.vy = vy * rnd(0.5, 1.3) + Math.sin(an) * rr * 1.5;
      p.s0 = s0 * rnd(0.7, 1.2); p.s1 = s1 * rnd(0.8, 1.2); p.life = life * rnd(0.7, 1.2); p.imgs = T[set]; p.dr = 2.2; p.g = -40;
      p.rot = set === 'fire' ? Math.random() * TAU : rnd(-0.25, 0.25); p.vr = set === 'fire' ? rnd(-2, 2) : 0; p.a = a === undefined ? 1 : a; }
  }
  function petals(x, y, n, v0, v1, c, sc) {
    for (var i = 0; i < n; i++) { var p = spawn(K_PETAL), a = -PI / 2 + rnd(-1.4, 1.4), v = rnd(v0, v1);
      p.x = x; p.y = y; p.vx = Math.cos(a) * v; p.vy = Math.sin(a) * v; p.g = 160; p.dr = 2.6; p.life = rnd(0.7, 1.3);
      p.s0 = rnd(9, 16) * sc; p.img = gl(c); p.rot = Math.random() * TAU; p.vr = rnd(-7, 7); p.a = 0.9; }
  }
  function mote(x, y, vx, vy, life, col, s, g) { var p = spawn(K_MOTE); p.x = x; p.y = y; p.vx = vx; p.vy = vy; p.life = life; p.col = col; p.s0 = s; p.g = g || 0; p.dr = 1.2; return p; }

  function stepParticles(dt, ts) {
    for (var i = 0; i < NP; i++) {
      var p = POOL[i]; if (!p.on) continue;
      p.age += dt; if (p.age >= p.life) { p.on = false; continue; }
      var f = 1 - p.dr * dt; if (f < 0) f = 0;
      p.vx *= f; p.vy *= f; p.vy += p.g * dt;
      if (p.cu) p.vx += Math.sin(p.y * 0.017 + p.sd + p.age * 1.9) * p.cu * dt * 4;
      if (p.k === K_PETAL) p.vx += Math.sin(p.age * 7 + p.sd) * 260 * dt;
      p.x += p.vx * dt; p.y += p.vy * dt; p.rot += p.vr * dt;
      if (p.y > p.gy) { p.y = p.gy; p.vy *= -0.32; p.vx *= 0.55; p.vr *= 0.5; }
    }
  }

  /* rings: ground or air shockwaves with a bright leading edge and a dark lensing band just inside */
  var RINGS = [];
  function ring(x, y, r0, r1, life, c, w, sq, rot, delay) { RINGS.push({ x: x, y: y, r0: r0, r1: r1, life: life, c: rgb(c), w: w, sq: sq, rot: rot || 0, age: -(delay || 0) }); }

  /* tapered stroke along a quadratic curve; mode 0 crescent (tapered both ends), 1 lance (thick at head, sharp tip) */
  var TL = new Float32Array(64), TR = new Float32Array(64);
  function taper(c, ax, ay, qx, qy, bx, by, u0, u1, W, mode) {
    if (u1 - u0 < 0.003 || W <= 0.05) return false;
    var n = 22;
    for (var i = 0; i <= n; i++) {
      var s = i / n, u = u0 + (u1 - u0) * s, iu = 1 - u;
      var x = iu * iu * ax + 2 * iu * u * qx + u * u * bx, y = iu * iu * ay + 2 * iu * u * qy + u * u * by;
      var tx = 2 * iu * (qx - ax) + 2 * u * (bx - qx), ty = 2 * iu * (qy - ay) + 2 * u * (by - qy), l = Math.sqrt(tx * tx + ty * ty) || 1;
      var w = mode === 1 ? W * Math.pow(s, 1.3) * Math.min(1, (1 - s) * 7 + 0.04) : W * Math.pow(Math.sin(PI * s), 0.75) * (0.5 + 0.5 * s);
      TL[i * 2] = x - ty / l * w; TL[i * 2 + 1] = y + tx / l * w; TR[i * 2] = x + ty / l * w; TR[i * 2 + 1] = y - tx / l * w;
    }
    c.beginPath(); c.moveTo(TL[0], TL[1]);
    for (i = 1; i <= n; i++) c.lineTo(TL[i * 2], TL[i * 2 + 1]);
    for (i = n; i >= 0; i--) c.lineTo(TR[i * 2], TR[i * 2 + 1]);
    c.closePath(); return true;
  }
  /* three passes of a tapered shape: wide colour haze, colour body, white-hot core */
  function slash3(c, ax, ay, qx, qy, bx, by, u0, u1, W, mode, col, a) {
    if (a <= 0.003) return;
    c.fillStyle = col;
    c.globalAlpha = 0.28 * a; if (taper(c, ax, ay, qx, qy, bx, by, u0, u1, W * 2.3, mode)) c.fill();
    c.globalAlpha = 0.85 * a; if (taper(c, ax, ay, qx, qy, bx, by, u0, u1, W, mode)) c.fill();
    c.fillStyle = '#fff'; c.globalAlpha = a; if (taper(c, ax, ay, qx, qy, bx, by, u0, u1, W * 0.36, mode)) c.fill();
    c.globalAlpha = 1;
  }

  /* ---------------- engine: one overlay, many effects ---------------- */
  var E = { cv: null, cx: null, b: [], bx: [], w: 0, h: 0, dpr: 1, fx: [], raf: 0, last: 0, hs: 0, fade: -1 };
  function ensure() {
    if (E.cv) return;
    tex();
    E.dpr = Math.min(2, window.devicePixelRatio || 1); E.w = window.innerWidth; E.h = window.innerHeight;
    var cv = mk(Math.ceil(E.w * E.dpr), Math.ceil(E.h * E.dpr));
    cv.setAttribute('aria-hidden', 'true');
    cv.style.cssText = 'position:fixed;left:0;top:0;width:' + E.w + 'px;height:' + E.h + 'px;pointer-events:none;z-index:2147483000;';
    document.body.appendChild(cv);
    E.cv = cv; E.cx = cv.getContext('2d');
    E.b = []; E.bx = [];
    for (var i = 0, d = 4; i < 3; i++, d *= 2) { var b = mk(Math.max(2, Math.ceil(E.w / d)), Math.max(2, Math.ceil(E.h / d))); E.b.push(b); var bx = b.getContext('2d'); bx.imageSmoothingEnabled = true; E.bx.push(bx); }
    E.last = now(); E.hs = 0; E.fade = -1;
    E.raf = requestAnimationFrame(frame);
  }
  function teardown() {
    if (E.raf) cancelAnimationFrame(E.raf); E.raf = 0;
    for (var i = 0; i < E.fx.length; i++) finish(E.fx[i]);
    E.fx.length = 0;
    if (E.cv && E.cv.parentNode) E.cv.parentNode.removeChild(E.cv);
    E.cv = E.cx = null; E.b = []; E.bx = [];
    for (i = 0; i < NP; i++) POOL[i].on = false;
    RINGS.length = 0;
  }
  function finish(f) {
    if (f.done) return; f.done = true;
    try { if (f.host) f.host.style.translate = f.prevTr; } catch (e) {}
    f.resolve();
  }
  function frame() {
    E.raf = requestAnimationFrame(frame);
    var pt0 = performance.now();
    try {
      var t = now(), sp = FX.speed || 1, rdt = Math.min(0.05, Math.max(0, (t - E.last) / 1000)) * sp; E.last = t;
      var dt = rdt; if (E.hs > 0) { E.hs -= rdt; dt = rdt * 0.05; }
      var i, f;
      for (i = 0; i < E.fx.length; i++) {
        f = E.fx[i]; f.t += dt;
        for (var j = 0; j < f.ev.length; j++) { var ev = f.ev[j]; if (!ev.d && f.t >= ev.t) { ev.d = true; ev.fn(); } }
        if (f.step) f.step(dt, f.t);
      }
      stepParticles(dt);
      for (i = RINGS.length - 1; i >= 0; i--) { RINGS[i].age += dt; if (RINGS[i].age >= RINGS[i].life) RINGS.splice(i, 1); }
      render();
      for (i = E.fx.length - 1; i >= 0; i--) {
        f = E.fx[i];
        if (f.host) {
          if (f.sh > 0.3) { f.sh *= Math.exp(-rdt * 13); f.host.style.translate = ((Math.random() - 0.5) * 2 * f.sh).toFixed(1) + 'px ' + ((Math.random() - 0.5) * 2 * f.sh).toFixed(1) + 'px'; }
          else if (f.sh > 0) { f.sh = 0; f.host.style.translate = f.prevTr; }
        }
        if (f.t >= f.dur) { finish(f); E.fx.splice(i, 1); }
      }
      if (!E.fx.length) {
        if (E.fade < 0) E.fade = 0;
        E.fade += rdt / 0.3;
        E.cv.style.opacity = String(clamp(1 - E.fade));
        if (E.fade >= 1) teardown();
      } else if (E.fade >= 0) { E.fade = -1; E.cv.style.opacity = '1'; }
    } catch (e) { teardown(); }
    var st = FX._stats || (FX._stats = { n: 0, sum: 0, max: 0 }), ms = performance.now() - pt0; st.n++; st.sum += ms; if (ms > st.max) st.max = ms;
  }
  function render() {
    var c = E.cx, d = E.dpr, i, p, t, s, a;
    c.setTransform(1, 0, 0, 1, 0, 0); c.globalCompositeOperation = 'source-over'; c.globalAlpha = 1; c.clearRect(0, 0, E.cv.width, E.cv.height);
    c.setTransform(d, 0, 0, d, 0, 0);
    /* 1. light: effect shapes and additive particles */
    c.globalCompositeOperation = 'lighter';
    for (i = 0; i < E.fx.length; i++) if (E.fx[i].draw) { c.save(); E.fx[i].draw(c, E.fx[i].t, 1); c.restore(); }
    c.globalCompositeOperation = 'lighter';
    for (i = 0; i < RINGS.length; i++) {
      var R = RINGS[i]; if (R.age < 0) continue; t = R.age / R.life; var e = eo5(t), rad = R.r0 + (R.r1 - R.r0) * e; a = Math.pow(1 - t, 1.4);
      c.strokeStyle = R.c; c.lineWidth = R.w * 2.6 * (1 - t * 0.5); c.globalAlpha = 0.16 * a;
      c.beginPath(); c.ellipse(R.x, R.y, rad * 0.94, rad * 0.94 * R.sq, R.rot, 0, TAU); c.stroke();
      c.lineWidth = R.w * (1 - t * 0.6); c.globalAlpha = 0.5 * a; c.beginPath(); c.ellipse(R.x, R.y, rad, rad * R.sq, R.rot, 0, TAU); c.stroke();
      c.strokeStyle = '#fff'; c.lineWidth = Math.max(0.8, R.w * 0.28 * (1 - t)); c.globalAlpha = 0.6 * a; c.stroke();
    }
    for (i = 0; i < NP; i++) {
      p = POOL[i]; if (!p.on) continue; t = p.age / p.life;
      if (p.k === K_GLOW) {
        s = p.s0 + (p.s1 - p.s0) * eo(t); a = p.a * Math.pow(1 - t, p.pw); if (a < 0.004) continue;
        c.globalAlpha = a;
        if (p.asp !== 1 || p.rot) { var co = Math.cos(p.rot), si = Math.sin(p.rot); c.setTransform(co * d, si * d, -si * d, co * d, p.x * d, p.y * d); c.drawImage(p.img, -s * p.asp / 2, -s / 2, s * p.asp, s); c.setTransform(d, 0, 0, d, 0, 0); }
        else c.drawImage(p.img, p.x - s / 2, p.y - s / 2, s, s);
      } else if (p.k === K_SPARK) {
        a = p.a * (1 - t); var vl = Math.sqrt(p.vx * p.vx + p.vy * p.vy), L = Math.min(60, vl * 0.035) + 1.5;
        c.globalAlpha = a; c.strokeStyle = p.col; c.lineWidth = p.s0 * (1 - t * 0.7);
        c.beginPath(); c.moveTo(p.x, p.y); c.lineTo(p.x - p.vx / (vl || 1) * L, p.y - p.vy / (vl || 1) * L); c.stroke();
      } else if (p.k === K_FIRE) {
        var fr = Math.min(7, (t * 8) | 0); s = p.s0 + (p.s1 - p.s0) * eo(t); a = p.a * (t > 0.6 ? 1 - (t - 0.6) / 0.4 : 1);
        c.globalAlpha = a; var cf = Math.cos(p.rot), sf = Math.sin(p.rot);
        c.setTransform(cf * d, sf * d, -sf * d, cf * d, p.x * d, p.y * d); c.drawImage(p.imgs[fr], -s / 2, -s / 2, s, s);
        c.setTransform(d, 0, 0, d, 0, 0);
      } else if (p.k === K_PETAL) {
        a = p.a * (1 - t * t); s = p.s0; c.globalAlpha = a; var cp = Math.cos(p.rot), sp2 = Math.sin(p.rot);
        c.setTransform(cp * d, sp2 * d, -sp2 * d, cp * d, p.x * d, p.y * d); c.drawImage(p.img, -s, -s * 0.28, s * 2, s * 0.56);
        c.setTransform(d, 0, 0, d, 0, 0);
      } else if (p.k === K_MOTE) {
        a = (1 - t) * (0.6 + 0.4 * Math.sin(p.age * 40 + p.sd)); c.globalAlpha = a; c.fillStyle = p.col; s = p.s0;
        c.fillRect(p.x - s / 2, p.y - s / 2, s, s);
      } else if (p.k === K_DEBRIS && p.age < 0.35) {
        a = 1 - p.age / 0.35; c.globalAlpha = a * 0.7; s = p.s0 * 4; c.drawImage(gl(ORANGE), p.x - s / 2, p.y - s / 2, s, s);
      }
    }
    /* 2. bloom: a downsampled chain of the light, added back soft */
    c.setTransform(1, 0, 0, 1, 0, 0); c.globalAlpha = 1;
    var src = E.cv;
    for (i = 0; i < 3; i++) { var bx = E.bx[i], b = E.b[i]; bx.globalCompositeOperation = 'copy'; bx.drawImage(src, 0, 0, b.width, b.height); src = b; }
    c.globalCompositeOperation = 'lighter';
    c.globalAlpha = 0.22; c.drawImage(E.b[0], 0, 0, E.cv.width, E.cv.height);
    c.globalAlpha = 0.38; c.drawImage(E.b[1], 0, 0, E.cv.width, E.cv.height);
    c.globalAlpha = 0.55; c.drawImage(E.b[2], 0, 0, E.cv.width, E.cv.height);
    c.setTransform(d, 0, 0, d, 0, 0);
    /* 3. smoke and lensing bands go behind the light */
    c.globalCompositeOperation = 'destination-over';
    for (i = 0; i < RINGS.length; i++) {
      R = RINGS[i]; if (R.age < 0) continue; t = R.age / R.life; rad = R.r0 + (R.r1 - R.r0) * eo5(t);
      c.globalAlpha = 0.22 * Math.pow(1 - t, 2); c.strokeStyle = '#000'; c.lineWidth = R.w * 1.6;
      c.beginPath(); c.ellipse(R.x, R.y, Math.max(1, rad * 0.88), Math.max(1, rad * 0.88 * R.sq), R.rot, 0, TAU); c.stroke();
    }
    for (i = 0; i < E.fx.length; i++) if (E.fx[i].draw) { c.save(); E.fx[i].draw(c, E.fx[i].t, 0); c.restore(); }
    c.globalCompositeOperation = 'destination-over';
    for (i = NP - 1; i >= 0; i--) {
      p = POOL[i]; if (!p.on || p.k !== K_SMOKE) continue; t = p.age / p.life;
      s = p.s0 + (p.s1 - p.s0) * (1 - (1 - t) * (1 - t)); a = p.a * Math.min(1, t * 7) * Math.pow(1 - t, 1.3); if (a < 0.004) continue;
      c.globalAlpha = a; var cs = Math.cos(p.rot), ss = Math.sin(p.rot);
      c.setTransform(cs * d, ss * d, -ss * d, cs * d, p.x * d, p.y * d); c.drawImage(p.img, -s / 2, -s / 2, s, s);
    }
    /* 4. debris on top, dark chips with a hot rim early on */
    c.globalCompositeOperation = 'source-over';
    for (i = 0; i < NP; i++) {
      p = POOL[i]; if (!p.on || p.k !== K_DEBRIS) continue; t = p.age / p.life; s = p.s0;
      c.globalAlpha = t > 0.75 ? (1 - t) / 0.25 : 1; var cd = Math.cos(p.rot), sd = Math.sin(p.rot);
      c.setTransform(cd * d, sd * d, -sd * d, cd * d, p.x * d, p.y * d);
      c.fillStyle = p.age < 0.2 ? '#7a4422' : '#2a221c'; c.fillRect(-s / 2, -s * 0.22, s, s * 0.44);
    }
    c.setTransform(d, 0, 0, d, 0, 0); c.globalAlpha = 1;
  }

  /* an effect instance: timed events, per-frame step and draw, host shake and global hit-stop */
  function make(opts, dur) {
    ensure();
    var host = opts.host || null, r = opts.rect || (host ? host.getBoundingClientRect() : { left: 0, top: 0, width: E.w, height: E.h });
    var d = opts.dir === -1 ? -1 : 1;
    var o = opts.origin || { x: r.left + r.width * (d > 0 ? 0.15 : 0.85), y: r.top + r.height * 0.55 };
    var f = { t: 0, dur: dur, ev: [], step: null, draw: null, host: host, sh: 0, done: false, resolve: null,
      prevTr: host ? host.style.translate : '', r: r, d: d, o: o, S: clamp(Math.min(r.width, r.height) / 520, 0.55, 1.5) };
    f.at = function (t, fn) { f.ev.push({ t: t, fn: fn, d: false }); };
    f.kick = function (a) { if (f.host) f.sh = Math.max(f.sh, a); };
    f.stop = function (ms) { E.hs = Math.max(E.hs, ms / 1000); };
    var pr = new Promise(function (res) { f.resolve = res; });
    E.fx.push(f); f.promise = pr;
    return f;
  }
  function safe(fn) { return function (opts) { try { var f = fn(opts || {}); return f.promise; } catch (e) { try { teardown(); } catch (e2) {} return Promise.resolve(); } }; }

  /* ============ shelling: Siege Shelling ============ */
  FX.register('shelling', safe(function (opts) {
    var f = make(opts, 1.8), r = f.r, d = f.d, S = f.S, o = f.o;
    var mx = o.x + d * 34 * S, my = o.y - 26 * S, ang = d > 0 ? -PI / 2 + 0.75 : -PI / 2 - 0.75;
    var shells = [], order = [0.5, 0.82, 0.38, 0.68, 0.45, 0.9, 0.6];
    function impact(sh) {
      var x = sh.x1, y = sh.y1, K = sh.big ? 1.75 : 1;
      glow(x, y - 8 * S, 40 * K * S, 110 * K * S, 0.09, WHITE, 0.5, 1);
      glow(x, y - 14 * S, 90 * K * S, 220 * K * S, 0.4, ORANGE, 0.45, 1.2);
      glow(x, y, 120 * K * S, 340 * K * S, 0.28, AMBER, 0.25, 3.2);
      fire(x, y - 14 * S * K, Math.round(7 * K), 26 * S * K, -110 * K, 34 * S * K, 110 * S * K, 0.5, 'fire', 0.62);
      fire(x, y - 30 * S * K, Math.round(2 * K), 10 * S, -260 * K, 30 * S * K, 70 * S * K, 0.42, 'flame', 0.5);
      ring(x, y, 12 * S, 170 * S * K, 0.45, AMBER, 2.4 * S * K, 0.26);
      sparks(x, y - 6 * S, Math.round(20 * K), -PI / 2, PI * 0.95, 260, 760 * K, 0.6, '#ffe0a8', 2 * S, 1100, 1.2);
      debris(x, y, Math.round(7 * K), 220, 560 * K, y + 10 * S, S * (sh.big ? 1.2 : 0.9));
      smoke(x, y - 26 * S * K, Math.round(8 * K), 26 * S * K, 40, -150 * K, 50 * S * K, 170 * S * K, sh.big ? 1.7 : 1.25, 0.85, 'smoke', 40);
      smoke(x, y, Math.round(5 * K), 8 * S, 200, -18, 30 * S, 110 * S * K, 0.9, 0.5, 'dust', 10);
      if (sh.big) { f.stop(75); f.kick(15); }
      else f.kick(sh.i === 0 ? 7 : 4);
    }
    f.at(0, function () {
      glow(mx, my, 10 * S, 70 * S, 0.16, CYAN, 0.8, 1);
      for (var k = 0; k < 14; k++) { var a = Math.random() * TAU, rr = rnd(40, 80) * S; mote(mx + Math.cos(a) * rr, my + Math.sin(a) * rr, -Math.cos(a) * rr * 7, -Math.sin(a) * rr * 7, 0.13, '#bfefff', 2.4 * S); }
    });
    for (var i = 0; i < 7; i++) (function (i) {
      var tf = 0.12 + i * 0.075, big = i === 6;
      var x1 = r.left + r.width * (d > 0 ? order[i] : 1 - order[i]), y1 = r.top + r.height * (big ? 0.76 : rnd(0.6, 0.86));
      if (big) x1 = r.left + r.width * (d > 0 ? 0.64 : 0.36);
      var sh = { i: i, t0: tf, ft: 0.4 + i * 0.012, x0: mx, y0: my, x1: x1, y1: y1, H: r.height * rnd(0.5, 0.7) + 60 * S, big: big, hit: false, acc: 0 };
      shells.push(sh);
      f.at(tf, function () {
        var a2 = ang + rnd(-0.08, 0.08);
        glow(mx, my, 40 * S, 90 * S, 0.09, WHITE, 0.55, 1);
        glow(mx + Math.cos(a2) * 34 * S, my + Math.sin(a2) * 34 * S, 40 * S, 70 * S, 0.11, CYAN, 0.9, 3.6, a2);
        glow(mx, my, 30 * S, 60 * S, 0.1, ICE, 0.6, 3, a2 + PI / 2);
        sparks(mx, my, 7, a2, 0.5, 300, 700, 0.22, '#dff6ff', 1.8 * S, 0, 3);
        smoke(mx + Math.cos(a2) * 20 * S, my + Math.sin(a2) * 20 * S, 3, 10 * S, 50, -40, 18 * S, 70 * S, 0.8, 0.5, 'steam', 30);
        f.kick(3);
      });
    })(i);
    f.step = function (dt, t) {
      for (var k = 0; k < shells.length; k++) {
        var sh = shells[k], u = (t - sh.t0) / sh.ft; if (u < 0 || sh.hit) continue;
        if (u >= 1) { sh.hit = true; impact(sh); continue; }
        sh.acc += dt; if (sh.acc > 0.016) { sh.acc = 0; var x = lerp(sh.x0, sh.x1, u), y = lerp(sh.y0, sh.y1, u) - sh.H * 4 * u * (1 - u); glow(x, y, 16 * S, 4 * S, 0.22, CYAN, 0.55, 1); }
      }
    };
    f.draw = function (c, t, pass) {
      if (!pass) return;
      for (var k = 0; k < shells.length; k++) {
        var sh = shells[k], u = (t - sh.t0) / sh.ft; if (u < 0 || u >= 1) continue;
        c.beginPath();
        for (var j = 0; j <= 8; j++) { var uu = Math.max(0, u - 0.16 + j * 0.02), x = lerp(sh.x0, sh.x1, uu), y = lerp(sh.y0, sh.y1, uu) - sh.H * 4 * uu * (1 - uu); if (j) c.lineTo(x, y); else c.moveTo(x, y); }
        c.lineCap = 'round'; c.strokeStyle = rgb(CYAN); c.globalAlpha = 0.5; c.lineWidth = 6 * S; c.stroke();
        c.strokeStyle = '#fff'; c.globalAlpha = 0.95; c.lineWidth = 1.8 * S; c.stroke();
        var hx = lerp(sh.x0, sh.x1, u), hy = lerp(sh.y0, sh.y1, u) - sh.H * 4 * u * (1 - u), hs = (sh.big ? 60 : 42) * S;
        c.globalAlpha = 1; c.drawImage(gl(ICE), hx - hs / 2, hy - hs / 2, hs, hs);
      }
    };
    return f;
  }));

  /* ============ field: Tactical Field ============ */
  var HEX = []; (function () { for (var k = 0; k < 6; k++) HEX.push(Math.cos(PI / 6 + k * PI / 3), Math.sin(PI / 6 + k * PI / 3)); })();
  FX.register('field', safe(function (opts) {
    var f = make(opts, 1.75), r = f.r, d = f.d, S = f.S, o = f.o;
    var gx = r.left + r.width * (d > 0 ? 0.56 : 0.44), gy = r.top + r.height * 0.8, R = Math.min(r.width * 0.42, 330 * S), SQ = 0.3;
    var hs = R / 6.5, cells = [];
    for (var q = -9; q <= 9; q++) for (var w = -9; w <= 9; w++) {
      var hx = hs * Math.sqrt(3) * (q + w / 2), hy = hs * 1.5 * w, dd = Math.sqrt(hx * hx + hy * hy);
      if (dd < R * 0.94) cells.push(hx, hy, dd / R, Math.random());
    }
    var ox = o.x + d * 20 * S, oy = o.y - 10 * S, T0 = 0.17;
    var pil = []; for (var k = 0; k < 8; k++) { var a = k * TAU / 8 + 0.2; pil.push({ x: gx + Math.cos(a) * R, y: gy + Math.sin(a) * R * SQ, t0: 0.3 + k * 0.035, acc: 0 }); }
    var orbs = []; for (k = 0; k < 6; k++) orbs.push({ x0: gx + rnd(-0.5, 0.5) * R, y0: gy + rnd(-0.2, 0.2) * R * SQ, t0: 0.72 + k * 0.06, ft: 0.42, H: rnd(0.25, 0.45) * r.height, arr: false, acc: 0 });
    f.at(0, function () { glow(ox, oy, 10 * S, 60 * S, 0.14, CYAN, 0.8); });
    f.at(T0, function () {
      f.stop(45); f.kick(9);
      glow(gx, gy, 60 * S, 200 * S, 0.12, WHITE, 0.5, 1.6);
      glow(gx, gy, 120 * S, R * 2.6, 0.5, CYAN, 0.45, 1 / SQ * 0.9);
      ring(gx, gy, 10 * S, R * 1.35, 0.55, CYAN, 6 * S, SQ);
      ring(gx, gy, 10 * S, R * 0.9, 0.4, ICE, 3 * S, SQ, 0, 0.05);
      sparks(gx, gy, 28, -PI / 2, PI * 1.1, 200, 650, 0.5, '#d4f4ff', 2 * S, 900, 1.4);
      smoke(gx, gy, 9, R * 0.3, 260, -16, 30 * S, 120 * S, 0.9, 0.4, 'dust', 10);
    });
    pil.forEach(function (p) { f.at(p.t0, function () { glow(p.x, p.y, 30 * S, 90 * S, 0.25, CYAN, 0.8, 2.4); sparks(p.x, p.y, 5, -PI / 2, 0.6, 200, 600, 0.4, '#e2f8ff', 1.6 * S, 300, 1.5); }); });
    orbs.forEach(function (b) { f.at(b.t0 + b.ft, function () { glow(ox, oy, 20 * S, 70 * S, 0.18, ICE, 0.7); sparks(ox, oy, 4, -PI / 2, TAU, 80, 260, 0.25, '#e2f8ff', 1.4 * S, 0, 3); }); });
    function pos(b, u, out) { out[0] = lerp(b.x0, ox, u); out[1] = lerp(b.y0, oy, u) - b.H * 4 * u * (1 - u); }
    var P2 = [0, 0], macc = 0;
    f.step = function (dt, t) {
      if (t > 0.35 && t < 1.25) { macc += dt; while (macc > 0.012) { macc -= 0.012; var a = Math.random() * TAU, rr = Math.sqrt(Math.random()) * R * 0.95;
        mote(gx + Math.cos(a) * rr, gy + Math.sin(a) * rr * SQ, rnd(-10, 10), -rnd(120, 300) * S, rnd(0.5, 0.9), Math.random() < 0.3 ? '#ffffff' : '#7fd8ff', rnd(1.6, 3.2) * S, 0); } }
      for (var k = 0; k < orbs.length; k++) { var b = orbs[k], u = (t - b.t0) / b.ft; if (u < 0 || u >= 1) continue; b.acc += dt; if (b.acc > 0.016) { b.acc = 0; pos(b, u, P2); glow(P2[0], P2[1], 14 * S, 3 * S, 0.25, CYAN, 0.6); } }
    };
    f.draw = function (c, t, pass) {
      if (!pass) return;
      if (t < T0) { var u0 = t / T0, x0 = lerp(ox, gx, u0), y0 = lerp(oy, gy, u0) - r.height * 0.3 * 4 * u0 * (1 - u0), s0 = 34 * S; c.drawImage(gl(ICE), x0 - s0 / 2, y0 - s0 / 2, s0, s0); return; }
      var u = t - T0, rev = eo(u / 0.38), fade = 1 - clamp((t - 1.3) / 0.42), flick = 0.85 + 0.15 * Math.sin(t * 70);
      c.save(); c.translate(gx, gy); c.scale(1, SQ);
      c.globalAlpha = 0.5 * fade; c.drawImage(gl(CYAN), -R * 1.35, -R * 1.35, R * 2.7, R * 2.7);
      c.lineCap = 'round';
      /* hex grid revealed outward from the centre; a bright band rides the front */
      var front = rev * 1.08;
      c.beginPath();
      for (var k = 0; k < cells.length; k += 4) { var dn = cells[k + 2]; if (dn > front) continue; var hx = cells[k], hy = cells[k + 1], s = hs * 0.9;
        c.moveTo(hx + HEX[0] * s, hy + HEX[1] * s); for (var j = 1; j < 6; j++) c.lineTo(hx + HEX[j * 2] * s, hy + HEX[j * 2 + 1] * s); c.closePath(); }
      c.strokeStyle = rgb(CYAN); c.lineWidth = 1.6 * S / SQ * 0.5; c.globalAlpha = 0.45 * fade * flick; c.stroke();
      c.beginPath();
      for (k = 0; k < cells.length; k += 4) { dn = cells[k + 2]; if (dn > front || dn < front - 0.18 - cells[k + 3] * 0.1) continue; hx = cells[k]; hy = cells[k + 1]; s = hs * 0.82;
        c.moveTo(hx + HEX[0] * s, hy + HEX[1] * s); for (j = 1; j < 6; j++) c.lineTo(hx + HEX[j * 2] * s, hy + HEX[j * 2 + 1] * s); c.closePath(); }
      c.fillStyle = rgb(CYAN); c.globalAlpha = 0.28 * fade * (rev < 1 ? 1 : 0.4 + 0.3 * Math.sin(t * 30)); c.fill();
      c.strokeStyle = '#fff'; c.globalAlpha = 0.7 * fade; c.lineWidth = 1.2 * S; c.stroke();
      /* rings draw on, counter-rotating */
      var rot = t * 0.9;
      c.beginPath(); c.arc(0, 0, R, rot, rot + TAU * rev); c.strokeStyle = rgb(CYAN); c.lineWidth = 9 * S; c.globalAlpha = 0.35 * fade; c.stroke();
      c.strokeStyle = '#fff'; c.lineWidth = 2.6 * S; c.globalAlpha = 0.95 * fade; c.stroke();
      c.beginPath(); c.arc(0, 0, R * 0.8, -rot * 1.4, -rot * 1.4 - TAU * eo((u - 0.06) / 0.4), true); c.strokeStyle = rgb(ICE); c.lineWidth = 2 * S; c.globalAlpha = 0.8 * fade; c.stroke();
      c.beginPath(); c.arc(0, 0, R * 0.32, 0, TAU * eo((u - 0.1) / 0.3)); c.lineWidth = 3 * S; c.stroke();
      /* tick ring */
      c.beginPath(); var tr = rot * 0.5;
      for (k = 0; k < 60; k++) { var ta = tr + k * TAU / 60; if (k / 60 > rev) break; var l1 = k % 5 ? 1.05 : 1.03; c.moveTo(Math.cos(ta) * R * l1, Math.sin(ta) * R * l1); c.lineTo(Math.cos(ta) * R * 1.12, Math.sin(ta) * R * 1.12); }
      c.strokeStyle = rgb(ICE); c.lineWidth = 2 * S; c.globalAlpha = 0.7 * fade; c.stroke();
      /* scanner sweep */
      var sa = u * 5.2;
      for (k = 0; k < 4; k++) { c.beginPath(); c.moveTo(0, 0); c.arc(0, 0, R * 0.98, sa - 0.18 * (k + 1), sa); c.closePath(); c.fillStyle = rgb(CYAN); c.globalAlpha = 0.1 * fade * rev; c.fill(); }
      c.restore();
      /* light pillars from the rim */
      var bm = beam(CYAN);
      for (k = 0; k < pil.length; k++) {
        var p = pil[k], pu = t - p.t0; if (pu < 0) continue;
        var h = r.height * 0.95 * eo5(pu / 0.28), wpx = 34 * S * (1 - 0.7 * clamp((pu - 0.25) / 0.7)) * (0.9 + 0.1 * Math.sin(t * 50 + k)), al = fade * (1 - clamp((pu - 0.5) / 0.5));
        if (al <= 0) continue;
        c.globalAlpha = al; c.drawImage(bm, p.x - wpx / 2, p.y - h, wpx, h);
        c.globalAlpha = al * 0.8; var bs = 46 * S; c.drawImage(gl(CYAN), p.x - bs, p.y - bs * 0.3, bs * 2, bs * 0.6);
      }
      /* cannonballs rise from the field back into the cannon */
      for (k = 0; k < orbs.length; k++) { var b = orbs[k], ou = (t - b.t0) / b.ft; if (ou < 0 || ou >= 1) continue; pos(b, ou, P2); var os = 26 * S; c.globalAlpha = 1; c.drawImage(gl(ICE), P2[0] - os / 2, P2[1] - os / 2, os, os); }
      /* centre core */
      var cs = 70 * S * (1 + 0.1 * Math.sin(t * 40)); c.globalAlpha = fade * 0.8; c.drawImage(gl(ICE), gx - cs / 2, gy - cs / 2 * 0.6, cs, cs * 0.6);
    };
    return f;
  }));

  /* ============ tiger: Secret Tiger Art 'Fierce Tiger' ============ */
  FX.register('tiger', safe(function (opts) {
    var f = make(opts, 1.25), r = f.r, d = f.d, S = f.S, o = f.o;
    var tx = r.left + r.width * (d > 0 ? 0.6 : 0.4), ty = r.top + r.height * 0.5, L = Math.min(r.width, r.height) * 0.78;
    var sx = o.x + d * 30 * S, sy = o.y - 10 * S, AMB = rgb(AMBER), GLD = rgb(GOLD), ORG = rgb(ORANGE);
    var th = [{ t: 0.07, dy: -46 }, { t: 0.15, dy: 36 }, { t: 0.23, dy: -4 }].map(function (q) {
      var ex = tx + d * 40 * S, ey = ty + q.dy * S, a = Math.atan2(ey - sy, ex - sx); return { t: q.t, ex: ex + Math.cos(a) * 60 * S, ey: ey + Math.sin(a) * 60 * S, hx: ex, hy: ey, a: a };
    });
    var RK = 0.36, claws = [];
    var ax = tx - d * L * 0.36, ay = ty - L * 0.5, bx = tx + d * L * 0.3, by = ty + L * 0.5;
    var dx = bx - ax, dy = by - ay, dl = Math.sqrt(dx * dx + dy * dy), nx = -dy / dl, ny = dx / dl, sa = Math.atan2(dy, dx);
    for (var k = 0; k < 4; k++) {
      var off = (k - 1.5) * 38 * S, bow = L * 0.16 * d;
      claws.push({ t0: RK + k * 0.022, ax: ax + nx * off, ay: ay + ny * off, qx: (ax + bx) / 2 + nx * (off + bow), qy: (ay + by) / 2 + ny * (off + bow), bx: bx + nx * off, by: by + ny * off, W: (k === 1 || k === 2 ? 11 : 8.5) * S });
    }
    f.at(0, function () {
      glow(sx, sy, 20 * S, 60 * S, 0.12, GOLD, 0.9, 3, th[0].a);
      for (var k = 0; k < 12; k++) { var a = Math.random() * TAU, rr = rnd(40, 90) * S; mote(sx + Math.cos(a) * rr, sy + Math.sin(a) * rr, -Math.cos(a) * rr * 8, -Math.sin(a) * rr * 8, 0.1, '#ffe6a6', 2.4 * S); }
    });
    th.forEach(function (q, i) {
      f.at(q.t + 0.045, function () {
        glow(q.hx, q.hy, 40 * S, 110 * S, 0.14, AMBER, 0.6);
        glow(q.hx, q.hy, 30 * S, 160 * S, 0.12, WHITE, 0.45, 3.5, q.a);
        sparks(q.hx, q.hy, 12, q.a, 0.9, 300, 900, 0.35, '#ffe2a0', 2 * S, 500, 2);
        ring(q.hx + Math.cos(q.a) * 16 * S, q.hy + Math.sin(q.a) * 16 * S, 6 * S, 70 * S, 0.28, GOLD, 3 * S, 0.36, q.a);
        f.kick(4 + i * 2);
      });
    });
    f.at(RK + 0.06, function () {
      f.stop(78); f.kick(17);
      glow(tx, ty, 80 * S, 280 * S, 0.16, WHITE, 0.45, 1);
      glow(tx, ty, 160 * S, 420 * S, 0.45, ORANGE, 0.32, 1);
      sparks(tx, ty, 46, sa, 1.1, 300, 1200, 0.55, '#ffe8b8', 2.4 * S, 700, 1.6);
      for (var k = 0; k < claws.length; k++) { var cl = claws[k];
        for (var j = 0; j < 12; j++) { var u = 0.1 + j * 0.07, iu = 1 - u, x = iu * iu * cl.ax + 2 * iu * u * cl.qx + u * u * cl.bx, y = iu * iu * cl.ay + 2 * iu * u * cl.qy + u * u * cl.by;
          mote(x, y, Math.cos(sa) * rnd(60, 260) + rnd(-40, 40), Math.sin(sa) * rnd(60, 260) - rnd(40, 160), rnd(0.4, 0.8), j & 1 ? '#ffd27a' : '#ff9a3c', rnd(1.6, 3.2) * S, 120);
          if (j % 4 === 1) fire(x, y, 1, 4 * S, -70, 16 * S, 40 * S, 0.4, 'flame', 0.55); } }
    });
    f.draw = function (c, t, pass) {
      if (!pass) return;
      for (var i = 0; i < th.length; i++) {
        var q = th[i], u = (t - q.t) / 0.05; if (u < 0) continue;
        var head = eo(u), tail = ei((t - q.t - 0.03) / 0.16), al = 1 - clamp((t - q.t - 0.08) / 0.14);
        if (al <= 0 || tail >= head) continue;
        var mxp = (sx + q.ex) / 2, myp = (sy + q.ey) / 2;
        slash3(c, sx, sy, mxp, myp, q.ex, q.ey, tail, head, 9 * S, 1, AMB, al);
        if (head < 1) { var hx = lerp(sx, q.ex, head), hy = lerp(sy, q.ey, head); c.globalAlpha = al; c.drawImage(gl(GOLD), hx - 30 * S, hy - 30 * S, 60 * S, 60 * S); }
      }
      for (i = 0; i < claws.length; i++) {
        var cl = claws[i], v = (t - cl.t0); if (v < 0) continue;
        var h = eo(v / 0.09), tl = ei((v - 0.05) / 0.3), a = 1 - clamp((v - 0.3) / 0.25);
        if (tl < h && a > 0) slash3(c, cl.ax, cl.ay, cl.qx, cl.qy, cl.bx, cl.by, tl, h, cl.W, 0, ORG, a * 0.8);
        /* the scar: a thin hot line that lingers and cools */
        var sc = clamp((v - 0.06) / 0.05) * (1 - clamp((v - 0.12) / 0.6));
        if (sc > 0) { c.fillStyle = GLD; c.globalAlpha = sc * 0.8; if (taper(c, cl.ax, cl.ay, cl.qx, cl.qy, cl.bx, cl.by, 0.04, 0.98, cl.W * 0.22, 0)) c.fill(); }
      }
    };
    return f;
  }));

  /* ============ wrath: Heaven's Wrath (Thousand Blossoms) ============ */
  FX.register('wrath', safe(function (opts) {
    var f = make(opts, 1.85), r = f.r, d = f.d, S = f.S;
    var cx = r.left + r.width * (d > 0 ? 0.56 : 0.44), gy = r.top + r.height * 0.8, skyY = Math.max(r.top, 0) + r.height * 0.06;
    var ux = d * 0.26, uy = 1, ul = Math.sqrt(ux * ux + uy * uy); ux /= ul; uy /= ul;
    var GLD = rgb(GOLD), PG = rgb(PALEGOLD), lances = [], BIG = 0.98;
    for (var i = 0; i < 26; i++) {
      var lx = r.left + r.width * (d > 0 ? rnd(0.3, 0.95) : rnd(0.05, 0.7)), ly = r.top + r.height * rnd(0.42, 0.88), Ld = r.height * 0.9 + 100 * S;
      lances.push({ t0: 0.16 + i * 0.028 + rnd(-0.01, 0.01), ft: 0.11, x1: lx, y1: ly, x0: lx - ux * Ld, y0: ly - uy * Ld, len: rnd(160, 250) * S, W: rnd(4, 6.5) * S, hit: false });
    }
    var big = { t0: BIG - 0.09, ft: 0.09, x1: cx, y1: gy, x0: cx - ux * 0.4 * r.height, y0: gy - r.height * 1.05, len: r.height * 0.7, W: 17 * S };
    f.at(0, function () {
      glow(cx, skyY, 20 * S, 120 * S, 0.3, GOLD, 0.8);
      glow(cx, skyY, 10 * S, 70 * S, 0.3, PALEGOLD, 0.6, 8, 0); glow(cx, skyY, 10 * S, 50 * S, 0.3, PALEGOLD, 0.5, 8, PI / 2);
      for (var k = 0; k < 18; k++) { var a = Math.random() * TAU, rr = rnd(60, 130) * S; mote(cx + Math.cos(a) * rr, skyY + Math.sin(a) * rr, -Math.cos(a) * rr * 5, -Math.sin(a) * rr * 5, 0.18, '#ffe9b0', 2.6 * S); }
    });
    f.at(BIG, function () {
      f.stop(85); f.kick(19);
      glow(cx, gy - 30 * S, 120 * S, 320 * S, 0.14, WHITE, 0.5);
      glow(cx, gy - 40 * S, 200 * S, 520 * S, 0.7, GOLD, 0.32, 1.3);
      ring(cx, gy, 20 * S, r.width * 0.55, 0.65, GOLD, 9 * S, 0.28);
      ring(cx, gy, 20 * S, r.width * 0.32, 0.5, PALEGOLD, 4 * S, 0.28, 0, 0.08);
      sparks(cx, gy - 10 * S, 60, -PI / 2, PI * 1.05, 300, 1300, 0.8, '#fff0c0', 2.4 * S, 800, 1.3);
      petals(cx, gy - 30 * S, 34, 200, 700, GOLD, S);
      smoke(cx, gy, 10, 40 * S, 300, -20, 40 * S, 170 * S, 1, 0.35, 'dust', 10);
    });
    f.step = function (dt, t) {
      for (var k = 0; k < lances.length; k++) {
        var L = lances[k]; if (L.hit || t < L.t0 + L.ft) continue; L.hit = true;
        glow(L.x1, L.y1, 30 * S, 90 * S, 0.2, GOLD, 0.65); glow(L.x1, L.y1, 20 * S, 120 * S, 0.12, WHITE, 0.4, 3.5, 0);
        sparks(L.x1, L.y1, 9, -PI / 2, PI * 0.9, 150, 520, 0.45, '#ffe7a8', 1.8 * S, 700, 1.5);
        petals(L.x1, L.y1, 3, 80, 260, GOLD, S * 0.8);
        ring(L.x1, L.y1, 6 * S, 60 * S, 0.35, GOLD, 2.6 * S, 0.3);
        f.kick(3);
      }
    };
    function lance(c, L, t) {
      var u = (t - L.t0) / L.ft; if (u < 0) return;
      var hu = ei(Math.min(1, u)), hx = lerp(L.x0, L.x1, hu), hy = lerp(L.y0, L.y1, hu), dx = L.x1 - L.x0, dy = L.y1 - L.y0, dl = Math.sqrt(dx * dx + dy * dy);
      var ll = L.len * (u < 1 ? 1 : Math.max(0, 1 - (t - L.t0 - L.ft) / 0.12)), al = u < 1 ? 1 : 1 - clamp((t - L.t0 - L.ft) / 0.25);
      if (al > 0 && ll > 2) { var tx0 = hx - dx / dl * ll, ty0 = hy - dy / dl * ll; slash3(c, tx0, ty0, (tx0 + hx) / 2, (ty0 + hy) / 2, hx, hy, 0, 1, L.W, 1, GLD, al); }
      if (u >= 1) { /* a short pillar of light where it struck */
        var pa = 1 - clamp((t - L.t0 - L.ft) / 0.35); if (pa > 0) { var bw = L.W * 5, bh = L.len * 1.3; c.globalAlpha = pa * 0.8; c.drawImage(beam(GOLD), L.x1 - bw / 2, L.y1 - bh, bw, bh); }
      }
    }
    f.draw = function (c, t, pass) {
      if (!pass) return;
      /* the sky seal: a slowly turning golden cross-star where the spear light comes from */
      var sk = clamp(t / 0.15) * (1 - clamp((t - 1.05) / 0.4));
      if (sk > 0) { var ss = 120 * S; c.globalAlpha = sk * 0.7; c.drawImage(gl(GOLD), cx - ss / 2, skyY - ss / 2, ss, ss);
        c.save(); c.translate(cx, skyY); c.rotate(t * 0.8); c.globalAlpha = sk * 0.5; c.drawImage(gl(PALEGOLD), -ss * 1.6, -ss * 0.08, ss * 3.2, ss * 0.16); c.rotate(PI / 2); c.drawImage(gl(PALEGOLD), -ss * 1.6, -ss * 0.08, ss * 3.2, ss * 0.16); c.restore(); }
      for (var k = 0; k < lances.length; k++) lance(c, lances[k], t);
      lance(c, big, t);
      /* the lotus of light: two rings of petals open upward from the impact, Thousand Blossoms */
      var u = t - BIG; if (u < 0) return;
      var op = eo5(u / 0.3), fd = 1 - clamp((u - 0.4) / 0.42);
      if (fd <= 0) return;
      var gs = r.width * 0.5 * op; c.globalAlpha = fd * 0.55; c.drawImage(gl(GOLD), cx - gs, gy - gs * 0.25, gs * 2, gs * 0.5);
      var bw = 90 * S * (1 - 0.6 * clamp(u / 0.6)), bh = r.height * 1.15; c.globalAlpha = fd * 0.9; c.drawImage(beam(GOLD), cx - bw / 2, gy - bh, bw, bh);
      for (var layer = 0; layer < 2; layer++) {
        var n = layer ? 5 : 9, Lp = r.height * (layer ? 0.3 : 0.46) * (0.45 + 0.55 * op), spread = (layer ? 0.75 : 1.45) * (0.15 + 0.85 * op);
        for (var j = 0; j < n; j++) {
          var a = -PI / 2 + (j / (n - 1) - 0.5) * 2 * spread, ex = cx + Math.cos(a) * Lp, ey = gy + Math.sin(a) * Lp * 0.92;
          var qx = cx + Math.cos(a) * Lp * 0.5, qy = gy + Math.sin(a) * Lp * 0.46;
          var pw = Lp * (layer ? 0.17 : 0.13);
          if (!taper(c, cx, gy, qx, qy, ex, ey, 0, 1, pw, 0)) continue;
          c.fillStyle = GLD; c.globalAlpha = fd * 0.16; c.fill();
          c.strokeStyle = PG; c.lineWidth = 2.2 * S; c.globalAlpha = fd * 0.85; c.stroke();
          if (taper(c, cx, gy, qx, qy, ex, ey, 0.05, 0.9, pw * 0.22, 0)) { c.fillStyle = '#fff'; c.globalAlpha = fd * 0.35; c.fill(); }
        }
      }
    };
    return f;
  }));

  /* ============ eun: the nine-tailed fox's foxfire ============ */
  FX.register('eun', safe(function (opts) {
    var f = make(opts, 1.7), r = f.r, S = f.S;
    var cx = r.left + r.width * 0.5, cy = r.top + r.height * 0.54, rx = Math.min(r.width * 0.46, 520 * S), ry = Math.min(r.height * 0.42, 380 * S);
    var B = 0.3, LIL = rgb(LILAC), PALELIL = [226, 214, 255], orbs = [], HN = 14;
    for (var k = 0; k < 9; k++) orbs.push({ a: -PI / 2 + k * TAU / 9, tl: 1.06 + k * 0.025, acc: 0, x: cx, y: cy, burst: false, bob: Math.random() * TAU, hx: new Float32Array(HN), hy: new Float32Array(HN), hn: 0, hacc: 0 });
    var tails = []; for (k = 0; k < 9; k++) tails.push({ a: -PI / 2 + (k - 4) * 0.36 + rnd(-0.05, 0.05), L: rnd(0.85, 1.05), ph: Math.random() * TAU });
    var gacc = 0;
    f.at(B, function () {
      f.stop(40); f.kick(7);
      glow(cx, cy, 60 * S, 300 * S, 0.16, WHITE, 0.45);
      glow(cx, cy, 120 * S, Math.max(rx, ry) * 2.4, 0.6, VIOLET, 0.4);
      ring(cx, cy, 30 * S, rx * 1.15, 0.55, LILAC, 5 * S, ry / rx);
      ring(cx, cy, 20 * S, rx * 0.7, 0.45, WHITE, 2.4 * S, ry / rx, 0, 0.06);
      sparks(cx, cy, 34, 0, TAU, 250, 900, 0.5, '#efe4ff', 2 * S, 0, 2);
      fire(cx, cy, 10, 30 * S, -80, 50 * S, 130 * S, 0.45, 'fox', 0.9);
    });
    f.step = function (dt, t) {
      if (t < B) { gacc += dt; while (gacc > 0.008) { gacc -= 0.008; var a = Math.random() * TAU, rr = rnd(0.55, 0.85) * rx, sw = 1.6;
        mote(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr * (ry / rx), (-Math.cos(a) - Math.sin(a) * sw) * rr * 2.6, (-Math.sin(a) + Math.cos(a) * sw) * rr * 2.6 * (ry / rx), 0.3, Math.random() < 0.4 ? '#ffffff' : '#c9b2ff', rnd(2.4, 4.2) * S);
        if (Math.random() < 0.25) { var gp = glow(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr * (ry / rx), 14 * S, 4 * S, 0.3, LILAC, 0.6); gp.vx = -Math.cos(a) * rr * 3; gp.vy = -Math.sin(a) * rr * 3 * (ry / rx); } } }
      for (var k = 0; k < orbs.length; k++) {
        var o = orbs[k]; if (t < B || o.burst) continue;
        var q = eo((t - B) / 0.26), ang = o.a + (t - B) * 2.1, lo = ei((t - o.tl) / 0.24), rad = q + lo * 0.9;
        o.x = cx + Math.cos(ang) * rx * rad; o.y = cy + Math.sin(ang) * ry * rad + Math.sin(t * 6 + o.bob) * 6 * S;
        if (t >= o.tl + 0.24) { o.burst = true;
          glow(o.x, o.y, 30 * S, 110 * S, 0.3, LILAC, 0.7);
          sparks(o.x, o.y, 10, ang, 2.4, 120, 480, 0.45, '#efe6ff', 1.6 * S, -60, 2);
          for (var j = 0; j < 6; j++) mote(o.x, o.y, rnd(-60, 60), rnd(-160, -40), rnd(0.5, 0.9), '#dccfff', rnd(1.6, 3) * S, -30);
          fire(o.x, o.y, 3, 12 * S, -90, 40 * S, 80 * S, 0.4, 'fox', 0.8);
          continue; }
        o.hacc += dt; if (o.hacc > 0.016 || !o.hn) { o.hacc = 0; for (var h = HN - 1; h > 0; h--) { o.hx[h] = o.hx[h - 1]; o.hy[h] = o.hy[h - 1]; } o.hx[0] = o.x; o.hy[0] = o.y; if (o.hn < HN) { if (!o.hn) for (h = 1; h < HN; h++) { o.hx[h] = o.x; o.hy[h] = o.y; } o.hn++; } }
        o.acc += dt;
        while (o.acc > 0.02) { o.acc -= 0.02; fire(o.x, o.y + 2 * S, 1, 6 * S, -170, 26 * S, 10 * S, 0.26, 'fox', 0.4); }
      }
    };
    f.draw = function (c, t, pass) {
      if (!pass) return;
      /* gather core */
      var gc = t < B ? ei(t / B) : 1 - clamp((t - B) / 0.5);
      if (gc > 0) { var gs = 200 * S * (0.3 + gc); c.globalAlpha = gc * 0.7; c.drawImage(gl(LILAC), cx - gs / 2, cy - gs / 2, gs, gs); c.drawImage(TX.fox[(t * 30 | 0) % 4], cx - gs * 0.25, cy - gs * 0.35, gs * 0.5, gs * 0.5); }
      /* nine tails: tapered white-lilac ribbons fanning out behind the host, swaying */
      var gr = eo((t - B) / 0.38), tf = 1 - clamp((t - 1.08) / 0.4);
      if (t > B && tf > 0) {
        for (var k = 0; k < tails.length; k++) {
          var tl = tails[k], L = Math.min(r.height * 0.62, ry * 1.5) * tl.L * gr, sw = Math.sin(t * 3.4 + tl.ph) * 0.35 + 0.25 * (k < 4 ? -1 : k > 4 ? 1 : 0);
          var a = tl.a + sw * 0.25, ex = cx + Math.cos(a) * L, ey = cy + 20 * S + Math.sin(a) * L;
          var na = a + PI / 2, bow = L * 0.32 * (k < 4 ? -1 : 1) * (0.6 + 0.4 * Math.sin(t * 4.1 + tl.ph));
          var qx = cx + Math.cos(a) * L * 0.55 + Math.cos(na) * bow, qy = cy + 20 * S + Math.sin(a) * L * 0.55 + Math.sin(na) * bow;
          var bx0 = cx, by0 = cy + 20 * S, gS = gl(PALELIL);
          for (var j = 1; j <= 26; j++) {
            var u = j / 26, iu = 1 - u, px = iu * iu * bx0 + 2 * iu * u * qx + u * u * ex, py = iu * iu * by0 + 2 * iu * u * qy + u * u * ey;
            var sz = L * 0.42 * Math.pow(Math.sin(PI * (0.1 + 0.85 * u)), 0.9) * (0.45 + 0.55 * u) + 8 * S;
            c.globalAlpha = tf * 0.19; c.drawImage(gS, px - sz / 2, py - sz / 2, sz, sz);
          }
          c.beginPath(); c.moveTo(bx0, by0); c.quadraticCurveTo(qx, qy, ex, ey); c.strokeStyle = '#f2ecff'; c.lineCap = 'round';
          c.globalAlpha = tf * 0.12; c.lineWidth = 8 * S; c.stroke(); c.globalAlpha = tf * 0.22; c.lineWidth = 1.4 * S; c.stroke();
          var ts = 36 * S * gr; c.globalAlpha = tf * 0.8; c.drawImage(TX.fox[(t * 20 + k | 0) % 5], ex - ts / 2, ey - ts * 0.7, ts, ts);
        }
      }
      /* foxfire cores */
      for (k = 0; k < orbs.length; k++) {
        var o = orbs[k]; if (t < B || o.burst) continue;
        /* comet tail from the position history: wide lilac then a thin white core */
        c.lineCap = 'round';
        for (var h = 1; h < o.hn; h++) { var q = 1 - h / HN; c.beginPath(); c.moveTo(o.hx[h - 1], o.hy[h - 1]); c.lineTo(o.hx[h], o.hy[h]);
          c.strokeStyle = LIL; c.globalAlpha = 0.35 * q; c.lineWidth = 22 * S * q; c.stroke(); c.strokeStyle = '#fff'; c.globalAlpha = 0.6 * q; c.lineWidth = 5 * S * q; c.stroke(); }
        var s = 26 * S * (1 + 0.15 * Math.sin(t * 30 + k)), fr = ((t * 24 + k) | 0) % 5; c.globalAlpha = 0.75;
        c.drawImage(gl(VIOLET), o.x - s, o.y - s, s * 2, s * 2); c.globalAlpha = 1; c.drawImage(TX.fox[fr], o.x - s * 0.8, o.y - s * 1.1, s * 1.6, s * 1.6);
      }
    };
    return f;
  }));
})();

  });

  window.SkillFX = FX;
})();
