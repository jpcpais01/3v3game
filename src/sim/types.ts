export type HeroId = 'torvak' | 'cinderra' | 'nyx' | 'lyra' | 'sylvara';
export type Team = 0 | 1;
export type DamageType = 'phys' | 'magic' | 'true';

/**
 * Stat names (original, LoL-inspired):
 *  Health    – hit points
 *  Might     – physical power (basic attacks, physical abilities)        ~ AD
 *  Arcana    – magical power (spells)                                    ~ AP
 *  Guard     – reduces physical damage                                   ~ Armor
 *  Ward      – reduces magic damage                                      ~ MR
 *  Haste     – ability cooldown speed (cd = base * 100/(100+Haste))      ~ Ability haste
 *  Tempo     – basic attacks per second                                  ~ Attack speed
 *  Reach     – basic attack range (board units, 1 hex ~ 1.7)
 *  Stride    – movement speed (units/second)
 *  Precision – critical strike chance (crits deal 160%)
 *  Surge     – energy that fills from attacking and taking damage; at full, the Special fires.
 */
export interface Stats {
  health: number;
  might: number;
  arcana: number;
  guard: number;
  ward: number;
  haste: number;
  tempo: number;
  reach: number;
  stride: number;
  precision: number;
}

export interface Placement {
  hero: HeroId;
  /** column 0..COLS-1 from this player's point of view */
  col: number;
  /** local row 0..2, 0 = back row (nearest your edge), 2 = front row */
  row: number;
}

export type StatusKind = 'stun' | 'root' | 'taunt' | 'untargetable' | 'shred' | 'slow' | 'haste' | 'burn' | 'frenzy' | 'grove';

export type SimEvent =
  | { k: 'atk'; src: number; dst: number; dur: number }
  | { k: 'proj'; id: number; src: number; dst: number; kind: string; speed: number }
  | { k: 'projHit'; id: number; x: number; z: number; kind: string }
  | { k: 'dmg'; src: number; dst: number; amt: number; type: DamageType; crit: boolean; shielded: number }
  | { k: 'heal'; src: number; dst: number; amt: number }
  | { k: 'shield'; dst: number; amt: number; dur: number }
  | { k: 'cast'; src: number; slot: 'ability' | 'special'; dur: number; dst?: number; x?: number; z?: number }
  | { k: 'status'; dst: number; s: StatusKind; dur: number }
  | { k: 'death'; dst: number; src: number }
  | { k: 'fx'; name: string; src?: number; dst?: number; x?: number; z?: number; x2?: number; z2?: number; r?: number; dur?: number; n?: number }
  | { k: 'end'; winner: Team | -1 };
