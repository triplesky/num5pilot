import * as THREE from 'three';

export interface ProceduralTextures {
  numberFiveWing: THREE.CanvasTexture;
  numberFiveTail: THREE.CanvasTexture;
  microBump: THREE.CanvasTexture;
  waterBump: THREE.CanvasTexture;
  softGlow: THREE.CanvasTexture;
  noiseTex: THREE.DataTexture;
  brushTex: THREE.CanvasTexture;
  leafAtlas: THREE.CanvasTexture;
  splashTex: THREE.CanvasTexture;
  dispose: () => void;
}

function tileableValueNoise(x: number, y: number, period: number, seedOffset: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const fx = x - xi;
  const fy = y - yi;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);

  const hash = (ix: number, iy: number) => {
    const px = ((ix % period) + period) % period;
    const py = ((iy % period) + period) % period;
    const h = Math.sin(px * 127.1 + py * 311.7 + seedOffset * 74.7) * 43758.5453123;
    return h - Math.floor(h);
  };

  const a = hash(xi, yi);
  const b = hash(xi + 1, yi);
  const c = hash(xi, yi + 1);
  const d = hash(xi + 1, yi + 1);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

function tileableFbm(u: number, v: number, baseFreq: number, octaves: number, seed: number): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let freq = baseFreq;
  for (let o = 0; o < octaves; o++) {
    sum += amp * tileableValueNoise(u * freq, v * freq, freq, seed + o * 17.3);
    norm += amp;
    amp *= 0.5;
    freq *= 2;
  }
  return sum / norm;
}

function createNoiseDataTexture(size = 256): THREE.DataTexture {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = (y * size + x) * 4;
      // R: smooth FBM for clouds, moss, rock strata
      const r = tileableFbm(u, v, 6, 4, 1.1);
      // G: medium ripple/turbulence noise for water & grass tufts
      const g = tileableFbm(u, v, 14, 3, 29.7);
      // B: crisp foam/cellular ripple breakup
      const b1 = tileableFbm(u, v, 24, 2, 71.3);
      const b = Math.min(1, Math.max(0, 1 - Math.abs(b1 - 0.5) * 2.6));
      // A: fine sparkle / micro-grain
      const a = tileableValueNoise(u * 96, v * 96, 96, 113.5);
      data[idx] = Math.round(r * 255);
      data[idx + 1] = Math.round(g * 255);
      data[idx + 2] = Math.round(b * 255);
      data[idx + 3] = Math.round(a * 255);
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

function createBrushstrokeTexture(size = 256): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = 'rgb(128,128,128)';
  ctx.fillRect(0, 0, size, size);

  let seed = 4242;
  const rnd = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };

  // Directional painterly strokes for R and G channels (wrapped across edges)
  for (let i = 0; i < 650; i++) {
    const x = rnd() * size;
    const y = rnd() * size;
    const len = 24 + rnd() * 54;
    const thickness = 1.5 + rnd() * 4.5;
    const r = Math.floor(70 + rnd() * 175);
    const g = Math.floor(70 + rnd() * 175);
    const alpha = 0.22 + rnd() * 0.28;
    ctx.strokeStyle = `rgba(${r},${g},${Math.floor((r + g) * 0.5)},${alpha})`;
    ctx.lineWidth = thickness;
    ctx.lineCap = 'round';
    for (const ox of [-size, 0, size]) {
      for (const oy of [-size, 0, size]) {
        ctx.beginPath();
        ctx.moveTo(x + ox, y + oy);
        ctx.quadraticCurveTo(
          x + ox + len * 0.5,
          y + oy + (rnd() - 0.5) * 8,
          x + ox + len,
          y + oy + (rnd() - 0.5) * 6,
        );
        ctx.stroke();
      }
    }
  }

  // Orthogonal soft dabs into G contrast
  for (let i = 0; i < 420; i++) {
    const x = rnd() * size;
    const y = rnd() * size;
    const len = 14 + rnd() * 34;
    const g = Math.floor(60 + rnd() * 185);
    ctx.strokeStyle = `rgba(128,${g},140,0.22)`;
    ctx.lineWidth = 1.4 + rnd() * 3.2;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + (rnd() - 0.5) * 5, y + len);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.needsUpdate = true;
  return tex;
}

/**
 * 1024x512 Leaf & Blossom Atlas (4 columns x 2 rows)
 * Encoding:
 * - R: luminance/gradient (leaf body brightness)
 * - G: leaf-to-leaf variation tint
 * - B: twig/shadow mask (used to blend dark wood/inner shadow in foliage shader)
 * - A: crisp silhouette alpha
 */
function createLeafAtlasTexture(): THREE.CanvasTexture {
  const W = 1024;
  const H = 512;
  const cell = 256;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, W, H);

  let seed = 918273;
  const rnd = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };

  const drawLeafShape = (
    cx: number,
    cy: number,
    ang: number,
    len: number,
    wid: number,
    rCol: number,
    gCol: number,
    bCol: number,
  ) => {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(ang);
    const grad = ctx.createLinearGradient(0, -len * 0.5, 0, len * 0.5);
    grad.addColorStop(0, `rgb(${Math.min(255, rCol + 40)},${gCol},${bCol})`);
    grad.addColorStop(0.55, `rgb(${rCol},${gCol},${bCol})`);
    grad.addColorStop(1, `rgb(${Math.max(20, rCol - 55)},${Math.max(10, gCol - 30)},${bCol})`);
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(0, -len * 0.52);
    ctx.bezierCurveTo(wid * 0.85, -len * 0.2, wid * 0.78, len * 0.25, 0, len * 0.52);
    ctx.bezierCurveTo(-wid * 0.78, len * 0.25, -wid * 0.85, -len * 0.2, 0, -len * 0.52);
    ctx.fill();
    ctx.restore();
  };

  const drawTwig = (x0: number, y0: number, x1: number, y1: number, width: number) => {
    ctx.strokeStyle = 'rgb(70,60,245)';
    ctx.lineWidth = width;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.stroke();
  };

  // Slot (0,0): Broadleaf Oak/Elm/Bush cluster
  {
    const ox = 0;
    const oy = 0;
    drawTwig(ox + 128, oy + 236, ox + 128, oy + 78, 6);
    drawTwig(ox + 128, oy + 170, ox + 70, oy + 115, 4);
    drawTwig(ox + 128, oy + 150, ox + 188, oy + 105, 4);
    for (let i = 0; i < 42; i++) {
      const a = rnd() * Math.PI * 2;
      const rad = Math.pow(rnd(), 0.65) * 92;
      const cx = ox + 128 + Math.cos(a) * rad;
      const cy = oy + 124 + Math.sin(a) * rad * 0.92;
      const lum = Math.floor(115 + (1 - rad / 100) * 95 + rnd() * 35);
      const tint = Math.floor(90 + rnd() * 145);
      drawLeafShape(cx, cy, a + (rnd() - 0.5) * 1.4, 34 + rnd() * 24, 22 + rnd() * 15, lum, tint, 20);
    }
  }

  // Slot (1,0): Cherry Blossom (Sakura) sprigs
  {
    const ox = cell;
    const oy = 0;
    drawTwig(ox + 128, oy + 236, ox + 115, oy + 75, 5.5);
    drawTwig(ox + 122, oy + 165, ox + 188, oy + 100, 4);
    drawTwig(ox + 120, oy + 145, ox + 64, oy + 95, 4);
    for (let i = 0; i < 36; i++) {
      const a = rnd() * Math.PI * 2;
      const rad = Math.pow(rnd(), 0.68) * 92;
      const cx = ox + 128 + Math.cos(a) * rad;
      const cy = oy + 124 + Math.sin(a) * rad * 0.92;
      const petals = 5;
      const pr = 14 + rnd() * 12;
      const lum = Math.floor(145 + rnd() * 105);
      const tint = Math.floor(100 + rnd() * 140);
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(rnd() * Math.PI * 2);
      for (let p = 0; p < petals; p++) {
        ctx.save();
        ctx.rotate((p / petals) * Math.PI * 2);
        ctx.fillStyle = `rgb(${lum},${tint},45)`;
        ctx.beginPath();
        ctx.ellipse(0, -pr * 0.55, pr * 0.42, pr * 0.62, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
      ctx.fillStyle = 'rgb(210,160,180)';
      ctx.beginPath();
      ctx.arc(0, 0, pr * 0.24, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  // Slot (2,0): Pine Needle tufts
  {
    const ox = cell * 2;
    const oy = 0;
    drawTwig(ox + 128, oy + 232, ox + 128, oy + 95, 5);
    drawTwig(ox + 128, oy + 160, ox + 75, oy + 125, 4);
    drawTwig(ox + 128, oy + 150, ox + 182, oy + 115, 4);
    const hubs = [
      [128, 80],
      [74, 122],
      [182, 114],
      [100, 152],
      [158, 152],
      [128, 124],
    ];
    for (const [hx, hy] of hubs) {
      for (let n = 0; n < 34; n++) {
        const ang = (n / 34) * Math.PI * 2 + (rnd() - 0.5) * 0.2;
        const len = 34 + rnd() * 28;
        const lum = Math.floor(105 + rnd() * 135);
        const tint = Math.floor(80 + rnd() * 150);
        ctx.strokeStyle = `rgb(${lum},${tint},25)`;
        ctx.lineWidth = 3 + rnd() * 2.2;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(ox + hx, oy + hy);
        ctx.lineTo(ox + hx + Math.cos(ang) * len, oy + hy + Math.sin(ang) * len);
        ctx.stroke();
      }
    }
  }

  // Slot (3,0): Bamboo slender radiating leaf fans
  {
    const ox = cell * 3;
    const oy = 0;
    drawTwig(ox + 128, oy + 236, ox + 128, oy + 120, 4);
    for (let i = 0; i < 36; i++) {
      const a = -Math.PI * 0.95 + rnd() * Math.PI * 1.9;
      const cx = ox + 128 + (rnd() - 0.5) * 110;
      const cy = oy + 120 + (rnd() - 0.5) * 110;
      const lum = Math.floor(125 + rnd() * 120);
      const tint = Math.floor(90 + rnd() * 150);
      drawLeafShape(cx, cy, a, 58 + rnd() * 34, 11 + rnd() * 6, lum, tint, 15);
    }
  }

  // Slot (0,1): Weeping Willow hanging leaf strands
  {
    const ox = 0;
    const oy = cell;
    for (let s = 0; s < 11; s++) {
      const sx = ox + 24 + (s / 10) * 208 + (rnd() - 0.5) * 10;
      const sway = (rnd() - 0.5) * 18;
      drawTwig(sx, oy + 14, sx + sway, oy + 238, 2.0);
      for (let y = 26; y < 236; y += 15) {
        const t = y / 256;
        const cx = sx + sway * t;
        const side = y % 30 === 0 ? 1 : -1;
        const lum = Math.floor(110 + (1 - t) * 95 + rnd() * 30);
        const tint = Math.floor(90 + rnd() * 140);
        drawLeafShape(
          cx + side * 6,
          oy + y,
          side * 0.28 + (rnd() - 0.5) * 0.2,
          24 + rnd() * 12,
          6 + rnd() * 3,
          lum,
          tint,
          15,
        );
      }
    }
  }

  // Slot (1,1): Autumn Maple 5-lobe star leaves
  {
    const ox = cell;
    const oy = cell;
    drawTwig(ox + 128, oy + 236, ox + 128, oy + 92, 5);
    for (let i = 0; i < 34; i++) {
      const a = rnd() * Math.PI * 2;
      const rad = Math.pow(rnd(), 0.65) * 88;
      const cx = ox + 128 + Math.cos(a) * rad;
      const cy = oy + 124 + Math.sin(a) * rad * 0.92;
      const lum = Math.floor(115 + rnd() * 135);
      const tint = Math.floor(80 + rnd() * 160);
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(rnd() * Math.PI * 2);
      for (let l = -2; l <= 2; l++) {
        drawLeafShape(0, 0, l * 0.58, 32 - Math.abs(l) * 5, 11, lum, tint, 20);
      }
      ctx.restore();
    }
  }

  // Slot (2,1): Azalea flowering bush cluster
  {
    const ox = cell * 2;
    const oy = cell;
    for (let i = 0; i < 24; i++) {
      const a = rnd() * Math.PI * 2;
      const rad = Math.pow(rnd(), 0.7) * 84;
      drawLeafShape(
        ox + 128 + Math.cos(a) * rad,
        oy + 128 + Math.sin(a) * rad,
        a,
        34,
        19,
        95 + Math.floor(rnd() * 60),
        75,
        130,
      );
    }
    for (let i = 0; i < 26; i++) {
      const a = rnd() * Math.PI * 2;
      const rad = Math.pow(rnd(), 0.65) * 84;
      const cx = ox + 128 + Math.cos(a) * rad;
      const cy = oy + 128 + Math.sin(a) * rad;
      const r = 13 + rnd() * 10;
      ctx.fillStyle = `rgb(${155 + Math.floor(rnd() * 95)},${110 + Math.floor(rnd() * 120)},20)`;
      for (let p = 0; p < 5; p++) {
        const pa = (p / 5) * Math.PI * 2;
        ctx.beginPath();
        ctx.ellipse(cx + Math.cos(pa) * r * 0.45, cy + Math.sin(pa) * r * 0.45, r * 0.44, r * 0.44, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  // Slot (3,1): Rice shoot / tall grass blades
  {
    const ox = cell * 3;
    const oy = cell;
    for (let i = 0; i < 16; i++) {
      const bx = ox + 54 + (i / 15) * 148 + (rnd() - 0.5) * 8;
      const lean = (i / 15 - 0.5) * 56 + (rnd() - 0.5) * 20;
      const topY = oy + 26 + rnd() * 55;
      const lum = Math.floor(125 + rnd() * 120);
      const tint = Math.floor(100 + rnd() * 140);
      ctx.fillStyle = `rgb(${lum},${tint},15)`;
      ctx.beginPath();
      ctx.moveTo(bx - 6, oy + 250);
      ctx.quadraticCurveTo(bx + lean * 0.45 - 3, oy + 135, bx + lean, topY);
      ctx.quadraticCurveTo(bx + lean * 0.45 + 4, oy + 135, bx + 6, oy + 250);
      ctx.fill();
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

export function createProceduralTextures(maxAnisotropy: number): ProceduralTextures {
  // 1. Wing roundel / "5" insignia on crimson wing skin (2.1 : 1.16 aspect)
  const wingCanvas = document.createElement('canvas');
  wingCanvas.width = 512;
  wingCanvas.height = 284;
  const wctx = wingCanvas.getContext('2d')!;
  wctx.fillStyle = '#d22a22';
  wctx.fillRect(0, 0, 512, 284);

  // Subtle fabric rib lines
  wctx.strokeStyle = 'rgba(110, 16, 12, 0.16)';
  wctx.lineWidth = 3;
  for (let x = 22; x < 512; x += 42) {
    wctx.beginPath();
    wctx.moveTo(x, 0);
    wctx.lineTo(x, 284);
    wctx.stroke();
  }

  // Cream circle roundel with crisp "5"
  wctx.fillStyle = '#f6e6c4';
  wctx.beginPath();
  wctx.arc(256, 142, 98, 0, Math.PI * 2);
  wctx.fill();

  wctx.strokeStyle = '#3a241c';
  wctx.lineWidth = 6;
  wctx.beginPath();
  wctx.arc(256, 142, 88, 0, Math.PI * 2);
  wctx.stroke();

  wctx.fillStyle = '#2c1e1a';
  wctx.font = '900 132px Georgia, serif';
  wctx.textAlign = 'center';
  wctx.textBaseline = 'middle';
  wctx.fillText('5', 256, 148);

  const numberFiveWing = new THREE.CanvasTexture(wingCanvas);
  numberFiveWing.colorSpace = THREE.SRGBColorSpace;
  numberFiveWing.anisotropy = maxAnisotropy;

  // 2. Tail fin "5" texture
  const tailCanvas = document.createElement('canvas');
  tailCanvas.width = 256;
  tailCanvas.height = 256;
  const tctx = tailCanvas.getContext('2d')!;
  tctx.fillStyle = '#f6e6c4';
  tctx.fillRect(0, 0, 256, 256);
  tctx.fillStyle = '#d22a22';
  tctx.fillRect(0, 0, 256, 36);
  tctx.fillRect(0, 220, 256, 36);
  tctx.fillStyle = '#2c1e1a';
  tctx.font = '900 144px Georgia, serif';
  tctx.textAlign = 'center';
  tctx.textBaseline = 'middle';
  tctx.fillText('5', 128, 134);

  const numberFiveTail = new THREE.CanvasTexture(tailCanvas);
  numberFiveTail.colorSpace = THREE.SRGBColorSpace;
  numberFiveTail.anisotropy = maxAnisotropy;

  // 3. Tileable organic micro-relief bump texture (linear)
  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = 256;
  bumpCanvas.height = 256;
  const bctx = bumpCanvas.getContext('2d')!;
  const imgData = bctx.createImageData(256, 256);
  let seed = 1337;
  const rnd = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  for (let i = 0; i < imgData.data.length; i += 4) {
    const v = Math.floor(110 + rnd() * 45);
    imgData.data[i] = v;
    imgData.data[i + 1] = v;
    imgData.data[i + 2] = v;
    imgData.data[i + 3] = 255;
  }
  bctx.putImageData(imgData, 0, 0);
  for (let i = 0; i < 160; i++) {
    const x = rnd() * 256;
    const y = rnd() * 256;
    const len = 18 + rnd() * 40;
    bctx.strokeStyle = rnd() > 0.5 ? 'rgba(210,210,210,0.2)' : 'rgba(70,70,70,0.2)';
    bctx.lineWidth = 2 + rnd() * 3;
    bctx.beginPath();
    bctx.moveTo(x, y);
    bctx.lineTo(x + len, y + (rnd() - 0.5) * 6);
    bctx.stroke();
  }
  const microBump = new THREE.CanvasTexture(bumpCanvas);
  microBump.wrapS = microBump.wrapT = THREE.RepeatWrapping;
  microBump.repeat.set(16, 16);

  // 4. Tileable water ripple bump map
  const waterCanvas = document.createElement('canvas');
  waterCanvas.width = 256;
  waterCanvas.height = 256;
  const wactx = waterCanvas.getContext('2d')!;
  wactx.fillStyle = '#808080';
  wactx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 220; i++) {
    const x = rnd() * 256;
    const y = rnd() * 256;
    const rx = 8 + rnd() * 26;
    const ry = 2 + rnd() * 5;
    wactx.fillStyle = rnd() > 0.5 ? 'rgba(205,205,205,0.28)' : 'rgba(55,55,55,0.28)';
    wactx.beginPath();
    wactx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
    wactx.fill();
  }
  const waterBump = new THREE.CanvasTexture(waterCanvas);
  waterBump.wrapS = waterBump.wrapT = THREE.RepeatWrapping;
  waterBump.repeat.set(22, 22);

  // 5. Soft radial glow sprite texture
  const glowCanvas = document.createElement('canvas');
  glowCanvas.width = 128;
  glowCanvas.height = 128;
  const gctx = glowCanvas.getContext('2d')!;
  const grad = gctx.createRadialGradient(64, 64, 2, 64, 64, 62);
  grad.addColorStop(0, 'rgba(255, 255, 255, 1)');
  grad.addColorStop(0.35, 'rgba(255, 245, 210, 0.72)');
  grad.addColorStop(0.7, 'rgba(255, 230, 160, 0.22)');
  grad.addColorStop(1, 'rgba(255, 230, 160, 0)');
  gctx.fillStyle = grad;
  gctx.fillRect(0, 0, 128, 128);
  const softGlow = new THREE.CanvasTexture(glowCanvas);
  softGlow.colorSpace = THREE.SRGBColorSpace;

  // 6. Multi-channel seamless noise, brushstroke, and leaf-card atlas textures
  const noiseTex = createNoiseDataTexture(256);
  const brushTex = createBrushstrokeTexture(256);
  const leafAtlas = createLeafAtlasTexture();
  leafAtlas.anisotropy = maxAnisotropy;

  // 7. Painterly foam splash & spray sprite texture
  const splashCanvas = document.createElement('canvas');
  splashCanvas.width = 128;
  splashCanvas.height = 128;
  const sctx = splashCanvas.getContext('2d')!;
  sctx.clearRect(0, 0, 128, 128);
  for (let i = 0; i < 28; i++) {
    const a = rnd() * Math.PI * 2;
    const rad = Math.pow(rnd(), 0.7) * 40;
    const cx = 64 + Math.cos(a) * rad;
    const cy = 64 + Math.sin(a) * rad;
    const br = 8 + (1 - rad / 44) * 18 + rnd() * 8;
    const sg = sctx.createRadialGradient(cx, cy, 1, cx, cy, br);
    sg.addColorStop(0, 'rgba(255,255,255,0.95)');
    sg.addColorStop(0.6, 'rgba(220,246,255,0.55)');
    sg.addColorStop(1, 'rgba(210,242,255,0)');
    sctx.fillStyle = sg;
    sctx.beginPath();
    sctx.arc(cx, cy, br, 0, Math.PI * 2);
    sctx.fill();
  }
  const splashTex = new THREE.CanvasTexture(splashCanvas);
  splashTex.colorSpace = THREE.SRGBColorSpace;

  return {
    numberFiveWing,
    numberFiveTail,
    microBump,
    waterBump,
    softGlow,
    noiseTex,
    brushTex,
    leafAtlas,
    splashTex,
    dispose: () => {
      numberFiveWing.dispose();
      numberFiveTail.dispose();
      microBump.dispose();
      waterBump.dispose();
      softGlow.dispose();
      noiseTex.dispose();
      brushTex.dispose();
      leafAtlas.dispose();
      splashTex.dispose();
    },
  };
}
