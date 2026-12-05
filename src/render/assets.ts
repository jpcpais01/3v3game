/**
 * Optional art drop-in. Everything listed in public/models/manifest.json is
 * loaded; anything missing falls back to the procedural version.
 *
 * {
 *   "heroes": {
 *     "torvak": {
 *       "file": "torvak.glb",          // unrigged T-pose mesh (auto-rigged on load)
 *       "rotationY": 0,                 // radians, if the model doesn't face +Z
 *       "landmarks": { "armY": 0.56 },  // optional rig overrides, fractions of height
 *       "weapons": [ { "file": "torvak_sword.glb", "bone": "hand.R", "length": 0.6,
 *                       "dir": [-0.1,0.55,0.83], "face": [1,0,0], "grip": 0.12 } ]
 *     }
 *   },
 *   "map": { "file": "map.glb", "scale": 1, "position": [0,0,0], "rotationY": 0,
 *            "shading": "lit" | "baked", "waterY": -1.05, "board": "tiles" | "overlay" }
 * }
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { KTX2Loader } from 'three/examples/jsm/loaders/KTX2Loader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import type { HeroId } from '../sim/types';
import type { LandmarkOverrides } from './autorig';
import type { BoneName } from './rig';
import type { TreeItem } from './island';

export interface WeaponManifest {
  file: string;
  bone: BoneName;
  /** model height (its +Y extent) in hero-height units */
  length?: number;
  /** stance-space direction the weapon's +Y (tip) points to */
  dir?: [number, number, number];
  /** stance-space direction the weapon's +Z (blade flat / shield front) roughly faces */
  face?: [number, number, number];
  /** where the hand holds it along +Y: 0 bottom … 1 top (default 0.12) */
  grip?: number;
  /** bone-local grip point (defaults to the middle of the fist) */
  offset?: [number, number, number];
  /** extra stance-space nudge of the grip point */
  stanceOffset?: [number, number, number];
  /** mirror on X (left-hand copy of a one-handed weapon) */
  mirror?: boolean;
  /** hand weapons: point the tip toward the little finger instead of the thumb (reverse grip) */
  flip?: boolean;
  /** hand weapons: spin around the handle, degrees */
  roll?: number;
}
export interface HeroManifest {
  file: string;
  /** in-game height in world units (default: the stand-in's height) */
  height?: number;
  rotationY?: number;
  landmarks?: LandmarkOverrides;
  weapons?: WeaponManifest[];
}
export interface MapManifest {
  file: string;
  scale?: number;
  position?: [number, number, number];
  rotationY?: number;
  shading?: 'lit' | 'baked';
  waterY?: number;
  board?: 'tiles' | 'overlay';
  /** higher-resolution version (e.g. 4K textures), used on the "high" quality tier */
  fileHD?: string;
  /** "floating": open sky all around with clouds below (no water) */
  sky?: 'water' | 'floating';
  /** instanced trees placed on the map (world positions after the map transform) */
  trees?: { file: string; items: TreeItem[] };
  /** world y of the ground around the trees (petals fade out below it) */
  groundY?: number;
  /** world-space rectangle [x0, x1, z0, z1] paved with decorative hex tiles around the board */
  floorFill?: [number, number, number, number];
  /** themed dressing built in code (lighting, sky, animated props) */
  theme?: 'blossom' | 'skyforge';
  /** separate models placed on the map, positions in the map's own units (before scale) */
  props?: PropItem[];
  /** small floating islands drifting around the map */
  islets?: IsletConfig;
}
export interface IsletConfig {
  /** one model, or several used in turn */
  file?: string;
  files?: string[];
  count: number;
  /** models stood on top of the first few islets */
  riders?: { file: string; height: number }[];
  /** glowing ember cracks (Skyforge look) */
  glow?: boolean;
  /** explicit spots [x, y, z, height] in world units (otherwise a ring around the map) */
  spots?: [number, number, number, number][];
}
export type PropKind = 'gate' | 'tree' | 'crucible' | 'statue' | 'static';
export interface PropItem {
  file: string;
  kind?: PropKind;
  /** map units: x, y (ground under the prop), z */
  pos: [number, number, number];
  /** height in map units */
  height: number;
  /** degrees around Y */
  rotY?: number;
  mirror?: boolean;
  /** how far to sink it into the ground, as a fraction of its height */
  sink?: number;
  /** 0 = blue (player) side, 1 = red side: tints gate energy */
  team?: 0 | 1;
}
export interface Manifest {
  heroes: Partial<Record<HeroId, HeroManifest>>;
  map: MapManifest | null;
}
interface ManifestFile extends Partial<Manifest> {
  /** every playable map by id; "map" (or ?map=<id>) picks one */
  maps?: Record<string, MapManifest>;
  defaultMap?: string;
}

const BASE = `${import.meta.env.BASE_URL}models/`;
let loader: GLTFLoader | null = null;

export function gltfLoader(renderer: THREE.WebGLRenderer) {
  if (loader) return loader;
  loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  const ktx2 = new KTX2Loader().setTranscoderPath(`${import.meta.env.BASE_URL}basis/`).detectSupport(renderer);
  loader.setKTX2Loader(ktx2);
  return loader;
}

export async function loadManifest(): Promise<Manifest> {
  try {
    const r = await fetch(`${BASE}manifest.json`, { cache: 'no-cache' });
    if (!r.ok) throw new Error(String(r.status));
    const m = (await r.json()) as ManifestFile;
    const want = new URLSearchParams(location.search).get('map') ?? m.defaultMap;
    const map = (want && m.maps?.[want]) || m.map || (m.maps ? Object.values(m.maps)[0] : null) || null;
    return { heroes: m.heroes ?? {}, map };
  } catch {
    return { heroes: {}, map: null };
  }
}

export async function loadGLB(renderer: THREE.WebGLRenderer, file: string): Promise<THREE.Group> {
  const g = await gltfLoader(renderer).loadAsync(BASE + file);
  return g.scene;
}

/** Map GLB: receives shadows only; optional "baked" shading keeps painted light. */
export async function loadMap(renderer: THREE.WebGLRenderer, m: MapManifest, hd = false): Promise<THREE.Object3D> {
  const scene = await loadGLB(renderer, hd && m.fileHD ? m.fileHD : m.file).catch((e) => {
    if (hd && m.fileHD) return loadGLB(renderer, m.file);
    throw e;
  });
  scene.scale.setScalar(m.scale ?? 1);
  if (m.position) scene.position.set(...m.position);
  scene.rotation.y = m.rotationY ?? 0;
  scene.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    if (m.shading === 'baked') {
      const src = mesh.material as THREE.MeshStandardMaterial;
      mesh.material = new THREE.MeshLambertMaterial({
        map: src.map ?? null,
        color: new THREE.Color(0.62, 0.62, 0.62),
        emissive: new THREE.Color(0.48, 0.48, 0.48),
        emissiveMap: src.map ?? null,
      });
    }
  });
  return scene;
}
