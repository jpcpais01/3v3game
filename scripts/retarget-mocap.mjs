/**
 * Retargets Quaternius' Universal Animation Library (CC0, UE-mannequin rig) onto the
 * shared hero skeleton (T-pose rest, identity bone rotations, +Z forward, left = +X).
 *
 *   node scripts/retarget-mocap.mjs <UAL1+UAL2 merged .glb> [out=public/anim/mocap.json]
 *
 * Both rigs rest in a T-pose with the same facing, so each bone's animated WORLD rotation
 * relative to its rest (a "world delta") transfers directly: W_tgt = W_src(t) · C⁻¹, where C
 * is the source rest rotation corrected so limb directions line up with ours. Local rotations
 * follow from the parent chain. Skipped source bones (spine_02, twist bones) fold in for free.
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import fs from 'fs';
import path from 'path';

const [src, out = 'public/anim/mocap.json'] = process.argv.slice(2);
const MAP = {
  hips: 'pelvis', spine: 'spine_01', chest: 'spine_03', neck: 'neck_01', head: 'Head',
  'clavicle.L': 'clavicle_l', 'upperArm.L': 'upperarm_l', 'foreArm.L': 'lowerarm_l', 'hand.L': 'hand_l',
  'clavicle.R': 'clavicle_r', 'upperArm.R': 'upperarm_r', 'foreArm.R': 'lowerarm_r', 'hand.R': 'hand_r',
  'thigh.L': 'thigh_l', 'shin.L': 'calf_l', 'foot.L': 'foot_l',
  'thigh.R': 'thigh_r', 'shin.R': 'calf_r', 'foot.R': 'foot_r',
};
const PARENT = {
  hips: null, spine: 'hips', chest: 'spine', neck: 'chest', head: 'neck',
  'clavicle.L': 'chest', 'upperArm.L': 'clavicle.L', 'foreArm.L': 'upperArm.L', 'hand.L': 'foreArm.L',
  'clavicle.R': 'chest', 'upperArm.R': 'clavicle.R', 'foreArm.R': 'upperArm.R', 'hand.R': 'foreArm.R',
  'thigh.L': 'hips', 'shin.L': 'thigh.L', 'foot.L': 'shin.L',
  'thigh.R': 'hips', 'shin.R': 'thigh.R', 'foot.R': 'shin.R',
};
// limb bone -> [child source bone, our rest direction]
const ALIGN = {
  'upperArm.L': ['lowerarm_l', [1, 0, 0]], 'foreArm.L': ['hand_l', [1, 0, 0]],
  'upperArm.R': ['lowerarm_r', [-1, 0, 0]], 'foreArm.R': ['hand_r', [-1, 0, 0]],
  'thigh.L': ['calf_l', [0, -1, 0]], 'shin.L': ['foot_l', [0, -1, 0]],
  'thigh.R': ['calf_r', [0, -1, 0]], 'shin.R': ['foot_r', [0, -1, 0]],
};
/** clips to export: our name -> source clip(s), concatenated (strike + its recovery) */
const CLIPS = {
  Idle_Loop: ['Idle_Loop'], Idle_Shield_Loop: ['Idle_Shield_Loop'], Sword_Idle: ['Sword_Idle'],
  Spell_Idle: ['Spell_Simple_Idle_Loop'], Crouch_Idle: ['Crouch_Idle_Loop'], NinjaJump_Idle: ['NinjaJump_Idle_Loop'],
  Jog: ['Jog_Fwd_Loop'], Sprint: ['Sprint_Loop'],
  Sword_A: ['Sword_Regular_A', 'Sword_Regular_A_Rec'], Sword_B: ['Sword_Regular_B', 'Sword_Regular_B_Rec'],
  Sword_C: ['Sword_Regular_C'], Sword_Heavy: ['Sword_Heavy_Combo'], Sword_Attack: ['Sword_Attack'], Sword_Dash: ['Sword_Dash'],
  Shield_OneShot: ['Shield_OneShot'], Shield_Dash: ['Shield_Dash'], Sword_Block: ['Sword_Block'],
  Punch_Jab: ['Punch_Jab'], Punch_Cross: ['Punch_Cross'], Melee_Hook: ['Melee_Hook', 'Melee_Hook_Rec'],
  Spell_Shoot: ['Spell_Simple_Shoot'], Spell_Enter: ['Spell_Simple_Enter'], OverhandThrow: ['OverhandThrow'],
  PlantSeed: ['Farm_PlantSeed'], NinjaJump_Start: ['NinjaJump_Start'], NinjaJump_Land: ['NinjaJump_Land'],
  Pistol_Shoot: ['Pistol_Shoot'], Pistol_Aim: ['Pistol_Aim_Neutral'],
  Hit_Chest: ['Hit_Chest'], Hit_Head: ['Hit_Head'], Hit_Knockback: ['Hit_Knockback'], Death: ['Death01'],
  Roll: ['Roll'], Jump_Start: ['Jump_Start'], Jump_Land: ['Jump_Land'], Dance: ['Dance_Loop'], Yes: ['Yes'],
  FoldArms: ['Idle_FoldArms_Loop'], Consume: ['Consume'],
};
const FPS = 30;

globalThis.self ??= globalThis; // GLTFLoader probes self for texture decoding (textures are ignored here)
const buf = fs.readFileSync(src);
const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
const origWarn = console.warn; console.warn = () => {};
new GLTFLoader().parse(ab, '', (g) => {
  console.warn = origWarn;
  const scene = g.scene;
  let skel;
  scene.traverse((o) => { if (o.isSkinnedMesh && !skel) skel = o.skeleton; });
  const bone = Object.fromEntries(skel.bones.map((b) => [b.name, b]));
  const mixer = new THREE.AnimationMixer(scene);
  const clipByName = (n) => g.animations.find((a) => a.name === n);
  const pose = (clip, t) => { mixer.stopAllAction(); const a = mixer.clipAction(clip); a.reset().play(); a.time = t; mixer.update(0); scene.updateMatrixWorld(true); };
  const wq = (n) => new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().extractRotation(bone[n].matrixWorld));
  const wp = (n) => new THREE.Vector3().setFromMatrixPosition(bone[n].matrixWorld);

  // rest (T-pose) with limb directions aligned to ours
  pose(clipByName('A_TPose'), 0);
  const C = {};
  for (const [ours, s] of Object.entries(MAP)) {
    const q = wq(s);
    const al = ALIGN[ours];
    if (al) {
      const dir = wp(al[0]).sub(wp(s)).normalize();
      const swing = new THREE.Quaternion().setFromUnitVectors(dir, new THREE.Vector3(...al[1]));
      q.premultiply(swing);
    }
    C[ours] = q;
  }
  const restHip = wp('pelvis');
  const hipH = restHip.y;

  const outClips = {};
  for (const [name, parts] of Object.entries(CLIPS)) {
    const frames = { q: Object.fromEntries(Object.keys(MAP).map((b) => [b, []])), hip: [], speed: [] };
    let prevHands = null;
    let dur = 0;
    for (const part of parts) {
      const clip = clipByName(part);
      if (!clip) { console.error('missing', part); continue; }
      const n = Math.max(2, Math.round(clip.duration * FPS));
      const first = dur === 0;
      for (let f = first ? 0 : 1; f <= n; f++) {
        const t = Math.min(clip.duration, f / FPS) - (f === n ? 1e-4 : 0);
        pose(clip, Math.max(0, t));
        const W = {};
        for (const [ours, s] of Object.entries(MAP)) W[ours] = wq(s).multiply(C[ours].clone().invert());
        for (const ours of Object.keys(MAP)) {
          const p = PARENT[ours];
          const local = p ? W[p].clone().invert().multiply(W[ours]) : W[ours].clone();
          frames.q[ours].push(...local.toArray().map((v) => Math.round(v * 1e4) / 1e4));
        }
        const h = wp('pelvis').sub(restHip).divideScalar(hipH);
        frames.hip.push(...h.toArray().map((v) => Math.round(v * 1e4) / 1e4));
        const hands = [wp('hand_l'), wp('hand_r')];
        frames.speed.push(prevHands ? Math.max(hands[0].distanceTo(prevHands[0]), hands[1].distanceTo(prevHands[1])) * FPS / hipH : 0);
        prevHands = hands;
      }
      dur += n / FPS;
    }
    // strike moment: fastest hand in the first 70% of the clip
    const sp = frames.speed;
    let best = 0;
    for (let i = 1; i < Math.floor(sp.length * 0.7); i++) if (sp[i] > sp[best]) best = i;
    outClips[name] = { dur: +dur.toFixed(3), impact: +(best / (sp.length - 1)).toFixed(3), q: frames.q, hip: frames.hip };
    console.log(name.padEnd(18), dur.toFixed(2) + 's', 'impact', outClips[name].impact);
  }
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, JSON.stringify({ fps: FPS, source: 'Quaternius Universal Animation Library 1+2 (CC0)', clips: outClips }));
  console.log('wrote', out, (fs.statSync(out).size / 1e6).toFixed(2) + ' MB');
}, (e) => console.error('ERR', e));
