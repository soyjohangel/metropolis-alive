import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { SMAAPass } from 'three/examples/jsm/postprocessing/SMAAPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { QualityConfig, QualityPreset } from '../core/QualityConfig';

const TILT_SHIFT_SHADER = {
  uniforms: {
    tDiffuse: { value: null },
    uResolution: { value: new THREE.Vector2(1280, 720) },
    uFocusY: { value: 0.5 },
    uBandWidth: { value: 0.24 },
    uStrength: { value: 0.0 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform vec2 uResolution;
    uniform float uFocusY;
    uniform float uBandWidth;
    uniform float uStrength;
    varying vec2 vUv;

    void main() {
      vec4 base = texture2D(tDiffuse, vUv);
      if (uStrength <= 0.005) {
        gl_FragColor = base;
        return;
      }
      float dist = abs(vUv.y - uFocusY);
      float blurAmount = smoothstep(uBandWidth * 0.5, uBandWidth + 0.28, dist) * uStrength;
      if (blurAmount <= 0.01) {
        gl_FragColor = base;
        return;
      }
      vec2 texel = (1.0 / max(uResolution, vec2(1.0))) * (1.2 + blurAmount * 4.2);
      vec4 sum = base * 0.24;
      sum += texture2D(tDiffuse, vUv + vec2( texel.x,  0.0)) * 0.12;
      sum += texture2D(tDiffuse, vUv + vec2(-texel.x,  0.0)) * 0.12;
      sum += texture2D(tDiffuse, vUv + vec2( 0.0,  texel.y)) * 0.12;
      sum += texture2D(tDiffuse, vUv + vec2( 0.0, -texel.y)) * 0.12;
      sum += texture2D(tDiffuse, vUv + vec2( texel.x,  texel.y) * 0.72) * 0.07;
      sum += texture2D(tDiffuse, vUv + vec2(-texel.x,  texel.y) * 0.72) * 0.07;
      sum += texture2D(tDiffuse, vUv + vec2( texel.x, -texel.y) * 0.72) * 0.07;
      sum += texture2D(tDiffuse, vUv + vec2(-texel.x, -texel.y) * 0.72) * 0.07;
      gl_FragColor = vec4(sum.rgb, base.a);
    }
  `,
};

const COLOR_GRADING_SHADER = {
  uniforms: {
    tDiffuse: { value: null },
    uSaturation: { value: 1.07 },
    uContrast: { value: 1.04 },
    uLift: { value: new THREE.Vector3(0.0, 0.0, 0.0) },
    uGain: { value: new THREE.Vector3(1.0, 1.0, 1.0) },
    uVignette: { value: 0.16 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uSaturation;
    uniform float uContrast;
    uniform vec3 uLift;
    uniform vec3 uGain;
    uniform float uVignette;
    varying vec2 vUv;

    void main() {
      vec4 tex = texture2D(tDiffuse, vUv);
      vec3 col = max(tex.rgb, vec3(0.0));

      // Gentle HDR contrast & lift/gain grading.
      col = (col - 0.18) * uContrast + 0.18 + uLift;
      col *= uGain;
      col = max(col, vec3(0.0));

      float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col = mix(vec3(luma), col, uSaturation);

      // Subtle architectural framing vignette.
      vec2 centered = vUv - 0.5;
      float vig = 1.0 - dot(centered, centered) * uVignette * 2.1;
      col *= clamp(vig, 0.72, 1.0);

      gl_FragColor = vec4(col, tex.a);
    }
  `,
};

/**
 * HDR HalfFloat post-processing pipeline combining GTAO ambient occlusion,
 * selective HDR Bloom, Tilt-Shift DoF, dynamic 24h color grading, SMAA,
 * and ACES Filmic OutputPass.
 */
export class PostProcessingPipeline {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly composer: EffectComposer;
  private readonly renderPass: RenderPass;
  private readonly gtaoPass: GTAOPass | null;
  private readonly bloomPass: UnrealBloomPass;
  private readonly tiltShiftPass: ShaderPass;
  private readonly colorGradePass: ShaderPass;
  private readonly smaaPass: SMAAPass;
  private readonly outputPass: OutputPass;
  private readonly renderTarget: THREE.WebGLRenderTarget;
  private currentWidth = 1280;
  private currentHeight = 720;
  private currentScale = 1.0;

  public constructor(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera,
    quality: QualityConfig,
  ) {
    this.renderer = renderer;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.04;

    const width = Math.max(2, window.innerWidth);
    const height = Math.max(2, window.innerHeight);
    this.currentWidth = width;
    this.currentHeight = height;
    this.currentScale = quality.getEffectiveRenderScale();

    const gl = renderer.getContext();
    const supportsHalfFloat =
      renderer.capabilities.isWebGL2 ||
      Boolean(gl.getExtension('EXT_color_buffer_half_float') || gl.getExtension('EXT_color_buffer_float'));

    this.renderTarget = new THREE.WebGLRenderTarget(
      Math.floor(width * this.currentScale),
      Math.floor(height * this.currentScale),
      {
        type: supportsHalfFloat ? THREE.HalfFloatType : THREE.UnsignedByteType,
        samples: renderer.capabilities.isWebGL2 ? 0 : 0,
      },
    );

    this.composer = new EffectComposer(renderer, this.renderTarget);
    this.renderPass = new RenderPass(scene, camera);
    this.composer.addPass(this.renderPass);

    let gtao: GTAOPass | null = null;
    if (renderer.capabilities.isWebGL2) {
      try {
        gtao = new GTAOPass(scene, camera, width, height);
        gtao.output = GTAOPass.OUTPUT.Default;
        gtao.blendIntensity = 0.52;
        gtao.updateGtaoMaterial({
          radius: 0.72,
          distanceExponent: 1.4,
          thickness: 1.8,
          scale: 1.0,
          samples: quality.getPreset().ssaoSamples || 8,
          distanceFallOff: 0.85,
          screenSpaceRadius: false,
        });
        gtao.updatePdMaterial({
          lumaPhi: 10,
          depthPhi: 2,
          normalPhi: 3,
          radius: 3,
          radiusExponent: 1,
          rings: 2,
          samples: 8,
        });
        this.composer.addPass(gtao);
      } catch {
        gtao = null;
      }
    }
    this.gtaoPass = gtao;

    const preset = quality.getPreset();
    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(width, height),
      preset.bloomIntensity,
      0.42,
      preset.bloomThreshold,
    );
    this.composer.addPass(this.bloomPass);

    this.tiltShiftPass = new ShaderPass(TILT_SHIFT_SHADER);
    this.composer.addPass(this.tiltShiftPass);

    this.colorGradePass = new ShaderPass(COLOR_GRADING_SHADER);
    this.composer.addPass(this.colorGradePass);

    this.smaaPass = new SMAAPass(width, height);
    this.composer.addPass(this.smaaPass);

    this.outputPass = new OutputPass();
    this.composer.addPass(this.outputPass);

    this.applyQuality(preset, this.currentScale, quality.isDofActive());
    this.resize(width, height);
  }

  public applyQuality(preset: QualityPreset, effectiveScale: number, dofActive: boolean): void {
    const scaleChanged = Math.abs(effectiveScale - this.currentScale) > 0.01;
    this.currentScale = effectiveScale;

    if (this.gtaoPass) {
      this.gtaoPass.enabled = preset.ssaoEnabled;
      if (preset.ssaoEnabled && preset.ssaoSamples > 0) {
        this.gtaoPass.blendIntensity = preset.id === 'ultra' ? 0.65 : preset.id === 'high' ? 0.48 : 0.36;
        this.gtaoPass.updateGtaoMaterial({
          samples: Math.max(4, preset.ssaoSamples),
        });
      }
    }

    this.bloomPass.enabled = preset.bloomEnabled;
    this.bloomPass.strength = preset.bloomIntensity;
    this.bloomPass.threshold = preset.bloomThreshold;

    const uStrength = this.tiltShiftPass.uniforms.uStrength;
    if (uStrength) {
      uStrength.value = dofActive ? 0.68 : 0.0;
    }

    this.smaaPass.enabled = preset.smaaEnabled;
    if (scaleChanged) {
      this.resize(this.currentWidth, this.currentHeight);
    }
  }

  public updateTimeGrading(sunElevation: number, nightFactor: number, dofActive: boolean, cameraDistance: number): void {
    const sunset = Math.exp(-Math.pow((sunElevation - 0.05) * 5.2, 2));
    const uSat = this.colorGradePass.uniforms.uSaturation;
    const uCon = this.colorGradePass.uniforms.uContrast;
    const uLift = this.colorGradePass.uniforms.uLift;
    const uGain = this.colorGradePass.uniforms.uGain;
    const uVig = this.colorGradePass.uniforms.uVignette;

    if (uSat) uSat.value = 1.07 + sunset * 0.1 - nightFactor * 0.04;
    if (uCon) uCon.value = 1.03 + sunset * 0.04 + nightFactor * 0.05;
    if (uLift) {
      (uLift.value as THREE.Vector3).set(
        -0.004 * nightFactor + 0.005 * sunset,
        0.001 * sunset,
        0.012 * nightFactor,
      );
    }
    if (uGain) {
      (uGain.value as THREE.Vector3).set(
        1.0 + sunset * 0.09 - nightFactor * 0.04,
        1.0 + sunset * 0.02 - nightFactor * 0.02,
        1.0 - sunset * 0.07 + nightFactor * 0.07,
      );
    }
    if (uVig) uVig.value = 0.15 + nightFactor * 0.09;

    const uStrength = this.tiltShiftPass.uniforms.uStrength;
    if (uStrength) {
      if (dofActive) {
        // Softer tilt-shift when zoomed out, crisp subject focus when inspecting interiors.
        const distFactor = Math.max(0.28, Math.min(0.85, cameraDistance / 95));
        uStrength.value = distFactor * 0.72;
      } else {
        uStrength.value = 0.0;
      }
    }

    // Keep daylight crisp and night legible without blowing highlights.
    this.renderer.toneMappingExposure = 1.02 + nightFactor * 0.14 + sunset * 0.04;
  }

  public resize(width: number, height: number): void {
    this.currentWidth = Math.max(2, width);
    this.currentHeight = Math.max(2, height);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const effectiveRatio = Math.max(0.65, dpr * this.currentScale);

    this.renderer.setPixelRatio(effectiveRatio);
    this.renderer.setSize(this.currentWidth, this.currentHeight, false);

    this.composer.setPixelRatio(effectiveRatio);
    this.composer.setSize(this.currentWidth, this.currentHeight);

    const effW = Math.max(2, Math.floor(this.currentWidth * effectiveRatio));
    const effH = Math.max(2, Math.floor(this.currentHeight * effectiveRatio));
    const uRes = this.tiltShiftPass.uniforms.uResolution;
    if (uRes) {
      (uRes.value as THREE.Vector2).set(effW, effH);
    }
    this.bloomPass.resolution.set(effW, effH);
  }

  public render(): void {
    this.composer.render();
  }

  public dispose(): void {
    this.gtaoPass?.dispose();
    this.bloomPass.dispose();
    this.smaaPass.dispose();
    this.renderTarget.dispose();
    this.composer.dispose();
  }
}
