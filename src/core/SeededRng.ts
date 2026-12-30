/**
 * Deterministic PRNG based on Mulberry32 for reproducible world generation,
 * citizen routines, architectural variation, and automated tests.
 */
export class SeededRng {
  private state: number;

  public constructor(seed: number) {
    this.state = seed >>> 0;
  }

  public getSeed(): number {
    return this.state >>> 0;
  }

  public setSeed(seed: number): void {
    this.state = seed >>> 0;
  }

  /** Returns a float in [0, 1). */
  public next(): number {
    let t = (this.state += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  /** Returns a float in [min, max). */
  public range(min: number, max: number): number {
    return min + this.next() * (max - min);
  }

  /** Returns an integer in [min, max] inclusive. */
  public int(min: number, max: number): number {
    const lo = Math.ceil(min);
    const hi = Math.floor(max);
    return lo + Math.floor(this.next() * (hi - lo + 1));
  }

  /** Returns true with the given probability in [0, 1]. */
  public chance(probability: number): boolean {
    return this.next() < probability;
  }

  /** Picks one element from a non-empty array. */
  public pick<T>(items: readonly T[]): T {
    if (items.length === 0) {
      throw new Error('SeededRng.pick called with an empty array');
    }
    const idx = Math.floor(this.next() * items.length);
    const value = items[idx];
    if (value === undefined) {
      throw new Error('SeededRng.pick resolved undefined index');
    }
    return value;
  }

  /** Picks an element according to positive weights. */
  public weightedPick<T>(items: readonly T[], weights: readonly number[]): T {
    if (items.length === 0 || items.length !== weights.length) {
      throw new Error('SeededRng.weightedPick requires matching non-empty arrays');
    }
    let total = 0;
    for (let i = 0; i < weights.length; i += 1) {
      total += Math.max(0, weights[i] ?? 0);
    }
    if (total <= 0) {
      return this.pick(items);
    }
    let cursor = this.next() * total;
    for (let i = 0; i < items.length; i += 1) {
      cursor -= Math.max(0, weights[i] ?? 0);
      if (cursor <= 0) {
        const value = items[i];
        if (value !== undefined) {
          return value;
        }
      }
    }
    return this.pick(items);
  }

  /** Shuffles a copy of the input array using Fisher-Yates. */
  public shuffled<T>(items: readonly T[]): T[] {
    const copy = items.slice();
    for (let i = copy.length - 1; i > 0; i -= 1) {
      const j = Math.floor(this.next() * (i + 1));
      const a = copy[i];
      const b = copy[j];
      if (a !== undefined && b !== undefined) {
        copy[i] = b;
        copy[j] = a;
      }
    }
    return copy;
  }

  /** Derives an independent sub-RNG from a string key. */
  public fork(label: string): SeededRng {
    let hash = this.state ^ 0x811c9dc5;
    for (let i = 0; i < label.length; i += 1) {
      hash ^= label.charCodeAt(i);
      hash = Math.imul(hash, 0x01000193);
    }
    return new SeededRng(hash >>> 0);
  }
}

/** Smooth 2D value noise helper using deterministic integer hashing. */
export function hash2D(ix: number, iz: number, seed: number): number {
  let n = Math.imul(ix, 374761393) + Math.imul(iz, 668265263) + Math.imul(seed, 1442695041);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

export function valueNoise2D(x: number, z: number, seed: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);
  const a = hash2D(ix, iz, seed);
  const b = hash2D(ix + 1, iz, seed);
  const c = hash2D(ix, iz + 1, seed);
  const d = hash2D(ix + 1, iz + 1, seed);
  return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
}

export function fbm2D(x: number, z: number, seed: number, octaves = 4): number {
  let value = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i += 1) {
    value += valueNoise2D(x * freq, z * freq, seed + i * 97) * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2.02;
  }
  return norm > 0 ? value / norm : 0;
}
