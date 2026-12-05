/**
 * The world below the floating islands:
 *  - a raymarched cumulus layer (heightfield clouds: lit tops, shadowed undersides,
 *    self-shadowing toward the sun, silver lining, slow drift)
 *  - a mountain terrain far below, with rivers, forests and rock, that shows through
 *    the gaps and receives the moving cloud shadows
 * Cost scales with the quality tier (march steps, terrain resolution).
 */
import * as THREE from 'three';
import type { QualitySettings } from './quality';
import { G } from './shared';
import { makeNoise } from './textures';
import { SUN_COLOR, SUN_DIR } from './sky';

const CLOUD_TOP = -16;
const CLOUD_BOT = -42;
const TERRAIN_Y = -125;

/** shared GLSL: cloud coverage (0..1) at a world xz */
const CLOUD_GLSL = /* glsl */ `
uniform sampler2D uCH; uniform float uTime; uniform float uCover;
vec2 cloudUV(vec2 xz){ return (xz + vec2(uTime * 0.55, uTime * 0.22)) * 0.0065; }
float cloudH(vec2 xz){ return smoothstep(uCover, uCover + 0.26, texture2D(uCH, cloudUV(xz)).r); }
// coverage and billow (round puffs) in one fetch
vec2 cloudHP(vec2 xz){ vec2 v = texture2D(uCH, cloudUV(xz)).rg; return vec2(smoothstep(uCover, uCover + 0.26, v.x), v.y); }`;

/** Bakes the three noise octaves of the cloud field into one tileable texture (one fetch per sample at runtime). */
function bakeCloudField(renderer: THREE.WebGLRenderer, cn: THREE.Texture, size: number): THREE.Texture {
  const rt = new THREE.WebGLRenderTarget(size, size, { wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false, depthBuffer: false });
  const mat = new THREE.ShaderMaterial({
    uniforms: { uCN: { value: cn } },
    vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
    fragmentShader: `uniform sampler2D uCN; varying vec2 vUv;
      void main(){
        vec2 uv = vUv;
        float n = texture2D(uCN, uv).r * 0.72 + texture2D(uCN, uv * 3.0 + vec2(0.31, 0.17)).r * 0.28;
        n += (texture2D(uCN, uv * 9.0).b - 0.5) * 0.05;
        // round puffs: hemispheres on worley cells (two sizes)
        float f1 = clamp(texture2D(uCN, uv * 2.0 + vec2(0.5, 0.25)).g * 1.25, 0.0, 1.0);
        float f2 = clamp(texture2D(uCN, uv * 5.0 + vec2(0.1, 0.7)).g * 1.3, 0.0, 1.0);
        float puff = sqrt(1.0 - f1 * f1) * 0.7 + sqrt(1.0 - f2 * f2) * 0.3;
        gl_FragColor = vec4(n, puff, 0.0, 1.0);
      }`,
    depthTest: false,
    depthWrite: false,
  });
  const scene = new THREE.Scene();
  scene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat));
  const prev = renderer.getRenderTarget();
  renderer.setRenderTarget(rt);
  renderer.render(scene, new THREE.Camera());
  renderer.setRenderTarget(prev);
  mat.dispose();
  return rt.texture;
}

export interface BelowPalette {
  lit: THREE.Color;
  shade: THREE.Color;
  haze: THREE.Color;
  grass: THREE.Color;
  forest: THREE.Color;
  rock: THREE.Color;
  water: THREE.Color;
}

export function palette(dusk: boolean): BelowPalette {
  return dusk
    ? { lit: new THREE.Color(1.05, 0.62, 0.5), shade: new THREE.Color(0.2, 0.15, 0.34), haze: new THREE.Color(0.26, 0.18, 0.4), grass: new THREE.Color(0.16, 0.2, 0.13), forest: new THREE.Color(0.06, 0.12, 0.1), rock: new THREE.Color(0.26, 0.2, 0.24), water: new THREE.Color(0.55, 0.32, 0.45) }
    : { lit: new THREE.Color(1.15, 0.95, 0.86), shade: new THREE.Color(0.48, 0.44, 0.66), haze: new THREE.Color(0.72, 0.56, 0.62), grass: new THREE.Color(0.26, 0.36, 0.17), forest: new THREE.Color(0.1, 0.2, 0.11), rock: new THREE.Color(0.42, 0.36, 0.34), water: new THREE.Color(0.55, 0.62, 0.8) };
}

export function worldBelow(renderer: THREE.WebGLRenderer, q: QualitySettings, dusk: boolean): THREE.Group {
  const g = new THREE.Group();
  const pal = palette(dusk);
  const cn = makeNoise(q.tier === 'low' ? 128 : 256);
  cn.wrapS = cn.wrapT = THREE.RepeatWrapping;
  cn.needsUpdate = true;
  const common = {
    uTime: G.uTime,
    uCN: { value: cn },
    uCH: { value: bakeCloudField(renderer, cn, q.tier === 'low' ? 256 : 512) },
    uCover: { value: dusk ? 0.45 : 0.44 },
    uSun: { value: SUN_DIR },
    uSunCol: { value: SUN_COLOR },
    uHaze: { value: pal.haze },
  };

  // ── terrain ──
  const seg = q.tier === 'low' ? 80 : q.tier === 'medium' ? 128 : 200;
  const tgeo = new THREE.PlaneGeometry(900, 900, seg, seg);
  tgeo.rotateX(-Math.PI / 2);
  const tmat = new THREE.ShaderMaterial({
    uniforms: {
      ...common,
      uGrass: { value: pal.grass },
      uForest: { value: pal.forest },
      uRock: { value: pal.rock },
      uWater: { value: pal.water },
      uLit: { value: pal.lit },
    },
    vertexShader: /* glsl */ `
      uniform sampler2D uCN;
      varying vec3 vW; varying float vH; varying vec3 vN;
      float terr(vec2 xz){
        vec2 uv = xz * 0.0042 + vec2(0.37, 0.61);
        float n = texture2D(uCN, uv).r;
        float ridge = 1.0 - abs(texture2D(uCN, uv * 2.3 + 0.2).r * 2.0 - 1.0);
        float d = texture2D(uCN, uv * 6.0).b;
        float h = smoothstep(0.32, 0.85, n);
        return h * h * 34.0 + ridge * ridge * h * 16.0 + d * 3.0;
      }
      void main(){
        vec3 p = (modelMatrix * vec4(position, 1.0)).xyz;
        float h = terr(p.xz);
        float e = 4.0;
        vec3 n = normalize(vec3(terr(p.xz - vec2(e, 0.0)) - terr(p.xz + vec2(e, 0.0)), 2.0 * e, terr(p.xz - vec2(0.0, e)) - terr(p.xz + vec2(0.0, e))));
        p.y += h;
        vW = p; vH = h; vN = n;
        gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      ${CLOUD_GLSL}
      uniform sampler2D uCN;
      uniform vec3 uSun; uniform vec3 uSunCol; uniform vec3 uHaze;
      uniform vec3 uGrass; uniform vec3 uForest; uniform vec3 uRock; uniform vec3 uWater; uniform vec3 uLit;
      varying vec3 vW; varying float vH; varying vec3 vN;
      void main(){
        vec3 n = normalize(vN);
        float slope = 1.0 - n.y;
        float tex = texture2D(uCN, vW.xz * 0.03).b;
        vec3 col = mix(uGrass, uForest, smoothstep(0.42, 0.62, texture2D(uCN, vW.xz * 0.011).r + tex * 0.2));
        col = mix(col, uRock, clamp(smoothstep(0.22, 0.45, slope) + smoothstep(30.0, 42.0, vH), 0.0, 1.0));
        col = mix(col, uLit * 0.9, smoothstep(40.0, 50.0, vH) * (1.0 - slope)); // snow caps catching the light
        // rivers and lakes in the valleys
        float water = smoothstep(2.2, 0.9, vH);
        col = mix(col, uWater, water);
        float diff = max(dot(n, uSun), 0.0);
        // shadow of the clouds above, projected along the sun
        vec2 cp = vW.xz + uSun.xz / max(uSun.y, 0.2) * (${CLOUD_BOT.toFixed(1)} - vW.y);
        float cs = 1.0 - cloudH(cp) * 0.72;
        vec3 lit = col * (0.5 * uHaze * 2.0 + uSunCol * diff * 1.6 * cs);
        lit += uSunCol * water * pow(max(dot(reflect(normalize(vW - cameraPosition), n), uSun), 0.0), 12.0) * 0.5 * cs;
        // aerial perspective: the deeper and farther, the more haze
        float dist = length(vW - cameraPosition);
        float haze = 1.0 - exp(-max(dist - 120.0, 0.0) * 0.0035);
        lit = mix(lit, uHaze, clamp(haze * 0.8 + 0.04, 0.0, 1.0));
        gl_FragColor = vec4(lit, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const terrain = new THREE.Mesh(tgeo, tmat);
  terrain.position.y = TERRAIN_Y;
  terrain.frustumCulled = false;
  terrain.renderOrder = -3;
  g.add(terrain);

  // ── raymarched cloud layer ──
  const steps = q.tier === 'low' ? 9 : q.tier === 'medium' ? 13 : 18;
  const cmat = new THREE.ShaderMaterial({
    uniforms: { ...common, uLit: { value: pal.lit }, uShade: { value: pal.shade } },
    transparent: true,
    depthWrite: false,
    vertexShader: /* glsl */ `varying vec3 vW; void main(){ vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: /* glsl */ `
      ${CLOUD_GLSL}
      uniform vec3 uSun; uniform vec3 uSunCol; uniform vec3 uHaze; uniform vec3 uLit; uniform vec3 uShade;
      varying vec3 vW;
      const float TOP = ${CLOUD_TOP.toFixed(1)}, BOT = ${CLOUD_BOT.toFixed(1)}, TH = TOP - BOT;
      // cumulus heightfield: rounded domes, nothing where coverage is zero
      float topY(vec2 xz, out float h){
        vec2 hp = cloudHP(xz);
        h = hp.x;
        // flat-ish base mass with rounded edges, then billowing puffs on top
        return h < 0.01 ? -1e4 : BOT + TH * (0.12 + 0.42 * sqrt(h) + 0.46 * h * hp.y);
      }
      float topY(vec2 xz){ float h; return topY(xz, h); }
      void main(){
        vec3 rd = normalize(vW - cameraPosition);
        if (rd.y > -0.015) discard;
        float len = min(TH / -rd.y, 300.0);
        float dt = len / ${steps.toFixed(1)};
        float j = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
        float t0 = 0.0, t = dt * j;
        bool hit = false;
        for (int i = 0; i < ${steps}; i++) {
          vec3 p = vW + rd * t;
          if (p.y < topY(p.xz)) { hit = true; break; }
          t0 = t;
          t += dt;
        }
        if (!hit) discard;
        // refine the surface crossing
        for (int k = 0; k < 4; k++) {
          float tm = 0.5 * (t0 + t);
          vec3 pm = vW + rd * tm;
          if (pm.y < topY(pm.xz)) t = tm; else t0 = tm;
        }
        vec3 p = vW + rd * t;
        float h;
        float ty = topY(p.xz, h);
        // surface normal of the cloud tops
        float e = 2.5;
        vec3 n = normalize(vec3(topY(p.xz - vec2(e, 0.0)) - topY(p.xz + vec2(e, 0.0)), 2.0 * e, topY(p.xz - vec2(0.0, e)) - topY(p.xz + vec2(0.0, e))));
        n = normalize(mix(n, vec3(0.0, 1.0, 0.0), 0.25));
        // soft self-shadow: march toward the sun over the heightfield
        float sh = 1.0;
        for (int k = 1; k <= 3; k++) {
          vec3 s = p + uSun * float(k) * 5.5;
          sh -= clamp((topY(s.xz) - s.y) * 0.12, 0.0, 0.34);
        }
        sh = clamp(sh, 0.0, 1.0);
        float diff = clamp(dot(n, uSun) * 0.65 + 0.35, 0.0, 1.0) * sh;
        float low = clamp((ty - BOT) / TH, 0.0, 1.0); // deep in a valley between domes = darker
        vec3 c = mix(uShade, uLit * (0.7 + 0.4 * uSunCol), diff) * (0.7 + 0.3 * low);
        // silver lining where thin edges face the sun, plus a soft sky fill from above
        float rim = pow(1.0 - clamp(dot(n, -rd), 0.0, 1.0), 3.0);
        c += uSunCol * rim * 0.35 * sh + uHaze * 0.12 * n.y;
        float alpha = smoothstep(0.0, 0.22, h);
        // distance haze, then fade the layer into the sky towards the horizon
        float dist = length(p.xz - cameraPosition.xz);
        float haze = smoothstep(140.0, 560.0, dist);
        c = mix(c, uHaze, haze * 0.75);
        alpha *= 1.0 - smoothstep(560.0, 720.0, dist);
        gl_FragColor = vec4(c, alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const clouds = new THREE.Mesh(new THREE.PlaneGeometry(1400, 1400), cmat);
  clouds.rotation.x = -Math.PI / 2;
  clouds.position.y = CLOUD_TOP;
  clouds.frustumCulled = false;
  clouds.renderOrder = -1;
  g.add(clouds);
  return g;
}
