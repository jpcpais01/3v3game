#!/usr/bin/env node
/**
 * Asset pipeline: Meshy FBX/GLB → small, phone-ready GLB.
 *
 *   npm run optimize-models -- <input.fbx|.glb> <output.glb> [options]
 *
 * Options
 *   --tris <n>      target triangle count (simplifies only if the mesh has more)
 *   --tex <px>      max texture size (default 1024)
 *   --normal-tex <px>  max normal-map size (default = --tex)
 *   --smooth        drop the source normals, weld by position+UV and rebuild smooth
 *                   normals (Meshy exports faceted normals; heroes look much better smoothed)
 *   --error <f>     simplifier error budget as a fraction of the mesh size (default 0.01)
 *
 * FBX files are converted with FBX2glTF first (textures next to the .fbx are picked up).
 * Output: meshopt-compressed geometry + WebP textures. Three.js loads it with the
 * MeshoptDecoder already wired in src/render/assets.ts.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, meshopt, prune, simplify, textureCompress, weld } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';

const require = createRequire(import.meta.url);
const args = process.argv.slice(2);
const flag = (name, def) => {
  const i = args.indexOf(name);
  if (i < 0) return def;
  const v = args[i + 1];
  return v === undefined || v.startsWith('--') ? true : v;
};
const VALUE_FLAGS = ['--tris', '--tex', '--normal-tex', '--error'];
const [input, output] = args.filter((a, i) => !a.startsWith('--') && !VALUE_FLAGS.includes(args[i - 1]));
if (!input || !output) {
  console.log('usage: optimize-models <input.fbx|.glb> <output.glb> [--tris n] [--tex 1024] [--normal-tex px] [--smooth] [--error 0.01]');
  process.exit(1);
}
const targetTris = +flag('--tris', 0);
const texSize = +flag('--tex', 1024);
const normalTex = +flag('--normal-tex', texSize);
const smooth = !!flag('--smooth', false);
const error = +flag('--error', 0.01);

let src = input;
if (/\.fbx$/i.test(input)) {
  const bin = path.join(path.dirname(require.resolve('fbx2gltf/package.json')), 'bin', os.type(), os.type() === 'Windows_NT' ? 'FBX2glTF.exe' : 'FBX2glTF');
  fs.chmodSync(bin, 0o755);
  const tmp = path.join(os.tmpdir(), `fbx-${process.pid}`);
  execFileSync(bin, ['--binary', '--input', input, '--output', tmp], { stdio: 'inherit' });
  src = tmp + '.glb';
}

await MeshoptEncoder.ready;
await MeshoptSimplifier.ready;
await MeshoptDecoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder });
const doc = await io.read(src);
const root = doc.getRoot();

const triCount = () => root.listMeshes().reduce((n, m) => n + m.listPrimitives().reduce((k, p) => k + (p.getIndices()?.getCount() ?? p.getAttribute('POSITION').getCount()) / 3, 0), 0);
const before = triCount();

if (smooth) for (const m of root.listMeshes()) for (const p of m.listPrimitives()) p.getAttribute('NORMAL')?.dispose();

await doc.transform(weld());
if (targetTris && before > targetTris) await doc.transform(simplify({ simplifier: MeshoptSimplifier, ratio: targetTris / before, error }));

if (smooth) {
  // area-weighted smooth normals
  for (const m of root.listMeshes())
    for (const p of m.listPrimitives()) {
      const pos = p.getAttribute('POSITION');
      const idx = p.getIndices();
      const n = new Float32Array(pos.getCount() * 3);
      const a = [0, 0, 0], b = [0, 0, 0], c = [0, 0, 0];
      const count = idx ? idx.getCount() : pos.getCount();
      for (let i = 0; i < count; i += 3) {
        const ia = idx ? idx.getScalar(i) : i, ib = idx ? idx.getScalar(i + 1) : i + 1, ic = idx ? idx.getScalar(i + 2) : i + 2;
        pos.getElement(ia, a); pos.getElement(ib, b); pos.getElement(ic, c);
        const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
        const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
        const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
        for (const v of [ia, ib, ic]) { n[v * 3] += nx; n[v * 3 + 1] += ny; n[v * 3 + 2] += nz; }
      }
      for (let i = 0; i < n.length; i += 3) {
        const l = Math.hypot(n[i], n[i + 1], n[i + 2]) || 1;
        n[i] /= l; n[i + 1] /= l; n[i + 2] /= l;
      }
      p.setAttribute('NORMAL', doc.createAccessor().setType('VEC3').setArray(n).setBuffer(root.listBuffers()[0]));
    }
}

await doc.transform(
  textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [normalTex, normalTex], slots: /^normalTexture$/, quality: 92 }),
  textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [texSize, texSize], slots: /^(?!normalTexture).*$/, quality: 88 }),
  dedup(),
  prune(),
  meshopt({ encoder: MeshoptEncoder, level: 'medium' }),
);
await io.write(output, doc);
const kb = (fs.statSync(output).size / 1024).toFixed(0);
console.log(`${path.basename(input)} → ${path.basename(output)}: ${before | 0} → ${triCount() | 0} tris, ${kb} KB`);
