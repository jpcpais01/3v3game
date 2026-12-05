// Bakes the hand-keyed clips onto each hero's skeleton: node scripts/keyed/bake.mjs [out]
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { Performer, setBody, bake, D } from './rig.js';
import { HERO_CLIPS } from './heroes.js';
const here = path.dirname(fileURLToPath(import.meta.url));
const out = process.argv[2] ?? path.join(here, '../../public/anim/keyed.json');
const REST = JSON.parse(fs.readFileSync(path.join(here, 'rest.json'), 'utf8'));
const lib = { fps: 30, clips: {} };
for (const [hero, make] of Object.entries(HERO_CLIPS)) {
  setBody(REST[hero].rest);
  for (const [name, clip] of Object.entries(make(D))) {
    const perf = new Performer(clip);
    const b = bake(perf, { from: clip.from ?? 0, to: clip.to ?? clip.duration, impact: clip.impact, loop: !!clip.loop, travel: clip.travel });
    if (clip.keep) b.keep = clip.keep;
    lib.clips[`${hero}/${name}`] = b;
    console.log(`${hero}/${name}`, b.dur.toFixed(2) + 's', 'impact', b.impact.toFixed(2));
  }
}
fs.writeFileSync(out, JSON.stringify(lib));
console.log('wrote', out, (fs.statSync(out).size / 1024).toFixed(0) + ' KB');
