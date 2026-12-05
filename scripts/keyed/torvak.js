// Torvak, the Iron Bastion: a heavy sword-and-board knight (sword right hand, star-shield on the left forearm).
// Rig units: his leg is 0.85 long; he stands ~2.46 tall. +X = his left, +Z = forward. Angles in degrees.
import { rep, armPose, keyArm, shieldOn } from './kit.js';

// the game hangs his shield on the left forearm as posed in the hand-authored knight stance
const SHIELD = shieldOn(
  { x: [-0.02, 0.413, 0.91], y: [0.825, 0.521, -0.219], z: [-0.564, 0.747, -0.351] },
  [0, 1, -0.15], [0, 0.15, 1],
);

const SPRINGS = {
  azR: [30, 0.5], elR: [30, 0.5], reachR: [30, 0.6],
  bladeAz: [24, 0.38], bladeEl: [24, 0.38],
  azL: [14, 0.45], elL: [14, 0.45], reachL: [16, 0.5], poleAzL: [14, 0.6], poleElL: [14, 0.6],
  spineTwist: [17, 0.5], spineBend: [14, 0.42], spineSide: [13, 0.42],
  pelvisYaw: [22, 0.55], pelvisY: [17, 0.4], pelvisPitch: [15, 0.5], pelvisZ: [18, 0.5], pelvisX: [16, 0.5],
  lookPitch: [10, 0.45], lookYaw: [9, 0.5], poleAzR: [20, 0.7], poleElR: [20, 0.7],
  shrugR: [16, 0.45], protR: [16, 0.45], shrugL: [14, 0.5], protL: [14, 0.5], shAz: [16, 0.5], shEl: [16, 0.5],
};

export function torvak(D) {
  // ---------------------------------------------------------------- guard (start and end of every one-shot)
  const shieldGuard = armPose(D, [0.2, -0.78, 0.55], [-0.32, 0.42, 0.85]);
  const G = {
    feet: { L: { at: [0.26, 0.15], yaw: 14 }, R: { at: [-0.25, -0.2], yaw: -30 } },
    weight: 0.05, weightFull: 0.08, pelvisY: -0.075, pelvisYaw: -14, spineTwist: 14, spineBend: 7, spineSide: 0,
    azR: 16, elR: -46, reachR: 0.82, poleAzR: -115, poleElR: -35, bladeAz: 18, bladeEl: 48,
    shieldL: shieldGuard, shAz: -6, shEl: 4,
  };
  const base = {
    sword: true, swordLen: 0.58, shield: SHIELD,
    lookAt: [0, 1.7, 6], headStab: 0.6, dyn: 1.1,
    hipSwing: 0.6, hipRoll: 1.1, shoulderCounter: 0.3, breath: 0.7, breathHz: 0.3125,
    springs: SPRINGS, init: G.feet, defaults: { ikR: 1, ikL: 1 },
  };
  // channel keys holding the guard over [t0, t1]
  const guardCh = (ch, t) => {
    for (const k of ['weight', 'weightFull', 'pelvisY', 'pelvisYaw', 'spineTwist', 'spineBend', 'spineSide', 'azR', 'elR', 'reachR', 'poleAzR', 'poleElR', 'bladeAz', 'bladeEl', 'shAz', 'shEl'])
      (ch[k] ??= []).push([t, G[k]]);
    keyArm(ch, 'L', t, G.shieldL);
  };
  const sortCh = (ch) => {
    for (const k of Object.keys(ch)) {
      const m = new Map();
      for (const key of ch[k]) m.set(Math.round(key[0] * 1000), key); // a later key at the same time wins
      ch[k] = [...m.values()].sort((a, b) => a[0] - b[0]);
    }
    return ch;
  };

  // ---------------------------------------------------------------- Idle: breathing, a slow weight shift, the
  // sword tip drifting and the eyes scanning. One 3.2 s cycle baked from the steady state.
  const P = 3.2;
  const idle = (() => {
    const L = G.shieldL;
    return {
      ...base, loop: true, duration: P * 4, from: P * 2, to: P * 3,
      steps: [],
      ch: {
        weight: rep([[0, G.weight], [1.5, -0.12], [3.2, G.weight]], P),
        weightFull: rep([[0, G.weightFull], [3.2, G.weightFull]], P),
        pelvisY: rep([[0, G.pelvisY], [0.8, G.pelvisY - 0.012], [1.7, G.pelvisY - 0.004], [2.5, G.pelvisY - 0.014], [3.2, G.pelvisY]], P),
        pelvisYaw: rep([[0, G.pelvisYaw], [1.6, G.pelvisYaw - 3], [3.2, G.pelvisYaw]], P),
        spineTwist: rep([[0, G.spineTwist], [1.7, G.spineTwist + 4], [3.2, G.spineTwist]], P),
        spineBend: rep([[0, G.spineBend], [3.2, G.spineBend]], P),
        spineSide: rep([[0, 0], [1.5, 1.5], [3.2, 0]], P),
        azR: rep([[0, G.azR], [1.2, G.azR + 4], [2.4, G.azR - 2], [3.2, G.azR]], P),
        elR: rep([[0, G.elR], [0.9, G.elR + 3], [2.1, G.elR - 2], [3.2, G.elR]], P),
        reachR: rep([[0, G.reachR], [3.2, G.reachR]], P),
        poleAzR: rep([[0, G.poleAzR], [3.2, G.poleAzR]], P), poleElR: rep([[0, G.poleElR], [3.2, G.poleElR]], P),
        bladeAz: rep([[0, G.bladeAz], [1.0, G.bladeAz + 7], [2.2, G.bladeAz - 4], [3.2, G.bladeAz]], P),
        bladeEl: rep([[0, G.bladeEl], [1.3, G.bladeEl - 5], [2.6, G.bladeEl + 3], [3.2, G.bladeEl]], P),
        azL: rep([[0, L.az], [1.6, L.az + 2], [3.2, L.az]], P), elL: rep([[0, L.el], [1.1, L.el + 2], [2.3, L.el - 1.5], [3.2, L.el]], P),
        reachL: rep([[0, L.reach], [3.2, L.reach]], P), poleAzL: rep([[0, L.poleAz], [3.2, L.poleAz]], P), poleElL: rep([[0, L.poleEl], [3.2, L.poleEl]], P),
        shAz: rep([[0, G.shAz], [1.6, G.shAz - 3], [3.2, G.shAz]], P), shEl: rep([[0, G.shEl], [3.2, G.shEl]], P),
        lookYaw: rep([[0, 0], [0.9, 7], [1.5, 6], [2.3, -5], [2.8, -4], [3.2, 0]], P),
        lookPitch: rep([[0, 0], [1.6, 2], [3.2, 0]], P),
        shrugR: rep([[0, 0], [0.8, 2], [1.6, 0], [2.4, 2], [3.2, 0]], P),
        shrugL: rep([[0, 0], [0.8, 2], [1.6, 0], [2.4, 2], [3.2, 0]], P),
      },
    };
  })();

  // ---------------------------------------------------------------- Attack: Sunder, a diagonal cleave from high
  // right to low left. The sim lands the hit 0.32 s after the swing starts: a short, loaded wind-up.
  const attack = (() => {
    const C = 0.2, S = 0.235, I = 0.34, F = 0.5, R = 0.72, E = 1.22;
    const ch = {};
    guardCh(ch, 0);
    guardCh(ch, E);
    const add = (k, ...keys) => (ch[k] ??= []).push(...keys);
    add('weight', [C - 0.04, -0.7], [S, -0.7], [S + 0.06, 0.2], [I, 0.8], [F, 0.9], [R, 0.75], [R + 0.2, 0.85], [0.98, 0.3]);
    add('weightFull', [C, 0.4], [S, 0.4], [I, 0.55], [F, 0.6], [R, 0.5]);
    add('pelvisY', [0.08, -0.068], [C, -0.1], [S, -0.105], [I, -0.13], [F + 0.04, -0.15], [F + 0.18, -0.135], [R, -0.135], [R + 0.25, -0.1]);
    add('pelvisYaw', [0.06, -12], [C, -40], [S, -40], [S + 0.06, -4, 'out2'], [I, 10], [F, 20], [F + 0.16, 18], [R, 16], [R + 0.3, -6]);
    add('pelvisPitch', [0, 0], [C, -2], [I, 6], [F, 9], [R, 8], [E, 0]);
    add('pelvisZ', [0, 0], [C, -0.04], [S, -0.03], [I, 0.06], [F, 0.1], [R, 0.09], [E, 0]);
    add('spineTwist', [0.06, 18], [C, -30], [S + 0.01, -32], [S + 0.07, -14, 'in2'], [I, 12], [F, 32], [F + 0.18, 26], [R, 24], [R + 0.28, 16]);
    add('spineBend', [C, -6], [S, -6], [I, 13], [F, 19], [F + 0.18, 16], [R, 16], [R + 0.26, 10]);
    add('spineSide', [C, 10], [S, 10], [I, -6], [F, -14], [F + 0.18, -10], [R, -9]);
    add('lookPitch', [0, 0], [I, 5], [F, 7], [E, 0]);
    // sword: up and behind the right shoulder, then down through the target to low left
    add('azR', [0.07, 4], [C, -58], [S, -62], [S + 0.05, -30, 'in2'], [I, 24], [I + 0.06, 44], [F, 50], [F + 0.16, 47], [R, 45], [R + 0.3, 24]);
    add('elR', [0.07, -44], [C, 52], [S, 56], [S + 0.05, 42, 'in2'], [I, 0], [I + 0.06, -26], [F, -36], [F + 0.16, -32], [R, -33], [R + 0.3, -40]);
    add('reachR', [C, 0.6], [S, 0.58], [I - 0.03, 0.94], [I + 0.04, 0.98], [F, 0.98], [R, 0.95]);
    add('poleAzR', [C, -85], [S, -85], [I, -60], [F, -20], [R, -30], [R + 0.3, -80]);
    add('poleElR', [C, 30], [S, 30], [I, -10], [F, -40], [R, -40]);
    add('bladeAz', [0.07, 22], [C, 168], [S, 172], [S + 0.05, 135], [I - 0.02, 42, 'in2'], [I + 0.04, 48], [F, 56], [F + 0.16, 54], [R, 54], [R + 0.3, 30]);
    add('bladeEl', [0.07, 40], [C, 4], [S, 0], [S + 0.05, 48], [I - 0.02, 14, 'in2'], [I + 0.04, -30], [F, -46], [F + 0.16, -42], [R, -44], [R + 0.3, 16]);
    // shield: drawn in to the chest as he coils, then swung out and back for balance
    const tuck = armPose(D, [0.1, -0.8, 0.6], [-0.7, 0.15, 0.7]);
    const out = armPose(D, [0.35, -0.85, 0.4], [0.05, 0.25, 0.97]);
    keyArm(ch, 'L', C, tuck); keyArm(ch, 'L', S, tuck);
    keyArm(ch, 'L', F + 0.04, out); keyArm(ch, 'L', R, out);
    add('shAz', [C, -25], [S, -25], [F, 25], [R, 22]);
    add('shEl', [C, 0], [F, -5], [R, -5]);
    add('heelR', [0, 0], [S + 0.02, 0], [I, 18], [F, 24], [R, 22], [R + 0.1, 16], [R + 0.25, 0]);
    add('pivR', [0, 0], [S + 0.02, 0], [I, 18], [F, 26], [R, 26], [R + 0.3, 0]);
    add('shrugR', [0, 0], [C, 12], [S, 12], [I, 0], [F, -4], [E, 0]);
    add('protR', [0, 0], [C, -10], [S, -10], [I, 14], [F, 18], [R, 16], [E, 0]);
    return {
      ...base, duration: E + 0.5, to: E, impact: I,
      steps: [
        // drive off the back foot: the lead foot reaches in as the hips fire, then settles back
        { foot: 'L', t: I - 0.02, at: [0.27, 0.36], yaw: 10, swing: 0.17, roll: 0.04, lift: 0.07, strike: 12, toeOff: 10, slap: 0.07, dip: 2.2 },
        { foot: 'L', t: 1.0, at: G.feet.L.at, yaw: G.feet.L.yaw, swing: 0.26, roll: 0.06, lift: 0.045, strike: 4, toeOff: 8 },
      ],
      ch: sortCh(ch),
    };
  })();

// one-shot scaffold: guard at 0 and at E, `add(channel, ...keys)`
  const shot = (E, fill) => {
    const ch = {};
    guardCh(ch, 0);
    guardCh(ch, E);
    const add = (k, ...keys) => (ch[k] ??= []).push(...keys);
    const arm = (side, t, pose) => keyArm(ch, side, t, pose);
    fill(add, arm);
    return sortCh(ch);
  };

  // ---------------------------------------------------------------- Attack2: backhand, a flat sweep left to right
  const attack2 = (() => {
    const C = 0.21, S = 0.24, I = 0.34, F = 0.5, R = 0.7, E = 1.2;
    return {
      ...base, duration: E + 0.5, to: E, impact: I, steps: [],
      ch: shot(E, (add, arm) => {
        add('weight', [C, 0.75], [S, 0.75], [I, 0.1], [F, -0.55], [R, -0.5], [R + 0.25, -0.2]);
        add('weightFull', [C, 0.35], [I, 0.3], [F, 0.35], [R, 0.3]);
        add('pelvisY', [C, -0.1], [S, -0.105], [I, -0.125], [F, -0.13], [R, -0.12], [R + 0.25, -0.095]);
        add('pelvisYaw', [0.06, -10], [C, 14], [S, 15], [S + 0.05, 4, 'out2'], [I, -16], [F, -38], [F + 0.15, -36], [R, -34], [R + 0.28, -20]);
        add('spineTwist', [0.06, 20], [C, 44], [S, 46], [S + 0.06, 30, 'in2'], [I, 0], [F, -30], [F + 0.15, -26], [R, -24], [R + 0.28, 2]);
        add('spineBend', [C, 12], [I, 10], [F, 8], [R, 8]);
        add('spineSide', [C, -8], [I, 0], [F, 8], [R, 6]);
        add('lookYaw', [C, -18], [I, -4], [F, 10], [R, 8], [E, 0]);
        // sword: drawn across to the left hip, then whipped flat through the target and out to the right
        add('azR', [0.06, 22], [C, 62], [S, 64], [S + 0.05, 48, 'in2'], [I, 8], [I + 0.06, -26], [F, -50], [F + 0.15, -46], [R, -44], [R + 0.3, -12]);
        add('elR', [0.06, -42], [C, -26], [S, -26], [I, -8], [I + 0.06, -6], [F, -10], [F + 0.15, -14], [R, -16], [R + 0.3, -34]);
        add('reachR', [C, 0.66], [S, 0.64], [I, 0.97], [F, 0.98], [R, 0.95]);
        add('poleAzR', [C, -40], [S, -40], [I, -90], [F, -150], [R, -150], [R + 0.3, -120]);
        add('poleElR', [C, -60], [I, -45], [F, -20], [R, -25]);
        add('bladeAz', [0.06, 30], [C, 130], [S, 134], [S + 0.05, 110], [I - 0.02, 30, 'in2'], [I + 0.04, -20], [F, -88], [F + 0.15, -84], [R, -82], [R + 0.3, -30]);
        add('bladeEl', [0.06, 42], [C, 14], [S, 12], [I, 4], [F, 2], [F + 0.15, 8], [R, 10], [R + 0.3, 30]);
        // shield opens out to the left as he coils, then snaps back in front
        const open_ = armPose(D, [0.5, -0.8, 0.2], [0.35, 0.3, 0.88]);
        arm('L', C, open_); arm('L', S, open_);
        arm('L', F, armPose(D, [0.15, -0.75, 0.6], [-0.4, 0.4, 0.82]));
        arm('L', R, armPose(D, [0.15, -0.75, 0.6], [-0.4, 0.4, 0.82]));
        add('shAz', [C, 30], [S, 30], [F, -10], [R, -8]);
        add('heelL', [0, 0], [I, 0], [F, 14], [R, 12], [R + 0.25, 0]);
        add('pivL', [0, 0], [I, 0], [F, -14], [R, -14], [R + 0.3, 0]);
        add('protR', [C, 16], [I, 6], [F, -12], [R, -10], [E, 0]);
      }),
    };
  })();

  // ---------------------------------------------------------------- Attack3: overhead chop, rising onto the toes and
  // crashing down through the target with a step in
  const attack3 = (() => {
    const C = 0.22, S = 0.25, I = 0.35, F = 0.5, R = 0.72, E = 1.25;
    return {
      ...base, duration: E + 0.5, to: E, impact: I,
      steps: [
        { foot: 'L', t: I - 0.01, at: [0.25, 0.4], yaw: 10, swing: 0.2, roll: 0.05, lift: 0.08, strike: 14, toeOff: 10, slap: 0.07, dip: 2.6 },
        { foot: 'L', t: 1.02, at: G.feet.L.at, yaw: G.feet.L.yaw, swing: 0.28, roll: 0.06, lift: 0.045, strike: 4, toeOff: 8 },
      ],
      ch: shot(E, (add, arm) => {
        add('weight', [C, -0.6], [S, -0.55], [I, 0.75], [F, 0.85], [R, 0.75], [R + 0.25, 0.4]);
        add('weightFull', [C, 0.3], [I, 0.55], [F, 0.6], [R, 0.5]);
        add('pelvisY', [0.08, -0.06], [C, -0.03], [S, -0.035], [I, -0.15], [F + 0.03, -0.18], [F + 0.18, -0.16], [R, -0.155], [R + 0.25, -0.11]);
        add('pelvisYaw', [C, -22], [S, -22], [I, 0], [F, 6], [R, 4], [R + 0.3, -8]);
        add('pelvisPitch', [C, -6], [I, 5], [F, 7], [R, 6], [E, 0]);
        add('pelvisZ', [C, -0.05], [I, 0.06], [F, 0.1], [R, 0.09], [E, 0]);
        add('spineTwist', [C, -6], [S, -8], [I, 6], [F, 10], [R, 10], [R + 0.3, 12]);
        add('spineBend', [0.06, 4], [C, -16], [S, -17], [S + 0.05, -8, 'in2'], [I, 14], [F, 18], [F + 0.18, 15], [R, 14], [R + 0.3, 10]);
        add('spineSide', [C, 6], [I, -2], [F, -4], [R, -3]);
        add('lookPitch', [C, -8], [I, 6], [F, 8], [R, 6], [E, 0]);
        add('heelL', [0, 0], [0.08, 0], [C, 10], [S, 10], [I - 0.08, 0]);
        add('heelR', [0, 0], [0.08, 0], [C, 14], [S, 14], [I, 20], [F, 22], [R, 20], [R + 0.25, 0]);
        // sword: straight up over the head, then down the centre line
        add('azR', [0.07, 10], [C, 28], [S, 30], [S + 0.05, 30, 'in2'], [I, 34], [I + 0.06, 36], [F, 36], [R, 34], [R + 0.3, 22]);
        add('elR', [0.07, -20], [C, 74], [S, 78], [S + 0.05, 62, 'in2'], [I, 0], [I + 0.06, -24], [F, -36], [F + 0.15, -32], [R, -33], [R + 0.3, -40]);
        add('reachR', [C, 0.78], [S, 0.76], [I, 0.97], [F, 0.98], [R, 0.95]);
        add('poleAzR', [C, -90], [I, -80], [F, -60], [R, -60], [R + 0.3, -100]);
        add('poleElR', [C, 10], [I, -20], [F, -40], [R, -40]);
        add('bladeAz', [0.07, 20], [C, 176], [S, 178], [S + 0.05, 170], [I - 0.03, 30, 'in2'], [I + 0.04, 26], [F, 24], [R, 24], [R + 0.3, 20]);
        add('bladeEl', [0.07, 60], [C, 40], [S, 36], [S + 0.05, 70], [I - 0.03, 10, 'in2'], [I + 0.04, -24], [F, -48], [F + 0.15, -44], [R, -45], [R + 0.3, 20]);
        // shield swings low and out of the way, then comes back up in guard
        const low = armPose(D, [0.3, -0.95, 0.05], [0.05, 0.12, 1]);
        arm('L', C, low); arm('L', S, low); arm('L', F, low); arm('L', R, low);
        add('shAz', [C, 10], [F, 10], [R, 10]);
        add('shrugR', [C, 16], [S, 16], [I, 0], [F, -6], [E, 0]);
        add('protR', [C, -6], [I, 16], [F, 20], [R, 18], [E, 0]);
      }),
    };
  })();

  // ---------------------------------------------------------------- Run: a heavy jog, shield carried forward and the
  // sword arm pumping. One stride (two steps) baked from the steady state; the game moves the hero.
  const run = (() => {
    const T = 0.7, half = T / 2, len = 0.74, w = 0.17, t0 = 0.3, n = 16;
    const steps = [];
    for (let k = 0; k < n; k++) {
      const L = k % 2 === 0;
      steps.push({ foot: L ? 'L' : 'R', t: t0 + k * half, at: [L ? w : -w, (k === 0 ? 0.5 : k + 0.5) * len], yaw: L ? 6 : -6, swing: 0.3, roll: 0.09, lift: 0.1, strike: 12, toeOff: 34, slap: 0.08 });
    }
    // per-stride keys: phase 0 = left foot strikes (right arm forward), phase T/2 = right foot strikes
    const per = (a, b, ease) => { const out = []; for (let k = 0; k < n / 2 + 1; k++) { const t = t0 + k * T; out.push([t, a], [t + half, b]); } return out; };
    const S = shieldGuard;
    const from = t0 + 6 * half + 0.02;
    return {
      ...base, loop: true, duration: t0 + n * half, from, to: from + T,
      init: { L: { at: [0.17, 0], yaw: 4 }, R: { at: [-0.17, 0], yaw: -4 } },
      hipSwing: 1.2, hipRoll: 1.2, shoulderCounter: 0.5, dyn: 1.0, headStab: 0.8, lookAt: undefined, lookPitch: -4, sigma: 0.16, loadDip: 0.02,
      steps,
      ch: {
        pelvisY: [[0, -0.06]], pelvisPitch: [[0, 7]], spineBend: [[0, 14]], spineTwist: [[0, 4]], pelvisYaw: [[0, 0]],
        azR: per(18, -14), elR: per(-24, -58), reachR: per(0.78, 0.9), poleAzR: [[0, -110]], poleElR: [[0, -30]],
        bladeAz: per(14, 20), bladeEl: per(40, 24),
        azL: per(S.az + 3, S.az - 2), elL: per(S.el - 3, S.el + 4), reachL: [[0, S.reach]], poleAzL: [[0, S.poleAz]], poleElL: [[0, S.poleEl]],
        shAz: [[0, -4]], shEl: [[0, 6]],
      },
    };
  })();

  // ---------------------------------------------------------------- Cast: Bulwark Charge. Brace behind the shield, two
  // driving steps (the sim carries him through the dash), bash on the impact, gather back into guard.
  const cast = (() => {
    const B = 0.1, I = 0.42, E = 0.95, dz = 1.5;
    const wall = armPose(D, [0.05, -0.45, 0.9], [-0.55, 0.3, 0.78]);
    const bash = armPose(D, [0.0, -0.25, 0.97], [-0.3, 0.15, 0.94]);
    return {
      ...base, duration: E + 0.5, to: E, impact: I, travel: [0.04, I],
      steps: [
        { foot: 'R', t: 0.22, at: [-0.2, 0.55], yaw: -14, swing: 0.17, roll: 0.04, lift: 0.08, strike: 8, toeOff: 30, slap: 0.06 },
        { foot: 'L', t: 0.36, at: [0.24, 1.2], yaw: 10, swing: 0.16, roll: 0.04, lift: 0.08, strike: 10, toeOff: 30, slap: 0.06 },
        { foot: 'R', t: I + 0.05, at: [-0.24, 1.32], yaw: -26, swing: 0.13, roll: 0.03, lift: 0.06, strike: 6, toeOff: 24, slap: 0.06 },
        // settle: front foot slides into the guard stance
        { foot: 'L', t: 0.8, at: [G.feet.L.at[0], G.feet.L.at[1] + dz], yaw: G.feet.L.yaw, swing: 0.24, roll: 0.05, lift: 0.04, strike: 4, toeOff: 8 },
        { foot: 'R', t: 0.66, at: [G.feet.R.at[0], G.feet.R.at[1] + dz], yaw: G.feet.R.yaw, swing: 0.2, roll: 0.05, lift: 0.045, strike: 4, toeOff: 10 },
      ],
      ch: shot(E, (add, arm) => {
        add('weight', [B, -0.3], [0.22, -0.6], [0.36, 0.6], [I, 0.85], [0.6, 0.6], [0.8, 0.2]);
        add('weightFull', [B, 0.2], [I, 0.6], [0.6, 0.4]);
        add('pelvisY', [B, -0.14], [0.3, -0.13], [I, -0.16], [0.55, -0.15], [0.75, -0.11]);
        add('pelvisYaw', [B, 6], [0.3, 4], [I, -6], [0.6, -8], [0.8, -12]);
        add('pelvisPitch', [B, 10], [I, 14], [0.6, 10], [E, 0]);
        add('spineTwist', [B, -8], [0.3, -6], [I - 0.04, -14], [I + 0.02, 10, 'out2'], [0.6, 12], [0.8, 14]);
        add('spineBend', [B, 22], [0.3, 24], [I, 18], [0.55, 16], [0.75, 10]);
        add('spineSide', [B, -4], [I, 2], [0.6, 0]);
        add('lookPitch', [B, -12], [I, -10], [0.6, -4], [E, 0]);
        arm('L', B, wall); arm('L', I - 0.07, wall); arm('L', I, bash); arm('L', I + 0.1, bash); arm('L', 0.62, wall);
        add('shAz', [B, 4], [I, 0], [0.6, -4]);
        add('shEl', [B, 6], [I, 2], [0.6, 4]);
        // sword arm cocked low behind, ready to follow up
        add('azR', [B, -30], [I, -36], [0.6, -20], [0.8, 4]);
        add('elR', [B, -62], [I, -58], [0.6, -50]);
        add('reachR', [B, 0.92], [I, 0.95], [0.6, 0.9]);
        add('poleAzR', [B, -150], [0.6, -130]);
        add('poleElR', [B, -20], [0.6, -30]);
        add('bladeAz', [B, 170], [I, 172], [0.6, 120], [0.8, 40]);
        add('bladeEl', [B, 10], [I, 8], [0.6, 30]);
        add('shrugL', [B, 10], [I, 14], [0.6, 4], [E, 0]);
        add('protL', [B, 10], [I, 22], [0.6, 8], [E, 0]);
      }),
    };
  })();

  // ---------------------------------------------------------------- Special: Aegis of the Fallen Star. Rise onto the
  // toes with the star-shield raised, then drop to one knee and drive it into the ground.
  const special = (() => {
    const U = 0.38, K = 0.62, I = 0.65, H = 0.92, E = 1.45;
    const high = armPose(D, [0.3, 0.55, 0.78], [-0.2, 0.9, 0.38]);
    const drive = armPose(D, [0.15, -0.35, 0.93], [-0.12, -0.85, 0.5]);
    return {
      ...base, duration: E + 0.5, to: E, impact: I,
      steps: [
        { foot: 'L', t: K - 0.02, at: [0.3, 0.48], yaw: 12, swing: 0.2, roll: 0.05, lift: 0.1, strike: 10, toeOff: 12, slap: 0.06, dip: 3 },
        { foot: 'L', t: 1.22, at: G.feet.L.at, yaw: G.feet.L.yaw, swing: 0.3, roll: 0.06, lift: 0.05, strike: 4, toeOff: 10 },
      ],
      ch: shot(E, (add, arm) => {
        add('weight', [0.12, -0.2], [U, -0.5], [K, 0.6], [H, 0.5], [1.15, 0.3]);
        add('weightFull', [U, 0.2], [K, 0.5], [H, 0.5], [1.15, 0.3]);
        add('pelvisY', [0.12, -0.11], [U, 0.0], [U + 0.1, 0.005], [K - 0.04, -0.08, 'in2'], [I + 0.02, -0.4], [I + 0.12, -0.43], [H, -0.42], [1.15, -0.2]);
        add('pelvisYaw', [U, -16], [I, -4], [H, -4], [1.15, -10]);
        add('pelvisPitch', [U, -8], [I, 8], [H, 7], [E, 0]);
        add('pelvisZ', [U, -0.05], [I, 0.05], [H, 0.05], [E, 0]);
        add('spineTwist', [U, 10], [I, 4], [H, 6], [1.15, 12]);
        add('spineBend', [0.12, 12], [U, -18], [U + 0.1, -20], [K - 0.04, -8, 'in2'], [I, 14], [I + 0.1, 17], [H, 15], [1.15, 10]);
        add('spineSide', [U, 6], [I, -2], [H, -2]);
        add('lookPitch', [U, -24], [U + 0.1, -26], [I, 10], [H, 6], [E, 0]);
        add('heelL', [0, 0], [0.12, 0], [U, 18], [U + 0.1, 18], [K - 0.12, 0]);
        add('heelR', [0, 0], [0.12, 0], [U, 22], [U + 0.1, 22], [K - 0.06, 30], [I, 62], [H, 62], [1.12, 30], [1.25, 0]);
        // shield: raised high over the head, then slammed down in front of him
        arm('L', 0.12, armPose(D, [0.2, -0.85, 0.5], [-0.3, 0.2, 0.93]));
        arm('L', U, high); arm('L', U + 0.1, high);
        arm('L', I, drive); arm('L', H, drive);
        arm('L', 1.15, shieldGuard);
        add('shAz', [U, 0], [I, 0], [H, 0]);
        add('shEl', [U, 50], [U + 0.1, 52], [I, -6], [H, -4], [1.15, 2]);
        // sword arm flung out wide and back for the drop
        add('azR', [0.12, 6], [U, -50], [I, -70], [H, -66], [1.15, -10]);
        add('elR', [0.12, -50], [U, 10], [I, -20], [H, -26], [1.15, -42]);
        add('reachR', [U, 0.92], [I, 0.98], [H, 0.96]);
        add('poleAzR', [U, -150], [I, -170], [H, -170], [1.15, -120]);
        add('poleElR', [U, 0], [I, -10]);
        add('bladeAz', [U, -60], [I, -110], [H, -108], [1.15, 10]);
        add('bladeEl', [U, 60], [I, 14], [H, 12], [1.15, 45]);
        add('shrugL', [U, 18], [I, -6], [H, -4], [E, 0]);
        add('shrugR', [U, 10], [I, -4], [E, 0]);
      }),
    };
  })();

  // ---------------------------------------------------------------- Hit: a blow to the front (Hit) or the head (Hit2)
  const hit = (side) => {
    const E = 0.75;
    return {
      ...base, duration: E + 0.5, to: E, impact: 0.1, steps: [],
      ch: shot(E, (add, arm) => {
        add('weight', [0.08, -0.5], [0.25, -0.4], [0.5, -0.05]);
        add('pelvisZ', [0, 0], [0.07, -0.08, 'out2'], [0.25, -0.06], [0.55, -0.01], [E, 0]);
        add('pelvisY', [0.07, -0.1], [0.22, -0.11], [0.5, -0.085]);
        add('pelvisYaw', [0.07, G.pelvisYaw + side * 12], [0.3, G.pelvisYaw + side * 8]);
        add('spineBend', [0.06, -14, 'out2'], [0.22, -6], [0.4, 10], [0.6, 7]);
        add('spineTwist', [0.06, G.spineTwist + side * 22, 'out2'], [0.3, G.spineTwist + side * 10]);
        add('spineSide', [0.06, side * -10, 'out2'], [0.3, side * -4]);
        add('lookPitch', [0.05, -22, 'out2'], [0.2, -8], [0.38, 6], [0.6, 0]);
        add('lookYaw', [0.06, side * 26, 'out2'], [0.3, side * 10], [0.6, 0]);
        arm('L', 0.07, armPose(D, [0.3, -0.7, 0.4], [-0.1, 0.55, 0.8]));
        add('shAz', [0.07, 18], [0.3, 6]);
        add('shEl', [0.07, 20], [0.3, 10]);
        add('azR', [0.07, -20], [0.3, 0]);
        add('elR', [0.07, -30], [0.3, -40]);
        add('bladeAz', [0.07, -30], [0.3, 0]);
        add('bladeEl', [0.07, 70], [0.3, 55]);
        add('shrugL', [0.07, 14], [0.3, 4], [E, 0]);
        add('shrugR', [0.07, 14], [0.3, 4], [E, 0]);
      }),
    };
  };

  // ---------------------------------------------------------------- Victory: sword raised to the sky, shield at his side
  const victory = (() => {
    const Q = 2.4;
    const low = armPose(D, [0.35, -0.9, 0.15], [0.2, -0.4, 0.9]);
    return {
      ...base, loop: true, duration: Q * 4, from: Q * 2, to: Q * 3, steps: [], lookAt: [0, 4.5, 5], breathHz: 1 / Q,
      ch: {
        weight: rep([[0, 0.1], [1.2, -0.05], [2.4, 0.1]], Q),
        pelvisY: rep([[0, -0.05], [0.25, -0.08], [0.55, -0.045], [1.2, -0.05], [1.45, -0.08], [1.75, -0.045], [2.4, -0.05]], Q),
        pelvisYaw: rep([[0, -10], [1.2, -14], [2.4, -10]], Q),
        spineTwist: rep([[0, 10], [1.2, 14], [2.4, 10]], Q),
        spineBend: rep([[0, -10], [0.3, -4], [0.6, -12], [1.2, -10], [1.5, -4], [1.8, -12], [2.4, -10]], Q),
        spineSide: rep([[0, 4], [1.2, 2], [2.4, 4]], Q),
        azR: rep([[0, 4], [1.2, 0], [2.4, 4]], Q),
        elR: rep([[0, 78], [0.3, 66], [0.6, 80], [1.2, 78], [1.5, 66], [1.8, 80], [2.4, 78]], Q),
        reachR: rep([[0, 0.95], [0.3, 0.86], [0.6, 0.97], [1.2, 0.95], [1.5, 0.86], [1.8, 0.97], [2.4, 0.95]], Q),
        poleAzR: [[0, -100]], poleElR: [[0, -10]],
        bladeAz: rep([[0, 16], [1.2, 8], [2.4, 16]], Q), bladeEl: rep([[0, 52], [0.3, 44], [0.6, 56], [1.2, 52], [1.5, 44], [1.8, 56], [2.4, 52]], Q),
        azL: [[0, low.az]], elL: [[0, low.el]], reachL: [[0, low.reach]], poleAzL: [[0, low.poleAz]], poleElL: [[0, low.poleEl]],
        shAz: [[0, 30]], shEl: [[0, 0]],
        shrugR: rep([[0, 10], [0.3, 4], [0.6, 12], [1.2, 10], [1.5, 4], [1.8, 12], [2.4, 10]], Q),
      },
    };
  })();

  return { Idle: idle, Run: run, Attack: attack, Attack2: attack2, Attack3: attack3, Cast: cast, Special: special, Hit: hit(1), Hit2: hit(-1), Victory: victory };
}
