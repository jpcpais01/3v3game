/**
 * Game orchestration: menu → (lobby) → plan → battle → result → … → match end.
 * First to 3 round wins. Online rounds use deterministic seeds derived from
 * the room code, so both phones simulate the identical battle.
 */
import { buzz, hapticsOn, setHaptics } from '../ui/haptics';
import * as THREE from 'three';
import { Engine } from '../render/engine';
import { Arena } from '../render/arena';
import { VFX } from '../render/vfx';
import { Ambient } from '../render/ambient';
import { G } from '../render/shared';
import { loadManifest } from '../render/assets';
import { prepareHeroes, HeroView } from '../render/heroView';
import { renderPortraits } from '../render/portraits';
import { BattleView } from '../render/battleView';
import { Overhead } from '../ui/overhead';
import { Planner } from './planning';
import { aiLineup, randomLineup } from './ai';

/** Battle camera distance (and height) relative to the fight-following framing João tuned on 2026-12-05. */
const BATTLE_CAM = Number(new URLSearchParams(location.search).get('bcam')) || 1.7;
import { Net, newRoomCode, type NetMsg } from './net';
import { HERO_IDS, HEROES } from '../sim/heroes';
import { hashString } from '../sim/rng';
import type { HeroId, Placement, Team } from '../sim/types';
import { sfx } from '../audio';
import type { Unit } from '../sim/battle';
import { ICON } from '../ui/icons';
import { countUp, crestSVG, motes } from '../ui/hudParts';

const SHEEN = '<span class="sheen"></span>';

const WIN_ROUNDS = 3;
const PLAN_SECONDS = 40;
const VERSION = 'alpha 0.2';
const RING_LEN = 2 * Math.PI * 30;

type Phase = 'loading' | 'menu' | 'lobby' | 'plan' | 'battle' | 'result' | 'end';

interface Match {
  mode: 'ai' | 'online';
  myTeam: Team;
  round: number;
  matchNo: number;
  score: [number, number]; // [me, opponent]
  myName: string;
  oppName: string;
  lastMine: Placement[] | null;
  lastOpp: Placement[] | null;
  oppLocks: Map<number, Placement[]>;
  rematchVotes: Set<string>;
  net?: Net;
  room?: string;
}

const STAT_LABELS: [keyof (typeof HEROES)['torvak']['stats'], string, (v: number) => string][] = [
  ['health', 'Health', (v) => String(v)],
  ['might', 'Might', (v) => String(v)],
  ['arcana', 'Arcana', (v) => String(v)],
  ['guard', 'Guard', (v) => String(v)],
  ['ward', 'Ward', (v) => String(v)],
  ['tempo', 'Tempo', (v) => v.toFixed(2)],
  ['reach', 'Reach', (v) => v.toFixed(1)],
  ['stride', 'Stride', (v) => v.toFixed(1)],
  ['haste', 'Haste', (v) => String(v)],
  ['precision', 'Precision', (v) => `${Math.round(v * 100)}%`],
];

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export class Game {
  engine: Engine;
  arena: Arena;
  vfx: VFX;
  ambient: Ambient;
  overhead: Overhead;
  ui: HTMLElement;
  portraits = {} as Record<HeroId, string>;
  phase: Phase = 'loading';
  planner: Planner | null = null;
  battle: BattleView | null = null;
  match: Match | null = null;
  private layer: HTMLDivElement;
  private hud: HTMLDivElement;
  private showcase: HeroView[] = [];
  private planDeadline = 0;
  private timerEl: HTMLElement | null = null;
  private waitingForOpp = false;
  private installPrompt: (Event & { prompt: () => Promise<void> }) | null = null;
  private fpsEl: HTMLDivElement | null = null;
  private resultTimer = 0;

  constructor() {
    this.ui = document.getElementById('ui')!;
    this.engine = new Engine(document.getElementById('game') as HTMLCanvasElement);
    this.arena = new Arena(this.engine);
    this.vfx = new VFX(this.engine);
    this.ambient = new Ambient(this.arena, this.vfx);
    this.overhead = new Overhead(this.ui);
    this.hud = document.createElement('div');
    this.hud.className = 'hud passthrough';
    this.ui.appendChild(this.hud);
    this.layer = document.createElement('div');
    this.ui.appendChild(this.layer);
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      this.installPrompt = e as Event & { prompt: () => Promise<void> };
    });
    document.addEventListener('pointerdown', () => sfx.unlock(), { capture: true });
  }

  async boot() {
    const loading = document.createElement('div');
    loading.className = 'loading';
    loading.innerHTML = `<h1 class="logo"><span class="l1">Heroes</span><span class="l2">Arena</span></h1><div class="bar"><i></i></div><div class="tip">Summoning heroes</div>`;
    this.ui.appendChild(loading);
    const bar = loading.querySelector('.bar i') as HTMLElement;
    const step = (p: number) => (bar.style.width = `${p}%`);
    step(10);
    const manifest = await loadManifest();
    step(25);
    await this.arena.build(manifest.map);
    step(55);
    await prepareHeroes(this.engine.renderer, manifest);
    step(80);
    this.portraits = renderPortraits(this.engine.renderer, this.engine.scene.environment);
    step(100);
    this.engine.onFrame((dt, t) => this.frame(dt, t));
    this.engine.start();
    // let a few frames compile shaders (and the UI fonts arrive) behind the loading screen
    await Promise.all([
      new Promise((r) => setTimeout(r, 350)),
      Promise.race([Promise.all(['900 20px Cinzel', '700 16px Barlow', '700 16px "Barlow Condensed"'].map((f) => document.fonts.load(f))), new Promise((r) => setTimeout(r, 2000))]),
    ]);
    loading.classList.add('done');
    setTimeout(() => loading.remove(), 700);
    const params = new URLSearchParams(location.search);
    const room = params.get('room');
    if (room) {
      history.replaceState(null, '', location.pathname);
      this.joinOnline(room.toUpperCase());
    } else this.showMenu();
    (window as unknown as { __ready: boolean }).__ready = true;
    (window as unknown as { game: Game }).game = this;
  }

  private frame(dt: number, t: number) {
    G.uTime.value = t;
    this.arena.update(dt, t);
    this.ambient.update(dt);
    this.planner?.update(dt);
    this.battle?.update(dt);
    if (this.battle && this.phase === 'battle') this.followAction(dt);
    for (const v of this.showcase) {
      v.lookTarget = this.engine.camera.position;
      v.update(dt);
    }
    // the line-up shows off now and then
    if (this.showcase.length) {
      this.flourishT -= dt;
      if (this.flourishT <= 0) {
        this.flourishT = 2.8 + Math.random() * 2.5;
        const v = this.showcase[Math.floor(Math.random() * this.showcase.length)];
        if (!v.acting) v.playOnce(Math.random() < 0.6 ? 'Flourish' : Math.random() < 0.5 ? 'Attack' : 'Cast');
      }
    }
    this.vfx.update(dt);
    if (this.phase === 'plan' && this.timerEl && this.planDeadline) {
      const left = Math.max(0, Math.ceil((this.planDeadline - performance.now()) / 1000));
      this.timerEl.textContent = `${left}s`;
      this.timerEl.classList.toggle('low', left <= 8);
      const crest = this.timerEl.closest('.crest');
      const fg = crest?.querySelector<SVGCircleElement>('.fg');
      if (fg) fg.style.strokeDashoffset = String(RING_LEN * (1 - Math.max(0, (this.planDeadline - performance.now()) / (PLAN_SECONDS * 1000))));
      crest?.classList.toggle('low', left <= 8);
      if (left <= 0 && !this.waitingForOpp) this.lockIn(true);
    }
    if (this.phase === 'battle' || this.phase === 'result') this.updateRoster();
    if (this.fpsEl && Math.random() < 0.1) this.fpsEl.textContent = `${this.engine.fps.toFixed(0)} fps · ${this.engine.currentPixelRatio.toFixed(2)}x · ${this.vfx.particleCount}p · ${this.engine.quality.tier}`;
  }

  // ─────────────────────────────── menu ───────────────────────────────

  private clearLayer() {
    this.layer.innerHTML = '';
    this.hud.innerHTML = '';
  }

  private setShowcase(on: boolean) {
    for (const v of this.showcase) v.dispose();
    this.showcase = [];
    this.engine.orbit = on;
    if (!on) return;
    this.engine.setYaw(0);
    // framed for Torvak's full height (he towers over the rest) so the title stays clear
    this.engine.setShot(10, new THREE.Vector3(0, 1.62, 1.2));
    this.engine.setZoom(0.7);
    // V formation facing the camera, favourite hero in front
    const fav = (localStorage.getItem('3v3.fav') as HeroId) || 'torvak';
    const order = [...HERO_IDS].sort((a, b) => (a === fav ? -1 : b === fav ? 1 : 0));
    const slots = [0, -1, 1, -2, 2];
    order.forEach((id, i) => {
      const v = new HeroView(id, -1);
      const k = slots[i];
      v.group.position.set(k * 1.25, 0.2, 2.2 - Math.abs(k) * 0.95);
      v.faceAngle(-k * 0.16);
      v.setRingVisible(false);
      this.engine.scene.add(v.group);
      this.showcase.push(v);
    });
  }

  showMenu() {
    this.cleanupMatch();
    this.phase = 'menu';
    sfx.setMusicTrack('menu');
    this.setShowcase(true);
    this.engine.setYaw(0);
    this.arena.setPerspective(0);

    this.clearLayer();
    const name = localStorage.getItem('3v3.name') || `Hero${Math.floor(1000 + Math.random() * 9000)}`;
    const fav = (localStorage.getItem('3v3.fav') as HeroId) || 'torvak';
    const s = document.createElement('div');
    s.className = 'screen veil menu-screen';
    s.innerHTML = `
      <div class="player-bar">
        <div class="plate">
          <div class="avatar" style="--c:${HEROES[fav].color}"><img src="${this.portraits[fav]}" alt="" /></div>
          <label class="nm"><small>Commander</small><input maxlength="14" value="${esc(name)}" aria-label="Your name" /></label>
          ${ICON.edit}
        </div>
        <span class="spacer"></span>
        ${this.installPrompt ? `<button class="icon-btn" data-a="install" title="Install">${ICON.download}</button>` : ''}
        <button class="icon-btn" data-a="settings" title="Settings">${ICON.gear}</button>
      </div>
      <div class="title-block">
        <h1 class="logo"><span class="l1">Heroes</span><span class="l2">Arena</span></h1>
        <div class="tagline ornament"><span>Place · Battle · Conquer</span></div>
      </div>
      <div class="menu">
        <button class="btn hero-btn" data-a="ai">${SHEEN}${ICON.swords}<span class="stack">Battle<small>vs AI</small></span></button>
        <div class="row">
          <button class="btn secondary" data-a="create">${ICON.plus}Create room</button>
          <button class="btn secondary" data-a="join">${ICON.enter}Join room</button>
        </div>
        <div class="dock">
          <button data-a="heroes"><span class="i">${ICON.book}</span>Heroes</button>
          <button data-a="settings"><span class="i">${ICON.gear}</span>Settings</button>
        </div>
      </div>
      <div class="version">Heroes Arena · ${VERSION}</div>`;
    const input = s.querySelector('input')!;
    input.addEventListener('change', () => localStorage.setItem('3v3.name', input.value.trim() || name));
    localStorage.setItem('3v3.name', name);
    s.addEventListener('click', (e) => {
      const a = (e.target as HTMLElement).closest('[data-a]')?.getAttribute('data-a');
      if (!a) return;
      sfx.unlock();
      sfx.play('click');
      localStorage.setItem('3v3.name', input.value.trim() || name);
      if (a === 'ai') this.wipe(() => this.startAI());
      if (a === 'create') this.joinOnline(newRoomCode(), true);
      if (a === 'join') this.showJoin();
      if (a === 'heroes') this.showCodex();
      if (a === 'settings') this.showSettings();
      if (a === 'install') this.installPrompt?.prompt();
    });
    this.layer.appendChild(s);
  }

  private get myName() {
    let n = localStorage.getItem('3v3.name');
    if (!n) {
      n = `Hero${1000 + Math.floor(Math.random() * 9000)}`;
      localStorage.setItem('3v3.name', n);
    }
    return n.slice(0, 14);
  }

  private showJoin() {
    this.clearLayer();
    const s = document.createElement('div');
    s.className = 'screen dim';
    s.innerHTML = `<div class="panel frame">
        <div class="eyebrow" style="text-align:center">Online duel</div>
        <h2>Join a room</h2>
        <div class="ornament"><i></i></div>
        <p>Enter the code your friend sees on their screen.</p>
        <input class="code-input" maxlength="5" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="•••••" />
        <div class="row"><button class="btn ghost" data-a="back">Back</button><button class="btn" data-a="go">${SHEEN}Join</button></div>
      </div>`;
    const input = s.querySelector('input')!;
    setTimeout(() => input.focus(), 50);
    const go = () => {
      const code = input.value.trim().toUpperCase();
      if (code.length >= 4) this.joinOnline(code);
    };
    input.addEventListener('keydown', (e) => e.key === 'Enter' && go());
    s.addEventListener('click', (e) => {
      const a = (e.target as HTMLElement).closest('[data-a]')?.getAttribute('data-a');
      if (a === 'back') this.showMenu();
      if (a === 'go') go();
    });
    this.layer.appendChild(s);
  }

  private showSettings() {
    this.clearLayer();
    const s = document.createElement('div');
    s.className = 'screen dim';
    const tier = this.engine.quality.tier;
    const seg = (v: string, label: string) => `<button data-tier="${v}" class="${tier === v ? 'on' : ''}">${label}</button>`;
    s.innerHTML = `<div class="panel frame settings">
        <h2>Settings</h2>
        <div class="ornament"><i></i></div>
        <div class="group">
          <div class="lbl">Graphics</div>
          <div class="seg">${seg('low', 'Low')}${seg('medium', 'Medium')}${seg('high', 'High')}</div>
          <div class="note">Picked automatically for your device. Resolution also adapts on the fly to keep the game smooth.</div>
        </div>
        <div class="toggle-row"><span>${ICON.sound}Sound</span><button class="switch ${sfx.muted ? '' : 'on'}" data-k="sound" aria-label="Sound"></button></div>
        <div class="toggle-row"><span>${ICON.sound}Music</span><button class="switch ${sfx.musicOff ? '' : 'on'}" data-k="music" aria-label="Music"></button></div>
        <div class="toggle-row"><span>${ICON.bolt}Vibration</span><button class="switch ${hapticsOn() ? 'on' : ''}" data-k="haptics" aria-label="Vibration"></button></div>
        <div class="toggle-row" style="margin-bottom:18px"><span>${ICON.bolt}Show FPS</span><button class="switch ${this.fpsEl ? 'on' : ''}" data-k="fps" aria-label="Show FPS"></button></div>
        <button class="btn wide" data-a="back">${SHEEN}Done</button>
      </div>`;
    s.addEventListener('click', (e) => {
      const t = e.target as HTMLElement;
      const tb = t.closest<HTMLElement>('[data-tier]');
      if (tb) {
        this.engine.setTier(tb.dataset.tier as 'low');
        s.querySelectorAll('[data-tier]').forEach((x) => x.classList.toggle('on', x === tb));
        sfx.play('click');
      }
      const sw = t.closest<HTMLElement>('[data-k]');
      if (sw) {
        const on = !sw.classList.contains('on');
        sw.classList.toggle('on', on);
        if (sw.dataset.k === 'sound') sfx.setMuted(!on);
        if (sw.dataset.k === 'music') sfx.setMusic(on);
        if (sw.dataset.k === 'fps') this.toggleFps(on);
        if (sw.dataset.k === 'haptics') {
          setHaptics(on);
          buzz(15);
        }
        sfx.play('click');
      }
    });
    s.addEventListener('click', (e) => {
      if ((e.target as HTMLElement).closest('[data-a="back"]')) this.showMenu();
    });
    this.layer.appendChild(s);
  }

  private toggleFps(on: boolean) {
    if (on && !this.fpsEl) {
      this.fpsEl = document.createElement('div');
      this.fpsEl.className = 'fps';
      this.ui.appendChild(this.fpsEl);
    } else if (!on && this.fpsEl) {
      this.fpsEl.remove();
      this.fpsEl = null;
    }
  }

  /** Hero inspector: the camera flies to the hero in the line-up, details below. */
  private showCodex(start?: HeroId) {
    this.clearLayer();
    if (!this.showcase.length) this.setShowcase(true);
    const ids = this.showcase.map((v) => v.id);
    let idx = Math.max(0, ids.indexOf(start ?? ((localStorage.getItem('3v3.fav') as HeroId) || ids[0])));
    const s = document.createElement('div');
    s.className = 'inspect';
    this.layer.appendChild(s);
    const render = (dir = 0) => {
      const id = ids[idx];
      const h = HEROES[id];
      localStorage.setItem('3v3.fav', id);
      this.showcase.forEach((v) => (v.group.visible = v.id === id));
      const view = this.showcase[idx];
      const p = view.group.position;
      view.faceAngle(0.25);
      if (!view.acting) view.playOnce('Cast');
      this.engine.setYaw(0);
      this.engine.setShot(4, new THREE.Vector3(p.x, -0.55, p.z));
      this.engine.setZoom(0.44);
      s.style.setProperty('--c', h.color);
      s.innerHTML = `<div class="codex-head"><button class="icon-btn" data-a="back">${ICON.back}</button><h2>Heroes</h2></div>
        <div class="inspect-glow"></div>
        <button class="icon-btn nav prev" data-a="prev">${ICON.back}</button>
        <button class="icon-btn nav next" data-a="next">${ICON.back}</button>
        <div class="inspect-panel ${dir < 0 ? 'from-l' : dir > 0 ? 'from-r' : ''}">
          <div class="picker">${ids.map((x, i) => `<button class="pick ${i === idx ? 'on' : ''}" data-i="${i}" style="--c:${HEROES[x].color}"><img src="${this.portraits[x]}" alt="${HEROES[x].name}" /></button>`).join('')}</div>
          <div class="inspect-title"><span class="tag">${ICON[h.role]}${h.role}</span><h3>${h.name}</h3><div class="title">${h.title}</div></div>
          <div class="inspect-body">${this.heroDetailHTML(id)}</div>
        </div>`;
    };
    render();
    s.addEventListener('click', (e) => {
      const t = e.target as HTMLElement;
      const a = t.closest('[data-a]')?.getAttribute('data-a');
      if (a === 'back') {
        this.showcase.forEach((v) => (v.group.visible = true));
        return this.showMenu();
      }
      const pick = t.closest<HTMLElement>('[data-i]');
      if (a === 'prev' || a === 'next' || pick) {
        const old = idx;
        idx = pick ? +pick.dataset.i! : (idx + (a === 'next' ? 1 : -1) + ids.length) % ids.length;
        if (idx !== old) {
          sfx.play('pick');
          render(a === 'prev' || (pick && idx < old) ? -1 : 1);
        }
      }
    });
    // swipe between heroes on the 3D part
    let sx = 0;
    s.addEventListener('pointerdown', (e) => (sx = e.clientX));
    s.addEventListener('pointerup', (e) => {
      if ((e.target as HTMLElement).closest('.inspect-panel')) return;
      const dx = e.clientX - sx;
      if (Math.abs(dx) > 50) {
        idx = (idx + (dx < 0 ? 1 : -1) + ids.length) % ids.length;
        sfx.play('pick');
        render(dx < 0 ? 1 : -1);
      }
    });
  }

  private cardHTML(id: HeroId, extra = '', big = false) {
    const h = HEROES[id];
    return `<div class="card ${extra}" data-hero="${id}" style="--c:${h.color}">
      <img src="${this.portraits[id]}" alt="" />
      <span class="role" title="${h.role}">${ICON[h.role]}</span>
      ${big ? '' : `<span class="info" data-info="${id}">i</span>`}
      <span class="nm">${h.name}${big ? `<small>${h.role}</small>` : ''}</span>
    </div>`;
  }

  private heroDetailHTML(id: HeroId) {
    const h = HEROES[id];
    const skill = (k: string, glyph: string, color: string, name: string, desc: string, meta = '') =>
      `<div class="skill" style="--k:${color}"><span class="badge"><b>${glyph}</b></span><div class="k">${k}${meta ? ` · ${meta}` : ''}</div><div class="n">${esc(name)}</div><div class="d">${esc(desc)}</div></div>`;
    const MAX: Partial<Record<string, number>> = { health: 1300, might: 100, arcana: 150, guard: 70, ward: 60, tempo: 1.1, reach: 6, stride: 3.6, haste: 30, precision: 0.4 };
    return `<div class="lore">${esc(h.lore)}</div>
      <div class="stats">${STAT_LABELS.map(([k, label, f]) => `<div class="stat"><span>${label}</span><b>${f(h.stats[k])}</b><div class="meter"><i style="transform:scaleX(${Math.min(1, h.stats[k] / (MAX[k] ?? 1))})"></i></div></div>`).join('')}</div>
      <div class="skills">
        ${skill('Passive', 'P', '#9fd8ff', h.passive.name, h.passive.desc)}
        ${skill('Basic attack', 'A', '#e6d6bf', h.basic.name, h.basic.desc)}
        ${skill('Ability', 'Q', '#7dff9a', h.ability.name, h.ability.desc, `${h.ability.cd}s cooldown`)}
        ${skill('Special', 'R', '#ffd36a', h.special.name, h.special.desc, `${h.surgeMax} Surge`)}
      </div>
      <div class="glossary"><b>Might</b> powers physical hits, <b>Arcana</b> powers spells. <b>Guard</b> and <b>Ward</b> reduce physical and magic damage. <b>Haste</b> shortens cooldowns, <b>Tempo</b> is attacks per second, <b>Reach</b> is attack range. <b>Surge</b> fills as heroes attack and take damage; when full they unleash their Special.</div>`;
  }

  showSheet(id: HeroId) {
    const h = HEROES[id];
    const wrap = document.createElement('div');
    wrap.className = 'sheet-wrap';
    localStorage.setItem('3v3.fav', id);
    wrap.innerHTML = `<div class="sheet" style="--c:${h.color}">
      <button class="icon-btn close" data-a="close">${ICON.close}</button>
      <div class="sheet-head"><img class="splash" src="${this.portraits[id]}" alt="" /><div class="txt">
        <h3>${h.name}</h3><div class="title">${h.title}</div><span class="tag">${ICON[h.role]}${h.role}</span></div></div>
      ${this.heroDetailHTML(id)}
    </div>`;
    wrap.addEventListener('click', (e) => {
      const t = e.target as HTMLElement;
      if (t === wrap || t.closest('[data-a="close"]')) wrap.remove();
    });
    this.ui.appendChild(wrap);
  }

  /** Cinematic cut between scenes: quick fade through night-blue. */
  private wiping = false;
  private wipe(fn: () => void) {
    if (this.wiping) return;
    this.wiping = true;
    const w = document.createElement('div');
    w.className = 'wipe passthrough';
    this.ui.appendChild(w);
    requestAnimationFrame(() => w.classList.add('in'));
    setTimeout(() => {
      fn();
      w.classList.remove('in');
      w.classList.add('out');
      this.wiping = false;
      setTimeout(() => w.remove(), 450);
    }, 230);
  }

  private showHelp() {
    const wrap = document.createElement('div');
    wrap.className = 'sheet-wrap';
    const step = (n: number, icon: string, t: string, d: string) => `<div class="howto"><span class="num"><i>${n}</i></span><div><b>${icon}${t}</b><p>${d}</p></div></div>`;
    wrap.innerHTML = `<div class="sheet help-sheet">
      <button class="icon-btn close" data-a="close">${ICON.close}</button>
      <div class="help-head"><div class="eyebrow">How to play</div><h3>Win 3 rounds</h3><div class="ornament"><i></i></div></div>
      ${step(1, ICON.user, 'Pick 3 heroes', 'Tap a card to place a hero, or drag it onto any glowing tile on your half. Drag heroes around to swap them, or off the board to bench them.')}
      ${step(2, ICON.Vanguard, 'Position matters', 'Tanks in front soak damage. Archers and mages behind stay safe longer. Assassins leap to the back line, so guard your carries.')}
      ${step(3, ICON.swords, 'Watch them fight', 'Heroes attack, cast their ability on cooldown and unleash their Special when Surge is full. You can speed the battle up with the 2× button.')}
      ${step(4, ICON.crown, 'Adapt and win', 'After each round you can change your line-up. The first commander to win 3 rounds takes the match.')}
      <div style="padding:6px 18px 0"><button class="btn wide" data-a="close">${SHEEN}Got it</button></div>
    </div>`;
    wrap.addEventListener('click', (e) => {
      const t = e.target as HTMLElement;
      if (t === wrap || t.closest('[data-a="close"]')) wrap.remove();
    });
    this.ui.appendChild(wrap);
  }

  private toast(msg: string, ms = 2400) {
    const t = document.createElement('div');
    t.className = 'toast';
    t.textContent = msg;
    t.classList.add('passthrough');
    this.ui.appendChild(t);
    setTimeout(() => t.remove(), ms);
  }

  // ─────────────────────────────── matches ───────────────────────────────

  private newMatch(mode: 'ai' | 'online', myTeam: Team, oppName: string): Match {
    return { mode, myTeam, round: 1, matchNo: 1, score: [0, 0], myName: this.myName, oppName, lastMine: null, lastOpp: null, oppLocks: new Map(), rematchVotes: new Set() };
  }

  startAI() {
    this.match = this.newMatch('ai', 0, 'AI');
    this.enterPlan();
  }

  joinOnline(code: string, creating = false) {
    this.cleanupMatch();
    this.phase = 'lobby';
    this.setShowcase(true);
    const m = this.newMatch('online', 0, 'Opponent');
    m.room = code;
    this.match = m;
    const render = (status: string) => {
      this.clearLayer();
      const s = document.createElement('div');
      s.className = 'screen dim';
      const link = `${location.origin}${location.pathname}?room=${code}`;
      const fav = (localStorage.getItem('3v3.fav') as HeroId) || 'torvak';
      s.innerHTML = `<div class="panel frame">
          <div class="eyebrow" style="text-align:center">Online duel</div>
          <h2>${creating ? 'Room created' : 'Joining room'}</h2>
          <div class="ornament"><i></i></div>
          <p>${creating ? 'Send this code or the link to a friend. The match starts as soon as they join.' : 'Connecting to your friend’s room…'}</p>
          <div class="code">${code.split('').map((c) => `<b>${c}</b>`).join('')}</div>
          <div class="lobby-vs">
            <div class="slot"><div class="avatar" style="--c:${HEROES[fav].color}"><img src="${this.portraits[fav]}" alt="" /></div><span>${esc(this.myName)}</span></div>
            <em>VS</em>
            <div class="slot empty"><div class="avatar">${ICON.user}</div><span>Waiting…</span></div>
          </div>
          <div class="status-line"><span class="spinner"></span><span>${esc(status)}</span></div>
          <div class="row"><button class="btn ghost" data-a="back">Leave</button><button class="btn secondary" data-a="share">${ICON.share}Invite</button></div>
        </div>`;
      s.addEventListener('click', async (e) => {
        const a = (e.target as HTMLElement).closest('[data-a]')?.getAttribute('data-a');
        if (a === 'back') this.showMenu();
        if (a === 'share') {
          try {
            if (navigator.share) await navigator.share({ title: 'Heroes Arena', text: `Fight me in Heroes Arena! Room ${code}`, url: link });
            else {
              await navigator.clipboard.writeText(link);
              this.toast('Link copied');
            }
          } catch {
            /* cancelled */
          }
        }
      });
      this.layer.appendChild(s);
    };
    render('Waiting for an opponent…');
    let started = false;
    const net = new Net(code, this.myName, {
      onStatus: (st) => {
        if (st === 'full') {
          this.toast('That room is full');
          this.showMenu();
        } else if (st === 'error') {
          this.toast('Could not connect to the room');
        } else if (st === 'offline' && started) this.toast('Connection lost, reconnecting…');
        else if (st === 'online' && !started) render('Waiting for an opponent…');
      },
      onWelcome: (members, log) => {
        m.myTeam = net.isHost ? 0 : 1;
        const opp = net.opponent();
        if (opp) m.oppName = opp.name;
        for (const entry of log) this.onNet(entry.from, entry.data);
        if (members.length === 2 && !started) {
          started = true;
          this.toast(`${m.oppName} is here!`);
          this.enterPlan();
        }
      },
      onJoin: (mem, members) => {
        m.oppName = mem.name;
        m.myTeam = members[0].pid === net.pid ? 0 : 1;
        if (!started && members.length === 2) {
          started = true;
          sfx.play('victory', 0.5);
          this.toast(`${mem.name} joined!`);
          this.enterPlan();
        }
      },
      onLeave: () => {
        if (started) this.toast(`${m.oppName} disconnected. Waiting for them to return…`, 4000);
      },
      onMsg: (from, data) => this.onNet(from, data),
    });
    m.net = net;
  }

  private onNet(from: string, data: NetMsg) {
    const m = this.match;
    if (!m) return;
    switch (data.t) {
      case 'lock':
        m.oppLocks.set(data.round, data.team as Placement[]);
        if (this.phase === 'plan' && this.waitingForOpp && data.round === m.round) this.beginBattle();
        else if (this.phase === 'plan' && data.round === m.round) this.setWaitingText(`${m.oppName} is ready`);
        break;
      case 'result':
        if (this.lastHash.has(data.round) && this.lastHash.get(data.round) !== data.hash) console.warn('[3v3] desync detected on round', data.round);
        break;
      case 'rematch':
        m.rematchVotes.add(`${from}:${data.match}`);
        this.checkRematch();
        break;
      case 'bye':
        this.toast(`${m.oppName} left the match`, 4000);
        break;
    }
  }
  private lastHash = new Map<number, number>();

  private cleanupMatch() {
    this.planner?.dispose();
    this.planner = null;
    this.battle?.dispose();
    this.battle = null;
    this.vfx.clear();
    this.match?.net?.close();
    this.match = null;
    this.waitingForOpp = false;
    clearTimeout(this.resultTimer);
  }

  // ─────────────────────────────── planning ───────────────────────────────

  private enterPlan() {
    const m = this.match!;
    this.phase = 'plan';
    sfx.setMusicTrack('plan');
    this.setShowcase(false);
    this.battle?.dispose();
    this.battle = null;
    this.vfx.clear();
    this.engine.setYaw(m.myTeam === 1 ? Math.PI : 0);
    this.arena.setPerspective(m.myTeam);
    // landscape: lift the board above the card tray
    const wide = innerWidth > innerHeight;
    const short = wide && innerHeight < 520;
    this.engine.setShot(47, new THREE.Vector3(0, 0, (short ? 1.35 : wide ? 1.6 : 0.4) * (m.myTeam === 0 ? 1 : -1)));
    this.engine.setZoom(short ? 0.84 : wide ? 0.95 : 1);
    this.arena.setSeamIntensity(1);
    this.waitingForOpp = false;
    this.planner?.dispose();
    this.planner = new Planner(this.engine, this.arena, this.vfx, m.myTeam);
    if (m.lastMine) this.planner.setLineup(m.lastMine);
    this.planDeadline = m.mode === 'online' ? performance.now() + PLAN_SECONDS * 1000 : 0;
    this.renderPlanHud();
    this.planner.onChange = () => this.updateCards();
    this.updateCards();
    if (!localStorage.getItem('3v3.seenHelp')) {
      localStorage.setItem('3v3.seenHelp', '1');
      setTimeout(() => this.phase === 'plan' && this.showHelp(), 1400);
    }
  }

  private scoreHTML() {
    const m = this.match!;
    const pips = (n: number) => Array.from({ length: WIN_ROUNDS }, (_, i) => `<i class="pip ${i < n ? 'on' : ''}"></i>`).join('');
    const timed = m.mode === 'online' && this.phase === 'plan';
    return `<div class="score">
      <div class="side ally"><span class="who">${esc(m.myName)}</span><div class="pips">${pips(m.score[0])}</div></div>
      <div class="crest">${timed ? `<svg class="ring" viewBox="0 0 66 66"><circle class="fg" cx="33" cy="33" r="30" stroke-dasharray="${RING_LEN}" stroke-dashoffset="0"/></svg>` : ''}
        <div class="rl"><b>ROUND</b><span>${m.round}</span></div>${timed ? '<span class="timer">40s</span>' : ''}</div>
      <div class="side enemy"><span class="who">${esc(m.oppName)}</span><div class="pips">${pips(m.score[1])}</div></div>
    </div>`;
  }

  private renderPlanHud() {
    this.clearLayer();
    const m = this.match!;
    const top = document.createElement('div');
    top.className = 'topbar';
    top.innerHTML = `<button class="icon-btn" data-a="quit">${ICON.close}</button>${this.scoreHTML()}<button class="icon-btn" data-a="help">${ICON.help}</button>`;
    this.layer.appendChild(top);
    this.timerEl = top.querySelector('.timer');
    const hint = document.createElement('div');
    hint.className = 'hint passthrough';
    hint.textContent = m.round === 1 ? 'Tap or drag 3 heroes onto your side' : 'Adjust your line-up, then fight!';
    this.layer.appendChild(hint);
    const intro = document.createElement('div');
    intro.className = 'banner round-intro passthrough';
    intro.innerHTML = `<div><div class="eyebrow">${m.round === 1 ? 'First to 3 wins' : `${esc(m.myName)} ${m.score[0]} – ${m.score[1]} ${esc(m.oppName)}`}</div><div class="ri-title">Round ${m.round}</div><div class="ornament"><i></i></div></div>`;
    this.hud.appendChild(intro);
    setTimeout(() => intro.remove(), 1900);
    const tray = document.createElement('div');
    tray.className = 'tray';
    tray.innerHTML = `<div class="cards">${HERO_IDS.map((id) => this.cardHTML(id)).join('')}</div>
      <div class="tray-actions"><button class="btn hero-btn" data-a="fight">${SHEEN}${ICON.swords}<span class="lbl">Fight</span></button><span class="count"><i></i><i></i><i></i></span></div>`;
    this.layer.appendChild(tray);
    top.addEventListener('click', (e) => {
      const a = (e.target as HTMLElement).closest('[data-a]')?.getAttribute('data-a');
      if (a === 'quit') this.wipe(() => this.showMenu());
      if (a === 'help') this.showHelp();
    });
    tray.querySelector('[data-a="fight"]')!.addEventListener('click', () => this.lockIn(false));
    this.bindDrag(tray);
  }

  private updateCards() {
    if (!this.planner) return;
    const n = this.planner.slots.length;
    this.layer.querySelectorAll<HTMLElement>('.tray .card').forEach((c) => c.classList.toggle('placed', this.planner!.has(c.dataset.hero as HeroId)));
    this.layer.querySelectorAll('.count i').forEach((p, i) => p.classList.toggle('on', i < n));
    const fight = this.layer.querySelector<HTMLButtonElement>('[data-a="fight"]');
    if (fight && !this.waitingForOpp) {
      fight.disabled = n < 3;
      const lbl = fight.querySelector('.lbl');
      if (lbl) lbl.textContent = n < 3 ? `Place ${3 - n} more` : 'Fight';
    }
  }

  /** Pointer handling for dragging cards → board, and board → board/off. */
  private bindDrag(tray: HTMLElement) {
    const canvas = this.engine.renderer.domElement;
    let dragging: HeroId | null = null;
    let startX = 0;
    let startY = 0;
    let moved = false;
    let fromCard: HTMLElement | null = null;
    let ghost: HTMLDivElement | null = null;

    const begin = (hero: HeroId, x: number, y: number, card: HTMLElement | null) => {
      dragging = hero;
      startX = x;
      startY = y;
      moved = false;
      fromCard = card;
    };
    const move = (e: PointerEvent) => {
      if (!dragging || !this.planner) return;
      if (!moved && Math.hypot(e.clientX - startX, e.clientY - startY) < 8) return;
      if (!moved) {
        moved = true;
        fromCard?.classList.add('dragging');
        if (fromCard) {
          ghost = document.createElement('div');
          ghost.className = 'drag-ghost';
          ghost.style.setProperty('--c', HEROES[dragging].color);
          ghost.innerHTML = `<img src="${this.portraits[dragging]}" />`;
          document.body.appendChild(ghost);
        }
      }
      if (ghost) {
        ghost.style.left = `${e.clientX}px`;
        ghost.style.top = `${e.clientY}px`;
        ghost.style.opacity = this.planner.cellAt(e.clientX, e.clientY) ? '0' : '0.92';
      }
      this.planner.drag(dragging, e.clientX, e.clientY);
    };
    const end = (e: PointerEvent) => {
      if (!dragging || !this.planner) return;
      const hero = dragging;
      dragging = null;
      fromCard?.classList.remove('dragging');
      ghost?.remove();
      ghost = null;
      if (!moved) {
        // tap: card → auto place; board hero → nothing (info on long tap via ⓘ)
        if (fromCard && !this.planner.has(hero)) this.planner.autoPlace(hero);
        else if (fromCard && this.planner.has(hero)) this.planner.remove(hero);
        this.planner.drag(null);
        return;
      }
      this.planner.drop(hero, e.clientX, e.clientY);
    };
    tray.addEventListener('pointerdown', (e) => {
      const t = e.target as HTMLElement;
      const info = t.closest('[data-info]');
      if (info) {
        this.showSheet(info.getAttribute('data-info') as HeroId);
        return;
      }
      const card = t.closest<HTMLElement>('.card');
      if (!card || this.waitingForOpp) return;
      begin(card.dataset.hero as HeroId, e.clientX, e.clientY, card);
    });
    canvas.addEventListener('pointerdown', (e) => {
      if (this.phase !== 'plan' || !this.planner || this.waitingForOpp) return;
      const hero = this.planner.heroAt(e.clientX, e.clientY);
      if (hero) begin(hero, e.clientX, e.clientY, null);
    });
    const onMove = (e: PointerEvent) => move(e);
    const onUp = (e: PointerEvent) => end(e);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    // unbind when the HUD is rebuilt
    const obs = new MutationObserver(() => {
      if (!tray.isConnected) {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onUp);
        ghost?.remove();
        obs.disconnect();
      }
    });
    obs.observe(this.layer, { childList: true });
  }

  private setWaitingText(t: string) {
    const btn = this.layer.querySelector<HTMLButtonElement>('[data-a="fight"]');
    if (btn && this.waitingForOpp) btn.innerHTML = `<span class="spinner"></span> ${esc(t)}`;
    else if (!this.waitingForOpp) this.toast(t);
  }

  private lockIn(auto: boolean) {
    const m = this.match!;
    const p = this.planner!;
    if (this.waitingForOpp) return;
    // fill missing heroes if the timer ran out
    if (p.slots.length < 3) {
      for (const id of HERO_IDS) {
        if (p.slots.length >= 3) break;
        if (!p.has(id)) p.autoPlace(id);
      }
      if (auto) this.toast('Time! Your line-up was filled automatically');
    }
    sfx.play('click');
    m.lastMine = p.lineup();
    p.locked = true;
    p.refreshGlow();
    if (m.mode === 'ai') {
      m.oppLocks.set(m.round, aiLineup(m.lastMine && m.round > 1 ? m.lastMine : null, m.round, Math.min(2, m.round)));
      this.beginBattle();
      return;
    }
    m.net!.send({ t: 'lock', round: m.round, team: m.lastMine });
    this.waitingForOpp = true;
    if (m.oppLocks.has(m.round)) this.beginBattle();
    else {
      const btn = this.layer.querySelector<HTMLButtonElement>('[data-a="fight"]');
      if (btn) {
        btn.disabled = true;
        btn.innerHTML = `<span class="spinner"></span> Waiting for ${esc(m.oppName)}`;
      }
    }
  }

  // ─────────────────────────────── battle ───────────────────────────────

  private beginBattle() {
    const m = this.match!;
    const mine = m.lastMine!;
    const opp = m.oppLocks.get(m.round) ?? randomLineup();
    m.lastOpp = opp;
    this.waitingForOpp = false;
    this.phase = 'battle';
    sfx.setMusicTrack('battle');
    this.planner?.dispose();
    this.planner = null;
    const teams: [Placement[], Placement[]] = m.myTeam === 0 ? [mine, opp] : [opp, mine];
    const seed = m.mode === 'online' ? hashString(`${m.room}:${m.matchNo}:${m.round}`) : (Math.random() * 2 ** 32) >>> 0;
    this.overhead.root.style.opacity = "";
    this.kills = { n: 0, streak: new Map() };
    this.battle = new BattleView(this.engine, this.vfx, this.overhead, teams, seed, m.myTeam, {
      onSpecial: (u) => this.specialBanner(u),
      onDeath: (u, killer) => this.killFeed(u, killer),
      onEnd: (w) => this.onBattleEnd(w),
      onOvertime: () => {
        const s = document.createElement('div');
        s.className = 'storm passthrough';
        s.innerHTML = `${ICON.bolt}Sudden storm · damage rising${ICON.bolt}`;
        this.hud.appendChild(s);
      },
    });
    this.battle.reveal(m.myTeam === 0 ? 1 : 0);
    this.arena.setSeamIntensity(0.45);
    this.renderBattleHud(mine, opp);
    this.engine.setShot(41, new THREE.Vector3(0, 0.35, m.myTeam === 0 ? -0.5 : 0.5));
    this.camFocus.set(0, 0, 0);
    this.engine.setZoom(0.72 * BATTLE_CAM);
    setTimeout(() => {
      if (!this.battle) return;
      const f = document.createElement('div');
      f.className = 'banner';
      f.innerHTML = `<div class="fight-wrap"><div class="fight-text">FIGHT!</div></div>`;
      this.hud.appendChild(f);
      setTimeout(() => f.remove(), 950);
      sfx.play('fight');
      buzz(35);
      this.engine.shake(0.15);
      this.battle.start();
    }, 1500);
  }

  private renderBattleHud(mine: Placement[], opp: Placement[]) {
    this.clearLayer();
    const top = document.createElement('div');
    top.className = 'topbar';
    top.innerHTML = `<button class="icon-btn" data-a="quit">${ICON.close}</button>${this.scoreHTML()}<button class="icon-btn speed-btn" data-a="speed">1×${ICON.fast}</button>`;
    top.addEventListener('click', (e) => {
      const a = (e.target as HTMLElement).closest('[data-a]');
      if (!a) return;
      if (a.getAttribute('data-a') === 'quit') this.wipe(() => this.showMenu());
      if (a.getAttribute('data-a') === 'speed' && this.battle) {
        this.battle.speed = this.battle.speed === 1 ? 2 : 1;
        a.innerHTML = `${this.battle.speed}×${ICON.fast}`;
        a.classList.toggle('on', this.battle.speed > 1);
        sfx.play('click');
      }
    });
    top.querySelector('.score')?.insertAdjacentHTML('beforeend', '<div class="tug passthrough"><i class="a"></i><i class="b"></i></div>');
    this.layer.appendChild(top);
    // team rosters: live health and surge for every hero
    const roster = document.createElement('div');
    roster.className = 'roster passthrough';
    this.layer.appendChild(roster);
    this.rosterEl = roster;
    this.rosterBuilt = false;
    const vs = document.createElement('div');
    vs.className = 'banner';
    const icons = (p: Placement[]) => p.map((x) => `<img style="--c:${HEROES[x.hero].color}" src="${this.portraits[x.hero]}" />`).join('');
    const m = this.match!;
    vs.innerHTML = `<div class="vs"><div class="team l"><div class="nm"><small>You</small>${esc(m.myName)}</div>${icons(mine)}</div><div class="x">VS</div><div class="team r"><div class="nm"><small>Opponent</small>${esc(m.oppName)}</div>${icons(opp)}</div></div>`;
    this.hud.appendChild(vs);
    setTimeout(() => vs.remove(), 2000);
  }

  /** Broadcast-style camera: drifts toward the fight's centre, pushes in when it tightens and on the winners at the end. */
  private camFocus = new THREE.Vector3();
  private flourishT = 1.5;
  private followAction(dt: number) {
    const b = this.battle!;
    const m = this.match!;
    const alive = b.units.filter((_, i) => b.battle.units[i].alive);
    if (!alive.length) return;
    const winners = b.units.filter((_, i) => b.battle.units[i].alive && b.battle.units[i].team === b.battle.winner);
    const pool = b.ended && winners.length ? winners : alive;
    const c = new THREE.Vector3();
    for (const u of pool) c.add(u.view.group.position);
    c.divideScalar(pool.length);
    let spread = 0;
    for (const u of alive) spread = Math.max(spread, u.view.group.position.distanceTo(c));
    const base = new THREE.Vector3(0, 0, m.myTeam === 0 ? -0.5 : 0.5);
    // follow the fight most of the way: at 0.58 a clash on the far side sat in the top third of a phone screen
    const goal = base.clone().lerp(c.setY(0), b.ended ? 0.8 : 0.75);
    goal.y = 0.35;
    // special moves: a short push-in toward the caster
    const sp = this.specialCam;
    let punch = 0;
    if (sp && performance.now() < sp.until) {
      const k = (sp.until - performance.now()) / 900;
      punch = Math.sin(Math.min(1, k) * Math.PI);
      goal.lerp(sp.at, 0.45 * punch);
    }
    goal.x = THREE.MathUtils.clamp(goal.x, -2.2, 2.2);
    goal.z = THREE.MathUtils.clamp(goal.z, -3.1, 3.1);
    const k = 1 - Math.exp(-dt * (1.2 + punch * 3));
    if (this.camFocus.lengthSq() === 0) this.camFocus.copy(base);
    this.camFocus.lerp(goal, k);
    this.engine.targetGoal = this.camFocus;
    // spread-out fights pull back a little, but never so far that the heroes turn into specks
    this.engine.setZoom(BATTLE_CAM * (b.ended ? 0.7 : THREE.MathUtils.clamp(0.4 + spread * 0.1, 0.62, 0.78) - punch * 0.05));
  }
  private specialCam: { at: THREE.Vector3; until: number } | null = null;

  private rosterEl: HTMLDivElement | null = null;
  private rosterBuilt = false;
  private rosterAcc = 0;
  private updateRoster() {
    const el = this.rosterEl;
    const b = this.battle;
    const m = this.match;
    if (!el || !b || !m || !el.isConnected) return;
    if (!this.rosterBuilt) {
      this.rosterBuilt = true;
      const unit = (u: Unit) => `<div class="unit" data-uid="${u.uid}"><div class="face" style="--c:${u.def.color}"><img src="${this.portraits[u.def.id]}" alt="" /><i class="flash"></i></div><div class="bars"><i></i></div><div class="sbar"><i></i></div></div>`;
      const mine = b.battle.units.filter((u) => u.team === m.myTeam);
      const theirs = b.battle.units.filter((u) => u.team !== m.myTeam);
      const cols = (n: number) => Math.min(5, Math.max(1, n));
      el.innerHTML = `<div class="team ally" style="--cols:${cols(mine.length)}">${mine.map(unit).join('')}</div><div class="team enemy" style="--cols:${cols(theirs.length)}">${theirs.map(unit).join('')}</div>`;
      this.rosterHp.clear();
      this.tugEl = this.layer.querySelector('.tug');
    }
    this.rosterAcc++;
    if (this.rosterAcc % 3) return;
    let hpA = 0;
    let hpB = 0;
    for (const u of b.battle.units) {
      if (u.team === m.myTeam) hpA += Math.max(0, u.hp);
      else hpB += Math.max(0, u.hp);
      const n = el.querySelector<HTMLElement>(`[data-uid="${u.uid}"]`);
      if (!n) continue;
      const prev = this.rosterHp.get(u.uid) ?? u.hp;
      this.rosterHp.set(u.uid, u.hp);
      if (u.hp < prev - u.maxHp * 0.04 && u.alive) {
        n.classList.remove('hit');
        void n.offsetWidth;
        n.classList.add('hit');
      }
      (n.querySelector('.bars i') as HTMLElement).style.transform = `scaleX(${Math.max(0, u.hp / u.maxHp)})`;
      const sb = n.querySelector('.sbar i') as HTMLElement;
      const full = u.surge >= u.def.surgeMax;
      sb.style.transform = `scaleX(${Math.min(1, u.surge / u.def.surgeMax)})`;
      sb.classList.toggle('full', full);
      n.classList.toggle('ready', full && u.alive);
      n.classList.toggle('dead', !u.alive);
    }
    if (this.tugEl) {
      const tot = hpA + hpB || 1;
      (this.tugEl.children[0] as HTMLElement).style.flexGrow = String(hpA / tot);
      (this.tugEl.children[1] as HTMLElement).style.flexGrow = String(hpB / tot);
    }
  }
  private rosterHp = new Map<number, number>();
  private tugEl: HTMLElement | null = null;

  private kills = { n: 0, streak: new Map<number, { c: number; at: number }>() };
  /** Kill feed above the roster, plus First Blood / Double Kill callouts. */
  private killFeed(victim: Unit, killer: Unit | undefined) {
    const m = this.match;
    if (!m) return;
    let feed = this.hud.querySelector('.killfeed') as HTMLElement | null;
    if (!feed) {
      feed = document.createElement('div');
      feed.className = 'killfeed passthrough';
      this.hud.appendChild(feed);
    }
    const side = (u: Unit) => (u.team === m.myTeam ? 'ally' : 'enemy');
    const face = (u: Unit) => `<span class="kf-face ${side(u)}" style="--c:${u.def.color}"><img src="${this.portraits[u.def.id]}" /></span>`;
    const row = document.createElement('div');
    row.className = `kf-row ${killer ? side(killer) : side(victim) === 'ally' ? 'enemy' : 'ally'}`;
    row.innerHTML = `${killer ? face(killer) : ''}<span class="kf-icon">${ICON.swords}</span>${face(victim)}`;
    feed.prepend(row);
    while (feed.children.length > 3) feed.lastElementChild!.remove();
    setTimeout(() => row.classList.add('out'), 2600);
    setTimeout(() => row.remove(), 3000);

    sfx.play('kill', 0.5);
    this.kills.n++;
    let call = '';
    if (this.kills.n === 1) call = 'First Blood';
    if (killer) {
      const now = performance.now();
      const st = this.kills.streak.get(killer.uid);
      const c = st && now - st.at < 4500 ? st.c + 1 : 1;
      this.kills.streak.set(killer.uid, { c, at: now });
      if (c === 2) call = 'Double Kill';
      else if (c >= 3) call = 'Triple Kill';
    }
    if (call && killer) {
      const ally = killer.team === m.myTeam;
      const c = document.createElement('div');
      c.className = `callout ${ally ? 'ally' : 'enemy'} passthrough`;
      c.innerHTML = `<div class="co-band"><span class="co-glow"></span><span class="co-face" style="--c:${killer.def.color}"><span><img src="${this.portraits[killer.def.id]}" alt="" /></span></span><div class="co-text"><b>${call}</b><small>${killer.def.name} · ${ally ? 'Your team' : 'Enemy'}</small></div></div>`;
      this.hud.querySelector('.callout')?.remove();
      this.hud.appendChild(c);
      sfx.play('callout', ally ? 0.9 : 0.6);
      setTimeout(() => c.remove(), 1900);
      if (ally) buzz([18, 40, 18]);
    }
  }

  private specialBanner(u: Unit) {
    const m = this.match!;
    const v = this.battle?.units[u.uid]?.view;
    if (v) this.specialCam = { at: v.group.position.clone().setY(0), until: performance.now() + 900 };
    const ally = u.team === m.myTeam;
    const b = document.createElement('div');
    b.className = `cast-card ${ally ? 'ally' : 'enemy'}`;
    const live = this.hud.querySelectorAll('.cast-card');
    // at most two cards on screen; the oldest makes way
    if (live.length >= 2) live[0].remove();
    const slot = this.hud.querySelectorAll('.cast-card').length;
    b.style.setProperty('--c', u.def.color);
    if (slot) b.style.marginTop = `${slot * 68}px`;
    b.innerHTML = `<div class="cc-bg"><b></b><i></i></div><span class="cc-edge"></span><span class="cc-gem"><span><img src="${this.portraits[u.def.id]}" alt="" /></span></span><div class="cc-txt"><small><em>Special</em>${u.def.name}</small><b${u.def.special.name.length > 15 ? ' class="long"' : ''}>${u.def.special.name}</b></div>`;
    this.hud.appendChild(b);
    setTimeout(() => b.remove(), 2000);
    const f = document.createElement('div');
    f.className = 'cast-flash passthrough';
    f.style.setProperty('--c', u.def.color);
    f.style.setProperty('--fx', ally ? '0%' : '100%');
    this.hud.appendChild(f);
    setTimeout(() => f.remove(), 900);
  }

  private onBattleEnd(winner: Team | -1) {
    const m = this.match!;
    const b = this.battle!;
    const iWon = winner === m.myTeam;
    const draw = winner === -1;
    if (!draw) m.score[iWon ? 0 : 1]++;
    this.lastHash.set(m.round, b.battle.hash());
    if (m.mode === 'online') m.net!.send({ t: 'result', round: m.round, hash: b.battle.hash(), winner });
    sfx.play(draw ? 'defeat' : iWon ? 'victory' : 'defeat', 0.8);
    this.resultTimer = window.setTimeout(() => this.showResult(winner), 1900);
  }

  private showResult(winner: Team | -1) {
    const m = this.match!;
    const b = this.battle!;
    this.phase = 'result';
    this.overhead.root.style.opacity = '0';
    const iWon = winner === m.myTeam;
    const draw = winner === -1;
    const over = m.score[0] >= WIN_ROUNDS || m.score[1] >= WIN_ROUNDS;
    const won = over ? m.score[0] > m.score[1] : iWon;
    sfx.setMusicTrack(draw && !over ? 'plan' : won ? 'victory' : 'defeat');
    const units = [...b.battle.units].sort((x, y) => y.damageDealt - x.damageDealt);
    const maxD = Math.max(1, ...units.map((u) => u.damageDealt));
    const mvp = units[0];
    this.clearLayer();
    const s = document.createElement('div');
    const title = over ? (m.score[0] > m.score[1] ? 'Victory' : 'Defeat') : draw ? 'Draw' : iWon ? 'Round won' : 'Round lost';
    const cls = over ? (m.score[0] > m.score[1] ? 'win' : 'lose') : draw ? 'draw' : iWon ? 'win' : 'lose';
    s.className = `screen dim result ${cls}`;
    s.innerHTML = `
      <div class="res-glow passthrough"></div>
      <div class="res-motes passthrough">${motes(cls === 'lose' ? 14 : 20)}</div>
      <div class="result-emblem">
        <div class="res-crest">${crestSVG(cls as 'win' | 'lose' | 'draw')}</div>
        <h1 class="result-title ${cls}">${title}</h1>
        <div class="res-ribbon">${over ? 'Match over' : `Round ${m.round}${Math.max(...m.score) === WIN_ROUNDS - 1 ? ' · Match point' : ''}`}</div>
        <div class="bigscore"><div class="plaque a${!draw && iWon ? ' lead' : ''}"><small>${esc(m.myName)}</small><b>${m.score[0]}</b></div><i></i><div class="plaque b${!draw && !iWon ? ' lead' : ''}"><small>${esc(m.oppName)}</small><b>${m.score[1]}</b></div></div>
      </div>
      <div class="result-stage passthrough"></div>
      <div class="report frame"><div class="report-head"><span class="a">${esc(m.myName)}</span><div class="eyebrow">Battle report</div><span class="b">${esc(m.oppName)}</span></div><div class="dmg-cols">${[m.myTeam, 1 - m.myTeam]
        .map(
          (team) => `<div class="dmg-list">${units
            .filter((u) => u.team === team)
            .map(
              (u, i) => `<div class="dmg-row ${u.team === m.myTeam ? 'ally' : 'enemy'}${u === mvp ? ' mvp-row' : ''}" style="animation-delay:${0.55 + i * 0.08}s"><div class="face" style="--c:${u.def.color}"><img src="${this.portraits[u.def.id]}" alt="" /></div>${u === mvp ? `<span class="mvp-badge">${ICON.crown}MVP</span>` : ''}
          <div class="dmg-info"><div class="meta"><b>${u.def.name}</b><span data-count="${u.damageDealt}">${u.damageDealt.toLocaleString()}</span></div>
          <div class="dmg-bar"><i style="width:${(u.damageDealt / maxD) * 100}%"></i></div>${u.healingDone > 50 ? `<small class="heal-amt">+${u.healingDone.toLocaleString()} healed</small>` : ''}</div></div>`,
            )
            .join('')}</div>`,
        )
        .join('')}</div></div>
      <div class="menu">${
        over
          ? `<button class="btn hero-btn" data-a="rematch">${SHEEN}${m.mode === 'online' ? 'Rematch' : 'Play again'}</button><button class="btn ghost" data-a="menu">Main menu</button>`
          : `<button class="btn hero-btn" data-a="next">${SHEEN}Next round</button>`
      }</div>`;
    s.addEventListener('click', (e) => {
      const a = (e.target as HTMLElement).closest('[data-a]')?.getAttribute('data-a');
      if (!a) return;
      sfx.play('click');
      if (a === 'next') this.wipe(() => this.nextRound());
      if (a === 'menu') this.wipe(() => this.showMenu());
      if (a === 'rematch') this.requestRematch(s);
    });
    this.layer.appendChild(s);
    countUp(s, 800, 1100);
    if (over) {
      this.phase = 'end';
      this.overhead.clear();
    }
  }

  private nextRound() {
    const m = this.match!;
    m.round++;
    this.enterPlan();
  }

  private requestRematch(screen: HTMLElement) {
    const m = this.match!;
    if (m.mode === 'ai') {
      const fresh = this.newMatch('ai', 0, 'AI');
      this.match = fresh;
      this.enterPlan();
      return;
    }
    m.rematchVotes.add(`${m.net!.pid}:${m.matchNo + 1}`);
    m.net!.send({ t: 'rematch', match: m.matchNo + 1 });
    const btn = screen.querySelector<HTMLButtonElement>('[data-a="rematch"]');
    if (btn) {
      btn.disabled = true;
      btn.innerHTML = `<span class="spinner"></span> Waiting for ${esc(m.oppName)}`;
    }
    this.checkRematch();
  }

  private checkRematch() {
    const m = this.match;
    if (!m || !m.net || this.phase !== 'end') return;
    const next = m.matchNo + 1;
    const votes = [...m.rematchVotes].filter((v) => v.endsWith(`:${next}`)).length;
    if (votes >= 2) {
      m.matchNo = next;
      m.round = 1;
      m.score = [0, 0];
      m.oppLocks.clear();
      m.lastOpp = null;
      // round numbers restart, so namespace them by match
      this.enterPlan();
    }
  }
}

export { THREE };
