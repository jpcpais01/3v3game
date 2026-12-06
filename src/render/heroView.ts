import * as THREE from 'three';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import type { HeroId, Team } from '../sim/types';
import { HERO_IDS } from '../sim/heroes';
import { autoRig } from './autorig';
import { loadGLB, type Manifest, type WeaponManifest } from './assets';
import { makeHeroFx, patchHeroMaterial, type HeroFx } from './heroMaterial';
import { HERO_HEIGHT, HERO_STYLE, proceduralHero } from './procedural';
import { applyMocap, loadMocap } from './mocap';
import { applyKeyed, loadKeyed } from './keyed';
import { bakeClip, boneRestPositions, buildClipSpecs, buildSkeleton, knuckle, type BoneName, type Landmarks } from './rig';
import { G } from './shared';
import { TEAM_COLORS } from './arena';
import { FootIK } from './footIk';
import { WeaponTrail } from './trail';
import { Archery } from './archery';
import { CastLayer } from './castLayer';

const TRAIL_COLOR: Partial<Record<HeroId, string>> = { torvak: '#9fd0ff', nyx: '#a86bff', sylvara: '#7dff9a' };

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
  await Promise.all([loadMocap(), loadKeyed()]);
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
          const rest = boneRestPositions(rig.L);
          const clips = applyKeyed(id, applyMocap(HERO_STYLE[id], buildClipSpecs(HERO_STYLE[id]).map((s) => bakeClip(s, rest, 1)), rest), rest);
          templates.set(id, { kind: 'glb', L: rig.L, clips, glb: rig.group, height: m.height });
          return;
        } catch (e) {
          console.warn(`[3v3] ${id}: GLB failed, using stand-in`, e);
        }
      }
      const p = proceduralHero(id);
      const rest = boneRestPositions(p.L);
      const clips = applyKeyed(id, applyMocap(HERO_STYLE[id], buildClipSpecs(HERO_STYLE[id]).map((s) => bakeClip(s, rest, 1)), rest), rest);
      templates.set(id, { kind: 'procedural', L: p.L, clips, geo: p.geo });
    }),
  );
}

/**
 * Principal axes of a mesh as a rotation: Y = longest axis (pointing up, the
 * way the model was authored), Z = thinnest axis (pointing to the model's front).
 */
function principalFrame(obj: THREE.Object3D): THREE.Quaternion {
  obj.updateMatrixWorld(true);
  const pts: THREE.Vector3[] = [];
  const v = new THREE.Vector3();
  obj.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    const a = m.geometry.attributes.position;
    const step = Math.max(1, Math.floor(a.count / 4000));
    for (let i = 0; i < a.count; i += step) pts.push(v.fromBufferAttribute(a, i).applyMatrix4(m.matrixWorld).clone());
  });
  const c = new THREE.Vector3();
  for (const p of pts) c.add(p);
  c.divideScalar(pts.length);
  const C = [0, 0, 0, 0, 0, 0, 0, 0, 0];
  for (const p of pts) {
    const d = [p.x - c.x, p.y - c.y, p.z - c.z];
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) C[i * 3 + j] += d[i] * d[j];
  }
  // Jacobi eigen-decomposition of the symmetric 3x3 covariance
  const A = C.slice();
  const V = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  for (let sweep = 0; sweep < 24; sweep++) {
    for (const [p, q] of [[0, 1], [0, 2], [1, 2]]) {
      const apq = A[p * 3 + q];
      if (Math.abs(apq) < 1e-12) continue;
      const theta = (A[q * 3 + q] - A[p * 3 + p]) / (2 * apq);
      const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
      const cs = 1 / Math.sqrt(t * t + 1), sn = t * cs;
      for (let k = 0; k < 3; k++) {
        const akp = A[k * 3 + p], akq = A[k * 3 + q];
        A[k * 3 + p] = cs * akp - sn * akq;
        A[k * 3 + q] = sn * akp + cs * akq;
      }
      for (let k = 0; k < 3; k++) {
        const apk = A[p * 3 + k], aqk = A[q * 3 + k];
        A[p * 3 + k] = cs * apk - sn * aqk;
        A[q * 3 + k] = sn * apk + cs * aqk;
      }
      for (let k = 0; k < 3; k++) {
        const vkp = V[k * 3 + p], vkq = V[k * 3 + q];
        V[k * 3 + p] = cs * vkp - sn * vkq;
        V[k * 3 + q] = sn * vkp + cs * vkq;
      }
    }
  }
  const axes = [0, 1, 2].map((i) => ({ val: A[i * 3 + i], vec: new THREE.Vector3(V[i], V[3 + i], V[6 + i]).normalize() })).sort((a, b) => b.val - a.val);
  const ey = axes[0].vec;
  if (ey.y < 0) ey.negate();
  const ez = axes[2].vec;
  if (ez.z < 0) ez.negate();
  const ex = new THREE.Vector3().crossVectors(ey, ez).normalize();
  ez.crossVectors(ex, ey).normalize();
  return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(ex, ey, ez));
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
  // Meshy weapons are often modelled at an angle: find the weapon's own axes
  // (long axis = handle-to-tip, thinnest axis = blade flat / shield front)
  const aligned = new THREE.Group();
  aligned.add(scene);
  aligned.quaternion.copy(principalFrame(scene).invert());
  aligned.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(aligned);
  const size = box.getSize(new THREE.Vector3());
  const grip = w.grip ?? 0.12;
  const length = w.length ?? 0.5;
  const inner = new THREE.Group();
  aligned.position.set(-(box.min.x + box.max.x) / 2, -(box.min.y + size.y * grip), -(box.min.z + box.max.z) / 2);
  inner.add(aligned);
  // trail anchors along the blade / shaft (in the grip-centred, unscaled frame)
  if (!w.bone.startsWith('foreArm')) {
    const tip = new THREE.Object3D();
    tip.name = 'wtip';
    tip.position.set(0, size.y * (1 - grip) * 0.97, 0);
    const mid = new THREE.Object3D();
    mid.name = 'wmid';
    mid.position.set(0, size.y * (1 - grip) * 0.45, 0);
    inner.add(tip, mid);
  }
  inner.scale.set(w.mirror ? -1 : 1, 1, 1).multiplyScalar(length / size.y);
  let toBone: THREE.Matrix4;
  const isHand = w.bone.startsWith('hand');
  const side = w.bone.endsWith('.L') ? 1 : -1;
  if (isHand && !w.dir) {
    // anatomical grip: the handle runs through the closed fist along the hand's
    // thumb axis (+z in the T-pose), blade flat parallel to the palm
    const L = rig.L;
    const handLen = L.handEndL.x - L.wristL.x;
    const kn = knuckle(L);
    const fist = new THREE.Vector3(side * (kn.x - L.wristL.x) * 0.92, (kn.y - L.wristL.y) - handLen * 0.34, kn.z - L.wristL.z);
    if (w.offset) fist.add(new THREE.Vector3(side * w.offset[0], w.offset[1], w.offset[2]));
    const y = new THREE.Vector3(0, 0, w.flip ? -1 : 1);
    const z = new THREE.Vector3(0, -1, 0);
    const x = new THREE.Vector3().crossVectors(y, z);
    const m = new THREE.Matrix4().makeBasis(x, y, z);
    if (w.roll) m.multiply(new THREE.Matrix4().makeRotationY(THREE.MathUtils.degToRad(w.roll) * side));
    toBone = m.setPosition(fist);
  } else {
    // stance-space placement (shields on the forearm etc.)
    const handLen = rig.L.handEndL.x - rig.L.wristL.x;
    const local = new THREE.Vector3(...(w.offset ?? [isHand ? side * handLen * 0.42 : 0, isHand ? -0.008 : 0, 0]));
    const gripPos = local.clone().applyMatrix4(stance[w.bone]);
    if (w.stanceOffset) gripPos.add(new THREE.Vector3(...w.stanceOffset));
    const y = new THREE.Vector3(...(w.dir ?? [0, 1, 0])).normalize();
    const zHint = new THREE.Vector3(...(w.face ?? [0, 0, 1]));
    const x = new THREE.Vector3().crossVectors(y, zHint).normalize();
    const z = new THREE.Vector3().crossVectors(x, y).normalize();
    const desired = new THREE.Matrix4().makeBasis(x, y, z).setPosition(gripPos);
    toBone = stance[w.bone].clone().invert().multiply(desired);
  }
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

const _e = new THREE.Euler();
const _qd = new THREE.Quaternion();
const _cq = new THREE.Quaternion();
const _hq = new THREE.Quaternion();
const _rel = new THREE.Quaternion();
const _idq = new THREE.Quaternion();
const _pq2 = new THREE.Quaternion();
const _fwd = new THREE.Vector3();
const _hp = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);
/** small rotation in the bone's own frame (quaternion-safe: never flips like Euler += does) */
function rotLocal(b: THREE.Object3D, x: number, y: number, z: number) {
  if (!x && !y && !z) return;
  _e.set(x, y, z, 'XYZ');
  b.quaternion.multiply(_qd.setFromEuler(_e));
}
/** turn a bone about any world axis (unit vector) */
const _ax = new THREE.Quaternion();
function rotWorldAxis(b: THREE.Object3D, axis: THREE.Vector3, a: number) {
  if (!a) return;
  b.parent!.getWorldQuaternion(_pq2);
  _qd.setFromAxisAngle(axis, a);
  b.quaternion.premultiply(_ax.copy(_pq2).invert().multiply(_qd).multiply(_pq2));
}
const _left = new THREE.Vector3();
const _upA = new THREE.Vector3(0, 1, 0);
const LIMITED = ['spine', 'chest', 'neck', 'head', 'clavicle.L', 'clavicle.R', 'upperArm.L', 'upperArm.R', 'foreArm.L', 'foreArm.R', 'hand.L', 'hand.R', 'thigh.L', 'thigh.R', 'shin.L', 'shin.R'];
const _fwdA = new THREE.Vector3();
/** turn a bone about the world vertical axis */
function rotWorldY(b: THREE.Object3D, a: number) {
  if (!a) return;
  b.parent!.getWorldQuaternion(_pq2);
  _qd.setFromAxisAngle(_up, a);
  // local' = P⁻¹ · R · P · local
  b.quaternion.premultiply(_pq2.clone().invert().multiply(_qd).multiply(_pq2));
}
/** smooth 1D value noise in [-1, 1] */
function noise1(x: number) {
  const i = Math.floor(x);
  const f = x - i;
  const h = (n: number) => {
    const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
    return (s - Math.floor(s)) * 2 - 1;
  };
  const u = f * f * (3 - 2 * f);
  return h(i) * (1 - u) + h(i + 1) * u;
}

/** dev switches for isolating procedural layers (?dev only) */
export const DBG = { skip: new Set<string>() };

export type LoopName = 'Idle' | 'Run' | 'Stun' | 'Victory';
export type OneShotName = 'Attack' | 'Attack2' | 'Cast' | 'Special' | 'Death' | 'Hit' | 'Flourish';
const LOOPS: LoopName[] = ['Idle', 'Run', 'Stun', 'Victory'];
const RUN_CYCLE = 0.62;

/** semi-implicit damped spring on a 2D value toward (gx, gy) */
function spring2(v: THREE.Vector2, vel: THREE.Vector2, gx: number, gy: number, w: number, zeta: number, dt: number) {
  const h = Math.min(dt, 0.05);
  vel.x += ((gx - v.x) * w * w - 2 * zeta * w * vel.x) * h;
  vel.y += ((gy - v.y) * w * w - 2 * zeta * w * vel.y) * h;
  v.x += vel.x * h;
  v.y += vel.y * h;
}

export class HeroView {
  group = new THREE.Group();
  model: THREE.Object3D;
  mixer: THREE.AnimationMixer;
  fx: HeroFx;
  bones: Record<string, THREE.Bone> = {};
  height: number;
  private actions = new Map<string, THREE.AnimationAction>();
  private loop: LoopName = 'Idle';
  /** blend weights of the looping layers (idle / run / stun / victory) */
  private loopW: Record<LoopName, number> = { Idle: 1, Run: 0, Stun: 0, Victory: 0 };
  private loopV: Record<LoopName, number> = { Idle: 0, Run: 0, Stun: 0, Victory: 0 };
  private one: { a: THREE.AnimationAction; t0: number; end: number; fadeIn: number; fadeOut: number; name: string } | null = null;
  /** kept for the dev harness: Infinity freezes the current one-shot */
  private oneShotUntil = 0;
  private flash = new THREE.Color();
  private flashGoal = 0;
  private yaw: number;
  private yawGoal: number;
  private yawVel = 0;
  private ring: THREE.Mesh;
  private dissolve = -1;
  dead = false;
  private materials: THREE.MeshStandardMaterial[] = [];
  private time = 0;
  private hover = 0;
  /** extra visual vertical offset (knock-ups etc.) */
  lift = 0;
  // ── procedural layers
  private lastPos = new THREE.Vector3(NaN, 0, 0);
  private vel = new THREE.Vector3();
  private acc = new THREE.Vector3();
  private lean = new THREE.Vector2(); // x = forward pitch, y = bank
  private leanVel = new THREE.Vector2();
  private hitRot = new THREE.Vector2(); // x = pitch (back), y = roll
  private hitRotVel = new THREE.Vector2();
  private kb = new THREE.Vector2(); // knockback offset (world xz)
  private kbVel = new THREE.Vector2();
  private freeze = 0;
  private freezeAmp = 0;
  private runRef: number;
  private runScale = 1;
  readonly weaponTips: THREE.Object3D[] = [];
  readonly weaponMids: THREE.Object3D[] = [];
  private tmpTip = new THREE.Vector3();
  private trails: { trail: WeaponTrail; last: THREE.Vector3; on: number }[] = [];
  private ik: FootIK;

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
        if (o.name === 'wtip') this.weaponTips.push(o);
        if (o.name === 'wmid') this.weaponMids.push(o);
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
    this.model.rotation.order = 'YXZ';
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
    // the run cycle covers two strides of 2·hip·sin(swing): play it at the speed that keeps feet planted
    const hipH = (t.L.hips.y / (t.L.height || 1)) * this.height;
    // a step covers hip·(sin(flex) + sin(extension)); two steps per cycle
    const runClip = t.clips.find((c) => c.name === 'Run');
    // mocap jog ≈ 3.3 hip-heights/s and sprint ≈ 5.5 at their native rate (stride of a real runner)
    this.runRef = runClip?.userData.speed ? hipH * (runClip.userData.speed as number) : runClip?.userData.mocap ? hipH * (runClip.duration < 0.8 ? 5.5 : 3.3) : (2 * hipH * (Math.sin(1.05) + Math.sin(0.62))) / RUN_CYCLE;
    this.yaw = this.yawGoal = team === 1 ? Math.PI : 0;
    this.model.rotation.y = this.yaw;
    // team ring
    this.ring = new THREE.Mesh(RING_GEO, ringMaterial(team >= 0 ? TEAM_COLORS[team] : new THREE.Color('#ffd36a')));
    this.ring.rotation.x = -Math.PI / 2;
    this.ring.position.y = 0.22;
    this.ring.renderOrder = 3;
    this.group.add(this.ring);
    const tc = TRAIL_COLOR[id];
    if (tc)
      for (let i = 0; i < Math.min(this.weaponTips.length, this.weaponMids.length); i++) {
        const trail = new WeaponTrail(this.weaponMids[i], this.weaponTips[i], tc);
        this.group.add(trail.mesh);
        this.trails.push({ trail, last: new THREE.Vector3(NaN, 0, 0), on: 0 });
      }
    this.ik = new FootIK(this.bones, this.group);
    this.bounce = HERO_STYLE[id] === 'assassin' ? 1 : HERO_STYLE[id] === 'knight' ? 0.6 : 0;
    this.boneList = Object.values(this.bones);
    // Cinderra's free hand gathers, coils and hurls her spells (the staff stays in the other)
    if (HERO_STYLE[id] === 'mage' && this.bones['upperArm.L'] && this.bones['spine']) this.cast = new CastLayer(this.bones as Record<string, THREE.Bone>, 'L');
    if (HERO_STYLE[id] === 'archer' && this.bones['upperArm.L'] && this.bones['fingers.R']) {
      this.archery = new Archery(this.bones, this.model);
      this.group.add(this.archery.object);
    }
    for (const n of LOOPS) {
      const a = this.actions.get(n);
      if (!a) continue;
      a.reset().play();
      a.setEffectiveWeight(n === 'Idle' ? 1 : 0);
      a.time = Math.random() * a.getClip().duration;
    }
  }

  /** Dev: freeze on a clip at time t (fraction of its duration). */
  posePreview(name: string, frac: number) {
    this.mixer.stopAllAction();
    const a = this.actions.get(name)!;
    a.reset().play();
    a.setEffectiveWeight(1);
    a.paused = false;
    this.mixer.setTime(0);
    this.mixer.update(a.getClip().duration * frac);
    a.paused = true;
    this.mixed = [];
    this.one = null;
    this.prevOne = null;
    this.pending = null;
    this.oneShotUntil = Infinity;
  }

  playLoop(name: LoopName, _instant = false) {
    this.loop = name;
    if (_instant) for (const n of LOOPS) {
      this.loopW[n] = n === name ? 1 : 0;
      this.loopV[n] = 0;
    }
  }

  /**
   * Play a one-shot clip so its impact frame lands `impactIn` seconds from now
   * (keeps animation in sync with the simulation's hit timing).
   */
  playOnce(name: OneShotName, impactIn?: number, total?: number) {
    if (name === 'Hit' && this.pending) return; // a strike is about to start: don't let a flinch cancel it
    if (this.cast) {
      // a hand-keyed cast already moves the free hand: the procedural cast layer only drives mocap casts
      if (name === 'Cast' && impactIn && !this.dead && !this.actions.get('Cast')?.getClip().userData.keyed) this.cast.start(this.time, impactIn);
      else if (name === 'Death' || name === 'Special') this.cast.stop();
    }
    if (name === 'Attack2' && !this.actions.has('Attack2')) name = 'Attack';
    let clipName: string = name;
    if ((name === 'Attack' || name === 'Attack2') && this.actions.has('Attack3')) {
      // several swings to pick from: never the same one twice in a row
      const pool = ['Attack', 'Attack2', 'Attack3', 'Attack4'].filter((n) => n !== this.lastAttack && this.actions.has(n));
      clipName = pool[Math.floor(Math.random() * pool.length)];
    }
    if (name === 'Attack' || name === 'Attack2') this.lastAttack = clipName;
    // two ways to fall
    if (name === 'Death' && this.actions.has('Death2') && Math.random() < 0.5) clipName = 'Death2';
    if (name === 'Hit' && this.actions.has('Hit2') && Math.random() < 0.5) clipName = 'Hit2';
    this.pending = null;
    const a0 = this.actions.get(clipName);
    if (!a0) return;
    // a long wind-up used to play the whole swing in slow motion (down to 0.5x: floaty, robotic); instead
    // hold the stance a beat and strike at about natural speed so the hit still lands on the sim's beat
    if (impactIn !== undefined && impactIn > 0 && !this.archery && name !== 'Death') {
      const lead = (a0.getClip().duration * (a0.getClip().userData.impact as number)) / 0.9;
      if (impactIn - lead > 0.05) {
        this.pending = { name, clipName, at: this.time + (impactIn - lead), impactIn: lead, total };
        return;
      }
    }
    this.startClip(name, clipName, impactIn, total);
  }

  private pending: { name: OneShotName; clipName: string; at: number; impactIn: number; total?: number } | null = null;

  private startClip(name: OneShotName, clipName: string, impactIn?: number, total?: number) {
    const a = this.actions.get(clipName);
    if (!a) return;
    const clip = a.getClip();
    let scale = 1;
    let start = 0;
    if (impactIn !== undefined && impactIn > 0) {
      const hitAt = clip.duration * (clip.userData.impact as number);
      scale = THREE.MathUtils.clamp(hitAt / impactIn, 0.5, 3);
      // a short wind-up used to fast-forward the whole swing (up to 3x: twitchy, robotic); instead play at
      // most 1.3x and start part-way into the wind-up so the hit still lands on the sim's beat
      // (not for the archer: her arm IK reads the clip's progress as shot phases)
      if (scale > 1.3 && !this.archery) {
        start = Math.max(0, hitAt - 1.3 * impactIn);
        scale = Math.max(0.5, (hitAt - start) / impactIn);
      }
    }
    else if (total) scale = THREE.MathUtils.clamp(clip.duration / total, 0.5, 3);
    // quick strikes still ease in over a few frames: a 1-2 frame snap made arms jump 2-3 rad in one frame
    const fadeIn = name === 'Attack' || name === 'Attack2' ? 0.11 : name === 'Hit' ? 0.08 : 0.14;
    let act = a;
    if (this.one) {
      // the running one-shot cross-fades out under the new one instead of being cut off
      if (this.prevOne && this.prevOne.a !== act) this.prevOne.a.stop();
      if (this.one.a === act) {
        // same clip again while it still shows: play a twin so the old one can fade out
        let twin = this.twins.get(clip);
        if (!twin) this.twins.set(clip, (twin = this.mixer.clipAction(clip.clone())));
        act = twin === this.one.a ? a : twin;
      }
      this.prevOne = { a: this.one.a, w0: this.oneW, t0: this.time, dur: fadeIn * 1.4 };
    }
    if (this.prevOne?.a === act) {
      this.prevOne.a.stop();
      this.prevOne = null;
    }
    if (name === 'Death') {
      scale *= 0.86 + Math.random() * 0.26;
      const sg = Math.abs(this.lastHitSide) > 0.2 ? Math.sign(this.lastHitSide) : Math.random() < 0.5 ? -1 : 1;
      this.death = { t0: this.time, dur: (clip.duration - start) / scale, twist: sg * (0.2 + Math.random() * 0.65), tilt: (Math.random() - 0.5) * 0.3 };
    }
    act.reset().setEffectiveTimeScale(scale).setEffectiveWeight(0).play();
    act.time = start;
    const dur = (clip.duration - start) / scale;
    this.one = { a: act, t0: this.time, end: name === 'Death' ? Infinity : this.time + dur, fadeIn, fadeOut: Math.min(0.22, dur * 0.3), name };
    this.oneShotUntil = name === 'Death' ? Infinity : this.time + dur;
  }

  faceAngle(angle: number) {
    this.yawGoal = angle;
  }

  /**
   * Hit reaction: colour flash plus a physical flinch away from `from`
   * (world position of the attacker) and a small knockback.
   */
  hit(strength: number, color = new THREE.Color(1, 1, 1), from?: THREE.Vector3) {
    this.flash.copy(color).multiplyScalar(strength);
    this.flashGoal = 1;
    // push direction in world xz
    let px = -Math.sin(this.yaw);
    let pz = -Math.cos(this.yaw);
    if (from) {
      px = this.group.position.x - from.x;
      pz = this.group.position.z - from.z;
      const l = Math.hypot(px, pz) || 1;
      px /= l;
      pz /= l;
    }
    // into the character's frame: forward = (sin yaw, cos yaw), left = (cos yaw, -sin yaw)
    const fwd = px * Math.sin(this.yaw) + pz * Math.cos(this.yaw);
    const side = px * Math.cos(this.yaw) - pz * Math.sin(this.yaw);
    const s = Math.min(1.2, strength) * (0.85 + Math.random() * 0.3); // no two flinches alike
    this.giveV += 1.1 * s; // the knees buckle a touch under the blow
    this.hitRotVel.x += fwd * 8 * s; // pushed back → lean back (x > 0 leans forward)
    this.hitRotVel.y += side * 7 * s;
    this.kbVel.x += px * 5 * s;
    this.kbVel.y += pz * 5 * s;
    this.lastHitSide = side;
  }
  private lastHitSide = 0;
  // deaths vary: speed, a stagger-turn away from the killing blow and a sideways topple
  private death = { t0: 0, dur: 1, twist: 0, tilt: 0 };

  private lastAttack = '';
  private glance = 0;
  private glanceT = Math.random() * 3;
  // idle weight shift (contrapposto): which leg carries the body, sprung so it settles with a little sway
  private shift = 0;
  private shiftV = 0;
  private shiftGoal = 0;
  private shiftT = 1 + Math.random() * 3;
  // arms trail the body's accelerations (pendulum overlap on starts, stops and lunges)
  private swing = 0;
  private swingV = 0;
  // turns: eyes and chest arrive first, the hips follow (the yaw still to go)
  private turnLeft = 0;
  private limPrev = new Map<THREE.Bone, THREE.Quaternion>();
  private moving = false;
  private peak = 0;
  /** set while squared up to a foe: melee fighters stay light on their knees */
  combat = false;
  private ready = 0;
  private bounce = 0; // per style: knee-bounce depth (0 = none)
  // idle fidget: now and then a deep breath, shoulders rise and drop (a settle), never in sync
  private fidgetT = 4 + Math.random() * 8;
  private fidgetAt = -1;
  private fidgetAmp = 1;
  private fidW = 1;
  private lead = 0;
  private leadV = 0;
  // knee give when the body lands (drop-in, knock-ups): sprung so it sinks, overshoots a touch and settles
  private give = 0;
  private giveV = 0;
  private airY = 0;
  private airV = 0;
  private boneList: THREE.Bone[] = [];
  private mixed: THREE.Quaternion[] = [];
  private archery: Archery | null = null;
  private cast: CastLayer | null = null;
  private oneW = 0;
  private lastImpact = 0.6;
  private prevOne: { a: THREE.AnimationAction; w0: number; t0: number; dur: number } | null = null;
  private twins = new Map<THREE.AnimationClip, THREE.AnimationAction>();
  private aimTmp = new THREE.Vector3();
  private get shooting() {
    return !!this.one && !this.dead && (this.one.name === 'Attack' || this.one.name === 'Attack2' || this.one.name === 'Cast' || this.one.name === 'Special');
  }
  /** per-instance randomness (timing, sway) so two copies of a hero never move in lockstep */
  private seed = Math.random();
  private lungeAt = -1;
  private lungePow = 0;
  /** Melee step-in: the body surges toward its facing just before the blow lands. */
  lunge(power: number, inSec: number) {
    this.lungeAt = this.time + Math.max(0, inSec);
    this.lungePow = power;
  }

  /** colour flash only (heals, power-ups) */
  tint(strength: number, color: THREE.Color) {
    this.flash.copy(color).multiplyScalar(strength);
    this.flashGoal = 1;
  }

  /** World point the head should turn toward (camera, target); null = straight ahead. */
  lookTarget: THREE.Vector3 | null = null;
  private look = new THREE.Vector2();

  /** Drop-in when placed on the board: falls, lands with a squash. */
  land(height = 0.9) {
    this.lift = height;
    this.dropVel = 0;
    this.dropping = true;
  }
  private dropVel = 0;
  private dropping = false;
  private squash = 0;
  private squashVel = 0;

  /** Hit-stop: briefly freezes the animation (impact weight). */
  hitStop(dur: number, shake = 0) {
    this.freeze = Math.max(this.freeze, dur);
    this.freezeAmp = Math.max(this.freezeAmp, shake);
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

  /** true while a one-shot (attack / cast / special) is driving the body */
  get acting() {
    return (!!this.one && this.one.name !== 'Death') || !!this.pending;
  }
  get speed() {
    return Math.hypot(this.vel.x, this.vel.z);
  }

  update(dt: number) {
    this.time += dt;
    const dev = this.oneShotUntil === Infinity && !this.one;
    // ── measured velocity / acceleration (drives run speed, leaning)
    const pos = this.group.position;
    if (dt > 0) {
      if (Number.isNaN(this.lastPos.x) || this.lastPos.distanceTo(pos) > 1.5) this.lastPos.copy(pos);
      const vx = (pos.x - this.lastPos.x) / dt;
      const vz = (pos.z - this.lastPos.z) / dt;
      const k = 1 - Math.exp(-dt * 12);
      const ax = (vx - this.vel.x) * k;
      const az = (vz - this.vel.z) * k;
      this.vel.x += ax;
      this.vel.z += az;
      this.acc.x += (ax / dt - this.acc.x) * (1 - Math.exp(-dt * 8));
      this.acc.z += (az / dt - this.acc.z) * (1 - Math.exp(-dt * 8));
      this.lastPos.copy(pos);
    }
    const speed = this.speed;
    // footwork: a small dip as the body pushes off, and a braking dip (more after a sprint) as it stops
    if (!this.dead) {
      if (!this.moving && speed > 1.2) {
        this.moving = true;
        this.peak = speed;
        this.giveV += 1.3;
      } else if (this.moving) {
        this.peak = Math.max(this.peak, speed);
        if (speed < Math.max(0.35, this.peak * 0.4)) {
          this.moving = false;
          this.giveV += 0.8 + 1.4 * Math.min(1, this.peak / 4);
        }
      }
    }
    // ── hit-stop
    let adt = dt;
    if (this.freeze > 0) {
      this.freeze -= dt;
      adt = dt * 0.03;
    } else this.freezeAmp = 0;
    if (this.pending && this.time >= this.pending.at) {
      const pd = this.pending;
      this.pending = null;
      if (!this.dead) this.startClip(pd.name, pd.clipName, pd.impactIn, pd.total);
    }
    if (!dev) {
      // ── layer weights
      let oneW = 0;
      if (this.one) {
        const o = this.one;
        const tIn = Math.min(1, (this.time - o.t0) / o.fadeIn);
        const tOut = o.end === Infinity ? 1 : Math.min(1, Math.max(0, (o.end - this.time) / o.fadeOut));
        oneW = Math.min(tIn, tOut);
        oneW = oneW * oneW * (3 - 2 * oneW);
        if (this.time >= o.end && !this.dead) {
          o.a.stop();
          this.one = null;
          oneW = 0;
        } else o.a.setEffectiveWeight(oneW);
      }
      this.oneW = oneW;
      let prevW = 0;
      if (this.prevOne) {
        const pr = this.prevOne;
        const k = Math.min(1, (this.time - pr.t0) / pr.dur);
        prevW = Math.min(pr.w0 * (1 - k * k * (3 - 2 * k)), 1 - oneW);
        if (k >= 1 || prevW <= 0.001) {
          pr.a.stop();
          this.prevOne = null;
          prevW = 0;
        } else pr.a.setEffectiveWeight(prevW);
      }
      const restW = Math.max(0, 1 - oneW - prevW);
      const runTarget = this.loop === 'Run' ? 1 : this.loop === 'Idle' ? THREE.MathUtils.smoothstep(speed, 0.4, 1.4) : 0;
      // critically damped spring per loop: blends start and settle with zero velocity, where the old
      // exponential jumped a quarter of the way on the first frame (arms snapped when a run began)
      const om = 10, h = Math.min(dt, 0.05);
      let sum = 0;
      for (const n of LOOPS) {
        const goal = n === 'Run' ? runTarget : n === 'Idle' ? (this.loop === 'Idle' || this.loop === 'Run' ? 1 - runTarget : 0) : this.loop === n ? 1 : 0;
        // (the cheer raises the arms ~3 rad: it gets a slower blend so they rise instead of snapping up)
        const o = n === 'Victory' ? 5.5 : om;
        this.loopV[n] += (o * o * (goal - this.loopW[n]) - 2 * o * this.loopV[n]) * h;
        this.loopW[n] = THREE.MathUtils.clamp(this.loopW[n] + this.loopV[n] * h, 0, 1);
        sum += this.loopW[n];
      }
      for (const n of LOOPS) this.actions.get(n)?.setEffectiveWeight((this.loopW[n] / Math.max(1e-4, sum)) * restW);
      // stride-matched run cadence
      const goalScale = THREE.MathUtils.clamp(speed / this.runRef, 0.75, 1.45);
      this.runScale += (goalScale - this.runScale) * (1 - Math.exp(-dt * 6));
      this.actions.get('Run')?.setEffectiveTimeScale(this.runScale);
      // idles breathe at their own, slowly wandering pace
      this.actions.get('Idle')?.setEffectiveTimeScale(0.88 + 0.12 * this.seed + 0.1 * noise1(this.time * 0.07 + this.seed * 50));
      this.actions.get('Victory')?.setEffectiveTimeScale(0.9 + 0.2 * this.seed + 0.08 * noise1(this.time * 0.11 + this.seed * 30));
    }
    // The mixer only writes a bone when its blended value CHANGED since the last frame, so the
    // procedural layers below (look, sway, IK, archery) would pile up frame after frame on bones a
    // clip holds still. Put back the mixer's own pose first, then let it update.
    if (this.mixed.length) for (let i = 0; i < this.boneList.length; i++) this.boneList[i].quaternion.copy(this.mixed[i]);
    this.mixer.update(adt);
    if (!this.mixed.length) this.mixed = this.boneList.map((b) => b.quaternion.clone());
    else for (let i = 0; i < this.boneList.length; i++) this.mixed[i].copy(this.boneList[i].quaternion);

    // ── facing: critically damped spring on yaw
    let d = this.yawGoal - this.yaw;
    d = Math.atan2(Math.sin(d), Math.cos(d));
    const w = this.acting ? 22 : 15;
    this.yawVel += (d * w * w - 2 * w * this.yawVel) * Math.min(dt, 0.05);
    this.yaw += this.yawVel * Math.min(dt, 0.05);
    this.turnLeft = d;
    // ── lean into acceleration and bank into turns
    const sy = Math.sin(this.yaw);
    const cy = Math.cos(this.yaw);
    const accF = this.acc.x * sy + this.acc.z * cy;
    const leanGoalX = THREE.MathUtils.clamp(accF * 0.018 + Math.min(speed, 4) * 0.012, -0.12, 0.16);
    const leanGoalY = THREE.MathUtils.clamp(-this.yawVel * Math.min(speed, 4) * 0.02, -0.2, 0.2);
    spring2(this.lean, this.leanVel, leanGoalX, leanGoalY, 10, 0.75, dt);
    // ── hit flinch (bouncy) and knockback (damped)
    spring2(this.hitRot, this.hitRotVel, 0, 0, 16, 0.45, dt);
    if (this.lungeAt >= 0 && this.time >= this.lungeAt) {
      this.lungeAt = -1;
      this.kbVel.x += Math.sin(this.yaw) * this.lungePow;
      this.kbVel.y += Math.cos(this.yaw) * this.lungePow;
    }
    spring2(this.kb, this.kbVel, 0, 0, 11, 0.8, dt);
    const fl = this.hitRot;
    const sp = this.bones['spine'];
    const ch = this.bones['chest'];
    const hd = this.bones['head'];
    const nk = this.bones['neck'];
    if (!dev) this.archery?.turn(this.shooting, dt, this.dead ? 0 : this.loopW.Idle);
    if (sp && ch && hd && !dev) {
      // breathing / sway noise: each hero drifts on its own slow, non-repeating curves (idle only)
      // (victory poses breathe and sway too: a held cheer read as a statue)
      const idleW = (this.loopW.Idle + this.loopW.Victory * 0.8) * (this.one ? 0.3 : 1);
      const t = this.time + this.seed * 17;
      const n1 = noise1(t * 0.31) * idleW;
      const n2 = noise1(t * 0.23 + 40) * idleW;
      const n3 = noise1(t * 0.47 + 80) * idleW;
      if (DBG.skip.has('noise')) { /* dev */ } else {
      rotLocal(sp, fl.x * 0.35 + n1 * 0.035, n2 * 0.05, fl.y * 0.3 + n3 * 0.025);
      rotLocal(ch, fl.x * 0.45, n3 * 0.04, fl.y * 0.35);
      rotLocal(hd, fl.x * 0.4 - this.lean.x * 0.5 + n2 * 0.05, n1 * 0.12, fl.y * 0.3 - this.lean.y * 0.4);
      }
      // secondary motion (the hand-keyed test's lesson: springs and overlap read as alive)
      if (!DBG.skip.has('secondary')) {
        const hh = Math.min(dt, 0.05);
        _left.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
        _fwdA.set(Math.sin(this.yaw), 0, Math.cos(this.yaw));
        // weight shift: every few seconds at rest the body settles onto one leg, hips up on that side,
        // shoulders tilting against them; the planted feet (foot IK) make the other knee give
        const rest = this.dead ? 0 : (this.loopW.Idle + this.loopW.Victory * 0.7) * (this.one ? 0.25 : 1);
        this.shiftT -= dt;
        if (this.shiftT <= 0) {
          this.shiftT = 2.5 + Math.random() * 4.5;
          this.shiftGoal = Math.random() < 0.25 ? 0 : (Math.random() < 0.5 ? -1 : 1) * (0.6 + Math.random() * 0.4);
        }
        const ws = 3.2;
        this.shiftV += (ws * ws * (this.shiftGoal * rest - this.shift) - 2 * 0.8 * ws * this.shiftV) * hh;
        this.shift += this.shiftV * hh;
        const hp = this.bones['hips'];
        if (hp && Math.abs(this.shift) > 1e-4) {
          rotWorldAxis(hp, _fwdA, this.shift * 0.07);
          rotWorldAxis(sp, _fwdA, -this.shift * 0.05);
          rotWorldAxis(ch, _fwdA, -this.shift * 0.06);
          rotWorldAxis(hd, _fwdA, this.shift * 0.04);
        }
        // arm pendulum: accelerating forward leaves the arms behind, stopping throws them forward,
        // and an underdamped spring lets them overshoot and settle
        const drive = this.dead ? 0 : 1 - this.oneW * 0.75;
        const goalSwing = THREE.MathUtils.clamp(accF * 0.03, -0.3, 0.3) * drive;
        const wa = 8;
        this.swingV += (wa * wa * (goalSwing - this.swing) - 2 * 0.35 * wa * this.swingV) * hh;
        this.swing += this.swingV * hh;
        const drag = THREE.MathUtils.clamp(this.swingV * 0.04, -0.2, 0.2);
        for (const sd of ['L', 'R']) {
          const ua = this.bones['upperArm.' + sd];
          const fa = this.bones['foreArm.' + sd];
          if (ua) rotWorldAxis(ua, _left, this.swing);
          if (fa) rotWorldAxis(fa, _left, drag);
        }
        // fidget: inhale (chest lifts, shoulders rise, chin up a touch), then a sigh that drops the
        // shoulders a little below rest before they settle
        this.fidgetT -= dt * rest;
        if (this.fidgetT <= 0 && this.fidgetAt < 0) {
          this.fidgetAt = this.time;
          this.fidgetAmp = 0.7 + Math.random() * 0.5;
          this.fidgetT = 7 + Math.random() * 9;
          if (Math.random() < 0.6) this.shiftT = Math.min(this.shiftT, 0.9); // often ends on the other leg
        }
        this.fidW += (Math.max(rest, 0.2) - this.fidW) * (1 - Math.exp(-dt * 6)); // (rest steps when a strike starts)
        if (this.fidgetAt >= 0) {
          const u = (this.time - this.fidgetAt) / 1.9;
          if (u >= 1) this.fidgetAt = -1;
          else {
            const up = Math.sin(Math.PI * Math.min(1, u / 0.55)) ** 2;
            const sag = u > 0.45 ? Math.sin((Math.PI * (u - 0.45)) / 0.55) ** 2 : 0;
            const f = (up - 0.35 * sag) * this.fidgetAmp * this.fidW;
            rotWorldAxis(ch, _left, -f * 0.09);
            rotWorldAxis(hd, _left, -f * 0.05);
            const cl = this.bones['clavicle.L'];
            const cr = this.bones['clavicle.R'];
            if (cl) rotWorldAxis(cl, _fwdA, f * 0.12);
            if (cr) rotWorldAxis(cr, _fwdA, -f * 0.12);
          }
        }
        // turn lead: what is left of a turn shows up front in the head and chest, so they arrive first
        // and the body unwinds behind them
        // (sprung: a new target can swing the goal half a turn in one frame)
        const leadGoal = this.dead ? 0 : THREE.MathUtils.clamp(this.turnLeft, -1.1, 1.1) * (1 - this.oneW * 0.5);
        const wl = 16;
        this.leadV += (wl * wl * (leadGoal - this.lead) - 2 * 0.9 * wl * this.leadV) * hh;
        this.lead += this.leadV * hh;
        const lead = this.lead;
        if (Math.abs(lead) > 1e-3) {
          rotWorldAxis(sp, _upA, lead * 0.12);
          rotWorldAxis(ch, _upA, lead * 0.14);
          rotWorldAxis(hd, _upA, lead * 0.3);
        }
        // landing: chest folds over the bending knees, head stays level, arms ride down a beat late
        if (Math.abs(this.give) > 1e-3) {
          const g = Math.max(-0.3, this.give);
          rotWorldAxis(sp, _left, g * 0.22);
          rotWorldAxis(ch, _left, g * 0.12);
          rotWorldAxis(hd, _left, -g * 0.2);
          for (const sd of ['L', 'R']) {
            const ua = this.bones['upperArm.' + sd];
            if (ua) rotWorldAxis(ua, _fwdA, (sd === 'L' ? -1 : 1) * -g * 0.25);
          }
        }
      }
      // look: turn the head (and a little of the chest) toward the target, measured against where
      // the chest points NOW (so it works on top of any animation), eased and capped
      let ly = 0;
      let lp = 0;
      if (this.lookTarget && !this.dead && !DBG.skip.has('look')) {
        this.group.updateMatrixWorld(true);
        ch.getWorldQuaternion(_cq);
        const f = _fwd.set(0, 0, 1).applyQuaternion(_cq);
        hd.getWorldPosition(_hp);
        const dx = this.lookTarget.x - _hp.x;
        const dz = this.lookTarget.z - _hp.z;
        let a = Math.atan2(dx, dz) - Math.atan2(f.x, f.z);
        a = Math.atan2(Math.sin(a), Math.cos(a));
        // targets behind the shoulder: don't wrench the neck round, look ahead instead
        ly = Math.abs(a) > 2.0 ? 0 : THREE.MathUtils.clamp(a, -1.05, 1.05);
        lp = THREE.MathUtils.clamp(Math.atan2(_hp.y - this.lookTarget.y, Math.hypot(dx, dz)), -0.3, 0.35);
      }
      else if (!this.dead && !this.one && this.loopW.Idle > 0.7) {
        // nothing to watch: now and then glance around, hold it, come back
        this.glanceT -= dt;
        if (this.glanceT <= 0) {
          this.glanceT = 1.8 + Math.random() * 3.5;
          this.glance = Math.random() < 0.45 ? 0 : (Math.random() - 0.5) * 1.3;
        }
        ly = this.glance;
        lp = this.glance ? -0.05 : 0;
      }
      const kl = 1 - Math.exp(-dt * 4.5);
      this.look.x += (ly - this.look.x) * kl;
      this.look.y += (lp - this.look.y) * kl;
      rotWorldY(ch, this.look.x * 0.18);
      if (nk) rotWorldY(nk, this.look.x * 0.37);
      rotWorldY(hd, this.look.x * (nk ? 0.45 : 0.82));
      rotLocal(hd, this.look.y * 0.6, 0, 0);
      // hard limit: whatever the layers add up to, the head stays within a human range of the chest
      ch.getWorldQuaternion(_cq);
      hd.getWorldQuaternion(_hq);
      _rel.copy(_cq).invert().multiply(_hq);
      const ang = 2 * Math.acos(Math.min(1, Math.abs(_rel.w)));
      if (ang > 1.25 && !DBG.skip.has('clamp')) {
        _rel.slerp(_idq, 1 - 1.25 / ang);
        _hq.copy(_cq).multiply(_rel);
        hd.parent!.getWorldQuaternion(_pq2);
        hd.quaternion.copy(_pq2.invert().multiply(_hq));
      }
    }
    let dTw = 0;
    let dTl = 0;
    if (this.dead && !dev) {
      // the turn leads (stagger), the topple follows as the body goes down
      const u = Math.min(1, (this.time - this.death.t0) / Math.max(0.2, this.death.dur));
      const e1 = Math.min(1, u / 0.55);
      dTw = this.death.twist * e1 * e1 * (3 - 2 * e1);
      const e2 = Math.max(0, Math.min(1, (u - 0.2) / 0.6));
      dTl = this.death.tilt * e2 * e2 * (3 - 2 * e2);
    }
    this.model.rotation.set(dev || DBG.skip.has('lean') ? 0 : this.lean.x, this.yaw + dTw, (dev || DBG.skip.has('lean') ? 0 : this.lean.y) + dTl);
    let jx = 0;
    let jz = 0;
    if (this.freeze > 0 && this.freezeAmp > 0) {
      jx = (Math.random() - 0.5) * this.freezeAmp;
      jz = (Math.random() - 0.5) * this.freezeAmp;
    }
    if (this.dropping) {
      this.dropVel -= 38 * dt;
      this.lift += this.dropVel * dt;
      if (this.lift <= 0) {
        this.lift = 0;
        this.dropping = false;
        this.squashVel = -this.dropVel * 0.9;
      }
    }
    this.squashVel += (-this.squash * 380 - this.squashVel * 16) * Math.min(dt, 0.05);
    this.squash += this.squashVel * Math.min(dt, 0.05);
    const sq = Math.max(-0.25, Math.min(0.25, this.squash * 0.035));
    this.model.scale.set(this.height * (1 + sq * 0.6), this.height * (1 - sq), this.height * (1 + sq * 0.6));
    const so = dev ? 0 : this.shift * 0.028 * this.height; // weight shift carries the body over the standing leg
    const ay = this.lift + this.hover * (0.25 + Math.sin(this.time * 6) * 0.05);
    {
      // touch-down after any fall: the knees take the speed (foot IK plants the feet so the drop bends them)
      const h = Math.min(dt, 0.05);
      const vy = h > 0 ? (ay - this.airY) / h : 0;
      if (this.airY > 0.02 && ay <= 0.01 && !this.dead) {
        const sp = Math.min(9, Math.max(-this.airV, -vy, 2.5));
        this.giveV += sp * 0.32;
        this.ik.weight = Math.max(this.ik.weight, 0.9);
      }
      this.airV = vy;
      this.airY = ay;
      const wg = 10;
      this.giveV += (-wg * wg * this.give - 2 * 0.5 * wg * this.giveV) * h;
      this.give += this.giveV * h;
    }
    // fighting stance: between blows the melee fighters bob on their knees (the planted feet turn the dip
    // into knee bend), each at its own tempo; strikes and runs fade it out
    const readyGoal = this.combat && !DBG.skip.has('ready') && !this.dead && this.bounce > 0 ? this.loopW.Idle * (1 - this.oneW) * (this.pending ? 0 : 1) : 0;
    this.ready += (readyGoal - this.ready) * (1 - Math.exp(-dt * 4));
    const hz = (this.bounce > 0.8 ? 1.7 : 1.15) + 0.25 * this.seed;
    const bob = this.ready * this.bounce * (0.5 - 0.5 * Math.cos(this.time * Math.PI * 2 * hz)) * 0.022;
    const drop = dev ? 0 : (Math.max(-0.02, Math.min(0.1, this.give * 0.3)) + bob) * this.height;
    this.model.position.set(this.kb.x * 0.12 + jx + Math.cos(this.yaw) * so, ay - drop, this.kb.y * 0.12 + jz - Math.sin(this.yaw) * so);
    // ── spell cast: torso wind-up, then the casting arm (needs the final body transform)
    if (this.cast && !dev) {
      this.cast.body(this.time, this.yaw);
      if (this.cast.sink > 0) this.model.position.y -= this.cast.sink * 0.035 * this.height;
      else if (this.cast.sink < 0) this.model.position.y -= this.cast.sink * 0.015 * this.height;
      this.group.updateMatrixWorld(true);
      this.cast.arm(this.time, this.yaw, this.lookTarget);
    }
    // ── archery arms (needs the final body transform)
    if (this.archery && !dev) {
      const o = this.one;
      const p = o && this.shooting ? (this.time - o.t0) / Math.max(1e-3, o.end - o.t0) : 0;
      let tgt = this.lookTarget;
      // Thunderhead: the arrow goes up into the storm
      if (o?.name === 'Special') tgt = this.aimTmp.set(this.group.position.x + Math.sin(this.yaw) * 3, this.height * 6, this.group.position.z + Math.cos(this.yaw) * 3);
      else if (!tgt) tgt = this.aimTmp.set(this.group.position.x + Math.sin(this.yaw) * 6, this.height * 0.6, this.group.position.z + Math.cos(this.yaw) * 6);
      this.archery.update(this.shooting, p, o ? (o.a.getClip().userData.impact as number) : this.lastImpact, tgt, this.height, dt);
      if (o) this.lastImpact = o.a.getClip().userData.impact as number;
    }
    // ── feet: planted on the floor while the body moves above them
    {
      const deadFall = this.dead || this.one?.name === 'Death';
      const goal = dev || deadFall || this.lift > 0.01 || this.hover > 0.02 ? 0 : 1;
      this.ik.weight += (goal - this.ik.weight) * (1 - Math.exp(-dt * 10));
      if (this.ik.weight > 0.001) {
        this.group.updateMatrixWorld(true);
        // slow drifts (shoves, personal-space nudges) keep the feet planted and are walked off with
        // corrective steps; only real travel lets the feet follow the run cycle
        const free = this.loopW['Run'] > 0.3 || speed > 0.9;
        if (!DBG.skip.has('ik')) this.ik.update(dt, this.group.position.y, this.yaw, free, this.height);
      }
    }
    // ── safety net: no upper-body bone turns faster than a real limb can (~30 rad/s; a hard sword slash
    // stays under it). Blend flips that still slip through (a wrist half-turn as one clip hands over to
    // another) sweep over a couple of frames instead of one. Legs are left to the foot IK.
    if (!dev && dt > 0 && !DBG.skip.has('limit')) {
      const max = 30 * Math.min(dt, 0.05);
      for (const n of LIMITED) {
        const b = this.bones[n];
        if (!b) continue;
        const prev = this.limPrev.get(b);
        if (!prev) {
          this.limPrev.set(b, b.quaternion.clone());
          continue;
        }
        const a = prev.angleTo(b.quaternion);
        if (a > max) b.quaternion.copy(prev.slerp(b.quaternion, max / a));
        else prev.copy(b.quaternion);
      }
    }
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
    // weapon swooshes: only while a strike is moving the blade fast
    if (this.trails.length && !dev) {
      const swinging = this.acting && this.freeze <= 0;
      if (swinging) this.group.updateMatrixWorld(true);
      for (const tr of this.trails) {
        let emit = false;
        if (swinging && dt > 0) {
          const p = this.tmpTip;
          tr.trail.tip.getWorldPosition(p);
          const v = Number.isNaN(tr.last.x) ? 0 : p.distanceTo(tr.last) / dt;
          tr.last.copy(p);
          tr.on = v > this.height * 2.2 ? 0.05 : tr.on - dt;
          emit = tr.on > 0;
        } else tr.last.x = NaN;
        if (this.freeze > 0) continue;
        tr.trail.update(dt, emit);
      }
    }
  }

  dispose() {
    for (const tr of this.trails) tr.trail.dispose();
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
