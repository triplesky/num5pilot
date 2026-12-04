import * as THREE from 'three';
import { clamp, lerp } from './spline';
import type { FlightSnapshot } from './flight';
import type { ProceduralTextures } from './textures';
import { SharedShaderUniforms, createHeroMaterial } from './shaders';

export interface CatPoseParams {
  dt: number;
  yaw: number;
  pitch: number;
  headRoll: number;
  roll: number;
  ear: number;
  duck: number;
  hold: number;
  tail: number;
  squint: number;
  wind: number;
}

function buildAirfoilWingGeometry(
  span: number,
  chord: number,
  thickness: number,
  bevel = 0.014,
): THREE.BufferGeometry {
  // Cambered Clark-Y-like airfoil cross-section in XY (X = chord -0.5..+0.5, Y = camber height),
  // extruded along span, then rotated so span = X, thickness = Y, chord = Z (-Z = leading edge, +Z = trailing edge).
  const shape = new THREE.Shape();
  const halfC = chord * 0.5;
  const steps = 16;
  shape.moveTo(-halfC, 0);
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const x = -halfC + t * chord;
    const yt =
      thickness *
      (1.48 * Math.sqrt(Math.max(t, 0.0001)) - 0.63 * t - 1.75 * t * t + 1.42 * t * t * t - 0.51 * t * t * t * t);
    const camber = 0.22 * thickness * Math.sin(Math.PI * Math.pow(t, 0.85));
    shape.lineTo(x, yt + camber);
  }
  for (let i = steps - 1; i >= 0; i--) {
    const t = i / steps;
    const x = -halfC + t * chord;
    const yt =
      thickness *
      (1.48 * Math.sqrt(Math.max(t, 0.0001)) - 0.63 * t - 1.75 * t * t + 1.42 * t * t * t - 0.51 * t * t * t * t);
    const camber = 0.22 * thickness * Math.sin(Math.PI * Math.pow(t, 0.85));
    shape.lineTo(x, -yt * 0.45 + camber * 0.35);
  }
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: span,
    bevelEnabled: true,
    bevelSegments: 2,
    steps: 1,
    bevelSize: bevel,
    bevelThickness: bevel,
  });
  geo.translate(0, 0, -span * 0.5);
  // Rotate so extrusion depth (Z) aligns with X span, airfoil chord (X) aligns with Z (-Z front -> +Z back)
  geo.rotateY(-Math.PI / 2);

  // Remap planar top-down UVs cleanly onto chord/span so wing insignia maps without distortion
  const pos = geo.attributes.position;
  const uvs = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    uvs[i * 2] = clamp(x / Math.max(span, 0.01) + 0.5, 0.01, 0.99);
    uvs[i * 2 + 1] = clamp(1 - (z / Math.max(chord, 0.01) + 0.5), 0.01, 0.99);
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.computeVertexNormals();
  return geo;
}

function buildPropBladeGeometry(length: number): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(0, -0.025);
  shape.quadraticCurveTo(length * 0.35, -0.105, length * 0.85, -0.065);
  shape.quadraticCurveTo(length * 1.02, 0, length * 0.85, 0.075);
  shape.quadraticCurveTo(length * 0.35, 0.11, 0, 0.028);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.024,
    bevelEnabled: true,
    bevelSegments: 2,
    steps: 1,
    bevelSize: 0.008,
    bevelThickness: 0.008,
  });
  geo.translate(0, 0, -0.012);
  // Rotate so blade extends along +Y
  geo.rotateZ(Math.PI / 2);
  geo.computeVertexNormals();
  return geo;
}

class ScarfEnd {
  readonly mesh: THREE.Mesh;
  readonly geo: THREE.BufferGeometry;
  readonly anchor: THREE.Vector3;
  readonly side: number;
  readonly length: number;
  readonly width: number;
  readonly segs = 14;
  readonly cols = 3;
  readonly p: THREE.Vector3[];
  readonly q: THREE.Vector3[];

  constructor(
    anchor: THREE.Vector3,
    side: number,
    length: number,
    width: number,
    mat: THREE.Material,
  ) {
    this.anchor = anchor;
    this.side = side;
    this.length = length;
    this.width = width;
    const count = this.segs * this.cols;
    const positions = new Float32Array(count * 3);
    const normals = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3);
    const uvs = new Float32Array(count * 2);
    const indices: number[] = [];

    const cRed = new THREE.Color(0xc42820);
    const cCream = new THREE.Color(0xf8e7c4);
    const cTmp = new THREE.Color();

    for (let m = 0; m < this.segs; m++) {
      const t = m / (this.segs - 1);
      const isStripe = Math.abs(Math.abs(t - 0.84) - 0.045) < 0.022;
      cTmp.copy(isStripe ? cCream : cRed);
      for (let c = 0; c < this.cols; c++) {
        const idx = m * this.cols + c;
        colors[idx * 3] = cTmp.r;
        colors[idx * 3 + 1] = cTmp.g;
        colors[idx * 3 + 2] = cTmp.b;
        uvs[idx * 2] = c / (this.cols - 1);
        uvs[idx * 2 + 1] = t;
        if (m > 0 && c > 0) {
          const i = (m - 1) * this.cols + c - 1;
          indices.push(i, i + 1, i + this.cols, i + 1, i + this.cols + 1, i + this.cols);
        }
      }
    }

    this.geo = new THREE.BufferGeometry();
    this.geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    this.geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
    this.geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    this.geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    this.geo.setIndex(indices);

    this.mesh = new THREE.Mesh(this.geo, mat);
    this.mesh.frustumCulled = false;

    this.p = Array.from(
      { length: this.segs },
      (_, m) =>
        new THREE.Vector3(
          anchor.x + side * m * 0.04,
          anchor.y + 0.015 * m,
          anchor.z + (m * length) / (this.segs - 1),
        ),
    );
    this.q = this.p.map((v) => v.clone());
  }
}

class ScarfRig {
  readonly group = new THREE.Group();
  private readonly ends: ScarfEnd[];
  private readonly mat: THREE.ShaderMaterial;
  private t = 0;
  private acc = 0;
  private readonly tmp = new THREE.Vector3();
  private readonly dir = new THREE.Vector3();
  private readonly binorm = new THREE.Vector3();
  private readonly normal = new THREE.Vector3();
  private readonly vPos = new THREE.Vector3();

  constructor(shared: SharedShaderUniforms) {
    this.mat = createHeroMaterial(shared, {
      color: 0xffffff,
      vertexColors: true,
      roughness: 0.84,
      metalness: 0.02,
      fur: 0.35,
      doubleSide: true,
    });

    const wrapMat = createHeroMaterial(shared, {
      color: 0xc42820,
      roughness: 0.82,
      metalness: 0.02,
      fur: 0.32,
    });
    const wrap = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.115, 10, 24), wrapMat);
    wrap.rotation.x = Math.PI / 2 - 0.1;
    wrap.position.set(0, 0.94, 0.02);
    this.group.add(wrap);

    const knot = new THREE.Mesh(new THREE.SphereGeometry(0.18, 12, 10), wrapMat);
    knot.position.set(0.16, 0.9, 0.36);
    this.group.add(knot);

    this.ends = [
      new ScarfEnd(new THREE.Vector3(-0.18, 0.92, 0.25), -1, 1.95, 0.25, this.mat),
      new ScarfEnd(new THREE.Vector3(0.12, 0.9, 0.3), 1, 1.58, 0.21, this.mat),
    ];
    for (const end of this.ends) {
      this.group.add(end.mesh);
    }
  }

  step(dt: number, windSpeed: number, accelX: number, accelY: number) {
    const ax = clamp(accelX, -9, 5);
    const ay = clamp(accelY, -9, 5);
    this.acc = Math.min(this.acc + dt, 0.05);
    const subDt = 1 / 120;

    while (this.acc >= subDt) {
      this.acc -= subDt;
      this.t += subDt;
      for (let ei = 0; ei < this.ends.length; ei++) {
        const end = this.ends[ei];
        const segLen = end.length / (end.segs - 1);
        for (let i = 1; i < end.segs; i++) {
          const p = end.p[i];
          const q = end.q[i];
          const frac = i / (end.segs - 1);
          this.tmp.subVectors(p, q).multiplyScalar(0.972);
          q.copy(p);
          const phase = this.t * (8.5 + ei) - frac * 8.5 + ei * 2;
          p.add(this.tmp);
          p.x +=
            subDt *
            subDt *
            (windSpeed * (end.side * 0.52 + 0.6 * Math.sin(phase) * (0.25 + frac)) + ax);
          p.y +=
            subDt *
            subDt *
            (windSpeed * (0.16 + 0.44 * Math.sin(phase * 0.83 + 1.3) * (0.2 + frac)) - 5 + ay);
          p.z += subDt * subDt * windSpeed * (1 + 0.2 * Math.sin(phase * 1.7));
        }

        for (let iter = 0; iter < 5; iter++) {
          end.p[0].copy(end.anchor);
          for (let i = 1; i < end.segs; i++) {
            const p0 = end.p[i - 1];
            const p1 = end.p[i];
            this.tmp.subVectors(p1, p0);
            const len = this.tmp.length() || 1e-5;
            const diff = (len - segLen) / len;
            if (i === 1) {
              p1.addScaledVector(this.tmp, -diff);
            } else {
              p0.addScaledVector(this.tmp, diff * 0.5);
              p1.addScaledVector(this.tmp, -diff * 0.5);
            }
          }
          for (let i = 1; i < end.segs; i++) {
            const p = end.p[i];
            if (p.z < end.anchor.z + 0.1) p.z = end.anchor.z + 0.1;
            if (p.y < 0.78) p.y = 0.78;
          }
        }
      }
    }

    for (let ei = 0; ei < this.ends.length; ei++) {
      const end = this.ends[ei];
      const posArr = end.geo.attributes.position.array as Float32Array;
      const nrmArr = end.geo.attributes.normal.array as Float32Array;
      for (let i = 0; i < end.segs; i++) {
        const pPrev = end.p[Math.max(0, i - 1)];
        const pNext = end.p[Math.min(end.segs - 1, i + 1)];
        this.dir.subVectors(pNext, pPrev).normalize();
        const frac = i / (end.segs - 1);
        const twist = 0.5 + 0.85 * Math.sin(this.t * 4.1 - frac * 4.6 + ei * 2) * frac;
        this.binorm.set(Math.cos(twist), Math.sin(twist), 0);
        this.binorm.addScaledVector(this.dir, -this.dir.dot(this.binorm)).normalize();
        this.normal.crossVectors(this.binorm, this.dir).normalize();

        const halfW = end.width * (0.55 + 0.45 * Math.min(1, frac * 4));
        for (let c = 0; c < end.cols; c++) {
          const u = c / (end.cols - 1) - 0.5;
          const ripple = 0.045 * Math.sin(u * 9 + frac * 9 - this.t * 11) * (0.4 + frac);
          this.vPos
            .copy(end.p[i])
            .addScaledVector(this.binorm, u * halfW)
            .addScaledVector(this.normal, ripple);
          const off = (i * end.cols + c) * 3;
          posArr[off] = this.vPos.x;
          posArr[off + 1] = this.vPos.y;
          posArr[off + 2] = this.vPos.z;
          nrmArr[off] = this.normal.x;
          nrmArr[off + 1] = this.normal.y;
          nrmArr[off + 2] = this.normal.z;
        }
      }
      end.geo.attributes.position.needsUpdate = true;
      end.geo.attributes.normal.needsUpdate = true;
    }
  }
}

class CatPilotModel {
  readonly group = new THREE.Group();
  private readonly torso = new THREE.Group();
  private readonly head = new THREE.Group();
  private readonly earL = new THREE.Group();
  private readonly earR = new THREE.Group();
  private readonly pawL = new THREE.Group();
  private readonly pawR = new THREE.Group();
  private readonly tail = new THREE.Group();
  private readonly eyeL: THREE.Mesh;
  private readonly eyeR: THREE.Mesh;

  constructor(shared: SharedShaderUniforms) {
    const gingerMat = createHeroMaterial(shared, {
      color: 0xe87b2a,
      roughness: 0.78,
      metalness: 0.02,
      fur: 0.85,
    });
    const stripeMat = createHeroMaterial(shared, {
      color: 0xb24a12,
      roughness: 0.82,
      metalness: 0.02,
      fur: 0.7,
    });
    const creamMat = createHeroMaterial(shared, {
      color: 0xfff3dd,
      roughness: 0.76,
      metalness: 0.02,
      fur: 0.85,
    });
    const leatherMat = createHeroMaterial(shared, {
      color: 0x563222,
      roughness: 0.56,
      metalness: 0.08,
    });
    const stitchMat = createHeroMaterial(shared, {
      color: 0xc29864,
      roughness: 0.72,
      metalness: 0.04,
    });
    const brassMat = createHeroMaterial(shared, {
      color: 0xe6ae42,
      roughness: 0.24,
      metalness: 0.84,
    });
    const lensMat = createHeroMaterial(shared, {
      color: 0xc8eef8,
      roughness: 0.1,
      metalness: 0.15,
      opacity: 0.82,
      transparent: true,
    });
    const darkMat = createHeroMaterial(shared, {
      color: 0x1a1516,
      roughness: 0.18,
      metalness: 0.12,
    });
    const eyeShineMat = createHeroMaterial(shared, {
      color: 0xffffff,
      emissive: 0xffffff,
      emissiveIntensity: 0.75,
      roughness: 0.1,
    });
    const pinkMat = createHeroMaterial(shared, {
      color: 0xec8090,
      roughness: 0.52,
      metalness: 0.02,
      fur: 0.4,
    });
    const whiskerMat = createHeroMaterial(shared, {
      color: 0xfef8ec,
      roughness: 0.45,
      metalness: 0.05,
    });

    // Sculpted Torso + cream bib + dorsal tabby stripes
    const body = new THREE.Mesh(new THREE.SphereGeometry(0.47, 20, 16), gingerMat);
    body.scale.set(1.02, 1.15, 0.94);
    body.position.set(0, 0.48, 0.05);
    this.torso.add(body);

    const chest = new THREE.Mesh(new THREE.SphereGeometry(0.33, 16, 12), creamMat);
    chest.scale.set(0.86, 1.06, 0.74);
    chest.position.set(0, 0.52, -0.2);
    this.torso.add(chest);

    for (let i = 0; i < 3; i++) {
      const band = new THREE.Mesh(new THREE.TorusGeometry(0.42 - i * 0.03, 0.035, 6, 16, Math.PI * 0.65), stripeMat);
      band.position.set(0, 0.34 + i * 0.14, 0.14);
      band.rotation.set(Math.PI * 0.5, 0, Math.PI * 0.18);
      this.torso.add(band);
    }

    this.group.add(this.torso);

    // Head assembly
    this.head.position.set(0, 1.18, 0);
    this.torso.add(this.head);

    const cranium = new THREE.Mesh(new THREE.SphereGeometry(0.56, 24, 18), gingerMat);
    cranium.scale.set(1.13, 0.96, 1.02);
    cranium.position.set(0, 0.26, 0);
    this.head.add(cranium);

    // Sculpted nose bridge + cream muzzle pads + chin puff
    const bridge = new THREE.Mesh(new THREE.CapsuleGeometry(0.085, 0.16, 6, 10), gingerMat);
    bridge.position.set(0, 0.26, -0.5);
    bridge.rotation.x = 0.42;
    this.head.add(bridge);

    const chin = new THREE.Mesh(new THREE.SphereGeometry(0.13, 12, 10), creamMat);
    chin.scale.set(1.15, 0.72, 0.95);
    chin.position.set(0, 0.06, -0.49);
    this.head.add(chin);

    for (const side of [-1, 1]) {
      const cheek = new THREE.Mesh(new THREE.SphereGeometry(0.25, 16, 12), creamMat);
      cheek.position.set(side * 0.26, 0.12, -0.34);
      this.head.add(cheek);

      const muzzle = new THREE.Mesh(new THREE.SphereGeometry(0.145, 14, 10), creamMat);
      muzzle.position.set(side * 0.1, 0.14, -0.53);
      this.head.add(muzzle);

      // Cheek tabby stripes
      for (const hOff of [-0.04, 0.04]) {
        const ckStripe = new THREE.Mesh(new THREE.CapsuleGeometry(0.018, 0.12, 4, 6), stripeMat);
        ckStripe.position.set(side * 0.46, 0.19 + hOff, -0.26);
        ckStripe.rotation.z = side * 1.25;
        ckStripe.rotation.y = side * 0.45;
        this.head.add(ckStripe);
      }

      // 3 sleek whiskers per cheek curving back slightly in the slipstream
      for (let wi = 0; wi < 3; wi++) {
        const wLen = 0.28 + (wi === 1 ? 0.06 : 0);
        const wCurve = new THREE.CatmullRomCurve3([
          new THREE.Vector3(side * 0.16, 0.15 + (wi - 1) * 0.025, -0.56),
          new THREE.Vector3(side * (0.16 + wLen * 0.55), 0.14 + (wi - 1) * 0.038, -0.52),
          new THREE.Vector3(side * (0.16 + wLen), 0.11 + (wi - 1) * 0.052, -0.44),
        ]);
        const whisker = new THREE.Mesh(new THREE.TubeGeometry(wCurve, 6, 0.0075, 4, false), whiskerMat);
        this.head.add(whisker);
      }
    }

    // Triangular sculpted pink nose
    const nose = new THREE.Mesh(new THREE.SphereGeometry(0.068, 12, 10), pinkMat);
    nose.scale.set(1.25, 0.85, 0.9);
    nose.position.set(0, 0.2, -0.59);
    this.head.add(nose);

    // Expressive glossy eyes with specular catchlight glint
    const eyeGeo = new THREE.SphereGeometry(0.088, 14, 12);
    this.eyeL = new THREE.Mesh(eyeGeo, darkMat);
    this.eyeL.position.set(-0.22, 0.31, -0.5);
    const shineL = new THREE.Mesh(new THREE.SphereGeometry(0.026, 8, 6), eyeShineMat);
    shineL.position.set(0.03, 0.035, -0.072);
    this.eyeL.add(shineL);
    this.head.add(this.eyeL);

    this.eyeR = new THREE.Mesh(eyeGeo, darkMat);
    this.eyeR.position.set(0.22, 0.31, -0.5);
    const shineR = new THREE.Mesh(new THREE.SphereGeometry(0.026, 8, 6), eyeShineMat);
    shineR.position.set(0.03, 0.035, -0.072);
    this.eyeR.add(shineR);
    this.head.add(this.eyeR);

    // Tabby forehead marks
    for (const side of [-1, 0, 1]) {
      const stripe = new THREE.Mesh(new THREE.CapsuleGeometry(0.022, 0.09, 4, 6), stripeMat);
      stripe.position.set(side * 0.11, 0.52, -0.44);
      stripe.rotation.x = -0.48;
      this.head.add(stripe);
    }

    // Stitched leather aviator cap + side ear-flaps + chin strap + goggle strap
    const cap = new THREE.Mesh(
      new THREE.SphereGeometry(0.585, 22, 14, 0, Math.PI * 2, 0, Math.PI * 0.54),
      leatherMat,
    );
    cap.scale.set(1.13, 0.96, 1.03);
    cap.position.set(0, 0.29, 0.04);
    cap.rotation.x = 0.24;
    this.head.add(cap);

    // Center stitched leather seam ridge along helmet crown
    const seam = new THREE.Mesh(new THREE.TorusGeometry(0.59, 0.018, 6, 20, Math.PI * 0.92), stitchMat);
    seam.rotation.y = Math.PI / 2;
    seam.rotation.x = -0.15;
    seam.position.set(0, 0.28, 0.03);
    this.head.add(seam);

    // Goggle leather strap wrapping helmet
    const strap = new THREE.Mesh(new THREE.TorusGeometry(0.575, 0.034, 6, 26), leatherMat);
    strap.scale.set(1.12, 1, 1.02);
    strap.rotation.x = Math.PI / 2 + 0.16;
    strap.position.set(0, 0.45, 0.02);
    this.head.add(strap);

    // Leather cheek flaps + brass snaps + chin strap
    for (const side of [-1, 1]) {
      const flap = new THREE.Mesh(new THREE.SphereGeometry(0.18, 12, 10), leatherMat);
      flap.scale.set(0.32, 1.35, 0.78);
      flap.position.set(side * 0.59, 0.12, 0.04);
      flap.rotation.z = -side * 0.12;
      this.head.add(flap);

      const snap = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.03, 10), brassMat);
      snap.rotation.z = Math.PI / 2;
      snap.position.set(side * 0.64, 0.18, 0.04);
      this.head.add(snap);
    }

    // Brass goggles + nose bridge + sky-tinted curved lenses
    const goggleBridge = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.14, 8), brassMat);
    goggleBridge.rotation.z = Math.PI / 2;
    goggleBridge.position.set(0, 0.53, -0.48);
    this.head.add(goggleBridge);

    for (const side of [-1, 1]) {
      const rim = new THREE.Mesh(new THREE.TorusGeometry(0.142, 0.03, 10, 20), brassMat);
      rim.position.set(side * 0.21, 0.53, -0.44);
      rim.rotation.x = -0.45;
      rim.rotation.y = side * 0.16;
      this.head.add(rim);

      const glass = new THREE.Mesh(new THREE.CylinderGeometry(0.126, 0.126, 0.032, 18), lensMat);
      glass.rotation.x = Math.PI / 2 - 0.45;
      glass.rotation.z = -side * 0.16;
      glass.position.set(side * 0.21, 0.53, -0.44);
      this.head.add(glass);
    }

    // Expressive ears with pink insides & fluffy cream inner ear tufts
    const makeEar = (side: number, container: THREE.Group) => {
      container.position.set(side * 0.36, 0.62, 0.02);
      const outer = new THREE.Mesh(new THREE.ConeGeometry(0.185, 0.44, 14), gingerMat);
      outer.position.set(side * 0.08, 0.18, 0);
      outer.rotation.z = -side * 0.34;
      container.add(outer);

      const inner = new THREE.Mesh(new THREE.ConeGeometry(0.105, 0.29, 12), pinkMat);
      inner.position.set(side * 0.08, 0.16, -0.055);
      inner.rotation.z = -side * 0.34;
      container.add(inner);

      const tuft = new THREE.Mesh(new THREE.ConeGeometry(0.06, 0.14, 8), creamMat);
      tuft.position.set(side * 0.06, 0.07, -0.09);
      tuft.rotation.z = -side * 0.68;
      container.add(tuft);

      this.head.add(container);
    };
    makeEar(-1, this.earL);
    makeEar(1, this.earR);

    // Front Paws gripping cockpit rim + subtle pink toe-bean pads
    const makePaw = (side: number, container: THREE.Group) => {
      container.position.set(side * 0.34, 0.72, -0.14);
      const arm = new THREE.Mesh(new THREE.CapsuleGeometry(0.11, 0.36, 6, 12), gingerMat);
      arm.rotation.x = Math.PI * 0.35;
      arm.position.set(side * 0.06, -0.06, -0.22);
      container.add(arm);

      const mitt = new THREE.Mesh(new THREE.SphereGeometry(0.135, 12, 10), creamMat);
      mitt.position.set(side * 0.08, -0.06, -0.44);
      container.add(mitt);

      for (let t = -1; t <= 1; t++) {
        const toe = new THREE.Mesh(new THREE.SphereGeometry(0.036, 8, 6), pinkMat);
        toe.position.set(side * 0.08 + t * 0.042, -0.11, -0.53);
        container.add(toe);
      }
      this.torso.add(container);
    };
    makePaw(-1, this.pawL);
    makePaw(1, this.pawR);

    // Sculpted S-curve Cat Tail with cream tip & tabby stripe bands
    this.tail.position.set(0, 0.3, 0.36);
    const tailCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(0, 0.18, 0.25),
      new THREE.Vector3(0, 0.48, 0.45),
      new THREE.Vector3(0, 0.66, 0.34),
    ]);
    const tailBody = new THREE.Mesh(new THREE.TubeGeometry(tailCurve, 14, 0.082, 10, false), gingerMat);
    this.tail.add(tailBody);
    const tailTip = new THREE.Mesh(new THREE.SphereGeometry(0.088, 10, 8), creamMat);
    tailTip.position.set(0, 0.67, 0.34);
    this.tail.add(tailTip);
    this.torso.add(this.tail);

    this.group.scale.setScalar(0.62);
  }

  pose(time: number, p: CatPoseParams) {
    this.torso.position.y = -p.duck * 0.22;
    this.torso.rotation.z = -p.roll * 0.18;

    this.head.rotation.set(
      p.pitch + 0.04 * Math.sin(time * 1.4),
      p.yaw,
      p.headRoll,
      'YXZ',
    );

    const earFlap = p.ear * (0.28 + 0.12 * Math.sin(time * (14 + p.wind * 12)));
    this.earL.rotation.x = earFlap;
    this.earR.rotation.x = earFlap * 0.92;

    const eyeSquint = clamp(1 - p.squint * 0.72, 0.22, 1);
    this.eyeL.scale.y = eyeSquint;
    this.eyeR.scale.y = eyeSquint;

    const grip = lerp(0, 0.28, p.hold);
    this.pawL.rotation.x = -grip;
    this.pawR.rotation.x = -grip;

    this.tail.rotation.z = p.tail * 0.55 + 0.22 * Math.sin(time * 2.2);
  }
}

export class HeroBiplane {
  readonly group = new THREE.Group();
  private readonly rig = new THREE.Group();
  private readonly prop = new THREE.Group();
  private readonly propDisc: THREE.Mesh;
  private readonly rudder = new THREE.Group();
  private readonly elevator = new THREE.Group();
  private readonly ailerons: Array<{ mesh: THREE.Object3D; side: number }> = [];
  private readonly cat: CatPilotModel;
  private readonly scarf: ScarfRig;
  private propAngle = 0;
  private tailSway = 0;
  private holdBlend = 0;
  private prevVel: THREE.Vector3 | null = null;
  private readonly accelLocal = new THREE.Vector3();
  private readonly invQuat = new THREE.Quaternion();

  constructor(textures: ProceduralTextures, shared: SharedShaderUniforms) {
    this.group.add(this.rig);
    this.cat = new CatPilotModel(shared);
    this.scarf = new ScarfRig(shared);

    const redMat = createHeroMaterial(shared, {
      color: 0xd22a22,
      roughness: 0.38,
      metalness: 0.12,
      rib: 0.45,
    });
    const fuseRedMat = createHeroMaterial(shared, {
      color: 0xd22a22,
      roughness: 0.34,
      metalness: 0.14,
    });
    const wingMat = createHeroMaterial(shared, {
      color: 0xffffff,
      map: textures.numberFiveWing,
      roughness: 0.42,
      metalness: 0.08,
      rib: 0.65,
    });
    const tailMat = createHeroMaterial(shared, {
      color: 0xffffff,
      map: textures.numberFiveTail,
      roughness: 0.44,
      metalness: 0.08,
    });
    const creamMat = createHeroMaterial(shared, {
      color: 0xf6e6c4,
      roughness: 0.5,
      metalness: 0.06,
    });
    const strutMat = createHeroMaterial(shared, {
      color: 0xb9743a,
      roughness: 0.58,
      metalness: 0.1,
    });
    const metalMat = createHeroMaterial(shared, {
      color: 0x767a88,
      roughness: 0.28,
      metalness: 0.74,
    });
    const darkMetalMat = createHeroMaterial(shared, {
      color: 0x45404b,
      roughness: 0.34,
      metalness: 0.66,
    });
    const bronzeExhaustMat = createHeroMaterial(shared, {
      color: 0xa46c48,
      roughness: 0.38,
      metalness: 0.64,
    });
    const tireMat = createHeroMaterial(shared, {
      color: 0x36313c,
      roughness: 0.84,
      metalness: 0.04,
    });
    const woodPropMat = createHeroMaterial(shared, {
      color: 0x8e4b26,
      roughness: 0.34,
      metalness: 0.12,
    });
    const brassMat = createHeroMaterial(shared, {
      color: 0xe6ae48,
      roughness: 0.24,
      metalness: 0.84,
    });
    const leatherMat = createHeroMaterial(shared, {
      color: 0x4e2c22,
      roughness: 0.64,
      metalness: 0.05,
    });
    const darkWellMat = createHeroMaterial(shared, {
      color: 0x241715,
      roughness: 0.9,
      metalness: 0.02,
    });
    const glassMat = createHeroMaterial(shared, {
      color: 0xd9f2f4,
      roughness: 0.1,
      metalness: 0.12,
      opacity: 0.45,
      transparent: true,
      doubleSide: true,
    });
    const wireMat = createHeroMaterial(shared, {
      color: 0xe9dfc8,
      roughness: 0.4,
      metalness: 0.55,
    });
    const dialMat = createHeroMaterial(shared, {
      color: 0xf8f0d8,
      emissive: 0xffe4a8,
      emissiveIntensity: 0.25,
      roughness: 0.3,
    });
    const navPortMat = createHeroMaterial(shared, {
      color: 0xff3b30,
      emissive: 0xff2820,
      emissiveIntensity: 0.75,
      roughness: 0.18,
    });
    const navStarboardMat = createHeroMaterial(shared, {
      color: 0x38e06c,
      emissive: 0x28d05c,
      emissiveIntensity: 0.75,
      roughness: 0.18,
    });

    // 1. Fuselage sculpted via LatheGeometry (nose at -Z, tail at +Z)
    const fusePts = [
      new THREE.Vector2(0.0, -1.62),
      new THREE.Vector2(0.56, -1.52),
      new THREE.Vector2(0.72, -1.15),
      new THREE.Vector2(0.76, -0.35),
      new THREE.Vector2(0.72, 0.32),
      new THREE.Vector2(0.62, 0.92),
      new THREE.Vector2(0.42, 1.52),
      new THREE.Vector2(0.24, 2.06),
      new THREE.Vector2(0.11, 2.45),
      new THREE.Vector2(0.0, 2.54),
    ];
    const fuseGeo = new THREE.LatheGeometry(fusePts, 28);
    fuseGeo.rotateX(Math.PI / 2);
    const fuselage = new THREE.Mesh(fuseGeo, fuseRedMat);
    fuselage.position.y = 0.22;
    this.rig.add(fuselage);

    // Cream fuselage stripe band hugging the Lathe profile cleanly
    const noseBand = new THREE.Mesh(
      new THREE.CylinderGeometry(0.722, 0.672, 0.14, 28, 1, true),
      creamMat,
    );
    noseBand.rotation.x = Math.PI / 2;
    noseBand.position.set(0, 0.22, -1.2);
    this.rig.add(noseBand);

    // Cockpit leather rim, instrument panel dial, control stick & brass-framed windscreen
    const coaming = new THREE.Mesh(new THREE.TorusGeometry(0.48, 0.075, 10, 26), leatherMat);
    coaming.rotation.x = Math.PI / 2;
    coaming.position.set(0, 0.88, 0.56);
    this.rig.add(coaming);

    const cockpitWell = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.46, 0.2, 20), darkWellMat);
    cockpitWell.position.set(0, 0.78, 0.56);
    this.rig.add(cockpitWell);

    // Cockpit compass/altimeter gauge & control stick
    const gaugeRim = new THREE.Mesh(new THREE.TorusGeometry(0.085, 0.015, 6, 14), brassMat);
    gaugeRim.position.set(-0.12, 0.9, 0.26);
    gaugeRim.rotation.x = -0.3;
    this.rig.add(gaugeRim);
    const gaugeFace = new THREE.Mesh(new THREE.CircleGeometry(0.075, 14), dialMat);
    gaugeFace.position.set(-0.12, 0.9, 0.265);
    gaugeFace.rotation.x = -0.3;
    this.rig.add(gaugeFace);

    const stick = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.032, 0.28, 8), darkMetalMat);
    stick.position.set(0, 0.86, 0.34);
    stick.rotation.x = 0.25;
    this.rig.add(stick);

    const windscreen = new THREE.Mesh(
      new THREE.CylinderGeometry(0.48, 0.52, 0.34, 18, 1, true, -Math.PI * 0.4, Math.PI * 0.8),
      glassMat,
    );
    windscreen.position.set(0, 1.0, 0.34);
    windscreen.rotation.y = Math.PI;
    windscreen.rotation.x = 0.32;
    this.rig.add(windscreen);

    const screenArch = new THREE.Mesh(
      new THREE.TorusGeometry(0.485, 0.016, 6, 18, Math.PI * 0.8),
      brassMat,
    );
    screenArch.position.set(0, 1.15, 0.39);
    screenArch.rotation.x = Math.PI * 0.5 + 0.32;
    screenArch.rotation.z = -Math.PI * 0.4;
    this.rig.add(screenArch);

    // 2. Radial 7-cylinder nose engine with stacked cooling fins & curved exhaust pipes
    const cowl = new THREE.Mesh(new THREE.TorusGeometry(0.54, 0.085, 14, 28), creamMat);
    cowl.position.set(0, 0.22, -1.54);
    this.rig.add(cowl);

    const engineCore = new THREE.Mesh(
      new THREE.CylinderGeometry(0.3, 0.34, 0.3, 20),
      darkMetalMat,
    );
    engineCore.rotation.x = Math.PI / 2;
    engineCore.position.set(0, 0.22, -1.7);
    this.rig.add(engineCore);

    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * Math.PI * 2 + 0.44;
      const cylGroup = new THREE.Group();
      cylGroup.position.set(Math.sin(a) * 0.32, 0.22 + Math.cos(a) * 0.32, -1.68);
      cylGroup.rotation.z = -a;
      const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.095, 0.095, 0.34, 12), metalMat);
      cylGroup.add(barrel);
      for (const fy of [-0.08, 0.0, 0.08]) {
        const fin = new THREE.Mesh(new THREE.CylinderGeometry(0.125, 0.125, 0.022, 12), darkMetalMat);
        fin.position.y = fy;
        cylGroup.add(fin);
      }
      const rockerCap = new THREE.Mesh(new THREE.SphereGeometry(0.082, 10, 8), darkMetalMat);
      rockerCap.position.y = 0.18;
      cylGroup.add(rockerCap);
      this.rig.add(cylGroup);
    }

    for (const side of [-1, 1]) {
      const exCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(side * 0.48, -0.06, -1.62),
        new THREE.Vector3(side * 0.66, -0.16, -1.35),
        new THREE.Vector3(side * 0.68, -0.18, -0.78),
      ]);
      const exhaust = new THREE.Mesh(new THREE.TubeGeometry(exCurve, 10, 0.046, 8, false), bronzeExhaustMat);
      this.rig.add(exhaust);
    }

    // 3. Tapered airfoil Propeller Blades, stepped Brass Spinner & motion-blur disc
    this.prop.position.set(0, 0.22, -1.9);
    const spinnerPts = [
      new THREE.Vector2(0.17, -0.06),
      new THREE.Vector2(0.16, 0.04),
      new THREE.Vector2(0.09, 0.16),
      new THREE.Vector2(0.0, 0.22),
    ];
    const spinnerGeo = new THREE.LatheGeometry(spinnerPts, 18);
    spinnerGeo.rotateX(-Math.PI / 2);
    this.prop.add(new THREE.Mesh(spinnerGeo, brassMat));

    const bladeGeo = buildPropBladeGeometry(1.06);
    for (const dir of [-1, 1]) {
      const blade = new THREE.Mesh(bladeGeo, woodPropMat);
      if (dir < 0) blade.rotation.z = Math.PI;
      blade.rotation.y = dir * 0.24;
      this.prop.add(blade);
    }
    this.rig.add(this.prop);

    this.propDisc = new THREE.Mesh(
      new THREE.RingGeometry(0.18, 1.08, 36),
      createHeroMaterial(shared, {
        color: 0xf4cfa0,
        opacity: 0.18,
        transparent: true,
        doubleSide: true,
        roughness: 0.35,
      }),
    );
    this.propDisc.position.set(0, 0.22, -1.93);
    this.rig.add(this.propDisc);

    // 4. Sculpted Airfoil-Cambered Upper & Lower Biplane Wings + Ribs + Nav Lights
    const upperZ = -0.68;
    const upperCenterGeo = buildAirfoilWingGeometry(2.4, 1.08, 0.092);
    const upperWingCenter = new THREE.Mesh(upperCenterGeo, redMat);
    upperWingCenter.position.set(0, 1.78, upperZ);
    this.rig.add(upperWingCenter);

    const upperPanelGeo = buildAirfoilWingGeometry(2.1, 1.08, 0.088);
    const lowerPanelGeo = buildAirfoilWingGeometry(2.7, 1.02, 0.086);
    const ribGeo = new THREE.BoxGeometry(0.024, 0.012, 0.88);

    for (const side of [-1, 1]) {
      const upPanel = new THREE.Mesh(upperPanelGeo, wingMat);
      upPanel.position.set(side * 2.15, 1.84, upperZ);
      upPanel.rotation.z = side * 0.045;
      this.rig.add(upPanel);

      // Subtle raised wing ribs across upper wing panels
      for (const rOff of [-0.65, 0.0, 0.65]) {
        const rib = new THREE.Mesh(ribGeo, redMat);
        rib.position.set(side * 2.15 + rOff, 1.882 + side * rOff * 0.045, upperZ);
        rib.rotation.z = side * 0.045;
        this.rig.add(rib);
      }

      const upTip = new THREE.Mesh(new THREE.CylinderGeometry(0.52, 0.52, 0.088, 16), redMat);
      upTip.scale.set(0.62, 1, 1);
      upTip.position.set(side * 3.18, 1.885, upperZ);
      upTip.rotation.z = side * 0.045;
      this.rig.add(upTip);

      // Wingtip navigation lights (port red, starboard emerald)
      const navLight = new THREE.Mesh(
        new THREE.SphereGeometry(0.055, 10, 8),
        side < 0 ? navPortMat : navStarboardMat,
      );
      navLight.position.set(side * 3.5, 1.9, upperZ - 0.14);
      this.rig.add(navLight);

      const lowPanel = new THREE.Mesh(lowerPanelGeo, redMat);
      lowPanel.position.set(side * 1.68, 0.05, -0.2);
      lowPanel.rotation.z = side * 0.075;
      this.rig.add(lowPanel);

      const lowTip = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.5, 0.086, 16), creamMat);
      lowTip.scale.set(0.55, 1, 1);
      lowTip.position.set(side * 3.0, 0.15, -0.2);
      lowTip.rotation.z = side * 0.075;
      this.rig.add(lowTip);

      // Animated Airfoil Ailerons
      const ailUp = new THREE.Mesh(buildAirfoilWingGeometry(1.1, 0.24, 0.045, 0.008), creamMat);
      ailUp.position.set(side * 2.25, 1.83, upperZ + 0.62);
      ailUp.rotation.z = side * 0.045;
      this.rig.add(ailUp);
      this.ailerons.push({ mesh: ailUp, side });

      const ailLow = new THREE.Mesh(buildAirfoilWingGeometry(1.0, 0.24, 0.045, 0.008), creamMat);
      ailLow.position.set(side * 2.1, 0.07, 0.38);
      ailLow.rotation.z = side * 0.075;
      this.rig.add(ailLow);
      this.ailerons.push({ mesh: ailLow, side });

      // Struts & cross bracing wires
      for (const zOff of [-0.94, -0.32]) {
        const strut = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.036, 1.72, 8), strutMat);
        strut.position.set(side * 1.92, 0.94, zOff);
        strut.rotation.x = 0.21;
        this.rig.add(strut);
      }

      const centerStrutF = new THREE.Mesh(new THREE.CylinderGeometry(0.034, 0.034, 1.14, 8), strutMat);
      centerStrutF.position.set(side * 0.45, 1.26, -1.04);
      centerStrutF.rotation.z = -side * 0.13;
      this.rig.add(centerStrutF);

      const centerStrutR = new THREE.Mesh(new THREE.CylinderGeometry(0.034, 0.034, 1.14, 8), strutMat);
      centerStrutR.position.set(side * 0.45, 1.26, -0.52);
      centerStrutR.rotation.z = -side * 0.13;
      this.rig.add(centerStrutR);

      const wire = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.011, 2.24, 6), wireMat);
      wire.position.set(side * 1.24, 0.94, -0.68);
      wire.rotation.z = side * 0.64;
      this.rig.add(wire);

      // Landing gear struts + rubber tires + painted wheel caps
      for (const zLeg of [-0.95, -0.25]) {
        const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.9, 8), strutMat);
        leg.position.set(side * 0.56, -0.58, zLeg);
        leg.rotation.z = side * 0.34;
        leg.rotation.x = zLeg < -0.5 ? -0.2 : 0.45;
        this.rig.add(leg);
      }
      const tire = new THREE.Mesh(new THREE.TorusGeometry(0.28, 0.1, 12, 22), tireMat);
      tire.rotation.y = Math.PI / 2;
      tire.position.set(side * 0.84, -0.98, -0.78);
      this.rig.add(tire);

      const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.14, 16), fuseRedMat);
      hub.rotation.z = Math.PI / 2;
      hub.position.set(side * 0.84, -0.98, -0.78);
      this.rig.add(hub);
    }

    const axle = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 1.66, 8), metalMat);
    axle.rotation.z = Math.PI / 2;
    axle.position.set(0, -0.98, -0.78);
    this.rig.add(axle);

    const tailWheel = new THREE.Mesh(new THREE.SphereGeometry(0.075, 10, 8), tireMat);
    tailWheel.position.set(0, -0.02, 2.48);
    this.rig.add(tailWheel);

    // 5. Airfoil Tail Stabilizer, Elevator, Vertical Fin & Rudder
    const hStab = new THREE.Mesh(buildAirfoilWingGeometry(2.1, 0.62, 0.055, 0.01), fuseRedMat);
    hStab.position.set(0, 0.38, 2.02);
    this.rig.add(hStab);

    this.elevator.position.set(0, 0.38, 2.34);
    const elevMesh = new THREE.Mesh(buildAirfoilWingGeometry(2.05, 0.34, 0.042, 0.008), creamMat);
    elevMesh.position.z = 0.14;
    this.elevator.add(elevMesh);
    this.rig.add(this.elevator);

    const vFin = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.84, 0.58), tailMat);
    vFin.position.set(0, 0.82, 1.98);
    this.rig.add(vFin);

    this.rudder.position.set(0, 0.82, 2.26);
    const rudMesh = new THREE.Mesh(new THREE.BoxGeometry(0.068, 0.88, 0.32), fuseRedMat);
    rudMesh.position.z = 0.15;
    this.rudder.add(rudMesh);
    this.rig.add(this.rudder);

    // 6. Seat Cat Pilot + Flowing Scarf
    const seat = new THREE.Group();
    seat.position.set(0, 0.48, 0.58);
    this.cat.group.scale.setScalar(0.68);
    this.scarf.group.scale.setScalar(0.68);
    seat.add(this.cat.group);
    seat.add(this.scarf.group);
    this.rig.add(seat);
  }

  update(dt: number, state: FlightSnapshot, elapsedTime: number) {
    const hoverBob = 0.075 * Math.sin(elapsedTime * 2.9) + 0.04 * Math.sin(elapsedTime * 5.3 + 1);
    this.group.position.set(state.p.x, state.p.y, state.p.z);
    this.group.rotation.set(state.pitch, state.yaw, state.roll, 'YXZ');

    const boostVib = 0.01 + 0.02 * state.boost;
    this.rig.position.set(
      0.03 * Math.sin(elapsedTime * 2.2),
      hoverBob * (state.hover ? 0.3 : 1),
      0,
    );
    this.rig.rotation.set(
      0.018 * Math.sin(elapsedTime * 3.1) + boostVib * 0.5 * Math.sin(elapsedTime * 47),
      0.012 * Math.sin(elapsedTime * 1.9),
      0.035 * Math.sin(elapsedTime * 2.4) + boostVib * Math.sin(elapsedTime * 53),
      'YXZ',
    );
    this.group.updateMatrixWorld(true);

    this.propAngle += dt * (9 + 42 * state.thr);
    this.prop.rotation.z = this.propAngle;
    this.propDisc.rotation.z = -this.propAngle * 0.37;
    this.rudder.rotation.y = -state.turn * 0.55;
    this.elevator.rotation.x = -state.climb * 0.5;
    for (const a of this.ailerons) {
      a.mesh.rotation.x = state.turn * a.side * 0.5;
    }

    const wind = clamp(state.wind, 0, 1.4);
    this.tailSway += (clamp(state.roll * 1.3, -1, 1) - this.tailSway) * (1 - Math.exp(-dt * 5));

    const gripTarget = state.boost > 0.4 ? 1 : 0;
    this.holdBlend += (gripTarget - this.holdBlend) * (1 - Math.exp(-dt * 9));

    const duckAmt = Math.exp(-(((state.u - 8.1) / 0.35) ** 2)) * 0.65;

    this.cat.pose(elapsedTime, {
      dt,
      yaw: state.lookX,
      pitch: 0.03 * Math.sin(elapsedTime * 1.3) - state.climb * 0.14,
      headRoll: -state.roll * 0.42,
      roll: clamp(state.roll, -1, 1),
      ear: clamp(0.25 + 0.6 * wind + 0.35 * state.boost, 0, 1.25) * (state.hover ? 0.15 : 1),
      duck: duckAmt,
      hold: this.holdBlend,
      tail: this.tailSway + 0.25 * Math.sin(elapsedTime * 1.1),
      squint: 0.1 + 0.35 * state.boost,
      wind,
    });

    this.scarf.group.position.set(0, -0.17 * duckAmt, 0);
    if (dt > 0) {
      if (this.prevVel) {
        this.accelLocal
          .set(state.v.x - this.prevVel.x, state.v.y - this.prevVel.y, state.v.z - this.prevVel.z)
          .divideScalar(Math.max(dt, 0.004));
        this.invQuat.copy(this.group.quaternion).invert();
        this.accelLocal.applyQuaternion(this.invQuat);
      } else {
        this.prevVel = new THREE.Vector3();
      }
      this.prevVel.set(state.v.x, state.v.y, state.v.z);
      this.scarf.step(
        dt,
        lerp(6, 40, wind),
        clamp(-this.accelLocal.x * 0.07, -9, 3),
        clamp(-this.accelLocal.y * 0.04, -4, 2),
      );
    }
  }
}
