/**
 * Plays a deterministic Battle in real time and turns its events into
 * animation, VFX, sound and floating text.
 */
import { buzz } from '../ui/haptics';
import * as THREE from 'three';
import { Battle, DT, type Unit } from '../sim/battle';
import type { HeroId, Placement, SimEvent, Team } from '../sim/types';
import type { Engine } from './engine';
import { HeroView } from './heroView';
import { FRAME, type VFX } from './vfx';
import type { Overhead } from '../ui/overhead';
import { sfx } from '../audio';
import { HEROES } from '../sim/heroes';

const C = {
  torvak: '#ffcf6a',
  cinderra: '#ff6a2a',
  nyx: '#a35cff',
  lyra: '#3fd2ff',
  sylvara: '#5fe08a',
  heal: '#6dff9a',
  phys: '#ffb15a',
  magic: '#c38bff',
};

interface ProjVis {
  id: number;
  kind: string;
  pos: THREE.Vector3;
  dst: number;
  speed: number;
  color: string;
  core: THREE.Mesh;
  life: number;
  /** start distance (for the flight arc) */
  d0: number;
  prev: THREE.Vector3;
}

interface UnitVis {
  view: HeroView;
  prev: THREE.Vector2;
  cur: THREE.Vector2;
  shield?: ReturnType<VFX['shield']>;
  shieldColor: string;
  stunUntil: number;
  rootUntil: number;
  burnUntil: number;
  frenzyUntil: number;
  tauntUntil: number;
  hiddenUntil: number;
  emitAcc: number;
  stepAcc?: number;
  atkN?: number;
  sep: THREE.Vector2;
}

export interface BattleHooks {
  onSpecial?(u: Unit): void;
  onDeath?(u: Unit, killer: Unit | undefined): void;
  onEnd?(winner: Team | -1): void;
  onOvertime?(): void;
}

const CORE_GEO = new THREE.IcosahedronGeometry(1, 1);

export class BattleView {
  battle: Battle;
  units: UnitVis[] = [];
  private lookTmp = Array.from({ length: 12 }, () => new THREE.Vector3());
  speed = 1;
  playing = false;
  private acc = 0;
  private projs = new Map<number, ProjVis>();
  private simTime = 0;
  ended = false;
  private tmp = new THREE.Vector3();
  private scr = { x: 0, y: 0, visible: true };
  /** viewer's team: their heroes get blue bars */
  constructor(
    private engine: Engine,
    private vfx: VFX,
    private overhead: Overhead,
    teams: [Placement[], Placement[]],
    seed: number,
    private myTeam: Team,
    private hooks: BattleHooks = {},
  ) {
    this.battle = new Battle(teams, seed);
    for (const u of this.battle.units) {
      const view = new HeroView(u.def.id, u.team === myTeam ? 0 : 1);
      view.group.position.set(u.x, 0.2, u.z);
      view.faceAngle(Math.atan2(u.fx, u.fz));
      engine.scene.add(view.group);
      this.units.push({
        view,
        prev: new THREE.Vector2(u.x, u.z),
        sep: new THREE.Vector2(),
        cur: new THREE.Vector2(u.x, u.z),
        shieldColor: '#9fd8ff',
        stunUntil: 0,
        rootUntil: 0,
        burnUntil: 0,
        frenzyUntil: 0,
        tauntUntil: 0,
        hiddenUntil: 0,
        emitAcc: 0,
      });
    }
  }

  /** Reveal animation for the enemy team (pillars of light). */
  reveal(team: Team) {
    for (const u of this.battle.units) {
      if (u.team !== team) continue;
      const v = this.units[u.uid].view;
      const p = new THREE.Vector3(u.x, 0, u.z);
      this.vfx.pillar(p, u.team === this.myTeam ? '#5ab8ff' : '#ff5a6a', 0.7, 5, 0.9);
      this.vfx.emit({ pos: p.clone().setY(0.3), spread: 0.6, spreadY: 0.1, up: 3, speed: 1, life: [0.5, 1], size: [0.12, 0.02], color: '#ffffff', color1: u.team === this.myTeam ? '#5ab8ff' : '#ff5a6a', frame: FRAME.star, drag: 1 }, 20);
      v.group.scale.setScalar(0.01);
      this.vfx.follow(0.5, (_dt, t) => {
        const k = Math.min(1, t / 0.4);
        v.group.scale.setScalar(1 + (1 - k) * 0.4 * Math.sin(k * Math.PI) + (k < 1 ? k - 1 : 0));
      });
    }
  }

  start() {
    this.playing = true;
  }

  dispose() {
    for (const u of this.units) {
      u.view.dispose();
      u.shield?.kill();
    }
    for (const p of this.projs.values()) this.engine.scene.remove(p.core);
    this.projs.clear();
    this.overhead.clear();
  }

  private uv(uid: number) {
    return this.units[uid];
  }
  private unit(uid: number) {
    return this.battle.units[uid];
  }
  private chest(uid: number, out = new THREE.Vector3()) {
    const v = this.units[uid].view;
    return out.copy(v.group.position).setY(v.height * 0.5 + 0.2);
  }
  private sideFlip = 1;
  private sideOff() {
    this.sideFlip = -this.sideFlip;
    return this.sideFlip * (26 + Math.random() * 14);
  }
  private head(uid: number, out = new THREE.Vector3()) {
    const v = this.units[uid].view;
    return out.copy(v.group.position).setY(v.height * 0.95 + 0.25);
  }
  private feet(uid: number) {
    return this.units[uid].view.group.position.clone().setY(0.25);
  }

  update(dt: number) {
    if (this.playing && !this.ended) {
      this.acc += dt * this.speed;
      let steps = 0;
      while (this.acc >= DT && steps < 8) {
        this.acc -= DT;
        steps++;
        for (let i = 0; i < this.units.length; i++) {
          const u = this.battle.units[i];
          this.units[i].prev.set(u.x, u.z);
        }
        const events = this.battle.step();
        this.simTime += DT;
        for (let i = 0; i < this.units.length; i++) {
          const u = this.battle.units[i];
          const vis = this.units[i];
          vis.cur.set(u.x, u.z);
          // teleports: don't interpolate
          if (vis.prev.distanceTo(vis.cur) > 1.2) vis.prev.copy(vis.cur);
        }
        for (const e of events) this.handle(e);
        if (this.battle.over) break;
      }
    }
    const alpha = this.playing ? Math.min(1, this.acc / DT) : 1;
    this.separate(dt, alpha);
    for (let i = 0; i < this.units.length; i++) this.updateUnit(i, dt, alpha);
    this.overhead.flush();
    this.updateProjectiles(dt);
  }

  /**
   * Visual personal space: bodies that the sim lets overlap (melee pile-ups, blinks)
   * are eased apart on screen so silhouettes never merge. Purely cosmetic.
   */
  private separate(dt: number, alpha: number) {
    const n = this.units.length;
    const want = this.sepTmp;
    for (let i = 0; i < n; i++) want[i] = (want[i] ?? new THREE.Vector2()).set(0, 0);
    const px = (i: number) => this.units[i].prev.x + (this.units[i].cur.x - this.units[i].prev.x) * alpha;
    const pz = (i: number) => this.units[i].prev.y + (this.units[i].cur.y - this.units[i].prev.y) * alpha;
    // relax on the DISPLAYED positions (sim + offset) a few times: summing one-shot pushes from the sim
    // positions let a third body cancel a pair's push (two knights in a pile-up still merged)
    for (let iter = 0; iter < 4; iter++) {
      for (let i = 0; i < n; i++) {
        if (!this.battle.units[i].alive) continue;
        for (let j = i + 1; j < n; j++) {
          if (!this.battle.units[j].alive) continue;
          // body radius from height; Torvak's plate armour is much broader than the others
          const min = this.girth(i) + this.girth(j);
          let dx = px(j) + want[j].x - px(i) - want[i].x;
          let dz = pz(j) + want[j].y - pz(i) - want[i].y;
          let d = Math.hypot(dx, dz);
          if (d >= min) continue;
          if (d < 1e-4) {
            dx = i < j ? 1 : -1;
            dz = 0;
            d = 1;
          }
          const push = ((min - d) / 2) * 0.6;
          want[i].x -= (dx / d) * push;
          want[i].y -= (dz / d) * push;
          want[j].x += (dx / d) * push;
          want[j].y += (dz / d) * push;
        }
      }
    }
    // never shove a body more than its own width off its sim spot
    for (let i = 0; i < n; i++) {
      const cap = this.girth(i) * 1.2;
      if (want[i].length() > cap) want[i].setLength(cap);
    }
    const k = 1 - Math.exp(-dt * 8);
    for (let i = 0; i < n; i++) this.units[i].sep.lerp(want[i], k);
  }
  private sepTmp: THREE.Vector2[] = [];
  private girth(i: number) {
    // melee swings step in (the mocap moves the pelvis ~0.2 of the height), so fighters keep more room
    const h = this.units[i].view.height;
    const d = this.battle.units[i].def;
    return h * (d.id === 'torvak' ? 0.48 : d.ranged ? 0.34 : 0.4);
  }

  private updateUnit(i: number, dt: number, alpha: number) {
    const u = this.battle.units[i];
    const vis = this.units[i];
    const v = vis.view;
    const x = vis.prev.x + (vis.cur.x - vis.prev.x) * alpha;
    const z = vis.prev.y + (vis.cur.y - vis.prev.y) * alpha;
    v.group.position.set(x + vis.sep.x, 0.2, z + vis.sep.y);
    if (u.alive) {
      v.faceAngle(Math.atan2(u.fx, u.fz));
      const stunned = this.battle.has(u, 'stun');
      if (this.ended) v.playLoop(this.battle.winner === u.team ? 'Victory' : 'Idle');
      else if (stunned) v.playLoop('Stun');
      else v.playLoop(u.moving ? 'Run' : 'Idle');
      // shield bubble strength
      const sh = u.shield;
      if (sh > 0 && !vis.shield) vis.shield = this.vfx.shield(() => this.chest(i, new THREE.Vector3()).setY(v.height * 0.5 + 0.15), vis.shieldColor, v.height * 0.42);
      vis.shield?.set(sh > 0 ? Math.min(1, 0.35 + (sh / u.maxHp) * 2.5) : 0);
      // continuous status visuals
      vis.emitAcc += dt;
      if (vis.emitAcc > 0.06 && !this.ended) {
        vis.emitAcc = 0;
        const t = this.simTime;
        if (this.battle.has(u, 'burn')) {
          this.vfx.emit({ pos: this.chest(i).setY(0.6 + Math.random() * v.height * 0.6), spread: 0.25, up: 1.6, life: [0.3, 0.55], size: [0.35, 0.05], color: '#ffd36a', color1: '#ff3a0a', alpha: [0.9, 0], frame: FRAME.glow }, 1);
        }
        if (this.battle.has(u, 'stun')) {
          const hp = this.head(i);
          const a = t * 6;
          for (let k = 0; k < 3; k++) {
            const ang = a + (k * Math.PI * 2) / 3;
            this.vfx.emit({ pos: hp.clone().add(new THREE.Vector3(Math.cos(ang) * 0.35, 0.05, Math.sin(ang) * 0.35)), life: [0.1, 0.12], size: [0.28, 0.28], color: '#fff1a0', alpha: [1, 0.8], frame: FRAME.star }, 1);
          }
        }
        if (this.battle.has(u, 'root')) {
          this.vfx.emit({ pos: this.feet(i), spread: 0.45, spreadY: 0.1, up: 0.6, life: [0.3, 0.6], size: [0.14, 0.02], color: '#7dff9a', color1: '#2f8f3a', frame: FRAME.star }, 1);
        }
        if (this.battle.has(u, 'frenzy')) {
          this.vfx.emit({ pos: this.chest(i), spread: 0.4, up: 1.5, life: [0.25, 0.45], size: [0.1, 0.02], color: '#f4ff7a', color1: '#3fd2ff', frame: FRAME.spark, stretch: 0.15 }, 2);
        }
        if (this.battle.has(u, 'taunt')) {
          this.vfx.emit({ pos: this.head(i).add(new THREE.Vector3(0, 0.25, 0)), life: [0.1, 0.12], size: [0.35, 0.35], color: '#ff4a3a', alpha: [0.9, 0.7], frame: FRAME.star }, 1);
        }
        if (this.battle.has(u, 'untargetable') && u.def.id === 'nyx') {
          this.vfx.emit({ pos: this.chest(i), spread: 0.4, up: 0.4, life: [0.4, 0.7], size: [0.6, 1.1], color: '#2a1050', alpha: [0.6, 0], frame: FRAME.smoke, additive: false, spin: 2 }, 1);
        }
        // ambient hero signature particles
        this.signature(i, u);
      }
      // Nyx fades while untargetable
      // (the sim stops at the end: don't leave a winner frozen half-faded)
      const untarg = !this.ended && this.battle.has(u, 'untargetable');
      v.fx.uDissolve.value = untarg ? 0.42 : 0;
      v.fx.uDissolveColor.value.set('#b36bff');
    } else {
      vis.shield?.set(0);
    }
    // look at the current target (or the nearest enemy)
    if (u.alive) {
      const tv = u.target >= 0 && this.battle.units[u.target]?.alive ? this.units[u.target].view : null;
      v.lookTarget = tv ? this.lookTmp[i].copy(tv.group.position).setY(tv.height * 0.85) : null;
      v.combat = !!tv && !this.ended;
      // footfall dust while running
      if (v.speed > 1.2) {
        vis.stepAcc = (vis.stepAcc ?? 0) + dt * v.speed;
        if (vis.stepAcc > 1.1) {
          vis.stepAcc = 0;
          this.vfx.emit({ pos: v.group.position.clone().setY(0.28), spread: 0.15, spreadY: 0.02, up: 0.35, life: [0.35, 0.6], size: [0.18, 0.45], color: '#e8dccb', alpha: [0.35, 0], frame: FRAME.smoke, additive: false, drag: 2 }, 2);
        }
      }
    }
    v.update(dt);
    // overhead bar
    this.tmp.copy(v.group.position).setY(v.height * 1.02 + 0.35);
    this.engine.toScreen(this.tmp, this.scr);
    this.overhead.bar(u.uid, {
      hp: u.hp,
      maxHp: u.maxHp,
      shield: u.shield,
      surge: u.surge,
      surgeMax: u.def.surgeMax,
      ally: u.team === this.myTeam,
      visible: u.alive && this.scr.visible,
      x: this.scr.x,
      y: this.scr.y,
      stunned: this.battle.has(u, 'stun'),
      role: u.def.role,
    });
  }

  /** Small always-on particles that give each hero a signature. */
  private signature(i: number, u: Unit) {
    if (Math.random() > 0.5) return;
    const v = this.units[i].view;
    switch (u.def.id) {
      case 'cinderra': {
        const hp = v.bonePos('head').add(new THREE.Vector3(0, v.height * 0.12, 0));
        this.vfx.emit({ pos: hp, spread: 0.12, up: 1.4, life: [0.25, 0.5], size: [0.22, 0.03], color: '#ffd36a', color1: '#ff4a10', alpha: [0.9, 0], frame: FRAME.glow }, 1);
        const hand = v.bonePos('hand.L');
        this.vfx.emit({ pos: hand, spread: 0.05, up: 1.0, life: [0.2, 0.4], size: [0.18, 0.02], color: '#ffe08a', color1: '#ff5a1a', alpha: [0.9, 0], frame: FRAME.glow }, 1);
        break;
      }
      case 'lyra': {
        if (Math.random() < 0.3) {
          const hand = v.bonePos('hand.L');
          this.vfx.emit({ pos: hand, spread: 0.3, speed: 0.6, life: [0.08, 0.16], size: [0.08, 0.02], color: '#f4ff7a', frame: FRAME.spark, stretch: 0.2 }, 1);
        }
        break;
      }
      case 'sylvara': {
        if (Math.random() < 0.35) {
          const hp = v.bonePos('hand.R').add(new THREE.Vector3(0, v.height * 0.36, 0));
          this.vfx.emit({ pos: hp, spread: 0.15, up: 0.3, life: [0.6, 1.0], size: [0.1, 0.02], color: '#ffc4dc', color1: '#7dff9a', gravity: -0.2, frame: FRAME.star }, 1);
        }
        break;
      }
      case 'nyx': {
        if (Math.random() < 0.3) {
          const hand = v.bonePos(Math.random() < 0.5 ? 'hand.L' : 'hand.R');
          this.vfx.emit({ pos: hand, spread: 0.05, up: 0.3, life: [0.2, 0.4], size: [0.1, 0.02], color: '#61ffe0', alpha: [0.8, 0], frame: FRAME.glow }, 1);
        }
        break;
      }
      case 'torvak': {
        if (Math.random() < 0.2) {
          const hand = v.bonePos('foreArm.L');
          this.vfx.emit({ pos: hand, spread: 0.15, up: 0.2, life: [0.3, 0.6], size: [0.08, 0.02], color: '#ffd36a', frame: FRAME.star }, 1);
        }
        break;
      }
    }
  }

  // ─────────────────────────── projectiles ───────────────────────────

  private spawnProj(e: Extract<SimEvent, { k: 'proj' }>) {
    const src = this.uv(e.src).view;
    const hand = e.kind === 'arrow' ? src.bonePos('hand.L') : e.kind === 'seed' ? src.bonePos('hand.R').add(new THREE.Vector3(0, src.height * 0.3, 0)) : e.kind === 'flareorb' ? src.bonePos('hand.L') : src.bonePos('hand.L');
    const color = e.kind === 'arrow' ? '#9ff0ff' : e.kind === 'seed' ? '#8dff8a' : e.kind === 'flareorb' ? '#ff7a2a' : '#ffa040';
    const scale = e.kind === 'flareorb' ? 0.22 : e.kind === 'arrow' ? 0.06 : e.kind === 'seed' ? 0.08 : 0.11;
    const core = new THREE.Mesh(CORE_GEO, new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(e.kind === 'arrow' ? 3 : 2.5), toneMapped: false }));
    core.scale.setScalar(scale);
    if (e.kind === 'arrow') core.scale.set(0.035, 0.035, 0.45);
    core.position.copy(hand);
    this.engine.scene.add(core);
    const d0 = Math.max(0.5, hand.distanceTo(this.chest(e.dst, this.tmp)));
    this.projs.set(e.id, { id: e.id, kind: e.kind, pos: hand.clone(), dst: e.dst, speed: e.speed, color, core, life: 0, d0, prev: hand.clone() });
    if (e.kind === 'flareorb') sfx.play('whooshFire');
    else if (e.kind === 'arrow') sfx.play('bow');
    else sfx.play('throw', 0.5);
  }

  private updateProjectiles(dt: number) {
    for (const p of this.projs.values()) {
      p.life += dt;
      const tgt = this.chest(p.dst, this.tmp);
      const d = tgt.clone().sub(p.pos);
      const len = d.length();
      const step = p.speed * dt * this.speed;
      if (len > 0.001) {
        // slight arc for seeds and embers
        p.pos.addScaledVector(d, Math.min(1, step / len));
      }
      // ballistic arc on the visual only (the homing path stays exact): arrows fly flat, seeds and embers loft
      const prog = THREE.MathUtils.clamp(1 - d.length() / p.d0, 0, 1);
      const loft = p.kind === 'arrow' ? 0.07 : p.kind === 'seed' ? 0.22 : p.kind === 'flareorb' ? 0.05 : 0.12;
      p.prev.copy(p.core.position);
      p.core.position.copy(p.pos);
      p.core.position.y += Math.sin(Math.min(1, len > 0.001 ? prog : 1) * Math.PI) * p.d0 * loft;
      if (p.kind === 'arrow') {
        // point along the flight direction so the arrow pitches over the top of its arc
        const v = p.prev.sub(p.core.position).negate();
        if (v.lengthSq() > 1e-6) p.core.lookAt(v.add(p.core.position));
        else p.core.lookAt(tgt);
      }
      p.core.rotation.x += p.kind === 'seed' ? dt * 10 : 0;
      // trails
      const trail = p.kind;
      if (trail === 'ember' || trail === 'flareorb') {
        const big = trail === 'flareorb';
        this.vfx.emit({ pos: p.core.position, spread: big ? 0.12 : 0.05, speed: 0.3, life: [0.15, big ? 0.45 : 0.3], size: [big ? 0.7 : 0.4, 0.05], color: '#ffd36a', color1: '#ff3a0a', alpha: [0.9, 0], frame: FRAME.glow }, big ? 3 : 2);
        if (big) this.vfx.emit({ pos: p.core.position, spread: 0.1, speed: 0.4, up: 0.5, life: [0.4, 0.8], size: [0.25, 0.7], color: '#3a2420', alpha: [0.35, 0], frame: FRAME.smoke, additive: false }, 1);
      } else if (trail === 'arrow') {
        this.vfx.emit({ pos: p.core.position, life: [0.12, 0.2], size: [0.16, 0.02], color: '#bff6ff', color1: '#3fd2ff', alpha: [0.8, 0], frame: FRAME.glow }, 2);
      } else if (trail === 'seed') {
        this.vfx.emit({ pos: p.core.position, spread: 0.05, life: [0.2, 0.4], size: [0.18, 0.02], color: '#c8ff9a', color1: '#2fbf5a', alpha: [0.8, 0], frame: FRAME.glow }, 1);
      }
    }
  }

  private hitProj(e: Extract<SimEvent, { k: 'projHit' }>) {
    const p = this.projs.get(e.id);
    if (!p) return;
    this.projs.delete(e.id);
    this.engine.scene.remove(p.core);
    (p.core.material as THREE.Material).dispose();
    if (p.kind !== 'flareorb') this.vfx.impact(p.pos, p.color, p.kind === 'arrow' ? 0.7 : 0.8);
  }

  // ─────────────────────────── events ───────────────────────────

  private handle(e: SimEvent) {
    switch (e.k) {
      case 'atk': {
        const uvis = this.uv(e.src);
        const v = uvis.view;
        const u = this.unit(e.src);
        // alternate between the two basic attacks (with an occasional repeat so it never feels metronomic)
        uvis.atkN = (uvis.atkN ?? 0) + (Math.random() < 0.85 ? 1 : 0);
        const alt = (uvis.atkN & 1) === 1;
        v.playOnce(alt ? 'Attack2' : 'Attack', Math.max(0.05, e.dur - 0.1));
        const melee = !u.def.ranged;
        if (melee) {
          const yaw = Math.atan2(u.fx, u.fz);
          const delay = Math.max(0.05, e.dur - 0.12);
          v.lunge(u.def.id === 'torvak' ? 24 : 30, delay - 0.07); // ≈0.12–0.15m surge
          const id = u.def.id;
          this.vfx.follow(delay + 0.01, (_d, t) => {
            if (t < delay) return;
            const pos = this.chest(e.src).add(new THREE.Vector3(u.fx * 0.35, 0.05, u.fz * 0.35));
            if (id === 'torvak') this.vfx.slash(pos, yaw, '#bfe0ff', 1.15, 0.22, alt ? -0.9 : 0.6, alt);
            else {
              this.vfx.slash(pos, yaw, '#b37bff', 0.85, 0.15, 0.2);
              this.vfx.slash(pos.clone().setY(pos.y + 0.1), yaw, '#61ffe0', 0.75, 0.15, -0.3, true);
            }
            sfx.play(id === 'torvak' ? 'swordSwing' : 'daggerSwing');
            return false;
          });
        } else if (u.def.id === 'lyra') {
          sfx.play('bowDraw', 0.4);
        }
        break;
      }
      case 'proj':
        this.spawnProj(e);
        break;
      case 'projHit':
        this.hitProj(e);
        break;
      case 'dmg': {
        const dst = this.uv(e.dst);
        const u = this.unit(e.dst);
        const col = e.type === 'magic' ? new THREE.Color('#d7a0ff') : e.type === 'true' ? new THREE.Color('#ffffff') : new THREE.Color('#ffe0b0');
        const srcVis = e.src >= 0 && e.src !== e.dst ? this.units[e.src] : undefined;
        const dot = e.amt < 40 && !e.crit;
        dst.view.hit(dot ? 0.15 : e.crit ? 0.95 : 0.6, col, srcVis?.view.group.position);
        // heavy blows on an idle hero play the full stagger clip on top of the procedural flinch
        if (!dot && (e.crit || e.amt > 180) && !dst.view.acting && dst.view.speed < 0.5 && u.alive) dst.view.playOnce('Hit');
        if (!dot) {
          // hit-stop: melee blows freeze both fighters for a few frames
          const melee = srcVis && !this.unit(e.src).def.ranged && srcVis.view.acting;
          const stop = e.crit ? 0.1 : e.amt > 220 ? 0.085 : melee ? 0.065 : 0.035;
          dst.view.hitStop(stop, e.crit ? 0.07 : 0.04);
          if (melee) srcVis!.view.hitStop(stop);
        }
        // numbers pop beside the body (not on the HP bar) and drift upward
        const p = this.tmp.copy(dst.view.group.position).setY(dst.view.height * 0.62);
        this.engine.toScreen(p, this.scr);
        if (this.scr.visible) this.overhead.text(this.scr.x + this.sideOff(), this.scr.y, `${e.amt}${e.crit ? '!' : ''}`, e.crit ? 'crit' : e.type, e.crit || e.amt > 200);
        if (e.amt > 220) this.engine.shake(Math.min(0.35, e.amt / 1200));
        if (e.crit) {
          sfx.play('crit');
          buzz(18);
          this.vfx.impact(this.chest(e.dst), '#ffd36a', 1.1);
        } else sfx.play(e.type === 'magic' ? 'hitMagic' : 'hit', 0.6);
        if (e.shielded > 0) dst.shield?.pulse();
        if (u.hp < u.maxHp * 0.25 && u.alive) dst.view.tint(0.3, new THREE.Color('#ff2a2a'));
        break;
      }
      case 'heal': {
        const hv = this.uv(e.dst).view;
        const p = this.tmp.copy(hv.group.position).setY(hv.height * 0.62);
        this.engine.toScreen(p, this.scr);
        if (this.scr.visible && e.amt >= 8) this.overhead.text(this.scr.x + this.sideOff(), this.scr.y, `+${e.amt}`, 'heal', e.amt > 150);
        this.vfx.emit({ pos: this.feet(e.dst), spread: 0.45, spreadY: 0.1, up: 2.2, life: [0.5, 0.9], size: [0.16, 0.03], color: '#c8ffd0', color1: '#3aff7a', frame: FRAME.star, drag: 1 }, 8);
        this.uv(e.dst).view.tint(0.1, new THREE.Color('#5aff8a'));
        break;
      }
      case 'shield': {
        const vis = this.uv(e.dst);
        const src = this.battle.units.find((x) => x.def.id === 'torvak' && x.team === this.unit(e.dst).team);
        vis.shieldColor = src ? '#ffd36a' : '#9fd8ff';
        if (vis.shield) vis.shield.kill();
        vis.shield = undefined;
        sfx.play('shield', 0.5);
        break;
      }
      case 'cast': {
        const u = this.unit(e.src);
        const v = this.uv(e.src).view;
        const def = e.slot === 'ability' ? u.def.ability : u.def.special;
        v.playOnce(e.slot === 'ability' ? 'Cast' : 'Special', def.castTime);
        if (e.slot === 'special') {
          this.specialStart(u);
          this.hooks.onSpecial?.(u);
        } else this.abilityStart(u);
        break;
      }
      case 'status': {
        const vis = this.uv(e.dst);
        if (e.s === 'stun') {
          sfx.play('stun', 0.5);
        }
        if (e.s === 'root') vis.rootUntil = this.simTime + e.dur;
        break;
      }
      case 'death': {
        const u = this.unit(e.dst);
        const vis = this.uv(e.dst);
        vis.view.die();
        vis.shield?.kill();
        vis.shield = undefined;
        this.overhead.removeBar(e.dst);
        const p = this.chest(e.dst);
        this.vfx.follow(1.2, (_d, t) => {
          if (t < 0.9) return;
          this.vfx.emit({ pos: p, spread: 0.4, up: 2.5, life: [0.8, 1.4], size: [0.2, 0.02], color: '#ffffff', color1: u.team === this.myTeam ? '#5ab8ff' : '#ff5a6a', frame: FRAME.star, drag: 0.5 }, 24);
          return false;
        });
        sfx.play('death');
        this.hooks.onDeath?.(u, this.battle.get(e.src));
        // last kill: cinematic slow-mo
        const aliveSame = this.battle.units.filter((o) => o.alive && o.team === u.team).length;
        if (aliveSame === 0) {
          this.engine.timeScale = 0.3;
          this.engine.setZoom(0.86);
          setTimeout(() => {
            this.engine.timeScale = 1;
            this.engine.setZoom(1);
          }, 700);
        }
        break;
      }
      case 'fx':
        this.fx(e);
        break;
      case 'end':
        this.ended = true;
        for (const p of this.projs.values()) this.engine.scene.remove(p.core);
        this.projs.clear();
        this.hooks.onEnd?.(e.winner);
        break;
    }
  }

  private abilityStart(u: Unit) {
    const v = this.uv(u.uid).view;
    const col = C[u.def.id as HeroId];
    // gather glow in the casting hand
    const hand = u.def.id === 'cinderra' ? 'hand.L' : u.def.id === 'lyra' ? 'hand.L' : 'hand.R';
    this.vfx.follow(Math.max(0.15, u.def.ability.castTime), () => {
      this.vfx.emit({ pos: v.bonePos(hand), spread: 0.35, speed: 0.2, life: [0.15, 0.25], size: [0.08, 0.2], color: col, alpha: [0.0, 0.9], frame: FRAME.glow }, 2);
    });
    sfx.play('cast', 0.6);
  }

  private specialStart(u: Unit) {
    const v = this.uv(u.uid).view;
    const col = C[u.def.id as HeroId];
    const p = v.group.position.clone();
    this.vfx.ring(p, col, 1.6, 0.6, 0.3);
    this.vfx.pillar(p, col, 0.55, 3.5, 0.9);
    this.vfx.emit({ pos: p.clone().setY(0.4), spread: 0.8, spreadY: 0.1, up: 3.5, life: [0.5, 0.9], size: [0.1, 0.02], color: '#ffffff', color1: col, frame: FRAME.spark, stretch: 0.12 }, 26);
    v.tint(0.7, new THREE.Color(col));
    // brief dramatic slow-down
    this.engine.timeScale = 0.45;
    setTimeout(() => (this.engine.timeScale = 1), 260);
    this.engine.flash(0.25);
    sfx.play('special');
    buzz([0, 30, 40, 30]);
  }

  private fx(e: Extract<SimEvent, { k: 'fx' }>) {
    const at = (x?: number, z?: number, y = 0.25) => new THREE.Vector3(x ?? 0, y, z ?? 0);
    switch (e.name) {
      // ── Torvak
      case 'charge': {
        const src = e.src!;
        this.vfx.follow(0.45, () => {
          const p = this.feet(src);
          this.vfx.emit({ pos: p, spread: 0.3, spreadY: 0.1, up: 0.8, speed: 0.6, life: [0.4, 0.8], size: [0.3, 0.9], color: '#c9b39a', alpha: [0.5, 0], frame: FRAME.smoke, additive: false, drag: 2 }, 2);
          this.vfx.emit({ pos: this.chest(src), spread: 0.2, life: [0.12, 0.2], size: [0.6, 0.3], color: '#ffd36a', alpha: [0.5, 0], frame: FRAME.glow }, 1);
        });
        sfx.play('charge');
        break;
      }
      case 'bash': {
        const p = at(e.x, e.z);
        this.vfx.impact(p.clone().setY(0.9), '#ffd36a', 1.4);
        this.vfx.ring(p, '#ffd36a', 1.5, 0.4, 0.3);
        this.engine.shake(0.25);
        sfx.play('bash');
        break;
      }
      case 'aegis': {
        const p = at(e.x, e.z);
        const r = e.r ?? 3;
        this.vfx.ring(p, '#ffd36a', r, 0.6, 0.4);
        this.vfx.ring(p, '#ffffff', r * 0.7, 0.4, 0.25);
        this.vfx.decal(p, '#ffcf6a', r, 0.9, 0.6);
        this.vfx.pillar(p, '#ffd36a', 0.5, 5, 0.9);
        // golden star dome
        const dome = new THREE.Mesh(
          new THREE.SphereGeometry(r, 32, 16, 0, Math.PI * 2, 0, Math.PI / 2),
          new THREE.ShaderMaterial({
            uniforms: { uT: { value: 0 } },
            vertexShader: `varying vec3 vN; varying vec3 vV; varying vec3 vP; void main(){ vP = position; vec4 mv = modelViewMatrix*vec4(position,1.0); vN = normalMatrix*normal; vV = -mv.xyz; gl_Position = projectionMatrix*mv; }`,
            fragmentShader: `uniform float uT; varying vec3 vN; varying vec3 vV; varying vec3 vP; void main(){ float f = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 2.0); float rings = 0.5 + 0.5*sin(vP.y*10.0 - uT*20.0); float a = (f*1.1 + rings*0.06) * (1.0-uT); gl_FragColor = vec4(vec3(1.0,0.72,0.3)*a*0.5, 1.0); }`,
            transparent: true,
            depthWrite: false,
            blending: THREE.AdditiveBlending,
            side: THREE.DoubleSide,
          }),
        );
        dome.position.copy(p).setY(0.2);
        this.vfx.mesh(dome, 0.9, (_t, k) => {
          dome.scale.setScalar(0.2 + 0.8 * (1 - Math.pow(1 - Math.min(1, k * 2.5), 3)));
          (dome.material as THREE.ShaderMaterial).uniforms.uT.value = k;
        });
        // taunt chains toward enemies
        for (const en of this.battle.units) {
          if (!en.alive || en.team === this.unit(e.src!).team) continue;
          if (Math.hypot(en.x - (e.x ?? 0), en.z - (e.z ?? 0)) > r + 0.5) continue;
          this.vfx.lightning(this.chest(e.src!), () => this.chest(en.uid), '#ffb347', 0.45, 0.08, 8);
        }
        this.engine.shake(0.45);
        this.engine.flash(0.15);
        sfx.play('slam');
        break;
      }
      case 'unbreakable': {
        const src = e.src!;
        this.vfx.pillar(this.feet(src), '#ffd36a', 0.6, 3, 0.8);
        this.vfx.emit({ pos: this.chest(src), spread: 0.3, speed: 3, life: [0.3, 0.6], size: [0.15, 0.02], color: '#fff2b0', color1: '#ffb347', frame: FRAME.star }, 20);
        sfx.play('shield');
        break;
      }
      // ── Cinderra
      case 'explosion': {
        this.vfx.explosion(at(e.x, e.z), '#ff7a2a', '#ffd36a', e.r ?? 1.6);
        this.engine.shake(0.2);
        sfx.play('explosion', 0.7);
        break;
      }
      case 'meteorWarn': {
        const p = at(e.x, e.z);
        const r = e.r ?? 2.2;
        const dur = e.dur ?? 0.9;
        this.vfx.decal(p, '#ff5a1a', r, dur, 1);
        // the meteor: a molten rock falling from the sky
        const rock = new THREE.Mesh(
          new THREE.IcosahedronGeometry(0.55, 1),
          new THREE.MeshStandardMaterial({ color: '#3a1d14', emissive: '#ff4a08', emissiveIntensity: 1.1, roughness: 0.75, flatShading: true }),
        );
        const start = p.clone().add(new THREE.Vector3(-6, 16, -5));
        rock.position.copy(start);
        this.vfx.mesh(rock, dur, (_t, k) => {
          const kk = k * k;
          rock.position.lerpVectors(start, p, kk);
          rock.rotation.x += 0.2;
          rock.rotation.z += 0.13;
          this.vfx.emit({ pos: rock.position, spread: 0.35, speed: 0.5, life: [0.25, 0.5], size: [1.3, 0.2], color: '#ffe08a', color1: '#ff2a00', alpha: [0.9, 0], frame: FRAME.glow }, 3);
          this.vfx.emit({ pos: rock.position, spread: 0.4, speed: 0.3, life: [0.6, 1.1], size: [0.6, 1.6], color: '#2a1a18', alpha: [0.45, 0], frame: FRAME.smoke, additive: false }, 1);
        });
        sfx.play('meteorFall');
        break;
      }
      case 'meteorImpact': {
        const p = at(e.x, e.z);
        const r = e.r ?? 2.2;
        this.vfx.explosion(p, '#ff5a10', '#ffd36a', r);
        this.vfx.explosion(p, '#ff9a3a', '#ff3a00', r * 0.6);
        this.vfx.ring(p, '#ffb347', r * 1.6, 0.8, 0.25);
        this.vfx.emit({ pos: p.clone().setY(0.4), spread: r * 0.5, speed: 7, up: 5, life: [0.6, 1.1], size: [0.18, 0.06], color: '#ffcf7a', color1: '#ff3a00', gravity: 14, drag: 0.5, frame: FRAME.glow }, 30);
        this.engine.shake(0.6);
        this.engine.flash(0.45);
        sfx.play('meteorImpact');
        break;
      }
      case 'burningGround': {
        const p = at(e.x, e.z);
        const r = e.r ?? 2.2;
        const dur = e.dur ?? 3;
        this.vfx.decal(p, '#ff3a0a', r, dur, 0.4, 0.23);
        this.vfx.follow(dur, () => {
          const a = Math.random() * Math.PI * 2;
          const d = Math.sqrt(Math.random()) * r * 0.9;
          this.vfx.emit({ pos: p.clone().add(new THREE.Vector3(Math.cos(a) * d, 0.1, Math.sin(a) * d)), up: 1.8, spread: 0.1, life: [0.35, 0.7], size: [0.5, 0.08], color: '#ffd36a', color1: '#ff2a00', alpha: [0.9, 0], frame: FRAME.glow }, 2);
        });
        break;
      }
      // ── Nyx
      case 'blink': {
        const a = at(e.x, e.z, 0.8);
        const b = at(e.x2, e.z2, 0.8);
        for (const p of [a, b]) {
          this.vfx.emit({ pos: p, spread: 0.4, speed: 1.4, life: [0.4, 0.8], size: [0.6, 1.4], color: '#1a0a30', alpha: [0.75, 0], frame: FRAME.smoke, additive: false, spin: 3, drag: 2 }, 10);
          this.vfx.emit({ pos: p, spread: 0.3, speed: 3, life: [0.25, 0.5], size: [0.1, 0.02], color: '#d0a0ff', color1: '#61ffe0', frame: FRAME.spark, stretch: 0.1, drag: 3 }, 14);
          this.vfx.ring(p, '#a35cff', 1.0, 0.35, 0.3);
        }
        this.vfx.lightning(a, b, '#a35cff', 0.18, 0.05, 6);
        sfx.play('blink');
        break;
      }
      case 'rend': {
        const u = this.unit(e.src!);
        const yaw = Math.atan2(u.fx, u.fz) + ((e.n ?? 0) - 1) * 0.8;
        const pos = this.chest(e.dst!);
        this.vfx.slash(pos, yaw, '#61ffe0', 1.0, 0.16, (e.n ?? 0) % 2 ? 0.7 : -0.5, (e.n ?? 0) % 2 === 1);
        this.vfx.impact(pos, '#a35cff', 0.8);
        sfx.play('daggerSwing');
        break;
      }
      case 'eclipseStrike': {
        const a = at(e.x, e.z, 0.9);
        const b = at(e.x2, e.z2, 0.9);
        this.vfx.lightning(a, b, '#b36bff', 0.22, 0.09, 8);
        this.vfx.emit({ pos: b, spread: 0.3, speed: 1, life: [0.4, 0.7], size: [0.5, 1.2], color: '#1a0a30', alpha: [0.7, 0], frame: FRAME.smoke, additive: false, spin: 3 }, 6);
        const tgt = this.chest(e.dst!);
        const u = this.unit(e.src!);
        this.vfx.slash(tgt, Math.atan2(u.fx, u.fz), '#c58bff', 1.2, 0.18, (e.n ?? 0) % 2 ? 0.9 : -0.9, (e.n ?? 0) % 2 === 1);
        this.vfx.impact(tgt, '#61ffe0', 1.2);
        this.engine.shake(0.15);
        sfx.play('eclipse');
        if (e.n === 0) {
          this.engine.flash(-0.6);
        }
        break;
      }
      // ── Lyra
      case 'gale': {
        const a = at(e.x, e.z, 1.0);
        const b = at(e.x2, e.z2, 1.0);
        const dir = b.clone().sub(a).normalize();
        const arrow = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 1.6, 6), new THREE.MeshBasicMaterial({ color: new THREE.Color('#bff6ff').multiplyScalar(3), toneMapped: false }));
        arrow.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
        const len = a.distanceTo(b);
        this.vfx.mesh(arrow, len / 22, (t) => {
          arrow.position.copy(a).addScaledVector(dir, t * 22);
          const pp = arrow.position;
          this.vfx.emit({ pos: pp, spread: 0.15, speed: 0.6, life: [0.3, 0.5], size: [0.5, 0.05], color: '#e8fdff', color1: '#3fd2ff', alpha: [0.7, 0], frame: FRAME.glow }, 3);
          // spiralling wind
          const ang = t * 40;
          const perp = new THREE.Vector3(-dir.z, 0, dir.x);
          this.vfx.emit({ pos: pp.clone().addScaledVector(perp, Math.cos(ang) * 0.4).add(new THREE.Vector3(0, Math.sin(ang) * 0.4, 0)), life: [0.25, 0.4], size: [0.12, 0.02], color: '#ffffff', color1: '#7ae6ff', frame: FRAME.spark, stretch: 0.1 }, 2);
        });
        this.vfx.ring(a, '#7ae6ff', 1.2, 0.35, 0.3);
        sfx.play('gale');
        break;
      }
      case 'thunderhead': {
        // dark storm cloud gathers over the enemy half
        const team = this.unit(e.src!).team;
        const cz = team === 0 ? -2.5 : 2.5;
        this.vfx.follow(e.dur ?? 2.2, () => {
          this.vfx.emit({ pos: new THREE.Vector3((Math.random() - 0.5) * 8, 6.5 + Math.random(), cz + (Math.random() - 0.5) * 4), spread: 1, speed: 0.3, life: [0.8, 1.4], size: [2.5, 4], color: '#1d2338', color1: '#3a4560', alpha: [0.5, 0], frame: FRAME.smoke, additive: false, spin: 0.5 }, 1);
        });
        sfx.play('thunderRoll');
        break;
      }
      case 'thunder': {
        const p = at(e.x, e.z, 0.6);
        const sky = p.clone().add(new THREE.Vector3((Math.random() - 0.5) * 2, 9, (Math.random() - 0.5) * 2));
        this.vfx.lightning(sky, () => this.chest(e.dst!), '#9fe8ff', 0.3, 0.22, 14);
        this.vfx.lightning(sky.clone().add(new THREE.Vector3(0.4, 0, 0)), () => this.chest(e.dst!), '#f4ff7a', 0.2, 0.08, 10);
        this.vfx.impact(this.chest(e.dst!), '#f4ff7a', 1.4);
        this.vfx.ring(p, '#9fe8ff', 1.3, 0.35, 0.3);
        this.engine.flash(0.35);
        this.engine.shake(0.2);
        sfx.play('thunder');
        break;
      }
      case 'chain': {
        this.vfx.lightning(at(e.x, e.z, 1.0), () => this.chest(e.dst!), '#f4ff7a', 0.25, 0.08, 8);
        this.vfx.impact(this.chest(e.dst!), '#f4ff7a', 0.7);
        sfx.play('zap', 0.6);
        break;
      }
      case 'static': {
        this.vfx.emit({ pos: this.chest(e.dst!), speed: 3, life: [0.15, 0.3], size: [0.08, 0.02], color: '#ffffff', color1: '#f4ff7a', frame: FRAME.spark, stretch: 0.12 }, 10);
        break;
      }
      // ── Sylvara
      case 'thornbind': {
        const dst = e.dst!;
        const p = this.feet(dst);
        this.vfx.decal(p, '#4fbf6a', 0.9, 1.6, 0.3);
        // vines: curved cones growing around the target
        const g = new THREE.Group();
        const mat = new THREE.MeshStandardMaterial({ color: '#2f7a3a', emissive: '#3aff6a', emissiveIntensity: 0.25, roughness: 0.7, flatShading: true });
        for (let i = 0; i < 7; i++) {
          const a = (i / 7) * Math.PI * 2;
          const c = new THREE.Mesh(new THREE.ConeGeometry(0.08, 1.1, 5), mat);
          c.geometry.translate(0, 0.55, 0);
          c.position.set(Math.cos(a) * 0.45, 0.1, Math.sin(a) * 0.45);
          c.rotation.set(Math.sin(a) * -0.5, 0, Math.cos(a) * 0.5);
          g.add(c);
        }
        g.position.copy(p).setY(0.15);
        g.scale.set(1, 0.01, 1);
        this.vfx.mesh(g, 1.8, (t) => {
          g.position.x = this.units[dst].view.group.position.x;
          g.position.z = this.units[dst].view.group.position.z;
          const grow = Math.min(1, t / 0.2);
          const shrink = Math.max(0, (t - 1.5) / 0.3);
          g.scale.set(1, Math.max(0.01, grow * (1 - shrink)), 1);
          g.rotation.y = t * 0.6;
        });
        this.vfx.emit({ pos: p, spread: 0.5, spreadY: 0.1, up: 2, speed: 1, life: [0.4, 0.8], size: [0.25, 0.5], color: '#6b5030', alpha: [0.6, 0], frame: FRAME.smoke, additive: false }, 8);
        sfx.play('vines');
        break;
      }
      case 'bloom': {
        const dst = e.dst!;
        const p = this.head(dst).add(new THREE.Vector3(0, 0.3, 0));
        this.vfx.emit({ pos: p, life: [0.6, 0.8], size: [0.6, 1.0], color: '#ffb7d5', color1: '#ffffff', alpha: [0.9, 0], frame: FRAME.star, spin: 1 }, 1);
        this.vfx.emit({ pos: p, spread: 0.2, speed: 1.2, life: [0.6, 1.1], size: [0.12, 0.04], color: '#ffc4dc', color1: '#ffffff', gravity: 1.2, drag: 2, frame: FRAME.glow, spin: 4 }, 12);
        this.vfx.pillar(this.feet(dst), '#7dff9a', 0.5, 2.4, 0.8);
        sfx.play('heal');
        break;
      }
      case 'grove': {
        const p = at(e.x, e.z);
        const r = e.r ?? 2.8;
        const dur = e.dur ?? 4;
        this.vfx.decal(p, '#5fe08a', r, dur, 0.2);
        this.vfx.ring(p, '#c8ffd0', r, 0.7, 0.35);
        this.vfx.pillar(p, '#7dff9a', r * 0.5, 5, 1.2);
        this.vfx.follow(dur, () => {
          const a = Math.random() * Math.PI * 2;
          const d = Math.sqrt(Math.random()) * r;
          const q = p.clone().add(new THREE.Vector3(Math.cos(a) * d, 0.1, Math.sin(a) * d));
          this.vfx.emit({ pos: q, up: 1.2, life: [0.9, 1.6], size: [0.1, 0.02], color: '#d0ffd8', color1: '#5fe08a', frame: FRAME.star, drag: 0.6 }, 1);
          if (Math.random() < 0.4) this.vfx.emit({ pos: q.clone().setY(3), vel: new THREE.Vector3(0.3, -0.8, 0), life: [1.4, 2], size: [0.1, 0.08], color: '#ffc4dc', alpha: [0.9, 0.2], frame: FRAME.glow, spin: 5 }, 1);
        });
        // sprouting flowers
        const g = new THREE.Group();
        const stem = new THREE.MeshStandardMaterial({ color: '#2f8f3a', roughness: 0.7 });
        const petal = new THREE.MeshStandardMaterial({ color: '#ffb7d5', emissive: '#ff7ab0', emissiveIntensity: 0.6 });
        for (let i = 0; i < 10; i++) {
          const a = (i / 10) * Math.PI * 2 + Math.random() * 0.4;
          const d = r * (0.5 + Math.random() * 0.45);
          const f = new THREE.Group();
          const s = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.03, 0.4, 4), stem);
          s.position.y = 0.2;
          const head = new THREE.Mesh(new THREE.IcosahedronGeometry(0.1, 0), petal);
          head.position.y = 0.42;
          f.add(s, head);
          f.position.set(Math.cos(a) * d, 0.18, Math.sin(a) * d);
          g.add(f);
        }
        g.position.copy(p).setY(0);
        g.scale.setScalar(0.01);
        this.vfx.mesh(g, dur, (t) => {
          const grow = Math.min(1, t / 0.4);
          const shrink = Math.max(0, (t - dur + 0.4) / 0.4);
          g.scale.setScalar(Math.max(0.01, (1 - Math.pow(1 - grow, 3)) * (1 - shrink)));
        });
        sfx.play('grove');
        break;
      }
      case 'overtime':
        this.hooks.onOvertime?.();
        break;
    }
  }

  get heroName() {
    return (id: HeroId) => HEROES[id].name;
  }
}
