import { fbm2D } from '../core/SeededRng';

export interface TerrainConfig {
  worldSize: number;
  segments: number;
  seed: number;
  waterLevel: number;
  riverBaseX: number;
  riverHalfWidth: number;
}

export const DEFAULT_TERRAIN_CONFIG: TerrainConfig = {
  worldSize: 320,
  segments: 128,
  seed: 4219,
  waterLevel: -0.45,
  riverBaseX: 54,
  riverHalfWidth: 11.5,
};

/**
 * Pure deterministic terrain generator shared by Three.js geometry,
 * Rapier3D heightfield colliders, water shaders, and AI navigation.
 */
export class TerrainGenerator {
  public readonly config: TerrainConfig;
  private readonly heights: Float32Array;
  private readonly stride: number;

  public constructor(config: Partial<TerrainConfig> = {}) {
    this.config = { ...DEFAULT_TERRAIN_CONFIG, ...config };
    this.stride = this.config.segments + 1;
    this.heights = new Float32Array(this.stride * this.stride);
    this.bakeHeightfield();
  }

  /** Centerline X coordinate of the meandering scenic river at world Z. */
  public getRiverCenterX(z: number): number {
    return (
      this.config.riverBaseX +
      Math.sin(z * 0.024) * 8.5 +
      Math.cos(z * 0.051 + 1.2) * 3.0
    );
  }

  /** Distance from (x, z) to the river bank edge (negative means underwater channel). */
  public getRiverSignedDistance(x: number, z: number): number {
    const cx = this.getRiverCenterX(z);
    const localHalfWidth = this.config.riverHalfWidth + Math.sin(z * 0.04 + 0.6) * 1.4;
    return Math.abs(x - cx) - localHalfWidth;
  }

  public isWater(x: number, z: number): boolean {
    return this.sampleHeight(x, z) < this.config.waterLevel + 0.08;
  }

  /** Analytical height evaluation before baking into the heightfield grid. */
  public computeHeightRaw(x: number, z: number): number {
    const { seed, waterLevel } = this.config;
    // Flat urban basin covering the main city blocks.
    const urbanDistX = Math.max(0, Math.abs(x + 12) - 74);
    const urbanDistZ = Math.max(0, Math.abs(z) - 74);
    const urbanDist = Math.hypot(urbanDistX, urbanDistZ);
    const hillMask = smoothstep(4, 72, urbanDist);

    const macro = fbm2D(x * 0.011, z * 0.011, seed, 4);
    const detail = fbm2D(x * 0.035, z * 0.035, seed + 511, 3) - 0.5;
    let h = hillMask * (macro * 21.0 + detail * 3.2 - 1.2);

    // Extra scenic ridge in the far north-west background.
    const nwRidge = smoothstep(68, 138, Math.hypot(x + 92, z + 98));
    h += nwRidge * (9.5 + macro * 6.5);

    // Slight elevated plateau on the east bank beyond the river.
    const eastPlateau = smoothstep(2, 16, x - (this.getRiverCenterX(z) + this.config.riverHalfWidth));
    h = Math.max(h, eastPlateau * 0.15);

    // Carve the meandering river bed cleanly below waterLevel.
    const riverDist = this.getRiverSignedDistance(x, z);
    if (riverDist < 9.5) {
      const bankBlend = 1 - smoothstep(-2.6, 9.5, riverDist);
      const bedNoise = (fbm2D(x * 0.08, z * 0.08, seed + 903, 2) - 0.5) * 0.45;
      const bedDepth = waterLevel - 2.35 + bedNoise;
      const targetRiverY = riverDist < 0 ? bedDepth : mix(0.0, bedDepth, bankBlend * 0.65);
      h = mix(h, targetRiverY, bankBlend);
    }

    // Clamp main buildable terrace to exact 0.0 for crisp architectural seams.
    if (urbanDist <= 0.1 && riverDist > 7.5) {
      const microFlat = (fbm2D(x * 0.04, z * 0.04, seed + 221, 2) - 0.5) * 0.015;
      h = microFlat * 0; // Perfectly flush 0.0 inside city blocks.
    }

    return h;
  }

  private bakeHeightfield(): void {
    const { worldSize, segments } = this.config;
    const half = worldSize * 0.5;
    const step = worldSize / segments;
    for (let iz = 0; iz <= segments; iz += 1) {
      const z = -half + iz * step;
      for (let ix = 0; ix <= segments; ix += 1) {
        const x = -half + ix * step;
        this.heights[iz * this.stride + ix] = this.computeHeightRaw(x, z);
      }
    }
  }

  /** Bilinear height sample matching the rendered mesh and Rapier heightfield. */
  public sampleHeight(x: number, z: number): number {
    const { worldSize, segments } = this.config;
    const half = worldSize * 0.5;
    const u = Math.max(0, Math.min(1, (x + half) / worldSize)) * segments;
    const v = Math.max(0, Math.min(1, (z + half) / worldSize)) * segments;
    const x0 = Math.min(segments - 1, Math.floor(u));
    const z0 = Math.min(segments - 1, Math.floor(v));
    const tx = u - x0;
    const tz = v - z0;

    const h00 = this.heights[z0 * this.stride + x0] ?? 0;
    const h10 = this.heights[z0 * this.stride + (x0 + 1)] ?? 0;
    const h01 = this.heights[(z0 + 1) * this.stride + x0] ?? 0;
    const h11 = this.heights[(z0 + 1) * this.stride + (x0 + 1)] ?? 0;

    const hx0 = h00 + (h10 - h00) * tx;
    const hx1 = h01 + (h11 - h01) * tx;
    return hx0 + (hx1 - hx0) * tz;
  }

  /** Surface normal estimated via central finite differences. */
  public sampleNormal(x: number, z: number, eps = 0.75): { x: number; y: number; z: number } {
    const hL = this.sampleHeight(x - eps, z);
    const hR = this.sampleHeight(x + eps, z);
    const hD = this.sampleHeight(x, z - eps);
    const hU = this.sampleHeight(x, z + eps);
    const nx = hL - hR;
    const ny = 2 * eps;
    const nz = hD - hU;
    const len = Math.hypot(nx, ny, nz) || 1;
    return { x: nx / len, y: ny / len, z: nz / len };
  }

  public getHeightsArray(): Float32Array {
    return this.heights;
  }

  /**
   * Builds a column-major Float32Array compatible with Rapier3D
   * ColliderDesc.heightfield(nrows, ncols, heights, scale).
   */
  public getRapierHeightfieldData(): {
    nrows: number;
    ncols: number;
    heights: Float32Array;
    scale: { x: number; y: number; z: number };
  } {
    const n = this.config.segments;
    const nrows = n;
    const ncols = n;
    const strideR = nrows + 1;
    const strideC = ncols + 1;
    const data = new Float32Array(strideR * strideC);
    // Rapier expects heights[col * (nrows + 1) + row] where row maps to X and col maps to Z.
    for (let col = 0; col <= ncols; col += 1) {
      for (let row = 0; row <= nrows; row += 1) {
        data[col * strideR + row] = this.heights[row * this.stride + col] ?? 0;
      }
    }
    return {
      nrows,
      ncols,
      heights: data,
      scale: { x: this.config.worldSize, y: 1, z: this.config.worldSize },
    };
  }

  /** Vertex biome classification (grass, riverbank sand, rock, urban apron). */
  public getBiomeColor(x: number, z: number, height: number): [number, number, number] {
    const riverDist = this.getRiverSignedDistance(x, z);
    const slope = 1 - this.sampleNormal(x, z).y;
    const variation = (fbm2D(x * 0.06, z * 0.06, this.config.seed + 777, 2) - 0.5) * 0.08;

    // Underwater riverbed pebbles
    if (height < this.config.waterLevel - 0.35) {
      return [0.22 + variation * 0.4, 0.27 + variation * 0.4, 0.26 + variation * 0.3];
    }
    // Sandy riverbank
    if (riverDist < 4.5 && height < 0.8) {
      const t = smoothstep(0.0, 4.5, riverDist);
      const r = mix(0.66, 0.27, t) + variation;
      const g = mix(0.60, 0.44, t) + variation;
      const b = mix(0.45, 0.23, t) + variation * 0.5;
      return [clamp01(r), clamp01(g), clamp01(b)];
    }
    // Rocky slopes / high ridges
    if (slope > 0.12 || height > 12.5) {
      const rockT = Math.max(smoothstep(0.12, 0.32, slope), smoothstep(11.0, 20.0, height));
      const r = mix(0.28, 0.44, rockT) + variation;
      const g = mix(0.43, 0.43, rockT) + variation;
      const b = mix(0.24, 0.40, rockT) + variation;
      return [clamp01(r), clamp01(g), clamp01(b)];
    }
    // Lush temperate urban meadow
    const urbanDistX = Math.max(0, Math.abs(x + 12) - 74);
    const urbanDistZ = Math.max(0, Math.abs(z) - 74);
    const isBasin = Math.hypot(urbanDistX, urbanDistZ) < 12;
    const baseR = isBasin ? 0.28 : 0.24;
    const baseG = isBasin ? 0.45 : 0.42;
    const baseB = isBasin ? 0.23 : 0.20;
    return [clamp01(baseR + variation), clamp01(baseG + variation), clamp01(baseB + variation * 0.6)];
  }
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0 || 1)));
  return t * t * (3 - 2 * t);
}

function mix(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}
