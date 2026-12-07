// @ts-nocheck
// Grass, rice shoots and forest. Ported 1:1 from the original.
// See README.md in this folder for conventions.
//
// Contents: the camera-centred grass field and its wind/plane bending · rice shoots in the
// paddies · nine tree species (leaf cards, trunks, impostor atlas) · forest placement · the
// Forest class (near/mid instanced trees, far impostors, shadows, canopy collision).
import * as THREE from 'three';
import {
  GLSL_BASE,
  GLSL_LIGHTING,
  GeoBuilder,
  clamp,
  colorOf,
  fbm2D,
  lerp,
  mulberry32,
  smoothstep,
  v3,
  withShared,
} from './core';
import { ISLAND, OVERLOOK, TERRACE_STEP, nearestPath } from './course';
import { GLSL_TERRAIN_SURFACE } from './land';
import {
  WATERFALL,
  WATERFALL_STREAM,
  distToPolyline,
  riceElevation,
  riceMask,
  riverNorthDist,
  roadClearance,
  upperRiverDist,
  villageMask,
  villageMeadow,
} from './terrain';
import { onShrineHill } from './village';

/** GLSL: `bend(bladeBase, height, seed)` returns the horizontal offset of a blade tip: wind gusts plus the plane's prop wash pushing blades away. */
const GLSL_BEND =
  'vec2 bend(vec2 b,float y,float k){float g=gust(b);vec2 o=vec2(.83,.55)*(.12+.55*g*g)+vec2(sin(uTime*3.1+k*40.),cos(uTime*2.6+k*31.))*.07;vec2 r=b-uHero.xz;float d=dot(r,r),h=uHero.y-y,al=dot(r,uHeroF.xz);float w=exp(-d/(16.+h*3.))*smoothstep(15.,2.,h)+.6*exp(-pow(dot(r,vec2(-uHeroF.z,uHeroF.x)),2.)/12.)*smoothstep(1.,-4.,al)*exp(min(al,0.)*.07)*smoothstep(12.,2.,h);o+=normalize(r+1e-3)*w*1.5-uHeroF.xz*w*.9;return o;}';

/** A blade: `segments` vertical quads crossing at the root (uv.y runs 0 at the root to 1 at the tip). Returns an InstancedBufferGeometry. */
const bladeGeometry = (i) => {
  let t = [],
    e = [],
    n = [];
  for (let r = 0; r < i; r++) {
    let o = (r / i) * Math.PI,
      a = Math.cos(o) * 0.5,
      c = Math.sin(o) * 0.5,
      l = t.length / 3;
    (t.push(-a, 0, -c, a, 0, c, a, 1, c, -a, 1, -c),
      e.push(0, 0, 1, 0, 1, 1, 0, 1),
      n.push(l, l + 1, l + 2, l, l + 2, l + 3));
  }
  let s = new THREE.InstancedBufferGeometry();
  return (
    s.setAttribute('position', new THREE.Float32BufferAttribute(t, 3)),
    s.setAttribute('uv', new THREE.Float32BufferAttribute(e, 2)),
    s.setIndex(n),
    s
  );
};

/**
 * The grass field: a 117 x 117 grid of blades (0.78 m cells) that wraps around the camera, so the
 * same instances are always in front of it. The vertex shader places and sizes each blade from
 * the terrain textures (height, slope, road and shore masks, village mask, a clumping noise and a
 * rice-terrace exclusion zone), and the fragment shader colours it from the leaf atlas.
 */
export function createGrass(i, t) {
  let s = Math.floor(117.94871794871794),
    r = bladeGeometry(2),
    o = new Float32Array(s * s * 2);
  for (let l = 0; l < s; l++)
    for (let h = 0; h < s; h++) ((o[(l * s + h) * 2] = h), (o[(l * s + h) * 2 + 1] = l));
  (r.setAttribute('iA', new THREE.InstancedBufferAttribute(o, 2)), (r.instanceCount = s * s));
  let a = { value: t },
    c = new THREE.Mesh(
      r,
      new THREE.ShaderMaterial({
        side: THREE.DoubleSide,
        uniforms: withShared({ tLeaf: a }),
        vertexShader: `${GLSL_BASE}${GLSL_BEND}attribute vec2 iA;varying vec3 vW;varying vec2 vU;varying vec4 vI;void main(){vec2 c0=floor(uCam.xz/${0.78}),c=c0+mod(iA-c0,${s.toFixed(1)});c-=${s.toFixed(1)}*step(${(s / 2).toFixed(1)},c-c0);vec2 h=h22(c+400.),b=(c+h)*${0.78};float k=h12(c*1.7+90.);vec4 H=hAt(b),M=textureLod(tMask,(b-uHR.xy)*uHR.zw,0.);float d=distance(b,uCam.xz);float s=smoothstep(${(46).toFixed(1)},${(46 * 0.62).toFixed(1)},d)*smoothstep(.75,.35,length(H.yz))*smoothstep(.9,2.2,M.r)*smoothstep(2.4,4.6,M.g)*step(M.a,.35)*step(1.2,H.x);float cl=textureLod(tN,b*.03,0.).g;s*=smoothstep(.30,.60,cl+k*.25);float rz=step(221.,b.y)*step(b.y,395.)*step(-178.,b.x)*step(b.x,210.);s*=1.-rz*step(abs(b.x-12.),400.)*step(7.,abs(b.x-12.)+200.);if(s<.05){gl_Position=vec4(2.);return;}
   float fl=step(.50,M.b)*step(.80,k);float ht=(fl>.5?.85:.55+.55*k)*s;vec3 p=vec3(position.x*(.95+.5*k),position.y*ht,position.z*(.95+.5*k));float a=k*6.28;p.xz=mat2(cos(a),sin(a),-sin(a),cos(a))*p.xz;vec2 o=bend(b,H.x,k)*position.y*position.y*ht;p.xz+=o;p.y-=dot(o,o)*.45/max(ht,.2);p+=vec3(b.x,H.x-.07,b.y);vW=p;vU=uv;vI=vec4(b,fl,k);gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);}`,
        fragmentShader: `${GLSL_LIGHTING}${GLSL_TERRAIN_SURFACE}uniform sampler2D tLeaf;varying vec3 vW;varying vec2 vU;varying vec4 vI;void main(){vec2 u=vec2((vI.z>.5?2.:3.)+vU.x,1.-vU.y*.97+0.)*vec2(.25,.5);u.y+=.5;u.y=min(u.y,.997);vec4 t=texture(tLeaf,u);if(t.a<.45)discard;vec3 c=grassCol(vI.xy,vW.y);c*=(.62+.62*vU.y)*(.78+.5*t.r);if(vI.z>.5&&t.b>.25){float h=texture(tN,vI.xy*.0045+.7).r;c=(h>.54?vec3(.98,.46,.62):h>.47?vec3(1.,.95,.85):vec3(1.,.78,.16))*(.5+.7*t.r);}vec3 n=normalize(vec3(0.,1.,0.)+.25*uSun);float vis=sunVis(vW,n);vec3 V=normalize(vW-uCam);vec3 o=paint(c,n,vis,.6+.4*vU.y);o+=c*uSunCol*vis*vU.y*(.10+.75*pow(max(dot(normalize(vec3(V.x,0.,V.z)),normalize(vec3(uSun.x,0.,uSun.z))),0.),3.));gl_FragColor=vec4(air(o,vW),1.);}`,
      }),
    );
  return ((c.frustumCulled = !1), (c.name = 'grass'), i.add(c), c);
}

/** True when the paddy cell at (x, level) is planted: the same hash the water shader uses to tint planted paddies. */
const ricePaddyCell = (i, t) => {
  let e = Math.floor(i / 27 + t * 0.37),
    n = (e * e * 7.13 + e * 3.77 + t * 5.31 + t * e * 1.93) * 0.731;
  return Math.abs(i - 12) > 15 && n - Math.floor(n) > 0.46;
};

/** Rice shoots: rows of blades inside the planted paddies, plus tufts along the terrace banks (`e` = the bank lines from createRiceTerraces). Same blade geometry and bending as the grass. */
export function createRiceShoots(i, t, e) {
  let n = mulberry32(71),
    s = [];
  for (let a = 224; a < 392; a += 1)
    for (let c = -90; c < 120; c += 1.25) {
      let l = c + (n() - 0.5) * 0.3,
        h = a + (n() - 0.5) * 0.25,
        u = Math.floor(riceElevation(l, h) / TERRACE_STEP),
        d = riceElevation(l, h) / TERRACE_STEP - u;
      if (!ricePaddyCell(l, u) || d < 0.1 || d > 0.93) continue;
      let f = nearestPath(l, h).d;
      f > 64 || (f > 34 && n() < 0.5) || riceMask(l, h) < 0.7 || s.push(l, u * TERRACE_STEP - 0.06, h, n());
    }
  for (let [a, c] of e)
    for (let l = 1; l < c.length; l++) {
      let [h, u] = c[l - 1],
        [d, f] = c[l],
        g = nearestPath(h, u).d;
      if (g > 48) continue;
      let v = Math.hypot(d - h, f - u) * (g < 22 ? 4.5 : 2);
      for (let m = v - (n() < v % 1 ? 0 : 1); m > 0; m--) {
        let p = n(),
          x = (n() + n() - 1) * 1.5,
          _ = (n() + n() - 1) * 1.5;
        s.push(
          h + (d - h) * p + x,
          a * TERRACE_STEP + 0.38 - 0.16 * (x * x + _ * _),
          u + (f - u) * p + _,
          n(),
        );
      }
    }
  let r = bladeGeometry(2);
  (r.setAttribute('iA', new THREE.InstancedBufferAttribute(new Float32Array(s), 4)),
    (r.instanceCount = s.length / 4),
    console.log('rice', s.length / 4));
  let o = new THREE.Mesh(
    r,
    new THREE.ShaderMaterial({
      side: THREE.DoubleSide,
      uniforms: withShared({ tLeaf: { value: t } }),
      vertexShader: `${GLSL_BASE}${GLSL_BEND}attribute vec4 iA;varying vec3 vW;varying vec2 vU;varying float vK;void main(){float k=iA.w,h=.75+.35*k;vec3 p=position*vec3(.95,h,.95);float a=k*6.28;p.xz=mat2(cos(a),sin(a),-sin(a),cos(a))*p.xz;vec2 o=bend(iA.xz,iA.y,k)*position.y*position.y*h;p.xz+=o;p+=iA.xyz;vW=p;vU=uv;vK=k;gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);}`,
      fragmentShader: `${GLSL_LIGHTING}uniform sampler2D tLeaf;varying vec3 vW;varying vec2 vU;varying float vK;void main(){vec2 u=vec2(3.+vU.x,1.-vU.y*.97)*vec2(.25,.5);u.y=min(u.y+.5,.997);vec4 t=texture(tLeaf,u);if(t.a<.42)discard;vec3 c=mix(vec3(.16,.46,.05),vec3(.50,.74,.10),vU.y*.7+.3*vK)*(.7+.6*t.r);vec3 n=normalize(vec3(0.,1.,0.)+.2*uSun);float vis=sunVis(vW,n);vec3 V=normalize(vW-uCam);vec3 o=paint(c,n,vis,.55+.45*vU.y);o+=c*uSunCol*vis*vU.y*(.12+.7*pow(max(dot(normalize(vec3(V.x,0.,V.z)),normalize(vec3(uSun.x,0.,uSun.z))),0.),3.));gl_FragColor=vec4(air(o,vW),1.);}`,
    }),
  );
  return ((o.frustumCulled = !1), (o.name = 'shoots'), o.layers.enable(1), i.add(o), o);
}

/** Three-stop foliage palette (shadow, mid, highlight). */
const palette = (i, t, e) => [colorOf(i), colorOf(t), colorOf(e)];

/**
 * The nine plant species. Fields:
 *   name · leaf (atlas cell 0..6) · h (height) · trunk (radius, 0 = none) · size (leaf card size) ·
 *   n (leaf cards on the detailed model) · hang (1 = drooping willow) · pal (colour ramp) · bark ·
 *   balls: canopy lobes [x, y, z, radius, vertical radius]
 * Species: oak, elm, cherry, pine, bamboo, willow, maple, bush, azalea.
 */
export const TREE_SPECIES = [
  {
    name: 'oak',
    leaf: 0,
    h: 11,
    trunk: 0.48,
    size: 1.75,
    n: 300,
    pal: palette('#12533f', '#4fa336', '#bfdc4e'),
    bark: '#7a5438',
    balls: [
      [0, 7.6, 0, 3.4, 2.5],
      [2.5, 6.4, 0.6, 2.3, 1.8],
      [-2.6, 6.2, 0.4, 2.4, 1.8],
      [0.4, 6, 2.6, 2.2, 1.6],
      [-0.4, 6.1, -2.6, 2.3, 1.7],
      [0.8, 9.2, -0.4, 2.1, 1.6],
    ],
  },
  {
    name: 'elm',
    leaf: 0,
    h: 14,
    trunk: 0.44,
    size: 1.65,
    n: 330,
    pal: palette('#0e4a48', '#2f8a4d', '#8fcf52'),
    bark: '#6a4c40',
    balls: [
      [0, 6.6, 0, 2.7, 2],
      [0.6, 9, 0.5, 2.9, 2.2],
      [-0.9, 11.2, -0.2, 2.3, 1.9],
      [1.9, 7.2, 1.4, 1.8, 1.4],
      [-2, 8, -1, 1.9, 1.5],
      [0.4, 12.9, 0, 1.4, 1.2],
    ],
  },
  {
    name: 'cherry',
    leaf: 1,
    h: 9,
    trunk: 0.46,
    size: 1.8,
    n: 330,
    pal: palette('#c0608f', '#f7a8c0', '#fff0f0'),
    bark: '#5b3d43',
    balls: [
      [0, 6.5, 0, 3, 1.9],
      [3, 5.5, 0.8, 2.3, 1.5],
      [-3.1, 5.3, -0.5, 2.4, 1.5],
      [0.5, 5, 3.1, 2.2, 1.4],
      [-0.8, 5.2, -3.1, 2.3, 1.5],
      [1.7, 7.4, -1.6, 1.9, 1.3],
      [-1.7, 7.2, 1.5, 1.9, 1.3],
    ],
  },
  {
    name: 'pine',
    leaf: 2,
    h: 14,
    trunk: 0.4,
    size: 1.55,
    n: 300,
    pal: palette('#0d3f45', '#1f7050', '#7db554'),
    bark: '#8c5a40',
    balls: [
      [0.2, 13, 0, 1.3, 0.9],
      [1.2, 11.4, 0.5, 1.9, 0.75],
      [-1.4, 10.4, -0.5, 2.1, 0.8],
      [0.9, 8.9, -1.5, 2.3, 0.8],
      [-1, 8.2, 1.6, 2.4, 0.8],
      [2.1, 6.9, 0.6, 2.1, 0.7],
      [-2.2, 6.2, -0.6, 2.1, 0.7],
    ],
  },
  {
    name: 'bamboo',
    leaf: 3,
    h: 12,
    trunk: 0.1,
    size: 1.8,
    n: 230,
    pal: palette('#2a7040', '#7fb83f', '#d9e66a'),
    bark: '#7fa548',
    balls: [
      [0, 9.4, 0, 2, 2.6],
      [1.5, 8, 0.9, 1.4, 2.4],
      [-1.5, 8.2, -0.7, 1.4, 2.4],
      [0.4, 11.4, -0.5, 1.3, 1.5],
      [-0.6, 6.2, 1.2, 1.3, 1.5],
    ],
  },
  {
    name: 'willow',
    leaf: 4,
    h: 10,
    trunk: 0.5,
    size: 2.7,
    n: 220,
    hang: 1,
    pal: palette('#2b6b3c', '#86b83c', '#e2e878'),
    bark: '#7a5a44',
    balls: [
      [0, 7.4, 0, 3.2, 1.7],
      [2.8, 6.2, 0, 1.8, 1.6],
      [-2.8, 6.2, 0.5, 1.8, 1.6],
      [0, 6.2, 2.8, 1.8, 1.6],
      [0.4, 6.1, -2.8, 1.8, 1.6],
    ],
  },
  {
    name: 'maple',
    leaf: 5,
    h: 10,
    trunk: 0.42,
    size: 1.65,
    n: 310,
    pal: palette('#a3352c', '#ee7a2c', '#ffd067'),
    bark: '#5e4339',
    balls: [
      [0, 7.2, 0, 3, 2],
      [2.5, 6, 0.9, 2.1, 1.5],
      [-2.6, 5.9, -0.4, 2.2, 1.5],
      [0.3, 5.6, 2.7, 2, 1.4],
      [-0.6, 8.7, -1, 2, 1.5],
    ],
  },
  {
    name: 'bush',
    leaf: 0,
    h: 2.4,
    trunk: 0,
    size: 0.95,
    n: 80,
    pal: palette('#17604a', '#57a83c', '#c6de58'),
    bark: '#5b4436',
    balls: [
      [0, 0.9, 0, 1.3, 1],
      [1, 0.7, 0.4, 0.9, 0.8],
      [-0.9, 0.7, -0.3, 1, 0.8],
    ],
  },
  {
    name: 'azalea',
    leaf: 6,
    h: 1.6,
    trunk: 0,
    size: 1,
    n: 54,
    pal: palette('#b5406f', '#f2789a', '#ffd9dd'),
    bark: '#5b4436',
    balls: [
      [0, 0.55, 0, 1, 0.7],
      [0.8, 0.4, 0.3, 0.7, 0.6],
      [-0.7, 0.45, -0.3, 0.7, 0.6],
    ],
  },
];

/**
 * Leaf cards for a species: `count` quads scattered over the canopy lobes, oriented roughly along
 * the surface with a random tilt, bigger near the outside. Attributes: uv into the leaf atlas,
 * aT = [height in the canopy 0..1, random, flutter weight]. `size` scales the cards, `seed` the scatter.
 */
function buildLeafGeometry(i, t, e, n) {
  let s = mulberry32(n),
    r = [],
    o = [],
    a = [],
    c = [],
    l = [],
    h = i.balls.reduce((p, x) => p + x[3] * x[3], 0),
    u = Math.max(...i.balls.map((p) => p[1] + p[4])),
    d = Math.min(...i.balls.map((p) => p[1] - p[4])),
    f = (i.leaf % 4) / 4,
    g = (i.leaf >> 2) / 2,
    v = 0;
  for (let [p, x] of i.balls.entries()) {
    let _ = Math.max(3, Math.round((t * x[3] * x[3]) / h));
    for (let y = 0; y < _; y++) {
      let S = (y + 0.5) / _,
        E = 1 - 2 * S * (i.hang ? 0.8 : 0.93),
        w = y * 2.39996 + p,
        A = Math.sqrt(1 - E * E),
        M = v3(Math.cos(w) * A, E, Math.sin(w) * A),
        b = 0.7 + 0.34 * s(),
        C = v3(x[0] + M.x * x[3] * b, x[1] + M.y * x[4] * b, x[2] + M.z * x[3] * b),
        U = 0;
      for (let G of i.balls)
        if (G !== x) {
          let et = Math.hypot((C.x - G[0]) / G[3], (C.y - G[1]) / G[4], (C.z - G[2]) / G[3]);
          U = Math.max(U, 1 - et);
        }
      if (U > 0.3) continue;
      let D = i.size * e * (0.75 + 0.5 * s()),
        N = M.clone()
          .add(v3((s() - 0.5) * 1.1, (s() - 0.5) * 0.9 + (i.hang ? 0 : 0.25), (s() - 0.5) * 1.1))
          .normalize(),
        $ = v3(s() - 0.5, 1, s() - 0.5);
      i.hang ? N.setY(N.y * 0.15).normalize() : $.set(s() - 0.5, s() - 0.5, s() - 0.5);
      let k = v3().crossVectors($, N).normalize(),
        H = v3().crossVectors(N, k),
        I = v3(M.x, M.y * 1.1 + 0.12, M.z)
          .multiplyScalar(0.75)
          .add(v3(C.x / 5, (C.y - (u + d) / 2) / 5, C.z / 5))
          .normalize(),
        W = (C.y - d) / (u - d),
        Y = b < 0.82 ? (0.82 - b) * 3.2 : 0,
        J = W * 0.55 + 0.3 * Math.max(0, M.y) - Y - U * 0.6 + (s() - 0.5) * 0.24,
        mt = s(),
        At = r.length / 3;
      for (let [G, et] of [
        [-0.5, -0.5],
        [0.5, -0.5],
        [0.5, 0.5],
        [-0.5, 0.5],
      ]) {
        let dt = v3()
          .copy(C)
          .addScaledVector(k, G * D)
          .addScaledVector(H, (i.hang ? et - 0.28 : et) * D)
          .addScaledVector(N, -Math.abs(G * et) * D * 0.5);
        (r.push(dt.x, dt.y, dt.z),
          o.push(I.x, I.y, I.z),
          a.push(f + (G + 0.5) * 0.25 * 0.98 + 0.0025, g + (0.5 - et) * 0.5 * 0.98 + 0.005),
          c.push(J, mt, i.hang ? 0.3 - et : 0.6 + 0.4 * Math.abs(G + et)));
      }
      (l.push(At, At + 1, At + 2, At, At + 2, At + 3), v++);
    }
  }
  let m = new THREE.BufferGeometry();
  for (let [p, x, _] of [
    ['position', r, 3],
    ['normal', o, 3],
    ['uv', a, 2],
    ['aT', c, 3],
  ])
    m.setAttribute(p, new THREE.Float32BufferAttribute(x, _));
  return (m.setIndex(l), (m.userData.n = v), m);
}

/**
 * Trunk and branches for a species: a tapering trunk with root flares, a branch to every canopy
 * lobe and twigs. `lowDetail` (1) builds the simplified far version; bamboo gets a clump of stalks.
 */
function buildWoodGeometry(i, t, e) {
  let n = new GeoBuilder(),
    s = mulberry32(e);
  if (i.trunk)
    if (i.name === 'bamboo')
      for (let r = 0; r < (t ? 5 : 11); r++) {
        let o = s() * 6.28,
          a = s() * 1.5,
          c = Math.cos(o) * a,
          l = Math.sin(o) * a,
          h = 8 + s() * 4;
        n.tube(
          [
            [c, 0, l],
            [c * 1.1, h * 0.5, l * 1.1],
            [c * 1.6, h, l * 1.6],
          ],
          (u) => 0.11 * (1 - 0.6 * u),
          i.bark,
          1,
          t ? 4 : 6,
          4,
        );
      }
    else {
      let r = i.balls,
        o = r.reduce((u, d) => (d[1] > u[1] ? d : u)),
        a = i.trunk,
        c = (s() - 0.5) * 1.2,
        l = Math.min(...r.map((u) => u[1] - u[4])),
        h = v3(c * 0.7, l * 0.75, (s() - 0.5) * 0.8);
      if (
        (n.tube(
          [
            [0, -1.2, 0],
            [c * 0.25, l * 0.3, 0],
            h,
            [o[0] * 0.6, (l + o[1]) / 2, o[2] * 0.6],
            [o[0], o[1], o[2]],
          ],
          (u) => a * (1.25 - 1.12 * u) * (1 + 0.9 * Math.max(0, 1 - u * 9)),
          i.bark,
          1,
          t ? 5 : 9,
          t ? 6 : 14,
        ),
        !t)
      )
        for (let u = 0; u < 5; u++) {
          let d = u * 1.256 + s();
          n.tube(
            [
              [0, 0.55, 0],
              [Math.cos(d) * a * 1.4, 0.12, Math.sin(d) * a * 1.4],
              [Math.cos(d) * a * 3, -0.35, Math.sin(d) * a * 3],
            ],
            (f) => a * 0.42 * (1 - 0.75 * f),
            i.bark,
            1,
            5,
            4,
          );
        }
      for (let u of r)
        if (u !== o) {
          let d = i.name === 'pine' ? u[1] - 0.5 : lerp(h.y, u[1], 0.12 + 0.2 * s()),
            f = i.name === 'pine' ? v3(h.x * 0.8, d, h.z * 0.8) : h.clone().setY(d);
          if (
            (n.tube(
              [f, [(f.x + u[0]) * 0.55, lerp(d, u[1], 0.35), (f.z + u[2]) * 0.55], [u[0], u[1] - 0.1, u[2]]],
              (g) => a * 0.46 * (1 - 0.72 * g),
              i.bark,
              1,
              t ? 3 : 6,
              t ? 3 : 7,
            ),
            !t)
          )
            for (let g = 0; g < 3; g++) {
              let v = s() * 6.28;
              n.tube(
                [
                  [u[0] * 0.8, u[1] - 0.4, u[2] * 0.8],
                  [
                    u[0] + Math.cos(v) * u[3] * 0.8,
                    u[1] + (s() - 0.2) * u[4] * 0.6,
                    u[2] + Math.sin(v) * u[3] * 0.8,
                  ],
                ],
                (m) => a * 0.15 * (1 - 0.6 * m),
                i.bark,
                1,
                4,
                3,
              );
            }
        }
    }
  return (n.p.length || n.box(0.02, 0.02, 0.02, 0, -2, 0, i.bark, 1, 0), n.geo());
}

/** GLSL: `place()` applies the instance transform (iA = position + scale, iB.x = yaw); `sway()` bends the tree in the wind and shoves it away from the plane. */
const GLSL_TREE = `attribute vec4 iA,iB;vec3 place(vec3 p,out mat2 R){float c=cos(iB.x),s=sin(iB.x);R=mat2(c,s,-s,c);p*=iA.w;p.xz=R*p.xz;return p+iA.xyz;}
vec3 sway(vec3 w,float k,float ph,float fl){vec2 d=vec2(.83,.55);float g=gust(iA.xz),t=uTime;float h=max(w.y-iA.y,0.);float b=h*h*.0032*(g*.9+.12*sin(t*1.7+iB.w*6.28))*k;w.xz+=d*b;w.xz+=vec2(sin(t*5.1+ph*40.),cos(t*4.3+ph*31.))*(.03+.07*g)*fl;w.y+=sin(t*6.3+ph*23.)*(.02+.06*g)*fl;
 vec3 hv=w-uHero.xyz;float hd=dot(hv,hv);w+=normalize(hv+1e-3)*1.1*exp(-hd*.045)*fl*uHero.w;return w;}`;

/** Leaf vertex shader: instance transform, wind sway, and the fade range (uFade) used to dissolve far trees. */
const LEAF_VERTEX = `${GLSL_BASE}${GLSL_TREE}attribute vec3 aT;varying vec3 vW,vN;varying vec2 vU;varying vec4 vT;uniform vec2 uFade;void main(){mat2 R;vec3 w=place(position,R);w=sway(w,1.,aT.y,aT.z);vW=w;vN=vec3(normal.x,normal.y,normal.z);vN.xz=R*vN.xz;vU=uv;vT=vec4(aT.x,iB.y,iB.z,aT.y);gl_Position=projectionMatrix*viewMatrix*vec4(w,1.);}`;

/** GLSL: `leafCol()` maps the atlas shade value through the species palette and tints it per tree; `leafLight()` adds translucency toward the sun and a rim light. */
const GLSL_LEAF_COLOR = `uniform vec3 uPal[3];
vec3 leafCol(float t,vec2 hue,float tone2){t=t+(tone2-.5)*.42;vec3 c=mix(uPal[0],uPal[1],smoothstep(.02,.50,t));c=mix(c,uPal[2],smoothstep(.50,1.02,t));c*=mix(vec3(.90,1.02,1.12),vec3(1.14,1.0,.80),clamp(hue.x*.45+hue.y*.65,0.,1.));return c;}
vec3 leafLight(vec3 c,vec3 n,vec3 V,float vis,float ao,float bl){vec3 o=paint(c,n,vis,ao);float nd=dot(n,uSun);float tr=pow(max(dot(-V,uSun),0.),2.5);o+=c*uSunCol*vis*(tr*.85+.16*smoothstep(.2,-.6,nd));float rim=pow(1.-max(dot(n,V),0.),2.5)*smoothstep(-.1,.6,nd);o+=uSunCol*(c*.45+.05)*rim*vis*.6;return o;}
`;

/** Leaf fragment shader: alpha-tested atlas with distance sharpening, a dithered fade-in, palette colouring, blossom tint (uBl) and painterly lighting. */
const LEAF_FRAGMENT = `${GLSL_LIGHTING}${GLSL_LEAF_COLOR}uniform sampler2D tLeaf;uniform vec2 uFade;uniform float uBl;varying vec3 vW,vN;varying vec2 vU;varying vec4 vT;void main(){vec4 x=texture(tLeaf,vU);vec2 sz=vec2(2048.,1024.);float lod=.5*log2(max(dot(dFdx(vU*sz),dFdx(vU*sz)),dot(dFdy(vU*sz),dFdy(vU*sz)))+1e-6);float a=x.a*(1.+max(lod,0.)*.28);vec3 V=uCam-vW;float d=length(V);V/=d;
 float nr=smoothstep(1.2,5.5,d);float dz=h12(floor(gl_FragCoord.xy)+3.);if(dz>nr)discard;if(uFade.y>0.&&dz<smoothstep(uFade.x,uFade.y,d))discard;a=(a-.5)/max(fwidth(a),.08)+.5;if(a<.06)discard;
 vec3 n=normalize(vN);float t=x.r*.72+vT.x*.62;vec3 c=leafCol(t,vec2(x.g,vT.z),vT.y);if(uBl<.5)c=mix(c,vec3(.16,.09,.07),x.b*.85);else c=mix(c,mix(vec3(.16,.09,.09),c,smoothstep(.95,.55,x.b)),1.);float vis=sunVis(vW,n);float ao=.48+.62*clamp(vT.x+.25,0.,1.);vec3 o=leafLight(c,n,V,vis*mix(.55,1.,smoothstep(-.1,.45,vT.x)),ao,uBl);gl_FragColor=vec4(air(o,vW),clamp(a,0.,1.));}`;

/** Trunk / branch vertex shader: instance transform and sway. */
const WOOD_VERTEX = `${GLSL_BASE}${GLSL_TREE}attribute vec3 color;varying vec3 vW,vN,vC,vP;void main(){mat2 R;vec3 w=place(position,R);w=sway(w,1.,0.,0.);vP=position;vW=w;vN=normal;vN.xz=R*vN.xz;vC=color;gl_Position=projectionMatrix*viewMatrix*vec4(w,1.);}`;

/** Bark fragment shader: brush-stroke grain, moss near the base and a dithered fade-in close to the camera. */
const WOOD_FRAGMENT = `${GLSL_LIGHTING}varying vec3 vW,vN,vC,vP;void main(){vec3 n=normalize(vN);float d=length(uCam-vW);if(h12(floor(gl_FragCoord.xy)+3.)>smoothstep(1.2,4.5,d))discard;float b=texture(tBrush,vec2(vP.y*.10,atan(vP.x,vP.z)*.32)).r,b2=texture(tN,vec2(atan(vP.x,vP.z)*.6,vP.y*.12)).b;vec3 c=vC*(.55+.75*b)*(1.-.35*smoothstep(.5,.8,b2));c=mix(c,vec3(.20,.36,.10),smoothstep(.25,.6,-n.x*.6+b-.35)*smoothstep(4.5,.5,vP.y)*.7);float vis=sunVis(vW,n);gl_FragColor=vec4(air(paint(c,n,vis,.8),vW),1.);}`;

/** Depth-only leaf shader for the shadow passes (same alpha test, coarser mip). */
const LEAF_DEPTH_FRAGMENT =
  'uniform sampler2D tLeaf;varying vec2 vU;void main(){if(textureLod(tLeaf,vU,1.5).a<.42)discard;}';

/**
 * Bakes the far-tree impostor atlas once at start-up: for each of the 7 tree species, 8 azimuths
 * x 2 elevations of the detailed model are rendered into a 1152 x 2016 two-attachment target
 * (colour / height in one, normal in the other). Returns { kinds (per-species geometry, materials,
 * half height and centre), imp, impMirror (impostor materials) }.
 */
function bakeTreeImpostors(i, t) {
  let e = TREE_SPECIES.map((g, v) => {
      let m = withShared({
          tLeaf: { value: t },
          uPal: { value: g.pal },
          uFade: { value: new THREE.Vector2(0, 0) },
          uBl: { value: g.leaf === 1 || g.leaf === 6 ? 1 : 0 },
        }),
        p = { ...m, uFade: { value: new THREE.Vector2(205, 235) } },
        x = (_) =>
          new THREE.ShaderMaterial({
            vertexShader: LEAF_VERTEX,
            fragmentShader: LEAF_FRAGMENT,
            uniforms: _,
            side: THREE.DoubleSide,
            alphaToCoverage: !0,
          });
      return {
        ...g,
        leaf0: buildLeafGeometry(g, g.n, 1, 11 + v),
        leaf1: buildLeafGeometry(g, Math.round(g.n * 0.27), 1.75, 40 + v),
        wood0: buildWoodGeometry(g, 0, 7 + v),
        wood1: buildWoodGeometry(g, 1, 7 + v),
        lm0: x(m),
        lm1: x(p),
        wm: new THREE.ShaderMaterial({
          vertexShader: WOOD_VERTEX,
          fragmentShader: WOOD_FRAGMENT,
          uniforms: withShared(),
        }),
        dm: new THREE.ShaderMaterial({
          vertexShader: LEAF_VERTEX,
          fragmentShader: LEAF_DEPTH_FRAGMENT,
          uniforms: m,
          side: THREE.DoubleSide,
          colorWrite: !1,
        }),
        dw: new THREE.ShaderMaterial({
          vertexShader: WOOD_VERTEX,
          fragmentShader: 'void main(){}',
          uniforms: m,
          side: THREE.DoubleSide,
          colorWrite: !1,
        }),
      };
    }),
    n = 144,
    s = 8,
    r = 7,
    o = new THREE.WebGLRenderTarget(n * s, n * r * 2, {
      count: 2,
      depthBuffer: !0,
      samples: 4,
      generateMipmaps: !0,
      minFilter: THREE.LinearMipmapLinearFilter,
      magFilter: THREE.LinearFilter,
    }),
    a = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 100),
    c = new THREE.Scene();
  i.setRenderTarget(o);
  let l = i.getClearAlpha();
  (i.setClearColor(0, 0), i.clear());
  let h =
    'attribute vec3 aT;varying vec3 vN;varying vec2 vU;varying float vT;void main(){vN=normal;vU=uv;vT=aT.x;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}';
  o.scissorTest = !0;
  for (let g = 0; g < r; g++) {
    let v = e[g],
      m = new THREE.ShaderMaterial({
        glslVersion: THREE.GLSL3,
        side: THREE.DoubleSide,
        uniforms: { tLeaf: { value: t } },
        vertexShader: h.replace(/varying/g, 'out').replace('attribute', 'in'),
        fragmentShader:
          'precision highp float;uniform sampler2D tLeaf;in vec3 vN;in vec2 vU;in float vT;layout(location=0) out vec4 a;layout(location=1) out vec4 b;void main(){vec4 x=texture(tLeaf,vU);if(x.a<.35)discard;a=vec4(clamp((x.r*.72+vT*.62)*.6+.2,0.,1.),x.g,0.,1.);b=vec4(normalize(vN)*.5+.5,1.);}',
      }),
      p = new THREE.ShaderMaterial({
        glslVersion: THREE.GLSL3,
        vertexShader:
          'out vec3 vN;void main(){vN=normal;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
        fragmentShader:
          'precision highp float;in vec3 vN;layout(location=0) out vec4 a;layout(location=1) out vec4 b;void main(){a=vec4(.35,.5,1.,1.);b=vec4(normalize(vN)*.5+.5,1.);}',
      }),
      x = new THREE.Mesh(v.leaf0, m),
      _ = new THREE.Mesh(v.wood0, p);
    ((x.frustumCulled = _.frustumCulled = !1), c.add(x, _));
    let y = (v.half = v.h * 0.58 + 1),
      S = (v.cy = v.h * 0.52);
    for (let E = 0; E < 2; E++)
      for (let w = 0; w < s; w++) {
        let A = (w / s) * 6.28318,
          M = E ? 0.85 : 0.16;
        ((a.left = -y),
          (a.right = y),
          (a.top = y),
          (a.bottom = -y),
          a.position.set(
            Math.sin(A) * Math.cos(M) * 40,
            S + Math.sin(M) * 40,
            Math.cos(A) * Math.cos(M) * 40,
          ),
          a.lookAt(0, S, 0),
          a.updateProjectionMatrix(),
          o.viewport.set(w * n, (g * 2 + E) * n, n, n),
          o.scissor.set(w * n, (g * 2 + E) * n, n, n),
          i.setRenderTarget(o),
          i.render(c, a));
      }
    c.remove(x, _);
  }
  ((o.scissorTest = !1), i.setRenderTarget(null), i.setClearColor(0, l));
  for (let g of o.textures) g.anisotropy = 2;
  let u = `${GLSL_BASE}attribute vec4 iA,iB;attribute vec2 iC;varying vec3 vW,vB;varying vec2 vU;varying vec4 vT;varying float vR;uniform vec2 uHalf[${r}];uniform float uNear;void main(){int k=int(iC.x+.5);vec2 hf=uHalf[k];vec3 c=iA.xyz+vec3(0.,hf.y*iA.w,0.);vec3 V=uCam-c;float d=length(V);V/=d;float H=hf.x*iA.w;vec3 X=normalize(vec3(V.z,0.,-V.x));float el=asin(clamp(V.y,-1.,1.));float e=step(.5,el);vec3 Y=normalize(cross(V,X));Y=normalize(mix(vec3(0.,1.,0.),Y,.35+.65*e));
   float az=atan(V.x,V.z)+iB.x;float v=floor(mod(az/6.28318*8.+.5,8.));vec3 w=c+(X*position.x+Y*position.y)*H;float g=gust(iA.xz);w.xz+=vec2(.83,.55)*g*.35*(position.y*.5+.5);vW=w+V*H*.35;vB=c;vR=iB.x;vU=vec2((v+position.x*.485+.5)/8.,(float(k)*2.+e+position.y*.485+.5)/${(r * 2).toFixed(1)});vT=vec4(iC.x,iB.y,iB.z,position.y);gl_Position=projectionMatrix*viewMatrix*vec4(w,1.);if(d<uNear-34.)gl_Position=vec4(2.,2.,2.,1.);}`,
    d = `${GLSL_LIGHTING}uniform sampler2D tA,tB;uniform vec3 uPals[${r * 3}],uBark[${r}];uniform float uNear;varying vec3 vW,vB;varying vec2 vU;varying vec4 vT;varying float vR;vec3 uPal[3];void main(){vec4 a=texture(tA,vU);float al=a.a*1.25;if(al<.42)discard;float d=length(uCam-vB);if(uNear>0.&&h12(floor(gl_FragCoord.xy)+3.)>smoothstep(uNear-30.,uNear,d))discard;int k=int(vT.x+.5);a.rgb/=max(a.a,.2);vec3 n=texture(tB,vU).rgb/max(a.a,.2)*2.-1.;float c0=cos(vR),s0=sin(vR);n.xz=mat2(c0,s0,-s0,c0)*n.xz;n=normalize(n);float t=(a.r-.2)/.6+(vT.y-.5)*.42;vec3 p0=uPals[k*3],p1=uPals[k*3+1],p2=uPals[k*3+2];vec3 c=mix(p0,p1,smoothstep(.02,.50,t));c=mix(c,p2,smoothstep(.50,1.02,t));c*=mix(vec3(.90,1.02,1.12),vec3(1.14,1.,.80),clamp(a.g*.45+vT.z*.65,0.,1.));c=mix(c,uBark[k],a.b);
   vec3 V=normalize(uCam-vW);float vis=sunVisFar(vW+vec3(0.,1.5,0.),n);vis=mix(vis,1.,.25);vec3 o=paint(c,n,vis,.62+.4*smoothstep(-.8,.6,vT.w));float nd=dot(n,uSun),tr=pow(max(dot(-V,uSun),0.),2.5);o+=c*uSunCol*vis*(tr*.8+.12*smoothstep(.2,-.6,nd));o+=uSunCol*(c*.45+.05)*pow(1.-max(dot(n,V),0.),2.5)*smoothstep(-.1,.6,nd)*vis*.5;gl_FragColor=vec4(air(o,vW),1.);}`,
    f = withShared({
      tA: { value: o.textures[0] },
      tB: { value: o.textures[1] },
      uPals: { value: e.slice(0, r).flatMap((g) => g.pal) },
      uBark: { value: e.slice(0, r).map((g) => colorOf(g.bark)) },
      uHalf: { value: e.slice(0, r).map((g) => new THREE.Vector2(g.half, g.cy)) },
      uNear: { value: 235 },
    });
  return {
    kinds: e,
    imp: new THREE.ShaderMaterial({ vertexShader: u, fragmentShader: d, uniforms: f }),
    impMirror: new THREE.ShaderMaterial({
      vertexShader: u,
      fragmentShader: d,
      uniforms: { ...f, uNear: { value: 0 } },
    }),
  };
}

/** Species name -> index in TREE_SPECIES. */
const SPECIES_INDEX = Object.fromEntries(TREE_SPECIES.map((i, t) => [i.name, t]));

/**
 * Scatters the forest over the valley and the hills: trees on a jittered grid where the slope is
 * gentle and nothing blocks them (flight corridor, roads, water, village, shrine hill, cliff
 * stream), species chosen by region and noise (cherry groves near the start and around the
 * overlook, willows by the water, pines and elms on the hills, bamboo belts, bushes and azaleas
 * along the corridor edges and on the shrine terraces). `i` is the terrain height function,
 * `t(x, z, r)` an extra blocker, `e` garden spots on the cliff. Returns [{ k, x, y, z, s, rot, tone, hue, ph }].
 */
export function placeForest(i, t = () => !1, e = []) {
  let n = mulberry32(404),
    s = [],
    r = (h, u, d, f, g = n() * 6.28) => {
      let v = TREE_SPECIES[h],
        m = i(u, d),
        p = Math.max(...v.balls.map((_) => Math.hypot(_[0], _[2]) + _[3])) * f,
        x = nearestPath(u, d);
      return x.d < p + 14 &&
        (nearestPath(u, d, m + v.h * 0.62 * f).d <
          p * 0.82 + (v.name === 'bush' || v.name === 'azalea' ? 2.4 : 3.6) ||
          (x.d < 5.2 && x.y < m + v.h * f + 2.5))
        ? !1
        : (s.push({
            k: h,
            x: u,
            y: m - 0.15,
            z: d,
            s: f,
            rot: g,
            tone: clamp(0.5 + (fbm2D(u * 0.03, d * 0.03, 2) - 0.45) * 1.3 + (n() - 0.5) * 0.5),
            hue: n(),
            ph: n(),
          }),
          !0);
    },
    o = (h, u, d) =>
      roadClearance(h, u) > 1.6 + d &&
      (u > 235 || Math.min(villageMeadow(h, u), riverNorthDist(h, u) - 8) > 1.2 + d * 0.3) &&
      !(u > 205 && u < 400 && riceMask(h, u) > 0.2) &&
      (u < 190 || u > 480 || upperRiverDist(h, u) > 7 + d * 0.5) &&
      Math.hypot(h - OVERLOOK.x, u - OVERLOOK.z) > 37 + d &&
      Math.hypot(h - ISLAND.x, u - ISLAND.z) > 13 &&
      !(Math.abs(u - WATERFALL.z) < 20 && h > -56 && h < 10) &&
      distToPolyline(h, u, WATERFALL_STREAM) > 9 &&
      !t(h, u, d) &&
      !onShrineHill(h, u, i(h, u), d),
    a = (h, u) => Math.hypot(i(h + 2, u) - i(h - 2, u), i(h, u + 2) - i(h, u - 2)) / 4,
    c = (h, u, d) => {
      for (let f = u[2]; f < u[3]; f += h)
        for (let g = u[0]; g < u[1]; g += h) {
          let v = g + (n() - 0.5) * h * 0.95,
            m = f + (n() - 0.5) * h * 0.95,
            p = nearestPath(v, m).d;
          if (d && p < 1e8 && Math.hypot(v, m) < 900 && !(v < -520 || v > 560)) continue;
          let x = i(v, m);
          if (x < 0.9 || Math.hypot(v, m) > 1080) continue;
          let _ = villageMask(v, m);
          if ((v > -300 && v < 420 && m > -440 && m < 900 && !o(v, m, 2.5)) || a(v, m) > 1.15) continue;
          let S = fbm2D(v * 0.0105 + 20, m * 0.0105 + 3, 4),
            E = fbm2D(v * 0.02 + 70, m * 0.02, 3),
            w = m > 585 && x > 90,
            A = smoothstep(0.36, 0.52, S);
          if (
            (w && (A = nearestPath(v, m).d < 60 ? 0.85 : 0.55 + 0.4 * A),
            _ > 0.02 && (A = 0.1),
            v > 160 && m < -110 && m > -340 && (A = 0.92),
            m < -370 && (A = Math.max(A, 0.8)),
            x > 60 && !w && (A = Math.max(A, 0.62)),
            m > 400 && m < 600 && v > 20 && (A = Math.max(A, 0.8)),
            n() > A * (d ? 0.95 : 0.86) + 0.03)
          )
            continue;
          let M = m < 235 ? villageMeadow(v, m) : 99,
            b = n(),
            C;
          (w
            ? (C =
                b < 0.66
                  ? SPECIES_INDEX.cherry
                  : b < 0.78
                    ? SPECIES_INDEX.maple
                    : b < 0.9
                      ? SPECIES_INDEX.pine
                      : SPECIES_INDEX.oak)
            : M < 16 && b < 0.38
              ? (C = SPECIES_INDEX.willow)
              : E > 0.56
                ? (C = b < 0.75 ? SPECIES_INDEX.cherry : SPECIES_INDEX.oak)
                : E < 0.3
                  ? (C = b < 0.7 ? SPECIES_INDEX.pine : SPECIES_INDEX.elm)
                  : E > 0.5 && b < 0.55
                    ? (C = SPECIES_INDEX.maple)
                    : E > 0.34 && E < 0.375 && x < 60
                      ? (C = SPECIES_INDEX.bamboo)
                      : (C =
                          b < 0.42
                            ? SPECIES_INDEX.oak
                            : b < 0.72
                              ? SPECIES_INDEX.elm
                              : b < 0.88
                                ? SPECIES_INDEX.pine
                                : b < 0.95
                                  ? SPECIES_INDEX.cherry
                                  : SPECIES_INDEX.maple),
            r(C, v, m, (0.78 + 0.5 * n()) * (_ > 0.02 ? 0.75 : 1)));
        }
    };
  (c(8.2, [-520, 560, -500, 900], !1), c(15, [-1080, 1080, -1080, 1080], !0));
  let l = [
    [3, 760, -7.2],
    [8, 735, 6.8],
    [0, 712, -6.8],
    [0, 694, 6.4],
    [0, 672, -6.6],
    [0, 655, 6.6],
    [0, 640, -7.5],
    [0, 628, 7.4],
  ];
  for (let [, h, u] of l) {
    let d = 0,
      f = 1e9;
    for (let p = -40; p < 70; p++) {
      let x = nearestPath(p, h).d;
      x < f && ((f = x), (d = p));
    }
    let g = i(d + u, h),
      v = nearestPath(d, h).y - 0.5,
      m = Math.min(1.75, (v - g) / 6);
    s.push({
      k: SPECIES_INDEX.cherry,
      x: d + u,
      y: g - 0.2,
      z: h,
      s: m,
      rot: n() * 6,
      tone: 0.55 + 0.3 * n(),
      hue: n(),
      ph: n(),
    });
  }
  for (let h = -480; h < 900; h += 5)
    for (let u = -220; u < 420; u += 5) {
      let d = u + (n() - 0.5) * 5,
        f = h + (n() - 0.5) * 5;
      if (nearestPath(d, f).d > 75 || !o(d, f, 0) || i(d, f) < 0.7 || a(d, f) > 1.3) continue;
      let m = fbm2D(d * 0.04 + 9, f * 0.04, 3);
      n() > smoothstep(0.4, 0.62, m) * 0.75 + 0.03 ||
        (villageMask(d, f) > 0.25 && n() > 0.2) ||
        r(n() < 0.26 ? SPECIES_INDEX.azalea : SPECIES_INDEX.bush, d, f, 0.7 + 0.9 * n());
    }
  for (let h = OVERLOOK.z - 120; h < OVERLOOK.z + 130; h += 5.4)
    for (let u = OVERLOOK.x - 125; u < OVERLOOK.x + 125; u += 5.4) {
      let d = u + (n() - 0.5) * 4.6,
        f = h + (n() - 0.5) * 4.6,
        g = Math.hypot(d - OVERLOOK.x, f - OVERLOOK.z);
      if (g > 122 || !o(d, f, 1.2) || t(d, f, 3) || i(d, f) < 0.9 || a(d, f) > (g < 80 ? 2.4 : 1.2)) continue;
      let m = fbm2D(d * 0.022 + 4, f * 0.022 + 40, 3),
        p = n();
      m > 0.47 && p < 0.62
        ? r(n() < 0.7 ? SPECIES_INDEX.cherry : SPECIES_INDEX.maple, d, f, 0.62 + 0.32 * n())
        : p < 0.8 && r(n() < 0.62 ? SPECIES_INDEX.azalea : SPECIES_INDEX.bush, d, f, 0.8 + 0.9 * n());
    }
  for (let h of e) {
    let u = h.garden
      ? h.big
        ? n() < 0.6
          ? SPECIES_INDEX.cherry
          : SPECIES_INDEX.pine
        : n() < 0.42
          ? SPECIES_INDEX.azalea
          : SPECIES_INDEX.bush
      : h.big
        ? n() < 0.5
          ? SPECIES_INDEX.pine
          : SPECIES_INDEX.maple
        : n() < 0.12
          ? SPECIES_INDEX.azalea
          : SPECIES_INDEX.bush;
    s.push({
      k: u,
      x: h.x,
      y: h.y,
      z: h.z,
      s: h.big ? h.s * 0.42 : h.s * 1.15,
      rot: n() * 6,
      tone: 0.35 + 0.5 * n(),
      hue: n(),
      ph: n(),
    });
  }
  return s;
}

/**
 * The forest: per species an instanced detailed mesh (near), a simplified mesh (mid range) and a
 * shadow proxy, plus one impostor mesh for every trunk-bearing tree beyond ~235 m. Every frame
 * `update(camera, planePos)` culls by cell and frustum and uploads the visible instances.
 */
export const Forest = class {
  /** Canopy collision: returns the tree whose crown contains `pos` (grown by `pad` metres), or null. */
  hit(t, e = 0.6) {
    let n = Math.floor(t.x / this.C),
      s = Math.floor(t.z / this.C);
    for (let r = n - 1; r <= n + 1; r++)
      for (let o = s - 1; o <= s + 1; o++)
        for (let a of this.cells.get(`${r},${o}`) || []) {
          let c = this.R[a.k],
            l = t.x - a.x,
            h = t.z - a.z,
            u = c.r * a.s + e;
          if (l * l + h * h < u * u && Math.abs(t.y - a.y - c.y * a.s) < c.h * a.s + e)
            return { x: a.x, z: a.z, pink: c.leaf, d: Math.hypot(l, h), r: u };
        }
    return null;
  }
  constructor(t, e, n, s) {
    let { kinds: r, imp: o, impMirror: a } = bakeTreeImpostors(t, n);
    ((this.kinds = r),
      (this.T = s),
      (this.R = TREE_SPECIES.map((p) => ({
        y: p.balls.reduce((x, _) => x + _[1], 0) / p.balls.length,
        r: Math.max(...p.balls.map((x) => Math.hypot(x[0], x[2]) + x[3])) * 0.82,
        h: p.h * 0.42,
        leaf: p.name === 'cherry' || p.name === 'azalea' ? 1 : 0,
      }))));
    let c = 260,
      l = 2600;
    ((this.cells = new Map()),
      (this.C = 32),
      s.forEach((p, x) => {
        let _ = `${Math.floor(p.x / this.C)},${Math.floor(p.z / this.C)}`;
        (this.cells.get(_) || this.cells.set(_, []).get(_)).push(p);
      }));
    let h = (p, x, _, y, S) => {
        let E = new THREE.InstancedBufferGeometry();
        for (let M in p.attributes) E.setAttribute(M, p.attributes[M]);
        E.setIndex(p.index);
        let w = new THREE.InstancedInterleavedBuffer(new Float32Array(_ * 8), 8);
        (w.setUsage(THREE.DynamicDrawUsage),
          E.setAttribute('iA', new THREE.InterleavedBufferAttribute(w, 4, 0)),
          E.setAttribute('iB', new THREE.InterleavedBufferAttribute(w, 4, 4)),
          (E.instanceCount = 0));
        let A = new THREE.Mesh(E, x);
        if (((A.frustumCulled = !1), y)) {
          A.layers.disableAll();
          for (let M of y) A.layers.enable(M);
        }
        return (e.add(A), { m: A, b: w, g: E, n: 0, max: _ });
      },
      u = (p, x, _, y) => {
        let S = new THREE.InstancedBufferGeometry();
        for (let w in x.attributes) S.setAttribute(w, x.attributes[w]);
        (S.setIndex(x.index),
          S.setAttribute('iA', p.g.attributes.iA),
          S.setAttribute('iB', p.g.attributes.iB),
          (S.instanceCount = 0));
        let E = new THREE.Mesh(S, _);
        if (((E.frustumCulled = !1), y)) {
          E.layers.disableAll();
          for (let w of y) E.layers.enable(w);
        }
        return (e.add(E), (p.also ||= []).push(S), E);
      };
    ((this.L = r.map((p) => {
      let x = !p.trunk,
        _ = h(p.leaf0, p.lm0, x ? 900 : c),
        y = h(p.leaf1, p.lm1, x ? 2600 : l),
        S = h(p.leaf1, p.dm, 900, [3]);
      return (
        u(_, p.wood0, p.wm),
        u(y, p.wood1, p.wm),
        x || u(S, p.wood1, p.dw, [3]),
        { a: _, b: y, s: S, small: x }
      );
    })),
      (this.bakeMeshes = r.map((p, x) => {
        let _ = s.filter((S) => S.k === x && Math.hypot(S.x - 30, S.z - 160) < 760),
          y = h(p.leaf1, p.dm, Math.max(1, _.length), [4]);
        return (_.forEach((S) => this.put(y, S)), this.flush(y), y.m);
      })));
    let d = s.filter((p) => r[p.k].trunk),
      f = new THREE.InstancedBufferGeometry();
    (f.setAttribute(
      'position',
      new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3),
    ),
      f.setIndex([0, 1, 2, 0, 2, 3]));
    let g = new Float32Array(d.length * 4),
      v = new Float32Array(d.length * 4),
      m = new Float32Array(d.length * 2);
    (d.forEach((p, x) => {
      (g.set([p.x, p.y, p.z, p.s], x * 4),
        v.set([p.rot, p.tone, p.hue, p.ph], x * 4),
        m.set([p.k, 0], x * 2));
    }),
      f.setAttribute('iA', new THREE.InstancedBufferAttribute(g, 4)),
      f.setAttribute('iB', new THREE.InstancedBufferAttribute(v, 4)),
      f.setAttribute('iC', new THREE.InstancedBufferAttribute(m, 2)),
      (f.instanceCount = d.length),
      (this.far = new THREE.Mesh(f, o)),
      (this.far.frustumCulled = !1),
      e.add(this.far),
      (this.farM = new THREE.Mesh(f, a)),
      (this.farM.frustumCulled = !1),
      this.farM.layers.set(1),
      e.add(this.farM),
      (this.fr = new THREE.Frustum()),
      (this.pm = new THREE.Matrix4()),
      (this.sp = new THREE.Sphere()),
      (this.count = d.length));
  }
  put(t, e) {
    if (t.n >= t.max) return;
    let n = t.b.array,
      s = t.n++ * 8;
    ((n[s] = e.x),
      (n[s + 1] = e.y),
      (n[s + 2] = e.z),
      (n[s + 3] = e.s),
      (n[s + 4] = e.rot),
      (n[s + 5] = e.tone),
      (n[s + 6] = e.hue),
      (n[s + 7] = e.ph));
  }
  flush(t) {
    t.g.instanceCount = t.n;
    for (let e of t.also || []) e.instanceCount = t.n;
    (t.b.clearUpdateRanges(), t.b.addUpdateRange(0, t.n * 8), (t.b.needsUpdate = !0));
  }
  /** Removes the temporary meshes that were only needed to bake the static shadow map. */
  baked() {
    for (let t of this.bakeMeshes) (t.parent.remove(t), t.geometry.dispose());
  }
  /** Per frame: picks the instances to draw for the camera and for the near shadow map (around the plane). */
  update(t, e) {
    for (let f of this.L) f.a.n = f.b.n = f.s.n = 0;
    let n = 236,
      s = this.C,
      r = t.position.x,
      o = t.position.y,
      a = t.position.z;
    this.fr.setFromProjectionMatrix(this.pm.multiplyMatrices(t.projectionMatrix, t.matrixWorldInverse));
    let c = this.sp,
      l = Math.floor((r - n) / s),
      h = Math.floor((r + n) / s),
      u = Math.floor((a - n) / s),
      d = Math.floor((a + n) / s);
    for (let f = l; f <= h; f++)
      for (let g = u; g <= d; g++) {
        let v = this.cells.get(`${f},${g}`);
        if (!v) continue;
        let m = (f + 0.5) * s,
          p = (g + 0.5) * s;
        if (Math.hypot(m - r, p - a) > n + 24) continue;
        (c.center.set(m, v[0].y + 8, p), (c.radius = 48));
        let _ = this.fr.intersectsSphere(c),
          y = Math.hypot(m - e.x, p - e.z);
        if (!(!_ && y > 130))
          for (let S of v) {
            let E = this.L[S.k],
              w = Math.hypot(S.x - r, S.y + 6 - o, S.z - a),
              A = this.kinds[S.k].h * S.s;
            (y < 135 && this.put(E.s, S),
              !(!_ || w > n) &&
                (c.center.set(S.x, S.y + A * 0.5, S.z),
                (c.radius = A * 0.75 + 1),
                this.fr.intersectsSphere(c) &&
                  (E.small
                    ? w < 42
                      ? this.put(E.a, S)
                      : w < 190 && this.put(E.b, S)
                    : this.put(w < 62 ? E.a : E.b, S))));
          }
      }
    for (let f of this.L) (this.flush(f.a), this.flush(f.b), this.flush(f.s));
  }
};
