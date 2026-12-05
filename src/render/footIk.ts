import * as THREE from 'three';

/**
 * Two-bone leg IK with foot planting.
 *
 * After the animation mixer and the procedural layers have posed the skeleton, each leg is
 * re-solved so that a planted foot stays fixed on the ground in world space while the hips
 * move above it (weight shifts, crouches, lunges, knockback). A foot that the clip lifts
 * (a step, a kick, a run stride) is released and follows the animation, and is re-planted
 * where it lands. Everything is in world space, so it works with any model scale.
 */

const _A = new THREE.Vector3();
const _B = new THREE.Vector3();
const _C = new THREE.Vector3();
const _T = new THREE.Vector3();
const _u = new THREE.Vector3();
const _v = new THREE.Vector3();
const _Bp = new THREE.Vector3();
const _d1 = new THREE.Vector3();
const _d2 = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _wq = new THREE.Quaternion();
const _pq = new THREE.Quaternion();
const _orig = new THREE.Quaternion();

function rotateWorld(bone: THREE.Object3D, q: THREE.Quaternion) {
  bone.getWorldQuaternion(_wq);
  _wq.premultiply(q);
  bone.parent!.getWorldQuaternion(_pq);
  bone.quaternion.copy(_pq.invert().multiply(_wq));
  bone.updateMatrixWorld(true);
}

export interface LegState {
  thigh: THREE.Bone;
  shin: THREE.Bone;
  foot: THREE.Bone;
  /** ankle height above the ground in the rest pose (world units) */
  ankleH: number;
  len: number;
  planted: boolean;
  lock: THREE.Vector3;
  w: number;
  /** facing when the foot was planted (turning far from it triggers a re-step) */
  plantYaw: number;
  /** an in-progress corrective step: lifts off the old lock and sets down under the hip */
  step: { from: THREE.Vector3; t: number } | null;
}

export class FootIK {
  legs: LegState[] = [];
  weight = 1;
  private pole = new THREE.Vector3();

  constructor(bones: Record<string, THREE.Bone>, group: THREE.Object3D) {
    group.updateMatrixWorld(true);
    const gy = group.getWorldPosition(new THREE.Vector3()).y;
    for (const s of ['L', 'R']) {
      const thigh = bones[`thigh.${s}`];
      const shin = bones[`shin.${s}`];
      const foot = bones[`foot.${s}`];
      if (!thigh || !shin || !foot) continue;
      const a = thigh.getWorldPosition(new THREE.Vector3());
      const b = shin.getWorldPosition(new THREE.Vector3());
      const c = foot.getWorldPosition(new THREE.Vector3());
      this.legs.push({ thigh, shin, foot, ankleH: Math.max(0, c.y - gy), len: a.distanceTo(b) + b.distanceTo(c), planted: false, lock: new THREE.Vector3(), w: 0, plantYaw: 0, step: null });
    }
  }

  /**
   * @param groundY world height of the floor under the hero
   * @param yaw     character facing (knees bend this way; planted feet lie flat along it)
   * @param free    true while travelling: feet follow the animation (only ground-clamped)
   */
  update(dt: number, groundY: number, yaw: number, free: boolean, height: number) {
    if (this.weight <= 0.001) {
      for (const l of this.legs) {
        l.planted = false;
        l.w = 0;
      }
      return;
    }
    const fwd = _v.set(Math.sin(yaw), 0, Math.cos(yaw)).clone();
    const flat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
    const k = 1 - Math.exp(-dt * 16);
    for (let i = 0; i < this.legs.length; i++) {
      const l = this.legs[i];
      const ground = groundY + l.ankleH;
      l.foot.getWorldPosition(_C);
      const h = _C.y - ground;
      const other = this.legs[1 - i];
      if (l.step) {
        // corrective step in flight: arc from the old lock to where the animation wants the foot
        l.step.t += dt / 0.2;
        const st = Math.min(1, l.step.t);
        const e = st * st * (3 - 2 * st);
        l.lock.copy(l.step.from).lerp(_B.set(_C.x, ground, _C.z), e);
        l.thigh.getWorldPosition(_A);
        const legLen = _A.y - ground + l.ankleH; // ≈ standing leg length in world units
        l.lock.y = ground + Math.sin(Math.PI * st) * Math.min(height * 0.06, Math.max(0, legLen) * 0.12);
        if (st >= 1) {
          l.step = null;
          l.lock.y = ground;
          l.plantYaw = yaw;
        }
      } else if (l.planted) {
        const drift = Math.hypot(_C.x - l.lock.x, _C.z - l.lock.z);
        let dy = yaw - l.plantYaw;
        dy = Math.abs(Math.atan2(Math.sin(dy), Math.cos(dy)));
        if (free || h > height * 0.08 || drift > l.len * 0.75) l.planted = false;
        else if ((dy > 0.55 || drift > l.len * 0.3) && other && !other.step && other.w > 0.8) {
          // turned or got shoved too far from the planted foot: take a small step
          l.step = { from: l.lock.clone(), t: 0 };
        }
      } else if (!free && h < height * 0.05) {
        l.planted = true;
        l.lock.set(_C.x, ground, _C.z);
        l.plantYaw = yaw;
      }
      if (free) l.step = null;
      l.w += ((l.planted ? 1 : 0) - l.w) * k;
      // target: the animated ankle, never below the floor, pulled to the lock while planted
      _T.copy(_C);
      if (_T.y < ground) _T.y = ground;
      if (l.w > 0.001) _T.lerp(l.lock, l.w);
      // knees track forward and a little outward over the toes (never knock-kneed)
      const out = i === 0 ? 1 : -1;
      // (+up: when a raised foot comes forward to hip height the forward pole lines up with the
      // hip→ankle line and the knee flipped; the up part only matters then, it projects away when standing)
      this.pole.set(fwd.x + Math.cos(yaw) * 0.35 * out, 0.5, fwd.z - Math.sin(yaw) * 0.35 * out);
      this.solve(l, _T, this.pole, this.weight);
      // planted feet lie flat on the floor
      const fw = l.w * this.weight;
      if (fw > 0.001) {
        l.foot.getWorldQuaternion(_orig);
        _q.copy(_orig).slerp(flat, fw);
        l.shin.getWorldQuaternion(_pq);
        l.foot.quaternion.copy(_pq.invert().multiply(_q));
        l.foot.updateMatrixWorld(true);
      }
    }
  }

  private solve(l: LegState, target: THREE.Vector3, pole: THREE.Vector3, weight: number) {
    l.thigh.getWorldPosition(_A);
    l.shin.getWorldPosition(_B);
    l.foot.getWorldPosition(_C);
    const l1 = _A.distanceTo(_B);
    const l2 = _B.distanceTo(_C);
    _u.subVectors(target, _A);
    let d = _u.length();
    if (d < 1e-5) return;
    _u.divideScalar(d);
    d = THREE.MathUtils.clamp(d, Math.abs(l1 - l2) + 1e-4, (l1 + l2) * 0.9995);
    const cosA = THREE.MathUtils.clamp((l1 * l1 + d * d - l2 * l2) / (2 * l1 * d), -1, 1);
    const sinA = Math.sqrt(1 - cosA * cosA);
    // knee direction: toward the pole (character forward), perpendicular to the hip→ankle line
    _d1.copy(pole).addScaledVector(_u, -pole.dot(_u));
    if (_d1.lengthSq() < 1e-6) _d1.subVectors(_B, _A).addScaledVector(_u, -_d1.dot(_u));
    _d1.normalize();
    _Bp.copy(_A).addScaledVector(_u, cosA * l1).addScaledVector(_d1, sinA * l1);
    const t0 = l.thigh.quaternion.clone();
    const s0 = l.shin.quaternion.clone();
    // thigh: swing the knee onto its solved position
    _q.setFromUnitVectors(_d2.subVectors(_B, _A).normalize(), _d1.subVectors(_Bp, _A).normalize());
    rotateWorld(l.thigh, _q);
    // shin: point the ankle at the (reach-clamped) target
    l.shin.getWorldPosition(_B);
    l.foot.getWorldPosition(_C);
    const tgt = _d1.copy(_A).addScaledVector(_u, d);
    _q.setFromUnitVectors(_d2.subVectors(_C, _B).normalize(), tgt.sub(_B).normalize());
    rotateWorld(l.shin, _q);
    if (weight < 0.999) {
      l.thigh.quaternion.copy(t0.slerp(l.thigh.quaternion, weight));
      l.shin.quaternion.copy(s0.slerp(l.shin.quaternion, weight));
      l.thigh.updateMatrixWorld(true);
    }
  }
}
