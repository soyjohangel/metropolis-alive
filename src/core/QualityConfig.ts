export type QualityPresetId = 'ultra' | 'high' | 'balanced' | 'performance';

export interface QualityPreset {
  id: QualityPresetId;
  label: string;
  description: string;
  renderScale: number;
  shadowMapSize: 1024 | 2048;
  shadowsEnabled: boolean;
  ssaoEnabled: boolean;
  ssaoSamples: number;
  ssaoResolutionScale: number;
  bloomEnabled: boolean;
  bloomIntensity: number;
  bloomThreshold: number;
  dofEnabled: boolean;
  tiltShiftDefault: boolean;
  smaaEnabled: boolean;
  realInteriorRadius: number;
  parallaxRadius: number;
  ikLod0Radius: number;
  ikLod1Radius: number;
  smokeDensity: number;
  foliageDensity: number;
  maxDynamicProps: number;
}

export const QUALITY_PRESETS: Readonly<Record<QualityPresetId, QualityPreset>> = {
  ultra: {
    id: 'ultra',
    label: 'Ultra AAA',
    description: 'Sombras 2048px, GTAO alto, Bloom HDR, DoF y amplio radio de interiores reales.',
    renderScale: 1.0,
    shadowMapSize: 2048,
    shadowsEnabled: true,
    ssaoEnabled: true,
    ssaoSamples: 16,
    ssaoResolutionScale: 0.75,
    bloomEnabled: true,
    bloomIntensity: 0.34,
    bloomThreshold: 1.08,
    dofEnabled: true,
    tiltShiftDefault: false,
    smaaEnabled: true,
    realInteriorRadius: 115,
    parallaxRadius: 260,
    ikLod0Radius: 48,
    ikLod1Radius: 105,
    smokeDensity: 1.0,
    foliageDensity: 1.0,
    maxDynamicProps: 96,
  },
  high: {
    id: 'high',
    label: 'Alto',
    description: 'Sombras 2048px, GTAO medio, Bloom selectivo y DoF opcional.',
    renderScale: 1.0,
    shadowMapSize: 2048,
    shadowsEnabled: true,
    ssaoEnabled: true,
    ssaoSamples: 8,
    ssaoResolutionScale: 0.6,
    bloomEnabled: true,
    bloomIntensity: 0.30,
    bloomThreshold: 1.12,
    dofEnabled: false,
    tiltShiftDefault: false,
    smaaEnabled: true,
    realInteriorRadius: 90,
    parallaxRadius: 220,
    ikLod0Radius: 40,
    ikLod1Radius: 95,
    smokeDensity: 0.85,
    foliageDensity: 0.9,
    maxDynamicProps: 72,
  },
  balanced: {
    id: 'balanced',
    label: 'Equilibrado',
    description: 'Sombras 1024px, GTAO bajo, Bloom selectivo y LOD de interiores balanceado.',
    renderScale: 0.9,
    shadowMapSize: 1024,
    shadowsEnabled: true,
    ssaoEnabled: true,
    ssaoSamples: 6,
    ssaoResolutionScale: 0.5,
    bloomEnabled: true,
    bloomIntensity: 0.26,
    bloomThreshold: 1.15,
    dofEnabled: false,
    tiltShiftDefault: false,
    smaaEnabled: true,
    realInteriorRadius: 68,
    parallaxRadius: 190,
    ikLod0Radius: 34,
    ikLod1Radius: 82,
    smokeDensity: 0.6,
    foliageDensity: 0.72,
    maxDynamicProps: 48,
  },
  performance: {
    id: 'performance',
    label: 'Rendimiento',
    description: 'Optimizado para GPUs integradas (UHD 620): sin DoF/SSAO, escala 0.8 y cutaway activo.',
    renderScale: 0.8,
    shadowMapSize: 1024,
    shadowsEnabled: true,
    ssaoEnabled: false,
    ssaoSamples: 0,
    ssaoResolutionScale: 0.5,
    bloomEnabled: true,
    bloomIntensity: 0.22,
    bloomThreshold: 1.2,
    dofEnabled: false,
    tiltShiftDefault: false,
    smaaEnabled: false,
    realInteriorRadius: 46,
    parallaxRadius: 160,
    ikLod0Radius: 26,
    ikLod1Radius: 68,
    smokeDensity: 0.38,
    foliageDensity: 0.55,
    maxDynamicProps: 28,
  },
};

export const QUALITY_PRESET_ORDER: readonly QualityPresetId[] = [
  'ultra',
  'high',
  'balanced',
  'performance',
];

export type QualityChangeListener = (preset: QualityPreset, effectiveScale: number) => void;

/**
 * Runtime graphics quality manager supporting live preset switching and
 * optional adaptive resolution scaling.
 */
export class QualityConfig {
  private currentPreset: QualityPreset;
  private tiltShiftOverride: boolean | null = null;
  private dynamicScaleFactor = 1.0;
  private readonly listeners = new Set<QualityChangeListener>();

  public constructor(initialPreset: QualityPresetId = 'high') {
    this.currentPreset = QUALITY_PRESETS[initialPreset];
  }

  public static detectRecommendedPreset(gl?: WebGL2RenderingContext | null): QualityPresetId {
    if (!gl) {
      return 'high';
    }
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    if (ext) {
      const rendererName = String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) ?? '').toLowerCase();
      if (
        rendererName.includes('intel') ||
        rendererName.includes('uhd') ||
        rendererName.includes('swiftshader') ||
        rendererName.includes('llvmpipe')
      ) {
        return 'performance';
      }
      if (rendererName.includes('apple m') || rendererName.includes('rtx') || rendererName.includes('radeon rx')) {
        return 'high';
      }
    }
    return 'balanced';
  }

  public getPreset(): QualityPreset {
    return this.currentPreset;
  }

  public getPresetId(): QualityPresetId {
    return this.currentPreset.id;
  }

  public setPreset(id: QualityPresetId): void {
    const next = QUALITY_PRESETS[id];
    if (next.id === this.currentPreset.id) {
      return;
    }
    this.currentPreset = next;
    this.dynamicScaleFactor = 1.0;
    this.notify();
  }

  public isDofActive(): boolean {
    if (this.tiltShiftOverride !== null) {
      return this.tiltShiftOverride;
    }
    return this.currentPreset.dofEnabled;
  }

  public setTiltShiftOverride(enabled: boolean | null): void {
    this.tiltShiftOverride = enabled;
    this.notify();
  }

  public getEffectiveRenderScale(): number {
    return Math.max(0.65, Math.min(1.0, this.currentPreset.renderScale * this.dynamicScaleFactor));
  }

  public updateAdaptiveScale(smoothedFps: number): boolean {
    const prev = this.dynamicScaleFactor;
    if (smoothedFps < 28 && this.dynamicScaleFactor > 0.78) {
      this.dynamicScaleFactor = Math.max(0.78, this.dynamicScaleFactor - 0.04);
    } else if (smoothedFps > 54 && this.dynamicScaleFactor < 1.0) {
      this.dynamicScaleFactor = Math.min(1.0, this.dynamicScaleFactor + 0.02);
    }
    if (Math.abs(this.dynamicScaleFactor - prev) > 0.005) {
      this.notify();
      return true;
    }
    return false;
  }

  public onChange(listener: QualityChangeListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notify(): void {
    const scale = this.getEffectiveRenderScale();
    for (const listener of this.listeners) {
      listener(this.currentPreset, scale);
    }
  }
}
