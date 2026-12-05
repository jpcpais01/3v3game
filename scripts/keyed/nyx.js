// Nyx, the Veilblade: a quick, low assassin with a dagger in each hand.
// Rig units: leg 0.85, she stands ~2.18 tall. +X = her left, +Z forward. Angles in degrees.
import { rep, armPose, guardKit } from './kit.js';

// an arm pose straight from IK channel values (hand azimuth/elevation/reach around the shoulder, elbow pole)
const A = (az, el, reach, poleAz, poleEl) => ({ az, el, reach, poleAz, poleEl });

const SPRINGS = {
  azR: [34, 0.5], elR: [34, 0.5], reachR: [34, 0.6], azL: [30, 0.48], elL: [30, 0.48], reachL: [30, 0.6],
  bladeAz: [28, 0.4], bladeEl: [28, 0.4], bladeAzL: [26, 0.4], bladeElL: [26, 0.4],
  poleAzR: [22, 0.7], poleElR: [22, 0.7], poleAzL: [22, 0.7], poleElL: [22, 0.7],
  spineTwist: [20, 0.5], spineBend: [16, 0.45], spineSide: [15, 0.45],
  pelvisYaw: [24, 0.55], pelvisY: [20, 0.42], pelvisPitch: [17, 0.5], pelvisZ: [20, 0.5], pelvisX: [18, 0.5],
  lookPitch: [12, 0.5], lookYaw: [11, 0.5], shrugR: [18, 0.45], protR: [18, 0.45], shrugL: [18, 0.45], protL: [18, 0.45],
};

export function nyx(D) {
  const G = {
    feet: { L: { at: [0.23, 0.2], yaw: 24 }, R: { at: [-0.24, -0.22], yaw: -38 } },
    weight: 0.15, weightFull: 0.12, pelvisY: -0.13, pelvisYaw: -16, pelvisPitch: 4, spineTwist: 16, spineBend: 8, spineSide: 0,
    heelL: 4, heelR: 12,
    bladeAz: 12, bladeEl: 58, bladeAzL: -8, bladeElL: 62,
    arms: {
      R: armPose(D, [-0.3, -0.78, 0.55], [0.15, 0.25, 0.96]),
      L: armPose(D, [0.3, -0.85, 0.35], [-0.45, 0.3, 0.84]),
    },
  };
  const { shot } = guardKit(G);
  const base = {
    sword: true, swordL: true, swordLen: 0.34, wristLo: 50,
    lookAt: [0, 1.4, 6], headStab: 0.7, dyn: 1.2, kneeOut: 0.35,
    hipSwing: 0.7, hipRoll: 1.1, shoulderCounter: 0.35, breath: 0.6,
    springs: SPRINGS, init: G.feet, defaults: { ikR: 1, ikL: 1 },
  };

  // ---------------------------------------------------------------- Idle: low and coiled, bouncing on the balls of
  // her feet, blades drifting, eyes hunting. 2.0 s cycle.
  const P = 2.0;
  const idle = (() => {
    const R = G.arms.R, L = G.arms.L;
    const r = (k, keys) => rep(keys, P);
    return {
      ...base, loop: true, duration: P * 5, from: P * 3, to: P * 4, breathHz: 1 / P, bounceHz: 2 / P,
      steps: [],
      ch: {
        bounce: [[0, 0.014]],
        weight: r('w', [[0, G.weight], [1.0, -0.05], [2.0, G.weight]]),
        weightFull: [[0, G.weightFull]],
        pelvisY: [[0, G.pelvisY]], pelvisPitch: [[0, G.pelvisPitch]],
        pelvisYaw: r('y', [[0, G.pelvisYaw], [1.0, G.pelvisYaw + 4], [2.0, G.pelvisYaw]]),
        spineTwist: r('t', [[0, G.spineTwist], [1.0, G.spineTwist - 5], [2.0, G.spineTwist]]),
        spineBend: [[0, G.spineBend]], spineSide: r('s', [[0, 0], [1.0, -2], [2.0, 0]]),
        heelL: [[0, G.heelL]], heelR: [[0, G.heelR]],
        azR: r('a', [[0, R.az], [0.7, R.az + 5], [1.5, R.az - 3], [2.0, R.az]]), elR: r('e', [[0, R.el], [0.6, R.el + 4], [1.4, R.el - 2], [2.0, R.el]]),
        reachR: [[0, R.reach]], poleAzR: [[0, R.poleAz]], poleElR: [[0, R.poleEl]],
        azL: r('a', [[0, L.az], [0.9, L.az - 4], [1.6, L.az + 2], [2.0, L.az]]), elL: r('e', [[0, L.el], [0.8, L.el - 3], [2.0, L.el]]),
        reachL: [[0, L.reach]], poleAzL: [[0, L.poleAz]], poleElL: [[0, L.poleEl]],
        bladeAz: r('b', [[0, G.bladeAz], [0.8, G.bladeAz + 10], [1.5, G.bladeAz - 6], [2.0, G.bladeAz]]), bladeEl: [[0, G.bladeEl]],
        bladeAzL: r('b', [[0, G.bladeAzL], [1.0, G.bladeAzL - 8], [2.0, G.bladeAzL]]), bladeElL: [[0, G.bladeElL]],
        lookYaw: r('l', [[0, 0], [0.5, 12], [0.9, 10], [1.3, -9], [1.7, -8], [2.0, 0]]),
        lookPitch: [[0, 0]],
      },
    };
  })();

  // ---------------------------------------------------------------- Run: a low sprint, blades swept back
  const run = (() => {
    const T = 17 / 30, half = T / 2, len = 0.9, w = 0.12, t0 = 0.3, n = 18;
    const steps = [];
    for (let k = 0; k < n; k++) {
      const L = k % 2 === 0;
      steps.push({ foot: L ? 'L' : 'R', t: t0 + k * half, at: [L ? w : -w, (k === 0 ? 0.5 : k + 0.5) * len], yaw: L ? 5 : -5, swing: 0.25, roll: 0.07, lift: 0.12, strike: 8, toeOff: 40, slap: 0.06 });
    }
    const per = (a, b) => { const out = []; for (let k = 0; k < n / 2 + 1; k++) { const t = t0 + k * T; out.push([t, a], [t + half, b]); } return out; };
    const from = t0 + 8 * half + 0.02;
    return {
      ...base, loop: true, duration: t0 + n * half, from, to: from + T,
      init: { L: { at: [0.12, 0], yaw: 4 }, R: { at: [-0.12, 0], yaw: -4 } },
      hipSwing: 1.3, hipRoll: 1.1, shoulderCounter: 0.7, dyn: 1.0, headStab: 0.85, lookAt: undefined, lookPitch: -2, sigma: 0.13, loadDip: 0.02,
      steps,
      ch: {
        pelvisY: [[0, -0.07]], pelvisPitch: [[0, 9]], spineBend: [[0, 14]], spineTwist: [[0, 0]], pelvisYaw: [[0, 0]],
        // arms pump opposite the legs, blades trailing back
        azR: per(-4, -18), elR: per(-30, -72), reachR: per(0.72, 0.95), poleAzR: [[0, -150]], poleElR: [[0, -10]],
        azL: per(18, 4), elL: per(-72, -30), reachL: per(0.95, 0.72), poleAzL: [[0, 150]], poleElL: [[0, -10]],
        bladeAz: per(-150, -165), bladeEl: per(-10, -30), bladeAzL: per(165, 150), bladeElL: per(-30, -10),
      },
    };
  })();

  // ---------------------------------------------------------------- Attack: right-hand forehand slash with a lunge
  const attack = {
    ...base, duration: 1.5, to: 0.95, impact: 0.32,
    steps: [
      { foot: 'L', t: 0.3, at: [0.22, 0.52], yaw: 16, swing: 0.16, roll: 0.04, lift: 0.07, strike: 10, toeOff: 10, slap: 0.06, dip: 1.6 },
      { foot: 'L', t: 0.8, at: G.feet.L.at, yaw: G.feet.L.yaw, swing: 0.22, roll: 0.05, lift: 0.04, strike: 4, toeOff: 8 },
    ],
    ch: shot(0.95, (add, arm) => {
      const C = 0.19, I = 0.32, F = 0.44, R = 0.58;
      add('weight', [C, -0.5], [I, 0.75], [F, 0.85], [R, 0.7], [0.8, 0.3]);
      add('weightFull', [C, 0.3], [I, 0.55], [F, 0.6], [R, 0.45]);
      add('pelvisY', [C, -0.15], [I, -0.19], [F, -0.2], [R, -0.18]);
      add('pelvisYaw', [0.06, -14], [C, -36], [I, 0, 'out2'], [F, 16], [R, 12], [0.8, -10]);
      add('spineTwist', [0.06, 20], [C, -24], [C + 0.04, -26], [I, 12], [F, 36], [R, 30], [0.8, 18]);
      add('spineBend', [C, 6], [I, 10], [F, 12], [R, 10]);
      add('spineSide', [C, 8], [I, -4], [F, -10], [R, -6]);
      add('pelvisZ', [C, -0.03], [I, 0.06], [F, 0.08], [R, 0.06], [0.95, 0]);
      add('heelR', [I, 22], [F, 26], [R, 22], [0.75, 12]);
      add('pivR', [0, 0], [0.22, 0], [I, 16], [R, 18], [0.85, 0]);
      arm('R', C, A(-72, 8, 0.86, -130, 10));
      arm('R', C + 0.04, A(-76, 10, 0.84, -130, 12));
      arm('R', I, A(14, -4, 0.98, -100, -40));
      arm('R', F, A(62, -16, 0.92, -60, -40));
      arm('R', R, A(56, -18, 0.88, -70, -45));
      add('bladeAz', [C, -40], [C + 0.04, -46], [I - 0.02, 0, 'in2'], [I + 0.03, 40], [F, 88], [R, 80], [0.8, 30]);
      add('bladeEl', [C, 50], [I, 10], [F, -4], [R, 0], [0.8, 40]);
      // off hand tucks to the chest, then flies back for balance
      arm('L', C, A(-30, -30, 0.55, 140, -30));
      arm('L', F, A(70, -40, 0.9, 130, -20));
      arm('L', R, A(64, -44, 0.86, 130, -20));
      add('bladeAzL', [C, -30], [F, 120], [R, 110]);
      add('bladeElL', [C, 50], [F, 10], [R, 14]);
      add('lookPitch', [I, 4], [0.95, 0]);
    }),
  };

  // ---------------------------------------------------------------- Attack2: left-hand slash the other way
  const attack2 = {
    ...base, duration: 1.5, to: 0.95, impact: 0.32,
    steps: [
      { foot: 'L', t: 0.31, at: [0.26, 0.45], yaw: 26, swing: 0.16, roll: 0.04, lift: 0.07, strike: 10, toeOff: 10, slap: 0.06, dip: 1.4 },
      { foot: 'L', t: 0.8, at: G.feet.L.at, yaw: G.feet.L.yaw, swing: 0.22, roll: 0.05, lift: 0.04, strike: 4, toeOff: 8 },
    ],
    ch: shot(0.95, (add, arm) => {
      const C = 0.19, I = 0.32, F = 0.44, R = 0.58;
      add('weight', [C, -0.3], [I, 0.6], [F, 0.7], [R, 0.6], [0.8, 0.3]);
      add('weightFull', [C, 0.25], [I, 0.45], [F, 0.5], [R, 0.4]);
      add('pelvisY', [C, -0.15], [I, -0.18], [F, -0.19], [R, -0.17]);
      add('pelvisYaw', [0.06, -18], [C, 8], [I, -20, 'out2'], [F, -36], [R, -32], [0.8, -20]);
      add('spineTwist', [0.06, 12], [C, 48], [C + 0.04, 50], [I, 8], [F, -22], [R, -18], [0.8, 8]);
      add('spineBend', [C, 6], [I, 10], [F, 11], [R, 9]);
      add('spineSide', [C, -8], [I, 4], [F, 10], [R, 6]);
      add('pelvisZ', [C, -0.02], [I, 0.05], [F, 0.06], [R, 0.05], [0.95, 0]);
      add('heelL', [F, 10], [R, 8], [0.7, 4]);
      arm('L', C, A(76, 10, 0.86, 130, 12));
      arm('L', C + 0.04, A(80, 12, 0.84, 130, 14));
      arm('L', I, A(-12, -2, 0.98, 100, -40));
      arm('L', F, A(-62, -12, 0.92, 60, -40));
      arm('L', R, A(-56, -16, 0.88, 70, -45));
      add('bladeAzL', [C, 44], [C + 0.04, 50], [I - 0.02, 0, 'in2'], [I + 0.03, -40], [F, -88], [R, -80], [0.8, -20]);
      add('bladeElL', [C, 50], [I, 10], [F, -2], [R, 2], [0.8, 40]);
      arm('R', C, A(-40, -40, 0.7, -140, -30));
      arm('R', F, A(-60, -40, 0.9, -130, -20));
      arm('R', R, A(-56, -44, 0.86, -130, -20));
      add('bladeAz', [C, 20], [F, -110], [R, -100]);
      add('bladeEl', [C, 50], [F, 14], [R, 16]);
    }),
  };

  // ---------------------------------------------------------------- Attack3: both blades pulled to the hips, then a
  // driving double stab
  const attack3 = {
    ...base, duration: 1.5, to: 0.98, impact: 0.32,
    steps: [
      { foot: 'L', t: 0.31, at: [0.22, 0.62], yaw: 14, swing: 0.17, roll: 0.04, lift: 0.08, strike: 12, toeOff: 12, slap: 0.06, dip: 2 },
      { foot: 'L', t: 0.82, at: G.feet.L.at, yaw: G.feet.L.yaw, swing: 0.24, roll: 0.05, lift: 0.045, strike: 4, toeOff: 8 },
    ],
    ch: shot(0.98, (add, arm) => {
      const C = 0.19, I = 0.32, F = 0.42, R = 0.6;
      add('weight', [C, -0.55], [I, 0.85], [F, 0.9], [R, 0.75], [0.82, 0.3]);
      add('weightFull', [C, 0.35], [I, 0.6], [F, 0.65], [R, 0.5]);
      add('pelvisY', [C, -0.12], [I, -0.21], [F, -0.22], [R, -0.2]);
      add('pelvisYaw', [C, -10], [I, -2], [R, -4]);
      add('spineTwist', [C, 10], [I, 4], [R, 8]);
      add('spineBend', [C, -2], [I, 12], [F, 13], [R, 11]);
      add('pelvisZ', [C, -0.05], [I, 0.08], [F, 0.1], [R, 0.08], [0.98, 0]);
      add('heelR', [I, 24], [F, 28], [R, 24], [0.75, 12]);
      add('shrugR', [C, 10], [I, -6], [R, -4], [0.98, 0]);
      add('shrugL', [C, 10], [I, -6], [R, -4], [0.98, 0]);
      add('protR', [C, -16], [I, 22], [R, 16], [0.98, 0]);
      add('protL', [C, -16], [I, 22], [R, 16], [0.98, 0]);
      arm('R', C, A(-8, -58, 0.55, -170, -10));
      arm('L', C, A(8, -58, 0.55, 170, -10));
      arm('R', I, A(16, -6, 0.99, -110, -50));
      arm('L', I, A(-16, -6, 0.99, 110, -50));
      arm('R', F, A(16, -8, 0.99, -110, -50));
      arm('L', F, A(-16, -8, 0.99, 110, -50));
      arm('R', R, A(12, -14, 0.9, -110, -45));
      arm('L', R, A(-12, -14, 0.9, 110, -45));
      add('bladeAz', [C, 4], [I, 6], [R, 6]);
      add('bladeEl', [C, 10], [I, -6], [F, -8], [R, 0]);
      add('bladeAzL', [C, -4], [I, -6], [R, -6]);
      add('bladeElL', [C, 10], [I, -6], [F, -8], [R, 0]);
    }),
  };

  // ---------------------------------------------------------------- Cast: Rending Fang, three slashes landing at
  // 0.18, 0.35 and 0.51 s: right, left, then both crossing down
  const cast = {
    ...base, duration: 1.5, to: 0.95, impact: 0.18,
    steps: [
      { foot: 'L', t: 0.17, at: [0.22, 0.46], yaw: 18, swing: 0.13, roll: 0.03, lift: 0.06, strike: 8, toeOff: 8, slap: 0.05, dip: 1.4 },
      { foot: 'L', t: 0.82, at: G.feet.L.at, yaw: G.feet.L.yaw, swing: 0.24, roll: 0.05, lift: 0.045, strike: 4, toeOff: 8 },
    ],
    ch: shot(0.95, (add, arm) => {
      const h1 = 0.18, h2 = 0.35, h3 = 0.51;
      add('weight', [0.08, -0.4], [h1, 0.6], [h2, 0.7], [h3, 0.85], [0.66, 0.7], [0.82, 0.3]);
      add('weightFull', [h1, 0.45], [h3, 0.6], [0.66, 0.5]);
      add('pelvisY', [0.08, -0.15], [h1, -0.18], [h2, -0.19], [h3 - 0.08, -0.15], [h3, -0.23], [0.66, -0.22]);
      add('pelvisYaw', [0.08, -32], [h1, 6], [h2 - 0.07, 10], [h2, -26], [h3 - 0.07, -10], [h3, -6], [0.7, -10]);
      add('spineTwist', [0.08, -22], [h1, 26], [h2 - 0.07, 34], [h2, -20], [h3 - 0.07, 4], [h3, 4], [0.7, 10]);
      add('spineBend', [h1, 8], [h2, 8], [h3 - 0.07, -6], [h3, 16], [0.66, 14]);
      add('pelvisZ', [h1, 0.05], [h3, 0.08], [0.95, 0]);
      add('heelR', [h1, 18], [h3, 26], [0.7, 18]);
      // right slash
      arm('R', 0.08, A(-74, 10, 0.86, -130, 10));
      arm('R', h1, A(30, -8, 0.97, -90, -40));
      arm('R', h1 + 0.07, A(52, -20, 0.85, -70, -40));
      add('bladeAz', [0.08, -44], [h1 - 0.02, 4, 'in2'], [h1 + 0.04, 70], [h2, 60]);
      add('bladeEl', [0.08, 50], [h1, 8], [h2, 10]);
      // left slash (cocked while the right one lands)
      arm('L', h1, A(78, 10, 0.86, 130, 12));
      arm('L', h2, A(-30, -8, 0.97, 90, -40));
      arm('L', h2 + 0.05, A(-46, -16, 0.86, 70, -40));
      add('bladeAzL', [h1, 48], [h2 - 0.02, -4, 'in2'], [h2 + 0.04, -70]);
      add('bladeElL', [h1, 50], [h2, 8]);
      // both up high, then crossing down through the target
      arm('R', h3 - 0.08, A(-20, 62, 0.86, -100, 20));
      arm('L', h3 - 0.06, A(20, 62, 0.86, 100, 20));
      arm('R', h3, A(30, -30, 0.97, -90, -40));
      arm('L', h3, A(-30, -30, 0.97, 90, -40));
      arm('R', 0.66, A(36, -40, 0.9, -90, -40));
      arm('L', 0.66, A(-36, -40, 0.9, 90, -40));
      add('bladeAz', [h3 - 0.08, 10], [h3, 40], [0.66, 46]);
      add('bladeEl', [h3 - 0.08, 70], [h3 - 0.02, 20, 'in2'], [h3 + 0.03, -40], [0.66, -46], [0.8, 30]);
      add('bladeAzL', [h3 - 0.06, -10], [h3, -40], [0.66, -46]);
      add('bladeElL', [h3 - 0.06, 70], [h3 - 0.02, 20, 'in2'], [h3 + 0.03, -40], [0.66, -46], [0.8, 30]);
      add('lookPitch', [h3, 6], [0.95, 0]);
    }),
  };

  // ---------------------------------------------------------------- Special: Eclipse. She blinks between targets and
  // strikes five times (the sim teleports her): alternating slashes every 0.3 s, then she rises
  const special = (() => {
    const hits = [0, 1, 2, 3, 4].map((i) => 0.283 + i * 0.3);
    const E = 2.05;
    return {
      ...base, duration: E + 0.5, to: E, impact: 0.25,
      steps: [],
      ch: shot(E, (add, arm) => {
        add('pelvisY', [0.18, -0.2], [hits[4] + 0.2, -0.2], [1.8, -0.14]);
        add('spineBend', [0.18, 12], [hits[4] + 0.2, 12], [1.8, 8]);
        arm('R', 0.18, A(10, -30, 0.6, -150, -20));
        arm('L', 0.18, A(-10, -30, 0.6, 150, -20));
        add('bladeAz', [0.18, -40]); add('bladeAzL', [0.18, 40]);
        add('bladeEl', [0.18, 30]); add('bladeElL', [0.18, 30]);
        hits.forEach((h, i) => {
          const s = i % 2 === 0 ? 'R' : 'L', sg = s === 'R' ? 1 : -1;
          const o = s === 'R' ? 'L' : 'R';
          // wind-up of this strike while the other hand finishes
          arm(s, h - 0.12, A(-sg * 72, 14, 0.85, -sg * 130, 10));
          arm(s, h, A(sg * 24, -10, 0.98, -sg * 90, -40));
          arm(s, h + 0.08, A(sg * 50, -24, 0.86, -sg * 70, -40));
          arm(o, h, A(-sg * 30, -36, 0.6, sg * 140, -20));
          const bz = s === 'R' ? 'bladeAz' : 'bladeAzL', be = s === 'R' ? 'bladeEl' : 'bladeElL';
          add(bz, [h - 0.12, -sg * 44], [h - 0.02, 0, 'in2'], [h + 0.04, sg * 70]);
          add(be, [h - 0.12, 50], [h, 6], [h + 0.08, 4]);
          add('pelvisYaw', [h - 0.12, -sg * 28 - 6], [h, sg * 10 - 6]);
          add('spineTwist', [h - 0.12, -sg * 22 + 8], [h, sg * 28 + 8]);
          add('weight', [h - 0.12, -0.3 * sg], [h, 0.5 * sg]);
          add('pelvisZ', [h - 0.1, -0.02], [h, 0.06]);
        });
        const end = hits[4] + 0.2;
        arm('R', end + 0.2, A(20, -40, 0.8, -110, -40));
        arm('L', end + 0.2, A(-20, -40, 0.8, 110, -40));
        add('pelvisZ', [end + 0.3, 0.02], [E, 0]);
        add('weight', [end + 0.3, 0.1]);
      }),
    };
  })();

  const hit = (side) => {
    const E = 0.6;
    return {
      ...base, duration: E + 0.5, to: E, impact: 0.08, steps: [],
      ch: shot(E, (add, arm) => {
        add('weight', [0.06, -0.6], [0.2, -0.45], [0.42, 0]);
        add('pelvisZ', [0.06, -0.08, 'out2'], [0.2, -0.06], [0.45, -0.01], [E, 0]);
        add('pelvisY', [0.06, -0.15], [0.2, -0.16]);
        add('pelvisYaw', [0.06, G.pelvisYaw + side * 16], [0.25, G.pelvisYaw + side * 8]);
        add('spineBend', [0.05, -10, 'out2'], [0.18, -2], [0.32, 12], [0.5, 9]);
        add('spineTwist', [0.05, G.spineTwist + side * 26, 'out2'], [0.25, G.spineTwist + side * 10]);
        add('spineSide', [0.05, side * -12, 'out2'], [0.25, side * -4]);
        add('lookPitch', [0.04, -24, 'out2'], [0.16, -8], [0.3, 6], [0.5, 0]);
        add('lookYaw', [0.05, side * 30, 'out2'], [0.25, side * 10], [0.5, 0]);
        arm('R', 0.06, A(-30, -20, 0.8, -140, -20));
        arm('L', 0.06, A(30, -20, 0.8, 140, -20));
        add('shrugL', [0.06, 16], [0.25, 4], [E, 0]);
        add('shrugR', [0.06, 16], [0.25, 4], [E, 0]);
      }),
    };
  };

  // ---------------------------------------------------------------- Victory: hip cocked, one blade up by her face
  const victory = (() => {
    const Q = 2.4;
    const r = (keys) => rep(keys, Q);
    return {
      ...base, loop: true, duration: Q * 4, from: Q * 2, to: Q * 3, steps: [], breathHz: 1 / Q,
      init: { L: { at: [0.16, 0.08], yaw: 20 }, R: { at: [-0.14, -0.06], yaw: -24 } },
      lookAt: [0, 2.4, 6],
      ch: {
        weight: r([[0, -0.65], [1.2, -0.55], [2.4, -0.65]]), weightFull: [[0, 0.5]],
        pelvisY: r([[0, -0.04], [1.2, -0.05], [2.4, -0.04]]), pelvisRoll: r([[0, 7], [1.2, 6], [2.4, 7]]),
        pelvisYaw: r([[0, -24], [1.2, -20], [2.4, -24]]), spineTwist: r([[0, 20], [1.2, 16], [2.4, 20]]),
        spineBend: [[0, -4]], spineSide: r([[0, -6], [1.2, -4], [2.4, -6]]),
        lookYaw: r([[0, 8], [1.2, 4], [2.4, 8]]), lookPitch: [[0, -4]],
        azR: r([[0, -20], [1.2, -16], [2.4, -20]]), elR: r([[0, 18], [0.6, 24], [1.2, 18], [1.8, 22], [2.4, 18]]), reachR: [[0, 0.55]],
        poleAzR: [[0, -110]], poleElR: [[0, -50]],
        bladeAz: r([[0, 20], [0.6, 40], [1.2, 20], [1.8, 30], [2.4, 20]]), bladeEl: r([[0, 70], [1.2, 64], [2.4, 70]]),
        azL: [[0, 8]], elL: [[0, -70]], reachL: [[0, 0.95]], poleAzL: [[0, 140]], poleElL: [[0, -10]],
        bladeAzL: [[0, 160]], bladeElL: [[0, -40]],
      },
    };
  })();

  return { Idle: idle, Run: run, Attack: attack, Attack2: attack2, Attack3: attack3, Cast: cast, Special: special, Hit: hit(1), Hit2: hit(-1), Victory: victory };
}
