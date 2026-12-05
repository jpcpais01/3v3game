#!/usr/bin/env node
/**
 * Cuts baked-in props out of a Meshy map so they can be replaced by separate,
 * animated models (gates, trees, crucibles, statues, ...).
 *
 *   node scripts/cut-map-props.mjs <map.glb> <out.glb> <boxes.json>
 *
 * boxes.json: [{ "name": "gate_back", "x0": -0.2, "x1": 0.2, "z0": -0.95, "z1": -0.7, "y0": 0.235 }, ...]
 * optional per box: "capFrom": "highest" to texture the hole cap from the top of its rim
 * in the map's own units (as exported, before the manifest scale).
 * Every triangle whose centre lies inside a box and above its y0 (the ground
 * level there) is removed. Fragments left floating are dropped, and each hole
 * in the ground is capped with a flat patch that reuses the texture of the
 * ground right next to it, so nothing shows through under the new model.
 * Prints the bounds of what was removed per box: use them to place the new models.
 * Run optimize-models on the result afterwards.
 */
import fs from 'node:fs';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { compactPrimitive, prune } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';

const [input, output, boxesFile] = process.argv.slice(2);
if (!input || !output || !boxesFile) {
  console.log('usage: cut-map-props <map.glb> <out.glb> <boxes.json>');
  process.exit(1);
}
const boxes = JSON.parse(fs.readFileSync(boxesFile, 'utf8'));
const MIN_FRAGMENT = 400; // triangles

await MeshoptDecoder.ready;
await MeshoptEncoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });
const doc = await io.read(input);
const node = doc.getRoot().listNodes().find((n) => n.getMesh());
const prim = node.getMesh().listPrimitives()[0];
const posA = prim.getAttribute('POSITION');
const uvA = prim.getAttribute('TEXCOORD_0');
const nA = prim.getAttribute('NORMAL');
const P = posA.getArray();
const UV = uvA.getArray();
const idx = prim.getIndices().getArray();
const N = posA.getCount();
const T = idx.length / 3;

// ── 1. mark triangles inside the boxes ──
const remove = new Uint8Array(T);
const stats = boxes.map(() => ({ n: 0, min: [9, 9, 9], max: [-9, -9, -9] }));
for (let t = 0; t < T; t++) {
  const a = idx[t * 3] * 3, b = idx[t * 3 + 1] * 3, c = idx[t * 3 + 2] * 3;
  const x = (P[a] + P[b] + P[c]) / 3, y = (P[a + 1] + P[b + 1] + P[c + 1]) / 3, z = (P[a + 2] + P[b + 2] + P[c + 2]) / 3;
  for (let k = 0; k < boxes.length; k++) {
    const bx = boxes[k];
    if (x < bx.x0 || x > bx.x1 || z < bx.z0 || z > bx.z1 || y < bx.y0) continue;
    remove[t] = 1;
    const s = stats[k];
    s.n++;
    for (const v of [a, b, c]) for (let j = 0; j < 3; j++) { s.min[j] = Math.min(s.min[j], P[v + j]); s.max[j] = Math.max(s.max[j], P[v + j]); }
    break;
  }
}

// ── 2. drop fragments no longer connected to the island ──
const rep = new Int32Array(N);
{
  const seen = new Map();
  for (let i = 0; i < N; i++) {
    const key = `${P[i * 3].toFixed(5)},${P[i * 3 + 1].toFixed(5)},${P[i * 3 + 2].toFixed(5)}`;
    let r = seen.get(key);
    if (r === undefined) { r = i; seen.set(key, i); }
    rep[i] = r;
  }
}
const par = new Int32Array(N).map((_, i) => i);
const find = (x) => { while (par[x] !== x) { par[x] = par[par[x]]; x = par[x]; } return x; };
for (let t = 0; t < T; t++) {
  if (remove[t]) continue;
  const p0 = find(rep[idx[t * 3]]);
  par[p0] = find(rep[idx[t * 3 + 1]]);
  par[find(rep[idx[t * 3 + 2]])] = find(rep[idx[t * 3 + 1]]);
}
const size = new Map();
for (let t = 0; t < T; t++) if (!remove[t]) { const r = find(rep[idx[t * 3]]); size.set(r, (size.get(r) || 0) + 1); }
let frag = 0;
const keepTri = new Uint8Array(T);
for (let t = 0; t < T; t++) {
  if (remove[t]) continue;
  if (size.get(find(rep[idx[t * 3]])) < MIN_FRAGMENT) { frag++; continue; }
  keepTri[t] = 1;
}

// ── 3. cap the holes: boundary loops inside each box get a flat fan ──
// boundary edges = edges (by welded vertex) used by exactly one kept triangle
const edgeKey = (a, b) => (a < b ? `${a}_${b}` : `${b}_${a}`);
const edgeCount = new Map();
for (let t = 0; t < T; t++) {
  if (!keepTri[t]) continue;
  for (let j = 0; j < 3; j++) {
    const a = rep[idx[t * 3 + j]], b = rep[idx[t * 3 + ((j + 1) % 3)]];
    const k = edgeKey(a, b);
    const e = edgeCount.get(k);
    if (e) e.n++;
    else edgeCount.set(k, { n: 1, a, b, va: idx[t * 3 + j], vb: idx[t * 3 + ((j + 1) % 3)] });
  }
}
const inBox = (v, pad = 0.03) => boxes.findIndex((bx) => P[v * 3] > bx.x0 - pad && P[v * 3] < bx.x1 + pad && P[v * 3 + 2] > bx.z0 - pad && P[v * 3 + 2] < bx.z1 + pad);
const next = new Map(); // directed boundary edges, walked in the kept triangles' winding reversed
for (const e of edgeCount.values()) {
  if (e.n !== 1) continue;
  if (inBox(e.a) < 0 || inBox(e.b) < 0) continue;
  // the hole is on the other side of the kept triangle: walk b -> a
  if (!next.has(e.b)) next.set(e.b, []);
  next.get(e.b).push({ to: e.a, vFrom: e.vb, vTo: e.va });
}
const newPos = [], newUV = [], newNrm = [], newIdx = [];
let base = N;
const used = new Set();
let caps = 0;
for (const start of next.keys()) {
  if (used.has(start)) continue;
  const loop = [];
  let cur = start;
  let guard = 0;
  while (guard++ < 20000) {
    const outs = next.get(cur);
    if (!outs) break;
    const o = outs.find((x) => !used.has(`${cur}>${x.to}`));
    if (!o) break;
    used.add(`${cur}>${o.to}`);
    used.add(cur);
    loop.push(o.vFrom);
    cur = o.to;
    if (cur === start) break;
  }
  if (cur !== start || loop.length < 3) continue;
  // centroid, at the lowest boundary height so the patch sits flat on the ground
  let cx = 0, cz = 0, cy = 9;
  for (const v of loop) { cx += P[v * 3]; cz += P[v * 3 + 2]; cy = Math.min(cy, P[v * 3 + 1]); }
  cx /= loop.length; cz /= loop.length;
  // texture: every patch vertex reuses the UV of one ground vertex on the loop (a uniform ground colour, no smearing).
  // "capFrom": "highest" picks the top of the rim instead of its lowest point (avoids lava channels)
  const bx = boxes[inBox(loop[0])] ?? {};
  let best = loop[0];
  for (const v of loop) if (bx.capFrom === 'highest' ? P[v * 3 + 1] > P[best * 3 + 1] : P[v * 3 + 1] < P[best * 3 + 1]) best = v;
  const u0 = UV[best * 2], v0 = UV[best * 2 + 1];
  const c = base++;
  newPos.push(cx, cy, cz); newUV.push(u0, v0); newNrm.push(0, 1, 0);
  const ring = loop.map((v) => {
    const id = base++;
    newPos.push(P[v * 3], P[v * 3 + 1], P[v * 3 + 2]); newUV.push(u0, v0); newNrm.push(0, 1, 0);
    return id;
  });
  for (let i = 0; i < ring.length; i++) newIdx.push(c, ring[i], ring[(i + 1) % ring.length]);
  caps++;
}

// ── 4. write ──
const keep = [];
for (let t = 0; t < T; t++) if (keepTri[t]) keep.push(idx[t * 3], idx[t * 3 + 1], idx[t * 3 + 2]);
// cap triangles: make them face up
for (let i = 0; i < newIdx.length; i += 3) {
  const g = (id) => (id < N ? [P[id * 3], P[id * 3 + 1], P[id * 3 + 2]] : newPos.slice((id - N) * 3, (id - N) * 3 + 3));
  const [a, b, c] = [g(newIdx[i]), g(newIdx[i + 1]), g(newIdx[i + 2])];
  const ny = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]);
  if (ny < 0) keep.push(newIdx[i], newIdx[i + 2], newIdx[i + 1]);
  else keep.push(newIdx[i], newIdx[i + 1], newIdx[i + 2]);
}
const cat = (arr, extra) => { const o = new Float32Array(arr.length + extra.length); o.set(arr); o.set(extra, arr.length); return o; };
posA.setArray(cat(P, newPos));
uvA.setArray(cat(UV, newUV));
if (nA) nA.setArray(cat(nA.getArray(), newNrm));
for (const sem of prim.listSemantics()) if (!['POSITION', 'TEXCOORD_0', 'NORMAL'].includes(sem)) prim.setAttribute(sem, null);
prim.getIndices().setArray(new Uint32Array(keep));
compactPrimitive(prim);
await doc.transform(prune());
await io.write(output, doc);
console.log(`removed ${remove.reduce((s, v) => s + v, 0)} prop triangles, ${frag} fragment triangles, capped ${caps} holes; ${keep.length / 3} triangles left`);
boxes.forEach((b, k) => {
  const s = stats[k];
  const f = (v) => +v.toFixed(3);
  console.log(`${b.name}: ${s.n} tris, centre ${f((s.min[0] + s.max[0]) / 2)},${f((s.min[2] + s.max[2]) / 2)} base ${f(s.min[1])} top ${f(s.max[1])} size ${f(s.max[0] - s.min[0])}x${f(s.max[2] - s.min[2])}`);
});
