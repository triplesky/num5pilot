// @ts-nocheck
// Village, shrine and props. Ported 1:1 from the original.
// See README.md in this folder for the prop material ids and conventions.
//
// Contents: the instanced prop shader and Instancer · the building parts (roofs, timber frames,
// windows, awnings, lanterns, railings, steps) · ten house types · the vermilion shrine gate ·
// the torii · the island and the bridge · street props · the waterfall cliff · the shrine hill ·
// all placement code.
import * as THREE from 'three';
import {
  GLSL_BASE,
  GLSL_LIGHTING,
  GeoBuilder,
  depthOnlyMaterial,
  fbm2D,
  lerp,
  mulberry32,
  smoothstep,
  v3,
  valueNoise2D,
  withShared,
} from './core';
import { BRIDGE, ISLAND, LANTERN_STREET, OVERLOOK, TORII_GATES, nearestPath } from './course';
import {
  VILLAGE_ROADS,
  WATERFALL,
  riverNorthDist,
  roadClearance,
  terrainHeight,
  villageMask,
  villageMeadow,
} from './terrain';

/**
 * Vertex shader for every instanced prop (houses, shrine, torii, trees of the village, street props).
 * Per instance: iA = position (xyz) + uniform scale (w); iB = yaw, hue, tint, seed.
 * Per vertex: `color`, aM = [material id, ao], uv. The SWING define (hanging lamps) and the BOB
 * define (boats) animate the vertices; the plane pushes tall grass-like props aside.
 */
const PROP_VERTEX = `${GLSL_BASE}attribute vec4 iA,iB;attribute vec3 color;attribute vec2 aM;varying vec3 vW,vN,vC;varying vec2 vU,vM;varying vec4 vI;
void main(){vec2 hit=vec2(0.);float c=cos(iB.x),s=sin(iB.x);mat2 R=mat2(c,-s,s,c);vec3 p=position*iA.w;
 #ifdef SWING
 {float g=gust(iA.xz),t=uTime*2.1+iB.w*40.;float a=(.10+.22*g)*sin(t+iA.x*.3)+.10*g,b=.10*sin(t*.8+iA.z);p.x+=-p.y*a;p.z+=-p.y*b;vec2 r=iA.xz-uHero.xz,F=uHeroF.xz;float al=dot(r,F),ac=dot(r,vec2(-F.y,F.x)),sw=1.5*exp(-ac*ac/26.)*smoothstep(3.5,-.5,al)*exp(min(al,0.)*.030)*cos(min(al,0.)*.14)*smoothstep(7.,3.,abs(iA.y-uHero.y));float L=-p.y;p.y=mix(p.y,-L*cos(sw),step(.001,abs(sw)));hit=F*L*sin(sw);}
 #endif
 #ifdef BOB
 {float t=uTime*1.3+iB.w*40.;p.y+=.14*sin(t)+p.x*.05*sin(t*.9+1.)+p.z*.03*sin(t*1.2);}
 #endif
 p.xz=R*p.xz+hit;vec4 w=vec4(p+iA.xyz,1.);vW=w.xyz;vN=normal;vN.xz=R*vN.xz;vC=color;vU=uv;vM=aM;vI=iB;gl_Position=projectionMatrix*viewMatrix*w;}`;

/**
 * Fragment shader for instanced props. The material id (vM.x) selects the surface:
 *   0 plaster wall · 1 wood · 2 roof tiles · 3 stone · 4 glowing paper · 5 cloth · 6 lacquered vermilion ·
 *   7 gold · 8 thatch · 9 foliage · 10 window glass
 * Each branch adds its procedural detail (grain, tile ribs and laps, mortar, wear ...) on top of
 * the shared painterly lighting, with a gloss term, an emissive term for lanterns and a rim light.
 */
const PROP_FRAGMENT = `${GLSL_LIGHTING}varying vec3 vW,vN,vC;varying vec2 vU,vM;varying vec4 vI;
void main(){vec3 V=uCam-vW;float d=length(V);V/=d;vec3 n=normalize(vN);if(dot(n,V)<0.)n=-n;int m=int(vM.x+.5);vec3 c=vC;float gl=.0,em=0.,nr=1.-smoothstep(50.,150.,d);vec3 px=dFdx(vW),py=dFdy(vW);vec2 ux=dFdx(vU),uy=dFdy(vU);float dt=ux.x*uy.y-ux.y*uy.x;vec3 T=(px*uy.y-py*ux.y)*sign(dt);T=normalize(T+1e-6);
 vec2 wq=abs(n.y)>.7?vW.xz:abs(n.x)>abs(n.z)?vW.zy:vW.xy;float b1=texture(tBrush,wq*.16).r-.5,b2=texture(tBrush,wq.yx*.05+vI.w).g-.5,nz=texture(tN,wq*.06+vI.w).r-.5;
 if(m==0){if(c.b<.79){float w=floor(vI.z*6.);c*=w<1.?vec3(1.):w<2.?vec3(1.,.80,.58):w<3.?vec3(1.,.78,.74):w<4.?vec3(.80,.90,1.02):w<5.?vec3(1.,.90,.62):vec3(.86,.95,.80);}c*=mix(vec3(1.02,1.,.94),vec3(.92,.96,1.04),smoothstep(-.2,.2,b2));c*=1.+b1*.12;float st=smoothstep(.1,.45,nz+b2*.5+.15);c=mix(c,c*vec3(.86,.74,.60),st*.35);}
 else if(m==1){float g=texture(tN,vec2(vU.x*.9,vU.y*.10)+vI.w).g-.5,g2=texture(tBrush,vec2(vU.y*.05,vU.x*.5)).r-.5;c*=1.+g*.9+g2*.45;float pl=abs(fract(vU.x*2.2)-.5);c*=mix(1.,.80+.2*smoothstep(0.,.06,pl),nr*.7);}
 else if(m==2){ // tiles: round ribs running down, lapped rows, every tile its own tone
   float k=fract(vI.y*3.7);vec3 sl=vec3(.135,.215,.345),or=vec3(.74,.235,.065),gr=vec3(.11,.30,.30),br=vec3(.34,.165,.10);vec3 rc=vC.r>.5?c:k<.40?sl:k<.72?or:k<.88?gr:br;vec2 u=vU*vec2(2.35,1.9);float rw=floor(u.y);vec2 f=fract(u);float id=h12(vec2(floor(u.x),rw)+vI.w*50.);float rib=sin(f.x*6.2832);
   n=normalize(n+T*cos(f.x*6.2832)*.55*nr);float lap=smoothstep(.0,.22,f.y)*(1.-smoothstep(.86,1.,f.y)*.5);c=rc*(1.+(id-.5)*.46*mix(.35,1.,nr))*mix(1.,(.62+.46*lap)*(.80+.24*rib),mix(.35,1.,nr));c*=1.+b2*.55;c=mix(c,mix(c,vec3(.36,.46,.20),.6),smoothstep(.18,.36,nz+b1*.3)*.45);gl=.22;}
 else if(m==3){vec2 u=vU*vec2(.62,.95);u.x+=.5*mod(floor(u.y),2.)+h11(floor(u.y))*.3;vec2 f=abs(fract(u)-.5);float id=h12(floor(u));float e=smoothstep(.36,.49,max(f.x,f.y)+b1*.08);c*=mix(.74,1.18,id)*(1.+b1*.35);c=mix(c,c*vec3(1.08,.98,.86),step(.5,fract(id*7.)));c=mix(c,vec3(.20,.17,.25),e*.75*mix(.3,1.,nr));c=mix(c,vec3(.20,.38,.11),smoothstep(.12,.40,nz+n.y*.35+b1*.35-.02)*.8);}
 else if(m==4){em=.55;c*=1.+b1*.12;vec2 f=abs(fract(vU*vec2(2.6,2.2))-.5);c=mix(c,vec3(.30,.15,.07),smoothstep(.43,.47,max(f.x,f.y))*nr);}
 else if(m==5){c*=1.+b1*.22;c*=.92+.16*sin(vU.x*9.);}
 else if(m==6){c*=1.+b1*.22+b2*.28;float wr=smoothstep(.14,.30,nz*.9+b1*.35)*.35;c=mix(c,vec3(.80,.27,.14),wr*step(.3,vC.r));gl=.55;}
 else if(m==7){gl=1.1;c*=1.+b1*.2;}
 else if(m==8){float g=texture(tN,vec2(vU.x*1.7,vU.y*.13)).g-.5,g2=texture(tBrush,vec2(vU.y*.09,vU.x*.33)).r-.5;c*=1.+g*.95+g2*.7;c=mix(c,vec3(.30,.42,.12),smoothstep(.16,.34,nz+b2*.35)*.6);float rr=fract(vU.y*.62);c*=.82+.2*smoothstep(0.,.35,rr);}
 else if(m==9){float f=texture(tN,wq*.9).a;c*=.6+.9*smoothstep(.75,.1,f)+b1*.3;n=normalize(n+vec3(b1,b1,nz)*1.2);}
 else if(m==10){c=mix(vec3(.05,.07,.13),skyGrad(reflect(-V,n)*vec3(1,0,1)+vec3(0,.2,0))*.4,.3);}
 float vis=sunVis(vW,n);vec3 o=paint(c,n,vis,vM.y);if(m==0)o+=c*vec3(.05,.03,.075)*(1.-vis);vec3 H=normalize(V+uSun);o+=uSunCol*vis*smoothstep(.2,.9,pow(max(dot(n,H),0.),26.))*gl*.5*(m==7?c:vec3(.6));if(m==7){vec3 R=reflect(-V,n);o+=c*skyGrad(vec3(R.x,abs(R.y),R.z))*.45;}
 o+=c*em*vec3(1.,.72,.40);o+=uSunCol*(c*.35+.03)*pow(1.-max(dot(n,V),0.),3.)*smoothstep(0.,.5,dot(n,uSun))*vis*.45;gl_FragColor=vec4(air(o,vW),1.);}`;

/** Colour material for props; `defines` may add SWING or BOB. */
const propMaterial = (i = {}) =>
  new THREE.ShaderMaterial({
    vertexShader: PROP_VERTEX,
    fragmentShader: PROP_FRAGMENT,
    uniforms: withShared(),
    side: THREE.DoubleSide,
    defines: i,
  });

/** Depth-only twin of `propMaterial` for the shadow passes. */
const propDepthMaterial = (i = {}) =>
  new THREE.ShaderMaterial({
    vertexShader: PROP_VERTEX,
    fragmentShader: 'void main(){}',
    uniforms: withShared(),
    side: THREE.DoubleSide,
    colorWrite: !1,
    defines: i,
  });

/** Cache of material pairs by animation define. */
const propMaterialCache = {};

/** Returns { c: colour material, d: depth material } for an animation name ('' | 'SWING' | 'BOB'). */
const propMaterials = (i) =>
  (propMaterialCache[i] ||= {
    c: propMaterial(i ? { [i]: 1 } : {}),
    d: propDepthMaterial(i ? { [i]: 1 } : {}),
  });

/**
 * Keeps a list of prop instances and, every frame, uploads only those that are visible into a
 * handful of instanced meshes: a detailed one near the camera, a simplified one far away, a
 * reflection mesh for the planar mirror and depth-only proxies for the shadow maps. Static shadow
 * casters are baked once and removed by the world after `bake()`.
 */
export const Instancer = class {
  constructor(t) {
    ((this.s = t),
      (this.k = []),
      (this.baked = []),
      (this.fr = new THREE.Frustum()),
      (this.pm = new THREE.Matrix4()),
      (this.sp = new THREE.Sphere()));
  }
  /** Creates an instanced mesh for `geometry` with room for `capacity` instances, optionally restricted to `layers`. */
  mesh(t, e, n, s) {
    let r = new THREE.InstancedBufferGeometry();
    for (let c in t.attributes) r.setAttribute(c, t.attributes[c]);
    r.setIndex(t.index);
    let o = new THREE.InstancedInterleavedBuffer(new Float32Array(n * 8), 8);
    (o.setUsage(THREE.DynamicDrawUsage),
      r.setAttribute('iA', new THREE.InterleavedBufferAttribute(o, 4, 0)),
      r.setAttribute('iB', new THREE.InterleavedBufferAttribute(o, 4, 4)),
      (r.instanceCount = 0));
    let a = new THREE.Mesh(r, e);
    if (((a.frustumCulled = !1), s)) {
      a.layers.disableAll();
      for (let c of s) a.layers.enable(c);
    }
    return (this.s.add(a), { m: a, g: r, b: o, n: 0 });
  }
  add(
    t,
    e,
    n,
    { near: s = 110, far: r = 1e9, anim: o = '', mirror: a = !0, shadow: c = !0, castGeo: l = e || t } = {},
  ) {
    if (!n.length) return null;
    let h = n.length,
      u = propMaterials(o),
      d = {
        list: n,
        near: e ? s : 1e9,
        far: r,
        r: t.boundingSphere.radius + t.boundingSphere.center.length(),
        a: this.mesh(t, u.c, h),
        b: e ? this.mesh(e, u.c, h) : null,
        s: c ? this.mesh(l, u.d, h, [3]) : null,
      };
    if ((a && this.fill(this.mesh(e || t, u.c, h, [1]), n), c)) {
      let f = this.mesh(l, u.d, h, [4]);
      (this.fill(f, n), this.baked.push(f.m));
    }
    return (this.k.push(d), d);
  }
  /** Writes one instance { x, y, z, s, rot, hue, tint, seed } into a batch. */
  put(t, e) {
    let n = t.b.array,
      s = t.n++ * 8;
    ((n[s] = e.x),
      (n[s + 1] = e.y),
      (n[s + 2] = e.z),
      (n[s + 3] = e.s || 1),
      (n[s + 4] = e.rot || 0),
      (n[s + 5] = e.hue || 0),
      (n[s + 6] = e.tint || 0),
      (n[s + 7] = e.seed || 0));
  }
  /** Publishes the instance count and the changed range of the buffer. */
  flush(t) {
    ((t.g.instanceCount = t.n),
      t.b.clearUpdateRanges(),
      t.b.addUpdateRange(0, t.n * 8),
      (t.b.needsUpdate = !0));
  }
  /** Fills a batch with a whole list (used for mirror and baked shadow meshes). */
  fill(t, e) {
    t.n = 0;
    for (let n of e) this.put(t, n);
    this.flush(t);
  }
  /** Per frame: frustum-culls the instances, picks near / far geometry by distance and uploads them. `e` is the plane position (near shadow casters only within 145 m of it). */
  update(t, e) {
    this.fr.setFromProjectionMatrix(this.pm.multiplyMatrices(t.projectionMatrix, t.matrixWorldInverse));
    let n = t.position,
      s = this.sp;
    for (let r of this.k) {
      ((r.a.n = 0), r.b && (r.b.n = 0), r.s && (r.s.n = 0));
      for (let o of r.list) {
        let a = r.r * (o.s || 1),
          c = Math.hypot(o.x - n.x, o.y - n.y, o.z - n.z);
        c > r.far ||
          (r.s && Math.hypot(o.x - e.x, o.z - e.z) < 145 + a && this.put(r.s, o),
          s.center.set(o.x, o.y, o.z),
          (s.radius = a),
          this.fr.intersectsSphere(s) && this.put(c < r.near || !r.b ? r.a : r.b, o));
      }
      (this.flush(r.a), r.b && this.flush(r.b), r.s && this.flush(r.s));
    }
  }
};

// ───────────────────────── Building parts ─────────────────────────

/** Village palette (hex). */
const WALL_CREAM = '#f4e5c8';

const WALL_WHITE = '#f8efe0';

const WALL_OCHRE = '#e9c99a';

const WOOD_LIGHT = '#a9683a';

const WOOD_DARK = '#7c4a2e';

const WOOD_MID = '#c98a4e';

const STONE = '#a9a3ab';

const ROOF_BLACK = '#000000';

const PAPER_GLOW = '#ffdf9c';

const VERMILION = '#cf3426';

const INDIGO = '#2c4a78';

const GOLD = '#e8b040';

/**
 * Hipped roof with upturned corners, centred on (x, y, z) with its eaves at height y.
 * @param w, d      footprint (the ridge runs along x)
 * @param h         height from eaves to ridge
 * @param overhang  how far the eaves extend beyond the walls
 * @param opts.ridge   ridge length; defaults to the full width (a gable roof)
 * @param opts.lift    how much the corners sweep up
 * @param opts.pow     curvature of the slope (1 = straight, higher = concave)
 * @param opts.mat     2 tiles (default) or 8 thatch
 * @param opts.color   tile colour; black (default) lets the shader pick one per building
 * @param opts.d       1 = detailed (default), 0 = low-poly version for the far LOD
 * @param opts.trim    colour of the eave boards
 * @param opts.inner   fraction of the roof left open in the middle (roofs that wrap around an upper storey)
 */
function addRoof(
  i,
  t,
  e,
  n,
  s,
  r,
  o,
  a = 1,
  {
    ridge: c = null,
    lift: l = 0.45,
    pow: h = 1.45,
    mat: u = 2,
    color: d = ROOF_BLACK,
    d: f = 1,
    trim: g = WOOD_LIGHT,
    inner: v = 0,
  } = {},
) {
  let m = s / 2 + a,
    p = r / 2 + a,
    x = c == null ? m : c / 2,
    _ = f ? 14 : 6,
    y = f ? 7 : 3,
    S = (H) => o * Math.pow(1 - H, h),
    E = Math.hypot(p, o),
    w = (H, I) => l * Math.pow(Math.abs(2 * H - 1), 4) * I * I,
    A = v;
  i.push(t, e, n);
  let M = (H) => (I, W) => {
      let Y = A + (1 - A) * W,
        J = (I - 0.5) * 2;
      return v3(J * (x + (m - x) * Y), S(Y) + w(I, Y), H * p * Y);
    },
    b = (H) => (I, W) => {
      let Y = A + (1 - A) * W,
        J = (I - 0.5) * 2;
      return v3(H * (x + (m - x) * Y), S(Y) + w(I, Y), J * p * Y);
    },
    C = (H, I, W) => [W.x, I * E],
    U = (H, I, W) => [W.z, I * E],
    D = x < m - 0.05,
    N = u === 8 ? 0.55 : 0.2,
    $ = u === 8 ? 8 : 1,
    k = u === 8 ? '#b58a4c' : g;
  for (let H of [1, -1]) {
    if (
      (i.surf(M(H), _, y, d, u, { uv: C }),
      D && i.surf(b(H), _, y, d, u, { uv: U }),
      i.surf((I, W) => M(H)(I, 1).add(v3(0, -W * N, -H * W * 0.05)), _, 1, k, $, {
        uv: (I, W, Y) => [W, Y.x],
      }),
      D)
    )
      i.surf((I, W) => b(H)(I, 1).add(v3(-H * W * 0.05, -W * N, 0)), _, 1, k, $, {
        uv: (I, W, Y) => [W, Y.z],
      });
    else
      for (let I of [1, -1])
        i.surf(
          (W, Y) => {
            let J = M(I)(H > 0 ? 1 : 0, W);
            return v3(J.x, J.y - Y * (N + 0.12), J.z);
          },
          y,
          1,
          g,
          1,
        );
    i.surf(
      (I, W) => {
        let Y = M(H)(I, W);
        return ((Y.y -= N + (1 - W) * 0.05), Y);
      },
      f ? 8 : 3,
      f ? 4 : 2,
      '#8a5a38',
      1,
      { uv: (I, W, Y) => [Y.x, W * E], ao: () => 0.62 },
    );
  }
  if (!A) {
    let H = u === 8 ? '#8d6a3c' : d;
    if (
      (i.surf(
        (I, W) => {
          let Y = W * Math.PI,
            J = (I - 0.5) * 2 * (x + (D ? 0 : 0.1));
          return v3(
            J,
            S(0) + Math.sin(Y) * 0.26 - 0.02 + 0.22 * Math.pow(Math.abs(I * 2 - 1), 6),
            -Math.cos(Y) * 0.24,
          );
        },
        f ? 10 : 2,
        f ? 5 : 3,
        H,
        u,
        { uv: (I, W, Y) => [Y.x * 0.5, W * 0.4] },
      ),
      f && u === 2)
    )
      for (let I of [1, -1]) i.ball(0.27, I * (x + 0.08), S(0) + 0.16, 0, d, 2, 8, 1.1, 0.5, 1);
    if (D && f)
      for (let I of [1, -1])
        for (let W of [1, -1])
          i.tube(
            [0, 0.25, 0.5, 0.75, 1].map((Y) => {
              let J = M(W)(I > 0 ? 1 : 0, Y);
              return ((J.y += 0.07), J);
            }),
            0.13,
            H,
            u,
            5,
            8,
          );
  }
  i.pop();
}

/** Timber frame (corner posts, sill and head beams) around a w x h x d box whose base is at height y. `rounded` rounds the posts. */
const addTimberFrame = (i, t, e, n, s, r, o = WOOD_DARK) => {
  for (let c of [1, -1])
    for (let l of [1, -1]) i.box(0.17, e, 0.17, (c * t) / 2, s, (l * n) / 2, o, 1, r ? 0.03 : 0);
  for (let c of [1, -1])
    (i.box(t + 0.17, 0.17, 0.17, 0, s + e - 0.17, (c * n) / 2, o, 1, 0),
      i.box(t + 0.17, 0.17 * 0.8, 0.17, 0, s, (c * n) / 2, o, 1, 0));
  for (let c of [1, -1]) i.box(0.17, 0.17, n, (c * t) / 2, s + e - 0.17, 0, o, 1, 0);
};

/** Plain plaster box w x h x d centred on the origin with its base at height y. */
const addPlasterBox = (i, t, e, n, s, r = WALL_CREAM) => i.box(t, e, n, 0, s, 0, r, 0, 0);

/** Veranda / balcony railing at (x, y, z): floor board, top rail, balusters and end posts. `s` is the length, `a` the depth. */
const addRailing = (i, t, e, n, s, r, o = WOOD_DARK, a = 0.5) => {
  if (
    (i.box(s, 0.09, a + 0.2, t, e, n - a / 2 + 0.1, WOOD_LIGHT, 1, 0),
    i.box(s, 0.09, 0.09, t, e + 0.75, n, o, 1, 0),
    r)
  ) {
    i.box(s, 0.06, 0.06, t, e + 0.4, n, o, 1, 0);
    let c = Math.round(s / 0.42);
    for (let l = 0; l <= c; l++) i.box(0.055, 0.75, 0.055, t - s / 2 + (l * s) / c, e, n, o, 1, 0);
  }
  for (let c of [1, -1]) i.box(0.09, 0.75, a, t + (c * s) / 2, e, n - a / 2, o, 1, 0);
};

/**
 * Window at (x, y, z) facing +Z: glowing paper pane, frame and mullions.
 * @param w, h    size
 * @param detail  0 = plain pane, 1 = lattice and shutters
 * @param opts.lat  number of lattice bars; opts.c frame colour; opts.lit pane colour; opts.bal adds a small balcony
 */
const addWindow = (
  i,
  t,
  e,
  n,
  s,
  r,
  o,
  { lat: a = 5, c = WOOD_DARK, lit: l = PAPER_GLOW, bal: h = 0 } = {},
) => {
  (i.box(s, r, 0.08, t, e, n, l, 4, 0),
    i.box(s + 0.22, 0.13, 0.2, t, e - 0.12, n, c, 1, 0),
    i.box(s + 0.22, 0.13, 0.2, t, e + r, n, c, 1, 0));
  for (let u of [1, -1]) i.box(0.11, r, 0.18, t + (u * s) / 2, e, n, c, 1, 0);
  if (o) for (let u = 1; u < a; u++) i.box(0.05, r, 0.05, t - s / 2 + (u * s) / a, e, n + 0.08, c, 1, 0);
  h && addRailing(i, t, e - 0.35, n + 0.45, s + 0.7, o, c);
};

/** Cloth awning on a rod above a shop front: (x, y, z, width, colour, detail). */
const addAwning = (i, t, e, n, s, r, o) => {
  let a = o ? 4 : 1;
  i.box(s + 0.3, 0.07, 0.07, t, e, n, WOOD_DARK, 1, 0);
  for (let c = 0; c < a; c++)
    i.surf(
      (l, h) =>
        v3(t - s / 2 + ((c + l * 0.95) * s) / a, e - h * 0.95, n + 0.05 * Math.sin(l * 3 + c) * h + 0.1 * h),
      o ? 3 : 1,
      o ? 3 : 1,
      r,
      5,
    );
  o && i.ball(0.2, t, e - 0.5, n + 0.12, '#fff4dc', 5, 8, 1, 1, 0.2);
};

/** Noren (shop curtain) hanging from (x, y, z): width, drop, two alternating colours, detail (adds poles). */
const addNoren = (i, t, e, n, s, r, o, a, c) => {
  let l = Math.round(s / 0.55);
  for (let h = 0; h < l; h++)
    i.surf(
      (u, d) => v3(t - s / 2 + ((h + u) * s) / l, e - d * 0.62 - 0.1 * Math.sin(d * 3.14), n + d * r),
      1,
      c ? 4 : 1,
      h % 2 ? o : a,
      5,
    );
  if (c)
    for (let h of [1, -1])
      i.bar([t + h * s * 0.48, e - 0.62, n + r], [t + h * s * 0.48, e - 2.5, n + r], 0.05, WOOD_LIGHT, 1, 5);
};

/** Paper lantern at (x, y, z) with a colour and a size. */
const addLantern = (i, t, e, n, s = '#ffb45c', r = 1) => {
  (i.ball(0.26 * r, t, e, n, s, 4, 8, 1.25),
    i.cyl(0.12 * r, 0.12 * r, 0.06 * r, t, e + 0.3 * r, n, '#4a2c20', 1, 6),
    i.cyl(0.12 * r, 0.12 * r, 0.06 * r, t, e - 0.36 * r, n, '#4a2c20', 1, 6));
};

/** Tall banner on a pole at (x, y, z): height, cloth colour, detail (adds a lantern ball on top). */
const addBanner = (i, t, e, n, s, r, o) => {
  if (
    (i.bar([t, e + s * 0.5 + 0.2, n - 0.1], [t, e + s * 0.5 + 0.2, n + 0.85], 0.045, WOOD_DARK, 1, 5),
    i.box(0.12, s, 0.66, t, e - s * 0.5, n + 0.45, WOOD_MID, 1, 0.03),
    o)
  )
    for (let a of [1, -1])
      (i.box(0.02, s * 0.8, 0.48, t + a * 0.065, e - s * 0.4, n + 0.45, r, 5, 0),
        i.ball(0.14, t + a * 0.08, e + s * 0.15, n + 0.45, '#fff2d0', 5, 8, 1, 0.25));
};

/** Potted shrub at (x, z) with a foliage colour and a size. */
const addPlanter = (i, t, e, n, s = 1) => {
  (i.cyl(0.2 * s, 0.28 * s, 0.4 * s, t, 0, e, '#b5623a', 3, 8, 1),
    i.ball(0.36 * s, t, 0.68 * s, e, n, 9, 8, 0.9));
};

/** Three stone steps in front of a door at z, `w` wide. */
const addSteps = (i, t, e, n) => {
  for (let s = 0; s < 3; s++) i.box(e, 0.18 * (3 - s), 0.42, 0, -0.02, t + s * 0.42, STONE, 3, n ? 0.03 : 0);
};

/** Gable wall filling the triangle under a roof: (width, depth, roof height, base y, x position, colour, curvature). */
const addGable = (i, t, e, n, s, r, o, a = 1.45) =>
  i.surf(
    (c, l) => {
      let h = (c - 0.5) * 2;
      return v3(r, s + l * n * Math.pow(1 - Math.abs(h), a) * 0.98, (h * e) / 2);
    },
    10,
    2,
    o,
    0,
  );

/** A row of `count` windows along both sides of a w x d house, at height y. */
const addSideWindows = (i, t, e, n, s, r, o = {}) => {
  for (let a of [1, -1]) {
    i.push(0, 0, 0, (a * Math.PI) / 2);
    for (let c = 0; c < s; c++)
      addWindow(i, ((c - (s - 1) / 2) * e) / s, n, t / 2 + 0.02, Math.min(1.9, (e / s) * 0.62), 1.25, r, {
        lat: 5,
        ...o,
      });
    i.pop();
  }
};

/** A row of `count` windows across the front of a house `w` wide, at height y. */
const addFrontWindows = (i, t, e, n, s, r, o = {}) => {
  i.push(0, 0, 0, Math.PI);
  for (let a = 0; a < s; a++)
    addWindow(i, ((a - (s - 1) / 2) * t) / s, n, e / 2 + 0.02, Math.min(2.1, (t / s) * 0.62), 1.25, r, {
      lat: 5,
      ...o,
    });
  i.pop();
};

/** Builder for a house: its base is darkened by an ambient-occlusion ramp over `aoHeight` metres. */
const houseBuilder = (i = 2.2) => {
  let t = new GeoBuilder();
  return ((t.aoY = [0, i]), t);
};

/**
 * The ten house types. Each takes `detail` (1 = near, 0 = far) and returns a geometry whose front
 * faces +Z and whose base is at y = 0.
 */
const HOUSE_BUILDERS = {};

/** Shop (9 x 8 m): open shop front with a fruit counter, awning, tiled hip roof around an upper storey with a balcony. */
HOUSE_BUILDERS.shop = (i) => {
  let t = houseBuilder(),
    e = 9,
    n = 8;
  (t.box(e + 0.4, 0.5, n + 0.4, 0, -0.25, 0, STONE, 3, 0),
    addPlasterBox(t, e, 3, n, 0.25, WALL_CREAM),
    addTimberFrame(t, e, 3, n, 0.25, i),
    t.box(6.6, 2.35, 0.3, -0.6, 0.3, n / 2 - 0.08, '#3a2420', 10, 0));
  for (let s = 0; s < 4; s++) t.box(0.13, 2.5, 0.2, -3.9 + s * 2.2, 0.3, n / 2 + 0.06, WOOD_DARK, 1, 0);
  if ((t.box(5.6, 0.8, 0.9, -0.6, 0.3, n / 2 + 0.1, WOOD_MID, 1, 0.03), i))
    for (let s = 0; s < 9; s++)
      t.ball(
        0.16,
        -3 + s * 0.6,
        1.2,
        n / 2 + 0.27 + 0.12 * (s % 2),
        ['#e8632c', '#f2c033', '#7fb43a', '#d63a3a'][s % 4],
        9,
        6,
      );
  (addAwning(t, -0.6, 2.75, n / 2 + 0.3, 5.6, INDIGO, i),
    addRoof(t, 0, 3.15, 0, e, n, 1.1, 1.25, { d: i, lift: 0.2, inner: 0.55, pow: 1.1, ridge: e - 4 }),
    addPlasterBox(t, e - 0.6, 2.7, n - 1, 3.3, WALL_WHITE),
    addTimberFrame(t, e - 0.6, 2.7, n - 1, 3.3, i));
  for (let s of [-2.6, 0, 2.6]) addWindow(t, s, 3.95, n / 2 - 0.48, 1.8, 1.35, i);
  (addRailing(t, 0, 3.62, n / 2 + 0.28, e - 1, i, WOOD_LIGHT, 0.7),
    addRoof(t, 0, 5.95, 0, e - 0.6, n - 1, 3, 1.15, { d: i }));
  for (let s of [1, -1]) addGable(t, e, n - 1, 2.9, 5.9, s * (e / 2 - 0.34), WALL_CREAM);
  return (
    addFrontWindows(t, e, n, 1.1, 3, i),
    addFrontWindows(t, e - 0.6, n - 1, 4, 2, i, { bal: 1 }),
    addSideWindows(t, e, n, 1.1, 2, i),
    addSideWindows(t, e - 0.6, n - 1, 4, 2, i),
    addBanner(t, e / 2 - 0.3, 3.9, n / 2 + 0.5, 1.9, VERMILION, i),
    addLantern(t, -4.1, 2.5, n / 2 + 0.9),
    addLantern(t, 3.2, 2.5, n / 2 + 0.9),
    addPlanter(t, 4.1, n / 2 + 0.7, '#5aa53c'),
    t.geo()
  );
};

/** Town house (6.4 x 9 m): two storeys, gable roof with the ridge along the depth, noren curtain over the door. */
HOUSE_BUILDERS.town = (i) => {
  let t = houseBuilder(),
    e = 6.4,
    n = 9;
  (t.box(e + 0.4, 0.5, n + 0.4, 0, -0.25, 0, STONE, 3, 0),
    addPlasterBox(t, e, 5.6, n, 0.25, WALL_OCHRE),
    addTimberFrame(t, e, 2.8, n, 0.25, i),
    addTimberFrame(t, e, 2.8, n, 3.05, i));
  for (let s of [1, -1])
    if (i)
      for (let r = 0; r < 4; r++) t.box(0.1, 2.5, 0.14, -2.3 + r * 1.55, 3.2, (s * n) / 2, WOOD_DARK, 1, 0);
  (t.box(1.5, 2.2, 0.18, -1.6, 0.3, n / 2, WOOD_MID, 1, 0.02),
    addWindow(t, 1.2, 1, n / 2 + 0.02, 2.4, 1.3, i, { lat: 8 }),
    addWindow(t, 0, 3.8, n / 2 + 0.02, 3.4, 1.3, i, { bal: 1, lat: 7 }),
    t.push(0, 0, 0, Math.PI / 2),
    addRoof(t, 0, 5.8, 0, n, e, 3.6, 1, { d: i, pow: 1.25 }));
  for (let s of [1, -1])
    (addGable(t, n, e, 3.5, 5.8, (s * n) / 2, WALL_CREAM, 1.25),
      t.box(0.16, 0.16, e, s * (n / 2 + 0.05), 5.75, 0, WOOD_DARK, 1, 0),
      t.box(0.16, 2.8, 0.16, s * (n / 2 + 0.05), 5.8, 0, WOOD_DARK, 1, 0));
  (t.pop(),
    addFrontWindows(t, e, n, 1.1, 2, i),
    addFrontWindows(t, e, n, 3.9, 2, i, { c: VERMILION }),
    addSideWindows(t, e, n, 1.1, 3, i),
    addSideWindows(t, e, n, 3.9, 3, i));
  for (let s of [1, -1]) t.box(0.1, 0.9, n + 0.1, s * (e / 2 + 0.01), 0.28, 0, WOOD_DARK, 1, 0);
  return (
    addNoren(t, 0, 3, n / 2 + 0.05, 5.6, 1.5, '#e8d9b8', '#3f7f8f', i),
    addSteps(t, n / 2 + 0.3, 1.6, i),
    addPlanter(t, 2.6, n / 2 + 0.8, '#e06a8a', 0.9),
    addLantern(t, -2.9, 2.7, n / 2 + 0.5, '#ff9a4a', 0.9),
    t.geo()
  );
};

/** Farmhouse (10.5 x 8 m): single storey under a tall thatched hip roof, veranda along the front. */
HOUSE_BUILDERS.farm = (i) => {
  let t = houseBuilder(2),
    e = 10.5,
    n = 8;
  (t.box(e + 1.6, 0.6, n + 1.6, 0, -0.25, 0, STONE, 3, 0),
    addPlasterBox(t, e, 2.7, n, 0.35, WALL_OCHRE),
    addTimberFrame(t, e, 2.7, n, 0.35, i));
  for (let s of [-3.4, 0, 3.4]) addWindow(t, s, 0.7, n / 2 + 0.02, 2.5, 1.8, i, { lat: 7 });
  t.box(e + 1, 0.14, 1.4, 0, 0.55, n / 2 + 0.7, WOOD_MID, 1, 0);
  for (let s = 0; s < 5; s++)
    t.box(0.15, 2.6, 0.15, -e / 2 - 0.2 + (s * (e + 0.4)) / 4, 0.4, n / 2 + 1.2, WOOD_DARK, 1, 0);
  if (
    (addRoof(t, 0, 2.9, 0, e, n, 6.2, 1.6, {
      d: i,
      mat: 8,
      color: '#b58d50',
      ridge: 5.2,
      lift: 0,
      pow: 0.92,
    }),
    i)
  )
    for (let s = 0; s < 6; s++) {
      let r = -2.3 + s * 0.92;
      (t.bar([r, 9, -0.75], [r, 9.75, 0.1], 0.09, WOOD_DARK, 1, 5),
        t.bar([r, 9, 0.75], [r, 9.75, -0.1], 0.09, WOOD_DARK, 1, 5));
    }
  return (addSteps(t, n / 2 + 1.5, 1.8, i), addPlanter(t, -5.4, n / 2 + 1.6, '#62a53e', 1.2), t.geo());
};

/** Kura storehouse (7 x 6.2 m): white walls with indigo bands, heavy door, small shuttered windows, tiled roof. */
HOUSE_BUILDERS.kura = (i) => {
  let t = houseBuilder(2),
    e = 7,
    n = 6.2,
    s = '#fbf5ea';
  (t.box(e + 0.5, 0.6, n + 0.5, 0, -0.25, 0, STONE, 3, 0), addPlasterBox(t, e, 5.2, n, 0.3, s));
  for (let r of [1, -1])
    if (
      (t.box(e + 0.1, 1.7, 0.08, 0, 0.3, r * (n / 2 + 0.02), INDIGO, 0, 0),
      t.box(0.08, 1.7, n + 0.1, r * (e / 2 + 0.02), 0.3, 0, INDIGO, 0, 0),
      i)
    )
      for (let o = 0; o < 9; o++)
        for (let a of [1, -1])
          t.bar(
            [-e / 2 + o * 0.78, a > 0 ? 0.35 : 1.95, r * (n / 2 + 0.07)],
            [-e / 2 + (o + 1) * 0.78, a > 0 ? 1.95 : 0.35, r * (n / 2 + 0.07)],
            0.045,
            '#ffffff',
            0,
            4,
          );
  (t.box(2, 2.4, 0.35, 0, 0.3, n / 2 + 0.08, WOOD_DARK, 1, 0.05),
    t.box(2.5, 0.3, 0.6, 0, 2.7, n / 2 + 0.1, s, 0, 0.05));
  for (let r of [-1.7, 1.7]) {
    t.box(0.95, 1.1, 0.3, r, 3.6, n / 2 + 0.05, '#33425c', 10, 0.03);
    for (let o of [1, -1]) t.box(0.5, 1.1, 0.14, r + o * 0.78, 3.6, n / 2 + 0.12, s, 0, 0.03, o * 0.5);
  }
  (t.box(e + 0.3, 0.35, n + 0.3, 0, 5.3, 0, s, 0, 0.1),
    addRoof(t, 0, 5.75, 0, e, n, 2.6, 0.9, { d: i, lift: 0.15, pow: 1.2 }));
  for (let r of [1, -1]) addGable(t, e, n, 2.5, 5.6, (r * e) / 2, s, 1.2);
  return (addSteps(t, n / 2 + 0.4, 2.2, i), t.geo());
};

/** Inn (11 x 9 m): three storeys with stepped roofs, railed balconies and a row of lanterns over the entrance. */
HOUSE_BUILDERS.inn = (i) => {
  let t = houseBuilder(2.5),
    e = 11,
    n = 9;
  t.box(e + 0.6, 0.7, n + 0.6, 0, -0.3, 0, STONE, 3, 0);
  let s = 0.4;
  for (let r = 0; r < 3; r++) {
    let o = 1 - r * 0.1,
      a = e * o,
      c = n * o;
    (addPlasterBox(t, a, 2.75, c, s, r ? WALL_WHITE : WALL_OCHRE),
      addTimberFrame(t, a, 2.75, c, s, i, VERMILION));
    for (let l of [1, -1]) {
      t.push(0, 0, 0, l < 0 ? Math.PI : 0);
      for (let h = -1; h <= 1; h++)
        (r || h) &&
          addWindow(t, h * a * 0.31, s + 0.75, c / 2 + 0.02, a * 0.24, 1.4, i, {
            c: r === 1 ? VERMILION : WOOD_DARK,
            lat: 6,
          });
      t.pop();
    }
    if (r && (addRailing(t, 0, s + 0.25, c / 2 + 0.75, a + 0.6, i, VERMILION, 0.8), i))
      for (let l = 0; l < 5; l++)
        addLantern(t, -a / 2 + (l * a) / 4, s + 2.1, c / 2 + 0.9, l % 2 ? '#ff8a3c' : '#ffd27a', 0.95);
    ((s += 2.75),
      r < 2 &&
        (addRoof(t, 0, s, 0, a, c, 1.2, 1.35, { d: i, lift: 0.4, inner: 0.5, pow: 1.1, ridge: a - 4.4 }),
        (s += 0.55)));
  }
  (addRoof(t, 0, s, 0, e * 0.8, n * 0.8, 3.2, 1.5, { d: i, lift: 0.7, ridge: 4.6 }),
    t.box(2.2, 2.3, 0.2, 0, 0.45, n / 2 + 0.03, '#402820', 10, 0),
    addAwning(t, 0, 2.8, n / 2 + 0.25, 2.4, VERMILION, i),
    addSteps(t, n / 2 + 0.4, 3, i));
  for (let r of [1, -1])
    (addLantern(t, r * 1.9, 2.3, n / 2 + 0.7, '#ff8a3c', 1.4),
      addPlanter(t, r * 4.6, n / 2 + 0.9, '#4f9c40', 1.3));
  return t.geo();
};

/** Tea house (7.5 x 7.5 m): round windows on two sides, lattice windows on the others, pyramidal roof with a gold finial. */
HOUSE_BUILDERS.tea = (i) => {
  let t = houseBuilder(2),
    e = 7.5;
  (t.box(e + 1.6, 0.7, e + 1.6, 0, -0.3, 0, STONE, 3, 0),
    t.box(e + 1.2, 0.14, e + 1.2, 0, 0.5, 0, WOOD_MID, 1, 0),
    addPlasterBox(t, e - 1.6, 2.9, e - 1.6, 0.6, WALL_WHITE),
    addTimberFrame(t, e - 1.6, 2.9, e - 1.6, 0.6, i));
  for (let n of [0, 1, 2, 3]) {
    (t.push(0, 0, 0, (n * Math.PI) / 2),
      n % 2
        ? (t.surf(
            (s, r) => {
              let o = s * 6.2832;
              return v3(Math.cos(o) * r * 0.95, 2.1 + Math.sin(o) * r * 0.95, e / 2 - 0.77);
            },
            18,
            1,
            PAPER_GLOW,
            4,
            { uv: (s, r, o) => [o.x, o.y] },
          ),
          t.tube(
            Array.from({ length: 12 }, (s, r) => [
              Math.cos(r * 0.5236) * 0.98,
              2.1 + Math.sin(r * 0.5236) * 0.98,
              e / 2 - 0.76,
            ]),
            0.08,
            WOOD_DARK,
            1,
            5,
            24,
            !0,
          ))
        : addWindow(t, 0, 1, e / 2 - 0.78, 3.2, 1.8, i, { lat: 8 }));
    for (let s of [-1, 1]) t.cyl(0.12, 0.12, 3, s * (e / 2 + 0.1), 0.5, e / 2 + 0.1, VERMILION, 6, 7, 0);
    (i && addRailing(t, 0, 0.55, e / 2 + 0.45, e + 0.7, i, VERMILION, 0.1), t.pop());
  }
  (addRoof(t, 0, 3.5, 0, e, e, 3.6, 1.5, { d: i, ridge: 0.3, lift: 0.9, pow: 1.7 }),
    t.ball(0.34, 0, 7.35, 0, GOLD, 7, 10, 1.4),
    addSteps(t, e / 2 + 0.8, 2, i));
  for (let n of [-1, 1]) addLantern(t, n * 3.2, 2.9, e / 2 + 0.9);
  return t.geo();
};

/** Workshop (9.5 x 8.5 m): wide dark opening, a water wheel on the side, a raised roofed loft, stacked timber and a barrel. */
HOUSE_BUILDERS.work = (i) => {
  let t = houseBuilder(2),
    e = 9.5,
    n = 8.5;
  (t.box(e + 0.4, 0.5, n + 0.4, 0, -0.25, 0, STONE, 3, 0),
    t.box(e, 3.8, n, 0, 0.25, 0, WOOD_LIGHT, 1, 0),
    addTimberFrame(t, e, 3.8, n, 0.25, i),
    t.box(4.4, 3, 0.25, -1.4, 0.3, n / 2, '#33211c', 10, 0),
    t.box(4.8, 0.25, 0.5, -1.4, 3.3, n / 2 + 0.1, WOOD_DARK, 1, 0.02),
    addWindow(t, 3, 1.2, n / 2 + 0.02, 2, 1.4, i),
    addRoof(t, 0, 4, 0, e, n, 2.9, 1.1, { d: i }));
  for (let s of [1, -1]) addGable(t, e, n, 2.8, 3.95, (s * e) / 2, WOOD_MID);
  (t.box(3.6, 1.2, 2, 0, 6.2, 0, WOOD_LIGHT, 1, 0),
    addRoof(t, 0, 7.3, 0, 3.6, 2, 1.1, 0.7, { d: i, lift: 0.1 }),
    t.push(2.9, 5.1, n / 2 + 0.55, 0, Math.PI / 2),
    t.cyl(1, 1, 0.14, 0, 0, 0, WOOD_MID, 1, 16),
    t.ball(0.3, 0, 0.14, 0, VERMILION, 6, 8, 0.4));
  for (let s = 0; s < 8; s++) {
    let r = s * 0.785;
    t.box(0.16, 0.2, 0.9, Math.cos(r) * 0.55, 0, Math.sin(r) * 0.55, WOOD_DARK, 1, 0, -r + 1.57);
  }
  (t.pop(), addFrontWindows(t, e, n, 1.3, 3, i), addSideWindows(t, e, n, 1.3, 3, i));
  for (let s = 0; s < 5; s++)
    t.bar(
      [-4.3 + s * 0.13, 0.2, n / 2 + 0.3 + s * 0.1],
      [-4.2 + s * 0.14, 3, n / 2 + 0.1],
      0.07,
      WOOD_MID,
      1,
      5,
    );
  return (t.cyl(0.42, 0.36, 0.9, 4.2, 0.1, n / 2 + 0.9, WOOD_DARK, 1, 10, 1), t.geo());
};

/** L-shaped house (9.5 x 7 m): a main block with a lower wing that has its own roof. */
HOUSE_BUILDERS.ell = (i) => {
  let t = houseBuilder(),
    e = 9.5,
    n = 7;
  (t.box(e + 0.5, 0.5, n + 0.5, 0, -0.25, 0, STONE, 3, 0),
    t.box(4.6, 0.5, 4.2, -2.4, -0.25, n / 2 + 1.4, STONE, 3, 0),
    addPlasterBox(t, e, 4.4, n, 0.25, WALL_CREAM),
    addTimberFrame(t, e, 4.4, n, 0.25, i),
    addRoof(t, 0, 4.65, 0, e, n, 3, 1.1, { d: i }));
  for (let s of [1, -1]) addGable(t, e, n, 2.9, 4.6, (s * e) / 2, WALL_WHITE);
  return (
    t.push(-2.4, 0, n / 2 + 1.2, 0),
    addPlasterBox(t, 4.2, 3.6, 3.6, 0.25, WALL_WHITE),
    addTimberFrame(t, 4.2, 3.6, 3.6, 0.25, i, VERMILION),
    addWindow(t, 0, 1.1, 1.82, 2.8, 1.7, i, { lat: 7 }),
    t.push(0, 0, 0, Math.PI / 2),
    addRoof(t, 0, 3.8, -0, 5.4, 4.2, 2.3, 0.9, { d: i, lift: 0.3 }),
    addGable(t, 1, 4.2, 2.2, 3.78, -1.85, WALL_CREAM, 1.45),
    t.pop(),
    t.pop(),
    addFrontWindows(t, e, n, 1.1, 3, i),
    addFrontWindows(t, e, n, 3.15, 3, i),
    addSideWindows(t, e, n, 1.1, 2, i),
    addSideWindows(t, e, n, 3.1, 2, i),
    t.box(1.5, 2.3, 0.2, 2.2, 0.3, n / 2 + 0.03, WOOD_MID, 1, 0.02),
    addWindow(t, 3.9, 1.3, n / 2 + 0.02, 0.9, 1.2, i),
    addWindow(t, 2.6, 3.2, n / 2 + 0.02, 2.6, 0.9, i, { lat: 8 }),
    addSteps(t, n / 2 + 0.3, 1.4, i),
    addPlanter(t, 4.2, n / 2 + 0.8, '#e57c9a', 1),
    addPlanter(t, 3.4, n / 2 + 0.9, '#f1b33b', 0.8),
    t.geo()
  );
};

/** Lookout tower (6.4 x 6.4 m): four tapered vermilion legs with cross-bracing, a railed platform and a small roofed cabin. */
HOUSE_BUILDERS.tower = (i) => {
  let t = houseBuilder(3),
    e = 2.3,
    n = 1.5,
    s = 9.5;
  t.box(6, 0.9, 6, 0, -0.4, 0, STONE, 3, 0.1);
  for (let r of [1, -1])
    for (let o of [1, -1]) t.bar([r * e, 0.4, o * e], [r * n, s, o * n], 0.19, VERMILION, 6, 7);
  for (let r = 0; r < 4; r++) {
    let o = 0.8 + r * 2.1,
      a = (h) => e + ((n - e) * (h - 0.4)) / (s - 0.4),
      c = a(o),
      l = a(o + 2.1);
    for (let h of [1, -1])
      (t.bar([-c, o, h * c], [c, o, h * c], 0.08, WOOD_DARK, 1, 5),
        t.bar([h * c, o, -c], [h * c, o, c], 0.08, WOOD_DARK, 1, 5),
        i &&
          (t.bar([-c, o, h * c], [l, o + 2.1, h * l], 0.06, WOOD_DARK, 1, 4),
          t.bar([h * c, o, -c], [h * l, o + 2.1, l], 0.06, WOOD_DARK, 1, 4)));
  }
  t.box(4.6, 0.2, 4.6, 0, s, 0, WOOD_MID, 1, 0.03);
  for (let r of [0, 1, 2, 3])
    (t.push(0, 0, 0, (r * Math.PI) / 2),
      addRailing(t, 0, s + 0.2, 2.2, 4.4, i, VERMILION, 0.05),
      t.box(0.16, 2.7, 0.16, 1.7, s + 0.2, 1.7, VERMILION, 6, 0.02),
      t.pop());
  return (
    t.lathe(
      [
        [0.15, 1],
        [0.42, 0.86],
        [0.5, 0.4],
        [0.62, 0],
      ],
      0,
      s + 1.2,
      0,
      GOLD,
      7,
      14,
    ),
    addRoof(t, 0, s + 2.8, 0, 3.8, 3.8, 2.5, 1.2, { d: i, ridge: 0.2, lift: 0.7, pow: 1.6 }),
    t.ball(0.26, 0, s + 5.5, 0, GOLD, 7, 8, 1.6),
    t.geo()
  );
};

/** Bathhouse (10.5 x 9 m): curved entrance roof on two posts, tall chimney, noren and lanterns. */
HOUSE_BUILDERS.bath = (i) => {
  let t = houseBuilder(),
    e = 10.5,
    n = 9;
  (t.box(e + 0.5, 0.6, n + 0.5, 0, -0.25, 0, STONE, 3, 0),
    addPlasterBox(t, e, 4.2, n, 0.3, WALL_WHITE),
    addTimberFrame(t, e, 4.2, n, 0.3, i),
    addRoof(t, 0, 4.6, 0, e, n, 3.6, 1.2, { d: i, ridge: 6, lift: 0.5 }),
    t.push(0, 0, n / 2 + 1.2));
  for (let r of [1, -1]) t.cyl(0.17, 0.17, 3.1, r * 2.2, 0.2, 0.8, VERMILION, 6, 8, 0);
  let s = (r) => 3.2 + 1.35 * (Math.cos(r * Math.PI) * 0.5 + 0.5) + 0.22 * Math.abs(r) ** 4;
  (t.surf(
    (r, o) => {
      let a = (r - 0.5) * 2;
      return v3(a * 3.2, s(a), 1.5 - o * 3.6);
    },
    20,
    3,
    ROOF_BLACK,
    2,
    { uv: (r, o, a) => [a.z, a.x] },
  ),
    t.surf(
      (r, o) => {
        let a = (r - 0.5) * 2;
        return v3(a * 3.2, s(a) - 0.05 - o * 0.32, 1.52);
      },
      20,
      1,
      GOLD,
      7,
    ),
    t.box(4.6, 0.35, 0.3, 0, 2.95, 0.85, WOOD_DARK, 1, 0.04),
    t.pop(),
    t.box(3.2, 2.6, 0.2, 0, 0.4, n / 2 + 0.03, '#3a2420', 10, 0),
    addAwning(t, 0, 2.95, n / 2 + 0.3, 3.2, INDIGO, i));
  for (let r of [1, -1])
    (addWindow(t, r * 3.7, 1.2, n / 2 + 0.02, 2.2, 1.6, i, { lat: 6 }),
      addLantern(t, r * 2.2, 2.6, n / 2 + 2.2, '#ff9a4a', 1.3));
  return (
    addFrontWindows(t, e, n, 1.4, 4, i),
    addSideWindows(t, e, n, 1.4, 3, i),
    addSteps(t, n / 2 + 0.4, 3, i),
    t.cyl(0.75, 0.52, 12.5, 3.6, 0.2, -3, '#b5603c', 3, 12, 1),
    t.cyl(0.7, 0.7, 0.5, 3.6, 11.9, -3, STONE, 3, 12, 3),
    t.geo()
  );
};

/** House types with their footprint: { n: name, w: width, d: depth, f: builder }. */
const HOUSE_KINDS = [
  ['shop', 9.6, 8.6],
  ['town', 7, 9.6],
  ['farm', 12.6, 10.4],
  ['kura', 7.8, 7.2],
  ['inn', 12, 10],
  ['tea', 9.4, 9.4],
  ['work', 10.2, 9.2],
  ['ell', 10.2, 9],
  ['tower', 6.4, 6.4],
  ['bath', 11.2, 10],
].map(([i, t, e]) => ({ n: i, w: t, d: e, f: HOUSE_BUILDERS[i] }));

// ───────────────────────── Shrine, torii, island, bridge ─────────────────────────

/** Shrine palette: white plaster walls and the dark roof / timber colour. */
const SHRINE_WALL = '#fbf3e4';

const SHRINE_DARK = '#30343f';

/**
 * The great vermilion shrine gate on the overlook: a stone base (38 m wide) carrying five storeys
 * of shrinking white halls (29 m down to 11 m), each with a tiled hip roof, corner turrets with
 * gold finials on the lower four, a railed top hall under a final roof with two golden horns, four
 * two-storey corner towers, an inner wall with tiled caps and an outer ring of 22 wall segments.
 * Centred on the origin; the base starts at y = -2.
 */
export function buildShrine() {
  let i = new GeoBuilder(),
    t = (o, a, c, l = 1.28) => {
      for (let h = 0; h < 4; h++)
        (i.push(0, c, 0, (h * Math.PI) / 2),
          i.surf(
            (u, d) => {
              let f = (o / 2) * (1 + (l - 1) * (1 - d) ** 1.9);
              return v3((u - 0.5) * 2 * f, d * a, f);
            },
            10,
            8,
            '#b3a697',
            3,
            { uv: (u, d, f) => [f.x * 0.62, f.y * 0.62], ao: (u, d) => 0.6 + 0.4 * d },
          ),
          i.pop());
    },
    e = (o, a, c, l = 0.9, h = 1.5) => {
      i.box(l, h, 0.16, o, a, c, '#30405f', 10, 0);
      for (let u = 0; u < 3; u++)
        i.box(0.1, h, 0.1, o - l * 0.32 + u * l * 0.32, a, c + 0.08, WOOD_DARK, 1, 0);
      (i.box(l + 0.3, 0.16, 0.3, o, a + h, c + 0.05, WOOD_LIGHT, 1, 0),
        i.box(l + 0.3, 0.12, 0.24, o, a - 0.12, c + 0.05, WOOD_LIGHT, 1, 0));
    },
    n = (o, a, c, l, h, u, d) => {
      (i.box(o, c, a, 0, l, 0, SHRINE_WALL, 0, 0),
        d && i.box(o + 0.25, 0.9, a + 0.25, 0, l, 0, '#5d4232', 1, 0),
        i.box(o + 0.22, 0.24, a + 0.22, 0, l + c * 0.62, 0, '#d9cdb8', 0, 0));
      for (let f = 0; f < 4; f++) {
        let g = f % 2 ? a : o,
          v = f % 2 ? o : a;
        i.push(0, 0, 0, (f * Math.PI) / 2);
        for (let m = 0; m < h; m++) e(((m - (h - 1) / 2) * g) / h, l + c * 0.3, v / 2 + 0.02);
        if (u && (u === 1) == (f % 2 === 0)) {
          let m = g * 0.44,
            p = l + c + 0.5;
          (i.push(0, 0, v / 2 + 0.1),
            i.push(0, 0, 0, Math.PI / 2),
            addRoof(i, -0.4, p, 0, 5.4, m, m * 0.62, 0.9, { lift: 0.5, pow: 1.5 }),
            addGable(i, 1, m, m * 0.6, p, -2.6, SHRINE_WALL, 1.5),
            i.pop(),
            i.ball(0.42, 0, p + m * 0.28, 2.72, GOLD, 7, 10, 1, 1, 0.4),
            i.box(m * 0.9, 0.2, 0.2, 0, p + 0.1, 2.7, WOOD_DARK, 1, 0),
            i.pop());
        }
        i.pop();
      }
    };
  (t(38, 13, -2), i.box(39, 0.5, 39, 0, 10.8, 0, '#8d8390', 3, 0.1));
  let s = 11;
  ([
    [29, 26, 9.5, 5, 1],
    [24, 21.5, 8.6, 4, 2],
    [19.5, 17, 8, 4, 1],
    [15, 13, 7.4, 3, 2],
    [11, 9.6, 6.6, 3, 0],
  ].forEach(([o, a, c, l, h], u) => {
    if ((n(o, a, c, s, l, h, u < 4), (s += c), u < 4))
      (addRoof(i, 0, s - 0.3, 0, o, a, 3.2, 2.5, { lift: 1.5, inner: 0.34, pow: 1.25, ridge: o * 0.35 }),
        (s += 1.3));
    else
      for (let d of [0, 1, 2, 3])
        (i.push(0, 0, 0, (d * Math.PI) / 2),
          addRailing(i, 0, s - c + 0.5, (d % 2 ? o : a) / 2 + 1.1, (d % 2 ? a : o) + 1.8, 1, VERMILION, 1.2),
          i.pop());
  }),
    addRoof(i, 0, s - 0.2, 0, 11, 9.6, 6.4, 2.6, { lift: 1.5, ridge: 8.4, pow: 1.55 }));
  for (let o of [1, -1]) {
    (i.tube(
      [
        [o * 4, s + 6.2, 0],
        [o * 4.6, s + 7.2, 0],
        [o * 4.5, s + 8.4, 0],
        [o * 3.7, s + 9.3, 0],
      ],
      (a) => 0.52 * (1 - 0.55 * a),
      GOLD,
      7,
      8,
      12,
    ),
      i.ball(0.62, o * 4.15, s + 6.4, 0, GOLD, 7, 10, 1, 1.1, 0.9));
    for (let a of [1, -1])
      i.surf(
        (c, l) => v3(o * (3.7 - c * 1.2 * l), s + 9.2 + l * 1.3 * (1 - c * 0.3), a * c * l * 0.8),
        3,
        3,
        GOLD,
        7,
      );
  }
  i.ball(0.4, 0, s + 6.7, 0, GOLD, 7, 8, 2.4);
  for (let [o, a, c] of [
    [1, 1, 1],
    [-1, 1, 1],
    [-1, -1, 1.15],
    [1, -1, 1],
  ]) {
    i.push(o * 16.4, 11, a * 16.4);
    let l = 0;
    for (let h = 0; h < 2; h++) {
      let u = 6.6 - h * 1.5;
      (i.box(u, 4.2 * c, u, 0, l, 0, SHRINE_WALL, 0, 0),
        i.box(u + 0.2, 0.7, u + 0.2, 0, l, 0, '#5d4232', 1, 0));
      for (let d = 0; d < 4; d++)
        (i.push(0, 0, 0, d * 1.5708), e(0, l + 1.5, u / 2 + 0.02, 0.8, 1.2), i.pop());
      ((l += 4.2 * c),
        h ||
          (addRoof(i, 0, l - 0.1, 0, u, u, 1.7, 1.4, {
            lift: 0.8,
            inner: 0.36,
            pow: 1.2,
            ridge: u * 0.3,
            d: 0,
          }),
          (l += 0.7)));
    }
    (addRoof(i, 0, l, 0, 5.1, 5.1, 3.2, 1.5, { lift: 0.9, ridge: 1.6 }),
      i.ball(0.28, 0, l + 3.5, 0, GOLD, 7, 8, 1.8),
      i.pop());
  }
  for (let o = 0; o < 4; o++)
    (i.push(0, 11, 0, o * 1.5708),
      i.box(26, 2.3, 0.7, 0, 0, 18.2, SHRINE_WALL, 0, 0),
      addRoof(i, 0, 2.2, 18.2, 25, 0.8, 0.9, 0.55, { lift: 0.05, d: 0, pow: 1 }),
      i.pop());
  for (let o = 0; o < 22; o++) {
    let a = (o / 22) * 6.2832,
      c = 33.2;
    if (
      (i.push(Math.sin(a) * c, -1.2, Math.cos(a) * c, a),
      i.box(9.7, 3.4, 1.4, 0, -1.8, 0, '#b3a697', 3, 0.05),
      i.box(9.6, 2.2, 0.7, 0, 1.6, 0, SHRINE_WALL, 0, 0),
      o % 2)
    )
      for (let l of [-2.4, 0, 2.4]) i.box(0.5, 0.6, 0.76, l, 2.4, 0, '#30405f', 10, 0);
    (addRoof(i, 0, 3.7, 0, 9, 0.8, 0.85, 0.55, { lift: 0.05, d: 0, pow: 1 }), i.pop());
  }
  return i.geo();
}

/**
 * Torii gate, 17.4 m wide and about 15 m tall: two slightly inward-leaning vermilion pillars on
 * stone bases with black bands, side braces and tie beams, the curved top beams (shimaki and
 * kasagi) whose ends sweep up, a framed plaque, and (detail = 1) a sagging rope with paper streamers.
 * The opening is 14 m wide and 10 m high; the plane flies through along Z.
 */
export function buildTorii(i = 1) {
  let t = new GeoBuilder();
  for (let n of [1, -1]) {
    (t.push(n * 7.1, 0, 0, 0, 0, n * 0.03),
      t.cyl(0.95, 0.9, 4.2, 0, -3.2, 0, '#8f8790', 3, 14, 1),
      t.lathe(
        [
          [0.86, 0.9],
          [0.98, 1.2],
          [0.98, 2.1],
          [0.8, 2.35],
        ],
        0,
        0,
        0,
        SHRINE_DARK,
        6,
        16,
      ),
      t.lathe(
        [
          [0.74, 2.2],
          [0.72, 7],
          [0.66, 13.2],
        ],
        0,
        0,
        0,
        VERMILION,
        6,
        16,
      ),
      t.lathe(
        [
          [0.7, 12.6],
          [0.95, 12.8],
          [0.95, 13.15],
          [0.7, 13.2],
        ],
        0,
        0,
        0,
        SHRINE_DARK,
        6,
        14,
      ));
    for (let s of [1, -1])
      (t.bar([0, 1.5, s * 2.3], [0, 6.6, s * 1.9], 0.34, VERMILION, 6, 10, 0.3),
        t.bar([0, -3, s * 2.35], [0, 1.6, s * 2.3], 0.42, SHRINE_DARK, 6, 10));
    for (let s of [2.9, 4.9]) t.box(0.4, 0.55, 4.6, 0, s, 0, VERMILION, 6, 0.06);
    t.pop();
  }
  let e = (n, s, r, o, a, c) =>
    t.surf(
      (l, h) => {
        let u = (l - 0.5) * 2,
          d = h * 4,
          f = Math.floor(d) % 4,
          g = d - Math.floor(d),
          v = [
            [-1, -1],
            [1, -1],
            [1, 1],
            [-1, 1],
          ],
          m = v[f],
          p = v[(f + 1) % 4],
          x = m[1] + (p[1] - m[1]) * g;
        return v3(
          u * o * (1 + 0.03 * (x + 1)),
          n + c * Math.abs(u) ** 2.6 + (x * s) / 2,
          ((m[0] + (p[0] - m[0]) * g) * r) / 2,
        );
      },
      28,
      16,
      a,
      6,
    );
  t.box(17.4, 1.05, 0.8, 0, 10.6, 0, VERMILION, 6, 0.1);
  for (let n of [1, -1])
    for (let s of [1, -1]) t.box(0.5, 0.35, 0.35, n * 7.95, 10.95, s * 0.5, SHRINE_DARK, 6, 0.04);
  if (
    (e(13.55, 0.95, 1.25, 9.7, VERMILION, 0.85),
    e(14.35, 0.62, 1.75, 10.6, SHRINE_DARK, 1.05),
    t.box(1.9, 2.3, 0.34, 0, 11.35, 0.2, SHRINE_DARK, 6, 0.08),
    t.box(1.5, 1.9, 0.4, 0, 11.55, 0.2, GOLD, 7, 0.05),
    t.box(1.25, 1.65, 0.44, 0, 11.67, 0.2, '#2e5a50', 6, 0.03),
    t.tube(
      Array.from({ length: 11 }, (n, s) => {
        let r = (s - 5) / 5;
        return [r * 6.4, 9.55 - 0.9 * (1 - r * r), 0.55];
      }),
      (n) => 0.13 + 0.16 * Math.sin(Math.PI * n),
      '#d8b468',
      8,
      8,
      40,
    ),
    i)
  )
    for (let n = 1; n < 6; n++) {
      let s = -6.4 + n * 2.13,
        r = 9.3 - 0.9 * (1 - (s / 6.4) ** 2);
      for (let o = 0; o < 3; o++)
        t.box(0.42, 0.46, 0.03, s + (o % 2 ? 0.18 : -0.05), r - 0.5 - o * 0.42, 0.58, '#fffaf0', 5, 0);
    }
  return t.geo();
}

/** The lake island: a round stone-walled platform (9.5 m inner radius) with crenellations, shrubs and a stone cap. */
function buildIsland() {
  let i = new GeoBuilder(),
    t = mulberry32(3),
    e = 30;
  for (let n = 0; n < e; n++) {
    let s = (n / e) * 6.2832 - 0.004,
      r = ((n + 1) / e) * 6.2832 + 0.004,
      o = 9.5 + (t() - 0.5) * 0.22,
      a = 12.8 + (t() - 0.5) * 0.8,
      c = 2.2 + t() * 0.4;
    i.surf(
      (l, h) => {
        let u = s + (r - s) * l,
          d = h * 4,
          f = Math.floor(d) % 4,
          g = d - Math.floor(d),
          v = [
            [0, -1],
            [1, -1],
            [1, 1],
            [0, 1],
          ],
          m = v[f],
          p = v[(f + 1) % 4],
          x = 0.22 * (Math.abs(l - 0.5) * 2) ** 8,
          _ = o + (a - o) * (m[0] + (p[0] - m[0]) * g);
        return v3(Math.cos(u) * (_ - x), Math.sin(u) * (_ - x), (m[1] + (p[1] - m[1]) * g) * (c - x));
      },
      6,
      16,
      n % 3 ? '#b8ab9e' : '#a39aa5',
      3,
      { uv: (l, h, u) => [u.z * 0.55 + 0.3, u.x * 0.05 + n], ao: () => 0.9 },
    );
  }
  for (let n of [1, -1])
    for (let s = 0; s < 7; s++)
      for (let r = 0; r < 4; r++) {
        let o = n * (12.2 + r * 3.1 + (s % 2) * 1.2),
          a = 2.5 - r * 3.2;
        -13.5 + s * 2.6 > a ||
          (i.push(o, -14 + s * 2.6, (t() - 0.5) * 0.5, (t() - 0.5) * 0.08),
          i.box(3, 2.5, 3.6 + t() * 0.6, 0, 0, 0, r % 2 ? '#b0a496' : '#9f97a2', 3, 0.24),
          i.pop());
      }
  for (let n = 0; n < 64; n++) {
    let s = 0.1 + t() * 2.95,
      r = t(),
      o = r < 0.35 ? 9.5 + t() * 0.3 : 12.6 + t() * 0.9,
      a = 0.35 + 0.75 * t() * t(),
      c = (t() - 0.5) * 4.6,
      l = r < 0.35 ? 1 + t() * 2.2 : 1;
    i.ball(
      a,
      Math.cos(s) * o,
      Math.sin(s) * o - (l - 1) * 0.6,
      c,
      ['#5f9e34', '#3f8a3a', '#7db43c', '#e884a4'][t() < 0.12 ? 3 : Math.floor(t() * 3)],
      9,
      8,
      l * 0.75,
      1.1,
      1.1,
    );
  }
  return (
    i.ball(1.1, 0, 14, 0, '#b8ab9e', 3, 12, 0.9),
    i.cyl(1.6, 1.2, 0.8, 0, 12.8, 0, '#a39aa5', 3, 12),
    i.geo()
  );
}

/** Arched wooden bridge, 30 m long and 9 m wide, with vermilion railings and gold-capped posts. */
function buildBridge() {
  let i = new GeoBuilder(),
    t = 30,
    e = (n) => 4 * (1 - (n / (t / 2)) ** 2);
  (i.surf((n, s) => v3((n - 0.5) * 9, e((s - 0.5) * t), (s - 0.5) * t), 4, 26, '#c08a52', 1, {
    flip: !0,
    uv: (n, s, r) => [r.z, r.x * 0.5],
  }),
    i.surf((n, s) => v3((n - 0.5) * 9, e((s - 0.5) * t) - 0.5, (s - 0.5) * t), 2, 20, '#7a4a30', 1, {
      ao: () => 0.6,
    }));
  for (let n of [1, -1]) {
    i.surf(
      (s, r) => {
        let o = (r - 0.5) * t;
        return v3(n * 4.55, e(o) + 0.15 - s * 0.85, o);
      },
      2,
      26,
      VERMILION,
      6,
    );
    for (let [s, r] of [
      [1.35, 0.13],
      [0.75, 0.08],
    ])
      i.tube(
        Array.from({ length: 15 }, (o, a) => {
          let c = (a / 14 - 0.5) * t;
          return [n * 4.4, e(c) + s, c];
        }),
        r,
        VERMILION,
        6,
        7,
        40,
      );
    for (let s = 0; s <= 12; s++) {
      let r = (s / 12 - 0.5) * t,
        o = s % 3 === 0;
      (i.cyl(o ? 0.17 : 0.09, o ? 0.17 : 0.09, o ? 1.7 : 1.35, n * 4.4, e(r), r, VERMILION, 6, 8, 1),
        o && i.ball(0.22, n * 4.4, e(r) + 1.85, r, GOLD, 7, 8, 1.3));
    }
    for (let s of [-7, 0, 7]) i.cyl(0.36, 0.32, e(s) + 5, n * 3.4, -5, s, VERMILION, 6, 9, 0);
  }
  for (let n of [-7, 0, 7]) i.box(8.4, 0.4, 0.4, 0, e(n) - 1.5, n, VERMILION, 6, 0.04);
  return i.geo();
}

// ───────────────────────── Street props ─────────────────────────

/** Small props; each returns a geometry with its base at y = 0. */
const PROP_BUILDERS = {};

/** Market stall with a striped canopy and fruit. */
PROP_BUILDERS.stall = () => {
  let i = new GeoBuilder();
  i.box(3.2, 0.9, 1.3, 0, 0, 0, WOOD_MID, 1, 0.04);
  for (let e of [1, -1]) for (let n of [1, -1]) i.cyl(0.06, 0.06, 2.6, e * 1.5, 0, n * 0.7, WOOD_DARK, 1, 6);
  for (let e = 0; e < 7; e++)
    i.surf(
      (n, s) => {
        let r = (s - 0.5) * 2;
        return v3(-1.9 + ((e + n) * 3.8) / 7, 2.95 - Math.abs(r) * 0.55, r * 1.25);
      },
      1,
      6,
      e % 2 ? '#fff0d4' : VERMILION,
      5,
    );
  let t = ['#e8632c', '#f2c033', '#7fb43a', '#d63a3a', '#e88aa0', '#8a5fb0'];
  for (let e = 0; e < 18; e++)
    i.ball(0.15, -1.35 + (e % 6) * 0.54, 1 + 0.05 * (e % 2), -0.4 + Math.floor(e / 6) * 0.4, t[e % 6], 9, 6);
  return i.geo();
};

/** Smaller stall with a sloped cloth roof, pots and two lanterns. */
PROP_BUILDERS.stall2 = () => {
  let i = new GeoBuilder();
  i.box(2.6, 1, 1.2, 0, 0, 0, WOOD_LIGHT, 1, 0.04);
  for (let t of [1, -1]) i.cyl(0.07, 0.07, 2.9, t * 1.25, 0, -0.5, WOOD_DARK, 1, 6);
  for (let t = 0; t < 5; t++)
    i.surf(
      (e, n) => v3(-1.5 + (t + e) * 0.6, 2.9 - n * 0.9, -0.6 + n * 2.1),
      1,
      3,
      t % 2 ? '#f4e4bc' : INDIGO,
      5,
    );
  for (let t = 0; t < 4; t++)
    i.cyl(0.17, 0.2, 0.32, -0.9 + t * 0.6, 1, 0, ['#3f7f8f', '#d9b25c', '#b5523a', '#6f9c4a'][t], 3, 8);
  return (addLantern(i, -1.3, 2.3, 0.9), addLantern(i, 1.3, 2.3, 0.9, '#ff8a3c'), i.geo());
};

/** Two-wheeled hand cart loaded with produce. */
PROP_BUILDERS.cart = () => {
  let i = new GeoBuilder();
  i.box(1.5, 0.5, 2.4, 0, 0.75, 0, WOOD_LIGHT, 1, 0.04);
  for (let t of [1, -1]) {
    (i.push(t * 0.9, 0.62, 0.2, 0, 0, 1.5708),
      i.tube(
        Array.from({ length: 14 }, (e, n) => [Math.cos(n * 0.4488) * 0.58, 0, Math.sin(n * 0.4488) * 0.58]),
        0.07,
        WOOD_DARK,
        1,
        6,
        28,
        !0,
      ));
    for (let e = 0; e < 4; e++)
      i.bar(
        [Math.cos(e * 0.785) * 0.55, 0, Math.sin(e * 0.785) * 0.55],
        [-Math.cos(e * 0.785) * 0.55, 0, -Math.sin(e * 0.785) * 0.55],
        0.035,
        WOOD_DARK,
        1,
        4,
      );
    (i.pop(), i.bar([t * 0.5, 0.9, -1.1], [t * 0.4, 0.5, -2.6], 0.05, WOOD_DARK, 1, 5));
  }
  for (let t = 0; t < 12; t++)
    i.ball(
      0.26,
      -0.45 + (t % 3) * 0.45,
      1.35 + 0.1 * (t % 2),
      -0.9 + (t >> 2) * 0.6,
      ['#f0a132', '#e8d27a', '#7fb43a'][t % 3],
      9,
      7,
    );
  return i.geo();
};

/** Stone lantern (toro) with a glowing light box. */
PROP_BUILDERS.lantern = () => {
  let i = new GeoBuilder();
  return (
    i.cyl(0.45, 0.4, 0.3, 0, 0, 0, STONE, 3, 8),
    i.cyl(0.17, 0.17, 1.2, 0, 0.3, 0, STONE, 3, 8),
    i.cyl(0.25, 0.42, 0.25, 0, 1.45, 0, STONE, 3, 6),
    i.box(0.5, 0.5, 0.5, 0, 1.7, 0, PAPER_GLOW, 4, 0.03),
    i.lathe(
      [
        [0.72, 0],
        [0.45, 0.2],
        [0.1, 0.38],
        [0, 0.55],
      ],
      0,
      2.18,
      0,
      '#8f8790',
      3,
      6,
    ),
    i.geo()
  );
};

/** Stack of crates and a barrel. */
PROP_BUILDERS.crates = () => {
  let i = new GeoBuilder();
  return (
    i.box(0.9, 0.8, 0.9, 0, 0, 0, WOOD_MID, 1, 0.05, 0.2),
    i.box(0.8, 0.7, 0.8, 0.9, 0, 0.2, WOOD_LIGHT, 1, 0.05, -0.3),
    i.box(0.7, 0.65, 0.7, 0.35, 0.8, 0.1, WOOD_MID, 1, 0.05, 0.5),
    i.lathe(
      [
        [0.32, 0],
        [0.42, 0.35],
        [0.42, 0.65],
        [0.32, 1],
        [0, 1],
      ],
      -0.95,
      0,
      0.2,
      WOOD_DARK,
      1,
      12,
    ),
    i.geo()
  );
};

/** Bamboo fence, 4 m long. */
PROP_BUILDERS.fence = () => {
  let i = new GeoBuilder();
  for (let t = 0; t < 9; t++)
    i.cyl(0.055, 0.055, 1.25 + 0.1 * (t % 2), -1.8 + t * 0.45, 0, 0, '#c9a65c', 1, 5);
  for (let t of [0.45, 0.95]) i.bar([-2, t, 0], [2, t, 0], 0.045, '#a8844a', 1, 5);
  return i.geo();
};

/** 12 m lantern pole with a cross arm (koi streamers hang from it). */
PROP_BUILDERS.pole = () => {
  let i = new GeoBuilder();
  return (
    i.cyl(0.12, 0.07, 12, 0, 0, 0, WOOD_MID, 1, 7),
    i.ball(0.22, 0, 12.1, 0, GOLD, 7, 8),
    i.bar([0, 11.6, 0], [1.4, 11.6, 0], 0.05, WOOD_DARK, 1, 5),
    i.geo()
  );
};

/** Paper lantern hanging from a short cord, origin at the hook: (colour, size). */
const hangingLamp = (i, t) => () => {
  let e = new GeoBuilder();
  return (e.bar([0, 0, 0], [0, -0.35, 0], 0.015, WOOD_DARK, 1, 4), addLantern(e, 0, -0.82, 0, i, t), e.geo());
};

PROP_BUILDERS.lamp = hangingLamp('#ff9a48', 1.35);

PROP_BUILDERS.lampR = hangingLamp('#ff5a3a', 1.5);

/** Wooden boat with a mat canopy, a pole and a lantern. */
PROP_BUILDERS.boat = () => {
  let i = new GeoBuilder(),
    t = (e, n) => {
      let s = (n - 0.5) * 5.6,
        r = 0.85 * Math.pow(Math.max(0, 1 - Math.abs(s / 2.8) ** 3), 0.6),
        o = (e - 0.5) * Math.PI;
      return v3(
        Math.sin(o) * r,
        0.42 - Math.cos(o) * 0.62 * (0.55 + 0.45 * r) + 0.5 * Math.abs(s / 2.8) ** 3,
        s,
      );
    };
  (i.surf(t, 12, 18, WOOD_LIGHT, 1, { uv: (e, n, s) => [e * 3, s.z] }),
    i.surf(
      (e, n) =>
        t(e, n)
          .multiplyScalar(0.93)
          .add(v3(0, 0.06, 0)),
      10,
      14,
      WOOD_MID,
      1,
      { uv: (e, n, s) => [e * 3, s.z] },
    ));
  for (let e of [-1.2, 0.6]) i.box(1.5, 0.07, 0.35, 0, 0.35, e, WOOD_DARK, 1, 0);
  return (
    i.surf(
      (e, n) => {
        let s = (e - 0.5) * 2.9;
        return v3(Math.sin(s) * 0.92, 0.45 + Math.cos(s) * 1, -0.2 + n * 2.2);
      },
      10,
      3,
      '#d9b26a',
      8,
      { uv: (e, n, s) => [s.z, e * 3] },
    ),
    i.bar([0.3, 0.4, -2.2], [0.9, 1.2, -4], 0.04, WOOD_DARK, 1, 5),
    addLantern(i, 0, 1.1, 2.4, '#ffb45c', 0.8),
    i.geo()
  );
};

/** Small wayside shrine (hokora) with a little torii in front. */
PROP_BUILDERS.shrine = () => {
  let i = new GeoBuilder();
  (i.box(3, 0.6, 3, 0, 0, 0, STONE, 3, 0.05),
    i.box(1.6, 1.6, 1.4, 0, 0.6, 0, WALL_CREAM, 0, 0),
    i.box(0.8, 1.1, 0.1, 0, 0.7, 0.72, VERMILION, 6, 0.02),
    i.push(0, 2.1, 0),
    i.surf(
      (t, e) => {
        let n = (e - 0.5) * 2;
        return v3((t - 0.5) * 2.8, 1.2 * (1 - Math.abs(n)) ** 1.5, n * 1.5);
      },
      4,
      8,
      '#000000',
      2,
      { uv: (t, e, n) => [n.x, e * 4] },
    ),
    i.pop());
  for (let t of [1, -1]) i.cyl(0.12, 0.12, 2.8, t * 1.3, 0, 3, VERMILION, 6, 7);
  return (
    i.box(3.4, 0.22, 0.25, 0, 2.8, 3, VERMILION, 6, 0.04),
    i.box(2.9, 0.16, 0.18, 0, 2.3, 3, VERMILION, 6, 0.02),
    i.geo()
  );
};

/** Festival rope, 16 m long and sagging in the middle (origin at the centre, hung between two points). */
PROP_BUILDERS.rope = () => {
  let i = new GeoBuilder();
  return (
    i.surf(
      (t, e) => {
        let n = (t - 0.5) * 2,
          s = e * 6.283;
        return v3(n * 8, -1.1 * (1 - n * n) + 0.03 * Math.sin(s), 0.03 * Math.cos(s));
      },
      16,
      4,
      '#6b4630',
      1,
    ),
    i.geo()
  );
};

/** Boulder (unit size; instances scale it). */
PROP_BUILDERS.rock = () => {
  let i = new GeoBuilder();
  return (
    i.surf(
      (t, e) => {
        let n = t * 6.2832,
          s = e * Math.PI,
          r = v3(Math.cos(n) * Math.sin(s), Math.cos(s), Math.sin(n) * Math.sin(s)),
          o = 1 + 0.22 * Math.sin(r.x * 4 + 1) * Math.cos(r.z * 5) + 0.14 * Math.sin(r.y * 7 + r.x * 3);
        return (r.multiplyScalar(o), (r.y *= 0.72), r);
      },
      14,
      9,
      '#a99f9c',
      3,
      { close: !0, flip: !0, uv: (t, e, n) => [n.x * 0.35 + 0.2, n.y * 0.3 + 0.2] },
    ),
    i.geo()
  );
};

/**
 * Populates the village: main-street houses along the lantern street, houses along the village
 * roads, scattered farmhouses, then stalls / carts / crates / lanterns, festival ropes with lamps,
 * lantern poles, boats, wayside shrines and rocks. `t` is the terrain height function.
 * Returns { I: Instancer, placed: [x, z, radius] footprints, poles, ropes, houses (per type), boats, block(x, z, r) }.
 */
export function buildVillage(i, t) {
  let e = mulberry32(91),
    n = new Instancer(i),
    s = [],
    r = HOUSE_KINDS.map(() => []),
    o = () => r.reduce((y, S) => y + S.length, 0),
    a = (y, S, E) => s.some((w) => Math.hypot(w[0] - y, w[1] - S) < w[2] + E),
    c = (y, S, E, w, A) =>
      [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
        [0, 1],
        [0, -1],
      ].map(([M, b]) => {
        let C = (M * E) / 2,
          U = (b * w) / 2,
          D = Math.cos(A),
          N = Math.sin(A);
        return [y + C * D + U * N, S - C * N + U * D];
      }),
    l = (y, S, E, w, A) => {
      let M = HOUSE_KINDS[w],
        b = Math.min(M.w, M.d) * 0.5,
        C = c(y, S, M.w, M.d, E);
      for (let [H, I] of C)
        if (
          roadClearance(H, I) < (A ? 0.9 : 0.5) ||
          riverNorthDist(H, I) < 9.5 ||
          villageMeadow(H, I) < 4.5 ||
          Math.hypot(H - OVERLOOK.x, I - OVERLOOK.z) < 60 ||
          nearestPath(H, I).d < 8.2
        )
          return !1;
      let U = Math.max(1, Math.round(Math.max(M.w, M.d) / b / 1.6)),
        D = [];
      for (let H = 0; H < U; H++) {
        let I = U > 1 ? (H / (U - 1) - 0.5) * (Math.max(M.w, M.d) - 2 * b) : 0,
          W = M.w > M.d,
          Y = W ? I : 0,
          J = W ? 0 : I;
        D.push([y + Y * Math.cos(E) + J * Math.sin(E), S - Y * Math.sin(E) + J * Math.cos(E), b * 0.97]);
      }
      if (D.some((H) => a(...H))) return !1;
      let N = C.map(([H, I]) => t(H, I)),
        $ = Math.min(...N),
        k = Math.max(...N);
      return k - $ > 2.6
        ? !1
        : (s.push(...D),
          r[w].push({
            x: y,
            y: ($ + k) / 2 + 0.12,
            z: S,
            s: 0.96 + 0.1 * e(),
            rot: E,
            hue: e(),
            tint: e(),
            seed: e(),
            main: A,
          }),
          !0);
    },
    h = [0, 4, 1, 0, 5, 1, 0, 9, 1, 4, 0, 7, 6, 1, 0, 4],
    u = [1, 7, 0, 3, 6, 1, 7, 2, 3, 0, 1, 5],
    d = 0;
  {
    let y = [4, 9, 5, 6, 4, 5, 9, 4, 6, 5, 4, 9],
      S = LANTERN_STREET,
      E = 0;
    for (let w = 6; w < S.length; w += 5)
      for (let A of [1, -1]) {
        if (((w / 5) | 0) % 2 === (A > 0 ? 0 : 1)) continue;
        let M = S[w],
          b = HOUSE_KINDS[y[E % y.length]];
        for (let C of [9, 10.2, 11.6]) {
          let [U, D] = [M.x + Math.cos(M.yaw) * A * (C + b.d / 2), M.z - Math.sin(M.yaw) * A * (C + b.d / 2)];
          if (l(U, D, M.yaw - A * 1.5708, y[E % y.length], !0)) {
            E++;
            break;
          }
        }
      }
  }
  VILLAGE_ROADS.slice(0, 9).forEach((y, S) => {
    let E = S ? 3.2 : 5.2;
    for (let w of [1, -1])
      for (let A = 1; A < y.length; A++) {
        let [M, b] = y[A - 1],
          [C, U] = y[A],
          D = Math.hypot(C - M, U - b),
          N = (C - M) / D,
          $ = (U - b) / D;
        for (let k = 0; k < D; k += 1.2) {
          let H = M + N * k,
            I = b + $ * k;
          if (villageMask(H, I) < 0.15) continue;
          let W = -$ * w,
            Y = N * w,
            J = Math.atan2(-W, -Y);
          for (let mt = 0; mt < 3; mt++) {
            let At = S ? u[Math.floor(e() * u.length)] : h[(d + mt) % h.length],
              G = (S ? E + 0.9 : 9) + HOUSE_KINDS[At].d / 2 + e() * 0.5;
            if (l(H + W * G, I + Y * G, J + (e() - 0.5) * 0.04, At, !S)) {
              d++;
              break;
            }
          }
        }
      }
  });
  for (let y = 0; y < 9e3 && o() < 330; y++) {
    let S = 18 + (e() - 0.5) * 360,
      E = -122 + (e() - 0.5) * 290;
    villageMask(S, E) < 0.3 ||
      l(
        S,
        E,
        Math.round(e() * 4) * 1.5708 + 0.12 * Math.sin(S * 0.02) + (e() - 0.5) * 0.3,
        e() < 0.04 ? 8 : u[Math.floor(e() * u.length)],
        !1,
      );
  }
  for (let [y, S] of [
    [190, 40],
    [205, 72],
    [186, 100],
    [-196, 20],
    [-214, 52],
    [225, 300],
    [232, 330],
    [-200, 300],
    [-212, 336],
    [120, 420],
    [95, 405],
  ]) {
    let E = t(y, S);
    E > 1 &&
      (r[2].push({ x: y, y: E, z: S, s: 1, rot: e() * 6, hue: e(), tint: e(), seed: e() }),
      s.push([y, S, 8]));
  }
  HOUSE_KINDS.forEach((y, S) => n.add(y.f(1), y.f(0), r[S], { near: 95 }));
  let f = {},
    g = (y, S, E, w, A = 1, M = null) => {
      (M == null && (M = t(S, E)),
        (f[y] ||= []).push({ x: S, y: M, z: E, rot: w, s: A, hue: e(), tint: e(), seed: e() }));
    },
    v = (y, S) => [y.x + Math.cos(y.yaw) * S, y.z - Math.sin(y.yaw) * S];
  LANTERN_STREET.forEach((y, S) => {
    if (!(riverNorthDist(y.x, y.z) < 22 || y.u > 23.2)) {
      for (let E of [1, -1]) {
        let w = e();
        if (S % 2 === (E > 0 ? 0 : 1)) {
          let [A, M] = v(y, E * (6.6 + e() * 0.7));
          w < 0.34
            ? g('stall', A, M, y.yaw - E * 1.57)
            : w < 0.52
              ? g('stall2', A, M, y.yaw - E * 1.57)
              : w < 0.62
                ? g('cart', A, M, y.yaw + e())
                : w < 0.76
                  ? g('crates', A, M, e() * 6, 1.1)
                  : w < 0.86 && g('lantern', A, M, y.yaw, 1.15);
        }
      }
      if (S % 5 === 2) {
        let E = t(y.x, y.z);
        g('rope', y.x, y.z, y.yaw, 1.12, E + 10.2);
        for (let w = -3; w <= 3; w++) {
          let A = w * 2.2,
            [M, b] = v(y, A),
            C = A / 8.96;
          g(w % 2 ? 'lamp' : 'lampR', M, b, y.yaw, 1, E + 10.2 - 1.23 * (1 - C * C));
        }
      }
    }
  });
  for (let y = 0; y < 400; y++) {
    let S = 18 + (e() - 0.5) * 360,
      E = -122 + (e() - 0.5) * 290,
      w = roadClearance(S, E);
    villageMask(S, E) < 0.3 ||
      w < 0.6 ||
      w > 4 ||
      a(S, E, 1.4) ||
      nearestPath(S, E).d < 7.5 ||
      riverNorthDist(S, E) < 9 ||
      (g(['lantern', 'fence', 'crates', 'fence', 'cart'][Math.floor(e() * 5)], S, E, e() * 6.28),
      s.push([S, E, 1.2]));
  }
  let m = [];
  LANTERN_STREET.forEach((y, S) => {
    if (S % 12 === 8 && riverNorthDist(y.x, y.z) > 14 && y.u < 23) {
      let E = t(y.x, y.z) + 14.2;
      g('rope', y.x, y.z, y.yaw, 1.2, E);
      for (let w of [-6.4, -2.2, 2.2, 6.4]) {
        let [A, M] = v(y, w);
        m.push({ x: A, z: M, y: E - 1.32 * (1 - (w / 9.6) ** 2) });
      }
    }
  });
  let p = [],
    x = (y, S, E) => {
      (g('pole', y, S, E), p.push({ x: y, z: S, y: t(y, S) + 11.6 }));
    };
  LANTERN_STREET.forEach((y, S) => {
    if (S % 7 === 3 && riverNorthDist(y.x, y.z) > 20 && y.u < 23) {
      let E = S % 2 ? 1 : -1,
        [w, A] = v(y, E * 8);
      x(w, A, y.yaw);
    }
  });
  for (let [y, S] of [
    [-20, 6],
    [-58, 8],
    [20, 12],
    [60, 4],
    [100, -30],
    [-100, -20],
  ])
    x(y, S, e() * 6);
  let _ = [];
  for (let [y, S] of [
    [34, 28],
    [48, 52],
    [22, 14],
    [-78, 40],
    [-96, 24],
    [-70, 120],
    [66, 150],
    [92, 88],
    [110, 60],
    [-110, 110],
    [5, 10],
    [-4, -130],
    [30, -132],
    [-62, -126],
    [56, -146],
    [-95, -116],
    [-30, 190],
    [60, 196],
  ])
    t(y, S) < -0.4 &&
      ((f.boat ||= []).push({ x: y, y: 0, z: S, rot: e() * 6, s: 1.1, hue: e(), seed: e() }), _.push([y, S]));
  for (let [y, S] of [
    [40, 400],
    [-96, 300],
    [150, 210],
    [160, 20],
    [-140, -190],
    [200, -150],
    [70, 700],
    [-40, 690],
    [30, 790],
  ])
    t(y, S) > 1 && g('shrine', y, S, e() * 6, 1.15);
  for (let y = 0; y < 2200; y++) {
    let S = (e() - 0.5) * 520,
      E = -330 + e() * 1150,
      w = t(S, E),
      A = E < 240 ? villageMeadow(S, E) : 99,
      M = nearestPath(S, E).d;
    if (M < 6 || M > 90) continue;
    let b = Math.hypot(t(S + 2, E) - t(S - 2, E), t(S, E + 2) - t(S, E - 2)) / 4;
    !((Math.abs(A) < 5 && e() < 0.5) || (b > 0.55 && e() < 0.6) || e() < 0.03) ||
      roadClearance(S, E) < 1 ||
      w < -2 ||
      villageMask(S, E) > 0.3 ||
      g('rock', S, E, e() * 6, 0.7 + 2.2 * e() * e(), w - 0.2);
  }
  for (let y in f) {
    let S = y.startsWith('lamp');
    n.add(PROP_BUILDERS[y](), null, f[y], {
      far: ['boat', 'pole', 'shrine'].includes(y) ? 1e9 : S || y === 'rope' ? 420 : 300,
      anim: S ? 'SWING' : y === 'boat' ? 'BOB' : '',
      mirror: ['boat', 'pole', 'rock'].includes(y),
    });
  }
  return (
    n.add(buildShrine(), null, [
      { x: OVERLOOK.x, y: OVERLOOK.y, z: OVERLOOK.z, s: 1, rot: 0.12, hue: 0.01, seed: 0.3 },
    ]),
    n.add(
      buildTorii(1),
      buildTorii(0),
      TORII_GATES.map((y, S) => ({ x: y.x, y: -0.4, z: y.z, s: 1, rot: y.yaw, hue: 0.5, seed: S * 0.13 })),
      { near: 200 },
    ),
    n.add(buildIsland(), null, [
      { x: ISLAND.x, y: ISLAND.y, z: ISLAND.z, s: 1, rot: ISLAND.yaw, hue: 0.5, seed: 0.4 },
    ]),
    n.add(buildBridge(), null, [
      { x: BRIDGE.x, y: 7.5, z: BRIDGE.z, s: 1, rot: BRIDGE.yaw, hue: 0.5, seed: 0.2 },
    ]),
    console.log('houses', o(), r.map((y) => y.length).join(' ')),
    {
      I: n,
      placed: s,
      poles: p,
      ropes: m,
      houses: r,
      boats: _,
      block: (y, S, E) => s.some((w) => Math.hypot(w[0] - y, w[1] - S) < w[2] + E + 1.5),
    }
  );
}

/** Cheap 2D hash, 0..1. */
const hash2 = (i, t) => {
  let e = Math.sin(i * 127.1 + t * 311.7) * 43758.5453;
  return e - Math.floor(e);
};

/**
 * The cliff behind the waterfall: a mesh that hugs the terrain where it drops from the plateau to
 * the lake, shaded as layered rock with moss and a wet darkening near the water. Returns the spots
 * (on the cliff ledges) where garden plants can grow.
 */
export function createCliff(i) {
  let a = [],
    c = [],
    l = [],
    h = [],
    u = mulberry32(44),
    d = [
      [WATERFALL.z, 18],
      [WATERFALL.z + 27, 6],
      [WATERFALL.z - 27, 5],
    ];
  for (let p = 0; p <= 150; p++) {
    let x = lerp(438, 600, p / 150),
      _ = -70,
      y = [];
    for (let S = 84; S >= 0; S--) {
      let E = lerp(8, 121, S / 84),
        w = _,
        A = 4,
        M = terrainHeight(w, x) >= E;
      if (M) {
        let b = w;
        for (; b < A && terrainHeight(b + 3, x) >= E;) b += 3;
        ((w = b), (A = b + 3));
        for (let C = 0; C < 4; C++) {
          let U = (w + A) / 2;
          terrainHeight(U, x) >= E ? (w = U) : (A = U);
        }
        _ = w;
      }
      y[S] = [_, E, M];
    }
    for (let S = 0; S <= 84; S++) {
      let [E, w, A] = y[S],
        M = fbm2D(x * 0.018 + 3, w * 0.016, 3) - 0.45,
        b = valueNoise2D(x * 0.16, w * 0.16) - 0.5,
        C = w * 0.118 + x * 0.016 + M * 2.6 + b * 0.22,
        U = Math.floor(C),
        D = C - U,
        N = x * (0.062 + 0.05 * hash2(U, 3)) + hash2(U, 1) * 9 + M * 1.2 + b * 0.18,
        $ = Math.floor(N),
        k = hash2($, U),
        H = 1;
      for (let [J, mt] of d) H = Math.min(H, smoothstep(mt - 3, mt + 4, Math.abs(x - J)));
      let I = smoothstep(438, 452, x) * smoothstep(600, 588, x),
        W = smoothstep(0, 0.25, D) * 0.9 + smoothstep(0.72, 0.9, D) * 0.9,
        Y = (0.35 + k * 3.2 + W + 1.2 * (valueNoise2D(x * 0.5, w * 0.5) - 0.4)) * H * I + 0.15 + (1 - I) * -2;
      (a.push(A ? E + Y : E - 1.5, w - 0, x),
        c.push(C, N, H, A ? 1 : 0),
        A &&
          H > 0.9 &&
          I > 0.8 &&
          D > 0.86 &&
          w > 16 &&
          w < 116 &&
          u() < 0.2 &&
          h.push({ x: E + Y + 0.1, y: w - 0.1, z: x, s: 0.55 + 0.75 * u(), big: u() < 0.16 }));
    }
  }
  let f = 85;
  for (let p = 0; p < 150; p++)
    for (let x = 0; x < 84; x++) {
      let _ = p * f + x;
      c[_ * 4 + 3] + c[(_ + 1) * 4 + 3] + c[(_ + f) * 4 + 3] + c[(_ + f + 1) * 4 + 3] < 3 ||
        l.push(_, _ + 1, _ + f, _ + f, _ + 1, _ + f + 1);
    }
  let g = new THREE.BufferGeometry();
  (g.setAttribute('position', new THREE.Float32BufferAttribute(a, 3)),
    g.setAttribute('aB', new THREE.Float32BufferAttribute(c, 4)),
    g.setIndex(l),
    g.computeVertexNormals());
  let v = new THREE.Mesh(
    g,
    new THREE.ShaderMaterial({
      side: THREE.DoubleSide,
      uniforms: withShared(),
      vertexShader:
        'attribute vec4 aB;varying vec4 vB;varying vec3 vW,vN;void main(){vB=aB;vW=position;vN=normal;gl_Position=projectionMatrix*viewMatrix*vec4(position,1.);}',
      fragmentShader: `${GLSL_LIGHTING}varying vec4 vB;varying vec3 vW,vN;void main(){vec3 n=normalize(vN);if(n.x<0.)n=-n;vec2 q=vW.zy;float b1=texture(tBrush,vec2(q.x*.030,q.y*.052)).g-.5,b2=texture(tBrush,q.yx*vec2(.075,.11)).r-.5,nz=texture(tN,q*.030).r-.5,nf=texture(tN,q*.09).g-.5;
   float bed=vB.x+b2*.10+nf*.10,id=floor(bed),f=fract(bed),bx=vB.y+b2*.06+nf*.08,jd=floor(bx),g=fract(bx),tn=h12(vec2(jd+37.,id+11.)),sb=h12(vec2(floor(bx*2.+id),floor(bed*2.)));float t=.50+(tn-.5)*.62+(sb-.5)*.16+b1*.60+b2*.26;
   vec3 c=mix(vec3(.17,.135,.28),vec3(.42,.28,.31),smoothstep(.05,.36,t));c=mix(c,vec3(.74,.49,.34),smoothstep(.34,.68,t));c=mix(c,vec3(.97,.77,.53),smoothstep(.68,1.02,t));
   float und=smoothstep(.17,.02,f),top=smoothstep(.80,.90,f),cr=smoothstep(.055,.0,min(g,1.-g)-.01)*(1.-top);c=mix(c,vec3(.15,.11,.25),und*.75+cr*.8);c=mix(c,vec3(1.,.84,.60),smoothstep(.66,.80,f)*(1.-top)*.45);
   float ms=top*smoothstep(-.20,.02,nz+nf*.5+(tn-.5)*.4)+smoothstep(.12,.26,nz+b1*.35)*.65*smoothstep(.15,.5,f);ms=max(ms,smoothstep(.50,.75,n.y+nf*.4));vec3 gr=mix(vec3(.07,.26,.07),vec3(.36,.58,.11),smoothstep(-.35,.45,b2+b1+(f-.9)*3.));c=mix(c,gr,clamp(ms,0.,1.)*.92);
   float wet=1.-vB.z;c=mix(c,c*vec3(.34,.42,.52),wet*.85);vec3 nn=normalize(n+vec3(0.,top*.8-und*.9,(g-.5)*.35+b1*.5)+vec3(0.,b2,b1)*.35);float vis=sunVis(vW,n);vec3 o=paint(c,nn,vis,.62+.38*smoothstep(0.,.35,f));float rim=pow(1.-max(dot(n,normalize(uCam-vW)),0.),3.);o+=uSunCol*rim*vis*c*.25;gl_FragColor=vec4(air(o,vW),1.);}`,
    }),
  );
  (v.layers.enable(1), (v.name = 'cliff'), i.add(v));
  let m = new THREE.Mesh(
    g,
    depthOnlyMaterial('void main(){gl_Position=projectionMatrix*viewMatrix*vec4(position,1.);}', {}),
  );
  return (m.layers.set(3), m.layers.enable(4), i.add(m), h);
}

// ───────────────────────── Shrine hill ─────────────────────────

/** The three terraces around the overlook: [outer radius, height, inner radius] in metres. */
const TERRACE_RINGS = [
  [47.4, 13.9, 43],
  [43, 18, 39],
  [39, 22.1, 35.6],
];

const DEG = Math.PI / 180;

/** Compass direction (around the overlook) of the stairs that climb the hill. */
const SHRINE_AXIS = -43 * DEG;

const STONE_LIGHT = '#b6a898';

const STONE_DARK = '#a1969c';

/** Polar position [angle, radius] of the small side shrine on the hill. */
const SIDE_SHRINE = [-63 * DEG, 55];

/** Polar coordinates around the overlook centre -> world [x, z]. */
const polar = (i, t) => [OVERLOOK.x + Math.sin(i) * t, OVERLOOK.z + Math.cos(i) * t];

/** True when (x, z) lies on the shrine hill: within 64 m of the overlook, on the stair axis, by the side shrine, or on a terrace ring at or below height y (grown by `margin`). */
export function onShrineHill(i, t, e, n = 0) {
  let s = i - OVERLOOK.x,
    r = t - OVERLOOK.z,
    o = Math.hypot(s, r);
  if (o > 64) return !1;
  let a = Math.atan2(s, r);
  if (Math.abs(a - SHRINE_AXIS) * o < 4.6 + n && o < 61) return !0;
  let c = polar(...SIDE_SHRINE);
  if (Math.hypot(i - c[0], t - c[1]) < 5.5 + n) return !0;
  for (let [l, h, u] of TERRACE_RINGS) if (o < l + 1.2 + n && o > u - 0.5 && h > e - 0.4) return !0;
  return !1;
}

/** Stone lantern added to a builder at (x, y, z), turned by `yaw` and scaled. */
function addStoneLantern(i, t, e, n, s = 0, r = 1) {
  (i.push(t, e, n, s, 0, 0, r),
    i.box(1.1, 0.35, 1.1, 0, 0, 0, STONE_DARK, 3, 0.06),
    i.cyl(0.26, 0.22, 1.35, 0, 0.35, 0, STONE_LIGHT, 3, 8, 0),
    i.box(0.86, 0.22, 0.86, 0, 1.7, 0, STONE_DARK, 3, 0.05),
    i.box(0.62, 0.62, 0.62, 0, 1.92, 0, '#ffd27a', 10, 0.03));
  for (let o of [1, -1])
    for (let a of [1, -1]) i.box(0.13, 0.62, 0.13, o * 0.31, 1.92, a * 0.31, STONE_LIGHT, 3, 0);
  (i.lathe(
    [
      [0.86, 0],
      [0.7, 0.18],
      [0.3, 0.5],
      [0.1, 0.62],
    ],
    0,
    2.54,
    0,
    STONE_DARK,
    3,
    6,
  ),
    i.ball(0.15, 0, 3.22, 0, STONE_LIGHT, 3, 8, 1.3),
    i.pop());
}

/**
 * Builds the hill under the shrine: three round terraces with stone retaining walls and a grassy
 * top, the stairs with stone lanterns along SHRINE_AXIS, a side shrine with its own torii, and
 * garden plants (e: spots from createCliff). Adds everything to the Instancer `i`; `t` is the terrain height function.
 */
export function buildShrineHill(i, t, e) {
  let n = mulberry32(91),
    s = new GeoBuilder(),
    r = (x, _) => t(...polar(x, _));
  (TERRACE_RINGS.forEach(([x, _, y], S) => {
    let E = _ - 4.6,
      w = (A) => x + 0.12 * Math.sin(A * 23 + S) + 0.08 * Math.sin(A * 51);
    for (let A = 0; A < 12; A++) {
      let M = (b) => (A + b) * 30 * DEG;
      (s.surf(
        (b, C) => {
          let U = M(b),
            D = w(U) + 0.55 * (1 - C) ** 1.6;
          return v3(Math.sin(U) * D, E + C * (_ - E), Math.cos(U) * D);
        },
        14,
        5,
        S % 2 ? '#b09fa0' : STONE_LIGHT,
        3,
        { uv: (b, C, U) => [M(b) * x * 0.62, U.y * 0.62], ao: (b, C) => 0.62 + 0.38 * C },
      ),
        s.surf(
          (b, C) => {
            let U = M(b),
              D = C * 3,
              N = Math.min(2, Math.floor(D)),
              $ = D - N,
              k = [
                [0.18, -0.34],
                [0.18, 0.1],
                [-0.62, 0.12],
                [-0.62, -0.05],
              ],
              H = w(U) + k[N][0] + (k[N + 1][0] - k[N][0]) * $;
            return v3(Math.sin(U) * H, _ + k[N][1] + (k[N + 1][1] - k[N][1]) * $, Math.cos(U) * H);
          },
          14,
          3,
          '#cbbca6',
          3,
          { uv: (b, C) => [M(b) * x * 0.5, C * 0.4] },
        ),
        s.surf(
          (b, C) => {
            let U = M(b),
              D = w(U) - 0.5 - C * (x - y + 0.6);
            return v3(Math.sin(U) * D, _ + 0.02 + 0.15 * Math.sin(C * 3.1), Math.cos(U) * D);
          },
          14,
          3,
          '#6da83a',
          9,
        ));
    }
    for (let A = -180; A < 180; A += 1.9 + 1.1 * n()) {
      let M = A * DEG;
      if (!(Math.abs(M - SHRINE_AXIS) * x < 4.2)) {
        for (let [b, C] of [
          [1.5 + 0.5 * n(), 0],
          [3 + 0.5 * n(), 0],
        ]) {
          let [U, D] = polar(M + 0.01 * n(), x - b);
          t(U, D) > _ + 0.3 ||
            (b > 2 && n() < 0.45) ||
            e.push({
              x: U,
              y: _ - 0.05,
              z: D,
              s: b > 2 ? 0.62 + 0.3 * n() : 0.5 + 0.22 * n(),
              big: C,
              garden: 1,
            });
        }
        if (n() < 0.13) {
          let [b, C] = polar(M, x - 2.4);
          t(b, C) < _ && e.push({ x: b, y: _ - 0.1, z: C, s: 1.35 + 0.35 * n(), big: 1, garden: 1 });
        }
      }
    }
  }),
    s.push(0, 0, 0, SHRINE_AXIS));
  let o = 33,
    a = 52.2,
    c = 34.4,
    l = r(SHRINE_AXIS, a),
    h = 24.9,
    u = (x) => l + (h - l) * x;
  for (let x = 0; x < o; x++) {
    let _ = x / (o - 1),
      y = a + (c - a) * _;
    s.box(5.6, 3.2, 0.62, 0, u(_) - 3, y, x % 2 ? '#d2c4ae' : '#c3b4a4', 3, 0.05);
  }
  for (let x of [1, -1]) {
    s.surf(
      (_, y) => {
        let S = _ * 3,
          E = Math.min(2, Math.floor(S)),
          w = S - E,
          A = [
            [2.75, -3.4],
            [2.75, 0.65],
            [3.5, 0.65],
            [3.5, -3.4],
          ],
          M = A[E][0] + (A[E + 1][0] - A[E][0]) * w,
          b = A[E][1] + (A[E + 1][1] - A[E][1]) * w;
        return v3(x * M, u(y) + b, a + 0.3 + (c - a) * y);
      },
      3,
      18,
      STONE_DARK,
      3,
      { flip: x < 0, uv: (_, y, S) => [S.z * 0.5, S.y * 0.5 + _] },
    );
    for (let _ of [0, 0.27, 0.53, 0.8]) {
      let y = a + (c - a) * _;
      (s.box(1.5, 3.8, 1.5, x * 3.3, u(_) - 2.9, y, STONE_LIGHT, 3, 0.07),
        addStoneLantern(s, x * 3.3, u(_) + 0.9, y, 0, 0.95));
    }
    for (let _ of [55.5, 59.5]) addStoneLantern(s, x * 3.6, r(SHRINE_AXIS, _) - 0.1, _, 0, 1.1);
  }
  for (let x = 0; x < 9; x++)
    s.box(
      3.4 + 0.5 * n(),
      0.5,
      0.95,
      (n() - 0.5) * 0.4,
      r(SHRINE_AXIS, 53.4 + x * 1.15) - 0.4,
      53.4 + x * 1.15,
      x % 2 ? '#cdbfae' : '#b9acab',
      3,
      0.08,
      (n() - 0.5) * 0.1,
    );
  (s.push(0, 24.3, 33.4),
    s.box(7.4, 4.4, 2.2, 0, 0, 0, '#fbf3e4', 0, 0),
    s.box(4.3, 3.5, 2.4, 0, 0.1, 0, WOOD_DARK, 1, 0.04));
  for (let x of [-1, 1]) {
    s.box(0.5, 4.3, 2.6, x * 2.4, 0, 0, WOOD_LIGHT, 1, 0.04);
    for (let _ of [0.9, 2.4]) s.ball(0.16, x * 0.5, _, 1.25, GOLD, 7, 8);
  }
  (s.box(5.6, 0.55, 2.6, 0, 3.6, 0, WOOD_LIGHT, 1, 0.04),
    addRoof(s, 0, 4.3, 0, 7.8, 2.6, 1.9, 1.1, { lift: 0.5 }));
  for (let x of [1, -1]) addGable(s, x, 7.8, 2.6, 1.8, 4.3, '#fbf3e4', 1.45);
  (s.pop(), s.pop());
  let [d, f] = SIDE_SHRINE,
    g = r(d, f) + 0.35;
  (s.push(Math.sin(d) * f, g, Math.cos(d) * f, d + 0.55),
    s.box(7.4, 1.6, 6.8, 0, -1.2, 0, STONE_LIGHT, 3, 0.06));
  for (let x = 0; x < 3; x++) s.box(3, 0.3, 0.6, 0, -0.2 - x * 0.28, 3.7 + x * 0.5, STONE_DARK, 3, 0.03);
  (s.box(4.6, 3, 3.8, 0, 0.4, -0.3, '#fbf0dc', 0, 0), s.box(2.2, 2.3, 0.2, 0, 0.5, 1.66, '#ffcf78', 10, 0));
  for (let x = 0; x < 5; x++) s.box(0.1, 2.3, 0.16, -1 + x * 0.5, 0.5, 1.74, VERMILION, 6, 0);
  for (let x of [-2.9, -1.3, 1.3, 2.9])
    for (let _ of [2.5, -2.6]) s.cyl(0.17, 0.16, 3.4, x, 0.4, _, VERMILION, 6, 10, 0);
  for (let x of [2.5, -2.6]) s.box(6.6, 0.32, 0.32, 0, 3.5, x, VERMILION, 6, 0.03);
  for (let x of [-3, 3]) s.box(0.32, 0.32, 5.6, x, 3.5, 0, VERMILION, 6, 0.03);
  (addRoof(s, 0, 3.75, 0, 6.6, 5.8, 3, 1.3, { lift: 0.9, ridge: 2.6 }),
    s.tube(
      [
        [-2.6, 3.2, 2.75],
        [-1.3, 2.75, 2.8],
        [0, 2.6, 2.8],
        [1.3, 2.75, 2.8],
        [2.6, 3.2, 2.75],
      ],
      0.16,
      '#d8b468',
      8,
      8,
      20,
    ),
    s.ball(0.3, 0, 7, 0, GOLD, 7, 8, 1.4));
  for (let x of [1, -1]) addStoneLantern(s, x * 4.6, -0.4, 4.6, 0, 1);
  (s.pop(), i.add(s.geo(), null, [{ x: OVERLOOK.x, y: 0, z: OVERLOOK.z, s: 1, rot: 0, seed: 0.3 }]));
  let v = buildTorii(0),
    [m, p] = polar(SHRINE_AXIS, 57.4);
  i.add(v, null, [{ x: m, y: r(SHRINE_AXIS, 57.4) + 0.4, z: p, s: 0.4, rot: SHRINE_AXIS, seed: 0.6 }]);
}
