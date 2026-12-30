import * as THREE from 'three';

const SMOKE_VERTEX_SHADER = /* glsl */ `
attribute vec3 aOffset;
attribute float aScale;
attribute float aAlpha;
attribute float aSeed;
attribute vec3 aColor;

uniform float uTime;

varying vec2 vUv;
varying float vAlpha;
varying float vSeed;
varying vec3 vColor;

void main() {
  vUv = uv;
  vAlpha = aAlpha;
  vSeed = aSeed;
  vColor = aColor;

  // Camera-facing billboard matrix.
  vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  vec3 up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);

  float angle = aSeed * 6.28318 + uTime * (0.25 + aSeed * 0.25);
  float c = cos(angle);
  float s = sin(angle);
  vec2 rotPos = vec2(position.x * c - position.y * s, position.x * s + position.y * c);

  vec3 worldPos = aOffset + (right * rotPos.x + up * rotPos.y) * aScale;
  gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
}
`;

const SMOKE_FRAGMENT_SHADER = /* glsl */ `
uniform float uTime;
uniform vec3 uSunColor;
uniform float uNightFactor;

varying vec2 vUv;
varying float vAlpha;
varying float vSeed;
varying vec3 vColor;

float hash21(vec2 p) {
  p = fract(p * vec2(127.1, 311.7) + vSeed * 19.7);
  p += dot(p, p + 41.3);
  return fract(p.x * p.y);
}

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
    mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x),
    f.y
  );
}

void main() {
  vec2 p = vUv - 0.5;
  float r = length(p) * 2.0;
  if (r > 1.0) {
    discard;
  }

  float n1 = noise(p * 3.8 + vec2(uTime * 0.2, -uTime * 0.35));
  float n2 = noise(p * 7.2 - vec2(uTime * 0.12, uTime * 0.18));
  float puff = 1.0 - smoothstep(0.18, 0.98, r - (n1 * 0.22 + n2 * 0.12 - 0.14));

  // Subtle vertical sun scatter for volumetric depth.
  float topLit = smoothstep(-0.35, 0.45, p.y);
  vec3 tint = mix(vColor * 0.65, vColor * mix(uSunColor, vec3(0.45, 0.52, 0.68), uNightFactor), 0.35 + 0.55 * topLit);
  float alpha = puff * vAlpha;
  if (alpha < 0.01) {
    discard;
  }
  gl_FragColor = vec4(tint, alpha);
}
`;

interface SmokeParticle {
  active: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  life: number;
  startScale: number;
  endScale: number;
  baseAlpha: number;
  seed: number;
  r: number;
  g: number;
  b: number;
}

export interface SmokeEmitter {
  x: number;
  y: number;
  z: number;
  rate: number;
  color: number;
  minScale: number;
  maxScale: number;
  riseSpeed: number;
  spread: number;
  accumulator: number;
}

/**
 * GPU instanced billboard smoke/steam/dust particle system powered by
 * VolumetricSmokeShader for chimneys, industrial steam, and demolition dust.
 */
export class VolumetricSmokeSystem {
  public readonly mesh: THREE.Mesh;
  private readonly material: THREE.ShaderMaterial;
  private readonly maxParticles: number;
  private readonly particles: SmokeParticle[] = [];
  private readonly emitters: SmokeEmitter[] = [];
  private readonly offsets: Float32Array;
  private readonly scales: Float32Array;
  private readonly alphas: Float32Array;
  private readonly seeds: Float32Array;
  private readonly colors: Float32Array;
  private readonly offsetAttr: THREE.InstancedBufferAttribute;
  private readonly scaleAttr: THREE.InstancedBufferAttribute;
  private readonly alphaAttr: THREE.InstancedBufferAttribute;
  private readonly seedAttr: THREE.InstancedBufferAttribute;
  private readonly colorAttr: THREE.InstancedBufferAttribute;
  private writeCursor = 0;

  public constructor(maxParticles = 420) {
    this.maxParticles = maxParticles;
    const baseGeo = new THREE.PlaneGeometry(1, 1);
    const geo = new THREE.InstancedBufferGeometry();
    geo.index = baseGeo.index;
    geo.setAttribute('position', baseGeo.getAttribute('position'));
    geo.setAttribute('uv', baseGeo.getAttribute('uv'));
    geo.instanceCount = maxParticles;
    baseGeo.dispose();

    this.offsets = new Float32Array(maxParticles * 3);
    this.scales = new Float32Array(maxParticles);
    this.alphas = new Float32Array(maxParticles);
    this.seeds = new Float32Array(maxParticles);
    this.colors = new Float32Array(maxParticles * 3);

    this.offsetAttr = new THREE.InstancedBufferAttribute(this.offsets, 3);
    this.scaleAttr = new THREE.InstancedBufferAttribute(this.scales, 1);
    this.alphaAttr = new THREE.InstancedBufferAttribute(this.alphas, 1);
    this.seedAttr = new THREE.InstancedBufferAttribute(this.seeds, 1);
    this.colorAttr = new THREE.InstancedBufferAttribute(this.colors, 3);

    geo.setAttribute('aOffset', this.offsetAttr);
    geo.setAttribute('aScale', this.scaleAttr);
    geo.setAttribute('aAlpha', this.alphaAttr);
    geo.setAttribute('aSeed', this.seedAttr);
    geo.setAttribute('aColor', this.colorAttr);

    this.material = new THREE.ShaderMaterial({
      name: 'VolumetricSmokeShader',
      uniforms: {
        uTime: { value: 0 },
        uSunColor: { value: new THREE.Color(1.0, 0.96, 0.90) },
        uNightFactor: { value: 0 },
      },
      vertexShader: SMOKE_VERTEX_SHADER,
      fragmentShader: SMOKE_FRAGMENT_SHADER,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    this.mesh = new THREE.Mesh(geo, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 6;

    for (let i = 0; i < maxParticles; i += 1) {
      this.particles.push({
        active: false,
        x: 0,
        y: -999,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        age: 0,
        life: 1,
        startScale: 1,
        endScale: 2,
        baseAlpha: 0,
        seed: (i * 0.6180339) % 1,
        r: 0.85,
        g: 0.85,
        b: 0.85,
      });
    }
  }

  public addEmitter(emitter: Omit<SmokeEmitter, 'accumulator'>): SmokeEmitter {
    const entry: SmokeEmitter = { ...emitter, accumulator: 0 };
    this.emitters.push(entry);
    return entry;
  }

  public removeEmitter(emitter: SmokeEmitter): void {
    const idx = this.emitters.indexOf(emitter);
    if (idx !== -1) {
      this.emitters.splice(idx, 1);
    }
  }

  public clearEmitters(): void {
    this.emitters.length = 0;
  }

  /** Spawns a burst of dust or smoke (used by building demolition and braking). */
  public spawnBurst(
    x: number,
    y: number,
    z: number,
    count: number,
    options?: {
      color?: number;
      spread?: number;
      riseSpeed?: number;
      startScale?: number;
      endScale?: number;
      life?: number;
      alpha?: number;
    },
  ): void {
    const c = new THREE.Color(options?.color ?? 0xc8c0b4);
    const spread = options?.spread ?? 2.2;
    const rise = options?.riseSpeed ?? 2.4;
    const s0 = options?.startScale ?? 1.2;
    const s1 = options?.endScale ?? 4.8;
    const life = options?.life ?? 2.8;
    const alpha = options?.alpha ?? 0.42;

    for (let i = 0; i < count; i += 1) {
      const a = (i / Math.max(1, count)) * Math.PI * 2 + Math.random() * 0.7;
      const rad = Math.random() * spread;
      this.spawnParticle({
        x: x + Math.cos(a) * rad,
        y: y + Math.random() * 1.1,
        z: z + Math.sin(a) * rad,
        vx: Math.cos(a) * (0.4 + Math.random() * 1.4),
        vy: rise * (0.65 + Math.random() * 0.75),
        vz: Math.sin(a) * (0.4 + Math.random() * 1.4),
        life: life * (0.75 + Math.random() * 0.5),
        startScale: s0 * (0.8 + Math.random() * 0.4),
        endScale: s1 * (0.8 + Math.random() * 0.5),
        baseAlpha: alpha,
        r: c.r,
        g: c.g,
        b: c.b,
      });
    }
  }

  private spawnParticle(cfg: {
    x: number;
    y: number;
    z: number;
    vx: number;
    vy: number;
    vz: number;
    life: number;
    startScale: number;
    endScale: number;
    baseAlpha: number;
    r: number;
    g: number;
    b: number;
  }): void {
    const p = this.particles[this.writeCursor];
    this.writeCursor = (this.writeCursor + 1) % this.maxParticles;
    if (!p) {
      return;
    }
    p.active = true;
    p.x = cfg.x;
    p.y = cfg.y;
    p.z = cfg.z;
    p.vx = cfg.vx;
    p.vy = cfg.vy;
    p.vz = cfg.vz;
    p.age = 0;
    p.life = Math.max(0.2, cfg.life);
    p.startScale = cfg.startScale;
    p.endScale = cfg.endScale;
    p.baseAlpha = cfg.baseAlpha;
    p.seed = Math.random();
    p.r = cfg.r;
    p.g = cfg.g;
    p.b = cfg.b;
  }

  public update(dt: number, elapsedTime: number, densityMultiplier: number, sunColor: THREE.Color, nightFactor: number): void {
    const uTime = this.material.uniforms.uTime;
    const uSun = this.material.uniforms.uSunColor;
    const uNight = this.material.uniforms.uNightFactor;
    if (uTime) uTime.value = elapsedTime;
    if (uSun) (uSun.value as THREE.Color).copy(sunColor);
    if (uNight) uNight.value = nightFactor;

    const scaledDensity = Math.max(0.1, Math.min(1.0, densityMultiplier));

    for (let i = 0; i < this.emitters.length; i += 1) {
      const em = this.emitters[i];
      if (!em) continue;
      em.accumulator += dt * em.rate * scaledDensity;
      const c = new THREE.Color(em.color);
      while (em.accumulator >= 1) {
        em.accumulator -= 1;
        this.spawnParticle({
          x: em.x + (Math.random() - 0.5) * 0.4,
          y: em.y,
          z: em.z + (Math.random() - 0.5) * 0.4,
          vx: 0.65 + (Math.random() - 0.5) * em.spread,
          vy: em.riseSpeed * (0.85 + Math.random() * 0.3),
          vz: 0.32 + (Math.random() - 0.5) * em.spread,
          life: 3.6 + Math.random() * 1.8,
          startScale: em.minScale,
          endScale: em.maxScale,
          baseAlpha: 0.28,
          r: c.r,
          g: c.g,
          b: c.b,
        });
      }
    }

    for (let i = 0; i < this.maxParticles; i += 1) {
      const p = this.particles[i];
      const o3 = i * 3;
      if (!p || !p.active) {
        this.offsets[o3] = 0;
        this.offsets[o3 + 1] = -999;
        this.offsets[o3 + 2] = 0;
        this.alphas[i] = 0;
        this.scales[i] = 0;
        continue;
      }

      p.age += dt;
      if (p.age >= p.life) {
        p.active = false;
        this.alphas[i] = 0;
        continue;
      }

      const t = p.age / p.life;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      p.vx *= 1 - dt * 0.18;
      p.vz *= 1 - dt * 0.18;
      p.vy *= 1 - dt * 0.08;

      this.offsets[o3] = p.x;
      this.offsets[o3 + 1] = p.y;
      this.offsets[o3 + 2] = p.z;
      this.scales[i] = p.startScale + (p.endScale - p.startScale) * Math.pow(t, 0.72);
      const fadeIn = Math.min(1, t / 0.14);
      const fadeOut = 1 - Math.pow(t, 1.45);
      this.alphas[i] = p.baseAlpha * fadeIn * fadeOut;
      this.seeds[i] = p.seed;
      this.colors[o3] = p.r;
      this.colors[o3 + 1] = p.g;
      this.colors[o3 + 2] = p.b;
    }

    this.offsetAttr.needsUpdate = true;
    this.scaleAttr.needsUpdate = true;
    this.alphaAttr.needsUpdate = true;
    this.seedAttr.needsUpdate = true;
    this.colorAttr.needsUpdate = true;
  }

  public dispose(): void {
    this.mesh.geometry.dispose();
    this.material.dispose();
  }
}
