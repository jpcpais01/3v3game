/**
 * "The Skyforge": dusk forge island. Everything that moves or glows is done here:
 *  - flowing lava in the map's channels and falls (found from the base colour, animated in world space)
 *  - gates with travelling rune light, pulsing crystals, an energy veil and team-coloured lights
 *  - trees that sway, glowing ember cracks and falling autumn leaves
 *  - molten crucibles, statue and anvil with breathing cracks
 *  - floating islets (some carrying broken pillars) and embers rising off the lava
 */
import * as THREE from 'three';
import type { Engine } from './engine';
import type { IsletConfig, MapManifest, PropItem } from './assets';
import { loadGLB } from './assets';
import { G, srand } from './shared';
import { makeNoise } from './textures';
import { fallingPetals } from './island';
import { SUN_DIR } from './sky';

const TEAM_ENERGY = [new THREE.Color('#58b8ff'), new THREE.Color('#ff3a3a')];
let noiseTex: THREE.Texture | null = null;
const noise = () => {
  if (!noiseTex) {
    noiseTex = makeNoise(128);
    noiseTex.wrapS = noiseTex.wrapT = THREE.RepeatWrapping;
    noiseTex.needsUpdate = true;
  }
  return noiseTex;
};

export interface ForgeLook {
  /** treat orange-hot texels as flowing lava (map, crucibles) instead of breathing cracks */
  lava?: boolean;
  /** gates: runes and crystals light up with a wave travelling upward, tinted with this colour */
  energy?: THREE.Color;
  /** blue crystal texels pulse */
  crystals?: boolean;
  /** only texels below this fraction of the height glow (tree trunks, not the orange leaves) */
  glowBelow?: number;
  /** wind sway strength (fraction of the height at the top) */
  sway?: number;
  /** leaf hue shift in turns */
  hue?: number;
  heat?: number;
  phase?: number;
}

/**
 * Patches a standard material so hot (orange) and cold (blue) painted texels glow and move.
 * The model's local Y range is needed for height-based effects.
 */
export function forgeMaterial(src: THREE.Material, look: ForgeLook, yMin: number, yRange: number): THREE.MeshStandardMaterial {
  const mat = (src as THREE.MeshStandardMaterial).clone();
  const u = {
    uFgNoise: { value: noise() },
    uHeat: { value: look.heat ?? 1.6 },
    uPhase: { value: look.phase ?? 0 },
    uEnergy: { value: look.energy ?? new THREE.Color(1, 1, 1) },
    uYMin: { value: yMin },
    uYRange: { value: yRange },
    uSway: { value: look.sway ?? 0 },
    uHue: { value: look.hue ?? 0 },
    uGlowBelow: { value: look.glowBelow ?? 2 },
  };
  mat.userData.forge = u;
  const defs = [look.lava ? '#define FG_LAVA' : '', look.energy ? '#define FG_ENERGY' : '', look.crystals ? '#define FG_CRYSTAL' : '', look.sway ? '#define FG_SWAY' : '', look.hue ? '#define FG_HUE' : ''].join('\n');
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u, { uTime: G.uTime });
    sh.vertexShader = sh.vertexShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
        ${defs}
        uniform float uTime; uniform float uYMin; uniform float uYRange; uniform float uSway; uniform float uPhase;
        varying vec3 vFgW; varying vec3 vFgN; varying float vFgY;`,
      )
      .replace(
        '#include <begin_vertex>',
        /* glsl */ `#include <begin_vertex>
        vFgY = clamp((transformed.y - uYMin) / uYRange, 0.0, 1.0);
        #ifdef FG_SWAY
        {
          float k = vFgY * vFgY;
          float gust = 0.65 + 0.35 * sin(uTime * 0.41 + uPhase);
          float a = uSway * uYRange;
          transformed.x += (sin(uTime * 1.05 + uPhase) * 0.8 + sin(uTime * 2.2 + uPhase * 1.7) * 0.25) * a * k * gust;
          transformed.z += cos(uTime * 0.83 + uPhase * 1.3) * 0.6 * a * k * gust;
          // leaf flutter in the crown
          float leaf = smoothstep(0.5, 0.8, vFgY);
          vec3 p = transformed / uYRange * 14.0;
          transformed += leaf * a * 0.12 * vec3(sin(uTime * 5.1 + p.y + p.z + uPhase), sin(uTime * 4.3 + p.x * 1.3) * 0.5, cos(uTime * 4.7 + p.x + p.y));
        }
        #endif`,
      )
      .replace(
        '#include <worldpos_vertex>',
        /* glsl */ `#include <worldpos_vertex>
        vFgW = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vFgN = normalize(mat3(modelMatrix) * objectNormal);`,
      );
    sh.fragmentShader = sh.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
        ${defs}
        uniform float uTime; uniform sampler2D uFgNoise; uniform float uHeat; uniform float uPhase; uniform vec3 uEnergy;
        uniform float uHue; uniform float uGlowBelow;
        varying vec3 vFgW; varying vec3 vFgN; varying float vFgY;
        vec3 fgHue(vec3 c, float h){
          const mat3 toYIQ = mat3(0.299, 0.596, 0.211, 0.587, -0.274, -0.523, 0.114, -0.322, 0.312);
          const mat3 toRGB = mat3(1.0, 1.0, 1.0, 0.956, -0.272, -1.106, 0.621, -0.647, 1.703);
          vec3 yiq = toYIQ * c; float a = h * 6.2831853; float cs = cos(a), sn = sin(a);
          yiq.yz = vec2(yiq.y * cs - yiq.z * sn, yiq.y * sn + yiq.z * cs);
          return max(toRGB * yiq, 0.0);
        }`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        /* glsl */ `#include <emissivemap_fragment>
        {
          vec3 fc = diffuseColor.rgb;
          float hot = smoothstep(0.50, 0.85, fc.r) * smoothstep(0.42, 0.78, fc.r - fc.b);
          float cold = smoothstep(0.45, 0.85, fc.b) * smoothstep(0.3, 0.65, fc.b - fc.r);
          hot *= 1.0 - smoothstep(uGlowBelow - 0.08, uGlowBelow, vFgY);
          #ifdef FG_HUE
            float leafy = smoothstep(uGlowBelow - 0.1, uGlowBelow + 0.05, vFgY);
            diffuseColor.rgb = mix(diffuseColor.rgb, fgHue(diffuseColor.rgb, uHue), leafy);
          #endif
          #ifdef FG_LAVA
            float flatK = smoothstep(0.35, 0.75, vFgN.y);
            vec2 q1 = vFgW.xz * 0.045 + vec2(uTime * 0.011, uTime * 0.006);
            vec2 q2 = vFgW.xz * 0.12 - vec2(uTime * 0.017, -uTime * 0.012);
            float nf = texture2D(uFgNoise, q1).r * 0.62 + texture2D(uFgNoise, q2).r * 0.62;
            // on the cliffs the lava runs down
            float nv = texture2D(uFgNoise, vec2((vFgW.x + vFgW.z) * 0.07, vFgW.y * 0.05 + uTime * 0.075)).r * 1.25;
            float n = mix(nv, nf, flatK);
            // slow drifting crust plates, bright seams between them
            float cell = texture2D(uFgNoise, vFgW.xz * 0.06 + vec2(uTime * 0.006, uTime * 0.0035)).g;
            float seams = mix(1.0, mix(0.3, 1.2, smoothstep(0.2, 0.52, cell)), flatK);
            vec3 lc = mix(vec3(0.42, 0.02, 0.0), vec3(1.0, 0.22, 0.01), smoothstep(0.38, 0.7, n));
            lc = mix(lc, vec3(1.0, 0.62, 0.18), smoothstep(0.78, 1.05, n));
            float pulse = 0.86 + 0.14 * sin(uTime * 1.6 + n * 9.0);
            diffuseColor.rgb = mix(diffuseColor.rgb, lc * 0.3, hot);
            totalEmissiveRadiance += lc * hot * seams * pulse * uHeat;
          #else
            float breathe = 0.72 + 0.28 * sin(uTime * 1.25 + uPhase + vFgW.y * 0.9) + 0.08 * sin(uTime * 7.3 + uPhase * 3.0);
            totalEmissiveRadiance += fc * hot * breathe * uHeat;
          #endif
          #ifdef FG_ENERGY
            // runes light up in a wave that climbs the gate, the keystone crystal breathes
            float e = max(cold, smoothstep(0.45, 0.8, fc.r) * smoothstep(0.35, 0.7, fc.r - fc.g));
            float wave = pow(0.5 + 0.5 * sin(uTime * 2.3 - vFgY * 10.0 + uPhase), 3.0);
            float breath = 0.75 + 0.25 * sin(uTime * 1.1 + uPhase);
            float core = smoothstep(0.72, 0.9, vFgY);
            totalEmissiveRadiance += mix(fc, uEnergy, 0.4) * e * (0.9 + 2.6 * wave + 1.6 * core) * breath * uHeat;
          #endif
          #ifdef FG_CRYSTAL
            float tw = 0.75 + 0.25 * sin(uTime * 1.7 + vFgW.x * 0.7 + vFgW.z * 0.4) + 0.15 * sin(uTime * 5.0 + vFgW.y * 3.0);
            totalEmissiveRadiance += fc * cold * tw * 1.6;
          #endif
        }`,
      );
  };
  mat.customProgramCacheKey = () => 'forge' + defs;
  return mat;
}

/** Normalised copy of a prop: one mesh group whose base sits on y=0 and height is `height` world units. */
function place(src: THREE.Object3D, height: number) {
  const g = src.clone(true);
  g.updateMatrixWorld(true);
  const bb = new THREE.Box3().setFromObject(g);
  const s = height / (bb.max.y - bb.min.y);
  const holder = new THREE.Group();
  g.position.set(-(bb.min.x + bb.max.x) / 2 * s, -bb.min.y * s, -(bb.min.z + bb.max.z) / 2 * s);
  g.scale.setScalar(s);
  holder.add(g);
  return { holder, inner: g, bb };
}

interface Flicker {
  light: THREE.PointLight;
  base: number;
  phase: number;
  kind: 'fire' | 'energy';
}

export class Skyforge {
  root = new THREE.Group();
  /** molten surfaces (sparks and smoke come off them) */
  crucibles: THREE.Vector3[] = [];
  crystals: THREE.Vector3[] = [];
  private lights: Flicker[] = [];
  private islets: THREE.Object3D[] = [];
  private veils: THREE.Mesh[] = [];
  private nearGate?: { obj: THREE.Object3D; top: THREE.Vector3 };

  constructor(private engine: Engine) {}

  async build(map: MapManifest, mapObj: THREE.Object3D, sun: THREE.DirectionalLight, hemi: THREE.HemisphereLight) {
    const q = this.engine.quality;
    const r = this.engine.renderer;
    mapObj.updateMatrixWorld(true);
    const toWorld = (p: [number, number, number]) => new THREE.Vector3(...p).applyMatrix4(mapObj.matrixWorld);
    const S = map.scale ?? 1;

    // ── lighting: cool dusk key from the front-left, warm lava bounce from below ──
    sun.color.set('#ffc6a3');
    sun.intensity = 2.25;
    sun.position.copy(SUN_DIR).multiplyScalar(30);
    const sc = sun.shadow.camera;
    sc.left = sc.bottom = -13;
    sc.right = sc.top = 13;
    sc.updateProjectionMatrix();
    hemi.color.set('#8c86e0');
    hemi.groundColor.set('#b0532a');
    hemi.intensity = 1.05;
    this.engine.scene.environmentIntensity = 0.75;

    // ── the map itself: flowing lava, pulsing crystals ──
    mapObj.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      m.geometry.computeBoundingBox();
      const bb = m.geometry.boundingBox!;
      m.material = forgeMaterial(m.material as THREE.Material, { lava: true, crystals: true, heat: 1.7 }, bb.min.y, bb.max.y - bb.min.y);
    });

    // ── props ──
    const cache = new Map<string, Promise<THREE.Group>>();
    const get = (f: string) => {
      if (!cache.has(f)) cache.set(f, loadGLB(r, f));
      return cache.get(f)!;
    };
    const rnd = srand(911);
    const canopies: { center: THREE.Vector3; radius: number; top: number }[] = [];
    const leafHues: number[] = [];
    await Promise.all(
      (map.props ?? []).map(async (p: PropItem, i) => {
        const src = await get(p.file).catch((e) => (console.warn('prop failed', p.file, e), null));
        if (!src) return;
        const kind = p.kind ?? 'static';
        // per-copy variation: a little size and turn
        const vary = kind === 'gate' ? 1 : 0.94 + rnd() * 0.12;
        const h = p.height * S * vary;
        const { holder, inner, bb } = place(src, h);
        const base = toWorld(p.pos);
        holder.position.copy(base);
        // sink root flares and uneven bases into the ground so nothing looks perched
        holder.position.y -= h * (p.sink ?? (kind === 'tree' ? 0.09 : 0.015));
        holder.rotation.y = THREE.MathUtils.degToRad((p.rotY ?? 0) + (kind === 'gate' ? 0 : (rnd() - 0.5) * 16));
        if (p.mirror) holder.scale.x = -1;
        const phase = rnd() * 6.28;
        const hue = kind === 'tree' ? (rnd() - 0.5) * 0.06 : 0;
        const look = {
          gate: { energy: TEAM_ENERGY[p.team ?? 0], heat: 1.3, phase },
          tree: { sway: 0.035, glowBelow: 0.5, heat: 1.5, phase, hue },
          crucible: { lava: true, heat: 1.9, phase },
          statue: { heat: 1.4, phase },
          static: { heat: 1.2, phase },
        }[kind];
        inner.traverse((o) => {
          const m = o as THREE.Mesh;
          if (!m.isMesh) return;
          m.castShadow = true;
          m.receiveShadow = true;
          m.material = forgeMaterial(m.material as THREE.Material, look, bb.min.y, bb.max.y - bb.min.y);
          if (p.mirror) (m.material as THREE.Material).side = THREE.DoubleSide;
        });
        this.root.add(holder);
        holder.updateMatrixWorld(true);
        const at = (fy: number, fz = 0) => new THREE.Vector3(0, h * fy, fz * h).applyMatrix4(holder.matrixWorld);
        if (kind === 'crucible') {
          const top = at(0.95);
          this.crucibles.push(top);
          this.addLight('#ff7a2a', 9, 7, top.clone().setY(top.y + 0.8), 'fire', phase);
        } else if (kind === 'gate') {
          const team = p.team ?? 0;
          this.addLight(`#${TEAM_ENERGY[team].getHexString()}`, 16, 10, at(0.82, 0.12), 'energy', phase);
          this.addVeil(holder, h, team, phase);
          // the gate nearest the camera hides when the camera drops in front of it (menu hero shot)
          if (team === 0) this.nearGate = { obj: holder, top: at(1) };
        } else if (kind === 'tree') {
          canopies.push({ center: at(0.78), radius: h * 0.32, top: h });
          leafHues.push(hue);
        }
        void i;
      }),
    );

    // lava glow on the heroes from the channels left and right of the board
    if (q.tier === 'high') {
      this.addLight('#ff6a1e', 7, 12, toWorld([-0.47, 0.3, -0.05]), 'fire', 1.3);
      this.addLight('#ff6a1e', 7, 12, toWorld([0.47, 0.3, -0.05]), 'fire', 4.1);
    }

    // crystals painted into the map
    for (const c of [[0.244, 0.3, -0.686], [0.49, 0.3, -0.67], [0.57, 0.3, 0.01], [-0.73, 0.3, 0.218]] as [number, number, number][]) this.crystals.push(toWorld(c));

    // falling autumn leaves
    if (canopies.length) {
      this.root.add(fallingPetals(canopies, q, (map.groundY ?? 0) - 9, leafHues, ['#ff7a2a', '#e8461e', '#ffb03a', '#c9301a', '#ff9440'], 0.35));
    }
    this.root.add(this.embers(map, toWorld));
    if (map.islets) {
      this.islets = await modelIslets(map.islets, get, rnd);
      this.root.add(...this.islets);
    }
  }

  private addLight(color: THREE.ColorRepresentation, intensity: number, distance: number, pos: THREE.Vector3, kind: Flicker['kind'], phase: number) {
    if (!this.engine.quality.pointLights) return;
    const light = new THREE.PointLight(color, intensity, distance, 1.6);
    light.position.copy(pos);
    this.root.add(light);
    this.lights.push({ light, base: intensity, phase, kind });
  }

  /** a shimmering sheet of energy in the gate opening */
  private addVeil(gate: THREE.Object3D, h: number, team: number, phase: number) {
    const mat = new THREE.ShaderMaterial({
      uniforms: { uTime: G.uTime, uCol: { value: TEAM_ENERGY[team] }, uNoise: { value: noise() }, uPhase: { value: phase } },
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */ `varying vec2 vUv; varying vec3 vW; void main(){ vUv = uv; vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
      fragmentShader: /* glsl */ `
        uniform float uTime; uniform vec3 uCol; uniform sampler2D uNoise; uniform float uPhase; varying vec2 vUv; varying vec3 vW;
        void main(){
          vec2 p = vUv;
          // arch-shaped opening: straight sides, round top
          vec2 c = vec2(0.5, 0.66);
          float inside = p.y < c.y ? 1.0 - smoothstep(0.42, 0.5, abs(p.x - 0.5)) : 1.0 - smoothstep(0.84, 1.0, length((p - c) / vec2(0.5, 0.34)));
          vec2 sw = vec2(p.x * 1.4 + sin(p.y * 6.0 + uTime * 0.7 + uPhase) * 0.08, p.y * 1.1 - uTime * 0.12);
          float n = texture2D(uNoise, sw).r * 0.7 + texture2D(uNoise, sw * 2.3 + vec2(uTime * 0.05, 0.0)).b * 0.5;
          float streak = pow(texture2D(uNoise, vec2(p.x * 3.0, p.y * 0.4 - uTime * 0.25)).g, 2.0);
          float edge = smoothstep(0.25, 0.48, abs(p.x - 0.5)) * 0.8 + smoothstep(0.5, 0.0, p.y) * 0.5;
          float a = inside * (0.02 + n * 0.1 + streak * 0.14 + edge * 0.1) * (0.8 + 0.2 * sin(uTime * 1.1 + uPhase));
          gl_FragColor = vec4(uCol * a * 1.5, 1.0);
        }`,
    });
    const veil = new THREE.Mesh(new THREE.PlaneGeometry(h * 0.5, h * 0.76), mat);
    veil.position.set(0, h * 0.38, 0);
    veil.renderOrder = 3;
    gate.add(veil);
    this.veils.push(veil);
  }

  /** GPU embers rising off the lava ring around the board and the crucibles */
  private embers(map: MapManifest, toWorld: (p: [number, number, number]) => THREE.Vector3): THREE.Points {
    const q = this.engine.quality;
    const count = q.tier === 'low' ? 70 : q.tier === 'medium' ? 140 : 240;
    const rnd = srand(5150);
    const pos = new Float32Array(count * 3);
    const seed = new Float32Array(count * 4);
    // the lava channel runs around the platform
    const x0 = -0.475, x1 = 0.475, z0 = -0.62, z1 = 0.55;
    const per = 2 * (x1 - x0) + 2 * (z1 - z0);
    for (let i = 0; i < count; i++) {
      let p: THREE.Vector3;
      if (i % 6 === 0 && this.crucibles.length) p = this.crucibles[(i / 6) % this.crucibles.length | 0].clone();
      else {
        let d = rnd() * per;
        let x: number, z: number;
        if (d < x1 - x0) (x = x0 + d), (z = z0);
        else if ((d -= x1 - x0) < z1 - z0) (x = x1), (z = z0 + d);
        else if ((d -= z1 - z0) < x1 - x0) (x = x1 - d), (z = z1);
        else (d -= x1 - x0), (x = x0), (z = z1 - d);
        p = toWorld([x, 0.24, z]);
      }
      pos.set([p.x, p.y, p.z], i * 3);
      seed.set([rnd(), rnd(), rnd(), 3 + rnd() * 4], i * 4);
    }
    void map;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 4));
    const mat = new THREE.ShaderMaterial({
      uniforms: { uTime: G.uTime, uScale: { value: this.engine.renderer.getPixelRatio() * 220 } },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */ `
        uniform float uTime; uniform float uScale; attribute vec4 aSeed; varying float vA; varying float vHot;
        void main(){
          float L = aSeed.w;
          float t = mod(uTime + aSeed.x * L, L);
          float k = t / L;
          vec3 p = position;
          p.y += t * (0.55 + aSeed.y * 0.6);
          p.x += sin(t * (1.3 + aSeed.z * 1.5) + aSeed.x * 30.0) * 0.35 * k + t * 0.12;
          p.z += cos(t * (1.1 + aSeed.y) + aSeed.z * 20.0) * 0.3 * k;
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          gl_Position = projectionMatrix * mv;
          float flick = 0.65 + 0.35 * sin(uTime * (9.0 + aSeed.z * 8.0) + aSeed.x * 40.0);
          vA = smoothstep(0.0, 0.08, k) * (1.0 - smoothstep(0.55, 1.0, k)) * flick;
          vHot = 1.0 - k;
          gl_PointSize = uScale * (0.05 + aSeed.z * 0.05) / -mv.z;
        }`,
      fragmentShader: /* glsl */ `
        varying float vA; varying float vHot;
        void main(){
          float d = length(gl_PointCoord - 0.5);
          float a = smoothstep(0.5, 0.0, d);
          vec3 col = mix(vec3(1.0, 0.25, 0.04), vec3(1.0, 0.85, 0.45), vHot);
          gl_FragColor = vec4(col * a * vA * 2.2, 1.0);
        }`,
    });
    const pts = new THREE.Points(geo, mat);
    pts.frustumCulled = false;
    pts.renderOrder = 4;
    return pts;
  }

  update(t: number, camera?: THREE.Camera) {
    if (this.nearGate && camera) {
      const c = camera.position;
      const g = this.nearGate;
      const d = c.distanceTo(g.top);
      g.obj.visible = !(d < 9 || (c.y < g.top.y + 4 && c.z < g.top.z + 14));
    }
    for (const f of this.lights) {
      const ph = f.phase;
      f.light.intensity =
        f.kind === 'fire'
          ? f.base * (0.85 + Math.sin(t * 11 + ph) * 0.07 + Math.sin(t * 23.7 + ph * 2) * 0.05 + Math.sin(t * 3.3 + ph) * 0.06)
          : f.base * (0.75 + 0.25 * Math.sin(t * 1.1 + ph)) * (0.85 + 0.15 * Math.pow(0.5 + 0.5 * Math.sin(t * 2.3 + ph), 3));
    }
    bobIslets(this.islets, t);
  }
}

/** Floating islets from models: varied size and turn, optional riders (e.g. broken pillars) standing on top. */
export async function modelIslets(cfg: IsletConfig, get: (f: string) => Promise<THREE.Group>, rnd: () => number): Promise<THREE.Object3D[]> {
  const files = cfg.files ?? (cfg.file ? [cfg.file] : []);
  const srcs = (await Promise.all(files.map((f) => get(f).catch(() => null)))).filter((g): g is THREE.Group => !!g);
  if (!srcs.length) return [];
  const riders = await Promise.all((cfg.riders ?? []).map((r) => get(r.file).then((g) => ({ g, h: r.height })).catch(() => null)));
  const ray = new THREE.Raycaster();
  const out: THREE.Object3D[] = [];
  const n = cfg.spots?.length ?? cfg.count;
  const dress = (inner: THREE.Object3D, bb: THREE.Box3) =>
    inner.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      m.castShadow = false;
      m.receiveShadow = false;
      if (cfg.glow) m.material = forgeMaterial(m.material as THREE.Material, { heat: 1.6, phase: rnd() * 6.28 }, bb.min.y, bb.max.y - bb.min.y);
    });
  for (let i = 0; i < n; i++) {
    const spot = cfg.spots?.[i];
    const a = (i / n) * Math.PI * 2 + rnd() * 0.5;
    const d = 16 + rnd() * 12 + (i % 2) * 5;
    const h = spot ? spot[3] : 2.2 + rnd() * 3.2 + (i < riders.length ? 1.5 : 0);
    const { holder, inner, bb } = place(srcs[i % srcs.length], h);
    if (spot) holder.position.set(spot[0], spot[1], spot[2]);
    else holder.position.set(Math.cos(a) * d, -3 - rnd() * 9 + (i % 3 === 0 ? 4 : 0), Math.sin(a) * d - 3);
    holder.rotation.y = rnd() * 6.28;
    dress(inner, bb);
    const r = riders[i];
    if (r) {
      // stand the rider on the islet's top surface
      holder.updateMatrixWorld(true);
      ray.set(new THREE.Vector3(0, h + 5, 0).applyMatrix4(holder.matrixWorld), new THREE.Vector3(0, -1, 0));
      const hit = ray.intersectObject(inner, true)[0];
      const top = hit ? holder.worldToLocal(hit.point.clone()).y : h * 0.7;
      const rp = place(r.g, h * r.h);
      rp.holder.position.y = top - 0.05 * h;
      rp.holder.rotation.y = rnd() * 6.28;
      dress(rp.inner, rp.bb);
      holder.add(rp.holder);
    }
    holder.userData.baseY = holder.position.y;
    holder.userData.phase = rnd() * 6.28;
    out.push(holder);
  }
  return out;
}

export function bobIslets(islets: THREE.Object3D[], t: number) {
  for (const m of islets) {
    m.position.y = (m.userData.baseY as number) + Math.sin(t * 0.33 + (m.userData.phase as number)) * 0.55;
    m.rotation.y += 0.0005;
  }
}
