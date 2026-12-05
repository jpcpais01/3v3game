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
float hash(vec2 p){ p = fract(p*vec2(123.34, 456.21)); p += dot(p, p+45.32); return fract(p.x*p.y); }
float noise(vec2 p){ vec2 i=floor(p); vec2 f=fract(p); f=f*f*(3.-2.*f);
  return mix(mix(hash(i),hash(i+vec2(1,0)),f.x), mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x), f.y); }
float fbm(vec2 p){ float s=0., a=.5; for(int i=0;i<6;i++){ s+=a*noise(p); p*=2.03; a*=.5; } return s; }
void main() {
  vec3 d = normalize(vDir);
  float h = d.y;
  vec3 zenith = vec3(0.09, 0.13, 0.34);
  vec3 upper  = vec3(0.32, 0.42, 0.78);
  vec3 horizon = vec3(1.05, 0.62, 0.42);
  vec3 col = mix(horizon, upper, smoothstep(0.0, 0.28, h));
  col = mix(col, zenith, smoothstep(0.28, 0.95, h));
  if (floating > 0.5) {
    // open sky below: a soft sea of sunset-lit clouds fading into haze
    float hb = -h;
    vec2 uvb = d.xz / (hb + 0.08) * 0.9;
    float nb = fbm(uvb * 0.7 + vec2(11.0, 3.0));
    vec3 below = mix(vec3(0.98, 0.56, 0.44), vec3(0.50, 0.36, 0.66), smoothstep(0.0, 0.3, hb));
    below = mix(below, vec3(0.15, 0.19, 0.50), smoothstep(0.25, 0.9, hb));
    // distant cloud banks catching the sunset
    float sb = max(dot(normalize(vec3(d.x, 0.0, d.z)), normalize(vec3(sunDir.x, 0.0, sunDir.z))), 0.0);
    vec3 cloudLit = mix(vec3(0.95, 0.66, 0.72), vec3(1.25, 0.88, 0.70), sb);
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
    vec3 cloudCol = mix(vec3(0.62, 0.42, 0.52), vec3(1.25, 0.82, 0.62), clamp(n2 * 0.8 + lit, 0.0, 1.0));
    cloudCol += sunColor * lit * 0.9 * (1.0 - c * 0.6);
    float fade = smoothstep(0.0, 0.12, h) * (1.0 - smoothstep(0.65, 1.0, h) * 0.5);
    col = mix(col, cloudCol, c * fade * 0.85);
    // faint stars near zenith
    float st = step(0.997, hash(floor(d.xz / (h + 0.3) * 160.0)));
    col += st * smoothstep(0.55, 0.95, h) * 0.6 * (1.0 - c);
  }
  gl_FragColor = vec4(col, 1.0);
}`;

/**
 * Renders the procedural sky once into a cubemap, which is used both as the
 * background and (through PMREM) as image-based lighting. Zero per-frame cost.
 */
export function bakeSky(renderer: THREE.WebGLRenderer, scene: THREE.Scene, size = 256, floating = false) {
  const skyScene = new THREE.Scene();
  const mat = new THREE.ShaderMaterial({
    vertexShader: skyVert,
    fragmentShader: skyFrag,
    uniforms: { sunDir: { value: SUN_DIR }, sunColor: { value: SUN_COLOR }, floating: { value: floating ? 1 : 0 } },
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
