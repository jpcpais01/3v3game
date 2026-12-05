/**
 * Game orchestration: menu → (lobby) → plan → battle → result → … → match end.
 * First to 3 round wins. Online rounds use deterministic seeds derived from
 * the room code, so both phones simulate the identical battle.
 */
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
import { Net, newRoomCode, type NetMsg } from './net';
import { HERO_IDS, HEROES } from '../sim/heroes';
import { hashString } from '../sim/rng';
import type { HeroId, Placement, Team } from '../sim/types';
import { sfx } from '../audio';
import type { Unit } from '../sim/battle';

const WIN_ROUNDS = 3;
const PLAN_SECONDS = 40;
const VERSION = 'alpha 0.1';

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
    loading.innerHTML = `<h1 class="logo" style="font-size:96px">3v3</h1><div class="bar"><i></i></div>`;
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
    // let a few frames compile shaders behind the loading screen
    await new Promise((r) => setTimeout(r, 350));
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
    for (const v of this.showcase) v.update(dt);
    this.vfx.update(dt);
    if (this.phase === 'plan' && this.timerEl && this.planDeadline) {
      const left = Math.max(0, Math.ceil((this.planDeadline - performance.now()) / 1000));
      this.timerEl.textContent = `${left}s`;
      this.timerEl.classList.toggle('low', left <= 8);
      if (left <= 0 && !this.waitingForOpp) this.lockIn(true);
    }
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
    HERO_IDS.forEach((id, i) => {
      const v = new HeroView(id, -1);
      const a = ((i - 2) / 5) * Math.PI * 0.9;
      v.group.position.set(Math.sin(a) * 3, 0.2, Math.cos(a) * 3 - 2.4);
      v.faceAngle(a * 0.4);
      v.setRingVisible(false);
      this.engine.scene.add(v.group);
      this.showcase.push(v);
    });
  }

  showMenu() {
    this.cleanupMatch();
    this.phase = 'menu';
    this.setShowcase(true);
    this.engine.setYaw(0);
    this.arena.setPerspective(0);
    this.engine.setZoom(0.95);
    this.clearLayer();
    const name = localStorage.getItem('3v3.name') || `Hero${Math.floor(1000 + Math.random() * 9000)}`;
    const s = document.createElement('div');
    s.className = 'screen dim';
    s.innerHTML = `
      <div class="menu-top">
        ${this.installPrompt ? '<button class="icon-btn" data-a="install" title="Install">⤓</button>' : ''}
        <button class="icon-btn" data-a="settings" title="Settings">⚙</button>
      </div>
      <h1 class="logo">3v3</h1>
      <div class="tagline">Place · Battle · Conquer</div>
      <div class="menu">
        <div class="name-row"><span>Name</span><input maxlength="14" value="${esc(name)}" /></div>
        <button class="btn" data-a="ai">⚔ Battle the AI</button>
        <div class="row">
          <button class="btn secondary" data-a="create">Create room</button>
          <button class="btn secondary" data-a="join">Join room</button>
        </div>
        <button class="btn ghost" data-a="heroes">Heroes</button>
      </div>
      <div class="version">3v3 · ${VERSION}</div>`;
    const input = s.querySelector('input')!;
    input.addEventListener('change', () => localStorage.setItem('3v3.name', input.value.trim() || name));
    localStorage.setItem('3v3.name', name);
    s.addEventListener('click', (e) => {
      const a = (e.target as HTMLElement).closest('[data-a]')?.getAttribute('data-a');
      if (!a) return;
      sfx.unlock();
      sfx.play('click');
      localStorage.setItem('3v3.name', input.value.trim() || name);
      if (a === 'ai') this.startAI();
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
    s.innerHTML = `<div class="panel">
        <h2>Join a room</h2>
        <p>Enter the code your friend sees on their screen.</p>
        <input class="code-input" maxlength="5" autocomplete="off" autocapitalize="characters" spellcheck="false" />
        <div class="row"><button class="btn ghost" data-a="back">Back</button><button class="btn" data-a="go">Join</button></div>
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
    s.innerHTML = `<div class="panel settings">
        <h2>Settings</h2>
        <p>Graphics quality is picked automatically for your device. Resolution also adapts on the fly to keep the game smooth.</p>
        <select>
          <option value="low" ${tier === 'low' ? 'selected' : ''}>Graphics: Low (battery saver)</option>
          <option value="medium" ${tier === 'medium' ? 'selected' : ''}>Graphics: Medium</option>
          <option value="high" ${tier === 'high' ? 'selected' : ''}>Graphics: High</option>
        </select>
        <label>Sound <input type="checkbox" data-k="sound" ${sfx.muted ? '' : 'checked'} /></label>
        <label>Show FPS <input type="checkbox" data-k="fps" ${this.fpsEl ? 'checked' : ''} /></label>
        <button class="btn wide" data-a="back">Done</button>
      </div>`;
    s.querySelector('select')!.addEventListener('change', (e) => this.engine.setTier((e.target as HTMLSelectElement).value as 'low'));
    s.addEventListener('change', (e) => {
      const k = (e.target as HTMLElement).getAttribute('data-k');
      const on = (e.target as HTMLInputElement).checked;
      if (k === 'sound') sfx.setMuted(!on);
      if (k === 'fps') this.toggleFps(on);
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

  private showCodex() {
    this.clearLayer();
    const s = document.createElement('div');
    s.innerHTML = `<div class="codex-head"><h2>Heroes</h2><button class="icon-btn" data-a="back">✕</button></div>
      <div class="codex">${HERO_IDS.map((id) => this.cardHTML(id)).join('')}</div>`;
    s.addEventListener('click', (e) => {
      const t = e.target as HTMLElement;
      if (t.closest('[data-a="back"]')) return this.showMenu();
      const card = t.closest('[data-hero]');
      if (card) this.showSheet(card.getAttribute('data-hero') as HeroId);
    });
    this.layer.appendChild(s);
  }

  private cardHTML(id: HeroId, extra = '') {
    const h = HEROES[id];
    return `<div class="card ${extra}" data-hero="${id}" style="--c:${h.color}">
      <img src="${this.portraits[id]}" alt="" />
      <span class="role">${h.role}</span>
      <span class="info" data-info="${id}">i</span>
      <span class="nm">${h.name}</span>
    </div>`;
  }

  showSheet(id: HeroId) {
    const h = HEROES[id];
    const wrap = document.createElement('div');
    wrap.className = 'sheet-wrap';
    const skill = (k: string, color: string, name: string, desc: string, meta = '') =>
      `<div class="skill" style="--k:${color}"><div class="k">${k}${meta ? ` · ${meta}` : ''}</div><div class="n">${esc(name)}</div><div class="d">${esc(desc)}</div></div>`;
    wrap.innerHTML = `<div class="sheet" style="--c:${h.color}">
      <button class="icon-btn close" data-a="close">✕</button>
      <div class="sheet-head"><img src="${this.portraits[id]}" alt="" /><div>
        <h3>${h.name}</h3><div class="title">${h.title}</div><span class="tag">${h.role}</span></div></div>
      <div class="lore">${esc(h.lore)}</div>
      <div class="stats">${STAT_LABELS.map(([k, label, f]) => `<div class="stat"><b>${f(h.stats[k])}</b><span>${label}</span></div>`).join('')}</div>
      <div class="skills">
        ${skill('Passive', '#9fd8ff', h.passive.name, h.passive.desc)}
        ${skill('Basic attack', '#d9cbb8', h.basic.name, h.basic.desc)}
        ${skill('Ability', '#7dff9a', h.ability.name, h.ability.desc, `${h.ability.cd}s cooldown`)}
        ${skill('Special', '#ffd36a', h.special.name, h.special.desc, `${h.surgeMax} Surge`)}
      </div>
      <div class="glossary"><b>Might</b> powers physical hits, <b>Arcana</b> powers spells. <b>Guard</b> and <b>Ward</b> reduce physical and magic damage. <b>Haste</b> shortens cooldowns, <b>Tempo</b> is attacks per second, <b>Reach</b> is attack range. <b>Surge</b> fills as heroes attack and take damage; when full they unleash their Special.</div>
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
      s.innerHTML = `<div class="panel">
          <h2>${creating ? 'Room created' : 'Joining room'}</h2>
          <p>${creating ? 'Send this code (or the link) to a friend. The match starts as soon as they join.' : 'Connecting to your friend’s room…'}</p>
          <div class="code">${code}</div>
          <div class="status-line"><span class="spinner"></span><span>${esc(status)}</span></div>
          <div class="row"><button class="btn ghost" data-a="back">Leave</button><button class="btn secondary" data-a="share">Share link</button></div>
        </div>`;
      s.addEventListener('click', async (e) => {
        const a = (e.target as HTMLElement).closest('[data-a]')?.getAttribute('data-a');
        if (a === 'back') this.showMenu();
        if (a === 'share') {
          try {
            if (navigator.share) await navigator.share({ title: '3v3', text: `Fight me in 3v3! Room ${code}`, url: link });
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
    this.setShowcase(false);
    this.battle?.dispose();
    this.battle = null;
    this.vfx.clear();
    this.engine.setYaw(m.myTeam === 1 ? Math.PI : 0);
    this.arena.setPerspective(m.myTeam);
    this.engine.setZoom(1);
    this.arena.setSeamIntensity(1);
    this.waitingForOpp = false;
    this.planner?.dispose();
    this.planner = new Planner(this.engine, this.arena, this.vfx, m.myTeam);
    if (m.lastMine) this.planner.setLineup(m.lastMine);
    this.planDeadline = m.mode === 'online' ? performance.now() + PLAN_SECONDS * 1000 : 0;
    this.renderPlanHud();
    this.planner.onChange = () => this.updateCards();
    this.updateCards();
  }

  private scoreHTML() {
    const m = this.match!;
    const pips = (n: number) => Array.from({ length: WIN_ROUNDS }, (_, i) => `<i class="pip ${i < n ? 'on' : ''}"></i>`).join('');
    return `<div class="score">
      <div class="side ally"><span class="who">${esc(m.myName)}</span><div class="pips">${pips(m.score[0])}</div></div>
      <div class="round-label"><b>ROUND</b><span>${m.round}</span>${m.mode === 'online' && this.phase === 'plan' ? '<span class="timer">40s</span>' : ''}</div>
      <div class="side enemy"><span class="who">${esc(m.oppName)}</span><div class="pips">${pips(m.score[1])}</div></div>
    </div>`;
  }

  private renderPlanHud() {
    this.clearLayer();
    const m = this.match!;
    const top = document.createElement('div');
    top.className = 'topbar';
    top.innerHTML = `<button class="icon-btn" data-a="quit">✕</button>${this.scoreHTML()}<button class="icon-btn" data-a="help">?</button>`;
    this.layer.appendChild(top);
    this.timerEl = top.querySelector('.timer');
    const hint = document.createElement('div');
    hint.className = 'hint passthrough';
    hint.textContent = m.round === 1 ? 'Drag 3 heroes onto your side of the board' : 'Adjust your line-up, then fight!';
    this.layer.appendChild(hint);
    const tray = document.createElement('div');
    tray.className = 'tray';
    tray.innerHTML = `<div class="cards">${HERO_IDS.map((id) => this.cardHTML(id)).join('')}</div>
      <div class="tray-actions"><span class="count"></span><button class="btn" data-a="fight">Fight!</button></div>`;
    this.layer.appendChild(tray);
    top.addEventListener('click', (e) => {
      const a = (e.target as HTMLElement).closest('[data-a]')?.getAttribute('data-a');
      if (a === 'quit') this.showMenu();
      if (a === 'help') this.toast('Tap or drag heroes onto the board. Drag them off to remove. Tap ⓘ for details.', 4000);
    });
    tray.querySelector('[data-a="fight"]')!.addEventListener('click', () => this.lockIn(false));
    this.bindDrag(tray);
  }

  private updateCards() {
    if (!this.planner) return;
    const n = this.planner.slots.length;
    this.layer.querySelectorAll<HTMLElement>('.tray .card').forEach((c) => c.classList.toggle('placed', this.planner!.has(c.dataset.hero as HeroId)));
    const count = this.layer.querySelector('.count');
    if (count) count.textContent = `${n}/3`;
    const fight = this.layer.querySelector<HTMLButtonElement>('[data-a="fight"]');
    if (fight && !this.waitingForOpp) fight.disabled = n < 3;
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
    this.planner?.dispose();
    this.planner = null;
    const teams: [Placement[], Placement[]] = m.myTeam === 0 ? [mine, opp] : [opp, mine];
    const seed = m.mode === 'online' ? hashString(`${m.room}:${m.matchNo}:${m.round}`) : (Math.random() * 2 ** 32) >>> 0;
    this.overhead.root.style.opacity = "";
    this.battle = new BattleView(this.engine, this.vfx, this.overhead, teams, seed, m.myTeam, {
      onSpecial: (u) => this.specialBanner(u),
      onEnd: (w) => this.onBattleEnd(w),
      onOvertime: () => {
        const s = document.createElement('div');
        s.className = 'storm passthrough';
        s.textContent = 'SUDDEN STORM · DAMAGE RISING';
        this.hud.appendChild(s);
      },
    });
    this.battle.reveal(m.myTeam === 0 ? 1 : 0);
    this.arena.setSeamIntensity(1.6);
    this.renderBattleHud(mine, opp);
    this.engine.setZoom(0.93);
    setTimeout(() => {
      if (!this.battle) return;
      const f = document.createElement('div');
      f.className = 'banner';
      f.innerHTML = `<div class="fight-text">FIGHT!</div>`;
      this.hud.appendChild(f);
      setTimeout(() => f.remove(), 950);
      sfx.play('fight');
      this.engine.shake(0.15);
      this.battle.start();
    }, 1500);
  }

  private renderBattleHud(mine: Placement[], opp: Placement[]) {
    this.clearLayer();
    const m = this.match!;
    const top = document.createElement('div');
    top.className = 'topbar';
    top.innerHTML = `<button class="icon-btn" data-a="quit">✕</button>${this.scoreHTML()}<button class="icon-btn" data-a="speed">1×</button>`;
    top.addEventListener('click', (e) => {
      const a = (e.target as HTMLElement).closest('[data-a]');
      if (!a) return;
      if (a.getAttribute('data-a') === 'quit') this.showMenu();
      if (a.getAttribute('data-a') === 'speed' && this.battle) {
        this.battle.speed = this.battle.speed === 1 ? 2 : 1;
        a.textContent = `${this.battle.speed}×`;
      }
    });
    this.layer.appendChild(top);
    const vs = document.createElement('div');
    vs.className = 'banner';
    const icons = (p: Placement[], team: string) => p.map((x) => `<img style="--c:${team}" src="${this.portraits[x.hero]}" />`).join('');
    vs.innerHTML = `<div class="vs"><div class="team">${icons(mine, '#3aa0ff')}</div><div class="x">VS</div><div class="team">${icons(opp, '#ff4a5a')}</div></div>`;
    this.hud.appendChild(vs);
    setTimeout(() => vs.remove(), 1700);
    void m;
  }

  private specialBanner(u: Unit) {
    const m = this.match!;
    const ally = u.team === m.myTeam;
    const b = document.createElement('div');
    b.className = `special-banner ${ally ? '' : 'enemy'}`;
    const live = this.hud.querySelectorAll('.special-banner').length;
    if (live) b.style.marginTop = `${live * 64}px`;
    b.style.setProperty('--c', u.def.color);
    b.innerHTML = `<img src="${this.portraits[u.def.id]}" /><div><small>${u.def.name}</small><b>${u.def.special.name}</b></div>`;
    this.hud.appendChild(b);
    setTimeout(() => b.remove(), 1500);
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
    const units = [...b.battle.units].sort((x, y) => y.damageDealt - x.damageDealt);
    const maxD = Math.max(1, ...units.map((u) => u.damageDealt));
    const mvp = units[0];
    this.clearLayer();
    const s = document.createElement('div');
    s.className = 'screen dim';
    const title = over ? (m.score[0] > m.score[1] ? 'Victory' : 'Defeat') : draw ? 'Draw' : iWon ? 'Round won' : 'Round lost';
    const cls = over ? (m.score[0] > m.score[1] ? 'win' : 'lose') : draw ? 'draw' : iWon ? 'win' : 'lose';
    s.innerHTML = `
      <h1 class="result-title ${cls}">${title}</h1>
      <div class="result-sub">${over ? 'Match over' : `Round ${m.round}`} · ${m.score[0]} – ${m.score[1]}</div>
      <div class="dmg-list">${units
        .map(
          (u) => `<div class="dmg-row"><img src="${this.portraits[u.def.id]}" />
          <div class="dmg-bar ${u.team === m.myTeam ? 'ally' : 'enemy'}"><i style="width:${(u.damageDealt / maxD) * 100}%"></i></div>
          <span>${u.damageDealt}${u === mvp ? '<span class="mvp">MVP</span>' : ''}${u.healingDone > 50 ? ` <span style="color:#7dff9a">+${u.healingDone}</span>` : ''}</span></div>`,
        )
        .join('')}</div>
      <div class="menu">${
        over
          ? `<button class="btn" data-a="rematch">${m.mode === 'online' ? 'Rematch' : 'Play again'}</button><button class="btn ghost" data-a="menu">Main menu</button>`
          : `<button class="btn" data-a="next">Next round</button>`
      }</div>`;
    s.addEventListener('click', (e) => {
      const a = (e.target as HTMLElement).closest('[data-a]')?.getAttribute('data-a');
      if (!a) return;
      sfx.play('click');
      if (a === 'next') this.nextRound();
      if (a === 'menu') this.showMenu();
      if (a === 'rematch') this.requestRematch(s);
    });
    this.layer.appendChild(s);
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
