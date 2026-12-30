import { GridMap } from '../city/GridMap';
import {
  BuildingInteriorBlueprint,
  InteractionSlot,
  InteriorSlotRegistry,
  localToWorldPoint,
} from '../city/InteriorLayoutBuilder';
import { RoadNetwork, SIDEWALK_OFFSET, SIDEWALK_SURFACE_Y } from '../city/RoadNetwork';

export interface UnifiedPathNode {
  x: number;
  y: number;
  z: number;
  buildingId: string | null;
  floorIndex: number;
}

/**
 * Unified A* and interior portal pathfinder seamlessly connecting:
 *   room slot <-> stairs <-> floor foyer <-> front door <-> sidewalks <-> crosswalks <-> destination door <-> target slot.
 */
export class CitizenPathfinder {
  private readonly grid: GridMap;
  private readonly roadNetwork: RoadNetwork;
  private readonly slots: InteriorSlotRegistry;

  public constructor(grid: GridMap, roadNetwork: RoadNetwork, slots: InteriorSlotRegistry) {
    this.grid = grid;
    this.roadNetwork = roadNetwork;
    this.slots = slots;
  }

  /** Computes a complete indoor->outdoor->indoor path to a target slot inside a building. */
  public buildPathToSlot(
    startX: number,
    startY: number,
    startZ: number,
    startBuildingId: string | null,
    startFloor: number,
    targetBuildingId: string,
    targetSlot: InteractionSlot,
  ): UnifiedPathNode[] {
    const path: UnifiedPathNode[] = [];
    const destMeta = this.grid.buildings.get(targetBuildingId);
    const destBp = this.slots.getBlueprint(targetBuildingId);
    if (!destMeta || !destBp) {
      return path;
    }

    // Case 1: Moving within the SAME building (room -> stairs -> room).
    if (startBuildingId === targetBuildingId) {
      this.appendInteriorRoute(
        path,
        destBp,
        { x: destMeta.worldX, y: destMeta.worldY, z: destMeta.worldZ, rotY: destMeta.rotY },
        startFloor,
        targetSlot.floorIndex,
        targetSlot,
      );
      return path;
    }

    // Step 1: Exit current building through stairs and front door.
    let exitX = startX;
    let exitZ = startZ;
    if (startBuildingId) {
      const startMeta = this.grid.buildings.get(startBuildingId);
      const startBp = this.slots.getBlueprint(startBuildingId);
      if (startMeta && startBp) {
        const origin = { x: startMeta.worldX, y: startMeta.worldY, z: startMeta.worldZ, rotY: startMeta.rotY };
        this.appendExitRoute(path, startBp, origin, startFloor);
        const outer = localToWorldPoint(origin, startBp.doorLocal.lx, 0, startBp.doorLocal.outerZ);
        exitX = outer.x;
        exitZ = outer.z;
      }
    }

    // Step 2: Walk along road sidewalks from nearest exit road tile to nearest dest road tile.
    const destOrigin = { x: destMeta.worldX, y: destMeta.worldY, z: destMeta.worldZ, rotY: destMeta.rotY };
    const destOuterDoor = localToWorldPoint(destOrigin, destBp.doorLocal.lx, 0, destBp.doorLocal.outerZ);

    const startRoad = this.roadNetwork.findNearestRoadTile(exitX, exitZ);
    const destRoad = this.roadNetwork.findNearestRoadTile(destOuterDoor.x, destOuterDoor.z);

    if (startRoad && destRoad) {
      const roadRoute = this.roadNetwork.findRoute(startRoad.gx, startRoad.gz, destRoad.gx, destRoad.gz);
      for (let i = 0; i < roadRoute.length; i += 1) {
        const wp = roadRoute[i];
        if (!wp) continue;
        // Offset along right sidewalk edge instead of middle of asphalt lane.
        const rightX = -wp.dirZ;
        const rightZ = wp.dirX;
        const centerTile = this.grid.getTile(wp.gx, wp.gz);
        const cx = centerTile?.worldX ?? wp.x;
        const cz = centerTile?.worldZ ?? wp.z;
        path.push({
          x: cx + rightX * SIDEWALK_OFFSET,
          y: SIDEWALK_SURFACE_Y,
          z: cz + rightZ * SIDEWALK_OFFSET,
          buildingId: null,
          floorIndex: 0,
        });
      }
    } else if (Math.hypot(destOuterDoor.x - exitX, destOuterDoor.z - exitZ) > 0.5) {
      // Direct fallback along terrain surface if no road exists yet.
      path.push({
        x: destOuterDoor.x,
        y: Math.max(0.05, this.grid.terrain.sampleHeight(destOuterDoor.x, destOuterDoor.z)),
        z: destOuterDoor.z,
        buildingId: null,
        floorIndex: 0,
      });
    }

    // Step 3: Enter destination door threshold -> foyer -> stairs -> slot.
    path.push({
      x: destOuterDoor.x,
      y: Math.max(destMeta.worldY + 0.08, startY * 0),
      z: destOuterDoor.z,
      buildingId: null,
      floorIndex: 0,
    });
    const innerDoor = localToWorldPoint(destOrigin, destBp.doorLocal.lx, destBp.doorLocal.ly, destBp.doorLocal.lz);
    path.push({
      x: innerDoor.x,
      y: innerDoor.y,
      z: innerDoor.z,
      buildingId: targetBuildingId,
      floorIndex: 0,
    });

    this.appendInteriorRoute(path, destBp, destOrigin, 0, targetSlot.floorIndex, targetSlot);
    return path;
  }

  /** Builds a path to an exterior point (e.g. City Hall protest plaza or fleeing emergency). */
  public buildPathToWorldPoint(
    startBuildingId: string | null,
    startFloor: number,
    goalX: number,
    goalZ: number,
    targetBuildingId: string | null = null,
  ): UnifiedPathNode[] {
    const path: UnifiedPathNode[] = [];
    if (startBuildingId) {
      const startMeta = this.grid.buildings.get(startBuildingId);
      const startBp = this.slots.getBlueprint(startBuildingId);
      if (startMeta && startBp) {
        this.appendExitRoute(
          path,
          startBp,
          { x: startMeta.worldX, y: startMeta.worldY, z: startMeta.worldZ, rotY: startMeta.rotY },
          startFloor,
        );
      }
    }
    const gy = Math.max(0.05, this.grid.terrain.sampleHeight(goalX, goalZ));
    path.push({ x: goalX, y: gy, z: goalZ, buildingId: targetBuildingId, floorIndex: 0 });
    return path;
  }

  private appendExitRoute(
    path: UnifiedPathNode[],
    bp: BuildingInteriorBlueprint,
    origin: { x: number; y: number; z: number; rotY: number },
    fromFloor: number,
  ): void {
    // Descend stairs floor by floor to ground level 0.
    for (let f = fromFloor; f > 0; f -= 1) {
      const curFloor = bp.floors[f];
      const belowFloor = bp.floors[f - 1];
      if (curFloor?.stairEntry) {
        const w = localToWorldPoint(origin, curFloor.stairEntry.lx, curFloor.stairEntry.ly, curFloor.stairEntry.lz);
        path.push({ x: w.x, y: w.y, z: w.z, buildingId: bp.buildingId, floorIndex: f });
      }
      if (belowFloor?.stairEntry) {
        const w = localToWorldPoint(origin, belowFloor.stairEntry.lx, belowFloor.stairEntry.ly, belowFloor.stairEntry.lz);
        path.push({ x: w.x, y: w.y, z: w.z, buildingId: bp.buildingId, floorIndex: f - 1 });
      }
    }

    const innerDoor = localToWorldPoint(origin, bp.doorLocal.lx, bp.doorLocal.ly, bp.doorLocal.lz);
    path.push({ x: innerDoor.x, y: innerDoor.y, z: innerDoor.z, buildingId: bp.buildingId, floorIndex: 0 });

    const outerDoor = localToWorldPoint(origin, bp.doorLocal.lx, 0.08, bp.doorLocal.outerZ);
    path.push({ x: outerDoor.x, y: outerDoor.y, z: outerDoor.z, buildingId: null, floorIndex: 0 });
  }

  private appendInteriorRoute(
    path: UnifiedPathNode[],
    bp: BuildingInteriorBlueprint,
    origin: { x: number; y: number; z: number; rotY: number },
    fromFloor: number,
    toFloor: number,
    slot: InteractionSlot,
  ): void {
    let curF = fromFloor;
    while (curF !== toFloor) {
      const stepDir = toFloor > curF ? 1 : -1;
      const curFloorBp = bp.floors[curF];
      const nextFloorBp = bp.floors[curF + stepDir];
      if (curFloorBp?.stairEntry) {
        const p1 = localToWorldPoint(origin, curFloorBp.stairEntry.lx, curFloorBp.stairEntry.ly, curFloorBp.stairEntry.lz);
        path.push({ x: p1.x, y: p1.y, z: p1.z, buildingId: bp.buildingId, floorIndex: curF });
      }
      curF += stepDir;
      if (nextFloorBp?.stairEntry) {
        const p2 = localToWorldPoint(origin, nextFloorBp.stairEntry.lx, nextFloorBp.stairEntry.ly, nextFloorBp.stairEntry.lz);
        path.push({ x: p2.x, y: p2.y, z: p2.z, buildingId: bp.buildingId, floorIndex: curF });
      }
    }

    const dest = localToWorldPoint(origin, slot.lx, slot.ly, slot.lz);
    path.push({
      x: dest.x,
      y: dest.y,
      z: dest.z,
      buildingId: bp.buildingId,
      floorIndex: slot.floorIndex,
    });
  }
}
