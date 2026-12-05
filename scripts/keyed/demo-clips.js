// Hand-authored clips. Positions in metres, angles in degrees, times in seconds.
// Character starts at the origin facing +Z; +X is the character's left.

// path made of straight lines and arcs. returns s -> {x, z, yaw(deg)}
function makePath(start, segs) {
  const pts = [];
  let x = start.x, z = start.z, yaw = start.yaw * Math.PI / 180;
  const ds = 0.005;
  pts.push({ x, z, yaw });
  for (const sg of segs) {
    const n = Math.ceil(sg.len / ds);
    for (let i = 0; i < n; i++) {
      if (sg.turn) yaw += (sg.turn * Math.PI / 180) / n;
      x += Math.sin(yaw) * (sg.len / n); z += Math.cos(yaw) * (sg.len / n);
      pts.push({ x, z, yaw });
    }
  }
  return (s) => {
    const p = pts[Math.min(pts.length - 1, Math.max(0, Math.round(s / ds)))];
    return { x: p.x, z: p.z, yaw: p.yaw * 180 / Math.PI };
  };
}
const arcLen = (r, deg) => Math.abs(r * deg * Math.PI / 180);

function stepsAlong(path, { s, t, first = 'L', width = 0.095, extra = [] }) {
  const out = [];
  let foot = first;
  for (let k = 0; k < s.length; k++) {
    const p = path(s[k]);
    const y = p.yaw * Math.PI / 180;
    const left = [Math.cos(y), -Math.sin(y)];
    const sg = foot === 'L' ? 1 : -1;
    out.push({ foot, t: t[k], at: [p.x + left[0] * width * sg, p.z + left[1] * width * sg], yaw: p.yaw + sg * 7, ...(extra[k] || {}) });
    foot = foot === 'L' ? 'R' : 'L';
  }
  return out;
}
const cumsum = (start, arr) => { let a = start; return arr.map((v) => (a += v)); };

// ------------------------------------------------------------------ WALK
function walkClip() {
  const path = makePath({ x: 0, z: 0, yaw: 0 }, [{ len: 20 }]);
  const inc = [0.42, 0.62, 0.68, 0.7, 0.7, 0.7, 0.7, 0.7, 0.7, 0.68, 0.6, 0.42, 0.0];
  // last footprint lands beside the previous one (stop)
  const s = cumsum(0, inc);
  s[s.length - 1] = s[s.length - 2];
  const T0 = 1.25, P = 0.53;
  const t = inc.map((_, k) => T0 + k * P + (k === 0 ? 0 : 0.04) + (k >= inc.length - 2 ? (k - inc.length + 3) * 0.06 : 0));
  const extra = inc.map((v, k) => (k === 0 ? { swing: 0.42, roll: 0.16 } : k === inc.length - 1 ? { swing: 0.42, lift: 0.04 } : {}));
  const steps = stepsAlong(path, { s, t, first: 'L', extra });
  return {
    title: 'Walk cycle  (hand-keyed, no mocap)',
    duration: t[t.length - 1] + 1.6,
    init: { L: { at: [0.095, 0], yaw: 4 }, R: { at: [-0.095, 0], yaw: -4 } },
    steps,
    ch: {
      // shift weight onto the right foot before the first step (anticipation)
      // relaxed contrapposto idle (weight on the left), shift onto the right before the first step
      weight: [[0, 0.32], [0.6, 0.3], [1.0, -0.5], [1.35, -0.3], [1.6, 0], [t[t.length - 1] + 0.25, 0], [t[t.length - 1] + 0.9, 0.3]],
      pelvisY: [[0, -0.005], [0.7, -0.005], [0.95, -0.017], [1.3, 0], [t[t.length - 1] + 0.1, 0], [t[t.length - 1] + 0.3, -0.012], [t[t.length - 1] + 0.7, -0.004]],
    },
    armSwing: 17,
  };
}

// ------------------------------------------------------------------ TURN
function turnClip() {
  // walk forward, curve 90 deg left, walk on, stop; then turn 180 in place to the right
  const R = 1.35;
  const path = makePath({ x: 0, z: 0, yaw: 0 }, [{ len: 1.7 }, { len: arcLen(R, 90), turn: 90 }, { len: 6 }]);
  const inc = [0.42, 0.62, 0.66, 0.66, 0.64, 0.62, 0.62, 0.64, 0.66, 0.6, 0.45, 0];
  const s = cumsum(0, inc); s[s.length - 1] = s[s.length - 2];
  const T0 = 0.8, P = 0.53;
  const t = inc.map((_, k) => T0 + k * P + (k ? 0.04 : 0) + (k >= inc.length - 2 ? (k - inc.length + 3) * 0.06 : 0));
  const extra = inc.map((v, k) => (k === 0 ? { swing: 0.42, roll: 0.16 } : k === inc.length - 1 ? { swing: 0.42, lift: 0.04 } : {}));
  const steps = stepsAlong(path, { s, t, first: 'L', extra });
  // final standing spot and facing
  const end = path(s[s.length - 1]);
  const y0 = end.yaw; // facing +X (90)
  const cx = end.x, cz = end.z;
  const place = (yawDeg, side, w = 0.1, fwd = 0) => {
    const y = yawDeg * Math.PI / 180; const sg = side === 'L' ? 1 : -1;
    return [cx + Math.cos(y) * w * sg + Math.sin(y) * fwd, cz - Math.sin(y) * w * sg + Math.cos(y) * fwd];
  };
  const tt = t[t.length - 1] + 1.0; // start of in-place turn (head leads first)
  // turning right (clockwise): right foot opens, left foot swings around, right foot squares up
  steps.push(
    { foot: 'R', t: tt + 0.62, at: place(y0 - 80, 'R', 0.13, -0.08), yaw: y0 - 85, swing: 0.36, roll: 0.08, lift: 0.045, strike: 6, toeOff: 14 },
    { foot: 'L', t: tt + 1.08, at: place(y0 - 165, 'L', 0.1, 0.02), yaw: y0 - 170, swing: 0.4, roll: 0.06, lift: 0.06, strike: 8, toeOff: 16, arc: 0.06 },
    { foot: 'R', t: tt + 1.5, at: place(y0 - 180, 'R', 0.1, 0.0), yaw: y0 - 184, swing: 0.34, roll: 0.06, lift: 0.04, strike: 5, toeOff: 10 },
  );
  return {
    title: 'Walk + turn  (curved path, then 180° turn in place)',
    cams: [{ dir: [-0.35, 0.5, -1], dist: 4.9, label: 'HIGH 3/4' }, { dir: [1, 0.12, -0.15], dist: 4.7, label: 'SIDE (fixed camera)' }],
    duration: tt + 3.0,
    sigmaHeading: 0.12,
    init: { L: { at: [0.095, 0], yaw: 4 }, R: { at: [-0.095, 0], yaw: -4 } },
    steps,
    ch: {
      weight: [[0, 0], [0.35, 0], [0.6, -0.5], [0.9, -0.3], [1.15, 0],
        // in-place turn: weight to the left foot so the right can open, then across
        [tt + 0.05, 0], [tt + 0.25, 0.55], [tt + 0.62, 0.3], [tt + 0.8, -0.5], [tt + 1.08, -0.1], [tt + 1.3, 0.2], [tt + 1.6, 0]],
      // head leads the turn: eyes/head go first, body follows
      lookYaw: [[tt - 0.1, 0], [tt + 0.28, -62], [tt + 0.7, -40], [tt + 1.05, -12], [tt + 1.5, 0]],
      pelvisY: [[tt, 0], [tt + 0.3, -0.02], [tt + 1.2, -0.02], [tt + 1.7, 0]],
    },
    lookLead: 0.45,
  };
}


// ------------------------------------------------------------------ SWORD
// Right-handed diagonal slash with a lunge. Arms are IK targets in chest space
// (azimuth: 0 = forward, + = character's left; elevation: + = up; reach: 0..1 of arm length)
function swordClip() {
  const A = 0.55;          // anticipation start
  const C = 1.02;          // cocked (top of wind-up)
  const S = 1.10;          // strike starts
  const I = 1.225;         // impact zone (blade crossing the centre line)
  const F = 1.42;          // follow-through end
  const R = 2.05;          // recovery starts
  const E = 2.85;          // back in guard
  const guard = { azR: 4, elR: -38, reachR: 0.74, azL: -8, elL: -42, reachL: 0.62, bladeAz: 12, bladeEl: 48 };
  return {
    title: 'Sword attack  (anticipation, lunge, follow-through)',
    duration: 3.6,
    sword: true,
    cams: [{ dir: [-0.9, 0.22, 0.55], dist: 5.6, ty: 1.0, label: '3/4 FRONT-RIGHT' }, { dir: [0.75, 0.62, -0.7], dist: 5.8, ty: 0.95, label: 'HIGH BACK (game camera)' }],
    lookAt: [0.05, 1.45, 3.0],
    hipSwing: 0.6, hipRoll: 1.2, shoulderCounter: 0.3, breath: 0.8, headStab: 0.55, dyn: 1.3, bounceHz: 1.35,
    // springs: [stiffness (rad/s), damping ratio] -> overlap, overshoot and settle on every keyed channel
    springs: {
      azR: [30, 0.5], elR: [30, 0.5], reachR: [30, 0.6],
      bladeAz: [22, 0.36], bladeEl: [22, 0.36],
      azL: [12, 0.38], elL: [12, 0.38], reachL: [14, 0.45],
      spineTwist: [17, 0.5], spineBend: [14, 0.42], spineSide: [13, 0.42],
      pelvisYaw: [22, 0.55], pelvisY: [17, 0.38], pelvisPitch: [15, 0.5], pelvisZ: [18, 0.5],
      lookPitch: [10, 0.45], poleAzR: [20, 0.7], poleElR: [20, 0.7], poleAzL: [14, 0.6], poleElL: [14, 0.6],
      shrugR: [16, 0.45], protR: [16, 0.45],
    },
    init: { L: { at: [0.12, 0.17], yaw: 14 }, R: { at: [-0.15, -0.2], yaw: -38 } },
    steps: [
      // lunge: the front foot reaches forward just as the hips start to fire
      { foot: 'L', t: S + 0.06, at: [0.15, 0.6], yaw: 6, swing: 0.2, roll: 0.05, lift: 0.07, strike: 14, toeOff: 12, slap: 0.07, dip: 2.2 },
      // recovery: the rear foot gathers back into stance
      { foot: 'R', t: R + 0.42, at: [-0.15, 0.32], yaw: -36, swing: 0.32, roll: 0.1, lift: 0.05, strike: 6, toeOff: 20 },
    ],
    defaults: { ikR: 1, ikL: 1 },
    ch: {
      ikR: [[0, 1]], ikL: [[0, 1]],
      // live combat idle: knees pump lightly, settles out during the action
      bounce: [[0, 0.014], [A - 0.05, 0.014], [A + 0.15, 0], [R + 0.5, 0], [E + 0.2, 0.014]],
      // ---- weight and hips
      weight: [[0, 0.15], [A, 0.15], [C - 0.08, -0.75], [S, -0.7], [S + 0.08, 0.2], [I, 0.85], [F, 0.9], [R, 0.75], [R + 0.25, 0.9], [R + 0.42, 0.4], [E, 0.15]],
      weightFull: [[0, 0.1], [A, 0.1], [C, 0.45], [S, 0.45], [I, 0.55], [F, 0.6], [R, 0.5], [E, 0.1]],
      pelvisY: [[0, -0.05], [A, -0.05], [A + 0.1, -0.035], [C, -0.075], [S, -0.08], [I, -0.1], [F + 0.06, -0.12], [F + 0.25, -0.105], [R, -0.105], [R + 0.3, -0.07], [E, -0.05]],
      pelvisYaw: [[0, -12], [A, -12], [A + 0.08, -9], [C, -38], [S, -38], [S + 0.1, 0, 'out2'], [I, 8], [F, 18], [F + 0.2, 16], [R, 15], [R + 0.45, -6], [E, -12]],
      pelvisPitch: [[0, 0], [C, -2], [I, 6], [F, 9], [R, 8], [E, 0]],
      pelvisZ: [[0, 0], [A, 0], [C, -0.03], [S, -0.02], [I, 0.05], [F, 0.08], [R, 0.07], [E, 0]],
      // ---- spine: chest lags the hips (successive breaking of joints)
      spineTwist: [[0, 18], [A, 18], [A + 0.08, 22], [C, -28], [S + 0.02, -30], [S + 0.11, -14, 'in2'], [I, 10], [F, 30], [F + 0.25, 24], [R, 22], [R + 0.45, 14], [E, 18]],
      spineBend: [[0, 4], [A, 4], [C, -6], [S, -6], [I, 12], [F, 17], [F + 0.25, 14], [R, 14], [R + 0.4, 8], [E, 4]],
      spineSide: [[0, 0], [A, 0], [C, 10], [S, 10], [I, -6], [F, -14], [F + 0.25, -10], [R, -9], [E, 0]],
      lookPitch: [[0, 0], [I, 4], [F, 6], [E, 0]],
      // ---- sword arm: wind up high behind the right shoulder, slash across to low-left
      azR: [[0, guard.azR], [A, guard.azR], [A + 0.1, 12], [C, -58], [S, -62], [S + 0.07, -36, 'in2'], [I, 14], [I + 0.07, 36], [F, 40], [F + 0.2, 38], [R, 37], [R + 0.5, 10], [E, guard.azR]],
      elR: [[0, guard.elR], [A, guard.elR], [A + 0.1, -44], [C, 52], [S, 56], [S + 0.07, 44, 'in2'], [I, 4], [I + 0.07, -22], [F, -30], [F + 0.2, -26], [R, -27], [R + 0.5, -34], [E, guard.elR]],
      reachR: [[0, guard.reachR], [A, guard.reachR], [C, 0.62], [S, 0.6], [I - 0.04, 0.93], [I + 0.05, 0.98], [F, 0.99], [F + 0.2, 0.96], [R, 0.96], [E, guard.reachR]],
      poleAzR: [[0, -105], [A, -105], [C, -85], [S, -85], [I, -60], [F, -20], [R, -30], [E, -105]],
      poleElR: [[0, -40], [A, -40], [C, 30], [S, 30], [I, -10], [F, -40], [R, -40], [E, -40]],
      // blade trails the hand on the way in, then the wrist snaps it through
      bladeAz: [[0, guard.bladeAz], [A, guard.bladeAz], [A + 0.1, 20], [C, 168], [S, 172], [S + 0.08, 135], [I - 0.03, 40, 'in2'], [I + 0.04, 46], [F, 52], [F + 0.2, 50], [R, 50], [R + 0.5, 25], [E, guard.bladeAz]],
      bladeEl: [[0, guard.bladeEl], [A, guard.bladeEl], [A + 0.1, 40], [C, 5], [S, 0], [S + 0.08, 50], [I - 0.03, 18, 'in2'], [I + 0.04, -30], [F, -44], [F + 0.2, -40], [R, -42], [R + 0.5, 20], [E, guard.bladeEl]],
      // ---- off hand: points at the target in the wind-up, then whips back for balance
      azL: [[0, guard.azL], [A, guard.azL], [C, 38], [S, 40], [S + 0.12, 10], [I, -40], [F, -75], [F + 0.25, -68], [R, -62], [R + 0.5, -20], [E, guard.azL]],
      elL: [[0, guard.elL], [A, guard.elL], [C, -12], [S, -10], [I, -25], [F, -40], [F + 0.25, -44], [R, -46], [E, guard.elL]],
      reachL: [[0, guard.reachL], [A, guard.reachL], [C, 0.98], [S, 0.97], [I, 0.75], [F, 0.88], [R, 0.84], [E, guard.reachL]],
      poleAzL: [[0, 110], [A, 110], [C, 80], [S, 80], [F, 150], [R, 140], [E, 110]],
      poleElL: [[0, -50], [A, -50], [C, -85], [F, -20], [R, -30], [E, -50]],
      // rear heel peels up and the rear foot pivots on its ball as the hips drive through
      heelR: [[0, 0], [S + 0.02, 0], [I, 18], [F, 26], [R, 24], [R + 0.08, 20], [R + 0.2, 0]],
      pivR: [[0, 0], [S + 0.02, 0], [I, 20], [F, 30], [R, 30]],
      shrugR: [[0, 0], [C, 12], [S, 12], [I, 0], [F, -4], [E, 0]],
      protR: [[0, 0], [C, -10], [S, -10], [I, 14], [F, 18], [R, 16], [E, 0]],
    },
  };
}

// ------------------------------------------------------------------ SPELL
function spellClip() {
  const G = 0.45;   // gather starts
  const O = 0.98;   // arms fully open
  const K = 1.42;   // coiled, orb formed
  const H = 1.6;    // end of the tension hold
  const X = 1.74;   // release (orb leaves)
  const R = 2.25;   // recovery
  const E = 3.05;
  const rest = { az: 6, el: -74, reach: 0.97 };
  return {
    title: 'Spell cast  (gather, coil, release, recoil)',
    duration: 3.8,
    magic: true,
    cams: [{ dir: [-0.9, 0.22, 0.55], dist: 5.6, ty: 1.0, label: '3/4 FRONT-RIGHT' }, { dir: [0.75, 0.62, -0.7], dist: 5.8, ty: 0.95, label: 'HIGH BACK (game camera)' }],
    launch: { t: X, speed: 9 },
    fxChannels: ['orb', 'motes', 'handGlow'],
    lookAt: [0.0, 1.35, 3.0],
    hipSwing: 0.5, hipRoll: 1, shoulderCounter: 0.3, dyn: 0, headStab: 0.85, loadDip: 0,
    init: { L: { at: [0.13, 0.1], yaw: 12 }, R: { at: [-0.14, -0.12], yaw: -24 } },
    steps: [
      { foot: 'L', t: X - 0.02, at: [0.15, 0.5], yaw: 8, swing: 0.24, roll: 0.06, lift: 0.07, strike: 12, toeOff: 12, slap: 0.07 },
      { foot: 'R', t: R + 0.45, at: [-0.14, 0.2], yaw: -22, swing: 0.32, roll: 0.1, lift: 0.045, strike: 6, toeOff: 16 },
    ],
    ch: {
      ikR: [[0, 1]], ikL: [[0, 1]],
      weight: [[0, 0.1], [G, 0.1], [O, 0.0], [K, -0.8], [H, -0.75], [X - 0.06, 0.1], [X + 0.05, 0.8], [R, 0.7], [R + 0.25, 0.85], [R + 0.45, 0.3], [E, 0.1]],
      weightFull: [[0, 0.1], [O, 0.1], [K, 0.5], [X, 0.5], [R, 0.5], [E, 0.1]],
      pelvisY: [[0, -0.03], [G, -0.03], [G + 0.1, -0.045], [O, 0.0], [K, -0.12], [H, -0.13], [X + 0.04, -0.1], [X + 0.18, -0.09], [R, -0.085], [R + 0.4, -0.05], [E, -0.03]],
      pelvisYaw: [[0, -8], [G, -8], [O, -4], [K, -32], [H, -34], [X, 10, 'out2'], [X + 0.15, 14], [R, 12], [E, -8]],
      pelvisZ: [[0, 0], [O, 0.0], [K, -0.04], [H, -0.045], [X, 0.06], [X + 0.12, 0.02], [X + 0.3, 0.04], [R, 0.04], [E, 0]],
      spineTwist: [[0, 8], [G, 8], [O, 4], [K, -28], [H, -30], [X - 0.04, -6], [X + 0.04, 10], [X + 0.2, 8], [R, 8], [E, 8]],
      spineBend: [[0, 3], [G, 3], [G + 0.1, 6], [O, -12], [O + 0.1, -13], [K, 20], [H, 22], [X, 4], [X + 0.08, -4], [X + 0.25, 6], [R, 6], [E, 3]],
      spineSide: [[0, 0], [O, 0], [K, 6], [H, 7], [X, -3], [R, -2], [E, 0]],
      lookPitch: [[0, 0], [G, 0], [O, -14], [O + 0.1, -14], [K, 8], [H, 10], [X, 0], [E, 0]],
      // both hands: sweep open and up (gather), sweep in to the right hip (coil), thrust (release)
      azR: [[0, rest.az], [G, rest.az], [G + 0.12, 4], [O, -95], [O + 0.1, -98], [K - 0.12, -30], [K, 2], [H, 4], [X, 4, 'out2'], [X + 0.1, 6], [X + 0.3, 8], [R, 8], [R + 0.5, rest.az], [E, rest.az]],
      elR: [[0, rest.el], [G, rest.el], [G + 0.12, -66], [O, 28], [O + 0.1, 30], [K - 0.12, -20], [K, -42], [H, -44], [X, -4, 'out2'], [X + 0.1, 6], [X + 0.3, -4], [R, -8], [R + 0.5, rest.el], [E, rest.el]],
      reachR: [[0, rest.reach], [G, rest.reach], [O, 0.97], [K - 0.12, 0.8], [K, 0.55], [H, 0.53], [X, 0.99, 'out2'], [X + 0.1, 0.86], [X + 0.3, 0.92], [R, 0.9], [R + 0.5, rest.reach], [E, rest.reach]],
      azL: [[0, -rest.az], [G, -rest.az], [G + 0.12, -4], [O, 95], [O + 0.1, 98], [K - 0.12, 20], [K, -38], [H, -40], [X, -6, 'out2'], [X + 0.1, -8], [X + 0.3, -10], [R, -10], [R + 0.5, -rest.az], [E, -rest.az]],
      elL: [[0, rest.el], [G, rest.el], [G + 0.12, -66], [O, 28], [O + 0.1, 30], [K - 0.12, -15], [K, -30], [H, -32], [X, -2, 'out2'], [X + 0.1, 8], [X + 0.3, -2], [R, -6], [R + 0.5, rest.el], [E, rest.el]],
      reachL: [[0, rest.reach], [G, rest.reach], [O, 0.97], [K - 0.12, 0.85], [K, 0.86], [H, 0.84], [X, 0.99, 'out2'], [X + 0.1, 0.86], [X + 0.3, 0.92], [R, 0.9], [R + 0.5, rest.reach], [E, rest.reach]],
      poleAzR: [[0, -120], [O, -100], [K, -110], [X, -95], [E, -120]],
      poleElR: [[0, -30], [O, -60], [K, -40], [X, -60], [E, -30]],
      poleAzL: [[0, 120], [O, 100], [K, 150], [X, 95], [E, 120]],
      poleElL: [[0, -30], [O, -60], [K, -30], [X, -60], [E, -30]],
      // palms: relaxed, then cupping the orb, then pushed out (wrists extended)
      handWR: [[0, 0], [K - 0.1, 0], [K, 0.6], [X - 0.06, 0.6], [X, 0.9], [R + 0.2, 0.9], [R + 0.5, 0]],
      handAzR: [[0, 20], [K, 40], [X - 0.06, 40], [X, 10]],
      handElR: [[0, 0], [K, 10], [X - 0.06, 10], [X, 65]],
      handWL: [[0, 0], [K - 0.1, 0], [K, 0.6], [X - 0.06, 0.6], [X, 0.9], [R + 0.2, 0.9], [R + 0.5, 0]],
      handAzL: [[0, -20], [K, -60], [X - 0.06, -60], [X, -10]],
      handElL: [[0, 0], [K, -40], [X - 0.06, -40], [X, 65]],
      heelL: [[0, 0], [G + 0.2, 0], [O, 6], [O + 0.12, 6], [K - 0.1, 0]],
      heelR: [[0, 0], [G + 0.2, 0], [O, 6], [O + 0.12, 6], [K - 0.1, 0], [X, 0], [X + 0.1, 14], [R, 16], [R + 0.05, 16], [R + 0.25, 0]],
      pivR: [[0, 0], [X - 0.05, 0], [X + 0.1, 18], [R, 20]],
      shrugR: [[0, 0], [O, 14], [K, 4], [X, -4], [E, 0]],
      shrugL: [[0, 0], [O, 14], [K, 4], [X, -4], [E, 0]],
      protR: [[0, 0], [O, -14], [K, 10], [X, 20], [X + 0.3, 14], [E, 0]],
      protL: [[0, 0], [O, -14], [K, 6], [X, 20], [X + 0.3, 14], [E, 0]],
      // fx
      orb: [[0, 0], [O - 0.1, 0], [O + 0.15, 0.025], [K, 0.075], [H, 0.095], [X, 0.11]],
      motes: [[0, 0], [G + 0.15, 0], [O, 1], [H, 1], [X - 0.02, 0]],
      handGlow: [[0, 0], [G + 0.1, 0], [O, 1], [X, 1.3], [X + 0.3, 0.4], [R + 0.5, 0]],
    },
  };
}

export const CLIPS = { walk: walkClip(), turn: turnClip(), sword: swordClip(), spell: spellClip() };
