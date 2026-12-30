import { describe, expect, it } from 'vitest';
import { stepIdmVehicle } from '../src/traffic/TrafficIdmSolver';
import { TerrainGenerator } from '../src/world/TerrainGenerator';
import { GridMap } from '../src/city/GridMap';
import { RoadNetwork } from '../src/city/RoadNetwork';
import { TrafficManager } from '../src/traffic/TrafficManager';

describe('TrafficIdm', () => {
  it('brakes to a full stop before a red traffic signal', () => {
    let speed = 10.0;
    let distToLine = 14.0;
    const dt = 0.05;

    for (let i = 0; i < 160; i += 1) {
      const res = stepIdmVehicle(speed, [{ gap: distToLine, speed: 0, kind: 'signal_red' }], dt);
      speed = res.nextSpeed;
      distToLine -= speed * dt;
    }

    expect(speed).toBeLessThan(0.25);
    expect(distToLine).toBeGreaterThan(0.2);
  });

  it('stops cleanly for a pedestrian stepping onto a crosswalk', () => {
    let speed = 9.5;
    let distToPed = 11.0;
    const dt = 0.05;

    for (let i = 0; i < 160; i += 1) {
      const res = stepIdmVehicle(speed, [{ gap: distToPed, speed: 0, kind: 'pedestrian' }], dt);
      speed = res.nextSpeed;
      distToPed -= speed * dt;
    }

    expect(speed).toBeLessThan(0.2);
    expect(distToPed).toBeGreaterThan(1.0);
  });

  it('prevents vehicle-to-vehicle collisions along a shared road corridor', () => {
    const terrain = new TerrainGenerator();
    const grid = new GridMap(terrain);
    for (let gx = 2; gx <= 10; gx += 1) {
      grid.placeRoad(gx, 7);
    }
    const roadNet = new RoadNetwork(grid);
    const traffic = new TrafficManager(roadNet, null, null, 77);

    const lead = traffic.spawnVehicle({
      kind: 'sedan',
      role: 'commuter',
      startGx: 4,
      startGz: 7,
      goalGx: 10,
      goalGz: 7,
      maxSpeed: 5.0,
    });
    const follower = traffic.spawnVehicle({
      kind: 'suv',
      role: 'commuter',
      startGx: 2,
      startGz: 7,
      goalGx: 10,
      goalGz: 7,
      maxSpeed: 12.0,
    });
    expect(lead).not.toBeNull();
    expect(follower).not.toBeNull();
    if (!lead || !follower) return;

    let minDist = Infinity;
    for (let i = 0; i < 160; i += 1) {
      traffic.update(0.05, i * 0.05, 0, []);
      if (traffic.vehicles.length < 2) break;
      const d = Math.hypot(lead.x - follower.x, lead.z - follower.z);
      if (d < minDist) minDist = d;
    }
    expect(minDist).toBeGreaterThan(4.0);
    traffic.dispose();
  });
});
