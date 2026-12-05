/**
 * Deterministic battle simulation.
 *
 * Both players run this exact code with the same seed and the same two
 * placements, so they see the same fight without streaming any state.
 * Rules for determinism: only + - * / and Math.sqrt on floats (all IEEE exact),
 * a seeded PRNG, and units always processed in uid order.
 * Angles / trig are computed by the renderer only.
 */
import { Rng } from './rng';
import { hexToWorld, localToBoard, BOARD_HALF_W, BOARD_HALF_D } from './board';
import { HEROES, type HeroDef } from './heroes';
import type { DamageType, Placement, SimEvent, Stats, StatusKind, Team } from './types';

import { TICK_RATE, DT, sec } from './consts';
export { TICK_RATE, DT, sec };

export const UNIT_RADIUS = 0.42;
export const OVERTIME_AT = sec(30);
export const MAX_TICKS = sec(50);
export const CRIT_MULT = 1.6;

export interface Status {
  kind: StatusKind;
  until: number;
  value: number;
  src: number;
}

export interface Action {
  slot: 'attack' | 'ability' | 'special';
  start: number;
  impact: number;
  end: number;
  target: number;
  fired: boolean;
}

interface Dash {
  /** stop early once this close to unit `stop` (two charges at each other meet instead of crossing) */
  stop?: number;
  stopR?: number;
  fx: number;
  fz: number;
  tx: number;
  tz: number;
  start: number;
  end: number;
}

export class Unit {
  hp: number;
  maxHp: number;
  shields: { amt: number; until: number }[] = [];
  surge: number;
  atkReadyAt = 0;
  abilityReadyAt: number;
  action: Action | null = null;
  target = -1;
  alive = true;
  statuses: Status[] = [];
  /** free-form per-hero state */
  mem: Record<string, number> = {};
  dash: Dash | null = null;
  moving = false;
  /** facing direction (unit vector) – renderer turns it into an angle */
  fx = 0;
  fz: number;
  basicCount = 0;
  lastRetarget = 0;
  damageDealt = 0;
  damageTaken = 0;
  healingDone = 0;

  constructor(
    public uid: number,
    public team: Team,
    public def: HeroDef,
    public x: number,
    public z: number,
  ) {
    this.maxHp = def.stats.health;
    this.hp = this.maxHp;
    this.surge = def.surgeStart;
    this.abilityReadyAt = sec(def.ability.firstCd ?? 2);
    this.fz = team === 0 ? -1 : 1;
  }
  get stats(): Stats {
    return this.def.stats;
  }
  get shield(): number {
    let s = 0;
    for (const sh of this.shields) s += sh.amt;
    return s;
  }
}

interface Projectile {
  id: number;
  src: number;
  dst: number;
  x: number;
  z: number;
  tx: number;
  tz: number;
  speed: number;
  kind: string;
  onHit: (b: Battle, x: number, z: number) => void;
}

interface Scheduled {
  at: number;
  seq: number;
  fn: () => void;
}

export class Battle {
  tick = 0;
  units: Unit[] = [];
  rng: Rng;
  over = false;
  winner: Team | -1 = -1;
  private projectiles: Projectile[] = [];
  private scheduled: Scheduled[] = [];
  private seq = 0;
  private projSeq = 0;
  private out: SimEvent[] = [];
  private overtimeAnnounced = false;

  constructor(teams: [Placement[], Placement[]], seed: number) {
    this.rng = new Rng(seed);
    let uid = 0;
    for (const team of [0, 1] as Team[]) {
      for (const p of teams[team]) {
        const cell = localToBoard(team, p.col, p.row);
        const w = hexToWorld(cell.col, cell.row);
        this.units.push(new Unit(uid++, team, HEROES[p.hero], w.x, w.z));
      }
    }
    for (const u of this.units) u.def.onStart?.(this, u);
  }

  // ───────────────────────────── queries ─────────────────────────────

  get(uid: number): Unit | undefined {
    return uid >= 0 ? this.units[uid] : undefined;
  }
  enemies(u: Unit): Unit[] {
    return this.units.filter((o) => o.alive && o.team !== u.team);
  }
  allies(u: Unit, includeSelf = true): Unit[] {
    return this.units.filter((o) => o.alive && o.team === u.team && (includeSelf || o !== u));
  }
  dist(a: { x: number; z: number }, b: { x: number; z: number }): number {
    const dx = a.x - b.x;
    const dz = a.z - b.z;
    return Math.sqrt(dx * dx + dz * dz);
  }
  has(u: Unit, kind: StatusKind): boolean {
    for (const s of u.statuses) if (s.kind === kind) return true;
    return false;
  }
  statusValue(u: Unit, kind: StatusKind): number {
    let v = 0;
    for (const s of u.statuses) if (s.kind === kind) v = Math.max(v, s.value);
    return v;
  }
  targetable(u: Unit | undefined): u is Unit {
    return !!u && u.alive && !this.has(u, 'untargetable');
  }
  nearestEnemy(u: Unit, from: { x: number; z: number } = u): Unit | undefined {
    let best: Unit | undefined;
    let bd = Infinity;
    for (const e of this.units) {
      if (e.team === u.team || !this.targetable(e)) continue;
      const d = this.dist(from, e);
      if (d < bd - 1e-9) {
        bd = d;
        best = e;
      }
    }
    return best;
  }
  enemiesInRadius(u: Unit, x: number, z: number, r: number): Unit[] {
    return this.units.filter((e) => e.team !== u.team && this.targetable(e) && this.dist(e, { x, z }) <= r + UNIT_RADIUS);
  }
  random(): number {
    return this.rng.next();
  }

  // ───────────────────────────── effects ─────────────────────────────

  emit(e: SimEvent) {
    this.out.push(e);
  }

  schedule(delayTicks: number, fn: () => void) {
    this.scheduled.push({ at: this.tick + Math.max(1, delayTicks), seq: this.seq++, fn });
  }

  damage(src: Unit, dst: Unit, amount: number, type: DamageType, opts: { canCrit?: boolean; forceCrit?: boolean } = {}): number {
    if (!dst.alive || this.has(dst, 'untargetable')) return 0;
    let amt = amount;
    let crit = false;
    if (opts.forceCrit || (opts.canCrit && this.rng.next() < src.stats.precision)) {
      amt *= CRIT_MULT;
      crit = true;
    }
    if (type === 'phys') {
      const guard = dst.stats.guard * (1 - this.statusValue(dst, 'shred'));
      amt *= 100 / (100 + guard);
    } else if (type === 'magic') {
      amt *= 100 / (100 + dst.stats.ward);
    }
    if (this.tick > OVERTIME_AT) amt *= 1 + (this.tick - OVERTIME_AT) / TICK_RATE / 8;
    amt = Math.round(amt);
    if (amt <= 0) return 0;

    let rest = amt;
    let shielded = 0;
    for (const sh of dst.shields) {
      const take = Math.min(sh.amt, rest);
      sh.amt -= take;
      rest -= take;
      shielded += take;
      if (rest <= 0) break;
    }
    dst.shields = dst.shields.filter((s) => s.amt > 0);
    dst.hp -= rest;
    src.damageDealt += amt;
    dst.damageTaken += amt;
    this.emit({ k: 'dmg', src: src.uid, dst: dst.uid, amt, type, crit, shielded });
    if (!dst.action || dst.action.slot !== 'special') dst.surge = Math.min(dst.def.surgeMax, dst.surge + Math.min(7, amt * 0.045));
    src.def.onDealDamage?.(this, src, dst, amt, type);
    if (dst.hp <= 0) this.kill(dst, src);
    else dst.def.onDamaged?.(this, dst, amt, src);
    return amt;
  }

  heal(src: Unit, dst: Unit, amount: number) {
    if (!dst.alive) return;
    const amt = Math.round(Math.min(amount, dst.maxHp - dst.hp));
    if (amt <= 0) return;
    dst.hp += amt;
    src.healingDone += amt;
    this.emit({ k: 'heal', src: src.uid, dst: dst.uid, amt });
  }

  addShield(dst: Unit, amount: number, durSec: number) {
    if (!dst.alive) return;
    const amt = Math.round(amount);
    dst.shields.push({ amt, until: this.tick + sec(durSec) });
    this.emit({ k: 'shield', dst: dst.uid, amt, dur: durSec });
  }

  addStatus(dst: Unit, kind: StatusKind, durSec: number, value = 1, src = -1) {
    if (!dst.alive) return;
    const hardCc = kind === 'stun' || kind === 'root' || kind === 'taunt';
    if (hardCc && this.has(dst, 'untargetable')) return;
    const until = this.tick + sec(durSec);
    const existing = dst.statuses.find((s) => s.kind === kind && s.src === src);
    if (existing) {
      existing.until = Math.max(existing.until, until);
      existing.value = Math.max(existing.value, value);
    } else dst.statuses.push({ kind, until, value, src });
    if (kind === 'stun' && dst.action && dst.action.slot !== 'special') {
      dst.action = null;
      dst.dash = null;
    }
    this.emit({ k: 'status', dst: dst.uid, s: kind, dur: durSec });
  }

  cleanse(u: Unit) {
    u.statuses = u.statuses.filter((s) => !(s.kind === 'stun' || s.kind === 'root' || s.kind === 'taunt' || s.kind === 'slow' || s.kind === 'burn'));
  }

  /** Burn: stacks up to 3, each stack deals `dps` magic damage per second. */
  burn(src: Unit, dst: Unit, dps: number, durSec: number) {
    if (!dst.alive) return;
    const stacks = dst.statuses.filter((s) => s.kind === 'burn');
    if (stacks.length >= 3) {
      stacks.sort((a, b) => a.until - b.until);
      stacks[0].until = this.tick + sec(durSec);
      stacks[0].value = dps;
      stacks[0].src = src.uid;
    } else dst.statuses.push({ kind: 'burn', until: this.tick + sec(durSec), value: dps, src: src.uid });
    this.emit({ k: 'status', dst: dst.uid, s: 'burn', dur: durSec });
  }

  projectile(src: Unit, dst: Unit, kind: string, speed: number, onHit: (b: Battle, x: number, z: number) => void) {
    const id = this.projSeq++;
    this.projectiles.push({ id, src: src.uid, dst: dst.uid, x: src.x, z: src.z, tx: dst.x, tz: dst.z, speed, kind, onHit });
    this.emit({ k: 'proj', id, src: src.uid, dst: dst.uid, kind, speed });
  }

  dashTo(u: Unit, tx: number, tz: number, durSec: number, stop?: Unit, stopR = 0.95) {
    const c = this.clamp(tx, tz);
    u.dash = { fx: u.x, fz: u.z, tx: c.x, tz: c.z, start: this.tick, end: this.tick + sec(durSec), stop: stop?.uid, stopR };
  }

  teleport(u: Unit, x: number, z: number) {
    const c = this.clamp(x, z);
    u.x = c.x;
    u.z = c.z;
    u.dash = null;
  }

  face(u: Unit, t: { x: number; z: number }) {
    const dx = t.x - u.x;
    const dz = t.z - u.z;
    const d = Math.sqrt(dx * dx + dz * dz);
    if (d > 1e-6) {
      u.fx = dx / d;
      u.fz = dz / d;
    }
  }

  clamp(x: number, z: number) {
    const mx = BOARD_HALF_W - 0.3;
    const mz = BOARD_HALF_D - 0.3;
    return { x: Math.max(-mx, Math.min(mx, x)), z: Math.max(-mz, Math.min(mz, z)) };
  }

  private kill(u: Unit, src: Unit) {
    u.hp = 0;
    u.alive = false;
    u.action = null;
    u.dash = null;
    u.statuses = [];
    u.shields = [];
    this.emit({ k: 'death', dst: u.uid, src: src.uid });
  }

  // ───────────────────────────── main loop ─────────────────────────────

  /** Advance one tick. Returns the events produced during that tick. */
  step(): SimEvent[] {
    this.out = [];
    if (this.over) return this.out;
    this.tick++;
    const t = this.tick;

    // scheduled effects (meteor impacts, multi-hits, ...)
    if (this.scheduled.length) {
      const due = this.scheduled.filter((s) => s.at <= t).sort((a, b) => a.at - b.at || a.seq - b.seq);
      if (due.length) {
        this.scheduled = this.scheduled.filter((s) => s.at > t);
        for (const s of due) s.fn();
      }
    }

    // statuses, shields, burns
    for (const u of this.units) {
      if (!u.alive) continue;
      if ((t & 15) === 0) {
        for (const s of u.statuses) {
          if (s.kind === 'burn' && u.alive) {
            const src = this.get(s.src);
            if (src) this.damage(src, u, s.value * (16 / TICK_RATE), 'magic');
          }
        }
      }
      u.statuses = u.statuses.filter((s) => s.until > t);
      u.shields = u.shields.filter((s) => s.until > t);
    }

    for (const u of this.units) if (u.alive) u.def.onTick?.(this, u);

    for (const u of this.units) if (u.alive) this.think(u);

    this.separate();
    this.moveProjectiles();

    if (t > OVERTIME_AT && !this.overtimeAnnounced) {
      this.overtimeAnnounced = true;
      this.emit({ k: 'fx', name: 'overtime' });
    }
    this.checkEnd();
    return this.out;
  }

  private think(u: Unit) {
    const t = this.tick;
    u.moving = false;

    if (u.dash) {
      const d = u.dash;
      const k = Math.min(1, (t - d.start) / (d.end - d.start));
      const e = 1 - (1 - k) * (1 - k);
      const px = u.x;
      const pz = u.z;
      u.x = d.fx + (d.tx - d.fx) * e;
      u.z = d.fz + (d.tz - d.fz) * e;
      if (k >= 1) u.dash = null;
      const o = d.stop !== undefined ? this.units[d.stop] : undefined;
      if (o && o.alive && d.stopR !== undefined) {
        const dx = u.x - o.x;
        const dz = u.z - o.z;
        const dl = Math.sqrt(dx * dx + dz * dz);
        // reached the target (or would pass through it): settle on the near side and end the charge
        const qx = px - o.x;
        const qz = pz - o.z;
        if (dl < d.stopR || dx * qx + dz * qz < 0) {
          const ql = Math.sqrt(qx * qx + qz * qz) || 1;
          u.x = o.x + (qx / ql) * Math.min(d.stopR, ql);
          u.z = o.z + (qz / ql) * Math.min(d.stopR, ql);
          u.dash = null;
        }
      }
    }

    if (this.has(u, 'stun')) return;

    if (u.action) {
      const a = u.action;
      const tgt = this.get(a.target);
      if (tgt && tgt.alive && a.slot === 'attack') this.face(u, tgt);
      if (!a.fired && t >= a.impact) {
        a.fired = true;
        this.resolveAction(u, a);
      }
      if (t >= a.end) u.action = null;
      return;
    }

    // targeting
    const taunt = u.statuses.find((s) => s.kind === 'taunt');
    if (taunt && this.targetable(this.get(taunt.src))) u.target = taunt.src;
    let target = this.get(u.target);
    if (!this.targetable(target)) {
      target = this.nearestEnemy(u);
      u.target = target ? target.uid : -1;
      u.lastRetarget = t;
    } else if (!taunt && t - u.lastRetarget > TICK_RATE) {
      u.lastRetarget = t;
      const near = this.nearestEnemy(u);
      if (near && near !== target && this.dist(u, near) < this.dist(u, target) - 1.6 && this.dist(u, target) > u.stats.reach + 0.6) {
        target = near;
        u.target = near.uid;
      }
    }
    if (!target) return;

    const d = this.dist(u, target);
    // Special > Ability > Attack
    if (u.surge >= u.def.surgeMax && (u.def.special.canCast?.(this, u, target) ?? true)) {
      u.surge = 0;
      this.startAction(u, 'special', target);
      return;
    }
    if (t >= u.abilityReadyAt && (u.def.ability.canCast?.(this, u, target) ?? d <= u.stats.reach + 0.5)) {
      const cd = u.def.ability.cd ?? 6;
      u.abilityReadyAt = t + sec((cd * 100) / (100 + u.stats.haste));
      this.startAction(u, 'ability', target);
      return;
    }
    if (d <= u.stats.reach + UNIT_RADIUS * 2) {
      this.face(u, target);
      if (t >= u.atkReadyAt) {
        const tempo = u.stats.tempo * (1 + this.statusValue(u, 'frenzy'));
        const period = TICK_RATE / tempo;
        const windup = Math.max(4, Math.min(sec(0.32), Math.round(period * 0.42)));
        u.atkReadyAt = t + Math.round(period);
        u.action = { slot: 'attack', start: t, impact: t + windup, end: t + windup + 3, target: target.uid, fired: false };
        this.emit({ k: 'atk', src: u.uid, dst: target.uid, dur: (windup + 3) / TICK_RATE });
      }
      return;
    }
    if (this.has(u, 'root')) return;
    // move toward target
    const slow = this.statusValue(u, 'slow');
    const step = u.stats.stride * DT * (1 - slow);
    const dx = target.x - u.x;
    const dz = target.z - u.z;
    const m = Math.min(step, d - (u.stats.reach + UNIT_RADIUS * 1.5));
    if (m > 0) {
      u.x += (dx / d) * m;
      u.z += (dz / d) * m;
      u.moving = true;
    }
    u.fx = dx / d;
    u.fz = dz / d;
  }

  private startAction(u: Unit, slot: 'ability' | 'special', target: Unit) {
    const def = slot === 'ability' ? u.def.ability : u.def.special;
    const t = this.tick;
    this.face(u, target);
    u.action = { slot, start: t, impact: t + sec(def.castTime), end: t + sec(def.castTime) + sec(def.recover), target: target.uid, fired: false };
    this.emit({ k: 'cast', src: u.uid, slot, dur: def.castTime + def.recover, dst: target.uid, x: target.x, z: target.z });
    def.begin?.(this, u, target);
  }

  private resolveAction(u: Unit, a: Action) {
    const target = this.get(a.target);
    if (a.slot === 'attack') {
      if (!target || !target.alive) return;
      if (u.def.ranged) {
        this.projectile(u, target, u.def.ranged.proj, u.def.ranged.speed, () => this.basicHit(u, target));
      } else if (this.dist(u, target) <= u.stats.reach + UNIT_RADIUS * 2 + 0.6) {
        this.basicHit(u, target);
      }
      return;
    }
    const def = a.slot === 'ability' ? u.def.ability : u.def.special;
    def.impact(this, u, target && target.alive ? target : this.nearestEnemy(u));
  }

  basicHit(u: Unit, target: Unit) {
    if (!u.alive && !u.def.ranged) return;
    u.basicCount++;
    const forceCrit = u.mem.nextCrit === 1;
    u.mem.nextCrit = 0;
    const bd = u.def.basicDamage ? u.def.basicDamage(u) : { amt: u.stats.might, type: 'phys' as const };
    this.damage(u, target, bd.amt, bd.type, { canCrit: true, forceCrit });
    if (u.alive && (!u.action || u.action.slot !== 'special')) u.surge = Math.min(u.def.surgeMax, u.surge + 10);
    u.def.onBasicHit?.(this, u, target);
  }

  private separate() {
    const alive = this.units.filter((u) => u.alive && !u.dash);
    const min = UNIT_RADIUS * 2;
    for (let iter = 0; iter < 2; iter++) {
      for (let i = 0; i < alive.length; i++) {
        for (let j = i + 1; j < alive.length; j++) {
          const a = alive[i];
          const b = alive[j];
          let dx = b.x - a.x;
          let dz = b.z - a.z;
          let d = Math.sqrt(dx * dx + dz * dz);
          if (d >= min) continue;
          if (d < 1e-6) {
            dx = a.uid < b.uid ? 1 : -1;
            dz = 0;
            d = 1;
          }
          const push = (min - d) / 2;
          const nx = dx / d;
          const nz = dz / d;
          const aw = a.action && !b.action ? 0.25 : 1;
          const bw = b.action && !a.action ? 0.25 : 1;
          a.x -= nx * push * aw;
          a.z -= nz * push * aw;
          b.x += nx * push * bw;
          b.z += nz * push * bw;
        }
      }
    }
    for (const u of alive) {
      const c = this.clamp(u.x, u.z);
      u.x = c.x;
      u.z = c.z;
    }
  }

  private moveProjectiles() {
    const keep: Projectile[] = [];
    for (const p of this.projectiles) {
      const dst = this.get(p.dst);
      if (dst && dst.alive) {
        p.tx = dst.x;
        p.tz = dst.z;
      }
      const dx = p.tx - p.x;
      const dz = p.tz - p.z;
      const d = Math.sqrt(dx * dx + dz * dz);
      const step = p.speed * DT;
      if (d <= step + 0.15) {
        p.x = p.tx;
        p.z = p.tz;
        this.emit({ k: 'projHit', id: p.id, x: p.x, z: p.z, kind: p.kind });
        if (dst && dst.alive) p.onHit(this, p.x, p.z);
        else if (p.kind === 'flareorb') p.onHit(this, p.x, p.z); // AoE still explodes
      } else {
        p.x += (dx / d) * step;
        p.z += (dz / d) * step;
        keep.push(p);
      }
    }
    // (projectiles spawned inside onHit are appended during iteration and handled above)
    this.projectiles = keep;
  }

  private checkEnd() {
    const alive0 = this.units.some((u) => u.alive && u.team === 0);
    const alive1 = this.units.some((u) => u.alive && u.team === 1);
    if (alive0 && alive1 && this.tick < MAX_TICKS) return;
    this.over = true;
    if (alive0 && !alive1) this.winner = 0;
    else if (alive1 && !alive0) this.winner = 1;
    else if (!alive0 && !alive1) this.winner = -1;
    else {
      const score = (team: Team) => this.units.filter((u) => u.team === team).reduce((s, u) => s + u.hp / u.maxHp, 0);
      const s0 = score(0);
      const s1 = score(1);
      this.winner = s0 > s1 ? 0 : s1 > s0 ? 1 : -1;
    }
    this.emit({ k: 'end', winner: this.winner });
  }

  /** Run to completion (used by AI previews / tests). */
  runToEnd(): Team | -1 {
    while (!this.over) this.step();
    return this.winner;
  }

  /** Compact fingerprint of the battle state, used to detect desyncs between players. */
  hash(): number {
    let h = this.tick | 0;
    for (const u of this.units) {
      h = Math.imul(h ^ Math.round(u.hp * 10), 0x01000193) >>> 0;
      h = Math.imul(h ^ Math.round(u.x * 1000), 0x01000193) >>> 0;
      h = Math.imul(h ^ Math.round(u.z * 1000), 0x01000193) >>> 0;
    }
    return h >>> 0;
  }
}
