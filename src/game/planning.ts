/**
 * Placement phase on the 3D board: drag heroes from the roster onto your
 * half of the hex grid, drag them around, drag them off to bench them.
 */
import { buzz } from '../ui/haptics';
import * as THREE from 'three';
import { COLS, HEX_SIZE, TEAM_ROWS, hexToWorld, localToBoard } from '../sim/board';
import type { HeroId, Placement, Team } from '../sim/types';
import type { Arena } from '../render/arena';
import type { Engine } from '../render/engine';
import { HeroView } from '../render/heroView';
import { FRAME, type VFX } from '../render/vfx';
import { sfx } from '../audio';

const PREF_ROW: Record<HeroId, number> = { torvak: 2, nyx: 2, cinderra: 0, lyra: 0, sylvara: 0 };

interface Slot {
  hero: HeroId;
  col: number;
  row: number;
  view: HeroView;
}

export class Planner {
  slots: Slot[] = [];
  private ray = new THREE.Raycaster();
  private plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -0.2);
  private ghost: HeroView | null = null;
  private ghostHero: HeroId | null = null;
  private hoverCell: { col: number; row: number } | null = null;
  onChange?: () => void;
  locked = false;

  constructor(
    private engine: Engine,
    private arena: Arena,
    private vfx: VFX,
    public team: Team,
  ) {
    this.refreshGlow();
  }

  worldOf(col: number, row: number) {
    const c = localToBoard(this.team, col, row);
    const w = hexToWorld(c.col, c.row);
    return new THREE.Vector3(w.x, 0.2, w.z);
  }

  groundAt(x: number, y: number): THREE.Vector3 | null {
    const ndc = new THREE.Vector2((x / window.innerWidth) * 2 - 1, -(y / window.innerHeight) * 2 + 1);
    this.ray.setFromCamera(ndc, this.engine.camera);
    const p = new THREE.Vector3();
    return this.ray.ray.intersectPlane(this.plane, p) ? p : null;
  }

  /** Nearest own cell to a screen point (null if outside your half). */
  cellAt(x: number, y: number): { col: number; row: number } | null {
    const g = this.groundAt(x, y);
    if (!g) return null;
    let best: { col: number; row: number } | null = null;
    let bd = HEX_SIZE * 1.05;
    for (let row = 0; row < TEAM_ROWS; row++)
      for (let col = 0; col < COLS; col++) {
        const w = this.worldOf(col, row);
        const d = Math.hypot(w.x - g.x, w.z - g.z);
        if (d < bd) {
          bd = d;
          best = { col, row };
        }
      }
    return best;
  }

  heroAt(x: number, y: number): HeroId | null {
    const g = this.groundAt(x, y);
    if (!g) return null;
    // also test a bit higher up the body: fingers tend to land on the hero, not its feet
    const g2 = this.groundAtHeight(x, y, 1.0);
    let best: Slot | null = null;
    let bd = 0.95;
    for (const s of this.slots) {
      const w = s.view.group.position;
      const d = Math.min(Math.hypot(w.x - g.x, w.z - g.z), g2 ? Math.hypot(w.x - g2.x, w.z - g2.z) : 9);
      if (d < bd) {
        bd = d;
        best = s;
      }
    }
    return best?.hero ?? null;
  }

  private groundAtHeight(x: number, y: number, h: number) {
    const ndc = new THREE.Vector2((x / window.innerWidth) * 2 - 1, -(y / window.innerHeight) * 2 + 1);
    this.ray.setFromCamera(ndc, this.engine.camera);
    const p = new THREE.Vector3();
    return this.ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -h), p) ? p : null;
  }

  has(hero: HeroId) {
    return this.slots.some((s) => s.hero === hero);
  }

  place(hero: HeroId, col: number, row: number, fx = true) {
    if (this.locked) return;
    const existing = this.slots.find((s) => s.hero === hero);
    const occupant = this.slots.find((s) => s.col === col && s.row === row && s.hero !== hero);
    if (occupant) {
      if (existing) {
        // swap
        occupant.col = existing.col;
        occupant.row = existing.row;
        occupant.view.group.position.copy(this.worldOf(occupant.col, occupant.row));
      } else this.remove(occupant.hero, false);
    }
    if (!existing && this.slots.length >= 3) return;
    let slot = existing;
    if (!slot) {
      const view = new HeroView(hero, 0);
      view.faceAngle(this.team === 0 ? 0 : Math.PI);
      this.engine.scene.add(view.group);
      if (fx) view.land();
      slot = { hero, col, row, view };
      this.slots.push(slot);
    }
    slot.col = col;
    slot.row = row;
    const w = this.worldOf(col, row);
    slot.view.group.position.copy(w);
    if (fx) {
      this.vfx.ring(w, '#7cc8ff', 0.9, 0.35, 0.3);
      this.vfx.emit({ pos: w.clone().setY(0.3), spread: 0.5, spreadY: 0.05, up: 1.2, life: [0.3, 0.6], size: [0.25, 0.6], color: '#d9cbb8', alpha: [0.5, 0], frame: FRAME.smoke, additive: false }, 6);
      sfx.play('place');
      buzz(12);
    }
    this.refreshGlow();
    this.onChange?.();
  }

  remove(hero: HeroId, notify = true) {
    if (this.locked) return;
    const i = this.slots.findIndex((s) => s.hero === hero);
    if (i < 0) return;
    const s = this.slots[i];
    this.vfx.emit({ pos: s.view.group.position.clone().setY(0.8), spread: 0.4, up: 1, life: [0.3, 0.6], size: [0.1, 0.02], color: '#ffffff', color1: '#7cc8ff', frame: FRAME.star }, 10);
    s.view.dispose();
    this.slots.splice(i, 1);
    this.refreshGlow();
    if (notify) this.onChange?.();
  }

  /** Tap-to-place: picks a free cell that suits the hero's role. */
  autoPlace(hero: HeroId) {
    if (this.has(hero) || this.slots.length >= 3) return;
    const pref = PREF_ROW[hero];
    const rows = [pref, 1, pref === 2 ? 0 : 2];
    const colOrder = [2, 1, 3, 0, 4];
    for (const row of rows)
      for (const col of colOrder)
        if (!this.slots.some((s) => s.col === col && s.row === row)) {
          this.place(hero, col, row);
          return;
        }
  }

  /** Ghost hero following the finger while dragging. */
  drag(hero: HeroId | null, x = 0, y = 0) {
    if (!hero) {
      this.ghost?.dispose();
      this.ghost = null;
      this.ghostHero = null;
      this.hoverCell = null;
      this.refreshGlow();
      return;
    }
    if (this.ghostHero !== hero) {
      this.ghost?.dispose();
      const placed = this.slots.find((s) => s.hero === hero);
      if (placed) placed.view.group.visible = false;
      this.ghost = new HeroView(hero, 0);
      this.ghost.faceAngle(this.team === 0 ? 0 : Math.PI);
      this.ghost.setHover(1);
      this.ghostHero = hero;
      this.engine.scene.add(this.ghost.group);
      sfx.play('pick');
    }
    const g = this.groundAt(x, y);
    this.hoverCell = this.cellAt(x, y);
    if (this.hoverCell) this.ghost!.group.position.copy(this.worldOf(this.hoverCell.col, this.hoverCell.row));
    else if (g) this.ghost!.group.position.copy(g);
    this.refreshGlow();
  }

  /** Finish a drag. Returns true if the hero was placed. */
  drop(hero: HeroId, x: number, y: number): boolean {
    const cell = this.cellAt(x, y);
    const placed = this.slots.find((s) => s.hero === hero);
    this.drag(null);
    if (placed) placed.view.group.visible = true;
    if (cell) {
      this.place(hero, cell.col, cell.row);
      return true;
    }
    if (placed) this.remove(hero);
    return false;
  }

  lineup(): Placement[] {
    return this.slots.map((s) => ({ hero: s.hero, col: s.col, row: s.row }));
  }

  setLineup(p: Placement[]) {
    for (const s of [...this.slots]) this.remove(s.hero, false);
    for (const x of p) this.place(x.hero, x.col, x.row, false);
    this.onChange?.();
  }

  refreshGlow() {
    this.arena.clearGlow();
    if (this.locked) return;
    for (let row = 0; row < TEAM_ROWS; row++)
      for (let col = 0; col < COLS; col++) {
        const c = localToBoard(this.team, col, row);
        const occupied = this.slots.some((s) => s.col === col && s.row === row && s.view.group.visible);
        const hover = this.hoverCell && this.hoverCell.col === col && this.hoverCell.row === row;
        this.arena.setCellGlow(c.col, c.row, hover ? 1 : occupied ? 0.55 : this.ghost ? 0.35 : 0.18, hover ? new THREE.Color('#9fe0ff') : undefined);
      }
  }

  private fidgetT = 3 + Math.random() * 2;
  update(dt: number) {
    for (const s of this.slots) s.view.update(dt);
    this.ghost?.update(dt);
    // placed heroes show off now and then while the player plans
    this.fidgetT -= dt;
    if (this.fidgetT <= 0) {
      this.fidgetT = 3.5 + Math.random() * 3;
      const idle = this.slots.filter((s) => !s.view.acting);
      if (idle.length && !this.ghost) idle[Math.floor(Math.random() * idle.length)].view.playOnce('Flourish');
    }
  }

  /** Hand the heroes over to the battle (views are recreated there). */
  dispose() {
    for (const s of this.slots) s.view.dispose();
    this.slots = [];
    this.ghost?.dispose();
    this.ghost = null;
    this.arena.clearGlow();
  }
}
