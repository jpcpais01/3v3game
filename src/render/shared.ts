import * as THREE from 'three';

/** Uniforms shared by every animated shader (one update per frame). */
export const G = {
  uTime: { value: 0 },
};

/**
 * Adds gentle wind sway to a standard material. Displacement grows with the
 * vertex height above `base` so trunks stay planted while foliage moves.
 */
export function addWind(mat: THREE.Material, strength = 0.12, base = 0) {
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = G.uTime;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        {
          vec4 wp = modelMatrix * vec4(transformed, 1.0);
          #ifdef USE_INSTANCING
            wp = modelMatrix * instanceMatrix * vec4(transformed, 1.0);
          #endif
          float hgt = max(0.0, wp.y - ${base.toFixed(2)});
          float k = hgt * hgt * ${strength.toFixed(3)};
          float ph = wp.x * 0.35 + wp.z * 0.25;
          transformed.x += sin(uTime * 1.3 + ph) * k * 0.12 + sin(uTime * 3.1 + ph * 3.0) * k * 0.03;
          transformed.z += cos(uTime * 1.1 + ph) * k * 0.08;
        }`,
      );
  };
  mat.customProgramCacheKey = () => 'wind' + strength + base;
}

/** Bakes a per-vertex colour into a geometry (for merging many props into one draw call). */
export function paint(geo: THREE.BufferGeometry, color: THREE.ColorRepresentation, jitter = 0, seed = 1): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo;
  const n = g.attributes.position.count;
  const c = new THREE.Color(color);
  const arr = new Float32Array(n * 3);
  let s = seed;
  const rnd = () => {
    s = (s * 16807) % 2147483647;
    return s / 2147483647;
  };
  for (let i = 0; i < n; i += 3) {
    const j = 1 + (rnd() - 0.5) * jitter;
    for (let k = 0; k < 3 && i + k < n; k++) {
      arr[(i + k) * 3] = c.r * j;
      arr[(i + k) * 3 + 1] = c.g * j;
      arr[(i + k) * 3 + 2] = c.b * j;
    }
  }
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return g;
}

/** Simple seeded random for decoration placement (render-side only). */
export function srand(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s = (s * 16807) % 2147483647;
    return s / 2147483647;
  };
}
