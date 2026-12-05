import * as THREE from 'three';
import { Engine } from './render/engine';
import { Arena } from './render/arena';
import { G } from './render/shared';
import { loadManifest } from './render/assets';
import { prepareHeroes, HeroView, DBG } from './render/heroView';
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
  const only = params.get('only');
  if (only) views.forEach((v) => (v.group.visible = v.id === only, v.group.position.set(0, 0.2, 0)));
  if (params.get('face')) views.forEach((v) => v.faceAngle(Number(params.get('face'))));
  engine.onFrame((dt, t) => {
    G.uTime.value = t;
    arena.update(dt, t);
    const lb = (window as any).__labActive as HeroView | undefined;
    if (lb) (window as any).__labStep(dt);
    for (const v of views) {
      if (v === lb) continue;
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
  // test hook: show one hero in a frozen pose, seen from a given angle
  (window as any).__pose = (id: string, clip: string, f: number, yawDeg: number, dist = 5, ty = 1.1, pitch = 8) => {
    for (const v of views) {
      v.group.visible = v.id === id;
      v.group.position.set(0, 0.2, 0);
      if (v.id === id) {
        if (clip === 'none' || clip === 'fist') {
          v.mixer.stopAllAction();
          v.model.traverse((o) => (o as THREE.SkinnedMesh).isSkinnedMesh && (o as THREE.SkinnedMesh).skeleton.pose());
          if (clip === 'fist') v.model.traverse((o) => {
            const m = /^(fingers|thumb)\.?([LR])$/.exec(o.name.replace('_', '.'));
            if (!m) return;
            const s = m[2] === 'L' ? 1 : -1;
            if (m[1] === 'fingers') o.rotation.set(0, 0, -s * f);
            else o.rotation.set(0.85 * 1.1, s * 0.85 * 0.45, 0);
          });
          (v as any).oneShotUntil = Infinity;
          v.mixer.timeScale = 0;
        } else {
          v.mixer.timeScale = 1;
          v.posePreview(clip, f);
        }
        (v as any).yaw = (v as any).yawGoal = 0;
      }
    }
    if (!(window as any).__studio) {
      (window as any).__studio = true;
      arena.root.visible = false;
      engine.scene.background = new THREE.Color('#3a3f4c');
      const floor = new THREE.Mesh(new THREE.CircleGeometry(3, 48), new THREE.MeshStandardMaterial({ color: '#6c7080', roughness: 0.9 }));
      floor.rotation.x = -Math.PI / 2;
      floor.position.y = 0.2;
      floor.receiveShadow = true;
      engine.scene.add(floor, arena.sun, arena.sun.target, arena.hemi);
      if (params.get('bones')) for (const v of views) {
        const h = new THREE.SkeletonHelper(v.model);
        (h.material as THREE.LineBasicMaterial).depthTest = false;
        (h.material as THREE.LineBasicMaterial).linewidth = 2;
        h.renderOrder = 10;
        engine.scene.add(h);
      }
    }
    (engine as any).zoom = (engine as any).zoomGoal = 1;
    engine.distance = dist;
    engine.target.set(0, ty, 0);
    const look = (window as any).__look as string | undefined;
    const v = views.find((x) => x.id === id);
    if (look && v) {
      v.update(0);
      v.group.updateMatrixWorld(true);
      engine.target.copy(v.bonePos(look as any));
    }
    engine.pitch = THREE.MathUtils.degToRad(pitch);
    engine.setYaw(THREE.MathUtils.degToRad(yawDeg), true);
  };
  // ── motion lab: drive one hero through a scripted routine with the real runtime (procedural layers on)
  // so we can record it frame by frame. __lab(id, yawDeg, dist) then __labStep(dt) per frame.
  let lab: { v: HeroView; t: number; fired: Set<string>; yaw: number; dist: number; foe: THREE.Vector3 } | null = null;
  (window as any).__lab = (id: string, yawDeg = 35, dist = 4.6) => {
    const v = views.find((x) => x.id === id)!;
    // frame every hero the same way regardless of its size
    dist *= v.height / 2.1;
    (window as any).__pose(id, 'Idle', 0, yawDeg, dist, v.height * 0.48);
    (v as any).oneShotUntil = 0;
    (v as any).one = null;
    v.mixer.timeScale = 1;
    v.mixer.stopAllAction();
    (v as any).loopW = { Idle: 1, Run: 0, Stun: 0, Victory: 0 };
    (v as any).loopV = { Idle: 0, Run: 0, Stun: 0, Victory: 0 };
    for (const [n, a] of (v as any).actions as Map<string, THREE.AnimationAction>) if (['Idle', 'Run', 'Stun', 'Victory'].includes(n)) a.play();
    v.playLoop('Idle', true);
    v.group.position.set(0, 0.2, 0);
    (v as any).yaw = (v as any).yawGoal = 0;
    lab = { v, t: 0, fired: new Set(), yaw: yawDeg, dist, foe: new THREE.Vector3(0, 1, 3) };
    (window as any).__labActive = v;
    v.lookTarget = lab.foe;
  };
  (window as any).__labStep = (dt: number) => {
    if (!lab) return;
    const { v } = lab;
    const t = (lab.t += dt);
    const once = (k: string, at: number, fn: () => void) => {
      if (t >= at && !lab!.fired.has(k)) {
        lab!.fired.add(k);
        fn();
      }
    };
    if ((window as any).__labMode === 'victory') {
      v.playLoop(t > 0.3 ? 'Victory' : 'Idle');
      v.update(dt);
      return;
    }
    if ((window as any).__labMode === 'skills') {
      v.faceAngle(0);
      v.playLoop('Idle');
      once('s', 0.4, () => v.playOnce('Special', 0.7));
      once('c', 2.6, () => v.playOnce('Cast', 0.5));
      once('h', 4.2, () => { v.hit(1.0, new THREE.Color('#ffe0b0'), lab!.foe); v.playOnce('Hit'); });
      once('d', 5.2, () => v.die());
      v.update(dt);
      return;
    }
    if ((window as any).__labMode === 'idle') {
      v.playLoop('Idle');
      v.update(dt);
      return;
    }
    if ((window as any).__labMode === 'land') {
      v.playLoop('Idle');
      once('l1', 0.3, () => v.land());
      once('l2', 2.2, () => v.land(1.4));
      v.update(dt);
      return;
    }
    if ((window as any).__labMode === 'ready') {
      v.combat = true;
      v.playLoop('Idle');
      once('a', 2.0, () => v.playOnce('Attack', 0.3));
      v.update(dt);
      return;
    }
    // scripted sequence: __labSeq = [{ t, once?, impact?, loop?, run? (speed, straight line), face? }]
    const seq = (window as any).__labSeq as { t: number; once?: string; impact?: number; loop?: string; run?: number; face?: number }[] | undefined;
    if ((window as any).__labMode === 'seq' && seq) {
      let loop = 'Idle', run = 0;
      for (const [i, e] of seq.entries()) {
        if (t < e.t) break;
        if (e.loop) loop = e.loop;
        if (e.run !== undefined) run = e.run;
        if (e.face !== undefined) v.faceAngle(e.face);
        if (e.once) once('q' + i, e.t, () => v.playOnce(e.once as any, e.impact));
      }
      if (run > 0) {
        v.group.position.z += run * dt;
        v.faceAngle(0);
      }
      v.combat = true;
      v.playLoop(loop as any);
      v.update(dt);
      const p = v.group.position;
      engine.target.set(p.x, v.height * 0.48, p.z);
      return;
    }
    if ((window as any).__labMode === 'flourish') {
      v.playLoop('Idle');
      once('f', 0.3, () => v.playOnce('Flourish'));
      v.update(dt);
      return;
    }
    // 0–1.2 idle · 1.2–4.2 run a loop · 4.2 stop · attacks · cast · special · hits · death
    if (t > 1.2 && t < 4.2) {
      const a = ((t - 1.2) / 3) * Math.PI * 2;
      const r = 1.3;
      v.group.position.set(Math.sin(a) * r, 0.2, r - Math.cos(a) * r);
      v.faceAngle(a + Math.PI / 2);
      v.playLoop('Run');
    } else {
      if (t >= 4.2) v.faceAngle((window as any).__labFace ?? 0);
      v.playLoop('Idle');
    }
    once('a1', 4.8, () => v.playOnce('Attack', 0.42));
    once('a2', 5.7, () => v.playOnce('Attack2', 0.42));
    once('a3', 6.6, () => v.playOnce('Attack', 0.42));
    once('c', 7.6, () => v.playOnce('Cast', 0.5));
    once('s', 9.0, () => v.playOnce('Special', 0.7));
    once('h1', 11.2, () => { v.hit(0.6, new THREE.Color('#ffe0b0'), lab!.foe); });
    once('h2', 11.9, () => { v.hit(0.95, new THREE.Color('#ffe0b0'), lab!.foe); v.playOnce('Hit'); });
    once('d', 12.8, () => v.die());
    v.update(dt);
    const p = v.group.position;
    engine.target.set(p.x * 0.6, v.height * 0.48, p.z * 0.6);
  };
  (window as any).__labLen = 14.5;
  (window as any).__engineRef = engine;
  (window as any).__DBG = DBG;
  (window as any).__ready = true;
  (window as any).THREE = THREE;
  (window as any).__views = views;
}
