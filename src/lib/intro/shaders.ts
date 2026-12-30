// Everything is placed on the card, in its own art pixels, y down, z towards you.
// Each layer is laid out along the sight lines of a "home" eye. From there the picture
// is the printed card exactly; from anywhere else it opens up into depth.
const PLACE = `
uniform vec4 uView;    // focus.xy, css px per art px, roll
uniform vec4 uScreen;  // where the focus lands (css px), css size
uniform vec3 uEye;
uniform vec3 uHome;
uniform vec2 uWarp;    // the whole picture narrower or lower
vec2 toCard(vec3 p){return uEye.xy+(p.xy-uEye.xy)*uEye.z/max(uEye.z-p.z,60.);}
vec3 lay(vec2 art,float z){return vec3(uHome.xy+(art-uHome.xy)*(uHome.z-z)/uHome.z,z);}
vec4 toScreen(vec2 q){
  vec2 s=(q-uView.xy)*uView.z;float c=cos(uView.w),k=sin(uView.w);
  s=vec2(s.x*c-s.y*k,s.x*k+s.y*c)*uWarp+uScreen.xy;
  return vec4(s.x/uScreen.z*2.-1.,1.-s.y/uScreen.w*2.,0.,1.);
}`;

export const LAYER_VERT = `#version 300 es
precision highp float;
in vec2 aUv;out vec2 vUv,vArt,vAt;out float vZ;
uniform vec4 uRect;uniform vec3 uOff;uniform vec3 uDeep; // z = x + y*height + z*v
uniform sampler2D uHeightTex;uniform int uHeightCh;
uniform vec4 uSpan; // which stretch of the picture this covers; past 0 and 1 it is mirrored
uniform mat2 uTurn;uniform vec4 uMove; // a loose piece: turned about uMove.xy, carried to uMove.zw
${PLACE}
void main(){
  vUv=mix(uSpan.xy,uSpan.zw,aUv);vArt=uRect.xy+vUv*uRect.zw;vAt=uMove.zw+uTurn*(vArt-uMove.xy);
  float h=0.;
  if(uHeightCh>=0){vec4 t=textureLod(uHeightTex,min(vUv,vec2(1.)),0.);h=uHeightCh==2?t.b:t.r;}
  float z=uDeep.x+uDeep.y*h+uDeep.z*vUv.y;vZ=z;
  gl_Position=toScreen(toCard(lay(vAt,z)+uOff));
}`;

const NOISE = `uniform sampler2D uNoise;`;
/** The world in one colour, as far as the last number says. */
const GRADE = `
uniform vec4 uGrade;
vec3 graded(vec3 c){return mix(c,uGrade.rgb*dot(c,vec3(.3,.59,.11)),uGrade.a);}`;

/** Up to four more lights: place, reach and flatness; then colour and how sharp the edge is. */
const SPOTS = `
uniform vec4 uSpot[4],uSpotCol[4];
vec3 spots(vec2 at){
  vec3 sum=vec3(0.);
  for(int i=0;i<4;i++)if(uSpotCol[i].w>0.){float d=length((at-uSpot[i].xy)*vec2(1.,uSpot[i].w))/uSpot[i].z;sum+=uSpotCol[i].rgb*exp(-pow(max(d*d,1e-6),uSpotCol[i].w));}
  return sum;
}`;

export const PLATE_FRAG = `#version 300 es
precision highp float;
in vec2 vUv,vArt;out vec4 o;
uniform sampler2D uTex,uSoft,uAux,uDigits;
uniform float uBlur,uStrings,uBoard,uReal,uTime,uDx,uPoolY,uCount,uEdge;uniform vec3 uAmb,uPoolCol,uTintL,uTintR,uTintC,uBoardCol;uniform mat3 uDigitsAt;uniform vec3 uBulb;uniform vec4 uPool;uniform vec3 uLamps;uniform vec4 uLampX;uniform vec2 uSides;${SPOTS}${GRADE}
float hash(float n){return fract(sin(n*91.7)*43758.5);}
void main(){
  if(vArt.x<uSides.x||vArt.x>uSides.y)discard;
  // past the edges the picture is turned round: soft there, so no lettering can be read backwards
  vec2 past=max(-vUv,vUv-1.);float over=max(past.x,past.y);
  vec3 c=mix(texture(uTex,vUv).rgb,texture(uSoft,vUv).rgb,max(uBlur*(1.-uReal),uEdge*smoothstep(-.012,.03,over)));
  vec3 printed=c;c=graded(c);
  vec3 a=texture(uAux,vUv).rgb;
  float halo=textureLod(uAux,vUv,3.).g,here=1.-uEdge*step(0.,over);a.g*=here;halo*=here;
  // stretches of the string come on one after another, with no hard edge between them
  float cell=vArt.x/34.,at=floor(cell),k=fract(cell);k=k*k*(3.-2.*k);
  float turn=mix(hash(at),hash(at+1.),k);
  float on=smoothstep(-.12,.16,uStrings*1.16-turn)*(.9+.1*sin(uTime*7.+turn*40.));
  float d=length((vArt-uPool.xy)*vec2(1.,uPoolY))/uPool.z,X=vArt.x-uDx;
  vec3 light=uAmb+uPoolCol*exp(-d*d)*uPool.w+spots(vArt);
  // the floodlights stand behind them and rake the ground and the crowd's edges
  float ground=smoothstep(300.,470.,vArt.y);
  light+=vec3(.75,.95,1.)*uTintL*uLamps.x*(.16+.5*exp(-abs(X-uLampX.x)/uLampX.z))*(.55+.6*ground);
  light+=vec3(1.,.84,.62)*uTintR*uLamps.y*(.16+.5*exp(-abs(X-uLampX.y)/uLampX.z))*(.55+.6*ground);
  light+=vec3(.7,.9,1.)*uTintC*uLamps.z*.3;
  vec3 lit=c*light*(1.-.92*a.r)*(1.-.94*min(1.,a.g+halo*1.5));
  lit+=uBulb*a.r*on*1.15+uBoardCol*(a.g*1.15+halo*.22)*uBoard;
  if(uCount>0.){vec2 g=(uDigitsAt*vec3(vArt,1.)).xy;if(all(greaterThan(g,vec2(0.)))&&all(lessThan(g,vec2(1.)))){float n=texture(uDigits,g).r;lit+=mix(uBoardCol,vec3(1.),n*n*.3)*n*uCount;}}
  // all of it gone before the picture ends, or the dark shows where
  lit*=(1.-smoothstep(.2,.34,-vUv.y))*(1.-smoothstep(.09,.145,past.x));
  lit*=1.-.8*smoothstep(0.,mix(.2,.1,uEdge),over);lit*=1.-.96*smoothstep(-.01,.05,vUv.y-1.);
  o=vec4(mix(lit,printed,uReal),1.);
}`;

/**
 * Soft places in a loose picture. Asked the other way round, "what is seen here", so nothing tears:
 * a picture's own edge stays where it is as long as no place reaches past it.
 */
const BENDS = `
uniform int uBends;uniform vec4 uRect,uBendAt[16],uBendReach[16],uBendSway[16];uniform vec2 uBendMore[16];
vec2 bent(vec2 uv,vec2 art){
  vec2 by=vec2(0.);
  for(int i=0;i<16;i++){
    if(i>=uBends)break;
    vec2 d=art-uBendAt[i].xy,q=d/mix(uBendReach[i].xy,uBendReach[i].zw,step(0.,d));float r=length(q);
    if(r<1.)by+=(1.-smoothstep(uBendMore[i].x,1.,r))*(uBendAt[i].zw+uBendSway[i].xy*sin(uBendMore[i].y-dot(d,uBendSway[i].zw)));
  }
  return uv-by/uRect.zw;
}`;

export const LIT_FRAG = `#version 300 es
precision highp float;
in vec2 vUv,vArt,vAt;in float vZ;out vec4 o;
uniform sampler2D uTex,uNorm;
uniform float uReal,uKey,uPop,uHasNorm,uFoot,uFootY,uDx,uPoolY,uOwn,uAlpha,uCut,uShade;uniform vec3 uAmb,uPoolCol,uGlowCol,uTintL,uTintR,uTintC;uniform vec4 uGlowAt,uHole;uniform vec4 uPool;uniform vec3 uLamps,uWipe;uniform vec2 uWay;uniform vec3 uKeyCol,uKeyFrom,uKeyWay,uKeyRound;${SPOTS}${GRADE}${BENDS}
void main(){
  vec4 t=texture(uTex,uBends>0?bent(vUv,vArt):vUv);
  if(t.a<.004||vArt.y>uCut)discard;
  if(uHole.z>0.){float k=(vAt.x-uHole.x)/uHole.z;if(abs(k)>=1.?vAt.y>uHole.y:vAt.y>uHole.y+uHole.w*sqrt(1.-k*k))discard;}
  if(uWipe.y>0.){vec2 w=vUv-.5;float s=dot(uWay,uWay)>0.?dot(w,uWay)/(abs(uWay.x)+abs(uWay.y))+.5:fract(atan(w.x,-w.y)/6.2832);t*=1.-smoothstep(uWipe.x-uWipe.y,uWipe.x,s);if(t.a<.004)discard;}
  vec3 printed=t.rgb/max(t.a,.004),c=graded(printed);
  float d=length((vAt-uPool.xy)*vec2(1.,uPoolY))/uPool.z,X=vAt.x-uDx;
  vec3 light=uAmb+uPoolCol*exp(-d*d)*uPool.w+uOwn+spots(vAt);
  vec3 add=vec3(0.);
  if(uHasNorm>.5){
    vec3 m=texture(uNorm,vUv).rgb;vec2 n=m.rg*2.-1.;float nz=sqrt(max(0.,1.-dot(n,n)));
    // front light: climbs over them one way, or outwards from one place
    float far=uKeyRound.z>0.?length((vUv-uKeyRound.xy)*vec2(1.,uKeyRound.z)):dot(uKeyWay,vec3(vUv,1.));
    float climb=smoothstep(0.,.22,uKey*1.35-far-.05);
    float key=.30+.86*max(0.,dot(vec3(n,nz),normalize(uKeyFrom)));
    light+=uKeyCol*key*climb*(1.+.35*uPop);
    // rims from the floodlights behind them
    float band=smoothstep(.0,.05,m.b)*pow(1.-smoothstep(0.,.62,m.b),1.6);
    float l=pow(max(0.,dot(n,normalize(vec2(-.92,-.4)))),1.2),r=pow(max(0.,dot(n,normalize(vec2(.92,-.4)))),1.2),u=pow(max(0.,-n.y),1.5);
    vec3 rim=vec3(.62,.96,1.)*uTintL*l*uLamps.x+vec3(1.,.74,.42)*uTintR*r*uLamps.y+vec3(.8,.95,1.)*uTintC*u*uLamps.z*.55;
    add+=rim*band*(.55+c*1.5)*1.15;
    // a wider, softer wrap inside the hard edge
    float wrap=pow(1.-m.b,2.)*.35;
    add+=c*rim*wrap;
  }else{
    // rims of the cups and the table's edge catch whatever stands behind them
    float lum=dot(c,vec3(.3,.59,.11)),bright=smoothstep(.34,.75,lum);
    light+=vec3(.75,.95,1.)*uTintL*uLamps.x*.24*smoothstep(560.,180.,X)+vec3(1.,.84,.62)*uTintR*uLamps.y*.24*smoothstep(200.,560.,X)+vec3(.8,.95,1.)*uTintC*uLamps.z*.24+uKeyCol*uKey*.3;
    add+=c*bright*(vec3(.6,.95,1.)*uTintL*uLamps.x+vec3(1.,.78,.5)*uTintR*uLamps.y+vec3(.7,.9,1.)*uTintC*uLamps.z)*.34;
    light*=1.-uFoot*smoothstep(uFootY,uFootY+48.,vAt.y);
    vec2 e=(vAt-uGlowAt.xy)/uGlowAt.zw;
    add+=uGlowCol*(exp(-dot(e,e)*1.1)+.35*exp(-dot(e,e)*.12)*c);
  }
  vec3 lit=c*light+add;
  lit=lit/(1.+max(vec3(0.),lit-.85)*.6)*uShade;
  float al=t.a*uAlpha;o=vec4(mix(lit,printed,uReal)*al,al);
}`;

export const FULL_VERT = `#version 300 es
precision highp float;
in vec2 aUv;out vec2 vQ,vS;
uniform vec4 uView,uScreen;uniform vec2 uWarp;
void main(){
  vS=vec2(aUv.x,aUv.y);vec2 s=(aUv*uScreen.zw-uScreen.xy)/uWarp;float c=cos(-uView.w),k=sin(-uView.w);
  vQ=vec2(s.x*c-s.y*k,s.x*k+s.y*c)/uView.z+uView.xy;
  gl_Position=vec4(aUv.x*2.-1.,1.-aUv.y*2.,0.,1.);
}`;

/** The floodlights themselves, their beams, and the smoke they stand in. Added on top. */
export const AIR_FRAG = `#version 300 es
precision highp float;
in vec2 vQ,vS;out vec4 o;${NOISE}
uniform vec3 uLamps,uTintL,uTintR,uTintC;uniform float uTime,uSmoke,uFront,uShift,uDx;uniform vec4 uScreen,uLampAt;uniform vec2 uLampC,uTilt;
vec2 swing(vec2 d,float a){float c=cos(a),k=sin(a);return vec2(d.x*c-d.y*k,d.x*k+d.y*c);}
vec3 lamp(vec2 q,vec2 at,vec2 dir,float k,vec3 col,float fog,float wide){
  vec2 v=q-at;float r=length(v),a=acos(clamp(dot(v,dir)/max(r,.001),-1.,1.));
  float cone=exp(-a*a/(wide*wide))*exp(-r/330.)*(.18+.17*uSmoke+.9*fog*(.35+.65*uSmoke));
  float core=exp(-r*r/70.)*3.+exp(-r/13.)*1.1+exp(-r/80.)*.26;
  float flare=exp(-abs(v.y)/2.2)*exp(-abs(v.x)/70.)*.55;
  return col*k*(cone*.75+core+flare);
}
void main(){
  vec2 v=vec2(vQ.x-uDx,vQ.y),q=v;q.x+=uShift;
  float n1=texture(uNoise,q/430.+vec2(uTime*.022,-uTime*.013)).r,n2=texture(uNoise,q/210.+vec2(-uTime*.031,uTime*.009)+n1*.12).g;
  float fog=smoothstep(.28,.95,n1*.62+n2*.55);
  if(uFront>.5){
    // thin drift in front of them, thickest where the ground is
    float low=smoothstep(330.,600.,v.y);
    vec3 col=vec3(.55,.8,.86)*uTintL*uLamps.x*exp(-max(0.,v.x-190.)/210.)+vec3(.95,.62,.34)*uTintR*uLamps.y*exp(-max(0.,530.-v.x)/210.)+vec3(.6,.8,.9)*uTintC*uLamps.z*.4;
    o=vec4(col*fog*low*uSmoke*.17,0.);return;
  }
  vec3 c=lamp(q,uLampAt.xy,swing(normalize(vec2(.36,1.)),uTilt.x),uLamps.x,vec3(.66,.95,1.)*uTintL,fog,.34)
        +lamp(q,uLampAt.zw,swing(normalize(vec2(-.36,1.)),uTilt.y),uLamps.y,vec3(1.,.83,.6)*uTintR,fog,.34)
        +lamp(q,uLampC,vec2(0.,1.),uLamps.z*.62,vec3(.74,.93,1.)*uTintC,fog,.5);
  float body=smoothstep(60.,420.,v.y)*.7+.3;
  c+=(vec3(.36,.6,.68)*uTintL*uLamps.x+vec3(.56,.34,.15)*uTintR*uLamps.y+vec3(.34,.5,.58)*uTintC*uLamps.z)*fog*body*uSmoke*.27;
  // before the lights: a little haze over the table
  c+=vec3(.5,.42,.3)*fog*uSmoke*.05*(1.-min(1.,uLamps.x));
  o=vec4(1.-exp(-c*1.15),0.);
}`;

/** The dark round the picture; it tightens into the card's own outline. Then grain and flash. */
export const DARK_FRAG = `#version 300 es
precision highp float;
in vec2 vQ,vS;out vec4 o;
uniform vec4 uHole;uniform float uSoft,uRound,uGrain,uFlash,uTime,uVig,uLines;uniform vec3 uRoom,uFlashCol,uLow;uniform vec4 uScreen,uEdge;uniform mat2 uEdgeTurn;uniform vec2 uCard;uniform float uShut;
float hash(vec2 p){vec3 q=fract(vec3(p.xyx)*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
float outside(vec2 p,vec4 r,float round){vec2 d=abs(p-(r.xy+r.zw)*.5)-(r.zw-r.xy)*.5+round;return length(max(d,0.))+min(max(d.x,d.y),0.)-round;}
void main(){
  float dark=smoothstep(0.,max(uSoft,.35),outside(vQ,uHole,uRound));
  dark=max(dark,uShut*smoothstep(-1.4,-.4,outside(uEdgeTurn*(vQ-uEdge.zw)+uEdge.xy,vec4(0.,0.,uCard),24.)));
  vec2 s=vS-.5;float vig=uVig*smoothstep(.36,.86,length(s*vec2(1.,.92)));
  float room=exp(-dot((vS-vec2(.5,.45))*vec2(1.5,1.),(vS-vec2(.5,.45))*vec2(1.5,1.))*3.2);
  float a=1.-(1.-dark)*(1.-vig)*(1.-uLow.z*smoothstep(uLow.x,uLow.y,vQ.y));
  vec3 col=mix(vec3(0.),uRoom*(.35+.65*room),dark);
  float g=(hash(gl_FragCoord.xy+floor(uTime*24.)*17.)-.5)*uGrain;
  if(uLines>0.){float y=vS.y*uScreen.w,roll=fract(vS.y*.8-uTime*.55);a=1.-(1.-a)*(1.-uLines*(.34*step(.5,fract(y/3.4))+.3*smoothstep(.0,.06,roll)*(1.-smoothstep(.06,.2,roll))));}
  o=vec4(col*a+vec3(uFlash)*uFlashCol*(1.-dark*.6)+max(g,0.),clamp(a+max(-g,0.),0.,1.));
}`;

/**
 * A film leaving its card on the page. First the picture it was cut from, fading over the finished
 * card (`uKept`), and then what stays of all of it: the card whole, and round it a light that lets
 * go from the outside in. Alpha is what the page behind shows through.
 */
export const LEAVE_FRAG = `#version 300 es
precision highp float;
in vec2 vS;out vec4 o;
uniform sampler2D uWas;uniform float uKept,uGone,uRound;uniform vec4 uKeep,uScreen;
float outside(vec2 p,vec4 r,float round){vec2 d=abs(p-(r.xy+r.zw)*.5)-(r.zw-r.xy)*.5+round;return length(max(d,0.))+min(max(d.x,d.y),0.)-round;}
void main(){
  if(uKept>0.){o=vec4(texture(uWas,vec2(vS.x,1.-vS.y)).rgb*uKept,uKept);return;}
  vec2 p=vS*uScreen.zw,q=min(p,uScreen.zw-p);
  // The edge of the frame comes into sight as soon as the card starts to shrink, so it goes first.
  float rim=smoothstep(0.,1.,min(q.x,q.y)/(34.*smoothstep(0.,.22,uGone)+56.*smoothstep(.12,.5,uGone)+.01));
  float d=max(outside(p,uKeep,uRound),0.);
  float near=exp(-d*d/pow(mix(900.,46.,smoothstep(0.,.8,uGone)),2.));
  float left=rim*near*(1.-smoothstep(.3,.94,uGone));
  // Outside the card the dark of the film goes at once, and what is lit in it stays, added to
  // the page: light and paper need no ground of their own.
  float ground=1.-smoothstep(0.,.35,uGone),off=smoothstep(0.,1.2,d);
  o=vec4(vec3(mix(1.,left,off)),mix(1.,left*ground,off));
}`;

export const FRAME_FRAG = `#version 300 es
precision highp float;
in vec2 vUv,vArt;out vec4 o;
uniform sampler2D uTex,uId,uName,uBlank;uniform float uPiece,uAlpha,uGlow,uPrinted,uHasBlank;uniform vec4 uNameRect;uniform vec2 uHalf;uniform vec3 uAccent;
void main(){
  float id=texture(uId,vUv).r*255.;
  if(abs(id-uPiece)>20.)discard;
  vec4 t=texture(uTex,vUv);
  vec2 q=abs(vArt-uHalf)-uHalf+vec2(26.2,26.6);
  float corner=1.-smoothstep(-.6,.6,length(max(q,0.))+min(max(q.x,q.y),0.)-24.);
  vec3 c=t.rgb/max(t.a,.01);
  if(uHasBlank>.5){ // where the name will be, the card as it is without it
    vec2 n=(vArt-uNameRect.xy)/uNameRect.zw;
    if(n.x>0.&&n.x<1.&&n.y>0.&&n.y<1.){vec4 b=texture(uBlank,n);t=mix(b,t,uPrinted);c=t.rgb/max(t.a,.01);}
  }else if(uPiece>190.){ // the nameplate waits empty for the name
    vec2 n=(vArt-uNameRect.xy)/uNameRect.zw;
    if(n.x>0.&&n.x<1.&&n.y>0.&&n.y<1.){
      float ink=smoothstep(-.9,.1,(texture(uName,n).r-.502)*16.06);
      c=mix(c,vec3(.022,.035,.04),ink*(1.-uPrinted));
    }
  }
  c+=c*uGlow*1.6+(vec3(.4)+uAccent*1.2)*uGlow*.10;
  float a=t.a*corner*uAlpha;o=vec4(c*a,a);
}`;

export const SWEEP_FRAG = `#version 300 es
precision highp float;
in vec2 vUv,vArt;out vec4 o;uniform float uSweep;uniform vec2 uHalf;
void main(){
  float s=(vArt.x*.9+vArt.y*.42)/840.,p=s-mix(-.25,1.3,uSweep),b=exp(-p*p*170.),w=exp(-p*p*22.);
  vec3 hue=.5+.5*cos(6.283*(s*2.2+vec3(0.,.33,.67))+uSweep*4.);
  vec2 q=abs(vArt-uHalf)-uHalf+vec2(26.2,26.6);
  float corner=1.-smoothstep(-.6,.6,length(max(q,0.))+min(max(q.x,q.y),0.)-24.);
  o=vec4((hue*w*.34+vec3(1.)*b*.42)*corner,0.);
}`;

export const BALL_VERT = `#version 300 es
precision highp float;
in vec2 aUv;out vec2 vP;out vec2 vQ;uniform vec4 uBall; // card x,y, radius, stretch
uniform vec2 uDir;
${PLACE}
void main(){
  vec2 p=aUv*2.-1.;vP=p*1.25;
  vec2 along=normalize(uDir+vec2(1e-5)),side=vec2(-along.y,along.x);
  vec2 q=uBall.xy+(along*vP.x*uBall.w+side*vP.y)*uBall.z;
  vQ=q;gl_Position=toScreen(q);
  vP=(along*vP.x+side*vP.y);
}`;

export const BALL_FRAG = `#version 300 es
precision highp float;
in vec2 vP,vQ;out vec4 o;uniform float uLight,uSpin,uBasket;uniform vec4 uClip; // cup: x, y, rx, ry (rx 0 = none)
void main(){
  float r=length(vP),px=fwidth(r);
  if(uClip.z>0.){float k=(vQ.x-uClip.x)/uClip.z;if(abs(k)<1.&&vQ.y>uClip.y+uClip.w*sqrt(1.-k*k))discard;}
  float body=1.-smoothstep(1.-px,1.+px,r),ink=1.-smoothstep(1.11-px,1.11+px,r);
  if(uBasket>.5){ // drawn like the ones on the cards: three flat tones, dark seams
    float q=min(r,.999);vec3 n=vec3(vP,sqrt(1.-q*q));
    float lit=dot(n,normalize(vec3(-.45,-.62,.62)));
    float a=uSpin,cs=cos(a),sn=sin(a);vec3 m=vec3(n.x,n.y*cs-n.z*sn,n.y*sn+n.z*cs);m=vec3(m.x*.92-m.y*.39,m.x*.39+m.y*.92,m.z);
    float w=.055,seam=min(min(abs(m.x),abs(m.y)),abs(abs(m.x)-(.60+.18*m.y*m.y)));
    vec3 b=mix(vec3(.40,.15,.045),vec3(.74,.31,.075),smoothstep(.02,.14,lit));b=mix(b,vec3(.93,.50,.17),smoothstep(.66,.78,lit));
    b*=.93+.14*fract(sin(dot(floor(m.xy*26.),vec2(12.9,78.2)))*43758.);
    b=mix(vec3(.07,.03,.015),b,smoothstep(w*.55,w*1.2,seam));
    float in1=1.-smoothstep(.95-px,.95+px,r),edge=1.-smoothstep(1.04-px,1.04+px,r);b=mix(vec3(.03,.015,.01),b,in1);
    float al=edge*min(1.,uLight*3.);o=vec4(b*uLight*al,al);return;
  }
  vec3 c=vec3(.56,.53,.50);
  c=mix(c,vec3(.80,.77,.71),1.-smoothstep(.80,.80+px*2.,length(vP-vec2(-.16,-.2))));
  c=mix(c,vec3(.97,.94,.87),1.-smoothstep(.52,.52+px*2.,length(vP-vec2(-.26,-.32))));
  c=mix(c,vec3(1.),1.-smoothstep(.13,.13+px*2.,length(vP-vec2(-.38,-.46))));
  c=mix(vec3(.02,.03,.035),c,body);
  float a=ink*min(1.,uLight*3.);o=vec4(c*uLight*a,a);
}`;

/** Dots, stars, streaks and drops: one quad each. */
export const BITS_VERT = `#version 300 es
precision highp float;
in vec2 aUv;in vec4 aPos;in vec4 aCol;in vec2 aKind; // pos: css x,y,size,angle  kind: shape, stretch
out vec2 vP;out vec4 vCol;out float vKind;uniform vec4 uScreen;
void main(){
  vec2 p=aUv*2.-1.;vP=p;vCol=aCol;vKind=aKind.x;
  vec2 s=p*vec2(aKind.y,1.)*aPos.z;float c=cos(aPos.w),k=sin(aPos.w);
  s=aPos.xy+vec2(s.x*c-s.y*k,s.x*k+s.y*c);
  gl_Position=vec4(s.x/uScreen.z*2.-1.,1.-s.y/uScreen.w*2.,0.,1.);
}`;
export const BITS_FRAG = `#version 300 es
precision highp float;
in vec2 vP;in vec4 vCol;in float vKind;out vec4 o;
void main(){
  float r=length(vP),a;
  if(vKind<.5)a=exp(-r*r*5.)*(1.-smoothstep(.8,1.,r));
  else if(vKind<1.5){vec2 q=abs(vP);a=(exp(-q.y*26.)*exp(-q.x*3.6)+exp(-q.x*26.)*exp(-q.y*3.6))*(1.-smoothstep(.7,1.,r))+exp(-r*r*40.);}
  else if(vKind<2.5)a=(1.-smoothstep(.0,1.,abs(vP.y)))*smoothstep(-1.,.9,vP.x)*(1.-smoothstep(.9,1.,vP.x));
  else if(vKind<3.5){a=1.-smoothstep(.72,.95,r);vec3 c=vCol.rgb*(.55+.9*(1.-smoothstep(.1,.5,length(vP+vec2(.25,.3)))));o=vec4(c*a*vCol.a,a*vCol.a);return;}
  else if(vKind<4.5)a=exp(-pow((r-.8)*9.,2.));
  else if(vKind<5.5){a=1.-smoothstep(.2,1.,r);o=vec4(0.,0.,0.,a*vCol.a);return;}
  else { // a loose sheet, ruled where it is large enough for lines
    vec2 px=max(fwidth(vP),1e-4),e=1.-smoothstep(1.-px*1.5,vec2(1.),abs(vP));a=vCol.a*e.x*e.y;
    float w=px.y*3.5,line=(1.-smoothstep(.12,.12+w,abs(fract(vP.y*3.5)-.5)))*step(abs(vP.x),.75)*(1.-smoothstep(.1,.3,w));
    vec3 c=vCol.rgb*(.8+.2*vP.y)*(1.-.45*line);o=vec4(c*a,a);return;
  }
  o=vec4(vCol.rgb*a*vCol.a,0.);
}`;

/** The name. The letters are the card's own, kept as distances so they stay sharp this big. */
export const NAME_VERT = `#version 300 es
precision highp float;
in vec2 aUv;in vec4 aPos;in vec4 aBox;in vec4 aAt;in vec4 aLook; // box: art x,y,w,h  at: css x,y (centre), css per art px, roll  look: side 0..1, alpha, heat, printed
out vec2 vArt;out vec4 vLook;out vec3 vRow;uniform vec4 uScreen; // aPos: which letter, top and height of its line, how thin it is seen
void main(){
  vArt=aBox.xy+aUv*aBox.zw;vLook=aLook;vRow=aPos.xyz;
  vec2 s=(aUv-.5)*aBox.zw*aAt.z*vec2(1.-max(aPos.w,0.),1.+min(aPos.w,0.));float c=cos(aAt.w),k=sin(aAt.w);
  s=aAt.xy+vec2(s.x*c-s.y*k,s.x*k+s.y*c);
  gl_Position=vec4(s.x/uScreen.z*2.-1.,1.-s.y/uScreen.w*2.,0.,1.);
}`;
export const NAME_FRAG = `#version 300 es
precision highp float;
in vec2 vArt;in vec4 vLook;in vec3 vRow;out vec4 o;
uniform sampler2D uName,uTex;uniform vec4 uNameRect;uniform float uGleam,uInk,uFine;uniform vec4 uFace;uniform vec2 uTilt,uHalf;uniform vec3 uAccent,uColors[2];uniform ivec3 uKinds; // uKinds: what the first line and the last are made of, and how many letters are in the first
float far(vec2 a){return (texture(uName,(a-uNameRect.xy)/uNameRect.zw).r-.502)*16.06;}
float grit(vec2 p){vec3 q=fract(vec3(p.xyx)*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
float cloud(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(grit(i),grit(i+vec2(1.,0.)),f.x),mix(grit(i+vec2(0.,1.)),grit(i+vec2(1.,1.)),f.x),f.y);}
/** Letters made of something else than steel, by k: 1 neon, 2 print, 3 gold, 4 ice, 5 chalk, 6 embers, 7 lamps, 8 wood. */
vec4 made(int k,vec3 of,float d,float y,float up,float bevel,float line,vec3 print,float heat){
  float e=d/(vRow.z*.034),shine=exp(-line*line*900.);vec2 p=vArt/vRow.z;
  if(k==1){float tube=exp(-(e-1.)*(e-1.)*1.5);return vec4(of*(.07+tube*1.35)+vec3(tube*tube*.75),.55+.45*tube);}
  if(k==2)return vec4(mix(of,print,smoothstep(.22,.5,max(print.r,max(print.g,print.b))))*(.94+.14*(1.-y))+vec3(shine*.5),1.); // what is printed dark is painted instead
  if(k==3){vec3 g=mix(vec3(.36,.19,.03),vec3(1.,.86,.42),smoothstep(.12,.66,up));g=mix(g,vec3(.22,.10,.01),smoothstep(.12,.0,abs(up-.30))*.6);return vec4(g*mix(vec3(1.),of,.35)+vec3(1.,.95,.8)*(shine*.9+bevel*.12),1.);}
  if(k==4){float crack=smoothstep(.06,.0,abs(cloud(p*7.)-.5));vec3 g=mix(of*.28,of*.95+.1,smoothstep(.1,.9,up));return vec4(g+vec3(.8,.95,1.)*(bevel*.55+crack*.22+shine*.8),.78+.22*bevel);}
  if(k==5){float n=cloud(p*46.)*.6+cloud(p*vec2(19.,60.))*.55;return vec4(of*(.82+.25*n),smoothstep(.26,.5,n)*smoothstep(-.2,.9,e));}
  if(k==6){float n=cloud(p*9.+vec2(0.,-uGleam*1.6)),core=smoothstep(.2,2.2,e);return vec4(mix(of*1.25,vec3(.10,.035,.02),core*smoothstep(.30,.72,n))+vec3(1.,.7,.3)*(1.-core)*.35+of*heat,1.);}
  if(k==7){vec2 g=fract(p*17.)-.5;float dot_=1.-smoothstep(.34,.48,length(g));return vec4(of*(.34+.95*dot_)+vec3(.55)*dot_*exp(-dot(g,g)*30.),1.);}
  float ring=cloud(vec2(p.x*3.,p.y*26.)+cloud(p*4.)*2.);return vec4(of*mix(.55,1.15,ring)*(.72+.5*up)+vec3(1.,.85,.6)*bevel*.16,1.);
}
void main(){
  // slanted letters reach into each other's boxes; each shows only its own part
  ivec2 cell=ivec2((vArt-uNameRect.xy)/uNameRect.zw*vec2(textureSize(uName,0)));
  if(abs(texelFetch(uName,cell,0).g*255.-vRow.x*10.-5.)>4.)discard;
  float d=far(vArt),px=max(fwidth(d),.02);
  float fill=smoothstep(-px*.7,px*.7,d),edge=smoothstep(-px*.7,px*.7,d+2.5);
  if(vLook.x>.0){ // the sides, going back into the dark
    float a=edge*vLook.y;o=vec4(mix(uAccent*.52,uAccent*.05,vLook.x)*a,a);return;
  }
  vec2 e=vec2(.8/uFine,0.);vec2 g=vec2(far(vArt+e.xy)-far(vArt-e.xy),far(vArt+e.yx)-far(vArt-e.yx))/1.6;
  float bevel=1.-smoothstep(.2,1.9,d);
  vec2 n=-g*bevel*.95;
  float y=(vArt.y-vRow.y)/vRow.z;
  vec3 print=texture(uTex,vArt/(uHalf*2.)).rgb;
  float top=max(print.r,max(print.g,print.b)),grit=mix(dot(print,vec3(.33))/.76,top/.86,uInk);
  // brushed steel under stadium light: bright sky, dark horizon, warm ground
  float up=clamp(.5-n.y*.75+(.5-y)*.5+uTilt.y,0.,1.);
  vec3 metal=mix(vec3(.30,.34,.36),vec3(.93,.95,.94),smoothstep(.18,.62,up));
  metal=mix(metal,vec3(.16,.2,.22),smoothstep(.10,.0,abs(up-.30))*.55);
  metal+=vec3(1.,.72,.4)*max(0.,n.x)*.45+vec3(.45,.95,1.)*max(0.,-n.x)*.4;
  float line=vArt.x*.0032+vArt.y*.0012-uGleam;metal+=vec3(1.)*exp(-line*line*900.)*.85;
  metal*=uFace.a>.5?uFace.rgb*(.9+.2*(1.-top)):mix(1.,clamp(grit,.5,1.15),.62)*mix(vec3(1.),print/max(top,.2),uInk);
  float whole=1.;
  int row=vRow.x>float(uKinds.z)-.5?1:0,kind=row==1?uKinds.y:uKinds.x;
  if(kind>0){vec4 m=made(kind,uColors[row],d,y,up,bevel,line,print,vLook.z);metal=m.rgb;whole=mix(m.a,1.,vLook.w);}
  metal+=vec3(1.,.8,.5)*vLook.z*1.4;
  vec3 ring=mix(vec3(.0,.015,.02),uAccent,smoothstep(-1.1,-1.5,d)*smoothstep(-2.5,-2.,d));
  vec3 c=mix(ring,mix(metal,print,vLook.w),fill);
  float a=edge*vLook.y*whole;o=vec4(c*a,a);
}`;
