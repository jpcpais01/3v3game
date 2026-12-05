// Authoring helpers shared by the hero clip sets.
import * as THREE from 'three';

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const DEG = 180 / Math.PI;

/** Repeats periodic keys [t, v, ease?] (0 <= t <= P) over n periods. The last key should equal the first. */
export function rep(keys, P, n = 4) {
  const out = [];
  for (let k = 0; k < n; k++) for (const [t, v, e] of keys) {
    if (k > 0 && t === 0) continue;
    out.push(e ? [t + k * P, v, e] : [t + k * P, v]);
  }
  return out;
}

/**
 * Arm IK channel values (chest frame, degrees) from an upper-arm and a forearm direction.
 * Directions are [x, y, z] in the chest frame (+x = character's left, +y up, +z forward).
 */
export function armPose(D, upper, fore) {
  const u = V(...upper).normalize(), f = V(...fore).normalize();
  const t = u.clone().multiplyScalar(D.upper).add(f.clone().multiplyScalar(D.fore));
  const len = t.length(), n = t.clone().normalize();
  const p = u.clone().sub(n.clone().multiplyScalar(u.dot(n))).normalize();
  return {
    az: Math.atan2(t.x, t.z) * DEG, el: Math.asin(n.y) * DEG, reach: len / (D.upper + D.fore),
    poleAz: Math.atan2(p.x, p.z) * DEG, poleEl: Math.asin(THREE.MathUtils.clamp(p.y, -1, 1)) * DEG,
  };
}

/** Writes an armPose into channel keys for side s at time t: pushes into ch[az+s] etc. */
export function keyArm(ch, s, t, pose, ease) {
  for (const [k, v] of [['az', pose.az], ['el', pose.el], ['reach', pose.reach], ['poleAz', pose.poleAz], ['poleEl', pose.poleEl]]) {
    const name = k + s;
    (ch[name] ??= []).push(ease ? [t, v, ease] : [t, v]);
  }
}

/**
 * A shield fixed to a forearm, described like the game's manifest: in the hero's stance the forearm's
 * world axes are `stance` (columns x, y, z) and the shield's face points along `face` with its long axis
 * along `dir`. Returns the shield face in the forearm's own frame (what the rig twists toward the keyed face).
 */
export function shieldOn(stance, dir, face) {
  const m = new THREE.Matrix4().makeBasis(V(...stance.x), V(...stance.y), V(...stance.z));
  const y = V(...dir).normalize();
  const x = y.clone().cross(V(...face)).normalize();
  const z = x.clone().cross(y).normalize();
  const inv = m.clone().transpose();
  return { zL: z.applyMatrix4(inv).normalize(), yL: y.applyMatrix4(inv).normalize() };
}

/** Sorts channel keys by time; a later key at the same time wins. */
export function sortCh(ch) {
  for (const k of Object.keys(ch)) {
    const m = new Map();
    for (const key of ch[k]) m.set(Math.round(key[0] * 1000), key);
    ch[k] = [...m.values()].sort((a, b) => a[0] - b[0]);
  }
  return ch;
}

/**
 * Guard helpers for a hero. G holds scalar channel values; G.arms = { L?: armPose, R?: armPose }.
 * shot(E, fill) builds the channels of a one-shot that starts and ends in the guard.
 */
export function guardKit(G) {
  const scalars = Object.keys(G).filter((k) => typeof G[k] === 'number');
  const guardCh = (ch, t) => {
    for (const k of scalars) (ch[k] ??= []).push([t, G[k]]);
    for (const [s, pose] of Object.entries(G.arms || {})) keyArm(ch, s, t, pose);
  };
  const shot = (E, fill) => {
    const ch = {};
    guardCh(ch, 0);
    guardCh(ch, E);
    const add = (k, ...keys) => (ch[k] ??= []).push(...keys);
    const arm = (side, t, pose) => keyArm(ch, side, t, pose);
    fill(add, arm);
    return sortCh(ch);
  };
  return { guardCh, shot };
}
