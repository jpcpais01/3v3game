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
    for (const b of this.arena.braziers) {
      this.vfx.emit({ pos: b, spread: 0.22, spreadY: 0.2, up: 2.2, speed: 0.2, life: [0.35, 0.7], size: [0.75, 0.15], color: '#ffd36a', color1: '#ff3a0a', alpha: [0.85, 0], frame: FRAME.glow }, 2);
      if (Math.random() < 0.5) this.vfx.emit({ pos: b.clone().setY(b.y + 0.4), spread: 0.15, up: 2.8, speed: 0.6, life: [0.8, 1.5], size: [0.06, 0.02], color: '#ffe08a', color1: '#ff5a1a', frame: FRAME.glow, drag: 0.6 }, 1);
      if (Math.random() < 0.3) this.vfx.emit({ pos: b.clone().setY(b.y + 0.8), spread: 0.2, up: 1.4, speed: 0.2, life: [1.2, 2], size: [0.4, 1.4], color: '#2a201e', alpha: [0.25, 0], frame: FRAME.smoke, additive: false, spin: 0.6 }, 1);
    }
    if (Math.random() < 8 * k) {
      const c = this.arena.crystals[Math.floor(Math.random() * this.arena.crystals.length)];
      if (c) this.vfx.emit({ pos: c, spread: 0.7, up: 0.4, life: [0.6, 1.2], size: [0.18, 0.02], color: '#d0ffff', color1: '#2ad8ff', frame: FRAME.star, spin: 2 }, 1);
    }
    // fireflies / motes around the arena
    if (Math.random() < 5 * k) {
      const a = Math.random() * Math.PI * 2;
      const d = 4 + Math.random() * 6;
      this.vfx.emit({ pos: new THREE.Vector3(Math.cos(a) * d, 0.5 + Math.random() * 2.5, Math.sin(a) * d), speed: 0.25, life: [2.5, 4.5], size: [0.09, 0.05], color: '#fff3b0', color1: '#ffb347', alpha: [0.9, 0], frame: FRAME.glow, drag: 0.1 }, 1);
    }
    // blossom petals drifting over the arena
    if (Math.random() < 3 * k) {
      this.vfx.emit({ pos: new THREE.Vector3(-12 + Math.random() * 6, 4 + Math.random() * 3, (Math.random() - 0.5) * 16), vel: new THREE.Vector3(1.2, -0.45, 0.3), speed: 0.3, life: [6, 9], size: [0.09, 0.09], color: '#ffc4dc', alpha: [0.9, 0.6], frame: FRAME.glow, spin: 4 }, 1);
    }
  }
}
