/**
 * DOM overlay for health bars, surge bars and floating combat text.
 * Cheap: 6 bars and a pooled set of numbers positioned with transforms.
 */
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
}

export class Overhead {
  root: HTMLDivElement;
  private bars = new Map<number, { el: HTMLDivElement; hp: HTMLDivElement; lag: HTMLDivElement; sh: HTMLDivElement; su: HTMLDivElement; lagV: number; ticks: HTMLDivElement; lastMax: number; x: number; y: number; ly: number; off: number; vis: boolean }>();
  private pool: HTMLDivElement[] = [];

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
      el.innerHTML = '<i class="gem"></i><div class="hp-bg"><div class="hp-lag"></div><div class="hp-fill"></div><div class="hp-shield"></div><div class="hp-ticks"></div></div><div class="su-bg"><div class="su-fill"></div></div>';
      this.root.appendChild(el);
      b = {
        el,
        hp: el.querySelector('.hp-fill') as HTMLDivElement,
        lag: el.querySelector('.hp-lag') as HTMLDivElement,
        sh: el.querySelector('.hp-shield') as HTMLDivElement,
        su: el.querySelector('.su-fill') as HTMLDivElement,
        ticks: el.querySelector('.hp-ticks') as HTMLDivElement,
        lagV: 1,
        lastMax: 0,
        x: 0,
        y: 0,
        ly: s.y,
        off: 0,
        vis: false,
      };
      this.bars.set(uid, b);
    }
    b.el.style.display = s.visible ? '' : 'none';
    if (!s.visible) return;
    const total = Math.max(s.maxHp, s.hp + s.shield);
    const hpF = Math.max(0, s.hp / total);
    const shF = s.shield / total;
    b.lagV = Math.max(hpF, b.lagV - 0.012);
    b.hp.style.transform = `scaleX(${hpF})`;
    b.lag.style.transform = `scaleX(${b.lagV})`;
    b.sh.style.left = `${hpF * 100}%`;
    b.sh.style.width = `${shF * 100}%`;
    b.su.style.transform = `scaleX(${Math.min(1, s.surge / s.surgeMax)})`;
    b.su.classList.toggle('full', s.surge >= s.surgeMax);
    if (b.lastMax !== total) {
      b.lastMax = total;
      // a tick mark every 250 health, like a proper MOBA bar
      const n = Math.floor(total / 250);
      let html = '';
      for (let i = 1; i <= n; i++) if ((i * 250) / total < 0.999) html += `<i style="left:${((i * 250) / total) * 100}%"${i % 4 === 0 ? ' class="big"' : ''}></i>`;
      b.ticks.innerHTML = html;
    }
    b.el.classList.toggle('stunned', s.stunned);
    b.x = s.x;
    b.y = s.y;
    b.vis = true;
  }

  /** Places this frame's bars, nudging overlapping ones apart vertically. */
  flush() {
    const list = [...this.bars.values()].filter((b) => b.vis);
    list.sort((a, b) => b.y - a.y);
    const W = 70;
    const H = 17;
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
      a.el.style.transform = `translate3d(${a.x}px, ${a.ly}px, 0)`;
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
    el.textContent = txt;
    const dx = (Math.random() - 0.5) * 10;
    el.style.left = `${x + dx}px`;
    el.style.top = `${y}px`;
    this.root.appendChild(el);
    el.style.animation = 'none';
    void el.offsetWidth;
    el.style.animation = '';
    setTimeout(() => {
      el.remove();
      if (this.pool.length < 40) this.pool.push(el);
    }, 1000);
  }
}
