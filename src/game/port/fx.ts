// @ts-nocheck
// Effects. Ported 1:1 from the original.
// See README.md in this folder for conventions.
//
// Contents: the waterfall sheets, mist and the rainbow · chimney smoke · the particle system
// (petals, leaves, spray, mist, sparks) and its emitters · wing-tip trails · the water-level
// lookup · FlightFx, which drives all of it from the flight state.
import * as THREE from 'three';
import {
  GLSL_BASE,
  GLSL_LIGHTING,
  GLSL_POST,
  clamp,
  mulberry32,
  sharedUniforms,
  smoothstep,
  withShared,
} from './core';
import { TERRACE_STEP, U_MIN, bankAngle, pathPitch, pathPoint, pathTangent, pathYaw } from './course';
import {
  LAKE,
  WATERFALL,
  riceElevation,
  riceMask,
  riverNorthDist,
  terrainHeight,
  villageMeadow,
} from './terrain';

/**
 * Waterfall fragment shader: scrolling brush strokes stretched along the fall (vF.y = distance
 * down, vF.x = across), soft side edges, white crests and a soft top and bottom. uL < 0.5 is the
 * opaque core sheet, otherwise a streaked translucent layer.
 */
const WATERFALL_FRAGMENT = `${GLSL_LIGHTING}varying vec3 vW,vN;varying vec3 vF;uniform float uL;void main(){vec3 V=normalize(uCam-vW),n=normalize(vN);if(n.x<0.)n=-n;float t=uTime,x=vF.x,s=vF.y;float y=s*(.4+.6*s)*1.0;float a=texture(tBrush,vec2(s*.62-t*.34,x*.060+uL*.37)).g,b=texture(tBrush,vec2(s*1.15-t*.52,x*.15+uL*.2)).r,w=texture(tN,vec2(x*.045+uL*.2,s*.22-t*.16)).r,f=texture(tN,vec2(x*.13,s*.55-t*.50)).b;
 float th=.44+(w-.5)*2.1+(a-.5)*1.5+(b-.5)*.95;float ed=min(vF.z,1.-vF.z);float cut=smoothstep(0.,.16,ed+(w-.5)*.30+(b-.5)*.10)*smoothstep(-.02,.04,s)*smoothstep(1.,.94,s);float al=cut*(uL<.5?1.:smoothstep(.30,.62,th+.15*s));if(al<.02)discard;
 vec3 c=mix(vec3(.13,.40,.60),vec3(.36,.70,.84),smoothstep(.05,.42,th));c=mix(c,vec3(.62,.82,.90),smoothstep(.38,.60,th));c=mix(c,vec3(.98),smoothstep(.62,.92,th+f*.2));c=mix(c,vec3(.92,.97,1.),smoothstep(.10,.0,s)*.4+smoothstep(.78,1.10,s+f*.2)*.7);c*=vec3(.60,.66,.74);
 n=normalize(n+vec3(0.,0.,(w-.5)*2.4+(a-.5)*1.2));float vis=sunVis(vW+vec3(1.,0.,0.),vec3(1.,0.,0.));vis=mix(.35,1.,vis);vec3 o=paint(c,n,vis,1.);gl_FragColor=vec4(air(o,vW),al*(uL<.5?1.:.92));}`;

/**
 * One falling sheet: a ribbon that follows the cliff profile from the top (y = e) down to the
 * plunge pool (y = n) at z = i, `halfWidth` wide, pushed outward by `offset` so the layers stack.
 * Returns a geometry with position, normal and aF = [z, distance down 0..1, across 0..1].
 */
function waterfallGeometry(i, t, e, n, s, r) {
  let c = [],
    l = [],
    h = [],
    u = [],
    d = mulberry32(r);
  for (let v = 0; v <= 22; v++) {
    let m = v / 22,
      p = i + (m - 0.5) * 2 * t,
      x = 0.55 * Math.sin(m * 19 + r) + 0.4 * Math.sin(m * 43 + r * 2),
      _ = -60,
      y = null,
      S = [];
    for (let E = 0; E <= 46; E++) {
      let w = E / 46,
        A = e + 0.5 - (e + 0.5 - n) * w * (0.35 + 0.65 * w),
        M = -70;
      for (let C = -66; C < 4; C += 1) terrainHeight(C, p) >= A - 0.4 && (M = C);
      E === 0 && (M = Math.max(M, -50));
      let b = _ + (E ? 0.2 * Math.sqrt(w + 0.02) : 0);
      ((_ = Math.max(M + 1.1, E ? b : M - 1)), S.push([_ + s * Math.sqrt(w) + x * clamp(w * 3), A, w]));
    }
    y = S;
    for (let [E, w, A] of y) (c.push(E, w, p + (m - 0.5) * 2.5 * A), l.push(p, A, m));
  }
  let f = 47;
  for (let v = 0; v < 22; v++)
    for (let m = 0; m < 46; m++) {
      let p = v * f + m;
      u.push(p, p + 1, p + f, p + f, p + 1, p + f + 1);
    }
  let g = new THREE.BufferGeometry();
  return (
    g.setAttribute('position', new THREE.Float32BufferAttribute(c, 3)),
    g.setAttribute('aF', new THREE.Float32BufferAttribute(l, 3)),
    g.setIndex(u),
    g.computeVertexNormals(),
    g
  );
}

/** Billboard sprite vertex shader: each sprite loops a life cycle from uTime (rise, drift with the wind, grow, fade); uKind 0 = mist, 1 = smoke. */
const SPRITE_VERTEX = `${GLSL_BASE}attribute vec4 iA,iB;varying vec2 vQ;varying vec3 vW;varying vec4 vI;varying float vAl;uniform float uKind;
 void main(){vec2 q=position.xy;float life=fract(uTime*iB.x+iB.y);vec3 p=iA.xyz;float sz=iA.w;float g=gust(p.xz);vec2 wd=vec2(.83,.55);
  if(uKind<.5){sz*=.55+.75*life;p.y+=life*iB.z;p.xz+=wd*life*(2.+3.*g)+vec2(sin(iB.y*40.+uTime*.3),cos(iB.y*50.+uTime*.27))*1.6;vAl=sin(life*3.1416)*iB.w;}
  else{sz*=.35+1.5*pow(life,.8);p.y+=12.*pow(life,.75);p.xz+=wd*life*life*(9.+9.*g)+vec2(sin(life*5.+iB.y*40.),cos(life*4.+iB.y*30.))*.5*life;vAl=smoothstep(0.,.08,life)*pow(1.-life,1.3)*iB.w;}
  float a=iB.y*6.28+uTime*.06*(iB.y-.5);vec2 r=mat2(cos(a),sin(a),-sin(a),cos(a))*q;vQ=q;vI=iB;vec4 v=viewMatrix*vec4(p,1.);v.xy+=r*sz;vW=p+vec3(0.,r.y*sz*.6,0.);vAl*=smoothstep(2.,12.,-v.z);gl_Position=projectionMatrix*v;}`;

/** Billboard sprite fragment shader: a soft noise-broken disc, lit from the sun side, bluish-white for mist and warm grey for smoke. */
const SPRITE_FRAGMENT = `${GLSL_LIGHTING}varying vec2 vQ;varying vec3 vW;varying vec4 vI;varying float vAl;uniform float uKind;void main(){float r=length(vQ);if(r>1.)discard;float n=texture(tN,vQ*.13+vI.y*7.+uTime*.006).r,b=texture(tBrush,vQ*.16+vI.y*3.).g;float a=smoothstep(1.,.15,r+(n-.5)*.9+(b-.5)*.35);a*=vAl;vec2 sd=normalize((viewMatrix*vec4(uSun,0.)).xy+1e-4);float l=smoothstep(-.7,.8,dot(vQ,sd)+(n-.5));vec3 c=uKind<.5?mix(vec3(.62,.74,.93),vec3(1.14,1.02,.86),l):mix(vec3(.62,.62,.80),vec3(1.10,.98,.84),l);float vis=mix(.55,1.,sunVisFar(vW,vec3(0.,1.,0.)));gl_FragColor=vec4(air(c*vis,vW),clamp(a,0.,1.));}`;

/** Instanced sprites from a list of [x, y, z, size, rate, phase, life, alpha]; `kind` is 0 (mist) or 1 (smoke). */
function createSprites(i, t, e) {
  let n = new THREE.InstancedBufferGeometry();
  (n.setAttribute(
    'position',
    new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3),
  ),
    n.setIndex([0, 1, 2, 0, 2, 3]));
  let s = [],
    r = [];
  for (let a of t) (s.push(...a.slice(0, 4)), r.push(...a.slice(4)));
  (n.setAttribute('iA', new THREE.InstancedBufferAttribute(new Float32Array(s), 4)),
    n.setAttribute('iB', new THREE.InstancedBufferAttribute(new Float32Array(r), 4)),
    (n.instanceCount = t.length));
  let o = new THREE.Mesh(
    n,
    new THREE.ShaderMaterial({
      transparent: !0,
      depthWrite: !1,
      uniforms: withShared({ uKind: { value: e } }),
      vertexShader: SPRITE_VERTEX,
      fragmentShader: SPRITE_FRAGMENT,
    }),
  );
  return ((o.frustumCulled = !1), o.layers.set(2), (o.renderOrder = 22), i.add(o), o);
}

/** The waterfall: five stacked sheets of different widths, a cloud of mist sprites around the plunge pool, and the rainbow that faces the camera. */
export function createWaterfall(i) {
  let t = mulberry32(12),
    e = new THREE.Group();
  i.add(e);
  let n = (a, c, l) => {
    let h = new THREE.Mesh(
      a,
      new THREE.ShaderMaterial({
        transparent: !0,
        side: THREE.DoubleSide,
        uniforms: withShared({ uL: { value: c } }),
        vertexShader:
          'attribute vec3 aF;varying vec3 vW,vN,vF;void main(){vW=position;vN=normal;vF=aF;gl_Position=projectionMatrix*viewMatrix*vec4(position,1.);}',
        fragmentShader: WATERFALL_FRAGMENT,
      }),
    );
    return (h.layers.enable(1), (h.renderOrder = l), (h.frustumCulled = !1), i.add(h), h);
  };
  (n(waterfallGeometry(WATERFALL.z, 15, WATERFALL.top, LAKE.y - 1, 0, 1), 0, 9),
    n(waterfallGeometry(WATERFALL.z + 1, 12.5, WATERFALL.top, LAKE.y - 1, 2.2, 5), 1, 10),
    n(waterfallGeometry(WATERFALL.z - 2, 8, WATERFALL.top, LAKE.y - 1, 4, 9), 2, 11),
    n(waterfallGeometry(WATERFALL.z + 27, 3.4, WATERFALL.top - 3, LAKE.y - 2, 0.5, 4), 1, 9),
    n(waterfallGeometry(WATERFALL.z - 27, 2.6, WATERFALL.top - 12, LAKE.y - 2, 0.5, 7), 1, 9));
  let s = [];
  for (let a = 0; a < 64; a++) {
    let c = a < 46,
      l = t();
    (s.push(
      -24 + (t() - 0.35) * (c ? 22 : 10),
      LAKE.y + (c ? t() * 7 : 10 + t() * 34),
      WATERFALL.z + (t() - 0.5) * (c ? 44 : 26),
      c ? 7 + 9 * t() : 5 + 5 * t(),
    ),
      s.push(0.07 + 0.06 * t(), l, 9 + 8 * t(), c ? 0.34 : 0.2));
  }
  let r = [];
  for (let a = 0; a < s.length; a += 8) r.push(s.slice(a, a + 8));
  createSprites(i, r, 0);
  let o = new THREE.Mesh(
    new THREE.PlaneGeometry(2, 2),
    new THREE.ShaderMaterial({
      transparent: !0,
      depthWrite: !1,
      blending: THREE.AdditiveBlending,
      uniforms: withShared(),
      vertexShader:
        'varying vec2 q;varying vec3 vW;void main(){q=position.xy;vec3 c=vec3(-20.,10.,474.);vec3 d=normalize(vec3(cameraPosition.x-c.x,0.,cameraPosition.z-c.z));vec3 r=vec3(d.z,0.,-d.x);vW=c+r*q.x*46.+vec3(0.,q.y*46.,0.);gl_Position=projectionMatrix*viewMatrix*vec4(vW,1.);}',
      fragmentShader: `${GLSL_LIGHTING}varying vec2 q;varying vec3 vW;void main(){float r=length(q),x=(r-.80)/.13;if(x<-.4||x>1.4||q.y<-.1)discard;vec3 c=clamp(abs(fract(vec3(x*.80+.0,x*.80+.66,x*.80+.33)+.02)*6.-3.)-1.,0.,1.);c=mix(vec3(1.),c,.82);float a=smoothstep(-.25,.2,x)*smoothstep(1.25,.8,x);float n=texture(tN,q*.5+uTime*.01).r;float an=atan(q.y,q.x);a*=smoothstep(.15,.8,an)*smoothstep(3.0,2.3,an)*(.35+1.2*n);a*=smoothstep(16.,60.,distance(uCam,vW))*smoothstep(330.,120.,distance(uCam,vW));gl_FragColor=vec4(c*a*.40,1.);}`,
    }),
  );
  ((o.frustumCulled = !1), o.layers.set(2), (o.renderOrder = 23), i.add(o));
}

/** Chimney smoke sprites above the bathhouse, farmhouses, workshops and L-shaped houses. */
export function createChimneySmoke(i, t) {
  let e = mulberry32(6),
    n = [],
    s = (o, a, c, l = 1) => {
      let h = 0.1 + 0.04 * e(),
        u = e();
      for (let d = 0; d < 11; d++) n.push([o, a, c, 1.5 * l, h, (u + d / 11) % 1, 0, 0.55]);
    },
    r = (o, a, c, l) => [
      o.x + (a * Math.cos(o.rot) + l * Math.sin(o.rot)) * o.s,
      o.y + c * o.s,
      o.z + (-a * Math.sin(o.rot) + l * Math.cos(o.rot)) * o.s,
    ];
  for (let o of t.houses[9]) s(...r(o, 3.6, 12.4, -3), 1.7);
  (t.houses[2].forEach((o) => s(...r(o, 1, 9.4, 0), 1.3)),
    t.houses[6].forEach((o, a) => a % 2 || s(...r(o, 0, 8.3, 0), 1.1)),
    t.houses[7].forEach((o, a) => a % 3 || s(...r(o, 2, 7.6, 0), 1)),
    n.length && createSprites(i, n, 1));
}

// ───────────────────────── Particles ─────────────────────────

/** Particle types: petals (and sparks' shape), spray, mist, leaves, sparks. */
const P_PETAL = 0;

const P_SPRAY = 1;

const P_MIST = 2;

const P_LEAF = 3;

const P_SPARK = 4;

/** Ring-buffer size of the particle system. */
const PARTICLE_CAPACITY = 6e3;

/**
 * Particle vertex shader. Per particle: iA = start position + start time, iB = velocity + life,
 * iC = (type, size, seed, alpha). Motion is closed-form in the shader: drag, gravity (strong for
 * spray, none for mist), wind drift, tumbling for petals and leaves, velocity-stretched spray.
 */
const PARTICLE_VERTEX = `${GLSL_BASE}attribute vec4 iA,iB,iC;varying vec2 vQ;varying vec3 vW,vN;varying vec4 vI;varying float vAl;
void main(){float a=uTime-iA.w,l=a/iB.w;if(a<0.||l>=1.||iB.w<=0.){gl_Position=vec4(2.,2.,2.,1.);return;}float ty=iC.x,sz=iC.y,sd=iC.z;vec3 v=iB.xyz,p=iA.xyz;float k=ty==1.?.9:ty==4.?2.6:2.2,g=ty==1.?-13.:ty==2.?.5:ty==4.?.0:-1.5;float e=(1.-exp(-k*a))/k;p+=v*e;p.y+=g*(ty==1.?.5*a*a:(a-e)/k*1.6);vec2 wd=vec2(.83,.55);if(ty!=1.&&ty!=4.){float gs=gust(p.xz);p.xz+=wd*(a-e)*(1.6+3.*gs);p+=vec3(sin(a*2.6+sd*40.),.5*sin(a*3.3+sd*50.),cos(a*2.2+sd*30.))*.34*min(a,1.);}
 vec2 q=position.xy;vQ=q;vI=iC;vAl=1.;vec4 c;if(ty==0.||ty==3.){float w=a*(3.5+5.*fract(sd*17.))+sd*40.,u=a*(2.+4.*fract(sd*31.))+sd*70.;vec3 X=vec3(cos(w),sin(w)*cos(u),sin(w)*sin(u)),Y=vec3(-sin(w),cos(w)*cos(u),cos(w)*sin(u));vAl=smoothstep(0.,.04,l)*smoothstep(1.,.85,l);vec3 o=(X*q.x*.72+Y*q.y)*sz*vAl;vN=normalize(cross(X,Y));vW=p+o;c=viewMatrix*vec4(vW,1.);}
 else{c=viewMatrix*vec4(p,1.);float s=sz;vec2 o=q;if(ty==1.){vec3 vv=v*exp(-k*a);vv.y+=g*a;vec2 d=(viewMatrix*vec4(vv,0.)).xy;float L=length(d);d=L>.01?d/L:vec2(0.,1.);o=d*q.y*(1.+min(L*.09,2.2))+vec2(-d.y,d.x)*q.x;s*=1.-.45*l;vAl=smoothstep(1.,.5,l);}else if(ty==2.){s*=.5+1.6*sqrt(l);float r=sd*40.+a;o=mat2(cos(r),sin(r),-sin(r),cos(r))*q;vAl=smoothstep(0.,.10,l)*pow(1.-l,1.4)*iC.w;}else{s*=sin(min(1.,l*1.1)*3.1416)*(1.-.3*l);float r=a*3.+sd*9.;o=mat2(cos(r),sin(r),-sin(r),cos(r))*q;}c.xy+=o*s;vW=p;vN=vec3(0.,1.,0.);}
 vAl*=ty==2.?smoothstep(3.5,10.,-c.z):ty==1.?smoothstep(2.2,6.5,-c.z):smoothstep(.35,1.3,-c.z);gl_Position=projectionMatrix*c;}`;

/** Particle fragment shader: petal and leaf shapes with painterly lighting, stretched spray streaks, soft mist puffs, glowing sparks; all fade with the soft-depth test `seen()`. */
const PARTICLE_FRAGMENT = `${GLSL_LIGHTING}${GLSL_POST}varying vec2 vQ;varying vec3 vW,vN;varying vec4 vI;varying float vAl;void main(){float ty=vI.x,sd=vI.z,r=length(vQ);vec3 c;float a=1.;
 if(ty==0.||ty==3.){vec2 q=vQ;float w=.62*sqrt(max(0.,1.-q.y*q.y))*(1.+.25*q.y);if(abs(q.x)>w)discard;if(ty==0.&&q.y>.72&&abs(q.x)<(q.y-.72)*.75)discard;vec3 b=ty==0.?mix(vec3(1.,.50,.66),vec3(1.,.86,.90),fract(sd*7.)):fract(sd*7.)<.5?vec3(.30,.60,.10):vec3(.93,.45,.10);b*=.86+.24*smoothstep(-.8,.8,q.y);vec3 n=normalize(vN),V=normalize(uCam-vW);if(dot(n,V)<0.)n=-n;float vis=sunVisFar(vW,n);c=paint(b,n,vis,1.)+b*uSunCol*vis*(.22+.5*pow(max(dot(-V,uSun),0.),2.));}
 else if(ty==1.){a=smoothstep(1.,.55,r);c=mix(vec3(.72,.86,1.),vec3(1.22,1.14,1.),smoothstep(-.6,.7,vQ.y+fract(sd*9.)-.5));a*=.92;}
 else if(ty==2.){float n=texture(tN,vQ*.16+sd*9.).r,b=texture(tBrush,vQ*.2+sd*5.).g;a=smoothstep(1.,.25,r+(n-.5)*1.1+(b-.5)*.5);c=mix(vec3(.74,.84,1.),vec3(1.16,1.08,.95),smoothstep(-.6,.6,vQ.y+(n-.5)));}
 else{float s=max(0.,1.-abs(vQ.x*vQ.y)*22.-r*.9);a=s;c=mix(vec3(1.9,1.35,.45),vec3(2.2,2.1,1.8),s);}
 a*=vAl*seen();if(a<.01)discard;gl_FragColor=vec4(grade(air(c,vW)),a);}`;

/** One instanced mesh for every particle in the game. Lives on layer 6 (drawn after motion blur). */
const ParticleSystem = class {
  constructor(t) {
    let e = new THREE.InstancedBufferGeometry();
    (e.setAttribute(
      'position',
      new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3),
    ),
      e.setIndex([0, 1, 2, 0, 2, 3]),
      (this.d = new Float32Array(PARTICLE_CAPACITY * 12)));
    let n = (this.b = new THREE.InstancedInterleavedBuffer(this.d, 12));
    (n.setUsage(THREE.DynamicDrawUsage),
      ['iA', 'iB', 'iC'].forEach((r, o) =>
        e.setAttribute(r, new THREE.InterleavedBufferAttribute(n, 4, o * 4)),
      ),
      (e.instanceCount = PARTICLE_CAPACITY));
    let s = new THREE.Mesh(
      e,
      new THREE.ShaderMaterial({
        transparent: !0,
        depthWrite: !1,
        side: THREE.DoubleSide,
        uniforms: withShared(),
        vertexShader: PARTICLE_VERTEX,
        fragmentShader: PARTICLE_FRAGMENT,
      }),
    );
    ((s.frustumCulled = !1),
      s.layers.set(6),
      (s.renderOrder = 26),
      t.add(s),
      (this.i = 0),
      (this.lo = PARTICLE_CAPACITY),
      (this.hi = -1));
  }
  /**
   * Spawns a particle: (type, x, y, z, vx, vy, vz, life, size, seed, alpha = 1, startTime = now).
   * Writes 12 floats into the ring buffer.
   */
  add(t, e, n, s, r, o, a, c, l, h, u = 1, d = sharedUniforms.uTime.value) {
    let f = this.i;
    (this.d.set([e, n, s, d, r, o, a, c, t, l, h, u], f * 12),
      (this.lo = Math.min(this.lo, f)),
      (this.hi = Math.max(this.hi, f)),
      (this.i = (f + 1) % PARTICLE_CAPACITY));
  }
  /** Uploads the particles written since the last call. */
  flush() {
    this.hi < 0 ||
      (this.b.clearUpdateRanges(),
      this.b.addUpdateRange(this.lo * 12, (this.hi - this.lo + 1) * 12),
      (this.b.needsUpdate = !0),
      (this.lo = PARTICLE_CAPACITY),
      (this.hi = -1));
  }
  /** Removes every particle (used when the flight restarts). */
  clear() {
    (this.d.fill(0), (this.lo = 0), (this.hi = PARTICLE_CAPACITY - 1), (this.i = 0));
  }
};

/** Petals that drift around the camera everywhere (a wrapping volume in the vertex shader), denser over the cherry groves. */
export function createAmbientPetals(i, t = 900) {
  let e = mulberry32(3),
    n = new THREE.InstancedBufferGeometry();
  (n.setAttribute(
    'position',
    new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3),
  ),
    n.setIndex([0, 1, 2, 0, 2, 3]));
  let s = new Float32Array(t * 4);
  for (let o = 0; o < t * 4; o++) s[o] = e();
  (n.setAttribute('iA', new THREE.InstancedBufferAttribute(s, 4)), (n.instanceCount = t));
  let r = new THREE.Mesh(
    n,
    new THREE.ShaderMaterial({
      side: THREE.DoubleSide,
      transparent: !0,
      depthWrite: !1,
      uniforms: withShared(),
      vertexShader: `${GLSL_BASE}attribute vec4 iA;varying vec2 vQ;varying vec3 vW,vN;varying vec4 vI;varying float vAl;void main(){vec3 B=vec3(90.,46.,90.);float t=uTime;vec3 o=iA.xyz*B+vec3(.83,0.,.55)*t*(3.+2.*iA.w)-vec3(0.,t*(.5+.8*iA.w),0.);o+=vec3(sin(t*1.3+iA.w*60.),.6*sin(t*1.9+iA.x*50.),cos(t*1.1+iA.y*40.))*.9;vec3 p=uCam+mod(o-uCam,B)-.5*B;float w=t*(2.5+4.*iA.w)+iA.x*40.,u=t*(1.5+3.*iA.y)+iA.z*70.;vec3 X=vec3(cos(w),sin(w)*cos(u),sin(w)*sin(u)),Y=vec3(-sin(w),cos(w)*cos(u),cos(w)*sin(u));vec2 q=position.xy;vec3 e=abs(p-uCam)/(.5*B);float fa=smoothstep(1.,.7,max(e.x,max(e.y,e.z)))*smoothstep(1.2,3.2,distance(p,uCam));float ridge=smoothstep(560.,620.,uCam.z),lake=smoothstep(230.,190.,uCam.z)*smoothstep(0.,30.,uCam.z);fa*=step(iA.w,.30+.70*ridge+.0*lake);vec3 W=p+(X*q.x*.72+Y*q.y)*(.11+.08*iA.z)*fa;vQ=q;vW=W;vN=normalize(cross(X,Y));vI=vec4(iA.y<.78?0.:3.,0.,iA.w,0.);vAl=1.;gl_Position=fa<.02?vec4(2.,2.,2.,1.):projectionMatrix*viewMatrix*vec4(W,1.);}`,
      fragmentShader: PARTICLE_FRAGMENT,
    }),
  );
  ((r.frustumCulled = !1), r.layers.set(6), (r.renderOrder = 24), i.add(r));
}

/**
 * Emits particles from the flight state each frame (`run(dt, snapshot, time)`): petals and leaves
 * streaming past in the cherry groves, boost sparks, and water spray, mist and wake when the plane skims.
 */
const ParticleEmitter = class {
  constructor(t) {
    ((this.P = t), (this.r = mulberry32(99)), (this.F = new THREE.Vector3()), (this.q = 0));
  }
  run(t, e, n) {
    let s = this.r,
      r = this.P,
      o = this.F.copy(t.v).normalize(),
      a = Math.cos(t.yaw),
      c = -Math.sin(t.yaw),
      l = (_) => {
        let y = _ * e;
        return Math.floor(y) + (s() < y % 1 ? 1 : 0);
      },
      h = (_) => (s() - 0.5) * 2 * _,
      u = t.u,
      d = t.p,
      f = t.v.length(),
      g =
        smoothstep(0.2, 0.8, u) * smoothstep(3.3, 2.7, u) +
        0.8 * smoothstep(8.2, 8.5, u) * smoothstep(9.3, 8.8, u) * 0.6,
      v = smoothstep(29.4, 29.8, u) * smoothstep(31, 30.4, u);
    if (g > 0.01)
      for (let _ = l(680 * g * (0.35 + 0.65 * Math.sin(u * 5.2) ** 2)); _ > 0; _--) {
        let y = 3 + 13 * s(),
          S = h(8.5);
        r.add(
          s() < 0.9 ? P_PETAL : P_LEAF,
          d.x + o.x * y + a * S,
          d.y - 2.2 + 4.4 * s() - 0.02 * S * S,
          d.z + o.z * y + c * S,
          o.x * f * 0.25 * s() + a * S * 0.5 + h(2),
          1 + 6 * s(),
          o.z * f * 0.25 * s() + c * S * 0.5 + h(2),
          1.8 + 1.8 * s(),
          0.11 + 0.12 * s(),
          s(),
          1,
          n,
        );
      }
    if (v > 0.01)
      for (let _ = l(90 * v); _ > 0; _--) {
        let y = 2 + 12 * s(),
          S = h(8);
        r.add(
          P_LEAF,
          d.x + o.x * y + a * S,
          d.y - 3 + 2.5 * s(),
          d.z + o.z * y + c * S,
          h(3),
          3 + 4 * s(),
          h(3),
          2.4,
          0.12 + 0.07 * s(),
          s(),
          1,
          n,
        );
      }
    let m = d.y - 1.42 - t.level,
      p = t.level > -50 ? clamp((0.42 - m) / 0.4) : 0;
    if (((this.sk = p), p > 0))
      for (let _ of [1, -1]) {
        let y = d.x + a * _ * 0.84 + o.x * 0.25,
          S = d.z + c * _ * 0.84 + o.z * 0.25,
          E = t.level + 0.03;
        for (let w = l(700 * p); w > 0; w--) {
          let A = _ * (0.8 + 3.4 * s() * s()),
            M = 2.6 + 7.6 * s(),
            b = 0.3 + 0.34 * s(),
            C = s() * e * f;
          r.add(
            P_SPRAY,
            y - o.x * C,
            E,
            S - o.z * C,
            o.x * f * b + a * A + h(0.7),
            M,
            o.z * f * b + c * A + h(0.7),
            0.7 + 0.7 * s(),
            0.035 + 0.085 * s() * s(),
            s(),
            1,
            n,
          );
        }
        for (let w = l(95 * p); w > 0; w--) {
          let A = _ * (0.5 + 1.8 * s()),
            M = s() * e * f;
          r.add(
            P_MIST,
            y - o.x * M,
            E + 0.15,
            S - o.z * M,
            o.x * f * 0.3 + a * A,
            2.6 + 5 * s(),
            o.z * f * 0.3 + c * A,
            0.9 + 0.7 * s(),
            0.5 + 0.7 * s(),
            s(),
            0.72,
            n,
          );
        }
      }
    let x = t.level > -50 ? clamp((5.6 - m) / 3) * (1 - p) : 0;
    if (x > 0 && t.level < 1) {
      for (let _ = l(46 * x); _ > 0; _--) {
        let y = h(2.6),
          S = 1 + 3 * s();
        r.add(
          P_MIST,
          d.x - o.x * S + a * y,
          t.level + 0.12,
          d.z - o.z * S + c * y,
          a * y * 1.6,
          0.7,
          c * y * 1.6,
          0.8 + 0.6 * s(),
          0.4 + 0.5 * s(),
          s(),
          0.3,
          n,
        );
      }
      for (let _ = l(60 * x); _ > 0; _--) {
        let y = h(2.6),
          S = 1 + 4 * s();
        r.add(
          P_SPRAY,
          d.x - o.x * S + a * y,
          t.level + 0.05,
          d.z - o.z * S + c * y,
          a * y + o.x * 4,
          1.6 + 2.6 * s(),
          c * y + o.z * 4,
          0.5 + 0.3 * s(),
          0.03 + 0.035 * s(),
          s(),
          1,
          n,
        );
      }
    }
  }
};

// ───────────────────────── Wing trails ─────────────────────────

/** History points per wing-tip ribbon, and how long (seconds) a point lives. */
const TRAIL_POINTS = 84;

const TRAIL_LIFETIME = 1;

/** The four wing tips in the plane's model space (upper left / right, lower left / right). */
const WING_TIPS = [
  new THREE.Vector3(-2.6, 1.44, -0.1),
  new THREE.Vector3(2.6, 1.44, -0.1),
  new THREE.Vector3(-2.2, 0.06, 0.2),
  new THREE.Vector3(2.2, 0.06, 0.2),
];

/**
 * White ribbons that stream from the wing tips when the plane pulls hard or boosts.
 * `push(snapshot, dt, strength)` records the tip positions; `draw()` rebuilds the camera-facing
 * ribbons from the history. Layer 6.
 */
const WingTrails = class {
  constructor(t) {
    ((this.R = WING_TIPS.map((e, n) => {
      let s = new THREE.BufferGeometry(),
        r = new Float32Array(TRAIL_POINTS * 6),
        o = new Float32Array(TRAIL_POINTS * 6),
        a = new Float32Array(TRAIL_POINTS * 4),
        c = [];
      for (let h = 0; h < TRAIL_POINTS - 1; h++)
        c.push(h * 2, h * 2 + 1, h * 2 + 2, h * 2 + 2, h * 2 + 1, h * 2 + 3);
      (s.setAttribute('position', new THREE.BufferAttribute(r, 3)),
        s.setAttribute('aD', new THREE.BufferAttribute(o, 3)),
        s.setAttribute('aA', new THREE.BufferAttribute(a, 2)),
        s.setIndex(c));
      for (let h of ['position', 'aD', 'aA']) s.attributes[h].setUsage(THREE.DynamicDrawUsage);
      let l = new THREE.Mesh(
        s,
        new THREE.ShaderMaterial({
          transparent: !0,
          depthWrite: !1,
          side: THREE.DoubleSide,
          uniforms: withShared({ uS: { value: n < 2 ? 1 : 0.55 }, uK: { value: n } }),
          vertexShader:
            'attribute vec3 aD;attribute vec2 aA;varying vec2 vA;varying vec3 vW;varying float vF;uniform float uS;uniform vec4 uHero;void main(){vec3 V=normalize(cameraPosition-position),s=cross(aD,V);float l=length(s);s=l>1e-4?s/l:vec3(0.,1.,0.);float a=aA.x;float w=uS*(.016+.050*smoothstep(0.,.25,a)*(1.-.5*a));float cd=distance(cameraPosition,position);w*=min(1.+.012*cd,.018+cd*.16);vec3 ax=uHero.xyz+vec3(0.,.8,0.)-cameraPosition;float al=length(ax);ax/=al;vec3 rp=position-cameraPosition;float tt=dot(rp,ax);float od=length(rp-ax*tt);vF=smoothstep(3.5,8.,cd)*mix(1.,smoothstep(1.9,2.7,od*al/max(tt,.5)),step(tt,al+1.5));vec3 p=position+s*w*aA.y;vA=aA;vW=p;gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);}',
          fragmentShader: `${GLSL_LIGHTING}${GLSL_POST}varying vec2 vA;varying vec3 vW;varying float vF;uniform float uS,uK;void main(){float a=vA.x;float n=texture(tN,vec2(a*.9+uK*.3,uK*.21)).g;float al=smoothstep(0.,.05,a)*smoothstep(1.,.35,a+(n-.5)*.35)*smoothstep(1.,.55,abs(vA.y));gl_FragColor=vec4(vec3(1.,.985,.95),al*.60*uS*vF*seen());}`,
        }),
      );
      return (
        (l.frustumCulled = !1),
        l.layers.set(6),
        (l.renderOrder = 25),
        t.add(l),
        { tip: e, k: n, g: s, m: l, h: [] }
      );
    })),
      (this.t = 0),
      (this.v = new THREE.Vector3()),
      (this.d = new THREE.Vector3()),
      (this.q = new THREE.Quaternion()),
      (this.e = new THREE.Euler()));
  }
  reset() {
    for (let t of this.R) t.h.length = 0;
  }
  push(t, e, n) {
    ((this.t += e), this.q.setFromEuler(this.e.set(t.pitch, t.yaw, t.roll, 'YXZ')));
    for (let s of this.R) {
      let r = s.tip.clone().applyQuaternion(this.q).add(t.p);
      for (
        s.h.unshift([r.x, r.y, r.z, this.t, n]);
        s.h.length > TRAIL_POINTS || (s.h.length && this.t - s.h[s.h.length - 1][3] > TRAIL_LIFETIME);
      )
        s.h.pop();
    }
  }
  draw() {
    for (let t of this.R) {
      let e = t.g.attributes.position.array,
        n = t.g.attributes.aD.array,
        s = t.g.attributes.aA.array,
        r = t.h,
        o = r.length;
      if (o < 3) {
        t.m.visible = !1;
        continue;
      }
      t.m.visible = !0;
      for (let a = 0; a < TRAIL_POINTS; a++) {
        let c = Math.min(a, o - 1),
          l = r[c],
          h = (this.t - l[3]) / TRAIL_LIFETIME,
          u = r[Math.min(o - 1, c + 1)],
          d = r[Math.max(0, c - 1)],
          f = h * h * 0.7,
          g = l[3] * 5 + t.k * 2,
          v = l[0] + f * Math.sin(g),
          m = l[1] + f * Math.cos(g * 0.8) + h * 0.35,
          p = l[2] + f * Math.cos(g * 1.1);
        this.d.set(d[0] - u[0], d[1] - u[1], d[2] - u[2]).normalize();
        for (let x of [0, 1]) {
          let _ = (a * 2 + x) * 3;
          ((e[_] = v),
            (e[_ + 1] = m),
            (e[_ + 2] = p),
            (n[_] = this.d.x),
            (n[_ + 1] = this.d.y),
            (n[_ + 2] = this.d.z),
            (s[(a * 2 + x) * 2] = Math.min(1, Math.max(h, 1 - l[4]))),
            (s[(a * 2 + x) * 2 + 1] = x ? 1 : -1));
        }
      }
      t.g.attributes.position.needsUpdate =
        t.g.attributes.aD.needsUpdate =
        t.g.attributes.aA.needsUpdate =
          !0;
    }
  }
};

/** Water level under (x, z): the terrace level in the rice paddies, 0 over the sea / lower lake, otherwise -99 (no water). */
export const waterLevelAt = (i, t) =>
  t > 222 && t < 392 && riceMask(i, t) > 0.5
    ? Math.floor(riceElevation(i, t) / TERRACE_STEP) * TERRACE_STEP
    : t < 232 && Math.min(villageMeadow(i, t), riverNorthDist(i, t) - 6.6) < -1
      ? 0
      : -99;

/**
 * Everything that reacts to the flight: the particle system, the emitter and the wing trails.
 * `update(dt, snapshot, still)` runs them and publishes the wake to the water shader;
 * `fill(snapshot)` pre-rolls 90 frames of history (after a restart or while the film is held);
 * `leaves(pos, vel, pink)` bursts leaves when the plane brushes a tree; `burst(x, y, z)` is the bell sparkle.
 */
export const FlightFx = class {
  constructor(t) {
    ((this.P = new ParticleSystem(t)),
      (this.E = new ParticleEmitter(this.P)),
      (this.R = new WingTrails(t)),
      createAmbientPetals(t),
      (this.s = {
        u: 0,
        p: new THREE.Vector3(),
        v: new THREE.Vector3(),
        yaw: 0,
        pitch: 0,
        roll: 0,
        level: -99,
      }),
      (this.need = !0),
      (this.sk = 0));
  }
  reset() {
    this.need = !0;
  }
  fill(t) {
    let e = this.s,
      n = 90,
      s = 1 / 60;
    (this.P.clear(), this.R.reset());
    for (let r = n; r > 0; r--) {
      let o = Math.max(U_MIN, t.u - r * s);
      ((e.u = o),
        pathPoint(o, e.p),
        pathTangent(o, e.v),
        (e.yaw = pathYaw(o)),
        (e.pitch = pathPitch(o) * 0.85),
        (e.roll = bankAngle(o)),
        (e.level = waterLevelAt(e.p.x, e.p.z)),
        t.hover || (this.E.run(e, s, sharedUniforms.uTime.value - r * s), this.R.push(e, s, this.str(e))));
    }
  }
  str(t) {
    return Math.min(1, smoothstep(0.42, 0.8, Math.abs(t.roll)) + smoothstep(-0.42, -0.75, t.pitch));
  }
  update(t, e, n) {
    if ((this.need && ((this.need = !1), this.fill(e)), !n && !e.hover)) {
      ((e.level = waterLevelAt(e.p.x, e.p.z)),
        this.E.run(e, t, sharedUniforms.uTime.value),
        this.R.push(e, t, Math.min(1, this.str(e) + e.boost * 0.8)),
        (this.sk += (this.E.sk - this.sk) * (1 - Math.exp(-t * 14))));
      let s = this.s.v.copy(e.v).setY(0).normalize();
      sharedUniforms.uSkim.value.set(e.p.x + s.x * 0.3, e.p.z + s.z * 0.3, 0, this.sk);
    }
    ((e.skim = this.sk), this.P.flush(), this.R.draw());
  }
  leaves(t, e, n) {
    for (let s = 0; s < 9; s++) {
      let r = s * 2.4 + t.x,
        o = 2 + (s % 4);
      this.P.add(
        n ? P_PETAL : P_LEAF,
        t.x + Math.cos(r) * 1.8,
        t.y + Math.sin(s * 1.7) * 1.1,
        t.z + Math.sin(r) * 1.8,
        e.x * 0.35 + Math.cos(r) * o,
        2 + 2 * Math.sin(s),
        e.z * 0.35 + Math.sin(r) * o,
        1.2 + 0.6 * (s % 3),
        0.16,
        (s * 0.37 + t.z) % 1,
      );
    }
  }
  burst(t, e, n) {
    for (let s = 0; s < 26; s++) {
      let r = s * 2.4,
        o = Math.sin(s * 1.7),
        a = 5 + 5 * (s % 3);
      this.P.add(
        s % 2 ? P_SPARK : P_PETAL,
        t,
        e,
        n,
        Math.cos(r) * a * Math.cos(o),
        Math.sin(o) * a + 2,
        Math.sin(r) * a * Math.cos(o),
        0.8 + (0.5 * (s % 4)) / 4,
        s % 2 ? 0.4 : 0.14,
        s / 26,
      );
    }
  }
};
