import * as THREE from 'three';
import type { Arena } from './arena';
import { FRAME, type VFX } from './vfx';

/** Always-on atmosphere: brazier fire, crystal sparkles, fireflies, drifting petals. */
export class Ambient {
  private acc = 0;
  constructor(
    private arena: Arena,
    private vfx: VFX,
  ) {}

  update(dt: number) {
    this.acc += dt;
    if (this.acc < 1 / 30) return;
    const k = this.acc;
    this.acc = 0;
    const forge = this.arena.theme === 'skyforge';
    for (const b of this.arena.braziers) {
      if (forge) {
        // molten crucibles: heat haze glow, sparks and a thin column of smoke, no open flame
        if (Math.random() < 0.5) this.vfx.emit({ pos: b, spread: 0.35, spreadY: 0.05, up: 0.6, speed: 0.1, life: [0.5, 0.9], size: [0.9, 0.4], color: '#ffb347', color1: '#ff3a0a', alpha: [0.35, 0], frame: FRAME.glow }, 1);
        if (Math.random() < 0.4) this.vfx.emit({ pos: b.clone().setY(b.y + 0.2), spread: 0.3, up: 3.2, speed: 0.9, life: [0.7, 1.4], size: [0.07, 0.02], color: '#ffe08a', color1: '#ff5a1a', frame: FRAME.glow, drag: 0.5 }, 1);
        if (Math.random() < 0.25) this.vfx.emit({ pos: b.clone().setY(b.y + 0.5), spread: 0.25, up: 1.1, speed: 0.15, life: [1.8, 2.8], size: [0.5, 1.8], color: '#2a2230', alpha: [0.22, 0], frame: FRAME.smoke, additive: false, spin: 0.5 }, 1);
        continue;
      }
      this.vfx.emit({ pos: b, spread: 0.22, spreadY: 0.2, up: 2.2, speed: 0.2, life: [0.35, 0.7], size: [0.75, 0.15], color: '#ffd36a', color1: '#ff3a0a', alpha: [0.85, 0], frame: FRAME.glow }, 2);
      if (Math.random() < 0.5) this.vfx.emit({ pos: b.clone().setY(b.y + 0.4), spread: 0.15, up: 2.8, speed: 0.6, life: [0.8, 1.5], size: [0.06, 0.02], color: '#ffe08a', color1: '#ff5a1a', frame: FRAME.glow, drag: 0.6 }, 1);
      if (Math.random() < 0.3) this.vfx.emit({ pos: b.clone().setY(b.y + 0.8), spread: 0.2, up: 1.4, speed: 0.2, life: [1.2, 2], size: [0.4, 1.4], color: '#2a201e', alpha: [0.25, 0], frame: FRAME.smoke, additive: false, spin: 0.6 }, 1);
    }
    if (Math.random() < 8 * k) {
      const c = this.arena.crystals[Math.floor(Math.random() * this.arena.crystals.length)];
      if (c) this.vfx.emit({ pos: c, spread: 0.7, up: 0.4, life: [0.6, 1.2], size: [0.18, 0.02], color: '#d0ffff', color1: '#2ad8ff', frame: FRAME.star, spin: 2 }, 1);
    }
    // fireflies / motes around the arena
    if (Math.random() < (forge ? 3 : 5) * k) {
      const a = Math.random() * Math.PI * 2;
      const d = 4 + Math.random() * 6;
      this.vfx.emit({ pos: new THREE.Vector3(Math.cos(a) * d, 0.5 + Math.random() * 2.5, Math.sin(a) * d), speed: 0.25, life: [2.5, 4.5], size: [0.09, 0.05], color: '#fff3b0', color1: '#ffb347', alpha: [0.9, 0], frame: FRAME.glow, drag: 0.1 }, 1);
    }
    // blossom petals drifting over the arena (the Skyforge has ash and embers instead)
    if (forge) {
      if (Math.random() < 2 * k) this.vfx.emit({ pos: new THREE.Vector3(-12 + Math.random() * 6, 3 + Math.random() * 4, (Math.random() - 0.5) * 16), vel: new THREE.Vector3(0.9, -0.25, 0.25), speed: 0.3, life: [6, 9], size: [0.06, 0.05], color: '#b9a9a6', alpha: [0.6, 0.3], frame: FRAME.glow, additive: false, spin: 3 }, 1);
    } else if (Math.random() < 3 * k) {
      this.vfx.emit({ pos: new THREE.Vector3(-12 + Math.random() * 6, 4 + Math.random() * 3, (Math.random() - 0.5) * 16), vel: new THREE.Vector3(1.2, -0.45, 0.3), speed: 0.3, life: [6, 9], size: [0.09, 0.09], color: '#ffc4dc', alpha: [0.9, 0.6], frame: FRAME.glow, spin: 4 }, 1);
    }
  }
}
