// Sylvara: a druid, scepter in the right hand, graceful and flowing; the free left hand works the vines.
// Rig units: leg 0.85, she stands ~2.74 tall (big head). +X = her left, +Z forward. Angles in degrees.
import { rep, armPose, guardKit } from './kit.js';

const A = (az, el, reach, poleAz, poleEl) => ({ az, el, reach, poleAz, poleEl });

const SPRINGS = {
  azR: [18, 0.45], elR: [18, 0.45], reachR: [22, 0.6], azL: [16, 0.4], elL: [16, 0.4], reachL: [18, 0.5],
  bladeAz: [18, 0.45], bladeEl: [18, 0.45], poleAzR: [18, 0.7], poleElR: [18, 0.7], poleAzL: [22, 0.7], poleElL: [22, 0.7],
  handAzL: [14, 0.4], handElL: [14, 0.4], handWL: [24, 0.6],
  spineTwist: [12, 0.42], spineBend: [11, 0.42], spineSide: [10, 0.4],
  pelvisYaw: [20, 0.55], pelvisY: [16, 0.42], pelvisPitch: [15, 0.5], pelvisZ: [18, 0.5], pelvisX: [16, 0.5], pelvisRoll: [14, 0.5],
  lookPitch: [10, 0.5], lookYaw: [10, 0.5], shrugR: [16, 0.45], protR: [16, 0.45], shrugL: [16, 0.45], protL: [16, 0.45],
};

export function sylvara(D) {
  const G = {
    feet: { L: { at: [0.17, 0.1], yaw: 12 }, R: { at: [-0.17, -0.1], yaw: -18 } },
    weight: 0.25, weightFull: 0.1, pelvisY: -0.03, pelvisYaw: -6, pelvisRoll: 3, spineTwist: 6, spineBend: 0, spineSide: -2,
    // scepter held upright before her, free hand open and low, palm turned to the earth
    bladeAz: 4, bladeEl: 84, handWL: 0.6, handAzL: 30, handElL: -40,
    arms: {
      R: armPose(D, [-0.2, -0.85, 0.45], [0.25, 0.1, 0.96]),
      L: armPose(D, [0.45, -0.88, 0.1], [0.25, -0.75, 0.6]),
    },
  };
  const { shot } = guardKit(G);
  const base = {
    sword: true, swordLen: 0.66, wristLo: 50,
    lookAt: [0, 2.0, 6], headStab: 0.7, dyn: 0.8,
    hipSwing: 0.7, hipRoll: 1.4, shoulderCounter: 0.35, breath: 0.9,
    springs: SPRINGS, init: G.feet, defaults: { ikR: 1, ikL: 1 },
  };

  // ---------------------------------------------------------------- Idle: a slow sway from foot to foot, the free hand
  // feeling the breeze. 3.4 s cycle.
  const P = 3.4;
  const idle = (() => {
    const R = G.arms.R, L = G.arms.L;
    const r = (keys) => rep(keys, P);
    return {
      ...base, loop: true, duration: P * 4, from: P * 2, to: P * 3, breathHz: 1 / P,
      steps: [],
      ch: {
        weight: r([[0, G.weight], [1.7, -0.3], [3.4, G.weight]]), weightFull: [[0, G.weightFull]],
        pelvisY: [[0, G.pelvisY]], pelvisRoll: r([[0, G.pelvisRoll], [1.7, -3], [3.4, G.pelvisRoll]]),
        pelvisYaw: r([[0, G.pelvisYaw], [1.7, G.pelvisYaw + 5], [3.4, G.pelvisYaw]]),
        spineTwist: r([[0, G.spineTwist], [1.7, G.spineTwist - 4], [3.4, G.spineTwist]]),
        spineSide: r([[0, G.spineSide], [1.7, 2.5], [3.4, G.spineSide]]), spineBend: [[0, 0]],
        azR: r([[0, R.az], [1.7, R.az + 3], [3.4, R.az]]), elR: r([[0, R.el], [1.7, R.el + 2], [3.4, R.el]]), reachR: [[0, R.reach]], poleAzR: [[0, R.poleAz]], poleElR: [[0, R.poleEl]],
        bladeAz: r([[0, G.bladeAz], [1.7, G.bladeAz + 6], [3.4, G.bladeAz]]), bladeEl: [[0, G.bladeEl]],
        azL: r([[0, L.az], [0.9, L.az + 8], [1.8, L.az + 2], [2.6, L.az + 10], [3.4, L.az]]),
        elL: r([[0, L.el], [0.9, L.el + 8], [1.8, L.el + 3], [2.6, L.el + 6], [3.4, L.el]]),
        reachL: [[0, L.reach]], poleAzL: [[0, L.poleAz]], poleElL: [[0, L.poleEl]],
        handWL: [[0, G.handWL]], handAzL: r([[0, G.handAzL], [0.9, 50], [1.8, 20], [2.6, 45], [3.4, G.handAzL]]),
        handElL: r([[0, G.handElL], [0.9, -20], [1.8, -45], [2.6, -25], [3.4, G.handElL]]),
        lookYaw: r([[0, 0], [1.0, 8], [1.8, 5], [2.6, -6], [3.4, 0]]), lookPitch: r([[0, 0], [1.7, -4], [3.4, 0]]),
      },
    };
  })();

  // ---------------------------------------------------------------- Run: a light jog, scepter angled up and forward
  const run = (() => {
    const T = 21 / 30, half = T / 2, len = 0.72, w = 0.13, t0 = 0.3, n = 16;
    const steps = [];
    for (let k = 0; k < n; k++) {
      const L = k % 2 === 0;
      steps.push({ foot: L ? 'L' : 'R', t: t0 + k * half, at: [L ? w : -w, (k === 0 ? 0.5 : k + 0.5) * len], yaw: L ? 5 : -5, swing: 0.3, roll: 0.08, lift: 0.1, strike: 10, toeOff: 32, slap: 0.07 });
    }
    const per = (a, b) => { const out = []; for (let k = 0; k < n / 2 + 1; k++) { const t = t0 + k * T; out.push([t, a], [t + half, b]); } return out; };
    const from = t0 + 6 * half + 0.02;
    return {
      ...base, loop: true, duration: t0 + n * half, from, to: from + T,
      init: { L: { at: [0.13, 0], yaw: 4 }, R: { at: [-0.13, 0], yaw: -4 } },
      hipSwing: 1.3, hipRoll: 1.4, shoulderCounter: 0.5, dyn: 1.0, headStab: 0.85, lookAt: undefined, lookPitch: -4, sigma: 0.15, loadDip: 0.02,
      steps,
      ch: {
        pelvisY: [[0, -0.05]], pelvisPitch: [[0, 5]], spineBend: [[0, 8]],
        azR: per(12, 6), elR: per(-20, -26), reachR: [[0, 0.8]], poleAzR: [[0, -120]], poleElR: [[0, -55]],
        bladeAz: per(16, 10), bladeEl: per(60, 66),
        azL: per(16, 4), elL: per(-64, -30), reachL: per(0.95, 0.75), poleAzL: [[0, 160]], poleElL: [[0, -10]],
        handWL: [[0, 0.4]], handAzL: [[0, 40]], handElL: [[0, -30]],
      },
    };
  })();

  // ---------------------------------------------------------------- Attack: Thornseed. The scepter is drawn back over
  // her shoulder and flicked forward; the seed flies from its head on the impact
  const attack = {
    ...base, duration: 1.6, to: 1.15, impact: 0.32,
    steps: [{ foot: 'L', t: 0.3, at: [0.19, 0.28], yaw: 10, swing: 0.18, roll: 0.04, lift: 0.05, strike: 8, toeOff: 8, slap: 0.06 },
      { foot: 'L', t: 0.92, at: G.feet.L.at, yaw: G.feet.L.yaw, swing: 0.26, roll: 0.05, lift: 0.04, strike: 4, toeOff: 6 }],
    ch: shot(1.15, (add, arm) => {
      const C = 0.2, I = 0.32, F = 0.46, R = 0.66;
      add('weight', [C, -0.5], [I, 0.5], [F, 0.6], [R, 0.5], [0.9, 0.25]);
      add('weightFull', [C, 0.25], [I, 0.4], [R, 0.3]);
      add('pelvisY', [C, -0.05], [I, -0.08], [F, -0.09], [R, -0.08]);
      add('pelvisYaw', [C, -22], [I, 4, 'out2'], [F, 10], [R, 6]);
      add('spineTwist', [C, -26], [I, 8], [F, 18], [R, 14], [0.9, 6]);
      add('spineBend', [C, -8], [I, 8], [F, 10], [R, 7]);
      add('spineSide', [C, 6], [I, -3], [F, -5]);
      arm('R', C, A(-40, 30, 0.75, -110, -10));
      arm('R', C + 0.04, A(-42, 34, 0.72, -110, -10));
      arm('R', I, A(12, -2, 0.97, -100, -50));
      arm('R', F, A(18, -10, 0.95, -100, -50));
      arm('R', R, A(14, -14, 0.9, -100, -50));
      add('bladeAz', [C, -120], [C + 0.04, -128], [I - 0.03, 10, 'in2'], [I, 10], [F, 8], [R, 6], [0.95, 4]);
      add('bladeEl', [C, 40], [C + 0.04, 36], [I - 0.03, 62, 'in2'], [I, 38], [F, 26], [R, 30], [0.95, 70]);
      // the free hand sweeps out with the throw, like a dancer
      arm('L', C, A(50, -30, 0.8, 130, -30));
      arm('L', F, A(70, -20, 0.95, 120, -40));
      arm('L', R, A(66, -26, 0.92, 120, -40));
      add('handAzL', [C, 0], [F, 60]); add('handElL', [C, -20], [F, 10], [R, 0]);
      add('lookPitch', [C, -4], [I, 3], [1.15, 0]);
    }),
  };

  // ---------------------------------------------------------------- Attack2: a sideways fan of the scepter
  const attack2 = {
    ...base, duration: 1.6, to: 1.15, impact: 0.32, steps: [],
    ch: shot(1.15, (add, arm) => {
      const C = 0.2, I = 0.32, F = 0.48, R = 0.68;
      add('weight', [C, -0.55], [I, 0.3], [F, 0.5], [R, 0.4], [0.9, 0.25]);
      add('pelvisY', [C, -0.07], [I, -0.07], [F, -0.075], [R, -0.07]);
      add('pelvisYaw', [C, -30], [I, -2, 'out2'], [F, 12], [R, 8]);
      add('spineTwist', [C, -34], [I, 4], [F, 26], [R, 20], [0.9, 8]);
      add('spineBend', [C, 6], [I, 4], [F, 2], [R, 2]);
      add('spineSide', [C, 8], [I, -2], [F, -8], [R, -5]);
      arm('R', C, A(-70, -10, 0.92, -150, -30));
      arm('R', I, A(4, -8, 0.98, -110, -50));
      arm('R', F, A(40, -6, 0.9, -80, -50));
      arm('R', R, A(34, -12, 0.86, -90, -50));
      add('bladeAz', [C, -70], [I - 0.03, -10, 'in2'], [I, 10], [F, 50], [R, 44], [0.95, 8]);
      add('bladeEl', [C, 40], [I, 24], [F, 30], [R, 40], [0.95, 76]);
      arm('L', C, A(30, -50, 0.85, 140, -20));
      arm('L', F, A(-10, -40, 0.75, 120, -30));
      add('handAzL', [C, 30], [F, -30]); add('handElL', [C, -50], [F, -20]);
    }),
  };

  // ---------------------------------------------------------------- Cast: Thornbind. She draws the free hand up, then
  // drives the palm down at the earth (the vines erupt under the enemy at 0.4)
  const cast = {
    ...base, duration: 1.4, to: 0.95, impact: 0.4,
    steps: [{ foot: 'L', t: 0.38, at: [0.2, 0.36], yaw: 10, swing: 0.2, roll: 0.05, lift: 0.06, strike: 10, toeOff: 10, slap: 0.06, dip: 1.6 },
      { foot: 'L', t: 0.8, at: G.feet.L.at, yaw: G.feet.L.yaw, swing: 0.24, roll: 0.05, lift: 0.04, strike: 4, toeOff: 6 }],
    ch: shot(0.95, (add, arm) => {
      const U = 0.22, I = 0.4, R = 0.62;
      add('weight', [U, -0.4], [I, 0.75], [R, 0.6], [0.8, 0.25]);
      add('weightFull', [I, 0.5], [R, 0.4]);
      add('pelvisY', [U, 0.0], [I, -0.2], [I + 0.08, -0.22], [R, -0.2], [0.8, -0.1]);
      add('heelL', [0, 0], [0.08, 0], [U, 10], [I - 0.1, 0]);
      add('heelR', [0, 0], [0.08, 0], [U, 14], [I - 0.06, 6], [I, 20], [R, 18], [0.85, 0]);
      add('pelvisYaw', [U, -8], [I, 4], [R, 2]);
      add('spineTwist', [U, -12], [I, 10], [R, 8]);
      add('spineBend', [U, -12], [I, 22], [I + 0.08, 24], [R, 20], [0.8, 8]);
      add('lookPitch', [U, -10], [I, 14], [R, 10], [0.95, 0]);
      arm('L', U, A(30, 64, 0.95, 120, -10));
      arm('L', I, A(-4, -52, 0.99, 120, -50));
      arm('L', I + 0.1, A(-4, -56, 0.97, 120, -50));
      arm('L', R, A(0, -54, 0.95, 120, -50));
      add('handWL', [U, 0.9], [R, 0.9]);
      add('handAzL', [U, 10], [I, 0]);
      add('handElL', [U, 80], [I - 0.04, 30, 'in2'], [I, 10], [R, 14]);
      // scepter raised high behind the gesture
      arm('R', U, A(-24, 30, 0.9, -110, -20));
      arm('R', I, A(-30, 10, 0.92, -120, -30));
      arm('R', R, A(-28, 4, 0.9, -120, -30));
      add('bladeAz', [U, -6], [I, -14], [R, -10]); add('bladeEl', [U, 80], [I, 72]);
    }),
  };

  // ---------------------------------------------------------------- Special: Verdant Sanctuary. Arms open and rise to
  // call the grove, then she plants the scepter before her (0.7) and the free hand spreads the blessing
  const special = {
    ...base, duration: 1.75, to: 1.3, impact: 0.7,
    steps: [{ foot: 'L', t: 0.68, at: [0.19, 0.34], yaw: 10, swing: 0.22, roll: 0.05, lift: 0.06, strike: 8, toeOff: 8, slap: 0.06, dip: 1.4 },
      { foot: 'L', t: 1.12, at: G.feet.L.at, yaw: G.feet.L.yaw, swing: 0.26, roll: 0.05, lift: 0.04, strike: 4, toeOff: 6 }],
    ch: shot(1.3, (add, arm) => {
      const O = 0.42, H = 0.56, I = 0.7, R = 0.95;
      add('weight', [O, -0.2], [I, 0.55], [R, 0.45], [1.1, 0.25]);
      add('pelvisY', [0.12, -0.07], [O, 0.0], [H, 0.005], [I, -0.12], [R, -0.11], [1.1, -0.06]);
      add('heelL', [0, 0], [0.15, 0], [O, 12], [H, 14], [I - 0.08, 0]);
      add('heelR', [0, 0], [0.15, 0], [O, 16], [H, 18], [I - 0.05, 4], [I, 12], [R, 10], [1.15, 0]);
      add('spineBend', [0.12, 8], [O, -12], [H, -14], [I, 10], [R, 8], [1.1, 2]);
      add('lookPitch', [0.12, 6], [O, -18], [H, -20], [I, 4], [R, 2], [1.3, 0]);
      add('spineTwist', [O, 0], [I, 8], [R, 6]);
      // arms gather low, then open wide and high
      arm('L', 0.12, A(10, -60, 0.8, 140, -20));
      arm('R', 0.12, A(-10, -56, 0.8, -140, -20));
      arm('L', O, A(70, 40, 0.97, 110, -20));
      arm('L', H, A(72, 46, 0.98, 110, -20));
      arm('R', O, A(-50, 56, 0.96, -110, -10));
      arm('R', H, A(-46, 62, 0.97, -110, -10));
      add('handWL', [O, 0.8], [I, 0.8]); add('handElL', [O, 70], [H, 80], [I, -10], [R, 0]); add('handAzL', [O, 40], [I, 60]);
      add('bladeAz', [O, -20], [H, -16], [I, 0]);
      add('bladeEl', [0.12, 60], [O, 70], [H, 74], [I, 86], [R, 86]);
      // plant: scepter driven down before her, free hand sweeping the blessing outward
      arm('R', I, A(8, -46, 0.86, -120, -40));
      arm('R', R, A(8, -42, 0.84, -120, -40));
      arm('L', I, A(60, -10, 0.97, 110, -40));
      arm('L', R, A(64, -14, 0.95, 110, -40));
      add('shrugL', [O, 12], [I, -2], [1.3, 0]);
      add('shrugR', [O, 12], [I, -2], [1.3, 0]);
    }),
  };

  const hit = (side) => ({
    ...base, duration: 1.2, to: 0.7, impact: 0.08, steps: [],
    ch: shot(0.7, (add, arm) => {
      add('weight', [0.06, -0.6], [0.22, -0.5], [0.45, 0]);
      add('pelvisZ', [0.06, -0.07, 'out2'], [0.22, -0.05], [0.5, -0.01], [0.7, 0]);
      add('pelvisY', [0.06, -0.07], [0.22, -0.08]);
      add('pelvisYaw', [0.06, G.pelvisYaw + side * 14], [0.28, G.pelvisYaw + side * 6]);
      add('spineBend', [0.05, -12, 'out2'], [0.2, -4], [0.36, 8], [0.55, 4]);
      add('spineTwist', [0.05, G.spineTwist + side * 24, 'out2'], [0.28, G.spineTwist + side * 8]);
      add('spineSide', [0.05, side * -10, 'out2'], [0.28, side * -3]);
      add('lookPitch', [0.04, -22, 'out2'], [0.18, -6], [0.34, 6], [0.55, 0]);
      add('lookYaw', [0.05, side * 26, 'out2'], [0.28, side * 8], [0.55, 0]);
      arm('L', 0.06, A(20, 0, 0.6, 130, -40));
      add('handElL', [0.06, 60], [0.3, 0]);
      add('shrugL', [0.06, 16], [0.28, 4], [0.7, 0]);
      add('shrugR', [0.06, 12], [0.28, 3], [0.7, 0]);
    }),
  });

  // ---------------------------------------------------------------- Victory: a happy sway, scepter and hand raised high
  const victory = (() => {
    const Q = 2.4;
    const r = (keys) => rep(keys, Q);
    return {
      ...base, loop: true, duration: Q * 4, from: Q * 2, to: Q * 3, steps: [], breathHz: 1 / Q, lookAt: [0, 3.5, 5],
      ch: {
        weight: r([[0, 0.6], [0.6, -0.6], [1.2, 0.6], [1.8, -0.6], [2.4, 0.6]]),
        pelvisY: r([[0, -0.04], [0.3, -0.07], [0.6, -0.04], [0.9, -0.07], [1.2, -0.04], [1.5, -0.07], [1.8, -0.04], [2.1, -0.07], [2.4, -0.04]]),
        pelvisRoll: r([[0, 5], [0.6, -5], [1.2, 5], [1.8, -5], [2.4, 5]]),
        spineSide: r([[0, -6], [0.6, 6], [1.2, -6], [1.8, 6], [2.4, -6]]),
        spineBend: [[0, -6]],
        azR: r([[0, -10], [0.6, 2], [1.2, -10], [1.8, 2], [2.4, -10]]), elR: [[0, 34]], reachR: [[0, 0.95]], poleAzR: [[0, -110]], poleElR: [[0, -40]],
        bladeAz: r([[0, -14], [0.6, 14], [1.2, -14], [1.8, 14], [2.4, -14]]), bladeEl: [[0, 84]],
        azL: r([[0, 40], [0.6, 30], [1.2, 40], [1.8, 30], [2.4, 40]]), elL: [[0, 60]], reachL: [[0, 0.95]], poleAzL: [[0, 110]], poleElL: [[0, -10]],
        handWL: [[0, 0.5]], handElL: r([[0, 80], [0.6, 60], [1.2, 80], [1.8, 60], [2.4, 80]]), handAzL: [[0, 30]],
        lookYaw: r([[0, -6], [0.6, 6], [1.2, -6], [1.8, 6], [2.4, -6]]),
      },
    };
  })();

  return { Idle: idle, Run: run, Attack: attack, Attack2: attack2, Cast: cast, Special: special, Hit: hit(1), Hit2: hit(-1), Victory: victory };
}
