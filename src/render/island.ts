/**
 * "Floating island" dressing for a GLB map:
 *  - blossom trees (one instanced draw call) with per-tree shape/hue variation and wind sway
 *  - GPU petals falling from every canopy and drifting off over the edge (zero CPU per frame)
 *  - a sea of clouds far below plus a thin wispy layer for parallax
 *  - a few small floating rocks in the distance that bob slowly
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { QualitySettings as Quality } from './quality';
import { G, srand } from './shared';
import { SUN_COLOR, SUN_DIR } from './sky';

export interface TreeItem {
  pos: [number, number, number];
  /** height in world units */
  height?: number;
  rotY?: number;
  /** canopy hue shift in turns (-0.1 … 0.1 keeps it pink) */
  hue?: number;
  /** horizontal stretch, e.g. 1.15 = wider canopy */
  stretch?: number;
}

const HUE_GLSL = /* glsl */ `
vec3 hueShift(vec3 c, float h){
  const mat3 toYIQ = mat3(0.299, 0.596, 0.211, 0.587, -0.274, -0.523, 0.114, -0.322, 0.312);
  const mat3 toRGB = mat3(1.0, 1.0, 1.0, 0.956, -0.272, -1.106, 0.621, -0.647, 1.703);
  vec3 yiq = toYIQ * c;
  float a = h * 6.2831853;
  float cs = cos(a), sn = sin(a);
  yiq.yz = vec2(yiq.y * cs - yiq.z * sn, yiq.y * sn + yiq.z * cs);
  return toRGB * yiq;
}`;

/** Instanced blossom trees. Geometry must be normalised: base at y=0, height 1. */
export function blossomTrees(src: THREE.Object3D, items: TreeItem[]): { mesh: THREE.InstancedMesh; canopies: { center: THREE.Vector3; radius: number; top: number }[] } {
  // pull the single mesh out and normalise it
  src.updateMatrixWorld(true);
  let found: THREE.Mesh | null = null;
  src.traverse((o) => {
    if (!found && (o as THREE.Mesh).isMesh) found = o as THREE.Mesh;
  });
  const m = found as unknown as THREE.Mesh;
  const geo = new THREE.BufferGeometry();
  for (const k of ['position', 'normal', 'uv'] as const) {
    const a = m.geometry.attributes[k] as THREE.BufferAttribute | undefined;
    if (!a) continue;
    const out = new Float32Array(a.count * a.itemSize);
    for (let i = 0; i < a.count; i++) for (let c = 0; c < a.itemSize; c++) out[i * a.itemSize + c] = a.getComponent(i, c);
    geo.setAttribute(k, new THREE.BufferAttribute(out, a.itemSize));
  }
  if (m.geometry.index) geo.setIndex(Array.from(m.geometry.index.array));
  geo.applyMatrix4(m.matrixWorld);
  geo.computeBoundingBox();
  const bb = geo.boundingBox!;
  const h = bb.max.y - bb.min.y;
  geo.translate(-(bb.min.x + bb.max.x) / 2, -bb.min.y, -(bb.min.z + bb.max.z) / 2);
  geo.scale(1 / h, 1 / h, 1 / h);
  if (!geo.attributes.normal) geo.computeVertexNormals();
  geo.computeBoundingSphere();

  const mat = (m.material as THREE.MeshStandardMaterial).clone();
  const n = items.length;
  const aVar = new Float32Array(n * 2); // hue, phase
  const mesh = new THREE.InstancedMesh(geo, mat, n);
  const canopies: { center: THREE.Vector3; radius: number; top: number }[] = [];
  const dummy = new THREE.Object3D();
  items.forEach((it, i) => {
    const r = srand(i * 977 + 13);
    const height = it.height ?? 4.5;
    const stretch = it.stretch ?? 1;
    dummy.position.set(...it.pos);
    dummy.rotation.set(0, it.rotY ?? r() * Math.PI * 2, 0);
    dummy.scale.set(height * stretch, height, height * stretch * (r() < 0.5 ? -1 : 1));
    dummy.updateMatrix();
    mesh.setMatrixAt(i, dummy.matrix);
    aVar[i * 2] = it.hue ?? 0;
    aVar[i * 2 + 1] = r() * 6.28;
    canopies.push({ center: new THREE.Vector3(it.pos[0], it.pos[1] + height * 0.72, it.pos[2]), radius: height * 0.42 * stretch, top: height });
  });
  // the sign flip on z mirrors some trees; keep winding correct by rendering both sides of the canopy
  mat.side = THREE.DoubleSide;
  geo.setAttribute('aVar', new THREE.InstancedBufferAttribute(aVar, 2));
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.frustumCulled = false;

  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = G.uTime;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;\nattribute vec2 aVar;\nvarying float vHue;\nvarying float vH;')
      .replace(
        '#include <begin_vertex>',
        /* glsl */ `#include <begin_vertex>
        {
          float hh = max(transformed.y, 0.0);
          float ph = aVar.y;
          // whole-tree sway grows with height^2, trunk base stays planted
          float k = hh * hh;
          float gust = 0.6 + 0.4 * sin(uTime * 0.37 + ph);
          transformed.x += (sin(uTime * 1.15 + ph) * 0.035 + sin(uTime * 2.3 + ph * 1.7) * 0.012) * k * gust;
          transformed.z += cos(uTime * 0.9 + ph * 1.3) * 0.025 * k * gust;
          // leaf flutter in the canopy
          float leaf = smoothstep(0.42, 0.7, hh);
          vec3 p = transformed * 9.0;
          transformed += leaf * 0.008 * vec3(sin(uTime * 5.3 + p.y + p.z + ph), sin(uTime * 4.1 + p.x * 1.3 + ph) * 0.6, cos(uTime * 4.7 + p.x + p.y + ph));
          vHue = aVar.x;
          vH = hh;
        }`,
      );
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying float vHue;\nvarying float vH;\n${HUE_GLSL}`)
      .replace(
        '#include <map_fragment>',
        /* glsl */ `#include <map_fragment>
        {
          // only the blossoms (pink-ish texels) get the per-tree hue and a touch of glow
          float pinkness = smoothstep(0.08, 0.25, diffuseColor.r - diffuseColor.g) * step(diffuseColor.g, diffuseColor.b + 0.15);
          diffuseColor.rgb = mix(diffuseColor.rgb, hueShift(diffuseColor.rgb, vHue), pinkness);
        }`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        /* glsl */ `#include <emissivemap_fragment>
        totalEmissiveRadiance += diffuseColor.rgb * smoothstep(0.08, 0.25, diffuseColor.r - diffuseColor.g) * 0.12 * smoothstep(0.5, 0.9, vH);`,
      );
  };
  mat.customProgramCacheKey = () => 'blossom-tree';
  return { mesh, canopies };
}

/** Petals falling from canopies. Each petal loops on its own clock entirely on the GPU. */
export function fallingPetals(canopies: { center: THREE.Vector3; radius: number }[], q: Quality, groundY: number, hues: number[] = [], palette = ['#ffb3d1', '#ff8fbf', '#ffd1e3', '#ff9ccc', '#ffe3ee'], density = 1): THREE.Mesh {
  const count = Math.round((q.tier === 'low' ? 90 : q.tier === 'medium' ? 180 : 320) * density);
  // a petal: slightly cupped quad, shape cut in the fragment shader
  const base = new THREE.PlaneGeometry(1, 1, 2, 2);
  const bp = base.attributes.position;
  for (let i = 0; i < bp.count; i++) bp.setZ(i, (bp.getX(i) ** 2) * 0.35);
  const geo = new THREE.InstancedBufferGeometry();
  geo.index = base.index;
  geo.setAttribute('position', base.attributes.position);
  geo.setAttribute('uv', base.attributes.uv);
  const aSpawn = new Float32Array(count * 3);
  const aSeed = new Float32Array(count * 4);
  const aCol = new Float32Array(count * 3);
  const r = srand(4242);
  const pinks = palette.map((c) => new THREE.Color(c));
  for (let i = 0; i < count; i++) {
    const ci = i % canopies.length;
    const c = canopies[ci];
    const a = r() * Math.PI * 2;
    const d = Math.sqrt(r()) * c.radius;
    aSpawn.set([c.center.x + Math.cos(a) * d, c.center.y + (r() - 0.3) * c.radius * 0.6, c.center.z + Math.sin(a) * d], i * 3);
    aSeed.set([r(), r(), r(), 7 + r() * 6], i * 4); // phase, spin axis, sway, lifetime
    const col = pinks[Math.floor(r() * pinks.length)].clone();
    const hue = hues[ci] ?? 0;
    if (hue) col.offsetHSL(hue, 0, 0);
    aCol.set([col.r, col.g, col.b], i * 3);
  }
  geo.setAttribute('aSpawn', new THREE.InstancedBufferAttribute(aSpawn, 3));
  geo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(aSeed, 4));
  geo.setAttribute('aCol', new THREE.InstancedBufferAttribute(aCol, 3));
  geo.instanceCount = count;
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: G.uTime,
      uWind: { value: new THREE.Vector3(0.55, 0, 0.32) },
      uGround: { value: groundY },
      uSun: { value: SUN_DIR },
      uSunCol: { value: SUN_COLOR },
    },
    side: THREE.DoubleSide,
    transparent: true,
    depthWrite: false,
    vertexShader: /* glsl */ `
      uniform float uTime; uniform vec3 uWind; uniform float uGround;
      attribute vec3 aSpawn; attribute vec4 aSeed; attribute vec3 aCol;
      varying vec2 vUv; varying vec3 vCol; varying float vA; varying float vLit;
      mat3 rotAxis(vec3 ax, float a){ ax = normalize(ax); float s = sin(a), c = cos(a), oc = 1.0 - c;
        return mat3(oc*ax.x*ax.x + c, oc*ax.x*ax.y + ax.z*s, oc*ax.z*ax.x - ax.y*s,
                    oc*ax.x*ax.y - ax.z*s, oc*ax.y*ax.y + c, oc*ax.y*ax.z + ax.x*s,
                    oc*ax.z*ax.x + ax.y*s, oc*ax.y*ax.z - ax.x*s, oc*ax.z*ax.z + c); }
      void main(){
        float L = aSeed.w;
        float t = mod(uTime + aSeed.x * L, L);
        float k = t / L;
        // fall + drift with the wind + lazy side-to-side flutter
        vec3 p = aSpawn;
        p += uWind * t * (0.8 + aSeed.z * 0.6);
        p.y -= t * (0.38 + aSeed.y * 0.22);
        p.x += sin(t * (1.6 + aSeed.z) + aSeed.x * 20.0) * 0.45;
        p.z += cos(t * (1.3 + aSeed.y) + aSeed.x * 13.0) * 0.35;
        vec3 ax = vec3(aSeed.y - 0.5, 0.6, aSeed.z - 0.5);
        mat3 R = rotAxis(ax, t * (2.0 + aSeed.y * 3.0) + aSeed.x * 6.28);
        float size = 0.12 + aSeed.z * 0.07;
        vec3 local = R * (position * vec3(size, size * 0.72, size));
        vec4 mv = modelViewMatrix * vec4(p + local, 1.0);
        gl_Position = projectionMatrix * mv;
        vUv = uv; vCol = aCol;
        // fade in after spawning, out at the end of life
        vA = smoothstep(0.0, 0.06, k) * (1.0 - smoothstep(0.82, 1.0, k));
        vLit = 0.65 + 0.35 * abs((R * vec3(0.0, 0.0, 1.0)).y);
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uSunCol;
      varying vec2 vUv; varying vec3 vCol; varying float vA; varying float vLit;
      void main(){
        vec2 p = vUv * 2.0 - 1.0;
        // teardrop petal with a small notch at the tip
        float r = length(vec2(p.x * (1.15 - p.y * 0.35), p.y));
        float notch = smoothstep(0.18, 0.0, abs(p.x)) * smoothstep(0.7, 1.0, p.y);
        float a = smoothstep(1.0, 0.82, r) * (1.0 - notch);
        if (a * vA < 0.02) discard;
        vec3 col = vCol * vLit * (0.85 + 0.25 * uSunCol);
        col = mix(col * 1.08, col * 0.82, smoothstep(-0.8, 0.9, p.y)); // paler at the base
        gl_FragColor = vec4(col, a * vA);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = 2;
  return mesh;
}

/** Two cloud layers far below the island: a dense sea and faster wisps for parallax. */
export function cloudSea(q: Quality, dusk = false): THREE.Group {
  const g = new THREE.Group();
  const make = (y: number, size: number, density: number, speed: number, alpha: number, scale: number) => {
    const mat = new THREE.ShaderMaterial({
      uniforms: { uTime: G.uTime, uSun: { value: SUN_DIR }, uSunCol: { value: SUN_COLOR } },
      transparent: true,
      depthWrite: false,
      vertexShader: /* glsl */ `varying vec3 vW; void main(){ vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
      fragmentShader: /* glsl */ `
        uniform float uTime; uniform vec3 uSun; uniform vec3 uSunCol; varying vec3 vW;
        float hash(vec2 p){ p = fract(p*vec2(123.34, 456.21)); p += dot(p, p+45.32); return fract(p.x*p.y); }
        float noise(vec2 p){ vec2 i=floor(p); vec2 f=fract(p); f=f*f*(3.-2.*f);
          return mix(mix(hash(i),hash(i+vec2(1,0)),f.x), mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x), f.y); }
        float fbm(vec2 p){ float s=0., a=.5; for(int i=0;i<${q.tier === 'low' ? 3 : 5};i++){ s+=a*noise(p); p*=2.07; a*=.5; } return s; }
        void main(){
          vec2 uv = vW.xz * ${scale.toFixed(3)} + vec2(uTime * ${speed.toFixed(3)}, uTime * ${(speed * 0.4).toFixed(3)});
          float n = fbm(uv);
          float n2 = fbm(uv * 2.3 + 7.1);
          float c = smoothstep(${(1 - density).toFixed(2)}, ${(1.25 - density).toFixed(2)}, n * 0.8 + n2 * 0.3);
          // fake lighting: brighter on the sun side of each puff
          float lit = clamp(0.55 + (fbm(uv + uSun.xz * 0.08) - n) * -3.0, 0.0, 1.0);
          vec3 shade = ${dusk ? 'vec3(0.17, 0.12, 0.30)' : 'vec3(0.50, 0.42, 0.70)'};
          vec3 light = ${dusk ? 'vec3(0.62, 0.36, 0.42)' : 'vec3(1.08, 0.90, 0.84)'} + uSunCol * 0.18;
          vec3 col = mix(shade, light, lit);
          float r = length(vW.xz);
          float edge = 1.0 - smoothstep(${(size * 0.32).toFixed(1)}, ${(size * 0.5).toFixed(1)}, r);
          gl_FragColor = vec4(col, c * edge * ${alpha.toFixed(2)});
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    const m = new THREE.Mesh(new THREE.PlaneGeometry(size, size), mat);
    m.rotation.x = -Math.PI / 2;
    m.position.y = y;
    m.renderOrder = -1;
    g.add(m);
  };
  make(-26, 420, 0.62, 0.006, 0.95, 0.03);
  make(-12, 160, 0.3, 0.018, 0.55, 0.06);
  return g;
}

/** Little floating rocks with grassy tops, scattered far around the arena. */
export function floatingRocks(): THREE.Group {
  const g = new THREE.Group();
  const r = srand(77);
  const spots = [
    [-30, -6, -34, 2.6],
    [36, -3, -28, 3.2],
    [-40, -10, 4, 2.0],
    [42, -8, 14, 2.4],
    [-20, -1, -58, 4.6],
    [24, 2, -64, 3.8],
    [-12, -9, -44, 1.6],
    [-34, -14, 30, 2.2],
    [30, -16, 36, 1.8],
  ];
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92 });
  for (const [x, y, z, s] of spots) {
    const geo = new THREE.IcosahedronGeometry(1, 4); // non-indexed: every face has its own vertices
    const p = geo.attributes.position;
    for (let i = 0; i < p.count; i++) {
      let vx = p.getX(i), vy = p.getY(i), vz = p.getZ(i);
      const n = 1 + (Math.sin(vx * 5.1 + s) + Math.cos(vz * 4.3 + vy * 3.0)) * 0.08;
      vx *= n * 1.25;
      vz *= n * 1.25;
      vy = vy > 0 ? vy * 0.22 : vy * (1.7 + Math.sin(vx * 3.0) * 0.35);
      p.setXYZ(i, vx, vy, vz);
    }
    const fc = new Float32Array(p.count * 3);
    for (let f = 0; f < p.count; f += 3) {
      const cy = (p.getY(f) + p.getY(f + 1) + p.getY(f + 2)) / 3;
      const c = cy > 0.06 ? new THREE.Color('#5e8c3c') : cy > -0.45 ? new THREE.Color('#6b4a36') : new THREE.Color('#8a817c');
      if (cy > 0.04 && cy < 0.09) c.lerp(new THREE.Color('#6b4a36'), 0.5);
      c.offsetHSL(0, 0, (r() - 0.5) * 0.05);
      for (let k = 0; k < 3; k++) fc.set([c.r, c.g, c.b], (f + k) * 3);
    }
    geo.setAttribute('color', new THREE.BufferAttribute(fc, 3));
    geo.computeVertexNormals();
    smoothNormals(geo);
    // a couple of tiny trees on the bigger ones
    const parts: THREE.BufferGeometry[] = [geo];
    if (s > 2.3) {
      // a little blossom tree: trunk + three puffs
      const tx = (r() - 0.5) * 1.0, tz = (r() - 0.5) * 1.0;
      const add = (g: THREE.BufferGeometry, col: string) => {
        const gg = g.index ? g.toNonIndexed() : g;
        const cc = new Float32Array(gg.attributes.position.count * 3);
        const pc = new THREE.Color(col);
        for (let i = 0; i < cc.length; i += 3) cc.set([pc.r, pc.g, pc.b], i);
        gg.setAttribute('color', new THREE.BufferAttribute(cc, 3));
        parts.push(gg);
      };
      add(new THREE.CylinderGeometry(0.05, 0.09, 0.7, 6).translate(tx, 0.5, tz), '#3b2a2a');
      for (let k = 0; k < 3; k++) add(new THREE.IcosahedronGeometry(0.3 + r() * 0.12, 1).translate(tx + (r() - 0.5) * 0.4, 0.95 + r() * 0.2, tz + (r() - 0.5) * 0.4), k ? '#ff9cc7' : '#ffc0da');
    }
    for (const pp of parts) {
      pp.deleteAttribute('uv');
      if (!pp.attributes.normal) pp.computeVertexNormals();
    }
    const mesh = new THREE.Mesh(mergeGeometries(parts), mat);
    mesh.position.set(x, y, z);
    mesh.scale.setScalar(s);
    mesh.rotation.y = r() * 6.28;
    mesh.userData.baseY = y;
    mesh.userData.phase = r() * 6.28;
    g.add(mesh);
  }
  return g;
}

export function updateRocks(g: THREE.Group, t: number) {
  for (const m of g.children) {
    m.position.y = (m.userData.baseY as number) + Math.sin(t * 0.35 + (m.userData.phase as number)) * 0.6;
    m.rotation.y += 0.0006;
  }
}

/** Averages normals of coincident vertices (smooth shading on a non-indexed mesh). */
function smoothNormals(geo: THREE.BufferGeometry) {
  const p = geo.attributes.position, n = geo.attributes.normal;
  const acc = new Map<string, THREE.Vector3>();
  const key = (i: number) => `${p.getX(i).toFixed(4)},${p.getY(i).toFixed(4)},${p.getZ(i).toFixed(4)}`;
  for (let i = 0; i < p.count; i++) {
    const k = key(i);
    const v = acc.get(k) ?? new THREE.Vector3();
    v.x += n.getX(i); v.y += n.getY(i); v.z += n.getZ(i);
    acc.set(k, v);
  }
  for (let i = 0; i < p.count; i++) {
    const v = acc.get(key(i))!.clone().normalize();
    n.setXYZ(i, v.x, v.y, v.z);
  }
}
