// Records the dev motion lab (real game runtime) for one or more heroes.
// usage: node scripts/keyed/lab-rec.mjs <baseUrl> <outDir> <hero,hero> [mode] [seconds] [yaw]
import { createRequire } from 'module';
const req = createRequire(import.meta.url);
let chromium; try { ({ chromium } = req('playwright')); } catch { ({ chromium } = createRequire('/x/')('playwright')); }
import fs from 'fs';
const [base, outDir, heroes, mode = '', secs = '', yaw = '35'] = process.argv.slice(2);
const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const p = await b.newPage({ viewport: { width: 720, height: 720 } });
p.on('pageerror', (e) => console.log('[err]', e.message));
await p.goto(`${base}/?dev=1`);
await p.waitForFunction(() => window.__ready, null, { timeout: 180000 });
await p.evaluate(() => { window.__manual = true; });
fs.mkdirSync(outDir, { recursive: true });
for (const id of heroes.split(',')) {
  const dir = `${outDir}/${id}`; fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
  const len = await p.evaluate(([id, mode, yaw, seq]) => {
    window.__labMode = mode || undefined;
    window.__labSeq = seq;
    for (const v of window.__views) v.group.visible = v.id === id;
    window.__lab(id, +yaw);
    return window.__labLen;
  }, [id, mode, yaw, process.env.SEQ ? JSON.parse(process.env.SEQ) : undefined]);
  const T = +secs || len; const fps = 30;
  const t0 = Date.now();
  for (let i = 0; i < T * fps; i++) {
    const d = await p.evaluate(() => { window.__engineRef.frame(1 / 30); return window.__engineRef.renderer.domElement.toDataURL('image/jpeg', 0.9); });
    fs.writeFileSync(`${dir}/${String(i).padStart(5, '0')}.jpg`, Buffer.from(d.split(',')[1], 'base64'));
  }
  console.log(id, T * fps, 'frames in', ((Date.now() - t0) / 1000).toFixed(0), 's');
}
await b.close();
