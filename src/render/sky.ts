import * as THREE from 'three';

export const SUN_DIR = new THREE.Vector3(-0.72, 0.6, 0.32).normalize();
export const SUN_COLOR = new THREE.Color('#ffd8a8');
export const HORIZON = new THREE.Color('#f0a77c');
export const FOG_COLOR = new THREE.Color('#c98f7a');

const skyVert = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = normalize(position);
  vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_Position = p.xyww;
}`;

const skyFrag = /* glsl */ `
varying vec3 vDir;
uniform vec3 sunDir;
uniform vec3 sunColor;
uniform float floating;
uniform float dusk;
float hash(vec2 p){ p = fract(p*vec2(123.34, 456.21)); p += dot(p, p+45.32); return fract(p.x*p.y); }
float noise(vec2 p){ vec2 i=floor(p); vec2 f=fract(p); f=f*f*(3.-2.*f);
  return mix(mix(hash(i),hash(i+vec2(1,0)),f.x), mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x), f.y); }
float fbm(vec2 p){ float s=0., a=.5; for(int i=0;i<6;i++){ s+=a*noise(p); p*=2.03; a*=.5; } return s; }
void main() {
  vec3 d = normalize(vDir);
  float h = d.y;
  vec3 zenith = mix(vec3(0.09, 0.13, 0.34), vec3(0.025, 0.03, 0.11), dusk);
  vec3 upper  = mix(vec3(0.32, 0.42, 0.78), vec3(0.17, 0.13, 0.38), dusk);
  vec3 horizon = mix(vec3(1.05, 0.62, 0.42), vec3(0.95, 0.38, 0.30), dusk);
  vec3 col = mix(horizon, upper, smoothstep(0.0, 0.28, h));
  col = mix(col, zenith, smoothstep(0.28, 0.95, h));
  if (dusk > 0.5 && h > 0.0) {
    // aurora curtains high in the dusk sky
    vec2 ap = d.xz / (h + 0.35);
    float band = sin(ap.x * 2.2 + fbm(ap * 1.3) * 5.0) * 0.5 + 0.5;
    float curtain = smoothstep(0.55, 1.0, band) * smoothstep(0.12, 0.45, h) * (1.0 - smoothstep(0.75, 1.0, h));
    float rays = 0.6 + 0.4 * sin(ap.y * 40.0 + fbm(ap * 4.0) * 8.0);
    col += mix(vec3(0.10, 0.85, 0.55), vec3(0.35, 0.30, 0.95), smoothstep(0.2, 0.6, h)) * curtain * rays * 0.35;
  }
  if (floating > 0.5) {
    // open sky below: a soft sea of sunset-lit clouds fading into haze
    float hb = -h;
    vec2 uvb = d.xz / (hb + 0.08) * 0.9;
    float nb = fbm(uvb * 0.7 + vec2(11.0, 3.0));
    vec3 below = mix(mix(vec3(0.98, 0.56, 0.44), vec3(0.62, 0.26, 0.30), dusk), mix(vec3(0.50, 0.36, 0.66), vec3(0.22, 0.14, 0.36), dusk), smoothstep(0.0, 0.3, hb));
    below = mix(below, mix(vec3(0.15, 0.19, 0.50), vec3(0.05, 0.05, 0.16), dusk), smoothstep(0.25, 0.9, hb));
    // distant cloud banks catching the sunset
    float sb = max(dot(normalize(vec3(d.x, 0.0, d.z)), normalize(vec3(sunDir.x, 0.0, sunDir.z))), 0.0);
    vec3 cloudLit = mix(mix(vec3(0.95, 0.66, 0.72), vec3(0.42, 0.26, 0.48), dusk), mix(vec3(1.25, 0.88, 0.70), vec3(1.05, 0.52, 0.38), dusk), sb);
    below = mix(below, cloudLit, smoothstep(0.5, 0.85, nb) * (1.0 - smoothstep(0.1, 0.8, hb)) * 0.7);
    col = mix(col, below, smoothstep(0.0, -0.06, h));
  } else {
    col = mix(col, vec3(0.32, 0.22, 0.25), smoothstep(0.0, -0.25, h));
  }
  float s = max(dot(d, sunDir), 0.0);
  // warm glow around the sun, stronger near horizon
  col += sunColor * (pow(s, 6.0) * 0.55 + pow(s, 40.0) * 0.8) * (1.0 - 0.5 * smoothstep(0.0, 0.6, h));
  col += sunColor * pow(s, 1400.0) * 30.0;
  // clouds on a virtual plane
  if (h > 0.0) {
    vec2 uv = d.xz / (h + 0.12) * 1.4;
    float n = fbm(uv * 0.9 + vec2(3.1, 1.7));
    float n2 = fbm(uv * 2.4 - vec2(1.0, 4.0));
    float c = smoothstep(0.48, 0.78, n * 0.75 + n2 * 0.35);
    float lit = pow(s, 4.0);
    vec3 cloudCol = mix(mix(vec3(0.62, 0.42, 0.52), vec3(0.16, 0.11, 0.26), dusk), mix(vec3(1.25, 0.82, 0.62), vec3(0.95, 0.45, 0.38), dusk), clamp(n2 * 0.8 + lit, 0.0, 1.0));
    cloudCol += sunColor * lit * 0.9 * (1.0 - c * 0.6);
    float fade = smoothstep(0.0, 0.12, h) * (1.0 - smoothstep(0.65, 1.0, h) * 0.5);
    col = mix(col, cloudCol, c * fade * 0.85);
    // faint stars near zenith
    float st = step(0.997, hash(floor(d.xz / (h + 0.3) * 160.0)));
    col += st * smoothstep(0.55 - dusk * 0.35, 0.95, h) * (0.6 + dusk * 0.6) * (1.0 - c);
  }
  gl_FragColor = vec4(col, 1.0);
}`;

/**
 * Renders the procedural sky once into a cubemap, which is used both as the
 * background and (through PMREM) as image-based lighting. Zero per-frame cost.
 */
/** Switches the shared light colours to a late-dusk palette (call before building the arena). */
export function useDuskPalette() {
  SUN_DIR.set(-0.62, 0.58, 0.52).normalize();
  SUN_COLOR.set('#ffb48c');
  HORIZON.set('#d8604c');
  FOG_COLOR.set('#3a2c55');
}

export function bakeSky(renderer: THREE.WebGLRenderer, scene: THREE.Scene, size = 256, floating = false, dusk = false) {
  const skyScene = new THREE.Scene();
  const mat = new THREE.ShaderMaterial({
    vertexShader: skyVert,
    fragmentShader: skyFrag,
    uniforms: { sunDir: { value: SUN_DIR }, sunColor: { value: SUN_COLOR }, floating: { value: floating ? 1 : 0 }, dusk: { value: dusk ? 1 : 0 } },
    side: THREE.BackSide,
    depthWrite: false,
  });
  skyScene.add(new THREE.Mesh(new THREE.SphereGeometry(10, 32, 16), mat));
  const rt = new THREE.WebGLCubeRenderTarget(size, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
  const cubeCam = new THREE.CubeCamera(0.1, 100, rt);
  cubeCam.update(renderer, skyScene);
  scene.background = rt.texture;
  const pmrem = new THREE.PMREMGenerator(renderer);
  const env = pmrem.fromCubemap(rt.texture).texture;
  scene.environment = env;
  scene.environmentIntensity = 0.55;
  pmrem.dispose();
  mat.dispose();
  return { cube: rt.texture, env };
}
