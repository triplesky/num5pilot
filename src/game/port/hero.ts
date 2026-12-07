// @ts-nocheck
// The hero: the red biplane and the cat pilot. Ported 1:1 from the original.
// See README.md in this folder for conventions and the plane's material ids.
//
// Contents: the biplane model (wings, fuselage, cowl, radial engine, exhausts, struts, wires,
// landing gear, tail surfaces, propeller) and its shader · the cat as a signed-distance model
// meshed with marching cubes, 18 fur shells, eyes, eyelids, goggles, nose, mouth, whiskers ·
// the scarf (verlet rope) · the Hero class that assembles and poses all of it.
import * as THREE from 'three';
import {
  GLSL_BASE,
  GLSL_LIGHTING,
  GeoBuilder,
  canvasTexture,
  clamp,
  depthOnlyMaterial,
  lerp,
  makeCanvas,
  sharedUniforms,
  smoothstep,
  v3,
  withShared,
} from './core';
import { DUCK, HEAD_PITCH, HEAD_ROLL, HEAD_YAW, HOLD, SQUINT, WET } from './course';

// ───────────────────────── The biplane ─────────────────────────

/** Plane palette (hex, converted to linear RGB by the builder). */
const PLANE_RED = '#d22a22';

const PLANE_CREAM = '#f6e6c4';

const PLANE_WOOD = '#b9743a';

const PLANE_METAL = '#6d6f7c';

const PLANE_DARK = '#3a3440';

const PLANE_BROWN = '#8a4a26';

const PLANE_GOLD = '#e0ab4a';

/**
 * Adds one wing to the builder: a closed airfoil surface swept along the span.
 * @param i builder
 * @param t half-span (the wing runs from x = -t to x = +t)
 * @param e chord at the root
 * @param n z of the wing's reference line; the leading edge is 0.42 chord ahead of it (toward -Z, the nose) and the trailing edge 0.58 chord behind
 * @param s height of the root (y)
 * @param r dihedral: rise per metre of span
 * @param o material id (10 = upper wing, 11 = lower wing)
 * @param tip length of the rounded tip; th maximum thickness
 * The chord shrinks toward the tips, the upper surface is scalloped between the ribs, and the
 * trailing edge has a slight wave. uv = [span, chordwise 0..1].
 */
const addWing = (i, t, e, n, s, r, o, a, { tip: c = 0.55, th: l = 0.115 } = {}) => {
  let h = (u, d) => {
    let f = u * 2 - 1,
      g = f * t,
      v = Math.abs(f),
      m = Math.max(0, (v - (1 - c / t)) / (c / t)),
      p = Math.sqrt(Math.max(0, 1 - m * m)),
      x = d * 2 * Math.PI,
      _ = e * (0.3 + 0.7 * p),
      S = (-Math.cos(x) + 1) / 2,
      E = n + (S - 0.42) * _,
      w = S > 0.9 ? 0.045 * Math.abs(Math.sin(g * 5.2)) * (1 - m) : 0;
    E -= w * (S - 0.9) * 10;
    let A = l * (0.25 + 0.75 * p) * 2.4 * Math.sqrt(Math.max(0, S + 0.004)) * (1 - S) * 1.6 + 0.012,
      M = 0.1 * e * 1.1 * S * (1 - S) * 2,
      C = -0.016 * (1 - (0.5 + 0.5 * Math.cos(g * 5.2 * 2)) ** 6) * (S > 0.08 ? 1 : 0) * (1 - S);
    return v3(
      g,
      s + r * Math.abs(g) + M + (Math.sin(x) > 0 ? -1 : 1) * A * 0.55 + (Math.sin(x) > 0 ? 0 : C),
      E,
    );
  };
  i.surf(h, 96, 22, PLANE_RED, o, { flip: !0, uv: (u, d, f) => [f.x, (f.z - n) / e] });
};

/**
 * Builds the whole airframe and returns { body, rudder, elev, ail, prop, sec } geometries.
 * Model space: metres, +Y up, the nose toward -Z (the propeller sits at z = -1.94, the tail at z = +2.2).
 *
 *  - body    fuselage (a superellipse section interpolated through 9 stations from z = -1.62 to 2.45),
 *            tail cone, cockpit coaming and floor, windscreen and its brass frame, engine cowl,
 *            crankcase, 7-cylinder radial engine with cooling fins and push rods, exhaust pipes,
 *            interplane and cabane struts, bracing wires, landing gear with wheels, tail skid
 *  - rudder / elev / ail   separate so they can pivot (material 15 carries the red number 5)
 *  - prop    spinner and two twisted blades (spins about its local Z)
 *  - sec     fuselage section function (z) => [halfWidth, halfHeight, centreY]
 */
function buildBiplane() {
  let i = new GeoBuilder(),
    t = {};
  (addWing(i, 2.65, 1.3, -0.8, 1.36, 0.045, 10), addWing(i, 2.25, 1.18, -0.42, -0.06, 0.075, 11));
  let e = [
      [-1.62, 0.6, 0.58, 0.16],
      [-1.45, 0.7, 0.68, 0.15],
      [-1, 0.74, 0.74, 0.14],
      [-0.4, 0.74, 0.76, 0.16],
      [0.2, 0.72, 0.74, 0.18],
      [0.8, 0.64, 0.68, 0.2],
      [1.4, 0.46, 0.5, 0.26],
      [2, 0.27, 0.32, 0.34],
      [2.45, 0.12, 0.18, 0.42],
    ],
    n = (l) => {
      let h = 0;
      for (; h < e.length - 2 && l > e[h + 1][0];) h++;
      let u = (l - e[h][0]) / (e[h + 1][0] - e[h][0]),
        d = (f) => {
          let g = e[Math.max(0, h - 1)][f],
            v = e[h][f],
            m = e[h + 1][f],
            p = e[Math.min(e.length - 1, h + 2)][f];
          return v + 0.5 * u * (m - g + u * (2 * g - 5 * v + 4 * m - p + u * (3 * (v - m) + p - g)));
        };
      return [d(1), d(2), d(3)];
    };
  ((t.sec = n),
    i.surf(
      (l, h) => {
        let u = -1.62 + h * 4.07,
          [d, f, g] = n(u),
          v = l * 2 * Math.PI,
          m = Math.cos(v),
          p = Math.sin(v),
          x = Math.pow(Math.abs(m) ** 2.5 + Math.abs(p) ** 2.5, -1 / 2.5);
        return v3(m * x * d, g + p * x * f, u);
      },
      40,
      44,
      PLANE_RED,
      12,
      { flip: !0, close: !0, uv: (l, h, u) => [l, u.z] },
    ),
    i.ball(0.17, 0, 0.42, 2.44, PLANE_RED, 12, 12, 1, 0.6, 0.6));
  let s = [];
  for (let l = 0; l < 20; l++) {
    let h = (l / 20) * 6.283,
      u = 0.55 + Math.sin(h) * 0.62,
      d = Math.cos(h) * 0.52,
      [f, g, v] = n(u),
      m = Math.min(0.96, Math.abs(d) / f);
    s.push([d, v + g * Math.pow(1 - m ** 2.5, 1 / 2.5) + 0.02, u]);
  }
  (i.tube(s, 0.075, PLANE_BROWN, 4, 8, 44, !0),
    i.push(0, 0.8, 0.55),
    i.cyl(0.52, 0.52, 0.06, 0, 0, 0, '#4a2a24', 4, 24, 1, 1),
    i.pop(),
    i.surf(
      (l, h) => {
        let u = (l - 0.5) * 2.1,
          d = 0.5 - 0.05 * h;
        return v3(
          Math.sin(u) * d,
          0.86 + h * 0.3 - 0.1 * Math.abs(Math.sin(u)),
          -0.02 - Math.cos(u) * d * 0.55 + 0.42 - 0.3 * (1 - h),
        );
      },
      14,
      4,
      '#d9f2f4',
      6,
    ),
    i.tube(
      [
        [-0.42, 0.98, 0.16],
        [-0.28, 1.14, 0.02],
        [0, 1.18, -0.04],
        [0.28, 1.14, 0.02],
        [0.42, 0.98, 0.16],
      ],
      0.018,
      PLANE_GOLD,
      5,
      5,
      20,
    ),
    i.surf(
      (l, h) => {
        let u = l * 6.28319,
          d = h * 3.14159,
          f = 0.7 + 0.075 * Math.sin(d) + (h > 0.5 ? -0.02 : 0);
        return v3(Math.cos(u) * f, 0.16 + Math.sin(u) * f, -1.6 - 0.1 * Math.cos(d) * 1.6 - 0.12);
      },
      36,
      10,
      PLANE_CREAM,
      0,
      { close: !0 },
    ),
    i.push(0, 0.16, -1.62, 0, -Math.PI / 2),
    i.cyl(0.62, 0.6, 0.06, 0, -0.04, 0, '#4b4450', 2, 28, 1),
    i.lathe(
      [
        [0.3, 0],
        [0.3, 0.1],
        [0.24, 0.22],
        [0.12, 0.28],
        [0, 0.29],
      ],
      0,
      0,
      0,
      PLANE_METAL,
      2,
      20,
    ),
    i.pop());
  for (let l = 0; l < 7; l++) {
    let h = (l / 7) * 6.28319 + 0.4489;
    i.push(0, 0.16, -1.78, 0, 0, h);
    for (let u = 0; u < 6; u++)
      i.cyl(
        0.125 - 0.006 * u,
        0.125 - 0.006 * u,
        0.03,
        0,
        0.24 + u * 0.052,
        0,
        u % 2 ? '#575869' : PLANE_METAL,
        2,
        12,
      );
    (i.cyl(0.085, 0.075, 0.32, 0, 0.22, 0, '#8d8d9a', 2, 10),
      i.ball(0.085, 0, 0.57, 0, '#8d8d9a', 2, 8, 0.7),
      i.bar([0.06, 0.5, -0.05], [0.06, 0.12, -0.14], 0.012, PLANE_GOLD, 5, 5),
      i.bar([-0.06, 0.5, -0.05], [-0.06, 0.12, -0.14], 0.012, PLANE_GOLD, 5, 5),
      i.pop());
  }
  for (let l of [1, -1])
    for (let h = 0; h < 3; h++)
      i.tube(
        [
          [l * 0.5, -0.22 - h * 0.1, -1.45],
          [l * 0.7, -0.3 - h * 0.09, -1.25],
          [l * 0.74, -0.34 - h * 0.08, -1 + h * 0.08],
        ],
        0.052,
        '#9a6a4c',
        2,
        7,
        10,
      );
  let r = (l) => 1.33 + 0.045 * Math.abs(l),
    o = (l) => 0 + 0.075 * Math.abs(l);
  for (let l of [1, -1]) {
    for (let [u, d] of [
      [-0.82, -1.12],
      [-0.12, -0.42],
    ]) {
      let f = v3(l * 1.78, o(1.78), u),
        g = v3(l * 1.92, r(1.92), d);
      for (let v of [-0.03, 0.03])
        i.bar(f.clone().add(v3(0, 0, v)), g.clone().add(v3(0, 0, v)), 0.034, PLANE_WOOD, 1, 7);
    }
    for (let u of [-1.02, -0.45])
      i.bar([l * 0.38, 0.78, u + 0.05], [l * 0.52, r(0.5), u], 0.032, PLANE_WOOD, 1, 7);
    let h = (u, d) => i.bar(u, d, 0.0085, '#e9dfc8', 2, 4);
    (h([l * 0.55, 0.15, -0.8], [l * 1.9, r(1.9), -1.1]),
      h([l * 0.55, 0.15, -0.2], [l * 1.9, r(1.9), -0.42]),
      h([l * 0.5, r(0.5), -1.02], [l * 1.78, o(1.78), -0.82]),
      h([l * 0.5, r(0.5), -0.45], [l * 1.78, o(1.78), -0.12]),
      i.bar([l * 0.42, -0.4, -0.95], [l * 0.72, -1.02, -0.78], 0.042, PLANE_WOOD, 1, 7),
      i.bar([l * 0.42, -0.42, -0.25], [l * 0.72, -1.02, -0.78], 0.042, PLANE_WOOD, 1, 7),
      i.push(l * 0.84, -1.04, -0.78, 0, 0, Math.PI / 2),
      i.lathe(
        [
          [0.1, -0.1],
          [0.24, -0.115],
          [0.33, -0.1],
          [0.385, -0.04],
          [0.385, 0.04],
          [0.33, 0.1],
          [0.24, 0.115],
          [0.1, 0.1],
        ],
        0,
        0,
        0,
        PLANE_DARK,
        3,
        24,
      ),
      i.lathe(
        [
          [0, -0.13],
          [0.14, -0.125],
          [0.22, -0.1],
          [0.22, 0.1],
          [0.14, 0.125],
          [0, 0.13],
        ],
        0,
        0,
        0,
        PLANE_CREAM,
        0,
        20,
      ),
      i.pop());
  }
  (i.bar([-0.8, -1.04, -0.78], [0.8, -1.04, -0.78], 0.034, PLANE_METAL, 2, 7),
    i.bar([0, 0.25, 2.15], [0, -0.08, 2.5], 0.03, PLANE_WOOD, 1, 6),
    i.ball(0.07, 0, -0.09, 2.52, PLANE_DARK, 3, 8));
  let a = (l, h, u = PLANE_RED) => {
    for (let d of [1, -1])
      i.surf(
        (f, g) => {
          let [v, m, p] = l(f, g);
          return h === 13 ? v3(d * p, v, m) : v3(v, d * p + 0.4, m);
        },
        16,
        10,
        u,
        h,
        { flip: h === 13 ? d > 0 : d < 0, uv: (f, g, v) => (h === 13 ? [v.z, v.y] : [v.x, v.z]) },
      );
  };
  (a((l, h) => {
    let u = (l * 2 - 1) * 1.12,
      d = Math.sqrt(Math.max(0, 1 - Math.abs(l * 2 - 1) ** 3));
    return [u, 2.18 - 0.62 * d * (1 - h), 0.035 * Math.sin(Math.PI * Math.min(1, h + 0.12)) * d + 0.006];
  }, 14),
    a((l, h) => {
      let u = 0.42 + l * 0.95,
        d = Math.sqrt(Math.max(0, 1 - l ** 3));
      return [
        u,
        2.22 - 0.7 * (1 - h) * d * (1 - 0.25 * l),
        0.04 * Math.sin(Math.PI * Math.min(1, h + 0.12)) * d + 0.006,
      ];
    }, 13));
  let c = (l) => {
    let h = new GeoBuilder();
    return (l(h), h.geo());
  };
  return (
    (t.body = i.geo()),
    (t.rudder = c((l) => {
      for (let h of [1, -1])
        l.surf(
          (u, d) => {
            let f = -0.02 + u * 1.02,
              g = Math.sqrt(Math.max(0, 1 - Math.max(0, u - 0.25) ** 2.2 / 0.53));
            return v3(
              h * (0.036 * (1 - d) * (1 - 0.4 * u) + 0.006),
              f,
              d * 0.56 * Math.max(0.02, g) * (1 - 0.12 * u),
            );
          },
          14,
          8,
          PLANE_CREAM,
          15,
          { flip: h < 0, uv: (u, d, f) => [f.z, f.y] },
        );
    })),
    (t.elev = c((l) => {
      for (let h of [1, -1])
        l.surf(
          (u, d) => {
            let f = u * 2 - 1,
              g = Math.sqrt(Math.max(0, 1 - Math.abs(f) ** 3.5)) * (Math.abs(f) < 0.12 ? 0.55 : 1);
            return v3(f * 1.16, h * (0.032 * (1 - d) + 0.006), d * 0.4 * Math.max(0.03, g));
          },
          36,
          6,
          PLANE_CREAM,
          0,
          { flip: h > 0, uv: (u, d, f) => [f.x, f.z] },
        );
    })),
    (t.ail = c((l) => {
      for (let h of [1, -1])
        l.surf(
          (u, d) =>
            v3(
              (u - 0.5) * 1.15,
              h * (0.03 * (1 - d) + 0.006),
              d * 0.3 * (1 - 0.25 * Math.abs(u * 2 - 1) ** 4),
            ),
          16,
          5,
          PLANE_CREAM,
          0,
          { flip: h > 0, uv: (u, d, f) => [f.x, f.z] },
        );
    })),
    (t.prop = c((l) => {
      (l.push(0, 0, 0, 0, -Math.PI / 2),
        l.lathe(
          [
            [0.15, 0],
            [0.15, 0.08],
            [0.1, 0.17],
            [0, 0.22],
          ],
          0,
          0,
          0,
          PLANE_GOLD,
          5,
          18,
        ),
        l.pop());
      for (let h of [1, -1])
        for (let u of [1, -1])
          l.surf(
            (d, f) => {
              let g = 0.08 + d * 0.98,
                v = 0.105 * Math.sin(Math.PI * Math.min(0.97, 0.16 + d * 0.84)) + 0.02,
                m = 0.9 - 0.6 * d,
                p = (f - 0.5) * 2;
              return v3(
                h * g,
                p * v * Math.cos(m) * h + u * 0.016 * (1 - p * p) * Math.sin(m),
                -p * v * Math.sin(m) + u * 0.018 * (1 - p * p) * Math.cos(m) - 0.05,
              );
            },
            16,
            6,
            PLANE_PROP_WOOD,
            1,
            { flip: h * u < 0 },
          );
    })),
    t
  );
}

/** Varnished wood of the propeller blades. */
const PLANE_PROP_WOOD = '#a8622c';

/** White-on-black "5" used as a mask on the tail surfaces. */
function makeNumberFiveTexture() {
  let [i, t] = makeCanvas(256);
  return (
    (t.fillStyle = '#000'),
    t.fillRect(0, 0, 256, 256),
    (t.fillStyle = '#fff'),
    (t.font = '900 250px Georgia, serif'),
    (t.textAlign = 'center'),
    (t.textBaseline = 'middle'),
    t.fillText('5', 128, 140),
    canvasTexture(i)
  );
}

/**
 * Plane fragment shader. The material id is aM.x (vM.x):
 *   10 upper wing · 11 lower wing · 12 fuselage · 13 / 14 small red fairings with a cream band ·
 *   15 tail surfaces with the number 5 · 1 wood · 2 metal · 3 rubber · 4 fabric · 5 high gloss · 6 windscreen
 * On top of the shared painterly lighting it adds brushwork, chipped paint and dust, a sun
 * highlight whose sharpness follows the gloss, a sky reflection and a warm rim light.
 */
const PLANE_FRAGMENT = `${GLSL_LIGHTING}uniform sampler2D t5;varying vec3 vW,vN,vC,vP;varying vec2 vM,vU;
float line(float x,float w){return 1.-smoothstep(w*.5,w,abs(x));}
void main(){vec3 n=normalize(vN),V=normalize(uCam-vW);if(dot(n,V)<0.)n=-n;int m=int(vM.x+.5);vec3 c=vC;float gloss=.35,rib=0.;vec3 red=vec3(.64,.030,.022),cream=vec3(.91,.76,.50);
 if(m==10||m==11){float a=abs(vP.x),H=m==10?2.65:2.25;c=red;float s=smoothstep(H-.50,H-.485,a);c=mix(c,cream,clamp(s,0.,1.));float lead=smoothstep(.10,.085,vU.y+.42-.02);c=mix(c,cream,lead*float(m==10));
   float rx=abs(fract(vP.x*1.655)-.5);rib=smoothstep(.10,.0,.5-rx)-smoothstep(.20,.10,.5-rx)*.5;c*=1.+.16*rib;c*=mix(.80,1.06,smoothstep(0.,.30,.5-rx));if(m==11||n.y<0.)c*=1.;
   vec2 pq=vec2(vP.x-1.15,vU.y-.12);float pt=step(abs(pq.x),.15)*step(abs(pq.y),.12);if(m==10){c=mix(c,vec3(.78,.10,.05),pt);float st=step(.5,fract((pq.x+pq.y)*22.))*(smoothstep(.15,.14,abs(pq.x))*smoothstep(.12,.11,abs(pq.y)))*(1.-step(abs(pq.x),.128)*step(abs(pq.y),.10));c=mix(c,cream,st*.9);}}
 else if(m==12){c=red;float y=vP.y-(.16+.10*smoothstep(.4,2.4,vP.z));float w=.085*(1.-.35*smoothstep(0.,2.4,vP.z));c=mix(c,cream,smoothstep(.012,0.,abs(y-.03)-w));c=mix(c,vec3(.80,.50,.16),smoothstep(.008,0.,abs(abs(y-.03)-w-.045)-.012));
   float seam=line(fract(vP.z*1.6)-.5,.012)*smoothstep(.2,.4,vP.z+1.2);c*=1.-.22*seam;float nose=smoothstep(-1.18,-1.20,vP.z);c=mix(c,cream,nose);}
 else if(m==13){c=mix(red,cream,smoothstep(.01,0.,abs(vP.y-1.02)-.05));}
 else if(m==14){c=mix(red,cream,smoothstep(.01,0.,abs(abs(vP.x)-.84)-.06));float rx=abs(fract(vP.x*2.2)-.5);c*=mix(.84,1.05,smoothstep(0.,.3,.5-rx));}
 else if(m==15){c=cream;vec2 q=(vec2((vP.x>0.?1.:-1.)*(vU.x-.27),vU.y-.42))/.62+.5;float k=texture(t5,q).r*step(0.,q.x)*step(q.x,1.)*step(0.,q.y)*step(q.y,1.);c=mix(c,red,k);c=mix(c,red,smoothstep(.86,.87,vU.y));}
 else if(m==1){float g=texture(tN,vec2(vU.x*1.5,vU.y*.35)).r;c*=.75+.5*g;gloss=.5;}
 else if(m==2){gloss=.8;}else if(m==3){gloss=.08;}else if(m==4){c*=.8+.4*texture(tN,vP.xz*1.3).g;gloss=.25;}else if(m==5){gloss=1.;}
 // brushwork, wear and dust
 float b1=texture(tBrush,vP.xz*.33+vP.y*.21).r,b2=texture(tBrush,vP.zx*.12+vP.yy*.17).g;c*=.88+.24*b1;c=mix(c,c*vec3(1.10,.90,.84),(b2-.5)*.9);
 if(m>=10||m==0){float sc=smoothstep(.70,.76,texture(tN,vP.xz*.9+vP.y*.7).b)*smoothstep(.55,.65,texture(tN,vP.zx*.23).r);c=mix(c,vec3(.80,.62,.42),sc*.5);}
 float vis=sunVis(vW,n);float ao=vM.y*mix(.55,1.,smoothstep(-.9,.5,vP.y+.2*n.y));vec3 o=paint(c,n,vis,ao);
 vec3 H=normalize(V+uSun),R=reflect(-V,n);float sp=pow(max(dot(n,H),0.),mix(18.,90.,gloss));o+=uSunCol*vis*smoothstep(.25,.75,sp)*.55*gloss;float fr=pow(1.-max(dot(n,V),0.),4.);o+=skyGrad(vec3(R.x,abs(R.y),R.z))*(fr*.45+.05)*gloss;
 float rim=pow(1.-max(dot(n,V),0.),3.)*smoothstep(-.2,.5,dot(n,uSun))*vis;o+=uSunCol*rim*.35*(c+.12);
 gl_FragColor=vec4(air(o,vW),m==6?.32:1.);}`;

/** Vertex shader shared by the plane and the cat's gear: passes model position, colour, material id and uv. */
const HERO_VERTEX =
  'attribute vec3 color;attribute vec2 aM;varying vec3 vW,vN,vC,vP;varying vec2 vM,vU;void main(){vP=position;vC=color;vM=aM;vU=uv;vec4 w=modelMatrix*vec4(position,1.);vW=w.xyz;vN=mat3(modelMatrix)*normal;gl_Position=projectionMatrix*viewMatrix*w;}';

/**
 * The plane: body, pivoting rudder / elevator / four ailerons, spinning propeller and a blurred
 * propeller disc. `update(dt, { roll, pitch, yaw, thr })` animates them from the flight state.
 */
const Biplane = class {
  constructor() {
    let t = buildBiplane(),
      e = (this.group = new THREE.Group()),
      n = (this.mat = new THREE.ShaderMaterial({
        vertexShader: HERO_VERTEX,
        fragmentShader: PLANE_FRAGMENT,
        uniforms: withShared({ t5: { value: makeNumberFiveTexture() } }),
        side: THREE.DoubleSide,
      }));
    this.sec = t.sec;
    let s = (r, o, a, c, l = 0, h = 0) => {
      let u = new THREE.Group();
      (u.position.set(o, a, c), u.rotation.set(0, l, h));
      let d = new THREE.Mesh(r, n);
      return ((d.frustumCulled = !1), u.add(d), e.add(u), d);
    };
    ((this.body = s(t.body, 0, 0, 0)),
      (this.rud = s(t.rudder, 0, 0.4, 2.24)),
      (this.elev = s(t.elev, 0, 0.4, 2.2)),
      (this.prop = s(t.prop, 0, 0.16, -1.94)),
      (this.ails = []));
    for (let r of [1, -1])
      (this.ails.push([s(t.ail, r * 1.55, 1.44, -0.1, 0, r * 0.045), r]),
        this.ails.push([s(t.ail, r * 1.35, 0.06, 0.22, 0, r * 0.075), r]));
    ((this.disc = new THREE.Mesh(
      new THREE.CircleGeometry(1.08, 40),
      new THREE.ShaderMaterial({
        transparent: !0,
        depthWrite: !1,
        side: THREE.DoubleSide,
        uniforms: withShared({ uA: { value: 0 } }),
        vertexShader:
          'varying vec2 vP;void main(){vP=position.xy;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
        fragmentShader:
          'uniform float uA,uTime;varying vec2 vP;void main(){float r=length(vP)/1.08,a=atan(vP.y,vP.x);float s=.5+.5*cos(a*2.-uA*.37);s=mix(s,.5+.5*cos(a*2.-uA*.11+1.),.5);float e=smoothstep(1.,.93,r)*smoothstep(.10,.22,r);vec3 c=mix(vec3(.45,.22,.08),vec3(.95,.72,.35),smoothstep(.80,.86,r));gl_FragColor=vec4(c,e*(.10+.20*s*s+.16*smoothstep(.80,.88,r)));}',
      }),
    )),
      this.disc.position.set(0, 0.16, -2),
      (this.disc.renderOrder = 6),
      this.disc.layers.set(2),
      e.add(this.disc),
      (this.a = 0));
  }
  update(t, { roll: e = 0, pitch: n = 0, yaw: s = 0, thr: r = 1 }) {
    ((this.a += t * (9 + 42 * r)),
      (this.prop.rotation.z = this.a),
      (this.prop.visible = !0),
      (this.disc.material.uniforms.uA.value = this.a),
      (this.rud.rotation.y = -s * 0.55),
      (this.elev.rotation.x = -n * 0.5));
    for (let [o, a] of this.ails) o.rotation.x = e * a * 0.5;
  }
};

const hypot = Math.hypot;

const max = Math.max;

const min = Math.min;

const abs = Math.abs;

// ───────────────────────── The cat: signed-distance model ─────────────────────────

/** Bones: 0 body · 1 head · 2 / 3 ears · 4 / 5 arms · 6..11 tail segments. */
const CAT_BONE_COUNT = 12;

/** Rest positions of the tail joints, from the base to the tip. */
const TAIL_JOINTS = [
  [0.3, 0.26, 0.34],
  [0.62, 0.25, 0.66],
  [1, 0.26, 0.94],
  [1.36, 0.32, 1.2],
  [1.66, 0.46, 1.42],
  [1.84, 0.68, 1.58],
  [1.86, 0.92, 1.7],
];

/** Rest (pivot) position of every bone in the cat's model space. */
const CAT_BONES = [
  [0, 0, 0],
  [0, 0.98, 0.04],
  [-0.4, 1.8, 0.04],
  [0.4, 1.8, 0.04],
  [-0.4, 0.86, -0.02],
  [0.4, 0.86, -0.02],
  ...TAIL_JOINTS.slice(0, 6),
];

/** Polynomial smooth minimum of two distances with blend radius k. */
const smin = (i, t, e) => {
  let n = max(e - abs(i - t), 0) / e;
  return min(i, t) - n * n * e * 0.25;
};

/** Smooth maximum (smooth subtraction / intersection). */
const smax = (i, t, e) => -smin(-i, -t, e);

/** Approximate signed distance to an ellipsoid: point (x, y, z), centre (cx, cy, cz), radii (rx, ry, rz). */
const sdEllipsoid = (i, t, e, n, s, r, o, a, c) => {
  let l = (i - n) / o,
    h = (t - s) / a,
    u = (e - r) / c,
    d = hypot(l, h, u),
    f = hypot(l / o, h / a, u / c);
  return f < 1e-6 ? -min(o, a, c) : (d * (d - 1)) / f;
};

/** Signed distance to a capsule (round cone) from point a to point b with radii ra and rb. */
const sdCapsule = (i, t, e, n, s, r, o) => {
  let a = i - n[0],
    c = t - n[1],
    l = e - n[2],
    h = s[0] - n[0],
    u = s[1] - n[1],
    d = s[2] - n[2],
    f = min(1, max(0, (a * h + c * u + l * d) / (h * h + u * u + d * d)));
  return hypot(a - h * f, c - u * f, l - d * f) - (r + (o - r) * f);
};

/** Head: skull ellipsoid, muzzle and cheeks. */
const catHeadSdf = (i, t, e) => {
  let n = sdEllipsoid(i, t, e, 0, 0.46, 0.06, 0.48, 0.62, 0.44);
  return (
    (n = smin(n, sdEllipsoid(i, t, e, 0, 0.8, -0.1, 0.36, 0.34, 0.3), 0.22)),
    smin(n, sdCapsule(i, t, e, [0, 0.85, 0], [0, 1.12, -0.02], 0.3, 0.3), 0.12)
  );
};

/** Body: torso, haunches, front legs, chest, neck and shoulders. */
const catBodySdf = (i, t, e) => {
  let n = abs(i),
    s = sdEllipsoid(i, t, e, 0, 1.47, 0, 0.7, 0.575, 0.6);
  return (
    (s = smin(s, sdEllipsoid(n, t, e, 0.36, 1.28, -0.2, 0.33, 0.29, 0.33), 0.2)),
    (s = smin(s, sdEllipsoid(n, t, e, 0.105, 1.235, -0.575, 0.155, 0.125, 0.13), 0.07)),
    (s = smin(s, sdEllipsoid(i, t, e, 0, 1.12, -0.5, 0.13, 0.09, 0.12), 0.07)),
    (s = smin(s, sdEllipsoid(i, t, e, 0, 1.36, -0.56, 0.1, 0.14, 0.1), 0.1)),
    (s = smin(s, sdEllipsoid(n, t, e, 0.56, 1.18, -0.02, 0.16, 0.13, 0.2), 0.12)),
    s
  );
};

/** Ears: two flattened cones with a hollow inner ear. */
const catEarsSdf = (i, t, e) => {
  let s = abs(i) - 0.4,
    r = t - 1.8,
    o = (e - 0.04) * 1.75,
    a = min(1, max(0, (s * 0.23 + r * 0.62) / 0.437)),
    c = 0.355 * (1 - a) ** 0.8 + 0.045,
    l = (hypot(s - 0.23 * a, r - 0.62 * a, o) - c) * 0.8,
    h = min(1, max(0, a * 1.06)),
    u = 0.25 * (1 - h) ** 0.9 + 0.004,
    d = (hypot(s - 0.23 * a + 0.012, r - 0.62 * a - 0.035, o + 0.33 * (1 - 0.45 * a)) - u - 0.055) * 0.8;
  return smax(l, -d, 0.05);
};

/** Arms: upper arm, forearm and paw on each side (they reach for the control stick). */
const catArmsSdf = (i, t, e) => {
  let n = abs(i),
    s = sdCapsule(n, t, e, [0.34, 0.8, -0.02], [0.54, 0.55, -0.32], 0.15, 0.13);
  return (
    (s = smin(s, sdCapsule(n, t, e, [0.54, 0.55, -0.32], [0.45, 0.645, -0.58], 0.125, 0.12), 0.06)),
    smin(s, sdEllipsoid(n, t, e, 0.445, 0.66, -0.63, 0.15, 0.12, 0.155), 0.06)
  );
};

/** Tail segments and their radius at each joint. */
const TAIL_SEGMENTS = TAIL_JOINTS.length - 1;

const TAIL_RADII = [0.11, 0.12, 0.135, 0.15, 0.155, 0.145, 0.1];

/** One tail segment (capsule between joints n and n + 1). */
const catTailSdf = (i, t, e, n) =>
  sdCapsule(i, t, e, TAIL_JOINTS[n], TAIL_JOINTS[n + 1], TAIL_RADII[n], TAIL_RADII[n + 1]);

/** The whole cat: head, body, ears, arms and tail blended together. Negative inside. */
const catSdf = (i, t, e) => {
  let n = catHeadSdf(i, t, e);
  if (
    ((n = smin(n, catBodySdf(i, t, e), 0.1)),
    t > 1.4 && (n = smin(n, catEarsSdf(i, t, e), 0.07)),
    t < 1.2 && t > 0.3 && (n = smin(n, catArmsSdf(i, t, e), 0.09)),
    e > 0.1)
  ) {
    let s = 9;
    for (let r = 0; r < TAIL_SEGMENTS; r++) s = smin(s, catTailSdf(i, t, e, r), 0.05);
    n = smin(n, s, 0.08);
  }
  return n;
};

/** Alias used by the surface ray-march (`catSurfacePoint`). */
const catBodySdfRef = catBodySdf;

/**
 * Extracts the iso-surface of `sdf` over the box [min, max] with the given cell size.
 * One vertex per cell that the surface crosses (the average of the edge crossings) and quads
 * between neighbouring cells. Returns { P: positions, I: triangle indices }.
 */
function marchingCubes(i, t, e, n) {
  let s = t.map((f, g) => Math.ceil((e[g] - f) / n) + 1),
    [r, o, a] = s,
    c = new Float32Array(r * o * a),
    l = (f, g, v) => f + r * (g + o * v);
  for (let f = 0; f < a; f++)
    for (let g = 0; g < o; g++)
      for (let v = 0; v < r; v++) c[l(v, g, f)] = i(t[0] + v * n, t[1] + g * n, t[2] + f * n);
  let h = new Int32Array(r * o * a).fill(-1),
    u = [],
    d = [];
  for (let f = 0; f < a - 1; f++)
    for (let g = 0; g < o - 1; g++)
      for (let v = 0; v < r - 1; v++) {
        let m = 0,
          p = 0,
          x = 0,
          _ = 0,
          y = 0,
          S = [];
        for (let E = 0; E < 8; E++) {
          let w = c[l(v + (E & 1), g + ((E >> 1) & 1), f + (E >> 2))];
          (S.push(w), w < 0 && (m |= 1 << E));
        }
        if (!(m === 0 || m === 255)) {
          for (let E = 0; E < 8; E++)
            for (let w of [1, 2, 4]) {
              if (E & w) continue;
              let A = E | w,
                M = S[E],
                b = S[A];
              if (M < 0 == b < 0) continue;
              let C = M / (M - b);
              ((x += (E & 1) + (w === 1 ? C : 0)),
                (_ += ((E >> 1) & 1) + (w === 2 ? C : 0)),
                (y += (E >> 2) + (w === 4 ? C : 0)),
                p++);
            }
          ((h[l(v, g, f)] = u.length / 3),
            u.push(t[0] + (v + x / p) * n, t[1] + (g + _ / p) * n, t[2] + (f + y / p) * n));
        }
      }
  for (let f = 1; f < a - 1; f++)
    for (let g = 1; g < o - 1; g++)
      for (let v = 1; v < r - 1; v++) {
        let m = c[l(v, g, f)] < 0,
          p = (x, _, y, S, E) => {
            let w = h[x],
              A = h[_],
              M = h[y],
              b = h[S];
            w < 0 || A < 0 || M < 0 || b < 0 || (E ? d.push(w, A, M, w, M, b) : d.push(w, M, A, w, b, M));
          };
        (m !== c[l(v + 1, g, f)] < 0 && p(l(v, g - 1, f - 1), l(v, g, f - 1), l(v, g, f), l(v, g - 1, f), m),
          m !== c[l(v, g + 1, f)] < 0 && p(l(v - 1, g, f - 1), l(v - 1, g, f), l(v, g, f), l(v, g, f - 1), m),
          m !== c[l(v, g, f + 1)] < 0 &&
            p(l(v - 1, g - 1, f), l(v, g - 1, f), l(v, g, f), l(v - 1, g, f), m));
      }
  return { P: u, I: d };
}

/**
 * Meshes the cat and prepares it for skinning and fur.
 *  - positions relaxed onto the surface, normals from the SDF gradient
 *  - aBI / aBW   up to four bone indices and weights per vertex, from the distance to each part's SDF
 *  - aLen        fur length: long on the tail and chest, short on the face and around the eyes, shortest on the ear tips
 */
function buildCatGeometry(i = 0.036) {
  let { P: t, I: e } = marchingCubes(catSdf, [-0.95, 0.1, -0.9], [2.1, 2.62, 1.98], i),
    n = new Float32Array(t.length),
    s = 0.004,
    r = t.length / 3,
    o = new Float32Array(r * 4),
    a = new Float32Array(r * 4),
    c = new Float32Array(r);
  for (let u = 0; u < r; u++) {
    let d = t[u * 3],
      f = t[u * 3 + 1],
      g = t[u * 3 + 2],
      v,
      m,
      p;
    for (let A = 0; A < 3; A++) {
      let M = catSdf(d, f, g);
      ((v = catSdf(d + s, f, g) - catSdf(d - s, f, g)),
        (m = catSdf(d, f + s, g) - catSdf(d, f - s, g)),
        (p = catSdf(d, f, g + s) - catSdf(d, f, g - s)));
      let b = hypot(v, m, p) || 1;
      ((v /= b), (m /= b), (p /= b), A < 2 && ((d -= v * M * 0.8), (f -= m * M * 0.8), (g -= p * M * 0.8)));
    }
    ((t[u * 3] = d),
      (t[u * 3 + 1] = f),
      (t[u * 3 + 2] = g),
      (n[u * 3] = v),
      (n[u * 3 + 1] = m),
      (n[u * 3 + 2] = p));
    let x = new Array(CAT_BONE_COUNT).fill(9);
    if (
      ((x[0] = catHeadSdf(d, f, g)),
      (x[1] = catBodySdf(d, f, g) + max(0, (1.02 - f) * 0.6)),
      f > 1.55 && (x[d < 0 ? 2 : 3] = catEarsSdf(d, f, g) + max(0, (1.95 - f) * 0.5)),
      f < 1.2 && (x[d < 0 ? 4 : 5] = catArmsSdf(d, f, g)),
      g > 0.2)
    )
      for (let A = 0; A < TAIL_SEGMENTS; A++) x[6 + A] = catTailSdf(d, f, g, A);
    let _ = x
        .map((A, M) => [Math.exp(-max(A, 0) * (M > 5 ? 22 : 26)) * (M > 5 && x[M] > 0.2 ? 0.01 : 1), M])
        .sort((A, M) => M[0] - A[0])
        .slice(0, 4),
      y = _.reduce((A, M) => A + M[0], 0);
    _.forEach(([A, M], b) => {
      ((o[u * 4 + b] = M), (a[u * 4 + b] = A / y));
    });
    let S = max(0, 1 - hypot(d / 0.46, (f - 1.36) / 0.38, (g + 0.55) / 0.34)),
      E = min(...x.slice(6)),
      w = 0.062;
    (x[1] < 0.05 && (w = 0.058 + 0.05 * min(1, max(0, (abs(d) - 0.42) * 5)) * (f < 1.42 ? 1 : 0)),
      f < 1.1 && f > 0.6 && g < -0.1 && abs(d) < 0.34 && (w = 0.085),
      E < 0.06 && (w = 0.1),
      f > 1.95 && x[1] > 0.06 && (w = 0.03),
      (w *= 1 - 0.72 * min(1, S * 1.9)),
      (x[4] < 0.04 || x[5] < 0.04) && (w = 0.038),
      (c[u] = w));
  }
  let l = new THREE.BufferGeometry(),
    h = (u, d) => new THREE.BufferAttribute(u instanceof Float32Array ? u : new Float32Array(u), d);
  return (
    l.setAttribute('position', h(t, 3)),
    l.setAttribute('normal', h(n, 3)),
    l.setAttribute('aBI', h(o, 4)),
    l.setAttribute('aBW', h(a, 4)),
    l.setAttribute('aLen', h(c, 1)),
    l.setIndex(e),
    l
  );
}

// ───────────────────────── Fur, eyes, gear ─────────────────────────

/** Number of instanced fur shells drawn over the cat's skin. */
const FUR_SHELLS = 18;

/** GLSL: blends the four bone matrices of a vertex. */
const GLSL_SKIN = `attribute vec4 aBI,aBW;uniform mat4 uB[${CAT_BONE_COUNT}];mat4 skin(){return uB[int(aBI.x+.5)]*aBW.x+uB[int(aBI.y+.5)]*aBW.y+uB[int(aBI.z+.5)]*aBW.z+uB[int(aBI.w+.5)]*aBW.w;}`;

/**
 * Fur vertex shader: each shell (aS = 0..17) is pushed out along the normal by the fur length and
 * swept back by the wind (uWind), with a ripple so the coat flutters.
 */
const FUR_VERTEX = `${GLSL_BASE}${GLSL_SKIN}attribute float aLen,aS;varying vec3 vW,vN,vR,vRN;varying float vS,vL;uniform float uWind;
void main(){float s=aS/${(FUR_SHELLS - 1).toFixed(1)};vS=s;vL=aLen;vR=position;vRN=normal;mat4 K=modelMatrix*skin();vec3 n=normalize(mat3(K)*normal);vec4 w=K*vec4(position,1.);
 vec3 back=normalize(mat3(modelMatrix)*vec3(.0,-.35,1.));vec3 fl=back-n*dot(back,n);float rip=sin(dot(position,vec3(9.,13.,7.))-uTime*17.)*.5+.5;w.xyz+=n*aLen*s*(1.-.25*s*s)+fl*aLen*s*s*(.55+.45*uWind*(.6+.8*rip));vW=w.xyz;vN=n;gl_Position=projectionMatrix*viewMatrix*w;}`;

/** GLSL: calico coat painted in the cat's rest space: white, orange and near-black patches, tabby stripes on the orange. */
const GLSL_COAT = `
// calico: white, orange and near-black patches painted in the cat's own space
vec3 coat(vec3 p,out float dark){float wb=fb3(p*3.2,3)-.5,w2=fb3(p*9.+4.,2)-.5;vec3 q=p+vec3(wb,fb3(p*3.2+9.,3)-.5,wb)*.26+w2*.06;vec3 white=vec3(.985,.93,.82),org=vec3(.90,.36,.055),blk=vec3(.070,.046,.062);vec3 c=white;dark=0.;
 float e=.020;float o=0.,k=0.;
 o=max(o,smoothstep(e,-e,length((q-vec3(.50,1.80,.22))/vec3(.50,.58,.62))*.5-.5));          // right half of the crown, right ear
 o=max(o,smoothstep(e,-e,length((q-vec3(.48,2.2,.05))/vec3(.42,.5,.4))*.4-.4));
 k=max(k,smoothstep(e,-e,length((q-vec3(-.52,1.80,.26))/vec3(.47,.55,.58))*.5-.5));         // left half, left ear
 k=max(k,smoothstep(e,-e,length((q-vec3(-.50,2.25,.05))/vec3(.40,.5,.4))*.4-.4));
 k=max(k,smoothstep(e,-e,length((q-vec3(.18,1.30,.60))/vec3(.21,.20,.3))*.2-.2));
 o=max(o,smoothstep(e,-e,length((q-vec3(-.20,.72,.46))/vec3(.32,.34,.34))*.3-.3));k=max(k,smoothstep(e,-e,length((q-vec3(.34,.46,.32))/vec3(.30,.32,.3))*.3-.3));
 o=max(o,smoothstep(e,-e,length((q-vec3(-.50,.66,-.26))/vec3(.2,.17,.17))*.2-.2));
 if(p.z>.36&&p.x>.22&&p.y<1.75&&(p.x>.75||(p.z>.62&&p.y<1.1))){float t=p.z*.55+p.y*.80+p.x*.5+w2*.25;float b=sin(t*8.6);c=org;o=0.;k=smoothstep(-.15,.15,b-.25);k=max(k,smoothstep(.76,.82,p.y+w2*.2));}
 float tb=smoothstep(.1,.5,sin(q.y*26.+sin(q.x*7.)*1.6));org*=1.-.20*tb;c=mix(c,org,o);c=mix(c,blk,k);dark=k;return c;}
`;

/**
 * Fur fragment shader: the shell is cut into strands (cells in rest space that thin toward the tip),
 * coloured by the coat, darker at the roots, with a warm rim light and a wet darkening (uWet).
 */
const FUR_FRAGMENT = `${GLSL_LIGHTING}${GLSL_COAT}varying vec3 vW,vN,vR,vRN;varying float vS,vL;uniform float uWet;
void main(){vec3 V=normalize(uCam-vW),n=normalize(vN);float d=length(uCam-vW);
 // strands: cells in rest space that thin out toward the tip; neighbours share a lean so the coat breaks into small locks
 vec3 g=vR*112.+vRN*vS*vL*-92.;vec3 i=floor(g),f=fract(g)-.5;vec3 h=h33(i);float clump=fb3(vR*15.,2);float len=.42+.58*h.x*(.6+.8*clump);float r=length(f+(h-.5)*.5);float w=mix(.78,.16,pow(vS/max(len,.05),1.2));if(vS>.02&&(vS>len||r>w))discard;
 float dk;vec3 c=coat(vR,dk);float inner=smoothstep(.02,-.10,vRN.z+.35)*smoothstep(1.90,1.98,vR.y)*smoothstep(.30,.16,abs(abs(vR.x)-.40-.24*clamp((vR.y-1.8)/.72,0.,1.)))*step(vR.z,.06);c=mix(c,vec3(1.,.50,.40),inner*.95);
 {vec3 k=vRN.z<0.?vec3(abs(vR.x)-.455,vR.y-1.255,0.):vec3(1.);c=mix(c,vec3(1.,.47,.44),.42*smoothstep(.17,.03,length(k.xy*vec2(.8,1.1))));}float pad=0.;c*=.94+.13*h.y*mix(1.,.5,dk);c=mix(c,c*c*1.1,.30*(1.-vS)*(1.-dk));
 float root=mix(.66,1.03,smoothstep(0.,.75,vS))*(.90+.20*clump);c*=root;
 float vis=sunVis(vW,n);float under=smoothstep(-.9,.2,n.y);vec3 sn=normalize(n+uSun*.22);vec3 o=paint(c,sn,vis,mix(.55,1.,under)*1.12);o+=c*vec3(.11,.075,.035);
 float rim=pow(1.-max(dot(n,V),0.),2.2);float back=smoothstep(-.35,.6,dot(n,uSun));o+=uSunCol*rim*back*vis*(.46*c+.16)*smoothstep(.2,1.,vS);o+=vec3(.35,.55,.95)*rim*(1.-back)*.16*(c+.22);
 o=mix(o,o*vec3(.72,.78,.86),uWet*.5);gl_FragColor=vec4(air(o,vW),1.);}`;

/** Eye shader: gold-to-green iris, a pupil that follows the gaze (uLook) and dilates with joy (uPup), two highlights and a sky reflection. */
const EYE_FRAGMENT = `${GLSL_LIGHTING}varying vec3 vW,vN,vL;uniform vec2 uLook;uniform float uPup;
void main(){vec3 n=normalize(vN),V=normalize(uCam-vW),l=normalize(vL);vec2 p=l.xy/max(-l.z,.12);p-=uLook*.42;float r=length(p*vec2(1.,.96));float an=atan(p.y,p.x);
 vec3 iris=mix(vec3(.98,.72,.14),vec3(.35,.68,.16),smoothstep(.22,.62,r+.05*sin(an*23.)+.03*sin(an*41.)));iris=mix(iris,vec3(.10,.20,.06),smoothstep(.60,.80,r));iris*=.70+.7*smoothstep(.5,-.6,p.y);
 float pu=length(p*vec2(1./max(uPup,.2),1.)*vec2(1.,.92));vec3 c=mix(iris,vec3(.018,.012,.022),smoothstep(.45,.40,pu));c=mix(c,vec3(.07,.045,.06),smoothstep(.74,.84,r));
 float vis=sunVis(vW,n);vec3 o=c*(uFill*.85+uSunCol*.62*(.35+.65*vis));vec3 R=reflect(-V,n);o+=skyGrad(vec3(R.x,abs(R.y),R.z))*(.05+.5*pow(1.-max(dot(n,V),0.),4.));
 vec2 q=l.xy/max(-l.z,.12);float hi=smoothstep(.20,.15,length((q-vec2(-.26,.34))*vec2(1.,1.1)))+.75*smoothstep(.10,.06,length(q-vec2(.26,-.26)));o=mix(o,vec3(1.5,1.46,1.4),clamp(hi,0.,1.));gl_FragColor=vec4(air(o,vW),1.);}`;

/** Eye vertex shader: also passes the eye's local position so the iris can be painted in eye space. */
const EYE_VERTEX =
  'varying vec3 vW,vN,vL;void main(){vL=position;vec4 w=modelMatrix*vec4(position,1.);vW=w.xyz;vN=mat3(modelMatrix)*normal;gl_Position=projectionMatrix*viewMatrix*w;}';

/**
 * Shader for the cat's gear (goggles, nose, mouth, whiskers, eyelids): the same painterly lighting
 * with a gloss per material id (4 leather, 5 lens glass, 7 brass, 8 lens with a glint).
 */
const GEAR_FRAGMENT = `${GLSL_LIGHTING}varying vec3 vW,vN,vC,vP;varying vec2 vM,vU;void main(){vec3 n=normalize(vN),V=normalize(uCam-vW);if(dot(n,V)<0.)n=-n;int m=int(vM.x+.5);vec3 c=vC;float gl=.2;if(m==4){c*=.78+.44*texture(tN,vP.xy*1.2+vP.z).g;gl=.35;}if(m==5)gl=1.;if(m==7){gl=.9;}if(m==8){gl=1.;c=mix(c,vec3(.95,.97,1.),smoothstep(.03,0.,abs(fract((vP.x+vP.y)*2.6)-.5)-.10)*.55);}
 float vis=sunVis(vW,n);vec3 o=paint(c,n,vis,vM.y);vec3 H=normalize(V+uSun);float sp=pow(max(dot(n,H),0.),mix(14.,70.,gl));o+=uSunCol*vis*smoothstep(.25,.8,sp)*.7*gl;vec3 R=reflect(-V,n);o+=skyGrad(vec3(R.x,abs(R.y),R.z))*(m==5?c*.35:vec3(.05))*gl;float rim=pow(1.-max(dot(n,V),0.),3.);o+=uSunCol*rim*smoothstep(-.2,.5,dot(n,uSun))*vis*(c*.3+.05);gl_FragColor=vec4(air(o,vW),1.);}`;

/** Ray-marches outward from the body axis at (angle, height) and returns the point `lift` above the fur. Used to wrap the goggle strap and scarf around the head. */
const catSurfacePoint = (i, t, e = 0.03) => {
  let n = Math.sin(i),
    s = -Math.cos(i),
    r = 0.2;
  for (let o = 0; o < 40; o++) r += Math.max(0.002, -catBodySdfRef(n * r, t, s * r)) * 0.8;
  return v3(n * (r + e), t, s * (r + e));
};

/** Eye centres in the cat's model space. */
const CAT_EYES = [
  [-0.268, 1.425, -0.412],
  [0.268, 1.425, -0.412],
];

/**
 * The cat pilot: the furred body, a head group with eyes, eyelids, nose, mouth, whiskers and goggles,
 * and the 12-bone pose. `pose(time, params)` takes yaw, pitch, headRoll, roll, ear, duck, hold, tail,
 * ex / ey (gaze), joy, squint, wind, wet and dt, and drives bones, blinking, pupils and fur wind.
 */
const CatPilot = class {
  constructor() {
    let t = (this.group = new THREE.Group()),
      e = buildCatGeometry();
    this.base = e;
    let n = new THREE.InstancedBufferGeometry();
    for (let d in e.attributes) n.setAttribute(d, e.attributes[d]);
    (n.setIndex(e.index),
      n.setAttribute(
        'aS',
        new THREE.InstancedBufferAttribute(new Float32Array([...Array(FUR_SHELLS).keys()]), 1),
      ),
      (n.instanceCount = FUR_SHELLS),
      (this.bones = Array.from({ length: CAT_BONE_COUNT }, () => new THREE.Matrix4())),
      (this.u = withShared({ uB: { value: this.bones }, uWind: { value: 0.6 }, uWet: { value: 0 } })),
      (this.fur = new THREE.Mesh(
        n,
        new THREE.ShaderMaterial({
          vertexShader: FUR_VERTEX,
          fragmentShader: FUR_FRAGMENT,
          uniforms: this.u,
        }),
      )),
      (this.fur.frustumCulled = !1),
      t.add(this.fur));
    let s = (this.head = new THREE.Group());
    ((s.matrixAutoUpdate = !1), t.add(s));
    let r = (this.hg = new THREE.Group());
    (s.add(r), (this.eu = withShared({ uLook: { value: new THREE.Vector2() }, uPup: { value: 0.8 } })));
    let o = new THREE.ShaderMaterial({
        vertexShader: EYE_VERTEX,
        fragmentShader: EYE_FRAGMENT,
        uniforms: this.eu,
      }),
      a = (this.gear = new THREE.ShaderMaterial({
        vertexShader: HERO_VERTEX,
        fragmentShader: GEAR_FRAGMENT,
        uniforms: withShared(),
        side: THREE.DoubleSide,
      }));
    this.lids = [];
    for (let [d, f] of CAT_EYES.entries()) {
      let g = d ? 1 : -1,
        v = new THREE.Group();
      (v.position.set(...f), v.rotation.set(0.04, -g * 0.26, 0), r.add(v));
      let m = new THREE.Mesh(new THREE.SphereGeometry(0.236, 36, 28), o);
      (m.scale.set(1, 1.04, 0.86), v.add(m));
      for (let p of [1, -1]) {
        let x = new GeoBuilder();
        (x.surf(
          (y, S) => {
            let E = (y - 0.5) * Math.PI * 1.06,
              w = S * 1.5;
            return v3(
              Math.sin(E) * Math.cos(w) * 0.249,
              Math.sin(w) * 0.257 * p,
              -Math.cos(E) * Math.cos(w) * 0.217,
            );
          },
          20,
          8,
          p > 0 ? '#f3dcc6' : '#fff0de',
          4,
          { flip: p > 0 },
        ),
          p > 0 &&
            x.tube(
              Array.from({ length: 13 }, (y, S) => {
                let E = (S / 12 - 0.5) * 2.7;
                return [Math.sin(E) * 0.256, 0.006, -Math.cos(E) * 0.224];
              }),
              (y) => 0.004 + 0.0075 * Math.sin(y * 3.14),
              '#5a3a40',
              4,
              6,
              24,
            ));
        let _ = new THREE.Mesh(x.geo(), a);
        (v.add(_), this.lids.push([_, p]));
      }
    }
    let c = new GeoBuilder();
    (c.surf(
      (d, f) => {
        let g = d * 6.2832,
          v = Math.sin(f * Math.PI),
          m = Math.cos(f * Math.PI);
        return v3(
          Math.cos(g) * v * 0.062 * (1 + 0.45 * m),
          1.318 + m * 0.038,
          -0.7 + Math.sin(g) * v * 0.036 - 0.01 * m,
        );
      },
      16,
      10,
      '#f0776f',
      7,
      { close: !0, flip: !0 },
    ),
      c.tube(
        [
          [0, 1.29, -0.722],
          [0, 1.258, -0.73],
          [0, 1.228, -0.724],
        ],
        0.0095,
        '#7a3438',
        4,
        6,
        6,
      ));
    for (let d of [1, -1]) {
      c.tube(
        [
          [0, 1.23, -0.724],
          [d * 0.045, 1.196, -0.722],
          [d * 0.105, 1.194, -0.722],
          [d * 0.16, 1.228, -0.712],
          [d * 0.192, 1.272, -0.69],
        ],
        (f) => 0.0125 * (1 - 0.55 * f),
        '#7a3438',
        4,
        6,
        16,
      );
      for (let [f, g] of [
        [0.125, 1.262],
        [0.165, 1.3],
        [0.1, 1.305],
      ])
        c.ball(0.0075, d * f, g, -0.722 + 0.12 * (f - 0.1), '#b98a78', 4, 6);
    }
    c.surf(
      (d, f) => {
        let g = Math.PI + d * Math.PI,
          v = f;
        return v3(Math.cos(g) * 0.058 * v, 1.2 + Math.sin(g) * 0.04 * v, -0.712 - 0.006 * (1 - f));
      },
      12,
      3,
      '#e0605c',
      7,
    );
    for (let d of [1, -1])
      (c.push(d * 0.212, 1.795, -0.535, -d * 0.36, 0.62, 0, 0.7),
        c.surf(
          (f, g) => {
            let v = f * 6.2832,
              m = g * 6.2832,
              p = 0.272 + 0.04 * Math.cos(m);
            return v3(Math.cos(v) * p, Math.sin(v) * p * 1.02, -0.1 + 0.062 * Math.sin(m));
          },
          34,
          10,
          '#e2a844',
          5,
          { close: !0 },
        ),
        c.surf(
          (f, g) => {
            let v = f * 6.2832,
              m = g * 6.2832,
              p = 0.292 + 0.052 * Math.cos(m);
            return v3(Math.cos(v) * p, Math.sin(v) * p * 1.02, -0.015 + 0.075 * Math.sin(m));
          },
          34,
          10,
          '#7c3f22',
          4,
          { close: !0 },
        ),
        c.surf(
          (f, g) => {
            let v = f * 6.2832,
              m = g * 0.262;
            return v3(Math.cos(v) * m, Math.sin(v) * m, -0.085 - 0.1 * (1 - g * g));
          },
          26,
          6,
          '#5f9fb0',
          8,
          { close: !0 },
        ),
        c.pop());
    c.tube(
      [
        [-0.06, 1.8, -0.66],
        [0, 1.83, -0.67],
        [0.06, 1.8, -0.66],
      ],
      0.024,
      '#e2a844',
      5,
      8,
      8,
    );
    let l = [];
    for (let d = 0; d <= 60; d++) {
      let f = 0.7 + (d / 60) * 4.8832,
        g = 1.755 - 0.235 * Math.sin((d / 60) * Math.PI) ** 0.8;
      l.push(catSurfacePoint(f, g, 0.06));
    }
    let h = new THREE.CatmullRomCurve3(l);
    c.surf(
      (d, f) => {
        let g = h.getPoint(d),
          v = v3(g.x, 0, g.z).normalize();
        return ((g.y += (f - 0.5) * 0.125), g.addScaledVector(v, 0.012 * Math.sin(f * Math.PI)), g);
      },
      70,
      6,
      '#7c3f22',
      4,
    );
    for (let d of [0.46]) {
      let f = h.getPoint(d),
        g = v3(f.x, 0, f.z).normalize();
      (c.push(f.x + g.x * 0.02, f.y, f.z + g.z * 0.02, Math.atan2(g.x, g.z)),
        c.box(0.15, 0.15, 0.03, 0, -0.075, 0, '#e2a844', 5, 0.02),
        c.pop());
    }
    for (let d of [1, -1])
      for (let f = 0; f < 4; f++)
        c.tube(
          [
            [d * 0.17, 1.255 - f * 0.028, -0.64],
            [d * 0.52, 1.295 - f * 0.075, -0.62],
            [d * 0.9, 1.24 - f * 0.13, -0.44],
          ],
          (g) => 0.006 * (1 - 0.85 * g),
          '#fffaf0',
          4,
          4,
          10,
        );
    let u = new THREE.Mesh(c.geo(), a);
    ((u.frustumCulled = !1),
      r.add(u),
      (this.s = { yaw: 0, pitch: 0, roll: 0, ear: 0, blink: 0 }),
      (this.e = new THREE.Euler()),
      (this.q = new THREE.Quaternion()),
      (this.t = new THREE.Matrix4()),
      (this.tb = 1.5));
  }
  /** Sets bone `index` to rotate (rx, ry, rz) about its rest pivot, optionally under a parent bone. */
  bone(t, e, n, s, r) {
    let [o, a, c] = CAT_BONES[t],
      l = this.bones[t];
    (l.makeRotationFromEuler(this.e.set(e, n, s, 'YXZ')),
      l.setPosition(o, a, c),
      this.t.makeTranslation(-o, -a, -c),
      l.multiply(this.t),
      r != null && l.premultiply(this.bones[r]));
  }
  /** Poses the cat for this frame: body lean, head look, ear twitches, arms on the stick, tail sway, blink, gaze, pupil size, fur wind. */
  pose(t, e) {
    let n = Math.sin,
      s = 0.012 * n(t * 2.3);
    (this.bone(
      0,
      e.lean * 0 + 0.1 * e.duck + s,
      e.yaw * 0.1 + pos(Math.abs(e.yaw) - 0.8) * Math.sign(e.yaw) * 0.7,
      -e.roll * 0.22,
    ),
      this.bones[0].premultiply(this.t.makeTranslation(e.roll * 0.05, -0.3 * e.duck, -0.05 * e.duck)));
    let r = (h) => Math.max(0, n(t * 0.9 + h) * 12 - 11) * n(t * 38);
    this.bone(1, e.pitch - 0.25 * e.duck, e.yaw * 0.92, e.headRoll, 0);
    let o = e.ear;
    (this.bone(2, o * 0.62 + 0.1 * r(0) + 0.03 * n(t * 23) * o, -0.2 * o, 0.16 * o, 1),
      this.bone(3, o * 0.62 + 0.1 * r(2) + 0.03 * n(t * 25 + 1) * o, 0.2 * o, -0.16 * o, 1));
    let a = e.hold;
    (this.bone(4, -0.02 * n(t * 3), 0, 0, 0), this.bone(5, -1.45 * a, 0.3 * a, 0.5 * a, 0));
    for (let h = 0; h < 6; h++)
      this.bone(
        6 + h,
        0.05 * n(t * 2.1 - h * 0.7) + 0.05 * n(t * 7.3 - h),
        0.1 * e.tail + 0.06 * n(t * 1.7 - h * 0.6),
        0.05 * n(t * 2.7 - h * 0.5) - 0.06 * e.tail,
        h ? 5 + h : 0,
      );
    (this.head.matrix.copy(this.bones[1]),
      (this.head.matrixWorldNeedsUpdate = !0),
      (this.tb -= e.dt),
      this.tb < -0.16 && (this.tb = 1.6 + 2.2 * Math.abs(n(t * 7.7))));
    let c = this.tb < 0 ? Math.sin(Math.min(1, -this.tb / 0.16) * Math.PI) : 0,
      l = Math.max(c, e.squint);
    for (let [h, u] of this.lids) h.rotation.x = u > 0 ? mix(1, -0.04, l) : mix(-1.2, -0.1, l);
    (this.eu.uLook.value.set(e.ex, e.ey),
      (this.eu.uPup.value = 0.62 + 0.5 * e.joy),
      (this.u.uWind.value = e.wind),
      (this.u.uWet.value = e.wet));
  }
};

const pos = (i) => Math.max(0, i);

const mix = (i, t, e) => i + (t - i) * e;

// ───────────────────────── Scarf ─────────────────────────

/** Rope segments per scarf end, and vertices around each ring. */
const SCARF_SEGMENTS = 24;

const SCARF_RING = 6;

/** The two scarf tails: length, anchor point on the neck, width and which way they stream (side). */
const SCARF_ENDS = [
  { len: 3.7, at: v3(-0.3, 1.02, 0.28), w: 0.46, side: -0.95 },
  { len: 2.5, at: v3(-0.2, 0.98, 0.34), w: 0.4, side: -0.7 },
];

/** Scarf shader: red knit with two cream stripes and a fringed end (discarded gaps). */
const SCARF_FRAGMENT = `${GLSL_LIGHTING}varying vec3 vW,vN,vC,vP;varying vec2 vM,vU;void main(){vec3 n=normalize(vN),V=normalize(uCam-vW);if(dot(n,V)<0.)n=-n;vec3 c=vec3(.74,.035,.028);float y=vU.y;float s=smoothstep(.02,.0,abs(abs(y-.86)-.035)-.015);c=mix(c,vec3(.95,.82,.58),s);float kn=.5+.5*sin(vU.x*70.+sin(vU.y*160.)*.8);c*=.86+.18*kn;c*=.90+.22*texture(tBrush,vU*vec2(.3,.9)).r;if(y>.94&&fract(vU.x*9.)<.42)discard;
 float vis=sunVis(vW,n);vec3 o=paint(c,n,vis,vM.y);float tr=pow(max(dot(-V,uSun),0.),2.)*.5+.5*max(dot(-n,uSun),0.);o+=c*vec3(1.6,.7,.5)*tr*vis*.55;float rim=pow(1.-max(dot(n,V),0.),3.);o+=uSunCol*rim*vis*.10;gl_FragColor=vec4(air(o,vW),1.);}`;

/**
 * The scarf: a wrap around the neck plus two tails, each a verlet rope of 24 segments.
 * `step(dt, wind, accelX, accelY)` integrates the ropes at 120 Hz with wind forcing, length
 * constraints and collisions against the body, the wing and the back, then rebuilds the ribbons.
 */
const Scarf = class {
  constructor(t) {
    this.g = new THREE.Group();
    let e = new THREE.ShaderMaterial({
        vertexShader: HERO_VERTEX,
        fragmentShader: SCARF_FRAGMENT,
        uniforms: withShared(),
        side: THREE.DoubleSide,
      }),
      n = new GeoBuilder();
    for (let r = 0; r < 3; r++)
      n.surf(
        (o, a) => {
          let c = o * 6.2832,
            l = a * 6.2832,
            h = 0.455 + 0.035 * Math.sin(c * 2 + r * 2),
            u = 0.115 + 0.018 * Math.sin(c * 5 + r * 1.7);
          return v3(
            Math.sin(c) * (h + Math.cos(l) * u),
            0.9 +
              r * 0.066 -
              0.05 * Math.cos(c) * (r - 1) +
              Math.sin(l) * u * 0.72 +
              0.025 * Math.sin(c * 3 + r),
            0.02 - Math.cos(c) * (h * 0.92 + Math.cos(l) * u),
          );
        },
        40,
        10,
        '#c02a22',
        0,
        { close: !0, uv: (o, a) => [a * 0.5 + r * 0.3, o * 0.6] },
      );
    n.ball(0.16, -0.24, 1.02, 0.34, '#c02a22', 0, 14, 0.8, 1.1, 0.8);
    let s = new THREE.Mesh(n.geo(), e);
    ((s.frustumCulled = !1),
      this.g.add(s),
      (this.wrap = s),
      (this.ends = SCARF_ENDS.map((r) => {
        let o = new THREE.BufferGeometry(),
          a = SCARF_SEGMENTS * SCARF_RING,
          c = new Float32Array(a * 3),
          l = new Float32Array(a * 3),
          h = new Float32Array(a * 3).fill(0.5),
          u = new Float32Array(a * 2).fill(1),
          d = new Float32Array(a * 2),
          f = [];
        for (let m = 0; m < SCARF_SEGMENTS; m++)
          for (let p = 0; p < SCARF_RING; p++)
            if (
              ((d[(m * SCARF_RING + p) * 2] = p / (SCARF_RING - 1)),
              (d[(m * SCARF_RING + p) * 2 + 1] = m / (SCARF_SEGMENTS - 1)),
              m && p)
            ) {
              let x = (m - 1) * SCARF_RING + p - 1;
              f.push(x, x + 1, x + SCARF_RING, x + 1, x + SCARF_RING + 1, x + SCARF_RING);
            }
        for (let [m, p, x] of [
          ['position', c, 3],
          ['normal', l, 3],
          ['color', h, 3],
          ['aM', u, 2],
          ['uv', d, 2],
        ])
          o.setAttribute(m, new THREE.BufferAttribute(p, x));
        o.setIndex(f);
        let g = new THREE.Mesh(o, e);
        ((g.frustumCulled = !1), this.g.add(g));
        let v = Array.from({ length: SCARF_SEGMENTS }, (m, p) =>
          r.at.clone().add(v3(r.side * p * 0.05, 0.02 * p, (p * r.len) / (SCARF_SEGMENTS - 1))),
        );
        return { ...r, g: o, m: g, p: v, q: v.map((m) => m.clone()), seg: r.len / (SCARF_SEGMENTS - 1) };
      })),
      (this.t = 0),
      (this.a = v3()),
      (this.acc = 0));
  }
  step(t, e, n, s) {
    ((n = Math.max(-9, Math.min(5, n))),
      (s = Math.max(-9, Math.min(5, s))),
      (this.acc = Math.min(this.acc + t, 0.05)));
    let r = 1 / 120,
      o = v3();
    for (; this.acc >= r;) {
      ((this.acc -= r), (this.t += r));
      let a = this.t;
      for (let [c, l] of this.ends.entries()) {
        for (let h = 1; h < SCARF_SEGMENTS; h++) {
          let u = l.p[h],
            d = l.q[h],
            f = h / (SCARF_SEGMENTS - 1);
          (o.subVectors(u, d).multiplyScalar(0.972), d.copy(u));
          let g = a * (8.5 + c) - f * 8.5 + c * 2;
          (u.add(o),
            (u.x +=
              r *
              r *
              (e * (l.side * 0.58 + 0.6 * Math.sin(g) * (0.25 + f) + 0.26 * Math.sin(g * 2.3 + 1)) + n)),
            (u.y += r * r * (e * (0.16 + 0.44 * Math.sin(g * 0.83 + 1.3) * (0.2 + f)) - 5 + s)),
            (u.z += r * r * e * (1 + 0.2 * Math.sin(g * 1.7))));
        }
        for (let h = 0; h < 7; h++) {
          l.p[0].copy(l.at);
          for (let u = 1; u < SCARF_SEGMENTS; u++) {
            let d = l.p[u - 1],
              f = l.p[u];
            o.subVectors(f, d);
            let g = o.length() || 1e-5,
              v = (g - l.seg) / g;
            u === 1
              ? f.addScaledVector(o, -v)
              : (d.addScaledVector(o, v * 0.5), f.addScaledVector(o, -v * 0.5));
          }
          for (let u = 1; u < SCARF_SEGMENTS; u++) {
            let d = l.p[u],
              f = u / (SCARF_SEGMENTS - 1),
              g = d.x,
              v = d.y,
              m = d.z,
              p = l.at.y + 0.1 - 0.3 * f + (u > 3 ? 0 : 0.05),
              x = -0.34 - 0.34 * f - 0.1 * c;
            (d.y > p && (d.y += (p - d.y) * 0.6), d.x > x && (d.x += (x - d.x) * 0.35));
            let _ = l.at.z + f * l.len * 0.5;
            d.z < _ && (d.z += (_ - d.z) * 0.5);
            let y = d.x,
              S = d.y - 1.47,
              E = d.z - 0.02,
              w = Math.hypot(y, S, E);
            if (u > 2 && w < 0.98) {
              let M = ((0.98 - w) / w) * 0.7;
              ((d.x += y * M), (d.y += S * M * 0.5), (d.z += E * M));
            }
            d.z < 1.6 && d.y < 0.86 && Math.abs(d.x) < 0.55 && (d.y += (0.86 - d.y) * 0.4);
            let A = l.q[u];
            ((A.x += d.x - g), (A.y += d.y - v), (A.z += d.z - m));
          }
        }
      }
    }
    for (let [a, c] of this.ends.entries()) {
      let l = c.g.attributes.position.array,
        h = c.g.attributes.normal.array,
        u = v3(),
        d = v3(),
        f = v3(),
        g = v3();
      for (let v = 0; v < SCARF_SEGMENTS; v++) {
        u.subVectors(c.p[Math.min(SCARF_SEGMENTS - 1, v + 1)], c.p[Math.max(0, v - 1)]).normalize();
        let m = v / (SCARF_SEGMENTS - 1),
          p = 0.5 + 0.9 * Math.sin(this.t * 4.1 - m * 4.6 + a * 2) * m + (a ? 0.5 : -0.3);
        (d
          .set(Math.cos(p), Math.sin(p), 0)
          .addScaledVector(u, -u.x * Math.cos(p) - u.y * Math.sin(p))
          .normalize(),
          f.crossVectors(d, u));
        for (let x = 0; x < SCARF_RING; x++) {
          let _ = x / (SCARF_RING - 1) - 0.5,
            y = c.w * (0.55 + 0.45 * Math.min(1, m * 4)),
            S = 0.05 * Math.sin(_ * 9 + m * 9 - this.t * 11) * (0.4 + m),
            E = ((0.05 * 9) / y) * Math.cos(_ * 9 + m * 9 - this.t * 11) * (0.4 + m);
          g.copy(c.p[v])
            .addScaledVector(d, _ * y)
            .addScaledVector(f, S);
          let w = (v * SCARF_RING + x) * 3;
          ((l[w] = g.x),
            (l[w + 1] = g.y),
            (l[w + 2] = g.z),
            g.copy(f).addScaledVector(d, -E).normalize(),
            (h[w] = g.x),
            (h[w + 1] = g.y),
            (h[w + 2] = g.z));
        }
      }
      c.g.attributes.position.needsUpdate = c.g.attributes.normal.needsUpdate = !0;
    }
  }
};

/**
 * The hero: plane + cat + scarf under one group, plus depth-only shadow proxies on layer 5.
 * `update(dt, snap)` places the group from the flight snapshot, adds engine bob and shake, poses the
 * control surfaces, the cat and the scarf. `inv` is the inverse world matrix, used by the motion
 * blur to keep the plane sharp.
 */
export const Hero = class {
  constructor(t) {
    let e = (this.group = new THREE.Group()),
      n = (this.plane = new Biplane()),
      s = (this.cat = new CatPilot()),
      r = (this.scarf = new Scarf());
    ((this.rig = new THREE.Group()), e.add(this.rig), this.rig.add(n.group));
    let o = (this.seat = new THREE.Group());
    (o.position.set(0, 0.3, 0.58),
      this.rig.add(o),
      o.add(s.group),
      (this.sg = r.g),
      o.add(r.g),
      t.add(e),
      e.traverse((u) => {
        u.isMesh && u.layers.mask === 1 && u.layers.enable(1);
      }));
    let a = 'void main(){gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
      c = depthOnlyMaterial(a, {}),
      l = depthOnlyMaterial(
        `attribute vec4 aBI,aBW;uniform mat4 uB[${CAT_BONE_COUNT}];void main(){mat4 k=uB[int(aBI.x+.5)]*aBW.x+uB[int(aBI.y+.5)]*aBW.y+uB[int(aBI.z+.5)]*aBW.z+uB[int(aBI.w+.5)]*aBW.w;gl_Position=projectionMatrix*modelViewMatrix*(k*vec4(position,1.));}`,
        { uB: s.u.uB },
      ),
      h = (u, d, f) => {
        let g = new THREE.Mesh(d, f);
        ((g.frustumCulled = !1), g.layers.set(5), u.add(g));
      };
    n.group.traverse((u) => {
      u.isMesh && u.material === n.mat && !u.userData.c && ((u.userData.c = 1), (this._l ||= []).push(u));
    });
    for (let u of this._l) h(u, u.geometry, c);
    h(s.group, s.base, l);
    for (let u of r.ends) h(r.g, u.g, c);
    ((this.inv = new THREE.Matrix4()),
      (this.shake = 0),
      (this.pv = null),
      (this.tail = 0),
      (this.sh = new THREE.Vector3()));
  }
  update(t, e) {
    let n = sharedUniforms.uTime.value,
      s = this.group,
      r = Math.sin,
      o = 0.075 * r(n * 2.9) + 0.04 * r(n * 5.3 + 1);
    (s.position.copy(e.p), s.rotation.set(e.pitch, e.yaw, e.roll, 'YXZ'));
    let a = 0.01 + 0.02 * e.boost;
    (this.rig.position.set(0.03 * r(n * 2.2), o * (e.hover ? 0.3 : 1), 0),
      this.rig.rotation.set(
        0.018 * r(n * 3.1) + a * 0.5 * r(n * 47),
        0.012 * r(n * 1.9),
        0.035 * r(n * 2.4) + a * r(n * 53),
        'YXZ',
      ),
      s.updateMatrixWorld(!0),
      this.inv.copy(s.matrixWorld).invert());
    let c = clamp(e.wind, 0, 1.4);
    this.tail += (clamp(e.roll * 1.3, -1, 1) - this.tail) * (1 - Math.exp(-t * 5));
    let l = e.u,
      h = e.play ? 0 : 1,
      u = SQUINT(l) * r(n * 34) * 0.55;
    this.plane.update(t, {
      roll: clamp(e.turn * 1.2, -1, 1),
      pitch: clamp(e.climb || 0, -1, 1),
      yaw: clamp(e.turn, -1, 1),
      thr: e.thr ?? 1,
    });
    let d = e.play ? smoothstep(31, 32, l) : 0,
      f =
        lerp(HEAD_YAW(l) * (e.play ? 0.75 : 1) * (1 - e.boost * 0.7), -1.22 + 0.25 * r(n * 0.45), d) +
        (e.lookX || 0) * (1 - d),
      g = Math.max(HOLD(l) * h, e.boost > 0.4 ? 1 : 0);
    ((this.hold = (this.hold || 0) + (g - (this.hold || 0)) * (1 - Math.exp(-t * 9))),
      this.cat.pose(n, {
        dt: t,
        yaw: f + u,
        pitch: HEAD_PITCH(l) + 0.03 * r(n * 1.3),
        headRoll: HEAD_ROLL(l) - e.roll * 0.42 + u * 0.4,
        roll: clamp(e.roll, -1, 1),
        lean: 0,
        ear: clamp(0.25 + 0.6 * c + 0.35 * e.boost + DUCK(l) * 0.4, 0, 1.25) * (e.hover ? 0.12 : 1),
        duck: DUCK(l),
        hold: this.hold,
        tail: this.tail + 0.25 * r(n * 1.1),
        ex: clamp(f * 0.5, -0.5, 0.5) * 0.6,
        ey: 0.08 * r(n * 0.8),
        joy: 0.45 + 0.4 * r(n * 0.6),
        squint: 0.1 + 0.35 * e.boost + 0.25 * SQUINT(l) + h * Math.exp(-(((l - 32.45) / 0.16) ** 10)),
        wind: c,
        wet: WET(l),
      }),
      this.scarf.g.position.set(0, -0.3 * DUCK(l), 0),
      t > 0 &&
        (e.v &&
          (this.pv &&
            (this.sh.subVectors(e.v, this.pv).divideScalar(Math.max(t, 0.004)),
            this.sh.applyQuaternion(s.quaternion.clone().invert())),
          (this.pv ||= new THREE.Vector3()).copy(e.v)),
        this.scarf.step(
          t,
          lerp(6, 40, c),
          clamp(-this.sh.x * 0.07, -9, 3),
          clamp(-this.sh.y * 0.04, -4, 2),
        )));
  }
};
