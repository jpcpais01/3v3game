/**
 * Procedural stand-in heroes, built on the shared skeleton.
 * Each hero is ONE SkinnedMesh / one draw call: parts are merged and carry
 * per-vertex colour + material params (metal, rough, emissive).
 * Weapons are authored in the hero's combat-stance pose (where it is easy to
 * reason about "sword points forward") and converted back to bind space.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { HeroId } from '../sim/types';
import { BONE_INDEX, BONES, boneRestPositions, buildClipSpecs, buildSkeleton, defaultLandmarks, type AnimStyle, type BoneName, type Landmarks } from './rig';

type M = [number, number, number]; // metalness, roughness, emissive
const MATTE: M = [0, 0.75, 0];
const CLOTH: M = [0, 0.9, 0];
const SKIN: M = [0, 0.55, 0];
const METAL: M = [0.9, 0.32, 0];
const GOLD: M = [1, 0.25, 0.08];
const GLOW = (e: number): M => [0, 0.4, e];

const V = (x: number, y: number, z = 0) => new THREE.Vector3(x, y, z);

class Builder {
  private parts: THREE.BufferGeometry[] = [];
  private posedToRest: Record<string, THREE.Matrix4> = {};
  posedWorld: Record<string, THREE.Matrix4> = {};

  constructor(public L: Landmarks, style: AnimStyle) {
    // compute stance pose matrices
    const { bones, root } = buildSkeleton(L);
    const rest: Record<string, THREE.Matrix4> = {};
    root.updateMatrixWorld(true);
    for (const n of BONES) rest[n] = bones[n].matrixWorld.clone();
    const idle = buildClipSpecs(style).find((c) => c.name === 'Idle')!;
    const pose = idle.pose(0);
    for (const n of BONES) {
      const r = pose.r[n];
      if (r) bones[n].quaternion.setFromEuler(new THREE.Euler(r[0], r[1], r[2], 'XYZ'));
    }
    const h = pose.hip ?? [0, 0, 0];
    bones.hips.position.add(V(h[0] * L.height, h[1] * L.height, h[2] * L.height));
    root.quaternion.setFromAxisAngle(V(0, 1, 0), pose.yaw ?? 0);
    root.updateMatrixWorld(true);
    for (const n of BONES) {
      this.posedWorld[n] = bones[n].matrixWorld.clone();
      this.posedToRest[n] = rest[n].clone().multiply(bones[n].matrixWorld.clone().invert());
    }
  }

  /** World position of a bone in the stance pose. */
  posed(bone: BoneName, local = V(0, 0, 0)) {
    return local.clone().applyMatrix4(this.posedWorld[bone]);
  }

  add(geo: THREE.BufferGeometry, bone: BoneName, color: THREE.ColorRepresentation, mat: M = MATTE, posed = false) {
    const g = geo.index ? geo.toNonIndexed() : geo.clone();
    if (posed) g.applyMatrix4(this.posedToRest[bone]);
    for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k);
    const n = g.attributes.position.count;
    const c = new THREE.Color(color);
    const col = new Float32Array(n * 3);
    const am = new Float32Array(n * 3);
    const si = new Uint16Array(n * 4);
    const sw = new Float32Array(n * 4);
    const bi = BONE_INDEX[bone];
    for (let i = 0; i < n; i++) {
      col.set([c.r, c.g, c.b], i * 3);
      am.set(mat, i * 3);
      si[i * 4] = bi;
      sw[i * 4] = 1;
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.setAttribute('aMat', new THREE.BufferAttribute(am, 3));
    g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si, 4));
    g.setAttribute('skinWeight', new THREE.BufferAttribute(sw, 4));
    this.parts.push(g);
    return g;
  }

  // primitive helpers (model space, T-pose unless posed=true)
  capsule(a: THREE.Vector3, b: THREE.Vector3, r: number, bone: BoneName, color: THREE.ColorRepresentation, mat: M = MATTE, posed = false, r2?: number) {
    const len = a.distanceTo(b);
    let g: THREE.BufferGeometry;
    if (r2 !== undefined) g = new THREE.CylinderGeometry(r2, r, len, 10, 1);
    else g = new THREE.CapsuleGeometry(r, len, 3, 10);
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), b.clone().sub(a).normalize()));
    g.translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
    return this.add(g, bone, color, mat, posed);
  }
  sphere(c: THREE.Vector3, r: number, bone: BoneName, color: THREE.ColorRepresentation, mat: M = MATTE, scale = V(1, 1, 1), posed = false, detail = 12) {
    const g = new THREE.SphereGeometry(r, detail, Math.max(6, Math.round(detail * 0.7)));
    g.scale(scale.x, scale.y, scale.z);
    g.translate(c.x, c.y, c.z);
    return this.add(g, bone, color, mat, posed);
  }
  box(c: THREE.Vector3, s: THREE.Vector3, bone: BoneName, color: THREE.ColorRepresentation, mat: M = MATTE, rot = new THREE.Euler(), posed = false) {
    const g = new THREE.BoxGeometry(s.x, s.y, s.z);
    g.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(rot));
    g.translate(c.x, c.y, c.z);
    return this.add(g, bone, color, mat, posed);
  }
  geo(g: THREE.BufferGeometry, m: THREE.Matrix4, bone: BoneName, color: THREE.ColorRepresentation, mat: M = MATTE, posed = false) {
    g.applyMatrix4(m);
    return this.add(g, bone, color, mat, posed);
  }

  /** Mirrors a builder call for left and right. */
  both(fn: (s: 1 | -1, side: 'L' | 'R') => void) {
    fn(1, 'L');
    fn(-1, 'R');
  }

  build(): THREE.BufferGeometry {
    const g = mergeGeometries(this.parts)!;
    g.computeBoundingSphere();
    g.computeBoundingBox();
    return g;
  }
}

interface BodyColors {
  skin: string;
  torso: string;
  torsoMat?: M;
  pelvis: string;
  arms: string;
  hands: string;
  legs: string;
  feet: string;
  eyes: string;
  eyeGlow?: number;
}

/** Common chibi body. Returns key points for hero-specific dressing. */
function body(b: Builder, c: BodyColors, opts: { headR?: number; torsoW?: number; noHead?: boolean } = {}) {
  const L = b.L;
  const H = L.height;
  const hr = (opts.headR ?? 0.165) * H;
  const tw = opts.torsoW ?? 1;
  // pelvis + torso (lathe)
  const prof = (pts: [number, number][]) => pts.map(([r, y]) => new THREE.Vector2(r * tw * H, y * H));
  const pelvis = new THREE.LatheGeometry(prof([[0.0, 0.28], [0.085, 0.29], [0.1, 0.33], [0.1, 0.41]]), 14);
  b.add(pelvis, 'hips', c.pelvis, CLOTH);
  const chest = new THREE.LatheGeometry(prof([[0.098, 0.4], [0.1, 0.46], [0.115, 0.53], [0.11, 0.58], [0.06, 0.615], [0.0, 0.62]]), 14);
  chest.scale(1, 1, 0.82);
  b.add(chest, 'chest', c.torso, c.torsoMat ?? CLOTH);
  // neck
  b.capsule(V(0, 0.59 * H), V(0, 0.66 * H), 0.035 * H, 'neck', c.skin, SKIN);
  // head
  const headC = V(0, 0.64 * H + hr * 0.9, 0.0);
  if (!opts.noHead) {
    b.sphere(headC, hr, 'head', c.skin, SKIN, V(1, 0.96, 0.95), false, 18);
    // eyes
    b.both((s) => {
      b.sphere(V(s * hr * 0.36, headC.y - hr * 0.08, hr * 0.86), hr * 0.13, 'head', c.eyes, GLOW(c.eyeGlow ?? 2.5), V(0.8, 1.15, 0.45));
    });
  }
  // arms
  b.both((s, side) => {
    const sh = V(s * L.shoulderL.x, L.shoulderL.y, 0);
    const el = V(s * L.elbowL.x, L.elbowL.y, 0);
    const wr = V(s * L.wristL.x, L.wristL.y, 0);
    b.sphere(sh, 0.05 * H, `upperArm.${side}` as BoneName, c.arms, CLOTH);
    b.capsule(sh, el, 0.04 * H, `upperArm.${side}` as BoneName, c.arms, CLOTH);
    b.sphere(el, 0.037 * H, `foreArm.${side}` as BoneName, c.arms, CLOTH);
    b.capsule(el, wr, 0.034 * H, `foreArm.${side}` as BoneName, c.arms, CLOTH);
    b.sphere(V(s * (L.wristL.x + 0.035 * H), L.wristL.y, 0.005 * H), 0.048 * H, `hand.${side}` as BoneName, c.hands, SKIN, V(1.1, 0.85, 1));
    // legs
    const hp = V(s * L.hipL.x, L.hipL.y, 0);
    const kn = V(s * L.kneeL.x, L.kneeL.y, 0);
    const an = V(s * L.ankleL.x, L.ankleL.y, 0);
    b.capsule(hp, kn, 0.05 * H, `thigh.${side}` as BoneName, c.legs, CLOTH);
    b.sphere(kn, 0.045 * H, `shin.${side}` as BoneName, c.legs, CLOTH);
    b.capsule(kn, an, 0.043 * H, `shin.${side}` as BoneName, c.legs, CLOTH);
    const foot = new THREE.CapsuleGeometry(0.038 * H, 0.06 * H, 3, 8);
    foot.rotateX(Math.PI / 2);
    foot.scale(1.1, 0.8, 1);
    foot.translate(an.x, 0.03 * H, 0.025 * H);
    b.add(foot, `foot.${side}` as BoneName, c.feet, MATTE);
  });
  return { headC, hr };
}

const star = (r1: number, r2: number, pts = 8, depth = 0.01) => {
  const s = new THREE.Shape();
  for (let i = 0; i < pts * 2; i++) {
    const r = i % 2 === 0 ? r1 : r2;
    const a = (i / (pts * 2)) * Math.PI * 2 + Math.PI / 2;
    if (i === 0) s.moveTo(Math.cos(a) * r, Math.sin(a) * r);
    else s.lineTo(Math.cos(a) * r, Math.sin(a) * r);
  }
  s.closePath();
  return new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: false });
};

/** Matrix that places a +Y-aligned part at `pos` pointing along `dir`. */
function aim(pos: THREE.Vector3, dir: THREE.Vector3, roll = 0) {
  const q = new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), dir.clone().normalize());
  const qr = new THREE.Quaternion().setFromAxisAngle(V(0, 1, 0), roll);
  return new THREE.Matrix4().compose(pos, q.multiply(qr), V(1, 1, 1));
}

// ─────────────────────────────── heroes ───────────────────────────────

function torvak(): { geo: THREE.BufferGeometry; L: Landmarks } {
  const L = defaultLandmarks(1, 1.22);
  const b = new Builder(L, 'knight');
  const steel = '#5d86c4';
  const dark = '#2c3f66';
  const gold = '#e7b553';
  const { headC, hr } = body(b, { skin: '#c9946e', torso: steel, torsoMat: METAL, pelvis: dark, arms: dark, hands: steel, legs: dark, feet: steel, eyes: '#ffc44a' }, { torsoW: 1.2, noHead: true, headR: 0.155 });
  // great helm
  b.sphere(headC, hr * 1.08, 'head', steel, METAL, V(1, 1.02, 1), false, 18);
  b.box(V(0, headC.y - hr * 0.05, hr * 0.98), V(hr * 1.3, hr * 0.13, hr * 0.2), 'head', '#ffc44a', GLOW(4));
  b.box(V(0, headC.y + hr * 0.35, hr * 0.62), V(hr * 0.16, hr * 0.8, hr * 0.5), 'head', gold, GOLD, new THREE.Euler(-0.5, 0, 0));
  b.both((s) => {
    const horn = new THREE.ConeGeometry(hr * 0.22, hr * 1.1, 8);
    horn.rotateZ(-s * 0.9);
    horn.translate(s * hr * 1.15, headC.y + hr * 0.5, -hr * 0.05);
    b.add(horn, 'head', '#f3e6cf', [0, 0.4, 0]);
  });
  // fur collar + gold belt
  const collar = new THREE.TorusGeometry(0.09, 0.04, 8, 16);
  collar.rotateX(Math.PI / 2);
  collar.scale(1.25, 1, 0.95);
  collar.translate(0, 0.6, 0);
  b.add(collar, 'chest', '#8a6a4a', [0, 1, 0]);
  const belt = new THREE.TorusGeometry(0.12, 0.022, 6, 18);
  belt.rotateX(Math.PI / 2);
  belt.scale(1, 1, 0.85);
  belt.translate(0, 0.395, 0);
  b.add(belt, 'hips', gold, GOLD);
  // chest star emblem
  const st = star(0.05, 0.02, 8, 0.01);
  st.translate(0, 0.5, 0.098);
  b.add(st, 'chest', '#ffd36a', GLOW(1.2));
  // tabard
  b.box(V(0, 0.3, 0.09), V(0.12, 0.17, 0.02), 'hips', '#3463b5', CLOTH, new THREE.Euler(0.12, 0, 0));
  // pauldrons
  b.both((s, side) => {
    const p = new THREE.SphereGeometry(0.085, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.55);
    p.scale(1.15, 0.9, 1.05);
    p.rotateZ(-s * 0.35);
    p.translate(s * (L.shoulderL.x + 0.01), L.shoulderL.y + 0.025, 0);
    b.add(p, `upperArm.${side}` as BoneName, steel, METAL);
    const rim = new THREE.TorusGeometry(0.085, 0.012, 6, 18);
    rim.rotateX(Math.PI / 2);
    rim.scale(1.15, 1, 1.05);
    rim.rotateZ(-s * 0.35);
    rim.translate(s * (L.shoulderL.x + 0.01), L.shoulderL.y + 0.02, 0);
    b.add(rim, `upperArm.${side}` as BoneName, gold, GOLD);
    // gauntlet cuffs + knee guards
    b.capsule(V(s * (L.wristL.x - 0.04), L.wristL.y, 0), V(s * (L.wristL.x - 0.1), L.wristL.y, 0), 0.045, `foreArm.${side}` as BoneName, steel, METAL, false, 0.05);
    b.sphere(V(s * L.kneeL.x, L.kneeL.y, 0.03), 0.05, `shin.${side}` as BoneName, steel, METAL, V(1, 1, 0.8));
    b.capsule(V(s * L.ankleL.x, 0.06, 0), V(s * L.ankleL.x, 0.13, 0), 0.05, `shin.${side}` as BoneName, steel, METAL, false, 0.052);
  });
  // sword (authored in stance pose): grip in right fist, blade forward-up
  const hand = b.posed('hand.R', V(-0.035, 0, 0));
  const dir = V(-0.12, 0.55, 0.83).normalize();
  b.geo(new THREE.CylinderGeometry(0.014, 0.014, 0.12, 8), aim(hand.clone().addScaledVector(dir, -0.02), dir), 'hand.R', '#4a2f1d', MATTE, true);
  b.geo(new THREE.SphereGeometry(0.024, 8, 6), aim(hand.clone().addScaledVector(dir, -0.085), dir), 'hand.R', gold, GOLD, true);
  b.geo(new THREE.BoxGeometry(0.15, 0.025, 0.035), aim(hand.clone().addScaledVector(dir, 0.05), dir), 'hand.R', gold, GOLD, true);
  const blade = new THREE.CylinderGeometry(0.004, 0.04, 0.5, 4);
  blade.scale(1, 1, 0.3);
  blade.rotateY(Math.PI / 4);
  b.geo(blade, aim(hand.clone().addScaledVector(dir, 0.31), dir), 'hand.R', '#cfe2ff', [0.95, 0.18, 0.15], true);
  // star shield on left forearm, facing forward
  const fa = b.posed('foreArm.L', V(0.07, 0, 0));
  const sh = new THREE.CylinderGeometry(0.17, 0.17, 0.035, 20);
  sh.scale(1, 1, 1.18);
  const shm = new THREE.Matrix4().compose(fa.clone().add(V(0, 0.0, 0.07)), new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.PI / 2 - 0.15, 0, 0)), V(1, 1, 1));
  b.geo(sh, shm, 'foreArm.L', '#284a86', METAL, true);
  const shRim = new THREE.TorusGeometry(0.17, 0.018, 6, 24);
  shRim.scale(1, 1.18, 1);
  b.geo(shRim, new THREE.Matrix4().compose(fa.clone().add(V(0, 0.0, 0.07)), new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.15, 0, 0)), V(1, 1, 1)), 'foreArm.L', gold, GOLD, true);
  const core = new THREE.IcosahedronGeometry(0.055, 0);
  b.geo(core, new THREE.Matrix4().makeTranslation(fa.x, fa.y, fa.z + 0.1), 'foreArm.L', '#ffd36a', GLOW(3.5), true);
  const sst = star(0.13, 0.035, 8, 0.012);
  b.geo(sst, new THREE.Matrix4().compose(fa.clone().add(V(0, 0, 0.088)), new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.15, 0, 0)), V(1, 1, 1)), 'foreArm.L', gold, GOLD, true);
  return { geo: b.build(), L };
}

function cinderra() {
  const L = defaultLandmarks(1, 0.95);
  const b = new Builder(L, 'mage');
  const robe = '#2b2128';
  const ember = '#ff6a2a';
  const { headC, hr } = body(b, { skin: '#f0c3a0', torso: robe, pelvis: robe, arms: '#3a2b30', hands: '#f0c3a0', legs: '#2a1f24', feet: '#1d1416', eyes: '#ffb03a', eyeGlow: 3 });
  // flame hair: layered cones swept back
  const flames: [number, number, number, number, number][] = [
    [0, 1.0, -0.15, 1.4, 0.0],
    [0.45, 0.85, -0.25, 1.2, 0.35],
    [-0.45, 0.85, -0.25, 1.2, -0.35],
    [0.7, 0.45, -0.3, 0.95, 0.7],
    [-0.7, 0.45, -0.3, 0.95, -0.7],
    [0.2, 0.7, -0.6, 1.25, 0.15],
    [-0.2, 0.7, -0.6, 1.25, -0.15],
    [0, 0.35, -0.85, 1.1, 0],
  ];
  for (const [x, y, z, len, tilt] of flames) {
    const g = new THREE.ConeGeometry(hr * 0.32, hr * len, 7);
    g.translate(0, hr * len * 0.5, 0);
    g.rotateX(-0.75);
    g.rotateZ(-tilt * 0.6);
    g.translate(headC.x + x * hr, headC.y + y * hr * 0.8, headC.z + z * hr);
    b.add(g, 'head', y > 0.6 ? '#ffb341' : ember, GLOW(y > 0.6 ? 2.2 : 1.6));
  }
  // hair cap
  b.sphere(headC.clone().add(V(0, hr * 0.18, -hr * 0.12)), hr * 1.0, 'head', '#ff8a2a', GLOW(1.1), V(1.03, 0.92, 1.0));
  // short robe skirt + ember cracks
  const skirt = new THREE.CylinderGeometry(0.105, 0.17, 0.2, 14, 1, true);
  skirt.translate(0, 0.3, 0);
  b.add(skirt, 'hips', robe, CLOTH);
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + 0.3;
    b.box(V(Math.sin(a) * 0.14, 0.27, Math.cos(a) * 0.14), V(0.008, 0.12, 0.008), 'hips', ember, GLOW(2.5), new THREE.Euler(0, a, (i % 2 ? 0.3 : -0.3)));
  }
  b.box(V(0.04, 0.5, 0.1), V(0.006, 0.1, 0.006), 'chest', ember, GLOW(2.5), new THREE.Euler(0, 0, 0.4));
  b.box(V(-0.05, 0.47, 0.1), V(0.006, 0.08, 0.006), 'chest', ember, GLOW(2.5), new THREE.Euler(0, 0, -0.5));
  // chest ember gem
  b.sphere(V(0, 0.535, 0.1), 0.028, 'chest', '#ffd36a', GLOW(5), V(1, 1, 0.6));
  // obsidian shoulder plates + gold bracelets
  b.both((s, side) => {
    const p = new THREE.OctahedronGeometry(0.07, 0);
    p.scale(1.2, 0.6, 1);
    p.translate(s * (L.shoulderL.x + 0.005), L.shoulderL.y + 0.04, 0);
    b.add(p, `upperArm.${side}` as BoneName, '#141018', [0.3, 0.15, 0]);
    const br = new THREE.TorusGeometry(0.038, 0.01, 6, 14);
    br.rotateY(Math.PI / 2);
    br.translate(s * (L.wristL.x - 0.03), L.wristL.y, 0);
    b.add(br, `foreArm.${side}` as BoneName, '#e8b14a', GOLD);
  });
  // gold belt
  const belt = new THREE.TorusGeometry(0.103, 0.014, 6, 18);
  belt.rotateX(Math.PI / 2);
  belt.translate(0, 0.405, 0);
  b.add(belt, 'hips', '#e8b14a', GOLD);
  // staff (right hand, vertical)
  const hand = b.posed('hand.R', V(-0.035, 0, 0));
  const up = V(0.05, 1, 0.12).normalize();
  b.geo(new THREE.CylinderGeometry(0.016, 0.02, 1.0, 7), aim(hand.clone().addScaledVector(up, 0.08), up), 'hand.R', '#1b1416', [0.1, 0.5, 0], true);
  const top = hand.clone().addScaledVector(up, 0.62);
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2;
    const prong = new THREE.CylinderGeometry(0.006, 0.01, 0.16, 5);
    prong.translate(0, 0.07, 0);
    prong.rotateZ(0.35);
    prong.rotateY(a);
    b.geo(prong, aim(top, up), 'hand.R', '#e8b14a', GOLD, true);
  }
  b.geo(new THREE.OctahedronGeometry(0.05, 0), aim(top.clone().addScaledVector(up, 0.1), up), 'hand.R', '#ffcf5a', GLOW(6), true);
  return { geo: b.build(), L };
}

function nyx() {
  const L = defaultLandmarks(1, 0.9, 1.04);
  const b = new Builder(L, 'assassin');
  const violet = '#2c2160';
  const deep = '#1a1638';
  const teal = '#61ffe0';
  const { headC, hr } = body(b, { skin: '#e9cdbd', torso: violet, pelvis: deep, arms: deep, hands: '#2a2448', legs: deep, feet: '#141028', eyes: teal, eyeGlow: 5 });
  b.box(V(0, 0.5, 0.085), V(0.15, 0.1, 0.03), 'chest', '#5a33a0', [0.3, 0.4, 0], new THREE.Euler(0.1, 0, 0));
  // lavender-silver hair with a tight high knot
  b.sphere(headC.clone().add(V(0, hr * 0.16, -hr * 0.1)), hr * 1.04, 'head', '#c7b6e8', [0.1, 0.5, 0.05], V(1.02, 0.95, 1.02), false, 16);
  b.sphere(headC.clone().add(V(0, hr * 1.05, -hr * 0.35)), hr * 0.36, 'head', '#c7b6e8', [0.1, 0.5, 0.05]);
  const band = new THREE.TorusGeometry(hr * 0.2, hr * 0.06, 5, 12);
  band.rotateX(Math.PI / 2 + 0.4);
  band.translate(0, headC.y + hr * 0.82, -hr * 0.28);
  b.add(band, 'head', '#a35cff', GLOW(1.5));
  // porcelain fox half-mask with ears and violet markings
  const mask = new THREE.SphereGeometry(hr * 1.06, 18, 10, -Math.PI * 0.42, Math.PI * 0.84, Math.PI * 0.18, Math.PI * 0.42);
  mask.translate(headC.x, headC.y, headC.z + hr * 0.04);
  b.add(mask, 'head', '#f4f1ee', [0, 0.25, 0.05]);
  const snout = new THREE.ConeGeometry(hr * 0.28, hr * 0.5, 4);
  snout.rotateX(Math.PI / 2);
  snout.scale(1, 0.6, 1);
  snout.translate(0, headC.y - hr * 0.12, hr * 1.12);
  b.add(snout, 'head', '#f4f1ee', [0, 0.25, 0.05]);
  b.both((s) => {
    const ear = new THREE.ConeGeometry(hr * 0.3, hr * 0.7, 4);
    ear.rotateZ(-s * 0.35);
    ear.translate(s * hr * 0.62, headC.y + hr * 0.95, hr * 0.15);
    b.add(ear, 'head', '#f4f1ee', [0, 0.25, 0.05]);
    const inner = new THREE.ConeGeometry(hr * 0.15, hr * 0.42, 4);
    inner.rotateZ(-s * 0.35);
    inner.translate(s * hr * 0.6, headC.y + hr * 0.9, hr * 0.26);
    b.add(inner, 'head', '#a35cff', GLOW(1.2));
    // violet cheek markings + teal eye slits
    b.box(V(s * hr * 0.55, headC.y - hr * 0.02, hr * 0.92), V(hr * 0.06, hr * 0.32, hr * 0.05), 'head', '#8c4dff', GLOW(1.0), new THREE.Euler(0, s * 0.5, s * 0.4));
    b.box(V(s * hr * 0.33, headC.y + hr * 0.08, hr * 1.03), V(hr * 0.32, hr * 0.07, hr * 0.06), 'head', teal, GLOW(6), new THREE.Euler(0, s * 0.3, -s * 0.25));
  });
  // scarf
  // crescent shoulder guard (left) + forearm crescent tattoos
  const guard = new THREE.TorusGeometry(0.06, 0.022, 6, 14, Math.PI * 1.2);
  guard.rotateY(Math.PI / 2);
  guard.rotateX(-0.6);
  guard.translate(L.shoulderL.x + 0.01, L.shoulderL.y + 0.04, 0);
  b.add(guard, 'upperArm.L', '#d9dde8', METAL);
  // crescent belt emblem
  const cres = new THREE.TorusGeometry(0.03, 0.008, 6, 14, Math.PI * 1.3);
  cres.translate(0, 0.39, 0.1);
  b.add(cres, 'hips', '#e8eef7', [0.9, 0.25, 0.3]);
  const belt = new THREE.TorusGeometry(0.104, 0.024, 6, 18);
  belt.rotateX(Math.PI / 2);
  belt.translate(0, 0.39, 0);
  b.add(belt, 'hips', '#6c3bb0', CLOTH);
  // arm wraps, shin wraps
  b.both((s, side) => {
    for (let i = 0; i < 3; i++) {
      const w = new THREE.TorusGeometry(0.036, 0.007, 5, 12);
      w.rotateY(Math.PI / 2);
      w.translate(s * (L.elbowL.x + 0.04 + i * 0.03), L.wristL.y, 0);
      b.add(w, `foreArm.${side}` as BoneName, '#8a6bb5', CLOTH);
    }
    b.box(V(s * (L.elbowL.x + 0.02), L.wristL.y + 0.036, 0.01), V(0.05, 0.006, 0.012), `foreArm.${side}` as BoneName, teal, GLOW(4), new THREE.Euler(0, 0, s * 0.3));
    // dagger, authored in stance pose: curved blade pointing forward
    const hand = b.posed(`hand.${side}` as BoneName, V(s * 0.035, 0, 0));
    const dir = V(s * 0.25, 0.25, 0.93).normalize();
    b.geo(new THREE.CylinderGeometry(0.012, 0.012, 0.07, 6), aim(hand, dir), `hand.${side}` as BoneName, '#22182e', MATTE, true);
    b.geo(new THREE.BoxGeometry(0.07, 0.012, 0.02), aim(hand.clone().addScaledVector(dir, 0.04), dir), `hand.${side}` as BoneName, '#d0d6e4', METAL, true);
    const bl = new THREE.TorusGeometry(0.13, 0.016, 4, 12, 1.25);
    bl.scale(1, 1, 0.5);
    bl.rotateZ(-Math.PI / 2 - 0.1);
    bl.translate(-0.13, 0.04, 0);
    b.geo(bl, aim(hand.clone().addScaledVector(dir, 0.045), dir, s > 0 ? 0 : Math.PI), `hand.${side}` as BoneName, '#8c5cff', [0.6, 0.25, 0.6], true);
    const edge = new THREE.TorusGeometry(0.143, 0.005, 3, 12, 1.2);
    edge.rotateZ(-Math.PI / 2 - 0.1);
    edge.translate(-0.13, 0.04, 0);
    b.geo(edge, aim(hand.clone().addScaledVector(dir, 0.045), dir, s > 0 ? 0 : Math.PI), `hand.${side}` as BoneName, teal, GLOW(4), true);
  });
  return { geo: b.build(), L };
}

function lyra() {
  const L = defaultLandmarks(1, 0.95);
  const b = new Builder(L, 'archer');
  const white = '#e9f1f7';
  const cyan = '#3fb9e8';
  const { headC, hr } = body(b, { skin: '#f2cdb2', torso: white, torsoMat: [0.2, 0.45, 0], pelvis: cyan, arms: '#d9e6ef', hands: '#f2cdb2', legs: '#2f5f86', feet: '#e9f1f7', eyes: '#44e1ff', eyeGlow: 3 });
  // silver hair: cap + braided bun
  b.sphere(headC.clone().add(V(0, hr * 0.15, -hr * 0.12)), hr * 1.04, 'head', '#e8ecf5', [0.2, 0.45, 0.05], V(1.02, 0.95, 1.02), false, 16);
  b.sphere(headC.clone().add(V(0, hr * 0.55, -hr * 0.85)), hr * 0.42, 'head', '#dfe4f0', [0.2, 0.45, 0.05]);
  for (let i = 0; i < 3; i++) b.sphere(headC.clone().add(V(0, hr * (0.15 - i * 0.33), -hr * (1.05 + i * 0.08))), hr * (0.22 - i * 0.03), 'head', '#dfe4f0', [0.2, 0.45, 0.05]);
  // fringe
  b.sphere(headC.clone().add(V(hr * 0.35, hr * 0.55, hr * 0.62)), hr * 0.35, 'head', '#e8ecf5', [0.2, 0.45, 0.05], V(1.2, 0.6, 0.8));
  // circlet + gem
  const circ = new THREE.TorusGeometry(hr * 1.02, hr * 0.05, 5, 24);
  circ.rotateX(Math.PI / 2 - 0.25);
  circ.translate(headC.x, headC.y + hr * 0.3, headC.z);
  b.add(circ, 'head', '#d8dde6', METAL);
  b.add(new THREE.OctahedronGeometry(hr * 0.14, 0).translate(0, headC.y + hr * 0.5, hr * 0.95), 'head', '#f4ff7a', GLOW(5));
  // capelet
  const cape = new THREE.CylinderGeometry(0.08, 0.15, 0.12, 14, 1, true, Math.PI * 0.45, Math.PI * 1.1);
  cape.translate(0, 0.56, -0.005);
  b.add(cape, 'chest', '#69788f', CLOTH);
  // belt + skirt panels
  const belt = new THREE.TorusGeometry(0.103, 0.014, 6, 18);
  belt.rotateX(Math.PI / 2);
  belt.translate(0, 0.4, 0);
  b.add(belt, 'hips', '#d8dde6', METAL);
  b.box(V(0, 0.33, 0.095), V(0.1, 0.11, 0.015), 'hips', cyan, CLOTH, new THREE.Euler(0.15, 0, 0));
  b.box(V(0, 0.33, -0.095), V(0.1, 0.11, 0.015), 'hips', cyan, CLOTH, new THREE.Euler(-0.15, 0, 0));
  // bracers with lightning marks
  b.both((s, side) => {
    b.capsule(V(s * (L.wristL.x - 0.03), L.wristL.y, 0), V(s * (L.wristL.x - 0.1), L.wristL.y, 0), 0.04, `foreArm.${side}` as BoneName, cyan, [0.4, 0.35, 0], false, 0.044);
    b.box(V(s * (L.wristL.x - 0.065), L.wristL.y + 0.045, 0), V(0.05, 0.006, 0.012), `foreArm.${side}` as BoneName, '#f4ff7a', GLOW(4), new THREE.Euler(0, 0, s * 0.5));
    const p = new THREE.SphereGeometry(0.055, 10, 8, 0, Math.PI * 2, 0, Math.PI * 0.5);
    p.translate(s * L.shoulderL.x, L.shoulderL.y + 0.02, 0);
    b.add(p, `upperArm.${side}` as BoneName, white, [0.3, 0.35, 0]);
  });
  // quiver on back with glowing arrow tips
  const q = new THREE.CylinderGeometry(0.04, 0.035, 0.24, 10);
  q.rotateZ(0.5);
  q.translate(0.02, 0.5, -0.12);
  b.add(q, 'chest', '#7a4b2a', MATTE);
  for (let i = 0; i < 3; i++) b.add(new THREE.ConeGeometry(0.012, 0.04, 4).translate(-0.04 + i * 0.012, 0.64 + i * 0.01, -0.12), 'chest', '#f4ff7a', GLOW(4));
  // bow in the left hand (stance pose): vertical arc in front
  const hand = b.posed('hand.L', V(0.03, 0, 0));
  const fwd = V(0.25, 0, 1).normalize();
  const bowM = new THREE.Matrix4().compose(hand, new THREE.Quaternion().setFromUnitVectors(V(1, 0, 0), fwd), V(1, 1, 1));
  const arc = new THREE.TorusGeometry(0.34, 0.016, 5, 20, 2.3);
  arc.rotateZ(-1.15);
  arc.translate(-0.26, 0, 0);
  b.geo(arc, bowM.clone(), 'hand.L', white, [0.5, 0.3, 0.05], true);
  const tipA = V(-0.26 + Math.cos(-1.15) * 0.34, Math.sin(-1.15) * 0.34, 0);
  const tipB = V(-0.26 + Math.cos(1.15) * 0.34, Math.sin(1.15) * 0.34, 0);
  for (const tp of [tipA, tipB]) b.geo(new THREE.OctahedronGeometry(0.025, 0).translate(tp.x, tp.y, tp.z), bowM.clone(), 'hand.L', '#3fd2ff', GLOW(3), true);
  const str = new THREE.CylinderGeometry(0.004, 0.004, tipA.distanceTo(tipB), 4);
  str.translate(tipA.x, 0, 0);
  b.geo(str, bowM.clone(), 'hand.L', '#f4ff7a', GLOW(6), true);
  b.geo(new THREE.SphereGeometry(0.03, 8, 6), bowM.clone(), 'hand.L', '#3fd2ff', GLOW(2), true);
  return { geo: b.build(), L };
}

function sylvara() {
  const L = defaultLandmarks(1, 0.95);
  const b = new Builder(L, 'druid');
  const bark = '#b89a76';
  const leaf = '#4fbf6a';
  const { headC, hr } = body(b, { skin: '#c8b08a', torso: '#3f8f52', pelvis: '#3f8f52', arms: bark, hands: '#c8b08a', legs: bark, feet: '#8a6a4a', eyes: '#7dff9a', eyeGlow: 4 });
  // leafy hair
  b.sphere(headC.clone().add(V(0, hr * 0.18, -hr * 0.1)), hr * 1.03, 'head', '#3f8f52', CLOTH, V(1.03, 0.95, 1.02), false, 14);
  // antlers with blossoms
  b.both((s) => {
    const base = headC.clone().add(V(s * hr * 0.55, hr * 0.75, -hr * 0.1));
    const main = V(s * 0.45, 1, -0.15).normalize();
    b.capsule(base, base.clone().addScaledVector(main, hr * 1.5), hr * 0.08, 'head', '#e9dcc4', [0, 0.5, 0]);
    const mid = base.clone().addScaledVector(main, hr * 0.8);
    const br1 = V(s * 0.9, 0.5, 0.2).normalize();
    b.capsule(mid, mid.clone().addScaledVector(br1, hr * 0.7), hr * 0.06, 'head', '#e9dcc4', [0, 0.5, 0]);
    const top = base.clone().addScaledVector(main, hr * 1.5);
    const br2 = V(-s * 0.3, 0.8, 0.3).normalize();
    b.capsule(top, top.clone().addScaledVector(br2, hr * 0.5), hr * 0.05, 'head', '#e9dcc4', [0, 0.5, 0]);
    for (const p of [mid.clone().addScaledVector(br1, hr * 0.7), top, top.clone().addScaledVector(br2, hr * 0.5)]) {
      b.sphere(p, hr * 0.13, 'head', '#ffb7d5', GLOW(0.9), V(1, 0.8, 1), false, 8);
    }
  });
  // leaf dress: layered leaves around hips and chest
  const leafGeo = () => {
    const g = new THREE.SphereGeometry(0.055, 8, 6);
    g.scale(0.65, 1.4, 0.22);
    return g;
  };
  for (let ring = 0; ring < 2; ring++) {
    const n = 11;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + ring * 0.3;
      const r = 0.115 + ring * 0.015;
      const g = leafGeo();
      g.rotateX(0.35);
      g.rotateY(a);
      g.translate(Math.sin(a) * r, 0.33 - ring * 0.06, Math.cos(a) * r);
      b.add(g, 'hips', ring ? '#3a9a55' : leaf, CLOTH);
    }
  }
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * Math.PI * 2;
    const g = leafGeo();
    g.scale(0.9, 0.8, 1);
    g.rotateX(-0.2);
    g.rotateY(a);
    g.translate(Math.sin(a) * 0.1, 0.55, Math.cos(a) * 0.085);
    b.add(g, 'chest', '#5ccf78', CLOTH);
  }
  // shoulder flowers + vine bracelets
  b.both((s, side) => {
    b.sphere(V(s * L.shoulderL.x, L.shoulderL.y + 0.05, 0), 0.035, `upperArm.${side}` as BoneName, '#ff9cc7', GLOW(1.2));
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2;
      b.sphere(V(s * L.shoulderL.x + Math.cos(a) * 0.035, L.shoulderL.y + 0.045, Math.sin(a) * 0.035), 0.022, `upperArm.${side}` as BoneName, '#ffe6f2', GLOW(0.4), V(1, 0.5, 1));
    }
    const v = new THREE.TorusGeometry(0.037, 0.009, 5, 12);
    v.rotateY(Math.PI / 2);
    v.translate(s * (L.wristL.x - 0.04), L.wristL.y, 0);
    b.add(v, `foreArm.${side}` as BoneName, '#2f7a3a', CLOTH);
  });
  // gnarled staff with glowing bud (right hand)
  const hand = b.posed('hand.R', V(-0.035, 0, 0));
  const pts = [V(0, -0.35, 0.02), V(0.02, 0, 0), V(-0.02, 0.35, 0.03), V(0.03, 0.62, 0), V(0, 0.72, 0.02)].map((p) => p.add(hand));
  const curve = new THREE.CatmullRomCurve3(pts);
  b.add(new THREE.TubeGeometry(curve, 16, 0.018, 6), 'hand.R', '#6b4a2e', [0, 0.85, 0], true);
  const top = pts[4];
  b.add(new THREE.SphereGeometry(0.055, 12, 10).scale(1, 1.3, 1).translate(top.x, top.y + 0.06, top.z), 'hand.R', '#ff9cc7', GLOW(3.5), true);
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2;
    const p = new THREE.SphereGeometry(0.04, 8, 6);
    p.scale(0.6, 1.5, 0.25);
    p.rotateX(0.5);
    p.rotateY(a);
    p.translate(top.x + Math.sin(a) * 0.035, top.y + 0.04, top.z + Math.cos(a) * 0.035);
    b.add(p, 'hand.R', '#4fbf6a', CLOTH, true);
  }
  return { geo: b.build(), L };
}

export const HERO_STYLE: Record<HeroId, AnimStyle> = { torvak: 'knight', cinderra: 'mage', nyx: 'assassin', lyra: 'archer', sylvara: 'druid' };
export const HERO_HEIGHT: Record<HeroId, number> = { torvak: 2.3, cinderra: 2.0, nyx: 1.95, lyra: 2.0, sylvara: 2.15 };

const cache = new Map<HeroId, { geo: THREE.BufferGeometry; L: Landmarks }>();
export function proceduralHero(id: HeroId) {
  if (!cache.has(id)) {
    const fn = { torvak, cinderra, nyx, lyra, sylvara }[id];
    cache.set(id, fn());
  }
  return cache.get(id)!;
}

export { boneRestPositions };
