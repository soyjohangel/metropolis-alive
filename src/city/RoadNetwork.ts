import { GridMap, GridTile, ROAD_DIR } from './GridMap';

export type SignalPhase = 'green' | 'yellow' | 'red';

export interface TrafficSignalIntersection {
  id: string;
  gx: number;
  gz: number;
  worldX: number;
  worldZ: number;
  cycleTimer: number;
  cyclePeriod: number;
  nsPhase: SignalPhase;
  ewPhase: SignalPhase;
  crosswalkRadius: number;
}

export interface RoadNode {
  id: string;
  gx: number;
  gz: number;
  worldX: number;
  worldZ: number;
  isBridge: boolean;
  isIntersection: boolean;
  neighbors: string[];
}

export interface RoadRouteWaypoint {
  x: number;
  y: number;
  z: number;
  gx: number;
  gz: number;
  dirX: number;
  dirZ: number;
  intersectionId: string | null;
}

export const LANE_OFFSET = 1.65; // meters right-hand offset from tile centerline
export const SIDEWALK_OFFSET = 4.05; // meters from road centerline to sidewalk walk line
export const ROAD_SURFACE_Y = 0.06;
export const SIDEWALK_SURFACE_Y = 0.16;

/**
 * Directed road graph with right-hand lane geometry, synchronized traffic
 * light intersections, zebra crosswalks, and shortest-path A* routing.
 */
export class RoadNetwork {
  public readonly grid: GridMap;
  public readonly nodes = new Map<string, RoadNode>();
  public readonly intersections = new Map<string, TrafficSignalIntersection>();

  public constructor(grid: GridMap) {
    this.grid = grid;
    this.rebuild();
  }

  public static nodeId(gx: number, gz: number): string {
    return `${gx},${gz}`;
  }

  public rebuild(): void {
    this.nodes.clear();
    const prevTimers = new Map<string, number>();
    for (const [id, sig] of this.intersections.entries()) {
      prevTimers.set(id, sig.cycleTimer);
    }
    this.intersections.clear();

    const roadTiles = this.grid.getRoadTiles();
    for (const tile of roadTiles) {
      const id = RoadNetwork.nodeId(tile.gx, tile.gz);
      const deg = popCount4(tile.roadMask);
      const isIntersection = deg >= 3;
      const neighbors: string[] = [];

      if (tile.roadMask & ROAD_DIR.N) neighbors.push(RoadNetwork.nodeId(tile.gx, tile.gz - 1));
      if (tile.roadMask & ROAD_DIR.E) neighbors.push(RoadNetwork.nodeId(tile.gx + 1, tile.gz));
      if (tile.roadMask & ROAD_DIR.S) neighbors.push(RoadNetwork.nodeId(tile.gx, tile.gz + 1));
      if (tile.roadMask & ROAD_DIR.W) neighbors.push(RoadNetwork.nodeId(tile.gx - 1, tile.gz));

      this.nodes.set(id, {
        id,
        gx: tile.gx,
        gz: tile.gz,
        worldX: tile.worldX,
        worldZ: tile.worldZ,
        isBridge: tile.kind === 'bridge',
        isIntersection,
        neighbors,
      });

      if (isIntersection) {
        const defaultOffset = ((tile.gx * 5 + tile.gz * 7) % 12) * 1.4;
        const cycleTimer = prevTimers.get(id) ?? defaultOffset;
        const sig: TrafficSignalIntersection = {
          id,
          gx: tile.gx,
          gz: tile.gz,
          worldX: tile.worldX,
          worldZ: tile.worldZ,
          cycleTimer,
          cyclePeriod: 18.0,
          nsPhase: 'green',
          ewPhase: 'red',
          crosswalkRadius: 4.5,
        };
        this.applySignalPhase(sig);
        this.intersections.set(id, sig);
      }
    }
  }

  public updateSignals(dt: number): void {
    for (const sig of this.intersections.values()) {
      sig.cycleTimer = (sig.cycleTimer + dt) % sig.cyclePeriod;
      this.applySignalPhase(sig);
    }
  }

  private applySignalPhase(sig: TrafficSignalIntersection): void {
    const t = sig.cycleTimer;
    const greenDur = 7.0;
    const yellowDur = 2.0;
    if (t < greenDur) {
      sig.nsPhase = 'green';
      sig.ewPhase = 'red';
    } else if (t < greenDur + yellowDur) {
      sig.nsPhase = 'yellow';
      sig.ewPhase = 'red';
    } else if (t < greenDur * 2 + yellowDur) {
      sig.nsPhase = 'red';
      sig.ewPhase = 'green';
    } else {
      sig.nsPhase = 'red';
      sig.ewPhase = 'yellow';
    }
  }

  /** Forces an intersection signal state (useful for tests and emergency override). */
  public setIntersectionPhase(id: string, nsPhase: SignalPhase, ewPhase: SignalPhase): void {
    const sig = this.intersections.get(id);
    if (!sig) return;
    sig.nsPhase = nsPhase;
    sig.ewPhase = ewPhase;
  }

  public getPhaseForDirection(intersectionId: string, dirX: number, dirZ: number): SignalPhase {
    const sig = this.intersections.get(intersectionId);
    if (!sig) return 'green';
    if (Math.abs(dirZ) >= Math.abs(dirX)) {
      return sig.nsPhase;
    }
    return sig.ewPhase;
  }

  /** Finds the nearest road tile to a world position (e.g. nearest curb to a building). */
  public findNearestRoadTile(worldX: number, worldZ: number): GridTile | null {
    const roadTiles = this.grid.getRoadTiles();
    let best: GridTile | null = null;
    let bestDistSq = Infinity;
    for (const t of roadTiles) {
      const dx = t.worldX - worldX;
      const dz = t.worldZ - worldZ;
      const dSq = dx * dx + dz * dz;
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        best = t;
      }
    }
    return best;
  }

  /**
   * Computes a shortest road route using A* and offsets each node to the
   * right-hand driving lane matching its travel direction.
   */
  public findRoute(
    startGx: number,
    startGz: number,
    goalGx: number,
    goalGz: number,
  ): RoadRouteWaypoint[] {
    const startId = RoadNetwork.nodeId(startGx, startGz);
    const goalId = RoadNetwork.nodeId(goalGx, goalGz);
    if (!this.nodes.has(startId) || !this.nodes.has(goalId)) {
      return [];
    }
    if (startId === goalId) {
      const n = this.nodes.get(startId);
      if (!n) return [];
      return [
        {
          x: n.worldX,
          y: ROAD_SURFACE_Y,
          z: n.worldZ,
          gx: n.gx,
          gz: n.gz,
          dirX: 1,
          dirZ: 0,
          intersectionId: n.isIntersection ? n.id : null,
        },
      ];
    }

    const open = new Set<string>([startId]);
    const cameFrom = new Map<string, string>();
    const gScore = new Map<string, number>([[startId, 0]]);
    const fScore = new Map<string, number>([
      [startId, Math.abs(goalGx - startGx) + Math.abs(goalGz - startGz)],
    ]);

    while (open.size > 0) {
      let current = '';
      let lowestF = Infinity;
      for (const candidate of open) {
        const f = fScore.get(candidate) ?? Infinity;
        if (f < lowestF) {
          lowestF = f;
          current = candidate;
        }
      }
      if (!current) break;
      if (current === goalId) {
        return this.reconstructRoute(cameFrom, current);
      }

      open.delete(current);
      const node = this.nodes.get(current);
      if (!node) continue;

      for (const nbId of node.neighbors) {
        const nb = this.nodes.get(nbId);
        if (!nb) continue;
        const tentative = (gScore.get(current) ?? Infinity) + 1;
        if (tentative < (gScore.get(nbId) ?? Infinity)) {
          cameFrom.set(nbId, current);
          gScore.set(nbId, tentative);
          fScore.set(nbId, tentative + Math.abs(goalGx - nb.gx) + Math.abs(goalGz - nb.gz));
          open.add(nbId);
        }
      }
    }

    return [];
  }

  private reconstructRoute(cameFrom: Map<string, string>, currentId: string): RoadRouteWaypoint[] {
    const rawIds: string[] = [currentId];
    let cur = currentId;
    while (cameFrom.has(cur)) {
      const prev = cameFrom.get(cur);
      if (!prev) break;
      rawIds.push(prev);
      cur = prev;
    }
    rawIds.reverse();

    const waypoints: RoadRouteWaypoint[] = [];
    for (let i = 0; i < rawIds.length; i += 1) {
      const nodeId = rawIds[i];
      if (!nodeId) continue;
      const node = this.nodes.get(nodeId);
      if (!node) continue;

      const nextNode = i + 1 < rawIds.length ? this.nodes.get(rawIds[i + 1] ?? '') : undefined;
      const prevNode = i > 0 ? this.nodes.get(rawIds[i - 1] ?? '') : undefined;

      let dirX = 0;
      let dirZ = 1;
      if (nextNode) {
        dirX = nextNode.worldX - node.worldX;
        dirZ = nextNode.worldZ - node.worldZ;
      } else if (prevNode) {
        dirX = node.worldX - prevNode.worldX;
        dirZ = node.worldZ - prevNode.worldZ;
      }
      const len = Math.hypot(dirX, dirZ) || 1;
      dirX /= len;
      dirZ /= len;

      // Right-hand perpendicular vector in XZ plane: ( -dirZ, dirX ).
      const rightX = -dirZ;
      const rightZ = dirX;
      waypoints.push({
        x: node.worldX + rightX * LANE_OFFSET,
        y: ROAD_SURFACE_Y,
        z: node.worldZ + rightZ * LANE_OFFSET,
        gx: node.gx,
        gz: node.gz,
        dirX,
        dirZ,
        intersectionId: node.isIntersection ? node.id : null,
      });
    }

    return waypoints;
  }

  public getRandomRoadTile(seedFloat: number): GridTile | null {
    const roads = this.grid.getRoadTiles();
    if (roads.length === 0) return null;
    const idx = Math.floor(Math.max(0, Math.min(0.99999, seedFloat)) * roads.length);
    return roads[idx] ?? null;
  }
}

function popCount4(mask: number): number {
  let c = 0;
  if (mask & 1) c += 1;
  if (mask & 2) c += 1;
  if (mask & 4) c += 1;
  if (mask & 8) c += 1;
  return c;
}
