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
export type ArmMemo = { u: THREE.Quaternion; f: THREE.Quaternion; p: THREE.Vector3; ok: boolean };
export function solveTwoBone(upper: THREE.Object3D, lower: THREE.Object3D, end: THREE.Object3D, target: THREE.Vector3, pole: THREE.Vector3, weight: number, memo?: ArmMemo) {
  if (weight <= 0.001) return;
  const t0 = upper.quaternion.clone();
  const s0 = lower.quaternion.clone();
  if (memo?.ok) {
    // swing from last frame's solved arm, not from the clip: every step is then a small rotation and the
    // twist can't flip (the clip's arm and the drawn arm can point almost opposite ways, where the
    // shortest-arc swing has no stable axis)
    upper.quaternion.copy(memo.u);
    lower.quaternion.copy(memo.f);
    upper.updateMatrixWorld(true);
  }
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
  if (memo) {
    // when the pole nearly lines up with shoulder→hand its projection is noise: lean on last frame's elbow
    const pl = _p.length() / Math.max(1e-6, pole.length());
    const trust = THREE.MathUtils.smoothstep(pl, 0.08, 0.45);
    if (memo.ok && trust < 1) {
      _d.copy(memo.p).addScaledVector(_u, -memo.p.dot(_u));
      if (_d.lengthSq() > 1e-8) _p.normalize().multiplyScalar(trust).addScaledVector(_d.normalize(), 1 - trust);
    }
  }
  if (_p.lengthSq() < 1e-8) _p.subVectors(_b, _a).addScaledVector(_u, -_d.subVectors(_b, _a).dot(_u));
  _p.normalize();
  if (memo) memo.p.copy(_p);
  _bn.copy(_a).addScaledVector(_u, cosA * l1).addScaledVector(_p, sinA * l1);
  _q.setFromUnitVectors(_d.subVectors(_b, _a).normalize(), _c.subVectors(_bn, _a).normalize());
  rotateWorld(upper, _q);
  // with a memo the solve always runs at full strength (callers blend the *targets* toward the clip);
  // only the roll about each bone's own axis is pulled back toward the clip's as the layer fades
  if (memo && weight < 0.999) {
    upper.quaternion.copy(untwist(t0, upper.quaternion, lower.position, 1 - weight));
    upper.updateMatrixWorld(true);
  }
  lower.getWorldPosition(_b);
  end.getWorldPosition(_c);
  const tgt = _p.copy(_a).addScaledVector(_u, d);
  _q.setFromUnitVectors(_d.subVectors(_c, _b).normalize(), tgt.sub(_b).normalize());
  rotateWorld(lower, _q);
  if (memo && weight < 0.999) {
    lower.quaternion.copy(untwist(s0, lower.quaternion, end.position, 1 - weight));
    lower.updateMatrixWorld(true);
  }
  if (memo) {
    memo.u.copy(upper.quaternion);
    memo.f.copy(lower.quaternion);
    memo.ok = true;
    return;
  }
  if (weight < 0.999) {
    upper.quaternion.copy(t0.slerp(upper.quaternion, weight));
    lower.quaternion.copy(s0.slerp(lower.quaternion, weight));
    upper.updateMatrixWorld(true);
  }
}

/** `q` with fraction k of its roll about the bone axis (relative to `ref`) removed (swing-twist split). */
function untwist(ref: THREE.Quaternion, q: THREE.Quaternion, childPos: THREE.Vector3, k: number) {
  const ax = childPos.clone().normalize();
  const rel = ref.clone().invert().multiply(q);
  const proj = ax.multiplyScalar(rel.x * ax.x + rel.y * ax.y + rel.z * ax.z);
  const tw = new THREE.Quaternion(proj.x, proj.y, proj.z, rel.w);
  if (tw.lengthSq() < 1e-10) return q.clone();
  tw.normalize();
  const swing = rel.clone().multiply(tw.clone().invert());
  // the split is unstable when the swing nears half a turn: correct less there
  const sa = 2 * Math.acos(Math.min(1, Math.abs(swing.w)));
  k *= 1 - THREE.MathUtils.smoothstep(sa, 1.7, 2.5);
  const keep = new THREE.Quaternion().slerp(tw, 1 - k); // identity → twist
  return ref.clone().multiply(swing).multiply(keep);
}

/**
 * Blend a hand target from `a` to `b` on an arc around the shoulder (direction slerp, distance lerp):
 * a straight-line blend from the cheek down to the hip swept past the shoulder joint and whipped the arm.
 */
function arcLerp(shoulder: THREE.Vector3, a: THREE.Vector3, b: THREE.Vector3, t: number) {
  const da = a.clone().sub(shoulder);
  const db = b.clone().sub(shoulder);
  const la = da.length(), lb = db.length();
  if (la < 1e-5 || lb < 1e-5) return a.clone().lerp(b, t);
  const q = new THREE.Quaternion().setFromUnitVectors(da.divideScalar(la), db.clone().divideScalar(lb));
  const dir = da.applyQuaternion(new THREE.Quaternion().slerp(q, t));
  return shoulder.clone().addScaledVector(dir, la + (lb - la) * t);
}

/** Ease `v` toward `to` (fraction k) without moving faster than `maxStep` this frame. */
function follow(v: THREE.Vector3, to: THREE.Vector3, k: number, maxStep: number) {
  const step = to.clone().sub(v).multiplyScalar(k);
  const l = step.length();
  if (l > maxStep) step.multiplyScalar(maxStep / l);
  v.add(step);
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
  private lastP = 1;
  private poleOk = false;
  private strPoleS = new THREE.Vector3();
  private memoL: ArmMemo = { u: new THREE.Quaternion(), f: new THREE.Quaternion(), p: new THREE.Vector3(), ok: false };
  private memoR: ArmMemo = { u: new THREE.Quaternion(), f: new THREE.Quaternion(), p: new THREE.Vector3(), ok: false };
  // last frame's solved arm rotations: no arm bone may turn faster than a real arm can (~14 rad/s), so a
  // solve that still finds the elbow on the other side (as the shot hands back to the clip) sweeps
  // there over a few frames instead of flipping in one
  private lim = new Map<THREE.Bone, THREE.Quaternion>();
  private limit(bone: THREE.Bone, dt: number) {
    const prev = this.lim.get(bone);
    if (!prev) {
      this.lim.set(bone, bone.quaternion.clone());
      return;
    }
    const a = prev.angleTo(bone.quaternion);
    const max = 14 * Math.max(dt, 1 / 120);
    if (a > max) bone.quaternion.copy(prev.slerp(bone.quaternion, max / a));
    prev.copy(bone.quaternion);
  }
  private lastT = new THREE.Vector3();
  private smoothed = false;
  private bowS = new THREE.Vector3();
  private nockS = new THREE.Vector3();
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

  /** Unit direction from the shoulder-hand line out to the elbow, as the animation has it. */
  private elbowDir(side: 'L' | 'R') {
    const b = this.bones;
    const a = b['upperArm.' + side].getWorldPosition(new THREE.Vector3());
    const e = b['foreArm.' + side].getWorldPosition(new THREE.Vector3());
    const h = b['hand.' + side].getWorldPosition(new THREE.Vector3());
    const len = a.distanceTo(e) + e.distanceTo(h);
    const u = h.sub(a).normalize();
    const d = e.sub(a);
    d.addScaledVector(u, -d.dot(u));
    // unnormalised: a nearly straight arm's elbow offset is tiny and its direction is noise, so it
    // only counts in proportion to how bent the arm is (full say at an offset of 12% of the arm)
    d.divideScalar(Math.max(1e-6, len * 0.12));
    if (d.length() > 1) d.normalize();
    return d;
  }

  /** Arms, hands and arrow, after the body (and its world matrices) is final. */
  update(active: boolean, p: number, impact: number, target: THREE.Vector3 | null, scale: number, dt = 1 / 60) {
    const b = this.bones;
    const i = impact;
    // phases: raise and nock → draw → hold/aim → release → follow-through, then the arms ease down over
    // ~0.3 s of real time after the clip (squeezing the recovery into the clip's last frames flipped the arm)
    if (active) {
      this.lastP = p;
      if (target) this.lastT.copy(target);
    } else {
      p = this.lastP;
      if (target) target = this.lastT; // keep aiming where the shot went while the arms come down
    }
    const raise = sstep(0, i * 0.5, p);
    // after the release the arms start coming down inside the clip (holding the follow-through until the
    // clip ended froze her for ~0.6 s on long shots like Thunderhead)
    const settle = 0.7 * sstep(i + (1 - i) * 0.3, 1, p);
    const raw = active ? raise * (1 - settle) : 0;
    this.shape = raw >= this.shape ? raw : Math.max(raw, this.shape - dt / 0.36);
    const w = this.w * sstep(0, 1, this.shape);
    if (w < 0.002 || !target) {
      this.arrow.visible = false;
      this.smoothed = false;
      this.poleOk = false;
      this.memoL.ok = this.memoR.ok = false;
      this.lim.clear();
      return;
    }
    const draw = sstep(i * 0.25, i * 0.82, p);
    const released = p >= i;
    const after = released ? sstep(i, Math.min(1, i + 0.07), p) : 0;
    this.root.updateMatrixWorld(true);
    // where the animation alone puts each hand and elbow: the IK targets blend toward these as the shot
    // fades, so the arms meet the clip in position space (blending rotations ~180° apart flipped the arm)
    const animHandL = b['hand.L'].getWorldPosition(new THREE.Vector3());
    const animHandR = b['hand.R'].getWorldPosition(new THREE.Vector3());
    const animPoleL = this.elbowDir('L');
    const animPoleR = this.elbowDir('R');
    const sw = w; // targets carry the blend; this only sets how much of the clip's arm roll is kept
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
    // smoothed hand targets: back-to-back shots and the release snap stay continuous
    const ks = 1 - Math.exp(-dt * 14);
    if (!this.smoothed) this.bowS.copy(this.bowHand);
    else follow(this.bowS, this.bowHand, ks, 3.2 * (scale / 2) * dt);
    const bowT = arcLerp(sL, animHandL, this.bowS, w);
    const back = this.aim.clone().multiplyScalar(-0.25).addScaledVector(UP, -0.1);
    bowPole.normalize().multiplyScalar(w).addScaledVector(animPoleL, 1 - w).addScaledVector(back, 1 - w);
    solveTwoBone(b['upperArm.L'], b['foreArm.L'], b['hand.L'], bowT, bowPole, sw, this.memoL);
    this.limit(b['upperArm.L'], dt);
    this.limit(b['foreArm.L'], dt);
    b['upperArm.L'].updateMatrixWorld(true);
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
    // release: the string hand flies back and out past the cheek. Moving it straight back folded the arm
    // onto the shoulder and the elbow IK flipped (a 2 rad forearm pop in one frame), so it goes out more
    // than back, over a few frames
    if (released) {
      const rel = sstep(i, Math.min(1, i + 0.16), p);
      this.nock.addScaledVector(this.aim, -L * 0.1 * rel).addScaledVector(side, -L * 0.22 * rel).addScaledVector(UP, L * 0.04 * rel);
    }
    const strPole = new THREE.Vector3().copy(this.aim).multiplyScalar(-1).addScaledVector(side, -0.6).addScaledVector(UP, 0.25 + 0.35 * draw);
    if (!this.smoothed) this.nockS.copy(this.nock);
    else follow(this.nockS, this.nock, ks, 3.2 * (scale / 2) * dt);
    this.smoothed = true;
    const strT = arcLerp(b['upperArm.R'].getWorldPosition(new THREE.Vector3()), animHandR, this.nockS, w);
    // the elbow lift follows the draw, which restarts at 0 on every shot: smooth it like the targets
    if (!this.poleOk) this.strPoleS.copy(strPole.normalize());
    else this.strPoleS.lerp(strPole.normalize(), ks);
    this.poleOk = true;
    strPole.copy(this.strPoleS).normalize().multiplyScalar(w).addScaledVector(animPoleR, 1 - w).addScaledVector(back, 1 - w);
    solveTwoBone(b['upperArm.R'], b['foreArm.R'], b['hand.R'], strT, strPole, sw, this.memoR);
    this.limit(b['upperArm.R'], dt);
    this.limit(b['foreArm.R'], dt);
    b['upperArm.R'].updateMatrixWorld(true);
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
