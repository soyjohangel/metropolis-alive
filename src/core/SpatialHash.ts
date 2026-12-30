export interface SpatialEntry<T> {
  id: string;
  x: number;
  z: number;
  radius: number;
  item: T;
}

/**
 * Uniform 2D spatial hash grid for O(1) average proximity queries across
 * citizens, vehicles, buildings, and dynamic street props.
 */
export class SpatialHash<T> {
  private readonly cellSize: number;
  private readonly invCellSize: number;
  private readonly buckets = new Map<string, Array<SpatialEntry<T>>>();
  private readonly entries = new Map<string, { entry: SpatialEntry<T>; key: string }>();

  public constructor(cellSize = 12) {
    this.cellSize = Math.max(1, cellSize);
    this.invCellSize = 1 / this.cellSize;
  }

  private keyForCoords(x: number, z: number): string {
    const cx = Math.floor(x * this.invCellSize);
    const cz = Math.floor(z * this.invCellSize);
    return `${cx},${cz}`;
  }

  public clear(): void {
    this.buckets.clear();
    this.entries.clear();
  }

  public upsert(id: string, x: number, z: number, item: T, radius = 0.5): void {
    const nextKey = this.keyForCoords(x, z);
    const existing = this.entries.get(id);
    if (existing) {
      existing.entry.x = x;
      existing.entry.z = z;
      existing.entry.radius = radius;
      existing.entry.item = item;
      if (existing.key !== nextKey) {
        this.removeFromBucket(existing.key, id);
        this.addToBucket(nextKey, existing.entry);
        existing.key = nextKey;
      }
      return;
    }

    const entry: SpatialEntry<T> = { id, x, z, radius, item };
    this.addToBucket(nextKey, entry);
    this.entries.set(id, { entry, key: nextKey });
  }

  public remove(id: string): boolean {
    const existing = this.entries.get(id);
    if (!existing) {
      return false;
    }
    this.removeFromBucket(existing.key, id);
    this.entries.delete(id);
    return true;
  }

  public size(): number {
    return this.entries.size;
  }

  public queryRadius(x: number, z: number, radius: number, out: Array<SpatialEntry<T>> = []): Array<SpatialEntry<T>> {
    out.length = 0;
    const minCx = Math.floor((x - radius) * this.invCellSize);
    const maxCx = Math.floor((x + radius) * this.invCellSize);
    const minCz = Math.floor((z - radius) * this.invCellSize);
    const maxCz = Math.floor((z + radius) * this.invCellSize);
    const rSq = radius * radius;

    for (let cz = minCz; cz <= maxCz; cz += 1) {
      for (let cx = minCx; cx <= maxCx; cx += 1) {
        const bucket = this.buckets.get(`${cx},${cz}`);
        if (!bucket) {
          continue;
        }
        for (let i = 0; i < bucket.length; i += 1) {
          const e = bucket[i];
          if (!e) {
            continue;
          }
          const dx = e.x - x;
          const dz = e.z - z;
          const maxDist = radius + e.radius;
          if (dx * dx + dz * dz <= Math.max(rSq, maxDist * maxDist)) {
            out.push(e);
          }
        }
      }
    }
    return out;
  }

  public queryNearest(x: number, z: number, maxRadius: number, excludeId?: string): SpatialEntry<T> | null {
    const candidates = this.queryRadius(x, z, maxRadius);
    let best: SpatialEntry<T> | null = null;
    let bestDistSq = maxRadius * maxRadius;
    for (let i = 0; i < candidates.length; i += 1) {
      const c = candidates[i];
      if (!c || (excludeId !== undefined && c.id === excludeId)) {
        continue;
      }
      const dx = c.x - x;
      const dz = c.z - z;
      const distSq = dx * dx + dz * dz;
      if (distSq <= bestDistSq) {
        bestDistSq = distSq;
        best = c;
      }
    }
    return best;
  }

  private addToBucket(key: string, entry: SpatialEntry<T>): void {
    let bucket = this.buckets.get(key);
    if (!bucket) {
      bucket = [];
      this.buckets.set(key, bucket);
    }
    bucket.push(entry);
  }

  private removeFromBucket(key: string, id: string): void {
    const bucket = this.buckets.get(key);
    if (!bucket) {
      return;
    }
    for (let i = bucket.length - 1; i >= 0; i -= 1) {
      if (bucket[i]?.id === id) {
        const last = bucket.pop();
        if (last && i < bucket.length) {
          bucket[i] = last;
        }
        break;
      }
    }
    if (bucket.length === 0) {
      this.buckets.delete(key);
    }
  }
}
