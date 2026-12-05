import * as THREE from 'three';

const MAX = 28;
const SUB = 3;
const LIFE = 0.2;

/**
 * Swoosh ribbon that follows a weapon between two anchors (mid of the blade
 * and its tip). Samples are taken every frame and smoothed with Catmull-Rom so
 * fast swings stay round even at low frame rates.
 */
export class WeaponTrail {
  mesh: THREE.Mesh;
  private a: THREE.Vector3[] = [];
  private b: THREE.Vector3[] = [];
  private t: number[] = [];
  private geo: THREE.BufferGeometry;
  private pos: Float32Array;
  private age: Float32Array;
  private time = 0;
  private uni: { uColor: { value: THREE.Color }; uBoost: { value: number } };

  constructor(
    private mid: THREE.Object3D,
    readonly tip: THREE.Object3D,
    color: THREE.ColorRepresentation,
  ) {
    const verts = (MAX - 1) * SUB + 1;
    this.geo = new THREE.BufferGeometry();
    this.pos = new Float32Array(verts * 2 * 3);
    this.age = new Float32Array(verts * 2 * 2);
    const idx: number[] = [];
    for (let i = 0; i < verts - 1; i++) {
      const o = i * 2;
      idx.push(o, o + 1, o + 2, o + 1, o + 3, o + 2);
    }
    this.geo.setIndex(idx);
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('aT', new THREE.BufferAttribute(this.age, 2).setUsage(THREE.DynamicDrawUsage));
    this.geo.setDrawRange(0, 0);
    this.uni = { uColor: { value: new THREE.Color(color) }, uBoost: { value: 1 } };
    const mat = new THREE.ShaderMaterial({
      uniforms: this.uni,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */ `
        attribute vec2 aT; varying vec2 vT;
        void main(){ vT = aT; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uColor; uniform float uBoost; varying vec2 vT;
        void main(){
          float age = clamp(vT.x, 0.0, 1.0);
          float fade = pow(1.0 - age, 1.6);
          float edge = smoothstep(0.0, 0.55, vT.y) * (0.55 + 0.45 * smoothstep(0.75, 1.0, vT.y));
          float core = smoothstep(0.82, 1.0, vT.y) * (1.0 - age);
          vec3 c = mix(uColor, vec3(1.0), core * 0.8);
          gl_FragColor = vec4(c * (fade * edge * 0.9 + core * 0.6) * uBoost, 1.0);
        }`,
    });
    this.mesh = new THREE.Mesh(this.geo, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 6;
  }

  /** emit = the weapon is mid-swing; samples are still aged out when false */
  update(dt: number, emit: boolean) {
    this.time += dt;
    if (emit) {
      this.a.unshift(this.mid.getWorldPosition(new THREE.Vector3()));
      this.b.unshift(this.tip.getWorldPosition(new THREE.Vector3()));
      this.t.unshift(this.time);
      if (this.a.length > MAX) {
        this.a.pop();
        this.b.pop();
        this.t.pop();
      }
    }
    while (this.t.length && this.time - this.t[this.t.length - 1] > LIFE) {
      this.a.pop();
      this.b.pop();
      this.t.pop();
    }
    const n = this.t.length;
    if (n < 2) {
      this.geo.setDrawRange(0, 0);
      return;
    }
    const inv = this.mesh.parent ? this.mesh.parent.matrixWorld.clone().invert() : null;
    let v = 0;
    const pa = new THREE.Vector3();
    const pb = new THREE.Vector3();
    const cr = (arr: THREE.Vector3[], i: number, u: number, out: THREE.Vector3) => {
      const p0 = arr[Math.max(0, i - 1)], p1 = arr[i], p2 = arr[Math.min(n - 1, i + 1)], p3 = arr[Math.min(n - 1, i + 2)];
      const u2 = u * u, u3 = u2 * u;
      out.set(0, 0, 0)
        .addScaledVector(p0, -0.5 * u3 + u2 - 0.5 * u)
        .addScaledVector(p1, 1.5 * u3 - 2.5 * u2 + 1)
        .addScaledVector(p2, -1.5 * u3 + 2 * u2 + 0.5 * u)
        .addScaledVector(p3, 0.5 * u3 - 0.5 * u2);
      return out;
    };
    for (let i = 0; i < n - 1; i++) {
      for (let s = 0; s < SUB; s++) {
        const u = s / SUB;
        cr(this.a, i, u, pa);
        cr(this.b, i, u, pb);
        if (inv) {
          pa.applyMatrix4(inv);
          pb.applyMatrix4(inv);
        }
        const age = (this.time - (this.t[i] + (this.t[i + 1] - this.t[i]) * u)) / LIFE;
        this.pos.set([pa.x, pa.y, pa.z, pb.x, pb.y, pb.z], v * 6);
        this.age.set([age, 0, age, 1], v * 4);
        v++;
      }
    }
    pa.copy(this.a[n - 1]);
    pb.copy(this.b[n - 1]);
    if (inv) {
      pa.applyMatrix4(inv);
      pb.applyMatrix4(inv);
    }
    this.pos.set([pa.x, pa.y, pa.z, pb.x, pb.y, pb.z], v * 6);
    this.age.set([1, 0, 1, 1], v * 4);
    v++;
    this.geo.attributes.position.needsUpdate = true;
    this.geo.attributes.aT.needsUpdate = true;
    this.geo.setDrawRange(0, (v - 1) * 6);
  }

  dispose() {
    this.geo.dispose();
    (this.mesh.material as THREE.Material).dispose();
    this.mesh.removeFromParent();
  }
}
