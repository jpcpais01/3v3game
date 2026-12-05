import * as THREE from 'three';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import type { HeroId, Team } from '../sim/types';
import { HERO_IDS } from '../sim/heroes';
import { autoRig } from './autorig';
import { loadGLB, type Manifest, type WeaponManifest } from './assets';
import { makeHeroFx, patchHeroMaterial, type HeroFx } from './heroMaterial';
import { HERO_HEIGHT, HERO_STYLE, proceduralHero } from './procedural';
import { bakeClip, boneRestPositions, buildClipSpecs, buildSkeleton, type BoneName, type Landmarks } from './rig';
import { G } from './shared';
import { TEAM_COLORS } from './arena';

interface Template {
  kind: 'procedural' | 'glb';
  L: Landmarks;
  clips: THREE.AnimationClip[];
  geo?: THREE.BufferGeometry;
  glb?: THREE.Group;
  height?: number;
}

const templates = new Map<HeroId, Template>();

/** Prepares all 5 heroes: loads + auto-rigs any GLB in the manifest, else builds the stand-in. */
export async function prepareHeroes(renderer: THREE.WebGLRenderer, manifest: Manifest) {
  await Promise.all(
    HERO_IDS.map(async (id) => {
      const m = manifest.heroes[id];
      if (m) {
        try {
          const scene = await loadGLB(renderer, m.file);
          const rig = autoRig(scene, m.landmarks, m.rotationY ?? 0);
          const stance = stanceWorld(rig.L, id);
          for (const w of m.weapons ?? []) {
            const ws = await loadGLB(renderer, w.file);
            attachWeapon(rig, stance, ws, w);
          }
          const clips = buildClipSpecs(HERO_STYLE[id]).map((s) => bakeClip(s, boneRestPositions(rig.L), 1));
          templates.set(id, { kind: 'glb', L: rig.L, clips, glb: rig.group, height: m.height });
          return;
        } catch (e) {
          console.warn(`[3v3] ${id}: GLB failed, using stand-in`, e);
        }
      }
      const p = proceduralHero(id);
      const clips = buildClipSpecs(HERO_STYLE[id]).map((s) => bakeClip(s, boneRestPositions(p.L), 1));
      templates.set(id, { kind: 'procedural', L: p.L, clips, geo: p.geo });
    }),
  );
}

/** World matrices of every bone in the hero's combat stance (Idle frame 0). */
function stanceWorld(L: Landmarks, id: HeroId) {
  const { bones, root } = buildSkeleton(L);
  const pose = buildClipSpecs(HERO_STYLE[id]).find((c) => c.name === 'Idle')!.pose(0);
  for (const n of Object.keys(pose.r) as BoneName[]) {
    const r = pose.r[n];
    if (r) bones[n].quaternion.setFromEuler(new THREE.Euler(r[0], r[1], r[2], 'XYZ'));
  }
  const h = pose.hip ?? [0, 0, 0];
  bones.hips.position.add(new THREE.Vector3(h[0], h[1], h[2]).multiplyScalar(L.height));
  root.quaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), pose.yaw ?? 0);
  root.updateMatrixWorld(true);
  const out = {} as Record<BoneName, THREE.Matrix4>;
  for (const n of Object.keys(bones) as BoneName[]) out[n] = bones[n].matrixWorld.clone();
  return out;
}

/**
 * Attaches a weapon GLB to a bone. The weapon is described in the hero's
 * stance pose: the model's +Y (its long axis, tip end) points along `dir`,
 * its +Z (the "face": blade flat, shield front) roughly along `face`, and the
 * point at `grip` (0 = bottom, 1 = top) sits in the fist. That transform is
 * converted to the bone's bind space so it follows every animation.
 */
function attachWeapon(rig: { bones: Record<BoneName, THREE.Bone>; L: Landmarks }, stance: Record<BoneName, THREE.Matrix4>, scene: THREE.Object3D, w: WeaponManifest) {
  const bone = rig.bones[w.bone];
  const box = new THREE.Box3().setFromObject(scene);
  const size = box.getSize(new THREE.Vector3());
  const grip = w.grip ?? 0.12;
  const length = w.length ?? 0.5;
  const inner = new THREE.Group();
  scene.position.set(-(box.min.x + box.max.x) / 2, -(box.min.y + size.y * grip), -(box.min.z + box.max.z) / 2);
  inner.add(scene);
  inner.scale.set(w.mirror ? -1 : 1, 1, 1).multiplyScalar(length / size.y);
  // desired transform in stance space
  const isHand = w.bone.startsWith('hand');
  const side = w.bone.endsWith('.L') ? 1 : -1;
  const handLen = rig.L.handEndL.x - rig.L.wristL.x;
  const local = new THREE.Vector3(...(w.offset ?? [isHand ? side * handLen * 0.42 : 0, isHand ? -0.008 : 0, 0]));
  const gripPos = local.clone().applyMatrix4(stance[w.bone]);
  if (w.stanceOffset) gripPos.add(new THREE.Vector3(...w.stanceOffset));
  const y = new THREE.Vector3(...(w.dir ?? [0, 1, 0])).normalize();
  const zHint = new THREE.Vector3(...(w.face ?? [0, 0, 1]));
  const x = new THREE.Vector3().crossVectors(y, zHint).normalize();
  const z = new THREE.Vector3().crossVectors(x, y).normalize();
  const desired = new THREE.Matrix4().makeBasis(x, y, z).setPosition(gripPos);
  const toBone = stance[w.bone].clone().invert().multiply(desired);
  const holder = new THREE.Group();
  toBone.decompose(holder.position, holder.quaternion, holder.scale);
  holder.add(inner);
  scene.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    m.castShadow = true;
    m.frustumCulled = false;
  });
  bone.add(holder);
}

export type LoopName = 'Idle' | 'Run' | 'Stun' | 'Victory';

export class HeroView {
  group = new THREE.Group();
  model: THREE.Object3D;
  mixer: THREE.AnimationMixer;
  fx: HeroFx;
  bones: Record<string, THREE.Bone> = {};
  height: number;
  private actions = new Map<string, THREE.AnimationAction>();
  private loop: LoopName = 'Idle';
  private current: THREE.AnimationAction | null = null;
  private oneShotUntil = 0;
  private flash = new THREE.Color();
  private flashGoal = 0;
  private flinch = 0;
  private yaw: number;
  private yawGoal: number;
  private ring: THREE.Mesh;
  private dissolve = -1;
  dead = false;
  private materials: THREE.MeshStandardMaterial[] = [];
  private time = 0;
  private hover = 0;
  /** extra visual vertical offset (knock-ups etc.) */
  lift = 0;

  constructor(
    public id: HeroId,
    public team: Team | -1,
  ) {
    const t = templates.get(id)!;
    this.height = t.height ?? HERO_HEIGHT[id];
    this.fx = makeHeroFx();
    if (t.kind === 'procedural') {
      const { skeleton, root, bones } = buildSkeleton(t.L);
      const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0 });
      patchHeroMaterial(mat, this.fx, true);
      this.materials.push(mat);
      const mesh = new THREE.SkinnedMesh(t.geo!, mat);
      mesh.add(root);
      mesh.bind(skeleton);
      mesh.castShadow = true;
      mesh.frustumCulled = false;
      this.model = mesh;
      this.bones = bones;
    } else {
      const clone = SkeletonUtils.clone(t.glb!) as THREE.Group;
      clone.traverse((o) => {
        const m = o as THREE.Mesh;
        if ((o as THREE.Bone).isBone) this.bones[o.name] = o as THREE.Bone;
        if (!m.isMesh) return;
        m.castShadow = true;
        m.frustumCulled = false;
        const mats = (Array.isArray(m.material) ? m.material : [m.material]).map((mm) => {
          const c = (mm as THREE.MeshStandardMaterial).clone();
          patchHeroMaterial(c, this.fx, false);
          this.materials.push(c);
          return c;
        });
        m.material = Array.isArray(m.material) ? mats : mats[0];
      });
      this.model = clone;
    }
    this.model.scale.setScalar(this.height);
    this.group.add(this.model);
    this.mixer = new THREE.AnimationMixer(this.model);
    for (const c of t.clips) {
      const a = this.mixer.clipAction(c);
      if (!c.userData.loop) {
        a.setLoop(THREE.LoopOnce, 1);
        a.clampWhenFinished = true;
      }
      this.actions.set(c.name, a);
    }
    this.yaw = this.yawGoal = team === 1 ? Math.PI : 0;
    this.model.rotation.y = this.yaw;
    // team ring
    this.ring = new THREE.Mesh(RING_GEO, ringMaterial(team >= 0 ? TEAM_COLORS[team] : new THREE.Color('#ffd36a')));
    this.ring.rotation.x = -Math.PI / 2;
    this.ring.position.y = 0.22;
    this.ring.renderOrder = 3;
    this.group.add(this.ring);
    this.playLoop('Idle', true);
    this.mixer.setTime(Math.random() * 2);
  }

  /** Dev: freeze on a clip at time t (fraction of its duration). */
  posePreview(name: string, frac: number) {
    this.mixer.stopAllAction();
    const a = this.actions.get(name)!;
    a.reset().play();
    a.paused = false;
    this.mixer.setTime(0);
    this.mixer.update(a.getClip().duration * frac);
    a.paused = true;
    this.current = a;
    this.oneShotUntil = Infinity;
  }

  playLoop(name: LoopName, instant = false) {
    this.loop = name;
    if (this.time < this.oneShotUntil) return;
    const a = this.actions.get(name)!;
    if (this.current === a) return;
    a.reset().setEffectiveTimeScale(1).setEffectiveWeight(1).play();
    if (this.current && !instant) this.current.crossFadeTo(a, 0.18, false);
    else if (this.current) this.current.stop();
    this.current = a;
  }

  /**
   * Play a one-shot clip so its impact frame lands `impactIn` seconds from now
   * (keeps animation in sync with the simulation's hit timing).
   */
  playOnce(name: 'Attack' | 'Cast' | 'Special' | 'Death' | 'Hit', impactIn?: number, total?: number) {
    const a = this.actions.get(name);
    if (!a) return;
    const clip = a.getClip();
    let scale = 1;
    if (impactIn !== undefined && impactIn > 0) scale = THREE.MathUtils.clamp((clip.duration * (clip.userData.impact as number)) / impactIn, 0.5, 3);
    else if (total) scale = THREE.MathUtils.clamp(clip.duration / total, 0.5, 3);
    a.reset().setEffectiveTimeScale(scale).setEffectiveWeight(1).play();
    if (this.current && this.current !== a) this.current.crossFadeTo(a, name === 'Attack' ? 0.06 : 0.1, false);
    this.current = a;
    this.oneShotUntil = name === 'Death' ? Infinity : this.time + clip.duration / scale - 0.12;
  }

  faceAngle(angle: number) {
    this.yawGoal = angle;
  }

  hit(strength: number, color = new THREE.Color(1, 1, 1)) {
    this.flash.copy(color).multiplyScalar(strength);
    this.flashGoal = 1;
    this.flinch = Math.min(1, this.flinch + strength * 0.8);
  }

  die() {
    this.dead = true;
    this.playOnce('Death');
    this.dissolve = 0;
    this.ring.visible = false;
  }

  setHover(v: number) {
    this.hover = v;
  }

  setRingVisible(v: boolean) {
    this.ring.visible = v && !this.dead;
  }

  bonePos(name: BoneName | string, out = new THREE.Vector3()) {
    const b = this.bones[name];
    if (!b) return this.group.getWorldPosition(out).setY(this.height * 0.6);
    return b.getWorldPosition(out);
  }

  update(dt: number) {
    this.time += dt;
    // return to loop after one-shots
    if (this.time >= this.oneShotUntil && this.current && this.current !== this.actions.get(this.loop) && !this.dead) {
      this.oneShotUntil = 0;
      const next = this.actions.get(this.loop)!;
      next.reset().setEffectiveTimeScale(1).setEffectiveWeight(1).play();
      this.current.crossFadeTo(next, 0.2, false);
      this.current = next;
    }
    this.mixer.update(dt);
    // additive flinch on the chest
    if (this.flinch > 0.001) {
      const ch = this.bones['chest'];
      if (ch) ch.rotation.x -= this.flinch * 0.35;
      const hd = this.bones['head'];
      if (hd) hd.rotation.x -= this.flinch * 0.2;
      this.flinch *= Math.exp(-dt * 12);
    }
    // face direction (shortest arc)
    let d = this.yawGoal - this.yaw;
    d = Math.atan2(Math.sin(d), Math.cos(d));
    this.yaw += d * Math.min(1, dt * 12);
    this.model.rotation.y = this.yaw;
    this.model.position.y = this.lift + this.hover * (0.25 + Math.sin(this.time * 6) * 0.05);
    // flash decay
    this.flashGoal *= Math.exp(-dt * 14);
    this.fx.uFlash.value.copy(this.flash).multiplyScalar(this.flashGoal);
    if (this.dissolve >= 0) {
      this.dissolve += dt;
      const k = Math.max(0, (this.dissolve - 0.9) / 1.1);
      this.fx.uDissolve.value = Math.min(1.05, k);
      if (k >= 1.05) this.group.visible = false;
    }
    (this.ring.material as THREE.ShaderMaterial).uniforms.uPulse.value = this.hover;
  }

  dispose() {
    this.mixer.stopAllAction();
    for (const m of this.materials) m.dispose();
    (this.ring.material as THREE.Material).dispose();
    this.group.removeFromParent();
  }
}

const RING_GEO = new THREE.RingGeometry(0.5, 0.74, 40);
function ringMaterial(color: THREE.Color) {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: { uColor: { value: color.clone() }, uTime: G.uTime, uPulse: { value: 0 } },
    vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor; uniform float uTime; uniform float uPulse; varying vec2 vUv;
      void main(){
        vec2 p = vUv - 0.5; float r = length(p) * 2.0;
        float a = atan(p.y, p.x);
        float band = smoothstep(0.68, 0.74, r) * (1.0 - smoothstep(0.9, 1.0, r));
        float dash = 0.75 + 0.25 * step(0.5, fract(a * 6.0 / 6.2831 + uTime * 0.15));
        float inner = (1.0 - smoothstep(0.0, 0.72, r)) * 0.0;
        float k = band * dash * (1.1 + uPulse * 1.5) + inner;
        gl_FragColor = vec4(uColor * k * 1.6, 1.0);
      }`,
  });
}
