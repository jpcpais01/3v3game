import * as THREE from 'three';
import { Engine } from './render/engine';
import { Arena } from './render/arena';
import { G } from './render/shared';
import { loadManifest } from './render/assets';
import { prepareHeroes, HeroView } from './render/heroView';
import { HERO_IDS } from './sim/heroes';

export async function devtest() {
  const engine = new Engine(document.getElementById('game') as HTMLCanvasElement);
  const arena = new Arena(engine);
  const manifest = await loadManifest();
  await arena.build(new URLSearchParams(location.search).has('nomap') ? null : manifest.map);
  await prepareHeroes(engine.renderer, manifest);
  const params = new URLSearchParams(location.search);
  const anim = params.get('anim') ?? 'Idle';
  const views: HeroView[] = [];
  HERO_IDS.forEach((id, i) => {
    const v = new HeroView(id, i % 2 === 0 ? 0 : 1);
    v.group.position.set((i - 2) * 1.8, 0.2, 1.5 - (i % 2) * 2.5);
    v.faceAngle(0);
    engine.scene.add(v.group);
    views.push(v);
  });
  if (params.get('zoom')) {
    engine.distance = Number(params.get('zoom'));
  }
  if (params.get('pitch')) engine.pitch = THREE.MathUtils.degToRad(Number(params.get('pitch')));
  if (params.get('ty')) engine.target.y = Number(params.get('ty'));
  if (params.get('yaw')) engine.setYaw(THREE.MathUtils.degToRad(Number(params.get('yaw'))));
  if (params.get('line')) views.forEach((v, i) => v.group.position.set((i - 2) * 1.6, 0.2, 0));
  engine.onFrame((dt, t) => {
    G.uTime.value = t;
    arena.update(dt, t);
    for (const v of views) {
      if (anim !== 'Idle' && v.mixer.time > 0) {
        (v as any).loop = 'Idle';
      }
      v.update(dt);
    }
  });
  if (anim !== 'Idle') {
    for (const v of views) {
      if (['Run', 'Stun', 'Victory'].includes(anim)) v.playLoop(anim as any, true);
      else v.playOnce(anim as any);
    }
  }
  const pose = params.get('pose');
  if (pose) views.forEach((v) => v.posePreview(pose, Number(params.get('f') ?? 0.5)));
  const t = Number(params.get('t') ?? 0);
  if (t) for (const v of views) v.mixer.setTime(t);
  engine.start();
  (window as any).__ready = true;
  (window as any).THREE = THREE;
}
