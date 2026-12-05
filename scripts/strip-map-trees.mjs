#!/usr/bin/env node
/**
 * Removes baked-in blossom trees from a Meshy map mesh so they can be replaced
 * by the instanced, wind-animated trees (see "trees" in public/models/manifest.json).
 *
 *   node scripts/strip-map-trees.mjs <map.glb> <out.glb> '<boxes json>'
 *
 * boxes: [{ "x0": .., "x1": .., "z0": .., "z1": .. }, ...] in the map's own units
 * (as loaded, before the manifest scale). Inside each box it deletes pink
 * blossom triangles above the ground and bark-coloured trunk/branch triangles,
 * judged by the base-colour texture, then drops tiny floating fragments.
 * Prints the trunk base of every tree so the new trees can go on the same spots.
 * Run optimize-models on the result afterwards (simplify + textures + meshopt).
 *
 * Defaults are tuned for "Blossom Sanctuary of the Sky".
 */
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { compactPrimitive, prune } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';
import sharp from 'sharp';

const [input, output, boxesArg] = process.argv.slice(2);
if (!input || !output) {
  console.log("usage: strip-map-trees <map.glb> <out.glb> '[{\"x0\":0.44,\"x1\":0.72,\"z0\":-0.75,\"z1\":-0.45}]'");
  process.exit(1);
}
const boxes = boxesArg
  ? JSON.parse(boxesArg)
  : [
      { x0: 0.438, x1: 0.719, z0: -0.75, z1: -0.453 },
      { x0: -0.953, x1: -0.672, z0: -0.516, z1: -0.234 },
      { x0: -0.797, x1: -0.547, z0: 0.391, z1: 0.656 },
    ];
const PAD = 0.035;
const CANOPY_MIN_Y = 0.11; // blossoms below this are flower beds on the ground: keep them
const TRUNK_MIN_Y = 0.045; // ground level around the trees
const MIN_FRAGMENT = 700; // triangles

await MeshoptDecoder.ready;
await MeshoptEncoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });
const doc = await io.read(input);
const node = doc.getRoot().listNodes().find((n) => n.getMesh());
const prim = node.getMesh().listPrimitives()[0];
const world = node.getWorldMatrix();
const tex = prim.getMaterial().getBaseColorTexture();
const { data, info } = await sharp(Buffer.from(tex.getImage())).raw().toBuffer({ resolveWithObject: true });
const pos = prim.getAttribute('POSITION'), uv = prim.getAttribute('TEXCOORD_0'), idx = prim.getIndices().getArray();
const N = pos.getCount();
const W = new Float32Array(N * 3);
const a = [0, 0, 0];
for (let i = 0; i < N; i++) {
  pos.getElement(i, a);
  for (let k = 0; k < 3; k++) W[i * 3 + k] = world[k] * a[0] + world[4 + k] * a[1] + world[8 + k] * a[2] + world[12 + k];
}
const isPink = (r, g, b) => r > 140 && b > 90 && r - g > 40 && b > g;
const isBark = (r, g, b) => {
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
  return r >= g && g >= b - 6 && mx < 190 && mx - mn > 28 && r - b > 25 && !(g > r * 0.95);
};
const T = idx.length / 3;
const remove = new Uint8Array(T);
const bases = boxes.map(() => ({ x: 0, z: 0, n: 0 }));
const t2 = [0, 0];
for (let t = 0; t < T; t++) {
  let x = 0, y = 0, z = 0, u = 0, v = 0;
  for (let j = 0; j < 3; j++) {
    const vi = idx[t * 3 + j];
    x += W[vi * 3]; y += W[vi * 3 + 1]; z += W[vi * 3 + 2];
    uv.getElement(vi, t2); u += t2[0]; v += t2[1];
  }
  x /= 3; y /= 3; z /= 3; u /= 3; v /= 3;
  const k = boxes.findIndex((b) => x >= b.x0 - PAD && x <= b.x1 + PAD && z >= b.z0 - PAD && z <= b.z1 + PAD);
  if (k < 0) continue;
  const px = Math.min(info.width - 1, Math.max(0, Math.floor((u - Math.floor(u)) * info.width)));
  const py = Math.min(info.height - 1, Math.max(0, Math.floor((v - Math.floor(v)) * info.height)));
  const o = (py * info.width + px) * info.channels;
  const [r, g, b] = [data[o], data[o + 1], data[o + 2]];
  if (isPink(r, g, b) && y > CANOPY_MIN_Y) remove[t] = 1;
  else if (isBark(r, g, b) && y > TRUNK_MIN_Y) {
    remove[t] = 1;
    if (y < TRUNK_MIN_Y + 0.035) { bases[k].x += x; bases[k].z += z; bases[k].n++; }
  }
}
// drop leftover fragments that are no longer connected to the island
const P = pos.getArray();
const rep = new Int32Array(N);
const seen = new Map();
for (let i = 0; i < N; i++) {
  const key = `${P[i * 3].toFixed(5)},${P[i * 3 + 1].toFixed(5)},${P[i * 3 + 2].toFixed(5)}`;
  let r = seen.get(key);
  if (r === undefined) { r = i; seen.set(key, i); }
  rep[i] = r;
}
const par = new Int32Array(N).map((_, i) => i);
const find = (x) => { while (par[x] !== x) { par[x] = par[par[x]]; x = par[x]; } return x; };
for (let t = 0; t < T; t++) {
  if (remove[t]) continue;
  const p0 = find(rep[idx[t * 3]]), p1 = find(rep[idx[t * 3 + 1]]);
  par[p0] = p1;
  par[find(rep[idx[t * 3 + 2]])] = find(p1);
}
const size = new Map();
for (let t = 0; t < T; t++) if (!remove[t]) { const r = find(rep[idx[t * 3]]); size.set(r, (size.get(r) || 0) + 1); }
const keep = [];
let frag = 0;
for (let t = 0; t < T; t++) {
  if (remove[t]) continue;
  if (size.get(find(rep[idx[t * 3]])) < MIN_FRAGMENT) { frag++; continue; }
  keep.push(idx[t * 3], idx[t * 3 + 1], idx[t * 3 + 2]);
}
prim.getIndices().setArray(new Uint32Array(keep));
compactPrimitive(prim);
await doc.transform(prune());
await io.write(output, doc);
console.log(`removed ${remove.reduce((s, v) => s + v, 0)} tree triangles and ${frag} fragment triangles; ${keep.length / 3} left`);
console.log('trunk bases (map units):', JSON.stringify(bases.map((b) => ({ x: +(b.x / b.n).toFixed(3), z: +(b.z / b.n).toFixed(3) }))));
