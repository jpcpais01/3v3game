/**
 * Auto-rigger for unrigged T-pose humanoid meshes (e.g. Meshy exports).
 *
 * 1. Finds joint landmarks from the vertex cloud (arm line, shoulders,
 *    wrists, crotch, knees, neck) – works because the input is a strict T-pose.
 * 2. Builds the shared game skeleton at those joints.
 * 3. Computes skin weights: every vertex is first assigned to a body region
 *    (left/right arm, left/right leg, torso) so limbs never pull on each
 *    other, then weighted between the bones of that region by distance to
 *    each bone segment, which gives smooth bends at elbows, knees and spine.
 *
 * Landmark guesses can be overridden per hero in public/models/manifest.json
 * (values as fractions of height), see README.
 */
import * as THREE from 'three';
import { BONE_INDEX, BONES, boneRestPositions, buildSkeleton, type BoneName, type Landmarks } from './rig';

export interface LandmarkOverrides {
  armY?: number;
  shoulderX?: number;
  wristX?: number;
  crotchY?: number;
  neckY?: number;
  hipX?: number;
}

interface Collected {
  geometries: { geo: THREE.BufferGeometry; material: THREE.Material | THREE.Material[] }[];
}

function collect(root: THREE.Object3D): Collected {
  root.updateMatrixWorld(true);
  const out: Collected = { geometries: [] };
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    const g = new THREE.BufferGeometry();
    // de-quantise (meshopt/KHR_mesh_quantization store int16 / interleaved data)
    for (const [k, a] of Object.entries(m.geometry.attributes)) {
      if (!['position', 'normal', 'uv', 'color', 'tangent'].includes(k)) continue;
      const src = a as THREE.BufferAttribute;
      const out = new Float32Array(src.count * src.itemSize);
      for (let i = 0; i < src.count; i++) for (let c = 0; c < src.itemSize; c++) out[i * src.itemSize + c] = src.getComponent(i, c);
      g.setAttribute(k, new THREE.BufferAttribute(out, src.itemSize));
    }
    if (m.geometry.index) g.setIndex(Array.from(m.geometry.index.array));
    g.applyMatrix4(m.matrixWorld);
    out.geometries.push({ geo: g, material: m.material });
  });
  return out;
}

/** Normalises the model: feet at y=0, centred on x/z, height = 1. Returns scale used. */
function normalise(c: Collected) {
  const box = new THREE.Box3();
  for (const { geo } of c.geometries) {
    geo.computeBoundingBox();
    box.union(geo.boundingBox!);
  }
  const h = box.max.y - box.min.y;
  const cx = (box.max.x + box.min.x) / 2;
  const cz = (box.max.z + box.min.z) / 2;
  for (const { geo } of c.geometries) {
    geo.translate(-cx, -box.min.y, -cz);
    geo.scale(1 / h, 1 / h, 1 / h);
    if (!geo.attributes.normal) geo.computeVertexNormals();
  }
}

export function detectLandmarks(points: Float32Array, ov: LandmarkOverrides = {}): Landmarks {
  const n = points.length / 3;
  let maxX = -Infinity;
  let minX = Infinity;
  for (let i = 0; i < n; i++) {
    maxX = Math.max(maxX, points[i * 3]);
    minX = Math.min(minX, points[i * 3]);
  }
  const span = Math.max(maxX, -minX);

  // arm line: average y of the outermost 4% of vertices on each side
  let armY = 0;
  let cnt = 0;
  for (let i = 0; i < n; i++) {
    if (Math.abs(points[i * 3]) > span * 0.9) {
      armY += points[i * 3 + 1];
      cnt++;
    }
  }
  armY = ov.armY ?? (cnt ? armY / cnt : 0.56);

  // shoulder: walking outward from the centre, the first x-bin whose vertical
  // extent collapses to "arm thickness"
  const bins = 60;
  const ext = new Array(bins).fill(0).map(() => ({ lo: Infinity, hi: -Infinity }));
  for (let i = 0; i < n; i++) {
    const ax = Math.abs(points[i * 3]);
    const b = Math.min(bins - 1, Math.floor((ax / span) * bins));
    const y = points[i * 3 + 1];
    ext[b].lo = Math.min(ext[b].lo, y);
    ext[b].hi = Math.max(ext[b].hi, y);
  }
  let shoulderX = ov.shoulderX ?? 0;
  if (!ov.shoulderX) {
    for (let b = 2; b < bins; b++) {
      const e = ext[b];
      if (e.hi - e.lo < 0.2) {
        shoulderX = (b / bins) * span;
        break;
      }
    }
    if (!shoulderX) shoulderX = span * 0.3;
  }
  const armThick = Math.max(0.04, (ext[Math.min(bins - 1, Math.floor((((shoulderX + span) / 2) / span) * bins))].hi - ext[Math.min(bins - 1, Math.floor((((shoulderX + span) / 2) / span) * bins))].lo) / 2);
  const wristX = ov.wristX ?? shoulderX + (span - shoulderX) * 0.8;
  const elbowX = shoulderX + (wristX - shoulderX) * 0.5;

  // crotch: lowest point of geometry in the centre column (between the legs)
  let crotchY = ov.crotchY ?? Infinity;
  if (!ov.crotchY) {
    for (let i = 0; i < n; i++) {
      if (Math.abs(points[i * 3]) < 0.02 && points[i * 3 + 1] > 0.08) crotchY = Math.min(crotchY, points[i * 3 + 1]);
    }
    if (!isFinite(crotchY) || crotchY > armY) crotchY = 0.3;
  }

  // hip x: centre of the left leg just below the crotch
  let hipX = ov.hipX ?? 0;
  if (!ov.hipX) {
    let s = 0;
    let c = 0;
    for (let i = 0; i < n; i++) {
      const y = points[i * 3 + 1];
      const x = points[i * 3];
      if (x > 0.005 && y < crotchY - 0.02 && y > crotchY - 0.08) {
        s += x;
        c++;
      }
    }
    hipX = c ? s / c : 0.07;
  }

  // neck: narrowest torso slice between the arm line and the top
  let neckY = ov.neckY ?? 0;
  if (!ov.neckY) {
    let bestW = Infinity;
    for (let y = armY + 0.02; y < Math.min(0.95, armY + 0.25); y += 0.01) {
      let lo = Infinity;
      let hi = -Infinity;
      for (let i = 0; i < n; i++) {
        const py = points[i * 3 + 1];
        if (Math.abs(py - y) > 0.006) continue;
        const px = points[i * 3];
        if (Math.abs(px) > shoulderX) continue;
        lo = Math.min(lo, px);
        hi = Math.max(hi, px);
      }
      const w = hi - lo;
      if (isFinite(w) && w < bestW) {
        bestW = w;
        neckY = y;
      }
    }
    if (!neckY) neckY = armY + 0.05;
  }

  // average z of vertices near a point (limbs are rarely centred at z=0)
  const zAt = (x: number, y: number, r: number) => {
    let s = 0;
    let c = 0;
    for (let i = 0; i < n; i++) {
      const dx = points[i * 3] - x;
      const dy = points[i * 3 + 1] - y;
      if (dx * dx + dy * dy < r * r) {
        s += points[i * 3 + 2];
        c++;
      }
    }
    return c ? s / c : 0;
  };
  // hand: centre line, knuckles and thumb (the thumb sticks forward, +z, in a palms-down T-pose)
  let hzs = 0, hzc = 0, hys = 0;
  for (let i = 0; i < n; i++) if (points[i * 3] > wristX) { hzs += points[i * 3 + 2]; hys += points[i * 3 + 1]; hzc++; }
  const handZ = hzc ? hzs / hzc : 0;
  const handY = hzc ? hys / hzc : armY;
  const handLen = span - wristX;
  const thumbPts: number[] = [];
  for (let i = 0; i < n; i++) {
    const x = points[i * 3];
    if (x > wristX - handLen * 0.1 && x < wristX + handLen * 0.65) thumbPts.push(points[i * 3 + 2]);
  }
  thumbPts.sort((a, b) => b - a);
  const thumbTipZ = thumbPts.length ? thumbPts[Math.floor(thumbPts.length * 0.03)] : handZ + handLen * 0.4;
  const knuckleL = new THREE.Vector3(wristX + handLen * 0.48, handY, handZ);
  const thumbL = new THREE.Vector3(wristX + handLen * 0.16, handY - handLen * 0.05, handZ + Math.max(0.004, (thumbTipZ - handZ) * 0.35));
  const hipsY = crotchY + 0.035;
  const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
  const kneeY = crotchY * 0.52;
  const ankleY = Math.min(0.06, crotchY * 0.16);
  return {
    height: 1,
    hips: V(0, hipsY, zAt(0, hipsY, 0.05)),
    spine: V(0, hipsY + (armY - hipsY) * 0.3, zAt(0, hipsY + (armY - hipsY) * 0.3, 0.05)),
    chest: V(0, hipsY + (armY - hipsY) * 0.65, zAt(0, hipsY + (armY - hipsY) * 0.65, 0.05)),
    neck: V(0, neckY - 0.02, zAt(0, neckY, 0.04)),
    head: V(0, neckY + 0.02, zAt(0, neckY + 0.05, 0.05)),
    clavicleL: V(shoulderX * 0.35, armY, zAt(shoulderX * 0.35, armY, 0.04)),
    shoulderL: V(shoulderX, armY, zAt(shoulderX, armY, armThick)),
    elbowL: V(elbowX, armY, zAt(elbowX, armY, armThick)),
    wristL: V(wristX, armY, zAt(wristX, armY, armThick)),
    handEndL: V(span, handY, handZ),
    knuckleL,
    thumbL,
    hipL: V(hipX, crotchY - 0.01, zAt(hipX, crotchY - 0.03, 0.04)),
    kneeL: V(hipX * 1.02, kneeY, zAt(hipX, kneeY, 0.04)),
    ankleL: V(hipX * 1.05, ankleY, zAt(hipX, ankleY, 0.04)),
    toeL: V(hipX * 1.05, 0.01, 0.08),
  };
}

function segDist(p: THREE.Vector3, a: THREE.Vector3, b: THREE.Vector3) {
  const ab = b.clone().sub(a);
  const t = THREE.MathUtils.clamp(p.clone().sub(a).dot(ab) / Math.max(1e-9, ab.lengthSq()), 0, 1);
  return p.distanceTo(a.clone().addScaledVector(ab, t));
}

/** Bone segments: [bone, from joint, to joint]. */
function segments(L: Landmarks) {
  const rest = boneRestPositions(L);
  const m = (v: THREE.Vector3) => new THREE.Vector3(-v.x, v.y, v.z);
  const headTop = new THREE.Vector3(0, 1, rest.head.z);
  const seg: Record<BoneName, [THREE.Vector3, THREE.Vector3]> = {
    root: [rest.root, rest.root],
    hips: [rest.hips.clone().setY(L.hipL.y), rest.spine],
    spine: [rest.spine, rest.chest],
    chest: [rest.chest, rest.neck],
    neck: [rest.neck, rest.head],
    head: [rest.head, headTop],
    'clavicle.L': [rest['clavicle.L'], rest['upperArm.L']],
    'upperArm.L': [rest['upperArm.L'], rest['foreArm.L']],
    'foreArm.L': [rest['foreArm.L'], rest['hand.L']],
    'hand.L': [rest['hand.L'], rest['fingers.L']],
    'fingers.L': [rest['fingers.L'], L.handEndL],
    'thumb.L': [rest['thumb.L'], rest['thumb.L'].clone().add(new THREE.Vector3(0.01, 0, Math.max(0.02, (L.handEndL.x - L.wristL.x) * 0.55)))],
    'clavicle.R': [rest['clavicle.R'], rest['upperArm.R']],
    'upperArm.R': [rest['upperArm.R'], rest['foreArm.R']],
    'foreArm.R': [rest['foreArm.R'], rest['hand.R']],
    'hand.R': [rest['hand.R'], rest['fingers.R']],
    'fingers.R': [rest['fingers.R'], m(L.handEndL)],
    'thumb.R': [rest['thumb.R'], rest['thumb.R'].clone().add(new THREE.Vector3(-0.01, 0, Math.max(0.02, (L.handEndL.x - L.wristL.x) * 0.55)))],
    'thigh.L': [rest['thigh.L'], rest['shin.L']],
    'shin.L': [rest['shin.L'], rest['foot.L']],
    'foot.L': [rest['foot.L'], L.toeL],
    'thigh.R': [rest['thigh.R'], rest['shin.R']],
    'shin.R': [rest['shin.R'], rest['foot.R']],
    'foot.R': [rest['foot.R'], m(L.toeL)],
  };
  return seg;
}

const REGION: Record<string, BoneName[]> = {
  torso: ['hips', 'spine', 'chest', 'neck', 'head', 'clavicle.L', 'clavicle.R'],
  armL: ['clavicle.L', 'upperArm.L', 'foreArm.L', 'hand.L', 'fingers.L', 'thumb.L', 'chest'],
  armR: ['clavicle.R', 'upperArm.R', 'foreArm.R', 'hand.R', 'fingers.R', 'thumb.R', 'chest'],
  legL: ['hips', 'thigh.L', 'shin.L', 'foot.L'],
  legR: ['hips', 'thigh.R', 'shin.R', 'foot.R'],
};

export function computeSkinWeights(geo: THREE.BufferGeometry, L: Landmarks) {
  const seg = segments(L);
  const pos = geo.attributes.position;
  const n = pos.count;
  const si = new Uint16Array(n * 4);
  const sw = new Float32Array(n * 4);
  const p = new THREE.Vector3();
  const armBand = Math.max(0.06, (L.shoulderL.x - L.clavicleL.x) * 0.9);
  const handLen = Math.max(1e-3, L.handEndL.x - L.wristL.x);
  const handZ = L.handEndL.z;
  for (let i = 0; i < n; i++) {
    p.fromBufferAttribute(pos, i);
    const ax = Math.abs(p.x);
    let region: string;
    if (ax > L.shoulderL.x - 0.01 && Math.abs(p.y - L.shoulderL.y) < armBand + (ax - L.shoulderL.x) * 0.2) region = p.x > 0 ? 'armL' : 'armR';
    else if (p.y < L.hipL.y + 0.015 && ax > 0.004) region = p.x > 0 ? 'legL' : 'legR';
    else region = 'torso';
    const cands = REGION[region];
    const w: [number, number][] = [];
    for (const b of cands) {
      const [a, c] = seg[b];
      const d = segDist(p, a, c) + 0.004;
      w.push([BONE_INDEX[b], 1 / Math.pow(d, 5)]);
    }
    w.sort((x, y) => y[1] - x[1]);
    let top = w.slice(0, 3);
    // hands: explicit split into palm / fingers / thumb so the fist closes cleanly
    if ((region === 'armL' || region === 'armR') && ax > L.wristL.x - handLen * 0.25) {
      const sd = region === 'armL' ? 'L' : 'R';
      const u = (ax - L.wristL.x) / handLen;
      const sm = (a: number, b: number, x: number) => {
        const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
        return t * t * (3 - 2 * t);
      };
      const fore = sm(0.05, -0.25, u);
      const fing = sm(0.36, 0.58, u) * (1 - fore);
      const dz = (p.z - handZ) / Math.max(1e-4, handLen * 0.5);
      const thumb = sm(0.3, 0.75, dz) * (1 - sm(0.5, 0.75, u)) * (1 - fore);
      const hand = Math.max(0, 1 - fore - fing - thumb);
      top = ([
        [BONE_INDEX[`foreArm.${sd}` as BoneName], fore],
        [BONE_INDEX[`hand.${sd}` as BoneName], hand],
        [BONE_INDEX[`fingers.${sd}` as BoneName], fing],
        [BONE_INDEX[`thumb.${sd}` as BoneName], thumb],
      ] as [number, number][]).sort((x, y) => y[1] - x[1]).slice(0, 3);
    }
    const sum = top.reduce((s, x) => s + x[1], 0);
    for (let k = 0; k < 4; k++) {
      si[i * 4 + k] = top[k]?.[0] ?? 0;
      sw[i * 4 + k] = top[k] ? top[k][1] / sum : 0;
    }
  }
  geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si, 4));
  geo.setAttribute('skinWeight', new THREE.BufferAttribute(sw, 4));
}

export interface RiggedModel {
  group: THREE.Group;
  meshes: THREE.SkinnedMesh[];
  skeleton: THREE.Skeleton;
  bones: Record<BoneName, THREE.Bone>;
  L: Landmarks;
}

/** Rig an unrigged GLB scene. Output is normalised to height 1 (scale the group). */
export function autoRig(scene: THREE.Object3D, overrides: LandmarkOverrides = {}, rotationY = 0): RiggedModel {
  if (rotationY) scene.rotation.y += rotationY;
  const c = collect(scene);
  normalise(c);
  let total = 0;
  for (const { geo } of c.geometries) total += geo.attributes.position.count;
  const all = new Float32Array(total * 3);
  let o = 0;
  for (const { geo } of c.geometries) {
    all.set(geo.attributes.position.array as Float32Array, o);
    o += geo.attributes.position.array.length;
  }
  const L = detectLandmarks(all, overrides);
  const { skeleton, root, bones } = buildSkeleton(L);
  const group = new THREE.Group();
  group.add(root);
  const meshes: THREE.SkinnedMesh[] = [];
  for (const { geo, material } of c.geometries) {
    computeSkinWeights(geo, L);
    const mesh = new THREE.SkinnedMesh(geo, material);
    group.updateMatrixWorld(true);
    mesh.bind(skeleton, new THREE.Matrix4());
    mesh.castShadow = true;
    mesh.frustumCulled = false;
    group.add(mesh);
    meshes.push(mesh);
  }
  return { group, meshes, skeleton, bones, L };
}

export { BONES };
