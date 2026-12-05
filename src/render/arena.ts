import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { COLS, ROWS, HEX_SIZE, hexToWorld } from '../sim/board';
import type { Engine } from './engine';
import { G, addWind, paint, srand } from './shared';
import { bakeSky, FOG_COLOR, SUN_COLOR, SUN_DIR, useDuskPalette } from './sky';
import { makeNoise, makeStone, makeWaterNormal } from './textures';
import { loadGLB, loadMap, type MapManifest } from './assets';
import { blossomTrees, fallingPetals, floatingRocks, updateRocks } from './island';
import { worldBelow } from './clouds';
import { Skyforge, bobIslets, modelIslets } from './skyforge';

export const TEAM_COLORS = [new THREE.Color('#3aa0ff'), new THREE.Color('#ff4a5a')];
const DAIS = 6.6; // half size of the stone dais
const WATER_Y = -1.05;

/** "Starfall Sanctum": procedural arena with optional GLB map base. */
export class Arena {
  root = new THREE.Group();
  sun: THREE.DirectionalLight;
  hemi: THREE.HemisphereLight;
  braziers: THREE.Vector3[] = [];
  crystals: THREE.Vector3[] = [];
  private fireLights: THREE.PointLight[] = [];
  private tileGlow!: THREE.InstancedBufferAttribute;
  private tileColor!: THREE.InstancedBufferAttribute;
  private glowTargets = new Float32Array(COLS * ROWS);
  private seamMat!: THREE.ShaderMaterial;
  private cube!: THREE.Texture;
  tiles!: THREE.InstancedMesh;
  private rocks?: THREE.Group;
  private forge?: Skyforge;
  private islets: THREE.Object3D[] = [];
  /** which dressing is active (ambient effects follow it) */
  theme: 'blossom' | 'skyforge' | 'procedural' = 'procedural';

  constructor(private engine: Engine) {
    const scene = engine.scene;
    scene.add(this.root);
    const q = engine.quality;
    scene.fog = new THREE.Fog(FOG_COLOR, 40, 190);

    this.sun = new THREE.DirectionalLight(SUN_COLOR, 2.9);
    this.sun.position.copy(SUN_DIR).multiplyScalar(30);
    this.sun.castShadow = true;
    const sc = this.sun.shadow.camera;
    sc.left = -10.5;
    sc.right = 10.5;
    sc.top = 10.5;
    sc.bottom = -10.5;
    sc.near = 5;
    sc.far = 70;
    this.sun.shadow.mapSize.set(q.shadowMapSize, q.shadowMapSize);
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.025;
    this.sun.shadow.radius = 3;
    this.root.add(this.sun, this.sun.target);
    this.hemi = new THREE.HemisphereLight('#a9c6ff', '#6b4a3a', 0.75);
    this.root.add(this.hemi);
  }

  async build(map?: MapManifest | null) {
    const r = this.engine.renderer;
    let custom: THREE.Object3D | null = null;
    if (map) custom = await loadMap(r, map, this.engine.quality.tier === 'high').catch((e) => (console.warn('map load failed, using procedural map', e), null));
    const floating = !!custom && map!.sky === 'floating';
    const forge = !!custom && map!.theme === 'skyforge';
    this.theme = forge ? 'skyforge' : custom ? 'blossom' : 'procedural';
    if (forge) useDuskPalette();
    this.cube = bakeSky(r, this.engine.scene, this.engine.quality.tier === 'low' ? 128 : 256, floating, forge).cube;
    if (floating) {
      this.engine.scene.fog = new THREE.Fog(FOG_COLOR, 60, 260);
      this.root.add(worldBelow(r, this.engine.quality, forge));
      if (!forge && !map!.islets) {
        this.rocks = floatingRocks();
        this.root.add(this.rocks);
      }
    } else this.buildWater(map?.waterY ?? WATER_Y);
    if (custom && forge) {
      this.root.add(custom);
      this.forge = new Skyforge(this.engine);
      await this.forge.build(map!, custom, this.sun, this.hemi);
      this.root.add(this.forge.root);
      this.braziers.push(...this.forge.crucibles);
      this.crystals.push(...this.forge.crystals);
    } else if (custom) {
      this.root.add(custom);
      if (map!.islets) {
        const rnd = srand(321);
        this.islets = await modelIslets(map!.islets, (f) => loadGLB(r, f), rnd);
        this.root.add(...this.islets);
      }
      if (map!.trees?.items.length) {
        try {
          const src = await loadGLB(r, map!.trees.file);
          const { mesh, canopies } = blossomTrees(src, map!.trees.items);
          this.root.add(mesh);
          this.root.add(fallingPetals(canopies, this.engine.quality, (map!.groundY ?? -1) - 9, map!.trees.items.map((t) => t.hue ?? 0)));
        } catch (e) {
          console.warn('trees failed to load', e);
        }
      }
    } else {
      this.buildDais();
      this.buildPillars();
      this.buildGates();
      this.buildBraziers();
      this.buildCrystals();
      this.buildIslands();
      this.buildMountains();
    }
    // the Skyforge gets real basalt hex tiles over its square forge grid
    this.buildBoard(!!custom && !(forge && map!.board === 'tiles'));
    if (forge && map!.floorFill) this.buildHexFloor(map!.floorFill);
  }

  /**
   * Paves a rectangle around the board with decorative hex tiles on the same lattice,
   * clipped cleanly where they meet the edges, over a dark base slab.
   */
  private buildHexFloor([x0, x1, z0, z1]: [number, number, number, number]) {
    const slab = new THREE.Mesh(new THREE.PlaneGeometry(x1 - x0, z1 - z0), new THREE.MeshStandardMaterial({ color: '#17151c', roughness: 0.95 }));
    slab.rotation.x = -Math.PI / 2;
    slab.position.set((x0 + x1) / 2, -0.01, (z0 + z1) / 2);
    slab.receiveShadow = true;
    this.root.add(slab);
    const inset = 0.07;
    const rx0 = x0 + inset, rx1 = x1 - inset, rz0 = z0 + inset, rz1 = z1 - inset;
    const r = HEX_SIZE * 0.9;
    const geos: THREE.BufferGeometry[] = [];
    const rnd = srand(77);
    const col = new THREE.Color();
    for (let row = -8; row < ROWS + 8; row++)
      for (let c = -8; c < COLS + 8; c++) {
        if (row >= 0 && row < ROWS && c >= 0 && c < COLS) continue; // the real board cells
        const w = hexToWorld(c, row);
        let poly: [number, number][] = [];
        for (let i = 0; i < 6; i++) {
          const a = Math.PI / 6 + (i * Math.PI) / 3;
          // shape space: (x, y) where world z = -y after the rotation below
          poly.push([w.x + Math.cos(a) * r, -w.z + Math.sin(a) * r]);
        }
        // clip against the rectangle (Sutherland–Hodgman), in shape space
        const clip = (keep: (p: [number, number]) => boolean, cut: (a: [number, number], b: [number, number]) => [number, number]) => {
          const out: [number, number][] = [];
          for (let i = 0; i < poly.length; i++) {
            const a = poly[i], b = poly[(i + 1) % poly.length];
            const ka = keep(a), kb = keep(b);
            if (ka) out.push(a);
            if (ka !== kb) out.push(cut(a, b));
          }
          poly = out;
        };
        const atX = (x: number) => (a: [number, number], b: [number, number]): [number, number] => [x, a[1] + ((b[1] - a[1]) * (x - a[0])) / (b[0] - a[0])];
        const atY = (y: number) => (a: [number, number], b: [number, number]): [number, number] => [a[0] + ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]), y];
        clip((p) => p[0] >= rx0, atX(rx0));
        if (poly.length) clip((p) => p[0] <= rx1, atX(rx1));
        if (poly.length) clip((p) => p[1] >= -rz1, atY(-rz1));
        if (poly.length) clip((p) => p[1] <= -rz0, atY(-rz0));
        if (poly.length < 3) continue;
        let area = 0;
        for (let i = 0; i < poly.length; i++) area += poly[i][0] * poly[(i + 1) % poly.length][1] - poly[(i + 1) % poly.length][0] * poly[i][1];
        if (Math.abs(area / 2) < 0.12) continue; // slivers
        const shape = new THREE.Shape(poly.map(([x, y]) => new THREE.Vector2(x - w.x, y + w.z)));
        const bevel = Math.min(0.06, Math.sqrt(Math.abs(area / 2)) * 0.05);
        const g = new THREE.ExtrudeGeometry(shape, { depth: 0.12, bevelEnabled: true, bevelSize: bevel, bevelThickness: 0.05, bevelSegments: 2, curveSegments: 1 });
        g.rotateX(-Math.PI / 2);
        scaleUV(g, 0.2);
        g.translate(w.x, 0.02 + (rnd() - 0.5) * 0.03, w.z);
        col.set('#4c4953').multiplyScalar(0.85 + rnd() * 0.2);
        const cc = new Float32Array(g.attributes.position.count * 3);
        for (let i = 0; i < cc.length; i += 3) cc.set([col.r, col.g, col.b], i);
        g.setAttribute('color', new THREE.BufferAttribute(cc, 3));
        geos.push(g);
      }
    if (!geos.length) return;
    const mat = this.stoneMat('#ffffff', 1, 0.95);
    mat.vertexColors = true;
    mat.normalScale.set(0.55, 0.55);
    const floor = new THREE.Mesh(mergeGeometries(geos), mat);
    floor.receiveShadow = true;
    this.root.add(floor);
  }

  // ─────────────────────────────── water ───────────────────────────────
  private buildWater(y: number) {
    const q = this.engine.quality;
    const mat = new THREE.ShaderMaterial({
      uniforms: THREE.UniformsUtils.merge([
        THREE.UniformsLib.fog,
        {
          uNormal: { value: makeWaterNormal(q.tier === 'low' ? 128 : 256) },
          uNoise: { value: makeNoise(128) },
          uSun: { value: SUN_DIR },
          uSunColor: { value: SUN_COLOR },
          uShallow: { value: new THREE.Color('#25a7a8') },
          uDeep: { value: new THREE.Color('#0a3557') },
          uHalf: { value: DAIS + 0.4 },
        },
      ]),
      fog: true,
      vertexShader: /* glsl */ `
        #include <fog_pars_vertex>
        varying vec3 vWorld;
        void main(){
          vec4 wp = modelMatrix * vec4(position,1.0);
          vWorld = wp.xyz;
          vec4 mvPosition = viewMatrix * wp;
          gl_Position = projectionMatrix * mvPosition;
          #include <fog_vertex>
        }`,
      fragmentShader: /* glsl */ `
        #include <fog_pars_fragment>
        uniform sampler2D uNormal; uniform sampler2D uNoise; uniform samplerCube uEnv;
        uniform vec3 uSun; uniform vec3 uSunColor; uniform vec3 uShallow; uniform vec3 uDeep;
        uniform float uHalf; uniform float uTime;
        varying vec3 vWorld;
        float sdBox(vec2 p, vec2 b){ vec2 d = abs(p)-b; return length(max(d,0.0)) + min(max(d.x,d.y),0.0); }
        void main(){
          vec2 p = vWorld.xz;
          vec2 uv1 = p*0.055 + vec2(0.021,0.013)*uTime;
          vec2 uv2 = p*0.12 + vec2(-0.017,0.026)*uTime;
          vec3 n1 = texture2D(uNormal, uv1).xyz*2.0-1.0;
          vec3 n2 = texture2D(uNormal, uv2).xyz*2.0-1.0;
          vec3 nn = normalize(n1 + n2);
          vec3 N = normalize(vec3(nn.x*0.45, 1.0, nn.y*0.45));
          vec3 V = normalize(cameraPosition - vWorld);
          float fres = 0.03 + 0.97*pow(1.0-max(dot(N,V),0.0), 5.0);
          vec3 R = reflect(-V, N); R.y = abs(R.y);
          vec3 refl = textureCube(uEnv, R).rgb;
          // distance to the dais (rounded square) and stairs
          float d = sdBox(p, vec2(uHalf)) - 0.6;
          d = min(d, sdBox(p - vec2(0.0, 0.0), vec2(2.6, uHalf + 3.2)) - 0.3);
          float depthK = smoothstep(0.0, 9.0, d);
          vec3 base = mix(uShallow, uDeep, depthK);
          // caustics in shallow water
          float c1 = texture2D(uNoise, p*0.18 + vec2(uTime*0.03, 0.0)).g;
          float c2 = texture2D(uNoise, p*0.23 - vec2(0.0, uTime*0.035)).g;
          float caus = pow(1.0 - min(c1, c2), 6.0) * (1.0 - depthK);
          base += vec3(0.6,1.0,0.9) * caus * 0.22;
          // foam lines hugging the shore
          float fn = texture2D(uNoise, p*0.35 + uTime*0.02).r;
          float band = 1.0 - smoothstep(0.0, 0.3 + fn*0.35, d);
          float wave = 0.5 * smoothstep(0.7, 1.0, sin(d*5.0 - uTime*1.6 + fn*5.0)*0.5+0.5) * (1.0 - smoothstep(0.0, 2.2, d));
          float foam = clamp(band + wave*0.55, 0.0, 1.0) * step(0.0, d + 0.4);
          float spec = pow(max(dot(R, uSun), 0.0), 220.0) * 5.0;
          vec3 col = mix(base, refl, fres*0.85);
          col += uSunColor * spec;
          col = mix(col, vec3(1.0,0.98,0.95), foam*0.6);
          gl_FragColor = vec4(col, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
          #include <fog_fragment>
        }`,
    });
    mat.uniforms.uTime = G.uTime;
    mat.uniforms.uEnv = { value: this.cube };
    const water = new THREE.Mesh(new THREE.PlaneGeometry(420, 420), mat);
    water.rotation.x = -Math.PI / 2;
    water.position.y = y;
    this.root.add(water);
  }

  // ─────────────────────────────── stone dais ───────────────────────────────
  private stoneMat(color: THREE.ColorRepresentation, repeat: number, rough = 1): THREE.MeshStandardMaterial {
    const s = this.stone ??= makeStone(this.engine.quality.tier === 'low' ? 256 : 512, 3);
    const map = s.map.clone();
    const normal = s.normal.clone();
    const r = s.rough.clone();
    for (const t of [map, normal, r]) {
      t.repeat.set(repeat, repeat);
      t.needsUpdate = true;
    }
    return new THREE.MeshStandardMaterial({ color, map, normalMap: normal, roughnessMap: r, roughness: rough, metalness: 0, normalScale: new THREE.Vector2(0.9, 0.9) });
  }
  private stone?: ReturnType<typeof makeStone>;

  private buildDais() {
    const shape = new THREE.Shape();
    const h = DAIS;
    const c = 1.4; // chamfer
    shape.moveTo(-h + c, -h);
    shape.lineTo(h - c, -h);
    shape.lineTo(h, -h + c);
    shape.lineTo(h, h - c);
    shape.lineTo(h - c, h);
    shape.lineTo(-h + c, h);
    shape.lineTo(-h, h - c);
    shape.lineTo(-h, -h + c);
    shape.closePath();
    const top = new THREE.ExtrudeGeometry(shape, { depth: 0.9, bevelEnabled: true, bevelSize: 0.12, bevelThickness: 0.12, bevelSegments: 2, curveSegments: 1 });
    top.rotateX(-Math.PI / 2);
    top.translate(0, -1.0, 0);
    scaleUV(top, 0.16);
    const mat = this.stoneMat('#e8dccb', 1);
    const daisTop = new THREE.Mesh(top, mat);
    daisTop.receiveShadow = true;
    this.root.add(daisTop);

    // lower plinth tier
    const shape2 = new THREE.Shape();
    const h2 = h + 0.9;
    const c2 = c + 0.5;
    shape2.moveTo(-h2 + c2, -h2);
    shape2.lineTo(h2 - c2, -h2);
    shape2.lineTo(h2, -h2 + c2);
    shape2.lineTo(h2, h2 - c2);
    shape2.lineTo(h2 - c2, h2);
    shape2.lineTo(-h2 + c2, h2);
    shape2.lineTo(-h2, h2 - c2);
    shape2.lineTo(-h2, -h2 + c2);
    shape2.closePath();
    const low = new THREE.ExtrudeGeometry(shape2, { depth: 1.2, bevelEnabled: true, bevelSize: 0.1, bevelThickness: 0.1, bevelSegments: 1, curveSegments: 1 });
    low.rotateX(-Math.PI / 2);
    low.translate(0, -1.75, 0);
    scaleUV(low, 0.2);
    const lowMesh = new THREE.Mesh(low, this.stoneMat('#bfae9a', 1));
    lowMesh.receiveShadow = true;
    this.root.add(lowMesh);

    // gold inlay trim around the top edge (emissive, catches bloom)
    const outer = shape.clone();
    const inner = new THREE.Path();
    const hi = h - 0.28;
    const ci = c - 0.12;
    inner.moveTo(-hi + ci, -hi);
    inner.lineTo(-hi, -hi + ci);
    inner.lineTo(-hi, hi - ci);
    inner.lineTo(-hi + ci, hi);
    inner.lineTo(hi - ci, hi);
    inner.lineTo(hi, hi - ci);
    inner.lineTo(hi, -hi + ci);
    inner.lineTo(hi - ci, -hi);
    inner.closePath();
    outer.holes.push(inner);
    const trim = new THREE.ShapeGeometry(outer);
    trim.rotateX(-Math.PI / 2);
    const trimMesh = new THREE.Mesh(
      trim,
      new THREE.MeshStandardMaterial({ color: '#c8963e', metalness: 1, roughness: 0.28, emissive: '#ffb347', emissiveIntensity: 0.35 }),
    );
    trimMesh.position.y = 0.125;
    trimMesh.scale.setScalar(0.985);
    this.root.add(trimMesh);

    // stairs front and back down into the water
    const steps: THREE.BufferGeometry[] = [];
    for (const side of [1, -1]) {
      for (let i = 0; i < 8; i++) {
        const g = new THREE.BoxGeometry(4.6 - i * 0.05, 0.36, 1.0);
        g.translate(0, -0.1 - i * 0.34 - 0.18, side * (h + 0.45 + i * 0.75));
        steps.push(g);
      }
    }
    const stepGeo = mergeGeometries(steps);
    planarUV(stepGeo, 0.35);
    const stepMesh = new THREE.Mesh(stepGeo, this.stoneMat('#d8c8b4', 1));
    stepMesh.receiveShadow = true;
    stepMesh.castShadow = true;
    this.root.add(stepMesh);
  }

  // ─────────────────────────────── hex board ───────────────────────────────
  private overlayOnly = false;
  private boardBase = { value: 0 };
  private buildBoard(overlayOnly: boolean) {
    this.overlayOnly = overlayOnly;
    this.boardBase.value = overlayOnly ? 0.35 : 0;
    const n = COLS * ROWS;
    // glowing seams under the tiles
    this.seamMat = new THREE.ShaderMaterial({
      uniforms: { uTime: G.uTime, uA: { value: TEAM_COLORS[0] }, uB: { value: TEAM_COLORS[1] }, uIntensity: { value: 1 } },
      transparent: overlayOnly,
      depthWrite: !overlayOnly,
      vertexShader: `varying vec3 vW; void main(){ vec4 w = modelMatrix*vec4(position,1.0); vW=w.xyz; gl_Position = projectionMatrix*viewMatrix*w; }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uA; uniform vec3 uB; uniform float uTime; uniform float uIntensity; varying vec3 vW;
        void main(){
          vec3 c = mix(uB, uA, smoothstep(-0.4, 0.4, vW.z));
          float mid = 1.0 - smoothstep(0.0, 0.25, abs(vW.z));
          float pulse = 0.75 + 0.25*sin(uTime*1.6 + vW.x*0.8 + vW.z*0.5);
          vec3 col = c * (1.3 * pulse + mid*2.5) * uIntensity + vec3(1.0,0.9,0.7)*mid*1.5*uIntensity;
          gl_FragColor = vec4(col, ${overlayOnly ? '0.0' : '1.0'});
        }`,
    });
    const seamGeos: THREE.BufferGeometry[] = [];
    for (let row = 0; row < ROWS; row++)
      for (let c = 0; c < COLS; c++) {
        const w = hexToWorld(c, row);
        const pts: THREE.Vector2[] = [];
        for (let i = 0; i < 6; i++) {
          const a = Math.PI / 6 + (i * Math.PI) / 3;
          pts.push(new THREE.Vector2(Math.cos(a) * HEX_SIZE * 1.02, Math.sin(a) * HEX_SIZE * 1.02));
        }
        const g = new THREE.ShapeGeometry(new THREE.Shape(pts));
        g.rotateX(-Math.PI / 2);
        g.translate(w.x, 0.03, w.z);
        seamGeos.push(g);
      }
    const seam = new THREE.Mesh(mergeGeometries(seamGeos), this.seamMat);
    if (!overlayOnly) this.root.add(seam);

    // tiles
    const hex = new THREE.Shape();
    const r = HEX_SIZE * 0.9;
    for (let i = 0; i < 6; i++) {
      const a = Math.PI / 6 + (i * Math.PI) / 3;
      const x = Math.cos(a) * r;
      const y = Math.sin(a) * r;
      if (i === 0) hex.moveTo(x, y);
      else hex.lineTo(x, y);
    }
    hex.closePath();
    const tileGeo = new THREE.ExtrudeGeometry(hex, { depth: 0.12, bevelEnabled: true, bevelSize: 0.06, bevelThickness: 0.05, bevelSegments: 2, curveSegments: 1 });
    tileGeo.rotateX(-Math.PI / 2);
    tileGeo.translate(0, 0.02, 0);
    scaleUV(tileGeo, 0.2);
    const tileMat = this.stoneMat('#ffffff', 1, 0.95);
    tileMat.normalScale.set(0.55, 0.55);
    const tiles = new THREE.InstancedMesh(tileGeo, tileMat, n);
    const m = new THREE.Matrix4();
    const rnd = srand(5);
    const col = new THREE.Color();
    for (let row = 0; row < ROWS; row++)
      for (let c = 0; c < COLS; c++) {
        const i = row * COLS + c;
        const w = hexToWorld(c, row);
        m.makeRotationY((rnd() - 0.5) * 0.04);
        m.setPosition(w.x, (rnd() - 0.5) * 0.03, w.z);
        tiles.setMatrixAt(i, m);
        const team = row < 3 ? 0 : 1;
        if (this.theme === 'skyforge') col.set(team === 0 ? '#5d6070' : '#6a5a5c').multiplyScalar(0.85 + rnd() * 0.15);
        else col.set(team === 0 ? '#cfdcec' : '#f0d6cc').multiplyScalar(0.88 + rnd() * 0.12);
        tiles.setColorAt(i, col);
      }
    tiles.receiveShadow = true;
    tiles.castShadow = false;
    tiles.visible = !overlayOnly;
    this.tiles = tiles;
    this.root.add(tiles);

    // highlight rings (placement feedback)
    const ring = new THREE.Shape();
    const ro = HEX_SIZE * 0.93;
    const ri = HEX_SIZE * 0.78;
    const pts = (rr: number) => Array.from({ length: 6 }, (_, i) => new THREE.Vector2(Math.cos(Math.PI / 6 + (i * Math.PI) / 3) * rr, Math.sin(Math.PI / 6 + (i * Math.PI) / 3) * rr));
    ring.setFromPoints(pts(ro));
    ring.holes.push(new THREE.Path(pts(ri).reverse()));
    const fill = new THREE.ShapeGeometry(new THREE.Shape(pts(ro)));
    const ringGeo = mergeGeometries([new THREE.ShapeGeometry(ring), fill]);
    // mark fill vertices so the shader can draw them fainter
    const fillFlag = new Float32Array(ringGeo.attributes.position.count);
    const ringCount = new THREE.ShapeGeometry(ring).attributes.position.count;
    for (let i = ringCount; i < fillFlag.length; i++) fillFlag[i] = 1;
    ringGeo.setAttribute('aFill', new THREE.BufferAttribute(fillFlag, 1));
    ringGeo.rotateX(-Math.PI / 2);
    this.tileGlow = new THREE.InstancedBufferAttribute(new Float32Array(n), 1);
    this.tileColor = new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3);
    ringGeo.setAttribute('aGlow', this.tileGlow);
    ringGeo.setAttribute('aCol', this.tileColor);
    const ringMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: { uTime: G.uTime, uBase: this.boardBase },
      vertexShader: /* glsl */ `
        attribute float aGlow; attribute vec3 aCol; attribute float aFill;
        varying float vG; varying vec3 vC; varying float vF;
        void main(){ vG = aGlow; vC = aCol; vF = aFill;
          gl_Position = projectionMatrix * viewMatrix * modelMatrix * instanceMatrix * vec4(position,1.0); }`,
      fragmentShader: /* glsl */ `
        uniform float uTime; uniform float uBase; varying float vG; varying vec3 vC; varying float vF;
        void main(){
          float g = max(vG, uBase);
          float a = vF > 0.5 ? vG*0.22 + uBase*0.05 : g*(0.85 + 0.15*sin(uTime*5.0));
          gl_FragColor = vec4(vC * a * 2.2, 1.0);
        }`,
    });
    const rings = new THREE.InstancedMesh(ringGeo, ringMat, n);
    for (let row = 0; row < ROWS; row++)
      for (let c = 0; c < COLS; c++) {
        const i = row * COLS + c;
        const w = hexToWorld(c, row);
        m.makeTranslation(w.x, 0.205, w.z);
        rings.setMatrixAt(i, m);
        const tc = this.rowColor(row);
        this.tileColor.setXYZ(i, tc.r, tc.g, tc.b);
      }
    rings.frustumCulled = false;
    rings.renderOrder = 2;
    this.root.add(rings);
  }

  /** Board colours are relative to the viewer: your half is always blue. */
  private persp = 0;
  private static readonly DIM_ENEMY = TEAM_COLORS.map((c) => c.clone().multiplyScalar(0.5));
  private rowColor(row: number) {
    // your half reads clearly; the enemy half is a quieter hint of red
    const t = (row < 3 ? 0 : 1) ^ this.persp;
    return t === this.persp ? TEAM_COLORS[t] : Arena.DIM_ENEMY[t];
  }
  setPerspective(team: number) {
    if (this.persp === team) return;
    this.persp = team;
    this.seamMat.uniforms.uA.value = TEAM_COLORS[team];
    this.seamMat.uniforms.uB.value = TEAM_COLORS[1 - team];
    for (let row = 0; row < ROWS; row++)
      for (let c = 0; c < COLS; c++) {
        const tc = this.rowColor(row);
        this.tileColor.setXYZ(row * COLS + c, tc.r, tc.g, tc.b);
      }
    this.tileColor.needsUpdate = true;
  }

  /** 0..1 glow per cell, smoothed each frame. */
  setCellGlow(col: number, row: number, v: number, color?: THREE.Color) {
    const i = row * COLS + col;
    this.glowTargets[i] = v;
    if (color) this.tileColor.setXYZ(i, color.r, color.g, color.b);
    else {
      const tc = this.rowColor(row);
      this.tileColor.setXYZ(i, tc.r, tc.g, tc.b);
    }
    this.tileColor.needsUpdate = true;
  }
  clearGlow() {
    this.glowTargets.fill(0);
  }
  setSeamIntensity(v: number) {
    this.seamMat.uniforms.uIntensity.value = v;
    // hex outlines: clear while planning, a faint guide during the fight
    if (this.overlayOnly) this.boardBase.value = 0.35 * Math.min(1, v * v);
  }

  // ─────────────────────────────── props ───────────────────────────────
  private buildPillars() {
    const rnd = srand(11);
    const marble: THREE.BufferGeometry[] = [];
    const gold: THREE.BufferGeometry[] = [];
    const ivy: THREE.BufferGeometry[] = [];
    const spots: [number, number, number][] = [
      [-DAIS + 0.5, -DAIS + 0.5, 4.6],
      [DAIS - 0.5, -DAIS + 0.5, 2.6],
      [-DAIS + 0.5, DAIS - 0.5, 2.2],
      [DAIS - 0.5, DAIS - 0.5, 4.2],
    ];
    for (const [x, z, height] of spots) {
      const broken = height < 3;
      const prof: THREE.Vector2[] = [
        new THREE.Vector2(0, 0),
        new THREE.Vector2(0.72, 0),
        new THREE.Vector2(0.72, 0.28),
        new THREE.Vector2(0.58, 0.36),
        new THREE.Vector2(0.5, 0.5),
        new THREE.Vector2(0.46, height - 0.6),
      ];
      if (!broken) prof.push(new THREE.Vector2(0.6, height - 0.45), new THREE.Vector2(0.75, height - 0.2), new THREE.Vector2(0.75, height), new THREE.Vector2(0, height));
      else prof.push(new THREE.Vector2(0.4, height - 0.3), new THREE.Vector2(0.15, height), new THREE.Vector2(0, height - 0.15));
      const g = new THREE.LatheGeometry(prof, 14);
      g.translate(x, 0.05, z);
      marble.push(paint(g, '#efe6da', 0.06, Math.floor(x * 100)));
      const band = new THREE.TorusGeometry(0.5, 0.06, 6, 20);
      band.rotateX(Math.PI / 2);
      band.translate(x, Math.min(height - 0.9, 1.9), z);
      gold.push(band);
      // rubble around base
      for (let i = 0; i < 4; i++) {
        const rb = new THREE.DodecahedronGeometry(0.16 + rnd() * 0.18, 0);
        rb.translate(x + (rnd() - 0.5) * 1.8, 0.12, z + (rnd() - 0.5) * 1.8);
        marble.push(paint(rb, '#d9cfc2', 0.1, i + 3));
      }
      // ivy clumps
      for (let i = 0; i < 9; i++) {
        const lv = new THREE.IcosahedronGeometry(0.16 + rnd() * 0.14, 0);
        const a = rnd() * Math.PI * 2;
        lv.translate(x + Math.cos(a) * 0.52, 0.3 + rnd() * (height * 0.7), z + Math.sin(a) * 0.52);
        ivy.push(paint(lv, rnd() > 0.5 ? '#3f7d3a' : '#5c9c45', 0.2, i * 7));
      }
    }
    const pillars = new THREE.Mesh(mergeGeometries(marble), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0, flatShading: true }));
    pillars.castShadow = true;
    pillars.receiveShadow = true;
    const bands = new THREE.Mesh(mergeGeometries(gold), new THREE.MeshStandardMaterial({ color: '#d9a441', metalness: 1, roughness: 0.25, emissive: '#ffae42', emissiveIntensity: 0.5 }));
    const ivyMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, flatShading: true });
    addWind(ivyMat, 0.004);
    const ivyMesh = new THREE.Mesh(mergeGeometries(ivy), ivyMat);
    ivyMesh.castShadow = true;
    this.root.add(pillars, bands, ivyMesh);
  }

  private buildGates() {
    // ruined archways at each end of the arena + banners in team colours
    const stone: THREE.BufferGeometry[] = [];
    for (const side of [1, -1]) {
      const z = side * (DAIS + 6.6);
      const baseY = -1.75;
      for (const x of [-2.7, 2.7]) {
        const p = new THREE.BoxGeometry(1.0, 6.2, 1.0, 1, 4, 1);
        p.translate(x, baseY + 3.1, z);
        stone.push(paint(p, '#d7cab8', 0.05, 2));
        const cap = new THREE.BoxGeometry(1.3, 0.35, 1.3);
        cap.translate(x, baseY + 6.3, z);
        stone.push(paint(cap, '#cbbca8', 0.05, 3));
      }
      // broken lintel
      const l1 = new THREE.BoxGeometry(3.6, 0.8, 1.0);
      l1.rotateZ(side * 0.06);
      l1.translate(-1.0 * side, baseY + 6.85, z);
      stone.push(paint(l1, '#d2c4b1', 0.05, 4));
      const key = new THREE.OctahedronGeometry(0.55, 0);
      key.translate(-2.5 * side, baseY + 7.6, z);
      stone.push(paint(key, '#e8dccb', 0.05, 5));
      // base platform in the water
      const plat = new THREE.BoxGeometry(7.4, 0.9, 2.6);
      plat.translate(0, baseY - 0.3, z);
      stone.push(paint(plat, '#bba893', 0.05, 6));
    }
    const mesh = new THREE.Mesh(mergeGeometries(stone), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7, flatShading: true }));
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    this.root.add(mesh);

    // banners: cloth with vertex wave + emblem drawn on canvas
    for (const side of [1, -1]) {
      const team = side === 1 ? 0 : 1;
      const tex = bannerTexture(TEAM_COLORS[team]);
      const mat = new THREE.MeshStandardMaterial({ map: tex, side: THREE.DoubleSide, roughness: 0.85, emissive: TEAM_COLORS[team], emissiveIntensity: 0.12 });
      mat.onBeforeCompile = (sh) => {
        sh.uniforms.uTime = G.uTime;
        sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nuniform float uTime;').replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
           float hang = (1.0 - uv.y);
           transformed.z += sin(uTime*2.2 + uv.y*4.0 + position.x*2.0) * 0.12 * hang + hang*hang*0.2;
           transformed.x += sin(uTime*1.7 + uv.y*3.0) * 0.04 * hang;`,
        );
      };
      for (const x of [-2.7, 2.7]) {
        const g = new THREE.PlaneGeometry(0.85, 2.6, 4, 12);
        const b = new THREE.Mesh(g, mat);
        b.position.set(x, -1.75 + 4.7, side * (DAIS + 6.6) - side * 0.56);
        if (side === -1) b.rotation.y = Math.PI;
        b.rotation.y += side === 1 ? Math.PI : 0;
        b.castShadow = true;
        this.root.add(b);
      }
      // floating star-crystal over the gate
      this.crystals.push(new THREE.Vector3(0, 5.4, side * (DAIS + 6.6)));
    }
  }

  private buildBraziers() {
    const metal: THREE.BufferGeometry[] = [];
    const coal: THREE.BufferGeometry[] = [];
    for (const x of [-DAIS + 0.75, DAIS - 0.75]) {
      const bowl = new THREE.LatheGeometry(
        [new THREE.Vector2(0.08, 0), new THREE.Vector2(0.42, 0.1), new THREE.Vector2(0.62, 0.38), new THREE.Vector2(0.68, 0.52), new THREE.Vector2(0.6, 0.52)],
        14,
      );
      bowl.translate(x, 0.95, 0);
      metal.push(bowl);
      for (let i = 0; i < 3; i++) {
        const a = (i / 3) * Math.PI * 2;
        const leg = new THREE.CylinderGeometry(0.05, 0.08, 1.1, 5);
        leg.rotateZ(0.25);
        leg.rotateY(a);
        leg.translate(x + Math.cos(a) * 0.25, 0.5, Math.sin(a) * 0.25);
        metal.push(leg);
      }
      const c = new THREE.SphereGeometry(0.5, 10, 4, 0, Math.PI * 2, 0, Math.PI / 2);
      c.scale(1, 0.25, 1);
      c.translate(x, 1.36, 0);
      coal.push(c);
      this.braziers.push(new THREE.Vector3(x, 1.5, 0));
      if (this.engine.quality.pointLights) {
        const l = new THREE.PointLight('#ff8a3a', 9, 7.5, 1.8);
        l.position.set(x, 2.0, 0);
        this.fireLights.push(l);
        this.root.add(l);
      }
    }
    const m = new THREE.Mesh(mergeGeometries(metal), new THREE.MeshStandardMaterial({ color: '#8a5a2b', metalness: 0.9, roughness: 0.38 }));
    m.castShadow = true;
    const c = new THREE.Mesh(mergeGeometries(coal), new THREE.MeshStandardMaterial({ color: '#2a1208', emissive: '#ff5a1a', emissiveIntensity: 2.2, roughness: 1 }));
    this.root.add(m, c);
  }

  private crystalMat?: THREE.MeshStandardMaterial;
  private crystalGroup = new THREE.Group();
  private buildCrystals() {
    const rnd = srand(21);
    const geos: THREE.BufferGeometry[] = [];
    const clusters: [number, number, number][] = [
      [-DAIS - 0.2, DAIS - 2.6, 1],
      [DAIS + 0.1, -DAIS + 2.4, 1],
      [-DAIS + 1.8, -DAIS - 0.4, 0.8],
      [DAIS - 2.0, DAIS + 0.2, 0.8],
    ];
    for (const [cx, cz, s] of clusters) {
      for (let i = 0; i < 6; i++) {
        const h = (0.7 + rnd() * 1.1) * s;
        const g = new THREE.OctahedronGeometry(0.25 * s, 0);
        g.scale(1, h / (0.25 * s) / 2, 1);
        g.rotateZ((rnd() - 0.5) * 0.9);
        g.rotateX((rnd() - 0.5) * 0.9);
        g.translate(cx + (rnd() - 0.5) * 0.9 * s, h * 0.35 - 0.1, cz + (rnd() - 0.5) * 0.9 * s);
        geos.push(g);
      }
      this.crystals.push(new THREE.Vector3(cx, 0.8, cz));
    }
    // floating gate crystals
    for (const p of this.crystals.filter((c) => c.y > 3)) {
      const g = new THREE.OctahedronGeometry(0.55, 0);
      g.scale(0.8, 1.6, 0.8);
      g.translate(p.x, 0, p.z);
      const mesh = new THREE.Mesh(g, undefined);
      mesh.userData.floatY = p.y;
      this.crystalGroup.add(mesh);
    }
    this.crystalMat = new THREE.MeshStandardMaterial({ color: '#7ff6ff', emissive: '#2ad8ff', emissiveIntensity: 1.6, roughness: 0.15, metalness: 0.1, flatShading: true });
    const m = new THREE.Mesh(mergeGeometries(geos), this.crystalMat);
    m.castShadow = true;
    for (const c of this.crystalGroup.children) (c as THREE.Mesh).material = this.crystalMat;
    this.root.add(m, this.crystalGroup);
  }

  private buildIslands() {
    const rnd = srand(31);
    const rocks: THREE.BufferGeometry[] = [];
    const trunks: THREE.BufferGeometry[] = [];
    const leaves: THREE.BufferGeometry[] = [];
    const rock = (x: number, z: number, s: number, h: number) => {
      const g = new THREE.IcosahedronGeometry(1, 1);
      const p = g.attributes.position;
      for (let i = 0; i < p.count; i++) {
        const v = new THREE.Vector3().fromBufferAttribute(p, i);
        const n = 0.8 + 0.35 * Math.sin(v.x * 3.1 + x) * Math.cos(v.z * 2.7 + z) + rnd() * 0.12;
        v.multiplyScalar(n);
        p.setXYZ(i, v.x, v.y, v.z);
      }
      g.scale(s, h, s);
      g.translate(x, WATER_Y - h * 0.25, z);
      const ng = g.index ? g.toNonIndexed() : g;
      ng.computeVertexNormals();
      // grass on top, stone on the sides
      const pos = ng.attributes.position;
      const nor = ng.attributes.normal;
      const col = new Float32Array(pos.count * 3);
      const grass = new THREE.Color('#6fae4a');
      const stone = new THREE.Color('#9a8b7d');
      for (let i = 0; i < pos.count; i += 3) {
        const ny = (nor.getY(i) + nor.getY(i + 1) + nor.getY(i + 2)) / 3;
        const c = ny > 0.55 ? grass.clone().multiplyScalar(0.85 + rnd() * 0.3) : stone.clone().multiplyScalar(0.8 + rnd() * 0.3);
        for (let k = 0; k < 3; k++) col.set([c.r, c.g, c.b], (i + k) * 3);
      }
      ng.setAttribute('color', new THREE.BufferAttribute(col, 3));
      rocks.push(ng);
      return WATER_Y + h * 0.6;
    };
    const tree = (x: number, y: number, z: number, s: number, blossom: boolean) => {
      const curve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(x, y - 0.2, z),
        new THREE.Vector3(x + 0.2 * s, y + 1.0 * s, z + 0.1 * s),
        new THREE.Vector3(x - 0.15 * s, y + 2.0 * s, z - 0.1 * s),
        new THREE.Vector3(x + 0.1 * s, y + 2.7 * s, z),
      ]);
      trunks.push(paint(new THREE.TubeGeometry(curve, 6, 0.16 * s, 5), '#5a3a28', 0.1, 9));
      const top = curve.getPoint(1);
      const n = blossom ? 9 : 6;
      for (let i = 0; i < n; i++) {
        const r = (0.55 + rnd() * 0.45) * s;
        const g = blossom ? new THREE.IcosahedronGeometry(r, 1) : new THREE.ConeGeometry(r * 1.1, r * 1.8, 7);
        const a = rnd() * Math.PI * 2;
        const d = blossom ? rnd() * 0.9 * s : 0;
        g.translate(top.x + Math.cos(a) * d, top.y + (blossom ? (rnd() - 0.3) * 0.8 * s : -0.6 * s + i * 0.45 * s), top.z + Math.sin(a) * d);
        const c = blossom ? (rnd() > 0.35 ? '#ffb7cf' : '#fff0f5') : rnd() > 0.5 ? '#2f6b45' : '#3d7f50';
        leaves.push(paint(g, c, 0.18, i * 13 + Math.floor(x)));
      }
    };
    // islands around the arena
    const spots = [
      [-13, -6, 3.2, 2.6, 1],
      [-15, 6, 2.6, 2.2, 0],
      [14, -9, 3.4, 2.8, 1],
      [15, 5, 2.4, 2.0, 1],
      [-9, -18, 3.0, 2.4, 0],
      [10, -20, 3.6, 3.0, 1],
      [-11, 17, 2.8, 2.0, 1],
      [12, 18, 2.4, 1.8, 0],
      [0, -26, 4.5, 3.2, 1],
      [-22, -14, 4, 3.4, 0],
      [23, -2, 4, 3.2, 0],
    ];
    for (const [x, z, s, h, kind] of spots) {
      const top = rock(x, z, s, h);
      tree(x + 0.3, top - 0.2, z, 0.9 + rnd() * 0.5, kind === 1);
      if (rnd() > 0.4) tree(x - s * 0.4, top - 0.4, z + s * 0.3, 0.6 + rnd() * 0.3, kind !== 1);
      for (let i = 0; i < 3; i++) rock(x + (rnd() - 0.5) * s * 2.4, z + (rnd() - 0.5) * s * 2.4, 0.5 + rnd() * 0.7, 0.6 + rnd() * 0.8);
    }
    // small rocks hugging the dais
    for (let i = 0; i < 18; i++) {
      const a = rnd() * Math.PI * 2;
      const d = DAIS + 1.6 + rnd() * 1.6;
      const x = Math.cos(a) * d;
      const z = Math.sin(a) * d;
      if (Math.abs(x) < 3.2) continue; // keep the stairs clear
      rock(x, z, 0.4 + rnd() * 0.6, 0.6 + rnd() * 0.7);
    }
    const rockMesh = new THREE.Mesh(mergeGeometries(rocks), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, flatShading: true }));
    rockMesh.receiveShadow = true;
    rockMesh.castShadow = true;
    const trunkMesh = new THREE.Mesh(mergeGeometries(trunks), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 }));
    const leafMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75, flatShading: true });
    addWind(leafMat, 0.012, 0);
    const leafMesh = new THREE.Mesh(mergeGeometries(leaves), leafMat);
    trunkMesh.castShadow = leafMesh.castShadow = true;
    this.root.add(rockMesh, trunkMesh, leafMesh);
  }

  private buildMountains() {
    const rnd = srand(41);
    const geos: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2 + rnd() * 0.3;
      const d = 95 + rnd() * 60;
      const h = 18 + rnd() * 30;
      const g = new THREE.ConeGeometry(14 + rnd() * 18, h, 7, 3);
      const p = g.attributes.position;
      for (let k = 0; k < p.count; k++) {
        const y = p.getY(k);
        if (y < h / 2 - 0.01) {
          p.setX(k, p.getX(k) * (0.85 + rnd() * 0.3));
          p.setZ(k, p.getZ(k) * (0.85 + rnd() * 0.3));
        }
      }
      g.translate(Math.cos(a) * d, h / 2 - 4, Math.sin(a) * d);
      geos.push(paint(g, rnd() > 0.5 ? '#7a6f8e' : '#8a7a90', 0.12, i));
    }
    const m = new THREE.Mesh(mergeGeometries(geos), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, flatShading: true }));
    this.root.add(m);
  }

  update(dt: number, t: number) {
    // smooth tile highlight
    const arr = this.tileGlow.array as Float32Array;
    let dirty = false;
    for (let i = 0; i < arr.length; i++) {
      const v = arr[i] + (this.glowTargets[i] - arr[i]) * Math.min(1, dt * 12);
      if (Math.abs(v - arr[i]) > 0.001) {
        arr[i] = v;
        dirty = true;
      }
    }
    if (dirty) this.tileGlow.needsUpdate = true;
    for (let i = 0; i < this.fireLights.length; i++) {
      const l = this.fireLights[i];
      l.intensity = 8 + Math.sin(t * 13 + i * 3) * 1.2 + Math.sin(t * 27.3 + i) * 0.8 + Math.sin(t * 5.1) * 0.6;
    }
    if (this.rocks) updateRocks(this.rocks, t);
    this.forge?.update(t, this.engine.camera);
    if (this.islets.length) bobIslets(this.islets, t);
    if (this.crystalMat) this.crystalMat.emissiveIntensity = 1.4 + Math.sin(t * 1.4) * 0.35;
    for (const c of this.crystalGroup.children) {
      c.position.y = (c.userData.floatY as number) + Math.sin(t * 1.2 + c.position.z) * 0.25;
      c.rotation.y = t * 0.6;
    }
  }
}

function scaleUV(g: THREE.BufferGeometry, s: number) {
  const uv = g.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * s, uv.getY(i) * s);
}

/** Box-projected UVs for merged blocky geometry. */
function planarUV(g: THREE.BufferGeometry, s: number) {
  const p = g.attributes.position;
  const n = g.attributes.normal;
  const uv = g.attributes.uv;
  for (let i = 0; i < p.count; i++) {
    const ax = Math.abs(n.getX(i));
    const ay = Math.abs(n.getY(i));
    if (ay > ax && ay > Math.abs(n.getZ(i))) uv.setXY(i, p.getX(i) * s, p.getZ(i) * s);
    else if (ax > Math.abs(n.getZ(i))) uv.setXY(i, p.getZ(i) * s, p.getY(i) * s);
    else uv.setXY(i, p.getX(i) * s, p.getY(i) * s);
  }
}

function bannerTexture(color: THREE.Color): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 384;
  const g = c.getContext('2d')!;
  const base = `#${color.clone().multiplyScalar(0.55).getHexString()}`;
  const hi = `#${color.getHexString()}`;
  const grd = g.createLinearGradient(0, 0, 0, 384);
  grd.addColorStop(0, base);
  grd.addColorStop(1, hi);
  g.fillStyle = grd;
  g.fillRect(0, 0, 128, 384);
  g.fillStyle = '#e8c070';
  g.fillRect(0, 0, 128, 14);
  g.fillRect(8, 20, 4, 330);
  g.fillRect(116, 20, 4, 330);
  // eight-pointed star emblem
  g.save();
  g.translate(64, 150);
  g.fillStyle = '#ffe3a0';
  g.beginPath();
  for (let i = 0; i < 16; i++) {
    const r = i % 2 === 0 ? 40 : 15;
    const a = (i / 16) * Math.PI * 2 - Math.PI / 2;
    g.lineTo(Math.cos(a) * r, Math.sin(a) * r);
  }
  g.closePath();
  g.fill();
  g.restore();
  // swallowtail
  g.globalCompositeOperation = 'destination-out';
  g.beginPath();
  g.moveTo(0, 384);
  g.lineTo(64, 320);
  g.lineTo(128, 384);
  g.fill();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
