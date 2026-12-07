// @ts-nocheck
// Ground and water. Ported 1:1 from the original.
// See README.md in this folder for conventions.
//
// Contents: the terrain surface shader (grass, flowers, layered rock, roads, paving, shore) ·
// the terrain tile meshes · the rice terraces (water polygons clipped to each terrace level and
// the earthen banks extruded along the level contours) · the planar mirror · the water shader
// (depth colour, ripples, reflection, sparkles, foam, rice-paddy variants) and the water bodies.
import * as THREE from 'three';
import {
  GLSL_LIGHTING,
  depthOnlyMaterial,
  makeRenderTarget,
  sharedUniforms,
  valueNoise2D,
  withShared,
} from './core';
import { TERRACE_STEP, nearestPath } from './course';
import { GLSL_SKY_FULL } from './sky';
import { LAKE, RIVER_UPPER, riceElevation, riceMask, terrainHeight, waterSurfaceY } from './terrain';

/**
 * GLSL shared by the terrain, the terrace banks and the grass:
 *   grassCol(p, h)  meadow colours from the noise and brush textures (darker to yellow-green)
 *   rockCol(w, n)   layered rock: tilted beds with ledges (gLedge), joints and moss; picks the
 *                   projection plane from the normal
 *   flowers(c, p, m, d)  pink / white / yellow flower dabs, fading out with distance
 */
export const GLSL_TERRAIN_SURFACE = `
vec3 grassCol(vec2 p,float h){float a=texture(tN,p*.0031).r,b=texture(tN,p*.011+.3).r,s=texture(tBrush,p*.021).g,s2=texture(tBrush,p.yx*.085).r;float t=(a-.5)*1.7+(b-.5)*.9+.5+(s-.5)*.55+(s2-.5)*.22;
 vec3 c=mix(vec3(.022,.235,.115),vec3(.105,.43,.055),smoothstep(.10,.52,t));c=mix(c,vec3(.37,.62,.065),smoothstep(.46,.86,t));c=mix(c,vec3(.62,.70,.12),smoothstep(.86,1.15,t)*.7);return c;}
float gLedge;
vec3 rockCol(vec3 w,vec3 n){vec2 q=abs(n.x)>abs(n.z)?w.zy:w.xy;float wp=texture(tN,q*.0042).r-.5,w2=texture(tN,q*.03).r-.5,b1=texture(tBrush,vec2(q.x*.028,q.y*.05)).g-.5,b2=texture(tBrush,q.yx*vec2(.08,.11)).r-.5;float bed=q.y*.15+q.x*.018+wp*3.4+w2*.5+b2*.10,id=floor(bed),f=fract(bed),bx=q.x*(.07+.05*h11(id*3.1+50.))+h11(id+70.)*9.+wp*1.6+w2*.3,g=fract(bx),tn=h12(vec2(floor(bx)+37.,id+91.));
 float t=.5+(tn-.5)*.55+b1*.6+b2*.28,top=smoothstep(.78,.90,f),und=smoothstep(.17,.02,f);vec3 c=mix(vec3(.17,.135,.28),vec3(.42,.28,.31),smoothstep(.05,.36,t));c=mix(c,vec3(.74,.49,.34),smoothstep(.34,.68,t));c=mix(c,vec3(.97,.77,.53),smoothstep(.68,1.02,t));c=mix(c,vec3(.15,.11,.25),und*.7+smoothstep(.05,0.,min(g,1.-g)-.01)*.7*(1.-top));c=mix(c,vec3(.22,.46,.10),top*smoothstep(-.2,.05,w2+(tn-.5)*.4)*.85);gLedge=top-und;return c;}
vec3 flowers(vec3 c,vec2 p,float m,float d){float fd=1.-smoothstep(60.,170.,d);float k=texture(tBrush,p*.16).b,k2=texture(tBrush,p.yx*.23+.4).b;float h=texture(tN,p*.0045+.7).r;vec3 f=h>.54?vec3(.95,.42,.58):h>.47?vec3(.98,.93,.82):vec3(.98,.74,.12);float s=max(step(.70,k),step(.74,k2));return mix(c,f,m*mix(.22,s*.95,fd));}
`;

/**
 * Terrain fragment shader. tMask drives the surface: r = road clearance, g = shore proximity,
 * b = flower noise, a = village mask.
 *   grass + flowers (denser on the overlook) · rock where the slope is steep, with moss ·
 *   roads (packed sand outside the village, paving stones inside) · a trodden village-meadow tint ·
 *   pale shore sand, darker when wet · low-sun translucency through the grass
 */
const TERRAIN_FRAGMENT = `${GLSL_LIGHTING}${GLSL_TERRAIN_SURFACE}varying vec3 vW,vN;
void main(){vec3 n=normalize(vN);vec2 p=vW.xz;float d=length(uCam-vW);vec4 M=textureLod(tMask,(p-uHR.xy)*uHR.zw,0.);float nz=texture(tN,p*.045).r-.5,bz=texture(tBrush,p*.09).r-.5;
 float cg=smoothstep(102.,72.,distance(p,vec2(125.,-278.)));M.a*=1.-cg;vec3 c=grassCol(p,vW.y);c=mix(c,c*vec3(1.25,1.15,.8),cg*.5);c=flowers(c,p,max(M.b,cg*.8*smoothstep(.44,.52,texture(tN,p*.013).g))*smoothstep(.86,.95,n.y)*smoothstep(1.5,4.,M.r),d);float g=gust(p);c*=1.+.16*smoothstep(.62,1.,g)*smoothstep(.8,.95,n.y);
 // rock where it is steep, with moss and grass hanging over the edge
 float sl=n.y+nz*.20+bz*.10;float rk=(1.-smoothstep(.66,.78,sl))*(1.-.94*cg);vec3 r=rockCol(vW,n);float moss=smoothstep(.40,.60,n.y+nz*.5)*.75;r=mix(r,vec3(.16,.36,.10),moss*.8);c=mix(c,r,rk);
 // roads: packed sand outside, paving in the village
 float rd=M.r+nz*1.6+bz*.6;float road=(1.-smoothstep(-.1,.35,rd))*(1.-cg);vec3 sand=mix(vec3(.62,.44,.25),vec3(.84,.67,.42),.5+nz*1.2+bz*.8);vec2 sp=p*1.05+vec2(nz,bz)*.5;sp.x+=.5*mod(floor(sp.y),2.);vec2 sf=abs(fract(sp)-.5);float sh=h12(floor(sp));float gap=smoothstep(.40,.47,max(sf.x,sf.y));vec3 pav=mix(vec3(.52,.36,.30),vec3(.92,.74,.52),sh);pav=mix(pav,vec3(.62,.60,.66),step(.74,sh)*.7);pav=mix(pav,vec3(.86,.55,.42),step(sh,.14)*.7);pav*=1.+bz*.5+(texture(tN,p*.012).r-.5)*.9;pav=mix(pav,vec3(.28,.42,.14),smoothstep(.10,.26,nz+bz*.4)*.45);pav=mix(pav,vec3(.36,.30,.33),gap*(1.-smoothstep(50.,130.,d)));
 vec3 vg=mix(mix(vec3(.66,.52,.33),vec3(.82,.69,.46),.5+bz+nz),c,smoothstep(.30,.75,.5+nz*1.5+bz)*.55);c=mix(c,vg,M.a*(1.-rk)*.8);c=mix(c,mix(sand,pav,M.a),road*(1.-rk*.8));c=mix(c,vec3(.10,.30,.07),smoothstep(1.4,.2,abs(rd-.5))*.35*(1.-M.a));
 // shore: pale sand, darker where it is wet, pebbles under the water
 float so=M.g+nz*3.;float sn=1.-smoothstep(1.2,4.2,so);sn*=1.-smoothstep(1.3,2.6,vW.y);vec3 bs=mix(vec3(.80,.66,.42),vec3(.94,.83,.60),.5+bz+nz);bs*=mix(.62,1.,smoothstep(.02,.45,vW.y));c=mix(c,bs,sn*(1.-rk));
 float vis=sunVis(vW,n);vec3 nn=normalize(n+vec3(bz,0.,nz)*.35+vec3(0.,gLedge*.7,0.)*rk);vec3 o=paint(c,nn,vis,.92);
 // low sun through the grass: bright where we look toward it
 vec3 V=normalize(vW-uCam);float th=pow(max(dot(normalize(vec3(V.x,0.,V.z)),normalize(vec3(uSun.x,0.,uSun.z))),0.),3.);o+=c*uSunCol*vis*th*.38*(1.-rk)*(1.-road);
 gl_FragColor=vec4(air(o,vW),1.);}`;

/** Terrain vertex shader: world position and normal only (the terrain is already in world space). */
const TERRAIN_VERTEX =
  'varying vec3 vW,vN;void main(){vW=position;vN=normal;gl_Position=projectionMatrix*viewMatrix*vec4(position,1.);}';

/**
 * Builds the terrain as a grid of 90 m tiles, each tessellated according to how close it is to the
 * flight path (60 / 36 / 22 / 12 segments per side). A skirt drops around every tile to hide the
 * cracks between neighbours. Each tile gets a colour mesh (main + mirror layers) and a depth-only
 * mesh for the shadow maps. Returns { mat, tiles }.
 */
export function createLand(i) {
  let t = new THREE.ShaderMaterial({
      vertexShader: TERRAIN_VERTEX,
      fragmentShader: TERRAIN_FRAGMENT,
      uniforms: withShared(),
    }),
    e = depthOnlyMaterial('void main(){gl_Position=projectionMatrix*viewMatrix*vec4(position,1.);}', {}),
    n = 90,
    s = [];
  for (let r = -10; r < 10; r++)
    for (let o = -10; o < 10; o++) {
      let a = r * n,
        c = o * n,
        l = a + n / 2,
        h = c + n / 2,
        u = 1e9;
      for (let [A, M] of [
        [0, 0],
        [-45, -45],
        [45, -45],
        [-45, 45],
        [45, 45],
      ])
        u = Math.min(u, nearestPath(l + A, h + M).d);
      let d = Math.hypot(l, h);
      if (d > 1120) continue;
      let f = u < 45 ? 60 : u < 1e8 ? 36 : d < 620 ? 22 : 12,
        g = n / f,
        v = f + 3,
        m = [],
        p = [],
        x = [],
        _ = new Float32Array((f + 5) * (f + 5));
      for (let A = -2; A <= f + 2; A++)
        for (let M = -2; M <= f + 2; M++) _[(A + 2) * (f + 5) + M + 2] = terrainHeight(a + M * g, c + A * g);
      let y = (A, M) => _[(M + 2) * (f + 5) + A + 2];
      for (let A = -1; A <= f + 1; A++)
        for (let M = -1; M <= f + 1; M++) {
          let b = M < 0 || A < 0 || M > f || A > f,
            C = Math.min(f, Math.max(0, M)),
            U = Math.min(f, Math.max(0, A));
          m.push(a + C * g, y(C, U) - (b ? 3 + g : 0), c + U * g);
          let D = y(C - 1, U) - y(C + 1, U),
            N = y(C, U - 1) - y(C, U + 1),
            $ = Math.hypot(D, 2 * g, N);
          p.push(D / $, (2 * g) / $, N / $);
        }
      for (let A = 0; A < v - 1; A++)
        for (let M = 0; M < v - 1; M++) {
          let b = A * v + M;
          x.push(b, b + v, b + 1, b + 1, b + v, b + v + 1);
        }
      let S = new THREE.BufferGeometry();
      (S.setAttribute('position', new THREE.Float32BufferAttribute(m, 3)),
        S.setAttribute('normal', new THREE.Float32BufferAttribute(p, 3)),
        S.setIndex(x),
        S.computeBoundingSphere());
      let E = new THREE.Mesh(S, t);
      (E.layers.enable(1), (E.name = 'land'), i.add(E));
      let w = new THREE.Mesh(S, e);
      (w.layers.set(3), w.layers.enable(4), i.add(w), s.push(E));
    }
  return { mat: t, tiles: s };
}

/**
 * Builds the rice terraces on the slope between the village and the lake (x -186..222, z 214..552):
 *   1. samples the terrace height (riceElevation / TERRACE_STEP, i.e. in levels) and the rice mask on a 1.7 m grid;
 *   2. for every cell inside the mask, clips it to each terrace band [J, J + 1] (J = 1..13) and
 *      fan-triangulates the result into a flat water polygon at y = J * TERRACE_STEP (aF = [level, 0..1 across the band]);
 *   3. collects the contour segments where the cell crosses a level, chains them into closed loops,
 *      smooths the loops, and extrudes an earthen bank along each one (a fixed cross-section: a
 *      grassy crest above the upper water, slopes dipping below the water on both sides).
 * Returns { lines: [[level, points]] for the rice shoots, bank: mesh, water: mesh }; `t` is the water material.
 */
export function createRiceTerraces(i, t) {
  let a = Math.ceil(240),
    c = Math.ceil(198 / 1.7),
    l = a + 1,
    h = new Float32Array(l * (c + 1)),
    u = new Float32Array(l * (c + 1));
  for (let U = 0; U <= c; U++)
    for (let D = 0; D <= a; D++) {
      let N = -186 + D * 1.7,
        $ = 214 + U * 1.7;
      ((u[U * l + D] = riceMask(N, $)), (h[U * l + D] = riceElevation(N, $) / TERRACE_STEP));
    }
  let d = [],
    f = [],
    g = new Map(),
    v = (U, D, N) => {
      let $ = [];
      for (let k = 0; k < U.length; k++) {
        let H = U[k],
          I = U[(k + 1) % U.length],
          W = N ? H[2] - D : D - H[2],
          Y = N ? I[2] - D : D - I[2];
        if ((W >= 0 && $.push(H), W >= 0 != Y >= 0)) {
          let J = W / (W - Y);
          $.push([H[0] + (I[0] - H[0]) * J, H[1] + (I[1] - H[1]) * J, D]);
        }
      }
      return $;
    };
  for (let U = 0; U < c; U++)
    for (let D = 0; D < a; D++) {
      let N = U * l + D;
      if (Math.min(u[N], u[N + 1], u[N + l], u[N + l + 1]) < 0.35) continue;
      let k = -186 + D * 1.7,
        H = 214 + U * 1.7,
        I = [
          [k, H, h[N]],
          [k, H + 1.7, h[N + l]],
          [k + 1.7, H + 1.7, h[N + l + 1]],
          [k + 1.7, H, h[N + 1]],
        ],
        W = Math.floor(Math.min(...I.map((J) => J[2]))),
        Y = Math.floor(Math.max(...I.map((J) => J[2])));
      for (let J = W; J <= Y; J++) {
        if (J < 1 || J > 13) continue;
        let mt = v(I, J, !0);
        if (((mt = v(mt, J + 1, !1)), !(mt.length < 3)))
          for (let At = 1; At < mt.length - 1; At++)
            for (let G of [mt[0], mt[At], mt[At + 1]])
              (d.push(G[0], J * TERRACE_STEP, G[1]), f.push(J + 0.5 * 0, G[2] - J));
      }
      for (let J = W + 1; J <= Y; J++) {
        if (J < 1 || J > 13) continue;
        let mt = [];
        for (let At = 0; At < 4; At++) {
          let G = I[At],
            et = I[(At + 1) % 4];
          if (G[2] >= J != et[2] >= J) {
            let dt = (J - G[2]) / (et[2] - G[2]);
            mt.push([G[0] + (et[0] - G[0]) * dt, G[1] + (et[1] - G[1]) * dt]);
          }
        }
        mt.length === 2 && (g.get(J) || g.set(J, []).get(J)).push(mt);
      }
    }
  let m = [],
    p = [],
    x = [],
    _ = [],
    y = [
      [2.5, -0.5, 0],
      [1.95, 0.02, 0.2],
      [1.45, 0.38, 0.9],
      [0.7, 0.54, 1],
      [-0.4, 0.5, 1],
      [-1, 0.22, 0.85],
      [-1.35, -0.45, 0.5],
      [-1.75, -1.3, 0.25],
      [-2.2, -2.5, 0.1],
    ],
    S = (U) => `${Math.round(U[0] * 50)},${Math.round(U[1] * 50)}`,
    E = [];
  for (let [U, D] of g) {
    let N = new Map();
    D.forEach((k, H) =>
      k.forEach((I) => {
        let W = S(I);
        (N.get(W) || N.set(W, []).get(W)).push(H);
      }),
    );
    let $ = new Uint8Array(D.length);
    for (let k = 0; k < D.length; k++) {
      if ($[k]) continue;
      $[k] = 1;
      let H = [...D[k]];
      for (let I of [1, 0])
        for (;;) {
          let W = I ? H[H.length - 1] : H[0],
            Y = (N.get(S(W)) || []).find((At) => !$[At]);
          if (Y == null) break;
          $[Y] = 1;
          let J = D[Y],
            mt = S(J[0]) === S(W) ? J[1] : J[0];
          I ? H.push(mt) : H.unshift(mt);
        }
      H.length > 8 && E.push([U, H]);
    }
  }
  for (let [U, D] of E) {
    let N = D;
    for (let W = 0; W < 14; W++)
      N = N.map((Y, J) =>
        J && J < N.length - 1
          ? [(N[J - 1][0] + 2 * Y[0] + N[J + 1][0]) / 4, (N[J - 1][1] + 2 * Y[1] + N[J + 1][1]) / 4]
          : Y,
      );
    let $ = m.length / 3,
      k = U * TERRACE_STEP,
      H = y.length,
      I = 0;
    {
      let W = N.length >> 1,
        Y = [N[W + 1][0] - N[W - 1][0], N[W + 1][1] - N[W - 1][1]],
        J = Math.hypot(...Y);
      I =
        riceElevation(N[W][0] - (Y[1] / J) * 2, N[W][1] + (Y[0] / J) * 2) >
        riceElevation(N[W][0] + (Y[1] / J) * 2, N[W][1] - (Y[0] / J) * 2)
          ? 1
          : -1;
    }
    N.forEach((W, Y) => {
      let J = N[Math.max(0, Y - 1)],
        mt = N[Math.min(N.length - 1, Y + 1)],
        At = Math.hypot(mt[0] - J[0], mt[1] - J[1]) || 1,
        G = (-(mt[1] - J[1]) / At) * I,
        et = ((mt[0] - J[0]) / At) * I,
        dt = 1 + 0.45 * (valueNoise2D(W[0] * 0.4, W[1] * 0.4) - 0.5),
        at = 0.18 * (valueNoise2D(W[0] * 0.25 + 9, W[1] * 0.25) - 0.5),
        Ct = Math.min(1, Math.min(Y, N.length - 1 - Y) / 4);
      if (
        (y.forEach(([It, wt, Me], te) => {
          m.push(
            W[0] + G * It * dt,
            k + (wt > 0 ? wt + at : wt) * (0.3 + 0.7 * Ct) - (1 - Ct) * 0.3,
            W[1] + et * It * dt,
          );
          let Te = y[Math.max(0, te - 1)],
            B = y[Math.min(H - 1, te + 1)],
            an = Te[0] - B[0],
            Kt = Te[1] - B[1],
            Jt = Math.hypot(an, Kt);
          (p.push((G * -Kt) / Jt, an / Jt, (et * -Kt) / Jt), x.push(Me, U));
        }),
        Y)
      )
        for (let It = 0; It < H - 1; It++) {
          let wt = $ + (Y - 1) * H + It;
          I > 0
            ? _.push(wt, wt + H, wt + 1, wt + 1, wt + H, wt + H + 1)
            : _.push(wt, wt + 1, wt + H, wt + 1, wt + H + 1, wt + H);
        }
    });
  }
  let w = new THREE.BufferGeometry();
  (w.setAttribute('position', new THREE.Float32BufferAttribute(m, 3)),
    w.setAttribute('normal', new THREE.Float32BufferAttribute(p, 3)),
    w.setAttribute('aG', new THREE.Float32BufferAttribute(x, 2)),
    w.setIndex(_));
  let A = new THREE.Mesh(
    w,
    new THREE.ShaderMaterial({
      side: THREE.DoubleSide,
      uniforms: withShared(),
      vertexShader:
        'attribute vec2 aG;varying vec3 vW,vN;varying vec2 vG;void main(){vW=position;vN=normal;vG=aG;gl_Position=projectionMatrix*viewMatrix*vec4(position,1.);}',
      fragmentShader: `${GLSL_LIGHTING}${GLSL_TERRAIN_SURFACE}varying vec3 vW,vN;varying vec2 vG;void main(){vec3 n=normalize(vN);vec2 p=vW.xz;float d=length(uCam-vW);float nz=texture(tN,p*.06+vW.y*.05).r-.5,bz=texture(tBrush,vec2(p.x+p.y,vW.y)*.14).r-.5;float g=smoothstep(.22,.55,vG.x+nz*.7+bz*.5);vec3 e=mix(vec3(.20,.12,.10),vec3(.50,.33,.19),.5+nz+bz*1.2);e=mix(e,vec3(.12,.30,.07),smoothstep(.0,.35,nz+.5*bz+.12));vec3 c=mix(e,grassCol(p*1.7,vW.y)*1.05,g);c=flowers(c,p*1.3,.55*g*smoothstep(.45,.6,texture(tN,p*.02).r),d);float vis=sunVis(vW,n);vec3 o=paint(c,n,vis,.6+.4*smoothstep(-.1,.6,vG.x));vec3 V=normalize(vW-uCam);o+=c*uSunCol*vis*g*.35*pow(max(dot(normalize(vec3(V.x,0.,V.z)),normalize(vec3(uSun.x,0.,uSun.z))),0.),3.);gl_FragColor=vec4(air(o,vW),1.);}`,
    }),
  );
  (A.layers.enable(1), i.add(A));
  let M = new THREE.Mesh(
    w,
    depthOnlyMaterial('void main(){gl_Position=projectionMatrix*viewMatrix*vec4(position,1.);}', {}),
  );
  (M.layers.set(3), i.add(M));
  let b = new THREE.BufferGeometry();
  (b.setAttribute('position', new THREE.Float32BufferAttribute(d, 3)),
    b.setAttribute('aF', new THREE.Float32BufferAttribute(f, 2)));
  let C = new THREE.Mesh(b, t);
  return ((C.renderOrder = 8), (C.name = 'rice'), i.add(C), { lines: E, bank: A, water: C });
}

/**
 * Planar reflection for the water: renders the scene (layer 1) from a camera mirrored about the
 * water plane into a texture, with an oblique near plane so nothing below the water leaks in.
 * Publishes tMir, uMirMat and uMirY for the water shader. `render(scene, camera, mirrorY)`.
 */
export const PlanarMirror = class {
  constructor(t, e, n) {
    ((this.r = t),
      (this.cam = new THREE.PerspectiveCamera()),
      this.cam.layers.set(1),
      (this.plane = new THREE.Plane()),
      (this.v = new THREE.Vector4()),
      (this.q = new THREE.Vector4()),
      (this.f = new THREE.Vector3()),
      (this.u = new THREE.Vector3()),
      this.size(e, n));
  }
  size(t, e) {
    (this.rt?.dispose(),
      (this.rt = makeRenderTarget(t, e, {
        depthBuffer: !0,
        generateMipmaps: !0,
        minFilter: THREE.LinearMipmapLinearFilter,
      })),
      (sharedUniforms.tMir.value = this.rt.texture));
  }
  render(t, e, n) {
    let s = this.cam,
      r = this.f.set(0, 0, -1).applyQuaternion(e.quaternion),
      o = this.u.set(0, 1, 0).applyQuaternion(e.quaternion);
    (s.position.set(e.position.x, 2 * n - e.position.y, e.position.z),
      (r.y *= -1),
      (o.y *= -1),
      s.up.copy(o),
      s.lookAt(s.position.x + r.x, s.position.y + r.y, s.position.z + r.z),
      (s.fov = e.fov),
      (s.aspect = e.aspect),
      (s.near = e.near),
      (s.far = e.far),
      s.updateProjectionMatrix(),
      s.updateMatrixWorld(),
      (sharedUniforms.uMirY.value = n),
      sharedUniforms.uMirMat.value
        .set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1)
        .multiply(s.projectionMatrix)
        .multiply(s.matrixWorldInverse),
      this.plane
        .setFromNormalAndCoplanarPoint(new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, n - 0.1, 0))
        .applyMatrix4(s.matrixWorldInverse));
    let a = this.v.set(this.plane.normal.x, this.plane.normal.y, this.plane.normal.z, this.plane.constant),
      c = s.projectionMatrix.elements,
      l = this.q;
    (l.set((Math.sign(a.x) + c[8]) / c[0], (Math.sign(a.y) + c[9]) / c[5], -1, (1 + c[10]) / c[14]),
      a.multiplyScalar(2 / a.dot(l)),
      (c[2] = a.x),
      (c[6] = a.y),
      (c[10] = a.z + 1),
      (c[14] = a.w),
      s.projectionMatrixInverse.copy(s.projectionMatrix).invert());
    let h = this.r;
    ((sharedUniforms.tMir.value = null),
      h.setRenderTarget(this.rt),
      h.clear(),
      h.render(t, s),
      h.setRenderTarget(null),
      (sharedUniforms.tMir.value = this.rt.texture));
  }
};

/**
 * Water fragment shader. The aF attribute says what kind of water this is: vF.x = -1 lake / sea,
 * -2 flowing river (vF.y = distance along the flow), > 0 a rice paddy at that terrace level.
 *   depth-based colour (shallow turquoise to deep blue; paddies are greener) · two scales of
 *   ripples plus wind gusts · furrows left by the plane's wheels (uSkim) · painted light lines ·
 *   planar reflection with ripple distortion, mixed in by Fresnel · sun sparkles ·
 *   foam along the banks, around the torii posts, in fast water, under the waterfall and in the wake ·
 *   soft alpha at the shoreline
 */
const WATER_FRAGMENT = `${GLSL_LIGHTING}${GLSL_SKY_FULL}uniform sampler2D tMir;uniform mat4 uMirMat;uniform float uMirY;uniform vec2 uPosts[18];uniform vec4 uSkim;varying vec3 vW;varying vec2 vF;
void main(){vec2 p=vW.xz;vec3 V=uCam-vW;float d=length(V);V/=d;bool rice=vF.x>0.;float flow=vF.x<-1.5?1.:0.;vec4 M=textureLod(tMask,(p-uHR.xy)*uHR.zw,0.);float depth=rice?.5:vW.y-hAt(p).x;float t=uTime;
 vec2 fl=flow>0.?vec2(vF.y*.6-t*5.,0.):vec2(0.);vec2 q=flow>0.?vec2(vF.y-t*6.,dot(p,vec2(.8,.6))):p;
 // two sizes of ripples plus gusts that darken and lighten the surface
 float gs=gust(p);vec2 a=texture(tN,q*.021+vec2(t*.010,t*.006)).rg-.5,b=texture(tN,q.yx*.073+vec2(-t*.019,t*.013)).gr-.5,e=texture(tN,q*.21+vec2(t*.05,-t*.035)).gr-.5;float fd=1./(1.+d*.012);vec2 sl=(a*.16+b*.26*fd+e*.26*fd*fd)*(rice?.34:1.)*(.55+.75*gs);
 // the furrows drawn by the wheels
 float wk=0.;if(uSkim.w>.01){vec2 r=p-uHero.xy*0.-uSkim.xy;vec2 f=uHeroF.xz;float al=-dot(r,f),ac=dot(r,vec2(-f.y,f.x));float w=.35+al*.045;float y1=abs(abs(ac)-.84-al*.03)-w;wk=smoothstep(.35,-.15,y1)*smoothstep(-1.,.5,al)*smoothstep(34.,6.,al)*uSkim.w;sl+=vec2(-f.y,f.x)*sin(ac*5.-t*9.)*.10*wk;}
 vec3 n=normalize(vec3(-sl.x,1.,-sl.y));float nv=max(dot(n,V),.02);
 float turb=texture(tN,p*.006+.2).r-.5,st=texture(tBrush,p*.019+a*.12).g-.5;float dd=depth*(1.+turb*1.2)+st*1.0+turb*1.2;
 vec3 sh=vec3(.16,.66,.56),md=vec3(.022,.42,.50),dp=vec3(.010,.20,.42);vec3 c=mix(sh,md,smoothstep(.2,2.6,dd));c=mix(c,dp,smoothstep(2.4,6.4,dd));float pl=0.;if(rice){float l=floor(vF.x+.5),i=floor(p.x/27.+l*.37),h=(i*i*7.13+i*3.77+l*5.31+l*i*1.93)*.731;pl=step(15.,abs(p.x-12.))*step(.46,fract(h));c=mix(vec3(.16,.40,.36),vec3(.34,.46,.28),.5+st);float rw=.5+.5*sin(p.y*6.283);vec3 gr=mix(vec3(.16,.44,.07),vec3(.48,.68,.12),.5+st+turb);c=mix(c,gr,pl*mix(.72,.35+.5*rw,smoothstep(110.,50.,d)));}
 float vis=sunVis(vW,vec3(0.,1.,0.));vec3 o=c*(uSunCol*.58*vis*(.75+.5*gs)+uFill*.62);
 // painted light lines: edges of slow cells, stretched along the wind
 vec2 lq=p*mat2(.9,-.35,.35,.9)*vec2(.085,.19)+a*.9+t*vec2(.04,.10);float l1=texture(tN,lq*.36).b;float ln=smoothstep(.66,.80,l1)*(1.-smoothstep(40.,260.,d));o+=vec3(.50,.82,.80)*ln*.22*(rice?.15:1.)*(.35+.65*vis);
 // reflection
 vec4 mq=uMirMat*vec4(vW.x,uMirY,vW.z,1.);vec2 mu=mq.xy/mq.w;vec3 vx=normalize(vec3(V.z,0.,-V.x));mu+=vec2(-dot(sl,vx.xz)*.20,dot(sl,normalize(V.xz))*.30)*mix(1.,.45,smoothstep(20.,200.,d));
 vec3 R=reflect(-V,n);R.y=abs(R.y);vec3 sk=skyFull(normalize(R));vec3 rf=sk;if(all(greaterThan(mu,vec2(.002)))&&all(lessThan(mu,vec2(.998)))&&mq.w>0.){float lod=rice?.6:1.+smoothstep(40.,300.,d);rf=textureLod(tMir,mu,lod).rgb*.6+textureLod(tMir,mu+vec2(0.,.006),lod+.7).rgb*.2+textureLod(tMir,mu-vec2(0.,.006),lod+.7).rgb*.2;}
 float F=(rice?.34:.10)+(rice?.60:.74)*pow(1.-nv,rice?2.2:3.2);F*=1.-.35*smoothstep(150.,700.,d);F*=1.-.72*pl;o=mix(o,rf*vec3(.95,1.,1.02),clamp(F,0.,.92));
 // sparkles toward the sun
 vec3 H=normalize(V+uSun);vec2 gq=p*(d<60.?.9:d<180.?.42:.16);float sp=texture(tN,gq*.31+vec2(t*.10,t*.03)).g*texture(tN,gq.yx*.27-vec2(t*.07,t*.02)).a;float gl=pow(max(dot(normalize(vec3(-sl.x*1.4,1.,-sl.y*1.4)),H),0.),60.);o+=uSunCol*vis*(gl*.35+smoothstep(.02,.35,gl)*smoothstep(.36,.43,sp)*2.4);
 // foam: along banks, around posts, in fast water and behind the wheels
 float ft=texture(tN,p*.10+vec2(t*.02,-t*.015)).b,fc=texture(tBrush,q*.12+a*.2).r;float ed=rice?9.:vW.y>1.?depth*2.0+.15:min(depth*2.4,max(M.g*-1.,-.2)*.9+.2);float wv=.5+.5*sin(ed*3.4-t*1.5+turb*14.);float fo=smoothstep(.95,.35,ed+ft*.8-.15)+smoothstep(.80,.92,wv)*smoothstep(3.2,.8,ed)*.55*smoothstep(.35,.55,ft+.15);
 if(!rice&&vW.y<1.){float pd=1e4;for(int i=0;i<18;i++)pd=min(pd,distance(p,uPosts[i]));float pf=pd-.95;fo+=smoothstep(.42,.10,pf+ft*.35)+smoothstep(.75,.95,.5+.5*sin(pf*3.2-t*2.6))*smoothstep(4.2,.5,pf)*.42;}
 fo+=flow*smoothstep(.74,.92,fc*.62+ft*.62)*.8;float pool=smoothstep(26.,4.,distance(p,vec2(-29.,492.)))*step(10.,vW.y)*float(!rice);fo+=pool*smoothstep(.25,.65,fc+ft*.5+pool*.35-.25);fo+=wk*smoothstep(.2,.6,fc+ft*.4);
 fo=clamp(fo,0.,1.);o=mix(o,vec3(.74,.95,1.22)*(uSunCol*.52*vis+uFill*.72),fo*.88);
 float al=rice?1.:clamp(smoothstep(.0,.9,depth)*.86+.14+fo,0.,1.)*smoothstep(-.03,.05,depth);gl_FragColor=vec4(air(o,vW),al);}`;

/**
 * Adds the three water bodies: the sea / lower lake plane at y = 0, the upper lake disc under the
 * waterfall, and the river ribbon that follows RIVER_UPPER down from the lake. All share one
 * material; each mesh has a render order so they layer correctly.
 */
export function createWater(i) {
  let t = new THREE.ShaderMaterial({
      transparent: !0,
      depthWrite: !0,
      side: THREE.DoubleSide,
      uniforms: withShared(),
      vertexShader:
        'attribute vec2 aF;varying vec3 vW;varying vec2 vF;void main(){vW=position;vF=aF;gl_Position=projectionMatrix*viewMatrix*vec4(position,1.);}',
      fragmentShader: WATER_FRAGMENT,
    }),
    e = (n, s, r, o = 9) => {
      let a = new THREE.BufferGeometry();
      (a.setAttribute('position', new THREE.Float32BufferAttribute(n, 3)),
        a.setAttribute('aF', new THREE.Float32BufferAttribute(s, 2)),
        a.setIndex(r));
      let c = new THREE.Mesh(a, t);
      return ((c.renderOrder = o), (c.name = 'water'), i.add(c), c);
    };
  {
    let n = [],
      s = [],
      r = [];
    for (let c = 0; c <= 12; c++)
      for (let l = 0; l <= 12; l++) (n.push(-290 + l * 60, 0, -480 + c * 60), s.push(-1, 0));
    for (let c = 0; c < 12; c++)
      for (let l = 0; l < 12; l++) {
        let h = c * 13 + l;
        r.push(h, h + 12 + 1, h + 1, h + 1, h + 12 + 1, h + 12 + 2);
      }
    e(n, s, r);
  }
  {
    let n = [LAKE.x, LAKE.y, LAKE.z],
      s = [-1, 0],
      r = [];
    for (let o = 0; o <= 40; o++) {
      let a = (o / 40) * 6.2832;
      (n.push(LAKE.x + Math.cos(a) * 42, LAKE.y, LAKE.z + Math.sin(a) * 62),
        s.push(-1, 0),
        o && r.push(0, o + 1, o));
    }
    e(n, s, r);
  }
  {
    let n = new THREE.CatmullRomCurve3(RIVER_UPPER.map(([l, h]) => new THREE.Vector3(l, 0, h))),
      s = [],
      r = [],
      o = [],
      a = 80,
      c = n.getLength();
    for (let l = 0; l <= a; l++) {
      let h = n.getPointAt(l / a),
        u = n.getTangentAt(l / a);
      for (let d = 0; d < 5; d++) {
        let f = (d / 2 - 1) * 8.5;
        (s.push(h.x - u.z * f, waterSurfaceY(h.z) - 0.55, h.z + u.x * f), r.push(-2, (l / a) * c));
      }
      if (l)
        for (let d = 0; d < 4; d++) {
          let f = (l - 1) * 5 + d;
          o.push(f, f + 5, f + 1, f + 1, f + 5, f + 6);
        }
    }
    e(s, r, o);
  }
  return t;
}
