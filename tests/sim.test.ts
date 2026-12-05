import { Battle } from '../src/sim/battle';
import { HERO_IDS } from '../src/sim/heroes';
import type { HeroId, Placement } from '../src/sim/types';

function comps(): HeroId[][] {
  const out: HeroId[][] = [];
  for (let a = 0; a < 5; a++) for (let b = a + 1; b < 5; b++) for (let c = b + 1; c < 5; c++) out.push([HERO_IDS[a], HERO_IDS[b], HERO_IDS[c]]);
  return out;
}
const FRONT: Record<HeroId, number> = { torvak: 2, nyx: 2, sylvara: 0, cinderra: 0, lyra: 0 };
function place(team: HeroId[], salt = 0): Placement[] {
  return team.map((h, i) => ({ hero: h, col: (i * 2 + salt) % 5, row: FRONT[h] }));
}

// 1. determinism
const a = new Battle([place(['torvak', 'cinderra', 'lyra']), place(['nyx', 'sylvara', 'lyra'])], 1234);
const b = new Battle([place(['torvak', 'cinderra', 'lyra']), place(['nyx', 'sylvara', 'lyra'])], 1234);
a.runToEnd(); b.runToEnd();
if (a.hash() !== b.hash() || a.tick !== b.tick) throw new Error('NOT DETERMINISTIC');
console.log('determinism ok', a.hash(), 'ticks', a.tick, 'winner', a.winner);

// 2. balance matrix
const wins: Record<string, number> = {}, games: Record<string, number> = {};
const compWins = new Map<string, number>();
let total = 0, timeouts = 0, ticks = 0;
const cs = comps();
for (const c0 of cs) for (const c1 of cs) for (let seed = 0; seed < 3; seed++) {
  const bt = new Battle([place(c0, seed), place(c1, seed + 1)], seed * 7919 + 17);
  const w = bt.runToEnd();
  total++; ticks += bt.tick;
  if (bt.tick >= 50 * 30) timeouts++;
  for (const [team, comp] of [[0, c0], [1, c1]] as const) {
    for (const h of comp) { games[h] = (games[h] ?? 0) + 1; if (w === team) wins[h] = (wins[h] ?? 0) + 1; }
    if (w === team) compWins.set(comp.join('+'), (compWins.get(comp.join('+')) ?? 0) + 1);
  }
}
console.log(`battles ${total}, avg length ${(ticks / total / 30).toFixed(1)}s, timeouts ${timeouts}`);
for (const h of HERO_IDS) console.log(h.padEnd(9), ((100 * (wins[h] ?? 0)) / games[h]).toFixed(1) + '%');
const sorted = [...compWins.entries()].sort((x, y) => y[1] - x[1]);
console.log('best comps', sorted.slice(0, 3), 'worst', sorted.slice(-3));
