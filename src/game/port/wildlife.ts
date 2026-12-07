// @ts-nocheck
// Animals. Ported 1:1 from the original.
// See README.md in this folder for conventions.
//
// Contents: the creature shader/batch · cranes (flapping flocks and the standing birds that take
// off) · cats on the roofs that watch the plane · ducks · dogs · koi carp.
import * as THREE from 'three';
import { GLSL_BASE, GLSL_LIGHTING, GeoBuilder, clamp, mulberry32, smoothstep, v3, withShared } from './core';
import { TERRACE_STEP, nearestPath, pathPoint, pathYaw } from './course';
import { riceElevation, riverNorthDist, villageMeadow } from './terrain';

/**
 * Builds a creature shader from two snippets that are injected into the shared vertex / fragment
 * templates. In the vertex snippet: `part` is the per-vertex part id (aM.x), p / n the position and
 * normal, iA / iB / iC the instance data. In the fragment snippet: `c` is the vertex colour,
 * `gl` a gloss amount and `tr` a translucency amount.
 * Instance layout (12 floats): iA = position + scale, iB = yaw, phase, pitch, roll, iC.x = animation
 * parameter, iC.z = colour variant (0..1).
 */
export function creatureMaterial(i, t = '', { side: e = THREE.DoubleSide } = {}) {
  return new THREE.ShaderMaterial({
    side: e,
    uniforms: withShared(),
    vertexShader: `${GLSL_BASE}attribute vec3 color;attribute vec2 aM;attribute vec4 iA,iB,iC;varying vec3 vW,vN,vC,vP;varying vec2 vU;varying vec4 vI;varying float vPart,vAO;
   mat2 rot(float a){float c=cos(a),s=sin(a);return mat2(c,s,-s,c);}
   void main(){float t=uTime,part=aM.x;vec3 p=position,n=normal;vP=position;vC=color;vU=uv;vI=iB;vPart=part;vAO=aM.y;${i}
    float c=cos(iB.x),s=sin(iB.x);mat2 R=mat2(c,-s,s,c);p.xz=R*p.xz;n.xz=R*n.xz;vec4 w=vec4(p*iA.w+iA.xyz,1.);vW=w.xyz;vN=n;gl_Position=projectionMatrix*viewMatrix*w;}`,
    fragmentShader: `${GLSL_LIGHTING}varying vec3 vW,vN,vC,vP;varying vec2 vU;varying vec4 vI;varying float vPart,vAO;void main(){vec3 V=normalize(uCam-vW),n=normalize(vN);if(dot(n,V)<0.)n=-n;vec3 c=vC;float part=vPart,gl=0.;float tr=0.;${t}
   c*=.92+.16*texture(tBrush,vP.xy*.4+vP.z*.3).r;float vis=sunVis(vW,n);vec3 o=paint(c,n,vis,vAO);o+=c*uSunCol*vis*tr*(.25+.75*pow(max(dot(-V,uSun),0.),2.));float rim=pow(1.-max(dot(n,V),0.),2.4);o+=uSunCol*rim*smoothstep(-.2,.6,dot(n,uSun))*vis*(c*.4+.08);o+=gl;gl_FragColor=vec4(air(o,vW),1.);}`,
  });
}

/** A fixed set of creature instances in one instanced mesh. `set(index, values)` writes 12 floats; `flush()` uploads them. */
export const CreatureBatch = class {
  constructor(t, e, n, s, { mirror: r = !1 } = {}) {
    let o = new THREE.InstancedBufferGeometry();
    for (let l in e.attributes) o.setAttribute(l, e.attributes[l]);
    (o.setIndex(e.index), (this.d = new Float32Array(s * 12)));
    let a = (this.b = new THREE.InstancedInterleavedBuffer(this.d, 12));
    (a.setUsage(THREE.DynamicDrawUsage),
      o.setAttribute('iA', new THREE.InterleavedBufferAttribute(a, 4, 0)),
      o.setAttribute('iB', new THREE.InterleavedBufferAttribute(a, 4, 4)),
      o.setAttribute('iC', new THREE.InterleavedBufferAttribute(a, 4, 8)),
      (o.instanceCount = s));
    let c = (this.m = new THREE.Mesh(o, n));
    ((c.frustumCulled = !1), r && c.layers.enable(1), t.add(c), (this.n = s));
  }
  set(t, e) {
    this.d.set(e, t * 12);
  }
  flush() {
    this.b.needsUpdate = !0;
  }
};

// ───────────────────────── Cranes ─────────────────────────

/** Crane palette. */
const CRANE_WHITE = '#fffaf2';

const CRANE_BLACK = '#2c2a38';

const CRANE_RED = '#d83a2c';

const CRANE_LEGS = '#4a4652';

/** Crane model (about 1.3 m tall): body, S-curved neck, head with red crown, beak, long legs and tail. Part ids: 0 body, 1 neck and head, 2 inner wing, 3 outer wing, 4 legs. */
function buildCrane() {
  let i = new GeoBuilder(),
    t = (n, s) => {
      let r = n * 6.2832,
        o = s * 1.5 - 0.62,
        a = 0.25 * Math.pow(Math.sin(Math.min(1, s * 1.02 + 0.02) * Math.PI), 0.62) * (1 - 0.35 * s);
      return v3(Math.cos(r) * a * 0.9, Math.sin(r) * a + 0.05 * s, o);
    };
  (i.surf(t, 14, 12, CRANE_WHITE, 0, { close: !0, flip: !0 }),
    i.surf(
      (n, s) => v3((n - 0.5) * (0.2 + 0.34 * s), 0.06 - 0.03 * s - 0.12 * Math.abs(n - 0.5), 0.62 + s * 0.62),
      6,
      4,
      CRANE_BLACK,
      0,
    ));
  let e = [
    [0, 0.06, -0.5],
    [0, 0.2, -0.8],
    [0, 0.34, -1.02],
    [0, 0.42, -1.3],
    [0, 0.42, -1.52],
  ];
  (i.tube(e, (n) => 0.115 - 0.055 * n, CRANE_WHITE, 6, 8, 14),
    i.ball(0.095, 0, 0.44, -1.58, CRANE_WHITE, 6, 10, 0.9, 0.85, 1.3),
    i.ball(0.06, 0, 0.5, -1.57, CRANE_RED, 6, 8, 0.6, 0.9, 1.3),
    i.bar([0, 0.42, -1.66], [0, 0.38, -2.02], 0.026, '#8a8a6a', 6, 6, 0.006),
    i.tube(
      [
        [0, 0.1, -0.62],
        [0, 0.24, -0.9],
        [0, 0.35, -1.1],
      ],
      0.085,
      CRANE_BLACK,
      6,
      6,
      6,
    ));
  for (let n of [-1, 1]) {
    let s = n < 0 ? 1 : 3,
      r = (c) => -0.46 + 0.05 * c + 0.1 * Math.max(0, c - 1.1) ** 2,
      o = (c) =>
        c < 1.1
          ? 1.02 + 0.08 * Math.sin(c * 2.8)
          : 1.05 * Math.pow(Math.max(0, 1 - (c - 1.1) / 1.75), 0.55) + 0.04,
      a = (c, l) => v3(n * (0.1 + c), 0.13 + 0.07 * Math.sin(l * 3.1) * (1 - c * 0.25), r(c) + l * o(c));
    for (let [c, l, h, u] of [
      [0, 1.1, s, 6],
      [1.1, 2.78, s + 1, 9],
    ])
      (i.surf((d, f) => a(c + (l - c) * d, f * 0.72), u, 5, CRANE_WHITE, h),
        i.surf(
          (d, f) => a(c + (l - c) * d, 0.7 + f * (0.3 + 0.05 * Math.abs(Math.sin((c + (l - c) * d) * 11)))),
          u * 2,
          2,
          CRANE_BLACK,
          h,
        ));
    for (let c = 0; c < 5; c++) {
      let l = 2 + c * 0.18;
      i.surf(
        (h, u) => {
          let d = a(l, 0.25 + 0.12 * c);
          return v3(
            d.x + n * (u * (0.62 - 0.04 * c) - h * 0.02),
            d.y - 0.01,
            d.z + (h - 0.5) * 0.15 * (1 - u * 0.6) + u * 0.1 * c,
          );
        },
        1,
        3,
        c > 1 ? CRANE_BLACK : CRANE_WHITE,
        s + 1,
      );
    }
  }
  for (let n of [-1, 1])
    (i.bar([n * 0.07, -0.16, 0.2], [n * 0.07, -0.66, 0.24], 0.026, CRANE_LEGS, 5, 5),
      i.bar([n * 0.07, -0.66, 0.24], [n * 0.07, -1.22, 0.18], 0.02, CRANE_LEGS, 5, 5),
      i.bar([n * 0.07, -1.22, 0.18], [n * 0.07, -1.24, 0.02], 0.018, CRANE_LEGS, 5, 4));
  return i.geo();
}

/** Crane vertex snippet: both wing segments flap about the shoulder (iC.x = flap amount 0..1, driven by the wing beat), the neck and legs are posed, and the tail bobs. */
const CRANE_VERTEX = `float f=iC.x,ph=t*5.4+iB.y*.9;float fl=iC.y*(.10+.50*sin(ph)),fl2=iC.y*(.10+.62*sin(ph-.75));
 if(part>.5&&part<4.5){float sd=part<2.5?-1.:1.;if(part>1.5&&part<2.5||part>3.5){vec3 q=p-vec3(sd*1.2,.12,0.);q.xz=rot(sd*f*2.75)*q.xz;p=q+vec3(sd*1.2,.12,0.);}
  float x=abs(p.x)-.10,a=fl,b=(fl2-fl)*.40;b+=b<0.?-1e-3:1e-3;float th=a+b*x;float h=p.y-.13;float X=(sin(th)-sin(a))/b,Y=(cos(a)-cos(th))/b;p.x=sd*(.10+X-h*sin(th));p.y=.13+Y+h*cos(th);n.xy=rot(sd*th)*n.xy;vec3 q=p-vec3(sd*.10,.10,-.1);q.xz=rot(sd*f*-1.15)*q.xz;q.y-=f*abs(q.x)*.45;p=q+vec3(sd*.10,.10,-.1);}
 if(part>4.5&&part<5.5){vec3 q=p-vec3(0.,-.16,.20);q.yz=rot((1.-f)*1.45)*q.yz;p=q+vec3(0.,-.16,.20);}
 if(part>5.5){vec3 q=p-vec3(0.,.05,-.5);float b=f*(1.05+.12*sin(t*1.1+iB.y*30.));q.yz=rot(b)*q.yz;if(q.y>.75&&f>.1){q.z-=(q.y-.75)*.9*f;}p=q+vec3(0.,.05,-.5);}
 p.yz=rot(-iB.z)*p.yz;n.yz=rot(-iB.z)*n.yz;p.xy=rot(iB.w)*p.xy;n.xy=rot(iB.w)*n.xy;p.y+=f*.0;`;

/**
 * Twelve cranes standing in the shallows near u = 10..11.4 that take off and scatter as the plane
 * approaches, plus two flocks that circle: one over the waterfall, one over the village.
 * `update(u, time)` drives both.
 */
export const Cranes = class {
  constructor(t) {
    let e = mulberry32(17),
      n = [];
    for (let s of [-1, 1])
      for (let r = 0; r < 6; r++) {
        let o = (s > 0 ? 10 : 10.35) + r * 0.27,
          a = pathPoint(o),
          c = pathYaw(o),
          l = (s > 0 ? 25 : 11.5) + (s > 0 ? 7 : 4.5) * ((r * 2) % 3) + 2 * e(),
          h = a.x + Math.cos(c) * s * l,
          u = a.z - Math.sin(c) * s * l;
        n.push({
          x: h,
          z: u,
          u: o,
          side: s,
          y: Math.max(Math.floor(riceElevation(h, u) / TERRACE_STEP) * TERRACE_STEP - 0.12, 0) + 1.24 * 2,
        });
      }
    ((this.S = n.map((s, r) => ({
      ...s,
      t0: s.u - 1.45 - 0.12 * (r % 3),
      yaw: s.side * -0.9 + e() - 0.5,
      sp: 24 + 3 * e(),
      out: (s.side > 0 ? 0.46 : 0.2) + 0.1 * e(),
      up: 6.5 + 2.2 * ((r * 2) % 3),
      sc: 1.95 + 0.25 * e(),
      ph: s.side > 0 ? 1.2 + 0.25 * e() : 0.25 * e(),
    }))),
      (this.W = Array.from({ length: 9 }, (s, r) => ({ i: r, ph: e() }))),
      (this.W2 = Array.from({ length: 7 }, (s, r) => ({ i: r, ph: e() }))),
      (this.h = new CreatureBatch(
        t,
        buildCrane(),
        creatureMaterial(CRANE_VERTEX, 'tr=.5*step(.5,part)*step(part,4.5);gl=smoothstep(.4,.9,c.r)*.24;'),
        this.S.length + 16,
        { mirror: !0 },
      )));
  }
  update(t, e) {
    let n = 0;
    for (let r of this.S) {
      let o = clamp(t - r.t0, 0, 9),
        a = smoothstep(0, 0.55, o),
        c = r.sp * ((o * o) / (o + 0.6)),
        l = r.side * r.out,
        h = -1,
        u = Math.hypot(l, h),
        d = Math.atan2(-l, -h),
        f = (r.up * o * o) / (o + 0.8);
      this.h.set(n++, [
        r.x + (l / u) * c,
        r.y + f,
        r.z + (h / u) * c,
        r.sc,
        a > 0 ? r.yaw + Math.atan2(Math.sin(d - r.yaw), Math.cos(d - r.yaw)) * a : r.yaw,
        r.ph,
        0.45 * a * (1 - smoothstep(0.8, 2.4, o)),
        r.side * -0.25 * a,
        1 - a,
        a * (1 + 0.25 * (1 - smoothstep(0.3, 1.6, o))),
        0,
        0,
      ]);
    }
    let s = (r, o, a, c, l, h, u) => {
      let d = Math.atan2(-l, -h),
        f = Math.hypot(l, h);
      for (let g of r) {
        let v = Math.ceil(g.i / 2) * (g.i % 2 ? 1 : -1),
          m = Math.abs(v) * 3.4,
          p = v * 2.9;
        this.h.set(n++, [
          o + l * t - (l / f) * m + (h / f) * p,
          a + 0.8 * Math.sin(e * 0.7 + g.ph * 6),
          c + h * t - (h / f) * m - (l / f) * p,
          u,
          d,
          g.ph,
          0.04,
          0.05 * Math.sin(e * 0.5 + g.ph * 9),
          0,
          0.55 + 0.35 * Math.sin(e * 0.4 + g.ph * 12),
          0,
          0,
        ]);
      }
    };
    (s(this.W, -6, 98, 470, 7, -13, 1.7), s(this.W2, 128, 58, 150, -7, -6.5, 1.5), this.h.flush());
  }
};

// ───────────────────────── Cats, ducks, dogs, koi ─────────────────────────

/** Base colour of the models (their patterns are painted in the shaders). */
const WHITE = '#ffffff';

/** Village cat, sitting: body, head with ears, front legs, tail. Part ids: 0 body, 1 head, 2 / 3 ears, 4 / 5 front legs, 6 tail. */
function buildCat() {
  let i = new GeoBuilder();
  (i.ball(0.34, 0, 0.36, 0.06, WHITE, 0, 16, 1.12, 1, 1.05),
    i.ball(0.25, 0, 0.66, -0.08, WHITE, 0, 14, 1.15, 0.95, 0.9),
    i.ball(0.31, 0, 1.06, -0.14, WHITE, 1, 18, 0.86, 1.08, 0.95));
  for (let t of [1, -1])
    (i.ball(0.085, t * 0.07, 0.98, -0.4, WHITE, 1, 8, 0.8),
      i.cyl(0.12, 0.012, 0.26, t * 0.19, 1.22, -0.1, WHITE, 1, 8, 0),
      i.ball(0.055, t * 0.125, 1.1, -0.405, '#203018', 2, 8, 1.2, 1, 0.5),
      i.cyl(0.075, 0.085, 0.46, t * 0.12, 0, -0.24, WHITE, 0, 8),
      i.ball(0.09, t * 0.12, 0.05, -0.3, WHITE, 0, 8, 0.7),
      i.ball(0.18, t * 0.22, 0.16, 0.14, WHITE, 0, 10, 0.9, 0.9, 1.3));
  return (
    i.ball(0.026, 0, 1.03, -0.46, '#e0705c', 2, 6),
    i.tube(
      [
        [0.1, 0.1, 0.34],
        [0.4, 0.08, 0.42],
        [0.56, 0.1, 0.2],
        [0.5, 0.12, -0.06],
      ],
      (t) => 0.07 - 0.01 * t,
      WHITE,
      3,
      7,
      14,
    ),
    i.geo()
  );
}

/** Cat vertex snippet: the head (and ears) turn to follow the plane as it passes; the tail sways. */
const CAT_VERTEX = `if(part>.5&&part<2.5){vec2 d=uHero.xz-iA.xz;float w=atan(-d.x,-d.y)-iB.x;w=atan(sin(w),cos(w));w=clamp(w,-1.9,1.9)*smoothstep(110.,60.,length(d));w+=.35*sin(t*.5+iB.y*30.)*smoothstep(50.,110.,length(d));vec3 q=p-vec3(0.,.85,-.10);q.yz=rot(-.35*smoothstep(90.,20.,length(d)))*q.yz;q.xz=rot(-w)*q.xz;n.xz=rot(-w)*n.xz;p=q+vec3(0.,.85,-.10);}
 if(part>2.5)p.y+=.10*max(0.,sin(t*1.7+iB.y*20.))*smoothstep(.3,.6,p.x);`;

/** Cat fragment snippet: calico, black, grey or white coat from the instance colour variant, with a white chest and paws. */
const CAT_FRAGMENT =
  'if(part<1.5||part>2.5){float v=floor(vI.z*5.);float a=fb3(vP*4.+vI.y*30.,2),b=sin(vP.y*30.+sin(vP.x*9.)*1.5);vec3 o=vec3(.90,.42,.09),k=vec3(.085,.07,.09),g=vec3(.42,.40,.43),w=vec3(1.,.95,.86);if(v<1.)c=mix(o,o*.62,smoothstep(.1,.6,b)*.8);else if(v<2.)c=k;else if(v<3.)c=mix(w,mix(o,k,step(.52,fract(a*7.))),smoothstep(.50,.54,a));else if(v<4.)c=mix(g,g*.55,smoothstep(.1,.6,b));else c=w;if(vP.z<-.22&&vP.y<.95)c=mix(c,w,step(.5,fract(vI.y*9.)));}';

/** Duck, floating: body, head, bill, wings, tail. Part ids: 0 body, 1 head, 2 / 3 wings, 4 tail. */
function buildDuck() {
  let i = new GeoBuilder();
  (i.surf(
    (t, e) => {
      let n = t * 6.2832,
        s = e * 1 - 0.48,
        r = 0.23 * Math.pow(Math.sin(Math.min(1, e * 0.98 + 0.02) * Math.PI), 0.6);
      return v3(Math.cos(n) * r, Math.sin(n) * r * 0.72 + 0.1 + 0.16 * e ** 4, s);
    },
    14,
    12,
    WHITE,
    0,
    { close: !0, flip: !0 },
  ),
    i.tube(
      [
        [0, 0.16, -0.34],
        [0, 0.34, -0.4],
        [0, 0.46, -0.42],
      ],
      0.085,
      WHITE,
      1,
      8,
      8,
    ),
    i.ball(0.125, 0, 0.52, -0.45, WHITE, 1, 12, 0.95, 0.95, 1.1),
    i.ball(0.075, 0, 0.49, -0.62, '#e8a030', 2, 8, 0.35, 0.9, 1.4));
  for (let t of [1, -1])
    (i.ball(0.02, t * 0.1, 0.55, -0.5, '#101014', 2, 6),
      i.surf(
        (e, n) => v3(t * (0.17 + 0.06 * Math.sin(n * 3.1)), 0.22 - e * 0.2, -0.22 + n * 0.62 - 0.1 * e),
        3,
        6,
        WHITE,
        t > 0 ? 3 : 4,
      ));
  return i.geo();
}

/** Duck vertex snippet: paddling bob, tail waggle and a wing flap when the plane comes close. */
const DUCK_VERTEX =
  'float near=smoothstep(26.,9.,distance(uHero.xz,iA.xz)),ph=t*1.6+iB.y*40.;if(part>2.5){float s=part<3.5?1.:-1.;vec3 q=p-vec3(s*.17,.22,0.);q.xy=rot(s*near*(1.2+.7*sin(t*26.)))*q.xy*(1.+near*1.6);p=q+vec3(s*.17,.22,0.);}if(part>.5&&part<2.5){vec3 q=p-vec3(0.,.16,-.34);q.xz=rot(.5*sin(t*.6+iB.y*20.))*q.xz;p=q+vec3(0.,.16,-.34);}p.yz=rot(-.35*near+.03*sin(ph))*p.yz;p.y+=.03*sin(ph*1.3)+.22*near;';

/** Duck fragment snippet: mallard colours (green head, brown breast, grey body, white neck ring) from the colour variant. */
const DUCK_FRAGMENT =
  'if(part<1.5||part>2.5){float v=vI.z;vec3 br=vec3(.50,.34,.20)*(.75+.5*step(.5,fract(vP.z*9.+vP.x*3.)));if(v<.45){c=part>.5&&part<1.5?vec3(.03,.28,.17):mix(vec3(.62,.60,.58),vec3(.32,.17,.10),smoothstep(-.18,-.30,vP.z));if(part>.5&&part<1.5&&vP.y<.30)c=vec3(1.);}else if(v<.75)c=br;else c=vec3(1.,.97,.90);}';

/** Small dog, sitting: body, head, snout, ears, legs, tail. Part ids: 0 body, 1 head, 2 snout, 3 ears, 4 / 5 legs, 6 tail. */
function buildDog() {
  let i = new GeoBuilder();
  (i.ball(0.42, 0, 0.3, 0.14, WHITE, 0, 18, 0.7, 1, 1.5),
    i.ball(0.27, 0.12, 0.26, -0.52, WHITE, 1, 16, 0.8, 1, 1.05),
    i.ball(0.13, 0.16, 0.19, -0.8, WHITE, 1, 12, 0.75, 1, 1.2),
    i.ball(0.045, 0.16, 0.24, -0.94, '#201818', 2, 8));
  for (let t of [1, -1])
    (i.ball(0.1, 0.12 + t * 0.2, 0.34, -0.46, WHITE, 3, 10, 1.3, 0.5, 0.8),
      i.cyl(0.075, 0.075, 0.02, 0.12 + t * 0.15, 0.3, -0.7, '#201818', 2, 6),
      i.bar([t * 0.2, 0.1, -0.25], [t * 0.16, 0.08, -0.92], 0.075, WHITE, 0, 7, 0.07),
      i.ball(0.15, t * 0.28, 0.12, 0.48, WHITE, 0, 10, 0.7, 0.9, 1.6));
  return (
    i.tube(
      [
        [0, 0.3, 0.72],
        [-0.22, 0.22, 0.92],
        [-0.48, 0.12, 0.8],
        [-0.52, 0.12, 0.56],
      ],
      (t) => 0.09 + 0.03 * Math.sin(t * 3),
      WHITE,
      4,
      8,
      14,
    ),
    i.geo()
  );
}

/** Dog vertex snippet: breathing, ear twitches and a tail wag. */
const DOG_VERTEX =
  'if(part<.5)p.xy*=1.+.035*sin(t*1.5+iB.y*20.)*smoothstep(.0,.4,p.y);if(part>2.5&&part<3.5)p.y+=.05*max(0.,sin(t*.9)*8.-7.)*sin(t*40.);';

/** Dog fragment snippet: tan or cream coat with a white muzzle, chest and tail tip. */
const DOG_FRAGMENT =
  'if(part<1.5||part>2.5){c=vI.z<.5?vec3(.86,.50,.20):vec3(.96,.90,.80);float b=smoothstep(.22,.06,vP.y+.10*sin(vP.z*6.));c=mix(c,vec3(1.,.96,.88),b);if(part>.5&&part<1.5)c=mix(c,vec3(1.,.96,.88),smoothstep(-.62,-.74,vP.z));}';

/** Koi carp, about 1 m long: body, dorsal fin, pectoral fins, tail. Part ids: 0 body, 1 tail, 2 / 3 pectoral fins, 4 dorsal fin. */
function buildCarp() {
  let i = new GeoBuilder(),
    t = (e) =>
      0.17 * Math.pow(Math.max(0, 1 - Math.pow(e * 1.02, 1.6) * 0.72), 0.8) * (e < 0.06 ? 0.82 + 3 * e : 1);
  i.surf(
    (e, n) => {
      let s = e * 6.2832;
      return v3(Math.cos(s) * t(n) * 0.72, Math.sin(s) * t(n) * 1.2, n);
    },
    18,
    26,
    WHITE,
    0,
    { close: !0, flip: !0, uv: (e, n) => [e, n] },
  );
  for (let e of [1, -1])
    i.surf(
      (n, s) => v3(e * 0.012 * (1 - s), e * (t(1) * 0.8 + s * 0.2) * (0.4 + n), 0.98 + s * 0.24 + 0.05 * n),
      3,
      4,
      WHITE,
      1,
      { uv: (n, s) => [n, s] },
    );
  i.surf(
    (e, n) => v3(0, t(0.28 + e * 0.4) * 1.15 + n * 0.13 * Math.sin(e * 3.1 + 0.3), 0.28 + e * 0.4 + n * 0.06),
    8,
    2,
    WHITE,
    1,
    { uv: (e, n) => [e, n] },
  );
  for (let e of [1, -1])
    i.surf(
      (n, s) => v3(e * (t(0.3) * 0.68 + s * 0.13), -0.05 - s * 0.06 - n * 0.03, 0.26 + n * 0.14 + s * 0.12),
      3,
      3,
      WHITE,
      1,
      { uv: (n, s) => [n, s] },
    );
  i.surf(
    (e, n) => {
      let s = e * 6.2832;
      return v3(Math.cos(s) * 0.142 * 0.72, Math.sin(s) * 0.142 * 1.2, -0.02 + n * 0.04);
    },
    16,
    1,
    '#fff4e0',
    2,
    { close: !0 },
  );
  for (let e of [1, -1]) i.bar([0, e * 0.165, 0], [0, 0, -0.22], 0.006, '#6a4a38', 2, 3);
  return i.geo();
}

/** Carp vertex snippet: a swimming wave that grows toward the tail, slower in calm water (gust), and the fins paddling. */
const CARP_VERTEX =
  '{float z=max(p.z,0.),g=gust(iA.xz);float w=t*(5.2+1.4*g)+iB.y*30.;float dr=mix(.85,.10,g);p.x+=z*(.10+.16*z)*sin(w-z*6.5)*1.1;p.y+=z*.07*sin(w*.8-z*5.+1.)-z*z*dr*.55-z*dr*.25;n.x+=.35*cos(w-z*6.5)*z;p.xy*=1.+.06*sin(w*1.3-z*11.);}';

/** Carp fragment snippet: koi patterns (white, red, gold, blue-grey, green with scale reticulation) from the colour variant. */
const CARP_FRAGMENT =
  '{float v=floor(vI.z*5.);vec3 A=v<1.?vec3(.045,.06,.14):v<2.?vec3(.86,.085,.055):v<3.?vec3(.04,.23,.56):v<4.?vec3(.96,.45,.06):vec3(.10,.46,.30);vec3 B=vec3(1.,.95,.84);if(part<.5){float a=abs(fract(vU.x+.25)-.5)*2.;vec2 s=vec2(vU.x*13.,vU.y*15.);s.x+=.5*mod(floor(s.y),2.);vec2 f=fract(s)-vec2(.5,0.);float sc=length(vec2(f.x,f.y))-.62;c=mix(A,mix(B,A,.30),smoothstep(.0,.10,abs(sc))*.0+smoothstep(.10,.02,abs(sc))*.75);c=mix(c,B,smoothstep(.36,.24,a)*.92);if(vU.y<.20){c=mix(A*1.15,B,smoothstep(.40,.30,a));vec2 e=vec2((a-.56)*1.5,(vU.y-.115)*3.1);float r=length(e);c=mix(c,B,smoothstep(.16,.14,r));c=mix(c,vec3(.02),smoothstep(.095,.08,r));}c=mix(c,vec3(.98,.74,.18),smoothstep(.012,.004,abs(vU.y-.20)-.008));}else if(part<1.5)c=mix(A,B,.5*step(.5,fract(vU.x*4.)));tr=.8;}';

/** Roof height (metres) of the house types cats can sit on: shop, town house, kura, workshop, L-shaped house. */
const ROOF_HEIGHTS = { 0: 8.95, 1: 9.35, 3: 8.35, 6: 6.9, 7: 7.65 };

/**
 * The animals: cats on the roofs of the houses along the flight path, ducks in groups on the
 * water, dogs by the shops and inns, and koi under the lantern poles and festival ropes.
 * (scene, village, groundHeight)
 */
export const Wildlife = class {
  constructor(t, e, n) {
    let s = mulberry32(55),
      r = [];
    for (let h in ROOF_HEIGHTS)
      for (let u of e.houses[h]) {
        if (nearestPath(u.x, u.z).d > 34 || s() > 0.42) continue;
        let f = h === '1',
          g = (s() - 0.5) * 4.5,
          v = u.rot,
          m = f ? 0 : g,
          p = f ? g : 0;
        r.push([
          u.x + m * Math.cos(v) + p * Math.sin(v),
          u.y + ROOF_HEIGHTS[h] * u.s + 0.22,
          u.z - m * Math.sin(v) + p * Math.cos(v),
          1.25 + 0.3 * s(),
          s() * 6.28,
          s(),
          s(),
          0,
          0,
          0,
          0,
          0,
        ]);
      }
    ((this.cats = new CreatureBatch(t, buildCat(), creatureMaterial(CAT_VERTEX, CAT_FRAGMENT), r.length)),
      r.forEach((h, u) => this.cats.set(u, h)),
      this.cats.flush());
    let o = [];
    for (let h = 0; h < 4e3 && o.length < 46; h++) {
      let u = -120 + s() * 220,
        d = -145 + s() * 350,
        f = nearestPath(u, d).d,
        g = Math.min(villageMeadow(u, d), riverNorthDist(u, d) - 6.6);
      if (f < 7 || f > 46 || g > -2.2 || n(u, d) > -0.9) continue;
      let v = 2 + Math.floor(s() * 4),
        m = s() * 6.28;
      for (let p = 0; p < v; p++)
        o.push([
          u + p * 1.1 * Math.sin(m) + s() * 0.6,
          0,
          d + p * 1.1 * Math.cos(m) + s() * 0.6,
          0.95 + 0.3 * s(),
          m + (s() - 0.5) * 0.5,
          s(),
          s(),
          0,
          0,
          0,
          0,
          0,
        ]);
    }
    ((this.ducks = new CreatureBatch(t, buildDuck(), creatureMaterial(DUCK_VERTEX, DUCK_FRAGMENT), o.length, {
      mirror: !0,
    })),
      o.forEach((h, u) => this.ducks.set(u, h)),
      this.ducks.flush());
    let a = [];
    for (let h of e.houses[0].concat(e.houses[5], e.houses[4])) {
      if (nearestPath(h.x, h.z).d > 22 || a.length > 5 || s() < 0.5) continue;
      let u = 7.2,
        d = -3.1,
        f = h.rot,
        g = h.x + d * Math.cos(f) + u * Math.sin(f),
        v = h.z - d * Math.sin(f) + u * Math.cos(f);
      a.push([g, n(g, v) + 0.04, v, 1.5, f + 1.2 + s(), s(), s(), 0, 0, 0, 0, 0]);
    }
    a.length &&
      ((this.dogs = new CreatureBatch(t, buildDog(), creatureMaterial(DOG_VERTEX, DOG_FRAGMENT), a.length)),
      a.forEach((h, u) => this.dogs.set(u, h)),
      this.dogs.flush());
    let c = [],
      l = Math.atan2(0.83, 0.55);
    for (let h of e.poles)
      [4.4, 3.6, 2.9].forEach((u, d) =>
        c.push([
          h.x + 0.9 * Math.sin(l) * 0.3,
          h.y - 0.2 - d * 1.65,
          h.z + 0.3 * Math.cos(l),
          u,
          l,
          s(),
          [0.1, 0.3, 0.5, 0.7, 0.9][(d + Math.floor(s() * 2)) % 5],
          0,
          0,
          0,
          0,
          0,
        ]),
      );
    for (let h of e.ropes)
      c.push([h.x, h.y - 0.25, h.z, 3 + s(), l + 0.2 * (s() - 0.5), s(), s(), 0, 0, 0, 0, 0]);
    ((this.carps = new CreatureBatch(t, buildCarp(), creatureMaterial(CARP_VERTEX, CARP_FRAGMENT), c.length, {
      mirror: !0,
    })),
      c.forEach((h, u) => this.carps.set(u, h)),
      this.carps.flush(),
      console.log('cats', r.length, 'ducks', o.length, 'dogs', a.length, 'carps', c.length));
  }
};
