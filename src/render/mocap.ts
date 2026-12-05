/**
 * Motion-capture layer: clips from Quaternius' Universal Animation Library (CC0),
 * retargeted offline onto the shared hero skeleton by scripts/retarget-mocap.mjs.
 *
 * Each hero style picks which of its clips come from mocap; the rest (bow shots,
 * signature specials, flourishes) stay hand-authored. Finger grips always come from
 * the hand-authored clip so hands stay closed around their weapons.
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

export async function loadMocap(url = `${import.meta.env.BASE_URL}anim/mocap.json`) {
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
  /** scale of the hip translation (0 freezes the pelvis in place) */
  hipScale?: number;
  /** scales the torso's bend and the pelvis drop (1 = as captured) */
  torso?: number;
  /** mirror left/right (e.g. a right-handed throw done with the left hand) */
  mirror?: boolean;
}

const ARM_L: BoneName[] = ['clavicle.L', 'upperArm.L', 'foreArm.L', 'hand.L'];
const ARM_R: BoneName[] = ['clavicle.R', 'upperArm.R', 'foreArm.R', 'hand.R'];

/** Which clips each style takes from mocap (our clip name -> source). */
const STYLE_MOCAP: Record<AnimStyle, Partial<Record<string, Use>>> = {
  knight: {
    Idle: { src: 'Idle_Shield_Loop' },
    Run: { src: 'Jog' },
    Attack: { src: 'Sword_A', to: 1.05, impact: 0.24 },
    Attack2: { src: 'Sword_B', to: 1.15, impact: 0.24 },
    Cast: { src: 'Shield_OneShot', impact: 0.3 },
    Hit: { src: 'Hit_Chest', rate: 0.8 },
    Death: { src: 'Death' },
  },
  mage: {
    // the staff hand stays steady (hand-authored); the free left hand throws the fire
    Idle: { src: 'Idle_Loop', keep: ARM_R },
    Run: { src: 'Jog' },
    Attack: { src: 'OverhandThrow', from: 0.15, impact: 0.26, mirror: true, keep: ARM_R, torso: 0.45 },
    Attack2: { src: 'Spell_Shoot', impact: 0.3, rate: 0.8, mirror: true, keep: ARM_R },
    Cast: { src: 'Spell_Shoot', impact: 0.3, rate: 0.7, mirror: true, keep: ARM_R },
    Hit: { src: 'Hit_Head', rate: 0.8 },
    Death: { src: 'Death' },
  },
  assassin: {
    Idle: { src: 'Sword_Idle' },
    Run: { src: 'Sprint' },
    Attack: { src: 'Punch_Jab', impact: 0.3 },
    Attack2: { src: 'Melee_Hook', impact: 0.3 },
    Cast: { src: 'Sword_Dash', impact: 0.3 },
    Hit: { src: 'Hit_Chest', rate: 0.8 },
    Death: { src: 'Death' },
  },
  archer: {
    Idle: { src: 'Idle_Loop', keep: ARM_L },
    Run: { src: 'Jog', keep: ARM_L },
    Hit: { src: 'Hit_Head', rate: 0.8, keep: ARM_L },
    Death: { src: 'Death' },
  },
  druid: {
    Idle: { src: 'Idle_Loop' },
    Run: { src: 'Jog' },
    Attack: { src: 'OverhandThrow', from: 0.15, impact: 0.26, torso: 0.55 },
    Cast: { src: 'PlantSeed', from: 0.5, to: 2.2, impact: 0.45 },
    Hit: { src: 'Hit_Chest', rate: 0.8 },
    Death: { src: 'Death' },
  },
};

const LOOPS = new Set(['Idle', 'Run']);
const TORSO = new Set<BoneName>(['hips', 'spine', 'chest']);
const _q = new THREE.Quaternion();
const _id = new THREE.Quaternion();

/**
 * Replaces a style's clips with their mocap versions where the library has them.
 * `rest` is the skeleton's rest positions (normalised height units).
 */
export function applyMocap(style: AnimStyle, clips: THREE.AnimationClip[], restHips: THREE.Vector3): THREE.AnimationClip[] {
  if (!lib) return clips;
  const table = STYLE_MOCAP[style];
  return clips.map((hand) => {
    const use = table[hand.name];
    const m = use && lib!.clips[use.src];
    if (!use || !m) return hand;
    return buildClip(hand, m, use, lib!.fps, restHips);
  });
}

function buildClip(hand: THREE.AnimationClip, m: MocapClip, use: Use, fps: number, restHips: THREE.Vector3) {
  const n = m.hip.length / 3;
  const f0 = Math.max(0, Math.round((use.from ?? 0) * fps));
  const f1 = Math.min(n - 1, Math.round((use.to ?? m.dur) * fps));
  const rate = use.rate ?? 1;
  const count = f1 - f0 + 1;
  const dur = (count - 1) / fps / rate;
  const times = new Float32Array(count);
  for (let i = 0; i < count; i++) times[i] = i / fps / rate;
  const keep = new Set(use.keep ?? []);
  const tracks: THREE.KeyframeTrack[] = [];
  const swap = (b: string) => (b.endsWith('.L') ? b.slice(0, -1) + 'R' : b.endsWith('.R') ? b.slice(0, -1) + 'L' : b);
  for (const [srcBone, q] of Object.entries(m.q) as [BoneName, number[]][]) {
    const bone = (use.mirror ? swap(srcBone) : srcBone) as BoneName;
    if (keep.has(bone)) continue;
    const arr = new Float32Array(q.slice(f0 * 4, (f1 + 1) * 4));
    // reflection through the YZ plane: (x, y, z, w) -> (x, -y, -z, w)
    if (use.mirror) for (let i = 0; i < arr.length; i += 4) { arr[i + 1] = -arr[i + 1]; arr[i + 2] = -arr[i + 2]; }
    if (use.torso !== undefined && TORSO.has(bone)) {
      for (let i = 0; i < arr.length; i += 4) {
        _q.set(arr[i], arr[i + 1], arr[i + 2], arr[i + 3]);
        _q.slerp(_id, 1 - use.torso);
        arr.set([_q.x, _q.y, _q.z, _q.w], i);
      }
    }
    tracks.push(new THREE.QuaternionKeyframeTrack(`${bone}.quaternion`, times, arr));
  }
  const hs = use.hipScale ?? use.torso ?? 1;
  const hip = new Float32Array(count * 3);
  const H = restHips.y;
  const loop = LOOPS.has(hand.name);
  for (let i = 0; i < count; i++) {
    const j = (f0 + i) * 3;
    // in-place: loops keep only the bounce and sway; one-shots keep their lunge (clamped)
    const x = loop ? 0 : THREE.MathUtils.clamp(m.hip[j], -0.25, 0.25) * (use.mirror ? -1 : 1);
    const z = loop ? 0 : THREE.MathUtils.clamp(m.hip[j + 2], -0.35, 0.35);
    hip[i * 3] = restHips.x + x * H * hs;
    hip[i * 3 + 1] = restHips.y + m.hip[j + 1] * H * hs;
    hip[i * 3 + 2] = restHips.z + z * H * hs;
  }
  tracks.push(new THREE.VectorKeyframeTrack('hips.position', times, hip));
  // finger grips, kept bones and the root (yaw) come from the hand-authored clip
  for (const t of hand.tracks) {
    const bone = t.name.split('.').slice(0, -1).join('.');
    const isFinger = bone.startsWith('fingers') || bone.startsWith('thumb');
    if (isFinger || keep.has(bone as BoneName)) tracks.push(stretch(t, hand.duration, dur));
  }
  const clip = new THREE.AnimationClip(hand.name, dur, tracks);
  clip.userData = { impact: use.impact ?? m.impact, loop, mocap: true };
  return clip;
}

/** Re-times a hand-authored track to a new clip length (loops stay seamless). */
function stretch(t: THREE.KeyframeTrack, from: number, to: number) {
  const c = t.clone();
  const k = to / Math.max(1e-3, from);
  for (let i = 0; i < c.times.length; i++) c.times[i] *= k;
  return c;
}
