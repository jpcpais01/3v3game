// Lyra: a storm archer, bow in the left hand. Her shots stay on the procedural archery IK
// (src/render/archery.ts); these are her idle, run, hits and victory. Rig units: leg 0.85, ~2.29 tall. +X = her left, +Z forward. Angles in degrees.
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

export function lyra(D) {
  const G = {
    feet: { L: { at: [0.17, 0.12], yaw: 16 }, R: { at: [-0.17, -0.12], yaw: -22 } },
    weight: -0.2, weightFull: 0.1, pelvisY: -0.04, pelvisYaw: -8, pelvisRoll: -2, spineTwist: 8, spineBend: 2, spineSide: 1,
    // bow held low in the left hand, tipped forward; the right hand rests ready by the quiver strap
    bladeAzL: 20, bladeElL: 62,
    arms: {
      L: armPose(D, [0.35, -0.9, 0.2], [0.1, -0.55, 0.83]),
      R: armPose(D, [-0.35, -0.9, 0.2], [0.3, -0.5, 0.8]),
    },
  };
  const { shot } = guardKit(G);
  const base = {
    swordL: true, swordLen: 0.4, wristLo: 50,
    // the bow arm keeps its hand-authored pose (the bow reads best as the archery rig set it up)
    keep: ['clavicle.L', 'upperArm.L', 'foreArm.L', 'hand.L'],
    lookAt: [0, 1.8, 6], headStab: 0.75, dyn: 0.9,
    hipSwing: 0.7, hipRoll: 1.2, shoulderCounter: 0.3, breath: 0.8,
    springs: SPRINGS, init: G.feet, defaults: { ikR: 1, ikL: 1 },
  };

  const P = 3.0;
  const idle = (() => {
    const R = G.arms.R, L = G.arms.L;
    const r = (keys) => rep(keys, P);
    return {
      ...base, loop: true, duration: P * 4, from: P * 2, to: P * 3, breathHz: 1 / P,
      steps: [],
      ch: {
        weight: r([[0, G.weight], [1.5, -0.4], [3, G.weight]]), weightFull: [[0, G.weightFull]],
        pelvisY: [[0, G.pelvisY]], pelvisRoll: r([[0, G.pelvisRoll], [1.5, -4], [3, G.pelvisRoll]]),
        pelvisYaw: r([[0, G.pelvisYaw], [1.5, G.pelvisYaw - 4], [3, G.pelvisYaw]]),
        spineTwist: r([[0, G.spineTwist], [1.5, G.spineTwist + 4], [3, G.spineTwist]]),
        spineBend: [[0, G.spineBend]], spineSide: r([[0, G.spineSide], [1.5, 3], [3, G.spineSide]]),
        azL: r([[0, L.az], [1.5, L.az + 3], [3, L.az]]), elL: r([[0, L.el], [1.5, L.el + 3], [3, L.el]]), reachL: [[0, L.reach]], poleAzL: [[0, L.poleAz]], poleElL: [[0, L.poleEl]],
        bladeAzL: r([[0, G.bladeAzL], [1.5, G.bladeAzL + 8], [3, G.bladeAzL]]), bladeElL: r([[0, G.bladeElL], [1.5, G.bladeElL - 5], [3, G.bladeElL]]),
        // the draw hand fidgets: fingers to the quiver strap and back
        azR: r([[0, R.az], [0.9, R.az - 6], [1.6, R.az + 10], [2.3, R.az + 2], [3, R.az]]),
        elR: r([[0, R.el], [0.9, R.el + 4], [1.6, R.el + 22], [2.3, R.el + 6], [3, R.el]]),
        reachR: r([[0, R.reach], [1.6, R.reach - 0.2], [3, R.reach]]), poleAzR: [[0, R.poleAz]], poleElR: [[0, R.poleEl]],
        lookYaw: r([[0, 0], [0.8, -9], [1.5, -7], [2.2, 6], [3, 0]]), lookPitch: r([[0, 0], [1.5, -3], [3, 0]]),
      },
    };
  })();

  const run = (() => {
    const T = 21 / 30, half = T / 2, len = 0.76, w = 0.13, t0 = 0.3, n = 16;
    const steps = [];
    for (let k = 0; k < n; k++) {
      const L = k % 2 === 0;
      steps.push({ foot: L ? 'L' : 'R', t: t0 + k * half, at: [L ? w : -w, (k === 0 ? 0.5 : k + 0.5) * len], yaw: L ? 5 : -5, swing: 0.29, roll: 0.08, lift: 0.1, strike: 10, toeOff: 34, slap: 0.07 });
    }
    const per = (a, b) => { const out = []; for (let k = 0; k < n / 2 + 1; k++) { const t = t0 + k * T; out.push([t, a], [t + half, b]); } return out; };
    const from = t0 + 6 * half + 0.02;
    return {
      ...base, loop: true, duration: t0 + n * half, from, to: from + T,
      init: { L: { at: [0.13, 0], yaw: 4 }, R: { at: [-0.13, 0], yaw: -4 } },
      hipSwing: 1.3, hipRoll: 1.2, shoulderCounter: 0.6, dyn: 1.0, headStab: 0.85, lookAt: undefined, lookPitch: -3, sigma: 0.15, loadDip: 0.02,
      steps,
      ch: {
        pelvisY: [[0, -0.05]], pelvisPitch: [[0, 6]], spineBend: [[0, 10]],
        // bow carried low and forward in the left hand, the right arm pumping
        azL: per(6, 12), elL: per(-48, -40), reachL: [[0, 0.88]], poleAzL: [[0, 140]], poleElL: [[0, -30]],
        bladeAzL: per(30, 24), bladeElL: per(40, 46),
        azR: per(-16, -4), elR: per(-30, -68), reachR: per(0.72, 0.95), poleAzR: [[0, -160]], poleElR: [[0, -10]],
      },
    };
  })();

  const hit = (side) => ({
    ...base, duration: 1.2, to: 0.7, impact: 0.08, steps: [],
    ch: shot(0.7, (add, arm) => {
      add('weight', [0.06, -0.6], [0.22, -0.5], [0.45, -0.25]);
      add('pelvisZ', [0.06, -0.07, 'out2'], [0.22, -0.05], [0.5, -0.01], [0.7, 0]);
      add('pelvisY', [0.06, -0.08], [0.22, -0.09]);
      add('pelvisYaw', [0.06, G.pelvisYaw + side * 14], [0.28, G.pelvisYaw + side * 6]);
      add('spineBend', [0.05, -12, 'out2'], [0.2, -4], [0.36, 8], [0.55, 4]);
      add('spineTwist', [0.05, G.spineTwist + side * 24, 'out2'], [0.28, G.spineTwist + side * 8]);
      add('spineSide', [0.05, side * -10, 'out2'], [0.28, side * -3]);
      add('lookPitch', [0.04, -22, 'out2'], [0.18, -6], [0.34, 6], [0.55, 0]);
      add('lookYaw', [0.05, side * 26, 'out2'], [0.28, side * 8], [0.55, 0]);
      arm('R', 0.06, A(-10, -10, 0.6, -130, -40));
      add('shrugL', [0.06, 14], [0.28, 4], [0.7, 0]);
      add('shrugR', [0.06, 16], [0.28, 4], [0.7, 0]);
    }),
  });

  // Victory: the bow raised high, a little bounce
  const victory = (() => {
    const Q = 2.4;
    const r = (keys) => rep(keys, Q);
    return {
      ...base, loop: true, duration: Q * 4, from: Q * 2, to: Q * 3, steps: [], breathHz: 1 / Q, lookAt: [0, 3.5, 5],
      ch: {
        weight: r([[0, 0.3], [1.2, 0.15], [2.4, 0.3]]),
        pelvisY: r([[0, -0.03], [0.3, -0.055], [0.6, -0.025], [1.2, -0.03], [1.5, -0.055], [1.8, -0.025], [2.4, -0.03]]),
        pelvisYaw: [[0, 8]], spineTwist: [[0, -8]], spineBend: r([[0, -8], [0.3, -3], [0.6, -10], [1.2, -8], [1.5, -3], [1.8, -10], [2.4, -8]]),
        azL: r([[0, 20], [1.2, 14], [2.4, 20]]), elL: r([[0, 36], [0.3, 28], [0.6, 40], [1.2, 36], [1.5, 28], [1.8, 40], [2.4, 36]]),
        reachL: [[0, 0.95]], poleAzL: [[0, 110]], poleElL: [[0, -40]],
        bladeAzL: r([[0, 0], [1.2, 10], [2.4, 0]]), bladeElL: [[0, 86]],
        azR: [[0, -6]], elR: [[0, -40]], reachR: [[0, 0.7]], poleAzR: [[0, -140]], poleElR: [[0, -20]],
        shrugL: r([[0, 10], [0.3, 4], [0.6, 12], [1.2, 10], [1.5, 4], [1.8, 12], [2.4, 10]]),
      },
    };
  })();

  return { Idle: idle, Run: run, Hit: hit(1), Hit2: hit(-1), Victory: victory };
}
