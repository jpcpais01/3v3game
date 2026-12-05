/**
 * Quality tiers. Picked once from a quick device probe, then the engine keeps
 * the frame rate up with dynamic resolution. Users can override in Settings.
 */
export type Tier = 'low' | 'medium' | 'high';

export interface QualitySettings {
  tier: Tier;
  maxPixelRatio: number;
  minPixelRatio: number;
  shadowMapSize: number;
  softShadows: boolean;
  msaa: number;
  bloom: boolean;
  particles: number;
  pointLights: boolean;
  grass: boolean;
  waterDetail: number;
}

const PRESETS: Record<Tier, QualitySettings> = {
  low: { tier: 'low', maxPixelRatio: 1.25, minPixelRatio: 0.7, shadowMapSize: 1024, softShadows: false, msaa: 0, bloom: true, particles: 700, pointLights: false, grass: false, waterDetail: 0 },
  medium: { tier: 'medium', maxPixelRatio: 1.75, minPixelRatio: 0.85, shadowMapSize: 1536, softShadows: true, msaa: 2, bloom: true, particles: 1400, pointLights: true, grass: true, waterDetail: 1 },
  high: { tier: 'high', maxPixelRatio: 2, minPixelRatio: 1, shadowMapSize: 2048, softShadows: true, msaa: 4, bloom: true, particles: 2400, pointLights: true, grass: true, waterDetail: 2 },
};

export function detectTier(gl?: WebGL2RenderingContext | null): Tier {
  const saved = localStorage.getItem('3v3.quality') as Tier | null;
  if (saved && saved in PRESETS) return saved;
  const mem = (navigator as unknown as { deviceMemory?: number }).deviceMemory ?? 4;
  const cores = navigator.hardwareConcurrency ?? 4;
  let gpu = '';
  if (gl) {
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    gpu = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : '';
  }
  const mobile = /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent);
  const weakGpu = /Mali-(4|T[0-8])|Adreno \(TM\) [1-5]\d\d|PowerVR|SwiftShader|llvmpipe/i.test(gpu);
  if (weakGpu || mem <= 2 || cores <= 4) return 'low';
  if (mobile) return mem >= 6 && /Apple|Adreno \(TM\) [7-9]\d\d|Mali-G7[1-9]|Immortalis/i.test(gpu) ? 'high' : 'medium';
  return 'high';
}

export function qualityFor(tier: Tier): QualitySettings {
  return { ...PRESETS[tier] };
}
