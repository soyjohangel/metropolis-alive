import RAPIER from '@dimforge/rapier3d-compat';
import { TerrainGenerator } from '../world/TerrainGenerator';

export const COLLISION_GROUP = {
  GROUND: 0x0001,
  BUILDING: 0x0002,
  VEHICLE: 0x0004,
  PROP: 0x0008,
  DEBRIS: 0x0010,
} as const;

export function makeInteractionGroups(memberships: number, filter: number): number {
  return ((memberships & 0xffff) << 16) | (filter & 0xffff);
}

export interface RaycastHitResult {
  hit: boolean;
  x: number;
  y: number;
  z: number;
  nx: number;
  ny: number;
  nz: number;
  distance: number;
  colliderHandle: number;
}

export interface RigidBodyTransform {
  x: number;
  y: number;
  z: number;
  qx: number;
  qy: number;
  qz: number;
  qw: number;
}

let rapierInitPromise: Promise<void> | null = null;

/** Initializes the @dimforge/rapier3d-compat WASM runtime once per process. */
export async function initRapier(): Promise<typeof RAPIER> {
  if (!rapierInitPromise) {
    rapierInitPromise = RAPIER.init();
  }
  await rapierInitPromise;
  return RAPIER;
}

/**
 * Unified Rapier3D physics world managing the terrain heightfield, building
 * and interior floor colliders, vehicle rigid bodies, street props, debris,
 * and fast raycast queries for hybrid IK foot locking and 4-wheel suspension.
 */
export class PhysicsWorld {
  public readonly world: RAPIER.World;
  public readonly rapier: typeof RAPIER;
  private readonly terrain: TerrainGenerator | null;
  private readonly staticBodies = new Map<string, RAPIER.RigidBody>();
  private readonly floorSlabHeights = new Map<string, Array<{ y: number; minX: number; maxX: number; minZ: number; maxZ: number }>>();
  private terrainCollider: RAPIER.Collider | null = null;
  private disposed = false;

  public constructor(rapier: typeof RAPIER, terrain: TerrainGenerator | null = null, gravityY = -9.81) {
    this.rapier = rapier;
    this.terrain = terrain;
    this.world = new rapier.World({ x: 0, y: gravityY, z: 0 });
    this.world.timestep = 1 / 60;

    if (terrain) {
      this.buildTerrainCollider(terrain);
    }
  }

  public static async create(terrain: TerrainGenerator | null = null): Promise<PhysicsWorld> {
    const rapier = await initRapier();
    return new PhysicsWorld(rapier, terrain);
  }

  private buildTerrainCollider(terrain: TerrainGenerator): void {
    const hf = terrain.getRapierHeightfieldData();
    const desc = this.rapier.ColliderDesc.heightfield(
      hf.nrows,
      hf.ncols,
      hf.heights,
      hf.scale,
    )
      .setFriction(0.92)
      .setRestitution(0.05)
      .setCollisionGroups(
        makeInteractionGroups(
          COLLISION_GROUP.GROUND,
          COLLISION_GROUP.VEHICLE | COLLISION_GROUP.PROP | COLLISION_GROUP.DEBRIS | COLLISION_GROUP.GROUND,
        ),
      );
    this.terrainCollider = this.world.createCollider(desc);
  }

  public step(dt: number): void {
    if (this.disposed) {
      return;
    }
    this.world.timestep = Math.max(1 / 120, Math.min(1 / 20, dt));
    this.world.step();
  }

  /**
   * Registers a static box collider for a road deck, sidewalk, bridge,
   * building foundation, interior floor slab, or wall.
   */
  public addStaticBox(
    id: string,
    cx: number,
    cy: number,
    cz: number,
    halfX: number,
    halfY: number,
    halfZ: number,
    options?: {
      rotationY?: number;
      group?: number;
      friction?: number;
      restitution?: number;
      registerAsFloor?: boolean;
    },
  ): RAPIER.RigidBody {
    this.removeStaticBody(id);
    const group = options?.group ?? COLLISION_GROUP.BUILDING;
    const rbDesc = this.rapier.RigidBodyDesc.fixed().setTranslation(cx, cy, cz);
    if (options?.rotationY !== undefined && Math.abs(options.rotationY) > 1e-5) {
      const half = options.rotationY * 0.5;
      rbDesc.setRotation({ x: 0, y: Math.sin(half), z: 0, w: Math.cos(half) });
    }
    const body = this.world.createRigidBody(rbDesc);
    const cDesc = this.rapier.ColliderDesc.cuboid(
      Math.max(0.04, halfX),
      Math.max(0.02, halfY),
      Math.max(0.04, halfZ),
    )
      .setFriction(options?.friction ?? 0.85)
      .setRestitution(options?.restitution ?? 0.05)
      .setCollisionGroups(
        makeInteractionGroups(
          group,
          COLLISION_GROUP.GROUND | COLLISION_GROUP.BUILDING | COLLISION_GROUP.VEHICLE | COLLISION_GROUP.PROP | COLLISION_GROUP.DEBRIS,
        ),
      );
    this.world.createCollider(cDesc, body);
    this.staticBodies.set(id, body);

    if (options?.registerAsFloor) {
      const list = this.floorSlabHeights.get(id) ?? [];
      list.push({
        y: cy + halfY,
        minX: cx - halfX,
        maxX: cx + halfX,
        minZ: cz - halfZ,
        maxZ: cz + halfZ,
      });
      this.floorSlabHeights.set(id, list);
    }
    return body;
  }

  public removeStaticBody(id: string): void {
    const body = this.staticBodies.get(id);
    if (body) {
      this.world.removeRigidBody(body);
      this.staticBodies.delete(id);
    }
    this.floorSlabHeights.delete(id);
  }

  /** Removes all static colliders whose ID starts with the given prefix. */
  public removeStaticByPrefix(prefix: string): number {
    let removed = 0;
    for (const key of Array.from(this.staticBodies.keys())) {
      if (key.startsWith(prefix)) {
        this.removeStaticBody(key);
        removed += 1;
      }
    }
    return removed;
  }

  /** Creates a dynamic box body (used by vehicles, debris chunks, and props). */
  public createDynamicBox(
    cx: number,
    cy: number,
    cz: number,
    halfX: number,
    halfY: number,
    halfZ: number,
    options?: {
      mass?: number;
      linearDamping?: number;
      angularDamping?: number;
      friction?: number;
      restitution?: number;
      group?: number;
      filter?: number;
      ccd?: boolean;
      kinematic?: boolean;
      initialLinVel?: { x: number; y: number; z: number };
      initialAngVel?: { x: number; y: number; z: number };
    },
  ): { body: RAPIER.RigidBody; collider: RAPIER.Collider } {
    const desc = options?.kinematic
      ? this.rapier.RigidBodyDesc.kinematicPositionBased()
      : this.rapier.RigidBodyDesc.dynamic();
    desc.setTranslation(cx, cy, cz);
    if (options?.linearDamping !== undefined) {
      desc.setLinearDamping(options.linearDamping);
    }
    if (options?.angularDamping !== undefined) {
      desc.setAngularDamping(options.angularDamping);
    }
    if (options?.ccd) {
      desc.setCcdEnabled(true);
    }
    if (options?.initialLinVel) {
      desc.setLinvel(options.initialLinVel.x, options.initialLinVel.y, options.initialLinVel.z);
    }
    if (options?.initialAngVel) {
      desc.setAngvel(options.initialAngVel);
    }
    const body = this.world.createRigidBody(desc);
    const group = options?.group ?? COLLISION_GROUP.PROP;
    const filter =
      options?.filter ??
      (COLLISION_GROUP.GROUND | COLLISION_GROUP.BUILDING | COLLISION_GROUP.VEHICLE | COLLISION_GROUP.PROP | COLLISION_GROUP.DEBRIS);

    const cDesc = this.rapier.ColliderDesc.cuboid(
      Math.max(0.04, halfX),
      Math.max(0.04, halfY),
      Math.max(0.04, halfZ),
    )
      .setFriction(options?.friction ?? 0.65)
      .setRestitution(options?.restitution ?? 0.12)
      .setCollisionGroups(makeInteractionGroups(group, filter));

    if (options?.mass !== undefined) {
      cDesc.setMass(Math.max(0.1, options.mass));
    }
    const collider = this.world.createCollider(cDesc, body);
    return { body, collider };
  }

  public removeBody(body: RAPIER.RigidBody): void {
    if (!this.disposed) {
      this.world.removeRigidBody(body);
    }
  }

  /** Casts a ray into the Rapier world filtered by collision mask. */
  public raycast(
    ox: number,
    oy: number,
    oz: number,
    dx: number,
    dy: number,
    dz: number,
    maxDistance: number,
    filterMask = COLLISION_GROUP.GROUND,
    excludeColliderHandle?: number,
  ): RaycastHitResult {
    const len = Math.hypot(dx, dy, dz) || 1;
    const ray = new this.rapier.Ray(
      { x: ox, y: oy, z: oz },
      { x: dx / len, y: dy / len, z: dz / len },
    );
    const hit = this.world.castRayAndGetNormal(
      ray,
      maxDistance,
      true,
      undefined,
      makeInteractionGroups(0xffff, filterMask),
      undefined,
      undefined,
      excludeColliderHandle !== undefined
        ? (collider) => collider.handle !== excludeColliderHandle
        : undefined,
    );

    if (!hit) {
      return {
        hit: false,
        x: ox,
        y: oy,
        z: oz,
        nx: 0,
        ny: 1,
        nz: 0,
        distance: maxDistance,
        colliderHandle: -1,
      };
    }

    const toi = hit.timeOfImpact;
    return {
      hit: true,
      x: ox + (dx / len) * toi,
      y: oy + (dy / len) * toi,
      z: oz + (dz / len) * toi,
      nx: hit.normal.x,
      ny: hit.normal.y,
      nz: hit.normal.z,
      distance: toi,
      colliderHandle: hit.collider.handle,
    };
  }

  /**
   * Fast downward raycast for hybrid IK foot placement and vehicle suspension.
   * Falls back seamlessly to analytical terrain height if no slab is hit.
   */
  public raycastGround(x: number, fromY: number, z: number, maxDrop = 4.0): RaycastHitResult {
    const result = this.raycast(x, fromY, z, 0, -1, 0, maxDrop, COLLISION_GROUP.GROUND);
    if (result.hit) {
      return result;
    }
    if (this.terrain) {
      const h = this.terrain.sampleHeight(x, z);
      const n = this.terrain.sampleNormal(x, z);
      if (fromY - h <= maxDrop && fromY >= h - 1.0) {
        return {
          hit: true,
          x,
          y: h,
          z,
          nx: n.x,
          ny: n.y,
          nz: n.z,
          distance: Math.max(0, fromY - h),
          colliderHandle: this.terrainCollider?.handle ?? -1,
        };
      }
    }
    return {
      hit: true,
      x,
      y: 0,
      z,
      nx: 0,
      ny: 1,
      nz: 0,
      distance: Math.max(0, fromY),
      colliderHandle: -1,
    };
  }

  public getTerrainHeight(x: number, z: number): number {
    return this.terrain ? this.terrain.sampleHeight(x, z) : 0;
  }

  public getBodyTransform(body: RAPIER.RigidBody): RigidBodyTransform {
    const t = body.translation();
    const r = body.rotation();
    return { x: t.x, y: t.y, z: t.z, qx: r.x, qy: r.y, qz: r.z, qw: r.w };
  }

  public getStaticColliderCount(): number {
    return this.staticBodies.size + (this.terrainCollider ? 1 : 0);
  }

  public dispose(): void {
    if (!this.disposed) {
      this.disposed = true;
      this.staticBodies.clear();
      this.floorSlabHeights.clear();
      this.world.free();
    }
  }
}
