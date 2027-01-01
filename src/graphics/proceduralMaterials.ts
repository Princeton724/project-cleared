import * as THREE from 'three';

/**
 * Deterministic hash for seamless procedural noise
 */
function hash2(x: number, y: number): number {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

export function smoothNoise2D(x: number, y: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy);
  const b = hash2(ix + 1, iy);
  const c = hash2(ix, iy + 1);
  const d = hash2(ix + 1, iy + 1);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

export function fbm2D(x: number, y: number, octaves = 4): number {
  let val = 0;
  let amp = 0.5;
  let freq = 1;
  for (let i = 0; i < octaves; i++) {
    val += smoothNoise2D(x * freq, y * freq) * amp;
    freq *= 2.03;
    amp *= 0.5;
  }
  return val;
}

/**
 * Tileable aviation pebble-grain bump/roughness texture for cockpit panels
 */
export function createCockpitGrainTexture(): THREE.CanvasTexture {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const n1 = hash2(x, y);
      const n2 = smoothNoise2D(x * 0.25, y * 0.25);
      const v = Math.floor(110 + n1 * 38 + n2 * 42);
      const idx = (y * size + x) * 4;
      img.data[idx] = v;
      img.data[idx + 1] = v;
      img.data[idx + 2] = v;
      img.data[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(6, 6);
  return tex;
}

/**
 * Brushed metal texture for shafts, levers, and engine intake lips
 */
export function createBrushedMetalTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#9aa5b4';
  ctx.fillRect(0, 0, 256, 256);
  for (let y = 0; y < 256; y++) {
    const shade = 138 + Math.floor(hash2(y, 17) * 42);
    ctx.fillStyle = `rgb(${shade},${shade + 4},${shade + 10})`;
    ctx.fillRect(0, y, 256, 1);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Seamless tileable normal map for sparkling sunlit ocean waves
 */
export function createOceanNormalTexture(): THREE.CanvasTexture {
  const size = 256;
  const heights = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      // Periodic multi-wave sum for seamless tiling
      const u = (x / size) * Math.PI * 2;
      const v = (y / size) * Math.PI * 2;
      const h =
        Math.sin(u * 3 + v * 2) * 0.28 +
        Math.cos(u * 5 - v * 4) * 0.22 +
        Math.sin(u * 9 + v * 7) * 0.16 +
        Math.cos(u * 14 - v * 11) * 0.1 +
        Math.sin(v * 17 + u * 6) * 0.08;
      heights[y * size + x] = h;
    }
  }

  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const strength = 2.4;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const xm = (x - 1 + size) % size;
      const xp = (x + 1) % size;
      const ym = (y - 1 + size) % size;
      const yp = (y + 1) % size;
      const dx = (heights[y * size + xp] - heights[y * size + xm]) * strength;
      const dy = (heights[yp * size + x] - heights[ym * size + x]) * strength;
      const nx = -dx;
      const ny = -dy;
      const nz = 1.0;
      const len = Math.hypot(nx, ny, nz);
      const idx = (y * size + x) * 4;
      img.data[idx] = Math.floor(((nx / len) * 0.5 + 0.5) * 255);
      img.data[idx + 1] = Math.floor(((ny / len) * 0.5 + 0.5) * 255);
      img.data[idx + 2] = Math.floor(((nz / len) * 0.5 + 0.5) * 255);
      img.data[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(220, 220);
  return tex;
}

/**
 * High-res weathered ICAO asphalt runway texture with markings, rubber skids & designation
 */
export function createRunwayTexture(designator: string, wet: boolean): THREE.CanvasTexture {
  const w = 512;
  const h = 2048;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;

  // Base weathered asphalt
  ctx.fillStyle = wet ? '#1b2029' : '#2b303a';
  ctx.fillRect(0, 0, w, h);

  // Subtle asphalt aggregate grain & longitudinal paving seams
  for (let i = 0; i < 16000; i++) {
    const gx = Math.floor(hash2(i, 3.1) * w);
    const gy = Math.floor(hash2(i, 9.7) * h);
    const bright = hash2(i, 5.5) > 0.5;
    ctx.fillStyle = bright ? 'rgba(255,255,255,0.035)' : 'rgba(0,0,0,0.06)';
    ctx.fillRect(gx, gy, 3, 6);
  }

  // Shoulder rumble stripes
  ctx.fillStyle = '#1f242c';
  ctx.fillRect(0, 0, 22, h);
  ctx.fillRect(w - 22, 0, 22, h);

  // Rubber tire touchdown marks (heavy at arrival end & far end)
  const drawSkids = (yStart: number, yLen: number) => {
    const grad = ctx.createLinearGradient(0, yStart, 0, yStart + yLen);
    grad.addColorStop(0, 'rgba(8,10,14,0)');
    grad.addColorStop(0.25, 'rgba(8,10,14,0.58)');
    grad.addColorStop(0.75, 'rgba(8,10,14,0.42)');
    grad.addColorStop(1, 'rgba(8,10,14,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(142, yStart, 88, yLen);
    ctx.fillRect(282, yStart, 88, yLen);
  };
  drawSkids(1420, 460);
  drawSkids(180, 380);

  // Solid white side lines
  ctx.fillStyle = '#e5e7eb';
  ctx.fillRect(28, 0, 10, h);
  ctx.fillRect(w - 38, 0, 10, h);

  // Threshold piano keys (both ends)
  for (let i = 0; i < 8; i++) {
    const x = 64 + i * 50;
    if (i === 3 || i === 4) {
      // Gap at centerline
      const offset = i === 3 ? -8 : 8;
      ctx.fillRect(x + offset, 1930, 24, 92);
      ctx.fillRect(x + offset, 26, 24, 92);
    } else {
      ctx.fillRect(x, 1930, 24, 92);
      ctx.fillRect(x, 26, 24, 92);
    }
  }

  // Runway designation number (e.g. "09")
  ctx.save();
  ctx.fillStyle = '#f1f5f9';
  ctx.font = 'bold 78px Consolas, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(designator.slice(0, 2), w / 2, 1855);
  ctx.restore();

  // Touchdown zone bars & large Aiming Point markers (~300m in)
  ctx.fillStyle = '#f1f5f9';
  // Aiming blocks
  ctx.fillRect(92, 1650, 62, 118);
  ctx.fillRect(w - 154, 1650, 62, 118);
  ctx.fillRect(92, 260, 62, 118);
  ctx.fillRect(w - 154, 260, 62, 118);

  // Secondary TDZ stripes
  for (const y of [1510, 1390]) {
    ctx.fillRect(108, y, 22, 62);
    ctx.fillRect(142, y, 22, 62);
    ctx.fillRect(w - 130, y, 22, 62);
    ctx.fillRect(w - 164, y, 22, 62);
  }

  // Centerline dashes
  for (let y = 175; y < 1790; y += 84) {
    ctx.fillRect(w / 2 - 7, y, 14, 46);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.anisotropy = 16;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * RJ-200 Airline Livery Texture wrapped around fuselage cylinder (windows, cheatline, doors, seams)
 */
export function createFuselageLiveryTexture(nightGlow: boolean): THREE.CanvasTexture {
  const w = 1024;
  const h = 512;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;

  // Clean pearl-white upper fuselage & light metallic-gray lower belly
  ctx.fillStyle = '#f4f7fb';
  ctx.fillRect(0, 0, w, h);

  // Note: Three.js CylinderGeometry wraps U around circumference [0..1] (0.25=right, 0.75=left, 0.5=top, 0/1=bottom)
  // and V along length [0..1] (y=0 nose, y=h tail after rotation)
  // Paint lower belly metallic silver-gray around U=0..0.18 and U=0.82..1.0
  const bellyGradL = ctx.createLinearGradient(0, 0, w * 0.22, 0);
  bellyGradL.addColorStop(0, '#8e9bae');
  bellyGradL.addColorStop(0.75, '#b6c2d1');
  bellyGradL.addColorStop(1, '#f4f7fb');
  ctx.fillStyle = bellyGradL;
  ctx.fillRect(0, 0, w * 0.22, h);

  const bellyGradR = ctx.createLinearGradient(w * 0.78, 0, w, 0);
  bellyGradR.addColorStop(0, '#f4f7fb');
  bellyGradR.addColorStop(0.25, '#b6c2d1');
  bellyGradR.addColorStop(1, '#8e9bae');
  ctx.fillStyle = bellyGradR;
  ctx.fillRect(w * 0.78, 0, w * 0.22, h);

  // Subtle fuselage circumferential panel seams
  ctx.strokeStyle = 'rgba(100, 116, 139, 0.22)';
  ctx.lineWidth = 1.5;
  for (let y = 24; y < h; y += 36) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
    ctx.stroke();
  }

  // Airline cheatlines + Passenger cabin windows symmetrically placed on RIGHT (u=0.25) & LEFT (u=0.75)
  // Note: u=0.5 is TOP of fuselage, u=0/1 is BOTTOM!
  for (const cfg of [
    { cx: w * 0.25, upDir: 1 },  // Right side: increasing X goes toward u=0.5 (TOP)
    { cx: w * 0.75, upDir: -1 }, // Left side: decreasing X goes toward u=0.5 (TOP)
  ]) {
    const drawBand = (offsetFromMid: number, widthPx: number, color: string) => {
      const start = cfg.cx + cfg.upDir * offsetFromMid;
      const xMin = cfg.upDir > 0 ? start : start - widthPx;
      ctx.fillStyle = color;
      ctx.fillRect(xMin, 0, widthPx, h);
    };
    // Deep sky-blue, cyan & gold stripes right below the window line
    drawBand(-34, 18, '#0369a1');
    drawBand(-16, 8, '#38bdf8');
    drawBand(-8, 4, '#f59e0b');

    // Row of 19 passenger oval windows slightly above centerline
    const winCenter = cfg.cx + cfg.upDir * 14;
    for (let i = 0; i < 19; i++) {
      const wy = 48 + i * 21.5;
      ctx.fillStyle = '#64748b';
      ctx.beginPath();
      ctx.roundRect(winCenter - 8, wy - 5.5, 16, 11, 5);
      ctx.fill();
      ctx.fillStyle = nightGlow ? '#fde68a' : '#162338';
      ctx.beginPath();
      ctx.roundRect(winCenter - 6, wy - 4, 12, 8, 4);
      ctx.fill();
    }

    // Forward boarding door & aft service door outline
    ctx.strokeStyle = 'rgba(51, 65, 85, 0.75)';
    ctx.lineWidth = 2;
    const doorMin = Math.min(cfg.cx - 22, cfg.cx + 22);
    ctx.strokeRect(doorMin, 18, 44, 20);
    ctx.strokeRect(doorMin, 462, 44, 18);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.anisotropy = 8;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Soft radial cloud puff texture for atmospheric layered volumetric-feel clouds
 */
export function createSoftCloudTexture(): THREE.CanvasTexture {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);

  // Overlapping soft translucent puffs
  const blobs = [
    [128, 134, 96, 0.55],
    [82, 140, 68, 0.45],
    [176, 142, 70, 0.45],
    [114, 102, 66, 0.5],
    [152, 108, 60, 0.45],
  ];
  for (const [bx, by, br, alpha] of blobs) {
    const g = ctx.createRadialGradient(bx, by, br * 0.12, bx, by, br);
    g.addColorStop(0, `rgba(255, 255, 255, ${alpha})`);
    g.addColorStop(0.55, `rgba(240, 246, 255, ${alpha * 0.55})`);
    g.addColorStop(1, 'rgba(230, 240, 255, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(bx, by, br, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Soft smoke puff texture for touchdown tire smoke & engine fire smoke
 */
export function createSmokeTexture(): THREE.CanvasTexture {
  const size = 128;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(64, 64, 6, 64, 64, 62);
  g.addColorStop(0, 'rgba(255,255,255,0.92)');
  g.addColorStop(0.45, 'rgba(226,232,240,0.45)');
  g.addColorStop(1, 'rgba(200,210,225,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Aircraft Carrier Steel Flight Deck Texture (CVN-77, foul lines, 4 arresting wires, blast markings)
 */
export function createCarrierDeckTexture(): THREE.CanvasTexture {
  const w = 512;
  const h = 2048;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;

  ctx.fillStyle = '#242933';
  ctx.fillRect(0, 0, w, h);

  for (let i = 0; i < 12000; i++) {
    const gx = Math.floor(hash2(i, 4.2) * w);
    const gy = Math.floor(hash2(i, 8.8) * h);
    ctx.fillStyle = hash2(i, 1.7) > 0.5 ? 'rgba(255,255,255,0.03)' : 'rgba(0,0,0,0.07)';
    ctx.fillRect(gx, gy, 4, 8);
  }

  ctx.fillStyle = 'rgba(8, 10, 14, 0.52)';
  ctx.fillRect(150, 1280, 75, 580);
  ctx.fillRect(285, 1280, 75, 580);

  ctx.fillStyle = '#ef4444';
  ctx.fillRect(16, 0, 10, h);
  ctx.fillRect(w - 26, 0, 10, h);
  ctx.fillStyle = '#f8fafc';
  for (let y = 0; y < h; y += 64) {
    ctx.fillRect(16, y, 10, 32);
    ctx.fillRect(w - 26, y, 10, 32);
  }

  ctx.fillStyle = '#facc15';
  ctx.fillRect(46, 80, 8, h - 160);
  ctx.fillRect(w - 54, 80, 8, h - 160);

  for (let y = 140; y < h - 110; y += 92) {
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(w / 2 - 8, y, 16, 52);
  }

  ctx.save();
  ctx.fillStyle = '#f1f5f9';
  ctx.font = 'bold 116px Consolas, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('77', w / 2, 165);
  ctx.restore();

  const wireYs = [1820, 1670, 1520, 1370];
  for (const wy of wireYs) {
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(54, wy - 4, w - 108, 9);
    ctx.fillStyle = '#facc15';
    ctx.fillRect(42, wy - 7, 16, 14);
    ctx.fillRect(w - 58, wy - 7, 16, 14);
    ctx.fillStyle = '#cbd5e1';
    ctx.fillRect(54, wy - 1, w - 108, 3);
  }

  for (let x = 28; x < w - 28; x += 36) {
    ctx.fillStyle = (x / 36) % 2 === 0 ? '#facc15' : '#111827';
    ctx.fillRect(x, h - 24, 36, 24);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.anisotropy = 16;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Rural Country Dirt & Gravel Road Texture (wheel ruts, dusty ochre soil, grassy verges)
 */
export function createCountryRoadTexture(): THREE.CanvasTexture {
  const w = 512;
  const h = 2048;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;

  ctx.fillStyle = '#536b32';
  ctx.fillRect(0, 0, w, h);

  ctx.fillStyle = '#9a7b52';
  ctx.fillRect(44, 0, w - 88, h);

  ctx.fillStyle = '#b09166';
  ctx.fillRect(216, 0, 80, h);
  ctx.fillStyle = '#7c603e';
  ctx.fillRect(128, 0, 56, h);
  ctx.fillRect(328, 0, 56, h);

  for (let i = 0; i < 22000; i++) {
    const gx = Math.floor(hash2(i, 2.3) * w);
    const gy = Math.floor(hash2(i, 7.1) * h);
    const r = hash2(i, 9.4);
    ctx.fillStyle = r > 0.65 ? 'rgba(235,215,180,0.12)' : r < 0.3 ? 'rgba(65,45,25,0.14)' : 'rgba(95,120,50,0.08)';
    ctx.fillRect(gx, gy, 4, 7);
  }

  ctx.fillStyle = 'rgba(248, 250, 252, 0.72)';
  ctx.fillRect(92, 1950, 90, 28);
  ctx.fillRect(w - 182, 1950, 90, 28);

  const tex = new THREE.CanvasTexture(c);
  tex.anisotropy = 16;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Paired PBR Roughness & Bump maps for the RJ-200 fuselage:
 * Glossy dark glass windows (low roughness), semi-gloss painted skin, metallic lower belly & recessed panel seams!
 */
export function createFuselagePbrMaps(): {
  roughnessMap: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
} {
  const w = 1024;
  const h = 512;

  const rCanvas = document.createElement('canvas');
  rCanvas.width = w;
  rCanvas.height = h;
  const rctx = rCanvas.getContext('2d')!;

  const bCanvas = document.createElement('canvas');
  bCanvas.width = w;
  bCanvas.height = h;
  const bctx = bCanvas.getContext('2d')!;

  // Base semi-gloss painted aluminum roughness (~0.28 -> gray 72) and neutral bump (128)
  rctx.fillStyle = 'rgb(72, 72, 72)';
  rctx.fillRect(0, 0, w, h);
  bctx.fillStyle = 'rgb(128, 128, 128)';
  bctx.fillRect(0, 0, w, h);

  // Lower metallic belly slightly rougher brushed metal (~0.36 -> 92)
  rctx.fillStyle = 'rgb(92, 92, 92)';
  rctx.fillRect(0, 0, w * 0.21, h);
  rctx.fillRect(w * 0.79, 0, w * 0.21, h);

  // Circumferential & longitudinal aircraft skin panel seams (recessed dark line in bump, rougher seam in roughness)
  bctx.strokeStyle = 'rgb(78, 78, 78)';
  bctx.lineWidth = 2;
  rctx.strokeStyle = 'rgb(140, 140, 140)';
  rctx.lineWidth = 2;
  for (let y = 24; y < h; y += 36) {
    bctx.beginPath();
    bctx.moveTo(0, y);
    bctx.lineTo(w, y);
    bctx.stroke();
    rctx.beginPath();
    rctx.moveTo(0, y);
    rctx.lineTo(w, y);
    rctx.stroke();
  }

  // Glossy passenger windows (very low roughness = 14 -> mirror-like glass reflection!) + recessed frame bump
  for (const cfg of [
    { cx: w * 0.25, upDir: 1 },
    { cx: w * 0.75, upDir: -1 },
  ]) {
    const winCenter = cfg.cx + cfg.upDir * 14;
    for (let i = 0; i < 19; i++) {
      const wy = 48 + i * 21.5;
      rctx.fillStyle = 'rgb(14, 14, 14)';
      rctx.beginPath();
      rctx.roundRect(winCenter - 6, wy - 4, 12, 8, 4);
      rctx.fill();

      bctx.fillStyle = 'rgb(65, 65, 65)';
      bctx.beginPath();
      bctx.roundRect(winCenter - 7, wy - 4.5, 14, 9, 4);
      bctx.fill();
    }
  }

  const roughnessMap = new THREE.CanvasTexture(rCanvas);
  const bumpMap = new THREE.CanvasTexture(bCanvas);
  roughnessMap.anisotropy = 8;
  bumpMap.anisotropy = 8;
  return { roughnessMap, bumpMap };
}
