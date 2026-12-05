/**
 * The five alpha heroes. Numbers are tuned so every hero can win in the right
 * composition: a frontline (Torvak), burst mage (Cinderra), diving assassin (Nyx),
 * sustained marksman (Lyra) and sustain support (Sylvara).
 */
import type { Battle, Unit } from './battle';
import { sec, TICK_RATE } from './consts';
import type { HeroId, Stats } from './types';

export interface AbilityDef {
  name: string;
  desc: string;
  /** seconds from cast start to impact */
  castTime: number;
  /** seconds after impact before the hero acts again */
  recover: number;
  cd?: number;
  firstCd?: number;
  canCast?(b: Battle, u: Unit, target: Unit): boolean;
  begin?(b: Battle, u: Unit, target: Unit): void;
  impact(b: Battle, u: Unit, target: Unit | undefined): void;
}

export interface HeroDef {
  id: HeroId;
  name: string;
  title: string;
  role: 'Vanguard' | 'Arcanist' | 'Assassin' | 'Marksman' | 'Warden';
  lore: string;
  /** primary / secondary colours used by models, UI and VFX */
  color: string;
  accent: string;
  stats: Stats;
  surgeMax: number;
  surgeStart: number;
  ranged?: { proj: string; speed: number };
  passive: { name: string; desc: string };
  basic: { name: string; desc: string };
  ability: AbilityDef;
  special: AbilityDef;
  /** override basic attack damage (default: Might as physical) */
  basicDamage?(u: Unit): { amt: number; type: 'phys' | 'magic' };
  onStart?(b: Battle, u: Unit): void;
  onTick?(b: Battle, u: Unit): void;
  onBasicHit?(b: Battle, u: Unit, target: Unit): void;
  onDamaged?(b: Battle, u: Unit, amt: number, src: Unit): void;
  onDealDamage?(b: Battle, u: Unit, dst: Unit, amt: number, type: string): void;
}

// ─────────────────────────────── Torvak ───────────────────────────────
const torvak: HeroDef = {
  id: 'torvak',
  name: 'Torvak',
  title: 'the Iron Bastion',
  role: 'Vanguard',
  lore: 'Last warden of the sky-forges. His shield was hammered from a fallen star and has never been breached.',
  color: '#4f8fd8',
  accent: '#ffcf6a',
  stats: { health: 1150, might: 62, arcana: 20, guard: 55, ward: 45, haste: 0, tempo: 0.72, reach: 1.25, stride: 2.5, precision: 0 },
  surgeMax: 100,
  surgeStart: 30,
  passive: {
    name: 'Unbreakable',
    desc: 'The first time Torvak drops below 40% Health, he gains a Shield equal to 30% of his max Health for 4s.',
  },
  basic: { name: 'Sunder', desc: 'A heavy sword cleave dealing Might as physical damage.' },
  ability: {
    name: 'Bulwark Charge',
    desc: 'Charges his target, dealing 90 + 60% Might + 40% Guard physical damage around the impact and stunning the target for 1.2s.',
    cd: 8,
    firstCd: 2.5,
    castTime: 0.42,
    recover: 0.3,
    canCast: (b, u, t) => b.dist(u, t) <= 6,
    begin(b, u, t) {
      const d = b.dist(u, t);
      if (d > 1.2) {
        const k = (d - 0.95) / d;
        b.dashTo(u, u.x + (t.x - u.x) * k, u.z + (t.z - u.z) * k, 0.38, t);
        b.emit({ k: 'fx', name: 'charge', src: u.uid, dst: t.uid });
      }
    },
    impact(b, u, t) {
      if (!t) return;
      const dmg = 90 + 0.6 * u.stats.might + 0.4 * u.stats.guard;
      for (const e of b.enemiesInRadius(u, t.x, t.z, 1.3)) b.damage(u, e, e === t ? dmg : dmg * 0.6, 'phys');
      b.addStatus(t, 'stun', 1.2, 1, u.uid);
      b.emit({ k: 'fx', name: 'bash', src: u.uid, x: t.x, z: t.z });
    },
  },
  special: {
    name: 'Aegis of the Fallen Star',
    desc: 'Slams his star-shield into the ground: deals 80 + 8% max Health magic damage nearby, Taunts enemies within 3 for 2s, and Shields all allies for 100 + 8% of his max Health for 4s.',
    castTime: 0.65,
    recover: 0.4,
    canCast: (b, u) => b.enemiesInRadius(u, u.x, u.z, 3.2).length > 0,
    impact(b, u) {
      b.emit({ k: 'fx', name: 'aegis', src: u.uid, x: u.x, z: u.z, r: 3 });
      for (const e of b.enemiesInRadius(u, u.x, u.z, 3)) {
        b.damage(u, e, 80 + 0.08 * u.maxHp, 'magic');
        b.addStatus(e, 'taunt', 2, 1, u.uid);
      }
      for (const a of b.allies(u)) b.addShield(a, 100 + 0.08 * u.maxHp, 4);
    },
  },
  onDamaged(b, u) {
    if (!u.mem.unbreakable && u.hp < u.maxHp * 0.4) {
      u.mem.unbreakable = 1;
      b.addShield(u, u.maxHp * 0.3, 4);
      b.emit({ k: 'fx', name: 'unbreakable', src: u.uid });
    }
  },
};

// ─────────────────────────────── Cinderra ───────────────────────────────
const cinderra: HeroDef = {
  id: 'cinderra',
  name: 'Cinderra',
  title: 'the Ashen Pyre',
  role: 'Arcanist',
  lore: 'A witch who bargained with a dying volcano. She keeps its last ember burning in her chest.',
  color: '#ff6a2a',
  accent: '#ffd36a',
  stats: { health: 800, might: 40, arcana: 135, guard: 22, ward: 32, haste: 10, tempo: 0.68, reach: 4.6, stride: 2.3, precision: 0 },
  surgeMax: 90,
  surgeStart: 20,
  ranged: { proj: 'ember', speed: 11 },
  passive: {
    name: 'Kindle',
    desc: 'Her spells set enemies ablaze (Burn: 20 + 15% Arcana magic damage per second, stacks 3×). Basic attacks against burning enemies deal +25% Arcana bonus magic damage.',
  },
  basic: { name: 'Ember Bolt', desc: 'Hurls a homing ember dealing Might + 30% Arcana as magic damage.' },
  basicDamage: (u) => ({ amt: u.stats.might + 0.3 * u.stats.arcana, type: 'magic' }),
  ability: {
    name: 'Flare Orb',
    desc: 'Launches a blazing orb that explodes on impact for 110 + 110% Arcana magic damage in a small area and applies Burn.',
    cd: 5,
    firstCd: 2,
    castTime: 0.45,
    recover: 0.2,
    impact(b, u, t) {
      if (!t) return;
      b.projectile(u, t, 'flareorb', 9, (bb, x, z) => {
        bb.emit({ k: 'fx', name: 'explosion', src: u.uid, x, z, r: 1.7 });
        for (const e of bb.enemiesInRadius(u, x, z, 1.7)) {
          bb.damage(u, e, 110 + 1.1 * u.stats.arcana, 'magic');
          bb.burn(u, e, 20 + 0.15 * u.stats.arcana, 3);
        }
      });
    },
  },
  special: {
    name: 'Cataclysm',
    desc: 'Calls down a meteor on the largest group of enemies. After 0.9s it deals 260 + 200% Arcana magic damage, stuns for 0.75s and leaves the ground burning for 3s.',
    castTime: 0.8,
    recover: 0.45,
    impact(b, u) {
      // aim at the enemy with the most neighbours
      let bestN = -1;
      let x = u.x;
      let z = u.z;
      for (const e of b.enemies(u)) {
        let n = 0;
        let sx = 0;
        let sz = 0;
        for (const o of b.enemies(u))
          if (b.dist(e, o) <= 2.4) {
            n++;
            sx += o.x;
            sz += o.z;
          }
        if (n > bestN) {
          bestN = n;
          x = sx / n;
          z = sz / n;
        }
      }
      const r = 2.4;
      b.emit({ k: 'fx', name: 'meteorWarn', src: u.uid, x, z, r, dur: 0.9 });
      b.schedule(sec(0.9), () => {
        b.emit({ k: 'fx', name: 'meteorImpact', src: u.uid, x, z, r });
        for (const e of b.enemiesInRadius(u, x, z, r)) {
          b.damage(u, e, 260 + 2 * u.stats.arcana, 'magic');
          b.addStatus(e, 'stun', 0.75, 1, u.uid);
          b.burn(u, e, 20 + 0.15 * u.stats.arcana, 3);
        }
        b.emit({ k: 'fx', name: 'burningGround', src: u.uid, x, z, r, dur: 3 });
        for (let i = 1; i <= 6; i++) {
          b.schedule(sec(0.5 * i), () => {
            for (const e of b.enemiesInRadius(u, x, z, r)) b.damage(u, e, 0.5 * (40 + 0.3 * u.stats.arcana), 'magic');
          });
        }
      });
    },
  },
  onBasicHit(b, u, t) {
    if (t.alive && b.has(t, 'burn')) b.damage(u, t, 0.25 * u.stats.arcana, 'magic');
  },
};

// ─────────────────────────────── Nyx ───────────────────────────────
const nyx: HeroDef = {
  id: 'nyx',
  name: 'Nyx',
  title: 'the Veilblade',
  role: 'Assassin',
  lore: 'Born in the hour between moonset and dawn. Nobody sees her twice.',
  color: '#a35cff',
  accent: '#61ffe0',
  stats: { health: 760, might: 80, arcana: 30, guard: 30, ward: 30, haste: 0, tempo: 0.95, reach: 1.2, stride: 3.4, precision: 0.25 },
  surgeMax: 80,
  surgeStart: 0,
  passive: {
    name: 'Shadowstep',
    desc: 'At the start of battle Nyx vanishes and reappears behind the farthest enemy. Her first strike afterwards is a guaranteed critical hit.',
  },
  basic: { name: 'Twin Fangs', desc: 'Quick dagger strikes dealing Might as physical damage. Can critically strike.' },
  ability: {
    name: 'Rending Fang',
    desc: 'Slashes 3 times for 35 + 50% Might physical damage each. Each slash deals 50% more to targets below 40% Health.',
    cd: 5.5,
    firstCd: 2.5,
    castTime: 0.18,
    recover: 0.45,
    impact(b, u, t) {
      if (!t) return;
      for (let i = 0; i < 3; i++) {
        const hit = () => {
          if (!u.alive || !t.alive) return;
          const execute = t.hp < t.maxHp * 0.4 ? 1.5 : 1;
          b.emit({ k: 'fx', name: 'rend', src: u.uid, dst: t.uid, n: i });
          b.damage(u, t, (35 + 0.5 * u.stats.might) * execute, 'phys', { canCrit: true });
        };
        if (i === 0) hit();
        else b.schedule(5 * i, hit);
      }
    },
  },
  special: {
    name: 'Eclipse',
    desc: 'Nyx becomes untargetable and blinks between enemies 5 times, always striking the weakest, for 60 + 85% Might physical damage each (can crit).',
    castTime: 0.25,
    recover: 1.65,
    begin(b, u) {
      b.addStatus(u, 'untargetable', 1.95, 1, u.uid);
    },
    impact(b, u) {
      for (let i = 0; i < 5; i++) {
        b.schedule(Math.round(i * TICK_RATE * 0.3) + 1, () => {
          if (!u.alive) return;
          const foes = b.enemies(u);
          if (!foes.length) return;
          let tgt = foes[0];
          for (const f of foes) if (f.hp < tgt.hp) tgt = f;
          const fromX = u.x;
          const fromZ = u.z;
          const side = i % 2 === 0 ? 1 : -1;
          b.teleport(u, tgt.x + 0.7 * side, tgt.z + 0.35 * (u.team === 0 ? -1 : 1));
          b.face(u, tgt);
          b.emit({ k: 'fx', name: 'eclipseStrike', src: u.uid, dst: tgt.uid, x: fromX, z: fromZ, x2: u.x, z2: u.z, n: i });
          b.damage(u, tgt, 60 + 0.85 * u.stats.might, 'phys', { canCrit: true });
        });
      }
    },
  },
  onStart(b, u) {
    b.schedule(sec(0.6), () => {
      if (!u.alive) return;
      let far: Unit | undefined;
      let fd = -1;
      for (const e of b.enemies(u)) {
        const d = b.dist(u, e);
        if (d > fd) {
          fd = d;
          far = e;
        }
      }
      if (!far) return;
      const back = u.team === 0 ? -0.85 : 0.85;
      const fromX = u.x;
      const fromZ = u.z;
      b.teleport(u, far.x, far.z + back);
      b.face(u, far);
      u.target = far.uid;
      u.mem.nextCrit = 1;
      b.addStatus(u, 'untargetable', 0.3, 1, u.uid);
      b.emit({ k: 'fx', name: 'blink', src: u.uid, x: fromX, z: fromZ, x2: u.x, z2: u.z });
    });
  },
};

// ─────────────────────────────── Lyra ───────────────────────────────
const lyra: HeroDef = {
  id: 'lyra',
  name: 'Lyra',
  title: 'the Stormstring',
  role: 'Marksman',
  lore: 'She strung her bow with a thread of captured lightning, and the storm has followed her ever since.',
  color: '#3fd2ff',
  accent: '#f4ff7a',
  stats: { health: 790, might: 79, arcana: 50, guard: 20, ward: 25, haste: 0, tempo: 0.9, reach: 5.2, stride: 2.6, precision: 0.15 },
  surgeMax: 80,
  surgeStart: 0,
  ranged: { proj: 'arrow', speed: 17 },
  passive: {
    name: 'Static Charge',
    desc: 'Every 3rd basic attack releases chain lightning that arcs to 2 more enemies for 40 + 60% Arcana magic damage.',
  },
  basic: { name: 'Storm Arrow', desc: 'A fast arrow dealing Might as physical damage. Can critically strike.' },
  ability: {
    name: 'Piercing Gale',
    desc: 'Looses a wind-charged arrow that pierces through every enemy in a line for 110 + 110% Might physical damage and Shreds their Guard by 35% for 3s.',
    cd: 7,
    firstCd: 3,
    castTime: 0.5,
    recover: 0.25,
    canCast: (b, u, t) => b.dist(u, t) <= 9,
    impact(b, u, t) {
      if (!t) return;
      const dx = t.x - u.x;
      const dz = t.z - u.z;
      const d = Math.sqrt(dx * dx + dz * dz) || 1;
      const nx = dx / d;
      const nz = dz / d;
      const len = 10;
      const x2 = u.x + nx * len;
      const z2 = u.z + nz * len;
      b.emit({ k: 'fx', name: 'gale', src: u.uid, x: u.x, z: u.z, x2, z2 });
      for (const e of b.enemies(u)) {
        const px = e.x - u.x;
        const pz = e.z - u.z;
        const along = px * nx + pz * nz;
        if (along < 0 || along > len) continue;
        const perp = Math.abs(px * nz - pz * nx);
        if (perp > 0.75) continue;
        const delay = Math.max(1, Math.round((along / 22) * TICK_RATE));
        b.schedule(delay, () => {
          if (b.damage(u, e, 110 + 1.1 * u.stats.might, 'phys') > 0) b.addStatus(e, 'shred', 3, 0.35, u.uid);
        });
      }
    },
  },
  special: {
    name: 'Thunderhead Volley',
    desc: 'Lyra gains +60% Tempo for 4s and calls 6 lightning strikes on enemies over 2s, each dealing 70 + 90% Arcana magic damage and stunning for 0.25s.',
    castTime: 0.55,
    recover: 0.3,
    impact(b, u) {
      b.addStatus(u, 'frenzy', 4, 0.6, u.uid);
      b.emit({ k: 'fx', name: 'thunderhead', src: u.uid, dur: 2.2 });
      let last = -1;
      for (let i = 0; i < 6; i++) {
        b.schedule(sec(0.15 + i * 0.33), () => {
          const foes = b.enemies(u).filter((f) => !b.has(f, 'untargetable'));
          if (!foes.length) return;
          let pick = foes[b.rng.int(foes.length)];
          if (pick.uid === last && foes.length > 1) pick = foes[(foes.indexOf(pick) + 1) % foes.length];
          last = pick.uid;
          b.emit({ k: 'fx', name: 'thunder', src: u.uid, dst: pick.uid, x: pick.x, z: pick.z });
          b.damage(u, pick, 70 + 0.9 * u.stats.arcana, 'magic');
          b.addStatus(pick, 'stun', 0.25, 1, u.uid);
        });
      }
    },
  },
  onBasicHit(b, u, t) {
    if (u.basicCount % 3 !== 0) return;
    const hit = [t.uid];
    let from: Unit = t;
    for (let i = 0; i < 2; i++) {
      let next: Unit | undefined;
      let nd = 3.2;
      for (const e of b.enemies(u)) {
        if (hit.includes(e.uid) || !b.targetable(e)) continue;
        const d = b.dist(from, e);
        if (d < nd) {
          nd = d;
          next = e;
        }
      }
      if (!next) break;
      hit.push(next.uid);
      b.emit({ k: 'fx', name: 'chain', src: u.uid, x: from.x, z: from.z, x2: next.x, z2: next.z, dst: next.uid });
      b.damage(u, next, 40 + 0.6 * u.stats.arcana, 'magic');
      from = next;
    }
    b.emit({ k: 'fx', name: 'static', src: u.uid, dst: t.uid });
  },
};

// ─────────────────────────────── Sylvara ───────────────────────────────
const sylvara: HeroDef = {
  id: 'sylvara',
  name: 'Sylvara',
  title: 'the Grove Warden',
  role: 'Warden',
  lore: 'The oldest tree in the Whispering Weald woke up one spring and decided to walk.',
  color: '#5fe08a',
  accent: '#ffe6f2',
  stats: { health: 880, might: 42, arcana: 85, guard: 30, ward: 42, haste: 15, tempo: 0.7, reach: 4.2, stride: 2.4, precision: 0 },
  surgeMax: 100,
  surgeStart: 40,
  ranged: { proj: 'seed', speed: 10 },
  passive: {
    name: 'Bloom',
    desc: 'Every 4s, a flower blossoms on the most wounded ally, healing them for 45 + 45% Arcana.',
  },
  basic: { name: 'Thornseed', desc: 'Flicks a thorny seed dealing Might as physical damage.' },
  ability: {
    name: 'Thornbind',
    desc: 'Vines erupt beneath the enemy closest to her allies, dealing 80 + 80% Arcana magic damage and Rooting them for 1.6s.',
    cd: 7,
    firstCd: 2,
    castTime: 0.4,
    recover: 0.25,
    canCast: () => true,
    begin(b, u, t) {
      // re-target to the biggest threat: the enemy closest to any ally
      let best = t;
      let bd = Infinity;
      for (const e of b.enemies(u)) {
        if (!b.targetable(e)) continue;
        for (const a of b.allies(u, false)) {
          const d = b.dist(a, e);
          if (d < bd) {
            bd = d;
            best = e;
          }
        }
      }
      u.mem.bind = best.uid;
    },
    impact(b, u) {
      const t = b.get(u.mem.bind);
      if (!t || !b.targetable(t)) return;
      b.emit({ k: 'fx', name: 'thornbind', src: u.uid, dst: t.uid, x: t.x, z: t.z });
      b.damage(u, t, 80 + 0.8 * u.stats.arcana, 'magic');
      b.addStatus(t, 'root', 1.6, 1, u.uid);
    },
  },
  special: {
    name: 'Verdant Sanctuary',
    desc: 'Raises a sacred grove around her allies: cleanses all crowd control, heals every ally for 120 + 90% Arcana, then heals allies inside for 3% max Health + 15% Arcana every 0.5s for 4s.',
    castTime: 0.7,
    recover: 0.3,
    canCast: (b, u) => b.allies(u).some((a) => a.hp < a.maxHp * 0.75),
    impact(b, u) {
      const allies = b.allies(u);
      let x = 0;
      let z = 0;
      for (const a of allies) {
        x += a.x;
        z += a.z;
      }
      x /= allies.length;
      z /= allies.length;
      const r = 2.8;
      b.emit({ k: 'fx', name: 'grove', src: u.uid, x, z, r, dur: 4 });
      for (const a of allies) {
        b.cleanse(a);
        b.heal(u, a, 120 + 0.9 * u.stats.arcana);
      }
      for (let i = 1; i <= 8; i++) {
        b.schedule(sec(0.5 * i), () => {
          for (const a of b.allies(u)) if (b.dist(a, { x, z }) <= r + 0.4) b.heal(u, a, 0.03 * a.maxHp + 0.15 * u.stats.arcana);
        });
      }
    },
  },
  onTick(b, u) {
    if ((b.tick + 30) % (TICK_RATE * 4) !== 0) return;
    let low: Unit | undefined;
    for (const a of b.allies(u)) if (!low || a.hp / a.maxHp < low.hp / low.maxHp) low = a;
    if (!low || low.hp >= low.maxHp) return;
    b.emit({ k: 'fx', name: 'bloom', src: u.uid, dst: low.uid });
    b.heal(u, low, 45 + 0.45 * u.stats.arcana);
  },
};

export const HEROES: Record<HeroId, HeroDef> = { torvak, cinderra, nyx, lyra, sylvara };
export const HERO_IDS: HeroId[] = ['torvak', 'cinderra', 'nyx', 'lyra', 'sylvara'];
