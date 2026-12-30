import RAPIER from '@dimforge/rapier3d-compat';
import { COLLISION_GROUP, PhysicsWorld } from './PhysicsWorld';
import { SeededRng } from '../core/SeededRng';

export interface DebrisChunk {
  id: number;
  body: RAPIER.RigidBody;
  halfX: number;
  halfY: number;
  halfZ: number;
  color: number;
  age: number;
  life: number;
  settled: boolean;
  scale: number;
}

export interface DemolitionRequest {
  x: number;
  y: number;
  z: number;
  width: number;
  height: number;
  depth: number;
  wallColor?: number;
  roofColor?: number;
  chunksX?: number;
  chunksY?: number;
  chunksZ?: number;
  seed?: number;
}

/**
 * Simulates real physical collapse of demolished buildings into fragmented
 * Rapier3D rigid-body debris blocks with settling, fade-out, and clean disposal.
 * Decoupled from Three.js so it executes deterministically in Vitest.
 */
export class DemolitionPhysics {
  private readonly physics: PhysicsWorld;
  private readonly chunks: DebrisChunk[] = [];
  private readonly maxActiveChunks: number;
  private nextChunkId = 1;

  public constructor(physics: PhysicsWorld, maxActiveChunks = 140) {
    this.physics = physics;
    this.maxActiveChunks = maxActiveChunks;
  }

  public triggerDemolition(req: DemolitionRequest): DebrisChunk[] {
    const rng = new SeededRng(req.seed ?? Math.floor((req.x * 13 + req.z * 31) * 100) + 17);
    const nx = req.chunksX ?? 3;
    const ny = req.chunksY ?? 3;
    const nz = req.chunksZ ?? 3;

    const cellW = Math.max(0.45, req.width / nx);
    const cellH = Math.max(0.45, req.height / ny);
    const cellD = Math.max(0.45, req.depth / nz);

    const wallCol = req.wallColor ?? 0xb8afa3;
    const roofCol = req.roofColor ?? 0x735246;
    const spawned: DebrisChunk[] = [];

    for (let iy = 0; iy < ny; iy += 1) {
      for (let ix = 0; ix < nx; ix += 1) {
        for (let iz = 0; iz < nz; iz += 1) {
          if (this.chunks.length >= this.maxActiveChunks) {
            this.removeOldestChunk();
          }

          const lx = (ix + 0.5 - nx * 0.5) * cellW;
          const ly = (iy + 0.5) * cellH;
          const lz = (iz + 0.5 - nz * 0.5) * cellD;

          const hx = cellW * rng.range(0.32, 0.44);
          const hy = cellH * rng.range(0.32, 0.44);
          const hz = cellD * rng.range(0.32, 0.44);

          const outX = lx === 0 ? rng.range(-1, 1) : lx;
          const outZ = lz === 0 ? rng.range(-1, 1) : lz;
          const outLen = Math.hypot(outX, outZ) || 1;
          const blast = rng.range(1.6, 4.2) * (0.65 + (iy / Math.max(1, ny)) * 0.7);

          const { body } = this.physics.createDynamicBox(
            req.x + lx,
            req.y + ly + 0.25,
            req.z + lz,
            hx,
            hy,
            hz,
            {
              mass: Math.max(8, hx * hy * hz * 65),
              linearDamping: 0.22,
              angularDamping: 0.35,
              friction: 0.88,
              restitution: 0.08,
              group: COLLISION_GROUP.DEBRIS,
              filter: COLLISION_GROUP.GROUND | COLLISION_GROUP.DEBRIS | COLLISION_GROUP.BUILDING,
              initialLinVel: {
                x: (outX / outLen) * blast,
                y: rng.range(0.8, 3.2),
                z: (outZ / outLen) * blast,
              },
              initialAngVel: {
                x: rng.range(-3.0, 3.0),
                y: rng.range(-3.0, 3.0),
                z: rng.range(-3.0, 3.0),
              },
            },
          );

          const chunk: DebrisChunk = {
            id: this.nextChunkId,
            body,
            halfX: hx,
            halfY: hy,
            halfZ: hz,
            color: iy === ny - 1 ? roofCol : wallCol,
            age: 0,
            life: rng.range(5.5, 9.0),
            settled: false,
            scale: 1,
          };
          this.nextChunkId += 1;
          this.chunks.push(chunk);
          spawned.push(chunk);
        }
      }
    }

    return spawned;
  }

  public update(dt: number): void {
    for (let i = this.chunks.length - 1; i >= 0; i -= 1) {
      const c = this.chunks[i];
      if (!c) continue;
      c.age += dt;
      const v = c.body.linvel();
      const speed = Math.hypot(v.x, v.y, v.z);
      if (c.age > 1.2 && speed < 0.22) {
        c.settled = true;
      }
      if (c.age > c.life - 1.4) {
        c.scale = Math.max(0.01, (c.life - c.age) / 1.4);
      }
      if (c.age >= c.life) {
        this.physics.removeBody(c.body);
        this.chunks.splice(i, 1);
      }
    }
  }

  public getChunks(): readonly DebrisChunk[] {
    return this.chunks;
  }

  public getActiveCount(): number {
    return this.chunks.length;
  }

  public clear(): void {
    for (const c of this.chunks) {
      this.physics.removeBody(c.body);
    }
    this.chunks.length = 0;
  }

  private removeOldestChunk(): void {
    const oldest = this.chunks.shift();
    if (oldest) {
      this.physics.removeBody(oldest.body);
    }
  }
}
