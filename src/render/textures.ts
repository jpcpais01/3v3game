import * as THREE from 'three';

/**
 * Procedural textures generated at startup on a canvas. No downloads needed,
 * and they tile perfectly.
 */

function hash2(x: number, y: number, seed: number) {
  let h = (x * 374761393 + y * 668265263 + seed * 982451653) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Tileable value noise with period p. */
function vnoise(x: number, y: number, p: number, seed: number) {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  const m = (a: number) => ((a % p) + p) % p;
  const a = hash2(m(xi), m(yi), seed);
  const b = hash2(m(xi + 1), m(yi), seed);
  const c = hash2(m(xi), m(yi + 1), seed);
  const d = hash2(m(xi + 1), m(yi + 1), seed);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

function fbm(x: number, y: number, period: number, octaves: number, seed: number) {
  let s = 0;
  let amp = 0.5;
  let f = 1;
  for (let i = 0; i < octaves; i++) {
    s += amp * vnoise(x * f, y * f, period * f, seed + i * 17);
    amp *= 0.5;
    f *= 2;
  }
  return s;
}

/** Tileable Worley (cell) noise: returns [F1, F2] distances. */
function worley(x: number, y: number, cells: number, seed: number): [number, number] {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  let f1 = 9;
  let f2 = 9;
  for (let j = -1; j <= 1; j++)
    for (let i = -1; i <= 1; i++) {
      const cx = xi + i;
      const cy = yi + j;
      const wx = ((cx % cells) + cells) % cells;
      const wy = ((cy % cells) + cells) % cells;
      const px = cx + hash2(wx, wy, seed);
      const py = cy + hash2(wx, wy, seed + 7);
      const d = Math.hypot(px - x, py - y);
      if (d < f1) {
        f2 = f1;
        f1 = d;
      } else if (d < f2) f2 = d;
    }
  return [f1, f2];
}

function heightToNormal(h: Float32Array, size: number, strength: number): ImageData {
  const img = new ImageData(size, size);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const l = h[y * size + ((x - 1 + size) % size)];
      const r = h[y * size + ((x + 1) % size)];
      const u = h[((y - 1 + size) % size) * size + x];
      const d = h[((y + 1) % size) * size + x];
      let nx = (l - r) * strength;
      let ny = (u - d) * strength;
      let nz = 1;
      const len = Math.hypot(nx, ny, nz);
      nx /= len;
      ny /= len;
      nz /= len;
      const o = (y * size + x) * 4;
      img.data[o] = (nx * 0.5 + 0.5) * 255;
      img.data[o + 1] = (ny * 0.5 + 0.5) * 255;
      img.data[o + 2] = (nz * 0.5 + 0.5) * 255;
      img.data[o + 3] = 255;
    }
  return img;
}

function canvasTex(img: ImageData, srgb: boolean): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = img.width;
  c.height = img.height;
  c.getContext('2d')!.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.anisotropy = 4;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  return t;
}

export interface StoneSet {
  map: THREE.Texture;
  normal: THREE.Texture;
  rough: THREE.Texture;
}

/** Weathered flagstone: color (greyscale, tinted by material color), normal, roughness. */
export function makeStone(size = 512, seed = 1): StoneSet {
  const h = new Float32Array(size * size);
  const col = new ImageData(size, size);
  const rough = new ImageData(size, size);
  const cells = 5;
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;
      const n = fbm(u * 8, v * 8, 8, 5, seed);
      const n2 = fbm(u * 32, v * 32, 32, 3, seed + 50);
      const [f1, f2] = worley(u * cells, v * cells, cells, seed + 3);
      const edge = Math.min(1, (f2 - f1) * 7);
      const crack = Math.min(1, (f2 - f1) * 30);
      const height = 0.55 * Math.pow(edge, 0.6) + 0.3 * n + 0.08 * n2 - (1 - crack) * 0.15;
      h[y * size + x] = height;
      const stoneTone = 0.62 + 0.28 * n + 0.1 * n2 + 0.08 * hash2(Math.floor(f1 * 10), 0, seed);
      const tone = stoneTone * (0.55 + 0.45 * Math.pow(edge, 0.35));
      const o = (y * size + x) * 4;
      col.data[o] = Math.min(255, tone * 255 * 1.02);
      col.data[o + 1] = Math.min(255, tone * 255);
      col.data[o + 2] = Math.min(255, tone * 255 * 0.96);
      col.data[o + 3] = 255;
      const r = 0.72 + 0.2 * (1 - n) - 0.1 * edge;
      rough.data[o] = rough.data[o + 1] = rough.data[o + 2] = Math.max(0, Math.min(255, r * 255));
      rough.data[o + 3] = 255;
    }
  return { map: canvasTex(col, true), normal: canvasTex(heightToNormal(h, size, 6), false), rough: canvasTex(rough, false) };
}

/** Tileable water normal map. */
export function makeWaterNormal(size = 256): THREE.Texture {
  const h = new Float32Array(size * size);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;
      const [f1] = worley(u * 6, v * 6, 6, 9);
      h[y * size + x] = 0.6 * fbm(u * 4, v * 4, 4, 4, 21) + 0.4 * Math.sqrt(f1);
    }
  return canvasTex(heightToNormal(h, size, 3.5), false);
}

/** Generic tileable greyscale noise (R = fbm, G = worley, B = fine fbm). */
export function makeNoise(size = 256): THREE.Texture {
  const img = new ImageData(size, size);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;
      const o = (y * size + x) * 4;
      img.data[o] = fbm(u * 4, v * 4, 4, 5, 3) * 255;
      img.data[o + 1] = Math.min(1, worley(u * 8, v * 8, 8, 5)[0]) * 255;
      img.data[o + 2] = fbm(u * 16, v * 16, 16, 3, 8) * 255;
      img.data[o + 3] = 255;
    }
  const t = canvasTex(img, false);
  return t;
}

/**
 * Particle sprite atlas, 2x2 cells:
 *  0 soft glow · 1 spark/streak · 2 smoke puff · 3 four-point star
 */
export function makeParticleAtlas(): THREE.Texture {
  const S = 128;
  const c = document.createElement('canvas');
  c.width = c.height = S * 2;
  const g = c.getContext('2d')!;
  // 0 glow
  let grd = g.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  grd.addColorStop(0, 'rgba(255,255,255,1)');
  grd.addColorStop(0.18, 'rgba(255,255,255,0.85)');
  grd.addColorStop(0.45, 'rgba(255,255,255,0.25)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, S, S);
  // 1 spark (vertical streak)
  g.save();
  g.translate(S + S / 2, S / 2);
  g.scale(0.22, 1);
  grd = g.createRadialGradient(0, 0, 0, 0, 0, S / 2);
  grd.addColorStop(0, 'rgba(255,255,255,1)');
  grd.addColorStop(0.35, 'rgba(255,255,255,0.6)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd;
  g.beginPath();
  g.arc(0, 0, S / 2, 0, Math.PI * 2);
  g.fill();
  g.restore();
  // 2 smoke
  const img = g.getImageData(0, S, S, S);
  for (let y = 0; y < S; y++)
    for (let x = 0; x < S; x++) {
      const dx = (x - S / 2) / (S / 2);
      const dy = (y - S / 2) / (S / 2);
      const r = Math.sqrt(dx * dx + dy * dy);
      const n = fbm(x / 32, y / 32, 4, 4, 77);
      const a = Math.max(0, 1 - r * (1.1 + 0.6 * (1 - n))) * (0.5 + 0.8 * n);
      const o = (y * S + x) * 4;
      img.data[o] = img.data[o + 1] = img.data[o + 2] = 255;
      img.data[o + 3] = Math.min(255, a * 255);
    }
  g.putImageData(img, 0, S);
  // 3 star
  g.save();
  g.translate(S + S / 2, S + S / 2);
  grd = g.createRadialGradient(0, 0, 0, 0, 0, S / 2);
  grd.addColorStop(0, 'rgba(255,255,255,1)');
  grd.addColorStop(0.12, 'rgba(255,255,255,0.7)');
  grd.addColorStop(0.3, 'rgba(255,255,255,0.12)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd;
  g.fillRect(-S / 2, -S / 2, S, S);
  g.globalCompositeOperation = 'lighter';
  for (const rot of [0, Math.PI / 2]) {
    g.save();
    g.rotate(rot);
    g.scale(1, 0.06);
    grd = g.createRadialGradient(0, 0, 0, 0, 0, S / 2);
    grd.addColorStop(0, 'rgba(255,255,255,1)');
    grd.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grd;
    g.beginPath();
    g.arc(0, 0, S / 2, 0, Math.PI * 2);
    g.fill();
    g.restore();
  }
  g.restore();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.NoColorSpace;
  return t;
}
