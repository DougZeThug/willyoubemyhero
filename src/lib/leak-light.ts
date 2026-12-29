// Light escaping from behind a face-down card: a canvas that sits under the card
// and glows past its edges. reveal-ladder.ts decides the steps; this draws them.
//
// Import this module dynamically, for card-light.ts's reason.

import { oklchToHex } from "./color";
import { mountQuad } from "./gl-quad";
import { LEAK_REACH } from "./reveal-ladder";

const VERT = `#version 300 es
layout(location=0) in vec2 aAt;out vec2 vAt;
void main(){vAt=aAt;gl_Position=vec4(aAt,0.,1.);}`;

const FRAG = `#version 300 es
precision highp float;
in vec2 vAt;
uniform vec2 uHalf;     // half the canvas, in card widths
uniform float uTime;
uniform float uStep;    // how far up the ladder, 0..5, eased
uniform float uKick;    // 1 as a step lands, falling to 0
uniform float uBurst;   // 1 as the card turns, falling to 0
uniform float uLit;     // the whole thing, 0..1
uniform float uDoor;    // how solid the space the card leaves is
uniform vec3 uColour;
out vec4 frag;
float hash(float n){return fract(sin(n*91.345)*47453.5453);}
float wander(float x){float i=floor(x),f=fract(x);f=f*f*(3.-2.*f);return mix(hash(i),hash(i+1.),f);}
/** Noise round a circle, so the beams have no seam where the angle wraps. */
float swirl(float a,float n,float t){
  float x=(a/6.28318+.5)*n;
  float i=floor(x),f=fract(x);f=f*f*(3.-2.*f);
  float h0=hash(mod(i,n)+n*7.),h1=hash(mod(i+1.,n)+n*7.);
  float w0=.5+.5*sin(t*(.6+h0)+h0*40.),w1=.5+.5*sin(t*(.6+h1)+h1*40.);
  return mix(w0,w1,f);
}
void main(){
  vec2 p=vAt*uHalf;
  vec2 q=abs(p)-vec2(.5,.7)+.045;
  float d=length(max(q,0.))+min(max(q.x,q.y),0.)-.045;
  float up=clamp(uStep/5.,0.,1.);
  float angle=atan(p.x,p.y*.8);
  // A thin hot line at the edge, then a halo that widens with each step.
  float line=exp(-max(d,0.)*70.)*(.7+.3*swirl(angle,9.,uTime*2.));
  float halo=exp(-max(d,0.)*mix(17.,5.2,up))*mix(.35,.8,up);
  // Beams from the second step. More, longer and sharper the higher it goes.
  float wide=swirl(angle,17.,uTime*.9),thin=swirl(angle+.2,53.,-uTime*.8);
  float comb=pow(wide,1.5)*.75+pow(thin,2.6)*mix(.2,.75,up)*(.35+wide);
  float reach=exp(-max(d,0.)*mix(9.,2.5,up)*(1.5-.7*wide));
  float beams=comb*reach*smoothstep(.15,.8,up)*1.05;
  // Each step throws a ring out from the card.
  float ring=exp(-pow((d-(1.-uKick)*.55)*13.,2.))*uKick*uKick*.75;
  float all=line*(.8+.9*uKick+uBurst)+halo*(1.+.7*uKick+1.6*uBurst)+beams*(1.+.5*uKick+1.4*uBurst)+ring;
  // The top step breaks into every colour, along the beams only.
  vec3 hue=.55+.45*cos(6.28318*(angle/6.28318*3.+uTime*.12+vec3(0.,.33,.67)));
  vec3 beam=mix(uColour,hue*1.15,smoothstep(.82,1.,up)*.62);
  float share=beams/(all+.0001);
  vec3 c=mix(uColour,beam,clamp(share*1.6,0.,1.))*all;
  c+=vec3(1.)*(line*.75+halo*halo*.25)*(1.+uBurst);
  // Nothing may reach the edge of the canvas, or it shows as a box.
  vec2 rim=smoothstep(vec2(1.),vec2(.72),abs(vAt));
  c*=uLit*rim.x*rim.y;
  c=c/(1.+max(max(c.r,c.g),c.b)*.35)*1.15;
  float a=clamp(max(max(c.r,c.g),c.b),0.,1.)*.35;
  // Where the card stands: hidden until it turns, and then a doorway. Bright round the
  // frame and deeper in the middle, but lit all the way in, or the card turns in front of a
  // black hole. Solid, so the deck waiting behind stays out of it.
  float door=smoothstep(.004,-.004,d);
  // The colours of the light are pale ones, and pale and dark is grey: hence the power.
  vec3 deep=pow(uColour,vec3(2.6))*(.3+.5*exp(min(d,0.)*5.5))+c*exp(min(d,0.)*15.);
  frag=mix(vec4(c,a),vec4(deep*max(uLit,.45)*uDoor,uDoor),door);
}`;

export type LeakLight = {
  /** The light has reached this step, counted from 1, in this colour. */
  climb: (step: number, colour: string) => void;
  /** The card is turning, and takes `turnS` seconds over it: flare once and go out. */
  release: (turnS: number) => void;
  /** Its card has left the stand: out at once, before the next one is there to be lit by it. */
  out: () => void;
  frame: (dt: number) => void;
  readonly dark: boolean;
  stop: () => void;
};

function rgb(css: string): [number, number, number] {
  const n = parseInt(oklchToHex(css).slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

export function createLeakLight(canvas: HTMLCanvasElement): LeakLight | null {
  const quad = mountQuad(canvas, VERT, FRAG);
  if (!quad) return null;
  const { gl, uniform } = quad;
  const half: [number, number] = [0.5 + LEAK_REACH, 0.7 + LEAK_REACH];
  let time = 0;
  let step = 0;
  let toStep = 0;
  let kick = 0;
  let burst = 0;
  let lit = 0;
  let released = false;
  /** How fast the light goes, once it is going. */
  let fade = 3.4;
  let door = 0;
  /** How long the space behind the card still has to stay solid, once it is turning. */
  let doorFor = 0;
  let colour: [number, number, number] = [1, 1, 1];
  let toColour = colour;

  return {
    climb(next, css) {
      // A new card, which starts in the dark whatever the last one left alight.
      if (toStep === 0 || released) {
        step = 0;
        lit = 0;
        burst = 0;
        door = 0;
        colour = rgb(css);
      }
      toStep = next;
      toColour = rgb(css);
      kick = 1;
      released = false;
    },
    release(turnS) {
      if (released) return;
      released = true;
      burst = 1;
      doorFor = turnS;
      fade = 3.4;
    },
    out() {
      released = true;
      burst = 0;
      doorFor = 0;
      fade = 16;
    },
    get dark() {
      return released && lit < 0.01 && door < 0.01;
    },
    frame(dt) {
      time += dt;
      const fast = 1 - Math.exp(-dt * 16);
      step += (toStep - step) * fast;
      colour = colour.map((c, i) => c + ((toColour[i] ?? c) - c) * fast) as typeof colour;
      kick *= Math.exp(-dt * 5.2);
      burst *= Math.exp(-dt * 4.2);
      lit +=
        ((released ? 0 : toStep > 0 ? 1 : 0) - lit) * (1 - Math.exp(-dt * (released ? fade : 12)));
      if (released) doorFor -= dt;
      const solid = toStep > 0 && (!released || doorFor > 0);
      door = Math.min(1, Math.max(0, door + (solid ? dt : -dt) * 9));
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.uniform2f(uniform("uHalf"), half[0], half[1]);
      gl.uniform1f(uniform("uTime"), time);
      gl.uniform1f(uniform("uStep"), step);
      gl.uniform1f(uniform("uKick"), kick);
      gl.uniform1f(uniform("uBurst"), burst);
      gl.uniform1f(uniform("uLit"), lit);
      gl.uniform1f(uniform("uDoor"), door);
      gl.uniform3f(uniform("uColour"), ...colour);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    },
    stop: quad.stop,
  };
}
