import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { Performer, D } from './rig.js';
import { CLIPS } from './demo-clips.js';

const W = 1600, H = 900;
const canvas = document.createElement('canvas');
canvas.width = W; canvas.height = H;
document.body.appendChild(canvas);
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(1);
renderer.setSize(W, H, false);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.setScissorTest(true);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x1b2130);
scene.fog = new THREE.Fog(0x1b2130, 9, 26);
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.35;

// ground with grid
function gridTex() {
  const c = document.createElement('canvas'); c.width = c.height = 512;
  const g = c.getContext('2d');
  g.fillStyle = '#3b4352'; g.fillRect(0, 0, 512, 512);
  g.strokeStyle = 'rgba(255,255,255,0.06)'; g.lineWidth = 2;
  for (let i = 0; i <= 4; i++) { g.beginPath(); g.moveTo(i * 128, 0); g.lineTo(i * 128, 512); g.stroke(); g.beginPath(); g.moveTo(0, i * 128); g.lineTo(512, i * 128); g.stroke(); }
  g.strokeStyle = 'rgba(255,255,255,0.16)'; g.lineWidth = 4;
  g.strokeRect(0, 0, 512, 512);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(60, 60);
  t.anisotropy = 8; t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
const ground = new THREE.Mesh(new THREE.PlaneGeometry(60, 60), new THREE.MeshStandardMaterial({ map: gridTex(), roughness: 0.92 }));
ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true;
scene.add(ground);

scene.add(new THREE.HemisphereLight(0xbfd4ff, 0x2a2630, 0.75));
const key = new THREE.DirectionalLight(0xfff0dd, 2.6);
key.castShadow = true;
key.shadow.mapSize.set(2048, 2048);
key.shadow.camera.left = key.shadow.camera.bottom = -3;
key.shadow.camera.right = key.shadow.camera.top = 3;
key.shadow.camera.near = 0.5; key.shadow.camera.far = 20;
key.shadow.bias = -0.0004; key.shadow.normalBias = 0.02;
key.shadow.radius = 4;
scene.add(key, key.target);
const rim = new THREE.DirectionalLight(0x9cc0ff, 1.4);
scene.add(rim, rim.target);

// ---------------------------------------------------------------- skeleton meshes
const C = {
  bone: 0xe9e3d6, left: 0x86b6ff, right: 0xffa766, joint: 0x2b303c, spine: 0xd9d2c4,
};
const mats = {};
const mat = (c, o = {}) => (mats[c + JSON.stringify(o)] ||= new THREE.MeshStandardMaterial({ color: c, roughness: 0.42, metalness: 0.05, ...o }));
const root = new THREE.Group(); scene.add(root);
const bones = [];
function bone(get, r0, r1, color) {
  const g = new THREE.CylinderGeometry(r1, r0, 1, 18, 1);
  g.translate(0, 0.5, 0);
  const m = new THREE.Mesh(g, mat(color)); m.castShadow = true;
  const s0 = new THREE.Mesh(new THREE.SphereGeometry(r0, 18, 12), mat(color)); s0.castShadow = true;
  const s1 = new THREE.Mesh(new THREE.SphereGeometry(r1, 18, 12), mat(color)); s1.castShadow = true;
  root.add(m, s0, s1);
  bones.push({ get, m, s0, s1 });
}
const jointBalls = [];
function joint(get, r) {
  const m = new THREE.Mesh(new THREE.SphereGeometry(r, 16, 12), mat(C.joint, { roughness: 0.3 }));
  m.castShadow = true; root.add(m); jointBalls.push({ get, m });
}
const up = new THREE.Vector3(0, 1, 0);
function placeBone(b, a, c) {
  const d = c.clone().sub(a); const len = d.length();
  b.m.position.copy(a);
  b.m.quaternion.setFromUnitVectors(up, d.clone().normalize());
  b.m.scale.set(1, Math.max(len, 1e-4), 1);
  b.s0.position.copy(a); b.s1.position.copy(c);
}
for (const s of ['L', 'R']) {
  const col = s === 'L' ? C.left : C.right;
  bone((P) => [P.joints['leg' + s][0], P.joints['leg' + s][1]], 0.058, 0.044, col);
  bone((P) => [P.joints['leg' + s][1], P.joints['leg' + s][2]], 0.044, 0.032, col);
  bone((P) => [P.joints['foot' + s][0], P.joints['foot' + s][2]], 0.032, 0.026, col);
  bone((P) => [P.joints['foot' + s][1], P.joints['foot' + s][2]], 0.03, 0.026, col);
  bone((P) => [P.joints['foot' + s][2], P.joints['foot' + s][3]], 0.024, 0.016, col);
  bone((P) => [P.joints['foot' + s][0], P.joints['foot' + s][1]], 0.03, 0.03, col);
  bone((P) => [P.joints['arm' + s][0], P.joints['arm' + s][1]], 0.03, 0.036, col);
  bone((P) => [P.joints['arm' + s][1], P.joints['arm' + s][2]], 0.045, 0.034, col);
  bone((P) => [P.joints['arm' + s][2], P.joints['arm' + s][3]], 0.034, 0.026, col);
  bone((P) => [P.joints['arm' + s][3], P.joints['arm' + s][4]], 0.03, 0.024, col);
  joint((P) => P.joints['leg' + s][1], 0.047);
  joint((P) => P.joints['leg' + s][2], 0.036);
  joint((P) => P.joints['arm' + s][2], 0.038);
  joint((P) => P.joints['arm' + s][3], 0.029);
  joint((P) => P.joints['arm' + s][1], 0.047);
  joint((P) => P.joints['leg' + s][0], 0.06);
}
bone((P) => P.joints.hips, 0.06, 0.06, C.spine);
bone((P) => [P.joints.spine[0], P.joints.spine[1]], 0.05, 0.05, C.spine);
bone((P) => [P.joints.spine[1], P.joints.spine[2]], 0.05, 0.055, C.spine);
bone((P) => [P.joints.spine[2], P.joints.spine[3]], 0.055, 0.058, C.spine);
bone((P) => [P.joints.neck[0], P.joints.neck[1]], 0.05, 0.04, C.spine);
bone((P) => [P.joints.neck[1], P.joints.neck[2]], 0.036, 0.032, C.spine);
bone((P) => [P.joints.neck[0], P.joints.armL[0]], 0.045, 0.034, C.spine);
bone((P) => [P.joints.neck[0], P.joints.armR[0]], 0.045, 0.034, C.spine);
joint((P) => P.joints.spine[1], 0.056);
joint((P) => P.joints.spine[2], 0.06);
joint((P) => P.joints.pelvis, 0.06);

// rib cage + pelvis bowl volumes (translucent) so twist reads
const ribs = new THREE.Mesh(new THREE.SphereGeometry(1, 28, 18), new THREE.MeshStandardMaterial({ color: 0xcfd8ea, transparent: true, opacity: 0.22, roughness: 0.3, depthWrite: false }));
ribs.scale.set(0.15, 0.17, 0.11); root.add(ribs);
const bowl = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 14), ribs.material);
bowl.scale.set(0.15, 0.09, 0.1); root.add(bowl);

// head: ellipsoid + visor + nose so the facing is readable
const head = new THREE.Group(); root.add(head);
const skull = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 22), mat(C.bone, { roughness: 0.35 }));
skull.scale.set(0.092, 0.115, 0.102); skull.position.set(0, 0.1, 0.012); skull.castShadow = true;
const visor = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 16, Math.PI / 2 - 0.9, 1.8, 1.25, 0.42), new THREE.MeshStandardMaterial({ color: 0x0d1220, roughness: 0.15, metalness: 0.6 }));
visor.scale.set(0.096, 0.118, 0.106); visor.position.copy(skull.position);
const nose = new THREE.Mesh(new THREE.ConeGeometry(0.016, 0.04, 10), mat(C.bone));
nose.rotation.x = Math.PI / 2; nose.position.set(0, 0.075, 0.12);
head.add(skull, visor, nose);

// sword
const sword = new THREE.Group(); root.add(sword);
{
  const steel = new THREE.MeshStandardMaterial({ color: 0xdfe6ef, metalness: 0.95, roughness: 0.18 });
  const gold = new THREE.MeshStandardMaterial({ color: 0xc89b3c, metalness: 0.9, roughness: 0.3 });
  const leather = new THREE.MeshStandardMaterial({ color: 0x3a2418, roughness: 0.8 });
  const body = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 1, 4), steel);
  body.scale.set(0.024, 0.7, 0.0055); body.position.y = 0.06 + 0.35; body.rotation.y = Math.PI / 4;
  body.scale.set(0.024, 0.7, 0.024); // diamond cross-section, flattened below
  const bodyWrap = new THREE.Group(); bodyWrap.add(body); bodyWrap.scale.set(1, 1, 0.24);
  const tip = new THREE.Mesh(new THREE.CylinderGeometry(0, 0.024, 0.13, 4), steel);
  tip.rotation.y = Math.PI / 4; tip.position.y = 0.06 + 0.7 + 0.065;
  bodyWrap.add(tip);
  const guard = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.024, 0.032), gold); guard.position.y = 0.055;
  const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.017, 0.17, 12), leather); grip.position.y = -0.03;
  const pommel = new THREE.Mesh(new THREE.SphereGeometry(0.026, 14, 10), gold); pommel.position.y = -0.125;
  sword.add(bodyWrap, guard, grip, pommel);
  sword.traverse((o) => { if (o.isMesh) o.castShadow = true; });
}

// sword trail ribbon
const TRAIL = 22;
const trailGeo = new THREE.BufferGeometry();
trailGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(TRAIL * 2 * 3), 3));
trailGeo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(TRAIL * 2 * 4), 4));
{ const idx = []; for (let i = 0; i < TRAIL - 1; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); } trailGeo.setIndex(idx); }
const trail = new THREE.Mesh(trailGeo, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
trail.frustumCulled = false; scene.add(trail);
let trailHist = [];

// glow sprites for magic
function glowTex(inner = 'rgba(255,255,255,1)', mid = 'rgba(140,200,255,0.55)') {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d'); const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  gr.addColorStop(0, inner); gr.addColorStop(0.25, mid); gr.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
}
const glowT = glowTex();
const sprite = (color, op = 1) => { const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowT, color, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, opacity: op })); scene.add(s); s.visible = false; return s; };
const orbCore = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 16), new THREE.MeshBasicMaterial({ color: 0xe8f6ff }));
scene.add(orbCore); orbCore.visible = false;
const orbGlow = sprite(0x5fb0ff), orbGlow2 = sprite(0x9a6bff, 0.6);
const handGlowL = sprite(0x6cc0ff), handGlowR = sprite(0x6cc0ff);
const orbLight = new THREE.PointLight(0x7fc4ff, 0, 4, 1.6); scene.add(orbLight);
const PARTS = 70; const parts = []; for (let i = 0; i < PARTS; i++) parts.push(sprite(i % 3 ? 0x7cc8ff : 0xb38cff, 0.9));
const ring = new THREE.Mesh(new THREE.RingGeometry(0.8, 1, 48), new THREE.MeshBasicMaterial({ color: 0x8fd0ff, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
scene.add(ring); ring.visible = false;
const projTrail = []; for (let i = 0; i < 26; i++) projTrail.push(sprite(0x6ab8ff, 0.7));

// footprint marks (show that planted feet do not slide)
const marks = [];
for (let i = 0; i < 2; i++) {
  const m = new THREE.Mesh(new THREE.CircleGeometry(1, 24), new THREE.MeshBasicMaterial({ color: i ? 0xffa766 : 0x86b6ff, transparent: true, opacity: 0.0, depthWrite: false }));
  m.rotation.x = -Math.PI / 2; m.scale.set(0.05, 0.05, 1); m.position.y = 0.002; scene.add(m); marks.push(m);
}

const cams = [new THREE.PerspectiveCamera(30, (W / 2) / H, 0.1, 60), new THREE.PerspectiveCamera(30, (W / 2) / H, 0.1, 60)];

// overlay compositing
const out = document.createElement('canvas'); out.width = W; out.height = H;
const og = out.getContext('2d');

let perf = null, clip = null, camTrack = null, lastT = null;
const hash = (n) => { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };

window.setup = (name) => {
  clip = CLIPS[name];
  perf = new Performer(clip);
  // smoothed camera track of the pelvis
  const N = perf.N; const xs = [], zs = [];
  for (let i = 0; i < N; i++) { xs.push(perf.px[i]); zs.push(perf.pz[i]); }
  const sm = (a, s) => { const r = Math.ceil(s * 3), o = []; for (let i = 0; i < a.length; i++) { let S = 0, w = 0; for (let j = -r; j <= r; j++) { const k = Math.min(a.length - 1, Math.max(0, i + j)); const ww = Math.exp(-j * j / (2 * s * s)); S += a[k] * ww; w += ww; } o.push(S / w); } return o; };
  camTrack = { x: sm(xs, 60), z: sm(zs, 60) };
  trailHist = []; lastT = null;
  if (clip.magic) {
    const P = perf.pose(clip.launch.t);
    const f = new THREE.Vector3(0, 0, 1).applyQuaternion(P.chestQ); f.y = 0; f.normalize();
    clip.launch.from = P.joints.armL[4].clone().add(P.joints.armR[4]).multiplyScalar(0.5).add(f.clone().multiplyScalar(0.1));
    clip.launch.dir = new THREE.Vector3(0, 0.01, 1).normalize();
  }
  return { duration: clip.duration };
};

function updateFX(P, t) {
  const fx = P.fx;
  // magic
  const show = clip.magic;
  orbCore.visible = orbGlow.visible = orbGlow2.visible = false;
  handGlowL.visible = handGlowR.visible = false; ring.visible = false;
  parts.forEach((p) => (p.visible = false)); projTrail.forEach((p) => (p.visible = false));
  orbLight.intensity = 0;
  if (!show) return;
  const hL = P.joints.armL[4], hR = P.joints.armR[4];
  const between = hL.clone().add(hR).multiplyScalar(0.5);
  const fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(P.chestQ); fwd.y = 0; fwd.normalize();
  const charge = fx.orb || 0;
  const L = clip.launch;
  let orbPos = between.clone().add(fwd.clone().multiplyScalar(0.06 + charge * 0.25));
  let size = charge;
  let flying = false;
  if (t >= L.t) {
    const u = t - L.t;
    if (!window.__launch) window.__launch = null;
    const start = L.from; const dir = L.dir;
    orbPos = start.clone().add(dir.clone().multiplyScalar(L.speed * u));
    size = 0.11 * Math.max(0, 1 - u / 0.9);
    flying = true;
    for (let i = 0; i < projTrail.length; i++) {
      const back = i * 0.09; const s = projTrail[i];
      const dd = Math.max(0, L.speed * u - back);
      s.position.copy(start).add(dir.clone().multiplyScalar(dd));
      s.position.y += Math.sin(i * 1.7 + t * 20) * 0.01;
      const sc = (0.22 - i * 0.007) * Math.max(0, 1 - u / 0.9);
      s.scale.setScalar(Math.max(0.001, sc)); s.visible = dd > 0 && sc > 0.005; s.material.opacity = 0.6 * (1 - i / projTrail.length);
    }
    const ru = u / 0.35;
    if (ru < 1) { ring.visible = true; ring.position.copy(start); ring.lookAt(start.clone().add(dir)); ring.scale.setScalar(0.08 + ru * 0.55); ring.material.opacity = 0.9 * (1 - ru) * (1 - ru); }
  }
  if (size > 0.002) {
    const pulse = 1 + 0.08 * Math.sin(t * 38) + 0.05 * Math.sin(t * 23);
    orbCore.visible = orbGlow.visible = orbGlow2.visible = true;
    orbCore.position.copy(orbPos); orbCore.scale.setScalar(size * 0.45 * pulse);
    orbGlow.position.copy(orbPos); orbGlow.scale.setScalar(size * 4.2 * pulse);
    orbGlow2.position.copy(orbPos); orbGlow2.scale.setScalar(size * 7 * pulse);
    orbLight.position.copy(orbPos); orbLight.intensity = size * 60;
  }
  const hg = fx.handGlow || 0;
  if (hg > 0.01) {
    handGlowL.visible = handGlowR.visible = true;
    handGlowL.position.copy(hL); handGlowR.position.copy(hR);
    handGlowL.scale.setScalar(0.18 * hg); handGlowR.scale.setScalar(0.18 * hg);
  }
  // inward spiralling motes while charging
  const pc = fx.motes || 0;
  if (pc > 0.01 && !flying) {
    for (let i = 0; i < PARTS; i++) {
      const life = 0.55 + hash(i) * 0.35; const ph = ((t + hash(i + 9) * life) % life) / life;
      const r = (1 - ph) * (0.55 + hash(i + 3) * 0.5);
      const a = hash(i + 5) * 6.283 + ph * 5; const e = (hash(i + 7) - 0.5) * 2.4;
      const off = new THREE.Vector3(Math.cos(a) * Math.cos(e), Math.sin(e) * 0.7, Math.sin(a) * Math.cos(e)).multiplyScalar(r);
      parts[i].position.copy(orbPos).add(off);
      parts[i].scale.setScalar(0.045 * (0.4 + ph) * pc); parts[i].visible = true; parts[i].material.opacity = pc * Math.sin(ph * Math.PI);
    }
  }
}

function pose(t) {
  const P = perf.pose(t);
  for (const b of bones) { const [a, c] = b.get(P); placeBone(b, a, c); }
  for (const j of jointBalls) j.m.position.copy(j.get(P));
  head.position.copy(P.joints.head.pos); head.quaternion.copy(P.joints.head.q);
  ribs.position.copy(P.joints.spine[3]).add(new THREE.Vector3(0, 0.02, 0.01).applyQuaternion(P.chestQ)); ribs.quaternion.copy(P.chestQ);
  bowl.position.copy(P.joints.pelvis).add(new THREE.Vector3(0, -0.02, 0).applyQuaternion(P.pelvisQ)); bowl.quaternion.copy(P.pelvisQ);
  // sword
  sword.visible = !!P.sword;
  if (P.sword) {
    const s = P.sword; const y = s.dir, x = s.edge.clone(); const z = x.clone().cross(y).normalize(); x.copy(y.clone().cross(z));
    sword.position.copy(s.grip); sword.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z));
    const base = s.grip.clone().add(y.clone().multiplyScalar(0.72)), tip = s.grip.clone().add(y.clone().multiplyScalar(0.93));
    if (lastT !== null && Math.abs(t - lastT) > 0.05) trailHist = [];
    trailHist.unshift({ base, tip, t });
    if (trailHist.length > TRAIL) trailHist.pop();
    const pa = trailGeo.attributes.position.array, ca = trailGeo.attributes.color.array;
    for (let i = 0; i < TRAIL; i++) {
      const h = trailHist[Math.min(i, trailHist.length - 1)];
      pa.set([h.base.x, h.base.y, h.base.z, h.tip.x, h.tip.y, h.tip.z], i * 6);
      let sp = 0;
      if (i + 1 < trailHist.length) { const h2 = trailHist[i + 1]; sp = h.tip.distanceTo(h2.tip) / Math.max(1e-3, h.t - h2.t); }
      const a = Math.min(1, Math.max(0, (sp - 9) / 6)) * Math.pow(1 - i / TRAIL, 1.8) * 0.3;
      ca.set([0.55 * a, 0.75 * a, 1 * a, 0, 0.9 * a, 1 * a, 1 * a, 1], i * 8);
    }
    trailGeo.attributes.position.needsUpdate = true; trailGeo.attributes.color.needsUpdate = true;
  }
  trail.visible = !!P.sword;
  // footprint marks under planted balls
  ['L', 'R'].forEach((s, k) => {
    const f = P.feet[s]; const m = marks[k];
    const target = f.phase === 'swing' ? 0 : 0.35;
    m.material.opacity += (target - m.material.opacity) * 0.5;
    const ball = P.joints['foot' + s][2]; m.position.set(ball.x, 0.003, ball.z);
  });
  updateFX(P, t);
  lastT = t;
  return P;
}

window.frame = (t, info = {}) => {
  const P = pose(t);
  const i = perf.idx(t);
  const cx = camTrack.x[i], cz = camTrack.z[i];
  const tgt = new THREE.Vector3(cx, 0.88, cz);
  const views = clip.cams || [
    { dir: [-1, 0.12, 0.0], dist: 5.2, label: 'SIDE' },
    { dir: [0.75, 0.32, 0.9], dist: 5.2, label: '3/4 FRONT' },
  ];
  key.position.copy(tgt).add(new THREE.Vector3(3, 6, 4)); key.target.position.copy(tgt);
  rim.position.copy(tgt).add(new THREE.Vector3(-2, 3, -5)); rim.target.position.copy(tgt);
  og.fillStyle = '#000'; og.fillRect(0, 0, W, H);
  views.forEach((v, k) => {
    const cam = cams[k];
    const d = new THREE.Vector3(...v.dir).normalize();
    const vt = tgt.clone(); if (v.ty !== undefined) vt.y = v.ty;
    cam.position.copy(vt).add(d.multiplyScalar(v.dist)); cam.lookAt(vt);
    cam.fov = v.fov || 30; cam.updateProjectionMatrix();
    renderer.setViewport(k * W / 2, 0, W / 2, H); renderer.setScissor(k * W / 2, 0, W / 2, H);
    renderer.render(scene, cam);
  });
  og.drawImage(canvas, 0, 0);
  og.fillStyle = 'rgba(0,0,0,0.9)'; og.fillRect(W / 2 - 1, 0, 2, H);
  og.font = '600 22px sans-serif'; og.fillStyle = 'rgba(255,255,255,0.85)';
  og.fillText(clip.title, 24, 40);
  og.font = '500 16px sans-serif'; og.fillStyle = 'rgba(255,255,255,0.55)';
  views.forEach((v, k) => og.fillText(v.label, k * W / 2 + 24, H - 24));
  if (info.note) { og.font = '600 18px sans-serif'; og.fillStyle = 'rgba(255,214,120,0.9)'; og.fillText(info.note, W / 2 + 24, 40); }
  og.font = '500 15px monospace'; og.fillStyle = 'rgba(255,255,255,0.45)';
  og.fillText(`t ${t.toFixed(2)}s`, W - 120, H - 24);
  return out.toDataURL('image/jpeg', 0.93);
};
window.__ready = true;
