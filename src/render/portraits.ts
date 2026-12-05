import * as THREE from 'three';
import { HERO_IDS, HEROES } from '../sim/heroes';
import type { HeroId } from '../sim/types';
import { HeroView } from './heroView';

/**
 * Renders a head-and-shoulders portrait of every hero once at startup
 * (using whichever model is active, stand-in or GLB) for the UI cards.
 */
export function renderPortraits(renderer: THREE.WebGLRenderer, env: THREE.Texture | null): Record<HeroId, string> {
  const size = 256;
  const rt = new THREE.WebGLRenderTarget(size, size, { samples: 4, colorSpace: THREE.SRGBColorSpace });
  const scene = new THREE.Scene();
  scene.environment = env;
  scene.environmentIntensity = 0.7;
  const key = new THREE.DirectionalLight('#ffe2c0', 3);
  key.position.set(-2, 3, 4);
  const rim = new THREE.DirectionalLight('#9fd0ff', 2.5);
  rim.position.set(3, 2, -3);
  scene.add(key, rim, new THREE.AmbientLight('#ffffff', 0.4));
  const cam = new THREE.PerspectiveCamera(26, 1, 0.1, 50);
  const out = {} as Record<HeroId, string>;
  const pixels = new Uint8Array(size * size * 4);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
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
    cam.position.set(0.55 * h * 0.6, h * 0.86, h * 1.15);
    cam.lookAt(0, h * 0.72, 0);
    renderer.setRenderTarget(rt);
    renderer.setClearColor(0x000000, 0);
    renderer.clear();
    renderer.render(scene, cam);
    renderer.readRenderTargetPixels(rt, 0, 0, size, size, pixels);
    const img = ctx.createImageData(size, size);
    for (let y = 0; y < size; y++) img.data.set(pixels.subarray((size - 1 - y) * size * 4, (size - y) * size * 4), y * size * 4);
    ctx.clearRect(0, 0, size, size);
    // coloured backdrop glow
    const g = ctx.createRadialGradient(size / 2, size * 0.45, 10, size / 2, size / 2, size * 0.7);
    g.addColorStop(0, HEROES[id].color + 'cc');
    g.addColorStop(1, '#0d0a16');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
    const tmp = document.createElement('canvas');
    tmp.width = tmp.height = size;
    tmp.getContext('2d')!.putImageData(img, 0, 0);
    ctx.drawImage(tmp, 0, 0);
    out[id] = canvas.toDataURL('image/webp', 0.9);
    scene.remove(v.group);
    v.dispose();
  }
  renderer.setRenderTarget(prevTarget);
  renderer.toneMapping = prevTone;
  renderer.setClearColor(0x000000, 1);
  rt.dispose();
  return out;
}
