import { createRequire } from 'module'; const { chromium } = createRequire('/x/')('playwright');
import http from 'http'; import fs from 'fs'; import path from 'path'; import { execSync } from 'child_process';
const root = path.resolve('.');
const types = { '.js': 'text/javascript', '.html': 'text/html' };
const srv = http.createServer((q, r) => { const f = path.join(root, decodeURIComponent(q.url.split('?')[0])); if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end(); } r.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(r); });
await new Promise((r) => srv.listen(0, r)); const PORT = srv.address().port;
// usage: node run.mjs clip outName mode   mode: video | stills:t1,t2,...
const [clip, outName, mode = 'video', fpsArg = '60'] = process.argv.slice(2);
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
page.on('console', (m) => console.log('[page]', m.text()));
page.on('pageerror', (e) => console.log('[err]', e.message));
await page.goto(`http://localhost:${PORT}/index.html`);
await page.waitForFunction(() => window.__ready, null, { timeout: 60000 });
const { duration } = await page.evaluate((c) => window.setup(c), clip);
const dir = `/home/claude/out/${outName}`; fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
const save = async (t, i, note) => { const d = await page.evaluate(([t, n]) => window.frame(t, { note: n }), [t, note]); fs.writeFileSync(`${dir}/${String(i).padStart(5, '0')}.jpg`, Buffer.from(d.split(',')[1], 'base64')); };
const fps = +fpsArg;
if (mode.startsWith('stills')) {
  const ts = mode.split(':')[1].split(',').map(Number);
  // warm trail by stepping a few frames before each still
  let i = 0; for (const t of ts) { for (let k = 6; k > 0; k--) await page.evaluate((t) => window.frame(t), t - k / 60); await save(t, i++); }
} else {
  let times = []; for (let t = 0; t <= duration; t += 1 / fps) times.push([t, '']);
  const slow = mode.includes('slow:') ? mode.split('slow:')[1] : null;
  if (slow) { const [ab, rate] = slow.split('@'); const [a, b] = ab.split('-').map(Number); for (let i = 0; i < 12; i++) times.push([a - 0.25, '']); for (let t = a - 0.25; t <= b; t += rate / fps) times.push([t, `SLOW MOTION ${Math.round(1 / rate * 10) / 10}x slower`]); }
  let i = 0; const t0 = Date.now();
  for (const [t, n] of times) { await save(t, i++, n); }
  console.log('frames', i, 'in', (Date.now() - t0) / 1000, 's');
  execSync(`ffmpeg -y -loglevel error -framerate ${fps} -i ${dir}/%05d.jpg -c:v libx264 -crf 18 -preset slow -pix_fmt yuv420p -movflags +faststart /home/claude/out/${outName}.mp4`);
}
await browser.close(); srv.close();
