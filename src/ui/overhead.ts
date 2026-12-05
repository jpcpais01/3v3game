/**
 * DOM overlay for unit plates (health, shield, surge), skill chips and floating combat text.
 * Everything is positioned with transforms and updated without layout reads, so 20+ plates
 * stay cheap on mid-range phones.
 */
import { ICON } from './icons';

export interface BarState {
  hp: number;
  maxHp: number;
  shield: number;
  surge: number;
  surgeMax: number;
  ally: boolean;
  visible: boolean;
  x: number;
  y: number;
  stunned: boolean;
  /** Role icon shown in the badge (Vanguard, Arcanist…). */
  role?: string;
  /** Star tier for the fusion format (1–3). */
  tier?: number;
}

interface Plate {
  el: HTMLDivElement;
  hp: HTMLDivElement;
  lag: HTMLDivElement;
  sh: HTMLDivElement;
  su: HTMLDivElement;
  flash: HTMLDivElement;
  ticks: HTMLDivElement;
  chip: HTMLDivElement;
  lagV: number;
  hpF: number;
  lagHold: number;
  lastHp: number;
  flashV: number;
  lastMax: number;
  low: boolean;
  full: boolean;
  stun: boolean;
  x: number;
  y: number;
  ly: number;
  off: number;
  vis: boolean;
  chipT: number;
}

export class Overhead {
  root: HTMLDivElement;
  private bars = new Map<number, Plate>();
  private pool: HTMLDivElement[] = [];
  private lastT = performance.now();

  constructor(parent: HTMLElement) {
    this.root = document.createElement('div');
    this.root.className = 'overhead';
    parent.appendChild(this.root);
  }

  bar(uid: number, s: BarState) {
    let b = this.bars.get(uid);
    if (!b) {
      const el = document.createElement('div');
      el.className = 'hpbar ' + (s.ally ? 'ally' : 'enemy');
      const icon = s.role && s.role in ICON ? ICON[s.role as keyof typeof ICON] : '';
      const stars = (s.tier ?? 1) > 1 ? '<i></i>'.repeat(Math.min(3, s.tier!)) : '';
      el.innerHTML =
        `<div class="hp-chip"></div>` +
        `<div class="hp-badge"><span>${icon}</span></div>` +
        `<div class="hp-body"><div class="hp-bg"><div class="hp-lag"></div><div class="hp-fill"></div><div class="hp-shield"></div><div class="hp-flash"></div><div class="hp-ticks"></div></div>` +
        `<div class="su-bg"><div class="su-fill"></div></div></div>` +
        `<div class="hp-stars">${stars}</div>`;
      this.root.appendChild(el);
      b = {
        el,
        hp: el.querySelector('.hp-fill') as HTMLDivElement,
        lag: el.querySelector('.hp-lag') as HTMLDivElement,
        sh: el.querySelector('.hp-shield') as HTMLDivElement,
        su: el.querySelector('.su-fill') as HTMLDivElement,
        flash: el.querySelector('.hp-flash') as HTMLDivElement,
        ticks: el.querySelector('.hp-ticks') as HTMLDivElement,
        chip: el.querySelector('.hp-chip') as HTMLDivElement,
        lagV: 1,
        hpF: 1,
        lagHold: 0,
        lastHp: -1,
        flashV: 0,
        lastMax: 0,
        low: false,
        full: false,
        stun: false,
        x: 0,
        y: 0,
        ly: s.y,
        off: 0,
        vis: false,
        chipT: 0,
      };
      this.bars.set(uid, b);
    }
    b.el.style.display = s.visible ? '' : 'none';
    if (!s.visible) return;
    const total = Math.max(s.maxHp, s.hp + s.shield);
    const hpF = Math.max(0, s.hp / total);
    const shF = s.shield / total;
    // damage: flash the bar and hold the lag chunk a moment before it drains
    if (b.lastHp >= 0 && s.hp < b.lastHp - 0.5) {
      b.flashV = Math.min(1, b.flashV + 0.35 + (b.lastHp - s.hp) / s.maxHp);
      b.lagHold = 0.28;
    }
    b.lastHp = s.hp;
    b.hp.style.transform = `scaleX(${hpF})`;
    b.sh.style.transform = `translateX(${hpF * 100}%) scaleX(${shF})`;
    b.su.style.transform = `scaleX(${Math.min(1, s.surge / s.surgeMax)})`;
    const full = s.surge >= s.surgeMax;
    if (full !== b.full) b.el.classList.toggle('full', (b.full = full));
    const low = hpF < 0.3;
    if (low !== b.low) b.el.classList.toggle('low', (b.low = low));
    if (s.stunned !== b.stun) b.el.classList.toggle('stunned', (b.stun = s.stunned));
    if (b.lastMax !== total) {
      b.lastMax = total;
      // a tick every 250 health, a heavier one every 1000, like a proper MOBA bar
      const n = Math.floor(total / 250);
      let html = '';
      for (let i = 1; i <= n; i++) if ((i * 250) / total < 0.999) html += `<i style="left:${((i * 250) / total) * 100}%"${i % 4 === 0 ? ' class="big"' : ''}></i>`;
      b.ticks.innerHTML = html;
    }
    b.lagV = Math.max(hpF, b.lagV);
    b.hpF = hpF;
    b.x = s.x;
    b.y = s.y;
    b.vis = true;
  }

  /** A skill name that pops above a unit's plate. */
  chip(uid: number, text: string, kind: 'ability' | 'special' = 'ability') {
    const b = this.bars.get(uid);
    if (!b) return;
    b.chip.className = `hp-chip ${kind}`;
    b.chip.textContent = text;
    b.chip.style.animation = 'none';
    void b.chip.offsetWidth;
    b.chip.style.animation = '';
    b.chipT = 1.4;
  }

  /** Places this frame's plates, nudging overlapping ones apart vertically. */
  flush() {
    const now = performance.now();
    const dt = Math.min(0.1, (now - this.lastT) / 1000);
    this.lastT = now;
    const list = [...this.bars.values()].filter((b) => b.vis);
    list.sort((a, b) => b.y - a.y);
    const W = 66;
    const H = 19;
    for (let i = 0; i < list.length; i++) {
      const a = list[i];
      let y = a.y;
      for (let j = 0; j < i; j++) {
        const o = list[j];
        const oy = o.y + o.off;
        if (Math.abs(o.x - a.x) < W && y > oy - H && y < oy + H) y = oy - H;
      }
      a.off += (y - a.y - a.off) * 0.3;
      a.ly = a.y + a.off;
      a.el.style.transform = `translate3d(${a.x.toFixed(1)}px, ${a.ly.toFixed(1)}px, 0)`;
      // lag chunk: hold, then drain smoothly
      const hpF = a.hpF;
      if (a.lagHold > 0) a.lagHold -= dt;
      else a.lagV = Math.max(hpF, a.lagV - dt * 0.9);
      a.lag.style.transform = `scaleX(${a.lagV})`;
      if (a.flashV > 0.01) {
        a.flashV = Math.max(0, a.flashV - dt * 5);
        a.flash.style.opacity = a.flashV.toFixed(2);
      } else if (a.flashV !== 0) {
        a.flashV = 0;
        a.flash.style.opacity = '0';
      }
      a.vis = false;
    }
  }

  removeBar(uid: number) {
    const b = this.bars.get(uid);
    if (b) {
      b.el.remove();
      this.bars.delete(uid);
    }
  }

  clear() {
    for (const uid of [...this.bars.keys()]) this.removeBar(uid);
  }

  /** Floating combat text. kind: phys | magic | true | heal | shield | crit | info */
  text(x: number, y: number, txt: string, kind: string, big = false) {
    const el = this.pool.pop() ?? document.createElement('div');
    el.className = `ftext ${kind}${big ? ' big' : ''}`;
    el.textContent = txt.replace('!', '');
    const dx = (Math.random() - 0.5) * 18;
    el.style.left = `${x + dx}px`;
    el.style.top = `${y}px`;
    el.style.setProperty('--dx', `${(Math.random() - 0.5) * 26}px`);
    this.root.appendChild(el);
    el.style.animation = 'none';
    void el.offsetWidth;
    el.style.animation = '';
    setTimeout(() => {
      el.remove();
      if (this.pool.length < 40) this.pool.push(el);
    }, kind === 'crit' ? 1150 : 1000);
  }
}
