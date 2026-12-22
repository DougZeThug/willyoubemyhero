// The light that falls on a full-size card, as GLSL. See card-light.ts for what
// drives it.
//
// The output is laid over the untouched <img>, premultiplied: rgb is light added,
// alpha is how much of the artwork is covered or shaded. The numbers were settled
// by eye against real card art, so retune them against rendered cards and never
// by reading.

export const VERT = `#version 300 es
in vec2 aPos;out vec2 vUv;
void main(){vUv=vec2(aPos.x*.5+.5,.5-aPos.y*.5);gl_Position=vec4(aPos,0.,1.);}`;

export const FRAG = `#version 300 es
precision highp float;
in vec2 vUv;out vec4 outColor;
uniform sampler2D uArt;
uniform vec4 uCover;      // scale.xy, offset.xy: the same crop object-cover gives the <img>
uniform vec2 uTexel;      // one art texel, in art uv
uniform vec2 uTilt;       // -1..1, the lean of the card
uniform float uActive;    // 0 at rest, 1 in the hand
uniform float uStrength;  // the tier's foil strength
uniform float uSparkle;
uniform int uPattern;
uniform vec3 uFoilA,uFoilB;
uniform vec3 uMetalA,uMetalB,uMetalSpec;
uniform float uMetal;     // 0 = standard finish
uniform float uPlate;     // 1 when the art has a nameplate along the foot, 0 for free-form art

const float ASPECT=1.4;   // card height over width

float hash(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
float lumaOf(vec3 c){return dot(c,vec3(.299,.587,.114));}
float lum(vec2 uv,float lod){return lumaOf(textureLod(uArt,uv,lod).rgb);}
mat2 rot(float a){float c=cos(a),s=sin(a);return mat2(c,-s,s,c);}

// Slope of the printed surface. Bright ink stands proud of dark ink.
vec2 slope(vec2 uv,float lod){
  vec2 e=uTexel*exp2(lod)*.75;
  return vec2(lum(uv+vec2(e.x,0.),lod)-lum(uv-vec2(e.x,0.),lod),
              lum(uv+vec2(0.,e.y),lod)-lum(uv-vec2(0.,e.y),lod));
}
// The room the card is held in: a big window, a strip light, a dim floor.
float room(vec3 r){
  vec2 q=r.xy/max(r.z,.2);
  vec2 w=rot(.42)*(q-vec2(-.28,-.55));
  float window=smoothstep(.34,.12,abs(w.x))*smoothstep(.75,.35,abs(w.y));
  window*=.72+.28*smoothstep(.0,.035,abs(w.x+.03));
  float strip=smoothstep(.10,.02,abs((rot(.42)*(q-vec2(.62,.25))).x));
  return window+strip*.55;
}
// Voronoi: cell id in xy, distance to the cell border in z.
vec3 shards(vec2 p){
  vec2 n=floor(p),f=fract(p);float d1=9.,d2=9.;vec2 id=vec2(0.);
  for(int j=-1;j<=1;j++)for(int i=-1;i<=1;i++){
    vec2 g=vec2(i,j);vec2 o=vec2(hash(n+g),hash(n+g+17.3));
    float d=length(g+o-f);
    if(d<d1){d2=d1;d1=d;id=n+g;}else if(d<d2)d2=d;
  }
  return vec3(id,d2-d1);
}
vec3 spectrum(float t){return .5+.5*cos(6.28318*(t+vec3(0.,.33,.67)));}
vec3 foilHue(float t,float rainbow){
  vec3 two=mix(uFoilA,uFoilB,.5+.5*sin(6.28318*t));
  return mix(two,spectrum(t)*1.1,rainbow);
}
float glints(vec2 p,float scale,vec2 h){
  vec2 q=p*scale,c=floor(q),f=fract(q)-.5;
  float r=hash(c+3.1);if(r<.72)return 0.;
  vec2 o=(vec2(hash(c+1.7),hash(c+9.2))-.5)*.6;
  vec2 facing=(vec2(hash(c+5.5),hash(c+7.9))-.5)*2.4;
  float lit=smoothstep(.42,.0,length(facing-h));
  vec2 d=f-o;float dist=length(d);
  float star=max(0.,1.-abs(d.x*d.y)*900.)*smoothstep(.34,.0,dist);
  return lit*(smoothstep(.09,.0,dist)+star*.55);
}
void main(){
  vec2 uv=vUv*uCover.xy+uCover.zw;
  vec2 p=(vUv-.5)*vec2(1.,ASPECT);
  vec3 art=texture(uArt,uv).rgb;
  float l=lumaOf(art);
  float broad=lum(uv,4.);

  // Relief at two scales: a crisp lip on lettering, a soft swell on big shapes.
  vec2 fine=slope(uv,1.3),soft=slope(uv,2.8);
  vec2 grad=fine*.9+soft*1.25;
  // Reflections use a smoother surface than the emboss. The art has 256 levels, so its
  // fine slope moves in steps, and a hard-edged reflection traces each step as a hairline.
  vec2 swell=slope(uv,2.4)*.5+slope(uv,3.3)*.6;
  vec3 N=normalize(vec3(-swell*.8,1.));
  float edge=clamp(length(grad)*1.6,0.,1.);

  // Camera close to the card, so every point sees the room at its own angle.
  vec3 V=normalize(vec3(-p.x*.55,-p.y*.55,1.7));
  vec3 lean=vec3(uTilt.x*.62,uTilt.y*.62,0.);
  vec3 R=reflect(-V,N)+lean;
  vec3 flatR=reflect(-V,vec3(0.,0.,1.))+lean;
  // Where the light is, in card space.
  vec2 lamp=vec2(-.18,-.42)+uTilt*vec2(.75,.95);
  float toLamp=length(p-lamp);
  float pool=exp(-toLamp*toLamp*2.6);
  float live=mix(.42,1.,uActive);

  vec3 add=vec3(0.);float cover=0.;

  // ---- 1. Emboss: lit lip, shaded lip.
  vec2 L=normalize(lamp-p+vec2(.0001))*min(1.,toLamp*2.+.35);
  float lip=dot(-grad,-L)*-1.;
  float hi=max(0.,lip),lo=max(0.,-lip);
  // The plate is where the lettering is big enough to press; over the picture the
  // same relief pits a face, so it drops to a hint there.
  float plate=smoothstep(.765,.79,vUv.y)*uPlate;
  float reliefAmt=(.5+.5*pool)*live*mix(.42,1.,plate)*(uPattern==4?.6:1.);
  vec3 lipTint=mix(vec3(1.),uMetalSpec,uMetal);
  add+=lipTint*pow(hi,1.15)*reliefAmt*.85*(1.+uMetal*.5);
  cover+=pow(lo,1.1)*reliefAmt*.95;

  // ---- 2. Foil under the ink: visible where ink is light, gone in the blacks.
  float floorInk=uPattern==1||uPattern==5?.36:.13; // the loud foils show in the blacks too
  float ink=mix(floorInk,1.,smoothstep(.08,.62,l))*(1.-.45*smoothstep(.75,.95,broad));
  vec2 h=flatR.xy*1.15-grad*.35;
  vec2 deep=p+uTilt*.035;               // the foil sits below the surface
  float band=0.,rainbow=.25,t=0.;
  if(uPattern==0){                      // refractor
    float s=dot(deep,normalize(vec2(.42,.9)));
    t=s*1.7+dot(h,vec2(.9,1.1));
    band=pow(.5+.5*sin(6.28318*(t*1.15)),2.2);rainbow=.45;
  }else if(uPattern==1){                // prismatic: shattered glass
    vec3 c=shards(deep*5.5);
    vec2 face=(vec2(hash(c.xy),hash(c.xy+4.7))-.5)*1.7;
    float k=1.-smoothstep(.05,1.05,length(face-h*.9));k*=k*1.35+.45;
    t=hash(c.xy+2.2)+dot(h,face)*1.6+dot(deep,vec2(.9,.6));
    band=k*(.55+.45*smoothstep(0.,.08,c.z))+(1.-smoothstep(0.,.03,c.z))*.35*pool;
    rainbow=.6;
  }else if(uPattern==2){                // scanline
    float line=.5+.5*sin(deep.y*430.);
    t=deep.y*1.1+h.y*1.3+h.x*.4;
    band=pow(.5+.5*sin(6.28318*t),3.)*(.45+.55*line);rainbow=.2;
  }else if(uPattern==3){                // hazard
    float s=dot(deep,normalize(vec2(1.,1.)))*5.5;
    float stripe=smoothstep(.42,.5,abs(fract(s)-.5)*1.+.23);
    t=s*.5;float sweep=pow(.5+.5*sin(6.28318*(dot(p,vec2(.4,.5))+dot(h,vec2(.8,.9)))),2.);
    band=stripe*sweep;rainbow=0.;
  }else if(uPattern==4){                // matte: a satin sheen and nothing else
    t=dot(p,vec2(.3,.5));
    band=pow(.5+.5*sin(6.28318*(dot(p,vec2(.35,.55))+dot(h,vec2(.5,.7)))),3.)*.5;rainbow=0.;
  }else if(uPattern==5){                // rosette
    vec2 d=p-lamp*.8;float a=atan(d.y,d.x);
    t=a/6.28318*3.+length(d)*.9+uTilt.x*.6;
    band=pow(.5+.5*sin(a*14.+uTilt.x*5.),2.)*exp(-dot(d,d)*1.1)*1.2;rainbow=.7;
  }
  float where=mix(.4,1.,pool)*mix(1.,.45,plate);
  add+=foilHue(t,rainbow)*band*ink*where*uStrength*live*1.05*(1.-.4*l);

  // ---- 3. Finish: light lettering is stamped in the metal.
  if(uMetal>0.){
    // The brightest channel, not luma: names are printed in cream, yellow and
    // mint, and a coloured name has to take the metal as completely as a white one.
    float ink=max(art.r,max(art.g,art.b));
    // A bright area wider than a letter is paper, not lettering, and stays paper.
    float stamp=smoothstep(.38,.54,ink)*plate*(1.-smoothstep(.66,.8,lum(uv,5.)));
    float m=.4+.36*sin(p.x*3.4+p.y*7.+uTilt.x*3.2+uTilt.y*2.4+dot(swell,vec2(1.5,2.5)))
      +dot(swell,-L)*-1.3+room(flatR)*.4;
    vec3 metal=mix(uMetalB*.62,uMetalA,smoothstep(.05,.62,m));
    metal=mix(metal,uMetalSpec,smoothstep(.68,1.15,m));
    metal*=.55+.6*smoothstep(.2,.8,l); // small print on a coloured tab stays readable in metal
    float k=stamp*uMetal*(uPattern==4?.6:.92);
    add=add*(1.-k*.55)+metal*k;cover=max(cover*(1.-k),k);
  }

  // ---- 4. Clear coat: the room, reflected off the gloss.
  float coat=room(R)*.35+room(flatR)*.65;
  float fres=.05+.5*pow(1.-max(0.,flatR.z/length(flatR)),2.5);
  float gloss=uStrength*(uPattern==4?.8:1.);
  add+=vec3(.96,.98,1.)*coat*(.13+fres*.25)*live*gloss*(1.-edge*.4);
  add+=vec3(1.)*pool*.045*uActive*gloss;

  // ---- 5. Glints, floating at two depths.
  if(uSparkle>0.){
    float g=glints(p+uTilt*.05,26.,h*1.3)+glints(p-uTilt*.03+3.7,41.,h*1.3)*.7;
    add+=mix(vec3(1.),uFoilA,.25)*g*uSparkle*mix(.12,1.,uActive)*mix(.45,1.,ink);
  }

  cover=clamp(cover,0.,.92);
  outColor=vec4(max(add,0.),cover);
}`;
