/**
 * VFX toolkit: GPU-instanced particles (one draw call per blend mode) plus
 * shader-driven effect meshes (rings, telegraphs, lightning, slashes, shields,
 * pillars, meteors). Everything is pooled or short-lived and tuned for mobile.
 */
import * as THREE from 'three';
import type { Engine } from './engine';
import { G } from './shared';
import { makeParticleAtlas } from './textures';

export const FRAME = { glow: 0, spark: 1, smoke: 2, star: 3 } as const;

export interface PSpec {
  pos: THREE.Vector3;
  /** spawn radius (sphere) */
  spread?: number;
  /** flatten spawn sphere vertically (0 = disc) */
  spreadY?: number;
  vel?: THREE.Vector3;
  /** random speed added in a random direction */
  speed?: number;
  /** extra upward velocity */
  up?: number;
  life: [number, number];
  size: [number, number];
  color: THREE.ColorRepresentation;
  color1?: THREE.ColorRepresentation;
  alpha?: [number, number];
  gravity?: number;
  drag?: number;
  frame?: number;
  stretch?: number;
  spin?: number;
  additive?: boolean;
}

const _c0 = new THREE.Color();
const _c1 = new THREE.Color();

class ParticlePool {
  mesh: THREE.Mesh;
  private n = 0;
  private P: Float32Array; // px py pz vx vy vz age life s0 s1 rot spin grav drag stretch frame
  private C: Float32Array; // r0 g0 b0 a0 r1 g1 b1 a1
  private iPos: THREE.InstancedBufferAttribute;
  private iCol: THREE.InstancedBufferAttribute;
  private iMisc: THREE.InstancedBufferAttribute; // size rot frame stretch
  private iVel: THREE.InstancedBufferAttribute;
  private geo: THREE.InstancedBufferGeometry;
  static S = 16;

  constructor(
    public max: number,
    atlas: THREE.Texture,
    additive: boolean,
  ) {
    this.P = new Float32Array(max * ParticlePool.S);
    this.C = new Float32Array(max * 8);
    const geo = new THREE.InstancedBufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0]), 3));
    geo.setIndex([0, 1, 2, 0, 2, 3]);
    this.iPos = new THREE.InstancedBufferAttribute(new Float32Array(max * 3), 3).setUsage(THREE.DynamicDrawUsage);
    this.iCol = new THREE.InstancedBufferAttribute(new Float32Array(max * 4), 4).setUsage(THREE.DynamicDrawUsage);
    this.iMisc = new THREE.InstancedBufferAttribute(new Float32Array(max * 4), 4).setUsage(THREE.DynamicDrawUsage);
    this.iVel = new THREE.InstancedBufferAttribute(new Float32Array(max * 3), 3).setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('iPos', this.iPos);
    geo.setAttribute('iCol', this.iCol);
    geo.setAttribute('iMisc', this.iMisc);
    geo.setAttribute('iVel', this.iVel);
    geo.instanceCount = 0;
    this.geo = geo;
    const mat = new THREE.ShaderMaterial({
      uniforms: { uAtlas: { value: atlas } },
      transparent: true,
      depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      vertexShader: /* glsl */ `
        attribute vec3 iPos; attribute vec4 iCol; attribute vec4 iMisc; attribute vec3 iVel;
        varying vec4 vCol; varying vec2 vUv;
        void main(){
          vCol = iCol;
          float size = iMisc.x; float rot = iMisc.y; float frame = iMisc.z; float stretch = iMisc.w;
          vec2 cell = vec2(mod(frame, 2.0), floor(frame / 2.0));
          vUv = vec2((position.x + 0.5) * 0.5 + cell.x * 0.5, 1.0 - ((0.5 - position.y) * 0.5 + cell.y * 0.5));
          vec4 mv = viewMatrix * vec4(iPos, 1.0);
          vec2 off;
          if (stretch > 0.0) {
            vec2 v = (viewMatrix * vec4(iVel, 0.0)).xy;
            float l = length(v);
            vec2 dir = l > 1e-4 ? v / l : vec2(0.0, 1.0);
            vec2 perp = vec2(-dir.y, dir.x);
            off = perp * position.x * size + dir * position.y * size * (1.0 + stretch * l);
          } else {
            float c = cos(rot), s = sin(rot);
            off = mat2(c, s, -s, c) * position.xy * size;
          }
          mv.xy += off;
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D uAtlas; varying vec4 vCol; varying vec2 vUv;
        void main(){
          float a = texture2D(uAtlas, vUv).a * vCol.a;
          if (a < 0.004) discard;
          gl_FragColor = vec4(vCol.rgb * ${additive ? 'a' : '1.0'}, ${additive ? '1.0' : 'a'});
        }`,
    });
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = additive ? 20 : 19;
  }

  spawn(s: PSpec, count: number) {
    _c0.set(s.color);
    _c1.set(s.color1 ?? s.color);
    const a = s.alpha ?? [1, 0];
    for (let k = 0; k < count; k++) {
      if (this.n >= this.max) return;
      const i = this.n++;
      const o = i * ParticlePool.S;
      const P = this.P;
      // random point in sphere
      let x = 0,
        y = 0,
        z = 0;
      if (s.spread) {
        do {
          x = Math.random() * 2 - 1;
          y = Math.random() * 2 - 1;
          z = Math.random() * 2 - 1;
        } while (x * x + y * y + z * z > 1);
        x *= s.spread;
        y *= s.spread * (s.spreadY ?? 1);
        z *= s.spread;
      }
      P[o] = s.pos.x + x;
      P[o + 1] = s.pos.y + y;
      P[o + 2] = s.pos.z + z;
      let vx = s.vel?.x ?? 0;
      let vy = (s.vel?.y ?? 0) + (s.up ?? 0);
      let vz = s.vel?.z ?? 0;
      if (s.speed) {
        let dx, dy, dz, l;
        do {
          dx = Math.random() * 2 - 1;
          dy = Math.random() * 2 - 1;
          dz = Math.random() * 2 - 1;
          l = dx * dx + dy * dy + dz * dz;
        } while (l > 1 || l < 0.01);
        l = Math.sqrt(l);
        const sp = s.speed * (0.4 + Math.random() * 0.6);
        vx += (dx / l) * sp;
        vy += (dy / l) * sp;
        vz += (dz / l) * sp;
      }
      P[o + 3] = vx;
      P[o + 4] = vy;
      P[o + 5] = vz;
      P[o + 6] = 0;
      P[o + 7] = s.life[0] + Math.random() * (s.life[1] - s.life[0]);
      P[o + 8] = s.size[0] * (0.75 + Math.random() * 0.5);
      P[o + 9] = s.size[1] * (0.75 + Math.random() * 0.5);
      P[o + 10] = Math.random() * 6.28;
      P[o + 11] = (s.spin ?? 0) * (Math.random() - 0.5) * 2;
      P[o + 12] = s.gravity ?? 0;
      P[o + 13] = s.drag ?? 0;
      P[o + 14] = s.stretch ?? 0;
      P[o + 15] = s.frame ?? 0;
      const C = this.C;
      const c = i * 8;
      C[c] = _c0.r;
      C[c + 1] = _c0.g;
      C[c + 2] = _c0.b;
      C[c + 3] = a[0];
      C[c + 4] = _c1.r;
      C[c + 5] = _c1.g;
      C[c + 6] = _c1.b;
      C[c + 7] = a[1];
    }
  }

  update(dt: number) {
    const P = this.P;
    const C = this.C;
    const S = ParticlePool.S;
    const pos = this.iPos.array as Float32Array;
    const col = this.iCol.array as Float32Array;
    const misc = this.iMisc.array as Float32Array;
    const vel = this.iVel.array as Float32Array;
    let w = 0;
    for (let i = 0; i < this.n; i++) {
      const o = i * S;
      const age = P[o + 6] + dt;
      const life = P[o + 7];
      if (age >= life) continue;
      const drag = Math.exp(-P[o + 13] * dt);
      let vx = P[o + 3] * drag;
      let vy = P[o + 4] * drag - P[o + 12] * dt;
      let vz = P[o + 5] * drag;
      const px = P[o] + vx * dt;
      const py = P[o + 1] + vy * dt;
      const pz = P[o + 2] + vz * dt;
      const rot = P[o + 10] + P[o + 11] * dt;
      // compact into slot w
      const wo = w * S;
      if (w !== i) {
        P.copyWithin(wo, o, o + S);
        C.copyWithin(w * 8, i * 8, i * 8 + 8);
      }
      P[wo] = px;
      P[wo + 1] = py;
      P[wo + 2] = pz;
      P[wo + 3] = vx;
      P[wo + 4] = vy;
      P[wo + 5] = vz;
      P[wo + 6] = age;
      P[wo + 10] = rot;
      const t = age / life;
      const fadeIn = Math.min(1, t * 8);
      const c = w * 8;
      pos[w * 3] = px;
      pos[w * 3 + 1] = py;
      pos[w * 3 + 2] = pz;
      vel[w * 3] = vx;
      vel[w * 3 + 1] = vy;
      vel[w * 3 + 2] = vz;
      col[w * 4] = C[c] + (C[c + 4] - C[c]) * t;
      col[w * 4 + 1] = C[c + 1] + (C[c + 5] - C[c + 1]) * t;
      col[w * 4 + 2] = C[c + 2] + (C[c + 6] - C[c + 2]) * t;
      col[w * 4 + 3] = (C[c + 3] + (C[c + 7] - C[c + 3]) * t) * fadeIn;
      misc[w * 4] = P[wo + 8] + (P[wo + 9] - P[wo + 8]) * t;
      misc[w * 4 + 1] = rot;
      misc[w * 4 + 2] = P[wo + 15];
      misc[w * 4 + 3] = P[wo + 14];
      w++;
    }
    this.n = w;
    this.geo.instanceCount = w;
    if (w) {
      this.iPos.addUpdateRange(0, w * 3);
      this.iCol.addUpdateRange(0, w * 4);
      this.iMisc.addUpdateRange(0, w * 4);
      this.iVel.addUpdateRange(0, w * 3);
      this.iPos.needsUpdate = this.iCol.needsUpdate = this.iMisc.needsUpdate = this.iVel.needsUpdate = true;
    }
  }
  get count() {
    return this.n;
  }
}

/** Anything with a lifetime that updates every frame. */
export interface Fx {
  update(dt: number): boolean; // false = finished
  dispose?(): void;
}

// ───────────────────────────── shared geometry/shaders ─────────────────────────────
const PLANE = new THREE.PlaneGeometry(1, 1);
PLANE.rotateX(-Math.PI / 2);

const ringVS = `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }`;

function additiveMat(fs: string, uniforms: Record<string, THREE.IUniform>) {
  return new THREE.ShaderMaterial({ vertexShader: ringVS, fragmentShader: fs, uniforms, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
}

const RING_FS = /* glsl */ `
uniform vec3 uColor; uniform float uT; uniform float uThick; uniform float uAlpha; varying vec2 vUv;
void main(){
  float r = length(vUv - 0.5) * 2.0;
  float edge = uT; float w = uThick * (1.0 - uT * 0.6);
  float k = smoothstep(edge - w, edge, r) * (1.0 - smoothstep(edge, edge + w * 0.35, r));
  float a = k * (1.0 - uT) * uAlpha;
  gl_FragColor = vec4(uColor * a * 2.0, 1.0);
}`;

const DECAL_FS = /* glsl */ `
uniform vec3 uColor; uniform float uT; uniform float uTime; uniform float uAlpha; uniform float uFill; varying vec2 vUv;
void main(){
  vec2 p = vUv - 0.5; float r = length(p) * 2.0; float a = atan(p.y, p.x);
  if (r > 1.0) discard;
  float edge = smoothstep(0.9, 0.97, r) * (1.0 - smoothstep(0.98, 1.0, r));
  float inner = smoothstep(0.62, 0.66, r) * (1.0 - smoothstep(0.66, 0.7, r)) * (0.5 + 0.5 * step(0.5, fract(a * 8.0 / 6.2831 + uTime * 0.25)));
  float sweep = uFill * smoothstep(uT - 0.02, uT, 1.0 - r) * 0.0 + uFill * (1.0 - smoothstep(0.0, 0.04, abs(r - uT))) ;
  float fill = uFill * (0.18 + 0.12 * sin(uTime * 10.0)) * (1.0 - r * 0.4);
  float runes = (0.5 + 0.5 * sin(a * 12.0 + uTime * 3.0)) * smoothstep(0.75, 0.8, r) * (1.0 - smoothstep(0.85, 0.88, r)) * 0.6;
  float k = (edge * 1.4 + inner + fill + runes + sweep * 0.8) * uAlpha;
  // the arena floor is pale stone: keep additive light restrained so heroes stay readable
  gl_FragColor = vec4(uColor * k * 1.05, 1.0);
}`;

const PILLAR_FS = /* glsl */ `
uniform vec3 uColor; uniform float uT; uniform float uTime; varying vec2 vUv;
void main(){
  float fadeTop = 1.0 - vUv.y;
  float stripes = 0.6 + 0.4 * sin(vUv.x * 40.0 + vUv.y * 6.0 - uTime * 8.0);
  float flick = 0.8 + 0.2 * sin(uTime * 30.0);
  float life = sin(uT * 3.14159);
  float k = fadeTop * fadeTop * stripes * flick * life;
  gl_FragColor = vec4(uColor * k * 2.2, 1.0);
}`;

const SHIELD_FS = /* glsl */ `
uniform vec3 uColor; uniform float uAlpha; uniform float uTime; varying vec3 vN; varying vec3 vV; varying vec3 vP;
void main(){
  float f = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 2.2);
  vec3 q = vP * 9.0; q.y += uTime * 0.6;
  vec2 h = vec2(q.x + q.y * 0.577, q.y * 1.155);
  vec2 g = abs(fract(h) - 0.5);
  float hex = smoothstep(0.42, 0.48, max(g.x, g.y));
  float sweep = smoothstep(0.92, 1.0, sin(vP.y * 6.0 - uTime * 3.0));
  float k = (f * 1.2 + hex * 0.25 * f + sweep * 0.25) * uAlpha;
  gl_FragColor = vec4(uColor * k * 1.6, 1.0);
}`;

// ───────────────────────────── the system ─────────────────────────────

export class VFX {
  add: ParticlePool;
  alpha: ParticlePool;
  private fx: Fx[] = [];
  private atlas = makeParticleAtlas();
  private scene: THREE.Scene;
  private budget: number;

  constructor(private engine: Engine) {
    this.scene = engine.scene;
    this.budget = engine.quality.particles;
    this.add = new ParticlePool(this.budget, this.atlas, true);
    this.alpha = new ParticlePool(Math.round(this.budget * 0.4), this.atlas, false);
    this.scene.add(this.add.mesh, this.alpha.mesh);
  }

  get particleCount() {
    return this.add.count + this.alpha.count;
  }

  /** Spawn particles; count is scaled down on low tiers. */
  emit(spec: PSpec, count: number) {
    const k = this.budget < 1000 ? 0.55 : this.budget < 2000 ? 0.8 : 1;
    const n = Math.max(1, Math.round(count * k));
    (spec.additive === false ? this.alpha : this.add).spawn(spec, n);
  }

  addFx(f: Fx) {
    this.fx.push(f);
  }

  update(dt: number) {
    this.add.update(dt);
    this.alpha.update(dt);
    // Fx spawned from inside another fx's update (e.g. a slash fired by a follow callback) land in
    // this.fx while we iterate: swap the list first so they are kept, not silently dropped (dropped
    // fx were never updated or removed, leaving frozen slashes in the air for the rest of the game).
    const cur = this.fx;
    this.fx = [];
    const keep: Fx[] = [];
    for (const f of cur) {
      let alive = false;
      try { alive = f.update(dt); } catch (err) { console.warn('fx update failed', err); }
      if (alive) keep.push(f);
      else f.dispose?.();
    }
    this.fx = keep.concat(this.fx);
  }

  /** Remove every running effect and particle (between battles). */
  clear() {
    let guard = 0;
    while (this.fx.length && guard++ < 4) {
      const cur = this.fx;
      this.fx = [];
      for (const f of cur) f.dispose?.();
    }
    this.fx = [];
  }

  // ───────── building blocks ─────────

  /** Expanding ground ring (shockwave). */
  ring(pos: THREE.Vector3, color: THREE.ColorRepresentation, radius: number, dur = 0.5, thick = 0.25, y = 0.25) {
    const mat = additiveMat(RING_FS, { uColor: { value: new THREE.Color(color) }, uT: { value: 0 }, uThick: { value: thick }, uAlpha: { value: 1 } });
    const m = new THREE.Mesh(PLANE, mat);
    m.position.set(pos.x, y, pos.z);
    m.scale.setScalar(radius * 2);
    m.renderOrder = 15;
    this.scene.add(m);
    let t = 0;
    this.addFx({
      update: (dt) => {
        t += dt / dur;
        mat.uniforms.uT.value = 1 - Math.pow(1 - Math.min(1, t), 3);
        mat.uniforms.uAlpha.value = 0.6 * (1 - Math.max(0, t - 0.6) / 0.4);
        return t < 1;
      },
      dispose: () => {
        this.scene.remove(m);
        mat.dispose();
      },
    });
  }

  /** Ground telegraph / area decal with optional fill sweep. Returns a handle to end it early. */
  decal(pos: THREE.Vector3, color: THREE.ColorRepresentation, radius: number, dur: number, fill = 1, y = 0.24) {
    const mat = additiveMat(DECAL_FS, { uColor: { value: new THREE.Color(color) }, uT: { value: 0 }, uTime: G.uTime, uAlpha: { value: 0 }, uFill: { value: fill } });
    const m = new THREE.Mesh(PLANE, mat);
    m.position.set(pos.x, y, pos.z);
    m.scale.setScalar(radius * 2);
    m.renderOrder = 14;
    this.scene.add(m);
    let t = 0;
    const h = { done: false };
    this.addFx({
      update: (dt) => {
        t += dt;
        const k = t / dur;
        mat.uniforms.uT.value = Math.min(1, k);
        mat.uniforms.uAlpha.value = 0.55 * Math.min(1, t * 6) * (1 - Math.max(0, (t - dur) / 0.25));
        m.rotation.y += dt * 0.4;
        return !h.done && t < dur + 0.25;
      },
      dispose: () => {
        this.scene.remove(m);
        mat.dispose();
      },
    });
    return h;
  }

  /** Vertical light column (heals, casts, spawns). */
  pillar(pos: THREE.Vector3, color: THREE.ColorRepresentation, radius: number, height: number, dur: number) {
    const geo = new THREE.CylinderGeometry(radius, radius * 1.1, height, 24, 1, true);
    geo.translate(0, height / 2, 0);
    const mat = additiveMat(PILLAR_FS, { uColor: { value: new THREE.Color(color) }, uT: { value: 0 }, uTime: G.uTime });
    const m = new THREE.Mesh(geo, mat);
    m.position.copy(pos).setY(0.15);
    m.renderOrder = 16;
    this.scene.add(m);
    let t = 0;
    this.addFx({
      update: (dt) => {
        t += dt / dur;
        mat.uniforms.uT.value = Math.min(1, t);
        m.scale.set(1 + t * 0.3, 1, 1 + t * 0.3);
        return t < 1;
      },
      dispose: () => {
        this.scene.remove(m);
        geo.dispose();
        mat.dispose();
      },
    });
  }

  /** Camera-facing jagged lightning bolt between two points. */
  lightning(a: THREE.Vector3 | (() => THREE.Vector3), b: THREE.Vector3 | (() => THREE.Vector3), color: THREE.ColorRepresentation, dur = 0.25, width = 0.12, segs = 10) {
    const geo = new THREE.BufferGeometry();
    const N = segs + 1;
    const pos = new Float32Array(N * 2 * 3);
    const uv = new Float32Array(N * 2 * 2);
    const idx: number[] = [];
    for (let i = 0; i < segs; i++) {
      const o = i * 2;
      idx.push(o, o + 1, o + 2, o + 1, o + 3, o + 2);
    }
    for (let i = 0; i < N; i++) {
      uv.set([i / segs, 0, i / segs, 1], i * 4);
    }
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geo.setIndex(idx);
    const mat = new THREE.ShaderMaterial({
      uniforms: { uColor: { value: new THREE.Color(color) }, uA: { value: 1 } },
      vertexShader: ringVS,
      fragmentShader: /* glsl */ `uniform vec3 uColor; uniform float uA; varying vec2 vUv;
        void main(){ float d = abs(vUv.y - 0.5) * 2.0; float core = 1.0 - smoothstep(0.0, 0.25, d); float glow = (1.0 - d) * 0.6;
          gl_FragColor = vec4((uColor * glow + vec3(1.0) * core) * uA * 2.0, 1.0); }`,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    const m = new THREE.Mesh(geo, mat);
    m.frustumCulled = false;
    m.renderOrder = 21;
    this.scene.add(m);
    const cam = this.engine.camera;
    const pts: THREE.Vector3[] = Array.from({ length: N }, () => new THREE.Vector3());
    const get = (v: THREE.Vector3 | (() => THREE.Vector3)) => (typeof v === 'function' ? v() : v);
    const reshape = () => {
      const A = get(a);
      const B = get(b);
      const len = A.distanceTo(B);
      for (let i = 0; i < N; i++) {
        const t = i / segs;
        pts[i].lerpVectors(A, B, t);
        if (i > 0 && i < segs) {
          const j = len * 0.09 * Math.sin(t * Math.PI);
          pts[i].x += (Math.random() - 0.5) * j * 2;
          pts[i].y += (Math.random() - 0.5) * j * 2;
          pts[i].z += (Math.random() - 0.5) * j * 2;
        }
      }
      const view = new THREE.Vector3();
      for (let i = 0; i < N; i++) {
        const p = pts[i];
        const nxt = pts[Math.min(segs, i + 1)];
        const prv = pts[Math.max(0, i - 1)];
        const dir = nxt.clone().sub(prv).normalize();
        view.copy(cam.position).sub(p).normalize();
        const side = dir.cross(view).normalize().multiplyScalar(width * (1 - Math.abs(i / segs - 0.5) * 0.6));
        pos.set([p.x - side.x, p.y - side.y, p.z - side.z, p.x + side.x, p.y + side.y, p.z + side.z], i * 6);
      }
      geo.attributes.position.needsUpdate = true;
    };
    reshape();
    let t = 0;
    let acc = 0;
    this.addFx({
      update: (dt) => {
        t += dt;
        acc += dt;
        if (acc > 0.045) {
          acc = 0;
          reshape();
        }
        mat.uniforms.uA.value = (1 - t / dur) * (0.7 + Math.random() * 0.3);
        return t < dur;
      },
      dispose: () => {
        this.scene.remove(m);
        geo.dispose();
        mat.dispose();
      },
    });
  }

  /** A sweeping crescent slash at chest height (melee swings). */
  slash(pos: THREE.Vector3, yaw: number, color: THREE.ColorRepresentation, radius = 0.9, dur = 0.22, tilt = 0.3, flip = false) {
    const geo = new THREE.RingGeometry(radius * 0.55, radius, 32, 1, -1.2, 2.4);
    const mat = new THREE.ShaderMaterial({
      uniforms: { uColor: { value: new THREE.Color(color) }, uT: { value: 0 } },
      vertexShader: `varying vec2 vUv; varying vec3 vP; void main(){ vUv = uv; vP = position; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }`,
      fragmentShader: /* glsl */ `uniform vec3 uColor; uniform float uT; varying vec3 vP;
        void main(){
          float a = atan(vP.y, vP.x); float r = length(vP.xy);
          float head = mix(-1.2, 1.4, uT);
          float trail = smoothstep(head - 1.4, head, a) * (1.0 - smoothstep(head, head + 0.08, a));
          float edge = smoothstep(${(radius * 0.55).toFixed(3)}, ${radius.toFixed(3)}, r);
          float k = trail * edge * edge * (1.0 - uT * 0.5);
          gl_FragColor = vec4((uColor + vec3(0.6) * edge * edge) * k * 2.2, 1.0);
        }`,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    const m = new THREE.Mesh(geo, mat);
    m.position.copy(pos);
    // horizontal, facing yaw
    m.rotation.set(-Math.PI / 2 + tilt, 0, 0);
    const holder = new THREE.Group();
    holder.position.copy(pos);
    m.position.set(0, 0, 0);
    holder.rotation.y = yaw + Math.PI / 2;
    if (flip) m.scale.y = -1;
    holder.add(m);
    holder.renderOrder = 18;
    this.scene.add(holder);
    let t = 0;
    this.addFx({
      update: (dt) => {
        t += dt / dur;
        mat.uniforms.uT.value = Math.min(1, t);
        return t < 1;
      },
      dispose: () => {
        this.scene.remove(holder);
        geo.dispose();
        mat.dispose();
      },
    });
  }

  /** Fresnel hex-shield bubble that follows a target; returns a setter for strength 0..1. */
  shield(follow: () => THREE.Vector3, color: THREE.ColorRepresentation, radius: number) {
    const mat = new THREE.ShaderMaterial({
      uniforms: { uColor: { value: new THREE.Color(color) }, uAlpha: { value: 0 }, uTime: G.uTime },
      vertexShader: `varying vec3 vN; varying vec3 vV; varying vec3 vP; void main(){ vP = position; vec4 mv = modelViewMatrix*vec4(position,1.0); vN = normalMatrix*normal; vV = -mv.xyz; gl_Position = projectionMatrix*mv; }`,
      fragmentShader: SHIELD_FS,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const m = new THREE.Mesh(new THREE.SphereGeometry(radius, 24, 16), mat);
    m.scale.set(1, 1.15, 1);
    m.renderOrder = 17;
    this.scene.add(m);
    let goal = 0;
    let alive = true;
    this.addFx({
      update: (dt) => {
        const p = follow();
        m.position.copy(p);
        mat.uniforms.uAlpha.value += (goal * 0.6 - mat.uniforms.uAlpha.value) * Math.min(1, dt * 8);
        m.visible = mat.uniforms.uAlpha.value > 0.01;
        return alive;
      },
      dispose: () => {
        this.scene.remove(m);
        m.geometry.dispose();
        mat.dispose();
      },
    });
    return {
      set: (v: number) => (goal = v),
      kill: () => (alive = false),
      pulse: () => (mat.uniforms.uAlpha.value = Math.max(mat.uniforms.uAlpha.value, goal + 0.8)),
    };
  }

  /** Generic short-lived follower: calls fn(dt, t) until it returns false or dur passes. */
  follow(dur: number, fn: (dt: number, t: number) => boolean | void) {
    let t = 0;
    this.addFx({
      update: (dt) => {
        t += dt;
        const r = fn(dt, t);
        return r !== false && t < dur;
      },
    });
  }

  /** Mesh that lives for `dur` seconds with a custom per-frame update. */
  mesh(obj: THREE.Object3D, dur: number, fn?: (t: number, k: number) => void) {
    this.scene.add(obj);
    let t = 0;
    this.addFx({
      update: (dt) => {
        t += dt;
        fn?.(t, Math.min(1, t / dur));
        return t < dur;
      },
      dispose: () => {
        this.scene.remove(obj);
        obj.traverse((o) => {
          const mm = o as THREE.Mesh;
          if (mm.isMesh) {
            mm.geometry.dispose();
            (Array.isArray(mm.material) ? mm.material : [mm.material]).forEach((x) => x.dispose());
          }
        });
      },
    });
  }

  // ───────── composite presets ─────────

  /** Bright impact: flash + sparks + small ring. */
  impact(pos: THREE.Vector3, color: THREE.ColorRepresentation, scale = 1) {
    this.emit({ pos, life: [0.08, 0.13], size: [0.75 * scale, 1.1 * scale], color: '#ffffff', color1: color, alpha: [0.8, 0], frame: FRAME.glow }, 1);
    this.emit({ pos, speed: 5 * scale, life: [0.18, 0.35], size: [0.07 * scale, 0.02], color: '#fff6d0', color1: color, drag: 4, gravity: 6, stretch: 0.09, frame: FRAME.spark }, 10);
    this.emit({ pos, speed: 1.5 * scale, life: [0.25, 0.45], size: [0.35 * scale, 0.6 * scale], color, alpha: [0.6, 0], drag: 3, frame: FRAME.glow }, 4);
  }

  explosion(pos: THREE.Vector3, color: THREE.ColorRepresentation, color2: THREE.ColorRepresentation, radius: number) {
    const p = pos.clone().setY(0.45);
    this.emit({ pos: p, life: [0.16, 0.22], size: [radius * 2.8, radius * 3.6], color: '#fff3d6', color1: color, alpha: [1, 0], frame: FRAME.glow }, 1);
    this.emit({ pos: p, spread: radius * 0.3, speed: radius * 6, up: 2, life: [0.35, 0.7], size: [0.12, 0.03], color: '#fff2c0', color1: color2, gravity: 9, drag: 2.2, stretch: 0.06, frame: FRAME.spark }, 34);
    this.emit({ pos: p, spread: radius * 0.4, speed: radius * 2.2, up: 1.2, life: [0.4, 0.75], size: [0.6, 1.3], color, color1: color2, alpha: [0.9, 0], drag: 3, frame: FRAME.glow }, 14);
    this.emit({ pos: p, spread: radius * 0.5, speed: radius * 1.3, up: 1.6, life: [0.8, 1.5], size: [0.7, 1.8], color: '#3a2a26', color1: '#7a6a64', alpha: [0.55, 0], drag: 2, frame: FRAME.smoke, spin: 1.5, additive: false }, 10);
    this.ring(pos, color, radius * 1.25, 0.45, 0.35);
    this.ring(pos, '#ffffff', radius * 0.9, 0.3, 0.2);
  }
}
