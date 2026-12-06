/**
 * Hand-keyed clip library (public/anim/keyed.json), authored with the rig in scripts/keyed/
 * on each hero's own proportions and baked straight onto the shared skeleton.
 *
 * Unlike the mocap layer these clips need no cleanup: they were made for these bodies.
 * A hero's clip `name` is replaced when the library has `<heroId>/<name>`. Finger grips (and
 * any bones the hero keeps procedural) still come from the hand-authored clip.
 */
import * as THREE from 'three';
import type { BoneName } from './rig';

interface KeyedClip {
  dur: number;
  impact: number;
  q: Partial<Record<BoneName, number[]>>;
  hip: number[];
  /** loops: ground speed the cycle was authored at, in hip-heights per second */
  speed?: number;
  /** bones the runtime should keep from the hand-authored clip (procedural arms etc.) */
  keep?: BoneName[];
}
interface KeyedLib {
  fps: number;
  clips: Record<string, KeyedClip>;
}

let lib: KeyedLib | null = null;

export async function loadKeyed(url = `${import.meta.env?.BASE_URL ?? '/'}anim/keyed.json`) {
  if (lib) return lib;
  try {
    const r = await fetch(url);
    if (r.ok) lib = (await r.json()) as KeyedLib;
  } catch (e) {
    console.warn('[3v3] keyed animation library unavailable', e);
  }
  return lib;
}

const LOOPS = new Set(['Idle', 'Run', 'Victory', 'Stun']);
/** extra variants a hero may add (cloned from the base clip for its finger grips) */
const EXTRA: Record<string, string> = { Attack3: 'Attack', Attack4: 'Attack', Hit2: 'Hit', Death2: 'Death' };

export function applyKeyed(hero: string, clips: THREE.AnimationClip[], rest: Record<BoneName, THREE.Vector3>): THREE.AnimationClip[] {
  if (!lib) return clips;
  const find = (name: string) => lib!.clips[`${hero}/${name}`];
  const out = clips.map((c) => {
    const k = find(c.name);
    return k ? build(c.name, c, k, lib!.fps, rest) : c;
  });
  // a hand-keyed swing set replaces the whole attack pool (no stray mocap swings left in the rotation)
  if (find('Attack')) {
    const keep = out.filter((c) => !(c.name in EXTRA && c.name.startsWith('Attack') && !find(c.name)));
    out.length = 0;
    out.push(...keep);
  }
  for (const [name, base] of Object.entries(EXTRA)) {
    const k = find(name);
    if (!k) continue;
    const hand = clips.find((c) => c.name === base);
    const i = out.findIndex((c) => c.name === name);
    if (!hand) continue;
    const clip = build(name, hand, k, lib!.fps, rest);
    if (i >= 0) out[i] = clip;
    else out.push(clip);
  }
  return out;
}

function build(name: string, hand: THREE.AnimationClip, k: KeyedClip, fps: number, rest: Record<BoneName, THREE.Vector3>) {
  const n = k.hip.length / 3;
  const loop = LOOPS.has(name);
  const times = new Float32Array(n);
  for (let i = 0; i < n; i++) times[i] = i / fps;
  const keep = new Set<string>(k.keep ?? []);
  const tracks: THREE.KeyframeTrack[] = [];
  for (const [bone, arr] of Object.entries(k.q) as [BoneName, number[]][]) {
    if (keep.has(bone)) continue;
    tracks.push(new THREE.QuaternionKeyframeTrack(`${bone}.quaternion`, times, Float32Array.from(arr)));
  }
  const H = rest.hips.y;
  const hip = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    // loops were baked in place (the sim moves the hero); one-shots keep their lunge
    const x = k.hip[i * 3];
    const z = k.hip[i * 3 + 2];
    hip.set([rest.hips.x + x * H, rest.hips.y + k.hip[i * 3 + 1] * H, rest.hips.z + z * H], i * 3);
  }
  tracks.push(new THREE.VectorKeyframeTrack('hips.position', times, hip));
  // the hand-authored clips turn the whole body with a root yaw: hold it square so none lingers
  tracks.push(new THREE.QuaternionKeyframeTrack('root.quaternion', [0, (n - 1) / fps], [0, 0, 0, 1, 0, 0, 0, 1]));
  const dur = (n - 1) / fps;
  for (const t of hand.tracks) {
    const bone = t.name.split('.').slice(0, -1).join('.');
    if (bone.startsWith('fingers') || bone.startsWith('thumb') || keep.has(bone)) tracks.push(stretch(t, hand.duration, dur));
  }
  const clip = new THREE.AnimationClip(name, dur, tracks);
  clip.userData = { impact: k.impact, loop, keyed: true, speed: k.speed };
  return clip;
}

/** time-scales a track from one clip length to another (loops keep their cycle) */
function stretch(t: THREE.KeyframeTrack, from: number, to: number) {
  const c = t.clone();
  const s = from > 0 ? to / from : 1;
  for (let i = 0; i < c.times.length; i++) c.times[i] *= s;
  return c;
}
