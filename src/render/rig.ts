/**
 * The shared hero skeleton and the hand-authored animation library.
 *
 * Every hero, procedural stand-in or imported Meshy model, uses this same
 * 20-bone skeleton in a T-pose rest (all bone rotations = identity, character
 * faces +Z, character's left = +X). Animations are authored as poses
 * (Euler angles per bone, order XYZ = applied Z, then Y, then X in the parent frame)
 * and sampled into regular THREE.AnimationClips.
 *
 *  Conventions for both sides (helpers mirror the signs):
 *   arm "down"   – lowers the arm from the T-pose toward the hips
 *   arm "fwd"    – swings the (lowered) arm forward
 *   "elbow"      – bends the forearm forward/up
 *   thigh "lift" – raises the leg forward;  shin "knee" – bends the knee back
 *   spine/chest x>0 leans forward, y twists toward the character's left
 */
import * as THREE from 'three';

export const BONES = [
  'root',
  'hips',
  'spine',
  'chest',
  'neck',
  'head',
  'clavicle.L',
  'upperArm.L',
  'foreArm.L',
  'hand.L',
  'clavicle.R',
  'upperArm.R',
  'foreArm.R',
  'hand.R',
  'thigh.L',
  'shin.L',
  'foot.L',
  'thigh.R',
  'shin.R',
  'foot.R',
  'fingers.L',
  'thumb.L',
  'fingers.R',
  'thumb.R',
] as const;
export type BoneName = (typeof BONES)[number];
export const BONE_INDEX: Record<BoneName, number> = Object.fromEntries(BONES.map((b, i) => [b, i])) as Record<BoneName, number>;
const PARENT: Record<BoneName, BoneName | null> = {
  root: null,
  hips: 'root',
  spine: 'hips',
  chest: 'spine',
  neck: 'chest',
  head: 'neck',
  'clavicle.L': 'chest',
  'upperArm.L': 'clavicle.L',
  'foreArm.L': 'upperArm.L',
  'hand.L': 'foreArm.L',
  'clavicle.R': 'chest',
  'upperArm.R': 'clavicle.R',
  'foreArm.R': 'upperArm.R',
  'hand.R': 'foreArm.R',
  'thigh.L': 'hips',
  'shin.L': 'thigh.L',
  'foot.L': 'shin.L',
  'thigh.R': 'hips',
  'shin.R': 'thigh.R',
  'foot.R': 'shin.R',
  'fingers.L': 'hand.L',
  'thumb.L': 'hand.L',
  'fingers.R': 'hand.R',
  'thumb.R': 'hand.R',
};

type V3 = THREE.Vector3;

/** Joint positions in model space (T-pose). Right side = mirror of left. */
export interface Landmarks {
  height: number;
  hips: V3;
  spine: V3;
  chest: V3;
  neck: V3;
  head: V3;
  clavicleL: V3;
  shoulderL: V3;
  elbowL: V3;
  wristL: V3;
  handEndL: V3;
  /** finger root (knuckles) and thumb root; optional for older callers */
  knuckleL?: V3;
  thumbL?: V3;
  hipL: V3;
  kneeL: V3;
  ankleL: V3;
  toeL: V3;
}

/** Default chibi proportions (~3.6 heads tall) scaled to height h. */
export function defaultLandmarks(h: number, width = 1, legs = 1): Landmarks {
  const v = (x: number, y: number, z = 0) => new THREE.Vector3(x * h, y * h, z * h);
  const w = width;
  const hipY = 0.33 * legs;
  return {
    height: h,
    hips: v(0, hipY),
    spine: v(0, hipY + 0.07),
    chest: v(0, hipY + 0.17),
    neck: v(0, 0.6),
    head: v(0, 0.64),
    clavicleL: v(0.04 * w, 0.565),
    shoulderL: v(0.135 * w, 0.565),
    elbowL: v(0.135 * w + 0.15, 0.565),
    wristL: v(0.135 * w + 0.29, 0.565),
    handEndL: v(0.135 * w + 0.36, 0.565),
    hipL: v(0.075 * w, hipY - 0.02),
    kneeL: v(0.08 * w, hipY * 0.52),
    ankleL: v(0.085 * w, 0.045),
    toeL: v(0.085 * w, 0.02, 0.09),
  };
}

export function boneRestPositions(L: Landmarks): Record<BoneName, V3> {
  const m = (p: V3) => new THREE.Vector3(-p.x, p.y, p.z);
  return {
    root: new THREE.Vector3(),
    hips: L.hips,
    spine: L.spine,
    chest: L.chest,
    neck: L.neck,
    head: L.head,
    'clavicle.L': L.clavicleL,
    'upperArm.L': L.shoulderL,
    'foreArm.L': L.elbowL,
    'hand.L': L.wristL,
    'clavicle.R': m(L.clavicleL),
    'upperArm.R': m(L.shoulderL),
    'foreArm.R': m(L.elbowL),
    'hand.R': m(L.wristL),
    'thigh.L': L.hipL,
    'shin.L': L.kneeL,
    'foot.L': L.ankleL,
    'thigh.R': m(L.hipL),
    'shin.R': m(L.kneeL),
    'foot.R': m(L.ankleL),
    'fingers.L': knuckle(L),
    'thumb.L': thumbRoot(L),
    'fingers.R': m(knuckle(L)),
    'thumb.R': m(thumbRoot(L)),
  };
}
export function knuckle(L: Landmarks): V3 {
  return L.knuckleL ?? L.wristL.clone().lerp(L.handEndL, 0.5);
}
export function thumbRoot(L: Landmarks): V3 {
  return L.thumbL ?? L.wristL.clone().lerp(L.handEndL, 0.18).add(new THREE.Vector3(0, -0.005, 0.02 * L.height));
}

/** Builds the skeleton; bone names match BONES so clips bind by name. */
export function buildSkeleton(L: Landmarks): { skeleton: THREE.Skeleton; root: THREE.Bone; bones: Record<BoneName, THREE.Bone> } {
  const rest = boneRestPositions(L);
  const bones = {} as Record<BoneName, THREE.Bone>;
  for (const name of BONES) {
    const b = new THREE.Bone();
    b.name = name;
    bones[name] = b;
  }
  for (const name of BONES) {
    const p = PARENT[name];
    const world = rest[name];
    if (p) {
      bones[p].add(bones[name]);
      bones[name].position.copy(world).sub(rest[p]);
    } else bones[name].position.copy(world);
  }
  const list = BONES.map((n) => bones[n]);
  const root = bones.root;
  root.updateMatrixWorld(true);
  const skeleton = new THREE.Skeleton(list);
  return { skeleton, root, bones };
}

// ───────────────────────────── pose authoring ─────────────────────────────

type E3 = [number, number, number];
export interface Pose {
  r: Partial<Record<BoneName, E3>>;
  /** hips offset in units of character height */
  hip?: E3;
  /** whole-body yaw (root) */
  yaw?: number;
}

interface ArmP {
  down?: number;
  fwd?: number;
  twist?: number;
  elbow?: number;
  wrist?: number;
  wristTwist?: number;
  shrug?: number;
  /** finger curl: 0 open … 1.6 tight fist */
  grip?: number;
  thumb?: number;
}
interface LegP {
  lift?: number;
  spread?: number;
  knee?: number;
  foot?: number;
  twist?: number;
}

function arm(side: 'L' | 'R', a: ArmP): Partial<Record<BoneName, E3>> {
  const s = side === 'L' ? 1 : -1;
  return {
    [`clavicle.${side}`]: [0, 0, s * (a.shrug ?? 0)],
    [`upperArm.${side}`]: [-(a.fwd ?? 0), s * (a.twist ?? 0), -s * (a.down ?? 1.2)],
    [`foreArm.${side}`]: [0, -s * (a.elbow ?? 0.2), 0],
    [`hand.${side}`]: [a.wristTwist ?? 0, -s * (a.wrist ?? 0), 0],
    [`fingers.${side}`]: [0, 0, -s * (a.grip ?? 0.35)],
    [`thumb.${side}`]: [(a.thumb ?? 0.25) * 1.1, s * (a.thumb ?? 0.25) * 0.45, 0],
  } as Partial<Record<BoneName, E3>>;
}
function leg(side: 'L' | 'R', l: LegP): Partial<Record<BoneName, E3>> {
  const s = side === 'L' ? 1 : -1;
  return {
    [`thigh.${side}`]: [-(l.lift ?? 0), s * (l.twist ?? 0), s * (l.spread ?? 0.04)],
    [`shin.${side}`]: [l.knee ?? 0, 0, 0],
    [`foot.${side}`]: [l.foot ?? 0, 0, 0],
  } as Partial<Record<BoneName, E3>>;
}

interface PoseSpec {
  armL?: ArmP;
  armR?: ArmP;
  legL?: LegP;
  legR?: LegP;
  spine?: E3;
  chest?: E3;
  neck?: E3;
  head?: E3;
  hips?: E3;
  hip?: E3;
  yaw?: number;
}
function P(s: PoseSpec): Pose {
  return {
    r: {
      ...arm('L', s.armL ?? {}),
      ...arm('R', s.armR ?? {}),
      ...leg('L', s.legL ?? {}),
      ...leg('R', s.legR ?? {}),
      spine: s.spine ?? [0, 0, 0],
      chest: s.chest ?? [0, 0, 0],
      neck: s.neck ?? [0, 0, 0],
      head: s.head ?? [0, 0, 0],
      hips: s.hips ?? [0, 0, 0],
    },
    hip: s.hip ?? [0, 0, 0],
    yaw: s.yaw ?? 0,
  };
}

function lerpPose(a: Pose, b: Pose, t: number): Pose {
  const r: Pose['r'] = {};
  const names = new Set([...Object.keys(a.r), ...Object.keys(b.r)]) as Set<BoneName>;
  for (const n of names) {
    const x = a.r[n] ?? [0, 0, 0];
    const y = b.r[n] ?? [0, 0, 0];
    r[n] = [x[0] + (y[0] - x[0]) * t, x[1] + (y[1] - x[1]) * t, x[2] + (y[2] - x[2]) * t];
  }
  const ha = a.hip ?? [0, 0, 0];
  const hb = b.hip ?? [0, 0, 0];
  return { r, hip: [ha[0] + (hb[0] - ha[0]) * t, ha[1] + (hb[1] - ha[1]) * t, ha[2] + (hb[2] - ha[2]) * t], yaw: (a.yaw ?? 0) + ((b.yaw ?? 0) - (a.yaw ?? 0)) * t };
}

type Ease = (t: number) => number;
const smooth: Ease = (t) => t * t * (3 - 2 * t);
const easeOut: Ease = (t) => 1 - (1 - t) * (1 - t) * (1 - t);
const easeIn: Ease = (t) => t * t * t;

/** Keyframed pose track: [time, pose, ease-into-this-key]. */
function keys(frames: [number, Pose, Ease?][]): (t: number) => Pose {
  return (t: number) => {
    if (t <= frames[0][0]) return frames[0][1];
    for (let i = 1; i < frames.length; i++) {
      const [t1, p1, e] = frames[i];
      const [t0, p0] = frames[i - 1];
      if (t <= t1) return lerpPose(p0, p1, (e ?? smooth)((t - t0) / (t1 - t0)));
    }
    return frames[frames.length - 1][1];
  };
}

/** Adds two poses (b is an additive layer on a). */
function addPose(a: Pose, b: Pose): Pose {
  const r: Pose['r'] = { ...a.r };
  for (const n of Object.keys(b.r) as BoneName[]) {
    const x = a.r[n] ?? [0, 0, 0];
    const y = b.r[n]!;
    r[n] = [x[0] + y[0], x[1] + y[1], x[2] + y[2]];
  }
  const ha = a.hip ?? [0, 0, 0];
  const hb = b.hip ?? [0, 0, 0];
  return { r, hip: [ha[0] + hb[0], ha[1] + hb[1], ha[2] + hb[2]], yaw: (a.yaw ?? 0) + (b.yaw ?? 0) };
}

export interface ClipSpec {
  name: string;
  duration: number;
  loop: boolean;
  /** normalized time of the hit / release frame */
  impact?: number;
  pose: (t: number) => Pose;
}

/** Samples a ClipSpec into a THREE.AnimationClip for a given skeleton. */
export function bakeClip(spec: ClipSpec, rest: Record<BoneName, V3>, height: number, fps = 30): THREE.AnimationClip {
  const frames = Math.max(2, Math.round(spec.duration * fps) + 1);
  const times = new Float32Array(frames);
  const quats: Partial<Record<BoneName, Float32Array>> = {};
  const hipPos = new Float32Array(frames * 3);
  const rootQ = new Float32Array(frames * 4);
  const e = new THREE.Euler();
  const q = new THREE.Quaternion();
  const sample0 = spec.pose(0);
  const animated = Object.keys(sample0.r) as BoneName[];
  for (const n of animated) quats[n] = new Float32Array(frames * 4);
  for (let f = 0; f < frames; f++) {
    const t = (f / (frames - 1)) * spec.duration;
    times[f] = t;
    const p = spec.pose(t);
    for (const n of animated) {
      const r = p.r[n] ?? [0, 0, 0];
      e.set(r[0], r[1], r[2], 'XYZ');
      q.setFromEuler(e);
      quats[n]!.set([q.x, q.y, q.z, q.w], f * 4);
    }
    const h = p.hip ?? [0, 0, 0];
    hipPos.set([rest.hips.x + h[0] * height, rest.hips.y + h[1] * height, rest.hips.z + h[2] * height], f * 3);
    q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), p.yaw ?? 0);
    rootQ.set([q.x, q.y, q.z, q.w], f * 4);
  }
  const tracks: THREE.KeyframeTrack[] = [];
  for (const n of animated) tracks.push(new THREE.QuaternionKeyframeTrack(`${n}.quaternion`, times, quats[n]!));
  tracks.push(new THREE.VectorKeyframeTrack('hips.position', times, hipPos));
  tracks.push(new THREE.QuaternionKeyframeTrack('root.quaternion', times, rootQ));
  const clip = new THREE.AnimationClip(spec.name, spec.duration, tracks);
  clip.userData = { impact: spec.impact ?? 0.5, loop: spec.loop };
  return clip;
}

// ───────────────────────────── animation library ─────────────────────────────

export type AnimStyle = 'knight' | 'mage' | 'assassin' | 'archer' | 'druid';
const TAU = Math.PI * 2;
const sin = Math.sin;
const cos = Math.cos;

/** Base combat stance per style (what the hero looks like when idle). */
function stance(style: AnimStyle): PoseSpec {
  switch (style) {
    case 'knight':
      return {
        armL: { down: 1.05, fwd: 0.75, elbow: 1.35, twist: -0.2 }, // shield up in front
        armR: { down: 1.2, fwd: 0.35, elbow: 0.7, wrist: 0.2 }, // sword low-ready
        legL: { lift: 0.22, spread: 0.15, knee: 0.3, foot: -0.1 },
        legR: { lift: -0.18, spread: 0.14, knee: 0.2 },
        spine: [0.08, 0.12, 0],
        chest: [0.05, 0.05, 0],
        head: [-0.07, -0.15, 0],
        hip: [0, -0.045, 0],
        yaw: -0.12,
      };
    case 'mage':
      return {
        armL: { down: 1.1, fwd: 0.5, elbow: 1.2, twist: -0.25, wrist: -0.4 }, // open palm with flame
        armR: { down: 1.25, fwd: 0.2, elbow: 0.9 }, // holding staff upright
        legL: { lift: 0.12, spread: 0.1, knee: 0.1 },
        legR: { lift: -0.1, spread: 0.08, knee: 0.08 },
        spine: [0.03, 0.05, 0],
        chest: [-0.02, 0, 0],
        head: [0.0, 0.05, 0],
        hip: [0, -0.025, 0],
      };
    case 'assassin':
      return {
        armL: { down: 1.0, fwd: 0.55, elbow: 1.1, twist: 0.4, wrist: 0.4 },
        armR: { down: 0.9, fwd: 0.3, elbow: 1.3, twist: -0.3, wrist: 0.4 },
        legL: { lift: 0.38, spread: 0.2, knee: 0.55, foot: -0.15 },
        legR: { lift: -0.32, spread: 0.22, knee: 0.4, foot: -0.1 },
        spine: [0.32, 0.1, 0],
        chest: [0.1, 0, 0],
        head: [-0.32, -0.1, 0],
        hip: [0, -0.07, 0],
        yaw: -0.25,
      };
    case 'archer':
      return {
        armL: { down: 1.15, fwd: 0.35, elbow: 0.45, twist: 0.2 }, // bow held low
        armR: { down: 1.38, fwd: 0.12, elbow: 0.45 },
        legL: { lift: 0.16, spread: 0.12, knee: 0.15 },
        legR: { lift: -0.12, spread: 0.1, knee: 0.1 },
        spine: [0.06, 0.2, 0],
        head: [-0.02, -0.2, 0],
        hip: [0, -0.03, 0],
        yaw: -0.2,
      };
    case 'druid':
      return {
        armL: { down: 1.3, fwd: 0.18, elbow: 0.4, twist: 0.1, wrist: 0.05 },
        armR: { down: 1.2, fwd: 0.25, elbow: 1.0 },
        legL: { lift: 0.12, spread: 0.14, knee: 0.1 },
        legR: { lift: -0.05, spread: 0.13, knee: 0.04 },
        spine: [0.0, 0, 0],
        head: [0.02, 0.05, 0.05],
        hip: [0, 0.0, 0],
      };
  }
}

function merge(base: PoseSpec, over: PoseSpec): PoseSpec {
  return {
    ...base,
    ...over,
    armL: { ...base.armL, ...over.armL },
    armR: { ...base.armR, ...over.armR },
    legL: { ...base.legL, ...over.legL },
    legR: { ...base.legR, ...over.legR },
  };
}

export function buildClipSpecs(style: AnimStyle): ClipSpec[] {
  const S = stance(style);
  const st = (o: PoseSpec = {}) => P(merge(S, o));
  const clips: ClipSpec[] = [];

  // ── idle: breathing, weight shift, small weapon sway
  clips.push({
    name: 'Idle',
    duration: 2.4,
    loop: true,
    pose: (t) => {
      const k = (t / 2.4) * TAU;
      const b = sin(k);
      const base = st();
      return addPose(
        base,
        P({
          spine: [b * 0.03, sin(k * 0.5 + 1) * 0.04, -sin(k * 0.5) * 0.02],
          chest: [-b * 0.05, 0, 0],
          head: [b * 0.035, sin(k * 0.5) * 0.07, 0],
          armL: { down: -b * 0.05, elbow: b * 0.08, fwd: b * 0.03, twist: 0 },
          armR: { down: -b * 0.05, elbow: b * 0.07, fwd: b * 0.03, twist: 0 },
          hips: [0, 0, sin(k * 0.5) * 0.03],
          hip: [sin(k * 0.5) * 0.012, -(b + 1) * (style === 'druid' ? 0.004 : 0.012), 0],
        }),
      );
    },
  });

  // ── run: a stylised, bouncy chibi sprint. High knee drive, a real flight phase,
  // pelvis rotating with each stride and the shoulders countering it, arms pumping.
  const runLean = style === 'assassin' ? 0.5 : style === 'knight' ? 0.3 : 0.38;
  clips.push({
    name: 'Run',
    duration: 0.62,
    loop: true,
    pose: (t) => {
      const k = (t / 0.62) * TAU;
      const sL = sin(k);
      const sR = -sL;
      // hip flexes forward much more than it extends back
      const thigh = (s: number) => (s > 0 ? s * 1.05 : s * 0.62);
      // the swing leg folds hard right after toe-off, then reaches out before contact
      const knee = (ph: number) => 0.3 + Math.pow(Math.max(0, sin(ph + 0.75)), 0.85) * 1.85;
      const foot = (ph: number) => -0.55 * Math.max(0, -cos(ph + 0.3)) + 0.25 * Math.max(0, cos(ph));
      // airborne around the extremes, lowest while one leg passes under the body
      const bounce = Math.abs(sL) * 0.065;
      const pump = style === 'knight' ? 0.45 : style === 'mage' || style === 'druid' ? 0.55 : 1.0;
      const pose = P({
        legL: { lift: thigh(sL), spread: 0.05, knee: knee(k), foot: foot(k) },
        legR: { lift: thigh(sR), spread: 0.05, knee: knee(k + Math.PI), foot: foot(k + Math.PI) },
        armL:
          style === 'knight'
            ? { ...S.armL, fwd: (S.armL?.fwd ?? 0) + sR * 0.18, elbow: (S.armL?.elbow ?? 1) + Math.max(0, sR) * 0.15 }
            : style === 'archer'
              ? { down: 1.2, fwd: 0.35 + sR * 0.45, elbow: 0.7 + Math.max(0, sR) * 0.4, twist: 0.1 }
              : { down: 1.42, fwd: sR * pump, elbow: 1.3 + Math.max(0, sR) * 0.5, twist: 0 },
        armR:
          style === 'mage' || style === 'druid'
            ? { ...S.armR, fwd: (S.armR?.fwd ?? 0) + sL * 0.3, elbow: (S.armR?.elbow ?? 1) + Math.max(0, sL) * 0.2 }
            : { down: 1.42, fwd: sL * pump + (style === 'knight' ? 0.25 : 0), elbow: 1.3 + Math.max(0, sL) * 0.5, twist: 0 },
        hips: [0.05, -sL * 0.28, sin(2 * k) * 0.03],
        spine: [runLean, sL * 0.22, 0],
        chest: [0.06, sL * 0.12, -sin(2 * k) * 0.02],
        head: [-runLean * 0.85 + bounce * 0.8, -sL * 0.25, 0],
        hip: [0, -0.055 + bounce, 0],
      });
      return pose;
    },
  });

  // ── hit reaction: head snaps back, torso recoils, arms fling, a stumble step back
  clips.push({
    name: 'Hit',
    duration: 0.5,
    loop: false,
    pose: keys([
      [0, st()],
      [0.06, st({ spine: [-0.42, 0.18, 0.1], chest: [-0.22, 0.1, 0], head: [-0.55, 0.3, 0.1], armL: { down: 0.75, fwd: -0.15, elbow: 0.6 }, armR: { down: 0.85, fwd: -0.1, elbow: 0.7 }, hip: [0, -0.03, -0.06] }), easeOut],
      [0.16, st({ spine: [-0.3, 0.12, 0.06], chest: [-0.15, 0.05, 0], head: [-0.3, 0.2, 0.05], armL: { down: 0.95, fwd: 0.05, elbow: 0.8 }, armR: { down: 1.0, fwd: 0.05, elbow: 0.8 }, legR: { lift: -0.35, knee: 0.55, spread: 0.12 }, hip: [0, -0.06, -0.08] }), smooth],
      [0.3, st({ spine: [0.12, 0, 0], chest: [0.05, 0, 0], head: [0.1, 0, 0], hip: [0, -0.07, -0.05] }), smooth],
      [0.5, st()],
    ]),
  });

  // ── stunned wobble
  clips.push({
    name: 'Stun',
    duration: 1.2,
    loop: true,
    pose: (t) => {
      const k = (t / 1.2) * TAU;
      return P({
        armL: { down: 1.35, fwd: 0.1, elbow: 0.25 },
        armR: { down: 1.35, fwd: 0.1, elbow: 0.25 },
        legL: { spread: 0.08, knee: 0.35, lift: 0.15 },
        legR: { spread: 0.08, knee: 0.35, lift: 0.15 },
        spine: [0.2 + sin(k) * 0.05, sin(k) * 0.12, cos(k) * 0.1],
        head: [0.35, sin(k + 1) * 0.3, cos(k) * 0.2],
        hip: [0, -0.04, 0],
      });
    },
  });

  // ── death: recoil, knees buckle, the body drops and topples onto its back, a small bounce, still
  clips.push({
    name: 'Death',
    duration: 1.5,
    loop: false,
    pose: keys([
      [0, st()],
      [0.12, st({ spine: [-0.4, 0.25, 0.1], chest: [-0.2, 0.1, 0], head: [-0.55, 0.35, 0], armL: { down: 0.45, fwd: -0.35, elbow: 0.4 }, armR: { down: 0.4, fwd: -0.25, elbow: 0.4 }, hip: [0, 0, -0.04] }), easeOut],
      [0.42, P({ legL: { lift: 0.95, knee: 1.9, spread: 0.12 }, legR: { lift: 0.75, knee: 2.05, spread: 0.1 }, spine: [0.35, 0.1, 0.05], chest: [0.15, 0, 0], head: [0.45, 0.2, 0], armL: { down: 1.45, fwd: 0.2, elbow: 0.3 }, armR: { down: 1.45, fwd: 0.15, elbow: 0.3 }, hip: [0, -0.2, -0.01] }), easeIn],
      [0.78, P({ hips: [-1.0, 0, 0.25], legL: { lift: 0.75, knee: 1.25, spread: 0.12 }, legR: { lift: 0.55, knee: 1.35, spread: 0.1 }, spine: [-0.2, 0.1, 0], head: [-0.2, 0.4, 0], armL: { down: 0.6, fwd: -0.5, elbow: 0.3 }, armR: { down: 0.7, fwd: -0.3, elbow: 0.4 }, hip: [0, -0.26, -0.1] }), easeIn],
      [0.98, P({ hips: [-1.52, 0, 0.32], legL: { lift: 0.25, knee: 0.55, spread: 0.18 }, legR: { lift: 0.1, knee: 0.35, spread: 0.12 }, spine: [-0.05, 0.05, 0], head: [-0.15, 0.6, 0], armL: { down: 0.25, fwd: -0.7, elbow: 0.25 }, armR: { down: 0.45, fwd: -0.5, elbow: 0.5 }, hip: [0, -0.3, -0.16] }), easeIn],
      [1.1, P({ hips: [-1.45, 0, 0.3], legL: { lift: 0.32, knee: 0.65, spread: 0.18 }, legR: { lift: 0.18, knee: 0.45, spread: 0.12 }, spine: [-0.1, 0.05, 0], head: [-0.25, 0.62, 0], armL: { down: 0.3, fwd: -0.68, elbow: 0.3 }, armR: { down: 0.5, fwd: -0.48, elbow: 0.55 }, hip: [0, -0.285, -0.16] }), easeOut],
      [1.5, P({ hips: [-1.54, 0, 0.32], legL: { lift: 0.2, knee: 0.5, spread: 0.2 }, legR: { lift: 0.08, knee: 0.3, spread: 0.13 }, spine: [-0.04, 0.05, 0], head: [-0.1, 0.7, 0], armL: { down: 0.22, fwd: -0.72, elbow: 0.25 }, armR: { down: 0.42, fwd: -0.5, elbow: 0.5 }, hip: [0, -0.3, -0.17] }), smooth],
    ]),
  });

  // ── victory: jump and raise weapon (loop)
  clips.push({
    name: 'Victory',
    duration: 1.6,
    loop: true,
    pose: (t) => {
      // two triumphant hops per loop: crouch, spring, tuck, land with a squash
      const ph = ((t / 1.6) * 2) % 1;
      const sm2 = (x: number) => x * x * (3 - 2 * x);
      const crouch = ph < 0.22 ? sm2(ph / 0.22) : ph > 0.7 ? 1 - sm2((ph - 0.7) / 0.3) : 0;
      const air = ph >= 0.22 && ph <= 0.7 ? sin(((ph - 0.22) / 0.48) * Math.PI) : 0;
      const pump = crouch * 0.7 - air * 0.25;
      if (style === 'knight') {
        // heavy knight: no hopping; blade thrust skyward, shield braced, chest heaving, knees pumping
        const beat = sin((t / 1.6) * Math.PI * 4);
        const pumpK = Math.max(0, beat);
        return P({
          armL: { down: 1.0, fwd: 0.85, elbow: 1.3, twist: -0.25 },
          armR: { down: 1.5, fwd: 2.75 - pumpK * 0.25, elbow: 0.2 + pumpK * 0.35, twist: -0.2 },
          legL: { lift: 0.3, knee: 0.4 + pumpK * 0.2, spread: 0.16 },
          legR: { lift: -0.15, knee: 0.3 + pumpK * 0.15, spread: 0.15 },
          spine: [-0.15 + pumpK * 0.08, 0.1, 0],
          chest: [-0.12, 0, 0],
          head: [-0.3 - pumpK * 0.1, 0, 0],
          hip: [0, -0.05 - pumpK * 0.03, 0],
        });
      }
      const offUp = { down: 1.05 - air * 0.6, fwd: 0.55, elbow: 1.5 - air * 0.4, twist: 0.3 };
      // the weapon goes up: bow (left hand) for the archer, right hand for everyone else
      const raised = { down: 1.5, fwd: 2.75 - pump * 0.5, elbow: 0.15 + crouch * 0.9, twist: -0.2 };
      const fist = { down: 1.1 - air * 0.5, fwd: 0.7, elbow: 1.7 - air * 0.3, twist: 0.3, grip: 1.5 };
      return P({
        armL: style === 'archer' ? raised : offUp,
        armR: style === 'archer' ? fist : raised,
        legL: { lift: 0.25 + crouch * 0.4 + air * 0.35, knee: 0.3 + crouch * 0.9 + air * 0.7, spread: 0.08, foot: -air * 0.3 },
        legR: { lift: 0.2 + crouch * 0.4 + air * 0.25, knee: 0.3 + crouch * 0.9 + air * 0.8, spread: 0.08, foot: -air * 0.3 },
        spine: [-0.1 + crouch * 0.25 - air * 0.12, 0.1, 0],
        chest: [-0.05 - air * 0.1, 0, 0],
        head: [-0.2 - air * 0.15, 0, 0],
        hip: [0, -0.03 - crouch * 0.07 + air * 0.16, 0],
      });
    },
  });

  clips.push(...styleClips(style, st));
  const alt = altAttack(style, st);
  if (alt) clips.push(alt);
  clips.push(flourish(style, st));
  // weapon hands stay closed around their weapon in every clip
  const g = GRIP[style];
  return clips.map((c) => ({
    ...c,
    pose: (t: number) => {
      const p0 = c.pose(t);
      const p = WEIGHTED[c.name] ? weightLayer(p0, t, c.duration, c.impact ?? 0.45, WEIGHTED[c.name], style) : p0;
      const r = { ...p.r };
      for (const side of ['L', 'R'] as const) {
        const v = g[side];
        if (v === null) continue;
        const s = side === 'L' ? 1 : -1;
        r[`fingers.${side}`] = [0, 0, -s * v[0]];
        r[`thumb.${side}`] = [v[1] * 1.1, s * v[1] * 0.45, 0];
      }
      return { ...p, r };
    },
  }));
}

/**
 * Full-body weight for strikes. The hand-authored clips mostly move the arms and torso;
 * this layer drives the pelvis underneath them (feet stay planted through the leg IK):
 *  - anticipation: sink and rock back onto the rear foot
 *  - strike: drive the hips forward and down into the blow, leading the torso's turn
 *  - recovery: settle back up, slower than the strike
 * so every attack reads as a weight transfer from the ground up.
 */
const WEIGHTED: Record<string, number> = { Attack: 1, Attack2: 1, Cast: 0.75 };
const sstep = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
function weightLayer(p: Pose, t: number, dur: number, impact: number, amp: number, style: AnimStyle): Pose {
  const ti = impact * dur;
  const big = style === 'knight' ? 1.15 : style === 'archer' ? 0.55 : style === 'assassin' ? 0.8 : style === 'druid' ? 0.45 : 0.85;
  const a = amp * big;
  // anticipation rises to a peak just before the strike, then snaps away
  const ant = sstep(0, ti * 0.8, t) * (1 - sstep(ti * 0.82, ti * 0.98, t));
  // the strike arrives fast and leaves slowly
  const str = sstep(ti * 0.8, ti * 1.02, t) * (1 - sstep(ti * 1.25, dur * 0.98, t));
  const hip = p.hip ?? [0, 0, 0];
  const r = { ...p.r };
  const spine = r.spine ?? [0, 0, 0];
  const hips = r.hips ?? [0, 0, 0];
  // pelvis leads the torso's twist; the spine keeps the remainder
  const lead = spine[1] * 0.45 * Math.min(1, ant + str);
  r.hips = [hips[0] + 0.06 * str * a - 0.04 * ant * a, hips[1] + lead, hips[2]];
  r.spine = [spine[0] + 0.1 * str * a - 0.05 * ant * a, spine[1] - lead, spine[2]];
  const head = r.head ?? [0, 0, 0];
  r.head = [head[0] - 0.08 * str * a + 0.04 * ant * a, head[1], head[2]];
  return {
    ...p,
    r,
    hip: [hip[0], hip[1] - (0.045 * ant + 0.06 * str) * a, hip[2] + (-0.035 * ant + 0.075 * str) * a],
  };
}

/** [finger curl, thumb curl] for hands that hold something; null = animated freely. */
const FIST: [number, number] = [1.55, 0.85];
const GRIP: Record<AnimStyle, { L: [number, number] | null; R: [number, number] | null }> = {
  knight: { L: FIST, R: FIST },
  mage: { L: null, R: FIST },
  assassin: { L: FIST, R: FIST },
  archer: { L: FIST, R: [0.95, 0.6] },
  druid: { L: null, R: FIST },
};

/** A second basic attack per style, alternated with the first so strings of hits don't repeat. */
/** Idle show-off for the menu line-up and the planning board: in-character, weapon-led, ends on the stance. */
function flourish(style: AnimStyle, st: (o?: PoseSpec) => Pose): ClipSpec {
  const clip = (duration: number, frames: [number, Pose, Ease?][]): ClipSpec => ({ name: 'Flourish', duration, loop: false, impact: 0.5, pose: keys(frames) });
  switch (style) {
    case 'knight':
      // blade salute: sword up before the face, hold, sweep down and out, shield knock
      return clip(2.0, [
        [0, st()],
        [0.35, st({ armR: { down: 0.55, fwd: 1.55, elbow: 2.15, twist: -0.3, wrist: 0.1 }, spine: [-0.06, 0, 0], head: [0.05, 0, 0], legL: { lift: 0.05, spread: 0.12, knee: 0.05 }, legR: { lift: -0.05, spread: 0.12, knee: 0.05 }, hip: [0, 0.0, 0] }), smooth],
        [0.95, st({ armR: { down: 0.6, fwd: 1.55, elbow: 2.2, twist: -0.3, wrist: 0.1 }, spine: [-0.08, 0, 0], head: [0.08, 0, 0], legL: { lift: 0.05, spread: 0.12, knee: 0.05 }, legR: { lift: -0.05, spread: 0.12, knee: 0.05 }, hip: [0, 0.005, 0] })],
        [1.2, st({ armR: { down: 1.35, fwd: 0.55, elbow: 0.15, twist: 0.4, wrist: -0.2 }, spine: [0.12, -0.15, 0], head: [-0.05, 0.1, 0], hip: [0, -0.05, 0] }), easeIn],
        [1.45, st({ armL: { down: 0.95, fwd: 0.95, elbow: 1.2, twist: -0.25 }, armR: { down: 1.3, fwd: 0.5, elbow: 0.25, twist: 0.3 }, spine: [0.14, 0.05, 0], hip: [0, -0.055, 0] }), easeOut],
        [2.0, st()],
      ]);
    case 'mage':
      // flame toss: palm up, lift the flame high over her head, watch it, catch it and close the hand
      return clip(2.2, [
        [0, st()],
        [0.35, st({ armL: { down: 1.0, fwd: 1.3, elbow: 1.2, twist: 0.6, wrist: -0.6 }, head: [0.25, 0.3, 0], spine: [0.05, 0.12, 0], hip: [0, -0.04, 0] }), smooth],
        [0.6, st({ armL: { down: 1.45, fwd: 2.6, elbow: 0.4, twist: 0.5, wrist: -0.8 }, head: [-0.45, 0.15, 0], neck: [-0.15, 0, 0], spine: [-0.18, 0.1, -0.08], hip: [0, 0.015, 0] }), easeOut],
        [1.2, st({ armL: { down: 1.45, fwd: 2.5, elbow: 0.5, twist: 0.5, wrist: -0.8 }, head: [-0.5, 0.15, 0], neck: [-0.15, 0, 0], spine: [-0.2, 0.12, -0.1], hip: [0, 0.01, 0] }), smooth],
        [1.5, st({ armL: { down: 1.0, fwd: 1.25, elbow: 1.3, twist: 0.3, wrist: -0.3, grip: 1.4 }, head: [0.2, 0.2, 0], spine: [0.08, 0.1, 0], hip: [0, -0.045, 0] }), easeIn],
        [2.2, st()],
      ]);
    case 'assassin':
      // dagger twirl in the right hand, glance over the shoulder, back to the crouch
      return clip(1.8, [
        [0, st()],
        [0.25, st({ armR: { down: 0.45, fwd: 1.5, elbow: 1.2, twist: -0.3, wrist: 0.3, wristTwist: 0 }, head: [0.15, 0.25, 0], spine: [0.15, 0.25, 0], hip: [0, -0.04, 0] }), easeOut],
        [0.45, st({ armR: { down: 0.4, fwd: 1.55, elbow: 1.15, twist: -0.3, wrist: 0.3, wristTwist: 3.1 }, head: [0.15, 0.25, 0], spine: [0.15, 0.25, 0], hip: [0, -0.04, 0] })],
        [0.65, st({ armR: { down: 0.4, fwd: 1.55, elbow: 1.15, twist: -0.3, wrist: 0.3, wristTwist: 6.2 }, head: [0.15, 0.25, 0], spine: [0.15, 0.25, 0], hip: [0, -0.04, 0] })],
        [0.8, st({ armR: { down: 0.9, fwd: 1.2, elbow: 1.5, twist: -0.3, wrist: 0.3, wristTwist: 6.28 }, head: [-0.1, -0.7, 0], neck: [0, -0.3, 0], spine: [0.28, -0.25, 0] }), easeOut],
        [1.3, st({ armR: { down: 0.9, fwd: 0.9, elbow: 1.4, twist: -0.3, wrist: 0.4, wristTwist: 6.28 }, head: [-0.12, -0.75, 0], neck: [0, -0.3, 0], spine: [0.3, -0.28, 0] })],
        [1.8, st({ armR: { down: 0.9, fwd: 0.3, elbow: 1.3, twist: -0.3, wrist: 0.4, wristTwist: 6.28 } })],
      ]);
    case 'archer':
      // lift the bow, test the string, a confident nod
      return clip(2.0, [
        [0, st()],
        [0.4, st({ armL: { down: 0.55, fwd: 1.35, elbow: 0.35, twist: 0.1 }, armR: { down: 0.85, fwd: 1.25, elbow: 1.55 }, head: [0.25, 0.1, 0], spine: [0.02, 0.1, 0] }), smooth],
        [0.62, st({ armL: { down: 0.55, fwd: 1.35, elbow: 0.35, twist: 0.1 }, armR: { down: 0.8, fwd: 1.0, elbow: 2.0, twist: 0.2 }, head: [0.25, 0.12, 0], spine: [0.0, 0.14, 0] }), easeOut],
        [0.7, st({ armL: { down: 0.58, fwd: 1.33, elbow: 0.37, twist: 0.1 }, armR: { down: 0.85, fwd: 1.3, elbow: 1.45 }, head: [0.22, 0.1, 0], spine: [0.02, 0.1, 0] }), easeIn],
        [1.15, st({ armL: { down: 1.05, fwd: 0.55, elbow: 0.45, twist: 0.2 }, armR: { down: 1.3, fwd: 0.15, elbow: 0.4 }, head: [0.25, -0.1, 0], spine: [0.05, 0.15, 0] }), smooth],
        [1.35, st({ head: [-0.08, -0.1, 0] }), smooth],
        [2.0, st()],
      ]);
    case 'druid':
    default:
      // twirl the staff overhead and plant it with a little hop
      return clip(2.0, [
        [0, st()],
        [0.3, st({ armR: { down: 0.4, fwd: 1.4, elbow: 0.9, twist: 0.4 }, head: [-0.2, 0, 0], spine: [-0.08, 0.1, 0] }), easeOut],
        [0.55, st({ armR: { down: -0.6, fwd: 0.5, elbow: 0.6, twist: 1.2, wristTwist: 2.4 }, head: [-0.4, 0.1, 0], spine: [-0.15, 0.2, 0], hip: [0, 0.02, 0] })],
        [0.8, st({ armR: { down: -0.8, fwd: 0.3, elbow: 0.5, twist: 2.0, wristTwist: 4.8 }, head: [-0.35, -0.1, 0], spine: [-0.15, -0.1, 0], hip: [0, 0.03, 0] })],
        [1.05, st({ armR: { down: 0.9, fwd: 0.6, elbow: 0.9, twist: 0.2, wristTwist: 6.28 }, legL: { lift: 0.35, knee: 0.7, spread: 0.1 }, legR: { lift: 0.3, knee: 0.6, spread: 0.1 }, spine: [0.15, 0, 0], hip: [0, 0.06, 0] }), easeIn],
        [1.2, st({ armR: { down: 1.2, fwd: 0.3, elbow: 1.0, wristTwist: 6.28 }, legL: { lift: 0.2, knee: 0.4, spread: 0.12 }, legR: { lift: 0.1, knee: 0.35, spread: 0.12 }, spine: [0.18, 0, 0], hip: [0, -0.05, 0] }), easeOut],
        [2.0, st({ armR: { down: 1.2, fwd: 0.25, elbow: 1.0, wristTwist: 6.28 } })],
      ]);
  }
}

function altAttack(style: AnimStyle, st: (o?: PoseSpec) => Pose): ClipSpec | null {
  switch (style) {
    case 'knight':
      // rising backhand: sword low across the body, sweep up and out, overshoot, settle
      return {
        name: 'Attack2',
        duration: 0.74,
        loop: false,
        impact: 0.4,
        pose: keys([
          [0, st()],
          [0.2, st({ armR: { down: 1.35, fwd: 1.05, elbow: 1.25, twist: -0.9, wrist: -0.4 }, spine: [0.18, 0.5, 0], chest: [0.08, 0.3, 0], head: [-0.1, -0.3, 0], legR: { lift: 0.25, knee: 0.35 }, hip: [0, -0.04, -0.02] }), easeOut],
          [0.26, st({ armR: { down: 1.4, fwd: 1.1, elbow: 1.3, twist: -0.95, wrist: -0.45 }, spine: [0.2, 0.55, 0], chest: [0.09, 0.32, 0], head: [-0.1, -0.32, 0], legR: { lift: 0.27, knee: 0.37 }, hip: [0, -0.045, -0.025] })],
          [0.32, st({ armR: { down: 0.35, fwd: 1.3, elbow: 0.12, twist: 0.55, wrist: 0.3 }, spine: [0.05, -0.45, 0], chest: [0, -0.28, 0], head: [-0.05, 0.3, 0], legL: { lift: 0.45, knee: 0.5 }, hip: [0, -0.05, 0.06] }), easeIn],
          [0.44, st({ armR: { down: -0.25, fwd: 0.95, elbow: 0.25, twist: 0.8, wrist: 0.4 }, spine: [-0.08, -0.6, 0], chest: [-0.04, -0.34, 0], head: [-0.02, 0.36, 0], legL: { lift: 0.45, knee: 0.5 }, hip: [0, -0.045, 0.07] }), easeOut],
          [0.58, st({ armR: { down: 0.5, fwd: 0.8, elbow: 0.5, twist: 0.4 }, spine: [0, -0.3, 0], legL: { lift: 0.3, knee: 0.35 }, hip: [0, -0.02, 0.03] })],
          [0.74, st()],
        ]),
      };
    case 'assassin':
      // twin stab: both blades pulled to the hips, then driven forward together
      return {
        name: 'Attack2',
        duration: 0.58,
        loop: false,
        impact: 0.45,
        pose: keys([
          [0, st()],
          [0.16, st({ armL: { down: 1.2, fwd: -0.45, elbow: 1.7, twist: 0.3 }, armR: { down: 1.2, fwd: -0.45, elbow: 1.7, twist: -0.3 }, spine: [0.05, 0, 0], chest: [-0.1, 0, 0], legL: { lift: 0.55, knee: 0.95 }, legR: { lift: -0.1, knee: 0.8 }, hip: [0, -0.1, -0.05] }), easeOut],
          [0.22, st({ armL: { down: 1.22, fwd: -0.5, elbow: 1.75, twist: 0.32 }, armR: { down: 1.22, fwd: -0.5, elbow: 1.75, twist: -0.32 }, spine: [0.06, 0, 0], chest: [-0.11, 0, 0], legL: { lift: 0.56, knee: 0.98 }, legR: { lift: -0.1, knee: 0.82 }, hip: [0, -0.11, -0.055] })],
          [0.27, st({ armL: { down: 1.3, fwd: 1.5, elbow: 0.05, twist: 0.1, wrist: 0.4 }, armR: { down: 1.3, fwd: 1.5, elbow: 0.05, twist: -0.1, wrist: 0.4 }, spine: [0.5, 0, 0], chest: [0.12, 0, 0], head: [-0.4, 0, 0], legL: { lift: 0.85, knee: 0.7 }, legR: { lift: -0.45, knee: 0.25 }, hip: [0, -0.12, 0.1] }), easeIn],
          [0.36, st({ armL: { down: 1.25, fwd: 1.35, elbow: 0.2, twist: 0.1, wrist: 0.4 }, armR: { down: 1.25, fwd: 1.35, elbow: 0.2, twist: -0.1, wrist: 0.4 }, spine: [0.45, 0, 0], chest: [0.1, 0, 0], head: [-0.36, 0, 0], legL: { lift: 0.82, knee: 0.72 }, legR: { lift: -0.42, knee: 0.27 }, hip: [0, -0.11, 0.09] }), easeOut],
          [0.58, st()],
        ]),
      };
    case 'mage':
      // staff jab: step in and thrust the caged lantern at the target
      return {
        name: 'Attack2',
        duration: 0.66,
        loop: false,
        impact: 0.45,
        pose: keys([
          [0, st()],
          [0.2, st({ armR: { down: 1.0, fwd: -0.2, elbow: 1.3, twist: 0.2 }, spine: [-0.1, -0.3, 0], chest: [0, -0.15, 0], hip: [0, -0.01, -0.03] }), easeOut],
          [0.25, st({ armR: { down: 1.02, fwd: -0.25, elbow: 1.35, twist: 0.2 }, spine: [-0.12, -0.33, 0], chest: [0, -0.16, 0], hip: [0, -0.012, -0.035] })],
          [0.3, st({ armR: { down: 0.85, fwd: 1.35, elbow: 0.15, twist: 0, wrist: 0.2 }, spine: [0.25, 0.28, 0], chest: [0.08, 0.12, 0], legR: { lift: 0.4, knee: 0.4 }, hip: [0, -0.04, 0.06] }), easeIn],
          [0.4, st({ armR: { down: 0.95, fwd: 1.2, elbow: 0.3, twist: 0 }, spine: [0.2, 0.25, 0], chest: [0.06, 0.1, 0], legR: { lift: 0.38, knee: 0.42 }, hip: [0, -0.035, 0.05] }), easeOut],
          [0.66, st()],
        ]),
      };
    case 'druid':
      // backhand flick: staff swept from across the body outward
      return {
        name: 'Attack2',
        duration: 0.66,
        loop: false,
        impact: 0.44,
        pose: keys([
          [0, st()],
          [0.2, st({ armR: { down: 1.15, fwd: 1.1, elbow: 1.35, twist: -0.8 }, spine: [0.08, 0.36, 0], chest: [0, 0.2, 0], head: [0, -0.2, 0], hip: [0, -0.015, -0.02] }), easeOut],
          [0.25, st({ armR: { down: 1.18, fwd: 1.15, elbow: 1.4, twist: -0.85 }, spine: [0.09, 0.4, 0], chest: [0, 0.22, 0], head: [0, -0.22, 0], hip: [0, -0.02, -0.025] })],
          [0.3, st({ armR: { down: 0.55, fwd: 0.95, elbow: 0.1, twist: 0.55 }, spine: [0.12, -0.32, 0], chest: [0.04, -0.18, 0], head: [0, 0.2, 0], legL: { lift: 0.3, knee: 0.3 }, hip: [0, -0.03, 0.04] }), easeIn],
          [0.4, st({ armR: { down: 0.4, fwd: 0.7, elbow: 0.2, twist: 0.7 }, spine: [0.08, -0.4, 0], chest: [0.02, -0.2, 0], head: [0, 0.24, 0], legL: { lift: 0.3, knee: 0.32 }, hip: [0, -0.025, 0.035] }), easeOut],
          [0.66, st()],
        ]),
      };
    default:
      return null;
  }
}

/** Attack / Cast / Special per fighting style. */
function styleClips(style: AnimStyle, st: (o?: PoseSpec) => Pose): ClipSpec[] {
  switch (style) {
    case 'knight':
      return [
        {
          // big diagonal sword cleave: coil, hold, explode through, overshoot, settle
          name: 'Attack',
          duration: 0.78,
          loop: false,
          impact: 0.42,
          pose: keys([
            [0, st()],
            [0.2, st({ armR: { down: -0.55, fwd: 1.3, elbow: 1.45, twist: 0.7, wrist: 0.45 }, spine: [-0.12, -0.5, 0], chest: [-0.06, -0.3, 0], head: [-0.05, 0.25, 0], legL: { lift: 0.3, knee: 0.4 }, hip: [0, -0.015, -0.025] }), easeOut],
            [0.27, st({ armR: { down: -0.7, fwd: 1.25, elbow: 1.55, twist: 0.75, wrist: 0.5 }, spine: [-0.14, -0.56, 0], chest: [-0.07, -0.33, 0], head: [-0.05, 0.28, 0], legL: { lift: 0.32, knee: 0.42 }, hip: [0, -0.02, -0.03] })],
            [0.33, st({ armR: { down: 0.9, fwd: 1.35, elbow: 0.1, twist: -0.4, wrist: -0.2 }, spine: [0.3, 0.5, 0], chest: [0.15, 0.3, 0], head: [-0.15, -0.3, 0], legL: { lift: 0.55, knee: 0.6 }, legR: { lift: -0.35, knee: 0.3 }, hip: [0, -0.07, 0.06] }), easeIn],
            [0.45, st({ armR: { down: 1.45, fwd: 0.45, elbow: 0.25, twist: -0.85, wrist: -0.3 }, spine: [0.38, 0.72, 0], chest: [0.18, 0.38, 0], head: [-0.2, -0.4, 0], legL: { lift: 0.55, knee: 0.62 }, legR: { lift: -0.35, knee: 0.32 }, hip: [0, -0.08, 0.07] }), easeOut],
            [0.6, st({ armR: { down: 1.3, fwd: 0.5, elbow: 0.4, twist: -0.5 }, spine: [0.2, 0.3, 0], chest: [0.08, 0.15, 0], legL: { lift: 0.4, knee: 0.45 }, hip: [0, -0.04, 0.04] })],
            [0.78, st()],
          ]),
        },
        {
          // shield charge: brace, drive in behind the shield, bash, recover
          name: 'Cast',
          duration: 0.8,
          loop: false,
          impact: 0.52,
          pose: keys([
            [0, st()],
            [0.1, st({ armL: { down: 0.85, fwd: 1.3, elbow: 1.6, twist: -0.25 }, armR: { down: 1.3, fwd: -0.4, elbow: 0.8 }, spine: [0.45, 0.35, 0], chest: [0.1, 0.1, 0], head: [-0.35, -0.2, 0], legL: { lift: 0.7, knee: 1.1 }, legR: { lift: -0.35, knee: 0.6 }, hip: [0, -0.09, -0.02] }), easeOut],
            [0.26, st({ armL: { down: 0.85, fwd: 1.4, elbow: 1.6, twist: -0.25 }, armR: { down: 1.3, fwd: -0.6, elbow: 0.7 }, spine: [0.6, 0.4, 0], chest: [0.12, 0.1, 0], head: [-0.45, -0.25, 0], legL: { lift: -0.4, knee: 0.5 }, legR: { lift: 0.9, knee: 1.2 }, hip: [0, -0.07, 0.04] })],
            [0.42, st({ armL: { down: 0.85, fwd: 1.45, elbow: 1.55, twist: -0.25 }, armR: { down: 1.3, fwd: -0.6, elbow: 0.7 }, spine: [0.62, 0.4, 0], chest: [0.12, 0.1, 0], head: [-0.45, -0.25, 0], legL: { lift: 0.95, knee: 1.2 }, legR: { lift: -0.45, knee: 0.4 }, hip: [0, -0.06, 0.07] })],
            [0.5, st({ armL: { down: 0.55, fwd: 1.7, elbow: 0.6, twist: -0.1 }, armR: { down: 1.2, fwd: -0.3, elbow: 0.9 }, spine: [0.55, 0.05, 0], chest: [0.15, -0.1, 0], head: [-0.4, 0, 0], legL: { lift: 0.8, knee: 0.7 }, legR: { lift: -0.55, knee: 0.35 }, hip: [0, -0.08, 0.12] }), easeIn],
            [0.62, st({ armL: { down: 0.6, fwd: 1.6, elbow: 0.7 }, spine: [0.45, 0.05, 0], legL: { lift: 0.7, knee: 0.7 }, legR: { lift: -0.45, knee: 0.4 }, hip: [0, -0.07, 0.1] }), easeOut],
            [0.8, st()],
          ]),
        },
        {
          // leap and slam the star-shield into the ground
          name: 'Special',
          duration: 1.15,
          loop: false,
          impact: 0.6,
          pose: keys([
            [0, st()],
            [0.18, st({ armL: { down: 0.8, fwd: 0.3, elbow: 1.0 }, armR: { down: 0.9, fwd: -0.3, elbow: 0.6 }, spine: [0.35, 0, 0], legL: { lift: 0.9, knee: 1.6 }, legR: { lift: 0.8, knee: 1.6 }, hip: [0, -0.16, 0] })],
            [0.48, st({ armL: { down: -0.9, fwd: 2.2, elbow: 0.6 }, armR: { down: -0.9, fwd: 2.2, elbow: 0.6 }, spine: [-0.3, 0, 0], head: [-0.4, 0, 0], legL: { lift: 0.5, knee: 1.0 }, legR: { lift: 0.3, knee: 1.2 }, hip: [0, 0.32, 0] }), easeOut],
            [0.6, st({ armL: { down: 0.9, fwd: 1.5, elbow: 0.4 }, armR: { down: 0.9, fwd: 1.5, elbow: 0.4 }, spine: [0.7, 0, 0], head: [-0.3, 0, 0], legL: { lift: 0.9, knee: 1.7 }, legR: { lift: -0.2, knee: 1.5 }, hip: [0, -0.2, 0.05] }), easeIn],
            [0.9, st({ armL: { down: 0.9, fwd: 1.4, elbow: 0.4 }, armR: { down: 0.9, fwd: 1.4, elbow: 0.4 }, spine: [0.65, 0, 0], legL: { lift: 0.9, knee: 1.7 }, legR: { lift: -0.2, knee: 1.5 }, hip: [0, -0.2, 0.05] })],
            [1.15, st()],
          ]),
        },
      ];
    case 'mage':
      return [
        {
          // flick an ember bolt from the off-hand: draw back, snap forward, recoil
          name: 'Attack',
          // overhand fireball: lean back with the free hand cocked behind the head,
          // step in and hurl it, follow through down across the body
          duration: 0.72,
          loop: false,
          impact: 0.45,
          pose: keys([
            [0, st()],
            [0.2, st({ armL: { down: -0.35, fwd: -0.55, elbow: 1.65, twist: 0.35, wrist: -0.4 }, armR: { down: 1.2, fwd: 0.35, elbow: 0.9 }, spine: [-0.2, 0.5, 0], chest: [-0.1, 0.25, 0], head: [0.12, -0.55, 0], hip: [0, -0.02, -0.04] }), easeOut],
            [0.27, st({ armL: { down: -0.45, fwd: -0.65, elbow: 1.75, twist: 0.4, wrist: -0.45 }, armR: { down: 1.2, fwd: 0.38, elbow: 0.9 }, spine: [-0.24, 0.56, 0], chest: [-0.12, 0.28, 0], head: [0.14, -0.6, 0], hip: [0, -0.025, -0.05] })],
            [0.325, st({ armL: { down: 0.85, fwd: 1.55, elbow: 0.08, twist: -0.2, wrist: 0.5 }, armR: { down: 1.25, fwd: -0.2, elbow: 0.8 }, spine: [0.35, -0.45, 0], chest: [0.12, -0.25, 0], head: [-0.3, 0.5, 0], legL: { lift: 0.45, knee: 0.55 }, hip: [0, -0.05, 0.06] }), easeIn],
            [0.43, st({ armL: { down: 1.3, fwd: 1.05, elbow: 0.35, twist: -0.3, wrist: 0.3 }, armR: { down: 1.25, fwd: -0.25, elbow: 0.8 }, spine: [0.3, -0.55, 0], chest: [0.15, -0.3, 0], head: [-0.32, 0.55, 0], legL: { lift: 0.45, knee: 0.55 }, hip: [0, -0.06, 0.07] }), easeOut],
            [0.72, st()],
          ]),
        },
        {
          // gather a flare orb between the hands and push it forward
          name: 'Cast',
          duration: 0.85,
          loop: false,
          impact: 0.5,
          pose: keys([
            [0, st()],
            [0.3, st({ armL: { down: 0.9, fwd: 0.6, elbow: 1.7, twist: 0.8 }, armR: { down: 1.0, fwd: 0.5, elbow: 1.5, twist: -0.4 }, spine: [-0.15, 0.3, 0], legR: { lift: -0.3, knee: 0.3 }, hip: [0, -0.02, -0.02] })],
            [0.42, st({ armL: { down: 1.2, fwd: 1.55, elbow: 0.05, wrist: -0.8 }, armR: { down: 1.2, fwd: 0.9, elbow: 0.6 }, spine: [0.25, -0.15, 0], legL: { lift: 0.4, knee: 0.4 }, hip: [0, -0.03, 0.04] }), easeIn],
            [0.85, st()],
          ]),
        },
        {
          // summon the meteor: rise, arms to the sky, then point it down
          name: 'Special',
          duration: 1.4,
          loop: false,
          impact: 0.6,
          pose: keys([
            [0, st()],
            [0.45, st({ armL: { down: -1.2, fwd: 0.6, elbow: 0.2 }, armR: { down: -1.0, fwd: 0.6, elbow: 0.3 }, spine: [-0.3, 0, 0], head: [-0.6, 0, 0], legL: { lift: 0.1, knee: 0.2 }, hip: [0, 0.05, 0] })],
            [0.62, st({ armL: { down: 1.0, fwd: 1.3, elbow: 0 }, armR: { down: 1.3, fwd: 0.6, elbow: 0.8 }, spine: [0.3, 0, 0], head: [0.2, 0, 0], legL: { lift: 0.5, knee: 0.5 }, hip: [0, -0.04, 0.03] }), easeIn],
            [1.1, st({ armL: { down: 1.05, fwd: 1.25, elbow: 0 }, spine: [0.28, 0, 0], legL: { lift: 0.5, knee: 0.5 }, hip: [0, -0.04, 0.03] })],
            [1.4, st()],
          ]),
        },
      ];
    case 'assassin':
      return [
        {
          // left-right dagger combo: coiled crouch, two whipping cuts, recoil
          name: 'Attack',
          duration: 0.56,
          loop: false,
          impact: 0.48,
          pose: keys([
            [0, st()],
            [0.1, st({ armR: { down: 0.35, fwd: 0.35, elbow: 1.55, twist: 0.9 }, armL: { down: 1.1, fwd: 0.2, elbow: 1.2 }, spine: [0.35, -0.45, 0], hip: [0, -0.04, -0.02] }), easeOut],
            [0.16, st({ armR: { down: 1.05, fwd: 1.45, elbow: 0.15, twist: -0.7 }, spine: [0.38, 0.5, 0], hip: [0, -0.05, 0.05] }), easeIn],
            [0.21, st({ armL: { down: 0.35, fwd: 0.25, elbow: 1.6, twist: -0.7 }, armR: { down: 1.25, fwd: 0.8, elbow: 0.6, twist: -0.8 }, spine: [0.38, 0.55, 0], hip: [0, -0.05, 0.05] }), easeOut],
            [0.27, st({ armL: { down: 1.05, fwd: 1.55, elbow: 0.12, twist: 0.7 }, armR: { down: 1.1, fwd: 0.35, elbow: 1.3 }, spine: [0.44, -0.5, 0], legL: { lift: 0.75, knee: 0.85 }, hip: [0, -0.08, 0.09] }), easeIn],
            [0.36, st({ armL: { down: 1.3, fwd: 0.9, elbow: 0.3, twist: 0.9 }, armR: { down: 1.1, fwd: 0.3, elbow: 1.3 }, spine: [0.46, -0.62, 0], legL: { lift: 0.75, knee: 0.85 }, hip: [0, -0.09, 0.1] }), easeOut],
            [0.56, st()],
          ]),
        },
        {
          // three-hit spinning rend
          name: 'Cast',
          duration: 0.7,
          loop: false,
          impact: 0.28,
          pose: (t) => {
            const k = Math.min(1, t / 0.55);
            const spin = easeOut(k) * TAU;
            // low whirling crouch: blades held out and trailing the spin, body tilted into it
            const base = st({
              armL: { down: 0.65, fwd: -0.35, elbow: 0.55, twist: 0.4, wrist: 0.5 },
              armR: { down: 0.55, fwd: 0.55, elbow: 0.45, twist: -0.4, wrist: 0.5 },
              spine: [0.42, 0, 0.12],
              chest: [0.1, -0.25, 0],
              head: [-0.35, 0.2, 0],
              legL: { lift: 0.45, knee: 0.95, spread: 0.28 },
              legR: { lift: 0.25, knee: 0.85, spread: 0.28 },
              hip: [0, -0.12, 0],
            });
            const back = st();
            const blend = smooth(Math.max(0, (t - 0.55) / 0.15));
            const p = lerpPose(lerpPose(st(), base, smooth(Math.min(1, t / 0.08))), back, blend);
            p.yaw = spin * (1 - blend);
            return p;
          },
        },
        {
          // eclipse: crouch, gather shadows, vanish (the strikes themselves are teleports)
          name: 'Special',
          duration: 1.9,
          loop: false,
          impact: 0.13,
          pose: (t) => {
            if (t < 0.25)
              return lerpPose(
                st(),
                st({ armL: { down: 1.3, fwd: -0.6, elbow: 0.2 }, armR: { down: 1.3, fwd: -0.6, elbow: 0.2 }, spine: [0.6, 0, 0], legL: { lift: 1.0, knee: 1.8 }, legR: { lift: 0.3, knee: 1.8 }, hip: [0, -0.18, 0] }),
                smooth(t / 0.25),
              );
            // strikes: snap between lunges
            const k = ((t - 0.25) / 0.3) % 1;
            const lunge = st({
              armL: { down: 1.0, fwd: 1.5, elbow: 0.1, twist: 0.5 },
              armR: { down: 0.3, fwd: 0.6, elbow: 1.3 },
              spine: [0.45, -0.5, 0],
              legL: { lift: 0.9, knee: 0.9 },
              legR: { lift: -0.5, knee: 0.3 },
              hip: [0, -0.1, 0.05],
            });
            const lunge2 = st({
              armR: { down: 1.0, fwd: 1.5, elbow: 0.1, twist: -0.5 },
              armL: { down: 0.3, fwd: 0.6, elbow: 1.3 },
              spine: [0.45, 0.5, 0],
              legR: { lift: 0.9, knee: 0.9 },
              legL: { lift: -0.5, knee: 0.3 },
              hip: [0, -0.1, 0.05],
            });
            const idx = Math.floor((t - 0.25) / 0.3);
            const p = idx % 2 === 0 ? lerpPose(lunge2, lunge, easeOut(Math.min(1, k * 4))) : lerpPose(lunge, lunge2, easeOut(Math.min(1, k * 4)));
            if (t > 1.7) return lerpPose(p, st(), smooth((t - 1.7) / 0.2));
            return p;
          },
        },
      ];
    case 'archer': {
      // archery stance: body turned side-on (left shoulder to the target), bow arm
      // straight out at the target, string hand anchored at the cheek, head looking down the arrow
      const AIM = { yaw: -1.3, spine: 0.15, chest: 0.05 };
      const bowFwd = Math.PI / 2 - (-(AIM.yaw + AIM.spine + AIM.chest)); // arm angle that points at the target
      const draw = (extra: PoseSpec = {}) =>
        st({
          armL: { down: 0.02, fwd: bowFwd, elbow: 0.05, twist: 0, wrist: 0 },
          armR: { down: 0.05, fwd: 1.45, elbow: 2.35, twist: 0.25 },
          spine: [0, AIM.spine, 0],
          chest: [0, AIM.chest, 0],
          neck: [0, 0.6, 0],
          head: [0.05, 1.1, 0],
          legL: { lift: 0.3, spread: 0.22, knee: 0.18 },
          legR: { lift: -0.2, spread: 0.2, knee: 0.12 },
          yaw: AIM.yaw,
          ...extra,
        });
      const release = st({
        armL: { down: 0.02, fwd: bowFwd, elbow: 0.05 },
        armR: { down: -0.15, fwd: 0.4, elbow: 0.7, twist: 0.4 },
        spine: [-0.05, AIM.spine, 0],
        chest: [0, AIM.chest, 0],
        neck: [0, 0.6, 0],
        head: [0.05, 1.1, 0],
        legL: { lift: 0.3, spread: 0.22, knee: 0.18 },
        legR: { lift: -0.2, spread: 0.2, knee: 0.12 },
        yaw: AIM.yaw,
      });
      return [
        {
          name: 'Attack',
          duration: 0.62,
          loop: false,
          impact: 0.45,
          pose: keys([
            [0, st()],
            [0.16, draw({ armR: { down: 0.1, fwd: 1.45, elbow: 1.0 } })],
            [0.27, draw(), easeOut],
            [0.3, release, easeOut],
            [0.62, st()],
          ]),
        },
        {
          // snap shot: quick half-draw from a low crouch, fired on the step, recoil hop back
          name: 'Attack2',
          duration: 0.56,
          loop: false,
          impact: 0.38,
          pose: keys([
            [0, st()],
            [0.12, draw({ armR: { down: 0.1, fwd: 1.4, elbow: 1.3 }, spine: [0.12, AIM.spine, 0], legL: { lift: 0.45, spread: 0.24, knee: 0.55 }, legR: { lift: -0.3, spread: 0.22, knee: 0.5 }, hip: [0, -0.07, 0.01] }), easeOut],
            [0.2, draw({ armR: { down: 0.05, fwd: 1.42, elbow: 2.1, twist: 0.25 }, spine: [0.15, AIM.spine + 0.05, 0], legL: { lift: 0.5, spread: 0.24, knee: 0.6 }, legR: { lift: -0.3, spread: 0.22, knee: 0.55 }, hip: [0, -0.08, 0.02] })],
            [0.22, st({ armL: { down: 0.02, fwd: bowFwd, elbow: 0.05 }, armR: { down: -0.15, fwd: 0.4, elbow: 0.7, twist: 0.4 }, spine: [0.05, AIM.spine, 0], chest: [0, AIM.chest, 0], neck: [0, 0.6, 0], head: [0.05, 1.1, 0], legL: { lift: 0.4, spread: 0.24, knee: 0.4 }, legR: { lift: -0.25, spread: 0.22, knee: 0.35 }, hip: [0, -0.05, -0.03], yaw: AIM.yaw }), easeOut],
            [0.34, st({ armL: { down: 0.02, fwd: bowFwd, elbow: 0.05 }, armR: { down: -0.15, fwd: 0.4, elbow: 0.7, twist: 0.4 }, spine: [-0.1, AIM.spine, 0], chest: [0, AIM.chest, 0], neck: [0, 0.6, 0], head: [0.05, 1.1, 0], legL: { lift: 0.4, spread: 0.24, knee: 0.4 }, legR: { lift: -0.25, spread: 0.22, knee: 0.35 }, hip: [0, -0.02, -0.04], yaw: AIM.yaw })],
            [0.56, st()],
          ]),
        },
        {
          // Piercing Gale: lean back, long draw
          name: 'Cast',
          duration: 0.85,
          loop: false,
          impact: 0.6,
          pose: keys([
            [0, st()],
            [0.25, draw({ spine: [-0.2, AIM.spine, 0], legR: { lift: -0.4, knee: 0.4 }, hip: [0, -0.04, -0.03] })],
            [0.5, draw({ spine: [-0.25, AIM.spine + 0.05, 0], armR: { down: 0.1, fwd: 1.3, elbow: 2.5, twist: 0.3 }, legR: { lift: -0.45, knee: 0.45 }, hip: [0, -0.05, -0.04] })],
            [0.53, { ...release, hip: [0, -0.04, -0.02] }, easeOut],
            [0.85, st()],
          ]),
        },
        {
          // Thunderhead: shoot to the sky
          name: 'Special',
          duration: 1.1,
          loop: false,
          impact: 0.51,
          pose: keys([
            [0, st()],
            [0.18, st({ armL: { down: 1.45, fwd: 1.3, elbow: 0.25 }, armR: { down: 1.1, fwd: 0.9, elbow: 1.6 }, spine: [0.18, 0, 0], head: [0.1, 0, 0], legL: { lift: 0.35, knee: 0.55 }, legR: { lift: 0.25, knee: 0.5 }, hip: [0, -0.06, 0] }), easeOut],
            [0.4, st({ armL: { down: 1.5, fwd: 2.75, elbow: 0.05 }, armR: { down: -0.75, fwd: 0.55, elbow: 2.45, twist: 0.3 }, spine: [-0.32, 0.1, 0], chest: [-0.12, 0, 0], head: [-0.6, 0, 0], legL: { lift: 0.25, knee: 0.15 }, hip: [0, 0.01, 0] }), smooth],
            [0.52, st({ armL: { down: 1.52, fwd: 2.8, elbow: 0.05 }, armR: { down: -0.85, fwd: 0.45, elbow: 2.55, twist: 0.35 }, spine: [-0.36, 0.12, 0], chest: [-0.14, 0, 0], head: [-0.65, 0, 0], legL: { lift: 0.25, knee: 0.15 }, hip: [0, 0.0, 0] })],
            [0.56, st({ armL: { down: 1.45, fwd: 2.65, elbow: 0.1 }, armR: { down: 0.35, fwd: -0.45, elbow: 0.5, twist: 0.4 }, spine: [-0.42, 0.18, 0], chest: [-0.18, 0, 0], head: [-0.72, 0, 0], legL: { lift: 0.3, knee: 0.25 }, hip: [0, 0.03, -0.02] }), easeOut],
            [0.8, st({ armL: { down: 1.4, fwd: 2.4, elbow: 0.15 }, armR: { down: 0.6, fwd: -0.3, elbow: 0.45 }, spine: [-0.3, 0.12, 0], head: [-0.5, 0, 0], legL: { lift: 0.25, knee: 0.2 }, hip: [0, 0.0, -0.01] })],
            [1.1, st()],
          ]),
        },
      ];
    }
    case 'druid':
      return [
        {
          // flick a thornseed with the staff: wind back, whip, follow through
          name: 'Attack',
          duration: 0.66,
          loop: false,
          impact: 0.44,
          pose: keys([
            [0, st()],
            [0.2, st({ armR: { down: 0.25, fwd: 0.15, elbow: 1.5, twist: 0.65 }, spine: [-0.1, -0.34, 0], head: [0, 0.15, 0], hip: [0, -0.01, -0.02] }), easeOut],
            [0.24, st({ armR: { down: 0.2, fwd: 0.1, elbow: 1.55, twist: 0.7 }, spine: [-0.12, -0.38, 0], head: [0, 0.16, 0], hip: [0, -0.015, -0.025] })],
            [0.29, st({ armR: { down: 1.1, fwd: 1.45, elbow: 0.12, twist: -0.25 }, spine: [0.16, 0.28, 0], legR: { lift: 0.3, knee: 0.3 }, hip: [0, -0.03, 0.04] }), easeIn],
            [0.38, st({ armR: { down: 1.35, fwd: 1.0, elbow: 0.2, twist: -0.45 }, spine: [0.2, 0.38, 0], legR: { lift: 0.3, knee: 0.32 }, hip: [0, -0.035, 0.045] }), easeOut],
            [0.66, st()],
          ]),
        },
        {
          // Thornbind: raise the staff and drive it into the earth
          name: 'Cast',
          duration: 0.8,
          loop: false,
          impact: 0.48,
          pose: keys([
            [0, st()],
            [0.3, st({ armR: { down: -0.9, fwd: 1.2, elbow: 0.8 }, armL: { down: 0.8, fwd: 0.6, elbow: 1.0 }, spine: [-0.2, 0, 0], head: [-0.25, 0, 0], hip: [0, 0.02, 0] })],
            [0.42, st({ armR: { down: 1.2, fwd: 1.3, elbow: 0.5 }, armL: { down: 1.1, fwd: 0.4, elbow: 0.6 }, spine: [0.45, 0, 0], legL: { lift: 0.6, knee: 0.9 }, legR: { lift: -0.2, knee: 0.7 }, hip: [0, -0.1, 0.03] }), easeIn],
            [0.8, st()],
          ]),
        },
        {
          // Verdant Sanctuary: open arms wide and lift off the ground
          name: 'Special',
          duration: 1.3,
          loop: false,
          impact: 0.55,
          pose: keys([
            [0, st()],
            [0.25, st({ armL: { down: 1.3, fwd: 0.6, elbow: 1.2 }, armR: { down: 1.3, fwd: 0.6, elbow: 1.2 }, spine: [0.3, 0, 0], head: [0.3, 0, 0], legL: { lift: 0.3, knee: 0.6 }, legR: { lift: 0.3, knee: 0.6 }, hip: [0, -0.07, 0] })],
            [0.6, st({ armL: { down: -1.05, fwd: 0.35, elbow: 0.35, wrist: -0.6 }, armR: { down: -1.15, fwd: 0.35, elbow: 0.25 }, spine: [-0.25, 0, 0], head: [-0.5, 0, 0], legL: { lift: 0.1, knee: 0.3, foot: 0.5 }, legR: { lift: 0.05, knee: 0.35, foot: 0.5 }, hip: [0, 0.12, 0] }), easeOut],
            [1.0, st({ armL: { down: -1.0, fwd: 0.35, elbow: 0.4 }, armR: { down: -1.1, fwd: 0.35, elbow: 0.3 }, spine: [-0.22, 0, 0], head: [-0.45, 0, 0], legL: { lift: 0.1, knee: 0.3, foot: 0.5 }, legR: { lift: 0.05, knee: 0.35, foot: 0.5 }, hip: [0, 0.1, 0] })],
            [1.3, st()],
          ]),
        },
      ];
  }
}
