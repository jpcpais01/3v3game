import * as THREE from 'three';
import { solveTwoBone, type ArmMemo } from './archery';

/**
 * Procedural spell cast for the free (non-staff) hand, layered over the body clip.
 *
 * Built on the hand-keyed cast test João liked: the body GATHERS (hand sweeps open and up,
 * chest opens), COILS (hand pulls back to the hip, torso winds away from the target and
 * sinks), then RELEASES (torso unwinds through, the arm shoots out at the target with the
 * palm leading) and RECOILS (a beat held out, then the arm settles). The arm is solved with
 * two-bone IK in world space toward keyed targets in the hero's own frame, so it always
 * releases at the real target, and the torso twist/bend is added on top of the clip.
 */

const sstep = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _c = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _wq = new THREE.Quaternion();
const _pq = new THREE.Quaternion();
const UP = new THREE.Vector3(0, 1, 0);

function rotWorld(bone: THREE.Object3D, axis: THREE.Vector3, ang: number) {
  if (Math.abs(ang) < 1e-5) return;
  _q.setFromAxisAngle(axis, ang);
  bone.getWorldQuaternion(_wq);
  _wq.premultiply(_q);
  bone.parent!.getWorldQuaternion(_pq);
  bone.quaternion.copy(_pq.invert().multiply(_wq));
  bone.updateMatrixWorld(true);
}

/** [time as a fraction of the wind-up (1 = release), left, up, forward, reach] in the hero's frame, from the shoulder */
type Key = [number, number, number, number, number];
const HAND: Key[] = [
  [0.0, 0.25, -0.95, 0.15, 0.95],
  [0.42, 0.8, 0.5, 0.3, 0.97], // gather: open out and up
  [0.52, 0.75, 0.55, 0.35, 0.97],
  [0.8, 0.25, -0.45, -0.2, 0.62], // coil: pulled back to the hip, cupped
  [0.93, 0.22, -0.42, -0.25, 0.58],
];
/** torso: [u, yaw (+ winds the free shoulder back), bend (+ forward), sink] */
const BODY: [number, number, number, number][] = [
  [0.0, 0, 0, 0],
  [0.45, -0.06, -0.12, -0.2],
  [0.8, 0.34, 0.14, 1],
  [0.93, 0.38, 0.16, 1],
  [1.0, -0.16, 0.08, 0.6],
  [1.25, -0.24, 0.12, 0.7],
];

export class CastLayer {
  private t0 = -1;
  private ti = 0.45;
  private memo: ArmMemo = { u: new THREE.Quaternion(), f: new THREE.Quaternion(), p: new THREE.Vector3(), ok: false };
  private hand = new THREE.Vector3();
  private dir = new THREE.Vector3();
  private aim = new THREE.Vector3();
  private lastAim = new THREE.Vector3(0, 0, 1);
  /** pelvis sink, read by the hero after update (fraction of height) */
  sink = 0;
  /** 0..1 how much the layer shows this frame */
  w = 0;

  constructor(
    private bones: Record<string, THREE.Bone>,
    private side: 'L' | 'R' = 'L',
  ) {}

  start(now: number, impactIn: number) {
    this.t0 = now;
    // the wind-up needs room to read; very short casts compress, long ones keep a natural pace
    this.ti = THREE.MathUtils.clamp(impactIn, 0.32, 1.1);
  }
  stop() {
    this.t0 = -1;
  }
  get active() {
    return this.t0 >= 0;
  }

  /** before the body's final transform: torso wind-up (returns nothing; sets `sink`) */
  body(now: number, yaw: number) {
    this.sink = 0;
    this.w = 0;
    if (this.t0 < 0) return;
    const t = now - this.t0;
    const ti = this.ti;
    const end = ti + 0.62;
    if (t > end) {
      this.t0 = -1;
      this.memo.ok = false;
      return;
    }
    this.w = sstep(0, Math.min(0.14, ti * 0.35), t) * (1 - sstep(ti + 0.3, end, t));
    const u = this.warp(t);
    const k = this.body0(u);
    const sgn = this.side === 'L' ? 1 : -1;
    const sp = this.bones['spine'];
    const ch = this.bones['chest'];
    const hd = this.bones['head'];
    if (!sp || !ch) return;
    const left = _a.set(Math.cos(yaw), 0, -Math.sin(yaw));
    const yawA = k[0] * sgn * this.w;
    const bend = k[1] * this.w;
    rotWorld(sp, UP, yawA * 0.55);
    rotWorld(ch, UP, yawA * 0.45);
    rotWorld(sp, left, bend * 0.5);
    rotWorld(ch, left, bend * 0.5);
    // the eyes stay on the target while the body winds
    if (hd) rotWorld(hd, UP, -yawA * 0.8);
    this.sink = k[2] * this.w;
  }

  /**
   * Key time for clock time t. The keys put the coil at 0.93 and the release at 1, but the thrust
   * between them must take ~0.13 s of real time whatever the cast's length (squeezed into 1-2 frames
   * the arm whipped 2.6 rad in a frame), so the wind-up is warped to end that much before the release.
   */
  private warp(t: number) {
    const ti = this.ti;
    const th = 0.09; // thrust starts this long before the release...
    const tf = 0.06; // ...and lands this long after it
    const hold = ti - th;
    if (t < hold) return (t / hold) * 0.93;
    if (t < ti + tf) return 0.93 + 0.07 * ((t - hold) / (th + tf));
    return 1 + (t - ti - tf) / ti;
  }

  private body0(u: number): [number, number, number] {
    const K = BODY;
    if (u <= K[0][0]) return [K[0][1], K[0][2], K[0][3]];
    for (let i = 1; i < K.length; i++) {
      if (u <= K[i][0]) {
        // the unwind into the release is fast and lands hard; the rest eases
        const f = (u - K[i - 1][0]) / (K[i][0] - K[i - 1][0]);
        const e = K[i][0] === 1.0 ? 1 - (1 - f) * (1 - f) * (1 - f) : f * f * (3 - 2 * f);
        return [K[i - 1][1] + (K[i][1] - K[i - 1][1]) * e, K[i - 1][2] + (K[i][2] - K[i - 1][2]) * e, K[i - 1][3] + (K[i][3] - K[i - 1][3]) * e];
      }
    }
    const l = K[K.length - 1];
    return [l[1], l[2], l[3]];
  }

  /** after the body's final transform: the casting arm */
  arm(now: number, yaw: number, target: THREE.Vector3 | null) {
    if (this.w < 0.002) {
      this.memo.ok = false;
      return;
    }
    const s = this.side;
    const up = this.bones['upperArm.' + s];
    const fo = this.bones['foreArm.' + s];
    const ha = this.bones['hand.' + s];
    if (!up || !fo || !ha) return;
    const sgn = s === 'L' ? 1 : -1;
    const t = now - this.t0;
    const u = this.warp(t);
    up.getWorldPosition(_a);
    fo.getWorldPosition(_b);
    ha.getWorldPosition(_c);
    const L = _a.distanceTo(_b) + _b.distanceTo(_c);
    const animHand = _c.clone();
    const fwd = new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw));
    const left = new THREE.Vector3(Math.cos(yaw), 0, -Math.sin(yaw)).multiplyScalar(sgn);
    // release direction: from the shoulder at the target (a little high: the orb arcs)
    if (target) {
      this.aim.subVectors(target, _a);
      this.aim.y += this.aim.length() * 0.08;
      this.aim.normalize();
      this.aim.y = THREE.MathUtils.clamp(this.aim.y, -0.3, 0.6);
      this.aim.normalize();
      this.lastAim.copy(this.aim);
    } else this.aim.copy(this.lastAim);
    let reach: number;
    const toDir = (k: Key, out: THREE.Vector3) => out.set(0, 0, 0).addScaledVector(left, k[1]).addScaledVector(UP, k[2]).addScaledVector(fwd, k[3]).normalize();
    if (u < HAND[HAND.length - 1][0]) {
      let i = 1;
      while (i < HAND.length - 1 && u > HAND[i][0]) i++;
      const A = HAND[i - 1];
      const B = HAND[i];
      const f = sstep(A[0], B[0], u);
      // directions are blended around the shoulder (an arc), never through the body
      this.dir.copy(toDir(A, new THREE.Vector3())).lerp(toDir(B, new THREE.Vector3()), f).normalize();
      reach = A[4] + (B[4] - A[4]) * f;
    } else {
      const C = HAND[HAND.length - 1];
      // the thrust: from the coil out along the aim, fast in and settling
      const f = Math.min(1, Math.max(0, (u - C[0]) / (1.0 - C[0])));
      const e = 1 - (1 - f) * (1 - f);
      // recoil: the arm gives a little after the release, then rests out
      const rec = sstep(this.ti, this.ti + 0.1, t) * (1 - sstep(this.ti + 0.1, this.ti + 0.3, t));
      this.dir.copy(toDir(C, new THREE.Vector3())).lerp(this.aim, e).normalize();
      this.dir.addScaledVector(UP, 0.08 * rec).normalize();
      reach = C[4] + (1.0 - C[4]) * e - 0.05 * rec;
    }
    this.hand.copy(_a).addScaledVector(this.dir, L * reach);
    // blend toward the clip's own hand in position space as the layer fades in/out
    const goal = animHand.lerp(this.hand, this.w);
    // elbow: hangs down while the hand is out front or up, points back behind the hip in the coil
    // (a down pole there lies along the shoulder→hand line and the forearm flipped)
    const coil = sstep(0.55, 0.78, u) * (1 - sstep(0.93, 1.0, u));
    const pole = new THREE.Vector3()
      .addScaledVector(UP, -0.85 + 0.65 * coil)
      .addScaledVector(left, 0.45 - 0.1 * coil)
      .addScaledVector(fwd, -0.2 - 0.8 * coil);
    solveTwoBone(up, fo, ha, goal, pole, this.w, this.memo);
    // palm leads the thrust: bend the wrist back a little at the release
    const flick = sstep(0.93, 1.02, u) * (1 - sstep(this.ti + 0.25, this.ti + 0.6, t)) * this.w;
    if (flick > 0.002) rotWorld(ha, new THREE.Vector3().crossVectors(this.dir, UP).normalize(), -0.5 * flick * sgn);
  }
}
