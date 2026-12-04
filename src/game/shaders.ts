import * as THREE from 'three';
import { TORII_GATES } from './spline';
import {
  groundHeightAt,
  lakeProfile,
  riceMask,
  riverNorthDist,
  roadClearance,
  upperRiverDist,
} from './terrain';
import type { ProceduralTextures } from './textures';

export interface SharedShaderUniforms {
  uTime: { value: number };
  uSunDir: { value: THREE.Vector3 };
  uSunCol: { value: THREE.Color };
  uFillCol: { value: THREE.Color };
  uBounceCol: { value: THREE.Color };
  uCam: { value: THREE.Vector3 };
  uHero: { value: THREE.Vector4 };
  uHeroF: { value: THREE.Vector4 };
  uSkim: { value: THREE.Vector4 };
  tN: { value: THREE.Texture };
  tBrush: { value: THREE.Texture };
  tH: { value: THREE.DataTexture };
  uHR: { value: THREE.Vector4 };
  uPosts: { value: THREE.Vector2[] };
}

export function createTerrainMaskTexture(size = 384): THREE.DataTexture {
  const minX = -900;
  const minZ = -900;
  const span = 1800;
  const data = new Uint8Array(size * size * 4);

  for (let iy = 0; iy < size; iy++) {
    const z = minZ + ((iy + 0.5) / size) * span;
    for (let ix = 0; ix < size; ix++) {
      const x = minX + ((ix + 0.5) / size) * span;
      const gy = groundHeightAt(x, z);
      const lake = lakeProfile(x, z);
      const rNorth = riverNorthDist(x, z) - 6.6;
      const rUpper = upperRiverDist(x, z) - 7.0;
      const shore = z < 232 ? Math.min(lake, rNorth) : rUpper;
      const rm = riceMask(x, z);
      const roadD = roadClearance(x, z);

      const idx = (iy * size + ix) * 4;
      // R: normalized ground height (-10 .. +150 -> 0..255)
      data[idx] = Math.max(0, Math.min(255, Math.round(((gy + 10) / 160) * 255)));
      // G: shoreline/water bank distance (-30 .. +30 -> 0..255, 128 = bank edge)
      data[idx + 1] = Math.max(0, Math.min(255, Math.round(((shore + 30) / 60) * 255)));
      // B: rice terrace mask (0..1)
      data[idx + 2] = Math.max(0, Math.min(255, Math.round(rm * 255)));
      // A: road clearance (-4 .. +20 -> 0..255)
      data[idx + 3] = Math.max(0, Math.min(255, Math.round(((roadD + 4) / 24) * 255)));
    }
  }

  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

export function createSharedShaderUniforms(textures: ProceduralTextures): SharedShaderUniforms {
  const posts: THREE.Vector2[] = [];
  for (const g of TORII_GATES) {
    const cos = Math.cos(g.yaw);
    const sin = Math.sin(g.yaw);
    for (const side of [-7.1, 7.1]) {
      posts.push(new THREE.Vector2(g.x + cos * side, g.z - sin * side));
    }
  }

  return {
    uTime: { value: 0 },
    uSunDir: { value: new THREE.Vector3(0.55, 0.36, -0.75).normalize() },
    uSunCol: { value: new THREE.Color(1.85, 1.18, 0.56) },
    uFillCol: { value: new THREE.Color(0.38, 0.44, 0.78) },
    uBounceCol: { value: new THREE.Color(0.34, 0.28, 0.22) },
    uCam: { value: new THREE.Vector3() },
    uHero: { value: new THREE.Vector4(0, 999, 0, 1) },
    uHeroF: { value: new THREE.Vector4(0, 0, -1, 0) },
    uSkim: { value: new THREE.Vector4(0, 0, 0, 0) },
    tN: { value: textures.noiseTex },
    tBrush: { value: textures.brushTex },
    tH: { value: createTerrainMaskTexture(384) },
    uHR: { value: new THREE.Vector4(-900, -900, 1 / 1800, 1 / 1800) },
    uPosts: { value: posts },
  };
}

export const GLSL_COMMON = /* glsl */ `
uniform float uTime;
uniform vec3 uSunDir;
uniform vec3 uSunCol;
uniform vec3 uFillCol;
uniform vec3 uBounceCol;
uniform vec3 uCam;
uniform vec4 uHero;
uniform vec4 uHeroF;
uniform vec4 uSkim;
uniform sampler2D tN;
uniform sampler2D tBrush;
uniform sampler2D tH;
uniform vec4 uHR;

float hash12(vec2 p) {
  vec3 q = fract(p.xyx * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}

float gustAt(vec2 p) {
  float n = textureLod(tN, p * 0.0017, 0.0).r * 7.0;
  return 0.5 + 0.5 * sin(dot(p, vec2(0.83, 0.55)) * 0.045 - uTime * 1.35 + n);
}

vec4 terrainInfo(vec2 p) {
  vec2 uv = clamp((p - uHR.xy) * uHR.zw, 0.002, 0.998);
  vec4 s = textureLod(tH, uv, 0.0);
  float gy = s.r * 160.0 - 10.0;
  float shore = s.g * 60.0 - 30.0;
  float roadD = s.a * 24.0 - 4.0;
  return vec4(gy, shore, s.b, roadD);
}

float tone3(float x) {
  return 0.58 * smoothstep(-0.10, 0.22, x) + 0.42 * smoothstep(0.32, 0.82, x);
}

vec3 paintLit(vec3 albedo, vec3 n, float vis, float ao) {
  float l = tone3(dot(n, uSunDir)) * vis;
  vec3 sh = mix(albedo, albedo * albedo * 1.22, 0.28);
  vec3 fill = mix(uBounceCol, uFillCol, smoothstep(-0.7, 0.7, n.y));
  return albedo * uSunCol * l + sh * fill * ao;
}

vec3 skyGrad(vec3 d) {
  float h = clamp(d.y, 0.0, 1.0);
  vec3 zenith = vec3(0.16, 0.43, 0.78);
  vec3 mid = vec3(0.42, 0.71, 0.92);
  vec3 horizon = vec3(0.84, 0.92, 0.89);
  vec3 sky = mix(horizon, mid, smoothstep(0.0, 0.22, h));
  sky = mix(sky, zenith, smoothstep(0.18, 0.72, h));
  float sunDot = max(dot(normalize(d), uSunDir), 0.0);
  sky += vec3(1.0, 0.72, 0.36) * pow(sunDot, 4.0) * 0.26 * (1.0 - smoothstep(0.0, 0.6, h));
  sky += vec3(1.0, 0.88, 0.66) * pow(sunDot, 90.0) * 0.75;
  sky += vec3(1.2, 1.15, 1.02) * smoothstep(0.9982, 0.9995, sunDot);
  return sky;
}

vec3 applyAir(vec3 col, vec3 worldPos) {
  vec3 d = worldPos - uCam;
  float dist = length(d);
  vec3 dir = d / max(dist, 0.001);
  float sunAmt = pow(max(dot(dir, uSunDir), 0.0), 4.0);
  vec3 mistCol = mix(vec3(0.62, 0.79, 0.88), vec3(0.98, 0.78, 0.56), sunAmt * 0.75);
  float distFog = 1.0 - exp(-dist * 0.00044);
  float valleyMist = smoothstep(55.0, 2.0, worldPos.y) * smoothstep(140.0, 620.0, dist) * 0.32;
  float f = clamp(distFog * 0.78 + valleyMist, 0.0, 0.88);
  return mix(col, mistCol, f);
}
`;

export function createSkyMaterial(shared: SharedShaderUniforms): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      uTime: shared.uTime,
      uSunDir: shared.uSunDir,
      uSunCol: shared.uSunCol,
      uFillCol: shared.uFillCol,
      uBounceCol: shared.uBounceCol,
      uCam: shared.uCam,
      uHero: shared.uHero,
      uHeroF: shared.uHeroF,
      uSkim: shared.uSkim,
      tN: shared.tN,
      tBrush: shared.tBrush,
      tH: shared.tH,
      uHR: shared.uHR,
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      ${GLSL_COMMON}
      varying vec3 vDir;

      void main() {
        vec3 d = normalize(vDir);
        vec3 c = skyGrad(d);

        // Panoramic distant cumulus cloud band billowing along the horizon
        if (d.y > -0.02) {
          float az = atan(d.x, -d.z) / 6.283185 + 0.5 + uTime * 0.00055;
          float el = clamp(d.y * 3.8, 0.0, 1.2);

          // Multi-lobe billowy cumulus field
          vec2 cu = vec2(az * 7.5, el * 2.1);
          float n1 = texture(tN, cu * 0.35).r;
          float n2 = texture(tN, cu * 0.95 + vec2(0.27, 0.13)).g;
          float n3 = texture(tN, cu * 2.30 - vec2(0.11, 0.41)).r;

          float baseLine = smoothstep(0.01, 0.08, d.y);
          float topFade = 1.0 - smoothstep(0.16, 0.46 + n1 * 0.18, d.y);
          float density = n1 * 0.62 + n2 * 0.28 + n3 * 0.18;
          float cloudAlpha = baseLine * topFade * smoothstep(0.43, 0.62, density);

          // Directional sunlight scatter across each billow lobe
          float dNx = texture(tN, cu * 0.35 + vec2(0.012, 0.0)).r - n1;
          float dNy = texture(tN, cu * 0.35 + vec2(0.0, 0.015)).r - n1;
          vec3 cloudN = normalize(vec3(-dNx * 4.5, 0.55 + dNy * 4.5, -0.35));
          float lit = smoothstep(-0.20, 0.50, dot(cloudN, uSunDir) * 0.68 + (el - 0.16) * 1.15);

          float sunProx = pow(max(dot(normalize(vec3(d.x, max(d.y, 0.0), d.z)), uSunDir), 0.0), 4.0);
          vec3 shadowCol = mix(vec3(0.48, 0.58, 0.86), vec3(0.70, 0.72, 0.90), n2);
          vec3 litCol = mix(vec3(1.10, 1.02, 0.90), vec3(1.28, 0.98, 0.64), sunProx);
          vec3 cloudCol = mix(shadowCol, litCol, lit);
          cloudCol += vec3(1.0, 0.86, 0.56) * (1.0 - smoothstep(0.55, 0.85, density)) * sunProx * 0.68;
          cloudCol = mix(cloudCol, c, 0.22 * (1.0 - smoothstep(0.0, 0.15, d.y)));
          c = mix(c, cloudCol, cloudAlpha * 0.94);
        }

        gl_FragColor = vec4(c, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
}

export function createCloudClusterMaterial(shared: SharedShaderUniforms): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: true,
    uniforms: {
      uTime: shared.uTime,
      uSunDir: shared.uSunDir,
      uSunCol: shared.uSunCol,
      uFillCol: shared.uFillCol,
      uBounceCol: shared.uBounceCol,
      uCam: shared.uCam,
      uHero: shared.uHero,
      uHeroF: shared.uHeroF,
      uSkim: shared.uSkim,
      tN: shared.tN,
      tBrush: shared.tBrush,
      tH: shared.tH,
      uHR: shared.uHR,
    },
    vertexShader: /* glsl */ `
      varying vec3 vW;
      varying vec3 vN;
      varying vec3 vLocal;
      void main() {
        vLocal = position;
        #ifdef USE_INSTANCING
          vec4 wp = instanceMatrix * vec4(position, 1.0);
          mat3 nm = mat3(instanceMatrix);
          vN = normalize(nm * normal);
        #else
          vec4 wp = vec4(position, 1.0);
          vN = normal;
        #endif
        wp = modelMatrix * wp;
        vW = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      ${GLSL_COMMON}
      varying vec3 vW;
      varying vec3 vN;
      varying vec3 vLocal;

      void main() {
        vec3 V = normalize(uCam - vW);
        vec3 n = normalize(vN);
        float nz = texture(tN, vW.xz * 0.008 + vec2(uTime * 0.004, 0.0)).r - 0.5;
        float n2 = texture(tN, vW.xy * 0.015).g - 0.5;
        vec3 np = normalize(n + vec3(nz * 0.42, n2 * 0.25, nz * 0.35));

        float nd = dot(np, uSunDir);
        float topFactor = smoothstep(-0.35, 0.65, np.y + n2 * 0.25);
        float shade = tone3(nd * 0.68 + topFactor * 0.52 - 0.12);

        float sunBack = pow(max(dot(-V, uSunDir), 0.0), 3.0);
        float rim = pow(1.0 - max(dot(np, V), 0.0), 2.4);

        vec3 belly = mix(vec3(0.56, 0.65, 0.90), vec3(0.75, 0.78, 0.94), topFactor);
        vec3 sunlit = mix(vec3(1.04, 0.98, 0.90), vec3(1.22, 0.96, 0.66), sunBack * 0.55);
        vec3 col = mix(belly, sunlit, shade);
        col += vec3(1.05, 0.88, 0.62) * rim * (0.28 + 0.52 * sunBack);

        // Soft feathery edge & distance aerial fade
        float dist = length(uCam - vW);
        float edgeAlpha = smoothstep(0.05, 0.48, max(dot(n, V), 0.0) + (nz + 0.35) * 0.35);
        float distFade = 1.0 - smoothstep(950.0, 1850.0, dist);
        float alpha = clamp(edgeAlpha * distFade * 0.96, 0.0, 1.0);
        if (alpha < 0.02) discard;

        col = mix(col, skyGrad(normalize(vW - uCam)), smoothstep(700.0, 1600.0, dist) * 0.45);
        gl_FragColor = vec4(col, alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
}

export function createWaterShaderMaterial(shared: SharedShaderUniforms): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: true,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: shared.uTime,
      uSunDir: shared.uSunDir,
      uSunCol: shared.uSunCol,
      uFillCol: shared.uFillCol,
      uBounceCol: shared.uBounceCol,
      uCam: shared.uCam,
      uHero: shared.uHero,
      uHeroF: shared.uHeroF,
      uSkim: shared.uSkim,
      tN: shared.tN,
      tBrush: shared.tBrush,
      tH: shared.tH,
      uHR: shared.uHR,
      uPosts: shared.uPosts,
    },
    vertexShader: /* glsl */ `
      attribute vec2 aF;
      varying vec3 vW;
      varying vec2 vF;
      void main() {
        vW = position;
        vF = aF;
        gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      ${GLSL_COMMON}
      uniform vec2 uPosts[18];
      varying vec3 vW;
      varying vec2 vF;

      void main() {
        if (vF.x > 5.0) discard;
        bool isRice = vF.x > 0.5;
        float flow = vF.x < -1.5 ? 1.0 : 0.0;
        vec2 p = vW.xz;
        vec3 V = uCam - vW;
        float d = length(V);
        V /= max(d, 0.001);

        vec4 info = terrainInfo(p);
        float depth = isRice ? 0.34 : max(vW.y - info.x, 0.0);
        if (!isRice && depth < -0.02) discard;
        if (isRice) {
          float dikeBand = fract((vW.y + 0.35) / 2.2);
          if (info.z < 0.66 || dikeBand < 0.26) discard;
        }

        float t = uTime;
        vec2 a = flow > 0.5 ? vec2(0.0, -t * 1.15) : vec2(t * 0.04, t * 0.025);
        vec2 q = p + vec2(0.0, -vF.y);

        // Multi-scale ripple normals
        vec2 r1 = texture(tN, q * 0.048 + a * 0.35).rg - 0.5;
        vec2 r2 = texture(tN, q * 0.135 - a.yx * 0.45 + vec2(0.31, 0.67)).gb - 0.5;
        vec2 r3 = texture(tBrush, q * 0.095 + a * 0.25).rg - 0.5;
        vec2 slope = r1 * 0.14 + r2 * 0.09 + r3 * (0.06 + flow * 0.11);

        // Skim wake behind biplane when flying close to water
        float wake = 0.0;
        if (uSkim.w > 0.01) {
          vec2 rel = p - uSkim.xy;
          vec2 fwd = normalize(uHeroF.xz + vec2(0.0001));
          float al = dot(rel, fwd);
          float ac = dot(rel, vec2(-fwd.y, fwd.x));
          float w = 0.25 + 0.08 * max(-al, 0.0);
          float y1 = abs(abs(ac) - 0.85 + al * 0.05) - w;
          wake = smoothstep(0.4, -0.15, y1) * smoothstep(2.0, -2.0, al) * smoothstep(-32.0, -4.0, al) * uSkim.w;
          slope += vec2(-fwd.y, fwd.x) * sin(ac * 5.0 - t * 9.0) * 0.10 * wake;
        }

        vec3 n = normalize(vec3(-slope.x, 1.0, -slope.y));
        float nv = max(dot(n, V), 0.02);

        // Depth-based turquoise & jade absorption
        float turb = texture(tN, p * 0.006 + 0.2).r - 0.5;
        float dd = depth * (1.0 + turb * 0.9) + r3.g * 0.7;
        vec3 shallowCol = isRice ? vec3(0.16, 0.35, 0.20) : vec3(0.15, 0.68, 0.58);
        vec3 midCol = isRice ? vec3(0.09, 0.27, 0.24) : vec3(0.03, 0.44, 0.52);
        vec3 deepCol = vec3(0.015, 0.19, 0.42);
        vec3 col = mix(shallowCol, midCol, smoothstep(0.18, 1.65, dd));
        col = mix(col, deepCol, smoothstep(1.5, 4.8, dd));

        // Wind gusts sweeping across the lake
        float gust = gustAt(p);
        col *= 0.86 + 0.26 * gust;

        // Sky & horizon Fresnel reflection (gentler on tranquil rice paddies)
        vec3 reflDir = reflect(-V, n);
        reflDir.y = max(reflDir.y, 0.02);
        vec3 skyR = skyGrad(reflDir);
        float fres = (0.05 + 0.78 * pow(1.0 - nv, 4.0)) * (isRice ? 0.42 : 1.0);
        vec3 litWater = paintLit(col, n, 1.0, 0.92);
        vec3 o = mix(litWater, skyR, clamp(fres, 0.0, 0.88));

        // Crisp twinkling sun glints
        vec3 H = normalize(V + uSunDir);
        vec2 gq = p * (d < 70.0 ? 0.85 : d < 200.0 ? 0.40 : 0.16);
        float sp = texture(tN, gq * 0.31 + vec2(t * 0.10, t * 0.03)).g
                 * texture(tN, gq.yx * 0.27 - vec2(t * 0.07, t * 0.02)).a;
        float gl = pow(max(dot(normalize(vec3(-slope.x * 1.4, 1.0, -slope.y * 1.4)), H), 0.0), 62.0);
        o += uSunCol * (gl * 0.35 + smoothstep(0.02, 0.34, gl) * smoothstep(0.32, 0.42, sp) * 2.2);

        // Lacy shoreline, Torii post rings, cascade rapids, and waterfall plunge-pool foam
        float ft = texture(tN, p * 0.10 + vec2(t * 0.02, -t * 0.015)).b;
        float fc = texture(tBrush, q * 0.12 + a * 0.2).r;
        float ed = isRice ? 9.0 : (vW.y > 1.0 ? depth * 1.8 + 0.15 : min(depth * 2.2, max(-info.y, -0.2) * 0.85 + 0.2));
        float wave = 0.5 + 0.5 * sin(ed * 3.4 - t * 1.6 + turb * 12.0);
        float foam = smoothstep(0.92, 0.30, ed + ft * 0.75 - 0.15)
                   + smoothstep(0.80, 0.92, wave) * smoothstep(3.2, 0.75, ed) * 0.55 * smoothstep(0.32, 0.55, ft + 0.15);

        if (!isRice && vW.y < 1.0) {
          float pd = 1e4;
          for (int i = 0; i < 18; i++) {
            pd = min(pd, distance(p, uPosts[i]));
          }
          float pf = pd - 0.95;
          foam += smoothstep(0.45, 0.10, pf + ft * 0.35)
                + smoothstep(0.75, 0.95, 0.5 + 0.5 * sin(pf * 3.2 - t * 2.6)) * smoothstep(4.2, 0.5, pf) * 0.42;
        }

        // Upper cascade rapids foam
        foam += flow * smoothstep(0.68, 0.90, fc * 0.62 + ft * 0.62) * 0.82;

        // Waterfall plunge-pool churn at (-29, 492)
        float pool = smoothstep(28.0, 4.0, distance(p, vec2(-29.0, 492.0))) * step(10.0, vW.y) * float(!isRice);
        foam += pool * smoothstep(0.24, 0.66, fc + ft * 0.5 + pool * 0.35 - 0.22);
        foam += wake * smoothstep(0.2, 0.6, fc + ft * 0.4);

        foam = clamp(foam, 0.0, 1.0);
        vec3 foamCol = vec3(0.78, 0.94, 1.15) * (uSunCol * 0.48 + uFillCol * 0.78);
        o = mix(o, foamCol, foam * 0.88);

        float alpha = isRice
          ? 0.96
          : clamp(smoothstep(0.0, 0.85, depth) * 0.86 + 0.16 + foam, 0.0, 1.0) * smoothstep(-0.02, 0.06, depth);

        gl_FragColor = vec4(applyAir(o, vW), alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
}

export function createWaterfallMaterial(shared: SharedShaderUniforms, layer = 0): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: layer === 0,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: shared.uTime,
      uSunDir: shared.uSunDir,
      uSunCol: shared.uSunCol,
      uFillCol: shared.uFillCol,
      uBounceCol: shared.uBounceCol,
      uCam: shared.uCam,
      uHero: shared.uHero,
      uHeroF: shared.uHeroF,
      uSkim: shared.uSkim,
      tN: shared.tN,
      tBrush: shared.tBrush,
      tH: shared.tH,
      uHR: shared.uHR,
      uL: { value: layer },
    },
    vertexShader: /* glsl */ `
      attribute vec3 aF;
      varying vec3 vW;
      varying vec3 vN;
      varying vec3 vF;
      void main() {
        vW = position;
        vN = normal;
        vF = aF;
        gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      ${GLSL_COMMON}
      uniform float uL;
      varying vec3 vW;
      varying vec3 vN;
      varying vec3 vF;

      void main() {
        vec3 n = normalize(vN);
        if (n.x < 0.0) n = -n;
        float t = uTime;
        float x = vF.x; // along cliff width
        float s = vF.y; // 0 = top lip, 1 = bottom plunge

        float a = texture(tBrush, vec2(s * 0.62 - t * 0.34, x * 0.060 + uL * 0.37)).g;
        float b = texture(tBrush, vec2(s * 1.15 - t * 0.52, x * 0.15 + uL * 0.2)).r;
        float w = texture(tN, vec2(x * 0.045 + uL * 0.2, s * 0.22 - t * 0.16)).r;
        float f = texture(tN, vec2(x * 0.13, s * 0.55 - t * 0.50)).b;

        float th = 0.44 + (w - 0.5) * 2.1 + (a - 0.5) * 1.5 + (b - 0.5) * 0.95;
        float ed = min(vF.z, 1.0 - vF.z);
        float cut = smoothstep(0.0, 0.16, ed + (w - 0.5) * 0.30 + (b - 0.5) * 0.10)
                  * smoothstep(-0.02, 0.05, s)
                  * smoothstep(1.0, 0.94, s);
        float al = cut * (uL < 0.5 ? 1.0 : smoothstep(0.28, 0.60, th + 0.15 * s));
        if (al < 0.02) discard;

        vec3 c = mix(vec3(0.14, 0.42, 0.62), vec3(0.38, 0.72, 0.86), smoothstep(0.05, 0.42, th));
        c = mix(c, vec3(0.68, 0.86, 0.94), smoothstep(0.38, 0.60, th));
        c = mix(c, vec3(0.98, 0.99, 1.0), smoothstep(0.62, 0.92, th + f * 0.2));
        // Aerated white crest & frothy plunge base
        c = mix(c, vec3(0.94, 0.98, 1.0), smoothstep(0.10, 0.0, s) * 0.42 + smoothstep(0.76, 1.08, s + f * 0.2) * 0.74);

        vec3 nn = normalize(n + vec3(0.0, 0.0, (w - 0.5) * 2.2 + (a - 0.5) * 1.1));
        vec3 o = paintLit(c, nn, 0.95, 1.0);
        gl_FragColor = vec4(applyAir(o, vW), al * (uL < 0.5 ? 0.98 : 0.88));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
}

export function createCliffRockMaterial(shared: SharedShaderUniforms): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: shared.uTime,
      uSunDir: shared.uSunDir,
      uSunCol: shared.uSunCol,
      uFillCol: shared.uFillCol,
      uBounceCol: shared.uBounceCol,
      uCam: shared.uCam,
      uHero: shared.uHero,
      uHeroF: shared.uHeroF,
      uSkim: shared.uSkim,
      tN: shared.tN,
      tBrush: shared.tBrush,
      tH: shared.tH,
      uHR: shared.uHR,
    },
    vertexShader: /* glsl */ `
      attribute vec3 aRock;
      varying vec3 vW;
      varying vec3 vN;
      varying vec3 vB;
      void main() {
        vW = position;
        vN = normal;
        vB = aRock; // x = strata bed, y = block x, z = dryness (0 near spray, 1 dry)
        gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      ${GLSL_COMMON}
      varying vec3 vW;
      varying vec3 vN;
      varying vec3 vB;

      void main() {
        vec3 n = normalize(vN);
        vec2 wq = abs(n.y) > 0.7 ? vW.xz : abs(n.x) > abs(n.z) ? vW.zy : vW.xy;
        float b1 = texture(tBrush, wq * 0.14).r - 0.5;
        float b2 = texture(tBrush, wq.yx * 0.05).g - 0.5;
        float nz = texture(tN, wq * 0.06).r - 0.5;

        float bed = vB.x + b2 * 0.07 + nz * 0.10;
        float id = floor(bed);
        float f = fract(bed);
        float bx = vB.y + b2 * 0.06 + nz * 0.08;
        float jd = floor(bx);
        float g = fract(bx);
        float tn = hash12(vec2(jd + 37.0, id + 11.0));
        float sb = hash12(vec2(floor(bx * 2.0 + id), floor(bed * 2.0)));
        float t = 0.50 + (tn - 0.5) * 0.58 + (sb - 0.5) * 0.16 + b1 * 0.55 + b2 * 0.25;

        vec3 c = mix(vec3(0.18, 0.14, 0.26), vec3(0.42, 0.29, 0.31), smoothstep(0.05, 0.36, t));
        c = mix(c, vec3(0.70, 0.49, 0.36), smoothstep(0.34, 0.68, t));
        c = mix(c, vec3(0.88, 0.72, 0.54), smoothstep(0.68, 1.02, t));

        float und = smoothstep(0.17, 0.02, f);
        float top = smoothstep(0.80, 0.90, f);
        float cr = smoothstep(0.055, 0.0, min(g, 1.0 - g) - 0.01) * (1.0 - top);
        c = mix(c, vec3(0.15, 0.11, 0.24), und * 0.75 + cr * 0.8);
        c = mix(c, vec3(0.95, 0.82, 0.60), smoothstep(0.66, 0.80, f) * (1.0 - top) * 0.40);

        // Lush cliff-top & crevice moss
        float ms = top * smoothstep(-0.20, 0.02, nz * 1.4 + (tn - 0.5) * 0.4) + smoothstep(0.12, 0.26, nz + b1 * 0.35) * 0.60 * smoothstep(0.15, 0.5, f);
        ms = max(ms, smoothstep(0.48, 0.75, n.y + nz * 0.4));
        vec3 mossCol = mix(vec3(0.08, 0.28, 0.08), vec3(0.36, 0.58, 0.12), smoothstep(-0.35, 0.45, b2 + b1 + (f - 0.9) * 3.0));
        c = mix(c, mossCol, clamp(ms, 0.0, 1.0) * 0.92);

        // Wet darkened rock flanking the waterfall chute
        float wet = 1.0 - vB.z;
        c = mix(c, c * vec3(0.36, 0.44, 0.54), wet * 0.82);

        vec3 nn = normalize(n + vec3(0.0, top * 0.8 - und * 0.9, (g - 0.5) * 0.35 + b1 * 0.5) + vec3(0.0, b2, b1) * 0.35);
        vec3 o = paintLit(c, nn, 0.92, 0.64 + 0.36 * smoothstep(0.0, 0.35, f));
        float rim = pow(1.0 - max(dot(n, normalize(uCam - vW)), 0.0), 3.0);
        o += uSunCol * rim * c * 0.22;

        gl_FragColor = vec4(applyAir(o, vW), 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
}

export function createMistMaterial(shared: SharedShaderUniforms): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      uTime: shared.uTime,
      uSunDir: shared.uSunDir,
      uSunCol: shared.uSunCol,
      uFillCol: shared.uFillCol,
      uBounceCol: shared.uBounceCol,
      uCam: shared.uCam,
      uHero: shared.uHero,
      uHeroF: shared.uHeroF,
      uSkim: shared.uSkim,
      tN: shared.tN,
      tBrush: shared.tBrush,
      tH: shared.tH,
      uHR: shared.uHR,
    },
    vertexShader: /* glsl */ `
      ${GLSL_COMMON}
      attribute vec4 iA; // xyz = origin, w = size
      attribute vec4 iB; // x = speed, y = phase, z = rise, w = alpha
      varying vec2 vQ;
      varying vec3 vW;
      varying vec4 vI;
      varying float vAl;

      void main() {
        vec2 q = position.xy;
        float life = fract(uTime * iB.x + iB.y);
        vec3 p = iA.xyz;
        float sz = iA.w * (0.55 + 0.85 * life);
        float g = gustAt(p.xz);
        p.y += life * iB.z;
        p.xz += vec2(0.83, 0.55) * life * (2.0 + 3.0 * g) + vec2(sin(iB.y * 40.0 + uTime * 0.35), cos(iB.y * 50.0 + uTime * 0.3)) * 1.6;

        float a = iB.y * 6.283 + uTime * 0.08 * (iB.y - 0.5);
        vec2 r = mat2(cos(a), sin(a), -sin(a), cos(a)) * q;
        vQ = q;
        vI = iB;

        vec4 mv = viewMatrix * vec4(p, 1.0);
        mv.xy += r * sz;
        vW = p + vec3(0.0, r.y * sz * 0.6, 0.0);
        vAl = sin(life * 3.14159) * iB.w * smoothstep(2.0, 12.0, -mv.z);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      ${GLSL_COMMON}
      varying vec2 vQ;
      varying vec3 vW;
      varying vec4 vI;
      varying float vAl;

      void main() {
        float r = length(vQ);
        if (r > 1.0) discard;
        float n = texture(tN, vQ * 0.14 + vI.y * 7.0 + uTime * 0.008).r;
        float b = texture(tBrush, vQ * 0.16 + vI.y * 3.0).g;
        float a = smoothstep(1.0, 0.18, r + (n - 0.5) * 0.85 + (b - 0.5) * 0.35) * vAl;
        vec2 sd = normalize((viewMatrix * vec4(uSunDir, 0.0)).xy + vec2(0.0001));
        float lit = smoothstep(-0.65, 0.8, dot(vQ, sd) + (n - 0.5));
        vec3 col = mix(vec3(0.62, 0.76, 0.94), vec3(1.12, 1.02, 0.88), lit);
        gl_FragColor = vec4(applyAir(col, vW), clamp(a, 0.0, 1.0));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
}

export function createRainbowMaterial(shared: SharedShaderUniforms): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: shared.uTime,
      uSunDir: shared.uSunDir,
      uSunCol: shared.uSunCol,
      uFillCol: shared.uFillCol,
      uBounceCol: shared.uBounceCol,
      uCam: shared.uCam,
      uHero: shared.uHero,
      uHeroF: shared.uHeroF,
      uSkim: shared.uSkim,
      tN: shared.tN,
      tBrush: shared.tBrush,
      tH: shared.tH,
      uHR: shared.uHR,
    },
    vertexShader: /* glsl */ `
      varying vec2 vQ;
      varying vec3 vW;
      void main() {
        vQ = position.xy;
        vec3 center = vec3(-20.0, 10.0, 474.0);
        vec3 d = normalize(vec3(cameraPosition.x - center.x, 0.0, cameraPosition.z - center.z));
        vec3 right = vec3(d.z, 0.0, -d.x);
        vW = center + right * vQ.x * 46.0 + vec3(0.0, vQ.y * 46.0, 0.0);
        gl_Position = projectionMatrix * viewMatrix * vec4(vW, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      ${GLSL_COMMON}
      varying vec2 vQ;
      varying vec3 vW;
      void main() {
        float r = length(vQ);
        float x = (r - 0.80) / 0.13;
        if (x < -0.4 || x > 1.4 || vQ.y < -0.1) discard;
        vec3 c = clamp(abs(fract(vec3(x * 0.80, x * 0.80 + 0.66, x * 0.80 + 0.33) + 0.02) * 6.0 - 3.0) - 1.0, 0.0, 1.0);
        c = mix(vec3(1.0), c, 0.82);
        float n = texture(tN, vQ * 0.5 + uTime * 0.01).r;
        float an = atan(vQ.y, vQ.x);
        float a = smoothstep(-0.25, 0.2, x) * smoothstep(1.25, 0.8, x);
        a *= smoothstep(0.15, 0.8, an) * smoothstep(3.0, 2.3, an) * (0.35 + 1.15 * n);
        a *= smoothstep(16.0, 55.0, distance(uCam, vW)) * smoothstep(340.0, 120.0, distance(uCam, vW));
        gl_FragColor = vec4(c * a * 0.24, a * 0.24);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
}

export function createTerrainMaterial(shared: SharedShaderUniforms): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexColors: true,
    uniforms: {
      uTime: shared.uTime,
      uSunDir: shared.uSunDir,
      uSunCol: shared.uSunCol,
      uFillCol: shared.uFillCol,
      uBounceCol: shared.uBounceCol,
      uCam: shared.uCam,
      uHero: shared.uHero,
      uHeroF: shared.uHeroF,
      uSkim: shared.uSkim,
      tN: shared.tN,
      tBrush: shared.tBrush,
      tH: shared.tH,
      uHR: shared.uHR,
    },
    vertexShader: /* glsl */ `
      varying vec3 vW;
      varying vec3 vN;
      varying vec3 vCol;
      void main() {
        vW = (modelMatrix * vec4(position, 1.0)).xyz;
        vN = normalize(mat3(modelMatrix) * normal);
        #ifdef USE_COLOR
          vCol = color;
        #else
          vCol = vec3(0.36, 0.58, 0.24);
        #endif
        gl_Position = projectionMatrix * viewMatrix * vec4(vW, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      ${GLSL_COMMON}
      varying vec3 vW;
      varying vec3 vN;
      varying vec3 vCol;

      void main() {
        vec3 n = normalize(vN);
        vec2 p = vW.xz;
        vec4 info = terrainInfo(p); // gy, shore, riceMask, roadD

        float b1 = texture(tBrush, p * 0.045).r - 0.5;
        float b2 = texture(tBrush, p.yx * 0.016).g - 0.5;
        float nz = texture(tN, p * 0.014).r - 0.5;
        float fine = texture(tN, p * 0.14).a - 0.5;
        float slope = clamp(1.0 - max(n.y, 0.0), 0.0, 1.0);

        vec3 base = vCol * (0.90 + b1 * 0.18 + nz * 0.14);

        // Stratified mountain cliff ledges & crevices on steep slopes
        float rockMask = smoothstep(0.16, 0.42, slope + nz * 0.08);
        if (rockMask > 0.01) {
          vec2 rw = abs(n.x) > abs(n.z) ? vW.zy : vW.xy;
          float rb = texture(tBrush, rw * 0.09).r - 0.5;
          float bed = vW.y / 6.2 + nz * 0.65 + rb * 0.32;
          float f = fract(bed);
          float layerTone = hash12(vec2(floor(bed) + 17.0, floor((vW.x + vW.z) * 0.05)));
          vec3 rockCol = mix(vec3(0.26, 0.24, 0.29), vec3(0.56, 0.47, 0.39), smoothstep(0.1, 0.85, layerTone + rb * 0.4));
          rockCol = mix(rockCol, vec3(0.16, 0.14, 0.22), smoothstep(0.16, 0.02, f) * 0.65);
          rockCol = mix(rockCol, vec3(0.74, 0.66, 0.54), smoothstep(0.76, 0.90, f) * 0.36);

          // Mossy caps on sunlit rock shelves & upper ridges
          float moss = smoothstep(0.45, 0.82, n.y + nz * 0.45) * smoothstep(95.0, 12.0, vW.y);
          rockCol = mix(rockCol, vec3(0.20, 0.44, 0.16), moss * 0.72);
          base = mix(base, rockCol, rockMask * 0.92);
        }

        // Stone-paved country roads with subtle cobble grain
        float roadFactor = smoothstep(1.3, -0.5, info.w) * step(0.35, vW.y);
        if (roadFactor > 0.01) {
          float cob = smoothstep(0.25, 0.75, fine + 0.5) * 0.16;
          vec3 roadCol = mix(vec3(0.72, 0.58, 0.41), vec3(0.84, 0.72, 0.53), b2 + 0.5 + cob);
          base = mix(base, roadCol, roadFactor * 0.82);
        }

        // Damp sandy lake/river banks fading into lush meadow
        float bankWet = smoothstep(2.6, 0.15, vW.y) * smoothstep(8.0, 0.5, info.y);
        vec3 wetSand = mix(vec3(0.54, 0.45, 0.33), vec3(0.78, 0.69, 0.52), smoothstep(-0.3, 1.4, vW.y));
        base = mix(base, wetSand, clamp(bankWet * 0.68, 0.0, 0.75));

        // Scattered delicate meadow wildflowers on open flat grass
        float grassMask = (1.0 - rockMask) * (1.0 - roadFactor) * smoothstep(0.2, 0.6, 1.0 - info.z) * smoothstep(1.2, 3.0, vW.y);
        if (grassMask > 0.25) {
          float dCam = distance(uCam, vW);
          if (dCam < 160.0) {
            vec2 cell = floor(p * 2.5);
            float h = hash12(cell);
            if (h > 0.90) {
              vec2 fp = fract(p * 2.5) - 0.5;
              float spot = smoothstep(0.16, 0.04, length(fp));
              vec3 flCol = h > 0.965
                ? vec3(0.98, 0.72, 0.80)
                : h > 0.935
                  ? vec3(0.98, 0.88, 0.34)
                  : vec3(0.95, 0.94, 0.88);
              base = mix(base, flCol, spot * grassMask * smoothstep(160.0, 55.0, dCam) * 0.85);
            }
          }
          // Subtle sunlit wind gusts sweeping over hills & pastures
          float g = gustAt(p);
          base *= 0.91 + 0.17 * g;
        }

        vec3 nn = normalize(n + vec3(b1 * 0.18 + fine * 0.14, 0.0, b2 * 0.18 - fine * 0.12) * (0.4 + 0.8 * rockMask));
        float ao = 0.82 + 0.18 * clamp(n.y, 0.0, 1.0);
        vec3 o = paintLit(base, nn, 0.96, ao);

        gl_FragColor = vec4(applyAir(o, vW), 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
}

export function createGrassFieldMaterial(
  shared: SharedShaderUniforms,
  leafAtlas: THREE.Texture,
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    alphaTest: 0.34,
    uniforms: {
      uTime: shared.uTime,
      uSunDir: shared.uSunDir,
      uSunCol: shared.uSunCol,
      uFillCol: shared.uFillCol,
      uBounceCol: shared.uBounceCol,
      uCam: shared.uCam,
      uHero: shared.uHero,
      uHeroF: shared.uHeroF,
      uSkim: shared.uSkim,
      tN: shared.tN,
      tBrush: shared.tBrush,
      tH: shared.tH,
      uHR: shared.uHR,
      tLeaf: { value: leafAtlas },
    },
    vertexShader: /* glsl */ `
      ${GLSL_COMMON}
      attribute vec2 iGrid;
      varying vec3 vW;
      varying vec2 vU;
      varying float vRnd;
      varying float vDistFade;

      void main() {
        float stepM = 2.05;
        vec2 camCell = floor(uCam.xz / stepM);
        vec2 cellIdx = camCell + iGrid - vec2(32.0);
        float rnd1 = hash12(cellIdx);
        float rnd2 = hash12(cellIdx + vec2(17.3, 41.9));
        vec2 wpXZ = (cellIdx + vec2(0.12 + 0.76 * rnd1, 0.12 + 0.76 * rnd2)) * stepM;

        vec4 info = terrainInfo(wpXZ);
        float gy = info.x;
        float shore = info.y;
        float riceM = info.z;
        float roadD = info.w;

        // Slope check so grass clings to meadows & gentle hills, avoiding sheer rock walls
        float gyX = terrainInfo(wpXZ + vec2(2.2, 0.0)).x;
        float gyZ = terrainInfo(wpXZ + vec2(0.0, 2.2)).x;
        float slope = length(vec2(gyX - gy, gyZ - gy)) / 2.2;

        float dist = length(wpXZ - uCam.xz);
        float alive = step(0.45, gy)
                    * smoothstep(0.15, 1.4, shore)
                    * smoothstep(0.65, 1.55, roadD)
                    * smoothstep(0.45, 0.12, riceM)
                    * smoothstep(138.0, 126.0, gy)
                    * smoothstep(0.55, 0.28, slope);
        float fade = alive * smoothstep(74.0, 48.0, dist);

        float ang = rnd1 * 6.28318;
        float c = cos(ang);
        float s = sin(ang);
        float wScale = (1.35 + 0.85 * rnd2) * fade;
        float hScale = (0.95 + 0.80 * fract(rnd1 * 7.13)) * fade;

        vec3 lp = vec3(
          (position.x * c - position.z * s) * wScale,
          position.y * hScale,
          (position.x * s + position.z * c) * wScale
        );

        vec3 worldBase = vec3(wpXZ.x, gy - 0.10, wpXZ.y);
        vec3 w = worldBase + lp;

        float tip = clamp(position.y, 0.0, 1.0);
        float g = gustAt(wpXZ);
        float wave = sin(uTime * 2.4 + wpXZ.x * 0.18 + wpXZ.y * 0.14 + rnd1 * 6.28);
        w.xz += (vec2(0.83, 0.55) * (0.16 + 0.58 * g * g) + vec2(wave, -wave * 0.6) * 0.12) * tip * tip * fade;

        // Aircraft downwash & slipstream wake parting meadow grass!
        vec3 hv = w - uHero.xyz;
        float hd = dot(hv, hv);
        w.xz += normalize(hv.xz + vec2(0.001)) * 1.35 * exp(-hd * 0.05) * tip * uHero.w * fade;

        vW = w;
        vU = uv;
        vRnd = rnd2;
        vDistFade = fade;
        gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      ${GLSL_COMMON}
      uniform sampler2D tLeaf;
      varying vec3 vW;
      varying vec2 vU;
      varying float vRnd;
      varying float vDistFade;

      void main() {
        if (vDistFade < 0.05) discard;
        // Sample rice/tall grass blade slot (col 3, row 1 -> u: 0.752..0.996, v: 0.006..0.494)
        vec2 u = vec2(0.752 + vU.x * 0.244, 0.006 + vU.y * 0.488);
        vec4 tex = texture(tLeaf, u);
        if (tex.a < 0.24) discard;

        float g = gustAt(vW.xz);
        vec3 rootCol = mix(vec3(0.14, 0.40, 0.11), vec3(0.24, 0.48, 0.14), vRnd);
        vec3 tipCol = mix(vec3(0.46, 0.74, 0.18), vec3(0.68, 0.84, 0.24), g * 0.6 + vRnd * 0.4);
        vec3 col = mix(rootCol, tipCol, smoothstep(0.08, 0.95, vU.y)) * (0.74 + 0.52 * tex.r);

        // Occasional wildflower crown tips on sunlit grass clumps
        if (vRnd > 0.84 && vU.y > 0.78) {
          vec3 fl = vRnd > 0.93 ? vec3(0.98, 0.74, 0.82) : vec3(0.98, 0.90, 0.36);
          col = mix(col, fl, smoothstep(0.78, 0.94, vU.y));
        }

        vec3 n = normalize(vec3(0.0, 1.0, 0.0) + 0.24 * uSunDir);
        vec3 V = normalize(uCam - vW);
        vec3 o = paintLit(col, n, 0.94, 0.56 + 0.44 * vU.y);
        float trans = pow(max(dot(-V, uSunDir), 0.0), 3.0);
        o += col * uSunCol * vU.y * (0.12 + 0.62 * trans);

        gl_FragColor = vec4(applyAir(o, vW), 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
}

export function createAquaticReedMaterial(
  shared: SharedShaderUniforms,
  leafAtlas: THREE.Texture,
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    alphaTest: 0.34,
    uniforms: {
      uTime: shared.uTime,
      uSunDir: shared.uSunDir,
      uSunCol: shared.uSunCol,
      uFillCol: shared.uFillCol,
      uBounceCol: shared.uBounceCol,
      uCam: shared.uCam,
      uHero: shared.uHero,
      uHeroF: shared.uHeroF,
      uSkim: shared.uSkim,
      tN: shared.tN,
      tBrush: shared.tBrush,
      tH: shared.tH,
      uHR: shared.uHR,
      tLeaf: { value: leafAtlas },
    },
    vertexShader: /* glsl */ `
      ${GLSL_COMMON}
      attribute vec4 aInstMeta; // x = waterY, y = seed, z = kind (0=kelp/sedge, 1=tall cattail reed), w = scale
      varying vec3 vW;
      varying vec2 vU;
      varying vec4 vM;

      void main() {
        vec4 w = modelMatrix * instanceMatrix * vec4(position, 1.0);
        vec3 base = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
        float tip = clamp(position.y, 0.0, 1.0);
        float waterY = aInstMeta.x;
        float ph = aInstMeta.y * 40.0;
        float g = gustAt(base.xz);

        // Submerged fronds sway slowly with current; emergent reeds bend with gusts & plane wake
        float sub = 1.0 - smoothstep(waterY - 0.15, waterY + 0.25, w.y);
        vec2 drift = vec2(sin(uTime * 1.9 + ph), cos(uTime * 1.6 + ph)) * (0.12 + 0.14 * sub)
                   + vec2(0.83, 0.55) * (0.10 + 0.44 * g * (1.0 - sub * 0.7));
        w.xz += drift * tip * tip * aInstMeta.w;

        vec3 hv = w.xyz - uHero.xyz;
        float hd = dot(hv, hv);
        w.xz += normalize(hv.xz + vec2(0.001)) * 1.6 * exp(-hd * 0.04) * tip * uHero.w;

        vW = w.xyz;
        vU = uv;
        vM = vec4(waterY, aInstMeta.y, aInstMeta.z, sub);
        gl_Position = projectionMatrix * viewMatrix * w;
      }
    `,
    fragmentShader: /* glsl */ `
      ${GLSL_COMMON}
      uniform sampler2D tLeaf;
      varying vec3 vW;
      varying vec2 vU;
      varying vec4 vM;

      void main() {
        vec2 u = vec2(0.752 + vU.x * 0.244, 0.006 + vU.y * 0.488);
        vec4 tex = texture(tLeaf, u);
        if (tex.a < 0.34) discard;

        float seed = vM.y;
        float isCattail = vM.z;
        float sub = vM.w;

        vec3 stemCol = mix(vec3(0.11, 0.36, 0.16), vec3(0.38, 0.62, 0.18), vU.y * 0.75 + seed * 0.25);
        // Golden-ochre & velvety cattail seed plumes on tall emergent reeds
        if (isCattail > 0.55 && vU.y > 0.72) {
          vec3 plumeCol = vU.y > 0.84 ? vec3(0.82, 0.68, 0.42) : vec3(0.38, 0.24, 0.14);
          stemCol = mix(stemCol, plumeCol, smoothstep(0.72, 0.86, vU.y));
        }

        // Underwater aqua caustic absorption beneath water surface
        float caust = 0.5 + 0.5 * sin(vW.x * 1.7 + vW.z * 1.4 - uTime * 2.2);
        vec3 submergedTint = vec3(0.05, 0.36, 0.34) + vec3(0.08, 0.20, 0.18) * caust;
        vec3 col = mix(stemCol, submergedTint, sub * 0.65) * (0.72 + 0.52 * tex.r);

        vec3 n = normalize(vec3(0.0, 1.0, 0.0) + 0.25 * uSunDir);
        vec3 V = normalize(uCam - vW);
        vec3 o = paintLit(col, n, 0.94, 0.52 + 0.48 * vU.y);
        float trans = pow(max(dot(-V, uSunDir), 0.0), 2.8);
        o += col * uSunCol * (1.0 - sub) * vU.y * (0.14 + 0.55 * trans);

        gl_FragColor = vec4(applyAir(o, vW), 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
}

export function createSplashMaterial(
  shared: SharedShaderUniforms,
  splashTex: THREE.Texture,
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: shared.uTime,
      uSunDir: shared.uSunDir,
      uSunCol: shared.uSunCol,
      uFillCol: shared.uFillCol,
      uBounceCol: shared.uBounceCol,
      uCam: shared.uCam,
      uHero: shared.uHero,
      uHeroF: shared.uHeroF,
      uSkim: shared.uSkim,
      tN: shared.tN,
      tBrush: shared.tBrush,
      tH: shared.tH,
      uHR: shared.uHR,
      tSplash: { value: splashTex },
    },
    vertexShader: /* glsl */ `
      ${GLSL_COMMON}
      attribute vec4 aMeta; // x = speed, y = phase, z = radius, w = mode (0=plunge jet, 1=expanding ring)
      varying vec2 vU;
      varying vec3 vW;
      varying float vLife;
      varying float vMode;

      void main() {
        float life = fract(uTime * aMeta.x + aMeta.y);
        vec3 base = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
        vU = uv;
        vLife = life;
        vMode = aMeta.w;

        vec4 wp;
        if (aMeta.w > 0.5) {
          // Horizontal expanding water-splash foam ring
          float r = (0.4 + life * 1.45) * aMeta.z;
          float ang = aMeta.y * 6.28318;
          float c = cos(ang);
          float s = sin(ang);
          vec3 lp = vec3((position.x * c - position.y * s) * r, 0.12 + 0.16 * sin(life * 3.14159), (position.x * s + position.y * c) * r);
          wp = vec4(base + lp, 1.0);
        } else {
          // Rising & arcing whitewater spray billboard facing camera
          vec3 p = base;
          float ang = aMeta.y * 6.28318;
          p.xz += vec2(cos(ang), sin(ang)) * life * aMeta.z * 0.48;
          p.y += (life * 2.2 - life * life * 1.75) * aMeta.z * 0.72;
          float sz = aMeta.z * (0.35 + 0.75 * sin(life * 3.14159));
          vec4 mv = viewMatrix * vec4(p, 1.0);
          mv.xy += position.xy * sz;
          vW = p;
          gl_Position = projectionMatrix * mv;
          return;
        }
        vW = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      ${GLSL_COMMON}
      uniform sampler2D tSplash;
      varying vec2 vU;
      varying vec3 vW;
      varying float vLife;
      varying float vMode;

      void main() {
        vec4 tex = texture(tSplash, vU);
        float nz = texture(tN, vU * 1.2 + vec2(uTime * 0.15, vLife)).r;
        float fade = sin(vLife * 3.14159);
        float a;

        if (vMode > 0.5) {
          float rad = length(vU - 0.5) * 2.0;
          float ring = smoothstep(0.98, 0.65, rad) * smoothstep(0.22, 0.56, rad);
          a = ring * (0.55 + 0.45 * nz) * tex.a * fade * 0.85;
        } else {
          a = tex.a * (0.65 + 0.45 * nz) * fade * 0.92;
        }
        if (a < 0.02) discard;

        vec3 splashCol = mix(vec3(0.68, 0.88, 0.98), vec3(1.06, 1.04, 0.98), clamp(tex.r * 0.7 + nz * 0.3, 0.0, 1.0));
        vec3 o = splashCol * (uSunCol * 0.52 + uFillCol * 0.72);
        gl_FragColor = vec4(applyAir(o, vW), clamp(a, 0.0, 1.0));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
}

export function createVillageHouseMaterial(shared: SharedShaderUniforms): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: shared.uTime,
      uSunDir: shared.uSunDir,
      uSunCol: shared.uSunCol,
      uFillCol: shared.uFillCol,
      uBounceCol: shared.uBounceCol,
      uCam: shared.uCam,
      uHero: shared.uHero,
      uHeroF: shared.uHeroF,
      uSkim: shared.uSkim,
      tN: shared.tN,
      tBrush: shared.tBrush,
      tH: shared.tH,
      uHR: shared.uHR,
    },
    vertexShader: /* glsl */ `
      attribute float aMat; // 0=plaster+timber, 1=ceramic tile roof, 2=shoji window, 3=stone plinth, 4=porch wood
      attribute vec4 aInstMeta; // x=roofTone, y=wallWarmth, z=seed, w=scale
      varying vec3 vW;
      varying vec3 vN;
      varying vec2 vU;
      varying float vMat;
      varying vec4 vM;

      void main() {
        #ifdef USE_INSTANCING
          vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
          vN = normalize(mat3(modelMatrix) * (mat3(instanceMatrix) * normal));
        #else
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vN = normalize(mat3(modelMatrix) * normal);
        #endif
        vW = wp.xyz;
        vU = uv;
        vMat = aMat;
        vM = aInstMeta;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      ${GLSL_COMMON}
      varying vec3 vW;
      varying vec3 vN;
      varying vec2 vU;
      varying float vMat;
      varying vec4 vM;

      void main() {
        vec3 n = normalize(vN);
        float b = texture(tBrush, vU * 2.2 + vM.z).r;
        float nz = texture(tN, vW.xz * 0.12 + vM.z).r;

        if (vMat > 1.5 && vMat < 2.5) {
          // Glowing shoji paper window with dark cedar kumiko lattice bars
          vec2 cell = fract(vU * vec2(4.0, 3.0));
          float bar = step(cell.x, 0.12) + step(0.88, cell.x) + step(cell.y, 0.14) + step(0.86, cell.y);
          bar = clamp(bar, 0.0, 1.0);
          vec3 glow = mix(vec3(1.18, 0.88, 0.44), vec3(1.32, 0.96, 0.56), 0.5 + 0.5 * sin(uTime * 1.4 + vM.z * 20.0));
          vec3 col = mix(glow, vec3(0.24, 0.15, 0.10), bar);
          gl_FragColor = vec4(applyAir(col, vW), 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
          return;
        }

        vec3 albedo = vec3(0.9);
        float ao = 0.85;
        vec3 nn = n;

        if (vMat < 0.5) {
          // Warm lime plaster walls with exposed timber posts & horizontal lintels
          vec3 plaster = mix(vec3(0.95, 0.90, 0.80), vec3(0.89, 0.81, 0.68), vM.y) * (0.90 + 0.18 * b);
          float postX = smoothstep(0.09, 0.04, abs(vU.x - 0.06)) + smoothstep(0.09, 0.04, abs(vU.x - 0.94)) + smoothstep(0.06, 0.02, abs(vU.x - 0.5));
          float beamY = smoothstep(0.08, 0.03, abs(vU.y - 0.92)) + smoothstep(0.07, 0.03, abs(vU.y - 0.52));
          float timber = clamp(postX + beamY, 0.0, 1.0);
          vec3 timberCol = vec3(0.32, 0.20, 0.14) * (0.85 + 0.30 * b);
          albedo = mix(plaster, timberCol, timber);
          ao = 0.72 + 0.28 * smoothstep(0.0, 0.85, vU.y);
        } else if (vMat < 1.5) {
          // Ceramic kawara tile roof with sculpted horizontal & vertical tile ribs
          float rt = vM.x;
          vec3 cBlue = vec3(0.16, 0.26, 0.42);
          vec3 cTerra = vec3(0.70, 0.28, 0.16);
          vec3 cJade = vec3(0.16, 0.34, 0.32);
          vec3 cChar = vec3(0.24, 0.21, 0.22);
          vec3 roofBase = rt < 0.25 ? cBlue : rt < 0.55 ? cTerra : rt < 0.80 ? cJade : cChar;
          float waveX = 0.5 + 0.5 * sin(vU.x * 48.0);
          float stepY = fract(vU.y * 10.0);
          float tileShade = 0.80 + 0.24 * waveX + 0.14 * smoothstep(0.0, 0.25, stepY) - 0.14 * smoothstep(0.85, 1.0, stepY);
          albedo = roofBase * tileShade * (0.92 + 0.16 * b);
          // Warm ridge highlight & eave moss accent
          albedo = mix(albedo, albedo * 1.24, smoothstep(0.86, 1.0, vU.y));
          nn = normalize(n + vec3(cos(vU.x * 48.0) * 0.22, 0.0, (stepY - 0.5) * 0.18));
          ao = 0.78 + 0.22 * smoothstep(0.0, 0.5, vU.y);
        } else if (vMat < 3.5) {
          // Cut masonry stone foundation plinth
          float brick = smoothstep(0.08, 0.02, abs(fract(vU.x * 6.0 + floor(vU.y * 3.0) * 0.5) - 0.5))
                      + smoothstep(0.10, 0.02, abs(fract(vU.y * 3.0) - 0.5));
          vec3 stone = mix(vec3(0.56, 0.53, 0.48), vec3(0.36, 0.34, 0.32), clamp(brick, 0.0, 1.0));
          stone = mix(stone, vec3(0.22, 0.38, 0.16), smoothstep(0.65, 0.9, nz + 0.3) * 0.35);
          albedo = stone * (0.88 + 0.22 * b);
          ao = 0.68 + 0.32 * vU.y;
        } else {
          // Warm weathered cedar porch deck & veranda posts
          float plank = 0.88 + 0.16 * sin(vU.x * 36.0);
          albedo = vec3(0.46, 0.28, 0.16) * plank * (0.85 + 0.28 * b);
          ao = 0.76 + 0.24 * clamp(n.y, 0.0, 1.0);
        }

        vec3 o = paintLit(albedo, nn, 0.94, ao);
        gl_FragColor = vec4(applyAir(o, vW), 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
}

export function createToriiShaderMaterial(shared: SharedShaderUniforms): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: {
      uTime: shared.uTime,
      uSunDir: shared.uSunDir,
      uSunCol: shared.uSunCol,
      uFillCol: shared.uFillCol,
      uBounceCol: shared.uBounceCol,
      uCam: shared.uCam,
      uHero: shared.uHero,
      uHeroF: shared.uHeroF,
      uSkim: shared.uSkim,
      tN: shared.tN,
      tBrush: shared.tBrush,
      tH: shared.tH,
      uHR: shared.uHR,
    },
    vertexShader: /* glsl */ `
      ${GLSL_COMMON}
      attribute float aMat; // 0=vermilion lacquer, 1=carved granite stone, 2=gold, 3=jade tablet, 4=shimenawa rope, 5=shide paper, 6=lantern firebox
      varying vec3 vW;
      varying vec3 vN;
      varying vec2 vU;
      varying float vMat;

      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vN = normalize(mat3(modelMatrix) * normal);
        vU = uv;
        vMat = aMat;

        // Flutter dangling white washi shide streamers in the breeze
        if (aMat > 4.5 && aMat < 5.5) {
          float g = gustAt(wp.xz);
          float sway = sin(uTime * 4.4 + wp.x * 0.9 + wp.y * 0.6) * (0.14 + 0.24 * g);
          wp.z += sway;
          wp.x += cos(uTime * 3.1 + wp.y) * 0.05 * (0.5 + g);
        }

        vW = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      ${GLSL_COMMON}
      varying vec3 vW;
      varying vec3 vN;
      varying vec2 vU;
      varying float vMat;

      void main() {
        vec3 n = normalize(vN);
        vec3 V = normalize(uCam - vW);
        vec2 wq = abs(n.y) > 0.72 ? vW.xz : abs(n.x) > abs(n.z) ? vW.zy : vW.xy;
        float b1 = texture(tBrush, wq * 0.28).r;
        float b2 = texture(tBrush, wq.yx * 0.14).g;
        float nz = texture(tN, wq * 0.10).r;

        if (vMat > 5.5) {
          // Warm glowing tōrō stone lantern firebox
          vec2 lattice = abs(fract(vU * 3.0) - 0.5);
          float bar = step(0.42, max(lattice.x, lattice.y));
          vec3 flame = mix(vec3(1.25, 0.78, 0.30), vec3(1.42, 0.98, 0.52), 0.5 + 0.5 * sin(uTime * 5.2 + vW.x));
          vec3 col = mix(flame, vec3(0.24, 0.20, 0.20), bar * 0.85);
          gl_FragColor = vec4(applyAir(col, vW), 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
          return;
        }

        vec3 albedo = vec3(0.84, 0.16, 0.12);
        float ao = 0.84;
        float specPow = 0.0;
        vec3 nn = n;

        if (vMat < 0.5) {
          // Deep vermilion shrine lacquer with subtle brushed grain & base damp patina
          float grain = b1 * 0.22 + b2 * 0.12;
          albedo = mix(vec3(0.78, 0.12, 0.09), vec3(0.92, 0.20, 0.14), grain);
          float lowDamp = smoothstep(3.2, 0.2, vW.y);
          albedo = mix(albedo, albedo * vec3(0.72, 0.65, 0.65), lowDamp * 0.35);
          specPow = 0.24;
          ao = 0.76 + 0.24 * smoothstep(-0.3, 0.8, n.y);
        } else if (vMat < 1.5) {
          // Cut granite masonry with mortar courses & lush crevice moss
          float course = smoothstep(0.06, 0.01, abs(fract(vW.y * 0.85) - 0.5))
                       + smoothstep(0.05, 0.01, abs(fract((vW.x + vW.z) * 0.32 + floor(vW.y * 0.85) * 0.5) - 0.5));
          vec3 granite = mix(vec3(0.32, 0.30, 0.34), vec3(0.56, 0.52, 0.48), clamp(b1 * 0.6 + nz * 0.4, 0.0, 1.0));
          granite = mix(granite, vec3(0.16, 0.14, 0.18), clamp(course, 0.0, 1.0) * 0.55);
          float moss = smoothstep(0.45, 0.85, n.y + (nz - 0.5) * 0.55) * smoothstep(26.0, 1.0, vW.y);
          albedo = mix(granite, vec3(0.18, 0.40, 0.14), moss * 0.68);
          nn = normalize(n + vec3(b1 - 0.5, b2 - 0.5, nz - 0.5) * 0.24);
          ao = 0.68 + 0.32 * smoothstep(-0.4, 0.8, n.y);
        } else if (vMat < 2.5) {
          // Brushed gilded brass plaque frame
          albedo = mix(vec3(0.86, 0.62, 0.18), vec3(1.06, 0.84, 0.34), b1);
          specPow = 0.85;
        } else if (vMat < 3.5) {
          // Carved jade gakuzuka inscription tablet with gold-leaf emblem accent
          albedo = mix(vec3(0.10, 0.28, 0.24), vec3(0.20, 0.44, 0.36), nz);
          vec2 gc = abs(vU - 0.5);
          float glyph = smoothstep(0.30, 0.26, max(gc.x, gc.y)) * (smoothstep(0.07, 0.02, abs(gc.x)) + smoothstep(0.07, 0.02, abs(gc.y)));
          albedo = mix(albedo, vec3(1.0, 0.80, 0.32), clamp(glyph, 0.0, 1.0));
          specPow = 0.40;
        } else if (vMat < 4.5) {
          // Twisted braided hemp shimenawa rope
          float twist = 0.5 + 0.5 * sin((vW.x + vW.z) * 5.2 + vU.x * 16.0);
          albedo = mix(vec3(0.68, 0.52, 0.26), vec3(0.92, 0.78, 0.46), twist * 0.7 + b1 * 0.3);
          nn = normalize(n + vec3(0.0, twist - 0.5, 0.0) * 0.35);
        } else {
          // Crisp luminous white washi shide paper
          albedo = vec3(0.98, 0.96, 0.90) * (0.94 + 0.08 * b1);
        }

        vec3 o = paintLit(albedo, nn, 0.95, ao);
        if (specPow > 0.01) {
          vec3 H = normalize(V + uSunDir);
          float spec = pow(max(dot(nn, H), 0.0), 32.0) * specPow;
          o += uSunCol * spec * 0.65;
        }
        float rim = pow(1.0 - max(dot(nn, V), 0.0), 3.0);
        o += uSunCol * albedo * rim * 0.24;

        gl_FragColor = vec4(applyAir(o, vW), 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
}

export interface HeroMaterialOptions {
  color?: number;
  map?: THREE.Texture;
  roughness?: number;
  metalness?: number;
  fur?: number;
  rib?: number;
  opacity?: number;
  transparent?: boolean;
  doubleSide?: boolean;
  vertexColors?: boolean;
  emissive?: number;
  emissiveIntensity?: number;
}

export function createHeroMaterial(
  shared: SharedShaderUniforms,
  opts: HeroMaterialOptions = {},
): THREE.ShaderMaterial {
  const opacity = opts.opacity ?? 1.0;
  const transparent = opts.transparent ?? opacity < 0.99;
  return new THREE.ShaderMaterial({
    transparent,
    depthWrite: !transparent,
    side: opts.doubleSide ? THREE.DoubleSide : THREE.FrontSide,
    vertexColors: Boolean(opts.vertexColors),
    uniforms: {
      uTime: shared.uTime,
      uSunDir: shared.uSunDir,
      uSunCol: shared.uSunCol,
      uFillCol: shared.uFillCol,
      uBounceCol: shared.uBounceCol,
      uCam: shared.uCam,
      uHero: shared.uHero,
      uHeroF: shared.uHeroF,
      uSkim: shared.uSkim,
      tN: shared.tN,
      tBrush: shared.tBrush,
      tH: shared.tH,
      uHR: shared.uHR,
      uColor: { value: new THREE.Color(opts.color ?? 0xffffff) },
      uEmissive: { value: new THREE.Color(opts.emissive ?? 0x000000) },
      uEmissiveInt: { value: opts.emissiveIntensity ?? 0.0 },
      uRough: { value: opts.roughness ?? 0.5 },
      uMetal: { value: opts.metalness ?? 0.08 },
      uFur: { value: opts.fur ?? 0.0 },
      uRib: { value: opts.rib ?? 0.0 },
      uOpacity: { value: opacity },
      uHasMap: { value: opts.map ? 1.0 : 0.0 },
      tMap: { value: opts.map ?? shared.tBrush },
    },
    vertexShader: /* glsl */ `
      varying vec3 vW;
      varying vec3 vN;
      varying vec2 vU;
      varying vec3 vVCol;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vW = wp.xyz;
        vN = normalize(mat3(modelMatrix) * normal);
        vU = uv;
        #ifdef USE_COLOR
          vVCol = color;
        #else
          vVCol = vec3(1.0);
        #endif
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      ${GLSL_COMMON}
      uniform vec3 uColor;
      uniform vec3 uEmissive;
      uniform float uEmissiveInt;
      uniform float uRough;
      uniform float uMetal;
      uniform float uFur;
      uniform float uRib;
      uniform float uOpacity;
      uniform float uHasMap;
      uniform sampler2D tMap;
      varying vec3 vW;
      varying vec3 vN;
      varying vec2 vU;
      varying vec3 vVCol;

      void main() {
        vec3 n = normalize(vN);
        if (!gl_FrontFacing) n = -n;
        vec3 V = normalize(uCam - vW);

        vec3 base = uColor * vVCol;
        if (uHasMap > 0.5) {
          base *= texture(tMap, vU).rgb;
        }

        // Subtle painted brushstroke texture & wing fabric ribs
        float b = texture(tBrush, vU * 2.5 + vW.xz * 0.25).r - 0.5;
        base *= 1.0 + b * (0.06 + 0.08 * uFur);
        if (uRib > 0.01) {
          float ribWave = 0.5 + 0.5 * cos(vU.x * 56.0);
          base *= 0.94 + 0.09 * ribWave * uRib;
        }

        float ao = 0.80 + 0.20 * clamp(n.y, -0.3, 1.0);
        vec3 o = paintLit(base, n, 0.98, ao);

        // Specular reflection for painted dope lacquer, brass, & metal cylinders
        vec3 H = normalize(V + uSunDir);
        float shininess = mix(72.0, 8.0, clamp(uRough, 0.05, 1.0));
        float spec = pow(max(dot(n, H), 0.0), shininess) * (0.18 + 0.85 * uMetal + 0.25 * (1.0 - uRough));
        vec3 specTint = mix(vec3(1.0), base * 1.4, uMetal);
        o += uSunCol * specTint * spec * 0.48;

        // Sky reflection tint on glossy / metallic / glass parts
        float fres = pow(1.0 - max(dot(n, V), 0.0), 3.0);
        vec3 rDir = reflect(-V, n);
        rDir.y = max(rDir.y, 0.02);
        o = mix(o, skyGrad(rDir), fres * (0.14 + 0.42 * uMetal + 0.32 * (1.0 - uRough)) * (1.0 - uFur * 0.7));

        // Velvety warm sunlit fur rim wrap for cat pilot
        if (uFur > 0.01) {
          o += base * (uSunCol * 0.35 + uFillCol * 0.25) * fres * uFur * 1.15;
        }

        o += uEmissive * uEmissiveInt;
        gl_FragColor = vec4(applyAir(o, vW), uOpacity);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
}

