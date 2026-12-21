/* Skill effects for the Elsword page (built from fxlab/final/<family>/<family>.js; edit those, then rebuild).
   window.SkillFX.play(name, opts) -> Promise; opts { host, rect, origin {x,y}, dir, reduced, color? }.
   Resolves at once for reduced or unknown names, never throws. Each family runs in its own scope against a
   private registry; only the listed names are kept. */
(function () {
  'use strict';
  var REG = {};
  /* keep the strike origin on screen with room to travel: the cut-in art can put it near the far edge on phones */
  function fit(opts) {
    try {
      var W = innerWidth, H = innerHeight, dir = opts.dir === -1 ? -1 : 1, o = opts.origin, n = {}, k;
      for (k in opts) n[k] = opts[k]; n.dir = dir;
      if (o) { var x = o.x, y = Math.max(H * 0.2, Math.min(H * 0.8, o.y));
        x = dir > 0 ? Math.max(W * 0.06, Math.min(x, W * 0.45)) : Math.min(W * 0.94, Math.max(x, W * 0.55)); n.origin = { x: x, y: y }; }
      return n;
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

  /* ======================= swords: sonic, shockwave, berserker ======================= */
  load(['sonic', 'shockwave', 'berserker'], function () {
/* swords.js : Elsword SWORDS family (sonic, shockwave, berserker)
   WebGL2 fragment-shader VFX: SDF crescents, fbm energy, HDR float buffer, 3-level bloom,
   pooled instanced particles (sparks, debris, dust), refraction rings.
   One persistent lazy GL canvas, detached when idle. Canvas2D fallback when WebGL2 fails. */
(function(){
 'use strict';
 var W=window;

 /* -- math */
 function clamp(x,a,b){return x<a?a:x>b?b:x;}
 function sat(x){return clamp(x,0,1);}
 function sstep(a,b,x){var t=sat((x-a)/(b-a));return t*t*(3-2*t);}
 function eo3(x){x=sat(x);return 1-Math.pow(1-x,3);}
 function eoX(x){x=sat(x);return x>=1?1:1-Math.pow(2,-9*x);}
 function mulberry(a){return function(){a|=0;a=a+0x6D2B79F5|0;var t=Math.imul(a ^ a>>>15,1|a);t=t+Math.imul(t ^ t>>>7,61|t)^ t;return((t ^ t>>>14)>>>0)/4294967296;};}
 function now(){return performance.now();}

 /* -- GLSL */
 var VS_FULL='#version 300 es\nvoid main(){vec2 p=vec2(float((gl_VertexID<<1)&2),float(gl_VertexID&2));gl_Position=vec4(p*2.-1.,0.,1.);}';

 var HEAD='#version 300 es\nprecision highp float;\n'+
  'uniform vec2 uView;uniform float uScale;uniform float uT;uniform float uDir;\n'+
  'uniform vec4 uA;uniform vec4 uB;uniform vec4 uC;uniform vec4 uD;\nout vec4 o;\n'+
  'float h21(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}\n'+
  'float h11(float x){return fract(sin(x*127.1)*43758.5453);}\n'+
  'float vn(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h21(i),h21(i+vec2(1,0)),f.x),mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x),f.y);}\n'+
  'float fbm(vec2 p){float s=0.,a=.5;for(int i=0;i<4;i++){s+=a*vn(p);p=p*2.07+vec2(3.1,1.7);a*=.5;}return s/.9375;}\n'+
  'vec2 cssP(){vec2 f=gl_FragCoord.xy/uScale;return vec2(f.x,uView.y-f.y);}\n'+
  'vec2 loc(vec2 p,vec2 c){vec2 q=p-c;q.x*=uDir;return q;}\n'+
  'vec3 ramp(float I,vec3 k){return 1.-exp(-max(I,0.)*k)+vec3(max(I-1.6,0.)*.35);}\n'+
  'float segD(vec2 p,vec2 a,vec2 b,out float h){vec2 pa=p-a,ba=b-a;h=clamp(dot(pa,ba)/dot(ba,ba),0.,1.);return length(pa-ba*h);}\n'+
  /* angular smear of a swung blade around a pivot: 0 = up, + = forward */
  'float sweepF(vec2 q,float th,float th0,float R,float thick,float t,out float core){core=0.;\n'+
  'float rad=length(q);float ang=atan(q.x,-q.y);float bh=th-ang;\n'+
  'if(bh<-.08||ang<th0-.4||rad>R+thick*.5||rad<R*.15)return 0.;\n'+
  'float lead=smoothstep(-.08,0.,bh);float st=smoothstep(th0-.4,th0+.3,ang);\n'+
  'float tw=thick*(.35+.65*exp(-max(bh,0.)*1.1));float rb=R-rad;\n'+
  'float band=rb>0.?exp(-rb/(tw+1.)):exp(rb/(tw*.04+.8));band*=smoothstep(R*.2,R*.6,rad);\n'+
  'float tr=exp(-max(bh,0.)/1.1);float n=fbm(vec2(rad/(R*.03),ang*1.3-t*.7));\n'+
  'core=exp(-abs(rb-tw*.05)/(tw*.035+.7))*exp(-max(bh,0.)/.55)*lead*st;\n'+
  'return band*tr*lead*st*(.35+1.*n*n*1.4);}\n'+
  /* ground ring seen in perspective: bright leading edge, soft interior */
  'float ringF(vec2 q,float R,float w,float sq){float r=length(vec2(q.x,q.y*sq));float d=r-R;\n'+
  'return d>0.?exp(-d/(w*.18+.5)):(exp(d/(w*.35+.5))*.55+exp(d/(w*2.2+.5))*.3);}\n'+
  'float troughF(vec2 q,float R,float w,float sq){float r=length(vec2(q.x,q.y*sq));float d=r-R+w*1.3;return exp(-d*d/(w*w*.9+1.));}\n';

 /* Sonic Blade (Lord Knight): glint, release, huge crimson crescent wave crossing the screen */
 var FS_SONIC=HEAD+
  'float cres(vec2 q,float Rc,float A,float W,float sm,float t,bool det,out float core,out float dark){core=0.;dark=0.;\n'+
  'vec2 c=vec2(q.x+Rc,q.y);float r=length(c);float a=atan(c.y,c.x);float aa=abs(a)/A;\n'+
  'if(aa>=1.||c.x<0.)return 0.;\n'+
  'float tp=pow(cos(aa*1.5708),1.25);float w=W*tp+.8;float dr=r-Rc;\n'+
  'float n=det?fbm(vec2(a*16./A,r/W*.5-t*7.)):.55;\n'+
  'dr+=(n-.5)*w*.22;\n'+
  'float front=exp(-max(dr,0.)/(w*.035+.45));\n'+
  'float body=dr<0.?exp(dr/(w*.42)):front;\n'+
  'float smr=dr<0.?exp(dr/(w*sm)):0.;\n'+
  'core=exp(-abs(dr+w*.06)/(w*.035+.55))*tp;\n'+
  'dark=(dr<0.?exp(dr/(w*1.3)):front)*tp;\n'+
  'return (body*(.45+.95*n)+smr*.55*n*n*n*2.)*tp;}\n'+
  'void main(){vec2 p=cssP();float t=uT*.001;vec3 add=vec3(0.);float al=0.;float U=uC.z;\n'+
  'if(uA.w>.001){vec2 q=loc(p,uA.xy);float Rc=uA.z;float Wd=Rc*.30;\n'+
  'if(abs(q.y)<Rc*.95&&q.x>-Rc*1.25&&q.x<Wd*1.5){float c1,d1,c2,d2,c3,d3;\n'+
  'float b1=cres(q,Rc,1.05,Wd,uB.z,t,true,c1,d1);\n'+
  'float b2=cres(q+vec2(Rc*.2,0.),Rc*.94,1.,Wd*.7,1.3,t,false,c2,d2);\n'+
  'float b3=cres(q+vec2(Rc*.4,0.),Rc*.88,.95,Wd*.5,1.3,t,false,c3,d3);\n'+
  'float m=1.;if(uB.w>0.){float nn=fbm(q/(Rc*.085)+vec2(7.,3.));m=smoothstep(uB.w-.06,uB.w+.1,nn);}\n'+
  'float E=(b1+.34*b2+.16*b3)*uA.w*m;float C=(c1+.25*c2)*uA.w*m;\n'+
  'add+=ramp(E*1.25,vec3(2.3,.36,.24))+vec3(.95,.94,1.)*C*1.7;\n'+
  /* compressed-air line just ahead of the edge (refraction-like) */
  'vec2 cc=vec2(q.x+Rc,q.y);float pr=length(cc)-Rc;float pa=abs(atan(cc.y,cc.x))/1.05;\n'+
  'if(pa<1.&&cc.x>0.){float tp=cos(pa*1.5708);add+=vec3(.55,.6,.75)*exp(-abs(pr-Wd*.28*tp)/1.6)*.22*tp*uA.w*m;}\n'+
  'al=clamp((d1+.35*d2)*.45*uA.w*m,0.,.55);}}\n'+
  'vec2 g=loc(p,uC.xy);float rad=length(g);float ang=atan(g.y,g.x);\n'+
  'if(uB.x>.001){float st=pow(vn(vec2(ang*26.,rad/U*2.5+t*16.)),11.)*smoothstep(U*.55,U*.06,rad)*smoothstep(0.,U*.03,rad);\n'+
  'float orb=exp(-rad/(U*.03));add+=ramp((st*2.+orb*1.7)*uB.x,vec3(2.,.5,.35));}\n'+
  'if(uB.y>.001){float an=exp(-abs(g.y)/(U*.004+.8))*exp(-abs(g.x)/(U*.9));float rr=exp(-rad/(U*.055));\n'+
  'add+=uB.y*(vec3(1.,.72,.66)*an*1.3+vec3(1.,.85,.8)*rr*.5);}\n'+
  'o=vec4(add+vec3(.10,0.,.015)*al,al);}\n';

 /* Shockwave (Blade Master): downward slash, slam with hit-stop, ground ring, blade-wave running along the ground */
 var FS_SHOCK=HEAD+
  'void main(){vec2 p=cssP();float t=uT*.001;float U=uA.w;vec3 add=vec3(0.);float al=0.;\n'+
  'const vec3 KB=vec3(.42,.95,2.6);\n'+
  'if(uB.y>.001){vec2 q=loc(p,uD.xy);float core;float e=sweepF(q,uB.x,uD.w,uD.z,uD.z*.3,t,core);\n'+
  'add+=ramp(e*uB.y*1.5,KB)+vec3(.9,.95,1.)*core*uB.y*1.5;al=max(al,clamp(e*uB.y*.4,0.,.45));}\n'+
  'vec2 q=loc(p,uA.xy);float gy=p.y-uA.z;float h=-gy;\n'+
  'if(uB.w>.001){float R=uB.z,w=U*.035,sq=3.6;\n'+
  'float rr=ringF(q,R*1.01,w,sq),rg=ringF(q,R,w,sq),rb=ringF(q,R*.99,w,sq);\n'+
  'add+=vec3(rr*.35,rg*.75,rb*1.3)*uB.w*1.1+vec3(pow(rg,5.))*uB.w*.7;\n'+
  'al=max(al,troughF(q,R,w,sq)*uB.w*.38);}\n'+
  'float wx=uC.x;\n'+
  'if(uC.y>.001){float H=uC.z;\n'+
  'if(h>-U*.08&&h<H*1.15&&q.x>wx-U*1.3&&q.x<wx+U*.2){float hn=clamp(h/H,0.,1.);\n'+
  'float xf=wx-pow(hn,1.6)*H*.45;float w=U*.055*(1.-hn*.6)+1.;\n'+
  'float n=fbm(vec2(h/(U*.045)-t*8.,(q.x-wx)/(U*.15)));\n'+
  'float d=q.x-xf+(n-.5)*w*.6;\n'+
  'float tv=smoothstep(H*1.02,H*.45,h)*smoothstep(-U*.035,U*.01,h);\n'+
  'float front=d>0.?exp(-d/(w*.05+.5)):exp(d/(w*.55));\n'+
  'float wisp=d<0.?exp(d/(w*7.))*pow(fbm(vec2(d/(U*.25)+t*3.,h/(U*.012)-t*2.)),4.)*3.2:0.;\n'+
  'float core=exp(-abs(d+w*.07)/(w*.035+.55));\n'+
  'float E=(front*(.45+.9*n)+wisp)*tv*uC.y;\n'+
  'add+=ramp(E*1.3,KB)+vec3(.85,.93,1.)*core*tv*uC.y*1.6;\n'+
  'al=max(al,clamp((d<0.?exp(d/(w*1.4)):front)*tv*uC.y*.42,0.,.5));}\n'+
  'float bh=wx-q.x;\n'+
  'if(bh>0.&&q.x>-U*.05){float age=bh/(U*2.4);\n'+
  'float sc=exp(-abs(gy)/(1.2+U*.005))*exp(-age*3.)*(.4+vn(vec2(q.x*.07,t*3.)));\n'+
  'add+=ramp(sc*uC.y*1.3,KB);\n'+
  'float cw=U*.2;float ci=floor(q.x/cw);vec2 sp=vec2(q.x,gy);\n'+
  'for(int k=-1;k<=1;k++){float cc=ci+float(k);float hh=h11(cc*7.13+3.);\n'+
  'if(cc<1.||hh<.28)continue;float cx=(cc+.5)*cw+(hh-.5)*cw*.5;float ag=(wx-cx)/(U*2.4);if(ag<0.)continue;\n'+
  'float life=exp(-ag*5.)*smoothstep(0.,.012,ag);if(life<.01)continue;\n'+
  'float Ls=U*(.2+.32*h11(cc*3.7+1.));float an=(.22+.4*h11(cc*1.9))*(hh>.62?1.:-1.);\n'+
  'vec2 dv=vec2(sin(an),-cos(an));float hs;float ds=segD(sp,vec2(cx,0.)-dv*Ls*.12,vec2(cx,0.)+dv*Ls*.88,hs);\n'+
  'float tap=sin(hs*3.1416);float lw=.8+U*.0035*tap;\n'+
  'add+=(vec3(.86,.95,1.)*exp(-ds/lw)*tap*1.7+ramp(exp(-ds/(lw*6.))*tap*.9,KB))*life;\n'+
  'if(hh>.78){vec2 d2=vec2(-dv.x,dv.y);float h2;float ds2=segD(sp,vec2(cx,0.)-d2*Ls*.1,vec2(cx,0.)+d2*Ls*.75,h2);float t2=sin(h2*3.1416);\n'+
  'add+=(vec3(.86,.95,1.)*exp(-ds2/(.8+U*.0035*t2))*t2*1.5+ramp(exp(-ds2/6.)*t2*.6,KB))*life;}\n'+
  '}}}\n'+
  'float a2=0.;\n'+
  'if(uC.w>.001&&h>-U*.05&&h<U*.6){float bh=wx-q.x;\n'+
  'float reach=smoothstep(-U*.12,U*.1,bh)*smoothstep(-U*.35,0.,q.x);float imp=exp(-length(q*vec2(1.,2.))/(U*.45));\n'+
  'float cover=max(reach,imp);\n'+
  'if(cover>.01){float hD=U*(.05+.17*min(max(bh,0.)/(U*1.2),1.))*(.6+.8*fbm(vec2(q.x/(U*.22),t*.5)));\n'+
  'float dn=fbm(vec2(q.x/(U*.16)-t*.6,h/(U*.085)+t*1.2));\n'+
  'float mk=smoothstep(hD,hD*.15,h)*smoothstep(-U*.05,U*.015,h)*cover;\n'+
  'a2=smoothstep(.42,.8,dn)*mk*uC.w*.55*exp(-max(bh,0.)/(U*1.8));\n'+
  'add+=vec3(.3,.55,1.)*a2*exp(-max(bh,0.)/(U*.18))*.6;}}\n'+
  'float A=1.-(1.-al)*(1.-a2);\n'+
  'o=vec4(add+vec3(.01,.03,.08)*al*(1.-a2)+vec3(.34,.38,.46)*a2,A);}\n';

 /* Berserker Blade (Blade Master): Nasod arm charges a giant steel blade, overhead slam, ring */
 var FS_BERSERK=HEAD+
  'void main(){vec2 p=cssP();float t=uT*.001;float U=uD.w;vec3 add=vec3(0.);float al=0.;\n'+
  'const vec3 KB=vec3(.38,.9,2.7);\n'+
  'vec2 q=loc(p,uA.xy);float rad=length(q);\n'+
  'if(uB.z>.001){float core;float e=sweepF(q,uA.w,uB.w,uA.z,uA.z*.2,t,core);float m=1.;\n'+
  'if(uD.z>0.){float nn=fbm(q/(U*.065)+vec2(2.,9.));m=smoothstep(uD.z-.06,uD.z+.1,nn);}\n'+
  'add+=(ramp(e*uB.z*1.2,KB)+vec3(.9,.96,1.)*core*uB.z*1.5)*m;al=max(al,clamp(e*uB.z*.5*m,0.,.5));}\n'+
  /* blade frame: s along the blade, c across (c>0 = cutting edge, leading the swing) */
  'float sa=0.;vec3 sc=vec3(0.);\n'+
  'if(uB.x>.001){float th=uA.w;vec2 d=vec2(sin(th),-cos(th));vec2 nr=vec2(-d.y,d.x);\n'+
  'float s=dot(q,d),c=dot(q,nr);float Lc=uA.z*uB.y;float Wb=U*.062;\n'+
  'if(s>-U*.1&&s<Lc+U*.12&&abs(c)<Wb*5.){\n'+
  'float tp=clamp((Lc-s)/(Wb*3.4),0.,1.);float hw=Wb*(.62+.38*smoothstep(0.,U*.2,s))*sqrt(tp)*smoothstep(-U*.05,U*.02,s)+.5;\n'+
  'float sg=c/hw;float n=fbm(vec2(s/(U*.05)-t*11.,sg*.8));\n'+
  /* steel body: dark spine facet, lit edge facet, ridge, brushed grain, travelling sheen */
  'float body=clamp(hw-abs(c)+.5,0.,1.)*smoothstep(-U*.03,U*.01,s)*mix(smoothstep(Lc,Lc*.82,s),1.,step(.999,uB.y));\n'+
  'if(body>0.){float ed=step(-.22,sg);\n'+
  'vec3 col=mix(vec3(.05,.065,.1),vec3(.2,.25,.33),ed*(.55+.45*(sg+.22)/1.22));\n'+
  'col=mix(col,vec3(.5,.6,.74),smoothstep(.55,.82,sg)*.65);\n'+
  'col*=.8+.4*vn(vec2(s/(U*.5),sg*10.));\n'+
  'col+=vec3(.42,.5,.62)*exp(-abs(sg+.22)*30.)*.6+vec3(.25,.35,.5)*exp(-(sg+1.)*9.)*.5;\n'+
  'float sp=(s-(fract(t*1.35)*1.5-.25)*Lc)/(U*.11)+sg*.9;col+=vec3(.75,.85,1.)*exp(-sp*sp)*(.25+.6*ed);\n'+
  'float vn2=exp(-abs(sg+.6)*14.)*smoothstep(U*.06,U*.16,s)*smoothstep(Lc*.82,Lc*.6,s)*(.3+pow(vn(vec2(s/(U*.07)-t*16.,3.)),2.)*1.4);\n'+
  'add+=vec3(.35,.8,1.)*vn2*uB.x*.9;\n'+
  'sa=body*clamp(uB.x*1.3,0.,.96);sc=col*sa;}\n'+
  /* hot energy cutting edge, outer glow, forming tip */
  'float dE=hw-c;float edge=exp(-abs(dE-1.)/(1.+U*.0035))*step(0.,sg+.3);\n'+
  'float outer=c>hw?exp(-(c-hw)/(U*.022))*(.45+.9*n):0.;float back=exp(-abs(hw+c)/(1.+U*.002))*.22;\n'+
  'float tipg=exp(-length(vec2(s-Lc,c))/(U*.035))*(1.6-uB.y);\n'+
  'float E=(edge*1.15+outer*.5+back+tipg)*uB.x;\n'+
  'float sgm=s/(U*.025);float i0=floor(sgm);float tk=floor(t*24.);float j=mix(h21(vec2(i0,tk)),h21(vec2(i0+1.,tk)),fract(sgm))*2.-1.;\n'+
  'float sd=h21(vec2(floor(s/(U*.3)),tk+7.))>.5?1.:-1.;float lc=abs(c-sd*hw*(1.7+.9*j));\n'+
  'float lon=step(.62,h21(vec2(floor(s/(U*.07)),tk+3.)));\n'+
  'float lt=exp(-lc/.8)*lon*step(uB.z,.01)*smoothstep(Lc,Lc*.8,s)*uB.x;\n'+
  'add+=ramp(E,KB)+vec3(.92,.98,1.)*edge*uB.x*.7+vec3(.7,.86,1.)*lt;\n'+
  'al=max(al,clamp(exp(-max(abs(c)-hw,0.)/(U*.03))*.3*uB.x,0.,.3));}}\n'+
  'float ch=uC.x;\n'+
  'if(ch>.001){float ang=atan(q.y,q.x);\n'+
  'float st=pow(vn(vec2(ang*26.,rad/U*2.5+t*13.)),11.)*smoothstep(U*.6,U*.08,rad)*smoothstep(0.,U*.03,rad);\n'+
  'float orb=exp(-rad/(U*.04))*(.8+.4*vn(vec2(t*30.,0.)));float arcs=0.;\n'+
  'for(int k=0;k<3;k++){float fk=float(k);float tk=floor(t*22.+fk*.37);float a0=h11(tk*1.3+fk*5.1)*6.2832;\n'+
  'float jit=(vn(vec2(rad/(U*.03)+fk*7.,tk))-.5)*.9;float da=abs(mod(ang-a0-jit+3.1416,6.2832)-3.1416)*rad;\n'+
  'arcs+=exp(-da/1.)*smoothstep(U*.38*ch,U*.05,rad);}\n'+
  'add+=ramp((st*1.4+orb*1.6)*ch,KB)+vec3(.8,.9,1.)*arcs*ch*1.3;}\n'+
  'vec2 qi=loc(p,uD.xy);\n'+
  'if(uC.y>.001){float ri=length(qi);float an=exp(-abs(qi.y)/(U*.005+.8))*exp(-abs(qi.x)/U);\n'+
  'add+=uC.y*(vec3(.75,.88,1.)*an*1.25+vec3(.85,.92,1.)*exp(-ri/(U*.09))*.5);}\n'+
  'if(uC.w>.001){float R=uC.z,w=U*.04,sq=3.4;float rr=ringF(qi,R*1.01,w,sq),rg=ringF(qi,R,w,sq),rb=ringF(qi,R*.99,w,sq);\n'+
  'add+=vec3(rr*.35,rg*.75,rb*1.3)*uC.w*1.1+vec3(pow(rg,5.))*uC.w*.7;al=max(al,troughF(qi,R,w,sq)*uC.w*.38);}\n'+
  'o=vec4(add+sc+vec3(0.,.02,.07)*al*(1.-sa),1.-(1.-al)*(1.-sa));}\n';

 /* particles: stretched additive streaks + alpha smoke/debris */
 var VS_PART='#version 300 es\nlayout(location=0) in vec2 aC;layout(location=1) in vec4 aPV;layout(location=2) in vec4 aPr;layout(location=3) in vec4 aCol;\n'+
  'uniform vec2 uView;out vec2 vUV;out vec4 vCol;out float vK;\n'+
  'void main(){vec2 v=aPV.zw;float sp=length(v);vec2 d=sp>1e-3?v/sp:vec2(1.,0.);vec2 n=vec2(-d.y,d.x);\n'+
  'float sz=aPr.x;float len=max(sz,sz+sp*aPr.y);\n'+
  'vec2 p=aPV.xy-d*(len-sz)*.5+d*aC.x*len*.5+n*aC.y*sz*.5;\n'+
  'vUV=aC;vCol=aCol;vK=aPr.w;gl_Position=vec4(p.x/uView.x*2.-1.,1.-p.y/uView.y*2.,0.,1.);}';
 var FS_PART='#version 300 es\nprecision mediump float;in vec2 vUV;in vec4 vCol;in float vK;out vec4 o;\n'+
  'float h21(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}\n'+
  'float vn(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h21(i),h21(i+vec2(1,0)),f.x),mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x),f.y);}\n'+
  'void main(){if(vK<.5){float a=max(0.,1.-vUV.y*vUV.y);a*=a;float al=max(0.,1.-vUV.x*vUV.x);float hd=mix(.25,1.,vUV.x*.5+.5);\n'+
  'float I=a*al*hd*vCol.a;o=vec4(vCol.rgb*I+vec3(I*I*.25),0.);}\n'+
  'else{float r=length(vUV);float nz=vn(vUV*2.2+vec2(vK*37.,vK*11.));float a=smoothstep(1.,.15,r+(nz-.5)*.55)*vCol.a;o=vec4(vCol.rgb*a,a);}}';

 var FS_DOWN='#version 300 es\nprecision highp float;uniform sampler2D uTex;uniform vec2 uSrcT;uniform vec2 uDst;uniform float uThr;out vec4 o;\n'+
  'void main(){vec2 uv=gl_FragCoord.xy/uDst;vec3 c=(texture(uTex,uv+vec2(-1.,-1.)*uSrcT).rgb+texture(uTex,uv+vec2(1.,-1.)*uSrcT).rgb+texture(uTex,uv+vec2(-1.,1.)*uSrcT).rgb+texture(uTex,uv+vec2(1.,1.)*uSrcT).rgb)*.25;\n'+
  'float m=max(c.r,max(c.g,c.b));c*=smoothstep(uThr,uThr+.45,m);\n'+
  'c+=(fract(52.9829*fract(dot(gl_FragCoord.xy,vec2(.06711,.00584))))-.5)/255.*step(.002,m);o=vec4(max(c,0.),1.);}';
 var FS_BLUR='#version 300 es\nprecision highp float;uniform sampler2D uTex;uniform vec2 uStep;uniform vec2 uDst;out vec4 o;\n'+
  'void main(){vec2 uv=gl_FragCoord.xy/uDst;vec3 c=texture(uTex,uv).rgb*.227027;\n'+
  'c+=(texture(uTex,uv+uStep*1.3846).rgb+texture(uTex,uv-uStep*1.3846).rgb)*.3162162;\n'+
  'c+=(texture(uTex,uv+uStep*3.2307).rgb+texture(uTex,uv-uStep*3.2307).rgb)*.0702703;o=vec4(c,1.);}';
 var FS_COMP='#version 300 es\nprecision highp float;uniform sampler2D uM;uniform sampler2D uB1;uniform sampler2D uB2;uniform sampler2D uB3;uniform vec2 uDst;uniform vec3 uK;out vec4 o;\n'+
  'void main(){vec2 uv=gl_FragCoord.xy/uDst;vec4 m=texture(uM,uv);vec3 c=m.rgb+(texture(uB1,uv).rgb*uK.x+texture(uB2,uv).rgb*uK.y+texture(uB3,uv).rgb*uK.z)*(1.-.75*smoothstep(.7,.95,m.a));\n'+
  'vec3 k=step(.8,c);c=mix(c,.8+.2*(1.-exp(-(c-.8)/.2)),k);float a=clamp(m.a,0.,1.);\n'+
  /* triangular dither against 8-bit banding in soft glows */
  'vec2 g=gl_FragCoord.xy;float d=fract(52.9829*fract(dot(g,vec2(.06711,.00584))))+fract(52.9829*fract(dot(g+17.,vec2(.06711,.00584))))-1.;\n'+
  'c=max(c+d/255.,0.);o=vec4(c,clamp(a+d/255.*step(.004,a),0.,1.));}';

 /* -- engine */
 var MAXP=720,PF=12;
 var E={ok:null,gl:null,cv:null,progs:{},fx:[],raf:0,last:0,w:0,h:0,s:1,vw:0,vh:0,
  tex:{},fbo:{},half:false,vaoP:null,vaoE:null,ibuf:null,idata:new Float32Array(MAXP*PF),acc:0};
 var P={x:new Float32Array(MAXP),y:new Float32Array(MAXP),vx:new Float32Array(MAXP),vy:new Float32Array(MAXP),
  life:new Float32Array(MAXP),max:new Float32Array(MAXP),sz:new Float32Array(MAXP),gr:new Float32Array(MAXP),
  st:new Float32Array(MAXP),dr:new Float32Array(MAXP),gv:new Float32Array(MAXP),k:new Float32Array(MAXP),
  r:new Float32Array(MAXP),g:new Float32Array(MAXP),b:new Float32Array(MAXP),a:new Float32Array(MAXP),tb:new Float32Array(MAXP),ptr:0};

 function spawn(x,y,vx,vy,life,sz,st,dr,gv,kind,r,g,b,a,gr,tb){
  var i=P.ptr;P.ptr=(P.ptr+1)%MAXP;
  P.x[i]=x;P.y[i]=y;P.vx[i]=vx;P.vy[i]=vy;P.life[i]=life;P.max[i]=life;P.sz[i]=sz;P.st[i]=st;
  P.dr[i]=dr;P.gv[i]=gv;P.k[i]=kind;P.r[i]=r;P.g[i]=g;P.b[i]=b;P.a[i]=a;P.gr[i]=gr||0;P.tb[i]=tb||0;
 }
 function simP(dt,tt){
  for(var i=0;i<MAXP;i++){
   if(P.life[i]<=0)continue;
   P.life[i]-=dt;
   var f=Math.exp(-P.dr[i]*dt);
   if(P.tb[i]>0){P.vx[i]+=Math.sin(P.y[i]*.021+tt*2.3+i)*P.tb[i]*dt;P.vy[i]+=Math.cos(P.x[i]*.017+tt*1.7+i*1.3)*P.tb[i]*dt;}
   P.vx[i]*=f;P.vy[i]=P.vy[i]*f+P.gv[i]*dt;
   P.x[i]+=P.vx[i]*dt;P.y[i]+=P.vy[i]*dt;P.sz[i]+=P.gr[i]*dt;
  }
 }
 function packP(){
  var d=E.idata,n=0;
  for(var i=0;i<MAXP;i++){
   if(P.life[i]<=0)continue;
   var lf=P.life[i]/P.max[i],o=n*PF,sm=P.k[i]>=.5;
   var fade=sm?Math.min(1,(1-lf)*6)*lf:Math.pow(lf,.6);
   d[o]=P.x[i];d[o+1]=P.y[i];d[o+2]=P.vx[i];d[o+3]=P.vy[i];
   d[o+4]=P.sz[i];d[o+5]=P.st[i];d[o+6]=lf;d[o+7]=P.k[i];
   d[o+8]=P.r[i];d[o+9]=P.g[i];d[o+10]=P.b[i];d[o+11]=P.a[i]*fade;n++;
  }
  return n;
 }

 function compile(gl,vs,fs){
  function sh(t,s){var o=gl.createShader(t);gl.shaderSource(o,s);gl.compileShader(o);if(!gl.getShaderParameter(o,gl.COMPILE_STATUS)){var m=gl.getShaderInfoLog(o);gl.deleteShader(o);throw new Error(m);}return o;}
  var p=gl.createProgram();gl.attachShader(p,sh(gl.VERTEX_SHADER,vs));gl.attachShader(p,sh(gl.FRAGMENT_SHADER,fs));gl.linkProgram(p);
  if(!gl.getProgramParameter(p,gl.LINK_STATUS))throw new Error(gl.getProgramInfoLog(p));
  var u={},n=gl.getProgramParameter(p,gl.ACTIVE_UNIFORMS);
  for(var i=0;i<n;i++){var nm=gl.getActiveUniform(p,i).name;u[nm]=gl.getUniformLocation(p,nm);}
  return{p:p,u:u};
 }
 var SRC={sonic:FS_SONIC,shockwave:FS_SHOCK,berserker:FS_BERSERK};
 function prog(name){
  if(!E.progs[name])E.progs[name]=compile(E.gl,name==='part'?VS_PART:VS_FULL,
   name==='part'?FS_PART:name==='down'?FS_DOWN:name==='blur'?FS_BLUR:name==='comp'?FS_COMP:SRC[name]);
  return E.progs[name];
 }

 function initGL(){
  if(E.ok&&E.gl&&!E.gl.isContextLost())return true;
  if(E.ok===false)return false;
  if(E.gl){E.progs={};E.tex={};E.fbo={};}
  try{
   var cv=document.createElement('canvas');
   cv.setAttribute('aria-hidden','true');
   cv.style.cssText='position:fixed;left:0;top:0;width:100vw;height:100vh;pointer-events:none;z-index:2147483000;';
   var gl=cv.getContext('webgl2',{alpha:true,premultipliedAlpha:true,antialias:false,depth:false,stencil:false,powerPreference:'high-performance'});
   if(!gl){E.ok=false;return false;}
   E.cv=cv;E.gl=gl;
   E.half=!!gl.getExtension('EXT_color_buffer_float');
   E.vaoE=gl.createVertexArray();
   E.vaoP=gl.createVertexArray();gl.bindVertexArray(E.vaoP);
   var qb=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,qb);
   gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,1,-1,-1,1,1,1]),gl.STATIC_DRAW);
   gl.enableVertexAttribArray(0);gl.vertexAttribPointer(0,2,gl.FLOAT,false,0,0);
   E.ibuf=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,E.ibuf);gl.bufferData(gl.ARRAY_BUFFER,E.idata.byteLength,gl.DYNAMIC_DRAW);
   var st=PF*4;
   for(var a=1;a<=3;a++){gl.enableVertexAttribArray(a);gl.vertexAttribPointer(a,4,gl.FLOAT,false,st,(a-1)*16);gl.vertexAttribDivisor(a,1);}
   gl.bindVertexArray(null);
   ['part','down','blur','comp'].forEach(prog);
   E.ok=true;return true;
  }catch(e){E.ok=false;return false;}
 }
 function mkTarget(key,w,h){
  var gl=E.gl,t=E.tex[key];
  if(t&&t.w===w&&t.h===h)return;
  if(t){gl.deleteTexture(t.t);gl.deleteFramebuffer(E.fbo[key]);}
  var tx=gl.createTexture();gl.bindTexture(gl.TEXTURE_2D,tx);
  if(E.half)gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA16F,w,h,0,gl.RGBA,gl.HALF_FLOAT,null);
  else gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA8,w,h,0,gl.RGBA,gl.UNSIGNED_BYTE,null);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
  var fb=gl.createFramebuffer();gl.bindFramebuffer(gl.FRAMEBUFFER,fb);gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,tx,0);
  if(E.half&&gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE){E.half=false;gl.deleteTexture(tx);gl.deleteFramebuffer(fb);E.tex[key]=null;return mkTarget(key,w,h);}
  E.tex[key]={t:tx,w:w,h:h};E.fbo[key]=fb;
 }
 function sizeUp(){
  var vw=W.innerWidth,vh=W.innerHeight,s=Math.min(W.devicePixelRatio||1,2);
  var cap=760000;if(vw*vh*s*s>cap)s=Math.sqrt(cap/(vw*vh));
  var w=Math.max(2,Math.round(vw*s)),h=Math.max(2,Math.round(vh*s));
  E.vw=vw;E.vh=vh;E.s=w/vw;
  if(E.cv.width!==w||E.cv.height!==h){E.cv.width=w;E.cv.height=h;}
  E.w=w;E.h=h;
  var w1=Math.max(1,w>>1),h1=Math.max(1,h>>1),w2=Math.max(1,w>>2),h2=Math.max(1,h>>2),w3=Math.max(1,w>>3),h3=Math.max(1,h>>3);
  mkTarget('m',w,h);mkTarget('l1',w1,h1);mkTarget('l2',w2,h2);mkTarget('l2b',w2,h2);mkTarget('l3',w3,h3);mkTarget('l3b',w3,h3);
 }
 function pass(pr,key,w,h){var gl=E.gl;gl.bindFramebuffer(gl.FRAMEBUFFER,key?E.fbo[key]:null);gl.viewport(0,0,w,h);gl.useProgram(pr.p);}
 function bindT(pr,name,key,unit){var gl=E.gl;gl.activeTexture(gl.TEXTURE0+unit);gl.bindTexture(gl.TEXTURE_2D,E.tex[key].t);gl.uniform1i(pr.u[name],unit);}

 function render(){
  var gl=E.gl,i;
  gl.bindVertexArray(E.vaoE);
  gl.bindFramebuffer(gl.FRAMEBUFFER,E.fbo.m);gl.viewport(0,0,E.w,E.h);
  gl.clearColor(0,0,0,0);gl.clear(gl.COLOR_BUFFER_BIT);
  gl.enable(gl.BLEND);gl.blendFunc(gl.ONE,gl.ONE_MINUS_SRC_ALPHA);
  for(i=0;i<E.fx.length;i++){
   var f=E.fx[i],pr=prog(f.name);gl.useProgram(pr.p);
   gl.uniform2f(pr.u.uView,E.vw,E.vh);gl.uniform1f(pr.u.uScale,E.s);gl.uniform1f(pr.u.uT,f.te*1000);gl.uniform1f(pr.u.uDir,f.g.dir);
   gl.uniform4fv(pr.u.uA,f.A);gl.uniform4fv(pr.u.uB,f.B);gl.uniform4fv(pr.u.uC,f.C);gl.uniform4fv(pr.u.uD,f.D);
   gl.drawArrays(gl.TRIANGLES,0,3);
  }
  var n=packP();
  if(n){
   var pp=prog('part');gl.useProgram(pp.p);gl.uniform2f(pp.u.uView,E.vw,E.vh);
   gl.bindVertexArray(E.vaoP);gl.bindBuffer(gl.ARRAY_BUFFER,E.ibuf);gl.bufferSubData(gl.ARRAY_BUFFER,0,E.idata,0,n*PF);
   gl.drawArraysInstanced(gl.TRIANGLE_STRIP,0,4,n);gl.bindVertexArray(E.vaoE);
  }
  gl.disable(gl.BLEND);
  var t=E.tex,d=prog('down'),b=prog('blur'),c=prog('comp');
  pass(d,'l1',t.l1.w,t.l1.h);bindT(d,'uTex','m',0);gl.uniform2f(d.u.uSrcT,1/t.m.w,1/t.m.h);gl.uniform2f(d.u.uDst,t.l1.w,t.l1.h);gl.uniform1f(d.u.uThr,.22);gl.drawArrays(gl.TRIANGLES,0,3);
  pass(d,'l2',t.l2.w,t.l2.h);bindT(d,'uTex','l1',0);gl.uniform2f(d.u.uSrcT,1/t.l1.w,1/t.l1.h);gl.uniform2f(d.u.uDst,t.l2.w,t.l2.h);gl.uniform1f(d.u.uThr,.0);gl.drawArrays(gl.TRIANGLES,0,3);
  blur2('l2','l2b',b);
  pass(d,'l3',t.l3.w,t.l3.h);bindT(d,'uTex','l2',0);gl.uniform2f(d.u.uSrcT,1/t.l2.w,1/t.l2.h);gl.uniform2f(d.u.uDst,t.l3.w,t.l3.h);gl.uniform1f(d.u.uThr,.0);gl.drawArrays(gl.TRIANGLES,0,3);
  blur2('l3','l3b',b);
  pass(c,null,E.w,E.h);bindT(c,'uM','m',0);bindT(c,'uB1','l1',1);bindT(c,'uB2','l2',2);bindT(c,'uB3','l3',3);
  gl.uniform2f(c.u.uDst,E.w,E.h);gl.uniform3f(c.u.uK,.32,.5,.75);
  gl.clearColor(0,0,0,0);gl.clear(gl.COLOR_BUFFER_BIT);gl.drawArrays(gl.TRIANGLES,0,3);
 }
 function blur2(a,tmp,b){
  var gl=E.gl,t=E.tex[a];
  pass(b,tmp,t.w,t.h);bindT(b,'uTex',a,0);gl.uniform2f(b.u.uStep,1/t.w,0);gl.uniform2f(b.u.uDst,t.w,t.h);gl.drawArrays(gl.TRIANGLES,0,3);
  pass(b,a,t.w,t.h);bindT(b,'uTex',tmp,0);gl.uniform2f(b.u.uStep,0,1/t.h);gl.uniform2f(b.u.uDst,t.w,t.h);gl.drawArrays(gl.TRIANGLES,0,3);
 }

 /* host shake (only the host, restored afterwards) */
 var baseT=new WeakMap();
 function hostBase(h){var b=baseT.get(h);if(!b){b={t:h.style.transform||'',n:0};baseT.set(h,b);}return b;}
 function applyShake(f){
  if(!f.host||!f.sh)return;
  var k=(f.t-f.sh.t0)/f.sh.dur;
  if(k>=1){f.host.style.transform=f.sh.base.t;f.sh=null;return;}
  if(k<0)return;
  var a=f.sh.amp*(1-k)*(1-k);
  f.host.style.transform=f.sh.base.t+' translate3d('+(a*Math.sin(f.t*97+1.3)).toFixed(2)+'px,'+(a*f.sh.vy*Math.cos(f.t*83+.4)).toFixed(2)+'px,0)';
 }

 function warp(f){
  var t=f.t,te=t;
  for(var i=0;i<f.stops.length;i++){var s=f.stops[i];te-=.92*clamp(t-s[0],0,s[1]);}
  return te;
 }
 function frame(ts){
  E.raf=0;
  try{
   var tn=ts||now(),dt=Math.min(Math.max((tn-E.last)/1000,0),.05);E.last=tn;
   var rate=1,done=[];
   for(var i=0;i<E.fx.length;i++){
    var f=E.fx[i];f.t+=dt;
    var te=warp(f),dte=te-f.te;f.te=te;
    for(var j=0;j<f.stops.length;j++){var s=f.stops[j];if(f.t>=s[0]&&f.t<s[0]+s[1])rate=.08;}
    f.spec.update(f,te,dte);
    applyShake(f);
    if(te>=f.spec.dur)done.push(f);
   }
   E.acc+=dt*rate;var steps=0,h=1/120;
   while(E.acc>=h&&steps<10){simP(h,tn/1000);E.acc-=h;steps++;}
   if(steps>=10)E.acc=0;
   render();
   for(i=0;i<done.length;i++)finish(done[i]);
   if(E.fx.length)E.raf=requestAnimationFrame(frame);else stopAll();
  }catch(err){killAll();}
 }
 function finish(f){
  var k=E.fx.indexOf(f);if(k>=0)E.fx.splice(k,1);
  if(f.host){if(f.sh)f.sh=null;var b=baseT.get(f.host);if(b&&--b.n<=0){f.host.style.transform=b.t;baseT.delete(f.host);}}
  try{f.resolve();}catch(e){}
 }
 function stopAll(){
  if(E.raf)cancelAnimationFrame(E.raf);E.raf=0;
  for(var i=0;i<MAXP;i++)P.life[i]=0;
  if(E.cv&&E.cv.parentNode)E.cv.parentNode.removeChild(E.cv);
 }
 function killAll(){var l=E.fx.slice();for(var i=0;i<l.length;i++)finish(l[i]);E.fx.length=0;stopAll();}

 function geo(o){
  var r=o.rect||(o.host&&o.host.getBoundingClientRect())||{left:0,top:0,width:W.innerWidth,height:W.innerHeight,right:W.innerWidth,bottom:W.innerHeight};
  var dir=o.dir===-1?-1:1;
  var ox=o.origin?o.origin.x:(dir>0?r.left+r.width*.2:r.left+r.width*.8);
  var oy=o.origin?o.origin.y:r.top+r.height*.55;
  var U=clamp(Math.min(r.height*.95,r.width*.75),170,560);
  return{r:r,vw:W.innerWidth,vh:W.innerHeight,dir:dir,ox:ox,oy:oy,U:U,top:r.top};
 }
 function run(name,opts,build){
  if(!opts||opts.reduced)return Promise.resolve();
  var ok=false;try{ok=initGL();}catch(e){ok=false;}
  if(ok)try{prog(name);}catch(e){ok=false;}
  if(!ok)return fallback(name,opts);
  return new Promise(function(resolve){
   try{
    var g=geo(opts),spec=build(g,mulberry((Math.random()*1e9)|0));
    var f={name:name,g:g,spec:spec,t:0,te:0,host:opts.host||null,resolve:resolve,sh:null,
     A:new Float32Array(4),B:new Float32Array(4),C:new Float32Array(4),D:new Float32Array(4),em:{},fl:{}};
    var off=0;f.stops=(spec.stops||[]).map(function(s){var r=[s[0]+off,s[1]];off+=s[1]*.92;return r;});
    f.shake=function(amp,dur,vy){if(!f.host)return;var b=hostBase(f.host);f.sh={t0:f.t,dur:dur,amp:amp,vy:vy||1,base:b};};
    f.emit=function(key,rate,dt){var a=(f.em[key]||0)+rate*dt;var n=Math.floor(a);f.em[key]=a-n;return n;};
    f.once=function(key){if(f.fl[key])return false;f.fl[key]=1;return true;};
    if(f.host){hostBase(f.host).n++;f.sh=null;}
    sizeUp();
    if(!E.cv.parentNode)document.body.appendChild(E.cv);
    E.fx.push(f);
    if(!E.raf){E.last=now();E.raf=requestAnimationFrame(frame);}
   }catch(e){killAll();resolve();}
  });
 }

 /* -- effects */
 function buildSonic(g,rnd){
  // phones: size from the viewport height so the wave stays huge on a narrow screen
  var T0=.15,TR=1.0,dir=g.dir,U=Math.max(g.U,Math.min(g.vh*.5,g.vw*1.1));
  var edge=dir>0?g.vw:0,R0=U*.58;
  // travel until the front has crossed the screen edge, so the crescent flies across and out
  var dist=Math.max(U*.8,Math.abs(edge-g.ox)+R0*.55),lastCx=g.ox,hitX=g.ox+dir*dist*.45;
  return{dur:1.4,stops:[[T0,.045]],
   update:function(f,te,dt){
    var u=sat((te-T0)/TR),pr=1-Math.pow(1-u,1.45);
    var cx=g.ox+dir*(U*.1+dist*pr);
    var pop=te<T0?.6:.62+.38*eo3((te-T0)/.1);
    var Rc=R0*(pop+.14*u);
    var inten=te<T0?0:sat((te-T0)/.025)*(1-sstep(.7,1,u)*.5);
    var dis=sstep(.68,1,u)*.92;
    var gat=te<T0?Math.pow(te/T0,1.5):Math.exp(-(te-T0)/.05);
    var fl=te>=T0?Math.exp(-(te-T0)/.07):0;
    var sm=1.5+4.5*sat((te-T0)/.08)*(1-u*.6);
    f.A[0]=cx;f.A[1]=g.oy;f.A[2]=Rc;f.A[3]=inten;
    f.B[0]=gat;f.B[1]=fl;f.B[2]=sm;f.B[3]=dis;
    f.C[0]=g.ox;f.C[1]=g.oy;f.C[2]=U;
    var vwave=dt>0?(cx-lastCx)/dt:0;lastCx=cx;
    var i,n,a,c;
    if(te<T0){// gather embers
     n=f.emit('g',140,dt);
     for(i=0;i<n;i++){a=rnd()*6.283;var rr=U*(.25+rnd()*.4),lf=.12+rnd()*.08;
      spawn(g.ox+Math.cos(a)*rr,g.oy+Math.sin(a)*rr,-Math.cos(a)*rr/lf,-Math.sin(a)*rr/lf,lf,1.6+rnd(),.025,0,0,0,1,.45,.3,1.4);}
    }
    if(te>=T0&&f.once('launch')){
     for(i=0;i<46;i++){a=(rnd()-.5)*1.3;var sp=500+rnd()*1100;c=rnd();
      spawn(g.ox+dir*U*.08,g.oy+(rnd()-.5)*U*.3,dir*Math.cos(a)*sp,Math.sin(a)*sp,.25+rnd()*.35,1.4+rnd()*2,.035,3.5,300,0,1,.5+c*.45,.35+c*.5,1.6);}
     for(i=0;i<7;i++)spawn(g.ox+dir*U*.05,g.oy+(rnd()-.5)*U*.4,dir*(60+rnd()*120),(rnd()-.5)*60,.7+rnd()*.4,U*(.12+rnd()*.1),0,2,-30,1+rnd()*.5,.22,.06,.07,.35,U*.25,60);
    }
    if(inten>.2&&u<.88){// sparks shed from the leading edge and tips
     n=f.emit('e',260,dt);
     for(i=0;i<n;i++){a=(rnd()*2-1)*1.0;var lx=Rc*Math.cos(a)-Rc,ly=Rc*Math.sin(a);c=rnd();
      spawn(cx+dir*lx,g.oy+ly,dir*(vwave*dir*.3+(rnd()-.3)*260),ly/Rc*260+(rnd()-.5)*140,.22+rnd()*.4,1.2+rnd()*2.2,.04,3,220,0,1,.3+c*.55,.2+c*.45,1.3+rnd());}
    }
    if((cx-hitX)*dir>0&&inten>.3&&f.once('hit')){
     f.shake(Math.min(7,U*.02),.2,.6);
     for(i=0;i<34;i++){a=(rnd()-.5)*2.4;var s2=300+rnd()*700;c=rnd();
      spawn(hitX,g.oy+(rnd()-.5)*U*.6,dir*Math.cos(a)*s2,Math.sin(a)*s2,.3+rnd()*.3,1.3+rnd()*1.8,.03,3,500,0,1,.55+c*.4,.4+c*.5,1.5);}
    }
   }};
 }

 function buildShock(g,rnd){
  var U=g.U,dir=g.dir;
  var ground=clamp(g.top+g.r.height*.86,g.oy+U*.22,g.vh-6);
  // horizontal sizes follow the viewport width so the ground wave stays on a phone screen
  var Uw=Math.min(U,g.vw*.5),off=Math.min(U*.4,g.vw*.07);
  var ix=g.ox+dir*off,iy=ground;
  var lx=off,ly=ground-g.oy;
  var Rs=clamp(Math.hypot(lx,ly)*.62,U*.3,U*.55);
  var thEnd=Math.atan2(lx,-ly),th0=-.35;
  var TS=.03,TI=.17;
  var edge=dir>0?g.vw:0,D=Math.max(Uw*.5,Math.abs(edge-ix)-Math.max(18,g.vw*.06)),lastWx=0;
  return{dur:1.38,stops:[[TI,.07]],
   update:function(f,te,dt){
    var x=sat((te-TS)/(TI-TS)),th=th0+(thEnd-th0)*(x*x*(2.2-1.2*x));
    var swI=te<TS?0:te<TI?sat((te-TS)/.03):Math.exp(-(te-TI)/.11);
    var k=te-TI,rx=sat(k/.6);
    var ringR=k>0?U*.04+Uw*.9*eoX(rx):0,ringI=k>0?Math.pow(1-rx,2):0;
    var wu=sat(k/.82),wx=U*.04+D*(1-Math.pow(1-wu,2.1));
    var wI=k>0?sat(k/.03)*(1-sstep(.62,1,wu)):0;
    var wH=U*.58*(1-.5*wu);
    var dI=k>0?sat(k/.08)*(1-sstep(.75,1.18,te)):0;
    f.A[0]=ix;f.A[1]=iy;f.A[2]=ground;f.A[3]=U;
    f.B[0]=Math.min(th,thEnd);f.B[1]=swI;f.B[2]=ringR;f.B[3]=ringI;
    f.C[0]=wx;f.C[1]=wI;f.C[2]=wH;f.C[3]=dI;
    f.D[0]=g.ox;f.D[1]=g.oy;f.D[2]=Rs;f.D[3]=th0;
    var i,n,a,c,s;
    if(te>=TI&&f.once('imp')){
     f.shake(Math.min(9,U*.026),.3,1.5);
     for(i=0;i<44;i++){a=-1.57+(rnd()-.5)*2.6;s=350+rnd()*900;c=rnd();
      spawn(ix,iy-2,Math.cos(a)*s,Math.sin(a)*s,.3+rnd()*.4,1.3+rnd()*1.8,.03,2.8,1300,0,.55+c*.4,.78+c*.2,1,1.6);}
     for(i=0;i<16;i++){a=-1.57+(rnd()-.5)*2.0;s=250+rnd()*550;
      spawn(ix+(rnd()-.5)*U*.15,iy-3,Math.cos(a)*s,Math.sin(a)*s,.5+rnd()*.35,2.5+rnd()*4,0,1,1600,1+rnd()*.5,.06,.07,.1,.95,0);}
     for(i=0;i<9;i++)spawn(ix+(rnd()-.5)*U*.6,iy-rnd()*U*.08,(rnd()-.5)*200,-30-rnd()*60,.8+rnd()*.45,U*(.1+rnd()*.1),0,2.2,-20,1+rnd()*.5,.36,.4,.48,.5,U*.3,80);
    }
    if(wI>.15){
     var fx=ix+dir*wx,vw=dt>0?(wx-lastWx)/dt:0;
     n=f.emit('sp',150,dt);
     for(i=0;i<n;i++){c=rnd();spawn(fx,ground-rnd()*wH*.7,dir*(vw*.35+rnd()*120),-80-rnd()*420,.2+rnd()*.3,1.1+rnd()*1.6,.04,3,700,0,.6+c*.35,.82+c*.18,1,1.4);}
     n=f.emit('db',34,dt);
     for(i=0;i<n;i++)spawn(fx,ground-2,dir*(vw*.2+rnd()*100),-200-rnd()*380,.45+rnd()*.3,2+rnd()*3.5,0,1,1500,1+rnd()*.5,.07,.08,.11,.9,0);
     n=f.emit('du',26,dt);
     for(i=0;i<n;i++)spawn(fx-dir*rnd()*U*.1,ground-rnd()*U*.05,dir*vw*.12,-20-rnd()*50,.7+rnd()*.4,U*(.07+rnd()*.07),0,2,-15,1+rnd()*.5,.38,.42,.5,.42,U*.22,70);
    }
    lastWx=wx;
   }};
 }

 function buildBerserk(g,rnd){
  var U=g.U,dir=g.dir;
  var px=g.ox,py=g.oy-U*.12,L=U*1.3;
  var ground=clamp(g.top+g.r.height*.9,py+U*.3,g.vh-6);
  var cphi=clamp((ground-py)/L,.2,.95),thEnd=Math.PI-Math.acos(cphi),th0=-.42;
  var ix=px+dir*L*Math.sin(thEnd),iy=py-L*Math.cos(thEnd);
  var TC=.42,TI=.54;
  return{dur:1.62,stops:[[TI,.085]],
   update:function(f,te,dt){
    var grow=eo3((te-.06)/.3),th;
    if(te<.3)th=th0*.6+th0*.4*sat(te/.3);
    else if(te<TC)th=th0-.16*Math.sin(sat((te-.3)/(TC-.3))*1.5708);
    else{var x=sat((te-TC)/(TI-TC));var s0=th0-.16;th=s0+(thEnd-s0)*(x*x*(2.4-1.4*x));}
    var k=te-TI;
    var bI=te<TI?sat(te/.12)*(te>TC?.75:1):Math.exp(-k/.1);
    var swI=te<TC?0:te<TI?1:Math.max(0,1-sstep(.05,.95,k));
    var ch=te<TC?sstep(0,.25,te):Math.exp(-(te-TC)/.05);
    var fl=k>=0?Math.exp(-k/.07):0;
    var rx=sat(k/.62),ringR=k>0?U*.04+U*.95*eoX(rx):0,ringI=k>0?Math.pow(1-rx,1.8):0;
    var dis=k>0?sstep(.08,.95,k)*.9:0;
    f.A[0]=px;f.A[1]=py;f.A[2]=L;f.A[3]=Math.min(th,thEnd);
    f.B[0]=bI;f.B[1]=grow;f.B[2]=swI;f.B[3]=th0-.16;
    f.C[0]=ch;f.C[1]=fl;f.C[2]=ringR;f.C[3]=ringI;
    f.D[0]=ix;f.D[1]=iy;f.D[2]=dis;f.D[3]=U;
    var i,n,a,c,s,rr,lf;
    if(te<TC){
     n=f.emit('in',170,dt);
     for(i=0;i<n;i++){a=rnd()*6.283;rr=U*(.3+rnd()*.5);lf=.16+rnd()*.12;
      spawn(px+Math.cos(a)*rr,py+Math.sin(a)*rr,-Math.cos(a)*rr/lf,-Math.sin(a)*rr/lf,lf,1.4+rnd()*1.2,.03,0,0,0,.55,.8,1,1.4);}
     n=f.emit('bl',70*grow,dt);
     for(i=0;i<n;i++){var sl=rnd()*L*grow,bx=px+dir*Math.sin(th)*sl,by=py-Math.cos(th)*sl;
      spawn(bx+(rnd()-.5)*14,by,(rnd()-.5)*90,-40-rnd()*120,.3+rnd()*.3,1.2+rnd(),.02,2,-50,0,.6,.85,1,1.2);}
    }
    if(te>=TC&&te<TI){
     n=f.emit('tr',520,dt);
     for(i=0;i<n;i++){var fr=.55+rnd()*.45,tx=px+dir*Math.sin(th)*L*fr,ty=py-Math.cos(th)*L*fr;
      spawn(tx,ty,dir*Math.cos(th)*300*rnd()+(rnd()-.5)*160,Math.sin(th)*300*rnd()+(rnd()-.5)*160,.25+rnd()*.3,1.3+rnd()*1.5,.03,3,400,0,.6,.85,1,1.5);}
    }
    if(te>=TI&&f.once('imp')){
     f.shake(Math.min(12,U*.032),.38,1.6);
     for(i=0;i<90;i++){a=-1.57+(rnd()-.5)*2.9;s=400+rnd()*1200;c=rnd();
      spawn(ix,iy-2,Math.cos(a)*s,Math.sin(a)*s,.3+rnd()*.5,1.3+rnd()*2.2,.03,2.6,1300,0,.55+c*.45,.8+c*.2,1,1.7);}
     for(i=0;i<22;i++){a=-1.57+(rnd()-.5)*2.2;s=300+rnd()*650;
      spawn(ix+(rnd()-.5)*U*.2,iy-3,Math.cos(a)*s,Math.sin(a)*s,.55+rnd()*.4,3+rnd()*5,0,1,1700,1+rnd()*.5,.05,.06,.09,.95,0);}
     for(i=0;i<14;i++)spawn(ix+(rnd()-.5)*U*.9,iy-rnd()*U*.12,(rnd()-.5)*260,-40-rnd()*90,.9+rnd()*.5,U*(.12+rnd()*.12),0,2,-20,1+rnd()*.5,.34,.38,.47,.5,U*.35,90);
    }
   }};
 }

 /* -- Canvas2D fallback */
 // Same timing and staging as the GL versions, drawn with additive gradients and a few sparks.
 function fallback(name,opts){
  return new Promise(function(resolve){
   var cv,raf=0;
   var end=function(){if(raf)cancelAnimationFrame(raf);raf=0;if(cv&&cv.parentNode)cv.parentNode.removeChild(cv);resolve();};
   try{
    var g=geo(opts),s=Math.min(W.devicePixelRatio||1,1.5),dir=g.dir,U=g.U,rnd=mulberry(7);
    cv=document.createElement('canvas');cv.width=Math.round(g.vw*s);cv.height=Math.round(g.vh*s);
    cv.style.cssText='position:fixed;left:0;top:0;width:100vw;height:100vh;pointer-events:none;z-index:2147483000;';
    document.body.appendChild(cv);
    var c=cv.getContext('2d'),t0=now(),son=name==='sonic',ber=name==='berserker';
    var hot=son?'255,90,70':'90,170,255',edge=dir>0?g.vw:0;
    var Us=son?Math.max(U,Math.min(g.vh*.5,g.vw*1.1)):U,dur=son?1.3:ber?1.5:1.35;
    var gy=clamp(g.top+g.r.height*.88,g.oy+U*.22,g.vh-6),ti=ber?.5:.17;
    var sp=[];for(var i=0;i<40;i++)sp.push([rnd()-.5,.4+rnd(),rnd()]);
    var arc=function(x,y,R,a0,a1,w,col){c.beginPath();c.lineWidth=w;c.strokeStyle=col;c.arc(x,y,R,a0,a1,dir<0);c.stroke();};
    var draw=function(){
     raf=0;
     var t=(now()-t0)/1000;
     if(t>dur)return end();
     c.setTransform(s,0,0,s,0,0);c.clearRect(0,0,g.vw,g.vh);c.globalCompositeOperation='lighter';
     var k,f,x,R,i;
     if(son){// crescent wave crossing the screen
      k=sat((t-.12)/1.0);f=(1-sstep(.65,1,k))*sat(t/.12*3-2);
      R=Us*.6;x=g.ox+dir*(Math.abs(edge-g.ox)+R*.6)*(1-Math.pow(1-k,1.45))-dir*R;
      for(i=0;i<4;i++){// filled crescents: outer arc forward, inner arc set back
       var cx=x-dir*i*R*.12,b=dir<0?Math.PI:0,w=R*(.34-i*.07);
       c.beginPath();c.arc(cx,g.oy,R,b-1,b+1);c.arc(cx-dir*w,g.oy,R*.97,b+.98,b-.98,true);c.closePath();
       c.fillStyle='rgba('+(i===3?'255,240,235':hot)+','+f*(.22+i*.18)+')';c.fill();
      }
     }else{// overhead slash, then ground ring and a wave running to the screen edge
      k=sat(t/ti);R=ber?U*1.1:U*.5;
      var a0=-Math.PI/2-.4,a1=a0+2*eo3(k);
      if(dir<0){a0=-Math.PI-a0;a1=-Math.PI-a1;}
      f=t<ti?1:Math.exp(-(t-ti)/.14);
      if(ber&&t<ti){// steel blade with a hot edge
       c.save();c.translate(g.ox,g.oy-U*.12);c.rotate(a1+Math.PI/2);c.globalCompositeOperation='source-over';
       c.fillStyle='rgba(40,52,70,.95)';c.fillRect(-U*.035,-R,U*.07,R);c.globalCompositeOperation='lighter';
       c.fillStyle='rgba(200,230,255,.9)';c.fillRect(U*.028,-R,3,R);c.restore();
      }
      for(i=0;i<3;i++)arc(g.ox,g.oy,R*(1-i*.04),a0,a1,U*(.06-i*.017),'rgba('+(i===2?'235,245,255':hot)+','+f*(.25+i*.25)+')');
      var kk=t-ti;
      if(kk>0){
       var ix=g.ox+dir*Math.min(U*.4,g.vw*.07),ru=eo3(kk/.6)*Math.min(U,g.vw*.5),fr=1-sat(kk/.8);
       c.save();c.translate(ix,gy);c.scale(1,.28);arc(0,0,ru,0,6.283,U*.05,'rgba('+hot+','+.6*fr+')');c.restore();
       x=ix+dir*(Math.abs(edge-ix)-g.vw*.06)*eo3(kk/.8);var H=U*.5*fr;
       var gr=c.createLinearGradient(x-dir*U*.3,0,x,0);gr.addColorStop(0,'rgba('+hot+',0)');gr.addColorStop(1,'rgba(220,240,255,'+.8*fr+')');
       c.fillStyle=gr;c.beginPath();c.moveTo(x-dir*U*.3,gy);c.lineTo(x,gy);c.lineTo(x-dir*H*.4,gy-H);c.closePath();c.fill();
      }
     }
     var sx=son?x+dir*R:ber?g.ox+dir*U*.5:g.ox+dir*U*.1,sy=son?g.oy:gy,st=son?t-.15:t-ti;
     if(st>0&&st<.6)for(i=0;i<sp.length;i++){var q=sp[i],d=st*700*q[1];c.fillStyle='rgba(255,'+(son?'200,180':'230,255')+','+(1-st/.6)+')';
      c.fillRect(sx+dir*d*Math.cos(q[0]*2),sy+d*Math.sin(q[0]*2.4)-(son?0:d*.5)+st*st*900,2,2);}
     raf=requestAnimationFrame(draw);
    };
    raf=requestAnimationFrame(draw);
   }catch(e){end();}
  });
 }

 W.SkillFX.register('sonic',function(o){return run('sonic',o,buildSonic);});
 W.SkillFX.register('shockwave',function(o){return run('shockwave',o,buildShock);});
 W.SkillFX.register('berserker',function(o){return run('berserker',o,buildBerserk);});
})();

  });

  /* ======================= magic: luna, phoenix, splash ======================= */
  load(['luna', 'phoenix', 'splash'], function () {
/* magic.js: Rune Slayer skill effects (luna, phoenix, splash).
   luna: WebGL2 (SDF rune circles, a giant moon blade plunging, crescent slashes, GPU particles, bloom) with a
   Canvas2D fallback. phoenix and splash: Canvas2D (procedural flame/smoke atlases, curl-noise particles,
   vector rune circles, additive composite with a cheap downsampled bloom). */
(function () {
  'use strict';
  var W = window, D = document, M = Math, sin = M.sin, cos = M.cos, min = M.min, max = M.max, pow = M.pow, sqrt = M.sqrt, exp = M.exp, abs = M.abs, floor = M.floor, atan2 = M.atan2;

  /* host shake through the CSS translate property; the original value is saved once per host and restored by the last play */
  var HS = new WeakMap();
  function hostGrab(h) { if (!h || !h.style) return false; var s = HS.get(h); if (!s) HS.set(h, s = { n: 0, b: h.style.translate }); s.n++; return true; }
  function hostShake(h, x, y) { var s = HS.get(h); if (s) h.style.translate = (x || y) ? x.toFixed(2) + 'px ' + y.toFixed(2) + 'px' : s.b; }
  function hostRelease(h) { var s = HS.get(h); if (s && --s.n <= 0) { h.style.translate = s.b; HS.delete(h); } }

  /* ================================================================== Canvas2D scope */
  var C2 = (function () {
  var PI = Math.PI, TAU = PI * 2;
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function sat(v) { return v < 0 ? 0 : v > 1 ? 1 : v; }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function seg(t, a, b) { return sat((t - a) / (b - a)); }
  function eo2(t) { t = 1 - sat(t); return 1 - t * t; }
  function eo3(t) { t = 1 - sat(t); return 1 - t * t * t; }
  function ei2(t) { t = sat(t); return t * t; }
  function ei3(t) { t = sat(t); return t * t * t; }
  function eio(t) { t = sat(t); return t < 0.5 ? 4 * t * t * t : 1 - pow(-2 * t + 2, 3) / 2; }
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
    var xi = floor(x), yi = floor(y), xf = x - xi, yf = y - yi; xi &= 255; yi &= 255;
    var u = fade(xf), v = fade(yf);
    var aa = PERM[PERM[xi] + yi] & 7, ab = PERM[PERM[xi] + yi + 1] & 7, ba = PERM[PERM[xi + 1] + yi] & 7, bb = PERM[PERM[xi + 1] + yi + 1] & 7;
    return lerp(lerp(GX[aa] * xf + GY[aa] * yf, GX[ba] * (xf - 1) + GY[ba] * yf, u), lerp(GX[ab] * xf + GY[ab] * (yf - 1), GX[bb] * (xf - 1) + GY[bb] * (yf - 1), u), v) * 1.45;
  }
  function fbm(x, y, o) { var s = 0, a = 0.5, f = 1, i; for (i = 0; i < o; i++) { s += a * noise(x * f, y * f); f *= 2.03; a *= 0.5; } return s; }

  /* curl-noise flow field on a grid, sampled bilinearly */
  var FN = 96, FCELL = 22, FLX = null, FLY = null, FXV = 0, FYV = 0;
  function buildFlow() {
    FLX = new Float32Array(FN * FN); FLY = new Float32Array(FN * FN);
    var i, j, e = 0.5, k = 0.11, m = 0;
    for (j = 0; j < FN; j++) for (i = 0; i < FN; i++) {
      var vx = (fbm(i * k, (j + e) * k, 3) - fbm(i * k, (j - e) * k, 3)) / (2 * e * k), vy = -(fbm((i + e) * k, j * k, 3) - fbm((i - e) * k, j * k, 3)) / (2 * e * k);
      FLX[j * FN + i] = vx; FLY[j * FN + i] = vy; m = max(m, abs(vx), abs(vy));
    }
    for (i = 0; i < FN * FN; i++) { FLX[i] /= m * 0.6; FLY[i] /= m * 0.6; }
  }
  function flowAt(x, y, t) {
    var gx = x / FCELL + t * 0.9, gy = y / FCELL - t * 1.3, x0 = floor(gx), y0 = floor(gy), fx = gx - x0, fy = gy - y0;
    x0 = ((x0 % FN) + FN) % FN; y0 = ((y0 % FN) + FN) % FN;
    var x1 = (x0 + 1) % FN, y1 = (y0 + 1) % FN, a = y0 * FN, b = y1 * FN;
    FXV = lerp(lerp(FLX[a + x0], FLX[a + x1], fx), lerp(FLX[b + x0], FLX[b + x1], fx), fy);
    FYV = lerp(lerp(FLY[a + x0], FLY[a + x1], fx), lerp(FLY[b + x0], FLY[b + x1], fx), fy);
  }

  /* ---------------------------------------------------------------- procedural sprites */
  function mk(w, h) { var c = D.createElement('canvas'); c.width = max(1, Math.ceil(w)); c.height = max(1, Math.ceil(h)); return c; }
  var T_WHITE = 0, T_FIRE = 1, T_GOLD = 2, T_VIOLET = 3, T_MAGENTA = 4, T_BLUE = 5, T_LILAC = 6;
  var TINTS = [[255, 255, 255], [255, 128, 36], [255, 204, 110], [150, 80, 255], [240, 70, 220], [70, 140, 255], [196, 160, 255]];
  var RAMPS = [
    [[255, 251, 236], [255, 226, 140], [255, 162, 52], [242, 96, 22], [180, 44, 14], [80, 22, 12]],    /* fire: white > yellow > orange > red > ember */
    [[255, 246, 255], [246, 172, 255], [206, 98, 255], [146, 58, 240], [92, 34, 186], [46, 18, 104]]   /* rune */
  ];
  var RAMP_A = [1, 0.96, 0.9, 0.78, 0.6, 0.38], SP = null;
  function sprites() { if (!SP) { buildFlow(); SP = buildSprites(); } return SP; }
  function smooth(a, b, x) { x = sat((x - a) / (b - a)); return x * x * (3 - 2 * x); }
  function pix(n, w, h, f) { var cv = mk(w, h), x = cv.getContext('2d'), im = x.createImageData(cv.width, cv.height), i, j; for (j = 0; j < h; j++) for (i = 0; i < w; i++) f(i, j, im.data, (j * cv.width + i) * 4); x.putImageData(im, 0, 0); return cv; }
  function glowSprite(c) {
    return pix(64, 64, 64, function (i, j, d, o) {
      var dx = (i + 0.5 - 32) / 32, dy = (j + 0.5 - 32) / 32, r2 = dx * dx + dy * dy; if (r2 >= 1) return;
      var f = (1 - r2) * (1 - r2), a = (exp(-r2 * 5) * 0.85 + exp(-r2 * 1.6) * 0.15) * f, core = exp(-r2 * 30);
      d[o] = c[0] + (255 - c[0]) * core; d[o + 1] = c[1] + (255 - c[1]) * core; d[o + 2] = c[2] + (255 - c[2]) * core; d[o + 3] = min(255, (a + core * 0.4) * 255);
    });
  }
  function streakSprite(c) {   /* head at the right end, tail tapering to the left */
    return pix(64, 64, 16, function (i, j, d, o) {
      var u = i / 63, v = (j + 0.5 - 8) / 8, along = u < 0.86 ? pow(u / 0.86, 2) : sqrt(max(0, 1 - pow((u - 0.86) / 0.14, 2)));
      var across = exp(-v * v * 6), core = exp(-v * v * 34) * along;
      d[o] = c[0] + (255 - c[0]) * core; d[o + 1] = c[1] + (255 - c[1]) * core; d[o + 2] = c[2] + (255 - c[2]) * core; d[o + 3] = min(255, (along * across * 0.9 + core * 0.3) * 255);
    });
  }
  /* billowy lobed puff: domain-warped fbm around a radial falloff, edges break into wisps and tongues */
  function puffBody(px, py, sx, sy) {
    var wx = px + 0.42 * fbm(px * 1.3 + sx, py * 1.3 + sy, 3), wy = py + 0.42 * fbm(px * 1.3 + sy + 17.1, py * 1.3 + sx + 3.3, 3);
    return (1 - sqrt(wx * wx + wy * wy) * 1.08) + fbm(wx * 2.1 + sx, wy * 2.1 + sy, 5) * 0.75 - 0.12;
  }
  /* flame atlas: 6 temperature stages across, 4 noise variants per ramp down */
  function flameAtlas() {
    var n = 64, cv = mk(n * 6, n * 8), x = cv.getContext('2d'), im = x.createImageData(cv.width, cv.height), d = im.data, r, v, s, i, j;
    for (r = 0; r < 2; r++) for (v = 0; v < 4; v++) {
      var sx = v * 13.37 + r * 41.13 + 0.29, sy = v * 7.21 + r * 3.93 + 0.53;
      for (j = 0; j < n; j++) for (i = 0; i < n; i++) {
        var px = (i + 0.5 - 32) / 32, py = (j + 0.5 - 32) / 32, dd = sqrt(px * px + py * py); if (dd >= 1) continue;
        var body = puffBody(px, py, sx, sy), rid = 1 - abs(noise(px * 3.1 + sy + 0.37, py * 3.1 + sx + 0.61));
        var shape = smooth(0, 0.42, body) * (0.8 + 0.2 * rid) * sat((1 - dd) * 2.5);
        for (s = 0; s < 6; s++) {
          var c = RAMPS[r][s], hot = smooth(0.25, 0.75, body) * (1 - s / 6), o = ((r * 4 + v) * n + j) * cv.width * 4 + (s * n + i) * 4;
          d[o] = c[0] + (255 - c[0]) * hot * 0.7; d[o + 1] = c[1] + (255 - c[1]) * hot * 0.55; d[o + 2] = c[2] + (255 - c[2]) * hot * 0.4; d[o + 3] = shape * RAMP_A[s] * 255;
        }
      }
    }
    x.putImageData(im, 0, 0); return cv;
  }
  /* smoke puffs: a dark body (drawn normally) and its fire-lit rim (drawn additively while the smoke is hot) */
  function puffAtlas() {
    var n = 64, dk = mk(n * 4, n), lt = mk(n * 4, n), xd = dk.getContext('2d'), xl = lt.getContext('2d'), a1 = xd.createImageData(n * 4, n), a2 = xl.createImageData(n * 4, n), v, i, j;
    for (v = 0; v < 4; v++) for (j = 0; j < n; j++) for (i = 0; i < n; i++) {
      var px = (i + 0.5 - 32) / 32, py = (j + 0.5 - 32) / 32, dd = sqrt(px * px + py * py); if (dd >= 1) continue;
      var body = puffBody(px, py, v * 9.3 + 50, v * 4.1), ef = sat((1 - dd) * 2.5), a = smooth(0, 0.5, body) * ef, shade = 0.6 + 0.7 * sat(body), o = (j * n * 4 + v * n + i) * 4;
      a1.data[o] = 34 * shade; a1.data[o + 1] = 25 * shade; a1.data[o + 2] = 30 * shade; a1.data[o + 3] = a * 235;
      var rim = smooth(-0.02, 0.1, body) * (1 - smooth(0.1, 0.42, body)) * ef * (0.55 + 0.45 * sat(py + 0.6));
      a2.data[o] = 255; a2.data[o + 1] = 120 + 90 * rim; a2.data[o + 2] = 40 + 60 * rim; a2.data[o + 3] = min(255, rim * 330);
    }
    xd.putImageData(a1, 0, 0); xl.putImageData(a2, 0, 0); return [dk, lt];
  }
  function buildSprites() {
    var o = { glow: [], streak: [] }, i;
    for (i = 0; i < TINTS.length; i++) { o.glow.push(glowSprite(TINTS[i])); o.streak.push(streakSprite(TINTS[i])); }
    o.flame = flameAtlas(); var pf = puffAtlas(); o.smoke = pf[0]; o.lit = pf[1];
    /* rune glyphs: 3 to 4 strokes on a 3x3 lattice, angular like carved runes */
    o.glyphs = []; seed(4242);
    for (var g = 0; g < 18; g++) {
      var segs = [], ns = 3 + (rnd() * 2 | 0), px = (rnd() * 3 | 0) - 1, py = -1;
      for (var s = 0; s < ns; s++) { var qx = (rnd() * 3 | 0) - 1, qy = (rnd() * 3 | 0) - 1; if (qx === px && qy === py) qy = py === 1 ? -1 : py + 1; segs.push(px, py, qx, qy); px = qx; py = qy; }
      if (rnd() < 0.4) segs.push(-0.6, 0.9, 0.6, 0.9);
      o.glyphs.push(segs);
    }
    return o;
  }

  /* ---------------------------------------------------------------- particle pool (struct of arrays, swap-remove) */
  var K_FLAME = 0, K_SMOKE = 1, K_SPARK = 2, K_GLOW = 3, K_SHARD = 4, PF = ['x', 'y', 'vx', 'vy', 'age', 'life', 's0', 's1', 'a0', 'drag', 'grav', 'flow', 'rot', 'vr', 'hs'];
  function Pool(n) { this.n = n; this.c = 0; for (var i = 0; i < PF.length; i++) this[PF[i]] = new Float32Array(n); this.k = new Uint8Array(n); this.tn = new Uint8Array(n); }
  Pool.prototype.add = function (k, x, y, vx, vy, life, s0, s1, tn) {
    if (this.c >= this.n) return -1;
    var i = this.c++;
    this.k[i] = k; this.x[i] = x; this.y[i] = y; this.vx[i] = vx; this.vy[i] = vy; this.age[i] = 0; this.life[i] = life;
    this.s0[i] = s0; this.s1[i] = s1; this.tn[i] = tn | 0; this.a0[i] = 1; this.drag[i] = 0; this.grav[i] = 0; this.flow[i] = 0;
    this.rot[i] = rnd() * TAU; this.vr[i] = 0; this.hs[i] = 0; if (k === K_FLAME) { this.a0[i] = 0.72; this.hs[i] = 0.12; }
    return i;
  };
  Pool.prototype.phys = function (i, drag, grav, flow) { if (i >= 0) { this.drag[i] = drag; this.grav[i] = grav; this.flow[i] = flow; } return i; };
  Pool.prototype.set = function (i, a0, hs, vr) { if (i >= 0) { this.a0[i] = a0; this.hs[i] = hs; this.vr[i] = vr || 0; } };
  Pool.prototype.kill = function (i) {
    var j = --this.c; if (i === j) return;
    for (var f = 0; f < PF.length; f++) { var A = this[PF[f]]; A[i] = A[j]; }
    this.k[i] = this.k[j]; this.tn[i] = this.tn[j];
  };
  Pool.prototype.update = function (dt, t) {
    if (dt <= 0) return;
    for (var i = 0; i < this.c; i++) {
      this.age[i] += dt;
      if (this.age[i] >= this.life[i]) { this.kill(i); i--; continue; }
      var dr = this.drag[i]; if (dr > 0) { var f = 1 / (1 + dr * dt); this.vx[i] *= f; this.vy[i] *= f; }
      this.vy[i] += this.grav[i] * dt;
      if (this.flow[i] > 0) { flowAt(this.x[i], this.y[i], t); this.vx[i] += FXV * this.flow[i] * dt; this.vy[i] += FYV * this.flow[i] * dt; }
      this.x[i] += this.vx[i] * dt; this.y[i] += this.vy[i] * dt; this.rot[i] += this.vr[i] * dt;
    }
  };
  function smokeA(P, i, q) { return P.a0[i] * sat(q * 5) * pow(1 - q, 1.6); }
  Pool.prototype.drawSmoke = function (ctx, dpr, sp) {
    for (var i = 0; i < this.c; i++) {
      if (this.k[i] !== K_SMOKE) continue;
      var q = this.age[i] / this.life[i], s = (this.s0[i] + (this.s1[i] - this.s0[i]) * eo2(q)) * dpr, a = smokeA(this, i, q); if (a < 0.004) continue;
      var c = cos(this.rot[i]) * s, sn = sin(this.rot[i]) * s;
      ctx.globalAlpha = a; ctx.setTransform(c, sn, -sn, c, this.x[i] * dpr, this.y[i] * dpr);
      ctx.drawImage(sp.smoke, (this.tn[i] & 3) * 64, 0, 64, 64, -0.5, -0.5, 1, 1);
    }
    ctx.globalAlpha = 1; ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  };
  Pool.prototype.drawAdd = function (ctx, dpr, sp) {
    for (var i = 0; i < this.c; i++) {
      var k = this.k[i], q = this.age[i] / this.life[i], a, s, c, sn, x = this.x[i] * dpr, y = this.y[i] * dpr;
      if (k === K_SMOKE) {   /* fire-lit rim while the smoke is still hot */
        if (this.hs[i] <= 0) continue;
        a = smokeA(this, i, q) * this.hs[i] * pow(1 - q, 2.2); if (a < 0.004) continue;
        s = (this.s0[i] + (this.s1[i] - this.s0[i]) * eo2(q)) * dpr; c = cos(this.rot[i]) * s; sn = sin(this.rot[i]) * s;
        ctx.globalAlpha = min(1, a); ctx.setTransform(c, sn, -sn, c, x, y);
        ctx.drawImage(sp.lit, (this.tn[i] & 3) * 64, 0, 64, 64, -0.5, -0.5, 1, 1);
      } else if (k === K_FLAME) {
        s = (this.s0[i] + (this.s1[i] - this.s0[i]) * eo2(q)) * dpr;
        a = this.a0[i] * sat(q * 10) * (1 - q); if (a < 0.004) continue;
        var st = min(5, (sat(pow(q, 0.85) * (1 - this.hs[i]) + this.hs[i]) * 6) | 0);
        var fvx = this.vx[i], fvy = this.vy[i], fsp = sqrt(fvx * fvx + fvy * fvy), stx = 1 + min(1.3, fsp * 0.0022);
        ctx.globalAlpha = a;
        if (stx > 1.08) { var fa = atan2(fvy, fvx); c = cos(fa); sn = sin(fa); ctx.setTransform(c * s * stx, sn * s * stx, -sn * s, c * s, x, y); }
        else { c = cos(this.rot[i]) * s; sn = sin(this.rot[i]) * s; ctx.setTransform(c, sn, -sn, c, x, y); }
        ctx.drawImage(sp.flame, st * 64, (this.tn[i] & 7) * 64, 64, 64, -0.5, -0.5, 1, 1);
      } else if (k === K_SPARK || k === K_SHARD) {
        a = this.a0[i] * pow(1 - q, 1.3); if (a < 0.004) continue;
        var ang, len, th;
        if (k === K_SPARK) { var vx = this.vx[i], vy = this.vy[i]; ang = atan2(vy, vx); len = (this.s0[i] * 3 + sqrt(vx * vx + vy * vy) * this.s1[i]) * dpr; th = this.s0[i] * dpr; }
        else { ang = this.rot[i]; len = this.s0[i] * (1 - q * 0.5) * dpr; th = len * 0.2; a *= 0.7 + 0.3 * sin(this.age[i] * 40 + this.hs[i] * 9); }
        c = cos(ang); sn = sin(ang);
        ctx.globalAlpha = a; ctx.setTransform(c * len, sn * len, -sn * th, c * th, x, y);
        ctx.drawImage(sp.streak[this.tn[i]], -1, -0.5, 1, 1);
      } else {
        s = (this.s0[i] + (this.s1[i] - this.s0[i]) * q) * dpr;
        a = this.a0[i] * sat(q * 8) * (1 - q) * (0.72 + 0.28 * sin(this.age[i] * 26 + this.rot[i] * 3)); if (a < 0.004) continue;
        ctx.globalAlpha = a; ctx.setTransform(s, 0, 0, s, x, y);
        ctx.drawImage(sp.glow[this.tn[i]], -0.5, -0.5, 1, 1);
      }
    }
    ctx.globalAlpha = 1; ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  };

  /* ---------------------------------------------------------------- vector helpers */
  /* plane transform for rune circles: local -> rotate -> scale(sx,sy) -> translate; keeps line widths uniform */
  var TCX = 0, TCY = 0, TSX = 1, TSY = 1, TC = 1, TS = 0;
  function setTF(cx, cy, sx, sy, rot) { TCX = cx; TCY = cy; TSX = sx; TSY = sy; TC = cos(rot); TS = sin(rot); }
  function tfx(x, y) { return TCX + (x * TC - y * TS) * TSX; }
  function tfy(x, y) { return TCY + (x * TS + y * TC) * TSY; }
  function arcTo(ctx, r, a0, frac) {
    if (frac === 0) return;
    var n = max(2, Math.ceil(abs(frac) * 72)), i, a;
    ctx.moveTo(tfx(cos(a0) * r, sin(a0) * r), tfy(cos(a0) * r, sin(a0) * r));
    for (i = 1; i <= n; i++) { a = a0 + frac * TAU * i / n; ctx.lineTo(tfx(cos(a) * r, sin(a) * r), tfy(cos(a) * r, sin(a) * r)); }
  }
  function lineP(ctx, x0, y0, x1, y1, f) {
    if (f <= 0) return;
    ctx.moveTo(tfx(x0, y0), tfy(x0, y0)); var x = x0 + (x1 - x0) * f, y = y0 + (y1 - y0) * f; ctx.lineTo(tfx(x, y), tfy(x, y));
  }
  function glyphP(ctx, g, gx, gy, size, ang, f) {
    var c = cos(ang) * size, s = sin(ang) * size, n = g.length / 4, m = min(n, f * n), i;
    for (i = 0; i < m; i++) { var k = i * 4; lineP(ctx, gx + g[k] * c - g[k + 1] * s, gy + g[k] * s + g[k + 1] * c, gx + g[k + 2] * c - g[k + 3] * s, gy + g[k + 2] * s + g[k + 3] * c, min(1, m - i)); }
  }
  /* the Rune Slayer circle: double outer ring, glyph band, hexagram, inner ring, centre sigil; prog 0..1 draws it on */
  function runeCircle(ctx, sp, cx, cy, R, sx, sy, rot, prog, alpha, col, lw, gs) {
    if (alpha <= 0.004 || prog <= 0) return;
    setTF(cx, cy, sx, sy, rot);
    var p1 = sat(prog / 0.35), p2 = sat((prog - 0.08) / 0.35), p3 = sat((prog - 0.25) / 0.35), p4 = sat((prog - 0.42) / 0.4), p5 = sat((prog - 0.6) / 0.4), i, a;
    ctx.beginPath();
    arcTo(ctx, R, -PI / 2, p1); arcTo(ctx, R * 0.93, PI / 2, -p2); arcTo(ctx, R * 0.7, 0, p3); arcTo(ctx, R * 0.64, PI, -p3);
    for (i = 0; i < 12; i++) { a = i * TAU / 12 + PI / 12; lineP(ctx, cos(a) * R * 0.7, sin(a) * R * 0.7, cos(a) * R * 0.93, sin(a) * R * 0.93, sat(p3 * 12 - i)); }
    for (i = 0; i < 6; i++) { var b0 = -PI / 2 + (i % 2) * PI / 3 + ((i / 2) | 0) * TAU / 3, b1 = b0 + TAU / 3, rh = R * 0.64;
      lineP(ctx, cos(b0) * rh, sin(b0) * rh, cos(b1) * rh, sin(b1) * rh, sat(p4 * 6 - i)); }
    arcTo(ctx, R * 0.3, -PI / 2, p5); arcTo(ctx, R * 0.24, PI / 2, -p5);
    for (i = 0; i < 12; i++) { a = i * TAU / 12; glyphP(ctx, sp.glyphs[(i + gs) % 18], cos(a) * R * 0.815, sin(a) * R * 0.815, R * 0.05, a + PI / 2, sat(p3 * 3 - i * 0.18)); }
    glyphP(ctx, sp.glyphs[(gs + 5) % 18], 0, 0, R * 0.12, 0, p5);
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.strokeStyle = col; ctx.globalAlpha = alpha * 0.42; ctx.lineWidth = lw * 4.2; ctx.stroke();
    ctx.globalAlpha = alpha * 0.75; ctx.lineWidth = lw * 1.8; ctx.stroke();
    ctx.strokeStyle = '#fff'; ctx.globalAlpha = alpha; ctx.lineWidth = lw * 0.75; ctx.stroke();
    ctx.globalAlpha = 1;
  }
  function ringE(ctx, x, y, rx, ry, wide, col, alpha) {   /* expanding ring with a white leading edge */
    if (alpha <= 0.004 || rx <= 0) return;
    ctx.beginPath(); ctx.ellipse(x, y, rx, ry, 0, 0, TAU);
    ctx.strokeStyle = col; ctx.globalAlpha = alpha * 0.35; ctx.lineWidth = wide * 2.4; ctx.stroke();
    ctx.globalAlpha = alpha * 0.7; ctx.lineWidth = wide; ctx.stroke();
    ctx.strokeStyle = '#fff'; ctx.globalAlpha = alpha; ctx.lineWidth = max(1, wide * 0.28); ctx.stroke();
    ctx.globalAlpha = 1;
  }
  function glowAt(ctx, sp, tint, x, y, w, h, a) { if (a <= 0.004) return; ctx.globalAlpha = min(1, a); ctx.drawImage(sp.glow[tint], x - w / 2, y - h / 2, w, h); ctx.globalAlpha = 1; }
  /* a flame tongue from (x0,y0) to (x1,y1): base half-width w, mid bent sideways by curl (path only) */
  function tongue(ctx, x0, y0, x1, y1, w, curl) {
    var dx = x1 - x0, dy = y1 - y0, l = sqrt(dx * dx + dy * dy) || 1, nx = -dy / l, ny = dx / l, mx = (x0 + x1) / 2 + nx * curl, my = (y0 + y1) / 2 + ny * curl;
    ctx.moveTo(x0 + nx * w, y0 + ny * w); ctx.quadraticCurveTo(mx + nx * w * 0.8, my + ny * w * 0.8, x1, y1);
    ctx.quadraticCurveTo(mx - nx * w * 0.6, my - ny * w * 0.6, x0 - nx * w, y0 - ny * w); ctx.closePath();
  }

  /* ---------------------------------------------------------------- runtime */
  function geom(o, vw, vh) {
    var r = o.rect || (o.host && o.host.getBoundingClientRect()) || { left: 0, top: 0, width: vw, height: vh };
    var dir = o.dir === -1 ? -1 : 1, rw = r.width || vw, rh = r.height || vh;
    var org = o.origin || { x: r.left + rw * (dir > 0 ? 0.22 : 0.78), y: r.top + rh * 0.5 };
    var S = clamp(min(vw, rw, vh * 0.95) / 460, 0.72, 1.7), reach = clamp(rw * 0.42, 150 * S, vw * 0.62);
    return { ox: org.x, oy: org.y, dir: dir, S: S, tx: clamp(org.x + dir * reach, 50, vw - 50), gy: clamp(max(org.y + 60 * S, r.top + rh * 0.68), 90, vh - 30), r: r, vw: vw, vh: vh };
  }
  function run(opts, build, sd) {
    return new Promise(function (resolve) {
      var done = false, raf = 0, cv = null, host = opts && opts.host, owns = false;
      function finish() {
        if (done) return; done = true;
        if (raf) cancelAnimationFrame(raf);
        if (cv && cv.parentNode) cv.parentNode.removeChild(cv);
        if (owns) hostRelease(host);
        resolve();
      }
      try {
        seed(sd);
        var vw = W.innerWidth || D.documentElement.clientWidth, vh = W.innerHeight || D.documentElement.clientHeight;
        var dpr = min(2, W.devicePixelRatio || 1), sp = sprites();
        cv = mk(vw * dpr, vh * dpr); cv.setAttribute('aria-hidden', 'true');
        cv.style.cssText = 'position:fixed;left:0;top:0;width:' + vw + 'px;height:' + vh + 'px;max-width:none;pointer-events:none;z-index:2147483000;display:block;margin:0;padding:0;border:0;';
        var ctx = cv.getContext('2d');
        var b1 = mk(vw / 4, vh / 4), b2 = mk(vw / 8, vh / 8), b3 = mk(vw / 8, vh / 8), x1 = b1.getContext('2d'), x2 = b2.getContext('2d'), x3 = b3.getContext('2d');
        owns = hostGrab(host);
        var R = { dpr: dpr, vw: vw, vh: vh, sp: sp, P: new Pool(1500), t: 0, freeze: 0, shA: 0, shT: 9, shX: 1,
          hit: function (fr, amp, dx) { R.freeze = max(R.freeze, fr); R.shA = amp; R.shT = 0; R.shX = dx || 1; } };
        var fx = build(R, geom(opts || {}, vw, vh)), bloom = fx.bloom, last = -1;
        D.body.appendChild(cv);
        var frame = function (now) {
          if (done) return; raf = requestAnimationFrame(frame);
          try {
            if (last < 0) last = now;
            var rdt = min(0.05, max(0, (now - last) / 1000)), dt = rdt; last = now;
            if (R.freeze > 0) { R.freeze -= rdt; dt = 0; }
            R.t += dt;
            if (owns && R.shT < 0.35) {   /* hit-stop shake on the host only */
              R.shT += rdt; var e = exp(-R.shT * 14) * R.shA, ph = R.shT * 95;
              if (R.shT >= 0.35) hostShake(host, 0, 0); else hostShake(host, sin(ph) * e * R.shX, cos(ph * 1.3) * e * 0.8);
            }
            fx.update(R.t, dt);
            R.P.update(dt, R.t);
            ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 1;
            ctx.clearRect(0, 0, cv.width, cv.height);
            ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
            R.P.drawSmoke(ctx, dpr, sp);
            ctx.globalCompositeOperation = 'lighter';
            fx.over(ctx, R.t);
            R.P.drawAdd(ctx, dpr, sp);
            /* bloom: 1/4 and blurred 1/8 copies added back on top */
            x1.globalCompositeOperation = 'copy'; x1.drawImage(cv, 0, 0, b1.width, b1.height);
            x2.globalCompositeOperation = 'copy'; x2.drawImage(b1, 0, 0, b2.width, b2.height);
            x3.globalCompositeOperation = 'copy'; x3.globalAlpha = 1; x3.drawImage(b2, 0, 0);
            x3.globalCompositeOperation = 'lighter'; x3.globalAlpha = 0.5;
            x3.drawImage(b2, -1.5, 0); x3.drawImage(b2, 1.5, 0); x3.drawImage(b2, 0, -1.5); x3.drawImage(b2, 0, 1.5);
            ctx.setTransform(1, 0, 0, 1, 0, 0);
            ctx.globalAlpha = bloom[0]; ctx.drawImage(b1, 0, 0, cv.width, cv.height);
            ctx.globalAlpha = bloom[1] * 0.55; ctx.drawImage(b3, 0, 0, cv.width, cv.height);
            ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
            if (R.t >= fx.dur) finish();
          } catch (err) { finish(); }
        };
        raf = requestAnimationFrame(frame);
      } catch (err) { finish(); }
    });
  }

  /* ================================================================ PHOENIX TALON
     A fire phoenix bursts out of Elsword, climbs, dives onto the enemy (talon strike), swoops up and returns,
     and is absorbed as a fire aura. Side-view bird: layered swept wings of flame-tongue feathers, body, head
     with crest, long tail plumes; it banks (rolls) to stay upright when its heading reverses. The whole flight
     is laid out inside a safe box computed from the viewport, so it never clips at the top or sides. */
  function bez(p0, p1, p2, p3, u, o) {
    var m = 1 - u, a = m * m * m, b = 3 * m * m * u, c = 3 * m * u * u, d = u * u * u;
    o[0] = a * p0[0] + b * p1[0] + c * p2[0] + d * p3[0]; o[1] = a * p0[1] + b * p1[1] + c * p2[1] + d * p3[1];
  }
  function phoenix(R, G) {
    var S = G.S, P = R.P, sp = R.sp, dir = G.dir, vw = G.vw, vh = G.vh, B = 105 * S;
    var mX = B * 1.5, yT = max(B * 1.6, vh * 0.06), yB = vh - B * 0.9;
    function pt(x, y) { return [clamp(x, mX, vw - mX), clamp(y, yT, yB)]; }
    var O = pt(G.ox, G.oy), ox = O[0], oy = O[1], B1 = pt(G.tx, max(G.gy, oy + max(30 * S, vh * 0.22)) - 14 * S);
    var A0 = pt(ox + dir * 10 * S, oy - 10 * S), A1 = pt(ox + dir * 80 * S, oy - 190 * S);
    var C1 = pt(B1[0] + dir * 90 * S, B1[1] - 220 * S), D1 = pt(ox + dir * 6 * S, oy - 20 * S), TH = 0.68, TA = 1.32;
    /* every control point lies in the safe box, so the Bezier curves do too */
    var SEGS = [
      [0.18, 0.46, A0, pt(A0[0] - dir * 70 * S, A0[1] - 120 * S), pt(A1[0] - dir * 100 * S, A1[1]), A1, eo2],
      [0.46, TH, A1, pt(A1[0] + dir * 100 * S, A1[1]), pt(B1[0] - dir * 170 * S, B1[1] - 10 * S), B1, ei2],
      [TH, 0.98, B1, pt(B1[0] + dir * 170 * S, B1[1] + 10 * S), pt(C1[0] + dir * 70 * S, C1[1] + 90 * S), C1, eo2],
      [0.98, TA, C1, pt(C1[0] - dir * 70 * S, C1[1] - 90 * S), pt(D1[0] + dir * 40 * S, D1[1] - 140 * S), D1, eio]
    ];
    var pos = [0, 0], px = A0[0], py = A0[1], head = -PI / 2, ch = 0, shh = -1, uf = dir, ufT = dir, phase = 0, fold = 0, sc = 0.2, bA = 0;
    var HN = 24, HX = new Float32Array(HN), HY = new Float32Array(HN), hc = 0, PL = [1, 0.8, 0.94, 0.66, 0.86];
    var FTX = new Float32Array(20), FTY = new Float32Array(20), nft = 0, WX = new Float32Array(9), WY = new Float32Array(9), WA = new Float32Array(9), WL = new Float32Array(9);
    var LE = new Float32Array(6), acc = 0, acc2 = 0, acc3 = 0, acc4 = 0, hitDone = false, absorbed = false;
    /* narrow phones: the spread wings can reach past the path's safe box, so the bird is nudged in (and shrunk if it
       must) using the wing extent measured on the previous frame, keeping EM px clear of both screen edges */
    var EM = max(12, vw * 0.04), xL = 0, xR = 0, fk = 1, qx = A0[0], qy = A0[1];
    function pathAt(t, o) {
      if (t <= SEGS[0][0]) { o[0] = A0[0]; o[1] = A0[1]; return; }
      for (var i = 0; i < 4; i++) { var s = SEGS[i]; if (t <= s[1] || i === 3) { bez(s[2], s[3], s[4], s[5], s[6](seg(t, s[0], s[1])), o); return; } }
    }
    function W2(lx, ly) { ly *= uf; FXV = px + (ch * lx - shh * ly) * B * sc; FYV = py + (shh * lx + ch * ly) * B * sc; }
    /* wing in bird space (+x forward, -y toward the viewer's top), three-quarter view: e is the spread (+ near wing,
       - far wing), sw the sweep back. The leading edge bows forward from the shoulder to the tip; a membrane fan and
       nine flame-tongue feathers trail it, pointing back at the root and swept along the wing at the tip. */
    var MRX = new Float32Array(9), MRY = new Float32Array(9), MTX = new Float32Array(9), MTY = new Float32Array(9);
    function wingShape(ctx, e, sw, L, wf, lf, rec) {
      var sg = e < 0 ? -1 : 1, s0x = 0.1, s0y = -0.06 * sg, tx = s0x - sw * L, ty = s0y - e * L, c0x = s0x + 0.24 * L, c0y = s0y - e * L * 0.72;
      var ax = tx - s0x, ay = ty - s0y, al = sqrt(ax * ax + ay * ay) || 1; ax /= al; ay /= al;
      LE[0] = s0x; LE[1] = s0y; LE[2] = c0x; LE[3] = c0y; LE[4] = tx; LE[5] = ty;
      ctx.beginPath();
      for (var k = 0; k < 9; k++) {
        var u = 0.08 + 0.92 * k / 8, m = 1 - u, rx = m * m * s0x + 2 * m * u * c0x + u * u * tx, ry = m * m * s0y + 2 * m * u * c0y + u * u * ty;
        var w = 0.72 * pow(u, 1.3), dx = lerp(-1, ax, w), dy = lerp(0.05 * sg, ay, w), dl = sqrt(dx * dx + dy * dy) || 1, fl = L * (0.4 + 0.42 * u) * lf * (k === 8 ? 1.12 : 1);
        dx /= dl; dy /= dl;
        var fx = rx + dx * fl, fy = ry + dy * fl;
        tongue(ctx, rx, ry, fx, fy, 0.1 * L * wf * (0.7 + 0.5 * u), 0.1 * fl * sin(phase * 1.3 + k * 0.8));
        if (wf === 1) { MRX[k] = rx; MRY[k] = ry; MTX[k] = rx + dx * fl * 0.62; MTY[k] = ry + dy * fl * 0.62; }
        if (rec) { WX[k] = (rx + fx) / 2; WY[k] = (ry + fy) / 2; WA[k] = atan2(dy, dx); WL[k] = fl; if (k > 2 && nft < 20) { FTX[nft] = fx; FTY[nft] = fy; nft++; } }
      }
    }
    function wing(ctx, e, sw, L, a) {
      var k;
      wingShape(ctx, e, sw, L, 1, 1, true); ctx.globalAlpha = a * 0.5; ctx.fillStyle = '#c0260a'; ctx.fill();
      ctx.beginPath(); ctx.moveTo(0.02, 0);   /* membrane: the solid fan between the leading edge and the feather bases */
      for (k = 0; k < 9; k++) ctx.lineTo(MRX[k], MRY[k]);
      for (k = 8; k >= 0; k--) ctx.lineTo(MTX[k], MTY[k]);
      ctx.closePath(); ctx.globalAlpha = a * 0.32; ctx.fillStyle = '#e8480e'; ctx.fill();
      wingShape(ctx, e, sw, L, 0.62, 0.76, false); ctx.globalAlpha = a * 0.4; ctx.fillStyle = '#ff6a14'; ctx.fill();
      wingShape(ctx, e, sw, L, 0.3, 0.45, false); ctx.globalAlpha = a * 0.3; ctx.fillStyle = '#ffc24a'; ctx.fill();
      ctx.beginPath(); ctx.moveTo(LE[0], LE[1]); ctx.quadraticCurveTo(LE[2], LE[3], LE[4], LE[5]);
      ctx.lineCap = 'round'; ctx.strokeStyle = '#ffb648'; ctx.globalAlpha = a * 0.7; ctx.lineWidth = 0.1; ctx.stroke();
      ctx.strokeStyle = '#fff4d6'; ctx.globalAlpha = a * 0.75; ctx.lineWidth = 0.035; ctx.stroke();
      var fr = (phase * 2.2) | 0;   /* turbulent fire riding each feather */
      for (k = 0; k < 9; k++) {
        var L2 = WL[k] * 1.3, H2 = L2 * 0.5;
        ctx.save(); ctx.translate(WX[k], WY[k]); ctx.rotate(WA[k]); ctx.globalAlpha = a * 0.3;
        ctx.drawImage(sp.flame, (k > 5 ? 3 : 2) * 64, ((k + fr) & 3) * 64, 64, 64, -L2 / 2, -H2 / 2, L2, H2); ctx.restore();
      }
    }
    function body(ctx, a) {
      var i, fl = sin(phase * 0.8);
      ctx.beginPath();   /* crest and short tail fan */
      for (i = 0; i < 3; i++) tongue(ctx, 0.5, -0.17, 0.24 - i * 0.12, -0.42 + i * 0.08 + fl * 0.03, 0.045, 0.05 * sin(phase + i));
      for (i = 0; i < 5; i++) tongue(ctx, -0.38, 0.05, -0.98 + abs(i - 2) * 0.12, 0.05 + (i - 2) * 0.13 + 0.04 * sin(phase * 0.6 + i), 0.06, 0.08 * sin(phase * 0.9 + i * 1.7));
      ctx.globalAlpha = a * 0.55; ctx.fillStyle = '#ff5a16'; ctx.fill(); ctx.globalAlpha = a * 0.3; ctx.fillStyle = '#ffb040'; ctx.fill();
      ctx.beginPath(); ctx.moveTo(0.8, -0.11); ctx.quadraticCurveTo(0.66, -0.06, 0.6, -0.02); ctx.quadraticCurveTo(0.45, 0.1, 0.22, 0.13);
      ctx.quadraticCurveTo(-0.15, 0.16, -0.48, 0.05); ctx.quadraticCurveTo(-0.1, -0.07, 0.25, -0.08); ctx.quadraticCurveTo(0.42, -0.1, 0.5, -0.2);
      ctx.quadraticCurveTo(0.66, -0.25, 0.8, -0.11); ctx.closePath();
      ctx.globalAlpha = a * 0.6; ctx.fillStyle = '#e8400e'; ctx.fill(); ctx.lineWidth = 0.09; ctx.strokeStyle = '#ff7a1e'; ctx.globalAlpha = a * 0.35; ctx.stroke();
      ctx.beginPath(); ctx.ellipse(0.1, 0.03, 0.3, 0.065, -0.08, 0, TAU); ctx.moveTo(0.66, -0.13); ctx.arc(0.58, -0.13, 0.08, 0, TAU);
      ctx.globalAlpha = a * 0.7; ctx.fillStyle = '#ffd060'; ctx.fill();
      ctx.beginPath(); ctx.ellipse(0.15, 0.02, 0.18, 0.03, -0.08, 0, TAU); ctx.moveTo(0.62, -0.14); ctx.arc(0.6, -0.14, 0.022, 0, TAU);
      ctx.globalAlpha = a * 0.7; ctx.fillStyle = '#fff6e0'; ctx.fill();
    }
    /* long tail plume from the flight history: wavy, tapering, with a flame "eye" near its end */
    function plume(ctx, r, n, t, ws) {
      var amp = (6 + r * 3) * S * sc, wd = (r === 2 ? 11 : 7) * S * sc * ws, sg = (r - 2) * 0.5, i, f, j, j0, tx, ty, tl, off, w, pass;
      ctx.beginPath();
      for (pass = 0; pass < 2; pass++) for (var c = 0; c < n; c++) {
        i = pass ? n - 1 - c : c; f = i / (n - 1); j = min(n - 1, i + 1); j0 = max(0, i - 1);
        tx = HX[j] - HX[j0]; ty = HY[j] - HY[j0]; tl = sqrt(tx * tx + ty * ty) || 1;
        off = sin(i * 0.5 - t * 16 + r * 1.7) * amp * f + sg * 14 * S * f * sc;
        w = (wd * (0.25 + 0.75 * pow(1 - f, 0.7)) + wd * 1.2 * exp(-pow((f - 0.84) / 0.07, 2))) * (1 - smooth(0.92, 1, f)) * (pass ? -1 : 1);
        var X = HX[i] - ty / tl * (off + w), Y = HY[i] + tx / tl * (off + w);
        if (c === 0 && !pass) ctx.moveTo(X, Y); else ctx.lineTo(X, Y);
      }
      ctx.closePath();
    }
    return {
      dur: 1.62, bloom: [0.32, 0.62],
      update: function (t, dt) {
        var i, n, p, a, v;
        if (dt <= 0) return;
        if (t < 0.22) {   /* gather: flames spiral into Elsword */
          acc += 140 * dt; n = acc | 0; acc -= n;
          for (i = 0; i < n; i++) { a = rnd() * TAU; var rd = rr(70, 130) * S, qx = ox + cos(a) * rd, qy = oy + sin(a) * rd, fl = i % 3 === 0;
            P.add(fl ? K_FLAME : K_GLOW, qx, qy, (ox - qx) * 3 - sin(a) * 160 * S, (oy - qy) * 3 + cos(a) * 160 * S, 0.3, (fl ? 20 : 6) * S, (fl ? 10 : 2) * S, fl ? (i & 3) : T_GOLD); }
        }
        pathAt(t, pos);
        var dx = pos[0] - qx, dy = pos[1] - qy, dist = sqrt(dx * dx + dy * dy);
        if (dist > 0.3 * S) { var d2 = atan2(dy, dx) - head; while (d2 > PI) d2 -= TAU; while (d2 < -PI) d2 += TAU; head += d2 * min(1, dt * 14); }
        qx = pos[0]; qy = pos[1]; ch = cos(head); shh = sin(head);
        var lo = EM - xL, hi = vw - EM - xR;
        if (lo > hi) { fk = max(0.5, fk * (vw - 2 * EM) / (xR - xL)); px = (lo + hi) / 2; } else px = clamp(qx, lo, hi);
        py = qy;
        if (t > 0.46) { if (ch > 0.3) ufT = 1; else if (ch < -0.3) ufT = -1; }   /* bank: keep the back up when the heading reverses */
        uf += (ufT - uf) * min(1, dt * 9);
        phase += dt * (t < 0.46 ? 3.6 : t < TH ? 1.2 : t < 0.98 ? 3.0 : 2.4) * TAU;
        var tf = t > 0.54 && t < 0.7 ? 0.85 : t > 1.2 ? 0.6 : 0; fold += (tf - fold) * min(1, dt * 9);
        sc = (t < 0.18 ? 0.2 : t < 0.3 ? lerp(0.2, 1, eo3(seg(t, 0.18, 0.3))) : t < 1.12 ? 1 : lerp(1, 0.4, ei2(seg(t, 1.12, TA)))) * fk;
        bA = t < 0.18 ? 0 : sat((t - 0.18) / 0.04) * (1 - seg(t, 1.24, TA + 0.01));
        if (t > 0.18 && t < TA + 0.01) {
          for (i = HN - 1; i > 0; i--) { HX[i] = HX[i - 1]; HY[i] = HY[i - 1]; }
          W2(-0.42, 0.05); HX[0] = FXV; HY[0] = FYV;
          if (hc === 0) for (i = 1; i < HN; i++) { HX[i] = HX[0]; HY[i] = HY[0]; }
          if (hc < HN) hc++;
        } else if (hc > 0) hc = max(0, hc - 2);
        if (t > 0.19 && t < TA - 0.02) {   /* fire shed from feather tips, body and tail; smoke trailing behind */
          acc2 += (120 + min(dist / dt, 3000) * 0.08) * dt; n = acc2 | 0; acc2 -= n;
          for (i = 0; i < n; i++) {
            var src = nft > 0 && rnd() < 0.7 ? (rnd() * nft) | 0 : -1;
            if (src >= 0) W2(FTX[src], FTY[src]); else W2(rr(-0.6, 0.4), rr(-0.1, 0.1));
            var sp2 = rr(40, 110) * S;
            p = P.add(K_FLAME, FXV, FYV, -ch * sp2 + rr(-40, 40) * S, -shh * sp2 - rr(20, 80) * S, rr(0.22, 0.45), rr(12, 19) * S * sc, rr(26, 38) * S * sc, i & 3);
            P.phys(p, 2, -160 * S, 240 * S); P.set(p, 0.45 * bA, rr(0.2, 0.4));
          }
          acc3 += 30 * dt; n = acc3 | 0; acc3 -= n;
          for (i = 0; i < n; i++) { W2(rr(-0.6, 0.3), rr(-1, 1));
            p = P.add(K_GLOW, FXV, FYV, rr(-80, 80) * S - ch * 60 * S, rr(-140, 20) * S, rr(0.5, 1.0), rr(4, 7) * S, 1.5 * S, rnd() < 0.6 ? T_GOLD : T_FIRE); P.phys(p, 1.2, -50 * S, 380 * S); }
          acc4 += 26 * dt; n = acc4 | 0; acc4 -= n;
          for (i = 0; i < n; i++) { W2(rr(-1.1, -0.6), rr(-0.2, 0.2));
            p = P.add(K_SMOKE, FXV, FYV, rr(-30, 30) * S, -rr(20, 60) * S, rr(0.5, 0.8), 18 * S * sc, 60 * S * sc, i & 3); P.phys(p, 1.5, -40 * S, 160 * S); P.set(p, 0.32 * bA, 0.15, rr(-1, 1)); }
        }
        if (t >= TH && !hitDone) {   /* talon strike */
          hitDone = true; R.hit(0.06, 8 * S, dir); var X = B1[0], Y = min(G.gy, B1[1] + 14 * S);
          for (i = 0; i < 40; i++) { a = -PI / 2 + rr(-1.5, 1.5) + dir * 0.3; v = rr(150, 480) * S;
            p = P.add(K_FLAME, X + rr(-20, 20) * S, Y - rr(0, 24) * S, cos(a) * v, sin(a) * v * 0.8, rr(0.4, 0.8), rr(24, 36) * S, rr(60, 96) * S, i & 3); P.phys(p, 3.2, -200 * S, 200 * S); P.set(p, 0.72, rr(0.05, 0.25)); }
          for (i = 0; i < 16; i++) { var sd = i % 2 ? 1 : -1;
            p = P.add(K_FLAME, X + sd * rr(0, 30) * S, Y - 6 * S, sd * rr(200, 520) * S, -rr(0, 60) * S, rr(0.35, 0.6), rr(20, 28) * S, rr(46, 64) * S, i & 3); P.phys(p, 3.5, -120 * S, 120 * S); }
          for (i = 0; i < 40; i++) { a = -PI / 2 + rr(-1.4, 1.4); v = rr(300, 1050) * S;
            p = P.add(K_SPARK, X, Y - 10 * S, cos(a) * v, sin(a) * v, rr(0.35, 0.8), rr(1.8, 3) * S, 0.03, i % 4 ? T_GOLD : T_WHITE); P.phys(p, 2, 1100 * S, 0); }
          for (i = 0; i < 12; i++) {
            p = P.add(K_SMOKE, X + rr(-60, 60) * S, Y - rr(10, 50) * S, rr(-60, 60) * S, -rr(40, 120) * S, rr(0.85, 1.0), rr(40, 60) * S, rr(110, 170) * S, i & 3); P.phys(p, 1.4, -30 * S, 140 * S); P.set(p, 0.55, 1, rr(-0.8, 0.8)); }
        }
        if (t >= TA && !absorbed) {   /* absorbed into Elsword: a fire aura rises around him */
          absorbed = true;
          for (i = 0; i < 36; i++) { a = rnd() * TAU;
            p = P.add(K_FLAME, ox + cos(a) * 62 * S, oy + 50 * S + sin(a) * 16 * S, cos(a) * 30 * S, -rr(200, 420) * S, 0.28, rr(16, 24) * S, rr(30, 46) * S, i & 3); P.phys(p, 2, -100 * S, 200 * S); P.set(p, 0.72, 0.2); }
          for (i = 0; i < 30; i++) { a = rnd() * TAU;
            p = P.add(K_GLOW, ox + rr(-50, 50) * S, oy + rr(-60, 60) * S, cos(a) * rr(20, 90) * S, -rr(60, 200) * S, 0.28, rr(5, 8) * S, 1.5 * S, rnd() < 0.5 ? T_GOLD : T_FIRE); P.phys(p, 1, -40 * S, 300 * S); }
        }
      },
      over: function (ctx, t) {
        var q, r;
        if (t < 0.34) { var gs = 220 * S * eo2(seg(t, 0, 0.22)); glowAt(ctx, sp, T_FIRE, ox, oy, gs, gs, 0.45 * (1 - seg(t, 0.22, 0.34))); }
        if (bA > 0.003) {
          if (hc > 3) for (r = 0; r < 5; r++) {   /* plume length capped in pixels, not frames */
            var n = 1, dl = 0, mL = 1.5 * B * sc * PL[r];
            while (n < hc && dl < mL) { dl += abs(HX[n] - HX[n - 1]) + abs(HY[n] - HY[n - 1]); n++; }
            if (n < 3) continue;
            plume(ctx, r, n, t, 1); ctx.fillStyle = r === 2 ? '#ff5a18' : '#d8300c'; ctx.globalAlpha = 0.42 * bA; ctx.fill();
            plume(ctx, r, n, t, 0.4); ctx.fillStyle = '#ffc860'; ctx.globalAlpha = 0.4 * bA; ctx.fill();
          }
          glowAt(ctx, sp, T_FIRE, px, py, 300 * S * sc, 260 * S * sc, 0.3 * bA);
          /* both wings stay spread (raptor silhouette); the flap modulates spread and sweep, the dive folds them back */
          var ufd = uf >= 0 ? max(uf, 0.14) : min(uf, -0.14), fs = sin(phase), L = 1.45, sw = lerp(0.45 - 0.17 * fs, 0.95, fold), sp2 = 1 - 0.42 * fold;
          ctx.save(); ctx.translate(px, py); ctx.rotate(head); ctx.scale(B * sc, B * sc * ufd);
          nft = 0;
          wing(ctx, -(0.66 + 0.24 * sin(phase + 0.25)) * sp2, sw, L, bA * 0.75);   /* far wing */
          body(ctx, bA);
          wing(ctx, (0.8 + 0.32 * fs) * sp2, sw, L, bA);
          ctx.restore(); ctx.globalAlpha = 1;
          var pad = 0.2 * B * sc, lx = -1, rx2 = 0.85; xL = 0; xR = 0;   /* this frame's horizontal reach, for the next */
          for (q = 0; q < nft; q++) { W2(FTX[q], FTY[q]); r = FXV - px; if (r < xL) xL = r; if (r > xR) xR = r; }
          W2(lx, 0); xL = min(xL, FXV - px); xR = max(xR, FXV - px); W2(rx2, -0.2); xL = min(xL, FXV - px); xR = max(xR, FXV - px);
          xL -= pad; xR += pad;
          W2(0.55, -0.12); glowAt(ctx, sp, T_GOLD, FXV, FYV, 60 * S * sc, 60 * S * sc, 0.6 * bA);
        }
        if (t >= TH) {   /* talon strike: flash and ground ring */
          q = seg(t, TH, 1.14); var Y = min(G.gy, B1[1] + 14 * S);
          glowAt(ctx, sp, T_FIRE, B1[0], Y - 20 * S, 260 * S, 190 * S, 0.45 * (1 - seg(t, TH, 0.89)));
          glowAt(ctx, sp, T_WHITE, B1[0], Y - 14 * S, 110 * S, 60 * S, 0.4 * (1 - seg(t, TH, 0.8)));
          ringE(ctx, B1[0], Y, 230 * S * eo3(q), 230 * S * eo3(q) * 0.2, 5 * S * (1 - q) + 1, '#ff7a2a', 0.75 * (1 - q));
        }
        if (t >= TA) {   /* buff: aura flare at Elsword */
          q = seg(t, TA, 1.6);
          glowAt(ctx, sp, T_FIRE, ox, oy, 260 * S, 300 * S, 0.38 * (1 - q));
          var rx = 70 * S + 90 * S * eo3(q); ringE(ctx, ox, oy + 55 * S, rx, rx * 0.26, 4 * S * (1 - q) + 1, '#ffb040', 0.8 * (1 - q));
        }
      }
    };
  }

  /* ================================================================ SPLASH EXPLOSION
     A large rune is carved in front (hot cutting head), charges with fire licking its rim, compresses, then
     detonates: shattering ring fragments, white core, fireball with flame jets, shock rings, sparks, and a
     body of dark curling smoke lit from below by the fire that slowly dissipates. */
  function splash(R, G) {
    var S = G.S, P = R.P, sp = R.sp, dir = G.dir;
    var CX = clamp(G.ox + dir * clamp(G.r.width * 0.3, 130 * S, 240 * S), 120 * S, G.vw - 120 * S), CY = clamp(G.oy - 10 * S, 140 * S, G.vh - 140 * S);
    var RAD = 118 * S, SX = 0.74, det = 0.6, hitDone = false, carved = false, acc = 0, acc2 = 0, acc3 = 0, pops = 0;
    var NF = 22, FA0 = new Float32Array(NF), FA1 = new Float32Array(NF), FV = new Float32Array(NF), FS = new Float32Array(NF), FR = new Float32Array(NF);
    for (var i0 = 0; i0 < NF; i0++) { var outer = i0 < 14, w0 = TAU / (outer ? 14 : 8), ii = outer ? i0 : i0 - 14;
      FA0[i0] = ii * w0 + rr(0, 0.1); FA1[i0] = (ii + 1) * w0 - rr(0.05, 0.2); FV[i0] = rr(300, 700) * S; FS[i0] = rr(-5, 5); FR[i0] = outer ? RAD : RAD * 0.7; }
    function rot(t) { return t * 0.9 * dir; }
    function burst(x, y, n, big) {
      for (var i = 0, a, v, p; i < n; i++) { a = rnd() * TAU; v = rr(80, 560) * S * big;
        p = P.add(K_FLAME, x + cos(a) * rr(0, 20) * S, y + sin(a) * rr(0, 20) * S, cos(a) * v, sin(a) * v, rr(0.45, 0.9), rr(28, 44) * S * big, rr(70, 115) * S * big, i % 5 ? (i & 3) : 4 + (i & 3));
        P.phys(p, 3.4, -150 * S, 170 * S); P.set(p, 0.6, rr(0.05, 0.3)); }
    }
    function smoke(t, x, y, vx, vy, life, s0, s1, a0) { var p = P.add(K_SMOKE, x, y, vx, vy, min(life, 1.6 - t), s0, s1, (rnd() * 4) | 0); P.phys(p, 1.5, -45 * S, 210 * S); P.set(p, a0, 1, rr(-1.3, 1.3)); }
    return {
      dur: 1.62, bloom: [0.34, 0.65],
      update: function (t, dt) {
        var i, n, p, a, v;
        if (dt <= 0) return;
        if (t > 0.04 && t < 0.42) {   /* carving head: hot sparks thrown off where the rune is cut */
          var ang = -PI / 2 + sat(seg(t, 0.04, 0.42) / 0.35) * TAU;
          setTF(CX, CY, SX, 1, rot(t)); var hx = tfx(cos(ang) * RAD, sin(ang) * RAD), hy = tfy(cos(ang) * RAD, sin(ang) * RAD);
          acc += 150 * dt; n = acc | 0; acc -= n;
          for (i = 0; i < n; i++) { a = rnd() * TAU; v = rr(120, 420) * S;
            p = P.add(K_SPARK, hx, hy, cos(a) * v, sin(a) * v, rr(0.18, 0.4), rr(1.6, 2.6) * S, 0.03, rnd() < 0.5 ? T_MAGENTA : T_WHITE); P.phys(p, 3, 500 * S, 0); }
        }
        if (t > 0.42 && !carved) { carved = true;   /* Rune Carve hit: a small pulse */
          for (i = 0; i < 24; i++) { a = rnd() * TAU; p = P.add(K_GLOW, CX + cos(a) * RAD * SX, CY + sin(a) * RAD, cos(a) * 90 * S, sin(a) * 90 * S, rr(0.3, 0.5), rr(6, 10) * S, 2 * S, T_MAGENTA); P.phys(p, 2, 0, 200 * S); } }
        if (t > 0.34 && t < det) {   /* charge: fire licks the rim, motes spiral in */
          acc2 += 170 * dt; n = acc2 | 0; acc2 -= n;
          for (i = 0; i < n; i++) { a = rnd() * TAU;
            if (i % 2) { p = P.add(K_FLAME, CX + cos(a) * RAD * SX, CY + sin(a) * RAD, rr(-20, 20) * S, -rr(60, 160) * S, rr(0.2, 0.36), rr(14, 22) * S, rr(26, 36) * S, rnd() < 0.5 ? (i & 3) : 4 + (i & 3)); P.phys(p, 2, -120 * S, 160 * S); P.set(p, 0.72, 0.15); }
            else P.add(K_GLOW, CX + cos(a) * RAD * 1.5, CY + sin(a) * RAD * 1.5, -cos(a) * RAD * 4.4 - sin(a) * 120 * S, -sin(a) * RAD * 4.4 + cos(a) * 120 * S, 0.3, rr(5, 8) * S, 2 * S, rnd() < 0.5 ? T_WHITE : T_MAGENTA);
          }
        }
        if (t >= det && !hitDone) {
          hitDone = true; R.hit(0.085, 13 * S, dir);
          burst(CX, CY, 64, 1);
          for (var ray = 0; ray < 9; ray++) { var ra = ray * TAU / 9 + rr(-0.15, 0.15);   /* flame jets: a star-shaped first instant */
            for (i = 0; i < 6; i++) { v = (520 + i * 150) * S;
              p = P.add(K_FLAME, CX, CY, cos(ra) * v, sin(ra) * v, rr(0.3, 0.5), (30 - i * 3) * S, (58 - i * 5) * S, i & 3); P.phys(p, 5, 0, 60 * S); P.set(p, 0.65, 0.1 + i * 0.03); } }
          for (i = 0; i < 70; i++) { a = rnd() * TAU; v = rr(400, 1500) * S;
            p = P.add(K_SPARK, CX, CY, cos(a) * v, sin(a) * v, rr(0.4, 0.95), rr(2, 3.6) * S, 0.026, i % 5 ? T_GOLD : (i % 2 ? T_WHITE : T_MAGENTA)); P.phys(p, 1.9, 900 * S, 0); }
          for (i = 0; i < 30; i++) { a = rnd() * TAU; v = rr(250, 700) * S;
            p = P.add(K_SHARD, CX + cos(a) * RAD * 0.6, CY + sin(a) * RAD * 0.6, cos(a) * v, sin(a) * v, rr(0.5, 0.9), rr(9, 18) * S, 0, i % 2 ? T_MAGENTA : T_VIOLET); P.phys(p, 2.4, 500 * S, 0); P.set(p, 1, rnd(), rr(-18, 18)); }
          for (i = 0; i < 40; i++) { a = rnd() * TAU; v = rr(60, 300) * S;
            p = P.add(K_GLOW, CX + cos(a) * 30 * S, CY + sin(a) * 30 * S, cos(a) * v, sin(a) * v - 60 * S, rr(0.8, 1.1), rr(5, 9) * S, 1.5 * S, i % 3 ? T_FIRE : T_MAGENTA); P.phys(p, 1.6, -60 * S, 380 * S); }
          for (i = 0; i < 7; i++) smoke(t, CX + rr(-30, 30) * S, CY - i * 22 * S, rr(-20, 20) * S, -rr(70, 130) * S, rr(0.95, 1.1), rr(60, 80) * S, rr(170, 220) * S, 0.6);   /* rising column */
        }
        if (hitDone && t > det + 0.04 && t < det + 0.36) {   /* smoke billows out behind the fireball and curls */
          acc3 += 120 * dt; n = acc3 | 0; acc3 -= n;
          for (i = 0; i < n; i++) { a = rnd() * TAU; v = rr(70, 230) * S;
            smoke(t, CX + cos(a) * rr(20, 90) * S, CY + sin(a) * rr(20, 80) * S, cos(a) * v, sin(a) * v * 0.7 - 60 * S, rr(0.75, 1.05), rr(46, 76) * S, rr(140, 220) * S, 0.72); }
        }
        if (hitDone && pops === 0 && t > det + 0.12) { pops = 1; burst(CX + dir * 70 * S, CY - 40 * S, 16, 0.55); }
        if (hitDone && pops === 1 && t > det + 0.2) { pops = 2; burst(CX - dir * 40 * S, CY + 50 * S, 14, 0.5); }
      },
      over: function (ctx, t) {
        var q, i;
        if (t < det + 0.02) {
          var pr = seg(t, 0.04, 0.42), ch2 = seg(t, 0.42, det), rr2 = RAD * (1 + 0.06 * sin(t * 60) * ch2) * (1 - 0.07 * ei2(ch2));
          glowAt(ctx, sp, T_MAGENTA, CX, CY, rr2 * 2.6 * SX, rr2 * 2.6, 0.25 + 0.35 * ch2);
          runeCircle(ctx, sp, CX, CY, rr2, SX, 1, rot(t), pr, 0.85 + 0.15 * ch2, '#d050ff', (1.7 + 0.8 * ch2) * S, 2);
          if (pr > 0 && pr < 0.35) { var ang = -PI / 2 + (pr / 0.35) * TAU; setTF(CX, CY, SX, 1, rot(t));
            glowAt(ctx, sp, T_WHITE, tfx(cos(ang) * RAD, sin(ang) * RAD), tfy(cos(ang) * RAD, sin(ang) * RAD), 44 * S, 44 * S, 1); }
          glowAt(ctx, sp, T_FIRE, CX, CY, 170 * S * ch2, 170 * S * ch2, 0.7 * ch2);
          glowAt(ctx, sp, T_WHITE, CX, CY, 70 * S * ch2, 70 * S * ch2, 0.8 * ch2);
        }
        if (t >= det) {
          q = t - det;
          var fq = seg(q, 0, 0.5);
          if (fq < 1) {   /* shattered ring fragments flying out and spinning */
            setTF(CX, CY, SX, 1, rot(det)); ctx.beginPath();
            for (i = 0; i < NF; i++) {
              var a0 = FA0[i], a1 = FA1[i], am = (a0 + a1) / 2, rad = FR[i], dd = FV[i] / 6 * (1 - exp(-6 * q)), spn = FS[i] * q;
              var mx = cos(am) * rad, my = sin(am) * rad, ofx = cos(am) * dd, ofy = sin(am) * dd, cs = cos(spn), sn = sin(spn);
              for (var s = 0; s <= 6; s++) { var aa = a0 + (a1 - a0) * s / 6, lx = cos(aa) * rad - mx, ly = sin(aa) * rad - my, wx = mx + lx * cs - ly * sn + ofx, wy = my + lx * sn + ly * cs + ofy;
                if (s === 0) ctx.moveTo(tfx(wx, wy), tfy(wx, wy)); else ctx.lineTo(tfx(wx, wy), tfy(wx, wy)); }
            }
            ctx.lineCap = 'round'; ctx.strokeStyle = '#d050ff'; ctx.globalAlpha = 0.6 * (1 - fq); ctx.lineWidth = 6 * S; ctx.stroke();
            ctx.strokeStyle = '#fff'; ctx.globalAlpha = 1 - fq; ctx.lineWidth = 1.8 * S; ctx.stroke(); ctx.globalAlpha = 1;
          }
          var cf = 240 * S * (0.5 + 0.5 * eo3(q / 0.1)), ff = 0.6 + 0.4 * eo2(q / 0.3);
          glowAt(ctx, sp, T_WHITE, CX, CY, cf, cf, 0.5 * (1 - seg(q, 0, 0.16)));
          glowAt(ctx, sp, T_FIRE, CX, CY, 420 * S * ff, 380 * S * ff, 0.42 * (1 - seg(q, 0.05, 0.6)));
          glowAt(ctx, sp, T_MAGENTA, CX, CY, 360 * S, 360 * S, 0.25 * (1 - seg(q, 0, 0.5)));
          var k1 = seg(q, 0, 0.38); ringE(ctx, CX, CY, 380 * S * eo3(k1), 380 * S * eo3(k1), 7 * S * (1 - k1) + 1, '#ff9a40', 0.8 * (1 - k1));
          var k2 = seg(q, 0.07, 0.5); if (k2 > 0) ringE(ctx, CX, CY, 270 * S * eo3(k2) * SX, 270 * S * eo3(k2), 5 * S * (1 - k2) + 1, '#c050ff', 0.75 * (1 - k2));
        }
      }
    };
  }

  /* ================================================================ LUNA BLADE (Canvas2D fallback for the WebGL2 version)
     A rune portal draws on above the target, the moon blade slides out of it, rises, plunges; hit-stop,
     crescent moon slashes, ground rune circle, rings, sparks and shards; the blade then dissolves. */
  function bladeSprite(L, w, dpr, sp) {
    var gw = w * 3, hilt = w * 1.5, pad = 8, cw = gw + pad * 2, chh = L + hilt + w + pad * 2, c = mk(cw * dpr, chh * dpr), x = c.getContext('2d');
    var cx = cw / 2, tip = chh - pad, base = tip - L, k, q, yy, gl;
    x.scale(dpr, dpr);
    x.beginPath(); x.moveTo(cx, tip); x.quadraticCurveTo(cx + w * 0.56, tip - L * 0.16, cx + w * 0.5, tip - L * 0.34); x.lineTo(cx + w * 0.42, base);
    x.lineTo(cx - w * 0.42, base); x.lineTo(cx - w * 0.5, tip - L * 0.34); x.quadraticCurveTo(cx - w * 0.56, tip - L * 0.16, cx, tip); x.closePath();
    var g = x.createLinearGradient(cx - w / 2, 0, cx + w / 2, 0);
    g.addColorStop(0, 'rgba(225,200,255,0.95)'); g.addColorStop(0.16, 'rgba(140,80,255,0.6)'); g.addColorStop(0.5, 'rgba(96,50,230,0.45)'); g.addColorStop(0.84, 'rgba(140,80,255,0.6)'); g.addColorStop(1, 'rgba(225,200,255,0.95)');
    x.fillStyle = g; x.fill(); x.strokeStyle = 'rgba(245,235,255,0.9)'; x.lineWidth = 1.2; x.stroke();
    x.lineCap = 'round'; x.strokeStyle = 'rgba(235,210,255,0.9)'; x.lineWidth = max(1, w * 0.045); x.beginPath();
    for (k = 0, yy = base + w * 0.7; yy < tip - L * 0.3; yy += w * 0.85, k++) { gl = sp.glyphs[(k * 5 + 3) % 18];
      for (q = 0; q < gl.length; q += 4) { x.moveTo(cx + gl[q] * w * 0.15, yy + gl[q + 1] * w * 0.2); x.lineTo(cx + gl[q + 2] * w * 0.15, yy + gl[q + 3] * w * 0.2); } }
    x.stroke();
    var r1 = gw * 0.5, gc = base - r1 * 0.62;   /* crescent crossguard, grip, pommel gem */
    x.beginPath(); x.arc(cx, gc, r1, 0.1 * PI, 0.9 * PI, false); x.arc(cx, gc - r1 * 0.2, r1 * 0.9, 0.87 * PI, 0.13 * PI, true); x.closePath();
    x.fillStyle = 'rgba(170,130,255,0.75)'; x.fill(); x.strokeStyle = '#fff'; x.stroke();
    x.fillStyle = 'rgba(120,80,220,0.8)'; x.fillRect(cx - w * 0.14, base - hilt, w * 0.28, hilt - w * 0.2);
    x.drawImage(sp.glow[T_WHITE], cx - w * 0.35, base - hilt - w * 0.55, w * 0.7, w * 0.7);
    return { c: c, w: cw, h: chh, tx: cx, ty: tip };
  }
  function cres(ctx, x, y, r, a0, span, th, a) {
    if (a <= 0.004 || span <= 0) return; var am = a0 + span / 2;
    ctx.beginPath(); ctx.arc(x, y, r, a0, a0 + span); ctx.arc(x - cos(am) * th, y - sin(am) * th, r, a0 + span, a0, true); ctx.closePath();
    ctx.fillStyle = '#8a5cff'; ctx.globalAlpha = a * 0.6; ctx.fill();
    ctx.beginPath(); ctx.arc(x, y, r, a0, a0 + span); ctx.strokeStyle = '#fff'; ctx.lineWidth = max(1, th * 0.16); ctx.globalAlpha = a; ctx.stroke(); ctx.globalAlpha = 1;
  }
  function luna(R, G) {
    var S = G.S, P = R.P, sp = R.sp, dir = G.dir, X = clamp(G.r.left + G.r.width * (0.5 + 0.06 * dir), 130 * S, G.vw - 130 * S), GY = G.gy, bs = clamp(min(S * 1.1, (GY - 60) / 380), 0.4, 1.8);
    var L = 200 * bs, bl = bladeSprite(L, 30 * bs, R.dpr, sp), Cy = max(30, GY - L * 0.9 - 50 * bs), imp = 0.5, hitDone = false, shat = false, acc = 0;
    function tipAt(t) {
      if (t < 0.36) return Cy + L * 0.82 * eo3(seg(t, 0.1, 0.36));
      if (t < 0.42) return Cy + L * 0.82 - 14 * bs * eo2(seg(t, 0.36, 0.42));
      return lerp(Cy + L * 0.82 - 14 * bs, GY + 12 * bs, ei3(seg(t, 0.42, imp)));
    }
    return {
      dur: 1.45, bloom: [0.32, 0.6],
      update: function (t, dt) {
        var i, n, p, a, v;
        if (dt <= 0) return;
        if (t < 0.4) { acc += 80 * dt; n = acc | 0; acc -= n;   /* motes drawn into the portal */
          for (i = 0; i < n; i++) { a = rnd() * TAU; var rd = rr(110, 170) * bs, qx = X + cos(a) * rd, qy = Cy + sin(a) * rd * 0.4;
            p = P.add(K_GLOW, qx, qy, (X - qx) * 2.4, (Cy - qy) * 2.4, 0.42, rr(5, 8) * S, 2 * S, rnd() < 0.25 ? T_WHITE : T_LILAC); P.set(p, 0.8, 0); } }
        if (t > 0.46 && !shat) { shat = true;   /* the portal breaks into embers */
          for (i = 0; i < 36; i++) { a = rnd() * TAU; var x0 = X + cos(a) * 95 * bs, y0 = Cy + sin(a) * 28 * bs;
            p = P.add(i % 3 ? K_GLOW : K_SHARD, x0, y0, cos(a) * rr(60, 220) * S, rr(-80, 40) * S, rr(0.4, 0.8), rr(6, 12) * S, 1.5 * S, rnd() < 0.5 ? T_LILAC : T_VIOLET); P.phys(p, 1.8, 200 * S, 0); P.set(p, 1, 0, rr(-10, 10)); } }
        if (t >= imp && !hitDone) {
          hitDone = true; R.hit(0.075, 10 * S, dir);
          for (i = 0; i < 50; i++) { a = -PI / 2 + rr(-1.3, 1.3); v = rr(320, 1000) * S;
            p = P.add(K_SPARK, X + rr(-6, 6) * S, GY, cos(a) * v, sin(a) * v, rr(0.3, 0.7), rr(1.8, 3) * S, 0.026, i % 4 ? T_LILAC : T_WHITE); P.phys(p, 2.4, 1300 * S, 0); }
          for (i = 0; i < 22; i++) { a = -PI / 2 + rr(-1.4, 1.4); v = rr(200, 600) * S;
            p = P.add(K_SHARD, X, GY - 8 * S, cos(a) * v, sin(a) * v, rr(0.5, 0.95), rr(9, 18) * S, 0, i % 2 ? T_VIOLET : T_LILAC); P.phys(p, 2.2, 900 * S, 0); P.set(p, 1, rnd(), rr(-16, 16)); }
          for (i = 0; i < 18; i++) { a = -PI / 2 + rr(-1, 1); v = rr(90, 360) * S;
            p = P.add(K_FLAME, X + rr(-14, 14) * S, GY - rr(0, 20) * S, cos(a) * v, sin(a) * v, rr(0.35, 0.6), rr(24, 36) * S, rr(56, 84) * S, 4 + (i & 3)); P.phys(p, 3, -80 * S, 160 * S); P.set(p, 0.6, 0.12); }
        }
      },
      over: function (ctx, t) {
        var fs = 1 - seg(t, 0.46, 0.62), q;
        if (fs > 0) { glowAt(ctx, sp, T_VIOLET, X, Cy, 260 * bs, 60 * bs, 0.5 * fs * eo3(seg(t, 0, 0.26)));
          runeCircle(ctx, sp, X, Cy, 95 * bs, 1, 0.3, t * 1.6, eo2(seg(t, 0, 0.28)), 0.9 * fs, '#8f5cff', 1.3 * S, 0); }
        if (t > 0.1 && t < 1.3) {
          var tip = tipAt(t), bx = X - bl.tx, by = tip - bl.ty, top = t < 0.42 ? Cy : -1e4, bot = t >= imp - 0.01 ? GY + 3 * S : 1e5, fa = 1 - seg(t, 0.95, 1.28);
          ctx.save(); ctx.beginPath(); ctx.rect(0, top, R.vw, max(0, bot - top)); ctx.clip();
          if (t > 0.42 && t < imp + 0.03) { var v = seg(t, 0.42, imp); for (var gi = 3; gi >= 1; gi--) { ctx.globalAlpha = 0.2 / gi * v; ctx.drawImage(bl.c, bx, by - gi * 30 * bs * v, bl.w, bl.h); } }
          ctx.globalAlpha = fa; ctx.drawImage(bl.c, bx, by, bl.w, bl.h);
          ctx.restore(); ctx.globalAlpha = 1;
          var y0 = max(top, by), y1 = min(bot, tip);
          if (y1 > y0) glowAt(ctx, sp, T_VIOLET, X, (y0 + y1) / 2, 90 * bs, (y1 - y0) * 1.25, 0.16 * fa);
        }
        if (t >= imp) {
          q = t - imp;
          glowAt(ctx, sp, T_WHITE, X, GY - 8 * S, 200 * S * (0.6 + 0.4 * eo3(q / 0.12)), 110 * S, 0.45 * (1 - seg(q, 0, 0.18)));
          runeCircle(ctx, sp, X, GY, 130 * S, 1, 0.26, -q * 1.1, eo3(seg(q, 0, 0.22)), 0.9 * (1 - seg(t, 0.95, 1.4)), '#8f5cff', 1.3 * S, 7);
          var k1 = seg(q, 0, 0.5); ringE(ctx, X, GY, 280 * S * eo3(k1), 56 * S * eo3(k1), 6 * S * (1 - k1) + 1, '#a47cff', 0.8 * (1 - k1));
          var k2 = seg(q, 0.06, 0.5); if (k2 > 0) ringE(ctx, X, GY, 190 * S * eo3(k2), 38 * S * eo3(k2), 4 * S * (1 - k2) + 1, '#6a4cff', 0.7 * (1 - k2));
          for (var c = 0; c < 2; c++) { var kc = seg(q, c * 0.05, 0.4 + c * 0.05); if (kc <= 0 || kc >= 1) continue;
            var r = (c ? 120 : 150) * S, a0 = PI * 0.12 + (c ? -0.35 : 0.35) * dir;
            cres(ctx, X + (c ? 30 : -26) * S * dir, GY - (c ? 70 : 95) * S, r, a0, PI * 0.76 * eo3(kc * 2.2), r * 0.2, pow(1 - kc, 1.3)); }
        }
      }
    };
  }
  return { run: run, phoenix: phoenix, splash: splash, luna: luna };
  })();

  /* ================================================================== WebGL2 scope: LUNA BLADE
     A rune circle hovers over the target, a giant moon blade forms in it and is cast down; two moon-crescent
     slashes and a ground rune ring on impact; the circle shatters into shards. One persistent, lazily created
     GL canvas, attached only while an effect plays. Returns null when WebGL2 or a shader is unavailable. */
  var lunaGL = (function () {
  var COMMON = `#version 300 es
precision highp float;
uniform vec2 uRes; uniform float uSc; uniform float uT; uniform vec2 uTg; uniform float uDir; uniform float uS; uniform float uEnc; uniform vec4 uV0;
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
mat2 rot(float a){ float c=cos(a), s=sin(a); return mat2(c,s,-s,c); }
float sdSeg(vec2 p, vec2 a, vec2 b){ vec2 pa=p-a, ba=b-a; float h=clamp(dot(pa,ba)/max(dot(ba,ba),1e-5),0.,1.); return length(pa-ba*h); }
float ln(float d, float w){ return exp(-(d*d)/(w*w)); }
float eo(float x){ x=clamp(x,0.,1.); return 1.-pow(1.-x,3.); }
vec2 px(){ vec2 f=gl_FragCoord.xy/uSc; return vec2(f.x, uRes.y-f.y); }
vec2 vorCell(vec2 x){ vec2 n=floor(x), f=fract(x); float md=8.; vec2 mc=n;
  for(int j=-1;j<=1;j++) for(int i=-1;i<=1;i++){ vec2 g=vec2(i,j); vec2 r=g+hash2(n+g)-f; float d=dot(r,r); if(d<md){ md=d; mc=n+g+hash2(n+g); } }
  return mc; }
const vec4 GS[8]=vec4[8](vec4(-.28,-.32,-.28,.32),vec4(.28,-.32,.28,.32),vec4(0.,-.34,0.,.34),vec4(-.28,-.32,.28,-.32),
  vec4(-.28,.32,.28,.32),vec4(-.28,-.32,.28,.32),vec4(-.28,0.,.28,0.),vec4(.28,-.32,-.28,.32));
float glyph(vec2 g, float id){ float d=1e3; int cnt=0;
  for(int k=0;k<8;k++){ float h=hash(vec2(id*1.37+3.1, float(k)*7.13+id)); if(h>0.56 && cnt<3){ cnt++; vec4 s=GS[k]; d=min(d, sdSeg(g, s.xy, s.zw)); } }
  if(cnt==0) d=sdSeg(g,GS[2].xy,GS[2].zw);
  return d; }
/* SDF rune circle: (crisp line intensity, soft halo, draw head); q in px around the centre */
vec3 runeCircle(vec2 q, float R, float ang, float draw, float sh, float seed, float nStar, float w){
  if(dot(q,q)>R*R*(1.15+sh*1.8)*(1.15+sh*1.8)) return vec3(0.);
  float fadeMul=1., flash=0.;
  if(sh>0.){ vec2 cc=vorCell(q/(R*0.26)+seed); vec2 h=hash2(cc*1.7+seed); float dl=h.x*0.45;
  float s=clamp((sh-dl)/(1.-dl*0.9),0.,1.); vec2 ctr=cc*R*0.26-seed*R*0.26; vec2 dv=normalize(ctr+vec2(1e-3));
  q-=dv*(s*s*R*0.55+s*R*0.08)+vec2(0.,s*s*R*0.25); q=rot((h.y-0.5)*s*1.2)*q;
  fadeMul=1.-smoothstep(0.25,1.,s); flash=step(0.001,s)*exp(-s*9.)*2.; }
  float r=length(q); float a=atan(q.y,q.x); float aa=fract((a-ang)/TAU+2.);
  float dR=smoothstep(0.,0.55,draw), dG=smoothstep(0.25,0.8,draw), dS=clamp((draw-0.45)/0.45,0.,1.), dI=smoothstep(0.85,1.,draw);
  float I=0., dmin=1e4;
  float vr=smoothstep(dR+0.004,dR-0.004,aa);
  float d1=abs(r-R), d2=abs(r-R*0.945), d3=abs(r-R*0.66), d4=abs(r-R*0.61);
  I+=(ln(d1,w*1.25)+ln(d2,w*0.8)*0.8)*vr; dmin=min(dmin, mix(1e4,min(d1,d2),vr));
  float vr2=smoothstep(dR+0.004,dR-0.004,fract(aa+0.5));
  I+=(ln(d3,w)*0.9+ln(d4,w*0.7)*0.6)*vr2; dmin=min(dmin, mix(1e4,min(d3,d4),vr2));
  float b0=R*0.70, b1=R*0.905, chh=b1-b0, N=32.;
  float ca=aa*N, ci=floor(ca), cu=fract(ca)-0.5, cw=TAU*(b0+b1)*0.5/N, cv=(r-(b0+b1)*0.5)/chh;
  if(abs(cv)<0.6 && ci/N<dG){ float gd=glyph(vec2(cu*cw/chh, cv)*1.12, ci+seed*31.)*chh/1.12; I+=ln(gd,w*0.85); dmin=min(dmin,gd); }
  float rs=R*0.61, sa=-ang*1.4+seed;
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
`;
  var LUNA = COMMON + `
float bladeSD(vec2 q, float L, float W){
  float v=-q.y; float hw=W*0.5*min(1., v/(W*2.2)); hw*=1.-0.18*smoothstep(L*0.4,L,v);
  float d=max(max(abs(q.x)-hw, -v), v-L);
  vec2 g=q-vec2(0.,-L-W*0.12); g.y-=abs(g.x)*abs(g.x)/(W*9.); vec2 bb=abs(g)-vec2(W*1.45,W*0.13); float dg=length(max(bb,0.))+min(max(bb.x,bb.y),0.);
  vec2 h=q-vec2(0.,-L-W*0.95); vec2 hb=abs(h)-vec2(W*0.15,W*0.7); float dh=length(max(hb,0.))+min(max(hb.x,hb.y),0.);
  vec2 m=q-vec2(0.,-L-W*2.05); float dm=max(length(m)-W*0.6, -(length(m-vec2(W*0.26,-W*0.16))-W*0.5));
  return min(min(d,dg),min(dh,dm)); }
float crescent(vec2 q, float R, float a0, float span, float rev, float th, out float edge){
  float r=length(q); float a=atan(q.y,q.x); float u=mod(a-a0+TAU*2.,TAU)/span; edge=0.;
  if(u>1.||u>rev) return 0.;
  float tp=th*pow(sin(PI*u),0.7); float dOut=r-R, dIn=(R-tp)-r;
  float inside=smoothstep(1.6,-1.6,max(dOut,dIn)), tail=smoothstep(rev-0.95,rev-0.05,u);
  edge=ln(dOut,1.8)*tail;
  return inside*tail; }
void main(){
  vec2 p=px(); float t=uT, S=uS, TI=0.44; vec2 C=uV0.xy, G=uTg;
  vec3 col=vec3(0.);
  if(t<1.3){   /* hovering rune circle (horizontal disc in perspective) */
  vec2 q=p-C; q.y/=0.36; float R=S*0.5;
  vec3 rc=runeCircle(q,R,t*0.8,eo(t/0.3),clamp((t-0.52)/0.55,0.,1.),2.0,6.,1.9);
  float fl=1.+1.6*exp(-max(t-TI,0.)*9.)*step(TI,t);
  col+=(vec3(0.5,0.3,1.0)*rc.x*1.1+vec3(0.35,0.2,0.9)*rc.y*0.2+vec3(1.)*rc.z*2.2)*fl;
  }
  float tau=t-TI;
  if(t>0.14 && t<1.0){   /* the giant moon blade: violet energy body, flowing veins, engraved runes, thin hot edge */
  float L=S*0.92, W=S*0.15, y0=C.y+S*0.12, y1=G.y+S*0.12;
  float ty=t<0.34 ? mix(C.y-L*0.25, y0, eo((t-0.14)/0.2)) : mix(y0, y1, pow(clamp((t-0.34)/(TI-0.34),0.,1.),2.6));
  vec2 q=p-vec2(G.x, ty); float d=bladeSD(q,L,W), v=-q.y;
  float n=fbm(vec2(q.x/W*1.4, q.y/W*0.45-t*5.));
  float form=smoothstep(0.14,0.32,t)*1.25, gone=smoothstep(0.6,0.95,t)*1.3;
  float show=smoothstep(n-0.08,n+0.08,form)*(1.-smoothstep(n-0.1,n+0.1,gone));
  if(tau>0.) show*=1.-smoothstep(G.y-2., G.y+S*0.05, p.y);
  float fill=smoothstep(1.2,-2.5,d), inner=smoothstep(0.,-W*0.16,d), rim=ln(d,1.25);
  float cell=W*0.95, gd=glyph(vec2(q.x,(fract(v/cell)-0.5)*cell)/(cell*1.05), floor(v/cell)+3.)*cell*1.05;
  float rn=ln(gd,1.15)*smoothstep(W*1.6,W*2.4,v)*step(v,L*0.9)*inner;
  float vein=smoothstep(0.58,0.86,fbm(vec2(q.x/W*3.,v/W*0.8-t*7.)));
  float fuller=ln(q.x,1.4)*step(0.,v)*step(v,L)*smoothstep(0.,W*2.,v);
  vec3 bc=vec3(0.34,0.15,0.9)*fill*(0.3+0.7*n)+vec3(0.62,0.38,1.)*inner*vein*0.42+vec3(0.88,0.66,1.)*rn*0.8
    +vec3(0.6,0.45,1.)*fuller*0.3+vec3(1.,0.95,1.)*rim*0.95+vec3(0.3,0.14,1.)*exp(-max(d,0.)/8.)*0.18;
  col+=bc*show;
  if(t>0.34 && t<TI+0.06){   /* fall smear: ghosts of the blade above it and streaks off the edges */
    float k=clamp((t-0.34)/(TI-0.34),0.,1.); float off=S*0.27*k*k*(1.-smoothstep(TI,TI+0.06,t)); float tr=0.;
    for(int i=1;i<6;i++){ float fi=float(i); tr+=exp(-max(bladeSD(q+vec2(0.,fi*off),L,W),0.)/2.5)*(1.-fi/6.); }
    float streak=ln(abs(q.x)-W*0.5,2.)*smoothstep(0.,-S*0.9*k,q.y)*step(q.y,0.);
    col+=vec3(0.4,0.28,1.)*(tr*0.2+streak*0.4);
  }
  }
  if(tau>0.){
  vec2 dg=p-G; dg.y*=1.6;
  col+=vec3(0.8,0.7,1.)*exp(-dot(dg,dg)/(S*S*0.01))*exp(-tau*14.)*1.5;   /* local, brief impact flash */
  vec2 q=p-G; q.x*=uDir; float e1, e2;
  float c1=crescent(q-vec2(-S*0.12,-S*0.18),S*0.56,-2.55,2.8,eo(tau/0.09),S*0.13,e1), f1=1.-smoothstep(0.14,0.5,tau);
  float c2=tau>0.05?crescent(vec2(-q.x,q.y)-vec2(-S*0.12,-S*0.18),S*0.5,-2.55,2.8,eo((tau-0.05)/0.09),S*0.11,e2):0., f2=1.-smoothstep(0.2,0.55,tau);
  if(tau<=0.05) e2=0.;
  vec3 cb=vec3(0.48,0.32,1.0), ce=vec3(0.92,0.92,1.0);
  col+=(cb*c1+ce*(c1*e1+e1)*1.4)*f1+(cb*c2*0.9+ce*(c2*e2+e2)*1.3)*f2;
  vec2 g=p-G; g.y/=0.3; float k=clamp(tau/0.5,0.,1.), rr=S*(0.1+1.05*eo(k)), gr=length(g);
  col+=vec3(0.6,0.5,1.)*ln(gr-rr,2.5+9.*k)*pow(1.-k,1.6)*1.4+vec3(0.4,0.3,1.)*smoothstep(rr,0.,gr)*0.25*(1.-k)*(1.-k);
  vec3 gc=runeCircle(g, S*0.42, -tau*1.2, eo(tau/0.12), clamp((tau-0.3)/0.5,0.,1.), 7., 5., 2.2);
  col+=(vec3(0.5,0.3,1.)*gc.x*1.3+vec3(0.3,0.2,1.)*gc.y*0.3)*(1.-smoothstep(0.35,0.8,tau));
  }
  o=vec4(col*uEnc, 0.);
}`;
  /* particles: analytic motion (drag + gravity), one instanced quad each. kind 0 spark, 1 ember, 2 rune shard, 3 dust puff, 4 mote */
  var PART_VS = `#version 300 es
precision highp float;
layout(location=0) in vec4 aP; layout(location=1) in vec4 aT; layout(location=2) in vec4 aK;
uniform vec2 uRes; uniform float uT;
out vec2 vUv; out float vAge; flat out vec4 vK;
void main(){
  float t=uT-aT.x, age=t/aT.y; vec2 corner=vec2(float(gl_VertexID&1), float(gl_VertexID>>1))*2.-1.; vK=aK;
  if(t<0.||age>1.){ gl_Position=vec4(2.,2.,2.,1.); vUv=vec2(0.); vAge=1.; return; }
  float k=max(aT.z,0.001), e=exp(-k*t); vec2 p=aP.xy+aP.zw*(1.-e)/k+vec2(0.,aT.w)/k*(t-(1.-e)/k), v=aP.zw*e+vec2(0.,aT.w)/k*(1.-e);
  float kind=aK.y, sz=aK.x, len=sz; vec2 dv=vec2(1.,0.);
  if(kind>0.5&&kind<1.5 || kind>2.5&&kind<3.5) p+=vec2(sin(t*3.1+aK.z*6.28), cos(t*2.3+aK.z*4.))*(14.*t);
  if(kind<0.5){ float sp=length(v); dv=sp>1.?v/sp:vec2(1.,0.); sz*=1.-age*0.5; len=max(sz*1.5, sp*0.02); p-=dv*len*0.5; }
  else if(kind>2.5&&kind<3.5){ sz*=1.+age*2.2; len=sz; }
  else { float a=aK.z*20.+t*(kind>1.5&&kind<2.5?7.*(aK.z-0.5):0.); dv=vec2(cos(a),sin(a)); }
  vec2 w=p+dv*corner.x*len+vec2(-dv.y,dv.x)*corner.y*sz;
  vUv=corner; vAge=age; vec2 ndc=w/uRes*2.-1.; gl_Position=vec4(ndc.x,-ndc.y,0.,1.);
}`;
  var PART_FS = `#version 300 es
precision highp float;
in vec2 vUv; in float vAge; flat in vec4 vK; out vec4 o; uniform float uEnc;
vec3 pal(float id, float h){ return id<1.5 ? mix(vec3(0.6,0.1,0.85),vec3(1.,0.8,1.),h*h)*(1.+h*1.6) : mix(vec3(0.3,0.3,1.),vec3(0.9,0.93,1.),h*h)*(1.+h*1.6); }
void main(){ float k=vK.y, a=vAge; vec3 c=vec3(0.); float d=length(vUv);
  if(k<0.5){ float f=(1.-vUv.x*vUv.x)*(1.-vUv.y*vUv.y); f*=f; c=pal(vK.w,0.25+0.75*(1.-a))*f*1.4*(1.-a*a); }
  else if(k<1.5){ c=pal(vK.w,0.25+0.6*(1.-a))*exp(-d*d*4.)*(1.-a)*(0.65+0.35*sin(vK.z*50.+a*38.))*1.6; }
  else if(k<2.5){ float e=abs(vUv.x)*0.6+abs(vUv.y), f=smoothstep(1.,0.75,e); c=pal(vK.w,0.9-a*0.6)*(f*0.7+smoothstep(0.6,0.95,e)*f*1.2)*(1.-a)*1.5; }
  else if(k<3.5){ c=vec3(0.32,0.26,0.5)*smoothstep(1.,0.,d)*0.12*smoothstep(0.,0.15,a)*(1.-a); }
  else c=pal(vK.w,0.85)*exp(-d*d*5.)*sin(3.14159*a)*1.6;
  o=vec4(c*uEnc, 0.); }`;
  var FULL_VS = `#version 300 es
void main(){ vec2 p=vec2(float((gl_VertexID<<1)&2), float(gl_VertexID&2)); gl_Position=vec4(p*2.-1.,0.,1.); }`;
  var DOWN_FS = `#version 300 es
precision highp float; uniform sampler2D uSrc; uniform vec2 uTx; uniform vec2 uDst; uniform float uKnee; out vec4 o;
void main(){ vec2 uv=gl_FragCoord.xy/uDst, d=uTx;
  vec3 c=(texture(uSrc,uv-d).rgb+texture(uSrc,uv+vec2(d.x,-d.y)).rgb+texture(uSrc,uv+vec2(-d.x,d.y)).rgb+texture(uSrc,uv+d).rgb)*0.25;
  if(uKnee>0.){ float l=max(c.r,max(c.g,c.b)); c*=max(l-uKnee,0.)/max(l,1e-4); } o=vec4(c,0.); }`;
  var UP_FS = `#version 300 es
precision highp float; uniform sampler2D uSrc; uniform vec2 uTx; uniform vec2 uDst; out vec4 o;
void main(){ vec2 uv=gl_FragCoord.xy/uDst, d=uTx;
  vec3 c=texture(uSrc,uv).rgb*4.+(texture(uSrc,uv+vec2(d.x,0.)).rgb+texture(uSrc,uv-vec2(d.x,0.)).rgb+texture(uSrc,uv+vec2(0.,d.y)).rgb+texture(uSrc,uv-vec2(0.,d.y)).rgb)*2.
  +texture(uSrc,uv+d).rgb+texture(uSrc,uv-d).rgb+texture(uSrc,uv+vec2(d.x,-d.y)).rgb+texture(uSrc,uv+vec2(-d.x,d.y)).rgb;
  o=vec4(c/16.,0.); }`;
  /* composite: scene plus bloom, filmic shoulder that keeps hue (no blow-out to white), premultiplied output */
  var COMP_FS = `#version 300 es
precision highp float; uniform sampler2D uScene; uniform sampler2D uBloom; uniform vec2 uDst; uniform float uEnc; out vec4 o;
void main(){ vec2 uv=gl_FragCoord.xy/uDst; vec3 e=(texture(uScene,uv).rgb+texture(uBloom,uv).rgb*0.5)/uEnc;
  float m=max(e.r,max(e.g,e.b)); vec3 h=e/max(m,1e-4); float tm=1.-exp(-m*1.2);
  e=mix(h,vec3(1.),smoothstep(1.2,4.,m)*0.6)*tm;
  o=vec4(e, clamp(tm*0.35,0.,0.95)); }`;

  var E = null, failed = false, active = [], raf = 0, last = 0, onResize = null;
  var HIT = 440, HITD = 70, DUR = 1350;
  function mkShader(gl, type, src) { var s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return gl.getShaderParameter(s, gl.COMPILE_STATUS) ? s : null; }
  function mkProg(gl, vs, fs) {
    var v = mkShader(gl, gl.VERTEX_SHADER, vs), f = mkShader(gl, gl.FRAGMENT_SHADER, fs); if (!v || !f) return null;
    var p = gl.createProgram(), u = {}, i, n; gl.attachShader(p, v); gl.attachShader(p, f); gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) return null;
    n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (i = 0; i < n; i++) { var info = gl.getActiveUniform(p, i); u[info.name] = gl.getUniformLocation(p, info.name); }
    return { p: p, u: u };
  }
  function engine() {
    if (E) return E; if (failed) return null;
    failed = true;   /* stays set unless everything below succeeds */
    try {
      var cv = D.createElement('canvas'); cv.setAttribute('aria-hidden', 'true');
      cv.style.cssText = 'position:fixed;left:0;top:0;width:100vw;height:100vh;pointer-events:none;z-index:2147483000;display:block;margin:0;padding:0;border:0;';
      var gl = cv.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false, preserveDrawingBuffer: false });
      if (!gl) return null;
      var hdr = !!gl.getExtension('EXT_color_buffer_float');
      var e = { cv: cv, gl: gl, hdr: hdr, enc: hdr ? 1 : 0.25, vao: gl.createVertexArray(), tex: [], w: 0, h: 0,
        luna: mkProg(gl, FULL_VS, LUNA), part: mkProg(gl, PART_VS, PART_FS), down: mkProg(gl, FULL_VS, DOWN_FS), up: mkProg(gl, FULL_VS, UP_FS), comp: mkProg(gl, FULL_VS, COMP_FS) };
      if (!e.luna || !e.part || !e.down || !e.up || !e.comp) { var lc = gl.getExtension('WEBGL_lose_context'); if (lc) lc.loseContext(); return null; }
      cv.addEventListener('webglcontextlost', function (ev) { ev.preventDefault(); E = null; failed = true; finishAll(); });
      failed = false; E = e; return e;
    } catch (err) { return null; }
  }
  function mkTarget(gl, w, h, hdr) {
    var t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
    if (hdr) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null); else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    var f = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, f); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
    return { t: t, f: f, w: w, h: h };
  }
  function resize() {
    var e = E, gl = e.gl, w = max(1, W.innerWidth), h = max(1, W.innerHeight), dpr = min(W.devicePixelRatio || 1, 2), i;
    if (w === e.w && h === e.h && dpr === e.dpr) return;
    e.w = w; e.h = h; e.dpr = dpr; e.cv.width = Math.round(w * dpr); e.cv.height = Math.round(h * dpr);
    for (i = 0; i < e.tex.length; i++) { gl.deleteTexture(e.tex[i].t); gl.deleteFramebuffer(e.tex[i].f); }
    e.tex = [mkTarget(gl, w, h, e.hdr)];   /* scene at CSS-pixel resolution, bloom chain below it */
    for (i = 0; i < 4; i++) { w = max(1, w >> 1); h = max(1, h >> 1); e.tex.push(mkTarget(gl, w, h, e.hdr)); }
  }
  /* hit-stop: time slows to 8% for HITD ms at the impact */
  function remap(ms) { return ms <= HIT ? ms : ms <= HIT + HITD ? HIT + (ms - HIT) * 0.08 : ms - HITD * 0.92; }
  function frame(now) {
    raf = 0;
    try {
      var dt = min(max(now - last, 0), 50); last = now;
      for (var i = active.length - 1; i >= 0; i--) { var a = active[i]; a.real += dt; if (a.real >= a.total) finish(a); }
      if (!active.length || !E) return;
      render(); raf = requestAnimationFrame(frame);
    } catch (err) { finishAll(); }
  }
  function render() {
    var e = E, gl = e.gl, s0 = e.tex[0], i, a, L = e.luna, u = L.u;
    gl.bindVertexArray(e.vao);
    gl.bindFramebuffer(gl.FRAMEBUFFER, s0.f); gl.viewport(0, 0, s0.w, s0.h);
    gl.disable(gl.SCISSOR_TEST); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);
    for (i = 0; i < active.length; i++) {
      a = active[i]; var tl = remap(a.real) / 1000, b = a.box;
      var x0 = max(0, floor(b[0])), y0 = max(0, floor(e.h - b[3])), x1 = min(s0.w, Math.ceil(b[2])), y1 = min(s0.h, Math.ceil(e.h - b[1]));
      if (x1 > x0 && y1 > y0) {
        gl.enable(gl.SCISSOR_TEST); gl.scissor(x0, y0, x1 - x0, y1 - y0);
        gl.useProgram(L.p);
        gl.uniform2f(u.uRes, e.w, e.h); gl.uniform1f(u.uSc, 1); gl.uniform1f(u.uT, tl); gl.uniform2f(u.uTg, a.G[0], a.G[1]);
        gl.uniform1f(u.uDir, a.dir); gl.uniform1f(u.uS, a.S); gl.uniform1f(u.uEnc, e.enc); gl.uniform4f(u.uV0, a.C[0], a.C[1], 0, 0);
        gl.drawArrays(gl.TRIANGLES, 0, 3); gl.disable(gl.SCISSOR_TEST);
      }
      var PP = e.part; gl.useProgram(PP.p);
      gl.uniform2f(PP.u.uRes, e.w, e.h); gl.uniform1f(PP.u.uT, tl); gl.uniform1f(PP.u.uEnc, e.enc);
      gl.bindVertexArray(a.vao); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, a.n); gl.bindVertexArray(e.vao);
      shake(a);
    }
    /* bloom: down chain with a soft knee, tent upsample added back up */
    var Dn = e.down, Up = e.up;
    gl.disable(gl.BLEND); gl.useProgram(Dn.p); gl.activeTexture(gl.TEXTURE0); gl.uniform1i(Dn.u.uSrc, 0);
    for (i = 1; i < 5; i++) { var src = e.tex[i - 1], dst = e.tex[i];
      gl.bindFramebuffer(gl.FRAMEBUFFER, dst.f); gl.viewport(0, 0, dst.w, dst.h); gl.bindTexture(gl.TEXTURE_2D, src.t);
      gl.uniform2f(Dn.u.uTx, 1 / src.w, 1 / src.h); gl.uniform2f(Dn.u.uDst, dst.w, dst.h); gl.uniform1f(Dn.u.uKnee, i === 1 ? 0.32 * e.enc : 0); gl.drawArrays(gl.TRIANGLES, 0, 3); }
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE); gl.useProgram(Up.p); gl.uniform1i(Up.u.uSrc, 0);
    for (i = 4; i > 1; i--) { var s2 = e.tex[i], d2 = e.tex[i - 1];
      gl.bindFramebuffer(gl.FRAMEBUFFER, d2.f); gl.viewport(0, 0, d2.w, d2.h); gl.bindTexture(gl.TEXTURE_2D, s2.t);
      gl.uniform2f(Up.u.uTx, 1 / s2.w, 1 / s2.h); gl.uniform2f(Up.u.uDst, d2.w, d2.h); gl.drawArrays(gl.TRIANGLES, 0, 3); }
    gl.disable(gl.BLEND);
    var C = e.comp; gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, e.cv.width, e.cv.height); gl.useProgram(C.p);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, s0.t); gl.uniform1i(C.u.uScene, 0);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, e.tex[1].t); gl.uniform1i(C.u.uBloom, 1);
    gl.uniform2f(C.u.uDst, e.cv.width, e.cv.height); gl.uniform1f(C.u.uEnc, e.enc);
    gl.drawArrays(gl.TRIANGLES, 0, 3); gl.activeTexture(gl.TEXTURE0);
  }
  function shake(a) {   /* only the newest play on a host shakes it */
    if (!a.own) return;
    for (var i = active.length - 1; i >= 0; i--) if (active[i].host === a.host) { if (active[i] !== a) return; break; }
    var k = (a.real - HIT) / 1000, x = 0, y = 0;
    if (k > 0 && k < 0.45) { var amp = 7 * exp(-k * 9); x = amp * sin(k * 260 + 1.3) * 0.35; y = amp * cos(k * 310); }
    hostShake(a.host, x, y);
  }
  function finish(a) {
    var i = active.indexOf(a); if (i >= 0) active.splice(i, 1);
    if (a.own) hostRelease(a.host);
    try { if (E) { E.gl.deleteVertexArray(a.vao); E.gl.deleteBuffer(a.buf); } } catch (e) {}
    if (!active.length) {
      if (raf) cancelAnimationFrame(raf); raf = 0;
      if (onResize) { W.removeEventListener('resize', onResize); onResize = null; }
      if (E && E.cv.parentNode) E.cv.parentNode.removeChild(E.cv);
    }
    a.resolve();
  }
  function finishAll() { while (active.length) finish(active[0]); }

  /* particle data, built once per play: 12 floats each (pos, vel, t0, life, drag, gravity, size, kind, seed, palette) */
  function rng(seed) { var s = seed >>> 0; return function () { s = (s + 0x6D2B79F5) >>> 0; var t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
  function setup(S, G, C, r) {
    var A = [], TI = 0.44, i, an, sp, R, s;
    function add(x, y, vx, vy, t0, life, drag, grav, size, kind, pal) { A.push(x, y, vx, vy, t0, life, drag, grav, size, kind, r(), pal); }
    function burst(n, sp0, sp1, a0, a1, l0, l1, drag, grav, size, kind, pal) {
      for (var i = 0; i < n; i++) { var an = a0 + (a1 - a0) * r(), sp = sp0 + (sp1 - sp0) * pow(r(), 0.7);
        add(G[0], G[1], cos(an) * sp, sin(an) * sp, TI + r() * 0.03, l0 + (l1 - l0) * r(), drag, grav, size * (0.6 + 0.8 * r()), kind, pal); }
    }
    for (i = 0; i < 46; i++) { an = r() * 6.283; R = S * 0.85 * (0.6 + 0.6 * r()); var x = C[0] + cos(an) * R, y = C[1] + sin(an) * R * 0.4;   /* motes converging */
      add(x, y, (C[0] - x) * 5.8, (C[1] - y) * 5.8, r() * 0.18, 0.3, 6, 0, 3 * (0.7 + 0.6 * r()), 4, 2); }
    burst(54, 300, 1000, -Math.PI * 0.98, -Math.PI * 0.02, 0.3, 0.65, 3, 1200, 1.6, 0, 2);
    burst(22, 200, 600, -Math.PI * 0.85, -Math.PI * 0.15, 0.4, 0.8, 2.5, 900, 3.5, 2, 1);
    for (i = 0; i < 64; i++) { an = r() * 6.283; R = S * 0.5 * (0.6 + 0.4 * r()); sp = 60 + 200 * r();   /* circle shards */
      add(C[0] + cos(an) * R, C[1] + sin(an) * R * 0.36, cos(an) * sp, sin(an) * sp * 0.5 - 40, 0.52 + r() * 0.28, 0.5 + 0.4 * r(), 1.5, 520, 2.5 + 3.5 * r(), 2, r() < 0.6 ? 1 : 2); }
    for (i = 0; i < 34; i++) add(G[0] + (r() - 0.5) * S * 0.7, G[1] - r() * S * 0.1, (r() - 0.5) * 30, -60 - 120 * r(), TI + 0.06 + r() * 0.35, 0.6 + 0.4 * r(), 0.6, -50, 2.2 + 2 * r(), 4, 2);
    for (i = 0; i < 16; i++) { s = r() < 0.5 ? -1 : 1; add(G[0] + s * S * 0.05, G[1], s * (250 + 450 * r()), -20 - 40 * r(), TI + r() * 0.04, 0.7 + 0.3 * r(), 4, -30, S * 0.05 * (0.7 + 0.6 * r()), 3, 0); }
    return A;
  }
  function play(opts) {
    var e, a;
    try {
      e = engine(); if (!e) return null;
      var gl = e.gl, vw = W.innerWidth, vh = W.innerHeight, rect = opts.rect || opts.host.getBoundingClientRect(), dir = opts.dir === -1 ? -1 : 1;
      var S = min(max(170, min(520, min(rect.width, rect.height, vh) * 0.85)), vh * 0.62, vw * 0.9);
      /* target inside the viewport even when the host rect runs past its top or bottom */
      var G = [min(max(rect.left + rect.width * (0.5 + 0.06 * dir), S * 0.55), vw - S * 0.55), min(max(rect.top + rect.height * 0.62, S * 0.78), vh - S * 0.22)];
      var C = [G[0], max(S * 0.22, G[1] - S * 0.95)];
      for (var i = active.length - 1; i >= 0; i--) if (active[i].host === opts.host) finish(active[i]);
      var data = new Float32Array(setup(S, G, C, rng((Math.random() * 1e9) | 0)));
      a = { host: opts.host, own: false, S: S, G: G, C: C, dir: dir, real: 0, total: DUR + HITD * 0.92, n: data.length / 12, box: [G[0] - S * 1.3, C[1] - S * 0.45, G[0] + S * 1.3, G[1] + S * 0.45] };
      a.vao = gl.createVertexArray(); gl.bindVertexArray(a.vao); a.buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, a.buf); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
      for (i = 0; i < 3; i++) { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, 4, gl.FLOAT, false, 48, i * 16); gl.vertexAttribDivisor(i, 1); }
      gl.bindVertexArray(null);
      resize();
      if (gl.isContextLost()) return null;
      return new Promise(function (resolve) {
        a.resolve = resolve; a.own = hostGrab(a.host);
        if (!e.cv.parentNode) D.body.appendChild(e.cv);
        if (!onResize) { onResize = function () { try { if (E) resize(); } catch (err) {} }; W.addEventListener('resize', onResize); }
        active.push(a);
        if (!raf) { last = performance.now(); raf = requestAnimationFrame(frame); }
      });
    } catch (err) { return null; }
  }
  return play;
  })();

  var REG = W.SkillFX;
  REG.register('luna', function (o) { return lunaGL(o) || C2.run(o, C2.luna, 101); });
  REG.register('phoenix', function (o) { return C2.run(o, C2.phoenix, 202); });
  REG.register('splash', function (o) { return C2.run(o, C2.splash, 303); });
})();

  });

  /* ======================= spirit: shelling, field, tiger, wrath, eun, frozen ======================= */
  load(['shelling', 'field', 'tiger', 'wrath', 'eun', 'frozen'], function () {
/* spirit.js: Tactical Trooper and Sakra Devanam / Eun skill effects (Canvas2D, one overlay shared by running plays)
  shelling Siege Shelling:seven glowing shells arc in,flame-tongue impacts,debris,dark smoke columns,scorch marks
  field Tactical Field:a beacon lands,a sharp pre-rendered hex tech field unrolls,pointed light pillars rise
  tiger Fierce Tiger:four wide spear thrusts with air ripples,then a four-claw tiger rake
  wrath Heaven's Wrath: golden spear light rains down, a great pillar lands, a lotus of light blooms
  eun Eun:foxfire gathers,nine fluffy white fox tails fan out around the host,foxfire bursts at the tips
  frozen Surya, Frozen Inferno:an ice-hell seal, a burst of ice crystals with teal and red foxfire, then they shatter
  Layers:additive light pass,3-level downsampled bloom,smoke/scorch/fur composited behind the light,debris on top.*/
(function(){
  'use strict';
  if(typeof window==='undefined'||typeof document==='undefined'||!window.SkillFX)return;
  var PI=Math.PI,TAU=PI*2,sin=Math.sin,cos=Math.cos,min=Math.min,max=Math.max;
  function now(){return performance.now();}
  function clamp(v,a,b){a=a===undefined?0:a;b=b===undefined?1:b;return v<a?a:v>b?b:v;}
  function lerp(a,b,t){return a+(b-a)*t;}
  function eo(t){t=clamp(t);return 1-(1-t)*(1-t)*(1-t);}
  function eo5(t){t=clamp(t);var u=1-t;return 1-u*u*u*u*u;}
  function ei(t){t=clamp(t);return t*t;}
  function rnd(a,b){return a+Math.random()*(b-a);}
  function rgb(c,a){return'rgba('+c[0]+','+c[1]+','+c[2]+','+(a===undefined?1:a)+')';}

  var CYAN=[70,190,255],ICE=[190,238,255],ORANGE=[255,120,30],AMBER=[255,160,50],
  GOLD=[255,196,70],PALEGOLD=[255,236,170],LILAC=[196,160,255],VIOLET=[140,96,255],WHITE=[255,255,255];
  var RAMP_FIRE=[[0,60,8,0,0],[0.12,150,25,5,0.45],[0.3,240,80,10,0.85],[0.52,255,160,40,1],[0.75,255,225,140,1],[1,255,255,245,1]];
  var RAMP_FOX=[[0,50,20,110,0],[0.14,110,60,220,0.4],[0.36,170,130,255,0.8],[0.62,220,200,255,1],[1,255,255,255,1]];
  var TEAL=[63,214,194],FROST=[205,255,248],CRIM=[255,58,84];
  var RAMP_TEAL=[[0,8,40,52,0],[0.14,16,110,120,0.4],[0.36,46,200,186,0.8],[0.62,170,255,238,1],[1,255,255,255,1]];
  var RAMP_RED=[[0,60,0,12,0],[0.14,150,10,32,0.45],[0.36,240,48,72,0.85],[0.62,255,150,150,1],[1,255,245,240,1]];

  /* ---------------- procedural textures ---------------- */
  function mk(w,h){var c=document.createElement('canvas');c.width=w;c.height=h;return c;}
  function hash(x,y,s){var h=(x*374761393+y*668265263+s*1442695041)|0;h=Math.imul(h^(h>>>13),1274126177);return((h^(h>>>16))>>>0)/4294967296;}
  function vnoise(x,y,s){
  var xi=Math.floor(x),yi=Math.floor(y),xf=x-xi,yf=y-yi,u=xf*xf*(3-2*xf),v=yf*yf*(3-2*yf);
  var a=hash(xi,yi,s),b=hash(xi+1,yi,s),c=hash(xi,yi+1,s),d=hash(xi+1,yi+1,s);
  return a+(b-a)*u+(c-a)*v+(a-b-c+d)*u*v;
  }
  function fbm(x,y,s){var t=0,amp=0.5,f=1;for(var o=0;o<4;o++){t+=amp*vnoise(x*f,y*f,s+o*31);amp*=0.5;f*=2.03;}return t/0.9375;}
  function ramp(R,i,out){
  for(var k=1;k<R.length;k++)if(i<=R[k][0])break;
  if(k>=R.length)k=R.length-1;
  var A=R[k-1],B=R[k],t=clamp((i-A[0])/(B[0]-A[0]||1));
  out[0]=lerp(A[1],B[1],t);out[1]=lerp(A[2],B[2],t);out[2]=lerp(A[3],B[3],t);out[3]=lerp(A[4],B[4],t);
  }
  /* 8 frame flame sheet: noise eats the shape away frame by frame (shape 0 round fireball, 1 upward flame tongue) */
  function sheet(R,seed,shape){
  var N=8,Z=64,out=[],col=[0,0,0,0];
  for(var k=0;k<N;k++){
  var c=mk(Z,Z),x=c.getContext('2d'),im=x.createImageData(Z,Z),D=im.data,e=k/(N-1);
  for(var py=0;py<Z;py++)for(var px=0;px<Z;px++){
  var dx=(px+0.5)/(Z/2)-1,dy=(py+0.5)/(Z/2)-1;
  if(shape){dy=dy<0?dy*0.62:dy*1.5;dx*=1.15+(py/Z)*0.3;}
  var r=Math.sqrt(dx*dx+dy*dy),n=fbm(px/15+k*0.41,py/15+k*(shape?0.9:0.47),seed);
  var d=(1-r)*(0.45+1.15*n)*1.28-e*0.95+Math.pow(clamp(1-r),4)*0.22*(1-e);
  ramp(R,clamp(d),col);
  var o=(py*Z+px)*4;D[o]=col[0];D[o+1]=col[1];D[o+2]=col[2];D[o+3]=col[3]*255*clamp(d*3);
  }
  x.putImageData(im,0,0);out.push(c);
  }
  return out;
  }
  function smokeSet(tint,seed,hard){
  var out=[],Z=64;
  for(var v=0;v<4;v++){
  var c=mk(Z,Z),x=c.getContext('2d'),im=x.createImageData(Z,Z),D=im.data;
  for(var py=0;py<Z;py++)for(var px=0;px<Z;px++){
  var dx=(px+0.5)/32-1,dy=(py+0.5)/32-1,r=Math.sqrt(dx*dx+dy*dy);
  var n=fbm(px/13+v*7.3,py/13+v*3.1,seed+v),n2=fbm(px/9+40,py/9+v*5,seed+9);
  var a=clamp((Math.pow(clamp(1-r),1.1)*(0.3+1.2*n)-0.2)*(hard||1.8));
  var sh=0.72+0.6*(n2-0.5)-dy*0.18;
  var o=(py*Z+px)*4;D[o]=tint[0]*sh;D[o+1]=tint[1]*sh;D[o+2]=tint[2]*sh;D[o+3]=a*255;
  }
  x.putImageData(im,0,0);out.push(c);
  }
  return out;
  }
  var GLC={};
  function gl(c){
  var k=c.join();if(GLC[k])return GLC[k];
  var s=mk(64,64),x=s.getContext('2d'),g=x.createRadialGradient(32,32,0,32,32,32);
  var l=[Math.round(lerp(c[0],255,0.6)),Math.round(lerp(c[1],255,0.6)),Math.round(lerp(c[2],255,0.6))];
  g.addColorStop(0,'rgba(255,255,255,1)');g.addColorStop(0.08,rgb(l,0.95));g.addColorStop(0.22,rgb(c,0.55));
  g.addColorStop(0.45,rgb(c,0.18));g.addColorStop(0.7,rgb(c,0.05));g.addColorStop(1,rgb(c,0));
  x.fillStyle=g;x.fillRect(0,0,64,64);return(GLC[k]=s);
  }
  /* pointed light pillar: tip at the top, white core, coloured body, brightest just under the tip, soft at the base */
  var SPC={};
  function spike(c){
  var k=c.join();if(SPC[k])return SPC[k];
  var W=48,H=384,s=mk(W,H),x=s.getContext('2d'),im=x.createImageData(W,H),D=im.data;
  for(var py=0;py<H;py++){
  var v=py/H,wp=v<0.16?Math.pow(v/0.16,0.8):1,va=(v<0.16?1.5:1.5-0.9*(v-0.16)/0.84)*clamp((1-v)/0.08);
  for(var px=0;px<W;px++){
  var y=((px+0.5)/W*2-1)/max(wp,0.02),core=Math.exp(-y*y*26),body=Math.exp(-y*y*3.2)*0.75;
  var o=(py*W+px)*4,a=clamp((core+body)*va);
  D[o]=min(255,c[0]*body+255*core);D[o+1]=min(255,c[1]*body+255*core);D[o+2]=min(255,c[2]*body+255*core);D[o+3]=a*255;
  }
  }
  x.putImageData(im,0,0);return(SPC[k]=s);
  }
  /* scorch: a dark burnt patch with a ragged edge */
  function scorchTex(){
  var Z=96,s=mk(Z,Z),x=s.getContext('2d'),im=x.createImageData(Z,Z),D=im.data;
  for(var py=0;py<Z;py++)for(var px=0;px<Z;px++){
  var dx=(px+0.5)/48-1,dy=(py+0.5)/48-1,r=Math.sqrt(dx*dx+dy*dy),n=fbm(px/10,py/10,77);
  var a=clamp((1-r)*(0.6+1.1*n)*1.6-0.25),o=(py*Z+px)*4;
  D[o]=22;D[o+1]=16;D[o+2]=12;D[o+3]=a*235;
  }
  x.putImageData(im,0,0);return s;
  }
  /* one fluffy fox tail like Eun's portrait: thick at the base, widest a third along, curling to a pointed tip,
  fur strands laid toward the tip and splayed past the silhouette,a lilac rim glow baked in*/
  function tailTex(){
  var N=70,L=520,P=[],th=-PI/2,x=0,y=0,Wm=74,i,s;
  for(i=0;i<=N;i++){
  s=i/N;var w=s<0.34?Wm*(0.62+0.38*sin(s/0.34*PI/2)):Wm*Math.pow(cos((s-0.34)/0.66*PI/2),0.8);
  P.push({x:x,y:y,a:th,w:w});
  th=-PI/2-0.3*s+2.5*Math.pow(s,2.6);x+=cos(th)*L/N;y+=sin(th)*L/N;
  }
  var x0=1e9,x1=-1e9,y0=1e9,y1=-1e9;
  for(i=0;i<=N;i++){x0=min(x0,P[i].x-P[i].w);x1=max(x1,P[i].x+P[i].w);y0=min(y0,P[i].y-P[i].w);y1=max(y1,P[i].y+P[i].w);}
  var M=34,cw=Math.ceil(x1-x0+M*2),ch=Math.ceil(y1-y0+M*2),ox=M-x0,oy=M-y0;
  var cv=mk(cw,ch),c=cv.getContext('2d'),q=[0,0,0,0],sg,k;
  function pt(sv,v,out){var j=min(N-1,(sv*N)|0),f=sv*N-j,A=P[j],B=P[j+1],a=lerp(A.a,B.a,f),w=lerp(A.w,B.w,f);
  out[0]=lerp(A.x,B.x,f)+ox-sin(a)*w*v;out[1]=lerp(A.y,B.y,f)+oy+cos(a)*w*v;out[2]=a;out[3]=w;}
  function poly(va,vb){c.beginPath();for(var i=0;i<=N;i++){pt(i/N,va,q);c.lineTo(q[0],q[1]);}for(i=N;i>=0;i--){pt(i/N,vb,q);c.lineTo(q[0],q[1]);}c.closePath();}
  c.lineJoin='round';
  /* lilac rim glow */
  poly(-1,1);c.shadowColor='rgba(170,130,255,0.9)';c.shadowBlur=24;c.fillStyle='#ece6ff';c.fill();c.shadowBlur=0;
  /* fur tufts along both edges, outlined like the portrait, swept toward the tip */
  for(sg=-1;sg<=1;sg+=2)for(s=0.03;s<0.94;s+=0.05+Math.random()*0.05){
  pt(s,sg*0.45,q);var bx0=q[0],by0=q[1];pt(s,sg,q);
  var a=q[2],tl=(30+Math.random()*34)*(1-s*0.6),nx=-sin(a)*sg,ny=cos(a)*sg;
  var ax=q[0]+cos(a)*tl*1.2+nx*tl*0.3,ay=q[1]+sin(a)*tl*1.2+ny*tl*0.3,bw=tl*(0.4+Math.random()*0.25);
  c.beginPath();c.moveTo(bx0-cos(a)*bw,by0-sin(a)*bw);
  c.quadraticCurveTo(q[0]-cos(a)*bw*0.4+nx*tl*0.3,q[1]-sin(a)*bw*0.4+ny*tl*0.3,ax,ay);
  c.quadraticCurveTo(q[0]+cos(a)*bw*0.6,q[1]+sin(a)*bw*0.6,bx0+cos(a)*bw,by0+sin(a)*bw);
  c.fillStyle='#fbfaff';c.fill();c.strokeStyle='rgba(150,128,205,0.8)';c.lineWidth=1.7;c.stroke();
  }
  /* body, then soft lilac-grey shading on the lower side, clipped to the tail */
  poly(-0.97,0.97);c.fillStyle='#faf8ff';c.fill();
  c.save();c.clip();c.filter='blur(7px)';
  poly(0.3,1.3);c.fillStyle='rgba(188,174,232,0.5)';c.fill();
  poly(0.72,1.3);c.fillStyle='rgba(160,142,215,0.45)';c.fill();
  poly(-1.3,-0.75);c.fillStyle='rgba(205,195,240,0.35)';c.fill();
  c.filter='none';
  /* inner fur lines */
  c.lineCap='round';
  for(k=0;k<46;k++){
  s=0.04+Math.random()*0.82;var v=rnd(-0.6,0.85);pt(s,v,q);
  var a2=q[2]+v*0.35,ln=(26+Math.random()*40)*(1-s*0.5),e2=a2+v*0.25;
  c.beginPath();c.moveTo(q[0],q[1]);c.quadraticCurveTo(q[0]+cos(a2)*ln*0.5,q[1]+sin(a2)*ln*0.5,q[0]+cos(e2)*ln,q[1]+sin(e2)*ln);
  c.strokeStyle=v>0.2?'rgba(150,128,205,0.55)':'rgba(180,165,225,0.45)';c.lineWidth=1.4;c.stroke();
  }
  c.restore();
  var T=P[N];
  return{c:cv,bx:ox,by:oy,tx:T.x+ox,ty:T.y+oy,len:L};
  }
  /* an ice crystal: two facets (lit and shaded), a white glowing rim and ridge, a few cracks, the base fading out */
  function crystalTex(seed,W,H){
  var c=mk(W,H),x=c.getContext('2d'),cx=W/2,hw=W*0.34,tx=cx+(hash(seed,1,5)-0.5)*W*0.12,sy=H*(0.12+0.1*hash(seed,2,5)),mx=cx+(hash(seed,3,5)-0.5)*W*0.1,b=H,k;
  var g=x.createLinearGradient(0,0,0,H);g.addColorStop(0,'rgba(235,255,252,0.95)');g.addColorStop(0.3,'rgba(110,235,220,0.62)');g.addColorStop(1,'rgba(30,140,150,0)');
  x.beginPath();x.moveTo(tx,3);x.lineTo(cx-hw,sy);x.lineTo(cx-hw*0.86,b);x.lineTo(mx,b);x.closePath();x.fillStyle=g;x.fill();
  g=x.createLinearGradient(0,0,0,H);g.addColorStop(0,'rgba(150,245,235,0.75)');g.addColorStop(0.35,'rgba(40,160,170,0.42)');g.addColorStop(1,'rgba(10,70,90,0)');
  x.beginPath();x.moveTo(tx,3);x.lineTo(mx,b);x.lineTo(cx+hw*0.86,b);x.lineTo(cx+hw,sy);x.closePath();x.fillStyle=g;x.fill();
  x.lineJoin='round';x.lineCap='round';x.shadowColor='rgba(120,255,235,1)';x.shadowBlur=max(3,W*0.14);
  x.strokeStyle='rgba(255,255,255,0.95)';x.lineWidth=max(1.4,W*0.032);
  x.beginPath();x.moveTo(cx-hw*0.86,b*0.9);x.lineTo(cx-hw,sy);x.lineTo(tx,3);x.lineTo(cx+hw,sy);x.lineTo(cx+hw*0.86,b*0.9);x.stroke();
  x.lineWidth=max(1,W*0.02);x.globalAlpha=0.85;x.beginPath();x.moveTo(tx,3);x.lineTo(mx,b*0.85);x.stroke();
  x.shadowBlur=0;x.globalAlpha=0.55;x.lineWidth=max(0.8,W*0.012);
  for(k=0;k<5;k++){var yy=H*(0.22+0.55*hash(seed,k,9)),xx=cx+(hash(seed,k,11)-0.5)*hw*1.2;x.beginPath();x.moveTo(xx,yy);x.lineTo(xx+(hash(seed,k,13)-0.5)*hw,yy+H*0.1);x.lineTo(xx+(hash(seed,k,17)-0.5)*hw*1.4,yy+H*0.17);x.stroke();}
  x.globalAlpha=1;x.globalCompositeOperation='destination-in';g=x.createLinearGradient(0,0,0,H);g.addColorStop(0,'#000');g.addColorStop(0.72,'#000');g.addColorStop(1,'rgba(0,0,0,0)');x.fillStyle=g;x.fillRect(0,0,W,H);
  return c;
  }
  var TX=null;
  function tex(){
  if(TX)return TX;
  TX={fire:sheet(RAMP_FIRE,11,0),flame:sheet(RAMP_FIRE,5,1),fox:sheet(RAMP_FOX,23,1),
  smoke:smokeSet([52,46,44],3,2.4),dust:smokeSet([150,132,110],7),steam:smokeSet([170,182,196],13),scorch:scorchTex(),tail:null,
  tfox:sheet(RAMP_TEAL,29,1),rfox:sheet(RAMP_RED,31,1),frost:smokeSet([150,214,214],17),
  cry:{big:[crystalTex(1,96,384),crystalTex(2,96,384),crystalTex(3,96,384)],chip:[crystalTex(7,24,64),crystalTex(8,24,64)]}};
  return TX;
  }
  if(window.requestIdleCallback)requestIdleCallback(function(){try{var T=tex();if(!T.tail)T.tail=tailTex();}catch(e){}},{timeout:2500});

  /* ---------------- particle pool ---------------- */
  var K_GLOW=0,K_SPARK=1,K_SMOKE=2,K_DEBRIS=3,K_FIRE=4,K_PETAL=5,K_MOTE=6,K_SHARD=7;
  var NP=1600,POOL=[],pc=0;
  for(var i=0;i<NP;i++)POOL.push({on:false,k:0,x:0,y:0,vx:0,vy:0,dr:0,g:0,life:1,age:0,s0:1,s1:1,rot:0,vr:0,a:1,
  img:null,imgs:null,col:'#fff',gy:1e9,cu:0,sd:0,asp:1,pw:1.5});
  function spawn(k){
  var p=null;
  for(var i=0;i<NP;i++){var j=(pc+i)%NP;if(!POOL[j].on){p=POOL[j];pc=(j+1)%NP;break;}}
  if(!p){p=POOL[pc];pc=(pc+1)%NP;}
  p.on=true;p.k=k;p.vx=p.vy=p.dr=p.g=p.age=p.rot=p.vr=p.cu=0;p.life=1;p.s0=p.s1=10;p.a=1;
  p.img=null;p.imgs=null;p.gy=1e9;p.sd=Math.random()*100;p.asp=1;p.pw=1.5;return p;
  }
  function glow(x,y,s0,s1,life,c,a,asp,rot){var p=spawn(K_GLOW);p.x=x;p.y=y;p.s0=s0;p.s1=s1;p.life=life;p.img=gl(c);p.a=a;p.asp=asp||1;p.rot=rot||0;return p;}
  function sparks(x,y,n,ang,spread,v0,v1,life,col,w,g,dr){
  for(var i=0;i<n;i++){var p=spawn(K_SPARK),a=ang+(Math.random()-0.5)*spread,v=rnd(v0,v1);
  p.x=x;p.y=y;p.vx=cos(a)*v;p.vy=sin(a)*v;p.life=life*rnd(0.55,1.1);p.col=col;p.s0=w*rnd(0.6,1.2);p.g=g;p.dr=dr;}
  }
  function smoke(x,y,n,r,vx,vy,s0,s1,life,a,set,cu){
  var T=tex();
  for(var i=0;i<n;i++){var p=spawn(K_SMOKE),an=Math.random()*TAU,rr=Math.random()*r;
  p.x=x+cos(an)*rr;p.y=y+sin(an)*rr*0.6;p.vx=vx*rnd(-1,1)+cos(an)*20;p.vy=vy*rnd(0.6,1.2);
  p.s0=s0*rnd(0.7,1.2);p.s1=s1*rnd(0.8,1.25);p.life=life*rnd(0.75,1.15);p.a=a;p.imgs=T[set];p.img=p.imgs[i&3];
  p.rot=Math.random()*TAU;p.vr=rnd(-0.8,0.8);p.dr=1.6;p.cu=cu||30;p.g=-12;}
  }
  function debris(x,y,n,v0,v1,gy,sc){
  for(var i=0;i<n;i++){var p=spawn(K_DEBRIS),a=-PI/2+rnd(-1.2,1.2),v=rnd(v0,v1);
  p.x=x+rnd(-6,6);p.y=y-4;p.vx=cos(a)*v;p.vy=sin(a)*v;p.g=1500;p.dr=0.6;p.gy=gy+rnd(-6,10);
  p.s0=rnd(3,10)*sc;p.life=rnd(0.7,1.15);p.rot=Math.random()*TAU;p.vr=rnd(-14,14);}
  }
  function fire(x,y,n,r,vy,s0,s1,life,set,a){
  var T=tex();
  for(var i=0;i<n;i++){var p=spawn(K_FIRE),an=Math.random()*TAU,rr=Math.random()*r;
  p.x=x+cos(an)*rr;p.y=y+sin(an)*rr*0.7;p.vx=cos(an)*rr*2.2;p.vy=vy*rnd(0.5,1.3)+sin(an)*rr*1.5;
  p.s0=s0*rnd(0.7,1.2);p.s1=s1*rnd(0.8,1.2);p.life=life*rnd(0.7,1.2);p.imgs=T[set];p.dr=2.2;p.g=-40;
  p.rot=set==='fire'?Math.random()*TAU:rnd(-0.25,0.25);p.vr=set==='fire'?rnd(-2,2):0;p.a=a===undefined?1:a;}
  }
  /* a flame tongue thrown along ang, its tip pointing the way it flies */
  function tongue(x,y,ang,v,s0,s1,life){
  var p=spawn(K_FIRE);p.x=x;p.y=y;p.vx=cos(ang)*v;p.vy=sin(ang)*v;p.rot=ang+PI/2;
  p.s0=s0;p.s1=s1;p.life=life;p.imgs=tex().flame;p.dr=3.2;p.g=-260;p.a=0.9;
  }
  function petals(x,y,n,v0,v1,c,sc,life){
  for(var i=0;i<n;i++){var p=spawn(K_PETAL),a=-PI/2+rnd(-1.4,1.4),v=rnd(v0,v1);
  p.x=x;p.y=y;p.vx=cos(a)*v;p.vy=sin(a)*v;p.g=160;p.dr=2.6;p.life=(life||1)*rnd(0.7,1.3);
  p.s0=rnd(9,16)*sc;p.img=gl(c);p.rot=Math.random()*TAU;p.vr=rnd(-7,7);p.a=0.9;}
  }
  /* ice chips: small crystal sprites that tumble and fall */
  function shards(x,y,n,ang,spread,v0,v1,sz,life){
  var T=tex();
  for(var i=0;i<n;i++){var p=spawn(K_SHARD),a=ang+(Math.random()-0.5)*spread,v=rnd(v0,v1);
  p.x=x;p.y=y;p.vx=cos(a)*v;p.vy=sin(a)*v;p.g=1100;p.dr=0.9;p.life=life*rnd(0.7,1.2);p.s0=sz*rnd(0.6,1.3);
  p.img=T.cry.chip[i&1];p.rot=Math.random()*TAU;p.vr=rnd(-12,12);p.a=0.95;}
  }
  function mote(x,y,vx,vy,life,col,s,g){var p=spawn(K_MOTE);p.x=x;p.y=y;p.vx=vx;p.vy=vy;p.life=life;p.col=col;p.s0=s;p.g=g||0;p.dr=1.2;return p;}

  function stepParticles(dt){
  for(var i=0;i<NP;i++){
  var p=POOL[i];if(!p.on)continue;
  p.age+=dt;if(p.age>=p.life){p.on=false;continue;}
  var f=1-p.dr*dt;if(f<0)f=0;
  p.vx*=f;p.vy*=f;p.vy+=p.g*dt;
  if(p.cu)p.vx+=sin(p.y*0.017+p.sd+p.age*1.9)*p.cu*dt*4;
  if(p.k===K_PETAL)p.vx+=sin(p.age*7+p.sd)*260*dt;
  p.x+=p.vx*dt;p.y+=p.vy*dt;p.rot+=p.vr*dt;
  if(p.y>p.gy){p.y=p.gy;p.vy*=-0.32;p.vx*=0.55;p.vr*=0.5;}
  }
  }

  /* rings: ground or air shockwaves with a bright leading edge and a dark lensing band just inside */
  var RINGS=[];
  function ring(x,y,r0,r1,life,c,w,sq,rot,delay){RINGS.push({x:x,y:y,r0:r0,r1:r1,life:life,c:rgb(c),w:w,sq:sq,rot:rot||0,age:-(delay||0)});}

  /* tapered stroke along a quadratic curve; mode 0 crescent (tapered both ends), 1 lance (thick at head, sharp tip) */
  var TL=new Float32Array(64),TR=new Float32Array(64);
  function taper(c,ax,ay,qx,qy,bx,by,u0,u1,W,mode){
  if(u1-u0<0.003||W<=0.05)return false;
  var n=22;
  for(var i=0;i<=n;i++){
  var s=i/n,u=u0+(u1-u0)*s,iu=1-u;
  var x=iu*iu*ax+2*iu*u*qx+u*u*bx,y=iu*iu*ay+2*iu*u*qy+u*u*by;
  var tx=2*iu*(qx-ax)+2*u*(bx-qx),ty=2*iu*(qy-ay)+2*u*(by-qy),l=Math.sqrt(tx*tx+ty*ty)||1;
  var w=mode===1?W*Math.pow(s,1.3)*min(1,(1-s)*7+0.04):W*Math.pow(sin(PI*s),0.75)*(0.5+0.5*s);
  TL[i*2]=x-ty/l*w;TL[i*2+1]=y+tx/l*w;TR[i*2]=x+ty/l*w;TR[i*2+1]=y-tx/l*w;
  }
  c.beginPath();c.moveTo(TL[0],TL[1]);
  for(i=1;i<=n;i++)c.lineTo(TL[i*2],TL[i*2+1]);
  for(i=n;i>=0;i--)c.lineTo(TR[i*2],TR[i*2+1]);
  c.closePath();return true;
  }
  /* three passes of a tapered shape: wide colour haze, colour body, white-hot core */
  function slash3(c,ax,ay,qx,qy,bx,by,u0,u1,W,mode,col,a){
  if(a<=0.003)return;
  c.fillStyle=col;
  c.globalAlpha=0.28*a;if(taper(c,ax,ay,qx,qy,bx,by,u0,u1,W*2.3,mode))c.fill();
  c.globalAlpha=0.85*a;if(taper(c,ax,ay,qx,qy,bx,by,u0,u1,W,mode))c.fill();
  c.fillStyle='#fff';c.globalAlpha=a;if(taper(c,ax,ay,qx,qy,bx,by,u0,u1,W*0.36,mode))c.fill();
  c.globalAlpha=1;
  }
  /* a ribbon through PX/PY points, width growing from 0 at the tail to W at the head */
  var PX=new Float32Array(24),PY=new Float32Array(24);
  function ribbon(c,n,W){
  var i,s,dx,dy,l,w;
  c.beginPath();
  for(i=0;i<n;i++){s=i/(n-1);dx=PX[min(n-1,i+1)]-PX[max(0,i-1)];dy=PY[min(n-1,i+1)]-PY[max(0,i-1)];l=Math.sqrt(dx*dx+dy*dy)||1;w=W*Math.pow(s,0.9);
  c.lineTo(PX[i]-dy/l*w,PY[i]+dx/l*w);}
  for(i=n-1;i>=0;i--){s=i/(n-1);dx=PX[min(n-1,i+1)]-PX[max(0,i-1)];dy=PY[min(n-1,i+1)]-PY[max(0,i-1)];l=Math.sqrt(dx*dx+dy*dy)||1;w=W*Math.pow(s,0.9);
  c.lineTo(PX[i]+dy/l*w,PY[i]-dx/l*w);}
  c.closePath();
  }
  /* a sprite drawn rotated about its centre */
  function rot(c,img,x,y,w,h,a,d){var co=cos(a),si=sin(a);c.setTransform(co*d,si*d,-si*d,co*d,x*d,y*d);c.drawImage(img,-w/2,-h/2,w,h);c.setTransform(d,0,0,d,0,0);}

  /* ---------------- engine: one overlay, many effects ---------------- */
  var E={cv:null,cx:null,b:[],bx:[],w:0,h:0,dpr:1,fx:[],raf:0,last:0,hs:0,fade:-1};
  /* shake records, one per host: the original translate is saved once and restored when the last play on it ends */
  var HOSTS=[];
  function hostRec(el){
  for(var i=0;i<HOSTS.length;i++)if(HOSTS[i].el===el)return HOSTS[i];
  var h={el:el,orig:el.style.translate||'',sh:0,n:0};HOSTS.push(h);return h;
  }
  function ensure(){
  if(E.cv)return;
  tex();
  E.dpr=min(1.75,window.devicePixelRatio||1);E.w=window.innerWidth;E.h=window.innerHeight;
  var cv=mk(Math.ceil(E.w*E.dpr),Math.ceil(E.h*E.dpr));
  cv.setAttribute('aria-hidden','true');
  cv.style.cssText='position:fixed;left:0;top:0;width:'+E.w+'px;height:'+E.h+'px;pointer-events:none;z-index:2147483000;';
  document.body.appendChild(cv);
  E.cv=cv;E.cx=cv.getContext('2d');
  E.b=[];E.bx=[];
  for(var i=0,d=4;i<3;i++,d*=2){var b=mk(max(2,Math.ceil(E.w/d)),max(2,Math.ceil(E.h/d)));E.b.push(b);var bx=b.getContext('2d');bx.imageSmoothingEnabled=true;E.bx.push(bx);}
  E.last=now();E.hs=0;E.fade=-1;
  E.raf=requestAnimationFrame(frame);
  }
  function teardown(){
  if(E.raf)cancelAnimationFrame(E.raf);E.raf=0;
  for(var i=0;i<E.fx.length;i++)finish(E.fx[i]);
  E.fx.length=0;
  if(E.cv&&E.cv.parentNode)E.cv.parentNode.removeChild(E.cv);
  E.cv=E.cx=null;E.b=[];E.bx=[];
  for(i=0;i<NP;i++)POOL[i].on=false;
  RINGS.length=0;
  }
  function finish(f){
  if(f.done)return;f.done=true;
  var h=f.hr;
  if(h&&--h.n<=0){try{h.el.style.translate=h.orig;}catch(e){}HOSTS.splice(HOSTS.indexOf(h),1);}
  f.resolve();
  }
  function frame(){
  E.raf=requestAnimationFrame(frame);
  try{
  var t=now(),rdt=min(0.05,max(0,(t-E.last)/1000));E.last=t;
  var dt=rdt;if(E.hs>0){E.hs-=rdt;dt=rdt*0.05;}
  var i,f;
  for(i=0;i<E.fx.length;i++){
  f=E.fx[i];f.t+=dt;
  for(var j=0;j<f.ev.length;j++){var ev=f.ev[j];if(!ev.d&&f.t>=ev.t){ev.d=true;ev.fn();}}
  if(f.step)f.step(dt,f.t);
  }
  stepParticles(dt);
  for(i=RINGS.length-1;i>=0;i--){RINGS[i].age+=dt;if(RINGS[i].age>=RINGS[i].life)RINGS.splice(i,1);}
  render();
  for(i=0;i<HOSTS.length;i++){
  var h=HOSTS[i];
  if(h.sh>0.3){h.sh*=Math.exp(-rdt*13);h.el.style.translate=((Math.random()-0.5)*2*h.sh).toFixed(1)+'px '+((Math.random()-0.5)*2*h.sh).toFixed(1)+'px';}
  else if(h.sh>0){h.sh=0;h.el.style.translate=h.orig;}
  }
  for(i=E.fx.length-1;i>=0;i--){f=E.fx[i];if(f.t>=f.dur){finish(f);E.fx.splice(i,1);}}
  if(!E.fx.length){
  if(E.fade<0)E.fade=0;
  E.fade+=rdt/0.3;
  E.cv.style.opacity=String(clamp(1-E.fade));
  if(E.fade>=1)teardown();
  }else if(E.fade>=0){E.fade=-1;E.cv.style.opacity='1';}
  }catch(e){teardown();}
  }
  function render(){
  var c=E.cx,d=E.dpr,i,p,t,s,a,R,rad;
  c.setTransform(1,0,0,1,0,0);c.globalCompositeOperation='source-over';c.globalAlpha=1;c.clearRect(0,0,E.cv.width,E.cv.height);
  c.setTransform(d,0,0,d,0,0);
  /* 1. light: effect shapes and additive particles */
  c.globalCompositeOperation='lighter';
  for(i=0;i<E.fx.length;i++)if(E.fx[i].draw){c.save();E.fx[i].draw(c,E.fx[i].t,1);c.restore();}
  c.globalCompositeOperation='lighter';
  for(i=0;i<RINGS.length;i++){
  R=RINGS[i];if(R.age<0)continue;t=R.age/R.life;rad=R.r0+(R.r1-R.r0)*eo5(t);a=Math.pow(1-t,1.4);
  c.strokeStyle=R.c;c.lineWidth=R.w*2.6*(1-t*0.5);c.globalAlpha=0.16*a;
  c.beginPath();c.ellipse(R.x,R.y,rad*0.94,rad*0.94*R.sq,R.rot,0,TAU);c.stroke();
  c.lineWidth=R.w*(1-t*0.6);c.globalAlpha=0.5*a;c.beginPath();c.ellipse(R.x,R.y,rad,rad*R.sq,R.rot,0,TAU);c.stroke();
  c.strokeStyle='#fff';c.lineWidth=max(0.8,R.w*0.28*(1-t));c.globalAlpha=0.6*a;c.stroke();
  }
  var hot=gl(ORANGE);
  for(i=0;i<NP;i++){
  p=POOL[i];if(!p.on)continue;t=p.age/p.life;
  if(p.k===K_GLOW){
  s=p.s0+(p.s1-p.s0)*eo(t);a=p.a*Math.pow(1-t,p.pw);if(a<0.004)continue;
  c.globalAlpha=a;
  if(p.asp!==1||p.rot)rot(c,p.img,p.x,p.y,s*p.asp,s,p.rot,d);
  else c.drawImage(p.img,p.x-s/2,p.y-s/2,s,s);
  }else if(p.k===K_SPARK){
  a=p.a*(1-t);var vl=Math.sqrt(p.vx*p.vx+p.vy*p.vy),L=min(60,vl*0.035)+1.5;
  c.globalAlpha=a;c.strokeStyle=p.col;c.lineWidth=p.s0*(1-t*0.7);
  c.beginPath();c.moveTo(p.x,p.y);c.lineTo(p.x-p.vx/(vl||1)*L,p.y-p.vy/(vl||1)*L);c.stroke();
  }else if(p.k===K_FIRE){
  s=p.s0+(p.s1-p.s0)*eo(t);c.globalAlpha=p.a*(t>0.6?1-(t-0.6)/0.4:1);
  rot(c,p.imgs[min(7,(t*8)|0)],p.x,p.y,s,s,p.rot,d);
  }else if(p.k===K_PETAL){
  c.globalAlpha=p.a*(1-t*t);rot(c,p.img,p.x,p.y,p.s0*2,p.s0*0.56,p.rot,d);
  }else if(p.k===K_MOTE){
  c.globalAlpha=(1-t)*(0.6+0.4*sin(p.age*40+p.sd));c.fillStyle=p.col;s=p.s0;
  c.fillRect(p.x-s/2,p.y-s/2,s,s);
  }else if(p.k===K_SHARD){
  c.globalAlpha=p.a*(1-t*t);rot(c,p.img,p.x,p.y,p.s0*0.38,p.s0,p.rot,d);
  }else if(p.k===K_DEBRIS&&p.age<0.45){
  c.globalAlpha=(1-p.age/0.45)*0.75;s=p.s0*4;c.drawImage(hot,p.x-s/2,p.y-s/2,s,s);
  }
  }
  /* 2. bloom: a downsampled chain of the light, added back soft */
  c.setTransform(1,0,0,1,0,0);c.globalAlpha=1;
  var src=E.cv;
  for(i=0;i<3;i++){var bx=E.bx[i],b=E.b[i];bx.globalCompositeOperation='copy';bx.drawImage(src,0,0,b.width,b.height);src=b;}
  c.globalCompositeOperation='lighter';
  c.globalAlpha=0.22;c.drawImage(E.b[0],0,0,E.cv.width,E.cv.height);
  c.globalAlpha=0.38;c.drawImage(E.b[1],0,0,E.cv.width,E.cv.height);
  c.globalAlpha=0.55;c.drawImage(E.b[2],0,0,E.cv.width,E.cv.height);
  c.setTransform(d,0,0,d,0,0);
  /* 3. smoke, scorch, fur and lensing bands go behind the light */
  c.globalCompositeOperation='destination-over';
  for(i=0;i<RINGS.length;i++){
  R=RINGS[i];if(R.age<0)continue;t=R.age/R.life;rad=R.r0+(R.r1-R.r0)*eo5(t);
  c.globalAlpha=0.22*Math.pow(1-t,2);c.strokeStyle='#000';c.lineWidth=R.w*1.6;
  c.beginPath();c.ellipse(R.x,R.y,max(1,rad*0.88),max(1,rad*0.88*R.sq),R.rot,0,TAU);c.stroke();
  }
  for(i=NP-1;i>=0;i--){
  p=POOL[i];if(!p.on||p.k!==K_SMOKE)continue;t=p.age/p.life;
  s=p.s0+(p.s1-p.s0)*(1-(1-t)*(1-t));a=p.a*min(1,t*7)*Math.pow(1-t,1.1);if(a<0.004)continue;
  c.globalAlpha=a;rot(c,p.img,p.x,p.y,s,s,p.rot,d);
  }
  for(i=0;i<E.fx.length;i++)if(E.fx[i].draw){c.save();E.fx[i].draw(c,E.fx[i].t,0);c.restore();}
  /* 4. debris on top, dark chips with a hot rim early on */
  c.globalCompositeOperation='source-over';
  for(i=0;i<NP;i++){
  p=POOL[i];if(!p.on||p.k!==K_DEBRIS)continue;t=p.age/p.life;s=p.s0;
  c.globalAlpha=t>0.75?(1-t)/0.25:1;var cd=cos(p.rot),sd=sin(p.rot);
  c.setTransform(cd*d,sd*d,-sd*d,cd*d,p.x*d,p.y*d);
  c.fillStyle=p.age<0.25?'#8a4a20':'#2a221c';c.fillRect(-s/2,-s*0.22,s,s*0.44);
  }
  c.setTransform(d,0,0,d,0,0);c.globalAlpha=1;
  }

  /* an effect instance: timed events, per-frame step and draw, host shake and global hit-stop.
  f.r is the part of the host rect that is on screen,so every effect stays inside the visible viewport.*/
  function make(opts,dur){
  ensure();
  var host=opts.host||null,W=E.w,H=E.h,r0=opts.rect||(host?host.getBoundingClientRect():{left:0,top:0,width:W,height:H});
  var L=max(0,r0.left),T=max(0,r0.top),Rr=min(W,r0.left+r0.width),B=min(H,r0.top+r0.height);
  if(Rr-L<160||B-T<160){L=0;T=0;Rr=W;B=H;}
  var r={left:L,top:T,width:Rr-L,height:B-T};
  var d=opts.dir===-1?-1:1;
  var o=opts.origin||{x:r.left+r.width*(d>0?0.15:0.85),y:r.top+r.height*0.55};
  o={x:clamp(o.x,0,W),y:clamp(o.y,0,H)};
  var f={t:0,dur:dur,ev:[],step:null,draw:null,hr:host?hostRec(host):null,done:false,resolve:null,
  r:r,d:d,o:o,S:clamp(min(r.width,r.height)/520,0.55,1.5)};
  if(f.hr)f.hr.n++;
  f.at=function(t,fn){f.ev.push({t:t,fn:fn,d:false});};
  f.kick=function(a){if(f.hr)f.hr.sh=max(f.hr.sh,a);};
  f.stop=function(ms){E.hs=max(E.hs,ms/1000);};
  f.promise=new Promise(function(res){f.resolve=res;});
  E.fx.push(f);
  return f;
  }
  function reg(name,fn){
  window.SkillFX.register(name,function(opts){try{return fn(opts||{}).promise;}catch(e){try{teardown();}catch(e2){}return Promise.resolve();}});
  }

  /* ============ shelling: Siege Shelling ============ */
  reg('shelling',function(opts){
  var f=make(opts,1.58),r=f.r,d=f.d,S=f.S,o=f.o;
  var mx=o.x+d*34*S,my=o.y-26*S,ang=d>0?-PI/2+0.75:-PI/2-0.75;
  var shells=[],scorch=[],order=[0.5,0.82,0.38,0.68,0.45,0.9,0.6],CY=rgb(CYAN);
  function hx(sh,u){return lerp(sh.x0,sh.x1,u);}
  function hy(sh,u){return lerp(sh.y0,sh.y1,u)-sh.H*4*u*(1-u);}
  function impact(sh){
  var x=sh.x1,y=sh.y1,K=sh.big?1.6:1,KS=K*S,j;
  glow(x,y-10*S,50*KS,150*KS,0.09,WHITE,0.5);
  glow(x,y-20*S,90*KS,240*KS,0.42,ORANGE,0.5,1.15);
  glow(x,y,140*KS,380*KS,0.3,AMBER,0.28,3.4);
  fire(x,y-16*KS,Math.round(8*K),24*KS,-120*K,40*KS,120*KS,0.5,'fire',0.7);
  var nt=Math.round(7*K);
  for(j=0;j<nt;j++){var ta=-PI/2+(j/(nt-1)-0.5)*2.1+rnd(-0.12,0.12);tongue(x+cos(ta)*8*S,y-8*S,ta,rnd(260,560)*KS,26*KS,rnd(80,120)*KS,rnd(0.34,0.5));}
  ring(x,y,12*S,190*KS,0.45,AMBER,2.6*KS,0.26);
  ring(x,y,8*S,120*KS,0.3,PALEGOLD,1.6*KS,0.26,0,0.03);
  sparks(x,y-6*S,Math.round(30*K),-PI/2,PI*0.95,280,820*K,0.6,'#ffe0a8',2.2*S,1100,1.2);
  debris(x,y,Math.round(15*K),220,620*K,y+10*S,S*(sh.big?1.25:0.95));
  /* the smoke column: stacked dark puffs that rise, widen and linger */
  for(j=0;j<Math.round(5*K);j++)smoke(x+rnd(-8,8)*S,y-(18+j*26)*KS,2,14*KS,30,-rnd(50,140)*K,50*KS,(120+j*22)*KS,sh.big?1.25:1.05,0.9,'smoke',28);
  smoke(x,y-4*S,Math.round(6*K),10*S,230,-16,30*S,120*KS,0.9,0.55,'dust',10);
  scorch.push({x:x,y:y+4*S,t:sh.t0+sh.ft,K:K});
  if(sh.big){f.stop(75);f.kick(15);}else f.kick(sh.i===0?7:4);
  }
  f.at(0,function(){
  glow(mx,my,10*S,80*S,0.12,CYAN,0.8);
  for(var k=0;k<14;k++){var a=Math.random()*TAU,rr=rnd(40,80)*S;mote(mx+cos(a)*rr,my+sin(a)*rr,-cos(a)*rr*8,-sin(a)*rr*8,0.11,'#bfefff',2.4*S);}
  });
  for(var i=0;i<7;i++)(function(i){
  var tf=0.1+i*0.06,big=i===6;
  var x1=r.left+r.width*(d>0?order[i]:1-order[i]),y1=r.top+r.height*(big?0.78:rnd(0.62,0.86));
  if(big)x1=r.left+r.width*(d>0?0.64:0.36);
  /* apex at most 6% under the top of the visible area */
  var mid=min(my,y1),H=clamp(mid-(r.top+r.height*0.06),40*S,r.height*0.7)+Math.abs(y1-my)/2;
  var sh={i:i,t0:tf,ft:0.34+i*0.01,x0:mx,y0:my,x1:x1,y1:y1,H:H,big:big,hit:false,acc:0};
  shells.push(sh);
  f.at(tf,function(){
  var a2=ang+rnd(-0.08,0.08),fx=mx+cos(a2)*30*S,fy=my+sin(a2)*30*S;
  glow(mx,my,50*S,120*S,0.08,WHITE,0.55);
  glow(fx,fy,60*S,130*S,0.12,CYAN,0.9,3.8,a2);
  glow(fx,fy,30*S,160*S,0.07,ICE,0.7,7,a2);
  glow(mx,my,40*S,90*S,0.1,ICE,0.6,5,a2+PI/2);
  ring(fx,fy,6*S,46*S,0.22,ICE,2.2*S,0.4,a2+PI/2);
  sparks(mx,my,10,a2,0.6,320,760,0.22,'#dff6ff',2*S,0,3);
  smoke(fx,fy,4,10*S,50,-40,20*S,80*S,0.8,0.45,'steam',30);
  f.kick(3);
  });
  })(i);
  f.step=function(dt,t){
  for(var k=0;k<shells.length;k++){
  var sh=shells[k],u=(t-sh.t0)/sh.ft;if(u<0||sh.hit)continue;
  if(u>=1){sh.hit=true;impact(sh);continue;}
  sh.acc+=dt;if(sh.acc>0.03){sh.acc=0;glow(hx(sh,u),hy(sh,u),22*S,6*S,0.24,CYAN,0.45);}
  }
  };
  f.draw=function(c,t,pass){
  var k,a,sc=TX.scorch;
  if(!pass){ /* scorch marks behind everything */
  for(k=0;k<scorch.length;k++){var q=scorch[k],u=t-q.t;a=clamp(u/0.05)*(1-clamp((u-0.5)/0.6));if(a<=0)continue;
  var sw=150*q.K*f.S;c.globalAlpha=a*0.75;c.drawImage(sc,q.x-sw/2,q.y-sw*0.14,sw,sw*0.28);}
  return;
  }
  for(k=0;k<scorch.length;k++){q=scorch[k];u=t-q.t;a=1-clamp(u/0.7);if(a<=0)continue;
  sw=110*q.K*f.S;c.globalAlpha=a*0.6;c.drawImage(gl(ORANGE),q.x-sw/2,q.y-sw*0.12,sw,sw*0.24);}
  for(k=0;k<shells.length;k++){
  var sh=shells[k];u=(t-sh.t0)/sh.ft;if(u<0||u>=1)continue;
  var n=18,u0=max(0,u-0.3),B=sh.big?1.35:1;
  for(var j=0;j<n;j++){var uu=u0+(u-u0)*j/(n-1);PX[j]=hx(sh,uu);PY[j]=hy(sh,uu);}
  c.fillStyle=CY;c.globalAlpha=0.22;ribbon(c,n,15*S*B);c.fill();
  c.globalAlpha=0.7;ribbon(c,n,6.5*S*B);c.fill();
  c.fillStyle='#fff';c.globalAlpha=0.95;ribbon(c,n,2.6*S*B);c.fill();
  var X=PX[n-1],Y=PY[n-1],va=Math.atan2(Y-PY[n-3],X-PX[n-3]),hs=64*S*B;
  c.globalAlpha=1;c.drawImage(gl(ICE),X-hs/2,Y-hs/2,hs,hs);
  c.globalAlpha=0.8;rot(c,gl(WHITE),X-cos(va)*6*S,Y-sin(va)*6*S,hs*1.2,hs*0.32,va,E.dpr);
  }
  };
  return f;
  });

  /* ============ field: Tactical Field ============ */
  /* the field is rendered once per size into a sharp offscreen canvas (hex grid, fill and rings); ticks, sweep,
  the reveal front and the pillars are drawn live on top*/
  var FT={k:'',c:null};
  function fieldTex(R,SQ,dpr){
  var key=Math.round(R)+','+dpr;if(FT.k===key)return FT.c;
  var w=Math.ceil(R*2.12*dpr),h=Math.ceil(R*2.12*SQ*dpr),cv=mk(w,h),c=cv.getContext('2d'),k,j;
  c.setTransform(dpr,0,0,dpr,w/2,h/2);
  function sq(){c.setTransform(dpr,0,0,dpr*SQ,w/2,h/2);}
  function flat(){c.setTransform(dpr,0,0,dpr,w/2,h/2);}
  function circ(rr){sq();c.beginPath();c.arc(0,0,rr,0,TAU);flat();}
  sq();var g=c.createRadialGradient(0,0,0,0,0,R);
  g.addColorStop(0,'rgba(90,200,255,0.34)');g.addColorStop(0.3,'rgba(40,140,255,0.14)');g.addColorStop(0.85,'rgba(30,120,255,0.12)');g.addColorStop(0.97,'rgba(80,190,255,0.3)');g.addColorStop(1,'rgba(80,190,255,0)');
  c.fillStyle=g;c.beginPath();c.arc(0,0,R,0,TAU);c.fill();
  /* hex grid: dim lines everywhere, a lit subset, a few filled cells */
  var hs=R/8.5,HX=[];
  for(k=0;k<6;k++)HX.push(cos(PI/6+k*PI/3),sin(PI/6+k*PI/3));
  for(var pass=0;pass<3;pass++){
  sq();c.beginPath();
  for(var q=-11;q<=11;q++)for(var ww=-11;ww<=11;ww++){
  var cx=hs*Math.sqrt(3)*(q+ww/2),cy=hs*1.5*ww,dn=Math.sqrt(cx*cx+cy*cy)/R,hh=hash(q+20,ww+20,5);
  if(dn>0.86||(dn>0.52&&dn<0.57)||(pass===1&&hh>0.35)||(pass===2&&(hh<0.86||dn<0.3)))continue;
  var s=hs*(pass===2?0.78:0.94);
  c.moveTo(cx+HX[0]*s,cy+HX[1]*s);for(j=1;j<6;j++)c.lineTo(cx+HX[j*2]*s,cy+HX[j*2+1]*s);c.closePath();
  }
  flat();
  if(pass===2){c.fillStyle='rgba(90,200,255,0.45)';c.fill();}
  else{c.strokeStyle=pass?'rgba(190,240,255,1)':'rgba(90,195,255,0.8)';c.lineWidth=pass?1.7:1.2;c.stroke();}
  }
  /* rings: thick outer rim with a white edge, thin double rings inside */
  var RG=[[0.965,7,'rgba(70,190,255,0.75)'],[0.965,2.4,'#fff'],[0.905,1.4,'rgba(160,230,255,0.9)'],[0.6,4,'rgba(70,190,255,0.6)'],[0.6,1.4,'#fff'],
  [0.545,1,'rgba(160,230,255,0.8)'],[0.28,3,'rgba(110,210,255,0.8)'],[0.28,1.1,'#fff'],[0.1,2,'rgba(200,240,255,0.9)']];
  for(k=0;k<RG.length;k++){circ(R*RG[k][0]);c.strokeStyle=RG[k][2];c.lineWidth=RG[k][1];c.stroke();}
  /* cross hair marks */
  c.beginPath();
  for(k=0;k<4;k++){var a=k*PI/2;c.moveTo(cos(a)*R*0.3,sin(a)*R*0.3*SQ);c.lineTo(cos(a)*R*0.52,sin(a)*R*0.52*SQ);}
  c.strokeStyle='rgba(200,240,255,0.8)';c.lineWidth=1.4;c.stroke();
  FT.k=key;FT.c=cv;return cv;
  }
  reg('field',function(opts){
  var f=make(opts,1.5),r=f.r,d=f.d,S=f.S,o=f.o;
  var R=min(r.width*0.44,340*S),SQ=0.3,gx=clamp(r.left+r.width*(d>0?0.56:0.44),r.left+R*1.05,r.left+r.width-R*1.05);
  var gy=min(r.top+r.height*0.8,r.top+r.height-R*SQ*1.2),LAND=0.18;
  var ox=o.x+d*20*S,oy=o.y-12*S,TXF=fieldTex(R,SQ,E.dpr),CY=rgb(CYAN),IC=rgb(ICE);
  var pil=[],NPIL=10,k;
  for(k=0;k<NPIL;k++){var a=k*TAU/NPIL+0.3,front=sin(a)>0;
  pil.push({x:gx+cos(a)*R*0.93,y:gy+sin(a)*R*0.93*SQ,t0:LAND+0.16+((k*3)%NPIL)*0.035,h:min(gy-r.top-10*S,r.height*rnd(0.36,0.52)*(front?1:0.85)),w:(front?12:9)*S,al:front?1:0.75});}
  var orbs=[];for(k=0;k<5;k++)orbs.push({x0:gx+rnd(-0.5,0.5)*R,y0:gy+rnd(-0.2,0.2)*R*SQ,t0:0.66+k*0.06,ft:0.38,H:rnd(0.2,0.32)*r.height,acc:0});
  function bez(u,out){out[0]=lerp(ox,gx,u);out[1]=lerp(oy,gy,u)-r.height*0.22*4*u*(1-u);}
  function opos(b,u,out){out[0]=lerp(b.x0,ox,u);out[1]=lerp(b.y0,oy,u)-b.H*4*u*(1-u);}
  var P2=[0,0],macc=0;
  f.at(0,function(){glow(ox,oy,10*S,70*S,0.14,CYAN,0.8);sparks(ox,oy,6,-PI/2+d*0.6,0.8,200,500,0.2,'#e2f8ff',1.6*S,0,3);});
  f.at(LAND,function(){
  f.stop(45);f.kick(9);
  glow(gx,gy,60*S,200*S,0.1,WHITE,0.5,1.6);
  glow(gx,gy,80*S,260*S,0.3,ICE,0.6,2.4);
  ring(gx,gy,10*S,R*1.35,0.5,CYAN,6*S,SQ);
  ring(gx,gy,10*S,R*0.8,0.4,ICE,3*S,SQ,0,0.06);
  sparks(gx,gy,26,-PI/2,PI*1.1,220,680,0.45,'#d4f4ff',2*S,900,1.4);
  smoke(gx,gy,8,R*0.3,260,-16,30*S,110*S,0.8,0.35,'dust',10);
  });
  pil.forEach(function(p){f.at(p.t0,function(){glow(p.x,p.y,20*S,70*S,0.22,CYAN,0.8,2.6);sparks(p.x,p.y,4,-PI/2,0.5,200,520,0.35,'#e2f8ff',1.5*S,300,1.5);});});
  orbs.forEach(function(b){f.at(b.t0+b.ft,function(){glow(ox,oy,20*S,70*S,0.16,ICE,0.7);});});
  f.step=function(dt,t){
  if(t>0.3&&t<1.15){macc+=dt;while(macc>0.014){macc-=0.014;var a=Math.random()*TAU,rr=Math.sqrt(Math.random())*R*0.92;
  mote(gx+cos(a)*rr,gy+sin(a)*rr*SQ,rnd(-10,10),-rnd(120,300)*S,rnd(0.45,0.8),Math.random()<0.3?'#ffffff':'#7fd8ff',rnd(1.6,3.2)*S,0);}}
  for(var k=0;k<orbs.length;k++){var b=orbs[k],u=(t-b.t0)/b.ft;if(u<0||u>=1)continue;b.acc+=dt;if(b.acc>0.02){b.acc=0;opos(b,u,P2);glow(P2[0],P2[1],14*S,3*S,0.22,CYAN,0.6);}}
  };
  f.draw=function(c,t,pass){
  if(!pass)return;
  if(t<LAND){bez(t/LAND,P2);var s0=34*S;c.drawImage(gl(ICE),P2[0]-s0/2,P2[1]-s0/2,s0,s0);return;}
  var u=t-LAND,rev=eo(u/0.3),env=1-clamp((t-1.12)/0.33),k,a;
  /* the pre-rendered field, revealed from the centre */
  var fl=0.92+0.08*sin(t*60),tw=TXF.width/E.dpr,th=TXF.height/E.dpr;
  c.save();c.beginPath();c.ellipse(gx,gy,max(1,R*1.06*rev),max(1,R*1.06*rev*SQ),0,0,TAU);c.clip();
  c.globalAlpha=env*fl;c.drawImage(TXF,gx-tw/2,gy-th/2,tw,th);
  c.restore();
  /* the bright reveal front */
  var fa=(1-clamp((u-0.2)/0.2))*env;
  if(fa>0){c.beginPath();c.ellipse(gx,gy,R*rev,R*rev*SQ,0,0,TAU);
  c.strokeStyle=CY;c.lineWidth=9*S;c.globalAlpha=0.45*fa;c.stroke();c.strokeStyle='#fff';c.lineWidth=2.6*S;c.globalAlpha=0.9*fa;c.stroke();}
  /* rotating tick ring and counter-rotating inner marks */
  c.lineCap='butt';
  c.beginPath();var r1=R*0.79*rev;
  for(k=0;k<36;k++){a=k*TAU/36+t*0.9;c.moveTo(gx+cos(a)*r1,gy+sin(a)*r1*SQ);c.ellipse(gx,gy,r1,r1*SQ,0,a,a+TAU/36*0.55);}
  c.strokeStyle=CY;c.lineWidth=5*S;c.globalAlpha=0.8*env;c.stroke();c.strokeStyle=IC;c.lineWidth=1.6*S;c.stroke();
  c.beginPath();var r2=R*0.435*rev;
  for(k=0;k<8;k++){a=k*TAU/8-t*1.3;c.moveTo(gx+cos(a)*r2,gy+sin(a)*r2*SQ);c.ellipse(gx,gy,r2,r2*SQ,0,a,a+TAU/8*0.32);}
  c.strokeStyle=IC;c.lineWidth=4*S;c.globalAlpha=0.85*env;c.stroke();
  /* radar sweep */
  c.save();c.translate(gx,gy);c.scale(1,SQ);var sa=u*5;
  c.fillStyle=CY;
  for(k=0;k<5;k++){c.beginPath();c.moveTo(0,0);c.arc(0,0,R*0.95*rev,sa-0.14*(k+1),sa);c.closePath();c.globalAlpha=0.08*env;c.fill();}
  c.restore();
  /* centre core and column */
  var cs=80*S*(1+0.08*sin(t*40));c.globalAlpha=env*0.9;c.drawImage(gl(ICE),gx-cs/2,gy-cs*0.3,cs,cs*0.6);
  var ch=min(gy-r.top-10*S,r.height*0.7)*eo5((u-0.04)/0.25),cw=46*S*(1-0.5*clamp(u/1.1));
  if(ch>4){c.globalAlpha=0.85*env;c.drawImage(spike(CYAN),gx-cw/2,gy-ch,cw,ch);c.drawImage(spike(ICE),gx-cw*0.15,gy-ch*1.02,cw*0.3,ch*1.02);}
  /* pointed light pillars from the rim */
  var bm=spike(CYAN),bw=spike(ICE);
  for(k=0;k<pil.length;k++){
  var p=pil[k],pu=t-p.t0;if(pu<0)continue;
  var h=p.h*eo5(pu/0.22),wpx=p.w*2.6*(1-0.6*clamp((pu-0.2)/0.7)),al=env*p.al*(1-clamp((pu-0.55)/0.45));
  if(al<=0||h<2)continue;
  c.globalAlpha=al;c.drawImage(bm,p.x-wpx/2,p.y-h,wpx,h);
  c.globalAlpha=al*0.9;c.drawImage(bw,p.x-wpx*0.18,p.y-h,wpx*0.36,h);
  var bs=40*S;c.globalAlpha=al*0.8;c.drawImage(gl(CYAN),p.x-bs,p.y-bs*0.25,bs*2,bs*0.5);
  }
  /* cannonballs rise from the field back into the cannon */
  for(k=0;k<orbs.length;k++){var b=orbs[k],ou=(t-b.t0)/b.ft;if(ou<0||ou>=1)continue;opos(b,ou,P2);var os=26*S;c.globalAlpha=1;c.drawImage(gl(ICE),P2[0]-os/2,P2[1]-os/2,os,os);}
  };
  return f;
  });

  /* ============ tiger: Secret Tiger Art 'Fierce Tiger' ============ */
  reg('tiger',function(opts){
  var f=make(opts,1.25),r=f.r,d=f.d,S=f.S,o=f.o;
  var tx=r.left+r.width*(d>0?0.6:0.4),ty=r.top+r.height*0.5,L=min(r.width,r.height)*0.78;
  var sx=o.x+d*30*S,sy=o.y-10*S,AMB=rgb(AMBER),GLD=rgb(GOLD),ORG=rgb(ORANGE),PG=rgb(PALEGOLD);
  var span=min(r.height*0.2,130*S);
  var th=[{t:0.06,dy:-1,ln:1},{t:0.13,dy:0.8,ln:0.9},{t:0.2,dy:-0.3,ln:1.1},{t:0.27,dy:0.25,ln:1}].map(function(q){
  var ex=tx+d*60*S*q.ln,ey=ty+q.dy*span,a=Math.atan2(ey-sy,ex-sx);return{t:q.t,ex:ex+cos(a)*70*S,ey:ey+sin(a)*70*S,hx:ex,hy:ey,a:a};
  });
  var RK=0.38,claws=[];
  var ax=tx-d*L*0.36,ay=ty-L*0.5,bx=tx+d*L*0.3,by=ty+L*0.5;
  var dx=bx-ax,dy=by-ay,dl=Math.sqrt(dx*dx+dy*dy),nx=-dy/dl,ny=dx/dl,sa=Math.atan2(dy,dx);
  for(var k=0;k<4;k++){
  var off=(k-1.5)*38*S,bow=L*0.16*d;
  claws.push({t0:RK+k*0.022,ax:ax+nx*off,ay:ay+ny*off,qx:(ax+bx)/2+nx*(off+bow),qy:(ay+by)/2+ny*(off+bow),bx:bx+nx*off,by:by+ny*off,W:(k===1||k===2?11:8.5)*S});
  }
  f.at(0,function(){
  glow(sx,sy,20*S,70*S,0.1,GOLD,0.9,3,th[0].a);
  for(var k=0;k<12;k++){var a=Math.random()*TAU,rr=rnd(40,90)*S;mote(sx+cos(a)*rr,sy+sin(a)*rr,-cos(a)*rr*9,-sin(a)*rr*9,0.09,'#ffe6a6',2.4*S);}
  });
  th.forEach(function(q,i){
  f.at(q.t+0.045,function(){
  var pa=q.a+PI/2;
  glow(q.hx,q.hy,40*S,120*S,0.14,AMBER,0.6);
  glow(q.hx,q.hy,40*S,190*S,0.1,WHITE,0.5,4,q.a);
  sparks(q.hx,q.hy,14,q.a,0.9,320,950,0.35,'#ffe2a0',2*S,500,2);
  /* air ripples: rings around the spear axis at the tip, pushed forward */
  ring(q.ex,q.ey,6*S,64*S,0.26,PALEGOLD,3.4*S,0.34,pa);
  ring(q.ex+cos(q.a)*30*S,q.ey+sin(q.a)*30*S,6*S,96*S,0.32,GOLD,2.4*S,0.3,pa,0.04);
  f.kick(4+i*1.5);
  });
  });
  f.at(RK+0.06,function(){
  f.stop(78);f.kick(17);
  glow(tx,ty,80*S,280*S,0.14,WHITE,0.45);
  glow(tx,ty,160*S,420*S,0.45,ORANGE,0.32);
  sparks(tx,ty,46,sa,1.1,300,1200,0.55,'#ffe8b8',2.4*S,700,1.6);
  for(var k=0;k<claws.length;k++){var cl=claws[k];
  for(var j=0;j<12;j++){var u=0.1+j*0.07,iu=1-u,x=iu*iu*cl.ax+2*iu*u*cl.qx+u*u*cl.bx,y=iu*iu*cl.ay+2*iu*u*cl.qy+u*u*cl.by;
  mote(x,y,cos(sa)*rnd(60,260)+rnd(-40,40),sin(sa)*rnd(60,260)-rnd(40,160),rnd(0.4,0.8),j&1?'#ffd27a':'#ff9a3c',rnd(1.6,3.2)*S,120);
  if(j%4===1)fire(x,y,1,4*S,-70,16*S,40*S,0.4,'flame',0.55);}}
  });
  f.draw=function(c,t,pass){
  if(!pass)return;
  for(var i=0;i<th.length;i++){
  var q=th[i],u=(t-q.t)/0.05;if(u<0)continue;
  var head=eo(u),tail=ei((t-q.t-0.03)/0.16),al=1-clamp((t-q.t-0.08)/0.14);
  if(al<=0||tail>=head)continue;
  var mxp=(sx+q.ex)/2,myp=(sy+q.ey)/2;
  /* motion smear: a long faint haze from the spear back, then the lance itself */
  c.fillStyle=AMB;c.globalAlpha=0.14*al;if(taper(c,sx,sy,mxp,myp,q.ex,q.ey,max(0,tail-0.25),head,44*S,1))c.fill();
  slash3(c,sx,sy,mxp,myp,q.ex,q.ey,tail,head,17*S,1,AMB,al);
  c.fillStyle=PG;c.globalAlpha=0.8*al;if(taper(c,sx,sy,mxp,myp,q.ex,q.ey,tail,head,9*S,1))c.fill();
  c.fillStyle='#fff';c.globalAlpha=al;if(taper(c,sx,sy,mxp,myp,q.ex,q.ey,tail,head,4.5*S,1))c.fill();
  var hx=lerp(sx,q.ex,head),hy=lerp(sy,q.ey,head);
  c.globalAlpha=al;rot(c,gl(WHITE),hx,hy,110*S,34*S,q.a,E.dpr);c.drawImage(gl(GOLD),hx-34*S,hy-34*S,68*S,68*S);
  }
  for(i=0;i<claws.length;i++){
  var cl=claws[i],v=(t-cl.t0);if(v<0)continue;
  var h=eo(v/0.09),tl=ei((v-0.05)/0.3),a=1-clamp((v-0.3)/0.25);
  if(tl<h&&a>0)slash3(c,cl.ax,cl.ay,cl.qx,cl.qy,cl.bx,cl.by,tl,h,cl.W,0,ORG,a*0.8);
  /* the scar: a thin hot line that lingers and cools */
  var sc=clamp((v-0.06)/0.05)*(1-clamp((v-0.12)/0.6));
  if(sc>0){c.fillStyle=GLD;c.globalAlpha=sc*0.8;if(taper(c,cl.ax,cl.ay,cl.qx,cl.qy,cl.bx,cl.by,0.04,0.98,cl.W*0.22,0))c.fill();}
  }
  };
  return f;
  });

  /* ============ wrath: Heaven's Wrath (Thousand Blossoms) ============ */
  reg('wrath',function(opts){
  var f=make(opts,1.56),r=f.r,d=f.d,S=f.S;
  var cx=r.left+r.width*(d>0?0.56:0.44),gy=r.top+r.height*0.8,skyY=r.top+max(r.height*0.08,60*S);
  var ux=d*0.26,uy=1,ul=Math.sqrt(ux*ux+uy*uy);ux/=ul;uy/=ul;
  var GLD=rgb(GOLD),PG=rgb(PALEGOLD),lances=[],BIG=0.82,SP=spike(GOLD);
  for(var i=0;i<26;i++){
  var lx=r.left+r.width*(d>0?rnd(0.3,0.95):rnd(0.05,0.7)),ly=r.top+r.height*rnd(0.42,0.88),Ld=r.height*0.9+100*S;
  lances.push({t0:0.1+i*0.022+rnd(-0.008,0.008),ft:0.1,x1:lx,y1:ly,x0:lx-ux*Ld,y0:ly-uy*Ld,len:rnd(160,250)*S,W:rnd(4,6.5)*S,hit:false});
  }
  var big={t0:BIG-0.09,ft:0.09,x1:cx,y1:gy,x0:cx-ux*0.4*r.height,y0:gy-r.height*1.05,len:r.height*0.7,W:17*S};
  f.at(0,function(){
  glow(cx,skyY,20*S,120*S,0.3,GOLD,0.8);
  for(var k=0;k<18;k++){var a=Math.random()*TAU,rr=rnd(60,130)*S;mote(cx+cos(a)*rr,skyY+sin(a)*rr,-cos(a)*rr*6,-sin(a)*rr*6,0.14,'#ffe9b0',2.6*S);}
  });
  f.at(BIG,function(){
  f.stop(85);f.kick(19);
  glow(cx,gy-30*S,120*S,320*S,0.14,WHITE,0.5);
  glow(cx,gy-40*S,200*S,520*S,0.6,GOLD,0.32,1.3);
  ring(cx,gy,20*S,r.width*0.5,0.6,GOLD,9*S,0.28);
  ring(cx,gy,20*S,r.width*0.3,0.45,PALEGOLD,4*S,0.28,0,0.08);
  sparks(cx,gy-10*S,60,-PI/2,PI*1.05,300,1300,0.7,'#fff0c0',2.4*S,800,1.3);
  petals(cx,gy-30*S,34,200,700,GOLD,S,0.7);
  smoke(cx,gy,10,40*S,300,-20,40*S,170*S,0.8,0.35,'dust',10);
  });
  f.step=function(){
  for(var k=0;k<lances.length;k++){
  var L=lances[k];if(L.hit||f.t<L.t0+L.ft)continue;L.hit=true;
  glow(L.x1,L.y1,30*S,90*S,0.2,GOLD,0.65);glow(L.x1,L.y1,20*S,120*S,0.12,WHITE,0.4,3.5,0);
  sparks(L.x1,L.y1,9,-PI/2,PI*0.9,150,520,0.45,'#ffe7a8',1.8*S,700,1.5);
  petals(L.x1,L.y1,3,80,260,GOLD,S*0.8,0.6);
  ring(L.x1,L.y1,6*S,60*S,0.35,GOLD,2.6*S,0.3);
  f.kick(3);
  }
  };
  function lance(c,L,t){
  var u=(t-L.t0)/L.ft;if(u<0)return;
  var hu=ei(min(1,u)),hx=lerp(L.x0,L.x1,hu),hy=lerp(L.y0,L.y1,hu),dx=L.x1-L.x0,dy=L.y1-L.y0,dl=Math.sqrt(dx*dx+dy*dy);
  var ll=L.len*(u<1?1:max(0,1-(t-L.t0-L.ft)/0.12)),al=u<1?1:1-clamp((t-L.t0-L.ft)/0.25);
  if(al>0&&ll>2){var tx0=hx-dx/dl*ll,ty0=hy-dy/dl*ll;slash3(c,tx0,ty0,(tx0+hx)/2,(ty0+hy)/2,hx,hy,0,1,L.W,1,GLD,al);}
  if(u>=1){ /* a short pointed pillar of light where it struck */
  var pa=1-clamp((t-L.t0-L.ft)/0.32);if(pa>0){var bw=L.W*4,bh=min(L.len*1.2,L.y1-r.top);c.globalAlpha=pa*0.85;c.drawImage(SP,L.x1-bw/2,L.y1-bh,bw,bh);}
  }
  }
  f.draw=function(c,t,pass){
  if(!pass)return;
  /* the sky seal: a slowly turning golden cross-star where the spear light comes from */
  var sk=clamp(t/0.12)*(1-clamp((t-0.85)/0.35));
  if(sk>0){var ss=120*S;c.globalAlpha=sk*0.7;c.drawImage(gl(GOLD),cx-ss/2,skyY-ss/2,ss,ss);
  c.globalAlpha=sk*0.5;rot(c,gl(PALEGOLD),cx,skyY,ss*3.2,ss*0.16,t*0.8,E.dpr);rot(c,gl(PALEGOLD),cx,skyY,ss*3.2,ss*0.16,t*0.8+PI/2,E.dpr);}
  for(var k=0;k<lances.length;k++)lance(c,lances[k],t);
  lance(c,big,t);
  /* the lotus of light: two rings of petals open upward from the impact */
  var u=t-BIG;if(u<0)return;
  var op=eo5(u/0.28),fd=1-clamp((u-0.32)/0.45);
  if(fd<=0)return;
  var gs=r.width*0.5*op;c.globalAlpha=fd*0.55;c.drawImage(gl(GOLD),cx-gs,gy-gs*0.25,gs*2,gs*0.5);
  var bw=90*S*(1-0.6*clamp(u/0.6)),bh=gy-r.top;c.globalAlpha=fd*0.9;c.drawImage(SP,cx-bw/2,gy-bh,bw,bh);
  for(var layer=0;layer<2;layer++){
  var n=layer?5:9,Lp=min(r.height*(layer?0.3:0.46),gy-r.top-20*S)*(0.45+0.55*op),spread=(layer?0.75:1.45)*(0.15+0.85*op);
  for(var j=0;j<n;j++){
  var a=-PI/2+(j/(n-1)-0.5)*2*spread,ex=cx+cos(a)*Lp,ey=gy+sin(a)*Lp*0.92;
  var qx=cx+cos(a)*Lp*0.5,qy=gy+sin(a)*Lp*0.46,pw=Lp*(layer?0.17:0.13);
  if(!taper(c,cx,gy,qx,qy,ex,ey,0,1,pw,0))continue;
  c.fillStyle=GLD;c.globalAlpha=fd*0.16;c.fill();
  c.strokeStyle=PG;c.lineWidth=2.2*S;c.globalAlpha=fd*0.85;c.stroke();
  if(taper(c,cx,gy,qx,qy,ex,ey,0.05,0.9,pw*0.22,0)){c.fillStyle='#fff';c.globalAlpha=fd*0.35;c.fill();}
  }
  }
  };
  return f;
  });

  /* ============ eun: the nine-tailed fox ============ */
  reg('eun',function(opts){
  var f=make(opts,1.56),r=f.r,S=f.S,T=tex();
  if(!T.tail)T.tail=tailTex();
  var TT=T.tail;
  /* the portrait: the tails grow from behind her waist and fan out wide around her; over the figure itself they
     are faded (a soft oval cut from the tail layer) so Gin's art stays visible through them */
  var art=opts.host&&opts.host.querySelector?opts.host.querySelector('.cut-art'):null,ar=null;
  /* its resting place (layout box, no animation transform: translate(~1%,-50%) while the skill plays) */
  try{if(art&&art.offsetWidth>40&&opts.host.getBoundingClientRect){var hb=opts.host.getBoundingClientRect(),aw=art.offsetWidth,ah=art.offsetHeight;
  ar={left:hb.left+art.offsetLeft+aw*0.01,top:hb.top+art.offsetTop-ah*0.5,width:aw,height:ah};ar.right=ar.left+aw;}}catch(e){ar=null;}
  if(!ar||ar.width<40||ar.right<r.left+40||ar.left>r.left+r.width-40)ar={left:r.left+r.width*0.2,top:r.top,width:r.width*0.6,height:r.height};
  var zx=clamp(ar.left+ar.width*0.5,r.left+r.width*0.2,r.left+r.width*0.8),zy=clamp(ar.top+ar.height*0.42,r.top+r.height*0.25,r.top+r.height*0.7);
  var zrx=clamp(ar.width*0.27,60*S,r.width*0.32),zry=clamp(ar.height*0.36,90*S,r.height*0.4);
  var cx=zx,cy=clamp(ar.top+ar.height*0.52,r.top+r.height*0.35,r.top+r.height*0.75);
  var Lmax=min(cy-r.top-30*S,max(r.width*0.66,zrx*1.9),600*S),B=0.3,LIL=rgb(LILAC);
  var tails=[],k,TP=[0,0];
  for(k=0;k<9;k++){var side=k<4?-1:k>4?1:(Math.random()<0.5?-1:1),j=Math.abs(k-4);
  var tl0={a:-PI/2+(k<4?-1:1)*(j?0.42+(j-1)*0.33:0)+rnd(-0.04,0.04),L:Lmax*(j?rnd(0.88,1):0.92)*(1-j*0.035),m:side,ph:Math.random()*TAU,
  dl:j*0.03,acc:0,burst:false,x:cx,y:cy};
  /* shorten a tail whose grown tip would leave the screen */
  var th0=tl0.a+PI/2,sc0=tl0.L/TT.len,tx0=cx+cos(th0)*tl0.m*sc0*(TT.tx-TT.bx)-sin(th0)*sc0*(TT.ty-TT.by),xm=28*S;
  if(tx0<r.left+xm)tl0.L*=max(0.45,(cx-r.left-xm)/(cx-tx0));else if(tx0>r.left+r.width-xm)tl0.L*=max(0.45,(r.left+r.width-xm-cx)/(tx0-cx));
  tails.push(tl0);}
  /* where a tail's tip is on screen, using the same transform as the draw */
  function place(tl,t,out){
  var g=eo5((t-B-tl.dl)/0.4),sc=tl.L/TT.len*(0.25+0.75*g),sw=sin(t*3.2+tl.ph);
  var ang=lerp(-PI/2,tl.a,eo(g))+sw*0.06,shx=sw*0.12*tl.m;
  var lx=TT.tx-TT.bx,ly=TT.ty-TT.by;lx+=shx*ly;
  var mx=tl.m*sc*lx,my=sc*ly,th=ang+PI/2,co=cos(th),si=sin(th);
  out[0]=cx+co*mx-si*my;out[1]=cy+si*mx+co*my;
  return{sc:sc,th:th,shx:shx,g:g};
  }
  var gacc=0;
  f.at(B,function(){
  f.stop(40);f.kick(7);
  glow(cx,cy,60*S,300*S,0.16,WHITE,0.45);
  glow(cx,cy,120*S,Lmax*2.2,0.6,VIOLET,0.4);
  ring(cx,cy,30*S,Lmax*1.1,0.5,LILAC,5*S,0.45);
  ring(cx,cy,20*S,Lmax*0.7,0.4,WHITE,2.4*S,0.45,0,0.06);
  sparks(cx,cy,34,0,TAU,250,900,0.5,'#efe4ff',2*S,0,2);
  fire(cx,cy,10,30*S,-80,50*S,130*S,0.45,'fox',0.9);
  });
  f.step=function(dt,t){
  if(t<B){gacc+=dt;while(gacc>0.01){gacc-=0.01;var a=Math.random()*TAU,rr=rnd(0.5,0.8)*Lmax,sw=1.6;
  mote(cx+cos(a)*rr,cy+sin(a)*rr*0.6,(-cos(a)-sin(a)*sw)*rr*2.6,(-sin(a)+cos(a)*sw)*rr*1.6,0.3,Math.random()<0.4?'#ffffff':'#c9b2ff',rnd(2.4,4.2)*S);}}
  for(var k=0;k<tails.length;k++){
  var tl=tails[k];if(t<B+tl.dl+0.12||tl.burst)continue;
  place(tl,t,TP);tl.x=TP[0];tl.y=TP[1];
  if(t>=1.08+k*0.022){tl.burst=true;
  glow(tl.x,tl.y,30*S,120*S,0.3,LILAC,0.75);
  sparks(tl.x,tl.y,10,-PI/2,TAU,120,480,0.45,'#efe6ff',1.6*S,-60,2);
  for(var j=0;j<5;j++)mote(tl.x,tl.y,rnd(-60,60),rnd(-160,-40),rnd(0.4,0.7),'#dccfff',rnd(1.6,3)*S,-30);
  fire(tl.x,tl.y,3,12*S,-90,40*S,90*S,0.4,'fox',0.85);
  continue;}
  tl.acc+=dt;while(tl.acc>0.03){tl.acc-=0.03;fire(tl.x,tl.y,1,6*S,-150,28*S,12*S,0.28,'fox',0.5);}
  }
  };
  f.draw=function(c,t,pass){
  var tf=1-clamp((t-1.12)/0.38),k,tl,d=E.dpr;
  if(!pass){ /* the tails, behind the light so foxfire glows over the fur; drawn on their own layer first */
  if(t<B||tf<=0)return;
  var ls=min(d,1.5),lw=Math.ceil(E.w*ls),lh=Math.ceil(E.h*ls),LC=T.tl;
  if(!LC||LC.width!==lw||LC.height!==lh)LC=T.tl=mk(lw,lh);
  var x=LC.getContext('2d');x.setTransform(1,0,0,1,0,0);x.globalCompositeOperation='source-over';x.globalAlpha=1;x.clearRect(0,0,lw,lh);
  for(k=0;k<tails.length;k++){
  tl=tails[k];if(t<B+tl.dl)continue;
  var P=place(tl,t,TP),co=cos(P.th),si=sin(P.th);
  x.setTransform(co*ls,si*ls,-si*ls,co*ls,cx*ls,cy*ls);x.scale(tl.m*P.sc,P.sc);x.transform(1,0,P.shx,1,0,0);
  x.globalAlpha=clamp(P.g*3)*0.92;x.drawImage(TT.c,-TT.bx,-TT.by);
  }
  x.setTransform(zrx*ls,0,0,zry*ls,zx*ls,zy*ls);x.globalCompositeOperation='destination-out';x.globalAlpha=1;
  var zg=x.createRadialGradient(0,0,0,0,0,1);zg.addColorStop(0,'rgba(0,0,0,0.68)');zg.addColorStop(0.55,'rgba(0,0,0,0.55)');zg.addColorStop(1,'rgba(0,0,0,0)');
  x.fillStyle=zg;x.fillRect(-1,-1,2,2);
  c.setTransform(1,0,0,1,0,0);c.globalAlpha=tf;c.drawImage(LC,0,0,lw,lh,0,0,E.w*d,E.h*d);
  c.setTransform(d,0,0,d,0,0);return;
  }
  /* gather core */
  var gc=t<B?ei(t/B):1-clamp((t-B)/0.5);
  if(gc>0){var gs=200*S*(0.3+gc);c.globalAlpha=gc*0.7;c.drawImage(gl(LILAC),cx-gs/2,cy-gs/2,gs,gs);c.drawImage(T.fox[(t*30|0)%4],cx-gs*0.25,cy-gs*0.35,gs*0.5,gs*0.5);}
  if(t<B||tf<=0)return;
  /* soft lilac light at the tail roots and foxfire on every tip */
  var rs=Lmax*0.6;c.globalAlpha=0.16*tf;c.drawImage(gl(VIOLET),cx-rs,cy-rs*0.8,rs*2,rs*1.6);
  for(k=0;k<tails.length;k++){
  tl=tails[k];if(tl.burst||t<B+tl.dl+0.12)continue;
  var s=28*S*(1+0.15*sin(t*30+k)),fr=((t*24+k)|0)%5;
  c.globalAlpha=0.8*tf;c.drawImage(gl(VIOLET),tl.x-s*1.2,tl.y-s*1.2,s*2.4,s*2.4);
  c.globalAlpha=0.85*tf;c.drawImage(T.fox[fr],tl.x-s*0.55,tl.y-s*0.95,s*1.1,s*1.1);
  c.globalAlpha=0.25*tf;c.drawImage(gl(LILAC),tl.x-s*2,tl.y-s*2,s*4,s*4);
  }
  c.globalAlpha=1;c.fillStyle=LIL;
  };
  return f;
  });

  /* ============ frozen: Surya, Frozen Inferno (master skill, Ice Hell) ============ */
  /* foxfire gathers at the hand and darts to the ground, an ice-hell seal draws on, a cluster of ice crystals
     erupts (hit-stop, shake), smaller spikes race out along the ground with teal foxfire burning on every tip and
     red foxfire at the heart, a flare, then everything shatters into tumbling ice chips and frost mist */
  function crys(c,img,x,y,w,h,a,dp){var co=cos(a),si=sin(a);c.setTransform(co*dp,si*dp,-si*dp,co*dp,x*dp,y*dp);c.drawImage(img,-w/2,-h,w,h);c.setTransform(dp,0,0,dp,0,0);}
  reg('frozen',function(opts){
  var f=make(opts,1.55),r=f.r,d=f.d,S=f.S,o=f.o,T=tex(),CR=T.cry;
  var IMP=0.3,FL=0.64,SH=1.02,SQ=0.3,k,j;
  var gy=r.top+r.height*0.8,cx=r.left+r.width*(d>0?0.6:0.4);
  var Hmax=max(60*S,min(r.height*0.55,gy-r.top-40*S,560*S,r.width*0.72)),R=min(r.width*0.3,250*S);
  var sx=o.x+d*30*S,sy=o.y-10*S,TL=rgb(TEAL),FR=rgb(FROST);
  var cr=[],CA=[-0.42,-0.2,0,0.18,0.4],CH=[0.6,0.84,1,0.78,0.56];
  for(k=0;k<5;k++)cr.push({x:cx+CA[k]*Hmax*0.42,y:gy+rnd(-3,5)*S,a:CA[k]*0.95+rnd(-0.04,0.04),h:Hmax*CH[k],w:Hmax*CH[k]*0.26,t0:IMP+Math.abs(CA[k])*0.08,img:CR.big[k%3],tip:true});
  /* the wave: ahead to the far edge, behind back toward her */
  [d,-d].forEach(function(sd){
  var span=sd===d?Math.abs((d>0?r.left+r.width-24*S:r.left+24*S)-cx):Math.abs(cx-sx)*0.9;
  var n=Math.round(span/(46*S));
  for(var j=1;j<=n;j++){var u=j/n,h=Hmax*(0.46-0.3*u)*rnd(0.8,1.15);
  cr.push({x:cx+sd*(Hmax*0.2+u*(span-Hmax*0.2)),y:gy+rnd(-8,14)*S,a:sd*(0.22+0.34*u)+rnd(-0.08,0.08),h:h,w:h*0.3,t0:IMP+0.03+u*0.2,img:CR.big[(j+1)%3],tip:h>Hmax*0.24});}
  });
  var bolt={x0:sx,y0:sy,x1:cx,y1:gy-12*S},BT=0.17,P2=[0,0],acc=0,gacc=0;
  function tipOf(q,g,out){out[0]=q.x+sin(q.a)*q.h*g;out[1]=q.y-cos(q.a)*q.h*g;}
  function boltAt(u,out){out[0]=lerp(bolt.x0,bolt.x1,u);out[1]=lerp(bolt.y0,bolt.y1,u)-r.height*0.12*4*u*(1-u);}
  f.at(0,function(){glow(sx,sy,10*S,90*S,0.2,TEAL,0.8);});
  cr.forEach(function(q,i){if(i<5)return;f.at(q.t0,function(){glow(q.x,q.y-8*S,20*S,90*S,0.2,TEAL,0.6,2.2);shards(q.x,q.y-6*S,3,-PI/2+q.a,0.9,180,420,16*S,0.6);});});
  f.at(IMP,function(){
  f.stop(75);f.kick(16);
  glow(cx,gy-30*S,60*S,240*S,0.1,WHITE,0.5);
  glow(cx,gy-Hmax*0.35,140*S,Hmax*1.6,0.5,TEAL,0.4,0.8);
  glow(cx,gy,120*S,R*3.2,0.4,CRIM,0.22,3.2);
  ring(cx,gy,14*S,R*1.5,0.55,TEAL,6*S,SQ);
  ring(cx,gy,10*S,R*0.95,0.42,FROST,2.6*S,SQ,0,0.05);
  sparks(cx,gy-10*S,44,-PI/2,PI*1.1,300,1150,0.55,'#e6fffb',2.2*S,900,1.4);
  shards(cx,gy-20*S,22,-PI/2,PI*0.9,300,900,26*S,0.9);
  fire(cx,gy-24*S,10,30*S,-260,60*S,170*S,0.55,'tfox',0.9);
  fire(cx,gy-10*S,6,16*S,-180,50*S,120*S,0.45,'rfox',0.95);
  smoke(cx,gy,10,R*0.5,280,-14,40*S,150*S,0.9,0.4,'frost',12);
  });
  f.at(FL,function(){
  f.kick(6);
  glow(cx,gy-Hmax*0.5,80*S,Hmax*1.2,0.3,TEAL,0.32,0.8);
  for(var k=0;k<cr.length;k++){var q=cr[k];if(!q.tip)continue;tipOf(q,1,P2);fire(P2[0],P2[1],2,6*S,-200,30*S,(k<5?110:70)*S,0.42,'tfox',0.85);}
  fire(cx,gy-14*S,5,20*S,-240,50*S,150*S,0.5,'rfox',0.9);
  });
  f.at(SH,function(){
  f.kick(10);
  glow(cx,gy-Hmax*0.4,100*S,Hmax*1.4,0.16,FROST,0.45);
  ring(cx,gy-Hmax*0.35,20*S,Hmax*0.9,0.4,FROST,3*S,0.8);
  for(var k=0;k<cr.length;k++){var q=cr[k],n=k<5?7:3;
  for(var j=0;j<n;j++){var u=(j+0.5)/n;tipOf(q,u,P2);shards(P2[0],P2[1],2,-PI/2+q.a,PI*1.4,120,520,(k<5?22:15)*S,0.7);}
  tipOf(q,0.6,P2);sparks(P2[0],P2[1],5,-PI/2,TAU,120,460,0.4,'#dffffa',1.6*S,300,2);
  if(k<5)glow(P2[0],P2[1],30*S,140*S,0.22,TEAL,0.5);}
  smoke(cx,gy-Hmax*0.3,12,Hmax*0.35,120,-30,50*S,170*S,1,0.42,'frost',26);
  });
  f.step=function(dt,t){
  if(t<BT){gacc+=dt;while(gacc>0.012){gacc-=0.012;var a=Math.random()*TAU,rr=rnd(40,90)*S;
  mote(sx+cos(a)*rr,sy+sin(a)*rr,-cos(a)*rr*8,-sin(a)*rr*8,0.11,Math.random()<0.35?'#ff7d90':'#bffff4',2.6*S);}}
  if(t>IMP&&t<SH){acc+=dt;while(acc>0.035){acc-=0.035;
  var q=cr[(Math.random()*cr.length)|0];if(q.tip&&t>q.t0+0.08){tipOf(q,1,P2);fire(P2[0],P2[1],1,4*S,-160,22*S,(cr.indexOf(q)<5?70:44)*S,0.32,'tfox',0.7);}
  mote(cx+rnd(-0.5,0.5)*R,gy-rnd(0,30)*S,rnd(-30,30),-rnd(80,220)*S,rnd(0.4,0.8),Math.random()<0.5?'#ff5a72':'#ffb0b8',rnd(1.8,3.2)*S,-20);}}
  if(t>SH&&t<SH+0.4){acc+=dt;while(acc>0.02){acc-=0.02;mote(cx+rnd(-1,1)*R*1.2,gy-rnd(0.1,1)*Hmax,rnd(-20,20),rnd(20,90),rnd(0.4,0.7),'#e8fffc',rnd(1.6,2.8)*S,60);}}
  };
  f.draw=function(c,t,pass){
  var env=1-clamp((t-SH)/0.4),k,q,a;
  if(!pass){ /* a cold shadow under the seal so the light reads on bright photos */
  var sa=clamp(t/0.2)*env*0.4;if(sa<=0)return;
  c.save();c.translate(cx,gy);c.scale(1,SQ);var sg=c.createRadialGradient(0,0,0,0,0,R*1.15);sg.addColorStop(0,'rgba(0,22,30,1)');sg.addColorStop(1,'rgba(0,22,30,0)');
  c.fillStyle=sg;c.globalAlpha=sa;c.beginPath();c.arc(0,0,R*1.15,0,TAU);c.fill();c.restore();return;
  }
  /* the seal: rings draw on, a hexagram turns, ticks; it flares at the impact */
  var pg=eo(t/0.28),fl=1+1.6*(1-clamp((t-IMP)/0.25))*(t>=IMP?1:0),rt=t*0.7*d;
  if(env>0){
  c.save();c.translate(cx,gy);c.scale(1,SQ);c.lineCap='round';
  c.beginPath();c.arc(0,0,R,rt,rt+TAU*pg);c.strokeStyle=TL;c.lineWidth=7*S*fl;c.globalAlpha=0.5*env;c.stroke();
  c.strokeStyle='#fff';c.lineWidth=2*S;c.globalAlpha=0.9*env;c.stroke();
  c.beginPath();c.arc(0,0,R*0.8,-rt,-rt-TAU*pg,true);c.strokeStyle=TL;c.lineWidth=3*S*fl;c.globalAlpha=0.7*env;c.stroke();
  c.beginPath();for(k=0;k<24;k++){a=k*TAU/24+rt*0.5;if(k/24>pg)break;c.moveTo(cos(a)*R*0.84,sin(a)*R*0.84);c.lineTo(cos(a)*R*(k%2?0.9:0.95),sin(a)*R*(k%2?0.9:0.95));}
  c.strokeStyle=FR;c.lineWidth=2*S;c.globalAlpha=0.8*env;c.stroke();
  for(j=0;j<2;j++){c.beginPath();for(k=0;k<=3;k++){a=-rt*1.4+j*PI/3+k*TAU/3;var rr=R*0.76*pg;if(k)c.lineTo(cos(a)*rr,sin(a)*rr);else c.moveTo(cos(a)*rr,sin(a)*rr);}
  c.strokeStyle=j?'rgba(255,90,110,1)':TL;c.lineWidth=2.4*S*fl;c.globalAlpha=0.75*env*clamp(t/0.15);c.stroke();}
  c.restore();
  var cg=110*S*(0.6+0.4*pg)*fl;c.globalAlpha=0.5*env;c.drawImage(gl(TEAL),cx-cg*1.6,gy-cg*0.4,cg*3.2,cg*0.8);
  }
  /* the foxfire bolt from her hand to the seal */
  if(t>=BT&&t<IMP+0.02){var n=16,u=clamp((t-BT)/(IMP-BT)),u0=max(0,u-0.4);
  for(k=0;k<n;k++){boltAt(u0+(u-u0)*k/(n-1),P2);PX[k]=P2[0];PY[k]=P2[1];}
  c.fillStyle=TL;c.globalAlpha=0.3;ribbon(c,n,18*S);c.fill();c.globalAlpha=0.8;ribbon(c,n,7*S);c.fill();
  c.fillStyle='#fff';c.globalAlpha=1;ribbon(c,n,2.6*S);c.fill();
  var bs=70*S;c.drawImage(gl(FROST),PX[n-1]-bs/2,PY[n-1]-bs/2,bs,bs);c.drawImage(T.rfox[((t*30)|0)%4],PX[n-1]-bs*0.3,PY[n-1]-bs*0.5,bs*0.6,bs*0.6);}
  /* the gathering foxfire in her hand */
  var ga=t<BT?ei(t/BT):1-clamp((t-BT)/0.15);if(ga>0){var gs=120*S*(0.4+ga);c.globalAlpha=ga*0.75;c.drawImage(gl(TEAL),sx-gs/2,sy-gs/2,gs,gs);c.drawImage(T.tfox[((t*30)|0)%5],sx-gs*0.22,sy-gs*0.36,gs*0.44,gs*0.44);}
  /* red foxfire at the heart of the cluster */
  if(t>=IMP&&env>0){var hs=(90+20*sin(t*37))*S*(1+0.5*(1-clamp((t-FL)/0.2))*(t>FL?1:0));
  c.globalAlpha=0.55*env;c.drawImage(gl(CRIM),cx-hs*1.2,gy-hs*0.9,hs*2.4,hs*1.2);
  c.globalAlpha=0.85*env;c.drawImage(T.rfox[((t*22)|0)%6],cx-hs*0.45,gy-hs*1.05,hs*0.9,hs*0.9);}
  /* the crystals: pop up with a strong ease-out, flicker, flash white and vanish at the shatter */
  var dp=E.dpr;
  for(k=0;k<cr.length;k++){q=cr[k];var v=t-q.t0;if(v<0)continue;
  var g=eo5(v/0.09),al=t<SH?0.92+0.08*sin(t*50+k):1-clamp((t-SH)/0.1);if(al<=0)continue;
  var h=q.h*g,w=q.w*(0.7+0.3*g);
  c.globalAlpha=al;crys(c,q.img,q.x,q.y,w,h,q.a,dp);
  var wf=t>=SH-0.05?1-clamp((t-SH+0.05)/0.15):(1-clamp(v/0.12))*0.8;
  if(wf>0){c.globalAlpha=wf*0.7;crys(c,q.img,q.x,q.y,w*1.12,h*1.03,q.a,dp);}
  if(q.tip&&g>0.6&&t<SH){tipOf(q,g,P2);var ts=(k<5?42:28)*S*(1+0.12*sin(t*40+k));
  c.globalAlpha=0.4*al;c.drawImage(gl(TEAL),P2[0]-ts,P2[1]-ts,ts*2,ts*2);
  c.globalAlpha=0.9*al;c.drawImage(T.tfox[((t*24+k)|0)%5],P2[0]-ts*0.5,P2[1]-ts*0.9,ts,ts);}
  }
  c.globalAlpha=1;
  };
  return f;
  });
})();

  });

  window.SkillFX = FX;
})();
