import * as THREE from 'three';

export interface HeroFx {
  uFlash: { value: THREE.Color };
  uDissolve: { value: number };
  uDissolveColor: { value: THREE.Color };
  uRim: { value: THREE.Color };
}

export function makeHeroFx(rim: THREE.ColorRepresentation = '#ffe2c0'): HeroFx {
  return {
    uFlash: { value: new THREE.Color(0, 0, 0) },
    uDissolve: { value: 0 },
    uDissolveColor: { value: new THREE.Color('#9fd8ff') },
    uRim: { value: new THREE.Color(rim).multiplyScalar(0.35) },
  };
}

/**
 * Adds stylised rim light, hit flash and a noise dissolve (death) to any
 * MeshStandardMaterial. `perVertex` reads metalness/roughness/emission from the
 * `aMat` attribute so a whole procedural hero renders as one draw call.
 */
export function patchHeroMaterial(mat: THREE.MeshStandardMaterial, fx: HeroFx, perVertex: boolean) {
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, fx);
    sh.vertexShader = sh.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
         varying vec3 vObjPos;
         ${perVertex ? 'attribute vec3 aMat; varying vec3 vMat;' : ''}`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
         vObjPos = position;
         ${perVertex ? 'vMat = aMat;' : ''}`,
      );
    sh.fragmentShader = sh.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
         uniform vec3 uFlash; uniform float uDissolve; uniform vec3 uDissolveColor; uniform vec3 uRim;
         varying vec3 vObjPos;
         ${perVertex ? 'varying vec3 vMat;' : ''}
         float h3(vec3 p){ p = fract(p*0.3183099 + 0.1); p *= 17.0; return fract(p.x*p.y*p.z*(p.x+p.y+p.z)); }
         float n3(vec3 x){ vec3 i = floor(x); vec3 f = fract(x); f = f*f*(3.0-2.0*f);
           return mix(mix(mix(h3(i+vec3(0,0,0)),h3(i+vec3(1,0,0)),f.x), mix(h3(i+vec3(0,1,0)),h3(i+vec3(1,1,0)),f.x),f.y),
                      mix(mix(h3(i+vec3(0,0,1)),h3(i+vec3(1,0,1)),f.x), mix(h3(i+vec3(0,1,1)),h3(i+vec3(1,1,1)),f.x),f.y), f.z); }`,
      )
      .replace(
        '#include <clipping_planes_fragment>',
        `#include <clipping_planes_fragment>
         float dn = 0.0;
         if (uDissolve > 0.0) {
           dn = n3(vObjPos * 22.0) * 0.6 + n3(vObjPos * 7.0) * 0.4;
           if (dn < uDissolve) discard;
         }`,
      )
      .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>\n${perVertex ? 'metalnessFactor = vMat.x;' : ''}`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>\n${perVertex ? 'roughnessFactor = vMat.y;' : ''}`)
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
         ${perVertex ? 'totalEmissiveRadiance += diffuseColor.rgb * vMat.z;' : ''}
         {
           vec3 vdir = normalize(vViewPosition);
           float rim = pow(1.0 - clamp(dot(normal, vdir), 0.0, 1.0), 3.0);
           totalEmissiveRadiance += uRim * rim;
           // hit flash: a hot rim with a lighter body tint, so the model keeps its shading
           float rim1 = pow(1.0 - clamp(dot(normal, vdir), 0.0, 1.0), 1.6);
           totalEmissiveRadiance += uFlash * (0.22 * diffuseColor.rgb + 0.06 + rim1 * 1.5);
           if (uDissolve > 0.0) totalEmissiveRadiance += uDissolveColor * smoothstep(0.09, 0.0, dn - uDissolve) * 6.0;
         }`,
      );
  };
  mat.customProgramCacheKey = () => (perVertex ? 'hero-v' : 'hero-m');
}
