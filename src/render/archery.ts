import * as THREE from 'three';

/**
 * Procedural archery for Lyra, layered on top of her body clip.
 *
 * A real shot reads from its silhouette: the archer turns side-on, the bow arm points
 * straight at the target with the bow upright, the string hand draws back along the arrow
 * line to the cheek with the elbow high behind, holds for a beat, releases (the string hand
 * flies back and opens), then recovers. Hand-keyed Euler poses never lined up with the
 * real target, so the arms are solved in world space every frame with two-bone IK toward
 * the actual foe, and a nocked arrow is drawn between the hands.
 */

const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _c = new THREE.Vector3();
const _u = new THREE.Vector3();
const _p = new THREE.Vector3();
const _d = new THREE.Vector3();
const _bn = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _wq = new THREE.Quaternion();
const _pq = new THREE.Quaternion();
const _m = new THREE.Matrix4();
const UP = new THREE.Vector3(0, 1, 0);

function rotateWorld(bone: THREE.Object3D, q: THREE.Quaternion) {
  bone.getWorldQuaternion(_wq);
  _wq.premultiply(q);
  bone.parent!.getWorldQuaternion(_pq);
  bone.quaternion.copy(_pq.invert().multiply(_wq));
  bone.updateMatrixWorld(true);
}

function setWorldQuat(bone: THREE.Object3D, wq: THREE.Quaternion, w: number) {
  bone.parent!.getWorldQuaternion(_pq);
  const local = _pq.invert().multiply(wq);
  bone.quaternion.slerp(local, w);
  bone.updateMatrixWorld(true);
}

/** Two-bone IK in world space: the end of `lower` reaches `target`, the middle joint bends toward `pole`. */
export function solveTwoBone(upper: THREE.Object3D, lower: THREE.Object3D, end: THREE.Object3D, target: THREE.Vector3, pole: THREE.Vector3, weight: number) {
  if (weight <= 0.001) return;
  const t0 = upper.quaternion.clone();
  const s0 = lower.quaternion.clone();
  upper.getWorldPosition(_a);
  lower.getWorldPosition(_b);
  end.getWorldPosition(_c);
  const l1 = _a.distanceTo(_b);
  const l2 = _b.distanceTo(_c);
  _u.subVectors(target, _a);
  let d = _u.length();
  if (d < 1e-5) return;
  _u.divideScalar(d);
  d = THREE.MathUtils.clamp(d, Math.abs(l1 - l2) + 1e-4, (l1 + l2) * 0.999);
  const cosA = THREE.MathUtils.clamp((l1 * l1 + d * d - l2 * l2) / (2 * l1 * d), -1, 1);
  const sinA = Math.sqrt(1 - cosA * cosA);
  _p.copy(pole).addScaledVector(_u, -pole.dot(_u));
  if (_p.lengthSq() < 1e-8) _p.subVectors(_b, _a).addScaledVector(_u, -_d.subVectors(_b, _a).dot(_u));
  _p.normalize();
  _bn.copy(_a).addScaledVector(_u, cosA * l1).addScaledVector(_p, sinA * l1);
  _q.setFromUnitVectors(_d.subVectors(_b, _a).normalize(), _c.subVectors(_bn, _a).normalize());
  rotateWorld(upper, _q);
  lower.getWorldPosition(_b);
  end.getWorldPosition(_c);
  const tgt = _p.copy(_a).addScaledVector(_u, d);
  _q.setFromUnitVectors(_d.subVectors(_c, _b).normalize(), tgt.sub(_b).normalize());
  rotateWorld(lower, _q);
  if (weight < 0.999) {
    upper.quaternion.copy(t0.slerp(upper.quaternion, weight));
    lower.quaternion.copy(s0.slerp(lower.quaternion, weight));
    upper.updateMatrixWorld(true);
  }
}

const sstep = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

export class Archery {
  private arrow: THREE.Group;
  /** smoothed layer weight (so interrupted shots blend out instead of snapping) */
  private w = 0;
  private hold = 0;
  private stance = 0;
  private armLen: number;
  private aim = new THREE.Vector3();
  private bowHand = new THREE.Vector3();
  private nock = new THREE.Vector3();

  constructor(
    private bones: Record<string, THREE.Bone>,
    private root: THREE.Object3D,
  ) {
    root.updateMatrixWorld(true);
    const s = bones['upperArm.L'].getWorldPosition(new THREE.Vector3());
    const e = bones['foreArm.L'].getWorldPosition(new THREE.Vector3());
    const h = bones['hand.L'].getWorldPosition(new THREE.Vector3());
    const scale = root.getWorldScale(new THREE.Vector3()).y || 1;
    this.armLen = (s.distanceTo(e) + e.distanceTo(h)) / scale; // in model units (height 1)
    // a plain wooden arrow: shaft, steel head, pale fletching (unit length along +Z)
    this.arrow = new THREE.Group();
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 1, 6), new THREE.MeshStandardMaterial({ color: '#8a6a48', roughness: 0.7 }));
    shaft.rotation.x = Math.PI / 2;
    shaft.position.z = 0.5;
    const head = new THREE.Mesh(new THREE.ConeGeometry(0.016, 0.07, 6), new THREE.MeshStandardMaterial({ color: '#cfe8ff', metalness: 0.8, roughness: 0.25, emissive: '#4fbfff', emissiveIntensity: 0.6 }));
    head.rotation.x = Math.PI / 2;
    head.position.z = 1.02;
    const fl = new THREE.Mesh(new THREE.BoxGeometry(0.002, 0.03, 0.1), new THREE.MeshStandardMaterial({ color: '#e8f4ff', roughness: 0.8 }));
    fl.position.z = 0.07;
    const fl2 = fl.clone();
    fl2.rotation.z = Math.PI / 2;
    this.arrow.add(shaft, head, fl, fl2);
    this.arrow.visible = false;
    this.arrow.traverse((o) => ((o as THREE.Mesh).castShadow = true));
  }

  get object() {
    return this.arrow;
  }

  /**
   * Torso turn, before the head/look layer runs. `p` = progress through the shot clip (0..1),
   * `impact` = release moment (fraction), `active` = a shot clip is playing.
   */
  turn(active: boolean, dt: number, idle = 1) {
    // between quick shots she keeps a relaxed side-on stance instead of squaring up and twisting back
    // every arrow (that back-and-forth read as robotic); the stance fades once she stops shooting or moves
    if (active) this.hold = 1.5;
    else this.hold -= dt;
    const sg = this.hold > 0 ? idle : 0;
    this.stance += (sg - this.stance) * (1 - Math.exp(-dt * (sg > this.stance ? 6 : 2.5)));
    const goal = active || this.stance > 0.01 ? 1 : 0;
    this.w += (goal - this.w) * (1 - Math.exp(-dt * (active ? 9 : 5)));
    if (this.w < 0.002) return;
    // side-on: the left shoulder swings toward the target, the pelvis follows part of the way
    const k = this.w * Math.max(this.shape, 0.75 * this.stance);
    const turnTo = (bone: string, a: number) => {
      const b = this.bones[bone];
      if (!b) return;
      rotateWorld(b, _q.setFromAxisAngle(UP, a * k));
    };
    turnTo('hips', -0.42);
    turnTo('spine', -0.42);
    turnTo('chest', -0.36);
  }

  /** shape of the shot over time, set by update() each frame (0 while idle) */
  private shape = 0;

  /** Arms, hands and arrow, after the body (and its world matrices) is final. */
  update(active: boolean, p: number, impact: number, target: THREE.Vector3 | null, scale: number) {
    const b = this.bones;
    const i = impact;
    // phases: raise and nock → draw → hold/aim → release → follow-through → recover
    const raise = sstep(0, i * 0.35, p);
    const recover = 1 - sstep(Math.min(0.98, i + (1 - i) * 0.45), 1, p);
    this.shape = active ? raise * recover : 0;
    const w = this.w * this.shape;
    if (w < 0.002 || !target) {
      this.arrow.visible = false;
      return;
    }
    const draw = sstep(i * 0.25, i * 0.82, p);
    const released = p >= i;
    const after = released ? sstep(i, Math.min(1, i + 0.07), p) : 0;
    this.root.updateMatrixWorld(true);
    const sL = b['upperArm.L'].getWorldPosition(new THREE.Vector3());
    const headP = b['head'].getWorldPosition(new THREE.Vector3());
    const L = this.armLen * scale;
    // aim line from the bow shoulder to the target's chest (slightly raised: arrows arc)
    this.aim.subVectors(target, sL);
    const dist = this.aim.length();
    this.aim.y += dist * 0.06;
    this.aim.normalize();
    this.aim.y = THREE.MathUtils.clamp(this.aim.y, -0.35, 0.9);
    this.aim.normalize();
    const side = new THREE.Vector3().crossVectors(UP, this.aim).normalize(); // points to the archer's left
    // bow hand: arm almost locked out along the aim line, a touch of follow-through after release
    this.bowHand.copy(sL).addScaledVector(this.aim, L * 0.95 * (0.55 + 0.45 * raise));
    this.bowHand.y -= L * 0.06 * after;
    const bowPole = new THREE.Vector3().copy(UP).multiplyScalar(-1).addScaledVector(side, 0.5);
    solveTwoBone(b['upperArm.L'], b['foreArm.L'], b['hand.L'], this.bowHand, bowPole, w);
    // bow upright: the hand's long axis (+X) along the aim, its thumb axis (+Z) up, canted a little
    {
      const X = this.aim.clone();
      const Z = UP.clone().addScaledVector(side, -0.12);
      Z.addScaledVector(X, -Z.dot(X)).normalize();
      const Y = new THREE.Vector3().crossVectors(Z, X).normalize();
      _m.makeBasis(X, Y, Z);
      setWorldQuat(b['hand.L'], _wq.setFromRotationMatrix(_m), w);
    }
    b['hand.L'].getWorldPosition(this.bowHand);
    // string hand: from the string at the bow, back along the arrow line to the anchor under the cheek
    const anchor = new THREE.Vector3().copy(this.bowHand).addScaledVector(this.aim, -L * 1.12);
    // pull the anchor onto the face line (the arrow passes by the chin), elbow high behind
    anchor.y = THREE.MathUtils.lerp(anchor.y, headP.y - L * 0.22, 0.6);
    anchor.addScaledVector(side, -L * 0.06);
    const nockAt = new THREE.Vector3().copy(this.bowHand).addScaledVector(this.aim, -L * 0.12);
    this.nock.copy(nockAt).lerp(anchor, draw);
    if (released) this.nock.addScaledVector(this.aim, -L * 0.22 * after).addScaledVector(side, -L * 0.12 * after).addScaledVector(UP, L * 0.05 * after);
    const strPole = new THREE.Vector3().copy(this.aim).multiplyScalar(-1).addScaledVector(side, -0.6).addScaledVector(UP, 0.25 + 0.35 * draw);
    solveTwoBone(b['upperArm.R'], b['foreArm.R'], b['hand.R'], this.nock, strPole, w);
    // string fingers open on the release
    const fr = b['fingers.R'];
    if (fr && released) fr.rotation.z *= 1 - 0.75 * after;
    // the nocked arrow, from the string fingers to past the bow
    if (!released && draw > 0.05 && w > 0.5) {
      b['hand.R'].getWorldPosition(_c);
      const tip = _d.copy(this.bowHand).addScaledVector(this.aim, L * 0.25);
      const len = _c.distanceTo(tip);
      this.arrow.visible = true;
      // the arrow lives in the hero's group (translation only), so world offsets apply directly
      const g = this.arrow.parent!;
      this.arrow.position.copy(_c).sub(g.getWorldPosition(_b));
      this.arrow.lookAt(tip);
      this.arrow.scale.set(1.6, 1.6, len);
    } else this.arrow.visible = false;
  }
}
