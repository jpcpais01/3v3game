/**
 * AI opponent. Generates sensible line-ups (tanks in front, carries in the
 * back, assassins on the flanks), then actually simulates each candidate
 * against what the player fielded last round and picks the strongest.
 */
import { Battle } from '../sim/battle';
import { HERO_IDS } from '../sim/heroes';
import { COLS } from '../sim/board';
import type { HeroId, Placement } from '../sim/types';

const PREF_ROW: Record<HeroId, number[]> = {
  torvak: [2, 2, 1],
  nyx: [2, 0, 1],
  cinderra: [0, 1],
  lyra: [0, 0, 1],
  sylvara: [0, 1],
};

function shuffle<T>(a: T[], r: () => number): T[] {
  const b = [...a];
  for (let i = b.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [b[i], b[j]] = [b[j], b[i]];
  }
  return b;
}

export function randomLineup(r: () => number = Math.random): Placement[] {
  const heroes = shuffle(HERO_IDS, r).slice(0, 3);
  const used = new Set<string>();
  return heroes.map((hero) => {
    const rows = PREF_ROW[hero];
    for (let tries = 0; tries < 30; tries++) {
      const row = rows[Math.floor(r() * rows.length)];
      const col = hero === 'nyx' && row === 2 ? (r() < 0.5 ? 0 : COLS - 1) : Math.floor(r() * COLS);
      const k = `${col},${row}`;
      if (!used.has(k)) {
        used.add(k);
        return { hero, col, row };
      }
    }
    for (let row = 0; row < 3; row++)
      for (let col = 0; col < COLS; col++)
        if (!used.has(`${col},${row}`)) {
          used.add(`${col},${row}`);
          return { hero, col, row };
        }
    return { hero, col: 0, row: 0 };
  });
}

export function aiLineup(playerLast: Placement[] | null, round: number, difficulty = 1): Placement[] {
  const r = Math.random;
  const candidates = Array.from({ length: 4 + difficulty * 4 }, () => randomLineup(r));
  const opponents = playerLast ? [playerLast] : [randomLineup(r), randomLineup(r)];
  let best = candidates[0];
  let bestScore = -Infinity;
  for (const c of candidates) {
    let score = 0;
    for (const o of opponents) {
      for (let s = 0; s < 2; s++) {
        const b = new Battle([o, c], (round * 7919 + s * 104729 + Math.floor(r() * 1e6)) >>> 0);
        const w = b.runToEnd();
        score += w === 1 ? 1 : w === -1 ? 0.3 : 0;
        // prefer decisive wins
        score += b.units.filter((u) => u.team === 1).reduce((a, u) => a + u.hp / u.maxHp, 0) * 0.15;
      }
    }
    score += r() * 0.4; // a little unpredictability
    if (score > bestScore) {
      bestScore = score;
      best = c;
    }
  }
  return best;
}
