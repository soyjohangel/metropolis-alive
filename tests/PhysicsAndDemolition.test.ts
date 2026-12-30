import { describe, expect, it } from 'vitest';
import { TerrainGenerator } from '../src/world/TerrainGenerator';
import { COLLISION_GROUP, PhysicsWorld } from '../src/physics/PhysicsWorld';
import { VehiclePhysicsBody } from '../src/physics/VehiclePhysicsBody';
import { DemolitionPhysics } from '../src/physics/DemolitionPhysics';

describe('PhysicsAndDemolition', () => {
  it('initializes Rapier3D, raycasts terrain & interior floor slabs, simulates suspension, and cleans debris', async () => {
    const terrain = new TerrainGenerator();
    const physics = await PhysicsWorld.create(terrain);

    try {
      // Static interior floor slab elevated slightly at y=0.16 top face.
      physics.addStaticBox('slab_test', 0, 0.08, 0, 4, 0.08, 4, {
        group: COLLISION_GROUP.GROUND,
        registerAsFloor: true,
      });
      physics.step(1 / 60);

      const floorHit = physics.raycastGround(0, 2.0, 0, 4.0);
      expect(floorHit.hit).toBe(true);
      expect(floorHit.y).toBeCloseTo(0.16, 1);

      // 4-wheel raycast suspension compression & wheel rotation.
      const veh = new VehiclePhysicsBody(physics, 0, 0.2, 0, 0);
      for (let i = 0; i < 12; i += 1) {
        veh.update(physics, 1 / 60, 0, i * 0.14, 0, 8.4, 0.05);
        physics.step(1 / 60);
      }
      expect(veh.wheels.every((w) => w.hitGround)).toBe(true);
      expect(veh.getAverageCompression()).toBeGreaterThanOrEqual(0);
      expect(veh.wheelSpinAngle).toBeGreaterThan(0);

      // Physical braking induces nose-dive pitch change.
      veh.update(physics, 1 / 60, 0, 2.0, 0, 2.0, 0);
      expect(Number.isFinite(veh.pitch)).toBe(true);
      veh.dispose(physics);

      // Demolition generates falling physical debris chunks that settle and clean up.
      const demo = new DemolitionPhysics(physics, 80);
      const chunks = demo.triggerDemolition({
        x: 10,
        y: 0,
        z: 10,
        width: 7,
        height: 6,
        depth: 7,
        chunksX: 2,
        chunksY: 2,
        chunksZ: 2,
        seed: 99,
      });
      expect(chunks.length).toBe(8);
      const initialY = chunks[0]?.body.translation().y ?? 0;

      for (let i = 0; i < 60; i += 1) {
        physics.step(1 / 60);
        demo.update(1 / 60);
      }
      const afterDropY = chunks[0]?.body.translation().y ?? initialY;
      expect(afterDropY).toBeLessThan(initialY);

      // Advance past lifetime so debris cleanly despawns.
      for (let i = 0; i < 10; i += 1) {
        demo.update(1.2);
      }
      expect(demo.getActiveCount()).toBe(0);
    } finally {
      physics.dispose();
    }
  });
});
