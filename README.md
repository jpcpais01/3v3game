# Heroes Arena

A mobile auto-battler in the spirit of Teamfight Tactics, built as an installable PWA.
Each player puts 3 of 5 heroes on a hex board, then the heroes fight on their own.
The first player to win 3 rounds takes the match. You can play the AI or a friend online.

- **Engine:** Three.js, Vite, TypeScript, and `postprocessing` for bloom, ACES tone mapping and SMAA.
- **Battle sim:** deterministic lockstep at 30 ticks per second with a seeded RNG. Both phones simulate the same battle, so online play only sends hero placements.
- **Multiplayer relay:** one Vercel WebSocket function. Rooms use Redis when it is configured and fall back to in-memory otherwise.
- **Art:** Meshy models, auto-rigged at load time onto one shared skeleton. Every animation is authored in code (`src/render/rig.ts`).

## Run it

```bash
npm install
npm run dev        # game + local WebSocket relay on http://localhost:5173
npm test           # determinism check + 300-battle balance matrix
npm run build      # type-check + production build (dist/)
```

Useful URLs while developing:

- `/?room=ABCDE` joins a room directly.
- `/?dev=1` opens the model test scene. Add `&line=1&pitch=8&zoom=8&ty=1.1` for a front line-up, and `&pose=Attack&f=0.4` to freeze a clip.

## Deploy to Vercel

1. Import the repository in Vercel. It detects Vite (`vercel.json` holds the settings).
2. **Online rooms across servers:** in the project, open **Storage → Marketplace**, add **Upstash for Redis**, and connect it to the project. This sets `REDIS_URL` or `KV_URL`, and the relay (`api/ws.js`) uses it automatically.
   Without Redis, rooms still work, but only while both players land on the same server instance.
3. Deploy. On a phone, open the site and use **Add to Home Screen** to get the fullscreen app.

## Heroes

| Hero | Role | Passive | Ability | Special |
| --- | --- | --- | --- | --- |
| Torvak | Vanguard | Unbreakable | Bulwark Charge | Aegis of the Fallen Star |
| Cinderra | Arcanist | Kindle | Flare Orb | Cataclysm |
| Nyx | Assassin | Shadowstep | Rending Fang | Eclipse |
| Lyra | Marksman | Static Charge | Piercing Gale | Thunderhead Volley |
| Sylvara | Warden | Bloom | Thornbind | Verdant Sanctuary |

Stats use original names: **Health**, **Might** (physical power), **Arcana** (magic power), **Guard** (armour), **Ward** (magic resist), **Haste** (cooldown speed), **Tempo** (attack speed), **Reach**, **Stride** (move speed), **Precision** (crit chance) and **Surge** (energy for the Special).
All kits live in `src/sim/heroes.ts`.

## Art pipeline

Everything in `public/models/` is listed in `public/models/manifest.json`. Anything missing falls back to a procedural stand-in, so the game always runs.

### 1. Optimise a Meshy export

```bash
# heroes: smooth normals, about 14k tris, 1024px textures
npm run optimize-models -- path/to/Hero.fbx public/models/hero.glb --tris 14000 --smooth
# weapons
npm run optimize-models -- path/to/Sword.fbx public/models/hero_sword.glb --tex 512 --tris 2500 --smooth
# map: about 200k tris, 2048px textures (use --tex 4096 for a 4K version)
npm run optimize-models -- path/to/map.glb public/models/map.glb --tris 200000 --tex 2048
```

The script takes `.fbx` (converted with FBX2glTF) or `.glb`. It welds and simplifies with meshoptimizer, converts textures to WebP, and compresses geometry with meshopt. Heroes come out at about 0.5 MB each.

### 2. Heroes

Heroes must be unrigged and in a strict T-pose, facing +Z. The auto-rigger (`src/render/autorig.ts`) finds the joints from the mesh, builds the shared skeleton, and paints skin weights by body region, so cloth and skirts follow the hips instead of tearing between the legs.

```json
"torvak": {
  "file": "torvak.glb",
  "height": 2.15,
  "landmarks": { "armY": 0.56 },
  "weapons": [
    { "file": "torvak_sword.glb", "bone": "hand.R", "length": 0.62,
      "dir": [-0.12, 0.55, 0.83], "face": [1, 0, 0], "grip": 0.1 }
  ]
}
```

- `landmarks` is optional. It overrides the detected joints, as fractions of the hero's height: `armY`, `shoulderX`, `wristX`, `crotchY`, `neckY`, `hipX`.
- Weapons are described in the hero's fighting stance:
  - `dir` is the direction the weapon's +Y (its tip) points.
  - `face` is the direction its +Z (blade flat or shield front) faces.
  - `grip` is where the fist holds it along its height, from 0 (bottom) to 1 (top).
  - `length` is the weapon's height in hero-heights.
  - `mirror: true` makes a left-hand copy.

### 3. Map

```json
"map": {
  "file": "map.glb", "fileHD": "map_4k.glb",
  "scale": 11.2, "position": [0.17, -1.467, 0.17],
  "sky": "floating", "groundY": -0.96,
  "trees": { "file": "tree.glb", "items": [ { "pos": [6.13, -1.02, -6.75], "height": 4.6, "hue": 0, "stretch": 1.05 } ] }
}
```

- `scale` and `position` put the dais top at y = 0, under the 5×6 hex board.
- `fileHD` is optional. Phones on the high quality tier load it, and if it fails they fall back to `file`.
- `sky: "floating"` swaps the water for open sky: a sunset cloud sea below, a thin cloud layer and distant floating rocks.
- `trees` are drawn in one instanced call. Each tree gets its own size, shape (`stretch`, random mirror and rotation) and blossom `hue`, plus wind sway and GPU petals falling from the canopy.
- `scripts/strip-map-trees.mjs` removes trees baked into a map mesh, so the instanced trees can replace them.

## Performance

- Quality tiers (`low`, `medium`, `high`) are picked from the GPU and can be changed in Settings. They control the shadow map size, particle counts, post-processing and render scale.
- Dynamic resolution keeps the frame rate steady.
- Draw calls: each hero is 1 to 3, the map is 1, all trees together are 1, and all petals are 1.
- Only the sim runs on the CPU. Sway, petals, clouds and water run in shaders.

## Layout

```
src/sim       deterministic battle simulation (no Three.js imports)
src/render    engine, arena/island, sky, heroes, rig + auto-rigger, VFX, battle playback
src/game      game flow, planning board, AI opponent, networking
src/ui        HUD styles, health bars, floating text
api/          Vercel WebSocket relay (+ Redis)
scripts/      art pipeline
tests/        sim determinism + balance
```
