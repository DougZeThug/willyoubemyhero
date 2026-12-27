// What foil looks like: printed on one side, bare silver on the other, and mostly
// a mirror. Drawn over the page by foil-pack.ts.

export const FOIL_VERT = `#version 300 es
layout(location=0) in vec3 aAt;
layout(location=1) in vec3 aOut;
layout(location=2) in vec2 aUv;
uniform vec4 uPlace;   // the pack's middle and width, and the camera's distance, in px and pack widths
uniform vec2 uPage;
uniform float uRoll;     // the pack leaning on the table, in radians
uniform float uSide;
out vec3 vAt; out vec3 vOut; out vec2 vUv;
void main(){
  mat2 lean=mat2(cos(uRoll),sin(uRoll),-sin(uRoll),cos(uRoll));
  vAt=vec3(lean*aAt.xy,aAt.z);vOut=vec3(lean*aOut.xy,aOut.z);vUv=aUv;
  float w=max(.15,(uPlace.w-vAt.z)/uPlace.w);
  vec2 mid=vec2(uPlace.x/uPage.x*2.-1.,1.-uPlace.y/uPage.y*2.);
  // The two sheets are welded at the ends, so there they are the same distance away. The
  // front one wins, or the silver inside of the back one shows through the gold.
  gl_Position=vec4(mid*w+vAt.xy*uPlace.z*2./uPage,(-vAt.z*.3-uSide*.0008)*w,w);
}`;

export const FOIL_FRAG = `#version 300 es
precision highp float;
in vec3 vAt; in vec3 vOut; in vec2 vUv;
uniform sampler2D uArt;
uniform sampler2D uCreases;   // rg: fine wrinkles. ba: the flat facets of crushed foil.
uniform vec4 uPlace;
uniform vec2 uLean;       // where the light has moved to
uniform float uStrip;     // 1 on the strip, 0 on the body
uniform float uFront;     // how far the tear has got
uniform float uCut;       // the tear line, down the pack
uniform float uSeed;
uniform float uCrush;
uniform float uGlow;      // light inside the pack
uniform float uSide;      // 1 on the front sheet, -1 on the back one
uniform vec4 uCards[4];   // cards standing in front of the back sheet: middle, cos and sin
uniform vec2 uCardHalf;
uniform float uCardCount;
uniform vec2 uPage;
uniform float uDpr;
out vec4 frag;

float hash(float n){return fract(sin(n*127.1+uSeed)*43758.5453);}
float wander(float x){float i=floor(x),f=fract(x);f=f*f*(3.-2.*f);return mix(hash(i),hash(i+1.),f);}
/** The ragged line. The strip and the body both read it, so together they are whole. */
float edgeAt(float u){
  return uCut+(wander(u*9.)-.5)*.018+(wander(u*31.+7.)-.5)*.011+(wander(u*120.+3.)-.5)*.0045;
}
float box(vec2 p,vec2 c,vec2 h,float s){
  vec2 d=smoothstep(h+s,h-s,abs(p-c));return d.x*d.y;
}
/** The room the foil reflects: dark, with one big soft light, a tall violet strip and a low cyan one. */
vec3 room(vec3 r,float blur){
  vec2 p=r.xy+uLean;
  vec3 c=mix(vec3(.015,.02,.04),vec3(.17,.2,.28),smoothstep(-.5,1.,p.y));
  c+=vec3(1.7,1.62,1.5)*box(p,vec2(-.34,.5),vec2(.3,.15),.05+blur);
  c+=vec3(1.,.85,1.35)*box(p,vec2(.5,.12),vec2(.06,.55),.04+blur);
  c+=vec3(.12,.55,.65)*box(p,vec2(-.1,-.62),vec2(.6,.07),.08+blur);
  return c;
}
void main(){
  float edge=edgeAt(vUv.x);
  float torn=smoothstep(uFront-.02,uFront-.05,vUv.x);
  float px=fwidth(vUv.y)+1e-5;
  // Whole foil overlaps itself a little, so no hairline shows where nothing has torn yet.
  float past=uStrip>.5?edge-vUv.y:vUv.y-edge+(1.-torn)*.012;
  float cover=clamp(past/px+.5,0.,1.);
  // The print carries its own outline: pinked ends, and sides that are not quite straight.
  // The back sheet is the same packet, so it stops in the same places.
  cover*=smoothstep(.35,.75,texture(uArt,vUv).a);
  if(cover<.02)discard;

  vec3 look=normalize(vec3(0.,0.,uPlace.w)-vAt);
  vec3 up=normalize(vOut);
  bool printed=dot(up,look)>0.;
  if(!printed)up=-up;
  vec3 across=normalize(cross(vec3(0.,1.,0.),up)+vec3(1e-4,0.,0.));
  vec3 along=cross(up,across);

  vec4 crease=texture(uCreases,vUv*vec2(1.,1.5)*1.3)*2.-1.;
  vec4 fine=texture(uCreases,vUv*vec2(2.3,1.7)+.37)*2.-1.;
  vec4 facet=texture(uCreases,vUv*vec2(1.1,1.5)+vec2(.2,.6))*2.-1.;
  float crimp=max(smoothstep(.092,.084,vUv.y),smoothstep(.916,.924,vUv.y));
  float near=exp(-abs(vUv.y-uCut)*16.)*torn;
  // The print already has its own folds painted in, so at rest the foil adds only enough of
  // a wrinkle for the light to move across. Tearing and crushing are what crease it.
  vec2 bump=crease.rg*(.045+.22*near+.1*uCrush)+fine.rg*(.012+.04*uCrush);
  // Foil that has been ripped is puckered across the rip.
  bump.x+=(wander(vUv.x*46.)-.5)*near*.7;
  bump=mix(bump,vec2(sin(vUv.x*6.2832*62.)*.55,0.),crimp*.85);
  bump+=facet.ba*uCrush*.75;
  if(uStrip>.5)bump+=facet.ba*.16*torn;
  vec3 n=normalize(up+across*bump.x+along*bump.y);
  vec3 r=reflect(-look,n);
  float glance=pow(1.-max(dot(n,look),0.),4.);
  vec3 col;
  if(printed){
    vec3 art=uSide>0.?texture(uArt,vUv).rgb:vec3(.1,.08,.16);
    vec3 ink=art*art;
    vec3 soft=room(r,.35),sharp=room(r,.0);
    float lamp=.5+.5*max(dot(n,normalize(vec3(-.35+uLean.x,.6+uLean.y,.8))),0.);
    // Ink on metal: the reflection takes the colour of the print, and the varnish does not.
    col=ink*(.5+.62*lamp)+soft*mix(ink,vec3(.55),.03)*.9+sharp*mix(ink,vec3(.6),.18)*(.22+.6*glance);
    // The rainbow a foil throws only where it is already bright.
    float bright=max(max(sharp.r,sharp.g),sharp.b);
    vec3 hue=.5+.5*cos(6.2832*(dot(r.xy,vec2(1.3,.9))+vUv.y*.6+vec3(0.,.33,.67)));
    col+=hue*bright*mix(ink,vec3(.4),.2)*.16;
  }else{
    vec3 soft=room(r,.3),sharp=room(r,.02);
    col=vec3(.32,.34,.39)*(.35+soft*1.2)+sharp*.55;
    // Down inside, the pack is dark until the light comes up.
    float deep=uStrip>.5?0.:smoothstep(uCut-.01,uCut+.2,vUv.y);
    col*=1.-.8*deep*(1.-uCrush);
    col+=vec3(1.,.78,.42)*uGlow*(1.-uCrush)*(1.-uStrip)*(.55+.45*deep);
  }
  // Bare stock where the print has pulled away along the rip.
  float bare=smoothstep(.0085+.004*wander(vUv.x*70.+11.),.002,past)*torn;
  col=mix(col,vec3(.93,.94,.97)*(.55+.45*max(dot(n,look),0.)),bare*.85);
  if(uStrip<.5&&uSide>0.)col+=vec3(1.,.8,.45)*uGlow*torn*exp(-max(past,0.)*26.)*.7;
  // Rounded shoulders into the highlights, back to display space.
  col=col/(1.+max(max(col.r,col.g),col.b)*.32)*1.18;
  col=sqrt(clamp(col,0.,1.));

  // The back sheet stops where a card is standing in front of it.
  if(uSide<0.&&uStrip<.5){
    vec2 at=vec2(gl_FragCoord.x,uPage.y*uDpr-gl_FragCoord.y)/uDpr;
    for(int i=0;i<4;i++){
      if(float(i)>=uCardCount)break;
      vec2 d=at-uCards[i].xy;
      d=vec2(d.x*uCards[i].z+d.y*uCards[i].w,-d.x*uCards[i].w+d.y*uCards[i].z);
      vec2 q=abs(d)-uCardHalf+10.;
      if(length(max(q,0.))-10.<0.)discard;
    }
  }
  frag=vec4(col*cover,cover);
}`;

/** Light with no surface: what spills out of the mouth, and the bright point of the rip. */
export const GLOW_VERT = `#version 300 es
layout(location=0) in vec2 aAt;
uniform vec4 uPlace; uniform vec2 uPage;
out vec2 vAt;
void main(){
  vAt=aAt*vec2(1.5,1.6);
  vec2 px=uPlace.xy+vec2(vAt.x,-vAt.y)*uPlace.z;
  gl_Position=vec4(px.x/uPage.x*2.-1.,1.-px.y/uPage.y*2.,0.,1.);
}`;

export const GLOW_FRAG = `#version 300 es
precision highp float;
in vec2 vAt;
uniform float uGlow; uniform float uFront; uniform float uTime; uniform float uCut; uniform float uSpark;
out vec4 frag;
float hash(float n){return fract(sin(n*91.7)*43758.5453);}
float wander(float x){float i=floor(x),f=fract(x);f=f*f*(3.-2.*f);return mix(hash(i),hash(i+1.),f);}
void main(){
  float lip=(.5-uCut)*1.5;
  float y=vAt.y-lip;
  vec3 c=vec3(0.);
  // Beams fan out from a point below the lip, so they lean apart as they rise.
  vec2 from=vAt-vec2(0.,lip-.55);
  float lean=atan(from.x,from.y);
  float beams=.35+.65*pow(wander(lean*11.+uTime*.5)*wander(lean*23.-uTime*.35+9.),.8)*1.7;
  float open=smoothstep(.56,.4,abs(vAt.x-from.y*0.));
  float rise=smoothstep(-.02,.03,y)*exp(-max(y,0.)*2.6);
  c+=vec3(1.,.8,.5)*uGlow*beams*rise*smoothstep(.62,.18,abs(lean))*.62;
  c+=vec3(1.,.9,.68)*uGlow*open*exp(-abs(y)*24.)*.7;
  vec2 d=vAt-vec2(uFront-.5,lip);
  c+=vec3(1.,.93,.74)*uSpark*(exp(-dot(d,d)*900.)*.9+exp(-dot(d,d)*90.)*.3);
  frag=vec4(c,0.);
}`;
