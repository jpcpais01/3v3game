// Cinderra: a fire mage, staff in the right hand, the free left hand throws the fire.
// Rig units: leg 0.85, she stands ~2.56 tall (big head). +X = her left, +Z forward. Angles in degrees.
import { rep, armPose, guardKit } from './kit.js';

const A = (az, el, reach, poleAz, poleEl) => ({ az, el, reach, poleAz, poleEl });

const SPRINGS = {
  azR: [22, 0.55], elR: [22, 0.55], reachR: [22, 0.6], azL: [30, 0.45], elL: [30, 0.45], reachL: [30, 0.55],
  bladeAz: [18, 0.45], bladeEl: [18, 0.45], poleAzR: [18, 0.7], poleElR: [18, 0.7], poleAzL: [22, 0.7], poleElL: [22, 0.7],
  handAzL: [24, 0.5], handElL: [24, 0.5], handWL: [24, 0.6],
  spineTwist: [16, 0.5], spineBend: [14, 0.45], spineSide: [13, 0.45],
  pelvisYaw: [20, 0.55], pelvisY: [16, 0.42], pelvisPitch: [15, 0.5], pelvisZ: [18, 0.5], pelvisX: [16, 0.5], pelvisRoll: [14, 0.5],
  lookPitch: [10, 0.5], lookYaw: [10, 0.5], shrugR: [16, 0.45], protR: [16, 0.45], shrugL: [16, 0.45], protL: [16, 0.45],
};

export function cinderra(D) {
  const G = {
    feet: { L: { at: [0.17, 0.12], yaw: 14 }, R: { at: [-0.17, -0.12], yaw: -24 } },
    weight: -0.25, weightFull: 0.1, pelvisY: -0.035, pelvisYaw: -10, pelvisRoll: -2, spineTwist: 10, spineBend: 2, spineSide: 2,
    // staff upright beside her, the free hand open in front of her chest
    bladeAz: 6, bladeEl: 82, handWL: 0.5, handAzL: -10, handElL: 30,
    arms: {
      R: armPose(D, [-0.25, -0.9, 0.3], [0.2, 0.05, 0.98]),
      L: armPose(D, [0.3, -0.85, 0.4], [-0.35, 0.35, 0.87]),
    },
  };
  const { shot } = guardKit(G);
  const base = {
    sword: true, swordLen: 0.68, wristLo: 50,
    lookAt: [0, 1.9, 6], headStab: 0.75, dyn: 0.9,
    hipSwing: 0.6, hipRoll: 1.2, shoulderCounter: 0.3, breath: 0.8,
    springs: SPRINGS, init: G.feet, defaults: { ikR: 1, ikL: 1 },
  };

  // ---------------------------------------------------------------- Idle: weight on the back leg, fingers playing with
  // the flame, staff swaying a little. 3.0 s cycle.
  const P = 3.0;
  const idle = (() => {
    const R = G.arms.R, L = G.arms.L;
    const r = (keys) => rep(keys, P);
    return {
      ...base, loop: true, duration: P * 4, from: P * 2, to: P * 3, breathHz: 1 / P,
      steps: [],
      ch: {
        weight: r([[0, G.weight], [1.5, -0.4], [3, G.weight]]), weightFull: [[0, G.weightFull]],
        pelvisY: r([[0, G.pelvisY], [1.5, G.pelvisY - 0.008], [3, G.pelvisY]]), pelvisRoll: r([[0, G.pelvisRoll], [1.5, -4], [3, G.pelvisRoll]]),
        pelvisYaw: r([[0, G.pelvisYaw], [1.5, G.pelvisYaw - 3], [3, G.pelvisYaw]]),
        spineTwist: r([[0, G.spineTwist], [1.5, G.spineTwist + 3], [3, G.spineTwist]]),
        spineBend: [[0, G.spineBend]], spineSide: r([[0, G.spineSide], [1.5, 3.5], [3, G.spineSide]]),
        azR: r([[0, R.az], [1.5, R.az + 2], [3, R.az]]), elR: r([[0, R.el], [1.5, R.el - 2], [3, R.el]]), reachR: [[0, R.reach]], poleAzR: [[0, R.poleAz]], poleElR: [[0, R.poleEl]],
        bladeAz: r([[0, G.bladeAz], [1.5, G.bladeAz - 4], [3, G.bladeAz]]), bladeEl: [[0, G.bladeEl]],
        // the free hand turns the flame over: palm up, a slow circle, a flick
        azL: r([[0, L.az], [0.8, L.az - 6], [1.6, L.az + 2], [2.3, L.az - 3], [3, L.az]]),
        elL: r([[0, L.el], [0.8, L.el + 6], [1.6, L.el + 9], [2.3, L.el + 2], [3, L.el]]),
        reachL: r([[0, L.reach], [1.6, L.reach + 0.05], [3, L.reach]]), poleAzL: [[0, L.poleAz]], poleElL: [[0, L.poleEl]],
        handWL: [[0, G.handWL]], handAzL: r([[0, G.handAzL], [0.8, -30], [1.6, 10], [2.3, -20], [3, G.handAzL]]),
        handElL: r([[0, G.handElL], [0.8, 50], [1.6, 40], [2.3, 20], [3, G.handElL]]),
        lookYaw: r([[0, 0], [0.8, -10], [1.6, -6], [2.2, 4], [3, 0]]), lookPitch: r([[0, 0], [0.8, 6], [1.6, 4], [3, 0]]),
      },
    };
  })();

  // ---------------------------------------------------------------- Run: staff carried angled forward, free arm pumping
  const run = (() => {
    const T = 21 / 30, half = T / 2, len = 0.72, w = 0.13, t0 = 0.3, n = 16;
    const steps = [];
    for (let k = 0; k < n; k++) {
      const L = k % 2 === 0;
      steps.push({ foot: L ? 'L' : 'R', t: t0 + k * half, at: [L ? w : -w, (k === 0 ? 0.5 : k + 0.5) * len], yaw: L ? 5 : -5, swing: 0.29, roll: 0.08, lift: 0.1, strike: 10, toeOff: 32, slap: 0.07 });
    }
    const per = (a, b) => { const out = []; for (let k = 0; k < n / 2 + 1; k++) { const t = t0 + k * T; out.push([t, a], [t + half, b]); } return out; };
    const from = t0 + 6 * half + 0.02;
    return {
      ...base, loop: true, duration: t0 + n * half, from, to: from + T,
      init: { L: { at: [0.13, 0], yaw: 4 }, R: { at: [-0.13, 0], yaw: -4 } },
      hipSwing: 1.2, hipRoll: 1.2, shoulderCounter: 0.5, dyn: 1.0, headStab: 0.85, lookAt: undefined, lookPitch: -4, sigma: 0.15, loadDip: 0.02,
      steps,
      ch: {
        pelvisY: [[0, -0.05]], pelvisPitch: [[0, 6]], spineBend: [[0, 10]],
        azR: per(12, 6), elR: per(-20, -26), reachR: [[0, 0.8]], poleAzR: [[0, -120]], poleElR: [[0, -55]],
        bladeAz: per(18, 12), bladeEl: per(58, 64),
        azL: per(14, 2), elL: per(-66, -28), reachL: per(0.95, 0.7), poleAzL: [[0, 160]], poleElL: [[0, -10]],
        handWL: [[0, 0]],
      },
    };
  })();

  // ---------------------------------------------------------------- Attack: Ember Bolt. Draw the ember back by the ear,
  // then snap the hand through toward the target (the bolt leaves her left hand on the impact)
  const attack = {
    ...base, duration: 1.6, to: 1.1, impact: 0.32,
    steps: [{ foot: 'L', t: 0.3, at: [0.2, 0.3], yaw: 12, swing: 0.18, roll: 0.04, lift: 0.05, strike: 8, toeOff: 8, slap: 0.06 },
      { foot: 'L', t: 0.88, at: G.feet.L.at, yaw: G.feet.L.yaw, swing: 0.24, roll: 0.05, lift: 0.04, strike: 4, toeOff: 6 }],
    ch: shot(1.1, (add, arm) => {
      const C = 0.2, I = 0.32, F = 0.45, R = 0.62;
      add('weight', [C, -0.6], [I, 0.5], [F, 0.65], [R, 0.5], [0.85, 0]);
      add('weightFull', [C, 0.3], [I, 0.45], [R, 0.35]);
      add('pelvisY', [C, -0.06], [I, -0.08], [F, -0.09], [R, -0.08]);
      add('pelvisYaw', [C, 18], [I, -6, 'out2'], [F, -14], [R, -10]);
      add('spineTwist', [C, 34], [C + 0.03, 36], [I, -8], [F, -20], [R, -14], [0.85, 4]);
      add('spineBend', [C, -6], [I, 8], [F, 10], [R, 8]);
      add('spineSide', [C, -6], [I, 3], [F, 5]);
      arm('L', C, A(60, 30, 0.55, 120, -30));
      arm('L', C + 0.04, A(64, 34, 0.52, 120, -30));
      arm('L', I, A(-6, 6, 0.99, 90, -60));
      arm('L', F, A(-18, 0, 0.97, 90, -60));
      arm('L', R, A(-14, -6, 0.92, 100, -55));
      add('handWL', [C, 0.9], [I, 0.9], [R, 0.7]);
      add('handAzL', [C, 40], [I - 0.03, 20], [I, -10], [F, -20]);
      add('handElL', [C, 60], [I - 0.03, 50], [I, 10], [F, -20], [R, -10]);
      add('protL', [C, -14], [I, 18], [F, 20], [R, 14], [1.1, 0]);
      // the staff swings out and back as a counterweight
      arm('R', I, A(-40, -30, 0.92, -130, -30));
      arm('R', R, A(-36, -34, 0.9, -130, -30));
      add('bladeAz', [I, -20], [R, -16]); add('bladeEl', [I, 64], [R, 70]);
      add('lookPitch', [C, -4], [I, 2], [1.1, 0]);
    }),
  };

  // ---------------------------------------------------------------- Attack2: an underhand whip from the hip
  const attack2 = {
    ...base, duration: 1.6, to: 1.1, impact: 0.32, steps: [],
    ch: shot(1.1, (add, arm) => {
      const C = 0.2, I = 0.32, F = 0.46, R = 0.64;
      add('weight', [C, -0.5], [I, 0.35], [F, 0.5], [R, 0.4], [0.85, -0.1]);
      add('pelvisY', [C, -0.08], [I, -0.07], [F, -0.075], [R, -0.07]);
      add('pelvisYaw', [C, -26], [I, 2, 'out2'], [F, 10], [R, 6]);
      add('spineTwist', [C, -30], [I, 6], [F, 22], [R, 18], [0.85, 10]);
      add('spineBend', [C, 10], [I, 4], [F, 0], [R, 2]);
      add('spineSide', [C, 6], [I, -4], [F, -6]);
      arm('L', C, A(-30, -60, 0.8, 160, -10));
      arm('L', I, A(-4, -4, 0.99, 120, -60));
      arm('L', F, A(10, 20, 0.95, 110, -50));
      arm('L', R, A(6, 10, 0.9, 110, -50));
      add('handWL', [C, 0.9], [R, 0.8]);
      add('handAzL', [C, -20], [I, 0], [F, 10]);
      add('handElL', [C, -60], [I - 0.03, -30], [I, 20], [F, 50], [R, 40]);
      add('protL', [C, 10], [I, 16], [F, 10], [1.1, 0]);
      arm('R', C, A(-10, -40, 0.85, -120, -30));
      add('bladeAz', [C, 10], [I, -10], [R, -6]); add('bladeEl', [C, 76], [I, 70]);
    }),
  };

  // ---------------------------------------------------------------- Cast: Flare Orb. The spell João liked, one-handed:
  // the free hand sweeps open and up (gather), curls the orb in at her hip (coil), then drives it out (release at 0.45)
  const cast = {
    ...base, duration: 1.6, to: 1.15, impact: 0.45,
    steps: [{ foot: 'L', t: 0.44, at: [0.2, 0.42], yaw: 10, swing: 0.2, roll: 0.05, lift: 0.06, strike: 10, toeOff: 10, slap: 0.06 },
      { foot: 'L', t: 0.95, at: G.feet.L.at, yaw: G.feet.L.yaw, swing: 0.26, roll: 0.05, lift: 0.04, strike: 4, toeOff: 6 }],
    ch: shot(1.15, (add, arm) => {
      const O = 0.16, K = 0.34, X = 0.45, R = 0.66;
      add('weight', [O, -0.1], [K, -0.75], [X - 0.03, 0.2], [X + 0.04, 0.75], [R, 0.6], [0.9, 0]);
      add('weightFull', [K, 0.45], [X, 0.5], [R, 0.4]);
      add('pelvisY', [O, 0.0], [K, -0.12], [X + 0.03, -0.1], [R, -0.09]);
      add('pelvisYaw', [O, -4], [K, -30], [X, 10, 'out2'], [X + 0.12, 14], [R, 10]);
      add('pelvisZ', [K, -0.04], [X, 0.06], [R, 0.04], [1.15, 0]);
      add('spineTwist', [O, 4], [K, -26], [X - 0.03, -6], [X + 0.03, 10], [R, 8]);
      add('spineBend', [O, -12], [K, 18], [X, 4], [X + 0.07, -4], [R, 5]);
      add('lookPitch', [O, -12], [K, 8], [X, 0], [1.15, 0]);
      arm('L', O, A(90, 30, 0.96, 100, -60));
      arm('L', K - 0.08, A(20, -18, 0.8, 140, -40));
      arm('L', K, A(-40, -32, 0.82, 150, -30));
      arm('L', X, A(-6, 0, 0.99, 95, -60));
      arm('L', X + 0.1, A(-8, 6, 0.88, 95, -60));
      arm('L', R, A(-8, -2, 0.92, 100, -55));
      add('handWL', [O, 0.3], [K, 0.7], [X - 0.04, 0.7], [X, 0.95], [R + 0.1, 0.9]);
      add('handAzL', [K, -50], [X - 0.04, -50], [X, -10]);
      add('handElL', [K, -30], [X - 0.04, -30], [X, 65], [R, 55]);
      add('shrugL', [O, 14], [K, 4], [X, -4], [1.15, 0]);
      add('protL', [O, -14], [K, 8], [X, 20], [R, 14], [1.15, 0]);
      // staff hand follows the coil and plants the staff for the release
      arm('R', K, A(-20, -40, 0.85, -120, -30));
      arm('R', X, A(-30, -36, 0.9, -130, -30));
      add('bladeAz', [K, 20], [X, -14], [R, -10]); add('bladeEl', [K, 70], [X, 78]);
    }),
  };

  // ---------------------------------------------------------------- Special: Cataclysm. Staff raised to the sky to call
  // the meteor, then brought down to point at the target (0.8)
  const special = {
    ...base, duration: 1.8, to: 1.35, impact: 0.8,
    steps: [{ foot: 'L', t: 0.78, at: [0.22, 0.4], yaw: 12, swing: 0.22, roll: 0.05, lift: 0.07, strike: 10, toeOff: 10, slap: 0.06, dip: 1.6 },
      { foot: 'L', t: 1.18, at: G.feet.L.at, yaw: G.feet.L.yaw, swing: 0.26, roll: 0.05, lift: 0.04, strike: 4, toeOff: 6 }],
    ch: shot(1.35, (add, arm) => {
      const U = 0.42, H = 0.6, I = 0.8, R = 1.0;
      add('weight', [U, -0.3], [H, -0.4], [I, 0.65], [R, 0.55], [1.2, 0]);
      add('pelvisY', [0.12, -0.08], [U, 0.0], [H, 0.005], [I - 0.05, -0.06], [I, -0.13], [R, -0.12]);
      add('heelL', [0, 0], [0.15, 0], [U, 14], [H, 16], [I - 0.1, 0]);
      add('heelR', [0, 0], [0.15, 0], [U, 18], [H, 20], [I - 0.05, 4], [I, 14], [R, 10], [1.25, 0]);
      add('pelvisYaw', [U, -16], [H, -18], [I, 8, 'out2'], [R, 4]);
      add('spineTwist', [U, -10], [H, -12], [I, 10], [R, 8]);
      add('spineBend', [0.12, 8], [U, -10], [H, -12], [I - 0.04, -4], [I, 12], [R, 10]);
      add('lookPitch', [U, -16], [H, -18], [I, 6], [R, 4], [1.35, 0]);
      // staff: overhead to the sky, then levelled at the enemy
      arm('R', 0.12, A(-10, -50, 0.7, -140, -20));
      arm('R', U, A(-10, 78, 0.97, -110, 0));
      arm('R', H, A(-6, 82, 0.98, -110, 0));
      arm('R', I, A(14, 4, 0.99, -100, -50));
      arm('R', R, A(12, -2, 0.95, -100, -50));
      add('bladeAz', [0.12, 0], [U, 10], [H, 6], [I - 0.04, 30, 'in2'], [I, 10], [R, 8]);
      add('bladeEl', [0.12, 70], [U, 20], [H, 18], [I - 0.04, 30, 'in2'], [I, 0], [R, -2], [1.2, 60]);
      // free hand raised with the staff, then thrust after it
      arm('L', U, A(40, 60, 0.9, 120, 0));
      arm('L', H, A(36, 66, 0.92, 120, 0));
      arm('L', I, A(-10, 0, 0.97, 95, -60));
      arm('L', R, A(-8, -4, 0.92, 100, -55));
      add('handWL', [U, 0.8], [I, 0.95], [R, 0.9]);
      add('handAzL', [U, 0], [I, -10]);
      add('handElL', [U, 90], [H, 90], [I, 60], [R, 50]);
    }),
  };

  const hit = (side) => ({
    ...base, duration: 1.2, to: 0.7, impact: 0.08, steps: [],
    ch: shot(0.7, (add, arm) => {
      add('weight', [0.06, -0.6], [0.22, -0.5], [0.45, -0.25]);
      add('pelvisZ', [0.06, -0.07, 'out2'], [0.22, -0.05], [0.5, -0.01], [0.7, 0]);
      add('pelvisY', [0.06, -0.07], [0.22, -0.08]);
      add('pelvisYaw', [0.06, G.pelvisYaw + side * 14], [0.28, G.pelvisYaw + side * 6]);
      add('spineBend', [0.05, -12, 'out2'], [0.2, -4], [0.36, 8], [0.55, 4]);
      add('spineTwist', [0.05, G.spineTwist + side * 24, 'out2'], [0.28, G.spineTwist + side * 8]);
      add('spineSide', [0.05, side * -10, 'out2'], [0.28, side * -3]);
      add('lookPitch', [0.04, -22, 'out2'], [0.18, -6], [0.34, 6], [0.55, 0]);
      add('lookYaw', [0.05, side * 26, 'out2'], [0.28, side * 8], [0.55, 0]);
      arm('L', 0.06, A(10, 10, 0.6, 130, -40));
      add('handElL', [0.06, 70], [0.3, 40]);
      add('shrugL', [0.06, 16], [0.28, 4], [0.7, 0]);
      add('shrugR', [0.06, 12], [0.28, 3], [0.7, 0]);
    }),
  });

  // ---------------------------------------------------------------- Victory: staff planted, a fist of fire held high
  const victory = (() => {
    const Q = 2.4;
    const r = (keys) => rep(keys, Q);
    return {
      ...base, loop: true, duration: Q * 4, from: Q * 2, to: Q * 3, steps: [], breathHz: 1 / Q, lookAt: [0, 3.5, 5],
      ch: {
        weight: r([[0, -0.3], [1.2, -0.15], [2.4, -0.3]]),
        pelvisY: r([[0, -0.03], [0.3, -0.05], [0.6, -0.025], [1.2, -0.03], [1.5, -0.05], [1.8, -0.025], [2.4, -0.03]]),
        pelvisYaw: [[0, -10]], spineTwist: [[0, 12]], spineBend: r([[0, -8], [0.3, -3], [0.6, -10], [1.2, -8], [1.5, -3], [1.8, -10], [2.4, -8]]),
        azR: [[0, G.arms.R.az]], elR: [[0, G.arms.R.el]], reachR: [[0, G.arms.R.reach]], poleAzR: [[0, G.arms.R.poleAz]], poleElR: [[0, G.arms.R.poleEl]],
        bladeAz: [[0, 4]], bladeEl: [[0, 84]],
        azL: r([[0, 34], [1.2, 30], [2.4, 34]]), elL: r([[0, 62], [0.3, 52], [0.6, 66], [1.2, 62], [1.5, 52], [1.8, 66], [2.4, 62]]),
        reachL: r([[0, 0.95], [0.3, 0.84], [0.6, 0.97], [1.2, 0.95], [1.5, 0.84], [1.8, 0.97], [2.4, 0.95]]),
        poleAzL: [[0, 110]], poleElL: [[0, -10]], handWL: [[0, 0]],
        shrugL: r([[0, 10], [0.3, 4], [0.6, 12], [1.2, 10], [1.5, 4], [1.8, 12], [2.4, 10]]),
      },
    };
  })();

  return { Idle: idle, Run: run, Attack: attack, Attack2: attack2, Cast: cast, Special: special, Hit: hit(1), Hit2: hit(-1), Victory: victory };
}
