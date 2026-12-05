import * as THREE from 'three';
import { HERO_IDS } from '../sim/heroes';
import type { HeroId } from '../sim/types';
import { HeroView } from './heroView';

/**
 * Renders a head-and-shoulders portrait of every hero once at startup
 * (using whichever model is active, stand-in or GLB) for the UI cards.
 */
export function renderPortraits(renderer: THREE.WebGLRenderer, env: THREE.Texture | null): Record<HeroId, string> {
  const W = 288;
  const H = 360;
  const rt = new THREE.WebGLRenderTarget(W, H, { samples: 4, colorSpace: THREE.SRGBColorSpace });
  const scene = new THREE.Scene();
  scene.environment = env;
  scene.environmentIntensity = 0.7;
  const key = new THREE.DirectionalLight('#ffe2c0', 3);
  key.position.set(-2, 3, 4);
  const rim = new THREE.DirectionalLight('#9fd0ff', 2.5);
  rim.position.set(3, 2, -3);
  scene.add(key, rim, new THREE.AmbientLight('#ffffff', 0.4));
  const cam = new THREE.PerspectiveCamera(24, W / H, 0.1, 50);
  const out = {} as Record<HeroId, string>;
  const pixels = new Uint8Array(W * H * 4);
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;
  const prevTarget = renderer.getRenderTarget();
  const prevTone = renderer.toneMapping;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  for (const id of HERO_IDS) {
    const v = new HeroView(id, -1);
    v.setRingVisible(false);
    v.faceAngle(0.35);
    for (let i = 0; i < 30; i++) v.update(1 / 30);
    scene.add(v.group);
    const h = v.height;
    // waist-up hero shot, slightly from below for a heroic read
    cam.position.set(h * 0.42, h * 0.62, h * 1.75);
    cam.lookAt(0, h * 0.64, 0);
    renderer.setRenderTarget(rt);
    renderer.setClearColor(0x000000, 0);
    renderer.clear();
    renderer.render(scene, cam);
    renderer.readRenderTargetPixels(rt, 0, 0, W, H, pixels);
    const img = ctx.createImageData(W, H);
    for (let y = 0; y < H; y++) {
      const row = pixels.subarray((H - 1 - y) * W * 4, (H - y) * W * 4);
      // un-premultiply the anti-aliased edges so they don't go dark on light cards
      for (let x = 0; x < W * 4; x += 4) {
        const a = row[x + 3];
        if (a > 0 && a < 255) {
          const k = 255 / a;
          row[x] = Math.min(255, row[x] * k);
          row[x + 1] = Math.min(255, row[x + 1] * k);
          row[x + 2] = Math.min(255, row[x + 2] * k);
        }
      }
      img.data.set(row, y * W * 4);
    }
    ctx.clearRect(0, 0, W, H);
    ctx.putImageData(img, 0, 0);
    out[id] = canvas.toDataURL('image/webp', 0.92);
    scene.remove(v.group);
    v.dispose();
  }
  renderer.setRenderTarget(prevTarget);
  renderer.toneMapping = prevTone;
  renderer.setClearColor(0x000000, 1);
  rt.dispose();
  return out;
}
