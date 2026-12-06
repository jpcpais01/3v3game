// Hand-authored humanoid rig: footstep-driven locomotion + keyframed layers.
// No mocap, no canned clips. Everything below is authored by hand.
import * as THREE from 'three';

export const D = {
  thigh: 0.43, shin: 0.42, ankleH: 0.08,
  heelZ: -0.065, ballZ: 0.135, toeZ: 0.205,
  hipX: 0.095, hipY: -0.06,
  upper: 0.29, fore: 0.265, hand: 0.085,
  spine1: 0.10, spine2: 0.13, chest: 0.14, neck: 0.17, headPivot: 0.07,
  clavX: 0.025, clavY: 0.125, shoulderX: 0.16,
  pelvisH: 0.992,
};
let LEG = D.thigh + D.shin;
let ARM = D.upper + D.fore;

/**
 * Re-proportions the rig to a hero's skeleton (rest joint positions in height-normalised units,
 * as the game's auto-rigger produces them). Everything is scaled so the leg is 0.85 units long,
 * which keeps all authored step lengths, lifts and bobs in "leg units".
 */
export function setBody(rest) {
  const v = (n) => new THREE.Vector3(...rest[n]);
  const leg = v('thigh.L').distanceTo(v('shin.L')) + v('shin.L').distanceTo(v('foot.L'));
  const s = 0.85 / leg;
  const hips = v('hips'), spine = v('spine'), chest = v('chest'), neck = v('neck'), head = v('head');
  Object.assign(D, {
    scale: s,
    thigh: v('thigh.L').distanceTo(v('shin.L')) * s,
    shin: v('shin.L').distanceTo(v('foot.L')) * s,
    ankleH: rest['foot.L'][1] * s,
    hipX: rest['thigh.L'][0] * s, hipY: (rest['thigh.L'][1] - hips.y) * s, hipZ: 0,
    spine1: (spine.y - hips.y) * s, spine2: (chest.y - spine.y) * s, chest: (neck.y - chest.y) * s,
    neck: Math.max(0.03, (head.y - neck.y) * s), headSize: Math.max(0.1, (1 - head.y) * s),
    clavOff: v('clavicle.L').sub(chest).setZ(0).multiplyScalar(s),
    shOff: v('upperArm.L').sub(v('clavicle.L')).setZ(0).multiplyScalar(s),
    upper: v('upperArm.L').distanceTo(v('foreArm.L')) * s,
    fore: v('foreArm.L').distanceTo(v('hand.L')) * s,
    hand: Math.max(0.05, v('hand.L').distanceTo(v('fingers.L')) * s * 1.8),
    pelvisH: hips.y * s - 0.012,
    restHips: hips.clone().setX(0).setZ(0).multiplyScalar(s),
  });
  LEG = D.thigh + D.shin; ARM = D.upper + D.fore;
  return D;
}
const DEG = Math.PI / 180;
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (u) => u * u * (3 - 2 * u);
const wrapPi = (a) => Math.atan2(Math.sin(a), Math.cos(a));

// ---------------------------------------------------------------- curves
const EASE = {
  lin: [(u) => u, 1, 1],
  in2: [(u) => u * u, 0, 2],
  in3: [(u) => u * u * u, 0, 3],
  out2: [(u) => 1 - (1 - u) * (1 - u), 2, 0],
  out3: [(u) => 1 - Math.pow(1 - u, 3), 3, 0],
  io: [smooth, 0, 0],
  hold: [(u) => (u < 1 ? 0 : 1), 0, 0],
};
// keys: [t, value, ease?]  ease applies to the segment that starts at this key.
// Default segments are monotone cubic (no overshoot, eases at extremes).
export function curve(keys) {
  keys = keys.slice().sort((a, b) => a[0] - b[0]);
  const n = keys.length;
  if (n === 0) return () => 0;
  if (n === 1) return () => keys[0][1];
  const T = keys.map((k) => k[0]), Y = keys.map((k) => k[1]);
  const d = [], m = new Array(n).fill(0);
  for (let i = 0; i < n - 1; i++) d.push((Y[i + 1] - Y[i]) / (T[i + 1] - T[i]));
  for (let i = 1; i < n - 1; i++) {
    if (d[i - 1] * d[i] <= 0) m[i] = 0;
    else {
      const h0 = T[i] - T[i - 1], h1 = T[i + 1] - T[i];
      const w1 = 2 * h1 + h0, w2 = h1 + 2 * h0;
      m[i] = (w1 + w2) / (w1 / d[i - 1] + w2 / d[i]);
    }
  }
  for (let i = 0; i < n - 1; i++) {
    const e = keys[i][2];
    if (e && EASE[e]) {
      m[i] = d[i] * EASE[e][1];
      m[i + 1] = d[i] * EASE[e][2];
    }
  }
  return (t) => {
    if (t <= T[0]) return Y[0];
    if (t >= T[n - 1]) return Y[n - 1];
    let i = 0;
    while (i < n - 2 && t >= T[i + 1]) i++;
    const h = T[i + 1] - T[i], u = (t - T[i]) / h;
    const e = keys[i][2];
    if (e && EASE[e]) return Y[i] + (Y[i + 1] - Y[i]) * EASE[e][0](u);
    const u2 = u * u, u3 = u2 * u;
    return (2 * u3 - 3 * u2 + 1) * Y[i] + (u3 - 2 * u2 + u) * h * m[i] +
      (-2 * u3 + 3 * u2) * Y[i + 1] + (u3 - u2) * h * m[i + 1];
  };
}

function gaussian(arr, sigmaSamples) {
  if (sigmaSamples <= 0) return arr.slice();
  const r = Math.ceil(sigmaSamples * 3), w = [];
  for (let i = -r; i <= r; i++) w.push(Math.exp(-(i * i) / (2 * sigmaSamples * sigmaSamples)));
  const out = new Array(arr.length);
  for (let i = 0; i < arr.length; i++) {
    let s = 0, ws = 0;
    for (let j = -r; j <= r; j++) {
      const k = clamp(i + j, 0, arr.length - 1);
      s += arr[k] * w[j + r]; ws += w[j + r];
    }
    out[i] = s / ws;
  }
  return out;
}

// 2nd-order spring follower: overshoot + settle (overlap / follow-through)
export function springFilter(arr, dt, omega, zeta) {
  let y = arr[0], v = 0; const out = new Array(arr.length);
  const sub = 4, h = dt / sub;
  for (let i = 0; i < arr.length; i++) {
    for (let k = 0; k < sub; k++) { const a = omega * omega * (arr[i] - y) - 2 * zeta * omega * v; v += a * h; y += v * h; }
    out[i] = y;
  }
  return out;
}

// ---------------------------------------------------------------- IK
export function twoBoneIK(root, target, a, b, pole) {
  const dir = target.clone().sub(root);
  let dist = dir.length();
  const n = dir.clone().normalize();
  const reach = clamp(dist, Math.abs(a - b) + 1e-3, a + b - 1e-4);
  const x = (a * a - b * b + reach * reach) / (2 * reach);
  const h = Math.sqrt(Math.max(0, a * a - x * x));
  const p = pole.clone().sub(n.clone().multiplyScalar(pole.dot(n)));
  if (p.lengthSq() < 1e-8) p.set(0, 0, 1).sub(n.clone().multiplyScalar(n.z));
  p.normalize();
  const mid = root.clone().add(n.clone().multiplyScalar(x)).add(p.multiplyScalar(h));
  const end = root.clone().add(n.clone().multiplyScalar(reach));
  return { mid, end, n, p: mid.clone().sub(root).sub(n.clone().multiplyScalar(x)).normalize(), stretched: dist > a + b - 1e-4 };
}

// rotation taking the rest frame (a1, a2) onto the posed frame (b1, b2) (second axes are orthogonalised)
export function frameQ([a1, a2], [b1, b2]) {
  const basis = (x, y) => { const X = x.clone().normalize(); const Y = y.clone().sub(X.clone().multiplyScalar(y.dot(X))).normalize(); const Z = X.clone().cross(Y); return new THREE.Matrix4().makeBasis(X, Y, Z); };
  const A = basis(a1, a2), B = basis(b1, b2);
  return new THREE.Quaternion().setFromRotationMatrix(B.multiply(A.transpose()));
}
const sph = (az, el) => V(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el));
const yawQ = (y) => new THREE.Quaternion().setFromAxisAngle(V(0, 1, 0), y);
const eulerQ = (x, y, z) => new THREE.Quaternion().setFromEuler(new THREE.Euler(x, y, z, 'YXZ'));

// ---------------------------------------------------------------- feet
// A foot pose: p = ankle's ground projection (world, may be lifted), yaw, pitch.
// pitch > 0: heel up, pivot at the ball.  pitch < 0: toes up, pivot at the heel.
export function footFrame(fp) {
  const pivotZ = fp.pitch >= 0 ? D.ballZ : D.heelZ;
  const q = yawQ(fp.yaw).multiply(eulerQ(fp.pitch, 0, 0));
  const qy = yawQ(fp.yaw);
  const pivotW = fp.p.clone().add(V(0, 0, pivotZ).applyQuaternion(qy));
  const local = (x, y, z) => V(x, y, z - pivotZ).applyQuaternion(q).add(pivotW);
  return { q, local };
}

class FootTrack {
  constructor(init, steps, ch, side) {
    this.side = side;
    this.ch = ch;
    this.plants = [{ t: -1e9, A: V(init.at[0], 0, init.at[1]), yaw: (init.yaw || 0) * DEG }];
    for (const s of steps) {
      const prev = this.plants[this.plants.length - 1];
      const A = V(s.at[0], 0, s.at[1]);
      const len = A.distanceTo(prev.A);
      const k = clamp(len / 0.7, 0, 1.2);
      this.plants.push({
        t: s.t, A, yaw: (s.yaw || 0) * DEG,
        swing: s.swing ?? 0.38,
        roll: s.roll ?? lerp(0.05, 0.2, clamp(len / 0.6, 0, 1)),
        lift: s.lift ?? (0.035 + 0.045 * Math.min(k, 1)),
        strike: (s.strike ?? 4 + 14 * Math.min(k, 1)) * DEG,
        toeOff: (s.toeOff ?? 8 + 30 * Math.min(k, 1)) * DEG,
        slap: s.slap ?? 0.1,
        arc: s.arc ?? 0, dip: s.dip,
        len,
      });
    }
  }
  // planted pose of plant `cur` at time t, including keyed ball pivot since it landed
  planted(cur, t) {
    let p = cur.A.clone(), yaw = cur.yaw;
    const d = (this.ch('piv' + this.side, t) - (cur.t > -1e8 ? this.ch('piv' + this.side, cur.t) : this.ch('piv' + this.side, 0))) * DEG;
    if (d) {
      const ball = p.clone().add(V(0, 0, D.ballZ).applyQuaternion(yawQ(yaw)));
      p = ball.clone().add(p.clone().sub(ball).applyQuaternion(yawQ(d)));
      yaw += d;
    }
    return { p, yaw };
  }
  // returns {p, yaw, pitch, load (0..1), phase}
  pose(t) {
    const P = this.plants;
    let k = 0;
    while (k < P.length - 1 && P[k + 1].t <= t) k++;
    const cur = P[k], next = P[k + 1];
    let { p, yaw } = this.planted(cur, t);
    let pitch = 0, load = 1, phase = 'plant';
    if (cur.t > -1e8 && t < cur.t + cur.slap) {
      const u = (t - cur.t) / cur.slap;
      pitch = -cur.strike * (1 - smooth(u));
      load = smooth(clamp((t - cur.t) / 0.12, 0, 1));
      phase = 'strike';
    } else if (cur.t > -1e8) {
      load = smooth(clamp((t - cur.t) / 0.12, 0, 1));
    }
    if (next) {
      const TO = next.t - next.swing, HO = TO - next.roll;
      if (t >= TO) {
        const st = this.planted(cur, TO);
        const u = clamp((t - TO) / next.swing, 0, 1);
        const s = u - Math.sin(2 * Math.PI * u) / (2 * Math.PI);
        p = st.p.clone().lerp(next.A, s);
        if (next.arc) {
          const dir = next.A.clone().sub(st.p); const len = dir.length() || 1;
          const side = V(dir.z / len, 0, -dir.x / len);
          p.add(side.multiplyScalar(next.arc * Math.sin(Math.PI * u)));
        }
        p.y = next.lift * Math.sin(Math.PI * Math.pow(u, 0.85));
        yaw = st.yaw + wrapPi(next.yaw - st.yaw) * smooth(clamp(u / 0.85, 0, 1));
        const heel0 = Math.max(next.toeOff, this.ch('heel' + this.side, TO) * DEG);
        pitch = curve([[0, heel0], [0.3, heel0 * 0.25], [0.55, -3 * DEG], [0.85, -next.strike * 0.8], [1, -next.strike]])(u);
        load = 0; phase = 'swing';
      } else if (t >= HO) {
        const u = (t - HO) / (TO - HO);
        pitch = next.toeOff * u * u;
        load = Math.min(load, 1 - smooth(u) * 0.9);
        phase = 'roll';
      }
    }
    if (phase === 'plant' || phase === 'roll') {
      const heel = this.ch('heel' + this.side, t);
      if (heel) pitch = Math.max(pitch, heel * DEG);
    }
    return { p, yaw, pitch, load, phase };
  }
}

// ---------------------------------------------------------------- performer
export class Performer {
  constructor(clip) {
    this.clip = clip;
    const curves = {};
    for (const [k, keys] of Object.entries(clip.ch || {})) curves[k] = curve(keys);
    const raw = (name, t) => (curves[name] ? curves[name](t) : (clip.defaults?.[name] ?? 0));
    const sdt = 1 / 120, SN = Math.ceil((clip.duration + 0.5) / sdt) + 2;
    const sprung = {};
    for (const [k, [om, ze]] of Object.entries(clip.springs || {})) {
      if (!curves[k]) continue;
      const a = []; for (let i = 0; i < SN; i++) a.push(raw(k, i * sdt));
      sprung[k] = springFilter(a, sdt, om, ze);
    }
    this.ch = (name, t = this._t) => {
      const a = sprung[name];
      if (a) { const f = clamp(t / sdt, 0, SN - 1.001), i0 = Math.floor(f); return lerp(a[i0], a[i0 + 1], f - i0); }
      return raw(name, t);
    };
    const chT = (name, t) => this.ch(name, t);
    const stepsL = clip.steps.filter((s) => s.foot === 'L'), stepsR = clip.steps.filter((s) => s.foot === 'R');
    this.feet = { L: new FootTrack(clip.init.L, stepsL, chT, 'L'), R: new FootTrack(clip.init.R, stepsR, chT, 'R') };
    this.precompute();
  }

  precompute() {
    const dt = (this.dt = 1 / 120);
    const N = (this.N = Math.ceil(this.clip.duration / dt) + 2);
    const ax = [], az = [], sx = [], sz = [], hx = [], hz = [], wl = [], dLR = [];
    let prevH = null;
    for (let i = 0; i < N; i++) {
      const t = (this._t = i * dt);
      const L = this.feet.L.pose(t), R = this.feet.R.pose(t);
      ax.push((L.p.x + R.p.x) / 2); az.push((L.p.z + R.p.z) / 2);
      let lL = L.load, lR = R.load;
      let w = lL + lR > 1e-4 ? lL / (lL + lR) : 0.5;
      w = clamp(w + this.ch('weight', t) * 0.5, 0, 1);
      wl.push(w);
      sx.push(lerp(R.p.x, L.p.x, w)); sz.push(lerp(R.p.z, L.p.z, w));
      // heading from feet (circular mean), unwrapped
      let h = Math.atan2(Math.sin(L.yaw) + Math.sin(R.yaw), Math.cos(L.yaw) + Math.cos(R.yaw));
      if (prevH !== null) h = prevH + wrapPi(h - prevH);
      prevH = h;
      hx.push(h);
      const fwd = V(Math.sin(h), 0, Math.cos(h));
      dLR.push(L.p.clone().sub(R.p).dot(fwd));
    }
    const S = (s) => s / dt;
    const sigP = this.clip.sigma ?? 0.2;
    this.heading = gaussian(hx, S(this.clip.sigmaHeading ?? 0.16));
    this.wL = gaussian(wl, S(0.06));
    const gLat = this.clip.swayLat ?? 0.42;
    const px = [], pz = [];
    for (let i = 0; i < N; i++) {
      const h = this.heading[i];
      const right = V(-Math.cos(h), 0, Math.sin(h));
      const fwd = V(Math.sin(h), 0, Math.cos(h));
      this._t = i * dt;
      const gFull = this.ch('weightFull', i * dt);
      const d = V(sx[i] - ax[i], 0, sz[i] - az[i]);
      const lat = right.clone().multiplyScalar(d.dot(right) * gLat);
      const full = d.clone().multiplyScalar(gFull);
      px.push(ax[i] + lat.x + full.x); pz.push(az[i] + lat.z + full.z);
    }
    this.px = gaussian(px, S(sigP));
    this.pz = gaussian(pz, S(sigP));
    this.dLR = gaussian(dLR, S(0.07));
    // velocity / accel in body frame
    this.vF = []; this.aF = [];
    for (let i = 0; i < N; i++) {
      const i0 = Math.max(0, i - 1), i1 = Math.min(N - 1, i + 1);
      const vx = (this.px[i1] - this.px[i0]) / ((i1 - i0) * dt), vz = (this.pz[i1] - this.pz[i0]) / ((i1 - i0) * dt);
      const h = this.heading[i];
      this.vF.push(vx * Math.sin(h) + vz * Math.cos(h));
    }
    this.vF = gaussian(this.vF, S(0.08));
    for (let i = 0; i < N; i++) {
      const i0 = Math.max(0, i - 1), i1 = Math.min(N - 1, i + 1);
      this.aF.push((this.vF[i1] - this.vF[i0]) / ((i1 - i0) * dt));
    }
    this.aF = gaussian(this.aF, S(0.1));
    // pelvis height: desired, limited by leg reach of grounded feet
    const hy = [];
    for (let i = 0; i < N; i++) {
      const t = (this._t = i * dt);
      const rot = this.pelvisQ(i, t);
      const want = D.pelvisH + this.ch('pelvisY', t) + (this.clip.heightBias ?? 0);
      let lim = 9;
      for (const side of ['L', 'R']) {
        const f = this.feet[side].pose(t);
        if (f.load <= 0.01 && f.phase === 'swing') continue;
        const ank = footFrame(f).local(0, D.ankleH, 0);
        const off = V(side === 'L' ? D.hipX : -D.hipX, D.hipY, 0).applyQuaternion(rot);
        const hip = V(this.px[i] + off.x, 0, this.pz[i] + off.z);
        const hipXZ = V(hip.x, 0, hip.z);
        const dxz = hipXZ.distanceTo(V(ank.x, 0, ank.z));
        const Lmax = LEG * 0.996;
        const y = ank.y - off.y + Math.sqrt(Math.max(0, Lmax * Lmax - dxz * dxz));
        lim = Math.min(lim, y);
      }
      // soft min
      const k = 0.01;
      const h = -k * Math.log(Math.exp(-want / k) + Math.exp(-lim / k));
      hy.push(h);
    }
    // knee give after each heel strike (weight acceptance)
    const dip = this.clip.loadDip ?? 0.012;
    if (dip) {
      for (const side of ['L', 'R']) for (const pl of this.feet[side].plants) {
        if (pl.t < -1e8 || pl.len < 0.15) continue;
        const d = dip * (pl.dip ?? 1) * clamp(pl.len / 0.6, 0, 1.6);
        for (let i = 0; i < N; i++) { const u = (i * dt - pl.t - 0.1) / 0.075; if (Math.abs(u) < 4) hy[i] -= d * Math.exp(-u * u); }
      }
    }
    this.py = gaussian(hy, S(0.03));
    // ---- secondary dynamics: torso and head react to pelvis accelerations
    const g = this.clip.dyn ?? 1;
    const vy = [], ayA = [], aLat = [];
    for (let i = 0; i < N; i++) { const i0 = Math.max(0, i - 1), i1 = Math.min(N - 1, i + 1); vy.push((this.py[i1] - this.py[i0]) / ((i1 - i0) * dt)); }
    const vys = gaussian(vy, S(0.02));
    for (let i = 0; i < N; i++) { const i0 = Math.max(0, i - 1), i1 = Math.min(N - 1, i + 1); ayA.push((vys[i1] - vys[i0]) / ((i1 - i0) * dt)); }
    const vl = [];
    for (let i = 0; i < N; i++) {
      const i0 = Math.max(0, i - 1), i1 = Math.min(N - 1, i + 1), h = this.heading[i];
      const vx = (this.px[i1] - this.px[i0]) / ((i1 - i0) * dt), vz = (this.pz[i1] - this.pz[i0]) / ((i1 - i0) * dt);
      vl.push(vx * Math.cos(h) - vz * Math.sin(h)); // + = moving to the character's left
    }
    const vls = gaussian(vl, S(0.03));
    for (let i = 0; i < N; i++) { const i0 = Math.max(0, i - 1), i1 = Math.min(N - 1, i + 1); aLat.push((vls[i1] - vls[i0]) / ((i1 - i0) * dt)); }
    const ays = gaussian(ayA, S(0.015)), als = gaussian(aLat, S(0.02));
    this.dynBend = springFilter(ays.map((a, i) => g * (0.007 * a - 0.018 * this.aF[i])), dt, 13, 0.32);
    this.dynSide = springFilter(als.map((a) => g * 0.03 * a), dt, 11, 0.35);
    this.dynHead = springFilter(ays.map((a) => g * 0.01 * a), dt, 10, 0.28);
    this.dynShoulder = springFilter(ays.map((a) => g * 0.012 * a), dt, 15, 0.3);
    // ---- walking arms as driven pendulums: upper arm lags the legs, forearm lags the upper arm
    this.arm = {};
    const amp = (this.clip.armSwing ?? 20) * DEG;
    for (const side of ['L', 'R']) {
      const opp = side === 'L' ? -1 : 1;
      const tgt = this.dLR.map((d) => amp * clamp(opp * d / 0.6, -1.3, 1.3));
      const up = springFilter(tgt, dt, 9, 0.38);
      const fo = springFilter(up, dt, 12, 0.3);
      const hand = springFilter(fo, dt, 15, 0.3);
      this.arm[side] = { up, fo, hand };
    }
  }

  idx(t) { return clamp(Math.round(t / this.dt), 0, this.N - 1); }

  pelvisQ(i, t) {
    const h = this.heading[i];
    const procYaw = -0.16 * this.dLR[i] * (this.clip.hipSwing ?? 1.4);
    const procRoll = 0.06 * (this.wL[i] - 0.5) * 2 * (this.clip.hipRoll ?? 1.35);
    const v = this.vF ? this.vF[i] : 0, a = this.aF ? this.aF[i] : 0;
    const pitch = 0.02 + 0.015 * v + 0.012 * a + this.ch('pelvisPitch', t) * DEG;
    return eulerQ(pitch, h + procYaw + this.ch('pelvisYaw', t) * DEG, procRoll + this.ch('pelvisRoll', t) * DEG);
  }

  pose(t) {
    this._t = t;
    const ch = (n) => this.ch(n, t);
    const i = this.idx(t);
    const h = this.heading[i];
    const fwd = V(Math.sin(h), 0, Math.cos(h)), right = V(-Math.cos(h), 0, Math.sin(h));
    const out = { t, joints: {}, feet: {} };
    const J = out.joints;
    // ---- pelvis
    const pq = this.pelvisQ(i, t);
    const pelvis = V(this.px[i], this.py[i], this.pz[i]);
    pelvis.add(right.clone().multiplyScalar(-ch('pelvisX'))).add(fwd.clone().multiplyScalar(ch('pelvisZ')));
    const bounce = ch('bounce');
    if (bounce) pelvis.y += bounce * (Math.sin(t * 2 * Math.PI * (this.clip.bounceHz ?? 1.5)) - 1) * 0.5;
    // breathing
    const br = Math.sin(t * 2 * Math.PI * (this.clip.breathHz ?? 0.28));
    J.pelvis = pelvis;
    // ---- spine (bend/twist/side distributed) + walk counter-rotation + inertia
    const procYaw = -0.16 * this.dLR[i] * (this.clip.hipSwing ?? 1.4);
    const counter = -procYaw * 1.9 * (this.clip.shoulderCounter ?? 1);
    const v = this.vF[i], a = this.aF[i];
    const bend = (ch('spineBend') + 2.0 * br * (this.clip.breath ?? 1)) * DEG + 0.035 * v + 0.02 * a + this.dynBend[i];
    const twist = ch('spineTwist') * DEG + counter;
    const side = ch('spineSide') * DEG - 0.05 * (this.wL[i] - 0.5) * 2 * (this.clip.hipRoll ?? 1.35) + this.dynSide[i];
    // hips -> spine -> chest -> neck: each joint's rotation drives the segment above it (game bones)
    const spineQ = pq.clone().multiply(eulerQ(bend * 0.45, twist * 0.42, side * 0.45));
    const chestQ = spineQ.clone().multiply(eulerQ(bend * 0.55, twist * 0.58, side * 0.55));
    const spinePt = pelvis.clone().add(V(0, D.spine1, 0).applyQuaternion(pq));
    const chestPt = spinePt.clone().add(V(0, D.spine2, 0).applyQuaternion(spineQ));
    const neckPt = chestPt.clone().add(V(0, D.chest, 0).applyQuaternion(chestQ));
    J.spine = [pelvis.clone(), spinePt, chestPt, neckPt];
    const chestTop = chestPt;
    const neckBase = neckPt;
    const lead = this.heading[this.idx(t + (this.clip.lookLead ?? 0.35))] - h;
    const lookYaw = h + clamp(lead, -1.2, 1.2) * (this.clip.lookLeadGain ?? 1) + ch('lookYaw') * DEG;
    const lookPitch = (ch('lookPitch') + (this.clip.lookPitch ?? -6)) * DEG;
    let ly = lookYaw, lp = lookPitch;
    if (this.clip.lookAt) {
      const la = V(...this.clip.lookAt).sub(neckBase);
      const w = this.clip.defaults?.lookAtW ?? 1;
      ly = lerp(lookYaw, Math.atan2(la.x, la.z) + ch('lookYaw') * DEG, w);
      lp = lerp(lookPitch, -Math.atan2(la.y, Math.hypot(la.x, la.z)) + ch('lookPitch') * DEG, w);
    }
    const desired = eulerQ(lp, ly, 0);
    const rel = chestQ.clone().invert().multiply(desired);
    const relS = new THREE.Quaternion().slerp(rel, this.clip.headStab ?? 0.72).multiply(eulerQ(this.dynHead[i], 0, 0));
    const neckQ = chestQ.clone().multiply(new THREE.Quaternion().slerp(relS, 0.45));
    const headQ = chestQ.clone().multiply(relS);
    const neckTop = neckBase.clone().add(V(0, D.neck, 0).applyQuaternion(neckQ));
    J.neck = [chestTop, neckBase, neckTop];
    const W = (out.W = { hips: pq.clone(), spine: spineQ.clone(), chest: chestQ.clone(), neck: neckQ.clone(), head: headQ.clone() });
    J.head = { pos: neckTop.clone(), q: headQ };
    out.chestQ = chestQ; out.pelvisQ = pq; out.headQ = headQ;
    // ---- legs
    for (const s of ['L', 'R']) {
      const fp = this.feet[s].pose(t);
      const ff = footFrame(fp);
      const ank = ff.local(0, D.ankleH, 0);
      const hip = pelvis.clone().add(V(s === 'L' ? D.hipX : -D.hipX, D.hipY, D.hipZ || 0).applyQuaternion(pq));
      const ffwd = V(0, 0, 1).applyQuaternion(yawQ(fp.yaw));
      const pfwd = V(0, 0, 1).applyQuaternion(pq);
      const out_ = V(s === 'L' ? 1 : -1, 0, 0).applyQuaternion(pq);
      const pole = ffwd.multiplyScalar(0.65).add(pfwd.multiplyScalar(0.35)).add(out_.multiplyScalar(0.12 + (this.clip.kneeOut ?? 0)));
      const ik = twoBoneIK(hip, ank, D.thigh, D.shin, pole);
      // move foot so the ankle sits where IK reached
      const shift = ik.end.clone().sub(ank);
      const heel = ff.local(0, 0.02, D.heelZ).add(shift);
      const ball = ff.local(0, 0.015, D.ballZ).add(shift);
      let toe = ff.local(0, 0.012, D.toeZ).add(shift);
      if (toe.y < 0.012 && ball.y > 0.012) { // toe joint bends to stay on the ground
        const dxz = V(toe.x - ball.x, 0, toe.z - ball.z).normalize();
        const L = D.toeZ - D.ballZ;
        const dy = ball.y - 0.012;
        if (dy < L) toe = ball.clone().add(dxz.multiplyScalar(Math.sqrt(L * L - dy * dy))).setY(0.012);
      }
      J['leg' + s] = [hip, ik.mid, ik.end];
      { // bone frames: (bone direction, knee hinge axis); rest = (-Y, +X)
        const hinge = ik.p.clone().cross(ik.n).normalize();
        W['thigh.' + s] = frameQ([V(0, -1, 0), V(1, 0, 0)], [ik.mid.clone().sub(hip).normalize(), hinge]);
        W['shin.' + s] = frameQ([V(0, -1, 0), V(1, 0, 0)], [ik.end.clone().sub(ik.mid).normalize(), hinge]);
        W['foot.' + s] = ff.q.clone();
      }
      J['foot' + s] = [ik.end, heel, ball, toe];
      out.feet[s] = fp;
    }
    J.hips = [J.legL[0], J.legR[0]];
    // ---- arms
    const swingAmp = (this.clip.armSwing ?? 18) * DEG;
    for (const s of ['L', 'R']) {
      const sg = s === 'L' ? 1 : -1;
      const clavQ = chestQ.clone().multiply(eulerQ(0, -sg * (ch('prot' + s) * DEG + 0.25 * this.arm[s].up[i] * (1 - ch('ik' + s))), sg * (ch('shrug' + s) * DEG - this.dynShoulder[i])));
      const clav = chestTop.clone().add(V(sg * D.clavOff.x, D.clavOff.y, 0).applyQuaternion(chestQ));
      const sh = clav.clone().add(V(sg * D.shOff.x, D.shOff.y, 0).applyQuaternion(clavQ));
      W['clavicle.' + s] = clavQ.clone();
      // walking FK target
      const iOpp = this.idx(t - 0.07);
      const opp = s === 'L' ? -1 : 1; // left arm goes forward when right foot is forward (dLR<0)
      const A = this.arm[s];
      const swU = A.up[i], swF = A.fo[i];
      const sw = swU / ((this.clip.armSwing ?? 20) * DEG);
      const th = swU + (this.clip.armFwd ?? 5) * DEG;
      // elbow: relaxed bend, more when forward, plus drag of the forearm behind the upper arm
      const ph = (16 + 10 * Math.max(0, sw)) * DEG + Math.max(-6 * DEG, (swF - swU) * 1.4) + this.dynShoulder[i] * 0.5;
      const abd = (10 + ch('abd' + s)) * DEG;
      const down = V(0, -1, 0);
      const up_ = down.clone().applyQuaternion(eulerQ(-th, 0, sg * abd));
      const fo_ = down.clone().applyQuaternion(eulerQ(-(th + ph), sg * 1 * DEG, sg * abd * 0.5));
      const fkHand = up_.clone().multiplyScalar(D.upper).add(fo_.clone().multiplyScalar(D.fore)).applyQuaternion(chestQ).add(sh);
      const fkPole = V(sg * 0.35, -0.1, -1).applyQuaternion(chestQ);
      // keyed IK target (spherical around the shoulder, chest frame)
      const w = ch('ik' + s);
      let target = fkHand, pole = fkPole;
      if (w > 0) {
        const tgt = sph(ch('az' + s) * DEG, ch('el' + s) * DEG).multiplyScalar(ch('reach' + s) * ARM).applyQuaternion(chestQ).add(sh);
        const pl = sph(ch('poleAz' + s) * DEG, ch('poleEl' + s) * DEG).applyQuaternion(chestQ);
        target = fkHand.clone().lerp(tgt, w);
        pole = fkPole.clone().lerp(pl, w).normalize();
      }
      const ik = twoBoneIK(sh, target, D.upper, D.fore, pole);
      const foreDir = ik.end.clone().sub(ik.mid).normalize();
      let handDir = foreDir.clone();
      if (w < 1) { // wrist drag in the walk
        const lag = (this.arm[s].hand[i] - this.arm[s].fo[i]) * 1.6 * (1 - w);
        const axis = V(1, 0, 0).applyQuaternion(chestQ);
        handDir.applyAxisAngle(axis, -lag + 6 * DEG * (1 - w));
      }
      const hw = ch('handW' + s);
      if (hw > 0) {
        const hd = sph(ch('handAz' + s) * DEG, ch('handEl' + s) * DEG).applyQuaternion(chestQ);
        handDir.lerp(hd, hw).normalize();
      }
      const handEnd = ik.end.clone().add(handDir.clone().multiplyScalar(D.hand));
      J['arm' + s] = [clav, sh, ik.mid, ik.end, handEnd];
      { // (bone direction, elbow hinge); rest L = (+X, -Y), R = (-X, +Y). hand: (direction, thumb)
        const hinge = ik.p.clone().cross(ik.n).normalize();
        const rd = V(sg, 0, 0), rh = V(0, -sg, 0);
        W['upperArm.' + s] = frameQ([rd, rh], [ik.mid.clone().sub(sh).normalize(), hinge]);
        W['foreArm.' + s] = frameQ([rd, rh], [foreDir.clone(), hinge]);
        out['hinge' + s] = hinge;
        let thumb = hinge.clone().cross(foreDir);
        const tw = ch('thumbW' + s);
        if (tw > 0) thumb.lerp(sph(ch('thumbAz' + s) * DEG, ch('thumbEl' + s) * DEG).applyQuaternion(chestQ), tw);
        out['thumb' + s] = thumb;
        W['hand.' + s] = frameQ([rd, V(0, 0, 1)], [handDir.clone(), thumb]);
      }
      out['fore' + s] = foreDir;
    }
    // ---- shield (left forearm): twist the forearm about its own axis so the shield faces where keyed
    if (this.clip.shield) {
      const S = this.clip.shield;
      const fd = out.foreL;
      const Q0 = W['foreArm.L'];
      const face0 = S.zL.clone().applyQuaternion(Q0);
      const F = sph(ch('shAz') * DEG, ch('shEl') * DEG).applyQuaternion(this.clip.shieldSpace === 'pelvis' ? pq : chestQ);
      const pa = face0.clone().sub(fd.clone().multiplyScalar(face0.dot(fd)));
      const pb = F.clone().sub(fd.clone().multiplyScalar(F.dot(fd)));
      if (pa.lengthSq() > 1e-6 && pb.lengthSq() > 1e-6) {
        pa.normalize(); pb.normalize();
        const ang = Math.atan2(pa.clone().cross(pb).dot(fd), pa.dot(pb));
        const tq = new THREE.Quaternion().setFromAxisAngle(fd, ang);
        W['foreArm.L'] = tq.clone().multiply(Q0);
        // fist in line with the forearm, gripping the shield's strap
        W['hand.L'] = tq.clone().multiply(W['hand.L']);
      }
      out.shield = { q: W['foreArm.L'].clone(), pos: J.armL[3].clone(), S };
    }
    // ---- blades (sword in the right hand, daggers in either): blade direction keyed, constrained by the wrist.
    // Right uses bladeAz/bladeEl, left bladeAzL/bladeElL.
    for (const s of ['R', 'L']) {
      if (!(s === 'R' ? this.clip.sword : this.clip.swordL)) continue;
      const fd = out['fore' + s];
      const suf = s === 'R' ? '' : 'L';
      let bd = sph(ch('bladeAz' + suf) * DEG, ch('bladeEl' + suf) * DEG).applyQuaternion(chestQ).normalize();
      const ang = Math.acos(clamp(bd.dot(fd), -1, 1));
      const lo = (this.clip.wristLo ?? 50) * DEG, hi = 118 * DEG;
      if (ang < lo || ang > hi) {
        const target = clamp(ang, lo, hi);
        let axis = fd.clone().cross(bd);
        if (axis.lengthSq() < 1e-8) axis = V(0, 1, 0).cross(fd);
        axis.normalize();
        bd = fd.clone().applyAxisAngle(axis, target);
      }
      // keep the blade tip above the floor
      const arm = J['arm' + s];
      const wrist = arm[3];
      const SL = this.clip.swordLen ?? 0.95;
      const tipY = wrist.y + bd.y * SL;
      if (tipY < 0.06) {
        const ny = (0.06 - wrist.y) / SL;
        const hz = V(bd.x, 0, bd.z); const hl = hz.length() || 1;
        const k = Math.sqrt(Math.max(0, 1 - ny * ny)) / hl;
        bd.set(bd.x * k, ny, bd.z * k).normalize();
      }
      const grip = wrist.clone().add(fd.clone().multiplyScalar(0.055)).add(bd.clone().multiplyScalar(-0.01));
      // the fist lies across the handle: the hand points along the forearm bent at the wrist until it is
      // square to the blade (so the game's weapon, which runs along the hand's thumb axis, follows bd exactly)
      const hd = fd.clone().sub(bd.clone().multiplyScalar(fd.dot(bd))).normalize();
      arm[4] = wrist.clone().add(hd.multiplyScalar(D.hand));
      W['hand.' + s] = frameQ([V(s === 'R' ? -1 : 1, 0, 0), V(0, 0, 1)], [arm[4].clone().sub(wrist).normalize(), bd.clone()]);
      out[s === 'R' ? 'sword' : 'swordL'] = { grip, dir: bd, edge: fd.clone().sub(bd.clone().multiplyScalar(fd.dot(bd))).normalize() };
    }
    out.fx = {};
    for (const k of this.clip.fxChannels || []) out.fx[k] = ch(k);
    return out;
  }
}

// ---------------------------------------------------------------- export to the game skeleton
const PARENT = {
  hips: null, spine: 'hips', chest: 'spine', neck: 'chest', head: 'neck',
  'clavicle.L': 'chest', 'upperArm.L': 'clavicle.L', 'foreArm.L': 'upperArm.L', 'hand.L': 'foreArm.L',
  'clavicle.R': 'chest', 'upperArm.R': 'clavicle.R', 'foreArm.R': 'upperArm.R', 'hand.R': 'foreArm.R',
  'thigh.L': 'hips', 'shin.L': 'thigh.L', 'foot.L': 'shin.L',
  'thigh.R': 'hips', 'shin.R': 'thigh.R', 'foot.R': 'shin.R',
};
/** Samples a performer into the game's clip format: local bone quaternions (T-pose rest = identity) + hip offsets / hip height. */
export function bake(perf, { fps = 30, from = 0, to = perf.clip.duration, impact, loop = false, travel } = {}) {
  const q = {}; const hip = [];
  for (const b of Object.keys(PARENT)) q[b] = [];
  const H = D.restHips.y;
  const n = Math.round((to - from) * fps) + 1;
  const prev = {};
  for (let i = 0; i < n; i++) {
    const P = perf.pose(from + i / fps);
    for (const [b, par] of Object.entries(PARENT)) {
      const w = P.W[b];
      const l = par ? P.W[par].clone().invert().multiply(w) : w.clone();
      if (prev[b] && prev[b].dot(l) < 0) l.set(-l.x, -l.y, -l.z, -l.w);
      prev[b] = l;
      q[b].push(+l.x.toFixed(4), +l.y.toFixed(4), +l.z.toFixed(4), +l.w.toFixed(4));
    }
    const p = P.joints.pelvis;
    hip.push(+(p.x / H).toFixed(5), +((p.y - H) / H).toFixed(5), +(p.z / H).toFixed(5));
  }
  const dur = (n - 1) / fps;
  if (travel) {
    // a dash the game itself moves the hero through: take the ground travel out of the hips over [t0, t1]
    // (the whole net displacement of the clip is taken out, so it ends exactly where it started)
    const [t0, t1] = travel;
    const at = (t) => { const P = perf.pose(t); return P.joints.pelvis.clone(); };
    const a = at(from), b = at(to);
    for (let i = 0; i < n; i++) {
      const t = from + i / fps;
      const u = clamp((t - t0) / (t1 - t0), 0, 1);
      hip[i * 3] = +(hip[i * 3] - (b.x - a.x) * u / H).toFixed(5);
      hip[i * 3 + 2] = +(hip[i * 3 + 2] - (b.z - a.z) * u / H).toFixed(5);
    }
  }
  let travelLen = 0;
  if (loop) {
    // seamless cycle: remove the ground travel from the hips (the game moves the hero) and spread any
    // residual mismatch between the first and last frame across the cycle
    const dx = hip[(n - 1) * 3] - hip[0], dz = hip[(n - 1) * 3 + 2] - hip[2], dy = hip[(n - 1) * 3 + 1] - hip[1];
    for (let i = 0; i < n; i++) {
      const u = i / (n - 1);
      hip[i * 3] = +(hip[i * 3] - dx * u - hip[0] * 0).toFixed(5);
      hip[i * 3 + 1] = +(hip[i * 3 + 1] - dy * u).toFixed(5);
      hip[i * 3 + 2] = +(hip[i * 3 + 2] - dz * u).toFixed(5);
    }
    if (Math.hypot(dx, dz) > 0.05) { // a travelling cycle: centre the body over the hero's origin
      let mx = 0, mz = 0;
      for (let i = 0; i < n - 1; i++) { mx += hip[i * 3] / (n - 1); mz += hip[i * 3 + 2] / (n - 1); }
      for (let i = 0; i < n; i++) { hip[i * 3] = +(hip[i * 3] - mx).toFixed(5); hip[i * 3 + 2] = +(hip[i * 3 + 2] - mz).toFixed(5); }
    }
    let worst = 0;
    for (const b of Object.keys(q)) {
      const a = q[b];
      const first = new THREE.Quaternion(a[0], a[1], a[2], a[3]);
      const last = new THREE.Quaternion(a[(n - 1) * 4], a[(n - 1) * 4 + 1], a[(n - 1) * 4 + 2], a[(n - 1) * 4 + 3]);
      worst = Math.max(worst, 2 * Math.acos(Math.min(1, Math.abs(first.dot(last)))));
      const c = last.clone().invert().multiply(first);
      const I = new THREE.Quaternion();
      for (let i = 0; i < n; i++) {
        const qi = new THREE.Quaternion(a[i * 4], a[i * 4 + 1], a[i * 4 + 2], a[i * 4 + 3]);
        qi.multiply(I.clone().slerp(c, i / (n - 1)));
        if (i === n - 1) qi.copy(first);
        a.splice(i * 4, 4, +qi.x.toFixed(4), +qi.y.toFixed(4), +qi.z.toFixed(4), +qi.w.toFixed(4));
      }
    }
    travelLen = Math.hypot(dx, dz);
    console.log('   loop seam residual', (worst * 180 / Math.PI).toFixed(1) + '°', 'travel', dx.toFixed(3), dz.toFixed(3));
  }
  return { dur, impact: impact !== undefined ? (impact - from) / dur : 0.5, q, hip, ...(travelLen > 0.05 ? { speed: +(travelLen / dur).toFixed(4) } : {}) };
}
