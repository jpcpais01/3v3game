import * as THREE from 'three';
import {
  BloomEffect,
  EffectComposer,
  EffectPass,
  RenderPass,
  ToneMappingEffect,
  ToneMappingMode,
  VignetteEffect,
  SMAAEffect,
  SMAAPreset,
  HueSaturationEffect,
  BrightnessContrastEffect,
} from 'postprocessing';
import { detectTier, qualityFor, type QualitySettings, type Tier } from './quality';

export type FrameFn = (dt: number, time: number) => void;

/**
 * Owns the WebGL renderer, camera rig, post-processing chain and the frame loop.
 * Keeps frame time in budget with dynamic resolution.
 */
export class Engine {
  renderer: THREE.WebGLRenderer;
  scene = new THREE.Scene();
  camera: THREE.PerspectiveCamera;
  composer: EffectComposer | null = null;
  quality: QualitySettings;
  time = 0;
  /** world-space point the camera orbits around */
  target = new THREE.Vector3(0, 0, 0.4);
  yaw = 0;
  pitch = THREE.MathUtils.degToRad(47);
  distance = 28;
  /** extra zoom factor animated by the game (battle push-in etc.) */
  zoom = 1;
  private zoomGoal = 1;
  private shakeAmp = 0;
  private frameFns: FrameFn[] = [];
  private pixelRatio = 1;
  private frameTimes: number[] = [];
  private lastAdjust = 0;
  private bloom: BloomEffect | null = null;
  private vignette: VignetteEffect | null = null;
  private flashLevel = 0;
  private bc: BrightnessContrastEffect | null = null;
  timeScale = 1;
  private yawGoal = 0;
  orbit = false;
  /** optional smoothed camera goals (menu hero shot ↔ board view) */
  pitchGoal: number | null = null;
  targetGoal: THREE.Vector3 | null = null;

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: false,
      powerPreference: 'high-performance',
      stencil: false,
      depth: true,
      alpha: false,
    });
    const tier = detectTier(this.renderer.getContext() as WebGL2RenderingContext);
    this.quality = qualityFor(tier);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = this.quality.softShadows ? THREE.PCFSoftShadowMap : THREE.PCFShadowMap;
    this.camera = new THREE.PerspectiveCamera(40, 1, 0.5, 400);
    this.pixelRatio = Math.min(window.devicePixelRatio || 1, this.quality.maxPixelRatio);
    this.setupPost();
    this.resize();
    window.addEventListener('resize', () => this.resize());
    window.visualViewport?.addEventListener('resize', () => this.resize());
  }

  setTier(tier: Tier) {
    localStorage.setItem('3v3.quality', tier);
    location.reload();
  }

  private setupPost() {
    const q = this.quality;
    if (this.composer) this.composer.dispose();
    this.renderer.toneMapping = THREE.NoToneMapping;
    const composer = new EffectComposer(this.renderer, {
      frameBufferType: THREE.HalfFloatType,
      multisampling: Math.min(q.msaa, this.renderer.capabilities.maxSamples),
    });
    composer.addPass(new RenderPass(this.scene, this.camera));
    const effects = [];
    if (q.bloom) {
      this.bloom = new BloomEffect({
        mipmapBlur: true,
        luminanceThreshold: 0.82,
        luminanceSmoothing: 0.25,
        intensity: 1.15,
        radius: 0.72,
        levels: q.tier === 'low' ? 5 : 7,
      });
      effects.push(this.bloom);
    }
    this.bc = new BrightnessContrastEffect({ brightness: 0, contrast: 0.06 });
    effects.push(this.bc);
    effects.push(new HueSaturationEffect({ saturation: 0.12 }));
    effects.push(new ToneMappingEffect({ mode: ToneMappingMode.ACES_FILMIC }));
    this.vignette = new VignetteEffect({ offset: 0.32, darkness: 0.52 });
    effects.push(this.vignette);
    if (q.msaa === 0) effects.push(new SMAAEffect({ preset: SMAAPreset.MEDIUM }));
    composer.addPass(new EffectPass(this.camera, ...effects));
    this.composer = composer;
  }

  resize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.renderer.setPixelRatio(this.pixelRatio);
    this.renderer.setSize(w, h, false);
    this.composer?.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.fitCamera();
  }

  /** Fit the board (about 11 x 11 units incl. margin) to the screen. */
  private fitCamera() {
    const aspect = this.camera.aspect;
    const portrait = aspect < 1;
    this.camera.fov = portrait ? 42 : 34;
    const vfov = THREE.MathUtils.degToRad(this.camera.fov);
    const hfov = 2 * Math.atan(Math.tan(vfov / 2) * aspect);
    const halfW = 5.35;
    const halfH = 5.9; // projected board depth incl. HUD margins
    const dW = halfW / Math.tan(hfov / 2);
    const dH = halfH / Math.tan(vfov / 2);
    this.distance = Math.max(dW, dH * (portrait ? 0.9 : 1));
    this.camera.updateProjectionMatrix();
  }

  onFrame(fn: FrameFn) {
    this.frameFns.push(fn);
    return () => {
      this.frameFns = this.frameFns.filter((f) => f !== fn);
    };
  }

  shake(amount: number) {
    this.shakeAmp = Math.min(0.6, Math.max(this.shakeAmp, amount));
  }

  /** Brief exposure pulse; negative values darken (e.g. an eclipse). */
  flash(amount: number) {
    if (Math.abs(amount) > Math.abs(this.flashLevel)) this.flashLevel = amount;
  }

  /** board view (default) or a custom shot */
  setShot(pitchDeg = 47, target = new THREE.Vector3(0, 0, 0.4), instant = false) {
    this.pitchGoal = THREE.MathUtils.degToRad(pitchDeg);
    this.targetGoal = target;
    if (instant) {
      this.pitch = this.pitchGoal;
      this.target.copy(target);
    }
  }

  setZoom(z: number) {
    this.zoomGoal = z;
  }

  setYaw(y: number, instant = false) {
    this.yawGoal = y;
    if (instant) this.yaw = y;
  }

  /** one engine frame (exposed for the deterministic capture harness) */
  frame(raw: number) {
    const dt = raw * this.timeScale;
    this.time += dt;
    for (const fn of this.frameFns) fn(dt, this.time);
    this.updateCamera(raw);
    if (this.composer) this.composer.render(raw);
    else this.renderer.render(this.scene, this.camera);
  }

  start() {
    let last = performance.now();
    const w = window as unknown as { __manual?: boolean };
    const loop = (now: number) => {
      const raw = Math.min(0.1, (now - last) / 1000);
      last = now;
      if (!w.__manual) {
        this.trackPerformance(raw * 1000, now);
        this.frame(raw);
      }
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }

  private updateCamera(dt: number) {
    this.zoom += (this.zoomGoal - this.zoom) * Math.min(1, dt * 2.5);
    if (this.orbit) this.yawGoal = Math.sin(this.time * 0.12) * 0.22;
    this.yaw += (this.yawGoal - this.yaw) * Math.min(1, dt * 3);
    const kc = 1 - Math.exp(-dt * 3.2);
    if (this.pitchGoal !== null) this.pitch += (this.pitchGoal - this.pitch) * kc;
    if (this.targetGoal) this.target.lerp(this.targetGoal, kc);
    const d = this.distance * this.zoom;
    const cp = Math.cos(this.pitch);
    const pos = new THREE.Vector3(Math.sin(this.yaw) * cp * d, Math.sin(this.pitch) * d, Math.cos(this.yaw) * cp * d).add(this.target);
    if (this.shakeAmp > 0.001) {
      const t = this.time * 60;
      pos.x += Math.sin(t * 1.3) * this.shakeAmp * 0.5;
      pos.y += Math.sin(t * 1.7 + 1) * this.shakeAmp * 0.4;
      pos.z += Math.cos(t * 1.1) * this.shakeAmp * 0.3;
      this.shakeAmp *= Math.exp(-dt * 7);
    }
    this.camera.position.copy(pos);
    this.camera.lookAt(this.target);
    if (this.bc) {
      this.flashLevel *= Math.exp(-dt * 6);
      this.bc.brightness = this.flashLevel * 0.25;
    }
  }

  /** Dynamic resolution: keep ~55-60 fps by scaling the render resolution. */
  private trackPerformance(ms: number, now: number) {
    this.frameTimes.push(ms);
    if (this.frameTimes.length > 90) this.frameTimes.shift();
    if (now - this.lastAdjust < 1500 || this.frameTimes.length < 60) return;
    const sorted = [...this.frameTimes].sort((a, b) => a - b);
    const p50 = sorted[Math.floor(sorted.length * 0.5)];
    const maxPR = Math.min(window.devicePixelRatio || 1, this.quality.maxPixelRatio);
    let pr = this.pixelRatio;
    if (p50 > 19.5) pr = Math.max(this.quality.minPixelRatio * Math.min(1, window.devicePixelRatio || 1), pr * 0.85);
    else if (p50 < 15 && pr < maxPR) pr = Math.min(maxPR, pr * 1.1);
    if (Math.abs(pr - this.pixelRatio) > 0.01) {
      this.pixelRatio = pr;
      this.resize();
      this.frameTimes = [];
    }
    this.lastAdjust = now;
  }

  get fps(): number {
    if (!this.frameTimes.length) return 60;
    return 1000 / (this.frameTimes.reduce((a, b) => a + b, 0) / this.frameTimes.length);
  }

  get currentPixelRatio() {
    return this.pixelRatio;
  }

  /** Project a world position to CSS pixels. */
  toScreen(v: THREE.Vector3, out: { x: number; y: number; visible: boolean }) {
    const p = v.clone().project(this.camera);
    out.x = (p.x * 0.5 + 0.5) * window.innerWidth;
    out.y = (-p.y * 0.5 + 0.5) * window.innerHeight;
    out.visible = p.z < 1;
    return out;
  }
}
