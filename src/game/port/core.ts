// @ts-nocheck
// Engine core, ported 1:1 from the original "Number Five Over the Valley" (three.js r170).
// Local variable names are kept short as in the original; top-level names are readable.
// See README.md in this folder for conventions, the GeoBuilder API and the material ids.
//
// Contents: shared uniforms and GLSL chunks (noise, wind, painterly lighting, post) ·
// procedural textures (noise, brush strokes, leaf atlas) · the post-processing pipeline
// (SSAO, light shafts, bloom, painterly filter, motion blur) · the three shadow maps ·
// GeoBuilder, the procedural modelling API used by every model in the game.
import * as THREE from 'three';

/** Sun azimuth: the sun sits behind the plane's take-off direction, so the title shot is back-lit. */
const SUN_AZIMUTH_DEG = THREE.MathUtils.degToRad(84);

/** Sun elevation: a low morning sun (long shadows, warm rim light). */
const SUN_ELEVATION_DEG = THREE.MathUtils.degToRad(13.5);

/** Unit vector pointing from the scene toward the sun. */
export const SUN_DIR = new THREE.Vector3(
  Math.sin(SUN_AZIMUTH_DEG) * Math.cos(SUN_ELEVATION_DEG),
  Math.sin(SUN_ELEVATION_DEG),
  -Math.cos(SUN_AZIMUTH_DEG) * Math.cos(SUN_ELEVATION_DEG),
).normalize();

/** `new THREE.Color(hex)` scaled by `mul` (linear RGB). Every colour constant in the game goes through this. */
export const colorOf = (i, t = 1) => new THREE.Color(i).multiplyScalar(t);

/** Fresh identity matrix (keeps the uniform table below on one line per entry). */
const newMatrix4 = () => new THREE.Matrix4();

/**
 * Uniforms shared by every material in the game (each material spreads them in through `withShared`).
 *
 *  - uTime              seconds since start; drives all animation
 *  - uSun / uSunCol     sun direction and colour; uFill (sky fill) and uBounce (ground bounce) light the shaded side
 *  - uCam               camera position
 *  - tN                 tileable noise: r = low-frequency fbm, g = fine fbm, b = ridged noise, a = cell noise
 *  - tBrush             brush strokes: r = long strokes, g = broad strokes, b = dabs
 *  - uSM0..2 / uM0..2   the hero, near and static shadow maps with their world-to-shadow matrices; uShOn toggles them
 *  - uHero / uHeroF     plane position (w = 1) and forward vector (w = course parameter u)
 *  - tCloud             cloud panorama, used by the sky and by reflections
 *  - tMir / uMirMat / uMirY   planar reflection texture, its projective matrix and the mirror height
 *  - uPosts             xz of the 18 torii posts (foam rings in the water shader)
 *  - uSkim              xz of the plane's wake on the water and its strength (w)
 *  - tSceneD / uPxS     scene depth texture and pixel size, for the soft-depth test on particles
 *  - tH / tMask / uHR   baked terrain height + slope, the surface mask (see terrain.ts) and their world mapping
 */
export const sharedUniforms = {
  uTime: { value: 0 },
  uSun: { value: SUN_DIR },
  uSunCol: { value: new THREE.Color(2.25, 1.22, 0.46) },
  uFill: { value: new THREE.Color(0.35, 0.375, 0.8) },
  uBounce: { value: new THREE.Color(0.34, 0.28, 0.22) },
  uCam: { value: new THREE.Vector3() },
  tN: { value: null },
  tBrush: { value: null },
  uSM0: { value: null },
  uSM1: { value: null },
  uSM2: { value: null },
  uM0: { value: newMatrix4() },
  uM1: { value: newMatrix4() },
  uM2: { value: newMatrix4() },
  uShOn: { value: 0 },
  uHero: { value: new THREE.Vector4(0, 999, 0, 1) },
  uHeroF: { value: new THREE.Vector4(0, 0, -1, 0) },
  tCloud: { value: null },
  tMir: { value: null },
  uMirMat: { value: newMatrix4() },
  uMirY: { value: 0 },
  uPosts: { value: Array.from({ length: 18 }, () => new THREE.Vector2(0, 1e4)) },
  uSkim: { value: new THREE.Vector4(0, 0, 0, 0) },
  tSceneD: { value: null },
  uPxS: { value: new THREE.Vector2() },
  tH: { value: null },
  tMask: { value: null },
  uHR: { value: new THREE.Vector4(-900, -900, 1 / 1800, 1 / 1800) },
};

/** Uniform table for a material: the shared uniforms plus the material's own. */
export const withShared = (i = {}) => ({ ...sharedUniforms, ...i });

/** GLSL: hashes and value noise (h11, h12, h22, h33, vn2, vn3, fb2, fb3). */
const GLSL_NOISE = `
float h11(float p){p=fract(p*.1031);p*=p+33.33;p*=p+p;return fract(p);}
float h12(vec2 p){vec3 q=fract(p.xyx*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
vec2 h22(vec2 p){vec3 q=fract(p.xyx*vec3(.1031,.1030,.0973));q+=dot(q,q.yzx+33.33);return fract((q.xx+q.yz)*q.zy);}
vec3 h33(vec3 p){p=fract(p*vec3(.1031,.1030,.0973));p+=dot(p,p.yxz+33.33);return fract((p.xxy+p.yxx)*p.zyx);}
float vn3(vec3 p){vec3 i=floor(p),f=p-i;f=f*f*(3.-2.*f);vec2 o=vec2(0,1);
 #define H3(v) h33(i+v).x
 return mix(mix(mix(H3(o.xxx),H3(o.yxx),f.x),mix(H3(o.xyx),H3(o.yyx),f.x),f.y),mix(mix(H3(o.xxy),H3(o.yxy),f.x),mix(H3(o.xyy),H3(o.yyy),f.x),f.y),f.z);}
float vn2(vec2 p){vec2 i=floor(p),f=p-i;f=f*f*(3.-2.*f);return mix(mix(h12(i),h12(i+vec2(1,0)),f.x),mix(h12(i+vec2(0,1)),h12(i+vec2(1,1)),f.x),f.y);}
float fb2(vec2 p,int o){float a=.5,s=0.;for(int i=0;i<o;i++){s+=a*vn2(p);p=mat2(1.6,1.2,-1.2,1.6)*p+7.3;a*=.5;}return s;}
float fb3(vec3 p,int o){float a=.5,s=0.;for(int i=0;i<o;i++){s+=a*vn3(p);p=p*2.03+vec3(7.1,3.2,9.7);a*=.5;}return s;}
`;

/** GLSL: the common uniform declarations, `gust()` (a wind wave travelling over the valley) and `hAt()` (terrain height lookup). */
const GLSL_WIND = `
uniform float uTime;uniform vec3 uSun,uSunCol,uFill,uBounce,uCam;uniform sampler2D tN,tBrush,tH,tMask;uniform vec4 uHR,uHero,uHeroF;
float gust(vec2 p){float n=textureLod(tN,p*.0017,0.).r*7.;return .5+.5*sin(dot(p,vec2(.83,.55))*.045-uTime*1.35+n);}
vec4 hAt(vec2 p){return textureLod(tH,(p-uHR.xy)*uHR.zw,0.);}
`;

/** GLSL: noise + wind. Prefix of every vertex shader. */
export const GLSL_BASE = GLSL_NOISE + GLSL_WIND;

/** Offsets of the soft-shadow taps inside a shadow map. */
const SHADOW_DISKS = [
  [-0.33, -0.12],
  [0.42, -0.3],
  [-0.1, 0.52],
  [0.64, 0.31],
  [-0.71, 0.34],
  [-0.44, -0.78],
  [0.21, -0.83],
  [0.3, 0.92],
];

/** Builds the GLSL that averages `count` taps of a shadow sampler with a depth bias: (samplerName, count, bias). */
const shadowTaps = (i, t, e) =>
  SHADOW_DISKS.slice(0, t)
    .map(([n, s]) => `s+=texture(${i},vec3(q.xy+vec2(${n.toFixed(2)},${s.toFixed(2)})*R,q.z-${e}));`)
    .join('');

/**
 * GLSL: noise + wind + shadows + the painterly lighting model. Prefix of every fragment shader.
 *
 *  - shStatic / shNear / shHero   soft shadows from the static, near and hero shadow maps
 *  - cloudSh                     drifting cloud shadows far from the plane
 *  - tone3 / paint               three-tone lighting: sun colour on lit faces, a darker shade and a fill term
 *  - skyGrad                     sky colour for a direction (also used for reflections)
 *  - air                         aerial perspective: distance haze that turns into sky colour
 *  - brush                       brush-stroke texture lookup
 */
export const GLSL_LIGHTING =
  GLSL_NOISE +
  GLSL_WIND +
  `
uniform highp sampler2DShadow uSM0,uSM1,uSM2;uniform mat4 uM0,uM1,uM2;uniform float uShOn;
float shStatic(vec3 p,vec3 n){vec4 q=uM2*vec4(p+n*.7,1.);if(any(lessThan(q.xyz,vec3(.002)))||any(greaterThan(q.xyz,vec3(.998))))return 1.;vec2 R=vec2(1.7/4096.);float s=0.;${shadowTaps('uSM2', 4, '.0006')}return s*.25;}
float shNear(vec3 p,vec3 n,float far){vec4 q=uM1*vec4(p+n*.16,1.);vec2 e=abs(q.xy-.5);float m=max(e.x,e.y);if(m>.495||q.z>.999||q.z<0.)return far;vec2 R=vec2(1.9/2048.);float s=0.;${shadowTaps('uSM1', 8, '.0007')}return mix(s*.125,far,smoothstep(.43,.495,m));}
float shHero(vec3 p){vec4 q=uM0*vec4(p,1.);vec2 e=abs(q.xy-.5);if(max(e.x,e.y)>.49||q.z>.999||q.z<0.)return 1.;vec2 R=vec2(2.4/1024.);float s=0.;${shadowTaps('uSM0', 8, '.0030')}return s*.125;}
// shadows of the clouds wander over the far parts of the valley
float cloudSh(vec3 p){float n=textureLod(tN,p.xz*.00062+vec2(uTime*.0011,uTime*.0004),0.).r+.13*exp(-dot(p.xz-vec2(40.,-90.),p.xz-vec2(40.,-90.))/52000.);return mix(1.,.22+.78*smoothstep(.37,.47,n),smoothstep(130.,330.,distance(p.xz,uHero.xz)));}
float sunVis(vec3 p,vec3 n){if(uShOn<.5)return 1.;return shNear(p,n,shStatic(p,n)*cloudSh(p))*shHero(p);}
float sunVisFar(vec3 p,vec3 n){return uShOn<.5?1.:shStatic(p,n)*cloudSh(p);}
// three soft tones
float tone3(float x){return .58*smoothstep(-.10,.20,x)+.42*smoothstep(.34,.82,x);}
vec3 fillAt(vec3 n){return mix(uBounce,uFill,smoothstep(-.7,.7,n.y));}
vec3 paint(vec3 a,vec3 n,float vis,float ao){float l=tone3(dot(n,uSun))*vis;vec3 sh=mix(a,a*a*1.25,.30);return a*uSunCol*l+sh*fillAt(n)*ao*(1.-.18*l);}
vec3 skyGrad(vec3 d){float h=max(d.y,0.);vec2 k=normalize(vec2(d.x,d.z)+1e-5),g=normalize(uSun.xz);float a=dot(k,g)*.5+.5,m=max(dot(normalize(vec3(d.x,max(d.y,0.)*.8,d.z)),uSun),0.);
 vec3 c=mix(mix(vec3(.66,.76,.93),vec3(1.,.80,.56),a*a),vec3(.27,.56,.90),smoothstep(0.,.27,h));c=mix(c,vec3(.075,.28,.70),smoothstep(.16,.85,h));
 c=mix(c,vec3(1.,.78,.48),.50*pow(m,7.)*(1.-.5*h));c+=vec3(1.,.74,.38)*(.30*pow(m,36.)+.55*pow(m,260.));return c;}
// air: clear close by, blue-violet across the valley, sky colour at the mountains, gold toward the sun
vec3 air(vec3 c,vec3 p){vec3 v=p-uCam;float d=length(v);vec3 k=v/max(d,1e-3);float low=exp(-max(p.y+6.,0.)*.013),x=max(d-40.,0.);
 float f=1.-exp(-x*(.00030+.00044*low));float far=smoothstep(250.,1500.,d);float m=max(dot(normalize(vec3(k.x,.15,k.z)),normalize(vec3(uSun.x,.15,uSun.z))),0.);
 vec3 h=mix(vec3(.40,.60,.80),vec3(.60,.74,.96),far);h=mix(h,vec3(1.,.74,.42),.62*pow(m,3.5));return mix(c,h,f*.88);}
float brush(vec2 p){return texture(tBrush,p).r;}
`;

/** GLSL: `seen()` (soft-depth test against the scene depth) and `grade()` (highlight roll-off, gamma, contrast) for the overlay passes. */
export const GLSL_POST = `uniform sampler2D tSceneD;uniform vec2 uPxS;float seen(){return step(gl_FragCoord.z,texture(tSceneD,gl_FragCoord.xy*uPxS).r+1e-6);}
vec3 grade(vec3 c){float m=max(c.r,max(c.g,c.b));vec3 a=mix(c,.62+.38*(1.-exp(-(c-.62)/.38)),step(.62,c));c=a;float l=dot(c,vec3(.2126,.7152,.0722));c=mix(vec3(l),c,1.08);c=pow(max(c,0.),vec3(1./2.2));return mix(c,c*c*(3.-2.*c),.22);}
`;

/** Seeded random generator: `mulberry32(seed)` returns a function producing floats in [0, 1). */
export const mulberry32 = (i) => () => {
  i = (i + 1831565813) | 0;
  let t = Math.imul(i ^ (i >>> 15), 1 | i);
  return ((t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t), ((t ^ (t >>> 14)) >>> 0) / 4294967296);
};

/** clamp(x, min = 0, max = 1). */
export const clamp = (i, t = 0, e = 1) => Math.min(e, Math.max(t, i));

/** lerp(a, b, t). */
export const lerp = (i, t, e) => i + (t - i) * e;

/** GLSL-style smoothstep(edge0, edge1, x); also works with edge0 > edge1 (a falling ramp). */
export const smoothstep = (i, t, e) => {
  let n = clamp((e - i) / (t - i));
  return n * n * (3 - 2 * n);
};

/** 65536 seeded random values backing valueNoise2D. */
const NOISE_TABLE = new Float32Array(65536);

{
  let i = mulberry32(77);
  for (let t = 0; t < 65536; t++) NOISE_TABLE[t] = i();
}

/** Smooth 2D value noise, range 0..1. */
export const valueNoise2D = (i, t) => {
  let e = Math.floor(i),
    n = Math.floor(t),
    s = i - e,
    r = t - n;
  ((s = s * s * (3 - 2 * s)), (r = r * r * (3 - 2 * r)));
  let o = (a, c) => NOISE_TABLE[(a & 255) | ((c & 255) << 8)];
  return lerp(lerp(o(e, n), o(e + 1, n), s), lerp(o(e, n + 1), o(e + 1, n + 1), s), r);
};

/** Fractal sum of valueNoise2D (4 octaves by default), range about 0..1. */
export const fbm2D = (i, t, e = 4) => {
  let n = 0.5,
    s = 0;
  for (let r = 0; r < e; r++) {
    s += n * valueNoise2D(i, t);
    let o = i * 1.6 + t * 1.2 + 7.3;
    ((t = t * 1.6 - i * 1.2 + 3.1), (i = o), (n *= 0.5));
  }
  return s;
};

/** One oversized triangle that covers the viewport. */
const fullscreenTriangle = new THREE.BufferGeometry();

fullscreenTriangle.setAttribute(
  'position',
  new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3),
);

/** Camera the fullscreen passes are drawn with. */
const fullscreenCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

/**
 * A fullscreen fragment shader with its uniforms, drawn into a render target.
 * @param fragmentShader GLSL body (gets a `vUv` varying)
 * @param uniforms       uniform table
 * @param options        extra ShaderMaterial options
 */
export const FullscreenPass = class {
  constructor(t, e = {}, n = {}) {
    ((this.mat = new THREE.ShaderMaterial({
      uniforms: e,
      fragmentShader: `varying vec2 vUv;
${t}`,
      vertexShader:
        'varying vec2 vUv;void main(){vUv=position.xy*0.5+0.5;gl_Position=vec4(position.xy,0.0,1.0);}',
      depthTest: !1,
      depthWrite: !1,
      ...n,
    })),
      (this.u = this.mat.uniforms),
      (this.scene = new THREE.Scene()));
    let s = new THREE.Mesh(fullscreenTriangle, this.mat);
    ((s.frustumCulled = !1), this.scene.add(s));
  }
  render(t, e) {
    let n = t.getRenderTarget(),
      s = t.autoClear;
    ((t.autoClear = !1),
      t.setRenderTarget(e),
      t.render(this.scene, fullscreenCamera),
      t.setRenderTarget(n),
      (t.autoClear = s));
  }
};

/** Half-float RGBA render target without depth: the default for post-processing buffers. */
export function makeRenderTarget(i, t, e = {}) {
  return new THREE.WebGLRenderTarget(i, t, {
    type: THREE.HalfFloatType,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    depthBuffer: !1,
    ...e,
  });
}

/**
 * Renders a fragment shader into a texture.
 * @param renderer WebGLRenderer
 * @param size     default width and height
 * @param fragment GLSL body
 * @param options  { type, uniforms, srgb, w, h, aniso, wrap }
 */
function renderShaderToTexture(
  i,
  t,
  e,
  {
    type: n = THREE.UnsignedByteType,
    uniforms: s = {},
    srgb: r = !1,
    w: o = t,
    h: a = t,
    aniso: c = 8,
    wrap: l = THREE.RepeatWrapping,
  } = {},
) {
  let h = new THREE.WebGLRenderTarget(o, a, {
    type: n,
    minFilter: THREE.LinearMipmapLinearFilter,
    magFilter: THREE.LinearFilter,
    generateMipmaps: !0,
    depthBuffer: !1,
    wrapS: l,
    wrapT: l,
    anisotropy: c,
  });
  return (
    r && (h.texture.colorSpace = THREE.SRGBColorSpace),
    new FullscreenPass(e, s).render(i, h),
    h.texture
  );
}

/** Creates a canvas and its 2D context: (width, height = width). */
export const makeCanvas = (i, t = i) => {
  let e = document.createElement('canvas');
  return ((e.width = i), (e.height = t), [e, e.getContext('2d', { willReadFrequently: !0 })]);
};

/** Wraps a canvas in a mip-mapped texture: (canvas, { srgb, repeat, aniso }). */
export function canvasTexture(i, { srgb: t = !1, repeat: e = !1, aniso: n = 8 } = {}) {
  let s = new THREE.CanvasTexture(i);
  return (
    (s.colorSpace = t ? THREE.SRGBColorSpace : THREE.NoColorSpace),
    (s.wrapS = s.wrapT = e ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping),
    (s.anisotropy = n),
    (s.generateMipmaps = !0),
    (s.minFilter = THREE.LinearMipmapLinearFilter),
    s
  );
}

/** Generates the shared noise texture (tN) and the brush-stroke texture (tBrush). Call once, before any material is compiled. */
export function initNoiseAndBrushTextures(i) {
  sharedUniforms.tN.value = renderShaderToTexture(
    i,
    512,
    `
    vec2 h(vec2 p,float n){p=mod(p,n);vec3 q=fract(p.xyx*vec3(.1031,.1030,.0973));q+=dot(q,q.yzx+33.33);return fract((q.xx+q.yz)*q.zy);}
    float vn(vec2 p,float n){vec2 i=floor(p),f=p-i;f=f*f*(3.-2.*f);return mix(mix(h(i,n).x,h(i+vec2(1,0),n).x,f.x),mix(h(i+vec2(0,1),n).x,h(i+vec2(1,1),n).x,f.x),f.y);}
    float fb(vec2 u,float n,int o){float a=.5,s=0.,w=0.;for(int i=0;i<o;i++){s+=a*vn(u*n,n);w+=a;a*=.5;n*=2.;u+=.137;}return s/w;}
    float cell(vec2 u,float n){vec2 p=u*n,i=floor(p);float d=9.;for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){vec2 g=vec2(x,y);d=min(d,length(i+g+h(i+g,n)-p));}return d;}
    void main(){float a=fb(vUv,4.,5),b=fb(vUv+.31,16.,4),r=0.,w=.5,n=6.;vec2 u=vUv+.05*vec2(fb(vUv,8.,2),fb(vUv+.5,8.,2));for(int i=0;i<4;i++){float v=1.-abs(vn(u*n,n)*2.-1.);r+=w*v*v;w*=.5;n*=2.;}
      gl_FragColor=vec4(a,b,r,cell(vUv,24.));}`,
  );
  let t = 1024,
    [e, n] = makeCanvas(t),
    s = mulberry32(5),
    r = n.createImageData(t, t),
    o = (u) => (
      (n.globalAlpha = 1),
      (n.fillStyle = '#808080'),
      n.fillRect(0, 0, t, t),
      u(),
      n.getImageData(0, 0, t, t).data
    ),
    a = (u, d, f, g) => {
      for (let v = 0; v < u; v++) {
        let m = s() * t,
          p = s() * t,
          x = d * (0.5 + s()),
          _ = f * (0.5 + s()),
          y = (s() - 0.5) * 0.9,
          S = Math.round(255 * Math.min(1, Math.max(0, 0.5 + (s() - 0.5) * 1.1)));
        ((n.globalAlpha = g * (0.5 + 0.5 * s())), (n.fillStyle = `rgb(${S},${S},${S})`));
        for (let E of [-t, 0, t])
          for (let w of [-t, 0, t])
            m + E < -x ||
              m + E > t + x ||
              p + w < -x ||
              p + w > t + x ||
              (n.save(),
              n.translate(m + E, p + w),
              n.rotate(y),
              n.beginPath(),
              n.moveTo(-x, 0),
              n.quadraticCurveTo(-x * 0.6, -_, x * 0.3, -_ * 0.8),
              n.quadraticCurveTo(x * 1.1, -_ * 0.2, x, _ * 0.15),
              n.quadraticCurveTo(x * 0.2, _, -x, 0),
              n.fill(),
              n.restore());
      }
    },
    c = o(() => {
      (a(700, 70, 16, 0.5), a(5200, 26, 6, 0.55));
    }),
    l = o(() => {
      (a(900, 130, 34, 0.6), a(500, 60, 14, 0.3));
    }),
    h = o(() => {
      for (let u = 0; u < 2600; u++) {
        n.globalAlpha = 1;
        let d = Math.round(130 + s() * 125);
        ((n.fillStyle = `rgb(${d},${d},${d})`),
          n.beginPath(),
          n.arc(s() * t, s() * t, 1.5 + s() * 3.5, 0, 7),
          n.fill());
      }
    });
  for (let u = 0; u < t * t * 4; u += 4)
    ((r.data[u] = c[u]), (r.data[u + 1] = l[u]), (r.data[u + 2] = h[u]), (r.data[u + 3] = 255));
  (n.putImageData(r, 0, 0), (sharedUniforms.tBrush.value = canvasTexture(e, { repeat: !0 })));
}

/**
 * Paints the 4 x 2 leaf atlas used by trees, grass and rice shoots (one 512 px cell each):
 *   row 0: 0 broad leaf (oak, elm, bush) · 1 cherry blossom · 2 pine needles · 3 bamboo / long leaves
 *   row 1: 4 willow fronds · 5 maple clusters · 6 azalea flowers · 7 grass blades
 * Channel a is coverage; r is the shade ramp, g the hue shift, b a blossom / vein mask.
 */
export function makeLeafAtlas() {
  let [t, e] = makeCanvas(2048, 1024),
    n = mulberry32(31);
  e.clearRect(0, 0, 512 * 4, 512 * 2);
  let s = (f, g = 0.5, v = 0) =>
      `rgb(${Math.round(255 * Math.min(1, Math.max(0, f)))},${Math.round(255 * g)},${Math.round(255 * v)})`,
    r = (f, g) => {
      (e.save(),
        e.translate(((f % 4) + 0.5) * 512, ((f >> 2) + 0.5) * 512),
        e.beginPath(),
        e.rect(-512 / 2 + 3, -512 / 2 + 3, 506, 506),
        e.clip(),
        g(),
        e.restore());
    },
    o = (f, g, v, m, p, x, _) => {
      (e.save(),
        e.translate(f, g),
        e.rotate(v),
        (e.fillStyle = s(x, _)),
        e.beginPath(),
        e.moveTo(0, 0),
        e.bezierCurveTo(m * 0.25, -p, m * 0.75, -p * 0.8, m, 0),
        e.bezierCurveTo(m * 0.75, p * 0.8, m * 0.25, p, 0, 0),
        e.fill(),
        (e.fillStyle = s(x + 0.13, _)),
        e.beginPath(),
        e.moveTo(m * 0.05, 0),
        e.bezierCurveTo(m * 0.3, -p * 0.9, m * 0.7, -p * 0.7, m * 0.97, 0),
        e.closePath(),
        e.fill(),
        e.restore());
    },
    a = (f, g, v = 0.16) => {
      ((e.strokeStyle = s(v, 0.5, 1)), (e.lineCap = 'round'));
      for (let m = 0; m < f; m++) {
        let p = n() * 6.28,
          x = g * (0.6 + 0.4 * n());
        ((e.lineWidth = 5 + n() * 4),
          e.beginPath(),
          e.moveTo(0, 0),
          e.quadraticCurveTo(
            Math.cos(p + 0.4) * x * 0.5,
            Math.sin(p + 0.4) * x * 0.5,
            Math.cos(p) * x,
            Math.sin(p) * x,
          ),
          e.stroke());
      }
    },
    c = (f) => {
      let g = n() * 6.28,
        v = f * Math.sqrt(n());
      return [Math.cos(g) * v, Math.sin(g) * v];
    };
  r(0, () => {
    a(4, 190);
    for (let f = 0; f < 46; f++) {
      let g = f / 46,
        [v, m] = c(178 * (1 - 0.35 * g)),
        p = Math.atan2(m, v) + (n() - 0.5) * 1.8;
      o(
        v - Math.cos(p) * 30,
        m - Math.sin(p) * 30,
        p,
        66 + n() * 34,
        22 + n() * 10,
        0.28 + 0.5 * g + n() * 0.14,
        0.35 + 0.3 * n(),
      );
    }
  });
  let l = (f, g, v, m) => {
    let p = n() * 6.28,
      x = 0.65 + 0.35 * n(),
      _ = n() * 3;
    (e.save(), e.translate(f, g), e.rotate(_), e.scale(1, x));
    for (let y = 0; y < 5; y++) {
      let S = p + y * 1.2566;
      ((e.fillStyle = s(m - 0.06 + 0.12 * n(), 0.35 + 0.3 * n(), 0.5)),
        e.beginPath(),
        e.ellipse(Math.cos(S) * v * 0.55, Math.sin(S) * v * 0.55, v * 0.52, v * 0.4, S, 0, 7),
        e.fill());
    }
    ((e.fillStyle = s(m - 0.34, 0.9, 0.5)), e.beginPath(), e.arc(0, 0, v * 0.2, 0, 7), e.fill(), e.restore());
  };
  (r(1, () => {
    a(6, 215);
    for (let f = 0; f < 54; f++) {
      let g = f / 54,
        [v, m] = c(200 * (1 - 0.3 * g));
      l(v, m, 30 + n() * 16, 0.42 + 0.46 * g + n() * 0.08);
    }
    for (let f = 0; f < 4; f++) {
      let [g, v] = c(190);
      o(g, v, n() * 6, 40, 11, 0.3, 0.05);
    }
  }),
    r(2, () => {
      for (let f = 0; f < 11; f++) {
        let [g, v] = c(150),
          m = 0.25 + (0.5 * f) / 11;
        for (let p = 0; p < 46; p++) {
          let x = n() * 6.28,
            _ = 50 + n() * 52;
          ((e.strokeStyle = s(m + n() * 0.25, 0.3 + n() * 0.4)),
            (e.lineWidth = 3.4 + n() * 2.5),
            (e.lineCap = 'round'),
            e.beginPath(),
            e.moveTo(g, v),
            e.lineTo(g + Math.cos(x) * _, v + Math.sin(x) * _),
            e.stroke());
        }
      }
    }),
    r(3, () => {
      ((e.strokeStyle = s(0.45, 0.5, 0)), (e.lineWidth = 5));
      for (let f = 0; f < 5; f++)
        (e.beginPath(), e.moveTo(0, -40), e.lineTo((n() - 0.5) * 340, 130 * n()), e.stroke());
      for (let f = 0; f < 44; f++) {
        let [g, v] = c(150),
          m = 1.57 + (n() - 0.5) * 2.4;
        o(g, v - 40, m, 100 + n() * 60, 12 + n() * 5, 0.3 + (0.55 * f) / 44, 0.35 + 0.3 * n());
      }
    }),
    r(4, () => {
      for (let f = 0; f < 11; f++) {
        let g = -190 + f * 38,
          v = 400 + n() * 60;
        for (let m = 0; m < 22; m++) {
          let p = m / 22,
            x = -250 + p * v,
            _ = g + Math.sin(p * 4 + f) * 10;
          o(
            _,
            x,
            1.57 + (m % 2 ? 0.5 : -0.5) + (n() - 0.5) * 0.4,
            42 + n() * 14,
            8 + n() * 3,
            0.35 + 0.45 * n() * (1 - 0.3 * p) + 0.1 * p,
            0.35 + 0.3 * n(),
          );
        }
      }
    }),
    r(5, () => {
      a(4, 180);
      for (let f = 0; f < 34; f++) {
        let g = f / 34,
          [v, m] = c(170 * (1 - 0.25 * g)),
          p = n() * 6.28,
          x = 42 + n() * 20,
          _ = 0.32 + 0.48 * g + n() * 0.1,
          y = 0.2 + 0.6 * n();
        for (let S = -2; S <= 2; S++) o(v, m, p + S * 0.62, x * (1.15 - 0.16 * Math.abs(S)), x * 0.23, _, y);
      }
    }),
    r(6, () => {
      for (let f = 0; f < 26; f++) {
        let g = (n() - 0.5) * 380,
          v = -190 + n() * 260;
        ((e.strokeStyle = s(0.35, 0.5, 0)),
          (e.lineWidth = 5),
          e.beginPath(),
          e.moveTo(g * 0.6, 250),
          e.quadraticCurveTo(g * 0.7, 120, g, v),
          e.stroke(),
          l(g, v, 26 + n() * 14, 0.55 + 0.4 * n()));
      }
      for (let f = 0; f < 20; f++)
        o((n() - 0.5) * 260, 250, -1.57 + (n() - 0.5) * 1.1, 150 + n() * 90, 12, 0.3 + 0.4 * n(), 0.5);
    }),
    r(7, () => {
      for (let f = 0; f < 58; f++) {
        let g = (n() - 0.5) * 400,
          v = 250 + n() * 220,
          m = (n() - 0.5) * 190,
          p = 0.3 + (0.5 * f) / 58;
        ((e.fillStyle = s(p, 0.3 + 0.4 * n())),
          e.beginPath(),
          e.moveTo(g - 9, 256),
          e.quadraticCurveTo(g + m * 0.2 - 5, 256 - v * 0.6, g + m, 256 - v),
          e.quadraticCurveTo(g + m * 0.2 + 9, 256 - v * 0.55, g + 10, 256),
          e.fill());
      }
    }));
  let h = e.getImageData(0, 0, 512 * 4, 512 * 2),
    u = h.data;
  for (let f = 0; f < u.length; f += 4)
    u[f + 3] < 8 &&
      ((u[f] = 120),
      (u[f + 1] = 128),
      (u[f + 2] =
        (f >> 2) % (512 * 4) >= 512 && (f >> 2) % (512 * 4) < 2 * 512 && f >> 2 < 512 * 4 * 512 ? 128 : 0));
  let d = new THREE.DataTexture(new Uint8Array(u.buffer), 512 * 4, 512 * 2, THREE.RGBAFormat);
  return (
    (d.minFilter = THREE.LinearMipmapLinearFilter),
    (d.magFilter = THREE.LinearFilter),
    (d.generateMipmaps = !0),
    (d.anisotropy = 4),
    (d.needsUpdate = !0),
    d
  );
}

/** GLSL: reconstructs view-space position from the depth buffer (needs uInvP, the inverse projection). */
const GLSL_VIEW_POS =
  'uniform highp sampler2D tDepth;uniform mat4 uInvP;vec3 vp(vec2 u,float d){vec4 c=uInvP*vec4(vec3(u,d)*2.0-1.0,1.0);return c.xyz/c.w;}vec3 vpos(vec2 u){return vp(u,textureLod(tDepth,u,0.0).r);}';

/** GLSL: interleaved gradient noise, a cheap per-pixel dither. */
const GLSL_IGN = 'float ign(vec2 p){return fract(52.9829*fract(dot(p,vec2(0.06711,0.00584))));}';

/** Screen-space ambient occlusion from the depth buffer (half resolution, depth-aware blur). `render(depthTexture, camera)` returns the AO texture. */
const SsaoPass = class {
  constructor(t) {
    ((this.r = t),
      (this.u = {
        tDepth: { value: null },
        uInvP: { value: new THREE.Matrix4() },
        uPx: { value: new THREE.Vector2() },
        uK: { value: 1 },
      }),
      (this.p = new FullscreenPass(
        `${GLSL_VIEW_POS}${GLSL_IGN}uniform vec2 uPx;uniform float uK;void main(){float d=textureLod(tDepth,vUv,0.0).r;if(d>0.99999){gl_FragColor=vec4(1.0,1e4,0.0,1.0);return;}vec3 p=vp(vUv,d);
      vec3 a=vpos(vUv+vec2(uPx.x,0.0))-p,b=p-vpos(vUv-vec2(uPx.x,0.0)),c=vpos(vUv+vec2(0.0,uPx.y))-p,e=p-vpos(vUv-vec2(0.0,uPx.y));vec3 n=normalize(cross(abs(a.z)<abs(b.z)?a:b,abs(c.z)<abs(e.z)?c:e));
      float z=-p.z,R=mix(0.5,3.6,smoothstep(8.0,70.0,z)),s=clamp(R*uK/z,0.004,0.13),ph=ign(gl_FragCoord.xy)*6.283,o=0.0;vec2 asp=vec2(uPx.x/uPx.y,1.0);
      for(int i=0;i<10;i++){float t=(float(i)+0.5)/10.0,g=ph+float(i)*2.399;vec3 q=vpos(vUv+vec2(cos(g),sin(g))*asp*s*sqrt(t))-p;float l2=dot(q,q);o+=max(0.0,dot(q,n)-0.0016*z-0.015)/(l2+0.03*R)*max(0.0,1.0-l2/(R*R));}
      gl_FragColor=vec4(clamp(1.0-o*R*0.26,0.0,1.0),z,0.0,1.0);}`,
        this.u,
      )),
      (this.b = new FullscreenPass(
        'uniform sampler2D tA;uniform vec2 uPx;void main(){vec2 c=textureLod(tA,vUv,0.0).rg;float s=0.0,w=0.0;for(int y=-2;y<=2;y++)for(int x=-2;x<=2;x++){vec2 q=textureLod(tA,vUv+vec2(x,y)*uPx,0.0).rg;float k=exp(-abs(q.g-c.g)/(0.02*c.g+0.05))*exp(-0.22*float(x*x+y*y));s+=q.r*k;w+=k;}gl_FragColor=vec4(s/w,c.g,0.0,1.0);}',
        { tA: { value: null }, uPx: this.u.uPx },
      )));
  }
  size(t, e) {
    (this.a?.dispose(),
      this.o?.dispose(),
      (this.a = makeRenderTarget(t >> 1, e >> 1)),
      (this.o = makeRenderTarget(t >> 1, e >> 1)),
      this.u.uPx.value.set(2 / t, 2 / e));
  }
  render(t, e) {
    return (
      (this.u.tDepth.value = t),
      this.u.uInvP.value.copy(e.projectionMatrixInverse),
      (this.u.uK.value = e.projectionMatrix.elements[5] * 0.5),
      this.p.render(this.r, this.a),
      (this.b.u.tA.value = this.a.texture),
      this.b.render(this.r, this.o),
      this.o.texture
    );
  }
};

/** Volumetric light shafts: marches each view ray through the shadow maps toward the sun (quarter resolution, blurred). */
const LightShaftPass = class {
  constructor(t) {
    ((this.r = t),
      (this.u = {
        ...sharedUniforms,
        tDepth: { value: null },
        uInvP: { value: new THREE.Matrix4() },
        uCamW: { value: new THREE.Matrix4() },
      }),
      (this.p = new FullscreenPass(
        `${GLSL_LIGHTING}${GLSL_VIEW_POS}${GLSL_IGN}uniform mat4 uCamW;
      float v1(vec3 p){vec4 a=uM1*vec4(p,1.),b=uM2*vec4(p,1.);vec2 e=abs(a.xy-.5);float r=1.;if(max(e.x,e.y)<.49&&a.z<.999&&a.z>0.)r=texture(uSM1,vec3(a.xy,a.z-.0006));else if(all(greaterThan(b.xyz,vec3(.002)))&&all(lessThan(b.xyz,vec3(.998))))r=texture(uSM2,vec3(b.xy,b.z-.0006));return r;}
      void main(){vec3 v=vpos(vUv),w=(uCamW*vec4(v,1.0)).xyz,D=w-uCam;float L=length(D);D/=L;L=min(L,260.0);float j=ign(gl_FragCoord.xy),s=0.0;const int N=18;
      for(int i=0;i<N;i++){float f=(float(i)+j)/float(N),t=L*f*f;vec3 p=uCam+D*t;s+=v1(p)*exp(-max(p.y,0.0)*0.010)*(2.0*f)*L/float(N);}
      float m=dot(D,uSun),hg=0.36/pow(1.36-1.2*m,1.5);gl_FragColor=vec4(vec3(1.0,0.84,0.56)*s*(hg*0.00092+.00003),1.0);}`,
        this.u,
      )),
      (this.b = new FullscreenPass(
        'uniform sampler2D tA;uniform vec2 uPx;void main(){vec3 s=vec3(0.0);float w=0.0;for(int y=-2;y<=2;y++)for(int x=-2;x<=2;x++){float k=exp(-0.18*float(x*x+y*y));s+=texture2D(tA,vUv+vec2(x,y)*uPx*1.2).rgb*k;w+=k;}gl_FragColor=vec4(s/w,1.0);}',
        { tA: { value: null }, uPx: { value: new THREE.Vector2() } },
      )));
  }
  size(t, e) {
    (this.a?.dispose(),
      this.o?.dispose(),
      (this.a = makeRenderTarget(t >> 2, e >> 2)),
      (this.o = makeRenderTarget(t >> 2, e >> 2)),
      this.b.u.uPx.value.set(4 / t, 4 / e));
  }
  render(t, e) {
    return (
      (this.u.tDepth.value = t),
      this.u.uInvP.value.copy(e.projectionMatrixInverse),
      this.u.uCamW.value.copy(e.matrixWorld),
      this.p.render(this.r, this.a),
      (this.b.u.tA.value = this.a.texture),
      this.b.render(this.r, this.o),
      this.o.texture
    );
  }
};

/** Bloom: a six-level downsample / upsample chain with a soft threshold on the first level. */
const BloomPass = class {
  constructor(t) {
    ((this.r = t),
      (this.n = 6),
      (this.d = new FullscreenPass(
        `uniform sampler2D tA;uniform vec2 uPx;uniform float uFirst;vec3 s(float x,float y){vec3 c=texture2D(tA,vUv+vec2(x,y)*uPx).rgb;if(uFirst>0.5){c=min(c,vec3(12.0));float l=max(c.r,max(c.g,c.b));c*=smoothstep(0.95,2.2,l);}return c;}
      void main(){vec3 c=s(0.0,0.0)*0.125+(s(-1.0,-1.0)+s(1.0,-1.0)+s(-1.0,1.0)+s(1.0,1.0))*0.125+(s(-2.0,0.0)+s(2.0,0.0)+s(0.0,-2.0)+s(0.0,2.0))*0.0625+(s(-2.0,-2.0)+s(2.0,-2.0)+s(-2.0,2.0)+s(2.0,2.0))*0.03125;gl_FragColor=vec4(c,1.0);}`,
        { tA: { value: null }, uPx: { value: new THREE.Vector2() }, uFirst: { value: 0 } },
      )),
      (this.up = new FullscreenPass(
        'uniform sampler2D tA,tB;uniform vec2 uPx;uniform float uW;void main(){vec3 c=vec3(0.0);for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++)c+=texture2D(tB,vUv+vec2(x,y)*uPx).rgb*float((2-abs(x))*(2-abs(y)))/16.0;gl_FragColor=vec4(texture2D(tA,vUv).rgb+c*uW,1.0);}',
        {
          tA: { value: null },
          tB: { value: null },
          uPx: { value: new THREE.Vector2() },
          uW: { value: 0.85 },
        },
      )));
  }
  size(t, e) {
    for (let n of [...(this.D || []), ...(this.Up || [])]) n.dispose();
    ((this.D = []), (this.Up = []));
    for (let n = 0; n < this.n; n++) {
      let s = Math.max(2, t >> (n + 1)),
        r = Math.max(2, e >> (n + 1));
      (this.D.push(makeRenderTarget(s, r)), this.Up.push(makeRenderTarget(s, r)));
    }
  }
  render(t, e, n) {
    let s = t,
      r = e,
      o = n;
    this.D.forEach((a, c) => {
      ((this.d.u.tA.value = s),
        this.d.u.uPx.value.set(1 / r, 1 / o),
        (this.d.u.uFirst.value = c ? 0 : 1),
        this.d.render(this.r, a),
        (s = a.texture),
        (r = a.width),
        (o = a.height));
    });
    for (let a = this.n - 2; a >= 0; a--)
      ((this.up.u.tA.value = this.D[a].texture),
        (this.up.u.tB.value = s),
        this.up.u.uPx.value.set(1 / this.D[a + 1].width, 1 / this.D[a + 1].height),
        this.up.render(this.r, this.Up[a]),
        (s = this.Up[a].texture));
    return s;
  }
};

/**
 * The frame pipeline. `render(scene, camera, heroInverse, dt)`:
 *   1. scene -> HDR target (half float, 4x MSAA, depth texture)
 *   2. SSAO, light shafts and bloom from that target
 *   3. composite + grade (AO tint, shafts, bloom, exposure, vignette, soft clip, split toning)
 *   4. painterly filter (an 8-sector smoothing that keeps edges)
 *   5. motion blur by reprojecting the previous frame with the depth buffer (the plane and birds are spared)
 *   6. layer-6 overlay (particles, wing trails) on top
 *   7. final edge-aware sharpen + gamma to the canvas
 * `white` fades the frame to white (the loop point of the film), `blur` scales the motion blur,
 * `exposure` is a multiplier, and `cut()` drops the motion-blur history after a camera jump.
 */
export const PostPipeline = class {
  constructor(t) {
    ((this.r = t),
      (this.exposure = 1),
      (this.blur = 1),
      (this.white = 0),
      (this.first = !0),
      (this.ao = new SsaoPass(t)),
      (this.shafts = new LightShaftPass(t)),
      (this.bloom = new BloomPass(t)));
    let e = { value: new THREE.Vector2() };
    ((this.px = e),
      (this.comp = new FullscreenPass(
        `
      uniform sampler2D tSrc,tAO,tShaft,tBloom;uniform float uExp,uWhite;
      float sh(float x){return x<.62?x:.62+.38*(1.-exp(-(x-.62)/.38));}
      void main(){vec3 c=textureLod(tSrc,vUv,0.).rgb;float ao=texture2D(tAO,vUv).r;vec3 aoc=mix(vec3(.30,.26,.52),vec3(1.),ao);float l=dot(c,vec3(.3,.59,.11));c*=mix(aoc,vec3(1.),smoothstep(.9,2.,l)*.6);
        c+=texture2D(tShaft,vUv).rgb;c+=texture2D(tBloom,vUv).rgb*.060;c*=uExp;
        vec2 q=vUv-.5;c*=1.-.34*smoothstep(.18,.62,dot(q,q)*1.25);
        float m=max(c.r,max(c.g,c.b));vec3 a=vec3(sh(c.r),sh(c.g),sh(c.b)),b=c*(sh(m)/max(m,1e-4));c=mix(a,b,.45);
        l=dot(c,vec3(.2126,.7152,.0722));c=mix(vec3(l),c,1.10);c=mix(c,c*vec3(.93,.99,1.10),(1.-smoothstep(0.,.35,l))*.6);c=mix(c,c*vec3(1.035,1.0,.95),smoothstep(.35,.9,l)*.8);
        c=mix(c,vec3(1.,.97,.88),uWhite);c=pow(max(c,0.),vec3(1./2.2));c=mix(c,c*c*(3.-2.*c),.22);gl_FragColor=vec4(c,1.);}`,
        {
          tSrc: { value: null },
          tAO: { value: null },
          tShaft: { value: null },
          tBloom: { value: null },
          uExp: { value: 1 },
          uWhite: { value: 0 },
        },
      )));
    let n = '',
      s = 3;
    {
      let r = [];
      for (let o = -s; o <= s; o++)
        for (let a = -s; a <= s; a++) a * a + o * o <= s * s + 1 && r.push([a, o]);
      for (let [o, a] of r) {
        n += `{vec3 c=textureLod(tSrc,vUv+vec2(${o.toFixed(1)},${a.toFixed(1)})*s,0.).rgb;vec3 c2=c*c;`;
        let c = Math.atan2(a, o),
          l = Math.hypot(o, a),
          h = Math.exp(((-l * l) / (s * s)) * 1.1);
        for (let u = 0; u < 8; u++) {
          let d = Math.abs(Math.atan2(Math.sin(c - (u * Math.PI) / 4), Math.cos(c - (u * Math.PI) / 4))),
            f = l === 0 ? 0.125 : Math.max(0, 1 - d / 0.95) ** 1.5 * h;
          f > 0.02 && (n += `m${u}+=vec4(c,1.)*${f.toFixed(4)};v${u}+=c2*${f.toFixed(4)};`);
        }
        n += `}
`;
      }
    }
    ((this.paint = new FullscreenPass(
      `uniform sampler2D tSrc;uniform vec2 uPx;uniform float uAmt;
      void main(){vec2 s=uPx*uAmt;${[...Array(8).keys()].map((r) => `vec4 m${r}=vec4(0.);vec3 v${r}=vec3(0.);`).join('')}
      ${n}
      vec4 o=vec4(0.);vec3 mm,vv;float w;
      ${[...Array(8).keys()].map(
        (r) =>
          `mm=m${r}.rgb/m${r}.w;vv=abs(v${r}/m${r}.w-mm*mm);w=1./(1.+pow(900.*(vv.r+vv.g+vv.b),4.));w+=1e-6;o+=vec4(mm,1.)*w;`,
      ).join(`
`)}
      vec3 c=textureLod(tSrc,vUv,0.).rgb;gl_FragColor=vec4(mix(c,o.rgb/o.w,.86),1.);}`,
      { tSrc: { value: null }, uPx: e, uAmt: { value: 1 } },
    )),
      (this.mb = new FullscreenPass(
        `${GLSL_VIEW_POS}${GLSL_IGN}uniform sampler2D tSrc;uniform mat4 uCamW,uPrevVP,uHeroI;uniform float uK;uniform vec2 uPx;uniform sampler2D tH;uniform vec4 uHR;
      void main(){float d=textureLod(tDepth,vUv,0.).r;vec3 w=(uCamW*vec4(vp(vUv,d),1.)).xyz;vec4 p=uPrevVP*vec4(w,1.);vec2 v=vUv-(p.xy/p.w*.5+.5);if(p.w<=0.)v=vec2(0.);
        vec3 h=(uHeroI*vec4(w,1.)).xyz;float hero=1.-smoothstep(.85,1.1,length((h-vec3(0.,.55,0.))/vec3(3.3,2.7,3.6)));vec2 q=vUv-.5;float e=smoothstep(.05,.42,length(q*vec2(1.,.9)));
        float bird=step(225.,w.z)*step(w.z,400.)*step(textureLod(tH,(w.xz-uHR.xy)*uHR.zw,0.).r+2.8,w.y);v*=uK*(.25+.75*e)*(1.-hero)*(1.-.85*bird);float l=length(v/vec2(uPx.x/uPx.y,1.));v*=min(1.,.045/max(l,1e-5));vec3 c=vec3(0.);
        if(l<.0012)c=textureLod(tSrc,vUv,0.).rgb;else{float j=ign(gl_FragCoord.xy)-.5,W=0.;for(int i=0;i<11;i++){vec2 u=vUv+v*((float(i)+j)/10.-.5);float dd=textureLod(tDepth,u,0.).r;vec3 g=(uHeroI*vec4((uCamW*vec4(vp(u,dd),1.)).xyz,1.)).xyz;float k=length((g-vec3(0.,.55,0.))/vec3(3.2,2.6,3.5))<1.?.02:1.;c+=textureLod(tSrc,u,0.).rgb*k;W+=k;}c/=W;}
        gl_FragColor=vec4(c,1.);}`,
        {
          tH: sharedUniforms.tH,
          uHR: sharedUniforms.uHR,
          tSrc: { value: null },
          tDepth: { value: null },
          uInvP: { value: new THREE.Matrix4() },
          uCamW: { value: new THREE.Matrix4() },
          uPrevVP: { value: new THREE.Matrix4() },
          uHeroI: { value: new THREE.Matrix4() },
          uK: { value: 1 },
          uPx: e,
        },
      )),
      (this.final = new FullscreenPass(
        `uniform sampler2D tSrc;uniform vec2 uPx;float L(vec3 c){return dot(c,vec3(0.299,0.587,0.114));}
      void main(){vec3 m=texture2D(tSrc,vUv).rgb,A=texture2D(tSrc,vUv+vec2(-1,-1)*uPx).rgb,B=texture2D(tSrc,vUv+vec2(1,-1)*uPx).rgb,C=texture2D(tSrc,vUv+vec2(-1,1)*uPx).rgb,D=texture2D(tSrc,vUv+vec2(1,1)*uPx).rgb;
        float nw=L(A),ne=L(B),sw=L(C),se=L(D),c=L(m),lo=min(c,min(min(nw,ne),min(sw,se))),hi=max(c,max(max(nw,ne),max(sw,se)));vec3 o=m;
        if(hi-lo>max(0.05,hi*0.12)){vec2 d=vec2(-((nw+ne)-(sw+se)),(nw+sw)-(ne+se));float k=max((nw+ne+sw+se)*0.03125,0.0078125);d=clamp(d/(min(abs(d.x),abs(d.y))+k),-8.0,8.0)*uPx;
          vec3 a=0.5*(texture2D(tSrc,vUv-d/6.0).rgb+texture2D(tSrc,vUv+d/6.0).rgb),b=a*0.5+0.25*(texture2D(tSrc,vUv-d*0.5).rgb+texture2D(tSrc,vUv+d*0.5).rgb);float lb=L(b);o=(lb<lo||lb>hi)?a:b;}
        vec3 s=o-(A+B+C+D)*0.25;o+=clamp(s*0.35*(1.0-smoothstep(0.10,0.45,hi-lo)),-0.05,0.05);o+=(fract(sin(dot(gl_FragCoord.xy,vec2(12.9898,78.233)))*43758.5453)-.5)/255.;gl_FragColor=vec4(o,1.0);}`,
        { tSrc: { value: null }, uPx: e },
      )),
      (this.prev = new THREE.Matrix4()),
      (this.vp = new THREE.Matrix4()));
  }
  setSize(t, e) {
    for (let s of ['hdr', 'a', 'b']) this[s]?.dispose();
    this.hdr = makeRenderTarget(t, e, {
      samples: 4,
      depthBuffer: !0,
      depthTexture: new THREE.DepthTexture(t, e, THREE.FloatType),
    });
    let n = { type: THREE.UnsignedByteType };
    ((this.a = makeRenderTarget(t, e, n)),
      (this.b = makeRenderTarget(t, e, n)),
      this.px.value.set(1 / t, 1 / e),
      (this.paint.u.uAmt.value = Math.max(1, e / 1080)),
      (this.w = t),
      (this.h = e));
    for (let s of [this.ao, this.shafts, this.bloom]) s.size(t, e);
  }
  cut() {
    this.first = !0;
  }
  render(t, e, n, s) {
    let r = this.r,
      o = this.hdr.depthTexture;
    (r.setRenderTarget(this.hdr), r.clear(), r.render(t, e));
    let a = this.comp.u;
    ((a.tAO.value = this.ao.render(o, e)),
      (a.tShaft.value = this.shafts.render(o, e)),
      (a.tBloom.value = this.bloom.render(this.hdr.texture, this.w, this.h)),
      (a.tSrc.value = this.hdr.texture),
      (a.uExp.value = this.exposure),
      (a.uWhite.value = this.white),
      this.comp.render(r, this.a),
      (this.paint.u.tSrc.value = this.a.texture),
      this.paint.render(r, this.b));
    let c = this.mb.u;
    (this.vp.multiplyMatrices(e.projectionMatrix, e.matrixWorldInverse),
      this.first && (this.prev.copy(this.vp), (this.first = !1)),
      (c.tSrc.value = this.b.texture),
      (c.tDepth.value = o),
      c.uInvP.value.copy(e.projectionMatrixInverse),
      c.uCamW.value.copy(e.matrixWorld),
      c.uPrevVP.value.copy(this.prev),
      c.uHeroI.value.copy(n),
      (c.uK.value = this.blur * (s > 0 ? (0.8 * (1 / 60)) / Math.max(s, 1 / 240) : 0)),
      this.mb.render(r, this.a),
      this.prev.copy(this.vp),
      (sharedUniforms.tSceneD.value = o),
      sharedUniforms.uPxS.value.set(1 / this.w, 1 / this.h));
    let l = e.layers.mask;
    (e.layers.set(6),
      r.setRenderTarget(this.a),
      r.render(t, e),
      (e.layers.mask = l),
      (this.final.u.tSrc.value = this.a.texture),
      this.final.render(r, null),
      r.setRenderTarget(null));
  }
};

/** GPU and CPU frame timer (EXT_disjoint_timer_query_webgl2), enabled with `?perf`. */
export const GpuTimer = class {
  constructor(t) {
    ((this.gl = t),
      (this.x = t.getExtension('EXT_disjoint_timer_query_webgl2')),
      (this.q = []),
      (this.v = []),
      (this.cpu = []));
  }
  begin() {
    !this.x ||
      this.cur ||
      ((this.cur = this.gl.createQuery()),
      this.gl.beginQuery(this.x.TIME_ELAPSED_EXT, this.cur),
      (this.t = performance.now()));
  }
  end() {
    if (this.cur)
      for (
        this.cpu.push(performance.now() - this.t),
          this.gl.endQuery(this.x.TIME_ELAPSED_EXT),
          this.q.push(this.cur),
          this.cur = null;
        this.q.length && this.gl.getQueryParameter(this.q[0], this.gl.QUERY_RESULT_AVAILABLE);
      ) {
        let t = this.q.shift();
        (this.v.push(this.gl.getQueryParameter(t, this.gl.QUERY_RESULT) / 1e6), this.gl.deleteQuery(t));
      }
  }
  report() {
    let t = (n) => {
        let s = [...n].sort((r, o) => r - o);
        return s.length
          ? `median ${s[s.length >> 1].toFixed(1)} p95 ${s[Math.floor(s.length * 0.95)].toFixed(1)}`
          : 'n/a';
      },
      e = `gpu ms ${t(this.v)} | cpu ms ${t(this.cpu)} | ${this.v.length} frames`;
    return ((this.v = []), (this.cpu = []), e);
  }
};

/** Maps clip space [-1, 1] to texture space [0, 1] for the shadow lookups. */
const SHADOW_BIAS_MATRIX = new THREE.Matrix4().set(
  0.5,
  0,
  0,
  0.5,
  0,
  0.5,
  0,
  0.5,
  0,
  0,
  0.5,
  0.5,
  0,
  0,
  0,
  1,
);

/**
 * One orthographic shadow map rendered from the sun.
 * @param size  texture size in pixels (square)
 * @param half  half-width of the orthographic frustum, metres
 * @param depth far-plane distance; the camera sits at 62% of it along the sun direction
 * @param layer render layer to draw (5 hero, 3 near, 4 static)
 * @param key   0..2, selects the uSM / uM uniform slots
 * The frustum is snapped to whole texels so the shadows do not shimmer while it follows the plane.
 */
const ShadowMap = class {
  constructor(t, e, n, s, r) {
    let o = new THREE.DepthTexture(t, t, THREE.UnsignedIntType);
    ((o.compareFunction = THREE.LessEqualCompare),
      (o.minFilter = o.magFilter = THREE.LinearFilter),
      (this.rt = new THREE.WebGLRenderTarget(t, t, {
        depthTexture: o,
        depthBuffer: !0,
        stencilBuffer: !1,
        format: THREE.RedFormat,
        type: THREE.UnsignedByteType,
      })),
      (this.cam = new THREE.OrthographicCamera(-e, e, e, -e, 0, n)),
      this.cam.layers.set(s),
      (this.n = t),
      (this.half = e),
      (this.depth = n),
      (this.key = r),
      (this.X = new THREE.Vector3()),
      (this.Y = new THREE.Vector3()),
      (sharedUniforms[`uSM${r}`].value = o));
  }
  render(t, e, n) {
    let s = this.cam,
      r = this.depth * 0.62;
    (s.position.copy(n).addScaledVector(SUN_DIR, r), s.up.set(0, 1, 0), s.lookAt(n), s.updateMatrixWorld(!0));
    let o = (2 * this.half) / this.n;
    (this.X.setFromMatrixColumn(s.matrixWorld, 0), this.Y.setFromMatrixColumn(s.matrixWorld, 1));
    let a = s.position.dot(this.X),
      c = s.position.dot(this.Y);
    (s.position
      .addScaledVector(this.X, Math.round(a / o) * o - a)
      .addScaledVector(this.Y, Math.round(c / o) * o - c),
      s.updateMatrixWorld(!0),
      s.updateProjectionMatrix(),
      sharedUniforms[`uM${this.key}`].value
        .copy(SHADOW_BIAS_MATRIX)
        .multiply(s.projectionMatrix)
        .multiply(s.matrixWorldInverse));
    let l = t.getRenderTarget();
    (t.setRenderTarget(this.rt), t.clear(), t.render(e, s), t.setRenderTarget(l));
  }
};

/** The three shadow maps: `hero` (tight, around the plane), `near` (follows the plane) and `all` (the whole valley, rendered once by `bake`). */
export const ShadowSystem = class {
  constructor(t) {
    ((this.r = t),
      (this.hero = new ShadowMap(1024, 4.6, 30, 5, 0)),
      (this.near = new ShadowMap(2048, 78, 620, 3, 1)),
      (this.all = new ShadowMap(4096, 620, 1900, 4, 2)),
      (this.c = new THREE.Vector3()));
  }
  bake(t) {
    ((sharedUniforms.uShOn.value = 0),
      this.all.render(this.r, t, this.c.set(30, 20, 160)),
      (sharedUniforms.uShOn.value = 1));
  }
  render(t, e, n) {
    (this.hero.render(this.r, t, e),
      this.near.render(
        this.r,
        t,
        this.c
          .copy(e)
          .addScaledVector(n, 50)
          .setY(Math.max(6, e.y * 0.55)),
      ));
  }
};

/** Depth-only material for the shadow passes: (vertexShader, uniforms, fragmentShader, side). */
export const depthOnlyMaterial = (i, t, e = 'void main(){}', n = THREE.DoubleSide) =>
  new THREE.ShaderMaterial({ vertexShader: i, fragmentShader: e, uniforms: t, side: n, colorWrite: !1 });

/** new THREE.Vector3(x, y, z). */
export const v3 = (i, t, e) => new THREE.Vector3(i, t, e);

/** Scratch vectors for the builder. */
const tmpV1 = v3();

const tmpV2 = v3();

const tmpV3 = v3();

/** hex string -> linear RGB triple. */
const colorCache = new Map();

/** Normalises a colour argument: hex strings become cached linear RGB triples, arrays pass through. */
const resolveColor = (i) =>
  typeof i == 'string'
    ? (colorCache.has(i) || colorCache.set(i, colorOf(i).toArray()), colorCache.get(i))
    : i;

/**
 * Procedural modelling helper: accumulates vertices (position, normal, colour, material id, uv, ao)
 * under a transform stack and turns them into a BufferGeometry. Every model in the game is built
 * with these calls; README.md in this folder has the argument cheat-sheet.
 *
 * Fields: p positions · n normals · c colours (linear RGB) · m [material id, ao] · u uvs · i indices ·
 * M current transform · N its normal matrix · st the transform stack · ao global ao multiplier ·
 * aoY [baseY, height]: optional height ramp that darkens vertices toward the base.
 */
export const GeoBuilder = class {
  constructor() {
    ((this.p = []),
      (this.n = []),
      (this.c = []),
      (this.m = []),
      (this.u = []),
      (this.i = []),
      (this.M = new THREE.Matrix4()),
      (this.N = new THREE.Matrix3()),
      (this.st = []),
      (this.ao = 1),
      (this.aoY = null));
  }
  /** Multiply the transform by translate(x, y, z) · rotate(rx, ry, rz, 'YXZ') · scale(s or [sx, sy, sz]). */
  push(t = 0, e = 0, n = 0, s = 0, r = 0, o = 0, a = 1) {
    return (
      this.st.push(this.M.clone()),
      this.M.multiply(
        new THREE.Matrix4().compose(
          v3(t, e, n),
          new THREE.Quaternion().setFromEuler(new THREE.Euler(r, s, o, 'YXZ')),
          Array.isArray(a) ? v3(...a) : v3(a, a, a),
        ),
      ),
      this.N.getNormalMatrix(this.M),
      this
    );
  }
  /** Restore the transform saved by the last `push`. */
  pop() {
    return ((this.M = this.st.pop()), this.N.getNormalMatrix(this.M), this);
  }
  /** `push(...args)`, run `fn()`, `pop()`: a scoped transform. */
  in(t, e) {
    return (this.push(...t), e(), this.pop(), this);
  }
  /**
   * Add a vertex (transformed by the current matrix) and return its index.
   * @param pos    position
   * @param normal surface normal (transformed and normalised)
   * @param color  linear RGB triple
   * @param mat    material id, read by the shader (aM.x)
   * @param u, v   texture coordinates
   * @param ao     ambient occlusion multiplier (aM.y)
   */
  v(t, e, n, s, r = 0, o = 0, a = 1) {
    (tmpV1.copy(t).applyMatrix4(this.M), tmpV2.copy(e).applyMatrix3(this.N).normalize());
    let c = a * this.ao;
    if (this.aoY) {
      let l = Math.min(1, Math.max(0, (tmpV1.y - this.aoY[0]) / this.aoY[1]));
      c *= 0.55 + 0.45 * l;
    }
    return (
      this.p.push(tmpV1.x, tmpV1.y, tmpV1.z),
      this.n.push(tmpV2.x, tmpV2.y, tmpV2.z),
      this.c.push(n[0], n[1], n[2]),
      this.m.push(s, c),
      this.u.push(r, o),
      this.p.length / 3 - 1
    );
  }
  /** Add a triangle by vertex indices. */
  tri(t, e, n) {
    this.i.push(t, e, n);
  }
  /**
   * Flat quad a -> b -> c -> d (counter-clockwise seen from the front).
   * @param color,mat see `box`
   * @param uvs optional [u0, v0, u1, v1]; defaults to world-size coordinates (a -> b is u, a -> d is v)
   * @param ao  optional per-corner ambient occlusion
   */
  quad(t, e, n, s, r, o = 0, a = null, c = null) {
    r = resolveColor(r);
    let l = v3().crossVectors(tmpV3.subVectors(e, t), v3().subVectors(s, t)).normalize(),
      h = t.distanceTo(e),
      u = t.distanceTo(s),
      d = a || [0, 0, h, u],
      f = [
        [d[0], d[1]],
        [d[2], d[1]],
        [d[2], d[3]],
        [d[0], d[3]],
      ],
      g = [t, e, n, s].map((v, m) => this.v(v, l, r, o, f[m][0], f[m][1], c ? c[m] : 1));
    this.i.push(g[0], g[1], g[2], g[0], g[2], g[3]);
  }
  /**
   * Box with rounded edges.
   * @param w, h, d size along x, y, z
   * @param x, y, z centre of the BOTTOM face: the box grows upward by h
   * @param color   hex string or linear RGB triple
   * @param mat     material id
   * @param bevel   corner radius, clamped to 80% of the smallest half-size; below 0.012 the box is sharp
   * @param yaw     rotation about y, applied as a scoped transform
   */
  box(t, e, n, s, r, o, a, c = 1, l = 0.04, h = 0) {
    ((a = resolveColor(a)), h && (this.push(s, r, o, h), (s = r = o = 0)));
    let u = t / 2,
      d = e / 2,
      f = n / 2,
      g = r + d;
    l = Math.min(l, u * 0.8, d * 0.8, f * 0.8);
    let v = (m, p) => {
      let x = v3();
      x.setComponent(m, p);
      let _ = [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
      ];
      p < 0 != (m === 1) && _.reverse();
      let y = [u, d, f],
        S = [(m + 1) % 3, (m + 2) % 3];
      m === 1 && S.reverse();
      let E = _.map(([w, A]) => {
        let M = v3();
        return (
          M.setComponent(m, p * y[m]),
          M.setComponent(S[0], w * (y[S[0]] - l)),
          M.setComponent(S[1], A * (y[S[1]] - l)),
          (M.x += s),
          (M.y += g),
          (M.z += o),
          this.v(M, x, a, c, m === 0 ? M.z : M.x, m === 1 ? M.z : M.y)
        );
      });
      this.i.push(E[0], E[1], E[2], E[0], E[2], E[3]);
    };
    if (l < 0.012) {
      l = 0;
      for (let m = 0; m < 3; m++) (v(m, 1), v(m, -1));
    } else {
      for (let p = 0; p < 3; p++) (v(p, 1), v(p, -1));
      let m = [u, d, f];
      for (let p = 0; p < 3; p++) {
        let x = (p + 1) % 3,
          _ = (p + 2) % 3;
        for (let y of [1, -1])
          for (let S of [1, -1]) {
            let E = (b, C) => {
                let U = v3();
                return (
                  U.setComponent(p, b * (m[p] - l)),
                  U.setComponent(x, y * (m[x] - (C ? 0 : l))),
                  U.setComponent(_, S * (m[_] - (C ? l : 0))),
                  (U.x += s),
                  (U.y += g),
                  (U.z += o),
                  U
                );
              },
              w = v3();
            (w.setComponent(x, y), w.setComponent(_, S), w.normalize());
            let A = [E(-1, 1), E(1, 1), E(1, 0), E(-1, 0)];
            y * S < 0 && A.reverse();
            let M = A.map((b) => this.v(b, w, a, c, b.x + b.z, b.y));
            this.i.push(M[0], M[1], M[2], M[0], M[2], M[3]);
          }
      }
    }
    return (h && this.pop(), this);
  }
  /**
   * Cylinder or cone standing on (x, y, z).
   * @param rBottom, rTop radii at the base and at the top
   * @param height       height along +y
   * @param color, mat   see `box`
   * @param seg          radial segments
   * @param caps         bitmask: 1 = top cap, 2 = bottom cap
   * @param radiusScale  multiplies both radii
   */
  cyl(t, e, n, s, r, o, a, c = 1, l = 10, h = 3, u = 1) {
    a = resolveColor(a);
    let d = this.p.length / 3,
      f = (t - e) / Math.max(n, 1e-4),
      g = v3(),
      v = v3();
    for (let m = 0; m <= 1; m++)
      for (let p = 0; p <= l; p++) {
        let x = (p / l) * Math.PI * 2,
          _ = m ? e : t;
        (g.set(Math.cos(x), f, Math.sin(x)).normalize(),
          v.set(s + Math.cos(x) * _ * u, r + m * n, o + Math.sin(x) * _),
          this.v(v, g, a, c, x * Math.max(t, e), m * n));
      }
    for (let m = 0; m < l; m++) {
      let p = d + m,
        x = p + 1,
        _ = p + l + 1,
        y = _ + 1;
      this.i.push(p, _, x, x, _, y);
    }
    for (let m of [1, 2])
      if (h & m) {
        let p = m === 1,
          x = p ? e : t;
        if (x < 0.003) continue;
        g.set(0, p ? 1 : -1, 0);
        let _ = this.v(v.set(s, r + (p ? n : 0), o), g, a, c),
          y = [];
        for (let S = 0; S <= l; S++) {
          let E = (S / l) * Math.PI * 2;
          y.push(
            this.v(
              v.set(s + Math.cos(E) * x * u, r + (p ? n : 0), o + Math.sin(E) * x),
              g,
              a,
              c,
              Math.cos(E) * x,
              Math.sin(E) * x,
            ),
          );
        }
        for (let S = 0; S < l; S++) p ? this.i.push(_, y[S + 1], y[S]) : this.i.push(_, y[S], y[S + 1]);
      }
    return this;
  }
  /**
   * Round bar between two points (arrays or Vector3).
   * @param radius bar radius
   * @param color, mat see `box`
   * @param seg    radial segments
   * @param rTop   radius at the far end (defaults to `radius`)
   */
  bar(t, e, n, s, r = 1, o = 6, a = n) {
    ((t = Array.isArray(t) ? v3(...t) : t), (e = Array.isArray(e) ? v3(...e) : e));
    let c = v3().subVectors(e, t),
      l = c.length(),
      h = new THREE.Quaternion().setFromUnitVectors(v3(0, 1, 0), c.normalize()),
      u = new THREE.Euler().setFromQuaternion(h, 'YXZ');
    return (this.push(t.x, t.y, t.z, u.y, u.x, u.z), this.cyl(n, a, l, 0, 0, 0, s, r, o, 3), this.pop());
  }
  /**
   * Parametric surface: `fn(u, v)` returns a position for u, v in 0..1; normals come from finite differences.
   * @param segU, segV tessellation along u and v
   * @param color, mat see `box`
   * @param opts.flip  reverse the winding and the normal
   * @param opts.uv    (u, v, pos) => [s, t] texture coordinates
   * @param opts.ao    (u, v) => ambient occlusion
   * @param opts.close treat u as periodic when differentiating (closed shapes such as lathes)
   * @param opts.cf    (u, v) => colour, overriding `color` per vertex
   */
  surf(t, e, n, s, r = 0, { flip: o = !1, uv: a = null, ao: c = null, close: l = !1, cf: h = null } = {}) {
    s = resolveColor(s);
    let u = this.p.length / 3,
      d = 0.001,
      f = v3();
    for (let g = 0; g <= n; g++)
      for (let v = 0; v <= e; v++) {
        let m = v / e,
          p = g / n,
          x = t(m, p),
          _ = (M) => (l ? M - Math.floor(M) : M),
          y = l ? _(m - d) : Math.max(0, m - d),
          S = l ? _(m + d) : Math.min(1, m + d),
          E = v3().subVectors(t(S, p), t(y, p)),
          w = v3().subVectors(t(m, Math.min(1, p + d)), t(m, Math.max(0, p - d)));
        (f.crossVectors(E, w), f.lengthSq() < 1e-16 && f.set(0, 1, 0), f.normalize(), o && f.negate());
        let A = a ? a(m, p, x) : [m, p];
        this.v(x, f, h ? resolveColor(h(m, p)) : s, r, A[0], A[1], c ? c(m, p) : 1);
      }
    for (let g = 0; g < n; g++)
      for (let v = 0; v < e; v++) {
        let m = u + g * (e + 1) + v,
          p = m + 1,
          x = m + e + 1,
          _ = x + 1;
        o ? this.i.push(m, x, p, p, x, _) : this.i.push(m, p, x, p, _, x);
      }
    return this;
  }
  /**
   * Surface of revolution about the vertical axis through (x, y, z).
   * @param profile [[radius, height], ...] from bottom to top, linearly interpolated
   * @param color, mat see `box`
   * @param seg     radial segments
   * @param scale   multiplies the radius (elliptical sections)
   */
  lathe(t, e, n, s, r, o = 0, a = 14, c = 1) {
    return this.surf(
      (l, h) => {
        let u = h * (t.length - 1),
          d = Math.min(t.length - 2, Math.floor(u)),
          f = u - d,
          g = t[d][0] + (t[d + 1][0] - t[d][0]) * f,
          v = t[d][1] + (t[d + 1][1] - t[d][1]) * f,
          m = -l * Math.PI * 2;
        return v3(e + Math.cos(m) * g * c, n + v, s + Math.sin(m) * g);
      },
      a,
      (t.length - 1) * 2,
      r,
      o,
      { flip: !1, close: !0, uv: (l, h, u) => [l * 6, u.y] },
    );
  }
  /**
   * Ellipsoid centred at (x, y, z).
   * @param radius     base radius
   * @param color, mat see `box`
   * @param seg        segments around the equator (rings = seg / 2)
   * @param sy, sx, sz per-axis scale
   */
  ball(t, e, n, s, r, o = 0, a = 12, c = 1, l = 1, h = 1) {
    r = resolveColor(r);
    let u = this.p.length / 3,
      d = v3(),
      f = v3(),
      g = Math.max(4, a >> 1);
    for (let v = 0; v <= g; v++)
      for (let m = 0; m <= a; m++) {
        let p = (m / a) * 6.28319,
          x = (v / g) * Math.PI,
          _ = Math.sin(x);
        (d.set(Math.cos(p) * _, Math.cos(x), Math.sin(p) * _),
          f.set(e + d.x * t * l, n + d.y * t * c, s + d.z * t * h),
          d.set(d.x / l, d.y / c, d.z / h).normalize(),
          this.v(f, d, r, o, m / a, v / g));
      }
    for (let v = 0; v < g; v++)
      for (let m = 0; m < a; m++) {
        let p = u + v * (a + 1) + m,
          x = p + 1,
          _ = p + a + 1,
          y = _ + 1;
        this.i.push(p, x, _, x, y, _);
      }
    return this;
  }
  /**
   * Tube along a Catmull-Rom curve through `points` (arrays or Vector3).
   * @param radius number, or (t) => number for t in 0..1
   * @param color, mat see `box`
   * @param radial segments around the tube
   * @param steps  segments along it
   * @param closed loop the curve
   */
  tube(t, e, n, s = 1, r = 6, o = 24, a = !1) {
    let c = new THREE.CatmullRomCurve3(
        t.map((f) => (Array.isArray(f) ? v3(...f) : f)),
        a,
      ),
      l = c.computeFrenetFrames(o, a);
    n = resolveColor(n);
    let h = this.p.length / 3,
      u = v3(),
      d = v3();
    for (let f = 0; f <= o; f++) {
      let g = f / o,
        v = c.getPointAt(g),
        m = typeof e == 'function' ? e(g) : e;
      for (let p = 0; p <= r; p++) {
        let x = (p / r) * 6.28319;
        (d.copy(l.normals[f]).multiplyScalar(Math.cos(x)).addScaledVector(l.binormals[f], Math.sin(x)),
          this.v(u.copy(v).addScaledVector(d, m), d, n, s, p / r, g * c.getLength()));
      }
    }
    for (let f = 0; f < o; f++)
      for (let g = 0; g < r; g++) {
        let v = h + f * (r + 1) + g,
          m = v + 1,
          p = v + r + 1,
          x = p + 1;
        this.i.push(v, m, p, m, x, p);
      }
    return this;
  }
  /** Finish: returns a BufferGeometry with position, normal, color, aM ([material id, ao]) and uv. */
  geo() {
    let t = new THREE.BufferGeometry(),
      e = (n, s) => new THREE.BufferAttribute(new Float32Array(n), s);
    return (
      t.setAttribute('position', e(this.p, 3)),
      t.setAttribute('normal', e(this.n, 3)),
      t.setAttribute('color', e(this.c, 3)),
      t.setAttribute('aM', e(this.m, 2)),
      t.setAttribute('uv', e(this.u, 2)),
      t.setIndex(
        this.p.length / 3 > 65535
          ? new THREE.BufferAttribute(new Uint32Array(this.i), 1)
          : new THREE.BufferAttribute(new Uint16Array(this.i), 1),
      ),
      t.computeBoundingSphere(),
      t.computeBoundingBox(),
      t
    );
  }
};
