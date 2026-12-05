/**
 * Motion-capture layer: clips from Quaternius' Universal Animation Library (CC0),
 * retargeted offline onto the shared hero skeleton by scripts/retarget-mocap.mjs.
 *
 * Each hero style picks which of its clips come from mocap; the rest (bow shots,
 * signature specials, flourishes) stay hand-authored. Finger grips always come from
 * the hand-authored clip so hands stay closed around their weapons.
 *
 * The raw capture was performed by a realistic, long-legged mannequin. On our chibi
 * proportions it read as crouched and floppy, so every clip goes through a cleanup pass:
 *  - stand tall: the pelvis is raised and both legs re-solved (two-bone IK) onto the
 *    captured foot positions, so knees are only as bent as the move needs
 *  - head: neck and head rotations are damped and capped (big heads whip around badly)
 *  - facing: whole-body spins in sword combos are limited so the hero keeps facing its foe
 */
import * as THREE from 'three';
import type { AnimStyle, BoneName } from './rig';

interface MocapClip {
  dur: number;
  impact: number;
  q: Partial<Record<BoneName, number[]>>;
  hip: number[];
}
interface MocapLib {
  fps: number;
  clips: Record<string, MocapClip>;
}

let lib: MocapLib | null = null;

export async function loadMocap(url = `${import.meta.env?.BASE_URL ?? "/"}anim/mocap.json`) {
  if (lib) return lib;
  try {
    const r = await fetch(url);
    if (r.ok) lib = (await r.json()) as MocapLib;
  } catch (e) {
    console.warn('[3v3] mocap library unavailable, using hand-authored motion', e);
  }
  return lib;
}

interface Use {
  /** source clip in the mocap library */
  src: string;
  /** trim window (seconds into the source) */
  from?: number;
  to?: number;
  /** strike moment as a fraction of the (trimmed) clip; defaults to the detected one */
  impact?: number;
  /** playback rate baked into the clip (>1 = faster) */
  rate?: number;
  /** bones kept from the hand-authored clip of the same name (e.g. a bow arm) */
  keep?: BoneName[];
  /** upper body (spine up, arms) from another mocap clip, legs and pelvis from `src` */
  upper?: string;
  /** scale of the hip translation (0 freezes the pelvis in place) */
  hipScale?: number;
  /** scales the torso's bend and the pelvis drop (1 = as captured) */
  torso?: number;
  /** mirror left/right (e.g. a right-handed throw done with the left hand) */
  mirror?: boolean;
  /** how much of the knee bend to take out by raising the pelvis (0 = as captured, 1 = straight) */
  stand?: number;
  /** forward/side bend of the pelvis, spine and chest, keeping their twist (default 0.55) */
  bend?: number;
  /** scale of the pelvis drop (crouches, lunges; default 1 for loops, 0.6 for one-shots) */
  drop?: number;
  /** pulls the feet toward the hip-width rest stance (0 = as captured; default 0.3 for loops) */
  narrow?: number;
  /** spine/chest twist scale (default 0.75: big wind-ups never show the foe your back) */
  twist?: number;
  /** neck/head rotation scale (default 0.6) */
  head?: number;
  /** max yaw (radians) the pelvis may turn away from the facing direction (default 0.55) */
  yaw?: number;
}

const ARM_L: BoneName[] = ['clavicle.L', 'upperArm.L', 'foreArm.L', 'hand.L'];
const ARM_R: BoneName[] = ['clavicle.R', 'upperArm.R', 'foreArm.R', 'hand.R'];

/** Which clips each style takes from mocap (our clip name -> source). */
const STYLE_MOCAP: Record<AnimStyle, Partial<Record<string, Use>>> = {
  knight: {
    Idle: { src: 'Idle_Shield_Loop', stand: 0.7 },
    Run: { src: 'Jog', keep: ARM_L, stand: 0.2, bend: 0.45 }, // shield carried, not swung
    Attack: { src: 'Sword_A', to: 1.05, impact: 0.24, stand: 0.55, yaw: 0.38, bend: 0.35 },
    Attack2: { src: 'Sword_B', to: 1.15, impact: 0.24, stand: 0.55, yaw: 0.38, bend: 0.35 },
    Attack3: { src: 'Sword_Attack', from: 0.1, to: 1.3, stand: 0.5, yaw: 0.5, torso: 0.8, bend: 0.4 },
    // Bulwark Charge: drive in behind the shield
    Cast: { src: 'Shield_Dash', impact: 0.45, stand: 0.55, bend: 0.3, yaw: 0.4 },
    Hit: { src: 'Hit_Chest', rate: 0.8, stand: 0.6 },
    Hit2: { src: 'Hit_Head', rate: 0.75, stand: 0.6, mirror: true },
    Death: { src: 'Death', stand: 0, bend: 1, drop: 1, head: 1 },
    Death2: { src: 'Death', stand: 0, bend: 1, drop: 1, head: 1, mirror: true, rate: 0.9 },
  },
  mage: {
    // the staff hand stays steady (hand-authored); the free left hand throws the fire
    Idle: { src: 'Idle_Loop', keep: ARM_R, stand: 0.8 },
    Run: { src: 'Jog', keep: ARM_R, stand: 0.2, bend: 0.45 }, // the staff is carried steady
    Attack: { src: 'OverhandThrow', from: 0.15, impact: 0.26, mirror: true, keep: ARM_R, torso: 0.45, stand: 0.5 },
    // victory: a fist pump with the free hand, the staff held steady
    Victory: { src: 'Yes', mirror: true, keep: ARM_R, stand: 0.75 },
    Attack2: { src: 'Spell_Shoot', impact: 0.3, rate: 0.8, mirror: true, keep: ARM_R, stand: 0.8 },
    Cast: { src: 'Spell_Shoot', impact: 0.3, rate: 0.7, mirror: true, keep: ARM_R, stand: 0.8 },
    Hit: { src: 'Hit_Head', rate: 0.8, stand: 0.6 },
    Hit2: { src: 'Hit_Chest', rate: 0.8, keep: ARM_R, stand: 0.6 },
    Death: { src: 'Death', stand: 0, bend: 1, drop: 1, head: 1 },
    Death2: { src: 'Death', stand: 0, bend: 1, drop: 1, head: 1, mirror: true, rate: 0.9 },
  },
  assassin: {
    // light on her feet: a relaxed upright stance with the blades ready, quick alternating slashes
    Idle: { src: 'Idle_Loop', upper: 'Sword_Idle', stand: 0.75, torso: 0.6 },
    Run: { src: 'Sprint', stand: 0.15, bend: 0.5 },
    Attack: { src: 'Sword_B', to: 1.15, impact: 0.24, stand: 0.6, torso: 0.6, yaw: 0.45, rate: 1.15 },
    Attack2: { src: 'Sword_A', to: 1.05, impact: 0.24, mirror: true, stand: 0.6, torso: 0.6, yaw: 0.45, rate: 1.15 },
    // a tight dagger hook and a straight stab (the wide Sword_Attack wind-up read as a T-pose on her)
    Attack3: { src: 'Melee_Hook', mirror: true, impact: 0.4, stand: 0.6, torso: 0.6, yaw: 0.45, rate: 1.05 },
    Attack4: { src: 'Punch_Cross', impact: 0.38, stand: 0.6, torso: 0.6, yaw: 0.45 },
    Cast: { src: 'Sword_Dash', impact: 0.3, stand: 0.68, torso: 0.7, bend: 0.32, yaw: 0.45 },
    Hit: { src: 'Hit_Chest', rate: 0.8, stand: 0.6 },
    Hit2: { src: 'Hit_Head', rate: 0.8, stand: 0.6, mirror: true },
    Death: { src: 'Death', stand: 0, bend: 1, drop: 1, head: 1 },
    Death2: { src: 'Death', stand: 0, bend: 1, drop: 1, head: 1, mirror: true, rate: 0.9 },
  },
  archer: {
    Idle: { src: 'Idle_Loop', keep: ARM_L, stand: 0.8 },
    Run: { src: 'Jog', keep: ARM_L, stand: 0.2, bend: 0.45 },
    Victory: { src: 'Yes', keep: ARM_L, stand: 0.75 },
    Hit: { src: 'Hit_Head', rate: 0.8, keep: ARM_L, stand: 0.6 },
    Hit2: { src: 'Hit_Chest', rate: 0.8, keep: ARM_L, stand: 0.6 },
    Death: { src: 'Death', stand: 0, bend: 1, drop: 1, head: 1 },
    Death2: { src: 'Death', stand: 0, bend: 1, drop: 1, head: 1, mirror: true, rate: 0.9 },
  },
  druid: {
    Idle: { src: 'Idle_Loop', stand: 0.8 },
    Run: { src: 'Jog', keep: ARM_R, stand: 0.2, bend: 0.45 }, // the scepter is carried steady
    // the seed is thrown with the free hand; the scepter arm keeps its hand-authored point
    Attack: { src: 'OverhandThrow', from: 0.15, impact: 0.26, mirror: true, keep: ARM_R, torso: 0.55, stand: 0.5 },
    // the sprite does a little happy dance
    Victory: { src: 'Dance', stand: 0.6 },
    // the seed goes in with the free hand; the scepter stays in its keyed grip (planting with the
    // scepter hand swung it across her face)
    Cast: { src: 'PlantSeed', from: 0.5, to: 2.2, impact: 0.45, stand: 0.3, mirror: true, keep: ARM_R },
    Hit: { src: 'Hit_Chest', rate: 0.8, stand: 0.6 },
    Hit2: { src: 'Hit_Head', rate: 0.8, stand: 0.6, mirror: true },
    Death: { src: 'Death', stand: 0, bend: 1, drop: 1, head: 1 },
    Death2: { src: 'Death', stand: 0, bend: 1, drop: 1, head: 1, mirror: true, rate: 0.9 },
  },
};

/** Extra clips some styles add on top of the hand-authored set (cloned from this base clip). */
const EXTRA: Record<string, string> = { Attack3: 'Attack', Attack4: 'Attack', Hit2: 'Hit', Death2: 'Death' };

const LOOPS = new Set(['Idle', 'Run', 'Victory']);
const TORSO = new Set<BoneName>(['hips', 'spine', 'chest']);
const UPPER = new Set<BoneName>(['spine', 'chest', 'neck', 'head', ...ARM_L, ...ARM_R]);
const LEGS: [BoneName, BoneName, BoneName][] = [
  ['thigh.L', 'shin.L', 'foot.L'],
  ['thigh.R', 'shin.R', 'foot.R'],
];
const _id = new THREE.Quaternion();
const UP = new THREE.Vector3(0, 1, 0);

/**
 * Replaces a style's clips with their mocap versions where the library has them.
 * `rest` is the skeleton's rest positions (normalised height units).
 */
export function applyMocap(style: AnimStyle, clips: THREE.AnimationClip[], rest: Record<BoneName, THREE.Vector3>): THREE.AnimationClip[] {
  if (!lib) return clips;
  const table = STYLE_MOCAP[style];
  const out = clips.map((hand) => {
    const use = table[hand.name];
    const m = use && lib!.clips[use.src];
    if (!use || !m) return hand;
    return buildClip(hand.name, hand, m, use, lib!.fps, rest);
  });
  for (const [name, base] of Object.entries(EXTRA)) {
    const use = table[name];
    const m = use && lib!.clips[use.src];
    const hand = clips.find((c) => c.name === base);
    if (use && m && hand && !out.some((c) => c.name === name)) out.push(buildClip(name, hand, m, use, lib!.fps, rest));
  }
  return out;
}

type Frames = { q: Map<BoneName, THREE.Quaternion[]>; hip: THREE.Vector3[] };

function readFrames(m: MocapClip, use: Use, f0: number, count: number, rest: Record<BoneName, THREE.Vector3>, loop: boolean): Frames {
  const swap = (b: string) => (b.endsWith('.L') ? b.slice(0, -1) + 'R' : b.endsWith('.R') ? b.slice(0, -1) + 'L' : b);
  const q = new Map<BoneName, THREE.Quaternion[]>();
  for (const [srcBone, arr] of Object.entries(m.q) as [BoneName, number[]][]) {
    const bone = (use.mirror ? swap(srcBone) : srcBone) as BoneName;
    const list: THREE.Quaternion[] = [];
    const n = arr.length / 4;
    for (let i = 0; i < count; i++) {
      const j = Math.min(n - 1, f0 + i) * 4;
      const v = new THREE.Quaternion(arr[j], arr[j + 1], arr[j + 2], arr[j + 3]);
      // reflection through the YZ plane: (x, y, z, w) -> (x, -y, -z, w)
      if (use.mirror) v.set(v.x, -v.y, -v.z, v.w);
      if (use.torso !== undefined && TORSO.has(bone)) v.slerp(_id, 1 - use.torso);
      if (TORSO.has(bone)) unbend(v, use.bend ?? 0.55, bone === 'hips' ? 1 : use.twist ?? 0.75);
      list.push(v);
    }
    q.set(bone, list);
  }
  const hs = use.hipScale ?? use.torso ?? 1;
  const H = rest.hips.y;
  const n = m.hip.length / 3;
  const hip: THREE.Vector3[] = [];
  for (let i = 0; i < count; i++) {
    const j = Math.min(n - 1, f0 + i) * 3;
    // in-place: loops keep only the bounce and sway; one-shots keep their lunge (clamped)
    const x = loop ? 0 : THREE.MathUtils.clamp(m.hip[j], -0.25, 0.25) * (use.mirror ? -1 : 1);
    const z = loop ? 0 : THREE.MathUtils.clamp(m.hip[j + 2], -0.35, 0.35);
    const y = m.hip[j + 1] * (m.hip[j + 1] < 0 ? (use.drop ?? (loop ? 1 : 0.6)) : 1);
    hip.push(new THREE.Vector3(rest.hips.x + x * H * hs, rest.hips.y + y * H * hs, rest.hips.z + z * H * hs));
  }
  return { q, hip };
}

const _tw = new THREE.Quaternion();
/** scales the swing (bend) part of a rotation, keeping its twist about the vertical axis */
function unbend(q: THREE.Quaternion, k: number, tw = 1) {
  if (k >= 0.999 && tw >= 0.999) return;
  // swing-twist decomposition about local Y: twist = normalize(0, y, 0, w)
  const l = Math.hypot(q.y, q.w) || 1;
  _tw.set(0, q.y / l, 0, q.w / l);
  // q = swing * twist  ->  swing = q * twist⁻¹
  const swing = q.clone().multiply(_tw.clone().invert());
  swing.slerp(_id, 1 - k);
  _tw.slerp(_id, 1 - tw);
  q.copy(swing.multiply(_tw));
}

function buildClip(name: string, hand: THREE.AnimationClip, m: MocapClip, use: Use, fps: number, rest: Record<BoneName, THREE.Vector3>) {
  const n = m.hip.length / 3;
  const f0 = Math.max(0, Math.round((use.from ?? 0) * fps));
  const f1 = Math.min(n - 1, Math.round((use.to ?? m.dur) * fps));
  const rate = use.rate ?? 1;
  const count = f1 - f0 + 1;
  const dur = (count - 1) / fps / rate;
  const loop = LOOPS.has(name);
  const fr = readFrames(m, use, f0, count, rest, loop);
  // layered: the upper body from a second clip (looped to fit)
  if (use.upper && lib!.clips[use.upper]) {
    const u = lib!.clips[use.upper];
    const un = u.hip.length / 3;
    const up = readFrames(u, { ...use, src: use.upper }, 0, un, rest, true);
    for (const b of UPPER) {
      const src = up.q.get(b);
      if (!src) continue;
      // stretch a whole number of upper-body cycles over the base clip so the loop stays seamless
      const cycles = Math.max(1, Math.floor((count - 1) / fps / u.dur + 0.25));
      fr.q.set(b, Array.from({ length: count }, (_, i) => src[Math.round((i / Math.max(1, count - 1)) * cycles * (un - 1)) % (un - 1)].clone()));
    }
  }
  // where the feet really were: the capture before any bend / drop / torso edits (and before
  // the upper-body layer, which never moves the legs)
  const raw = readFrames(m, { src: use.src, mirror: use.mirror, bend: 1, drop: 1 }, f0, count, rest, loop);
  const targets = LEGS.map((leg) => Array.from({ length: count }, (_, i) => legFK(raw, i, leg, rest)));
  cleanup(fr, use, rest, loop, count, fps, targets);
  const times = new Float32Array(count);
  for (let i = 0; i < count; i++) times[i] = i / fps / rate;
  const keep = new Set(use.keep ?? []);
  const tracks: THREE.KeyframeTrack[] = [];
  for (const [bone, list] of fr.q) {
    if (keep.has(bone)) continue;
    const arr = new Float32Array(count * 4);
    list.forEach((v, i) => arr.set([v.x, v.y, v.z, v.w], i * 4));
    tracks.push(new THREE.QuaternionKeyframeTrack(`${bone}.quaternion`, times, arr));
  }
  const hip = new Float32Array(count * 3);
  fr.hip.forEach((v, i) => hip.set([v.x, v.y, v.z], i * 3));
  tracks.push(new THREE.VectorKeyframeTrack('hips.position', times, hip));
  // finger grips, kept bones and the root (yaw) come from the hand-authored clip
  for (const t of hand.tracks) {
    const bone = t.name.split('.').slice(0, -1).join('.');
    const isFinger = bone.startsWith('fingers') || bone.startsWith('thumb');
    if (isFinger || keep.has(bone as BoneName)) tracks.push(stretch(t, hand.duration, dur));
  }
  const clip = new THREE.AnimationClip(name, dur, tracks);
  clip.userData = { impact: use.impact ?? m.impact, loop, mocap: true };
  return clip;
}

// ───────────────────────────── cleanup pass ─────────────────────────────

const _v = new THREE.Vector3();
const _w = new THREE.Vector3();

/** world (root-space) positions/rotations of one leg for a frame */
function legFK(fr: Frames, i: number, leg: [BoneName, BoneName, BoneName], rest: Record<BoneName, THREE.Vector3>, hipPos = fr.hip[i]) {
  const [t, s, f] = leg;
  const Qh = fr.q.get('hips')?.[i] ?? _id;
  const qt = fr.q.get(t)?.[i] ?? _id;
  const qs = fr.q.get(s)?.[i] ?? _id;
  const qf = fr.q.get(f)?.[i] ?? _id;
  const A = rest[t].clone().sub(rest.hips).applyQuaternion(Qh).add(hipPos);
  const Qt = Qh.clone().multiply(qt);
  const B = rest[s].clone().sub(rest[t]).applyQuaternion(Qt).add(A);
  const Qs = Qt.clone().multiply(qs);
  const C = rest[f].clone().sub(rest[s]).applyQuaternion(Qs).add(B);
  const Qf = Qs.clone().multiply(qf);
  return { A, B, C, Qh, Qt, Qs, Qf, l1: rest[s].distanceTo(rest[t]), l2: rest[f].distanceTo(rest[s]) };
}

function cleanup(fr: Frames, use: Use, rest: Record<BoneName, THREE.Vector3>, loop: boolean, count: number, fps: number, targets: ReturnType<typeof legFK>[][]) {
  // ── head: damp and cap neck/head rotations
  const hs = use.head ?? 0.6;
  for (const [b, cap] of [['neck', 0.35], ['head', 0.45]] as [BoneName, number][]) {
    const list = fr.q.get(b);
    if (!list) continue;
    for (const v of list) {
      v.slerp(_id, 1 - hs);
      const ang = 2 * Math.acos(Math.min(1, Math.abs(v.w)));
      if (ang > cap) v.slerp(_id, 1 - cap / ang);
    }
  }
  // ── facing: limit how far the pelvis yaws away from forward (sword combos spin the whole body)
  const hips = fr.q.get('hips');
  const maxYaw = use.yaw ?? 0.55;
  const corr: THREE.Quaternion[] = [];
  if (hips) {
    for (let i = 0; i < count; i++) {
      // yaw of the pelvis' forward axis
      const f = _v.set(0, 0, 1).applyQuaternion(hips[i]);
      const yaw = Math.atan2(f.x, f.z);
      const lim = maxYaw * Math.tanh(yaw / maxYaw);
      const c = new THREE.Quaternion().setFromAxisAngle(UP, lim - yaw);
      corr.push(c);
      hips[i].premultiply(c);
      // the pelvis turns about itself: rotate its lunge offset too (keeps the body over the feet)
      const off = fr.hip[i].clone().sub(rest.hips).applyQuaternion(c);
      fr.hip[i].copy(rest.hips).add(off);
    }
  }
  // foot target of leg k at frame i, turned with the facing correction about the body's vertical axis
  const narrow = use.narrow ?? (loop ? 0.3 : 0.1);
  const target = (k: number, i: number) => {
    const T = targets[k][i].C.clone();
    const r = rest[LEGS[k][2]];
    T.x = r.x + (T.x - r.x) * (1 - narrow);
    T.z = r.z + (T.z - r.z) * (1 - narrow * 0.5);
    if (corr[i]) T.sub(rest.hips).applyQuaternion(corr[i]).add(rest.hips);
    return T;
  };
  // ── stand tall: raise the pelvis by part of the knee slack, then re-solve the legs onto the
  // captured foot positions (rotated with the facing correction)
  const stand = use.stand ?? 0.6;
  const ground = Math.min(rest['foot.L'].y, rest['foot.R'].y);
  const raise = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    let slack = Infinity;
    let grounded = false;
    for (let k = 0; k < 2; k++) {
      const T = target(k, i);
      const cur = legFK(fr, i, LEGS[k], rest);
      if (T.y - ground > 0.06) continue; // airborne foot doesn't hold the body up
      grounded = true;
      // knee flex now, and the flex we want: a fraction of it (2-bone law of cosines)
      const { l1, l2 } = cur;
      const v = cur.A.clone().sub(T);
      const d = v.length();
      const flex = Math.acos(THREE.MathUtils.clamp((d * d - l1 * l1 - l2 * l2) / (2 * l1 * l2), -1, 1));
      // never fully locked: a straight knee reads as stiff
      const want = Math.max(0.15, flex * (1 - stand));
      const d2 = Math.min(l1 + l2 - 0.002, Math.sqrt(l1 * l1 + l2 * l2 + 2 * l1 * l2 * Math.cos(want)));
      // pelvis lift that brings the hip joint to distance d2 from the (fixed) ankle
      const disc = v.y * v.y - d * d + d2 * d2;
      slack = Math.min(slack, disc > 0 ? -v.y - Math.sign(v.y) * 0 + Math.sqrt(disc) : 0);
    }
    raise[i] = grounded ? slack : NaN;
  }
  // fill airborne frames, then smooth (loops: a constant lift keeps the captured bob)
  let lastV = 0;
  for (let i = 0; i < count; i++) if (Number.isNaN(raise[i])) raise[i] = lastV; else lastV = raise[i];
  const sm = new Float32Array(count);
  if (loop) sm.fill(Math.min(...raise));
  else {
    const r = Math.max(1, Math.round(fps * 0.08));
    for (let i = 0; i < count; i++) {
      let a = 0, w = 0;
      for (let j = -r; j <= r; j++) {
        const k = Math.min(count - 1, Math.max(0, i + j));
        a += raise[k];
        w++;
      }
      sm[i] = Math.min(a / w, raise[i] + 0.002);
    }
  }
  for (let i = 0; i < count; i++) {
    fr.hip[i].y += sm[i];
    for (let k = 0; k < 2; k++) {
      const tg = targets[k][i];
      const T = target(k, i);
      const Qf = corr[i] ? tg.Qf.clone().premultiply(corr[i]) : tg.Qf;
      solveLeg(fr, i, LEGS[k], rest, T, Qf);
    }
  }
}

/** two-bone IK: re-pose thigh/shin so the ankle reaches T, keeping the knee's plane and the foot's world rotation */
function solveLeg(fr: Frames, i: number, leg: [BoneName, BoneName, BoneName], rest: Record<BoneName, THREE.Vector3>, T: THREE.Vector3, QfWorld: THREE.Quaternion) {
  const [t, s, f] = leg;
  const k = legFK(fr, i, leg, rest);
  const { A, B, C, l1, l2 } = k;
  const u = _v.subVectors(T, A);
  let d = u.length();
  if (d < 1e-5) return;
  u.divideScalar(d);
  d = THREE.MathUtils.clamp(d, Math.abs(l1 - l2) + 1e-4, (l1 + l2) * 0.9995);
  const cosA = THREE.MathUtils.clamp((l1 * l1 + d * d - l2 * l2) / (2 * l1 * d), -1, 1);
  const sinA = Math.sqrt(1 - cosA * cosA);
  // knee plane: from the current knee, else forward
  // knee plane: mostly the captured knee, nudged toward forward-and-slightly-out (never knock-kneed)
  const pole = _w.subVectors(B, A);
  pole.addScaledVector(u, -pole.dot(u));
  if (pole.lengthSq() > 1e-8) pole.normalize();
  const side = t.endsWith('.L') ? 1 : -1;
  const fo = new THREE.Vector3(side * 0.3, 0, 1).applyQuaternion(k.Qh);
  fo.y = 0;
  fo.addScaledVector(u, -fo.dot(u)).normalize();
  pole.multiplyScalar(0.45).addScaledVector(fo, 0.55);
  if (pole.lengthSq() < 1e-8) pole.copy(fo);
  pole.normalize();
  const Bn = A.clone().addScaledVector(u, cosA * l1).addScaledVector(pole, sinA * l1);
  const Cn = A.clone().addScaledVector(u, d);
  // thigh world rotation: swing (B - A) onto (Bn - A)
  const sw1 = new THREE.Quaternion().setFromUnitVectors(B.clone().sub(A).normalize(), Bn.clone().sub(A).normalize());
  const Qt = k.Qt.clone().premultiply(sw1);
  // shin: after the thigh swing the ankle sits at A + sw1·(C − A)... recompute from the new thigh
  const Bw = rest[s].clone().sub(rest[t]).applyQuaternion(Qt).add(A);
  const Qs0 = Qt.clone().multiply(fr.q.get(s)?.[i] ?? _id);
  const Cw = rest[f].clone().sub(rest[s]).applyQuaternion(Qs0).add(Bw);
  const sw2 = new THREE.Quaternion().setFromUnitVectors(Cw.sub(Bw).normalize(), Cn.sub(Bw).normalize());
  const Qs = Qs0.premultiply(sw2);
  fr.q.get(t)![i].copy(k.Qh.clone().invert().multiply(Qt));
  fr.q.get(s)![i].copy(Qt.clone().invert().multiply(Qs));
  fr.q.get(f)![i].copy(Qs.clone().invert().multiply(QfWorld));
  void C;
}

/** Re-times a hand-authored track to a new clip length (loops stay seamless). */
function stretch(t: THREE.KeyframeTrack, from: number, to: number) {
  const c = t.clone();
  const k = to / Math.max(1e-3, from);
  for (let i = 0; i < c.times.length; i++) c.times[i] *= k;
  return c;
}
