// @ts-nocheck
// Sky. Ported 1:1 from the original.
// See README.md in this folder for conventions.
//
// Contents: the cloud panorama baked once at start-up · the sky dome that samples it · the ring of
// distant mountains and their painterly shader.
import * as THREE from 'three';
import {
  FullscreenPass,
  GLSL_LIGHTING,
  SUN_DIR,
  fbm2D,
  makeRenderTarget,
  mulberry32,
  sharedUniforms,
  smoothstep,
  valueNoise2D,
  withShared,
} from './core';

/**
 * Paints the cloud panorama once at start-up: a 4096 x 768 texture (360 degrees around x 67.5
 * degrees up) of overlapping puffs, then a lighting pass that derives normals from the puff
 * heights and shades them with the sun. Channels: r = lit amount, g = thinness, b = height, a = coverage.
 */
function bakeCloudPanorama(i) {
  let n = mulberry32(8),
    s = [],
    r = (m, p, x, _, y = 1) => {
      let S = Math.round(50 + x * 5);
      for (let E = 0; E < S; E++) {
        let w = (n() * 2 - 1) * (0.35 + 0.65 * n()),
          A = Math.pow(1 - w * w, 0.55) * (0.55 + 0.45 * Math.sin(w * 5 + m) ** 2 * 0.6 + 0.25),
          M = Math.pow(n(), 0.8) * A,
          b = _ * (0.2 + 0.2 * n()) * (1.05 - 0.55 * Math.abs(w)) * (1 - 0.35 * M);
        s.push(m + w * x, p + M * _, (n() - 0.5) * _ * 0.9 * (1 - M * 0.5), b * y, p);
      }
    };
  for (let [m, p, x, _] of [
    [-42, 9, 17, 12],
    [-8, 13, 11, 7],
    [22, 8, 15, 10],
    [48, 15, 12, 8],
    [78, 7, 16, 9],
    [-75, 12, 20, 14],
    [-108, 8, 15, 10],
    [-140, 11, 22, 15],
    [-172, 8, 14, 9],
    [108, 10, 18, 12],
    [140, 9, 20, 13],
    [165, 15, 12, 7],
    [5, 27, 8, 4],
    [-60, 31, 10, 4.5],
    [60, 33, 9, 4],
    [-20, 5, 14, 5],
    [38, 4.5, 12, 4],
    [-120, 30, 9, 4.4],
    [120, 31, 11, 5],
  ])
    (r(m, p, x, _), r(m + x * 0.7, p + 0.4, x * 0.55, _ * 0.5), r(m - x * 0.8, p + 0.2, x * 0.5, _ * 0.42));
  let o = new THREE.InstancedBufferGeometry();
  (o.setAttribute(
    'position',
    new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3),
  ),
    o.setIndex([0, 1, 2, 0, 2, 3]));
  let a = [];
  for (let m = 0; m < s.length; m += 5)
    for (let p of [0, s[m] > 100 ? -360 : s[m] < -100 ? 360 : null])
      p !== null && a.push(s[m] + p, s[m + 1], s[m + 2], s[m + 3], s[m + 4]);
  let c = new THREE.InstancedInterleavedBuffer(new Float32Array(a), 5);
  (o.setAttribute('a', new THREE.InterleavedBufferAttribute(c, 4, 0)),
    o.setAttribute('b', new THREE.InterleavedBufferAttribute(c, 1, 4)),
    (o.instanceCount = a.length / 5));
  let l = new THREE.Mesh(
    o,
    new THREE.ShaderMaterial({
      vertexShader:
        'attribute vec4 a;attribute float b;varying vec2 p;varying vec4 A;varying float B,E;void main(){p=position.xy;A=a;B=b;vec2 q=a.xy+p*a.w;E=q.y;gl_Position=vec4(q.x/180.,q.y/33.75-1.,0.,1.);}',
      fragmentShader:
        'varying vec2 p;varying vec4 A;varying float B,E;void main(){float r=dot(p,p);if(r>1.||E<B-.35)discard;float z=sqrt(1.-r);float d=A.z+z*A.w;gl_FragDepth=.5-d/60.;gl_FragColor=vec4(p.x,p.y,(E-B),1.);}',
      depthTest: !0,
    }),
  );
  l.frustumCulled = !1;
  let h = new THREE.Scene();
  h.add(l);
  let u = makeRenderTarget(4096, 768, { depthBuffer: !0, wrapS: THREE.RepeatWrapping }),
    d = new THREE.WebGLRenderTarget(4096, 768, {
      depthBuffer: !1,
      generateMipmaps: !0,
      minFilter: THREE.LinearMipmapLinearFilter,
      magFilter: THREE.LinearFilter,
      wrapS: THREE.RepeatWrapping,
      anisotropy: 4,
    }),
    f = i.getClearAlpha();
  (i.setClearAlpha(0),
    i.setRenderTarget(u),
    i.clear(),
    i.render(h, new THREE.Camera()),
    i.setRenderTarget(null),
    i.setClearAlpha(f));
  let g = Math.atan2(SUN_DIR.x, -SUN_DIR.z) * 57.2958,
    v = Math.asin(SUN_DIR.y) * 57.2958;
  return (
    new FullscreenPass(
      `uniform sampler2D tA,tN;uniform vec2 uS;void main(){vec2 px=vec2(1./4096.,1./768.);vec2 q=vUv*vec2(4096.,768.)/1024.;vec2 w=vec2(texture2D(tN,q*1.7).r-.5,texture2D(tN,q*1.7+.4).r-.5)*70.+vec2(texture2D(tN,q*6.).g-.5,texture2D(tN,q*6.+.3).g-.5)*34.;vec2 u=vUv+w*px;
    vec4 s=vec4(0.);float k=0.;for(int y=-3;y<=3;y++)for(int x=-3;x<=3;x++){float g=exp(-.12*float(x*x+y*y));s+=texture2D(tA,u+vec2(x,y)*px*2.6)*g;k+=g;}s/=k;vec4 b=vec4(0.);k=0.;for(int y=-3;y<=3;y++)for(int x=-3;x<=3;x++){b+=texture2D(tA,u+vec2(x,y)*px*9.);k+=1.;}b/=k;
    float a=smoothstep(.30,.75,s.a);vec2 n2=(s.xy*.62+b.xy*.6)/max(s.a,.2);vec3 n=normalize(vec3(n2,.55));float A=(vUv.x-.5)*360.,E=vUv.y*67.5;float da=radians(uS.x-A);vec3 l=normalize(vec3(sin(da)*cos(radians(uS.y)),sin(radians(uS.y-E))+.22,-cos(da)*.75+.15));
    float d=dot(n,l);float t=.52*smoothstep(-.22,.12,d)+.48*smoothstep(.25,.62,d);t*=.72+.28*smoothstep(0.,5.,b.z/max(b.a,.2));float thin=1.-smoothstep(.55,1.,b.a);gl_FragColor=vec4(t,thin,clamp(b.z/max(b.a,.2)/14.,0.,1.),a);}`,
      { tA: { value: u.texture }, tN: sharedUniforms.tN, uS: { value: new THREE.Vector2(g, v) } },
    ).render(i, d),
    u.dispose(),
    d.texture
  );
}

/** GLSL: `skyFull(dir)` = sky gradient + clouds from the panorama, with the sun glowing through thin cloud. */
export const GLSL_SKY_FULL = `uniform sampler2D tCloud;
vec3 skyFull(vec3 d){vec3 c=skyGrad(d);if(d.y>-.02){vec2 u=vec2(atan(d.x,-d.z)/6.28319+.5+uTime*.00022,asin(clamp(d.y,0.,1.))*57.2958/67.5);vec4 k=texture(tCloud,u);if(abs(dFdx(u.x))>.4)k=textureLod(tCloud,u,0.);float m=pow(max(dot(normalize(vec3(d.x,max(d.y,0.),d.z)),uSun),0.),5.);
 vec3 sh=mix(vec3(.56,.60,.90),vec3(.78,.76,.96),k.b),li=mix(vec3(1.20,1.00,.80),vec3(1.40,1.04,.62),m);vec3 q=mix(sh,li,k.r);q+=vec3(1.,.82,.5)*k.g*m*.7;q=mix(q,c,.30*(1.-smoothstep(.0,.22,d.y)));c=mix(c,q,k.a*.97);}return c;}
`;

/** The sky dome: a sphere drawn at the far plane with `skyFull`, on the main and mirror layers. */
export function createSky(i) {
  sharedUniforms.tCloud.value = bakeCloudPanorama(i);
  let t = new THREE.Mesh(
    new THREE.SphereGeometry(1, 48, 24),
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: !1,
      depthTest: !0,
      uniforms: withShared(),
      vertexShader:
        'varying vec3 vD;void main(){vD=position;vec4 p=projectionMatrix*mat4(mat3(viewMatrix))*vec4(position*100.,1.);gl_Position=p.xyww;gl_Position.z=p.w*.999999;}',
      fragmentShader: `${GLSL_LIGHTING}${GLSL_SKY_FULL}varying vec3 vD;void main(){vec3 d=normalize(vD);gl_FragColor=vec4(skyFull(d),1.);}`,
    }),
  );
  return ((t.frustumCulled = !1), (t.renderOrder = 5), t.layers.enable(1), (t.name = 'sky'), t);
}

/** The distant peaks: [azimuth in degrees, distance, height, radius]. */
const MOUNTAIN_PEAKS = [
  [-30, 1500, 620, 330],
  [-8, 1750, 760, 360],
  [14, 1450, 560, 300],
  [33, 1800, 690, 340],
  [-52, 1700, 640, 340],
  [-78, 1500, 560, 330],
  [-104, 1700, 600, 360],
  [-132, 1500, 470, 330],
  [-160, 1650, 500, 360],
  [56, 1900, 480, 340],
  [82, 2e3, 400, 360],
  [108, 1800, 430, 360],
  [134, 1600, 480, 340],
  [160, 1700, 520, 360],
  [2, 2250, 880, 420],
  [-65, 2200, 800, 430],
  [44, 2300, 760, 420],
].map(([i, t, e, n]) => [Math.sin(i / 57.3) * t, -Math.cos(i / 57.3) * t, e, n]);

/** Ridged fractal noise (sharp crests), 0..1. */
const ridgedFbm = (i, t, e) => {
  let n = 0.5,
    s = 0;
  for (let r = 0; r < e; r++) {
    let o = 1 - Math.abs(valueNoise2D(i, t) * 2 - 1);
    s += n * o * o;
    let a = i * 1.6 + t * 1.2 + 7.3;
    ((t = t * 1.6 - i * 1.2 + 3.1), (i = a), (n *= 0.5));
  }
  return s;
};

/** Height of the mountain ring at (x, z): the peaks blended with ridged noise, falling away from the valley. */
function mountainHeight(i, t) {
  let e = Math.hypot(i, t),
    n = i + (fbm2D(i * 0.0035, t * 0.0035, 3) - 0.45) * 190,
    s = t + (fbm2D(i * 0.0035 + 9, t * 0.0035, 3) - 0.45) * 190,
    r = 0;
  for (let [l, h, u, d] of MOUNTAIN_PEAKS) {
    let f = Math.hypot(n - l, s - h) / d;
    f < 1.6 &&
      (r = Math.max(r, u * Math.max(0, 1 - Math.pow(f, 0.82)) * 1.06 + u * 0.12 * Math.max(0, 1 - f * 0.65)));
  }
  let o = ridgedFbm(i * 0.0042, t * 0.0042, 5),
    a = 60 * smoothstep(820, 1100, e) + r * (0.66 + 0.62 * o) + 190 * o * smoothstep(950, 1500, e) * 0.9,
    c = Math.atan2(i, t);
  return (
    (a -=
      smoothstep(90, 420, a) *
      46 *
      (1 - Math.abs(valueNoise2D(c * 52 + o * 5, e * 0.0035) * 2 - 1)) ** 2 *
      1.2),
    a - 40 * smoothstep(900, 780, e)
  );
}

/** The ring of far mountains (780 m to 2.7 km away) with a painterly shader: snow, rock, forest and distance haze. */
export function createMountains() {
  let e = new Float32Array(262191),
    n = [];
  for (let o = 0; o <= 96; o++) {
    let a = 780 + 1900 * Math.pow(o / 96, 1.25);
    for (let c = 0; c <= 900; c++) {
      let l = (c / 900) * 6.28318,
        h = Math.sin(l) * a,
        u = -Math.cos(l) * a,
        d = (o * 901 + c) * 3;
      ((e[d] = h), (e[d + 1] = mountainHeight(h, u)), (e[d + 2] = u));
    }
  }
  for (let o = 0; o < 96; o++)
    for (let a = 0; a < 900; a++) {
      let c = o * 901 + a,
        l = c + 1,
        h = c + 900 + 1,
        u = h + 1;
      n.push(c, l, h, l, u, h);
    }
  let s = new THREE.BufferGeometry();
  (s.setAttribute('position', new THREE.BufferAttribute(e, 3)), s.setIndex(n), s.computeVertexNormals());
  let r = new THREE.Mesh(
    s,
    new THREE.ShaderMaterial({
      uniforms: withShared(),
      side: THREE.DoubleSide,
      vertexShader:
        'varying vec3 vW,vN;void main(){vW=position;vN=normal;gl_Position=projectionMatrix*viewMatrix*vec4(position,1.);}',
      fragmentShader: `${GLSL_LIGHTING}varying vec3 vW,vN;
    void main(){vec3 n=normalize(vN);if(n.y<0.)n=-n;vec2 side=vec2(dot(vW.xz,normalize(vec2(-vW.z,vW.x)+1e-4)),vW.y);float az=atan(vW.x,-vW.z)*1500.;vec2 q=vec2(az,vW.y);
     float b1=texture(tBrush,q*.0032*vec2(1.6,.7)).g,b2=texture(tBrush,q.yx*.0085*vec2(.5,1.5)).r,nz=texture(tN,q*.0014).b;
     // facets: the normal is pushed around in broad strokes
     n=normalize(n+vec3(b1-.5,.0,b2-.5)*.75);float sl=n.y;float snow=smoothstep(.34,.50,sl+.34*(b1-.5)+.20*(nz-.4)+.0007*(vW.y-260.));snow*=smoothstep(70.,190.,vW.y+90.*(b2-.5));
     vec3 rock=mix(vec3(.20,.30,.56),vec3(.40,.50,.74),b1);rock=mix(rock,vec3(.52,.50,.66),smoothstep(.5,.9,nz)*.5);vec3 forest=mix(vec3(.030,.17,.15),vec3(.07,.30,.17),b2);float fo=smoothstep(190.,60.,vW.y+110.*(b1-.5)+40.*(nz-.5));
     vec3 a=mix(rock,vec3(.92,.96,1.),snow);a=mix(a,forest,fo);float l=tone3(dot(n,uSun)+.05);vec3 c=a*(uSunCol*l*.80+mix(vec3(.34,.40,.84),vec3(.46,.52,.94),n.y)*(1.-.2*l));
     c=air(c,vW);c=mix(c,skyGrad(normalize(vec3(vW.x,40.,vW.z)-uCam)),.10+.16*smoothstep(1500.,2500.,length(vW.xz))+.30*smoothstep(150.,20.,vW.y));gl_FragColor=vec4(c,1.);}`,
    }),
  );
  return ((r.frustumCulled = !1), r.layers.enable(1), (r.name = 'mountains'), r);
}
